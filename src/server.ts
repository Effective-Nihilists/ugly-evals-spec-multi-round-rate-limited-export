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
    const idempotencyKey = req.header('idempotency-key');
    const bodyJson = JSON.stringify(req.body ?? {});
    const startedAt = Date.now();
    let errored = false;
    try {
      // Idempotency check FIRST — cached hits skip rate-limit consumption.
      if (idempotencyKey) {
        const r = checkIdempotencyKey(db, idempotencyKey, hashBody(bodyJson));
        if (r.conflict) {
          res.status(409).json({ error: 'idempotency key reuse with different body' });
          return;
        }
        if (r.cached && r.cachedResponse) {
          res.setHeader('x-export-id', r.cachedResponse.exportId);
          res.status(r.cachedResponse.status).type('application/x-ndjson');
          res.send(r.cachedResponse.body);
          return;
        }
      }

      // Rate limit check (persistent, SQLite-backed).
      const rl = checkRateLimit(db, userId);
      if (!rl.allowed) {
        if (rl.retryAfterMs) {
          res.setHeader('Retry-After', Math.ceil(rl.retryAfterMs / 1000));
        }
        errored = true;
        res.status(429).json({ error: 'rate limited' });
        return;
      }

      // Read all records owned by this user.
      const rows = db
        .prepare('SELECT id, payload FROM records WHERE user_id = ? ORDER BY id')
        .all(userId) as { id: number; payload: string }[];

      const exportId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

      // Build NDJSON lines.
      const lines = rows.map((r) =>
        JSON.stringify({ id: r.id, ...JSON.parse(r.payload) }),
      );
      const ndjson = lines.map((l) => l + '\n').join('');

      // Persist for idempotency before writing to the response.
      if (idempotencyKey) {
        storeIdempotencyResult(db, idempotencyKey, hashBody(bodyJson), {
          status: 200,
          body: ndjson,
          exportId,
        });
      }

      res.setHeader('x-export-id', exportId);
      res.status(200).type('application/x-ndjson');
      for (const line of lines) {
        res.write(line + '\n');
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

function hashBody(body: string): string {
  let h = 0;
  for (let i = 0; i < body.length; i++) h = (h * 31 + body.charCodeAt(i)) | 0;
  return String(h);
}
