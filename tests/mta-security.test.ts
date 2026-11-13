import test from "node:test";
import assert from "node:assert/strict";
import {mtaSignature,verifySignedMtaRequest,parseMtaEvents,rfcMessageId,mtaEventKey} from "../src/mta-security.ts";
import { randomBytes, randomUUID } from "node:crypto";
const secret="not-the-production-mta-secret-over-32bytes";
function fixture(){
 const id=randomUUID();
 const payload=Buffer.from(JSON.stringify({events:[{
  eventId:"postfix-20261113-unique-0001",messageId:id,
  smtpMessageId:rfcMessageId(id,"no-reply@example.org"),kind:"hard_bounce",diagnosticCode:"5.1.1"
 }]}));
 return {id,payload};
}
test("signed MTA body authenticates raw content",()=>{
 const {payload}=fixture();const now=1_700_000_000_000;
 const timestamp=String(Math.floor(now/1000)),nonce=randomBytes(32).toString("hex");
 const signature=mtaSignature(secret,timestamp,nonce,payload);
 const verify=()=>verifySignedMtaRequest({raw:payload,agentId:"trusted-agent",
  timestamp,nonce,signature,secret,expectedAgent:"trusted-agent",nowMs:now});
 assert.equal(verify().events[0].kind,"hard_bounce");
 assert.notEqual(mtaEventKey("agent1","event0001"),mtaEventKey("agent2","event0001"));
 assert.throws(()=>verifySignedMtaRequest({raw:Buffer.concat([payload,Buffer.from(" ")]),
  agentId:"trusted-agent",timestamp,nonce,signature,secret,expectedAgent:"trusted-agent",nowMs:now}));
 assert.throws(()=>verifySignedMtaRequest({raw:payload,agentId:"wrong-agent",
  timestamp,nonce,signature,secret,expectedAgent:"trusted-agent",nowMs:now}));
 assert.throws(()=>verifySignedMtaRequest({raw:payload,agentId:"trusted-agent",
  timestamp,nonce,signature,secret,expectedAgent:"trusted-agent",nowMs:now+301000}));
});
test("refuse forged SMTP ID, delivered status from unsent batch or unknown fields",()=>{
 const {payload}=fixture();
 const obj=JSON.parse(payload.toString());
 obj.events[0].smtpMessageId="<pm.00000000-0000-4000-8000-000000000000@example.org>";
 assert.throws(()=>parseMtaEvents(Buffer.from(JSON.stringify(obj))));
 obj.events[0].smtpMessageId=JSON.parse(payload.toString()).events[0].smtpMessageId;
 obj.events[0].to="victim@example.org";
 assert.throws(()=>parseMtaEvents(Buffer.from(JSON.stringify(obj))));
});
