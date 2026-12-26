// The only place with SQL. Every function takes restaurantId, except the three
// that find out who is asking (tableByToken, staffByEmail, createRestaurant) and
// pruneGuestRequests, which deletes old log entries everywhere.
import { randomBytes } from 'node:crypto';

const newSecret = () => randomBytes(16).toString('base64url'); // 128 bits

const TICKET = `SELECT k.id, k.table_id AS tableId, t.label AS tableLabel, k.type, k.status,
  k.created_at AS createdAt, k.seen_at AS seenAt, k.done_at AS doneAt
  FROM tickets k JOIN tables t ON t.restaurant_id = k.restaurant_id AND t.id = k.table_id`;

const MESSAGE = `SELECT m.id, m.table_id AS tableId, t.label AS tableLabel, m.sender, m.body,
  m.created_at AS createdAt
  FROM messages m JOIN tables t ON t.restaurant_id = m.restaurant_id AND t.id = m.table_id`;

const TABLE = `SELECT id, restaurant_id AS restaurantId, label, token, session_id AS sessionId,
  muted_until AS mutedUntil FROM tables`;

const STAFF = `SELECT id, restaurant_id AS restaurantId, email, password_hash AS passwordHash, role,
  disabled_at AS disabledAt, session_version AS sessionVersion FROM staff`;

export function createData(db) {
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);

  const ticket = (restaurantId, id) =>
    get(`${TICKET} WHERE k.restaurant_id = ? AND k.id = ?`, restaurantId, id);
  const activeTicket = (restaurantId, tableId, type) =>
    get(`${TICKET} WHERE k.restaurant_id = ? AND k.table_id = ? AND k.type = ? AND k.status <> 'done'`,
      restaurantId, tableId, type);

  return {
    transaction: (fn) => db.transaction(fn)(),

    createRestaurant(name, menuUrl = null) {
      return Number(run('INSERT INTO restaurants (name, menu_url, created_at) VALUES (?, ?, ?)',
        name, menuUrl, Date.now()).lastInsertRowid);
    },
    restaurant: (restaurantId) =>
      get('SELECT id, name, menu_url AS menuUrl FROM restaurants WHERE id = ?', restaurantId),

    createTable(restaurantId, label) {
      const { lastInsertRowid } = run(
        'INSERT INTO tables (restaurant_id, label, token, session_id, created_at) VALUES (?, ?, ?, ?, ?)',
        restaurantId, label, newSecret(), newSecret(), Date.now());
      return this.table(restaurantId, Number(lastInsertRowid));
    },
    table: (restaurantId, id) =>
      get(`${TABLE} WHERE restaurant_id = ? AND id = ? AND removed_at IS NULL`, restaurantId, id),
    tableByToken: (token) => get(`${TABLE} WHERE token = ? AND removed_at IS NULL`, token),
    tables: (restaurantId) => all(`${TABLE} WHERE restaurant_id = ? AND removed_at IS NULL ORDER BY id`, restaurantId),
    tableByLabel: (restaurantId, label) =>
      get(`${TABLE} WHERE restaurant_id = ? AND label = ? AND removed_at IS NULL`, restaurantId, label),
    renameTable: (restaurantId, id, label) =>
      run('UPDATE tables SET label = ? WHERE restaurant_id = ? AND id = ?', label, restaurantId, id),
    // The label is changed so that a new table can use the old one.
    removeTable: (restaurantId, id) =>
      run("UPDATE tables SET removed_at = ?, token = ?, label = label || ' (removed ' || id || ')' WHERE restaurant_id = ? AND id = ?",
        Date.now(), newSecret(), restaurantId, id),
    rotateToken: (restaurantId, id) =>
      run('UPDATE tables SET token = ? WHERE restaurant_id = ? AND id = ?', newSecret(), restaurantId, id),
    // A new session ID leaves the old chat behind.
    resetTable(restaurantId, table) {
      run("UPDATE tickets SET status = 'done', done_at = ? WHERE restaurant_id = ? AND table_id = ? AND status <> 'done'",
        Date.now(), restaurantId, table.id);
      run('UPDATE tables SET session_id = ?, muted_until = NULL WHERE restaurant_id = ? AND id = ?', newSecret(), restaurantId, table.id);
    },
    setMenuUrl: (restaurantId, menuUrl) =>
      run('UPDATE restaurants SET menu_url = ? WHERE id = ?', menuUrl, restaurantId),

    setMute: (restaurantId, id, until) =>
      run('UPDATE tables SET muted_until = ? WHERE restaurant_id = ? AND id = ?', until, restaurantId, id),
    mutedTables: (restaurantId, now) =>
      all(`SELECT id AS tableId, label AS tableLabel, muted_until AS until FROM tables
           WHERE restaurant_id = ? AND muted_until > ? AND removed_at IS NULL ORDER BY id`, restaurantId, now),

    blockDevice: (restaurantId, tableId, device) =>
      run('INSERT OR IGNORE INTO blocked_devices (restaurant_id, device, table_id, created_at) VALUES (?, ?, ?, ?)',
        restaurantId, device, tableId, Date.now()),
    unblockDevice: (restaurantId, device) =>
      run('DELETE FROM blocked_devices WHERE restaurant_id = ? AND device = ?', restaurantId, device),
    isBlocked: (restaurantId, device) =>
      Boolean(get('SELECT 1 FROM blocked_devices WHERE restaurant_id = ? AND device = ?', restaurantId, device)),
    blockedDevices: (restaurantId) =>
      all(`SELECT b.device, t.label AS tableLabel FROM blocked_devices b
           JOIN tables t ON t.restaurant_id = b.restaurant_id AND t.id = b.table_id
           WHERE b.restaurant_id = ? ORDER BY b.created_at DESC`, restaurantId),

    logGuest(restaurantId, tableId, { device, ip, action, status }) {
      run(`INSERT INTO guest_requests (restaurant_id, table_id, device, ip, action, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`, restaurantId, tableId, device, ip, action, status, Date.now());
    },
    // Phones that tapped or wrote lately and are not blocked, busiest first.
    recentDevices: (restaurantId, since) =>
      all(`SELECT r.device, r.table_id AS tableId, t.label AS tableLabel, COUNT(*) AS requests
           FROM guest_requests r JOIN tables t ON t.restaurant_id = r.restaurant_id AND t.id = r.table_id
           WHERE r.restaurant_id = ? AND r.created_at > ? AND r.device IS NOT NULL AND r.action <> 'page'
             AND r.device NOT IN (SELECT device FROM blocked_devices WHERE restaurant_id = r.restaurant_id)
           GROUP BY r.device, r.table_id ORDER BY requests DESC LIMIT 20`, restaurantId, since),
    pruneGuestRequests: (before) => run('DELETE FROM guest_requests WHERE created_at < ?', before),

    createStaff(restaurantId, { email, passwordHash, role }) {
      return Number(run(
        'INSERT INTO staff (restaurant_id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
        restaurantId, email, passwordHash, role, Date.now()).lastInsertRowid);
    },
    staff: (restaurantId, id) => get(`${STAFF} WHERE restaurant_id = ? AND id = ?`, restaurantId, id),
    staffByEmail: (email) => get(`${STAFF} WHERE email = ?`, email),
    staffList: (restaurantId) =>
      all('SELECT id, email, role, disabled_at IS NOT NULL AS disabled FROM staff WHERE restaurant_id = ? ORDER BY id',
        restaurantId),
    setDisabled: (restaurantId, id, disabled) =>
      run('UPDATE staff SET disabled_at = ? WHERE restaurant_id = ? AND id = ?',
        disabled ? Date.now() : null, restaurantId, id),
    setPassword: (restaurantId, id, passwordHash) =>
      run('UPDATE staff SET password_hash = ? WHERE restaurant_id = ? AND id = ?', passwordHash, restaurantId, id),
    endSessions(restaurantId, id) {
      run('UPDATE staff SET session_version = session_version + 1 WHERE restaurant_id = ? AND id = ?', restaurantId, id);
      run('DELETE FROM push_subscriptions WHERE restaurant_id = ? AND staff_id = ?', restaurantId, id);
    },

    createTicket(restaurantId, table, type) {
      const existing = activeTicket(restaurantId, table.id, type);
      if (existing) return { ticket: existing, created: false };
      const { lastInsertRowid } = run(
        'INSERT INTO tickets (restaurant_id, table_id, session_id, type, created_at) VALUES (?, ?, ?, ?, ?)',
        restaurantId, table.id, table.sessionId, type, Date.now());
      return { ticket: ticket(restaurantId, Number(lastInsertRowid)), created: true };
    },
    ticket,
    openTickets: (restaurantId) =>
      all(`${TICKET} WHERE k.restaurant_id = ? AND k.status <> 'done' ORDER BY k.id DESC`, restaurantId),
    tableTickets: (restaurantId, table) =>
      all(`${TICKET} WHERE k.restaurant_id = ? AND k.table_id = ? AND k.session_id = ? AND k.status <> 'done'`,
        restaurantId, table.id, table.sessionId),
    markSeen: (restaurantId, id) =>
      run("UPDATE tickets SET status = 'seen', seen_at = ? WHERE restaurant_id = ? AND id = ? AND status = 'open'",
        Date.now(), restaurantId, id).changes === 1,
    markDone: (restaurantId, id) =>
      run("UPDATE tickets SET status = 'done', done_at = ? WHERE restaurant_id = ? AND id = ? AND status <> 'done'",
        Date.now(), restaurantId, id).changes === 1,

    createMessage(restaurantId, table, sender, body) {
      const { lastInsertRowid } = run(
        'INSERT INTO messages (restaurant_id, table_id, session_id, sender, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        restaurantId, table.id, table.sessionId, sender, body, Date.now());
      return get(`${MESSAGE} WHERE m.restaurant_id = ? AND m.id = ?`, restaurantId, Number(lastInsertRowid));
    },
    messages: (restaurantId, table) =>
      all(`${MESSAGE} WHERE m.restaurant_id = ? AND m.table_id = ? AND m.session_id = ? ORDER BY m.id DESC LIMIT 100`,
        restaurantId, table.id, table.sessionId).reverse(),

    // A phone has one subscription. Signing in as someone else on it moves it to them.
    savePush(restaurantId, staffId, { endpoint, keys }) {
      run(`INSERT INTO push_subscriptions (restaurant_id, staff_id, endpoint, p256dh, auth, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (endpoint) DO UPDATE SET restaurant_id = excluded.restaurant_id,
             staff_id = excluded.staff_id, p256dh = excluded.p256dh, auth = excluded.auth`,
        restaurantId, staffId, endpoint, keys.p256dh, keys.auth, Date.now());
    },
    pushSubscriptions: (restaurantId) =>
      all(`SELECT p.id, p.endpoint, p.p256dh, p.auth FROM push_subscriptions p
           JOIN staff s ON s.restaurant_id = p.restaurant_id AND s.id = p.staff_id
           WHERE p.restaurant_id = ? AND s.disabled_at IS NULL`, restaurantId),
    removePush: (restaurantId, endpoint) =>
      run('DELETE FROM push_subscriptions WHERE restaurant_id = ? AND endpoint = ?', restaurantId, endpoint),
    removePushById: (restaurantId, id) =>
      run('DELETE FROM push_subscriptions WHERE restaurant_id = ? AND id = ?', restaurantId, id),

    // Chat of every table's current session, for the staff dashboard.
    currentMessages: (restaurantId) =>
      all(`${MESSAGE} WHERE m.restaurant_id = ? AND m.session_id = t.session_id ORDER BY m.id DESC LIMIT 500`,
        restaurantId).reverse(),

    // Newest message of any kind and newest staff reply (0 if none), for a cheap "anything new?" check.
    latestMessages: (restaurantId, table) =>
      get(`SELECT COALESCE(MAX(id), 0) AS latestMessageId,
             COALESCE(MAX(CASE WHEN sender = 'staff' THEN id END), 0) AS latestReplyId
           FROM messages WHERE restaurant_id = ? AND table_id = ? AND session_id = ?`,
        restaurantId, table.id, table.sessionId),

    addEvent(restaurantId, table, type, data) {
      const { lastInsertRowid } = run(
        'INSERT INTO events (restaurant_id, table_id, session_id, type, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        restaurantId, table.id, table.sessionId, type, JSON.stringify(data), Date.now());
      return { id: Number(lastInsertRowid), type, data };
    },
    lastEventId: (restaurantId) =>
      get('SELECT COALESCE(MAX(id), 0) AS id FROM events WHERE restaurant_id = ?', restaurantId).id,
    // Pass a table to limit the result to that table's current session.
    eventsAfter(restaurantId, after, table) {
      const rows = table
        ? all('SELECT id, type, payload FROM events WHERE restaurant_id = ? AND id > ? AND table_id = ? AND session_id = ? ORDER BY id',
            restaurantId, after, table.id, table.sessionId)
        : all('SELECT id, type, payload FROM events WHERE restaurant_id = ? AND id > ? ORDER BY id',
            restaurantId, after);
      return rows.map((r) => ({ id: r.id, type: r.type, data: JSON.parse(r.payload) }));
    },
  };
}
