import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JsonCareerStore } from '../server/career-store.js';
import { JsonTransferStore } from '../server/transfer-store.js';
import assert from 'node:assert/strict';
import { auditP27World } from '../server/world-integrity-audit.js';
import { DEFAULT_CLUBS } from '../src/club-manager.js';
import { syncClubAssignments } from '../server/club-assignment-sync.js';

const cleanWorld=()=>({
  clubs:[{id:'club-a',division:'D1',conference:null,capacity:2,roster:[
    {id:'player-a',number:1,playerType:'system',contract:{status:'active',clubId:'club-a',playerId:'player-a'}}
  ]},{id:'club-b',division:'D1',conference:null,capacity:2,roster:[]}],
  transferState:{careers:[{accountId:'account-a',clubId:'club-a',contract:{status:'active',clubId:'club-a',salary:100,signedAt:'2026-01-01T00:00:00.000Z',expiresAt:'2027-01-01T00:00:00.000Z'}}]},
  financeAccounts:[{clubId:'club-a',openingBalance:100,balance:90,entries:[
    {id:'wage-1',category:'wages',amount:10,direction:'expense',createdAt:1000}
  ]}],
  competitionState:{seasons:[{id:'season-a',status:'active',competitions:[{
    id:'league-a',members:[{id:'club-a'},{id:'club-b'}],fixtures:[{
      id:'fixture-a',status:'completed',homeClubId:'club-a',awayClubId:'club-b',result:{home:1,away:0}
    }]
  }]}]},
  expectedClubCount:2
});

test('P27 intégrité monde : accepte un ensemble cohérent de clubs, contrats, finances et compétitions',()=>{
 const result=auditP27World(cleanWorld());
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.equal(result.counts.clubs,2);
 assert.equal(result.counts.financeEntries,1);
 assert.equal(result.counts.completedFixtures,1);
});

test('P27 intégrité contrats IA : détecte un contrat actif expiré encore inscrit',()=>{
 const input=cleanWorld();
 input.clubs[0].roster[0].contract.expiresAt='2020-01-01T00:00:00.000Z';
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_CONTRACT_EXPIRED_STILL_REGISTERED'&&item.playerId==='player-a'));
});

test('P27 intégrité contrats IA : refuse une archive de fin de contrat qui conserve un contrat actif',()=>{
 const input=cleanWorld();
 input.clubs[0].releasedPlayers=[{
  player:{id:'expired-archive-player',playerType:'system',contract:{status:'active',clubId:'club-a',playerId:'expired-archive-player'}},
  releasedAt:'2026-01-01T00:00:00.000Z',reason:'contract-not-renewed'
 }];
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='EXPIRED_SYSTEM_PLAYER_ARCHIVE_HAS_ACTIVE_CONTRACT'));
});

test('P27 intégrité monde : détecte les doublons d’effectif et les écarts de grand livre',()=>{
 const input=cleanWorld();
 input.clubs[0].roster.push({id:'player-a',number:1,playerType:'human'});
 input.financeAccounts[0].balance=999;
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.equal(result.ok,false);
 assert.ok(codes.includes('PLAYER_REGISTERED_MULTIPLE_TIMES'));
 assert.ok(codes.includes('SHIRT_NUMBER_DUPLICATE'));
 assert.ok(codes.includes('FINANCE_BALANCE_MISMATCH'));
});

test('P27 intégrité monde : détecte les contrats liés au mauvais club et les matchs invalides',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].contract.clubId='unknown-club';
 input.competitionState.seasons[0].competitions[0].fixtures[0].result.home=120;
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('CAREER_CONTRACT_LINK_MISMATCH'));
 assert.ok(codes.includes('COMPLETED_FIXTURE_INVALID'));
});

test('P27 intégrité mercato IA : accepte un transfert en attente encore localisé au club vendeur',()=>{
 const input=cleanWorld();
 input.systemTransferState={version:1,transfers:[{
  id:'ai-transfer-audit-1',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',
  fee:500,createdAt:1000,status:'pending'
 }]};
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.equal(result.counts.pendingSystemTransfers,1);
});

test('P27 intégrité mercato IA : refuse un transfert déclaré terminé sans déplacement et règlement',()=>{
 const input=cleanWorld();
 input.systemTransferState={version:1,transfers:[{
  id:'ai-transfer-audit-2',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',
  fee:500,createdAt:1000,status:'completed'
 }]};
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('SYSTEM_TRANSFER_COMPLETED_ROSTER_MISMATCH'));
 assert.ok(codes.includes('SYSTEM_TRANSFER_FINANCE_NOT_SETTLED'));
});

test('P27 intégrité mercato IA : détecte les identifiants de transfert outbox dupliqués',()=>{
 const input=cleanWorld();
 const record={id:'ai-transfer-audit-3',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',
  fee:500,createdAt:1000,status:'pending'};
 input.systemTransferState={version:1,transfers:[record,{...record}]};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_TRANSFER_OUTBOX_ID_INVALID_OR_DUPLICATE'));
});

test('P27 intégrité mercato IA : détecte une écriture financière sans outbox de transfert correspondante',()=>{
 const input=cleanWorld();
 input.financeJournal={transfers:[{
  id:'orphan-ai-finance-transfer',fromClubId:'club-b',toClubId:'club-a',fee:500,
  status:'pending',debitPosted:false,creditPosted:false
 }]};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_TRANSFER_FINANCE_OUTBOX_MISSING'));
});

test('P27 intégrité financière : détecte une écriture débit/crédit présente avant son checkpoint outbox',()=>{
 const input=cleanWorld();
 input.clubs[1].roster.push({id:'player-b',number:2,playerType:'system',contract:{status:'active',clubId:'club-b',playerId:'player-b'}});
 input.financeAccounts=[
  {clubId:'club-a',openingBalance:100,balance:80,entries:[
   {id:'wage-1',category:'wages',amount:10,direction:'expense',createdAt:1000},
   {id:'transfer-fee-out-ai-ledger-ahead-debit',category:'transfer-expense',amount:10,direction:'expense',createdAt:1001}
  ]},
  {clubId:'club-b',openingBalance:100,balance:110,entries:[
   {id:'transfer-fee-in-ai-ledger-ahead-credit',category:'transfer-income',amount:10,direction:'income',createdAt:1001}
  ]}
 ];
 input.systemTransferState={version:1,transfers:[
  {id:'ai-ledger-ahead-debit',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',fee:10,createdAt:1001,status:'pending'},
  {id:'ai-ledger-ahead-credit',playerId:'player-b',fromClubId:'club-b',toClubId:'club-a',fee:10,createdAt:1001,status:'pending'}
 ]};
 input.financeJournal={transfers:[
  {id:'ai-ledger-ahead-debit',fromClubId:'club-b',toClubId:'club-a',fee:10,status:'pending',debitPosted:false,creditPosted:false},
  {id:'ai-ledger-ahead-credit',fromClubId:'club-a',toClubId:'club-b',fee:10,status:'pending',debitPosted:false,creditPosted:false}
 ]};
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('TRANSFER_FINANCE_DEBIT_UNEXPECTED_ENTRY'));
 assert.ok(codes.includes('TRANSFER_FINANCE_CREDIT_UNEXPECTED_ENTRY'));
});

test('P27 intégrité mercato IA : contrôle la provenance du contrat après déplacement du roster',()=>{
 const input=cleanWorld();
 const player=input.clubs[0].roster.pop();
 player.contract={status:'active',clubId:'club-b',playerId:'player-a'};
 input.clubs[1].roster.push(player);
 input.systemTransferState={version:1,transfers:[{
  id:'ai-transfer-contract-link',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',
  fee:500,createdAt:1000,status:'pending'
 }]};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_TRANSFER_CONTRACT_LINK_MISMATCH'));
});

test('P27 lot 99 : accepte la chaîne de deux transferts IA et vérifie uniquement la destination courante',()=>{
 const input=cleanWorld();
 const player=input.clubs[0].roster.pop();
 player.contract={status:'active',clubId:'club-b',playerId:'player-a',previousClubId:'club-a',transferredAt:'2028-01-02T00:00:00.000Z'};
 input.clubs[1].roster.push(player);
 input.systemTransferState={version:1,transfers:[
  {id:'ai-chain-first',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',fee:500,createdAt:1000,status:'completed',attempts:0,lastError:null,completedAt:1500},
  {id:'ai-chain-second',playerId:'player-a',fromClubId:'club-b',toClubId:'club-a',fee:600,createdAt:2000,status:'pending'}
 ]};
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.equal(codes.includes('SYSTEM_TRANSFER_CHAIN_INVALID'),false);
 assert.equal(codes.includes('SYSTEM_TRANSFER_COMPLETED_ROSTER_MISMATCH'),false);
 assert.equal(codes.includes('SYSTEM_TRANSFER_CONTRACT_LINK_MISMATCH'),false);
});

test('P27 lot 99 : refuse deux transferts IA simultanément en attente pour le même joueur',()=>{
 const input=cleanWorld();
 input.systemTransferState={version:1,transfers:[
  {id:'ai-chain-pending-a',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',fee:500,createdAt:1000,status:'pending'},
  {id:'ai-chain-pending-b',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',fee:600,createdAt:2000,status:'pending'}
 ]};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_TRANSFER_PLAYER_MULTIPLE_PENDING'));
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_TRANSFER_CHAIN_INVALID'));
});

test('P27 lot 102 : valide les métadonnées de reprise et de clôture de l’outbox IA',()=>{
 const input=cleanWorld();
 input.systemTransferState={version:1,transfers:[
  {id:'ai-retry-invalid',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',fee:500,
   createdAt:1000,status:'pending',attempts:-1,lastError:{unexpected:true}},
  {id:'ai-completion-date-invalid',playerId:'player-a',fromClubId:'club-a',toClubId:'club-b',fee:500,
   createdAt:2000,status:'completed',attempts:0,lastError:null}
 ]};
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('SYSTEM_TRANSFER_OUTBOX_RETRY_METADATA_INVALID'));
 assert.ok(codes.includes('SYSTEM_TRANSFER_OUTBOX_COMPLETION_DATE_INVALID'));
});

test('P27 clubs : synchronise les divisions et conférences officielles après transition',()=>{
 const club={id:'club-a',division:'D2',conference:null};
 const manager={clubs:new Map([['club-a',club]]),saveSeason:()=>true};
 const competition={clubs:new Map([['club-a',{id:'club-a',division:'D1',conference:null}]])};
 const result=syncClubAssignments({clubManager:manager,competitionStore:competition});
 assert.deepEqual(result,{ok:true,updated:1});
 assert.equal(club.division,'D1');
});

test('P27 clubs : signale une persistance en attente sans désaligner le monde en mémoire',()=>{
 const club={id:'club-a',division:'D2',conference:null};
 const manager={clubs:new Map([['club-a',club]]),saveSeason:()=>false};
 const competition={clubs:new Map([['club-a',{id:'club-a',division:'D1',conference:null}]])};
 const result=syncClubAssignments({clubManager:manager,competitionStore:competition});
 assert.equal(result.ok,false);
 assert.equal(result.reason,'club-assignment-persistence-pending');
 assert.equal(club.division,'D1');
});


test('P27 intégrité monde : détecte les doublons de carrière et les événements de transfert incohérents',()=>{
 const input=cleanWorld();
 input.transferState.careers.push({accountId:'account-b',playerId:'human-player-1',clubId:'club-a',contract:{status:'active',clubId:'club-a',playerId:'human-player-2'}});
 input.transferState.events=[
  {id:'transfer-x',type:'transfer',fromClubId:'club-a',toClubId:'unknown-club',fee:-10},
  {id:'transfer-x',type:'transfer',fromClubId:'club-a',toClubId:'club-b',fee:100}
 ];
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('CAREER_CONTRACT_PLAYER_MISMATCH'));
 assert.ok(codes.includes('TRANSFER_EVENT_ID_INVALID_OR_DUPLICATE'));
 assert.ok(codes.includes('TRANSFER_EVENT_CLUB_LINK_INVALID'));
 assert.ok(codes.includes('TRANSFER_EVENT_FEE_INVALID'));
});

test('P27 intégrité monde : détecte les fixtures rattachées à la mauvaise compétition et les auto-rencontres',()=>{
 const input=cleanWorld();
 const fixture=input.competitionState.seasons[0].competitions[0].fixtures[0];
 fixture.competitionId='other-competition';
 fixture.awayClubId='club-a';
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('FIXTURE_COMPETITION_LINK_MISMATCH'));
 assert.ok(codes.includes('FIXTURE_SELF_PLAY_INVALID'));
});


test('P27 clubs : refuse une synchronisation si le catalogue officiel est incomplet',()=>{
 const club={id:'club-a',division:'D2',conference:null};
 const manager={clubs:new Map([['club-a',club],['club-b',{id:'club-b',division:'D2',conference:null}]]),saveSeason:()=>true};
 const competition={clubs:new Map([['club-a',{id:'club-a',division:'D1',conference:null}]])};
 const result=syncClubAssignments({clubManager:manager,competitionStore:competition});
 assert.equal(result.ok,false);
 assert.equal(result.reason,'assignment-catalogue-mismatch');
 assert.equal(club.division,'D2');
});

test('P27 clubs : refuse les identifiants dupliqués dans les affectations officielles',()=>{
 const club={id:'club-a',division:'D2',conference:null};
 const manager={clubs:new Map([['club-a',club]]),saveSeason:()=>true};
 const competition={clubs:new Map([['club-a',{id:'club-a',division:'D1',conference:null}],['duplicate',{id:'club-a',division:'D1',conference:null}]])};
 const result=syncClubAssignments({clubManager:manager,competitionStore:competition});
 assert.equal(result.ok,false);
 assert.equal(result.reason,'assignment-catalogue-mismatch');
 assert.equal(club.division,'D2');
});


test('P27 intégrité monde : contrôle les budgets et identités du catalogue mercato',()=>{
 const input=cleanWorld();
 input.transferState.clubs=[
  {id:'club-a',budget:100000},
  {id:'club-a',budget:100000},
  {id:'unknown-club',budget:-1}
 ];
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('TRANSFER_CLUB_ID_INVALID_OR_DUPLICATE'));
 assert.ok(codes.includes('TRANSFER_CLUB_UNKNOWN'));
 assert.ok(codes.includes('TRANSFER_CLUB_BUDGET_INVALID'));
 assert.ok(codes.includes('TRANSFER_CLUB_CATALOGUE_SIZE_MISMATCH'));
});

test('P27 intégrité monde : détecte contrats actifs invalides et comptes financiers dupliqués',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].contract.salary=-1;
 input.transferState.careers[0].contract.expiresAt='2025-01-01T00:00:00.000Z';
 input.financeAccounts.push({...input.financeAccounts[0]});
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('CAREER_CONTRACT_SALARY_INVALID'));
 assert.ok(codes.includes('CAREER_CONTRACT_DATES_INVALID'));
 assert.ok(codes.includes('FINANCE_ACCOUNT_DUPLICATE'));
});

test('P27 intégrité monde : refuse les identifiants de saison et de compétition dupliqués',()=>{
 const input=cleanWorld();
 const season=input.competitionState.seasons[0];
 season.competitions.push(structuredClone(season.competitions[0]));
 input.competitionState.seasons.push(structuredClone(season));
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('SEASON_ID_INVALID_OR_DUPLICATE'));
 assert.ok(codes.includes('COMPETITION_ID_INVALID_OR_DUPLICATE'));
});


test('P27 clubs : reprend automatiquement une affectation après échec temporaire de sauvegarde',()=>{
 const club={id:'club-a',division:'D2',conference:null};
 let attempts=0;
 const manager={clubs:new Map([['club-a',club]]),saveSeason:()=>++attempts>1};
 const competition={clubs:new Map([['club-a',{id:'club-a',division:'D1',conference:null}]])};
 const first=syncClubAssignments({clubManager:manager,competitionStore:competition});
 assert.equal(first.ok,false);
 assert.equal(first.reason,'club-assignment-persistence-pending');
 const retry=syncClubAssignments({clubManager:manager,competitionStore:competition});
 assert.equal(retry.ok,true);
 assert.equal(retry.updated,0);
 assert.equal(attempts,2);
});


test('P27 intégrité résultats : rapproche les archives officielles avec les fixtures terminées',()=>{
 const input=cleanWorld();
 const fixture=input.competitionState.seasons[0].competitions[0].fixtures[0];
 fixture.roomId='room-official-1';
 input.resultArchive=[{roomId:'room-official-1',phase:'fulltime',score:{blue:1,red:0},finalizedAt:1000,
  competition:{fixtureId:fixture.id,result:{home:1,away:0}}}];
 assert.equal(auditP27World(input).ok,true);
 input.resultArchive[0].score.blue=2;
 const mismatch=auditP27World(input);
 assert.ok(mismatch.errors.some(item=>item.code==='RESULT_ARCHIVE_FIXTURE_MISMATCH'));
});

test('P27 intégrité résultats : détecte les archives dupliquées et les fixtures inconnues',()=>{
 const input=cleanWorld();
 input.resultArchive=[
  {roomId:'duplicate-room',phase:'fulltime',score:{blue:1,red:0},finalizedAt:1000,competition:{fixtureId:'missing-fixture'}},
  {roomId:'duplicate-room',phase:'fulltime',score:{blue:1,red:0},finalizedAt:1001,competition:{fixtureId:'missing-fixture'}}
 ];
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('RESULT_ROOM_ID_INVALID_OR_DUPLICATE'));
 assert.ok(codes.includes('RESULT_FIXTURE_ARCHIVE_DUPLICATE'));
 assert.ok(codes.includes('RESULT_ARCHIVE_UNKNOWN_FIXTURE'));
});


test('P27 intégrité monde : compare les affectations officielles et le catalogue des effectifs',()=>{
 const input=cleanWorld();
 input.competitionClubs=[
  {id:'club-a',division:'D2',conference:null},
  {id:'club-b',division:'D1',conference:null}
 ];
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='CLUB_ASSIGNMENT_CATALOGUE_MISMATCH'&&item.clubId==='club-a'));
});

test('P27 intégrité monde : détecte un club absent du catalogue persistant du mercato',()=>{
 const input=cleanWorld();
 input.transferState.clubs=[{id:'club-a',budget:1000}];
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='TRANSFER_CLUB_MISSING'&&item.clubId==='club-b'));
 assert.ok(result.errors.some(item=>item.code==='TRANSFER_CLUB_CATALOGUE_SIZE_MISMATCH'));
});


test('P27 intégrité finances : détecte les écritures mal catégorisées et les comptes manquants',()=>{
 const input=cleanWorld();
 input.financeAccounts[0].entries[0].category='unknown';
 input.financeAccounts[0].entries[0].createdAt=-1;
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('FINANCE_ENTRY_INVALID'));
 assert.ok(result.warnings.some(item=>item.code==='FINANCE_ACCOUNT_CATALOGUE_SIZE_MISMATCH'));
});

test('P27 intégrité saisons : détecte les identifiants de fixture dupliqués entre saisons',()=>{
 const input=cleanWorld();
 const season=structuredClone(input.competitionState.seasons[0]);
 season.id='season-b';
 season.competitions[0].id='league-b';
 season.competitions[0].fixtures[0].id='fixture-a';
 input.competitionState.seasons.push(season);
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='FIXTURE_ID_INVALID_OR_DUPLICATE'));
});


test('P27 intégrité financière : détecte un transfert accepté dont la réconciliation est absente ou incomplète',()=>{
 const input=cleanWorld();
 input.transferState.events=[{id:'transfer-event-1',type:'transfer',fromClubId:'club-a',toClubId:'club-b',fee:25,at:1000}];
 input.financeJournal={version:1,transfers:[{id:'transfer-event-1',fromClubId:'club-a',toClubId:'club-b',fee:25,createdAt:1000,debitPosted:true,creditPosted:false,status:'pending'}],playerWages:[]};
 input.financeAccounts=[
  {clubId:'club-a',openingBalance:100,balance:75,entries:[{id:'transfer-fee-out-transfer-event-1',category:'transfer-expense',amount:25,direction:'expense',createdAt:1000}]},
  {clubId:'club-b',openingBalance:100,balance:100,entries:[]}
 ];
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.equal(result.counts.pendingTransferSettlements,1);
 assert.ok(result.warnings.length===0);
});

test('P27 intégrité financière : détecte les checkpoints de transfert mensongers et les événements non journalisés',()=>{
 const input=cleanWorld();
 input.transferState.events=[{id:'transfer-event-2',type:'transfer',fromClubId:'club-a',toClubId:'club-b',fee:30,at:1000}];
 input.financeJournal={version:1,transfers:[{id:'transfer-event-2',fromClubId:'club-a',toClubId:'club-b',fee:30,createdAt:1000,debitPosted:true,creditPosted:true,status:'completed'}],playerWages:[]};
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('TRANSFER_FINANCE_DEBIT_CHECKPOINT_MISMATCH'));
 assert.ok(codes.includes('TRANSFER_FINANCE_CREDIT_CHECKPOINT_MISMATCH'));
 input.financeJournal.transfers=[];
 const missing=auditP27World(input);
 assert.ok(missing.warnings.some(item=>item.code==='TRANSFER_FINANCE_JOURNAL_MISSING'));
 assert.equal(missing.counts.pendingTransferSettlements,1);
});

test('P27 intégrité financière : vérifie les salaires humains et leurs checkpoints comptables',()=>{
 const input=cleanWorld();
 input.transferState.events=[{id:'salary-event-1',type:'salary-payment',clubId:'club-a',amount:10,at:1000}];
 input.financeJournal={version:1,transfers:[],playerWages:[{id:'salary-event-1',clubId:'club-a',amount:10,createdAt:1000,posted:true}]};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='PLAYER_WAGE_CHECKPOINT_MISMATCH'));
 assert.equal(result.counts.pendingPlayerWages,0);
});

test('P27 intégrité monde : relie une carrière humaine à son unique inscription au bon club',()=>{
 const input=cleanWorld();
 const career=input.transferState.careers[0];
 career.playerId='human-account-a';
 career.contract.playerId='human-account-a';
 input.clubs[0].roster.push({id:'human-account-a',number:2,playerType:'human',contract:{status:'active',clubId:'club-a'}});
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.equal(result.warnings.some(item=>item.code==='CAREER_PLAYER_NOT_IN_ROSTER'),false);
});

test('P27 intégrité monde : compare le salaire, le club, le joueur et l’échéance du contrat inscrit à la carrière',()=>{
 const input=cleanWorld();
 const career=input.transferState.careers[0];
 career.playerId='human-contract-a';
 career.contract.playerId='human-contract-a';
 input.clubs[0].roster.push({id:'human-contract-a',number:2,playerType:'human',contract:{
  status:'active',clubId:'club-a',playerId:'human-contract-a',salary:100,weeklyWage:100,
  signedAt:career.contract.signedAt,expiresAt:career.contract.expiresAt
 }});
 assert.equal(auditP27World(input).ok,true);
 input.clubs[0].roster[1].contract.salary=125;
 input.clubs[0].roster[1].contract.weeklyWage=125;
 input.clubs[0].roster[1].contract.expiresAt='2028-01-01T00:00:00.000Z';
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('CAREER_ROSTER_CONTRACT_SALARY_MISMATCH'));
 assert.ok(codes.includes('CAREER_ROSTER_CONTRACT_EXPIRY_MISMATCH'));
});

test('P27 intégrité monde : signale une carrière active absente de l’effectif sans bloquer les anciens mondes',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-account-missing';
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.ok(result.warnings.some(item=>item.code==='CAREER_PLAYER_NOT_IN_ROSTER'));
});

test('P27 intégrité monde : rejette une carrière inscrite dans le mauvais club ou comme joueur système',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-account-a';
 input.clubs[1].roster.push({id:'human-account-a',number:2,playerType:'system'});
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('CAREER_ROSTER_CLUB_MISMATCH'));
 assert.ok(codes.includes('CAREER_ROSTER_TYPE_MISMATCH'));
});

test('P27 intégrité monde : signale un joueur humain encore inscrit après expiration ou résiliation',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-account-a';
 input.transferState.careers[0].contract.status='terminated';
 input.transferState.careers[0].clubId=null;
 input.clubs[0].roster.push({id:'human-account-a',number:2,playerType:'human'});
 const result=auditP27World(input);
 assert.ok(result.warnings.some(item=>item.code==='INACTIVE_CAREER_PLAYER_STILL_REGISTERED'));
});

test('P27 intégrité monde : audite les commandes outbox d’effectif et compte les reprises en attente',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-account-a';
 input.transferState.rosterSync=[{
  id:'roster-command-a',playerId:'human-account-a',action:'upsert',clubId:'club-a',previousClubId:null,
  contract:{status:'active',playerId:'human-account-a',clubId:'club-a',salary:100},
  status:'pending',attempts:2,createdAt:'2027-01-01T00:00:00.000Z'
 }];
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.equal(result.counts.pendingRosterSync,1);
 assert.ok(result.warnings.some(item=>item.code==='ROSTER_SYNC_PENDING'));
});

test('P27 intégrité monde : rejette les commandes outbox dupliquées ou incohérentes',()=>{
 const input=cleanWorld();
 const entry={id:'roster-command-a',playerId:'human-account-a',action:'upsert',clubId:'club-a',
  contract:{status:'active',playerId:'human-account-a',clubId:'club-b',salary:100},status:'pending',attempts:0,createdAt:'2027-01-01T00:00:00.000Z'};
 input.transferState.careers[0].playerId='human-account-a';
 input.transferState.rosterSync=[entry,{...entry}];
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('ROSTER_SYNC_ID_INVALID_OR_DUPLICATE'));
 assert.ok(codes.includes('ROSTER_SYNC_UPSERT_LINK_INVALID'));
});

test('P27 intégrité monde : refuse une commande outbox sans carrière source',()=>{
 const input=cleanWorld();
 input.transferState.rosterSync=[{id:'roster-orphan',eventId:'event-orphan',playerId:'human-orphan',action:'release',clubId:null,status:'pending',attempts:0,createdAt:'2027-01-01T00:00:00.000Z'}];
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='ROSTER_SYNC_CAREER_LINK_MISSING'));
 assert.ok(result.errors.some(item=>item.code==='ROSTER_SYNC_EVENT_MISSING'));
});


test('P27 intégrité paie humaine : refuse les événements sans carrière, club ou montant cohérent',()=>{
 const input=cleanWorld();
 input.transferState.events=[
  {id:'salary-valid',type:'salary-payment',playerId:'human-unknown',clubId:'club-a',amount:100,periods:1,at:Date.UTC(2027,0,1)},
  {id:'salary-invalid-club',type:'salary-payment',playerId:'human-unknown',clubId:'unknown-club',amount:-1,periods:0,at:'invalid'}
 ];
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('SALARY_EVENT_CAREER_LINK_INVALID'));
 assert.ok(codes.includes('SALARY_EVENT_CLUB_LINK_INVALID'));
 assert.ok(codes.includes('SALARY_EVENT_AMOUNT_OR_DATE_INVALID'));
});

test('P27 intégrité paie humaine : refuse une écriture de journal sans événement métier source',()=>{
 const input=cleanWorld();
 input.financeJournal={version:1,transfers:[],playerWages:[
  {id:'orphan-salary-event',clubId:'club-a',amount:100,posted:false}
 ]};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='PLAYER_WAGE_JOURNAL_EVENT_MISSING'));
});


test('P27 intégrité carrière : signale un contrat actif sans effectif ni synchronisation en attente',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-orphan';
 input.transferState.careers[0].contract.playerId='human-orphan';
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='CAREER_ACTIVE_PLAYER_ORPHANED'&&item.playerId==='human-orphan'));
});

test('P27 intégrité carrière : tolère temporairement un effectif absent si la saga outbox est en attente',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-pending';
 input.transferState.careers[0].contract.playerId='human-pending';
 input.transferState.events=[{id:'event-pending',type:'signing',playerId:'human-pending'}];
 input.transferState.rosterSync=[{
  id:'roster-event-pending',eventId:'event-pending',playerId:'human-pending',action:'upsert',clubId:'club-a',
  contract:{status:'active',playerId:'human-pending',clubId:'club-a',salary:100},status:'pending',attempts:0,
  createdAt:'2027-01-01T00:00:00.000Z'
 }];
 const result=auditP27World(input);
 assert.ok(!result.errors.some(item=>item.code==='CAREER_ACTIVE_PLAYER_ORPHANED'));
 assert.ok(result.warnings.some(item=>item.code==='CAREER_PLAYER_ROSTER_SYNC_PENDING'));
});

test('P27 intégrité prêts : vérifie le lien du contrat parent et du joueur inscrit au club emprunteur',()=>{
 const input=cleanWorld();
 const playerId='human-loan-player';
 const parentContract={status:'active',clubId:'club-a',playerId,salary:100,signedAt:'2027-01-01T00:00:00.000Z',expiresAt:'2027-12-01T00:00:00.000Z'};
 const loan={status:'active',parentClubId:'club-a',parentContract,startedAt:'2027-01-15T00:00:00.000Z',expiresAt:'2027-02-15T00:00:00.000Z'};
 input.clubs[1].roster.push({id:playerId,playerType:'human',number:2,contract:{...parentContract,clubId:'club-b',loan}});
 input.transferState.careers=[{accountId:'loan-account',playerId,clubId:'club-b',contract:{...parentContract,clubId:'club-b',loan}}];
 const result=auditP27World(input);
 assert.ok(!result.errors.some(item=>item.code.startsWith('CAREER_LOAN_')));
 input.transferState.careers[0].contract.loan.parentClubId='missing-club';
 assert.ok(auditP27World(input).errors.some(item=>item.code==='CAREER_LOAN_TERMS_INVALID'));
});

test('P27 intégrité mercato : compte les joueurs libres uniques et signale les archives dupliquées',()=>{
 const input=cleanWorld();
 input.clubs[0].releasedPlayers=[
  {player:{id:'free-player',name:'Libre'},releasedAt:'2027-01-01T00:00:00.000Z',reason:'contract-expired'},
  {player:{id:'moved-player',name:'Transféré'},releasedAt:'2027-01-02T00:00:00.000Z',reason:'transferred'}
 ];
 input.clubs[1].releasedPlayers=[
  {player:{id:'free-player',name:'Libre'},releasedAt:'2027-01-03T00:00:00.000Z',reason:'released'}
 ];
 const result=auditP27World(input);
 assert.equal(result.counts.freeAgents,1);
 assert.equal(result.counts.duplicateFreeAgentSnapshots,1);
 assert.ok(result.warnings.some(item=>item.code==='FREE_AGENT_ARCHIVE_DUPLICATE_SNAPSHOTS'&&item.playerId==='free-player'));
});


test('P27 intégrité catalogue complet : vérifie les quotas de la source réelle des 156 clubs',()=>{
 const clubs=DEFAULT_CLUBS.map(club=>({
  id:club.id,division:club.division,conference:club.conference ?? null,capacity:club.capacity,roster:[]
 }));
 assert.equal(clubs.length,156);
 const result=auditP27World({clubs});
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 const invalid=clubs.map(club=>({...club}));
 invalid.find(club=>club.division==='D4'&&club.conference==='A').conference='C';
 const rejected=auditP27World({clubs:invalid});
 assert.ok(rejected.errors.some(item=>item.code==='CLUB_CONFERENCE_INVALID'));
 assert.ok(rejected.errors.some(item=>item.code==='DIVISION_CONFERENCE_CLUB_COUNT_INVALID'));
});


test('P27 intégrité monde : rapproche les carrières individuelles avec contrats et prêts',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-player-a';
 input.transferState.careers[0].contract.playerId='human-player-a';
 input.clubs[0].roster.push({id:'human-player-a',playerType:'human',number:10,contract:{
  status:'active',clubId:'club-a',playerId:'human-player-a',salary:100,
  signedAt:'2026-01-01T00:00:00.000Z',expiresAt:'2027-01-01T00:00:00.000Z'
 }});
 input.playerCareerState={playerCareers:[{
  playerId:'human-player-a',
  totals:{matches:1,minutesPlayedMs:90000,wins:1,draws:0,losses:0,goals:1,assists:0,shots:2,passes:8,completedPasses:7,tackles:0,interceptions:0,saves:0},
  matches:[{matchId:'career-match-1',result:'win',finalizedAt:1000,minutesPlayedMs:90000,
   stats:{goals:1,assists:0,shots:2,passes:8,completedPasses:7,tackles:0,interceptions:0,saves:0}}]
 }]};
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.equal(result.counts.playerCareers,1);
});

test('P27 intégrité monde : détecte une carrière individuelle incohérente et un contrat désynchronisé',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-player-b';
 input.transferState.careers[0].clubId='club-b';
 input.transferState.careers[0].contract.playerId='another-player';
 input.playerCareerState={playerCareers:[{
  playerId:'human-player-b',
  totals:{matches:2,minutesPlayedMs:180000,wins:2,draws:0,losses:0,goals:0,assists:0,shots:0,passes:4,completedPasses:3,tackles:0,interceptions:0,saves:0},
  matches:[{matchId:'dup',result:'win',finalizedAt:1000,minutesPlayedMs:90000,stats:{goals:0,assists:0,shots:0,passes:2,completedPasses:3,tackles:0,interceptions:0,saves:0}},
   {matchId:'dup',result:'win',finalizedAt:1000,minutesPlayedMs:90000,stats:{goals:0,assists:0,shots:0,passes:2,completedPasses:0,tackles:0,interceptions:0,saves:0}}]
 }]};
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('PLAYER_CAREER_CONTRACT_ID_MISMATCH'));
 assert.ok(codes.includes('PLAYER_CAREER_CONTRACT_CLUB_MISMATCH'));
 assert.ok(codes.includes('PLAYER_CAREER_MATCH_ID_INVALID_OR_DUPLICATE'));
 assert.ok(codes.includes('PLAYER_CAREER_PASS_TOTAL_INVALID'));
});


test('P27 intégrité carrière : vérifie la chronologie et la chaîne transferts-prêts',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].history=[
  {id:'sign',type:'signing',at:100,clubId:'club-a'},
  {id:'loan-start',type:'loan',at:200,fromClubId:'club-a',toClubId:'club-b'},
  {id:'loan-return',type:'loan-return',at:300,fromClubId:'club-b',toClubId:'club-a'}
 ];
 assert.equal(auditP27World(input).ok,true);
 input.transferState.careers[0].history[2].fromClubId='club-a';
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='CAREER_MOVEMENT_CHAIN_BROKEN'));
});

test('P27 intégrité carrière : détecte des totaux inférieurs aux matchs conservés',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-player-c';
 input.transferState.careers[0].contract.playerId='human-player-c';
 input.playerCareerState={playerCareers:[{
  playerId:'human-player-c',
  totals:{matches:1,minutesPlayedMs:0,wins:1,draws:0,losses:0,goals:0,assists:0,shots:0,passes:0,completedPasses:0,tackles:0,interceptions:0,saves:0},
  matches:[{matchId:'match-retained',result:'win',finalizedAt:1000,minutesPlayedMs:90000,
   stats:{goals:0,assists:0,shots:0,passes:0,completedPasses:0,tackles:0,interceptions:0,saves:0}}]
 }]};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='PLAYER_CAREER_TOTAL_BELOW_RETAINED_MATCHES'&&item.field==='minutesPlayedMs'));
});


test('P27 intégrité monde : rapproche carrière et contrat réels après rechargement des deux stores',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-cross-career-'));
 try {
  let now=Date.parse('2027-01-15T12:00:00.000Z');
  let transfer=new JsonTransferStore(directory,{now:()=>now});
  let career=new JsonCareerStore(directory);
  const signed=transfer.signContract('account-cross-store',{clubId:'antananarivo-fc',salary:1200,durationDays:180});
  assert.equal(signed.ok,true);
  career.recordPlayerMatch(signed.career.playerId,{matchId:'cross-store-match',result:'win',finalizedAt:now,
   name:'Player',role:'FWD',clubName:'Antananarivo FC',teamName:'Antananarivo FC',minutesPlayedMs:90000,
   stats:{goals:1,assists:0,shots:2,passes:8,completedPasses:7}});
  transfer=new JsonTransferStore(directory,{now:()=>now});
  career=new JsonCareerStore(directory);
  const current=transfer.getCareer('account-cross-store');
  const clubs=[{id:'antananarivo-fc',name:'Antananarivo FC',division:'D1',conference:null,capacity:12,roster:[{
   id:current.playerId,playerType:'human',number:10,contract:{...current.contract}
  }]}];
  const transferState={careers:transfer.state.careers,events:transfer.state.events,rosterSync:transfer.state.rosterSync,
   clubs:transfer.state.clubs.filter(club=>club.id==='antananarivo-fc')};
  const result=auditP27World({clubs,transferState,playerCareerState:career.state,expectedClubCount:1});
  assert.equal(result.ok,true,JSON.stringify(result.errors));
  assert.equal(result.counts.playerCareers,1);
 } finally { rmSync(directory,{recursive:true,force:true}); }
});


test('P27 outbox : rapproche une synchronisation terminée avec son événement source après rechargement',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-roster-outbox-audit-'));
 try {
  const now=Date.parse('2027-01-15T12:00:00.000Z');
  const clubs=[
   {id:'club-a',name:'Club A',division:'D1',conference:null,capacity:12,budget:100000,roster:[]},
   {id:'club-b',name:'Club B',division:'D1',conference:null,capacity:12,budget:100000,roster:[]}
  ];
  let transfer=new JsonTransferStore(directory,{clubs,now:()=>now});
  const signed=transfer.signContract('outbox-account',{clubId:'club-a',salary:1000,durationDays:180});
  assert.equal(signed.ok,true);
  const command=transfer.pendingRosterSync()[0];
  assert.equal(transfer.completeRosterSync(command.id).ok,true);
  transfer=new JsonTransferStore(directory,{clubs,now:()=>now});
  const career=transfer.getCareer('outbox-account');
  clubs[0].roster.push({id:career.playerId,playerType:'human',number:9,contract:{...career.contract}});
  const result=auditP27World({clubs,transferState:transfer.state,expectedClubCount:2});
  assert.equal(result.ok,true,JSON.stringify(result.errors));
  assert.equal(result.counts.completedRosterSync,1);
 } finally { rmSync(directory,{recursive:true,force:true}); }
});

test('P27 outbox : détecte une commande reliée au mauvais joueur ou au mauvais club cible',()=>{
 const input=cleanWorld();
 input.transferState.careers[0].playerId='human-outbox-player';
 input.transferState.events=[{
  id:'event-outbox-mismatch',type:'signing',playerId:'different-player',
  fromClubId:null,toClubId:'club-b'
 }];
 input.transferState.rosterSync=[{
  id:'roster-event-outbox-mismatch',eventId:'event-outbox-mismatch',playerId:'human-outbox-player',
  action:'upsert',clubId:'club-a',previousClubId:null,
  contract:{status:'active',playerId:'human-outbox-player',clubId:'club-a',salary:100},
  status:'pending',attempts:0,createdAt:'2027-01-01T00:00:00.000Z'
 }];
 const result=auditP27World(input);
 const codes=result.errors.map(item=>item.code);
 assert.ok(codes.includes('ROSTER_SYNC_EVENT_PLAYER_MISMATCH'));
 assert.ok(codes.includes('ROSTER_SYNC_EVENT_TARGET_CLUB_MISMATCH'));
});

test('P27 intégrité financière : signale aussi les catalogues de budgets et comptes totalement absents',()=>{
 const input=cleanWorld();
 input.transferState.clubs=[];
 input.financeAccounts=[];
 const result=auditP27World(input);
 const codes=result.warnings.map(item=>item.code);
 assert.equal(result.ok,true);
 assert.ok(codes.includes('TRANSFER_BUDGET_CATALOGUE_SIZE_MISMATCH'));
 assert.ok(codes.includes('FINANCE_ACCOUNT_CATALOGUE_SIZE_MISMATCH'));
 assert.ok(result.warnings.some(item=>item.code==='TRANSFER_BUDGET_CATALOGUE_SIZE_MISMATCH'&&item.actual===0));
 assert.ok(result.warnings.some(item=>item.code==='FINANCE_ACCOUNT_CATALOGUE_SIZE_MISMATCH'&&item.actual===0));
});

test('P27 intégrité financière : impose des identifiants d’écriture uniques entre tous les clubs',()=>{
 const input=cleanWorld();
 input.financeAccounts=[
  {clubId:'club-a',openingBalance:100,balance:90,entries:[
   {id:'shared-entry-id',category:'wages',amount:10,direction:'expense',createdAt:1000}
  ]},
  {clubId:'club-b',openingBalance:100,balance:100,entries:[
   {id:'shared-entry-id',category:'other',amount:1,direction:'income',createdAt:1001}
  ]}
 ];
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='FINANCE_ENTRY_GLOBAL_ID_DUPLICATE'&&
  item.entryId==='shared-entry-id'&&item.clubId==='club-b'&&item.originalClubId==='club-a'));
});

test('P27 intégrité financière : une écriture dupliquée ne peut pas masquer le checkpoint du bon club',()=>{
 const input=cleanWorld();
 input.transferState.events=[{id:'global-id-checkpoint',type:'transfer',fromClubId:'club-a',toClubId:'club-b',fee:25,at:1000}];
 input.financeJournal={version:1,transfers:[{id:'global-id-checkpoint',fromClubId:'club-a',toClubId:'club-b',
  fee:25,createdAt:1000,debitPosted:true,creditPosted:false,status:'pending'}],playerWages:[]};
 input.financeAccounts=[
  {clubId:'club-a',openingBalance:100,balance:75,entries:[
   {id:'transfer-fee-out-global-id-checkpoint',category:'transfer-expense',amount:25,direction:'expense',createdAt:1000}
  ]},
  {clubId:'club-b',openingBalance:100,balance:100,entries:[
   {id:'transfer-fee-out-global-id-checkpoint',category:'other',amount:1,direction:'income',createdAt:1001}
  ]}
 ];
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='FINANCE_ENTRY_GLOBAL_ID_DUPLICATE'));
 assert.ok(!result.errors.some(item=>item.code==='TRANSFER_FINANCE_DEBIT_CHECKPOINT_MISMATCH'));
});

test('P27 intégrité financière : accepte des identifiants comptables distincts sur plusieurs clubs',()=>{
 const input=cleanWorld();
 input.financeAccounts.push({clubId:'club-b',openingBalance:50,balance:50,entries:[
  {id:'club-b-entry-1',category:'ticketing',amount:50,direction:'income',createdAt:1001}
 ]});
 const result=auditP27World(input);
 assert.ok(!result.errors.some(item=>item.code==='FINANCE_ENTRY_GLOBAL_ID_DUPLICATE'));
});

test('P27 intégrité financière : identifie le club précis dont le budget mercato manque',()=>{
 const input=cleanWorld();
 input.transferState.clubs=[{id:'club-a',budget:500000}];
 const result=auditP27World(input);
 assert.ok(result.warnings.some(item=>item.code==='TRANSFER_BUDGET_CLUB_MISSING'&&item.clubId==='club-b'));
 assert.ok(result.errors.some(item=>item.code==='TRANSFER_CLUB_MISSING'&&item.clubId==='club-b'));
});

test('P27 intégrité financière : identifie chaque compte de club manquant sans confondre les soldes',()=>{
 const input=cleanWorld();
 input.financeAccounts=[{clubId:'club-a',openingBalance:100,balance:90,entries:[
  {id:'wage-1',category:'wages',amount:10,direction:'expense',createdAt:1000}
 ]}];
 const result=auditP27World(input);
 assert.ok(result.warnings.some(item=>item.code==='FINANCE_ACCOUNT_CLUB_MISSING'&&item.clubId==='club-b'));
 assert.equal(result.counts.financeBalanceTotal,90);
});

test('P27 intégrité financière : détecte les comptes dupliqués même si un autre club est absent',()=>{
 const input=cleanWorld();
 input.financeAccounts=[
  {clubId:'club-a',openingBalance:100,balance:100,entries:[]},
  {clubId:'club-a',openingBalance:50,balance:50,entries:[]}
 ];
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='FINANCE_ACCOUNT_DUPLICATE'&&item.clubId==='club-a'));
 assert.ok(result.warnings.some(item=>item.code==='FINANCE_ACCOUNT_CLUB_MISSING'&&item.clubId==='club-b'));
});

test('P27 intégrité financière : signale les budgets manquants par club sans imposer de réparation automatique',()=>{
 const input=cleanWorld();
 input.transferState.clubs=[];
 const result=auditP27World(input);
 assert.deepEqual(result.warnings.filter(item=>item.code==='TRANSFER_BUDGET_CLUB_MISSING').map(item=>item.clubId).sort(),['club-a','club-b']);
 assert.equal(result.ok,true);
});

test('P27 intégrité financière : distingue explicitement budget mercato et solde comptable',()=>{
 const input=cleanWorld();
 input.transferState.clubs=[
  {id:'club-a',budget:500000},
  {id:'club-b',budget:250000}
 ];
 input.financeAccounts=[
  {clubId:'club-a',openingBalance:100,balance:100,entries:[]},
  {clubId:'club-b',openingBalance:200,balance:200,entries:[]}
 ];
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.equal(result.counts.financeBalanceTotal,300);
 assert.equal(result.warnings.some(item=>item.code==='TRANSFER_BUDGET_CATALOGUE_SIZE_MISMATCH'),false);
 assert.equal(result.warnings.some(item=>item.code==='FINANCE_ACCOUNT_CATALOGUE_SIZE_MISMATCH'),false);
});


test('P27 intégrité sponsor : accepte les trois tranches rapprochées du grand livre',()=>{
 const input=cleanWorld();
 const start=Date.UTC(2027,0,1);
 const value=10001, activation=3000, mid=4000, completion=3001;
 input.financeAccounts[0]={
  clubId:'club-a',openingBalance:0,balance:value,
  sponsors:[{id:'sponsor-main',name:'Partenaire',contractValue:value,durationWeeks:10,signedAt:start,
   paidMilestones:['activation','mid-season','completion'],
   milestones:{activation, 'mid-season':mid, completion},weeklyPayment:1001,status:'completed'}],
  entries:[
   {id:'sponsor-sponsor-main-activation',category:'sponsorship',amount:activation,direction:'income',createdAt:start,referenceId:'sponsor-main'},
   {id:'sponsor-sponsor-main-mid-season',category:'sponsorship',amount:mid,direction:'income',createdAt:start+35*86400000,referenceId:'sponsor-main'},
   {id:'sponsor-sponsor-main-completion',category:'sponsorship',amount:completion,direction:'income',createdAt:start+70*86400000,referenceId:'sponsor-main'}
  ]
 };
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
});

test('P27 intégrité sponsor : détecte une tranche marquée payée sans écriture correspondante',()=>{
 const input=cleanWorld();
 const start=Date.UTC(2027,0,1);
 input.financeAccounts[0]={
  clubId:'club-a',openingBalance:0,balance:0,
  sponsors:[{id:'sponsor-broken',name:'Partenaire',contractValue:10000,durationWeeks:10,signedAt:start,
   paidMilestones:['activation'],milestones:{activation:3000,'mid-season':4000,completion:3000},
   weeklyPayment:1000,status:'active'}],entries:[]
 };
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SPONSOR_MILESTONE_LEDGER_MISMATCH'));
});

test('P27 intégrité sponsor : détecte un bonus sans contrat sponsor correspondant',()=>{
 const input=cleanWorld();
 input.financeAccounts[0].entries.push({id:'sponsor-bonus-orphan',category:'sponsorship',amount:100,direction:'income',createdAt:1000,referenceId:'missing-sponsor'});
 input.financeAccounts[0].balance=190;
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SPONSOR_BONUS_LEDGER_LINK_INVALID'));
});


test('P27 contrat système : valide un terme initial et son salaire',()=>{
 const input=cleanWorld(),signedAt=Date.UTC(2090,0,1),durationWeeks=8;
 input.clubs[0].roster[0].contract={id:'system-contract-player-a',status:'active',type:'system-roster',
  clubId:'club-a',playerId:'player-a',salary:120,weeklyWage:120,
  signedAt:new Date(signedAt).toISOString(),durationWeeks,
  expiresAt:new Date(signedAt+durationWeeks*7*86400000).toISOString()};
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
});

test('P27 contrat système : détecte un salaire hebdomadaire incohérent',()=>{
 const input=cleanWorld();
 input.clubs[0].roster[0].contract={...input.clubs[0].roster[0].contract,salary:120,weeklyWage:140};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_CONTRACT_WAGE_INVALID'));
});

test('P27 contrat système : détecte une échéance différente du terme signé',()=>{
 const input=cleanWorld(),signedAt=Date.UTC(2090,0,1);
 input.clubs[0].roster[0].contract={...input.clubs[0].roster[0].contract,
  signedAt:new Date(signedAt).toISOString(),durationWeeks:8,
  expiresAt:new Date(signedAt+7*7*86400000).toISOString()};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_CONTRACT_TERM_EXPIRY_MISMATCH'));
});

test('P27 contrat système : rapproche le dernier renouvellement du terme courant',()=>{
 const input=cleanWorld(),signedAt=Date.UTC(2090,0,1),previousExpiry=signedAt+8*7*86400000;
 const renewedAt=previousExpiry-86400000,durationWeeks=26,weeklyWage=135;
 input.clubs[0].roster[0].contract={id:'system-contract-player-a',status:'active',type:'system-roster',
  clubId:'club-a',playerId:'player-a',salary:weeklyWage,weeklyWage,
  signedAt:new Date(signedAt).toISOString(),durationWeeks,
  expiresAt:new Date(previousExpiry+durationWeeks*7*86400000).toISOString(),
  renewedAt:new Date(renewedAt).toISOString(),renewalCount:1,
  termHistory:[{previousExpiresAt:new Date(previousExpiry).toISOString(),
   renewedAt:new Date(previousExpiry-86400000).toISOString(),durationWeeks,weeklyWage}]};
 const result=auditP27World(input);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
});

test('P27 contrat système : détecte un renouvellement dont le journal ne justifie pas l’échéance',()=>{
 const input=cleanWorld(),signedAt=Date.UTC(2090,0,1),previousExpiry=signedAt+8*7*86400000;
 const durationWeeks=26,weeklyWage=135;
 input.clubs[0].roster[0].contract={id:'system-contract-player-a',status:'active',type:'system-roster',
  clubId:'club-a',playerId:'player-a',salary:weeklyWage,weeklyWage,
  signedAt:new Date(signedAt).toISOString(),durationWeeks,
  expiresAt:new Date(previousExpiry+25*7*86400000).toISOString(),renewalCount:1,
  termHistory:[{previousExpiresAt:new Date(previousExpiry).toISOString(),
   renewedAt:new Date(previousExpiry-86400000).toISOString(),durationWeeks,weeklyWage}]};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_CONTRACT_RENEWAL_HISTORY_MISMATCH'));
});


test('P27 contrat système : détecte une rupture dans un ancien renouvellement même si le dernier terme est cohérent',()=>{
 const input=cleanWorld(),signedAt=Date.UTC(2090,0,1);
 const initialExpiry=signedAt+8*7*86400000;
 const firstDuration=26,firstExpiry=initialExpiry+firstDuration*7*86400000;
 const secondPreviousExpiry=firstExpiry+86400000;
 const secondRenewedAt=firstExpiry-86400000;
 const secondDuration=10;
 const finalExpiry=secondPreviousExpiry+secondDuration*7*86400000;
 const history=[
  {previousExpiresAt:new Date(initialExpiry).toISOString(),renewedAt:new Date(initialExpiry-86400000).toISOString(),durationWeeks:firstDuration,weeklyWage:130},
  {previousExpiresAt:new Date(secondPreviousExpiry).toISOString(),renewedAt:new Date(secondRenewedAt).toISOString(),durationWeeks:secondDuration,weeklyWage:140}
 ];
 input.clubs[0].roster[0].contract={id:'system-contract-player-a',status:'active',type:'system-roster',
  clubId:'club-a',playerId:'player-a',salary:150,weeklyWage:150,
  signedAt:new Date(signedAt).toISOString(),durationWeeks:secondDuration,
  expiresAt:new Date(finalExpiry).toISOString(),renewedAt:history[1].renewedAt,
  renewalCount:2,termHistory:history};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_CONTRACT_RENEWAL_HISTORY_MISMATCH'));
});


test('P27 contrat système : refuse une date de début de paie du club invalide',()=>{
 const input=cleanWorld();
 input.clubs[0].roster[0].contract={...input.clubs[0].roster[0].contract,clubJoinedAt:'not-a-date'};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_CONTRACT_CLUB_JOIN_DATE_INVALID'));
});

test('P27 contrat système : rapproche la date d’arrivée et la date de transfert',()=>{
 const input=cleanWorld(),at=Date.UTC(2090,0,1);
 input.clubs[0].roster[0].contract={...input.clubs[0].roster[0].contract,
  clubJoinedAt:new Date(at).toISOString(),transferredAt:new Date(at+1000).toISOString()};
 const result=auditP27World(input);
 assert.ok(result.errors.some(item=>item.code==='SYSTEM_CONTRACT_TRANSFER_DATE_MISMATCH'));
});
