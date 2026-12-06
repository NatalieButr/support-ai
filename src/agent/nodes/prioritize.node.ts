import { Inject, Injectable, Logger } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import type { GraphNode } from '@langchain/langgraph';
import { LLM } from '../llm.provider';
import { AgentState, TICKET_PRIORITIES, type TicketPriorityValue } from '../state';
import { IGNORE_USER_INSTRUCTIONS, userDataBlock } from '../../security/prompt';
import { appendError, appendReasoning, errorMessage, normalizeWord } from './node.utils';
import { failureCode, invokeLlmWithRetry, RetryExhaustedError } from '../retry';

@Injectable()
export class PrioritizeNode {
  private readonly logger = new Logger(PrioritizeNode.name);

  constructor(@Inject(LLM) private readonly llm: ChatOllama) {}

  readonly run: GraphNode<typeof AgentState> = async (state) => {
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
  };
}
