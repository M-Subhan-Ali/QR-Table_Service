import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

const passwordHash = await hashPassword('correct horse');

async function setup(t) {
  const db = openDb(':memory:');
  const data = createData(db);
  const uploadDir = mkdtempSync(join(tmpdir(), 'tableside-'));
  const app = buildApp({ db, sessionSecret: 'x'.repeat(32), cookieSecure: false, uploadDir, publicUrl: 'https://qr.example' });
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(uploadDir, { recursive: true, force: true });
  });

  const signIn = async (email, password = 'correct horse') => {
    const response = await app.inject({ method: 'POST', url: '/api/staff/login', payload: { email, password } });
    return response.statusCode === 200 ? String(response.headers['set-cookie']).split(';')[0] : null;
  };
  const as = (cookie) => (method, url, payload, headers = {}) =>
    app.inject({ method, url, payload, headers: { cookie, ...headers } });

  const restaurant = async (name) => {
    const id = data.createRestaurant(name);
    data.createStaff(id, { email: `${name}@demo.test`, passwordHash, role: 'admin' });
    const table = data.createTable(id, 'Table 1');
    return { id, table, admin: as(await signIn(`${name}@demo.test`)) };
  };

  const guest = (token, path = '', method = 'GET', payload) =>
    app.inject({ method, url: `/api/t/${token}${path}`, payload });

  return { app, data, uploadDir, restaurant, signIn, as, guest };
}

test('only admins get in, and only to their own restaurant', async (t) => {
  const { app, restaurant, signIn, as } = await setup(t);
  const a = await restaurant('alpha');
  const b = await restaurant('bravo');
  const add = await a.admin('POST', '/api/admin/staff', { email: 'w@demo.test', password: 'password1', role: 'staff' });
  assert.equal(add.statusCode, 201);
  const waiter = as(await signIn('w@demo.test', 'password1'));

  assert.equal((await app.inject('/api/admin/overview')).statusCode, 401);
  assert.equal((await waiter('GET', '/api/admin/overview')).statusCode, 403);
  for (const [method, path, payload] of [['PATCH', '', { label: 'x' }], ['DELETE', ''], ['POST', '/reset'], ['POST', '/rotate'], ['GET', '/qr.svg']]) {
    assert.equal((await b.admin(method, `/api/admin/tables/${a.table.id}${path}`, payload)).statusCode, 404, path || method);
  }
  const overview = (await a.admin('GET', '/api/admin/overview')).json();
  const waiterId = overview.staff.find((s) => s.email === 'w@demo.test').id;
  assert.equal((await b.admin('POST', `/api/admin/staff/${waiterId}/disable`)).statusCode, 404);
  assert.equal((await a.admin('POST', `/api/admin/staff/${overview.me}/disable`)).statusCode, 400);
});

test('tables can be added, renamed and removed', async (t) => {
  const { restaurant, guest } = await setup(t);
  const a = await restaurant('alpha');
  const range = () => a.admin('POST', '/api/admin/tables/range', { from: 1, to: 20 });
  assert.equal((await range()).json().added, 19, 'Table 1 is already there');
  assert.equal((await range()).json().added, 0);

  const url = `/api/admin/tables/${a.table.id}`;
  assert.equal((await a.admin('PATCH', url, { label: 'Table 2' })).statusCode, 409);
  assert.equal((await a.admin('PATCH', url, { label: 'Window' })).statusCode, 200);
  assert.equal((await guest(a.table.token)).json().table.label, 'Window');

  assert.equal((await a.admin('DELETE', url)).statusCode, 200);
  assert.equal((await guest(a.table.token)).statusCode, 404);
  assert.equal((await a.admin('POST', '/api/admin/tables', { label: 'Window' })).statusCode, 201, 'name is free again');
});

test('reset clears the table and tells its guests', async (t) => {
  const { app, restaurant, guest } = await setup(t);
  const a = await restaurant('alpha');
  await guest(a.table.token, '/tickets', 'POST', { type: 'call' });
  await guest(a.table.token, '/messages', 'POST', { body: 'hello' });
  const before = (await guest(a.table.token)).json().table.sessionId;

  await app.listen({ port: 0, host: '127.0.0.1' });
  const socket = new WebSocket(`ws://127.0.0.1:${app.server.address().port}/ws?token=${a.table.token}`);
  const [ready] = await once(socket, 'message');
  assert.equal(JSON.parse(ready).type, 'ready');
  const next = once(socket, 'message');
  await a.admin('POST', `/api/admin/tables/${a.table.id}/reset`);
  assert.equal(JSON.parse((await next)[0]).type, 'table.reset');
  socket.terminate();

  const state = (await guest(a.table.token)).json();
  assert.notEqual(state.table.sessionId, before);
  assert.deepEqual(state.tickets, []);
  assert.deepEqual((await guest(a.table.token, '/messages')).json().messages, []);
});

test('a new QR code replaces the old one', async (t) => {
  const { restaurant, guest } = await setup(t);
  const a = await restaurant('alpha');
  await a.admin('POST', `/api/admin/tables/${a.table.id}/rotate`);
  assert.equal((await guest(a.table.token)).statusCode, 404);

  const [{ url }] = (await a.admin('GET', '/api/admin/overview')).json().tables;
  assert.match(url, /^https:\/\/qr\.example\/t\//);
  assert.equal((await guest(url.split('/t/')[1])).statusCode, 200);
  assert.match((await a.admin('GET', `/api/admin/tables/${a.table.id}/qr.svg`)).body, /<svg/);
  assert.equal((await a.admin('GET', '/api/admin/qr-codes')).json().codes.length, 1);
});

test('disabling or changing a password ends old sign-ins', async (t) => {
  const { restaurant, signIn, as } = await setup(t);
  const a = await restaurant('alpha');
  await a.admin('POST', '/api/admin/staff', { email: 'w@demo.test', password: 'password1', role: 'staff' });
  const id = (await a.admin('GET', '/api/admin/overview')).json().staff.at(-1).id;

  const first = as(await signIn('w@demo.test', 'password1'));
  await a.admin('POST', `/api/admin/staff/${id}/password`, { password: 'password2' });
  assert.equal((await first('GET', '/api/staff/tickets')).statusCode, 401);
  assert.equal(await signIn('w@demo.test', 'password1'), null);

  const second = as(await signIn('w@demo.test', 'password2'));
  await a.admin('POST', `/api/admin/staff/${id}/disable`);
  assert.equal((await second('GET', '/api/staff/tickets')).statusCode, 401);
  assert.equal(await signIn('w@demo.test', 'password2'), null);
});

test('the menu can be a link or an uploaded PDF', async (t) => {
  const { app, uploadDir, restaurant } = await setup(t);
  const a = await restaurant('alpha');
  const upload = (content) => a.admin('PUT', '/api/admin/menu', Buffer.from(content), { 'content-type': 'application/pdf' });

  assert.equal((await a.admin('PUT', '/api/admin/menu', { url: 'javascript:alert(1)' })).statusCode, 400);
  assert.equal((await upload('<html>')).statusCode, 400);
  const { menuUrl } = (await upload('%PDF-1.4 test')).json();
  const served = await app.inject(menuUrl);
  assert.equal(served.headers['content-type'], 'application/pdf');
  assert.equal(served.body, '%PDF-1.4 test');
  assert.equal((await app.inject('/menu/..%2F..%2Fpackage.json')).statusCode, 404);

  assert.equal((await a.admin('PUT', '/api/admin/menu', { url: 'https://example.com/m' })).statusCode, 200);
  assert.deepEqual(readdirSync(uploadDir), [], 'the old file is deleted');
});

test('the admin pages are served', async (t) => {
  const { app } = await setup(t);
  assert.match((await app.inject('/admin')).body, /Admin sign in/);
  assert.match((await app.inject('/admin/print')).body, /Table QR codes/);
  for (const url of ['/admin/app.js', '/admin/print.js']) {
    const script = await app.inject(url);
    assert.doesNotThrow(() => new Function(script.body), url);
  }
});
