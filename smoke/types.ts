// Type-checks the packed package's declarations as a consumer would see them. Run by
// `scripts/smoke.sh node` with the repository's TypeScript.
import {
  type Contact,
  type Message,
  type Messages,
  Notify,
  NotifyError,
  type PaginatedList,
  type Result,
  type SendResult,
} from '@notifylk/sdk';

const notify = new Notify({ token: 'smoke-token' });

export const messages: Messages = notify.messages;
export const contacts: PaginatedList<Contact> = notify.contacts.list({ per_page: 10 });
export const sent: Promise<SendResult> = notify.messages.send({
  from: 'MyBrand',
  to: '+94771234567',
  body: 'Hello!',
  scheduled_at: new Date(),
});
export const message: Promise<Result<Message>> = notify.messages.get('msg_1');
export const key: string | undefined = new NotifyError('x').idempotencyKey;

// The resource classes and PaginatedList are types only: the package exports no such values.
import * as notifylk from '@notifylk/sdk';

// @ts-expect-error Messages is not a value export.
notifylk.Messages;
// @ts-expect-error Contacts is not a value export.
notifylk.Contacts;
// @ts-expect-error Groups is not a value export.
notifylk.Groups;
// @ts-expect-error Campaigns is not a value export.
notifylk.Campaigns;
// @ts-expect-error AccountResource is not a value export.
notifylk.AccountResource;
// @ts-expect-error PaginatedList is not a value export.
notifylk.PaginatedList;
