// Adds push notification keys to .env, once. Changing them later unsubscribes every phone.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { generateVAPIDKeys } from 'web-push';

const current = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
if (/^VAPID_PRIVATE_KEY=.+/m.test(current)) {
  console.log('.env already has push keys. Nothing changed.');
} else {
  const { publicKey, privateKey } = generateVAPIDKeys();
  appendFileSync('.env', `\nVAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=mailto:admin@example.com\n`);
  console.log('Added push keys to .env. Change VAPID_SUBJECT to your own email or website.');
}
