/** Fail-closed configuration for the free hosted internal pilot. Never prints secrets. */
export function hostedPilotErrors(env:NodeJS.ProcessEnv):string[]{
 const errors:string[]=[];
 if(env.NODE_ENV!=="production")errors.push("NODE_ENV must be production");
 if(env.MAIL_DRIVER!=="brevo")errors.push("Hosted pilot requires the HTTPS Brevo driver");
 if(!env.BREVO_API_KEY?.trim() || /^(replace|placeholder|change-me)/i.test(env.BREVO_API_KEY))errors.push("BREVO_API_KEY is required");
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.MAIL_FROM_EMAIL??"") || /@example\.(com|org|net)$/i.test(env.MAIL_FROM_EMAIL??""))errors.push("Verified sender address required");
 try{
  const u=new URL(env.DATABASE_URL??"");
  if(!["postgres:","postgresql:"].includes(u.protocol)||!u.hostname||!u.username||!u.password||
     !/^projectmail(?:[-_][a-z0-9_-]+)?$/i.test(decodeURIComponent(u.pathname.slice(1)))||
     u.searchParams.getAll("sslmode").length!==1||u.searchParams.get("sslmode")!=="verify-full"||
     u.searchParams.has("uselibpqcompat")||u.searchParams.has("sslrootcert")||u.searchParams.has("sslcert")||u.searchParams.has("sslkey"))
    errors.push("Dedicated ProjectMail PostgreSQL URL with sslmode=verify-full required");
 }catch{errors.push("Valid dedicated ProjectMail database URL required")}
 const key=env.MAIL_ENCRYPTION_KEY_BASE64??"";
 if(!/^[A-Za-z0-9+/]{43}=$/.test(key)||Buffer.from(key,"base64").length!==32)errors.push("32-byte base64 encryption key required");
 if(Buffer.byteLength(env.OTP_PEPPER??"","utf8")<32||env.OTP_PEPPER===key||/^(replace|placeholder|change-me)/i.test(env.OTP_PEPPER??""))errors.push("Independent OTP pepper required");
 for(const name of ["PROJECTMAIL_ALLOW_EXTERNAL_SENDING","PROJECTMAIL_ENABLE_CONSOLE_AUTH","PROJECTMAIL_MTA_EVENTS_ENABLED","PROJECTMAIL_MIGRATION_APPROVED"]){
  if(env[name]!=="false")errors.push(name+" must be false for the hosted pilot");
 }
 return errors;
}
