import { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { useTheme } from '../../hooks/useTheme';

interface MonthlyEntry {
  year: number;
  month: number;
  consumption: number;
}

interface ConsumptionResponse {
  unit: string;
  data: MonthlyEntry[];
}

interface ConsumptionChartProps {
  meterType: string;
  propertyId: string | null;
  refreshKey?: number;
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mrz', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const YEAR_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#f97316', '#06b6d4'];

const TYPE_LABELS: Record<string, string> = {
  STROM: 'Stromverbrauch',
  GAS: 'Gasverbrauch',
  WASSER_WARM: 'Warmwasserverbrauch',
};

export function ConsumptionChart({ meterType, propertyId, refreshKey }: ConsumptionChartProps) {
  const { effectiveTheme } = useTheme();
  const isDark = effectiveTheme === 'dark';
  const requestKey = `${meterType}:${propertyId ?? ''}:${refreshKey ?? 0}`;
  const [state, setState] = useState<{
    key: string;
    data: MonthlyEntry[];
    unit: string;
  }>({ key: '', data: [], unit: '' });

  const loading = state.key !== requestKey;
  const { data, unit } = state;

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ type: meterType });
    if (propertyId) params.set('propertyId', propertyId);
    axios.get<ConsumptionResponse>(`/api/utilities/consumption/monthly?${params.toString()}`)
      .then((res) => {
        if (!cancelled) {
          setState({ key: requestKey, data: res.data.data, unit: res.data.unit });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ key: requestKey, data: [], unit: '' });
        }
      });
    return () => { cancelled = true; };
  }, [meterType, propertyId, requestKey]);

  const { chartData, years } = useMemo(() => {
    if (data.length === 0) return { chartData: [], years: [] };

    const yearsSet = new Set<number>();
    const lookup = new Map<string, number>();
    for (const entry of data) {
      yearsSet.add(entry.year);
      lookup.set(`${entry.year}-${entry.month}`, entry.consumption);
    }
    const sortedYears = Array.from(yearsSet).sort((a, b) => a - b);

    const rows = MONTH_LABELS.map((label, monthIdx) => {
      const row: Record<string, string | number> = { month: label };
      for (const year of sortedYears) {
        const val = lookup.get(`${year}-${monthIdx}`);
        if (val !== undefined) row[String(year)] = val;
      }
      return row;
    });

    return { chartData: rows, years: sortedYears };
  }, [data]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[250px] text-gray-400 dark:text-gray-500">
        <div className="animate-pulse">Lade Verbrauchsdaten...</div>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-[200px] text-gray-400 dark:text-gray-500 border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50/50 dark:bg-gray-900/50">
        <p>Noch nicht genug Daten f&uuml;r Verbrauchsdiagramm.</p>
      </div>
    );
  }

  const minYear = years[0];
  const maxYear = years[years.length - 1];
  const title = `${TYPE_LABELS[meterType] || 'Verbrauch'} (${minYear}${minYear !== maxYear ? `–${maxYear}` : ''})`;

  return (
    <div>
      <h4 className="text-sm font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider mb-3">
        {title}
      </h4>
      {/* On phones the 12-month grouped chart scrolls horizontally instead of squeezing */}
      <div className="overflow-x-auto">
      <div className="h-[280px] min-w-[560px] md:min-w-0 md:w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? '#404040' : '#f3f4f6'} />
            <XAxis
              dataKey="month"
              tick={{ fill: isDark ? '#d1d5db' : '#9ca3af', fontSize: 12 }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              tick={{ fill: isDark ? '#d1d5db' : '#9ca3af', fontSize: 12 }}
              tickLine={false}
              axisLine={false}
              label={{
                value: unit,
                angle: -90,
                position: 'insideLeft',
                offset: 10,
                style: { fill: isDark ? '#9ca3af' : '#6b7280', fontSize: 12 },
              }}
            />
            <Tooltip
              formatter={(val: number, name: string) => [
                `${val.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unit}`,
                name,
              ]}
              contentStyle={{
                borderRadius: '8px',
                border: 'none',
                boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
                backgroundColor: isDark ? '#374151' : '#ffffff',
                color: isDark ? '#f3f4f6' : '#1f2937',
              }}
              cursor={{ fill: isDark ? '#1f2937' : '#f9fafb' }}
            />
            <Legend />
            {years.map((year, i) => (
              <Bar
                key={year}
                dataKey={String(year)}
                fill={YEAR_COLORS[i % YEAR_COLORS.length]}
                radius={[4, 4, 0, 0]}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      </div>
    </div>
  );
}
