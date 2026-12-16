import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { vi, test, expect } from 'vitest';
import VttMeasurements from '../VttMeasurements';
import { duration, measurementChart, overlap, type Measurement } from '../../lib/measurements';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../DashboardChart', () => ({ DashboardChart: ({ onSelectDay }: { onSelectDay: (day: string) => void }) =>
  <button onClick={() => onSelectDay('2026-12-16')}>Testtag</button> }));
const start = Date.parse('2026-12-16T02:00:00Z');
const row: Measurement = { id: 'a', actor: 'human', day: '2026-12-16', client: 'Demo', project: 'Shop', projectKey: 'SHOP',
  title: 'Layout', ticket: 'T-1', ms: 3600000, intervals: [{ start, end: start + 3600000 }] };
const agent: Measurement = { ...row, id: 'b', title: 'Test', actor: 'agent', ms: 600000,
  intervals: [{ start: start + 600000, end: start + 1200000 }] };
const range = { start: new Date(2026, 11, 15), end: new Date(2026, 11, 16, 23, 59, 59) };

test('project and ticket disclosure, individual display, selected day, and actor filter agree', async () => {
  vi.mocked(axios.get).mockResolvedValue({ data: [row, agent, { ...row, day: '2026-12-15', id: 'c', ticket: 'T-3' }] });
  const user = userEvent.setup();
  render(<VttMeasurements range={range} timezone="Asia/Seoul" preset="CUSTOM" isDarkMode={false} showAverage showValues />);
  await user.click(await screen.findByText('Testtag'));
  expect(screen.getByText('Details für 16.12.2026')).toBeVisible();
  expect(screen.getByText('0:10:00 h Überschneidung in der Summe')).toBeVisible();
  const day = screen.getByRole('region', { name: row.day });
  const ticket = within(day).getByText('T-1').closest('details')!;
  expect(ticket.open).toBe(true);
  await user.click(ticket.querySelector('summary')!);
  expect(ticket.open).toBe(false);
  await user.click(screen.getByText('Einzeln'));
  expect(screen.getAllByText('1:10:00 h')).toHaveLength(2);
  expect(screen.getByText('Layout')).toBeVisible();
  expect(screen.getByText('Test')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'VTT · Agent' }));
  await waitFor(() => expect(screen.queryByText('Test')).not.toBeInTheDocument());
  expect(screen.getAllByText('2:00:00 h')).toHaveLength(4);
  expect(screen.queryByText(/Überschneidung/)).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
});

test('real intervals leave pauses clear and simultaneous time is reported once', () => {
  const withPause = { ...row, intervals: [{ start, end: start+600000 }, { start: start+1200000, end: start+1500000 }] };
  expect(overlap([withPause, agent]).ms).toBe(0);
  expect(overlap([row, agent, { ...agent, id: 'c' }]).ms).toBe(600000);
  expect(duration(3599999)).toBe('1:00:00');
});

test('agent time is part of the stack exactly once', () => {
  const { chartData } = measurementChart([row, agent], range, 'CUSTOM', 'Asia/Seoul');
  const d = chartData.find(d => d.dateStr === row.day)!;
  expect(d.totalHours).toBeCloseTo(1 + 1/6);
  expect(d.desktopAgentHours).toBeCloseTo(1/6);
  expect(d.desktopPersonalHours).toBe(1);
  expect(d.desktopPersonalHours + d.desktopAgentHours).toBe(d.totalHours);
});

test('coverage counts a triple overlap once, preserves pauses, and handles adjacent ranges', () => {
  const third = { ...agent, id: 'c' };
  expect(overlap([third, row, agent])).toMatchObject({ coverageMs: 3600000, ms: 600000, unplacedMs: 0 });
  const withPause = { ...row, ms: 900000, intervals: [
    { start, end: start + 600000 }, { start: start + 1200000, end: start + 1500000 },
  ] };
  expect(overlap([withPause])).toMatchObject({ coverageMs: 900000, ms: 0 });
  expect(overlap([withPause, agent])).toMatchObject({ coverageMs: 1500000, ms: 0 });
  expect(overlap([]).coverageMs).toBe(0);
});

test('corrections stay separate from located intervals, with a floor of zero', () => {
  expect(overlap([row, { ...agent, ms: 750123 }])).toMatchObject({ coverageMs: 3750123, unplacedMs: 150123 });
  expect(overlap([row, { ...agent, ms: 0 }]).coverageMs).toBe(3000000);
  expect(overlap([{ ...row, ms: 0 }, { ...agent, ms: 0 }]).coverageMs).toBe(0);
  expect(overlap([{ ...row, intervals: [] }]).coverageMs).toBe(3600000);
});

test('coverage follows day and project filters independently of grouping and original totals', async () => {
  const other = { ...row, id: 'other', day: '2026-12-15', project: 'CMS', projectKey: 'CMS' };
  vi.mocked(axios.get).mockResolvedValue({ data: [row, agent, other] });
  const user = userEvent.setup();
  render(<VttMeasurements range={range} timezone="Asia/Seoul" preset="CUSTOM" isDarkMode={false} showAverage showValues />);
  await screen.findByText('Testtag');
  const values = () => screen.getAllByText('Ohne Überlappung').map(e => e.nextElementSibling?.textContent);
  expect(values()).toEqual(['2:00:00 h', '1:00:00 h', '1:00:00 h', '2:00:00 h']);
  expect(screen.getAllByText('2:10:00 h')).toHaveLength(2);
  await user.click(screen.getByText('Testtag'));
  expect(values()).toEqual(['2:00:00 h', '1:00:00 h', '1:00:00 h']);
  await user.click(screen.getByText('Einzeln'));
  expect(values()).toEqual(['2:00:00 h', '1:00:00 h', '1:00:00 h']);
  await user.selectOptions(screen.getByRole('combobox', { name: 'VTT-Projekt' }), screen.getByRole('option', { name: 'Demo · CMS' }));
  expect(values()).toEqual(['1:00:00 h', '1:00:00 h', '1:00:00 h']);
  expect(screen.queryByText('2:10:00 h')).not.toBeInTheDocument();
});
