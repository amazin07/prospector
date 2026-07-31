/**
 * Polite HTTP layer for the scraping tools.
 *
 * Every free source we use (Nominatim, Overpass, DuckDuckGo) asks callers to
 * identify themselves and to rate-limit. Both are enforced here rather than at
 * each call site so a new tool can't accidentally skip them.
 */

const UA =
  process.env.PROSPECTOR_USER_AGENT ??
  "Prospector/0.1 (self-hosted lead research; +https://github.com/amazin07/prospector)";

/** Minimum gap between requests to the same host, in ms. */
const HOST_INTERVAL: Record<string, number> = {
  "nominatim.openstreetmap.org": 1100, // their usage policy: max 1 req/sec
  "overpass-api.de": 1500,
  "overpass.kumi.systems": 1000,
  "html.duckduckgo.com": 800,
  "lite.duckduckgo.com": 800,
  "www.mojeek.com": 800,
};
const DEFAULT_INTERVAL = 250;

const lastHit = new Map<string, number>();

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "unknown";
  }
}

async function throttle(url: string): Promise<void> {
  const host = hostOf(url);
  const gap = HOST_INTERVAL[host] ?? DEFAULT_INTERVAL;
  const previous = lastHit.get(host) ?? 0;
  const wait = previous + gap - Date.now();
  // Reserve our slot before awaiting so concurrent callers queue instead of colliding.
  lastHit.set(host, Math.max(Date.now(), previous + gap));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export type FetchOptions = {
  method?: "GET" | "POST";
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Cap on the response body we keep, to avoid pulling multi-MB pages into memory. */
  maxBytes?: number;
};

export async function politeFetch(url: string, opts: FetchOptions = {}): Promise<string> {
  const { method = "GET", body, headers = {}, timeoutMs = 15_000, maxBytes = 2_000_000 } = opts;

  await throttle(url);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method,
      body,
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        ...headers,
      },
    });

    if (!res.ok) {
      throw new HttpError(`${res.status} ${res.statusText} for ${url}`, res.status);
    }

    // Don't try to parse binaries as text.
    const contentType = res.headers.get("content-type") ?? "";
    if (/^(image|video|audio|font)\//.test(contentType) || /application\/pdf/.test(contentType)) {
      throw new HttpError(`Unsupported content-type "${contentType}" for ${url}`);
    }

    const buf = await res.arrayBuffer();
    const slice = buf.byteLength > maxBytes ? buf.slice(0, maxBytes) : buf;
    return new TextDecoder("utf-8", { fatal: false }).decode(slice);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new HttpError(`Timed out after ${timeoutMs}ms for ${url}`);
    }
    throw new HttpError(err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const text = await politeFetch(url, {
    ...opts,
    headers: { Accept: "application/json", ...opts.headers },
  });
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(`Response from ${url} was not valid JSON`);
  }
}

/** Runs `fn` over `items` with at most `limit` in flight. Preserves input order. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index]!, index);
    }
  });

  await Promise.all(workers);
  return results;
}
