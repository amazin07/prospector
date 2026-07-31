/**
 * Keyless web search.
 *
 * DuckDuckGo's two no-JS endpoints are the only free sources that reliably
 * answer a scripted client: Mojeek and the public SearXNG instances serve a
 * captcha, disable their JSON API, or rate-limit hard. We try `lite` first and
 * fall back to `html`, and we detect challenge pages explicitly so a blocked
 * request surfaces as an error the agent can react to rather than as an
 * innocent-looking zero-result response.
 */

import { htmlToText } from "@/lib/extract";
import { politeFetch } from "@/lib/http";

export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
};

type Anchor = { attrs: string; inner: string; index: number };

function parseAnchors(html: string): Anchor[] {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => ({
    attrs: m[1] ?? "",
    inner: m[2] ?? "",
    index: m.index ?? 0,
  }));
}

/** Reads one attribute regardless of quoting style or attribute order. */
function attr(attrs: string, name: string): string | undefined {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[2] ?? m[3] ?? m[4]) : undefined;
}

function hasClass(attrs: string, className: string): boolean {
  return (attr(attrs, "class") ?? "").split(/\s+/).includes(className);
}

/** DDG sometimes wraps outbound links in a redirector; unwrap to the destination. */
function resolveHref(href: string): string | undefined {
  try {
    const url = new URL(href, "https://duckduckgo.com");
    if (url.hostname.endsWith("duckduckgo.com") && url.pathname.startsWith("/l/")) {
      const target = url.searchParams.get("uddg");
      return target ? decodeURIComponent(target) : undefined;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (url.hostname.endsWith("duckduckgo.com")) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function isJunk(url: string): boolean {
  return /\.(pdf|zip|docx?|xlsx?|pptx?)(\?|$)/i.test(url);
}

function assertNotChallenged(html: string, endpoint: string): void {
  if (/verification required|please complete the challenge|unusual traffic|\bcaptcha\b/i.test(html)) {
    throw new Error(`${endpoint} served a bot challenge instead of results`);
  }
}

/**
 * Extracts results by walking the anchors that carry `linkClass`, then looking
 * for `snippetClass` in the markup between that anchor and the next one. Index
 * pairing would drift, because results without an abstract emit no snippet cell.
 */
function extractResults(
  html: string,
  linkClass: string,
  snippetClass: string,
  limit: number,
): SearchResult[] {
  const anchors = parseAnchors(html).filter((a) => hasClass(a.attrs, linkClass));
  const results: SearchResult[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < anchors.length && results.length < limit; i++) {
    const anchor = anchors[i]!;
    const href = attr(anchor.attrs, "href");
    const url = href ? resolveHref(href) : undefined;
    const title = htmlToText(anchor.inner);
    if (!url || !title || isJunk(url) || seen.has(url)) continue;
    seen.add(url);

    const segment = html.slice(anchor.index, anchors[i + 1]?.index ?? html.length);
    const snippetMatch = segment.match(
      new RegExp(`class=["']?[^"'>]*\\b${snippetClass}\\b[^"'>]*["']?[^>]*>([\\s\\S]*?)</(?:td|a|div)>`, "i"),
    );

    results.push({ title, url, snippet: htmlToText(snippetMatch?.[1] ?? "").slice(0, 400) });
  }

  return results;
}

async function searchLite(query: string, limit: number): Promise<SearchResult[]> {
  const html = await politeFetch("https://lite.duckduckgo.com/lite/", {
    method: "POST",
    body: `q=${encodeURIComponent(query)}`,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: "https://lite.duckduckgo.com/",
    },
    timeoutMs: 20_000,
  });
  assertNotChallenged(html, "duckduckgo-lite");
  return extractResults(html, "result-link", "result-snippet", limit);
}

async function searchHtml(query: string, limit: number): Promise<SearchResult[]> {
  const html = await politeFetch("https://html.duckduckgo.com/html/", {
    method: "POST",
    body: `q=${encodeURIComponent(query)}`,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: "https://html.duckduckgo.com/",
    },
    timeoutMs: 25_000,
  });
  assertNotChallenged(html, "duckduckgo-html");
  return extractResults(html, "result__a", "result__snippet", limit);
}

export async function webSearch(
  query: string,
  limit = 10,
): Promise<{ results: SearchResult[]; engine: string }> {
  const capped = Math.min(Math.max(limit, 1), 25);
  const attempts: { engine: string; fn: () => Promise<SearchResult[]> }[] = [
    { engine: "duckduckgo-lite", fn: () => searchLite(query, capped) },
    { engine: "duckduckgo-html", fn: () => searchHtml(query, capped) },
  ];

  const failures: string[] = [];

  for (const { engine, fn } of attempts) {
    try {
      const results = await fn();
      if (results.length > 0) return { results, engine };
      failures.push(`${engine}: no results`);
    } catch (err) {
      failures.push(`${engine}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Genuinely-zero-result queries and blocked requests both land here, so hand
  // the agent the detail and let it decide whether to rephrase or change tack.
  return { results: [], engine: `unavailable (${failures.join("; ")})` };
}
