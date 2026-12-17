import { FastifyInstance, FastifyReply } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { CatalogError } from '../services/catalog.service';
import {
  IMPORT_SOURCES,
  listUnmapped,
  listRules,
  putRule,
  deleteRule,
  hoursByProject,
} from '../services/import-mapping.service';

/** A Jira project key, the only value matchValueFor produces for Tempo. */
const JIRA_KEY = /^[A-Z][A-Z0-9_]*$/;

const putRuleSchema = z
  .object({
    source: z.enum(IMPORT_SOURCES, { message: 'source must be TEMPO, TOGGL or CLOCKIFY' }),
    match_value: z.string().trim().min(1, 'match_value is required'),
    project_id: z.string().trim().min(1).optional(),
    client_id: z.string().trim().min(1).optional(),
  })
  .refine(rule => Boolean(rule.project_id) !== Boolean(rule.client_id), {
    message: 'Choose exactly one of project_id or client_id',
  })
  // Only values matchValueFor can produce: a rule for any other value would never match.
  .refine((rule) => rule.source !== 'TEMPO' || JIRA_KEY.test(rule.match_value), {
    message: 'match_value for TEMPO must be a Jira project key (A-Z, 0-9 and _, starting with a letter)',
    path: ['match_value'],
  })
  .refine((rule) => rule.source === 'TEMPO' || rule.match_value !== 'No Project', {
    message: 'match_value must not be No Project',
    path: ['match_value'],
  });

/** A calendar day YYYY-MM-DD that exists. */
function day(value: unknown, name: string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const d = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().startsWith(value)) return value;
  }
  throw new CatalogError(400, 'validation', `${name} must be a date as YYYY-MM-DD`);
}

function fail(reply: FastifyReply, error: unknown) {
  if (error instanceof CatalogError) {
    return reply.code(error.statusCode).send({ error: error.code, message: error.message });
  }
  throw error;
}

export default async function importMappingRoutes(fastify: FastifyInstance, opts: { prisma: PrismaClient }) {
  const { prisma } = opts;

  fastify.get('/import-mapping/unmapped', async () => listUnmapped(prisma));

  fastify.get('/import-mapping/rules', async () => listRules(prisma));

  fastify.put('/import-mapping/rules', async (request, reply) => {
    try {
      const parsed = putRuleSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new CatalogError(400, 'validation', parsed.error.issues.map((i) => i.message).join('; '));
      }
      const { source, match_value, project_id, client_id } = parsed.data;
      return await putRule(prisma, {
        source, matchValue: match_value, projectId: project_id ?? null, clientId: client_id ?? null,
      });
    } catch (e) {
      return fail(reply, e);
    }
  });

  fastify.delete<{ Params: { id: string } }>('/import-mapping/rules/:id', async (request, reply) => {
    try {
      await deleteRule(prisma, request.params.id);
      return { success: true };
    } catch (e) {
      return fail(reply, e);
    }
  });

  fastify.get<{ Querystring: { from?: string; to?: string } }>('/import-mapping/hours', async (request, reply) => {
    try {
      const from = day(request.query.from, 'from');
      const to = day(request.query.to, 'to');
      return await hoursByProject(prisma, {
        from: new Date(`${from}T00:00:00.000Z`),
        to: new Date(`${to}T23:59:59.999Z`),
      });
    } catch (e) {
      return fail(reply, e);
    }
  });
}
