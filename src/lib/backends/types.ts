import type * as z from "zod/v4";

import type { Emit } from "@/lib/types";

export type BackendId = "api" | "claude-code";

export type BackendUsage = { inputTokens: number; outputTokens: number };

/**
 * A tool as a backend sees it: the progress callback and UI event emission are
 * already bound by `agent.ts`, so a backend only has to call `run(args)`.
 */
export type RunnableTool = {
  name: string;
  description: string;
  schema: z.ZodRawShape;
  run: (args: unknown) => Promise<string>;
};

/**
 * A backend drives the model loop. It knows nothing about lead research: it
 * receives ready-to-call tools, runs the conversation, emits the model's own
 * text/thinking, and reports token usage. Both backends therefore produce an
 * identical event stream.
 */
export type Backend = (params: {
  prompt: string;
  tools: RunnableTool[];
  emit: Emit;
  signal?: AbortSignal;
}) => Promise<BackendUsage>;
