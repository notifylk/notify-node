import { afterAll, afterEach, beforeAll, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  type Amount,
  type BalanceLow,
  type Message,
  type MessageWebhookEvent,
  verifyWebhook,
  type WebhookEvent,
  WebhookVerificationError,
} from '../src';

/**
 * Signed by the API's own signer, `App\Services\Webhooks\WebhookSigner::headers()` in
 * notifylk/notify-new-laravel-app, run with `php artisan tinker`. Do not regenerate.
 */
const PHP_BATCH = {
  secret: 'whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD',
  body: '{"events":[{"id":"evt_01JDQ3X7KE8M2N5P6R0T4VWXYZ","type":"message.delivered","created_at":"2026-07-10T09:30:12Z","data":{"id":"msg_01JDQ3X7KB3M8T4ZP6R0N5EWAC","to":"+94771234567","body":"ආයුබෝවන්!","status":"delivered","error":null}},{"id":"evt_01JDQ3X7KG8M2N5P6R0T4VWXYZ","type":"balance.low","created_at":"2026-07-10T09:31:00Z","data":{"balance":{"amount":"24.50","unit":"credit"},"threshold":"fixed"}}]}',
  id: 'wh_01JDQ3X7KJ8M2N5P6R0T4VWXYZ',
  timestamp: 1796465730,
  signature: 'v1,LKV28VXw9iJ79iOfm0MEPhksn3yMc6J96xuOa9PCOKM=',
};

/** Also from the API's PHP signer: a test event, with a padded secret. */
const PHP_TEST_EVENT = {
  secret: 'whsec_vAKuph3y09LKjcSZb7Nj8bDJPwR2JmceEBfiAtHWKFA=',
  body: '{"events":[{"id":"evt_01JDQ3X7KH8M2N5P6R0T4VWXYZ","type":"webhook.test","created_at":"2026-07-10T09:32:00Z","data":{}}]}',
  id: 'wh_01JDQ3X7KM8M2N5P6R0T4VWXYZ',
  timestamp: 1796465800,
  signature: 'v1,cqr8fsCxEjmYh+LvFAJAL64Wpn6Vr/DbcBSPRCaGvgM=',
};

/**
 * From the API's shared vectors (`tests/fixtures/webhooks/signature-vectors.json`), which the
 * PHP signer and the Go webhook sender are both tested against.
 */
const SHARED_NON_ASCII = {
  secret: 'whsec_vAKuph3y09LKjcSZb7Nj8bDJPwR2JmceEBfiAtHWKFA=',
  body: '{"events":[{"id":"evt_01JF0ZK3M8Q6W2R9T4V7XBCDEG","type":"message.delivered","data":{"to":"94771234567","text":"ශ්‍රී ලංකා / ok"}}]}',
  id: 'wh_01JF0ZK3M8Q6W2R9T4V7XBCDEF',
  timestamp: 1765000000,
  signature: 'v1,4ugdWsczM7U9tLKNsIvbuwMxG8yIEAcmLqSs+zgmODQ=',
};

/** The vector published with the Standard Webhooks reference libraries (not a batch). */
const STANDARD_WEBHOOKS = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  body: '{"test": 2432232314}',
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  timestamp: 1614265330,
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
};

type Vector = typeof PHP_BATCH;

function headersOf(vector: Vector, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    'webhook-id': vector.id,
    'webhook-timestamp': String(vector.timestamp),
    'webhook-signature': vector.signature,
    ...overrides,
  };
}

/** Freezes the clock `offset` seconds after the vector's timestamp. */
function at(vector: Vector, offset = 0): void {
  vi.useFakeTimers({ now: (vector.timestamp + offset) * 1000, toFake: ['Date'] });
}

/** Signs like the API: `v1,` and the base64 HMAC-SHA256 of `{id}.{timestamp}.{body}`. */
async function sign(secret: string, id: string, timestamp: number, body: string): Promise<string> {
  const keyBytes = Uint8Array.from(atob(secret.slice('whsec_'.length)), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)),
  );
  return `v1,${btoa(String.fromCharCode(...mac))}`;
}

async function verificationError(promise: Promise<unknown>): Promise<WebhookVerificationError> {
  const error = await promise.then(
    () => {
      throw new Error('expected verification to fail');
    },
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(WebhookVerificationError);
  return error as WebhookVerificationError;
}

/**
 * Node 18 has no global Web Crypto without --experimental-global-webcrypto (see the README).
 * The tests run there too, so they install it the way the README tells Node 18 users to.
 */
async function installWebCrypto(): Promise<void> {
  if (globalThis.crypto?.subtle === undefined) {
    const nodeCrypto = 'node:crypto';
    const { webcrypto } = (await import(/* @vite-ignore */ nodeCrypto)) as { webcrypto: Crypto };
    vi.stubGlobal('crypto', webcrypto);
  }
}

beforeAll(installWebCrypto);

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('verifyWebhook with the API signer’s vectors', () => {
  it('returns the events of a request signed by the API', async () => {
    at(PHP_BATCH);

    const events = await verifyWebhook({
      body: PHP_BATCH.body,
      headers: headersOf(PHP_BATCH),
      secret: PHP_BATCH.secret,
    });

    expect(events).toEqual(JSON.parse(PHP_BATCH.body).events);
    expect(events.map((event) => event.id)).toEqual([
      'evt_01JDQ3X7KE8M2N5P6R0T4VWXYZ',
      'evt_01JDQ3X7KG8M2N5P6R0T4VWXYZ',
    ]);
  });

  it('verifies a test event signed with a padded secret', async () => {
    at(PHP_TEST_EVENT);

    const events = await verifyWebhook({
      body: PHP_TEST_EVENT.body,
      headers: headersOf(PHP_TEST_EVENT),
      secret: PHP_TEST_EVENT.secret,
    });

    expect(events).toEqual([
      {
        id: 'evt_01JDQ3X7KH8M2N5P6R0T4VWXYZ',
        type: 'webhook.test',
        created_at: '2026-07-10T09:32:00Z',
        data: {},
      },
    ]);
  });

  it('verifies the vector shared by the PHP signer and the Go sender', async () => {
    at(SHARED_NON_ASCII);

    const events = await verifyWebhook({
      body: SHARED_NON_ASCII.body,
      headers: headersOf(SHARED_NON_ASCII),
      secret: SHARED_NON_ASCII.secret,
    });

    expect(events[0]?.id).toBe('evt_01JF0ZK3M8Q6W2R9T4V7XBCDEG');
  });

  it('accepts the Standard Webhooks reference signature, then wants an events batch', async () => {
    at(STANDARD_WEBHOOKS);

    const error = await verificationError(
      verifyWebhook({
        body: STANDARD_WEBHOOKS.body,
        headers: headersOf(STANDARD_WEBHOOKS),
        secret: STANDARD_WEBHOOKS.secret,
      }),
    );

    expect(error.message).toMatch(/events/);
  });
});

describe('body as a string or bytes', () => {
  const bytes = new TextEncoder().encode(SHARED_NON_ASCII.body);
  const offsetBytes = new Uint8Array(bytes.length + 8);
  offsetBytes.set(bytes, 4);

  it.each([
    ['a string', SHARED_NON_ASCII.body],
    ['a Uint8Array', bytes],
    ['an ArrayBuffer', bytes.slice().buffer],
    [
      'a view into a larger buffer (like a pooled Buffer)',
      offsetBytes.subarray(4, 4 + bytes.length),
    ],
    ['a DataView', new DataView(bytes.slice().buffer)],
  ])('verifies the same non-ASCII body passed as %s', async (_label, body) => {
    at(SHARED_NON_ASCII);

    const events = await verifyWebhook({
      body: body as string | Uint8Array | ArrayBuffer,
      headers: headersOf(SHARED_NON_ASCII),
      secret: SHARED_NON_ASCII.secret,
    });

    expect(events).toEqual(JSON.parse(SHARED_NON_ASCII.body).events);
  });

  it('verifies bytes from another realm, which fail instanceof', async () => {
    at(SHARED_NON_ASCII);
    const vmModule = 'node:vm';
    const { runInNewContext } = (await import(/* @vite-ignore */ vmModule)) as {
      runInNewContext: (code: string, context: object) => unknown;
    };
    const foreign = runInNewContext(
      'const view = new Uint8Array(source.length); view.set(source); ({ buffer: view.buffer, view })',
      { source: Array.from(bytes) },
    ) as { buffer: ArrayBuffer; view: Uint8Array };
    expect(foreign.buffer instanceof ArrayBuffer).toBe(false);
    expect(foreign.view instanceof Uint8Array).toBe(false);

    for (const body of [foreign.buffer, foreign.view]) {
      const events = await verifyWebhook({
        body,
        headers: headersOf(SHARED_NON_ASCII),
        secret: SHARED_NON_ASCII.secret,
      });
      expect(events).toEqual(JSON.parse(SHARED_NON_ASCII.body).events);
    }
  });

  it('rejects an already-parsed body with an error that explains the raw body', async () => {
    at(PHP_BATCH);

    const error = await verifyWebhook({
      body: JSON.parse(PHP_BATCH.body),
      headers: headersOf(PHP_BATCH),
      secret: PHP_BATCH.secret,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toMatch(/raw request body/);
    expect((error as Error).message).toMatch(/already parsed/);
  });

  it('rejects a missing body, as when no raw-body parser ran', async () => {
    await expect(
      verifyWebhook({
        body: undefined as unknown as string,
        headers: headersOf(PHP_BATCH),
        secret: PHP_BATCH.secret,
      }),
    ).rejects.toThrow(/raw request body.*got undefined/);
  });
});

describe('signatures', () => {
  it('accepts the request when one of several v1 signatures matches', async () => {
    at(PHP_BATCH);
    const other = await sign(
      'whsec_dGhlIG90aGVyIGtleQ==',
      PHP_BATCH.id,
      PHP_BATCH.timestamp,
      PHP_BATCH.body,
    );

    for (const header of [
      `${other} ${PHP_BATCH.signature}`,
      `${PHP_BATCH.signature} ${other}`,
      `v2,${PHP_BATCH.signature.slice(3)} v1,not-base64! ${PHP_BATCH.signature}`,
      `  ${other}   ${PHP_BATCH.signature}  `,
    ]) {
      const events = await verifyWebhook({
        body: PHP_BATCH.body,
        headers: headersOf(PHP_BATCH, { 'webhook-signature': header }),
        secret: PHP_BATCH.secret,
      });
      expect(events).toHaveLength(2);
    }
  });

  it('rejects the request when no v1 signature matches', async () => {
    at(PHP_BATCH);
    const other = await sign(
      'whsec_dGhlIG90aGVyIGtleQ==',
      PHP_BATCH.id,
      PHP_BATCH.timestamp,
      PHP_BATCH.body,
    );

    for (const header of [
      other,
      `${other} v1,${btoa('x'.repeat(32))}`,
      `v2,${PHP_BATCH.signature.slice(3)}`,
      PHP_BATCH.signature.slice(3),
      'v1,',
    ]) {
      const error = await verificationError(
        verifyWebhook({
          body: PHP_BATCH.body,
          headers: headersOf(PHP_BATCH, { 'webhook-signature': header }),
          secret: PHP_BATCH.secret,
        }),
      );
      expect(error.message).toMatch(/No webhook-signature matches/);
    }
  });

  it('rejects a tampered body', async () => {
    at(PHP_BATCH);

    await verificationError(
      verifyWebhook({
        body: PHP_BATCH.body.replace('message.delivered', 'message.failed'),
        headers: headersOf(PHP_BATCH),
        secret: PHP_BATCH.secret,
      }),
    );
  });

  it('rejects a re-encoded body, as after JSON.parse and JSON.stringify', async () => {
    at(PHP_BATCH);

    await verificationError(
      verifyWebhook({
        body: JSON.stringify(JSON.parse(PHP_BATCH.body), null, 1),
        headers: headersOf(PHP_BATCH),
        secret: PHP_BATCH.secret,
      }),
    );
  });

  it('rejects a changed webhook-id or webhook-timestamp', async () => {
    at(PHP_BATCH);

    for (const overrides of [
      { 'webhook-id': 'wh_01JDQ3X7KJ8M2N5P6R0T4VWXYA' },
      { 'webhook-timestamp': String(PHP_BATCH.timestamp + 1) },
    ]) {
      await verificationError(
        verifyWebhook({
          body: PHP_BATCH.body,
          headers: headersOf(PHP_BATCH, overrides),
          secret: PHP_BATCH.secret,
        }),
      );
    }
  });

  it('rejects the request with a wrong secret', async () => {
    at(PHP_BATCH);

    await verificationError(
      verifyWebhook({
        body: PHP_BATCH.body,
        headers: headersOf(PHP_BATCH),
        secret: PHP_TEST_EVENT.secret,
      }),
    );
  });

  it.each([
    ['no whsec_ prefix', 'C2FVsBQIhrscChlQIMV+b5sSYspob7oD'],
    ['not base64', 'whsec_not base64!'],
    ['an empty key', 'whsec_'],
    ['an empty string', ''],
  ])('throws a TypeError for a secret with %s', async (_label, secret) => {
    at(PHP_BATCH);

    await expect(
      verifyWebhook({ body: PHP_BATCH.body, headers: headersOf(PHP_BATCH), secret }),
    ).rejects.toThrow(TypeError);
  });

  it('accepts a secret without base64 padding', async () => {
    at(PHP_TEST_EVENT);

    const events = await verifyWebhook({
      body: PHP_TEST_EVENT.body,
      headers: headersOf(PHP_TEST_EVENT),
      secret: PHP_TEST_EVENT.secret.replace(/=+$/, ''),
    });

    expect(events).toHaveLength(1);
  });
});

describe('timestamps', () => {
  const verify = (overrides: { tolerance?: number } = {}) =>
    verifyWebhook({
      body: PHP_BATCH.body,
      headers: headersOf(PHP_BATCH),
      secret: PHP_BATCH.secret,
      ...overrides,
    });

  it('accepts a timestamp up to 5 minutes old or ahead', async () => {
    for (const offset of [-300, 300]) {
      at(PHP_BATCH, offset);
      await expect(verify()).resolves.toHaveLength(2);
    }
  });

  it('rejects a timestamp more than 5 minutes old', async () => {
    at(PHP_BATCH, 301);

    const error = await verificationError(verify());

    expect(error.message).toMatch(/too old/);
  });

  it('rejects a timestamp more than 5 minutes in the future', async () => {
    at(PHP_BATCH, -301);

    const error = await verificationError(verify());

    expect(error.message).toMatch(/future/);
  });

  it('uses the given tolerance', async () => {
    at(PHP_BATCH, 61);
    await verificationError(verify({ tolerance: 60 }));

    at(PHP_BATCH, 3600);
    await expect(verify({ tolerance: 3600 })).resolves.toHaveLength(2);
  });

  it('rejects a timestamp that is not Unix seconds', async () => {
    at(PHP_BATCH);

    for (const timestamp of ['1796465730.5', '-1796465730', '2026-07-10T09:30:00Z', 'abc']) {
      const error = await verificationError(
        verifyWebhook({
          body: PHP_BATCH.body,
          headers: headersOf(PHP_BATCH, { 'webhook-timestamp': timestamp }),
          secret: PHP_BATCH.secret,
        }),
      );
      expect(error.message).toMatch(/not a Unix timestamp/);
    }
  });

  it('checks the timestamp before trusting a valid signature, so old requests cannot be replayed', async () => {
    at(PHP_BATCH, 24 * 3600);

    await verificationError(verify());
  });
});

describe('headers', () => {
  it.each(['webhook-id', 'webhook-timestamp', 'webhook-signature'])(
    'rejects a request without %s',
    async (name) => {
      at(PHP_BATCH);
      const headers = headersOf(PHP_BATCH);
      delete headers[name];

      const error = await verificationError(
        verifyWebhook({ body: PHP_BATCH.body, headers, secret: PHP_BATCH.secret }),
      );

      expect(error.message).toBe(`The ${name} header is missing.`);
    },
  );

  it('rejects an empty header', async () => {
    at(PHP_BATCH);

    await verificationError(
      verifyWebhook({
        body: PHP_BATCH.body,
        headers: headersOf(PHP_BATCH, { 'webhook-signature': '  ' }),
        secret: PHP_BATCH.secret,
      }),
    );
  });

  it('reads repeated webhook-signature headers, which Headers joins with ", "', async () => {
    at(PHP_BATCH);
    const other = await sign(
      'whsec_dGhlIG90aGVyIGtleQ==',
      PHP_BATCH.id,
      PHP_BATCH.timestamp,
      PHP_BATCH.body,
    );

    for (const [first, second] of [
      [PHP_BATCH.signature, other],
      [other, PHP_BATCH.signature],
    ]) {
      const headers = new Headers(headersOf(PHP_BATCH, { 'webhook-signature': first as string }));
      headers.append('webhook-signature', second as string);
      expect(headers.get('webhook-signature')).toBe(`${first}, ${second}`);

      const events = await verifyWebhook({
        body: PHP_BATCH.body,
        headers,
        secret: PHP_BATCH.secret,
      });

      expect(events).toHaveLength(2);
    }
  });

  it('reads a Headers object', async () => {
    at(PHP_BATCH);

    const events = await verifyWebhook({
      body: PHP_BATCH.body,
      headers: new Headers(headersOf(PHP_BATCH)),
      secret: PHP_BATCH.secret,
    });

    expect(events).toHaveLength(2);
  });

  it('matches plain-object header names case-insensitively', async () => {
    at(PHP_BATCH);

    const events = await verifyWebhook({
      body: PHP_BATCH.body,
      headers: {
        'Content-Type': 'application/json',
        'Webhook-Id': PHP_BATCH.id,
        'WEBHOOK-TIMESTAMP': String(PHP_BATCH.timestamp),
        'webhook-Signature': [PHP_BATCH.signature],
        'x-unrelated': undefined,
      },
      secret: PHP_BATCH.secret,
    });

    expect(events).toHaveLength(2);
  });
});

describe('events', () => {
  it('passes events of unknown types through unchanged', async () => {
    at(PHP_BATCH);
    const body = JSON.stringify({
      events: [
        {
          id: 'evt_01JDQ3X7KN8M2N5P6R0T4VWXYZ',
          type: 'contact.created',
          created_at: '2026-07-10T09:33:00Z',
          data: { id: 'ct_1', new_field: true },
        },
        {
          id: 'evt_01JDQ3X7KP8M2N5P6R0T4VWXYZ',
          type: 'webhook.test',
          created_at: '2026-07-10T09:33:00Z',
          data: {},
          extra: 1,
        },
      ],
    });
    const signature = await sign(PHP_BATCH.secret, PHP_BATCH.id, PHP_BATCH.timestamp, body);

    const events = await verifyWebhook({
      body,
      headers: headersOf(PHP_BATCH, { 'webhook-signature': signature }),
      secret: PHP_BATCH.secret,
    });

    expect(events).toEqual(JSON.parse(body).events);
  });

  it('rejects a signed body that is not an events batch', async () => {
    at(PHP_BATCH);

    for (const body of ['not json', '{"data":[]}', 'null', '[]']) {
      const signature = await sign(PHP_BATCH.secret, PHP_BATCH.id, PHP_BATCH.timestamp, body);
      await verificationError(
        verifyWebhook({
          body,
          headers: headersOf(PHP_BATCH, { 'webhook-signature': signature }),
          secret: PHP_BATCH.secret,
        }),
      );
    }
  });

  it('types the events from the spec, narrowed by type', () => {
    expectTypeOf(verifyWebhook).returns.resolves.toEqualTypeOf<WebhookEvent[]>();

    const handle = (event: WebhookEvent) => {
      switch (event.type) {
        case 'message.delivered':
        case 'message.undelivered':
        case 'message.failed':
          expectTypeOf(event).toEqualTypeOf<MessageWebhookEvent>();
          expectTypeOf(event.data.status).toBeString();
          return event.data.id;
        case 'balance.low':
          expectTypeOf(event.data.balance.amount).toBeString();
          return event.data.threshold;
        default:
          return null;
      }
    };
    expect(handle).toBeTypeOf('function');
  });

  it('types event data with the open resource types, so new enum values compile', () => {
    expectTypeOf<MessageWebhookEvent['data']>().toEqualTypeOf<Message>();
    expectTypeOf<BalanceLow['balance']>().toEqualTypeOf<Amount>();

    const threshold: BalanceLow['threshold'] = 'a_future_threshold';
    const status: Message['status'] = 'a_future_status';
    expect([threshold, status]).toHaveLength(2);

    // The event types themselves stay closed, so a switch on `type` narrows.
    // @ts-expect-error not a known event type
    const type: WebhookEvent['type'] = 'a.future.type';
    expect(type).toBeDefined();
  });
});

describe('runtime', () => {
  it('explains the requirement when the runtime has no Web Crypto (Node 18)', async () => {
    at(PHP_BATCH);
    vi.stubGlobal('crypto', undefined);

    try {
      await expect(
        verifyWebhook({
          body: PHP_BATCH.body,
          headers: headersOf(PHP_BATCH),
          secret: PHP_BATCH.secret,
        }),
      ).rejects.toThrow(/Web Crypto.*--experimental-global-webcrypto/);
    } finally {
      vi.unstubAllGlobals();
      await installWebCrypto();
    }
  });
});
