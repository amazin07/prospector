"use client";

import { useCallback, useRef, useState } from "react";

import type { AgentEvent, Lead, RunStats } from "@/lib/types";

export type TraceItem =
  | { kind: "status"; key: string; text: string }
  | { kind: "thinking"; key: string; text: string }
  | { kind: "text"; key: string; text: string }
  | { kind: "error"; key: string; text: string }
  | {
      kind: "tool";
      key: string;
      name: string;
      input: unknown;
      progress: string[];
      result?: { summary: string; ok: boolean };
    };

/** Splits a raw SSE byte stream into decoded `data:` payloads. */
async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<AgentEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Frames are separated by a blank line; the tail may be a partial frame.
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");

        for (const line of frame.split("\n")) {
          if (!line.startsWith("data:")) continue; // Skip `:` heartbeats.
          try {
            yield JSON.parse(line.slice(5).trim()) as AgentEvent;
          } catch {
            // A malformed frame shouldn't kill the run.
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function useAgentRun() {
  const [running, setRunning] = useState(false);
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [stats, setStats] = useState<RunStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const nextKey = () => `t${++seqRef.current}`;

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
  }, []);

  const run = useCallback(async (prompt: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setTrace([]);
    setLeads([]);
    setStats(null);
    setError(null);

    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const detail = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(detail.error ?? `Request failed with ${res.status}`);
      }

      for await (const event of readEvents(res.body)) {
        switch (event.type) {
          case "status":
            setTrace((t) => [...t, { kind: "status", key: nextKey(), text: event.text }]);
            break;

          case "thinking":
            setTrace((t) => [...t, { kind: "thinking", key: nextKey(), text: event.text }]);
            break;

          case "text":
            setTrace((t) => [...t, { kind: "text", key: nextKey(), text: event.text }]);
            break;

          case "tool_call":
            setTrace((t) => [
              ...t,
              {
                kind: "tool",
                key: event.id,
                name: event.name,
                input: event.input,
                progress: [],
              },
            ]);
            break;

          case "tool_progress":
            setTrace((t) =>
              t.map((item) =>
                item.kind === "tool" && item.key === event.id
                  ? { ...item, progress: [...item.progress, event.text] }
                  : item,
              ),
            );
            break;

          case "tool_result":
            setTrace((t) =>
              t.map((item) =>
                item.kind === "tool" && item.key === event.id
                  ? { ...item, result: { summary: event.summary, ok: event.ok } }
                  : item,
              ),
            );
            break;

          case "leads":
            setLeads((current) => {
              const byId = new Map(current.map((l) => [l.id, l]));
              for (const lead of event.leads) byId.set(lead.id, lead);
              return [...byId.values()];
            });
            break;

          case "done":
            setStats(event.stats);
            break;

          case "error":
            setError(event.message);
            setTrace((t) => [...t, { kind: "error", key: nextKey(), text: event.message }]);
            break;
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // User cancelled.
      const message = err instanceof Error ? err.message : "Something went wrong.";
      setError(message);
      setTrace((t) => [...t, { kind: "error", key: nextKey(), text: message }]);
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }, []);

  return { running, trace, leads, stats, error, run, stop };
}
