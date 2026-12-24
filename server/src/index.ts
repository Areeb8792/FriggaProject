import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { connectDatabase, disconnectDatabase } from './db.js';

async function startServer(): Promise<void> {
  const isProductionStart = process.argv.includes('--production');
  if (isProductionStart && !process.env.NODE_ENV?.trim()) {
    process.env.NODE_ENV = 'production';
  }

  const config = loadConfig();

  const initialDbStatus = await connectDatabase(config.mongodbUri);
  console.log(`[repolens] Database status: ${initialDbStatus.state} (${initialDbStatus.message})`);

  const app = createApp({
    config,
    mongodbConfigured: Boolean(config.mongodbUri),
    clientDistDir: config.clientDistDir,
    serveStatic: config.isProduction || isProductionStart,
  });

  const server = app.listen(config.port, config.host, () => {
    console.log(
      `[repolens] Server listening on http://${config.host}:${config.port} (mode=${config.nodeEnv})`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[repolens] Received ${signal}, shutting down...`);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[repolens] Fatal startup error: ${message}`);
  process.exit(1);
});
