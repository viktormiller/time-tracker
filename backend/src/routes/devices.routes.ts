import { FastifyInstance, FastifyReply } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { z, ZodType } from 'zod';
import { CatalogError } from '../services/catalog.service';
import { listDevices, createDevice, issueToken, renameDevice, revokeDevice } from '../services/device.service';

const deviceName = z
  .string({ message: 'name must be a string' })
  .trim()
  .min(1, 'Name is required')
  .max(100, 'Name must have at most 100 characters');

const deviceNameSchema = z.object({ name: deviceName });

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

/** Owner routes (JWT) for the Macs running the desktop timer service. */
export default async function devicesRoutes(fastify: FastifyInstance, opts: { prisma: PrismaClient }) {
  const { prisma } = opts;

  fastify.get('/devices', async () => listDevices(prisma));

  fastify.post('/devices', async (request, reply) => {
    try {
      const { name, measurements_only } = parse(deviceNameSchema.extend({ measurements_only: z.boolean().optional() }), request.body);
      return reply.code(201).send(await createDevice(prisma, name, measurements_only));
    } catch (e) {
      return fail(reply, e);
    }
  });

  fastify.post<{ Params: { id: string } }>('/devices/:id/token', async (request, reply) => {
    try {
      return { token: await issueToken(prisma, request.params.id) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  fastify.patch<{ Params: { id: string } }>('/devices/:id', async (request, reply) => {
    try {
      const { name } = parse(deviceNameSchema, request.body);
      return await renameDevice(prisma, request.params.id, name);
    } catch (e) {
      return fail(reply, e);
    }
  });

  fastify.post<{ Params: { id: string } }>('/devices/:id/revoke', async (request, reply) => {
    try {
      return await revokeDevice(prisma, request.params.id);
    } catch (e) {
      return fail(reply, e);
    }
  });
}
