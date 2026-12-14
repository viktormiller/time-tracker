import { PrismaClient } from '@prisma/client';

/**
 * Shared singleton PrismaClient instance.
 * Avoids spawning multiple PostgreSQL connection pools across route modules.
 */
export const prisma = new PrismaClient();
