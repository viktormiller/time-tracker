import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Search } from 'lucide-react';

interface Props {
  value: string;
  onChange: (timezone: string) => void;
}

interface TimezoneOption {
  value: string;
  label: string;
  searchText: string;
  offsetMinutes: number;
}

const FALLBACK_TIMEZONES = [
  'UTC',
  'Europe/Berlin',
  'Europe/London',
  'Europe/Paris',
  'Europe/Zurich',
  'Europe/Vienna',
  'Europe/Amsterdam',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Warsaw',
  'Europe/Stockholm',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Australia/Sydney',
  'Pacific/Auckland',
];

function getSupportedTimezones(): string[] {
  try {
    const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
    if (typeof intl.supportedValuesOf === 'function') {
      const list = intl.supportedValuesOf('timeZone');
      if (list.length > 0) {
        return list.includes('UTC') ? list : ['UTC', ...list];
      }
    }
  } catch {
    // Fall back to curated IANA list
  }
  return FALLBACK_TIMEZONES;
}

function getOffsetInfo(tz: string, referenceDate: Date): { label: string; minutes: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }).formatToParts(referenceDate);
    const offsetRaw = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
    if (offsetRaw === 'GMT' || offsetRaw === 'UTC') {
      return { label: 'GMT+0:00', minutes: 0 };
    }
    const match = offsetRaw.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if (match) {
      const sign = match[1] === '-' ? -1 : 1;
      const hours = Number(match[2]);
      const mins = Number(match[3] || '0');
      const total = sign * (hours * 60 + mins);
      const formatted = `GMT${match[1]}${hours}:${String(mins).padStart(2, '0')}`;
      return { label: formatted, minutes: total };
    }
    return { label: offsetRaw, minutes: 0 };
  } catch {
    return { label: 'GMT+0:00', minutes: 0 };
  }
}

// Lazily computed once per session — avoids rebuilding 400+ timezone entries on every mount
let cachedOptions: TimezoneOption[] | null = null;

function getTimezoneOptions(): TimezoneOption[] {
  if (cachedOptions) return cachedOptions;
  const now = new Date();
  const zones = getSupportedTimezones();
  cachedOptions = zones
    .map((tz) => {
      const { label: offsetLabel, minutes } = getOffsetInfo(tz, now);
      const display = `(${offsetLabel}) ${tz.replace(/_/g, ' ')}`;
      return {
        value: tz,
        label: display,
        searchText: `${tz} ${display}`.toLowerCase(),
        offsetMinutes: minutes,
      };
    })
    .sort((a, b) =>
      a.offsetMinutes !== b.offsetMinutes
        ? a.offsetMinutes - b.offsetMinutes
        : a.value.localeCompare(b.value)
    );
  return cachedOptions;
}

function formatTriggerLabel(tz: string): string {
  const { label: offsetLabel } = getOffsetInfo(tz, new Date());
  return `(${offsetLabel}) ${tz.replace(/_/g, ' ')}`;
}

export function TimezoneSelector({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Only materialize the full IANA list once the user opens the selector
  const options = useMemo(() => (open ? getTimezoneOptions() : []), [open]);

  const filtered = useMemo(() => {
    if (!open) return [];
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.searchText.includes(q));
  }, [open, options, query]);

  const triggerLabel = useMemo(() => formatTriggerLabel(value), [value]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => inputRef.current?.focus());
    const onMouseDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector(`[data-tz-index="${highlight}"]`);
    (el as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
  }, [highlight, open]);

  const toggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        setHighlight(0);
      } else {
        setQuery('');
      }
      return next;
    });
  };

  const choose = (tz: string) => {
    onChange(tz);
    setOpen(false);
    setQuery('');
  };

  const onKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, Math.max(0, filtered.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[highlight]) choose(filtered[highlight].value);
    }
  };

  return (
    <div ref={containerRef} className="relative w-52">
      <button
        type="button"
        onClick={toggleOpen}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Zeitzone auswählen"
        title={triggerLabel}
        className={`w-full inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border bg-gray-50 dark:bg-gray-700 text-sm text-gray-700 dark:text-gray-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${
          open
            ? 'border-indigo-500/50'
            : 'border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500'
        }`}
      >
        <Globe size={14} className="text-gray-400 dark:text-gray-500 flex-shrink-0" />
        <span className="flex-1 text-left truncate min-w-0">{triggerLabel}</span>
        <ChevronDown
          size={16}
          className={`text-gray-400 dark:text-gray-500 transition-transform flex-shrink-0 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute right-0 sm:left-0 top-full z-50 mt-1 w-72 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 shadow-xl overflow-hidden">
          <div className="flex items-center gap-2 border-b border-gray-100 dark:border-gray-600 px-3 py-2">
            <Search size={14} className="text-gray-400 dark:text-gray-400 flex-shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlight(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="Zeitzone suchen..."
              className="flex-1 bg-transparent text-sm text-gray-700 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-400 focus:outline-none"
            />
          </div>
          <ul
            ref={listRef}
            role="listbox"
            className="max-h-64 overflow-y-auto p-1"
          >
            {filtered.length === 0 ? (
              <li className="py-4 text-center text-xs text-gray-400 dark:text-gray-400">
                Keine Zeitzone gefunden
              </li>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = highlight === idx;
                return (
                  <li
                    key={opt.value}
                    data-tz-index={idx}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlight(idx)}
                    onClick={() => choose(opt.value)}
                    className={`flex items-center gap-2 rounded px-3 py-2 text-sm cursor-pointer select-none ${
                      isSelected
                        ? 'bg-indigo-600 text-white font-medium'
                        : isHighlighted
                          ? 'bg-gray-100 dark:bg-gray-600 text-gray-700 dark:text-gray-100'
                          : 'text-gray-700 dark:text-gray-200'
                    }`}
                  >
                    <span className="flex-1 truncate">{opt.label}</span>
                    {isSelected && <Check size={14} className="flex-shrink-0" />}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

export default TimezoneSelector;
