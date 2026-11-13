import assert from "node:assert/strict";
import test from "node:test";
import {
  hashConsolePassword,verifyConsolePassword,newConsoleSessionToken,
  hashConsoleToken,validateSessionToken,normalizeConsoleEmail,validateConsolePassword
} from "../src/console-crypto.ts";
test("scrypt stores salt+digest not password, roundtrip succeeds", async()=>{
  const pass="Long!Unique-Passphrase-2026";
  const hash=await hashConsolePassword(pass);
  assert.ok(hash.startsWith("scrypt_v1$"));
  assert.ok(!hash.includes(pass));
  assert.equal(await verifyConsolePassword(pass,hash),true);
  assert.equal(await verifyConsolePassword("wrong-Long!Unique-Passphrase-2026",hash),false);
});
test("same password uses independent random salt",async()=>{
  const pass="One-more-long-test-password!";
  const a=await hashConsolePassword(pass);
  const b=await hashConsolePassword(pass);
  assert.notEqual(a,b);
  assert.equal(await verifyConsolePassword(pass,b),true);
});
test("rejects weak or huge passwords",()=>{
  assert.throws(()=>validateConsolePassword("123"));
  assert.throws(()=>validateConsolePassword("x".repeat(257)));
});
test("malformed password hashes cannot authenticate",async()=>{
  assert.equal(await verifyConsolePassword("valid-length-password","scrypt_v1$bad$malformed"),false);
  assert.equal(await verifyConsolePassword("valid-length-password","invalid"),false);
});
test("session tokens have entropy, shape, revocation digest",()=>{
  const a=newConsoleSessionToken(),b=newConsoleSessionToken();
  assert.ok(validateSessionToken(a));
  assert.notEqual(a,b);
  assert.equal(hashConsoleToken(a).length,64);
  assert.notEqual(hashConsoleToken(a),hashConsoleToken(b));
  assert.ok(!validateSessionToken("pmk_wrong"));
  assert.ok(!validateSessionToken("pcs_short"));
});
test("emails normalize and reject bad inputs",()=>{
  assert.equal(normalizeConsoleEmail("  OWNER@EXAMPLE.ORG  "),"owner@example.org");
  assert.throws(()=>normalizeConsoleEmail("user@localhost"));
});
