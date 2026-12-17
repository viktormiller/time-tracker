// A measurement-only upload does not carry a catalog ID. Use the same client
// and project key as Desktop, keeping equally named projects distinguishable.
export interface CatalogFields {
  client?: string;
  project: string;
  projectKey?: string;
  catalogProject?: string | null;
}

export interface CatalogFilter {
  client: string | null;
  project: string | null;
}

export const allCatalog: CatalogFilter = { client: null, project: null };
export const clientName = (row: CatalogFields) => row.client || 'Ohne Kunden';
export const projectName = (row: CatalogFields) =>
  row.catalogProject === null ? 'Ohne Projekt' : row.catalogProject || row.project || 'Ohne Projekt';
export const projectIdentity = (row: CatalogFields) =>
  JSON.stringify([row.client || '', row.projectKey || '', row.projectKey ? '' : projectName(row)]);

export function matchesCatalog(row: CatalogFields, filter: CatalogFilter) {
  return (filter.client === null || (row.client || '') === filter.client)
    && (filter.project === null || projectIdentity(row) === filter.project);
}

export interface FilterOption { value: string; label: string }

export function catalogOptions(rows: readonly CatalogFields[], client: string | null) {
  const clients = new Map<string, string>();
  const projects = new Map<string, string>();
  for (const row of rows) {
    const name = row.client || '';
    clients.set(name, clientName(row));
    if (client !== null && name !== client) continue;
    const label = [projectName(row), row.projectKey, client === null && clientName(row)].filter(Boolean).join(' · ');
    projects.set(projectIdentity(row), label);
  }
  const sorted = (options: Map<string, string>) => Array.from(options, ([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'de', { numeric: true }));
  return { clients: sorted(clients), projects: sorted(projects) };
}
