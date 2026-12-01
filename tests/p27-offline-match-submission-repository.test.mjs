import test from "node:test";
import assert from "node:assert/strict";
import { D1OfflineMatchSubmissionRepository } from "../src/cloudflare/offline-match-submission-repository.js";

const account="11111111-1111-4111-8111-111111111111", player="FRP-123456";
function fakeDb({identity=true}={}) {
 const rows=new Map();
 return {rows,prepare(sql){return {bind(...args){this.args=args;return this;},async first(){
  if(sql.includes("FROM p27_player_identities"))return identity?{valid:1}:null;
  if(sql.includes("SELECT player_id,match_id,review_status"))return rows.get(this.args[1])||null;
  if(sql.includes("SELECT account_id, player_id, match_id, review_status, evidence_json")){const row=rows.get(this.args[0]);return row?{...row}:null;}
  if(sql.includes("SELECT account_id FROM p27_offline_match_submissions"))return [...rows.values()].find(r=>r.player_id===this.args[0]&&r.match_id===this.args[1])||null;
  if(sql.includes("SELECT review_status FROM p27_offline_match_submissions")){const row=rows.get(this.args[0]);return row?{review_status:row.review_status}:null;}
  return null;
 },async all(){return {results:[...rows.values()].filter(r=>r.review_status==="pending_review")};},
 async run(){
  if(sql.startsWith("UPDATE p27_offline_match_submissions")){
   const status=sql.includes("review_status = 'accepted'")?"accepted":"rejected";
   const [reviewedAt,note,operationId]=this.args,row=rows.get(operationId);
   if(!row||row.review_status!=="pending_review")return {meta:{changes:0}};
   row.review_status=status;row.reviewed_at=reviewedAt;row.review_note=note;return {meta:{changes:1}};
  }
  const [accountId,playerId,operationId,matchId,submittedAt,evidence]=this.args;
  if([...rows.values()].some(r=>r.player_id===playerId&&r.match_id===matchId)||rows.has(operationId))return {meta:{changes:0}};
  rows.set(operationId,{account_id:accountId,player_id:playerId,operation_id:operationId,match_id:matchId,submitted_at:submittedAt,review_status:"pending_review",evidence_json:evidence});return {meta:{changes:1}};
 }};}};
}
const sample={operationId:"offline-operation-000001",matchId:"offline-match-0001",result:"win",source:"offline-unverified",stats:{passes:5,completedPasses:8,goals:2},rating:8.3,playerOfMatch:true};
test("offline submission persists as pending review and sanitizes evidence",async()=>{
 const db=fakeDb(),repo=new D1OfflineMatchSubmissionRepository(db,{now:()=>123});
 const result=await repo.submit(account,player,sample);
 assert.deepEqual(result,{acceptedForReview:true,duplicate:false,status:"pending_review"});
 const row=db.rows.get(sample.operationId),evidence=JSON.parse(row.evidence_json);
 assert.equal(row.review_status,"pending_review");assert.equal(row.submitted_at,123);
 assert.equal(evidence.source,"offline-unverified");assert.equal(evidence.stats.completedPasses,5);
 assert.equal(db.rows.size,1);
});
test("submission retries are idempotently acknowledged",async()=>{
 const db=fakeDb(),repo=new D1OfflineMatchSubmissionRepository(db);
 await repo.submit(account,player,sample);
 assert.deepEqual(await repo.submit(account,player,sample),{acceptedForReview:true,duplicate:true,status:"pending_review"});
 assert.equal(db.rows.size,1);
});
test("submission rejects operation IDs that the admin review route cannot address",async()=>{
 const repo=new D1OfflineMatchSubmissionRepository(fakeDb());
 await assert.rejects(repo.submit(account,player,{...sample,operationId:"bad operation id 123"}),/INVALID_OFFLINE_SUBMISSION/);
});
test("evidence text strips markup and ASCII control characters",async()=>{
 const db=fakeDb(),repo=new D1OfflineMatchSubmissionRepository(db);
 await repo.submit(account,player,{...sample,teamName:"<Club>"+String.fromCharCode(0)+" A"});
 const evidence=JSON.parse(db.rows.get(sample.operationId).evidence_json);
 assert.equal(evidence.teamName,"Club A");
});
test("submission rejects unbound identity and malformed operation",async()=>{
 const repo=new D1OfflineMatchSubmissionRepository(fakeDb({identity:false}));
 await assert.rejects(repo.submit(account,player,sample),/PLAYER_IDENTITY_MISMATCH/);
 await assert.rejects(repo.submit(account,player,{...sample,operationId:"short"}),/INVALID_OFFLINE_SUBMISSION/);
});
test("official match repository remains untouched by offline evidence",async()=>{
 const db=fakeDb(),repo=new D1OfflineMatchSubmissionRepository(db);
 await repo.submit(account,player,sample);
 assert.equal(db.rows.size,1);
 assert.equal([...db.rows.values()][0].review_status,"pending_review");
});

test("admin acceptance promotes only reviewed evidence through the trusted career repository",async()=>{
 const db=fakeDb(),repo=new D1OfflineMatchSubmissionRepository(db,{now:()=>456});
 await repo.submit(account,player,sample);
 let calls=0;
 const career={recordFinalizedMatch:async(a,p,m)=>{
  calls++;assert.equal(a,account);assert.equal(p,player);
  assert.deepEqual(m,{
   matchId:sample.matchId,result:"win",finalizedAt:null,name:"",teamName:"",opponent:"",
   role:"MID",minutesPlayedMs:0,rating:8.3,cleanSheet:false,playerOfMatch:true,
   stats:{goals:2,assists:0,shots:0,passes:5,completedPasses:5,tackles:0,interceptions:0,saves:0},
  });
 }};
 assert.deepEqual(await repo.review(sample.operationId,"accept","manually checked",career),{reviewed:true,duplicate:false,status:"accepted"});
 assert.equal(calls,1);assert.equal(db.rows.get(sample.operationId).review_status,"accepted");
 assert.deepEqual(await repo.review(sample.operationId,"accept","",career),{reviewed:true,duplicate:true,status:"accepted"});
 assert.equal(calls,2,"retry re-runs the idempotent canonical insertion after accepted decision");
});
test("accepted decision can retry canonical promotion after a transient failure",async()=>{
 const db=fakeDb(),repo=new D1OfflineMatchSubmissionRepository(db);
 await repo.submit(account,player,sample);
 let calls=0;
 const career={recordFinalizedMatch:async()=>{calls++;if(calls===1)throw Error("temporary database failure");}};
 await assert.rejects(repo.review(sample.operationId,"accept","",career),/temporary database failure/);
 assert.equal(db.rows.get(sample.operationId).review_status,"accepted");
 assert.deepEqual(await repo.review(sample.operationId,"accept","",career),{reviewed:true,duplicate:true,status:"accepted"});
 assert.equal(calls,2);
});
test("accept and reject race cannot create conflicting official decision",async()=>{
 const db=fakeDb(),repo=new D1OfflineMatchSubmissionRepository(db);
 await repo.submit(account,player,sample);
 let promotions=0;
 const career={recordFinalizedMatch:async()=>{promotions++;}};
 const results=await Promise.allSettled([
  repo.review(sample.operationId,"accept","",career),
  repo.review(sample.operationId,"reject","",career),
 ]);
 const finalStatus=db.rows.get(sample.operationId).review_status;
 assert.ok(["accepted","rejected"].includes(finalStatus));
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
 assert.equal(promotions,finalStatus==="accepted"?1:0);
});
test("admin rejection leaves canonical career unchanged",async()=>{
 const db=fakeDb(),repo=new D1OfflineMatchSubmissionRepository(db);
 await repo.submit(account,player,sample);
 let calls=0;
 assert.deepEqual(await repo.review(sample.operationId,"reject","evidence invalid",{recordFinalizedMatch:async()=>calls++}),{reviewed:true,duplicate:false,status:"rejected"});
 assert.equal(calls,0);assert.equal(db.rows.get(sample.operationId).review_status,"rejected");
});
