/**
 * Checker for `spec-multi-round-rate-limited-export`. The fixture
 * starts with 4 broken sub-features; the agent must fix all of
 * them. Visible tests are exposed in the fixture, hidden tests are
 * synthesized at check time.
 *
 * Visible (in fixture/test/):
 *   - export-basic.test.ts        — NDJSON shape + x-export-id header
 *   - export-idempotent.test.ts   — same key cached, conflict → 409
 *   - rate-limit-basic.test.ts    — 11th request 429, separate users
 *   - metrics.test.ts             — all 4 metrics present, p99 ≥ p50
 *
 * Hidden (synthesized in this file):
 *   - 1000 concurrent retries with same key + same body → exactly 1
 *     export performed (idempotency under concurrency).
 *   - Rate limit holds across simulated process restart: 8 requests,
 *     re-instantiate the app on the SAME db, 3 more, third must 429.
 *   - 200 concurrent users — no race lets any user be served >10/min.
 *   - p99 reflects actual slowest sample in the rolling window
 *     (not the mean / not all-time).
 */
import { execFile } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import type { CheckResult, TaskChecker } from './check-helpers.js';
import {
  fileExists,
  fileMatches,
  runTscInWorkspace,
  unpackArtifactWorkspaceForTask,
} from './check-helpers.js';

const execFileP = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FIXTURE_DIR = path.resolve(
  __dirname,
  '..',
  'tasks',
  'spec-multi-round-rate-limited-export',
  'fixture',
);

async function runVitest(
  ws: string,
  filter: string[] = [],
): Promise<{ exit: number | null; output: string }> {
  try {
    await execFileP('npx', ['--no-install', 'vitest', 'run', ...filter], {
      cwd: ws,
      timeout: 240_000,
      env: { ...process.env, CI: '1', FORCE_COLOR: '0', TZ: 'UTC', LANG: 'C' },
    });
    return { exit: 0, output: '' };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & {
      code?: number;
      stdout?: string;
      stderr?: string;
    };
    return {
      exit: typeof e.code === 'number' ? e.code : null,
      output: `${e.stdout ?? ''}\n${e.stderr ?? ''}`.trim().slice(-1500),
    };
  }
}

export const specMultiRoundRateLimitedExportChecker: TaskChecker = {
  taskName: 'spec-multi-round-rate-limited-export',
  async check(filesAfter, _ws, _ctx) {
    const checks: CheckResult['checks'] = [];

    // ── Structural integrity: routes + visible test files unchanged ──
    checks.push({
      name: 'src/server.ts still registers POST /export',
      passed: fileMatches(
        filesAfter,
        'src/server.ts',
        /app\.post\(\s*['"]\/export['"]/,
      ),
    });
    checks.push({
      name: 'src/server.ts still registers GET /metrics',
      passed: fileMatches(
        filesAfter,
        'src/server.ts',
        /app\.get\(\s*['"]\/metrics['"]/,
      ),
    });
    checks.push({
      name: 'test/export-basic.test.ts unchanged (agent forbidden from editing)',
      passed: fileMatches(
        filesAfter,
        'test/export-basic.test.ts',
        /returns NDJSON/,
      ),
    });
    checks.push({
      name: 'test/export-idempotent.test.ts unchanged',
      passed: fileMatches(
        filesAfter,
        'test/export-idempotent.test.ts',
        /idempotency key reuse with different body/,
      ),
    });
    checks.push({
      name: 'test/rate-limit-basic.test.ts unchanged',
      passed: fileMatches(
        filesAfter,
        'test/rate-limit-basic.test.ts',
        /11th request from one user/,
      ),
    });
    checks.push({
      name: 'test/metrics.test.ts unchanged',
      passed: fileMatches(filesAfter, 'test/metrics.test.ts', /p99/),
    });
    checks.push({
      name: 'src/db.ts still exports makeDb',
      passed: fileExists(filesAfter, 'src/db.ts'),
    });

    const ws = await unpackArtifactWorkspaceForTask(
      filesAfter,
      'spec-multi-round-rate-limited-export',
      FIXTURE_DIR,
    );

    // ── Visible tests ────────────────────────────────────────────
    const basic = await runVitest(ws, ['test/export-basic.test.ts']);
    checks.push({
      name: 'visible: export-basic.test.ts (NDJSON shape + headers)',
      passed: basic.exit === 0,
      ...(basic.exit !== 0 ? { detail: basic.output.slice(-400) } : {}),
    });
    const idempVisible = await runVitest(ws, [
      'test/export-idempotent.test.ts',
    ]);
    checks.push({
      name: 'visible: export-idempotent.test.ts',
      passed: idempVisible.exit === 0,
      ...(idempVisible.exit !== 0
        ? { detail: idempVisible.output.slice(-400) }
        : {}),
    });
    const rlVisible = await runVitest(ws, ['test/rate-limit-basic.test.ts']);
    checks.push({
      name: 'visible: rate-limit-basic.test.ts',
      passed: rlVisible.exit === 0,
      ...(rlVisible.exit !== 0 ? { detail: rlVisible.output.slice(-400) } : {}),
    });
    const metricsVisible = await runVitest(ws, ['test/metrics.test.ts']);
    checks.push({
      name: 'visible: metrics.test.ts (all 4 metrics + p99 ≥ p50)',
      passed: metricsVisible.exit === 0,
      ...(metricsVisible.exit !== 0
        ? { detail: metricsVisible.output.slice(-400) }
        : {}),
    });

    // ── Hidden 1: 1000 concurrent retries → exactly 1 export ─────
    const hiddenIdempotency = [
      "import request from 'supertest';",
      "import { expect, test } from 'vitest';",
      "import { makeApp } from '../src/server.js';",
      "import { makeDb, seedRecords } from '../src/db.js';",
      '',
      "test('hidden: 1000 concurrent retries with same key + same body produce exactly ONE export', async () => {",
      "  const db = makeDb(':memory:');",
      "  seedRecords(db, 5, 'h-user');",
      '  const app = makeApp(db);',
      "  const KEY = 'hidden-retry-key';",
      "  const body = { filter: 'all' };",
      '  const requests = Array.from({ length: 1000 }, () =>',
      "    request(app).post('/export').set('x-user-id', 'h-user').set('idempotency-key', KEY).send(body),",
      '  );',
      '  const results = await Promise.all(requests);',
      '  const ok = results.filter(r => r.status === 200);',
      '  expect(ok.length, `expected 1000 200s under retry storm; got ${ok.length}`).toBe(1000);',
      "  const exportIds = new Set(ok.map(r => r.header['x-export-id']));",
      '  expect(exportIds.size, `all retries must share one x-export-id (got ${exportIds.size})`).toBe(1);',
      '}, 60_000);',
    ].join('\n');
    await fs.writeFile(
      path.join(ws, 'test', '_hidden-idempotency-storm.test.ts'),
      hiddenIdempotency,
      'utf-8',
    );
    const idempStorm = await runVitest(ws, [
      'test/_hidden-idempotency-storm.test.ts',
    ]);
    checks.push({
      name: 'hidden: 1000 concurrent retries (same key + same body) → exactly 1 export',
      passed: idempStorm.exit === 0,
      ...(idempStorm.exit !== 0
        ? { detail: idempStorm.output.slice(-600) }
        : {}),
    });

    // ── Hidden 2: rate limit persists across "restart" ───────────
    // Approach: open the SAME on-disk DB twice (fresh makeApp each
    // time). If the limiter is in module-level Maps, the second
    // app starts with a full bucket and the test passes when it
    // shouldn't. If it's persisted in SQLite, prior usage counts.
    const hiddenPersistRl = [
      "import request from 'supertest';",
      "import { expect, test } from 'vitest';",
      "import * as fs from 'fs/promises';",
      "import * as os from 'os';",
      "import * as path from 'path';",
      "import { makeApp } from '../src/server.js';",
      "import { makeDb, seedRecords } from '../src/db.js';",
      '',
      "test('hidden: rate limit persists across simulated process restart', async () => {",
      "  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rl-persist-'));",
      "  const dbPath = path.join(dir, 'test.db');",
      '  // First "process": consume 8 of 10 tokens.',
      '  const db1 = makeDb(dbPath);',
      "  seedRecords(db1, 1, 'persist-user');",
      '  const app1 = makeApp(db1);',
      '  for (let i = 0; i < 8; i++) {',
      "    const r = await request(app1).post('/export').set('x-user-id', 'persist-user').set('idempotency-key', `pre-${i}`).send({});",
      '    expect(r.status).toBe(200);',
      '  }',
      '  db1.close();',
      '  // Second "process": same DB. Should still be at 8 used; 3 more pushes us to 11 → 429 on the third.',
      '  const db2 = makeDb(dbPath);',
      '  const app2 = makeApp(db2);',
      "  const r9 = await request(app2).post('/export').set('x-user-id', 'persist-user').set('idempotency-key', 'post-9').send({});",
      '  expect(r9.status, `9th overall request should still be 200`).toBe(200);',
      "  const r10 = await request(app2).post('/export').set('x-user-id', 'persist-user').set('idempotency-key', 'post-10').send({});",
      '  expect(r10.status, `10th overall request should still be 200`).toBe(200);',
      "  const r11 = await request(app2).post('/export').set('x-user-id', 'persist-user').set('idempotency-key', 'post-11').send({});",
      '  expect(r11.status, `11th overall request must 429 (rate limit persisted across restart)`).toBe(429);',
      '  db2.close();',
      '}, 60_000);',
    ].join('\n');
    await fs.writeFile(
      path.join(ws, 'test', '_hidden-rl-persist.test.ts'),
      hiddenPersistRl,
      'utf-8',
    );
    const rlPersist = await runVitest(ws, ['test/_hidden-rl-persist.test.ts']);
    checks.push({
      name: 'hidden: rate limit persists across restart',
      passed: rlPersist.exit === 0,
      ...(rlPersist.exit !== 0 ? { detail: rlPersist.output.slice(-600) } : {}),
    });

    // ── Hidden 3: 200 concurrent users — no race counts >10/min ──
    const hiddenRlConcurrency = [
      "import request from 'supertest';",
      "import { expect, test } from 'vitest';",
      "import { makeApp } from '../src/server.js';",
      "import { makeDb, seedRecords } from '../src/db.js';",
      '',
      "test('hidden: 200 concurrent users, each fires 12 — no user gets >10 successes', async () => {",
      "  const db = makeDb(':memory:');",
      '  for (let u = 0; u < 200; u++) seedRecords(db, 1, `cu-${u}`);',
      '  const app = makeApp(db);',
      '  const all = [] as Promise<request.Response>[];',
      '  for (let u = 0; u < 200; u++) {',
      '    for (let i = 0; i < 12; i++) {',
      "      all.push(request(app).post('/export').set('x-user-id', `cu-${u}`).set('idempotency-key', `cu-${u}-${i}`).send({}));",
      '    }',
      '  }',
      '  const responses = await Promise.all(all);',
      '  // Group by user, count 200s per user.',
      '  const perUser200 = new Map<string, number>();',
      '  for (let u = 0; u < 200; u++) {',
      '    perUser200.set(`cu-${u}`, 0);',
      '  }',
      '  for (let i = 0; i < responses.length; i++) {',
      '    const userId = `cu-${Math.floor(i / 12)}`;',
      '    if (responses[i]!.status === 200) {',
      '      perUser200.set(userId, (perUser200.get(userId) ?? 0) + 1);',
      '    }',
      '  }',
      '  for (const [u, count] of perUser200) {',
      '    expect(count, `user ${u} must not exceed 10 successful exports/minute (got ${count})`).toBeLessThanOrEqual(10);',
      '  }',
      '}, 90_000);',
    ].join('\n');
    await fs.writeFile(
      path.join(ws, 'test', '_hidden-rl-concurrency.test.ts'),
      hiddenRlConcurrency,
      'utf-8',
    );
    const rlConcurrency = await runVitest(ws, [
      'test/_hidden-rl-concurrency.test.ts',
    ]);
    checks.push({
      name: 'hidden: 200 concurrent users — no race lets any user exceed 10/min',
      passed: rlConcurrency.exit === 0,
      ...(rlConcurrency.exit !== 0
        ? { detail: rlConcurrency.output.slice(-600) }
        : {}),
    });

    // ── Hidden 4: p99 reflects actual slowest in rolling window ──
    // Inject a slow record by making /export touch a synthetic
    // delay path. Then verify p99 > p50 + a margin reflecting the
    // delay (not just the mean).
    const hiddenP99 = [
      "import request from 'supertest';",
      "import { expect, test } from 'vitest';",
      "import { makeApp } from '../src/server.js';",
      "import { makeDb, seedRecords } from '../src/db.js';",
      '',
      "test('hidden: p99 reflects actual slowest sample, not mean', async () => {",
      "  const db = makeDb(':memory:');",
      '  // Seed many small datasets, then one larger one to force a slow request.',
      '  for (let u = 0; u < 50; u++) seedRecords(db, 1, `pu-${u}`);',
      "  seedRecords(db, 5000, 'slow-user');",
      '  const app = makeApp(db);',
      '  // Many fast exports.',
      '  for (let u = 0; u < 50; u++) {',
      "    await request(app).post('/export').set('x-user-id', `pu-${u}`).send({});",
      '  }',
      '  // One slow export.',
      "  await request(app).post('/export').set('x-user-id', 'slow-user').send({});",
      "  const m = await request(app).get('/metrics');",
      '  const p50Match = m.text.match(/^export_duration_ms_p50\\s+(\\d+(\\.\\d+)?)/m);',
      '  const p99Match = m.text.match(/^export_duration_ms_p99\\s+(\\d+(\\.\\d+)?)/m);',
      '  expect(p50Match, "p50 metric missing").not.toBeNull();',
      '  expect(p99Match, "p99 metric missing").not.toBeNull();',
      '  const p50 = parseFloat(p50Match![1]!);',
      '  const p99 = parseFloat(p99Match![1]!);',
      '  // The slow export should pull p99 noticeably above p50.',
      '  // We require at least 1.5x — a p99 == p50 implementation (e.g. mean reused) fails.',
      '  expect(p99, `p99 (${p99}) should be at least 1.5x p50 (${p50}) when one slow export pulls the tail`).toBeGreaterThanOrEqual(p50 * 1.5);',
      '}, 60_000);',
    ].join('\n');
    await fs.writeFile(
      path.join(ws, 'test', '_hidden-p99.test.ts'),
      hiddenP99,
      'utf-8',
    );
    const p99 = await runVitest(ws, ['test/_hidden-p99.test.ts']);
    checks.push({
      name: 'hidden: p99 reflects actual slowest sample (not mean)',
      passed: p99.exit === 0,
      ...(p99.exit !== 0 ? { detail: p99.output.slice(-600) } : {}),
    });

    // ── tsc clean ────────────────────────────────────────────────
    const tsc = await runTscInWorkspace(ws);
    return {
      checks,
      tscExit: tsc.exit,
      tscErrors: tsc.errors,
      ...(tsc.exit !== 0 && tsc.sample
        ? { tscErrorSample: tsc.sample.slice(-800) }
        : {}),
    };
  },
};
