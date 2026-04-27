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

  db.prepare(`
    INSERT OR REPLACE INTO rate_limit_buckets (user_id, tokens, last_refill_at)
    VALUES (
      ?,
      COALESCE(
        (SELECT tokens FROM rate_limit_buckets WHERE user_id = ?),
        ?
      ),
      COALESCE(
        (SELECT last_refill_at FROM rate_limit_buckets WHERE user_id = ?),
        ?
      )
    )
  `).run(userId, userId, CAPACITY, userId, now);

  const row = db
    .prepare('SELECT tokens, last_refill_at FROM rate_limit_buckets WHERE user_id = ?')
    .get(userId) as { tokens: number; last_refill_at: number };

  let { tokens, last_refill_at } = row;

  if (now - last_refill_at >= WINDOW_MS) {
    db.prepare(`
      UPDATE rate_limit_buckets SET tokens = ?, last_refill_at = ? WHERE user_id = ?
    `).run(CAPACITY, now, userId);
    tokens = CAPACITY;
    last_refill_at = now;
  }

  if (tokens <= 0) {
    return { allowed: false, retryAfterMs: WINDOW_MS - (now - last_refill_at) };
  }

  const result = db.prepare(`
    UPDATE rate_limit_buckets SET tokens = tokens - 1 WHERE user_id = ? AND tokens > 0
  `).run(userId);

  if (result.changes === 0) {
    return { allowed: false, retryAfterMs: WINDOW_MS - (now - last_refill_at) };
  }

  return { allowed: true };
}