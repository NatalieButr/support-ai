import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import { Command, INTERRUPT } from '@langchain/langgraph';
import type { Env } from '../config/env.schema';
import type { AgentGraph } from './graph';
import { AGENT_RESUME_RUN_NAME, AGENT_RUN_NAME, AgentService } from './agent.service';

const config = { get: () => 'prod' } as unknown as ConfigService<Env, true>;

function serviceWith(graph: Partial<Record<'invoke' | 'getState', unknown>>) {
  return new AgentService(graph as unknown as AgentGraph, config);
}

describe('AgentService', () => {
  it('runs the graph on the ticket thread with LangSmith trace fields', async () => {
    const invoke = jest.fn((_input: unknown, _config: unknown) =>
      Promise.resolve({ ticketId: 1, error: null }),
    );

    const run = await serviceWith({ invoke }).processTicket('thread-7', 'Не могу войти');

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

    const run = await serviceWith({ invoke }).processTicket('thread-8', 'Верните деньги');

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

  it.each([
    ['pending', { values: { threadId: 't' }, tasks: [{ interrupts: [{ value: 'q' }] }] }],
    ['not_pending', { values: { threadId: 't', done: true }, tasks: [] }],
    ['unknown_thread', { values: {}, tasks: [] }],
  ])('reports %s from the last checkpoint', async (status, snapshot) => {
    const getState = jest.fn(() => Promise.resolve(snapshot));

    await expect(serviceWith({ getState }).confirmationStatus('t')).resolves.toBe(status);
  });
});
