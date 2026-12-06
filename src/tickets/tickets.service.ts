import { randomUUID } from 'node:crypto';
import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { AgentService } from '../agent/agent.service';
import { TicketsRepository } from './tickets.repository';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { ListTicketsQuery } from './dto/list-tickets.query';
import { TicketResponseDto } from './dto/ticket-response.dto';

@Injectable()
export class TicketsService {
  constructor(
      private readonly repository: TicketsRepository,
              private readonly agent: AgentService,
      ) {}

  async create(dto: CreateTicketDto): Promise<TicketResponseDto> {
    const threadId = dto.threadId ?? randomUUID();

    // The agent classifies, prioritizes, tags, alerts and saves the ticket
    const result = await this.agent.processTicket(threadId, dto.userInput);

    // Only a missing ticketId is fatal: the ticket was not persisted
    if (result.ticketId === null) {
      throw new InternalServerErrorException('Ticket processing failed');
    }

    return this.findOne(result.ticketId);
  }

  async findOne(id: number): Promise<TicketResponseDto> {
    const ticket = await this.repository.findById(id);
    if (!ticket) {
      throw new NotFoundException(`Ticket ${id} not found`);
    }
    return TicketResponseDto.fromEntity(ticket);
  }

  async findMany(query: ListTicketsQuery) {
    const { items, total } = await this.repository.findMany(query);
    return {
      items: items.map((item) => TicketResponseDto.fromEntity(item)),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }
}
