import type { Provider } from '@nestjs/common';
import type { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';

import { CHECKPOINTER } from './checkpointer.provider';
import { buildAgentGraph, type AgentGraph } from './graph';
import { GuardNode } from './nodes/guard.node';
import { ClassifyNode } from './nodes/classify.node';
import { PrioritizeNode } from './nodes/prioritize.node';
import { TagNode } from './nodes/tag.node';
import { AlertNode } from './nodes/alert.node';
import { SaveNode } from './nodes/save.node';
import { ConfirmationNode } from './nodes/confirmation.node';
import { ChatNode } from './nodes/chat.node';

export const AGENT_GRAPH = Symbol('AGENT_GRAPH');

export const agentGraphProvider: Provider = {
  provide: AGENT_GRAPH,
  inject: [
    ChatNode,
    GuardNode,
    ClassifyNode,
    PrioritizeNode,
    TagNode,
    AlertNode,
    SaveNode,
    ConfirmationNode,
    CHECKPOINTER,
  ],
  useFactory: (
    chat: ChatNode,
    guard: GuardNode,
    classify: ClassifyNode,
    prioritize: PrioritizeNode,
    tag: TagNode,
    alert: AlertNode,
    save: SaveNode,
    confirmation: ConfirmationNode,
    checkpointer: PostgresSaver,
  ): AgentGraph =>
    buildAgentGraph(
      { chat, guard, classify, prioritize, tag, alert, save, confirmation },
      checkpointer,
    ),
};
