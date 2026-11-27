import type { Logger } from 'pino';

export interface HttpOptions {
  minIntervalMs: number;
  jitterMs: number;
  maxRetries: number;
  timeoutMs: number;
}

export interface HttpDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public url: string,
  ) {
    super(`HTTP ${status} em ${url}`);
  }
}

/**
 * Cliente JSON com rate limit por host (intervalo mínimo + jitter),
 * retry com backoff exponencial e respeito a Retry-After.
 */
export class HttpClient {
  private lastRequestAt = new Map<string, number>();
  private fetchFn: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private random: () => number;
  private now: () => number;

  constructor(
    private opts: HttpOptions,
    private logger: Logger,
    deps: HttpDeps = {},
  ) {
    this.fetchFn = deps.fetch ?? fetch;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = deps.random ?? Math.random;
    this.now = deps.now ?? Date.now;
  }

  private async throttle(host: string): Promise<void> {
    const last = this.lastRequestAt.get(host);
    if (last !== undefined) {
      const wait = last + this.opts.minIntervalMs + this.random() * this.opts.jitterMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastRequestAt.set(host, this.now());
  }

  async getJson<T = unknown>(url: string): Promise<T> {
    const host = new URL(url).host;
    let attempt = 0;
    for (;;) {
      await this.throttle(host);
      try {
        const res = await this.fetchFn(url, {
          headers: { accept: 'application/json', 'user-agent': 'JobPilot/0.1 (personal job search)' },
          signal: AbortSignal.timeout(this.opts.timeoutMs),
        });
        if (res.ok) return (await res.json()) as T;
        const retryable = res.status === 429 || res.status >= 500;
        if (!retryable || attempt >= this.opts.maxRetries) throw new HttpError(res.status, url);
        const retryAfter = Number(res.headers.get('retry-after'));
        const backoff = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : 1000 * 2 ** attempt;
        this.logger.warn({ url, status: res.status, attempt, backoff }, 'http retry');
        await this.sleep(backoff);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        if (attempt >= this.opts.maxRetries) throw err;
        const backoff = 1000 * 2 ** attempt;
        this.logger.warn({ url, attempt, backoff, err: String(err) }, 'http network retry');
        await this.sleep(backoff);
      }
      attempt++;
    }
  }
}
