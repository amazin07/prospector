import { runWithApi } from "@/lib/backends/api";
import { claudeCodeAvailable, runWithClaudeCode } from "@/lib/backends/claudeCode";
import type { Backend, BackendId, RunnableTool } from "@/lib/backends/types";
import { LeadStore } from "@/lib/leadStore";
import { buildToolSpecs, type ToolSpec } from "@/lib/tools";
import type { Emit, Lead, RunStats } from "@/lib/types";

export type BackendChoice = { id: BackendId; run: Backend; reason: string };

/**
 * Picks how to talk to Claude. An API key wins when present because it is the
 * deployable path; otherwise we drive the user's local Claude Code login, which
 * needs no key at all.
 */
export async function resolveBackend(): Promise<BackendChoice | { error: string }> {
  const forced = process.env.PROSPECTOR_BACKEND;

  if (forced === "api" || (!forced && process.env.ANTHROPIC_API_KEY)) {
    if (!process.env.ANTHROPIC_API_KEY) {
      return { error: "PROSPECTOR_BACKEND=api was set but ANTHROPIC_API_KEY is missing." };
    }
    return { id: "api", run: runWithApi, reason: "using ANTHROPIC_API_KEY" };
  }

  if (forced === "claude-code" || !forced) {
    if (await claudeCodeAvailable()) {
      return { id: "claude-code", run: runWithClaudeCode, reason: "using your Claude Code login" };
    }
    if (forced === "claude-code") {
      return { error: "PROSPECTOR_BACKEND=claude-code was set but the `claude` CLI was not found." };
    }
  }

  return {
    error:
      "No credentials found. Either add ANTHROPIC_API_KEY to .env.local, or install Claude Code (claude.ai/code) and log in — this app can run on either.",
  };
}

/**
 * Binds each tool's progress callback and wraps it so the UI sees the call
 * start, its progress lines, and its outcome. Doing this here rather than in a
 * backend keeps the two backends' event streams identical.
 */
function bindTools(
  specs: ToolSpec[],
  emit: Emit,
  onCall: () => void,
): RunnableTool[] {
  let counter = 0;

  return specs.map((spec) => ({
    name: spec.name,
    description: spec.description,
    schema: spec.schema,
    run: async (args: unknown) => {
      const id = `call_${++counter}`;
      let latest = "";

      onCall();
      emit({ type: "tool_call", id, name: spec.name, input: args });

      const progress = (text: string) => {
        latest = text;
        emit({ type: "tool_progress", id, text });
      };

      try {
        const result = await spec.run(args as never, { progress });
        // Short plain-text returns are already human-readable summaries;
        // anything else falls back to the last progress line.
        const short = result.length < 200 && !result.startsWith("{");
        emit({
          type: "tool_result",
          id,
          name: spec.name,
          summary: short ? result : latest || "done",
          ok: true,
        });
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        emit({ type: "tool_result", id, name: spec.name, summary: message, ok: false });
        throw err; // The backend formats this for the model.
      }
    },
  }));
}

export type RunResult = { stats: RunStats; leads: Lead[] };

export async function runAgent(
  prompt: string,
  emit: Emit,
  signal?: AbortSignal,
): Promise<RunResult> {
  const startedAt = Date.now();

  const backend = await resolveBackend();
  if ("error" in backend) throw new Error(backend.error);

  const store = new LeadStore();
  let toolCalls = 0;
  const tools = bindTools(buildToolSpecs(emit, store), emit, () => {
    toolCalls++;
  });

  emit({ type: "status", text: `Planning the search — ${backend.reason}` });

  const usage = await backend.run({ prompt, tools, emit, signal });

  const leads = store.all();
  return {
    leads,
    stats: {
      leads: leads.length,
      withEmail: leads.filter((l) => l.email).length,
      withPhone: leads.filter((l) => l.phone).length,
      toolCalls,
      elapsedMs: Date.now() - startedAt,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
    },
  };
}
