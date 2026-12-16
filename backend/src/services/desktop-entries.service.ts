import { PrismaClient } from '@prisma/client';
import { dayOf } from '../utils/booking-day';
import { IMPORT_SOURCES, matchValueFor } from './import-mapping.service';

/** One VTT time entry as the review shows it, with its catalog project when known. */
export interface ReviewEntry {
  id: string;
  source: string;
  day: string;
  date: string;
  duration_ms: number;
  project_text: string | null;
  description: string | null;
  project_id: string | null;
  booking_id: string | null;
}

/**
 * Every `TimeEntry` with `date` in `[start, end)`, oldest first. `project_id` is
 * the booking's project for DESKTOP rows and the project of the matching import
 * rule for TEMPO, TOGGL and CLOCKIFY rows; otherwise null.
 */
export async function listReviewEntries(
  prisma: PrismaClient,
  q: { start: Date; end: Date; tz: string }
): Promise<ReviewEntry[]> {
  const rows = await prisma.timeEntry.findMany({
    where: { date: { gte: q.start, lt: q.end } },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });
  const rules = await prisma.importMapping.findMany({
    where: { source: { in: [...IMPORT_SOURCES] } },
    select: { source: true, matchValue: true, projectId: true },
  });
  const desktopIds = rows.filter((r) => r.source === 'DESKTOP').map((r) => r.id);
  const bookings = desktopIds.length
    ? await prisma.desktopBooking.findMany({
        where: { timeEntryId: { in: desktopIds } },
        select: { id: true, projectId: true, timeEntryId: true },
      })
    : [];

  const ruleProject = new Map(rules.map((r) => [`${r.source}\u0000${r.matchValue}`, r.projectId]));
  const bookingOf = new Map(bookings.map((b) => [b.timeEntryId, b]));

  return rows.map((r) => {
    let projectId: string | null = null;
    let bookingId: string | null = null;
    if (r.source === 'DESKTOP') {
      const booking = bookingOf.get(r.id);
      projectId = booking?.projectId ?? null;
      bookingId = booking?.id ?? null;
    } else {
      const value = matchValueFor(r.source, r.project);
      if (value !== null) projectId = ruleProject.get(`${r.source}\u0000${value}`) ?? null;
    }
    return {
      id: r.id,
      source: r.source,
      day: dayOf(r.date, q.tz),
      date: r.date.toISOString(),
      duration_ms: Math.round(r.duration * 3_600_000),
      project_text: r.project,
      description: r.description,
      project_id: projectId,
      booking_id: bookingId,
    };
  });
}
