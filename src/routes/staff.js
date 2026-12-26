import { COOKIE, checkLogin, readSession, setSession } from '../auth.js';
import { guardRoutes } from './guard.js';
import { pushRoutes } from './push.js';
import { idParams, messageBody } from './schemas.js';

const loginBody = {
  type: 'object',
  required: ['email', 'password'],
  properties: {
    email: { type: 'string', maxLength: 200 },
    password: { type: 'string', maxLength: 200 },
  },
};

export async function staffRoutes(app, { data, publish, limits, cookieSecure, push, guard }) {
  app.post('/login', { schema: { body: loginBody } }, async (request, reply) => {
    if (!limits.login.allow(request.ip)) return reply.code(429).send({ error: 'Too many attempts' });
    const user = await checkLogin(data, request.body.email, request.body.password);
    if (!user) return reply.code(401).send({ error: 'Wrong email or password' });
    setSession(reply, user, cookieSecure);
    return { email: user.email, role: user.role };
  });

  app.post('/logout', async (request, reply) => {
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  // Everything registered in here needs a session.
  app.register(async (signedIn) => {
    signedIn.addHook('onRequest', async (request, reply) => {
      request.user = readSession(app, data, request.headers.cookie);
      if (!request.user) return reply.code(401).send({ error: 'Sign in first' });
    });

    signedIn.register(pushRoutes, { data, push });
    signedIn.register(guardRoutes, { data, guard });

    signedIn.get('/me', async ({ user }) => ({
      email: user.email,
      role: user.role,
      restaurant: data.restaurant(user.restaurantId).name,
    }));

    signedIn.get('/chats', async ({ user }) => ({
      messages: data.currentMessages(user.restaurantId),
    }));

    signedIn.get('/tickets', async ({ user }) => ({
      now: Date.now(), // lets the dashboard show waiting times even if the tablet clock is wrong
      tickets: data.openTickets(user.restaurantId),
      lastEventId: data.lastEventId(user.restaurantId),
    }));

    const actions = { seen: data.markSeen, done: data.markDone };
    for (const [action, mark] of Object.entries(actions)) {
      signedIn.post(`/tickets/:id/${action}`, { schema: { params: idParams } }, async ({ user, params }, reply) => {
        const ticket = data.ticket(user.restaurantId, params.id);
        if (!ticket) return reply.code(404).send({ error: 'No such ticket' });
        const table = data.table(user.restaurantId, ticket.tableId);
        return {
          ticket: publish(table, 'ticket.updated', () => {
            const changed = mark(user.restaurantId, ticket.id);
            return { value: data.ticket(user.restaurantId, ticket.id), changed };
          }),
        };
      });
    }

    signedIn.post('/tables/:id/messages', { schema: { params: idParams, body: messageBody } },
      async ({ user, params, body }, reply) => {
        const table = data.table(user.restaurantId, params.id);
        if (!table) return reply.code(404).send({ error: 'No such table' });
        const message = publish(table, 'message.created', () => ({
          value: data.createMessage(user.restaurantId, table, 'staff', body.body.trim()),
          changed: true,
        }));
        return reply.code(201).send({ message });
      });
  });
}
