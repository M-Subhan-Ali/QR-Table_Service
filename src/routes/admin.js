import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { hashPassword, readSession } from '../auth.js';
import { idParams } from './schemas.js';

const MENU_LIMIT = 15 * 1024 * 1024;
const MENU_FILE = /^[A-Za-z0-9_-]{22}\.pdf$/;

const body = (required, properties) => ({ type: 'object', required, properties });
const label = { type: 'string', maxLength: 40, pattern: '\\S' };
const password = { type: 'string', minLength: 8, maxLength: 200 };
const number = { type: 'integer', minimum: 0, maximum: 999 };

export async function adminRoutes(app, { data, publish, hub, limits, uploadDir, publicUrl }) {
  app.addHook('onRequest', async (request, reply) => {
    request.user = readSession(app, data, request.headers.cookie);
    if (!request.user) return reply.code(401).send({ error: 'Sign in first' });
    if (request.user.role !== 'admin') return reply.code(403).send({ error: 'Admins only' });
  });

  // PDF uploads arrive as the raw request body.
  app.addContentTypeParser('application/pdf', { parseAs: 'buffer' }, (request, payload, done) => done(null, payload));

  const guestUrl = (request, table) => `${publicUrl || `${request.protocol}://${request.host}`}/t/${table.token}`;
  const qrSvg = (url) => QRCode.toString(url, { type: 'svg', margin: 2 });

  // Finds the table inside the admin's own restaurant, or answers 404.
  const withTable = (handler) => async (request, reply) => {
    const table = data.table(request.user.restaurantId, request.params.id);
    if (!table) return reply.code(404).send({ error: 'No such table' });
    return handler(table, request, reply);
  };

  // Closes the table's tickets, hides its chat and tells every open screen.
  function reset(table) {
    limits.table.reset(table.id);
    publish(table, 'table.reset', () => {
      data.resetTable(table.restaurantId, table);
      return { value: { tableId: table.id, tableLabel: table.label }, changed: true };
    });
  }

  app.get('/overview', async (request) => {
    const { restaurantId, id } = request.user;
    return {
      me: id,
      restaurant: data.restaurant(restaurantId),
      tables: data.tables(restaurantId).map((t) => ({ id: t.id, label: t.label, url: guestUrl(request, t) })),
      staff: data.staffList(restaurantId),
    };
  });

  // ---- tables ----

  app.post('/tables', { schema: { body: body(['label'], { label }) } }, async (request, reply) => {
    const { restaurantId } = request.user;
    const name = request.body.label.trim();
    if (data.tableByLabel(restaurantId, name)) return reply.code(409).send({ error: 'That table already exists' });
    data.createTable(restaurantId, name);
    return reply.code(201).send({ ok: true });
  });

  const range = body(['from', 'to'], { from: number, to: number, prefix: { type: 'string', maxLength: 30 } });
  app.post('/tables/range', { schema: { body: range } }, async (request, reply) => {
    const { restaurantId } = request.user;
    const { from, to, prefix = 'Table' } = request.body;
    if (to < from || to - from >= 200) return reply.code(400).send({ error: 'Choose 1 to 200 tables' });
    const added = data.transaction(() => {
      let count = 0;
      for (let n = from; n <= to; n++) {
        const name = `${prefix.trim()} ${n}`.trim();
        if (data.tableByLabel(restaurantId, name)) continue;
        data.createTable(restaurantId, name);
        count++;
      }
      return count;
    });
    return reply.code(201).send({ added });
  });

  app.patch('/tables/:id', { schema: { params: idParams, body: body(['label'], { label }) } },
    withTable((table, request, reply) => {
      const name = request.body.label.trim();
      const other = data.tableByLabel(table.restaurantId, name);
      if (other && other.id !== table.id) return reply.code(409).send({ error: 'That table already exists' });
      data.renameTable(table.restaurantId, table.id, name);
      return { ok: true };
    }));

  app.delete('/tables/:id', { schema: { params: idParams } }, withTable((table) => {
    reset(table);
    data.removeTable(table.restaurantId, table.id);
    hub.disconnectTable(table.id);
    return { ok: true };
  }));

  app.post('/tables/:id/reset', { schema: { params: idParams } }, withTable((table) => {
    reset(table);
    return { ok: true };
  }));

  // For a leaked or damaged QR code: the old link stops working at once.
  app.post('/tables/:id/rotate', { schema: { params: idParams } }, withTable((table) => {
    reset(table);
    data.rotateToken(table.restaurantId, table.id);
    hub.disconnectTable(table.id);
    return { ok: true };
  }));

  app.get('/tables/:id/qr.svg', { schema: { params: idParams } }, withTable(async (table, request, reply) => reply
    .headers({
      'content-type': 'image/svg+xml',
      'content-disposition': `attachment; filename="table-${table.id}.svg"`,
      'cache-control': 'no-store',
    })
    .send(await qrSvg(guestUrl(request, table)))));

  app.get('/qr-codes', async (request) => {
    const { restaurantId } = request.user;
    const codes = data.tables(restaurantId).map(async (table) => {
      const url = guestUrl(request, table);
      return { label: table.label, url, svg: await qrSvg(url) };
    });
    return { restaurant: data.restaurant(restaurantId).name, codes: await Promise.all(codes) };
  });

  // ---- menu ----

  function removeOldMenu(menuUrl) {
    const file = menuUrl?.startsWith('/menu/') && menuUrl.slice('/menu/'.length);
    if (file && MENU_FILE.test(file)) rmSync(join(uploadDir, file), { force: true });
  }

  app.put('/menu', { bodyLimit: MENU_LIMIT }, async (request, reply) => {
    const { restaurantId } = request.user;
    const old = data.restaurant(restaurantId).menuUrl;
    let menuUrl;

    if (Buffer.isBuffer(request.body)) {
      if (request.body.subarray(0, 5).toString() !== '%PDF-') {
        return reply.code(400).send({ error: 'That file is not a PDF' });
      }
      const file = `${randomBytes(16).toString('base64url')}.pdf`;
      mkdirSync(uploadDir, { recursive: true });
      writeFileSync(join(uploadDir, file), request.body);
      menuUrl = `/menu/${file}`;
    } else {
      const url = typeof request.body?.url === 'string' ? request.body.url.trim() : null;
      if (url === null || url.length > 500 || (url !== '' && url !== old && !/^https?:\/\/\S+$/i.test(url))) {
        return reply.code(400).send({ error: 'Enter a web address starting with http:// or https://' });
      }
      menuUrl = url || null;
    }

    data.setMenuUrl(restaurantId, menuUrl);
    if (menuUrl !== old) removeOldMenu(old);
    return { menuUrl };
  });

  // ---- staff ----

  const newStaff = body(['email', 'password', 'role'], {
    email: { type: 'string', maxLength: 200, pattern: '^[^@\\s]+@[^@\\s]+$' },
    password,
    role: { enum: ['staff', 'admin'] },
  });
  app.post('/staff', { schema: { body: newStaff } }, async (request, reply) => {
    const { email, role } = request.body;
    const passwordHash = await hashPassword(request.body.password);
    // Checked after hashing, so nothing can slip in between the check and the insert.
    if (data.staffByEmail(email)) return reply.code(409).send({ error: 'That email is already in use' });
    data.createStaff(request.user.restaurantId, { email, passwordHash, role });
    return reply.code(201).send({ ok: true });
  });

  const withStaff = (handler) => async (request, reply) => {
    const member = data.staff(request.user.restaurantId, request.params.id);
    if (!member) return reply.code(404).send({ error: 'No such account' });
    return handler(member, request, reply);
  };

  // Ends the account's sign-ins, live connections and phone notifications.
  function signOutEverywhere(member) {
    data.endSessions(member.restaurantId, member.id);
    hub.disconnectStaff(member.restaurantId, member.id);
  }

  app.post('/staff/:id/disable', { schema: { params: idParams } }, withStaff((member, request, reply) => {
    // This also guarantees that at least one admin stays able to sign in.
    if (member.id === request.user.id) return reply.code(400).send({ error: 'You cannot disable yourself' });
    data.setDisabled(member.restaurantId, member.id, true);
    signOutEverywhere(member);
    return { ok: true };
  }));

  app.post('/staff/:id/enable', { schema: { params: idParams } }, withStaff((member) => {
    data.setDisabled(member.restaurantId, member.id, false);
    return { ok: true };
  }));

  app.post('/staff/:id/password', { schema: { params: idParams, body: body(['password'], { password }) } },
    withStaff(async (member, request) => {
      data.setPassword(member.restaurantId, member.id, await hashPassword(request.body.password));
      signOutEverywhere(member);
      return { ok: true };
    }));
}

// The uploaded menu is public: guests open it from the table page.
export async function menuRoutes(app, { uploadDir }) {
  app.get('/menu/:file', async (request, reply) => {
    const { file } = request.params;
    const path = join(uploadDir, file);
    if (!MENU_FILE.test(file) || !existsSync(path)) return reply.code(404).send({ error: 'No menu' });
    return reply
      .headers({ 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="menu.pdf"', 'x-content-type-options': 'nosniff' })
      .send(createReadStream(path));
  });
}
