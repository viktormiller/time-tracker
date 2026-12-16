import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { ArrowLeft, Menu, Loader2 } from 'lucide-react';
import { CatalogTab } from '../components/catalog/CatalogTab';
import { MappingTab } from '../components/catalog/MappingTab';
import { type Catalog, apiErrorMessage } from '../components/catalog/types';

const API_URL = '/api';

interface ProjectsProps {
  onBack: () => void;
  toggleSidebar?: () => void;
}

type Tab = 'catalog' | 'mapping';

export function Projects({ onBack, toggleSidebar }: ProjectsProps) {
  const [tab, setTab] = useState<Tab>('catalog');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await axios.get<Catalog>(`${API_URL}/catalog`, { signal });
      if (signal?.aborted) return;
      setCatalog(res.data);
      setError(null);
    } catch (err) {
      if (signal?.aborted) return;
      setError(apiErrorMessage(err, 'Kunden und Projekte konnten nicht geladen werden.'));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void Promise.resolve().then(() => { if (!signal.aborted) return load(signal); });
    return () => controller.abort();
  }, [load]);

  const tabClass = (active: boolean) =>
    `px-4 py-2 text-sm font-medium rounded-lg transition ${
      active
        ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30'
        : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
    }`;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-100 p-6 font-sans">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          {toggleSidebar && (
            <button onClick={toggleSidebar} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition" title="Seitenleiste umschalten">
              <Menu size={20} />
            </button>
          )}
          <button onClick={onBack} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition" title="Zurück zum Dashboard">
            <ArrowLeft size={24} />
          </button>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Projekte</h1>
        </div>

        <div role="tablist" className="flex gap-2">
          <button role="tab" aria-selected={tab === 'catalog'} className={tabClass(tab === 'catalog')} onClick={() => setTab('catalog')}>
            Kunden und Projekte
          </button>
          <button role="tab" aria-selected={tab === 'mapping'} className={tabClass(tab === 'mapping')} onClick={() => setTab('mapping')}>
            Import-Zuordnung
          </button>
        </div>

        {error ? (
          <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        ) : !catalog ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 size={32} className="animate-spin text-gray-400" />
          </div>
        ) : tab === 'catalog' ? (
          <CatalogTab catalog={catalog} reload={load} />
        ) : (
          <MappingTab catalog={catalog} />
        )}
      </div>
    </div>
  );
}
