import { setTimeout as sleep } from 'node:timers/promises';
import { errorMessage } from './nodes/node.utils';
import type { Logger } from '@nestjs/common';
import type { ChatOllama } from '@langchain/ollama';
import type { AIMessageChunk } from '@langchain/core/messages';

export const LLM_MAX_ATTEMPTS = 3;

export interface RetryOptions {
    /** Total number of attempts, including the first one. */
    attempts?: number;
    /** Delay before the 2nd attempt; doubles on every next one. */
    baseDelayMs?: number;
    /** Upper bound for a single delay. */
    maxDelayMs?: number;
    /** Return false to fail fast (e.g. on validation or 4xx errors). */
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
            lastError = err;
            if (made >= attempts || !shouldRetry(err)) break;

            // Exponential backoff: 1s, 2s, 4s... capped, with jitter to avoid retry storms
            const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (made - 1));
            const delayMs = Math.round(exp / 2 + Math.random() * (exp / 2));

            onRetry?.(err, made, delayMs);
            await sleep(delayMs);
        }
    }

    throw new RetryExhaustedError(made, lastError);
}

export function invokeLlmWithRetry(
    llm: ChatOllama,
    prompt: string,
    logger: Logger,
): Promise<AIMessageChunk> {
    return withRetry(() => llm.invoke(prompt), {
        attempts: LLM_MAX_ATTEMPTS,
        onRetry: (err, attempt, delayMs) =>
            logger.warn(
                `LLM call failed (attempt ${attempt}/${LLM_MAX_ATTEMPTS}), retrying in ${delayMs} ms: ${errorMessage(err)}`,
            ),
    });
}


/**
  Full messages go to logs only.
 */
export function failureCode(err: unknown): string {
    if (err instanceof RetryExhaustedError) return 'retry_exhausted';
    if (err instanceof Error) return err.name;
    return 'unknown_error';
}