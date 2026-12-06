import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import type { Env } from '../config/env.schema';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PrismaService.name);

    constructor(config: ConfigService<Env, true>) {
        const isDev = config.get('APP_ENV', { infer: true }) === 'dev';

        super({
            adapter: new PrismaPg({
                connectionString: config.get('DATABASE_URL', { infer: true }),
                max: 30,
                connectionTimeoutMillis: 5_000,
                idleTimeoutMillis: 30_000,
            }),
            log: isDev ? ['query', 'warn', 'error'] : ['warn', 'error'],
        });
    }

    async onModuleInit(): Promise<void> {
        await this.$connect();
        this.logger.log('Connected to database');
    }

    async onModuleDestroy(): Promise<void> {
        await this.$disconnect();
        this.logger.log('Disconnected from database');
    }
}