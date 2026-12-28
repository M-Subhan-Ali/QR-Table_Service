import { deviceOf } from '../guard.js';
import { messageBody } from './schemas.js';

const ticketBody = {
  type: 'object',
  required: ['type'],
  properties: { type: { enum: ['call', 'bill', 'menu'] } },
};

const verifyBody = {
  type: 'object',
  required: ['token'],
  properties: { token: { type: 'string', minLength: 1, maxLength: 2048 } },
};

// The table token in the URL is the guest's only identity.
export async function guestRoutes(app, { data, publish, limits, guard, human, cookieSecure }) {
  app.addHook('onRequest', async (request, reply) => {
    if (!limits.ip.allow(request.ip)) return reply.code(429).send({ error: 'Too many requests' });
    const table = data.tableByToken(request.params.token);
    if (!table) return reply.code(404).send({ error: 'Unknown table' });
    request.table = table;
    // Reading has its own allowance, so a polling phone cannot use up the table's taps.
    if (request.method !== 'POST') {
      if (!limits.read.allow(table.id)) return reply.code(429).send({ error: 'Too many requests' });
      return;
    }
    const device = deviceOf(request);
    if (device && data.isBlocked(table.restaurantId, device)) {
      return reply.code(403).send({ error: 'Please ask a waiter' });
    }
    const muted = () => reply.code(429).send({ error: 'This table is muted. Please ask a waiter' });
    if (table.mutedUntil > Date.now()) return muted();
    // Before the table's allowance, so a script that fails the check cannot mute the table.
    if (human) {
      if (request.routeOptions.url.endsWith('/verify')) return;
      if (!human.passed(request)) return reply.code(428).send({ error: 'Check needed' });
    }
    if (!limits.table.allow(table.id)) {
      guard.mute(table);
      return muted();
    }
  });

  // Every tap and message is logged, refused ones too.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.table && request.method === 'POST') {
      guard.record(request, request.table, request.routeOptions.url.split('/').pop(), reply.statusCode);
    }
    return payload;
  });

  app.get('/', async ({ table }) => {
    const { name, menuUrl } = data.restaurant(table.restaurantId);
    return {
      restaurant: { name, menuUrl },
      table: { label: table.label, sessionId: table.sessionId },
      tickets: data.tableTickets(table.restaurantId, table),
      ...data.latestMessages(table.restaurantId, table),
      lastEventId: data.lastEventId(table.restaurantId),
    };
  });

  app.post('/tickets', { schema: { body: ticketBody } }, async ({ table, body }, reply) => {
    let created = false;
    const ticket = publish(table, 'ticket.created', () => {
      const result = data.createTicket(table.restaurantId, table, body.type);
      created = result.created;
      return { value: result.ticket, changed: result.created };
    });
    return reply.code(created ? 201 : 200).send({ ticket, created });
  });

  if (human) {
    app.post('/verify', { schema: { body: verifyBody } }, async (request, reply) => {
      let ok;
      try {
        ok = await human.verify(request.body.token, request.ip);
      } catch (error) {
        request.log.error(error);
        return reply.code(503).send({ error: 'Please ask a waiter' });
      }
      if (!ok) return reply.code(403).send({ error: 'Please ask a waiter' });
      human.remember(request, reply, cookieSecure);
      return { ok: true };
    });
  }

  app.get('/messages', async ({ table }) => ({
    messages: data.messages(table.restaurantId, table),
  }));

  app.post('/messages', { schema: { body: messageBody } }, async ({ table, body }, reply) => {
    const message = publish(table, 'message.created', () => ({
      value: data.createMessage(table.restaurantId, table, 'guest', body.body.trim()),
      changed: true,
    }));
    return reply.code(201).send({ message });
  });
}
