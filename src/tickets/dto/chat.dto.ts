import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import type { ChatMessage } from '../../agent/state';
import type { ConfirmationRequest } from '../../agent/nodes/confirmation.node';
import { sanitizeInput } from '../../security/sanitize';

export const MAX_CHAT_MESSAGE_LENGTH = 1_000;

/** A follow-up message in an existing dialog. */
export class ChatMessageDto {
  // Same cleaning as a new ticket; oversized text fails validation instead of being cut
  @Transform(({ value }) =>
    typeof value === 'string' ? sanitizeInput(value, Number.MAX_SAFE_INTEGER) : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_CHAT_MESSAGE_LENGTH)
  content!: string;
}

/** The dialog after a message: history, latest reply and what is known about the ticket. */
export class ChatResponseDto {
  threadId!: string;
  messages!: ChatMessage[];
  lastResponse!: string | null;
  /** The customer said goodbye: the dialog is closed. */
  done!: boolean;
  ticketId!: number | null;
  category!: string | null;
  priority!: string | null;
  /** Set while the ticket waits for a human decision (answer with POST /tickets/confirm). */
  confirmation!: ConfirmationRequest | null;
}
