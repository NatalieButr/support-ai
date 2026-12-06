import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Logger, ValidationPipe } from '@nestjs/common';

import { AppModule } from './app.module';
import type { Env } from './config/env.schema';
import { createAppLogger } from './logging/app-logger';

async function bootstrap() {
  // Buffer startup logs until the logger is configured: APP_ENV comes from ConfigService
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService<Env, true>);
  const appEnv = config.get('APP_ENV', { infer: true });
  app.useLogger(createAppLogger(appEnv));

  app.enableCors({ origin: config.get('CORS_ORIGINS', { infer: true }) });
  app.enableShutdownHooks();

  const port = config.get('APP_PORT', { infer: true });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip properties without decorators
      forbidNonWhitelisted: true, // reject requests with unknown properties
      transform: true, // convert payloads to DTO instances (and query strings to numbers)
    }),
  );

  await app.listen(port);
  new Logger('Bootstrap').log(`SupportAI is running on http://localhost:${port} (${appEnv})`);
}

void bootstrap();
