import { describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_INPUT_LENGTH } from '../../security/sanitize';
import { CreateTicketDto } from './create-ticket.dto';

async function check(userInput: unknown) {
  const dto = plainToInstance(CreateTicketDto, { userInput });
  const errors = await validate(dto);
  return { dto, failed: errors.flatMap((e) => Object.keys(e.constraints ?? {})) };
}

describe('CreateTicketDto.userInput', () => {
  it('sanitizes the text', async () => {
    const { dto, failed } = await check('  I cannot\u200B log in\u0000  ');
    expect(failed).toEqual([]);
    expect(dto.userInput).toBe('I cannot log in');
  });

  it('rejects empty input', async () => {
    const { failed } = await check('');
    expect(failed).toContain('minLength');
  });

  it('rejects a non-string value', async () => {
    const { failed } = await check(42);
    expect(failed).toContain('isString');
  });

  it('accepts input of normal length', async () => {
    const { failed } = await check('test'.repeat(100));
    expect(failed).toEqual([]);
  });

  it('rejects input made only of invisible characters', async () => {
    const { failed } = await check('\u200B\u200B\u200B\u200B\u200B\u200B');
    expect(failed).toContain('minLength');
  });

  it('rejects oversized input instead of silently truncating it', async () => {
    const { dto, failed } = await check('a'.repeat(MAX_INPUT_LENGTH + 1));
    expect(failed).toContain('maxLength');
    expect(dto.userInput).toHaveLength(MAX_INPUT_LENGTH + 1);
  });
});
