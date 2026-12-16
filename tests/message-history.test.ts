import test from "node:test";
import assert from "node:assert/strict";
import { projectHistoryQuery, consoleHistoryQuery, listMessageHistory } from "../src/message-history.ts";
import type { Pool } from "pg";
test("history query bounds and filters",()=>{
 assert.deepEqual(projectHistoryQuery.parse({}),{limit:25,offset:0});
 assert.equal(projectHistoryQuery.parse({limit:"100",offset:"10000",status:"FAILED"}).limit,100);
 for(const query of [{limit:"0"},{limit:"101"},{limit:["1","2"]},{offset:"-1"},{offset:"10001"},{status:"DELIVERED"},{projectId:"not-allowed"},{accountId:"x"}]){
  assert.equal(projectHistoryQuery.safeParse(query).success,false);
 }
 assert.equal(consoleHistoryQuery.safeParse({projectId:"bad"}).success,false);
});
test("history query uses authenticated scope and bounded pages",async()=>{
 let params:unknown[]=[];
 const pool={query:async(_sql:string,values:unknown[])=>{params=values;return {rows:[{id:1},{id:2}]}}} as unknown as Pool;
 const result=await listMessageHistory(pool,{accountId:"account"},consoleHistoryQuery.parse({limit:"1"}));
 assert.deepEqual(params,["account",null,null,null,2,0]);
 assert.deepEqual(result.messages,[{id:1}]);assert.equal(result.nextOffset,1);
});
