import type Database from 'better-sqlite3';
import express from 'express';
import { checkIdempotencyKey, hashBody, storeIdempotencyResult } from './idempotency.js';
import { renderMetrics, recordExport } from './metrics.js';
import { checkRateLimit } from './rate-limit.js';

export function makeApp(db: Database.Database): express.Express {
  const app = express();
  app.use(express.json());

  app.post('/export', (req, res) => {
    const userId = req.header('x-user-id') ?? 'anonymous';
    const idempotencyKey = req.header('idempotency-key');
    const bodyJson = JSON.stringify(req.body ?? {});
    const startedAt = Date.now();
    let errored = false;
    try {
      const rl = checkRateLimit(db, userId);
      if (!rl.allowed) {
        if (rl.retryAfterMs) {
          res.setHeader('Retry-After', Math.ceil(rl.retryAfterMs / 1000));
        }
        errored = true;
        res.status(429).json({ error: 'rate limited' });
        return;
      }

      if (idempotencyKey) {
        const r = checkIdempotencyKey(db, idempotencyKey, hashBody(bodyJson));
        if (r.conflict) {
          errored = true;
          res
            .status(409)
            .json({ error: 'idempotency key reuse with different body' });
          return;
        }
        if (r.cached && r.cachedResponse) {
          res.setHeader('x-export-id', r.cachedResponse.exportId ?? '');
          res.status(r.cachedResponse.status).type('application/x-ndjson');
          res.send(r.cachedResponse.body);
          return;
        }
      }

      const rows = db
        .prepare('SELECT id, payload FROM records WHERE user_id = ? ORDER BY id')
        .all(userId) as { id: number; payload: string }[];

      const exportId = String(Date.now());
      const lines: string[] = [];
      res.setHeader('x-export-id', exportId);
      res.status(200).type('application/x-ndjson');

      for (const r of rows) {
        const obj = { id: r.id, ...JSON.parse(r.payload) };
        const line = JSON.stringify(obj);
        lines.push(line);
        res.write(line + '\n');
      }

      const body = lines.join('\n') + '\n';

      if (idempotencyKey) {
        storeIdempotencyResult(db, idempotencyKey, hashBody(bodyJson), {
          status: 200,
          body,
        }, exportId);
      }

      res.end();
    } finally {
      recordExport(Date.now() - startedAt, errored);
    }
  });

  app.get('/metrics', (_req, res) => {
    res.type('text/plain').send(renderMetrics());
  });

  return app;
}
