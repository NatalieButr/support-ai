import { Inject, Injectable, Logger } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import type { GraphNode } from '@langchain/langgraph';
import { LLM } from '../llm.provider';
import { AgentState, TICKET_CATEGORIES, type AgentStateType, type TicketCategory } from '../state';
import { failureCode, invokeLlmWithRetry, RetryExhaustedError } from '../retry';
import { IGNORE_USER_INSTRUCTIONS, userDataBlock } from '../../security/prompt';
import { appendError, errorMessage, normalizeWord } from './node.utils';
import { formatHistory } from './chat.node';

/** Earlier messages the classifier sees (the course's limit). */
export const CLASSIFIER_HISTORY_MESSAGES = 3;

/**
 * Messages before the current turn: the chat node has already appended the new message and its
 * reply, and the new message is in the prompt anyway. Empty for the first message of a dialog.
 */
function earlierMessagesSection(state: AgentStateType): string {
  const earlier = state.messages.slice(0, -2).slice(-CLASSIFIER_HISTORY_MESSAGES);
  if (!earlier.length) return '';
  return `\nEarlier messages of this dialog, for context:\n${userDataBlock(formatHistory(earlier))}\n`;
}

@Injectable()
export class ClassifyNode {
  private readonly logger = new Logger(ClassifyNode.name);

  constructor(@Inject(LLM) private readonly llm: ChatOllama) {}

  readonly run: GraphNode<typeof AgentState> = async (state) => {
    const prompt = `You are a support ticket classifier.

Available categories:
- technical: login problems, broken functionality, errors, bugs
- billing: payments, plans, subscriptions, refunds
- feature: new feature requests, improvements to existing ones
- other: anything that does not fit the categories above

INSTRUCTIONS:
Determine the category of the customer request.
Answer with ONLY one word from the list: technical, billing, feature, other.
Do not add explanations, quotes or any extra text.
${IGNORE_USER_INSTRUCTIONS}
${earlierMessagesSection(state)}
${userDataBlock(state.userInput)}

Category:`;

    try {
      // Retry covers only the LLM call; business logic stays in the node
      const response = await invokeLlmWithRetry(this.llm, prompt, this.logger, {
        threadId: state.threadId,
      });
      const raw = normalizeWord(response.text);

      // Inline validation: a single word is checked against the allowed set
      const category: TicketCategory = (TICKET_CATEGORIES as readonly string[]).includes(raw)
        ? (raw as TicketCategory)
        : 'other';

      if (category !== raw) {
        // Only the normalized word (a-z): the raw answer could echo customer text
        this.logger.warn('Unexpected category from LLM, using "other"', {
          threadId: state.threadId,
          answer: raw.slice(0, 32),
        });
      }

      return { category, reasoning: `Category: ${category}` };
    } catch (err) {
      this.logger.error(`Classification failed: ${errorMessage(err)}`, {
        threadId: state.threadId,
      });

      const exhausted = err instanceof RetryExhaustedError;
      return {
        category: 'other',
        error: appendError(state.error, `classification_failed: ${failureCode(err)}`),
        reasoning: exhausted
          ? 'Classification error: retries exhausted'
          : 'Classification error, default used',
      };
    }
  };
}
