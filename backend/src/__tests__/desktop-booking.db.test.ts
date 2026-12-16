import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../app';
import { testPrisma, resetDatabase, loginToken } from './helpers/db';
import {
  TestDevice,
  bookingBody,
  deviceCall,
  makeDevice,
  makeProject,
  ownerCall,
  putSession,
  sessionObject,
  skipBody,
} from './helpers/desktop';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAC_A = 'mac-a-0001';
const MAC_B = 'mac-b-0002';

describe('Desktop bookings', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let jwt: string;

  beforeAll(async () => {
    prisma = testPrisma();
    app = await buildApp({ prisma, logger: false });
    jwt = await loginToken(app);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  /** A stopped session of Seoul 2026-12-01, 01:00Z to 03:00Z, two hours measured. */
  const daySession = (overrides: Record<string, unknown> = {}) =>
    sessionObject({
      started_at: '2026-12-01T01:00:00.000Z',
      stopped_at: '2026-12-01T03:00:00.000Z',
      measured_ms: 7_200_000,
      total_ms: 7_200_000,
      ...overrides,
    });

  /** Stores `session` as version 1 (or `version`) for `device`. */
  async function store(device: TestDevice, session: Record<string, any>, version = 1) {
    const res = await putSession(app, device, session, version);
    expect(res.statusCode).toBe(200);
    return res.json() as { change: number };
  }

  /** A claim of `session` over `pieces` (default: the whole session) with `ms` (default: their length). */
  function claim(
    session: Record<string, any>,
    { pieces, ms, version = 1 }: { pieces?: Array<[string, string]>; ms?: number; version?: number } = {}
  ) {
    const ranges = pieces ?? [[session.started_at, session.stopped_at]];
    const length = ranges.reduce((sum, [start, end]) => sum + Date.parse(end) - Date.parse(start), 0);
    return {
      session_id: session.id,
      session_version: version,
      ms: ms ?? length,
      pieces: ranges.map(([start, end]) => ({ start, end })),
    };
  }

  const book = (device: TestDevice, id: string, body: object) =>
    deviceCall(app, device, 'PUT', `/api/desktop/bookings/${encodeURIComponent(id)}`, body);

  const counts = async () => ({
    bookings: await prisma.desktopBooking.count(),
    claims: await prisma.desktopClaim.count(),
    pieces: await prisma.desktopClaimPiece.count(),
    entries: await prisma.timeEntry.count(),
  });

  test('a booking creates one DESKTOP entry and a receipt', async () => {
    const a = await makeDevice(app, jwt, 'MacBook Pro', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    const stored = await store(a, s);

    const body = bookingBody({ project_id: projectId, amount_rule: 'custom', duration_ms: 11_700_000, claims: [claim(s)] });
    const res = await book(a, 'b-1', body);
    expect(res.statusCode).toBe(201);
    const receipt = res.json();
    expect(receipt).toEqual({
      booking_id: 'b-1',
      kind: 'booking',
      time_entry_id: expect.stringMatching(UUID),
      day: '2026-12-01',
      timezone: 'Asia/Seoul',
      duration_ms: 11_700_000,
      change: stored.change + 1,
      created_at: expect.stringMatching(ISO_UTC),
    });

    const entry = await prisma.timeEntry.findUniqueOrThrow({ where: { id: receipt.time_entry_id } });
    expect(entry).toMatchObject({
      source: 'DESKTOP',
      externalId: 'b-1',
      date: new Date('2026-12-01T01:00:00.000Z'),
      duration: 3.25,
      project: 'WORK - Northwind',
      description: 'WORK-123 Demo release; Release notes',
      startTime: null,
      endTime: null,
    });

    const booking = await prisma.desktopBooking.findUniqueOrThrow({
      where: { id: 'b-1' },
      include: { claims: { include: { pieces: true } } },
    });
    expect(booking).toMatchObject({
      deviceId: a.id,
      kind: 'booking',
      projectId,
      day: new Date('2026-12-01T00:00:00.000Z'),
      timezone: 'Asia/Seoul',
      amountRule: 'custom',
      durationMs: 11_700_000n,
      description: 'WORK-123 Demo release; Release notes',
      firstStart: new Date('2026-12-01T01:00:00.000Z'),
      approvedAt: new Date('2026-12-01T09:12:00.000Z'),
      timeEntryId: entry.id,
      change: BigInt(receipt.change),
      undoneAt: null,
    });
    expect(booking.snapshot).toEqual(body);
    expect(booking.createdAt.toISOString()).toBe(receipt.created_at);
    expect(booking.claims).toHaveLength(1);
    expect(booking.claims[0]).toMatchObject({ sessionId: s.id, sessionVersion: 1, ms: 7_200_000n });
    expect(booking.claims[0].pieces.map((p) => [p.start, p.end])).toEqual([
      [new Date('2026-12-01T01:00:00.000Z'), new Date('2026-12-01T03:00:00.000Z')],
    ]);
  });

  test('a calculated amount differing from its claims is rejected without writes', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'DEMO', client: 'Demo' });
    const s = daySession();
    await store(a, s);
    const changes = [
      { duration_ms: 11_700_000 },
      { figures: { person_ms: 7_200_000, agent_ms: 1, coverage_ms: 7_200_000 } },
      { amount_rule: 'coverage', figures: { person_ms: 7_200_000, agent_ms: 0, coverage_ms: 1 } },
    ];
    for (const change of changes) {
      const res = await book(a, 'mismatch', bookingBody({ project_id: projectId, claims: [claim(s)], ...change }));
      expect(res.statusCode).toBe(400);
    }
    expect(await counts()).toEqual({ bookings: 0, claims: 0, pieces: 0, entries: 0 });
  });

  test('the same booking again returns the stored receipt', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);
    // key order does not matter: the bodies are compared as canonical JSON
    const body = bookingBody({ project_id: projectId, claims: [claim(s)], extra: { b: 1, a: 2 } });

    const first = await book(a, 'b-1', body);
    expect(first.statusCode).toBe(201);
    const again = await book(a, 'b-1', { ...bookingBody({ project_id: projectId, claims: [claim(s)] }), extra: { a: 2, b: 1 } });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(await counts()).toEqual({ bookings: 1, claims: 1, pieces: 1, entries: 1 });
  });

  test('two equal retries at the same moment store one booking', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);
    const body = bookingBody({ project_id: projectId, claims: [claim(s)] });

    const results = await Promise.all([book(a, 'b-1', body), book(a, 'b-1', body)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 201]);
    expect(results[0].json()).toEqual(results[1].json());
    expect(await counts()).toEqual({ bookings: 1, claims: 1, pieces: 1, entries: 1 });
  });

  test('the same id with another body is refused', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);
    const body = bookingBody({ project_id: projectId, claims: [claim(s)] });
    expect((await book(a, 'b-1', body)).statusCode).toBe(201);

    const res = await book(a, 'b-1', { ...body, description: 'Something else' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'booking_conflict', message: expect.any(String) });
    expect(await counts()).toMatchObject({ bookings: 1, claims: 1, entries: 1 });
    const entry = await prisma.timeEntry.findFirstOrThrow({ where: { externalId: 'b-1' } });
    expect(entry.description).toBe('WORK-123 Demo release; Release notes');
  });

  test('two Macs claiming the same share at once: one wins', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const b = await makeDevice(app, jwt, 'B', MAC_B);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);

    const [x, y] = await Promise.all([
      book(a, 'x', bookingBody({ project_id: projectId, claims: [claim(s)] })),
      book(b, 'y', bookingBody({ project_id: projectId, claims: [claim(s)] })),
    ]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([201, 409]);
    const [winner, loser] = x.statusCode === 201 ? [x, y] : [y, x];
    expect(loser.json()).toEqual({
      error: 'booking_refused',
      message: expect.any(String),
      sessions: [{ session_id: s.id, reason: 'already_claimed', booking_id: winner.json().booking_id }],
    });
    expect(await counts()).toEqual({ bookings: 1, claims: 1, pieces: 1, entries: 1 });
  });

  test('a stale session version is refused', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);
    await store(a, { ...s, revision: 2 }, 2);

    const res = await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s, { version: 1 })] }));
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'booking_refused',
      message: expect.any(String),
      sessions: [{ session_id: s.id, reason: 'changed' }],
    });
    expect(await counts()).toEqual({ bookings: 0, claims: 0, pieces: 0, entries: 0 });
  });

  test('running, paused and unknown sessions are refused', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const running = daySession({ state: 'running', stopped_at: null });
    const paused = daySession({ state: 'paused', pause_reason: 'idle' });
    const fine = daySession();
    await store(a, running);
    await store(a, paused);
    await store(a, fine);
    const pieces: Array<[string, string]> = [['2026-12-01T01:00:00.000Z', '2026-12-01T02:00:00.000Z']];

    const res = await book(
      a,
      'b-1',
      bookingBody({
        project_id: projectId,
        claims: [
          claim(running, { pieces }),
          claim(fine, { pieces }),
          claim(paused, { pieces }),
          claim({ id: 'no-such-session' }, { pieces }),
        ],
      })
    );
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'booking_refused',
      message: expect.any(String),
      sessions: [
        { session_id: running.id, reason: 'not_stopped' },
        { session_id: paused.id, reason: 'not_stopped' },
        { session_id: 'no-such-session', reason: 'unknown' },
      ],
    });
    expect(await counts()).toEqual({ bookings: 0, claims: 0, pieces: 0, entries: 0 });
  });

  test('refuses a claim on a deleted session with reason deleted', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const deleted = daySession({ deleted_at: '2026-12-01T05:00:00.000Z' });
    // a deleted session that is also running: deleted is reported first
    const deletedRunning = daySession({ state: 'running', stopped_at: null, deleted_at: '2026-12-01T05:00:00.000Z' });
    // a deleted session whose claim names an outdated version: deleted is reported before changed
    const deletedStale = daySession({ deleted_at: '2026-12-01T05:00:00.000Z' });
    const restored = daySession();
    await store(a, restored);
    await store(a, { ...restored, revision: 2, deleted_at: '2026-12-01T05:00:00.000Z' }, 2);
    await store(a, { ...restored, revision: 3, deleted_at: null }, 3);
    await store(a, deleted);
    await store(a, deletedRunning);
    await store(a, deletedStale);

    const res = await book(
      a,
      'b-1',
      bookingBody({
        project_id: projectId,
        claims: [claim(deleted), claim(deletedRunning, { pieces: [['2026-12-01T01:00:00.000Z', '2026-12-01T02:00:00.000Z']] }), claim(deletedStale, { version: 7 }), claim(restored, { version: 3 })],
      })
    );
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'booking_refused',
      message: expect.any(String),
      sessions: [
        { session_id: deleted.id, reason: 'deleted' },
        { session_id: deletedRunning.id, reason: 'deleted' },
        { session_id: deletedStale.id, reason: 'deleted' },
      ],
    });
    expect(await counts()).toEqual({ bookings: 0, claims: 0, pieces: 0, entries: 0 });

    // a restored session books again
    expect((await book(a, 'b-2', bookingBody({ project_id: projectId, claims: [claim(restored, { version: 3 })] }))).statusCode).toBe(201);
  });

  test('overlap is found across two time zones', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    // Seoul 2026-12-01 ends at 15:00Z; Berlin 2026-12-01 runs 2026-11-30T23:00Z to 2026-12-01T23:00Z
    const s = daySession({ started_at: '2026-12-01T14:00:00.000Z', stopped_at: '2026-12-01T16:00:00.000Z' });
    await store(a, s);
    const berlin = { day: '2026-12-01', timezone: 'Europe/Berlin' };

    const seoul = await book(
      a,
      'a',
      bookingBody({ project_id: projectId, claims: [claim(s, { pieces: [['2026-12-01T14:00:00.000Z', '2026-12-01T15:00:00.000Z']] })] })
    );
    expect(seoul.statusCode).toBe(201);

    const whole = await book(
      a,
      'b',
      bookingBody({
        ...berlin,
        project_id: projectId,
        claims: [claim(s, { pieces: [['2026-12-01T14:00:00.000Z', '2026-12-01T16:00:00.000Z']] })],
      })
    );
    expect(whole.statusCode).toBe(409);
    expect(whole.json().sessions).toEqual([{ session_id: s.id, reason: 'already_claimed', booking_id: 'a' }]);

    const rest = await book(
      a,
      'c',
      bookingBody({
        ...berlin,
        project_id: projectId,
        claims: [claim(s, { pieces: [['2026-12-01T15:00:00.000Z', '2026-12-01T16:00:00.000Z']] })],
      })
    );
    expect(rest.statusCode).toBe(201);
  });

  test('claims above the session total are refused', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession({ total_ms: 3_600_000 });
    await store(a, s);

    const first = await book(
      a,
      'b-1',
      bookingBody({
        project_id: projectId,
        claims: [claim(s, { pieces: [['2026-12-01T01:00:00.000Z', '2026-12-01T02:00:00.000Z']], ms: 3_600_000 })],
      })
    );
    expect(first.statusCode).toBe(201);

    const second = await book(
      a,
      'b-2',
      bookingBody({
        project_id: projectId,
        claims: [claim(s, { pieces: [['2026-12-01T02:00:00.000Z', '2026-12-01T03:00:00.000Z']], ms: 1 })],
      })
    );
    expect(second.statusCode).toBe(409);
    expect(second.json().sessions).toEqual([{ session_id: s.id, reason: 'over_total' }]);

    // a claim that exactly reaches total_ms is accepted
    const t = daySession({ total_ms: 3_600_000 });
    await store(a, t);
    const half = await book(
      a,
      'b-3',
      bookingBody({
        project_id: projectId,
        claims: [claim(t, { pieces: [['2026-12-01T01:00:00.000Z', '2026-12-01T02:00:00.000Z']], ms: 1_800_000 })],
      })
    );
    expect(half.statusCode).toBe(201);
    const exact = await book(
      a,
      'b-4',
      bookingBody({
        project_id: projectId,
        claims: [claim(t, { pieces: [['2026-12-01T02:00:00.000Z', '2026-12-01T03:00:00.000Z']], ms: 1_800_000 })],
      })
    );
    expect(exact.statusCode).toBe(201);
  });

  test('a claim failing two checks answers with the first reason', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);
    expect((await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }))).statusCode).toBe(201);
    await store(a, { ...s, revision: 2 }, 2);

    // version 1 is stale (changed) and its piece is taken (already_claimed)
    const res = await book(a, 'b-2', bookingBody({ project_id: projectId, claims: [claim(s, { version: 1 })] }));
    expect(res.statusCode).toBe(409);
    expect(res.json().sessions).toEqual([{ session_id: s.id, reason: 'changed' }]);
  });

  test("any device may claim another device's session", async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const b = await makeDevice(app, jwt, 'B', MAC_B);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);

    const res = await book(b, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }));
    expect(res.statusCode).toBe(201);
    expect((await prisma.desktopBooking.findUniqueOrThrow({ where: { id: 'b-1' } })).deviceId).toBe(b.id);
  });

  test('a booking on a Tempo client is refused, a skip is not', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind', bookedIn: 'TEMPO' });
    const s = daySession();
    await store(a, s);

    const booking = await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }));
    expect(booking.statusCode).toBe(409);
    expect(booking.json()).toEqual({ error: 'booked_in_tempo', message: expect.any(String) });

    const skip = await book(a, 's-1', skipBody({ project_id: projectId, claims: [claim(s)] }));
    expect(skip.statusCode).toBe(201);
    expect(skip.json()).toMatchObject({ booking_id: 's-1', kind: 'skip', time_entry_id: null, duration_ms: 7_200_000 });
    expect(await counts()).toEqual({ bookings: 1, claims: 1, pieces: 1, entries: 0 });
  });

  test('an unknown project is refused', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const s = daySession();
    await store(a, s);

    const booking = await book(a, 'b-1', bookingBody({ project_id: 'no-such-project', claims: [claim(s)] }));
    expect(booking.statusCode).toBe(404);
    expect(booking.json()).toEqual({ error: 'unknown_project', message: expect.any(String) });
    const skip = await book(a, 's-1', skipBody({ project_id: 'no-such-project', claims: [claim(s)] }));
    expect(skip.statusCode).toBe(404);
    expect(skip.json()).toEqual({ error: 'unknown_project', message: expect.any(String) });
    expect(await counts()).toEqual({ bookings: 0, claims: 0, pieces: 0, entries: 0 });
  });

  test('an archived project can be booked', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    expect((await ownerCall(app, jwt, 'PATCH', `/api/projects/${projectId}`, { archived: true })).statusCode).toBe(200);
    const s = daySession();
    await store(a, s);

    const res = await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }));
    expect(res.statusCode).toBe(201);
  });

  test('a retry still succeeds after the client moved to Tempo', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);
    const body = bookingBody({ project_id: projectId, claims: [claim(s)] });
    const first = await book(a, 'b-1', body);
    expect(first.statusCode).toBe(201);

    const { clientId } = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect((await ownerCall(app, jwt, 'PATCH', `/api/clients/${clientId}`, { booked_in: 'TEMPO' })).statusCode).toBe(200);
    expect((await ownerCall(app, jwt, 'PATCH', `/api/projects/${projectId}`, { archived: true })).statusCode).toBe(200);

    const again = await book(a, 'b-1', body);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
  });

  test('pieces touching at local midnight do not overlap', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession({ started_at: '2026-12-01T14:00:00.000Z', stopped_at: '2026-12-01T16:00:00.000Z' });
    await store(a, s);

    const first = await book(
      a,
      'd-1',
      bookingBody({ project_id: projectId, claims: [claim(s, { pieces: [['2026-12-01T14:00:00.000Z', '2026-12-01T15:00:00.000Z']] })] })
    );
    expect(first.statusCode).toBe(201);
    const second = await book(
      a,
      'd-2',
      bookingBody({
        day: '2026-12-02',
        project_id: projectId,
        claims: [claim(s, { pieces: [['2026-12-01T15:00:00.000Z', '2026-12-01T16:00:00.000Z']] })],
      })
    );
    expect(second.statusCode).toBe(201);
  });

  test('a refused booking stores nothing and draws no change', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s1 = daySession();
    const s2 = daySession();
    await store(a, s1);
    await store(a, s2);

    const first = await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s1)] }));
    expect(first.statusCode).toBe(201);
    const before = await counts();

    // s2 is fine, s1 is taken: the whole booking is refused
    const refused = await book(a, 'b-2', bookingBody({ project_id: projectId, claims: [claim(s2), claim(s1)] }));
    expect(refused.statusCode).toBe(409);
    expect(refused.json().sessions).toEqual([{ session_id: s1.id, reason: 'already_claimed', booking_id: 'b-1' }]);
    expect(await counts()).toEqual(before);
    expect(await prisma.desktopBooking.findUnique({ where: { id: 'b-2' } })).toBeNull();

    const next = await book(a, 'b-3', bookingBody({ project_id: projectId, claims: [claim(s2)] }));
    expect(next.statusCode).toBe(201);
    expect(next.json().change).toBe(first.json().change + 1);
  });

  /** Stores a session and a skip over all of it; returns both. */
  async function skipOf(device: TestDevice, id: string, session = daySession()) {
    await store(device, session);
    const res = await book(device, id, skipBody({ claims: [claim(session)] }));
    expect(res.statusCode).toBe(201);
    return { session, receipt: res.json() };
  }

  const undo = (device: TestDevice, id: string, body?: object, headers?: Record<string, string>) =>
    deviceCall(app, device, 'POST', `/api/desktop/bookings/${encodeURIComponent(id)}/undo`, body, headers);

  const feed = async (device: TestDevice, query = '') => {
    const res = await deviceCall(app, device, 'GET', `/api/desktop/bookings/changes${query}`);
    expect(res.statusCode).toBe(200);
    return res.json() as { bookings: Array<Record<string, any>>; next: number };
  };

  test('a skip blocks a booking and undo frees it', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const { session: s, receipt: skip } = await skipOf(a, 's-1');

    const blocked = await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }));
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().sessions).toEqual([{ session_id: s.id, reason: 'already_claimed', booking_id: 's-1' }]);

    const res = await undo(a, 's-1');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      booking_id: 's-1',
      undone_at: expect.stringMatching(ISO_UTC),
      change: skip.change + 1,
    });

    const freed = await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }));
    expect(freed.statusCode).toBe(201);
  });

  test('undo refuses a booking id that cannot be stored', async () => {
    const a = await makeDevice(app, jwt, 'Mac A', MAC_A);
    const nul = await undo(a, 'a\u0000b');
    expect(nul.statusCode).toBe(400);
    expect(nul.json().error).toBe('validation');
    const long = await undo(a, 'x'.repeat(101));
    expect(long.statusCode).toBe(400);
    expect(long.json().error).toBe('validation');
  });

  test('undo accepts an empty JSON body like no body', async () => {
    const a = await makeDevice(app, jwt, 'Mac A', MAC_A);
    const session = daySession();
    await store(a, session);
    expect((await book(a, 's-1', skipBody({ claims: [claim(session)] }))).statusCode).toBe(201);
    const res = await undo(a, 's-1', undefined, { 'content-type': 'application/json' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ booking_id: 's-1' });
    expect((await undo(a, 's-1', {})).statusCode).toBe(200);
    // a route that needs a body still refuses the empty one
    const put = await deviceCall(app, a, 'PUT', '/api/desktop/bookings/b-9', undefined, { 'content-type': 'application/json' });
    expect(put.statusCode).toBe(400);
    expect(put.json().error).toBe('validation');
  });

  test('undo answers the same on a retry', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    await skipOf(a, 's-1');
    const first = await undo(a, 's-1', {});
    const second = await undo(a, 's-1');
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    const row = await prisma.desktopBooking.findUniqueOrThrow({ where: { id: 's-1' } });
    expect(row.change).toBe(BigInt(first.json().change));
  });

  test('undo of a booking or an unknown id is refused', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);
    expect((await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }))).statusCode).toBe(201);

    const notSkip = await undo(a, 'b-1');
    expect(notSkip.statusCode).toBe(409);
    expect(notSkip.json()).toEqual({ error: 'not_a_skip', message: expect.any(String) });
    expect((await prisma.desktopBooking.findUniqueOrThrow({ where: { id: 'b-1' } })).undoneAt).toBeNull();

    const unknown = await undo(a, 'nope');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: 'not_found', message: expect.any(String) });
  });

  test('an undone skip sent again stays undone', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    await store(a, s);
    const body = skipBody({ claims: [claim(s)] });
    expect((await book(a, 's-1', body)).statusCode).toBe(201);
    const undone = (await undo(a, 's-1')).json();

    const again = await book(a, 's-1', body);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ booking_id: 's-1', kind: 'skip', change: undone.change });
    expect((await prisma.desktopBooking.findUniqueOrThrow({ where: { id: 's-1' } })).undoneAt).not.toBeNull();

    const booked = await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }));
    expect(booked.statusCode).toBe(201);
  });

  test('the feed lists bookings of every device with claims', async () => {
    const a = await makeDevice(app, jwt, 'MacBook A', MAC_A);
    const b = await makeDevice(app, jwt, 'Mac B', MAC_B);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s1 = daySession();
    const s2 = daySession();
    await store(a, s1);
    await store(a, s2);
    const booked = (await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s1)] }))).json();
    const skipped = (await book(b, 's-1', skipBody({ claims: [claim(s2)] }))).json();

    const res = await feed(a, '?after=0');
    expect(res.next).toBe(skipped.change);
    expect(res.bookings).toEqual([
      {
        booking_id: 'b-1',
        kind: 'booking',
        device: { id: a.id, name: 'MacBook A' },
        day: '2026-12-01',
        timezone: 'Asia/Seoul',
        project_id: projectId,
        amount_rule: 'sum',
        duration_ms: 7_200_000,
        description: 'WORK-123 Demo release; Release notes',
        time_entry_id: booked.time_entry_id,
        created_at: booked.created_at,
        undone_at: null,
        change: booked.change,
        claims: [
          {
            session_id: s1.id,
            session_version: 1,
            ms: 7_200_000,
            pieces: [{ start: s1.started_at, end: s1.stopped_at }],
          },
        ],
      },
      {
        booking_id: 's-1',
        kind: 'skip',
        device: { id: b.id, name: 'Mac B' },
        day: '2026-12-01',
        timezone: 'Asia/Seoul',
        project_id: null,
        amount_rule: null,
        duration_ms: 7_200_000,
        description: '',
        time_entry_id: null,
        created_at: skipped.created_at,
        undone_at: null,
        change: skipped.change,
        claims: [
          {
            session_id: s2.id,
            session_version: 1,
            ms: 7_200_000,
            pieces: [{ start: s2.started_at, end: s2.stopped_at }],
          },
        ],
      },
    ]);
  });

  test('the feed orders claims in request order and pieces by start', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s1 = daySession();
    const s2 = daySession();
    await store(a, s1);
    await store(a, s2);
    const first = claim(s2);
    const second = claim(s1, {
      pieces: [
        ['2026-12-01T02:00:00.000Z', '2026-12-01T03:00:00.000Z'],
        ['2026-12-01T01:00:00.000Z', '2026-12-01T01:30:00.000Z'],
      ],
    });
    expect((await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [first, second] }))).statusCode).toBe(201);

    const [item] = (await feed(a)).bookings;
    expect(item.claims.map((c: any) => c.session_id)).toEqual([s2.id, s1.id]);
    expect(item.claims[1].pieces).toEqual([
      { start: '2026-12-01T01:00:00.000Z', end: '2026-12-01T01:30:00.000Z' },
      { start: '2026-12-01T02:00:00.000Z', end: '2026-12-01T03:00:00.000Z' },
    ]);
  });

  test('the feed shows an undone skip once at its new change', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const { receipt: skip } = await skipOf(a, 's-1');
    const s2 = daySession();
    await store(a, s2);
    const booked = (await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s2)] }))).json();
    const undone = (await undo(a, 's-1')).json();

    const all = await feed(a);
    expect(all.bookings.map((x) => x.booking_id)).toEqual(['b-1', 's-1']);
    expect(all.bookings[1]).toMatchObject({ undone_at: undone.undone_at, change: undone.change });
    expect(all.next).toBe(undone.change);

    const later = await feed(a, `?after=${booked.change}`);
    expect(later.bookings.map((x) => x.booking_id)).toEqual(['s-1']);
    expect(later.bookings[0].undone_at).toBe(undone.undone_at);
    expect(skip.change).toBeLessThan(booked.change);
  });

  test('the feed pages by change without skipping', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    for (let i = 1; i <= 5; i++) {
      const s = daySession();
      await store(a, s);
      expect((await book(a, `b-${i}`, bookingBody({ project_id: projectId, claims: [claim(s)] }))).statusCode).toBe(201);
    }
    const seen: string[] = [];
    let after = 0;
    const sizes: number[] = [];
    for (let page = 0; page < 3; page++) {
      const res = await feed(a, `?after=${after}&limit=2`);
      sizes.push(res.bookings.length);
      seen.push(...res.bookings.map((x) => x.booking_id));
      after = res.next;
    }
    expect(sizes).toEqual([2, 2, 1]);
    expect(seen).toEqual(['b-1', 'b-2', 'b-3', 'b-4', 'b-5']);
    expect(await feed(a, `?after=${after}&limit=2`)).toEqual({ bookings: [], next: after });
  });

  test('the feed refuses a bad query and is not taken for an id', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const res = await deviceCall(app, a, 'GET', '/api/desktop/bookings/changes?after=-1');
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('validation');
  });

  test('sessions and bookings share one change sequence', async () => {
    const a = await makeDevice(app, jwt, 'A', MAC_A);
    const b = await makeDevice(app, jwt, 'B', MAC_B);
    const projectId = await makeProject(app, jwt, { key: 'WORK', client: 'Northwind' });
    const s = daySession();
    const first = await store(a, s);
    const booked = (await book(a, 'b-1', bookingBody({ project_id: projectId, claims: [claim(s)] }))).json();
    const second = await store(a, daySession());

    expect(first.change).toBeLessThan(booked.change);
    expect(booked.change).toBeLessThan(second.change);
    const sessions = (await deviceCall(app, b, 'GET', '/api/desktop/changes?after=0')).json();
    expect(sessions.changes.map((c: any) => c.change)).toEqual([first.change, second.change]);
    expect((await feed(b)).bookings.map((x) => x.change)).toEqual([booked.change]);
  });
});
