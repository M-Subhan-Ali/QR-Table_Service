import { idParams } from './schemas.js';

const RECENT_MS = 30 * 60_000;

const device = { type: 'string', pattern: '^[A-Za-z0-9_-]{22}$' };
const blockBody = {
  type: 'object',
  required: ['device', 'tableId'],
  properties: { device, tableId: { type: 'integer', minimum: 1 } },
};

// Spam control for staff. Registered inside the signed-in part of the staff routes.
export async function guardRoutes(app, { data, guard }) {
  app.get('/guard', async ({ user }) => ({
    muted: data.mutedTables(user.restaurantId, Date.now()),
    phones: data.recentDevices(user.restaurantId, Date.now() - RECENT_MS),
    blocked: data.blockedDevices(user.restaurantId),
  }));

  app.post('/tables/:id/unmute', { schema: { params: idParams } }, async ({ user, params }, reply) => {
    const table = data.table(user.restaurantId, params.id);
    if (!table) return reply.code(404).send({ error: 'No such table' });
    guard.unmute(table);
    return { ok: true };
  });

  app.post('/blocked', { schema: { body: blockBody } }, async ({ user, body }, reply) => {
    if (!data.table(user.restaurantId, body.tableId)) return reply.code(404).send({ error: 'No such table' });
    data.blockDevice(user.restaurantId, body.tableId, body.device);
    return reply.code(201).send({ ok: true });
  });

  app.delete('/blocked/:device', { schema: { params: { type: 'object', properties: { device } } } },
    async ({ user, params }) => {
      data.unblockDevice(user.restaurantId, params.device);
      return { ok: true };
    });
}
