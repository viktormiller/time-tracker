import { describe, it, expect } from 'vitest';
import { addDays, dayOf, dayRange, isValidDay, isValidTimeZone } from '../utils/booking-day';

describe('isValidTimeZone', () => {
  it.each([
    ['Asia/Seoul', true],
    ['Europe/Berlin', true],
    ['UTC', true],
    ['asia/seoul', true],
    ['Asia/Kolkata', true],
    ['Etc/UTC', true],
    ['Mars/Olympus', false],
    ['', false],
    ['+09:00', false],
    ['Asia/Seoul ', false],
  ])('isValidTimeZone(%s) = %s', (tz, expected) => {
    expect(isValidTimeZone(tz)).toBe(expected);
  });
});

describe('dayRange', () => {
  it('a Seoul day runs from 15:00Z to 15:00Z', () => {
    const { start, end } = dayRange('2026-12-01', 'Asia/Seoul');
    expect(start.toISOString()).toBe('2026-11-30T15:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-01T15:00:00.000Z');
  });

  it('Berlin days around daylight saving have 23 and 25 hours', () => {
    const spring = dayRange('2026-03-29', 'Europe/Berlin');
    expect(spring.start.toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(spring.end.toISOString()).toBe('2026-03-29T22:00:00.000Z');
    const autumn = dayRange('2026-10-25', 'Europe/Berlin');
    expect(autumn.start.toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(autumn.end.toISOString()).toBe('2026-10-25T23:00:00.000Z');
  });
});

describe('dayRange without a local midnight', () => {
  it('Santiago 2026-09-06 starts at the first instant of the day (01:00 local)', () => {
    const day = dayRange('2026-09-06', 'America/Santiago');
    expect(day.start.toISOString()).toBe('2026-09-06T04:00:00.000Z');
    expect(dayOf(day.start, 'America/Santiago')).toBe('2026-09-06');
    expect(dayOf(new Date(day.start.getTime() - 1), 'America/Santiago')).toBe('2026-09-05');
    expect(dayRange('2026-09-05', 'America/Santiago').end.toISOString()).toBe('2026-09-06T04:00:00.000Z');
  });

  it('the day after Santiago 2026-09-06 starts at local midnight again', () => {
    const next = dayRange('2026-09-07', 'America/Santiago');
    expect(next.start.toISOString()).toBe('2026-09-07T03:00:00.000Z');
    expect(dayRange('2026-09-06', 'America/Santiago').end.toISOString()).toBe('2026-09-07T03:00:00.000Z');
  });
});

describe('dayOf', () => {
  it('puts local midnight on the new day', () => {
    expect(dayOf(new Date('2026-12-01T15:00:00.000Z'), 'Asia/Seoul')).toBe('2026-12-02');
    expect(dayOf(new Date('2026-12-01T14:59:59.999Z'), 'Asia/Seoul')).toBe('2026-12-01');
  });
});

describe('isValidDay', () => {
  it('refuses impossible dates', () => {
    expect(isValidDay('2026-02-30')).toBe(false);
    expect(isValidDay('2026-13-01')).toBe(false);
    expect(isValidDay('2026-1-01')).toBe(false);
    expect(isValidDay('2028-02-29')).toBe(true);
    expect(isValidDay('2026-12-01')).toBe(true);
  });
});

describe('addDays', () => {
  it('moves across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
