import {
  format,
  startOfToday,
  endOfToday,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  startOfQuarter,
  endOfQuarter,
  startOfYear,
  endOfYear,
  subWeeks,
  subMonths,
  eachDayOfInterval,
  isWeekend,
  getDay,
  endOfDay,
  addDays,
  startOfDay,
} from 'date-fns';
import { toZonedTime, fromZonedTime } from 'date-fns-tz';
import { de } from 'date-fns/locale/de';
import { matchesCatalog, projectName, type CatalogFields, type CatalogFilter } from './catalog-filter';
import type { Measurement } from './measurements';

export interface TimeEntry extends CatalogFields {
  id: string;
  date: string;
  duration: number;
  description: string;
  source: string;
  createdAt: string;
  externalId: string | null;
  desktopActor?: 'human' | 'agent';
  desktopAgentMs?: number;
  desktopMixed?: boolean;
  desktopClaims?: { sessionId: string; ms: number; pieces: { start: number; end: number }[] }[];
  startTime?: string | null;
  endTime?: string | null;
}

export interface ParsedTimeEntry extends TimeEntry {
  dateMs: number;
  createdAtMs: number;
  externalIdNum: number;
  localDateKey: string;
}

export interface DailyStats {
  dateStr: string;
  displayDate: string;
  totalHours: number;
  togglHours: number;
  tempoHours: number;
  manualHours: number;
  clockifyHours: number;
  desktopHours: number;
  desktopPersonalHours: number;
  desktopAgentHours: number;
  desktopMixedHours: number;
  projects: string[];
  isWeekend: boolean;
  averageHours?: number | null;
}

export type SortKey = 'date' | 'source' | 'project' | 'description' | 'duration';
export type SortDirection = 'asc' | 'desc';
export type DatePreset =
  | 'TODAY'
  | 'WEEK'
  | 'MONTH'
  | 'QUARTER'
  | 'YEAR'
  | 'LAST_WEEK'
  | 'LAST_MONTH'
  | 'CUSTOM'
  | 'ALL';

const DE_WEEKDAYS = ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'] as const;
const EN_TO_DE_WEEKDAY: Record<string, string> = {
  Sun: 'So.',
  Mon: 'Mo.',
  Tue: 'Di.',
  Wed: 'Mi.',
  Thu: 'Do.',
  Fri: 'Fr.',
  Sat: 'Sa.',
};

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

export function toLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatLocalShortDate(date: Date): string {
  return `${DE_WEEKDAYS[date.getDay()]} ${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}`;
}

// Cached Intl.DateTimeFormat per IANA timezone — avoids recreating formatters per row
const tzFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getTzPartsFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = tzFormatterCache.get(timezone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
    } catch {
      // Fallback to UTC for invalid timezone strings
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
    }
    tzFormatterCache.set(timezone, formatter);
  }
  return formatter;
}

/**
 * Formats an entry's UTC timestamp in the user's selected timezone using the
 * exact `EE dd.MM.yyyy` (German) format, appending `startTime` when present.
 */
export function formatEntryDateInTimezone(
  dateMs: number,
  startTime: string | null | undefined,
  timezone: string
): string {
  const formatter = getTzPartsFormatter(timezone);
  const parts = formatter.formatToParts(dateMs);
  let weekday = '';
  let day = '';
  let month = '';
  let year = '';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === 'weekday') weekday = EN_TO_DE_WEEKDAY[p.value] ?? p.value;
    else if (p.type === 'day') day = p.value;
    else if (p.type === 'month') month = p.value;
    else if (p.type === 'year') year = p.value;
  }
  const base = `${weekday} ${day}.${month}.${year}`;
  return startTime ? `${base} ${startTime}` : base;
}

/**
 * Formats table display dates for a list of entries in a single pass.
 */
export function formatEntryDates(
  entries: readonly Pick<TimeEntry, 'id' | 'date' | 'startTime'>[],
  timezone: string
): Map<string, string> {
  const map = new Map<string, string>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const ms = 'dateMs' in entry && typeof (entry as ParsedTimeEntry).dateMs === 'number'
      ? (entry as ParsedTimeEntry).dateMs
      : Date.parse(entry.date);
    map.set(entry.id, formatEntryDateInTimezone(ms, entry.startTime, timezone));
  }
  return map;
}

/**
 * Pre-parses timestamp and sort keys ONCE when entries load from the API.
 */
export function parseTimeEntries(entries: readonly TimeEntry[], timezone?: string): ParsedTimeEntry[] {
  const zone = timezone && timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone ? timezone : null;
  const result: ParsedTimeEntry[] = new Array(entries.length);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const dateMs = Date.parse(e.date);
    const d = new Date(dateMs);
    const createdAtMs = Date.parse(e.createdAt);
    const parsedExt = e.externalId ? Number.parseInt(e.externalId, 10) : Number.NaN;
    result[i] = {
      ...e,
      dateMs,
      createdAtMs,
      externalIdNum: parsedExt,
      localDateKey: toLocalDateKey(zone ? safeToZoned(d, zone) : d),
    };
  }
  return result;
}

export function getPresetRange(preset: DatePreset): { start: Date; end: Date } | null {
  const now = new Date();
  const opts = { locale: de, weekStartsOn: 1 as const };
  switch (preset) {
    case 'TODAY':
      return { start: startOfToday(), end: endOfToday() };
    case 'WEEK':
      return { start: startOfWeek(now, opts), end: endOfWeek(now, opts) };
    case 'MONTH':
      return { start: startOfMonth(now), end: endOfMonth(now) };
    case 'QUARTER':
      return { start: startOfQuarter(now), end: endOfQuarter(now) };
    case 'YEAR':
      return { start: startOfYear(now), end: endOfYear(now) };
    case 'LAST_WEEK': {
      const lw = subWeeks(now, 1);
      return { start: startOfWeek(lw, opts), end: endOfWeek(lw, opts) };
    }
    case 'LAST_MONTH': {
      const lm = subMonths(now, 1);
      return { start: startOfMonth(lm), end: endOfMonth(lm) };
    }
    default:
      return null;
  }
}

export function getAverageWindow(datePreset: DatePreset): number {
  return datePreset === 'YEAR' || datePreset === 'ALL'
    ? 30
    : datePreset === 'QUARTER'
      ? 14
      : 7;
}

function safeZonedBounds(zonedStart: Date, zonedEnd: Date, timezone: string): [number, number] {
  try {
    return [
      fromZonedTime(zonedStart, timezone).getTime(),
      fromZonedTime(zonedEnd, timezone).getTime(),
    ];
  } catch {
    return [
      fromZonedTime(zonedStart, 'UTC').getTime(),
      fromZonedTime(zonedEnd, 'UTC').getTime(),
    ];
  }
}

function safeToZoned(date: Date, timezone: string): Date {
  try {
    return toZonedTime(date, timezone);
  } catch {
    return toZonedTime(date, 'UTC');
  }
}

export interface DashboardMetrics {
  measured: { rows: Measurement[]; total: number; today: number; week: number };
  scopedEntries: ParsedTimeEntry[];
  filteredEntries: ParsedTimeEntry[];
  totalHoursFiltered: number;
  aggregatedData: DailyStats[];
  chartData: DailyStats[];
  averageWindow: number;
  hoursToday: number;
  hoursThisWeek: number;
  dailyComparisonData: { hours: number; date: Date };
  weeklyComparisonData: { hours: number; start: Date; end: Date };
}

/**
 * Single-pass dashboard aggregation pipeline:
 * - Pre-parses timestamps once (or reuses ParsedTimeEntry[])
 * - Converts timezone KPI windows once per aggregation
 * - Computes moving average in O(D) via sliding window sum instead of O(D*W)
 */
export function buildDashboardMetrics(
  rawEntries: readonly (TimeEntry | ParsedTimeEntry)[],
  dateRange: { start: Date; end: Date },
  datePreset: DatePreset,
  excludedSources: readonly string[],
  filter: CatalogFilter,
  timezone: string,
  now: Date = new Date(),
  measurements: readonly Measurement[] = []
): DashboardMetrics {
  const entries: readonly ParsedTimeEntry[] =
    rawEntries.length > 0 && 'dateMs' in rawEntries[0]
      ? (rawEntries as readonly ParsedTimeEntry[])
      : parseTimeEntries(rawEntries, timezone);

  const excludedSet = excludedSources.length > 0 ? new Set(excludedSources) : null;
  const isAllPreset = datePreset === 'ALL';
  const [rangeStartMs, rangeEndMs] = safeZonedBounds(dateRange.start, dateRange.end, timezone);

  // Compute KPI window bounds in UTC milliseconds once.
  const nowInTz = safeToZoned(now, timezone);
  const [todayStartMs, todayEndMs] = safeZonedBounds(startOfDay(nowInTz), endOfDay(nowInTz), timezone);

  const fourWeeksAgo = subWeeks(nowInTz, 4);
  const [fourWeeksDayStartMs, fourWeeksDayEndMs] = safeZonedBounds(
    startOfDay(fourWeeksAgo),
    endOfDay(fourWeeksAgo),
    timezone
  );

  const todayDow = (getDay(nowInTz) + 6) % 7; // 0=Mon, 6=Sun
  const compWeekStart = startOfWeek(fourWeeksAgo, { weekStartsOn: 1 });
  const compWeekEnd = endOfDay(addDays(compWeekStart, todayDow));
  const [compWeekStartMs, compWeekEndMs] = safeZonedBounds(compWeekStart, compWeekEnd, timezone);

  const [thisWeekStartMs, thisWeekEndMs] = safeZonedBounds(
    startOfWeek(nowInTz, { weekStartsOn: 1 }), endOfWeek(nowInTz, { weekStartsOn: 1 }), timezone
  );

  const scopedEntries: ParsedTimeEntry[] = [];
  const filteredEntries: ParsedTimeEntry[] = [];
  let totalHoursFiltered = 0;
  let hoursToday = 0;
  let hoursThisWeekCalc = 0;
  let dailyCompHours = 0;
  let weeklyCompHours = 0;

  // Build daily chart map seeded with empty days for non-ALL presets
  const dayMap = new Map<string, DailyStats>();
  if (!isAllPreset) {
    try {
      const daysInterval = eachDayOfInterval({ start: dateRange.start, end: dateRange.end });
      for (let i = 0; i < daysInterval.length; i++) {
        const day = daysInterval[i];
        const dateKey = toLocalDateKey(day);
        dayMap.set(dateKey, {
          dateStr: dateKey,
          displayDate: formatLocalShortDate(day),
          totalHours: 0,
          togglHours: 0,
          tempoHours: 0,
          manualHours: 0,
          clockifyHours: 0,
          desktopHours: 0,
          desktopPersonalHours: 0,
          desktopAgentHours: 0,
          desktopMixedHours: 0,
          projects: [],
          isWeekend: isWeekend(day),
        });
      }
    } catch (err) {
      console.warn('Invalid interval for chart generation', err);
    }
  }

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (excludedSet?.has(entry.source)) continue;
    if (!matchesCatalog(entry, filter)) continue;

    scopedEntries.push(entry);

    const ms = entry.dateMs;
    const dur = entry.duration;

    if (ms >= todayStartMs && ms <= todayEndMs) hoursToday += dur;
    if (ms >= thisWeekStartMs && ms <= thisWeekEndMs) hoursThisWeekCalc += dur;
    if (ms >= fourWeeksDayStartMs && ms <= fourWeeksDayEndMs) dailyCompHours += dur;
    if (ms >= compWeekStartMs && ms <= compWeekEndMs) weeklyCompHours += dur;

    if (isAllPreset || (ms >= rangeStartMs && ms <= rangeEndMs)) {
      filteredEntries.push(entry);
      totalHoursFiltered += dur;

      addToChart(entry.localDateKey, dur, entry);
    }
  }

  // VTT shares already belong to a calendar day in the selected time zone.
  // They contribute only to the display. Never put them in either ledger array
  // or the amount used by PDF/CSV, editing and bulk actions.
  const measured: DashboardMetrics['measured'] = { rows: [], total: 0, today: 0, week: 0 };
  if (measurements.length && !excludedSet?.has('DESKTOP')) {
    const from = toLocalDateKey(dateRange.start);
    const to = toLocalDateKey(dateRange.end);
    const today = toLocalDateKey(nowInTz);
    const monday = toLocalDateKey(startOfWeek(nowInTz, { weekStartsOn: 1 }));
    const sunday = toLocalDateKey(endOfWeek(nowInTz, { weekStartsOn: 1 }));
    const comparisonDay = toLocalDateKey(fourWeeksAgo);
    const comparisonStart = toLocalDateKey(compWeekStart);
    for (const row of measurements) {
      if (!matchesCatalog(row, filter)) continue;
      const hours = row.ms / 3_600_000;
      if (row.day === comparisonDay) dailyCompHours += hours;
      if (row.day >= comparisonStart && row.day <= comparisonDay) weeklyCompHours += hours;
      if (row.day === today) measured.today += hours;
      if (row.day >= monday && row.day <= sunday) measured.week += hours;
      if (!isAllPreset && (row.day < from || row.day > to)) continue;
      measured.rows.push(row);
      measured.total += hours;
      addToChart(row.day, hours, {
        source: 'DESKTOP', project: row.project, desktopAgentMs: row.actor === 'agent' ? row.ms : 0,
      });
    }
    if (datePreset === 'WEEK' || datePreset === 'LAST_WEEK') measured.week = measured.total;
  }

  function addToChart(dateKey: string, dur: number,
    point: Pick<TimeEntry, 'project' | 'source' | 'desktopAgentMs' | 'desktopMixed'>) {
    let dayStat = dayMap.get(dateKey);
    if (!dayStat) {
      const dateObj = new Date(dateKey + 'T00:00:00');
      dayStat = {
        dateStr: dateKey,
        displayDate: formatLocalShortDate(dateObj),
        totalHours: 0,
        togglHours: 0,
        tempoHours: 0,
        manualHours: 0,
        clockifyHours: 0,
        desktopHours: 0,
        desktopPersonalHours: 0,
        desktopAgentHours: 0,
        desktopMixedHours: 0,
        projects: [],
        isWeekend: isWeekend(dateObj),
      };
      dayMap.set(dateKey, dayStat);
    }

    dayStat.totalHours += dur;
    if (point.source === 'TOGGL') dayStat.togglHours += dur;
    else if (point.source === 'TEMPO') dayStat.tempoHours += dur;
    else if (point.source === 'MANUAL') dayStat.manualHours += dur;
    else if (point.source === 'CLOCKIFY') dayStat.clockifyHours += dur;
    else if (point.source === 'DESKTOP') {
      dayStat.desktopHours += dur;
      if (point.desktopMixed) dayStat.desktopMixedHours += dur;
      else {
        const agentMs = point.desktopAgentMs ?? 0;
        const agent = agentMs > 0 && agentMs <= Math.round(dur * 3_600_000)
          ? Math.min(dur, agentMs / 3_600_000) : 0;
        dayStat.desktopAgentHours += agent;
        dayStat.desktopPersonalHours += dur - agent;
      }
    }

    const name = projectName(point);
    if (!dayStat.projects.includes(name)) {
      dayStat.projects.push(name);
    }
  }

  const aggregatedData = Array.from(dayMap.values()).sort((a, b) =>
    a.dateStr < b.dateStr ? -1 : a.dateStr > b.dateStr ? 1 : 0
  );

  // O(D) sliding-window moving average (replaces O(D*W) slice+reduce)
  const averageWindow = getAverageWindow(datePreset);
  const todayKey = toLocalDateKey(nowInTz);
  const chartData: DailyStats[] = new Array(aggregatedData.length);
  let windowSum = 0;

  for (let i = 0; i < aggregatedData.length; i++) {
    const day = aggregatedData[i];
    windowSum += day.totalHours;
    if (i >= averageWindow) {
      windowSum -= aggregatedData[i - averageWindow].totalHours;
    }

    if (day.dateStr > todayKey) {
      chartData[i] = { ...day, averageHours: null };
    } else {
      const windowCount = i + 1 < averageWindow ? i + 1 : averageWindow;
      chartData[i] = { ...day, averageHours: windowSum / windowCount };
    }
  }

  const hoursThisWeek =
    datePreset === 'WEEK' || datePreset === 'LAST_WEEK'
      ? totalHoursFiltered
      : hoursThisWeekCalc;

  return {
    measured,
    scopedEntries,
    filteredEntries,
    totalHoursFiltered,
    aggregatedData,
    chartData,
    averageWindow,
    hoursToday,
    hoursThisWeek,
    dailyComparisonData: { hours: dailyCompHours, date: fourWeeksAgo },
    weeklyComparisonData: { hours: weeklyCompHours, start: compWeekStart, end: compWeekEnd },
  };
}

/**
 * Filters by selectedDay (O(1) string match on localDateKey) and sorts using
 * pre-parsed numeric timestamps without allocating Date objects inside compare().
 */
export function sortAndFilterTableEntries<T extends Pick<ParsedTimeEntry,
  'localDateKey' | 'dateMs' | 'project' | 'catalogProject' | 'duration' | 'source' | 'description' | 'externalIdNum' | 'createdAtMs'
>>(
  filteredEntries: readonly T[],
  selectedDay: string | null,
  sortConfig: { key: SortKey; direction: SortDirection }
): T[] {
  const data = selectedDay
    ? filteredEntries.filter((e) => e.localDateKey === selectedDay)
    : [...filteredEntries];

  const dir = sortConfig.direction === 'asc' ? 1 : -1;
  const key = sortConfig.key;

  data.sort((a, b) => {
    let cmp = 0;
    if (key === 'date') {
      cmp = a.localDateKey.localeCompare(b.localDateKey) || (a.dateMs === b.dateMs ? 0 : a.dateMs - b.dateMs);
    } else if (key === 'duration') {
      cmp = a.duration - b.duration;
    } else {
      // The project column sorts by the text the table shows.
      const strA = (key === 'project' ? a.catalogProject || a.project : a[key] ?? '').toLowerCase();
      const strB = (key === 'project' ? b.catalogProject || b.project : b[key] ?? '').toLowerCase();
      cmp = strA < strB ? -1 : strA > strB ? 1 : 0;
    }
    if (cmp !== 0) return cmp * dir;

    // Secondary sort by numeric externalId descending (newest worklog first)
    if (!Number.isNaN(a.externalIdNum) && !Number.isNaN(b.externalIdNum)) {
      if (a.externalIdNum !== b.externalIdNum) {
        return b.externalIdNum - a.externalIdNum;
      }
    }
    return b.createdAtMs - a.createdAtMs;
  });

  return data;
}

export function formatComparisonDate(date: Date): string {
  return format(date, 'EEE d. MMM yyyy', { locale: de });
}

export function formatComparisonRange(start: Date, end: Date): string {
  return `${format(start, 'EEE d.', { locale: de })} – ${format(end, 'EEE d. MMM yyyy', { locale: de })}`;
}
