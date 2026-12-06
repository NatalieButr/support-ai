// Tests for the retry helper, the per-attempt LLM timeout and fallbacks of the other LLM nodes.
// Classifier scenarios from the course live in nodes/classify.node.spec.ts.
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { ChatOllama } from '@langchain/ollama';
import {
  invokeWithTimeout,
  LLM_MAX_ATTEMPTS,
  LlmTimeoutError,
  RetryExhaustedError,
  withRetry,
  type RetryOptions,
} from './retry';
import { PrioritizeNode } from './nodes/prioritize.node';
import { TagNode } from './nodes/tag.node';
import { createInitialState, type AgentStateType, type AgentStateUpdate } from './state';

type Invoke = (prompt: string, options?: { signal?: AbortSignal }) => Promise<{ text: string }>;

const state = createInitialState('test_retry', 'Не могу войти в аккаунт') as AgentStateType;

const llmWith = (invoke: Invoke) => ({ invoke }) as unknown as ChatOllama;

/** Lets backoff timers fire instantly while the promise is pending. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  await jest.runAllTimersAsync();
  return promise;
}

/** Runs withRetry and records the backoff delays it chose. */
async function retryWithDelays<T>(fn: () => Promise<T>, options: RetryOptions = {}) {
  const delays: number[] = [];
  const outcome = await settle(
    withRetry(fn, { ...options, onRetry: (_err, _attempt, ms) => delays.push(ms) }).then(
      (value) => ({ value, error: undefined as unknown }),
      (error: unknown) => ({ value: undefined, error }),
    ),
  );
  return { ...outcome, delays };
}

function runNode(node: { run: unknown }): Promise<AgentStateUpdate> {
  const run = node.run as (s: AgentStateType, c: object) => Promise<AgentStateUpdate>;
  return settle(run(state, {}));
}

beforeAll(() => Logger.overrideLogger(false));

describe('withRetry', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns the result without retries when the first call succeeds', async () => {
    const fn = jest.fn<() => Promise<string>>().mockResolvedValue('ok');

    const { value, delays } = await retryWithDelays(fn);

    expect(value).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(delays).toHaveLength(0);
  });

  it('retries after transient failures and then succeeds', async () => {
    const fn = jest
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('Network error'))
      .mockRejectedValueOnce(new Error('Timeout'))
      .mockResolvedValue('ok');

    const { value, delays } = await retryWithDelays(fn, { attempts: 3 });

    expect(value).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
    expect(delays).toHaveLength(2);
  });

  it('uses exponential backoff within the jitter range', async () => {
    const fn = jest.fn<() => Promise<string>>().mockRejectedValue(new Error('down'));

    const { delays } = await retryWithDelays(fn, { attempts: 3, baseDelayMs: 1_000 });

    // 1st delay in [500, 1000], 2nd in [1000, 2000]; no wait after the last attempt
    expect(delays).toHaveLength(2);
    expect(delays[0]).toBeGreaterThanOrEqual(500);
    expect(delays[0]).toBeLessThanOrEqual(1_000);
    expect(delays[1]).toBeGreaterThanOrEqual(1_000);
    expect(delays[1]).toBeLessThanOrEqual(2_000);
  });

  it('caps a single delay at maxDelayMs', async () => {
    const fn = jest.fn<() => Promise<string>>().mockRejectedValue(new Error('down'));

    const { delays } = await retryWithDelays(fn, { attempts: 6, maxDelayMs: 3_000 });

    expect(delays).toHaveLength(5);
    for (const ms of delays) expect(ms).toBeLessThanOrEqual(3_000);
  });

  it('throws RetryExhaustedError with the last error after all attempts', async () => {
    const lastError = new Error('Permanent error');
    const fn = jest.fn<() => Promise<string>>().mockRejectedValue(lastError);

    const { error } = await retryWithDelays(fn, { attempts: 3 });

    expect(error).toBeInstanceOf(RetryExhaustedError);
    expect(error).toMatchObject({ attempts: 3, lastError });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('fails fast when shouldRetry returns false', async () => {
    const fn = jest.fn<() => Promise<string>>().mockRejectedValue(new Error('model not found'));

    const { error, delays } = await retryWithDelays(fn, {
      attempts: 3,
      shouldRetry: () => false,
    });

    expect(error).toMatchObject({ attempts: 1 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(delays).toHaveLength(0);
  });
});

describe('invokeWithTimeout', () => {
  // Real timers with tiny deadlines: AbortSignal.timeout is not driven by Jest fake timers

  it('rejects with LlmTimeoutError when the LLM never answers', async () => {
    const hung = jest.fn<Invoke>(() => new Promise(() => {}));

    await expect(invokeWithTimeout(llmWith(hung), 'hi', 20)).rejects.toBeInstanceOf(
      LlmTimeoutError,
    );
  });

  it('returns the answer when it arrives before the deadline', async () => {
    const invoke = jest.fn<Invoke>().mockResolvedValue({ text: 'technical' });

    await expect(invokeWithTimeout(llmWith(invoke), 'hi', 1_000)).resolves.toEqual({
      text: 'technical',
    });
  });

  it('passes an abort signal to the LLM call', async () => {
    const invoke = jest.fn<Invoke>().mockResolvedValue({ text: 'ok' });

    await invokeWithTimeout(llmWith(invoke), 'hi', 1_000);

    expect(invoke.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('a timed-out attempt is retried', async () => {
    const invoke = jest
      .fn<Invoke>()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ text: 'ok' });

    const result = await withRetry(() => invokeWithTimeout(llmWith(invoke), 'hi', 20), {
      baseDelayMs: 1,
    });

    expect(result).toEqual({ text: 'ok' });
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});

describe('other LLM nodes with retry', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('PrioritizeNode falls back to "medium" when retries are exhausted', async () => {
    const invoke = jest.fn<Invoke>().mockRejectedValue(new Error('Permanent error'));

    const update = await runNode(new PrioritizeNode(llmWith(invoke)));

    expect(invoke).toHaveBeenCalledTimes(LLM_MAX_ATTEMPTS);
    expect(update.priority).toBe('medium');
    expect(update.error).toBe('prioritization_failed: retry_exhausted');
  });

  it('TagNode does not retry an invalid answer (only the LLM call is retried)', async () => {
    const invoke = jest.fn<Invoke>().mockResolvedValue({ text: 'no tags here' });

    const update = await runNode(new TagNode(llmWith(invoke)));

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(update.tags).toBeNull();
    expect(update.error).toBe('tagging_failed: TagValidationError');
  });

  it('TagNode sends the ticket text in its prompt', async () => {
    const invoke = jest.fn<Invoke>().mockResolvedValue({ text: '["login"]' });

    const update = await runNode(new TagNode(llmWith(invoke)));

    expect(update.tags).toEqual(['login']);
    const [prompt] = invoke.mock.calls[0];
    expect(prompt).toContain(state.userInput);
    expect(prompt).toContain('JSON array');
  });
});
