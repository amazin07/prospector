export type EmailStatus =
  | "unverified"
  | "mx_valid"
  | "mx_invalid"
  | "role_account"
  | "disposable"
  | "malformed";

export type Lead = {
  id: string;
  company: string;
  website?: string;
  domain?: string;
  contactName?: string;
  title?: string;
  email?: string;
  emailStatus: EmailStatus;
  /** Where the email came from: "mailto" (a real link), "page" (regex on page text), "pattern" (guessed). */
  emailSource?: "mailto" | "page" | "pattern";
  phone?: string;
  address?: string;
  city?: string;
  country?: string;
  linkedin?: string;
  category?: string;
  /** Which tool surfaced this lead, e.g. "openstreetmap", "web_search". */
  source: string;
  notes?: string;
  /** 0-100. Reflects how much corroborating signal we found, not a guarantee. */
  confidence: number;
};

/** Everything the server streams to the browser over SSE. */
export type AgentEvent =
  | { type: "status"; text: string }
  | { type: "thinking"; text: string }
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_progress"; id: string; text: string }
  | { type: "tool_result"; id: string; name: string; summary: string; ok: boolean }
  | { type: "leads"; leads: Lead[] }
  | { type: "done"; stats: RunStats }
  | { type: "error"; message: string };

export type RunStats = {
  leads: number;
  withEmail: number;
  withPhone: number;
  toolCalls: number;
  elapsedMs: number;
  inputTokens: number;
  outputTokens: number;
};

export type Emit = (event: AgentEvent) => void;
