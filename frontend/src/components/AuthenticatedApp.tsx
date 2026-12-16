import {
  useEffect,
  useState,
  useRef,
  useMemo,
  useCallback,
  memo,
  lazy,
  Suspense,
} from 'react';
import axios from 'axios';
import {
  Upload,
  Loader2,
  RefreshCw,
  RotateCw,
  XCircle,
  ChevronDown,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  MousePointerClick,
  Trash2,
  Pencil,
  Save,
  X,
  ChevronLeft,
  ChevronRight,
  Settings,
  CloudLightning,
  Calendar as CalendarIcon,
  Layers,
  LogOut,
  Download,
  FileText,
  Plus,
  Gauge,
  FolderKanban,
  Lock,
  Menu,
  AlertTriangle,
  Timer,
} from 'lucide-react';
import {
  format,
  parseISO,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  addDays,
  addWeeks,
  addMonths,
  addQuarters,
  addYears,
} from 'date-fns';
import { toZonedTime } from 'date-fns-tz';
import { de } from 'date-fns/locale/de';
import type { DateRange } from './DateRangeCalendar';

import { TimezoneSelector } from './TimezoneSelector';
import { MeasurementDetails, MeasurementStatus } from './MeasurementDetails';
import { useMeasurementFeed } from '../hooks/useMeasurementFeed';
import { summarizeDays, unbookedMeasurements } from '../lib/measurements';
import { ProjectCell } from './ProjectCell';
import { getTimezone, setTimezone } from '../lib/timezone';
import { getExcludedSources, setExcludedSources } from '../lib/source-filter';
import { SourceFilterToggle } from './SourceFilterToggle';
import { SourceBadge } from './SourceBadge';
import { isLockedSource } from '../lib/sources';
import { ProjectFilter } from './ProjectFilter';
import { getHourLimits, type HourLimits } from '../lib/hour-limits';
import { ThemeToggle } from './ThemeToggle';
import { useTheme } from '../hooks/useTheme';
import { calculateSourcePercentages } from '../lib/source-percentages';
import { useToast } from '../hooks/useToast';
import {
  type TimeEntry,
  type ParsedTimeEntry,
  type SortKey,
  type SortDirection,
  type DatePreset,
  parseTimeEntries,
  getPresetRange,
  buildDashboardMetrics,
  sortAndFilterTableEntries,
  formatEntryDates,
  formatComparisonDate,
  formatComparisonRange,
} from '../lib/dashboard-data';

// Lazy-loaded heavy sub-pages, chart, and calendar popover
const AddEntry = lazy(() =>
  import('../pages/AddEntry').then((m) => ({ default: m.AddEntry }))
);
const SettingsPage = lazy(() =>
  import('../pages/Settings').then((m) => ({ default: m.Settings }))
);
const Estimates = lazy(() =>
  import('../pages/Estimates').then((m) => ({ default: m.Estimates }))
);
const Projects = lazy(() => import('../pages/Projects').then(m => ({ default: m.Projects })));
const Utilities = lazy(() =>
  import('../pages/Utilities').then((m) => ({ default: m.Utilities }))
);
const VttMeasurements = lazy(() => import('./VttMeasurements'));
const DashboardChart = lazy(() => import('./DashboardChart'));
const DateRangeCalendar = lazy(() => import('./DateRangeCalendar'));

const API_URL = '/api';

type EntryUpdatePayload = TimeEntry & { timezone?: string };

interface PreviewData {
  entries: {
    date: string;
    duration: number;
    project: string | null;
    description: string | null;
    startTime: string | null;
    endTime: string | null;
  }[];
  entryCount: number;
  errors: string[];
  source: string;
}

const PageLoader = () => (
  <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
    <Loader2 size={32} className="animate-spin text-indigo-600 dark:text-indigo-400" />
  </div>
);

const ChartLoader = () => (
  <div className="h-[340px] sm:h-[400px] w-full flex items-center justify-center text-gray-400 dark:text-gray-500">
    <Loader2 size={24} className="animate-spin mr-2" />
    <span>Diagramm wird geladen...</span>
  </div>
);

export function AuthenticatedApp({ logout }: { logout: () => void }) {
  const { effectiveTheme } = useTheme();
  const isDarkMode = effectiveTheme === 'dark';
  const { toast } = useToast();

  // --- VIEW STATE ---
  const [currentView, setCurrentView] = useState<
    'dashboard' | 'add-entry' | 'settings' | 'estimates' | 'utilities' | 'projects'
  >('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(
    () => localStorage.getItem('sidebarOpen') !== 'false'
  );

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      localStorage.setItem('sidebarOpen', String(next));
      return next;
    });
  }, []);

  const navigateTo = useCallback((view: typeof currentView) => {
    setCurrentView(view);
    if (window.innerWidth < 768) {
      setSidebarOpen(false);
      localStorage.setItem('sidebarOpen', 'false');
    }
  }, []);

  // --- STATE ---
  const [view, setView] = useState<'Übersicht' | 'Buchungen' | 'VTT-Messungen'>('Übersicht');
  const overview = view === 'Übersicht';
  const measurements = view === 'VTT-Messungen';
  const [entries, setEntries] = useState<ParsedTimeEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [syncAction, setSyncAction] = useState<
    'sync-all' | 'refresh' | 'toggl' | 'tempo' | 'clockify'
  >('sync-all');
  const [exportAction, setExportAction] = useState<'csv' | 'pdf'>('csv');

  // Filter & UI States
  const [excludedSources, setExcludedSourcesState] = useState<string[]>(() =>
    getExcludedSources()
  );
  const [filterProject, setFilterProject] = useState<string>('ALL');
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [sortConfig, setSortConfig] = useState<{
    key: SortKey;
    direction: SortDirection;
  }>({ key: 'date', direction: 'desc' });
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null);
  const [selectedEntries, setSelectedEntries] = useState<Set<string>>(() => new Set());
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const [showSyncModal, setShowSyncModal] = useState<'TOGGL' | 'TEMPO' | 'CLOCKIFY' | null>(null);
  const [showDailyLimit, setShowDailyLimit] = useState(true);
  const [chartValuesVisibility, setChartValuesVisibility] = useState<boolean | null>(null);
  const [showAverage, setShowAverage] = useState(true);
  const [syncDropdownOpen, setSyncDropdownOpen] = useState(false);
  const syncDropdownRef = useRef<HTMLDivElement>(null);
  const [exportDropdownOpen, setExportDropdownOpen] = useState(false);
  const exportDropdownRef = useRef<HTMLDivElement>(null);

  // Timezone, Jira config, and hour limits state
  const [timezone, setTimezoneState] = useState(() => getTimezone());
  const [jiraBaseUrl, setJiraBaseUrl] = useState<string | null>(null);
  const [hourLimits, setHourLimitsState] = useState<HourLimits>(() => getHourLimits());

  const reloadHourLimits = useCallback(() => {
    setHourLimitsState(getHourLimits());
  }, []);

  // DATE STATE
  const [datePreset, setDatePreset] = useState<DatePreset>('MONTH');
  const [dateRange, setDateRange] = useState<{ start: Date; end: Date }>(() => {
    return getPresetRange('MONTH')!;
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- API CALLS ---
  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get<TimeEntry[]>(`${API_URL}/stats?desktop=actors`);
      if (Array.isArray(res.data)) {
        setEntries(parseTimeEntries(res.data));
        setSelectedEntries(new Set());
      }
    } catch (error) {
      console.error('Fehler beim Laden:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  const deleteEntry = useCallback(
    async (id: string) => {
      if (!confirm('Möchtest du diesen Eintrag wirklich löschen?')) return;
      try {
        await axios.delete(`${API_URL}/entries/${id}`);
        // Update state locally instead of refetching the entire /api/stats table
        setEntries((prev) => prev.filter((e) => e.id !== id));
        setSelectedEntries((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      } catch {
        toast.error('Fehler beim Löschen');
      }
    },
    [toast]
  );

  const toggleEntrySelection = useCallback((id: string) => {
    setSelectedEntries((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const deleteSelectedEntries = useCallback(async () => {
    if (selectedEntries.size === 0) return;
    if (!confirm(`Möchtest du ${selectedEntries.size} Einträge wirklich löschen?`)) return;
    const idsToDelete = Array.from(selectedEntries);
    const idSet = new Set(idsToDelete);
    try {
      await axios.post(`${API_URL}/entries/bulk-delete`, { ids: idsToDelete });
      toast.success(`${idsToDelete.length} Einträge gelöscht.`);
      setEntries((prev) => prev.filter((e) => !idSet.has(e.id)));
      setSelectedEntries(new Set());
    } catch {
      toast.error('Fehler beim Löschen');
    }
  }, [selectedEntries, toast]);

  const updateEntry = useCallback(
    async (entry: EntryUpdatePayload) => {
      try {
        const res = await axios.put<TimeEntry>(`${API_URL}/entries/${entry.id}`, entry);
        setEditingEntry(null);
        // Merge server-returned record into state directly (avoids full /api/stats reload)
        if (res.data && res.data.id) {
          const [parsed] = parseTimeEntries([res.data]);
          setEntries((prev) => prev.map((e) => (e.id === parsed.id ? parsed : e)));
        } else {
          fetchData();
        }
      } catch {
        toast.error('Fehler beim Speichern');
      }
    },
    [fetchData, toast]
  );

  const _syncToggl = async (startDate?: string, endDate?: string) => {
    const isCustom = !!startDate && startDate !== '';
    const payload = isCustom ? { startDate, endDate } : {};
    const res = await axios.post(`${API_URL}/sync/toggl?force=true`, payload);
    toast.success(`Sync erfolgreich: ${res.data.message} (${res.data.count} Einträge)`);
  };

  const _syncTempo = async (startDate?: string, endDate?: string) => {
    const isCustom = !!startDate;
    const payload = isCustom ? { startDate, endDate } : {};
    const res = await axios.post(`${API_URL}/sync/tempo?force=true`, payload);
    toast.success(`Tempo Sync erfolgreich: ${res.data.message} (${res.data.count} Einträge)`);
  };

  const _syncClockify = async (startDate?: string, endDate?: string) => {
    const isCustom = !!startDate && startDate !== '';
    const payload = isCustom ? { startDate, endDate } : {};
    const res = await axios.post(`${API_URL}/sync/clockify?force=true`, payload);
    toast.success(`Clockify Sync erfolgreich: ${res.data.message} (${res.data.count} Einträge)`);
  };

  const syncToggl = async (startDate?: string, endDate?: string) => {
    setSyncing(true);
    setShowSyncModal(null);
    try {
      await _syncToggl(startDate, endDate);
      fetchData();
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.data?.error)
        toast.error(`Fehler beim Toggl Sync: ${error.response.data.error}`);
      else toast.error('Unbekannter Fehler beim Toggl Sync.');
    } finally {
      setSyncing(false);
    }
  };

  const syncTempo = async (startDate?: string, endDate?: string) => {
    setSyncing(true);
    setShowSyncModal(null);
    try {
      await _syncTempo(startDate, endDate);
      fetchData();
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.data?.error)
        toast.error(`Fehler beim Tempo Sync: ${error.response.data.error}`);
      else toast.error('Unbekannter Fehler beim Tempo Sync.');
    } finally {
      setSyncing(false);
    }
  };

  const syncClockify = async (startDate?: string, endDate?: string) => {
    setSyncing(true);
    setShowSyncModal(null);
    try {
      await _syncClockify(startDate, endDate);
      fetchData();
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.data?.error)
        toast.error(`Fehler beim Clockify Sync: ${error.response.data.error}`);
      else toast.error('Unbekannter Fehler beim Clockify Sync.');
    } finally {
      setSyncing(false);
    }
  };

  const syncAll = async () => {
    setSyncing(true);
    setSyncDropdownOpen(false);
    try {
      let configured = ['TOGGL', 'TEMPO', 'CLOCKIFY'];
      try {
        const status = await axios.get<{ providers: { name: string; configured: boolean }[] }>(
          `${API_URL}/providers/status`
        );
        const active = status.data.providers.filter((p) => p.configured).map((p) => p.name);
        if (active.length > 0) configured = active;
      } catch {
        /* status check failed — fall back to trying all */
      }

      const jobs: { label: string; run: () => Promise<void> }[] = [];
      if (configured.includes('TOGGL')) jobs.push({ label: 'Toggl', run: _syncToggl });
      if (configured.includes('TEMPO')) jobs.push({ label: 'Tempo', run: _syncTempo });
      if (configured.includes('CLOCKIFY')) jobs.push({ label: 'Clockify', run: _syncClockify });

      if (jobs.length === 0) {
        toast.warning('Keine Sync-Provider konfiguriert.');
        return;
      }

      const results = await Promise.allSettled(jobs.map((j) => j.run()));
      results.forEach((r, i) => {
        if (r.status === 'rejected') {
          const label = jobs[i].label;
          const err = r.reason;
          if (axios.isAxiosError(err) && err.response?.data?.error)
            toast.error(`${label} Sync: ${err.response.data.error}`);
          else toast.error(`${label} Sync fehlgeschlagen.`);
        }
      });
      fetchData();
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (syncDropdownRef.current && !syncDropdownRef.current.contains(e.target as Node))
        setSyncDropdownOpen(false);
    };
    if (syncDropdownOpen) {
      document.addEventListener('mousedown', handler);
      return () => document.removeEventListener('mousedown', handler);
    }
  }, [syncDropdownOpen]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node))
        setExportDropdownOpen(false);
    };
    if (exportDropdownOpen) {
      document.addEventListener('mousedown', handler);
      return () => document.removeEventListener('mousedown', handler);
    }
  }, [exportDropdownOpen]);

  // Fetch Jira config on mount
  useEffect(() => {
    axios
      .get(`${API_URL}/config/jira`)
      .then((res) => setJiraBaseUrl(res.data.baseUrl))
      .catch(() => setJiraBaseUrl(null));
  }, []);

  // Handle timezone change
  const handleTimezoneChange = useCallback((tz: string) => {
    setTimezoneState(tz);
    setTimezone(tz);
  }, []);

  // --- LOGIC: DATE NAVIGATION ---
  const handlePresetChange = useCallback((preset: DatePreset) => {
    setDatePreset(preset);
    setSelectedDay(null);
    if (preset === 'ALL') {
      setDateRange({ start: new Date(0), end: new Date(2100, 0, 1) });
    } else if (preset !== 'CUSTOM') {
      const range = getPresetRange(preset);
      if (range) setDateRange(range);
    }
  }, []);

  const navigateDateRange = useCallback(
    (direction: 'prev' | 'next') => {
      if (datePreset === 'ALL' || datePreset === 'CUSTOM') return;
      const modifier = direction === 'next' ? 1 : -1;
      setSelectedDay(null);
      setDateRange(({ start, end }) => {
        switch (datePreset) {
          case 'TODAY':
            return { start: addDays(start, modifier), end: addDays(end, modifier) };
          case 'WEEK':
          case 'LAST_WEEK':
            return { start: addWeeks(start, modifier), end: addWeeks(end, modifier) };
          case 'MONTH':
          case 'LAST_MONTH': {
            const nextStart = addMonths(start, modifier);
            return { start: nextStart, end: endOfMonth(nextStart) };
          }
          case 'QUARTER': {
            const nextStart = addQuarters(start, modifier);
            return { start: nextStart, end: endOfQuarter(nextStart) };
          }
          case 'YEAR': {
            const nextStart = addYears(start, modifier);
            return { start: nextStart, end: endOfYear(nextStart) };
          }
          default:
            return { start, end };
        }
      });
    },
    [datePreset]
  );

  const includeVtt = overview && !excludedSources.includes('DESKTOP');
  const sync = useMeasurementFeed(timezone, includeVtt && currentView === 'dashboard');
  const unbooked = useMemo(() => unbookedMeasurements(sync.feed?.rows ?? [], entries),
    [sync.feed?.rows, entries]);

  // --- SINGLE-PASS OPTIMIZED DASHBOARD METRICS ---
  const {
    filteredEntries,
    totalHoursFiltered,
    aggregatedData,
    chartData,
    averageWindow,
    hoursToday: bookedToday,
    hoursThisWeek: bookedWeek,
    measured,
    dailyComparisonData,
    weeklyComparisonData,
  } = useMemo(
    () =>
      buildDashboardMetrics(
        entries,
        dateRange,
        datePreset,
        excludedSources,
        filterProject,
        timezone,
        new Date(),
        unbooked.rows
      ),
    [entries, dateRange, datePreset, excludedSources, filterProject, timezone, unbooked.rows]
  );

  const summaries = useMemo(() => summarizeDays(measured.rows), [measured.rows]);
  const hoursToday = bookedToday + measured.today;
  const hoursThisWeek = bookedWeek + measured.week;
  const breakdown = (booked: number, extra: number) => includeVtt && extra > 0
    ? `${booked.toFixed(2)} h gebucht · ${extra.toFixed(2)} h gemessen` : undefined;
  const projectOptions = useMemo(() => {
    const projects = new Set(entries.map(e => e.project).filter(Boolean));
    for (const row of unbooked.rows) projects.add(row.project);
    return Array.from(projects).sort();
  }, [entries, unbooked.rows]);
  const showChartValues = chartValuesVisibility ?? chartData.length <= 31;

  // Table Data (pre-parsed sort + O(1) day match)
  const tableEntries = useMemo(
    () => sortAndFilterTableEntries(filteredEntries, selectedDay, sortConfig),
    [filteredEntries, selectedDay, sortConfig]
  );

  // Precomputed timezone-formatted dates for visible table rows (never recomputed on checkbox/hover)
  const formattedTableDates = useMemo(
    () => formatEntryDates(tableEntries, timezone),
    [tableEntries, timezone]
  );

  const tableTotalHours = useMemo(
    () => tableEntries.reduce((acc, curr) => acc + curr.duration, 0),
    [tableEntries]
  );

  const uniqueProjects = useMemo(
    () => Array.from(new Set(entries.map((e) => e.project).filter(Boolean))).sort(),
    [entries]
  );

  const sourcePercentages = useMemo(
    () => calculateSourcePercentages([...filteredEntries, { source: 'DESKTOP', duration: measured.total }]),
    [filteredEntries, measured.total]
  );

  const selectable = useMemo(() => tableEntries.filter(e => !isLockedSource(e.source)), [tableEntries]);
  const allSelected = selectable.length > 0 && selectable.every(e => selectedEntries.has(e.id));
  const toggleSelectAll = useCallback(() => {
    setSelectedEntries(allSelected ? new Set() : new Set(selectable.map(e => e.id)));
  }, [selectable, allSelected]);

  const handleSort = useCallback((key: SortKey) => {
    setSortConfig((current) => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
    }));
  }, []);

  const handleSelectDay = useCallback((dateStr: string) => {
    setSelectedDay((current) => (current === dateStr ? null : dateStr));
  }, []);

  const handleAddEntrySuccess = useCallback(() => {
    fetchData();
    setCurrentView('dashboard');
  }, [fetchData]);

  // Dynamic import so `export-to-csv` is never loaded until user exports CSV
  const handleExportCSV = async () => {
    if (filteredEntries.length === 0) {
      toast.warning('Keine Einträge zum Exportieren vorhanden.');
      return;
    }
    const { exportToCSV } = await import('../lib/csv-export');
    exportToCSV(filteredEntries, dateRange);
  };

  const handleExportPDF = async () => {
    if (filteredEntries.length === 0) {
      toast.warning('Keine Einträge zum Exportieren vorhanden.');
      return;
    }

    setExportingPdf(true);
    try {
      const response = await axios.post(
        `${API_URL}/export/pdf`,
        {
          entries: filteredEntries.map((e) => ({
            date: e.date,
            duration: e.duration,
            project: e.project,
            description: e.description,
            source: e.source,
          })),
          dateRange: {
            from: format(dateRange.start, 'yyyy-MM-dd'),
            to: format(dateRange.end, 'yyyy-MM-dd'),
          },
          totalHours: totalHoursFiltered,
        },
        { responseType: 'blob' }
      );

      const blob = new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `timetracker-${format(dateRange.start, 'yyyy-MM-dd')}-to-${format(dateRange.end, 'yyyy-MM-dd')}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('PDF export failed:', error);
      toast.error('PDF Export fehlgeschlagen. Bitte versuchen Sie es erneut.');
    } finally {
      setExportingPdf(false);
    }
  };

  const syncActionConfig = {
    'sync-all': { label: 'Sync', icon: RefreshCw, action: syncAll },
    refresh: { label: 'Refresh', icon: RotateCw, action: fetchData },
    toggl: { label: 'Toggl', icon: CloudLightning, action: syncToggl },
    tempo: { label: 'Tempo', icon: Layers, action: syncTempo },
    clockify: { label: 'Clockify', icon: Timer, action: syncClockify },
  };

  const exportActionConfig = {
    csv: { label: 'CSV', icon: Download, action: handleExportCSV },
    pdf: { label: 'PDF', icon: FileText, action: handleExportPDF },
  };

  const dailyComparison = useMemo(() => {
    if (dailyComparisonData.hours === 0) return null;
    return Math.round(
      ((hoursToday - dailyComparisonData.hours) / dailyComparisonData.hours) * 100
    );
  }, [hoursToday, dailyComparisonData]);

  const dailyComparisonTooltip = useMemo(() => {
    if (dailyComparisonData.hours === 0) return undefined;
    return `${formatComparisonDate(dailyComparisonData.date)}: ${dailyComparisonData.hours.toFixed(2)}h`;
  }, [dailyComparisonData]);

  const weeklyComparison = useMemo(() => {
    if (weeklyComparisonData.hours === 0) return null;
    return Math.round(
      ((hoursThisWeek - weeklyComparisonData.hours) / weeklyComparisonData.hours) * 100
    );
  }, [hoursThisWeek, weeklyComparisonData]);

  const weeklyComparisonTooltip = useMemo(() => {
    if (weeklyComparisonData.hours === 0) return undefined;
    const { start, end, hours } = weeklyComparisonData;
    return `${formatComparisonRange(start, end)}: ${hours.toFixed(2)}h`;
  }, [weeklyComparisonData]);

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    try {
      const response = await axios.post(
        `${API_URL}/upload/preview?timezone=${encodeURIComponent(timezone)}`,
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      setPreviewData(response.data);
      setPreviewFile(file);
    } catch {
      toast.error('Fehler beim Lesen der CSV-Datei.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!previewFile) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', previewFile);
    try {
      const response = await axios.post(
        `${API_URL}/upload?timezone=${encodeURIComponent(timezone)}`,
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      toast.success(`${response.data.imported} Einträge importiert!`);
      fetchData();
    } catch {
      toast.error('Fehler beim Import.');
    } finally {
      setUploading(false);
      setPreviewData(null);
      setPreviewFile(null);
    }
  };

  const handleCancelImport = () => {
    setPreviewData(null);
    setPreviewFile(null);
  };

  const handleExcludedSourcesChange = useCallback((next: string[]) => {
    setExcludedSourcesState(next);
    setExcludedSources(next);
    setSelectedDay(null);
  }, []);

  const handleFilterProjectChange = useCallback((next: string) => {
    setFilterProject(next);
    setSelectedDay(null);
  }, []);

  const renderContent = () => {
    switch (currentView) {
      case 'add-entry':
        return (
          <Suspense fallback={<PageLoader />}>
            <AddEntry
              onBack={() => setCurrentView('dashboard')}
              toggleSidebar={toggleSidebar}
              onSuccess={handleAddEntrySuccess}
              existingProjects={uniqueProjects}
            />
          </Suspense>
        );
      case 'settings':
        return (
          <Suspense fallback={<PageLoader />}>
            <SettingsPage
              onBack={() => setCurrentView('dashboard')}
              toggleSidebar={toggleSidebar}
              onLimitsChanged={reloadHourLimits}
            />
          </Suspense>
        );
      case 'estimates':
        return (
          <Suspense fallback={<PageLoader />}>
            <Estimates
              onBack={() => setCurrentView('dashboard')}
              toggleSidebar={toggleSidebar}
            />
          </Suspense>
        );
      case 'projects':
        return (
          <Suspense fallback={<PageLoader />}>
            <Projects onBack={() => setCurrentView('dashboard')} toggleSidebar={toggleSidebar} />
          </Suspense>
        );
      case 'utilities':
        return (
          <Suspense fallback={<PageLoader />}>
            <Utilities onBack={() => setCurrentView('dashboard')} toggleSidebar={toggleSidebar} />
          </Suspense>
        );
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-100 font-sans relative flex">
      {/* SIDEBAR BACKDROP (mobile) */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/50 z-30 md:hidden" onClick={toggleSidebar} />
      )}

      {/* SIDEBAR */}
      <aside
        className={`fixed md:sticky top-0 left-0 z-40 h-screen bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 flex flex-col transition-all duration-200 ${sidebarOpen ? 'w-56 translate-x-0' : 'w-0 -translate-x-full'} overflow-hidden`}
      >
        <div className="p-4 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">vihais Tracker</h2>
        </div>
        <nav className="flex-1 p-3 space-y-1">
          <button
            onClick={() => navigateTo('dashboard')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition text-sm font-medium ${
              currentView === 'dashboard'
                ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            <CalendarIcon size={18} />
            Dashboard
          </button>
          <button
            onClick={() => navigateTo('utilities')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition text-sm font-medium ${
              currentView === 'utilities'
                ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            <Gauge size={18} />
            Verbrauch
          </button>
          <button
            onClick={() => navigateTo('estimates')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition text-sm font-medium ${
              currentView === 'estimates'
                ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            <Layers size={18} />
            Schätzungen
          </button>
          <button
            onClick={() => navigateTo('projects')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition text-sm font-medium ${
              currentView === 'projects'
                ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            <FolderKanban size={18} />
            Projekte
          </button>
          <button
            onClick={() => navigateTo('settings')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition text-sm font-medium ${
              currentView === 'settings'
                ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30'
                : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
            }`}
          >
            <Settings size={18} />
            Settings
          </button>
        </nav>
        <div className="p-3 border-t border-gray-200 dark:border-gray-700">
          <button
            onClick={logout}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition text-sm font-medium"
          >
            <LogOut size={18} />
            Logout
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <div className="flex-1 min-w-0">
        {/* MODALS */}
        {editingEntry && (
          <EditModal
            entry={editingEntry}
            timezone={timezone}
            onClose={() => setEditingEntry(null)}
            onSave={updateEntry}
          />
        )}

        {showSyncModal && (
          <SyncModal
            service={showSyncModal}
            onClose={() => setShowSyncModal(null)}
            onSync={(start, end) =>
              showSyncModal === 'TOGGL'
                ? syncToggl(start, end)
                : showSyncModal === 'CLOCKIFY'
                  ? syncClockify(start, end)
                  : syncTempo(start, end)
            }
            syncing={syncing}
          />
        )}

        {previewData && (
          <ImportPreviewModal
            data={previewData}
            timezone={timezone}
            onConfirm={handleConfirmImport}
            onCancel={handleCancelImport}
            importing={uploading}
          />
        )}

        {/* SUB-PAGES */}
        {currentView !== 'dashboard' && renderContent()}

        {/* DASHBOARD */}
        {currentView === 'dashboard' && (
          <div className="p-6">
            <div className="max-w-7xl mx-auto space-y-6">
              {/* HEADER */}
              <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700">
                <div className="flex items-center gap-3">
                  <button
                    onClick={toggleSidebar}
                    className="p-2 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition"
                    title="Toggle sidebar"
                  >
                    <Menu size={20} />
                  </button>
                  <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Dashboard</h1>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {/* TIMEZONE SELECTOR */}
                  <div className="flex items-center gap-2 mr-4">
                    <span className="text-sm text-gray-500">Timezone:</span>
                    <TimezoneSelector value={timezone} onChange={handleTimezoneChange} />
                  </div>

                  {/* THEME TOGGLE */}
                  <ThemeToggle />

                  {!measurements && <>
                  <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 mx-1 hidden md:block"></div>

                  {/* UNIFIED SYNC BUTTON */}
                  <div className="relative" ref={syncDropdownRef}>
                    <div className="flex items-center rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 p-0.5">
                      {(() => {
                        const cfg = syncActionConfig[syncAction];
                        const SyncIcon = cfg.icon;
                        return (
                          <button
                            onClick={() => cfg.action()}
                            disabled={loading || syncing}
                            className="flex items-center gap-2 px-3 py-2 text-gray-700 dark:text-white hover:bg-gray-100 dark:hover:bg-gray-600 rounded-l-md transition text-sm font-medium disabled:opacity-50"
                          >
                            {loading || syncing ? (
                              <Loader2 size={18} className="animate-spin" />
                            ) : (
                              <SyncIcon size={18} />
                            )}
                            <span className="hidden md:inline">{cfg.label}</span>
                          </button>
                        );
                      })()}
                      <div className="w-px h-5 bg-gray-200 dark:bg-gray-600"></div>
                      <button
                        onClick={() => setSyncDropdownOpen((o) => !o)}
                        className="px-2 py-2 text-gray-700 dark:text-white hover:bg-gray-100 dark:hover:bg-gray-600 rounded-r-md transition"
                      >
                        <ChevronDown size={18} />
                      </button>
                    </div>

                    {syncDropdownOpen && (
                      <div className="absolute right-0 mt-1 w-56 bg-white dark:bg-gray-800 rounded-lg shadow-lg border border-gray-200 dark:border-gray-700 z-50 py-1">
                        <button
                          onClick={() => {
                            setSyncDropdownOpen(false);
                            setSyncAction('refresh');
                            fetchData();
                          }}
                          disabled={loading}
                          className="flex items-center gap-2 w-full px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50"
                        >
                          <RotateCw size={16} /> Refresh Data
                        </button>
                        <div className="border-t border-gray-200 dark:border-gray-700 my-1"></div>
                        <button
                          onClick={() => {
                            setSyncDropdownOpen(false);
                            setSyncAction('sync-all');
                            syncAll();
                          }}
                          disabled={syncing}
                          className="flex items-center gap-2 w-full px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50"
                        >
                          <RefreshCw size={16} /> Sync All
                        </button>
                        <div className="border-t border-gray-200 dark:border-gray-700 my-1"></div>
                        <div className="flex items-center w-full hover:bg-gray-100 dark:hover:bg-gray-700">
                          <button
                            onClick={() => {
                              setSyncDropdownOpen(false);
                              setSyncAction('toggl');
                              syncToggl();
                            }}
                            disabled={syncing}
                            className="flex items-center gap-2 flex-1 px-4 py-2 text-sm text-pink-600 dark:text-pink-400 disabled:opacity-50"
                          >
                            <CloudLightning size={16} /> Toggl
                          </button>
                          <button
                            onClick={() => {
                              setSyncDropdownOpen(false);
                              setShowSyncModal('TOGGL');
                            }}
                            className="px-3 py-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                          >
                            <Settings size={14} />
                          </button>
                        </div>
                        <div className="flex items-center w-full hover:bg-gray-100 dark:hover:bg-gray-700">
                          <button
                            onClick={() => {
                              setSyncDropdownOpen(false);
                              setSyncAction('tempo');
                              syncTempo();
                            }}
                            disabled={syncing}
                            className="flex items-center gap-2 flex-1 px-4 py-2 text-sm text-blue-600 dark:text-blue-400 disabled:opacity-50"
                          >
                            <Layers size={16} /> Tempo
                          </button>
                          <button
                            onClick={() => {
                              setSyncDropdownOpen(false);
                              setShowSyncModal('TEMPO');
                            }}
                            className="px-3 py-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                          >
                            <Settings size={14} />
                          </button>
                        </div>
                        <div className="flex items-center w-full hover:bg-gray-100 dark:hover:bg-gray-700">
                          <button
                            onClick={() => {
                              setSyncDropdownOpen(false);
                              setSyncAction('clockify');
                              syncClockify();
                            }}
                            disabled={syncing}
                            className="flex items-center gap-2 flex-1 px-4 py-2 text-sm text-emerald-600 dark:text-emerald-400 disabled:opacity-50"
                          >
                            <Timer size={16} /> Clockify
                          </button>
                          <button
                            onClick={() => {
                              setSyncDropdownOpen(false);
                              setShowSyncModal('CLOCKIFY');
                            }}
                            className="px-3 py-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                          >
                            <Settings size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 mx-1 hidden md:block"></div>

                  {/* ADD ENTRY BUTTON */}
                  <button
                    onClick={() => setCurrentView('add-entry')}
                    className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-700 dark:hover:bg-indigo-600 text-white px-4 py-2.5 rounded-lg font-medium transition shadow-sm text-sm"
                  >
                    <Plus size={16} />
                    Add Entry
                  </button>

                  {/* UNIFIED EXPORT BUTTON */}
                  <div className="relative" ref={exportDropdownRef}>
                    <div className="flex items-center rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 p-0.5">
                      {(() => {
                        const cfg = exportActionConfig[exportAction];
                        const ExportIcon = cfg.icon;
                        return (
                          <button
                            onClick={cfg.action}
                            disabled={exportAction === 'pdf' && exportingPdf}
                            className="flex items-center gap-2 px-3 py-2 text-gray-700 dark:text-white hover:bg-gray-100 dark:hover:bg-gray-600 rounded-l-md transition text-sm font-medium disabled:opacity-50"
                          >
                            {exportAction === 'pdf' && exportingPdf ? (
                              <Loader2 size={18} className="animate-spin" />
                            ) : (
                              <ExportIcon size={18} />
                            )}
                            <span className="hidden md:inline">{cfg.label}</span>
                          </button>
                        );
                      })()}
                      <div className="w-px h-5 bg-gray-200 dark:bg-gray-600"></div>
                      <button
                        onClick={() => setExportDropdownOpen((o) => !o)}
                        className="px-2 py-2 text-gray-700 dark:text-white hover:bg-gray-100 dark:hover:bg-gray-600 rounded-r-md transition"
                      >
                        <ChevronDown size={18} />
                      </button>
                    </div>

                    {exportDropdownOpen && (
                      <div className="absolute right-0 mt-1 w-48 bg-white dark:bg-gray-800 rounded-lg shadow-lg border border-gray-200 dark:border-gray-700 z-50 py-1">
                        <button
                          onClick={() => {
                            setExportDropdownOpen(false);
                            setExportAction('csv');
                            handleExportCSV();
                          }}
                          className="flex items-center gap-2 w-full px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                        >
                          <Download size={16} /> CSV Export
                        </button>
                        <button
                          onClick={() => {
                            setExportDropdownOpen(false);
                            setExportAction('pdf');
                            handleExportPDF();
                          }}
                          disabled={exportingPdf}
                          className="flex items-center gap-2 w-full px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50"
                        >
                          {exportingPdf ? (
                            <Loader2 size={16} className="animate-spin" />
                          ) : (
                            <FileText size={16} />
                          )}{' '}
                          PDF Export
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handleFileUpload}
                      accept=".csv"
                      className="hidden"
                    />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-lg font-medium transition shadow-sm disabled:opacity-50 text-sm"
                    >
                      {uploading ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <Upload size={16} />
                      )}{' '}
                      CSV Import
                    </button>
                  </div>
                  </>}
                </div>
              </header>

              {/* CONTROLS */}
              <div className="bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700 flex flex-wrap items-center gap-4">
                <div role="group" aria-label="Datenansicht" className="inline-flex max-w-full flex-wrap rounded-lg border border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 p-1">
                  {(['Übersicht', 'Buchungen', 'VTT-Messungen'] as const).map(label => (
                    <button type="button" key={label} aria-pressed={view === label}
                      className="rounded-md px-2 py-2 text-xs sm:px-3 sm:text-sm font-medium text-gray-600 dark:text-gray-300 aria-pressed:bg-indigo-100 aria-pressed:text-indigo-800 dark:aria-pressed:bg-indigo-500/30 dark:aria-pressed:text-indigo-100"
                      onClick={() => { if (view !== label) { setView(label); setSelectedDay(null); setSelectedEntries(new Set()); } }}>
                      {label}
                    </button>
                  ))}
                </div>
                <TogglDateRangePicker
                  preset={datePreset}
                  range={dateRange}
                  onPresetChange={handlePresetChange}
                  onRangeChange={(r) => {
                    if (r?.from && r?.to) {
                      setDateRange({ start: r.from, end: r.to });
                      setDatePreset('CUSTOM');
                      setSelectedDay(null);
                    }
                  }}
                  onPrev={() => navigateDateRange('prev')}
                  onNext={() => navigateDateRange('next')}
                />

                {!measurements && <>
                <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 mx-1 hidden md:block"></div>
                <SourceFilterToggle value={excludedSources} onChange={handleExcludedSourcesChange} />
                <ProjectFilter
                  value={filterProject}
                  onChange={handleFilterProjectChange}
                  projects={projectOptions}
                />
                {(excludedSources.length > 0 || filterProject !== 'ALL' || datePreset !== 'MONTH') && (
                  <button
                    onClick={() => {
                      setExcludedSourcesState([]);
                      setExcludedSources([]);
                      setFilterProject('ALL');
                      handlePresetChange('MONTH');
                    }}
                    className="flex items-center gap-1 text-sm text-red-500 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 ml-auto"
                  >
                    <XCircle size={16} /> Reset
                  </button>
                )}
                {includeVtt && (
                  <div className="w-full border-t border-gray-100 pt-2 dark:border-gray-700">
                    <MeasurementStatus sync={sync} timezone={timezone} />
                    {unbooked.ambiguous.size > 0 && <p role="alert" className="mt-2 text-sm text-amber-800 dark:text-amber-300">
                      Teilbuchung nicht eindeutig zuzuordnen. Die betroffenen Messungen sind nur unter „VTT-Messungen“ sichtbar.
                    </p>}
                  </div>
                )}
                </>}
              </div>

              {measurements ? (
                <Suspense fallback={<PageLoader />}>
                  <VttMeasurements key={[timezone, dateRange.start.getTime(), dateRange.end.getTime()].join(':')} range={dateRange} preset={datePreset} timezone={timezone}
                    isDarkMode={isDarkMode} showAverage={showAverage} showValues={showChartValues} />
                </Suspense>
              ) : <>
              {/* KPIs */}
              <div
                className={`grid grid-cols-1 ${hourLimits.weeklyLimit ? 'sm:grid-cols-2 lg:grid-cols-4' : 'md:grid-cols-3'} gap-6`}
              >
                <Card
                  title="Stunden Heute"
                  value={hoursToday.toFixed(2)}
                  detail={breakdown(bookedToday, measured.today)}
                  unit="h"
                  color="text-indigo-600 dark:text-indigo-300"
                  target={hourLimits.dailyLimit ? hourLimits.dailyLimit.toFixed(2) : undefined}
                  targetColor={
                    hourLimits.dailyLimit
                      ? hoursToday >= hourLimits.dailyLimit
                        ? 'text-green-600 dark:text-green-400'
                        : 'text-orange-500 dark:text-orange-400'
                      : undefined
                  }
                  badge={
                    dailyComparison !== null
                      ? {
                          text: `${dailyComparison > 0 ? '+' : ''}${dailyComparison}%`,
                          color:
                            dailyComparison > 0
                              ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                              : dailyComparison < 0
                                ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                                : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400',
                          tooltip: dailyComparisonTooltip,
                        }
                      : null
                  }
                />
                <Card
                  title="Summe im Zeitraum"
                  value={(totalHoursFiltered + measured.total).toFixed(2)}
                  detail={breakdown(totalHoursFiltered, measured.total)}
                  unit="h"
                  color="text-gray-900 dark:text-gray-100"
                />
                <Card
                  title="Einträge"
                  value={String(filteredEntries.length + measured.rows.length)}
                  detail={measured.rows.length ? `${filteredEntries.length} gebucht · ${measured.rows.length} gemessen` : undefined}
                  unit="#"
                  color="text-gray-600 dark:text-gray-100"
                />
                {hourLimits.weeklyLimit && (
                  <Card
                    title="Stunden Woche"
                    value={hoursThisWeek.toFixed(2)}
                    detail={breakdown(bookedWeek, measured.week)}
                    unit="h"
                    color="text-indigo-600 dark:text-indigo-300"
                    target={hourLimits.weeklyLimit.toFixed(2)}
                    targetColor={
                      hoursThisWeek >= hourLimits.weeklyLimit
                        ? 'text-green-600 dark:text-green-400'
                        : 'text-orange-500 dark:text-orange-400'
                    }
                    badge={
                      weeklyComparison !== null
                        ? {
                            text: `${weeklyComparison > 0 ? '+' : ''}${weeklyComparison}%`,
                            color:
                              weeklyComparison > 0
                                ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                                : weeklyComparison < 0
                                  ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                                  : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400',
                            tooltip: weeklyComparisonTooltip,
                          }
                        : null
                    }
                  />
                )}
              </div>

              {/* CHART */}
              <div className="bg-white dark:bg-gray-800 p-4 sm:p-6 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700 relative">
                <div className="flex flex-wrap justify-between items-start gap-3 mb-6">
                  <div>
                    <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100">
                      Tägliche Arbeitszeit
                    </h2>
                    <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                      {showAverage
                        ? `Gleitender Durchschnitt über ${averageWindow} Tage`
                        : 'Tägliche Summen nach Quelle'}
                      {measured.rows.length > 0 && ' · Buchungen und ungebuchte VTT-Messungen'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-4">
                    <button
                      type="button"
                      aria-pressed={showChartValues}
                      onClick={() => setChartValuesVisibility(!showChartValues)}
                      className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border transition ${
                        showChartValues
                          ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400'
                          : 'border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 text-gray-400 dark:text-gray-500'
                      }`}
                    >
                      <span className="font-semibold">12.3h</span>
                      Stundenwerte
                    </button>
                    <button
                      type="button"
                      aria-pressed={showAverage}
                      onClick={() => setShowAverage((v) => !v)}
                      className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border transition ${
                        showAverage
                          ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400'
                          : 'border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 text-gray-400 dark:text-gray-500'
                      }`}
                    >
                      <span
                        className={`inline-block w-3 h-0 border-t-2 ${showAverage ? 'border-amber-500' : 'border-gray-400 dark:border-gray-500'}`}
                      />
                      Ø Trend
                    </button>
                    {hourLimits.dailyLimit && (
                      <button
                        type="button"
                        aria-pressed={showDailyLimit}
                        onClick={() => setShowDailyLimit((v) => !v)}
                        className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border transition ${
                          showDailyLimit
                            ? 'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400'
                            : 'border-gray-200 dark:border-gray-600 bg-gray-50 dark:bg-gray-700 text-gray-400 dark:text-gray-500'
                        }`}
                      >
                        <span
                          className={`inline-block w-3 h-0 border-t-2 border-dashed ${showDailyLimit ? 'border-red-500' : 'border-gray-400 dark:border-gray-500'}`}
                        />
                        {hourLimits.dailyLimit}h Limit
                      </button>
                    )}
                    <div className="hidden sm:flex text-xs text-gray-400 dark:text-gray-500 items-center gap-1">
                      <MousePointerClick size={14} />
                      <span>Balken klicken für Details</span>
                    </div>
                  </div>
                </div>
                {aggregatedData.length > 0 ? (
                  <Suspense fallback={<ChartLoader />}>
                    <DashboardChart
                      aggregatedData={aggregatedData}
                      chartData={chartData}
                      averageWindow={averageWindow}
                      excludedSources={excludedSources}
                      sourcePercentages={sourcePercentages}
                      selectedDay={selectedDay}
                      isDarkMode={isDarkMode}
                      dailyLimit={hourLimits.dailyLimit}
                      showDailyLimit={showDailyLimit}
                      showAverage={showAverage}
                      showChartValues={showChartValues}
                      onSelectDay={handleSelectDay}
                    />
                  </Suspense>
                ) : (
                  <div className="h-[300px] flex flex-col items-center justify-center text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-100 dark:border-gray-700 rounded-lg bg-gray-50/50 dark:bg-gray-900/50">
                    <p>Keine Daten für diesen Filterzeitraum.</p>
                  </div>
                )}
              </div>

              {includeVtt && <MeasurementDetails summaries={summaries} day={selectedDay} timezone={timezone}
                onClear={() => setSelectedDay(null)} overview />}

              {/* TABLE */}
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700 flex flex-col max-h-[600px]">
                <div className="p-6 border-b border-gray-100 dark:border-gray-700 flex flex-wrap gap-2 justify-between items-center">
                  <div>
                    <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-100">
                      {selectedDay
                        ? (overview ? 'Buchungen am ' : 'Details für ') + format(parseISO(selectedDay), 'dd.MM.yyyy')
                        : overview ? 'Buchungen im Zeitraum' : 'Alle Einträge im Zeitraum'}
                    </h3>
                    {includeVtt && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">CSV und PDF enthalten nur Buchungen.</p>}
                  </div>
                  {selectedDay && !summaries.some(s => s.day === selectedDay) && (
                    <button
                      onClick={() => setSelectedDay(null)}
                      className="flex items-center gap-1 px-3 py-1 bg-indigo-50 dark:bg-indigo-900 text-indigo-700 dark:text-indigo-300 rounded-full text-sm font-medium hover:bg-indigo-100 dark:hover:bg-indigo-800 transition"
                    >
                      <XCircle size={14} /> Auswahl aufheben
                    </button>
                  )}
                </div>
                <div className="flex-1 overflow-auto">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="bg-gray-50 dark:bg-gray-700 text-gray-500 dark:text-gray-400 sticky top-0 z-10 shadow-sm">
                      <tr>
                        <th className="px-3 py-3 w-[40px]">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            disabled={!selectable.length}
                            onChange={toggleSelectAll}
                            className="rounded border-gray-300 dark:border-gray-600 text-indigo-600 focus:ring-indigo-500"
                          />
                        </th>
                        <SortableHeader
                          label="Datum"
                          sortKey="date"
                          currentSort={sortConfig}
                          onSort={handleSort}
                        />
                        <SortableHeader
                          label="Quelle"
                          sortKey="source"
                          currentSort={sortConfig}
                          onSort={handleSort}
                        />
                        <SortableHeader
                          label="Projekt"
                          sortKey="project"
                          currentSort={sortConfig}
                          onSort={handleSort}
                        />
                        <SortableHeader
                          label="Beschreibung"
                          sortKey="description"
                          currentSort={sortConfig}
                          onSort={handleSort}
                        />
                        <SortableHeader
                          label="Dauer"
                          sortKey="duration"
                          currentSort={sortConfig}
                          onSort={handleSort}
                          align="right"
                        />
                        <th className="px-6 py-3 font-medium text-right w-[100px]">
                          {selectedEntries.size > 0 ? (
                            <button
                              onClick={deleteSelectedEntries}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/50 hover:bg-red-100 dark:hover:bg-red-900 rounded transition"
                            >
                              <Trash2 size={14} /> {selectedEntries.size} löschen
                            </button>
                          ) : (
                            'Aktionen'
                          )}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                      {tableEntries.map((entry) => (
                        <TimeEntryRow
                          key={entry.id}
                          entry={entry}
                          formattedDate={formattedTableDates.get(entry.id) ?? ''}
                          isSelected={selectedEntries.has(entry.id)}
                          jiraBaseUrl={jiraBaseUrl}
                          onToggleSelect={toggleEntrySelection}
                          onEdit={setEditingEntry}
                          onDelete={deleteEntry}
                        />
                      ))}
                    </tbody>
                    {tableEntries.length > 0 && (
                      <tfoot className="bg-gray-50 dark:bg-gray-700 sticky bottom-0 z-10 shadow-inner">
                        <tr>
                          <td
                            colSpan={5}
                            className="px-6 py-4 text-right font-bold text-gray-700 dark:text-gray-300"
                          >
                            Gesamt:
                          </td>
                          <td className="px-6 py-4 text-right font-bold text-indigo-600 dark:text-indigo-400 text-base">
                            {tableTotalHours.toFixed(2)} h
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                  {tableEntries.length === 0 && (
                    <div className="p-10 text-center text-gray-400 dark:text-gray-500">
                      Keine {overview ? 'Buchungen' : 'Einträge'} {selectedDay ? 'an diesem Tag' : 'im gewählten Zeitraum'}.
                    </div>
                  )}
                </div>
              </div>
              </>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// --- MEMOIZED TABLE ROW ---
const TimeEntryRow = memo(function TimeEntryRow({
  entry,
  formattedDate,
  isSelected,
  jiraBaseUrl,
  onToggleSelect,
  onEdit,
  onDelete,
}: {
  entry: ParsedTimeEntry;
  formattedDate: string;
  isSelected: boolean;
  jiraBaseUrl: string | null;
  onToggleSelect: (id: string) => void;
  onEdit: (entry: TimeEntry) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <tr
      className={`hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors group ${isSelected ? 'bg-indigo-50/50 dark:bg-indigo-900/20' : ''}`}
    >
      <td className="px-3 py-3">
        <input
          type="checkbox"
          checked={isSelected}
          disabled={isLockedSource(entry.source)}
          onChange={() => onToggleSelect(entry.id)}
          className="rounded border-gray-300 dark:border-gray-600 text-indigo-600 focus:ring-indigo-500"
        />
      </td>
      <td className="px-6 py-3 text-gray-600 dark:text-gray-300">{formattedDate}</td>
      <td className="px-6 py-3">
        <SourceBadge source={entry.source} />
        {entry.source === 'DESKTOP' && (entry.desktopMixed || entry.desktopAgentMs) ? (
          <span className="block text-xs text-cyan-800 dark:text-cyan-200">
            {entry.desktopMixed ? 'Gemischt · ohne Aufteilung'
              : 'davon Agent ' + ((entry.desktopAgentMs ?? 0) / 3_600_000).toFixed(2) + ' h'}
          </span>
        ) : null}
      </td>
      <td className="px-6 py-3">
        <ProjectCell project={entry.project} source={entry.source} jiraBaseUrl={jiraBaseUrl} />
      </td>
      <td
        className="px-6 py-3 text-gray-500 dark:text-gray-400 max-w-md truncate"
        title={entry.description}
      >
        {entry.description}
      </td>
      <td className="px-6 py-3 text-right font-mono text-gray-700 dark:text-gray-300">
        {entry.duration.toFixed(2)} h
      </td>
      <td className="px-6 py-3 text-right">
        {isLockedSource(entry.source) ? (
          <span className="inline-block text-gray-400" title="In VTT Desktop gebucht und hier geschützt">
            <Lock size={16} aria-label="Geschützt" />
          </span>
        ) : (
          <div className="flex justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              onClick={() => onEdit(entry)}
              className="p-1 text-gray-400 dark:text-gray-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900 rounded"
              title="Bearbeiten"
            >
              <Pencil size={16} />
            </button>
            <button
              onClick={() => onDelete(entry.id)}
              className="p-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-900 rounded"
              title="Löschen"
            >
              <Trash2 size={16} />
            </button>
          </div>
        )}
      </td>
    </tr>
  );
});

const DATE_PRESETS: { label: string; val: DatePreset }[] = [
  { label: 'Heute', val: 'TODAY' },
  { label: 'Diese Woche', val: 'WEEK' },
  { label: 'Dieser Monat', val: 'MONTH' },
  { label: 'Dieses Quartal', val: 'QUARTER' },
  { label: 'Dieses Jahr', val: 'YEAR' },
  { label: 'Letzte Woche', val: 'LAST_WEEK' },
  { label: 'Letzter Monat', val: 'LAST_MONTH' },
  { label: 'Gesamt', val: 'ALL' },
];

// --- TOGGL DATE PICKER (LAZY CALENDAR) ---
function TogglDateRangePicker({
  preset,
  range,
  onPresetChange,
  onRangeChange,
  onPrev,
  onNext,
}: {
  preset: DatePreset;
  range: { start: Date; end: Date };
  onPresetChange: (p: DatePreset) => void;
  onRangeChange: (r: DateRange | undefined) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const dateText =
    preset === 'ALL'
      ? 'Alle Zeiträume'
      : `${format(range.start, 'dd MMM yyyy', { locale: de })} - ${format(range.end, 'dd MMM yyyy', { locale: de })}`;

  return (
    <div className="relative" ref={containerRef}>
      {/* TRIGGER */}
      <div
        className={`inline-flex items-stretch h-10 rounded-lg border bg-gray-50 dark:bg-gray-700 overflow-hidden transition-colors ${
          isOpen
            ? 'border-indigo-500/50'
            : 'border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500'
        }`}
      >
        <button
          onClick={onPrev}
          disabled={preset === 'ALL'}
          aria-label="Vorheriger Zeitraum"
          className="w-9 inline-flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-600/60 disabled:opacity-30 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500/40"
        >
          <ChevronLeft size={16} />
        </button>
        <button
          onClick={() => setIsOpen(!isOpen)}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          className="flex items-center gap-2 px-3 text-sm font-medium text-gray-700 dark:text-gray-100 min-w-[220px] justify-center border-x border-gray-200 dark:border-gray-600 hover:bg-gray-100/70 dark:hover:bg-gray-600/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500/40"
        >
          <CalendarIcon size={14} className="text-gray-400 dark:text-gray-500 flex-shrink-0" />
          <span className="tabular-nums">{dateText}</span>
          <ChevronDown
            size={12}
            className={`text-gray-400 dark:text-gray-500 transition-transform flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`}
          />
        </button>
        <button
          onClick={onNext}
          disabled={preset === 'ALL'}
          aria-label="Nächster Zeitraum"
          className="w-9 inline-flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-600/60 disabled:opacity-30 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500/40"
        >
          <ChevronRight size={16} />
        </button>
      </div>

      {/* POPOVER */}
      {isOpen && (
        <div className="fixed left-4 right-4 top-auto mt-2 sm:absolute sm:top-full sm:left-0 sm:right-auto sm:w-auto bg-white dark:bg-gray-800 rounded-xl shadow-xl shadow-black/30 border border-gray-200 dark:border-gray-700 z-50 flex flex-col sm:flex-row overflow-hidden animate-in fade-in zoom-in-95 duration-100">
          {/* PRESETS */}
          <div className="w-full sm:w-44 border-b sm:border-b-0 sm:border-r border-gray-100 dark:border-gray-700 p-2 flex flex-row flex-wrap sm:flex-col gap-0.5 bg-gray-50/60 dark:bg-gray-900/40">
            {DATE_PRESETS.map((p) => {
              const isActive = preset === p.val;
              return (
                <button
                  key={p.val}
                  onClick={() => {
                    onPresetChange(p.val);
                    setIsOpen(false);
                  }}
                  aria-pressed={isActive}
                  className={`flex items-center gap-2 text-left px-3 py-2 rounded-md text-sm transition-colors ${
                    isActive
                      ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 font-medium'
                      : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700/60'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full flex-shrink-0 transition-colors ${isActive ? 'bg-indigo-500' : 'bg-transparent'}`}
                  />
                  <span className="flex-1">{p.label}</span>
                </button>
              );
            })}
          </div>

          {/* LAZY CALENDAR */}
          <div className="p-4 flex justify-center min-w-[280px] min-h-[300px] items-center">
            <Suspense fallback={<Loader2 size={20} className="animate-spin text-gray-400" />}>
              <DateRangeCalendar start={range.start} end={range.end} onSelect={onRangeChange} />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
}

function ImportPreviewModal({
  data,
  timezone,
  onConfirm,
  onCancel,
  importing,
}: {
  data: PreviewData;
  timezone: string;
  onConfirm: () => void;
  onCancel: () => void;
  importing: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const hasErrors = data.errors.length > 0;
  const isEmpty = data.entryCount === 0;
  const visibleEntries = showAll ? data.entries : data.entries.slice(0, 10);

  const formatDateTime = (dateStr: string, startTime: string | null) => {
    try {
      const d = toZonedTime(new Date(dateStr), timezone);
      const datePart = format(d, 'dd.MM.yyyy', { locale: de });
      if (startTime) return `${datePart} ${startTime}`;
      return datePart;
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="p-5 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-900">
          <h3 className="font-bold text-gray-800 dark:text-gray-100 text-lg">
            CSV Import Vorschau
          </h3>
          <button
            onClick={onCancel}
            className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
          {(hasErrors || isEmpty) && (
            <div className="flex items-start gap-3 p-4 rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800">
              <AlertTriangle
                size={20}
                className="text-red-500 dark:text-red-400 shrink-0 mt-0.5"
              />
              <div className="text-sm text-red-700 dark:text-red-300 space-y-1">
                {data.errors.map((err, i) => (
                  <p key={i}>{err}</p>
                ))}
                {isEmpty && data.errors.length === 0 && (
                  <p>Keine importierbaren Einträge gefunden.</p>
                )}
              </div>
            </div>
          )}

          <div className="text-sm text-gray-600 dark:text-gray-400">
            Quelle:{' '}
            <span className="font-medium text-gray-800 dark:text-gray-200">{data.source}</span>{' '}
            &middot;{' '}
            <span className="font-medium text-gray-800 dark:text-gray-200">{data.entryCount}</span>{' '}
            Einträge gefunden
          </div>

          {data.entries.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-900 text-gray-500 dark:text-gray-400">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Datum</th>
                    <th className="text-left px-4 py-2 font-medium">Projekt</th>
                    <th className="text-left px-4 py-2 font-medium">Beschreibung</th>
                    <th className="text-right px-4 py-2 font-medium">Dauer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {visibleEntries.map((entry, i) => (
                    <tr key={i} className="text-gray-700 dark:text-gray-300">
                      <td className="px-4 py-2 whitespace-nowrap">
                        {formatDateTime(entry.date, entry.startTime)}
                      </td>
                      <td className="px-4 py-2">{entry.project || '–'}</td>
                      <td className="px-4 py-2 truncate max-w-[200px]">
                        {entry.description || '–'}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        {entry.duration.toFixed(2)}h
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.entries.length > 10 && (
                <button
                  onClick={() => setShowAll(!showAll)}
                  className="w-full text-center text-xs text-indigo-500 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 py-2 border-t border-gray-100 dark:border-gray-700 cursor-pointer transition"
                >
                  {showAll
                    ? 'Weniger anzeigen'
                    : `... und ${data.entries.length - 10} weitere Einträge`}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="p-5 border-t border-gray-100 dark:border-gray-700 flex justify-end gap-3 bg-gray-50 dark:bg-gray-900">
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600 transition"
          >
            Abbrechen
          </button>
          <button
            onClick={onConfirm}
            disabled={isEmpty || importing}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {importing ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
            Importieren
          </button>
        </div>
      </div>
    </div>
  );
}

function SyncModal({
  service,
  onClose,
  onSync,
  syncing,
}: {
  service: string;
  onClose: () => void;
  onSync: (start?: string, end?: string) => void;
  syncing: boolean;
}) {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSync(start, end);
  };

  const colorClass =
    service === 'TOGGL'
      ? 'text-pink-600'
      : service === 'CLOCKIFY'
        ? 'text-emerald-600'
        : 'text-blue-600';
  const bgBtnClass =
    service === 'TOGGL'
      ? 'bg-pink-600 hover:bg-pink-700'
      : service === 'CLOCKIFY'
        ? 'bg-emerald-600 hover:bg-emerald-700'
        : 'bg-blue-600 hover:bg-blue-700';

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-sm overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="p-5 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-900">
          <h3 className={`font-bold text-lg ${colorClass}`}>{service} Sync Einstellungen</h3>
          <button
            onClick={onClose}
            className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
          >
            <X size={20} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Lege fest, welcher Zeitraum von {service} synchronisiert werden soll.
          </p>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Von
            </label>
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2 border"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Bis
            </label>
            <input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2 border"
            />
          </div>
          <div className="pt-2 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 border dark:border-gray-600 rounded-lg"
            >
              Abbrechen
            </button>
            <button
              type="submit"
              disabled={syncing}
              className={`px-4 py-2 text-sm font-medium text-white rounded-lg flex items-center gap-2 ${bgBtnClass}`}
            >
              {syncing ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <CloudLightning size={16} />
              )}{' '}
              Jetzt Syncen
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditModal({
  entry,
  timezone,
  onClose,
  onSave,
}: {
  entry: TimeEntry;
  timezone: string;
  onClose: () => void;
  onSave: (e: EntryUpdatePayload) => void;
}) {
  const isManual = entry.source === 'MANUAL';

  const utcDate = parseISO(entry.date);
  const zonedDate = toZonedTime(utcDate, timezone);

  const [formData, setFormData] = useState({
    date: format(zonedDate, 'yyyy-MM-dd'),
    duration: entry.duration,
    project: entry.project,
    description: entry.description,
    source: entry.source,
    startTime: entry.startTime || format(zonedDate, 'HH:mm'),
    endTime: entry.endTime || '',
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if ((isManual || entry.startTime) && formData.startTime) {
      onSave({
        ...entry,
        ...formData,
        timezone,
      });
    } else {
      onSave({ ...entry, ...formData });
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="p-5 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-900">
          <h3 className="font-bold text-gray-800 dark:text-gray-100 text-lg">
            Eintrag bearbeiten
          </h3>
          <button
            onClick={onClose}
            className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
          >
            <X size={20} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Datum
            </label>
            <input
              type="date"
              required
              value={formData.date}
              onChange={(e) => setFormData({ ...formData, date: e.target.value })}
              className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2.5 border"
            />
          </div>

          {isManual || entry.startTime ? (
            <>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Startzeit
                  </label>
                  <input
                    type="time"
                    required
                    value={formData.startTime}
                    onChange={(e) => setFormData({ ...formData, startTime: e.target.value })}
                    className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2.5 border"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Endzeit
                  </label>
                  <input
                    type="time"
                    required
                    value={formData.endTime}
                    onChange={(e) => setFormData({ ...formData, endTime: e.target.value })}
                    className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2.5 border"
                  />
                </div>
              </div>
              {!isManual && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Dauer (Stunden)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={formData.duration}
                    onChange={(e) =>
                      setFormData({ ...formData, duration: parseFloat(e.target.value) })
                    }
                    className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2.5 border"
                  />
                </div>
              )}
            </>
          ) : (
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Dauer (Stunden)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={formData.duration}
                onChange={(e) =>
                  setFormData({ ...formData, duration: parseFloat(e.target.value) })
                }
                className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2.5 border"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Projekt
            </label>
            <input
              type="text"
              required
              value={formData.project}
              onChange={(e) => setFormData({ ...formData, project: e.target.value })}
              className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2.5 border"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Beschreibung
            </label>
            <textarea
              rows={3}
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              className="w-full rounded-lg border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 shadow-sm p-2.5 border"
            />
          </div>
          <div className="pt-2 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-600"
            >
              Abbrechen
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 flex items-center gap-2"
            >
              <Save size={16} /> Speichern
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const Card = memo(function Card({
  title,
  value,
  unit,
  color,
  target,
  targetColor,
  detail,
  badge,
}: {
  title: string;
  value: string;
  unit: string;
  color: string;
  target?: string;
  targetColor?: string;
  detail?: string;
  badge?: { text: string; color: string; tooltip?: string } | null;
}) {
  return (
    <div className="bg-white dark:bg-gray-800 p-6 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700">
      <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
        {title}
      </p>
      <div className="flex items-baseline gap-1">
        <span className={`text-3xl font-bold ${targetColor || color}`}>{value}</span>
        {target && (
          <span className="text-lg text-gray-400 dark:text-gray-500 font-medium">/ {target}</span>
        )}
        <span className="text-gray-400 dark:text-gray-500 font-medium">{unit}</span>
        {badge && (
          <span
            className={`relative ml-2 text-xs font-semibold px-1.5 py-0.5 rounded cursor-default group ${badge.color}`}
          >
            {badge.text}
            {badge.tooltip && (
              <span className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 whitespace-nowrap rounded bg-gray-900 dark:bg-gray-700 px-2 py-1 text-xs font-normal text-white opacity-0 group-hover:opacity-100 transition-opacity">
                {badge.tooltip}
              </span>
            )}
          </span>
        )}
      </div>
      {detail && <p className="mt-2 text-xs tabular-nums text-cyan-800 dark:text-cyan-200">{detail}</p>}
    </div>
  );
});

const SortableHeader = memo(function SortableHeader({
  label,
  sortKey,
  currentSort,
  onSort,
  align = 'left',
}: {
  label: string;
  sortKey: SortKey;
  currentSort: { key: SortKey; direction: SortDirection };
  onSort: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const isActive = currentSort.key === sortKey;
  return (
    <th
      className={`px-6 py-3 font-medium cursor-pointer hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-600 transition user-select-none ${align === 'right' ? 'text-right' : ''}`}
      onClick={() => onSort(sortKey)}
    >
      <div className={`flex items-center gap-1 ${align === 'right' ? 'justify-end' : ''}`}>
        {label}
        {isActive ? (
          currentSort.direction === 'asc' ? (
            <ArrowUp size={14} />
          ) : (
            <ArrowDown size={14} />
          )
        ) : (
          <ArrowUpDown size={14} className="opacity-30" />
        )}
      </div>
    </th>
  );
});

export default AuthenticatedApp;
