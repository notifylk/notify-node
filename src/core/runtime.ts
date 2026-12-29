/**
 * Small runtime helpers. Everything here uses only web-standard globals, so the SDK
 * runs on Node 18+, Bun, Deno, edge runtimes and in browsers.
 */

/** Waits `ms` milliseconds. Rejects with the signal's reason as soon as `signal` aborts. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export const sleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/**
 * A random UUID v4, for `Idempotency-Key`s: `crypto.randomUUID()` from the global Web Crypto
 * API, else `crypto.getRandomValues()`.
 *
 * Node 18 has no global `crypto` (it needs `--experimental-global-webcrypto`), and the SDK may
 * not import `node:crypto`, so there the bytes come from `Math.random()`. An idempotency key
 * only has to be unique among the account's sends of the last 24 hours, not unguessable, and
 * 122 random bits are plenty for that.
 */
export function randomUUID(): string {
  const webCrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof webCrypto?.randomUUID === 'function') {
    return webCrypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof webCrypto?.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Whether the SDK runs in a browser (a page or a web worker), where `User-Agent` cannot be
 * set. Node 21+, Bun, Deno and edge runtimes define `navigator` but not `document` or
 * `importScripts`, so they are not browsers.
 */
export function isBrowser(): boolean {
  const scope = globalThis as { document?: unknown; importScripts?: unknown };
  return typeof scope.document !== 'undefined' || typeof scope.importScripts === 'function';
}
