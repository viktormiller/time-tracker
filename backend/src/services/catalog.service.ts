import { Prisma, PrismaClient } from '@prisma/client';

/** A PrismaClient or the client of an interactive transaction. */
export type Db = PrismaClient | Prisma.TransactionClient;

/** Where a client's time is booked: in VTT Desktop (VTT) or in Tempo. */
export type BookedIn = 'VTT' | 'TEMPO';

export interface CatalogClient {
  id: string;
  name: string;
  archived: boolean;
  booked_in: BookedIn;
}

export interface CatalogProject {
  id: string;
  key: string;
  name: string;
  client_id: string;
  archived: boolean;
  booked_in: BookedIn;
}

export interface Catalog {
  version: number;
  clients: CatalogClient[];
  projects: CatalogProject[];
}

export class CatalogError extends Error {
  constructor(
    public readonly statusCode: 400 | 404 | 409,
    public readonly code: 'validation' | 'duplicate' | 'not_found',
    message: string
  ) {
    super(message);
  }
}

/**
 * Raises the catalog version by one and returns the new value. Call it inside
 * the transaction of the catalog write: the row lock it takes serializes
 * concurrent writers until commit, so versions follow commit order.
 */
export async function bumpCatalogVersion(tx: Prisma.TransactionClient): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ version: number }>>`
    INSERT INTO "CatalogState" ("id", "version") VALUES (1, 1)
    ON CONFLICT ("id") DO UPDATE SET "version" = "CatalogState"."version" + 1
    RETURNING "version"`;
  return rows[0].version;
}

/** The catalog body of the shared contract (version, clients by name, projects by key). */
export async function readCatalog(prisma: PrismaClient): Promise<Catalog> {
  return readCatalogWith(prisma, false);
}

/**
 * The catalog as the desktop endpoint hands it to the Macs: a project counts as
 * archived when it or its client is archived. Archiving or restoring a client
 * bumps the version, so the Macs refetch.
 */
export async function readDesktopCatalog(prisma: PrismaClient): Promise<Catalog> {
  return readCatalogWith(prisma, true);
}

async function readCatalogWith(prisma: PrismaClient, archiveWithClient: boolean): Promise<Catalog> {
  // One snapshot, so the version matches the lists.
  return prisma.$transaction(
    async (tx) => {
      const state = await tx.catalogState.findUnique({ where: { id: 1 } });
      const clients = await tx.client.findMany({ orderBy: { name: 'asc' } });
      const projects = await tx.project.findMany({ orderBy: { key: 'asc' } });
      const archivedClients = new Set(clients.filter((c) => c.archivedAt !== null).map((c) => c.id));
      const bookedInOf = new Map(clients.map((c) => [c.id, c.bookedIn as BookedIn]));
      return {
        version: state?.version ?? 0,
        clients: clients.map((c) => ({
          id: c.id,
          name: c.name,
          archived: c.archivedAt !== null,
          booked_in: c.bookedIn as BookedIn,
        })),
        projects: projects.map((p) => ({
          id: p.id,
          key: p.key,
          name: p.name,
          client_id: p.clientId,
          archived: p.archivedAt !== null || (archiveWithClient && archivedClients.has(p.clientId)),
          booked_in: bookedInOf.get(p.clientId) ?? 'VTT',
        })),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
  );
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

function archivedPatch(archived: boolean | undefined, current: Date | null): Date | null | undefined {
  if (archived === undefined) return undefined;
  if (archived) return current ?? new Date();
  return null;
}

export async function createClient(prisma: PrismaClient, input: { name: string }) {
  try {
    return await prisma.$transaction(async (tx) => {
      const client = await tx.client.create({ data: { name: input.name } });
      await bumpCatalogVersion(tx);
      return client;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CatalogError(409, 'duplicate', 'A client with this name exists');
    throw e;
  }
}

export async function updateClient(
  prisma: PrismaClient,
  id: string,
  input: { name?: string; archived?: boolean; booked_in?: BookedIn }
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.client.findUnique({ where: { id } });
      if (!current) throw new CatalogError(404, 'not_found', 'Client not found');
      const data: Prisma.ClientUpdateInput = {};
      if (input.name !== undefined && input.name !== current.name) data.name = input.name;
      const archivedAt = archivedPatch(input.archived, current.archivedAt);
      if (archivedAt !== undefined && (archivedAt === null) !== (current.archivedAt === null)) {
        data.archivedAt = archivedAt;
      }
      if (input.booked_in !== undefined && input.booked_in !== current.bookedIn) data.bookedIn = input.booked_in;
      if (Object.keys(data).length === 0) return current;
      const client = await tx.client.update({ where: { id }, data });
      await bumpCatalogVersion(tx);
      return client;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CatalogError(409, 'duplicate', 'A client with this name exists');
    throw e;
  }
}

async function requireClient(tx: Prisma.TransactionClient, clientId: string) {
  const client = await tx.client.findUnique({ where: { id: clientId } });
  if (!client) throw new CatalogError(404, 'not_found', 'Client not found');
}

export async function createProject(
  prisma: PrismaClient,
  input: { key: string; name: string; client_id: string }
) {
  try {
    return await prisma.$transaction(async (tx) => {
      await requireClient(tx, input.client_id);
      const project = await tx.project.create({
        data: { key: input.key, name: input.name, clientId: input.client_id },
      });
      await bumpCatalogVersion(tx);
      return project;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CatalogError(409, 'duplicate', 'A project with this key exists');
    throw e;
  }
}

export async function updateProject(
  prisma: PrismaClient,
  id: string,
  input: { key?: string; name?: string; client_id?: string; archived?: boolean }
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.project.findUnique({ where: { id } });
      if (!current) throw new CatalogError(404, 'not_found', 'Project not found');
      const data: Prisma.ProjectUncheckedUpdateInput = {};
      if (input.key !== undefined && input.key !== current.key) data.key = input.key;
      if (input.name !== undefined && input.name !== current.name) data.name = input.name;
      if (input.client_id !== undefined && input.client_id !== current.clientId) {
        await requireClient(tx, input.client_id);
        data.clientId = input.client_id;
      }
      const archivedAt = archivedPatch(input.archived, current.archivedAt);
      if (archivedAt !== undefined && (archivedAt === null) !== (current.archivedAt === null)) {
        data.archivedAt = archivedAt;
      }
      if (Object.keys(data).length === 0) return current;
      const project = await tx.project.update({ where: { id }, data });
      await bumpCatalogVersion(tx);
      return project;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CatalogError(409, 'duplicate', 'A project with this key exists');
    throw e;
  }
}
