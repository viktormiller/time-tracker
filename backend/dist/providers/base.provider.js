"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BaseTimeProvider = void 0;
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const node_crypto_1 = require("node:crypto");
const provider_http_1 = require("./provider-http");
const CACHE_DURATION_MS = 10 * 60 * 1000; // 10 minutes
class BaseTimeProvider {
    constructor(prisma, providerName, cacheFileName, credential) {
        this.prisma = prisma;
        this.providerName = providerName;
        this.credential = credential;
        this.cacheFile = path_1.default.join(__dirname, '../../', cacheFileName);
    }
    async validate() {
        if (!this.credential)
            return false;
        try {
            await (0, provider_http_1.checkToken)(this.providerName, this.credential.token);
            return true;
        }
        catch {
            return false;
        }
    }
    requireToken() {
        if (!this.credential)
            throw new Error(`Bitte den API-Token für ${this.providerName} in den Einstellungen hinterlegen.`);
        return this.credential.token;
    }
    getName() {
        return this.providerName;
    }
    getCachePath() {
        return this.cacheFile;
    }
    /**
     * Shared cache read logic
     */
    async readCache() {
        const exists = await this.fileExists(this.cacheFile);
        if (!exists)
            return null;
        const stats = await promises_1.default.stat(this.cacheFile);
        const age = Date.now() - stats.mtimeMs;
        if (age < CACHE_DURATION_MS) {
            const fileContent = await promises_1.default.readFile(this.cacheFile, 'utf-8');
            const cached = JSON.parse(fileContent);
            return this.credential && cached.revision === this.credential.revision ? cached.entries : null;
        }
        return null;
    }
    /**
     * Shared cache write logic
     */
    async writeCache(data) {
        console.log(`[${this.providerName}] Writing ${data.length} entries to cache: ${this.cacheFile}`);
        const temp = this.cacheFile + '.' + (0, node_crypto_1.randomUUID)();
        try {
            await promises_1.default.writeFile(temp, JSON.stringify({ revision: this.credential?.revision, entries: data }), { mode: 0o600 });
            await promises_1.default.rename(temp, this.cacheFile);
        }
        finally {
            await promises_1.default.rm(temp, { force: true });
        }
    }
    /**
     * Shared upsert logic for time entries
     */
    async upsertEntries(entries) {
        let count = 0;
        console.log(`[${this.providerName} DB] Processing ${entries.length} entries...`);
        for (const entry of entries) {
            await this.prisma.timeEntry.upsert({
                where: {
                    source_externalId: {
                        source: this.providerName,
                        externalId: entry.externalId
                    }
                },
                update: {
                    duration: entry.duration,
                    description: entry.description || null,
                    project: entry.project || null,
                    date: entry.date
                },
                create: {
                    source: this.providerName,
                    externalId: entry.externalId,
                    date: entry.date,
                    duration: entry.duration,
                    project: entry.project || null,
                    description: entry.description || null
                }
            });
            count++;
        }
        console.log(`[${this.providerName} DB] Upserted ${count} entries.`);
        return count;
    }
    /**
     * Calculate date range for sync
     */
    calculateDateRange(customStart, customEnd) {
        if (customStart && customEnd) {
            return { start: customStart, end: customEnd };
        }
        // Default: Last 3 months to tomorrow
        const endDate = new Date();
        endDate.setDate(endDate.getDate() + 1);
        const startDate = new Date();
        startDate.setMonth(startDate.getMonth() - 3);
        return {
            start: startDate.toISOString().split('T')[0],
            end: endDate.toISOString().split('T')[0]
        };
    }
    async fileExists(filePath) {
        try {
            await promises_1.default.access(filePath);
            return true;
        }
        catch {
            return false;
        }
    }
}
exports.BaseTimeProvider = BaseTimeProvider;
