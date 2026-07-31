import { domainOfUrl } from "@/lib/extract";
import type { Lead } from "@/lib/types";

/**
 * Per-run accumulator. The agent can call `add_leads` many times across a run
 * (and will sometimes re-surface the same company from a different source), so
 * dedupe lives here rather than in the tool.
 */
/**
 * Hosts that many unrelated businesses share. OpenStreetMap `website` tags
 * frequently point at a Facebook page or a site-builder subdomain, and keying
 * on those would silently merge every such business into a single lead.
 */
const SHARED_HOSTS = [
  "facebook.com",
  "instagram.com",
  "linktr.ee",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "sites.google.com",
  "business.site",
  "google.com",
  "yelp.com",
  "wixsite.com",
  "weebly.com",
  "wordpress.com",
  "blogspot.com",
  "square.site",
  "godaddysites.com",
  "myshopify.com",
  "squarespace.com",
];

function isSharedHost(domain: string): boolean {
  return SHARED_HOSTS.some((host) => domain === host || domain.endsWith(`.${host}`));
}

export class LeadStore {
  private readonly byKey = new Map<string, Lead>();
  private counter = 0;

  private static key(lead: Pick<Lead, "company" | "website" | "domain" | "city">): string {
    const domain = lead.domain ?? (lead.website ? domainOfUrl(lead.website) : undefined);
    if (domain && !isSharedHost(domain)) return `d:${domain}`;
    return `n:${lead.company.toLowerCase().replace(/[^a-z0-9]/g, "")}|${(lead.city ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")}`;
  }

  /** Adds leads, merging into existing entries. Returns only what changed. */
  upsert(incoming: Omit<Lead, "id">[]): { added: Lead[]; merged: Lead[] } {
    const added: Lead[] = [];
    const merged: Lead[] = [];

    for (const raw of incoming) {
      if (!raw.company?.trim()) continue;

      const domain = raw.domain ?? (raw.website ? domainOfUrl(raw.website) : undefined);
      const candidate = { ...raw, domain };
      const key = LeadStore.key(candidate);
      const existing = this.byKey.get(key);

      if (!existing) {
        const lead: Lead = { ...candidate, id: `lead_${++this.counter}` };
        this.byKey.set(key, lead);
        added.push(lead);
        continue;
      }

      // Merge: fill blanks, and let a better email win.
      const better: Lead = {
        ...existing,
        website: existing.website ?? candidate.website,
        domain: existing.domain ?? candidate.domain,
        contactName: existing.contactName ?? candidate.contactName,
        title: existing.title ?? candidate.title,
        phone: existing.phone ?? candidate.phone,
        address: existing.address ?? candidate.address,
        city: existing.city ?? candidate.city,
        country: existing.country ?? candidate.country,
        linkedin: existing.linkedin ?? candidate.linkedin,
        category: existing.category ?? candidate.category,
        notes: existing.notes ?? candidate.notes,
        confidence: Math.max(existing.confidence, candidate.confidence),
      };

      const existingScore = emailScore(existing);
      const candidateScore = emailScore(candidate);
      if (candidateScore > existingScore) {
        better.email = candidate.email;
        better.emailStatus = candidate.emailStatus;
        better.emailSource = candidate.emailSource;
      }

      this.byKey.set(key, better);
      merged.push(better);
    }

    return { added, merged };
  }

  all(): Lead[] {
    return [...this.byKey.values()];
  }

  get size(): number {
    return this.byKey.size;
  }
}

function emailScore(lead: Pick<Lead, "email" | "emailStatus" | "emailSource">): number {
  if (!lead.email) return 0;
  const status = { mx_valid: 4, role_account: 3, unverified: 2, mx_invalid: 1 }[
    lead.emailStatus as string
  ] ?? 0;
  const source = { mailto: 2, page: 1, pattern: 0 }[lead.emailSource ?? "pattern"] ?? 0;
  return status * 10 + source;
}

export function leadsToCsv(leads: Lead[]): string {
  const columns: (keyof Lead)[] = [
    "company",
    "contactName",
    "title",
    "email",
    "emailStatus",
    "emailSource",
    "phone",
    "website",
    "linkedin",
    "address",
    "city",
    "country",
    "category",
    "source",
    "confidence",
    "notes",
  ];

  const escape = (value: unknown): string => {
    const str = value === undefined || value === null ? "" : String(value);
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };

  return [
    columns.join(","),
    ...leads.map((lead) => columns.map((col) => escape(lead[col])).join(",")),
  ].join("\n");
}
