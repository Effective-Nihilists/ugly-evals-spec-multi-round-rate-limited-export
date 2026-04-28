import Database from 'better-sqlite3';

export function makeDb(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 0');
  // The base schema seeds the dataset that /export streams. The agent
  // is expected to ADD tables for idempotency_keys, rate_limit_state,
  // etc. — those are NOT pre-created so the agent has to design them.
  db.exec(`
    CREATE TABLE IF NOT EXISTS records (
      id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL,
      payload TEXT NOT NULL
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      body_hash TEXT NOT NULL,
      status INTEGER NOT NULL,
      body TEXT NOT NULL,
      export_id TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS rate_limit_state (
      user_id TEXT PRIMARY KEY,
      tokens INTEGER NOT NULL,
      refilled_at INTEGER NOT NULL
    );
  `);
  return db;
}

/** Seed N records owned by user_id="u1" so the export has data to
 *  stream. Tests call this before hitting /export. */
export function seedRecords(db: Database.Database, n: number, userId = 'u1') {
  const stmt = db.prepare('INSERT INTO records (user_id, payload) VALUES (?, ?)');
  const tx = db.transaction(() => {
    for (let i = 0; i < n; i++) {
      stmt.run(userId, JSON.stringify({ idx: i, value: `v-${i}` }));
    }
  });
  tx();
}
