import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { MAX_INPUT_LENGTH } from '../../security/sanitize';

export class CreateTicketDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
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
