import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { JsonTransferStore } from '../server/transfer-store.js';
import { JsonClubFinanceService } from '../server/club-finance-service.js';
import { auditP27World } from '../server/world-integrity-audit.js';

test('P27 mercato-finances : un transfert accepté est réconcilié et audité après redémarrage',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'p27-transfer-finance-integration-'));
 const transfersDirectory=path.join(directory,'transfers');
 const financeDirectory=path.join(directory,'finances');
 const now=Date.UTC(2027,0,15,12);
 try {
  let transferStore=new JsonTransferStore(transfersDirectory,{now:()=>now});
  const from=DEFAULT_CLUBS[0],to=DEFAULT_CLUBS[1];
  assert.equal(transferStore.signContract('integration-account',{clubId:from.id,salary:2500,durationDays:365}).ok,true);
  const requested=transferStore.requestOffer('integration-account',{toClubId:to.id});
  assert.equal(requested.ok,true);
  const accepted=transferStore.acceptOffer('integration-account',requested.offer.id);
  assert.equal(accepted.ok,true);
  const event=transferStore.state.events.find(item=>item.type==='transfer');
  assert.ok(event);
  const finance=new JsonClubFinanceService(financeDirectory,{clubs:DEFAULT_CLUBS,transferStore,now:()=>now});
  const settlement=finance.syncRecordedTransferFees();
  assert.equal(settlement.ok,true,JSON.stringify(settlement));
  assert.equal(settlement.posted,2,JSON.stringify({event,settlement,clubs:[...finance.clubs.keys()],transferClubs:transferStore.state.clubs.filter(club=>[from.id,to.id].includes(club.id))}));
  const clubs=DEFAULT_CLUBS.map(club=>({...club,roster:[]}));
  const audit=()=>auditP27World({
   clubs,transferState:transferStore.state,financeAccounts:finance.store.listAccounts(),
   financeJournal:finance.transferJournal,expectedClubCount:156
  });
  assert.equal(audit().ok,true,JSON.stringify(audit().errors));
  assert.equal(audit().counts.pendingTransferSettlements,0);

  transferStore=new JsonTransferStore(transfersDirectory,{now:()=>now});
  const restarted=new JsonClubFinanceService(financeDirectory,{clubs:DEFAULT_CLUBS,transferStore,now:()=>now});
  const replay=restarted.syncRecordedTransferFees();
  assert.equal(replay.ok,true);
  assert.equal(replay.posted,0);
  const fromAccount=restarted.store.getAccount(from.id);
  const toAccount=restarted.store.getAccount(to.id);
  assert.equal(fromAccount.totalIncome,event.fee);
  assert.equal(toAccount.totalExpenses,event.fee);
  const restoredAudit=auditP27World({
   clubs,transferState:transferStore.state,financeAccounts:restarted.store.listAccounts(),
   financeJournal:restarted.transferJournal,expectedClubCount:156
  });
  assert.equal(restoredAudit.ok,true,JSON.stringify(restoredAudit.errors));
 } finally { rmSync(directory,{recursive:true,force:true}); }
});

test('P27 mercato-finances : deux transferts successifs du même joueur sont comptabilisés une seule fois chacun',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'p27-transfer-finance-sequence-'));
 const transfersDirectory=path.join(directory,'transfers');
 const financeDirectory=path.join(directory,'finances');
 const now=Date.UTC(2027,0,15,12);
 try {
  const transferStore=new JsonTransferStore(transfersDirectory,{now:()=>now});
  const [clubA,clubB,clubC]=DEFAULT_CLUBS;
  assert.equal(transferStore.signContract('sequence-account',{clubId:clubA.id,salary:2000,durationDays:365}).ok,true);
  const firstOffer=transferStore.requestOffer('sequence-account',{toClubId:clubB.id});
  assert.equal(firstOffer.ok,true);
  assert.equal(transferStore.acceptOffer('sequence-account',firstOffer.offer.id).ok,true);
  const firstEvent=transferStore.state.events.find(event=>event.type==='transfer');
  assert.ok(firstEvent);
  const secondOffer=transferStore.requestOffer('sequence-account',{toClubId:clubC.id});
  assert.equal(secondOffer.ok,true);
  assert.equal(transferStore.acceptOffer('sequence-account',secondOffer.offer.id).ok,true);
  const transferEvents=transferStore.state.events.filter(event=>event.type==='transfer');
  assert.equal(transferEvents.length,2);
  const initialTransferBudgets=new Map(DEFAULT_CLUBS.map(club=>[club.id,transferStore.state.clubs.find(item=>item.id===club.id).budget]));
  const finance=new JsonClubFinanceService(financeDirectory,{clubs:DEFAULT_CLUBS,transferStore,now:()=>now});
  const initialBalances=new Map(DEFAULT_CLUBS.map(club=>[club.id,finance.store.balance(club.id)]));
  const firstSettlement=finance.syncRecordedTransferFees();
  assert.equal(firstSettlement.ok,true,JSON.stringify(firstSettlement));
  assert.equal(firstSettlement.posted,4);
  const expectedFees=transferEvents.reduce((sum,event)=>sum+event.fee,0);
  assert.equal(finance.store.balance(clubA.id),initialBalances.get(clubA.id)+transferEvents[0].fee);
  assert.equal(finance.store.balance(clubB.id),initialBalances.get(clubB.id)-transferEvents[0].fee+transferEvents[1].fee);
  assert.equal(finance.store.balance(clubC.id),initialBalances.get(clubC.id)-transferEvents[1].fee);
  // The transfer-store budget and finance ledger are separate records; their
  // transfer-only deltas must nevertheless agree for every club.
  const expectedTransferBudgets=new Map([
   [clubA.id,initialTransferBudgets.get(clubA.id)+transferEvents[0].fee],
   [clubB.id,initialTransferBudgets.get(clubB.id)-transferEvents[0].fee+transferEvents[1].fee],
   [clubC.id,initialTransferBudgets.get(clubC.id)-transferEvents[1].fee]
  ]);
  for(const [clubId,expected] of expectedTransferBudgets){
   const transferBudget=transferStore.state.clubs.find(item=>item.id===clubId).budget;
   assert.equal(transferBudget,expected);
   assert.equal(transferBudget-initialTransferBudgets.get(clubId),
    finance.store.balance(clubId)-initialBalances.get(clubId));
  }
  assert.equal(finance.transferJournal.transfers.length,2);
  assert.equal(finance.transferJournal.transfers.reduce((sum,item)=>sum+item.fee,0),expectedFees);
  assert.equal(finance.syncRecordedTransferFees().posted,0);
  const restartedStore=new JsonTransferStore(transfersDirectory,{now:()=>now});
  const restartedFinance=new JsonClubFinanceService(financeDirectory,{clubs:DEFAULT_CLUBS,transferStore:restartedStore,now:()=>now});
  assert.equal(restartedFinance.syncRecordedTransferFees().posted,0);
  assert.equal(restartedFinance.store.balance(clubA.id),initialBalances.get(clubA.id)+transferEvents[0].fee);
  assert.equal(restartedFinance.store.balance(clubB.id),initialBalances.get(clubB.id)-transferEvents[0].fee+transferEvents[1].fee);
  assert.equal(restartedFinance.store.balance(clubC.id),initialBalances.get(clubC.id)-transferEvents[1].fee);
  assert.equal(restartedFinance.auditReconciliation().ok,true,JSON.stringify(restartedFinance.auditReconciliation().issues));
 } finally { rmSync(directory,{recursive:true,force:true}); }
});
