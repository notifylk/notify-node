import type { Sleep } from './core/runtime';
import { type FetchLike, Transport } from './core/transport';
import type { AccountResource, Campaigns, Contacts, Groups, Messages } from './resources';
import { AccountResource as AccountClass } from './resources/account';
import { Campaigns as CampaignsClass } from './resources/campaigns';
import { Contacts as ContactsClass } from './resources/contacts';
import { Groups as GroupsClass } from './resources/groups';
import { Messages as MessagesClass } from './resources/messages';

/** The production API. */
export const DEFAULT_BASE_URL = 'https://api.notify.lk/v2';
/** Milliseconds each attempt may take by default. */
export const DEFAULT_TIMEOUT = 30_000;
/** How many times a failed call is retried by default (so up to 3 attempts). */
export const DEFAULT_MAX_RETRIES = 2;

export interface NotifyOptions {
  /** An API v2 token, sent as `Authorization: Bearer <token>`. */
  token: string;
  /** Defaults to `https://api.notify.lk/v2`. */
  baseUrl?: string | undefined;
  /** Milliseconds each attempt may take before it is abandoned (and retried). Defaults to 30 000. */
  timeout?: number | undefined;
  /** How many times a failed call is retried, when the API's rules allow it. Defaults to 2. */
  maxRetries?: number | undefined;
  /** A `fetch` implementation to use instead of the global one. */
  fetch?: FetchLike | undefined;
  /** @internal Replaces the wait between retries, for tests. */
  sleep?: Sleep | undefined;
  /** @internal Replaces `Math.random` in the retry jitter, for tests. */
  random?: (() => number) | undefined;
}

/**
 * The Notify.lk API v2 client.
 *
 * ```ts
 * const notify = new Notify({ token: 'your-api-token' });
 * ```
 */
export class Notify {
  /** The base URL every request goes to. */
  readonly baseUrl: string;
  /** Milliseconds each attempt may take. */
  readonly timeout: number;
  /** How many times a failed call is retried. */
  readonly maxRetries: number;
  /** @internal */
  readonly transport: Transport;
  /** Send messages and track per-recipient delivery. */
  readonly messages: Messages;
  /** Campaigns, and cancelling a scheduled one. */
  readonly campaigns: Campaigns;
  /** The address book. */
  readonly contacts: Contacts;
  /** Contact groups. */
  readonly groups: Groups;
  /** The account and its credit balance. */
  readonly account: AccountResource;

  constructor(options: NotifyOptions) {
    if (typeof options?.token !== 'string' || options.token.trim() === '') {
      throw new TypeError('notifylk: `token` is required: pass new Notify({ token: "..." }).');
    }
    this.transport = new Transport({
      token: options.token,
      baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
      timeout: options.timeout ?? DEFAULT_TIMEOUT,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
      fetch: options.fetch,
      sleep: options.sleep,
      random: options.random,
    });
    this.baseUrl = this.transport.baseUrl;
    this.timeout = this.transport.timeout;
    this.maxRetries = this.transport.maxRetries;
    this.messages = new MessagesClass(this.transport);
    this.campaigns = new CampaignsClass(this.transport);
    this.contacts = new ContactsClass(this.transport);
    this.groups = new GroupsClass(this.transport);
    this.account = new AccountClass(this.transport);
  }
}
