"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TempoProvider = void 0;
const provider_http_1 = require("./provider-http");
const base_provider_1 = require("./base.provider");
const jira_service_1 = require("../services/jira.service");
class TempoProvider extends base_provider_1.BaseTimeProvider {
    constructor(prisma, credential, jiraCredential) {
        super(prisma, 'TEMPO', 'tempo_cache.json', credential);
        this.issueKeysResolved = 0;
        this.issueKeysFallback = 0;
        this.resolvedIssues = new Map();
        this.jiraResolver = new jira_service_1.JiraIssueResolver(prisma, jiraCredential?.token);
    }
    async sync(options = {}) {
        const { forceRefresh = false, customStart, customEnd } = options;
        let rawEntries = [];
        let usedCache = false;
        // Reset counters
        this.issueKeysResolved = 0;
        this.issueKeysFallback = 0;
        // Check if custom date range is provided
        const isCustomSync = !!customStart && !!customEnd;
        // Try to use cache for non-custom syncs
        if (!forceRefresh && !isCustomSync) {
            const cachedData = await this.readCache();
            if (cachedData) {
                rawEntries = cachedData;
                usedCache = true;
            }
        }
        // Fetch from API if not using cache
        if (!usedCache) {
            console.log('[Tempo] Fetching fresh data from API...');
            const dateRange = this.calculateDateRange(customStart, customEnd);
            rawEntries = await this.fetchFromAPI(dateRange.start, dateRange.end);
            // Only cache for standard time range
            if (!isCustomSync) {
                await this.writeCache(rawEntries);
            }
        }
        // Tempo v4 only returns numeric issue IDs — resolve them to keys,
        // summaries and project names via Jira before transforming
        const idsToResolve = rawEntries
            .filter((entry) => !entry.issue?.key && entry.issue?.id)
            .map((entry) => String(entry.issue.id));
        this.resolvedIssues = await this.jiraResolver.resolveIssueIds(idsToResolve);
        // Transform and upsert entries
        const transformedEntries = rawEntries.map(entry => this.transformEntry(entry));
        const count = await this.upsertEntries(transformedEntries);
        // Heal historic entries still stored as "Issue #<id>" (synced before
        // Jira resolution existed or before it was configured)
        const backfilled = await this.backfillLegacyProjects();
        let message = usedCache ? 'Geladen aus Cache' : 'Frisch von Tempo API geladen';
        if (this.issueKeysFallback > 0 && !this.jiraResolver.isConfigured()) {
            message += ` – ${this.issueKeysFallback} Issue-Keys nicht auflösbar (Jira-Zugang in den Einstellungen prüfen)`;
        }
        else if (backfilled > 0) {
            message += ` – ${backfilled} ältere Einträge mit Issue-Keys aktualisiert`;
        }
        return {
            count,
            cached: usedCache,
            message,
            issueKeysResolved: this.issueKeysResolved,
            issueKeysFallback: this.issueKeysFallback,
            backfilled,
            jiraBaseUrl: process.env.JIRA_BASE_URL || null
        };
    }
    async fetchFromAPI(startDate, endDate) {
        const token = this.requireToken();
        const headers = {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
        };
        // Tempo API v4 — follow metadata.next until all pages are fetched
        const results = [];
        let url = 'https://api.tempo.io/4/worklogs';
        let params = {
            from: startDate,
            to: endDate,
            limit: 1000
        };
        while (url) {
            if (new URL(url).origin !== 'https://api.tempo.io')
                throw new Error('Ungültige Tempo-Paginierung.');
            const response = await (0, provider_http_1.providerGet)(url, { params, headers });
            results.push(...(response.data.results ?? []));
            url = response.data.metadata?.next ?? null;
            params = undefined; // the next-URL already carries all query params
        }
        return results;
    }
    transformEntry(rawEntry) {
        const durationHours = rawEntry.timeSpentSeconds / 3600;
        let issueKey = 'Unknown Issue';
        let projectName = '';
        let issueSummary = '';
        if (rawEntry.issue?.key) {
            // Legacy path: some Tempo responses/caches still carry the key directly
            issueKey = rawEntry.issue.key;
            this.issueKeysResolved++;
            if (rawEntry.issue.project?.name) {
                projectName = rawEntry.issue.project.name;
            }
        }
        else if (rawEntry.issue?.id) {
            const resolved = this.resolvedIssues.get(String(rawEntry.issue.id));
            if (resolved) {
                issueKey = resolved.issueKey;
                projectName = resolved.projectName || '';
                issueSummary = resolved.summary || '';
                this.issueKeysResolved++;
            }
            else {
                issueKey = `Issue #${rawEntry.issue.id}`;
                this.issueKeysFallback++;
            }
        }
        // Format for project column: "ABC-27 - Project Name" or just "ABC-27"
        const projectDisplay = projectName ? `${issueKey} - ${projectName}` : issueKey;
        // Worklog comment first; Tempo's auto-generated "Working on issue …"
        // placeholder carries no information, so prefer the Jira issue summary
        let description = rawEntry.description || rawEntry.comment || '';
        if (issueSummary && (!description || /^Working on issue\b/i.test(description))) {
            description = issueSummary;
        }
        return {
            externalId: rawEntry.tempoWorklogId.toString(),
            date: new Date(rawEntry.startDate),
            duration: durationHours,
            project: projectDisplay,
            description: description
        };
    }
    /**
     * Rewrites TimeEntry rows whose project is still the "Issue #<id>"
     * fallback to the resolved "KEY - Project" display. Covers entries that
     * are older than the current sync window. Cheap after the first run:
     * once healed, no rows match the prefix anymore.
     */
    async backfillLegacyProjects() {
        const legacy = await this.prisma.timeEntry.findMany({
            where: { source: 'TEMPO', project: { startsWith: 'Issue #' } },
            select: { project: true },
            distinct: ['project']
        });
        const ids = legacy
            .map((entry) => entry.project?.match(/^Issue #(\d+)$/)?.[1])
            .filter((id) => !!id);
        if (ids.length === 0)
            return 0;
        const resolved = await this.jiraResolver.resolveIssueIds(ids);
        let updated = 0;
        for (const [id, info] of resolved) {
            const display = info.projectName ? `${info.issueKey} - ${info.projectName}` : info.issueKey;
            const result = await this.prisma.timeEntry.updateMany({
                where: { source: 'TEMPO', project: `Issue #${id}` },
                data: { project: display }
            });
            updated += result.count;
        }
        if (updated > 0) {
            console.log(`[Tempo] Backfilled ${updated} legacy entries with resolved issue keys`);
        }
        return updated;
    }
}
exports.TempoProvider = TempoProvider;
