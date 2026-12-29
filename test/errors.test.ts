import { describe, expect, it } from 'vitest';
import {
  AuthenticationError,
  ConnectionError,
  IdempotencyError,
  InsufficientBalanceError,
  NotFoundError,
  NotifyError,
  PermissionError,
  RateLimitError,
  ServerError,
  ValidationError,
} from '../src';
import { parseRetryAfter } from '../src/core/errors';
import { apiError, client, json, mockFetch, REQUEST_ID } from './helpers';

async function errorFor(response: Response): Promise<NotifyError> {
  const { fetch } = mockFetch(response);
  const { notify } = client(fetch, { maxRetries: 0 });
  return notify.transport.request({ method: 'GET', path: '/x' }).then(
    () => {
      throw new Error('expected the request to fail');
    },
    (error: NotifyError) => error,
  );
}

describe('error mapping by code', () => {
  it.each([
    [401, 'unauthenticated', AuthenticationError],
    [402, 'insufficient_balance', InsufficientBalanceError],
    [403, 'account_inactive', PermissionError],
    [403, 'api_access_not_enabled', PermissionError],
    [403, 'insufficient_scope', PermissionError],
    [403, 'phone_not_verified', PermissionError],
    [403, 'sender_id_not_allowed', PermissionError],
    [403, 'forbidden', PermissionError],
    [404, 'not_found', NotFoundError],
    [422, 'validation_failed', ValidationError],
    [422, 'unsupported_destination', ValidationError],
    [422, 'invalid_sender_id', ValidationError],
    [422, 'no_valid_recipients', ValidationError],
    [400, 'invalid_idempotency_key', IdempotencyError],
    [409, 'idempotency_key_in_progress', IdempotencyError],
    [409, 'idempotency_key_interrupted', IdempotencyError],
    [422, 'idempotency_key_reused', IdempotencyError],
    [429, 'rate_limited', RateLimitError],
    [500, 'server_error', ServerError],
    [503, 'service_unavailable', ServerError],
    [400, 'bad_request', NotifyError],
    [400, 'invalid_json', NotifyError],
    [405, 'method_not_allowed', NotifyError],
    [409, 'campaign_not_cancellable', NotifyError],
    [409, 'conflict', NotifyError],
    [413, 'payload_too_large', NotifyError],
    [415, 'unsupported_media_type', NotifyError],
    [418, 'http_error', NotifyError],
  ] as const)('maps %i %s', async (status, code, type) => {
    const error = await errorFor(apiError(status, code));

    expect(error).toBeInstanceOf(type);
    expect(error).toBeInstanceOf(NotifyError);
    expect(error.constructor).toBe(type);
    expect(error.name).toBe(type.name);
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.message).toBe(`Message for ${code}.`);
    expect(error.requestId).toBe(REQUEST_ID);
    expect(error.docUrl).toBe('https://app.notify.lk/developers/playground');
  });
});

describe('error mapping by status, for an unknown code', () => {
  it.each([
    [401, AuthenticationError],
    [402, InsufficientBalanceError],
    [403, PermissionError],
    [404, NotFoundError],
    [422, ValidationError],
    [429, RateLimitError],
    [500, ServerError],
    [507, ServerError],
    [409, NotifyError],
    [418, NotifyError],
  ] as const)('maps %i', async (status, type) => {
    const error = await errorFor(apiError(status, 'brand_new_code'));

    expect(error.constructor).toBe(type);
    expect(error.code).toBe('brand_new_code');
  });

  it('maps a response without an API error body by status', async () => {
    const error = await errorFor(
      new Response('<html>Bad gateway</html>', {
        status: 502,
        headers: { 'content-type': 'text/html', 'x-request-id': 'edge-1' },
      }),
    );

    expect(error).toBeInstanceOf(ServerError);
    expect(error.code).toBeNull();
    expect(error.status).toBe(502);
    expect(error.requestId).toBe('edge-1');
    expect(error.details).toEqual({});
    expect(error.message).toBe('The API answered with HTTP 502.');
  });

  it('maps an invalid JSON error body by status', async () => {
    const error = await errorFor(
      new Response('{not json', { status: 404, headers: { 'content-type': 'application/json' } }),
    );

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.code).toBeNull();
  });
});

describe('error properties', () => {
  it('exposes the fields of a ValidationError', async () => {
    const fields = { 'to.0': ['The to.0 field must be a valid phone number.'] };
    const error = await errorFor(apiError(422, 'validation_failed', { fields }));

    expect((error as ValidationError).fields).toEqual(fields);
  });

  it('has empty fields when the API sends none', async () => {
    const error = await errorFor(apiError(422, 'invalid_sender_id'));

    expect((error as ValidationError).fields).toEqual({});
  });

  it('exposes details', async () => {
    const details = {
      required: { amount: '10.00', unit: 'credit' },
      available: { amount: '2.50', unit: 'credit' },
    };
    const error = await errorFor(apiError(402, 'insufficient_balance', { details }));

    expect(error.details).toEqual(details);
  });

  it('exposes retryAfter on a RateLimitError', async () => {
    const error = await errorFor(apiError(429, 'rate_limited', {}, { 'retry-after': '42' }));

    expect((error as RateLimitError).retryAfter).toBe(42);
  });

  it('has a null retryAfter without the header', async () => {
    const error = await errorFor(apiError(429, 'rate_limited'));

    expect((error as RateLimitError).retryAfter).toBeNull();
  });

  it('takes requestId from X-Request-Id, falling back to the body', async () => {
    const fromHeader = await errorFor(
      json(
        404,
        { error: { code: 'not_found', message: 'x', request_id: 'body-id' } },
        { 'x-request-id': 'header-id' },
      ),
    );
    const fromBody = await errorFor(
      new Response(
        JSON.stringify({ error: { code: 'not_found', message: 'x', request_id: 'body-id' } }),
        {
          status: 404,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );

    expect(fromHeader.requestId).toBe('header-id');
    expect(fromBody.requestId).toBe('body-id');
  });

  it('exposes the response headers', async () => {
    const error = await errorFor(
      apiError(429, 'rate_limited', {}, { 'x-ratelimit-reset': '1783675860' }),
    );

    expect(error.headers?.get('x-ratelimit-reset')).toBe('1783675860');
  });

  it('throws a NotifyError for a success body that is not valid JSON', async () => {
    const { fetch } = mockFetch(
      new Response('{oops', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const { notify } = client(fetch);

    const error = await notify.transport
      .request({ method: 'GET', path: '/x' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotifyError);
    expect(error).not.toBeInstanceOf(ConnectionError);
    expect((error as NotifyError).status).toBe(200);
  });
});

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-07-10T09:30:00Z');

  it.each([
    ['5', 5],
    ['0', 0],
    [' 12 ', 12],
    ['1.5', 1.5],
    ['Fri, 10 Jul 2026 09:31:00 GMT', 60],
    ['Fri, 10 Jul 2026 09:00:00 GMT', 0],
    ['soon', null],
    ['-3', null],
    ['', null],
    [null, null],
  ] as const)('parses %s', (value, expected) => {
    expect(parseRetryAfter(value, now)).toBe(expected);
  });
});
