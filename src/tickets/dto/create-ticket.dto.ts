import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { MAX_INPUT_LENGTH, sanitizeInput } from '../../security/sanitize';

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
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, {
    message: 'threadId may contain only letters, digits, "_" and "-" (max 64 chars)',
  })
  threadId?: string;
}
