import { PrismaClient } from '@prisma/client';
import { getCredential, getCredentials } from '../services/provider-credentials';
import { TimeProvider } from './provider.interface';
import { TogglProvider } from './toggl.provider';
import { TempoProvider } from './tempo.provider';
import { ClockifyProvider } from './clockify.provider';

type Source = 'TOGGL' | 'TEMPO' | 'CLOCKIFY';

export class ProviderFactory {
  // Each operation uses one credential revision, including its account-specific caches.
  static async getProvider(source: Source, prisma: PrismaClient): Promise<TimeProvider> {
    if (source === 'TEMPO') {
      const creds = await getCredentials(prisma, ['TEMPO', 'JIRA']);
      return new TempoProvider(prisma, creds.TEMPO, creds.JIRA);
    }
    const credential = await getCredential(prisma, source);
    switch (source) {
      case 'TOGGL':
        return new TogglProvider(prisma, credential);
      case 'CLOCKIFY':
        return new ClockifyProvider(prisma, credential);
    }
  }

  static async getAllProviders(prisma: PrismaClient): Promise<TimeProvider[]> {
    const creds = await getCredentials(prisma, ['TOGGL', 'TEMPO', 'CLOCKIFY', 'JIRA']);
    return [
      new TogglProvider(prisma, creds.TOGGL),
      new TempoProvider(prisma, creds.TEMPO, creds.JIRA),
      new ClockifyProvider(prisma, creds.CLOCKIFY),
    ];
  }
}
