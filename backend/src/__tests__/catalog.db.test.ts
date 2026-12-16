import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../app';
import { testPrisma, resetDatabase, loginToken } from './helpers/db';

describe('Catalog', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let token: string;

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });

  const catalog = async () => (await call('GET', '/api/catalog')).json();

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

  async function makeClient(name = 'Sampleco') {
    const res = await call('POST', '/api/clients', { name });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; name: string };
  }

  test('a project needs a client and a valid key', async () => {
    const client = await makeClient();

    const ok = await call('POST', '/api/projects', { key: 'work', name: 'Webshop', client_id: client.id });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().key).toBe('WORK');

    const existing = await call('POST', '/api/projects', { key: 'academia-euregio', name: 'Long key', client_id: client.id });
    expect(existing.statusCode).toBe(201);
    expect(existing.json().key).toBe('ACADEMIA-EUREGIO');

    for (const key of ['W', '1AB', 'AB CD', 'X'.repeat(33)]) {
      const res = await call('POST', '/api/projects', { key, name: 'X', client_id: client.id });
      expect(res.statusCode, key).toBe(400);
      expect(res.json().error).toBe('validation');
    }

    const noClient = await call('POST', '/api/projects', { key: 'NOCL', name: 'X' });
    expect(noClient.statusCode).toBe(400);
    expect(noClient.json().error).toBe('validation');

    const unknownClient = await call('POST', '/api/projects', {
      key: 'UNKN',
      name: 'X',
      client_id: '00000000-0000-4000-8000-000000000000',
    });
    expect(unknownClient.statusCode).toBe(404);
    expect(unknownClient.json().error).toBe('not_found');
  });

  test('keys and client names are unique', async () => {
    const client = await makeClient('sampleco');
    const first = await call('POST', '/api/projects', { key: 'WORK', name: 'A', client_id: client.id });
    expect(first.statusCode).toBe(201);

    const second = await call('POST', '/api/projects', { key: 'work', name: 'B', client_id: client.id });
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe('duplicate');

    const sameName = await call('POST', '/api/clients', { name: 'sampleco' });
    expect(sameName.statusCode).toBe(409);
    expect(sameName.json().error).toBe('duplicate');

    // a failed write leaves the version alone
    expect((await catalog()).version).toBe(2);
  });

  test('every catalog change bumps the version once', async () => {
    expect((await catalog()).version).toBe(0);

    const client = await makeClient();
    expect((await catalog()).version).toBe(1);

    const project = (
      await call('POST', '/api/projects', { key: 'WORK', name: 'Webshop', client_id: client.id })
    ).json();
    expect((await catalog()).version).toBe(2);

    const renamed = await call('PATCH', `/api/projects/${project.id}`, { name: 'Shop' });
    expect(renamed.statusCode).toBe(200);
    expect((await catalog()).version).toBe(3);

    const archived = await call('PATCH', `/api/projects/${project.id}`, { archived: true });
    expect(archived.statusCode).toBe(200);
    expect((await catalog()).version).toBe(4);

    // nothing changes: no bump
    await call('PATCH', `/api/projects/${project.id}`, { name: 'Shop', archived: true });
    expect((await catalog()).version).toBe(4);
  });

  test('archived records stay in the catalog', async () => {
    const client = await makeClient();
    const project = (
      await call('POST', '/api/projects', { key: 'WORK', name: 'Webshop', client_id: client.id })
    ).json();
    await call('PATCH', `/api/projects/${project.id}`, { archived: true });
    await call('PATCH', `/api/clients/${client.id}`, { archived: true });

    const body = await catalog();
    expect(body.clients).toEqual([{ id: client.id, name: 'Sampleco', archived: true, booked_in: 'VTT' }]);
    expect(body.projects).toEqual([
      { id: project.id, key: 'WORK', name: 'Webshop', client_id: client.id, archived: true, booked_in: 'VTT' },
    ]);

    await call('PATCH', `/api/projects/${project.id}`, { archived: false });
    expect((await catalog()).projects[0].archived).toBe(false);
  });

  test('patch answers 404 for unknown records and 400 for bad input', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await call('PATCH', `/api/clients/${missing}`, { name: 'X' })).statusCode).toBe(404);
    expect((await call('PATCH', `/api/projects/${missing}`, { name: 'X' })).statusCode).toBe(404);
    expect((await call('PATCH', '/api/clients/not-a-uuid', { name: 'X' })).statusCode).toBe(404);
    const client = await makeClient();
    expect((await call('PATCH', `/api/clients/${client.id}`, { name: '  ' })).statusCode).toBe(400);
    expect((await call('POST', '/api/clients', { name: '' })).json().error).toBe('validation');
  });

  test('patching a key to an existing key is refused without a version bump', async () => {
    const client = await makeClient();
    const work = (await call('POST', '/api/projects', { key: 'WORK', name: 'Webshop', client_id: client.id })).json();
    const other = (await call('POST', '/api/projects', { key: 'OTHR', name: 'Other', client_id: client.id })).json();
    const version = (await catalog()).version;

    for (const key of ['WORK', 'work', ' work ']) {
      const res = await call('PATCH', `/api/projects/${other.id}`, { key, name: 'Renamed' });
      expect(res.statusCode, key).toBe(409);
      expect(res.json()).toEqual({ error: 'duplicate', message: expect.any(String) });
    }

    const body = await catalog();
    expect(body.version).toBe(version);
    expect(body.projects.map((p: any) => [p.id, p.key, p.name])).toEqual([
      [other.id, 'OTHR', 'Other'],
      [work.id, 'WORK', 'Webshop'],
    ]);
  });

  test('a key with a trailing space is stored trimmed', async () => {
    const client = await makeClient();
    const created = await call('POST', '/api/projects', { key: 'work ', name: 'Webshop', client_id: client.id });
    expect(created.statusCode).toBe(201);
    expect(created.json().key).toBe('WORK');

    const patched = await call('PATCH', `/api/projects/${created.json().id}`, { key: 'shop ' });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().key).toBe('SHOP');
    expect((await prisma.project.findUniqueOrThrow({ where: { id: created.json().id } })).key).toBe('SHOP');
  });

  test('names have at most 100 characters', async () => {
    const long = 'x'.repeat(101);
    const max = 'y'.repeat(100);
    const client = await makeClient();
    const project = (await call('POST', '/api/projects', { key: 'WORK', name: 'Webshop', client_id: client.id })).json();
    const version = (await catalog()).version;

    for (const [method, url, payload] of [
      ['POST', '/api/clients', { name: long }],
      ['PATCH', `/api/clients/${client.id}`, { name: long }],
      ['POST', '/api/projects', { key: 'LONG', name: long, client_id: client.id }],
      ['PATCH', `/api/projects/${project.id}`, { name: long }],
    ] as Array<['POST' | 'PATCH', string, object]>) {
      const res = await call(method, url, payload);
      expect(res.statusCode, `${method} ${url}`).toBe(400);
      expect(res.json().error).toBe('validation');
    }
    expect((await catalog()).version).toBe(version);

    expect((await call('PATCH', `/api/clients/${client.id}`, { name: max })).statusCode).toBe(200);
    expect((await call('PATCH', `/api/projects/${project.id}`, { name: max })).statusCode).toBe(200);
    // surrounding spaces do not count
    expect((await call('POST', '/api/clients', { name: ` ${'z'.repeat(100)} ` })).statusCode).toBe(201);
  });

  test('a new client is booked in VTT', async () => {
    const created = await call('POST', '/api/clients', { name: 'Sampleco' });
    expect(created.statusCode).toBe(201);
    expect(created.json().booked_in).toBe('VTT');
    expect(created.json()).not.toHaveProperty('bookedIn');
    expect((await catalog()).clients[0].booked_in).toBe('VTT');
  });

  test('booked_in can be set to Tempo and back', async () => {
    const client = await makeClient();
    const version = (await catalog()).version;

    const tempo = await call('PATCH', `/api/clients/${client.id}`, { booked_in: 'TEMPO' });
    expect(tempo.statusCode).toBe(200);
    expect(tempo.json().booked_in).toBe('TEMPO');
    expect(tempo.json()).not.toHaveProperty('bookedIn');
    expect((await catalog()).version).toBe(version + 1);
    expect((await catalog()).clients[0].booked_in).toBe('TEMPO');

    const again = await call('PATCH', `/api/clients/${client.id}`, { booked_in: 'TEMPO' });
    expect(again.statusCode).toBe(200);
    expect((await catalog()).version).toBe(version + 1);

    const back = await call('PATCH', `/api/clients/${client.id}`, { booked_in: 'VTT' });
    expect(back.json().booked_in).toBe('VTT');
    expect((await catalog()).version).toBe(version + 2);
  });

  test('booked_in accepts only VTT and TEMPO', async () => {
    const client = await makeClient();
    const version = (await catalog()).version;
    for (const booked_in of ['tempo', 'JIRA', null]) {
      const res = await call('PATCH', `/api/clients/${client.id}`, { booked_in });
      expect(res.statusCode, String(booked_in)).toBe(400);
      expect(res.json().error).toBe('validation');
    }
    expect((await catalog()).version).toBe(version);
    expect((await catalog()).clients[0].booked_in).toBe('VTT');
  });

  test('catalog routes need a login', async () => {
    const calls: Array<[string, string, object | undefined]> = [
      ['GET', '/api/catalog', undefined],
      ['POST', '/api/clients', { name: 'X' }],
      ['PATCH', '/api/clients/abc', { name: 'X' }],
      ['POST', '/api/projects', { key: 'AB', name: 'X', client_id: 'abc' }],
      ['PATCH', '/api/projects/abc', { name: 'X' }],
    ];
    for (const [method, url, payload] of calls) {
      const res = await app.inject({ method: method as 'GET', url, payload });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });
});
