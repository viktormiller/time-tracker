import { useMemo, useState } from 'react';
import { useMeasurementFeed } from '../hooks/useMeasurementFeed';
import { Mark, MeasurementStatus, Totals, MeasurementDetails } from './MeasurementDetails';
import { catalogOptions } from '../lib/catalog-filter';
import { DashboardChart } from './DashboardChart';
import { toLocalDateKey, type DatePreset } from '../lib/dashboard-data';
import { measurementChart, projectKey, sum, summarizeDays } from '../lib/measurements';

const panel = 'rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm';
const muted = 'text-xs text-gray-500 dark:text-gray-400';
const otherSources = ['TEMPO', 'TOGGL', 'CLOCKIFY', 'MANUAL'];
const desktopShare = { TOGGL: 0, TEMPO: 0, CLOCKIFY: 0, MANUAL: 0, DESKTOP: 100 };

interface Props {
  timezone: string;
  range: { start: Date; end: Date };
  preset: DatePreset;
  isDarkMode: boolean;
  showAverage: boolean;
  showValues: boolean;
}

export default function VttMeasurements({ timezone, range, preset, isDarkMode, showAverage, showValues }: Props) {
  const sync = useMeasurementFeed(timezone);
  const { feed } = sync;
  const [day, setDay] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [client, setClient] = useState<string | null>(null);
  const [project, setProject] = useState('');
  const { all, clients, options, shown, plot } = useMemo(() => {
    const from = toLocalDateKey(range.start);
    const to = toLocalDateKey(range.end);
    const all = (feed?.rows ?? []).filter(r => preset === 'ALL' || (r.day >= from && r.day <= to));
    const { clients } = catalogOptions(all, client);
    const scoped = all.filter(r => client === null || r.client === client);
    const options = new Map(scoped.map(r => [projectKey(r), [r.client, r.project].filter(Boolean).join(' · ')]));
    const shown = scoped.filter(r => (!project || projectKey(r) === project) && !hidden.includes(r.actor));
    return { all, clients, options, shown, plot: measurementChart(shown, range, preset, timezone) };
  }, [feed?.rows, range, preset, client, project, hidden, timezone]);
  const summaries = useMemo(() => summarizeDays(shown), [shown]);
  const coverage = summaries.reduce((n, d) => n + d.collisions.coverageMs, 0);
  return (
    <div className="space-y-5 text-gray-900 dark:text-gray-100">
      <div className={panel + ' p-4 sm:p-6'}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">VTT-Messungen</h2>
            <p className={muted}>Abgeschlossene Messungen · getrennt von Buchungen und Exporten</p>
          </div>
          <MeasurementStatus sync={sync} timezone={timezone} />
        </div>
        {feed?.rows && <>
            <div className="my-4 flex flex-wrap items-center gap-2">
              {(['human', 'agent'] as const).map(actor => (
                <button type="button" key={actor} aria-pressed={!hidden.includes(actor)}
                  onClick={() => { setDay(null); setHidden(prev => prev.includes(actor) ? prev.filter(v => v !== actor) : [...prev, actor]); }}
                  className="flex items-center gap-2 rounded-md border border-cyan-400/50 bg-cyan-500/10 px-3 py-2 text-sm font-medium text-cyan-800 aria-[pressed=false]:line-through aria-[pressed=false]:opacity-60 dark:text-cyan-200">
                  <Mark agent={actor === 'agent'} />VTT · {actor === 'human' ? 'Ich' : 'Agent'}
                </button>
              ))}
              <select aria-label="VTT-Kunde" className="max-w-full rounded-md border border-gray-200 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-700"
                value={client === null ? '' : JSON.stringify(client)}
                onChange={e => { setClient(e.target.value ? JSON.parse(e.target.value) : null); setProject(''); setDay(null); }}>
                <option value="">Alle Kunden</option>
                {clients.map(c => <option value={JSON.stringify(c.value)} key={c.value}>{c.label}</option>)}
              </select>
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
      <MeasurementDetails summaries={summaries} day={day} timezone={timezone} onClear={() => setDay(null)} />
    </div>
  );
}
