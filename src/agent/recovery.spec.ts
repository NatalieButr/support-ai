// Recovery after failures, with the real nodes: only the LLM, Telegram and Prisma are faked,
// and checkpoints live in memory (no Postgres, no Ollama). A "restart" is a new graph instance
// on the same checkpointer, as after a server restart with PostgresSaver.
import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { Command, MemorySaver } from '@langchain/langgraph';
import type { ChatOllama } from '@langchain/ollama';
import type { PrismaService } from '../db/prisma.service';
import type { TelegramService } from '../notifications/telegram.service';
import { buildAgentGraph, type AgentNodes } from './graph';
import { LLM_MAX_ATTEMPTS } from './retry';
import { AlertNode } from './nodes/alert.node';
import { ChatNode, FALLBACK_RESPONSE } from './nodes/chat.node';
import { ClassifyNode } from './nodes/classify.node';
import { ConfirmationNode } from './nodes/confirmation.node';
import { GuardNode } from './nodes/guard.node';
import { PrioritizeNode } from './nodes/prioritize.node';
import { SaveNode } from './nodes/save.node';
import { TagNode } from './nodes/tag.node';
import { createInitialState, type AgentStateType, type AgentStateUpdate } from './state';

type Invoke = (prompt: string) => Promise<{ text: string }>;

/** One fake LLM for all nodes: answers by the kind of prompt it gets. */
function fakeLlm(answers: { chat?: string; category?: string; priority?: string } = {}) {
  const invoke = jest.fn<Invoke>((prompt) => {
    if (prompt.startsWith('You are a support ticket classifier')) {
      return Promise.resolve({ text: answers.category ?? 'technical' });
    }
    if (prompt.startsWith('You determine the priority')) {
      return Promise.resolve({ text: answers.priority ?? 'medium' });
    }
    if (prompt.startsWith('You assign tags')) return Promise.resolve({ text: '["login"]' });
    return Promise.resolve({ text: answers.chat ?? 'Check your login and password.' });
  });
  return { invoke, llm: { invoke } as unknown as ChatOllama };
}

/** All real nodes; returns the fakes so tests can count DB writes and alerts. */
function realNodes(llm: ChatOllama, ticketId = 10) {
  const create = jest.fn((_args: unknown) => Promise.resolve({ id: ticketId }));
  const prisma = { ticket: { create } } as unknown as PrismaService;
  const sendMessage = jest.fn((_text: string) => Promise.resolve(true));
  const telegram = { isEnabled: true, sendMessage } as unknown as TelegramService;

  const nodes: AgentNodes = {
    chat: new ChatNode(llm),
    guard: new GuardNode(),
    classify: new ClassifyNode(llm),
    prioritize: new PrioritizeNode(llm),
    tag: new TagNode(llm),
    alert: new AlertNode(telegram),
    save: new SaveNode(prisma),
    confirmation: new ConfirmationNode(),
  };
  return { nodes, create, sendMessage };
}

const thread = (id: string) => ({ configurable: { thread_id: id } });

beforeAll(() => Logger.overrideLogger(false));

describe('LLM failure recovery', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  const runChat = async (node: ChatNode, userInput: string) => {
    jest.useFakeTimers();
    const state = { ...createInitialState('t1', userInput), messages: [] } as AgentStateType;
    const pending = (node.run as (s: AgentStateType, c: object) => Promise<AgentStateUpdate>)(
      state,
      {},
    );
    await jest.runAllTimersAsync(); // skip the backoff waits
    return pending;
  };

  it('retries a network error and answers on the next attempt', async () => {
    const invoke = jest
      .fn<Invoke>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValue({ text: 'Hello! How can I help?' });

    const update = await runChat(new ChatNode({ invoke } as unknown as ChatOllama), 'Hi');

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(update.lastResponse).toBe('Hello! How can I help?');
    expect(update.error).toBeUndefined();
  });

  it('answers with a fallback once all retries fail', async () => {
    const invoke = jest.fn<Invoke>().mockRejectedValue(new TypeError('fetch failed'));

    const update = await runChat(
      new ChatNode({ invoke } as unknown as ChatOllama),
      'Login is broken',
    );

    expect(invoke).toHaveBeenCalledTimes(LLM_MAX_ATTEMPTS);
    expect(update.lastResponse).toBe(FALLBACK_RESPONSE);
    // Unlike the course, the failure is kept in the state for logs and the ticket history
    expect(update.error).toBe('chat_failed: retry_exhausted');
  });

  it('stores the chat reply in the checkpoint', async () => {
    const { llm } = fakeLlm({ chat: 'Hello!' });
    const graph = buildAgentGraph(realNodes(llm).nodes, new MemorySaver());

    const result = await graph.invoke(createInitialState('r-1', 'Hi there'), thread('r-1'));
    const snapshot = await graph.getState(thread('r-1'));

    expect(result.lastResponse).toBe('Hello!');
    expect(snapshot.values.lastResponse).toBe('Hello!');
  });
});

describe('checkpoint recovery after a restart', () => {
  it('continues the dialog on a new graph instance', async () => {
    const checkpointer = new MemorySaver();

    const v1 = realNodes(fakeLlm({ chat: 'Check your login and password.' }).llm, 10);
    const first = await buildAgentGraph(v1.nodes, checkpointer).invoke(
      createInitialState('r-2', 'I cannot log in'),
      thread('r-2'),
    );
    expect(first).toMatchObject({ ticketId: 10 });
    expect(first.messages).toHaveLength(2);

    // "Restart": new nodes and graph, same checkpoints
    const v2 = realNodes(fakeLlm({ chat: 'Error 401 means wrong credentials.' }).llm, 11);
    const second = await buildAgentGraph(v2.nodes, checkpointer).invoke(
      { userInput: 'Error 401' },
      thread('r-2'),
    );

    expect(second.messages.map((m) => m.content)).toEqual([
      'I cannot log in',
      'Check your login and password.',
      'Error 401',
      'Error 401 means wrong credentials.',
    ]);
    expect(second.ticketId).toBe(10);
    expect(v2.create).not.toHaveBeenCalled();
  });

  it('resumes a ticket waiting for approval on a new graph instance', async () => {
    const checkpointer = new MemorySaver();
    const v1 = realNodes(fakeLlm({ priority: 'high' }).llm, 42);

    const graphV1 = buildAgentGraph(v1.nodes, checkpointer);
    const paused = await graphV1.invoke(
      createInitialState('r-3', 'I want to delete my account'),
      thread('r-3'),
    );
    const snapshot = await graphV1.getState(thread('r-3'));

    expect(snapshot.next).toEqual(['confirmation']);
    expect(paused.confirmed).toBeNull();
    expect(v1.sendMessage).toHaveBeenCalledTimes(1); // the team is alerted before the pause
    expect(v1.create).not.toHaveBeenCalled();

    const v2 = realNodes(fakeLlm().llm, 42);
    const resumed = await buildAgentGraph(v2.nodes, checkpointer).invoke(
      new Command({ resume: 'yes' }),
      thread('r-3'),
    );

    expect(resumed).toMatchObject({ confirmed: true, ticketId: 42, requiresApproval: true });
    expect(v2.create).toHaveBeenCalledTimes(1);
    expect(v2.sendMessage).not.toHaveBeenCalled(); // no second alert on resume
  });
});

describe('idempotent follow-ups', () => {
  it('does not save a second ticket for a follow-up message', async () => {
    const { llm, invoke } = fakeLlm({ chat: 'Got it.' });
    const { nodes, create } = realNodes(llm, 99);
    const graph = buildAgentGraph(nodes, new MemorySaver());

    const first = await graph.invoke(createInitialState('r-4', 'Test ticket'), thread('r-4'));
    const second = await graph.invoke({ userInput: 'One more question' }, thread('r-4'));

    expect(first.ticketId).toBe(99);
    expect(second.ticketId).toBe(99);
    expect(create).toHaveBeenCalledTimes(1);
    // The follow-up calls only the chat LLM, not the classifier/prioritizer/tagger again
    expect(invoke).toHaveBeenCalledTimes(4 + 1);
  });
});
