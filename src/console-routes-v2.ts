import { Router, type Request, type Response, type NextFunction } from "express";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { pool } from "./db.js";
import { config } from "./config.js";
import { CONSOLE_SESSION_TTL_HOURS, hashConsolePassword, hashConsoleToken,
  newConsoleSessionToken, normalizeConsoleEmail, validateSessionToken,
  verifyConsolePassword } from "./console-crypto.js";
import { assertMfaKeyConfigured, matchTotpCounter, newTotpSecret,
  provisionTotpUri, sealTotp, unsealTotp } from "./console-mfa.js";
import { fingerprint } from "./security.js";
import { consolePage, consoleScript, consoleStyles } from "./console-ui.js";
import { createRecoveryCodes, isRecoveryCode, recoveryCodeHash } from "./console-recovery.js";
import { canInvite, canReadAudit, canViewEvents, type ConsoleRole } from "./console-roles.js";

type Role="owner"|"admin"|"developer"|"billing"|"viewer";
type Principal={userId:string;email:string;accountId:string;accountSlug:string;accountName:string;role:Role;sessionId:string;token:string};
type ConsoleRequest=Request & {principal?:Principal};
const router=Router();
const credentials=z.object({email:z.email().max(254),password:z.string().min(1).max(256),
  accountSlug:z.string().regex(/^[a-z][a-z0-9-]{1,39}$/)}).strict();
const challengeRequest=z.object({challenge:z.string().regex(/^pml_[A-Za-z0-9_-]{43}$/)}).strict();
const otpRequest=challengeRequest.extend({code:z.string().regex(/^[0-9]{6}$/)});
const TOKEN_COOKIE=process.env.NODE_ENV==="production"?"__Host-pm_session":"pm_dev_session";
const PUBLIC_ORIGIN=process.env.CONSOLE_PUBLIC_ORIGIN??`http://127.0.0.1:${config.port}`;
if(process.env.PROJECTMAIL_ENABLE_CONSOLE_AUTH==="true"){
  assertMfaKeyConfigured();
  const uri=new URL(PUBLIC_ORIGIN);
  if(uri.origin!==PUBLIC_ORIGIN || (process.env.NODE_ENV==="production" && uri.protocol!=="https:"))
    throw new Error("CONSOLE_PUBLIC_ORIGIN must be an HTTPS origin for production");
  if(process.env.NODE_ENV!=="production" && uri.protocol!=="https:" && !["localhost","127.0.0.1","[::1]"].includes(uri.hostname))
    throw new Error("Insecure local console origin must be loopback-only");
}
router.use((_req,res,next)=>{
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Pragma","no-cache");
  res.setHeader("Referrer-Policy","no-referrer");
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("X-Frame-Options","DENY");
  res.setHeader("Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if(process.env.PROJECTMAIL_ENABLE_CONSOLE_AUTH!=="true"){
    res.status(404).json({error:"Not found"});return;
  }
  next();
});
function deny(res:Response){res.status(401).json({error:"Invalid credentials or session"})}
function sameOrigin(req:Request,res:Response,next:NextFunction):void{
  if(req.get("origin")!==PUBLIC_ORIGIN){res.status(403).json({error:"Origin not allowed"});return}
  if(req.get("content-type")?.split(";")[0].trim()!=="application/json"){
    res.status(415).json({error:"JSON required"});return;
  }
  next();
}
function readToken(req:Request):string|null{
  const all=(req.headers.cookie||"").split(";").map(v=>v.trim()).filter(v=>v.startsWith(TOKEN_COOKIE+"="));
  if(all.length!==1)return null;
  const token=all[0].slice(TOKEN_COOKIE.length+1);
  return validateSessionToken(token)?token:null;
}
function setSessionCookie(res:Response,token:string):void{
  const secure=process.env.NODE_ENV==="production"?"; Secure":"";
  res.setHeader("Set-Cookie",`${TOKEN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${CONSOLE_SESSION_TTL_HOURS*3600}${secure}`);
}
function clearSessionCookie(res:Response):void{
  const secure=process.env.NODE_ENV==="production"?"; Secure":"";
  res.setHeader("Set-Cookie",`${TOKEN_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
}
function csrfForToken(token:string):string{
  return createHmac("sha256",config.otpPepper).update("projectmail-console-csrf-v1:"+token).digest("hex");
}
function constantEqual(a:string,b:string):boolean{
  if(!/^[a-f0-9]{64}$/.test(a)|| !/^[a-f0-9]{64}$/.test(b))return false;
  return timingSafeEqual(Buffer.from(a,"hex"),Buffer.from(b,"hex"));
}
const challengeHash=(value:string)=>hashConsoleToken(value);
const newChallenge=()=>"pml_"+randomBytes(32).toString("base64url");
let dummyHash:Promise<string>|undefined;
async function reserveLoginAttempt(email:string):Promise<boolean>{
  const bucket=fingerprint(config.otpPepper,"console-login:"+email);
  const result=await pool.query(`
    INSERT INTO mail_console_login_attempts(bucket_hash,attempts,window_start,blocked_until)
    VALUES($1,1,now(),NULL)
    ON CONFLICT (bucket_hash) DO UPDATE SET
      attempts=CASE WHEN mail_console_login_attempts.window_start<now()-interval '15 minutes'
        AND COALESCE(mail_console_login_attempts.blocked_until,now()-interval '1 second')<=now()
        THEN 1 ELSE mail_console_login_attempts.attempts+1 END,
      window_start=CASE WHEN mail_console_login_attempts.window_start<now()-interval '15 minutes'
        AND COALESCE(mail_console_login_attempts.blocked_until,now()-interval '1 second')<=now()
        THEN now() ELSE mail_console_login_attempts.window_start END,
      blocked_until=CASE
        WHEN mail_console_login_attempts.blocked_until>now() THEN mail_console_login_attempts.blocked_until
        WHEN mail_console_login_attempts.window_start>=now()-interval '15 minutes'
          AND mail_console_login_attempts.attempts>=4 THEN now()+interval '15 minutes'
        ELSE NULL END
    RETURNING attempts,blocked_until`,[bucket]);
  const row=result.rows[0] as {attempts:number;blocked_until:Date|null};
  return row.attempts<=4&&!row.blocked_until;
}
async function clearLoginAttempt(email:string):Promise<void>{
  await pool.query("DELETE FROM mail_console_login_attempts WHERE bucket_hash=$1",
    [fingerprint(config.otpPepper,"console-login:"+email)]);
}
type Challenge={user_id:string;account_id:string;email:string;is_active:boolean;
  totp_secret_ciphertext:string|null;totp_pending_ciphertext:string|null;
  totp_pending_expires_at:Date|null;totp_last_counter:string|number;
  account_slug:string;account_name:string;role:Role};
async function getChallenge(token:string):Promise<Challenge|null>{
  const result=await pool.query(`SELECT c.user_id,c.account_id,u.email,u.is_active,
      u.totp_secret_ciphertext,u.totp_pending_ciphertext,u.totp_pending_expires_at,
      u.totp_last_counter,a.slug AS account_slug,a.display_name AS account_name,m.role
    FROM mail_console_login_challenges c
    JOIN mail_console_users u ON u.id=c.user_id
    JOIN mail_accounts a ON a.id=c.account_id
    JOIN mail_account_members m ON m.account_id=a.id AND m.user_id=u.id AND m.email=u.email
    WHERE c.token_hash=$1 AND c.expires_at>now() AND c.consumed_at IS NULL AND c.attempts<5
      AND u.is_active=true AND a.status IN ('internal','approved') LIMIT 1`,[challengeHash(token)]);
  return (result.rows[0] as Challenge|undefined)??null;
}
router.get("/",(_req,res)=>{res.type("html").send(consolePage)});
router.get("/app.js",(_req,res)=>{res.type("js").send(consoleScript)});
router.get("/app.css",(_req,res)=>{res.type("css").send(consoleStyles)});
router.post("/auth/login",sameOrigin,async(req,res,next)=>{
  try{
    const parsed=credentials.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:"Invalid request"});return}
    const email=normalizeConsoleEmail(parsed.data.email);
    if(!await reserveLoginAttempt(email)){res.status(429).json({error:"Too many login attempts"});return}
    const userResult=await pool.query(
      "SELECT id,email,password_hash,is_active,totp_secret_ciphertext FROM mail_console_users WHERE email=$1",[email]);
    const user=userResult.rows[0] as {id:string;email:string;password_hash:string;is_active:boolean;totp_secret_ciphertext:string|null}|undefined;
    dummyHash??=hashConsolePassword("projectmail-constant-dummy-passphrase!");
    const valid=await verifyConsolePassword(parsed.data.password,user?.password_hash??await dummyHash);
    if(!valid||!user?.is_active){deny(res);return}
    const grants=await pool.query(`SELECT a.id AS account_id FROM mail_account_members m
      JOIN mail_accounts a ON a.id=m.account_id
      WHERE m.user_id=$1 AND m.email=$2 AND a.slug=$3
      AND a.status IN ('internal','approved') LIMIT 1`,
      [user.id,email,parsed.data.accountSlug]);
    if(!grants.rows.length){deny(res);return}
    const challenge=newChallenge();
    await pool.query(`INSERT INTO mail_console_login_challenges(token_hash,user_id,account_id,expires_at)
      VALUES($1,$2,$3,now()+interval '5 minutes')`,
      [challengeHash(challenge),user.id,grants.rows[0].account_id]);
    await clearLoginAttempt(email);
    res.json({challenge,mfaRequired:true,enrollmentRequired:!user.totp_secret_ciphertext,expiresInSeconds:300});
  }catch(e){next(e)}
});
router.post("/auth/mfa/enroll",sameOrigin,async(req,res,next)=>{
  try{
    const parsed=challengeRequest.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:"Invalid request"});return}
    const grant=await getChallenge(parsed.data.challenge);
    if(!grant||grant.totp_secret_ciphertext){deny(res);return}
    const secret=newTotpSecret();
    const result=await pool.query(`UPDATE mail_console_users SET
      totp_pending_ciphertext=$1,totp_pending_expires_at=now()+interval '10 minutes',
      updated_at=now()
      WHERE id=$2 AND totp_secret_ciphertext IS NULL RETURNING id`,
      [sealTotp(secret),grant.user_id]);
    if(!result.rowCount){deny(res);return}
    res.json({secret,uri:provisionTotpUri(secret,grant.email),expiresInSeconds:600});
  }catch(e){next(e)}
});

const recoverSchema=challengeRequest.extend({recoveryCode:z.string().min(1).max(60)});
router.post("/auth/mfa/recover",sameOrigin,async(req,res,next)=>{
  try {
    const parsed=recoverSchema.safeParse(req.body);
    if(!parsed.success || !isRecoveryCode(parsed.data.recoveryCode)){
      res.status(400).json({error:"Invalid request"});return;
    }
    const {challenge,recoveryCode}=parsed.data;
    const db=await pool.connect();
    let sessionToken:string|null=null;
    let verifiedEmail:string|null=null;
    try {
      await db.query("BEGIN");
      const r=await db.query(`SELECT c.user_id,c.account_id,u.email,u.is_active,
        a.status,m.user_id AS member_id
        FROM mail_console_login_challenges c
        JOIN mail_console_users u ON u.id=c.user_id
        JOIN mail_accounts a ON a.id=c.account_id
        LEFT JOIN mail_account_members m ON m.account_id=a.id AND m.user_id=u.id AND m.email=u.email
        WHERE c.token_hash=$1 AND c.expires_at>now() AND c.consumed_at IS NULL
          AND c.attempts<5 FOR UPDATE OF c,u`,[challengeHash(challenge)]);
      const grant=r.rows[0] as {user_id:string;account_id:string;email:string;is_active:boolean;status:string;member_id:string|null}|undefined;
      const allowed=grant?await reserveLoginAttempt("mfa:"+grant.email):false;
      if(grant && grant.is_active && grant.member_id
          && ["internal","approved"].includes(grant.status) && allowed){
        await db.query("UPDATE mail_console_login_challenges SET attempts=attempts+1 WHERE token_hash=$1",
          [challengeHash(challenge)]);
        const used=await db.query(`UPDATE mail_console_recovery_codes SET used_at=now()
          WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id`,
          [grant.user_id,recoveryCodeHash(recoveryCode)]);
        if(used.rowCount){
          // A recovery login invalidates every older session for the user.
          await db.query("UPDATE mail_console_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL",
            [grant.user_id]);
          await db.query("UPDATE mail_console_login_challenges SET consumed_at=now() WHERE token_hash=$1",
            [challengeHash(challenge)]);
          sessionToken=newConsoleSessionToken();
          verifiedEmail=grant.email;
          await db.query(`INSERT INTO mail_console_sessions
            (token_hash,user_id,account_id,expires_at,mfa_verified_at)
            VALUES($1,$2,$3,now()+($4::integer * interval '1 hour'),now())`,
            [hashConsoleToken(sessionToken),grant.user_id,grant.account_id,CONSOLE_SESSION_TTL_HOURS]);
          await db.query(`INSERT INTO mail_audit_events(account_id,action,actor_reference)
            VALUES($1,'mfa.recovery.used',$2)`,[grant.account_id,grant.user_id]);
        }
      }
      await db.query("COMMIT");
    }catch(e){await db.query("ROLLBACK");throw e}
    finally{db.release()}
    if(!sessionToken){deny(res);return}
    if(verifiedEmail)await clearLoginAttempt("mfa:"+verifiedEmail);
    setSessionCookie(res,sessionToken);
    res.json({authenticated:true,recoveryCodeUsed:true,
      expiresInSeconds:CONSOLE_SESSION_TTL_HOURS*3600});
  }catch(e){next(e)}
});

router.post("/auth/mfa/verify",sameOrigin,async(req,res,next)=>{
  try{
    const parsed=otpRequest.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:"Invalid request"});return}
    const client=await pool.connect();
    let token:string|null=null;
    let verifiedEmail:string|null=null;
    try{
      await client.query("BEGIN");
      const lookup=await client.query(`SELECT c.user_id,c.account_id,u.email,u.is_active,
        u.totp_secret_ciphertext,u.totp_pending_ciphertext,u.totp_pending_expires_at,
        u.totp_last_counter,a.status,m.user_id AS member_id
        FROM mail_console_login_challenges c
        JOIN mail_console_users u ON u.id=c.user_id
        JOIN mail_accounts a ON a.id=c.account_id
        LEFT JOIN mail_account_members m ON m.account_id=a.id AND m.user_id=u.id AND m.email=u.email
        WHERE c.token_hash=$1 AND c.expires_at>now() AND c.consumed_at IS NULL
          AND c.attempts<5 FOR UPDATE OF c,u`,[challengeHash(parsed.data.challenge)]);
      const grant=lookup.rows[0] as (Challenge & {status:string;member_id:string|null})|undefined;
      // Throttle across ALL login challenges for this user, not just this challenge.
      const mfaAllowed=grant ? await reserveLoginAttempt("mfa:"+grant.email) : false;
      if(grant && grant.is_active && grant.member_id && ["internal","approved"].includes(grant.status) && mfaAllowed){
        await client.query("UPDATE mail_console_login_challenges SET attempts=attempts+1 WHERE token_hash=$1",
          [challengeHash(parsed.data.challenge)]);
        const pendingOk=grant.totp_pending_ciphertext&&grant.totp_pending_expires_at
          && new Date(grant.totp_pending_expires_at).getTime()>Date.now();
        const cipher=grant.totp_secret_ciphertext??(pendingOk?grant.totp_pending_ciphertext:null);
        if(cipher){
          const counter=matchTotpCounter(unsealTotp(cipher),parsed.data.code,Date.now(),Number(grant.totp_last_counter));
          if(counter!==null){
            await client.query(`UPDATE mail_console_users SET
              totp_secret_ciphertext=COALESCE(totp_secret_ciphertext,$2),
              totp_pending_ciphertext=NULL,totp_pending_expires_at=NULL,
              totp_last_counter=$3,updated_at=now()
              WHERE id=$1`,[grant.user_id,cipher,counter]);
            await client.query("UPDATE mail_console_login_challenges SET consumed_at=now() WHERE token_hash=$1",
              [challengeHash(parsed.data.challenge)]);
            token=newConsoleSessionToken();
            verifiedEmail=grant.email;
            await client.query(`INSERT INTO mail_console_sessions
              (token_hash,user_id,account_id,expires_at,mfa_verified_at)
              VALUES($1,$2,$3,now()+($4::integer * interval '1 hour'),now())`,
              [hashConsoleToken(token),grant.user_id,grant.account_id,CONSOLE_SESSION_TTL_HOURS]);
          }
        }
      }
      await client.query("COMMIT");
    }catch(e){await client.query("ROLLBACK");throw e}
    finally{client.release()}
    if(!token){deny(res);return}
    if(verifiedEmail)await clearLoginAttempt("mfa:"+verifiedEmail);
    setSessionCookie(res,token);
    res.json({authenticated:true,expiresInSeconds:CONSOLE_SESSION_TTL_HOURS*3600});
  }catch(e){next(e)}
});
async function requireSession(req:ConsoleRequest,res:Response,next:NextFunction):Promise<void>{
  const token=readToken(req);
  if(!token){deny(res);return}
  const result=await pool.query(`SELECT s.id AS session_id,u.id AS user_id,u.email,
      a.id AS account_id,a.slug AS account_slug,a.display_name AS account_name,m.role
    FROM mail_console_sessions s
    JOIN mail_console_users u ON u.id=s.user_id AND u.is_active=true
    JOIN mail_accounts a ON a.id=s.account_id AND a.status IN ('internal','approved')
    JOIN mail_account_members m ON m.account_id=a.id AND m.user_id=u.id AND m.email=u.email
    WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now()
      AND s.mfa_verified_at IS NOT NULL LIMIT 1`,[hashConsoleToken(token)]);
  const found=result.rows[0] as {session_id:string;user_id:string;email:string;
    account_id:string;account_slug:string;account_name:string;role:Role}|undefined;
  if(!found){deny(res);return}
  req.principal={
    token,sessionId:found.session_id,userId:found.user_id,email:found.email,
    accountId:found.account_id,accountSlug:found.account_slug,
    accountName:found.account_name,role:found.role
  };
  next();
}
router.use((req,res,next)=>{void requireSession(req as ConsoleRequest,res,next).catch(next)});
router.get("/me",(req,res)=>{
  const p=(req as ConsoleRequest).principal!;
  res.json({user:{email:p.email,role:p.role},account:{slug:p.accountSlug,name:p.accountName}});
});
router.get("/auth/csrf",(req,res)=>{
  res.json({csrfToken:csrfForToken((req as ConsoleRequest).principal!.token)});
});
router.get("/projects",async(req,res,next)=>{
  try{
    const p=(req as ConsoleRequest).principal!;
    const projects=await pool.query(`SELECT id,slug,display_name,active,sender_email
      FROM mail_projects WHERE account_id=$1 ORDER BY created_at DESC LIMIT 100`,[p.accountId]);
    res.json({projects:projects.rows});
  }catch(e){next(e)}
});
router.get("/domains",async(req,res,next)=>{
  try{
    const p=(req as ConsoleRequest).principal!;
    const result=await pool.query(`SELECT domain,status,verified_at
      FROM mail_sender_domains WHERE account_id=$1 ORDER BY domain LIMIT 100`,[p.accountId]);
    res.json({domains:result.rows});
  }catch(e){next(e)}
});
router.get("/summary",async(req,res,next)=>{
  try{
    const p=(req as ConsoleRequest).principal!;
    const stats=await pool.query(`SELECT m.status,COUNT(*)::int AS count
      FROM mail_messages m JOIN mail_projects pr ON pr.id=m.project_id
      WHERE pr.account_id=$1 GROUP BY m.status`,[p.accountId]);
    res.json({statuses:stats.rows,note:"ACCEPTED means SMTP submission, not inbox delivery"});
  }catch(e){next(e)}
});
router.post("/auth/logout",sameOrigin,async(req,res,next)=>{
  try{
    const p=(req as ConsoleRequest).principal!;
    if(!constantEqual(req.get("x-projectmail-csrf")??"",csrfForToken(p.token))){
      res.status(403).json({error:"CSRF verification failed"});return;
    }
    await pool.query("UPDATE mail_console_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL",[p.sessionId]);
    clearSessionCookie(res);res.status(204).end();
  }catch(e){next(e)}
});
export default router;
