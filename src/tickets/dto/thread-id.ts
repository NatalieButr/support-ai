// One rule for threadId everywhere it is accepted (create body, list filter)
export const THREAD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const THREAD_ID_MESSAGE =
  'threadId may contain only letters, digits, "_" and "-" (max 64 chars)';
