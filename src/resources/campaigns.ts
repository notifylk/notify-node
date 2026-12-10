import { PaginatedList as List } from '../core/pagination';
import type { RequestOptions, Transport } from '../core/transport';
import type { PaginatedList } from './index';
import { query, segment, single } from './shared';
import type { Campaign, ListCampaignsParams, Result } from './types';

/** Campaigns, and cancelling a scheduled one: `notify.campaigns`. */
export class Campaigns {
  /** @internal */
  constructor(private readonly transport: Transport) {}

  /**
   * List campaigns, newest first.
   *
   * This endpoint has its own, smaller rate limit. To follow one campaign, poll `get()`.
   *
   * `GET /campaigns` (`listCampaigns`).
   */
  list(params?: ListCampaignsParams, options?: RequestOptions): PaginatedList<Campaign> {
    return new List<Campaign>(
      this.transport,
      { method: 'GET', path: '/campaigns', query: query(params) },
      options,
    );
  }

  /**
   * Get one campaign with aggregate counts.
   *
   * `GET /campaigns/{id}` (`getCampaign`).
   */
  async get(id: string, options?: RequestOptions): Promise<Result<Campaign>> {
    return single<Campaign>(
      this.transport,
      { method: 'GET', path: `/campaigns/${segment(id)}` },
      options,
    );
  }

  /**
   * Cancel a scheduled campaign.
   *
   * Only a campaign with status `scheduled` can be cancelled; any other gets `409
   * campaign_not_cancellable`. Returns the campaign, now `cancelled`.
   *
   * `POST /campaigns/{id}/cancel` (`cancelCampaign`).
   */
  async cancel(id: string, options?: RequestOptions): Promise<Result<Campaign>> {
    return single<Campaign>(
      this.transport,
      { method: 'POST', path: `/campaigns/${segment(id)}/cancel` },
      options,
    );
  }
}
