import { ReducedValue, StateSchema } from '@langchain/langgraph';
import { z } from 'zod';

export const TICKET_CATEGORIES = ['technical', 'billing', 'feature', 'other'] as const;
export const TICKET_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;

export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export type TicketPriorityValue = (typeof TICKET_PRIORITIES)[number];

/** Max messages kept in the state (and in each checkpoint); older ones are dropped. */
export const MAX_MESSAGES = 50;

export const ChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

/**
 * Appends new messages to the history (the course's operator.add) and keeps the last MAX_MESSAGES.
 * Without the cap every checkpoint stores an ever-growing copy of the whole dialog.
 */
export function appendMessages(history: ChatMessage[], added: ChatMessage[]): ChatMessage[] {
  return [...history, ...added].slice(-MAX_MESSAGES);
}

export const AgentState = new StateSchema({
  // === Input ===
  threadId: z.string().min(1),
  userInput: z.string().min(1),

  // === Dialog history (kept by the checkpointer across requests and restarts) ===
  // Nodes return only the new messages; the reducer appends them to the stored ones
  messages: new ReducedValue(
    z.array(ChatMessageSchema).default(() => []),
    {
      inputSchema: z.array(ChatMessageSchema),
      reducer: appendMessages,
    },
  ),
  lastResponse: z.string().nullable().default(null), // the assistant's latest reply, for the API

  // === Processing results ===
  category: z.enum(TICKET_CATEGORIES).nullable().default(null),
  priority: z.enum(TICKET_PRIORITIES).nullable().default(null),
  tags: z.array(z.string()).nullable().default(null),
  reasoning: z.string().nullable().default(null),

  // === Flow control ===
  done: z.boolean().default(false), // the agent finished the ticket (saver)
  dialogClosed: z.boolean().default(false), // the customer said goodbye (chat node)
  alertSent: z.boolean().default(false),

  // === Human-in-the-loop ===
  requiresApproval: z.boolean().default(false), // set by the prioritizer (sensitive keywords)
  confirmed: z.boolean().nullable().default(null), // null: no decision (or not needed)
  confirmationMessage: z.string().nullable().default(null), // the question shown, kept on rejection

  // === Error handling ===
  error: z.string().nullable().default(null),

  // === Security ===
  injectionDetected: z.boolean().default(false),

  // === Persistence ===
  ticketId: z.number().int().nullable().default(null),
});

// Full state seen by nodes, and the partial update a node may return
export type AgentStateType = typeof AgentState.State;
export type AgentStateUpdate = typeof AgentState.Update;

// Equivalent of AgentState.needs_alert(): used by the conditional edge
export function needsAlert(state: AgentStateType): boolean {
  return state.priority === 'critical' && !state.alertSent;
}

// Priorities that may carry out a sensitive request; the prioritizer raises low/medium to high
const APPROVAL_PRIORITIES: readonly (TicketPriorityValue | null)[] = ['high', 'critical'];

/**
 * A high or critical ticket with a sensitive request waits for a human decision before saving.
 * Critical ones are asked too: "delete all my data" is often rated critical, and it is exactly
 * what must not go through unchecked. The team is still alerted right away.
 */
export function needsConfirmation(state: AgentStateType): boolean {
  return (
    APPROVAL_PRIORITIES.includes(state.priority) &&
    state.requiresApproval &&
    state.confirmed === null
  );
}

/** The customer's latest message in the history. */
export function lastUserMessage(state: Pick<AgentStateType, 'messages'>): string | null {
  return state.messages.findLast((m) => m.role === 'user')?.content ?? null;
}

/**
 * Builds a full initial state for a new run.
 * With a checkpointer, any omitted field would be inherited from the thread's last checkpoint.
 * messages is left out on purpose: the dialog history of the thread carries over.
 */
export function createInitialState(threadId: string, userInput: string): AgentStateUpdate {
  return {
    threadId,
    userInput,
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
  };
}
