import { buildDashboardMetrics, type DatePreset } from './dashboard-data';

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

/** Only reusable chart data leaves here. No preview row enters the ledger,
 * bulk selection, export, provider filters, or billable KPIs. The server
 * already allocated each share to a calendar day in the chosen time zone. */
export function measurementChart(rows: Measurement[], range: { start: Date; end: Date }, preset: DatePreset, timezone: string) {
  const points = rows.map(r => ({
    id: r.id, date: r.day + 'T00:00:00', createdAt: r.day + 'T00:00:00',
    project: r.project, description: r.title, source: 'DESKTOP', externalId: null,
    duration: r.ms / 3_600_000, desktopAgentMs: r.actor === 'agent' ? r.ms : 0,
  }));
  const { chartData, aggregatedData, averageWindow } =
    buildDashboardMetrics(points, range, preset, [], 'ALL', timezone);
  return { chartData, aggregatedData, averageWindow };
}
