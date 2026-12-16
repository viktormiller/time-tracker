import 'dotenv/config';
import { buildApp } from './app';
import { prisma } from './lib/prisma';
import { importLegacyCredentials } from './services/provider-credentials';

async function start() {
  const app = await buildApp({ prisma });
  app.addHook('onClose', async () => {
    await prisma.$disconnect();
  });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, async () => {
      await app.close();
      process.exit(0);
    });
  }

  const port = Number(process.env.PORT) || 3000;
  try {
    await importLegacyCredentials(prisma);
    await app.listen({ port, host: process.env.NODE_ENV === 'test' ? '127.0.0.1' : '0.0.0.0' });
    console.log(`Server running at http://localhost:${port}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
