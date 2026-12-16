import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axios from 'axios';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import VttMeasurements from '../VttMeasurements';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../DashboardChart', () => ({ DashboardChart: () => <span>Chart</span> }));
const get = vi.mocked(axios.get);
const receipt = '2026-12-16T01:23:45.000Z';
const row = {
  id: 'item', actor: 'human', day: '2026-12-16', client: 'Example', project: 'Test', projectKey: 'TEST',
  title: 'First task', ticket: 'TEST-1', ms: 3600000, intervals: [],
};
const loaded = { data: [row], status: 200, headers: { etag: 'first', 'x-vtt-last-sync': receipt } };
const unchanged = { data: '', status: 304, headers: { etag: 'first' } };
const view = (timezone = 'Asia/Seoul') => <VttMeasurements
  timezone={timezone} range={{ start: new Date(2026, 11, 16), end: new Date(2026, 11, 17) }}
  preset="CUSTOM" isDarkMode showAverage showValues />;

let hidden = false;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-16T02:30:00Z'));
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  get.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function visibility(value: boolean) {
  hidden = value;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
}

test('refreshes at 30s, keeps the original sync timestamp and the open view on 304, then loads new data', async () => {
  get.mockResolvedValueOnce(loaded).mockResolvedValueOnce(unchanged)
    .mockResolvedValueOnce({ ...loaded, headers: { etag: 'second', 'x-vtt-last-sync': '2026-12-16T02:30:55Z' },
      data: [{ ...row, title: 'New task' }] });
  const { unmount } = render(view());
  await tick();
  expect(screen.getByText('Letzter VTT-Sync')).toHaveTextContent('10:23:45');
  expect(screen.getByText('Zuletzt geprüft')).toHaveTextContent('11:30:00');
  fireEvent.click(screen.getByText('Einzeln'));
  await tick(29_999);
  expect(get).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[1][1]?.headers).toEqual({ 'If-None-Match': 'first' });
  expect(screen.getByText('Letzter VTT-Sync')).toHaveTextContent('10:23:45');
  expect(screen.getByText('Zuletzt geprüft')).toHaveTextContent('11:30:30');
  expect(screen.getByText('First task')).toBeVisible();
  await tick(30_000);
  expect(screen.getByText('New task')).toBeVisible();
  expect(screen.getByText('Letzter VTT-Sync')).toHaveTextContent('11:30:55');
  unmount();
  await tick(60_000);
  await visibility(false);
  expect(get).toHaveBeenCalledTimes(3);
});

test('hidden tabs pause polling and refresh immediately on return without extra timers', async () => {
  hidden = true;
  get.mockResolvedValue(loaded);
  render(view());
  await tick(60_000);
  expect(get).not.toHaveBeenCalled();
  await visibility(false);
  expect(get).toHaveBeenCalledTimes(1);
  await tick(10_000);
  await visibility(true);
  await tick(90_000);
  expect(get).toHaveBeenCalledTimes(1);
  await visibility(false);
  expect(get).toHaveBeenCalledTimes(2);
  await tick(29_999);
  expect(get).toHaveBeenCalledTimes(2);
  await tick(1);
  expect(get).toHaveBeenCalledTimes(3);
});

test('cancels in-flight reads when hidden and ignores late responses after return', async () => {
  let finish!: (response: typeof loaded) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ data: [], headers: {}, status: 200 });
  render(view());
  const signal = get.mock.calls[0][1]?.signal;
  expect(screen.getByRole('button', { name: 'Aktualisieren' })).toBeDisabled();
  await tick(30_000);
  expect(get).toHaveBeenCalledTimes(1);
  await visibility(true);
  expect(signal?.aborted).toBe(true);
  await visibility(false);
  await act(async () => { finish(loaded); });
  expect(screen.getByText('Noch kein VTT-Sync')).toBeVisible();
  expect(screen.queryByText('Chart')).toBeNull();
});

test('a failed poll retains rows and the last good check, manual retry recovers, changing timezone clears the validator', async () => {
  get.mockResolvedValueOnce(loaded).mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(unchanged).mockResolvedValueOnce(loaded);
  const { rerender } = render(view());
  await tick();
  await tick(30_000);
  expect(screen.getByRole('alert')).toHaveTextContent('Der letzte Stand bleibt sichtbar');
  expect(screen.getByText('Chart')).toBeVisible();
  expect(screen.getByText('Zuletzt geprüft')).toHaveTextContent('11:30:00');
  fireEvent.click(screen.getByRole('button', { name: 'Aktualisieren' }));
  await tick();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Zuletzt geprüft')).toHaveTextContent('11:30:30');
  rerender(view('UTC'));
  await tick();
  expect(get.mock.calls[3][1]?.headers).toBeUndefined();
  expect(screen.getByText('Letzter VTT-Sync')).toHaveTextContent('01:23:45');
});
