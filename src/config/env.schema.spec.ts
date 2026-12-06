import { describe, expect, it } from '@jest/globals';
import { EnvSchema } from './env.schema';

// Minimal valid environment; each test overrides only what it checks
const base = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  LLM_MODEL: 'llama3.1:latest',
  SECRET_KEY: 'x'.repeat(32),
};

const issuesFor = (env: Record<string, string>) => {
  const result = EnvSchema.safeParse({ ...base, ...env });
  return result.success ? [] : result.error.issues.map((i) => i.path.join('.'));
};

describe('EnvSchema: LangSmith', () => {
  it('does not require an API key while tracing is off', () => {
    const result = EnvSchema.safeParse(base);
    expect(result.success).toBe(true);
    expect(result.success && result.data.LANGSMITH_TRACING).toBe(false);
  });

  it('requires an API key when tracing is on', () => {
    expect(issuesFor({ LANGSMITH_TRACING: 'true' })).toEqual(['LANGSMITH_API_KEY']);
  });

  it('treats an empty API key (as in .env.example) as missing', () => {
    expect(issuesFor({ LANGSMITH_TRACING: 'true', LANGSMITH_API_KEY: '' })).toEqual([
      'LANGSMITH_API_KEY',
    ]);
  });

  it('accepts tracing with an API key and fills defaults', () => {
    const result = EnvSchema.safeParse({
      ...base,
      LANGSMITH_TRACING: 'true',
      LANGSMITH_API_KEY: 'lsv2_test',
    });
    expect(result.success && result.data).toMatchObject({
      LANGSMITH_TRACING: true,
      LANGSMITH_ENDPOINT: 'https://api.smith.langchain.com',
    });
  });

  it('rejects values LangChain would not read as "true"', () => {
    // LangChain reads process.env directly, where only the string "true" enables tracing
    expect(issuesFor({ LANGSMITH_TRACING: '1' })).toEqual(['LANGSMITH_TRACING']);
  });

  it('rejects an endpoint that is not a URL', () => {
    expect(issuesFor({ LANGSMITH_ENDPOINT: 'eu.smith' })).toEqual(['LANGSMITH_ENDPOINT']);
  });
});

describe('EnvSchema: LangSmith destination (agent or project)', () => {
  const tracing = { LANGSMITH_TRACING: 'true', LANGSMITH_API_KEY: 'lsv2_test' };

  it('accepts an agent address (as in .env.example)', () => {
    expect(
      issuesFor({
        ...tracing,
        LANGSMITH_AGENT_ID: 'support-ai',
        LANGSMITH_AGENT_ENVIRONMENT: 'development',
      }),
    ).toEqual([]);
  });

  it('accepts a project instead of an agent', () => {
    expect(issuesFor({ ...tracing, LANGSMITH_PROJECT: 'support-ai' })).toEqual([]);
  });

  it('rejects half an agent address', () => {
    expect(issuesFor({ ...tracing, LANGSMITH_AGENT_ID: 'support-ai' })).toEqual([
      'LANGSMITH_AGENT_ENVIRONMENT',
    ]);
    expect(issuesFor({ ...tracing, LANGSMITH_AGENT_ENVIRONMENT: 'production' })).toEqual([
      'LANGSMITH_AGENT_ID',
    ]);
  });

  it('rejects an agent address together with a project', () => {
    expect(
      issuesFor({
        ...tracing,
        LANGSMITH_AGENT_ID: 'support-ai',
        LANGSMITH_AGENT_ENVIRONMENT: 'development',
        LANGSMITH_PROJECT: 'support-ai',
      }),
    ).toEqual(['LANGSMITH_PROJECT']);
  });

  it('does not enforce destination rules while tracing is off', () => {
    expect(issuesFor({ LANGSMITH_AGENT_ID: 'support-ai', LANGSMITH_PROJECT: 'x' })).toEqual([]);
  });

  it.each([
    ['LANGSMITH_AGENT_ID', 'Support_AI'],
    ['LANGSMITH_AGENT_ENVIRONMENT', 'prod'],
  ])('rejects an invalid %s: %s', (key, value) => {
    expect(issuesFor({ [key]: value })).toEqual([key]);
  });
});
