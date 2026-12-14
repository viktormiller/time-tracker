import { describe, it, expect, vi } from 'vitest';
import Fastify from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { estimateRoutes } from '../routes/estimate.routes';
import summaryRoutes from '../routes/summary.routes';
import { utilityRoutes } from '../routes/utility.routes';
import { BaseTimeProvider } from '../providers/base.provider';
import type { RawTimeEntry } from '../providers/provider.interface';

describe('Optimized backend routes (N+1 elimination & batching)', () => {
  it('GET /estimates uses 2 DB queries instead of N+1 and computes exact status/percentage', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'est-1',
        clientName: 'Acme',
        name: 'Phase 1',
        estimatedHours: 100,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        projects: [
          { id: 'p1', estimateId: 'est-1', projectName: 'Alpha' },
          { id: 'p2', estimateId: 'est-1', projectName: 'Beta' },
        ],
      },
      {
        id: 'est-2',
        clientName: 'Globex',
        name: 'Phase 2',
        estimatedHours: 50,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        projects: [{ id: 'p3', estimateId: 'est-2', projectName: 'Beta' }],
      },
      {
        id: 'est-3',
        clientName: 'Empty',
        name: 'No projects',
        estimatedHours: 20,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        projects: [],
      },
    ]);
    const groupBy = vi.fn().mockResolvedValue([
      { project: 'Alpha', _sum: { duration: 40 } },
      { project: 'Beta', _sum: { duration: 45 } },
    ]);

    const prisma = {
      projectEstimate: { findMany },
      timeEntry: { groupBy },
    } as unknown as PrismaClient;

    const app = Fastify();
    await app.register(estimateRoutes, { prisma });
    const res = await app.inject({ method: 'GET', url: '/estimates' });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(groupBy).toHaveBeenCalledTimes(1);

    const body = res.json();
    expect(body[0]).toMatchObject({ actualHours: 85, percentage: 85, status: 'yellow' });
    expect(body[1]).toMatchObject({ actualHours: 45, percentage: 90, status: 'yellow' });
    expect(body[2]).toMatchObject({ actualHours: 0, percentage: 0, status: 'green' });
  });

  it('GET /projects/unique uses a single groupBy query instead of N+1', async () => {
    const groupBy = vi.fn().mockResolvedValue([
      { project: 'Alpha', _sum: { duration: 12.5 }, _count: 3 },
      { project: 'Beta', _sum: { duration: 5 }, _count: 1 },
    ]);
    const prisma = { timeEntry: { groupBy } } as unknown as PrismaClient;

    const app = Fastify();
    await app.register(estimateRoutes, { prisma });
    const res = await app.inject({ method: 'GET', url: '/projects/unique' });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(res.json()).toEqual([
      { name: 'Alpha', totalHours: 12.5, entryCount: 3 },
      { name: 'Beta', totalHours: 5, entryCount: 1 },
    ]);
  });

  it('GET /entries/summary/today aggregates totals at DB level via groupBy', async () => {
    const groupBy = vi.fn().mockResolvedValue([
      { source: 'TOGGL', _sum: { duration: 3.25 }, _count: { _all: 2 } },
      { source: 'TEMPO', _sum: { duration: 4.5 }, _count: { _all: 3 } },
    ]);
    const prisma = { timeEntry: { groupBy } } as unknown as PrismaClient;

    const app = Fastify();
    await app.register(summaryRoutes, { prisma });
    const res = await app.inject({ method: 'GET', url: '/entries/summary/today' });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(res.json()).toMatchObject({
      totalHours: 7.75,
      bySource: { TOGGL: 3.25, TEMPO: 4.5 },
      entryCount: 5,
    });
  });

  it('POST /utilities/meters/:id/readings/bulk uses createMany and deduplicates payload duplicates', async () => {
    const findMany = vi.fn().mockResolvedValue([
      { readingDate: new Date('2026-01-01T00:00:00.000Z'), value: 100 },
    ]);
    const createMany = vi.fn().mockResolvedValue({ count: 2 });
    const prisma = {
      meterReading: { findMany, createMany },
    } as unknown as PrismaClient;

    const app = Fastify();
    await app.register(utilityRoutes, { prisma });
    const res = await app.inject({
      method: 'POST',
      url: '/utilities/meters/m1/readings/bulk',
      payload: {
        readings: [
          { readingDate: '2026-01-01', value: 100 }, // existing duplicate
          { readingDate: '2026-02-01', value: 150 },
          { readingDate: '2026-02-01', value: 150 }, // intra-payload duplicate
          { readingDate: '2026-03-01', value: 210 },
        ],
      },
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ created: 2, skipped: 2 });
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany.mock.calls[0][0].data).toHaveLength(2);
  });

  it('BaseTimeProvider.upsertEntries batches in chunks of 50 and deduplicates externalIds (last write wins)', async () => {
    class TestProvider extends BaseTimeProvider {
      async sync() { return { count: 0, cached: false, message: '' }; }
      async fetchFromAPI() { return []; }
      transformEntry(r: RawTimeEntry) { return r; }
      upsert(entries: RawTimeEntry[]) { return this.upsertEntries(entries); }
    }

    const upsertMock = vi.fn((args) => ({ op: 'upsert', args }));
    const txMock = vi.fn(async (ops: unknown[]) => ops);
    const prisma = {
      timeEntry: { upsert: upsertMock },
      $transaction: txMock,
    } as unknown as PrismaClient;

    const entries: RawTimeEntry[] = [
      ...Array.from({ length: 120 }, (_, i) => ({
        externalId: `id-${i}`,
        date: new Date('2026-01-01T00:00:00.000Z'),
        duration: 1,
        project: 'P',
        description: `initial-${i}`,
      })),
      // Duplicate of id-0 with updated duration/description -> last write wins
      {
        externalId: 'id-0',
        date: new Date('2026-01-01T00:00:00.000Z'),
        duration: 2.5,
        project: 'P',
        description: 'updated-0',
      },
    ];

    const provider = new TestProvider(prisma, 'TOGGL', 'test-cache.json');
    const count = await provider.upsert(entries);

    expect(count).toBe(121);
    // 120 unique entries -> 3 transaction batches (50 + 50 + 20)
    expect(txMock).toHaveBeenCalledTimes(3);
    expect(upsertMock).toHaveBeenCalledTimes(120);
    // Verify id-0 received the last-write values
    const id0Call = upsertMock.mock.calls.find(
      ([arg]) => arg.where.source_externalId.externalId === 'id-0'
    );
    expect(id0Call?.[0].update).toMatchObject({ duration: 2.5, description: 'updated-0' });
  });
});
