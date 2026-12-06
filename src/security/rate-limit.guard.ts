import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { Env } from '../config/env.schema';

export const RATE_LIMIT_WINDOW_MS = 60_000;

const SKIP_RATE_LIMIT = 'skipRateLimit';

/** Exempts a controller or route from the rate limit (health probes). */
export const SkipRateLimit = () => SetMetadata(SKIP_RATE_LIMIT, true);

/** Injectable clock, so tests can move time forward. */
export const RATE_LIMIT_CLOCK = Symbol('RATE_LIMIT_CLOCK');

interface Window {
  startedAt: number;
  count: number;
}

/**
 * Per-IP fixed-window limit: RATE_LIMIT_PER_MINUTE requests a minute. Each ticket request can run
 * several LLM calls, so the API is cheap to overload. Counters live in memory, which fits a single
 * instance (like the per-thread lock); several instances would need a shared store such as Redis.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly limit: number;
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly reflector: Reflector,
    config: ConfigService<Env, true>,
    @Inject(RATE_LIMIT_CLOCK) private readonly now: () => number,
  ) {
    this.limit = config.get('RATE_LIMIT_PER_MINUTE', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_RATE_LIMIT, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip || context.getType() !== 'http') return true;

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const now = this.now();
    const key = req.ip ?? 'unknown';

    let window = this.windows.get(key);
    if (!window || now - window.startedAt >= RATE_LIMIT_WINDOW_MS) {
      this.evictExpired(now);
      window = { startedAt: now, count: 0 };
      this.windows.set(key, window);
    }
    window.count++;

    const resetSeconds = Math.ceil((window.startedAt + RATE_LIMIT_WINDOW_MS - now) / 1000);
    res.setHeader('X-RateLimit-Limit', this.limit);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, this.limit - window.count));

    if (window.count > this.limit) {
      res.setHeader('Retry-After', resetSeconds);
      throw new HttpException('Too many requests, try again later', HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }

  // Keeps the map from growing with every client that ever called the API
  private evictExpired(now: number): void {
    for (const [key, window] of this.windows) {
      if (now - window.startedAt >= RATE_LIMIT_WINDOW_MS) this.windows.delete(key);
    }
  }
}
