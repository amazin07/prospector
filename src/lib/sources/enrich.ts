/**
 * Site enrichment: given a company website, pull the contact details a
 * salesperson would copy by hand — email, phone, socials, and the email pattern
 * the company uses.
 */

import {
  applyEmailPattern,
  domainOfEmail,
  domainOfUrl,
  extractContacts,
  findContactLinks,
  htmlToText,
  inferEmailPattern,
  isDisposable,
  isRoleAccount,
  pageTitle,
} from "@/lib/extract";
import { HttpError, politeFetch } from "@/lib/http";

const robotsCache = new Map<string, string[]>();

/**
 * Minimal robots.txt support: collects `Disallow` prefixes for `User-agent: *`.
 * We're a low-volume research crawler, but honouring a site's blanket opt-out is
 * the baseline for scraping someone else's server.
 */
async function disallowedPrefixes(origin: string): Promise<string[]> {
  const cached = robotsCache.get(origin);
  if (cached) return cached;

  let rules: string[] = [];
  try {
    const txt = await politeFetch(`${origin}/robots.txt`, { timeoutMs: 6000, maxBytes: 100_000 });
    let inWildcard = false;
    for (const rawLine of txt.split(/\r?\n/)) {
      const line = rawLine.split("#")[0]!.trim();
      const [field, ...rest] = line.split(":");
      if (!field) continue;
      const key = field.trim().toLowerCase();
      const value = rest.join(":").trim();
      if (key === "user-agent") inWildcard = value === "*";
      else if (key === "disallow" && inWildcard && value) rules.push(value);
    }
  } catch {
    rules = []; // No robots.txt (or unreachable) means no restrictions.
  }

  robotsCache.set(origin, rules);
  return rules;
}

async function isAllowed(url: string): Promise<boolean> {
  try {
    const parsed = new URL(url);
    const rules = await disallowedPrefixes(parsed.origin);
    return !rules.some((rule) => rule === "/" || parsed.pathname.startsWith(rule));
  } catch {
    return false;
  }
}

function normalizeUrl(input: string): string {
  const withScheme = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  return new URL(withScheme).toString();
}

export type EnrichedSite = {
  url: string;
  domain: string;
  title?: string;
  emails: { address: string; source: "mailto" | "page" }[];
  phones: string[];
  linkedin?: string;
  twitter?: string;
  facebook?: string;
  instagram?: string;
  emailPattern?: ReturnType<typeof inferEmailPattern>;
  pagesCrawled: string[];
  /** A short text excerpt so the model can judge fit (industry, size, offering). */
  excerpt: string;
};

export async function enrichSite(
  website: string,
  opts: { maxPages?: number; onProgress?: (text: string) => void } = {},
): Promise<EnrichedSite> {
  const maxPages = Math.min(Math.max(opts.maxPages ?? 3, 1), 5);
  const startUrl = normalizeUrl(website);
  const domain = domainOfUrl(startUrl);
  if (!domain) throw new HttpError(`"${website}" is not a usable URL`);

  if (!(await isAllowed(startUrl))) {
    throw new HttpError(`${domain} disallows crawling this path in robots.txt`);
  }

  opts.onProgress?.(`fetching ${domain}`);
  const homeHtml = await politeFetch(startUrl, { timeoutMs: 15_000 });

  const pages: { url: string; html: string }[] = [{ url: startUrl, html: homeHtml }];
  const contactLinks = findContactLinks(homeHtml, startUrl, maxPages - 1);

  for (const link of contactLinks) {
    if (!(await isAllowed(link))) continue;
    try {
      opts.onProgress?.(`reading ${new URL(link).pathname}`);
      pages.push({ url: link, html: await politeFetch(link, { timeoutMs: 12_000 }) });
    } catch {
      // A missing contact page isn't fatal — keep whatever we already have.
    }
  }

  const mailto = new Set<string>();
  const textEmails = new Set<string>();
  const phones = new Set<string>();
  let linkedin: string | undefined;
  let twitter: string | undefined;
  let facebook: string | undefined;
  let instagram: string | undefined;

  for (const page of pages) {
    const c = extractContacts(page.html);
    c.mailtoEmails.forEach((e) => mailto.add(e));
    c.textEmails.forEach((e) => textEmails.add(e));
    [...c.telPhones, ...c.textPhones].forEach((p) => phones.add(p));
    linkedin ??= c.linkedin;
    twitter ??= c.twitter;
    facebook ??= c.facebook;
    instagram ??= c.instagram;
  }

  // Prefer addresses on the company's own domain; drop disposables outright.
  const rank = (address: string) => (domainOfEmail(address) === domain ? 0 : 1);
  const emails = [
    ...[...mailto].map((address) => ({ address, source: "mailto" as const })),
    ...[...textEmails].map((address) => ({ address, source: "page" as const })),
  ]
    .filter((e) => !isDisposable(e.address))
    .sort((a, b) => rank(a.address) - rank(b.address) || (isRoleAccount(a.address) ? 1 : -1))
    .slice(0, 12);

  return {
    url: startUrl,
    domain,
    title: pageTitle(homeHtml),
    emails,
    phones: [...phones].slice(0, 6),
    linkedin,
    twitter,
    facebook,
    instagram,
    emailPattern: inferEmailPattern(
      emails.map((e) => e.address),
      domain,
    ),
    pagesCrawled: pages.map((p) => p.url),
    excerpt: htmlToText(homeHtml).slice(0, 1200),
  };
}

export { applyEmailPattern };
