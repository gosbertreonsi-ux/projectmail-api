import assert from "node:assert/strict";
import test from "node:test";
import {readSelfHostedSmtpSettings} from "../src/selfhosted-smtp.ts";
const valid={SMTP_HOST:"mailserver",SMTP_PORT:"587",SMTP_USER:"no-reply@example.com",SMTP_PASSWORD:"strong-unique-private-password-here",SMTP_TLS_SERVERNAME:"mail.example.com",MAIL_FROM_EMAIL:"no-reply@example.com"};
test("accepts authenticated verified STARTTLS",()=>{
 const c=readSelfHostedSmtpSettings(valid);
 assert.equal(c.port,587);
 assert.equal(c.tlsServername,"mail.example.com");
});
test("refuses empty SMTP password",()=>assert.throws(()=>readSelfHostedSmtpSettings({...valid,SMTP_PASSWORD:""}),/SMTP_PASSWORD/));
test("refuses direct MX port 25",()=>assert.throws(()=>readSelfHostedSmtpSettings({...valid,SMTP_PORT:"25"}),/587/));
test("refuses TLS verification bypass",()=>assert.throws(()=>readSelfHostedSmtpSettings({...valid,SMTP_TLS_REJECT_UNAUTHORIZED:"false"}),/TLS/));
test("refuses mismatched From header",()=>assert.throws(()=>readSelfHostedSmtpSettings({...valid,MAIL_FROM_EMAIL:"spoofed@example.com"}),/MAIL_FROM_EMAIL/));
test("refuses non-FQDN TLS name",()=>assert.throws(()=>readSelfHostedSmtpSettings({...valid,SMTP_TLS_SERVERNAME:"localhost"}),/SMTP_TLS_SERVERNAME/));
