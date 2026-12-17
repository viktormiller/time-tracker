import { beforeAll, afterAll, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../app';
import { loginToken, resetDatabase, testPrisma } from './helpers/db';
import { deviceCall, ownerCall, putSession, makeDevice, makeProject, sessionObject, bookingBody } from './helpers/desktop';

const prisma = testPrisma();
let app: Awaited<ReturnType<typeof buildApp>>;
let jwt: string;
beforeAll(async () => {
  app = await buildApp({ prisma, logger: false });
  jwt = await loginToken(app);
});
beforeEach(async () => { await resetDatabase(prisma); });
afterAll(async () => { await app.close(); await prisma.$disconnect(); });

const read = () => ownerCall(app, jwt, 'GET', '/api/vtt/measurements?tz=Asia%2FSeoul');
async function restricted(macId = 'mac-1') {
  const response = await ownerCall(app, jwt, 'POST', '/api/devices', { name: macId, measurements_only: true });
  const { device, token } = response.json();
  expect(device.measurements_only).toBe(true);
  return { ...device, macId, token };
}
const start = '2026-12-01T14:30:00Z';
const end = '2026-12-01T15:30:00Z';
const row = {
  id: 'test', title: 'Draft', ticket_ref: 'T-1', actor: 'me', actor_kind: 'agent',
  state: 'stopped', started_at: start, stopped_at: end, total_ms: 3600000,
  intervals: [{ start, end, ms: 3600000 }], adjustments: [],
};

test('a restricted device can only send completed measurements, never notes or bookings', async () => {
  const d = await restricted();
  expect((await deviceCall(app, d, 'GET', '/api/desktop/me')).statusCode).toBe(200);
  for (const extra of [{ note: 'private' }, { state: 'paused' }, { state: 'running' }, { deleted_at: end },
      { intervals: [{ start, end, ms: 1, note: 'private' }] }]) {
    expect((await putSession(app, d, { ...row, ...extra }, 1)).statusCode).toBe(400);
  }
  expect((await deviceCall(app, d, 'PUT', '/api/desktop/bookings/one', bookingBody())).statusCode).toBe(403);
  expect((await deviceCall(app, d, 'GET', '/api/desktop/changes')).statusCode).toBe(403);
  expect((await deviceCall(app, d, 'GET', '/api/vtt/measurements?tz=UTC')).statusCode).toBe(401);
  expect((await app.inject({ url: '/api/vtt/measurements?tz=UTC' })).statusCode).toBe(401);
  expect((await ownerCall(app, jwt, 'GET', '/api/vtt/measurements?tz=wrong')).statusCode).toBe(400);
  expect(await prisma.desktopSession.count()).toBe(0);
  expect((await putSession(app, d, row, 1)).statusCode).toBe(200);
  expect((await read()).json()).toMatchObject([
    { day: '2026-12-01', ms: 1800000, actor: 'agent', ticket: 'T-1' },
    { day: '2026-12-02', ms: 1800000 },
  ]);
  expect((await ownerCall(app, jwt, 'GET', '/api/stats')).json()).toEqual([]);
  const other = await makeDevice(app, jwt, 'Other', 'another-mac');
  expect((await deviceCall(app, other, 'GET', '/api/desktop/changes')).json().changes).toEqual([]);
});

test('hiding a known measurement is scoped, idempotent and safe after a restore', async () => {
  const d = await restricted();
  const hide = (device = d) => deviceCall(app, device, 'PUT', '/api/desktop/sessions/test/versions/2', { deleted: true });
  expect((await hide()).statusCode).toBe(404);
  expect((await putSession(app, d, row, 1)).statusCode).toBe(200);
  expect((await hide(await restricted('other'))).statusCode).toBe(404);
  expect((await read()).json()).toHaveLength(2);
  const receipt = await hide();
  expect(receipt.statusCode).toBe(200);
  expect((await hide()).json()).toEqual(receipt.json());
  expect((await read()).json()).toHaveLength(0);
  expect((await putSession(app, d, row, 3)).statusCode).toBe(200);
  await hide();
  expect((await read()).json()).toHaveLength(2);
  expect(await prisma.desktopSessionVersion.count()).toBe(3);
  expect(await prisma.timeEntry.count()).toBe(0);
});

test('the dashboard never exposes notes and never counts a measurement as an additional booking', async () => {
  const d = await makeDevice(app, jwt, 'Full', 'mac-full');
  const project_id = await makeProject(app, jwt, { key: 'DEMO', client: 'Example' });
  for (const [i, actor_kind] of ['human', 'agent'].entries()) {
    const s = sessionObject({ id: 'id' + i, actor_kind, note: 'private note', total_ms: 1800000 });
    expect((await putSession(app, d, s, 1)).statusCode).toBe(200);
  }
  const claims = ['id0', 'id1'].map(session_id => ({ session_id, session_version: 1, ms: 1800000,
    pieces: [{ start: '2026-12-01T01:00:00Z', end: '2026-12-01T01:30:00Z' }] }));
  const booking = bookingBody({ project_id, claims, figures: { person_ms: 1800000, agent_ms: 1800000, coverage_ms: 1800000 } });
  const answer = await deviceCall(app, d, 'PUT', '/api/desktop/bookings/one', booking);
  expect(answer.statusCode).toBe(201);
  const stats = await ownerCall(app, jwt, 'GET', '/api/stats?desktop=actors');
  expect(stats.json()).toMatchObject([{ source: 'DESKTOP', duration: 1, desktopAgentMs: 1800000,
    client: 'Example', projectKey: 'DEMO', catalogProject: 'Example', project: 'DEMO - Example' }]);
  expect(stats.json()[0].desktopClaims).toEqual(expect.arrayContaining(['id0', 'id1'].map(sessionId => ({
    sessionId, ms: 1800000,
    pieces: [{ start: Date.parse('2026-12-01T01:00:00Z'), end: Date.parse('2026-12-01T01:30:00Z') }],
  }))));
  expect((await ownerCall(app, jwt, 'GET', '/api/stats')).body).not.toContain('desktopClaims');
  expect((await read()).body).not.toContain('private note');
  expect(stats.body).not.toContain('private note');
});

test('an edited span replaces original intervals before assigning the day and computing coverage', async () => {
  const d = await restricted();
  const span = { start: '2026-12-01T15:30:00Z', end: '2026-12-01T16:30:00Z' };
  expect((await putSession(app, d, { ...row, span, shown_start: span.start, shown_end: span.end }, 1)).statusCode).toBe(200);
  const data = (await read()).json();
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({ day: '2026-12-02', ms: 3600000,
    intervals: [{ start: Date.parse(span.start), end: Date.parse(span.end) }] });
});

test('a fully retained review range has a position, a partial amount stays unplaced', async () => {
  const d = await restricted();
  const adjustments = [
    { from: '2026-12-01T14:00:00Z', to: '2026-12-01T14:10:00Z', ms: 600000 },
    { from: '2026-12-01T14:10:00Z', to: '2026-12-01T14:20:00Z', ms: 120000 },
  ];
  expect((await putSession(app, d, { ...row, adjustments, total_ms: 4320000 }, 1)).statusCode).toBe(200);
  const data = (await read()).json();
  expect(data[0].ms).toBe(2520000);
  expect(data[0].intervals).toEqual([
    { start: Date.parse(adjustments[0].from), end: Date.parse(adjustments[0].to), reviewed: true },
    { start: Date.parse(start), end: Date.parse('2026-12-01T15:00:00Z') },
  ]);
  expect(data[1].ms).toBe(1800000);
});

test('conditional reads use the latest accepted change, not client time, retries or browser visits', async () => {
  const poll = (tag: string, tz = 'Asia%2FSeoul') => app.inject({
    url: '/api/vtt/measurements?tz=' + tz, headers: { authorization: 'Bearer ' + jwt, 'if-none-match': tag },
  });
  const empty = await read();
  expect(empty.json()).toEqual([]);
  expect(empty.headers['x-vtt-last-sync']).toBeUndefined();
  expect((await poll(String(empty.headers.etag))).statusCode).toBe(304);
  const d = await restricted();
  expect((await putSession(app, d, row, 2)).statusCode).toBe(200);
  const loaded = await poll(String(empty.headers.etag));
  const tag = String(loaded.headers.etag);
  const receipt = (await prisma.desktopSessionVersion.findFirstOrThrow()).receivedAt.toISOString();
  expect(loaded.statusCode).toBe(200);
  expect(loaded.headers['x-vtt-last-sync']).toBe(receipt);
  expect(loaded.headers['cache-control']).toBe('private, no-store');
  expect(loaded.json()).toHaveLength(2);
  const utc = await poll(tag, 'UTC');
  expect(utc.statusCode).toBe(200);
  expect(utc.json()).toHaveLength(1);
  expect(utc.headers.etag).not.toBe(tag);

  // A replay and an older upload do not change the current view or its timestamp.
  expect((await putSession(app, d, row, 2)).statusCode).toBe(200);
  expect((await putSession(app, d, row, 1)).statusCode).toBe(200);
  const unchanged = await poll(tag);
  expect(unchanged.statusCode).toBe(304);
  expect(unchanged.body).toBe('');
  expect(unchanged.headers.etag).toBe(tag);
  expect(unchanged.headers['x-vtt-last-sync']).toBe(receipt);
  const forbidden = await app.inject({ url: '/api/vtt/measurements?tz=Asia%2FSeoul', headers: { 'if-none-match': tag } });
  expect(forbidden.statusCode).toBe(401);
  expect(forbidden.headers['x-vtt-last-sync']).toBeUndefined();
  expect(forbidden.headers.etag).toBeUndefined();

  expect((await deviceCall(app, d, 'PUT', '/api/desktop/sessions/test/versions/3', { deleted: true })).statusCode).toBe(200);
  const hidden = await poll(tag);
  expect(hidden.statusCode).toBe(200);
  expect(hidden.json()).toEqual([]);
  const deletion = await prisma.desktopSessionVersion.findFirstOrThrow({ where: { version: 3 } });
  expect(hidden.headers['x-vtt-last-sync']).toBe(deletion.receivedAt.toISOString());
  expect(hidden.headers.etag).not.toBe(tag);
  expect((await putSession(app, d, row, 4)).statusCode).toBe(200);
  expect((await poll(String(hidden.headers.etag))).json()).toHaveLength(2);
  expect(await prisma.timeEntry.count()).toBe(0);
});
