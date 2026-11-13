import { createHash, randomBytes } from "node:crypto";

const CODE_PREFIX="pmr_";
const CODE_RE=/^pmr_[0-9a-f]{40}$/;
export const RECOVERY_CODE_COUNT=10;

export function createRecoveryCodes(count=RECOVERY_CODE_COUNT):string[]{
  if(!Number.isSafeInteger(count)||count<1||count>20)throw Error("Invalid recovery count");
  return Array.from({length:count},()=>CODE_PREFIX+randomBytes(20).toString("hex"));
}
export function isRecoveryCode(value:unknown):value is string{
  return typeof value==="string" && CODE_RE.test(value);
}
export function recoveryCodeHash(value:string):string{
  // Codes carry 160 bits of entropy, so hashing suffices; never store plaintext.
  if(!isRecoveryCode(value))throw Error("Invalid recovery code");
  return createHash("sha256").update("projectmail-recovery-v1:"+value,"utf8").digest("hex");
}
