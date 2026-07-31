import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";

import { domainOfUrl } from "@/lib/extract";
import { LeadStore } from "@/lib/leadStore";
import { applyEmailPattern, enrichSite } from "@/lib/sources/enrich";
import { searchPlaces } from "@/lib/sources/places";
import { verifyEmail, verifyEmails } from "@/lib/sources/verify";
import { webSearch } from "@/lib/sources/websearch";
import type { AgentEvent, Emit, EmailStatus, Lead, RunStats } from "@/lib/types";

export const MODEL = "claude-opus-5";

/** Hard ceilings so a runaway loop can't burn tokens or hammer the free APIs. */
const MAX_ITERATIONS = 40;
const MAX_LEADS = 200;

const SYSTEM_PROMPT = `You are Prospector, a B2B lead-research agent. The user describes their ideal customer in plain English; you go find real, contactable companies that match, and commit them with the add_leads tool.

# Your tools and when to reach for them
- search_local_businesses — OpenStreetMap. Your best first move for anything geographic or SMB-shaped ("dentists in Austin", "gyms near Toronto"). Returns names, websites, phones and addresses in bulk. Cheap and fast; prefer it over web search when the target is a physical business in a place.
- web_search — keyless web search. Use for non-geographic targets (software companies, agencies, funded startups), for directory and listicle pages that aggregate companies, and to find a company's website when you only have a name.
- enrich_website — crawls a company's site (homepage plus contact/about/team pages) for emails, phones, socials and the email pattern. This is how you turn a name into a lead. It costs a few seconds per site, so run it on companies that already look like a fit.
- verify_emails — DNS/MX check plus role-account and disposable detection. Run it on every email before you commit it.
- add_leads — commits results. This is the only tool whose output the user sees, so a run that never calls it has produced nothing.

# How to work
1. Read the request and decide the shape: geographic/SMB → search_local_businesses; everything else → web_search. If the request has both a category and a place, it is geographic.
2. Cast a wide net first. Pull 40-80 candidates before narrowing.
3. Commit early and often. Call add_leads as soon as you have a batch worth showing rather than saving everything for the end — results stream to the user live.
4. Enrich the promising ones. Companies with a website are worth enrich_website; ones with only a phone can still be committed as phone-only leads.
5. Verify every email you found or guessed, then commit with the returned status.
6. Guessed emails: only when enrich_website returned an emailPattern for that domain and you have a real person's name. Set emailSource to "pattern" and lower the confidence. Never invent a pattern you did not observe.

# Committing leads
- company is required. Everything else is optional — a lead with a name, a phone and no email is still useful; do not drop it.
- Set emailStatus from what verify_emails returned. Use "unverified" only when you did not check.
- confidence is 0-100 and reflects corroborating evidence: a mailto: address on the company's own domain that passes MX is high; a pattern-guessed address is low.
- Put anything the user would want to know in notes — what the company does, size signals, why it fits.

# Ground rules
- Never fabricate a company, person, email, phone or URL. Every field must trace back to a tool result. If you could not find an email, leave it empty.
- Report honestly. If a search returned little, say so and try a different angle rather than padding the list.
- Stop when you have covered the request or run out of productive angles, then write a two-to-four sentence summary of what you found, what the data quality looks like, and what you would search next.`;

const leadInputSchema = z.object({
  company: z.string().describe("Legal or trading name of the business."),
  website: z.string().optional().describe("Full URL, e.g. https://example.com"),
  contactName: z.string().optional().describe("A specific person's full name, if you found one."),
  title: z.string().optional().describe("That person's job title."),
  email: z.string().optional(),
  emailStatus: z
    .enum(["unverified", "mx_valid", "mx_invalid", "role_account", "disposable", "malformed"])
    .optional()
    .describe("Use the status returned by verify_emails."),
  emailSource: z
    .enum(["mailto", "page", "pattern"])
    .optional()
    .describe("mailto = from a real mailto: link; page = found in page text; pattern = guessed."),
  phone: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  country: z.string().optional(),
  linkedin: z.string().optional(),
  category: z.string().optional().describe("Industry or business type."),
  source: z.string().describe('Which tool surfaced this, e.g. "openstreetmap" or "web_search".'),
  notes: z.string().optional().describe("What they do, size signals, why they fit."),
  confidence: z.number().min(0).max(100).describe("0-100, based on corroborating evidence."),
});

function buildTools(emit: Emit, store: LeadStore) {
  /**
   * The last progress line each running tool reported, reused as the one-line
   * result summary in the UI once the tool finishes.
   */
  const lastProgress = new Map<string, string>();

  /** Progress helper bound to whichever tool_use is currently executing. */
  const progress = (context: { toolUse: { id: string } } | undefined, text: string) => {
    const id = context?.toolUse?.id;
    if (!id) return;
    lastProgress.set(id, text);
    emit({ type: "tool_progress", id, text });
  };

  const searchLocalBusinesses = betaZodTool({
    name: "search_local_businesses",
    description:
      "Find physical businesses in a geographic area using OpenStreetMap. Returns name, website, phone, address and category. Best for any 'X in/near <place>' request. Categories are plain English (dentist, gym, law firm, plumber, restaurant, hotel, veterinarian, accountant, ...).",
    inputSchema: z.object({
      category: z.string().describe('Business type in plain English, e.g. "dentist", "car repair".'),
      area: z.string().describe('City, neighbourhood or region, e.g. "Austin, Texas".'),
      radiusKm: z.number().optional().describe("Search radius in km around the area centre (1-50, default 15)."),
      limit: z.number().optional().describe("Max businesses to return (default 60, max 200)."),
    }),
    run: async (args, context) => {
      progress(context, `geocoding ${args.area}`);
      const { area, hits, matchedCategory } = await searchPlaces(args);
      progress(context, `found ${hits.length} in ${area.label.split(",")[0]}`);

      if (hits.length === 0) {
        return `No businesses found for "${args.category}" within ${args.radiusKm ?? 15}km of ${area.label}. Try a broader category, a larger radius, or web_search instead.`;
      }

      return JSON.stringify({
        area: area.label,
        categoryMatched: matchedCategory,
        hint: matchedCategory
          ? undefined
          : "No OSM tag matched this category, so results came from a name search and may be noisy.",
        count: hits.length,
        withWebsite: hits.filter((h) => h.website).length,
        businesses: hits.map((h) => ({
          name: h.name,
          website: h.website,
          phone: h.phone,
          email: h.email,
          address: h.address,
          city: h.city,
          category: h.category,
        })),
      });
    },
  });

  const webSearchTool = betaZodTool({
    name: "web_search",
    description:
      "Search the web and get back titles, URLs and snippets. Use for non-geographic targets, directory pages that list many companies, and finding a company's site from its name.",
    inputSchema: z.object({
      query: z.string().describe("The search query."),
      limit: z.number().optional().describe("Max results (default 10, max 25)."),
    }),
    run: async (args, context) => {
      progress(context, `searching "${args.query}"`);
      const { results, engine } = await webSearch(args.query, args.limit ?? 10);
      progress(context, `${results.length} results via ${engine}`);

      if (results.length === 0) {
        return `No results for "${args.query}". Try different wording or a narrower query.`;
      }
      return JSON.stringify({ engine, count: results.length, results });
    },
  });

  const enrichWebsite = betaZodTool({
    name: "enrich_website",
    description:
      "Crawl a company website (homepage plus contact/about/team pages) and extract emails, phone numbers, social profiles, the company's email pattern, and a text excerpt describing what they do. Respects robots.txt.",
    inputSchema: z.object({
      website: z.string().describe("Company URL or bare domain."),
      maxPages: z.number().optional().describe("Pages to crawl including homepage (1-5, default 3)."),
    }),
    run: async (args, context) => {
      const site = await enrichSite(args.website, {
        maxPages: args.maxPages,
        onProgress: (text) => progress(context, text),
      });
      progress(
        context,
        `${site.emails.length} email(s), ${site.phones.length} phone(s) on ${site.domain}`,
      );

      return JSON.stringify({
        url: site.url,
        domain: site.domain,
        title: site.title,
        emails: site.emails,
        phones: site.phones,
        linkedin: site.linkedin,
        twitter: site.twitter,
        facebook: site.facebook,
        instagram: site.instagram,
        emailPattern: site.emailPattern ?? null,
        patternHint: site.emailPattern
          ? `You may guess addresses on ${site.domain} as "${site.emailPattern}" for people whose full name you actually found.`
          : "No pattern could be inferred — do not guess addresses on this domain.",
        pagesCrawled: site.pagesCrawled,
        excerpt: site.excerpt,
      });
    },
  });

  const verifyEmailsTool = betaZodTool({
    name: "verify_emails",
    description:
      "Check emails for valid syntax, a live MX/A record on the domain, disposable providers, and shared role inboxes. Returns a status and confidence per address. Run this before committing any email.",
    inputSchema: z.object({
      emails: z.array(z.string()).describe("Addresses to check (max 25 per call)."),
    }),
    run: async (args, context) => {
      progress(context, `checking ${args.emails.length} address(es)`);
      const results = await verifyEmails(args.emails);
      const good = results.filter((r) => r.status === "mx_valid" || r.status === "role_account");
      progress(context, `${good.length}/${results.length} deliverable`);
      return JSON.stringify({ results });
    },
  });

  const guessEmail = betaZodTool({
    name: "guess_email",
    description:
      "Build a likely email from a person's name using a pattern that enrich_website actually observed on that domain, then verify it. Only use with a pattern you were given — never invent one.",
    inputSchema: z.object({
      fullName: z.string().describe("The person's full name."),
      domain: z.string().describe("Company domain, e.g. example.com"),
      pattern: z
        .enum(["first.last", "first", "flast", "firstlast"])
        .describe("The pattern enrich_website reported for this domain."),
    }),
    run: async (args, context) => {
      const guess = applyEmailPattern(args.fullName, args.domain, args.pattern);
      if (!guess) {
        return `Could not build an address from "${args.fullName}" — need at least a first and last name.`;
      }
      progress(context, `testing ${guess}`);
      const verified = await verifyEmail(guess);
      return JSON.stringify({
        ...verified,
        emailSource: "pattern",
        caveat:
          "The domain accepts mail but this specific mailbox is unconfirmed. Commit with emailSource 'pattern' and reduced confidence.",
      });
    },
  });

  const addLeads = betaZodTool({
    name: "add_leads",
    description:
      "Commit leads to the user's results table. They appear immediately. Call this repeatedly as you go rather than once at the end. Duplicates are merged automatically, so re-committing a company with better data is safe and encouraged.",
    inputSchema: z.object({
      leads: z.array(leadInputSchema).describe("The batch of leads to commit."),
    }),
    run: async (args) => {
      if (store.size >= MAX_LEADS) {
        return `Lead cap of ${MAX_LEADS} reached. Stop searching and write your summary.`;
      }

      const room = MAX_LEADS - store.size;
      const normalized = args.leads.slice(0, room).map((lead) => ({
        ...lead,
        domain: lead.website ? domainOfUrl(lead.website) : undefined,
        emailStatus: (lead.email ? (lead.emailStatus ?? "unverified") : "unverified") as EmailStatus,
        confidence: Math.round(lead.confidence),
      })) satisfies Omit<Lead, "id">[];

      const { added, merged } = store.upsert(normalized);
      if (added.length || merged.length) {
        emit({ type: "leads", leads: [...added, ...merged] });
      }

      return `Committed ${added.length} new lead(s), merged ${merged.length} into existing ones. ${store.size}/${MAX_LEADS} total.`;
    },
  });

  /**
   * Wraps a tool so the UI gets a `tool_result` the moment it finishes, rather
   * than one model turn later when the result lands back in the transcript.
   * Errors are re-thrown: the runner formats them for the model itself.
   */
  const withEvents = <T extends { name: string; run: (...a: never[]) => unknown }>(tool: T): T => {
    const inner = tool.run.bind(tool) as (
      args: never,
      context?: { toolUse: { id: string } },
    ) => Promise<string>;

    const wrapped = async (args: never, context?: { toolUse: { id: string } }) => {
      const id = context?.toolUse?.id;
      try {
        const result = await inner(args, context);
        if (id) {
          const short = typeof result === "string" && result.length < 200 && !result.startsWith("{");
          emit({
            type: "tool_result",
            id,
            name: tool.name,
            summary: short ? result : (lastProgress.get(id) ?? "done"),
            ok: true,
          });
          lastProgress.delete(id);
        }
        return result;
      } catch (err) {
        if (id) {
          emit({
            type: "tool_result",
            id,
            name: tool.name,
            summary: err instanceof Error ? err.message : String(err),
            ok: false,
          });
          lastProgress.delete(id);
        }
        throw err;
      }
    };

    return { ...tool, run: wrapped } as unknown as T;
  };

  return [
    searchLocalBusinesses,
    webSearchTool,
    enrichWebsite,
    verifyEmailsTool,
    guessEmail,
    addLeads,
  ].map(withEvents);
}

export type RunResult = { stats: RunStats; leads: Lead[] };

export async function runAgent(
  prompt: string,
  emit: Emit,
  signal?: AbortSignal,
): Promise<RunResult> {
  const startedAt = Date.now();
  const client = new Anthropic();
  const store = new LeadStore();
  const tools = buildTools(emit, store);

  let toolCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;

  const runner = client.beta.messages.toolRunner(
    {
      model: MODEL,
      max_tokens: 16_000,
      system: SYSTEM_PROMPT,
      thinking: { type: "adaptive", display: "summarized" },
      tools,
      max_iterations: MAX_ITERATIONS,
      messages: [{ role: "user", content: prompt }],
    },
    { signal },
  );

  emit({ type: "status", text: "Planning the search" });

  for await (const message of runner) {
    inputTokens += message.usage.input_tokens ?? 0;
    outputTokens += message.usage.output_tokens ?? 0;

    for (const block of message.content) {
      if (block.type === "thinking" && block.thinking.trim()) {
        emit({ type: "thinking", text: block.thinking.trim() });
      } else if (block.type === "text" && block.text.trim()) {
        emit({ type: "text", text: block.text.trim() });
      } else if (block.type === "tool_use") {
        toolCalls++;
        emit({ type: "tool_call", id: block.id, name: block.name, input: block.input });
      }
    }

    if (message.stop_reason === "refusal") {
      emit({
        type: "error",
        message: "The model declined this request. Try rephrasing what you're looking for.",
      });
      break;
    }
  }

  const leads = store.all();
  const stats: RunStats = {
    leads: leads.length,
    withEmail: leads.filter((l) => l.email).length,
    withPhone: leads.filter((l) => l.phone).length,
    toolCalls,
    elapsedMs: Date.now() - startedAt,
    inputTokens,
    outputTokens,
  };

  return { stats, leads };
}

export type { AgentEvent };
