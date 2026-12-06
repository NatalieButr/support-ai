import { IsIn, IsString, Matches } from 'class-validator';
import type { ConfirmationDecision } from '../../agent/nodes/confirmation.node';
import { THREAD_ID_MESSAGE, THREAD_ID_PATTERN } from './thread-id';

export const CONFIRMATION_DECISIONS: readonly ConfirmationDecision[] = ['yes', 'no'];

/** A human's decision on a paused ticket, addressed by the thread id from POST /tickets. */
export class ConfirmTicketDto {
  // By thread, not by ticket id: the ticket exists in the DB only after "yes"
  @IsString()
  @Matches(THREAD_ID_PATTERN, { message: THREAD_ID_MESSAGE })
  threadId!: string;

  @IsIn(CONFIRMATION_DECISIONS, { message: 'decision must be "yes" or "no"' })
  decision!: ConfirmationDecision;
}
