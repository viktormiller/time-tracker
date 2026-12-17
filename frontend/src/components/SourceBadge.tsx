import { sourceLabel } from '../lib/sources';

const BADGE_CLASSES: Record<string, string> = {
  TOGGL: 'bg-pink-100 dark:bg-pink-900 text-pink-800 dark:text-pink-200',
  MANUAL: 'bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200',
  CLOCKIFY: 'bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200',
  DESKTOP: 'bg-cyan-100 dark:bg-cyan-900 text-cyan-800 dark:text-cyan-200',
};
const DEFAULT_CLASSES = 'bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200';

export function SourceBadge({ source, actor }: { source: string; actor?: 'human' | 'agent' }) {
  // Imported sources keep showing their raw key; only DESKTOP gets its product label.
  const text = source === 'DESKTOP' ? sourceLabel(source) : source;
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${BADGE_CLASSES[source] ?? DEFAULT_CLASSES}`}>
      {text}{source === 'DESKTOP' && actor === 'agent' && ' · Agent'}
    </span>
  );
}
