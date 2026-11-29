import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { D1BankRepository } from "../src/cloudflare/bank-repository.js";

const ownerA="123e4567-e89b-42d3-a456-426614174000";
const ownerB="123e4567-e89b-42d3-a456-426614174001";
const timestamp=Date.parse("2026-11-29T12:00:00.000Z");

class SqliteD1 {
  constructor() {
    this.db=new DatabaseSync(":memory:");
    this.db.exec("PRAGMA foreign_keys=ON");
    for(const file of [
      "migrations/d1/0001_identity.sql",
      "migrations/d1/0005_player_progression.sql",
      "migrations/d1/0011_club_ownership_finance.sql",
      "migrations/d1/0014_economic_sync_receipts.sql",
      "migrations/d1/0015_economic_receipt_integrity.sql",
      "migrations/d1/0016_bank_savings_accounts.sql"
    ]) this.db.exec(readFileSync(new URL("../"+file,import.meta.url),"utf8"));
    for(const [id,name,playerId] of [[ownerA,"owner-a","FRP-000001"],[ownerB,"owner-b","FRP-000002"]]) {
      this.db.prepare("INSERT INTO p27_accounts (id,username,display_name,password_salt,password_hash,passwordless,player_id,created_at) VALUES (?,?,?,?,?,1,?,?)")
        .run(id,name,name,"salt","hash",playerId,"2026-11-29T00:00:00.000Z");
      this.db.prepare("INSERT INTO p27_player_identities (account_id,player_id,created_at) VALUES (?,?,?)")
        .run(id,playerId,"2026-11-29T00:00:00.000Z");
      this.db.prepare("INSERT INTO p27_player_progression (account_id,level,experience,coins,training_points,attributes_json,revision,updated_at) VALUES (?,1,0,1000,0,'{}',1,?)")
        .run(id,"2026-11-29T00:00:00.000Z");
    }
  }
  prepare(sql) {
    const statement=this.db.prepare(sql); let values=[];
    return {bind(...args){values=args;return this;},first(){return statement.get(...values)||null;},
      all(){return {results:statement.all(...values)};},
      run(){const result=statement.run(...values);return {meta:{changes:Number(result.changes)}};}};
  }
  async batch(statements) {
    this.db.exec("BEGIN");
    try {const results=statements.map(item=>item.run());this.db.exec("COMMIT");return results;}
    catch(error){this.db.exec("ROLLBACK");throw error;}
  }
  close(){this.db.close();}
}

const clock=()=>timestamp;

test("D1 player savings deposits and withdrawals move existing coins atomically",async()=>{
  const db=new SqliteD1();
  try {
    const bank=new D1BankRepository(db,{now:clock});
    const deposit=await bank.transfer(ownerA,{action:"deposit",amount:300,requestId:"player-deposit-0001"});
    assert.equal(deposit.ok,true);
    assert.equal(deposit.currentBalance,700);
    assert.equal(deposit.savingsBalance,300);
    const withdraw=await bank.transfer(ownerA,{action:"withdraw",amount:120,requestId:"player-withdraw-001"});
    assert.equal(withdraw.ok,true);
    assert.equal(withdraw.currentBalance,820);
    assert.equal(withdraw.savingsBalance,180);
    const progression=db.db.prepare("SELECT coins,revision FROM p27_player_progression WHERE account_id=?").get(ownerA);
    assert.equal(progression.coins,820);
    assert.equal(progression.revision,3);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations").get().n,2);
    const history=await bank.history(ownerA,"player",{limit:10});
    assert.equal(history.ok,true);
    assert.equal(history.entries.length,2);
    assert.deepEqual(history.entries.map(item=>item.action).sort(),["deposit","withdraw"]);
    await assert.rejects(bank.history(ownerA,"player",{limit:201}),/INVALID_BANK_PAGINATION/);
    await assert.rejects(bank.history(ownerA,"player",{before:Number.MAX_SAFE_INTEGER}),/INVALID_BANK_PAGINATION/);
    const entries=db.db.prepare("SELECT operation_id,entry_index,owner_type,owner_id,direction,category,amount FROM p27_economic_entries ORDER BY operation_id,entry_index").all();
    assert.equal(entries.length,4);
    for(let i=0;i<entries.length;i+=2) {
      assert.equal(entries[i].entry_index,0);
      assert.equal(entries[i+1].entry_index,1);
      assert.equal(entries[i].amount,entries[i+1].amount);
      assert.notEqual(entries[i].owner_id,entries[i+1].owner_id);
      assert.notEqual(entries[i].direction,entries[i+1].direction);
    }
  } finally {db.close();}
});

test("D1 savings transfers replay idempotently and reject conflicting request reuse",async()=>{
  const db=new SqliteD1();
  try {
    const bank=new D1BankRepository(db,{now:clock});
    const input={action:"deposit",amount:250,requestId:"same-request-0001"};
    const first=await bank.transfer(ownerA,input);
    const replay=await bank.transfer(ownerA,input);
    assert.equal(first.ok,true);
    assert.equal(replay.ok,true);
    assert.equal(replay.duplicate,true);
    assert.equal(replay.currentBalance,750);
    assert.equal(replay.savingsBalance,250);
    const conflict=await bank.transfer(ownerA,{...input,amount:251});
    assert.deepEqual(conflict,{ok:false,reason:"bank-operation-id-conflict"});
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations").get().n,1);
  } finally {db.close();}
});

test("D1 savings rejects overdrafts, missing player progression and invalid requests",async()=>{
  const db=new SqliteD1();
  try {
    const bank=new D1BankRepository(db,{now:clock});
    assert.equal((await bank.transfer(ownerA,{action:"deposit",amount:1001,requestId:"too-much-0001"})).reason,"insufficient-funds-or-savings-limit");
    assert.equal((await bank.transfer(ownerA,{action:"withdraw",amount:1,requestId:"empty-save-0001"})).reason,"insufficient-savings-or-current-limit");
    assert.equal((await bank.transfer(ownerA,{action:"deposit",amount:1,requestId:"short"})).reason,"invalid-bank-transfer");
    db.db.prepare("DELETE FROM p27_player_progression WHERE account_id=?").run(ownerB);
    assert.equal((await bank.transfer(ownerB,{action:"deposit",amount:10,requestId:"missing-row-001"})).reason,"insufficient-funds-or-savings-limit");
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations").get().n,0);
  } finally {db.close();}
});

test("D1 club savings require current ownership and preserve club treasury integrity",async()=>{
  const db=new SqliteD1();
  try {
    db.db.prepare("INSERT INTO p27_clubs (club_id,owner_account_id,ownership_revision,created_at,updated_at) VALUES ('club-alpha',?,0,?,?)")
      .run(ownerA,"2026-11-29T00:00:00.000Z","2026-11-29T00:00:00.000Z");
    db.db.prepare("INSERT INTO p27_club_finance_accounts (club_id,opening_balance,balance,revision,created_at,updated_at) VALUES ('club-alpha',5000,5000,0,?,?)")
      .run("2026-11-29T00:00:00.000Z","2026-11-29T00:00:00.000Z");
    const bank=new D1BankRepository(db,{now:clock});
    const denied=await bank.transfer(ownerB,{ownerType:"club",action:"deposit",amount:100,requestId:"club-deposit-001"});
    assert.equal(denied.reason,"club-not-found");
    const deposit=await bank.transfer(ownerA,{ownerType:"club",action:"deposit",amount:1200,requestId:"club-deposit-001"});
    assert.equal(deposit.ok,true);
    assert.equal(deposit.currentBalance,3800);
    assert.equal(deposit.savingsBalance,1200);
    const withdraw=await bank.transfer(ownerA,{ownerType:"club",action:"withdraw",amount:200,requestId:"club-withdraw-01"});
    assert.equal(withdraw.ok,true);
    assert.equal(withdraw.currentBalance,4000);
    assert.equal(withdraw.savingsBalance,1000);
    assert.equal(db.db.prepare("SELECT balance FROM p27_club_finance_accounts WHERE club_id='club-alpha'").get().balance,4000);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations WHERE owner_type='club'").get().n,2);
  } finally {db.close();}
});

test("D1 savings limit is checked before changing the current account",async()=>{
  const db=new SqliteD1();
  try {
    db.db.prepare("INSERT INTO p27_bank_savings_accounts (owner_type,owner_id,balance,revision,created_at,updated_at) VALUES ('player','FRP-000001',1000000000000,1,?,?)")
      .run("2026-11-29T00:00:00.000Z","2026-11-29T00:00:00.000Z");
    const bank=new D1BankRepository(db,{now:clock});
    const result=await bank.transfer(ownerA,{action:"deposit",amount:1,requestId:"savings-limit-001"});
    assert.equal(result.ok,false);
    assert.equal(db.db.prepare("SELECT coins FROM p27_player_progression WHERE account_id=?").get(ownerA).coins,1000);
    assert.equal(db.db.prepare("SELECT balance FROM p27_bank_savings_accounts WHERE owner_type='player' AND owner_id='FRP-000001'").get().balance,1000000000000);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations").get().n,0);
  } finally {db.close();}
});

test("D1 bank settlement rolls back source and savings if ledger receipt insertion fails",async()=>{
  const db=new SqliteD1();
  try {
    db.db.exec("CREATE TRIGGER fail_bank_receipt BEFORE INSERT ON p27_economic_entries BEGIN SELECT RAISE(ABORT,'FORCED_LEDGER_FAILURE'); END");
    const bank=new D1BankRepository(db,{now:clock});
    await assert.rejects(()=>bank.transfer(ownerA,{action:"deposit",amount:200,requestId:"atomic-rollback-01"}),/FORCED_LEDGER_FAILURE/);
    assert.equal(db.db.prepare("SELECT coins FROM p27_player_progression WHERE account_id=?").get(ownerA).coins,1000);
    assert.equal(db.db.prepare("SELECT balance FROM p27_bank_savings_accounts WHERE owner_type='player' AND owner_id='FRP-000001'").get().balance,0);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_operations").get().n,0);
    assert.equal(db.db.prepare("SELECT COUNT(*) AS n FROM p27_economic_entries").get().n,0);
  } finally {db.close();}
});

test("D1 savings and economic receipts are immutable after settlement",async()=>{
  const db=new SqliteD1();
  try {
    const bank=new D1BankRepository(db,{now:clock});
    await bank.transfer(ownerA,{action:"deposit",amount:50,requestId:"immutable-bank-01"});
    assert.throws(()=>db.db.prepare("UPDATE p27_economic_operations SET operation_type='other'").run(),/ECONOMIC_OPERATION_IMMUTABLE/);
    assert.throws(()=>db.db.prepare("UPDATE p27_economic_entries SET amount=1").run(),/ECONOMIC_ENTRY_IMMUTABLE/);
  } finally {db.close();}
});
