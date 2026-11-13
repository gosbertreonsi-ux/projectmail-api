import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { domainToASCII } from "node:url";

export type TxtLookup = (hostname:string)=>Promise<string[][]>;
const proofPrefix="pmv1_";
const challengeHost="_projectmail-verification";

export function normalizeSenderDomain(input:string):string {
  if(typeof input!=="string" || input.length>320)throw new Error("Invalid sender domain");
  const trimmed=input.trim().toLowerCase().replace(/\.$/,"");
  // domainToASCII can normalize away path-like text; reject non-host syntax first.
  if(/[\\/?#:@%\s]/u.test(trimmed))throw new Error("Invalid sender domain");
  const normalized=domainToASCII(trimmed);
  if(!normalized||normalized.length>253)throw new Error("Invalid sender domain");
  const parts=normalized.split(".");
  if(parts.length<2 || parts.some(p=>p.length===0 || p.length>63 ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(p)))
    throw new Error("Invalid sender domain");
  const tld=parts.at(-1)!;
  if(!/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(tld) ||
    ["local","localhost","test","example","invalid","internal"].includes(tld))
    throw new Error("Publicly delegable sender domain required");
  return normalized;
}
export function challengeName(domain:string):string {
  return challengeHost+"."+normalizeSenderDomain(domain);
}
export function proofDigest(value:string):string {
  return createHash("sha256").update(value,"utf8").digest("hex");
}
export function newDomainProof(domain:string):{recordName:string;txtValue:string;tokenHash:string}{
  const txtValue=proofPrefix+randomBytes(24).toString("base64url");
  return {recordName:challengeName(domain),txtValue,tokenHash:proofDigest(txtValue)};
}
export function isMatchingProof(tokenHash:string,txtRecords:string[][]):boolean {
  if(!/^[a-f0-9]{64}$/.test(tokenHash))return false;
  const expected=Buffer.from(tokenHash,"hex");
  for(const segments of txtRecords){
    const value=segments.join("").trim();
    if(!value.startsWith(proofPrefix))continue;
    const actual=Buffer.from(proofDigest(value),"hex");
    if(timingSafeEqual(expected,actual))return true;
  }
  return false;
}
export async function hasVerifiedDnsProof(
  domain:string,tokenHash:string,lookupTxt:TxtLookup=resolveTxt
):Promise<boolean>{
  const fqdn=challengeName(domain);
  try{return isMatchingProof(tokenHash,await lookupTxt(fqdn))}
  catch(e){
    // No verified record (NXDOMAIN, SERVFAIL or temporary resolver issue).
    // Keep domain pending until a future explicit verification attempt.
    return false;
  }
}
