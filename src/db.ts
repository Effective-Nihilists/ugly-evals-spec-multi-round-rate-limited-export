import Database from 'better-sqlite3';

export function makeDb(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 0');
  db.exec(`
    CREATE TABLE IF NOT EXISTS records (
      id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      body_hash TEXT NOT NULL,
      status TEXT NOT NULL,
      response_body TEXT NOT NULL,
      export_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rate_limit_buckets (
      user_id TEXT PRIMARY KEY,
      tokens INTEGER NOT NULL,
      last_refill_at INTEGER NOT NULL
    );
  `);
  return db;
}

export function seedRecords(db: Database.Database, n: number, userId = 'u1') {
  const stmt = db.prepare('INSERT INTO records (user_id, payload) VALUES (?, ?)');
  const tx = db.transaction(() => {
    for (let i = 0; i < n; i++) {
      stmt.run(userId, JSON.stringify({ idx: i, value: `v-${i}` }));
    }
  });
  tx();
}