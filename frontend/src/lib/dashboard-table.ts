import { sortAndFilterTableEntries, type ParsedTimeEntry, type SortDirection, type SortKey } from './dashboard-data';
import { groups, projectKey, sum, summarizeDays, type Measurement } from './measurements';
import { isLockedSource } from './sources';

function measurementRow(items: Measurement[], overlaps: Set<string>) {
  const first = items[0];
  return {
    items,
    overlaps,
    id: JSON.stringify([first.day, first.id]),
    localDateKey: first.day,
    dateMs: items.reduce((start, item) => Math.min(start, item.intervals[0]?.start ?? Infinity), Infinity),
    source: 'DESKTOP',
    client: first.client,
    project: first.project,
    description: [first.ticket, first.title].filter(Boolean).join(' '),
    duration: sum(items) / 3_600_000,
    externalIdNum: NaN,
    createdAtMs: 0,
  };
}

export type MeasurementRow = ReturnType<typeof measurementRow>;

/** One display list, with a separate, strictly booking-only selection. Never
 * turn a measurement into a TimeEntry, even if its ID matches a booking. */
export function buildDashboardTable(
  entries: readonly ParsedTimeEntry[], measurements: Measurement[], day: string | null,
  sort: { key: SortKey; direction: SortDirection }, grouped: boolean
) {
  const bookings = day ? entries.filter(e => e.localDateKey === day) : entries;
  const measured = day ? measurements.filter(m => m.day === day) : measurements;
  const days = summarizeDays(measured);
  const rows: (ParsedTimeEntry | MeasurementRow)[] = [...bookings];
  for (const { rows: items, collisions } of days) {
    const bundles = grouped
      ? groups(items, m => JSON.stringify([projectKey(m), m.ticket, m.ticket ? null : m.id]))
      : items.map(m => [m]);
    for (const bundle of bundles) rows.push(measurementRow(bundle, collisions.ids));
  }
  return {
    rows: sortAndFilterTableEntries(rows, null, sort),
    selectable: bookings.filter(e => !isLockedSource(e.source)).map(e => e.id),
    booked: bookings.reduce((total, entry) => total + entry.duration, 0),
    measuredMs: sum(measured),
    coverageMs: days.reduce((total, d) => total + d.collisions.coverageMs, 0),
    overlaps: days.filter(d => d.collisions.ms > 0),
  };
}
