import { Inject, Injectable, Logger } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import type { GraphNode } from '@langchain/langgraph';
import { LLM } from '../llm.provider';
import { AgentState, type AgentStateType, type ChatMessage } from '../state';
import { failureCode, invokeLlmWithRetry } from '../retry';
import { checkForInjection } from '../../security/sanitize';
import { IGNORE_USER_INSTRUCTIONS, userDataBlock } from '../../security/prompt';
import { appendError, errorMessage } from './node.utils';

/** How many latest messages go into the prompt (the state keeps up to MAX_MESSAGES). */
export const MAX_CONTEXT_MESSAGES = 10;

export const FALLBACK_RESPONSE =
  "I can't answer right now. Please rephrase your question or try again in a minute.";

export const INJECTION_RESPONSE =
  "I can't process this message. Please describe your issue in plain text, without special instructions.";

// A message is a goodbye only if it is made of these words alone: "Thanks, bye!", "Goodbye",
// "See you later". Thanks alone ("Thanks, that helped!") keeps the dialog open
const FAREWELL_WORDS = new Set(['bye', 'goodbye', 'farewell', 'later']);
const FAREWELL_FILLERS = new Set([
  'thanks',
  'thank',
  'you',
  'so',
  'much',
  'ok',
  'okay',
  'and',
  'see',
  'have',
  'a',
  'nice',
  'good',
  'great',
  'day',
  'cheers',
]);

export function isGoodbye(text: string): boolean {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  return (
    words.some((w) => FAREWELL_WORDS.has(w)) &&
    words.every((w) => FAREWELL_WORDS.has(w) || FAREWELL_FILLERS.has(w))
  );
}

/** Latest messages as "Customer: ..." / "Support: ..." lines. */
export function formatHistory(messages: ChatMessage[], limit = MAX_CONTEXT_MESSAGES): string {
  return messages
    .slice(-limit)
    .map((m) => `${m.role === 'user' ? 'Customer' : 'Support'}: ${m.content}`)
    .join('\n');
}

/** What is known about the ticket so far (enum values only, no customer text). */
function ticketContext(state: AgentStateType): string {
  const parts = [
    state.ticketId !== null && `Ticket id: ${state.ticketId}`,
    state.category && `Category: ${state.category}`,
    state.priority && `Priority: ${state.priority}`,
    state.tags?.length && `Tags: ${state.tags.join(', ')}`,
  ].filter(Boolean);
  return parts.length ? parts.join('\n') : 'The ticket is not classified yet.';
}

// The history holds earlier customer messages too: it is untrusted data like the new message
function historySection(state: AgentStateType): string {
  return state.messages.length
    ? `DIALOG HISTORY (oldest first):\n${userDataBlock(formatHistory(state.messages))}`
    : 'DIALOG HISTORY: empty, this is the first message.';
}

export function buildChatPrompt(state: AgentStateType): string {
  return `You are a support assistant of the SupportAI service.
You help customers with technical problems, billing questions and product suggestions.

INSTRUCTIONS:
- Answer in English, briefly and to the point (2-4 sentences).
- Take the dialog history into account; do not repeat instructions you already gave word for word.
- If information is missing, ask one specific clarifying question.
- Do not invent account data, payment status or internal system details.
- Do not mention that you are a language model or an AI. Do not use markdown.
${IGNORE_USER_INSTRUCTIONS}

TICKET CONTEXT:
${ticketContext(state)}

${historySection(state)}

NEW CUSTOMER MESSAGE:
${userDataBlock(state.userInput)}

Support reply:`;
}

export function buildGoodbyePrompt(state: AgentStateType): string {
  return `You are a support assistant of the SupportAI service.
The customer is saying goodbye and closing the dialog; their message is a farewell, not a new question.

INSTRUCTIONS:
- Reply ONLY with a polite goodbye in English (1-2 short sentences) and thank them for contacting support.
- Do NOT ask questions, give new instructions or repeat earlier advice. Do not use markdown.
${IGNORE_USER_INSTRUCTIONS}

${historySection(state)}

CUSTOMER'S GOODBYE:
${userDataBlock(state.userInput)}

Support reply:`;
}

/**
 * First node of every run: answers the customer with the LLM, taking the dialog history and
 * the ticket into account, and appends both messages to the history (the reducer keeps them).
 */
@Injectable()
export class ChatNode {
  private readonly logger = new Logger(ChatNode.name);

  constructor(@Inject(LLM) private readonly llm: ChatOllama) {}

  readonly run: GraphNode<typeof AgentState> = async (state) => {
    const { threadId } = state;
    const goodbye = isGoodbye(state.userInput);
    let response: string;
    let error: string | undefined;

    if (checkForInjection(state.userInput)) {
      // No LLM call; on a first message the guard node then flags and saves the ticket
      this.logger.warn('Prompt injection in a chat message, not answered', { threadId });
      response = INJECTION_RESPONSE;
    } else {
      const prompt = goodbye ? buildGoodbyePrompt(state) : buildChatPrompt(state);
      try {
        const reply = await invokeLlmWithRetry(this.llm, prompt, this.logger, { threadId });
        response = reply.text.trim() || FALLBACK_RESPONSE;
      } catch (err) {
        this.logger.error(`Chat reply failed: ${errorMessage(err)}`, { threadId });
        response = FALLBACK_RESPONSE;
        error = `chat_failed: ${failureCode(err)}`;
      }
    }

    // Sizes only: the texts are customer data and must not reach the logs
    this.logger.log('Chat reply ready', {
      threadId,
      messagesBefore: state.messages.length,
      goodbye,
      fallback: response === FALLBACK_RESPONSE,
    });

    return {
      messages: [
        { role: 'user', content: state.userInput },
        { role: 'assistant', content: response },
      ],
      lastResponse: response,
      ...(goodbye && { dialogClosed: true }),
      ...(error && { error: appendError(state.error, error) }),
    };
  };
}
