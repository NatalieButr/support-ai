import { describe, expect, it, jest } from '@jest/globals';
import type { ChatOllama } from '@langchain/ollama';
import type { TelegramService } from '../../notifications/telegram.service';
import type { AgentStateType } from '../state';
import { AlertNode } from './alert.node';
import { ClassifyNode } from './classify.node';
import { appendError, appendReasoning, normalizeWord } from './node.utils';
import { PrioritizeNode } from './prioritize.node';
import { TagNode } from './tag.node';

type Update = Partial<AgentStateType>;

const baseState: AgentStateType = {
  threadId: 'thread-1',
  userInput: 'Cannot log in',
  category: null,
  priority: null,
  tags: null,
  reasoning: null,
  done: false,
  alertSent: false,
  error: null,
  injectionDetected: false,
  ticketId: null,
};

function fakeLlm(answer: string | Error): ChatOllama {
  const invoke = jest.fn(() =>
    answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ text: answer }),
  );
  return { invoke } as unknown as ChatOllama;
}

// GraphNode accepts (state, config); the nodes only use state
async function run(
  node: { run: (...args: never[]) => unknown },
  state: Partial<AgentStateType> = {},
): Promise<Update> {
  const fn = node.run as unknown as (s: AgentStateType, c: object) => Promise<Update>;
  return fn({ ...baseState, ...state }, {});
}

describe('node.utils', () => {
  it('joins reasoning and errors', () => {
    expect(appendReasoning(null, 'a')).toBe('a');
    expect(appendReasoning('a', 'b')).toBe('a | b');
    expect(appendError('x', 'y')).toBe('x; y');
  });

  it('normalizes a one-word answer', () => {
    expect(normalizeWord('  Technical.\n')).toBe('technical');
  });
});

describe('ClassifyNode', () => {
  it('accepts a known category', async () => {
    const update = await run(new ClassifyNode(fakeLlm('Billing')));
    expect(update).toEqual({ category: 'billing', reasoning: 'Category: billing' });
  });

  it('falls back to "other" for an unknown answer', async () => {
    const update = await run(new ClassifyNode(fakeLlm('sales')));
    expect(update.category).toBe('other');
  });

  // LLM failures and retries are covered in classify.node.spec.ts
});

describe('PrioritizeNode', () => {
  it('falls back to "medium" and keeps previous reasoning', async () => {
    const update = await run(new PrioritizeNode(fakeLlm('urgent!!')), {
      reasoning: 'Category: technical',
    });
    expect(update.priority).toBe('medium');
    expect(update.reasoning).toBe('Category: technical | Priority: medium');
  });
});

describe('TagNode', () => {
  it('parses a fenced JSON array, keeps allowed tags, dedupes and caps at 3', async () => {
    const answer = '```json\n["Login", "bug", "made-up", "bug", "error", "crash"]\n```';
    const update = await run(new TagNode(fakeLlm(answer)));
    expect(update.tags).toEqual(['login', 'bug', 'error']);
  });

  it('returns null tags without an error for an empty array', async () => {
    const update = await run(new TagNode(fakeLlm('[]')));
    expect(update.tags).toBeNull();
    expect(update.error).toBeUndefined();
  });

  it('reports an answer without a JSON array as a validation error', async () => {
    const update = await run(new TagNode(fakeLlm('no tags')));
    expect(update.tags).toBeNull();
    expect(update.error).toBe('tagging_failed: TagValidationError');
  });

  it('reports malformed JSON as a tagging error', async () => {
    const update = await run(new TagNode(fakeLlm('[login, bug]')));
    expect(update.tags).toBeNull();
    expect(update.error).toMatch(/^tagging_failed:/);
  });
});

describe('AlertNode', () => {
  function telegram(isEnabled: boolean, sent = true) {
    const sendMessage = jest.fn((_text: string) => Promise.resolve(sent));
    return { service: { isEnabled, sendMessage } as unknown as TelegramService, sendMessage };
  }

  it('escapes user text for HTML parse mode', async () => {
    const { service, sendMessage } = telegram(true);
    const update = await run(new AlertNode(service), {
      userInput: 'user_id <script> & *bold*',
      priority: 'critical',
    });
    expect(update.alertSent).toBe(true);
    expect(sendMessage.mock.calls[0][0]).toContain('user_id &lt;script&gt; &amp; *bold*');
  });

  it('does not send when Telegram is not configured', async () => {
    const { service, sendMessage } = telegram(false);
    const update = await run(new AlertNode(service));
    expect(sendMessage).not.toHaveBeenCalled();
    expect(update).toMatchObject({
      alertSent: false,
      error: 'alert_failed: telegram not configured',
    });
  });

  it('records a failed send', async () => {
    const { service } = telegram(true, false);
    const update = await run(new AlertNode(service));
    expect(update.alertSent).toBe(false);
    expect(update.error).toBe('alert_failed: telegram request failed');
  });
});
