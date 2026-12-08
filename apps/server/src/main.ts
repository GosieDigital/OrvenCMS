import { createLogger } from '@orven/logger';
import { createOrvenApplication } from './application.js';
import { loadConfig } from './config.js';

const bootstrapLogger = createLogger({ bindings: { service: 'orvencms' } });

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const application = createOrvenApplication(config);
  await application.runtime.start();

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    application.logger.info('Shutting down', { signal });
    application.runtime.stop().then(
      () => process.exit(0),
      (error: unknown) => {
        application.logger.fatal('Shutdown failed', { err: error });
        process.exit(1);
      },
    );
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  bootstrapLogger.fatal('OrvenCMS failed to start', { err: error });
  process.exitCode = 1;
});
