import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerProfileStore } from '../src/player-profile.js';
import { P27LocalEconomy } from '../src/p27-local-economy.js';
import { P27LocalBank } from '../src/p27-local-bank.js';

function storage(){
  const data=new Map();
  return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key)};
}
function setup(){
  const localStorage=storage(),profile=new PlayerProfileStore(localStorage);
  const economy=new P27LocalEconomy({storage:localStorage,clubs:[{id:'club-local',budget:2000}],playerWallet:profile});
  const bank=new P27LocalBank({storage:localStorage,playerWallet:profile,clubFinanceStore:economy.store,now:()=>1700000000000});
  return {localStorage,profile,economy,bank};
}

test('P27 banque locale : dépôt et retrait joueur synchronisent portefeuille et épargne',()=>{
  const f=setup();
  const deposit=f.bank.transfer({ownerType:'player',ownerId:'player-local',action:'deposit',amount:100,operationId:'local-deposit-1'});
  assert.equal(deposit.ok,true);
  assert.equal(f.profile.profile.progression.coins,150);
  assert.equal(f.bank.summary('player','player-local').savingsBalance,100);
  const withdrawal=f.bank.transfer({ownerType:'player',ownerId:'player-local',action:'withdraw',amount:40,operationId:'local-withdraw-1'});
  assert.equal(withdrawal.ok,true);
  assert.equal(f.profile.profile.progression.coins,190);
  assert.equal(f.bank.summary('player','player-local').savingsBalance,60);
});

test('P27 banque locale : dépôts club isolés des pièces du joueur',()=>{
  const f=setup();
  const result=f.bank.transfer({ownerType:'club',ownerId:'club-local',action:'deposit',amount:300,operationId:'club-local-deposit'});
  assert.equal(result.ok,true);
  assert.equal(f.economy.store.balance('club-local'),1700);
  assert.equal(f.bank.summary('club','club-local').savingsBalance,300);
  assert.equal(f.profile.profile.progression.coins,250);
});

test('P27 banque locale : identifiants idempotents et refus des montants non finançables',()=>{
  const f=setup();
  const input={ownerType:'player',ownerId:'player-local',action:'deposit',amount:100,operationId:'same-local-operation'};
  assert.equal(f.bank.transfer(input).ok,true);
  assert.equal(f.bank.transfer(input).duplicate,true);
  assert.equal(f.profile.profile.progression.coins,150);
  assert.equal(f.bank.transfer({...input,amount:99}).reason,'transaction-id-conflict');
  assert.equal(f.bank.transfer({ownerType:'player',ownerId:'player-local',action:'withdraw',amount:500,operationId:'local-too-large'}).reason,'insufficient-savings');
});


test('P27 banque locale : refuse les journaux incomplets ou contradictoires au redémarrage',()=>{
  const f=setup();
  const operation={id:'persisted-local',ownerType:'player',ownerId:'player-local',action:'deposit',amount:10,status:'completed',createdAt:1700000000000};
  const history=[{id:operation.id,ownerType:operation.ownerType,ownerId:operation.ownerId,action:operation.action,amount:operation.amount,createdAt:operation.createdAt}];
  const write=value=>f.localStorage.setItem('p27-local-bank.v1',JSON.stringify(value));
  const valid={version:1,accounts:[{ownerType:'player',ownerId:'player-local',savings:10}],operations:[operation],history};
  write({...valid,history:[]});
  assert.throws(()=>new P27LocalBank({storage:f.localStorage,playerWallet:f.profile,clubFinanceStore:f.economy.store}),/LOCAL_BANK_STORE_CORRUPT/);
  write({...valid,history:[{...history[0],amount:9}]});
  assert.throws(()=>new P27LocalBank({storage:f.localStorage,playerWallet:f.profile,clubFinanceStore:f.economy.store}),/LOCAL_BANK_STORE_CORRUPT/);
  write({...valid,operations:[{...operation,createdAt:-1}]});
  assert.throws(()=>new P27LocalBank({storage:f.localStorage,playerWallet:f.profile,clubFinanceStore:f.economy.store}),/LOCAL_BANK_STORE_CORRUPT/);
  write({...valid,accounts:[]});
  assert.throws(()=>new P27LocalBank({storage:f.localStorage,playerWallet:f.profile,clubFinanceStore:f.economy.store}),/LOCAL_BANK_STORE_CORRUPT/);
});


test('P27 banque locale : conflit d’identifiant entre propriétaires sans création de compte parasite',()=>{
  const f=setup();
  const input={ownerType:'player',ownerId:'player-local',action:'deposit',amount:50,operationId:'shared-local-id'};
  assert.equal(f.bank.transfer(input).ok,true);
  const conflict=f.bank.transfer({...input,ownerId:'player-other'});
  assert.deepEqual(conflict,{ok:false,reason:'transaction-id-conflict'});
  assert.equal(f.bank.state.accounts.some(row=>row.ownerType==='player'&&row.ownerId==='player-other'),false);
  assert.equal(f.bank.audit().ok,true);
});

test('P27 banque locale : refuse un club sans compte courant avant toute création bancaire',()=>{
  const f=setup();
  const result=f.bank.transfer({ownerType:'club',ownerId:'club-not-opened',action:'deposit',amount:10,operationId:'missing-local-source'});
  assert.deepEqual(result,{ok:false,reason:'source-account-not-found'});
  assert.equal(f.bank.state.accounts.some(row=>row.ownerType==='club'&&row.ownerId==='club-not-opened'),false);
  assert.equal(f.bank.state.operations.length,0);
  assert.equal(f.bank.audit().ok,true);
});


test('P27 banque locale : consulter un club absent ne crée pas de compte bancaire',()=>{
  const f=setup();
  assert.equal(f.bank.summary('club','club-not-opened'),null);
  assert.equal(f.bank.state.accounts.length,0);
  assert.equal(f.bank.state.operations.length,0);
});
