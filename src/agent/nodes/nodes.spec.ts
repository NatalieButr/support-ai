import { describe, expect, it, jest } from '@jest/globals';
import type { ChatOllama } from '@langchain/ollama';
import type { TelegramService } from '../../notifications/telegram.service';
import type { AgentStateType } from '../state';
import { AlertNode } from './alert.node';
import { SaveNode } from './save.node';
import type { PrismaService } from '../../db/prisma.service';
import { ClassifyNode } from './classify.node';
import { appendError, appendReasoning, normalizeWord } from './node.utils';
import { PrioritizeNode } from './prioritize.node';
import { TagNode } from './tag.node';

type Update = Partial<AgentStateType>;

const baseState: AgentStateType = {
  threadId: 'thread-1',
  userInput: 'Cannot log in',
  messages: [],
  lastResponse: null,
  dialogClosed: false,
  category: null,
  priority: null,
  tags: null,
  reasoning: null,
  done: false,
  alertSent: false,
  requiresApproval: false,
  confirmed: null,
  confirmationMessage: null,
  error: null,
  injectionDetected: false,
  ticketId: null,
};

// Fails fast (no retry delays): same shape as the ollama client's 404 error
const httpError404 = () =>
  Object.assign(new Error('model not found'), { name: 'ResponseError', status_code: 404 });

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

  it('does not require approval for a regular request', async () => {
    const update = await run(new PrioritizeNode(fakeLlm('low')));
    expect(update).toMatchObject({ priority: 'low', requiresApproval: false });
  });

  it.each([
    'Please delete my account',
    'Please REFUND my last payment',
    'I want to change my password',
  ])('requires approval and raises low/medium to high: %s', async (userInput) => {
    const update = await run(new PrioritizeNode(fakeLlm('medium')), { userInput });
    expect(update).toMatchObject({ priority: 'high', requiresApproval: true });
    expect(update.reasoning).toBe('Priority: medium | Requires approval');
  });

  it('keeps critical as is and still requires approval', async () => {
    const update = await run(new PrioritizeNode(fakeLlm('critical')), {
      userInput: 'Delete all data now',
    });
    expect(update).toMatchObject({ priority: 'critical', requiresApproval: true });
  });

  it('still requires approval when the LLM call fails', async () => {
    const update = await run(new PrioritizeNode(fakeLlm(httpError404())), {
      userInput: 'Delete my account',
    });
    expect(update).toMatchObject({ priority: 'high', requiresApproval: true });
    expect(update.error).toBe('prioritization_failed: llm_http_404');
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

  it('tells a critical ticket from one awaiting approval, with priority in capitals', async () => {
    const { service, sendMessage } = telegram(true);

    await run(new AlertNode(service), { priority: 'critical' });
    await run(new AlertNode(service), { priority: 'high', requiresApproval: true });

    const [critical, approval] = sendMessage.mock.calls.map(([text]) => text);
    expect(critical).toContain('Ticket needs attention');
    expect(critical).toContain('CRITICAL');
    expect(critical).toContain('saved and taken into work');
    expect(approval).toContain('HIGH');
    expect(approval).toContain('awaiting confirmation');
  });

  it('records a failed send', async () => {
    const { service } = telegram(true, false);
    const update = await run(new AlertNode(service));
    expect(update.alertSent).toBe(false);
    expect(update.error).toBe('alert_failed: telegram request failed');
  });
});

describe('SaveNode status', () => {
  function prisma() {
    const create = jest.fn((_args: { data: { status: string } }) => Promise.resolve({ id: 9 }));
    return { service: { ticket: { create } } as unknown as PrismaService, create };
  }

  it.each([
    ['a regular ticket', { priority: 'high' }, 'new'],
    ['a critical ticket', { priority: 'critical' }, 'in_progress'],
    [
      'an approved ticket',
      { priority: 'high', requiresApproval: true, confirmed: true },
      'in_progress',
    ],
  ] as const)('saves %s as %s', async (_label, state, status) => {
    const { service, create } = prisma();

    await run(new SaveNode(service), state);

    expect(create.mock.calls[0][0].data.status).toBe(status);
  });
});
