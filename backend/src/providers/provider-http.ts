import axios, { AxiosRequestConfig } from 'axios';
import type { CredentialProvider } from '../services/provider-credentials';
import { loadSecret } from '../utils/secrets';

export class ProviderRequestError extends Error {
  constructor(readonly status?: number) {
    super(status === 401 || status === 403
      ? `Zugriff abgelehnt (HTTP ${status}). Bitte Token und Berechtigungen in den Einstellungen prüfen.`
      : `Anbieter-Anfrage fehlgeschlagen${status ? ' (HTTP ' + status + ')' : ''}.`);
  }
}

// Axios errors can contain the entire authenticated request, including its headers.
export async function providerGet(url: string, config: AxiosRequestConfig) {
  try {
    return await axios.get(url, { timeout: 30000, ...config, maxRedirects: 0 });
  } catch (err) {
    throw new ProviderRequestError(axios.isAxiosError(err) ? err.response?.status : undefined);
  }
}

export async function checkToken(provider: CredentialProvider, token: string) {
  switch (provider) {
    case 'TEMPO':
      await providerGet('https://api.tempo.io/4/worklogs', {
        timeout: 15000, params: { limit: 1 }, headers: { Authorization: `Bearer ${token}` }
      });
      break;
    case 'TOGGL':
      await providerGet('https://api.track.toggl.com/api/v9/me', {
        timeout: 15000, auth: { username: token, password: 'api_token' }
      });
      break;
    case 'CLOCKIFY':
      await providerGet('https://api.clockify.me/api/v1/user', { timeout: 15000, headers: { 'X-Api-Key': token } });
      break;
    case 'JIRA': {
      const baseUrl = process.env.JIRA_BASE_URL?.replace(/\/+$/, '');
      const email = loadSecret('jira_email', { required: false });
      if (!baseUrl?.startsWith('https://') || !email) throw new Error('Für Jira müssen HTTPS-Basis-URL und Konto-E-Mail konfiguriert sein.');
      await providerGet(`${baseUrl}/rest/api/3/myself`, { timeout: 15000, auth: { username: email, password: token } });
    }
  }
}
