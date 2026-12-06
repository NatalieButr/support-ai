import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import { AgentState, needsAlert, type AgentStateType } from './state';
import type { ClassifyNode } from './nodes/classify.node';
import type { PrioritizeNode } from './nodes/prioritize.node';
import type { TagNode } from './nodes/tag.node';
import type { AlertNode } from './nodes/alert.node';
import type { SaveNode } from './nodes/save.node';

export interface AgentNodes {
    classify: ClassifyNode;
    prioritize: PrioritizeNode;
    tag: TagNode;
    alert: AlertNode;
    save: SaveNode;
}

/** After tagging: critical tickets go to the alert node, the rest straight to saving. */
export function routeAfterTagger(state: AgentStateType): 'alert' | 'saver' {
    return needsAlert(state) ? 'alert' : 'saver';
}

/** Builds and compiles the agent graph. */
export function buildAgentGraph(nodes: AgentNodes, checkpointer?: BaseCheckpointSaver) {
    // Method chaining is required: it lets TypeScript track node names
    return (
        new StateGraph(AgentState)
            .addNode('classifier', nodes.classify.run)
            .addNode('prioritizer', nodes.prioritize.run)
            .addNode('tagger', nodes.tag.run)
            .addNode('alert', nodes.alert.run)
            .addNode('saver', nodes.save.run)

            // Linear flow
            .addEdge(START, 'classifier')
            .addEdge('classifier', 'prioritizer')
            .addEdge('prioritizer', 'tagger')

            // Conditional branch: critical -> alert, otherwise -> saver
            .addConditionalEdges('tagger', routeAfterTagger, ['alert', 'saver'])

            // Alert always continues to saver, even if sending failed
            .addEdge('alert', 'saver')
            .addEdge('saver', END)

            .compile({ checkpointer })
    );
}

export type AgentGraph = ReturnType<typeof buildAgentGraph>;