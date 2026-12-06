// Business rule: requests that would change or remove customer data need a human's approval

/** Phrases that mark a sensitive request (matched case-insensitively as substrings). */
export const SENSITIVE_KEYWORDS: readonly string[] = [
  'удалить',
  'сбросить',
  'изменить пароль',
  'отменить',
  'вернуть деньги',
  'refund',
  'delete',
  'reset',
];

/** Returns the first sensitive keyword found in the text, if any. */
export function findSensitiveKeyword(text: string): string | undefined {
  const lower = text.toLowerCase();
  return SENSITIVE_KEYWORDS.find((keyword) => lower.includes(keyword));
}
