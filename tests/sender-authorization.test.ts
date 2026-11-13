import assert from "node:assert/strict";
import test from "node:test";
import { authorizeSender, SenderAuthorizationError } from "../src/sender-authorization.ts";

const internal = {
  accountStatus:"internal" as const, configuredEmail:null, defaultInternalEmail:"no-reply@example.org",
  verifiedDomains:[] as string[], allowExternalSending:false
};
const external = {
  accountStatus:"approved" as const, configuredEmail:"hello@customer.com", defaultInternalEmail:"no-reply@platform.com",
  verifiedDomains:["customer.com"], allowExternalSending:true
};

test("existing internal sender works with no extra domain setup",()=>{
  assert.equal(authorizeSender(internal),"no-reply@example.org");
});
test("approved external sender needs operator's explicit enable gate",()=>{
  assert.throws(()=>authorizeSender({...external,allowExternalSending:false}), (e:unknown)=>e instanceof SenderAuthorizationError && e.reason==="external_disabled");
});
test("approved external sender must have a project-specific From address",()=>{
  assert.throws(()=>authorizeSender({...external,configuredEmail:null}),/not authorized/);
});
test("external sender uses only the exact verified domain",()=>{
  assert.equal(authorizeSender(external),"hello@customer.com");
  assert.throws(()=>authorizeSender({...external,verifiedDomains:["another.com"]}),/not authorized/);
  assert.throws(()=>authorizeSender({...external,configuredEmail:"hello@sub.customer.com"}),/not authorized/);
  assert.throws(()=>authorizeSender({...external,configuredEmail:"spoof@platform.com"}),/not authorized/);
});
test("pending review and suspended accounts cannot send",()=>{
  for(const accountStatus of ["pending_review","suspended"] as const) {
    assert.throws(()=>authorizeSender({...external,accountStatus}),/not authorized/);
  }
});
test("malformed external sender addresses are rejected",()=>{
  for(const configuredEmail of ["mailto:hello@customer.com","hello@localhost","bad@example.com/path","not-an-email"])
    assert.throws(()=>authorizeSender({...external,configuredEmail}));
});
