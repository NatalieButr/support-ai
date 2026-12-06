import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ChatOllama } from '@langchain/ollama';
import type { PrismaService } from '../db';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

type Prisma = {
  $queryRaw: jest.Mock<() => Promise<unknown>>;
  ticket: {
    count: jest.Mock<(args: unknown) => Promise<number>>;
    groupBy: jest.Mock<() => Promise<{ status: string; _count: { _all: number } }[]>>;
  };
};

function setup({ dbUp = true, ollamaUp = true } = {}) {
  const prisma: Prisma = {
    $queryRaw: jest.fn(() =>
      dbUp ? Promise.resolve([1]) : Promise.reject(new Error('ECONNREFUSED')),
    ),
    ticket: {
      count: jest.fn(() => Promise.resolve(7)),
      groupBy: jest.fn(() =>
        Promise.resolve([
          { status: 'new', _count: { _all: 5 } },
          { status: 'resolved', _count: { _all: 2 } },
        ]),
      ),
    },
  };
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() =>
      ollamaUp
        ? Promise.resolve(new Response('{}'))
        : Promise.reject(new TypeError('fetch failed')),
    );
  const service = new HealthService(
    prisma as unknown as PrismaService,
    { baseUrl: 'http://ollama:11434' } as ChatOllama,
  );
  return { prisma, service, controller: new HealthController(service) };
}

const isIsoTime = (value: unknown) =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) && value.endsWith('Z');

describe('health endpoints', () => {
  beforeAll(() => Logger.overrideLogger(false));
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('GET /health reports liveness with a UTC timestamp', () => {
    const body = setup().controller.live();
    expect(body.status).toBe('ok');
    expect(isIsoTime(body.timestamp)).toBe(true);
  });

  it('GET /health/ready is ready when the database and Ollama are up', async () => {
    const body = await setup().controller.ready();
    expect(body).toMatchObject({ status: 'ready', checks: { database: 'up', ollama: 'up' } });
    expect(isIsoTime(body.timestamp)).toBe(true);
  });

  it.each([
    [{ dbUp: false }, { database: 'down', ollama: 'up' }],
    [{ ollamaUp: false }, { database: 'up', ollama: 'down' }],
  ])('GET /health/ready answers 503 when a dependency is down: %j', async (opts, checks) => {
    const err = await setup(opts)
      .controller.ready()
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ServiceUnavailableException);
    const body = (err as ServiceUnavailableException).getResponse();
    expect(body).toMatchObject({ status: 'not_ready', checks });
    // Internal error text stays in logs
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
  });

  it('GET /health/metrics returns 24h count and every status, zeros included', async () => {
    const { controller } = setup();

    const body = await controller.metrics();

    expect(body.metrics).toEqual({
      tickets24h: 7,
      byStatus: { new: 5, in_progress: 0, resolved: 2, closed: 0 },
    });
    expect(isIsoTime(body.timestamp)).toBe(true);
  });

  it('counts tickets created in the last 24 hours', async () => {
    const { service, prisma } = setup();
    const now = new Date('2026-12-06T12:00:00Z');

    await service.ticketMetrics(now);

    expect(prisma.ticket.count).toHaveBeenCalledWith({
      where: { createdAt: { gte: new Date('2026-12-05T12:00:00Z') } },
    });
  });

  it('GET /health/metrics answers 503 "degraded" without error details', async () => {
    const { controller, prisma } = setup();
    prisma.ticket.count.mockRejectedValue(new Error('relation "tickets" does not exist'));

    const err = await controller.metrics().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ServiceUnavailableException);
    const body = (err as ServiceUnavailableException).getResponse();
    expect(body).toMatchObject({ status: 'degraded' });
    expect(JSON.stringify(body)).not.toContain('relation');
  });
});
