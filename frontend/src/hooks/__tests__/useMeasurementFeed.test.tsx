import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import axios from 'axios';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClientSyncHint } from '../../components/ClientSyncHint';
import type { Measurement } from '../../lib/measurements';
import { useMeasurementFeed } from '../useMeasurementFeed';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
const get = vi.mocked(axios.get);
const receipt = '2026-12-16T01:23:45.000Z';
const row = {
  id: 'item', actor: 'human', day: '2026-12-16', client: 'Example', project: 'Test', projectKey: 'TEST',
  title: 'First task', ticket: 'TEST-1', ms: 3600000, intervals: [],
};
const loaded = { data: [row], status: 200, headers: { etag: 'first', 'x-vtt-last-sync': receipt } };
const unchanged = { data: '', status: 304, headers: { etag: 'first' } };
const seen: (Measurement[] | undefined)[] = [];

function Harness({ timezone = 'Asia/Seoul' }: { timezone?: string }) {
  const sync = useMeasurementFeed(timezone);
  seen.push(sync.feed?.rows);
  return <><ClientSyncHint sync={sync} timezone={timezone} />
    <ul>{sync.feed?.rows?.map(r => <li key={r.id}>{r.title}</li>)}</ul></>;
}

let hidden = false;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-16T02:30:00Z'));
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  get.mockReset();
  seen.length = 0;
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

test('polls every 30 s with the validator and keeps rows on 304', async () => {
  get.mockResolvedValueOnce(loaded).mockResolvedValueOnce(unchanged)
    .mockResolvedValueOnce({ ...loaded, headers: { etag: 'second', 'x-vtt-last-sync': '2026-12-16T02:30:55Z' },
      data: [{ ...row, title: 'New task' }] });
  const { unmount } = render(<Harness />);
  await tick();
  expect(screen.getByRole('button', { name: 'Client-Sync vor 1 h' })).toBeVisible();
  expect(screen.getByText('First task')).toBeVisible();
  const rowsBefore = seen.at(-1);
  await tick(29_999);
  expect(get).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[1][1]?.headers).toEqual({ 'If-None-Match': 'first' });
  expect(screen.getByText('First task')).toBeVisible();
  expect(seen.at(-1)).toBe(rowsBefore);
  await tick(30_000);
  expect(screen.getByText('New task')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Client-Sync gerade eben' })).toBeVisible();
  unmount();
  await tick(60_000);
  await visibility(false);
  expect(get).toHaveBeenCalledTimes(3);
});

test('hidden tabs pause polling and refresh on return', async () => {
  hidden = true;
  get.mockResolvedValue(loaded);
  render(<Harness />);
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

test('cancels an in-flight read when hidden and ignores the late answer', async () => {
  let finish!: (response: typeof loaded) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ data: [], headers: {}, status: 200 });
  render(<Harness />);
  const signal = get.mock.calls[0][1]?.signal;
  expect(screen.getByRole('button', { name: 'Client-Sync' })).toHaveAttribute('aria-busy', 'true');
  await tick(30_000);
  expect(get).toHaveBeenCalledTimes(1);
  await visibility(true);
  expect(signal?.aborted).toBe(true);
  await visibility(false);
  await act(async () => { finish(loaded); });
  expect(screen.getByRole('button', { name: 'Noch kein Client-Sync' })).toBeVisible();
  expect(screen.queryByText('First task')).toBeNull();
});

test('a failed poll keeps the last rows, a manual retry recovers, a new time zone starts clean', async () => {
  get.mockResolvedValueOnce(loaded).mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(unchanged).mockResolvedValueOnce(loaded);
  const { rerender } = render(<Harness />);
  await tick();
  await tick(30_000);
  expect(screen.getByText('First task')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Client-Sync fehlgeschlagen' }));
  await tick();
  expect(screen.getByRole('button', { name: 'Client-Sync vor 1 h' })).toBeVisible();
  rerender(<Harness timezone="UTC" />);
  expect(screen.getByRole('list')).toBeEmptyDOMElement();
  await tick();
  expect(get.mock.calls[3][1]?.headers).toBeUndefined();
  expect(screen.getByText('First task')).toBeVisible();
  expect(screen.getByRole('button')).toHaveAttribute('title', 'Letzter Empfang vom Client: 16.12.2026, 01:23:45');
});
