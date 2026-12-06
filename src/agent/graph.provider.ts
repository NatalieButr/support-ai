import type { Provider } from '@nestjs/common';
import { buildAgentGraph, type AgentGraph } from './graph';
import { ClassifyNode } from './nodes/classify.node';
import { PrioritizeNode } from './nodes/prioritize.node';
import { TagNode } from './nodes/tag.node';
import { AlertNode } from './nodes/alert.node';
import { SaveNode } from './nodes/save.node';

export const AGENT_GRAPH = Symbol('AGENT_GRAPH');

// Compiled once at startup and shared as a singleton (equivalent of get_agent_graph())
export const agentGraphProvider: Provider = {
    provide: AGENT_GRAPH,
    inject: [ClassifyNode, PrioritizeNode, TagNode, AlertNode, SaveNode],
    useFactory: (
        classify: ClassifyNode,
        prioritize: PrioritizeNode,
        tag: TagNode,
        alert: AlertNode,
        save: SaveNode,
    ): AgentGraph => buildAgentGraph({ classify, prioritize, tag, alert, save }),
};