import test from "node:test";
import assert from "node:assert/strict";
import {renderTemplate} from "../src/templates.ts";
test("OTP email includes a code and correct expiry wording",()=>{
  const msg=renderTemplate("otp_code",{appName:"E-Shop",code:"00012345"});
  assert.match(msg.text,/00012345/);assert.match(msg.text,/10 minutes/);
});
test("other projects can use the same generic templates",()=>{
  assert.match(renderTemplate("welcome",{appName:"AskDocs"}).subject,/AskDocs/);
  assert.match(renderTemplate("order_created",{appName:"E-Shop",orderNumber:"ESH-1"}).text,/ESH-1/);
  assert.match(renderTemplate("delivery_update",{appName:"E-Shop",orderNumber:"ESH-1",status:"PACKED"}).text,/PACKED/);
});
test("reject invalid OTP, newline injection and empty custom text",()=>{
  assert.throws(()=>renderTemplate("otp_code",{appName:"E-Shop",code:"12abc"}));
  assert.throws(()=>renderTemplate("welcome",{appName:"E-Shop\r\nBCC:"}));
  assert.throws(()=>renderTemplate("custom_text",{appName:"LeeHub",subject:"Notice",text:""}));
});
