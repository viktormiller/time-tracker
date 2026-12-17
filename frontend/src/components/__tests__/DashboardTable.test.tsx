import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { DashboardTable } from '../DashboardTable';
import { parseTimeEntries } from '../../lib/dashboard-data';
import type { Measurement } from '../../lib/measurements';

const date = '2026-12-16T01:00:00Z';
const start = Date.parse(date);
const booking = { id: 'same', date, duration: 2, project: 'WORK-13 - Original', source: 'TEMPO',
  client: 'Example', catalogProject: 'Shop', projectKey: 'WORK', description: 'Booked in Jira',
  createdAt: date, externalId: null };
const measurement: Measurement = { id: 'same', day: '2026-12-16', ms: 3600000,
  projectKey: 'WORK', project: 'Shop', client: 'Example', ticket: 'WORK-14', title: 'Review',
  actor: 'human', intervals: [{ start, end: start + 3600000 }] };
const props = {
  entries: parseTimeEntries([booking, { ...booking, id: 'protected', source: 'DESKTOP', duration: 1 },
    { ...booking, id: 'other-day', date: '2026-12-15T01:00:00Z', duration: 3 }], 'UTC'),
  measurements: [measurement, { ...measurement, id: 'second', actor: 'agent' as const }],
  day: measurement.day, timezone: 'UTC', jiraBaseUrl: 'https://example.test',
  onEdit: vi.fn(), onDelete: vi.fn(), onDeleteSelected: vi.fn(), onClearDay: vi.fn(),
};

test('one table combines both types, retains interval details and limits bulk selection to visible writable bookings', () => {
  render(<DashboardTable {...props} />);
  const table = screen.getByRole('table');
  expect(table.querySelectorAll('tbody tr')).toHaveLength(3);
  expect(screen.getByText('Gesamt 5.00 h')).toBeVisible();
  expect(screen.getByText('Ohne Überlappung 1:00:00 h gemessen')).toBeVisible();
  expect(screen.getByText('1:00:00 h Überschneidung in der Summe')).toBeVisible();
  expect(screen.getByRole('link', { name: 'WORK-13' })).toHaveAttribute('href', 'https://example.test/browse/WORK-13');
  const group = screen.getByText('2 Messungen').closest('tr')!;
  expect(within(group).queryByRole('checkbox')).toBeNull();
  expect(within(group).queryByTitle('Bearbeiten')).toBeNull();
  fireEvent.click(screen.getByText('2 Messungen'));
  expect(screen.getAllByText('01:00:00 – 02:00:00').length).toBeGreaterThanOrEqual(2);
  fireEvent.click(screen.getByText('Einzeln'));
  expect(table.querySelectorAll('tbody tr')).toHaveLength(4);
  expect(screen.getByText('Gesamt 5.00 h')).toBeVisible();
  fireEvent.click(screen.getByLabelText('Alle bearbeitbaren Buchungen auswählen'));
  fireEvent.click(screen.getByText('1 löschen'));
  expect(props.onDeleteSelected).toHaveBeenCalledWith(['same']);
  fireEvent.click(screen.getByText('Auswahl aufheben'));
  expect(props.onClearDay).toHaveBeenCalledOnce();
});

test('one session spanning two days has independent rows and can never be selected or edited', () => {
  render(<DashboardTable {...props} entries={[]} measurements={[measurement,
    { ...measurement, day: '2026-12-15', ms: 60000, intervals: [] }]} day={null} />);
  const table = screen.getByRole('table');
  expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(screen.getByRole('checkbox')).toBeDisabled();
  expect(screen.queryByTitle('Bearbeiten')).toBeNull();
  expect(screen.queryByTitle('Löschen')).toBeNull();
  expect(screen.getByText('Gesamt 1.02 h')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Dauer' }));
  expect(table.querySelector('tbody tr')).toHaveTextContent('15.12.2026');
});

test('customer sorting spans both types and does not enable hidden selections', () => {
  const { rerender } = render(<DashboardTable {...props} entries={props.entries.slice(0, 1)}
    measurements={[{ ...measurement, client: 'Acme' }]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Kunde' }));
  expect(screen.getByRole('table').querySelector('tbody tr')).toHaveTextContent('Acme');
  fireEvent.click(screen.getByLabelText('Alle bearbeitbaren Buchungen auswählen'));
  rerender(<DashboardTable {...props} entries={[]} />);
  expect(screen.queryByText(/löschen/)).toBeNull();
});
