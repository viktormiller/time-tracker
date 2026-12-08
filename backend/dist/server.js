"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const provider_factory_1 = require("./providers/provider.factory");
const fastify_1 = __importDefault(require("fastify"));
const multipart_1 = __importDefault(require("@fastify/multipart"));
const cors_1 = __importDefault(require("@fastify/cors"));
const client_1 = require("@prisma/client");
const toggl_csv_adapter_1 = require("./adapters/toggl-csv.adapter");
const tempo_csv_adapter_1 = require("./adapters/tempo-csv.adapter");
const clockify_csv_adapter_1 = require("./adapters/clockify-csv.adapter");
const auth_1 = __importDefault(require("./plugins/auth"));
const session_1 = __importDefault(require("./plugins/session"));
const security_1 = __importDefault(require("./plugins/security"));
const provider_credentials_routes_1 = require("./routes/provider-credentials.routes");
const provider_credentials_1 = require("./services/provider-credentials");
const auth_routes_1 = __importDefault(require("./routes/auth.routes"));
const export_routes_1 = __importDefault(require("./routes/export.routes"));
const summary_routes_1 = __importDefault(require("./routes/summary.routes"));
const estimate_routes_1 = require("./routes/estimate.routes");
const utility_routes_1 = require("./routes/utility.routes");
const time_entry_schema_1 = require("./schemas/time-entry.schema");
const date_fns_tz_1 = require("date-fns-tz");
const prisma = new client_1.PrismaClient();
// trustProxy: rate limiting keys on the real client IP from X-Forwarded-For
// (set by nginx) instead of lumping all visitors into the proxy's bucket
const app = (0, fastify_1.default)({
    logger: { redact: ['req.body.token', 'req.headers.authorization', 'req.headers.cookie'] },
    trustProxy: true
});
// Register plugins
app.register(cors_1.default, {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true // Required for cookies
});
app.register(multipart_1.default);
// Security plugins
app.register(security_1.default);
app.register(auth_1.default);
app.register(session_1.default);
// --- Routes ---
// Health check endpoint (public, for Docker health checks)
app.get('/health', async (request, reply) => {
    try {
        await prisma.$queryRaw `SELECT 1`;
        return { status: 'healthy', timestamp: new Date().toISOString() };
    }
    catch (error) {
        reply.code(503).send({ status: 'unhealthy', error: 'Database connection failed' });
    }
});
// Auth routes (public - no authentication required)
app.register(auth_routes_1.default);
// Protected API routes (require authentication)
app.register(async (protectedRoutes) => {
    // Apply authentication to ALL routes in this plugin
    protectedRoutes.addHook('onRequest', app.authenticate);
    protectedRoutes.register(provider_credentials_routes_1.providerCredentialRoutes, { prisma });
    // Register export routes
    protectedRoutes.register(export_routes_1.default);
    // Register summary routes
    protectedRoutes.register(summary_routes_1.default);
    // Register estimate routes
    protectedRoutes.register(estimate_routes_1.estimateRoutes);
    // Register utility routes
    protectedRoutes.register(utility_routes_1.utilityRoutes);
    // Get Jira configuration for frontend
    protectedRoutes.get('/config/jira', async (request, reply) => {
        return {
            baseUrl: process.env.JIRA_BASE_URL || null,
            configured: !!process.env.JIRA_BASE_URL
        };
    });
    // Get provider status
    protectedRoutes.get('/providers/status', async (request, reply) => {
        const providers = await provider_factory_1.ProviderFactory.getAllProviders(prisma);
        const statuses = await Promise.all(providers.map(async (provider) => {
            const name = provider.getName();
            // Validate provider configuration
            const isValid = await provider.validate();
            // Get entry count from database
            const entryCount = await prisma.timeEntry.count({
                where: { source: name }
            });
            // Get last sync time (most recent entry's createdAt)
            const lastEntry = await prisma.timeEntry.findFirst({
                where: { source: name },
                orderBy: { createdAt: 'desc' },
                select: { createdAt: true }
            });
            return {
                name,
                configured: isValid,
                entryCount,
                lastSync: lastEntry?.createdAt || null
            };
        }));
        // Add manual entry status
        const manualCount = await prisma.timeEntry.count({
            where: { source: 'MANUAL' }
        });
        const lastManualEntry = await prisma.timeEntry.findFirst({
            where: { source: 'MANUAL' },
            orderBy: { createdAt: 'desc' },
            select: { createdAt: true }
        });
        statuses.push({
            name: 'MANUAL',
            configured: true,
            entryCount: manualCount,
            lastSync: lastManualEntry?.createdAt || null
        });
        return { providers: statuses };
    });
    // 1. Get Aggregated Stats (optionally limited to a date range)
    protectedRoutes.get('/stats', async (request, reply) => {
        const { from, to } = request.query;
        const where = {};
        if (from || to) {
            where.date = {};
            if (from)
                where.date.gte = new Date(`${from}T00:00:00.000Z`);
            if (to)
                where.date.lte = new Date(`${to}T23:59:59.999Z`);
        }
        const entries = await prisma.timeEntry.findMany({
            where,
            orderBy: { date: 'desc' }
        });
        return entries;
    });
    // Helper: detect CSV adapter from filename/content
    function detectAdapter(filename, fileContent) {
        if (filename.includes('toggl'))
            return new toggl_csv_adapter_1.TogglCsvAdapter();
        if (filename.includes('clockify'))
            return new clockify_csv_adapter_1.ClockifyCsvAdapter();
        if (filename.includes('report') && fileContent.includes('01/Dec'))
            return new tempo_csv_adapter_1.TempoCsvAdapter();
        if (fileContent.includes('Issue,Key'))
            return new tempo_csv_adapter_1.TempoCsvAdapter();
        throw new Error('Unknown CSV format. Please rename file to include "toggl", "clockify" or ensure Tempo format.');
    }
    // 2a. Upload Preview Endpoint
    protectedRoutes.post('/upload/preview', async (req, reply) => {
        const data = await req.file();
        if (!data) {
            return reply.code(400).send({ error: 'No file uploaded' });
        }
        const timezone = req.query.timezone;
        const buffer = await data.toBuffer();
        const fileContent = buffer.toString('utf-8');
        const filename = data.filename.toLowerCase();
        let adapter;
        try {
            adapter = detectAdapter(filename, fileContent);
        }
        catch (e) {
            return reply.code(400).send({ error: e.message });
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
    protectedRoutes.post('/upload', async (req, reply) => {
        const data = await req.file();
        if (!data) {
            return reply.code(400).send({ error: 'No file uploaded' });
        }
        const timezone = req.query.timezone;
        const buffer = await data.toBuffer();
        const fileContent = buffer.toString('utf-8');
        const filename = data.filename.toLowerCase();
        let adapter;
        try {
            adapter = detectAdapter(filename, fileContent);
        }
        catch (e) {
            return reply.code(400).send({ error: e.message });
        }
        const result = await adapter.parse(fileContent, timezone);
        if (result.errors.length > 0) {
            req.log.error(result.errors);
        }
        // Batch insert into Database
        let count = 0;
        for (const entry of result.entries) {
            const extId = entry.externalId || `FALLBACK_${entry.source}_${entry.date.getTime()}_${Math.random()}`;
            await prisma.timeEntry.upsert({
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
            });
            count++;
        }
        return { message: 'Import successful', imported: count, errors: result.errors };
    });
    // Toggl Sync Route
    protectedRoutes.post('/sync/toggl', async (req, reply) => {
        const force = req.query.force === 'true';
        const { startDate, endDate } = req.body || {};
        const provider = await provider_factory_1.ProviderFactory.getProvider('TOGGL', prisma);
        try {
            const result = await provider.sync({
                forceRefresh: force,
                customStart: startDate,
                customEnd: endDate
            });
            return result;
        }
        catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: error.message });
        }
    });
    // Tempo Sync Route
    protectedRoutes.post('/sync/tempo', async (req, reply) => {
        const force = req.query.force === 'true';
        const { startDate, endDate } = req.body || {};
        const provider = await provider_factory_1.ProviderFactory.getProvider('TEMPO', prisma);
        try {
            const result = await provider.sync({
                forceRefresh: force,
                customStart: startDate,
                customEnd: endDate
            });
            return result;
        }
        catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: error.message });
        }
    });
    // Clockify Sync Route
    protectedRoutes.post('/sync/clockify', async (req, reply) => {
        const force = req.query.force === 'true';
        const { startDate, endDate } = req.body || {};
        const provider = await provider_factory_1.ProviderFactory.getProvider('CLOCKIFY', prisma);
        try {
            const result = await provider.sync({
                forceRefresh: force,
                customStart: startDate,
                customEnd: endDate
            });
            return result;
        }
        catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: error.message });
        }
    });
    // Eintrag löschen
    protectedRoutes.delete('/entries/:id', async (req, reply) => {
        const { id } = req.params;
        try {
            await prisma.timeEntry.delete({
                where: { id },
            });
            return { success: true };
        }
        catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: 'Could not delete entry' });
        }
    });
    // Mehrere Einträge löschen (Bulk Delete)
    protectedRoutes.post('/entries/bulk-delete', async (req, reply) => {
        const { ids } = req.body;
        if (!ids?.length)
            return reply.code(400).send({ error: 'No IDs provided' });
        try {
            const result = await prisma.timeEntry.deleteMany({
                where: { id: { in: ids } },
            });
            return { success: true, deleted: result.count };
        }
        catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: 'Could not delete entries' });
        }
    });
    // Eintrag aktualisieren
    protectedRoutes.put('/entries/:id', async (req, reply) => {
        const { id } = req.params;
        const { date, duration, project, description, source, startTime, endTime, timezone } = req.body;
        try {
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
                dateTime = (0, date_fns_tz_1.fromZonedTime)(localDateTime, tz);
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
        }
        catch (error) {
            req.log.error(error);
            return reply.code(500).send({ error: 'Could not update entry' });
        }
    });
    // Create manual entry
    protectedRoutes.post('/entries', async (req, reply) => {
        try {
            // Validate request body
            const validatedData = time_entry_schema_1.createTimeEntrySchema.parse(req.body);
            // Calculate duration from start and end times
            const duration = (0, time_entry_schema_1.calculateDuration)(validatedData.startTime, validatedData.endTime);
            // Generate unique external ID
            const externalId = (0, time_entry_schema_1.generateManualExternalId)();
            // Combine date and start time in the user's timezone, then convert to UTC
            const timezone = validatedData.timezone || 'UTC';
            const localDateTime = `${validatedData.date}T${validatedData.startTime}:00`;
            const dateTime = (0, date_fns_tz_1.fromZonedTime)(localDateTime, timezone);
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
        }
        catch (error) {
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
// Start Server
const start = async () => {
    const port = Number(process.env.PORT) || 3000;
    try {
        await (0, provider_credentials_1.importLegacyCredentials)(prisma);
        await app.listen({ port, host: '0.0.0.0' });
        console.log(`Server running at http://localhost:${port}`);
    }
    catch (err) {
        app.log.error(err);
        process.exit(1);
    }
};
start();
