// Imports the packed package by name with `require` and makes one request through a fake
// fetch. CI runs it on Node and Bun against the tarball from `pnpm pack`.
const {
  Notify,
  NotifyError,
  ValidationError,
  VERSION,
  verifyWebhook,
  WebhookVerificationError,
} = require('@notifylk/sdk');

const runtime = typeof Bun !== 'undefined' ? `Bun ${Bun.version}` : `Node ${process.version}`;

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Smoke check failed on ${runtime}: ${message}`);
  }
}

async function main() {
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
  assert(typeof verifyWebhook === 'function', 'verifyWebhook export');
  assert(new WebhookVerificationError('x') instanceof Error, 'WebhookVerificationError export');

  // Drives the internal transport directly, to exercise fetch, Headers, URL and AbortController.
  const response = await notify.transport.request({ method: 'GET', path: '/contacts' });
  assert(response.data.data[0]?.id === 'ct_1' && response.requestId === 'smoke', 'response');
  assert(seen.url === 'https://api.notify.lk/v2/contacts', 'request URL');
  assert(seen.headers.get('authorization') === 'Bearer smoke-token', 'Authorization header');
  assert(seen.headers.get('user-agent') === `notifylk-node/${VERSION}`, 'User-Agent header');

  console.log(`CJS require OK on ${runtime}: @notifylk/sdk ${VERSION}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
