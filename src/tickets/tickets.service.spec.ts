import { afterAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  ConflictException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  type LoggerService,
} from '@nestjs/common';
import type { AgentRun, AgentService, ConfirmationStatus } from '../agent/agent.service';
import type { ConfirmationRequest } from '../agent/nodes/confirmation.node';
import { AwaitingConfirmationDto } from './dto/confirmation-response.dto';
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

const runOf = (state: Partial<AgentStateType>, confirmation: ConfirmationRequest | null = null) =>
  ({ state: state as AgentStateType, confirmation }) satisfies AgentRun;

function setup(
  result: Partial<AgentStateType>,
  options: {
    confirmation?: ConfirmationRequest;
    status?: ConfirmationStatus;
    resumed?: Partial<AgentStateType>;
  } = {},
) {
  const processTicket = jest.fn(() => Promise.resolve(runOf(result, options.confirmation)));
  const confirmationStatus = jest.fn(() => Promise.resolve(options.status ?? 'pending'));
  const resumeTicket = jest.fn((_threadId: string, _decision: string) =>
    Promise.resolve(runOf(options.resumed ?? {})),
  );
  const findById = jest.fn(() => Promise.resolve(ticket));
  const service = new TicketsService(
    { findById } as unknown as TicketsRepository,
    { processTicket, confirmationStatus, resumeTicket } as unknown as AgentService,
  );
  return { service, processTicket, resumeTicket };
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

const confirmation: ConfirmationRequest = {
  question: 'Confirm processing of a high-priority ticket (billing): answer "yes" or "no"',
  priority: 'high',
  category: 'billing',
  preview: 'Верните деньги',
};

describe('TicketsService human-in-the-loop', () => {
  beforeEach(() => {
    entries.length = 0;
    Logger.overrideLogger(captureLogger);
  });

  afterAll(() => Logger.overrideLogger(false));

  it('returns "awaiting_confirmation" instead of failing when the agent pauses', async () => {
    const { service } = setup(
      { ticketId: null, category: 'billing', priority: 'high', tags: ['refund'] },
      { confirmation },
    );

    const result = await service.create({ userInput: 'Верните деньги', threadId: 'hil-1' });

    expect(result).toBeInstanceOf(AwaitingConfirmationDto);
    expect(result).toMatchObject({
      status: 'awaiting_confirmation',
      threadId: 'hil-1',
      priority: 'high',
      tags: ['refund'],
      confirmation,
    });
    expect(entries.find((e) => e.level === 'error')).toBeUndefined();
  });

  it('saves the ticket on "yes" and returns its DB status', async () => {
    const { service, resumeTicket } = setup(
      {},
      { resumed: { confirmed: true, ticketId: 5, confirmationMessage: null } },
    );

    const result = await service.confirm({ threadId: 'hil-1', decision: 'yes' });

    expect(resumeTicket).toHaveBeenCalledWith('hil-1', 'yes');
    expect(result).toEqual({ ticketId: 5, confirmed: true, status: 'new', message: null });
  });

  it('returns "rejected" with the question on "no"', async () => {
    const { service } = setup(
      {},
      { resumed: { confirmed: false, ticketId: null, confirmationMessage: confirmation.question } },
    );

    const result = await service.confirm({ threadId: 'hil-1', decision: 'no' });

    expect(result).toEqual({
      ticketId: null,
      confirmed: false,
      status: 'rejected',
      message: confirmation.question,
    });
  });

  it('answers 404 for an unknown thread and 409 when nothing is pending', async () => {
    await expect(
      setup({}, { status: 'unknown_thread' }).service.confirm({ threadId: 'x', decision: 'yes' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      setup({}, { status: 'not_pending' }).service.confirm({ threadId: 'x', decision: 'yes' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a second confirmation of the same thread while the first is running', async () => {
    const { service, resumeTicket } = setup({}, { resumed: { confirmed: true, ticketId: 5 } });
    let release!: () => void;
    resumeTicket.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(runOf({ confirmed: true, ticketId: 5 }));
        }),
    );

    const first = service.confirm({ threadId: 'hil-1', decision: 'yes' });
    await expect(service.confirm({ threadId: 'hil-1', decision: 'yes' })).rejects.toBeInstanceOf(
      ConflictException,
    );

    // Wait until the first call reaches resumeTicket, then let it finish
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await expect(first).resolves.toMatchObject({ ticketId: 5 });
    expect(resumeTicket).toHaveBeenCalledTimes(1);

    // The lock is released afterwards
    await expect(service.confirm({ threadId: 'hil-1', decision: 'yes' })).resolves.toBeDefined();
  });
});
