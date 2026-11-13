import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { seal, unseal } from "./security.js";

const ABC="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function toBase32(bytes:Buffer):string {
  let bits=0,value=0,result="";
  for(const b of bytes){
    value=(value<<8)|b;bits+=8;
    while(bits>=5){result+=ABC[(value>>>(bits-=5))&31]}
  }
  if(bits>0)result+=ABC[(value<<(5-bits))&31];
  return result;
}
export function fromBase32(value:string):Buffer {
  if(!/^[A-Z2-7]{16,64}$/.test(value))throw Error("Invalid TOTP secret");
  let bits=0,n=0;const bytes:number[]=[];
  for(const ch of value){
    n=(n<<5)|ABC.indexOf(ch);bits+=5;
    if(bits>=8){bytes.push((n>>>(bits-=8))&255)}
  }
  return Buffer.from(bytes);
}
export function newTotpSecret():string{return toBase32(randomBytes(20))}
export function totpCode(secret:string,counter:number,digits=6):string {
  if(!Number.isSafeInteger(counter)||counter<0)throw Error("Bad time counter");
  if(digits!==6 && digits!==8)throw Error("Bad TOTP digits");
  const c=Buffer.alloc(8);c.writeBigUInt64BE(BigInt(counter));
  const h=createHmac("sha1",fromBase32(secret)).update(c).digest();
  const p=h[h.length-1]&15;
  const number=(h.readUInt32BE(p)&0x7fffffff)%(10**digits);
  return number.toString().padStart(digits,"0");
}
export function matchTotpCounter(
  secret:string,code:unknown,now=Date.now(),lastUsed=-1
):number|null{
  if(typeof code!=="string"||!/^[0-9]{6}$/.test(code))return null;
  const current=Math.floor(now/30_000);
  const supplied=Buffer.from(code,"utf8");
  for(const delta of [-1,0,1]){
    const counter=current+delta;
    if(counter<=lastUsed||counter<0)continue;
    const expected=Buffer.from(totpCode(secret,counter),"utf8");
    if(timingSafeEqual(expected,supplied))return counter;
  }
  return null;
}
export function provisionTotpUri(secret:string,email:string):string{
  const label=encodeURIComponent("ProjectMail:"+email);
  return `otpauth://totp/${label}?secret=${secret}&issuer=ProjectMail&algorithm=SHA1&digits=6&period=30`;
}
function mfaEncryptionKey():string{
  const key=process.env.CONSOLE_MFA_ENCRYPTION_KEY_BASE64||"";
  if(Buffer.from(key,"base64").length!==32)
    throw new Error("CONSOLE_MFA_ENCRYPTION_KEY_BASE64 must encode 32 private random bytes");
  if(key===process.env.MAIL_ENCRYPTION_KEY_BASE64)
    throw new Error("Console MFA and email queue must use distinct encryption keys");
  return key;
}
export function sealTotp(secret:string):string{return seal(secret,mfaEncryptionKey())}
export function unsealTotp(ciphertext:string):string{return unseal(ciphertext,mfaEncryptionKey())}
export function assertMfaKeyConfigured():void{void mfaEncryptionKey()}
