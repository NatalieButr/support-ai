import type { ConfirmationRequest } from '../../agent/nodes/confirmation.node';

/** POST /tickets answer (202) when the agent paused for a human decision: nothing is saved yet. */
export class AwaitingConfirmationDto {
  readonly status = 'awaiting_confirmation' as const;
  threadId!: string;
  category!: string | null;
  priority!: string | null;
  tags!: string[];
  /** What to ask the human; answer with POST /tickets/confirm { threadId, decision }. */
  confirmation!: ConfirmationRequest;
  lastResponse!: string | null;
  messagesCount!: number;
}

/** POST /tickets answer (200) when the message only closed the dialog: no ticket was created. */
export class DialogClosedDto {
  readonly status = 'dialog_closed' as const;
  threadId!: string;
  lastResponse!: string | null;
  messagesCount!: number;
}

/** POST /tickets/confirm answer. */
export class ConfirmResponseDto {
  /** null when rejected: a rejected ticket is not saved. */
  ticketId!: number | null;
  confirmed!: boolean;
  /** Ticket status from the DB (in_progress after approval), or "rejected". */
  status!: string;
  /** The question that was rejected, for the client to show or log. */
  message!: string | null;
}
