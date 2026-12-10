/** First backoff delay, in milliseconds. Doubles on every retry. */
export const INITIAL_RETRY_DELAY_MS = 500;
/** Longest backoff delay, in milliseconds, when the API sends no `Retry-After`. */
export const MAX_RETRY_DELAY_MS = 8_000;
/**
 * Longest wait the SDK accepts from `Retry-After`, in milliseconds. When the API asks for
 * longer, the call fails at once with the error (its `retryAfter` says how long to wait).
 */
export const MAX_RETRY_AFTER_MS = 60_000;

export interface RetryContext {
  method: string;
  /** Whether the request is a send (`POST /messages`, `POST /messages/bulk`). */
  send: boolean;
}

/**
 * Whether a response may be retried, following the API's rules:
 * - every request: `429` and `503`;
 * - sends: also `409 idempotency_key_in_progress` (with the same key);
 * - `GET`s: also every other `5xx`.
 * Never any other `4xx`, and never a send's `500`, which the API replays for the key's lifetime.
 * (Network errors and timeouts are retried for every request; that decision is the transport's.)
 */
export function isRetryableResponse(
  status: number,
  code: string | null,
  context: RetryContext,
): boolean {
  if (status === 429 || status === 503) {
    return true;
  }
  if (context.send && status === 409 && code === 'idempotency_key_in_progress') {
    return true;
  }
  return context.method === 'GET' && status >= 500 && status <= 599;
}

/**
 * The delay before retry number `retry` (0 for the first retry), in milliseconds.
 * `Retry-After` wins when present (the transport never waits past `MAX_RETRY_AFTER_MS`).
 * Otherwise exponential backoff with jitter: a random delay between half and all of
 * `INITIAL_RETRY_DELAY_MS * 2^retry`, capped at `MAX_RETRY_DELAY_MS`.
 */
export function retryDelay(
  retry: number,
  retryAfterSeconds: number | null,
  random: () => number = Math.random,
): number {
  if (retryAfterSeconds !== null) {
    return Math.min(retryAfterSeconds * 1000, MAX_RETRY_AFTER_MS);
  }
  const ceiling = Math.min(INITIAL_RETRY_DELAY_MS * 2 ** retry, MAX_RETRY_DELAY_MS);
  return Math.round(ceiling / 2 + (random() * ceiling) / 2);
}
