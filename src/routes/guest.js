import { messageBody } from './schemas.js';

const ticketBody = {
  type: 'object',
  required: ['type'],
  properties: { type: { enum: ['call', 'bill', 'menu'] } },
};

// The table token in the URL is the guest's only identity.
export async function guestRoutes(app, { data, publish, limits }) {
  app.addHook('onRequest', async (request, reply) => {
    if (!limits.ip.allow(request.ip)) return reply.code(429).send({ error: 'Too many requests' });
    const table = data.tableByToken(request.params.token);
    if (!table) return reply.code(404).send({ error: 'Unknown table' });
    // Reading has its own allowance, so a polling phone cannot use up the table's taps.
    const perTable = request.method === 'GET' ? limits.read : limits.table;
    if (!perTable.allow(table.id)) return reply.code(429).send({ error: 'Too many requests' });
    request.table = table;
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
