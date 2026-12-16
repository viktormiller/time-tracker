import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { buildApp } from '../app';
import { testPrisma, resetDatabase, loginToken } from './helpers/db';
import { TestDevice, bookingBody, deviceCall, makeDevice, makeProject, ownerCall, putSession, sessionObject, skipBody } from './helpers/desktop';
import { DESKTOP_LOCKED_MESSAGE, DESKTOP_SOURCE_MESSAGE } from '../services/desktop-booking.service';

describe('Bookings in the totals, locked in the entry routes', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let jwt: string;
  let device: TestDevice;
  let projectId: string;

  beforeAll(async () => {
    prisma = testPrisma();
    app = await buildApp({ prisma, logger: false });
    jwt = await loginToken(app);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    device = await makeDevice(app, jwt, 'Mac A', 'mac-a-0001');
    projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  /** A stopped session whose only piece is `[max(dayStart, now - 60 s), now)` of today in the server's zone. */
  async function todayPiece() {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const now = new Date();
    const day = formatInTimeZone(now, tz, 'yyyy-MM-dd');
    const dayStart = fromZonedTime(`${day}T00:00:00`, tz);
    const start = new Date(Math.max(dayStart.getTime(), now.getTime() - 60_000));
    const ms = now.getTime() - start.getTime();
    const session = sessionObject({
      started_at: start.toISOString(),
      stopped_at: now.toISOString(),
      measured_ms: ms,
      total_ms: ms,
    });
    expect((await putSession(app, device, session, 1)).statusCode).toBe(200);
    const claims = [
      { session_id: session.id, session_version: 1, ms, pieces: [{ start: start.toISOString(), end: now.toISOString() }] },
    ];
    return { tz, day, claims, start, ms };
  }

  async function bookToday() {
    const { tz, day, claims, start, ms } = await todayPiece();
    const res = await deviceCall(app, device, 'PUT', '/api/desktop/bookings/b-1', bookingBody({ project_id: projectId, claims, day, timezone: tz }));
    expect(res.statusCode).toBe(201);
    return { start, ms, timeEntryId: res.json().time_entry_id as string };
  }

  const manual = (id = 'm-1') =>
    prisma.timeEntry.create({ data: { source: 'MANUAL', externalId: id, date: new Date(), duration: 1, project: 'x' } });

  test('a booking counts in stats and the today and week summaries', async () => {
    const { start, ms, timeEntryId } = await bookToday();
    const hours = ms / 3_600_000;
    const utcDay = start.toISOString().slice(0, 10);

    const stats = await ownerCall(app, jwt, 'GET', `/api/stats?from=${utcDay}&to=${utcDay}`);
    expect(stats.statusCode).toBe(200);
    const rows = stats.json();
    expect(rows).toEqual([expect.objectContaining({ id: timeEntryId, source: 'DESKTOP' })]);
    expect(rows[0].duration).toBeCloseTo(hours, 9);

    for (const url of ['/api/entries/summary/today', '/api/entries/summary/week']) {
      const res = await ownerCall(app, jwt, 'GET', url);
      expect(res.statusCode, url).toBe(200);
      const body = res.json();
      expect(body.totalHours, url).toBeCloseTo(hours, 2);
      expect(body.bySource.DESKTOP, url).toBeCloseTo(hours, 2);
    }
  });

  test('a skip and a measurement count nowhere', async () => {
    const { tz, day, claims, start } = await todayPiece();
    const res = await deviceCall(app, device, 'PUT', '/api/desktop/bookings/s-1', skipBody({ claims, day, timezone: tz }));
    expect(res.statusCode).toBe(201);
    const utcDay = start.toISOString().slice(0, 10);

    expect((await ownerCall(app, jwt, 'GET', `/api/stats?from=${utcDay}&to=${utcDay}`)).json()).toEqual([]);
    const today = (await ownerCall(app, jwt, 'GET', '/api/entries/summary/today')).json();
    expect(today.totalHours).toBe(0);
    expect(today.bySource).toEqual({});
  });

  test('a DESKTOP row cannot be edited', async () => {
    const { timeEntryId } = await bookToday();
    const before = await prisma.timeEntry.findUniqueOrThrow({ where: { id: timeEntryId } });
    const res = await ownerCall(app, jwt, 'PUT', `/api/entries/${timeEntryId}`, {
      date: new Date().toISOString(), duration: 5, project: 'Other', description: 'edited', source: 'MANUAL',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: DESKTOP_LOCKED_MESSAGE });
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: timeEntryId } })).toEqual(before);
  });

  test('a DESKTOP row cannot be deleted', async () => {
    const { timeEntryId } = await bookToday();
    const res = await ownerCall(app, jwt, 'DELETE', `/api/entries/${timeEntryId}`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: DESKTOP_LOCKED_MESSAGE });
    expect(await prisma.timeEntry.count({ where: { id: timeEntryId } })).toBe(1);
  });

  test('bulk delete with a DESKTOP row deletes nothing', async () => {
    const { timeEntryId } = await bookToday();
    const m = await manual();
    const res = await ownerCall(app, jwt, 'POST', '/api/entries/bulk-delete', { ids: [m.id, timeEntryId] });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: DESKTOP_LOCKED_MESSAGE });
    expect(await prisma.timeEntry.count({ where: { id: { in: [m.id, timeEntryId] } } })).toBe(2);
  });

  test('bulk delete without DESKTOP rows works as before', async () => {
    const a = await manual('m-1');
    const b = await manual('m-2');
    const res = await ownerCall(app, jwt, 'POST', '/api/entries/bulk-delete', { ids: [a.id, b.id] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ success: true, deleted: 2 });
    expect(await prisma.timeEntry.count()).toBe(0);
  });

  test('an imported TEMPO row is still updated as before', async () => {
    const tempo = await prisma.timeEntry.create({
      data: { source: 'TEMPO', externalId: 't-2', date: new Date('2026-12-01T01:00:00.000Z'), duration: 1, project: 'WORK-1' },
    });
    const res = await ownerCall(app, jwt, 'PUT', `/api/entries/${tempo.id}`, {
      date: '2026-12-01T02:00:00.000Z', duration: 2.5, project: 'WORK-2', description: 'edited', source: 'TEMPO',
    });
    expect(res.statusCode).toBe(200);
    const stored = await prisma.timeEntry.findUniqueOrThrow({ where: { id: tempo.id } });
    expect(stored).toMatchObject({
      source: 'TEMPO', externalId: 't-2', duration: 2.5, project: 'WORK-2', description: 'edited',
    });
    expect(stored.date.toISOString()).toBe('2026-12-01T02:00:00.000Z');
  });

  test('a MANUAL row with an allowed source is still updated as before', async () => {
    const m = await manual('m-upd');
    const res = await ownerCall(app, jwt, 'PUT', `/api/entries/${m.id}`, {
      date: '2026-12-01', duration: 1, project: 'Neu', description: 'geändert', source: 'MANUAL',
      startTime: '09:00', endTime: '11:30', timezone: 'Asia/Seoul',
    });
    expect(res.statusCode).toBe(200);
    const stored = await prisma.timeEntry.findUniqueOrThrow({ where: { id: m.id } });
    expect(stored).toMatchObject({
      source: 'MANUAL', duration: 2.5, project: 'Neu', description: 'geändert', startTime: '09:00', endTime: '11:30',
    });
    expect(stored.date.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  test('a row cannot become a DESKTOP row', async () => {
    const tempo = await prisma.timeEntry.create({
      data: { source: 'TEMPO', externalId: 't-1', date: new Date('2026-12-01T01:00:00.000Z'), duration: 1, project: 'WORK-1' },
    });
    const before = await prisma.timeEntry.findUniqueOrThrow({ where: { id: tempo.id } });
    const res = await ownerCall(app, jwt, 'PUT', `/api/entries/${tempo.id}`, {
      date: '2026-12-01T01:00:00.000Z', duration: 2, project: 'WORK-1', description: 'x', source: 'DESKTOP',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: DESKTOP_SOURCE_MESSAGE });
    expect(await prisma.timeEntry.findUniqueOrThrow({ where: { id: tempo.id } })).toEqual(before);
  });

  test('a manual entry cannot be created as DESKTOP', async () => {
    const res = await ownerCall(app, jwt, 'POST', '/api/entries', {
      date: '2026-12-01', startTime: '09:00', endTime: '10:00', project: 'x', source: 'DESKTOP',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: DESKTOP_SOURCE_MESSAGE });
    expect(await prisma.timeEntry.count()).toBe(0);
  });
});
