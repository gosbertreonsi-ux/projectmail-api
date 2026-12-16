import "dotenv/config";
import pg from "pg";
import { hostedPilotErrors } from "../hosted-pilot.js";
import { checkSchema } from "../schema-readiness.js";
const errors=hostedPilotErrors(process.env);
for(const error of errors)console.error("FAIL "+error);
if(errors.length){process.exitCode=2}
else{
 console.log("PASS hosted pilot configuration");
 if(process.argv.includes("--db")){
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:8000,query_timeout:10000});
  try{
   if(!await checkSchema(pool)){console.error("FAIL migration ledger mismatch");process.exitCode=2}
   else console.log("PASS dedicated database schema ledger");
  }catch{console.error("FAIL database unavailable or schema missing");process.exitCode=2}
  finally{await pool.end()}
 }
 console.log("Provider sender verification and real inbox tests remain manual launch gates.");
}
