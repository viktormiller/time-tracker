import { test, expect } from 'vitest';
import Fastify from 'fastify';
import { PrismaClient } from '@prisma/client';
import deviceAuth from '../plugins/device-auth';
import { generateToken, hashToken } from '../services/device.service';

test('tokens are vttd_ plus 43 base64url characters and hash to sha256 hex', () => {
  const a = generateToken();
  const b = generateToken();
  expect(a).toMatch(/^vttd_[A-Za-z0-9_-]{43}$/);
  expect(a).not.toBe(b);
  expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
  expect(hashToken(a)).toBe(hashToken(a));
  expect(hashToken(a)).not.toBe(hashToken(b));
});

test('a value without the vttd_ prefix is refused without a database lookup', async () => {
  let touched = 0;
  // Any access to the client counts as a lookup.
  const prisma = new Proxy({}, {
    get() {
      touched++;
      throw new Error('database touched');
    },
  }) as unknown as PrismaClient;

  const app = Fastify({ logger: false });
  await app.register(deviceAuth, { prisma });
  app.register(
    async (desktop) => {
      desktop.addHook('onRequest', desktop.authenticateDevice);
      desktop.get('/probe', async () => ({ ok: true }));
    },
    { prefix: '/api/desktop' }
  );

  for (const authorization of [
    undefined,
    'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x',
    'Bearer vttx_' + 'A'.repeat(43),
    'Bearer vttd_' + 'A'.repeat(42),
    'Bearer vttd_' + 'A'.repeat(44),
    'Bearer vttd_' + 'A'.repeat(42) + '=',
    'vttd_' + 'A'.repeat(43),
  ]) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/desktop/probe',
      headers: { 'x-vtt-mac-id': 'mac-a', ...(authorization ? { authorization } : {}) },
    });
    expect(res.statusCode, String(authorization)).toBe(401);
    expect(res.json().error).toBe('unauthorized');
  }
  expect(touched).toBe(0);
  await app.close();
});

test('a failed last seen write is logged without headers and the request continues', async () => {
  const token = generateToken();
  const prisma = {
    deviceToken: {
      findUnique: async () => ({
        tokenHash: hashToken(token),
        revokedAt: null,
        device: { id: 'device-1', name: 'MacBook Pro', macId: 'mac-a', lastSeenAt: null },
      }),
    },
    device: {
      updateMany: async () => {
        throw new Error('connection lost');
      },
    },
  } as unknown as PrismaClient;

  const lines: string[] = [];
  const app = Fastify({ logger: { level: 'info', stream: { write: (line: string) => lines.push(line) } } });
  await app.register(deviceAuth, { prisma });
  app.register(
    async (desktop) => {
      desktop.addHook('onRequest', desktop.authenticateDevice);
      desktop.get('/probe', async (request) => ({ device: request.device }));
    },
    { prefix: '/api/desktop' }
  );

  const res = await app.inject({
    method: 'GET',
    url: '/api/desktop/probe',
    headers: { authorization: `Bearer ${token}`, 'x-vtt-mac-id': 'mac-a' },
  });
  expect(res.statusCode).toBe(200);
  expect(res.json().device).toEqual({ id: 'device-1', name: 'MacBook Pro' });

  const warnings = lines.map((line) => JSON.parse(line)).filter((entry) => entry.level === 40);
  expect(warnings).toHaveLength(1);
  expect(warnings[0].msg).toBe('could not write lastSeenAt');
  expect(warnings[0].deviceId).toBe('device-1');
  const all = lines.join('\n');
  expect(all).not.toContain(token);
  expect(all.toLowerCase()).not.toContain('authorization');
  expect(all).not.toContain('mac-a');
  await app.close();
});
