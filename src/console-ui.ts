import { renderTemplate, templates, type Template } from "./templates.js";

const appName = "Agrorange";
const sampleFields: Record<Template, Record<string,string>> = {
  otp_code: { appName, code:"12345678" },
  welcome: { appName },
  order_created: { appName, orderNumber:"AG-1042" },
  delivery_update: { appName, orderNumber:"AG-1042", status:"Out for delivery" },
  custom_text: { appName, subject:"Your order is ready", text:"Your order is ready for pickup at the main desk." }
};
const previews = templates.map(template => ({
  template, data:sampleFields[template], ...renderTemplate(template,sampleFields[template])
}));

export const consolePage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>ProjectMail — Customer Console</title>
<link rel="stylesheet" href="/console/app.css">
<script src="/console/app.js" defer></script>
</head>
<body>
<header class="top"><span class="mark">✉</span><strong>ProjectMail</strong><small>Private customer console</small></header>
<main>
<section id="loginView" class="panel">
  <small class="authStep">Step 1 of 2</small>
  <h1>Sign in</h1>
  <p>Use your account details, then verify with an authenticator app.</p>
  <form id="loginForm">
    <label>Email<input id="email" type="email" autocomplete="username" required maxlength="254"></label>
    <label>Account slug<input id="accountSlug" required maxlength="40" pattern="[a-z][a-z0-9-]*"></label>
    <label>Password<input id="password" type="password" autocomplete="current-password" required></label>
    <button id="togglePassword" class="subtle" type="button" aria-controls="password">Show password</button>
    <button id="continueLogin" type="submit" disabled>Continue</button>
  </form>
</section>
<section id="mfaView" class="panel hidden">
  <small class="authStep">Step 2 of 2</small>
  <h1 id="verifyTitle">Verify your sign-in</h1>
  <div id="enrollView" class="hidden">
    <p>In your authenticator app, add a time-based account named ProjectMail. Enter this private setup key and save the account.</p>
    <p class="secret" id="totpSecret"></p>
    <p id="totpUri" hidden></p>
  </div>
  <form id="mfaForm">
    <p>Enter the six digits shown for ProjectMail in your authenticator app. The code changes every 30 seconds. You won’t receive an email or SMS.</p>
    <label>Six-digit code<input id="otp" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></label>
    <button type="submit">Verify and sign in</button>
  </form>
  <form id="recoverLogin" class="hidden">
    <p>Enter one unused code you saved previously. This will sign you out of other sessions.</p>
    <label>Recovery code<input id="savedCode" type="password" autocomplete="off" required maxlength="60" placeholder="pmr_…"></label>
    <button type="submit">Use code and sign in</button>
  </form>
  <button id="switchMethod" class="subtle hidden" type="button">Use a recovery code</button>
  <p id="expiry"></p>
  <button id="restart" class="subtle" type="button">Back to sign in</button>
</section>
<section id="dashboard" class="hidden"><nav class="workspaceNav" aria-label="Workspace navigation"><strong>Workspace</strong><a href="#accountTitle">Overview</a><a href="#projectList">Projects</a><a href="#historyFilters">Messages</a><a href="#templates">Templates &amp; OTP</a><a href="#domainList">Sender domains</a><a href="#analytics">Analytics</a><a href="#deliveryEvents">Delivery events</a><a href="#settings">Settings</a><a href="#recoveryForm">Security</a></nav><div class="workspaceContent">
  <div class="dashHead"><div><p class="eyebrow">Authenticated</p><h1 id="accountTitle"></h1><p id="userInfo"></p></div>
    <button id="logout" class="subtle">Sign out</button></div>
  <div class="metrics"><div class="panel"><small>Projects</small><strong id="projectCount">—</strong></div>
    <div class="panel"><small>Verified sender domains</small><strong id="domainCount">—</strong></div></div>
  <section class="panel"><h2>Message status · all time</h2><p>Message accepted by our server does not guarantee inbox delivery.</p>
    <ul id="statusList"></ul></section>
  <section class="panel"><h2>Projects</h2><label>Find a project<input id="projectSearch" type="search" maxlength="100" placeholder="Search name or slug"></label><ul id="projectList"></ul></section>
  <section class="panel" id="templates" aria-labelledby="templateTitle">
    <h2 id="templateTitle">Templates &amp; OTP</h2>
    <div class="templateGrid">
      <div>
        <label>Email template<select id="templatePicker">
          <option value="otp_code">One-time code</option>
          <option value="welcome">Welcome</option>
          <option value="order_created">Order received</option>
          <option value="delivery_update">Delivery update</option>
          <option value="custom_text">Custom text</option>
        </select></label>
        <div id="otpSettings">
          <label>Purpose<select id="otpPurpose">
            <option value="email_verification">Verify email</option>
            <option value="password_reset">Reset password</option>
          </select></label>
          <small>8 digits · 10 minutes · 5 attempts</small>
          <p>Wait 60 seconds between requests. Each project allows three codes per address and purpose in 15 minutes.</p>
        </div>
      </div>
      <article class="emailSample" aria-live="polite">
        <small class="authStep">Sample only · no email sent</small>
        <strong id="sampleSubject"></strong>
        <p id="sampleBody"></p>
        <code id="sampleName"></code>
      </article>
    </div>
    <details id="templateExamples">
      <summary>API examples</summary>
      <p>Use your project’s Bearer key on the server. Include an Idempotency-Key when sending mail or issuing a code.</p>
      <pre id="sendExample"></pre>
      <div id="verifyExamplePanel">
        <p>Use the returned challenge ID and the eight digits from the email. The six-digit console sign-in code is separate.</p>
        <pre id="verifyExample"></pre>
      </div>
    </details>
  </section>
  <section class="panel"><h2>Message history</h2><p>Masked recipient addresses only. Acceptance is not confirmed inbox delivery.</p>
    <form id="historyFilters"><div class="historyFilters">
      <label>Project<select id="historyProject"><option value="">All projects</option></select></label>
      <label>Status<select id="historyStatus"><option value="">All statuses</option><option>QUEUED</option><option>PROCESSING</option><option>RETRY</option><option>ACCEPTED</option><option>FAILED</option><option>UNKNOWN</option></select></label>
    </div><button type="submit">Refresh messages</button></form>
    <p id="historyNotice" role="status"></p><ul id="historyList"></ul>
    <button type="button" id="historyPrev" class="subtle" disabled>Previous</button>
    <button type="button" id="historyNext" class="subtle" disabled>Next</button>
  </section>
  <section class="panel"><h2>Sender domains</h2><ul id="domainList"></ul></section>
  <section class="panel hidden" id="operationsPanel">
    <h2>Platform mail operations</h2>
    <p id="operationsStatus">Monitoring unavailable until authorized</p>
  </section>
  <section class="panel" id="analytics">
    <div class="reportHead"><h2>Analytics</h2>
      <label>Period<select id="usageRange"><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></label>
      <button id="refreshUsage" class="subtle" type="button">Refresh</button>
    </div>
    <p id="usageNotice" role="status"></p>
    <div id="usageReport" class="hidden">
      <div id="usageSummary">
        <div><small id="periodLabel"></small><strong id="periodTotal"></strong></div>
        <div><small>Past hour</small><strong id="hourVolume"></strong></div>
        <div><small>Past 24 hours</small><strong id="dayVolume"></strong></div>
        <div><small>Suppressed recipients</small><strong id="suppressedCount"></strong></div>
      </div>
      <div class="reportGrid">
        <div><h3>Messages by day</h3><small>Active days in UTC · newest first</small>
          <ul id="usageDaily" tabindex="0" aria-label="Daily message counts"></ul></div>
        <div><h3>Delivery events</h3><small>A message can have multiple events.</small>
          <ul id="eventCounts"></ul></div>
      </div>
      <h3>Sending limits</h3><p id="usagePolicy"></p>
    </div>
  </section>
  <section class="panel"><h2>Recent delivery events</h2><p>Submitted means accepted by our SMTP server, not delivered to an inbox.</p><ul id="deliveryEvents"></ul></section>
  <section class="panel" id="settings"><h2>Account settings</h2>
    <dl><dt>Account slug</dt><dd id="settingsSlug"></dd><dt>Signed in as</dt><dd id="settingsEmail"></dd><dt>Role</dt><dd id="settingsRole"></dd></dl>
    <label>Display times<select id="timeMode"><option value="local">Device time</option><option value="utc">UTC</option></select></label>
    <small>Applies to messages, delivery events and audit history until you reload or sign out.</small>
  </section>
  <section class="panel"><h2>Secure MFA recovery codes</h2>
    <p>Use a fresh six-digit authenticator code to generate ten one-use recovery codes. Save them offline. Existing unused codes will be invalidated.</p>
    <form id="recoveryForm"><label>Current authenticator code<input id="recoveryOtp" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></label>
      <button type="submit">Generate recovery codes</button></form>
    <pre id="recoveryOutput" class="secret hidden"></pre>
  </section>
  <section class="panel" id="invitesPanel"><h2>Invite an existing ProjectMail user</h2>
    <p>The invitee must already have an operator-provisioned, active identity. The token will appear once for private handoff.</p>
    <form id="inviteForm">
      <label>Invitee email<input id="inviteEmail" type="email" maxlength="254" required></label>
      <label>Role<select id="inviteRole"><option>developer</option><option>viewer</option><option>billing</option><option>admin</option><option>owner</option></select></label>
      <button type="submit">Create invitation</button>
    </form>
    <pre id="invitationOutput" class="secret hidden"></pre>
  </section>
  <section class="panel"><h2>Accept an invitation</h2>
    <form id="acceptInviteForm"><label>Invitation token<input id="acceptToken" type="password" autocomplete="off" required></label>
    <button type="submit">Accept invitation</button></form>
  </section>
  <section class="panel" id="auditPanel"><h2>Account audit history</h2><ul id="auditList"></ul></section>
  <p class="footer">Read-only preview · Billing, key management and external sending require additional release safeguards.</p>
</div></section>
<p role="status" id="status"></p>
</main>
</body>
</html>`;
export const consoleStyles = `:root{color-scheme:light;font:15px/1.55 Inter,system-ui,-apple-system,Segoe UI,sans-serif;--accent:#6954df;--canvas:#f2f2f5;--ink:#24242c;--muted:#626270;--line:#e2e2ea}
*{box-sizing:border-box}body{margin:0;background:var(--canvas);color:var(--ink)}.top{display:flex;gap:12px;align-items:center;background:white;padding:16px max(20px,calc((100% - 1200px)/2));border-bottom:1px solid var(--line)}.top small{margin-left:auto;color:var(--muted)}.mark{border-radius:9px;background:var(--accent);color:white;padding:5px 11px}
main{max-width:1240px;margin:32px auto;padding:0 24px}.panel{border:1px solid var(--line);border-radius:12px;padding:24px;margin:0;background:white;min-width:0}#loginView,#mfaView{max-width:440px;margin:64px auto 20px;padding:36px}h1{font-size:1.75rem;line-height:1.2;margin:0 0 12px;letter-spacing:-.035em}h2{font-size:1.05rem;margin:0 0 8px}p{color:var(--muted)}.hidden{display:none!important}label{display:block;margin:16px 0;font-size:.875rem;font-weight:600}
input,select{display:block;width:100%;min-height:46px;margin-top:6px;padding:11px 12px;border-radius:7px;border:1px solid #ceced9;background:#fafafd;color:var(--ink);font:inherit}button{min-height:44px;padding:10px 16px;border-radius:7px;border:1px solid transparent;font:inherit;font-weight:600;cursor:pointer;background:var(--accent);color:white;transition:background .15s}button:hover{background:#5541c6}button:disabled{opacity:.5;cursor:not-allowed}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #8c7af2;outline-offset:2px}.subtle{background:white;color:var(--accent);border-color:#c9c1f5}.subtle:hover{background:#efedff}#loginForm button,#mfaForm button{width:100%}#dashboard{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}.dashHead,.metrics,.footer,#dashboard>.panel:has(#historyList){grid-column:1/-1}.dashHead{display:flex;justify-content:space-between;align-items:center;gap:16px}.metrics{display:grid;grid-template-columns:1fr 1fr;gap:16px}.metrics strong{display:block;font-size:2rem;color:var(--accent)}.metrics small,.eyebrow,.footer{color:var(--muted)}.eyebrow{font-size:11px;text-transform:uppercase;letter-spacing:.12em}.historyFilters{display:grid;grid-template-columns:1fr 1fr;gap:16px}ul{list-style:none;padding:0;margin:12px 0}li{padding:12px;border-bottom:1px solid var(--line);overflow-wrap:anywhere}li:last-child{border-bottom:0}.secret{background:#f1eeff;overflow-wrap:anywhere;padding:14px;border-radius:7px;font-family:monospace;color:#382b86;white-space:pre-wrap;word-break:break-all}#totpUri{overflow-wrap:anywhere;font-size:12px}.footer{font-size:13px}#status:not(:empty){max-width:600px;margin:16px auto;padding:12px;background:white;border:1px solid var(--line);border-radius:8px;overflow-wrap:anywhere}#historyPrev,#historyNext{margin-top:8px}@media(max-width:700px){main{padding:0 14px;margin:20px auto}#dashboard,.historyFilters,.metrics{grid-template-columns:1fr}.top small{display:none}.dashHead{align-items:start}.panel{padding:18px}#loginView,#mfaView{margin:28px auto;padding:24px}}@media(prefers-reduced-motion:reduce){button{transition:none}}#dashboard{grid-template-columns:210px minmax(0,1fr);align-items:start;gap:20px}.workspaceNav{position:sticky;top:20px;display:flex;flex-direction:column;gap:5px;background:white;border:1px solid var(--line);border-radius:12px;padding:16px}.workspaceNav strong{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);padding:8px}.workspaceNav a{display:block;padding:11px 12px;border-radius:7px;color:var(--ink);text-decoration:none;font-weight:500}.workspaceNav a:hover,.workspaceNav a:focus-visible{background:#efedff;color:var(--accent)}.workspaceNav a:focus-visible{outline:2px solid var(--accent)}.workspaceContent{min-width:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.workspaceContent>.panel:has(#historyList){grid-column:1/-1}#projectList{display:grid;gap:8px}#projectList li{border:1px solid var(--line);border-radius:8px;background:#fafafd}#historyList li{background:#fafafd;border-radius:6px;margin:5px 0}#dashboard [id]{scroll-margin-top:20px}@media(max-width:850px){#dashboard{grid-template-columns:1fr}.workspaceNav{position:static;flex-direction:row;overflow-x:auto;align-items:center}.workspaceNav a{white-space:nowrap}.workspaceNav strong{display:none}}@media(max-width:700px){.workspaceContent{grid-template-columns:1fr}}#historyList .messageRow{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,160px);gap:14px;align-items:center;padding:14px;border:1px solid var(--line)}.messageRow strong,.messageRow small{display:block;overflow-wrap:anywhere}.messageRow small{color:var(--muted);font-size:12px}.messageState{font-size:11px;font-weight:600;border-radius:5px;padding:5px 8px;background:#eeebff;color:#4936a5}.messageState[data-state="FAILED"]{background:#fce8e8;color:#9b2424}.messageState[data-state="ACCEPTED"]{background:#e7f2eb;color:#245c3c}.messageState[data-state="UNKNOWN"]{background:#f4ecd9;color:#76561a}.messageTime{text-align:right}@media(max-width:700px){#historyList .messageRow{grid-template-columns:minmax(0,1fr) auto;gap:8px}.messageTime{grid-column:1/-1;text-align:left}}#projectList .projectCard{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding:14px;align-items:center} .projectCard strong{grid-column:1/-1}.projectCard small{color:var(--muted);overflow-wrap:anywhere}.projectCard button{grid-column:1/-1;width:100%}.projectCard .messageState{justify-self:end}
.authStep{display:block;color:#5740be;font-weight:700;margin-bottom:8px}
#loginView button,#mfaView button{width:100%;margin-top:8px}
#loginForm label:last-of-type{margin-bottom:0}
#loginForm #togglePassword{display:block;width:auto;margin:0 0 4px auto;padding:0 4px;border:none;color:#5740be}
#otp{font-size:1.25rem;letter-spacing:.35em;text-align:center}
#expiry{font-size:.875rem;text-align:center;margin:16px 0 0;font-variant-numeric:tabular-nums}
@media(max-width:540px){#loginView,#mfaView{padding:20px;margin:20px auto}#loginView input,#savedCode{font-size:16px}}

#templates{grid-column:1/-1;scroll-margin-top:88px}
.templateGrid{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:24px;margin:16px 0}
.templateGrid label:first-child{margin-top:0}
.emailSample,#templateExamples pre{background:#f7f6fd;border:1px solid var(--line);border-radius:10px;padding:20px;overflow-wrap:anywhere;white-space:pre-wrap}
.emailSample strong{display:block;border-bottom:1px solid var(--line);padding-bottom:14px;font-size:1.1rem}
.emailSample code{color:var(--muted)}
#templateExamples summary{cursor:pointer;color:#5740be;font-weight:600;padding:10px 0}
@media(max-width:720px){.templateGrid{grid-template-columns:minmax(0,1fr);gap:12px}}

#analytics{grid-column:1/-1}
#analytics,#settings{scroll-margin-top:80px}
.reportHead{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.reportHead h2{margin:0 auto 0 0}
.reportHead label{margin:0;display:flex;align-items:center;gap:8px}
.reportHead select{margin:0;width:auto}
#usageSummary,.reportGrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
#usageSummary>div{padding:14px;background:#f7f6fd;border-radius:9px;overflow-wrap:anywhere}
#usageSummary strong{display:block;color:#5740be;font-size:1.5rem;font-variant-numeric:tabular-nums}
.reportGrid{grid-template-columns:3fr 2fr;gap:24px}
#analytics h3{font-size:1rem;margin:20px 0 4px}
#analytics small,#settings dt,#settings small{color:var(--muted)}
#usageDaily,#eventCounts{max-height:260px;overflow:auto;font-variant-numeric:tabular-nums}
#usageDaily li,#eventCounts li{display:flex;align-items:center;gap:12px;padding:9px 0}
#usageDaily progress{flex:1;width:0;height:12px;accent-color:var(--accent)}
#eventCounts li{justify-content:space-between}
#settings dd{margin:0 0 12px;overflow-wrap:anywhere;font-weight:600}
@media(max-width:800px){#usageSummary{grid-template-columns:repeat(2,minmax(0,1fr))}.reportGrid{grid-template-columns:minmax(0,1fr);gap:0}}
`;
export const consoleScript = `"use strict";
const node=id=>document.getElementById(id);
const show=(id,visible)=>node(id).classList.toggle("hidden",!visible);
const status=message=>{node("status").textContent=message;};
const previews=${JSON.stringify(previews)};
function renderPreview(){
 const sample=previews.find(item=>item.template===node("templatePicker").value);
 if(!sample)return;
 const {template,data,subject,text}=sample;
 const otp=template==="otp_code";
 const purpose=node("otpPurpose").value;
 const email="customer@example.com";
 show("otpSettings",otp);show("verifyExamplePanel",otp);
 node("sampleSubject").textContent=subject;
 node("sampleBody").textContent=text;
 node("sampleName").textContent=template;
 const body=otp?{email,purpose,appName:data.appName}:{to:email,template,data};
 node("sendExample").textContent=(otp?"POST /v1/otp/issue":"POST /v1/messages")+"\\n"+JSON.stringify(body,null,2);
 node("verifyExample").textContent=otp?"POST /v1/otp/verify\\n"+JSON.stringify({
   challengeId:"<challengeId from issue>",email,purpose,code:data.code
 },null,2):"";
}
node("templatePicker").addEventListener("change",renderPreview);
node("otpPurpose").addEventListener("change",renderPreview);
renderPreview();
let loginChallenge=null;
let historyOffset=0,historyNext=null,historyRequest=0;
async function loadHistory(offset=0){
 const requestId=++historyRequest;
 const query=new URLSearchParams({limit:"25",offset:String(offset)});
 if(node("historyProject").value)query.set("projectId",node("historyProject").value);
 if(node("historyStatus").value)query.set("status",node("historyStatus").value);
 node("historyPrev").disabled=true;node("historyNext").disabled=true;
 node("historyList").replaceChildren();node("historyNotice").textContent="Loading messages…";
 try{
  const data=await request("/messages?"+query.toString());
  if(requestId!==historyRequest)return;
  historyOffset=data.offset;historyNext=data.nextOffset;
  for(const m of data.messages){
   const item=document.createElement("li");item.className="messageRow";
   const detail=document.createElement("div");
   const title=document.createElement("strong");title.textContent=m.recipient_mask;
   const meta=document.createElement("small");meta.textContent=m.project_slug+" · "+m.template;
   detail.append(title,meta);
   const state=document.createElement("span");state.className="messageState";
   state.dataset.state=String(m.status);state.textContent=m.status;
   const time=document.createElement("small");time.className="messageTime";
   time.append(timestamp(m.created_at)," · "+m.attempts+" attempts");
   item.append(detail,state,time);node("historyList").appendChild(item);
  }
  node("historyNotice").textContent=data.messages.length?"Showing "+(historyOffset+1)+"–"+(historyOffset+data.messages.length):"No matching messages";
  node("historyPrev").disabled=historyOffset===0;node("historyNext").disabled=historyNext===null;
 }catch(err){if(requestId===historyRequest)node("historyNotice").textContent=err.message;}
}
node("historyFilters").addEventListener("submit",e=>{e.preventDefault();void loadHistory(0)});
node("historyProject").addEventListener("change",()=>{void loadHistory(0)});
node("historyStatus").addEventListener("change",()=>{void loadHistory(0)});
node("historyPrev").addEventListener("click",()=>{void loadHistory(Math.max(0,historyOffset-25))});
node("historyNext").addEventListener("click",()=>{if(historyNext!==null)void loadHistory(historyNext)});
async function request(path,body,headers={}){
 const init={method:body===undefined?"GET":"POST",credentials:"same-origin",
   headers:{"Content-Type":"application/json",...headers}};
 if(body!==undefined)init.body=JSON.stringify(body);
 const response=await fetch("/console"+path,init);
 let data={};
 if(response.status!==204){
   try{data=await response.json()}catch{data={error:"Invalid response"}}
 }
 if(!response.ok)throw Error(data.error||"Request failed");
 return data;
}
function row(list,text){
 const item=document.createElement("li");
 item.textContent=text;
 list.appendChild(item);
}

async function csrf(){return (await request("/auth/csrf")).csrfToken}
let sessionVersion=0;
async function authenticatedPost(path,data,version){
 const token=await csrf();
 if(version!==sessionVersion)return;
 return request(path,data,{"X-ProjectMail-CSRF":token});
}
function oneTimeText(element,text){
 element.textContent=text;
 element.classList.remove("hidden");
}
node("projectSearch").addEventListener("input",()=>{const q=node("projectSearch").value.trim().toLowerCase();for(const card of node("projectList").querySelectorAll(".projectCard"))card.classList.toggle("hidden",!card.textContent.toLowerCase().includes(q));});
let usageRequest=0;
function renderUsage(usage){
 const {daily,volume,policy,deliveryEvents,periodDays}=usage;
 const total=daily.reduce((sum,d)=>sum+d.count,0);
 const peak=Math.max(1,...daily.map(d=>d.count));
 node("periodLabel").textContent="Messages · "+periodDays+" days";
 node("periodTotal").textContent=total.toLocaleString();
 node("hourVolume").textContent=volume.last_hour.toLocaleString();
 node("dayVolume").textContent=volume.last_day.toLocaleString();
 node("suppressedCount").textContent=usage.suppressedRecipientCount.toLocaleString();
 node("usagePolicy").textContent=policy ?
   (policy.paused?"Paused":"Active")+" · "+policy.hourly_limit+"/hour · "+policy.daily_limit+
   "/day · "+policy.recipient_hourly_limit+"/hour per recipient":"No account policy configured.";
 const days=node("usageDaily"),events=node("eventCounts");
 days.replaceChildren();events.replaceChildren();
 days.scrollTop=events.scrollTop=0;
 for(const d of [...daily].reverse()){
   const item=document.createElement("li"),bar=document.createElement("progress");
   const date=d.day.slice(0,10);
   bar.max=peak;bar.value=d.count;
   bar.setAttribute("aria-hidden","true");
   item.append(date,bar,d.count.toLocaleString());days.appendChild(item);
 }
 if(!daily.length)row(days,"No messages in this period.");
 for(const event of deliveryEvents){
   const item=document.createElement("li"),count=document.createElement("strong");
   count.textContent=event.count.toLocaleString();
   item.append(event.kind,count);events.appendChild(item);
 }
 if(!deliveryEvents.length)row(events,"No delivery events in this period.");
}
async function loadUsage(){
 const version=++usageRequest;
 const days=node("usageRange").value==="30"?30:7;
 show("usageReport",false);
 node("usageNotice").textContent="Loading analytics…";
 node("refreshUsage").disabled=true;
 try{
   const usage=await request("/usage?days="+days);
   if(version!==usageRequest)return;
   renderUsage(usage);
   show("usageReport",true);
   node("usageNotice").textContent="";
 }catch(err){
   if(version===usageRequest)node("usageNotice").textContent="Analytics unavailable. Select Refresh to retry.";
 }finally{
   if(version===usageRequest)node("refreshUsage").disabled=false;
 }
}
node("usageRange").addEventListener("change",loadUsage);
node("refreshUsage").addEventListener("click",loadUsage);
function updateTime(el){
 const date=new Date(el.dateTime);
 el.textContent=node("timeMode").value==="utc"?date.toLocaleString(undefined,{timeZone:"UTC"})+" UTC":date.toLocaleString();
}
function timestamp(value){
 const el=document.createElement("time");
 el.dateTime=value;updateTime(el);return el;
}
node("timeMode").addEventListener("change",()=>node("dashboard").querySelectorAll("time").forEach(updateTime));
function eventRow(list,label,value,suffix=""){
 const item=document.createElement("li");
 item.append(label+" · ",timestamp(value),suffix);
 list.appendChild(item);
}
async function dashboard(){
 node("projectSearch").value="";
 const [user,projects,domains,activity,events]=await Promise.all([
   request("/me"),request("/projects"),request("/domains"),request("/summary"),request("/events")
 ]);
 node("accountTitle").textContent=user.account.name;
 node("userInfo").textContent=user.user.email+" · "+user.user.role;
 node("projectCount").textContent=String(projects.projects.length);
 node("domainCount").textContent=String(domains.domains.filter(d=>d.status==="verified").length);
 node("projectList").replaceChildren();
 node("domainList").replaceChildren();
 node("statusList").replaceChildren();
 const picker=node("historyProject");picker.replaceChildren();
 const all=document.createElement("option");all.value="";all.textContent="All projects";picker.appendChild(all);
 for(const p of projects.projects){
   const card=document.createElement("li");card.className="projectCard";
   const name=document.createElement("strong");name.textContent=p.display_name;
   const slug=document.createElement("small");slug.textContent=p.slug;
   const state=document.createElement("span");state.className="messageState";state.textContent=p.active?"Active":"Disabled";
   const open=document.createElement("button");open.type="button";open.className="subtle";open.textContent="View messages";
   open.addEventListener("click",()=>{picker.value=p.id;void loadHistory(0);node("historyFilters").scrollIntoView({block:"start"});node("historyProject").focus({preventScroll:true});});
   card.append(name,slug,state,open);node("projectList").appendChild(card);
   const opt=document.createElement("option");opt.value=p.id;opt.textContent=p.display_name+" ("+p.slug+")";picker.appendChild(opt);
 }
 for(const d of domains.domains)row(node("domainList"),d.domain+" · "+d.status);
 for(const s of activity.statuses)row(node("statusList"),s.status+": "+s.count);
 node("settingsSlug").textContent=user.account.slug;
 node("settingsEmail").textContent=user.user.email;
 node("settingsRole").textContent=user.user.role;
 node("deliveryEvents").replaceChildren();
 for(const e of events.events)eventRow(node("deliveryEvents"),e.kind,e.created_at," · "+e.message_id);
 if(!events.events.length)row(node("deliveryEvents"),"No events yet");
 const isAdmin=["owner","admin"].includes(user.user.role);
 show("invitesPanel",isAdmin);show("auditPanel",isAdmin);
 const isPlatformOperator=isAdmin && user.account.slug==="projectmail-internal";
 show("operationsPanel",isPlatformOperator);
 if(isPlatformOperator){
  const monitor=await request("/operations");
  node("operationsStatus").textContent=
   "Unprocessed evidence: "+monitor.snapshot.pending+
   " · Needs review: "+monitor.snapshot.needsReview+
   " · Unknown messages (24h): "+monitor.snapshot.unknownMessages24h+
   " · Alerts: "+(monitor.alerts.join(", ")||"None");
 }
 node("inviteRole").querySelectorAll("option").forEach(opt=>{opt.disabled=user.user.role!=="owner" && ["owner","admin"].includes(opt.value)});
 if(isAdmin){
  const audit=await request("/audit");
  node("auditList").replaceChildren();
  for(const e of audit.auditEvents)eventRow(node("auditList"),e.action,e.created_at);
  if(!audit.auditEvents.length)row(node("auditList"),"No audit events yet");
 }
 if(!projects.projects.length)row(node("projectList"),"No projects provisioned");
 if(!domains.domains.length)row(node("domainList"),"No sender domains provisioned");
 show("loginView",false);show("mfaView",false);show("dashboard",true);
 status("");void loadHistory(0);void loadUsage();
}
function reset(){
 sessionVersion++;
 usageRequest++;show("usageReport",false);node("usageRange").value="7";node("timeMode").value="local";
 for(const id of ["settingsSlug","settingsEmail","settingsRole","usageNotice","accountTitle","userInfo",
   "projectCount","domainCount","operationsStatus","periodTotal","hourVolume","dayVolume","suppressedCount","usagePolicy"])node(id).textContent="";
 for(const id of ["projectList","domainList","statusList","usageDaily","eventCounts","deliveryEvents","auditList"])node(id).replaceChildren();
 node("projectSearch").value="";node("inviteRole").value="developer";
 clearAuth();
 node("continueLogin").disabled=false;
 historyRequest++;historyOffset=0;historyNext=null;node("historyList").replaceChildren();node("historyNotice").textContent="";node("historyProject").replaceChildren();node("historyStatus").value="";
 for(const id of ["totpSecret","totpUri","recoveryOutput","invitationOutput"])node(id).textContent="";
 for(const id of ["recoveryOutput","invitationOutput"])show(id,false);
 for(const id of ["recoveryOtp","acceptToken","inviteEmail"])node(id).value="";
 show("dashboard",false);show("mfaView",false);show("enrollView",false);
 show("loginView",true);status("");
}
let expiryTimer,deadline=0,enrolling=false,recovering=false,verifying=false;
function revealPassword(visible){
 node("password").type=visible?"text":"password";
 node("togglePassword").textContent=visible?"Hide password":"Show password";
}
node("togglePassword").addEventListener("click",()=>revealPassword(node("password").type==="password"));
function clearAuth(){
 clearInterval(expiryTimer);
 loginChallenge=null;enrolling=false;recovering=false;
 revealPassword(false);
 for(const id of ["password","otp","savedCode"])node(id).value="";
 node("totpSecret").textContent="";
 node("expiry").textContent="";
}
function updateExpiry(){
 const left=Math.ceil((deadline-Date.now())/1000);
 if(left<=0){
   clearInterval(expiryTimer);
   node("totpSecret").textContent="";
   if(!verifying){reset();status("Sign-in expired. Enter your password again.");}
   return false;
 }
 node("expiry").textContent="Sign-in expires in "+Math.floor(left/60)+":"+String(left%60).padStart(2,"0");
 return true;
}
function selectMethod(useRecovery){
 recovering=useRecovery && !enrolling;
 node("otp").value="";node("savedCode").value="";
 node("verifyTitle").textContent=enrolling?"Set up your authenticator":recovering?"Use a recovery code":"Verify your sign-in";
 show("enrollView",enrolling);
 show("switchMethod",!enrolling);
 show("recoverLogin",recovering);show("mfaForm",!recovering);
 node("switchMethod").textContent=recovering?"Use authenticator app":"Use a recovery code";
 status("");node(recovering?"savedCode":"otp").focus();
}
node("switchMethod").addEventListener("click",()=>selectMethod(!recovering));
node("loginForm").addEventListener("submit",async e=>{
 e.preventDefault();
 if(node("continueLogin").disabled)return;
 node("continueLogin").disabled=true;status("Checking credentials…");
 revealPassword(false);
 try{
   const data=await request("/auth/login",{
     email:node("email").value,accountSlug:node("accountSlug").value,
     password:node("password").value
   });
   node("password").value="";
   loginChallenge=data.challenge;
   deadline=Date.now()+data.expiresInSeconds*1000;
   enrolling=data.enrollmentRequired;
   if(enrolling){
     const enrolled=await request("/auth/mfa/enroll",{challenge:loginChallenge});
     node("totpSecret").textContent=enrolled.secret;
   }
   if(!updateExpiry())return;
   expiryTimer=setInterval(updateExpiry,1000);
   show("loginView",false);show("mfaView",true);
   selectMethod(false);
 }catch(err){reset();status(err.message);}
});
async function verifyLogin(e){
 e.preventDefault();
 if(verifying||!loginChallenge||!updateExpiry())return;
 const input=node(recovering?"savedCode":"otp");
 const code=input.value.trim();input.value="";
 if(recovering && !/^pmr_[0-9a-f]{40}$/.test(code)){
   status("Paste the complete recovery code beginning with pmr_.");input.focus();return;
 }
 verifying=true;
 const buttons=node("mfaView").querySelectorAll("button");
 buttons.forEach(button=>button.disabled=true);
 status("Verifying…");
 try{
   const challenge=loginChallenge;
   if(recovering)await request("/auth/mfa/recover",{challenge,recoveryCode:code});
   else await request("/auth/mfa/verify",{challenge,code});
   clearAuth();show("mfaView",false);
   await dashboard();
 }catch(err){
   if(loginChallenge){status(err.message);input.focus();}
   else {reset();status("Signed in, but the dashboard failed to load. Refresh to retry.");}
 }finally{
   verifying=false;
   buttons.forEach(button=>button.disabled=false);
   if(loginChallenge)updateExpiry();
 }
}
node("mfaForm").addEventListener("submit",verifyLogin);
node("recoverLogin").addEventListener("submit",verifyLogin);
node("recoveryForm").addEventListener("submit",async e=>{
 e.preventDefault();status("Generating recovery codes...");
 const version=sessionVersion;
 try{
  const result=await authenticatedPost("/auth/recovery-codes",{totpCode:node("recoveryOtp").value},version);
  if(version!==sessionVersion)return;
  oneTimeText(node("recoveryOutput"),result.codes.join("\\n"));
  node("recoveryOtp").value="";
  status("Save the displayed codes offline. They will not be shown again.");
 }catch(err){if(version===sessionVersion)status(err.message)}
});
node("inviteForm").addEventListener("submit",async e=>{
 e.preventDefault();status("Creating invitation...");
 const version=sessionVersion;
 try{
  const result=await authenticatedPost("/invitations",{email:node("inviteEmail").value,role:node("inviteRole").value},version);
  if(version!==sessionVersion)return;
  oneTimeText(node("invitationOutput"),result.invitationToken);
  status("Send the invitation token through a verified private channel.");
 }catch(err){if(version===sessionVersion)status(err.message)}
});
node("acceptInviteForm").addEventListener("submit",async e=>{
 e.preventDefault();status("Accepting invitation...");
 const version=sessionVersion;
 try{
  const result=await authenticatedPost("/invitations/accept",{token:node("acceptToken").value},version);
  if(version!==sessionVersion)return;
  node("acceptToken").value="";
  status(result.notice);
 }catch(err){if(version===sessionVersion)status(err.message)}
});
node("restart").addEventListener("click",reset);
node("logout").addEventListener("click",async()=>{
 try{
   const {csrfToken}=await request("/auth/csrf");
   await request("/auth/logout",{},{"X-ProjectMail-CSRF":csrfToken});
   node("email").value="";node("accountSlug").value="";
   reset();
 }catch(err){status(err.message);}
});
dashboard().catch(()=>reset());
`;
