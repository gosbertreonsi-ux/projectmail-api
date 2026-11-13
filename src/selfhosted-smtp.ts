/** Strict authenticated SMTP submission settings for a server we control. */
export interface SelfHostedSmtpSettings { host:string; port:587; username:string; password:string; tlsServername:string }
export function readSelfHostedSmtpSettings(env: Record<string,string|undefined>): SelfHostedSmtpSettings {
  const host=(env.SMTP_HOST||"").trim();
  const port=Number(env.SMTP_PORT);
  const username=(env.SMTP_USER||"").trim();
  const password=env.SMTP_PASSWORD||"";
  const tlsServername=(env.SMTP_TLS_SERVERNAME||"").trim().toLowerCase();
  if(!host||/[\s:/]/.test(host))throw new Error("selfhosted_smtp requires SMTP_HOST hostname, not URL");
  if(port!==587)throw new Error("selfhosted_smtp requires submission port 587 with STARTTLS");
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(username))throw new Error("selfhosted_smtp requires SMTP_USER email");
  if(password.length<16)throw new Error("selfhosted_smtp requires private SMTP_PASSWORD at least 16 characters");
  if(!/^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(tlsServername))
    throw new Error("selfhosted_smtp requires valid SMTP_TLS_SERVERNAME certificate hostname");
  if(env.SMTP_SECURE==="true"||env.SMTP_TLS_REJECT_UNAUTHORIZED==="false")
    throw new Error("selfhosted_smtp requires verified STARTTLS; no TLS bypass allowed");
  if((env.MAIL_FROM_EMAIL||"").toLowerCase()!==username.toLowerCase())
    throw new Error("MAIL_FROM_EMAIL must match SMTP_USER");
  return {host,port:587,username,password,tlsServername};
}
