import { PaginatedList as List } from '../core/pagination';
import type { RequestOptions, Transport } from '../core/transport';
import type { PaginatedList } from './index';
import { body, query, segment, single } from './shared';
import type {
  Contact,
  CreateContactParams,
  CreateContactResult,
  DeleteResult,
  ListContactsParams,
  Result,
  UpdateContactParams,
} from './types';

/** The address book: `notify.contacts`. */
export class Contacts {
  /** @internal */
  constructor(private readonly transport: Transport) {}

  /**
   * List contacts, newest first.
   *
   * Iterate with `for await`, or call `.firstPage()` for one page.
   *
   * `GET /contacts` (`listContacts`).
   */
  list(params?: ListContactsParams, options?: RequestOptions): PaginatedList<Contact> {
    return new List<Contact>(
      this.transport,
      { method: 'GET', path: '/contacts', query: query(params) },
      options,
    );
  }

  /**
   * Create (or upsert) a contact.
   *
   * Contacts are unique per phone number: a known number updates that contact (restoring it
   * if it was deleted), changing only the fields you send. Pass `group_id` to add the contact
   * to a group. `created` tells the two apart: `true` for a new contact (`201`), `false` for
   * an updated one (`200`).
   *
   * `POST /contacts` (`createContact`).
   */
  async create(
    params: CreateContactParams,
    options?: RequestOptions,
  ): Promise<CreateContactResult> {
    const response = await this.transport.request<{ data: Contact } | undefined>(
      { method: 'POST', path: '/contacts', body: body(params) },
      options,
    );
    return {
      ...(response.data?.data as Contact),
      requestId: response.requestId,
      created: response.status === 201,
    };
  }

  /**
   * Get one contact.
   *
   * `GET /contacts/{id}` (`getContact`).
   */
  async get(id: string, options?: RequestOptions): Promise<Result<Contact>> {
    return single<Contact>(
      this.transport,
      { method: 'GET', path: `/contacts/${segment(id)}` },
      options,
    );
  }

  /**
   * Replace a contact.
   *
   * A full replace: `first_name`, `last_name`, `email` and `address` you leave out are cleared.
   * `phone_number` is kept when left out, and `group_id` only adds a group. Use `patch()` to
   * change only some fields.
   *
   * `PUT /contacts/{id}` (`updateContact`).
   */
  async update(
    id: string,
    params: UpdateContactParams,
    options?: RequestOptions,
  ): Promise<Result<Contact>> {
    return single<Contact>(
      this.transport,
      { method: 'PUT', path: `/contacts/${segment(id)}`, body: params },
      options,
    );
  }

  /**
   * Partially update a contact.
   *
   * Only the fields you send change; send a field as `null` to clear it. `group_id` adds the
   * contact to that group and keeps its other groups.
   *
   * `PATCH /contacts/{id}` (`patchContact`).
   */
  async patch(
    id: string,
    params: UpdateContactParams,
    options?: RequestOptions,
  ): Promise<Result<Contact>> {
    return single<Contact>(
      this.transport,
      { method: 'PATCH', path: `/contacts/${segment(id)}`, body: params },
      options,
    );
  }

  /**
   * Delete a contact.
   *
   * `DELETE /contacts/{id}` (`deleteContact`).
   */
  async delete(id: string, options?: RequestOptions): Promise<DeleteResult> {
    const response = await this.transport.request(
      { method: 'DELETE', path: `/contacts/${segment(id)}` },
      options,
    );
    return { requestId: response.requestId };
  }
}
