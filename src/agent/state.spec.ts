// AgentState checks from the course (Pydantic model tests), against our zod StateSchema
import { describe, expect, it } from '@jest/globals';
import {
  AgentState,
  createInitialState,
  needsAlert,
  needsConfirmation,
  type AgentStateType,
} from './state';

const state = (overrides: Partial<AgentStateType> = {}) =>
  ({ ...createInitialState('test_001', 'Test message'), ...overrides }) as AgentStateType;

describe('AgentState schema', () => {
  it('accepts a new ticket with only the required fields', async () => {
    // Defaults (category null, done false...) come from the graph channels, not from validateInput
    const input = await AgentState.validateInput({
      threadId: 'test_001',
      userInput: 'Test message',
    });

    expect(input).toEqual({ threadId: 'test_001', userInput: 'Test message' });
  });

  it.each([
    ['threadId', { threadId: '', userInput: 'test' }],
    ['userInput', { threadId: 'test', userInput: '' }],
  ])('rejects an empty %s', async (_field, data) => {
    await expect(AgentState.validateInput(data)).rejects.toThrow();
  });

  it('accepts allowed category and priority values', async () => {
    const data = { threadId: 't', userInput: 'x', category: 'technical', priority: 'critical' };

    await expect(AgentState.validateInput(data)).resolves.toMatchObject({
      category: 'technical',
      priority: 'critical',
    });
  });

  it.each([
    ['category', 'urgent'],
    ['priority', 'blocker'],
  ])('rejects an unknown %s: %s', async (field, value) => {
    await expect(
      AgentState.validateInput({ threadId: 't', userInput: 'x', [field]: value }),
    ).rejects.toThrow();
  });
});

describe('createInitialState', () => {
  it('resets every result field, so a reused thread does not inherit old values', () => {
    expect(createInitialState('test_001', 'Test message')).toEqual({
      threadId: 'test_001',
      userInput: 'Test message',
      category: null,
      priority: null,
      tags: null,
      reasoning: null,
      lastResponse: null,
      done: false,
      dialogClosed: false,
      alertSent: false,
      requiresApproval: false,
      confirmed: null,
      confirmationMessage: null,
      error: null,
      injectionDetected: false,
      ticketId: null,
    });
  });
});

describe('needsAlert', () => {
  it('is true for a critical ticket whose alert is not sent yet', () => {
    expect(needsAlert(state({ priority: 'critical', alertSent: false }))).toBe(true);
  });

  it('is false once the alert is sent', () => {
    expect(needsAlert(state({ priority: 'critical', alertSent: true }))).toBe(false);
  });

  it.each(['high', 'medium', 'low', null] as const)('is false for priority %s', (priority) => {
    expect(needsAlert(state({ priority }))).toBe(false);
  });
});

describe('needsConfirmation', () => {
  const approval = { priority: 'high', requiresApproval: true } as const;

  it('is true for a high ticket that needs approval and has no decision yet', () => {
    expect(needsConfirmation(state(approval))).toBe(true);
  });

  it.each([true, false])('is false once a decision is made (confirmed=%s)', (confirmed) => {
    expect(needsConfirmation(state({ ...approval, confirmed }))).toBe(false);
  });

  it('is false without the approval flag', () => {
    expect(needsConfirmation(state({ priority: 'high' }))).toBe(false);
  });

  it('is true for a critical ticket that needs approval', () => {
    expect(needsConfirmation(state({ ...approval, priority: 'critical' }))).toBe(true);
  });

  it.each(['medium', 'low', null] as const)('is false for priority %s', (priority) => {
    expect(needsConfirmation(state({ ...approval, priority }))).toBe(false);
  });
});
