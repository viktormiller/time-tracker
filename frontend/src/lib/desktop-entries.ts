import { fromZonedTime } from 'date-fns-tz';
import { parseTimeEntries, type ParsedTimeEntry, type TimeEntry } from './dashboard-data';
import type { Measurement } from './measurements';

export function measurementEntries(rows: readonly Measurement[], timezone: string): ParsedTimeEntry[] {
  return rows.filter(row => row.ms > 0).map(row => {
    const dateMs = row.intervals[0]?.start ?? fromZonedTime(`${row.day}T12:00:00`, timezone).getTime();
    const date = new Date(dateMs).toISOString();
    return {
      id: `desktop:${row.id}:${row.day}`,
      source: 'DESKTOP',
      project: row.project,
      projectKey: row.projectKey,
      client: row.client,
      description: [row.ticket, row.title].filter(Boolean).join(' '),
      duration: row.ms / 3_600_000,
      desktopActor: row.actor,
      date,
      createdAt: date,
      externalId: null,
      dateMs,
      createdAtMs: dateMs,
      externalIdNum: Number.NaN,
      localDateKey: row.day,
    };
  });
}

export function combineEntries(
  ledger: readonly TimeEntry[],
  rows: readonly Measurement[],
  timezone: string
): ParsedTimeEntry[] {
  const entries = parseTimeEntries(ledger.filter(entry => entry.source !== 'DESKTOP'), timezone);
  // Newest first, like /api/stats. CSV and PDF export the list in this order.
  return entries.concat(measurementEntries(rows, timezone)).sort((a, b) => b.dateMs - a.dateMs);
}
