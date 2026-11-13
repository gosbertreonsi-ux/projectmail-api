import test from "node:test";
import assert from "node:assert/strict";
import { fromBase32, toBase32, newTotpSecret, totpCode, matchTotpCounter, provisionTotpUri } from "../src/console-mfa.ts";
test("RFC 6238 SHA1 8-digit TOTP known vectors",()=>{
  const s=toBase32(Buffer.from("12345678901234567890","ascii"));
  assert.equal(totpCode(s,Math.floor(59/30),8),"94287082");
  assert.equal(totpCode(s,Math.floor(1111111109/30),8),"07081804");
  assert.equal(totpCode(s,Math.floor(1111111111/30),8),"14050471");
});
test("TOTP secret round trip, unique 160-bit secrets",()=>{
  const a=newTotpSecret(),b=newTotpSecret();
  assert.equal(a.length,32);
  assert.notEqual(a,b);
  assert.equal(fromBase32(a).length,20);
  assert.equal(toBase32(fromBase32(a)),a);
});
test("TOTP allows +/- one step but not replay",()=>{
  const s=newTotpSecret(),time=1_700_000_000_000;
  const counter=Math.floor(time/30_000);
  const code=totpCode(s,counter);
  assert.equal(matchTotpCounter(s,code,time),counter);
  assert.equal(matchTotpCounter(s,code,time,counter),null);
  assert.equal(matchTotpCounter(s,code,time+30_000),counter);
  assert.equal(matchTotpCounter(s,code,time+60_000),null);
  assert.equal(matchTotpCounter(s,"0000aa",time),null);
});
test("provision URL has correct issuer and 30-second period",()=>{
 const uri=provisionTotpUri(newTotpSecret(),"a@sample.org");
 assert.ok(uri.startsWith("otpauth://totp/ProjectMail%3Aa%40sample.org?"));
 assert.ok(uri.includes("&period=30"));
});
