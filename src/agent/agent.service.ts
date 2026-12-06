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
export const AGENT_CHAT_RUN_NAME = 'chat-message';

/** Outcome of a graph run: finished, or paused at the confirmation node. */
export interface AgentRun {
  state: AgentStateType;
  /** Set when the graph waits for a human decision (the ticket is not saved yet). */
  confirmation: ConfirmationRequest | null;
}

/** A thread's last checkpoint: its state and the pending question, if it waits for a human. */
export interface ThreadInfo {
  state: AgentStateType;
  confirmation: ConfirmationRequest | null;
}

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

  /** Reads the thread's last checkpoint; null when the thread was never started. */
  async inspectThread(threadId: string): Promise<ThreadInfo | null> {
    const snapshot = await this.graph.getState({ configurable: { thread_id: threadId } });
    // No checkpoint at all: getState returns empty values
    if (!Object.keys(snapshot.values ?? {}).length) return null;
    return {
      state: snapshot.values as AgentStateType,
      confirmation:
        (snapshot.tasks.flatMap((task) => task.interrupts)[0]?.value as ConfirmationRequest) ??
        null,
    };
  }

  /**
   * Adds a message to an existing dialog. The history comes from the checkpoint; the chat node
   * appends the new turn. A saved ticket only gets a reply; a thread without a ticket (rejected
   * earlier) starts a fresh pipeline, so stale results like confirmed=false cannot leak into it.
   */
  async sendMessage(thread: ThreadInfo, threadId: string, content: string): Promise<AgentRun> {
    const input =
      thread.state.ticketId === null
        ? createInitialState(threadId, content)
        : { userInput: content };
    const result = await this.graph.invoke(input, this.runConfig(threadId, AGENT_CHAT_RUN_NAME));
    return this.toRun(threadId, result);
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
