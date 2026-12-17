import { PrismaClient } from '@prisma/client';
import { CatalogError } from './catalog.service';

export const IMPORT_SOURCES = ['TEMPO', 'TOGGL', 'CLOCKIFY'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

const TEMPO_KEY = /^([A-Z][A-Z0-9_]*)-\d+(\s|$)/;

/**
 * The value a mapping rule matches for an imported entry: the Jira project key
 * for Tempo, the whole trimmed project text for Toggl and Clockify. Null when
 * the entry cannot be mapped (no key, empty text, "No Project", other sources).
 */
export function matchValueFor(source: string, projectText: string | null): string | null {
  const text = (projectText ?? '').trim();
  if (text === '') return null;
  if (source === 'TEMPO') return TEMPO_KEY.exec(text)?.[1] ?? null;
  if (source === 'TOGGL' || source === 'CLOCKIFY') return text === 'No Project' ? null : text;
  return null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface UnmappedItem {
  source: ImportSource;
  match_value: string;
  entries: number;
  hours: number;
}

export interface MappingRule {
  id: string;
  source: ImportSource;
  match_value: string;
  project_id: string | null;
  client_id?: string;
}

export interface ProjectHours {
  project_id: string;
  hours: number;
  by_source: Partial<Record<ImportSource, number>>;
}

function present(row: { id: string; source: string; matchValue: string; projectId: string | null; clientId: string | null }): MappingRule {
  return {
    id: row.id, source: row.source as ImportSource, match_value: row.matchValue, project_id: row.projectId,
    ...(row.clientId ? { client_id: row.clientId } : {}),
  };
}

/** Totals per provider and project text, one grouped query (text is mapped to its match value in memory). */
async function totals(prisma: PrismaClient, range?: { from: Date; to: Date }) {
  const groups = await prisma.timeEntry.groupBy({
    by: ['source', 'project'],
    where: {
      source: { in: [...IMPORT_SOURCES] },
      ...(range ? { date: { gte: range.from, lte: range.to } } : {}),
    },
    _sum: { duration: true },
    _count: { _all: true },
  });
  const merged = new Map<string, { source: ImportSource; matchValue: string; entries: number; hours: number }>();
  for (const g of groups) {
    const matchValue = matchValueFor(g.source, g.project);
    if (matchValue === null) continue;
    const key = `${g.source}\u0000${matchValue}`;
    const item = merged.get(key) ?? { source: g.source as ImportSource, matchValue, entries: 0, hours: 0 };
    item.entries += g._count._all;
    item.hours += g._sum.duration ?? 0;
    merged.set(key, item);
  }
  return [...merged.values()];
}

/** Every source and match value found in TimeEntry that has no rule, biggest first. */
export async function listUnmapped(prisma: PrismaClient): Promise<UnmappedItem[]> {
  const [items, rules] = await Promise.all([totals(prisma), prisma.importMapping.findMany()]);
  const ruled = new Set(rules.map((r) => `${r.source}\u0000${r.matchValue}`));
  return items
    .filter((i) => !ruled.has(`${i.source}\u0000${i.matchValue}`))
    .map((i) => ({ source: i.source, match_value: i.matchValue, entries: i.entries, hours: round2(i.hours) }))
    .sort((a, b) => b.hours - a.hours || a.source.localeCompare(b.source) || a.match_value.localeCompare(b.match_value));
}

export async function listRules(prisma: PrismaClient): Promise<MappingRule[]> {
  const rows = await prisma.importMapping.findMany({ orderBy: [{ source: 'asc' }, { matchValue: 'asc' }] });
  return rows.map(present);
}

/** A change of target replaces both columns together, retaining the rule ID. */
export async function putRule(
  prisma: PrismaClient,
  input: { source: ImportSource; matchValue: string; projectId: string | null; clientId: string | null }
): Promise<MappingRule> {
  const { projectId, clientId } = input;
  if (Boolean(projectId) === Boolean(clientId)) throw new CatalogError(400, 'validation', 'Expected one mapping target');
  if (projectId && !await prisma.project.findUnique({ where: { id: projectId } })) {
    throw new CatalogError(404, 'not_found', 'Project not found');
  }
  if (clientId && !await prisma.client.findUnique({ where: { id: clientId } })) {
    throw new CatalogError(404, 'not_found', 'Client not found');
  }
  const target = { projectId, clientId };
  const where = { source_matchValue: { source: input.source, matchValue: input.matchValue } };
  try {
    return present(
      await prisma.importMapping.upsert({
        where,
        create: input,
        update: target,
      })
    );
  } catch (e) {
    // Concurrent first writes of the same rule: the loser retries as an update.
    if ((e as { code?: string }).code === 'P2002') {
      return present(await prisma.importMapping.update({ where, data: target }));
    }
    throw e;
  }
}

export async function deleteRule(prisma: PrismaClient, id: string): Promise<void> {
  const result = await prisma.importMapping.deleteMany({ where: { id } });
  if (result.count === 0) throw new CatalogError(404, 'not_found', 'Rule not found');
}

/** Hours per catalog project for entries in [from, to] that a rule maps. */
export async function hoursByProject(
  prisma: PrismaClient,
  range: { from: Date; to: Date }
): Promise<ProjectHours[]> {
  const [items, rules] = await Promise.all([totals(prisma, range), prisma.importMapping.findMany()]);
  const projectOf = new Map(rules.map((r) => [`${r.source}\u0000${r.matchValue}`, r.projectId]));
  const byProject = new Map<string, { hours: number; by: Partial<Record<ImportSource, number>> }>();
  for (const i of items) {
    const projectId = projectOf.get(`${i.source}\u0000${i.matchValue}`);
    if (!projectId) continue;
    const row = byProject.get(projectId) ?? { hours: 0, by: {} };
    row.hours += i.hours;
    row.by[i.source] = (row.by[i.source] ?? 0) + i.hours;
    byProject.set(projectId, row);
  }
  return [...byProject.entries()]
    .map(([project_id, row]) => ({
      project_id,
      hours: round2(row.hours),
      by_source: Object.fromEntries(Object.entries(row.by).map(([k, v]) => [k, round2(v)])) as ProjectHours['by_source'],
    }))
    .sort((a, b) => b.hours - a.hours);
}
