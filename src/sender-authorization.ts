import { z } from "zod";
import { normalizeSenderDomain } from "./domain-verification.js";

export type AccountStatus = "internal" | "pending_review" | "approved" | "suspended";

export class SenderAuthorizationError extends Error {
  readonly reason: "account_blocked" | "external_disabled" | "sender_missing" | "domain_not_verified";
  constructor(reason: "account_blocked" | "external_disabled" | "sender_missing" | "domain_not_verified") {
    super("Sender is not authorized");
    this.reason = reason;
  }
}

/**
 * Authorize a fixed sender address provisioned by an operator.
 * Never allow arbitrary From addresses in a customer's message request.
 *
 * Internal apps retain the original global sender until manually configured.
 * External accounts cannot send until the operator enables the explicit gate
 * and verifies exact-domain ownership.
 */
export function authorizeSender(input: {
  accountStatus: AccountStatus;
  configuredEmail: string | null;
  defaultInternalEmail: string;
  verifiedDomains: readonly string[];
  allowExternalSending: boolean;
}): string {
  if (input.accountStatus !== "internal" && input.accountStatus !== "approved") {
    throw new SenderAuthorizationError("account_blocked");
  }
  if (input.accountStatus === "internal") {
    const sender = input.configuredEmail || input.defaultInternalEmail;
    return z.email().max(254).parse(sender);
  }
  if (!input.allowExternalSending) throw new SenderAuthorizationError("external_disabled");
  if (!input.configuredEmail) throw new SenderAuthorizationError("sender_missing");
  const email = z.email().max(254).parse(input.configuredEmail.trim().toLowerCase());
  const domain = normalizeSenderDomain(email.split("@").at(-1) ?? "");
  if (!input.verifiedDomains.some(value => value.toLowerCase() === domain)) {
    throw new SenderAuthorizationError("domain_not_verified");
  }
  return email;
}
