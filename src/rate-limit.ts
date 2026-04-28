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
  // better-sqlite3 calls are synchronous, so all in-process callers
  // are serialized through the JS event loop — no atomic-decrement
  // races between concurrent requests.
  const tx = db.transaction((): RateLimitDecision => {
    const row = db
      .prepare(
        'SELECT count, window_start FROM rate_limit_state WHERE user_id = ?',
      )
      .get(userId) as { count: number; window_start: number } | undefined;
    let count = row?.count ?? 0;
    let windowStart = row?.window_start ?? now;
    if (!row || now - windowStart >= WINDOW_MS) {
      count = 0;
      windowStart = now;
    }
    if (count >= CAPACITY) {
      const retry = WINDOW_MS - (now - windowStart);
      return { allowed: false, retryAfterMs: retry > 0 ? retry : 1 };
    }
    count += 1;
    db.prepare(
      `INSERT INTO rate_limit_state (user_id, count, window_start)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET count = excluded.count, window_start = excluded.window_start`,
    ).run(userId, count, windowStart);
    return { allowed: true };
  });
  return tx();
}
