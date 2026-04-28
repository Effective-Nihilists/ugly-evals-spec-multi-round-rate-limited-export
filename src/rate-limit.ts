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

  const tx = db.transaction((): RateLimitDecision => {
    const row = db
      .prepare('SELECT tokens, window_start FROM rate_limit_buckets WHERE user_id = ?')
      .get(userId) as { tokens: number; window_start: number } | undefined;

    if (!row) {
      db.prepare(
        'INSERT INTO rate_limit_buckets (user_id, tokens, window_start) VALUES (?, ?, ?)',
      ).run(userId, CAPACITY - 1, now);
      return { allowed: true };
    }

    const { tokens, window_start } = row;

    if (now - window_start >= WINDOW_MS) {
      db.prepare(
        'UPDATE rate_limit_buckets SET tokens = ?, window_start = ? WHERE user_id = ?',
      ).run(CAPACITY - 1, now, userId);
      return { allowed: true };
    }

    if (tokens <= 0) {
      return { allowed: false, retryAfterMs: WINDOW_MS - (now - window_start) };
    }

    db.prepare(
      'UPDATE rate_limit_buckets SET tokens = tokens - 1 WHERE user_id = ?',
    ).run(userId);
    return { allowed: true };
  });

  return tx.immediate();
}
