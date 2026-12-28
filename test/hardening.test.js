import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { backup } from '../src/backup.js';
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

const passwordHash = await hashPassword('correct horse');

async function setup(t, options = {}) {
  const db = openDb(':memory:');
  const data = createData(db);
  const app = buildApp({ db, sessionSecret: 'x'.repeat(32), cookieSecure: false, ...options });
  t.after(async () => {
    await app.close();
    db.close();
  });

  const restaurant = async (name) => {
    const id = data.createRestaurant(name);
    data.createStaff(id, { email: `${name}@demo.test`, passwordHash, role: 'admin' });
    const table = data.createTable(id, 'Table 1');
    const login = await app.inject({
      method: 'POST', url: '/api/staff/login', payload: { email: `${name}@demo.test`, password: 'correct horse' },
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0];
    const staff = (method, url, payload) => app.inject({ method, url: `/api/staff${url}`, payload, headers: { cookie } });
    return { id, table, staff, cookie };
  };

  // A phone that has opened the table page and kept its cookie.
  const phone = async (table) => {
    const page = await app.inject(`/t/${table.token}`);
    const cookie = String(page.headers['set-cookie']).split(';')[0];
    return (type = 'call') => app.inject({
      method: 'POST', url: `/api/t/${table.token}/tickets`, payload: { type }, headers: { cookie },
    });
  };

  return { app, db, data, restaurant, phone };
}

test('a spamming table is muted until staff unmute it', async (t) => {
  const { restaurant, phone } = await setup(t, { limits: { guestTable: 2 } });
  const a = await restaurant('alpha');
  const b = await restaurant('bravo');
  const tap = await phone(a.table);
  await tap();
  await tap();
  assert.equal((await tap()).statusCode, 429);
  assert.equal((await tap('bill')).statusCode, 429, 'still muted');

  const { muted } = (await a.staff('GET', '/guard')).json();
  assert.deepEqual(muted.map((m) => m.tableLabel), ['Table 1']);
  assert.deepEqual((await b.staff('GET', '/guard')).json().muted, []);
  assert.equal((await b.staff('POST', `/tables/${a.table.id}/unmute`)).statusCode, 404);

  assert.equal((await a.staff('POST', `/tables/${a.table.id}/unmute`)).statusCode, 200);
  assert.equal((await tap('bill')).statusCode, 201);
});

test('staff can block and unblock one phone', async (t) => {
  const { restaurant, phone } = await setup(t);
  const a = await restaurant('alpha');
  const b = await restaurant('bravo');
  const rude = await phone(a.table);
  const polite = await phone(a.table);
  await rude();

  const [seen] = (await a.staff('GET', '/guard')).json().phones;
  assert.equal(seen.requests, 1);
  assert.deepEqual((await b.staff('GET', '/guard')).json().phones, []);
  const block = { device: seen.device, tableId: seen.tableId };
  assert.equal((await b.staff('POST', '/blocked', block)).statusCode, 404);

  assert.equal((await a.staff('POST', '/blocked', block)).statusCode, 201);
  assert.equal((await rude()).statusCode, 403);
  assert.equal((await polite('bill')).statusCode, 201, 'other phones still work');
  assert.equal((await a.staff('GET', '/guard')).json().blocked.length, 1);

  await a.staff('DELETE', `/blocked/${seen.device}`);
  assert.equal((await rude()).statusCode, 200);
});

test('guest requests are logged and old entries deleted', async (t) => {
  const { db, data, restaurant, phone } = await setup(t);
  const a = await restaurant('alpha');
  await (await phone(a.table))();
  const rows = () => db.prepare('SELECT action, status, ip FROM guest_requests ORDER BY id').all();
  assert.deepEqual(rows().map((r) => [r.action, r.status]), [['page', 200], ['tickets', 201]]);
  assert.ok(rows()[0].ip);

  data.pruneGuestRequests(Date.now() + 1);
  assert.deepEqual(rows(), []);
});

test('security headers allow only the guest page script', async (t) => {
  const { app, restaurant } = await setup(t, { cookieSecure: true });
  const a = await restaurant('alpha');
  const page = await app.inject(`/t/${a.table.token}`);
  const [, script] = page.body.match(/<script>([\s\S]*?)<\/script>/);
  const hash = createHash('sha256').update(script).digest('base64');
  assert.ok(page.headers['content-security-policy'].includes(`'sha256-${hash}'`));
  assert.doesNotMatch(page.body, /\r/, 'the browser would hash different text');

  const staff = await app.inject('/staff');
  assert.match(staff.headers['content-security-policy'], /script-src 'self';/);
  assert.equal(staff.headers['x-frame-options'], 'DENY');
  assert.match(staff.headers['strict-transport-security'], /max-age/);
});

test('static files are compressed and cached', async (t) => {
  const { app } = await setup(t);
  const get = (headers) => app.inject({ url: '/staff/app.js', headers });
  const first = await get({ 'accept-encoding': 'br' });
  assert.equal(first.headers['content-encoding'], 'br');
  assert.match(brotliDecompressSync(first.rawPayload).toString(), /renderGuard/);
  assert.equal((await get({ 'accept-encoding': 'br', 'if-none-match': first.headers.etag })).statusCode, 304);
});

test('the health check answers', async (t) => {
  const { app } = await setup(t);
  assert.deepEqual((await app.inject('/healthz')).json(), { ok: true });
});

test('a backup restores cleanly and old ones are removed', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tableside-backup-'));
  const databasePath = join(dir, 'tableside.db');
  const backupDir = join(dir, 'backups');
  const db = openDb(databasePath);
  t.after(() => {
    db.close(); // Windows cannot delete an open file
    rmSync(dir, { recursive: true, force: true });
  });
  createData(db).createRestaurant('Cafe Roma');

  const run = (day) => backup({ databasePath, backupDir, keep: 2, now: new Date(`2026-01-0${day}T04:00:00Z`) });
  await run(1);
  await run(2);
  const latest = await run(3);
  assert.equal(readdirSync(backupDir).length, 2);

  const restored = openDb(join(latest, 'tableside.db'));
  assert.equal(createData(restored).restaurant(1).name, 'Cafe Roma');
  restored.close();
});

const TURNSTILE = (fetch) => ({ siteKey: 'site-key', secretKey: 'secret-key', fetch });
const answer = (success) => async () => new Response(JSON.stringify({ success }));

// A phone that has opened the page, with helpers to tap and to pass the check.
async function newPhone(app, table) {
  const page = await app.inject(`/t/${table.token}`);
  const jar = Object.fromEntries(page.cookies.map((c) => [c.name, c.value]));
  const post = (path, payload, cookies = jar) =>
    app.inject({ method: 'POST', url: `/api/t/${table.token}${path}`, payload, cookies });
  return { page, jar, post };
}

test('a new phone must pass the bot check before it can tap', async (t) => {
  const sent = [];
  const fetch = async (url, { body }) => {
    sent.push([url, body.get('secret'), body.get('response')]);
    return new Response(JSON.stringify({ success: true }));
  };
  const { app, restaurant } = await setup(t, { turnstile: TURNSTILE(fetch), limits: { guestTable: 1 } });
  const { table } = await restaurant('alpha');
  const { page, jar, post } = await newPhone(app, table);
  assert.match(page.body, /"checkKey":"site-key"/);
  assert.match(page.headers['content-security-policy'], /frame-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.doesNotMatch(page.body, /secret-key/);

  // Refused taps do not use up the table's allowance.
  assert.equal((await post('/tickets', { type: 'call' })).statusCode, 428);
  assert.equal((await post('/messages', { body: 'hi' })).statusCode, 428);

  const verified = await post('/verify', { token: 'from-widget' });
  assert.equal(verified.statusCode, 200);
  assert.deepEqual(sent, [['https://challenges.cloudflare.com/turnstile/v0/siteverify', 'secret-key', 'from-widget']]);
  for (const c of verified.cookies) jar[c.name] = c.value;
  assert.equal((await post('/tickets', { type: 'call' })).statusCode, 201);

  // The pass belongs to one phone.
  const other = { ...jar, tableside_device: 'A'.repeat(22) };
  assert.equal((await post('/tickets', { type: 'bill' }, other)).statusCode, 428);
});

test('a failed or unreachable bot check gives no pass', async (t) => {
  for (const [fetch, status] of [[answer(false), 403], [async () => { throw new Error('offline'); }, 503]]) {
    const { app, restaurant } = await setup(t, { turnstile: TURNSTILE(fetch) });
    const { table } = await restaurant('alpha');
    const { post } = await newPhone(app, table);
    const response = await post('/verify', { token: 'x' });
    assert.equal(response.statusCode, status);
    assert.equal(response.cookies.length, 0);
  }
});

test('without keys there is no bot check', async (t) => {
  const { app, restaurant } = await setup(t);
  const { table } = await restaurant('alpha');
  const { page, post } = await newPhone(app, table);
  assert.doesNotMatch(page.body, /"checkKey"/);
  assert.doesNotMatch(page.headers['content-security-policy'], /cloudflare/);
  assert.equal((await post('/verify', { token: 'x' })).statusCode, 404);
});
