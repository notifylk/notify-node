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

/**
 * @internal A `Date` as an ISO 8601 string in UTC. An invalid date is refused: sent as is it
 * would become `null`, and a send with `scheduled_at: null` goes out at once.
 */
function isoDate(date: Date, name: string): string {
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`notifylk: \`${name}\` is an invalid Date.`);
  }
  return date.toISOString();
}

/** @internal Query parameters from list filters. A `Date` is sent as an ISO 8601 string in UTC. */
export function query(params: object | undefined): Record<string, QueryValue> {
  const result: Record<string, QueryValue> = {};
  for (const [key, value] of Object.entries(params ?? {})) {
    result[key] = value instanceof Date ? isoDate(value, key) : (value as QueryValue);
  }
  return result;
}

/**
 * @internal A JSON request body with every `Date` (e.g. `scheduled_at`, also inside bulk items)
 * replaced by an ISO 8601 string in UTC. Throws a `TypeError` on an invalid `Date`.
 */
export function body(value: unknown, path = 'body'): unknown {
  if (value instanceof Date) {
    return isoDate(value, path);
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => body(item, `${path}[${index}]`));
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        body(item, path === 'body' ? key : `${path}.${key}`),
      ]),
    );
  }
  return value;
}

/** @internal Sends a request whose response is `{ data: T }`, and returns `T` with `requestId`. */
export async function single<T>(
  transport: Transport,
  request: ApiRequest,
  options: RequestOptions | undefined,
): Promise<Result<T>> {
  const response = await transport.request<{ data: T } | undefined>(
    request.body === undefined ? request : { ...request, body: body(request.body) },
    options,
  );
  return { ...(response.data?.data as T), requestId: response.requestId };
}
