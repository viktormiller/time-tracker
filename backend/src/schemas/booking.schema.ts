import { addDays, dayRange, isValidDay, isValidTimeZone } from '../utils/booking-day';
import {
  hasUnstorableString,
  MAX_BODY_DEPTH,
  MAX_INT4,
  nestsDeeperThan,
  parseIsoTimestamp,
  validation,
} from './desktop.schema';

export interface BookingClaimInput {
  sessionId: string;
  sessionVersion: number;
  ms: bigint;
  pieces: Array<{ start: Date; end: Date }>;
}

/** A validated PUT of one booking or skip. */
export interface BookingInput {
  bookingId: string;
  kind: 'booking' | 'skip';
  day: string;
  timezone: string;
  dayStart: Date;
  dayEnd: Date;
  projectId: string | null;
  amountRule: 'sum' | 'coverage' | 'custom' | null;
  durationMs: bigint;
  description: string;
  firstStart: Date | null;
  approvedAt: Date;
  /** The body exactly as received, the stored snapshot. */
  body: Record<string, unknown>;
  claims: BookingClaimInput[];
}

const MAX_BOOKING_ID_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 5000;
export const MAX_ENTRIES_DAYS = 62;
const AMOUNT_RULES = ['sum', 'coverage', 'custom'] as const;
const FIGURE_NAMES = ['person_ms', 'agent_ms', 'coverage_ms'] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isInteger(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function timestamp(value: unknown, name: string): Date {
  const ms = parseIsoTimestamp(value);
  if (ms === null) throw validation(`${name} must be an ISO 8601 timestamp with time zone`);
  return new Date(ms);
}

/** The id of a booking path: 1 to 100 characters PostgreSQL can store. */
export function parseBookingId(id: string): string {
  const length = [...id].length;
  if (length < 1 || length > MAX_BOOKING_ID_LENGTH) {
    throw validation(`The booking id must have 1 to ${MAX_BOOKING_ID_LENGTH} characters`);
  }
  if (hasUnstorableString(id)) throw validation('Strings must not contain U+0000 or unpaired surrogates');
  return id;
}

function parseClaim(raw: unknown, index: number, dayStart: Date, dayEnd: Date): BookingClaimInput {
  const at = `claims[${index}]`;
  if (!isObject(raw)) throw validation(`${at} must be an object`);
  if (typeof raw.session_id !== 'string' || raw.session_id.length === 0) {
    throw validation(`${at}.session_id must be a non-empty string`);
  }
  if (!isInteger(raw.session_version, 1, MAX_INT4)) {
    throw validation(`${at}.session_version must be a positive integer up to ${MAX_INT4}`);
  }
  if (!isInteger(raw.ms, 0)) throw validation(`${at}.ms must be an integer of at least 0`);
  if (!Array.isArray(raw.pieces) || raw.pieces.length === 0) {
    throw validation(`${at}.pieces must be a non-empty array`);
  }

  let piecesMs = 0;
  const pieces = raw.pieces.map((piece, i) => {
    if (!isObject(piece)) throw validation(`${at}.pieces[${i}] must be an object`);
    const start = timestamp(piece.start, `${at}.pieces[${i}].start`);
    const end = timestamp(piece.end, `${at}.pieces[${i}].end`);
    if (start.getTime() >= end.getTime()) throw validation(`${at}.pieces[${i}] must start before it ends`);
    if (start.getTime() < dayStart.getTime() || end.getTime() > dayEnd.getTime()) {
      throw validation(`${at}.pieces[${i}] must lie within the day`);
    }
    piecesMs += end.getTime() - start.getTime();
    return { start, end };
  });

  // Pieces touching at a boundary do not overlap.
  const sorted = [...pieces].sort((a, b) => a.start.getTime() - b.start.getTime());
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start.getTime() < sorted[i - 1].end.getTime()) {
      throw validation(`${at}.pieces must not overlap`);
    }
  }
  if (raw.ms > piecesMs) throw validation(`${at}.ms must not exceed the length of its pieces`);

  return { sessionId: raw.session_id, sessionVersion: raw.session_version, ms: BigInt(raw.ms), pieces };
}

/** Validates params and body of `PUT /api/desktop/bookings/:id`. Needs no database. */
export function parseBookingPut(params: { id: string }, body: unknown): BookingInput {
  const bookingId = parseBookingId(params.id);
  if (!isObject(body)) throw validation('The body must be an object');
  if (nestsDeeperThan(body, MAX_BODY_DEPTH)) {
    throw validation(`The body must not nest objects and arrays deeper than ${MAX_BODY_DEPTH} levels`);
  }
  if (hasUnstorableString(body)) throw validation('Strings must not contain U+0000 or unpaired surrogates');

  const kind = body.kind;
  if (kind !== 'booking' && kind !== 'skip') throw validation('kind must be booking or skip');
  const approvedAt = timestamp(body.approved_at, 'approved_at');

  const day = body.day;
  if (typeof day !== 'string' || !isValidDay(day)) throw validation('day must be a date as YYYY-MM-DD');
  const timezone = body.timezone;
  if (typeof timezone !== 'string' || !isValidTimeZone(timezone)) {
    throw validation('timezone must be an IANA time zone name');
  }
  const { start: dayStart, end: dayEnd } = dayRange(day, timezone);

  if (!Array.isArray(body.claims) || body.claims.length === 0) throw validation('claims must be a non-empty array');
  const claims = body.claims.map((claim, i) => parseClaim(claim, i, dayStart, dayEnd));
  if (new Set(claims.map((c) => c.sessionId)).size !== claims.length) {
    throw validation('claims must name each session once');
  }

  const common = { bookingId, kind: kind as 'booking' | 'skip', day, timezone, dayStart, dayEnd, approvedAt, body, claims };

  if (kind === 'skip') {
    const projectId = body.project_id;
    if (projectId !== null && typeof projectId !== 'string') throw validation('project_id must be null or a string');
    if (body.amount_rule !== null) throw validation('amount_rule must be null for a skip');
    if (body.figures !== null) throw validation('figures must be null for a skip');
    if (body.first_start !== null) throw validation('first_start must be null for a skip');
    if (body.description !== '') throw validation('description must be empty for a skip');
    const sum = claims.reduce((total, c) => total + c.ms, 0n);
    if (!isInteger(body.duration_ms, 0) || BigInt(body.duration_ms) !== sum) {
      throw validation('duration_ms must equal the sum of the claims ms for a skip');
    }
    return { ...common, projectId, amountRule: null, durationMs: sum, description: '', firstStart: null };
  }

  const projectId = body.project_id;
  if (typeof projectId !== 'string' || projectId.length === 0) throw validation('project_id must be a non-empty string');
  const amountRule = body.amount_rule;
  if (!AMOUNT_RULES.includes(amountRule as (typeof AMOUNT_RULES)[number])) {
    throw validation('amount_rule must be sum, coverage or custom');
  }
  if (!isInteger(body.duration_ms, 1)) throw validation('duration_ms must be an integer above 0');
  const description = body.description;
  if (typeof description !== 'string') throw validation('description must be a string');
  if ([...description].length > MAX_DESCRIPTION_LENGTH) {
    throw validation(`description must have at most ${MAX_DESCRIPTION_LENGTH} characters`);
  }
  const figures = body.figures;
  if (!isObject(figures)) throw validation('figures must be an object');
  for (const name of FIGURE_NAMES) {
    if (!isInteger(figures[name], 0)) throw validation(`figures.${name} must be an integer of at least 0`);
  }
  // A typed custom amount may differ. A calculated one must match the
  // approved snapshot and must never silently turn into a custom booking.
  const claimed = claims.reduce((sum, claim) => sum + claim.ms, 0n);
  if (amountRule === 'sum' && (
    BigInt(body.duration_ms) !== claimed ||
    BigInt(figures.person_ms as number) + BigInt(figures.agent_ms as number) !== claimed
  )) {
    throw validation('A sum booking must match its claims and the person and agent totals');
  }
  if (amountRule === 'coverage' && body.duration_ms !== figures.coverage_ms) {
    throw validation('A coverage booking must match the approved coverage');
  }
  const firstStart = timestamp(body.first_start, 'first_start');
  if (firstStart.getTime() < dayStart.getTime() || firstStart.getTime() >= dayEnd.getTime()) {
    throw validation('first_start must lie within the day');
  }

  return {
    ...common,
    projectId,
    amountRule: amountRule as 'sum' | 'coverage' | 'custom',
    durationMs: BigInt(body.duration_ms),
    description,
    firstStart,
  };
}

function queryString(query: Record<string, unknown>, name: string): string {
  const value = query[name];
  if (typeof value !== 'string' || value.length === 0) throw validation(`${name} is required`);
  return value;
}

/** `from`, `to` (inclusive days, at most 62) and `tz` of the entries endpoint. */
export function parseEntriesQuery(query: Record<string, unknown>): {
  from: string;
  to: string;
  tz: string;
  start: Date;
  end: Date;
} {
  const from = queryString(query, 'from');
  const to = queryString(query, 'to');
  const tz = queryString(query, 'tz');
  if (!isValidDay(from)) throw validation('from must be a date as YYYY-MM-DD');
  if (!isValidDay(to)) throw validation('to must be a date as YYYY-MM-DD');
  if (!isValidTimeZone(tz)) throw validation('tz must be an IANA time zone name');
  if (from > to) throw validation('from must not be after to');
  if (addDays(from, MAX_ENTRIES_DAYS - 1) < to) throw validation(`The range must span at most ${MAX_ENTRIES_DAYS} days`);
  return { from, to, tz, start: dayRange(from, tz).start, end: dayRange(to, tz).end };
}
