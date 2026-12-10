import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from '../src/core/runtime';
import type { ApiRequest } from '../src/core/transport';
import { apiError, client, json, mockFetch, networkError } from './helpers';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const send: ApiRequest = {
  method: 'POST',
  path: '/messages',
  body: { to: '+94771234567' },
  send: true,
};

describe('Idempotency-Key', () => {
  it('generates a UUID v4 for a send', async () => {
    const { fetch, calls } = mockFetch(json(201, {}));
    const { notify } = client(fetch);

    await notify.transport.request(send);

    expect(calls[0]?.headers.get('idempotency-key')).toMatch(UUID_V4);
  });

  it('reuses the key on every retry of the call', async () => {
    const { fetch, calls } = mockFetch(
      networkError(),
      apiError(409, 'idempotency_key_in_progress'),
      apiError(503, 'service_unavailable'),
      json(201, {}),
    );
    const { notify } = client(fetch, { maxRetries: 3 });

    await notify.transport.request(send);

    const keys = calls.map((call) => call.headers.get('idempotency-key'));
    expect(keys).toHaveLength(4);
    expect(keys[0]).toMatch(UUID_V4);
    expect(new Set(keys).size).toBe(1);
  });

  it('uses a new key for each call', async () => {
    const { fetch, calls } = mockFetch(json(201, {}), json(201, {}));
    const { notify } = client(fetch);

    await notify.transport.request(send);
    await notify.transport.request(send);

    expect(calls[0]?.headers.get('idempotency-key')).not.toBe(
      calls[1]?.headers.get('idempotency-key'),
    );
  });

  it("sends the caller's key, on every retry", async () => {
    const { fetch, calls } = mockFetch(
      apiError(429, 'rate_limited', {}, { 'retry-after': '1' }),
      json(201, {}),
    );
    const { notify } = client(fetch);

    await notify.transport.request(send, { idempotencyKey: 'order-1234' });

    expect(calls.map((call) => call.headers.get('idempotency-key'))).toEqual([
      'order-1234',
      'order-1234',
    ]);
  });

  it('sends no key on requests that are not sends', async () => {
    const { fetch, calls } = mockFetch(json(200, {}), json(201, {}));
    const { notify } = client(fetch);

    await notify.transport.request({ method: 'GET', path: '/messages' });
    await notify.transport.request(
      { method: 'POST', path: '/contacts', body: {} },
      { idempotencyKey: 'ignored' },
    );

    expect(calls[0]?.headers.has('idempotency-key')).toBe(false);
    expect(calls[1]?.headers.has('idempotency-key')).toBe(false);
  });
});

describe('randomUUID', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses crypto.randomUUID when the runtime has it', () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'from-web-crypto' });

    expect(randomUUID()).toBe('from-web-crypto');
  });

  it('builds a UUID v4 from crypto.getRandomValues without randomUUID', () => {
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(0xff) });

    expect(randomUUID()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
  });

  it('falls back to Math.random without a global crypto (Node 18)', () => {
    vi.stubGlobal('crypto', undefined);

    const keys = new Set(Array.from({ length: 100 }, () => randomUUID()));

    expect(keys.size).toBe(100);
    for (const key of keys) {
      expect(key).toMatch(UUID_V4);
    }
  });
});
