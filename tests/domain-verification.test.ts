import assert from "node:assert/strict";
import test from "node:test";
import {normalizeSenderDomain,challengeName,newDomainProof,isMatchingProof,hasVerifiedDnsProof} from "../src/domain-verification.ts";

test("normalizes valid public sender domains",()=>{
  assert.equal(normalizeSenderDomain("  Mail.Example.COM.  "),"mail.example.com");
  assert.equal(challengeName("example.org"),"_projectmail-verification.example.org");
});
test("rejects IPs, schemes, and non-public names",()=>{
  for(const value of ["127.0.0.1","localhost","internal.local","http://example.org","a..example.org","example.org/a","example.invalid"]){
    assert.throws(()=>normalizeSenderDomain(value),undefined,value);
  }
});
test("generates unique domain proof; records only its digest",()=>{
  const a=newDomainProof("example.org"),b=newDomainProof("example.org");
  assert.notEqual(a.txtValue,b.txtValue);
  assert.match(a.tokenHash,/^[a-f0-9]{64}$/);
  assert.equal(isMatchingProof(a.tokenHash,[[a.txtValue]]),true);
  assert.equal(isMatchingProof(a.tokenHash,[[b.txtValue]]),false);
});
test("handles split DNS TXT segments",async()=>{
  const a=newDomainProof("example.com");
  const ok=await hasVerifiedDnsProof("example.com",a.tokenHash,async host=>{
    assert.equal(host,"_projectmail-verification.example.com");
    return [[a.txtValue.slice(0,10),a.txtValue.slice(10)]];
  });
  assert.equal(ok,true);
});
test("never verifies if DNS lookup fails",async()=>{
  const a=newDomainProof("example.com");
  assert.equal(await hasVerifiedDnsProof("example.com",a.tokenHash,async()=>{throw Error("ENOTFOUND")}),false);
});
