"use client";

import { useMemo, useState } from "react";

import { leadsToCsv } from "@/lib/leadStore";
import type { EmailStatus, Lead } from "@/lib/types";

const STATUS_STYLE: Record<EmailStatus, { label: string; className: string; title: string }> = {
  mx_valid: {
    label: "verified",
    className: "text-teal border-teal/40 bg-teal/10",
    title: "Domain accepts mail and the address looks like a personal mailbox",
  },
  role_account: {
    label: "shared",
    className: "text-gold border-gold/40 bg-gold/10",
    title: "Deliverable, but a shared inbox (info@, sales@) rather than a person",
  },
  unverified: {
    label: "unverified",
    className: "text-muted border-line bg-raised",
    title: "Not checked",
  },
  mx_invalid: {
    label: "bounces",
    className: "text-rose border-rose/40 bg-rose/10",
    title: "Domain has no mail server — this will bounce",
  },
  disposable: {
    label: "disposable",
    className: "text-rose border-rose/40 bg-rose/10",
    title: "Throwaway-mail provider",
  },
  malformed: {
    label: "invalid",
    className: "text-rose border-rose/40 bg-rose/10",
    title: "Not a valid email address",
  },
};

function EmailCell({ lead }: { lead: Lead }) {
  if (!lead.email) return <span className="text-faint">—</span>;
  const style = STATUS_STYLE[lead.emailStatus] ?? STATUS_STYLE.unverified;

  return (
    <div className="flex flex-col gap-1">
      <a
        href={`mailto:${lead.email}`}
        className="font-mono text-[12px] text-fg underline decoration-line underline-offset-2 hover:decoration-gold"
      >
        {lead.email}
      </a>
      <span className="flex items-center gap-1.5">
        <span
          title={style.title}
          className={`inline-block border px-1.5 py-px font-mono text-[10px] tracking-wide uppercase ${style.className}`}
        >
          {style.label}
        </span>
        {lead.emailSource === "pattern" && (
          <span
            title="Constructed from the company's observed email pattern — the mailbox itself is unconfirmed"
            className="font-mono text-[10px] tracking-wide text-faint uppercase"
          >
            guessed
          </span>
        )}
      </span>
    </div>
  );
}

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, value));
  const tone = pct >= 70 ? "bg-teal" : pct >= 40 ? "bg-gold" : "bg-faint";
  return (
    <div className="flex items-center gap-2" title={`Confidence ${pct}/100`}>
      <div className="h-1 w-10 bg-line-soft">
        <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="font-mono text-[11px] text-faint tabular-nums">{pct}</span>
    </div>
  );
}

type SortKey = "order" | "confidence" | "company";

export function LeadsTable({ leads, running }: { leads: Lead[]; running: boolean }) {
  const [emailOnly, setEmailOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>("order");
  const [copied, setCopied] = useState(false);

  const visible = useMemo(() => {
    const filtered = emailOnly ? leads.filter((l) => l.email) : leads;
    if (sort === "confidence") return [...filtered].sort((a, b) => b.confidence - a.confidence);
    if (sort === "company") return [...filtered].sort((a, b) => a.company.localeCompare(b.company));
    return filtered;
  }, [leads, emailOnly, sort]);

  const download = () => {
    const blob = new Blob([leadsToCsv(visible)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `prospector-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copy = async () => {
    await navigator.clipboard.writeText(leadsToCsv(visible));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <section className="flex min-h-0 flex-col border border-line bg-panel">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <div className="flex items-baseline gap-3">
          <h2 className="font-mono text-[11px] tracking-[0.14em] text-muted uppercase">Leads</h2>
          <span className="font-mono text-[12px] text-fg tabular-nums">
            {visible.length}
            {emailOnly && leads.length !== visible.length && (
              <span className="text-faint"> / {leads.length}</span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-muted select-none">
            <input
              type="checkbox"
              checked={emailOnly}
              onChange={(e) => setEmailOnly(e.target.checked)}
              className="size-3 accent-[#e8b339]"
            />
            with email
          </label>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            aria-label="Sort leads"
            className="border border-line bg-raised px-2 py-1 font-mono text-[11px] text-muted outline-none focus:border-gold"
          >
            <option value="order">found order</option>
            <option value="confidence">confidence</option>
            <option value="company">company A–Z</option>
          </select>

          <button
            type="button"
            onClick={copy}
            disabled={visible.length === 0}
            className="border border-line px-2.5 py-1 font-mono text-[11px] text-muted transition-colors hover:border-gold hover:text-gold disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line disabled:hover:text-muted"
          >
            {copied ? "copied" : "copy csv"}
          </button>
          <button
            type="button"
            onClick={download}
            disabled={visible.length === 0}
            className="border border-gold bg-gold/10 px-2.5 py-1 font-mono text-[11px] text-gold transition-colors hover:bg-gold/20 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-gold/10"
          >
            export csv
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto">
        {visible.length === 0 ? (
          <div className="flex h-full min-h-[240px] items-center justify-center px-6 text-center">
            <p className="max-w-sm text-[13px] leading-relaxed text-faint">
              {running
                ? "Searching. Leads appear here the moment the agent commits them — you don't have to wait for the run to finish."
                : emailOnly && leads.length > 0
                  ? "No leads with an email yet. Uncheck the filter to see phone-only results."
                  : "No leads yet. Describe who you're looking for above."}
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-panel">
              <tr className="border-b border-line">
                {["Company", "Contact", "Email", "Phone", "Location", "Confidence"].map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="px-4 py-2 font-mono text-[10px] font-normal tracking-[0.12em] text-faint uppercase"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((lead) => (
                <tr
                  key={lead.id}
                  className="animate-row-in border-b border-line-soft align-top transition-colors hover:bg-raised"
                >
                  <td className="max-w-[260px] px-4 py-3">
                    <div className="truncate text-[13px] font-medium text-fg" title={lead.company}>
                      {lead.company}
                    </div>
                    {lead.website && (
                      <a
                        href={lead.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block truncate font-mono text-[11px] text-muted hover:text-gold"
                      >
                        {lead.domain ?? lead.website}
                      </a>
                    )}
                    {lead.notes && (
                      <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-faint">
                        {lead.notes}
                      </p>
                    )}
                  </td>

                  <td className="max-w-[160px] px-4 py-3">
                    {lead.contactName ? (
                      <>
                        <div className="truncate text-[13px] text-fg">{lead.contactName}</div>
                        {lead.title && (
                          <div className="truncate text-[11px] text-faint">{lead.title}</div>
                        )}
                      </>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                    {lead.linkedin && (
                      <a
                        href={lead.linkedin}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 block font-mono text-[10px] text-muted hover:text-gold"
                      >
                        linkedin ↗
                      </a>
                    )}
                  </td>

                  <td className="px-4 py-3">
                    <EmailCell lead={lead} />
                  </td>

                  <td className="px-4 py-3 font-mono text-[12px] whitespace-nowrap">
                    {lead.phone ? (
                      <a href={`tel:${lead.phone}`} className="text-fg hover:text-gold">
                        {lead.phone}
                      </a>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>

                  <td className="max-w-[180px] px-4 py-3 text-[12px] text-muted">
                    {lead.city || lead.address ? (
                      <span className="line-clamp-2" title={lead.address ?? lead.city}>
                        {lead.city ?? lead.address}
                      </span>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </td>

                  <td className="px-4 py-3">
                    <ConfidenceBar value={lead.confidence} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
