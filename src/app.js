import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { createData } from './data/index.js';
import { createPublisher } from './events.js';
import { createGuard } from './guard.js';
import { addSecurityHeaders } from './headers.js';
import { createHumanCheck } from './human.js';
import { createPush } from './push.js';
import { createLimiter, defaultLimits } from './limits.js';
import { createHub } from './realtime.js';
import { adminRoutes, menuRoutes } from './routes/admin.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { guestRoutes } from './routes/guest.js';
import { pageRoutes } from './routes/page.js';
import { staffRoutes } from './routes/staff.js';

const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tableside</title>
<body style="font-family:system-ui,sans-serif;text-align:center;padding:4rem 1rem">
<h1>Hello from Tableside</h1>
</body>
</html>`;

export function buildApp({ db, sessionSecret, cookieSecure = true, limits = {}, vapid, sendPush,
  uploadDir = 'data/uploads', publicUrl, turnstile, ...options }) {
  if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters');
  }
  // Trust X-Forwarded-For only from Caddy on this machine.
  const app = Fastify({ trustProxy: 'loopback', bodyLimit: 16 * 1024, ...options });

  const max = { ...defaultLimits, ...limits };
  const limiters = {
    ip: createLimiter({ max: max.guestIp }),
    table: createLimiter({ max: max.guestTable }),
    read: createLimiter({ max: max.guestRead }),
    login: createLimiter({ max: max.login }),
  };
  app.addHook('onClose', async () => Object.values(limiters).forEach((l) => l.stop()));

  addSecurityHeaders(app, { https: cookieSecure });
  const data = createData(db);
  app.register(cookie, { secret: sessionSecret });
  const push = createPush(data, { vapid, send: sendPush, log: app.log });
  const hub = createHub(app, data, limiters);
  const publish = createPublisher(data, hub, push);
  const guard = createGuard(data, publish, limiters, app.log);
  app.addHook('onClose', async () => guard.stop());
  const human = createHumanCheck(turnstile);

  // For an uptime monitor: fails if the database cannot answer.
  app.get('/healthz', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    try {
      db.prepare('SELECT 1').get();
    } catch (error) {
      request.log.error(error);
      return reply.code(503).send({ ok: false });
    }
    return { ok: true };
  });

  app.get('/', async (request, reply) => reply.type('text/html; charset=utf-8').send(page));
  app.register(pageRoutes, { data, limits: limiters, guard, human, cookieSecure });
  app.register(dashboardRoutes);
  app.register(menuRoutes, { uploadDir });
  app.register(adminRoutes, { prefix: '/api/admin', data, publish, hub, limits: limiters, uploadDir, publicUrl });
  app.register(guestRoutes,{ prefix: '/api/t/:token', data, publish, limits: limiters, guard, human, cookieSecure });
  app.register(staffRoutes, { prefix: '/api/staff', data, publish, limits: limiters, cookieSecure, push, guard });
  return app;
}
