import type Database from 'better-sqlite3';
import express from 'express';
import { checkIdempotencyKey, storeIdempotencyResult } from './idempotency.js';
import { renderMetrics, recordExport } from './metrics.js';
import { checkRateLimit } from './rate-limit.js';

export function makeApp(db: Database.Database): express.Express {
  const app = express();
  app.use(express.json());

  app.post('/export', (req, res) => {
    const userId = req.header('x-user-id') ?? 'anonymous';
    const idempotencyKey = req.header('idempotency-key') ?? undefined;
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
          res
            .status(409)
            .json({ error: 'idempotency key reuse with different body' });
          return;
        }
        if (r.cached && r.cachedResponse) {
          const exportId = r.exportId ?? '';
          res.setHeader('x-export-id', exportId);
          res.status(r.cachedResponse.status).type('application/json').send(r.cachedResponse.body);
          return;
        }
      }

      const rows = db
        .prepare('SELECT id, payload FROM records WHERE user_id = ? ORDER BY id')
        .all(userId) as { id: number; payload: string }[];

      const exportId = String(Date.now());
      res.setHeader('x-export-id', exportId);
      res.setHeader('Content-Type', 'application/x-ndjson');

      for (const row of rows) {
        const obj = JSON.parse(row.payload);
        res.write(JSON.stringify({ id: row.id, ...obj }) + '\n');
      }
      res.end();

      const fullBody = rows.map((r) => JSON.stringify({ id: r.id, ...JSON.parse(r.payload) })).join('\n');
      if (idempotencyKey) {
        storeIdempotencyResult(db, idempotencyKey, hashBody(bodyJson), { status: 200, body: fullBody }, exportId);
      }
    } finally {
      recordExport(Date.now() - startedAt, errored);
    }
  });

  app.get('/metrics', (_req, res) => {
    res.type('text/plain').send(renderMetrics());
  });

  return app;
}

function hashBody(body: string): string {
  let h = 0;
  for (let i = 0; i < body.length; i++) h = (h * 31 + body.charCodeAt(i)) | 0;
  return String(h);
}