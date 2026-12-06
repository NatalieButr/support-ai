import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatOllama } from '@langchain/ollama';
import type { Env } from '../config/env.schema';

// Injection token for the chat model
export const LLM = Symbol('LLM');

// Creates a single ChatOllama instance shared across the app
export const llmProvider: Provider = {
  provide: LLM,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): ChatOllama =>
    new ChatOllama({
      baseUrl: config.get('OLLAMA_BASE_URL', { infer: true }),
      model: config.get('LLM_MODEL', { infer: true }),
      temperature: config.get('LLM_TEMPERATURE', { infer: true }),
      numPredict: config.get('LLM_MAX_TOKENS', { infer: true }),
      numCtx: config.get('LLM_NUM_CTX', { infer: true }),
      // Disable LangChain's built-in retries: retry policy lives in agent/retry.ts
      maxRetries: 0,
    }),
};
