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

  const row = db
    .prepare('SELECT tokens, refilled_at FROM rate_limit_state WHERE user_id = ?')
    .get(userId) as { tokens: number; refilled_at: number } | undefined;

  let tokens: number;
  let refilledAt: number;

  if (!row) {
    tokens = CAPACITY;
    refilledAt = now;
    db.prepare(
      'INSERT INTO rate_limit_state (user_id, tokens, refilled_at) VALUES (?, ?, ?)',
    ).run(userId, tokens, refilledAt);
  } else {
    tokens = row.tokens;
    refilledAt = row.refilled_at;
  }

  if (now - refilledAt >= WINDOW_MS) {
    tokens = CAPACITY;
    refilledAt = now;
  }

  if (tokens <= 0) {
    db.prepare(
      'UPDATE rate_limit_state SET tokens = ?, refilled_at = ? WHERE user_id = ?',
    ).run(tokens, refilledAt, userId);
    return { allowed: false, retryAfterMs: WINDOW_MS - (now - refilledAt) };
  }

  const updated = db.prepare(
    'UPDATE rate_limit_state SET tokens = tokens - 1, refilled_at = ? WHERE user_id = ? AND tokens > 0',
  ).run(refilledAt, userId);

  if (updated.changes === 0) {
    return { allowed: false, retryAfterMs: WINDOW_MS - (now - refilledAt) };
  }

  return { allowed: true };
}
