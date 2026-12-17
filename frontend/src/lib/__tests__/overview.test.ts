import { allCatalog, projectIdentity } from '../catalog-filter';
import { expect, test } from 'vitest';
import { buildDashboardMetrics, type TimeEntry } from '../dashboard-data';
import { combineEntries } from '../desktop-entries';
import type { Measurement } from '../measurements';

const start = Date.parse('2026-12-15T15:00:00Z');
const hour = 3_600_000;
const now = new Date(start + hour);
const range = { start: new Date(2026, 11, 16), end: new Date(2026, 11, 16, 23, 59, 59) };
const row: Measurement = {
  day: '2026-12-16', id: 'one', actor: 'human', client: 'Example', project: 'Client only',
  projectKey: 'DEMO', title: 'Demo', ticket: 'TEST-1', ms: hour, intervals: [{ start, end: start + hour }],
};
const agent: Measurement = {
  ...row, id: 'agent', actor: 'agent', ms: hour / 2, intervals: [{ start, end: start + hour / 2 }],
};
const date = '2026-12-16T01:00:00.000Z';
const toggl: TimeEntry = { id: 'entry', source: 'TOGGL', project: 'Example', date,
  description: 'TEST-1', duration: 2, createdAt: date, externalId: null };
const run = (rows: Measurement[], excluded: string[] = [], filter = allCatalog, ledger = [toggl]) =>
  buildDashboardMetrics(combineEntries(ledger, rows, 'Asia/Seoul'), range, 'CUSTOM', excluded, filter, 'Asia/Seoul', now);

test('client time counts like any other source', () => {
  const data = run([row, agent]);
  expect(data.chartData).toMatchObject([{ dateStr: row.day, totalHours: 3.5, togglHours: 2, desktopHours: 1.5 }]);
  expect(data.totalHoursFiltered).toBe(3.5);
  expect(data.filteredEntries).toHaveLength(3);
  expect(data.hoursToday).toBe(3.5);
  expect(data.hoursThisWeek).toBe(3.5);
  expect(data).not.toHaveProperty('measured');
});

test('hiding VTT Desktop removes it everywhere', () => {
  const data = run([row, agent], ['DESKTOP']);
  expect(data.totalHoursFiltered).toBe(2);
  expect(data.chartData[0].desktopHours).toBe(0);
  expect(data.filteredEntries.map(e => e.source)).toEqual(['TOGGL']);
});

test('showing only VTT Desktop leaves just client entries', () => {
  const data = run([row, agent], ['TOGGL', 'TEMPO', 'CLOCKIFY', 'MANUAL']);
  expect(data.totalHoursFiltered).toBe(1.5);
  expect(data.filteredEntries.map(e => e.source)).toEqual(['DESKTOP', 'DESKTOP']);
});

test('parallel timers each count in full', () => {
  expect(run([row, { ...row, id: 'parallel' }]).totalHoursFiltered).toBe(4);
});

test('client and project filters apply to client entries', () => {
  const mapped = { ...toggl, id: 'mapped', client: row.client, catalogProject: row.project, projectKey: row.projectKey };
  const ledger = [mapped, { ...mapped, id: 'b', client: 'Other', projectKey: 'OTHER' }, toggl];
  const rows = [row, { ...row, id: 'other', client: 'Other', projectKey: 'OTHER' }];
  const filter = (client: string | null, project: string | null) => run(rows, [], { client, project }, ledger);
  for (const data of [filter(row.client, null), filter(null, projectIdentity(row))]) {
    expect(data.filteredEntries).toMatchObject([mapped, { source: 'DESKTOP', client: row.client, project: row.project }]);
    expect(data.chartData[0].totalHours).toBe(3);
    expect(data.totalHoursFiltered).toBe(3);
    expect(data.hoursToday).toBe(3);
  }
  expect(filter('', null).filteredEntries).toMatchObject([toggl]);
});

test('comparisons include client time of the comparison period', () => {
  const historyStart = start - 28 * 24 * hour;
  const history = { ...row, id: 'history', day: '2026-11-18', intervals: [{ start: historyStart, end: historyStart + hour }] };
  expect(run([row, history]).dailyComparisonData.hours).toBe(1);
  expect(run([row, history]).weeklyComparisonData.hours).toBe(1);
  expect(run([row, history], ['DESKTOP']).dailyComparisonData.hours).toBe(0);
});

test('the selected zone decides the day on a month boundary', () => {
  const date = '2026-11-30T16:00:00.000Z';
  const start = Date.parse(date);
  const first = { ...row, day: '2026-12-01', intervals: [{ start, end: start + hour }] };
  const data = buildDashboardMetrics(combineEntries([{ ...toggl, date }], [first], 'Asia/Seoul'),
    { start: new Date(2026, 11, 1), end: new Date(2026, 11, 1, 23, 59, 59) },
    'CUSTOM', [], allCatalog, 'Asia/Seoul', new Date(date));
  expect(data.filteredEntries.map(e => e.localDateKey)).toEqual(['2026-12-01', '2026-12-01']);
  expect(data.chartData).toMatchObject([{ dateStr: '2026-12-01', totalHours: 3 }]);
});
