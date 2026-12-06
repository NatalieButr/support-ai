import { Injectable, Logger } from '@nestjs/common';
import type { GraphNode } from '@langchain/langgraph';
import { AgentState } from '../state';
import { checkForInjection, sanitizeInput } from '../../security/sanitize';
import { appendError } from './node.utils';

/**
 * First node of the graph: sanitizes input and screens for prompt injection.
 * Runs once per ticket instead of repeating checks in every LLM node.
 */
@Injectable()
export class GuardNode {
  private readonly logger = new Logger(GuardNode.name);

  readonly run: GraphNode<typeof AgentState> = (state) => {
    // Defense in depth: the DTO sanitizes too, but scripts/tests may bypass HTTP
    const userInput = sanitizeInput(state.userInput);

    if (!checkForInjection(userInput)) {
      return { userInput };
    }

    // Log the thread only: never write suspicious user text to logs
    this.logger.warn(`Potential prompt injection detected (thread=${state.threadId})`);

    return {
      userInput,
      injectionDetected: true,
      category: 'other',
      priority: 'medium',
      error: appendError(state.error, 'potential_injection_detected'),
      reasoning: 'Potential prompt injection detected: LLM processing skipped',
    };
  };
}

/** Clean input goes to the LLM pipeline; flagged input is saved for manual review. */
export function routeAfterGuard(state: { injectionDetected: boolean }): 'classifier' | 'saver' {
  return state.injectionDetected ? 'saver' : 'classifier';
}
