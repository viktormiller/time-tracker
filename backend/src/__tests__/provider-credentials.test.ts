import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import Fastify from 'fastify';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import authPlugin from '../plugins/auth';
import { providerCredentialRoutes } from '../routes/provider-credentials.routes';
import { TempoProvider } from '../providers/tempo.provider';
import { getCredential, importLegacyCredentials, saveCredential } from '../services/provider-credentials';

describe('provider credentials', () => {
  let dir: string;
  let keyFile: string;
  const rows = new Map<string, Buffer>();
  const prisma = {
    providerCredential: {
      findUnique: async ({ where }: { where: { provider: string } }) => {
        const sealed = rows.get(where.provider);
        return sealed ? { sealed } : null;
      },
      upsert: async ({ create }: { create: { provider: string; sealed: Buffer } }) => rows.set(create.provider, create.sealed),
      createMany: async ({ data }: { data: { provider: string; sealed: Buffer }[] }) => {
        for (const row of data) if (!rows.has(row.provider)) rows.set(row.provider, row.sealed);
      }
    }
  } as unknown as PrismaClient;

  beforeEach(() => {
    rows.clear();
    dir = mkdtempSync(join(tmpdir(), 'provider-credentials-'));
    keyFile = join(dir, 'key');
    writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600 });
    vi.stubEnv('PROVIDER_TOKEN_KEY_FILE', keyFile);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true });
  });

  it('uses fresh nonces and rejects a wrong key, modified data and swapped provider rows', async () => {
    const token = 'synthetic-provider-token';
    await saveCredential(prisma, 'TEMPO', token);
    const first = rows.get('TEMPO')!;
    await saveCredential(prisma, 'TEMPO', token);
    const second = rows.get('TEMPO')!;
    expect(second).not.toEqual(first);
    expect(second.includes(Buffer.from(token))).toBe(false);
    expect((await getCredential(prisma, 'TEMPO'))?.token).toBe(token);

    rows.set('TOGGL', second);
    await expect(getCredential(prisma, 'TOGGL')).rejects.toThrow();
    first[first.length - 1] ^= 1;
    rows.set('TEMPO', first);
    await expect(getCredential(prisma, 'TEMPO')).rejects.toThrow();
    rows.set('TEMPO', second);
    writeFileSync(keyFile, randomBytes(32).toString('hex'));
    await expect(getCredential(prisma, 'TEMPO')).rejects.toThrow();
  });

  it('ignores sync data cached before token rotation', async () => {
    class CachedTempo extends TempoProvider {
      useTestCache(file: string) { this.cacheFile = file; }
      readEntries() { return this.readCache(); }
      writeEntries(entries: unknown[]) { return this.writeCache(entries); }
    }
    const file = join(dir, 'tempo.json');
    await saveCredential(prisma, 'TEMPO', 'first-token');
    const first = new CachedTempo(prisma, await getCredential(prisma, 'TEMPO'));
    first.useTestCache(file);
    await first.writeEntries([{ id: 1 }]);
    expect(await first.readEntries()).toEqual([{ id: 1 }]);

    await saveCredential(prisma, 'TEMPO', 'new-token');
    const next = new CachedTempo(prisma, await getCredential(prisma, 'TEMPO'));
    next.useTestCache(file);
    expect(await next.readEntries()).toBeNull();
  });

  it('imports legacy tokens once and preserves replacements on restart', async () => {
    vi.stubEnv('TEMPO_API_TOKEN', 'legacy-token');
    await importLegacyCredentials(prisma);
    expect((await getCredential(prisma, 'TEMPO'))?.token).toBe('legacy-token');
    await saveCredential(prisma, 'TEMPO', 'replacement');
    await importLegacyCredentials(prisma);
    expect((await getCredential(prisma, 'TEMPO'))?.token).toBe('replacement');
  });

  it('requires an admin, checks the candidate and keeps the old value on rejection', async () => {
    vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
    const app = Fastify();
    app.register(authPlugin);
    app.register(async protectedRoutes => {
      protectedRoutes.addHook('onRequest', app.authenticate);
      protectedRoutes.register(providerCredentialRoutes, { prisma });
    });
    await app.ready();

    const request = (bearer?: string, token = 'synthetic-token', provider = 'tempo') => app.inject({
      method: 'PUT', url: '/providers/' + provider + '/token', payload: { token },
      headers: bearer ? { authorization: 'Bearer ' + bearer } : {}
    });
    const http = vi.spyOn(axios, 'get').mockResolvedValue({ data: {} });
    try {
      const admin = app.jwt.sign({ role: 'admin' });
      expect((await request()).statusCode).toBe(401);
      expect((await request(app.jwt.sign({ type: 'refresh' }))).statusCode).toBe(403);
      expect((await request(admin, '  ')).statusCode).toBe(400);
      expect((await request(admin, 'synthetic', 'manual')).statusCode).toBe(404);
      expect(http).not.toHaveBeenCalled();
      const result = await request(admin);
      expect(result.statusCode).toBe(204);
      expect(result.body).toBe('');
      expect(http).toHaveBeenCalledWith('https://api.tempo.io/4/worklogs', expect.objectContaining({
        headers: { Authorization: 'Bearer synthetic-token' }, maxRedirects: 0
      }));

      http.mockRejectedValue({ isAxiosError: true, response: { status: 401, data: 'rejected-secret' } });
      const rejected = await request(admin, 'rejected-secret');
      expect(rejected.statusCode).toBe(422);
      expect(rejected.json().error).toContain('Worklogs → View');
      expect(rejected.body).not.toContain('rejected-secret');
      http.mockRejectedValue({ isAxiosError: true, response: { status: 403 } });
      const forbidden = await request(admin);
      expect(forbidden.statusCode).toBe(422);
      expect(forbidden.json().error).toContain('Worklogs → View');
      const toggl = await request(admin, 'test-token', 'toggl');
      expect(toggl.json().error).not.toContain('Worklogs');
      expect((await getCredential(prisma, 'TEMPO'))?.token).toBe('synthetic-token');
    } finally {
      await app.close();
    }
  });
});
