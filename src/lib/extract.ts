/**
 * HTML → useful facts. No DOM parser dependency: we work on the raw markup so
 * that `mailto:`/`tel:` hrefs (the highest-signal contacts on a page) survive,
 * and strip to text only for the model-facing summary.
 */

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,24}/g;
const MAILTO_RE = /mailto:([^"'?>\s]+)/gi;
const TEL_RE = /tel:([+0-9().\-\s]{7,25})/gi;
const PHONE_RE =
  /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]?\d{3}[\s.-]?\d{3,4}(?![\d])/g;

/** Extensions and vendor domains that produce false-positive "emails". */
const EMAIL_NOISE =
  /(\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|mp4|webm)$)|(^[a-f0-9]{16,}@)|@(sentry|wixpress|example|domain|email|yourdomain|sentry\.io|2x|3x)\b/i;

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "10minutemail.com",
  "tempmail.com",
  "temp-mail.org",
  "yopmail.com",
  "trashmail.com",
  "throwawaymail.com",
  "getnada.com",
  "sharklasers.com",
]);

const ROLE_PREFIXES = new Set([
  "info",
  "contact",
  "hello",
  "hi",
  "sales",
  "support",
  "admin",
  "office",
  "team",
  "enquiries",
  "inquiries",
  "help",
  "service",
  "mail",
  "reception",
  "bookings",
  "orders",
  "noreply",
  "no-reply",
  "webmaster",
  "postmaster",
]);

export function isDisposable(email: string): boolean {
  return DISPOSABLE_DOMAINS.has(domainOfEmail(email));
}

export function isRoleAccount(email: string): boolean {
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  return ROLE_PREFIXES.has(local.replace(/[._-]?\d+$/, ""));
}

export function domainOfEmail(email: string): string {
  return (email.split("@")[1] ?? "").toLowerCase();
}

export function domainOfUrl(url: string): string | undefined {
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname
      .toLowerCase()
      .replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

/** Strips scripts, styles and tags; collapses whitespace. Suitable for model input. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t ]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

export function pageTitle(html: string): string | undefined {
  const m = html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i);
  return m ? htmlToText(m[1]!) : undefined;
}

export type ExtractedContacts = {
  /** Emails found in `mailto:` links — far more reliable than body-text matches. */
  mailtoEmails: string[];
  /** Emails found by scanning visible text. */
  textEmails: string[];
  telPhones: string[];
  textPhones: string[];
  linkedin?: string;
  twitter?: string;
  facebook?: string;
  instagram?: string;
};

function cleanEmail(raw: string): string | undefined {
  const email = decodeURIComponent(raw.trim())
    .replace(/^[<("']+|[>)"'.,;]+$/g, "")
    .toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,24}$/.test(email)) return undefined;
  if (EMAIL_NOISE.test(email)) return undefined;
  return email;
}

function cleanPhone(raw: string): string | undefined {
  const digits = raw.replace(/[^\d+]/g, "");
  const bare = digits.replace(/\D/g, "");
  // Reject things that are really dates, prices, zip codes or tracking ids.
  if (bare.length < 8 || bare.length > 15) return undefined;
  return raw.trim().replace(/\s{2,}/g, " ");
}

function uniq(values: (string | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => Boolean(v)))];
}

export function extractContacts(html: string): ExtractedContacts {
  const text = htmlToText(html);

  const mailtoEmails = uniq(
    [...html.matchAll(MAILTO_RE)].map((m) => cleanEmail(m[1]!)),
  );
  const textEmails = uniq([...text.matchAll(EMAIL_RE)].map((m) => cleanEmail(m[0]))).filter(
    (e) => !mailtoEmails.includes(e),
  );

  const telPhones = uniq([...html.matchAll(TEL_RE)].map((m) => cleanPhone(m[1]!)));
  const textPhones = uniq([...text.matchAll(PHONE_RE)].map((m) => cleanPhone(m[0]))).filter(
    (p) => !telPhones.some((t) => t.replace(/\D/g, "") === p.replace(/\D/g, "")),
  );

  const social = (pattern: RegExp): string | undefined => {
    const m = html.match(pattern);
    return m ? m[0].replace(/["'<>].*$/, "") : undefined;
  };

  return {
    mailtoEmails,
    textEmails,
    telPhones,
    textPhones,
    linkedin: social(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|in)\/[^"'\s<>?]+/i),
    twitter: social(/https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[A-Za-z0-9_]{2,30}/i),
    facebook: social(/https?:\/\/(?:www\.)?facebook\.com\/[^"'\s<>?/]+/i),
    instagram: social(/https?:\/\/(?:www\.)?instagram\.com\/[^"'\s<>?/]+/i),
  };
}

/** Finds likely contact/about/team page URLs on a page, resolved to absolute URLs. */
export function findContactLinks(html: string, baseUrl: string, limit = 3): string[] {
  const anchors = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)];
  const scored: { url: string; score: number }[] = [];

  for (const [, href, label] of anchors) {
    if (!href) continue;
    if (/^(mailto:|tel:|javascript:|#)/i.test(href)) continue;

    let absolute: string;
    try {
      absolute = new URL(href, baseUrl).toString().split("#")[0]!;
    } catch {
      continue;
    }
    // Stay on the same site.
    if (domainOfUrl(absolute) !== domainOfUrl(baseUrl)) continue;

    const haystack = `${href} ${htmlToText(label ?? "")}`.toLowerCase();
    let score = 0;
    if (/\bcontact\b|kontakt|contacto/.test(haystack)) score += 5;
    if (/\bteam\b|\bstaff\b|people|leadership|our-people/.test(haystack)) score += 4;
    if (/\babout\b|impressum/.test(haystack)) score += 3;
    if (/support|help/.test(haystack)) score += 1;
    if (score > 0) scored.push({ url: absolute, score });
  }

  const seen = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score)
    .filter(({ url }) => (seen.has(url) ? false : (seen.add(url), true)))
    .slice(0, limit)
    .map(({ url }) => url);
}

/**
 * Infers a company's email pattern from known addresses so the agent can guess
 * a personal address. Deliberately conservative — returns undefined unless the
 * sample is unambiguous.
 */
export function inferEmailPattern(
  emails: string[],
  domain: string,
): "first.last" | "first" | "flast" | "firstlast" | undefined {
  const locals = emails
    .filter((e) => domainOfEmail(e) === domain && !isRoleAccount(e))
    .map((e) => e.split("@")[0]!.toLowerCase());

  if (locals.length === 0) return undefined;
  if (locals.some((l) => /^[a-z]+\.[a-z]+$/.test(l))) return "first.last";
  if (locals.some((l) => /^[a-z]\.?[a-z]{3,}$/.test(l) && l.length <= 12)) return "flast";
  if (locals.some((l) => /^[a-z]{3,}$/.test(l))) return "first";
  return undefined;
}

export function applyEmailPattern(
  fullName: string,
  domain: string,
  pattern: NonNullable<ReturnType<typeof inferEmailPattern>>,
): string | undefined {
  const parts = fullName
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length < 2) return undefined;
  const first = parts[0]!.replace(/[^a-z]/g, "");
  const last = parts[parts.length - 1]!.replace(/[^a-z]/g, "");
  if (!first || !last) return undefined;

  switch (pattern) {
    case "first.last":
      return `${first}.${last}@${domain}`;
    case "first":
      return `${first}@${domain}`;
    case "flast":
      return `${first[0]}${last}@${domain}`;
    case "firstlast":
      return `${first}${last}@${domain}`;
  }
}
