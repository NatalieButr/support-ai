import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { llmProvider } from './llm.provider';
import { checkpointerProvider, CheckpointerLifecycle } from './checkpointer.provider';
import { GuardNode } from './nodes/guard.node';
import { ClassifyNode } from './nodes/classify.node';
import { PrioritizeNode } from './nodes/prioritize.node';
import { TagNode } from './nodes/tag.node';
import { AlertNode } from './nodes/alert.node';
import { SaveNode } from './nodes/save.node';
import { ConfirmationNode } from './nodes/confirmation.node';
import { ChatNode } from './nodes/chat.node';
import { agentGraphProvider } from './graph.provider';
import { AgentService } from './agent.service';

@Module({
  imports: [NotificationsModule],
  providers: [
    llmProvider,
    checkpointerProvider,
    CheckpointerLifecycle,
    GuardNode,
    ClassifyNode,
    PrioritizeNode,
    TagNode,
    AlertNode,
    SaveNode,
    ConfirmationNode,
    ChatNode,
    agentGraphProvider,
    AgentService,
  ],
  exports: [llmProvider, agentGraphProvider, AgentService],
})
export class AgentModule {}
