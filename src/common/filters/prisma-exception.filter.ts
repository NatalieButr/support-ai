import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client';

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();

    // Map known Prisma error codes to HTTP statuses
    const statusByCode: Record<string, HttpStatus> = {
      P2002: HttpStatus.CONFLICT, // unique constraint violation
      P2025: HttpStatus.NOT_FOUND, // record not found
      P2003: HttpStatus.BAD_REQUEST, // foreign key constraint failed
    };
    const status = statusByCode[error.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;

    // Log full details server-side, return a generic message to the client
    this.logger.error(`Prisma error ${error.code}: ${error.message}`);
    response.status(status).json({ statusCode: status, error: error.code });
  }
}
