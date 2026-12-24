import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

const passwordHash = await hashPassword('correct horse');
const vapid = { publicKey: 'public', privateKey: 'private', subject: 'mailto:admin@example.com' };
const phone = (name) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'abc', auth: 'def' } });

async function setup(t, { fail } = {}) {
  const db = openDb(':memory:');
  const data = createData(db);
  const sent = [];
  const sendPush = async (subscription, payload) => {
    sent.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) });
    if (fail) throw Object.assign(new Error('gone'), { statusCode: fail });
  };
  const app = buildApp({ db, sessionSecret: 'x'.repeat(32), cookieSecure: false, vapid, sendPush });
  t.after(async () => {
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
    const staff = (url, payload) => app.inject({ method: 'POST', url: `/api/staff${url}`, payload, headers: { cookie } });
    const guest = (url, payload) => app.inject({ method: 'POST', url: `/api/t/${table.token}${url}`, payload });
    return { id, table, staff, guest };
  };

  return { app, data, db, sent, restaurant };
}

// Pushes are sent after the reply, so give them a moment.
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a tap and a guest message notify only that restaurant', async (t) => {
  const { sent, restaurant } = await setup(t);
  const a = await restaurant('alpha');
  const b = await restaurant('bravo');
  assert.equal((await a.staff('/push/subscribe', phone('a'))).statusCode, 201);
  await b.staff('/push/subscribe', phone('b'));

  await a.guest('/tickets', { type: 'call' });
  await a.guest('/tickets', { type: 'call' }); // repeat tap: no second buzz
  await a.guest('/messages', { body: 'water please' });
  await a.staff(`/tables/${a.table.id}/messages`, { body: 'coming' });
  await settle();

  assert.deepEqual(sent.map((s) => s.body), ['Call waiter', 'water please']);
  assert.ok(sent.every((s) => s.endpoint.endsWith('/a') && s.title === 'Table 1'));
});

test('expired and disabled subscriptions stop getting pushes', async (t) => {
  const { data, db, sent, restaurant } = await setup(t, { fail: 410 });
  const a = await restaurant('alpha');
  await a.staff('/push/subscribe', phone('a'));
  await a.guest('/tickets', { type: 'call' });
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(data.pushSubscriptions(a.id).length, 0, 'expired one is removed');

  await a.staff('/push/subscribe', phone('a'));
  db.prepare('UPDATE staff SET disabled_at = 1').run();
  assert.equal(data.pushSubscriptions(a.id).length, 0);
});

test('only real push services are accepted', async (t) => {
  const { restaurant, app } = await setup(t);
  const a = await restaurant('alpha');
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://evil.example/x',
    'https://fcm.googleapis.com.evil.example/x']) {
    assert.equal((await a.staff('/push/subscribe', { ...phone('a'), endpoint })).statusCode, 400, endpoint);
  }
  assert.equal((await app.inject({ method: 'POST', url: '/api/staff/push/subscribe', payload: phone('a') })).statusCode, 401);
});

test('the service worker may control the dashboard', async (t) => {
  const { app } = await setup(t);
  const response = await app.inject('/staff/sw.js');
  assert.equal(response.headers['service-worker-allowed'], '/staff');
  assert.doesNotThrow(() => new Function(response.body));
});
