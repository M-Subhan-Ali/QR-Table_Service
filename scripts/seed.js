// Creates one demo restaurant, one staff user and five tables.
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../src/auth.js';
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

const email = 'staff@demo.test';
const data = createData(openDb());

if (data.staffByEmail(email)) {
  console.log('The demo restaurant already exists. Delete the data/ folder to start again.');
  process.exit(0);
}

const password = randomBytes(9).toString('base64url');
const passwordHash = await hashPassword(password);
const tables = data.transaction(() => {
  const restaurantId = data.createRestaurant('Demo Restaurant', 'https://example.com/menu.pdf');
  data.createStaff(restaurantId, { email, passwordHash, role: 'staff' });
  return [1, 2, 3, 4, 5].map((n) => data.createTable(restaurantId, `Table ${n}`));
});

console.log(`Staff sign-in: ${email} / ${password}`);
for (const table of tables) console.log(`${table.label}: token ${table.token}`);
