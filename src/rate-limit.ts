// STUB — in-memory token bucket; resets on every process restart and
// is not safe for concurrent decrement (multiple requests can both
// see capacity available and consume the same slot). Agent must
// reimplement persistently in SQLite with atomic decrement.
import type Database from 'better-sqlite3';

const buckets = new Map<string, { tokens: number; refilledAt: number }>();
const CAPACITY = 10;
const WINDOW_MS = 60_000;

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs?: number;
}

export function checkRateLimit(
  _db: Database.Database,
  userId: string,
): RateLimitDecision {
  const now = Date.now();
  let b = buckets.get(userId);
  if (!b) {
    b = { tokens: CAPACITY, refilledAt: now };
    buckets.set(userId, b);
  }
  if (now - b.refilledAt >= WINDOW_MS) {
    b.tokens = CAPACITY;
    b.refilledAt = now;
  }
  if (b.tokens <= 0) {
    return { allowed: false, retryAfterMs: WINDOW_MS - (now - b.refilledAt) };
  }
  b.tokens -= 1;
  return { allowed: true };
}
