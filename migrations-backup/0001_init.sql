CREATE TABLE IF NOT EXISTS backups (
  id TEXT NOT NULL,
  part INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (id, part)
);
CREATE INDEX IF NOT EXISTS idx_backups_created ON backups(created_at);
