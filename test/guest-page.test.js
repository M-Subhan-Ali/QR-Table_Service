import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brotliDecompressSync } from 'node:zlib';
import { buildApp } from '../src/app.js';
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

async function setup(t, { name = 'Demo', menuUrl = 'https://example.com/menu.pdf' } = {}) {
  const db = openDb(':memory:');
  const data = createData(db);
  const app = buildApp({ db, sessionSecret: 'x'.repeat(32) });
  t.after(async () => {
    await app.close();
    db.close();
  });
  const id = data.createRestaurant(name, menuUrl);
  const table = data.createTable(id, 'Table 7');
  const load = (headers = {}) => app.inject({ url: `/t/${table.token}`, headers });
  return { app, data, id, table, load };
}

test('the page shows the restaurant, table and four buttons', async (t) => {
  const { load } = await setup(t);
  const response = await load();
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
  for (const text of ['Demo', 'Table 7', 'Call Waiter', 'Request Bill', 'View Menu', 'Chat with Waiter']) {
    assert.ok(response.body.includes(text), text);
  }
  assert.match(response.body, /href="https:\/\/example\.com\/menu\.pdf"/);
  assert.doesNotMatch(response.body, /\{\{\w+\}\}/, 'every placeholder is filled');
  assert.doesNotMatch(response.body, /<script[^>]+src=|<link[^>]+stylesheet|<img/, 'no second request');
});

test('the page script is valid JavaScript', async (t) => {
  const { load } = await setup(t);
  const [, script] = (await load()).body.match(/<script>([\s\S]*?)<\/script>/);
  assert.doesNotThrow(() => new Function(script));
});

test('names are escaped and unsafe menu links are dropped', async (t) => {
  const { load } = await setup(t, { name: '<img src=x> {{boot}}', menuUrl: 'javascript:alert(1)' });
  const { body } = await load();
  assert.doesNotMatch(body, /<img|javascript:/);
  assert.match(body, /<button class="btn" type="button" id="menu">/);
});

test('the page stays under 30 KB compressed', async (t) => {
  const { load } = await setup(t);
  const response = await load({ 'accept-encoding': 'gzip, br' });
  assert.equal(response.headers['content-encoding'], 'br');
  assert.ok(response.rawPayload.length < 30 * 1024, `${response.rawPayload.length} bytes`);
  assert.match(brotliDecompressSync(response.rawPayload).toString(), /Call Waiter/);
});

test('an unknown table link gets a friendly 404', async (t) => {
  const { app } = await setup(t);
  const response = await app.inject('/t/nope');
  assert.equal(response.statusCode, 404);
  assert.match(response.body, /ask a waiter/);
});

test('the state says when there is a new reply', async (t) => {
  const { app, data, id, table } = await setup(t);
  const state = async () => (await app.inject(`/api/t/${table.token}`)).json();
  assert.equal((await state()).latestReplyId, 0);
  const reply = data.createMessage(id, table, 'staff', 'On my way');
  data.createMessage(id, table, 'guest', 'Thanks');
  const after = await state();
  assert.equal(after.latestReplyId, reply.id);
  assert.ok(after.latestMessageId > reply.id);
});
