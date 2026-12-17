import { useMemo, useState } from 'react';
import type { useMeasurementFeed } from '../hooks/useMeasurementFeed';
import { AlertTriangle, CheckCircle2, ChevronRight, Layers, List, Lock, RotateCw, XCircle } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { de } from 'date-fns/locale/de';
import { duration, periodFormatter, groups, type overlap, projectKey, sum, type Measurement, type summarizeDays } from '../lib/measurements';

const panel = 'rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm';
const muted = 'text-xs text-gray-500 dark:text-gray-400';
const chip = 'flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-md text-gray-600 dark:text-gray-300 aria-pressed:bg-indigo-100 dark:aria-pressed:bg-indigo-500/30 aria-pressed:text-indigo-800 dark:aria-pressed:text-indigo-100';
const disclosure = 'flex min-h-11 cursor-pointer list-none items-center gap-2 py-2.5 hover:bg-gray-100 dark:hover:bg-gray-700/60 [&::-webkit-details-marker]:hidden [details[open]>&>svg:first-child]:rotate-90';
const amount = 'ml-auto shrink-0 font-semibold tabular-nums';

export function Mark({ agent }: { agent: boolean }) {
  return <i aria-hidden className="inline-block size-3 shrink-0 rounded-sm bg-cyan-500"
    style={agent ? { backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 2px, #164e63 2px 4px)' } : undefined} />;
}

export function Totals({ total, coverage }: { total: number; coverage: number }) {
  return (
    <dl className="ml-auto flex flex-wrap justify-end gap-x-5 gap-y-1 text-right tabular-nums">
      <div>
        <dt className={muted}>Summe</dt>
        <dd className="font-semibold">{duration(total)} h</dd>
      </div>
      <div>
        <dt className={muted}>Ohne Überlappung</dt>
        <dd className="font-semibold text-cyan-800 dark:text-cyan-200">{duration(coverage)} h</dd>
      </div>
    </dl>
  );
}

function Warning() {
  return <AlertTriangle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" aria-label="Überschneidung" />;
}

export function MeasurementItem({ row: r, overlaps, grouped, period }: {
  row: Measurement; overlaps: Set<string>; grouped: boolean; period: ReturnType<typeof periodFormatter>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-gray-100 px-4 py-2.5 text-sm dark:border-gray-700">
      <span className="flex items-center gap-1.5 text-xs text-cyan-800 dark:text-cyan-200">
        <Mark agent={r.actor === 'agent'} />{r.actor === 'agent' ? 'Agent' : 'Ich'}
      </span>
      <div className="min-w-0 flex-1 break-words">
        {!grouped && <div className="font-medium">{r.client && r.client + ' · '}{r.project} · {r.ticket || 'Ohne Ticket'}</div>}
        <span>{r.title || 'Ohne Titel'}</span>
        {r.intervals.map(({ start, end, reviewed }, index) =>
          <div key={index} className={muted + ' tabular-nums'}>{period(start, end)}{reviewed && ' · übernommen'}</div>)}
        {r.intervals.reduce((n, i) => n + i.end - i.start, 0) !== r.ms &&
          <span className={muted}>Dauer abweichend vom gemessenen Intervall</span>}
      </div>
      {overlaps.has(r.id) && <Warning />}
      <span className="tabular-nums">{duration(r.ms)}</span>
    </div>
  );
}

export function OverlapNotice({ rows, collisions, period, showDate = false }: {
  rows: Measurement[]; collisions: ReturnType<typeof overlap>;
  period: ReturnType<typeof periodFormatter>; showDate?: boolean;
}) {
  return collisions.ms > 0 && (
    <details className="mx-4 mb-3 rounded-md bg-amber-50 px-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
      <summary className={disclosure}><ChevronRight size={15} /><Warning />{showDate && format(parseISO(rows[0].day), 'dd.MM.yyyy') + ' · '}{duration(collisions.ms)} h Überschneidung in der Summe</summary>
      <div className="pb-3">
        {collisions.ranges.map(({ start, end, ids }) => (
          <p key={start}>{period(start, end)} · {rows.filter(r => ids.includes(r.id)).map(r => r.ticket || r.title).join(' + ')}</p>
        ))}
        <p>Die Summe enthält jede Messung vollständig. Parallel laufende Zeiten zählen unter „Ohne Überlappung“ nur einmal.</p>
      </div>
    </details>
  );
}

function MeasurementDay({ rows, collisions, grouped, timezone, expand }: {
  collisions: ReturnType<typeof overlap>;
  rows: Measurement[]; grouped: boolean; timezone: string; expand: boolean;
}) {
  const day = rows[0].day;
  const projects = groups(rows, projectKey);
  const period = periodFormatter(timezone);
  const count = (n: number) => n + (n === 1 ? ' Messung' : ' Messungen');
  const item = (r: Measurement) => <MeasurementItem key={r.id} row={r} grouped={grouped}
    overlaps={collisions.ids} period={period} />;
  return (
    <section className="border-t border-gray-200 dark:border-gray-700" aria-label={day}>
      <div className="flex flex-wrap items-center gap-2 p-4">
        <h4 className="font-semibold">{format(parseISO(day), 'EEEE, d. MMMM yyyy', { locale: de })}</h4>
        <span className={muted}>{count(rows.length)} · {projects.length} {projects.length === 1 ? 'Projekt' : 'Projekte'}</span>
        <Totals total={sum(rows)} coverage={collisions.coverageMs} />
      </div>
      <OverlapNotice rows={rows} collisions={collisions} period={period} />
      {grouped ? projects.map(project => {
        const first = project[0];
        const tickets = groups(project, r => r.ticket);
        return (
          <details key={projectKey(first)} open={expand && project.length > 1} className="border-t border-gray-100 dark:border-gray-700 [&[open]>summary]:bg-cyan-500/10">
            <summary className={disclosure + ' px-4 text-sm'}>
              <ChevronRight size={16} className="shrink-0" />
              <span className="min-w-0 flex-1 break-words font-semibold">
                {first.project} <span className={muted + ' font-normal'}>{first.client}</span>
                <span className={'block font-normal sm:ml-3 sm:inline ' + muted}>
                  {tickets.length} {tickets.length === 1 ? 'Ticket' : 'Tickets'} · {count(project.length)}
                </span>
              </span>
              <span className={amount}>{duration(sum(project))}</span>
            </summary>
            <div className="bg-gray-50 pl-3 dark:bg-gray-900/40 sm:pl-7">
              {tickets.map(ticket => {
                const ref = ticket[0].ticket;
                const titles = [...new Set(ticket.map(r => r.title).filter(Boolean))];
                return (
                  <details key={ref} open={expand && ticket.length > 1} className="border-t border-gray-100 dark:border-gray-700">
                    <summary className={disclosure + ' px-4 text-sm'}>
                      <ChevronRight size={15} className="shrink-0" />
                      <span className="min-w-0 flex-1 break-words">
                        <span className="font-semibold text-cyan-800 dark:text-cyan-300">{ref || 'Ohne Ticket'}</span>
                        <span className="block sm:ml-3 sm:inline">{titles.length === 1 ? titles[0] : ''}</span>
                        <span className={'block sm:ml-3 sm:inline ' + muted}>{count(ticket.length)}</span>
                      </span>
                      {ticket.some(r => collisions.ids.has(r.id)) && <Warning />}
                      <span className={amount}>{duration(sum(ticket))}</span>
                    </summary>
                    <div className="sm:pl-6">{ticket.map(item)}</div>
                  </details>
                );
              })}
            </div>
          </details>
        );
      }) : rows.map(item)}
    </section>
  );
}

export function MeasurementStatus({ sync, timezone }: {
  sync: ReturnType<typeof useMeasurementFeed>; timezone: string;
}) {
  const { feed, pending, refresh } = sync;
  const clock = useMemo(() => new Intl.DateTimeFormat('de-DE', {
    timeZone: timezone, dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23',
  }), [timezone]);

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-gray-600 dark:text-gray-300">
      {feed?.checkedAt && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <div className="flex items-center gap-1.5">
            {feed.failed
              ? <AlertTriangle aria-hidden size={14} className="text-amber-600 dark:text-amber-400" />
              : <CheckCircle2 aria-hidden size={14} className="text-emerald-600 dark:text-emerald-400" />}
            {feed.lastSync
              ? <span>Letzter VTT-Sync <time dateTime={feed.lastSync}>{clock.format(new Date(feed.lastSync))}</time></span>
              : <span>Noch kein VTT-Sync</span>}
          </div>
          <div>Zuletzt geprüft <time dateTime={feed.checkedAt.toISOString()}>{clock.format(feed.checkedAt)}</time></div>
          <div className={muted}>Alle 30 s · {timezone}</div>
        </div>
      )}
      <button type="button" className={chip + ' ml-auto'} onClick={refresh} disabled={pending} aria-busy={pending}>
        <RotateCw size={15} className={pending ? 'motion-safe:animate-spin' : ''} />Aktualisieren
      </button>
      {feed?.failed && <p role="alert" className="w-full text-sm text-amber-800 dark:text-amber-300">
        {feed.rows ? 'Aktualisierung fehlgeschlagen. Der letzte Stand bleibt sichtbar.' : 'Messungen konnten nicht geladen werden.'}
        {' '}Automatischer Neuversuch in spätestens 30 Sekunden.
      </p>}
      {!feed?.rows && !feed?.failed && <p role="status" className="text-sm">Messungen werden geladen …</p>}
    </div>
  );
}

export function MeasurementGrouping({ grouped, setGrouped }: { grouped: boolean; setGrouped: (next: boolean) => void }) {
  return (
    <div role="group" aria-label="Messungen anzeigen" className="inline-flex rounded-lg bg-gray-50 p-1 dark:bg-gray-700">
      <button type="button" className={chip} aria-pressed={grouped} onClick={() => setGrouped(true)}><Layers size={15} />Gruppiert</button>
      <button type="button" className={chip} aria-pressed={!grouped} onClick={() => setGrouped(false)}><List size={15} />Einzeln</button>
    </div>
  );
}

export function MeasurementDetails({ summaries, day, timezone, onClear }: {
  summaries: ReturnType<typeof summarizeDays>; day: string | null; timezone: string;
  onClear: () => void;
}) {
  const [grouped, setGrouped] = useState(true);
  const days = day ? summaries.filter(d => d.day === day) : summaries;
  if (!summaries.length) return null;
  return (
    <div className={panel + ' text-gray-900 dark:text-gray-100'}>
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h3 className="flex flex-wrap items-center gap-2 font-semibold">
              {day ? 'Details für ' + format(parseISO(day), 'dd.MM.yyyy') : 'Alle Messungen im Zeitraum'}
              {day && <button className={chip} onClick={onClear}><XCircle size={15} />Auswahl aufheben</button>}
            </h3>
            <p className={muted + ' flex items-center gap-1'}><Lock size={12} />Nur lesen · {timezone} · Anzeige auf Sekunden gerundet</p>
          </div>
          <MeasurementGrouping grouped={grouped} setGrouped={setGrouped} />
        </div>
        <div key={day ?? 'all'}>
          {days.length ? days.map(({ day, rows, collisions }, i) => <MeasurementDay key={day} rows={rows} collisions={collisions} grouped={grouped} timezone={timezone} expand={i === 0} />)
            : <p className="p-4">Keine Messungen an diesem Tag.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-gray-200 p-4 dark:border-gray-700">
          Gesamt <Totals total={days.reduce((n, d) => n + sum(d.rows), 0)}
            coverage={days.reduce((n, d) => n + d.collisions.coverageMs, 0)} />
        </div>
    </div>
  );
}
