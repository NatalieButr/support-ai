import { afterAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Logger, type LoggerService } from '@nestjs/common';
import { GraphInterrupt, type GraphNode } from '@langchain/langgraph';
import { withNodeLogging } from './node-logging';
import { createInitialState, type AgentState, type AgentStateType } from './state';

type Entry = { level: string; message: unknown; args: unknown[] };
type Node = GraphNode<typeof AgentState>;

// Captures what Nest's Logger forwards: (message, ...params, context)
const entries: Entry[] = [];
const capture =
  (level: string) =>
  (message: unknown, ...args: unknown[]) =>
    entries.push({ level, message, args });
const captureLogger: LoggerService = {
  log: capture('log'),
  warn: capture('warn'),
  error: capture('error'),
  debug: capture('debug'),
  verbose: capture('verbose'),
  fatal: capture('fatal'),
};

const state = (overrides: Partial<AgentStateType> = {}) =>
  ({
    ...createInitialState('thread-42', 'Секретный текст клиента'),
    ...overrides,
  }) as AgentStateType;

const run = (node: Node, s: AgentStateType) =>
  (node as unknown as (s: AgentStateType, c: object) => Promise<unknown>)(s, {});

const paramsOf = (entry: Entry | undefined) => entry?.args[0] as Record<string, unknown>;
const find = (level: string) => entries.find((e) => e.level === level);

describe('withNodeLogging', () => {
  beforeEach(() => {
    entries.length = 0;
    Logger.overrideLogger(captureLogger);
  });

  afterAll(() => Logger.overrideLogger(false));

  it('logs start (debug) and finish with elapsed time and the produced fields', async () => {
    const node = withNodeLogging('classifier', () =>
      Promise.resolve({ category: 'technical', reasoning: 'Category: technical' }),
    );

    const update = await run(node, state());

    expect(update).toEqual({ category: 'technical', reasoning: 'Category: technical' });
    expect(find('debug')?.message).toBe('Node started: classifier');

    const finished = find('log');
    expect(finished?.message).toBe('Node finished: classifier');
    expect(finished?.args.at(-1)).toBe('AgentGraph');
    expect(paramsOf(finished)).toMatchObject({
      threadId: 'thread-42',
      node: 'classifier',
      category: 'technical',
    });
    expect(typeof paramsOf(finished).elapsedMs).toBe('number');
  });

  it('never logs customer text (userInput, reasoning)', async () => {
    const node = withNodeLogging('guard', () =>
      Promise.resolve({ userInput: 'Секретный текст клиента', reasoning: 'Секретный текст' }),
    );

    await run(node, state());

    expect(JSON.stringify(entries)).not.toContain('Секретный');
  });

  it('logs a warning when the node adds an error (fallback used)', async () => {
    const node = withNodeLogging('prioritizer', () =>
      Promise.resolve({ priority: 'medium', error: 'prioritization_failed: retry_exhausted' }),
    );

    await run(node, state());

    expect(find('log')).toBeUndefined();
    expect(find('warn')?.message).toBe('Node finished with error: prioritizer');
    expect(paramsOf(find('warn'))).toMatchObject({
      error: 'prioritization_failed: retry_exhausted',
    });
  });

  it('does not warn about an error left by an earlier node', async () => {
    const node = withNodeLogging('saver', () => Promise.resolve({ ticketId: 7, done: true }));

    await run(node, state({ error: 'tagging_failed: TagValidationError' }));

    expect(find('warn')).toBeUndefined();
    expect(paramsOf(find('log'))).toMatchObject({ ticketId: 7 });
  });

  it('logs and rethrows when the node throws', async () => {
    const boom = new Error('boom');
    const node = withNodeLogging('saver', () => Promise.reject(boom));

    await expect(run(node, state())).rejects.toBe(boom);

    const failed = find('error');
    expect(failed?.message).toBe('Node failed: saver: boom');
    expect(failed?.args[0]).toEqual(expect.stringContaining('Error: boom'));
    expect(failed?.args[1]).toMatchObject({ threadId: 'thread-42', node: 'saver' });
  });

  it('logs an interrupt as a pause, not a failure, and rethrows it', async () => {
    const pause = new GraphInterrupt([{ value: 'confirm?' }]);
    const node = withNodeLogging('confirmation', () => Promise.reject(pause));

    await expect(run(node, state())).rejects.toBe(pause);

    expect(find('error')).toBeUndefined();
    expect(find('log')?.message).toBe('Node interrupted: confirmation (waiting for a human)');
  });
});
