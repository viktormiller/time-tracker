import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import { Pencil, Trash2 } from 'lucide-react';
import { type Catalog, apiErrorMessage, cardClass, inputClass, primaryButtonClass } from './types';

const API_URL = '/api';

interface Unmapped { source: string; match_value: string; entries: number; hours: number }
interface Rule { id: string; source: string; match_value: string; project_id: string | null; client_id?: string }
interface HoursRow { project_id: string; hours: number; by_source: Record<string, number> }

const th = 'px-3 py-2 text-left text-xs font-semibold uppercase text-gray-500 dark:text-gray-400';
const td = 'px-3 py-2 text-sm text-gray-800 dark:text-gray-100';

type Target = { project_id: string } | { client_id: string };

function MappingEditor({ catalog, row, onSave, onCancel }: {
  catalog: Catalog; row: Unmapped | Rule;
  onSave: (target: Target) => Promise<void>; onCancel?: () => void;
}) {
  const initialProject = 'project_id' in row ? row.project_id : null;
  const [clientId, setClientId] = useState(() => catalog.projects.find(p => p.id === initialProject)?.client_id
    ?? ('client_id' in row ? row.client_id : '') ?? '');
  const [projectId, setProjectId] = useState(initialProject ?? '');
  const [saving, setSaving] = useState(false);
  const projects = catalog.projects.filter(p => p.client_id === clientId)
    .sort((a, b) => Number(a.archived) - Number(b.archived));
  const save = async () => {
    if (saving || !clientId) return;
    setSaving(true);
    try {
      await onSave(projectId ? { project_id: projectId } : { client_id: clientId });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className={onCancel ? 'flex flex-wrap items-center gap-2' :
      'grid grid-cols-[minmax(8rem,1fr)_minmax(9rem,1.2fr)_auto] items-center gap-2'}>
      <select aria-label={`Kunde für ${row.match_value}`} className={inputClass + ' min-w-0 max-w-52'}
        value={clientId} disabled={saving} onChange={e => { setClientId(e.target.value); setProjectId(''); }}>
        <option value="">Kunde wählen</option>
        {catalog.clients.map(c => <option key={c.id} value={c.id}>{c.name}{c.archived && ' (archiviert)'}</option>)}
      </select>
      <select aria-label={`Projekt für ${row.match_value}`} className={inputClass + ' min-w-0 max-w-56'}
        value={projectId} disabled={saving || !clientId} onChange={e => setProjectId(e.target.value)}>
        <option value="">Ohne Projekt</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.key} {p.name}{p.archived && ' (archiviert)'}</option>)}
      </select>
      <button className={primaryButtonClass} disabled={!clientId || saving}
        aria-label={`Regel für ${row.match_value} speichern`} onClick={save}>Speichern</button>
      {onCancel && <button className="px-2" disabled={saving} onClick={onCancel}>Abbrechen</button>}
    </div>
  );
}

export function MappingTab({ catalog }: { catalog: Catalog }) {
  const [unmapped, setUnmapped] = useState<Unmapped[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [hours, setHours] = useState<HoursRow[]>([]);
  const [from, setFrom] = useState(format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [to, setTo] = useState(format(endOfMonth(new Date()), 'yyyy-MM-dd'));
  const [error, setError] = useState<string | null>(null);
  const [hoursError, setHoursError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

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

  const clientLabel = (id: string) => catalog.clients.find(c => c.id === id)?.name ?? id;
  const projectLabel = (id: string) => {
    const p = catalog.projects.find((x) => x.id === id);
    return p ? `${clientLabel(p.client_id)} · ${p.key} ${p.name}` : id;
  };

  const rowKey = (row: Unmapped) => `${row.source}|${row.match_value}`;

  const assign = async (row: Unmapped | Rule, target: Target) => {
    setError(null);
    try {
      await axios.put(`${API_URL}/import-mapping/rules`, { source: row.source, match_value: row.match_value, ...target });
      setEditing(null);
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

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className={cardClass}>
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-1">Importierte Namen ohne Zuordnung</h2>
        <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
          Wähle einen Kunden und bei Bedarf ein Projekt. Die Regel gilt für alle bisherigen und künftigen
          Einträge mit diesem Namen aus derselben Quelle. Bei Tempo zählt das Jira-Projektkürzel.
          Die ursprünglichen Buchungen bleiben unverändert.
        </p>
        {unmapped.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Alle importierten Namen sind zugeordnet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr><th className={th}>Quelle</th><th className={th}>Name</th><th className={th}>Einträge</th><th className={th}>Stunden</th><th className={th}>Kunde und optionales Projekt</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {unmapped.map((row) => (
                  <tr key={rowKey(row)}>
                    <td className={td}>{row.source}</td>
                    <td className={td}>{row.match_value}</td>
                    <td className={td}>{row.entries}</td>
                    <td className={td}>{row.hours.toFixed(1)}</td>
                    <td className={td}>
                      <MappingEditor catalog={catalog} row={row} onSave={target => assign(row, target)} />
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
              <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm text-gray-800 dark:text-gray-100">
                <span>{rule.source} · {rule.match_value} &rarr; {rule.project_id
                  ? projectLabel(rule.project_id) : clientLabel(rule.client_id ?? '') + ' · Ohne Projekt'}</span>
                {editing === rule.id ? (
                  <MappingEditor catalog={catalog} row={rule} onSave={target => assign(rule, target)} onCancel={() => setEditing(null)} />
                ) : (
                  <div className="flex gap-1">
                    <button className="rounded-lg p-2 hover:bg-gray-100 dark:hover:bg-gray-700"
                      aria-label={`Regel ${rule.match_value} bearbeiten`} onClick={() => setEditing(rule.id)}>
                      <Pencil size={16} />
                    </button>
                    <button onClick={() => removeRule(rule.id)}
                      className="rounded-lg p-2 text-red-600 hover:bg-red-100 dark:text-red-400 dark:hover:bg-red-900/20"
                      aria-label={`Regel ${rule.match_value} entfernen`}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={cardClass}>
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Importierte Stunden pro Projekt</h2>
        <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">Direkt einem Kunden zugewiesene Stunden erscheinen im Dashboard unter „Ohne Projekt“.</p>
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
