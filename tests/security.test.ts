import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {freshId,randomProjectKey,keyHash,maskedEmail,fingerprint,seal,unseal,issueCode,codeHash,equalDigest,requestHash} from "../src/security.ts";
const k=randomBytes(32).toString("base64"),secret=randomBytes(32).toString("hex");
test("projects have unique high-entropy keys; only hashes need storage",()=>{
  const a=randomProjectKey(),b=randomProjectKey();
  assert.notEqual(a,b);assert.ok(a.startsWith("pmk_"));assert.equal(keyHash(a).length,64);
});
test("payloads are AES-GCM encrypted; tampering fails",()=>{
  const payload=JSON.stringify({to:"a@example.org",text:"12345678"});
  const cipher=seal(payload,k);assert.ok(!cipher.includes("12345678"));assert.equal(unseal(cipher,k),payload);
  assert.throws(()=>unseal(cipher.slice(0,-1)+"!",k));
});
test("OTP is eight digits and bound to challenge, recipient and purpose",()=>{
  const code=issueCode(),id=freshId(),e=fingerprint(secret,"USER@Example.org");
  assert.match(code,/^\d{8}$/);assert.equal(e,fingerprint(secret,"user@example.org"));
  const dig=codeHash(secret,id,e,"email_verification",code);
  assert.ok(equalDigest(dig,codeHash(secret,id,e,"email_verification",code)));
  assert.ok(!equalDigest(dig,codeHash(secret,freshId(),e,"email_verification",code)));
  assert.ok(!equalDigest(dig,codeHash(secret,id,e,"password_reset",code)));
});
test("idempotency content comparison and email masking",()=>{
  assert.equal(requestHash(secret,{a:1}),requestHash(secret,{a:1}));
  assert.notEqual(requestHash(secret,{a:1}),requestHash(secret,{a:2}));
  assert.equal(maskedEmail("Alice@Example.ORG"),"a***@example.org");
});
