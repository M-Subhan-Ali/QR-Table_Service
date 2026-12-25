-- A removed table stays in the database because old tickets and chat point to it.
ALTER TABLE tables ADD COLUMN removed_at INTEGER;

-- Goes up when a password is reset or an account disabled, which ends old sign-ins.
ALTER TABLE staff ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
