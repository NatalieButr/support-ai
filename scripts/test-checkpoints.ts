// Checkpoint tests: dialog recovery after a restart, persistence, crash recovery, thread isolation
// Run: npm run checkpoints:test (needs Postgres and Ollama; writes test tickets to the DB)
import 'dotenv/config';
import { awaitAllCallbacks } from '@langchain/core/callbacks/promises';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import type { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { AppModule } from '../src/app.module';
import { AGENT_GRAPH } from '../src/agent/graph.provider';
import { CHECKPOINTER } from '../src/agent/checkpointer.provider';
import type { AgentGraph } from '../src/agent/graph';
import { createInitialState } from '../src/agent/state';

interface Ctx {
  graph: AgentGraph;
  saver: PostgresSaver;
}

const threadConfig = (threadId: string) => ({ configurable: { thread_id: threadId } });

// Unique ids so repeated runs do not mix with old checkpoints
const uniqueThreadId = (name: string) => `test_${name}_${Date.now()}`;

async function countCheckpoints(saver: PostgresSaver, threadId: string): Promise<number> {
  let count = 0;
  for await (const _checkpoint of saver.list(threadConfig(threadId))) count++;
  return count;
}

const createContext = () =>
  NestFactory.createApplicationContext(AppModule, { logger: ['warn', 'error'] });

const contextOf = (app: INestApplicationContext): Ctx => ({
  graph: app.get<AgentGraph>(AGENT_GRAPH),
  saver: app.get<PostgresSaver>(CHECKPOINTER),
});

/** A dialog survives a restart: the history is read back from Postgres by a new app instance. */
async function testDialogRecovery(): Promise<boolean> {
  const threadId = uniqueThreadId('dialog');
  const config = threadConfig(threadId);

  console.log('📌 Run 1: start the dialog');
  const app1 = await createContext();
  try {
    const first = await contextOf(app1).graph.invoke(
      createInitialState(threadId, 'Hi, login does not work'),
      config,
    );
    console.log(`✅ Reply: ${first.lastResponse?.slice(0, 60) ?? 'none'}...`);
    console.log(`✅ Messages in history: ${first.messages.length}, ticketId=${first.ticketId}`);
  } finally {
    await app1.close(); // closes the checkpointer pool: nothing is left in memory
  }

  console.log('🔄 Restart: new app instance');
  const app2 = await createContext();
  try {
    const { graph } = contextOf(app2);
    const snapshot = await graph.getState(config);
    const restored = snapshot.values.messages?.length ?? 0;
    if (!restored) {
      console.log('❌ History not found in the checkpointer');
      return false;
    }
    console.log(`✅ History restored: ${restored} messages`);

    console.log('📌 Run 2: continue the dialog');
    // Only the new message: the rest of the state comes from the checkpoint
    const second = await graph.invoke({ userInput: 'I get error 401' }, config);
    console.log(`✅ Reply: ${second.lastResponse?.slice(0, 60) ?? 'none'}...`);
    console.log(`✅ Messages in history: ${second.messages.length}, ticketId=${second.ticketId}`);

    return (
      second.messages.length === restored + 2 &&
      second.messages[0].content === 'Hi, login does not work' &&
      second.ticketId === snapshot.values.ticketId
    );
  } finally {
    await app2.close();
  }
}

async function testPersistence({ graph, saver }: Ctx): Promise<boolean> {
  const threadId = uniqueThreadId('persist');
  const config = threadConfig(threadId);

  const result = await graph.invoke(
    createInitialState(threadId, 'Test ticket to verify checkpoint persistence'),
    config,
  );
  console.log(`✅ First run finished: priority=${result.priority}, done=${result.done}`);

  // Read the latest checkpoint directly through the saver API
  const tuple = await saver.getTuple(config);
  if (!tuple) {
    console.log('❌ No checkpoint found in DB');
    return false;
  }
  const saved = tuple.checkpoint.channel_values as Record<string, unknown>;
  console.log('✅ Checkpoint found in DB');
  console.log(
    `   • checkpoint_id=${String(tuple.config.configurable?.checkpoint_id).slice(0, 8)}...`,
  );
  console.log(`   • priority=${String(saved.priority ?? 'N/A')}`);
  console.log(`✅ Total checkpoints for thread: ${await countCheckpoints(saver, threadId)}`);

  // Restore state without re-running the graph (no LLM calls, no duplicate ticket)
  const snapshot = await graph.getState(config);
  console.log(
    `✅ Restored state: priority=${snapshot.values.priority}, done=${snapshot.values.done}, next=[${snapshot.next.join(', ')}]`,
  );

  return snapshot.values.done === true && snapshot.values.priority === result.priority;
}

async function testCrashRecovery({ graph }: Ctx): Promise<boolean> {
  const threadId = uniqueThreadId('recovery');
  const config = threadConfig(threadId);

  // Simulate a crash: stop right before the saver node
  const partial = await graph.invoke(
    createInitialState(threadId, 'Please add dark mode to the dashboard'),
    { ...config, interruptBefore: ['saver'] },
  );
  const before = await graph.getState(config);
  console.log(
    `✅ Stopped before saver: category=${partial.category}, ticketId=${partial.ticketId}, next=[${before.next.join(', ')}]`,
  );

  // Resume from the last checkpoint: null input means "continue, do not restart"
  const resumed = await graph.invoke(null, config);
  console.log(
    `✅ Resumed: category=${resumed.category}, ticketId=${resumed.ticketId}, done=${resumed.done}`,
  );

  // Category must come from the checkpoint, not from a new classification run
  return (
    before.next.includes('saver') &&
    resumed.done === true &&
    resumed.ticketId !== null &&
    resumed.category === partial.category
  );
}

async function testIsolation({ graph, saver }: Ctx): Promise<boolean> {
  const threadA = uniqueThreadId('isolation_a');
  const threadB = uniqueThreadId('isolation_b');

  await graph.invoke(
    createInitialState(threadA, 'I was charged twice for my subscription'),
    threadConfig(threadA),
  );
  await graph.invoke(
    createInitialState(threadB, 'The login page shows error 500'),
    threadConfig(threadB),
  );

  const [stateA, stateB] = await Promise.all([
    graph.getState(threadConfig(threadA)),
    graph.getState(threadConfig(threadB)),
  ]);
  const [countA, countB] = await Promise.all([
    countCheckpoints(saver, threadA),
    countCheckpoints(saver, threadB),
  ]);

  console.log(`✅ thread A: ${countA} checkpoints, category=${stateA.values.category}`);
  console.log(`✅ thread B: ${countB} checkpoints, category=${stateB.values.category}`);

  // Each thread must keep its own input
  return (
    countA > 0 &&
    countB > 0 &&
    stateA.values.userInput !== stateB.values.userInput &&
    stateA.values.threadId === threadA &&
    stateB.values.threadId === threadB
  );
}

async function main(): Promise<number> {
  let allPassed = true;

  // Creates and closes its own app instances
  console.log(
    `🔍 Testing checkpoints...\n\n📌 Test 1: Dialog recovery after a restart\n${'-'.repeat(50)}`,
  );
  try {
    const passed = await testDialogRecovery();
    console.log(passed ? '🎉 Passed' : '❌ Failed');
    allPassed &&= passed;
  } catch (err) {
    console.error('❌ Test crashed:', err);
    allPassed = false;
  }

  const app = await createContext();
  const ctx = contextOf(app);
  const tests: [string, (c: Ctx) => Promise<boolean>][] = [
    ['Test 2: Persistence and restore', testPersistence],
    ['Test 3: Crash recovery (resume before saver)', testCrashRecovery],
    ['Test 4: Thread isolation', testIsolation],
  ];

  try {
    for (const [name, run] of tests) {
      console.log(`\n📌 ${name}\n${'-'.repeat(50)}`);
      const passed = await run(ctx);
      console.log(passed ? '🎉 Passed' : '❌ Failed');
      allPassed &&= passed;
    }
  } catch (err) {
    console.error('❌ Test run crashed:', err);
    allPassed = false;
  } finally {
    await app.close();
  }

  console.log(`\n${'='.repeat(50)}\n${allPassed ? '✅ All tests passed' : '❌ Some tests failed'}`);
  return allPassed ? 0 : 1;
}

void main().then(async (code) => {
  // Flush pending LangSmith traces: they are sent in the background and would be lost on exit
  await awaitAllCallbacks();
  process.exit(code);
});
