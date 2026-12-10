import { describe, expect, it } from 'vitest';
import { NotifyError } from '../src';
import { PaginatedList } from '../src/core/pagination';
import type { ApiRequest } from '../src/core/transport';
import { apiError, client, json, mockFetch } from './helpers';

interface Contact {
  id: string;
}

const BASE = 'https://api.notify.lk/v2';

function page(ids: string[], next: { cursor: string; url?: string } | null) {
  return json(
    200,
    {
      data: ids.map((id) => ({ id })),
      meta: {
        per_page: 2,
        next_cursor: next?.cursor ?? null,
        prev_cursor: null,
        has_more: next !== null,
      },
      links: {
        next: next ? (next.url ?? `${BASE}/contacts?per_page=2&cursor=${next.cursor}`) : null,
      },
    },
    { 'x-request-id': `req-${ids.join('-')}` },
  );
}

const request: ApiRequest = { method: 'GET', path: '/contacts', query: { per_page: 2 } };

function list(fetch: Parameters<typeof client>[0], options = {}) {
  const { notify, sleep } = client(fetch);
  return { list: new PaginatedList<Contact>(notify.transport, request, options), sleep };
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) {
    items.push(item);
  }
  return items;
}

describe('PaginatedList', () => {
  it('fetches nothing until used', () => {
    const { fetch, calls } = mockFetch();
    list(fetch);

    expect(calls).toHaveLength(0);
  });

  it('returns the first page with hasMore, nextCursor and requestId', async () => {
    const { fetch, calls } = mockFetch(page(['ct_1', 'ct_2'], { cursor: 'c2' }));

    const first = await list(fetch).list.firstPage();

    expect(first).toEqual({
      data: [{ id: 'ct_1' }, { id: 'ct_2' }],
      hasMore: true,
      nextCursor: 'c2',
      requestId: 'req-ct_1-ct_2',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE}/contacts?per_page=2`);
  });

  it('reports the last page', async () => {
    const { fetch } = mockFetch(page(['ct_1'], null));

    const first = await list(fetch).list.firstPage();

    expect(first.hasMore).toBe(false);
    expect(first.nextCursor).toBeNull();
  });

  it('iterates every item with for await, following links.next', async () => {
    const { fetch, calls } = mockFetch(
      page(['ct_1', 'ct_2'], { cursor: 'c2' }),
      page(['ct_3', 'ct_4'], { cursor: 'c3' }),
      page(['ct_5'], null),
    );

    const items = await collect(list(fetch).list);

    expect(items.map((item) => item.id)).toEqual(['ct_1', 'ct_2', 'ct_3', 'ct_4', 'ct_5']);
    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/contacts?per_page=2`,
      `${BASE}/contacts?per_page=2&cursor=c2`,
      `${BASE}/contacts?per_page=2&cursor=c3`,
    ]);
    expect(calls.every((call) => call.headers.get('authorization') === 'Bearer test-token')).toBe(
      true,
    );
  });

  it('yields pages with pages()', async () => {
    const { fetch } = mockFetch(page(['ct_1', 'ct_2'], { cursor: 'c2' }), page(['ct_3'], null));

    const pages = await collect(list(fetch).list.pages());

    expect(pages.map((p) => [p.data.length, p.hasMore, p.nextCursor, p.requestId])).toEqual([
      [2, true, 'c2', 'req-ct_1-ct_2'],
      [1, false, null, 'req-ct_3'],
    ]);
  });

  it('stops early when the loop breaks', async () => {
    const { fetch, calls } = mockFetch(
      page(['ct_1', 'ct_2'], { cursor: 'c2' }),
      page(['ct_3'], null),
    );

    for await (const item of list(fetch).list) {
      expect(item.id).toBe('ct_1');
      break;
    }

    expect(calls).toHaveLength(1);
  });

  it('uses the cursor instead of a links.next on another origin', async () => {
    const { fetch, calls } = mockFetch(
      page(['ct_1'], { cursor: 'c2', url: 'https://elsewhere.example/v2/contacts?cursor=c2' }),
      page(['ct_2'], null),
    );

    const items = await collect(list(fetch).list);

    expect(items).toHaveLength(2);
    expect(calls[1]?.url).toBe(`${BASE}/contacts?per_page=2&cursor=c2`);
  });

  it('retries a page by the usual rules', async () => {
    const { fetch, calls } = mockFetch(
      page(['ct_1'], { cursor: 'c2' }),
      apiError(502, 'server_error'),
      page(['ct_2'], null),
    );

    const items = await collect(list(fetch).list);

    expect(items).toHaveLength(2);
    expect(calls).toHaveLength(3);
  });

  it('applies the call options to every page', async () => {
    const { fetch } = mockFetch(
      page(['ct_1'], { cursor: 'c2' }),
      apiError(503, 'service_unavailable'),
    );

    await expect(collect(list(fetch, { maxRetries: 0 }).list)).rejects.toMatchObject({
      status: 503,
    });
  });

  it('starts again from the first page on each use', async () => {
    const { fetch, calls } = mockFetch(
      page(['ct_1'], { cursor: 'c2' }),
      page(['ct_1'], { cursor: 'c2' }),
    );
    const { list: contacts } = list(fetch);

    await contacts.firstPage();
    await contacts.firstPage();

    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/contacts?per_page=2`,
      `${BASE}/contacts?per_page=2`,
    ]);
  });

  it('follows links.next only under the base path of a gateway base URL', async () => {
    const gateway = 'https://gw.example.com/notify/v2';
    const { fetch, calls } = mockFetch(
      page(['ct_1'], { cursor: 'c2', url: `${gateway}/contacts?per_page=2&cursor=c2` }),
      page(['ct_2'], { cursor: 'c3', url: 'https://gw.example.com/other/v2/contacts?cursor=c3' }),
      page(['ct_3'], null),
    );
    const { notify } = client(fetch, { baseUrl: gateway });

    const items = await collect(new PaginatedList<Contact>(notify.transport, request));

    expect(items).toHaveLength(3);
    expect(calls.map((call) => call.url)).toEqual([
      `${gateway}/contacts?per_page=2`,
      `${gateway}/contacts?per_page=2&cursor=c2`,
      // Same origin, but outside the base path: the cursor is used instead.
      `${gateway}/contacts?per_page=2&cursor=c3`,
    ]);
  });

  it('does not treat a sibling path that shares the prefix as under the base path', async () => {
    const gateway = 'https://gw.example.com/notify/v2';
    const { fetch, calls } = mockFetch(
      page(['ct_1'], {
        cursor: 'c2',
        url: 'https://gw.example.com/notify/v2-evil/contacts?cursor=c2',
      }),
      page(['ct_2'], null),
    );
    const { notify } = client(fetch, { baseUrl: gateway });

    await collect(new PaginatedList<Contact>(notify.transport, request));

    expect(calls[1]?.url).toBe(`${gateway}/contacts?per_page=2&cursor=c2`);
  });

  it('stops with a NotifyError when the API repeats a cursor', async () => {
    const { fetch, calls } = mockFetch(
      page(['ct_1'], { cursor: 'c2' }),
      page(['ct_2'], { cursor: 'c2' }),
      page(['ct_2'], { cursor: 'c2' }),
    );

    const items: Contact[] = [];
    const error = await (async () => {
      for await (const item of list(fetch).list) {
        items.push(item);
      }
    })().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotifyError);
    expect((error as NotifyError).message).toContain('already returned');
    expect(items.map((item) => item.id)).toEqual(['ct_1', 'ct_2']);
    expect(calls).toHaveLength(2);
  });
});
