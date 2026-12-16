import { Prisma, PrismaClient } from '@prisma/client';
import type { BookingClaimInput, BookingInput } from '../schemas/booking.schema';
import { canonicalJson, DESKTOP_CHANGE_LOCK_KEY, DesktopError } from './desktop-sync.service';

/** Owner answer (409) for an edit or delete of a DESKTOP time entry. */
export const DESKTOP_LOCKED_MESSAGE = 'Dieser Eintrag wurde in VTT Desktop gebucht und kann hier nicht geändert oder gelöscht werden.';

/** Owner answer (400) for an attempt to create a DESKTOP time entry by hand. */
export const DESKTOP_SOURCE_MESSAGE = 'Einträge aus VTT Desktop entstehen nur durch eine Buchung in VTT Desktop.';

/** The answer of a stored booking or skip (the same on every retry with an equal body). */
export interface BookingReceipt {
  booking_id: string;
  kind: 'booking' | 'skip';
  time_entry_id: string | null;
  day: string;
  timezone: string;
  duration_ms: number;
  change: number;
  created_at: string;
}

export type RefusalReason = 'unknown' | 'deleted' | 'not_stopped' | 'changed' | 'already_claimed' | 'over_total';

/** One failing claim of a refused booking. */
export interface RefusedSession {
  session_id: string;
  reason: RefusalReason;
  /** The booking or skip that holds an overlapping claim (only for already_claimed). */
  booking_id?: string;
}

const MS_PER_HOUR = 3_600_000;

function receiptOf(row: {
  id: string;
  kind: string;
  timeEntryId: string | null;
  day: Date;
  timezone: string;
  durationMs: bigint;
  change: bigint;
  createdAt: Date;
}): BookingReceipt {
  return {
    booking_id: row.id,
    kind: row.kind as 'booking' | 'skip',
    time_entry_id: row.timeEntryId,
    // a DATE column comes back as UTC midnight of the day
    day: row.day.toISOString().slice(0, 10),
    timezone: row.timezone,
    duration_ms: Number(row.durationMs),
    change: Number(row.change),
    created_at: row.createdAt.toISOString(),
  };
}

const receiptFields = {
  id: true,
  kind: true,
  timeEntryId: true,
  day: true,
  timezone: true,
  durationMs: true,
  change: true,
  createdAt: true,
} as const;

/** Half-open ranges: pieces touching at a boundary do not overlap. */
function overlaps(a: { start: Date; end: Date }, b: { start: Date; end: Date }): boolean {
  return a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();
}

/**
 * The claims of the request that may not be stored, in request order, each with
 * its first failing reason. Locks the claimed sessions (in id order) until commit.
 */
async function refusedClaims(tx: Prisma.TransactionClient, claims: BookingClaimInput[]): Promise<RefusedSession[]> {
  const ids = claims.map((c) => c.sessionId);
  const sessions = await tx.$queryRaw<Array<{ id: string; state: string; version: number; totalMs: bigint; deletedAt: Date | null }>>`
    SELECT id, state, version, "totalMs", "deletedAt" FROM "DesktopSession"
    WHERE id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`;
  const sessionById = new Map(sessions.map((s) => [s.id, s]));

  // Active claims: of a booking, or of a skip not undone. Oldest booking first,
  // so already_claimed names the earliest booking that holds the time.
  const active = await tx.desktopClaim.findMany({
    where: {
      sessionId: { in: ids },
      booking: { OR: [{ kind: 'booking' }, { undoneAt: null }] },
    },
    orderBy: { booking: { change: 'asc' } },
    select: { sessionId: true, bookingId: true, ms: true, pieces: { select: { start: true, end: true } } },
  });

  const refused: RefusedSession[] = [];
  for (const claim of claims) {
    const session = sessionById.get(claim.sessionId);
    const failure = (reason: RefusalReason, bookingId?: string): RefusedSession =>
      bookingId === undefined
        ? { session_id: claim.sessionId, reason }
        : { session_id: claim.sessionId, reason, booking_id: bookingId };

    if (!session) {
      refused.push(failure('unknown'));
      continue;
    }
    if (session.deletedAt !== null) {
      refused.push(failure('deleted'));
      continue;
    }
    if (session.state !== 'stopped') {
      refused.push(failure('not_stopped'));
      continue;
    }
    if (session.version !== claim.sessionVersion) {
      refused.push(failure('changed'));
      continue;
    }
    const held = active.filter((a) => a.sessionId === claim.sessionId);
    const holder = held.find((a) => a.pieces.some((p) => claim.pieces.some((q) => overlaps(p, q))));
    if (holder) {
      refused.push(failure('already_claimed', holder.bookingId));
      continue;
    }
    const claimedMs = held.reduce((sum, a) => sum + a.ms, 0n);
    if (claimedMs + claim.ms > session.totalMs) {
      refused.push(failure('over_total'));
    }
  }
  return refused;
}

/**
 * Stores one booking or skip of `PUT /api/desktop/bookings/:id`, in the order of
 * checks the plan fixes: advisory lock, stored booking with this id (200 with
 * the stored receipt for an equal body, else 409 booking_conflict), project
 * (404 unknown_project, 409 booked_in_tempo for a booking), the claim guard
 * (409 booking_refused, nothing stored), then the booking with its claims and,
 * for a booking, its DESKTOP time entry (201).
 */
export async function putBooking(
  prisma: PrismaClient,
  deviceId: string,
  input: BookingInput
): Promise<{ status: 200 | 201; receipt: BookingReceipt }> {
  return prisma.$transaction(
    async (tx) => {
      // Serializes all desktop writes until commit (see DESKTOP_CHANGE_LOCK_KEY).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DESKTOP_CHANGE_LOCK_KEY}::bigint)`;

      const stored = await tx.desktopBooking.findUnique({
        where: { id: input.bookingId },
        select: { ...receiptFields, snapshot: true },
      });
      if (stored) {
        if (canonicalJson(input.body) !== canonicalJson(stored.snapshot)) {
          throw new DesktopError(409, 'booking_conflict', 'This booking was stored with another body');
        }
        return { status: 200 as const, receipt: receiptOf(stored) };
      }

      let project: { key: string; name: string; client: { bookedIn: string } } | null = null;
      if (input.projectId !== null) {
        project = await tx.project.findUnique({
          where: { id: input.projectId },
          select: { key: true, name: true, client: { select: { bookedIn: true } } },
        });
        if (!project) throw new DesktopError(404, 'unknown_project', 'The project is not in the catalog');
        if (input.kind === 'booking' && project.client.bookedIn === 'TEMPO') {
          throw new DesktopError(409, 'booked_in_tempo', "The project's client is booked in Tempo");
        }
      }

      const sessions = await refusedClaims(tx, input.claims);
      if (sessions.length > 0) {
        throw new DesktopError(409, 'booking_refused', 'The booking was refused; nothing was stored', { sessions });
      }

      // Drawn only now: a refused booking takes no change number.
      const [{ change }] = await tx.$queryRaw<Array<{ change: bigint }>>`
        SELECT nextval('desktop_change_seq') AS change`;

      let timeEntryId: string | null = null;
      if (input.kind === 'booking') {
        const entry = await tx.timeEntry.create({
          data: {
            source: 'DESKTOP',
            externalId: input.bookingId,
            date: input.firstStart!,
            duration: Number(input.durationMs) / MS_PER_HOUR,
            project: `${project!.key} - ${project!.name}`,
            description: input.description,
            startTime: null,
            endTime: null,
          },
          select: { id: true },
        });
        timeEntryId = entry.id;
      }

      const created = await tx.desktopBooking.create({
        data: {
          id: input.bookingId,
          deviceId,
          kind: input.kind,
          projectId: input.projectId,
          day: new Date(`${input.day}T00:00:00.000Z`),
          timezone: input.timezone,
          amountRule: input.amountRule,
          durationMs: input.durationMs,
          description: input.description,
          firstStart: input.firstStart,
          approvedAt: input.approvedAt,
          snapshot: input.body as Prisma.InputJsonObject,
          timeEntryId,
          change,
          claims: {
            create: input.claims.map((claim) => ({
              sessionId: claim.sessionId,
              sessionVersion: claim.sessionVersion,
              ms: claim.ms,
              pieces: { create: claim.pieces.map((p) => ({ start: p.start, end: p.end })) },
            })),
          },
        },
        select: receiptFields,
      });
      return { status: 201 as const, receipt: receiptOf(created) };
    },
    // Writers queue on the advisory lock; give them time instead of failing.
    { maxWait: 10_000, timeout: 30_000 }
  );
}

/**
 * Undoes a skip: sets `undoneAt` and a new change number in one update, so its
 * claims no longer hold their pieces. A retry returns the stored answer.
 */
export async function undoSkip(
  prisma: PrismaClient,
  bookingId: string
): Promise<{ booking_id: string; undone_at: string; change: number }> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${DESKTOP_CHANGE_LOCK_KEY}::bigint)`;

      const row = await tx.desktopBooking.findUnique({
        where: { id: bookingId },
        select: { kind: true, undoneAt: true, change: true },
      });
      if (!row) throw new DesktopError(404, 'not_found', 'There is no booking or skip with this id');
      if (row.kind !== 'skip') throw new DesktopError(409, 'not_a_skip', 'Only a skip can be undone');
      if (row.undoneAt) {
        return { booking_id: bookingId, undone_at: row.undoneAt.toISOString(), change: Number(row.change) };
      }

      const [{ change }] = await tx.$queryRaw<Array<{ change: bigint }>>`
        SELECT nextval('desktop_change_seq') AS change`;
      const updated = await tx.desktopBooking.update({
        where: { id: bookingId },
        data: { undoneAt: new Date(), change },
        select: { undoneAt: true, change: true },
      });
      return { booking_id: bookingId, undone_at: updated.undoneAt!.toISOString(), change: Number(updated.change) };
    },
    { maxWait: 10_000, timeout: 30_000 }
  );
}

/** One booking or skip of the bookings feed. */
export interface BookingChange {
  booking_id: string;
  kind: 'booking' | 'skip';
  device: { id: string; name: string };
  day: string;
  timezone: string;
  project_id: string | null;
  amount_rule: string | null;
  duration_ms: number;
  description: string;
  time_entry_id: string | null;
  created_at: string;
  undone_at: string | null;
  change: number;
  claims: Array<{
    session_id: string;
    session_version: number;
    ms: number;
    pieces: Array<{ start: string; end: string }>;
  }>;
}

/** The session ids of the stored request body's claims, in request order. */
function requestOrder(snapshot: Prisma.JsonValue): string[] {
  const claims = (snapshot as { claims?: Array<{ session_id?: unknown }> } | null)?.claims;
  return Array.isArray(claims) ? claims.map((c) => String(c.session_id)) : [];
}

/** Bookings and skips of every device (the caller's included) with `change > after`, ascending. */
export async function listBookingChanges(
  prisma: PrismaClient,
  after: bigint,
  limit: number
): Promise<{ bookings: BookingChange[]; next: number }> {
  const rows = await prisma.desktopBooking.findMany({
    where: { change: { gt: after } },
    orderBy: { change: 'asc' },
    take: limit,
    select: {
      id: true,
      kind: true,
      day: true,
      timezone: true,
      projectId: true,
      amountRule: true,
      durationMs: true,
      description: true,
      timeEntryId: true,
      createdAt: true,
      undoneAt: true,
      change: true,
      snapshot: true,
      device: { select: { id: true, name: true } },
      claims: {
        select: {
          sessionId: true,
          sessionVersion: true,
          ms: true,
          pieces: { orderBy: { start: 'asc' }, select: { start: true, end: true } },
        },
      },
    },
  });
  const bookings: BookingChange[] = rows.map((row) => {
    const order = requestOrder(row.snapshot);
    const position = (id: string) => order.indexOf(id);
    return {
      booking_id: row.id,
      kind: row.kind as 'booking' | 'skip',
      device: { id: row.device.id, name: row.device.name },
      day: row.day.toISOString().slice(0, 10),
      timezone: row.timezone,
      project_id: row.projectId,
      amount_rule: row.amountRule,
      duration_ms: Number(row.durationMs),
      description: row.description,
      time_entry_id: row.timeEntryId,
      created_at: row.createdAt.toISOString(),
      undone_at: row.undoneAt ? row.undoneAt.toISOString() : null,
      change: Number(row.change),
      claims: [...row.claims]
        .sort((a, b) => position(a.sessionId) - position(b.sessionId))
        .map((c) => ({
          session_id: c.sessionId,
          session_version: c.sessionVersion,
          ms: Number(c.ms),
          pieces: c.pieces.map((p) => ({ start: p.start.toISOString(), end: p.end.toISOString() })),
        })),
    };
  });
  const next = bookings.length > 0 ? bookings[bookings.length - 1].change : Number(after);
  return { bookings, next };
}
