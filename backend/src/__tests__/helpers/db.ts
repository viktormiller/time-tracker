import { PrismaClient } from '@prisma/client';
import { FastifyInstance } from 'fastify';

// The only database the database tests may touch (docker-compose.test.yml).
const TEST_DATABASE = /^postgresql:\/\/vtt_test:[^@]*@127\.0\.0\.1:55432\/vtt_test(\?.*)?$/;

function testDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url || !TEST_DATABASE.test(url)) {
    throw new Error(
      'Database tests need DATABASE_URL of the test database (127.0.0.1:55432/vtt_test). Run them with npm run test:db.'
    );
  }
  return url;
}

/** A client connected to the test database. */
export function testPrisma(): PrismaClient {
  return new PrismaClient({ datasources: { db: { url: testDatabaseUrl() } } });
}

/**
 * Refuses unless `prisma` is connected to the test database. It asks the
 * connection itself, not the environment: through the Docker port mapping the
 * server reports its own port inside the container (5432), not 55432.
 */
async function assertTestConnection(prisma: PrismaClient): Promise<void> {
  const [server] = await prisma.$queryRaw<Array<{ database: string; user: string; port: number | null }>>`
    SELECT current_database() AS database, current_user AS "user", inet_server_port() AS port`;
  if (server?.database !== 'vtt_test' || server.user !== 'vtt_test' || server.port !== 5432) {
    throw new Error(
      `resetDatabase: the connection is not the test database (database ${server?.database}, ` +
        `user ${server?.user}, port ${server?.port}). Run the tests with npm run test:db.`
    );
  }
}

/** Empties every table except _prisma_migrations, only on a connection to the test database. */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  testDatabaseUrl();
  await assertTestConnection(prisma);
  const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"public"."${r.tablename.replace(/"/g, '""')}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

/** An access JWT signed with the app's secret, as the login route issues it. */
export async function loginToken(app: FastifyInstance): Promise<string> {
  await app.ready();
  return app.jwt.sign({ userId: 1, role: 'admin' }, { expiresIn: '15m' });
}
