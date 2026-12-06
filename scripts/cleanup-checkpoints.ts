// Removes old LangGraph checkpoints, keeping the latest N per thread
// Run: npm run checkpoints:cleanup -- --keep 50
import 'dotenv/config';
import { parseArgs } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

function parseKeep(): number {
  const { values } = parseArgs({ options: { keep: { type: 'string', default: '50' } } });
  const keep = Number(values.keep);
  if (!Number.isInteger(keep) || keep < 1) {
    throw new Error('--keep must be a positive integer');
  }
  return keep;
}

async function main(): Promise<number> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('❌ DATABASE_URL is not set');
    return 1;
  }

  let keep: number;
  try {
    keep = parseKeep();
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }

  console.log(`🗑️  Cleaning LangGraph checkpoints (keeping latest ${keep} per thread)...`);
  // Print host only: the URL contains credentials
  console.log(`📊 Database: ${new URL(url).host}`);

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  try {
    // All three deletes run atomically in one transaction
    const [checkpoints, writes, blobs] = await prisma.$transaction([
      // 1. Old checkpoints beyond the latest N per thread (checkpoint ids are time-sortable)
      prisma.$executeRaw`
        DELETE FROM langgraph.checkpoints c
        USING (
          SELECT thread_id, checkpoint_ns, checkpoint_id,
                 ROW_NUMBER() OVER (
                   PARTITION BY thread_id, checkpoint_ns
                   ORDER BY checkpoint_id DESC
                 ) AS rn
          FROM langgraph.checkpoints
        ) ranked
        WHERE ranked.rn > ${keep}
          AND c.thread_id = ranked.thread_id
          AND c.checkpoint_ns = ranked.checkpoint_ns
          AND c.checkpoint_id = ranked.checkpoint_id`,

      // 2. Orphaned writes that pointed to deleted checkpoints
      prisma.$executeRaw`
        DELETE FROM langgraph.checkpoint_writes w
        WHERE NOT EXISTS (
          SELECT 1 FROM langgraph.checkpoints c
          WHERE c.thread_id = w.thread_id
            AND c.checkpoint_ns = w.checkpoint_ns
            AND c.checkpoint_id = w.checkpoint_id
        )`,

      // 3. Blobs no remaining checkpoint points to. Each channel update writes a new blob
      //    version, and a checkpoint references the versions it uses in channel_versions,
      //    so this also clears old versions in threads that still have checkpoints.
      prisma.$executeRaw`
        DELETE FROM langgraph.checkpoint_blobs b
        WHERE NOT EXISTS (
          SELECT 1 FROM langgraph.checkpoints c
          WHERE c.thread_id = b.thread_id
            AND c.checkpoint_ns = b.checkpoint_ns
            AND c.checkpoint -> 'channel_versions' ->> b.channel = b.version
        )`,
    ]);

    console.log(`✅ Deleted: checkpoints=${checkpoints}, writes=${writes}, blobs=${blobs}`);
    return 0;
  } catch (err) {
    console.error('❌ Cleanup failed:', err instanceof Error ? err.message : err);
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main().then((code) => process.exit(code));
