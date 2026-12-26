-- A table that sends too much is muted until this time.
ALTER TABLE tables ADD COLUMN muted_until INTEGER;

-- Phones that staff have blocked, known by the cookie the guest page sets.
CREATE TABLE blocked_devices (
  restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  device        TEXT NOT NULL,
  table_id      INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (restaurant_id, device),
  FOREIGN KEY (restaurant_id, table_id) REFERENCES tables(restaurant_id, id)
);

-- What guests did, from where and when. Deleted after 30 days.
CREATE TABLE guest_requests (
  id            INTEGER PRIMARY KEY,
  restaurant_id INTEGER NOT NULL,
  table_id      INTEGER NOT NULL,
  device        TEXT,
  ip            TEXT NOT NULL,
  action        TEXT NOT NULL,
  status        INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  FOREIGN KEY (restaurant_id, table_id) REFERENCES tables(restaurant_id, id)
);
CREATE INDEX guest_requests_by_time ON guest_requests (restaurant_id, created_at);
CREATE INDEX guest_requests_by_age ON guest_requests (created_at);
