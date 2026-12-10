import { PaginatedList as List } from '../core/pagination';
import type { RequestOptions, Transport } from '../core/transport';
import type { PaginatedList } from './index';
import { query, segment, single } from './shared';
import type { DeleteResult, Group, GroupParams, ListGroupsParams, Result } from './types';

/** Contact groups: `notify.groups`. Add a contact to a group with `group_id` on a contact. */
export class Groups {
  /** @internal */
  constructor(private readonly transport: Transport) {}

  /**
   * List groups, newest first.
   *
   * Iterate with `for await`, or call `.firstPage()` for one page.
   *
   * `GET /groups` (`listGroups`).
   */
  list(params?: ListGroupsParams, options?: RequestOptions): PaginatedList<Group> {
    return new List<Group>(
      this.transport,
      { method: 'GET', path: '/groups', query: query(params) },
      options,
    );
  }

  /**
   * Create a group.
   *
   * `POST /groups` (`createGroup`).
   */
  async create(params: GroupParams, options?: RequestOptions): Promise<Result<Group>> {
    return single<Group>(
      this.transport,
      { method: 'POST', path: '/groups', body: params },
      options,
    );
  }

  /**
   * Get one group.
   *
   * `GET /groups/{id}` (`getGroup`).
   */
  async get(id: string, options?: RequestOptions): Promise<Result<Group>> {
    return single<Group>(
      this.transport,
      { method: 'GET', path: `/groups/${segment(id)}` },
      options,
    );
  }

  /**
   * Rename a group.
   *
   * `PUT /groups/{id}` (`updateGroup`).
   */
  async update(id: string, params: GroupParams, options?: RequestOptions): Promise<Result<Group>> {
    return single<Group>(
      this.transport,
      { method: 'PUT', path: `/groups/${segment(id)}`, body: params },
      options,
    );
  }

  /**
   * Rename a group (same as PUT).
   *
   * `PATCH /groups/{id}` (`patchGroup`).
   */
  async patch(id: string, params: GroupParams, options?: RequestOptions): Promise<Result<Group>> {
    return single<Group>(
      this.transport,
      { method: 'PATCH', path: `/groups/${segment(id)}`, body: params },
      options,
    );
  }

  /**
   * Delete a group (contacts are kept).
   *
   * `DELETE /groups/{id}` (`deleteGroup`).
   */
  async delete(id: string, options?: RequestOptions): Promise<DeleteResult> {
    const response = await this.transport.request(
      { method: 'DELETE', path: `/groups/${segment(id)}` },
      options,
    );
    return { requestId: response.requestId };
  }
}
