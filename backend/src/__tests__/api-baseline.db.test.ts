import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../app';
import { testPrisma, resetDatabase, loginToken } from './helpers/db';

// Pins the behavior of existing routes against a real PostgreSQL.
describe('API baseline', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let token: string;

  beforeAll(async () => {
    prisma = testPrisma();
    app = await buildApp({ prisma, logger: false });
    token = await loginToken(app);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  test('health answers with the database up', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('healthy');
  });

  test('stats needs a login', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/stats' });
    expect(res.statusCode).toBe(401);
  });

  test('stats returns entries of the range', async () => {
    await prisma.timeEntry.createMany({
      data: [
        { source: 'MANUAL', externalId: 'a', date: new Date('2026-11-02T09:00:00Z'), duration: 1.5, project: 'P1' },
        { source: 'MANUAL', externalId: 'b', date: new Date('2026-11-03T09:00:00Z'), duration: 2, project: 'P2' },
        { source: 'MANUAL', externalId: 'c', date: new Date('2026-12-01T09:00:00Z'), duration: 4, project: 'P3' },
      ],
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/stats?from=2026-11-01&to=2026-11-30',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as Array<{ externalId: string }>;
    // ordered by date descending
    expect(body.map((e) => e.externalId)).toEqual(['b', 'a']);
  });

  test('summary today sums durations', async () => {
    const now = new Date();
    await prisma.timeEntry.createMany({
      data: [
        { source: 'MANUAL', externalId: 'm1', date: now, duration: 1.25 },
        { source: 'TOGGL', externalId: 't1', date: now, duration: 2.5 },
      ],
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/entries/summary/today',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totalHours).toBe(3.75);
    expect(body.entryCount).toBe(2);
    expect(body.bySource).toEqual({ MANUAL: 1.25, TOGGL: 2.5 });
  });

  test('resetDatabase refuses a client connected to another database', async () => {
    // Same test server, another database (postgres exists on every server): nothing is created.
    const other = new PrismaClient({
      datasources: { db: { url: 'postgresql://vtt_test:vtt_test@127.0.0.1:55432/postgres' } },
    });
    try {
      await expect(resetDatabase(other)).rejects.toThrow(/not the test database/);
    } finally {
      await other.$disconnect();
    }
    // the client of the test database is still accepted
    await expect(resetDatabase(prisma)).resolves.toBeUndefined();
  });
});
