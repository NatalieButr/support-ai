import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { AGENT_GRAPH } from './graph.provider';
import type { AgentGraph } from './graph';
import { createInitialState, type AgentStateType } from './state';

/** Name of the root trace in LangSmith (instead of the generic "LangGraph"). */
export const AGENT_RUN_NAME = 'process-ticket';

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly appEnv: Env['APP_ENV'];

  constructor(
    @Inject(AGENT_GRAPH) private readonly graph: AgentGraph,
    config: ConfigService<Env, true>,
  ) {
    this.appEnv = config.get('APP_ENV', { infer: true });
  }

  async processTicket(threadId: string, userInput: string): Promise<AgentStateType> {
    const result = await this.graph.invoke(createInitialState(threadId, userInput), {
      configurable: { thread_id: threadId },
      // Trace fields for LangSmith: find a ticket's run by thread_id, filter by environment
      runName: AGENT_RUN_NAME,
      tags: [`env:${this.appEnv}`],
      metadata: { thread_id: threadId, app_env: this.appEnv },
    });

    if (result.error) {
      this.logger.warn(`Agent finished with errors (thread=${threadId}): ${result.error}`);
    }

    return result;
  }
}
