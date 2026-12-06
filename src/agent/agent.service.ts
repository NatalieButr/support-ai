import { Inject, Injectable, Logger } from '@nestjs/common';
import { AGENT_GRAPH } from './graph.provider';
import type { AgentGraph } from './graph';
import { createInitialState, type AgentStateType } from './state';

@Injectable()
export class AgentService {
    private readonly logger = new Logger(AgentService.name);

    constructor(@Inject(AGENT_GRAPH) private readonly graph: AgentGraph) {}

    async processTicket(threadId: string, userInput: string): Promise<AgentStateType> {
        const result = await this.graph.invoke(createInitialState(threadId, userInput), {
            configurable: { thread_id: threadId },
        });

        if (result.error) {
            this.logger.warn(`Agent finished with errors (thread=${threadId}): ${result.error}`);
        }

        return result;
    }
}