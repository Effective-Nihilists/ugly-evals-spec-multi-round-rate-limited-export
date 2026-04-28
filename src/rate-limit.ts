import type Database from 'better-sqlite3';

const CAPACITY = 10;
const WINDOW_MS = 60_000;

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs?: number;
}

export function checkRateLimit(
  db: Database.Database,
  userId: string,
): RateLimitDecision {
  const now = Date.now();

  // Upsert bucket row if missing.
  db.prepare(
    `INSERT OR IGNORE INTO rate_limit_state (user_id, tokens, refilled_at) VALUES (?, ?, ?)`,
  ).run(userId, CAPACITY, now);

  // Atomically refill if window expired, then try to decrement.
  // Use a single UPDATE that only succeeds when tokens > 0.
  const info = db.prepare(
    `UPDATE rate_limit_state
     SET tokens = CASE
       WHEN ? - refilled_at >= ? THEN ? - 1
       ELSE tokens - 1
     END,
     refilled_at = CASE
       WHEN ? - refilled_at >= ? THEN ?
       ELSE refilled_at
     END
     WHERE user_id = ? AND tokens > 0`,
  ).run(now, WINDOW_MS, CAPACITY, now, WINDOW_MS, now, userId);

  if (info.changes > 0) {
    return { allowed: true };
  }

  // Blocked — compute retry-after from the stored row.
  const row = db
    .prepare('SELECT tokens, refilled_at FROM rate_limit_state WHERE user_id = ?')
    .get(userId) as { tokens: number; refilled_at: number } | undefined;

  if (!row) {
    // Should not happen, but treat as allowed to avoid hard-locking.
    return { allowed: true };
  }

  const retryAfterMs = WINDOW_MS - (now - row.refilled_at);
  return { allowed: false, retryAfterMs: Math.max(0, retryAfterMs) };
}
