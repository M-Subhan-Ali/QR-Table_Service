// Sets up a new customer: the restaurant, its admin account and its first tables.
//   npm run create-restaurant -- --name "Cafe Roma" --email owner@example.com --tables 10
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { hashPassword } from '../src/auth.js';
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

const { values } = parseArgs({
  options: { name: { type: 'string' }, email: { type: 'string' }, tables: { type: 'string', default: '10' } },
});
const name = values.name?.trim();
const email = values.email?.trim();
const count = Number(values.tables);

function stop(message) {
  console.log(message);
  process.exit(1);
}
if (!name || !email?.includes('@') || !Number.isInteger(count) || count < 0 || count > 200) {
  stop('Usage: npm run create-restaurant -- --name "Cafe Roma" --email owner@example.com --tables 10');
}

const data = createData(openDb());
const password = randomBytes(9).toString('base64url');
const passwordHash = await hashPassword(password);
if (data.staffByEmail(email)) stop(`${email} is already in use.`);

data.transaction(() => {
  const restaurantId = data.createRestaurant(name);
  data.createStaff(restaurantId, { email, passwordHash, role: 'admin' });
  for (let n = 1; n <= count; n++) data.createTable(restaurantId, `Table ${n}`);
});

console.log(`Created "${name}" with ${count} tables.`);
console.log(`Admin sign-in: ${email} / ${password}`);
console.log('Next: open /admin to set the menu, add staff and print the QR codes.');
