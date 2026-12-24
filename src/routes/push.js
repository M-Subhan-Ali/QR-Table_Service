import { isPushEndpoint } from '../push.js';

const endpoint = { type: 'string', maxLength: 1000 };
const key = { type: 'string', minLength: 1, maxLength: 200, pattern: '^[A-Za-z0-9_-]+=*$' };

const subscribeBody = {
  type: 'object',
  required: ['endpoint', 'keys'],
  properties: {
    endpoint,
    keys: { type: 'object', required: ['p256dh', 'auth'], properties: { p256dh: key, auth: key } },
  },
};

const unsubscribeBody = { type: 'object', required: ['endpoint'], properties: { endpoint } };

// Registered inside the signed-in part of the staff routes.
export async function pushRoutes(app, { data, push }) {
  app.get('/push/key', async () => ({ publicKey: push.publicKey }));

  app.post('/push/subscribe', { schema: { body: subscribeBody } }, async ({ user, body }, reply) => {
    if (!isPushEndpoint(body.endpoint)) return reply.code(400).send({ error: 'Unknown push service' });
    data.savePush(user.restaurantId, user.id, body);
    return reply.code(201).send({ ok: true });
  });

  app.post('/push/unsubscribe', { schema: { body: unsubscribeBody } }, async ({ user, body }) => {
    data.removePush(user.restaurantId, body.endpoint);
    return { ok: true };
  });
}
