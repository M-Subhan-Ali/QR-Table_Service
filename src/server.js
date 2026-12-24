import { buildApp } from './app.js';
import { openDb } from './db.js';

// Table tokens appear in URLs and act as passwords, so keep them out of the logs.
const hideToken = (url) => url.replace(/(\/api\/t\/|\/t\/|token=)[^/?&]+/g, '$1***');

const app = buildApp({
  db: openDb(),
  sessionSecret: process.env.SESSION_SECRET,
  cookieSecure: process.env.COOKIE_SECURE !== 'false',
  vapid: {
    publicKey: process.env.VAPID_PUBLIC_KEY,
    privateKey: process.env.VAPID_PRIVATE_KEY,
    subject: process.env.VAPID_SUBJECT,
  },
  logger: {
    serializers: {
      req: (request) => ({ method: request.method, url: hideToken(request.url), ip: request.ip }),
    },
  },
});

try {
  await app.listen({
    host: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 3000),
  });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
