import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';

const TELEGRAM_API = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 10_000;

@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private readonly token?: string;
  private readonly chatId?: string;

  constructor(config: ConfigService<Env, true>) {
    this.token = config.get('TELEGRAM_BOT_TOKEN', { infer: true });
    this.chatId = config.get('TELEGRAM_CHAT_ID', { infer: true });

    if (!this.isEnabled) {
      this.logger.warn('Telegram is not configured: alerts are disabled');
    }
  }

  // Alerts work only when both the bot token and chat id are set
  get isEnabled(): boolean {
    return Boolean(this.token && this.chatId);
  }

  // Sends a message; returns false instead of throwing so alerts never break ticket processing
  async sendMessage(text: string): Promise<boolean> {
    if (!this.isEnabled) {
      return false;
    }

    try {
      const response = await fetch(`${TELEGRAM_API}/bot${this.token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: this.chatId, text, parse_mode: 'HTML' }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        // Log only the status: the request URL contains the bot token
        this.logger.error(`Telegram API responded with status ${response.status}`);
        return false;
      }
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'UnknownError';
      this.logger.error(`Telegram request failed: ${reason}`);
      return false;
    }
  }
}
