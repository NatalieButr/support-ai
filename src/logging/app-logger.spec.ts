import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createAppLogger } from './app-logger';

describe('createAppLogger', () => {
  let lines: string[];

  beforeEach(() => {
    lines = [];
    // ConsoleLogger writes straight to the process streams
    for (const stream of [process.stdout, process.stderr]) {
      jest.spyOn(stream, 'write').mockImplementation((chunk: string | Uint8Array) => {
        lines.push(String(chunk));
        return true;
      });
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('prod', () => {
    const logger = () => createAppLogger('prod');

    it('writes one JSON object per line', () => {
      logger().log('Ticket saved', 'SaveNode');

      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0])).toMatchObject({
        level: 'log',
        context: 'SaveNode',
        message: 'Ticket saved',
      });
    });

    it('keeps errors and their stack in JSON', () => {
      logger().error('Saving ticket failed', 'Error: boom\n    at x', 'SaveNode');

      const entry = JSON.parse(lines[0]) as Record<string, unknown>;
      expect(entry).toMatchObject({ level: 'error', context: 'SaveNode' });
      expect(JSON.stringify(entry)).toContain('Error: boom');
    });

    it('drops debug messages (INFO level and above)', () => {
      logger().debug('noisy details', 'ClassifyNode');

      expect(lines).toHaveLength(0);
      expect(logger().isLevelEnabled('debug')).toBe(false);
    });

    it('masks secrets passed as structured params', () => {
      logger().log('LLM configured', { model: 'llama3.1', apiKey: 'lsv2_secret' }, 'Bootstrap');

      expect(lines.join('')).not.toContain('lsv2_secret');
      expect(lines.join('')).toContain('llama3.1');
    });

    it('writes warn and error with their levels', () => {
      logger().warn('Unexpected classifier answer', 'ClassifyNode');
      logger().error('Saving ticket failed', undefined, 'SaveNode');

      expect(lines.map((l) => (JSON.parse(l) as { level: string }).level)).toEqual([
        'warn',
        'error',
      ]);
    });

    it('logs a caught exception with its stack (course: logger.exception)', () => {
      const err = new Error('division by zero');
      logger().error(`Caught: ${err.message}`, err.stack, 'Demo');

      const entry = JSON.stringify(JSON.parse(lines[0]));
      expect(entry).toContain('Caught: division by zero');
      expect(entry).toContain('app-logger.spec.ts'); // a stack frame, not only the message
    });

    it('keeps structured fields (course: extra={...}) under params', () => {
      const event = { threadId: 'test_001', category: 'technical', elapsedMs: 123.45 };
      logger().log('Ticket processed', event, 'TicketsService');

      expect(JSON.parse(lines[0])).toMatchObject({
        level: 'log',
        context: 'TicketsService',
        message: 'Ticket processed',
        params: event,
      });
    });

    it('drops verbose messages too', () => {
      logger().verbose('very noisy', 'Demo');

      expect(lines).toHaveLength(0);
    });
  });

  describe('dev', () => {
    const logger = () => createAppLogger('dev');

    it('writes readable text with the app name and context', () => {
      logger().log('Ticket saved', 'SaveNode');

      expect(() => JSON.parse(lines[0])).toThrow();
      expect(lines[0]).toContain('SupportAI');
      expect(lines[0]).toContain('SaveNode');
      expect(lines[0]).toContain('Ticket saved');
    });

    it('shows debug messages', () => {
      logger().debug('noisy details', 'ClassifyNode');

      expect(lines.join('')).toContain('noisy details');
    });

    it('shows warn, error and structured fields', () => {
      logger().warn('Unexpected classifier answer', 'ClassifyNode');
      logger().error('Saving ticket failed', undefined, 'SaveNode');
      logger().log('Ticket processed', { threadId: 'test_001' }, 'TicketsService');

      const output = lines.join('');
      expect(output).toContain('Unexpected classifier answer');
      expect(output).toContain('Saving ticket failed');
      expect(output).toContain('test_001');
    });

    it('drops verbose messages', () => {
      logger().verbose('very noisy', 'Demo');

      expect(lines).toHaveLength(0);
    });
  });
});
