import type { ApiRequest, QueryValue, RequestOptions, Transport } from '../core/transport';
import type { Result } from './types';

/**
 * @internal A path segment from an id: URL-encoded, so an id can never change the path. An
 * empty id would address the list instead of a resource, so it is refused.
 */
export function segment(id: string, name = 'id'): string {
  if (typeof id !== 'string' || id === '') {
    throw new TypeError(`notifylk: \`${name}\` must be a non-empty string.`);
  }
  return encodeURIComponent(id);
}

/** @internal Query parameters from list filters. A `Date` is sent as an ISO 8601 string in UTC. */
export function query(params: object | undefined): Record<string, QueryValue> {
  const result: Record<string, QueryValue> = {};
  for (const [key, value] of Object.entries(params ?? {})) {
    result[key] = value instanceof Date ? value.toISOString() : (value as QueryValue);
  }
  return result;
}

/** @internal Sends a request whose response is `{ data: T }`, and returns `T` with `requestId`. */
export async function single<T>(
  transport: Transport,
  request: ApiRequest,
  options: RequestOptions | undefined,
): Promise<Result<T>> {
  const response = await transport.request<{ data: T } | undefined>(request, options);
  return { ...(response.data?.data as T), requestId: response.requestId };
}
