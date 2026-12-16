import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { MAX_INT4, parseIsoTimestamp, validation } from '../schemas/desktop.schema';
import { DESKTOP_CHANGE_LOCK_KEY, DesktopError } from './desktop-sync.service';

const timestamp = z.string().refine(s => parseIsoTimestamp(s) !== null);
const interval = z.strictObject({ start: timestamp, end: timestamp, ms: z.number().int().nonnegative() });
const upload = z.strictObject({
  as_of: timestamp,
  session: z.strictObject({
    id: z.string(), actor: z.string(), actor_kind: z.enum(['human', 'agent']), state: z.literal('stopped'),
    title: z.string(), ticket_ref: z.string().nullable().optional(),
    project: z.strictObject({ id: z.null(), key: z.string(), name: z.string(), client_name: z.string() }).optional(),
    started_at: timestamp, stopped_at: timestamp, shown_start: timestamp.optional(), shown_end: timestamp.optional(),
    total_ms: z.number().int().nonnegative(), span: z.strictObject({ start: timestamp, end: timestamp }).optional(),
    intervals: z.array(interval),
    adjustments: z.array(z.strictObject({ from: timestamp, to: timestamp.nullable(), ms: z.number().int() })),
  }),
});

export function measurementUpload(body: unknown) {
  if (!upload.safeParse(body).success) throw validation('Expected a completed measurement without private fields');
}

export function isHide(body: unknown): boolean {
  return z.strictObject({ deleted: z.literal(true) }).safeParse(body).success;
}

/** The client supplies no session data on deletion. Only hide a projection
 * owned by this Mac. A retry must never hide a later restore. */
export async function hideMeasurement(prisma: PrismaClient, deviceId: string, params: { id: string; version: string }) {
  const { id } = params;
  const version = Number(params.version);
  if (!/^[1-9]\d{0,9}$/.test(params.version) || version > MAX_INT4) throw validation('Invalid version');
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DESKTOP_CHANGE_LOCK_KEY}::bigint)`;
    const row = await tx.desktopSession.findUnique({
      where: { id }, select: { deviceId: true, version: true, deletedAt: true, change: true },
    });
    if (!row || row.deviceId !== deviceId) throw new DesktopError(404, 'not_found', 'Unknown measurement');
    if (version === row.version && !row.deletedAt) throw new DesktopError(409, 'version_conflict', 'Version already in use');
    if (version <= row.version) return { session_id: id, version, change: Number(row.change) };
    const [{ change }] = await tx.$queryRaw<Array<{ change: bigint }>>`SELECT nextval('desktop_change_seq') AS change`;
    const now = new Date();
    const payload = { deleted: true };
    await tx.desktopSessionVersion.create({ data: { sessionId: id, version, change, asOf: now, payload } });
    await tx.desktopSession.update({ where: { id }, data: { version, change, asOf: now, deletedAt: now, payload } });
    return { session_id: id, version, change: Number(change) };
  });
}
