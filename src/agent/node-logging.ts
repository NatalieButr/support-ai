import { Logger } from '@nestjs/common';
import { isGraphInterrupt, type GraphNode } from '@langchain/langgraph';
import type { AgentState, AgentStateUpdate } from './state';
import { errorMessage } from './nodes/node.utils';

type AgentNode = GraphNode<typeof AgentState>;

const logger = new Logger('AgentGraph');

// Result fields worth logging. userInput and reasoning are left out: they may contain customer text
const RESULT_FIELDS = [
  'category',
  'priority',
  'tags',
  'injectionDetected',
  'alertSent',
  'requiresApproval',
  'confirmed',
  'dialogClosed',
  'ticketId',
  'error',
] as const;

function summarize(update: unknown): Record<string, unknown> {
  if (!update || typeof update !== 'object') return {};
  const fields = update as AgentStateUpdate;
  return Object.fromEntries(
    RESULT_FIELDS.filter((key) => fields[key] !== undefined).map((key) => [key, fields[key]]),
  );
}

const elapsedMs = (start: number) => Math.round((performance.now() - start) * 100) / 100;

/**
 * Wraps a graph node with timing and structured logs (the course adds this to every node by hand).
 * - debug: node started
 * - log:   node finished, with elapsed time and the fields it produced
 * - warn:  node finished but added an error (a fallback was used)
 * - log:   node paused by interrupt() (waits for a human); not a failure
 * - error: node threw; the error is rethrown unchanged
 */
export function withNodeLogging(name: string, run: AgentNode): AgentNode {
  return async (state, config) => {
    const { threadId } = state;
    const start = performance.now();
    logger.debug(`Node started: ${name}`, { threadId, node: name });

    try {
      const update = await run(state, config);
      const result = summarize(update);
      const params = { threadId, node: name, elapsedMs: elapsedMs(start), ...result };

      // Nodes append to state.error, so a changed value means this node fell back to defaults
      if (typeof result.error === 'string' && result.error !== state.error) {
        logger.warn(`Node finished with error: ${name}`, params);
      } else {
        logger.log(`Node finished: ${name}`, params);
      }
      return update;
    } catch (err) {
      // interrupt() works by throwing: LangGraph catches it and saves a checkpoint
      if (isGraphInterrupt(err)) {
        logger.log(`Node interrupted: ${name} (waiting for a human)`, {
          threadId,
          node: name,
          elapsedMs: elapsedMs(start),
        });
        throw err;
      }
      logger.error(
        `Node failed: ${name}: ${errorMessage(err)}`,
        err instanceof Error ? err.stack : undefined,
        { threadId, node: name, elapsedMs: elapsedMs(start) },
      );
      throw err;
    }
  };
}
