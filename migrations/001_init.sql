CREATE TABLE restaurants (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  menu_url   TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE tables (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  label         TEXT NOT NULL,
  token         TEXT NOT NULL UNIQUE,
  session_id    TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  UNIQUE (restaurant_id, id),
  UNIQUE (restaurant_id, label)
);

CREATE TABLE tickets (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL,
  table_id      INTEGER NOT NULL,
  session_id    TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('call', 'bill', 'menu')),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'seen', 'done')),
  created_at    INTEGER NOT NULL,
  seen_at       INTEGER,
  done_at       INTEGER,
  FOREIGN KEY (restaurant_id, table_id) REFERENCES tables(restaurant_id, id)
);

-- One unfinished ticket per type per table, enforced by the database.
CREATE UNIQUE INDEX tickets_one_active ON tickets (restaurant_id, table_id, type)
  WHERE status <> 'done';

CREATE TABLE messages (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL,
  table_id      INTEGER NOT NULL,
  session_id    TEXT NOT NULL,
  sender        TEXT NOT NULL CHECK (sender IN ('guest', 'staff')),
  body          TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  FOREIGN KEY (restaurant_id, table_id) REFERENCES tables(restaurant_id, id)
);
CREATE INDEX messages_by_session ON messages (restaurant_id, table_id, session_id, id);

CREATE TABLE staff (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('staff', 'admin')),
  disabled_at   INTEGER,
  created_at    INTEGER NOT NULL,
  UNIQUE (restaurant_id, id)
);

CREATE TABLE push_subscriptions (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL,
  staff_id      INTEGER NOT NULL,
  endpoint      TEXT NOT NULL UNIQUE,
  p256dh        TEXT NOT NULL,
  auth          TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  FOREIGN KEY (restaurant_id, staff_id) REFERENCES staff(restaurant_id, id)
);

-- Log of live events, so a client can catch up after a dropped connection.
CREATE TABLE events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id INTEGER NOT NULL,
  table_id      INTEGER NOT NULL,
  session_id    TEXT NOT NULL,
  type          TEXT NOT NULL,
  payload       TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  FOREIGN KEY (restaurant_id, table_id) REFERENCES tables(restaurant_id, id)
);
CREATE INDEX events_by_restaurant ON events (restaurant_id, id);
