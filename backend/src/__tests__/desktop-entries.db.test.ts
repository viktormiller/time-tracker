import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../app';
import { testPrisma, resetDatabase, loginToken } from './helpers/db';
import { TestDevice, bookingBody, deviceCall, makeDevice, makeProject, ownerCall, putSession, sessionObject } from './helpers/desktop';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('Existing VTT entries for the review', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let jwt: string;
  let device: TestDevice;

  beforeAll(async () => {
    prisma = testPrisma();
    app = await buildApp({ prisma, logger: false });
    jwt = await loginToken(app);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    device = await makeDevice(app, jwt, 'Mac A', 'mac-a-0001');
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  const entries = (from: string, to: string, tz: string) =>
    deviceCall(app, device, 'GET', `/api/desktop/entries?from=${from}&to=${to}&tz=${encodeURIComponent(tz)}`);

  const row = (source: string, date: string, project: string | null, duration = 1, description: string | null = null) =>
    prisma.timeEntry.create({ data: { source, date: new Date(date), duration, project, description } });

  test('entries of a Seoul day with their catalog projects', async () => {
    const p1 = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const p2 = await makeProject(app, jwt, { key: 'WEB', client: 'Website GmbH' });
    await prisma.importMapping.createMany({
      data: [
        { source: 'TEMPO', matchValue: 'WORK', projectId: p1 },
        { source: 'TOGGL', matchValue: 'Website', projectId: p2 },
      ],
    });
    const tempo = await row('TEMPO', '2026-12-01T01:00:00.000Z', 'WORK-12 - Basis', 1.5, 'Arbeit');
    const toggl = await row('TOGGL', '2026-12-01T02:00:00.000Z', 'Website');
    const clockify = await row('CLOCKIFY', '2026-12-01T03:00:00.000Z', 'Intern');
    const manual = await row('MANUAL', '2026-12-01T04:00:00.000Z', 'x');

    const res = await entries('2026-12-01', '2026-12-01', 'Asia/Seoul');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.server_time).toMatch(ISO_UTC);
    expect(body.entries).toEqual([
      {
        id: tempo.id, source: 'TEMPO', day: '2026-12-01', date: '2026-12-01T01:00:00.000Z', duration_ms: 5_400_000,
        project_text: 'WORK-12 - Basis', description: 'Arbeit', project_id: p1, booking_id: null,
      },
      expect.objectContaining({ id: toggl.id, project_id: p2, booking_id: null, description: null }),
      expect.objectContaining({ id: clockify.id, project_id: null, booking_id: null }),
      expect.objectContaining({ id: manual.id, project_id: null, booking_id: null }),
    ]);
  });

  test('a TEMPO row whose Jira key has no mapping rule has no project', async () => {
    const p1 = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    await prisma.importMapping.create({ data: { source: 'TEMPO', matchValue: 'WORK', projectId: p1 } });
    const unmapped = await row('TEMPO', '2026-12-01T01:00:00.000Z', 'ABC-7 - Anderes', 1, 'x');
    const res = await entries('2026-12-01', '2026-12-01', 'Asia/Seoul');
    expect(res.statusCode).toBe(200);
    expect(res.json().entries).toEqual([
      expect.objectContaining({ id: unmapped.id, source: 'TEMPO', project_id: null, booking_id: null }),
    ]);
  });

  test('a DESKTOP row carries its booking and project', async () => {
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const session = sessionObject({
      started_at: '2026-12-01T01:00:00.000Z',
      stopped_at: '2026-12-01T04:15:00.001Z',
      measured_ms: 11_700_001,
      total_ms: 11_700_001,
    });
    expect((await putSession(app, device, session, 1)).statusCode).toBe(200);
    const claims = [
      {
        session_id: session.id,
        session_version: 1,
        ms: 11_700_001,
        pieces: [{ start: session.started_at, end: session.stopped_at }],
      },
    ];
    const put = await deviceCall(
      app, device, 'PUT', '/api/desktop/bookings/b-1',
      bookingBody({ project_id: projectId, claims })
    );
    expect(put.statusCode).toBe(201);

    const res = await entries('2026-12-01', '2026-12-01', 'Asia/Seoul');
    expect(res.json().entries).toEqual([
      expect.objectContaining({ source: 'DESKTOP', project_id: projectId, booking_id: 'b-1', duration_ms: 11_700_001 }),
    ]);
  });

  test('local midnight belongs to the new day', async () => {
    const midnight = await row('MANUAL', '2026-12-01T15:00:00.000Z', null);
    expect((await entries('2026-12-01', '2026-12-01', 'Asia/Seoul')).json().entries).toEqual([]);
    const next = (await entries('2026-12-02', '2026-12-02', 'Asia/Seoul')).json().entries;
    expect(next).toEqual([expect.objectContaining({ id: midnight.id, day: '2026-12-02' })]);
    const berlin = (await entries('2026-12-01', '2026-12-01', 'Europe/Berlin')).json().entries;
    expect(berlin).toEqual([expect.objectContaining({ id: midnight.id, day: '2026-12-01' })]);
  });

  test('the range is checked', async () => {
    const bad = [
      '/api/desktop/entries?from=2026-01-01&to=2026-03-04&tz=Asia/Seoul',
      '/api/desktop/entries?from=2026-12-02&to=2026-12-01&tz=Asia/Seoul',
      '/api/desktop/entries?from=2026-12-01&to=2026-12-01&tz=Mars/Olympus',
      '/api/desktop/entries?from=2026-12-01&tz=Asia/Seoul',
    ];
    for (const url of bad) {
      const res = await deviceCall(app, device, 'GET', url);
      expect(res.statusCode, url).toBe(400);
      expect(res.json().error).toBe('validation');
    }
    // 62 days inclusive is the limit
    expect((await entries('2026-01-01', '2026-03-03', 'Asia/Seoul')).statusCode).toBe(200);
  });

  test('entries needs a device token', async () => {
    const res = await ownerCall(app, jwt, 'GET', '/api/desktop/entries?from=2026-12-01&to=2026-12-01&tz=Asia/Seoul');
    expect(res.statusCode).toBe(401);
  });
});
