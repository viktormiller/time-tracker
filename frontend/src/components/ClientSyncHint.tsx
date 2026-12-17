import { RotateCw } from 'lucide-react';
import type { useMeasurementFeed } from '../hooks/useMeasurementFeed';

function relativeTime(lastSync: Date) {
  const minutes = Math.floor((Date.now() - lastSync.getTime()) / 60_000);
  if (minutes < 1) return 'gerade eben';
  if (minutes < 60) return `vor ${minutes} min`;
  if (minutes < 1440) return `vor ${Math.floor(minutes / 60)} h`;
  const days = Math.floor(minutes / 1440);
  return days === 1 ? 'vor 1 Tag' : `vor ${days} Tagen`;
}

export function ClientSyncHint({ sync, timezone }: {
  sync: ReturnType<typeof useMeasurementFeed>; timezone: string;
}) {
  const { feed, pending, refresh } = sync;
  const lastSync = feed?.lastSync ? new Date(feed.lastSync) : undefined;
  const title = lastSync && 'Letzter Empfang vom Client: ' + lastSync.toLocaleString('de-DE', {
    timeZone: timezone, dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23',
  });
  const color = feed?.failed ? 'text-amber-700 dark:text-amber-300' : 'text-gray-500 dark:text-gray-400';
  let label = 'Client-Sync';
  if (feed?.failed) label = 'Client-Sync fehlgeschlagen';
  else if (lastSync) label = 'Client-Sync ' + relativeTime(lastSync);
  else if (feed) label = 'Noch kein Client-Sync';

  return (
    <button type="button" className={'flex items-center gap-1.5 text-xs ' + color}
      title={title} onClick={refresh} aria-busy={pending}>
      <RotateCw size={14} className={pending ? 'motion-safe:animate-spin' : ''} />
      {label}
    </button>
  );
}
