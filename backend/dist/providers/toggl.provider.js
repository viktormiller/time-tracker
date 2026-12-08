"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TogglProvider = void 0;
const provider_http_1 = require("./provider-http");
const base_provider_1 = require("./base.provider");
class TogglProvider extends base_provider_1.BaseTimeProvider {
    constructor(prisma, credential) {
        super(prisma, 'TOGGL', 'toggl_cache.json', credential);
        this.projectCache = new Map();
    }
    async sync(options = {}) {
        const { forceRefresh = false, customStart, customEnd } = options;
        console.log(`[Toggl Service] Request: Force=${forceRefresh}, Start=${customStart}, End=${customEnd}`);
        // Fetch project names for mapping
        await this.fetchProjectNames();
        let rawEntries = [];
        let usedCache = false;
        // Check if custom date range is provided
        const isCustomSync = !!customStart && !!customEnd && customStart !== '' && customEnd !== '';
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
            console.log('[Toggl] Fetching fresh data from API...');
            const dateRange = this.calculateDateRange(customStart, customEnd);
            console.log(`[Toggl API] Querying Range: ${dateRange.start} to ${dateRange.end}`);
            rawEntries = await this.fetchFromAPI(dateRange.start, dateRange.end);
            // Only cache for standard time range (not custom)
            if (!isCustomSync) {
                await this.writeCache(rawEntries);
            }
            else {
                console.log(`[Toggl] Custom sync - skipping cache write.`);
            }
        }
        // Transform and upsert entries
        const transformedEntries = rawEntries
            .filter(entry => entry.duration >= 0) // Skip running timers
            .map(entry => this.transformEntry(entry));
        const count = await this.upsertEntries(transformedEntries);
        return {
            count,
            cached: usedCache,
            message: usedCache ? 'Geladen aus Cache' : 'Frisch von API geladen'
        };
    }
    async fetchProjectNames() {
        const token = this.requireToken();
        try {
            console.log('[Toggl] Fetching project names...');
            // First, get the user's workspace(s)
            const meResponse = await (0, provider_http_1.providerGet)('https://api.track.toggl.com/api/v9/me', {
                headers: {
                    Authorization: `Basic ${Buffer.from(`${token}:api_token`).toString('base64')}`
                }
            });
            const defaultWorkspaceId = meResponse.data.default_workspace_id;
            console.log('[Toggl] User data received:', {
                defaultWorkspaceId,
                workspacesCount: meResponse.data.workspaces?.length || 0
            });
            if (!defaultWorkspaceId) {
                console.warn('[Toggl] No default workspace ID found');
                return;
            }
            // Use the default workspace ID to fetch projects
            console.log(`[Toggl] Fetching projects for workspace ${defaultWorkspaceId}...`);
            try {
                const projectsResponse = await (0, provider_http_1.providerGet)(`https://api.track.toggl.com/api/v9/workspaces/${defaultWorkspaceId}/projects`, {
                    headers: {
                        Authorization: `Basic ${Buffer.from(`${token}:api_token`).toString('base64')}`
                    }
                });
                const projects = projectsResponse.data || [];
                console.log(`[Toggl] Found ${projects.length} projects in workspace`);
                projects.forEach((project) => {
                    console.log(`[Toggl] Caching project: ${project.id} -> ${project.name}`);
                    this.projectCache.set(project.id, project.name);
                });
            }
            catch {
                console.warn('[Toggl] Projektliste konnte nicht geladen werden.');
            }
            console.log(`[Toggl] Loaded ${this.projectCache.size} project names total`);
        }
        catch {
            console.warn('[Toggl] Workspace konnte nicht geladen werden.');
        }
    }
    async fetchFromAPI(startDate, endDate) {
        const token = this.requireToken();
        const params = {
            start_date: startDate,
            end_date: endDate
        };
        const response = await (0, provider_http_1.providerGet)('https://api.track.toggl.com/api/v9/me/time_entries', {
            params,
            headers: {
                Authorization: `Basic ${Buffer.from(`${token}:api_token`).toString('base64')}`,
                'Content-Type': 'application/json'
            }
        });
        return response.data;
    }
    transformEntry(rawEntry) {
        const durationHours = rawEntry.duration / 3600;
        // Use real project name from cache if available, otherwise fall back to ID
        let projectName = 'No Project';
        if (rawEntry.project_id) {
            projectName = this.projectCache.get(rawEntry.project_id) || `Proj-${rawEntry.project_id}`;
        }
        return {
            externalId: rawEntry.id.toString(),
            date: new Date(rawEntry.start),
            duration: durationHours,
            project: projectName,
            description: rawEntry.description
        };
    }
}
exports.TogglProvider = TogglProvider;
