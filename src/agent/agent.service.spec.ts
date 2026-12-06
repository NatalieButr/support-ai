import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { Command, INTERRUPT } from '@langchain/langgraph';
import type { Env } from '../config/env.schema';
import type { AgentGraph } from './graph';
import {
  AGENT_CHAT_RUN_NAME,
  AGENT_RESUME_RUN_NAME,
  AGENT_RUN_NAME,
  AgentService,
} from './agent.service';
import type { AgentStateType } from './state';

const config = { get: () => 'prod' } as unknown as ConfigService<Env, true>;

function serviceWith(graph: Partial<Record<'invoke' | 'getState', unknown>>) {
  return new AgentService(graph as unknown as AgentGraph, config);
}

describe('AgentService', () => {
  it('runs the graph on the ticket thread with LangSmith trace fields', async () => {
    const invoke = jest.fn((_input: unknown, _config: unknown) =>
      Promise.resolve({ ticketId: 1, error: null }),
    );

    const run = await serviceWith({ invoke }).processTicket('thread-7', 'I cannot log in');

    expect(run).toEqual({ state: { ticketId: 1, error: null }, confirmation: null });
    expect(invoke.mock.calls[0][1]).toEqual({
      configurable: { thread_id: 'thread-7' },
      runName: AGENT_RUN_NAME,
      tags: ['env:prod'],
      metadata: { thread_id: 'thread-7', app_env: 'prod' },
    });
  });

  it('returns the confirmation request when the graph pauses', async () => {
    const request = { question: 'Confirm?', priority: 'high', category: 'billing', preview: 'x' };
    const invoke = jest.fn(() =>
      Promise.resolve({ ticketId: null, [INTERRUPT]: [{ id: 'i1', value: request }] }),
    );

    const run = await serviceWith({ invoke }).processTicket('thread-8', 'Please refund my payment');

    expect(run.confirmation).toEqual(request);
  });

  it('resumes the thread with the decision', async () => {
    const invoke = jest.fn((_input: unknown, _config: unknown) =>
      Promise.resolve({ ticketId: 3, confirmed: true }),
    );

    const run = await serviceWith({ invoke }).resumeTicket('thread-8', 'yes');

    const [input, options] = invoke.mock.calls[0];
    expect(input).toBeInstanceOf(Command);
    expect((input as Command).resume).toBe('yes');
    expect(options).toMatchObject({
      configurable: { thread_id: 'thread-8' },
      runName: AGENT_RESUME_RUN_NAME,
    });
    expect(run.state).toMatchObject({ ticketId: 3, confirmed: true });
  });

  it('reports an unknown thread as null', async () => {
    const getState = jest.fn(() => Promise.resolve({ values: {}, tasks: [] }));

    await expect(serviceWith({ getState }).inspectThread('t')).resolves.toBeNull();
  });

  it('reports the stored state and the pending question', async () => {
    const question = { question: 'Confirm?' };
    const getState = jest.fn(() =>
      Promise.resolve({
        values: { threadId: 't' },
        tasks: [{ interrupts: [{ value: question }] }],
      }),
    );

    await expect(serviceWith({ getState }).inspectThread('t')).resolves.toEqual({
      state: { threadId: 't' },
      confirmation: question,
    });
  });

  it('sends only the new message to a thread with a saved ticket', async () => {
    const invoke = jest.fn((_input: unknown, _config: unknown) => Promise.resolve({ ticketId: 5 }));
    const thread = { state: { ticketId: 5 } as AgentStateType, confirmation: null };

    await serviceWith({ invoke }).sendMessage(thread, 't', 'The password is correct');

    expect(invoke.mock.calls[0][0]).toEqual({ userInput: 'The password is correct' });
    expect(invoke.mock.calls[0][1]).toMatchObject({ runName: AGENT_CHAT_RUN_NAME });
  });

  it('resets the ticket fields when a thread has no ticket (e.g. it was rejected)', async () => {
    const invoke = jest.fn((_input: unknown, _config: unknown) => Promise.resolve({ ticketId: 6 }));
    const thread = {
      state: { ticketId: null, confirmed: false } as AgentStateType,
      confirmation: null,
    };

    await serviceWith({ invoke }).sendMessage(thread, 't', 'Then delete my account');

    expect(invoke.mock.calls[0][0]).toMatchObject({
      userInput: 'Then delete my account',
      confirmed: null,
      ticketId: null,
    });
    expect(invoke.mock.calls[0][0]).not.toHaveProperty('messages');
  });
});
