import { PaginatedList as List } from '../core/pagination';
import type { RequestOptions, Transport } from '../core/transport';
import type { PaginatedList } from './index';
import { query, segment, single } from './shared';
import type {
  ListMessagesParams,
  Message,
  Result,
  SendBulkParams,
  SendBulkResult,
  SendMessageParams,
  SendResult,
} from './types';

/** Send messages and track per-recipient delivery: `notify.messages`. */
export class Messages {
  /** @internal */
  constructor(private readonly transport: Transport) {}

  /**
   * Send a message to one or more recipients.
   *
   * The SDK sends an `Idempotency-Key` (a new UUID per call unless you pass `idempotencyKey`)
   * and reuses it on every retry, so a retried send is never sent or billed twice. If the send
   * fails after its retries, the error's `idempotencyKey` holds the key it used: resend with it
   * after a `ConnectionError` or a `503`, but not after a `500`, which the API replays to the
   * key for 24 hours (see `NotifyError.idempotencyKey`). If you may abort the call (`signal`),
   * pass your own `idempotencyKey`: an abort rejects with the signal's reason, which does not
   * carry the key. With `scheduled_at` (a string or a valid
   * `Date`), the campaign is `scheduled` and `messages` is empty until it fires. Leave `unicode`
   * out to have the encoding detected from `body`. `save_to_group_id` adds every recipient to that
   * group; it does not send to the group's other members.
   *
   * `POST /messages` (`sendMessage`).
   */
  async send(params: SendMessageParams, options?: RequestOptions): Promise<SendResult> {
    return single<Omit<SendResult, 'requestId'>>(
      this.transport,
      { method: 'POST', path: '/messages', body: params, send: true },
      options,
    );
  }

  /**
   * Send multiple messages with different bodies in one request.
   *
   * Each item becomes one campaign, and items succeed or fail independently: check `status`
   * on every entry of `results`. The `Idempotency-Key`, and passing your own when you may
   * abort the call, work as on `send()`.
   *
   * `POST /messages/bulk` (`sendBulkMessages`).
   */
  async sendBulk(params: SendBulkParams, options?: RequestOptions): Promise<SendBulkResult> {
    return single<Omit<SendBulkResult, 'requestId'>>(
      this.transport,
      { method: 'POST', path: '/messages/bulk', body: params, send: true },
      options,
    );
  }

  /**
   * List messages, newest first.
   *
   * Iterate with `for await`, or call `.firstPage()` for one page.
   *
   * `GET /messages` (`listMessages`).
   */
  list(params?: ListMessagesParams, options?: RequestOptions): PaginatedList<Message> {
    return new List<Message>(
      this.transport,
      { method: 'GET', path: '/messages', query: query(params) },
      options,
    );
  }

  /**
   * Get one message.
   *
   * `GET /messages/{id}` (`getMessage`).
   */
  async get(id: string, options?: RequestOptions): Promise<Result<Message>> {
    return single<Message>(
      this.transport,
      { method: 'GET', path: `/messages/${segment(id)}` },
      options,
    );
  }
}
