import test from "node:test";
import assert from "node:assert/strict";
import {parseTrustedFeedback,feedbackEventKey} from "../src/delivery-feedback.ts";
const e={eventId:"postfix-queue-20261113-accepted-01",messageId:"ecf3adca-96b6-4231-b029-277d3d4bdb19",kind:"hard_bounce"};
test("accepts strictly limited trusted MTA feedback without recipient addresses",()=>{
 const records=parseTrustedFeedback({events:[e]});
 assert.equal(records[0].kind,"hard_bounce");
 assert.equal(feedbackEventKey(e.eventId).length,64);
 assert.equal(feedbackEventKey(e.eventId),feedbackEventKey(e.eventId));
});
test("rejects unknown status, user-supplied address and raw untrusted DSN",()=>{
 assert.throws(()=>parseTrustedFeedback({events:[{...e,kind:"delivered"}]}));
 assert.throws(()=>parseTrustedFeedback({events:[{...e,to:"victim@example.org"}]}));
 assert.throws(()=>parseTrustedFeedback({events:[{...e,kind:"complaint",messageId:"bad"}]}));
 assert.throws(()=>parseTrustedFeedback({events:Array.from({length:201},()=>e)}));
 assert.throws(()=>feedbackEventKey("../path traversal"));
});
