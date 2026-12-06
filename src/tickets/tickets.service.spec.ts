import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  ConflictException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  type LoggerService,
} from '@nestjs/common';
import type { AgentRun, AgentService, ThreadInfo } from '../agent/agent.service';
import type { ConfirmationRequest } from '../agent/nodes/confirmation.node';
import { AwaitingConfirmationDto, DialogClosedDto } from './dto/confirmation-response.dto';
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
  userInput: 'Secret customer text',
  category: 'billing',
  priority: 'high',
  tags: ['payment'],
  status: 'new',
  createdAt: new Date(),
  updatedAt: new Date(),
};

const runOf = (state: Partial<AgentStateType>, confirmation: ConfirmationRequest | null = null) =>
  ({ state: state as AgentStateType, confirmation }) satisfies AgentRun;

/** The thread's last checkpoint, as AgentService.inspectThread reports it. */
type ThreadKind = 'none' | 'open' | 'pending' | 'closed' | 'no_ticket';

function threadOf(kind: ThreadKind): ThreadInfo | null {
  if (kind === 'none') return null;
  const state = {
    ticketId: kind === 'no_ticket' ? null : 5,
    dialogClosed: kind === 'closed',
    messages: [
      { role: 'user', content: 'I cannot log in' },
      { role: 'assistant', content: 'Check your password' },
    ],
    lastResponse: 'Check your password',
    category: 'technical',
    priority: 'high',
  } as AgentStateType;
  return { state, confirmation: kind === 'pending' ? confirmation : null };
}

function setup(
  result: Partial<AgentStateType>,
  options: {
    confirmation?: ConfirmationRequest;
    thread?: ThreadKind;
    resumed?: Partial<AgentStateType>;
    chatRun?: AgentRun;
  } = {},
) {
  const processTicket = jest.fn(() => Promise.resolve(runOf(result, options.confirmation)));
  const inspectThread = jest.fn((_threadId: string) =>
    Promise.resolve(threadOf(options.thread ?? 'none')),
  );
  const resumeTicket = jest.fn((_threadId: string, _decision: string) =>
    Promise.resolve(runOf(options.resumed ?? {})),
  );
  const sendMessage = jest.fn((_thread: ThreadInfo, _threadId: string, _content: string) =>
    Promise.resolve(options.chatRun ?? runOf({})),
  );
  const findById = jest.fn(() => Promise.resolve(ticket));
  const service = new TicketsService(
    { findById } as unknown as TicketsRepository,
    {
      processTicket,
      inspectThread,
      resumeTicket,
      sendMessage,
    } as unknown as AgentService,
  );
  return { service, processTicket, resumeTicket, sendMessage };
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

    await service.create({ userInput: 'Secret customer text', threadId: 'thread-1' });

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
    expect(JSON.stringify(entries)).not.toContain('Secret');
  });

  it('logs an error with the agent error code when the ticket was not saved', async () => {
    const { service } = setup({ ticketId: null, error: 'save_failed' });

    await expect(
      service.create({ userInput: 'Some text', threadId: 'thread-2' }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(entries[0]).toMatchObject({
      level: 'error',
      message: 'Ticket processing failed: not saved',
      params: { threadId: 'thread-2', error: 'save_failed' },
    });
  });

  it('generates a threadId when the client sends none and logs it', async () => {
    const { service, processTicket } = setup({ ticketId: 5, tags: null, error: null });

    await service.create({ userInput: 'Some text' });

    const threadId = (processTicket.mock.calls[0] as unknown[])[0];
    expect(typeof threadId).toBe('string');
    expect(entries[0].params).toMatchObject({ threadId, tagsCount: 0 });
  });
});

const confirmation: ConfirmationRequest = {
  question: 'Confirm processing of a high-priority ticket (billing): answer "yes" or "no"',
  priority: 'high',
  category: 'billing',
  preview: 'Please refund my payment',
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

    const result = await service.create({
      userInput: 'Please refund my payment',
      threadId: 'hil-1',
    });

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
      { thread: 'pending', resumed: { confirmed: true, ticketId: 5, confirmationMessage: null } },
    );

    const result = await service.confirm({ threadId: 'hil-1', decision: 'yes' });

    expect(resumeTicket).toHaveBeenCalledWith('hil-1', 'yes');
    expect(result).toEqual({ ticketId: 5, confirmed: true, status: 'new', message: null });
  });

  it('returns "rejected" with the question on "no"', async () => {
    const { service } = setup(
      {},
      {
        thread: 'pending',
        resumed: { confirmed: false, ticketId: null, confirmationMessage: confirmation.question },
      },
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
      setup({}, { thread: 'none' }).service.confirm({ threadId: 'x', decision: 'yes' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      setup({}, { thread: 'open' }).service.confirm({ threadId: 'x', decision: 'yes' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects a second confirmation of the same thread while the first is running', async () => {
    const { service, resumeTicket } = setup(
      {},
      { thread: 'pending', resumed: { confirmed: true, ticketId: 5 } },
    );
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

describe('TicketsService dialog', () => {
  beforeAll(() => Logger.overrideLogger(false));
  afterAll(() => Logger.overrideLogger(false));

  it('returns the reply and dialog size with the created ticket', async () => {
    const { service } = setup({
      ticketId: 5,
      lastResponse: 'Check your password',
      messages: [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
      ],
    });

    const result = await service.create({ userInput: 'I cannot log in', threadId: 't' });

    expect(result).toMatchObject({ id: 5, lastResponse: 'Check your password', messagesCount: 2 });
  });

  it('answers a goodbye without a ticket instead of failing', async () => {
    const { service } = setup({
      ticketId: null,
      dialogClosed: true,
      lastResponse: 'Have a nice day!',
    });

    const result = await service.create({ userInput: 'Thanks, bye', threadId: 't' });

    expect(result).toBeInstanceOf(DialogClosedDto);
    expect(result).toMatchObject({ status: 'dialog_closed', lastResponse: 'Have a nice day!' });
  });
});

describe('TicketsService chat', () => {
  beforeAll(() => Logger.overrideLogger(false));
  afterAll(() => Logger.overrideLogger(false));

  const message = { content: 'The password is definitely correct' };

  it('refuses a second POST /tickets for an existing thread (409)', async () => {
    const { service, processTicket } = setup({ ticketId: 5 }, { thread: 'open' });

    await expect(service.create({ userInput: 'Once again', threadId: 't' })).rejects.toThrow(
      'Use POST /tickets/chat/t/messages',
    );
    expect(processTicket).not.toHaveBeenCalled();
  });

  it('sends a follow-up and returns the dialog', async () => {
    const chatRun = runOf({
      ticketId: 5,
      dialogClosed: false,
      lastResponse: 'Then reset your password',
      messages: [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'The password is definitely correct' },
        { role: 'assistant', content: 'Then reset your password' },
      ],
      category: 'technical',
      priority: 'high',
    });
    const { service, sendMessage } = setup({}, { thread: 'open', chatRun });

    const result = await service.sendMessage('t', message);

    expect(sendMessage.mock.calls[0].slice(1)).toEqual(['t', 'The password is definitely correct']);
    expect(result).toMatchObject({
      threadId: 't',
      lastResponse: 'Then reset your password',
      done: false,
      ticketId: 5,
      category: 'technical',
      confirmation: null,
    });
    expect(result.messages).toHaveLength(4);
  });

  it.each([
    ['an unknown thread', 'none', NotFoundException],
    ['a closed dialog', 'closed', ConflictException],
    ['a ticket awaiting confirmation', 'pending', ConflictException],
  ] as const)('refuses a message to %s', async (_label, thread, error) => {
    const { service, sendMessage } = setup({}, { thread });

    await expect(service.sendMessage('t', message)).rejects.toBeInstanceOf(error);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('returns the question when a message starts a ticket that needs approval', async () => {
    const chatRun = runOf({ ticketId: null, messages: [], lastResponse: 'ok' }, confirmation);
    const { service } = setup({}, { thread: 'no_ticket', chatRun });

    const result = await service.sendMessage('t', { content: 'Then delete my account' });

    expect(result.confirmation).toEqual(confirmation);
  });

  it('reads the dialog without running the agent', async () => {
    const { service, sendMessage } = setup({}, { thread: 'pending' });

    const result = await service.getChat('t');

    expect(sendMessage).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ticketId: 5,
      lastResponse: 'Check your password',
      confirmation,
    });
    expect(result.messages).toHaveLength(2);
  });
});
