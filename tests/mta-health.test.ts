import test from "node:test";
import assert from "node:assert/strict";
import {operationalWarnings,type MtaHealth} from "../src/mta-health.ts";
const healthy:MtaHealth={
 pending:0,needsReview:0,oldestPendingSeconds:null,lastEvidenceAt:null,
 unknownMessages24h:0,remoteAccepted24h:0,hardBounces24h:0
};
test("healthy, quiet mail system does not generate false alert",()=>{
 assert.deepEqual(operationalWarnings(healthy),[]);
});
test("stalled evidence, review queue and ambiguous submission are visible",()=>{
 assert.deepEqual(operationalWarnings({...healthy,pending:2,needsReview:1,
   oldestPendingSeconds:901,unknownMessages24h:1}),
   ["MTA_EVIDENCE_NEEDS_REVIEW","MTA_EVIDENCE_BACKLOG_OVER_10_MINUTES",
    "AMBIGUOUS_QUEUE_MESSAGES"]);
});
