import type { components, operations } from '../generated/openapi';

type Schemas = components['schemas'];

/** Any other string. Keeps editor autocomplete for the known values of a widened enum. */
type OtherString = string & Record<never, never>;

/**
 * The spec type with every string enum widened to accept other strings: the API may add
 * enum values within v2 (see the spec's "Compatibility" section), and an unknown value must
 * not break a build or a `switch`.
 */
type Open<T> = T extends string
  ? string extends T
    ? T
    : T | OtherString
  : T extends readonly (infer Item)[]
    ? Open<Item>[]
    : T extends object
      ? { [K in keyof T]: Open<T[K]> }
      : T;

/** The `X-Request-Id` of the response, carried by every result. Quote it to support. */
export interface WithRequestId {
  /** The `X-Request-Id` of the response. Quote it to support. */
  requestId: string | null;
}

/** A date-time the SDK sends as an ISO 8601 string. A `Date` is sent in UTC (`toISOString()`); an invalid `Date` throws a `TypeError`. */
export type DateInput = string | Date;

// Enums. The spec may add values within v2, so each also accepts any other string.

/** The channel of a message or campaign. `sms` is the only channel today. */
export type Channel = Open<Schemas['Channel']>;
/** A message's status: `queued` → `sent` → `delivered`, or `failed` / `undelivered`. */
export type MessageStatus = Open<Schemas['MessageStatus']>;
/** Where a message failed: `submission` (status `failed`) or `delivery` (status `undelivered`). */
export type MessageErrorStage = Open<Schemas['MessageError']['stage']>;
/** Why a message failed. Treat an unknown code like `provider_rejected`. */
export type MessageErrorCode = Open<Schemas['MessageError']['code']>;
/** A campaign's status. */
export type CampaignStatus = Open<Schemas['Campaign']['status']>;
/** Why a `failed` campaign was not sent. */
export type CampaignFailureReason = Open<NonNullable<Schemas['Campaign']['failure_reason']>>;
/** What an amount counts. */
export type AmountUnit = Open<Schemas['Money']['unit']>;
/** Whether an item of a bulk send was accepted. */
export type BulkItemStatus = Open<Schemas['BulkItemResult']['status']>;
/** Why an item of a bulk send failed. */
export type BulkItemErrorCode = Open<NonNullable<Schemas['BulkItemResult']['error']>['code']>;

// Resources, as the API returns them. Fields the SDK does not know yet are kept at runtime.

/** An amount of credits. `amount` is a decimal string: never parse it into a float for money. */
export interface Amount extends Open<Schemas['Money']> {}

/** Why a message was not delivered. */
export interface MessageError extends Open<Schemas['MessageError']> {}

/** One message to one recipient on one channel. */
export interface Message extends Open<Omit<Schemas['Message'], 'error'>> {
  /** Why the message was not delivered, when `status` is `failed` or `undelivered`; `null` otherwise. */
  error: MessageError | null;
}

/** The compact per-recipient message that send operations return. */
export interface MessageSummary extends Open<Schemas['MessageSummary']> {}

/** The messages created by one send request (or one item of a bulk send), with aggregate counts. */
export interface Campaign extends Open<Omit<Schemas['Campaign'], 'cost' | 'estimated_cost'>> {
  /**
   * What the campaign was charged. Absent until the campaign has been processed; `null` for a
   * processed campaign whose charge is not on record.
   */
  cost?: Amount | null;
  /** The estimated cost of a `scheduled` or `processing` campaign. Absent once processed. */
  estimated_cost?: Amount;
}

/** The account and its balance. */
export interface Account extends Open<Omit<Schemas['Account'], 'balance'>> {
  /** The credits available to send with. */
  balance: Amount;
}

/** A contact group. */
export interface Group extends Open<Schemas['Group']> {}

/** A contact in the address book. */
export interface Contact extends Open<Omit<Schemas['Contact'], 'groups'>> {
  /** The groups the contact belongs to. */
  groups: Group[];
}

/** Why an item of a bulk send failed. */
export interface BulkItemError extends Open<NonNullable<Schemas['BulkItemResult']['error']>> {}

/** The result of one item of a bulk send, at the item's `index` in the request. */
export interface BulkItemResult
  extends Open<Omit<Schemas['BulkItemResult'], 'campaign' | 'messages' | 'error'>> {
  /** The item's campaign, when `status` is `accepted`. */
  campaign?: Campaign;
  /** The item's messages, when `status` is `accepted`. Empty for a scheduled send. */
  messages?: MessageSummary[];
  /** Why the item failed, when `status` is `failed`. */
  error?: BulkItemError;
}

// Results.

/** The result of `messages.send()`: the campaign and its messages. */
export interface SendResult extends WithRequestId {
  /** The campaign the send created. */
  campaign: Campaign;
  /** One message per recipient. Empty for a scheduled send: they are created when it fires. */
  messages: MessageSummary[];
}

/** The result of `messages.sendBulk()`: one result per item, in request order. */
export interface SendBulkResult extends WithRequestId {
  /** One result per item. Check `status` on every one: items succeed or fail independently. */
  results: BulkItemResult[];
}

/** A single resource with the `requestId` of the response, e.g. `Result<Message>`. */
export type Result<T> = T & WithRequestId;

/** The result of a delete: the API answers `204` with no body. */
export interface DeleteResult extends WithRequestId {}

// Request parameters.

type OptionalKeys<T> = {
  [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? K : never;
}[keyof T];

/**
 * Request parameters from a spec type: enums widened as in `Open`, and every optional field
 * also accepts `undefined` (which is left out of the request), also under
 * `exactOptionalPropertyTypes`.
 */
type Params<T> = {
  [K in keyof T]: K extends OptionalKeys<T> ? Open<T[K]> | undefined : Open<T[K]>;
};

type ScheduleAt = { schedule_at?: DateInput | null | undefined };

/** The body of `messages.send()`. */
export interface SendMessageParams
  extends Params<Omit<Schemas['SendMessageRequest'], 'schedule_at'>>,
    ScheduleAt {}

/** One item of `messages.sendBulk()`: one body for one or more recipients. */
export interface SendBulkItem extends Params<Schemas['SendBulkRequest']['messages'][number]> {}

/** The body of `messages.sendBulk()`. */
export interface SendBulkParams extends ScheduleAt {
  /** Up to 100 items; at most 1000 recipients in total per request. */
  messages: SendBulkItem[];
}

type Query<Operation extends keyof operations> = NonNullable<
  operations[Operation]['parameters']['query']
>;

type DateFilters = {
  /** Records created at or after this point: a `YYYY-MM-DD` date (UTC), an ISO 8601 date-time with an offset, or a `Date`. */
  from_date?: DateInput | undefined;
  /** Records created at or before this point: a `YYYY-MM-DD` date (the whole day, UTC), an ISO 8601 date-time with an offset, or a `Date`. */
  to_date?: DateInput | undefined;
};

/** Filters of `messages.list()`. */
export interface ListMessagesParams
  extends Params<Omit<Query<'listMessages'>, 'from_date' | 'to_date'>>,
    DateFilters {}

/** Filters of `campaigns.list()`. */
export interface ListCampaignsParams
  extends Params<Omit<Query<'listCampaigns'>, 'from_date' | 'to_date'>>,
    DateFilters {}

/** Options of `contacts.list()`. */
export interface ListContactsParams extends Params<Query<'listContacts'>> {}

/** Options of `groups.list()`. */
export interface ListGroupsParams extends Params<Query<'listGroups'>> {}

/** The body of `contacts.create()`. `phone_number` is required. */
export interface CreateContactParams
  extends Params<Omit<Schemas['ContactRequest'], 'phone_number'>> {
  /** E.164, e.g. `+94771234567`. */
  phone_number: string;
}

/** The body of `contacts.update()` (full replace) and `contacts.patch()` (partial update). */
export interface UpdateContactParams extends Params<Schemas['ContactRequest']> {}

/** The body of `groups.create()`, `groups.update()` and `groups.patch()`. */
export interface GroupParams extends Params<Schemas['GroupRequest']> {}
