import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { DashboardTable } from '../DashboardTable';
import { parseTimeEntries } from '../../lib/dashboard-data';
import { measurementEntries } from '../../lib/desktop-entries';
import type { Measurement } from '../../lib/measurements';

const date = '2026-12-16T01:00:00Z';
const start = Date.parse(date);
const tempo = { id: 'same', date, duration: 2, project: 'WORK-13 - Original', source: 'TEMPO',
  client: 'Example', catalogProject: 'Shop', projectKey: 'WORK', description: 'Booked in Jira',
  createdAt: date, externalId: null };
const measurement: Measurement = { id: 'same', day: '2026-12-16', ms: 3_600_000,
  projectKey: 'WORK', project: 'Shop', client: 'Example', ticket: 'WORK-14', title: 'Review',
  actor: 'human', intervals: [{ start, end: start + 3_600_000 }] };
const props = {
  entries: [
    ...parseTimeEntries([tempo, { ...tempo, id: 'other-day', date: '2026-12-15T01:00:00Z', duration: 3 }], 'UTC'),
    ...measurementEntries([measurement, { ...measurement, id: 'second', actor: 'agent',
      ms: 1_800_000, intervals: [{ start, end: start + 1_800_000 }] }], 'UTC'),
  ],
  day: measurement.day, timezone: 'UTC', jiraBaseUrl: 'https://example.test',
  onEdit: vi.fn(), onDelete: vi.fn(), onDeleteSelected: vi.fn(), onClearDay: vi.fn(),
};

test('client entries are plain read-only rows', () => {
  render(<DashboardTable {...props} />);
  const table = screen.getByRole('table');
  expect(screen.getByRole('heading', { name: 'Details für 16.12.2026' })).toBeVisible();
  expect(table.querySelectorAll('tbody tr')).toHaveLength(3);
  expect(screen.queryByRole('columnheader', { name: 'Kunde' })).toBeNull();
  for (const badge of ['VTT Desktop', 'VTT Desktop · Agent']) {
    const row = screen.getByText(badge).closest('tr')!;
    expect(row).toHaveTextContent('WORK-14 Review');
    expect(within(row).queryByRole('checkbox')).toBeNull();
    expect(within(row).queryByTitle('Bearbeiten')).toBeNull();
    expect(within(row).queryByTitle('Löschen')).toBeNull();
    expect(row.lastElementChild).toBeEmptyDOMElement();
  }
  expect(table.querySelector('tfoot')).toHaveTextContent('Gesamt:');
  expect(table.querySelector('tfoot')).toHaveTextContent('3.50 h');
  const link = screen.getByRole('link', { name: 'WORK-13' });
  expect(link).toHaveAttribute('href', 'https://example.test/browse/WORK-13');
  expect(link.closest('td')).toHaveTextContent('WORK-13 - Shop');
  expect(table).not.toHaveTextContent('Original');
  fireEvent.click(screen.getByLabelText('Alle bearbeitbaren Einträge auswählen'));
  fireEvent.click(screen.getByText('1 löschen'));
  expect(props.onDeleteSelected).toHaveBeenCalledWith(['same']);
  fireEvent.click(screen.getByText('Auswahl aufheben'));
  expect(props.onClearDay).toHaveBeenCalledOnce();
});

test('nothing of the booked and measured split is left', () => {
  const { container } = render(<DashboardTable {...props} />);
  expect(container).not.toHaveTextContent(/Gruppiert|Einzeln|Überschneidung|gemessen|gebucht|Messung/i);
  expect(container.querySelector('details')).toBeNull();
  expect(screen.queryByLabelText(/Nur lesen|Geschützt/)).toBeNull();
});

test('sorting covers all rows', () => {
  render(<DashboardTable {...props} day={null} />);
  const table = screen.getByRole('table');
  expect(table.querySelectorAll('tbody tr')).toHaveLength(4);
  expect(screen.queryByRole('button', { name: 'Kunde' })).toBeNull();
  const duration = screen.getByRole('button', { name: 'Dauer' });
  fireEvent.click(duration);
  expect(table.querySelector('tbody tr')).toHaveTextContent('VTT Desktop · Agent');
  expect(table.querySelector('tbody tr')).toHaveTextContent('0.50 h');
  fireEvent.click(duration);
  expect(table.querySelector('tbody tr')).toHaveTextContent('3.00 h');
});

test('the project column sorts by the text it shows', () => {
  const entries = parseTimeEntries([
    { ...tempo, id: 'a', source: 'TOGGL', project: 'Zebra', catalogProject: null },
    { ...tempo, id: 'b', source: 'TOGGL', project: 'raw', catalogProject: 'Alpha' },
    { ...tempo, id: 'c', source: 'TOGGL', project: '', catalogProject: undefined },
    // The backend stores a missing project as null.
    { ...tempo, id: 'd', project: null as unknown as string, catalogProject: undefined },
  ], 'UTC');
  render(<DashboardTable {...props} day={null} entries={entries} />);
  fireEvent.click(screen.getByRole('button', { name: 'Projekt' }));
  const shown = Array.from(screen.getByRole('table').querySelectorAll('tbody tr'), row => row.children[3].textContent);
  expect(shown).toEqual(['-', '-', 'Alpha', 'Zebra']);
});

test('a poll with the same rows keeps selection and sort', () => {
  const { rerender } = render(<DashboardTable {...props} />);
  const row = screen.getByText('Booked in Jira').closest('tr')!;
  fireEvent.click(within(row).getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Dauer' }));
  rerender(<DashboardTable {...props} entries={[...props.entries]} />);
  expect(screen.getByText('1 löschen')).toBeVisible();
  expect(screen.getByRole('table').querySelector('tbody tr')).toHaveTextContent('VTT Desktop · Agent');
  // Picking another day or clearing it keeps the chosen sort, as before the rebuild.
  rerender(<DashboardTable {...props} day={null} />);
  expect(screen.getByRole('table').querySelector('tbody tr')).toHaveTextContent('0.50 h');
});

test('headline and empty state', () => {
  const { rerender } = render(<DashboardTable {...props} day={null} entries={[]} />);
  expect(screen.getByRole('heading', { name: 'Alle Einträge im Zeitraum' })).toBeVisible();
  expect(screen.getByText('Keine Einträge im gewählten Zeitraum.')).toBeVisible();
  rerender(<DashboardTable {...props} entries={[]} />);
  expect(screen.getByText('Keine Einträge an diesem Tag.')).toBeVisible();
});

test('a session across midnight only contributes the selected day', () => {
  const midnight = Date.parse('2026-12-16T00:00:00Z');
  const entries = measurementEntries([
    { ...measurement, day: '2026-12-15', ms: 600_000, intervals: [{ start: midnight - 600_000, end: midnight }] },
    { ...measurement, intervals: [{ start: midnight, end: midnight + 3_600_000 }] },
  ], 'UTC');
  render(<DashboardTable {...props} entries={entries} />);
  const table = screen.getByRole('table');
  expect(table.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(table.querySelector('tfoot')).toHaveTextContent('1.00 h');
  expect(screen.getByRole('checkbox')).toBeDisabled();
});
