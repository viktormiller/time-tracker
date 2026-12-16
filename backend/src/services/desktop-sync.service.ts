import { Prisma, PrismaClient } from '@prisma/client';
import type { PutVersionInput } from '../schemas/desktop.schema';

/**
 * Key of the transaction-level advisory lock every accepted desktop write takes
 * before it draws a change number. Holding it until commit makes change numbers
 * commit in order, so a reader paging by change number never skips a change
 * that commits later with a lower number.
 */
export const DESKTOP_CHANGE_LOCK_KEY = 7_667_840_501;

export type DesktopErrorCode =
  | 'validation'
  | 'not_owner'
  | 'version_conflict'
  | 'unknown_project'
  | 'booked_in_tempo'
  | 'booking_conflict'
  | 'booking_refused'
  | 'not_found'
  | 'not_a_skip';

export class DesktopError extends Error {
  constructor(
    public readonly statusCode: 400 | 403 | 404 | 409,
    public readonly code: DesktopErrorCode,
    message: string,
    /** Further fields of the error answer (`booking_refused` lists its sessions here). */
    public readonly extra?: Record<string, unknown>
  ) {
    super(message);
  }
}

/** The answer of a stored session version (the same on every retry). */
export interface PutVersionResult {
  session_id: string;
  version: number;
  change: number;
}

/** One entry of the changes endpoint. */
export interface DesktopChange {
  session_id: string;
  device: { id: string; name: string };
  version: number;
  change: number;
  as_of: string;
  received_at: string;
  session: Prisma.JsonValue;
}

/** JSON text with object keys sorted at every level; arrays keep their order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonicalJson(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function samePayload(input: PutVersionInput, stored: { asOf: Date; payload: Prisma.JsonValue }): boolean {
  return input.asOf.getTime() === stored.asOf.getTime() && canonicalJson(input.session) === canonicalJson(stored.payload);
}

function answer(sessionId: string, version: number, change: bigint): PutVersionResult {
  return { session_id: sessionId, version, change: Number(change) };
}

/** The catalog project id of the session, or null when the project is unknown to VTT. */
async function catalogProjectId(tx: Prisma.TransactionClient, projectRef: string | null): Promise<string | null> {
  if (projectRef === null) return null;
  const project = await tx.project.findUnique({ where: { id: projectRef }, select: { id: true } });
  return project?.id ?? null;
}

/**
 * Stores one version of a desktop session for its owner device.
 * - First version of a session: the device becomes its owner.
 * - Another device: 403 not_owner.
 * - A version already stored: the stored answer when the payload is equal, else 409 version_conflict.
 * - A version below the newest: kept in history with change null; the session stays as it is.
 * - A newer version: a new change number; the session takes its state.
 */
export async function putSessionVersion(
  prisma: PrismaClient,
  deviceId: string,
  input: PutVersionInput
): Promise<PutVersionResult> {
  const { sessionId, version } = input;
  const payload = input.session as Prisma.InputJsonObject;

  return prisma.$transaction(
    async (tx) => {
      // Serializes all desktop writes until commit (see DESKTOP_CHANGE_LOCK_KEY).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DESKTOP_CHANGE_LOCK_KEY}::bigint)`;

      const current = await tx.desktopSession.findUnique({
        where: { id: sessionId },
        select: { deviceId: true, version: true, change: true },
      });
      if (current && current.deviceId !== deviceId) {
        throw new DesktopError(403, 'not_owner', 'This session belongs to another device');
      }

      if (current) {
        const stored = await tx.desktopSessionVersion.findUnique({
          where: { sessionId_version: { sessionId, version } },
          select: { asOf: true, payload: true, change: true },
        });
        if (stored) {
          if (!samePayload(input, stored)) {
            throw new DesktopError(409, 'version_conflict', 'This version of the session was stored with another payload');
          }
          // An older version has no change of its own: it answers with the newest one.
          return answer(sessionId, version, stored.change ?? current.change);
        }
      }

      const receivedAt = new Date();
      if (current && version < current.version) {
        await tx.desktopSessionVersion.create({
          data: { sessionId, version, payload, asOf: input.asOf, receivedAt, change: null },
        });
        return answer(sessionId, version, current.change);
      }

      const [{ change }] = await tx.$queryRaw<Array<{ change: bigint }>>`
        SELECT nextval('desktop_change_seq') AS change`;
      const fields = {
        version,
        change,
        state: input.state,
        actorName: input.actorName,
        actorKind: input.actorKind,
        projectId: await catalogProjectId(tx, input.projectRef),
        startedAt: input.startedAt,
        stoppedAt: input.stoppedAt,
        deletedAt: input.deletedAt,
        totalMs: input.totalMs,
        asOf: input.asOf,
        payload,
      };
      if (current) {
        await tx.desktopSession.update({ where: { id: sessionId }, data: fields });
      } else {
        await tx.desktopSession.create({ data: { id: sessionId, deviceId, ...fields } });
      }
      await tx.desktopSessionVersion.create({
        data: { sessionId, version, payload, asOf: input.asOf, receivedAt, change },
      });
      return answer(sessionId, version, change);
    },
    // Writers queue on the advisory lock; give them time instead of failing.
    { maxWait: 10_000, timeout: 30_000 }
  );
}

/** One other device as the changes endpoint lists it. */
export interface DesktopPeer {
  id: string;
  name: string;
  last_seen_at: string | null;
}

/**
 * Sessions owned by other devices than `deviceId` whose change is above `after`,
 * oldest change first. Each session appears once, with its newest state: a
 * session changed again moves to its new change number, so a reader paging by
 * change number still skips nothing.
 */
export async function listChanges(
  prisma: PrismaClient,
  deviceId: string,
  after: bigint,
  limit: number
): Promise<{ changes: DesktopChange[]; next: number }> {
  const rows = await prisma.desktopSession.findMany({
    where: { change: { gt: after }, deviceId: { not: deviceId }, device: { measurementsOnly: false } },
    orderBy: { change: 'asc' },
    take: limit,
    select: {
      id: true,
      version: true,
      change: true,
      asOf: true,
      payload: true,
      device: { select: { id: true, name: true } },
      // the stored version that made the newest change
      versions: { where: { change: { not: null } }, orderBy: { change: 'desc' }, take: 1, select: { receivedAt: true } },
    },
  });
  const changes = rows.map((row) => ({
    session_id: row.id,
    device: { id: row.device.id, name: row.device.name },
    version: row.version,
    change: Number(row.change),
    as_of: row.asOf.toISOString(),
    received_at: row.versions[0].receivedAt.toISOString(),
    session: row.payload,
  }));
  const next = changes.length > 0 ? changes[changes.length - 1].change : Number(after);
  return { changes, next };
}

/** Every device except `deviceId`, by name, with the time of its last desktop request. */
export async function listPeers(prisma: PrismaClient, deviceId: string): Promise<DesktopPeer[]> {
  const devices = await prisma.device.findMany({
    where: { id: { not: deviceId } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, lastSeenAt: true },
  });
  return devices.map((d) => ({
    id: d.id,
    name: d.name,
    last_seen_at: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
  }));
}
