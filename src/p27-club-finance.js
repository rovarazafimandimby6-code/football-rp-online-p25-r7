import { readJsonWithBackup, writeJsonWithBackup } from './persistent-json.js';
const MAX_MONEY = 1_000_000_000_000;
const cleanId = value => String(value ?? '').trim().slice(0,80);
const money = value => Number.isSafeInteger(value) && value >= 0 && value <= MAX_MONEY ? value : null;
const categories = new Set(['sponsorship','ticketing','matchday','merchandise','transfer-income','transfer-expense','wages','staff','stadium-maintenance','medical','training','travel','competition-prize','loan','other']);
const clone = value => JSON.parse(JSON.stringify(value));
const normalizeFinanceState = value => value && value.version === 1 && Array.isArray(value.accounts) ? value : null;
const safeBonusId = value => typeof value==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const normalizeEntry = entry => {
  if (!entry || typeof entry !== 'object') return null;
  const id=cleanId(entry.id), category=String(entry.category||'');
  const amount=money(entry.amount), direction=entry.direction;
  if(!id || !categories.has(category) || amount===null || amount===0 || !['income','expense'].includes(direction)) return null;
  return {id,category,amount,direction,description:String(entry.description||category).replace(/[<>\u0000-\u001f]/g,'').slice(0,120),createdAt:Number.isSafeInteger(entry.createdAt)&&entry.createdAt>=0?entry.createdAt:0,referenceId:cleanId(entry.referenceId)||null};
};
const normalizeLoan = loan => {
  if(!loan||typeof loan!=='object')return null;
  const id=cleanId(loan.id),lender=String(loan.lender||'').replace(/[<>\\u0000-\\u001f]/g,'').trim().slice(0,80);
  const principal=money(loan.principal),totalRepayment=money(loan.totalRepayment),durationWeeks=loan.durationWeeks;
  const issuedAt=Number(loan.issuedAt),paidInstallments=Number(loan.paidInstallments||0);
  if(!id||!lender||principal===null||principal===0||totalRepayment===null||totalRepayment<principal||
     !Number.isInteger(durationWeeks)||durationWeeks<1||durationWeeks>260||
     !Number.isSafeInteger(issuedAt)||issuedAt<0||!Number.isInteger(paidInstallments)||paidInstallments<0||paidInstallments>durationWeeks)return null;
  return {id,lender,principal,totalRepayment,durationWeeks,issuedAt,paidInstallments,
    installmentAmount:Math.ceil(totalRepayment/durationWeeks),
    status:paidInstallments>=durationWeeks?'repaid':'active'};
};
const normalizeSponsor = sponsor => {
  if(!sponsor||typeof sponsor!=='object')return null;
  const id=cleanId(sponsor.id), name=String(sponsor.name||'').replace(/[<>\u0000-\u001f]/g,'').trim().slice(0,80);
  const industry=String(sponsor.industry||'general').replace(/[^a-z0-9-]/gi,'').toLowerCase().slice(0,32)||'general';
  const durationWeeks=sponsor.durationWeeks, signedAt=Number(sponsor.signedAt);
  if(!id||!name||!Number.isInteger(durationWeeks)||durationWeeks<1||durationWeeks>104||!Number.isSafeInteger(signedAt)||signedAt<0)return null;
  if(sponsor.contractValue!==undefined){
    const contractValue=money(sponsor.contractValue);
    const paidMilestones=Array.isArray(sponsor.paidMilestones)?[...new Set(sponsor.paidMilestones.filter(x=>['activation','mid-season','completion'].includes(x)))]:[];
    if(contractValue===null||contractValue===0)return null;
    const activationAmount=Math.floor(contractValue*0.30);
    const midSeasonAmount=Math.floor(contractValue*0.40);
    const completionAmount=contractValue-activationAmount-midSeasonAmount;
    return {id,name,industry,contractValue,durationWeeks,signedAt,paidMilestones,
      milestones:{activation:activationAmount,'mid-season':midSeasonAmount,completion:completionAmount},
      weeklyPayment:Math.ceil(contractValue/durationWeeks),
      status:paidMilestones.length===3?'completed':'active'};
  }
  const weeklyPayment=money(sponsor.weeklyPayment),paidWeeks=Number(sponsor.paidWeeks||0);
  if(weeklyPayment===null||weeklyPayment===0||!Number.isInteger(paidWeeks)||paidWeeks<0||paidWeeks>durationWeeks)return null;
  return {id,name,industry,weeklyPayment,durationWeeks,signedAt,paidWeeks,status:paidWeeks>=durationWeeks?'completed':'active'};
};
export class ClubFinanceStore {
  constructor(storage=null, storageKey='football-rp-online.p27-finance.v1') {
    this.storage=storage; this.storageKey=storageKey; this.accounts=new Map(); this.load();
  }
  load() {
    try {
      const raw=readJsonWithBackup(this.storage,this.storageKey,normalizeFinanceState);
      if(!raw) return false;
      const restored=new Map();
      for(const item of raw.accounts) {
        const clubId=cleanId(item?.clubId), opening=money(item?.openingBalance), entries=Array.isArray(item?.entries)?item.entries.map(normalizeEntry).filter(Boolean):[];
        if(!clubId || opening===null) continue;
        const seen=new Set(); const unique=entries.filter(entry=>!seen.has(entry.id)&&seen.add(entry.id));
        const sponsors=Array.isArray(item.sponsors)?item.sponsors.map(normalizeSponsor).filter(Boolean):[],
          loans=Array.isArray(item.loans)?item.loans.map(normalizeLoan).filter(Boolean):[];
        restored.set(clubId,{clubId,openingBalance:opening,entries:unique,sponsors,loans});
      }
      this.accounts=restored; return true;
    } catch(_) { return false; }
  }
  persist() {
    return writeJsonWithBackup(this.storage,this.storageKey,{version:1,accounts:[...this.accounts.values()]},normalizeFinanceState);
  }
  openAccount(clubId, openingBalance=0) {
    const id=cleanId(clubId), opening=money(openingBalance);
    if(!id || opening===null) return {ok:false,reason:'invalid-account'};
    if(this.accounts.has(id)) return {ok:true,created:false,account:this.getAccount(id)};
    this.accounts.set(id,{clubId:id,openingBalance:opening,entries:[],sponsors:[],loans:[]});
    if(!this.persist()){this.accounts.delete(id);return {ok:false,reason:'persistence-failed'};}
    return {ok:true,created:true,account:this.getAccount(id)};
  }
  post(clubId, input) { return this.postBatch(clubId,[input]); }
  postBatch(clubId, inputs) {
    const id=cleanId(clubId), account=this.accounts.get(id);
    if(!account)return {ok:false,reason:'account-not-found'};
    if(!Array.isArray(inputs)||!inputs.length)return {ok:false,reason:'invalid-batch'};
    const entries=inputs.map(normalizeEntry);
    if(entries.some(x=>!x))return {ok:false,reason:'invalid-entry'};
    const ids=new Set();
    for(const entry of entries){
      if(ids.has(entry.id))return {ok:false,reason:'duplicate-batch-id'};
      ids.add(entry.id);
    }
    const existing=new Set(account.entries.map(x=>x.id));
    const fresh=entries.filter(x=>!existing.has(x.id));
    if(!fresh.length)return {ok:true,duplicate:true,account:this.getAccount(id)};
    let next=this.balance(id);
    for(const entry of fresh){
      next+=entry.direction==='income'?entry.amount:-entry.amount;
      if(!Number.isSafeInteger(next)||next<0||next>MAX_MONEY)return {ok:false,reason:next<0?'insufficient-funds':'balance-limit'};
    }
    account.entries.push(...fresh);
    if(!this.persist()){account.entries.splice(-fresh.length,fresh.length);return {ok:false,reason:'persistence-failed'};}
    return {ok:true,duplicate:false,posted:fresh.length,account:this.getAccount(id)};
  }
  signSponsorContract(clubId, input) {
    const id=cleanId(clubId),account=this.accounts.get(id),sponsor=normalizeSponsor(input);
    if(!account)return {ok:false,reason:'account-not-found'};
    if(!sponsor)return {ok:false,reason:'invalid-sponsor-contract'};
    if([...this.accounts.values()].some(item=>item.sponsors.some(x=>x.id===sponsor.id)))return {ok:false,reason:'sponsor-id-exists'};
    const snapshot=clone(account);
    account.sponsors.push(sponsor);
    if(sponsor.contractValue!==undefined){
      const amount=sponsor.milestones.activation;
      if(amount>0)account.entries.push(normalizeEntry({id:'sponsor-'+sponsor.id+'-activation',category:'sponsorship',amount,direction:'income',description:'Activation du partenariat : '+sponsor.name,createdAt:sponsor.signedAt,referenceId:sponsor.id}));
      sponsor.paidMilestones.push('activation');
      sponsor.status=sponsor.paidMilestones.length===3?'completed':'active';
    }
    if(!this.persist()){this.accounts.set(id,snapshot);return {ok:false,reason:'persistence-failed'};}
    return {ok:true,sponsor:clone(sponsor),account:this.getAccount(id)};
  }
  settleSponsorPayments(clubId, now) {
    const id=cleanId(clubId),account=this.accounts.get(id);
    if(!account)return {ok:false,reason:'account-not-found'};
    if(!Number.isSafeInteger(now)||now<0)return {ok:false,reason:'invalid-time'};
    const due=[];
    for(const sponsor of account.sponsors){
      if(sponsor.status!=='active')continue;
      if(sponsor.contractValue!==undefined){
        const midpoint=sponsor.signedAt+Math.ceil(sponsor.durationWeeks/2)*7*86400000;
        const completion=sponsor.signedAt+sponsor.durationWeeks*7*86400000;
        for(const [milestone,at] of [['mid-season',midpoint],['completion',completion]]){
          if(now>=at&&!sponsor.paidMilestones.includes(milestone))
            due.push({sponsorId:sponsor.id,milestone,entry:{id:'sponsor-'+sponsor.id+'-'+milestone,category:'sponsorship',amount:sponsor.milestones[milestone],direction:'income',description:'Versement sponsor : '+sponsor.name,createdAt:at,referenceId:sponsor.id}});
        }
        continue;
      }
      const elapsed=Math.floor((now-sponsor.signedAt)/(7*86400000));
      const payable=Math.max(0,Math.min(sponsor.durationWeeks,elapsed)-sponsor.paidWeeks);
      for(let i=0;i<payable;i++)due.push({sponsorId:sponsor.id,entry:{id:'sponsor-'+sponsor.id+'-'+(sponsor.paidWeeks+i+1),category:'sponsorship',amount:sponsor.weeklyPayment,direction:'income',description:'Versement sponsor : '+sponsor.name,createdAt:sponsor.signedAt+(sponsor.paidWeeks+i+1)*7*86400000,referenceId:sponsor.id}});
    }
    if(!due.length)return {ok:true,paid:0,amount:0,account:this.getAccount(id)};
    const snapshot=clone(account);
    const existing=new Set(account.entries.map(entry=>entry.id));
    const fresh=due.filter(item=>item.entry.amount>0&&!existing.has(item.entry.id)).map(item=>normalizeEntry(item.entry));
    if(fresh.some(entry=>!entry))return {ok:false,reason:'invalid-entry'};
    const nextBalance=this.balance(id)+fresh.reduce((sum,entry)=>sum+entry.amount,0);
    if(!Number.isSafeInteger(nextBalance)||nextBalance>MAX_MONEY)return {ok:false,reason:'balance-limit'};
    account.entries.push(...fresh);
    for(const sponsor of account.sponsors){
      const items=due.filter(item=>item.sponsorId===sponsor.id);
      if(!items.length)continue;
      if(sponsor.contractValue!==undefined){
        sponsor.paidMilestones=[...new Set([...sponsor.paidMilestones,...items.map(item=>item.milestone)])];
        sponsor.status=sponsor.paidMilestones.length===3?'completed':'active';
      }else{
        sponsor.paidWeeks=Math.min(sponsor.durationWeeks,sponsor.paidWeeks+items.length);
        sponsor.status=sponsor.paidWeeks>=sponsor.durationWeeks?'completed':'active';
      }
    }
    if(!this.persist()){this.accounts.set(id,snapshot);return {ok:false,reason:'persistence-failed'};}
    return {ok:true,paid:due.length,amount:fresh.reduce((n,x)=>n+x.amount,0),account:this.getAccount(id)};
  }
  postSponsorBonus(clubId,{sponsorId,id,amount,validated=false,validatedAt,description='Bonus sponsor validé'}={}) {
    const club=cleanId(clubId),account=this.accounts.get(club),sponsor=account?.sponsors.find(item=>item.id===cleanId(sponsorId));
    if(!account)return {ok:false,reason:'account-not-found'};
    if(!sponsor)return {ok:false,reason:'sponsor-not-found'};
    if(validated!==true||!safeBonusId(id)||!Number.isSafeInteger(validatedAt)||validatedAt<0)return {ok:false,reason:'bonus-validation-required'};
    const value=money(amount);
    if(value===null||value===0)return {ok:false,reason:'invalid-bonus-amount'};
    const entryId='sponsor-bonus-'+cleanId(id);
    const existing=this.accounts.values();
    for(const item of existing){
      const prior=item.entries.find(entry=>entry.id===entryId);
      if(!prior)continue;
      if(item.clubId!==club||prior.category!=='sponsorship'||prior.direction!=='income'||
          prior.amount!==value||prior.createdAt!==validatedAt||prior.referenceId!==sponsor.id)
        return {ok:false,reason:'bonus-id-conflict'};
      return {ok:true,duplicate:true,account:this.getAccount(club)};
    }
    return this.post(club,{id:entryId,category:'sponsorship',amount:value,direction:'income',
      description:String(description||'Bonus sponsor validé').slice(0,120),createdAt:validatedAt,referenceId:sponsor.id});
  }
  issueLoan(clubId,input) {
    const id=cleanId(clubId),account=this.accounts.get(id),loan=normalizeLoan(input);
    if(!account)return {ok:false,reason:'account-not-found'};
    if(!loan)return {ok:false,reason:'invalid-loan'};
    if(account.loans.some(item=>item.id===loan.id))return {ok:false,reason:'loan-id-exists'};
    const entry=normalizeEntry({id:'loan-'+loan.id,category:'loan',amount:loan.principal,direction:'income',
      description:'Décaissement du prêt : '+loan.lender,createdAt:loan.issuedAt,referenceId:loan.id});
    const next=this.balance(id)+loan.principal;
    if(!entry||!Number.isSafeInteger(next)||next>MAX_MONEY)return {ok:false,reason:'balance-limit'};
    account.entries.push(entry);account.loans.push(loan);
    if(!this.persist()){account.entries.pop();account.loans.pop();return {ok:false,reason:'persistence-failed'};}
    return {ok:true,loan:{...loan},account:this.getAccount(id)};
  }
  settleLoanRepayments(clubId,now) {
    const id=cleanId(clubId),account=this.accounts.get(id);
    if(!account)return {ok:false,reason:'account-not-found'};
    if(!Number.isSafeInteger(now)||now<0)return {ok:false,reason:'invalid-time'};
    const due=[];
    for(const loan of account.loans) {
      if(loan.status==='repaid')continue;
      const elapsed=Math.max(0,Math.floor((now-loan.issuedAt)/(7*86400000)));
      const target=Math.min(loan.durationWeeks,elapsed);
      for(let n=loan.paidInstallments;n<target;n++) {
        const amount=n===loan.durationWeeks-1
          ? loan.totalRepayment-loan.installmentAmount*(loan.durationWeeks-1)
          : loan.installmentAmount;
        due.push({loanId:loan.id,installment:n+1,amount,createdAt:loan.issuedAt+(n+1)*7*86400000});
      }
    }
    if(!due.length)return {ok:true,paid:0,account:this.getAccount(id)};
    let remaining=this.balance(id),entries=[];
    const paidByLoan=new Map();
    for(const item of due) {
      if(remaining<item.amount)break;
      remaining-=item.amount;
      entries.push({id:'loan-payment-'+item.loanId+'-'+item.installment,category:'loan',amount:item.amount,direction:'expense',
        description:'Remboursement du prêt',createdAt:item.createdAt,referenceId:item.loanId});
      paidByLoan.set(item.loanId,(paidByLoan.get(item.loanId)||0)+1);
    }
    if(!entries.length)return {ok:false,reason:'insufficient-funds',paid:0,unpaid:due.length,amount:0,account:this.getAccount(id)};
    const normalized=entries.map(normalizeEntry);
    account.entries.push(...normalized);
    for(const loan of account.loans) {
      const count=paidByLoan.get(loan.id)||0;
      if(count){loan.paidInstallments+=count;loan.status=loan.paidInstallments>=loan.durationWeeks?'repaid':'active';}
    }
    if(!this.persist()) {
      account.entries.splice(-normalized.length,normalized.length);
      for(const loan of account.loans){const count=paidByLoan.get(loan.id)||0;if(count){loan.paidInstallments-=count;loan.status='active';}}
      return {ok:false,reason:'persistence-failed'};
    }
    const amount=entries.reduce((n,x)=>n+x.amount,0);
    const unpaid=due.length-entries.length;
    return {ok:unpaid===0,reason:unpaid?'insufficient-funds':null,paid:entries.length,unpaid,amount,account:this.getAccount(id)};
  }
  balance(clubId) {
    const account=this.accounts.get(cleanId(clubId)); if(!account)return null;
    return account.entries.reduce((total,entry)=>total+(entry.direction==='income'?entry.amount:-entry.amount),account.openingBalance);
  }
  getAccount(clubId) {
    const id=cleanId(clubId), account=this.accounts.get(id); if(!account)return null;
    const income=account.entries.filter(x=>x.direction==='income').reduce((n,x)=>n+x.amount,0);
    const expenses=account.entries.filter(x=>x.direction==='expense').reduce((n,x)=>n+x.amount,0);
    return {clubId:id,openingBalance:account.openingBalance,balance:this.balance(id),totalIncome:income,totalExpenses:expenses,entries:clone(account.entries),sponsors:clone(account.sponsors||[]),loans:clone(account.loans||[])};
  }
  listAccounts(){return [...this.accounts.keys()].sort().map(id=>this.getAccount(id));}
  static calculatePayroll(contracts=[]) {
    if(!Array.isArray(contracts)) return {ok:false,reason:'invalid-contracts'};
    let total=0;
    for(const contract of contracts) {
      const wage=money(contract?.weeklyWage);
      if(wage===null) return {ok:false,reason:'invalid-weekly-wage'};
      total+=wage;
      if(!Number.isSafeInteger(total)||total>MAX_MONEY)return {ok:false,reason:'payroll-limit'};
    }
    return {ok:true,weeklyPayroll:total,players:contracts.length};
  }
  static calculateMatchdayRevenue({attendance,averageTicketPrice}) {
    if(!Number.isSafeInteger(attendance)||attendance<0||attendance>1_000_000 ||
       !Number.isSafeInteger(averageTicketPrice)||averageTicketPrice<0||averageTicketPrice>MAX_MONEY)
      return {ok:false,reason:'invalid-matchday-input'};
    const revenue=attendance*averageTicketPrice;
    if(!Number.isSafeInteger(revenue)||revenue>MAX_MONEY)return {ok:false,reason:'revenue-limit'};
    return {ok:true,revenue};
  }
  static assessWeeklyBudget({balance,weeklyPayroll,weeklyMaintenance,weeklySponsorIncome=0,otherWeeklyIncome=0}) {
    const values=[balance,weeklyPayroll,weeklyMaintenance,weeklySponsorIncome,otherWeeklyIncome];
    if(values.some(x=>money(x)===null))return {ok:false,reason:'invalid-budget-input'};
    const weeklyIncome=weeklySponsorIncome+otherWeeklyIncome;
    const weeklyExpenses=weeklyPayroll+weeklyMaintenance;
    if(!Number.isSafeInteger(weeklyIncome)||!Number.isSafeInteger(weeklyExpenses))return {ok:false,reason:'budget-overflow'};
    const net=weeklyIncome-weeklyExpenses;
    return {ok:true,balance,weeklyIncome,weeklyExpenses,weeklyNet:net,runwayWeeks:weeklyExpenses>weeklyIncome&&weeklyExpenses>0?Math.floor(balance/(weeklyExpenses-weeklyIncome)):null,status:net>0?'surplus':net<0?'deficit':'balanced'};
  }
}
export const P27_FINANCE_CATEGORIES=Object.freeze([...categories]);
