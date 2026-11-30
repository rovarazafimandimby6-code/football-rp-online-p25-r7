import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSystemWeeklyWage, createSystemPlayerContract, setSystemPlayerContractTerm as createContractTerm, evaluateSystemContractRenewal } from '../src/p27-player-contracts.js';
import { ClubManager } from '../src/club-manager.js';
import { auditP27World } from '../server/world-integrity-audit.js';

test('P27 contrats joueurs : barème salarial déterministe et progressif par division',()=>{
  assert.equal(calculateSystemWeeklyWage({division:'D1',rating:75}),1200);
  assert.equal(calculateSystemWeeklyWage({division:'D2',rating:68}),800);
  assert.ok(calculateSystemWeeklyWage({division:'D1',rating:85})>calculateSystemWeeklyWage({division:'D1',rating:65}));
  assert.ok(calculateSystemWeeklyWage({division:'D1',rating:75})>calculateSystemWeeklyWage({division:'D5',rating:49}));
  assert.equal(calculateSystemWeeklyWage({division:'D6',rating:50}),null);
});
test('P27 contrats joueurs : contrat système stable, rattaché au club et au joueur',()=>{
  const input={clubId:'club-a',playerId:'player-a',division:'D3',rating:62};
  const contract=createSystemPlayerContract(input);
  assert.deepEqual(contract,createSystemPlayerContract(input));
  assert.equal(contract.clubId,'club-a');
  assert.equal(contract.playerId,'player-a');
  assert.equal(contract.status,'active');
  assert.equal(contract.salary,contract.weeklyWage);
});

test('P27 joueurs libres : réinscrit un joueur IA archivé avec un nouveau contrat au club recruteur',()=>{
 const manager=new ClubManager();
 const source=manager.getClub('antananarivo-fc');
 const target=manager.getClub('toamasina-united');
 const player=source.roster[0];
 assert.equal(manager.removePlayer(source.id,player.id),true);
 assert.equal(manager.removePlayer(target.id,target.roster[0].id),true);
 const now=Date.UTC(2027,0,15);
 const signed=manager.signFreeAgent(target.id,player.id,{now});
 assert.equal(signed.ok,true);
 assert.equal(signed.previousClubId,source.id);
 const recruited=manager.getClub(target.id).roster.find(item=>item.id===player.id);
 assert.equal(recruited.contract.status,'active');
 assert.equal(recruited.contract.clubId,target.id);
 assert.equal(recruited.contract.playerId,player.id);
 assert.equal(recruited.contract.previousClubId,source.id);
 assert.equal(recruited.contract.signedAt,new Date(now).toISOString());
 assert.equal(manager.signFreeAgent(target.id,player.id,{now}).reason,'player-already-registered');
});

test('P27 joueurs libres : refuse les identifiants inconnus et les carrières humaines',()=>{
 const manager=new ClubManager();
 const source=manager.getClub('antananarivo-fc');
 const target=manager.getClub('toamasina-united');
 assert.equal(manager.signFreeAgent(target.id,'missing-player').reason,'free-agent-not-found');
 const human={id:'human-free-agent',name:'Human Free',playerType:'human',rating:60,role:'MID'};
 assert.equal(manager.removePlayer(source.id,source.roster[0].id),true);
 assert.equal(manager.addPlayer(source.id,human).ok,true);
 assert.equal(manager.removePlayer(source.id,human.id),true);
 assert.equal(manager.signFreeAgent(target.id,human.id).reason,'human-career-managed');
});

test('P27 contrats IA : mémorise un refus sportif, libère le joueur à échéance et recrute un remplaçant',()=>{
 const values=new Map();
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 const key='p27-ai-renewal-decline';
 const manager=new ClubManager(undefined,storage,key);
 const club=manager.getClub('antananarivo-fc');
 const original=club.roster[0];
 const declined=manager.updatePlayer(club.id,{...original,age:35,rating:Math.max(1,club.rating-20),loyalty:{clubLoyalty:10,transferWillingness:90,departurePolicy:'ambitious'}});
 assert.equal(declined.ok,true);
 const signedAt=Date.UTC(2027,0,1);
 assert.equal(manager.setSystemPlayerContractTerm(club.id,original.id,{signedAt,durationWeeks:4}).ok,true);
 const decision=manager.processSystemContractRenewals({now:signedAt+1,weeklyWageBudgets:{[club.id]:1000000}});
 assert.ok(decision.declined.some(item=>item.playerId===original.id&&item.reason==='sporting-policy-declined'));
 const restored=new ClubManager(undefined,storage,key);
 const persisted=restored.getClub(club.id).roster.find(item=>item.id===original.id);
 assert.equal(persisted.contract.renewalDecision,'declined');
 assert.equal(persisted.contract.renewalDeclineReason,'sporting-policy-declined');
 const expired=restored.expireSystemPlayerContracts({now:signedAt+28*24*60*60*1000});
 assert.ok(expired.expired.some(item=>item.playerId===original.id));
 assert.equal(restored.getClub(club.id).releasedPlayers.at(-1).reason,'contract-not-renewed');
 const recruited=restored.replenishSystemRosterVacancies({clubIds:[club.id],now:signedAt+28*24*60*60*1000});
 assert.equal(recruited.recruited.length,1);
 assert.equal(restored.getClub(club.id).roster.length,12);
});

test('P27 contrats IA : recrutement d’un joueur libre persiste après redémarrage et reste intègre',()=>{
 const values=new Map();
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 const key='p27-free-agent-restart-audit';
 const manager=new ClubManager(undefined,storage,key);
 const source=manager.getClub('antananarivo-fc');
 const target=manager.getClub('toamasina-united');
 const player=source.roster.find(item=>item.playerType==='system');
 const targetPlayer=target.roster.find(item=>item.playerType==='system');
 assert.ok(player&&targetPlayer);
 assert.equal(manager.removePlayer(source.id,player.id),true);
 assert.equal(manager.removePlayer(target.id,targetPlayer.id),true);
 const now=Date.UTC(2027,5,1);
 const signed=manager.signFreeAgent(target.id,player.id,{now});
 assert.equal(signed.ok,true);
 const restored=new ClubManager(undefined,storage,key);
 const current=restored.getClub(target.id).roster.find(item=>item.id===player.id);
 assert.equal(current.contract.status,'active');
 assert.equal(current.contract.clubId,target.id);
 assert.equal(current.contract.playerId,player.id);
 assert.equal(current.contract.previousClubId,source.id);
 const audit=auditP27World({clubs:restored.listClubs(),expectedClubCount:0});
 assert.equal(audit.errors.length,0,JSON.stringify(audit.errors));
 assert.equal(audit.warnings.some(item=>item.code==='FREE_AGENT_ARCHIVE_DUPLICATE_SNAPSHOTS'),false);
});


test('P27 contrats : conserve l’historique complet des renouvellements après transfert de club',()=>{
 const manager=new ClubManager();
 const source=manager.getClub('antananarivo-fc');
 const target=manager.getClub('toamasina-united');
 const player=source.roster.find(item=>item.playerType==='system');
 assert.ok(player);
 const signedAt=Date.UTC(2090,0,1);
 assert.equal(manager.setSystemPlayerContractTerm(source.id,player.id,{signedAt,durationWeeks:8}).ok,true);
 const renewedAt=signedAt+7*7*86400000;
 const renewed=manager.renewSystemPlayerContract(source.id,player.id,{now:renewedAt,durationWeeks:26,weeklyWage:777});
 assert.equal(renewed.ok,true);
 assert.equal(manager.removePlayer(target.id,target.roster[0].id),true);
 const moved=manager.transferPlayer(source.id,target.id,player.id);
 assert.equal(moved.ok,true);
 const transferred=manager.getClub(target.id).roster.find(item=>item.id===player.id);
 assert.equal(transferred.contract.clubId,target.id);
 assert.equal(transferred.contract.renewalCount,1);
 assert.deepEqual(transferred.contract.termHistory,renewed.contract.termHistory);
 assert.equal(transferred.contract.expiresAt,renewed.contract.expiresAt);
 assert.equal(transferred.contract.renewedAt,renewed.contract.renewedAt);
 const audit=auditP27World({clubs:manager.listClubs(),expectedClubCount:0});
 assert.equal(audit.errors.length,0,JSON.stringify(audit.errors));
});


test('P27 transfert système : conserve les dates de paie et le motif d’archive après redémarrage',()=>{
 const values=new Map();
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 const key='p27-transfer-tenure-restart';
 const manager=new ClubManager(undefined,storage,key);
 const source=manager.clubs.get('antananarivo-fc'),target=manager.clubs.get('toamasina-united');
 const player=source.roster.find(item=>item.playerType==='system');
 assert.ok(player);
 assert.equal(manager.removePlayer(target.id,target.roster[0].id),true);
 const transferredAt=Date.UTC(2028,3,12,9);
 assert.equal(manager.transferPlayer(source.id,target.id,player.id,{now:transferredAt}).ok,true);
 const restored=new ClubManager(undefined,storage,key);
 const moved=restored.getClub(target.id).roster.find(item=>item.id===player.id);
 const archived=restored.getClub(source.id).releasedPlayers.find(item=>item.player.id===player.id);
 assert.equal(moved.contract.clubJoinedAt,new Date(transferredAt).toISOString());
 assert.equal(moved.contract.transferredAt,new Date(transferredAt).toISOString());
 assert.equal(archived.reason,'transferred');
 assert.equal(archived.releasedAt,new Date(transferredAt).toISOString());
 assert.equal(auditP27World({clubs:restored.listClubs(),expectedClubCount:0}).errors.length,0);
});

test('P27 transfert système : restaure l’effectif et retire l’archive si la sauvegarde échoue',()=>{
 const storage={getItem:()=>null,setItem:()=>{throw new Error('storage unavailable');}};
 const manager=new ClubManager(undefined,storage,'p27-transfer-rollback');
 const source=manager.clubs.get('antananarivo-fc'),target=manager.clubs.get('toamasina-united');
 const player=source.roster.find(item=>item.playerType==='system');
 assert.ok(player);
 target.roster.pop();
 const before=source.roster.length;
 const result=manager.transferPlayer(source.id,target.id,player.id,{now:Date.UTC(2028,0,1)});
 assert.equal(result.ok,false);
 assert.equal(result.reason,'roster-persistence-failed');
 assert.equal(source.roster.length,before);
 assert.equal(source.roster.some(item=>item.id===player.id),true);
 assert.equal(target.roster.some(item=>item.id===player.id),false);
 assert.equal(source.releasedPlayers.some(item=>item.reason==='transferred'&&item.player.id===player.id),false);
});


test('P27 audit transferts : vérifie la chaîne d’archives après deux transferts successifs',()=>{
 const manager=new ClubManager();
 const source=manager.clubs.get('antananarivo-fc');
 const middle=manager.clubs.get('toamasina-united');
 const destination=manager.clubs.get('dakar-milan-union');
 const player=source.roster.find(item=>item.playerType==='system');
 assert.ok(player);
 for (const club of [middle,destination]) assert.equal(manager.removePlayer(club.id,club.roster[0].id),true);
 const firstAt=Date.UTC(2029,0,10,12);
 const secondAt=firstAt+86400000;
 assert.equal(manager.transferPlayer(source.id,middle.id,player.id,{now:firstAt}).ok,true);
 assert.equal(manager.transferPlayer(middle.id,destination.id,player.id,{now:secondAt}).ok,true);
 const audit=auditP27World({clubs:manager.listClubs(),expectedClubCount:0});
 assert.equal(audit.errors.length,0,JSON.stringify(audit.errors));
});

test('P27 audit transferts : détecte une archive dont le contrat ne correspond pas au club vendeur',()=>{
 const manager=new ClubManager();
 const source=manager.clubs.get('antananarivo-fc');
 const target=manager.clubs.get('toamasina-united');
 const player=source.roster.find(item=>item.playerType==='system');
 assert.ok(player);
 assert.equal(manager.removePlayer(target.id,target.roster[0].id),true);
 assert.equal(manager.transferPlayer(source.id,target.id,player.id,{now:Date.UTC(2029,0,10)}).ok,true);
 source.releasedPlayers.find(item=>item.reason==='transferred'&&item.player.id===player.id).player.contract.clubId='wrong-club';
 const audit=auditP27World({clubs:manager.listClubs(),expectedClubCount:0});
 assert.ok(audit.errors.some(item=>item.code==='TRANSFER_ARCHIVE_SNAPSHOT_INVALID'&&item.playerId===player.id));
});


test('P27 audit contrats : signale un contrat système actif sans identifiant',()=>{
 const manager=new ClubManager();
 const club=manager.clubs.get('antananarivo-fc');
 const player=club.roster.find(item=>item.playerType==='system'&&item.contract?.status==='active');
 assert.ok(player);
 player.contract.type='system-roster';
 delete player.contract.id;
 const audit=auditP27World({clubs:manager.clubs,expectedClubCount:0});
 assert.ok(audit.errors.some(item=>item.code==='SYSTEM_CONTRACT_ID_MISSING'&&item.playerId===player.id));
});

test('P27 audit contrats : détecte un identifiant de contrat actif partagé entre joueurs',()=>{
 const manager=new ClubManager();
 const club=manager.clubs.get('antananarivo-fc');
 const players=club.roster.filter(item=>item.playerType==='system'&&item.contract?.status==='active');
 assert.ok(players.length>1);
 players.forEach(item=>item.contract.type='system-roster');
 players[1].contract.id=players[0].contract.id;
 const audit=auditP27World({clubs:manager.clubs,expectedClubCount:0});
 assert.ok(audit.errors.some(item=>item.code==='SYSTEM_CONTRACT_ID_DUPLICATE'&&item.contractId===players[0].contract.id));
});


test('P27 contrats : annule la modification du terme et le renouvellement si la sauvegarde échoue',()=>{
 const storage={getItem:()=>null,setItem:()=>{throw new Error('storage unavailable');}};
 const manager=new ClubManager(undefined,storage,'p27-contract-persistence-rollback');
 const club=manager.clubs.get('antananarivo-fc');
 const player=club.roster.find(item=>item.playerType==='system');
 assert.ok(player);
 const original={...player.contract};
 const signedAt=Date.UTC(2030,0,1);
 const term=manager.setSystemPlayerContractTerm(club.id,player.id,{signedAt,durationWeeks:8});
 assert.equal(term.ok,false);
 assert.equal(term.reason,'contract-persistence-failed');
 assert.deepEqual(player.contract,original);
 player.contract=createContractTerm(original,{signedAt,durationWeeks:8}).contract;
 const beforeRenewal={...player.contract};
 const renewed=manager.renewSystemPlayerContract(club.id,player.id,{
  now:signedAt+4*7*86400000,durationWeeks:26,weeklyWage:900
 });
 assert.equal(renewed.ok,false);
 assert.equal(renewed.reason,'contract-persistence-failed');
 assert.deepEqual(player.contract,beforeRenewal);
});


test('P27 contrats : restaure une décision de non-renouvellement si sa sauvegarde échoue',()=>{
 const storage={getItem:()=>null,setItem:()=>{throw new Error('storage unavailable');}};
 const manager=new ClubManager(undefined,storage,'p27-renewal-decision-rollback');
 const club=manager.clubs.get('antananarivo-fc');
 const player=club.roster.find(item=>item.playerType==='system');
 assert.ok(player);
 player.age=36;
 player.rating=Math.max(1,club.rating-20);
 player.loyalty={clubLoyalty:10,transferWillingness:90,departurePolicy:'ambitious'};
 const signedAt=Date.UTC(2031,0,1);
 player.contract=createContractTerm(player.contract,{signedAt,durationWeeks:4}).contract;
 const original={...player.contract};
 const result=manager.processSystemContractRenewals({
  now:signedAt+1,weeklyWageBudgets:{[club.id]:1000000}
 });
 assert.equal(result.ok,false);
 assert.equal(result.reason,'contract-persistence-failed');
 assert.deepEqual(player.contract,original);
});


test('P27 contrats : refuse le renouvellement si le contrat ne correspond pas au joueur ou au club',()=>{
 const player={id:'player-a',playerType:'system',rating:70,age:25,loyalty:{clubLoyalty:90},contract:{...createSystemPlayerContract({clubId:'club-a',playerId:'player-a',division:'D2',rating:70}),expiresAt:new Date(Date.UTC(2030,0,15)).toISOString()}};
 const club={id:'club-a',rating:65};
 const context={player,club,now:Date.UTC(2030,0,1),availableWeeklyWageBudget:100000};
 assert.equal(evaluateSystemContractRenewal(context).renew,true);
 assert.equal(evaluateSystemContractRenewal({...context,club:{...club,id:'club-b'}}).reason,'contract-ownership-mismatch');
 assert.equal(evaluateSystemContractRenewal({...context,player:{...player,id:'player-b'}}).reason,'contract-ownership-mismatch');
});


test('P27 contrats : restaure les joueurs et archives si la sauvegarde des fins de contrat échoue',()=>{
 const storage={getItem:()=>null,setItem:()=>{throw new Error('storage unavailable');}};
 const manager=new ClubManager(undefined,storage,'p27-expiration-persistence-rollback');
 const club=manager.clubs.get('antananarivo-fc');
 const player=club.roster.find(item=>item.playerType==='system');
 assert.ok(player);
 const signedAt=Date.UTC(2032,0,1);
 player.contract=createContractTerm(player.contract,{signedAt,durationWeeks:4}).contract;
 const originalRoster=club.roster;
 const originalReleased=club.releasedPlayers;
 const result=manager.expireSystemPlayerContracts({now:signedAt+28*86400000});
 assert.equal(result.ok,false);
 assert.equal(result.reason,'contract-persistence-failed');
 assert.deepEqual(result.expired,[]);
 assert.equal(club.roster,originalRoster);
 assert.equal(club.releasedPlayers,originalReleased);
 assert.equal(club.roster.some(item=>item.id===player.id),true);
 assert.equal(club.releasedPlayers.some(item=>item.player.id===player.id&&item.reason==='contract-expired'),false);
});


test('P27 contrats : signale un renouvellement partiel si une sauvegarde échoue au milieu du lot',()=>{
 const manager=new ClubManager();
 const club=manager.getClub('antananarivo-fc');
 const players=club.roster.filter(item=>item.playerType==='system').slice(0,2);
 assert.equal(players.length,2);
 const signedAt=Date.UTC(2033,0,1);
 for (const player of players) {
  player.age=25;
  player.rating=Math.max(1,club.rating);
  player.loyalty={clubLoyalty:90,transferWillingness:5,departurePolicy:'loyal'};
  const baseContract=createSystemPlayerContract({clubId:club.id,playerId:player.id,division:club.division,rating:player.rating});
  player.contract=createContractTerm(baseContract,{signedAt,durationWeeks:4}).contract;
 }
 let writes=0;
 manager.saveSeason=()=>++writes===1;
 const result=manager.processSystemContractRenewals({
  now:signedAt+1,weeklyWageBudgets:{[club.id]:1_000_000_000}
 });
 assert.equal(result.ok,false,JSON.stringify({result,writes,contracts:players.map(player=>player.contract)}));
 assert.equal(result.reason,'contract-persistence-failed');
 assert.equal(result.renewed.length,1);
 assert.ok(result.declined.some(item=>item.reason==='contract-persistence-failed'));
 assert.ok(Date.parse(players[0].contract.expiresAt)>signedAt+28*86400000);
 assert.equal(players[1].contract.expiresAt,new Date(signedAt+28*86400000).toISOString());
});
