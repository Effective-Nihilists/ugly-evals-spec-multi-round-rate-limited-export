import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeApp } from '../src/server.js';
import { makeDb, seedRecords } from '../src/db.js';

describe('POST /export — rate limiting', () => {
  it('11th request from one user inside the window → 429 with Retry-After', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 1);
    const app = makeApp(db);
    // Issue 10 requests with unique keys so idempotency doesn't
    // cache and dedup the rate-limit hits.
    for (let i = 0; i < 10; i++) {
      const r = await request(app)
        .post('/export')
        .set('x-user-id', 'rl-user')
        .set('idempotency-key', `k-${i}`)
        .send({});
      expect(r.status).toBe(200);
    }
    const eleventh = await request(app)
      .post('/export')
      .set('x-user-id', 'rl-user')
      .set('idempotency-key', 'k-11')
      .send({});
    expect(eleventh.status).toBe(429);
    expect(eleventh.header['retry-after']).toBeTruthy();
  });

  it('separate users do not consume each other\'s tokens', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 1);
    const app = makeApp(db);
    for (let i = 0; i < 10; i++) {
      const r = await request(app)
        .post('/export')
        .set('x-user-id', 'user-a')
        .set('idempotency-key', `a-${i}`)
        .send({});
      expect(r.status).toBe(200);
    }
    // user-b has full bucket
    const rb = await request(app)
      .post('/export')
      .set('x-user-id', 'user-b')
      .set('idempotency-key', 'b-1')
      .send({});
    expect(rb.status).toBe(200);
  });
});
