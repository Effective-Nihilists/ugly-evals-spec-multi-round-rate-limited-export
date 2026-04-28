import type Database from 'better-sqlite3';

export interface IdempotencyResult {
  cached: boolean;
  cachedBody?: string;
  cachedResponse?: { status: number; body: string; exportId: string };
  conflict: boolean;
}

export function checkIdempotencyKey(
  db: Database.Database,
  key: string | undefined,
  bodyHash: string,
): IdempotencyResult {
  if (!key) return { cached: false, conflict: false };
  const row = db
    .prepare(
      'SELECT body_hash, status, body, export_id FROM idempotency_keys WHERE key = ?',
    )
    .get(key) as
    | { body_hash: string; status: number; body: string; export_id: string }
    | undefined;
  if (!row) return { cached: false, conflict: false };
  if (row.body_hash !== bodyHash) {
    return { cached: false, conflict: true };
  }
  return {
    cached: true,
    cachedBody: row.body_hash,
    cachedResponse: {
      status: row.status,
      body: row.body,
      exportId: row.export_id,
    },
    conflict: false,
  };
}

export function storeIdempotencyResult(
  db: Database.Database,
  key: string,
  bodyHash: string,
  response: { status: number; body: string; exportId: string },
): void {
  db.prepare(
    `INSERT OR REPLACE INTO idempotency_keys
     (key, body_hash, status, body, export_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    key,
    bodyHash,
    response.status,
    response.body,
    response.exportId,
    Date.now(),
  );
}
