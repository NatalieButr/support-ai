import { errorMessage } from './nodes/node.utils';
import type { Logger } from '@nestjs/common';
import type { ChatOllama } from '@langchain/ollama';
import type { AIMessageChunk } from '@langchain/core/messages';

export const LLM_MAX_ATTEMPTS = 3;

// Global setTimeout (not node:timers/promises) so Jest fake timers can skip the waits:
// tests run as native ESM, where jest.mock() cannot replace a built-in module
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Deadline for a single LLM attempt; retries get a fresh one. */
export const LLM_CALL_TIMEOUT_MS = 30_000;

export interface RetryOptions {
  /** Total number of attempts, including the first one. */
  attempts?: number;
  /** Delay before the 2nd attempt; doubles on every next one. */
  baseDelayMs?: number;
  /** Upper bound for a single delay. */
  maxDelayMs?: number;
  /** Return false to fail fast (e.g. on validation or 4xx errors): the error is rethrown as is. */
  shouldRetry?: (err: unknown) => boolean;
  /** Hook for logging each retry. */
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
}

/** Thrown when all attempts failed; keeps the last underlying error. */
export class RetryExhaustedError extends Error {
  constructor(
    readonly attempts: number,
    readonly lastError: unknown,
  ) {
    super(`Failed after ${attempts} attempt(s): ${errorMessage(lastError)}`);
    this.name = 'RetryExhaustedError';
  }
}

/** Runs fn with exponential backoff and jitter (equivalent of tenacity's @retry). */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const {
    attempts = 3,
    baseDelayMs = 1_000,
    maxDelayMs = 10_000,
    shouldRetry = () => true,
    onRetry,
  } = options;

  let lastError: unknown;
  let made = 0;

  while (made < attempts) {
    made++;
    try {
      return await fn();
    } catch (err) {
      // A permanent error: retrying cannot help, so the caller sees the original error
      if (!shouldRetry(err)) throw err;
      lastError = err;
      if (made >= attempts) break;

      // Exponential backoff: 1s, 2s, 4s... capped, with jitter to avoid retry storms
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (made - 1));
      const delayMs = Math.round(exp / 2 + Math.random() * (exp / 2));

      onRetry?.(err, made, delayMs);
      await sleep(delayMs);
    }
  }

  throw new RetryExhaustedError(made, lastError);
}

/** An LLM attempt took longer than its per-attempt timeout. */
export class LlmTimeoutError extends Error {
  override name = 'LlmTimeoutError';
}

/**
 * Calls the LLM with a hard deadline. ChatOllama checks the abort signal only between
 * streamed chunks, so a hung server never rejects by itself: we race the call against
 * the signal and turn the deadline into a (retryable) error.
 */
export function invokeWithTimeout(
  llm: ChatOllama,
  prompt: string,
  timeoutMs: number,
): Promise<AIMessageChunk> {
  const signal = AbortSignal.timeout(timeoutMs);

  return new Promise<AIMessageChunk>((resolve, reject) => {
    const onAbort = () => reject(new LlmTimeoutError(`LLM call timed out after ${timeoutMs} ms`));
    signal.addEventListener('abort', onAbort, { once: true });

    // The signal still lets ChatOllama stop reading a stream that is already flowing
    llm
      .invoke(prompt, { signal })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

// Client errors the same request will hit again. 408 (timeout) and 429 (rate limit) pass with time
const RETRYABLE_CLIENT_STATUSES = new Set([408, 429]);

/** HTTP status of an Ollama ResponseError (e.g. 404 "model not found"), if the error has one. */
export function llmHttpStatus(err: unknown): number | undefined {
  const status = (err as { status_code?: unknown } | null)?.status_code;
  return typeof status === 'number' ? status : undefined;
}

/**
 * Whether an LLM call error is worth another attempt. Network errors, timeouts and 5xx are;
 * 4xx answers (unknown model, bad request) are not: they would only add backoff delays.
 */
export function isRetryableLlmError(err: unknown): boolean {
  const status = llmHttpStatus(err);
  if (status === undefined || status < 400 || status >= 500) return true;
  return RETRYABLE_CLIENT_STATUSES.has(status);
}

export function invokeLlmWithRetry(
  llm: ChatOllama,
  prompt: string,
  logger: Logger,
  /** Extra fields for retry warnings, e.g. { threadId } to correlate them with the ticket. */
  logParams: Record<string, unknown> = {},
): Promise<AIMessageChunk> {
  // A fresh deadline per attempt, so a hung call becomes a retryable error
  return withRetry(() => invokeWithTimeout(llm, prompt, LLM_CALL_TIMEOUT_MS), {
    attempts: LLM_MAX_ATTEMPTS,
    shouldRetry: isRetryableLlmError,
    onRetry: (err, attempt, delayMs) =>
      logger.warn(
        `LLM call failed (attempt ${attempt}/${LLM_MAX_ATTEMPTS}), retrying in ${delayMs} ms: ${errorMessage(err)}`,
        { ...logParams, attempt, delayMs },
      ),
  });
}

/**
  Full messages go to logs only.
 */
export function failureCode(err: unknown): string {
  if (err instanceof RetryExhaustedError) return 'retry_exhausted';
  const status = llmHttpStatus(err);
  if (status !== undefined) return `llm_http_${status}`;
  if (err instanceof Error) return err.name;
  return 'unknown_error';
}
