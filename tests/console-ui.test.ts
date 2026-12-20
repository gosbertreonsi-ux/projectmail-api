import { templates, renderTemplate } from "../src/templates.ts";
import { Script } from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";
import {consolePage,consoleScript,consoleStyles} from "../src/console-ui.ts";
test("dashboard uses safe text insertion and no browser token storage",()=>{
  assert.ok(consolePage.includes('<script src="/console/app.js" defer>'));
  assert.ok(consolePage.includes('autocomplete="current-password"'));
  assert.ok(consoleStyles.includes(".hidden"));
  assert.ok(consoleScript.includes(".textContent="));
  assert.ok(!consoleScript.includes("innerHTML"));
  assert.ok(!consoleScript.includes("localStorage"));
  assert.ok(!consoleScript.includes("sessionStorage"));
});

test("dashboard browser script parses", () => {
  assert.doesNotThrow(() => new Script(consoleScript));
});

test("dashboard has message filters and clears one-time secrets on reset",()=>{
  assert.ok(consolePage.includes('id="historyProject"'));
  assert.ok(consolePage.includes('id="historyNext"'));
  assert.ok(consoleScript.includes("historyRequest++"));
  assert.ok(consoleScript.includes('"totpSecret","totpUri","recoveryOutput","invitationOutput"'));
});

test("sign-in separates first-time setup from recovery and clears expired secrets",async()=>{
  const events=new Map<string,()=>Promise<void>>();
  const makeElement=(id:string)=>({
    value:"",textContent:"",hidden:false,
    classList:{toggle(name:string,hidden:boolean):void{if(name==="hidden")get(id!).hidden=hidden}},
    addEventListener(type:string,fn:Function){events.set(id+type,()=>fn({preventDefault(){}}))},
    replaceChildren(){},focus(){},querySelectorAll(){return []}
  });
  const elements=new Map(Array.from(consolePage.matchAll(/id="([^"]+)"/g),([,id])=>[id!,makeElement(id!)] as const));
  function get(id:string){return elements.get(id)!}
  let first=true,now=0,tick=()=>{};
  const posts:string[]=[];
  new Script(consoleScript).runInNewContext({
    document:{getElementById:get},Date:{now:()=>now},
    setInterval:(fn:()=>void)=>{tick=fn},clearInterval(){},
    fetch:async(path:string,init:{body?:string})=>{
      if(init.body)posts.push(path);
      const data=path.endsWith("/login")?{challenge:"test",enrollmentRequired:first,expiresInSeconds:300}:
        path.endsWith("/enroll")?{secret:"setup-key"}:{error:"Rejected"};
      return {ok:!data.error,json:async()=>data};
    }
  });
  await new Promise<void>(resolve=>setImmediate(resolve));
  await events.get("loginFormsubmit")!();
  assert.equal(get("totpSecret").textContent,"setup-key");
  assert.equal(get("switchMethod").hidden,true);
  get("otp").value="123456";
  await events.get("mfaFormsubmit")!();
  assert.equal(posts.at(-1),"/console/auth/mfa/verify");
  for(const id of ["userInfo","accountTitle","settingsEmail","usagePolicy"])get(id).textContent="old session";
  now=300000;tick();
  for(const id of ["userInfo","accountTitle","settingsEmail","usagePolicy"])assert.equal(get(id).textContent,"");
  assert.equal(get("totpSecret").textContent,"");
  assert.equal(get("loginView").hidden,false);
  first=false;
  await events.get("loginFormsubmit")!();
  assert.equal(get("switchMethod").hidden,false);
  await events.get("switchMethodclick")!();
  get("savedCode").value="pmr_"+"a".repeat(40);
  await events.get("recoverLoginsubmit")!();
  assert.equal(posts.at(-1),"/console/auth/mfa/recover");
  assert.equal(get("savedCode").value,"");
});

test("template previews switch purpose, match real emails and never send",()=>{
  const fields:Record<string,{value:string,textContent:string,hidden:boolean}>={};
  const changes:Record<string,()=>void>={};
  function element(id:string){
    const field=Object.assign(fields[id]??{value:"",textContent:"",hidden:false},{
      addEventListener(_:string,fn:()=>void){changes[id]=fn},
      classList:{toggle(_:string,hide:boolean){fields[id]!.hidden=hide}}
    });
    fields[id]=field;
    return field;
  }
  element("templatePicker").value="otp_code";
  element("otpPurpose").value="email_verification";
  const end=consoleScript.indexOf("let loginChallenge");
  assert.ok(end>0);
  new Script(consoleScript.slice(0,end)).runInNewContext({document:{getElementById:element}});
  const payload=(id:string)=>JSON.parse(element(id).textContent.split("\n").slice(1).join("\n"));
  assert.equal(payload("sendExample").purpose,"email_verification");
  assert.equal(payload("sendExample").code,undefined);
  element("otpPurpose").value="password_reset";
  changes.otpPurpose!();
  assert.equal(payload("sendExample").purpose,"password_reset");
  assert.equal(payload("verifyExample").purpose,"password_reset");
  assert.ok(element("sampleBody").textContent.includes(payload("verifyExample").code));
  for(const template of templates){
    assert.ok(consolePage.includes('value="'+template+'"'));
    if(template==="otp_code")continue;
    element("templatePicker").value=template;
    changes.templatePicker!();
    const body=payload("sendExample");
    assert.equal(body.template,template);
    const mail=renderTemplate(template,body.data);
    assert.equal(element("sampleSubject").textContent,mail.subject);
    assert.equal(element("sampleBody").textContent,mail.text);
    assert.equal(element("otpSettings").hidden,true);
    assert.equal(element("verifyExample").textContent,"");
  }
});

test("analytics keeps the newest period and handles empty reports, errors and UTC",async()=>{
  const makeNode=()=>({
    value:"",textContent:"",hidden:false,children:[] as unknown[],
    setAttribute(){},addEventListener(){},
    replaceChildren(){this.children=[]},
    append(...values:unknown[]){this.children.push(...values)},
    appendChild(value:unknown){this.children.push(value)}
  });
  const nodes:Record<string,ReturnType<typeof makeNode>>={};
  const node=(id:string)=>nodes[id]??=makeNode();
  const pending:Record<string,(value:unknown)=>void>={};
  const api=new Script(consoleScript.slice(consoleScript.indexOf("let usageRequest"),consoleScript.indexOf("async function dashboard"))+
    "\n({loadUsage,timestamp})").runInNewContext({
      node,document:{createElement:makeNode},
      show:(id:string,on:boolean)=>{node(id).hidden=!on},
      row:(list:ReturnType<typeof makeNode>,text:string)=>list.append(text),
      request:(path:string)=>new Promise(resolve=>{pending[path]=resolve})
    });
  const empty={periodDays:7,volume:{last_hour:0,last_day:0},daily:[],deliveryEvents:[],suppressedRecipientCount:0};
  node("usageRange").value="7";
  const slow=api.loadUsage();
  node("usageRange").value="30";
  const fast=api.loadUsage();
  pending["/usage?days=30"]!({...empty,periodDays:30,daily:[{day:"2026-12-01",count:3},{day:"2026-12-02",count:7}],
    deliveryEvents:[{kind:"submitted",count:9}],policy:{paused:true,hourly_limit:20,daily_limit:100,recipient_hourly_limit:2}});
  await fast;
  pending["/usage?days=7"]!(empty);await slow;
  assert.equal(node("periodTotal").textContent,"10");
  assert.equal(node("periodLabel").textContent,"Messages · 30 days");
  assert.match(node("usagePolicy").textContent,/Paused/);
  assert.equal(node("usageDaily").children.length,2);
  assert.equal(node("eventCounts").children.length,1);
  node("usageRange").value="7";
  const retry=api.loadUsage();
  pending["/usage?days=7"]!(null);await retry;
  assert.equal(node("usageReport").hidden,true);
  assert.match(node("usageNotice").textContent,/retry/);
  const refresh=api.loadUsage();
  pending["/usage?days=7"]!(empty);await refresh;
  assert.equal(node("usageReport").hidden,false);
  assert.equal(node("periodTotal").textContent,"0");
  assert.match(String(node("usageDaily").children[0]),/No messages/);
  node("timeMode").value="utc";
  assert.match(api.timestamp("2026-12-01T23:30:00Z").textContent,/ UTC$/);
});
