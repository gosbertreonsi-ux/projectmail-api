// Only explicit negative acknowledgements are eligible for automatic retry.
export class TransientRejected extends Error {}
export class PermanentRejected extends Error {}
export class AmbiguousDelivery extends Error {}

export function assertBrevoResponse(status: number): void {
  if (status === 201) return;
  if (status === 429) throw new TransientRejected("Provider rate limit: HTTP 429");
  // A server failure, timeout or conflicting request may occur after acceptance.
  // Without an upstream idempotency guarantee, never replay that message blindly.
  if (status === 408 || status === 409 || status >= 500 || status < 400) {
    throw new AmbiguousDelivery("Provider acceptance uncertain");
  }
  throw new PermanentRejected("Provider rejected request: HTTP " + status);
}

export function classifySmtpError(error: unknown): Error {
  if (error instanceof PermanentRejected || error instanceof TransientRejected) return error;
  const status = (error as {responseCode?: unknown} | null)?.responseCode;
  if (typeof status === "number" && Number.isInteger(status)) {
    if (status >= 400 && status < 500) return new TransientRejected("SMTP temporary rejection " + status);
    if (status >= 500 && status < 600) return new PermanentRejected("SMTP permanent rejection " + status);
  }
  return new AmbiguousDelivery("SMTP acceptance uncertain");
}

export function assertSmtpSender(from: string, username: string): void {
  if (from.trim().toLowerCase() !== username.trim().toLowerCase()) {
    throw new PermanentRejected("SMTP sender does not match authenticated account");
  }
}
