import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ClientSyncHint } from '../ClientSyncHint';

const timezone = 'Asia/Seoul';
const lastSync = '2026-12-16T01:23:45.000Z';
const sync = { feed: { timezone, lastSync }, pending: false, refresh: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-16T01:25:45Z'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('shows the relative time of the last client sync', () => {
  render(<ClientSyncHint sync={sync} timezone={timezone} />);
  expect(screen.getByRole('button', { name: 'Client-Sync vor 2 min' }))
    .toHaveAttribute('title', 'Letzter Empfang vom Client: 16.12.2026, 10:23:45');
});

test('shortens older syncs', () => {
  const { rerender } = render(<ClientSyncHint sync={sync} timezone={timezone} />);
  function check(seconds: number, name: string) {
    vi.setSystemTime(Date.parse(lastSync) + seconds * 1000);
    rerender(<ClientSyncHint sync={sync} timezone={timezone} />);
    expect(screen.getByRole('button', { name })).toBeVisible();
  }
  check(20, 'Client-Sync gerade eben');
  check(66 * 60, 'Client-Sync vor 1 h');
  check(24 * 3600, 'Client-Sync vor 1 Tag');
  check(49 * 3600, 'Client-Sync vor 2 Tagen');
});

test('says so when the client never synced', () => {
  const feed = { timezone, rows: [], checkedAt: new Date() };
  render(<ClientSyncHint sync={{ ...sync, feed }} timezone={timezone} />);
  expect(screen.getByRole('button', { name: 'Noch kein Client-Sync' })).not.toHaveAttribute('title');
});

test('turns into a warning when the poll failed', () => {
  const feed = { ...sync.feed, failed: true };
  render(<ClientSyncHint sync={{ ...sync, feed }} timezone={timezone} />);
  expect(screen.getByRole('button', { name: 'Client-Sync fehlgeschlagen' }))
    .toHaveClass('text-amber-700', 'dark:text-amber-300');
});

test('a click reloads and shows progress', () => {
  const { rerender } = render(<ClientSyncHint sync={sync} timezone={timezone} />);
  fireEvent.click(screen.getByRole('button'));
  expect(sync.refresh).toHaveBeenCalledTimes(1);
  rerender(<ClientSyncHint sync={{ ...sync, pending: true }} timezone={timezone} />);
  const button = screen.getByRole('button');
  expect(button).toHaveAttribute('aria-busy', 'true');
  expect(button.querySelector('svg')).toHaveClass('motion-safe:animate-spin');
});
