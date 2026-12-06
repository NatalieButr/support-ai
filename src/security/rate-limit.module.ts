import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RATE_LIMIT_CLOCK, RateLimitGuard } from './rate-limit.guard';

/** Applies RateLimitGuard to every route; routes opt out with @SkipRateLimit(). */
@Module({
  providers: [
    { provide: RATE_LIMIT_CLOCK, useValue: () => Date.now() },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class RateLimitModule {}
