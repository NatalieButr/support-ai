import { Injectable } from '@nestjs/common';
import type { GraphNode } from '@langchain/langgraph';
import { TelegramService } from '../../notifications/telegram.service';
import { AgentState } from '../state';
import { appendError, appendReasoning } from './node.utils';

const PREVIEW_LENGTH = 200;

/** Escapes user-provided text for Telegram HTML parse mode. */
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

@Injectable()
export class AlertNode {
  constructor(private readonly telegram: TelegramService) {}

  readonly run: GraphNode<typeof AgentState> = async (state) => {
    if (!this.telegram.isEnabled) {
      return {
        alertSent: false,
        error: appendError(state.error, 'alert_failed: telegram not configured'),
        reasoning: appendReasoning(state.reasoning, 'Alert not sent'),
      };
    }

    const preview =
      state.userInput.length > PREVIEW_LENGTH
        ? `${state.userInput.slice(0, PREVIEW_LENGTH)}...`
        : state.userInput;

    const message = [
      '🚨 <b>Critical ticket</b>',
      '',
      `📋 <b>Category:</b> ${state.category ?? 'unknown'}`,
      `🔥 <b>Priority:</b> ${state.priority}`,
      `📝 <b>Text:</b> ${escapeHtml(preview)}`,
      `🏷️ <b>Tags:</b> ${state.tags?.length ? state.tags.join(', ') : 'none'}`,
      `🧵 <b>Thread:</b> <code>${escapeHtml(state.threadId)}</code>`,
    ].join('\n');

    // TelegramService never throws: it returns false on any failure
    const sent = await this.telegram.sendMessage(message);

    return sent
      ? {
          alertSent: true,
          reasoning: appendReasoning(state.reasoning, 'Alert sent to Telegram'),
        }
      : {
          alertSent: false,
          error: appendError(state.error, 'alert_failed: telegram request failed'),
          reasoning: appendReasoning(state.reasoning, 'Alert sending error'),
        };
  };
}
