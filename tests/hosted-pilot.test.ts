import test from "node:test";
import assert from "node:assert/strict";
import { hostedPilotErrors } from "../src/hosted-pilot.ts";
import { expectedSchema,schemaMatches } from "../src/schema-readiness.ts";
const valid={
 NODE_ENV:"production",MAIL_DRIVER:"brevo",BREVO_API_KEY:"synthetic-test-key",
 MAIL_FROM_EMAIL:"mail@pilot.invalid",DATABASE_URL:"postgresql://test:pass@db.invalid/projectmail_pilot?sslmode=verify-full",
 MAIL_ENCRYPTION_KEY_BASE64:Buffer.alloc(32,7).toString("base64"),OTP_PEPPER:"different-synthetic-test-pepper-value",
 PROJECTMAIL_ALLOW_EXTERNAL_SENDING:"false",PROJECTMAIL_ENABLE_CONSOLE_AUTH:"false",
 PROJECTMAIL_MTA_EVENTS_ENABLED:"false",PROJECTMAIL_MIGRATION_APPROVED:"false"
};
test("hosted pilot rejects wrong database, insecure TLS and unsafe gates",()=>{
 assert.deepEqual(hostedPilotErrors(valid),[]);
 for(const change of [
  {DATABASE_URL:valid.DATABASE_URL.replace("projectmail_pilot","eshop")},
  {DATABASE_URL:valid.DATABASE_URL.replace("verify-full","disable")},
  {DATABASE_URL:valid.DATABASE_URL+"&sslmode=disable"},
  {MAIL_DRIVER:"smtp"},{PROJECTMAIL_ALLOW_EXTERNAL_SENDING:"true"},
  {PROJECTMAIL_ENABLE_CONSOLE_AUTH:"true"},{PROJECTMAIL_MIGRATION_APPROVED:"true"},
  {BREVO_API_KEY:""},{OTP_PEPPER:valid.MAIL_ENCRYPTION_KEY_BASE64}
 ])assert.ok(hostedPilotErrors({...valid,...change}).length>0);
});
test("schema gate requires every exact migration checksum",async()=>{
 const expected=await expectedSchema();assert.equal(expected.length,9);
 assert.equal(schemaMatches(expected,[...expected].reverse()),true);
 assert.equal(schemaMatches(expected,expected.slice(1)),false);
 assert.equal(schemaMatches(expected,[...expected,{script:"extra.sql",checksum:"x"}]),false);
 assert.equal(schemaMatches(expected,expected.map((e,i)=>i===0?{...e,checksum:"0".repeat(64)}:e)),false);
});

test("hosted console requires an independent key and an exact HTTPS origin",()=>{
 const enabled={...valid,PROJECTMAIL_ENABLE_CONSOLE_AUTH:"true",
   CONSOLE_PUBLIC_ORIGIN:"https://pilot.invalid",RENDER_EXTERNAL_URL:"https://pilot.invalid",
   CONSOLE_MFA_ENCRYPTION_KEY_BASE64:Buffer.alloc(32,9).toString("base64")};
 assert.deepEqual(hostedPilotErrors(enabled),[]);
 for(const change of [
  {CONSOLE_MFA_ENCRYPTION_KEY_BASE64:""},
  {CONSOLE_MFA_ENCRYPTION_KEY_BASE64:valid.MAIL_ENCRYPTION_KEY_BASE64},
  {CONSOLE_PUBLIC_ORIGIN:"http://pilot.invalid",RENDER_EXTERNAL_URL:undefined},
  {CONSOLE_PUBLIC_ORIGIN:"https://pilot.invalid/console"},
  {CONSOLE_PUBLIC_ORIGIN:"https://other.invalid"},
  {PROJECTMAIL_ENABLE_CONSOLE_AUTH:"yes"},
  {PROJECTMAIL_ALLOW_EXTERNAL_SENDING:"true"}
 ])assert.ok(hostedPilotErrors({...enabled,...change}).length>0);
});
