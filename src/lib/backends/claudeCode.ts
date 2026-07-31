/**
 * Backend 2 — the Claude Agent SDK, which drives the local `claude` binary and
 * therefore runs on whatever credentials Claude Code is already logged in with.
 * No ANTHROPIC_API_KEY needed, which makes it the zero-setup path for local
 * development.
 *
 * The agent is locked down to our own tools: built-in file/shell tools are
 * denied, and user/project settings are not loaded, so this never inherits an
 * unrelated CLAUDE.md or touches the filesystem.
 */

import { tmpdir } from "node:os";

import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";

import { MAX_ITERATIONS, SYSTEM_PROMPT } from "@/lib/tools";
import type { Backend } from "@/lib/backends/types";

const SERVER_NAME = "prospector";

/** MCP tools are addressed as `mcp__<server>__<tool>`. */
const qualify = (name: string) => `mcp__${SERVER_NAME}__${name}`;

export const runWithClaudeCode: Backend = async ({ prompt, tools, emit, signal }) => {
  const server = createSdkMcpServer({
    name: SERVER_NAME,
    version: "0.1.0",
    instructions: "Lead-research tools. These are the only tools available for this task.",
    tools: tools.map((spec) =>
      tool(spec.name, spec.description, spec.schema, async (args) => ({
        content: [{ type: "text" as const, text: await spec.run(args) }],
      })),
    ),
  });

  const allowed = new Set(tools.map((t) => qualify(t.name)));

  // The SDK takes a controller, not a signal.
  const controller = new AbortController();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  let inputTokens = 0;
  let outputTokens = 0;

  const stream = query({
    prompt,
    options: {
      systemPrompt: SYSTEM_PROMPT,
      model: process.env.PROSPECTOR_CC_MODEL || "claude-opus-5",
      mcpServers: { [SERVER_NAME]: server },
      // Deliberately NOT listing our tools in `allowedTools`: a bare entry
      // there auto-approves before `canUseTool` runs, which would split the
      // decision across two places. Letting everything fall through to the
      // callback keeps one allowlist.
      disallowedTools: [
        "Bash",
        "Read",
        "Write",
        "Edit",
        "Glob",
        "Grep",
        "WebFetch",
        "WebSearch",
        "Task",
        "NotebookEdit",
        "TodoWrite",
      ],
      canUseTool: async (toolName) =>
        allowed.has(toolName)
          ? { behavior: "allow", updatedInput: {} }
          : {
              behavior: "deny",
              message: `${toolName} is not available. Use only the prospector research tools.`,
            },
      settingSources: [], // Don't inherit the user's or project's Claude Code config.
      cwd: tmpdir(),
      maxTurns: MAX_ITERATIONS,
      includePartialMessages: false,
      abortController: controller,
    },
  });

  for await (const message of stream) {
    if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type === "thinking" && block.thinking.trim()) {
          emit({ type: "thinking", text: block.thinking.trim() });
        } else if (block.type === "text" && block.text.trim()) {
          emit({ type: "text", text: block.text.trim() });
        }
      }
    } else if (message.type === "result") {
      // Take totals from the result message: per-assistant-message usage covers
      // only the final streamed chunk, so summing it wildly under-reports a run.
      for (const model of Object.values(message.modelUsage ?? {})) {
        inputTokens += model.inputTokens + model.cacheReadInputTokens + model.cacheCreationInputTokens;
        outputTokens += model.outputTokens;
      }

      if (message.subtype !== "success") {
        emit({
          type: "error",
          message:
            message.subtype === "error_max_turns"
              ? `Stopped after ${MAX_ITERATIONS} turns.`
              : "The Claude Code run ended early. Check that `claude` is installed and logged in.",
        });
      }
      break;
    }
  }

  return { inputTokens, outputTokens };
};

/** True when the local Claude Code CLI is available to drive. */
export async function claudeCodeAvailable(): Promise<boolean> {
  try {
    const { promises: fs } = await import("node:fs");
    const { join } = await import("node:path");
    const { homedir } = await import("node:os");

    const candidates = [
      process.env.CLAUDE_CODE_PATH,
      join(homedir(), ".local/bin/claude"),
      "/usr/local/bin/claude",
      "/opt/homebrew/bin/claude",
    ].filter((p): p is string => Boolean(p));

    for (const path of candidates) {
      try {
        await fs.access(path);
        return true;
      } catch {
        // Try the next location.
      }
    }
    return false;
  } catch {
    return false;
  }
}
