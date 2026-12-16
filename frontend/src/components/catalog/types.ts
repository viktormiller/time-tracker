export interface CatalogClient {
  id: string;
  name: string;
  archived: boolean;
  booked_in: 'VTT' | 'TEMPO';
}

export interface CatalogProject {
  id: string;
  key: string;
  name: string;
  client_id: string;
  archived: boolean;
}

export interface Catalog {
  version: number;
  clients: CatalogClient[];
  projects: CatalogProject[];
}

export const KEY_HINT = '2 bis 32 Buchstaben, Ziffern oder Bindestriche, beginnend mit einem Buchstaben';
export const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9-]{1,31}$/;

export const inputClass =
  'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent';
export const primaryButtonClass =
  'flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition disabled:opacity-50';
export const secondaryButtonClass =
  'px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition';
export const cardClass =
  'bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700';

/** Reads the API error message; duplicateText replaces the server text for a 409 duplicate when given. */
export function apiErrorMessage(err: unknown, fallback: string, duplicateText?: string): string {
  const res = (err as { response?: { status?: number; data?: { error?: string; message?: string } } })?.response;
  if (duplicateText && res?.status === 409 && res.data?.error === 'duplicate') return duplicateText;
  return res?.data?.message || fallback;
}
