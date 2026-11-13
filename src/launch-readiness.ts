import { isIP } from "node:net";
import { resolve4,resolveMx,resolveTxt,reverse } from "node:dns/promises";
import { normalizeSenderDomain } from "./domain-verification.js";

export type LaunchProfile="internal"|"commercial";
export type LaunchCheck={name:string;pass:boolean;detail:string};
const PLACEHOLDER=/replace|example\.com|example\.org|placeholder|change-me|<|>/i;
function isRoutableIPv4(ip:string):boolean{
 if(isIP(ip)!==4)return false;
 const [a,b,c]=ip.split(".").map(Number);
 return !(a===0||a===10||a===127||a>=224||a===169&&b===254||
   a===172&&b>=16&&b<=31||a===192&&b===168||
   a===100&&b>=64&&b<=127||a===192&&b===0&&c===2||
   a===198&&b===51&&c===100||a===203&&b===0&&c===113||
   a===198&&b>=18&&b<=19||a===255);
}
const hostRegex=/^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const good=(name:string,pass:boolean,detail:string):LaunchCheck=>({name,pass,detail});
const value=(env:NodeJS.ProcessEnv,key:string)=>String(env[key]??"").trim();
function validSecret(env:NodeJS.ProcessEnv,key:string,length:number):boolean{
 const v=value(env,key);
 return v.length>=length&&!PLACEHOLDER.test(v);
}
export function validateLaunchEnvironment(env:NodeJS.ProcessEnv,profile:LaunchProfile):LaunchCheck[]{
 const domain=value(env,"MAIL_DOMAIN").toLowerCase();
 const mailhost=value(env,"MAIL_HOSTNAME").toLowerCase();
 const apihost=value(env,"PROJECTMAIL_API_HOST").toLowerCase();
 const sender=value(env,"MAIL_FROM_EMAIL").toLowerCase();
 const smtpUser=value(env,"SMTP_USER").toLowerCase();
 const tlsName=value(env,"SMTP_TLS_SERVERNAME").toLowerCase();
 const publicIp=value(env,"PUBLIC_SMTP_IPV4");
 let domainValid=false;
 try{domainValid=normalizeSenderDomain(domain)===domain}catch{}
 const hostnameValid=(name:string)=>hostRegex.test(name)&&!PLACEHOLDER.test(name);
 const mailBound=mailhost.endsWith("."+domain)&&mailhost!==domain;
 const apiBound=apihost.endsWith("."+domain)&&apihost!==domain;
 let dbName="";
 try{dbName=decodeURIComponent(new URL(value(env,"DATABASE_URL")).pathname.slice(1))}catch{}
 const external=value(env,"PROJECTMAIL_ALLOW_EXTERNAL_SENDING")==="true";
 const checks:LaunchCheck[]=[
  good("Production runtime",value(env,"NODE_ENV")==="production","NODE_ENV must be production"),
  good("Own secure SMTP driver",value(env,"MAIL_DRIVER")==="selfhosted_smtp","Use authenticated STARTTLS to our own mailserver"),
  good("Separate ProjectMail database",/^projectmail(?:[-_][a-z0-9_-]+)?$/i.test(dbName),"DATABASE_URL must point to dedicated projectmail database, not E-Shop"),
  good("Owned sending domain",domainValid&&!PLACEHOLDER.test(domain),"MAIL_DOMAIN must be a real delegable domain"),
  good("Mail hostname",domainValid&&hostnameValid(mailhost)&&mailBound,"MAIL_HOSTNAME must be a real hostname under MAIL_DOMAIN"),
  good("API hostname",domainValid&&hostnameValid(apihost)&&apiBound&&apihost!==mailhost,"PROJECTMAIL_API_HOST must be distinct and under MAIL_DOMAIN"),
  good("Static SMTP IPv4",isRoutableIPv4(publicIp),"PUBLIC_SMTP_IPV4 must be a public routable server IPv4"),
  good("Sender identity",sender.endsWith("@"+domain)&&sender.indexOf("@")>0&&!PLACEHOLDER.test(sender),"MAIL_FROM_EMAIL must use verified MAIL_DOMAIN"),
  good("Authenticated sender",sender.length>0&&sender===smtpUser,"SMTP_USER must match MAIL_FROM_EMAIL"),
  good("Strict TLS hostname",tlsName.length>0&&tlsName===mailhost,"SMTP_TLS_SERVERNAME must match MAIL_HOSTNAME certificate"),
  good("Private submission",value(env,"SMTP_PORT")==="587","Private SMTP submission requires port 587 STARTTLS"),
  good("SMTP account secret",validSecret(env,"SMTP_PASSWORD",16),"SMTP_PASSWORD must be private and non-placeholder"),
  good("Encryption key",Buffer.from(value(env,"MAIL_ENCRYPTION_KEY_BASE64"),"base64").length===32,"32-byte random message encryption key is required"),
  good("Independent OTP pepper",validSecret(env,"OTP_PEPPER",32)&&value(env,"OTP_PEPPER")!==value(env,"MAIL_ENCRYPTION_KEY_BASE64"),"Independent random OTP_PEPPER required"),
  good("PostgreSQL credential",validSecret(env,"PG_PASSWORD",24),"Use a strong dedicated PostgreSQL credential"),
  good("External customer send gate",!external,"Leave external sending disabled until per-tenant signing and abuse operations are verified"),
  good("Launch profile",profile==="internal","Commercial onboarding is not launch-qualified: dedicated DKIM, complaints, recovery, billing, contracts and abuse review outstanding")
 ];
 return checks;
}
const rr=async <T>(request:Promise<T>):Promise<T|null>=>{
 try{return await Promise.race([request,new Promise<null>(resolve=>setTimeout(()=>resolve(null),5000))])}
 catch{return null}
};
export async function validateLaunchDns(env:NodeJS.ProcessEnv):Promise<LaunchCheck[]>{
 const domain=value(env,"MAIL_DOMAIN").toLowerCase();
 const hostname=value(env,"MAIL_HOSTNAME").toLowerCase();
 const ip=value(env,"PUBLIC_SMTP_IPV4");
 const selector=value(env,"MAIL_DKIM_SELECTOR")||"mail";
 if(!hostRegex.test(domain)||!hostRegex.test(hostname)||isIP(ip)!==4||
   !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(selector))return [good("DNS prerequisites",false,"Set real domain, hostname, IP and DKIM selector first")];
 const [a,apiA,ptr,mx,spfTxt,dkimTxt,dmarcTxt]=await Promise.all([
  rr(resolve4(hostname)),rr(resolve4(value(env,"PROJECTMAIL_API_HOST"))),rr(reverse(ip)),rr(resolveMx(domain)),
  rr(resolveTxt(domain)),rr(resolveTxt(selector+"._domainkey."+domain)),
  rr(resolveTxt("_dmarc."+domain))
 ]);
 const spf=(spfTxt??[]).map(parts=>parts.join("")).filter(v=>v.trim().startsWith("v=spf1"));
 const dkim=(dkimTxt??[]).map(parts=>parts.join(""));
 const dmarc=(dmarcTxt??[]).map(parts=>parts.join("")).filter(v=>v.trim().startsWith("v=DMARC1"));
 return [
  good("Forward DNS",!!a?.includes(ip),"MAIL_HOSTNAME A must point to public SMTP IPv4"),
  good("HTTPS API A record",!!apiA?.includes(ip),"PROJECTMAIL_API_HOST must reach the VPS"),
  good("Reverse DNS",!!ptr?.some(v=>v.replace(/\.$/,"").toLowerCase()===hostname),"VPS provider PTR must match MAIL_HOSTNAME"),
  good("Domain MX",!!mx?.some(v=>v.exchange.replace(/\.$/,"").toLowerCase()===hostname),"Create receiving route for bounces/postmaster, without overwriting other mail"),
  good("Unique SPF",spf.length===1&&new RegExp("(?:^|\\s)ip4:"+ip.replace(/\./g,"\\.")+"(?:\\s|$)").test(spf[0]),"Exactly one SPF record must authorize the static SMTP IPv4"),
  good("DKIM record",dkim.some(v=>/v=DKIM1\b/i.test(v)&&/p=[A-Za-z0-9+/]{100,}/.test(v)),"DNS must publish actual server-generated public signing key"),
  good("DMARC record",dmarc.length===1&&/;\s*p=(?:none|quarantine|reject)\b/i.test(dmarc[0]),"Exactly one DMARC policy and valid alignment are required")
 ];
}
