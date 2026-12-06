import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { ValidationPipe } from '@nestjs/common';

import { AppModule } from './app.module';
import type { Env } from './config/env.schema';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService<Env, true>);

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
  console.log(
    `SupportAI запущен на http://localhost:${port} (${config.get('APP_ENV', { infer: true })})`,
  );
}

void bootstrap();
