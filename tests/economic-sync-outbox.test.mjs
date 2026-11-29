import test from 'node:test';
import assert from 'node:assert/strict';
import { EconomicSyncOutbox } from '../src/economic-sync-outbox.js';

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
}
function setup() {
  const storage = new MemoryStorage();
  let next = 0;
  const outbox = new EconomicSyncOutbox({
    storage,
    now: () => '2026-11-29T07:00:00.000Z',
    operationIdFactory: () => `economic-operation-${String(++next).padStart(4,'0')}`
  });
  return { storage, outbox };
}
const salary = {
  accountId:'google-account-1', ownerType:'player', ownerId:'player-1', type:'salary',
  entries:[
    {ownerType:'club',ownerId:'club-1',direction:'debit',category:'salary',amount:500,currency:'coins'},
    {ownerType:'player',ownerId:'player-1',direction:'credit',category:'salary',amount:500,currency:'coins'}
  ],
  metadata:{sourceEventId:'salary-event-1'}
};

test('P27 economic outbox: persists transaction facts and ordered sequence across restart',()=>{
  const f=setup();
  const first=f.outbox.enqueue(salary);
  const second=f.outbox.enqueue({...salary,metadata:{sourceEventId:'salary-event-2'}});
  const restarted=new EconomicSyncOutbox({storage:f.storage});
  assert.deepEqual(restarted.pending().map(row=>row.operationId),[first.operationId,second.operationId]);
  assert.deepEqual(restarted.pending()[0].entries,salary.entries);
  assert.equal(restarted.status().pending,2);
});

test('P27 economic outbox: refuses acknowledgement out of order or with stale revision',()=>{
  const {outbox}=setup();
  const first=outbox.enqueue(salary),second=outbox.enqueue(salary);
  assert.equal(outbox.acknowledge({operationId:second.operationId,serverVersion:2}),false);
  assert.equal(outbox.acknowledge({operationId:first.operationId,serverVersion:1}),true);
  assert.equal(outbox.acknowledge({operationId:second.operationId,serverVersion:0}),false);
  assert.equal(outbox.status().pending,1);
});

test('P27 economic outbox: account switching blocks transmission without discarding pending money movements',async()=>{
  const {outbox}=setup();
  outbox.enqueue(salary);
  let sent=0;
  const result=await outbox.flush({accountId:'google-account-2',send:async()=>{sent++;return {ok:true};}});
  assert.equal(result.ok,false);
  assert.equal(result.reason,'ECONOMIC_OUTBOX_ACCOUNT_MISMATCH');
  assert.equal(sent,0);
  assert.equal(outbox.status().pending,1);
});

test('P27 economic outbox: lost response retains operation ID for safe idempotent retry',async()=>{
  const {outbox}=setup();
  const queued=outbox.enqueue(salary);
  let calls=0;
  const sender=async operation=>{
    calls++;
    assert.equal(operation.operationId,queued.operationId);
    if(calls===1)throw new Error('NETWORK_INTERRUPTED');
    return {ok:true,operationId:operation.operationId,serverVersion:1};
  };
  const interrupted=await outbox.flush({accountId:'google-account-1',send:sender});
  assert.equal(interrupted.ok,false);
  assert.equal(outbox.pending()[0].attempts,1);
  const resumed=await outbox.flush({accountId:'google-account-1',send:sender});
  assert.deepEqual(resumed,{ok:true,uploaded:1,remaining:0});
  assert.equal(calls,2);
  assert.equal(outbox.status().serverVersion,1);
});

test('P27 economic outbox: does not apply remote snapshots over pending local operations',()=>{
  const {outbox}=setup();
  outbox.enqueue(salary);
  assert.equal(outbox.reconcileRemote({serverVersion:99}).action,'keep-local-pending');
  assert.equal(outbox.reconcileRemote({serverVersion:-1}).action,'reject-invalid-version');
});

test('P27 economic outbox: rejects invalid currency, amounts, duplicate IDs and corrupt persisted state',()=>{
  const {outbox,storage}=setup();
  assert.throws(()=>outbox.enqueue({...salary,entries:[{...salary.entries[0],currency:'USD'}]}),/ECONOMIC_OUTBOX_OPERATION_INVALID/);
  assert.throws(()=>outbox.enqueue({...salary,entries:[{...salary.entries[0],amount:0}]}),/ECONOMIC_OUTBOX_OPERATION_INVALID/);
  const valid=outbox.enqueue(salary);
  const duplicateIds=new EconomicSyncOutbox({storage:new MemoryStorage(),operationIdFactory:()=> 'fixed-economic-operation-id'});
  duplicateIds.enqueue(salary);
  assert.throws(()=>duplicateIds.enqueue(salary),/ECONOMIC_OUTBOX_OPERATION_ID_INVALID/);
  storage.setItem('fpro.economic-sync-outbox.v1','{broken');
  assert.throws(()=>outbox.status(),/ECONOMIC_OUTBOX_STATE_CORRUPT/);
  assert.ok(valid.operationId);
});

test('P27 economic outbox: serializes simultaneous flush calls',async()=>{
  const {outbox}=setup();
  outbox.enqueue(salary);
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  let calls=0;
  const send=async operation=>{
    calls++;
    await gate;
    return {ok:true,operationId:operation.operationId,serverVersion:1};
  };
  const first=outbox.flush({accountId:'google-account-1',send});
  const second=outbox.flush({accountId:'google-account-1',send});
  release();
  const [a,b]=await Promise.all([first,second]);
  assert.equal(calls,1);
  assert.equal(a.uploaded,1);
  assert.equal(b.uploaded,1);
  assert.equal(outbox.status().pending,0);
});
