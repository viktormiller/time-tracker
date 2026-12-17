import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../app';
import { testPrisma, resetDatabase, loginToken } from './helpers/db';

describe('Import mapping', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let token: string;

  const call = (method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });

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

  async function makeProject(key = 'WORK') {
    const client = await prisma.client.create({ data: { name: `Client ${key}` } });
    return prisma.project.create({ data: { key, name: `Project ${key}`, clientId: client.id } });
  }

  let seq = 0;
  async function entry(source: string, project: string | null, duration: number, date = '2026-11-10T09:00:00Z') {
    return prisma.timeEntry.create({
      data: { source, externalId: `e${++seq}`, date: new Date(date), duration, project },
    });
  }

  test('dashboard resolves only explicit mappings and never rewrites ledger rows', async () => {
    const work = await makeProject();
    const other = await makeProject('OTHER');
    const tempo = await entry('TEMPO', 'WORK-42 - Original', 1);
    const toggl = await entry('TOGGL', ' Website ', 2);
    const clockify = await entry('CLOCKIFY', 'Website', 3);
    const unknown = await entry('TOGGL', 'Client WORK', 4);
    const manual = await entry('MANUAL', 'Website', 5);
    const empty = await entry('TOGGL', null, 6);
    const before = await prisma.timeEntry.findMany({ orderBy: { id: 'asc' } });
    const plain = (await call('GET', '/api/stats')).json();
    for (const [source, match_value, project_id] of [
      ['TEMPO', 'WORK', work.id], ['TOGGL', 'Website', work.id], ['CLOCKIFY', 'Website', other.id],
    ]) {
      expect((await call('PUT', '/api/import-mapping/rules', { source, match_value, project_id })).statusCode).toBe(200);
    }
    const dashboard = async () => {
      const response = await call('GET', '/api/stats?desktop=actors');
      expect(response.statusCode).toBe(200);
      return new Map(response.json().map((row: { id: string }) => [row.id, row]));
    };
    const data = await dashboard();
    const linked = { client: 'Client WORK', projectKey: 'WORK', catalogProject: 'Project WORK' };
    expect(data.get(tempo.id)).toMatchObject({ ...linked, project: tempo.project });
    expect(data.get(toggl.id)).toMatchObject({ ...linked, project: toggl.project });
    expect(data.get(clockify.id)).toMatchObject({ client: 'Client OTHER', projectKey: 'OTHER' });
    for (const row of [unknown, manual, empty]) {
      expect(data.get(row.id)).not.toHaveProperty('client');
      expect(data.get(row.id)).toMatchObject({ project: row.project });
    }
    await call('PUT', '/api/import-mapping/rules', { source: 'TOGGL', match_value: 'Website', project_id: other.id });
    expect((await dashboard()).get(toggl.id)).toMatchObject({ client: 'Client OTHER', project: toggl.project });
    expect((await call('GET', '/api/stats')).json()).toEqual(plain);
    expect(await prisma.timeEntry.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  });

  test('client-only rules are reversible, source-specific and never fabricate project hours', async () => {
    const project = await makeProject('SHOP');
    const client = await prisma.client.create({ data: { name: 'Client without projects' } });
    const old = await entry('TOGGL', 'Shop work', 1.5);
    const other = await entry('CLOCKIFY', 'Shop work', 2);
    const source = { source: 'TOGGL', match_value: 'Shop work' };
    const rule = { ...source, client_id: client.id };
    const url = '/api/import-mapping/rules';
    const response = await call('PUT', url, rule);
    expect(response.statusCode).toBe(200);
    const { id } = response.json();
    expect((await call('GET', url)).json()).toEqual([{ ...rule, id, project_id: null }]);
    expect((await call('GET', '/api/import-mapping/unmapped')).json()).toMatchObject([{ source: 'CLOCKIFY' }]);
    const hoursUrl = '/api/import-mapping/hours?from=2026-11-01&to=2026-11-30';
    expect((await call('GET', hoursUrl)).json()).toEqual([]);
    const future = await entry('TOGGL', 'Shop work', 1);
    const read = async () => (await call('GET', '/api/stats?desktop=actors')).json() as Array<{
      id: string; client?: string; catalogProject?: string | null;
    }>;
    const dashboard = await read();
    expect(dashboard.filter(r => r.client === client.name).map(r => r.id).sort()).toEqual([old.id, future.id].sort());
    expect(dashboard.find(r => r.id === old.id)).toMatchObject({ project: old.project, catalogProject: null });
    expect(dashboard.find(r => r.id === other.id)).not.toHaveProperty('client');
    const toProject = await call('PUT', url, { ...source, project_id: project.id });
    expect(toProject.json()).toEqual({ id, ...source, project_id: project.id });
    expect((await call('GET', hoursUrl)).json()).toEqual([
      { project_id: project.id, hours: 2.5, by_source: { TOGGL: 2.5 } },
    ]);
    expect((await read()).find(r => r.id === old.id)).toMatchObject({ client: 'Client SHOP', catalogProject: project.name });
    expect((await call('PUT', url, rule)).json()).toEqual({ ...rule, id, project_id: null });
    expect(await prisma.importMapping.count()).toBe(1);
    expect((await call('DELETE', url + '/' + id)).statusCode).toBe(200);
    expect((await read()).every(r => !r.client)).toBe(true);
    expect(await prisma.timeEntry.findMany()).toEqual(expect.arrayContaining([old, other, future]));
  });

  test('both API and database require a single valid target', async () => {
    const project = await makeProject();
    const input = { source: 'TEMPO', match_value: 'WORK' };
    const url = '/api/import-mapping/rules';
    for (const invalid of [{}, { client_id: '  ' }, { project_id: project.id, client_id: project.clientId }]) {
      expect((await call('PUT', url, { ...input, ...invalid })).statusCode).toBe(400);
    }
    expect((await call('PUT', url, { ...input, client_id: 'unknown' })).statusCode).toBe(404);
    for (const invalid of [{}, { projectId: project.id, clientId: project.clientId }]) {
      await expect(prisma.importMapping.create({ data: { source: 'TEMPO', matchValue: 'WORK', ...invalid } }))
        .rejects.toThrow(/ImportMapping_one_target/);
    }
    expect(await prisma.importMapping.count()).toBe(0);
  });

  test('unmapped lists each Tempo key once with its totals', async () => {
    await entry('TEMPO', 'WORK-1 - Webshop', 1.5);
    await entry('TEMPO', 'WORK-2', 2);
    await entry('TEMPO', 'Issue #5', 1);
    await entry('TOGGL', 'No Project', 1);
    await entry('MANUAL', 'X', 1);

    const res = await call('GET', '/api/import-mapping/unmapped');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([{ source: 'TEMPO', match_value: 'WORK', entries: 2, hours: 3.5 }]);
  });

  test('a rule removes the value from unmapped', async () => {
    const project = await makeProject();
    await entry('TEMPO', 'WORK-1', 1);
    await entry('TOGGL', 'Website', 2);

    const put = await call('PUT', '/api/import-mapping/rules', {
      source: 'TEMPO',
      match_value: 'WORK',
      project_id: project.id,
    });
    expect(put.statusCode).toBe(200);

    const unmapped = (await call('GET', '/api/import-mapping/unmapped')).json();
    expect(unmapped).toEqual([{ source: 'TOGGL', match_value: 'Website', entries: 1, hours: 2 }]);

    const rules = (await call('GET', '/api/import-mapping/rules')).json();
    expect(rules).toEqual([
      { id: put.json().id, source: 'TEMPO', match_value: 'WORK', project_id: project.id },
    ]);

    const del = await call('DELETE', `/api/import-mapping/rules/${put.json().id}`);
    expect(del.statusCode).toBe(200);
    expect((await call('GET', '/api/import-mapping/unmapped')).json()).toHaveLength(2);
    const again = await call('DELETE', `/api/import-mapping/rules/${put.json().id}`);
    expect(again.statusCode).toBe(404);
    expect(again.json().error).toBe('not_found');
  });

  test('hours per project follow the rules in the range', async () => {
    const work = await makeProject('WORK');
    const other = await makeProject('OTHR');
    await entry('TEMPO', 'WORK-1 - Webshop', 1.5, '2026-11-10T09:00:00Z');
    await entry('TOGGL', 'Website', 2, '2026-11-11T09:00:00Z');
    await entry('TOGGL', 'Website', 4, '2026-11-12T23:30:00Z'); // last day, inclusive
    await entry('TOGGL', 'Website', 8, '2026-11-13T00:00:00Z'); // outside
    await entry('TEMPO', 'WORK-9', 16, '2026-10-31T23:59:00Z'); // outside
    await entry('CLOCKIFY', 'Relaunch', 1, '2026-11-10T09:00:00Z');
    await entry('TEMPO', 'NONE-1', 1, '2026-11-10T09:00:00Z'); // no rule

    const rule = (source: string, match_value: string, project_id: string) =>
      call('PUT', '/api/import-mapping/rules', { source, match_value, project_id });
    await rule('TEMPO', 'WORK', work.id);
    await rule('TOGGL', 'Website', work.id);
    await rule('CLOCKIFY', 'Relaunch', other.id);

    const res = await call('GET', '/api/import-mapping/hours?from=2026-11-01&to=2026-11-12');
    expect(res.statusCode).toBe(200);
    const rows = res.json() as Array<{ project_id: string; hours: number; by_source: Record<string, number> }>;
    const byProject = Object.fromEntries(rows.map((r) => [r.project_id, r]));
    expect(rows).toHaveLength(2);
    expect(byProject[work.id].hours).toBe(7.5);
    expect(byProject[work.id].by_source).toEqual({ TEMPO: 1.5, TOGGL: 6 });
    expect(byProject[other.id]).toEqual({ project_id: other.id, hours: 1, by_source: { CLOCKIFY: 1 } });

    for (const q of ['', '?from=2026-11-01', '?from=nope&to=2026-11-12', '?from=2026-11-31&to=2026-12-01']) {
      const bad = await call('GET', `/api/import-mapping/hours${q}`);
      expect(bad.statusCode, q).toBe(400);
      expect(bad.json().error).toBe('validation');
    }
  });

  test('putting a rule twice replaces it', async () => {
    const a = await makeProject('AAAA');
    const b = await makeProject('BBBB');
    const body = { source: 'TOGGL', match_value: 'Website' };
    const first = await call('PUT', '/api/import-mapping/rules', { ...body, project_id: a.id });
    const second = await call('PUT', '/api/import-mapping/rules', { ...body, project_id: b.id });
    expect(second.json().id).toBe(first.json().id);
    const rules = (await call('GET', '/api/import-mapping/rules')).json();
    expect(rules).toEqual([{ id: first.json().id, ...body, project_id: b.id }]);
  });

  test('rule input is validated', async () => {
    const project = await makeProject();
    const put = (payload: object) => call('PUT', '/api/import-mapping/rules', payload);
    const ok = { source: 'TOGGL', match_value: 'Website', project_id: project.id };

    for (const bad of [
      { ...ok, source: 'MANUAL' },
      { ...ok, match_value: '  ' },
      { ...ok, project_id: undefined },
    ]) {
      const res = await put(bad);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('validation');
    }
    const missing = await put({ ...ok, project_id: '00000000-0000-4000-8000-000000000000' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe('not_found');
  });

  test('a rule value no entry can produce is refused', async () => {
    const project = await makeProject();
    const put = (source: string, match_value: string) =>
      call('PUT', '/api/import-mapping/rules', { source, match_value, project_id: project.id });

    for (const [source, value] of [
      ['TEMPO', 'work'],
      ['TEMPO', 'WORK-1'],
      ['TEMPO', 'WORK 1'],
      ['TEMPO', '1WORK'],
      ['TEMPO', 'WE-KA'],
      ['TOGGL', 'No Project'],
      ['CLOCKIFY', 'No Project'],
      ['CLOCKIFY', ' No Project '],
    ]) {
      const res = await put(source, value);
      expect(res.statusCode, `${source} ${value}`).toBe(400);
      expect(res.json().error).toBe('validation');
    }
    expect(await prisma.importMapping.count()).toBe(0);

    for (const [source, value] of [
      ['TEMPO', 'WORK'],
      ['TEMPO', 'AB_1'],
      ['TOGGL', 'no project'],
      ['TOGGL', 'Website - Relaunch'],
      ['CLOCKIFY', 'WORK-1'],
    ]) {
      expect((await put(source, value)).statusCode, `${source} ${value}`).toBe(200);
    }
  });

  test('imported rows are unchanged by rules', async () => {
    const project = await makeProject();
    await entry('TEMPO', 'WORK-1 - Webshop', 1.5);
    await entry('TOGGL', 'Website', 2);
    const before = await prisma.timeEntry.findMany({ orderBy: { externalId: 'asc' } });

    await call('PUT', '/api/import-mapping/rules', { source: 'TEMPO', match_value: 'WORK', project_id: project.id });
    await call('PUT', '/api/import-mapping/rules', { source: 'TOGGL', match_value: 'Website', project_id: project.id });
    await call('GET', '/api/import-mapping/hours?from=2026-11-01&to=2026-11-30');
    await call('GET', '/api/import-mapping/unmapped');

    const after = await prisma.timeEntry.findMany({ orderBy: { externalId: 'asc' } });
    expect(after).toEqual(before);
  });
});
