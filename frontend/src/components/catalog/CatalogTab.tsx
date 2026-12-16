import { useState } from 'react';
import axios from 'axios';
import { Plus } from 'lucide-react';
import {
  type Catalog, KEY_HINT, KEY_PATTERN, apiErrorMessage, cardClass, inputClass, primaryButtonClass, secondaryButtonClass,
} from './types';

const API_URL = '/api';

interface Props {
  catalog: Catalog;
  reload: () => Promise<void>;
}

type Editing =
  | { kind: 'client'; id: string; name: string }
  | { kind: 'project'; id: string; key: string; name: string; client_id: string };

export function CatalogTab({ catalog, reload }: Props) {
  const [clientName, setClientName] = useState('');
  const [clientError, setClientError] = useState<string | null>(null);
  const [projectKey, setProjectKey] = useState('');
  const [projectName, setProjectName] = useState('');
  const [projectClient, setProjectClient] = useState('');
  const [keyInvalid, setKeyInvalid] = useState(false);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [editKeyInvalid, setEditKeyInvalid] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [bookedInError, setBookedInError] = useState<{ id: string; message: string } | null>(null);

  const startEdit = (next: Editing) => {
    setEditing(next);
    setEditKeyInvalid(false);
    setEditError(null);
  };

  const cancelEdit = () => setEditing(null);

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditError(null);
    if (editing.kind === 'project' && !KEY_PATTERN.test(editing.key.trim())) {
      setEditKeyInvalid(true);
      return;
    }
    setEditKeyInvalid(false);
    try {
      if (editing.kind === 'client') {
        await axios.patch(`${API_URL}/clients/${editing.id}`, { name: editing.name.trim() });
      } else {
        await axios.patch(`${API_URL}/projects/${editing.id}`, {
          key: editing.key.trim().toUpperCase(),
          name: editing.name.trim(),
          client_id: editing.client_id,
        });
      }
      setEditing(null);
      await reload();
    } catch (err) {
      setEditError(
        editing.kind === 'project'
          ? apiErrorMessage(err, 'Die Änderung konnte nicht gespeichert werden.', 'Dieses Kürzel ist bereits vergeben.')
          : apiErrorMessage(err, 'Die Änderung konnte nicht gespeichert werden.')
      );
    }
  };

  const addClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setClientError(null);
    try {
      await axios.post(`${API_URL}/clients`, { name: clientName.trim() });
      setClientName('');
      await reload();
    } catch (err) {
      setClientError(apiErrorMessage(err, 'Der Kunde konnte nicht hinzugefügt werden.'));
    }
  };

  const addProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setProjectError(null);
    if (!KEY_PATTERN.test(projectKey.trim())) {
      setKeyInvalid(true);
      return;
    }
    setKeyInvalid(false);
    const client_id = projectClient || catalog.clients.find((c) => !c.archived)?.id;
    if (!client_id) {
      setProjectError('Lege zuerst einen Kunden an.');
      return;
    }
    try {
      await axios.post(`${API_URL}/projects`, { key: projectKey.trim().toUpperCase(), name: projectName.trim(), client_id });
      setProjectKey('');
      setProjectName('');
      await reload();
    } catch (err) {
      setProjectError(apiErrorMessage(err, 'Das Projekt konnte nicht hinzugefügt werden.', 'Dieses Kürzel ist bereits vergeben.'));
    }
  };

  const setArchived = async (kind: 'clients' | 'projects', id: string, archived: boolean) => {
    setRowError(null);
    try {
      await axios.patch(`${API_URL}/${kind}/${id}`, { archived });
      await reload();
    } catch (err) {
      setRowError(apiErrorMessage(err, 'Die Änderung konnte nicht gespeichert werden.'));
    }
  };

  const setBookedIn = async (id: string, booked_in: 'VTT' | 'TEMPO') => {
    setBookedInError(null);
    try {
      await axios.patch(`${API_URL}/clients/${id}`, { booked_in });
      await reload();
    } catch (err) {
      setBookedInError({ id, message: apiErrorMessage(err, 'Die Einstellung konnte nicht gespeichert werden.') });
    }
  };

  const bookedInButtonClass = (active: boolean) =>
    `rounded-md border px-2.5 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${
      active
        ? 'bg-indigo-100 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border-indigo-300 dark:border-indigo-500/40'
        : 'border-transparent text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-600/60'
    }`;

  const badge = (
    <span className="px-2 py-0.5 text-xs rounded-full bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300">Archiviert</span>
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <form onSubmit={addClient} className={cardClass}>
          <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Neuer Kunde</h2>
          <label htmlFor="client-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Kundenname</label>
          <input id="client-name" className={inputClass} value={clientName} onChange={(e) => setClientName(e.target.value)} required />
          {clientError && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{clientError}</p>}
          <div className="mt-4 flex justify-end">
            <button type="submit" className={primaryButtonClass}><Plus size={16} />Kunde hinzufügen</button>
          </div>
        </form>

        <form onSubmit={addProject} className={cardClass}>
          <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Neues Projekt</h2>
          <div className="space-y-3">
            <div>
              <label htmlFor="project-key" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Kürzel</label>
              <input id="project-key" className={inputClass} value={projectKey} onChange={(e) => setProjectKey(e.target.value)} />
              <p className={`mt-1 text-xs ${keyInvalid ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}>{KEY_HINT}</p>
            </div>
            <div>
              <label htmlFor="project-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Name</label>
              <input id="project-name" className={inputClass} value={projectName} onChange={(e) => setProjectName(e.target.value)} required />
            </div>
            <div>
              <label htmlFor="project-client" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Kunde</label>
              <select id="project-client" className={inputClass} value={projectClient} onChange={(e) => setProjectClient(e.target.value)}>
                {catalog.clients.filter((c) => !c.archived).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>
          {projectError && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{projectError}</p>}
          <div className="mt-4 flex justify-end">
            <button type="submit" className={primaryButtonClass}><Plus size={16} />Projekt hinzufügen</button>
          </div>
        </form>
      </div>

      {rowError && <p className="text-sm text-red-600 dark:text-red-400">{rowError}</p>}

      <div className={cardClass}>
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Kunden und Projekte</h2>
        {catalog.clients.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Noch keine Kunden.</p>
        ) : (
          <ul className="space-y-6">
            {catalog.clients.map((client) => {
              const projects = catalog.projects.filter((p) => p.client_id === client.id);
              return (
                <li key={client.id} data-testid={`client-${client.id}`}>
                  <div data-testid={`client-header-${client.id}`} className="mb-2">
                    {editing?.kind === 'client' && editing.id === client.id ? (
                      <form onSubmit={saveEdit} className="flex flex-wrap items-center gap-2">
                        <input
                          aria-label="Neuer Kundenname"
                          className={`${inputClass} flex-1 min-w-0`}
                          value={editing.name}
                          onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                          required
                        />
                        <button type="submit" className={primaryButtonClass}>Speichern</button>
                        <button type="button" className={secondaryButtonClass} onClick={cancelEdit}>Abbrechen</button>
                        {editError && <p className="w-full text-sm text-red-600 dark:text-red-400">{editError}</p>}
                      </form>
                    ) : (
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <h3 className={`font-semibold ${client.archived ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white'}`}>{client.name}</h3>
                          {client.archived && badge}
                        </div>
                        <div className="flex gap-2">
                          <button className={secondaryButtonClass} onClick={() => startEdit({ kind: 'client', id: client.id, name: client.name })}>
                            Bearbeiten
                          </button>
                          <button className={secondaryButtonClass} onClick={() => setArchived('clients', client.id, !client.archived)}>
                            {client.archived ? 'Wiederherstellen' : 'Archivieren'}
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-sm text-gray-600 dark:text-gray-300">Gebucht in:</span>
                      <div
                        role="group"
                        aria-label="Gebucht in"
                        className="inline-flex items-center gap-0.5 rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 p-1"
                      >
                        {([['VTT', 'VTT'], ['TEMPO', 'Tempo']] as const).map(([value, label]) => {
                          const active = client.booked_in === value;
                          return (
                            <button
                              key={value}
                              type="button"
                              aria-pressed={active}
                              onClick={() => { if (!active) void setBookedIn(client.id, value); }}
                              className={bookedInButtonClass(active)}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {client.booked_in === 'TEMPO' && (
                      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Keine Buchungsvorschläge in VTT Desktop, gebucht wird in Tempo.</p>
                    )}
                    {bookedInError?.id === client.id && (
                      <p className="mt-1 text-sm text-red-600 dark:text-red-400">{bookedInError.message}</p>
                    )}
                  </div>
                  <ul className="divide-y divide-gray-100 dark:divide-gray-700 border border-gray-100 dark:border-gray-700 rounded-lg">
                    {projects.length === 0 && <li className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">Keine Projekte.</li>}
                    {projects.map((p) =>
                      editing?.kind === 'project' && editing.id === p.id ? (
                        <li key={p.id} className="px-3 py-2">
                          <form onSubmit={saveEdit} className="space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <div>
                                <input
                                  aria-label="Neues Projektkürzel"
                                  className={inputClass}
                                  value={editing.key}
                                  onChange={(e) => setEditing({ ...editing, key: e.target.value })}
                                />
                                <p className={`mt-1 text-xs ${editKeyInvalid ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}>{KEY_HINT}</p>
                              </div>
                              <input
                                aria-label="Neuer Projektname"
                                className={inputClass}
                                value={editing.name}
                                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                                required
                              />
                              <select
                                aria-label="Neuer Kunde des Projekts"
                                className={inputClass}
                                value={editing.client_id}
                                onChange={(e) => setEditing({ ...editing, client_id: e.target.value })}
                              >
                                {catalog.clients.filter((c) => !c.archived || c.id === p.client_id).map((c) => (
                                  <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                              </select>
                            </div>
                            {editError && <p className="text-sm text-red-600 dark:text-red-400">{editError}</p>}
                            <div className="flex justify-end gap-2">
                              <button type="button" className={secondaryButtonClass} onClick={cancelEdit}>Abbrechen</button>
                              <button type="submit" className={primaryButtonClass}>Speichern</button>
                            </div>
                          </form>
                        </li>
                      ) : (
                        <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="font-mono text-sm text-indigo-700 dark:text-indigo-300">{p.key}</span>
                            <span className={p.archived ? 'text-gray-500 dark:text-gray-400' : 'text-gray-900 dark:text-white'}>{p.name}</span>
                            {p.archived && badge}
                          </div>
                          <div className="flex gap-2">
                            <button
                              className={secondaryButtonClass}
                              onClick={() => startEdit({ kind: 'project', id: p.id, key: p.key, name: p.name, client_id: p.client_id })}
                            >
                              Bearbeiten
                            </button>
                            <button className={secondaryButtonClass} onClick={() => setArchived('projects', p.id, !p.archived)}>
                              {p.archived ? 'Wiederherstellen' : 'Archivieren'}
                            </button>
                          </div>
                        </li>
                      )
                    )}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
