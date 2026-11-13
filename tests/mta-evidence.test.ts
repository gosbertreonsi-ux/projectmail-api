import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { parseEvidenceBatch,parseTrustedPostfixLine,evidenceEvent,validateMessageId } from "../src/mta-evidence.ts";
import { rfcMessageId } from "../src/mta-security.ts";
test("accepts sanitized cleanup and remote status; never stores original log line",()=>{
 const id=randomUUID(),messageId=rfcMessageId(id,"no-reply@example.org");
 const a=parseTrustedPostfixLine("Nov 13 host postfix/cleanup[56]: 1ABCDEF: message-id="+messageId,10);
 const b=parseTrustedPostfixLine("Nov 13 host postfix/smtp[78]: 1ABCDEF: to=<person@external.tld>, relay=mx.external.tld[192.0.2.7]:25, status=bounced (host: 550 5.1.1 unknown)",11);
 assert.deepEqual(a,{sequence:10,kind:"cleanup",queueId:"1ABCDEF",smtpMessageId:messageId});
 assert.deepEqual(b,{sequence:11,kind:"remote",queueId:"1ABCDEF",result:"bounced",diagnosticCode:"5.1.1"});
 assert.ok(!JSON.stringify(b).includes("person@"));
 const parsed=parseEvidenceBatch(Buffer.from(JSON.stringify({sourceId:"serverone",entries:[a,b]})));
 assert.equal(parsed.entries.length,2);
 assert.equal(validateMessageId(messageId),id);
});
test("ignores unverified bounce, local relay, malformed ID",()=>{
 assert.equal(parseTrustedPostfixLine("postfix/smtp[1]: 1ABCDEF: relay=mx.test, status=bounced (450 temporary)",1),null);
 assert.equal(parseTrustedPostfixLine("postfix/smtp[1]: 1ABCDEF: relay=localhost, status=sent (250 accepted)",2),null);
 assert.equal(parseTrustedPostfixLine("postfix/cleanup[1]: 1ABCDEF: message-id=<external@unknown.tld>",1),null);
});
test("replay and injection shapes fail closed",()=>{
 const id=randomUUID(),mid=rfcMessageId(id,"no-reply@example.org");
 const entry={sequence:5,kind:"cleanup",queueId:"AABBCDD",smtpMessageId:mid};
 assert.throws(()=>parseEvidenceBatch(Buffer.from(JSON.stringify({sourceId:"first",entries:[entry,entry]}))));
 assert.throws(()=>parseEvidenceBatch(Buffer.from(JSON.stringify({sourceId:"agent1",entries:[{...entry,to:"foo@bar.com"}]}))));
 assert.throws(()=>parseEvidenceBatch(Buffer.from(JSON.stringify({sourceId:"agent1",entries:[{sequence:5,kind:"remote",queueId:"AABBCDD",result:"bounced",diagnosticCode:"4.4.1"}]}))));
 assert.equal(evidenceEvent("agent1","sourceone",1,id,mid,"sent").kind,"delivered");
});
