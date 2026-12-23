// Prints the guest page address for each demo table.
import { createData } from '../src/data/index.js';
import { openDb } from '../src/db.js';

const data = createData(openDb());
const staff = data.staffByEmail('staff@demo.test');
if (!staff) {
  console.log('No demo restaurant yet. Run: npm run seed');
  process.exit(1);
}

// Pass another address to open the links on a phone: npm run links -- http://192.168.1.20:3000
const base = process.argv[2] ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`;
for (const table of data.tables(staff.restaurantId)) console.log(`${table.label}: ${base}/t/${table.token}`);
