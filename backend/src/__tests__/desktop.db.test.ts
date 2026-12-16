import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../app';
import { readCatalog } from '../services/catalog.service';
import { testPrisma, resetDatabase, loginToken } from './helpers/db';
import {
  AS_OF,
  Method,
  TestDevice,
  deviceCall,
  makeDevice as createDevice,
  ownerCall,
  putSession,
  sessionObject,
} from './helpers/desktop';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAC_A = 'mac-a-0001';
const MAC_B = 'mac-b-0002';
const MAC_C = 'mac-c-0003';

describe('Desktop sync', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let jwt: string;

  const owner = (method: Method, url: string, payload?: object) => ownerCall(app, jwt, method, url, payload);
  const call = (device: TestDevice, method: Method, url: string, payload?: object | string, headers = {}) =>
    deviceCall(app, device, method, url, payload, headers);
  const makeDevice = (name: string, macId: string) => createDevice(app, jwt, name, macId);
  const session = sessionObject;
  const put = (device: TestDevice, s: Record<string, any>, version: number | string, asOf: string = AS_OF) =>
    putSession(app, device, s, version, asOf);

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

  const changes = (device: TestDevice, query: string) => call(device, 'GET', `/api/desktop/changes?${query}`);

  test('me returns the device and server time', async () => {
    const a = await makeDevice('MacBook Pro', MAC_A);
    const before = Date.now();
    const res = await call(a, 'GET', '/api/desktop/me');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toEqual({ device: { id: a.id, name: 'MacBook Pro' }, server_time: expect.stringMatching(ISO_UTC) });
    const serverTime = Date.parse(body.server_time);
    expect(serverTime).toBeGreaterThanOrEqual(before - 1000);
    expect(serverTime).toBeLessThanOrEqual(Date.now() + 1000);

    // a JWT is refused, a missing token too, both in the contract shape
    const withJwt = await app.inject({
      method: 'GET',
      url: '/api/desktop/me',
      headers: { authorization: `Bearer ${jwt}`, 'x-vtt-mac-id': MAC_A },
    });
    expect(withJwt.statusCode).toBe(401);
    expect(withJwt.json()).toEqual({ error: 'unauthorized', message: expect.any(String) });
    const anonymous = await app.inject({ method: 'GET', url: '/api/desktop/me' });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toEqual({ error: 'unauthorized', message: expect.any(String) });

    // another Mac with the same token
    const other = await call({ ...a, macId: MAC_B }, 'GET', '/api/desktop/me');
    expect(other.statusCode).toBe(403);
    expect(other.json()).toEqual({ error: 'mac_mismatch', message: expect.any(String) });

    // an unknown desktop path answers in the contract shape
    const unknown = await call(a, 'GET', '/api/desktop/nothing-here');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: 'not_found', message: expect.any(String) });
  });

  test('the desktop catalog carries booked_in per client and project', async () => {
    const a = await makeDevice('MacBook Pro', MAC_A);
    const client = (await owner('POST', '/api/clients', { name: 'Example' })).json();
    await owner('POST', '/api/projects', { key: 'work', name: 'Work', client_id: client.id });
    const before = (await call(a, 'GET', '/api/desktop/catalog')).json();
    expect(before.clients[0].booked_in).toBe('VTT');
    expect(before.projects[0].booked_in).toBe('VTT');

    expect((await owner('PATCH', `/api/clients/${client.id}`, { booked_in: 'TEMPO' })).statusCode).toBe(200);
    const res = await call(a, 'GET', `/api/desktop/catalog?since=${before.version}`);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.version).toBe(before.version + 1);
    expect(body.clients[0].booked_in).toBe('TEMPO');
    expect(body.projects[0].booked_in).toBe('TEMPO');
    expect(body).toEqual(await readCatalog(prisma));
  });

  test('catalog answers 304 when nothing changed', async () => {
    const a = await makeDevice('MacBook Pro', MAC_A);

    const empty = await call(a, 'GET', '/api/desktop/catalog');
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ version: 0, clients: [], projects: [] });
    const unchangedEmpty = await call(a, 'GET', '/api/desktop/catalog?since=0');
    expect(unchangedEmpty.statusCode).toBe(304);
    expect(unchangedEmpty.body).toBe('');

    const client = (await owner('POST', '/api/clients', { name: 'Example' })).json();
    expect((await owner('POST', '/api/projects', { key: 'work', name: 'Work', client_id: client.id })).statusCode).toBe(201);

    const full = await call(a, 'GET', '/api/desktop/catalog?since=0');
    expect(full.statusCode).toBe(200);
    const catalog = await readCatalog(prisma);
    expect(catalog.version).toBe(2);
    expect(full.json()).toEqual(catalog);
    expect(full.json().projects[0]).toEqual({
      id: expect.any(String),
      key: 'WORK',
      name: 'Work',
      client_id: client.id,
      archived: false,
      booked_in: 'VTT',
    });

    const unchanged = await call(a, 'GET', '/api/desktop/catalog?since=2');
    expect(unchanged.statusCode).toBe(304);
    expect(unchanged.body).toBe('');

    expect((await call(a, 'GET', '/api/desktop/catalog?since=1')).statusCode).toBe(200);

    for (const since of ['abc', '-1', '1.5', '', '1e3', '0x2']) {
      const bad = await call(a, 'GET', `/api/desktop/catalog?since=${since}`);
      expect(bad.statusCode, since).toBe(400);
      expect(bad.json()).toEqual({ error: 'validation', message: expect.any(String) });
    }
  });

  test('the first version makes the device the owner', async () => {
    const a = await makeDevice('MacBook Pro', MAC_A);
    const s = session({ project: { id: 'local-project-7', key: 'LOCAL', name: 'Not in VTT' }, extra_field: { b: 1, a: [2, 1] } });

    const res = await put(a, s, 1);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toEqual({ session_id: s.id, version: 1, change: expect.any(Number) });
    expect(Number.isInteger(body.change)).toBe(true);
    expect(body.change).toBeGreaterThan(0);

    const row = await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } });
    expect(row).toMatchObject({
      deviceId: a.id,
      version: 1,
      change: BigInt(body.change),
      state: 'stopped',
      actorName: 'Alex',
      actorKind: 'human',
      // a project unknown to VTT does not fail the write
      projectId: null,
      startedAt: new Date('2026-11-30T09:00:00.000Z'),
      stoppedAt: new Date('2026-11-30T10:00:00.000Z'),
      totalMs: 3_600_000n,
      asOf: new Date(AS_OF),
    });
    // unknown fields are kept as received
    expect(row.payload).toEqual(s);

    const versions = await prisma.desktopSessionVersion.findMany({ where: { sessionId: s.id } });
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, change: BigInt(body.change), asOf: new Date(AS_OF) });
    expect(versions[0].payload).toEqual(s);

    // a newer version by the owner gets a higher change number and updates the session
    const running = { ...s, state: 'running', stopped_at: null, revision: 2 };
    const second = await put(a, running, 2, '2026-11-30T10:05:00+09:00');
    expect(second.statusCode).toBe(200);
    expect(second.json().change).toBeGreaterThan(body.change);
    const updated = await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } });
    expect(updated).toMatchObject({
      version: 2,
      state: 'running',
      stoppedAt: null,
      change: BigInt(second.json().change),
      asOf: new Date('2026-11-30T01:05:00.000Z'),
    });
  });

  test('another device cannot write the session', async () => {
    const a = await makeDevice('A', MAC_A);
    const b = await makeDevice('B', MAC_B);
    const s = session();
    expect((await put(a, s, 1)).statusCode).toBe(200);

    for (const version of [1, 2]) {
      const res = await put(b, { ...s, title: 'Taken over' }, version);
      expect(res.statusCode, String(version)).toBe(403);
      expect(res.json()).toEqual({ error: 'not_owner', message: expect.any(String) });
    }
    // the same payload from another device is refused too
    expect((await put(b, s, 1)).statusCode).toBe(403);

    const row = await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } });
    expect(row).toMatchObject({ deviceId: a.id, version: 1 });
    expect(await prisma.desktopSessionVersion.count()).toBe(1);
  });

  test('the same version again returns the same answer', async () => {
    const a = await makeDevice('A', MAC_A);
    const s = session({ project: null, open_review_items: [{ kind: 'gap', at: 'x' }] });

    const first = await put(a, s, 1);
    expect(first.statusCode).toBe(200);

    // same content with another key order, and as_of in another notation of the same instant
    const reordered = Object.fromEntries(Object.entries(s).reverse());
    reordered.open_review_items = [{ at: 'x', kind: 'gap' }];
    const again = await put(a, reordered, 1, '2026-11-30T19:00:05+09:00');
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    const third = await put(a, s, 1);
    expect(third.body).toBe(first.body);

    expect(await prisma.desktopSessionVersion.count()).toBe(1);
    expect(await prisma.desktopSession.count()).toBe(1);
  });

  test('two equal writes at the same moment store one row', async () => {
    const a = await makeDevice('A', MAC_A);

    // Several rounds: a single pair does not always overlap inside the database.
    const rounds = 10;
    for (let round = 0; round < rounds; round++) {
      const s = session({ title: `Round ${round}` });
      const [one, two] = await Promise.all([put(a, s, 1), put(a, s, 1)]);
      expect(one.statusCode, `round ${round}`).toBe(200);
      expect(two.statusCode, `round ${round}`).toBe(200);
      expect(two.json()).toEqual(one.json());
      expect(await prisma.desktopSessionVersion.count({ where: { sessionId: s.id } })).toBe(1);
    }

    expect(await prisma.desktopSessionVersion.count()).toBe(rounds);
    expect(await prisma.desktopSession.count()).toBe(rounds);
  });

  test('the same version with another payload is refused', async () => {
    const a = await makeDevice('A', MAC_A);
    const s = session();
    const first = await put(a, s, 1);
    expect(first.statusCode).toBe(200);

    for (const [label, body, asOf] of [
      ['title', { ...s, title: 'Another title' }, AS_OF],
      ['unknown field', { ...s, extra: true }, AS_OF],
      ['array order', { ...s, open_review_items: [1, 2] }, AS_OF],
      ['as_of', s, '2026-11-30T10:00:06.000Z'],
    ] as Array<[string, Record<string, any>, string]>) {
      const res = await put(a, body, 1, asOf);
      expect(res.statusCode, label).toBe(409);
      expect(res.json()).toEqual({ error: 'version_conflict', message: expect.any(String) });
    }

    const versions = await prisma.desktopSessionVersion.findMany();
    expect(versions).toHaveLength(1);
    expect(versions[0].payload).toEqual(s);
    // the stored result still answers
    expect((await put(a, s, 1)).json()).toEqual(first.json());
  });

  test('an older version is kept in history only', async () => {
    const a = await makeDevice('A', MAC_A);
    const b = await makeDevice('B', MAC_B);
    const s = session({ revision: 1 });

    const v1 = (await put(a, s, 1)).json();
    const v3 = (await put(a, { ...s, revision: 3, title: 'Third' }, 3)).json();
    const late = await put(a, { ...s, revision: 2, title: 'Second' }, 2, '2026-11-30T10:00:04.000Z');
    expect(late.statusCode).toBe(200);
    // the answer names the change of the newest version of the session
    expect(late.json()).toEqual({ session_id: s.id, version: 2, change: v3.change });

    const row = await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } });
    expect(row).toMatchObject({ version: 3, change: BigInt(v3.change), asOf: new Date(AS_OF) });
    expect((row.payload as any).title).toBe('Third');

    const history = await prisma.desktopSessionVersion.findMany({ where: { sessionId: s.id }, orderBy: { version: 'asc' } });
    expect(history.map((h) => [h.version, h.change === null ? null : Number(h.change)])).toEqual([
      [1, v1.change],
      [2, null],
      [3, v3.change],
    ]);
    expect((history[1].payload as any).title).toBe('Second');

    // a retry of the older version answers the same, another payload is refused
    expect((await put(a, { ...s, revision: 2, title: 'Second' }, 2, '2026-11-30T10:00:04.000Z')).json()).toEqual(late.json());
    expect((await put(a, { ...s, revision: 2, title: 'Other' }, 2, '2026-11-30T10:00:04.000Z')).statusCode).toBe(409);

    // the older version is not a change, and the feed shows the session once, at its newest state
    const feed = (await changes(b, 'after=0')).json();
    expect(feed.changes.map((c: any) => [c.version, c.change])).toEqual([[3, v3.change]]);
    expect(feed.changes[0].session.title).toBe('Third');
  });

  test('stores deletedAt from a deleted version and clears it on restore', async () => {
    const a = await makeDevice('A', MAC_A);
    const s = session();
    const deletedAt = '2026-11-30T11:30:00.000Z';
    expect((await put(a, s, 1)).statusCode).toBe(200);
    expect((await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } })).deletedAt).toBeNull();

    expect((await put(a, { ...s, revision: 2, deleted_at: deletedAt }, 2)).statusCode).toBe(200);
    const deleted = await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } });
    expect(deleted.deletedAt).toEqual(new Date(deletedAt));
    expect((deleted.payload as any).deleted_at).toBe(deletedAt);

    expect((await put(a, { ...s, revision: 3, deleted_at: null }, 3)).statusCode).toBe(200);
    expect((await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } })).deletedAt).toBeNull();

    // an older Mac omits the field: stored as not deleted
    expect((await put(a, { ...s, revision: 4, deleted_at: deletedAt }, 4)).statusCode).toBe(200);
    expect((await put(a, { ...s, revision: 5 }, 5)).statusCode).toBe(200);
    expect((await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } })).deletedAt).toBeNull();
  });

  test('keeps span in the stored payload and the changes feed', async () => {
    const a = await makeDevice('A', MAC_A);
    const b = await makeDevice('B', MAC_B);
    const span = { start: '2026-11-30T08:00:00.000Z', end: '2026-11-30T10:00:00.000Z' };
    const s = session({ span, deleted_at: '2026-11-30T11:30:00.000Z' });
    expect((await put(a, s, 1)).statusCode).toBe(200);

    expect(((await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } })).payload as any).span).toEqual(span);
    const feed = (await changes(b, 'after=0')).json();
    expect(feed.changes).toHaveLength(1);
    expect(feed.changes[0].session.span).toEqual(span);
    expect(feed.changes[0].session.deleted_at).toBe('2026-11-30T11:30:00.000Z');
  });

  test('changes skip own sessions and page by change number', async () => {
    const a = await makeDevice('A Mac', MAC_A);
    const b = await makeDevice('B Mac', MAC_B);
    const sessions = [session({ title: 'One' }), session({ title: 'Two', state: 'running', stopped_at: null }), session({ title: 'Three' })];
    const written: number[] = [];
    for (const s of sessions) written.push((await put(a, s, 1)).json().change);
    const own = (await put(b, session({ title: 'Mine' }), 1)).json();

    const first = await changes(b, 'after=0&limit=2');
    expect(first.statusCode).toBe(200);
    const page1 = first.json();
    expect(page1).toEqual({
      changes: [
        {
          session_id: sessions[0].id,
          device: { id: a.id, name: 'A Mac' },
          version: 1,
          change: written[0],
          as_of: AS_OF,
          received_at: expect.stringMatching(ISO_UTC),
          session: sessions[0],
        },
        {
          session_id: sessions[1].id,
          device: { id: a.id, name: 'A Mac' },
          version: 1,
          change: written[1],
          as_of: AS_OF,
          received_at: expect.stringMatching(ISO_UTC),
          session: sessions[1],
        },
      ],
      next: written[1],
      devices: [{ id: a.id, name: 'A Mac', last_seen_at: expect.stringMatching(ISO_UTC) }],
      server_time: expect.stringMatching(ISO_UTC),
    });

    const page2 = (await changes(b, `after=${page1.next}&limit=2`)).json();
    expect(page2.changes.map((c: any) => c.session_id)).toEqual([sessions[2].id]);
    expect(page2.next).toBe(written[2]);

    const page3 = (await changes(b, `after=${page2.next}&limit=2`)).json();
    expect(page3).toEqual({ changes: [], next: written[2], devices: page1.devices, server_time: expect.stringMatching(ISO_UTC) });

    // after missing means 0, limit defaults to 200, a limit above 500 is clamped
    expect((await changes(b, '')).json().changes).toHaveLength(3);
    expect((await changes(b, 'limit=100000')).json().changes).toHaveLength(3);

    // A sees only B's session
    const forA = (await changes(a, 'after=0')).json();
    expect(forA.changes.map((c: any) => [c.session_id, c.change])).toEqual([[own.session_id, own.change]]);

    for (const query of ['after=-1', 'after=1.5', 'after=abc', 'limit=-1', 'limit=2.5', 'limit=x', 'limit=0', 'after=']) {
      const bad = await changes(b, query);
      expect(bad.statusCode, query).toBe(400);
      expect(bad.json()).toEqual({ error: 'validation', message: expect.any(String) });
    }
  });

  test('no change is skipped when two devices write concurrently', async () => {
    const a = await makeDevice('A', MAC_A);
    const b = await makeDevice('B', MAC_B);
    const c = await makeDevice('C', MAC_C);
    // a catalog project: its lookup is part of every write
    const client = (await owner('POST', '/api/clients', { name: 'Example' })).json();
    const created = (await owner('POST', '/api/projects', { key: 'WORK', name: 'Work', client_id: client.id })).json();
    const project = { id: created.id, key: 'WORK', name: 'Work' };

    let finished = false;

    /** C pages with limit 3 while the writes run, until a page after the last write is empty. */
    async function pageUntilEmpty(): Promise<Array<[string, number]>> {
      const seen: Array<[string, number]> = [];
      let after = 0;
      for (let round = 0; ; round++) {
        expect(round).toBeLessThan(5000);
        const writesDone = finished;
        const res = await changes(c, `after=${after}&limit=3`);
        expect(res.statusCode).toBe(200);
        const page = res.json();
        expect(page.changes.length).toBeLessThanOrEqual(3);
        for (const change of page.changes) seen.push([change.session_id, change.change]);
        after = page.next;
        if (writesDone && page.changes.length === 0) return seen;
      }
    }

    // Several readers at once: each one is a chance to read between two commits.
    const readers = Array.from({ length: 4 }, () => pageUntilEmpty());

    // 20 new sessions each by A and B, in waves of two per device. From the second wave on,
    // each device also sends version 2 of its sessions of the wave before, so sessions move
    // to a newer change while C reads. With everything at once the readers (limit 3) lag
    // behind and only read settled ranges.
    const WAVE = 2;
    const results: Array<Awaited<ReturnType<typeof put>>> = [];
    let previous: Array<[TestDevice, Record<string, any>]> = [];
    try {
      for (let start = 0; start < 20; start += WAVE) {
        const wave: Array<ReturnType<typeof put>> = [];
        const fresh: Array<[TestDevice, Record<string, any>]> = [];
        for (let i = start; i < Math.min(start + WAVE, 20); i++) {
          fresh.push([a, session({ title: `A ${i}`, project })], [b, session({ title: `B ${i}`, project })]);
        }
        for (const [device, s] of fresh) wave.push(put(device, s, 1));
        for (const [device, s] of previous) wave.push(put(device, { ...s, revision: 2, title: `${s.title} again` }, 2));
        results.push(...(await Promise.all(wave)));
        previous = fresh;
      }
    } finally {
      finished = true;
    }

    for (const res of results) expect(res.statusCode).toBe(200);
    expect(results).toHaveLength(40 + 36);
    const newest = new Map(
      (await prisma.desktopSession.findMany({ select: { id: true, change: true } })).map((s) => [s.id, Number(s.change)])
    );
    expect(newest.size).toBe(40);
    for (const seen of await Promise.all(readers)) {
      // in change order, no change twice
      const numbers = seen.map(([, change]) => change);
      expect(numbers).toEqual([...numbers].sort((x, y) => x - y));
      expect(new Set(numbers).size).toBe(numbers.length);
      // every session seen, the last time at its newest change: nothing skipped
      const last = new Map<string, number>();
      for (const [id, change] of seen) last.set(id, change);
      expect(last).toEqual(newest);
    }
  });

  test('changes lists the other devices with their last sync', async () => {
    const a = await makeDevice('Alpha', MAC_A);
    const b = await makeDevice('Bravo', MAC_B);
    // a device that never made a desktop request
    const charlie = (await owner('POST', '/api/devices', { name: 'Charlie' })).json().device;
    const seen = new Date('2026-11-30T08:15:00.000Z');
    await prisma.device.update({ where: { id: b.id }, data: { lastSeenAt: seen } });

    const forA = await changes(a, 'after=0');
    expect(forA.statusCode).toBe(200);
    expect(forA.json().devices).toEqual([
      { id: b.id, name: 'Bravo', last_seen_at: seen.toISOString() },
      { id: charlie.id, name: 'Charlie', last_seen_at: null },
    ]);

    // the caller is never listed, an empty page lists the devices too
    const forB = (await changes(b, 'after=0')).json();
    expect(forB.changes).toEqual([]);
    const aSeen = (await prisma.device.findUniqueOrThrow({ where: { id: a.id } })).lastSeenAt;
    expect(forB.devices).toEqual([
      { id: a.id, name: 'Alpha', last_seen_at: aSeen!.toISOString() },
      { id: charlie.id, name: 'Charlie', last_seen_at: null },
    ]);
  });

  test('the desktop catalog archives the projects of an archived client', async () => {
    const a = await makeDevice('A', MAC_A);
    const client = (await owner('POST', '/api/clients', { name: 'Example' })).json();
    const other = (await owner('POST', '/api/clients', { name: 'Other' })).json();
    const project = (await owner('POST', '/api/projects', { key: 'WORK', name: 'Work', client_id: client.id })).json();
    const kept = (await owner('POST', '/api/projects', { key: 'KEEP', name: 'Keep', client_id: other.id })).json();
    const before = (await call(a, 'GET', '/api/desktop/catalog')).json();

    expect((await owner('PATCH', `/api/clients/${client.id}`, { archived: true })).statusCode).toBe(200);
    const archived = await call(a, 'GET', `/api/desktop/catalog?since=${before.version}`);
    expect(archived.statusCode).toBe(200);
    const body = archived.json();
    expect(body.version).toBe(before.version + 1);
    expect(body.clients.find((c: any) => c.id === client.id).archived).toBe(true);
    expect(body.projects).toEqual([
      { id: kept.id, key: 'KEEP', name: 'Keep', client_id: other.id, archived: false, booked_in: 'VTT' },
      { id: project.id, key: 'WORK', name: 'Work', client_id: client.id, archived: true, booked_in: 'VTT' },
    ]);

    // the web catalog keeps the records' own flags
    const web = (await owner('GET', '/api/catalog')).json();
    expect(web.projects.find((p: any) => p.id === project.id).archived).toBe(false);
    expect(web.clients.find((c: any) => c.id === client.id).archived).toBe(true);

    // restoring the client bumps the version and brings the project back
    expect((await owner('PATCH', `/api/clients/${client.id}`, { archived: false })).statusCode).toBe(200);
    const restored = await call(a, 'GET', `/api/desktop/catalog?since=${body.version}`);
    expect(restored.statusCode).toBe(200);
    expect(restored.json().projects.find((p: any) => p.id === project.id).archived).toBe(false);
  });

  test('desktop measurements never reach existing totals', async () => {
    const a = await makeDevice('A', MAC_A);
    const client = (await owner('POST', '/api/clients', { name: 'Example' })).json();
    const project = (await owner('POST', '/api/projects', { key: 'WORK', name: 'Work', client_id: client.id })).json();

    const now = new Date();
    await prisma.timeEntry.createMany({
      data: [
        { source: 'MANUAL', externalId: 'm1', date: now, duration: 1.5, project: 'WORK' },
        { source: 'TEMPO', externalId: 't1', date: now, duration: 2, project: 'WORK-1' },
      ],
    });
    await prisma.projectEstimate.create({
      data: { clientName: 'Example', name: 'Work', estimatedHours: 10, projects: { create: [{ projectName: 'WORK' }, { projectName: 'Work' }] } },
    });

    const routes = ['/api/stats', '/api/entries/summary/today', '/api/entries/summary/week', '/api/projects/unique', '/api/estimates'];
    const snapshot = async () => {
      const bodies: Record<string, unknown> = {};
      for (const url of routes) {
        const res = await owner('GET', url);
        expect(res.statusCode, url).toBe(200);
        bodies[url] = res.json();
      }
      return bodies;
    };
    const before = await snapshot();

    const started = new Date(now.getTime() - 2 * 3_600_000);
    const s = session({
      title: 'WORK',
      project: { id: project.id, key: 'WORK', name: 'Work' },
      started_at: started.toISOString(),
      stopped_at: now.toISOString(),
      measured_ms: 7_200_000,
      total_ms: 7_200_000,
    });
    const res = await put(a, s, 1, now.toISOString());
    expect(res.statusCode).toBe(200);
    expect((await prisma.desktopSession.findUniqueOrThrow({ where: { id: s.id } })).projectId).toBe(project.id);

    expect(await snapshot()).toEqual(before);
    expect(await prisma.timeEntry.count()).toBe(2);
  });

  test('a payload nested deeper than 64 levels is refused', async () => {
    const a = await makeDevice('A', MAC_A);
    // The body is level 1 and the session level 2, so `levels` more makes the body that deep.
    const nested = (levels: number, wrap: (inner: unknown) => unknown): unknown => {
      let value: unknown = 1;
      for (let i = 0; i < levels; i++) value = wrap(value);
      return value;
    };
    const asObject = (inner: unknown) => ({ a: inner });
    const asArray = (inner: unknown) => [inner];

    const expectRefused = (res: Awaited<ReturnType<typeof put>>, label: string) => {
      expect(res.statusCode, label).toBe(400);
      expect(res.json(), label).toEqual({ error: 'validation', message: expect.any(String) });
    };
    for (const [label, extra] of [
      ['objects, depth 65', nested(63, asObject)],
      ['arrays, depth 65', nested(63, asArray)],
    ] as Array<[string, unknown]>) {
      expectRefused(await put(a, session({ extra }), 1), label);
    }

    // Far deeper than any stack: written as text, JSON.stringify would overflow in the test itself.
    const s = session();
    const levels = 100_000;
    const deep = JSON.stringify({ as_of: AS_OF, session: { ...s, extra: 0 } }).replace(
      '"extra":0',
      `"extra":${'{"a":'.repeat(levels)}1${'}'.repeat(levels)}`
    );
    expectRefused(
      await call(a, 'PUT', `/api/desktop/sessions/${s.id}/versions/1`, deep, { 'content-type': 'application/json' }),
      'objects, depth 100002'
    );
    expect(await prisma.desktopSession.count()).toBe(0);

    expect((await put(a, session({ extra: nested(62, asObject) }), 1)).statusCode).toBe(200);
  });

  test('validation refuses a mismatched id and missing fields', async () => {
    const a = await makeDevice('A', MAC_A);
    const s = session();
    const url = `/api/desktop/sessions/${s.id}/versions/1`;
    const expectValidation = (res: Awaited<ReturnType<typeof put>>, label: string) => {
      expect(res.statusCode, label).toBe(400);
      expect(res.json(), label).toEqual({ error: 'validation', message: expect.any(String) });
      expect(res.body, label).not.toContain('SECRET-MARKER');
    };

    // the path id must equal session.id
    expectValidation(await call(a, 'PUT', `/api/desktop/sessions/other-id/versions/1`, { as_of: AS_OF, session: s }), 'mismatched id');

    const without = (field: string) => {
      const copy = { ...s };
      delete copy[field];
      return copy;
    };
    const invalidSessions: Array<[string, Record<string, any>]> = [
      ['no title', without('title')],
      ['no state', without('state')],
      ['no actor', without('actor')],
      ['no actor_kind', without('actor_kind')],
      ['no started_at', without('started_at')],
      ['no total_ms', without('total_ms')],
      ['no id', without('id')],
      ['title not a string', { ...s, title: 5 }],
      ['unknown state', { ...s, state: 'SECRET-MARKER' }],
      ['unknown actor_kind', { ...s, actor_kind: 'robot' }],
      ['bad started_at', { ...s, started_at: '30.11.2026 09:00' }],
      ['impossible started_at', { ...s, started_at: '2026-02-30T09:00:00Z' }],
      ['bad stopped_at', { ...s, stopped_at: 'yesterday' }],
      ['bad deleted_at', { ...s, deleted_at: 'yesterday' }],
      ['deleted_at without zone', { ...s, deleted_at: '2026-11-30T09:00:00' }],
      ['impossible deleted_at', { ...s, deleted_at: '2026-02-30T09:00:00Z' }],
      ['deleted_at not a string', { ...s, deleted_at: 5 }],
      ['negative total_ms', { ...s, total_ms: -1 }],
      ['fractional total_ms', { ...s, total_ms: 1.5 }],
      ['project not an object', { ...s, project: 'WORK' }],
      ['project id not a string', { ...s, project: { id: 5, key: 'X', name: 'Y' } }],
      ['zero character', { ...s, note: 'a\u0000b' }],
    ];
    for (const [label, body] of invalidSessions) {
      expectValidation(await call(a, 'PUT', url, { as_of: AS_OF, session: body }), label);
    }

    for (const [label, body] of [
      ['no as_of', { session: s }],
      ['bad as_of', { as_of: 'SECRET-MARKER', session: s }],
      ['as_of without zone', { as_of: '2026-11-30T10:00:00', session: s }],
      ['no session', { as_of: AS_OF }],
      ['session not an object', { as_of: AS_OF, session: [s] }],
      ['body an array', [{ as_of: AS_OF, session: s }]],
    ] as Array<[string, object]>) {
      expectValidation(await call(a, 'PUT', url, body), label);
    }

    for (const version of ['0', '-1', 'abc', '1.5', '01x', '99999999999']) {
      expectValidation(
        await call(a, 'PUT', `/api/desktop/sessions/${s.id}/versions/${version}`, { as_of: AS_OF, session: s }),
        `version ${version}`
      );
    }

    // Fastify's own errors answer in the contract shape and never echo the body
    expectValidation(
      await call(a, 'PUT', url, '{"as_of": "SECRET-MARKER', { 'content-type': 'application/json' }),
      'malformed JSON'
    );
    expectValidation(await call(a, 'PUT', url, '', { 'content-type': 'application/json' }), 'empty body');
    expectValidation(await call(a, 'PUT', url, 'SECRET-MARKER', { 'content-type': 'text/plain' }), 'wrong content type');
    expectValidation(
      await call(a, 'PUT', url, { as_of: AS_OF, session: { ...s, note: 'x'.repeat(1_100_000) } }),
      'body above 1 MB'
    );

    expect(await prisma.desktopSession.count()).toBe(0);
    expect(await prisma.desktopSessionVersion.count()).toBe(0);

    // the valid body is accepted, unknown top-level fields and a long note below the limit too
    const ok = await call(a, 'PUT', url, { as_of: AS_OF, client_hint: 1, session: { ...s, note: 'x'.repeat(900_000) } });
    expect(ok.statusCode).toBe(200);
    // a stopped_at of null and a project with id null are valid
    const open = session({ state: 'running', stopped_at: null, project: { id: null, key: 'LOCAL', name: 'Local' } });
    expect((await put(a, open, 1)).statusCode).toBe(200);
    const unauthenticated = await app.inject({ method: 'PUT', url, payload: { as_of: AS_OF, session: s } });
    expect(unauthenticated.statusCode).toBe(401);
  });
});
