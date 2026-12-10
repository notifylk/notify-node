import { describe, expect, it } from 'vitest';
import { ConnectionError } from '../src';
import { sleep as realSleep } from '../src/core/runtime';
import type { ApiRequest } from '../src/core/transport';
import { apiError, client, hang, json, mockFetch } from './helpers';

const get: ApiRequest = { method: 'GET', path: '/messages' };
const send: ApiRequest = { method: 'POST', path: '/messages', body: {}, send: true };

describe('timeouts', () => {
  it('abandons an attempt after the timeout and retries it', async () => {
    const { fetch, calls } = mockFetch(hang, json(200, { ok: true }));
    const { notify, sleep } = client(fetch, { timeout: 20 });

    const response = await notify.transport.request(get);

    expect(response.data).toEqual({ ok: true });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('retries a timed-out send with the same key', async () => {
    const { fetch, calls } = mockFetch(hang, json(201, {}));
    const { notify } = client(fetch, { timeout: 20 });

    await notify.transport.request(send);

    expect(calls[1]?.headers.get('idempotency-key')).toBe(calls[0]?.headers.get('idempotency-key'));
  });

  it('throws a ConnectionError marked timedOut once the retries run out', async () => {
    const { fetch, calls } = mockFetch(hang, hang);
    const { notify } = client(fetch, { timeout: 20, maxRetries: 1 });

    const error = await notify.transport.request(get).catch((e: unknown) => e);

    expect(calls).toHaveLength(2);
    expect(error).toBeInstanceOf(ConnectionError);
    expect((error as ConnectionError).timedOut).toBe(true);
    expect((error as ConnectionError).message).toContain('20 ms');
  });

  it('takes a per-call timeout over the client one', async () => {
    const { fetch } = mockFetch(hang);
    const { notify } = client(fetch, { timeout: 60_000 });

    const error = await notify.transport
      .request(get, { timeout: 10, maxRetries: 0 })
      .catch((e: unknown) => e);

    expect((error as ConnectionError).timedOut).toBe(true);
  });
});

describe('caller abort', () => {
  it('rejects with the signal reason and never retries', async () => {
    const { fetch, calls } = mockFetch(hang, json(200, {}));
    const { notify, sleep } = client(fetch);
    const controller = new AbortController();

    const promise = notify.transport.request(get, { signal: controller.signal });
    setTimeout(() => controller.abort(), 5);
    const error = await promise.catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('AbortError');
    expect(error).not.toBeInstanceOf(ConnectionError);
    expect(calls).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('passes a custom abort reason through', async () => {
    const { fetch } = mockFetch(hang);
    const { notify } = client(fetch);
    const controller = new AbortController();
    const reason = new Error('user navigated away');

    const promise = notify.transport.request(get, { signal: controller.signal });
    controller.abort(reason);

    await expect(promise).rejects.toBe(reason);
  });

  it('wins over the timeout when both fire', async () => {
    const { fetch } = mockFetch(hang);
    const { notify } = client(fetch, { timeout: 5 });
    const controller = new AbortController();
    const reason = new Error('stop');

    const promise = notify.transport.request(get, { signal: controller.signal });
    controller.abort(reason);

    await expect(promise).rejects.toBe(reason);
  });

  it('does not call fetch when the signal is already aborted', async () => {
    const { fetch, calls } = mockFetch(json(200, {}));
    const { notify } = client(fetch);

    await expect(
      notify.transport.request(get, { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(calls).toHaveLength(0);
  });

  it('interrupts the wait before a retry', async () => {
    const { fetch, calls } = mockFetch(apiError(429, 'rate_limited', {}, { 'retry-after': '30' }));
    const { notify } = client(fetch, { sleep: realSleep });
    const controller = new AbortController();
    const reason = new Error('stop waiting');

    const promise = notify.transport.request(get, { signal: controller.signal });
    setTimeout(() => controller.abort(reason), 10);
    const started = Date.now();

    await expect(promise).rejects.toBe(reason);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(calls).toHaveLength(1);
  });
});
