import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { TicketsService } from './tickets.service';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { ConfirmTicketDto } from './dto/confirm-ticket.dto';
import { ChatMessageDto } from './dto/chat.dto';
import { ThreadParams } from './dto/thread-id';
import { AwaitingConfirmationDto, DialogClosedDto } from './dto/confirmation-response.dto';
import { ListTicketsQuery } from './dto/list-tickets.query';

@Controller('tickets')
export class TicketsController {
  constructor(private readonly service: TicketsService) {}

  // Runs the agent (classify, prioritize, tag, alert, save) and returns the saved ticket (201),
  // 202 when a sensitive ticket waits for a human decision (POST /tickets/confirm),
  // or 200 when the message was only a goodbye (no ticket)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateTicketDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.service.create(dto);
    if (result instanceof AwaitingConfirmationDto) res.status(HttpStatus.ACCEPTED);
    if (result instanceof DialogClosedDto) res.status(HttpStatus.OK);
    return result;
  }

  // Approves ("yes": the ticket is saved, in progress) or rejects ("no": nothing is saved)
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@Body() dto: ConfirmTicketDto) {
    return this.service.confirm(dto);
  }

  // Follow-up message in the dialog started by POST /tickets
  @Post('chat/:threadId/messages')
  @HttpCode(HttpStatus.OK)
  sendMessage(@Param() { threadId }: ThreadParams, @Body() dto: ChatMessageDto) {
    return this.service.sendMessage(threadId, dto);
  }

  // Dialog history from the checkpoint, e.g. to restore a chat UI after a reload
  @Get('chat/:threadId')
  getChat(@Param() { threadId }: ThreadParams) {
    return this.service.getChat(threadId);
  }

  @Get()
  findMany(@Query() query: ListTicketsQuery) {
    return this.service.findMany(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOne(id);
  }
}
