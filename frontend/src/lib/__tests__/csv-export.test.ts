import { expect, test, vi } from 'vitest';
import { exportToCSV } from '../csv-export';
import { measurementEntries } from '../desktop-entries';
import type { Measurement } from '../measurements';
import { exportSource } from '../sources';

const captureRows = vi.fn();
vi.mock('export-to-csv', () => ({
  mkConfig: vi.fn(),
  generateCsv: () => captureRows,
  download: () => vi.fn(),
}));

test('exportSource marks agent timers only', () => {
  expect(exportSource({ source: 'DESKTOP', desktopActor: 'agent' })).toBe('DESKTOP (Agent)');
  expect(exportSource({ source: 'DESKTOP', desktopActor: 'human' })).toBe('DESKTOP');
  expect(exportSource({ source: 'DESKTOP' })).toBe('DESKTOP');
  expect(exportSource({ source: 'TOGGL' })).toBe('TOGGL');
});

test('the CSV contains client entries with their source', () => {
  const start = Date.parse('2026-12-16T01:00:00Z');
  const human: Measurement = {
    day: '2026-12-16', id: 's1', actor: 'human', client: 'schubwerk',
    project: 'TALENTUS', projectKey: 'WEKA', ticket: 'WEKA-300', title: 'FFD Anpassungen',
    ms: 5_184_000, intervals: [{ start, end: start + 5_184_000 }],
  };
  const agent: Measurement = {
    ...human, id: 's2', actor: 'agent', title: 'Tests schreiben',
    ms: 1_800_000, intervals: [{ start, end: start + 1_800_000 }],
  };
  const toggl = {
    id: 't1', source: 'TOGGL', project: 'forHim', description: 'Tickets bearbeiten',
    duration: 2, date: new Date(start).toISOString(),
  };
  const range = { start: new Date(2026, 11, 16), end: new Date(2026, 11, 16, 23, 59, 59) };

  exportToCSV([toggl, ...measurementEntries([human, agent], 'Asia/Seoul')], range);

  expect(captureRows.mock.calls[0][0]).toMatchObject([
    { Quelle: 'TOGGL', Stunden: '2.00' },
    { Quelle: 'DESKTOP', Stunden: '1.44' },
    { Quelle: 'DESKTOP (Agent)', Stunden: '0.50', Projekt: 'TALENTUS', Beschreibung: 'WEKA-300 Tests schreiben' },
  ]);
});
