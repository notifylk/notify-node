import type { components } from '../generated/openapi';
import { NotifyError } from './errors';
import { type ApiRequest, isUnderBaseUrl, type RequestOptions, type Transport } from './transport';

/** One page of a list. */
export interface Page<T> {
  /** The items on this page. */
  data: T[];
  /** Whether another page follows (`meta.has_more`). */
  hasMore: boolean;
  /** The cursor of the next page (`meta.next_cursor`), or `null` on the last page. Pass it as `cursor` to continue later. */
  nextCursor: string | null;
  /** The `X-Request-Id` of the response. */
  requestId: string | null;
}

interface PageResult<T> {
  page: Page<T>;
  next: ApiRequest | null;
  /** Identifies the next page, to detect a cursor that repeats. */
  nextKey: string;
}

/** The body of a list response, as the spec defines it. */
interface ListBody<T> {
  data?: T[];
  meta?: Partial<components['schemas']['CursorMeta']>;
  links?: Partial<components['schemas']['CursorLinks']>;
}

/**
 * The result of a `list()` call. Nothing is fetched until you use it:
 *
 * - `for await (const item of list)` yields every item, following `links.next` page by page;
 * - `await list.firstPage()` fetches only the first page;
 * - `for await (const page of list.pages())` yields page by page.
 *
 * Each use starts again from the first page. The call's options (`signal`, `timeout`,
 * `maxRetries`) apply to every page request.
 */
export class PaginatedList<T> implements AsyncIterable<T> {
  /** @internal */
  constructor(
    private readonly transport: Transport,
    private readonly request: ApiRequest,
    private readonly options: RequestOptions = {},
  ) {}

  /** Fetches the first page only. */
  async firstPage(): Promise<Page<T>> {
    return (await this.fetchPage(this.request)).page;
  }

  /** Yields every page, from the first until `hasMore` is false. */
  async *pages(): AsyncGenerator<Page<T>, void, undefined> {
    let request: ApiRequest | null = this.request;
    const seen = new Set<string>();
    while (request !== null) {
      const result: PageResult<T> = await this.fetchPage(request);
      yield result.page;
      if (result.next !== null) {
        // A cursor or `links.next` that comes back again would loop forever.
        if (seen.has(result.nextKey)) {
          throw new NotifyError(
            `The API returned a next page it had already returned (${result.nextKey}); stopping the list to avoid an endless loop.`,
            { requestId: result.page.requestId },
          );
        }
        seen.add(result.nextKey);
      }
      request = result.next;
    }
  }

  /** Yields every item of every page. */
  async *[Symbol.asyncIterator](): AsyncGenerator<T, void, undefined> {
    for await (const page of this.pages()) {
      yield* page.data;
    }
  }

  private async fetchPage(request: ApiRequest): Promise<PageResult<T>> {
    const response = await this.transport.request<ListBody<T> | undefined>(request, this.options);
    const body = response.data ?? {};
    const page: Page<T> = {
      data: Array.isArray(body.data) ? body.data : [],
      hasMore: body.meta?.has_more === true,
      nextCursor: body.meta?.next_cursor ?? null,
      requestId: response.requestId,
    };
    const nextUrl = body.links?.next ?? null;
    return {
      page,
      next: page.hasMore ? this.nextRequest(nextUrl, page.nextCursor) : null,
      nextKey: `links.next=${nextUrl ?? 'null'}, next_cursor=${page.nextCursor ?? 'null'}`,
    };
  }

  /**
   * The request for the next page: `links.next` when it lies under the configured base URL
   * (origin and base path), otherwise the first request again with `cursor` set to
   * `meta.next_cursor`. The token is never sent anywhere else.
   */
  private nextRequest(nextUrl: string | null, nextCursor: string | null): ApiRequest | null {
    if (nextUrl !== null && isUnderBaseUrl(nextUrl, this.transport.baseUrl)) {
      return { method: 'GET', path: nextUrl };
    }
    if (nextCursor !== null) {
      return { ...this.request, query: { ...this.request.query, cursor: nextCursor } };
    }
    return null;
  }
}
