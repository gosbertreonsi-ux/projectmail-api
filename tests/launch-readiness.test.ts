import test from "node:test";
import assert from "node:assert/strict";
import {validateLaunchEnvironment} from "../src/launch-readiness.ts";
const env:NodeJS.ProcessEnv={
 NODE_ENV:"production",MAIL_DRIVER:"selfhosted_smtp",
 DATABASE_URL:"postgresql://projectmail:secret@db:5432/projectmail",
 MAIL_DOMAIN:"ourmail.tld",MAIL_HOSTNAME:"mail.ourmail.tld",PROJECTMAIL_API_HOST:"api.ourmail.tld",
 PUBLIC_SMTP_IPV4:"8.8.8.8",MAIL_FROM_EMAIL:"hello@ourmail.tld",SMTP_USER:"hello@ourmail.tld",
 SMTP_TLS_SERVERNAME:"mail.ourmail.tld",SMTP_PORT:"587",
 SMTP_PASSWORD:"long-smtp-secret-0123456789",
 MAIL_ENCRYPTION_KEY_BASE64:Buffer.alloc(32,42).toString("base64"),
 OTP_PEPPER:"A-long-unique-private-otp-pepper-0123456789",
 PG_PASSWORD:"long-independent-postgres-password-0123456789",
 PROJECTMAIL_ALLOW_EXTERNAL_SENDING:"false"
};
test("launch preflight rejects commercial public signup",()=>{
 const internal=validateLaunchEnvironment(env,"internal");
 assert.ok(internal.every(r=>r.pass),JSON.stringify(internal.filter(x=>!x.pass)));
 const commercial=validateLaunchEnvironment(env,"commercial");
 assert.ok(commercial.some(r=>r.name==="Launch profile"&&!r.pass));
});
test("misconfigured driver, leaked external gate, mismatched sender and DB fail",()=>{
 const c=validateLaunchEnvironment({...env,MAIL_DRIVER:"brevo",PROJECTMAIL_ALLOW_EXTERNAL_SENDING:"true",
  MAIL_FROM_EMAIL:"scammer@bad.tld",DATABASE_URL:"postgresql://x:y@db/eshop"},"internal");
 for(const name of ["Own secure SMTP driver","External customer send gate","Sender identity","Separate ProjectMail database"])
  assert.ok(c.find(x=>x.name===name&&!x.pass),name);
});
test("blank env fails rather than treating missing evidence as launch ready",()=>{
 const checks=validateLaunchEnvironment({},"internal");
 assert.ok(checks.filter(x=>!x.pass).length>=checks.length-2);
 for(const name of ["Production runtime","Owned sending domain","Mail hostname","Authenticated sender","Strict TLS hostname","Encryption key","Static SMTP IPv4"]){
  assert.equal(checks.find(x=>x.name===name)?.pass,false,name);
 }
});
