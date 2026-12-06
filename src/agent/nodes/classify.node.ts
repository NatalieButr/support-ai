import { Inject, Injectable, Logger } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import type { GraphNode } from '@langchain/langgraph';
import { LLM } from '../llm.provider';
import { AgentState, TICKET_CATEGORIES, type TicketCategory } from '../state';
import { appendError, errorMessage, normalizeWord } from './node.utils';

@Injectable()
export class ClassifyNode {
  private readonly logger = new Logger(ClassifyNode.name);

  constructor(@Inject(LLM) private readonly llm: ChatOllama) {}

  // Arrow function keeps `this` bound when passed to graph.addNode()
  readonly run: GraphNode<typeof AgentState> = async (state) => {
    const prompt = `You are a support ticket classifier.
Determine the category of the user's request.

Available categories:
- technical: login problems, broken functionality, errors, bugs
- billing: payments, plans, subscriptions, refunds
- feature: new feature requests, improvements to existing ones
- other: anything that does not fit the categories above

Answer with ONLY one word from the list: technical, billing, feature, other.
Do not add explanations, quotes or any extra text.

User request:
${state.userInput}

Category:`;

    try {
      const response = await this.llm.invoke(prompt);
      const raw = normalizeWord(response.text);

      // Fall back to "other" if the model returned something unexpected
      const category: TicketCategory = (TICKET_CATEGORIES as readonly string[]).includes(raw)
        ? (raw as TicketCategory)
        : 'other';

      return { category, reasoning: `Category: ${category}` };
    } catch (err) {
      this.logger.warn(`Classification failed: ${errorMessage(err)}`);
      return {
        category: 'other',
        error: appendError(state.error, `classification_failed: ${errorMessage(err)}`),
        reasoning: 'Classification error, default used',
      };
    }
  };
}
