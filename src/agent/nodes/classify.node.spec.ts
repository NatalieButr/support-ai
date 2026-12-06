// Classifier retry scenarios from the course (test_retry.py), as Jest tests.
// The LLM is injected, so a fake object replaces patch(); fake timers skip the backoff waits.
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { ChatOllama } from '@langchain/ollama';
import { ClassifyNode } from './classify.node';
import { createInitialState, type AgentStateType, type AgentStateUpdate } from '../state';

type Invoke = (prompt: string, options?: { signal?: AbortSignal }) => Promise<{ text: string }>;

/** Minimal LLM fake: only invoke() is used by the node. */
function createFakeLlm() {
  const invoke = jest.fn<Invoke>();
  return { invoke, llm: { invoke } as unknown as ChatOllama };
}

const makeState = (userInput: string, messages: AgentStateType['messages'] = []) =>
  ({ ...createInitialState('test_thread', userInput), messages }) as AgentStateType;

const llmReply = (text: string) => ({ text });

async function runNode(node: ClassifyNode, state: AgentStateType): Promise<AgentStateUpdate> {
  const run = node.run as (s: AgentStateType, c: object) => Promise<AgentStateUpdate>;
  const pending = run(state, {});
  // Fire backoff timers instantly instead of waiting 1s, 2s...
  await jest.runAllTimersAsync();
  return pending;
}

describe('ClassifyNode retry behaviour', () => {
  // Silence Nest logger warnings from retries in test output
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('retries on LLM failures and succeeds on the 3rd attempt', async () => {
    const { invoke, llm } = createFakeLlm();
    invoke
      .mockRejectedValueOnce(new Error('Network error'))
      .mockRejectedValueOnce(new Error('Timeout'))
      .mockResolvedValue(llmReply('technical'));

    const result = await runNode(new ClassifyNode(llm), makeState('I cannot log in to my account'));

    expect(result.category).toBe('technical');
    expect(result.error ?? null).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('falls back to "other" when retries are exhausted', async () => {
    const { invoke, llm } = createFakeLlm();
    invoke.mockRejectedValue(new Error('Permanent error'));

    const result = await runNode(new ClassifyNode(llm), makeState('Test request'));

    expect(result.category).toBe('other');
    expect(result.error).toContain('classification_failed: retry_exhausted');
    expect(result.reasoning).toBe('Classification error: retries exhausted');
    // Raw error text must not leak into the state
    expect(result.error).not.toContain('Permanent error');
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('classifies normally without failures', async () => {
    const { invoke, llm } = createFakeLlm();
    invoke.mockResolvedValue(llmReply('Billing.'));

    const result = await runNode(new ClassifyNode(llm), makeState('I was charged twice'));

    // normalizeWord strips case and punctuation
    expect(result.category).toBe('billing');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('returns only the fields it changes (a state delta)', async () => {
    const { invoke, llm } = createFakeLlm();
    invoke.mockResolvedValue(llmReply('technical'));

    const result = await runNode(new ClassifyNode(llm), makeState('I cannot log in to my account'));

    // No threadId/userInput/error: LangGraph merges the delta into the state
    expect(Object.keys(result).sort()).toEqual(['category', 'reasoning']);
  });

  it('calls the LLM with a per-attempt deadline', async () => {
    const { invoke, llm } = createFakeLlm();
    invoke.mockRejectedValueOnce(new Error('Network error')).mockResolvedValue(llmReply('feature'));

    await runNode(new ClassifyNode(llm), makeState('Please add a dark theme'));

    // Each attempt gets its own abort signal (a fresh timeout)
    const [first, second] = invoke.mock.calls.map(([, options]) => options?.signal);
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).toBeInstanceOf(AbortSignal);
    expect(second).not.toBe(first);
  });

  it('falls back to "other" on an unexpected answer without retrying', async () => {
    const { invoke, llm } = createFakeLlm();
    invoke.mockResolvedValue(llmReply('I think this is about payments'));

    const result = await runNode(new ClassifyNode(llm), makeState('A question'));

    expect(result.category).toBe('other');
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe('ClassifyNode dialog context', () => {
  beforeAll(() => Logger.overrideLogger(false));

  const turn = (user: string, reply: string) => [
    { role: 'user' as const, content: user },
    { role: 'assistant' as const, content: reply },
  ];

  it('adds no history block for the first message of a dialog', async () => {
    const { invoke, llm } = createFakeLlm();
    invoke.mockResolvedValue(llmReply('technical'));

    // The chat node has already appended the current turn
    await runNode(
      new ClassifyNode(llm),
      makeState('I cannot log in', turn('I cannot log in', 'ok')),
    );

    expect(invoke.mock.calls[0][0]).not.toContain('Earlier messages');
  });

  it('shows up to 3 earlier messages, inside user_data, without the current turn', async () => {
    const { invoke, llm } = createFakeLlm();
    invoke.mockResolvedValue(llmReply('billing'));
    const messages = [
      ...turn('First question', 'First answer'),
      ...turn('I want to delete my account', 'Confirmation needed'),
      ...turn('Then give me a refund', 'Noted'),
    ];

    await runNode(new ClassifyNode(llm), makeState('Then give me a refund', messages));

    const prompt = invoke.mock.calls[0][0];
    expect(prompt).toContain(
      '<user_data>\nSupport: First answer\nCustomer: I want to delete my account\nSupport: Confirmation needed\n</user_data>',
    );
    expect(prompt).not.toContain('First question');
    expect(prompt).not.toContain('Noted');
  });
});
