import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import WebSocket from 'ws';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

const passwordHash = await hashPassword('correct horse');

async function setup(t, options = {}) {
  const db = openDb(':memory:');
  const data = createData(db);
  const app = buildApp({ db, sessionSecret: 'x'.repeat(32), cookieSecure: false, ...options });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const sockets = [];
  t.after(async () => {
    sockets.forEach((s) => s.terminate());
    await app.close();
    db.close();
  });

  const restaurant = async (name) => {
    const id = data.createRestaurant(name);
    const email = `${name}@demo.test`;
    data.createStaff(id, { email, passwordHash, role: 'staff' });
    const table = data.createTable(id, 'Table 1');
    const login = await app.inject({
      method: 'POST', url: '/api/staff/login', payload: { email, password: 'correct horse' },
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0];
    return { id, email, table, cookie };
  };

  const call = (method, url, { cookie, payload } = {}) =>
    app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

  // Collects messages from the start so none are lost.
  const connect = async (query = '', headers = {}) => {
    const socket = new WebSocket(`ws://127.0.0.1:${app.server.address().port}/ws${query}`, { headers });
    sockets.push(socket);
    const queue = [];
    socket.on('message', (raw) => queue.push(JSON.parse(raw)));
    await once(socket, 'open');
    socket.next = async () => {
      while (!queue.length) await once(socket, 'message');
      return queue.shift();
    };
    return socket;
  };

  return { app, data, restaurant, call, connect };
}

const ticketUrl = (r) => `/api/t/${r.table.token}/tickets`;

test('home page loads', async (t) => {
  const { call } = await setup(t);
  assert.match((await call('GET', '/')).body, /Hello from Tableside/);
});

test('a repeat tap returns the same ticket until it is done', async (t) => {
  const { restaurant, call } = await setup(t);
  const a = await restaurant('alpha');
  const tap = async (type) => call('POST', ticketUrl(a), { payload: { type } });

  const first = await tap('call');
  const second = await tap('call');
  assert.equal(first.statusCode, 201);
  assert.equal(second.statusCode, 200);
  assert.equal(second.json().ticket.id, first.json().ticket.id);
  assert.equal((await tap('bill')).statusCode, 201);

  const url = `/api/staff/tickets/${first.json().ticket.id}`;
  assert.equal((await call('POST', `${url}/seen`, { cookie: a.cookie })).json().ticket.status, 'seen');
  assert.equal((await tap('call')).statusCode, 200, 'a seen ticket is still open');
  assert.equal((await call('POST', `${url}/done`, { cookie: a.cookie })).json().ticket.status, 'done');
  assert.equal((await tap('call')).statusCode, 201);
});

test('one restaurant cannot see or change another one', async (t) => {
  const { restaurant, call, connect } = await setup(t);
  const a = await restaurant('alpha');
  const b = await restaurant('bravo');
  const { ticket } = (await call('POST', ticketUrl(a), { payload: { type: 'call' } })).json();
  await call('POST', `/api/t/${a.table.token}/messages`, { payload: { body: 'water please' } });

  assert.deepEqual((await call('GET', '/api/staff/tickets', { cookie: b.cookie })).json().tickets, []);
  for (const action of ['seen', 'done']) {
    const res = await call('POST', `/api/staff/tickets/${ticket.id}/${action}`, { cookie: b.cookie });
    assert.equal(res.statusCode, 404);
  }
  const reply = await call('POST', `/api/staff/tables/${a.table.id}/messages`,
    { cookie: b.cookie, payload: { body: 'hi' } });
  assert.equal(reply.statusCode, 404);
  assert.deepEqual((await call('GET', `/api/t/${b.table.token}/messages`)).json().messages, []);

  const socket = await connect('?after=0', { cookie: b.cookie });
  assert.equal((await socket.next()).type, 'ready', 'nothing replayed from the other restaurant');
});

test('staff endpoints and sockets need a valid session', async (t) => {
  const { restaurant, call, connect } = await setup(t);
  const a = await restaurant('alpha');
  assert.equal((await call('GET', '/api/staff/tickets')).statusCode, 401);
  assert.equal((await call('GET', '/api/staff/tickets', { cookie: `${a.cookie}x` })).statusCode, 401);
  const wrong = await call('POST', '/api/staff/login', { payload: { email: a.email, password: 'nope' } });
  assert.equal(wrong.statusCode, 401);
  await assert.rejects(connect(), /401/);
  await assert.rejects(connect('', { cookie: a.cookie, origin: 'https://evil.example' }), /403/);
});

test('tickets and chat arrive live, and catch up after a drop', async (t) => {
  const { restaurant, call, connect } = await setup(t);
  const a = await restaurant('alpha');
  const staff = await connect('', { cookie: a.cookie });
  const guest = await connect(`?token=${a.table.token}`);
  const { lastEventId } = await staff.next();
  await guest.next();

  await call('POST', ticketUrl(a), { payload: { type: 'call' } });
  assert.equal((await staff.next()).data.type, 'call');
  assert.equal((await guest.next()).type, 'ticket.created');

  await call('POST', `/api/staff/tables/${a.table.id}/messages`,
    { cookie: a.cookie, payload: { body: 'coming' } });
  assert.equal((await guest.next()).data.body, 'coming');

  staff.terminate();
  await call('POST', ticketUrl(a), { payload: { type: 'bill' } });
  const again = await connect(`?after=${lastEventId}`, { cookie: a.cookie });
  const missed = [await again.next(), await again.next(), await again.next()];
  assert.deepEqual(missed.map((e) => e.type), ['ticket.created', 'message.created', 'ticket.created']);
  assert.equal((await again.next()).type, 'ready');
});

test('guest requests are rate limited and bad input is refused', async (t) => {
  const { restaurant, call } = await setup(t, { limits: { guestTable: 2, guestRead: 1 } });
  const a = await restaurant('alpha');
  assert.equal((await call('POST', ticketUrl(a), { payload: { type: 'pizza' } })).statusCode, 400);
  assert.equal((await call('POST', `/api/t/${a.table.token}/messages`, { payload: { body: '   ' } })).statusCode, 400);
  assert.equal((await call('POST', ticketUrl(a), { payload: { type: 'call' } })).statusCode, 429);
  assert.equal((await call('GET', `/api/t/${a.table.token}`)).statusCode, 200);
  assert.equal((await call('GET', `/api/t/${a.table.token}`)).statusCode, 429);
  assert.equal((await call('GET', '/api/t/unknown')).statusCode, 404);
});
