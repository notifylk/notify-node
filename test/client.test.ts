import { afterEach, describe, expect, it, vi } from 'vitest';
import packageJson from '../package.json';
import { DEFAULT_BASE_URL, Notify, NotifyError, VERSION } from '../src';
import { client, json, mockFetch } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Notify', () => {
  it('requires a token', () => {
    expect(() => new Notify({ token: '' })).toThrow(TypeError);
    expect(() => new Notify({} as never)).toThrow(TypeError);
  });

  it('has the documented defaults', () => {
    const notify = new Notify({ token: 't' });
    expect(notify.baseUrl).toBe('https://api.notify.lk/v2');
    expect(DEFAULT_BASE_URL).toBe('https://api.notify.lk/v2');
    expect(notify.timeout).toBe(30_000);
    expect(notify.maxRetries).toBe(2);
  });

  it('keeps VERSION in step with package.json', () => {
    expect(VERSION).toBe(packageJson.version);
  });

  it('sends the token, Accept and User-Agent to the default base URL', async () => {
    const { fetch, calls } = mockFetch(json(200, { ok: true }));
    const { notify } = client(fetch);

    const response = await notify.transport.request({ method: 'GET', path: '/account' });

    expect(calls[0]?.url).toBe('https://api.notify.lk/v2/account');
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer test-token');
    expect(calls[0]?.headers.get('accept')).toBe('application/json');
    expect(calls[0]?.headers.get('user-agent')).toBe(`notifylk-node/${VERSION}`);
    expect(calls[0]?.headers.has('content-type')).toBe(false);
    expect(response.data).toEqual({ ok: true });
    expect(response.requestId).toBe('01a1bc72-a77a-7307-ad47-895ae96b51e4');
  });

  it('does not set User-Agent in a browser', async () => {
    vi.stubGlobal('document', {});
    const { fetch, calls } = mockFetch(json(200, {}));
    const { notify } = client(fetch);

    await notify.transport.request({ method: 'GET', path: '/account' });

    expect(calls[0]?.headers.has('user-agent')).toBe(false);
  });

  it('does not set User-Agent in a web worker', async () => {
    vi.stubGlobal('importScripts', () => {});
    const { fetch, calls } = mockFetch(json(200, {}));
    const { notify } = client(fetch);

    await notify.transport.request({ method: 'GET', path: '/account' });

    expect(calls[0]?.headers.has('user-agent')).toBe(false);
  });

  it('sends a JSON body with its Content-Type', async () => {
    const { fetch, calls } = mockFetch(json(201, { data: {} }));
    const { notify } = client(fetch);

    await notify.transport.request({
      method: 'POST',
      path: '/contacts',
      body: { mobile: '+94771234567' },
    });

    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.headers.get('content-type')).toBe('application/json');
    expect(calls[0]?.body).toBe('{"mobile":"+94771234567"}');
  });

  it('joins a custom base URL and the query, leaving out empty values', async () => {
    const { fetch, calls } = mockFetch(json(200, {}));
    const { notify } = client(fetch, { baseUrl: 'http://api.notify.localhost/v2/' });

    await notify.transport.request({
      method: 'GET',
      path: '/messages',
      query: {
        status: 'delivered',
        per_page: 10,
        channel: undefined,
        client_ref: null,
        flag: true,
      },
    });

    expect(calls[0]?.url).toBe(
      'http://api.notify.localhost/v2/messages?status=delivered&per_page=10&flag=true',
    );
  });

  it('calls a custom fetch as a plain function, as native fetch requires', async () => {
    const { fetch: recorder, calls } = mockFetch(json(200, {}));
    // Like the native fetch in browsers and Workers: "Illegal invocation" on another `this`.
    const strictFetch = function (this: unknown, input: string, init: RequestInit) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      return recorder(input, init);
    };
    const { notify } = client(strictFetch, { maxRetries: 0 });

    await notify.transport.request({ method: 'GET', path: '/account' });

    expect(calls).toHaveLength(1);
  });

  it('uses the global fetch when none is given', async () => {
    const { fetch, calls } = mockFetch(json(200, {}));
    vi.stubGlobal('fetch', fetch);

    await new Notify({ token: 't' }).transport.request({ method: 'GET', path: '/account' });

    expect(calls).toHaveLength(1);
  });

  it('refuses to send the token outside the base path', async () => {
    const { fetch, calls } = mockFetch();
    const { notify } = client(fetch, { baseUrl: 'https://gw.example.com/notify/v2' });

    await expect(
      notify.transport.request({ method: 'GET', path: 'https://gw.example.com/other/v2/messages' }),
    ).rejects.toBeInstanceOf(NotifyError);
    expect(calls).toHaveLength(0);
  });

  it('refuses to send the token to another origin', async () => {
    const { fetch, calls } = mockFetch();
    const { notify } = client(fetch);

    await expect(
      notify.transport.request({ method: 'GET', path: 'https://evil.example/v2/messages' }),
    ).rejects.toBeInstanceOf(NotifyError);
    expect(calls).toHaveLength(0);
  });

  it('returns undefined data for a 204', async () => {
    const { fetch } = mockFetch(
      new Response(null, { status: 204, headers: { 'x-request-id': 'r1' } }),
    );
    const { notify } = client(fetch);

    const response = await notify.transport.request({ method: 'DELETE', path: '/contacts/ct_1' });

    expect(response.status).toBe(204);
    expect(response.data).toBeUndefined();
    expect(response.requestId).toBe('r1');
  });
});
