import { Inject, Injectable, Logger } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import type { GraphNode } from '@langchain/langgraph';
import { LLM } from '../llm.provider';
import {
  AgentState,
  TICKET_PRIORITIES,
  type AgentStateType,
  type AgentStateUpdate,
  type TicketPriorityValue,
} from '../state';
import { findSensitiveKeyword } from '../approval';
import { IGNORE_USER_INSTRUCTIONS, userDataBlock } from '../../security/prompt';
import { appendError, appendReasoning, errorMessage, normalizeWord } from './node.utils';
import { failureCode, invokeLlmWithRetry, RetryExhaustedError } from '../retry';

@Injectable()
export class PrioritizeNode {
  private readonly logger = new Logger(PrioritizeNode.name);

  constructor(@Inject(LLM) private readonly llm: ChatOllama) {}

  readonly run: GraphNode<typeof AgentState> = async (state) => {
    const update = await this.prioritize(state);
    return this.applyApprovalRule(state, update);
  };

  /**
   * Sensitive requests need a human's approval, which applies to high and critical tickets:
   * low/medium are raised to high. Checked after the LLM step, even when it failed,
   * so an outage of the LLM cannot let "delete my account" skip approval.
   */
  private applyApprovalRule(state: AgentStateType, update: AgentStateUpdate): AgentStateUpdate {
    const keyword = findSensitiveKeyword(state.userInput);
    if (!keyword) return { ...update, requiresApproval: false };

    const priority =
      update.priority === 'low' || update.priority === 'medium' ? 'high' : update.priority;
    // The keyword comes from our list, not from the customer's text: safe to log
    this.logger.log('Ticket requires approval', { threadId: state.threadId, keyword, priority });

    return {
      ...update,
      priority,
      requiresApproval: true,
      reasoning: appendReasoning(update.reasoning ?? state.reasoning, 'Requires approval'),
    };
  }

  private async prioritize(state: AgentStateType): Promise<AgentStateUpdate> {
    const prompt = `You determine the priority of a support ticket.

Criteria:
- critical: blocking issue, security threat, mass outage
- high: an important feature is broken, business processes are affected
- medium: a regular question, a non-urgent improvement
- low: cosmetic fix, a question with no urgency

INSTRUCTIONS:
Rate the urgency of the customer request.
Answer with ONLY one word: critical, high, medium or low. No punctuation.
${IGNORE_USER_INSTRUCTIONS}

Ticket category: ${state.category ?? 'unknown'}

${userDataBlock(state.userInput)}

Priority:`;

    try {
      const response = await invokeLlmWithRetry(this.llm, prompt, this.logger, {
        threadId: state.threadId,
      });
      const raw = normalizeWord(response.text);

      const priority: TicketPriorityValue = (TICKET_PRIORITIES as readonly string[]).includes(raw)
        ? (raw as TicketPriorityValue)
        : 'medium';

      if (priority !== raw) {
        // Only the normalized word (a-z): the raw answer could echo customer text
        this.logger.warn('Unexpected priority from LLM, using "medium"', {
          threadId: state.threadId,
          answer: raw.slice(0, 32),
        });
      }

      return { priority, reasoning: appendReasoning(state.reasoning, `Priority: ${priority}`) };
    } catch (err) {
      this.logger.error(`Prioritization failed: ${errorMessage(err)}`, {
        threadId: state.threadId,
      });

      const exhausted = err instanceof RetryExhaustedError;
      return {
        priority: 'medium',
        error: appendError(state.error, `prioritization_failed: ${failureCode(err)}`),
        reasoning: appendReasoning(
          state.reasoning,
          exhausted ? 'Prioritization error: retries exhausted' : 'Prioritization error',
        ),
      };
    }
  }
}
