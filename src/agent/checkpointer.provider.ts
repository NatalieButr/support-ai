import { Inject, Injectable, Logger, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import type { Env } from '../config/env.schema';

export const CHECKPOINTER = Symbol('CHECKPOINTER');

// Separate schema so Prisma migrations never see checkpoint tables as drift
const CHECKPOINT_SCHEMA = 'langgraph';

export const checkpointerProvider: Provider = {
    provide: CHECKPOINTER,
    inject: [ConfigService],
    useFactory: async (config: ConfigService<Env, true>): Promise<PostgresSaver> => {
        const saver = PostgresSaver.fromConnString(config.get('DATABASE_URL', { infer: true }), {
            schema: CHECKPOINT_SCHEMA,
        });
        await saver.setup();
        return saver;
    },
};

@Injectable()
export class CheckpointerLifecycle implements OnApplicationShutdown {
    private readonly logger = new Logger(CheckpointerLifecycle.name);

    constructor(@Inject(CHECKPOINTER) private readonly saver: PostgresSaver) {}

    async onApplicationShutdown(): Promise<void> {
        await this.saver.end();
        this.logger.log('Checkpointer pool closed');
    }
}