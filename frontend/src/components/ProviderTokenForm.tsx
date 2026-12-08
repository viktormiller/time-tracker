import { useState, type FormEvent } from 'react';
import axios from 'axios';

interface Props {
  provider: string;
  onSaved: () => void;
}

export function ProviderTokenForm({ provider, onSaved }: Props) {
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const inputId = 'token-' + provider;
  const hintId = provider === 'Tempo' ? inputId + '-hint' : undefined;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !token.trim()) return;
    setSaving(true);
    setMessage('');
    try {
      await axios.put(`/api/providers/${provider.toLowerCase()}/token`, { token: token.trim() });
      setToken('');
      setFailed(false);
      setMessage('Token geprüft und gespeichert.');
      onSaved();
    } catch (error) {
      setFailed(true);
      setMessage((axios.isAxiosError(error) && error.response?.data?.error) || 'Token konnte nicht gespeichert werden.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-2">
      <label htmlFor={inputId} className="block text-sm font-medium">{provider}</label>
      <div className="flex flex-wrap gap-2">
        <input id={inputId} aria-describedby={hintId} type="password" autoComplete="new-password" spellCheck={false}
          value={token} onChange={e => { setToken(e.target.value); setMessage(''); }}
          disabled={saving} maxLength={8192} placeholder="Neuen API-Token eingeben"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 p-2 text-sm" />
        <button type="submit" disabled={saving || !token.trim()} aria-label={provider + '-Token speichern'}
          className="rounded-lg bg-indigo-600 px-3 py-2 text-sm text-white disabled:opacity-50">
          {saving ? 'Wird geprüft …' : 'Speichern'}
        </button>
      </div>
      {hintId && (
        <p id={hintId} className="text-sm text-gray-600 dark:text-gray-300">
          Für den Tempo-Sync reicht die Berechtigung „Worklogs → View“ aus.
        </p>
      )}
      <p role="status" className={failed ? 'text-sm text-red-600 dark:text-red-400' : 'text-sm text-green-700 dark:text-green-400'}>{message}</p>
    </form>
  );
}
