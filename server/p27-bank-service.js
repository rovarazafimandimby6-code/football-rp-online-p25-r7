import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const idOf = (value, max=80) => typeof value==='string' && value.length>0 && value.length<=max && value.trim()===value && !/[<>\u0000-\u001f\u007f]/.test(value) ? value : null;
const amountOf = value => Number.isSafeInteger(value) && value>0 && value<=1_000_000_000 ? value : null;
const clone = value => structuredClone(value);

/**
 * Central P27 bank ledger. Current-account money remains in the authoritative
 * player wallet / club treasury; this service stores savings liabilities and
 * an idempotent journal for transfers between those ledgers.
 */
export class P27BankService {
  constructor(directory,{progressionStore,clubFinanceService,now=()=>Date.now(),savingsRateBps=0,creditEnabled=false}={}) {
    if(!progressionStore || !clubFinanceService?.store) throw new Error('BANK_DEPENDENCIES_REQUIRED');
    this.directory=path.resolve(directory);
    mkdirSync(this.directory,{recursive:true});
    this.file=path.join(this.directory,'p27-bank.json');
    this.progressionStore=progressionStore;
    this.clubFinanceService=clubFinanceService;
    this.now=now;
    this.savingsRateBps=Number.isSafeInteger(savingsRateBps)&&savingsRateBps>=0&&savingsRateBps<=10000?savingsRateBps:0;
    this.creditEnabled=creditEnabled===true;
    this.state=this.load();
  }
  load(){
    try{
      const value=JSON.parse(readFileSync(this.file,'utf8'));
      if(value?.version!==1||!Array.isArray(value.accounts)||!Array.isArray(value.operations)||!Array.isArray(value.history))throw new Error('bad schema');
      const accounts=new Map();
      for(const row of value.accounts){
        if(!row||!['player','club'].includes(row.ownerType)||!idOf(row.ownerId,64)||
            !Number.isSafeInteger(row.savings)||row.savings<0||row.savings>1_000_000_000_000||
            !Number.isSafeInteger(row.interestPaid??0)||(row.interestPaid??0)<0||
            accounts.has(this.key(row.ownerType,row.ownerId)))throw new Error('bad account');
        accounts.set(this.key(row.ownerType,row.ownerId),{ownerType:row.ownerType,ownerId:row.ownerId,savings:row.savings,interestPaid:row.interestPaid??0});
      }
      const ids=new Set();
      for(const op of value.operations){
        if(!op||!idOf(op.id,80)||ids.has(op.id)||!['deposit','withdraw'].includes(op.action)||
            !['player','club'].includes(op.ownerType)||!idOf(op.ownerId,64)||amountOf(op.amount)===null||
            !['prepared','source-posted','completed'].includes(op.status)||
            !Number.isSafeInteger(op.createdAt)||op.createdAt<0)throw new Error('bad operation');
        if(!accounts.has(this.key(op.ownerType,op.ownerId)))throw new Error('operation account missing');
        ids.add(op.id);
      }
      const operationsById=new Map(value.operations.map(op=>[op.id,op]));
      const historyIds=new Set();
      for(const item of value.history){
        const op=item&&operationsById.get(item.id);
        if(!item||!idOf(item.id,80)||historyIds.has(item.id)||!op||op.status!=='completed'||
            item.ownerType!==op.ownerType||item.ownerId!==op.ownerId||item.action!==op.action||
            item.amount!==op.amount||item.createdAt!==op.createdAt)throw new Error('bad history');
        historyIds.add(item.id);
      }
      for(const op of value.operations){
        if((op.status==='completed')!==historyIds.has(op.id))throw new Error('operation history mismatch');
      }
      return {version:1,accounts:[...accounts.values()],operations:value.operations,history:value.history};
    }catch(error){
      if(error.code!=='ENOENT')throw new Error('BANK_STORE_CORRUPT');
      const initial={version:1,accounts:[],operations:[],history:[]};
      if(!this.persist(initial))throw new Error('BANK_STORE_INITIALIZATION_FAILED');
      return initial;
    }
  }
  persist(next=this.state){
    const temp=`${this.file}.${process.pid}.${randomUUID()}.tmp`;
    try{writeFileSync(temp,JSON.stringify(next),{mode:0o600});renameSync(temp,this.file);this.state=next;return true;}
    catch{try{unlinkSync(temp);}catch{}return false;}
  }
  key(type,id){return `${type}:${id}`;}
  account(type,id,{create=true}={}){
    const key=this.key(type,id);
    let row=this.state.accounts.find(x=>this.key(x.ownerType,x.ownerId)===key);
    if(!row&&create){
      row={ownerType:type,ownerId:id,savings:0,interestPaid:0};
      const next=clone(this.state);next.accounts.push(row);
      if(!this.persist(next))return null;
    }
    return row||null;
  }
  sourceBalance(type,id){
    return type==='player'?this.progressionStore.get(id).coins:this.clubFinanceService.store.balance(id);
  }
  postSource(type,id,action,amount,operationId,createdAt){
    const direction=action==='deposit'?'expense':'income';
    if(type==='player'){
      return action==='deposit'
        ? this.progressionStore.spendCoins(id,{transactionId:`bank-${operationId}`,amount})
        : this.progressionStore.creditCoins(id,{transactionId:`bank-${operationId}`,amount});
    }
    return this.clubFinanceService.store.post(id,{
      id:`bank-${operationId}`,category:'other',amount,direction,
      description:action==='deposit'?'Versement vers épargne':'Retrait depuis épargne',
      createdAt,referenceId:operationId
    });
  }
  transfer({ownerType='player',ownerId,action,amount,operationId}={}){
    const type=ownerType,id=idOf(ownerId,64),opId=idOf(operationId,75),value=amountOf(amount);
    if(!['player','club'].includes(type)||!id||!opId||!['deposit','withdraw'].includes(action)||value===null)return {ok:false,reason:'invalid-bank-transfer'};
    if(!Number.isSafeInteger(this.now())||this.now()<0)return {ok:false,reason:'invalid-time'};
    let operation=this.state.operations.find(x=>x.id===opId);
    if(operation&&(operation.ownerType!==type||operation.ownerId!==id||operation.action!==action||operation.amount!==value))
      return {ok:false,reason:'transaction-id-conflict'};
    const currentBalance=this.sourceBalance(type,id);
    if(!Number.isSafeInteger(currentBalance)||currentBalance<0)
      return {ok:false,reason:'source-account-not-found'};
    let account=this.account(type,id);
    if(!account)return {ok:false,reason:'bank-persistence-failed'};
    if(operation?.status==='completed')return {ok:true,duplicate:true,account:clone(account)};
    if(!operation){
      if(action==='deposit'&&account.savings>1_000_000_000_000-value)return {ok:false,reason:'savings-limit-exceeded'};
      if(action==='withdraw'&&account.savings<value)return {ok:false,reason:'insufficient-savings'};
      if(action==='deposit'&&this.sourceBalance(type,id)<value)return {ok:false,reason:'insufficient-funds'};
      operation={id:opId,ownerType:type,ownerId:id,action,amount:value,status:'prepared',createdAt:this.now()};
      const next=clone(this.state);next.operations.push(operation);
      if(!this.persist(next))return {ok:false,reason:'bank-persistence-failed'};
    }
    operation=this.state.operations.find(x=>x.id===opId);
    account=this.account(type,id);
    if(action==='withdraw'&&operation.status==='prepared'){
      const next=clone(this.state),row=next.accounts.find(x=>x.ownerType===type&&x.ownerId===id),op=next.operations.find(x=>x.id===opId);
      if(row.savings<value)return {ok:false,reason:'insufficient-savings'};
      row.savings-=value;op.status='source-posted';
      if(!this.persist(next))return {ok:false,reason:'bank-persistence-failed',pending:true};
      operation=this.state.operations.find(x=>x.id===opId);
    }
    if(action==='deposit'&&operation.status==='prepared'){
      let source;
      try { source=this.postSource(type,id,action,value,opId,operation.createdAt); }
      catch(error) { return {ok:false,reason:String(error?.message||'source-debit-failed'),pending:true}; }
      if(!source.ok)return {ok:false,reason:source.reason||'source-debit-failed',pending:true};
      const next=clone(this.state);next.operations.find(x=>x.id===opId).status='source-posted';
      if(!this.persist(next))return {ok:false,reason:'bank-persistence-failed',pending:true};
      operation=this.state.operations.find(x=>x.id===opId);
    }
    if(action==='withdraw'&&operation.status==='source-posted'){
      let source;
      try { source=this.postSource(type,id,action,value,opId,operation.createdAt); }
      catch(error) { return {ok:false,reason:String(error?.message||'source-credit-failed'),pending:true}; }
      if(!source.ok)return {ok:false,reason:source.reason||'source-credit-failed',pending:true};
    }
    const next=clone(this.state),row=next.accounts.find(x=>x.ownerType===type&&x.ownerId===id),op=next.operations.find(x=>x.id===opId);
    if(action==='deposit')row.savings+=value;
    op.status='completed';
    next.history.push({id:opId,ownerType:type,ownerId:id,action,amount:value,createdAt:op.createdAt});
    if(!this.persist(next))return {ok:false,reason:'bank-persistence-failed',pending:true};
    return {ok:true,duplicate:false,account:clone(this.account(type,id)),sourceBalance:this.sourceBalance(type,id)};
  }
  retryPending(){
    const pending=this.state.operations.filter(x=>x.status!=='completed');
    const results=pending.map(x=>this.transfer({ownerType:x.ownerType,ownerId:x.ownerId,action:x.action,amount:x.amount,operationId:x.id}));
    return {ok:results.every(x=>x.ok),pending:results.filter(x=>!x.ok).length,processed:results.length};
  }
  summary(type,id){
    if(!['player','club'].includes(type)||!idOf(id,64))return null;
    const currentBalance=this.sourceBalance(type,id);
    if(!Number.isSafeInteger(currentBalance)||currentBalance<0)return null;
    const account=this.account(type,id,{create:false});
    return {bank:'CAPITAL ONEIR',ownerType:type,ownerId:id,currentBalance,savingsBalance:account?.savings??0,savingsRateBps:this.savingsRateBps,creditAvailable:this.creditEnabled,loans:[],recentTransactions:this.state.history.filter(x=>x.ownerType===type&&x.ownerId===id).slice(-30).reverse()};
  }
  audit(){
    const issues=[],historyCounts=new Map(),expectedBalances=new Map();
    for(const item of this.state.history){
      if(!item||!idOf(item.id,80)||!['player','club'].includes(item.ownerType)||!idOf(item.ownerId,64)||
          !['deposit','withdraw'].includes(item.action)||amountOf(item.amount)===null||
          !Number.isSafeInteger(item.createdAt)||item.createdAt<0){
        issues.push({type:'invalid-bank-history-entry'});continue;
      }
      historyCounts.set(item.id,(historyCounts.get(item.id)||0)+1);
    }
    for(const op of this.state.operations){
      if(op.status!=='completed')issues.push({type:'bank-operation-pending',operationId:op.id,status:op.status});
      const count=historyCounts.get(op.id)||0;
      if(op.status==='completed'&&count!==1)issues.push({type:'bank-operation-history-mismatch',operationId:op.id,count});
      if(op.status!=='completed'&&count!==0)issues.push({type:'pending-bank-operation-has-history',operationId:op.id});
      const key=this.key(op.ownerType,op.ownerId);
      if(op.status==='completed'){
        const nextExpected=(expectedBalances.get(key)||0)+(op.action==='deposit'?op.amount:-op.amount);
        if(!Number.isSafeInteger(nextExpected)||nextExpected<0)issues.push({type:'bank-savings-ledger-overflow',operationId:op.id});
        expectedBalances.set(key,nextExpected);
      }
    }
    for(const [id,count] of historyCounts){
      if(count!==1)issues.push({type:'duplicate-bank-history-entry',operationId:id,count});
      if(!this.state.operations.some(op=>op.id===id))issues.push({type:'orphan-bank-history-entry',operationId:id});
    }
    // Verify that every completed bank operation is reflected in the
    // authoritative current-account ledger, not only in the savings journal.
    for(const op of this.state.operations){
      if(op.status!=='completed') continue;
      const expectedDirection=op.action==='deposit'?'spend':'credit';
      if(op.ownerType==='player'){
        const progression=this.progressionStore.get(op.ownerId);
        if(Array.isArray(progression.coinTransactions)){
          const tx=progression.coinTransactions.find(item=>item.id===`bank-${op.id}`);
          if(!tx) issues.push({type:'bank-player-source-entry-missing',operationId:op.id});
          else if(tx.direction!==expectedDirection||tx.amount!==op.amount)
            issues.push({type:'bank-player-source-entry-conflict',operationId:op.id});
        }
      }else{
        const account=this.clubFinanceService.store.getAccount(op.ownerId);
        const entry=account?.entries.find(item=>item.id===`bank-${op.id}`);
        const direction=op.action==='deposit'?'expense':'income';
        if(!entry) issues.push({type:'bank-club-source-entry-missing',operationId:op.id});
        else if(entry.direction!==direction||entry.amount!==op.amount||entry.referenceId!==op.id||entry.createdAt!==op.createdAt)
          issues.push({type:'bank-club-source-entry-conflict',operationId:op.id});
      }
    }
    // Detect source-ledger entries whose bank operation was lost.
    for(const account of this.clubFinanceService.store.accounts.values()){
      for(const entry of account.entries||[]){
        if(!entry.id.startsWith('bank-')) continue;
        const operationId=entry.referenceId;
        const op=this.state.operations.find(item=>item.id===operationId);
        if(!op||op.ownerType!=='club'||op.ownerId!==account.clubId)
          issues.push({type:'bank-orphan-club-source-entry',clubId:account.clubId,entryId:entry.id});
      }
    }
    for(const player of this.progressionStore.state?.players||[]){
      for(const tx of player.progression?.coinTransactions||[]){
        if(!tx.id.startsWith('bank-')) continue;
        const operationId=tx.id.slice('bank-'.length);
        const op=this.state.operations.find(item=>item.id===operationId);
        if(!op||op.ownerType!=='player'||op.ownerId!==player.accountId)
          issues.push({type:'bank-orphan-player-source-entry',accountId:player.accountId,entryId:tx.id});
      }
    }
    for(const account of this.state.accounts){
      const key=this.key(account.ownerType,account.ownerId),expected=expectedBalances.get(key)||0;
      if(!Number.isSafeInteger(account.savings)||account.savings<0)issues.push({type:'invalid-savings-balance',ownerType:account.ownerType,ownerId:account.ownerId});
      if(account.savings!==expected)issues.push({type:'bank-savings-ledger-mismatch',ownerType:account.ownerType,ownerId:account.ownerId,expected,actual:account.savings});
    }
    return {ok:issues.length===0,accounts:this.state.accounts.length,operations:this.state.operations.length,issues};
  }
}
