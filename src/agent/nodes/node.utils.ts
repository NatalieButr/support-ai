// Shared helpers for agent nodes

/** Appends a step to the reasoning trail: "a | b | c". */
export function appendReasoning(prev: string | null, part: string): string {
  return prev ? `${prev} | ${part}` : part;
}

/** Appends an error code to the accumulated error string. */
export function appendError(prev: string | null, part: string): string {
  return prev ? `${prev}; ${part}` : part;
}

/** Extracts a safe message from an unknown thrown value. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Normalizes a one-word LLM answer: "Technical." -> "technical". */
export function normalizeWord(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z_]/g, '');
}
