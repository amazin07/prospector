/**
 * Email verification, free tier.
 *
 * Syntax + MX + role/disposable classification is everything you can check
 * without either an SMTP handshake (which most providers now tarpit or lie
 * about) or a paid verification API. It reliably catches typo'd domains and
 * dead companies; it cannot prove a specific mailbox exists.
 */

import { promises as dns } from "node:dns";

import { domainOfEmail, isDisposable, isRoleAccount } from "@/lib/extract";
import type { EmailStatus } from "@/lib/types";

const SYNTAX = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,24}$/;

const mxCache = new Map<string, boolean>();

async function hasMx(domain: string): Promise<boolean> {
  const cached = mxCache.get(domain);
  if (cached !== undefined) return cached;

  let ok = false;
  try {
    const records = await dns.resolveMx(domain);
    ok = records.length > 0;
  } catch {
    // Some domains accept mail on the A record with no MX. Check as a fallback.
    try {
      const addresses = await dns.resolve4(domain);
      ok = addresses.length > 0;
    } catch {
      ok = false;
    }
  }

  mxCache.set(domain, ok);
  return ok;
}

export type VerifiedEmail = {
  email: string;
  status: EmailStatus;
  /** 0-100. Deliverability likelihood, not a guarantee. */
  confidence: number;
  reason: string;
};

export async function verifyEmail(email: string): Promise<VerifiedEmail> {
  const address = email.trim().toLowerCase();

  if (!SYNTAX.test(address)) {
    return { email: address, status: "malformed", confidence: 0, reason: "Not a valid address" };
  }

  const domain = domainOfEmail(address);

  if (isDisposable(address)) {
    return {
      email: address,
      status: "disposable",
      confidence: 5,
      reason: `${domain} is a known disposable-mail provider`,
    };
  }

  if (!(await hasMx(domain))) {
    return {
      email: address,
      status: "mx_invalid",
      confidence: 5,
      reason: `${domain} has no MX or A record — mail to it will bounce`,
    };
  }

  if (isRoleAccount(address)) {
    return {
      email: address,
      status: "role_account",
      confidence: 65,
      reason: `${domain} accepts mail; this is a shared inbox, not a person`,
    };
  }

  return {
    email: address,
    status: "mx_valid",
    confidence: 80,
    reason: `${domain} accepts mail and this looks like a personal mailbox`,
  };
}

export async function verifyEmails(emails: string[]): Promise<VerifiedEmail[]> {
  return Promise.all(emails.slice(0, 25).map(verifyEmail));
}
