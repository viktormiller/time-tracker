import { allCatalog, projectIdentity } from '../catalog-filter';
import { expect, test } from 'vitest';
import { buildDashboardMetrics, type TimeEntry } from '../dashboard-data';
import { unbookedMeasurements, type Measurement } from '../measurements';

const start = Date.parse('2026-12-15T15:00:00Z');
const hour = 3_600_000;
const now = new Date(start + hour);
const range = { start: new Date(2026, 11, 16), end: new Date(2026, 11, 16, 23, 59, 59) };
const row: Measurement = {
  day: '2026-12-16', id: 'one', actor: 'human', client: 'Example', project: 'Client only',
  projectKey: 'DEMO', title: 'Demo', ticket: 'TEST-1', ms: hour, intervals: [{ start, end: start + hour }],
};
const date = new Date(2026, 11, 16, 10).toISOString();
const booked: TimeEntry = { id: 'entry', source: 'TOGGL', project: 'Example', date,
  description: 'TEST-1', duration: 2, createdAt: date, externalId: null };
const run = (rows: Measurement[], excluded: string[] = [], project: string | null = null, entries = [booked]) =>
  buildDashboardMetrics(entries, range, 'CUSTOM', excluded, { client: null, project }, 'Asia/Seoul', now,
    unbookedMeasurements(rows, entries).rows);

test('overview stacks human and agent time on the booking and keeps both out of the ledger and export total', () => {
  const agent = { ...row, id: 'agent', actor: 'agent' as const, ms: hour / 2 };
  const data = run([row, agent]);
  expect(data.chartData).toMatchObject([{ dateStr: row.day, totalHours: 3.5, togglHours: 2,
    desktopPersonalHours: 1, desktopAgentHours: 0.5 }]);
  expect(data.measured).toMatchObject({ today: 1.5, week: 1.5, total: 1.5 });
  expect(data.filteredEntries.map(e => e.id)).toEqual([booked.id]);
  expect(data.scopedEntries).toHaveLength(1);
  expect(data.totalHoursFiltered).toBe(2);
});

test('overview respects source, project, calendar bounds, and days without any bookings', () => {
  const rows = [row, { ...row, id: 'other', day: '2026-12-15' }];
  expect(run(rows, ['DESKTOP']).measured).toEqual({ rows: [], total: 0, today: 0, week: 0 });
  expect(run(rows, [], projectIdentity(booked)).chartData[0].totalHours).toBe(2);
  const filtered = run(rows, [], projectIdentity(row));
  expect(filtered.filteredEntries).toEqual([]);
  expect(filtered.chartData[0].totalHours).toBe(1);
  expect(filtered.measured).toEqual({ rows: [row], total: 1, today: 1, week: 2 });
  expect(run(rows, ['TOGGL']).chartData[0].totalHours).toBe(1);
  const all = buildDashboardMetrics([], range, 'ALL', [], allCatalog, 'Asia/Seoul', now, rows);
  expect(all.chartData.map(d => d.totalHours)).toEqual([1, 1]);
});

const link = (ms: number, end = start + ms): TimeEntry => ({
  ...booked, source: 'DESKTOP', duration: 0.75,
  desktopClaims: [{ sessionId: row.id, ms, pieces: [{ start, end }] }],
});

test('an explicitly linked custom booking replaces its measured share even under a different project', () => {
  const claims = [link(hour)];
  const input = [row, { ...row, id: 'unrelated' }];
  expect(run(input, [], null, claims).chartData[0].totalHours).toBe(1.75);
  expect(run(input, [], projectIdentity(row), claims).measured.rows.map(r => r.id)).toEqual(['unrelated']);
  expect(input[0]).toEqual(row);
});

test('partial bookings cut exact pieces without losing the other day or mutating the standalone detail', () => {
  const next = { ...row, day: '2026-12-17', intervals: [{ start: start + 24 * hour, end: start + 25 * hour }] };
  const result = unbookedMeasurements([row, next], [link(hour / 2)]);
  expect(result.rows).toEqual([{ ...row, intervals: [{ start: start + hour / 2, end: start + hour }], ms: hour / 2 }, next]);
  expect(result.ambiguous.size).toBe(0);
  expect(row.intervals[0].start).toBe(start);
  expect(row.ms).toBe(hour);
});

test('an ambiguous partial correction stays out of the overview without inventing a placement', () => {
  const result = unbookedMeasurements([row], [link(hour / 2, start + hour)]);
  expect(result.rows).toEqual([]);
  expect([...result.ambiguous]).toEqual([row.id]);
});

test('daily and weekly comparisons include measurements from the comparison period only in the overview', () => {
  const history = { ...row, id: 'history', day: '2026-11-18' };
  expect(run([row, history]).dailyComparisonData.hours).toBe(1);
  expect(run([row, history]).weeklyComparisonData.hours).toBe(1);
  expect(run([row, history], ['DESKTOP']).dailyComparisonData.hours).toBe(0);
});

test('a customer and project constrain KPIs, chart and exports together even with identical project names', () => {
  const mapped = { ...booked, client: row.client, catalogProject: row.project, projectKey: row.projectKey };
  const entries = [mapped, { ...mapped, id: 'b', client: 'Other', projectKey: 'OTHER' }, booked];
  const measurements = [row, { ...row, client: 'Other', projectKey: 'OTHER' }];
  const filter = (client: string | null, project: string | null) =>
    buildDashboardMetrics(entries, range, 'CUSTOM', [], { client, project }, 'Asia/Seoul', now, measurements);
  for (const data of [filter(row.client, null), filter(null, projectIdentity(row))]) {
    expect(data.filteredEntries).toMatchObject([{ client: row.client, project: booked.project }]);
    expect(data.chartData[0].totalHours).toBe(3);
    expect(data.totalHoursFiltered).toBe(2);
    expect(data.measured.rows).toEqual([row]);
    expect(data.hoursToday + data.measured.today).toBe(3);
  }
  expect(filter('', null).filteredEntries).toMatchObject([booked]);
  expect(filter('', null).measured.rows).toEqual([]);
});

test('the chart and table use the selected zone on a month boundary', () => {
  const date = '2026-11-30T16:00:00.000Z';
  const data = buildDashboardMetrics([{ ...booked, date }],
    { start: new Date(2026, 11, 1), end: new Date(2026, 11, 1, 23, 59, 59) },
    'CUSTOM', [], allCatalog, 'Asia/Seoul', new Date(date), [{ ...row, day: '2026-12-01' }]);
  expect(data.filteredEntries[0].localDateKey).toBe('2026-12-01');
  expect(data.chartData).toMatchObject([{ dateStr: '2026-12-01', totalHours: 3 }]);
});
