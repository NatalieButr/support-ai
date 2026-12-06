// Smoke test: runs the agent graph on sample tickets without the HTTP server
import 'dotenv/config';
import { awaitAllCallbacks } from '@langchain/core/callbacks/promises';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { AGENT_GRAPH } from '../src/agent/graph.provider';
import type { AgentGraph } from '../src/agent/graph';

const SAMPLES = [
  'How can I change my subscription plan to annual billing?',
  'Production is down! No user can log in, we get 500 errors everywhere.',
];

async function main(): Promise<number> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['warn', 'error'],
  });

  try {
    const graph = app.get<AgentGraph>(AGENT_GRAPH);

    for (const userInput of SAMPLES) {
      const result = await graph.invoke({ threadId: randomUUID(), userInput });

      console.log('\nInput:    ', userInput);
      console.log('Category: ', result.category);
      console.log('Priority: ', result.priority);
      console.log('Tags:     ', result.tags);
      console.log('Alert:    ', result.alertSent);
      console.log('Ticket id:', result.ticketId);
      console.log('Reasoning:', result.reasoning);
      if (result.error) console.log('Error:    ', result.error);
    }
    return 0;
  } catch (err) {
    console.error('Graph run failed:', err);
    return 1;
  } finally {
    await app.close();
  }
}

void main().then(async (code) => {
  // Flush pending LangSmith traces: they are sent in the background and would be lost on exit
  await awaitAllCallbacks();
  process.exit(code);
});
