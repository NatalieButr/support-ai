import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import { withNodeLogging } from './node-logging';
import { AgentState, needsAlert, needsConfirmation, type AgentStateType } from './state';
import { routeAfterGuard, type GuardNode } from './nodes/guard.node';
import type { ClassifyNode } from './nodes/classify.node';
import type { PrioritizeNode } from './nodes/prioritize.node';
import type { TagNode } from './nodes/tag.node';
import type { AlertNode } from './nodes/alert.node';
import type { SaveNode } from './nodes/save.node';
import type { ConfirmationNode } from './nodes/confirmation.node';
import type { ChatNode } from './nodes/chat.node';

export interface AgentNodes {
  chat: ChatNode;
  guard: GuardNode;
  classify: ClassifyNode;
  prioritize: PrioritizeNode;
  tag: TagNode;
  alert: AlertNode;
  save: SaveNode;
  confirmation: ConfirmationNode;
}

/**
 * After the chat reply: a goodbye closes the dialog; a follow-up to a saved ticket stops here
 * (re-running the pipeline would save a duplicate); a new ticket goes through the pipeline.
 */
export function routeAfterChat(state: AgentStateType): 'closed' | 'dialog_end' | 'guard' {
  if (state.dialogClosed) return 'closed';
  if (state.ticketId !== null) return 'dialog_end';
  return 'guard';
}

/**
 * After tagging: critical tickets and tickets awaiting approval notify the team first
 * (the alert node), the rest go straight to saving.
 */
export function routeAfterTagger(state: AgentStateType): 'alert' | 'saver' {
  return needsAlert(state) || needsConfirmation(state) ? 'alert' : 'saver';
}

/** After the alert: approval tickets (high or critical) wait for a human, the rest are saved. */
export function routeAfterAlert(state: AgentStateType): 'confirmation' | 'saver' {
  return needsConfirmation(state) ? 'confirmation' : 'saver';
}

/** After the decision: rejected tickets are not saved. */
export function routeAfterConfirmation(state: AgentStateType): 'saver' | 'rejected' {
  return state.confirmed === false ? 'rejected' : 'saver';
}

/** End of a rejected ticket: nothing is saved, the run is marked done. */
const rejectedNode = () => ({ done: true });

// Ends of a chat-only run: the reply is already in the state (dialogClosed set by the chat node)
const dialogEndNode = () => ({});
const closedNode = () => ({});

/** Builds and compiles the agent graph. */
export function buildAgentGraph(nodes: AgentNodes, checkpointer?: BaseCheckpointSaver) {
  // Method chaining is required: it lets TypeScript track node names
  return (
    new StateGraph(AgentState)
      .addNode('chat', withNodeLogging('chat', nodes.chat.run))
      .addNode('dialog_end', withNodeLogging('dialog_end', dialogEndNode))
      .addNode('closed', withNodeLogging('closed', closedNode))
      .addNode('guard', withNodeLogging('guard', nodes.guard.run))
      .addNode('classifier', withNodeLogging('classifier', nodes.classify.run))
      .addNode('prioritizer', withNodeLogging('prioritizer', nodes.prioritize.run))
      .addNode('tagger', withNodeLogging('tagger', nodes.tag.run))
      .addNode('alert', withNodeLogging('alert', nodes.alert.run))
      .addNode('saver', withNodeLogging('saver', nodes.save.run))
      .addNode('confirmation', withNodeLogging('confirmation', nodes.confirmation.run))
      .addNode('rejected', withNodeLogging('rejected', rejectedNode))

      // Every message is answered first and added to the history
      .addEdge(START, 'chat')
      .addConditionalEdges('chat', routeAfterChat, ['closed', 'dialog_end', 'guard'])
      .addEdge('dialog_end', END)
      .addEdge('closed', END)

      // New ticket: security screening first, injection skips the LLM nodes
      .addConditionalEdges('guard', routeAfterGuard, ['classifier', 'saver'])

      // Linear flow
      .addEdge('classifier', 'prioritizer')
      .addEdge('prioritizer', 'tagger')

      // Critical or awaiting approval -> alert, otherwise -> saver
      .addConditionalEdges('tagger', routeAfterTagger, ['alert', 'saver'])

      // Order: notify the team, then ask a human, then save (only if approved).
      // A failed alert does not block the flow
      .addConditionalEdges('alert', routeAfterAlert, ['confirmation', 'saver'])
      .addConditionalEdges('confirmation', routeAfterConfirmation, ['saver', 'rejected'])

      .addEdge('saver', END)
      .addEdge('rejected', END)

      .compile({ checkpointer })
  );
}

export type AgentGraph = ReturnType<typeof buildAgentGraph>;
