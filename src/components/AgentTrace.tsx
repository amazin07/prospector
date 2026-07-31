"use client";

import { useEffect, useRef } from "react";

import type { TraceItem } from "@/hooks/useAgentRun";

const TOOL_LABELS: Record<string, string> = {
  search_local_businesses: "Map search",
  web_search: "Web search",
  enrich_website: "Enrich site",
  verify_emails: "Verify email",
  guess_email: "Guess email",
  add_leads: "Commit leads",
};

/** Condenses a tool's arguments into one glanceable line. */
function describeInput(name: string, input: unknown): string {
  if (typeof input !== "object" || input === null) return "";
  const args = input as Record<string, unknown>;

  switch (name) {
    case "search_local_businesses":
      return [args.category, args.area].filter(Boolean).join(" · ");
    case "web_search":
      return String(args.query ?? "");
    case "enrich_website":
      return String(args.website ?? "");
    case "verify_emails":
      return Array.isArray(args.emails) ? `${args.emails.length} address(es)` : "";
    case "guess_email":
      return [args.fullName, args.domain].filter(Boolean).join(" @ ");
    case "add_leads":
      return Array.isArray(args.leads) ? `${args.leads.length} lead(s)` : "";
    default:
      return "";
  }
}

function ToolEntry({ item }: { item: Extract<TraceItem, { kind: "tool" }> }) {
  const pending = !item.result;
  const failed = item.result && !item.result.ok;
  const detail = describeInput(item.name, item.input);
  const latest = item.progress.at(-1);

  return (
    <li className="animate-row-in border-l-2 border-line-soft pl-3">
      <div className="flex items-baseline gap-2">
        <span
          aria-hidden
          className={`mt-1.5 size-1.5 shrink-0 rounded-full ${
            pending
              ? "animate-pulse-dot bg-gold"
              : failed
                ? "bg-rose"
                : "bg-teal"
          }`}
        />
        <span className="font-mono text-[11px] tracking-wide text-fg uppercase">
          {TOOL_LABELS[item.name] ?? item.name}
        </span>
        {detail && (
          <span className="min-w-0 flex-1 truncate text-[12px] text-muted" title={detail}>
            {detail}
          </span>
        )}
      </div>

      {(latest || item.result) && (
        <p
          className={`mt-0.5 pl-3.5 text-[12px] ${failed ? "text-rose" : "text-faint"}`}
        >
          {item.result ? item.result.summary : latest}
        </p>
      )}
    </li>
  );
}

export function AgentTrace({ items, running }: { items: TraceItem[]; running: boolean }) {
  const endRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  // Follow the tail, but don't yank the view if the user has scrolled up to read.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const distanceFromBottom =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distanceFromBottom < 120) {
      endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [items]);

  return (
    <section className="flex min-h-0 flex-col border border-line bg-panel">
      <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="font-mono text-[11px] tracking-[0.14em] text-muted uppercase">
          Agent activity
        </h2>
        {running && (
          <span className="flex items-center gap-1.5 font-mono text-[11px] text-gold">
            <span aria-hidden className="animate-pulse-dot size-1.5 rounded-full bg-gold" />
            working
          </span>
        )}
      </header>

      <div ref={scrollerRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {items.length === 0 ? (
          <p className="text-[13px] leading-relaxed text-faint">
            The agent&rsquo;s plan, searches, and page crawls stream here as it works.
          </p>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              if (item.kind === "tool") return <ToolEntry key={item.key} item={item} />;

              if (item.kind === "thinking") {
                return (
                  <li key={item.key} className="animate-row-in">
                    <p className="border-l-2 border-line-soft pl-3 text-[12px] leading-relaxed text-faint italic">
                      {item.text}
                    </p>
                  </li>
                );
              }

              if (item.kind === "error") {
                return (
                  <li
                    key={item.key}
                    className="animate-row-in border-l-2 border-rose pl-3 text-[13px] leading-relaxed text-rose"
                  >
                    {item.text}
                  </li>
                );
              }

              if (item.kind === "status") {
                return (
                  <li
                    key={item.key}
                    className="animate-row-in font-mono text-[11px] tracking-wide text-muted uppercase"
                  >
                    {item.text}
                  </li>
                );
              }

              return (
                <li
                  key={item.key}
                  className="animate-row-in border-l-2 border-gold-dim pl-3 text-[13px] leading-relaxed whitespace-pre-wrap text-fg"
                >
                  {item.text}
                </li>
              );
            })}
          </ul>
        )}
        <div ref={endRef} />
      </div>
    </section>
  );
}
