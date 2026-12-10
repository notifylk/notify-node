// Imports the packed package by name with `import` and makes one request through a fake
// fetch. CI runs it on Node, Bun and Deno against the tarball from `pnpm pack`.
import { Notify, NotifyError, PaginatedList, ValidationError, VERSION } from 'notifylk';

const runtime =
  typeof Bun !== 'undefined'
    ? `Bun ${Bun.version}`
    : typeof Deno !== 'undefined'
      ? `Deno ${Deno.version.deno}`
      : `Node ${process.version}`;

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Smoke check failed on ${runtime}: ${message}`);
  }
}

let seen;
const notify = new Notify({
  token: 'smoke-token',
  fetch: async (url, init) => {
    seen = { url, headers: new Headers(init.headers) };
    return new Response(
      JSON.stringify({
        data: [{ id: 'ct_1' }],
        meta: { per_page: 50, next_cursor: null, prev_cursor: null, has_more: false },
        links: { next: null },
      }),
      { status: 200, headers: { 'content-type': 'application/json', 'x-request-id': 'smoke' } },
    );
  },
});

assert(notify.baseUrl === 'https://api.notify.lk/v2', 'default base URL');
assert(new ValidationError('x') instanceof NotifyError, 'error hierarchy');

// PaginatedList is built by resources; the smoke check drives it directly to exercise the
// transport (fetch, Headers, URL, AbortController) in this runtime.
const page = await new PaginatedList(notify.transport, {
  method: 'GET',
  path: '/contacts',
}).firstPage();
assert(page.data[0]?.id === 'ct_1' && page.requestId === 'smoke', 'first page');
assert(seen.url === 'https://api.notify.lk/v2/contacts', 'request URL');
assert(seen.headers.get('authorization') === 'Bearer smoke-token', 'Authorization header');
assert(seen.headers.get('user-agent') === `notifylk-node/${VERSION}`, 'User-Agent header');

console.log(`ESM import OK on ${runtime}: notifylk ${VERSION}`);
