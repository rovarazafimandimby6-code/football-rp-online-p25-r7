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
  assert.equal(fromAccount.totalExpenses,event.fee);
  assert.equal(toAccount.totalIncome,event.fee);
  const restoredAudit=auditP27World({
   clubs,transferState:transferStore.state,financeAccounts:restarted.store.listAccounts(),
   financeJournal:restarted.transferJournal,expectedClubCount:156
  });
  assert.equal(restoredAudit.ok,true,JSON.stringify(restoredAudit.errors));
 } finally { rmSync(directory,{recursive:true,force:true}); }
});


test('P27 audit financier : détecte une écriture de transfert orpheline sans journal',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'p27-finance-orphan-audit-'));
 try {
  const from=DEFAULT_CLUBS[0],to=DEFAULT_CLUBS[1];
  const finance=new JsonClubFinanceService(directory,{clubs:DEFAULT_CLUBS});
  assert.equal(finance.store.post(from.id,{id:'transfer-fee-out-orphan',category:'transfer-expense',amount:100,direction:'expense',createdAt:1000,referenceId:'orphan'}).ok,true);
  const result=auditP27World({clubs:DEFAULT_CLUBS.map(club=>({...club,roster:[]})),
   financeAccounts:finance.store.listAccounts(),financeJournal:finance.transferJournal,expectedClubCount:156});
  assert.ok(result.errors.some(item=>item.code==='TRANSFER_FINANCE_ORPHAN_DEBIT_ENTRY'&&item.eventId==='orphan'));
 } finally {rmSync(directory,{recursive:true,force:true});}
});

test('P27 audit financier : détecte un journal dont la date et la référence ne correspondent pas au grand livre',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'p27-finance-reference-audit-'));
 try {
  const from=DEFAULT_CLUBS[0],to=DEFAULT_CLUBS[1],at=Date.UTC(2027,0,15);
  const transferStore={state:{events:[{id:'audit-transfer-date',type:'transfer',fromClubId:from.id,toClubId:to.id,fee:500,at}],careers:[]}};
  const finance=new JsonClubFinanceService(directory,{clubs:DEFAULT_CLUBS,transferStore,now:()=>at});
  assert.equal(finance.syncRecordedTransferFees().ok,true);
  finance.transferJournal.transfers[0].createdAt=at+1;
  const debit=finance.store.getAccount(from.id).entries.find(item=>item.id==='transfer-fee-out-audit-transfer-date');
  debit.referenceId='wrong-reference';
  const result=auditP27World({clubs:DEFAULT_CLUBS.map(club=>({...club,roster:[]})),
   transferState:transferStore.state,financeAccounts:finance.store.listAccounts(),
   financeJournal:finance.transferJournal,expectedClubCount:156});
  assert.ok(result.errors.some(item=>item.code==='TRANSFER_FINANCE_JOURNAL_DATE_MISMATCH'));
  assert.ok(result.errors.some(item=>item.code==='TRANSFER_FINANCE_DEBIT_REFERENCE_MISMATCH'));
  assert.ok(result.errors.some(item=>item.code==='TRANSFER_FINANCE_DEBIT_DATE_MISMATCH'));
 } finally {rmSync(directory,{recursive:true,force:true});}
});
