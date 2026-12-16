import { z } from 'zod';
import { DesktopError } from '../services/desktop-sync.service';

/** Largest value of a PostgreSQL integer column (session versions). */
export const MAX_INT4 = 2_147_483_647;

/** Change numbers travel as JSON numbers: `after` stays an exact JavaScript integer. */
const MAX_AFTER = BigInt(Number.MAX_SAFE_INTEGER);

/** Largest page of the changes endpoint; larger limits are clamped. */
export const MAX_CHANGES_LIMIT = 500;
export const DEFAULT_CHANGES_LIMIT = 200;

/** Request bodies of the desktop endpoints are at most 1 MB. */
export const DESKTOP_BODY_LIMIT = 1_048_576;

/** Deepest nesting of objects and arrays in a body (the body itself is level 1). */
export const MAX_BODY_DEPTH = 64;

const ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:[Zz]|([+-])(\d{2}):?(\d{2}))$/;

/**
 * Milliseconds since the epoch of an ISO 8601 timestamp with date, time and
 * time zone (`Z` or an offset), or null when the value is not one. Digits
 * below the millisecond are cut off.
 */
export function parseIsoTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = ISO_TIMESTAMP.exec(value);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const millis = m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0;
  const offsetHours = m[9] ? Number(m[9]) : 0;
  const offsetMinutes = m[10] ? Number(m[10]) : 0;
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return null;
  if (offsetHours > 23 || offsetMinutes > 59) return null;

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millis);
  // A day that does not exist in the month (2026-02-30) rolls over: refuse it.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;

  const offset = (m[8] === '-' ? -1 : 1) * (offsetHours * 60 + offsetMinutes) * 60_000;
  const ms = date.getTime() - offset;
  return Number.isFinite(ms) ? ms : null;
}

const isoTimestamp = z
  .string({ message: 'must be an ISO 8601 timestamp' })
  .refine((v) => parseIsoTimestamp(v) !== null, 'must be an ISO 8601 timestamp with time zone');

/**
 * The fields of the local protocol's session object the server relies on.
 * Every other field is kept as received (the stored payload is the raw object).
 */
export const desktopSessionSchema = z.looseObject({
  id: z.string({ message: 'must be a string' }).min(1, 'must not be empty'),
  title: z.string({ message: 'must be a string' }),
  state: z.enum(['running', 'paused', 'stopped'], { message: 'must be running, paused or stopped' }),
  actor: z.string({ message: 'must be a string' }),
  actor_kind: z.enum(['human', 'agent'], { message: 'must be human or agent' }),
  started_at: isoTimestamp,
  stopped_at: isoTimestamp.nullable().optional(),
  deleted_at: isoTimestamp.nullable().optional(),
  total_ms: z
    .number({ message: 'must be an integer of at least 0' })
    .int('must be an integer of at least 0')
    .min(0, 'must be an integer of at least 0')
    .max(Number.MAX_SAFE_INTEGER, 'is too large'),
  project: z
    .union([z.null(), z.looseObject({ id: z.string().nullable() })], {
      message: 'must be null or an object with id (a string or null)',
    })
    .optional(),
});

export const putVersionBodySchema = z.object(
  { as_of: isoTimestamp, session: desktopSessionSchema },
  { message: 'The body must be an object with as_of and session' }
);

/** A validated PUT of one session version. */
export interface PutVersionInput {
  sessionId: string;
  version: number;
  asOf: Date;
  /** The session object exactly as received. */
  session: Record<string, unknown>;
  state: string;
  actorName: string;
  actorKind: string;
  /** session.project.id when it is a string; whether it is a catalog project is checked later. */
  projectRef: string | null;
  startedAt: Date;
  stoppedAt: Date | null;
  deletedAt: Date | null;
  totalMs: bigint;
}

/** A 400 `validation` error of the desktop endpoints. */
export function validation(message: string): DesktopError {
  return new DesktopError(400, 'validation', message);
}

function issuesMessage(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')} ${issue.message}` : issue.message))
    .join('; ');
}

// U+0000 and unpaired surrogates cannot be stored in PostgreSQL text and jsonb.
const UNSTORABLE = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

export function hasUnstorableString(value: unknown): boolean {
  if (typeof value === 'string') return UNSTORABLE.test(value);
  if (Array.isArray(value)) return value.some(hasUnstorableString);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(([key, inner]) => UNSTORABLE.test(key) || hasUnstorableString(inner));
  }
  return false;
}

/**
 * Whether objects and arrays in `value` nest deeper than `max` levels. Iterative,
 * so a deep body cannot overflow the stack here; the recursive checks run after it.
 */
export function nestsDeeperThan(value: unknown, max: number): boolean {
  const stack: Array<[unknown, number]> = [[value, 1]];
  while (stack.length > 0) {
    const [current, depth] = stack.pop()!;
    if (current === null || typeof current !== 'object') continue;
    if (depth > max) return true;
    for (const inner of Object.values(current as Record<string, unknown>)) {
      if (inner !== null && typeof inner === 'object') stack.push([inner, depth + 1]);
    }
  }
  return false;
}

/** Validates params and body of `PUT /api/desktop/sessions/:id/versions/:version`. */
export function parsePutVersion(params: { id: string; version: string }, body: unknown): PutVersionInput {
  if (!/^[1-9]\d{0,9}$/.test(params.version) || Number(params.version) > MAX_INT4) {
    throw validation(`version must be a positive integer up to ${MAX_INT4}`);
  }
  if (nestsDeeperThan(body, MAX_BODY_DEPTH)) {
    throw validation(`The body must not nest objects and arrays deeper than ${MAX_BODY_DEPTH} levels`);
  }
  const result = putVersionBodySchema.safeParse(body);
  if (!result.success) throw validation(issuesMessage(result.error));
  const { as_of, session } = result.data;
  if (session.id !== params.id) throw validation('The session id of the path must equal session.id');
  if (hasUnstorableString(body)) {
    throw validation('Strings must not contain U+0000 or unpaired surrogates');
  }

  const raw = (body as { session: Record<string, unknown> }).session;
  const projectRef = session.project && typeof session.project.id === 'string' ? session.project.id : null;
  return {
    sessionId: session.id,
    version: Number(params.version),
    asOf: new Date(parseIsoTimestamp(as_of)!),
    session: raw,
    state: session.state,
    actorName: session.actor,
    actorKind: session.actor_kind,
    projectRef,
    startedAt: new Date(parseIsoTimestamp(session.started_at)!),
    stoppedAt: session.stopped_at == null ? null : new Date(parseIsoTimestamp(session.stopped_at)!),
    deletedAt: session.deleted_at == null ? null : new Date(parseIsoTimestamp(session.deleted_at)!),
    totalMs: BigInt(session.total_ms),
  };
}

/** A query value that is a non-negative integer as text, or undefined when absent. */
function nonNegativeInteger(value: unknown, name: string): bigint | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw validation(`${name} must be a non-negative integer`);
  }
  return BigInt(value);
}

/** `since` of the catalog endpoint, or undefined when absent. */
export function parseCatalogSince(query: Record<string, unknown>): bigint | undefined {
  return nonNegativeInteger(query.since, 'since');
}

/** `after` (default 0) and `limit` (default 200, clamped to 500) of the changes endpoint. */
export function parseChangesQuery(query: Record<string, unknown>): { after: bigint; limit: number } {
  const after = nonNegativeInteger(query.after, 'after') ?? 0n;
  if (after > MAX_AFTER) throw validation('after is too large');
  const limit = nonNegativeInteger(query.limit, 'limit');
  if (limit === 0n) throw validation('limit must be a positive integer');
  const clamped = limit === undefined ? DEFAULT_CHANGES_LIMIT : limit > BigInt(MAX_CHANGES_LIMIT) ? MAX_CHANGES_LIMIT : Number(limit);
  return { after, limit: clamped };
}
