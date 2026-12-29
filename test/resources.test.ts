import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  type Account,
  type Campaign,
  ConnectionError,
  type Contact,
  type Message,
  type Notify,
  type NotifyError,
  type PaginatedList,
  type RequestOptions,
  type SendBulkParams,
  type SendMessageParams,
  ServerError,
} from '../src';
import type { components } from '../src/generated/openapi';
import {
  apiError,
  client,
  json,
  mockFetch,
  networkError,
  REQUEST_ID,
  type RecordedCall,
} from './helpers';
import { example, operations, type SpecOperation } from './spec';

const BASE = 'https://api.notify.lk/v2';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface Input {
  id: string;
  // biome-ignore lint/suspicious/noExplicitAny: bodies and filters come from the spec's examples.
  body: any;
  // biome-ignore lint/suspicious/noExplicitAny: bodies and filters come from the spec's examples.
  query: any;
  options: RequestOptions;
}

type Call = (notify: Notify, input: Input) => Promise<unknown> | PaginatedList<unknown>;

/**
 * Every operation of the spec, and the SDK method that calls it. The test below fails when the
 * spec has an operation that is missing here, so a new one can't be missed silently.
 */
const sdk: Record<string, Call> = {
  sendMessage: (n, { body, options }) => n.messages.send(body, options),
  sendBulkMessages: (n, { body, options }) => n.messages.sendBulk(body, options),
  listMessages: (n, { query, options }) => n.messages.list(query, options),
  getMessage: (n, { id, options }) => n.messages.get(id, options),
  listCampaigns: (n, { query, options }) => n.campaigns.list(query, options),
  getCampaign: (n, { id, options }) => n.campaigns.get(id, options),
  cancelCampaign: (n, { id, options }) => n.campaigns.cancel(id, options),
  getAccount: (n, { options }) => n.account.get(options),
  listContacts: (n, { query, options }) => n.contacts.list(query, options),
  createContact: (n, { body, options }) => n.contacts.create(body, options),
  getContact: (n, { id, options }) => n.contacts.get(id, options),
  updateContact: (n, { id, body, options }) => n.contacts.update(id, body, options),
  deleteContact: (n, { id, options }) => n.contacts.delete(id, options),
  listGroups: (n, { query, options }) => n.groups.list(query, options),
  createGroup: (n, { body, options }) => n.groups.create(body, options),
  getGroup: (n, { id, options }) => n.groups.get(id, options),
  updateGroup: (n, { id, body, options }) => n.groups.update(id, body, options),
  deleteGroup: (n, { id, options }) => n.groups.delete(id, options),
};

/** Operations the API calls on you, which the SDK handles outside the client. */
const notClientMethods: Record<string, string> = {
  receiveWebhookEvents: 'verifyWebhook() (notifylk/notify-new-laravel-app#676)',
};

const clientOperations = operations.filter((operation) => !operation.webhook);

/** The response the spec's examples describe for an operation's success status. */
function successResponse(operation: SpecOperation): { response: Response; body: unknown } {
  const { status, schema } = operation.success;
  if (schema === undefined) {
    return {
      response: new Response(null, { status, headers: { 'x-request-id': REQUEST_ID } }),
      body: undefined,
    };
  }
  const body = example(schema);
  return { response: json(status, body), body };
}

/** The input for an operation: its `{id}`, request body and filters, from the spec's examples. */
function inputFor(operation: SpecOperation, overrides: Partial<Input> = {}): Input {
  return {
    id: operation.pathId ?? '',
    body: operation.requestSchema === undefined ? undefined : example(operation.requestSchema),
    query: Object.fromEntries(
      operation.query.map((parameter) => [parameter.name, example(parameter.schema)]),
    ),
    options: {},
    ...overrides,
  };
}

/** Calls the SDK method; a list fetches its first page. */
async function invoke(operation: SpecOperation, reply: Response, input: Input) {
  const { fetch, calls } = mockFetch(reply);
  const { notify } = client(fetch);
  const call = sdk[operation.operationId];
  if (call === undefined) {
    throw new Error(`No SDK method for ${operation.operationId}.`);
  }
  const returned = call(notify, input);
  const result = returned instanceof Promise ? await returned : await returned.firstPage();
  return { result, calls, isList: !(returned instanceof Promise) };
}

function expectedPath(operation: SpecOperation, id: string): string {
  return operation.path.replace('{id}', encodeURIComponent(id));
}

function only(calls: RecordedCall[]): RecordedCall {
  expect(calls).toHaveLength(1);
  return calls[0] as RecordedCall;
}

describe('save_to_group_id', () => {
  const group = 'grp_01JDQ3X7KD8M2N5P6R0T4VWXYZ';
  const message = { from: 'MyBrand', to: '+94771234567', body: 'Hi', save_to_group_id: group };

  it('is sent with a single send', async () => {
    const { fetch, calls } = mockFetch(json(201, {}));
    const params: SendMessageParams = message;

    await client(fetch).notify.messages.send(params);

    expect(JSON.parse(only(calls).body ?? 'null')).toEqual(message);
  });

  it('is sent with each item of a bulk send', async () => {
    const { fetch, calls } = mockFetch(json(200, {}));
    const params: SendBulkParams = { messages: [message, { ...message, save_to_group_id: null }] };

    await client(fetch).notify.messages.sendBulk(params);

    expect(JSON.parse(only(calls).body ?? 'null')).toEqual(params);
  });
});

describe('operation coverage', () => {
  it('maps every operationId in the spec to an SDK method', () => {
    expect(Object.keys(sdk).sort()).toEqual(
      clientOperations.map((operation) => operation.operationId).sort(),
    );
    expect(Object.keys(notClientMethods).sort()).toEqual(
      operations
        .filter((operation) => operation.webhook)
        .map((operation) => operation.operationId)
        .sort(),
    );
    expect(operations).toHaveLength(19);
  });
});

describe.each(clientOperations.map((operation) => [operation.operationId, operation] as const))(
  '%s',
  (_operationId, operation) => {
    it('sends the method, path, query and body from the spec', async () => {
      const input = inputFor(operation);
      const { response } = successResponse(operation);

      const { calls } = await invoke(operation, response, input);

      const call = only(calls);
      const url = new URL(call.url);
      expect(call.method).toBe(operation.method);
      expect(url.origin + url.pathname).toBe(BASE + expectedPath(operation, input.id));
      expect(Object.fromEntries(url.searchParams)).toEqual(
        Object.fromEntries(Object.entries(input.query).map(([key, value]) => [key, String(value)])),
      );
      if (operation.requestSchema === undefined) {
        expect(call.body).toBeUndefined();
        expect(call.headers.has('content-type')).toBe(false);
      } else {
        expect(JSON.parse(call.body ?? 'null')).toEqual(input.body);
        expect(call.headers.get('content-type')).toBe('application/json');
      }
    });

    it(
      operation.idempotent
        ? 'sends the Idempotency-Key, generated or given'
        : 'sends no Idempotency-Key',
      async () => {
        const generated = await invoke(operation, successResponse(operation).response, {
          ...inputFor(operation),
        });
        const given = await invoke(operation, successResponse(operation).response, {
          ...inputFor(operation),
          options: { idempotencyKey: 'order-1234' },
        });

        const generatedKey = only(generated.calls).headers.get('idempotency-key');
        const givenKey = only(given.calls).headers.get('idempotency-key');
        if (operation.idempotent) {
          expect(generatedKey).toMatch(UUID_V4);
          expect(givenKey).toBe('order-1234');
        } else {
          expect(generatedKey).toBeNull();
          expect(givenKey).toBeNull();
        }
      },
    );

    it('returns the parsed result with requestId', async () => {
      const { response, body } = successResponse(operation);

      const { result, isList } = await invoke(operation, response, inputFor(operation));

      // biome-ignore lint/suspicious/noExplicitAny: the example body is untyped.
      const envelope = body as any;
      if (isList) {
        expect(result).toEqual({
          data: envelope.data,
          hasMore: envelope.meta.has_more,
          nextCursor: envelope.meta.next_cursor,
          requestId: REQUEST_ID,
        });
      } else if (body === undefined) {
        expect(result).toEqual({ requestId: REQUEST_ID });
      } else if (operation.operationId === 'createContact') {
        expect(result).toEqual({
          ...envelope.data,
          requestId: REQUEST_ID,
          created: operation.success.status === 201,
        });
      } else {
        expect(result).toEqual({ ...envelope.data, requestId: REQUEST_ID });
      }
    });

    if (operation.pathId !== undefined) {
      it('URL-encodes the id in the path', async () => {
        const id = 'ct_1/../account?x=1#y z';
        const { response } = successResponse(operation);

        const { calls } = await invoke(operation, response, inputFor(operation, { id }));

        const url = new URL(only(calls).url);
        expect(url.pathname).toBe(new URL(BASE).pathname + expectedPath(operation, id));
        expect(url.search).toBe('');
        expect(url.hash).toBe('');
      });

      it('refuses an empty id without a request', async () => {
        const { fetch, calls } = mockFetch();
        const { notify } = client(fetch);
        const call = sdk[operation.operationId] as Call;

        await expect(call(notify, inputFor(operation, { id: '' }))).rejects.toThrow(TypeError);
        expect(calls).toHaveLength(0);
      });
    }
  },
);

const sendMessage = operations.find((operation) => operation.operationId === 'sendMessage');

describe('messages.send', () => {
  it.each(Object.entries(sendMessage?.requestExamples ?? {}))(
    'sends the spec example "%s" as is',
    async (_name, body) => {
      const { fetch, calls } = mockFetch(json(201, example(sendMessage?.success.schema)));
      const { notify } = client(fetch);

      await notify.messages.send(body as SendMessageParams);

      expect(JSON.parse(only(calls).body ?? 'null')).toEqual(body);
    },
  );

  it('sends a Date scheduled_at as ISO 8601 in UTC', async () => {
    const { fetch, calls } = mockFetch(json(202, example(sendMessage?.success.schema)));
    const { notify } = client(fetch);

    await notify.messages.send({
      from: 'MyBrand',
      to: '+94771234567',
      body: 'Hello!',
      scheduled_at: new Date('2026-07-10T09:00:00+05:30'),
    });

    expect(JSON.parse(only(calls).body ?? 'null').scheduled_at).toBe('2026-07-10T03:30:00.000Z');
  });

  it('accepts a bulk send with a Date scheduled_at', async () => {
    const { fetch, calls } = mockFetch(json(200, { data: { results: [] } }));
    const { notify } = client(fetch);
    const params: SendBulkParams = {
      scheduled_at: new Date('2026-07-10T03:30:00Z'),
      messages: [{ from: 'MyBrand', to: ['+94771234567'], body: 'Hello!' }],
    };

    const result = await notify.messages.sendBulk(params);

    expect(JSON.parse(only(calls).body ?? 'null').scheduled_at).toBe('2026-07-10T03:30:00.000Z');
    expect(result).toEqual({ results: [], requestId: REQUEST_ID });
  });

  it('converts a Date inside a bulk item too', async () => {
    const { fetch, calls } = mockFetch(json(200, { data: { results: [] } }));
    const { notify } = client(fetch);
    const item = { from: 'MyBrand', to: '+94771234567', body: 'Hello!' };

    await notify.messages.sendBulk({
      messages: [item, { ...item, sent_after: new Date('2026-07-10T03:30:00Z') } as typeof item],
    });

    expect(JSON.parse(only(calls).body ?? 'null').messages[1].sent_after).toBe(
      '2026-07-10T03:30:00.000Z',
    );
  });

  // JSON.stringify turns an invalid Date into `null`, and `scheduled_at: null` sends at once.
  it.each([
    [
      'send',
      'scheduled_at',
      (notify: Notify) =>
        notify.messages.send({
          from: 'MyBrand',
          to: '+94771234567',
          body: 'Hello!',
          scheduled_at: new Date('not a date'),
        }),
    ],
    [
      'sendBulk',
      'scheduled_at',
      (notify: Notify) =>
        notify.messages.sendBulk({
          scheduled_at: new Date(Number.NaN),
          messages: [{ from: 'MyBrand', to: '+94771234567', body: 'Hello!' }],
        }),
    ],
    [
      'a sendBulk item',
      'messages[0].scheduled_at',
      (notify: Notify) =>
        notify.messages.sendBulk({
          messages: [
            {
              from: 'MyBrand',
              to: '+94771234567',
              body: 'Hello!',
              scheduled_at: new Date('2026-13-45'),
            } as SendBulkParams['messages'][number],
          ],
        }),
    ],
  ])('refuses an invalid Date on %s without a request', async (_label, field, call) => {
    const { fetch, calls } = mockFetch();
    const { notify } = client(fetch);

    const error = await call(notify).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(TypeError);
    expect((error as TypeError).message).toBe(`notifylk: \`${field}\` is an invalid Date.`);
    expect(calls).toHaveLength(0);
  });

  it('reuses one Idempotency-Key across retries and reports it on failure', async () => {
    const { fetch, calls } = mockFetch(
      apiError(503, 'service_unavailable'),
      apiError(409, 'idempotency_key_in_progress'),
      apiError(503, 'service_unavailable'),
    );
    const { notify } = client(fetch);

    const error = await notify.messages
      .send({ from: 'MyBrand', to: '+94771234567', body: 'Hello!' })
      .catch((reason: unknown) => reason);

    const keys = calls.map((call) => call.headers.get('idempotency-key'));
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(UUID_V4);
    expect(error).toBeInstanceOf(ServerError);
    expect((error as NotifyError).idempotencyKey).toBe(keys[0]);
  });

  it("reports the caller's Idempotency-Key when a bulk send fails", async () => {
    const { fetch, calls } = mockFetch(networkError(), networkError(), networkError());
    const { notify } = client(fetch);

    const error = await notify.messages
      .sendBulk(
        { messages: [{ from: 'MyBrand', to: '+94771234567', body: 'Hello!' }] },
        { idempotencyKey: 'bulk-42' },
      )
      .catch((reason: unknown) => reason);

    expect(calls.map((call) => call.headers.get('idempotency-key'))).toEqual([
      'bulk-42',
      'bulk-42',
      'bulk-42',
    ]);
    expect(error).toBeInstanceOf(ConnectionError);
    expect((error as NotifyError).idempotencyKey).toBe('bulk-42');
  });

  it('returns accepted and failed bulk items side by side', async () => {
    const campaign = example({ $ref: '#/components/schemas/Campaign' });
    const summary = example({ $ref: '#/components/schemas/MessageSummary' });
    const failedExample = example({ $ref: '#/components/schemas/BulkItemResult' }) as object;
    const results = [
      { index: 0, status: 'accepted', campaign, messages: [summary] },
      failedExample,
      {
        index: 2,
        status: 'failed',
        error: {
          code: 'validation_failed',
          message: 'The to.1 field must be a valid E.164 number.',
          fields: { 'to.1': ['The to.1 field must be a valid E.164 number.'] },
        },
      },
      {
        index: 3,
        status: 'failed',
        error: {
          code: 'unsupported_destination',
          message: 'Unsupported destination.',
          details: { supported_countries: ['LK'] },
        },
      },
    ];
    const { fetch } = mockFetch(json(200, { data: { results } }));
    const { notify } = client(fetch);
    const item = { from: 'MyBrand', to: '+94771234567', body: 'Hello!' };

    const result = await notify.messages.sendBulk({ messages: [item, item, item, item] });

    expect(result).toEqual({ results, requestId: REQUEST_ID });
    expect(result.results.map((entry) => entry.status)).toEqual([
      'accepted',
      'failed',
      'failed',
      'failed',
    ]);
    expect(result.results[0]?.campaign).toEqual(campaign);
    expect(result.results[1]?.error?.code).toBe('invalid_sender_id');
    expect(result.results[2]?.error?.fields).toEqual({
      'to.1': ['The to.1 field must be a valid E.164 number.'],
    });
    expect(result.results[3]?.error?.details).toEqual({ supported_countries: ['LK'] });
  });
});

const createContact = operations.find((operation) => operation.operationId === 'createContact');

describe('contacts.create', () => {
  it.each([
    [201, true],
    [200, false],
  ])('answered %i, reports created: %s', async (status, created) => {
    const contact = example(createContact?.success.schema) as { data: Contact };
    const { fetch } = mockFetch(json(status, contact));
    const { notify } = client(fetch);

    const result = await notify.contacts.create({ phone_number: '+94771234567' });

    expect(result).toEqual({ ...contact.data, requestId: REQUEST_ID, created });
    expectTypeOf(result.created).toEqualTypeOf<boolean>();
  });
});

describe('list filters', () => {
  it('sends Date filters as ISO 8601 in UTC and leaves out unset ones', async () => {
    const { fetch, calls } = mockFetch(json(200, { data: [], meta: {}, links: { next: null } }));
    const { notify } = client(fetch);

    await notify.messages
      .list({
        from_date: new Date('2026-07-10T00:00:00+05:30'),
        to_date: '2026-07-11',
        status: 'delivered',
        client_ref: undefined,
      })
      .firstPage();

    expect(only(calls).url).toBe(
      `${BASE}/messages?from_date=2026-07-09T18%3A30%3A00.000Z&to_date=2026-07-11&status=delivered`,
    );
  });

  it('refuses an invalid Date filter when list() is called', () => {
    const { fetch, calls } = mockFetch();
    const { notify } = client(fetch);

    expect(() => notify.campaigns.list({ from_date: new Date('nope') })).toThrow(
      new TypeError('notifylk: `from_date` is an invalid Date.'),
    );
    expect(calls).toHaveLength(0);
  });

  it('keeps the filters while following the next pages', async () => {
    const campaign = example({ $ref: '#/components/schemas/Campaign' });
    const { fetch, calls } = mockFetch(
      json(200, {
        data: [campaign],
        meta: { per_page: 1, next_cursor: 'c2', prev_cursor: null, has_more: true },
        links: { next: `${BASE}/campaigns?status=completed&per_page=1&cursor=c2` },
      }),
      json(200, {
        data: [campaign],
        meta: { per_page: 1, next_cursor: null, prev_cursor: 'c1', has_more: false },
        links: { next: null },
      }),
    );
    const { notify } = client(fetch);

    const items: Campaign[] = [];
    for await (const campaign of notify.campaigns.list({ status: 'completed', per_page: 1 })) {
      items.push(campaign);
    }

    expect(items).toHaveLength(2);
    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/campaigns?status=completed&per_page=1`,
      `${BASE}/campaigns?status=completed&per_page=1&cursor=c2`,
    ]);
  });
});

describe('forward compatibility', () => {
  it('passes unknown fields and enum values through', async () => {
    const message = example({ $ref: '#/components/schemas/Message' }) as Record<string, unknown>;
    const { fetch } = mockFetch(
      json(200, {
        data: {
          ...message,
          channel: 'whatsapp',
          status: 'read',
          error: { stage: 'routing', code: 'new_code', message: 'New.', provider_code: 'X' },
          read_at: '2026-07-10T09:31:00Z',
        },
      }),
    );
    const { notify } = client(fetch);

    const result = await notify.messages.get('msg_1');

    expect(result.channel).toBe('whatsapp');
    expect(result.status).toBe('read');
    expect(result.error?.code).toBe('new_code');
    expect((result as unknown as Record<string, unknown>).read_at).toBe('2026-07-10T09:31:00Z');
  });

  it('keeps amounts as strings, exactly as sent', async () => {
    const { fetch } = mockFetch(
      json(200, { data: { name: 'Acme Ltd', balance: { amount: '1200.50000', unit: 'sms' } } }),
    );
    const { notify } = client(fetch);

    const account = await notify.account.get();

    expect(account.balance).toEqual({ amount: '1200.50000', unit: 'sms' });
    expect(account.requestId).toBe(REQUEST_ID);
  });
});

type Schemas = components['schemas'];

describe('public types', () => {
  it('accept everything the spec types allow', () => {
    expectTypeOf<Schemas['Message']>().toExtend<Message>();
    expectTypeOf<Schemas['Campaign']>().toExtend<Campaign>();
    expectTypeOf<Schemas['Contact']>().toExtend<Contact>();
    expectTypeOf<Schemas['Account']>().toExtend<Account>();
    expectTypeOf<Schemas['SendMessageRequest']>().toExtend<SendMessageParams>();
    expectTypeOf<Schemas['SendBulkRequest']>().toExtend<SendBulkParams>();
  });

  it('have the same fields as the spec types', () => {
    expectTypeOf<keyof Message>().toEqualTypeOf<keyof Schemas['Message']>();
    expectTypeOf<keyof Campaign>().toEqualTypeOf<keyof Schemas['Campaign']>();
    expectTypeOf<keyof Contact>().toEqualTypeOf<keyof Schemas['Contact']>();
    expectTypeOf<keyof Account>().toEqualTypeOf<keyof Schemas['Account']>();
    expectTypeOf<keyof SendMessageParams>().toEqualTypeOf<keyof Schemas['SendMessageRequest']>();
  });

  it('widen enums to any string', () => {
    expectTypeOf<'read'>().toExtend<Message['status']>();
    expectTypeOf<'whatsapp'>().toExtend<Message['channel']>();
    expectTypeOf<Account['balance']['amount']>().toEqualTypeOf<string>();
  });
});
