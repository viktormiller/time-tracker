import { FastifyPluginAsync } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { checkToken, ProviderRequestError } from '../providers/provider-http';
import { credentialProviders, saveCredential } from '../services/provider-credentials';

export const providerCredentialRoutes: FastifyPluginAsync<{ prisma: PrismaClient }> = async (app, { prisma }) => {
  // Parser errors can include fragments of the request body.
  app.setErrorHandler((error, _request, reply) => {
    reply.code(error.statusCode || 500).send({ error: 'Token konnte nicht verarbeitet werden.' });
  });

  app.put<{ Params: { provider: string }; Body: { token?: unknown } }>('/providers/:provider/token', {
    bodyLimit: 16384,
  }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if ((request.user as { role?: string })?.role !== 'admin') {
      return reply.code(403).send({ error: 'Administrator-Anmeldung erforderlich.' });
    }

    const provider = credentialProviders.find(name => name === request.params.provider.toUpperCase());
    if (!provider) return reply.code(404).send({ error: 'Unbekannter Anbieter.' });
    const token = request.body?.token;
    if (typeof token !== 'string' || token.length === 0 || token.length > 8192 || /[^!-~]/.test(token)) {
      return reply.code(400).send({ error: 'Bitte einen gültigen API-Token eingeben.' });
    }

    try {
      await checkToken(provider, token);
    } catch (err) {
      if (err instanceof ProviderRequestError) {
        const denied = err.status === 401 || err.status === 403;
        if (denied && provider === 'TEMPO') {
          return reply.code(422).send({
            error: 'Tempo hat den Zugriff abgelehnt. Prüfe, ob der Token gültig ist und mindestens „Worklogs → View“ erlaubt.'
          });
        }
        return reply.code(denied ? 422 : 502).send({
          error: denied ? 'Anbieter hat den Token abgelehnt. Bitte Token und Berechtigungen prüfen.'
            : 'Anbieterprüfung fehlgeschlagen. Bitte später erneut versuchen.'
        });
      }
      return reply.code(503).send({ error: 'Für Jira müssen HTTPS-Basis-URL und Konto-E-Mail konfiguriert sein.' });
    }

    try {
      await saveCredential(prisma, provider, token);
    } catch {
      request.log.error({ provider }, 'Could not store encrypted provider token');
      return reply.code(503).send({ error: 'Speichern fehlgeschlagen. Bitte Datenbank und Verschlüsselungsschlüssel prüfen.' });
    }
    return reply.code(204).send();
  });
};
