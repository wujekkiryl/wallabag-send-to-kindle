import { ConfigError, loadConfig } from "./config.js";
import { createLogger } from "./logger.js";
import { createMailer } from "./mailer.js";
import { runTick } from "./processor.js";
import { createScheduler } from "./scheduler.js";
import { createServer } from "./server.js";
import { createStatusStore } from "./status.js";
import { createWallabagClient } from "./wallabag.js";

function main(): void {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const logger = createLogger(config.logLevel);

  const wallabag = createWallabagClient({
    baseUrl: config.wallabagUrl,
    clientId: config.wallabagClientId,
    clientSecret: config.wallabagClientSecret,
    username: config.wallabagUsername,
    password: config.wallabagPassword,
    logger,
  });

  const mailer = createMailer({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    user: config.smtpUser,
    password: config.smtpPassword,
    from: config.smtpFrom,
  });

  const status = createStatusStore();

  const server = createServer({
    checkHealth: () => wallabag.isReachable(),
    getStatus: () => status.getStatus(),
    logger,
  });

  server.listen(config.appPort, () => {
    logger.info("server.listening", { port: config.appPort });
  });

  const scheduler = createScheduler({
    intervalMs: config.pollIntervalMinutes * 60_000,
    tick: () =>
      runTick({
        wallabag,
        mailer,
        status,
        logger,
        config,
      }),
    logger,
  });
  scheduler.start();

  const shutdown = () => {
    logger.info("shutdown");
    scheduler.stop();
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main();
