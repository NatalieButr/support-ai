import { EventEmitter } from 'node:events';
import { afterAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger, type LoggerService } from '@nestjs/common';
import type { Request, Response } from 'express';
import { HttpLoggingMiddleware } from './http-logging.middleware';

type Entry = { level: string; message: unknown; params: Record<string, unknown> };
const entries: Entry[] = [];
const capture =
  (level: string) =>
  (message: unknown, ...args: unknown[]) =>
    entries.push({ level, message, params: args[0] as Record<string, unknown> });
const captureLogger: LoggerService = {
  log: capture('log'),
  warn: capture('warn'),
  error: capture('error'),
  debug: capture('debug'),
  verbose: capture('verbose'),
  fatal: capture('fatal'),
};

/** Sends a fake request through the middleware and "answers" it with the given status. */
function request(method: string, originalUrl: string, statusCode: number) {
  const res = Object.assign(new EventEmitter(), { statusCode });
  const next = jest.fn();
  new HttpLoggingMiddleware().use(
    { method, originalUrl } as Request,
    res as unknown as Response,
    next,
  );
  expect(next).toHaveBeenCalledTimes(1);
  res.emit('finish');
  return entries.at(-1);
}

describe('HttpLoggingMiddleware', () => {
  beforeEach(() => {
    entries.length = 0;
    Logger.overrideLogger(captureLogger);
  });

  afterAll(() => Logger.overrideLogger(false));

  it('logs a successful request with status and elapsed time', () => {
    const entry = request('POST', '/tickets', 201);

    expect(entry).toMatchObject({
      level: 'log',
      message: 'POST /tickets 201',
      params: { method: 'POST', path: '/tickets', statusCode: 201 },
    });
    expect(typeof entry?.params.elapsedMs).toBe('number');
  });

  it('drops the query string (it may carry user data)', () => {
    const entry = request('GET', '/tickets?threadId=secret-thread&limit=10', 200);

    expect(entry?.message).toBe('GET /tickets 200');
    expect(JSON.stringify(entries)).not.toContain('secret-thread');
  });

  it.each([
    [404, 'warn'],
    [400, 'warn'],
    [500, 'error'],
    [503, 'error'],
  ])('logs status %d as %s', (status, level) => {
    expect(request('GET', '/tickets/999', status)?.level).toBe(level);
  });

  it('keeps health probes at debug level', () => {
    expect(request('GET', '/health', 200)?.level).toBe('debug');
    expect(request('GET', '/health/ready', 200)?.level).toBe('debug');
  });

  it('still reports failing health probes', () => {
    expect(request('GET', '/health/ready', 503)?.level).toBe('error');
  });

  it('logs nothing until the response is finished', () => {
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    new HttpLoggingMiddleware().use(
      { method: 'GET', originalUrl: '/tickets' } as Request,
      res as unknown as Response,
      () => {},
    );

    expect(entries).toHaveLength(0);
  });
});
