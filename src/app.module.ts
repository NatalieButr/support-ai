import { Module, RequestMethod, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.schema';
import { RateLimitModule } from './security/rate-limit.module';
import { DbModule } from './db/db.module';
import { HealthModule } from './health/health.module';
import { TicketsModule } from './tickets/tickets.module';
import { AgentModule } from './agent/agent.module';
import { HttpLoggingMiddleware } from './logging/http-logging.middleware';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    RateLimitModule,
    DbModule,
    HealthModule,
    TicketsModule,
    AgentModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Every route, including ones that do not exist (logged as 404)
    consumer.apply(HttpLoggingMiddleware).forRoutes({ path: '*path', method: RequestMethod.ALL });
  }
}
