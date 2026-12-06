import { Inject, Injectable, Logger } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import type { GraphNode } from '@langchain/langgraph';
import { LLM } from '../llm.provider';
import { AgentState } from '../state';
import { appendError, appendReasoning, errorMessage } from './node.utils';

export const ALLOWED_TAGS = [
  'login',
  'password',
  'access',
  'payment',
  'billing',
  'subscription',
  'refund',
  'bug',
  'error',
  'crash',
  'feature',
  'improvement',
  'ui',
  'ux',
  'api',
  'integration',
  'mobile',
  'web',
  'documentation',
] as const;

const MAX_TAGS = 3;

/** Extracts the first JSON array from the model output (handles ```json fences). */
function parseTags(text: string): string[] {
  const match = text.match(/\[[\s\S]*?\]/);
  if (!match) return [];

  const parsed: unknown = JSON.parse(match[0]);
  if (!Array.isArray(parsed)) return [];

  const allowed = new Set<string>(ALLOWED_TAGS);
  const tags = parsed
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim().toLowerCase())
    .filter((t) => allowed.has(t));

  // Deduplicate and cap the number of tags
  return [...new Set(tags)].slice(0, MAX_TAGS);
}

@Injectable()
export class TagNode {
  private readonly logger = new Logger(TagNode.name);

  constructor(@Inject(LLM) private readonly llm: ChatOllama) {}

  readonly run: GraphNode<typeof AgentState> = async (state) => {
    const prompt = `You assign tags to a support ticket.
Pick 0-${MAX_TAGS} most relevant tags from the list:

${ALLOWED_TAGS.join(', ')}

Category: ${state.category ?? 'other'}
Priority: ${state.priority ?? 'medium'}
Text: ${state.userInput}

Answer with ONLY a valid JSON array of strings: ["login", "bug"] or []

Tags:`;

    try {
      const response = await this.llm.invoke(prompt);
      const tags = parseTags(response.text);

      return {
        tags: tags.length > 0 ? tags : null,
        reasoning: appendReasoning(state.reasoning, `Tags: [${tags.join(', ')}]`),
      };
    } catch (err) {
      this.logger.warn(`Tagging failed: ${errorMessage(err)}`);
      return {
        tags: null,
        error: appendError(state.error, `tagging_failed: ${errorMessage(err)}`),
        reasoning: appendReasoning(state.reasoning, 'Tagging error'),
      };
    }
  };
}
