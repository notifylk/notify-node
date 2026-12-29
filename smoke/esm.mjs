// Imports the packed package by name with `import` and makes one request through a fake
// fetch. CI runs it on Node, Bun and Deno against the tarball from `pnpm pack`.
import { Notify, NotifyError, ValidationError, VERSION, verifyWebhook } from '@notifylk/sdk';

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

// Drives the internal transport directly, to exercise fetch, Headers, URL and
// AbortController in this runtime.
const response = await notify.transport.request({ method: 'GET', path: '/contacts' });
assert(response.data.data[0]?.id === 'ct_1' && response.requestId === 'smoke', 'response');
assert(seen.url === 'https://api.notify.lk/v2/contacts', 'request URL');
assert(seen.headers.get('authorization') === 'Bearer smoke-token', 'Authorization header');
assert(seen.headers.get('user-agent') === `notifylk-node/${VERSION}`, 'User-Agent header');

// verifyWebhook with a request signed by the API's PHP signer, to exercise Web Crypto,
// TextEncoder and atob in this runtime. Node 18 needs Web Crypto installed, as the README says.
globalThis.crypto ??= (await import('node:crypto')).webcrypto;
const events = await verifyWebhook({
  body: '{"events":[{"id":"evt_01JDQ3X7KH8M2N5P6R0T4VWXYZ","type":"webhook.test","created_at":"2026-07-10T09:32:00Z","data":{}}]}',
  headers: new Headers({
    'webhook-id': 'wh_01JDQ3X7KM8M2N5P6R0T4VWXYZ',
    'webhook-timestamp': '1796465800',
    'webhook-signature': 'v1,cqr8fsCxEjmYh+LvFAJAL64Wpn6Vr/DbcBSPRCaGvgM=',
  }),
  secret: 'whsec_vAKuph3y09LKjcSZb7Nj8bDJPwR2JmceEBfiAtHWKFA=',
  tolerance: Math.abs(Date.now() / 1000 - 1796465800) + 60,
});
assert(events[0]?.type === 'webhook.test', 'verifyWebhook');

console.log(`ESM import OK on ${runtime}: @notifylk/sdk ${VERSION}`);
