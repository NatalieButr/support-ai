import { z } from 'zod';

export const EnvSchema = z
  .object({
    // === DB ===
    DATABASE_URL: z.string().url(),

    // === Ollama / LLM ===
    OLLAMA_BASE_URL: z.string().url().default('http://localhost:11434'),
    LLM_MODEL: z.string().min(1),
    LLM_TEMPERATURE: z.coerce.number().min(0).max(1).default(0.1),
    LLM_NUM_CTX: z.coerce.number().int().positive().default(4096),
    LLM_MAX_TOKENS: z.coerce.number().int().positive().default(2048),

    // === LangSmith ===
    LANGSMITH_TRACING: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    LANGSMITH_API_KEY: z.string().optional(),
    // Where traces go: an agent (ID + environment) OR a project, never both.
    // No default here: LangChain reads process.env, not this schema
    LANGSMITH_AGENT_ID: z
      .string()
      .regex(
        /^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/,
        'LANGSMITH_AGENT_ID must be lowercase letters, digits or "-", e.g. "support-ai"',
      )
      .optional(),
    LANGSMITH_AGENT_ENVIRONMENT: z
      .enum(['local', 'development', 'staging', 'production'])
      .optional(),
    LANGSMITH_PROJECT: z.string().optional(),
    // EU accounts use https://eu.api.smith.langchain.com
    LANGSMITH_ENDPOINT: z.string().url().default('https://api.smith.langchain.com'),
    // Only for API keys with access to several workspaces
    LANGSMITH_WORKSPACE_ID: z.string().optional(),

    // === APP ===
    APP_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_ENV: z.enum(['dev', 'prod']).default('dev'),
    SECRET_KEY: z.string().min(32, 'SECRET_KEY should be more than 32'),

    // === Telegram ===
    TELEGRAM_BOT_TOKEN: z.string().optional(),
    TELEGRAM_CHAT_ID: z.string().optional(),
    ALERT_PRIORITY_THRESHOLD: z.enum(['critical', 'high', 'medium', 'low']).default('critical'),

    // === Security ===
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(60),
  })
  .superRefine((env, ctx) => {
    // API key is required only when tracing is on; otherwise traces would be dropped silently
    if (env.LANGSMITH_TRACING && !env.LANGSMITH_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['LANGSMITH_API_KEY'],
        message: 'LANGSMITH_API_KEY is required when LANGSMITH_TRACING=true',
      });
    }

    // The SDK silently stops tracing on these combinations, so fail at startup instead
    if (!env.LANGSMITH_TRACING) return;
    const hasAgentId = Boolean(env.LANGSMITH_AGENT_ID);
    const hasAgentEnv = Boolean(env.LANGSMITH_AGENT_ENVIRONMENT);
    if (hasAgentId !== hasAgentEnv) {
      ctx.addIssue({
        code: 'custom',
        path: [hasAgentId ? 'LANGSMITH_AGENT_ENVIRONMENT' : 'LANGSMITH_AGENT_ID'],
        message: 'LANGSMITH_AGENT_ID and LANGSMITH_AGENT_ENVIRONMENT must be set together',
      });
    }
    if ((hasAgentId || hasAgentEnv) && env.LANGSMITH_PROJECT) {
      ctx.addIssue({
        code: 'custom',
        path: ['LANGSMITH_PROJECT'],
        message:
          'Set either LANGSMITH_AGENT_ID/LANGSMITH_AGENT_ENVIRONMENT or LANGSMITH_PROJECT, not both',
      });
    }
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
