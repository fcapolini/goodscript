/**
 * Http as a native program has it, over the runtime's HTTP classes. What goes
 * wrong is reported as it is under Node, where `fetch` does the work.
 *
 * There is no fetchJson: it gives a T of whatever the text holds, which a native
 * program cannot do. Parse the body with @goodscript/json.
 */

import type { HttpResponse, HttpOptions, HttpTryResult } from '../src/types-gs.js';

function methodOf(options?: HttpOptions): string {
  const method = options?.method;
  if (method === undefined || method === '') {
    return 'GET';
  }
  return method;
}

function headersOf(options?: HttpOptions): Map<string, string> {
  const given = options?.headers;
  if (given === undefined) {
    return new Map<string, string>();
  }
  return given;
}

function bodyOf(options?: HttpOptions): string {
  return options?.body ?? '';
}

function timeoutOf(options?: HttpOptions): number {
  return options?.timeout ?? 0;
}

/** Throw what Node throws for a request that got no response */
function failure(why: string, url: string, timeout: number): never {
  if (why === 'timeout') {
    throw new Error(`Request timeout after ${timeout}ms: ${url}`);
  }
  if (why === 'url') {
    throw new TypeError(`Failed to parse URL from ${url}`);
  }
  if (why === 'body') {
    throw new TypeError('Request with GET/HEAD method cannot have body.');
  }
  if (why === 'https') {
    throw new TypeError('fetch failed: this binary was built without OpenSSL, so it has no HTTPS');
  }
  throw new TypeError('fetch failed');
}

export class Http {
  static async fetch(url: string, options?: HttpOptions): Promise<HttpResponse> {
    const timeout = timeoutOf(options);
    const raw = await HTTPAsync.request(methodOf(options), url, headersOf(options), bodyOf(options), timeout);
    const status: number = raw.status;
    const statusText: string = raw.statusText;
    const headers: Map<string, string> = raw.headers;
    const body: string = raw.body;
    if (status === 0) {
      failure(statusText, url, timeout);
    }
    return { status, statusText, headers, body, ok: status >= 200 && status < 300 };
  }

  static async tryFetch(url: string, options?: HttpOptions): Promise<HttpTryResult> {
    try {
      const response = await Http.fetch(url, options);
      return { success: true, response };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  }

  /** Under Node this is not written yet, and throws */
  static syncFetch(url: string, options?: HttpOptions): HttpResponse {
    const timeout = timeoutOf(options);
    const raw = HTTP.request(methodOf(options), url, headersOf(options), bodyOf(options), timeout);
    const status: number = raw.status;
    const statusText: string = raw.statusText;
    const headers: Map<string, string> = raw.headers;
    const body: string = raw.body;
    if (status === 0) {
      failure(statusText, url, timeout);
    }
    return { status, statusText, headers, body, ok: status >= 200 && status < 300 };
  }

  static trySyncFetch(url: string, options?: HttpOptions): HttpTryResult {
    try {
      const response = Http.syncFetch(url, options);
      return { success: true, response };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  }
}
