import type { Ticket } from '../../db';

export class TicketResponseDto {
  id!: number;
  threadId!: string;
  userInput!: string;
  category!: string | null;
  priority!: string;
  tags!: string[];
  status!: string;
  createdAt!: Date;
  updatedAt!: Date;

  // Map a database entity to the public API shape
  static fromEntity(ticket: Ticket): TicketResponseDto {
    return Object.assign(new TicketResponseDto(), {
      id: ticket.id,
      threadId: ticket.threadId,
      userInput: ticket.userInput,
      category: ticket.category,
      priority: ticket.priority,
      tags: ticket.tags,
      status: ticket.status,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
    });
  }
}
