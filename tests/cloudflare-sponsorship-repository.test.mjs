import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { D1SponsorshipRepository } from "../src/cloudflare/sponsorship-repository.js";

const account="123e4567-e89b-42d3-a456-426614174000";
const at=Date.parse("2026-11-29T12:00:00.000Z");
class SqliteD1 {
  constructor() {
    this.db=new DatabaseSync(":memory:");
    this.db.exec("PRAGMA foreign_keys=ON");
    for(const file of [
      "migrations/d1/0001_identity.sql","migrations/d1/0005_player_progression.sql",
      "migrations/d1/0011_club_ownership_finance.sql","migrations/d1/0014_economic_sync_receipts.sql",
      "migrations/d1/0015_economic_receipt_integrity.sql","migrations/d1/0016_bank_savings_accounts.sql",
      "migrations/d1/0017_sponsorship_settlement.sql",
      "migrations/d1/0018_sponsor_pool_funding.sql"
    ]) this.db.exec(readFileSync(new URL("../"+file,import.meta.url),"utf8"));
    this.db.prepare("INSERT INTO p27_accounts (id,username,display_name,password_salt,password_hash,passwordless,player_id,created_at) VALUES (?,?,?,?,?,1,?,?)")
      .run(account,"sponsor-test","Sponsor Test","salt","hash","FRP-000001","2026-11-29T00:00:00.000Z");
    this.db.prepare("INSERT INTO p27_player_identities (account_id,player_id,created_at) VALUES (?,?,?)")
      .run(account,"FRP-000001","2026-11-29T00:00:00.000Z");
    this.db.prepare("INSERT INTO p27_player_progression (account_id,coins,attributes_json,updated_at) VALUES (?,100,'{}',?)")
      .run(account,"2026-11-29T00:00:00.000Z");
    this.db.prepare("UPDATE p27_sponsor_program_pools SET allocation=10000,available=10000 WHERE pool_id='players'").run();
  }
  prepare(sql) {
    const statement=this.db.prepare(sql);let values=[];
    return {bind(...args){values=args;return this;},first(){return statement.get(...values)||null;},
      all(){return {results:statement.all(...values)};},run(){const r=statement.run(...values);return {meta:{changes:Number(r.changes)}};}};
  }
  async batch(items){this.db.exec("BEGIN");try{const r=items.map(x=>x.run());this.db.exec("COMMIT");return r;}catch(e){this.db.exec("ROLLBACK");throw e;}}
  close(){this.db.close();}
}
const contract=(overrides={})=>({
  id:"sponsor-contract-01",sponsorId:"orange",sponsorName:"Orange",sponsorTier:"National",
  division:"D2",contractType:"player-personal",poolId:"players",recipientType:"player",
  recipientId:"FRP-000001",fixedAmount:1000,bonusBudget:200,signedAt:at,
  midSeasonAt:at+1000,endsAt:at+2000,...overrides
});

test("D1 sponsor pool funding is authorized by its caller, immutable and idempotent",async()=>{
  const fixture=new SqliteD1();
  try{
    const repo=new D1SponsorshipRepository(fixture,{now:()=>at});
    const funding={allocationId:"sponsor-fund-001",poolId:"players",sponsorId:"orange",amount:5000,fundedBy:"platform-admin",fundedAt:at};
    assert.deepEqual(await repo.fundPool(funding),{
      ok:true,duplicate:false,allocationId:"sponsor-fund-001",poolId:"players",amount:5000
    });
    assert.equal((await repo.fundPool(funding)).duplicate,true);
    assert.equal((await repo.fundPool({...funding,amount:6000})).reason,"sponsor-pool-funding-id-conflict");
    const pool=fixture.db.prepare("SELECT allocation,available,reserved,spent FROM p27_sponsor_program_pools WHERE pool_id='players'").get();
    assert.deepEqual({...pool},{allocation:15000,available:15000,reserved:0,spent:0});
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM p27_sponsor_pool_funding").get().n,1);
    assert.throws(()=>fixture.db.prepare("UPDATE p27_sponsor_pool_funding SET amount=1").run(),/SPONSOR_POOL_FUNDING_IMMUTABLE/);
  }finally{fixture.close();}
});

test("D1 sponsor reserves pool budget and pays fixed 30/40/30 milestones exactly once",async()=>{
  const fixture=new SqliteD1();
  try{
    const repo=new D1SponsorshipRepository(fixture,{now:()=>at});
    const reserved=await repo.reserveContract(contract());
    assert.equal(reserved.ok,true);
    assert.deepEqual(reserved.installments.map(x=>x.amount),[300,400,300]);
    const pool=fixture.db.prepare("SELECT available,reserved,spent FROM p27_sponsor_program_pools WHERE pool_id='players'").get();
    assert.deepEqual({...pool},{available:8800,reserved:1200,spent:0});
    const early=await repo.settleInstallment("sponsor-contract-01","mid-season",{now:at+999});
    assert.equal(early.reason,"sponsor-installment-not-due");
    const paid=await repo.settleInstallment("sponsor-contract-01","activation",{now:at});
    assert.equal(paid.ok,true);
    const replay=await repo.settleInstallment("sponsor-contract-01","activation",{now:at});
    assert.equal(replay.duplicate,true);
    assert.equal(fixture.db.prepare("SELECT coins FROM p27_player_progression WHERE account_id=?").get(account).coins,400);
    const after=fixture.db.prepare("SELECT available,reserved,spent FROM p27_sponsor_program_pools WHERE pool_id='players'").get();
    assert.deepEqual({...after},{available:8800,reserved:900,spent:300});
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations WHERE operation_type='sponsor-settlement'").get().n,1);
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_entries WHERE category='sponsorship'").get().n,1);
  }finally{fixture.close();}
});

test("D1 sponsor rejects out-of-range dates before ISO conversion and prevents zero-value milestones",async()=>{
  const fixture=new SqliteD1();
  try{
    const repo=new D1SponsorshipRepository(fixture,{now:()=>at});
    const invalidDate=await repo.reserveContract(contract({signedAt:Number.MAX_SAFE_INTEGER,midSeasonAt:Number.MAX_SAFE_INTEGER-2,endsAt:Number.MAX_SAFE_INTEGER-1}));
    assert.equal(invalidDate.ok,false);
    assert.equal(invalidDate.reason,"invalid-sponsor-contract");
    const tiny=await repo.reserveContract(contract({fixedAmount:9}));
    assert.equal(tiny.ok,false);
    assert.equal(tiny.reason,"invalid-sponsor-contract");
    const minimum=await repo.reserveContract(contract({id:"sponsor-minimum-10",fixedAmount:10,bonusBudget:0}));
    assert.equal(minimum.ok,true);
    const installments=fixture.db.prepare("SELECT milestone,amount FROM p27_sponsor_installments WHERE contract_id='sponsor-minimum-10' ORDER BY due_at").all();
    assert.deepEqual(installments.map(x=>[x.milestone,x.amount]),[
      ["activation",3],["mid-season",4],["end-season",3]
    ]);
  }finally{fixture.close();}
});

test("D1 sponsor contract cannot reserve unfunded budget or credit a changed recipient",async()=>{
  const fixture=new SqliteD1();
  try{
    const repo=new D1SponsorshipRepository(fixture,{now:()=>at});
    fixture.db.prepare("UPDATE p27_sponsor_program_pools SET allocation=0,available=0 WHERE pool_id='players'").run();
    const denied=await repo.reserveContract(contract());
    assert.equal(denied.ok,false);
    assert.equal(denied.reason,"sponsor-budget-unavailable-or-contract-exists");
    fixture.db.prepare("UPDATE p27_sponsor_program_pools SET allocation=10000,available=10000 WHERE pool_id='players'").run();
    assert.equal((await repo.reserveContract(contract())).ok,true);
    fixture.db.prepare("DELETE FROM p27_player_identities WHERE account_id=?").run(account);
    const settlement=await repo.settleInstallment("sponsor-contract-01","activation",{now:at});
    assert.equal(settlement.reason,"sponsor-recipient-authority-changed");
    assert.equal(fixture.db.prepare("SELECT coins FROM p27_player_progression WHERE account_id=?").get(account).coins,100);
  }finally{fixture.close();}
});

test("D1 sponsor reservation and ledger settlement roll back together on ledger failure",async()=>{
  const fixture=new SqliteD1();
  try{
    const repo=new D1SponsorshipRepository(fixture,{now:()=>at});
    assert.equal((await repo.reserveContract(contract())).ok,true);
    fixture.db.exec("CREATE TRIGGER fail_sponsor_ledger BEFORE INSERT ON p27_economic_entries BEGIN SELECT RAISE(ABORT,'FORCED_SPONSOR_LEDGER_FAILURE'); END");
    await assert.rejects(()=>repo.settleInstallment("sponsor-contract-01","activation",{now:at}),/FORCED_SPONSOR_LEDGER_FAILURE/);
    assert.equal(fixture.db.prepare("SELECT status FROM p27_sponsor_installments WHERE contract_id=? AND milestone='activation'").get("sponsor-contract-01").status,"pending");
    assert.equal(fixture.db.prepare("SELECT coins FROM p27_player_progression WHERE account_id=?").get(account).coins,100);
    assert.equal(fixture.db.prepare("SELECT reserved FROM p27_sponsor_program_pools WHERE pool_id='players'").get().reserved,1200);
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations").get().n,0);
  }finally{fixture.close();}
});

test("D1 sponsor bonus requires trusted evidence, pays once and preserves reserved budget",async()=>{
  const fixture=new SqliteD1();
  try{
    const repo=new D1SponsorshipRepository(fixture,{now:()=>at});
    assert.equal((await repo.reserveContract(contract())).ok,true);
    const evidence="a".repeat(64);
    const validated=await repo.validateBonus("sponsor-contract-01",{
      bonusId:"clean-sheet-01",eventId:"match-proof-0001",amount:150,
      evidenceHash:evidence,validatedBy:"match-authority",now:at+500
    });
    assert.equal(validated.ok,true);
    const duplicate=await repo.validateBonus("sponsor-contract-01",{
      bonusId:"clean-sheet-01",eventId:"match-proof-0001",amount:150,
      evidenceHash:evidence,validatedBy:"match-authority",now:at+500
    });
    assert.equal(duplicate.duplicate,true);
    const changedValidator=await repo.validateBonus("sponsor-contract-01",{
      bonusId:"clean-sheet-01",eventId:"match-proof-0001",amount:150,
      evidenceHash:evidence,validatedBy:"different-authority",now:at+500
    });
    assert.equal(changedValidator.ok,false);
    assert.equal(changedValidator.reason,"sponsor-bonus-id-conflict");
    const paid=await repo.settleBonus("sponsor-contract-01","clean-sheet-01",{now:at+501});
    assert.equal(paid.ok,true);
    assert.equal((await repo.settleBonus("sponsor-contract-01","clean-sheet-01",{now:at+501})).duplicate,true);
    assert.equal(fixture.db.prepare("SELECT coins FROM p27_player_progression WHERE account_id=?").get(account).coins,250);
    const pool=fixture.db.prepare("SELECT available,reserved,spent FROM p27_sponsor_program_pools WHERE pool_id='players'").get();
    assert.deepEqual({...pool},{available:8800,reserved:1050,spent:150});
    for(const milestone of ["activation","mid-season","end-season"])
      assert.equal((await repo.settleInstallment("sponsor-contract-01",milestone,{now:at+3000})).ok,true);
    assert.equal((await repo.closeContract("sponsor-contract-01",{now:at+3000})).ok,true);
    const replayAfterClose=await repo.settleBonus("sponsor-contract-01","clean-sheet-01",{now:at+3001});
    assert.equal(replayAfterClose.ok,true);
    assert.equal(replayAfterClose.duplicate,true);
  }finally{fixture.close();}
});

test("D1 club sponsorship updates both treasury balance and immutable club finance history",async()=>{
  const fixture=new SqliteD1();
  try{
    fixture.db.prepare("UPDATE p27_sponsor_program_pools SET allocation=10000,available=10000 WHERE pool_id='clubs'").run();
    fixture.db.prepare("INSERT INTO p27_clubs (club_id,owner_account_id,ownership_revision,created_at,updated_at) VALUES ('club-001',?,0,?,?)")
      .run(account,"2026-11-29T00:00:00.000Z","2026-11-29T00:00:00.000Z");
    fixture.db.prepare("INSERT INTO p27_club_finance_accounts (club_id,opening_balance,balance,revision,created_at,updated_at) VALUES ('club-001',500,500,0,?,?)")
      .run("2026-11-29T00:00:00.000Z","2026-11-29T00:00:00.000Z");
    const repo=new D1SponsorshipRepository(fixture,{now:()=>at});
    const clubContract=contract({id:"club-sponsor-01",contractType:"club-main",poolId:"clubs",recipientType:"club",recipientId:"club-001"});
    assert.equal((await repo.reserveContract(clubContract)).ok,true);
    assert.equal((await repo.settleInstallment("club-sponsor-01","activation",{now:at})).ok,true);
    const claim=await repo.validateBonus("club-sponsor-01",{
      bonusId:"club-clean-sheet",eventId:"club-match-proof",amount:100,
      evidenceHash:"b".repeat(64),validatedBy:"match-authority",now:at+500
    });
    assert.equal(claim.ok,true);
    assert.equal((await repo.settleBonus("club-sponsor-01","club-clean-sheet",{now:at+501})).ok,true);
    const treasury=fixture.db.prepare("SELECT balance FROM p27_club_finance_accounts WHERE club_id='club-001'").get();
    assert.equal(treasury.balance,900);
    const history=fixture.db.prepare("SELECT category,amount,direction FROM p27_club_finance_entries WHERE club_id='club-001' ORDER BY created_at,entry_id").all();
    assert.equal(history.length,2);
    assert.deepEqual(history.map(x=>[x.category,x.amount,x.direction]),[
      ["sponsorship",300,"income"],["sponsorship",100,"income"]
    ]);
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_entries WHERE owner_type='club' AND owner_id='club-001'").get().n,2);
  }finally{fixture.close();}
});

test("D1 sponsor close releases unused bonus reserve after all fixed checkpoints are paid",async()=>{
  const fixture=new SqliteD1();
  try{
    const repo=new D1SponsorshipRepository(fixture,{now:()=>at});
    assert.equal((await repo.reserveContract(contract())).ok,true);
    for(const milestone of ["activation","mid-season","end-season"])
      assert.equal((await repo.settleInstallment("sponsor-contract-01",milestone,{now:at+3000})).ok,true);
    const closed=await repo.closeContract("sponsor-contract-01",{now:at+3000});
    assert.deepEqual(closed,{ok:true,released:200,status:"completed"});
    const closeReplay=await repo.closeContract("sponsor-contract-01",{now:at+3001});
    assert.deepEqual(closeReplay,{ok:true,duplicate:true,status:"completed"});
    assert.equal(fixture.db.prepare("SELECT reserved FROM p27_sponsor_program_pools WHERE pool_id='players'").get().reserved,0);
    assert.equal(fixture.db.prepare("SELECT status FROM p27_sponsor_contracts WHERE contract_id=?").get("sponsor-contract-01").status,"completed");
    const replay=await repo.settleInstallment("sponsor-contract-01","activation",{now:at+3000});
    assert.equal(replay.ok,true);
    assert.equal(replay.duplicate,true);
  }finally{fixture.close();}
});
