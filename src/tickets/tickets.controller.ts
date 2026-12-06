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
import { AwaitingConfirmationDto } from './dto/confirmation-response.dto';
import { ListTicketsQuery } from './dto/list-tickets.query';

@Controller('tickets')
export class TicketsController {
  constructor(private readonly service: TicketsService) {}

  // Runs the agent (classify, prioritize, tag, alert, save) and returns the saved ticket (201),
  // or 202 when a sensitive ticket waits for a human decision (POST /tickets/confirm)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateTicketDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.service.create(dto);
    if (result instanceof AwaitingConfirmationDto) res.status(HttpStatus.ACCEPTED);
    return result;
  }

  // Approves ("yes": the ticket is saved, in progress) or rejects ("no": nothing is saved)
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@Body() dto: ConfirmTicketDto) {
    return this.service.confirm(dto);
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
