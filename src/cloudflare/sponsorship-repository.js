const ACCOUNT_ID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID_RE=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,47}$/;
const MAX_AMOUNT=1_000_000_000;

async function sha256(value) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,"0")).join("");
}
const iso=ms=>new Date(ms).toISOString();

/**
 * D1-authoritative sponsor reserve and fixed milestone settlement.
 * This repository is a trusted server primitive; never expose reserve/settle
 * methods as direct client-controlled routes.
 */
export class D1SponsorshipRepository {
  constructor(db,{now=()=>Date.now()}={}) {
    if(!db||typeof db.prepare!=="function"||typeof db.batch!=="function") throw new Error("D1_DATABASE_BINDING_REQUIRED");
    this.db=db; this.now=now;
  }

  async reserveContract(input={}) {
    const {id,sponsorId,sponsorName,sponsorTier,division,contractType,poolId,recipientType,recipientId,
      fixedAmount,bonusBudget=0,signedAt=this.now(),midSeasonAt,endsAt}=input;
    if(typeof id!=="string"||!ID_RE.test(id)||typeof sponsorId!=="string"||!ID_RE.test(sponsorId)||
      typeof sponsorName!=="string"||!sponsorName.trim()||sponsorName.length>80||
      typeof sponsorTier!=="string"||!sponsorTier.trim()||sponsorTier.length>24||
      !["D1","D2","D3","D4","D5"].includes(division)||
      !["club-main","club-secondary","player-personal"].includes(contractType)||
      !["clubs","players"].includes(poolId)||
      !["player","club"].includes(recipientType)||
      (recipientType==="player"&&contractType!=="player-personal")||
      (recipientType==="club"&&!["club-main","club-secondary"].includes(contractType))||
      typeof recipientId!=="string"||!ID_RE.test(recipientId)||
      !Number.isSafeInteger(fixedAmount)||fixedAmount<1||fixedAmount>MAX_AMOUNT||
      !Number.isSafeInteger(bonusBudget)||bonusBudget<0||bonusBudget>MAX_AMOUNT||
      !Number.isSafeInteger(signedAt)||signedAt<0||
      !Number.isSafeInteger(midSeasonAt)||!Number.isSafeInteger(endsAt)||
      signedAt>=midSeasonAt||midSeasonAt>=endsAt) return {ok:false,reason:"invalid-sponsor-contract"};
    const total=fixedAmount+bonusBudget;
    if(!Number.isSafeInteger(total)||total>MAX_AMOUNT) return {ok:false,reason:"sponsor-budget-limit"};

    let recipient;
    if(recipientType==="player") {
      recipient=await this.db.prepare("SELECT account_id FROM p27_player_identities WHERE player_id=?").bind(recipientId).first();
    } else {
      recipient=await this.db.prepare("SELECT owner_account_id AS account_id FROM p27_clubs WHERE club_id=? AND owner_account_id IS NOT NULL").bind(recipientId).first();
    }
    if(!recipient?.account_id) return {ok:false,reason:"sponsor-recipient-not-found"};
    const installments=[
      {milestone:"activation",amount:Math.floor(fixedAmount*30/100),dueAt:signedAt},
      {milestone:"mid-season",amount:Math.floor(fixedAmount*40/100),dueAt:midSeasonAt},
      {milestone:"end-season",amount:fixedAmount-Math.floor(fixedAmount*30/100)-Math.floor(fixedAmount*40/100),dueAt:endsAt}
    ];
    const at=iso(signedAt);
    const statements=[
      this.db.prepare("UPDATE p27_sponsor_program_pools SET available=available-?,reserved=reserved+?,revision=revision+1,updated_at=? WHERE pool_id=? AND available>=? AND available+reserved+spent=allocation")
        .bind(total,total,at,poolId,total),
      this.db.prepare("INSERT INTO p27_sponsor_contracts (contract_id,sponsor_id,sponsor_name,sponsor_tier,division,contract_type,pool_id,recipient_type,recipient_id,recipient_account_id,fixed_amount,bonus_budget,bonus_remaining,signed_at,mid_season_at,ends_at,status,revision,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',1,?,? WHERE changes()=1")
        .bind(id,sponsorId,sponsorName,sponsorTier,division,contractType,poolId,recipientType,recipientId,recipient.account_id,fixedAmount,bonusBudget,bonusBudget,signedAt,midSeasonAt,endsAt,at,at),
      ...installments.map(item=>this.db.prepare("INSERT INTO p27_sponsor_installments (contract_id,milestone,amount,due_at,status) SELECT ?,?,?,?,'pending' WHERE EXISTS (SELECT 1 FROM p27_sponsor_contracts WHERE contract_id=?)")
        .bind(id,item.milestone,item.amount,item.dueAt,id))
    ];
    try {
      const result=await this.db.batch(statements);
      if(Number(result?.[0]?.meta?.changes)!==1||Number(result?.[1]?.meta?.changes)!==1)
        return {ok:false,reason:"sponsor-budget-unavailable-or-contract-exists"};
      return {ok:true,contractId:id,recipientAccountId:recipient.account_id,installments};
    } catch(error) {
      if(String(error?.message||"").includes("UNIQUE")) return {ok:false,reason:"sponsor-contract-id-exists"};
      throw error;
    }
  }

  async settleInstallment(contractId,milestone,{now=this.now()}={}) {
    if(typeof contractId!=="string"||!ID_RE.test(contractId)||
      !["activation","mid-season","end-season"].includes(milestone)||
      !Number.isSafeInteger(now)||now<0) return {ok:false,reason:"invalid-sponsor-settlement"};
    const contract=await this.db.prepare("SELECT * FROM p27_sponsor_contracts WHERE contract_id=?").bind(contractId).first();
    if(!contract||contract.status!=="active") return {ok:false,reason:"sponsor-contract-not-active"};
    const checkpoint=await this.db.prepare("SELECT * FROM p27_sponsor_installments WHERE contract_id=? AND milestone=?").bind(contractId,milestone).first();
    if(!checkpoint) return {ok:false,reason:"sponsor-installment-not-found"};
    const operationId="sponsor-"+await sha256(contractId+":"+milestone);
    const payloadHash=await sha256(JSON.stringify({contractId,milestone,amount:Number(checkpoint.amount),recipientType:contract.recipient_type,recipientId:contract.recipient_id}));
    const prior=await this.db.prepare("SELECT payload_hash FROM p27_economic_operations WHERE operation_id=?").bind(operationId).first();
    if(prior) return prior.payload_hash===payloadHash?{ok:true,duplicate:true,operationId}:{ok:false,reason:"sponsor-operation-conflict"};
    if(checkpoint.status==="paid") return {ok:false,reason:"sponsor-checkpoint-already-paid"};
    if(now<Number(checkpoint.due_at)) return {ok:false,reason:"sponsor-installment-not-due"};
    const amount=Number(checkpoint.amount);
    if(amount<1||amount>MAX_AMOUNT) return {ok:false,reason:"invalid-sponsor-installment-amount"};
    const recipient=contract.recipient_type==="player"
      ? await this.db.prepare("SELECT account_id FROM p27_player_identities WHERE player_id=? AND account_id=?").bind(contract.recipient_id,contract.recipient_account_id).first()
      : await this.db.prepare("SELECT owner_account_id AS account_id FROM p27_clubs WHERE club_id=? AND owner_account_id=?").bind(contract.recipient_id,contract.recipient_account_id).first();
    if(!recipient) return {ok:false,reason:"sponsor-recipient-authority-changed"};
    const paidAt=iso(now);
    const operationType="sponsor-settlement";
    const statements=[
      this.db.prepare("UPDATE p27_sponsor_installments SET status='paid',paid_at=?,operation_id=? WHERE contract_id=? AND milestone=? AND status='pending' AND due_at<=?")
        .bind(now,operationId,contractId,milestone,now),
      this.db.prepare("UPDATE p27_sponsor_program_pools SET reserved=reserved-?,spent=spent+?,revision=revision+1,updated_at=? WHERE pool_id=? AND reserved>=? AND changes()=1")
        .bind(amount,amount,paidAt,contract.pool_id,amount),
      contract.recipient_type==="player"
        ? this.db.prepare("UPDATE p27_player_progression SET coins=coins+?,revision=revision+1,updated_at=? WHERE account_id=? AND coins+?<=1000000000 AND changes()=1")
            .bind(amount,paidAt,recipient.account_id,amount)
        : this.db.prepare("UPDATE p27_club_finance_accounts SET balance=balance+?,revision=revision+1,updated_at=? WHERE club_id=? AND balance+?<=1000000000000 AND changes()=1")
            .bind(amount,paidAt,contract.recipient_id,amount),
      this.db.prepare("INSERT INTO p27_economic_operations (operation_id,account_id,owner_type,owner_id,operation_type,payload_hash,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1")
        .bind(operationId,recipient.account_id,contract.recipient_type,contract.recipient_id,operationType,payloadHash,paidAt),
      this.db.prepare("INSERT INTO p27_economic_entries (operation_id,entry_index,owner_type,owner_id,direction,category,amount,currency,created_at) SELECT ?,0,?,?,'credit','sponsorship',?,'coins',? WHERE EXISTS (SELECT 1 FROM p27_economic_operations WHERE operation_id=?)")
        .bind(operationId,contract.recipient_type,contract.recipient_id,amount,paidAt,operationId),
      this.db.prepare("INSERT INTO p27_sponsor_settlement_receipts (operation_id,contract_id,checkpoint_type,checkpoint_id,payload_hash,amount,recipient_type,recipient_id,paid_at) SELECT ?,?,'installment',?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM p27_economic_operations WHERE operation_id=?)")
        .bind(operationId,contractId,milestone,payloadHash,amount,contract.recipient_type,contract.recipient_id,now,operationId)
    ];
    try {
      const results=await this.db.batch(statements);
      if(results.some((r,i)=>i<5&&Number(r?.meta?.changes)!==1))
        return {ok:false,reason:"sponsor-settlement-not-applied"};
      return {ok:true,duplicate:false,operationId,amount,paidAt:now};
    } catch(error) {
      const replay=await this.db.prepare("SELECT payload_hash FROM p27_economic_operations WHERE operation_id=?").bind(operationId).first();
      if(replay) return replay.payload_hash===payloadHash?{ok:true,duplicate:true,operationId}:{ok:false,reason:"sponsor-operation-conflict"};
      throw error;
    }
  }
}
