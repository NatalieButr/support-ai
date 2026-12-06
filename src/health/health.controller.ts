import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import type { ChatOllama } from '@langchain/ollama';
import { PrismaService } from '../db';
import { LLM } from '../agent/llm.provider';

@Controller('health')
export class HealthController {
  constructor(
      private readonly prisma: PrismaService,
      @Inject(LLM) private readonly llm: ChatOllama,
  ) {}

  // Liveness: the process is up
  @Get()
  live() {
    return { status: 'ok' };
  }

  // Readiness: dependencies (database and llm) are reachable
  @Get('ready')
  async ready() {
    const [database, ollama] = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(() => 'up').catch(() => 'down'),
      fetch(`${this.llm.baseUrl}/api/tags`, { signal: AbortSignal.timeout(3_000) })
          .then((res) => (res.ok ? 'up' : 'down'))
          .catch(() => 'down'),
    ]);

    const result = { database, ollama };
    if (database !== 'up' || ollama !== 'up') {
      throw new ServiceUnavailableException({ status: 'error', ...result });
    }
    return { status: 'ok', ...result };
  }
}
