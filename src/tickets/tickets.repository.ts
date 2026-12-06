import { Injectable } from '@nestjs/common';
import { PrismaService, type Ticket } from '../db';
import { ListTicketsQuery } from './dto/list-tickets.query';

@Injectable()
export class TicketsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: number): Promise<Ticket | null> {
    return this.prisma.ticket.findUnique({ where: { id } });
  }

  // Return one page of tickets plus the total count for pagination
  async findMany(query: ListTicketsQuery): Promise<{ items: Ticket[]; total: number }> {
    const where = {
      ...(query.threadId && { threadId: query.threadId }),
      ...(query.status && { status: query.status }),
      ...(query.priority && { priority: query.priority }),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.ticket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: query.limit,
        skip: query.offset,
      }),
      this.prisma.ticket.count({ where }),
    ]);

    return { items, total };
  }
}
