import { WebSocketServer } from 'ws';
import { readSession } from './auth.js';

const HEARTBEAT_MS = 25_000;

// Guests connect to /ws?token=..., staff to /ws with their session cookie.
// Add &after=<last event id> to receive what was missed.
export function createHub(app, data, limits) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const staffRooms = new Map(); // restaurantId -> Set of sockets
  const tableRooms = new Map(); // tableId -> Set of sockets

  const send = (socket, message) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  };

  function join(rooms, key, socket) {
    if (!rooms.has(key)) rooms.set(key, new Set());
    rooms.get(key).add(socket);
    socket.on('close', () => {
      const room = rooms.get(key);
      room?.delete(socket);
      if (room?.size === 0) rooms.delete(key);
    });
  }

  function reject(socket, status) {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }

  // Browsers send Origin. Refuse pages from other sites.
  function sameOrigin({ headers }) {
    if (!headers.origin) return true;
    try {
      return new URL(headers.origin).host === headers.host;
    } catch {
      return false;
    }
  }

  function clientIp(request) {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
    const forwarded = local && request.headers['x-forwarded-for'];
    return forwarded ? forwarded.split(',').pop().trim() : request.socket.remoteAddress;
  }

  function onUpgrade(request, socket, head) {
    socket.on('error', () => socket.destroy());
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname !== '/ws') return reject(socket, '404 Not Found');
    if (!sameOrigin(request)) return reject(socket, '403 Forbidden');

    const token = url.searchParams.get('token');
    let table;
    let user;
    if (token !== null) {
      if (!limits.ip.allow(clientIp(request))) return reject(socket, '429 Too Many Requests');
      table = data.tableByToken(token);
      if (!table) return reject(socket, '404 Not Found');
      if (!limits.read.allow(table.id)) return reject(socket, '429 Too Many Requests');
    } else {
      user = readSession(app, data, request.headers.cookie);
      if (!user) return reject(socket, '401 Unauthorized');
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.alive = true;
      ws.expiresAt = user?.expiresAt;
      ws.staffId = user?.id;
      ws.on('pong', () => { ws.alive = true; });
      ws.on('error', () => ws.terminate());

      const restaurantId = table?.restaurantId ?? user.restaurantId;
      if (table) join(tableRooms, table.id, ws);
      else join(staffRooms, restaurantId, ws);

      // Joining and replaying happen in one synchronous step, so no event slips between.
      const after = Number.parseInt(url.searchParams.get('after'), 10);
      if (after >= 0) for (const event of data.eventsAfter(restaurantId, after, table)) send(ws, event);
      send(ws, { type: 'ready', lastEventId: data.lastEventId(restaurantId) });
    });
  }

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive || ws.expiresAt <= Date.now()) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);

  app.server.on('upgrade', onUpgrade);
  app.addHook('preClose', async () => {
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.terminate();
  });

  return {
    disconnectTable(tableId) {
      for (const ws of tableRooms.get(tableId) ?? []) ws.terminate();
    },
    disconnectStaff(restaurantId, staffId) {
      for (const ws of staffRooms.get(restaurantId) ?? []) if (ws.staffId === staffId) ws.terminate();
    },
    broadcast(table, event) {
      for (const ws of staffRooms.get(table.restaurantId) ?? []) send(ws, event);
      for (const ws of tableRooms.get(table.id) ?? []) send(ws, event);
    },
  };
}
