import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { pool } from "./db.js";
import { config } from "./config.js";
import {
  CONSOLE_SESSION_TTL_HOURS, hashConsolePassword, hashConsoleToken,
  newConsoleSessionToken, normalizeConsoleEmail, validateSessionToken,
  verifyConsolePassword
} from "./console-crypto.js";
import { fingerprint } from "./security.js";

const router=Router();
type Role="owner"|"admin"|"developer"|"billing"|"viewer";
type Principal={userId:string;email:string;accountId:string;accountSlug:string;accountName:string;role:Role;sessionId:string};
type ConsoleRequest=Request & { principal?:Principal };
const credentials=z.object({
  email:z.email().max(254),
  password:z.string().min(1).max(256),
  accountSlug:z.string().regex(/^[a-z][a-z0-9-]{1,39}$/)
}).strict();
function deny(res:Response):void{
  res.status(401).json({error:"Invalid credentials or session"});
}
router.use((_req,res,next)=>{
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Pragma","no-cache");
  if(process.env.PROJECTMAIL_ENABLE_CONSOLE_AUTH!=="true"){
    res.status(404).json({error:"Not found"});return;
  }
  next();
});

let dummyHash:Promise<string>|undefined;
async function reserveLoginAttempt(email:string):Promise<boolean>{
  // Per normalized email, across accounts. Avoid storing plaintext identifiers.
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
  return row.attempts<=4 && !row.blocked_until;
}
async function clearLoginAttempt(email:string):Promise<void>{
  const bucket=fingerprint(config.otpPepper,"console-login:"+email);
  await pool.query("DELETE FROM mail_console_login_attempts WHERE bucket_hash=$1",[bucket]);
}
router.post("/auth/login",async(req,res)=>{
  const parsed=credentials.safeParse(req.body);
  if(!parsed.success){res.status(400).json({error:"Invalid request"});return}
  const {password,accountSlug}=parsed.data;
  const email=normalizeConsoleEmail(parsed.data.email);
  if(!await reserveLoginAttempt(email)){
    res.status(429).json({error:"Too many login attempts. Try again later."});return;
  }
  const userResult=await pool.query(`SELECT id,email,password_hash,is_active
      FROM mail_console_users WHERE email=$1`,[email]);
  const user=userResult.rows[0] as {id:string;email:string;password_hash:string;is_active:boolean}|undefined;
  dummyHash??=hashConsolePassword("unused-dummy-password-please-do-not-use!");
  const match=await verifyConsolePassword(password,user?.password_hash??await dummyHash);
  if(!user || !match || !user.is_active){deny(res);return}
  const grants=await pool.query(`SELECT a.id AS account_id,a.slug,a.display_name,m.role
    FROM mail_account_members m
    JOIN mail_accounts a ON a.id=m.account_id
    WHERE m.user_id=$1 AND m.email=$2 AND a.slug=$3
      AND a.status IN ('internal','approved') LIMIT 1`,[user.id,email,accountSlug]);
  const grant=grants.rows[0] as {account_id:string;slug:string;display_name:string;role:Role}|undefined;
  if(!grant){deny(res);return}
  const token=newConsoleSessionToken();
  await pool.query(`INSERT INTO mail_console_sessions(token_hash,user_id,account_id,expires_at)
     VALUES($1,$2,$3,now()+($4::integer * interval '1 hour'))`,
    [hashConsoleToken(token),user.id,grant.account_id,CONSOLE_SESSION_TTL_HOURS]);
  await clearLoginAttempt(email);
  // Bearer token returned once. Clients must keep in memory; never localStorage.
  res.status(200).json({
    token,tokenType:"Bearer",expiresInSeconds:CONSOLE_SESSION_TTL_HOURS*3600,
    account:{slug:grant.slug,name:grant.display_name},
    member:{email:user.email,role:grant.role}
  });
});

async function requireConsoleSession(req:ConsoleRequest,res:Response,next:NextFunction):Promise<void>{
  const authorization=req.header("authorization")??"";
  if(!authorization.startsWith("Bearer ")){deny(res);return}
  const token=authorization.slice(7);
  if(!validateSessionToken(token)){deny(res);return}
  const result=await pool.query(`SELECT s.id AS session_id,u.id AS user_id,u.email,a.id AS account_id,
      a.slug AS account_slug,a.display_name AS account_name,m.role
    FROM mail_console_sessions s
    JOIN mail_console_users u ON u.id=s.user_id AND u.is_active=true
    JOIN mail_accounts a ON a.id=s.account_id AND a.status IN ('internal','approved')
    JOIN mail_account_members m ON m.account_id=a.id AND m.user_id=u.id AND m.email=u.email
    WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() LIMIT 1`,
    [hashConsoleToken(token)]);
  const row=result.rows[0] as {session_id:string;user_id:string;email:string;account_id:string;account_slug:string;account_name:string;role:Role}|undefined;
  if(!row){deny(res);return}
  req.principal={
    sessionId:row.session_id,userId:row.user_id,email:row.email,
    accountId:row.account_id,accountSlug:row.account_slug,accountName:row.account_name,role:row.role
  };
  next();
}
router.use((req,res,next)=>{void requireConsoleSession(req as ConsoleRequest,res,next).catch(next)});
router.get("/me",(req,res)=>{
  const p=(req as ConsoleRequest).principal!;
  res.json({user:{email:p.email,role:p.role},account:{slug:p.accountSlug,name:p.accountName}});
});
router.get("/projects",async(req,res)=>{
  const p=(req as ConsoleRequest).principal!;
  const projects=await pool.query(`SELECT id,slug,display_name,active,sender_email
    FROM mail_projects WHERE account_id=$1 ORDER BY created_at DESC LIMIT 100`,[p.accountId]);
  res.json({projects:projects.rows});
});
router.post("/auth/logout",async(req,res)=>{
  const p=(req as ConsoleRequest).principal!;
  await pool.query("UPDATE mail_console_sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL",[p.sessionId]);
  res.status(204).end();
});
export default router;
