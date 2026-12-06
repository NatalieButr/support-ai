// Business rule: requests that would change or remove customer data need a human's approval

/**
 * Phrases that mark a sensitive request. Matched case-insensitively at the start of a word,
 * so word forms count ("deleting", "refunded") but "reset" inside "preset" does not.
 */
export const SENSITIVE_KEYWORDS: readonly string[] = [
  'delete',
  'reset',
  'change password',
  'change my password',
  'cancel',
  'refund',
  'money back',
];

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Stems for keywords whose word forms drop a letter: "delete" -> "deleting"
const STEMS: Readonly<Record<string, string>> = { delete: 'delet' };

const KEYWORD_PATTERNS = SENSITIVE_KEYWORDS.map(
  (keyword) => [keyword, new RegExp(`\\b${escapeRegExp(STEMS[keyword] ?? keyword)}`, 'i')] as const,
);

/** Returns the first sensitive keyword found in the text, if any. */
export function findSensitiveKeyword(text: string): string | undefined {
  return KEYWORD_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0];
}
