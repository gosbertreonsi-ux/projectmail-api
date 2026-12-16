import assert from "node:assert/strict";
import test from "node:test";
import { assertBrevoResponse, classifySmtpError, assertSmtpSender, TransientRejected, PermanentRejected, AmbiguousDelivery } from "../src/delivery-policy.ts";

test("Brevo retries explicit rate limits but not uncertain acceptance", () => {
  assert.doesNotThrow(() => assertBrevoResponse(201));
  assert.throws(() => assertBrevoResponse(429), TransientRejected);
  for (const status of [200, 302, 408, 409, 500, 502, 503, 504]) {
    assert.throws(() => assertBrevoResponse(status), AmbiguousDelivery);
  }
  for (const status of [400, 401, 403, 422]) {
    assert.throws(() => assertBrevoResponse(status), PermanentRejected);
  }
});

test("SMTP classification preserves only explicit rejection codes and sanitizes errors", () => {
  const temporary = classifySmtpError({responseCode: 450, message: "private recipient@example.com"});
  assert.ok(temporary instanceof TransientRejected);
  assert.equal(temporary.message, "SMTP temporary rejection 450");
  assert.ok(classifySmtpError({responseCode: 550}) instanceof PermanentRejected);
  for (const error of [null, new Error("socket timeout"), {responseCode:"450"}, {responseCode:450.5}]) {
    assert.ok(classifySmtpError(error) instanceof AmbiguousDelivery);
  }
});

test("SMTP pilot requires the authenticated sender identity", () => {
  assert.doesNotThrow(() => assertSmtpSender("MAIL@example.org", "mail@example.org"));
  assert.throws(() => assertSmtpSender("other@example.org", "mail@example.org"), PermanentRejected);
});
