import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { D1ClubRepository } from "../src/cloudflare/club-repository.js";

const ownerA="123e4567-e89b-42d3-a456-426614174000";
const ownerB="123e4567-e89b-42d3-a456-426614174001";

class SqliteD1 {
  constructor() {
    this.db=new DatabaseSync(":memory:");
    this.db.exec("PRAGMA foreign_keys=ON");
    for(const file of ["migrations/d1/0001_identity.sql","migrations/d1/0005_player_progression.sql","migrations/d1/0011_club_ownership_finance.sql","migrations/d1/0012_club_finance_contracts_checkpoints.sql","migrations/d1/0014_economic_sync_receipts.sql","migrations/d1/0015_economic_receipt_integrity.sql"]) {
      this.db.exec(readFileSync(new URL("../"+file,import.meta.url),"utf8"));
    }
    for(const [id,name,playerId] of [[ownerA,"owner-a","FRP-000001"],[ownerB,"owner-b","FRP-000002"]]) {
      this.db.prepare("INSERT INTO p27_accounts (id,username,display_name,password_salt,password_hash,passwordless,player_id,created_at) VALUES (?,?,?,?,?,1,?,?)")
        .run(id,name,name,"salt","hash",playerId,"2026-11-27T00:00:00.000Z");
      this.db.prepare("INSERT INTO p27_player_identities (account_id,player_id,created_at) VALUES (?,?,?)")
        .run(id,playerId,"2026-11-27T00:00:00.000Z");
    }
  }
  prepare(sql) {
    const statement=this.db.prepare(sql);let values=[];
    return {bind(...args){values=args;return this;},first(){return statement.get(...values)||null;},
      all(){return {results:statement.all(...values)};},
      run(){const result=statement.run(...values);return {meta:{changes:Number(result.changes)}};}};
  }
  async batch(statements) {
    this.db.exec("BEGIN");
    try {const result=statements.map(statement=>statement.run());this.db.exec("COMMIT");return result;}
    catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  close(){this.db.close();}
}
const now=()=>Date.parse("2026-11-27T12:00:00.000Z");

test("D1 clubs import owner and treasury once without overwriting existing balances",async()=>{
  const db=new SqliteD1();
  try {
    const repo=new D1ClubRepository(db,{now});
    const first=await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:250000});
    assert.equal(first.ok,true);
    assert.equal(first.club.balance,250000);
    const repeated=await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:250000});
    assert.equal(repeated.ok,true);
    assert.equal((await repo.listOwnedClubs(ownerA)).length,1);
    assert.equal((await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:999})).reason,"import-conflict");
  } finally {db.close();}
});

test("D1 club ownership transfer is optimistic, audited and preserves treasury",async()=>{
  const db=new SqliteD1();
  try {
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:250000});
    const moved=await repo.transferOwnership("club-alpha",{previousOwnerAccountId:ownerA,newOwnerAccountId:ownerB,expectedRevision:0,eventId:"transfer-1"});
    assert.equal(moved.ok,true);
    assert.equal(moved.club.ownerAccountId,ownerB);
    assert.equal(moved.club.balance,250000);
    assert.equal((await repo.listOwnedClubs(ownerA)).length,0);
    assert.equal((await repo.listOwnedClubs(ownerB)).length,1);
    assert.equal((await repo.transferOwnership("club-alpha",{previousOwnerAccountId:ownerA,newOwnerAccountId:ownerB,expectedRevision:0,eventId:"stale"})).reason,"ownership-conflict");
    const duplicate=await repo.transferOwnership("club-alpha",{previousOwnerAccountId:ownerA,newOwnerAccountId:ownerB,expectedRevision:0,eventId:"transfer-1"});
    assert.equal(duplicate.ok,true);
    assert.equal(duplicate.duplicate,true);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_club_ownership_events").get().n,1);
  } finally {db.close();}
});

test("D1 owner uniqueness prevents one account managing multiple clubs",async()=>{
  const db=new SqliteD1();
  try {
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:1000});
    const result=await repo.importClub({clubId:"club-beta",ownerAccountId:ownerA,openingBalance:1000});
    assert.equal(result.ok,false);
    assert.equal(result.reason,"owner-already-has-club");
  } finally {db.close();}
});

test("D1 club finance posts atomically, prevents overdrafts and is idempotent",async()=>{
  const db=new SqliteD1();
  try {
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:1000});
    const expense={id:"shop-purchase-1",category:"shop-purchase",amount:700,direction:"expense",description:"Cosmétique club",createdAt:now()};
    const first=await repo.postFinanceEntry("club-alpha",expense);
    assert.equal(first.ok,true);
    assert.equal(first.balance,300);
    assert.equal((await repo.postFinanceEntry("club-alpha",expense)).duplicate,true);
    assert.equal((await repo.postFinanceEntry("club-alpha",{...expense,id:"shop-purchase-2",amount:400})).reason,"insufficient-funds");
    const income=await repo.postFinanceEntry("club-alpha",{id:"shop-resale-1",category:"shop-resale",amount:350,direction:"income",description:"Revente boutique",createdAt:now()});
    assert.equal(income.balance,650);
    const rows=await repo.listFinanceEntries("club-alpha");
    assert.equal(rows.length,2);
    assert.equal(rows[0].balanceAfter,650);
    assert.throws(()=>db.db.prepare("UPDATE p27_club_finance_entries SET amount=1 WHERE club_id=?").run("club-alpha"),/CLUB_FINANCE_ENTRY_IMMUTABLE/);
  } finally {db.close();}
});

test("D1 club repository validates identifiers, amounts and paging",async()=>{
  const db=new SqliteD1();
  try {
    const repo=new D1ClubRepository(db,{now});
    await assert.rejects(()=>repo.getClub("../bad"),/INVALID_CLUB_ID/);
    assert.equal((await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:-1})).reason,"invalid-import");
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:10});
    await assert.rejects(()=>repo.listFinanceEntries("club-alpha",{limit:501}),/INVALID_PAGINATION/);
  } finally {db.close();}
});


test("owner-scoped finance writes and reads reject a non-owner without changing the treasury",async()=>{
  const db=new SqliteD1();
  try {
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:1000});
    const unauthorized=await repo.postFinanceEntryForOwner("club-alpha",ownerB,{
      id:"unauthorized-expense",category:"shop-purchase",amount:100,direction:"expense",
      description:"Must not post",createdAt:now()
    });
    assert.deepEqual(unauthorized,{ok:false,reason:"club-not-found"});
    assert.deepEqual(await repo.listFinanceEntriesForOwner("club-alpha",ownerB),[]);
    assert.equal((await repo.getClub("club-alpha")).balance,1000);
    const authorized=await repo.postFinanceEntryForOwner("club-alpha",ownerA,{
      id:"authorized-expense",category:"shop-purchase",amount:100,direction:"expense",
      description:"Authorized",createdAt:now()
    });
    assert.equal(authorized.ok,true);
    assert.equal(authorized.balance,900);
    assert.equal((await repo.listFinanceEntriesForOwner("club-alpha",ownerA)).length,1);
    const receipts=db.db.prepare("SELECT operation_id,account_id,owner_type,owner_id,operation_type FROM p27_economic_operations").all();
    assert.equal(receipts.length,1);
    assert.equal(receipts[0].account_id,ownerA);
    assert.equal(receipts[0].owner_type,"club");
    assert.equal(receipts[0].owner_id,"club-alpha");
    assert.equal(receipts[0].operation_type,"club-finance-entry");
    const entries=db.db.prepare("SELECT direction,category,amount,currency FROM p27_economic_entries").all();
    assert.deepEqual(entries.map(row=>({...row})),[{direction:"debit",category:"shop-purchase",amount:100,currency:"coins"}]);
  } finally {db.close();}
});

test("owner-scoped finance entry replay is idempotent and conflicting reuse is rejected",async()=>{
  const db=new SqliteD1();
  try {
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:1000});
    const entry={id:"owner-entry-1",category:"shop-purchase",amount:100,direction:"expense",description:"Cosmetic",createdAt:now()};
    assert.equal((await repo.postFinanceEntryForOwner("club-alpha",ownerA,entry)).balance,900);
    const replay=await repo.postFinanceEntryForOwner("club-alpha",ownerA,entry);
    assert.equal(replay.ok,true);
    assert.equal(replay.duplicate,true);
    const conflict=await repo.postFinanceEntryForOwner("club-alpha",ownerA,{...entry,amount:200});
    assert.equal(conflict.ok,false);
    assert.equal(conflict.reason,"entry-id-conflict");
    assert.equal((await repo.getClub("club-alpha")).balance,900);
    assert.equal((await repo.listFinanceEntriesForOwner("club-alpha",ownerA)).length,1);
  } finally {db.close();}
});


test("ownership transfer immediately revokes former owner's treasury write access",async()=>{
  const db=new SqliteD1();
  try {
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:500});
    const moved=await repo.transferOwnership("club-alpha",{
      previousOwnerAccountId:ownerA,newOwnerAccountId:ownerB,expectedRevision:0,eventId:"owner-transfer-2"
    });
    assert.equal(moved.ok,true);
    const formerOwner=await repo.postFinanceEntryForOwner("club-alpha",ownerA,{
      id:"former-owner-entry",category:"shop-purchase",amount:100,direction:"expense",
      description:"Must be denied",createdAt:now()
    });
    assert.deepEqual(formerOwner,{ok:false,reason:"club-not-found"});
    assert.deepEqual(await repo.listFinanceEntriesForOwner("club-alpha",ownerA),[]);
    const newOwner=await repo.postFinanceEntryForOwner("club-alpha",ownerB,{
      id:"new-owner-entry",category:"shop-purchase",amount:100,direction:"expense",
      description:"Authorized after transfer",createdAt:now()
    });
    assert.equal(newOwner.ok,true);
    assert.equal(newOwner.balance,400);
  } finally {db.close();}
});

test("D1 settlement pays player bonuses and salaries atomically with balanced immutable receipts",async()=>{
  const db=new SqliteD1();
  try {
    for (const [id,playerId] of [[ownerA,"FRP-000001"],[ownerB,"FRP-000002"]]) {
      db.db.prepare("INSERT INTO p27_player_progression (account_id,level,experience,coins,training_points,attributes_json,revision,updated_at) VALUES (?,1,0,250,0,'{}',1,?)").run(id,"2026-11-27T00:00:00.000Z");
    }
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:5000});
    const bonus=await repo.payPlayerFromClub("club-alpha",ownerA,{
      paymentId:"goal-bonus-01",recipientAccountId:ownerB,amount:350,category:"player-bonus",
      description:"Prime de but",createdAt:now()
    });
    assert.equal(bonus.ok,true);
    assert.equal(bonus.clubBalance,4650);
    assert.equal(bonus.playerBalance,600);
    assert.equal(bonus.playerRevision,2);
    const replay=await repo.payPlayerFromClub("club-alpha",ownerA,{
      paymentId:"goal-bonus-01",recipientAccountId:ownerB,amount:350,category:"player-bonus",
      description:"Prime de but",createdAt:now()
    });
    assert.equal(replay.duplicate,true);
    assert.equal((await repo.payPlayerFromClub("club-alpha",ownerA,{
      paymentId:"goal-bonus-01",recipientAccountId:ownerB,amount:351,category:"player-bonus",
      description:"Prime de but",createdAt:now()
    })).reason,"payment-id-conflict");
    const salary=await repo.payPlayerFromClub("club-alpha",ownerA,{
      paymentId:"weekly-salary-01",recipientAccountId:ownerB,amount:1000,category:"salary",
      description:"Salaire hebdomadaire",createdAt:now()
    });
    assert.equal(salary.ok,true);
    assert.equal(salary.clubBalance,3650);
    assert.equal(salary.playerBalance,1600);
    const payrollCheckpoint=db.db.prepare(
      "SELECT event_id,club_id,amount,created_at,posted FROM p27_club_player_wage_checkpoints WHERE event_id='weekly-salary-01'"
    ).get();
    assert.deepEqual({...payrollCheckpoint},{
      event_id:"weekly-salary-01",club_id:"club-alpha",amount:1000,created_at:now(),posted:1
    });
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_club_player_wage_checkpoints").get().n,1);
    const salaryReplay=await repo.payPlayerFromClub("club-alpha",ownerA,{
      paymentId:"weekly-salary-01",recipientAccountId:ownerB,amount:1000,category:"salary",
      description:"Salaire hebdomadaire",createdAt:now()
    });
    assert.equal(salaryReplay.ok,true);
    assert.equal(salaryReplay.duplicate,true);
    assert.equal(salaryReplay.clubBalance,3650);
    assert.equal(salaryReplay.playerBalance,1600);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_club_player_wage_checkpoints").get().n,1);
    const salaryConflict=await repo.payPlayerFromClub("club-alpha",ownerA,{
      paymentId:"weekly-salary-01",recipientAccountId:ownerB,amount:1001,category:"salary",
      description:"Salaire hebdomadaire",createdAt:now()
    });
    assert.equal(salaryConflict.ok,false);
    assert.equal(salaryConflict.reason,"payment-id-conflict");
    const entries=db.db.prepare("SELECT operation_id,entry_index,owner_type,owner_id,direction,category,amount FROM p27_economic_entries ORDER BY operation_id,entry_index").all();
    assert.equal(entries.length,4);
    const payments = new Map();
    for (const entry of entries) {
      const pair = payments.get(entry.operation_id) || [];
      pair.push({...entry});
      payments.set(entry.operation_id,pair);
    }
    assert.equal(payments.size,2);
    const byCategory = new Map();
    for (const pair of payments.values()) {
      assert.equal(pair.length,2);
      const [debit,credit] = pair.sort((a,b)=>a.entry_index-b.entry_index);
      assert.equal(debit.entry_index,0);
      assert.equal(debit.owner_type,"club");
      assert.equal(debit.owner_id,"club-alpha");
      assert.equal(debit.direction,"debit");
      assert.equal(credit.entry_index,1);
      assert.equal(credit.owner_type,"player");
      assert.equal(credit.owner_id,"FRP-000002");
      assert.equal(credit.direction,"credit");
      assert.equal(debit.category,credit.category);
      assert.equal(debit.amount,credit.amount);
      byCategory.set(debit.category,{amount:debit.amount});
    }
    assert.deepEqual([...byCategory.entries()].sort(),[
      ["player-bonus",{amount:350}],
      ["salary",{amount:1000}]
    ]);
    assert.throws(()=>db.db.prepare("UPDATE p27_economic_entries SET amount=1").run(),/ECONOMIC_ENTRY_IMMUTABLE/);
  } finally {db.close();}
});

test("D1 salary checkpoint failure rolls back club debit, player credit and all ledgers",async()=>{
  const db=new SqliteD1();
  try {
    db.db.prepare("INSERT INTO p27_player_progression (account_id,level,experience,coins,training_points,attributes_json,revision,updated_at) VALUES (?,1,0,250,0,'{}',1,?)").run(ownerB,"2026-11-27T00:00:00.000Z");
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:5000});
    db.db.exec("CREATE TRIGGER fail_player_wage_checkpoint BEFORE INSERT ON p27_club_player_wage_checkpoints BEGIN SELECT RAISE(ABORT,'CHECKPOINT_WRITE_FAILED'); END");
    await assert.rejects(()=>repo.payPlayerFromClub("club-alpha",ownerA,{
      paymentId:"salary-rollback-01",recipientAccountId:ownerB,amount:1000,
      category:"salary",description:"Salaire",createdAt:now()
    }),/CHECKPOINT_WRITE_FAILED/);
    assert.equal((await repo.getClub("club-alpha")).balance,5000);
    assert.equal(db.db.prepare("SELECT coins FROM p27_player_progression WHERE account_id=?").get(ownerB).coins,250);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_club_finance_entries").get().n,0);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations").get().n,0);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_entries").get().n,0);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_club_player_wage_checkpoints").get().n,0);
  } finally {db.close();}
});

test("D1 player settlement rejects non-owners, overdrafts and missing player identities",async()=>{
  const db=new SqliteD1();
  try {
    db.db.prepare("INSERT INTO p27_player_progression (account_id,level,experience,coins,training_points,attributes_json,revision,updated_at) VALUES (?,1,0,250,0,'{}',1,?)").run(ownerB,"2026-11-27T00:00:00.000Z");
    const repo=new D1ClubRepository(db,{now});
    await repo.importClub({clubId:"club-alpha",ownerAccountId:ownerA,openingBalance:100});
    assert.equal((await repo.payPlayerFromClub("club-alpha",ownerB,{paymentId:"unauth",recipientAccountId:ownerB,amount:10})).reason,"club-not-found");
    assert.equal((await repo.payPlayerFromClub("club-alpha",ownerA,{paymentId:"overdraw",recipientAccountId:ownerB,amount:101})).reason,"insufficient-funds");
    assert.equal((await repo.payPlayerFromClub("club-alpha",ownerA,{paymentId:"missing-player",recipientAccountId:"123e4567-e89b-42d3-a456-426614174099",amount:10})).reason,"player-not-found");
    assert.equal((await repo.payPlayerFromClub("club-alpha",ownerA,{
      paymentId:"invalid-time",recipientAccountId:ownerB,amount:10,createdAt:Number.MAX_SAFE_INTEGER
    })).reason,"invalid-payment");
    assert.equal((await repo.getClub("club-alpha")).balance,100);
  } finally {db.close();}
});
