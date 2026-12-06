import { Injectable, Logger, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

// Probes hit these every few seconds: keep them out of the default log level
const QUIET_PATHS = ['/health'];

/**
 * Logs every HTTP request once it is answered: method, path, status, time.
 * Runs for all routes (404s, validation 400s and 500s included), so endpoints do not
 * time themselves the way the course does in each handler.
 */
@Injectable()
export class HttpLoggingMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(req: Request, res: Response, next: NextFunction): void {
    const start = performance.now();

    res.on('finish', () => {
      // Path without the query string: queries may carry user data
      const path = req.originalUrl.split('?')[0];
      const { statusCode } = res;
      const params = {
        method: req.method,
        path,
        statusCode,
        elapsedMs: Math.round((performance.now() - start) * 100) / 100,
      };
      const message = `${req.method} ${path} ${statusCode}`;

      if (statusCode >= 500) this.logger.error(message, params);
      else if (statusCode >= 400) this.logger.warn(message, params);
      else if (QUIET_PATHS.some((p) => path === p || path.startsWith(`${p}/`)))
        this.logger.debug(message, params);
      else this.logger.log(message, params);
    });

    next();
  }
}
