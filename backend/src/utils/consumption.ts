const MS_PER_DAY = 86_400_000;

/**
 * CO₂ emission estimates per consumed unit:
 * - STROM: German grid mix ≈ 0.363 kg CO₂/kWh (Umweltbundesamt, 2024)
 * - GAS:   ≈ 2.04 kg CO₂/m³ (≈ 10.15 kWh/m³ × 0.201 kg CO₂/kWh)
 * Warm water has no factor — its footprint depends on the heating system.
 */
export const CO2_FACTORS_KG_PER_UNIT: Record<string, number> = {
  STROM: 0.363,
  GAS: 2.04,
};

export interface PricePeriod {
  pricePerUnit: number;
  validFrom: Date;
}

export interface PeriodSummary {
  consumption: number;
  cost: number | null;
  pricedConsumption: number;
  co2Kg: number | null;
}

export interface ConsumptionSummaryResult {
  unit: string;
  hasPrices: boolean;
  asOf: string;
  periods: {
    currentYear: PeriodSummary;
    previousYearSamePeriod: PeriodSummary;
    previousYearTotal: PeriodSummary;
    rolling12m: PeriodSummary;
    priorRolling12m: PeriodSummary;
  };
}

const UNIT_MAP: Record<string, string> = {
  STROM: 'kWh',
  GAS: 'm³',
  WASSER_WARM: 'm³',
};

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

const dayKey = (date: Date) =>
  `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;

/** Convert a Date's UTC calendar day to an integer epoch day index. */
const toUtcDayIndex = (date: Date) =>
  Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / MS_PER_DAY
  );

/** Convert a YYYY-MM-DD key to an integer epoch day index. */
const keyToDayIndex = (key: string) =>
  Math.floor(
    Date.UTC(
      Number(key.slice(0, 4)),
      Number(key.slice(5, 7)) - 1,
      Number(key.slice(8, 10))
    ) / MS_PER_DAY
  );

const dayIndexToKey = (dayIdx: number) => dayKey(new Date(dayIdx * MS_PER_DAY));

/** Number of days in a UTC calendar month (month is 0-based). */
const daysInUtcMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** Shifts a YYYY-MM-DD day key by a number of days (negative = back). */
export function shiftDayKey(key: string, days: number): string {
  return dayIndexToKey(keyToDayIndex(key) + days);
}

/**
 * Pro-rates the consumption of consecutive meter readings onto UTC calendar
 * days: each day in [prevDate, currDate) gets an equal share.
 *
 * Without pro-rating, the whole consumption between two readings would land
 * on the first reading's date — a Jan 28 → Mar 3 interval would credit
 * everything to January and show February as zero.
 *
 * Map keys are YYYY-MM-DD.
 */
export function proRateDaily(
  readings: { readingDate: Date; value: number }[],
  dailyMap: Map<string, number> = new Map()
): Map<string, number> {
  for (let i = 1; i < readings.length; i++) {
    const prev = readings[i - 1];
    const curr = readings[i];
    const consumption = curr.value - prev.value;

    const startDay = toUtcDayIndex(prev.readingDate);
    const endDay = toUtcDayIndex(curr.readingDate);
    const totalDays = endDay - startDay;
    if (totalDays <= 0) continue;

    const perDay = consumption / totalDays;
    let year = prev.readingDate.getUTCFullYear();
    let month = prev.readingDate.getUTCMonth();
    let day = prev.readingDate.getUTCDate();
    let monthDays = daysInUtcMonth(year, month);
    let prefix = `${year}-${pad2(month + 1)}-`;

    for (let step = 0; step < totalDays; step++) {
      const key = `${prefix}${pad2(day)}`;
      dailyMap.set(key, (dailyMap.get(key) ?? 0) + perDay);
      day++;
      if (day > monthDays) {
        day = 1;
        month++;
        if (month === 12) {
          month = 0;
          year++;
        }
        monthDays = daysInUtcMonth(year, month);
        prefix = `${year}-${pad2(month + 1)}-`;
      }
    }
  }

  return dailyMap;
}

/**
 * Pro-rated consumption summed per month. Map keys are `${year}-${month}`
 * with a 0-based month (matches the frontend's month index).
 *
 * Steps directly by calendar month using exact overlap day counts rather than
 * allocating and iterating a temporary per-day Map.
 */
export function proRateMonthly(
  readings: { readingDate: Date; value: number }[],
  monthlyMap: Map<string, number> = new Map()
): Map<string, number> {
  for (let i = 1; i < readings.length; i++) {
    const prev = readings[i - 1];
    const curr = readings[i];
    const consumption = curr.value - prev.value;

    const startDay = toUtcDayIndex(prev.readingDate);
    const endDay = toUtcDayIndex(curr.readingDate);
    const totalDays = endDay - startDay;
    if (totalDays <= 0) continue;

    const perDay = consumption / totalDays;
    let year = prev.readingDate.getUTCFullYear();
    let month = prev.readingDate.getUTCMonth();
    let cursor = startDay;

    while (cursor < endDay) {
      const nextMonth = month === 11 ? 0 : month + 1;
      const nextYear = month === 11 ? year + 1 : year;
      const nextMonthStart = Math.floor(Date.UTC(nextYear, nextMonth, 1) / MS_PER_DAY);
      const chunkEnd = nextMonthStart < endDay ? nextMonthStart : endDay;
      const overlapDays = chunkEnd - cursor;

      const key = `${year}-${month}`;
      monthlyMap.set(key, (monthlyMap.get(key) ?? 0) + overlapDays * perDay);

      cursor = chunkEnd;
      year = nextYear;
      month = nextMonth;
    }
  }

  return monthlyMap;
}

/**
 * The price applicable on a given day: the entry with the latest
 * validFrom <= day, or null if no price is valid yet on that day.
 */
export function priceAt(prices: PricePeriod[], day: string): number | null {
  let result: number | null = null;
  let resultFrom = '';
  for (const price of prices) {
    const from = dayKey(price.validFrom);
    if (from <= day && from >= resultFrom) {
      result = price.pricePerUnit;
      resultFrom = from;
    }
  }
  return result;
}

interface NormalizedPriceSegment {
  startDay: number;
  endDay: number; // exclusive
  pricePerUnit: number;
}

/**
 * Normalizes a meter's price periods into disjoint half-open day intervals
 * [startDay, endDay) matching `priceAt` semantics (latest validFrom <= day;
 * later entries win on duplicate validFrom dates).
 */
function buildPriceSegments(prices: PricePeriod[]): NormalizedPriceSegment[] {
  if (prices.length === 0) return [];
  const indexed = prices.map((p, idx) => ({
    day: toUtcDayIndex(p.validFrom),
    pricePerUnit: p.pricePerUnit,
    idx,
  }));
  // Sort by day ascending, preserving later input index on ties
  indexed.sort((a, b) => (a.day !== b.day ? a.day - b.day : a.idx - b.idx));

  // Deduplicate same validFrom day by keeping the last entry (matches `>=` in priceAt)
  const deduped: { day: number; pricePerUnit: number }[] = [];
  for (const item of indexed) {
    if (deduped.length > 0 && deduped[deduped.length - 1].day === item.day) {
      deduped[deduped.length - 1].pricePerUnit = item.pricePerUnit;
    } else {
      deduped.push({ day: item.day, pricePerUnit: item.pricePerUnit });
    }
  }

  const segments: NormalizedPriceSegment[] = [];
  for (let i = 0; i < deduped.length; i++) {
    segments.push({
      startDay: deduped[i].day,
      endDay: i + 1 < deduped.length ? deduped[i + 1].day : Number.POSITIVE_INFINITY,
      pricePerUnit: deduped[i].pricePerUnit,
    });
  }
  return segments;
}

/**
 * Computes the multi-period consumption, cost, and CO₂ summary for a set of
 * meters in closed-form O(readings + prices) without per-day string/Map churn.
 */
export function computeConsumptionSummary(
  meters: { readings: { readingDate: Date; value: number }[]; prices: PricePeriod[] }[],
  type: string,
  today: string = new Date().toISOString().split('T')[0]
): ConsumptionSummaryResult {
  const year = Number(today.slice(0, 4));
  const monthDay = today.slice(5);
  const todayIdx = keyToDayIndex(today);

  // Period windows as half-open [startDay, endDayExclusive)
  const windows = [
    { start: keyToDayIndex(`${year}-01-01`), end: todayIdx + 1 }, // 0: currentYear
    { start: keyToDayIndex(`${year - 1}-01-01`), end: keyToDayIndex(`${year - 1}-${monthDay}`) + 1 }, // 1: previousYearSamePeriod
    { start: keyToDayIndex(`${year - 1}-01-01`), end: keyToDayIndex(`${year - 1}-12-31`) + 1 }, // 2: previousYearTotal
    { start: todayIdx - 364, end: todayIdx + 1 }, // 3: rolling12m
    { start: todayIdx - 729, end: todayIdx - 364 }, // 4: priorRolling12m
  ];

  const totals = windows.map(() => ({ consumption: 0, cost: 0, pricedConsumption: 0 }));
  let minWindowStart = windows[0].start;
  let maxWindowEnd = windows[0].end;
  for (const w of windows) {
    if (w.start < minWindowStart) minWindowStart = w.start;
    if (w.end > maxWindowEnd) maxWindowEnd = w.end;
  }

  let hasPrices = false;

  for (const meter of meters) {
    if (meter.prices.length > 0) hasPrices = true;
    const priceSegments = buildPriceSegments(meter.prices);
    const readings = meter.readings;

    for (let i = 1; i < readings.length; i++) {
      const startDay = toUtcDayIndex(readings[i - 1].readingDate);
      const endDay = toUtcDayIndex(readings[i].readingDate);
      const totalDays = endDay - startDay;
      if (totalDays <= 0) continue;

      // Skip intervals completely outside all summary windows
      if (endDay <= minWindowStart || startDay >= maxWindowEnd) continue;

      const perDay = (readings[i].value - readings[i - 1].value) / totalDays;

      for (let wIdx = 0; wIdx < windows.length; wIdx++) {
        const w = windows[wIdx];
        const lo = startDay > w.start ? startDay : w.start;
        const hi = endDay < w.end ? endDay : w.end;
        if (hi <= lo) continue;

        const agg = totals[wIdx];
        agg.consumption += (hi - lo) * perDay;

        for (let pIdx = 0; pIdx < priceSegments.length; pIdx++) {
          const seg = priceSegments[pIdx];
          if (seg.startDay >= hi) break;
          if (seg.endDay <= lo) continue;
          const pLo = lo > seg.startDay ? lo : seg.startDay;
          const pHi = hi < seg.endDay ? hi : seg.endDay;
          const priced = (pHi - pLo) * perDay;
          agg.pricedConsumption += priced;
          agg.cost += priced * seg.pricePerUnit;
        }
      }
    }
  }

  const co2Factor = CO2_FACTORS_KG_PER_UNIT[type] ?? null;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const toPeriod = (agg: { consumption: number; cost: number; pricedConsumption: number }): PeriodSummary => ({
    consumption: round2(agg.consumption),
    cost: agg.pricedConsumption > 0 ? round2(agg.cost) : null,
    pricedConsumption: round2(agg.pricedConsumption),
    co2Kg: co2Factor !== null ? round2(agg.consumption * co2Factor) : null,
  });

  return {
    unit: UNIT_MAP[type] || 'kWh',
    hasPrices,
    asOf: today,
    periods: {
      currentYear: toPeriod(totals[0]),
      previousYearSamePeriod: toPeriod(totals[1]),
      previousYearTotal: toPeriod(totals[2]),
      rolling12m: toPeriod(totals[3]),
      priorRolling12m: toPeriod(totals[4]),
    },
  };
}
