import { timingSafeEqual } from 'node:crypto';
import fp from 'fastify-plugin';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Prisma, PrismaClient } from '@prisma/client';
import { TOKEN_FORMAT, hashToken } from '../services/device.service';

/** The device of an authenticated desktop request. */
export interface AuthenticatedDevice {
  measurementsOnly?: true;
  id: string;
  name: string;
}

/** The local device id of a Mac: 1 to 64 characters of A-Z, a-z, 0-9, _ and -. */
export const MAC_ID_FORMAT = /^[A-Za-z0-9_-]{1,64}$/;

/** lastSeenAt is written at most once per this interval per device. */
const LAST_SEEN_INTERVAL_MS = 60_000;

const BEARER = /^Bearer[ \t]+(\S+)[ \t]*$/i;

function refuse(reply: FastifyReply, status: 400 | 401 | 403, error: string, message: string) {
  return reply.code(status).send({ error, message });
}

/** The plain token of the Authorization header if it has the device token format, else null. */
function bearerDeviceToken(header: string | undefined): string | null {
  if (typeof header !== 'string') return null;
  const match = BEARER.exec(header);
  if (!match || !TOKEN_FORMAT.test(match[1])) return null;
  return match[1];
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Device token authentication for the desktop endpoints (`/api/desktop/*`).
 * Decorates `fastify.authenticateDevice`, an onRequest hook that accepts only
 * `Authorization: Bearer vttd_...` plus `X-VTT-Mac-Id`, and sets `request.device`.
 * A JWT is never accepted here; the JWT hook never accepts a device token.
 */
export default fp(async (fastify: FastifyInstance, opts: { prisma: PrismaClient }) => {
  const { prisma } = opts;

  fastify.decorateRequest('device', null);

  fastify.decorate('authenticateDevice', async (request: FastifyRequest, reply: FastifyReply) => {
    // 1. The token, before anything else: an unauthenticated caller learns nothing
    //    about Mac ids. A value without the device token format never reaches the database.
    const token = bearerDeviceToken(request.headers.authorization);
    if (token === null) {
      return refuse(reply, 401, 'unauthorized', 'A device token is required');
    }

    const hash = hashToken(token);
    const row = await prisma.deviceToken.findUnique({
      where: { tokenHash: hash },
      select: { tokenHash: true, revokedAt: true, device: { select: { id: true, name: true, macId: true, lastSeenAt: true, measurementsOnly: true } } },
    });
    // The exact lookup already compared the hashes; the constant-time check is a second guard.
    if (
      !row ||
      row.revokedAt !== null ||
      !timingSafeEqual(Buffer.from(row.tokenHash, 'utf8'), Buffer.from(hash, 'utf8'))
    ) {
      return refuse(reply, 401, 'unauthorized', 'The device token is unknown or revoked');
    }
    const device = row.device;

    // 2. The Mac id.
    const macId = request.headers['x-vtt-mac-id'];
    if (typeof macId !== 'string' || !MAC_ID_FORMAT.test(macId)) {
      return refuse(
        reply,
        400,
        'validation',
        'X-VTT-Mac-Id must have 1 to 64 characters (A-Z, a-z, 0-9, _ and -)'
      );
    }

    // 3. Bind the Mac id on the first request. The conditional update lets exactly
    //    one of two concurrent first requests win; the unique index keeps a Mac id
    //    bound to one device only.
    let boundMacId = device.macId;
    let macTakenByOtherDevice = false;
    if (boundMacId === null) {
      try {
        await prisma.device.updateMany({ where: { id: device.id, macId: null }, data: { macId } });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        macTakenByOtherDevice = true;
      }
      const current = await prisma.device.findUnique({ where: { id: device.id }, select: { macId: true } });
      boundMacId = current?.macId ?? null;
    }
    if (boundMacId !== macId) {
      const message =
        macTakenByOtherDevice && boundMacId === null
          ? 'This Mac is already connected as another device. Use New token on that device instead.'
          : 'This device token belongs to another Mac';
      return refuse(reply, 403, 'mac_mismatch', message);
    }

    // 4. Last seen, at most once per minute per device. Best effort: a failed
    //    write is logged (without the request or its headers) and the request goes on.
    const now = Date.now();
    if (device.lastSeenAt === null || now - device.lastSeenAt.getTime() >= LAST_SEEN_INTERVAL_MS) {
      try {
        await prisma.device.updateMany({
          where: {
            id: device.id,
            OR: [{ lastSeenAt: null }, { lastSeenAt: { lte: new Date(now - LAST_SEEN_INTERVAL_MS) } }],
          },
          data: { lastSeenAt: new Date(now) },
        });
      } catch (error) {
        request.log.warn(
          { deviceId: device.id, error: error instanceof Error ? error.message : String(error) },
          'could not write lastSeenAt'
        );
      }
    }

    request.device = { id: device.id, name: device.name };
    if (device.measurementsOnly) request.device.measurementsOnly = true;
  });
});

/** The device of a request that passed authenticateDevice. */
export function deviceOf(request: FastifyRequest): AuthenticatedDevice {
  if (!request.device) throw new Error('authenticateDevice did not run for this route');
  return request.device;
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticateDevice: (request: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply | void>;
  }
  interface FastifyRequest {
    /** Set by authenticateDevice; null on every other route. */
    device: AuthenticatedDevice | null;
  }
}
