import { z } from 'zod';

export const EnvSchema = z.object({
    // === DB ===
    DATABASE_URL: z.string().url(),

    // === Ollama / LLM ===
    OLLAMA_BASE_URL: z.string().url().default('http://localhost:11434'),
    LLM_MODEL: z.string().min(1),
    LLM_TEMPERATURE: z.coerce.number().min(0).max(1).default(0.1),
    LLM_NUM_CTX: z.coerce.number().int().positive().default(4096),

    // === LangSmith ===
    LANGSMITH_TRACING: z
        .enum(['true', 'false'])
        .default('false')
        .transform((v) => v === 'true'),
    LANGSMITH_API_KEY: z.string().optional(),
    LANGSMITH_PROJECT: z.string().default('support-ai'),

    // === APP ===
    APP_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_ENV: z.enum(['dev', 'prod']).default('dev'),
    SECRET_KEY: z.string().min(32, 'SECRET_KEY should be more than 32'),

    // === Telegram ===
    TELEGRAM_BOT_TOKEN: z.string().optional(),
    TELEGRAM_CHAT_ID: z.string().optional(),
    ALERT_PRIORITY_THRESHOLD: z
        .enum(['critical', 'high', 'medium', 'low'])
        .default('critical'),

    // === Security ===
    CORS_ORIGINS: z
        .string()
        .default('http://localhost:3000')
        .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(60),
});

export type Env = z.infer<typeof EnvSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
    const result = EnvSchema.safeParse(config);
    if (!result.success) {
        const details = result.error.issues
            .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
            .join('\n');
        throw new Error(`Environments problem:\n${details}`);
    }
    return result.data;
}