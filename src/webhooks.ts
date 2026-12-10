import type { components } from './generated/openapi';
import type { Open } from './resources/open';
import type { Amount, Message } from './resources/types';

type Schemas = components['schemas'];

/**
 * The fields every event has, from the spec, with `type` kept as its literals so that
 * `switch (event.type)` narrows `data`.
 */
type EventFields<
  Name extends 'MessageWebhookEvent' | 'BalanceLowWebhookEvent' | 'TestWebhookEvent',
> = Pick<Schemas[Name], 'id' | 'type' | 'created_at'>;

/** `message.delivered`, `message.undelivered` or `message.failed`: `data` is the message. */
export interface MessageWebhookEvent extends EventFields<'MessageWebhookEvent'> {
  /**
   * The message as `messages.get()` returns it. `status` and `error` always match `type`, even
   * if the message has moved on since; the other fields describe it when the request was built.
   */
  data: Message;
}

/** The `data` of a `balance.low` event. */
export interface BalanceLow extends Open<Omit<Schemas['BalanceLow'], 'balance'>> {
  /** The credits available to send with when the threshold tripped. */
  balance: Amount;
}

/** `balance.low`: `data` has the balance and the threshold that tripped. */
export interface BalanceLowWebhookEvent extends EventFields<'BalanceLowWebhookEvent'> {
  data: BalanceLow;
}

/** `webhook.test`, sent from Settings → Webhooks. `data` carries nothing you need to read. */
export interface TestWebhookEvent extends EventFields<'TestWebhookEvent'> {
  data: Record<string, unknown>;
}

/**
 * One webhook event. Branch on `type`.
 *
 * The union lists the event types this SDK version knows. The API may add types at any
 * time, and `verifyWebhook` returns those events too, unchanged: acknowledge an event of a
 * type you don't know and ignore it (a `default:` branch that does nothing). Never throw on
 * one, or the whole batch is sent again.
 */
export type WebhookEvent = MessageWebhookEvent | BalanceLowWebhookEvent | TestWebhookEvent;

/** The request headers: a `Headers` object, or a plain object such as Node's `req.headers`. */
export type WebhookHeaders =
  | { get(name: string): string | null }
  | Record<string, string | readonly string[] | undefined>;

export interface VerifyWebhookOptions {
  /**
   * The raw request body, exactly as received: a string, or bytes (`Uint8Array`, which
   * includes Node's `Buffer`, or `ArrayBuffer`). Not the parsed JSON: re-encoding JSON
   * changes the bytes and breaks the signature.
   */
  body: string | Uint8Array | ArrayBuffer;
  /** The request headers. Names are matched case-insensitively. */
  headers: WebhookHeaders;
  /** The endpoint's signing secret from Settings → Webhooks: `whsec_` followed by base64. */
  secret: string;
  /**
   * Seconds `webhook-timestamp` may be away from the current time, in either direction.
   * Defaults to 300 (5 minutes).
   */
  tolerance?: number | undefined;
}

/** The default `tolerance`: 5 minutes, in seconds. */
export const DEFAULT_WEBHOOK_TOLERANCE = 300;

/**
 * The request is not a genuine, fresh webhook from Notify.lk: a signing header is missing
 * or malformed, the timestamp is outside the tolerance, or no signature matches. Answer it
 * with a `400` and don't act on it.
 *
 * Mistakes in your own code (a parsed body instead of the raw one, a malformed secret, a
 * runtime without Web Crypto) throw a `TypeError` or `Error` instead, so they surface as
 * server errors rather than as rejected requests.
 */
export class WebhookVerificationError extends Error {
  override name = 'WebhookVerificationError';
}

const SECRET_PREFIX = 'whsec_';
const SIGNATURE_VERSION = 'v1,';

/**
 * Verifies a webhook request and returns its events.
 *
 * It checks the [Standard Webhooks](https://www.standardwebhooks.com) signature: the base64
 * HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{body}`, keyed with the decoded bytes of
 * the `whsec_` secret, against every `v1,` entry of `webhook-signature`, in constant time.
 * It also rejects a `webhook-timestamp` more than `tolerance` seconds (default 5 minutes)
 * away from now, to stop replays.
 *
 * A request carries a batch of 1 to 100 events, and an event can arrive more than once:
 * deduplicate on each event's `id`, not on `webhook-id` (which is new for every request).
 *
 * It uses Web Crypto (`globalThis.crypto.subtle`), so it runs on Node 20+, Bun, Deno and
 * edge runtimes. Node 18 needs `--experimental-global-webcrypto` (see the README).
 *
 * @throws {WebhookVerificationError} when the request is not genuine or not fresh.
 * @throws {TypeError} when `body` is not the raw body or `secret` is not a `whsec_` secret.
 */
export async function verifyWebhook(options: VerifyWebhookOptions): Promise<WebhookEvent[]> {
  const body = rawBodyBytes(options?.body);
  const key = decodeSecret(options.secret);
  const tolerance = options.tolerance ?? DEFAULT_WEBHOOK_TOLERANCE;
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
    throw new TypeError('notifylk: `tolerance` must be a number of seconds, 0 or more.');
  }
  const subtle = webCrypto();

  const id = requiredHeader(options.headers, 'webhook-id');
  const timestamp = requiredHeader(options.headers, 'webhook-timestamp');
  const signatureHeader = requiredHeader(options.headers, 'webhook-signature');

  if (!/^\d+$/.test(timestamp)) {
    throw new WebhookVerificationError('The webhook-timestamp header is not a Unix timestamp.');
  }
  const age = Date.now() / 1000 - Number(timestamp);
  if (age > tolerance) {
    throw new WebhookVerificationError(
      'The webhook-timestamp is too old: the request may be a replay. Check your server clock if this keeps happening.',
    );
  }
  if (age < -tolerance) {
    throw new WebhookVerificationError(
      'The webhook-timestamp is in the future. Check your server clock if this keeps happening.',
    );
  }

  const cryptoKey = await subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const expected = new Uint8Array(
    await subtle.sign('HMAC', cryptoKey, concat(utf8(`${id}.${timestamp}.`), body)),
  );

  // Every entry is compared, with no early exit, so the time taken does not reveal which
  // entry matched or how much of it.
  let matched = false;
  // Entries are separated by spaces. A `Headers` object joins repeated headers with ", ",
  // so a trailing comma is a separator too (base64 never contains one).
  for (const entry of signatureHeader.split(/\s+/)) {
    if (!entry.startsWith(SIGNATURE_VERSION)) {
      continue;
    }
    const signature = decodeBase64(entry.slice(SIGNATURE_VERSION.length).replace(/,+$/, ''));
    if (signature !== null && constantTimeEqual(signature, expected)) {
      matched = true;
    }
  }
  if (!matched) {
    throw new WebhookVerificationError(
      'No webhook-signature matches: the body was changed, or the secret is not this endpoint’s.',
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new WebhookVerificationError('The webhook body is not valid JSON.');
  }
  const events = (payload as { events?: unknown } | null)?.events;
  if (!Array.isArray(events)) {
    throw new WebhookVerificationError('The webhook body has no `events` array.');
  }
  return events as WebhookEvent[];
}

function rawBodyBytes(body: unknown): Uint8Array {
  if (typeof body === 'string') {
    return utf8(body);
  }
  if (body instanceof Uint8Array) {
    return body;
  }
  // The tag check also accepts an ArrayBuffer from another realm (a vm context, an iframe),
  // which fails `instanceof`. `ArrayBuffer.isView` works across realms already.
  if (
    body instanceof ArrayBuffer ||
    Object.prototype.toString.call(body) === '[object ArrayBuffer]'
  ) {
    return new Uint8Array(body as ArrayBuffer);
  }
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  const got =
    body === null || body === undefined
      ? String(body)
      : typeof body === 'object'
        ? 'an object (the body was probably already parsed as JSON)'
        : `a ${typeof body}`;
  throw new TypeError(
    `notifylk: verifyWebhook needs the raw request body, as a string or bytes, but got ${got}. ` +
      'Read the body before any JSON parsing, e.g. express.raw({ type: "application/json" }) or ' +
      'await request.text(): parsing and re-encoding JSON changes the bytes and breaks the signature.',
  );
}

function decodeSecret(secret: unknown): Uint8Array<ArrayBuffer> {
  const key =
    typeof secret === 'string' && secret.trim().startsWith(SECRET_PREFIX)
      ? decodeBase64(secret.trim().slice(SECRET_PREFIX.length))
      : null;
  if (key === null || key.length === 0) {
    throw new TypeError(
      'notifylk: the webhook `secret` must be the endpoint’s signing secret from Settings → Webhooks: "whsec_" followed by base64.',
    );
  }
  return key;
}

function webCrypto(): SubtleCrypto {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (subtle === undefined) {
    throw new Error(
      'notifylk: verifyWebhook needs the Web Crypto API (globalThis.crypto.subtle), which this runtime lacks. ' +
        'On Node 18, run node with --experimental-global-webcrypto, or set ' +
        'globalThis.crypto = require("node:crypto").webcrypto at startup. Node 20+ has it built in.',
    );
  }
  return subtle;
}

function requiredHeader(headers: WebhookHeaders, name: string): string {
  let value: string | readonly string[] | null | undefined;
  if (headers === null || typeof headers !== 'object') {
    throw new TypeError(
      'notifylk: verifyWebhook needs the request `headers`, as a Headers object or a plain object.',
    );
  }
  if (typeof headers.get === 'function') {
    value = (headers as { get(name: string): string | null }).get(name);
  } else {
    const record = headers as Record<string, string | readonly string[] | undefined>;
    const key = Object.keys(record).find((candidate) => candidate.toLowerCase() === name);
    value = key === undefined ? undefined : record[key];
  }
  const text = (
    typeof value === 'string' ? value : Array.isArray(value) ? value.join(' ') : ''
  ).trim();
  if (text === '') {
    throw new WebhookVerificationError(`The ${name} header is missing.`);
  }
  return text;
}

/** Decodes standard base64, padded or not. Returns `null` when it is not base64. */
function decodeBase64(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 === 1) {
    return null;
  }
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return difference === 0;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(a.length + b.length);
  result.set(a, 0);
  result.set(b, a.length);
  return result;
}
