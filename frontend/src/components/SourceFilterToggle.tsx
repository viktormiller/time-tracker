import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';

interface SourceFilterToggleProps {
  /** Sources that are hidden; empty = all visible */
  value: string[];
  onChange: (next: string[]) => void;
}

const SOURCES: { value: string; label: string; activeClass: string; dotClass: string }[] = [
  {
    value: 'TOGGL',
    label: 'Toggl',
    activeClass: 'bg-pink-100 dark:bg-pink-500/15 text-pink-700 dark:text-pink-200 border-pink-300 dark:border-pink-500/40',
    dotClass: 'bg-pink-500',
  },
  {
    value: 'TEMPO',
    label: 'Tempo',
    activeClass: 'bg-blue-100 dark:bg-blue-500/15 text-blue-700 dark:text-blue-200 border-blue-300 dark:border-blue-500/40',
    dotClass: 'bg-blue-500',
  },
  {
    value: 'CLOCKIFY',
    label: 'Clockify',
    activeClass: 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-200 border-emerald-300 dark:border-emerald-500/40',
    dotClass: 'bg-emerald-500',
  },
  {
    value: 'MANUAL',
    label: 'Manual',
    activeClass: 'bg-purple-100 dark:bg-purple-500/15 text-purple-700 dark:text-purple-200 border-purple-300 dark:border-purple-500/40',
    dotClass: 'bg-purple-500',
  },
  {
    value: 'DESKTOP',
    label: 'VTT Desktop',
    activeClass: 'bg-cyan-100 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-200 border-cyan-300 dark:border-cyan-500/40',
    dotClass: 'bg-cyan-500',
  },
];

export function SourceFilterToggle({ value, onChange }: SourceFilterToggleProps) {
  const toggle = (source: string) => {
    onChange(value.includes(source) ? value.filter(v => v !== source) : [...value, source]);
  };

  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = SOURCES.filter(s => !value.includes(s.value));
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!container.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  return (
    <div ref={container} className="relative" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }} onKeyDown={event => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    }}>
      <button type="button" ref={trigger} aria-expanded={open} onClick={() => setOpen(!open)}
        title={active.map(s => s.label).join(', ') || 'Alle Quellen ausgeblendet'}
        className="flex h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-200 bg-gray-50 px-3 text-sm font-medium text-gray-700 hover:border-gray-300 focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:border-gray-500">
        <span className="flex gap-1">{active.map(s =>
          <span aria-hidden key={s.value} className={'size-1.5 rounded-full ' + s.dotClass} />)}</span>
        Quellen {active.length}/{SOURCES.length}
        <ChevronDown size={14} className="text-gray-400" />
      </button>
      {open && <div role="group" aria-label="Quellen auswählen"
        className="source-options absolute top-full z-50 mt-2 grid w-52 gap-1 rounded-lg border border-gray-200 bg-white p-2 shadow-xl dark:border-gray-600 dark:bg-gray-800">
        {SOURCES.map(({ value: v, label, activeClass, dotClass }) => {
          const isVisible = !value.includes(v);
          return (
            <button
              key={v}
              type="button"
              onClick={() => toggle(v)}
              aria-pressed={isVisible}
              title={isVisible ? `${label} ausblenden` : `${label} einblenden`}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${
                isVisible
                  ? activeClass
                  : 'border-transparent text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-600/60 line-through opacity-70'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full transition-opacity ${dotClass} ${
                  isVisible ? 'opacity-100' : 'opacity-40'
                }`}
              />
              {label}
              {isVisible && <Check className="ml-auto" size={14} />}
            </button>
          );
        })}
      </div>}
    </div>
  );
}
