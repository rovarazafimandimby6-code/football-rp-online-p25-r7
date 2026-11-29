import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { P27BankService } from '../server/p27-bank-service.js';
import { ClubFinanceStore } from '../src/p27-club-finance.js';

class MemoryProgression {
  constructor(coins=500){this.coins=coins;this.transactions=new Map();this.failCreditOnce=false;}
  get(){return {coins:this.coins};}
  spendCoins(_id,{transactionId,amount}){
    const old=this.transactions.get(transactionId);
    if(old)return {...old,duplicate:true};
    if(this.coins<amount)return {ok:false,reason:'insufficient-coins'};
    this.coins-=amount;const result={ok:true};this.transactions.set(transactionId,result);return result;
  }
  creditCoins(_id,{transactionId,amount}){
    const old=this.transactions.get(transactionId);
    if(old)return {...old,duplicate:true};
    if(this.failCreditOnce){this.failCreditOnce=false;throw new Error('TEMPORARY_CREDIT_FAILURE');}
    this.coins+=amount;const result={ok:true};this.transactions.set(transactionId,result);return result;
  }
}
function setup(){
  const directory=mkdtempSync(path.join(tmpdir(),'p27-bank-'));
  const progressionStore=new MemoryProgression(500);
  const storageData=new Map();
  const storage={getItem:key=>storageData.get(key)??null,setItem:(key,value)=>storageData.set(key,String(value))};
  const store=new ClubFinanceStore(storage,'bank-test');
  store.openAccount('club-human',2000);
  const clubFinanceService={store};
  const service=new P27BankService(directory,{progressionStore,clubFinanceService,now:()=>1700000000000});
  return {directory,progressionStore,store,service,cleanup:()=>rmSync(directory,{recursive:true,force:true})};
}


test('P27 banque : refuse un club sans compte courant avant de créer un compte bancaire',()=>{
  const f=setup();try{
    const result=f.service.transfer({ownerType:'club',ownerId:'club-missing',action:'withdraw',amount:10,operationId:'missing-source'});
    assert.deepEqual(result,{ok:false,reason:'source-account-not-found'});
    assert.equal(f.service.state.accounts.some(account=>account.ownerType==='club'&&account.ownerId==='club-missing'),false);
    assert.equal(f.service.state.operations.length,0);
    assert.equal(f.service.audit().ok,true);
  }finally{f.cleanup();}
});

test('P27 banque : dépôt joueur débite le portefeuille une seule fois',()=>{
  const f=setup();try{
    const result=f.service.transfer({ownerType:'player',ownerId:'player-1',action:'deposit',amount:100,operationId:'player-deposit-1'});
    assert.equal(result.ok,true);
    assert.equal(f.progressionStore.coins,400);
    assert.equal(f.service.summary('player','player-1').savingsBalance,100);
    assert.equal(f.service.transfer({ownerType:'player',ownerId:'player-1',action:'deposit',amount:100,operationId:'player-deposit-1'}).duplicate,true);
    assert.equal(f.progressionStore.coins,400);
    assert.equal(f.service.audit().ok,true);
  }finally{f.cleanup();}
});

test('P27 banque : retrait joueur crédite le portefeuille et réduit l’épargne',()=>{
  const f=setup();try{
    f.service.transfer({ownerType:'player',ownerId:'player-1',action:'deposit',amount:100,operationId:'deposit-before-withdraw'});
    const result=f.service.transfer({ownerType:'player',ownerId:'player-1',action:'withdraw',amount:40,operationId:'player-withdraw-1'});
    assert.equal(result.ok,true);
    assert.equal(f.progressionStore.coins,440);
    assert.equal(f.service.summary('player','player-1').savingsBalance,60);
  }finally{f.cleanup();}
});

test('P27 banque : épargne club séparée de la trésorerie et transactions tracées',()=>{
  const f=setup();try{
    const deposit=f.service.transfer({ownerType:'club',ownerId:'club-human',action:'deposit',amount:300,operationId:'club-deposit-1'});
    assert.equal(deposit.ok,true);
    assert.equal(f.store.balance('club-human'),1700);
    assert.equal(f.service.summary('club','club-human').savingsBalance,300);
    const withdrawal=f.service.transfer({ownerType:'club',ownerId:'club-human',action:'withdraw',amount:100,operationId:'club-withdraw-1'});
    assert.equal(withdrawal.ok,true);
    assert.equal(f.store.balance('club-human'),1800);
    assert.equal(f.service.summary('club','club-human').savingsBalance,200);
    assert.equal(f.service.audit().ok,true);
  }finally{f.cleanup();}
});

test('P27 banque : retrait interrompu reprend sans perdre ni dupliquer les pièces',()=>{
  const f=setup();try{
    f.service.transfer({ownerType:'player',ownerId:'player-1',action:'deposit',amount:100,operationId:'deposit-recovery'});
    f.progressionStore.failCreditOnce=true;
    const first=f.service.transfer({ownerType:'player',ownerId:'player-1',action:'withdraw',amount:40,operationId:'withdraw-recovery'});
    assert.equal(first.ok,false);
    assert.equal(first.pending,true);
    assert.equal(f.service.summary('player','player-1').savingsBalance,60);
    const retry=f.service.retryPending();
    assert.equal(retry.ok,true);
    assert.equal(f.progressionStore.coins,440);
    assert.equal(f.service.summary('player','player-1').savingsBalance,60);
    assert.equal(f.service.audit().ok,true);
  }finally{f.cleanup();}
});


test('P27 banque : reprend un dépôt interrompu après débit source sans débiter deux fois',()=>{
  const f=setup();try{
    const persist=f.service.persist.bind(f.service);
    let calls=0;
    f.service.persist=next=>{
      calls++;
      if(calls===3)return false;
      return persist(next);
    };
    const first=f.service.transfer({ownerType:'player',ownerId:'player-deposit-retry',action:'deposit',amount:125,operationId:'deposit-after-source-post'});
    assert.equal(first.ok,false);
    assert.equal(first.pending,true);
    assert.equal(f.progressionStore.coins,375);
    assert.equal(f.service.summary('player','player-deposit-retry').savingsBalance,0);
    f.service.persist=persist;
    const retry=f.service.retryPending();
    assert.equal(retry.ok,true);
    assert.equal(f.progressionStore.coins,375);
    assert.equal(f.service.summary('player','player-deposit-retry').savingsBalance,125);
    assert.equal(f.service.audit().ok,true,JSON.stringify(f.service.audit().issues));
    const restarted=new P27BankService(f.directory,{
      progressionStore:f.progressionStore,clubFinanceService:{store:f.store},now:()=>1700000000000
    });
    assert.equal(restarted.audit().ok,true,JSON.stringify(restarted.audit().issues));
    assert.equal(restarted.transfer({ownerType:'player',ownerId:'player-deposit-retry',action:'deposit',amount:125,operationId:'deposit-after-source-post'}).duplicate,true);
    assert.equal(f.progressionStore.coins,375);
  }finally{f.cleanup();}
});

test('P27 banque : refuse les identifiants réutilisés avec un montant différent et les retraits sans solde',()=>{
  const f=setup();try{
    f.service.transfer({ownerType:'player',ownerId:'player-1',action:'deposit',amount:100,operationId:'fixed-operation'});
    assert.equal(f.service.transfer({ownerType:'player',ownerId:'player-1',action:'deposit',amount:99,operationId:'fixed-operation'}).reason,'transaction-id-conflict');
    assert.equal(f.service.transfer({ownerType:'player',ownerId:'player-conflict-account',action:'deposit',amount:100,operationId:'fixed-operation'}).reason,'transaction-id-conflict');
    assert.equal(f.service.state.accounts.some(account=>account.ownerType==='player'&&account.ownerId==='player-conflict-account'),false);
    assert.equal(f.service.transfer({ownerType:'player',ownerId:'player-1',action:'withdraw',amount:200,operationId:'too-large-withdraw'}).reason,'insufficient-savings');
  }finally{f.cleanup();}
});


test('P27 banque : un redémarrage conserve tout l’historique nécessaire au rapprochement',()=>{
 const f=setup();try{
  const count=10001;
  const operations=Array.from({length:count},(_,i)=>({
   id:`long-history-${i}`,ownerType:'player',ownerId:'player-1',
   action:'deposit',amount:1,status:'completed',createdAt:1700000000000+i
  }));
  const history=operations.map(({id,ownerType,ownerId,action,amount,createdAt})=>({
   id,ownerType,ownerId,action,amount,createdAt
  }));
  writeFileSync(path.join(f.directory,'p27-bank.json'),JSON.stringify({
   version:1,accounts:[{ownerType:'player',ownerId:'player-1',savings:count,interestPaid:0}],
   operations,history
  }));
  const restarted=new P27BankService(f.directory,{
   progressionStore:f.progressionStore,clubFinanceService:{store:f.store},now:()=>1700000000000
  });
  assert.equal(restarted.state.history.length,count);
  assert.equal(restarted.audit().ok,true);
  assert.equal(restarted.audit().operations,count);
 }finally{f.cleanup();}
});


test('P27 banque : refuse au redémarrage un historique qui ne correspond pas au journal',()=>{
 const f=setup();try{
  const operation={id:'persisted-deposit',ownerType:'player',ownerId:'player-1',action:'deposit',amount:10,status:'completed',createdAt:1700000000000};
  const writeState=overrides=>writeFileSync(path.join(f.directory,'p27-bank.json'),JSON.stringify({
   version:1,accounts:[{ownerType:'player',ownerId:'player-1',savings:10,interestPaid:0}],
   operations:[operation],history:[{id:operation.id,ownerType:'player',ownerId:'player-1',action:'deposit',amount:10,createdAt:operation.createdAt}],
   ...overrides
  }));
  writeState({history:[{id:operation.id,ownerType:'player',ownerId:'player-1',action:'deposit',amount:9,createdAt:operation.createdAt}]});
  assert.throws(()=>new P27BankService(f.directory,{progressionStore:f.progressionStore,clubFinanceService:{store:f.store}}),/BANK_STORE_CORRUPT/);
  writeState({history:[]});
  assert.throws(()=>new P27BankService(f.directory,{progressionStore:f.progressionStore,clubFinanceService:{store:f.store}}),/BANK_STORE_CORRUPT/);
 }finally{f.cleanup();}
});

test('P27 banque : refuse les soldes d’intérêts et dates de transaction persistés invalides',()=>{
 const f=setup();try{
  const operation={id:'persisted-deposit',ownerType:'player',ownerId:'player-1',action:'deposit',amount:10,status:'completed',createdAt:1700000000000};
  const history=[{id:operation.id,ownerType:'player',ownerId:'player-1',action:'deposit',amount:10,createdAt:operation.createdAt}];
  const writeState=(account,op=operation)=>writeFileSync(path.join(f.directory,'p27-bank.json'),JSON.stringify({
   version:1,accounts:[account],operations:[op],history
  }));
  writeState({ownerType:'player',ownerId:'player-1',savings:10,interestPaid:-1});
  assert.throws(()=>new P27BankService(f.directory,{progressionStore:f.progressionStore,clubFinanceService:{store:f.store}}),/BANK_STORE_CORRUPT/);
  writeState({ownerType:'player',ownerId:'player-1',savings:10,interestPaid:0},{...operation,createdAt:-1});
  assert.throws(()=>new P27BankService(f.directory,{progressionStore:f.progressionStore,clubFinanceService:{store:f.store}}),/BANK_STORE_CORRUPT/);
 }finally{f.cleanup();}
});

test('P27 banque : rapproche le journal bancaire avec la trésorerie source et détecte les écritures orphelines',()=>{
 const f=setup();try{
  const first=f.service.transfer({ownerType:'club',ownerId:'club-human',action:'deposit',amount:100,operationId:'audit-bank-source'});
  assert.equal(first.ok,true);
  const account=f.store.accounts.get('club-human');
  account.entries=account.entries.filter(entry=>entry.id!=='bank-audit-bank-source');
  f.store.post('club-human',{id:'bank-orphan-entry',category:'other',amount:25,direction:'expense',createdAt:1700000000000,referenceId:'missing-bank-operation'});
  const audit=f.service.audit();
  assert.equal(audit.ok,false);
  assert.ok(audit.issues.some(issue=>issue.type==='bank-club-source-entry-missing'));
  assert.ok(audit.issues.some(issue=>issue.type==='bank-orphan-club-source-entry'));
 }finally{f.cleanup();}
});


test('P27 banque : refuse une opération persistée qui référence un compte absent',()=>{
 const f=setup();try{
  writeFileSync(path.join(f.directory,'p27-bank.json'),JSON.stringify({
   version:1,accounts:[],operations:[{id:'missing-account-op',ownerType:'player',ownerId:'player-1',action:'deposit',amount:10,status:'prepared',createdAt:1700000000000}],history:[]
  }));
  assert.throws(()=>new P27BankService(f.directory,{progressionStore:f.progressionStore,clubFinanceService:{store:f.store}}),/BANK_STORE_CORRUPT/);
 }finally{f.cleanup();}
});

test('P27 banque : refuse un dépôt qui dépasserait le plafond technique du registre épargne',()=>{
 const f=setup();try{
  const maximum=1_000_000_000_000;
  writeFileSync(path.join(f.directory,'p27-bank.json'),JSON.stringify({
   version:1,accounts:[{ownerType:'player',ownerId:'player-1',savings:maximum-5,interestPaid:0}],operations:[],history:[]
  }));
  const restarted=new P27BankService(f.directory,{progressionStore:f.progressionStore,clubFinanceService:{store:f.store},now:()=>1700000000000});
  const result=restarted.transfer({ownerType:'player',ownerId:'player-1',action:'deposit',amount:10,operationId:'over-limit-deposit'});
  assert.equal(result.ok,false);
  assert.equal(result.reason,'savings-limit-exceeded');
  assert.equal(restarted.summary('player','player-1').savingsBalance,maximum-5);
  assert.equal(f.progressionStore.coins,500);
 }finally{f.cleanup();}
});


test('P27 banque : consulter un club absent ne crée pas de compte bancaire',()=>{
  const f=setup();try{
    assert.equal(f.service.summary('club','club-not-opened'),null);
    assert.equal(f.service.state.accounts.length,0);
    assert.equal(f.service.state.operations.length,0);
  }finally{f.cleanup();}
});
