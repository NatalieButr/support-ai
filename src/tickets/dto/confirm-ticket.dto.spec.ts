import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConfirmTicketDto } from './confirm-ticket.dto';

const errorsFor = async (body: object) =>
  (await validate(plainToInstance(ConfirmTicketDto, body))).map((e) => e.property);

describe('ConfirmTicketDto', () => {
  it.each(['yes', 'no'])('accepts decision "%s"', async (decision) => {
    expect(await errorsFor({ threadId: 'hil-1', decision })).toEqual([]);
  });

  it.each(['YES', 'y', 'maybe', ''])('rejects decision "%s"', async (decision) => {
    expect(await errorsFor({ threadId: 'hil-1', decision })).toEqual(['decision']);
  });

  it('requires a valid threadId', async () => {
    expect(await errorsFor({ decision: 'yes' })).toEqual(['threadId']);
    expect(await errorsFor({ threadId: 'bad id!', decision: 'yes' })).toEqual(['threadId']);
  });
});
