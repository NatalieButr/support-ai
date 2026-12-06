// Prints every kind of log line in the chosen format, to eyeball dev vs prod output.
// Run: npm run logging:demo                 (dev: colored text, debug shown)
//      APP_ENV=prod npm run logging:demo    (prod: one JSON object per line, no debug)
// Automated checks of the same behaviour live in src/logging/app-logger.spec.ts.
import { Logger } from '@nestjs/common';
import { createAppLogger } from '../src/logging/app-logger';

const appEnv = process.env.APP_ENV === 'prod' ? 'prod' : 'dev';
Logger.overrideLogger(createAppLogger(appEnv));

const logger = new Logger('LoggingDemo');

logger.debug('Debug: details for development only');
logger.verbose('Verbose: hidden in both modes');
logger.log(`Log: normal event (APP_ENV=${appEnv})`);
logger.warn('Warn: something looks off');
logger.error('Error: something failed');

// Course: logger.exception(...) inside except
try {
  JSON.parse('{ not json');
} catch (err) {
  logger.error(`Caught exception: ${(err as Error).message}`, (err as Error).stack);
}

// Course: logger.info(..., extra={...})
logger.log('Ticket processed', { threadId: 'test_001', category: 'technical', elapsedMs: 123.45 });

// Secrets are masked by the redact option
logger.log('LLM configured', { model: 'llama3.1', apiKey: 'lsv2_should_not_appear' });
