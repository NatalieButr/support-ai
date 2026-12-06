import { afterAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { InternalServerErrorException, Logger, type LoggerService } from '@nestjs/common';
import type { AgentService } from '../agent/agent.service';
import type { AgentStateType } from '../agent/state';
import type { TicketsRepository } from './tickets.repository';
import { TicketsService } from './tickets.service';

type Entry = { level: string; message: unknown; params: Record<string, unknown> };
const entries: Entry[] = [];
const capture =
  (level: string) =>
  (message: unknown, ...args: unknown[]) =>
    entries.push({ level, message, params: args[0] as Record<string, unknown> });
const captureLogger = {
  log: capture('log'),
  warn: capture('warn'),
  error: capture('error'),
  debug: capture('debug'),
} as unknown as LoggerService;

const ticket = {
  id: 5,
  threadId: 'thread-1',
  userInput: 'Секретный текст клиента',
  category: 'billing',
  priority: 'high',
  tags: ['payment'],
  status: 'new',
  createdAt: new Date(),
  updatedAt: new Date(),
};

function setup(result: Partial<AgentStateType>) {
  const processTicket = jest.fn(() => Promise.resolve(result as AgentStateType));
  const findById = jest.fn(() => Promise.resolve(ticket));
  const service = new TicketsService(
    { findById } as unknown as TicketsRepository,
    { processTicket } as unknown as AgentService,
  );
  return { service, processTicket };
}

describe('TicketsService.create logging', () => {
  beforeEach(() => {
    entries.length = 0;
    Logger.overrideLogger(captureLogger);
  });

  afterAll(() => Logger.overrideLogger(false));

  it('logs the created ticket with its classification and elapsed time', async () => {
    const { service } = setup({
      ticketId: 5,
      category: 'billing',
      priority: 'high',
      tags: ['payment', 'error'],
      injectionDetected: false,
      error: null,
    });

    await service.create({ userInput: 'Секретный текст клиента', threadId: 'thread-1' });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: 'log',
      message: 'Ticket created: id=5',
      params: {
        threadId: 'thread-1',
        ticketId: 5,
        category: 'billing',
        priority: 'high',
        tagsCount: 2,
        injectionDetected: false,
      },
    });
    expect(typeof entries[0].params.elapsedMs).toBe('number');
    expect(JSON.stringify(entries)).not.toContain('Секретный');
  });

  it('logs an error with the agent error code when the ticket was not saved', async () => {
    const { service } = setup({ ticketId: null, error: 'save_failed' });

    await expect(
      service.create({ userInput: 'Текст', threadId: 'thread-2' }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(entries[0]).toMatchObject({
      level: 'error',
      message: 'Ticket processing failed: not saved',
      params: { threadId: 'thread-2', error: 'save_failed' },
    });
  });

  it('generates a threadId when the client sends none and logs it', async () => {
    const { service, processTicket } = setup({ ticketId: 5, tags: null, error: null });

    await service.create({ userInput: 'Текст' });

    const threadId = (processTicket.mock.calls[0] as unknown[])[0];
    expect(typeof threadId).toBe('string');
    expect(entries[0].params).toMatchObject({ threadId, tagsCount: 0 });
  });
});
