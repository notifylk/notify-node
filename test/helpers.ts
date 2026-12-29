import { vi } from 'vitest';
import { Notify, type NotifyOptions } from '../src';

export interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
  signal: AbortSignal | undefined;
}

type Reply = Response | Error | ((call: RecordedCall) => Response | Promise<Response>);

export const REQUEST_ID = '01a1bc72-a77a-7307-ad47-895ae96b51e4';

/** A JSON response with an `X-Request-Id`, like the API's. */
export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': REQUEST_ID, ...headers },
  });
}

/** An error response in the API's envelope. */
export function apiError(
  status: number,
  code: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Response {
  return json(
    status,
    {
      error: {
        code,
        message: `Message for ${code}.`,
        request_id: REQUEST_ID,
        doc_url: 'https://app.notify.lk/developers/playground',
        ...extra,
      },
    },
    headers,
  );
}

/** A fetch that never answers, until its signal aborts. */
export const hang: Reply = (call) =>
  new Promise((_resolve, reject) => {
    call.signal?.addEventListener('abort', () => reject(call.signal?.reason), { once: true });
  });

/**
 * A mocked `fetch` answering each call with the next reply. A reply can be a Response, an
 * Error to throw (a network error), or a function of the call.
 */
export function mockFetch(...replies: Reply[]) {
  const calls: RecordedCall[] = [];
  const fetch = vi.fn(async (input: string, init: RequestInit): Promise<Response> => {
    const call: RecordedCall = {
      url: input,
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? init.body : undefined,
      signal: init.signal ?? undefined,
    };
    calls.push(call);
    const reply = replies.shift();
    if (reply === undefined) {
      throw new Error(`Unexpected request ${call.method} ${call.url}`);
    }
    if (reply instanceof Error) {
      throw reply;
    }
    return typeof reply === 'function' ? reply(call) : reply;
  });
  return { fetch, calls };
}

/** A client on a mocked fetch whose retry waits resolve at once and are recorded. */
export function client(fetch: NotifyOptions['fetch'], options: Partial<NotifyOptions> = {}) {
  const sleep = vi.fn(async (_ms: number, _signal?: AbortSignal) => {});
  const notify = new Notify({ token: 'test-token', fetch, sleep, random: () => 0.5, ...options });
  return { notify, sleep };
}

export const networkError = () => new TypeError('fetch failed');
