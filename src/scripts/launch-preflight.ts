import "dotenv/config";
import { validateLaunchEnvironment,validateLaunchDns,type LaunchProfile } from "../launch-readiness.js";

const profile=(process.argv.includes("--commercial")?"commercial":"internal") as LaunchProfile;
const withDns=process.argv.includes("--dns");
const checks=validateLaunchEnvironment(process.env,profile);
if(withDns)checks.push(...await validateLaunchDns(process.env));
for(const c of checks){
 console.log((c.pass?"PASS":"FAIL")+" "+c.name+": "+c.detail);
}
const failures=checks.filter(c=>!c.pass);
console.log("ProjectMail "+profile+" release preflight:",failures.length?"BLOCKED":"CONFIGURATION CHECKS PASSED",
 "(checks="+checks.length+",failed="+failures.length+")");
if(!failures.length)console.log("Still required: authenticated STARTTLS, port-25 test, SPF/DKIM/DMARC header inspection, recipient bounce recovery, open-relay rejection, external Gmail/Outlook smoke, backups and operator sign-off.");
if(failures.length)process.exitCode=2;
