import { Injectable, NotFoundException } from '@nestjs/common';
import { TicketsRepository } from './tickets.repository';
import { ListTicketsQuery } from './dto/list-tickets.query';
import { TicketResponseDto } from './dto/ticket-response.dto';

@Injectable()
export class TicketsService {
  constructor(private readonly repository: TicketsRepository) {}

  async create(userInput: string): Promise<TicketResponseDto> {
    const ticket = await this.repository.create(userInput);
    // TODO (lesson 7.4): run the LangGraph agent for this ticket
    return TicketResponseDto.fromEntity(ticket);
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
