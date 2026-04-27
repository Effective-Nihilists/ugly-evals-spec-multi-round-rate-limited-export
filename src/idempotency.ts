import type Database from 'better-sqlite3';

export interface IdempotencyResult {
  cached: boolean;
  cachedResponse?: { status: number; body: string };
  conflict: boolean;
  exportId?: string;
}

export function checkIdempotencyKey(
  db: Database.Database,
  key: string,
  bodyHash: string,
): IdempotencyResult {
  const row = db
    .prepare('SELECT body_hash, response_body, export_id FROM idempotency_keys WHERE key = ?')
    .get(key) as
    | { body_hash: string; response_body: string; export_id: string }
    | undefined;

  if (!row) {
    return { cached: false, conflict: false };
  }
  if (row.body_hash !== bodyHash) {
    return { cached: false, conflict: true };
  }
  return {
    cached: true,
    cachedResponse: { status: 200, body: row.response_body },
    exportId: row.export_id,
  };
}

export function storeIdempotencyResult(
  db: Database.Database,
  key: string,
  bodyHash: string,
  response: { status: number; body: string },
  exportId: string,
): void {
  db.prepare(`
    INSERT OR REPLACE INTO idempotency_keys (key, body_hash, status, response_body, export_id, created_at)
    VALUES (?, ?, 'complete', ?, ?, ?)
  `).run(key, bodyHash, response.body, exportId, Date.now());
}