import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
const COST=32768, BLOCK=8, PARALLEL=1, KEY_BYTES=32;
const OPTIONS={N:COST,r:BLOCK,p:PARALLEL,maxmem:64*1024*1024};
const VERSION="scrypt_v1";
function derive(password:string,salt:Buffer):Promise<Buffer> {
  return new Promise((resolve,reject)=>scryptCallback(password,salt,KEY_BYTES,OPTIONS,(error,derived)=>{
    if(error)reject(error);else resolve(derived as Buffer);
  }));
}
export const CONSOLE_SESSION_TTL_HOURS=12;

export function validateConsolePassword(password:unknown):asserts password is string {
  if(typeof password!=="string" || password.length<16 || Buffer.byteLength(password,"utf8")>256)
    throw new Error("Password must be 16 or more characters, up to 256 UTF-8 bytes");
}
export function normalizeConsoleEmail(value:string):string {
  const email=value.trim().toLowerCase();
  if(email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new Error("Invalid email");
  return email;
}
export async function hashConsolePassword(password:string):Promise<string> {
  validateConsolePassword(password);
  const salt=randomBytes(24);
  const digest=await derive(password,salt);
  return [VERSION,salt.toString("base64url"),digest.toString("base64url")].join("$");
}
export async function verifyConsolePassword(password:unknown,stored:string):Promise<boolean> {
  if(typeof password!=="string" || Buffer.byteLength(password,"utf8")>256) return false;
  const fields=stored.split("$");
  if(fields.length!==3 || fields[0]!==VERSION)return false;
  const salt=Buffer.from(fields[1],"base64url");
  const expected=Buffer.from(fields[2],"base64url");
  if(salt.length!==24 || expected.length!==KEY_BYTES)return false;
  const actual=await derive(password,salt);
  return timingSafeEqual(expected,actual);
}
export function newConsoleSessionToken():string {
  return "pcs_"+randomBytes(32).toString("base64url");
}
export function hashConsoleToken(token:string):string {
  return createHash("sha256").update(token,"utf8").digest("hex");
}
export function validateSessionToken(value:unknown):value is string {
  return typeof value==="string" && /^pcs_[A-Za-z0-9_-]{43}$/.test(value);
}
