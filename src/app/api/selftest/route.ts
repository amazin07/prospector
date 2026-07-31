import { resolveBackend } from "@/lib/agent";
import { enrichSite } from "@/lib/sources/enrich";
import { searchPlaces } from "@/lib/sources/places";
import { verifyEmail } from "@/lib/sources/verify";
import { webSearch } from "@/lib/sources/websearch";

/**
 * Health check for the free data sources. They're third-party endpoints with no
 * SLA, so when a run comes back empty this tells you whether the agent made bad
 * calls or Overpass/DuckDuckGo is simply down.
 *
 * GET /api/selftest
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function timed<T>(
  name: string,
  fn: () => Promise<T>,
  summarize: (value: T) => Record<string, unknown>,
) {
  const startedAt = Date.now();
  try {
    const value = await fn();
    return { name, ok: true, ms: Date.now() - startedAt, ...summarize(value) };
  } catch (err) {
    return {
      name,
      ok: false,
      ms: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function GET(): Promise<Response> {
  const checks = await Promise.all([
    timed(
      "openstreetmap",
      () => searchPlaces({ category: "dentist", area: "Austin, Texas", limit: 25 }),
      (r) => ({
        area: r.area.label,
        found: r.hits.length,
        withWebsite: r.hits.filter((h) => h.website).length,
        withPhone: r.hits.filter((h) => h.phone).length,
        sample: r.hits.slice(0, 3).map((h) => h.name),
      }),
    ),
    timed(
      "web_search",
      () => webSearch("independent coffee roasters Portland Oregon", 8),
      (r) => ({
        engine: r.engine,
        found: r.results.length,
        sample: r.results.slice(0, 3).map((x) => x.url),
      }),
    ),
    timed(
      // EFF publishes a contact address, so this exercises extraction rather
      // than just proving the crawler runs.
      "enrich",
      () => enrichSite("https://www.eff.org", { maxPages: 3 }),
      (r) => ({
        domain: r.domain,
        emails: r.emails.length,
        phones: r.phones.length,
        pages: r.pagesCrawled.length,
        excerptChars: r.excerpt.length,
      }),
    ),
    timed("verify_good", () => verifyEmail("press@mozilla.com"), (r) => ({
      status: r.status,
      confidence: r.confidence,
    })),
    timed(
      "verify_bad",
      () => verifyEmail("nobody@thisdomaindoesnotexist-prospector.invalid"),
      (r) => ({ status: r.status, confidence: r.confidence }),
    ),
    timed(
      "model_access",
      async () => {
        const backend = await resolveBackend();
        if ("error" in backend) throw new Error(backend.error);
        return backend;
      },
      (backend) => ({ backend: backend.id, detail: backend.reason }),
    ),
  ]);

  const healthy = checks.every((c) => c.ok);
  return Response.json({ healthy, checks }, { status: healthy ? 200 : 503 });
}
