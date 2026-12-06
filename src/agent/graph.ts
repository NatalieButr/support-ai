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

export interface AgentNodes {
  guard: GuardNode;
  classify: ClassifyNode;
  prioritize: PrioritizeNode;
  tag: TagNode;
  alert: AlertNode;
  save: SaveNode;
  confirmation: ConfirmationNode;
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

/** Builds and compiles the agent graph. */
export function buildAgentGraph(nodes: AgentNodes, checkpointer?: BaseCheckpointSaver) {
  // Method chaining is required: it lets TypeScript track node names
  return (
    new StateGraph(AgentState)
      .addNode('guard', withNodeLogging('guard', nodes.guard.run))
      .addNode('classifier', withNodeLogging('classifier', nodes.classify.run))
      .addNode('prioritizer', withNodeLogging('prioritizer', nodes.prioritize.run))
      .addNode('tagger', withNodeLogging('tagger', nodes.tag.run))
      .addNode('alert', withNodeLogging('alert', nodes.alert.run))
      .addNode('saver', withNodeLogging('saver', nodes.save.run))
      .addNode('confirmation', withNodeLogging('confirmation', nodes.confirmation.run))
      .addNode('rejected', withNodeLogging('rejected', rejectedNode))

      // Security screening first: injection skips the LLM entirely
      .addEdge(START, 'guard')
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
