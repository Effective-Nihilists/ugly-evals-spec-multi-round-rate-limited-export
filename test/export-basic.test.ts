import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeApp } from '../src/server.js';
import { makeDb, seedRecords } from '../src/db.js';

describe('POST /export — basic NDJSON streaming', () => {
  it('returns NDJSON (one JSON object per line, no surrounding array)', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 5);
    const app = makeApp(db);
    const res = await request(app)
      .post('/export')
      .set('x-user-id', 'u1')
      .send({});
    expect(res.status).toBe(200);
    const body = res.text;
    // Must NOT be a single JSON array — must be newline-delimited.
    expect(body.trim().startsWith('[')).toBe(false);
    const lines = body.trim().split('\n').filter((l) => l.length > 0);
    expect(lines).toHaveLength(5);
    for (const line of lines) {
      const obj = JSON.parse(line);
      expect(typeof obj.id).toBe('number');
      expect(typeof obj.value).toBe('string');
    }
  });

  it('sets x-export-id header on every response', async () => {
    const db = makeDb(':memory:');
    seedRecords(db, 1);
    const app = makeApp(db);
    const res = await request(app)
      .post('/export')
      .set('x-user-id', 'u1')
      .send({});
    expect(res.status).toBe(200);
    expect(res.header['x-export-id']).toBeTruthy();
  });
});
