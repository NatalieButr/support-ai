import { IsEnum, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { TicketPriority, TicketStatus } from '../../db';
import { THREAD_ID_MESSAGE, THREAD_ID_PATTERN } from './thread-id';

export class ListTicketsQuery {
  // Tickets of one session (the threadId returned when the ticket was created)
  @IsOptional()
  @Matches(THREAD_ID_PATTERN, { message: THREAD_ID_MESSAGE })
  threadId?: string;

  @IsOptional()
  @IsEnum(TicketStatus)
  status?: TicketStatus;

  @IsOptional()
  @IsEnum(TicketPriority)
  priority?: TicketPriority;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset: number = 0;
}
