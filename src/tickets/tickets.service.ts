import { randomUUID } from 'node:crypto';
import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AgentService } from '../agent/agent.service';
import { TicketsRepository } from './tickets.repository';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { ListTicketsQuery } from './dto/list-tickets.query';
import { TicketResponseDto } from './dto/ticket-response.dto';

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    private readonly repository: TicketsRepository,
    private readonly agent: AgentService,
  ) {}

  async create(dto: CreateTicketDto): Promise<TicketResponseDto> {
    const threadId = dto.threadId ?? randomUUID();
    const start = performance.now();
    const elapsedMs = () => Math.round((performance.now() - start) * 100) / 100;

    // The agent classifies, prioritizes, tags, alerts and saves the ticket
    const result = await this.agent.processTicket(threadId, dto.userInput);

    // Only a missing ticketId is fatal: the ticket was not persisted.
    // Other errors mean a fallback was used: the ticket is saved and the error is in its history
    if (result.ticketId === null) {
      this.logger.error('Ticket processing failed: not saved', {
        threadId,
        error: result.error,
        elapsedMs: elapsedMs(),
      });
      throw new InternalServerErrorException('Ticket processing failed');
    }

    this.logger.log(`Ticket created: id=${result.ticketId}`, {
      threadId,
      ticketId: result.ticketId,
      category: result.category,
      priority: result.priority,
      tagsCount: result.tags?.length ?? 0,
      injectionDetected: result.injectionDetected,
      elapsedMs: elapsedMs(),
    });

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
