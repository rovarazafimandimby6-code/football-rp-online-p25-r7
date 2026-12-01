const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, PLAYER=/^FRP-[0-9]{6}$/;
const clean=(v,n)=>typeof v==="string"?v.replace(/[<>\u0000-\u001f\u007f]/g,"").trim().slice(0,n):"";
const count=v=>Number.isSafeInteger(v)&&v>=0?Math.min(v,1000000):0;
export class D1OfflineMatchSubmissionRepository {
 constructor(db,{now=()=>Date.now()}={}){if(!db||typeof db.prepare!=="function")throw Error("D1_DATABASE_BINDING_REQUIRED");this.db=db;this.now=now;}
 normalize(accountId,playerId,input={}){
 if(!UUID.test(accountId||"")||!PLAYER.test(playerId||""))throw Error("INVALID_OFFLINE_SUBMISSION_IDENTITY");
 if(!input||typeof input!=="object"||Array.isArray(input)||typeof input.operationId!=="string"||!/^[a-z0-9_-]{16,128}$/i.test(input.operationId)||typeof input.matchId!=="string"||!input.matchId.trim()||input.matchId.length>64||!["win","draw","loss"].includes(input.result))throw Error("INVALID_OFFLINE_SUBMISSION");
 const stats={};for(const k of ["goals","assists","shots","passes","completedPasses","tackles","interceptions","saves"])stats[k]=count(input.stats?.[k]);stats.completedPasses=Math.min(stats.completedPasses,stats.passes);
 return {operationId:input.operationId,matchId:input.matchId.trim(),source:"offline-unverified",result:input.result,finalizedAt:Number.isSafeInteger(input.finalizedAt)&&input.finalizedAt>=0?input.finalizedAt:null,teamName:clean(input.teamName,48),opponent:clean(input.opponent,48),role:["GK","DEF","MID","FWD"].includes(input.role)?input.role:"MID",minutesPlayedMs:Math.min(600000,count(input.minutesPlayedMs)),rating:Number.isFinite(input.rating)?Math.round(Math.max(1,Math.min(10,input.rating))*10)/10:null,cleanSheet:input.cleanSheet===true,playerOfMatch:input.playerOfMatch===true,stats};
 }
 async submit(accountId,playerId,input){
 const ev=this.normalize(accountId,playerId,input),ident=await this.db.prepare("SELECT 1 AS valid FROM p27_player_identities WHERE account_id = ? AND player_id = ?").bind(accountId,playerId).first();
 if(!ident)throw Error("PLAYER_IDENTITY_MISMATCH");
 const ins=await this.db.prepare("INSERT INTO p27_offline_match_submissions(account_id,player_id,operation_id,match_id,submitted_at,review_status,evidence_json) VALUES(?,?,?,?,?,'pending_review',?) ON CONFLICT DO NOTHING").bind(accountId,playerId,ev.operationId,ev.matchId,this.now(),JSON.stringify(ev)).run();
 if(Number(ins?.meta?.changes)===1)return {acceptedForReview:true,duplicate:false,status:"pending_review"};
 const prior=await this.db.prepare("SELECT player_id,match_id,review_status FROM p27_offline_match_submissions WHERE account_id=? AND operation_id=?").bind(accountId,ev.operationId).first();
 if(prior&&prior.player_id===playerId&&prior.match_id===ev.matchId)return {acceptedForReview:true,duplicate:true,status:prior.review_status};
 const same=await this.db.prepare("SELECT account_id FROM p27_offline_match_submissions WHERE player_id=? AND match_id=?").bind(playerId,ev.matchId).first();
 if(same&&same.account_id!==accountId)throw Error("OFFLINE_SUBMISSION_IDENTITY_CONFLICT");throw Error("OFFLINE_SUBMISSION_DUPLICATE_CONFLICT");
 }
  async pendingReview({ limit = 50 } = {}) {
    const safeLimit = Number.isSafeInteger(limit) ? Math.max(1, Math.min(100, limit)) : 50;
    const rows = await this.db.prepare(
      "SELECT account_id, player_id, operation_id, match_id, submitted_at, review_status, evidence_json " +
      "FROM p27_offline_match_submissions WHERE review_status = 'pending_review' ORDER BY submitted_at ASC LIMIT ?"
    ).bind(safeLimit).all();
    return (rows?.results || []).map(row => ({
      accountId: row.account_id, playerId: row.player_id, operationId: row.operation_id,
      matchId: row.match_id, submittedAt: Number(row.submitted_at), status: row.review_status,
      evidence: JSON.parse(row.evidence_json),
    }));
  }

  async review(operationId, action, note = "", careerRepository) {
    if (typeof operationId !== "string" || !/^[a-z0-9_-]{16,128}$/i.test(operationId)
      || !["accept", "reject"].includes(action)) throw new Error("INVALID_OFFLINE_REVIEW");
    const row = await this.db.prepare(
      "SELECT account_id, player_id, match_id, review_status, evidence_json FROM p27_offline_match_submissions WHERE operation_id = ?"
    ).bind(operationId).first();
    if (!row) throw new Error("OFFLINE_SUBMISSION_NOT_FOUND");

    // A decision is committed with a conditional state transition BEFORE
    // promotion. This makes accept/reject mutually exclusive under races.
    // Accepted promotion is safe to retry because the canonical match key is unique.
    if (action === "accept") {
      if (!careerRepository || typeof careerRepository.recordFinalizedMatch !== "function") {
        throw new Error("CAREER_REPOSITORY_REQUIRED");
      }
      if (row.review_status === "rejected") throw new Error("OFFLINE_SUBMISSION_ALREADY_REVIEWED");
      if (row.review_status === "pending_review") {
        const updated = await this.db.prepare(
          "UPDATE p27_offline_match_submissions SET review_status = 'accepted', reviewed_at = ?, review_note = ? " +
          "WHERE operation_id = ? AND review_status = 'pending_review'"
        ).bind(this.now(), clean(note, 500), operationId).run();
        if (Number(updated?.meta?.changes) !== 1) {
          const current = await this.db.prepare("SELECT review_status FROM p27_offline_match_submissions WHERE operation_id = ?").bind(operationId).first();
          if (current?.review_status !== "accepted") throw new Error("OFFLINE_REVIEW_CONCURRENT_UPDATE");
        }
      } else if (row.review_status !== "accepted") {
        throw new Error("OFFLINE_SUBMISSION_ALREADY_REVIEWED");
      }
      const evidence = JSON.parse(row.evidence_json);
      await careerRepository.recordFinalizedMatch(row.account_id, row.player_id, {
        matchId: evidence.matchId, result: evidence.result, finalizedAt: evidence.finalizedAt,
        name: "", teamName: evidence.teamName, opponent: evidence.opponent, role: evidence.role,
        minutesPlayedMs: evidence.minutesPlayedMs, rating: evidence.rating, cleanSheet: evidence.cleanSheet,
        playerOfMatch: evidence.playerOfMatch, stats: evidence.stats,
      });
      return { reviewed: true, duplicate: row.review_status === "accepted", status: "accepted" };
    }

    if (row.review_status === "accepted") throw new Error("OFFLINE_SUBMISSION_ALREADY_REVIEWED");
    if (row.review_status === "rejected") return { reviewed: true, duplicate: true, status: "rejected" };
    const updated = await this.db.prepare(
      "UPDATE p27_offline_match_submissions SET review_status = 'rejected', reviewed_at = ?, review_note = ? " +
      "WHERE operation_id = ? AND review_status = 'pending_review'"
    ).bind(this.now(), clean(note, 500), operationId).run();
    if (Number(updated?.meta?.changes) !== 1) {
      const current = await this.db.prepare("SELECT review_status FROM p27_offline_match_submissions WHERE operation_id = ?").bind(operationId).first();
      if (current?.review_status === "rejected") return { reviewed: true, duplicate: true, status: "rejected" };
      throw new Error("OFFLINE_REVIEW_CONCURRENT_UPDATE");
    }
    return { reviewed: true, duplicate: false, status: "rejected" };
  }

}