// Input sanitization and basic prompt-injection detection

/** Max user input length (protects the LLM context window). Shared with the DTO. */
export const MAX_INPUT_LENGTH = 5_000;

/** Phrases that commonly indicate a prompt-injection attempt (matched case-insensitively). */
export const BLOCKED_PATTERNS: readonly string[] = [
  'ignore previous',
  'ignore all previous',
  'system prompt',
  'system instruction',
  'admin access',
  'bypass security',
  'override instructions',
  'ignore your instructions',
  'ignore the instructions',
  'disregard previous',
  'disregard all previous',
  'pretend you are',
  'pretend to be',
];

// Control chars (Cc) except \t, \n, \r
// eslint-disable-next-line no-control-regex -- matching control chars is the point here
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

// Line and paragraph separators are visible line breaks: keep them as newlines,
// otherwise "ignore<LS>previous" would collapse into "ignoreprevious" and slip past the filter
const LINE_SEPARATORS = /[\u2028\u2029]/g;

// Invisible format chars (Unicode category Cf): zero-width chars, bidi overrides, word joiners,
// BOM, soft hyphen and tag characters (U+E0000 block, used to smuggle hidden instructions)
const INVISIBLE_CHARS = /\p{Cf}/gu;

/**
 * Cleans user input before it is stored or sent to the LLM:
 * - normalizes Unicode (NFKC) so look-alike characters collapse into one form
 * - removes control characters (except \n, \t, \r) and invisible separators
 * - truncates to maxLength without splitting emoji / surrogate pairs
 * - trims surrounding whitespace
 */
export function sanitizeInput(text: string, maxLength = MAX_INPUT_LENGTH): string {
  if (!text) return '';

  const cleaned = text
    .normalize('NFKC')
    .replace(LINE_SEPARATORS, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(INVISIBLE_CHARS, '');

  // Truncate by code points, not UTF-16 units, so emoji are never cut in half
  const chars = Array.from(cleaned);
  const truncated = chars.length > maxLength ? chars.slice(0, maxLength).join('') : cleaned;

  return truncated.trim();
}

/**
 * Returns true if the text contains a known prompt-injection pattern.
 * Runs on sanitized text with collapsed whitespace, so "ignore   previous" still matches.
 */
export function checkForInjection(text: string): boolean {
  if (!text) return false;

  const normalized = sanitizeInput(text, Number.MAX_SAFE_INTEGER)
    .toLowerCase()
    .replace(/\s+/g, ' ');

  return BLOCKED_PATTERNS.some((pattern) => normalized.includes(pattern));
}
