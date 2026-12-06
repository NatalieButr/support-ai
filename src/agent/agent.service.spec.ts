import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import type { AgentGraph } from './graph';
import { AGENT_RUN_NAME, AgentService } from './agent.service';

describe('AgentService.processTicket', () => {
  it('runs the graph on the ticket thread with LangSmith trace fields', async () => {
    const invoke = jest.fn((_input: unknown, _config: unknown) =>
      Promise.resolve({ ticketId: 1, error: null }),
    );
    const config = { get: () => 'prod' } as unknown as ConfigService<Env, true>;
    const service = new AgentService({ invoke } as unknown as AgentGraph, config);

    await service.processTicket('thread-7', 'Не могу войти');

    expect(invoke.mock.calls[0][1]).toEqual({
      configurable: { thread_id: 'thread-7' },
      runName: AGENT_RUN_NAME,
      tags: ['env:prod'],
      metadata: { thread_id: 'thread-7', app_env: 'prod' },
    });
  });
});
