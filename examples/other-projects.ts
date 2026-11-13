/** Call this only from Node.js server routes (never client React components). */
import { ProjectMailClient } from "../src/sdk/projectmail.js";
const mail = new ProjectMailClient(process.env.MAIL_API_URL!,process.env.MAIL_API_KEY!);
// LeeHub: welcome email after account confirmation.
export async function welcomeLeeHub(email:string,userId:string) {
  return mail.send({to:email,template:"welcome",data:{appName:"LeeHub Media"},idempotencyKey:`leehub-welcome-${userId}`});
}
// AskDocs: use ProjectMail as the OTP authority for a new auth flow.
export async function askDocsIssueVerification(email:string,signupId:string) {
  return mail.issueOtp({email,appName:"AskDocs",purpose:"email_verification",idempotencyKey:`askdocs-signup-${signupId}`});
}
// AskDocs auth code should call verifyOtp() and update its user record only on verified:true.
