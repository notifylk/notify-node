# @notifylk/sdk

The official Node.js / TypeScript SDK for the [Notify.lk](https://notify.lk) SMS API v2.

- Runs on Node 18+, Bun, Deno and edge runtimes (Cloudflare Workers, Vercel Edge), using the
  built-in `fetch`. No runtime dependencies.
- ESM and CommonJS builds, with types generated from the API spec.
- Safe retries, automatic idempotency keys on sends, auto-pagination and webhook verification
  built in.

## Install

```sh
npm i @notifylk/sdk
```

> **Beta.** API v2 is in public beta. Until it leaves beta, the SDK is released as
> `1.0.0-beta.N` on the `beta` dist-tag, so install it with `npm i @notifylk/sdk@beta`. The API
> promises additive changes only during the beta; the SDK follows semver from `1.0.0`.

## Create a client

Create an API v2 token in the dashboard under Settings → API Keys → "API v2 Access Tokens".

```ts
import { Notify } from '@notifylk/sdk';

const notify = new Notify({ token: process.env.NOTIFY_API_TOKEN! });
```

| Option       | Default                    | What it does                                                |
| ------------ | -------------------------- | ----------------------------------------------------------- |
| `token`      | required                   | Sent as `Authorization: Bearer <token>`.                    |
| `baseUrl`    | `https://api.notify.lk/v2` | The API to call.                                            |
| `timeout`    | `30000`                    | Milliseconds each attempt may take before it is abandoned.  |
| `maxRetries` | `2`                        | How many times a failed call is retried, when that is safe. |
| `fetch`      | the global `fetch`         | A custom `fetch`, e.g. for a proxy or for tests.            |

CommonJS works too: `const { Notify } = require('@notifylk/sdk');`.

Keep the token on your server. Don't ship it to a browser.

<!--
  The resource examples below (from "Send a message" to "Per-call options") follow
  src/resources. Keep them in step when method names or result shapes change.
-->

## Send a message

```ts
const result = await notify.messages.send({
  from: 'MyBrand', // an approved sender ID on your account
  to: '+94771234567', // or a list of up to 1000 numbers
  body: 'Your order has shipped.',
  client_ref: 'order-1234', // optional: your own reference, filterable later
});

console.log(result.campaign.id); // cmp_…
console.log(result.messages); // one per recipient: { id, to, status, … }
```

Results are the API's objects with their `snake_case` fields, plus `requestId` (the
response's `X-Request-Id`; quote it to support).

## Send in bulk

Up to 100 different messages, and 1000 recipients in total, in one request:

```ts
const result = await notify.messages.sendBulk({
  messages: [
    { from: 'MyBrand', to: '+94771234567', body: 'Hi Amal, your table is ready.' },
    { from: 'MyBrand', to: ['+94712345678', '+94761234567'], body: 'Doors open at 7.' },
  ],
});

// Each item is accepted or fails on its own, so check every entry of `results`.
for (const item of result.results) {
  if (item.status === 'accepted') {
    console.log(item.index, item.campaign?.id);
  } else {
    console.error(item.index, item.error?.code, item.error?.message);
  }
}
```

## Add recipients to a group

Sending adds new recipients to your contacts unless you pass `save_contacts: false`. To also add
every recipient to one of your groups, pass the group's id as `save_to_group_id`, on a send or on
each item of a bulk send:

```ts
await notify.messages.send({
  from: 'MyBrand',
  to: ['+94771234567', '+94712345678'],
  body: 'Thanks for joining!',
  save_to_group_id: 'grp_01JDQ3X7KD8M2N5P6R0T4VWXYZ',
});
```

Only the numbers in `to` get the message: it is not sent to the group's other members.
`save_to_group_id` cannot be combined with `save_contacts: false`.

## Text encoding

The encoding is detected from `body`: Sinhala, Tamil and other text that GSM cannot carry is
sent and billed as unicode. Pass `unicode` to choose it yourself. Only the body is looked at, so
if your contacts' names (`[fname]`, `[lname]`) are in Sinhala or Tamil and the body is not, pass
`unicode: true`, or the names arrive as `?`.

## Schedule a send

Pass `scheduled_at`, an ISO 8601 date-time with an explicit offset. Nothing is sent or billed
until the schedule fires.

```ts
const result = await notify.messages.send({
  from: 'MyBrand',
  to: '+94771234567',
  body: 'Reminder: your appointment is tomorrow at 10:00.',
  scheduled_at: '2026-07-10T15:00:00+05:30',
});

// Changed your mind? Cancel the campaign before it fires.
await notify.campaigns.cancel(result.campaign.id);
```

`sendBulk` takes `scheduled_at` too, for the whole batch.

## Pagination

Every `list` method returns a list you can iterate with `for await`. It fetches each next
page only when you reach it, following `links.next`:

```ts
for await (const message of notify.messages.list({ status: 'delivered' })) {
  console.log(message.id, message.to);
}
```

`.firstPage()` fetches one page, for when you show a page at a time or continue later:

```ts
const page = await notify.contacts.list({ per_page: 100 }).firstPage();

page.data; // the contacts on this page
page.hasMore; // whether another page follows
page.nextCursor; // pass it as `cursor` to get the next page; null on the last page

if (page.nextCursor !== null) {
  const next = await notify.contacts.list({ per_page: 100, cursor: page.nextCursor }).firstPage();
}
```

`.pages()` iterates page by page: `for await (const page of notify.contacts.list().pages())`.

## Errors

Every error from an API call is a `NotifyError`, or a subclass for its family:

| Class                      | When                                                                                                                            | Extra        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `AuthenticationError`      | `401`: a missing, invalid, expired or revoked token                                                                             |              |
| `PermissionError`          | `403`: account inactive, phone number not verified, API v2 not enabled, or the token lacks a scope or may not use the sender ID |              |
| `NotFoundError`            | `404`: an unknown resource, or a message or campaign of a sender ID the token may not use                                       |              |
| `ValidationError`          | `422`: validation or a business rule (e.g. `invalid_sender_id`)                                                                 | `fields`     |
| `InsufficientBalanceError` | `402`: not enough credits (`details.required`, `details.available`)                                                             |              |
| `RateLimitError`           | `429`, after the retries ran out                                                                                                | `retryAfter` |
| `IdempotencyError`         | an `Idempotency-Key` problem, e.g. `idempotency_key_reused`                                                                     |              |
| `ServerError`              | `5xx`, after the retries ran out                                                                                                |              |
| `ConnectionError`          | no response: a network error or a timeout                                                                                       | `timedOut`   |

Each has `code` (the API's error code, e.g. `validation_failed`), `status`, `details`,
`requestId` (quote it to support) and `docUrl`. An error from a send also has
`idempotencyKey`: see below.

```ts
import { InsufficientBalanceError, NotifyError, ValidationError } from '@notifylk/sdk';

try {
  await notify.messages.send({ from: 'MyBrand', to: '+94771234567', body: 'Hello!' });
} catch (error) {
  if (error instanceof ValidationError) {
    console.error(error.code, error.fields); // { 'to.0': ['The to.0 field must be ...'] }
  } else if (error instanceof InsufficientBalanceError) {
    console.error('Top up:', error.details);
  } else if (error instanceof NotifyError) {
    console.error(error.status, error.code, error.message, error.requestId);
  } else {
    throw error;
  }
}
```

The API may add error codes. Branch on the codes you know and fall back to the class or
`status`.

## Retries and idempotency

You don't need to write retry logic. The SDK retries with exponential backoff and jitter
(from 0.5 s, capped at 8 s), and honours `Retry-After`:

- every request: network errors, timeouts, `429` and `503`;
- sends: also `409 idempotency_key_in_progress`;
- reads (`GET`): also any other `5xx`.

It never retries any other `4xx`, or a send's other `5xx`. By default a call is retried twice
(three attempts); set `maxRetries` on the client or per call.

**Sends are idempotent automatically.** `messages.send` and `messages.sendBulk` get an
`Idempotency-Key` (a UUID v4) for each call, and every retry of that call reuses it, so a
retry never sends the message twice. To make your _own_ retries safe too, such as a job that
may run again after a crash, pass a key that identifies the send (keys last 24 hours):

```ts
await notify.messages.send(
  { from: 'MyBrand', to: '+94771234567', body: 'Your code is 123456.' },
  { idempotencyKey: `otp-${user.id}-${attempt.id}` },
);
```

**When a send still fails after its retries**, its error carries the key it used,
`error.idempotencyKey`. Whether to resend with that key depends on the error:

- **`ConnectionError`** (a network error or a timeout) **or `503`** (a `ServerError` with
  `status` 503): resend later with the same key, `{ idempotencyKey: error.idempotencyKey }`. A
  `503` sent and billed nothing, and if the lost request did go through, the API replays its
  response instead of sending again (when that response is a `500`, see the next point).
- **`500`, or any other `5xx`** (`ServerError`): the send may or may not have gone out, and
  the API replays this same error to the key for its whole 24 hours, so resending with it
  tells you nothing. Check what was actually sent, e.g. by the `client_ref` you set on the
  send, and resend only what's missing, with a new key (a new call gets one):

  ```ts
  const sent = await notify.messages.list({ client_ref: 'order-1234' }).firstPage();
  ```

- **`409 idempotency_key_in_progress`** (`IdempotencyError`): the first request with this key
  is still running and outlasted the SDK's retries. Resend with the same key a little later
  to get that request's response.
- **`409 idempotency_key_interrupted`** (`IdempotencyError`): the first request with this key
  was interrupted on the API's side after it started, and its response was lost.
  `error.details.campaign_ids` lists the campaigns it created (it is missing when they can't
  be determined: check by `client_ref` instead). Check them, e.g. with
  `notify.messages.list({ campaign_id })`, and send anything missing with a new key.
- **`403 sender_id_not_allowed`** (`PermissionError`) **when you resend with an earlier key**: this
  attempt sent nothing, but the original request may have gone out. The token may not use a
  sender ID that request used. Resend with the same key and a token that may use it, or check by
  `client_ref` with such a token. Don't switch to a new key before you know.
- Any other `4xx` sent and billed nothing. Fix the request before you send it again.

In a `sendBulk`, an item can fail on its own with `server_error` while the request succeeds.
Treat it like a `500`: check by `client_ref` before you resend it, in a new request.

**If you may abort a send** (with `signal`), pass your own `idempotencyKey`. An aborted call
rejects with the signal's `reason`, which doesn't carry the generated key, so without your
own key you can't safely resend it. Treat an aborted send like a `ConnectionError`.

## Per-call options

Every method takes an options object as its last argument:

| Option           | What it does                                                                                                           |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `signal`         | An `AbortSignal`. Aborting cancels the call, including a wait between retries, and rejects with the signal's `reason`. |
| `timeout`        | Milliseconds each attempt may take. Overrides the client's `timeout`.                                                  |
| `maxRetries`     | Overrides the client's `maxRetries`.                                                                                   |
| `idempotencyKey` | The `Idempotency-Key` of a send. Ignored by other methods.                                                             |

```ts
const controller = new AbortController();
setTimeout(() => controller.abort(), 5_000);

const account = await notify.account.get({ signal: controller.signal, maxRetries: 0 });
```

## Webhooks

Notify.lk can POST events to your server instead of you polling: delivery reports
(`message.delivered`, `message.undelivered`, `message.failed`), `balance.low` and
`webhook.test`. Register the URL under Settings → Webhooks, where you also find the
endpoint's signing secret (`whsec_…`).

`verifyWebhook` checks the request's signature and age and returns its events:

```ts
import { verifyWebhook, WebhookVerificationError } from '@notifylk/sdk';

const events = await verifyWebhook({
  body, // the RAW request body: a string, Buffer, Uint8Array or ArrayBuffer
  headers, // a Headers object, or a plain object such as Node's req.headers
  secret: process.env.NOTIFY_WEBHOOK_SECRET!,
});
```

It throws `WebhookVerificationError` when the request is not genuine or not fresh: a missing
`webhook-*` header, a timestamp more than 5 minutes away from your clock (in either
direction; change it with `tolerance`, in seconds), or no matching signature. Answer those
with `400`. Mistakes in your own setup (a parsed body, a malformed secret, no Web Crypto)
throw a `TypeError` or `Error` instead, so they show up as server errors.

**Pass the raw body.** The signature covers the exact bytes we sent. If a JSON body parser
runs first and you pass the parsed object, or re-encode it with `JSON.stringify`, the
signature no longer matches. `verifyWebhook` rejects an object with an error saying so. Here
is how to get the raw body in common frameworks. Prefer bytes where you can: a string from
`request.text()` works for our bodies, but decoding drops a byte-order mark and replaces
invalid UTF-8, while `request.arrayBuffer()` keeps the bytes exactly.

### Express

```ts
import express from 'express';
import { verifyWebhook, WebhookVerificationError } from '@notifylk/sdk';

const app = express();

// express.raw on this route only, so req.body is a Buffer. Register the route before any
// app-wide express.json(), or exclude its path from it.
app.post('/webhooks/notify', express.raw({ type: 'application/json' }), async (req, res, next) => {
  try {
    const events = await verifyWebhook({
      body: req.body,
      headers: req.headers,
      secret: process.env.NOTIFY_WEBHOOK_SECRET!,
    });
    await enqueue(events); // store them; do the slow work after responding
    res.sendStatus(204);
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      res.status(400).send(error.message);
    } else {
      next(error);
    }
  }
});
```

### Fastify

```ts
import Fastify from 'fastify';
import { verifyWebhook, WebhookVerificationError } from '@notifylk/sdk';

const fastify = Fastify();

// A plugin scope with its own JSON parser that keeps the raw bytes. Routes outside it keep
// Fastify's normal JSON parsing.
fastify.register(async (scope) => {
  scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) =>
    done(null, body),
  );

  scope.post('/webhooks/notify', async (request, reply) => {
    try {
      const events = await verifyWebhook({
        body: request.body as Buffer,
        headers: request.headers,
        secret: process.env.NOTIFY_WEBHOOK_SECRET!,
      });
      await enqueue(events);
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof WebhookVerificationError) {
        return reply.code(400).send(error.message);
      }
      throw error;
    }
  });
});
```

### Next.js route handlers

```ts
// app/webhooks/notify/route.ts
import { verifyWebhook, WebhookVerificationError } from '@notifylk/sdk';

export async function POST(request: Request) {
  try {
    const events = await verifyWebhook({
      body: await request.arrayBuffer(), // the exact bytes; not request.json()
      headers: request.headers,
      secret: process.env.NOTIFY_WEBHOOK_SECRET!,
    });
    await enqueue(events);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      return new Response(error.message, { status: 400 });
    }
    throw error;
  }
}
```

It works the same in the Edge runtime (`export const runtime = 'edge'`).

### Hono

On Node, Bun, Deno and Cloudflare Workers alike:

```ts
import { Hono } from 'hono';
import { verifyWebhook, WebhookVerificationError } from '@notifylk/sdk';

const app = new Hono<{ Bindings: { NOTIFY_WEBHOOK_SECRET: string } }>();

app.post('/webhooks/notify', async (c) => {
  try {
    const events = await verifyWebhook({
      body: await c.req.arrayBuffer(), // the exact bytes; not c.req.json()
      headers: c.req.raw.headers,
      secret: c.env.NOTIFY_WEBHOOK_SECRET,
    });
    await enqueue(events);
    return c.body(null, 204);
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      return c.text(error.message, 400);
    }
    throw error;
  }
});
```

### Batches, duplicates and event types

- **Every request is a batch** of 1 to 100 events, possibly of different types. A `2xx`
  answered within 10 seconds acknowledges all of them; after anything else, the events are
  sent again later. Respond quickly and do slow work afterwards.
- **Deduplicate on `events[].id`, not on `webhook-id`.** Delivery is at least once and in
  any order: the same event can arrive again in a later request, and a retry may group events
  differently. `webhook-id` identifies a _request_, and every retry gets a new one. (This is
  where we differ from the Standard Webhooks specification, where `webhook-id` identifies the
  event.)
- **Branch on `type`, and ignore types you don't know.** New event types may be added at any
  time. `verifyWebhook` returns them too, unchanged: acknowledge them and move on. Don't
  throw, or the whole batch comes back.

```ts
import type { WebhookEvent } from '@notifylk/sdk';

async function handle(events: WebhookEvent[]) {
  for (const event of events) {
    if (await alreadyProcessed(event.id)) {
      continue; // a duplicate delivery
    }
    switch (event.type) {
      case 'message.delivered':
      case 'message.undelivered':
      case 'message.failed':
        await updateMessage(event.data.id, event.data.status, event.data.error);
        break;
      case 'balance.low':
        await alertFinance(event.data.balance.amount); // a decimal string, e.g. '24.50'
        break;
      default:
        break; // webhook.test, or a type this SDK version doesn't know yet
    }
    await markProcessed(event.id);
  }
}
```

The signatures follow [Standard Webhooks](https://www.standardwebhooks.com): the base64
HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{body}`, keyed with the decoded bytes of the
`whsec_` secret. `verifyWebhook` checks every `v1,` entry of `webhook-signature` in constant
time, so it keeps working if several signatures are sent during a secret rotation.

## Supported runtimes

| Runtime                                       | Support                                                  |
| --------------------------------------------- | -------------------------------------------------------- |
| Node 20, 22, 24 and later                     | Everything.                                              |
| Node 18                                       | Everything; `verifyWebhook` needs Web Crypto, see below. |
| Bun, Deno                                     | Everything.                                              |
| Cloudflare Workers, Vercel Edge, Next.js Edge | Everything.                                              |
| Browsers                                      | Works, but don't put an API token in a page.             |

CI tests on Node 18, 20, 22 and 24, and imports the package on Bun and Deno. The SDK uses
only web-standard APIs (`fetch`, `AbortController`, Web Crypto) and no Node-only modules.

**Node 18 and webhooks.** `verifyWebhook` computes the HMAC with Web Crypto
(`globalThis.crypto.subtle`), which Node 18 only exposes behind a flag. Without it,
`verifyWebhook` throws an error explaining this. Either start Node with
`node --experimental-global-webcrypto`, or install it once at startup:

```js
import { webcrypto } from 'node:crypto';

globalThis.crypto ??= webcrypto;
```

Node 20 and later need neither, and the rest of the SDK works on Node 18 without them. (Node
18 itself reached end of life in April 2025.)

## Development

Requires Node (version in `.nvmrc`) and pnpm (version in `package.json`, `packageManager`).

```sh
pnpm install
pnpm test          # Vitest, against a mocked fetch
pnpm typecheck
pnpm lint          # Biome; `pnpm format` fixes formatting
pnpm build         # ESM + CJS + types into dist/ (tsup)
pnpm smoke         # packs the package and imports it by name (after `pnpm build`)
```

### Spec types

`src/generated/openapi.ts` is generated by `openapi-typescript` from the API spec and checked
in. Don't edit it by hand.

- `pnpm generate` regenerates it from `spec/openapi.yaml`, a snapshot of
  `docs/api/v2/openapi.yaml` in the API repository. Update the snapshot first.
- `pnpm check:types` fails when the file is out of date with the spec. CI runs it.

Both read the snapshot by default. Set `SPEC_URL` (a path or a URL), or pass `--spec`, to use
another spec, such as the public one once it is served:

```sh
SPEC_URL=https://api.notify.lk/v2/openapi.json pnpm check:types
```

### Releasing

`.github/workflows/publish.yml` publishes to npm with provenance when a version tag (`v*`) is
pushed; publish the GitHub release from that tag. A first job fails unless the tagged commit
is on `main` and the tag is `v` followed by the `package.json` version, then runs the checks
and tests and packs the tarball. A second job, in the `npm` environment (which requires a
reviewer's approval), publishes that tarball: prereleases (`1.0.0-beta.N`) on the `beta`
dist-tag, other versions on `latest`.

## License

Apache-2.0
