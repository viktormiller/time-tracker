import { describe, it, expect } from 'vitest';
import {
  proRateMonthly,
  proRateDaily,
  priceAt,
  shiftDayKey,
  computeConsumptionSummary,
  CO2_FACTORS_KG_PER_UNIT,
} from '../utils/consumption';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('proRateMonthly', () => {
  it('attributes an interval within one month to that month', () => {
    const map = proRateMonthly([
      { readingDate: d('2026-06-01'), value: 1000 },
      { readingDate: d('2026-06-30'), value: 1029 },
    ]);

    expect(map.size).toBe(1);
    expect(map.get('2026-5')).toBeCloseTo(29); // June = month index 5
  });

  it('splits a Jan 28 → Mar 3 interval across Jan/Feb/Mar by day share', () => {
    // 34 days total (2026 is not a leap year): 4 in Jan, 28 in Feb, 2 in Mar
    const map = proRateMonthly([
      { readingDate: d('2026-01-28'), value: 0 },
      { readingDate: d('2026-03-03'), value: 340 }, // 10 per day
    ]);

    expect(map.get('2026-0')).toBeCloseTo(40); // Jan 28–31
    expect(map.get('2026-1')).toBeCloseTo(280); // all of Feb
    expect(map.get('2026-2')).toBeCloseTo(20); // Mar 1–2
  });

  it('preserves the total consumption across months', () => {
    const map = proRateMonthly([
      { readingDate: d('2025-11-15'), value: 500 },
      { readingDate: d('2026-02-10'), value: 787.5 },
    ]);

    const total = Array.from(map.values()).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(287.5);
    // spans years: Nov + Dec 2025, Jan + Feb 2026
    expect(Array.from(map.keys()).sort()).toEqual(['2025-10', '2025-11', '2026-0', '2026-1'].sort());
  });

  it('accumulates multiple reading pairs and multiple meters into the same map', () => {
    const map = new Map<string, number>();
    proRateMonthly(
      [
        { readingDate: d('2026-06-01'), value: 0 },
        { readingDate: d('2026-07-01'), value: 30 },
      ],
      map
    );
    proRateMonthly(
      [
        { readingDate: d('2026-06-11'), value: 100 },
        { readingDate: d('2026-06-21'), value: 150 },
      ],
      map
    );

    expect(map.get('2026-5')).toBeCloseTo(30 + 50);
  });

  it('ignores same-day duplicate dates and single readings', () => {
    expect(proRateMonthly([{ readingDate: d('2026-06-01'), value: 42 }]).size).toBe(0);
    expect(
      proRateMonthly([
        { readingDate: d('2026-06-01'), value: 42 },
        { readingDate: d('2026-06-01'), value: 42 },
      ]).size
    ).toBe(0);
  });
});

describe('proRateDaily', () => {
  it('spreads consumption evenly over the interval days', () => {
    const map = proRateDaily([
      { readingDate: d('2026-06-01'), value: 100 },
      { readingDate: d('2026-06-11'), value: 150 },
    ]);

    expect(map.size).toBe(10); // Jun 1–10, exclusive end
    expect(map.get('2026-06-01')).toBeCloseTo(5);
    expect(map.get('2026-06-10')).toBeCloseTo(5);
    expect(map.get('2026-06-11')).toBeUndefined();
  });
});

describe('priceAt', () => {
  const prices = [
    { pricePerUnit: 0.3, validFrom: d('2025-01-01') },
    { pricePerUnit: 0.35, validFrom: d('2026-04-01') },
  ];

  it('picks the latest price whose validFrom is on or before the day', () => {
    expect(priceAt(prices, '2025-06-15')).toBe(0.3);
    expect(priceAt(prices, '2026-04-01')).toBe(0.35);
    expect(priceAt(prices, '2026-12-31')).toBe(0.35);
  });

  it('returns null before any price is valid', () => {
    expect(priceAt(prices, '2024-12-31')).toBeNull();
    expect(priceAt([], '2026-01-01')).toBeNull();
  });
});

describe('shiftDayKey', () => {
  it('shifts across month and year boundaries', () => {
    expect(shiftDayKey('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftDayKey('2026-03-01', -1)).toBe('2026-02-28'); // 2026 is not a leap year
    expect(shiftDayKey('2026-07-06', -364)).toBe('2025-07-07');
  });
});

describe('computeConsumptionSummary equivalence', () => {
  it('matches naive day-by-day proRateDaily + priceAt across multiple meters, leap years, unsorted prices and partial price coverage', () => {
    const meters = [
      {
        readings: [
          { readingDate: d('2024-01-15'), value: 1000 },
          { readingDate: d('2024-03-10'), value: 1350 }, // crosses leap day 2024-02-29
          { readingDate: d('2025-06-20'), value: 2900 },
          { readingDate: d('2026-05-01'), value: 4400 },
          { readingDate: d('2026-12-14'), value: 5600 },
        ],
        // Unsorted + duplicate validFrom date (later entry must win)
        prices: [
          { pricePerUnit: 0.42, validFrom: d('2026-01-01') },
          { pricePerUnit: 0.30, validFrom: d('2024-06-01') },
          { pricePerUnit: 0.35, validFrom: d('2025-01-01') },
          { pricePerUnit: 0.38, validFrom: d('2025-01-01') },
        ],
      },
      {
        // Second meter without any prices -> tests partial pricedConsumption tracking
        readings: [
          { readingDate: d('2025-01-01'), value: 0 },
          { readingDate: d('2026-12-14'), value: 1000 },
        ],
        prices: [],
      },
    ];

    const today = '2026-12-14';
    const optimized = computeConsumptionSummary(meters, 'STROM', today);

    // Naive day-by-day reference
    const days = new Map<string, { consumption: number; cost: number; pricedConsumption: number }>();
    for (const meter of meters) {
      const daily = proRateDaily(meter.readings);
      for (const [day, consumption] of daily) {
        const price = priceAt(meter.prices, day);
        const agg = days.get(day) ?? { consumption: 0, cost: 0, pricedConsumption: 0 };
        agg.consumption += consumption;
        if (price !== null) {
          agg.cost += consumption * price;
          agg.pricedConsumption += consumption;
        }
        days.set(day, agg);
      }
    }
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const co2Factor = CO2_FACTORS_KG_PER_UNIT.STROM;
    const sumPeriod = (from: string, to: string) => {
      let consumption = 0;
      let cost = 0;
      let pricedConsumption = 0;
      for (const [day, agg] of days) {
        if (day >= from && day <= to) {
          consumption += agg.consumption;
          cost += agg.cost;
          pricedConsumption += agg.pricedConsumption;
        }
      }
      return {
        consumption: round2(consumption),
        cost: pricedConsumption > 0 ? round2(cost) : null,
        pricedConsumption: round2(pricedConsumption),
        co2Kg: round2(consumption * co2Factor),
      };
    };

    expect(optimized.unit).toBe('kWh');
    expect(optimized.hasPrices).toBe(true);
    expect(optimized.asOf).toBe(today);
    expect(optimized.periods.currentYear).toEqual(sumPeriod('2026-01-01', today));
    expect(optimized.periods.previousYearSamePeriod).toEqual(sumPeriod('2025-01-01', '2025-12-14'));
    expect(optimized.periods.previousYearTotal).toEqual(sumPeriod('2025-01-01', '2025-12-31'));
    expect(optimized.periods.rolling12m).toEqual(sumPeriod(shiftDayKey(today, -364), today));
    expect(optimized.periods.priorRolling12m).toEqual(
      sumPeriod(shiftDayKey(today, -729), shiftDayKey(today, -365))
    );
  });

  it('proRateMonthly matches leap-year February 2024 (29 days)', () => {
    const map = proRateMonthly([
      { readingDate: d('2024-01-30'), value: 0 },
      { readingDate: d('2024-03-02'), value: 320 }, // 2 days Jan + 29 days Feb + 1 day Mar = 32 days -> 10/day
    ]);
    expect(map.get('2024-0')).toBeCloseTo(20);
    expect(map.get('2024-1')).toBeCloseTo(290);
    expect(map.get('2024-2')).toBeCloseTo(10);
  });
});
