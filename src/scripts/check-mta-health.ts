/** Read-only operational health probe for trusted operator cron/monitoring. */
import "dotenv/config";
import pg from "pg";
import {getMtaHealth,operationalWarnings} from "../mta-health.js";
if(process.env.PROJECTMAIL_OPERATOR_HEALTH_ENABLED!=="true")
 throw Error("Operator health CLI is disabled by default");
if(!process.env.DATABASE_URL)throw Error("Dedicated ProjectMail DATABASE_URL required");
const db=new pg.Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try{
 const snapshot=await getMtaHealth(db);
 const alerts=operationalWarnings(snapshot);
 console.log(JSON.stringify({service:"ProjectMail",health:alerts.length?"attention":"ok",snapshot,alerts}));
 if(alerts.length)process.exitCode=2;
}finally{await db.end()}
