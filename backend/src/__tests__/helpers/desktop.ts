import { randomUUID } from 'node:crypto';
import { FastifyInstance } from 'fastify';
import { expect } from 'vitest';

/** A device created through the owner route, with its plain token and bound Mac id. */
export interface TestDevice {
  id: string;
  name: string;
  token: string;
  macId: string;
}

export type Method = 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';

/** The default `as_of` of a session version. */
export const AS_OF = '2026-11-30T10:00:05.000Z';

/** A JWT route call, as the web frontend makes it. */
export function ownerCall(app: FastifyInstance, jwt: string, method: Method, url: string, payload?: object) {
  return app.inject({ method, url, payload, headers: { authorization: `Bearer ${jwt}` } });
}

/** A desktop call with the device token and the device's Mac id. */
export function deviceCall(
  app: FastifyInstance,
  device: TestDevice,
  method: Method,
  url: string,
  payload?: object | string,
  headers: Record<string, string> = {}
) {
  return app.inject({
    method,
    url,
    payload,
    headers: { authorization: `Bearer ${device.token}`, 'x-vtt-mac-id': device.macId, ...headers },
  });
}

/** Creates a device and binds its Mac id with a first desktop request. */
export async function makeDevice(app: FastifyInstance, jwt: string, name: string, macId: string): Promise<TestDevice> {
  const res = await ownerCall(app, jwt, 'POST', '/api/devices', { name });
  expect(res.statusCode).toBe(201);
  const { device, token } = res.json() as { device: { id: string; name: string }; token: string };
  const created = { id: device.id, name: device.name, token, macId };
  // binds the Mac id before any concurrent request
  expect((await deviceCall(app, created, 'GET', '/api/desktop/me')).statusCode).toBe(200);
  return created;
}

/** A session object of the local protocol. */
export function sessionObject(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    id: randomUUID(),
    title: 'Write the report',
    state: 'stopped',
    pause_reason: null,
    revision: 1,
    actor: 'Alex',
    actor_kind: 'human',
    sub_actor: null,
    project: null,
    ticket_ref: null,
    agent_ref: null,
    note: null,
    started_at: '2026-11-30T09:00:00.000Z',
    stopped_at: '2026-11-30T10:00:00.000Z',
    continued_from: null,
    measured_ms: 3_600_000,
    adjustment_ms: 0,
    correction_ms: 0,
    total_ms: 3_600_000,
    open_review_items: [],
    ...overrides,
  };
}

/** Stores one version of `session` for `device`. */
export function putSession(
  app: FastifyInstance,
  device: TestDevice,
  session: Record<string, any>,
  version: number | string,
  asOf: string = AS_OF
) {
  return deviceCall(app, device, 'PUT', `/api/desktop/sessions/${encodeURIComponent(session.id)}/versions/${version}`, {
    as_of: asOf,
    session,
  });
}

/**
 * Creates a catalog project and returns its id. The client is found by name or
 * created; the project is named like its client (so `WORK` of `Northwind` reads
 * `WORK - Northwind`). `bookedIn` sets the client's `booked_in`.
 */
export async function makeProject(
  app: FastifyInstance,
  jwt: string,
  { key, client, bookedIn }: { key: string; client: string; bookedIn?: 'VTT' | 'TEMPO' }
): Promise<string> {
  const catalog = (await ownerCall(app, jwt, 'GET', '/api/catalog')).json() as { clients: Array<{ id: string; name: string }> };
  let clientId = catalog.clients.find((c) => c.name === client)?.id;
  if (!clientId) {
    const res = await ownerCall(app, jwt, 'POST', '/api/clients', { name: client });
    expect(res.statusCode).toBe(201);
    clientId = (res.json() as { id: string }).id;
  }
  if (bookedIn) {
    expect((await ownerCall(app, jwt, 'PATCH', `/api/clients/${clientId}`, { booked_in: bookedIn })).statusCode).toBe(200);
  }
  const res = await ownerCall(app, jwt, 'POST', '/api/projects', { key, name: client, client_id: clientId });
  expect(res.statusCode).toBe(201);
  return (res.json() as { id: string }).id;
}

interface ClaimBody {
  session_id: string;
  session_version: number;
  ms: number;
  pieces: Array<{ start: string; end: string }>;
}

const DEFAULT_CLAIMS: ClaimBody[] = [
  {
    session_id: 'session-1',
    session_version: 1,
    ms: 7_200_000,
    pieces: [{ start: '2026-12-01T01:00:00.000Z', end: '2026-12-01T03:00:00.000Z' }],
  },
];

/** `duration_ms` (sum of the claims' ms) and `first_start` (earliest piece start) of `claims`. */
function derived(claims: ClaimBody[]): { duration_ms: number; first_start: string } {
  const starts = claims.flatMap((c) => c.pieces.map((p) => p.start)).sort((a, b) => Date.parse(a) - Date.parse(b));
  return { duration_ms: claims.reduce((sum, c) => sum + c.ms, 0), first_start: starts[0] };
}

/**
 * A valid booking body for Seoul 2026-12-01. `duration_ms` and `first_start`
 * follow the claims unless overridden.
 */
export function bookingBody(overrides: Record<string, any> = {}): Record<string, any> {
  const claims: ClaimBody[] = overrides.claims ?? DEFAULT_CLAIMS;
  const { duration_ms, first_start } = derived(claims);
  return {
    kind: 'booking',
    approved_at: '2026-12-01T09:12:00.000Z',
    day: '2026-12-01',
    timezone: 'Asia/Seoul',
    project_id: 'project-1',
    amount_rule: 'sum',
    duration_ms,
    first_start,
    description: 'WORK-123 Demo release; Release notes',
    figures: { person_ms: duration_ms, agent_ms: 0, coverage_ms: 0 },
    claims,
    ...overrides,
  };
}

/** A valid skip body for Seoul 2026-12-01; `duration_ms` follows the claims unless overridden. */
export function skipBody(overrides: Record<string, any> = {}): Record<string, any> {
  const claims: ClaimBody[] = overrides.claims ?? DEFAULT_CLAIMS;
  return {
    kind: 'skip',
    approved_at: '2026-12-01T09:12:00.000Z',
    day: '2026-12-01',
    timezone: 'Asia/Seoul',
    project_id: null,
    amount_rule: null,
    duration_ms: derived(claims).duration_ms,
    first_start: null,
    description: '',
    figures: null,
    claims,
    ...overrides,
  };
}
