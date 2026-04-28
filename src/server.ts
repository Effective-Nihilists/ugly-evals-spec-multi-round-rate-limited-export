import type Database from 'better-sqlite3';
import express from 'express';
import { checkIdempotencyKey, storeIdempotencyResult } from './idempotency.js';
import { renderMetrics, recordExport } from './metrics.js';
import { checkRateLimit } from './rate-limit.js';

export function makeApp(db: Database.Database): express.Express {
  const app = express();
  app.use(express.json());

  // POST /export — currently returns the dataset as one JSON blob.
  // The agent needs to: (a) switch to NDJSON streaming, (b) honor
  // Idempotency-Key, (c) gate on the rate limiter, (d) record
  // duration metrics with p50/p99 tracking.
  app.post('/export', (req, res) => {
    const userId = req.header('x-user-id') ?? 'anonymous';
    const idempotencyKey = req.header('idempotency-key');
    const bodyJson = JSON.stringify(req.body ?? {});
    const startedAt = Date.now();
    let errored = false;
    try {
      // Rate limit check
      const rl = checkRateLimit(db, userId);
      if (!rl.allowed) {
        if (rl.retryAfterMs) {
          res.setHeader('Retry-After', Math.ceil(rl.retryAfterMs / 1000));
        }
        errored = true;
        res.status(429).json({ error: 'rate limited' });
        return;
      }
      // Idempotency check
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
          res.setHeader('x-export-id', r.cachedResponse.exportId);
          res.status(r.cachedResponse.status).type('application/x-ndjson');
          res.send(r.cachedResponse.body);
          return;
        }
      }
      // Read all records owned by this user, stream as NDJSON.
      const rows = db
        .prepare('SELECT id, payload FROM records WHERE user_id = ? ORDER BY id')
        .all(userId) as { id: number; payload: string }[];
      const exportId = String(Date.now());
      res.setHeader('x-export-id', exportId);
      res.status(200).type('application/x-ndjson');
      for (let i = 0; i < rows.length; i++) {
        const obj = { id: rows[i].id, ...JSON.parse(rows[i].payload) };
        res.write(JSON.stringify(obj));
        if (i < rows.length - 1) {
          res.write('\n');
        }
      }
      res.end();
      if (idempotencyKey) {
        storeIdempotencyResult(db, idempotencyKey, hashBody(bodyJson), {
          status: 200,
          body: res.writableEnded ? rows.map((r) => JSON.stringify({ id: r.id, ...JSON.parse(r.payload) })).join('\n') : '',
          exportId,
        });
      }
    } finally {
      recordExport(Date.now() - startedAt, errored);
    }
  });

  // GET /metrics — Prometheus-style text. Currently only emits
  // export_count.
  app.get('/metrics', (_req, res) => {
    res.type('text/plain').send(renderMetrics());
  });

  return app;
}

function hashBody(body: string): string {
  // Agent will likely replace with a real hash. The dumb stub
  // suffices to thread the value end-to-end while the rest is
  // broken.
  let h = 0;
  for (let i = 0; i < body.length; i++) h = (h * 31 + body.charCodeAt(i)) | 0;
  return String(h);
}
