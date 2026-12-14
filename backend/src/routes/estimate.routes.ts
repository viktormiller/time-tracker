import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { createEstimateSchema, updateEstimateSchema } from '../schemas/estimate.schema';
import { prisma as defaultPrisma } from '../lib/prisma';

export async function estimateRoutes(
  fastify: FastifyInstance,
  options: { prisma?: PrismaClient } = {}
) {
  const prisma = options.prisma ?? defaultPrisma;

  // Get all estimates with actual hours (2 queries total instead of 1 + N)
  fastify.get('/estimates', async (request, reply) => {
    try {
      const estimates = await prisma.projectEstimate.findMany({
        include: {
          projects: true,
        },
        orderBy: {
          createdAt: 'desc',
        },
      });

      // Collect all distinct project names referenced by any estimate
      const allProjectNames = Array.from(
        new Set(estimates.flatMap((e) => e.projects.map((p) => p.projectName)))
      );

      // Single grouped aggregation across all referenced projects
      const hoursByProject = new Map<string, number>();
      if (allProjectNames.length > 0) {
        const grouped = await prisma.timeEntry.groupBy({
          by: ['project'],
          where: {
            project: {
              in: allProjectNames,
            },
          },
          _sum: {
            duration: true,
          },
        });
        for (const row of grouped) {
          if (row.project !== null) {
            hoursByProject.set(row.project, row._sum.duration || 0);
          }
        }
      }

      const estimatesWithActual = estimates.map((estimate) => {
        const actualHours = estimate.projects.reduce(
          (sum, p) => sum + (hoursByProject.get(p.projectName) || 0),
          0
        );
        const percentage = estimate.estimatedHours > 0
          ? (actualHours / estimate.estimatedHours) * 100
          : 0;

        let status: 'green' | 'yellow' | 'red';
        if (percentage < 75) {
          status = 'green';
        } else if (percentage < 100) {
          status = 'yellow';
        } else {
          status = 'red';
        }

        return {
          ...estimate,
          actualHours,
          percentage,
          status,
        };
      });

      return estimatesWithActual;
    } catch (error) {
      fastify.log.error(error);
      reply.status(500).send({ error: 'Failed to fetch estimates' });
    }
  });

  // Create estimate
  fastify.post('/estimates', async (request, reply) => {
    try {
      const data = createEstimateSchema.parse(request.body);

      const estimate = await prisma.projectEstimate.create({
        data: {
          clientName: data.clientName,
          name: data.name,
          estimatedHours: data.estimatedHours,
          notes: data.notes,
          projects: {
            create: data.projects.map((projectName: string) => ({
              projectName,
            })),
          },
        },
        include: {
          projects: true,
        },
      });

      reply.status(201).send(estimate);
    } catch (error) {
      if (error instanceof Error && error.name === 'ZodError') {
        reply.status(400).send({ error: 'Validation error', details: error });
      } else {
        fastify.log.error(error);
        reply.status(500).send({ error: 'Failed to create estimate' });
      }
    }
  });

  // Update estimate
  fastify.put('/estimates/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const data = updateEstimateSchema.parse(request.body);

      // Use transaction to update estimate and replace project links
      const estimate = await prisma.$transaction(async (tx) => {
        // Update basic fields
        await tx.projectEstimate.update({
          where: { id },
          data: {
            clientName: data.clientName,
            name: data.name,
            estimatedHours: data.estimatedHours,
            notes: data.notes,
          },
        });

        // If projects are provided, replace all project links
        if (data.projects) {
          // Delete existing project links
          await tx.estimateProject.deleteMany({
            where: { estimateId: id },
          });

          // Create new project links
          await tx.estimateProject.createMany({
            data: data.projects.map((projectName: string) => ({
              estimateId: id,
              projectName,
            })),
          });
        }

        // Return updated estimate with projects
        return tx.projectEstimate.findUnique({
          where: { id },
          include: {
            projects: true,
          },
        });
      });

      return estimate;
    } catch (error) {
      if (error instanceof Error && error.name === 'ZodError') {
        reply.status(400).send({ error: 'Validation error', details: error });
      } else {
        fastify.log.error(error);
        reply.status(500).send({ error: 'Failed to update estimate' });
      }
    }
  });

  // Delete estimate
  fastify.delete('/estimates/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };

      await prisma.projectEstimate.delete({
        where: { id },
      });

      reply.status(204).send();
    } catch (error) {
      fastify.log.error(error);
      reply.status(500).send({ error: 'Failed to delete estimate' });
    }
  });

  // Get unique project names with context (1 groupBy query instead of 1 + N)
  fastify.get('/projects/unique', async (request, reply) => {
    try {
      const grouped = await prisma.timeEntry.groupBy({
        by: ['project'],
        where: {
          project: {
            not: null,
          },
        },
        _sum: {
          duration: true,
        },
        _count: true,
        orderBy: {
          project: 'asc',
        },
      });

      return grouped
        .filter((row): row is typeof row & { project: string } => row.project !== null)
        .map((row) => ({
          name: row.project,
          totalHours: row._sum.duration || 0,
          entryCount: row._count,
        }));
    } catch (error) {
      fastify.log.error(error);
      reply.status(500).send({ error: 'Failed to fetch projects' });
    }
  });
}
