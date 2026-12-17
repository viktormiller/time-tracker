import { expect, test } from 'vitest';
import type { TimeEntry } from '../dashboard-data';
import { combineEntries, measurementEntries } from '../desktop-entries';
import type { Measurement } from '../measurements';

const start = Date.parse('2026-12-15T15:00:00Z'); // Midnight on December 16 in Asia/Seoul
const row: Measurement = {
  day: '2026-12-16', id: 's1', actor: 'human', client: 'schubwerk',
  project: 'TALENTUS', projectKey: 'WEKA', ticket: 'WEKA-300', title: 'FFD Anpassungen',
  ms: 5_184_000, intervals: [{ start, end: start + 5_184_000 }],
};
const iso = '2026-12-15T15:00:00.000Z';
const toggl: TimeEntry = {
  id: 't1', source: 'TOGGL', project: 'forHim', description: 'Tickets bearbeiten',
  duration: 2, date: iso, createdAt: iso, externalId: null,
};

test('a measurement row becomes one plain entry', () => {
  expect(measurementEntries([row], 'Asia/Seoul')).toEqual([{
    id: 'desktop:s1:2026-12-16', source: 'DESKTOP', project: 'TALENTUS', projectKey: 'WEKA',
    client: 'schubwerk', description: 'WEKA-300 FFD Anpassungen', duration: 1.44, desktopActor: 'human',
    date: iso, createdAt: iso, externalId: null, dateMs: start, createdAtMs: start,
    externalIdNum: NaN, localDateKey: '2026-12-16',
  }]);
});

test('the description leaves out empty parts', () => {
  const text = (ticket: string, title: string) =>
    measurementEntries([{ ...row, ticket, title }], 'Asia/Seoul')[0].description;
  expect([text('', 'FFD'), text('WEKA-300', ''), text('', '')]).toEqual(['FFD', 'WEKA-300', '']);
});

test('agent rows keep their actor', () => {
  expect(measurementEntries([{ ...row, actor: 'agent' }], 'Asia/Seoul')[0].desktopActor).toBe('agent');
});

test('a row without intervals sits at noon of its day in the selected zone', () => {
  expect(measurementEntries([{ ...row, intervals: [] }], 'Asia/Seoul')[0])
    .toMatchObject({ date: '2026-12-16T03:00:00.000Z', localDateKey: '2026-12-16' });
});

test('a session across midnight gives one entry per day with its own id', () => {
  const next = {
    ...row, day: '2026-12-17', ms: 600_000,
    intervals: [{ start: start + 86_400_000, end: start + 87_000_000 }],
  };
  expect(measurementEntries([row, next], 'Asia/Seoul').map(e => [e.id, e.localDateKey])).toEqual([
    ['desktop:s1:2026-12-16', '2026-12-16'], ['desktop:s1:2026-12-17', '2026-12-17'],
  ]);
});

test('rows without time are left out', () => {
  expect(measurementEntries([{ ...row, ms: 0, intervals: [] }], 'Asia/Seoul')).toEqual([]);
});

test('combineEntries drops DESKTOP ledger rows and keeps everything else', () => {
  const ids = combineEntries([toggl, { ...toggl, id: 'd1', source: 'DESKTOP' }], [row], 'Asia/Seoul').map(e => e.id);
  expect(ids).toEqual(['t1', 'desktop:s1:2026-12-16']);
});

test('the merged list is newest first, whatever order the two sources arrive in', () => {
  const at = (hours: number) => new Date(start + hours * 3_600_000).toISOString();
  const ledger = [
    { ...toggl, id: 'late', date: at(30), createdAt: at(30) },
    { ...toggl, id: 'early', date: at(-5), createdAt: at(-5) },
  ];
  const next = { ...row, id: 's2', day: '2026-12-17', intervals: [{ start: start + 86_400_000, end: start + 87_000_000 }] };
  expect(combineEntries(ledger, [row, next], 'Asia/Seoul').map(e => e.id)).toEqual([
    'late', 'desktop:s2:2026-12-17', 'desktop:s1:2026-12-16', 'early',
  ]);
});

test('client entries survive an empty ledger and the ledger survives an empty feed', () => {
  expect(combineEntries([], [row], 'Asia/Seoul')).toHaveLength(1);
  expect(combineEntries([toggl], [], 'Asia/Seoul').map(e => e.id)).toEqual(['t1']);
});
