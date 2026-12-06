import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ChatOllama } from '@langchain/ollama';
import { PrismaService, TicketStatus } from '../db';
import { LLM } from '../agent/llm.provider';
import { errorMessage } from '../agent/nodes/node.utils';

export type DependencyState = 'up' | 'down';

const OLLAMA_TIMEOUT_MS = 3_000;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(LLM) private readonly llm: ChatOllama,
  ) {}

  /** Checks the database and Ollama in parallel. Failure details go to logs, not to the client. */
  async checkDependencies(): Promise<{ database: DependencyState; ollama: DependencyState }> {
    const [database, ollama] = await Promise.all([
      this.check('database', () => this.prisma.$queryRaw`SELECT 1`),
      this.check('ollama', async () => {
        const res = await fetch(`${this.llm.baseUrl}/api/tags`, {
          signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }),
    ]);
    return { database, ollama };
  }

  /** Ticket counts for dashboards: created in the last 24h, and current totals by status. */
  async ticketMetrics(now = new Date()) {
    const [tickets24h, groups] = await Promise.all([
      this.prisma.ticket.count({ where: { createdAt: { gte: new Date(now.getTime() - DAY_MS) } } }),
      this.prisma.ticket.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);

    // Every status is present, with 0 when there are no tickets in it
    const byStatus = Object.fromEntries(Object.values(TicketStatus).map((s) => [s, 0])) as Record<
      TicketStatus,
      number
    >;
    for (const group of groups) byStatus[group.status] = group._count._all;

    return { tickets24h, byStatus };
  }

  private async check(name: string, probe: () => Promise<unknown>): Promise<DependencyState> {
    try {
      await probe();
      return 'up';
    } catch (err) {
      this.logger.error(`Health check failed: ${name} is down: ${errorMessage(err)}`, {
        dependency: name,
      });
      return 'down';
    }
  }
}
