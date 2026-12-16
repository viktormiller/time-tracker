import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

const TIME_ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `tz` is an IANA time zone name this runtime knows (offsets like +09:00 are not; aliases such as Asia/Kolkata are, as the Mac sends them). */
export function isValidTimeZone(tz: string): boolean {
  if (!TIME_ZONE_NAME.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Whether `day` is a real calendar date written as YYYY-MM-DD. */
export function isValidDay(day: string): boolean {
  const m = DAY.exec(day);
  if (!m) return false;
  const [year, month, date] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(year, month - 1, date));
  // Date.UTC maps years 0 to 99 to 1900 to 1999; the round trip catches that too.
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === date;
}

/** The calendar day `n` days after (or before, when negative) `day`. */
export function addDays(day: string, n: number): string {
  const m = DAY.exec(day)!;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n));
  return d.toISOString().slice(0, 10);
}

/**
 * The first instant of `day` in `tz`. Normally local midnight; where midnight does
 * not exist (a daylight saving gap there, as in America/Santiago) the first instant
 * that exists on that day, like jiff's `start_of_day` on the Mac.
 */
function startOfDay(day: string, tz: string): Date {
  const midnight = fromZonedTime(`${day}T00:00:00`, tz);
  if (dayOf(midnight, tz) >= day) return midnight;
  // The midnight resolved onto the previous local day: search forward for the day's first instant.
  let low = midnight.getTime(); // before the day
  let high = low + 48 * 3_600_000; // on or after the day
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2);
    if (dayOf(new Date(mid), tz) >= day) high = mid;
    else low = mid;
  }
  return new Date(high);
}

/** First instant of `day` to the first instant of the next day in `tz`; `end` is exclusive. */
export function dayRange(day: string, tz: string): { start: Date; end: Date } {
  return { start: startOfDay(day, tz), end: startOfDay(addDays(day, 1), tz) };
}

/** The calendar day of `instant` in `tz`. */
export function dayOf(instant: Date, tz: string): string {
  return formatInTimeZone(instant, tz, 'yyyy-MM-dd');
}
