import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListTicketsQuery } from './list-tickets.query';

async function failed(query: Record<string, unknown>) {
  const errors = await validate(plainToInstance(ListTicketsQuery, query), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((e) => e.property);
}

describe('ListTicketsQuery.threadId', () => {
  it('is optional', async () => {
    expect(await failed({})).toEqual([]);
  });

  it('accepts a threadId in the same format as ticket creation', async () => {
    expect(await failed({ threadId: '99c820da-497c-4125-b4bc-0b3df8487951' })).toEqual([]);
    expect(await failed({ threadId: 'log_check-1' })).toEqual([]);
  });

  it.each(['a b', 'x'.repeat(65), "1' OR '1'='1"])(
    'rejects an invalid threadId: %s',
    async (id) => {
      expect(await failed({ threadId: id })).toEqual(['threadId']);
    },
  );
});
