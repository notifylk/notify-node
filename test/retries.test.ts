import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AuthenticationError,
  ConnectionError,
  IdempotencyError,
  NotFoundError,
  NotifyError,
  RateLimitError,
  ServerError,
  ValidationError,
} from '../src';
import { MAX_RETRY_AFTER_MS, retryDelay } from '../src/core/retry';
import type { ApiRequest } from '../src/core/transport';
import { apiError, client, json, mockFetch, networkError } from './helpers';

const get: ApiRequest = { method: 'GET', path: '/messages' };
const send: ApiRequest = {
  method: 'POST',
  path: '/messages',
  body: { to: '+94771234567' },
  send: true,
};
const create: ApiRequest = { method: 'POST', path: '/contacts', body: { mobile: '+94771234567' } };
const update: ApiRequest = { method: 'PATCH', path: '/contacts/ct_1', body: {} };
const remove: ApiRequest = { method: 'DELETE', path: '/contacts/ct_1' };
const cancel: ApiRequest = { method: 'POST', path: '/campaigns/cmp_1/cancel' };

const everyRequest = { get, send, create, update, remove, cancel };

afterEach(() => {
  vi.useRealTimers();
});

describe('retries for every request', () => {
  it.each(Object.entries(everyRequest))('retries a network error on %s', async (_name, request) => {
    const { fetch, calls } = mockFetch(networkError(), json(200, {}));
    const { notify, sleep } = client(fetch);

    await notify.transport.request(request);

    expect(calls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it.each(Object.entries(everyRequest))('retries 429 on %s', async (_name, request) => {
    const { fetch, calls } = mockFetch(
      apiError(429, 'rate_limited', {}, { 'retry-after': '1' }),
      json(200, {}),
    );
    const { notify } = client(fetch);

    await notify.transport.request(request);

    expect(calls).toHaveLength(2);
  });

  it.each(Object.entries(everyRequest))('retries 503 on %s', async (_name, request) => {
    const { fetch, calls } = mockFetch(apiError(503, 'service_unavailable'), json(200, {}));
    const { notify } = client(fetch);

    await notify.transport.request(request);

    expect(calls).toHaveLength(2);
  });

  it('gives up after maxRetries and throws the last error', async () => {
    const { fetch, calls } = mockFetch(
      apiError(429, 'rate_limited', {}, { 'retry-after': '1' }),
      apiError(429, 'rate_limited', {}, { 'retry-after': '1' }),
      apiError(429, 'rate_limited', {}, { 'retry-after': '7' }),
    );
    const { notify, sleep } = client(fetch);

    const error = await notify.transport.request(get).catch((e: unknown) => e);

    expect(calls).toHaveLength(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).retryAfter).toBe(7);
  });

  it('throws a ConnectionError when network errors outlast the retries', async () => {
    const { fetch, calls } = mockFetch(networkError(), networkError(), networkError());
    const { notify } = client(fetch);

    const error = await notify.transport.request(get).catch((e: unknown) => e);

    expect(calls).toHaveLength(3);
    expect(error).toBeInstanceOf(ConnectionError);
    expect(error).toBeInstanceOf(NotifyError);
    expect((error as ConnectionError).status).toBeNull();
    expect((error as ConnectionError).timedOut).toBe(false);
    expect((error as ConnectionError).cause).toBeInstanceOf(TypeError);
  });

  it('honours the client maxRetries', async () => {
    const { fetch, calls } = mockFetch(networkError(), networkError());
    const { notify } = client(fetch, { maxRetries: 1 });

    await expect(notify.transport.request(get)).rejects.toBeInstanceOf(ConnectionError);
    expect(calls).toHaveLength(2);
  });

  it('honours a per-call maxRetries', async () => {
    const { fetch, calls } = mockFetch(apiError(503, 'service_unavailable'));
    const { notify, sleep } = client(fetch);

    await expect(notify.transport.request(get, { maxRetries: 0 })).rejects.toBeInstanceOf(
      ServerError,
    );
    expect(calls).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('retries for sends', () => {
  it('retries 409 idempotency_key_in_progress', async () => {
    const { fetch, calls } = mockFetch(apiError(409, 'idempotency_key_in_progress'), json(201, {}));
    const { notify } = client(fetch);

    await notify.transport.request(send);

    expect(calls).toHaveLength(2);
  });

  it('does not retry 409 idempotency_key_interrupted', async () => {
    const { fetch, calls } = mockFetch(
      apiError(409, 'idempotency_key_interrupted', { details: { campaign_ids: ['cmp_1'] } }),
    );
    const { notify } = client(fetch);

    const error = await notify.transport.request(send).catch((e: unknown) => e);

    expect(calls).toHaveLength(1);
    expect(error).toBeInstanceOf(IdempotencyError);
    expect((error as IdempotencyError).details).toEqual({ campaign_ids: ['cmp_1'] });
  });

  it.each([500, 502, 504])('never retries a send answered with %i', async (status) => {
    const { fetch, calls } = mockFetch(apiError(status, 'server_error'));
    const { notify } = client(fetch);

    await expect(notify.transport.request(send)).rejects.toBeInstanceOf(ServerError);
    expect(calls).toHaveLength(1);
  });

  it('does not retry 409 idempotency_key_in_progress on a request that is not a send', async () => {
    const { fetch, calls } = mockFetch(apiError(409, 'idempotency_key_in_progress'));
    const { notify } = client(fetch);

    await expect(notify.transport.request(create)).rejects.toBeInstanceOf(IdempotencyError);
    expect(calls).toHaveLength(1);
  });
});

describe('retries for GETs', () => {
  it.each([500, 502, 504, 599])('retries a GET answered with %i', async (status) => {
    const { fetch, calls } = mockFetch(apiError(status, 'server_error'), json(200, {}));
    const { notify } = client(fetch);

    await notify.transport.request(get);

    expect(calls).toHaveLength(2);
  });

  it.each(Object.entries({ create, update, remove, cancel }))(
    'does not retry a 500 on %s',
    async (_name, request) => {
      const { fetch, calls } = mockFetch(apiError(500, 'server_error'));
      const { notify } = client(fetch);

      await expect(notify.transport.request(request)).rejects.toBeInstanceOf(ServerError);
      expect(calls).toHaveLength(1);
    },
  );
});

describe('never retried', () => {
  it.each([
    [400, 'bad_request', NotifyError],
    [401, 'unauthenticated', AuthenticationError],
    [404, 'not_found', NotFoundError],
    [409, 'conflict', NotifyError],
    [422, 'validation_failed', ValidationError],
  ] as const)('does not retry %i %s, even on a GET or a send', async (status, code, type) => {
    for (const request of [get, send]) {
      const { fetch, calls } = mockFetch(apiError(status, code));
      const { notify } = client(fetch);

      await expect(notify.transport.request(request)).rejects.toBeInstanceOf(type);
      expect(calls).toHaveLength(1);
    }
  });
});

describe('Retry-After and backoff', () => {
  it('waits Retry-After seconds', async () => {
    const { fetch } = mockFetch(
      apiError(429, 'rate_limited', {}, { 'retry-after': '3' }),
      json(200, {}),
    );
    const { notify, sleep } = client(fetch);

    await notify.transport.request(get);

    expect(sleep).toHaveBeenCalledWith(3000, undefined);
  });

  it('waits until a Retry-After HTTP date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-10T09:30:00Z'));
    const { fetch } = mockFetch(
      apiError(503, 'service_unavailable', {}, { 'retry-after': 'Fri, 10 Jul 2026 09:30:05 GMT' }),
      json(200, {}),
    );
    const { notify, sleep } = client(fetch);

    await notify.transport.request(get);

    expect(sleep).toHaveBeenCalledWith(5000, undefined);
  });

  it('waits a Retry-After equal to the cap', async () => {
    const { fetch } = mockFetch(
      apiError(429, 'rate_limited', {}, { 'retry-after': String(MAX_RETRY_AFTER_MS / 1000) }),
      json(200, {}),
    );
    const { notify, sleep } = client(fetch);

    await notify.transport.request(get);

    expect(sleep).toHaveBeenCalledWith(MAX_RETRY_AFTER_MS, undefined);
  });

  it.each([
    ['429', apiError(429, 'rate_limited', {}, { 'retry-after': '3600' })],
    ['503', apiError(503, 'service_unavailable', {}, { 'retry-after': '61' })],
  ])('throws at once when a %s Retry-After exceeds the cap', async (_status, reply) => {
    const { fetch, calls } = mockFetch(reply, json(200, {}));
    const { notify, sleep } = client(fetch);

    const error = await notify.transport.request(get).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotifyError);
    expect(calls).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('reports the long Retry-After on the RateLimitError', async () => {
    const { fetch } = mockFetch(apiError(429, 'rate_limited', {}, { 'retry-after': '3600' }));
    const { notify } = client(fetch);

    const error = await notify.transport.request(send).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).retryAfter).toBe(3600);
  });

  it('backs off exponentially with jitter without Retry-After', async () => {
    const { fetch } = mockFetch(
      networkError(),
      apiError(503, 'service_unavailable'),
      json(200, {}),
    );
    const { notify, sleep } = client(fetch);

    await notify.transport.request(get);

    // random() is 0.5: three quarters of 500 ms, then of 1000 ms.
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([375, 750]);
  });

  it('ignores an invalid Retry-After', async () => {
    const { fetch } = mockFetch(
      apiError(503, 'service_unavailable', {}, { 'retry-after': 'soon' }),
      json(200, {}),
    );
    const { notify, sleep } = client(fetch);

    await notify.transport.request(get);

    expect(sleep).toHaveBeenCalledWith(375, undefined);
  });

  it('keeps the jitter between half and all of the backoff, up to the cap', () => {
    expect(retryDelay(0, null, () => 0)).toBe(250);
    expect(retryDelay(0, null, () => 1)).toBe(500);
    expect(retryDelay(3, null, () => 0)).toBe(2000);
    expect(retryDelay(3, null, () => 1)).toBe(4000);
    expect(retryDelay(10, null, () => 1)).toBe(8000);
    expect(retryDelay(10, null, () => 0)).toBe(4000);
  });

  it('passes the caller signal to the wait', async () => {
    const { fetch } = mockFetch(apiError(503, 'service_unavailable'), json(200, {}));
    const { notify, sleep } = client(fetch);
    const controller = new AbortController();

    await notify.transport.request(get, { signal: controller.signal });

    expect(sleep).toHaveBeenCalledWith(375, controller.signal);
  });
});
