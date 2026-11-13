import "dotenv/config";
import fs from "node:fs/promises";
import pg from "pg";
import {parseTrustedFeedback,applyTrustedFeedback} from "../delivery-feedback.js";

if(process.env.PROJECTMAIL_FEEDBACK_IMPORT_ENABLED!=="true"){
  throw Error("Trusted import disabled. Set PROJECTMAIL_FEEDBACK_IMPORT_ENABLED=true in trusted operator shell only.");
}
if(process.env.NODE_ENV==="production" && process.env.PROJECTMAIL_FEEDBACK_PRODUCTION_APPROVED!=="true")
  throw Error("Production imports require separate explicit operator authorization.");
const path=process.argv[2];
if(!path || process.argv.length!==3)throw Error("Usage: npm run feedback:import -- /absolute/path/verified-mta-event.json");
const stat=await fs.stat(path);
if(!stat.isFile()||stat.size>1024*1024||stat.size<2)throw Error("Invalid feedback file size");
const items=parseTrustedFeedback(JSON.parse(await fs.readFile(path,"utf8")));
const url=process.env.DATABASE_URL;
if(!url)throw Error("DATABASE_URL is required");
const db=new pg.Client({connectionString:url});
await db.connect();
try{
  await db.query("BEGIN");
  const result=await applyTrustedFeedback(db,items);
  await db.query("COMMIT");
  console.log("Verified feedback imported:",result.inserted,"already recorded:",result.duplicates);
}catch(e){
  await db.query("ROLLBACK");
  throw e;
}finally{await db.end()}
