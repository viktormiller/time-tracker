import { Prisma, PrismaClient, type DesktopSession, type TimeEntry } from '@prisma/client';
import { dayOf, dayRange } from '../utils/booking-day';
import { parseIsoTimestamp } from '../schemas/desktop.schema';
import { matchValueFor } from './import-mapping.service';

type Measurement = Pick<DesktopSession, 'id' | 'payload' | 'actorKind' | 'totalMs' | 'startedAt'>;
type Range = { start: number; end: number; reviewed?: true };
type Share = { day: string; ms: number; intervals: Range[] };
const object = (x: Prisma.JsonValue | undefined) =>
  x && typeof x === 'object' && !Array.isArray(x) ? x : {};
const text = (x: Prisma.JsonValue | undefined) => typeof x === 'string' ? x.trim() : '';
const list = (x: Prisma.JsonValue | undefined) => Array.isArray(x) ? x : [];

/**
 * Mirror Desktop's measured intervals (start + monotonic duration). Time not
 * tied to an interval never fills a pause. The session's total is authoritative.
 */
export function measurementDays(row: Measurement, timezone: string) {
  const payload = object(row.payload);
  const project = object(payload.project);
  const start = parseIsoTimestamp(payload.shown_start) ?? row.startedAt.getTime();
  const total = Number(row.totalMs);
  const shares = new Map<string, Share>();
  const share = (at: number) => {
    const day = dayOf(new Date(at), timezone);
    if (!shares.has(day)) shares.set(day, { day, ms: 0, intervals: [] });
    return shares.get(day)!;
  };
  let remaining = total;
  // Some clients retain the original intervals when an edited span replaces
  // them. Use only the displayed span for day boundaries and coverage.
  const span = object(payload.span);
  const intervals = payload.span ? [{ start: span.start, ms: total }] : list(payload.intervals);
  for (const part of intervals) {
    const interval = object(part);
    let cursor = parseIsoTimestamp(interval.start);
    const ms = interval.ms;
    if (cursor === null || typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms <= 0) continue;
    const end = cursor + ms;
    // Reject pathological ranges instead of iterating untrusted dates for years.
    if (ms > 366 * 86_400_000 || !Number.isFinite(new Date(end).getTime())) {
      throw new Error('Invalid desktop interval');
    }
    while (cursor < end) {
      const day = share(cursor);
      const until = Math.min(end, dayRange(day.day, timezone).end.getTime());
      if (until <= cursor) throw new Error('Invalid day boundary');
      day.intervals.push({ start: cursor, end: until });
      day.ms += until - cursor;
      cursor = until;
    }
    remaining -= ms;
  }
  // A manual span replaces all previous adjustments.
  if (!payload.span) {
    for (const part of list(payload.adjustments)) {
      const adjustment = object(part);
      const at = parseIsoTimestamp(adjustment.from);
      const ms = adjustment.ms;
      if (at !== null && typeof ms === 'number' && Number.isSafeInteger(ms) && ms > 0) {
        const day = share(at);
        day.ms += ms;
        // Desktop anchors a fully kept review range on its start day.
        // A partial amount has no known position within that range.
        const to = parseIsoTimestamp(adjustment.to);
        if (to !== null && to - at === ms) day.intervals.push({ start: at, end: to, reviewed: true });
        remaining -= ms;
      }
    }
  }
  if (remaining || !shares.size) share(start).ms += remaining;
  // Negative corrections reaching into a different day cannot safely be
  // attributed by the web UI. Do not silently rebalance amounts across days.
  if ([...shares.values()].some(s => s.ms < 0)) throw new Error('Ambiguous desktop correction');
  return [...shares.values()].map(s => ({
    ...s,
    intervals: s.intervals.sort((a, b) => a.start - b.start),
    id: row.id,
    actor: row.actorKind,
    project: text(project.name) || text(project.key) || 'Ohne Projekt',
    projectKey: text(project.key),
    client: text(project.client_name),
    ticket: text(payload.ticket_ref),
    title: text(payload.title),
  }));
}

/** Owner-only projection. Never expose the payload, notes or device information. */
export async function listMeasurements(prisma: Pick<PrismaClient, 'desktopSession'>, timezone: string) {
  const rows = await prisma.desktopSession.findMany({
    where: { state: 'stopped', deletedAt: null },
    select: { id: true, actorKind: true, startedAt: true, totalMs: true, payload: true },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
  });
  return rows.flatMap(row => measurementDays(row, timezone));
}

/** Use the same snapshot for the validator, receipt time and visible rows.
 * A hide has a change number too. Stale uploads kept only in history do not.
 * Unchanged polls need only the indexed version lookup. */
export function readMeasurementFeed(prisma: PrismaClient, timezone: string, validator?: string) {
  return prisma.$transaction(async tx => {
    const latest = await tx.desktopSessionVersion.findFirst({
      where: { change: { not: null } },
      orderBy: { change: 'desc' },
      select: { change: true, receivedAt: true },
    });
    const etag = `W/"vtt-1-${encodeURIComponent(timezone)}-${latest?.change ?? 0}"`;
    const rows = validator === etag ? null : await listMeasurements(tx, timezone);
    return { etag, lastSync: latest?.receivedAt.toISOString(), rows };
  }, { isolationLevel: 'RepeatableRead' });
}

const projectSelect = { key: true, name: true, client: { select: { name: true } } } as const;

/** Resolve the catalog for display only. Keep the original project text for
 * imports, Jira links, editing and exports, even when a rule changes. */
export async function dashboardEntries(prisma: PrismaClient, entries: TimeEntry[]) {
  const ids = entries.filter(e => e.source === 'DESKTOP').map(e => e.id);
  const [rules, rows] = await Promise.all([
    prisma.importMapping.findMany({
      select: { source: true, matchValue: true, project: { select: projectSelect }, client: { select: { name: true } } },
    }),
    ids.length ? prisma.desktopBooking.findMany({
      where: { timeEntryId: { in: ids }, kind: 'booking' },
      select: {
        timeEntryId: true, durationMs: true, amountRule: true, snapshot: true,
        project: { select: projectSelect },
        claims: { select: { sessionId: true, ms: true, pieces: { select: { start: true, end: true } } } },
      },
    }) : [],
  ]);
  const mapping = new Map(rules.map(r => [r.source + '\0' + r.matchValue, r]));
  const bookings = new Map(rows.map(r => [r.timeEntryId, r]));
  return entries.map(entry => {
    const b = bookings.get(entry.id);
    const match = matchValueFor(entry.source, entry.project);
    const rule = match ? mapping.get(entry.source + '\0' + match) : undefined;
    const project = b?.project ?? rule?.project;
    const display = project ? {
      ...entry, client: project.client.name, catalogProject: project.name, projectKey: project.key,
    } : rule?.client ? { ...entry, client: rule.client.name, catalogProject: null } : entry;
    if (!b) return display;
    // Return only the links and ranges attached to these exact ledger rows.
    // Their measured duration can differ from the amount approved for billing.
    const linked = {
      ...display,
      desktopClaims: b.claims.map(c => ({
        sessionId: c.sessionId, ms: Number(c.ms),
        pieces: c.pieces.map(p => ({ start: p.start.getTime(), end: p.end.getTime() })),
      })),
    };
    // Only the approved snapshot can attribute a booked amount to agents.
    const { person_ms: person, agent_ms: agent } = object(object(b.snapshot).figures);
    if (typeof agent !== 'number' || typeof person !== 'number' ||
        !Number.isSafeInteger(agent) || agent <= 0 || !Number.isSafeInteger(person) || person < 0 ||
        Number(b.durationMs) !== Math.round(entry.duration * 3_600_000)) return linked;
    if (!person) return { ...linked, desktopAgentMs: Number(b.durationMs) };
    if (b.amountRule === 'sum' && agent + person === Number(b.durationMs)) {
      return { ...linked, desktopAgentMs: agent };
    }
    return { ...linked, desktopMixed: true };
  });
}
