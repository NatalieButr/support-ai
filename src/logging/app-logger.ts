import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import type { Env } from '../config/env.schema';

const APP_NAME = 'SupportAI';

// dev also shows debug (like Python DEBUG); prod starts at "log" (like INFO)
const DEV_LEVELS: LogLevel[] = ['fatal', 'error', 'warn', 'log', 'debug'];
const PROD_LEVELS: LogLevel[] = ['fatal', 'error', 'warn', 'log'];

// Keys masked in structured params and logged objects (string messages are printed as is)
const REDACTED_KEYS = ['password', 'secret', 'token', 'apiKey', 'authorization', 'cookie'];

/**
 * Builds the application logger (equivalent of the course's setup_logging()).
 * - dev: readable, colored text with debug messages
 * - prod: one JSON object per line for log aggregation (ELK, CloudWatch, Loki)
 *
 * Classes keep using `new Logger(Context)`: Nest routes those calls to this logger.
 */
export function createAppLogger(appEnv: Env['APP_ENV']): ConsoleLogger {
  const isDev = appEnv === 'dev';

  return new ConsoleLogger({
    prefix: APP_NAME, // replaces "[Nest]" in text mode
    logLevels: isDev ? DEV_LEVELS : PROD_LEVELS,
    json: !isDev,
    colors: isDev,
    timestamp: isDev, // "+12ms" since the previous line; JSON entries carry their own time
    redact: REDACTED_KEYS,
  });
}
