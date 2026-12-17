import { allCatalog } from '../catalog-filter';
import { describe, it, expect } from 'vitest';
import { format, parseISO } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';
import { de } from 'date-fns/locale/de';
import {
  buildDashboardMetrics,
  formatEntryDateInTimezone,
  parseTimeEntries,
  sortAndFilterTableEntries,
  type TimeEntry,
} from '../dashboard-data';

describe('dashboard-data optimizations (equivalence & correctness)', () => {
  it('formatEntryDateInTimezone matches date-fns toZonedTime + format(EE dd.MM.yyyy) across weekdays & timezones', () => {
    const timezones = ['UTC', 'Europe/Berlin', 'Asia/Seoul', 'America/Los_Angeles'];
    // Full week covering Mon..Sun plus DST transition dates
    const dates = [
      '2026-06-01T00:30:00.000Z',
      '2026-06-02T12:00:00.000Z',
      '2026-06-03T23:30:00.000Z',
      '2026-06-04T08:15:00.000Z',
      '2026-06-05T19:45:00.000Z',
      '2026-06-06T03:00:00.000Z',
      '2026-06-07T22:00:00.000Z',
      '2026-03-29T01:30:00.000Z', // EU spring DST
      '2026-10-25T01:30:00.000Z', // EU autumn DST
    ];

    for (const tz of timezones) {
      for (const iso of dates) {
        const expected = format(toZonedTime(parseISO(iso), tz), 'EE dd.MM.yyyy', { locale: de });
        const actual = formatEntryDateInTimezone(Date.parse(iso), null, tz);
        expect(actual).toBe(expected);

        const actualWithTime = formatEntryDateInTimezone(Date.parse(iso), '09:30', tz);
        expect(actualWithTime).toBe(`${expected} 09:30`);
      }
    }
  });

  it('falls back to UTC gracefully for invalid timezone strings', () => {
    const iso = '2026-06-01T10:00:00.000Z';
    const expectedUtc = formatEntryDateInTimezone(Date.parse(iso), null, 'UTC');
    expect(formatEntryDateInTimezone(Date.parse(iso), null, 'Invalid/Timezone')).toBe(expectedUtc);
  });

  it('computes exact O(D) sliding-window moving average and timezone-reactive hoursToday', () => {
    const entries: TimeEntry[] = [
      {
        id: '1',
        date: '2026-06-01T22:30:00.000Z', // Jun 1 in UTC, Jun 2 00:30 in Europe/Berlin (UTC+2)
        duration: 2,
        project: 'Alpha',
        description: 'Late work',
        source: 'TOGGL',
        createdAt: '2026-06-01T22:30:00.000Z',
        externalId: '101',
      },
      {
        id: '2',
        date: '2026-06-02T10:00:00.000Z', // Jun 2 in both UTC and Europe/Berlin
        duration: 4,
        project: 'Beta',
        description: 'Day work',
        source: 'TEMPO',
        createdAt: '2026-06-02T10:00:00.000Z',
        externalId: '102',
      },
      {
        id: '3',
        date: '2026-06-03T10:00:00.000Z',
        duration: 6,
        project: 'Alpha',
        description: 'More work',
        source: 'MANUAL',
        createdAt: '2026-06-03T10:00:00.000Z',
        externalId: '103',
      },
    ];

    const range = {
      start: new Date(2026, 5, 1, 0, 0, 0),
      end: new Date(2026, 5, 3, 23, 59, 59, 999),
    };
    const now = new Date('2026-06-02T12:00:00.000Z');

    // In UTC, entry 1 is Jun 1, so hoursToday on Jun 2 = 4h
    const utcMetrics = buildDashboardMetrics(entries, range, 'MONTH', [], allCatalog, 'UTC', now);
    expect(utcMetrics.hoursToday).toBe(4);
    expect(utcMetrics.totalHoursFiltered).toBe(12);

    // In Europe/Berlin (UTC+2), entry 1 is Jun 2 00:30, so hoursToday on Jun 2 = 6h!
    const berlinMetrics = buildDashboardMetrics(
      entries,
      range,
      'MONTH',
      [],
      allCatalog,
      'Europe/Berlin',
      now
    );
    expect(berlinMetrics.hoursToday).toBe(6);

    // Sliding window moving average matches exact mean across the 3 days
    const nonNullAvgs = utcMetrics.chartData.filter((d) => d.averageHours !== null);
    expect(nonNullAvgs.length).toBeGreaterThan(0);
    const totalSum = utcMetrics.aggregatedData.reduce((s, d) => s + d.totalHours, 0);
    expect(totalSum).toBe(12);
    const lastDay = utcMetrics.chartData[utcMetrics.chartData.length - 1];
    if (lastDay.averageHours !== null) {
      expect(lastDay.averageHours).toBeCloseTo(12 / utcMetrics.aggregatedData.length);
    }
  });

  it('sorts by primary key with secondary numeric externalId tie-breaking', () => {
    const parsed = parseTimeEntries([
      {
        id: 'a',
        date: '2026-06-02T10:00:00.000Z',
        duration: 2,
        project: 'B',
        description: 'first',
        source: 'TEMPO',
        createdAt: '2026-06-02T10:00:00.000Z',
        externalId: '10',
      },
      {
        id: 'b',
        date: '2026-06-02T10:00:00.000Z',
        duration: 2,
        project: 'A',
        description: 'second',
        source: 'TEMPO',
        createdAt: '2026-06-02T10:00:00.000Z',
        externalId: '99',
      },
    ]);

    const byDateDesc = sortAndFilterTableEntries(parsed, null, { key: 'date', direction: 'desc' });
    // Same timestamp -> higher externalId (99) comes first
    expect(byDateDesc.map((e) => e.id)).toEqual(['b', 'a']);

    const byProjectAsc = sortAndFilterTableEntries(parsed, null, { key: 'project', direction: 'asc' });
    expect(byProjectAsc.map((e) => e.id)).toEqual(['b', 'a']);
  });
});

it('counts a VTT booking once in the stack, day details and filtered totals', () => {
  const date = new Date(2026, 11, 14, 12).toISOString();
  const base = { date, project: 'Demo', description: 'Test', createdAt: date, externalId: 'same-id' };
  const data = [
    { ...base, id: 'desktop', duration: 1.25, source: 'DESKTOP' },
    { ...base, id: 'toggl', duration: 2, source: 'TOGGL' },
  ];
  const run = (excluded: string[]) => buildDashboardMetrics(data,
    { start: new Date(2026, 11, 14), end: new Date(2026, 11, 14, 23, 59, 59) },
    'CUSTOM', excluded, allCatalog, 'Asia/Seoul', new Date(date));
  const full = run([]);
  expect(full.totalHoursFiltered).toBe(3.25);
  expect(full.chartData).toMatchObject([{ desktopHours: 1.25, togglHours: 2, totalHours: 3.25 }]);
  const details = sortAndFilterTableEntries(full.filteredEntries, '2026-12-14', { key: 'duration', direction: 'asc' });
  expect(details.map(r => r.source)).toEqual(['DESKTOP', 'TOGGL']);
  expect(run(['DESKTOP']).chartData).toMatchObject([{ desktopHours: 0, totalHours: 2 }]);
  expect(run(['DESKTOP']).filteredEntries.map(e => e.id)).toEqual(['toggl']);
});

it('stacks the approved amount once for exact agent shares and non-additive bookings', () => {
  const date = new Date(2026, 11, 15, 12).toISOString();
  const base = { date, project: 'Demo', description: 'Test', createdAt: date, externalId: null, source: 'DESKTOP' };
  const data = [
    { ...base, id: 'both', duration: 2, desktopAgentMs: 1800000 },
    { ...base, id: 'custom', duration: 1.25, desktopMixed: true },
    { ...base, id: 'other', duration: 1, source: 'TOGGL' },
  ];
  const { chartData } = buildDashboardMetrics(data,
    { start: new Date(2026, 11, 15), end: new Date(2026, 11, 15, 23, 59, 59) }, 'CUSTOM', [], allCatalog, 'Asia/Seoul');
  expect(chartData).toMatchObject([{ desktopPersonalHours: 1.5, desktopAgentHours: 0.5, desktopMixedHours: 1.25,
    desktopHours: 3.25, togglHours: 1, totalHours: 4.25 }]);
});
