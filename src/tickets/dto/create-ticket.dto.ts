import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { MAX_INPUT_LENGTH, sanitizeInput } from '../../security/sanitize';
import { THREAD_ID_MESSAGE, THREAD_ID_PATTERN } from './thread-id';

export class CreateTicketDto {
  // Clean only (no truncation): oversized input must fail @MaxLength, not be silently cut
  @Transform(({ value }) =>
    typeof value === 'string' ? sanitizeInput(value, Number.MAX_SAFE_INTEGER) : value,
  )
  @IsString()
  @MinLength(5)
  @MaxLength(MAX_INPUT_LENGTH)
  userInput!: string;

  // Optional client-provided session id; generated on the server if omitted
  @IsOptional()
  @IsString()
  @Matches(THREAD_ID_PATTERN, { message: THREAD_ID_MESSAGE })
  threadId?: string;
}
