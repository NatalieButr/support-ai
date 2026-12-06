import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Command, INTERRUPT, isInterrupted } from '@langchain/langgraph';
import type { Env } from '../config/env.schema';
import { AGENT_GRAPH } from './graph.provider';
import type { AgentGraph } from './graph';
import { createInitialState, type AgentStateType } from './state';
import type { ConfirmationDecision, ConfirmationRequest } from './nodes/confirmation.node';

/** Name of the root trace in LangSmith (instead of the generic "LangGraph"). */
export const AGENT_RUN_NAME = 'process-ticket';
export const AGENT_RESUME_RUN_NAME = 'confirm-ticket';

/** Outcome of a graph run: finished, or paused at the confirmation node. */
export interface AgentRun {
  state: AgentStateType;
  /** Set when the graph waits for a human decision (the ticket is not saved yet). */
  confirmation: ConfirmationRequest | null;
}

/** Whether a thread can be resumed: unknown, finished, or waiting for a decision. */
export type ConfirmationStatus = 'unknown_thread' | 'not_pending' | 'pending';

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

  async processTicket(threadId: string, userInput: string): Promise<AgentRun> {
    const result = await this.graph.invoke(
      createInitialState(threadId, userInput),
      this.runConfig(threadId, AGENT_RUN_NAME),
    );
    return this.toRun(threadId, result);
  }

  /** Checks the thread's last checkpoint for a pending interrupt. */
  async confirmationStatus(threadId: string): Promise<ConfirmationStatus> {
    const snapshot = await this.graph.getState({ configurable: { thread_id: threadId } });
    if (snapshot.tasks.some((task) => task.interrupts.length > 0)) return 'pending';
    // No checkpoint at all: getState returns empty values
    return Object.keys(snapshot.values ?? {}).length ? 'not_pending' : 'unknown_thread';
  }

  /** Continues a paused run with the human's decision (resumes the confirmation node). */
  async resumeTicket(threadId: string, decision: ConfirmationDecision): Promise<AgentRun> {
    const result = await this.graph.invoke(
      new Command({ resume: decision }),
      this.runConfig(threadId, AGENT_RESUME_RUN_NAME),
    );
    return this.toRun(threadId, result);
  }

  // Trace fields for LangSmith: find a ticket's runs by thread_id, filter by environment
  private runConfig(threadId: string, runName: string) {
    return {
      configurable: { thread_id: threadId },
      runName,
      tags: [`env:${this.appEnv}`],
      metadata: { thread_id: threadId, app_env: this.appEnv },
    };
  }

  private toRun(threadId: string, result: AgentStateType): AgentRun {
    if (isInterrupted<ConfirmationRequest>(result)) {
      return { state: result, confirmation: result[INTERRUPT][0]?.value ?? null };
    }
    if (result.error) {
      this.logger.warn(`Agent finished with errors (thread=${threadId}): ${result.error}`);
    }
    return { state: result, confirmation: null };
  }
}
