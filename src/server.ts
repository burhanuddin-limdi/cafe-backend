import { createApp } from './app';
import { env } from './config/env';
import { getActiveProviderSummary } from './config/providers';
import { prisma } from './db/prisma';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`[server] cafe-backend listening on http://localhost:${env.PORT}`);
  console.log('[server] Active providers:', JSON.stringify(getActiveProviderSummary()));
});

async function shutdown(signal: string) {
  console.log(`[server] Received ${signal}, shutting down...`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
