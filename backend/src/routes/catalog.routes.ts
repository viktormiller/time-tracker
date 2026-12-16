import { FastifyInstance, FastifyReply } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { ZodType } from 'zod';
import {
  createClientSchema,
  updateClientSchema,
  createProjectSchema,
  updateProjectSchema,
} from '../schemas/catalog.schema';
import {
  CatalogError,
  readCatalog,
  createClient,
  updateClient,
  createProject,
  updateProject,
} from '../services/catalog.service';

type Row = {
  id: string;
  name: string;
  key?: string;
  clientId?: string;
  archivedAt: Date | null;
  bookedIn?: string;
  createdAt: Date;
  updatedAt: Date;
};

function present(row: Row) {
  const { archivedAt, clientId, bookedIn, ...rest } = row;
  return {
    ...rest,
    ...(clientId !== undefined ? { client_id: clientId } : {}),
    ...(bookedIn !== undefined ? { booked_in: bookedIn } : {}),
    archived: archivedAt !== null,
  };
}

function fail(reply: FastifyReply, error: unknown) {
  if (error instanceof CatalogError) {
    return reply.code(error.statusCode).send({ error: error.code, message: error.message });
  }
  throw error;
}

function parse<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    const message = result.error.issues.map((i) => i.message).join('; ');
    throw new CatalogError(400, 'validation', message);
  }
  return result.data;
}

export default async function catalogRoutes(fastify: FastifyInstance, opts: { prisma: PrismaClient }) {
  const { prisma } = opts;

  fastify.get('/catalog', async () => readCatalog(prisma));

  fastify.post('/clients', async (request, reply) => {
    try {
      const input = parse(createClientSchema, request.body);
      return reply.code(201).send(present(await createClient(prisma, input)));
    } catch (e) {
      return fail(reply, e);
    }
  });

  fastify.patch<{ Params: { id: string } }>('/clients/:id', async (request, reply) => {
    try {
      const input = parse(updateClientSchema, request.body);
      return present(await updateClient(prisma, request.params.id, input));
    } catch (e) {
      return fail(reply, e);
    }
  });

  fastify.post('/projects', async (request, reply) => {
    try {
      const input = parse(createProjectSchema, request.body);
      return reply.code(201).send(present(await createProject(prisma, input)));
    } catch (e) {
      return fail(reply, e);
    }
  });

  fastify.patch<{ Params: { id: string } }>('/projects/:id', async (request, reply) => {
    try {
      const input = parse(updateProjectSchema, request.body);
      return present(await updateProject(prisma, request.params.id, input));
    } catch (e) {
      return fail(reply, e);
    }
  });
}
