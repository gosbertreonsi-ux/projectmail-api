import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {PostfixLogCorrelator} from "../src/postfix-log-correlator.ts";
import {rfcMessageId} from "../src/mta-security.ts";
test("trusted Postfix cleanup message-id maps to remote SMTP final acceptance",()=>{
 const c=new PostfixLogCorrelator(),id=randomUUID(),mid=rfcMessageId(id,"no-reply@example.org");
 assert.equal(c.parse("Nov 13 mail postfix/cleanup[123]: 123ABCD: message-id="+mid),null);
 const sent=c.parse("Nov 13 mail postfix/smtp[123]: 123ABCD: to=<user@example.net>, relay=mx.example.net[192.0.2.2]:25, delay=1, status=sent (250 2.0.0 accepted)");
 assert.equal(sent?.event.kind,"delivered");
 assert.equal(sent?.event.smtpMessageId,mid);
 assert.equal(sent?.event.messageId,id);
 assert.equal(c.parse("Nov 13 mail postfix/smtp[123]: 123ABCD: relay=mx.example.net, status=sent (250 ok)"),null);
});
test("permanent bounce suppressible; temporary failure never hard-suppressed",()=>{
 const c=new PostfixLogCorrelator(),id=randomUUID(),mid=rfcMessageId(id,"a@example.com");
 c.parse("Nov 13 postfix/cleanup[9]: ABC12345: message-id="+mid);
 const defer=c.parse("Nov 13 postfix/smtp[123]: ABC12345: to=<x@example.net>, relay=mx.example.net, status=deferred (450 4.2.0 unavailable)");
 assert.equal(defer?.event.kind,"deferred");
 const bounce=c.parse("Nov 13 postfix/smtp[123]: ABC12345: to=<x@example.net>, relay=mx.example.net, status=bounced (host mx said: 550 5.1.1 unknown user)");
 assert.equal(bounce?.event.kind,"hard_bounce");
 assert.equal(bounce?.event.diagnosticCode,"5.1.1");
 c.parse("Nov 13 postfix/cleanup[9]: ABC12345: message-id="+mid);
 assert.equal(c.parse("Nov 13 postfix/smtp[12]: ABC12345: to=<x@example.net>, relay=mx.example.net, status=bounced (450 temp)"),null);
});
test("unmapped IDs and local relays are ignored",()=>{
 const c=new PostfixLogCorrelator(),id=randomUUID();
 assert.equal(c.parse("Nov 13 postfix/smtp[9]: ABC12345: to=<x@y.z>, relay=mx, status=sent (250 ok)"),null);
 c.parse("Nov 13 postfix/cleanup[1]: ABC12345: message-id="+rfcMessageId(id,"no-reply@example.com"));
 assert.equal(c.parse("Nov 13 postfix/smtp[9]: ABC12345: to=<x@y.z>, relay=localhost, status=sent (250 ok)"),null);
});
