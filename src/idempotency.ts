// STUB — currently ignores Idempotency-Key entirely. The agent must
// implement: same key + same body → cached response; same key +
// different body → 409. Persisted in SQLite so retries across
// restarts still dedupe.
import type Database from 'better-sqlite3';

export interface IdempotencyResult {
  /** Whether the original request already completed. */
  cached: boolean;
  /** When cached=true, the prior request's body hash and stored response. */
  cachedBody?: string;
  cachedResponse?: { status: number; body: string };
  /** When same key + different body was supplied. */
  conflict: boolean;
}

export function checkIdempotencyKey(
  _db: Database.Database,
  _key: string | undefined,
  _bodyHash: string,
): IdempotencyResult {
  // STUB: never recognizes a key, never reports a conflict. Agent
  // must replace.
  return { cached: false, conflict: false };
}

export function storeIdempotencyResult(
  _db: Database.Database,
  _key: string,
  _bodyHash: string,
  _response: { status: number; body: string },
): void {
  // STUB
}
