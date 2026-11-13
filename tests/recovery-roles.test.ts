import test from "node:test";
import assert from "node:assert/strict";
import {createRecoveryCodes,isRecoveryCode,recoveryCodeHash,RECOVERY_CODE_COUNT} from "../src/console-recovery.ts";
import {canInvite,canReadAudit,canViewEvents} from "../src/console-roles.ts";

test("recovery codes have independent cryptographic entropy and only hash is persisted",()=>{
 const a=createRecoveryCodes(),b=createRecoveryCodes();
 assert.equal(a.length,RECOVERY_CODE_COUNT);
 assert.equal(new Set(a).size,a.length);
 assert.ok(a.every(isRecoveryCode));
 assert.notDeepEqual(a,b);
 assert.equal(recoveryCodeHash(a[0]).length,64);
 assert.notEqual(recoveryCodeHash(a[0]),recoveryCodeHash(a[1]));
 assert.ok(!recoveryCodeHash(a[0]).includes(a[0]));
});
test("recovery codes reject malformed and weak input",()=>{
 assert.equal(isRecoveryCode("pmr_abcdef"),false);
 assert.equal(isRecoveryCode("pmr_"+"a".repeat(40)),true);
 assert.equal(isRecoveryCode("pmr_"+"A".repeat(40)),false);
 assert.throws(()=>recoveryCodeHash("code"));
 assert.throws(()=>createRecoveryCodes(21));
});
test("only owner/admin can invite, admin cannot escalate roles",()=>{
 assert.equal(canInvite("owner","owner"),true);
 assert.equal(canInvite("admin","developer"),true);
 assert.equal(canInvite("admin","admin"),false);
 assert.equal(canInvite("viewer","viewer"),false);
 assert.equal(canInvite("billing","owner"),false);
 assert.equal(canReadAudit("owner"),true);
 assert.equal(canReadAudit("developer"),false);
 assert.equal(canViewEvents("viewer"),true);
});
