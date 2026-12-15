import { closeDatabase, initializeDatabase } from './database/init.js';
import { closePool, initPool, isCloudDatabaseUrl, runWithDatabaseRetry } from './database/postgres.js';
import { HOST, PORT, validateStartupEnvironment } from './config/env.js';
import { createApp } from './app.js';
import { onInstanceLockLost } from './database/instanceLock.js';
import { flushSignIns } from './services/accountActivity.js';

const app = createApp();

async function startServer() {
  try {
    validateStartupEnvironment();

    onInstanceLockLost(() => {
      console.error('Database application lock lost; stopping to protect persisted state');
      process.exit(1);
    });
    initPool();

    await runWithDatabaseRetry(() => initializeDatabase(), { attempts: isCloudDatabaseUrl() ? 4 : 1, delayMs: 2000 });
    console.log('Database initialized successfully');

    // The courses move up by hand ("Yeni tədris ili" in İdarəetmə), after a preview: the site reminds
    // leadership when the day comes.

    const server = app.listen(Number(PORT), HOST, () => {
      console.log(`Server is running on http://${HOST}:${PORT}`);
      console.log(`Health check: http://localhost:${PORT}/api/health`);
    });
    // Apache keeps its connections to the backend open between requests: the backend keeps them
    // longer than that, or a save sent on a connection the backend has just closed fails (502).
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;

    const gracefulShutdown = async (signal: NodeJS.Signals) => {
      console.log(`${signal} received, shutting down gracefully...`);
      server.close(async () => {
        await flushSignIns().catch(() => undefined);
        await closeDatabase();
        await closePool();
        process.exit(0);
      });
    };

    process.on('SIGINT', gracefulShutdown);
    process.on('SIGTERM', gracefulShutdown);
  } catch (error) {
    console.error('Failed to initialize database:', error);
    await closeDatabase();
    await closePool();
    process.exit(1);
  }
}

startServer();
