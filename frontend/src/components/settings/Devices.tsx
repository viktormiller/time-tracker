import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { Plus } from 'lucide-react';
import { apiErrorMessage, cardClass, inputClass, primaryButtonClass, secondaryButtonClass } from '../catalog/types';
import RelativeTimestamp from '../RelativeTimestamp';

const API_URL = '/api';

interface Device {
  id: string;
  name: string;
  mac_bound: boolean;
  created_at: string;
  last_seen_at: string | null;
  token_active: boolean;
  measurements_only?: boolean;
}

export function Devices() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [limited, setLimited] = useState(false);
  const [tokenLimited, setTokenLimited] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // The token lives only in this state: never in storage or the URL.
  const [shownToken, setShownToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await axios.get<Device[]>(`${API_URL}/devices`);
      setDevices(res.data);
    } catch (err) {
      setError(apiErrorMessage(err, 'Die Geräte konnten nicht geladen werden.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const showToken = (token: string, restricted = false) => {
    setTokenLimited(restricted);
    setCopied(false);
    setShownToken(token);
  };

  /** A new token replaces the one shown: ask first while a token box is open. */
  const mayReplaceShownToken = () =>
    !shownToken || window.confirm('Der angezeigte Token wird ausgeblendet. Hast du ihn kopiert?');

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mayReplaceShownToken()) return;
    setCreateError(null);
    try {
      const res = await axios.post<{ device: Device; token: string }>(`${API_URL}/devices`, { name: newName.trim(), ...(limited && { measurements_only: true }) });
      setNewName('');
      showToken(res.data.token, res.data.device.measurements_only);
      await load();
    } catch (err) {
      setCreateError(apiErrorMessage(err, 'Das Gerät konnte nicht hinzugefügt werden.'));
    }
  };

  const newToken = async (device: Device) => {
    if (!mayReplaceShownToken()) return;
    if (!window.confirm('Der Mac mit dem alten Token synchronisiert nicht mehr, bis er den neuen bekommt.')) return;
    setError(null);
    try {
      const res = await axios.post<{ token: string }>(`${API_URL}/devices/${device.id}/token`);
      showToken(res.data.token, device.measurements_only);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err, 'Der neue Token konnte nicht erstellt werden.'));
    }
  };

  const revoke = async (device: Device) => {
    if (!window.confirm(`Token von ${device.name} widerrufen? Der Mac synchronisiert danach nicht mehr.`)) return;
    setError(null);
    try {
      await axios.post(`${API_URL}/devices/${device.id}/revoke`);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err, 'Der Token konnte nicht widerrufen werden.'));
    }
  };

  const saveRename = async () => {
    if (!renaming) return;
    setError(null);
    try {
      await axios.patch(`${API_URL}/devices/${renaming.id}`, { name: renaming.name.trim() });
      setRenaming(null);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err, 'Das Gerät konnte nicht umbenannt werden.'));
    }
  };

  const copy = async () => {
    if (!shownToken) return;
    try {
      await navigator.clipboard.writeText(shownToken);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className={cardClass}>
      <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">Geräte</h2>

      {shownToken && (
        <div role="alert" className="mb-6 p-4 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20">
          <p className="font-medium text-amber-900 dark:text-amber-200 mb-2">Kopiere diesen Token jetzt. Er wird nur einmal angezeigt.</p>
          <code className="block break-all select-all p-2 rounded bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-gray-100">{shownToken}</code>
          <p className="mt-2 text-sm text-amber-900 dark:text-amber-200">
            Auf dem Mac: vtt connect {tokenLimited && '--measurements-only '}--url {window.location.origin}
          </p>
          <div className="mt-3 flex gap-2">
            <button className={primaryButtonClass} onClick={copy}>{copied ? 'Kopiert' : 'Kopieren'}</button>
            <button className={secondaryButtonClass} onClick={() => setShownToken(null)}>Schließen</button>
          </div>
        </div>
      )}

      <label className="mb-3 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
        <input type="checkbox" checked={limited} onChange={e => setLimited(e.target.checked)} />
        Nur abgeschlossene Messungen ohne Notizen und Buchungen
      </label>
      <form onSubmit={create} className="flex items-end gap-3 mb-2">
        <div className="flex-1">
          <label htmlFor="device-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Gerätename</label>
          <input id="device-name" className={inputClass} value={newName} onChange={(e) => setNewName(e.target.value)} required />
        </div>
        <button type="submit" className={primaryButtonClass}><Plus size={16} />Gerät hinzufügen</button>
      </form>
      <p className="mb-6 text-sm text-gray-500 dark:text-gray-400">
        Ein Gerät pro Mac. Für einen Mac, der schon verbunden war, nutze „Neuer Token“ bei seinem Gerät.
      </p>
      {createError && <p className="-mt-4 mb-4 text-sm text-red-600 dark:text-red-400">{createError}</p>}
      {error && <p className="mb-4 text-sm text-red-600 dark:text-red-400">{error}</p>}

      {loading ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">Lädt ...</p>
      ) : devices.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">Noch keine Geräte.</p>
      ) : (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {devices.map((d) => (
            <li key={d.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                {renaming?.id === d.id ? (
                  <div className="flex gap-2">
                    <input
                      aria-label="Neuer Gerätename"
                      className={inputClass}
                      value={renaming.name}
                      onChange={(e) => setRenaming({ id: d.id, name: e.target.value })}
                    />
                    <button className={primaryButtonClass} onClick={saveRename}>Speichern</button>
                    <button className={secondaryButtonClass} onClick={() => setRenaming(null)}>Abbrechen</button>
                  </div>
                ) : (
                  <p className="font-medium text-gray-900 dark:text-white">{d.name}</p>
                )}
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {!d.mac_bound ? (
                    'Noch nicht verbunden'
                  ) : d.last_seen_at ? (
                    <>Zuletzt gesehen <RelativeTimestamp date={d.last_seen_at} /></>
                  ) : (
                    'Noch nicht gesehen'
                  )}
                </p>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {d.token_active ? 'Token aktiv' : 'Kein aktiver Token'}{d.measurements_only && ' · Nur abgeschlossene Messungen ohne Notizen'}
                </p>
              </div>
              <div className="flex gap-2">
                <button className={secondaryButtonClass} onClick={() => setRenaming({ id: d.id, name: d.name })}>Umbenennen</button>
                <button className={secondaryButtonClass} onClick={() => newToken(d)}>Neuer Token</button>
                {d.token_active && (
                  <button className={`${secondaryButtonClass} text-red-600 dark:text-red-400`} onClick={() => revoke(d)}>Widerrufen</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
