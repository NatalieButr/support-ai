import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../db';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  // Liveness: the process is up
  @Get()
  live() {
    return { status: 'ok' };
  }

  // Readiness: dependencies (database) are reachable
  @Get('ready')
  async ready() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'up' };
    } catch {
      throw new ServiceUnavailableException({ status: 'error', database: 'down' });
    }
  }
}
