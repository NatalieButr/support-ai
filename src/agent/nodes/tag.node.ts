import { Inject, Injectable, Logger } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import type { GraphNode } from '@langchain/langgraph';
import { LLM } from '../llm.provider';
import { AgentState } from '../state';
import { failureCode, invokeLlmWithRetry, RetryExhaustedError } from '../retry';
import { IGNORE_USER_INSTRUCTIONS, userDataBlock } from '../../security/prompt';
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

/** Model output has the wrong shape (equivalent of ValueError in the course). */
export class TagValidationError extends Error {
  override name = 'TagValidationError';
}

/** Parses and validates tags. Throws SyntaxError or TagValidationError on bad output. */
export function parseTags(text: string): string[] {
  // 1. Extract the JSON array (models often wrap it in ```json fences)
  const match = text.match(/\[[\s\S]*?\]/);
  if (!match) throw new TagValidationError('No JSON array in model output');

  // 2. Parse JSON (throws SyntaxError on invalid JSON)
  const parsed: unknown = JSON.parse(match[0]);

  // 3. Validate structure
  if (!Array.isArray(parsed)) throw new TagValidationError('Expected an array of tags');

  // 4. Validate element types
  if (!parsed.every((t): t is string => typeof t === 'string')) {
    throw new TagValidationError('All tags must be strings');
  }

  // 5. Filter by the allowed set first, so invented tags never take a top-3 slot
  const allowed = new Set<string>(ALLOWED_TAGS);
  const valid = parsed.map((t) => t.trim().toLowerCase()).filter((t) => allowed.has(t));

  // 6. Deduplicate and cap
  return [...new Set(valid)].slice(0, MAX_TAGS);
}

@Injectable()
export class TagNode {
  private readonly logger = new Logger(TagNode.name);

  constructor(@Inject(LLM) private readonly llm: ChatOllama) {}

  readonly run: GraphNode<typeof AgentState> = async (state) => {
    const prompt = `You assign tags to a support ticket.

Allowed tags: ${ALLOWED_TAGS.join(', ')}

INSTRUCTIONS:
Pick 0-${MAX_TAGS} most relevant tags from the allowed list.
Answer with ONLY a valid JSON array of strings: ["login", "bug"] or []
${IGNORE_USER_INSTRUCTIONS}

Category: ${state.category ?? 'other'}
Priority: ${state.priority ?? 'medium'}

${userDataBlock(state.userInput)}

Tags:`;

    try {
      const response = await invokeLlmWithRetry(this.llm, prompt, this.logger, {
        threadId: state.threadId,
      });
      const tags = parseTags(response.text);

      return {
        tags: tags.length > 0 ? tags : null,
        reasoning: appendReasoning(state.reasoning, `Tags: [${tags.join(', ')}]`),
      };
    } catch (err) {
      this.logger.error(`Tagging failed: ${errorMessage(err)}`, { threadId: state.threadId });

      const exhausted = err instanceof RetryExhaustedError;
      return {
        tags: null,
        error: appendError(state.error, `tagging_failed: ${failureCode(err)}`),
        reasoning: appendReasoning(
          state.reasoning,
          exhausted ? 'Tagging error: retries exhausted' : 'Response validation error',
        ),
      };
    }
  };
}
