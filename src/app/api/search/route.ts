import { resolveBackend, runAgent } from "@/lib/agent";
import type { AgentEvent } from "@/lib/types";

// The agent uses node:dns for MX checks and fetches arbitrary third-party
// hosts, so it needs the Node runtime rather than Edge.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request): Promise<Response> {
  let prompt: string;
  try {
    const body = (await req.json()) as { prompt?: unknown };
    prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  } catch {
    return Response.json({ error: "Body must be JSON with a `prompt` field." }, { status: 400 });
  }

  if (!prompt) {
    return Response.json({ error: "Describe who you're looking for." }, { status: 400 });
  }
  if (prompt.length > 4000) {
    return Response.json({ error: "That prompt is too long (max 4000 chars)." }, { status: 400 });
  }

  // Fail loudly before opening a stream, so a misconfigured install shows a
  // real error instead of an empty run.
  const backend = await resolveBackend();
  if ("error" in backend) {
    return Response.json({ error: backend.error }, { status: 503 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;

      const send = (event: AgentEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true; // Client hung up mid-write.
        }
      };

      // Some proxies buffer SSE until they see a few KB; this flushes early.
      controller.enqueue(encoder.encode(`: prospector stream open\n\n`));

      const heartbeat = setInterval(() => {
        if (!closed) {
          try {
            controller.enqueue(encoder.encode(`: ping\n\n`));
          } catch {
            closed = true;
          }
        }
      }, 15_000);

      try {
        const { stats } = await runAgent(prompt, send, req.signal);
        send({ type: "done", stats });
      } catch (err) {
        if (req.signal.aborted) return; // User cancelled; nothing to report.
        send({
          type: "error",
          message: err instanceof Error ? err.message : "The run failed unexpectedly.",
        });
      } finally {
        clearInterval(heartbeat);
        closed = true;
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
