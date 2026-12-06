import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AgentService, type AgentRun } from '../agent/agent.service';
import { TicketsRepository } from './tickets.repository';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { ConfirmTicketDto } from './dto/confirm-ticket.dto';
import { ListTicketsQuery } from './dto/list-tickets.query';
import { TicketResponseDto } from './dto/ticket-response.dto';
import { AwaitingConfirmationDto, ConfirmResponseDto } from './dto/confirmation-response.dto';

const timer = () => {
  const start = performance.now();
  return () => Math.round((performance.now() - start) * 100) / 100;
};

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  // Threads being confirmed right now: two parallel "yes" would resume the graph twice
  // and save the ticket twice. In-process only: with several instances use a DB lock
  private readonly confirming = new Set<string>();

  constructor(
    private readonly repository: TicketsRepository,
    private readonly agent: AgentService,
  ) {}

  async create(dto: CreateTicketDto): Promise<TicketResponseDto | AwaitingConfirmationDto> {
    const threadId = dto.threadId ?? randomUUID();
    const elapsedMs = timer();

    // The agent classifies, prioritizes, tags, alerts and saves the ticket
    const run = await this.agent.processTicket(threadId, dto.userInput);

    if (run.confirmation) {
      this.logger.log('Ticket awaiting confirmation', {
        threadId,
        category: run.state.category,
        priority: run.state.priority,
        elapsedMs: elapsedMs(),
      });
      return Object.assign(new AwaitingConfirmationDto(), {
        threadId,
        category: run.state.category,
        priority: run.state.priority,
        tags: run.state.tags ?? [],
        confirmation: run.confirmation,
      });
    }

    const ticketId = this.savedTicketId(run, threadId, elapsedMs());
    this.logger.log(`Ticket created: id=${ticketId}`, {
      threadId,
      ticketId,
      category: run.state.category,
      priority: run.state.priority,
      tagsCount: run.state.tags?.length ?? 0,
      injectionDetected: run.state.injectionDetected,
      elapsedMs: elapsedMs(),
    });

    return this.findOne(ticketId);
  }

  /** Resumes a paused ticket with the human's decision. */
  async confirm(dto: ConfirmTicketDto): Promise<ConfirmResponseDto> {
    const { threadId, decision } = dto;
    if (this.confirming.has(threadId)) {
      throw new ConflictException('This ticket is already being confirmed');
    }

    this.confirming.add(threadId);
    try {
      const status = await this.agent.confirmationStatus(threadId);
      if (status === 'unknown_thread') throw new NotFoundException(`Thread ${threadId} not found`);
      if (status === 'not_pending') {
        throw new ConflictException('No pending confirmation for this thread');
      }

      const elapsedMs = timer();
      const run = await this.agent.resumeTicket(threadId, decision);

      if (run.state.confirmed !== true) {
        this.logger.log('Ticket rejected, not saved', { threadId, elapsedMs: elapsedMs() });
        return {
          ticketId: null,
          confirmed: false,
          status: 'rejected',
          message: run.state.confirmationMessage,
        };
      }

      const ticketId = this.savedTicketId(run, threadId, elapsedMs());
      const ticket = await this.findOne(ticketId);
      this.logger.log(`Ticket approved and created: id=${ticketId}`, {
        threadId,
        ticketId,
        status: ticket.status,
        elapsedMs: elapsedMs(),
      });
      return { ticketId, confirmed: true, status: ticket.status, message: null };
    } finally {
      this.confirming.delete(threadId);
    }
  }

  // Only a missing ticketId is fatal: the ticket was not persisted.
  // Other errors mean a fallback was used: the ticket is saved and the error is in its history
  private savedTicketId(run: AgentRun, threadId: string, elapsedMs: number): number {
    if (run.state.ticketId === null || run.confirmation) {
      this.logger.error('Ticket processing failed: not saved', {
        threadId,
        error: run.state.error,
        elapsedMs,
      });
      throw new InternalServerErrorException('Ticket processing failed');
    }
    return run.state.ticketId;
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
