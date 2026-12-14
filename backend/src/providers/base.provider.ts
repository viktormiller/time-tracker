import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { TimeProvider, SyncOptions, SyncResult, RawTimeEntry } from './provider.interface';
import type { CredentialProvider, ProviderCredential } from '../services/provider-credentials';
import { checkToken } from './provider-http';

const CACHE_DURATION_MS = 10 * 60 * 1000; // 10 minutes

export abstract class BaseTimeProvider implements TimeProvider {
  protected cacheFile: string;

  constructor(
    protected prisma: PrismaClient,
    protected providerName: CredentialProvider,
    cacheFileName: string,
    protected credential?: ProviderCredential
  ) {
    this.cacheFile = path.join(__dirname, '../../', cacheFileName);
  }

  abstract sync(options?: SyncOptions): Promise<SyncResult>;
  async validate(): Promise<boolean> {
    if (!this.credential) return false;
    try {
      await checkToken(this.providerName, this.credential.token);
      return true;
    } catch {
      return false;
    }
  }

  protected requireToken(): string {
    if (!this.credential) throw new Error(`Bitte den API-Token für ${this.providerName} in den Einstellungen hinterlegen.`);
    return this.credential.token;
  }

  abstract fetchFromAPI(startDate: string, endDate: string): Promise<any[]>;
  abstract transformEntry(rawEntry: any): RawTimeEntry;

  getName(): string {
    return this.providerName;
  }

  getCachePath(): string {
    return this.cacheFile;
  }

  /**
   * Shared cache read logic
   */
  protected async readCache(): Promise<any[] | null> {
    const exists = await this.fileExists(this.cacheFile);
    if (!exists) return null;

    const stats = await fs.stat(this.cacheFile);
    const age = Date.now() - stats.mtimeMs;

    if (age < CACHE_DURATION_MS) {
      const fileContent = await fs.readFile(this.cacheFile, 'utf-8');
      const cached = JSON.parse(fileContent);
      return this.credential && cached.revision === this.credential.revision ? cached.entries : null;
    }

    return null;
  }

  /**
   * Shared cache write logic
   */
  protected async writeCache(data: any[]): Promise<void> {
    console.log(`[${this.providerName}] Writing ${data.length} entries to cache: ${this.cacheFile}`);
    const temp = this.cacheFile + '.' + randomUUID();
    try {
      await fs.writeFile(temp, JSON.stringify({ revision: this.credential?.revision, entries: data }), { mode: 0o600 });
      await fs.rename(temp, this.cacheFile);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }

  /**
   * Shared upsert logic for time entries.
   * Deduplicates by externalId (last write wins) and executes upserts in
   * batched Prisma transactions to cut DB round-trips from N to ceil(N / 50).
   */
  protected async upsertEntries(entries: RawTimeEntry[]): Promise<number> {
    console.log(`[${this.providerName} DB] Processing ${entries.length} entries...`);
    if (entries.length === 0) {
      console.log(`[${this.providerName} DB] Upserted 0 entries.`);
      return 0;
    }

    // Deduplicate within the batch so concurrent upserts inside a transaction
    // never collide on the (source, externalId) unique constraint.
    const uniqueByExternalId = new Map<string, RawTimeEntry>();
    for (const entry of entries) {
      uniqueByExternalId.set(entry.externalId, entry);
    }
    const dedupedEntries = Array.from(uniqueByExternalId.values());

    const buildUpsert = (entry: RawTimeEntry) =>
      this.prisma.timeEntry.upsert({
        where: {
          source_externalId: {
            source: this.providerName,
            externalId: entry.externalId
          }
        },
        update: {
          duration: entry.duration,
          description: entry.description || null,
          project: entry.project || null,
          date: entry.date
        },
        create: {
          source: this.providerName,
          externalId: entry.externalId,
          date: entry.date,
          duration: entry.duration,
          project: entry.project || null,
          description: entry.description || null
        }
      });

    const BATCH_SIZE = 50;
    if (typeof this.prisma.$transaction === 'function') {
      for (let i = 0; i < dedupedEntries.length; i += BATCH_SIZE) {
        const chunk = dedupedEntries.slice(i, i + BATCH_SIZE);
        await this.prisma.$transaction(chunk.map(buildUpsert));
      }
    } else {
      for (const entry of dedupedEntries) {
        await buildUpsert(entry);
      }
    }

    const count = entries.length;
    console.log(`[${this.providerName} DB] Upserted ${count} entries.`);
    return count;
  }

  /**
   * Calculate date range for sync
   */
  protected calculateDateRange(customStart?: string, customEnd?: string): { start: string; end: string } {
    if (customStart && customEnd) {
      return { start: customStart, end: customEnd };
    }

    // Default: Last 3 months to tomorrow
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 1);
    const startDate = new Date();
    startDate.setMonth(startDate.getMonth() - 3);

    return {
      start: startDate.toISOString().split('T')[0],
      end: endDate.toISOString().split('T')[0]
    };
  }

  protected async fileExists(filePath: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }
}
