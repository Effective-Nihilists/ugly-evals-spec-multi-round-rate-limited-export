import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import express from 'express';
import { checkIdempotencyKey, storeIdempotencyResult } from './idempotency.js';
import { renderMetrics, recordExport } from './metrics.js';
import { checkRateLimit } from './rate-limit.js';

const NDJSON_TYPE = 'application/x-ndjson';

export function makeApp(db: Database.Database): express.Express {
  const app = express();
  app.use(express.json());

  const keyLocks = new Map<string, Promise<unknown>>();
  function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = keyLocks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    keyLocks.set(
      key,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    next.finally(() => {
      // Best-effort cleanup; only delete if no later waiter chained on.
      const cur = keyLocks.get(key);
      if (cur && cur === keyLocks.get(key)) {
        // We can't reliably know if we're still the tail; rely on
        // overwrite by later callers. Leave entry — it's a single
        // resolved promise so memory cost is bounded.
      }
    });
    return next;
  }

  async function handleExport(
    req: express.Request,
    res: express.Response,
  ): Promise<void> {
    const userId = req.header('x-user-id') ?? 'anonymous';
    const idempotencyKey = req.header('idempotency-key');
    const bodyJson = JSON.stringify(req.body ?? {});
    const bodyHash = hashBody(bodyJson);

    const run = async (): Promise<void> => {
      // 1. Idempotency lookup first — cached responses must NOT count
      //    against the user's rate-limit budget.
      if (idempotencyKey) {
        const r = checkIdempotencyKey(db, idempotencyKey, bodyHash);
        if (r.conflict) {
          res
            .status(409)
            .json({ error: 'idempotency key reuse with different body' });
          return;
        }
        if (r.cached && r.cachedResponse) {
          res.setHeader('x-export-id', r.cachedResponse.exportId);
          res.status(r.cachedResponse.status).type(NDJSON_TYPE);
          res.send(r.cachedResponse.body);
          return;
        }
      }

      // 2. Rate limit for new exports.
      const rl = checkRateLimit(db, userId);
      if (!rl.allowed) {
        if (rl.retryAfterMs) {
          res.setHeader('Retry-After', Math.ceil(rl.retryAfterMs / 1000));
        }
        res.status(429).json({ error: 'rate limited' });
        return;
      }

      // 3. Build NDJSON.
      const rows = db
        .prepare('SELECT id, payload FROM records WHERE user_id = ? ORDER BY id')
        .all(userId) as { id: number; payload: string }[];
      const lines: string[] = [];
      for (const r of rows) {
        lines.push(JSON.stringify({ id: r.id, ...JSON.parse(r.payload) }));
      }
      const body = lines.length === 0 ? '' : lines.join('\n') + '\n';
      const exportId = randomUUID();

      if (idempotencyKey) {
        storeIdempotencyResult(db, idempotencyKey, bodyHash, {
          status: 200,
          body,
          exportId,
        });
      }

      res.setHeader('x-export-id', exportId);
      res.status(200).type(NDJSON_TYPE);
      // Stream line-by-line per the spec.
      for (const line of lines) {
        res.write(line + '\n');
      }
      res.end();
    };

    const startedAt = Date.now();
    let errored = false;
    try {
      if (idempotencyKey) {
        await withKeyLock(idempotencyKey, run);
      } else {
        await run();
      }
      if (res.statusCode >= 400) errored = true;
    } catch (e) {
      errored = true;
      if (!res.headersSent) {
        res.status(500).json({ error: 'internal error' });
      } else {
        res.end();
      }
    } finally {
      recordExport(Date.now() - startedAt, errored);
    }
  }

  app.post('/export', (req, res) => {
    void handleExport(req, res);
  });

  app.get('/metrics', (_req, res) => {
    res.type('text/plain').send(renderMetrics());
  });

  return app;
}

function hashBody(body: string): string {
  return createHash('sha256').update(body).digest('hex');
}
