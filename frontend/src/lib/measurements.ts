import { allCatalog } from './catalog-filter';
import { buildDashboardMetrics, type DatePreset, type TimeEntry } from './dashboard-data';

export interface Measurement {
  day: string;
  id: string;
  project: string;
  projectKey: string;
  client: string;
  title: string;
  ticket: string;
  actor: 'human' | 'agent';
  ms: number;
  intervals: { start: number; end: number; reviewed?: true }[];
}

export function duration(ms: number) {
  const s = Math.round(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return Math.floor(s / 3600) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60);
}

export function sum(rows: Measurement[]) {
  return rows.reduce((total, row) => total + row.ms, 0);
}

export function groups(rows: Measurement[], key: (row: Measurement) => string) {
  const result = new Map<string, Measurement[]>();
  for (const row of rows) {
    const id = key(row);
    const group = result.get(id);
    if (group) group.push(row);
    else result.set(id, [row]);
  }
  return [...result.values()].sort((a, b) => sum(b) - sum(a));
}

export const projectKey = (r: Measurement) => JSON.stringify([r.client, r.projectKey || r.project]);

/** One calendar day. Like Desktop, take the union of the located ranges,
 * then add corrections without an exact position. Concurrent wall time and
 * the amount counted more than once differ when three or more timers run. */
export function overlap(rows: Measurement[]) {
  let unplacedMs = 0;
  const events = rows.flatMap(r => {
    const intervals = r.intervals.filter(i => i.end > i.start);
    unplacedMs += r.ms - intervals.reduce((n, i) => n + i.end - i.start, 0);
    return intervals.flatMap(({ start, end }) => [
      { at: start, id: r.id, change: 1 }, { at: end, id: r.id, change: -1 },
    ]);
  }).sort((a, b) => a.at - b.at || a.change - b.change);
  const active = new Map<string, number>();
  const ids = new Set<string>();
  const ranges: { start: number; end: number; ids: string[] }[] = [];
  let unionMs = 0;
  let before = 0;
  let ms = 0;
  for (const { at, id, change } of events) {
    if (active.size > 0) unionMs += at - before;
    if (active.size > 1 && at > before) {
      ms += at - before;
      for (const current of active.keys()) ids.add(current);
      ranges.push({ start: before, end: at, ids: [...active.keys()] });
    }
    const count = (active.get(id) ?? 0) + change;
    if (count > 0) active.set(id, count);
    else active.delete(id);
    before = at;
  }
  return { ms, ids, ranges, coverageMs: Math.max(0, unionMs + unplacedMs), unplacedMs };
}

/** Exclude only explicit VTT bookings, never infer a match from a ticket,
 * project or duration. Resolve claims before applying user filters. */
export function unbookedMeasurements(rows: Measurement[], entries: TimeEntry[]) {
  const claims = new Map<string, NonNullable<TimeEntry['desktopClaims']>>();
  for (const entry of entries) {
    if (entry.source !== 'DESKTOP') continue;
    for (const claim of entry.desktopClaims ?? []) {
      const list = claims.get(claim.sessionId) ?? [];
      list.push(claim);
      claims.set(claim.sessionId, list);
    }
  }
  const ambiguous = new Set<string>();
  if (!claims.size) return { rows, ambiguous };
  const remaining = groups(rows, r => r.id).flatMap(session => {
    const id = session[0].id;
    const booked = claims.get(id);
    if (!booked) return session;
    const claimed = booked.reduce((n, c) => n + c.ms, 0);
    if (claimed >= sum(session)) return [];
    // For a partial booking, cut the actual claimed intervals out of each
    // local day. Never spread a correction across days or fill a pause.
    const pieces = booked.flatMap(c => c.pieces);
    const rest = session.map(row => {
      const intervals = pieces.reduce((parts, piece) => parts.flatMap(i => {
        if (i.end <= piece.start || piece.end <= i.start) return [i];
        return [
          ...(i.start < piece.start ? [{ ...i, end: piece.start }] : []),
          ...(i.end > piece.end ? [{ ...i, start: piece.end }] : []),
        ];
      }), row.intervals);
      const length = (items: Measurement['intervals']) => items.reduce((n, i) => n + i.end - i.start, 0);
      return { ...row, intervals, ms: row.ms - length(row.intervals) + length(intervals) };
    });
    if (sum(session) - sum(rest) !== claimed || rest.some(r => r.ms < 0)) {
      ambiguous.add(id);
      return [];
    }
    return rest.filter(r => r.ms > 0);
  });
  return { rows: remaining, ambiguous };
}

export function measurementChart(rows: Measurement[], range: { start: Date; end: Date }, preset: DatePreset, timezone: string) {
  const { chartData, aggregatedData, averageWindow } =
    buildDashboardMetrics([], range, preset, [], allCatalog, timezone, new Date(), rows);
  return { chartData, aggregatedData, averageWindow };
}

export function summarizeDays(shown: Measurement[]) {
  return groups(shown, r => r.day)
    .sort((a, b) => b[0].day.localeCompare(a[0].day))
    .map(rows => ({ day: rows[0].day, rows, collisions: overlap(rows) }));
}

export function periodFormatter(timezone: string) {
  const time = new Intl.DateTimeFormat('de-DE', { timeZone: timezone, timeStyle: 'medium', hourCycle: 'h23' });
  return (start: number, end: number) =>
    time.format(Math.round(start / 1000) * 1000) + ' – ' + time.format(Math.round(end / 1000) * 1000);
}
