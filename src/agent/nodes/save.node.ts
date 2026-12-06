import { Injectable, Logger } from '@nestjs/common';
import type { GraphNode } from '@langchain/langgraph';
import { PrismaService } from '../../db/prisma.service';
import { AgentState } from '../state';
import { appendError, appendReasoning, errorMessage } from './node.utils';

@Injectable()
export class SaveNode {
  private readonly logger = new Logger(SaveNode.name);

  constructor(private readonly prisma: PrismaService) {}

  readonly run: GraphNode<typeof AgentState> = async (state) => {
    // Critical and human-approved tickets go straight into work
    const status =
      state.priority === 'critical' || (state.requiresApproval && state.confirmed === true)
        ? 'in_progress'
        : 'new';

    try {
      // Nested writes run in a single implicit transaction
      const ticket = await this.prisma.ticket.create({
        data: {
          threadId: state.threadId,
          userInput: state.userInput,
          category: state.category,
          priority: state.priority ?? 'medium',
          tags: state.tags ?? [],
          status,
          history: {
            create: [
              { eventType: 'created' },
              { eventType: 'agent_processed', newValue: state.reasoning },
            ],
          },
        },
        select: { id: true },
      });

      return {
        ticketId: ticket.id,
        done: true,
        reasoning: appendReasoning(state.reasoning, `Saved to DB (id=${ticket.id})`),
      };
    } catch (err) {
      // Log details server-side only; state keeps a short error code
      this.logger.error(`Saving ticket failed: ${errorMessage(err)}`, { threadId: state.threadId });
      return {
        done: true,
        error: appendError(state.error, 'save_failed'),
        reasoning: appendReasoning(state.reasoning, 'Saving error'),
      };
    }
  };
}
