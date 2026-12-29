import type { RequestOptions, Transport } from '../core/transport';
import { single } from './shared';
import type { Account as AccountData, Result } from './types';

/** The account and its credit balance: `notify.account`. */
export class AccountResource {
  /** @internal */
  constructor(private readonly transport: Transport) {}

  /**
   * Get the account and its balance.
   *
   * `GET /account` (`getAccount`).
   */
  async get(options?: RequestOptions): Promise<Result<AccountData>> {
    return single<AccountData>(this.transport, { method: 'GET', path: '/account' }, options);
  }
}
