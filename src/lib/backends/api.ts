/**
 * Backend 1 — the Claude API directly, via the official SDK's tool runner.
 * Requires ANTHROPIC_API_KEY (or an `ant auth login` profile). This is the path
 * you deploy.
 */

import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";

import { MAX_ITERATIONS, SYSTEM_PROMPT } from "@/lib/tools";
import type { Backend } from "@/lib/backends/types";

export const MODEL = "claude-opus-5";

export const runWithApi: Backend = async ({ prompt, tools, emit, signal }) => {
  const client = new Anthropic();

  const runner = client.beta.messages.toolRunner(
    {
      model: MODEL,
      max_tokens: 16_000,
      system: SYSTEM_PROMPT,
      // Adaptive thinking is on by default for this model; opting into
      // summaries lets the UI show why the agent chose a given angle.
      thinking: { type: "adaptive", display: "summarized" },
      max_iterations: MAX_ITERATIONS,
      messages: [{ role: "user", content: prompt }],
      tools: tools.map((spec) =>
        betaZodTool({
          name: spec.name,
          description: spec.description,
          inputSchema: z.object(spec.schema),
          run: (args) => spec.run(args),
        }),
      ),
    },
    { signal },
  );

  let inputTokens = 0;
  let outputTokens = 0;

  for await (const message of runner) {
    // input_tokens counts only the uncached remainder, so cached prefixes have
    // to be added back for the figure to mean "prompt size".
    inputTokens +=
      (message.usage.input_tokens ?? 0) +
      (message.usage.cache_read_input_tokens ?? 0) +
      (message.usage.cache_creation_input_tokens ?? 0);
    outputTokens += message.usage.output_tokens ?? 0;

    for (const block of message.content) {
      if (block.type === "thinking" && block.thinking.trim()) {
        emit({ type: "thinking", text: block.thinking.trim() });
      } else if (block.type === "text" && block.text.trim()) {
        emit({ type: "text", text: block.text.trim() });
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

  return { inputTokens, outputTokens };
};
