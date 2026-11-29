const validId=(value,max=80)=>typeof value==='string'&&value.length>0&&value.length<=max&&value.trim()===value&&!/[<>\u0000-\u001f\u007f]/.test(value);
const validAmount=value=>Number.isSafeInteger(value)&&value>0&&value<=1_000_000_000;
const copy=value=>JSON.parse(JSON.stringify(value));

/** Offline savings ledger backed by the local player wallet and club treasury. */
export class P27LocalBank {
  constructor({storage,playerWallet,clubFinanceStore,storageKey='p27-local-bank.v1',now=()=>Date.now()}={}){
    if(!storage?.getItem||!storage?.setItem||!playerWallet?.spendCoins||!playerWallet?.creditCoins||!clubFinanceStore?.post)throw new Error('LOCAL_BANK_DEPENDENCIES_REQUIRED');
    this.storage=storage;this.playerWallet=playerWallet;this.clubFinanceStore=clubFinanceStore;this.storageKey=storageKey;this.now=now;
    this.state=this.load();
    this.retryPending();
  }
  load(){
    const raw=this.storage.getItem(this.storageKey);
    if(!raw)return {version:1,accounts:[],operations:[],history:[]};
    let value;try{value=JSON.parse(raw);}catch{throw new Error('LOCAL_BANK_STORE_CORRUPT');}
    if(value?.version!==1||!Array.isArray(value.accounts)||!Array.isArray(value.operations)||!Array.isArray(value.history))throw new Error('LOCAL_BANK_STORE_CORRUPT');
    const accountKeys=new Set(),operationIds=new Set();
    for(const row of value.accounts){
      if(!row||!['player','club'].includes(row.ownerType)||!validId(row.ownerId,64)||!Number.isSafeInteger(row.savings)||row.savings<0||accountKeys.has(this.key(row.ownerType,row.ownerId)))throw new Error('LOCAL_BANK_STORE_CORRUPT');
      accountKeys.add(this.key(row.ownerType,row.ownerId));
    }
    for(const op of value.operations){
      if(!op||!validId(op.id,75)||!['player','club'].includes(op.ownerType)||!validId(op.ownerId,64)||!['deposit','withdraw'].includes(op.action)||!validAmount(op.amount)||!['prepared','source-posted','completed'].includes(op.status)||!Number.isSafeInteger(op.createdAt)||op.createdAt<0||operationIds.has(op.id)||!accountKeys.has(this.key(op.ownerType,op.ownerId)))throw new Error('LOCAL_BANK_STORE_CORRUPT');
      operationIds.add(op.id);
    }
    const operationsById=new Map(value.operations.map(op=>[op.id,op]));
    const historyIds=new Set();
    for(const item of value.history){
      const op=item&&operationsById.get(item.id);
      if(!item||!validId(item.id,75)||historyIds.has(item.id)||!op||op.status!=='completed'||
          item.ownerType!==op.ownerType||item.ownerId!==op.ownerId||item.action!==op.action||
          item.amount!==op.amount||item.createdAt!==op.createdAt)throw new Error('LOCAL_BANK_STORE_CORRUPT');
      historyIds.add(item.id);
    }
    for(const op of value.operations){
      if((op.status==='completed')!==historyIds.has(op.id))throw new Error('LOCAL_BANK_STORE_CORRUPT');
    }
    return {version:1,accounts:value.accounts,operations:value.operations,history:value.history};
  }
  persist(next){try{this.storage.setItem(this.storageKey,JSON.stringify(next));this.state=next;return true;}catch{return false;}}
  key(type,id){return type+':'+id;}
  getAccount(type,id,create=true){
    let row=this.state.accounts.find(x=>this.key(x.ownerType,x.ownerId)===this.key(type,id));
    if(!row&&create){const next=copy(this.state);row={ownerType:type,ownerId:id,savings:0};next.accounts.push(row);if(!this.persist(next))return null;row=this.state.accounts.find(x=>this.key(x.ownerType,x.ownerId)===this.key(type,id));}
    return row||null;
  }
  balance(type,id){return type==='player'?this.playerWallet.profile.progression.coins:this.clubFinanceStore.balance(id);}
  postSource(type,id,action,amount,op){
    if(type==='player')return action==='deposit'
      ?this.playerWallet.spendCoins({transactionId:'bk-'+op.id,amount})
      :this.playerWallet.creditCoins({transactionId:'bk-'+op.id,amount});
    return this.clubFinanceStore.post(id,{id:'bk-'+op.id,category:'other',amount,direction:action==='deposit'?'expense':'income',description:action==='deposit'?'Versement vers épargne':'Retrait depuis épargne',createdAt:op.createdAt,referenceId:op.id});
  }
  transfer({ownerType='player',ownerId,action,amount,operationId}={}){
    const type=ownerType,id=ownerId,opId=operationId;
    if(!['player','club'].includes(type)||!validId(id,64)||!validId(opId,75)||!['deposit','withdraw'].includes(action)||!validAmount(amount))return {ok:false,reason:'invalid-bank-transfer'};
    const at=this.now();if(!Number.isSafeInteger(at)||at<0)return {ok:false,reason:'invalid-time'};
    let op=this.state.operations.find(x=>x.id===opId);
    if(op&&(op.ownerType!==type||op.ownerId!==id||op.action!==action||op.amount!==amount))return {ok:false,reason:'transaction-id-conflict'};
    const currentBalance=this.balance(type,id);
    if(!Number.isSafeInteger(currentBalance)||currentBalance<0)return {ok:false,reason:'source-account-not-found'};
    let account=this.getAccount(type,id);if(!account)return {ok:false,reason:'bank-persistence-failed'};
    if(op?.status==='completed')return {ok:true,duplicate:true,account:copy(account)};
    if(!op){
      if(action==='withdraw'&&account.savings<amount)return {ok:false,reason:'insufficient-savings'};
      if(action==='deposit'&&currentBalance<amount)return {ok:false,reason:'insufficient-funds'};
      op={id:opId,ownerType:type,ownerId:id,action,amount,status:'prepared',createdAt:at};
      const next=copy(this.state);next.operations.push(op);if(!this.persist(next))return {ok:false,reason:'bank-persistence-failed'};
    }
    op=this.state.operations.find(x=>x.id===opId);account=this.getAccount(type,id);
    if(action==='withdraw'&&op.status==='prepared'){
      const next=copy(this.state),row=next.accounts.find(x=>x.ownerType===type&&x.ownerId===id),entry=next.operations.find(x=>x.id===opId);
      if(row.savings<amount)return {ok:false,reason:'insufficient-savings'};
      row.savings-=amount;entry.status='source-posted';if(!this.persist(next))return {ok:false,reason:'bank-persistence-failed',pending:true};
      op=this.state.operations.find(x=>x.id===opId);
    }
    if(action==='deposit'&&op.status==='prepared'){
      let posted;try{posted=this.postSource(type,id,action,amount,op);}catch(error){return {ok:false,reason:String(error?.message||'source-debit-failed'),pending:true};}
      if(!posted.ok)return {ok:false,reason:posted.reason||'source-debit-failed',pending:true};
      const next=copy(this.state);next.operations.find(x=>x.id===opId).status='source-posted';if(!this.persist(next))return {ok:false,reason:'bank-persistence-failed',pending:true};
      op=this.state.operations.find(x=>x.id===opId);
    }
    if(action==='withdraw'&&op.status==='source-posted'){
      let posted;try{posted=this.postSource(type,id,action,amount,op);}catch(error){return {ok:false,reason:String(error?.message||'source-credit-failed'),pending:true};}
      if(!posted.ok)return {ok:false,reason:posted.reason||'source-credit-failed',pending:true};
    }
    const next=copy(this.state),row=next.accounts.find(x=>x.ownerType===type&&x.ownerId===id),entry=next.operations.find(x=>x.id===opId);
    if(action==='deposit')row.savings+=amount;
    entry.status='completed';next.history.push({id:opId,ownerType:type,ownerId:id,action,amount,createdAt:entry.createdAt});
    if(!this.persist(next))return {ok:false,reason:'bank-persistence-failed',pending:true};
    return {ok:true,duplicate:false,account:copy(this.getAccount(type,id)),currentBalance:this.balance(type,id)};
  }
  retryPending(){const pending=this.state.operations.filter(x=>x.status!=='completed');const results=pending.map(x=>this.transfer({ownerType:x.ownerType,ownerId:x.ownerId,action:x.action,amount:x.amount,operationId:x.id}));return {ok:results.every(x=>x.ok),pending:results.filter(x=>!x.ok).length,processed:results.length};}
  summary(type,id){
    if(!['player','club'].includes(type)||!validId(id,64))return null;
    const currentBalance=this.balance(type,id);
    if(!Number.isSafeInteger(currentBalance)||currentBalance<0)return null;
    const account=this.getAccount(type,id,false);
    return {bank:'CAPITAL ONEIR',ownerType:type,ownerId:id,currentBalance,savingsBalance:account?.savings??0,savingsRateBps:0,creditAvailable:false,recentTransactions:this.state.history.filter(x=>x.ownerType===type&&x.ownerId===id).slice(-20).reverse()};
  }
  audit(){
    const issues=[],counts=new Map(),expected=new Map();
    for(const item of this.state.history){
      if(!item||!validId(item.id,75)||!['player','club'].includes(item.ownerType)||!validId(item.ownerId,64)||
          !['deposit','withdraw'].includes(item.action)||!validAmount(item.amount)||!Number.isSafeInteger(item.createdAt)||item.createdAt<0){
        issues.push({type:'invalid-bank-history-entry'});continue;
      }
      counts.set(item.id,(counts.get(item.id)||0)+1);
    }
    for(const op of this.state.operations){
      const count=counts.get(op.id)||0;
      if(op.status!=='completed')issues.push({type:'bank-operation-pending',operationId:op.id});
      if(op.status==='completed'&&count!==1)issues.push({type:'bank-operation-history-mismatch',operationId:op.id});
      if(op.status!=='completed'&&count!==0)issues.push({type:'pending-bank-operation-has-history',operationId:op.id});
      if(op.status==='completed'){const key=this.key(op.ownerType,op.ownerId);expected.set(key,(expected.get(key)||0)+(op.action==='deposit'?op.amount:-op.amount));}
    }
    for(const [id,count] of counts){if(count!==1)issues.push({type:'duplicate-bank-history-entry',operationId:id,count});if(!this.state.operations.some(op=>op.id===id))issues.push({type:'orphan-bank-history-entry',operationId:id});}
    for(const row of this.state.accounts){const balance=expected.get(this.key(row.ownerType,row.ownerId))||0;if(!Number.isSafeInteger(row.savings)||row.savings<0)issues.push({type:'invalid-savings-balance',ownerId:row.ownerId});if(row.savings!==balance)issues.push({type:'bank-savings-ledger-mismatch',ownerId:row.ownerId,expected:balance,actual:row.savings});}
    return {ok:issues.length===0,accounts:this.state.accounts.length,operations:this.state.operations.length,issues};
  }
}
