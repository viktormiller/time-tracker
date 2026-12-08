import { PrismaClient } from '@prisma/client';
import { getCredential } from '../services/provider-credentials';
import { TimeProvider } from './provider.interface';
import { TogglProvider } from './toggl.provider';
import { TempoProvider } from './tempo.provider';
import { ClockifyProvider } from './clockify.provider';

type Source = 'TOGGL' | 'TEMPO' | 'CLOCKIFY';

export class ProviderFactory {
  // Each operation uses one credential revision, including its account-specific caches.
  static async getProvider(source: Source, prisma: PrismaClient): Promise<TimeProvider> {
    const credential = await getCredential(prisma, source);
    switch (source) {
      case 'TOGGL':
        return new TogglProvider(prisma, credential);
      case 'TEMPO':
        return new TempoProvider(prisma, credential, await getCredential(prisma, 'JIRA'));
      case 'CLOCKIFY':
        return new ClockifyProvider(prisma, credential);
    }
  }

  static getAllProviders(prisma: PrismaClient): Promise<TimeProvider[]> {
    return Promise.all((['TOGGL', 'TEMPO', 'CLOCKIFY'] as const).map(source => this.getProvider(source, prisma)));
  }
}
