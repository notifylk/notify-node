// Public types of the resources. The classes are exported as interfaces: the bundled
// declarations would otherwise expose them as classes, which a caller could try to construct
// or import as a value, while the package exports no such value.
import type { PaginatedList as PaginatedListClass } from '../core/pagination';
import type { AccountResource as AccountResourceClass } from './account';
import type { Campaigns as CampaignsClass } from './campaigns';
import type { Contacts as ContactsClass } from './contacts';
import type { Groups as GroupsClass } from './groups';
import type { Messages as MessagesClass } from './messages';

export type * from './types';

/** `notify.messages`: send messages and track per-recipient delivery. */
export interface Messages extends MessagesClass {}
/** `notify.campaigns`: campaigns, and cancelling a scheduled one. */
export interface Campaigns extends CampaignsClass {}
/** `notify.contacts`: the address book. */
export interface Contacts extends ContactsClass {}
/** `notify.groups`: contact groups. */
export interface Groups extends GroupsClass {}
/** `notify.account`: the account and its credit balance. */
export interface AccountResource extends AccountResourceClass {}

/**
 * The result of a `list()` call. Nothing is fetched until you use it:
 *
 * - `for await (const item of list)` yields every item, following `links.next` page by page;
 * - `await list.firstPage()` fetches only the first page;
 * - `for await (const page of list.pages())` yields page by page.
 */
export interface PaginatedList<T> extends PaginatedListClass<T> {}
