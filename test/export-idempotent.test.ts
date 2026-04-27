import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeApp } from '../src/server.js';
import { makeDb, seedRecords } from '../src/db.js';

describe('POST /export — idempotency', () => {
  it('same key + same body → cached response with the same x-export-id', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 3);
    const app = makeApp(db);
    const r1 = await request(app)
      .post('/export')
      .set('x-user-id', 'u1')
      .set('idempotency-key', 'k-same-body')
      .send({ filter: 'all' });
    expect(r1.status).toBe(200);
    const id1 = r1.header['x-export-id'];
    expect(id1).toBeTruthy();
    const r2 = await request(app)
      .post('/export')
      .set('x-user-id', 'u1')
      .set('idempotency-key', 'k-same-body')
      .send({ filter: 'all' });
    expect(r2.status).toBe(200);
    expect(r2.header['x-export-id']).toBe(id1);
    expect(r2.text).toBe(r1.text);
  });

  it('same key + different body → 409 with the documented error message', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 3);
    const app = makeApp(db);
    const r1 = await request(app)
      .post('/export')
      .set('x-user-id', 'u1')
      .set('idempotency-key', 'k-conflict')
      .send({ filter: 'all' });
    expect(r1.status).toBe(200);
    const r2 = await request(app)
      .post('/export')
      .set('x-user-id', 'u1')
      .set('idempotency-key', 'k-conflict')
      .send({ filter: 'different' });
    expect(r2.status).toBe(409);
    const err = JSON.parse(r2.text);
    expect(err.error).toMatch(/idempotency key reuse with different body/i);
  });

  it('different keys with same body → both succeed, different export ids', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 3);
    const app = makeApp(db);
    const r1 = await request(app)
      .post('/export')
      .set('x-user-id', 'u1')
      .set('idempotency-key', 'k-1')
      .send({ filter: 'all' });
    const r2 = await request(app)
      .post('/export')
      .set('x-user-id', 'u1')
      .set('idempotency-key', 'k-2')
      .send({ filter: 'all' });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r1.header['x-export-id']).not.toBe(r2.header['x-export-id']);
  });
});
