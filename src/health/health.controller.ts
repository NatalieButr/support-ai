import { Controller, Get, Logger, ServiceUnavailableException } from '@nestjs/common';
import { errorMessage } from '../agent/nodes/node.utils';
import { SkipRateLimit } from '../security/rate-limit.guard';
import { HealthService } from './health.service';

const now = () => new Date().toISOString();

// Probes from Docker and monitoring must never be rate limited
@SkipRateLimit()
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly health: HealthService) {}

  // Liveness: the process is up (no dependency calls, so it stays cheap for frequent probes)
  @Get()
  live() {
    return { status: 'ok', timestamp: now() };
  }

  // Readiness: dependencies (database and llm) are reachable
  @Get('ready')
  async ready() {
    const checks = await this.health.checkDependencies();
    const ok = Object.values(checks).every((state) => state === 'up');

    const body = { status: ok ? 'ready' : 'not_ready', timestamp: now(), checks };
    if (!ok) throw new ServiceUnavailableException(body);
    return body;
  }

  // Metrics for monitoring dashboards
  @Get('metrics')
  async metrics() {
    try {
      return { status: 'ok', timestamp: now(), metrics: await this.health.ticketMetrics() };
    } catch (err) {
      // Details stay in logs: the client only learns that metrics are unavailable
      this.logger.error(`Metrics query failed: ${errorMessage(err)}`);
      throw new ServiceUnavailableException({ status: 'degraded', timestamp: now() });
    }
  }
}
