import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AgentService, type AgentRun, type ThreadInfo } from '../agent/agent.service';
import { ChatMessageDto, ChatResponseDto } from './dto/chat.dto';
import type { AgentStateType } from '../agent/state';
import type { ConfirmationRequest } from '../agent/nodes/confirmation.node';
import { TicketsRepository } from './tickets.repository';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { ConfirmTicketDto } from './dto/confirm-ticket.dto';
import { ListTicketsQuery } from './dto/list-tickets.query';
import { TicketResponseDto } from './dto/ticket-response.dto';
import {
  AwaitingConfirmationDto,
  ConfirmResponseDto,
  DialogClosedDto,
} from './dto/confirmation-response.dto';

const timer = () => {
  const start = performance.now();
  return () => Math.round((performance.now() - start) * 100) / 100;
};

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  // Threads with a graph run in progress. Parallel runs on one thread would save a ticket twice
  // (two "yes"), mix up the dialog history (two messages) or both pass the "thread exists" check.
  // In-process only: with several instances use a DB lock
  private readonly busyThreads = new Set<string>();

  constructor(
    private readonly repository: TicketsRepository,
    private readonly agent: AgentService,
  ) {}

  async create(
    dto: CreateTicketDto,
  ): Promise<TicketResponseDto | AwaitingConfirmationDto | DialogClosedDto> {
    const threadId = dto.threadId ?? randomUUID();
    return this.withThreadLock(threadId, () => this.createInThread(threadId, dto.userInput));
  }

  private async createInThread(
    threadId: string,
    userInput: string,
  ): Promise<TicketResponseDto | AwaitingConfirmationDto | DialogClosedDto> {
    // One ticket per thread: follow-ups go to the chat endpoint
    if (await this.agent.inspectThread(threadId)) {
      throw new ConflictException(
        `Thread ${threadId} already exists. Use POST /tickets/chat/${threadId}/messages`,
      );
    }

    const elapsedMs = timer();
    // The agent answers, classifies, prioritizes, tags, alerts and saves the ticket
    const run = await this.agent.processTicket(threadId, userInput);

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
        ...this.dialogFields(run),
      });
    }

    // A goodbye is answered and closes the dialog without a ticket: not a failure
    if (run.state.dialogClosed && run.state.ticketId === null) {
      this.logger.log('Dialog closed, no ticket created', { threadId, elapsedMs: elapsedMs() });
      return Object.assign(new DialogClosedDto(), { threadId, ...this.dialogFields(run) });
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

    return Object.assign(await this.findOne(ticketId), this.dialogFields(run));
  }

  private dialogFields(run: AgentRun) {
    return { lastResponse: run.state.lastResponse, messagesCount: run.state.messages?.length ?? 0 };
  }

  /** Adds a message to an existing dialog and returns the updated conversation. */
  async sendMessage(threadId: string, dto: ChatMessageDto): Promise<ChatResponseDto> {
    return this.withThreadLock(threadId, async () => {
      const thread = await this.requireThread(threadId);
      if (thread.state.dialogClosed) throw new ConflictException('The dialog is closed');
      if (thread.confirmation) {
        throw new ConflictException('The ticket is awaiting confirmation (POST /tickets/confirm)');
      }

      const elapsedMs = timer();
      // A message to a thread without a ticket starts a new one, which may need approval too:
      // then the answer carries the question in "confirmation"
      const run = await this.agent.sendMessage(thread, threadId, dto.content);

      this.logger.log('Dialog updated', {
        threadId,
        messagesCount: run.state.messages.length,
        dialogClosed: run.state.dialogClosed,
        ticketId: run.state.ticketId,
        awaitingConfirmation: run.confirmation !== null,
        elapsedMs: elapsedMs(),
      });
      return this.toChatResponse(threadId, run.state, run.confirmation);
    });
  }

  /** The dialog as stored in the checkpoint, without running the agent. */
  async getChat(threadId: string): Promise<ChatResponseDto> {
    const thread = await this.requireThread(threadId);
    return this.toChatResponse(threadId, thread.state, thread.confirmation);
  }

  /** Resumes a paused ticket with the human's decision. */
  async confirm(dto: ConfirmTicketDto): Promise<ConfirmResponseDto> {
    const { threadId, decision } = dto;
    return this.withThreadLock(threadId, async () => {
      const thread = await this.requireThread(threadId);
      if (!thread.confirmation) {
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
    });
  }

  private async requireThread(threadId: string): Promise<ThreadInfo> {
    const thread = await this.agent.inspectThread(threadId);
    if (!thread) throw new NotFoundException(`Thread ${threadId} not found`);
    return thread;
  }

  private async withThreadLock<T>(threadId: string, fn: () => Promise<T>): Promise<T> {
    if (this.busyThreads.has(threadId)) {
      throw new ConflictException('Another request for this thread is in progress');
    }
    this.busyThreads.add(threadId);
    try {
      return await fn();
    } finally {
      this.busyThreads.delete(threadId);
    }
  }

  private toChatResponse(
    threadId: string,
    state: AgentStateType,
    confirmation: ConfirmationRequest | null,
  ): ChatResponseDto {
    return {
      threadId,
      messages: state.messages ?? [],
      lastResponse: state.lastResponse ?? null,
      done: state.dialogClosed ?? false,
      ticketId: state.ticketId ?? null,
      category: state.category ?? null,
      priority: state.priority ?? null,
      confirmation,
    };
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
