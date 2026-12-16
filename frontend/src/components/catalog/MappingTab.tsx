import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import { Trash2 } from 'lucide-react';
import { type Catalog, apiErrorMessage, cardClass, inputClass, primaryButtonClass } from './types';

const API_URL = '/api';

interface Unmapped { source: string; match_value: string; entries: number; hours: number }
interface Rule { id: string; source: string; match_value: string; project_id: string }
interface HoursRow { project_id: string; hours: number; by_source: Record<string, number> }

const th = 'px-3 py-2 text-left text-xs font-semibold uppercase text-gray-500 dark:text-gray-400';
const td = 'px-3 py-2 text-sm text-gray-800 dark:text-gray-100';

export function MappingTab({ catalog }: { catalog: Catalog }) {
  const [unmapped, setUnmapped] = useState<Unmapped[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [hours, setHours] = useState<HoursRow[]>([]);
  const [from, setFrom] = useState(format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [to, setTo] = useState(format(endOfMonth(new Date()), 'yyyy-MM-dd'));
  const [error, setError] = useState<string | null>(null);
  const [hoursError, setHoursError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});

  const loadMapping = useCallback(async (signal?: AbortSignal) => {
    try {
      const [u, r] = await Promise.all([
        axios.get<Unmapped[]>(`${API_URL}/import-mapping/unmapped`, { signal }),
        axios.get<Rule[]>(`${API_URL}/import-mapping/rules`, { signal }),
      ]);
      if (signal?.aborted) return;
      setUnmapped(u.data);
      setRules(r.data);
      setError(null);
    } catch (err) {
      if (signal?.aborted) return;
      setUnmapped([]);
      setRules([]);
      setError(apiErrorMessage(err, 'Die Import-Zuordnung konnte nicht geladen werden.'));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void Promise.resolve().then(() => { if (!signal.aborted) return loadMapping(signal); });
    return () => controller.abort();
  }, [loadMapping]);

  useEffect(() => {
    if (!from || !to) return;
    let cancelled = false;
    axios
      .get<HoursRow[]>(`${API_URL}/import-mapping/hours`, { params: { from, to } })
      .then((res) => { if (!cancelled) { setHours(res.data); setHoursError(null); } })
      .catch((err) => {
        if (cancelled) return;
        setHours([]);
        setHoursError(apiErrorMessage(err, 'Die importierten Stunden konnten nicht geladen werden.'));
      });
    return () => { cancelled = true; };
  }, [from, to, rules]);

  const projectLabel = (id: string) => {
    const p = catalog.projects.find((x) => x.id === id);
    return p ? `${p.key} ${p.name}` : id;
  };

  const rowKey = (row: Unmapped) => `${row.source}|${row.match_value}`;

  const assign = async (row: Unmapped) => {
    const project_id = picks[rowKey(row)];
    if (!project_id) return;
    setError(null);
    try {
      await axios.put(`${API_URL}/import-mapping/rules`, { source: row.source, match_value: row.match_value, project_id });
      await loadMapping();
    } catch (err) {
      setError(apiErrorMessage(err, 'Die Regel konnte nicht gespeichert werden.'));
    }
  };

  const removeRule = async (id: string) => {
    setError(null);
    try {
      await axios.delete(`${API_URL}/import-mapping/rules/${id}`);
      await loadMapping();
    } catch (err) {
      setError(apiErrorMessage(err, 'Die Regel konnte nicht gelöscht werden.'));
    }
  };

  const activeProjects = catalog.projects.filter((p) => !p.archived);
  const archivedProjects = catalog.projects.filter((p) => p.archived);

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className={cardClass}>
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Importierte Namen ohne Projekt</h2>
        {unmapped.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Jeder importierte Name hat ein Projekt.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr><th className={th}>Quelle</th><th className={th}>Name</th><th className={th}>Einträge</th><th className={th}>Stunden</th><th className={th}>Projekt</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {unmapped.map((row) => (
                  <tr key={rowKey(row)}>
                    <td className={td}>{row.source}</td>
                    <td className={td}>{row.match_value}</td>
                    <td className={td}>{row.entries}</td>
                    <td className={td}>{row.hours.toFixed(1)}</td>
                    <td className={td}>
                      <div className="flex gap-2">
                        <select
                          aria-label={`Projekt für ${row.match_value}`}
                          className={inputClass}
                          value={picks[rowKey(row)] ?? ''}
                          onChange={(e) => setPicks({ ...picks, [rowKey(row)]: e.target.value })}
                        >
                          <option value="">Projekt wählen</option>
                          {activeProjects.map((p) => (
                            <option key={p.id} value={p.id}>{p.key} {p.name}</option>
                          ))}
                          {archivedProjects.map((p) => (
                            <option key={p.id} value={p.id}>{p.key} {p.name} (archiviert)</option>
                          ))}
                        </select>
                        <button
                          className={primaryButtonClass}
                          disabled={!picks[rowKey(row)]}
                          aria-label={`Regel für ${row.match_value} speichern`}
                          onClick={() => assign(row)}
                        >
                          Speichern
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className={cardClass}>
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Regeln</h2>
        {rules.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Noch keine Regeln.</p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-center justify-between gap-3 py-2 text-sm text-gray-800 dark:text-gray-100">
                <span>{rule.source}: {rule.match_value} &rarr; {projectLabel(rule.project_id)}</span>
                <button
                  onClick={() => removeRule(rule.id)}
                  className="p-2 hover:bg-red-100 dark:hover:bg-red-900/20 text-red-600 dark:text-red-400 rounded-lg transition"
                  title="Entfernen"
                  aria-label={`Regel ${rule.match_value} entfernen`}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={cardClass}>
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Importierte Stunden pro Projekt</h2>
        <div className="flex flex-wrap items-end gap-4 mb-4">
          <div>
            <label htmlFor="hours-from" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Von</label>
            <input id="hours-from" type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label htmlFor="hours-to" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Bis</label>
            <input id="hours-to" type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        {hoursError && <p className="mb-2 text-sm text-red-600 dark:text-red-400">{hoursError}</p>}
        {hours.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Keine importierten Stunden in diesem Zeitraum.</p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700">
            {hours.map((h) => (
              <li key={h.project_id} className="flex justify-between py-2 text-sm text-gray-800 dark:text-gray-100">
                <span>{projectLabel(h.project_id)}</span>
                <span className="font-medium">{h.hours.toFixed(1)} h</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
