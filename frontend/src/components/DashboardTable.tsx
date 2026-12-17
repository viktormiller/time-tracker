import { memo, useCallback, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Pencil, Trash2, XCircle } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import {
  formatEntryDates, sortAndFilterTableEntries, type ParsedTimeEntry, type SortKey, type SortDirection, type TimeEntry,
} from '../lib/dashboard-data';
import { isLockedSource } from '../lib/sources';
import { ProjectCell } from './ProjectCell';
import { SourceBadge } from './SourceBadge';

interface Props {
  entries: ParsedTimeEntry[];
  day: string | null;
  timezone: string;
  jiraBaseUrl: string | null;
  onClearDay: () => void;
  onEdit: (entry: TimeEntry) => void;
  onDelete: (id: string) => void;
  onDeleteSelected: (ids: string[]) => void;
}

const columns: [SortKey, string][] = [
  ['date', 'Datum'], ['source', 'Quelle'], ['project', 'Projekt'], ['description', 'Beschreibung'], ['duration', 'Dauer'],
];

export function DashboardTable({ entries, day, timezone, jiraBaseUrl, onClearDay, onEdit, onDelete, onDeleteSelected }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({ key: 'date', direction: 'desc' });
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const { rows, selectable, total } = useMemo(() => {
    const rows = sortAndFilterTableEntries(entries, day, sort);
    return {
      rows,
      selectable: rows.filter(entry => !isLockedSource(entry.source)).map(entry => entry.id),
      total: rows.reduce((sum, entry) => sum + entry.duration, 0),
    };
  }, [entries, day, sort]);
  const dates = useMemo(() => formatEntryDates(entries, timezone), [entries, timezone]);
  const selected = selectable.filter(id => selection.has(id));
  const allSelected = selected.length > 0 && selected.length === selectable.length;
  const toggle = useCallback((id: string) => {
    setSelection(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const title = day ? `Details für ${format(parseISO(day), 'dd.MM.yyyy')}` : 'Alle Einträge im Zeitraum';

  return (
    <section className="flex h-[600px] flex-col rounded-xl border border-gray-100 bg-white text-gray-800 shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 p-6 dark:border-gray-700">
        <h3 className="text-lg font-semibold">{title}</h3>
        {day && <button onClick={onClearDay}
          className="flex items-center gap-1 px-3 py-1 bg-indigo-50 dark:bg-indigo-900 text-indigo-700 dark:text-indigo-300 rounded-full text-sm font-medium hover:bg-indigo-100 dark:hover:bg-indigo-800 transition">
          <XCircle size={14} /> Auswahl aufheben
        </button>}
      </div>
      <div className="flex-1 overflow-auto">
        <table className="w-full text-left text-sm whitespace-nowrap" aria-label={title}>
          <thead className="sticky top-0 z-10 bg-gray-50 text-gray-500 shadow-sm dark:bg-gray-700 dark:text-gray-300">
            <tr>
              <th className="w-10 px-3 py-3">
                <input type="checkbox" checked={allSelected} disabled={!selectable.length}
                  aria-label="Alle bearbeitbaren Einträge auswählen"
                  className="rounded border-gray-300 dark:border-gray-600 text-indigo-600 focus:ring-indigo-500"
                  onChange={() => setSelection(new Set(allSelected ? [] : selectable))} />
              </th>
              {columns.map(([key, label]) => {
                const active = sort.key === key;
                const Icon = active ? sort.direction === 'asc' ? ArrowUp : ArrowDown : ArrowUpDown;
                return <th key={key} aria-sort={active ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
                  <button type="button" className={'flex w-full items-center gap-1 px-6 py-3 font-medium hover:bg-gray-100 dark:hover:bg-gray-600 ' +
                    (key === 'duration' ? 'justify-end' : '')}
                    onClick={() => setSort({ key, direction: active && sort.direction === 'asc' ? 'desc' : 'asc' })}>
                    {label} <Icon size={14} className={active ? '' : 'opacity-40'} />
                  </button>
                </th>;
              })}
              <th className="w-[100px] px-6 py-3 text-right font-medium">
                {selected.length ? <button onClick={() => onDeleteSelected(selected)}
                  className="inline-flex items-center gap-1 rounded bg-red-50 p-1 text-xs text-red-700 dark:bg-red-900/30 dark:text-red-300">
                  <Trash2 size={14} /> {selected.length} löschen
                </button> : 'Aktionen'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {rows.map(row => (
              <TimeEntryRow key={row.id} entry={row} formattedDate={dates.get(row.id) ?? ''}
                isSelected={selection.has(row.id)} jiraBaseUrl={jiraBaseUrl} onToggleSelect={toggle}
                onEdit={onEdit} onDelete={onDelete} />
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="bg-gray-50 dark:bg-gray-700 sticky bottom-0 z-10 shadow-inner">
              <tr>
                <td colSpan={5} className="px-6 py-4 text-right font-bold text-gray-700 dark:text-gray-300">Gesamt:</td>
                <td className="px-6 py-4 text-right font-bold text-indigo-600 dark:text-indigo-400 text-base">
                  {total.toFixed(2)} h
                </td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
        {!rows.length && <p className="p-10 text-center text-gray-400 dark:text-gray-500">
          Keine Einträge {day ? 'an diesem Tag' : 'im gewählten Zeitraum'}.
        </p>}
      </div>
    </section>
  );
}

// --- MEMOIZED TABLE ROW ---
const TimeEntryRow = memo(function TimeEntryRow({
  entry,
  formattedDate,
  isSelected,
  jiraBaseUrl,
  onToggleSelect,
  onEdit,
  onDelete,
}: {
  entry: ParsedTimeEntry;
  formattedDate: string;
  isSelected: boolean;
  jiraBaseUrl: string | null;
  onToggleSelect: (id: string) => void;
  onEdit: (entry: TimeEntry) => void;
  onDelete: (id: string) => void;
}) {
  const locked = isLockedSource(entry.source);
  return (
    <tr
      className={`hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors group ${isSelected ? 'bg-indigo-50/50 dark:bg-indigo-900/20' : ''}`}
    >
      <td className="px-3 py-3">
        {!locked && (
          <input
            type="checkbox"
            aria-label={'Eintrag auswählen ' + (entry.description || entry.project || formattedDate)}
            checked={isSelected}
            onChange={() => onToggleSelect(entry.id)}
            className="rounded border-gray-300 dark:border-gray-600 text-indigo-600 focus:ring-indigo-500"
          />
        )}
      </td>
      <td className="px-6 py-3 text-gray-600 dark:text-gray-300">{formattedDate}</td>
      <td className="px-6 py-3">
        <SourceBadge source={entry.source} actor={entry.desktopActor} />
      </td>
      <td className="px-6 py-3">
        <ProjectCell project={entry.project} label={entry.catalogProject || undefined}
          source={entry.source} jiraBaseUrl={jiraBaseUrl} />
      </td>
      <td
        className="px-6 py-3 text-gray-500 dark:text-gray-400 max-w-md truncate"
        title={entry.description}
      >
        {entry.description}
      </td>
      <td className="px-6 py-3 text-right font-mono text-gray-700 dark:text-gray-300">
        {entry.duration.toFixed(2)} h
      </td>
      <td className="px-6 py-3 text-right">
        {!locked && (
          <div className="flex justify-end gap-2 md:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
            <button
              onClick={() => onEdit(entry)}
              className="p-1 text-gray-400 dark:text-gray-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900 rounded"
              title="Bearbeiten"
            >
              <Pencil size={16} />
            </button>
            <button
              onClick={() => onDelete(entry.id)}
              className="p-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900 rounded"
              title="Löschen"
            >
              <Trash2 size={16} />
            </button>
          </div>
        )}
      </td>
    </tr>
  );
});
