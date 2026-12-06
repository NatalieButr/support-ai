import type { Provider } from '@nestjs/common';
import type { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';

import { CHECKPOINTER } from './checkpointer.provider';
import { buildAgentGraph, type AgentGraph } from './graph';
import { ClassifyNode } from './nodes/classify.node';
import { PrioritizeNode } from './nodes/prioritize.node';
import { TagNode } from './nodes/tag.node';
import { AlertNode } from './nodes/alert.node';
import { SaveNode } from './nodes/save.node';

export const AGENT_GRAPH = Symbol('AGENT_GRAPH');

export const agentGraphProvider: Provider = {
    provide: AGENT_GRAPH,
    inject: [ClassifyNode, PrioritizeNode, TagNode, AlertNode, SaveNode, CHECKPOINTER],
    useFactory: (
        classify: ClassifyNode,
        prioritize: PrioritizeNode,
        tag: TagNode,
        alert: AlertNode,
        save: SaveNode,
        checkpointer: PostgresSaver,
    ): AgentGraph => buildAgentGraph({ classify, prioritize, tag, alert, save }, checkpointer),
};