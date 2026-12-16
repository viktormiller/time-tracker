import { FastifyError, FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { measurementUpload, hideMeasurement, isHide } from '../services/measurement-upload.service';
import { deviceOf } from '../plugins/device-auth';
import { readDesktopCatalog } from '../services/catalog.service';
import { listBookingChanges, putBooking, undoSkip } from '../services/desktop-booking.service';
import { DesktopError, listChanges, listPeers, putSessionVersion } from '../services/desktop-sync.service';
import { listReviewEntries } from '../services/desktop-entries.service';
import { parseBookingId, parseBookingPut, parseEntriesQuery } from '../schemas/booking.schema';
import {
  DESKTOP_BODY_LIMIT,
  parseCatalogSince,
  parseChangesQuery,
  parsePutVersion,
} from '../schemas/desktop.schema';

/**
 * Fixed messages for Fastify's own client errors. The original messages are not
 * passed on: a JSON parse error, for example, quotes the start of the body.
 */
const CLIENT_ERROR_MESSAGES: Record<string, string> = {
  FST_ERR_CTP_BODY_TOO_LARGE: 'The body must be at most 1 MB',
  FST_ERR_CTP_INVALID_MEDIA_TYPE: 'The body must be JSON (Content-Type: application/json)',
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: 'Content-Length does not match the body',
};

function clientErrorMessage(error: FastifyError): string {
  if (error.code && CLIENT_ERROR_MESSAGES[error.code]) return CLIENT_ERROR_MESSAGES[error.code];
  if (error instanceof SyntaxError) return 'The body is not valid JSON';
  if (error.validation) return 'The request does not match the expected format';
  return 'The request is invalid';
}

/**
 * The desktop sync endpoints (`/api/desktop/*`) of the shared contract. Only
 * device tokens are accepted here (authenticateDevice); every error answers
 * `{"error": "<code>", "message": "<text>"}`.
 */
export default async function desktopRoutes(fastify: FastifyInstance, opts: { prisma: PrismaClient }) {
  const { prisma } = opts;

  fastify.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof DesktopError) {
      return reply.code(error.statusCode).send({ ...error.extra, error: error.code, message: error.message });
    }
    const status = error.statusCode ?? 500;
    if (error.validation || (status >= 400 && status < 500)) {
      return reply.code(400).send({ error: 'validation', message: clientErrorMessage(error) });
    }
    request.log.error({ err: error }, 'desktop request failed');
    return reply.code(500).send({ error: 'server_error', message: 'An unexpected error occurred' });
  });

  // An empty body with Content-Type: application/json counts as no body (the
  // undo route takes none); routes that need a body refuse the missing one.
  const parseJson = fastify.getDefaultJsonParser('error', 'error');
  fastify.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') return done(null, undefined);
    parseJson(request, body as string, done);
  });

  fastify.addHook('onRequest', fastify.authenticateDevice);
  fastify.addHook('onRequest', async (request, reply) => {
    if (!deviceOf(request).measurementsOnly) return;
    const route = request.routeOptions.url;
    if (request.method === 'GET' && route === '/api/desktop/me') return;
    if (request.method === 'PUT' && route === '/api/desktop/sessions/:id/versions/:version') return;
    return reply.code(403).send({ error: 'restricted_device', message: 'Measurements only' });
  });

  fastify.setNotFoundHandler((request, reply) =>
    reply.code(404).send({ error: 'not_found', message: 'There is no desktop endpoint at this path' })
  );

  fastify.get('/me', async (request) => ({
    device: deviceOf(request),
    server_time: new Date().toISOString(),
  }));

  fastify.get<{ Querystring: Record<string, unknown> }>('/catalog', async (request, reply) => {
    const since = parseCatalogSince(request.query);
    const catalog = await readDesktopCatalog(prisma);
    if (since !== undefined && since === BigInt(catalog.version)) {
      return reply.code(304).send();
    }
    return catalog;
  });

  fastify.put<{ Params: { id: string; version: string } }>(
    '/sessions/:id/versions/:version',
    { bodyLimit: DESKTOP_BODY_LIMIT },
    async (request) => {
      const device = deviceOf(request);
      if (device.measurementsOnly) {
        if (isHide(request.body)) return hideMeasurement(prisma, device.id, request.params);
        measurementUpload(request.body);
      }
      const input = parsePutVersion(request.params, request.body);
      return putSessionVersion(prisma, device.id, input);
    }
  );

  fastify.put<{ Params: { id: string } }>('/bookings/:id', { bodyLimit: DESKTOP_BODY_LIMIT }, async (request, reply) => {
    const input = parseBookingPut(request.params, request.body);
    const { status, receipt } = await putBooking(prisma, deviceOf(request).id, input);
    return reply.code(status).send(receipt);
  });

  fastify.get<{ Querystring: Record<string, unknown> }>('/bookings/changes', async (request) => {
    const { after, limit } = parseChangesQuery(request.query);
    return listBookingChanges(prisma, after, limit);
  });

  fastify.post<{ Params: { id: string } }>('/bookings/:id/undo', async (request) =>
    undoSkip(prisma, parseBookingId(request.params.id))
  );

  fastify.get<{ Querystring: Record<string, unknown> }>('/entries', async (request) => {
    const { start, end, tz } = parseEntriesQuery(request.query);
    const entries = await listReviewEntries(prisma, { start, end, tz });
    return { entries, server_time: new Date().toISOString() };
  });

  fastify.get<{ Querystring: Record<string, unknown> }>('/changes', async (request) => {
    const { after, limit } = parseChangesQuery(request.query);
    const deviceId = deviceOf(request).id;
    const { changes, next } = await listChanges(prisma, deviceId, after, limit);
    const devices = await listPeers(prisma, deviceId);
    return { changes, next, devices, server_time: new Date().toISOString() };
  });
}
