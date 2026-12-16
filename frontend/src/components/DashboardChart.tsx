import { memo, useMemo, useState, useCallback, useId } from 'react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  LabelList,
  Cell,
  ReferenceLine,
} from 'recharts';
import { format, parseISO, isWeekend, getDay } from 'date-fns';
import { de } from 'date-fns/locale/de';
import type { DailyStats } from '../lib/dashboard-data';
import type { TimeEntrySource } from '../lib/source-percentages';

const SOURCE_BY_LABEL: Record<string, TimeEntrySource> = {
  Toggl: 'TOGGL',
  Tempo: 'TEMPO',
  Clockify: 'CLOCKIFY',
  Manual: 'MANUAL',
  'VTT Desktop': 'DESKTOP',
};

const STACK_ORDER = ['TOGGL', 'TEMPO', 'CLOCKIFY', 'MANUAL', 'DESKTOP'] as const;

interface ChartTickProps {
  x?: number;
  y?: number;
  payload?: { value?: string };
}

interface BarClickPayload {
  dateStr?: string;
  activeLabel?: string;
  activePayload?: Array<{ payload?: { dateStr?: string } }>;
}

interface DashboardChartProps {
  aggregatedData: DailyStats[];
  chartData: DailyStats[];
  averageWindow: number;
  excludedSources: string[];
  sourcePercentages: Record<TimeEntrySource, number>;
  selectedDay: string | null;
  isDarkMode: boolean;
  dailyLimit: number | null;
  showDailyLimit: boolean;
  showAverage: boolean;
  showChartValues: boolean;
  onSelectDay: (dateStr: string) => void;
}

export const DashboardChart = memo(function DashboardChart({
  aggregatedData,
  chartData,
  averageWindow,
  excludedSources,
  sourcePercentages,
  selectedDay,
  isDarkMode,
  dailyLimit,
  showDailyLimit,
  showAverage,
  showChartValues,
  onSelectDay,
}: DashboardChartProps) {
  const [chartWidth, setChartWidth] = useState(0);

  const stripeId = useId();
  const desktopSeries = [
    { key: 'desktopPersonalHours', label: 'VTT Desktop', color: '#06b6d4' },
    { key: 'desktopAgentHours', label: 'VTT · Agent', color: '#06b6d4' },
    { key: 'desktopMixedHours', label: 'VTT · Gemischt', color: '#0e7490' },
  ] as const;
  const series = desktopSeries.filter(s => chartData.some(d => d[s.key] > 0));
  const totalHours = chartData.reduce((sum, d) => sum + d.totalHours, 0);
  // Keep every layer of a VTT stack in the same render phase when a poll
  // adds or removes segments. Mixing animated bars and static ones leaves gaps.
  const hasDesktop = chartData.some(d => d.desktopHours > 0);
  const visibleSources = useMemo(
    () => STACK_ORDER.filter((s) => !excludedSources.includes(s) && (s !== 'DESKTOP' || hasDesktop)),
    [excludedSources, hasDesktop]
  );

  const isSourceVisible = (s: string) => !excludedSources.includes(s);

  const barRadius = (s: (typeof STACK_ORDER)[number]): [number, number, number, number] => {
    const i = visibleSources.indexOf(s);
    const top = i === visibleSources.length - 1;
    const bottom = i === 0;
    return [top ? 4 : 0, top ? 4 : 0, bottom ? 4 : 0, bottom ? 4 : 0];
  };

  const chartTicks = useMemo(() => {
    if (chartData.length > 90) {
      return chartData
        .filter((day) => parseISO(day.dateStr).getDate() === 1)
        .map((day) => day.dateStr);
    }

    if (chartWidth > 0 && chartWidth < 900 && chartData.length > 20 && chartData.length <= 45) {
      return chartData
        .filter((day) => getDay(parseISO(day.dateStr)) === 0)
        .map((day) => day.dateStr);
    }

    const step = chartData.length > 45 ? 14 : chartData.length > 20 ? 2 : 1;
    return chartData.filter((_, index) => index % step === 0).map((day) => day.dateStr);
  }, [chartData, chartWidth]);

  const formatChartTick = useCallback(
    (dateStr: string) => {
      const date = parseISO(dateStr);
      if (chartData.length > 90) return format(date, 'MMM', { locale: de });
      if (chartData.length > 45) return format(date, 'dd.MM');
      return format(date, 'EE dd.MM', { locale: de });
    },
    [chartData.length]
  );

  const handleBarClick = useCallback(
    (data: BarClickPayload) => {
      let clickedDateStr: string | null = null;
      if (typeof data?.activeLabel === 'string') clickedDateStr = data.activeLabel;
      else if (data?.dateStr) clickedDateStr = data.dateStr;
      else if (data?.activePayload && data.activePayload.length > 0) {
        clickedDateStr = data.activePayload[0].payload?.dateStr ?? null;
      }
      if (clickedDateStr) onSelectDay(clickedDateStr);
    },
    [onSelectDay]
  );

  const renderXAxisTick = useCallback(
    (props: ChartTickProps) => {
      const x = props.x ?? 0;
      const y = props.y ?? 0;
      const dateStr = props.payload?.value ?? '';
      const date = parseISO(dateStr);
      const isWknd = chartData.length <= 45 && isWeekend(date);
      return (
        <text
          x={x}
          y={y + 12}
          textAnchor="middle"
          fontSize={11}
          fill={isWknd ? '#ef4444' : isDarkMode ? '#d1d5db' : '#9ca3af'}
        >
          {formatChartTick(dateStr)}
        </text>
      );
    },
    [chartData.length, formatChartTick, isDarkMode]
  );

  return (
    <div className="h-[340px] sm:h-[400px] w-full overflow-x-clip">
      <ResponsiveContainer width="100%" height="100%" onResize={(width) => setChartWidth(width)}>
        <ComposedChart
          data={chartData}
          margin={{ top: showChartValues ? 28 : 12, right: 12, left: -12, bottom: 5 }}
          onClick={(state) => handleBarClick(state as unknown as BarClickPayload)}
        >
          <defs>
            <pattern id={stripeId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill={isDarkMode ? '#164e63' : '#cffafe'} />
              <rect width="3" height="6" fill="#06b6d4" />
            </pattern>
          </defs>
          <CartesianGrid
            strokeDasharray="3 3"
            vertical={false}
            stroke={isDarkMode ? '#404040' : '#f3f4f6'}
          />
          {dailyLimit && showDailyLimit && (
            <ReferenceLine
              y={dailyLimit}
              stroke="#ef4444"
              strokeDasharray="6 3"
              strokeWidth={1.5}
              label={{ value: `${dailyLimit}h`, position: 'right', fill: '#ef4444', fontSize: 12 }}
            />
          )}
          <XAxis
            dataKey="dateStr"
            ticks={chartTicks}
            interval={0}
            tickLine={false}
            axisLine={false}
            tick={renderXAxisTick}
          />
          <YAxis
            tick={{ fill: isDarkMode ? '#d1d5db' : '#9ca3af', fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(val) => `${val}h`}
          />
          <Tooltip
            formatter={(val: number, name) => [val.toFixed(2) + ' h', name]}
            labelFormatter={(label) =>
              typeof label === 'string'
                ? format(parseISO(label), 'EE dd.MM.yy', { locale: de })
                : String(label)
            }
            contentStyle={{
              borderRadius: '8px',
              border: 'none',
              boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
              backgroundColor: isDarkMode ? '#374151' : '#ffffff',
              color: isDarkMode ? '#f3f4f6' : '#1f2937',
            }}
            cursor={{ fill: isDarkMode ? '#1f2937' : '#f9fafb' }}
          />
          <Legend
            iconType="circle"
            height={chartWidth && chartWidth < 550 ? 84 : 48}
            wrapperStyle={{ paddingTop: '8px' }}
            formatter={(value: string) => {
              const part = series.find(s => s.label === value);
              if (part && totalHours > 0) {
                const share = chartData.reduce((sum, day) => sum + day[part.key], 0);
                return <span>{part.key === 'desktopAgentHours' && (
                  <i aria-hidden className="mr-1 inline-block size-3 rounded-sm bg-cyan-500"
                    style={{ backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 2px, #164e63 2px 4px)' }} />
                )}{value} {Math.round(100 * share / totalHours)}%</span>;
              }
              const source = SOURCE_BY_LABEL[value];
              return source ? `${value} ${sourcePercentages[source]}%` : value;
            }}
          />
          {isSourceVisible('TOGGL') && (
            <Bar
              isAnimationActive={!hasDesktop}
              name="Toggl"
              dataKey="togglHours"
              stackId="a"
              fill="#E57CD8"
              radius={barRadius('TOGGL')}
              cursor="pointer"
            >
              {aggregatedData.map((entry, index) => (
                <Cell
                  key={`cell-toggl-${index}`}
                  fill="#E57CD8"
                  fillOpacity={selectedDay && entry.dateStr !== selectedDay ? 0.3 : 1}
                />
              ))}
            </Bar>
          )}
          {isSourceVisible('TEMPO') && (
            <Bar
              isAnimationActive={!hasDesktop}
              name="Tempo"
              dataKey="tempoHours"
              stackId="a"
              fill="#3B82F6"
              radius={barRadius('TEMPO')}
              cursor="pointer"
            >
              {aggregatedData.map((entry, index) => (
                <Cell
                  key={`cell-tempo-${index}`}
                  fill="#3B82F6"
                  fillOpacity={selectedDay && entry.dateStr !== selectedDay ? 0.3 : 1}
                />
              ))}
            </Bar>
          )}
          {isSourceVisible('CLOCKIFY') && (
            <Bar
              isAnimationActive={!hasDesktop}
              name="Clockify"
              dataKey="clockifyHours"
              stackId="a"
              fill="#10B981"
              radius={barRadius('CLOCKIFY')}
              cursor="pointer"
            >
              {aggregatedData.map((entry, index) => (
                <Cell
                  key={`cell-clockify-${index}`}
                  fill="#10B981"
                  fillOpacity={selectedDay && entry.dateStr !== selectedDay ? 0.3 : 1}
                />
              ))}
            </Bar>
          )}
          {isSourceVisible('MANUAL') && (
            <Bar
              isAnimationActive={!hasDesktop}
              name="Manual"
              dataKey="manualHours"
              stackId="a"
              fill="#A855F7"
              radius={barRadius('MANUAL')}
              cursor="pointer"
            >
              {aggregatedData.map((entry, index) => (
                <Cell
                  key={`cell-manual-${index}`}
                  fill="#A855F7"
                  fillOpacity={selectedDay && entry.dateStr !== selectedDay ? 0.3 : 1}
                />
              ))}
            </Bar>
          )}
          {isSourceVisible('DESKTOP') && series.map((part, i) => (
            <Bar key={part.key} isAnimationActive={false} name={part.label} dataKey={part.key} stackId="a" fill={part.color}
              radius={i === series.length - 1 ? barRadius('DESKTOP') : 0} cursor="pointer">
              {aggregatedData.map(day => (
                <Cell key={day.dateStr}
                  fill={part.key === 'desktopAgentHours' ? 'url(#' + stripeId + ')' : part.color}
                  fillOpacity={selectedDay && day.dateStr !== selectedDay ? 0.3 : 1} />
              ))}
            </Bar>
          ))}
          {showAverage && (
            <Line
              type="monotone"
              dataKey="averageHours"
              name={`Ø ${averageWindow} Tage`}
              stroke="#F59E0B"
              strokeWidth={2.5}
              dot={false}
              activeDot={{ r: 4 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          )}
          {showChartValues && (
            <Line
              type="monotone"
              dataKey="totalHours"
              name="Gesamt"
              legendType="none"
              tooltipType="none"
              stroke="none"
              dot={false}
              activeDot={false}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="totalHours"
                position="top"
                offset={8}
                formatter={(value) =>
                  typeof value === 'number' && value > 0 ? value.toFixed(2) : ''
                }
                style={{
                  fontSize: '11px',
                  fill: isDarkMode ? '#9ca3af' : '#6b7280',
                  fontWeight: 600,
                }}
              />
            </Line>
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
});

export default DashboardChart;
