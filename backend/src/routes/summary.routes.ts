import { FastifyPluginAsync } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { startOfDay, endOfDay, startOfWeek, endOfWeek, format, eachDayOfInterval } from 'date-fns';
import { ProviderFactory } from '../providers/provider.factory';
import { prisma as defaultPrisma } from '../lib/prisma';

/**
 * Summary routes for CLI consumption
 * Provides aggregated time data for today, week, and sync operations
 */
const summaryRoutes: FastifyPluginAsync<{ prisma?: PrismaClient }> = async (fastify, options = {}) => {
  const prisma = options.prisma ?? defaultPrisma;

  /**
   * GET /api/entries/summary/today
   * Returns today's total hours and breakdown by source (DB-level groupBy)
   */
  fastify.get('/entries/summary/today', async () => {
    const now = new Date();
    const dayStart = startOfDay(now);
    const dayEnd = endOfDay(now);

    const grouped = await prisma.timeEntry.groupBy({
      by: ['source'],
      where: {
        date: {
          gte: dayStart,
          lte: dayEnd,
        },
      },
      _sum: {
        duration: true,
      },
      _count: {
        _all: true,
      },
    });

    let totalHours = 0;
    let entryCount = 0;
    const bySource: Record<string, number> = {};
    for (const row of grouped) {
      const hours = row._sum.duration || 0;
      bySource[row.source] = hours;
      totalHours += hours;
      entryCount += row._count._all;
    }

    return {
      date: format(now, 'yyyy-MM-dd'),
      totalHours: Math.round(totalHours * 100) / 100, // Round to 2 decimals
      bySource,
      entryCount,
    };
  });

  /**
   * GET /api/entries/summary/week
   * Returns weekly totals with daily and source breakdown
   */
  fastify.get('/entries/summary/week', async (request, reply) => {
    const now = new Date();
    const weekStart = startOfWeek(now, { weekStartsOn: 1 }); // Monday
    const weekEnd = endOfWeek(now, { weekStartsOn: 1 }); // Sunday

    // Get all entries for the week
    const entries = await prisma.timeEntry.findMany({
      where: {
        date: {
          gte: weekStart,
          lte: weekEnd,
        },
      },
      select: {
        date: true,
        duration: true,
        source: true,
      },
      orderBy: {
        date: 'asc',
      },
    });

    // Calculate total hours
    const totalHours = entries.reduce((sum, entry) => sum + entry.duration, 0);

    // Calculate breakdown by day
    const days = eachDayOfInterval({ start: weekStart, end: weekEnd });
    const byDay: Record<string, number> = {};
    days.forEach((day) => {
      const dateKey = format(day, 'yyyy-MM-dd');
      byDay[dateKey] = 0;
    });

    entries.forEach((entry) => {
      const dateKey = format(entry.date, 'yyyy-MM-dd');
      byDay[dateKey] = (byDay[dateKey] || 0) + entry.duration;
    });

    // Calculate breakdown by source
    const bySource: Record<string, number> = {};
    entries.forEach((entry) => {
      bySource[entry.source] = (bySource[entry.source] || 0) + entry.duration;
    });

    // Format daily breakdown as array for easier CLI consumption
    const daily = days.map((day) => {
      const dateKey = format(day, 'yyyy-MM-dd');
      return {
        date: dateKey,
        dayName: format(day, 'EEE'), // Mon, Tue, Wed, etc.
        hours: Math.round((byDay[dateKey] || 0) * 100) / 100,
      };
    });

    return {
      weekStart: format(weekStart, 'yyyy-MM-dd'),
      weekEnd: format(weekEnd, 'yyyy-MM-dd'),
      totalHours: Math.round(totalHours * 100) / 100,
      daily,
      bySource,
      entryCount: entries.length,
    };
  });

  /**
   * POST /api/sync
   * Triggers sync from all configured providers
   */
  fastify.post<{ Querystring: { force?: string } }>('/sync', async (request, reply) => {
    const force = request.query.force === 'true';

    // Get all providers
    const providers = await ProviderFactory.getAllProviders(prisma);

    // Sync from each provider
    const results = await Promise.allSettled(
      providers.map(async (provider) => {
        const name = provider.getName();

        // Check if provider is configured
        const isValid = await provider.validate();
        if (!isValid) {
          return {
            provider: name,
            success: false,
            error: 'Provider not configured',
          };
        }

        try {
          const result = await provider.sync({ forceRefresh: force });
          return {
            provider: name,
            success: true,
            imported: result.count, // Providers return 'count', not 'imported'
            skipped: 0, // Providers don't track skipped separately
          };
        } catch (error) {
          fastify.log.error({ provider: name, error }, 'Sync failed');
          return {
            provider: name,
            success: false,
            error: (error as Error).message,
          };
        }
      })
    );

    // Format results
    const syncResults = results.map((result) => {
      if (result.status === 'fulfilled') {
        return result.value;
      } else {
        return {
          provider: 'unknown',
          success: false,
          error: result.reason?.message || 'Unknown error',
        };
      }
    });

    // Calculate summary
    const totalImported = syncResults.reduce(
      (sum, r) => sum + (r.success && 'imported' in r ? r.imported || 0 : 0),
      0
    );
    const totalSkipped = syncResults.reduce(
      (sum, r) => sum + (r.success && 'skipped' in r ? r.skipped || 0 : 0),
      0
    );
    const failedCount = syncResults.filter((r) => !r.success).length;

    return {
      success: failedCount === 0,
      totalImported,
      totalSkipped,
      results: syncResults,
    };
  });
};

export default summaryRoutes;
