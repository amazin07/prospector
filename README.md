# Prospector

Describe your ideal customer in plain English. A research agent goes out to the live
web, finds companies that match, digs contact details off their own sites, checks the
emails, and streams verified leads into a table you can export.

```
"Dental practices in Austin, Texas with their own website"
   ↓
OpenStreetMap → 60 practices → crawl each site → emails + phones → MX check → CSV
```

Built on the [Claude API](https://platform.claude.com/docs) tool runner with `claude-opus-5`.
No lead database, no seat licence, no per-contact credits — it researches each request
from scratch against public sources.

---

## Setup

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. You need one of two credentials — the app detects
which you have:

| | How | When it's used |
| --- | --- | --- |
| **Claude Code** | Already logged in to [Claude Code](https://claude.ai/code)? Nothing to do. | No API key present. Runs through the Agent SDK on your existing login — zero setup, good for local development. |
| **API key** | `cp .env.example .env.local` and set `ANTHROPIC_API_KEY` | Preferred whenever set. The only option that works when deployed, since a server has no Claude Code login. |

Force one with `PROSPECTOR_BACKEND=api` or `PROSPECTOR_BACKEND=claude-code`.

Check credentials and data sources are reachable at any time:

```bash
curl -s localhost:3000/api/selftest | jq
```

---

## How it works

The agent has six tools and decides which to reach for:

| Tool | Source | What it does |
| --- | --- | --- |
| `search_local_businesses` | OpenStreetMap (Nominatim + Overpass) | Bulk-finds physical businesses in an area with name, website, phone, address |
| `web_search` | DuckDuckGo | Keyless search for non-geographic targets and directory pages |
| `enrich_website` | The company's own site | Crawls homepage + contact/about/team pages for emails, phones, socials, and the company's email pattern |
| `verify_emails` | DNS | Syntax, live MX/A record, disposable providers, shared role inboxes |
| `guess_email` | — | Builds an address from an *observed* pattern plus a real name, then verifies it |
| `add_leads` | — | Commits results; they stream to the table immediately |

Results stream over SSE, so leads appear while the run is still going. Duplicate
companies are merged rather than repeated, and the better of two email records wins.

### Why OpenStreetMap

For local and SMB targets it's the closest free equivalent to Google Places, and it
covers exactly the businesses that never appear in a B2B contact database. Coverage of
`website`/`phone` tags varies a lot by region — dense in Europe, patchier in North
America — which is why the agent enriches from company sites rather than trusting the
map data alone.

---

## What this does not do

Being straight about the gap between this and a commercial tool:

- **No bought data.** Commercial prospecting tools resell licensed contact databases
  (hundreds of millions of profiles). This has none of that. Every field is scraped
  live from a public source, so coverage is thinner and slower, but current.
- **Email verification is DNS-level only.** Syntax + MX/A record + disposable and
  role-account detection. That reliably catches dead domains and typos; it *cannot*
  prove a specific mailbox exists. Real verification needs an SMTP handshake, which
  most providers now tarpit or lie about, or a paid API. Treat `verified` as
  "the domain accepts mail", not "this person will receive it".
- **Guessed emails are labelled.** The agent only guesses from a pattern it actually
  observed on that domain, and those leads are tagged `guessed` with lower confidence.
- **No outbound sequencing.** Export the CSV and send from a tool that handles
  deliverability, unsubscribes, and consent properly.
- **Free sources are best-effort.** Overpass mirrors and DuckDuckGo have no SLA and
  rate-limit scripted clients. `/api/selftest` tells you whether a disappointing run
  was the agent's fault or a source being down.

Scraping and cold outreach are regulated differently depending on where you and the
recipient are (GDPR, CAN-SPAM, CASL). This ships with `robots.txt` checks and polite
rate limits; the compliance of what you do with the output is on you.

---

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | yes | Claude API access |
| `PROSPECTOR_USER_AGENT` | no | Sent on every scrape; OpenStreetMap's usage policy asks that it identify you |

Run limits live at the top of `src/lib/agent.ts` — `MAX_ITERATIONS` (40 model turns)
and `MAX_LEADS` (200) bound the cost of a single run.

---

## Layout

```
src/
  app/
    page.tsx              UI shell
    api/search/route.ts   SSE endpoint that drives the agent
    api/selftest/route.ts data-source health check
  lib/
    agent.ts              system prompt, tool definitions, runner loop
    sources/              places · websearch · enrich · verify
    extract.ts            HTML → emails, phones, socials, email patterns
    leadStore.ts          dedupe, merge, CSV
    http.ts               per-host throttling, timeouts, size caps
  components/             PromptBar · AgentTrace · LeadsTable
  hooks/useAgentRun.ts    SSE client
```

## Swapping in paid data

The source modules are the seam. Each exposes one async function with a plain return
type, so adding a commercial provider means writing a sibling in `src/lib/sources/`
and registering a tool in `buildTools()` — Google Places for `searchPlaces`, Hunter or
Apollo alongside `enrichSite`, ZeroBounce or NeverBounce in place of `verifyEmail`.
Nothing else needs to change.
