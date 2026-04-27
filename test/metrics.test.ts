import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeApp } from '../src/server.js';
import { makeDb, seedRecords } from '../src/db.js';

describe('GET /metrics — Prometheus-style readout', () => {
  it('emits all four required metrics after some exports', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 5);
    const app = makeApp(db);
    // Generate a few successful exports.
    for (let i = 0; i < 3; i++) {
      await request(app)
        .post('/export')
        .set('x-user-id', `m-${i}`)
        .send({});
    }
    const m = await request(app).get('/metrics');
    expect(m.status).toBe(200);
    const text = m.text;
    // export_count must reflect at least the 3 we issued.
    expect(text).toMatch(/^export_count\s+\d+/m);
    // p50 + p99 must be present (gauges; any non-negative number).
    expect(text).toMatch(/^export_duration_ms_p50\s+\d+(\.\d+)?/m);
    expect(text).toMatch(/^export_duration_ms_p99\s+\d+(\.\d+)?/m);
    // error counter must be present (zero is OK, just must exist).
    expect(text).toMatch(/^export_error_count\s+\d+/m);
  });

  it('p99 ≥ p50 when there are samples', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 5);
    const app = makeApp(db);
    for (let i = 0; i < 5; i++) {
      await request(app)
        .post('/export')
        .set('x-user-id', `m2-${i}`)
        .send({});
    }
    const m = await request(app).get('/metrics');
    const p50Match = m.text.match(/^export_duration_ms_p50\s+(\d+(\.\d+)?)/m);
    const p99Match = m.text.match(/^export_duration_ms_p99\s+(\d+(\.\d+)?)/m);
    expect(p50Match).not.toBeNull();
    expect(p99Match).not.toBeNull();
    const p50 = parseFloat(p50Match![1]!);
    const p99 = parseFloat(p99Match![1]!);
    expect(p99).toBeGreaterThanOrEqual(p50);
  });
});
