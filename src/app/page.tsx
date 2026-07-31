"use client";

import { AgentTrace } from "@/components/AgentTrace";
import { LeadsTable } from "@/components/LeadsTable";
import { PromptBar } from "@/components/PromptBar";
import { useAgentRun } from "@/hooks/useAgentRun";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <span className="font-mono text-[13px] text-fg tabular-nums">{value}</span>
      <span className="font-mono text-[10px] tracking-[0.12em] text-faint uppercase">{label}</span>
    </div>
  );
}

export default function Home() {
  const { running, trace, leads, stats, error, run, stop } = useAgentRun();

  return (
    <main className="mx-auto flex h-screen max-w-[1500px] flex-col gap-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] leading-none font-semibold tracking-tight">
            Prospector<span className="text-gold">.</span>
          </h1>
          <p className="mt-1.5 text-[13px] text-muted">
            Describe your ideal customer. Research agents crawl the live web and return contactable
            leads.
          </p>
        </div>

        {stats && (
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
            <Stat label="leads" value={String(stats.leads)} />
            <Stat label="with email" value={String(stats.withEmail)} />
            <Stat label="with phone" value={String(stats.withPhone)} />
            <Stat label="tool calls" value={String(stats.toolCalls)} />
            <Stat label="elapsed" value={`${(stats.elapsedMs / 1000).toFixed(0)}s`} />
            <Stat
              label="tokens"
              value={`${((stats.inputTokens + stats.outputTokens) / 1000).toFixed(1)}k`}
            />
          </div>
        )}
      </header>

      <PromptBar onRun={run} onStop={stop} running={running} />

      {error && (
        <div
          role="alert"
          className="border border-rose/40 bg-rose/10 px-4 py-2.5 text-[13px] text-rose"
        >
          {error}
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(280px,340px)_1fr]">
        <AgentTrace items={trace} running={running} />
        <LeadsTable leads={leads} running={running} />
      </div>

      <footer className="text-[11px] leading-relaxed text-faint">
        Sources: OpenStreetMap (Overpass &amp; Nominatim), DuckDuckGo/Mojeek, and the companies&rsquo;
        own websites. Emails are checked for syntax, a live MX record, disposable providers and
        shared inboxes — that catches dead domains, but cannot prove a specific mailbox exists.
        Verify before a large send.
      </footer>
    </main>
  );
}
