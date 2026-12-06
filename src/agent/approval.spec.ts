import { describe, expect, it } from '@jest/globals';
import { findSensitiveKeyword } from './approval';

describe('findSensitiveKeyword', () => {
  it.each([
    ['Please delete my account', 'delete'],
    ['I am deleting old projects, how?', 'delete'],
    ['REFUND my last payment', 'refund'],
    ['I want to change my password', 'change my password'],
    ['Cancel my subscription', 'cancel'],
    ['I want my money back', 'money back'],
  ])('finds a sensitive request: %s', (text, keyword) => {
    expect(findSensitiveKeyword(text)).toBe(keyword);
  });

  it.each(['How do I apply a color preset?', 'I cannot log in', 'The export is broken'])(
    'ignores a regular request: %s',
    (text) => {
      expect(findSensitiveKeyword(text)).toBeUndefined();
    },
  );
});
