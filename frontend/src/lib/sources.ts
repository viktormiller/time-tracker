export const SOURCE_LABELS: Record<string, string> = {
  TOGGL: 'Toggl',
  TEMPO: 'Tempo',
  CLOCKIFY: 'Clockify',
  MANUAL: 'Manual',
  DESKTOP: 'VTT Desktop',
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

/** Rows of these sources are created elsewhere and cannot be edited or deleted here. */
export function isLockedSource(source: string): boolean {
  return source === 'DESKTOP';
}

/** Source column of the CSV and PDF export. Agent timers get their own value,
 * so parallel agent time can be told apart in an invoice. */
export function exportSource(entry: { source: string; desktopActor?: 'human' | 'agent' }): string {
  return entry.source === 'DESKTOP' && entry.desktopActor === 'agent' ? 'DESKTOP (Agent)' : entry.source;
}
