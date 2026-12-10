import { VERSION } from '../version';
import { ConnectionError, errorFromResponse, NotifyError, parseRetryAfter } from './errors';
import { isRetryableResponse, MAX_RETRY_AFTER_MS, retryDelay } from './retry';
import { sleep as defaultSleep, isBrowser, randomUUID, type Sleep } from './runtime';

/** A `fetch`-compatible function. The global `fetch` is used when none is given. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Options accepted by every API call. */
export interface RequestOptions {
  /** Aborts the call, including any retry waiting to happen. The call then rejects with the signal's `reason`. */
  signal?: AbortSignal | undefined;
  /** Milliseconds each attempt may take before it is abandoned (and retried). Overrides the client's `timeout`. */
  timeout?: number | undefined;
  /** How many times the call may be retried. Overrides the client's `maxRetries`. */
  maxRetries?: number | undefined;
  /**
   * The `Idempotency-Key` of a send (`messages.send`, `messages.sendBulk`). By default the SDK
   * generates a UUID v4 per call. The same key is sent on every retry of the call. Ignored by
   * other operations.
   *
   * If you may abort a send (`signal`), pass your own key: an aborted call rejects with the
   * signal's `reason`, which does not carry the generated key, yet the send may already have
   * reached the API. Resend with the same key so it is never sent or billed twice.
   */
  idempotencyKey?: string | undefined;
}

export type QueryValue = string | number | boolean | null | undefined;

/** @internal One API operation, as resources describe it to the transport. */
export interface ApiRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** A path relative to the base URL (`/contacts`), or an absolute URL under the base URL. */
  path: string;
  /** Query parameters. `null` and `undefined` values are left out. */
  query?: Record<string, QueryValue> | undefined;
  /** A JSON request body. */
  body?: unknown;
  /**
   * Whether this is a send (`POST /messages`, `POST /messages/bulk`): it then carries an
   * `Idempotency-Key`, and `409 idempotency_key_in_progress` is retried with the same key.
   */
  send?: boolean;
}

/** @internal A successful API response. */
export interface ApiResponse<T> {
  /** The parsed JSON body; `undefined` when the response had none (`204`). */
  data: T;
  status: number;
  headers: Headers;
  /** The `X-Request-Id` header. */
  requestId: string | null;
}

/** @internal */
export interface TransportOptions {
  token: string;
  baseUrl: string;
  timeout: number;
  maxRetries: number;
  fetch?: FetchLike | undefined;
  sleep?: Sleep | undefined;
  random?: (() => number) | undefined;
}

/**
 * @internal Sends API requests: authentication, timeouts, idempotency keys, retries and
 * error mapping. Resources call `request()`; nothing else talks to `fetch`.
 */
export class Transport {
  readonly baseUrl: string;
  readonly timeout: number;
  readonly maxRetries: number;
  private readonly token: string;
  private readonly fetch: FetchLike;
  private readonly sleep: Sleep;
  private readonly random: () => number;
  private readonly userAgent: string | null;

  constructor(options: TransportOptions) {
    this.token = options.token;
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeout = options.timeout;
    this.maxRetries = options.maxRetries;
    // Call `fetch` as a plain function, never as a method of the transport: browsers and
    // Workers throw "Illegal invocation" when the native fetch gets another `this`. The global
    // is looked up on every call, so polyfills installed later work too.
    const customFetch = options.fetch;
    this.fetch = customFetch
      ? (input, init) => customFetch(input, init)
      : (input, init) => globalThis.fetch(input, init);
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.userAgent = isBrowser() ? null : `notifylk-node/${VERSION}`;
  }

  async request<T>(request: ApiRequest, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    const { signal } = options;
    const maxRetries = Math.max(0, options.maxRetries ?? this.maxRetries);
    const timeout = options.timeout ?? this.timeout;
    const send = request.send === true;
    const url = this.buildUrl(request.path, request.query);
    const headers = this.buildHeaders(request.body !== undefined);
    // One key per call, reused on every retry: the API then never sends or bills twice. Errors
    // carry it, so the caller can resend with the same key.
    const idempotencyKey = send ? (options.idempotencyKey ?? randomUUID()) : undefined;
    if (idempotencyKey !== undefined) {
      headers.set('Idempotency-Key', idempotencyKey);
    }
    const init: RequestInit = { method: request.method, headers };
    if (request.body !== undefined) {
      init.body = JSON.stringify(request.body);
    }

    for (let retry = 0; ; retry++) {
      if (signal?.aborted) {
        throw signal.reason;
      }

      let response: Response;
      let data: unknown;
      try {
        ({ response, data } = await this.attempt(url, init, timeout, signal, idempotencyKey));
      } catch (error) {
        if (error instanceof ConnectionError && retry < maxRetries) {
          await this.sleep(retryDelay(retry, null, this.random), signal);
          continue;
        }
        throw error;
      }

      if (response.ok) {
        return {
          data: data as T,
          status: response.status,
          headers: response.headers,
          requestId: response.headers.get('x-request-id'),
        };
      }

      const error = errorFromResponse(response.status, response.headers, data, idempotencyKey);
      const context = { method: request.method, send };
      if (retry < maxRetries && isRetryableResponse(response.status, error.code, context)) {
        const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
        // A wait longer than the cap is the caller's call: retrying early would only fail again.
        if (retryAfter !== null && retryAfter * 1000 > MAX_RETRY_AFTER_MS) {
          throw error;
        }
        await this.sleep(retryDelay(retry, retryAfter, this.random), signal);
        continue;
      }
      throw error;
    }
  }

  /** One attempt: the request and its body, under the timeout and the caller's signal. */
  private async attempt(
    url: string,
    init: RequestInit,
    timeout: number,
    signal: AbortSignal | undefined,
    idempotencyKey: string | undefined,
  ): Promise<{ response: Response; data: unknown }> {
    const controller = new AbortController();
    let timedOut = false;
    const timer =
      timeout > 0 && Number.isFinite(timeout)
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeout)
        : undefined;
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const response = await this.fetch(url, { ...init, signal: controller.signal });
      const text = await response.text();
      return { response, data: parseBody(text, response, idempotencyKey) };
    } catch (error) {
      if (signal?.aborted) {
        throw signal.reason;
      }
      if (timedOut) {
        throw new ConnectionError(`The request timed out after ${timeout} ms.`, {
          timedOut: true,
          idempotencyKey,
          cause: error,
        });
      }
      if (error instanceof NotifyError) {
        throw error;
      }
      const reason = error instanceof Error ? error.message : String(error);
      throw new ConnectionError(`Could not reach the Notify.lk API: ${reason}`, {
        idempotencyKey,
        cause: error,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private buildUrl(path: string, query: Record<string, QueryValue> | undefined): string {
    let url: URL;
    if (/^https?:\/\//i.test(path)) {
      url = new URL(path);
      if (!isUnderBaseUrl(url, this.baseUrl)) {
        // Never send the token anywhere but the API.
        throw new NotifyError(`Refusing to send a request to ${url.href}, outside the base URL.`);
      }
    } else {
      url = new URL(this.baseUrl + (path.startsWith('/') ? path : `/${path}`));
    }
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== null && value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  private buildHeaders(hasBody: boolean): Headers {
    const headers = new Headers({
      Accept: 'application/json',
      Authorization: `Bearer ${this.token}`,
    });
    if (hasBody) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.userAgent !== null) {
      headers.set('User-Agent', this.userAgent);
    }
    return headers;
  }
}

function parseBody(text: string, response: Response, idempotencyKey: string | undefined): unknown {
  if (text === '') {
    return undefined;
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!/[/+]json\b/i.test(contentType)) {
    return text;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!response.ok) {
      // The error is built from the status; keep the raw text.
      return text;
    }
    throw new NotifyError('The API answered with a body that is not valid JSON.', {
      status: response.status,
      requestId: response.headers.get('x-request-id'),
      headers: response.headers,
      idempotencyKey,
      cause: error,
    });
  }
}

/**
 * Whether `url` lies under `baseUrl`: the same origin, and a path inside the base path
 * (`https://gw.example/notify/v2/contacts` is under `https://gw.example/notify/v2`).
 */
export function isUnderBaseUrl(url: string | URL, baseUrl: string): boolean {
  let target: URL;
  let base: URL;
  try {
    target = new URL(url);
    base = new URL(baseUrl);
  } catch {
    return false;
  }
  const basePath = base.pathname.replace(/\/+$/, '');
  return (
    target.origin === base.origin &&
    (target.pathname === basePath || target.pathname.startsWith(`${basePath}/`))
  );
}
