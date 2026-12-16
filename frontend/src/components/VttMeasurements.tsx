import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { AlertTriangle, ChevronRight, Layers, List, Lock, RotateCw, XCircle } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { de } from 'date-fns/locale/de';
import { DashboardChart } from './DashboardChart';
import { toLocalDateKey, type DatePreset } from '../lib/dashboard-data';
import { duration, groups, measurementChart, overlap, projectKey, sum, type Measurement } from '../lib/measurements';

const panel = 'rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm';
const muted = 'text-xs text-gray-500 dark:text-gray-400';
const chip = 'flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-md text-gray-600 dark:text-gray-300 aria-pressed:bg-indigo-100 dark:aria-pressed:bg-indigo-500/30 aria-pressed:text-indigo-800 dark:aria-pressed:text-indigo-100';
const disclosure = 'flex min-h-11 cursor-pointer list-none items-center gap-2 py-2.5 hover:bg-gray-100 dark:hover:bg-gray-700/60 [&::-webkit-details-marker]:hidden [details[open]>&>svg:first-child]:rotate-90';
const amount = 'ml-auto shrink-0 font-semibold tabular-nums';
const otherSources = ['TEMPO', 'TOGGL', 'CLOCKIFY', 'MANUAL'];
const desktopShare = { TOGGL: 0, TEMPO: 0, CLOCKIFY: 0, MANUAL: 0, DESKTOP: 100 };

function Mark({ agent }: { agent: boolean }) {
  return <i aria-hidden className="inline-block size-3 shrink-0 rounded-sm bg-cyan-500"
    style={agent ? { backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 2px, #164e63 2px 4px)' } : undefined} />;
}

interface Props {
  timezone: string;
  range: { start: Date; end: Date };
  preset: DatePreset;
  isDarkMode: boolean;
  showAverage: boolean;
  showValues: boolean;
}

function Totals({ total, coverage }: { total: number; coverage: number }) {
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

function MeasurementDay({ rows, collisions, grouped, timezone, expand }: {
  collisions: ReturnType<typeof overlap>;
  rows: Measurement[]; grouped: boolean; timezone: string; expand: boolean;
}) {
  const day = rows[0].day;
  const time = new Intl.DateTimeFormat('de-DE', { timeZone: timezone, timeStyle: 'medium', hourCycle: 'h23' });
  const period = (start: number, end: number) =>
    time.format(Math.round(start / 1000) * 1000) + ' – ' + time.format(Math.round(end / 1000) * 1000);
  const projects = groups(rows, projectKey);
  const warn = <AlertTriangle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" aria-label="Überschneidung" />;
  const count = (n: number) => n + (n === 1 ? ' Messung' : ' Messungen');
  const item = (r: Measurement) => (
    <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-gray-100 px-4 py-2.5 text-sm dark:border-gray-700">
      <span className="flex items-center gap-1.5 text-xs text-cyan-800 dark:text-cyan-200">
        <Mark agent={r.actor === 'agent'} />{r.actor === 'agent' ? 'Agent' : 'Ich'}
      </span>
      <div className="min-w-0 flex-1 break-words">
        {!grouped && <div className="font-medium">{r.project} · {r.ticket || 'Ohne Ticket'}</div>}
        <span>{r.title || 'Ohne Titel'}</span>
        {r.intervals.map(({ start, end, reviewed }, index) =>
          <div key={index} className={muted + ' tabular-nums'}>{period(start, end)}{reviewed && ' · übernommen'}</div>)}
        {r.intervals.reduce((n, i) => n + i.end - i.start, 0) !== r.ms &&
          <span className={muted}>Dauer abweichend vom gemessenen Intervall</span>}
      </div>
      {collisions.ids.has(r.id) && warn}
      <span className="tabular-nums">{duration(r.ms)}</span>
    </div>
  );
  return (
    <section className="border-t border-gray-200 dark:border-gray-700" aria-label={day}>
      <div className="flex flex-wrap items-center gap-2 p-4">
        <h4 className="font-semibold">{format(parseISO(day), 'EEEE, d. MMMM yyyy', { locale: de })}</h4>
        <span className={muted}>{count(rows.length)} · {projects.length} {projects.length === 1 ? 'Projekt' : 'Projekte'}</span>
        <Totals total={sum(rows)} coverage={collisions.coverageMs} />
      </div>
      {collisions.ms > 0 && (
        <details className="mx-4 mb-3 rounded-md bg-amber-50 px-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
          <summary className={disclosure}><ChevronRight size={15} />{warn}{duration(collisions.ms)} h Überschneidung in der Summe</summary>
          <div className="pb-3">
            {collisions.ranges.map(({ start, end, ids }) => (
              <p key={start}>{period(start, end)} · {rows.filter(r => ids.includes(r.id)).map(r => r.ticket || r.title).join(' + ')}</p>
            ))}
            <p>Die Summe enthält jede Messung vollständig. Parallel laufende Zeiten zählen unter „Ohne Überlappung“ nur einmal.</p>
          </div>
        </details>
      )}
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
                      {ticket.some(r => collisions.ids.has(r.id)) && warn}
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

export default function VttMeasurements({ timezone, range, preset, isDarkMode, showAverage, showValues }: Props) {
  const [result, setResult] = useState<{ key: string; rows: Measurement[]; error?: boolean }>();
  const [refresh, setRefresh] = useState(0);
  const [day, setDay] = useState<string | null>(null);
  const [grouped, setGrouped] = useState(true);
  const [hidden, setHidden] = useState<string[]>([]);
  const [project, setProject] = useState('');
  const key = timezone + ':' + refresh;
  useEffect(() => {
    const controller = new AbortController();
    axios.get<Measurement[]>('/api/vtt/measurements', { params: { tz: timezone }, signal: controller.signal })
      .then(({ data }) => {
        if (!Array.isArray(data)) throw Error('Unexpected response');
        if (!controller.signal.aborted) setResult({ key, rows: data });
      }).catch(() => { if (!controller.signal.aborted) setResult({ key, rows: [], error: true }); });
    return () => controller.abort();
  }, [key, timezone]);

  const { all, options, shown, plot } = useMemo(() => {
    const from = toLocalDateKey(range.start);
    const to = toLocalDateKey(range.end);
    const all = (result?.key === key ? result.rows : []).filter(r => preset === 'ALL' || (r.day >= from && r.day <= to));
    const options = new Map(all.map(r => [projectKey(r), [r.client, r.project].filter(Boolean).join(' · ')]));
    const shown = all.filter(r => (!project || projectKey(r) === project) && !hidden.includes(r.actor));
    return { all, options, shown, plot: measurementChart(shown, range, preset, timezone) };
  }, [result, key, range, preset, project, hidden, timezone]);
  const summaries = useMemo(() => groups(shown, r => r.day)
    .sort((a, b) => b[0].day.localeCompare(a[0].day))
    .map(rows => ({ day: rows[0].day, rows, collisions: overlap(rows) })), [shown]);
  const days = day ? summaries.filter(d => d.day === day) : summaries;
  const coverage = summaries.reduce((n, d) => n + d.collisions.coverageMs, 0);
  return (
    <div className="space-y-5 text-gray-900 dark:text-gray-100">
      <div className={panel + ' p-4 sm:p-6'}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">VTT-Messungen</h2>
            <p className={muted}>Abgeschlossene Messungen · getrennt von Buchungen und Exporten</p>
          </div>
          <button type="button" className={chip} onClick={() => setRefresh(n => n + 1)}><RotateCw size={15} />Aktualisieren</button>
        </div>
        {result?.key !== key ? <p role="status" className="mt-4">Messungen werden geladen …</p>
          : result.error ? <p role="alert" className="mt-4 text-red-500">Messungen konnten nicht geladen werden.</p>
          : <>
            <div className="my-4 flex flex-wrap items-center gap-2">
              {(['human', 'agent'] as const).map(actor => (
                <button type="button" key={actor} aria-pressed={!hidden.includes(actor)}
                  onClick={() => { setDay(null); setHidden(prev => prev.includes(actor) ? prev.filter(v => v !== actor) : [...prev, actor]); }}
                  className="flex items-center gap-2 rounded-md border border-cyan-400/50 bg-cyan-500/10 px-3 py-2 text-sm font-medium text-cyan-800 aria-[pressed=false]:line-through aria-[pressed=false]:opacity-60 dark:text-cyan-200">
                  <Mark agent={actor === 'agent'} />VTT · {actor === 'human' ? 'Ich' : 'Agent'}
                </button>
              ))}
              <select aria-label="VTT-Projekt" className="max-w-full rounded-md border border-gray-200 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-700"
                value={project} onChange={e => { setProject(e.target.value); setDay(null); }}>
                <option value="">Alle Projekte</option>
                {[...options].map(([id, name]) => <option value={id} key={id}>{name}</option>)}
              </select>
              <Totals total={sum(shown)} coverage={coverage} />
            </div>
            {shown.length > 0 && <p className={muted + ' mb-2 text-right'}>
              Die Balken zeigen die Summe. Ohne Überlappung zählt jede Sekunde nur einmal.
              {summaries.some(d => d.collisions.unplacedMs !== 0) && ' Korrekturen ohne genaues Zeitintervall bleiben enthalten.'}
            </p>}
            {shown.length ? <DashboardChart {...plot} excludedSources={otherSources} sourcePercentages={desktopShare}
              selectedDay={day} isDarkMode={isDarkMode} dailyLimit={null} showDailyLimit={false}
              showAverage={showAverage} showChartValues={showValues} onSelectDay={d => setDay(prev => prev === d ? null : d)} />
              : <p className={muted}>{all.length ? 'Keine Messungen für diese Filter.' : 'Keine abgeschlossenen Messungen im Zeitraum.'}</p>}
          </>}
      </div>
      {shown.length > 0 && <div className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h3 className="flex flex-wrap items-center gap-2 font-semibold">
              {day ? 'Details für ' + format(parseISO(day), 'dd.MM.yyyy') : 'Alle Messungen im Zeitraum'}
              {day && <button className={chip} onClick={() => setDay(null)}><XCircle size={15} />Auswahl aufheben</button>}
            </h3>
            <p className={muted + ' flex items-center gap-1'}><Lock size={12} />Nur lesen · {timezone} · Anzeige auf Sekunden gerundet</p>
          </div>
          <div role="group" aria-label="Messungen anzeigen" className="inline-flex rounded-lg bg-gray-50 p-1 dark:bg-gray-700">
            <button type="button" className={chip} aria-pressed={grouped} onClick={() => setGrouped(true)}><Layers size={15} />Gruppiert</button>
            <button type="button" className={chip} aria-pressed={!grouped} onClick={() => setGrouped(false)}><List size={15} />Einzeln</button>
          </div>
        </div>
        {days.length ? days.map(({ day, rows, collisions }, i) => <MeasurementDay key={day} rows={rows} collisions={collisions} grouped={grouped} timezone={timezone} expand={i === 0} />)
          : <p className="p-4">Keine Messungen an diesem Tag.</p>}
        <div className="flex flex-wrap items-center gap-3 border-t border-gray-200 p-4 dark:border-gray-700">
          Gesamt <Totals total={days.reduce((n, d) => n + sum(d.rows), 0)}
            coverage={days.reduce((n, d) => n + d.collisions.coverageMs, 0)} />
        </div>
      </div>}
    </div>
  );
}
