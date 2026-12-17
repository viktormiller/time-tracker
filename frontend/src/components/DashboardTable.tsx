import { memo, useCallback, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, Lock, Pencil, Trash2, XCircle } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { de } from 'date-fns/locale/de';
import { buildDashboardTable, type MeasurementRow } from '../lib/dashboard-table';
import { clientName, projectName } from '../lib/catalog-filter';
import { formatEntryDates, type ParsedTimeEntry, type SortKey, type SortDirection, type TimeEntry } from '../lib/dashboard-data';
import { duration, periodFormatter, type Measurement } from '../lib/measurements';
import { isLockedSource } from '../lib/sources';
import { MeasurementGrouping, MeasurementItem, OverlapNotice } from './MeasurementDetails';
import { ProjectCell } from './ProjectCell';
import { SourceBadge } from './SourceBadge';

interface Props {
  entries: ParsedTimeEntry[];
  measurements: Measurement[];
  day: string | null;
  timezone: string;
  jiraBaseUrl: string | null;
  onClearDay: () => void;
  onEdit: (entry: TimeEntry) => void;
  onDelete: (id: string) => void;
  onDeleteSelected: (ids: string[]) => void;
}

const columns: [SortKey, string, string][] = [
  ['date', 'Datum', 'w-40'], ['source', 'Quelle', 'w-36'], ['client', 'Kunde', 'w-[14%]'],
  ['project', 'Projekt', 'w-[16%]'], ['description', 'Beschreibung', ''], ['duration', 'Dauer', 'w-28'],
];

export function DashboardTable({ entries, measurements, day, timezone, jiraBaseUrl, onClearDay, onEdit, onDelete, onDeleteSelected }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({ key: 'date', direction: 'desc' });
  const [grouped, setGrouped] = useState(true);
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const data = useMemo(() => buildDashboardTable(entries, measurements, day, sort, grouped),
    [entries, measurements, day, sort, grouped]);
  const dates = useMemo(() => formatEntryDates(entries, timezone), [entries, timezone]);
  const period = useMemo(() => periodFormatter(timezone), [timezone]);
  const selected = data.selectable.filter(id => selection.has(id));
  const allSelected = selected.length > 0 && selected.length === data.selectable.length;
  const toggle = useCallback((id: string) => {
    setSelection(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const hasMeasurements = measurements.length > 0;
  const title = hasMeasurements ? 'Buchungen und Messungen' : 'Buchungen';

  return (
    <section className="rounded-xl border border-gray-100 bg-white text-gray-800 shadow-sm dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h3 className="text-lg font-semibold">{title} {day ? 'am ' + format(parseISO(day), 'dd.MM.yyyy') : 'im Zeitraum'}</h3>
          {hasMeasurements && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Messungen sind ungebucht und schreibgeschützt. CSV und PDF enthalten nur Buchungen.
          </p>}
        </div>
        {day && <button onClick={onClearDay} className="flex items-center gap-1 text-sm text-indigo-600 dark:text-indigo-300">
          <XCircle size={15} />Auswahl aufheben
        </button>}
        {hasMeasurements && <MeasurementGrouping grouped={grouped} setGrouped={setGrouped} />}
      </div>
      {data.overlaps.length > 0 && <div className="max-h-40 overflow-auto">
        {data.overlaps.map(d => <OverlapNotice key={d.day} {...d} period={period} showDate={!day} />)}
      </div>}
      <div className="max-h-[min(65vh,36rem)] overflow-auto">
        <table className="w-full min-w-[960px] table-fixed text-left text-sm" aria-label={title}>
          <thead className="sticky top-0 z-10 bg-gray-50 text-gray-500 shadow-sm dark:bg-gray-700 dark:text-gray-300">
            <tr>
              <th className="w-10 px-3">
                <input type="checkbox" checked={allSelected} disabled={!data.selectable.length}
                  aria-label="Alle bearbeitbaren Buchungen auswählen"
                  onChange={() => setSelection(new Set(allSelected ? [] : data.selectable))} />
              </th>
              {columns.map(([key, label, width]) => {
                const active = sort.key === key;
                const Icon = active ? sort.direction === 'asc' ? ArrowUp : ArrowDown : ArrowUpDown;
                return <th key={key} className={width} aria-sort={active ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
                  <button type="button" className={'flex w-full items-center gap-1 px-3 py-3 font-medium hover:bg-gray-100 dark:hover:bg-gray-600 ' +
                    (key === 'duration' ? 'justify-end' : '')}
                    onClick={() => setSort({ key, direction: active && sort.direction === 'asc' ? 'desc' : 'asc' })}>
                    {label} <Icon size={14} className={active ? '' : 'opacity-40'} />
                  </button>
                </th>;
              })}
              <th className="w-28 px-3 text-right font-medium">
                {selected.length ? <button onClick={() => onDeleteSelected(selected)}
                  className="inline-flex items-center gap-1 rounded bg-red-50 p-1 text-xs text-red-700 dark:bg-red-900/30 dark:text-red-300">
                  <Trash2 size={14} /> {selected.length} löschen
                </button> : 'Aktionen'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
            {data.rows.map(row => 'items' in row
              ? <MeasuredRow key={'measurement:' + row.id} row={row} period={period} />
              : <TimeEntryRow key={row.id} entry={row} formattedDate={dates.get(row.id) ?? ''}
                  isSelected={selection.has(row.id)} jiraBaseUrl={jiraBaseUrl} onToggleSelect={toggle}
                  onEdit={onEdit} onDelete={onDelete} />)}
          </tbody>
        </table>
        {!data.rows.length && <p className="p-8 text-center text-gray-500 dark:text-gray-400">
          Keine Einträge {day ? 'an diesem Tag' : 'im gewählten Zeitraum'}.
        </p>}
      </div>
      {data.rows.length > 0 && <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-gray-200 p-4 text-sm tabular-nums dark:border-gray-700">
        {hasMeasurements && <>
          <span>{data.booked.toFixed(2)} h gebucht</span>
          <span className="text-cyan-800 dark:text-cyan-200">{duration(data.measuredMs)} h gemessen</span>
          <span className="text-xs text-gray-500 dark:text-gray-400">Ohne Überlappung {duration(data.coverageMs)} h gemessen</span>
        </>}
        <strong className="text-base text-indigo-600 dark:text-indigo-300">Gesamt {(data.booked + data.measuredMs / 3_600_000).toFixed(2)} h</strong>
      </div>}
    </section>
  );
}

function MeasuredRow({ row, period }: { row: MeasurementRow; period: ReturnType<typeof periodFormatter> }) {
  const first = row.items[0];
  const titles = new Set(row.items.map(item => item.title));
  const actors = new Set(row.items.map(item => item.actor));
  const collision = row.items.some(item => row.overlaps.has(item.id));
  return (
    <tr className="bg-cyan-50/40 dark:bg-cyan-500/[0.035]">
      <td className="px-3">{collision && <AlertTriangle size={15} aria-label="Überschneidung" className="text-amber-500" />}</td>
      <td className="px-3 py-3 text-gray-600 dark:text-gray-300">{format(parseISO(first.day), 'EE dd.MM.yyyy', { locale: de })}</td>
      <td className="px-3 py-3">
        <SourceBadge source="DESKTOP" />
        <div className="mt-1 text-xs text-cyan-800 dark:text-cyan-200">
          Gemessen · {actors.size > 1 ? 'Ich + Agent' : first.actor === 'agent' ? 'Agent' : 'Ich'}
        </div>
      </td>
      <td className="break-words px-3 py-3">{clientName(row)}</td>
      <td className="break-words px-3 py-3 font-medium">{row.project}</td>
      <td className="break-words px-3 py-3">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
            <ChevronRight size={15} className="shrink-0 transition-transform group-open:rotate-90" />
            <span>
              {first.ticket && <strong className="mr-2 text-cyan-800 dark:text-cyan-300">{first.ticket}</strong>}
              {titles.size === 1 && (first.title || 'Ohne Titel')}
              {row.items.length > 1 && <span className="block text-xs text-gray-500 dark:text-gray-400">{row.items.length} Messungen</span>}
            </span>
          </summary>
          {row.items.map(item => <MeasurementItem key={item.id} row={item} grouped overlaps={row.overlaps} period={period} />)}
        </details>
      </td>
      <td className="px-3 py-3 text-right font-mono">
        {row.duration.toFixed(2)} h
        <span className="block text-xs text-gray-500 dark:text-gray-400">{duration(row.duration * 3_600_000)}</span>
      </td>
      <td className="px-3 text-right text-gray-400"><Lock className="inline-block" size={16} aria-label="Nur lesen" /></td>
    </tr>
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
  return (
    <tr
      className={`hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors group ${isSelected ? 'bg-indigo-50/50 dark:bg-indigo-900/20' : ''}`}
    >
      <td className="px-3 py-3">
        <input
          type="checkbox"
          aria-label={'Buchung auswählen ' + (entry.description || entry.project || formattedDate)}
          checked={isSelected}
          disabled={isLockedSource(entry.source)}
          onChange={() => onToggleSelect(entry.id)}
          className="rounded border-gray-300 dark:border-gray-600 text-indigo-600 focus:ring-indigo-500"
        />
      </td>
      <td className="px-3 py-3 text-gray-600 dark:text-gray-300">{formattedDate}</td>
      <td className="px-3 py-3">
        <SourceBadge source={entry.source} />
        {entry.source === 'DESKTOP' && <span className="mt-1 block text-xs">Gebucht</span>}
        {entry.source === 'DESKTOP' && (entry.desktopMixed || entry.desktopAgentMs) ? (
          <span className="block text-xs text-cyan-800 dark:text-cyan-200">
            {entry.desktopMixed ? 'Gemischt · ohne Aufteilung'
              : 'davon Agent ' + ((entry.desktopAgentMs ?? 0) / 3_600_000).toFixed(2) + ' h'}
          </span>
        ) : null}
      </td>
      <td className="break-words px-3 py-3">{clientName(entry)}</td>
      <td className="break-words px-3 py-3" title={entry.project}>
        {entry.catalogProject !== undefined ? <>
          <div className="font-medium">{projectName(entry)}</div>
          {entry.source === 'TEMPO' && <div className="text-xs">
            <ProjectCell project={entry.project.split(' ')[0]} source={entry.source} jiraBaseUrl={jiraBaseUrl} />
          </div>}
        </> : <ProjectCell project={projectName(entry)} source={entry.source} jiraBaseUrl={jiraBaseUrl} />}
      </td>
      <td
        className="px-3 py-3 text-gray-500 dark:text-gray-400 break-words"
        title={entry.description}
      >
        {entry.description}
      </td>
      <td className="px-3 py-3 text-right font-mono text-gray-700 dark:text-gray-300">
        {entry.duration.toFixed(2)} h
      </td>
      <td className="px-3 py-3 text-right">
        {isLockedSource(entry.source) ? (
          <span className="inline-block text-gray-400" title="In VTT Desktop gebucht und hier geschützt">
            <Lock size={16} aria-label="Geschützt" />
          </span>
        ) : (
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
