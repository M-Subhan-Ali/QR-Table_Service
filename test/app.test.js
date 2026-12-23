import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';

test('home page loads', async () => {
  const app = buildApp();
  const response = await app.inject('/');
  assert.equal(response.statusCode, 200);
  assert.match(response.body, /Hello from Tableside/);
  await app.close();
});
