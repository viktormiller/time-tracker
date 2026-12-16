import { readMeasurementFeed, withDesktopShares } from './services/desktop-dashboard.service';
import { isValidTimeZone } from './utils/booking-day';
import { providerCredentialRoutes } from './routes/provider-credentials.routes';
import { ProviderFactory } from './providers/provider.factory';
import Fastify, { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import cors from '@fastify/cors';
import { PrismaClient } from '@prisma/client';
import { TogglCsvAdapter } from './adapters/toggl-csv.adapter';
import { TempoCsvAdapter } from './adapters/tempo-csv.adapter';
import { ClockifyCsvAdapter } from './adapters/clockify-csv.adapter';
import { ImportAdapter } from './adapters/import-adapter.interface';
import authPlugin from './plugins/auth';
import sessionPlugin from './plugins/session';
import deviceAuthPlugin from './plugins/device-auth';
import securityPlugin from './plugins/security';
import authRoutes from './routes/auth.routes';
import exportRoutes from './routes/export.routes';
import summaryRoutes from './routes/summary.routes';
import { estimateRoutes } from './routes/estimate.routes';
import { utilityRoutes } from './routes/utility.routes';
import catalogRoutes from './routes/catalog.routes';
import importMappingRoutes from './routes/import-mapping.routes';
import devicesRoutes from './routes/devices.routes';
import desktopRoutes from './routes/desktop.routes';
import { createTimeEntrySchema, calculateDuration, generateManualExternalId } from './schemas/time-entry.schema';
import { fromZonedTime } from 'date-fns-tz';
import { DESKTOP_LOCKED_MESSAGE, DESKTOP_SOURCE_MESSAGE } from './services/desktop-booking.service';

export interface BuildAppOptions {
  prisma: PrismaClient;
  /** Fastify request logging (default true, as in production) */
  logger?: boolean;
}

/**
 * Builds the Fastify app with every plugin and route. The caller owns the
 * PrismaClient and decides whether to listen (server.ts) or inject (tests).
 */
export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const { prisma, logger = true } = opts;
  // trustProxy: rate limiting keys on the real client IP from X-Forwarded-For
  // (set by nginx) instead of lumping all visitors into the proxy's bucket
  // maxParamLength: Fastify's default of 100 answers a longer path parameter with a plain
  // 404 before the handler runs. Booking ids of 100 characters can take 1200 characters
  // percent-encoded, and a too long one must reach its validator (400 validation).
  const app = Fastify({
    logger: logger ? { redact: ['req.body.token', 'req.headers.authorization', 'req.headers.cookie'] } : false,
    trustProxy: true,
    maxParamLength: 2048,
  });

  // Register plugins
  app.register(cors, {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true // Required for cookies
  });
  app.register(multipart);

  // Security plugins
  app.register(securityPlugin);
  app.register(authPlugin);
  app.register(sessionPlugin);
  // Device token hook for the desktop endpoints (/api/desktop/*), used by their plugin
  app.register(deviceAuthPlugin, { prisma });

  // --- Routes ---

  // Health check endpoint (public, for Docker health checks)
  app.get('/health', async (request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { status: 'healthy', timestamp: new Date().toISOString() };
    } catch (error) {
      reply.code(503).send({ status: 'unhealthy', error: 'Database connection failed' });
    }
  });

  // Auth routes (public - no authentication required)
  app.register(authRoutes);

  // Desktop sync endpoints: device tokens only (authenticateDevice inside the plugin),
  // so they stay outside the JWT-protected plugin below
  app.register(desktopRoutes, { prefix: '/api/desktop', prisma });

  // Protected API routes (require authentication)
  app.register(async (protectedRoutes) => {
    // Apply authentication to ALL routes in this plugin
    protectedRoutes.addHook('onRequest', app.authenticate);

    protectedRoutes.register(providerCredentialRoutes, { prisma });

    // Register export routes
    protectedRoutes.register(exportRoutes);

    // Register summary routes
    protectedRoutes.register(summaryRoutes, { prisma });

    // Register estimate routes
    protectedRoutes.register(estimateRoutes, { prisma });

    // Register utility routes
    protectedRoutes.register(utilityRoutes, { prisma });

    // Register catalog routes (clients and projects for the desktop timers)
    protectedRoutes.register(catalogRoutes, { prisma });

    // Register import mapping routes (rules assigning imported entries to catalog projects)
    protectedRoutes.register(importMappingRoutes, { prisma });

    // Register device routes (Macs running the desktop timer service and their tokens)
    protectedRoutes.register(devicesRoutes, { prisma });

    // Get Jira configuration for frontend
    protectedRoutes.get('/config/jira', async () => {
      return {
        baseUrl: process.env.JIRA_BASE_URL || null,
        configured: !!process.env.JIRA_BASE_URL
      };
    });

    // Get provider status (1 groupBy DB query instead of 8 sequential/per-source queries)
    protectedRoutes.get('/providers/status', async () => {
      const [providers, statsBySource] = await Promise.all([
        ProviderFactory.getAllProviders(prisma),
        prisma.timeEntry.groupBy({
          by: ['source'],
          _count: { _all: true },
          _max: { createdAt: true },
        }),
      ]);

      const sourceStats = new Map(
        statsBySource.map((row) => [
          row.source,
          { count: row._count._all, lastSync: row._max.createdAt || null },
        ])
      );

      const statuses = await Promise.all(
        providers.map(async (provider) => {
          const name = provider.getName();
          const isValid = await provider.validate();
          const stats = sourceStats.get(name);

          return {
            name,
            configured: isValid,
            entryCount: stats?.count ?? 0,
            lastSync: stats?.lastSync ?? null,
          };
        })
      );

      const manualStats = sourceStats.get('MANUAL');
      statuses.push({
        name: 'MANUAL',
        configured: true,
        entryCount: manualStats?.count ?? 0,
        lastSync: manualStats?.lastSync ?? null,
      });

      return { providers: statuses };
    });

    protectedRoutes.get<{ Querystring: { tz?: string } }>('/vtt/measurements', async (request, reply) => {
      const { tz } = request.query;
      if (typeof tz !== 'string' || !isValidTimeZone(tz)) {
        return reply.code(400).send({ error: 'Invalid timezone' });
      }
      reply.header('Cache-Control', 'private, no-store');
      const feed = await readMeasurementFeed(prisma, tz, request.headers['if-none-match']);
      reply.header('ETag', feed.etag);
      if (feed.lastSync) reply.header('X-VTT-Last-Sync', feed.lastSync);
      return feed.rows === null ? reply.code(304).send() : feed.rows;
    });

    // 1. Get Aggregated Stats (optionally limited to a date range)
    protectedRoutes.get<{ Querystring: { from?: string; to?: string; desktop?: string } }>('/stats', async (request, reply) => {
      const { from, to } = request.query;

      const where: { date?: { gte?: Date; lte?: Date } } = {};
      if (from || to) {
        where.date = {};
        if (from) where.date.gte = new Date(`${from}T00:00:00.000Z`);
        if (to) where.date.lte = new Date(`${to}T23:59:59.999Z`);
      }

      const entries = await prisma.timeEntry.findMany({
        where,
        orderBy: { date: 'desc' }
      });

      return request.query.desktop === 'actors' ? withDesktopShares(prisma, entries) : entries;
    });

    // Helper: detect CSV adapter from filename/content
    function detectAdapter(filename: string, fileContent: string): ImportAdapter {
      if (filename.includes('toggl')) return new TogglCsvAdapter();
      if (filename.includes('clockify')) return new ClockifyCsvAdapter();
      if (filename.includes('report') && fileContent.includes('01/Dec')) return new TempoCsvAdapter();
      if (fileContent.includes('Issue,Key')) return new TempoCsvAdapter();
      throw new Error('Unknown CSV format. Please rename file to include "toggl", "clockify" or ensure Tempo format.');
    }

    // 2a. Upload Preview Endpoint
    protectedRoutes.post<{ Querystring: { timezone?: string } }>('/upload/preview', async (req, reply) => {
      const data = await req.file();
      if (!data) {
        return reply.code(400).send({ error: 'No file uploaded' });
      }

      const timezone = req.query.timezone;
      const buffer = await data.toBuffer();
      const fileContent = buffer.toString('utf-8');
      const filename = data.filename.toLowerCase();

      let adapter: ImportAdapter;
      try {
        adapter = detectAdapter(filename, fileContent);
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }

      const result = await adapter.parse(fileContent, timezone);
      const source = filename.includes('toggl') ? 'TOGGL' : filename.includes('clockify') ? 'CLOCKIFY' : 'TEMPO';

      return {
        entries: result.entries.map(e => ({
          date: e.date,
          duration: e.duration,
          project: e.project,
          description: e.description,
          startTime: e.startTime,
          endTime: e.endTime,
        })),
        entryCount: result.entries.length,
        errors: result.errors,
        source,
      };
    });

    // 2b. Upload Endpoint
    protectedRoutes.post<{ Querystring: { timezone?: string } }>('/upload', async (req, reply) => {
      const data = await req.file();
      if (!data) {
        return reply.code(400).send({ error: 'No file uploaded' });
      }

      const timezone = req.query.timezone;
      const buffer = await data.toBuffer();
      const fileContent = buffer.toString('utf-8');
      const filename = data.filename.toLowerCase();

      let adapter: ImportAdapter;
      try {
        adapter = detectAdapter(filename, fileContent);
      } catch (e) {
        return reply.code(400).send({ error: (e as Error).message });
      }

      const result = await adapter.parse(fileContent, timezone);

      if (result.errors.length > 0) {
        req.log.error(result.errors);
      }

      // Batch upsert into database in chunks of 50 (deduped by source+externalId)
      const deduped = new Map<string, { entry: typeof result.entries[number]; extId: string }>();
      for (let i = 0; i < result.entries.length; i++) {
        const entry = result.entries[i];
        const extId = entry.externalId || `FALLBACK_${entry.source}_${entry.date.getTime()}_${i}`;
        deduped.set(`${entry.source}:${extId}`, { entry, extId });
      }
      const items = Array.from(deduped.values());
      const BATCH_SIZE = 50;
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const chunk = items.slice(i, i + BATCH_SIZE);
        await prisma.$transaction(
          chunk.map(({ entry, extId }) =>
            prisma.timeEntry.upsert({
              where: {
                source_externalId: {
                  source: entry.source,
                  externalId: extId
                }
              },
              update: {
                // Wenn es den Eintrag schon gibt: Update machen (z.B. Description geändert?)
                duration: entry.duration,
                description: entry.description,
                project: entry.project
              },
              create: {
                source: entry.source,
                externalId: extId,
                date: entry.date,
                duration: entry.duration,
                project: entry.project,
                description: entry.description
              }
            })
          )
        );
      }

      return { message: 'Import successful', imported: result.entries.length, errors: result.errors };
    });

    // Toggl Sync Route
    protectedRoutes.post<{ Querystring: { force: string }, Body: { startDate?: string, endDate?: string } }>('/sync/toggl', async (req, reply) => {
        const force = req.query.force === 'true';
        const { startDate, endDate } = req.body || {};

        const provider = await ProviderFactory.getProvider('TOGGL', prisma);

        try {
            const result = await provider.sync({
              forceRefresh: force,
              customStart: startDate,
              customEnd: endDate
            });
            return result;
        } catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: (error as Error).message });
        }
    });

    // Tempo Sync Route
    protectedRoutes.post<{ Querystring: { force: string }, Body: { startDate?: string, endDate?: string } }>('/sync/tempo', async (req, reply) => {
        const force = req.query.force === 'true';
        const { startDate, endDate } = req.body || {};

        const provider = await ProviderFactory.getProvider('TEMPO', prisma);

        try {
            const result = await provider.sync({
              forceRefresh: force,
              customStart: startDate,
              customEnd: endDate
            });
            return result;
        } catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: (error as Error).message });
        }
    });

    // Clockify Sync Route
    protectedRoutes.post<{ Querystring: { force: string }, Body: { startDate?: string, endDate?: string } }>('/sync/clockify', async (req, reply) => {
        const force = req.query.force === 'true';
        const { startDate, endDate } = req.body || {};

        const provider = await ProviderFactory.getProvider('CLOCKIFY', prisma);

        try {
            const result = await provider.sync({
              forceRefresh: force,
              customStart: startDate,
              customEnd: endDate
            });
            return result;
        } catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: (error as Error).message });
        }
    });

    // Eintrag löschen
    protectedRoutes.delete<{ Params: { id: string } }>('/entries/:id', async (req, reply) => {
      const { id } = req.params;
      try {
        const row = await prisma.timeEntry.findUnique({ where: { id }, select: { source: true } });
        if (row?.source === 'DESKTOP') return reply.code(409).send({ error: DESKTOP_LOCKED_MESSAGE });
        await prisma.timeEntry.delete({
          where: { id },
        });
        return { success: true };
      } catch (error) {
        req.log.error(error);
        return reply.code(500).send({ error: 'Could not delete entry' });
      }
    });

    // Mehrere Einträge löschen (Bulk Delete)
    protectedRoutes.post('/entries/bulk-delete', async (req, reply) => {
      const { ids } = req.body as { ids: string[] };
      if (!ids?.length) return reply.code(400).send({ error: 'No IDs provided' });

      try {
        const locked = await prisma.timeEntry.count({ where: { id: { in: ids }, source: 'DESKTOP' } });
        if (locked > 0) return reply.code(409).send({ error: DESKTOP_LOCKED_MESSAGE });
        const result = await prisma.timeEntry.deleteMany({
          where: { id: { in: ids } },
        });
        return { success: true, deleted: result.count };
      } catch (error) {
        req.log.error(error);
        return reply.code(500).send({ error: 'Could not delete entries' });
      }
    });

    // Eintrag aktualisieren
    protectedRoutes.put<{ Params: { id: string }; Body: { date: string; duration: number; project: string; description: string; source: string; startTime?: string; endTime?: string; timezone?: string } }>('/entries/:id', async (req, reply) => {
      const { id } = req.params;
      const { date, duration, project, description, source, startTime, endTime, timezone } = req.body;

      try {
        // A booking is changed only in VTT Desktop, and no row becomes one by hand.
        const row = await prisma.timeEntry.findUnique({ where: { id }, select: { source: true } });
        if (row?.source === 'DESKTOP') return reply.code(409).send({ error: DESKTOP_LOCKED_MESSAGE });
        if (source === 'DESKTOP') return reply.code(400).send({ error: DESKTOP_SOURCE_MESSAGE });

        // For manual entries, recalculate duration if start/end times are provided
        let finalDuration = parseFloat(duration.toString());
        let dateTime = new Date(date);

        if (source === 'MANUAL' && startTime && endTime) {
          // Recalculate duration from times
          const [startHour, startMin] = startTime.split(':').map(Number);
          const [endHour, endMin] = endTime.split(':').map(Number);
          const startMinutes = startHour * 60 + startMin;
          const endMinutes = endHour * 60 + endMin;
          finalDuration = (endMinutes - startMinutes) / 60;

          // Convert local time to UTC using the provided timezone
          const tz = timezone || 'UTC';
          const localDateTime = `${date}T${startTime}:00`;
          dateTime = fromZonedTime(localDateTime, tz);
        }

        const updated = await prisma.timeEntry.update({
          where: { id },
          data: {
            date: dateTime,
            duration: finalDuration,
            project,
            description,
            source,
            startTime: startTime || null,
            endTime: endTime || null
          },
        });
        return updated;
      } catch (error) {
        req.log.error(error);
        return reply.code(500).send({ error: 'Could not update entry' });
      }
    });

    // Create manual entry
    protectedRoutes.post('/entries', async (req, reply) => {
      if ((req.body as { source?: unknown } | null)?.source === 'DESKTOP') {
        return reply.code(400).send({ error: DESKTOP_SOURCE_MESSAGE });
      }
      try {
        // Validate request body
        const validatedData = createTimeEntrySchema.parse(req.body);

        // Calculate duration from start and end times
        const duration = calculateDuration(validatedData.startTime, validatedData.endTime);

        // Generate unique external ID
        const externalId = generateManualExternalId();

        // Combine date and start time in the user's timezone, then convert to UTC
        const timezone = validatedData.timezone || 'UTC';
        const localDateTime = `${validatedData.date}T${validatedData.startTime}:00`;
        const dateTime = fromZonedTime(localDateTime, timezone);

        // Create entry in database
        const entry = await prisma.timeEntry.create({
          data: {
            source: 'MANUAL',
            externalId,
            date: dateTime,
            duration,
            project: validatedData.project || null,
            description: validatedData.description || null,
            startTime: validatedData.startTime,
            endTime: validatedData.endTime
          }
        });

        return reply.code(201).send(entry);
      } catch (error: any) {
        if (error.name === 'ZodError') {
          return reply.code(400).send({
            error: 'Validation failed',
            details: error.errors
          });
        }
        req.log.error(error);
        return reply.code(500).send({ error: 'Could not create entry' });
      }
    });

  }, { prefix: '/api' });

  return app;
}
