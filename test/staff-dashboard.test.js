import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

const passwordHash = await hashPassword('correct horse');

async function setup(t) {
  const db = openDb(':memory:');
  const data = createData(db);
  const app = buildApp({ db, sessionSecret: 'x'.repeat(32), cookieSecure: false });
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
    const get = async (url) => (await app.inject({ url, headers: { cookie } })).json();
    return { id, table, get };
  };

  return { app, data, restaurant };
}

test('the dashboard files are served', async (t) => {
  const { app } = await setup(t);
  assert.match((await app.inject('/staff')).body, /Staff sign in/);

  const script = await app.inject('/staff/app.js');
  assert.match(script.headers['content-type'], /javascript/);
  assert.doesNotThrow(() => new Function(script.body));

  const manifest = (await app.inject('/staff/manifest.webmanifest')).json();
  for (const { src } of manifest.icons) {
    const icon = await app.inject(src);
    assert.equal(icon.headers['content-type'], 'image/png');
    assert.equal(icon.rawPayload.subarray(1, 4).toString(), 'PNG');
  }
});

test('staff see their restaurant name and only their own current chats', async (t) => {
  const { app, data, restaurant } = await setup(t);
  const a = await restaurant('alpha');
  const b = await restaurant('bravo');
  data.createMessage(a.id, a.table, 'guest', 'water please');
  data.createMessage(b.id, b.table, 'guest', 'other place');

  assert.equal((await a.get('/api/staff/me')).restaurant, 'alpha');
  assert.deepEqual((await a.get('/api/staff/chats')).messages.map((m) => m.body), ['water please']);
  assert.ok((await a.get('/api/staff/tickets')).now > 0);
  assert.equal((await app.inject('/api/staff/chats')).statusCode, 401);
});
