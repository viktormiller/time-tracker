"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProviderFactory = void 0;
const provider_credentials_1 = require("../services/provider-credentials");
const toggl_provider_1 = require("./toggl.provider");
const tempo_provider_1 = require("./tempo.provider");
const clockify_provider_1 = require("./clockify.provider");
class ProviderFactory {
    // Each operation uses one credential revision, including its account-specific caches.
    static async getProvider(source, prisma) {
        const credential = await (0, provider_credentials_1.getCredential)(prisma, source);
        switch (source) {
            case 'TOGGL':
                return new toggl_provider_1.TogglProvider(prisma, credential);
            case 'TEMPO':
                return new tempo_provider_1.TempoProvider(prisma, credential, await (0, provider_credentials_1.getCredential)(prisma, 'JIRA'));
            case 'CLOCKIFY':
                return new clockify_provider_1.ClockifyProvider(prisma, credential);
        }
    }
    static getAllProviders(prisma) {
        return Promise.all(['TOGGL', 'TEMPO', 'CLOCKIFY'].map(source => this.getProvider(source, prisma)));
    }
}
exports.ProviderFactory = ProviderFactory;
