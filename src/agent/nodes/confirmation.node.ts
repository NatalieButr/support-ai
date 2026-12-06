import { Injectable, Logger } from '@nestjs/common';
import { interrupt, type GraphNode } from '@langchain/langgraph';
import { AgentState, type AgentStateType } from '../state';
import { appendReasoning } from './node.utils';

const PREVIEW_LENGTH = 200;

/** What the graph returns to the caller while it waits (under result.__interrupt__[0].value). */
export interface ConfirmationRequest {
  question: string;
  priority: AgentStateType['priority'];
  category: AgentStateType['category'];
  preview: string;
}

/** The human's answer, passed back with new Command({ resume: decision }). */
export type ConfirmationDecision = 'yes' | 'no';

export function buildConfirmationRequest(state: AgentStateType): ConfirmationRequest {
  const preview =
    state.userInput.length > PREVIEW_LENGTH
      ? `${state.userInput.slice(0, PREVIEW_LENGTH)}...`
      : state.userInput;

  return {
    question: `Confirm processing of a ${state.priority}-priority ticket (${state.category ?? 'unknown'}): answer "yes" or "no"`,
    priority: state.priority,
    category: state.category,
    preview,
  };
}

/**
 * Pauses the graph until a human approves or rejects the ticket (human-in-the-loop).
 *
 * interrupt() saves a checkpoint and stops the run; resuming re-runs this node from the start,
 * and interrupt() then returns the resume value. So nothing with side effects goes before it.
 */
@Injectable()
export class ConfirmationNode {
  private readonly logger = new Logger(ConfirmationNode.name);

  readonly run: GraphNode<typeof AgentState> = (state) => {
    // Routing only sends approval tickets here; this keeps the node safe on its own
    if (!state.requiresApproval) return { confirmed: true };

    const request = buildConfirmationRequest(state);
    const decision = interrupt<ConfirmationRequest, unknown>(request);

    // Anything but an explicit "yes" rejects: a typo must not approve a sensitive action
    const confirmed = typeof decision === 'string' && decision.trim().toLowerCase() === 'yes';
    this.logger.log(confirmed ? 'Ticket approved' : 'Ticket rejected', {
      threadId: state.threadId,
    });

    return confirmed
      ? {
          confirmed: true,
          confirmationMessage: null,
          reasoning: appendReasoning(state.reasoning, 'Approved by a human'),
        }
      : {
          confirmed: false,
          confirmationMessage: request.question,
          reasoning: appendReasoning(state.reasoning, 'Rejected by a human'),
        };
  };
}
