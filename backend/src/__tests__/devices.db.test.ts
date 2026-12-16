import { describe, test, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { AddressInfo } from 'node:net';
import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../app';
import { testPrisma, resetDatabase, loginToken } from './helpers/db';

const TOKEN_FORMAT = /^vttd_[A-Za-z0-9_-]{43}$/;
const MAC_A = 'mac-a-0001';
const MAC_B = 'mac-b-0002';

describe('Devices', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let jwt: string;

  /** A JWT route call, as the web frontend makes it. */
  const owner = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${jwt}` } });

  /** A desktop call to the probe route standing in for Task 5's endpoints. */
  const probe = (headers: Record<string, string>) =>
    app.inject({ method: 'GET', url: '/api/desktop/probe', headers });

  const desktop = (token: string, macId: string = MAC_A) =>
    probe({ authorization: `Bearer ${token}`, 'x-vtt-mac-id': macId });

  beforeAll(async () => {
    prisma = testPrisma();
    app = await buildApp({ prisma, logger: false });
    // The probe is registered only here; Task 5 registers the real /api/desktop plugin.
    app.register(
      async (desktopRoutes) => {
        desktopRoutes.addHook('onRequest', desktopRoutes.authenticateDevice);
        desktopRoutes.get('/probe', async (request) => ({ device: request.device }));
      },
      { prefix: '/api/desktop' }
    );
    jwt = await loginToken(app);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  async function makeDevice(name = 'MacBook Pro') {
    const res = await owner('POST', '/api/devices', { name });
    expect(res.statusCode).toBe(201);
    return res.json() as { device: { id: string; name: string; token_active: boolean }; token: string };
  }

  const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

  test('a new device gets a token once, stored as a hash', async () => {
    const { device, token } = await makeDevice('  MacBook Pro  ');
    expect(token).toMatch(TOKEN_FORMAT);
    expect(device.name).toBe('MacBook Pro');
    expect(device.token_active).toBe(true);

    const rows = await prisma.deviceToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].tokenHash).toBe(sha256(token));
    // the plain token is nowhere in the database
    const raw = await prisma.$queryRaw<Array<{ hit: bigint }>>`
      SELECT count(*) AS hit FROM "DeviceToken" WHERE "tokenHash" = ${token} OR "id" = ${token}`;
    expect(Number(raw[0].hit)).toBe(0);

    // the list never shows a token again
    const list = await owner('GET', '/api/devices');
    expect(list.statusCode).toBe(200);
    expect(JSON.stringify(list.json())).not.toContain(token);
    expect(list.json()).toEqual([
      {
        id: device.id,
        name: 'MacBook Pro',
        mac_bound: false,
        created_at: expect.any(String),
        last_seen_at: null,
        token_active: true,
      },
    ]);
  });

  test('a new token revokes the old one, the device stays', async () => {
    const { device, token: first } = await makeDevice();
    expect((await desktop(first)).statusCode).toBe(200);

    const res = await owner('POST', `/api/devices/${device.id}/token`);
    expect(res.statusCode).toBe(200);
    const second = res.json().token as string;
    expect(second).toMatch(TOKEN_FORMAT);
    expect(second).not.toBe(first);

    expect((await desktop(first)).statusCode).toBe(401);
    const ok = await desktop(second);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().device).toEqual({ id: device.id, name: 'MacBook Pro' });

    expect(await prisma.device.count()).toBe(1);
    const tokens = await prisma.deviceToken.findMany({ where: { deviceId: device.id } });
    expect(tokens).toHaveLength(2);
    expect(tokens.filter((t) => t.revokedAt === null)).toHaveLength(1);

    const unknown = await owner('POST', '/api/devices/00000000-0000-4000-8000-000000000000/token');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error).toBe('not_found');
  });

  test('a revoked token is refused at once', async () => {
    const { device, token } = await makeDevice();
    expect((await desktop(token)).statusCode).toBe(200);

    const revoke = await owner('POST', `/api/devices/${device.id}/revoke`);
    expect(revoke.statusCode).toBe(200);
    expect(revoke.json()).toMatchObject({ id: device.id, token_active: false, mac_bound: true });

    const refused = await desktop(token);
    expect(refused.statusCode).toBe(401);
    expect(refused.json()).toEqual({ error: 'unauthorized', message: expect.any(String) });

    // idempotent, and the device stays
    const again = await owner('POST', `/api/devices/${device.id}/revoke`);
    expect(again.statusCode).toBe(200);
    expect(again.json().token_active).toBe(false);
    expect(await prisma.device.count()).toBe(1);
  });

  test('the first request binds the Mac id, another is refused', async () => {
    const { device, token } = await makeDevice();

    expect((await desktop(token, MAC_A)).statusCode).toBe(200);
    expect((await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).macId).toBe(MAC_A);

    const other = await desktop(token, MAC_B);
    expect(other.statusCode).toBe(403);
    expect(other.json()).toEqual({ error: 'mac_mismatch', message: 'This device token belongs to another Mac' });

    // the binding survives a new token
    const { token: renewed } = (await owner('POST', `/api/devices/${device.id}/token`)).json();
    expect((await desktop(renewed, MAC_B)).statusCode).toBe(403);
    expect((await desktop(renewed, MAC_A)).statusCode).toBe(200);
  });

  test('two first requests with different Mac ids bind exactly one', async () => {
    const { device, token } = await makeDevice();
    const results = await Promise.all([desktop(token, MAC_A), desktop(token, MAC_B)]);
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 403]);

    const winner = results[0].statusCode === 200 ? MAC_A : MAC_B;
    expect((await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).macId).toBe(winner);
  });

  test('a second device cannot bind a Mac id bound to another device', async () => {
    const first = await makeDevice('First');
    const second = await makeDevice('Second');
    expect((await desktop(first.token, MAC_A)).statusCode).toBe(200);

    const res = await desktop(second.token, MAC_A);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({
      error: 'mac_mismatch',
      message: 'This Mac is already connected as another device. Use New token on that device instead.',
    });
    expect((await prisma.device.findUniqueOrThrow({ where: { id: second.device.id } })).macId).toBeNull();

    expect((await desktop(second.token, MAC_B)).statusCode).toBe(200);
  });

  test('a device token is refused on JWT routes', async () => {
    const { token } = await makeDevice();
    const res = await app.inject({
      method: 'GET',
      url: '/api/stats',
      headers: { authorization: `Bearer ${token}`, 'x-vtt-mac-id': MAC_A },
    });
    expect(res.statusCode).toBe(401);

    const devices = await app.inject({
      method: 'GET',
      url: '/api/devices',
      headers: { authorization: `Bearer ${token}`, 'x-vtt-mac-id': MAC_A },
    });
    expect(devices.statusCode).toBe(401);
  });

  test('a JWT is refused by the device hook', async () => {
    const res = await desktop(jwt);
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('unauthorized');
  });

  test('missing, malformed and unknown tokens are refused before the Mac id is checked', async () => {
    const unknown = `vttd_${'A'.repeat(43)}`;
    for (const headers of [
      {},
      { authorization: unknown },
      { authorization: `Bearer ${unknown}` },
      { authorization: `Bearer ${unknown}`, 'x-vtt-mac-id': MAC_A },
      { authorization: 'Bearer vttd_short', 'x-vtt-mac-id': MAC_A },
      { authorization: 'Basic dXNlcjpwYXNz', 'x-vtt-mac-id': MAC_A },
    ] as Array<Record<string, string>>) {
      const res = await probe(headers);
      expect(res.statusCode, JSON.stringify(headers)).toBe(401);
      expect(res.json().error).toBe('unauthorized');
    }
  });

  test('the bearer scheme ignores case and extra spaces', async () => {
    const { device, token } = await makeDevice();
    for (const authorization of [`bearer ${token}`, `BEARER ${token}`, `Bearer    ${token}`, `Bearer \t ${token}  `]) {
      const res = await probe({ authorization, 'x-vtt-mac-id': MAC_A });
      expect(res.statusCode, JSON.stringify(authorization)).toBe(200);
      expect(res.json().device).toEqual({ id: device.id, name: 'MacBook Pro' });
    }
    // no space at all, or two tokens, is not a bearer token
    for (const authorization of [`Bearer${token}`, `Bearer ${token} ${token}`]) {
      const res = await probe({ authorization, 'x-vtt-mac-id': MAC_A });
      expect(res.statusCode, authorization).toBe(401);
      expect(res.json().error).toBe('unauthorized');
    }
  });

  test('a duplicate Mac id header is refused', async () => {
    const { device, token } = await makeDevice();
    // Over a real connection: Node joins the two header lines into "mac-a-0001, mac-a-0001".
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const answer = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/api/desktop/probe',
          headers: { authorization: `Bearer ${token}`, 'x-vtt-mac-id': [MAC_A, MAC_A] },
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toEqual({ error: 'validation', message: expect.any(String) });
    expect((await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).macId).toBeNull();
  });

  test('a request without the Mac id header is refused', async () => {
    const { device, token } = await makeDevice();
    const res = await probe({ authorization: `Bearer ${token}` });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'validation', message: expect.any(String) });

    for (const macId of ['', 'has space', 'ü-mac', 'x'.repeat(65), 'a/b']) {
      const bad = await desktop(token, macId);
      expect(bad.statusCode, macId).toBe(400);
      expect(bad.json().error).toBe('validation');
    }
    expect((await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).macId).toBeNull();
    expect((await desktop(token, 'x'.repeat(64))).statusCode).toBe(200);
  });

  test('last seen is written at most once per minute', async () => {
    const { device, token } = await makeDevice();
    expect((await desktop(token)).statusCode).toBe(200);
    const seen = (await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).lastSeenAt;
    expect(seen).not.toBeNull();

    expect((await desktop(token)).statusCode).toBe(200);
    const unchanged = (await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).lastSeenAt;
    expect(unchanged?.getTime()).toBe(seen!.getTime());

    const old = new Date(Date.now() - 2 * 60_000);
    await prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: old } });
    expect((await desktop(token)).statusCode).toBe(200);
    const fresh = (await prisma.device.findUniqueOrThrow({ where: { id: device.id } })).lastSeenAt;
    expect(fresh!.getTime()).toBeGreaterThan(old.getTime() + 60_000);

    const list = (await owner('GET', '/api/devices')).json();
    expect(list[0].last_seen_at).toBe(fresh!.toISOString());
    expect(list[0].mac_bound).toBe(true);
  });

  test('devices are renamed with a valid name', async () => {
    const { device } = await makeDevice();

    const renamed = await owner('PATCH', `/api/devices/${device.id}`, { name: ' Mac mini ' });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toMatchObject({ id: device.id, name: 'Mac mini', token_active: true });

    for (const body of [{}, { name: '' }, { name: '   ' }, { name: 'x'.repeat(101) }, { name: 5 }]) {
      const res = await owner('PATCH', `/api/devices/${device.id}`, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error).toBe('validation');
    }
    const create = await owner('POST', '/api/devices', { name: '' });
    expect(create.statusCode).toBe(400);
    expect(create.json().error).toBe('validation');

    // names are not unique
    expect((await owner('POST', '/api/devices', { name: 'Mac mini' })).statusCode).toBe(201);

    const unknown = await owner('PATCH', '/api/devices/00000000-0000-4000-8000-000000000000', { name: 'X' });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error).toBe('not_found');
  });

  test('device routes need the login', async () => {
    for (const [method, url] of [
      ['GET', '/api/devices'],
      ['POST', '/api/devices'],
    ] as const) {
      const res = await app.inject({ method, url, payload: method === 'POST' ? { name: 'X' } : undefined });
      expect(res.statusCode).toBe(401);
    }
    expect(await prisma.device.count()).toBe(0);
  });
});
