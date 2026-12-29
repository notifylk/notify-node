import type { components } from '../generated/openapi';

/**
 * An error `code` from the API. The spec may add codes within v2, so any other string can
 * arrive too: branch on the codes you know and fall back to the error class or `status`.
 */
export type ErrorCode =
  | components['schemas']['ErrorEnvelope']['error']['code']
  | (string & Record<never, never>);

export interface NotifyErrorInit {
  code?: ErrorCode | null;
  status?: number | null;
  details?: Record<string, unknown> | null;
  requestId?: string | null;
  docUrl?: string | null;
  headers?: Headers | null;
  idempotencyKey?: string | undefined;
  cause?: unknown;
}

/**
 * The base class of every error the SDK throws for an API call. A caller's own abort is the
 * one exception: it rejects with the signal's `reason`, as `fetch` does.
 */
export class NotifyError extends Error {
  override name = 'NotifyError';
  /** The API's error `code`, e.g. `validation_failed`. `null` when there was no API error body. */
  readonly code: ErrorCode | null;
  /** The HTTP status. `null` when no response arrived (see `ConnectionError`). */
  readonly status: number | null;
  /** Machine-readable extras for some codes, e.g. `required` and `available` on `insufficient_balance`. */
  readonly details: Record<string, unknown>;
  /** The `X-Request-Id` of the response. Quote it to support. */
  readonly requestId: string | null;
  /** Link to the API reference for the error. */
  readonly docUrl: string | null;
  /** The response headers, when a response arrived. */
  readonly headers: Headers | null;
  /**
   * The `Idempotency-Key` a send (`messages.send`, `messages.sendBulk`) used, whether the SDK
   * generated it or you passed it; `undefined` for other operations.
   *
   * After a `ConnectionError` or a `503`, resend with this key (the `idempotencyKey` option):
   * the API never sends or bills it twice. After a `500` (or another `5xx`), don't: the API
   * replays that error to the key for 24 hours. Check what was sent (e.g.
   * `messages.list({ client_ref })`) and resend only what's missing, with a new key. After
   * `409 idempotency_key_in_progress`, resend with this key a little later; after
   * `409 idempotency_key_interrupted`, check the campaigns in `details.campaign_ids` and send
   * anything missing with a new key. A send you abort rejects with the signal's `reason`
   * instead, without this key: if you may abort a send, pass your own `idempotencyKey`.
   */
  readonly idempotencyKey?: string;

  constructor(message: string, init: NotifyErrorInit = {}) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.code = init.code ?? null;
    this.status = init.status ?? null;
    this.details = init.details ?? {};
    this.requestId = init.requestId ?? null;
    this.docUrl = init.docUrl ?? null;
    this.headers = init.headers ?? null;
    if (init.idempotencyKey !== undefined) {
      this.idempotencyKey = init.idempotencyKey;
    }
  }
}

/** `401`: a missing, invalid, expired or revoked token. */
export class AuthenticationError extends NotifyError {
  override name = 'AuthenticationError';
}

/**
 * `403`: the account is inactive, its phone number is not verified, API v2 is not enabled, the
 * token lacks a scope, or it may not use the sender ID (`sender_id_not_allowed`).
 */
export class PermissionError extends NotifyError {
  override name = 'PermissionError';
}

/**
 * `404`: an unknown path, a resource that does not exist on your account, or a message or
 * campaign of a sender ID the token may not use.
 */
export class NotFoundError extends NotifyError {
  override name = 'NotFoundError';
}

/** `422`: the request was rejected by validation or a business rule. */
export class ValidationError extends NotifyError {
  override name = 'ValidationError';
  /** Per-field messages, e.g. `{ 'to.0': ['The to.0 field must be ...'] }`. Empty unless `validation_failed`. */
  readonly fields: Record<string, string[]>;

  constructor(
    message: string,
    init: NotifyErrorInit & { fields?: Record<string, string[]> | null } = {},
  ) {
    super(message, init);
    this.fields = init.fields ?? {};
  }
}

/** `402 insufficient_balance`: see `details.required` and `details.available`. */
export class InsufficientBalanceError extends NotifyError {
  override name = 'InsufficientBalanceError';
}

/** `429 rate_limited`, after the SDK's retries ran out. */
export class RateLimitError extends NotifyError {
  override name = 'RateLimitError';
  /** Seconds to wait before retrying, from `Retry-After`. `null` when the header is missing. */
  readonly retryAfter: number | null;

  constructor(message: string, init: NotifyErrorInit & { retryAfter?: number | null } = {}) {
    super(message, init);
    this.retryAfter = init.retryAfter ?? null;
  }
}

/**
 * An `Idempotency-Key` problem: `idempotency_key_in_progress` (after the SDK's retries ran
 * out), `idempotency_key_interrupted` (see `details.campaign_ids`), `idempotency_key_reused`
 * or `invalid_idempotency_key`.
 */
export class IdempotencyError extends NotifyError {
  override name = 'IdempotencyError';
}

/** `5xx`: the API failed or is unavailable. */
export class ServerError extends NotifyError {
  override name = 'ServerError';
}

/** No response arrived: a network error or a timeout. */
export class ConnectionError extends NotifyError {
  override name = 'ConnectionError';
  /** Whether the request timed out (the `timeout` option), as opposed to a network error. */
  readonly timedOut: boolean;

  constructor(message: string, init: NotifyErrorInit & { timedOut?: boolean } = {}) {
    super(message, init);
    this.timedOut = init.timedOut ?? false;
  }
}

type ErrorClass = new (message: string, init: NotifyErrorInit) => NotifyError;

const classByCode: Record<string, ErrorClass> = {
  unauthenticated: AuthenticationError,
  insufficient_balance: InsufficientBalanceError,
  account_inactive: PermissionError,
  api_access_not_enabled: PermissionError,
  insufficient_scope: PermissionError,
  phone_not_verified: PermissionError,
  sender_id_not_allowed: PermissionError,
  forbidden: PermissionError,
  not_found: NotFoundError,
  validation_failed: ValidationError,
  unsupported_destination: ValidationError,
  invalid_sender_id: ValidationError,
  no_valid_recipients: ValidationError,
  invalid_idempotency_key: IdempotencyError,
  idempotency_key_in_progress: IdempotencyError,
  idempotency_key_interrupted: IdempotencyError,
  idempotency_key_reused: IdempotencyError,
  rate_limited: RateLimitError,
  server_error: ServerError,
  service_unavailable: ServerError,
};

function classByStatus(status: number): ErrorClass {
  switch (status) {
    case 401:
      return AuthenticationError;
    case 402:
      return InsufficientBalanceError;
    case 403:
      return PermissionError;
    case 404:
      return NotFoundError;
    case 422:
      return ValidationError;
    case 429:
      return RateLimitError;
    default:
      return status >= 500 ? ServerError : NotifyError;
  }
}

/**
 * Parses `Retry-After` (seconds, or an HTTP date) into seconds from `now`. Returns `null`
 * when it is missing or invalid.
 */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null || value.trim() === '') {
    return null;
  }
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  // An HTTP date names its weekday and month, e.g. `Fri, 10 Jul 2026 09:30:00 GMT`.
  const date = /[a-z]/i.test(trimmed) ? Date.parse(trimmed) : Number.NaN;
  if (Number.isNaN(date)) {
    return null;
  }
  return Math.max(0, (date - now) / 1000);
}

interface ErrorBody {
  code?: unknown;
  message?: unknown;
  fields?: unknown;
  details?: unknown;
  request_id?: unknown;
  doc_url?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/**
 * Builds the error for a non-2xx response: by the API's error `code` when the SDK knows it,
 * otherwise by HTTP status.
 */
export function errorFromResponse(
  status: number,
  headers: Headers,
  body: unknown,
  idempotencyKey?: string,
): NotifyError {
  const error: ErrorBody = isObject(body) && isObject(body.error) ? body.error : {};
  const code = stringOrNull(error.code);
  const ErrorType = (code !== null ? classByCode[code] : undefined) ?? classByStatus(status);
  const message = stringOrNull(error.message) ?? `The API answered with HTTP ${status}.`;
  const init = {
    code,
    status,
    details: isObject(error.details) ? error.details : null,
    requestId: headers.get('x-request-id') ?? stringOrNull(error.request_id),
    docUrl: stringOrNull(error.doc_url),
    headers,
    fields: isObject(error.fields) ? (error.fields as Record<string, string[]>) : null,
    retryAfter: parseRetryAfter(headers.get('retry-after')),
    idempotencyKey,
  };
  return new ErrorType(message, init);
}
