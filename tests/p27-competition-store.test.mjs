import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {JsonCompetitionStore} from '../server/competition-store.js';
import {auditLeagueSchedule} from '../src/league-schedule-audit.js';
import {RoomManager} from '../server/room-manager.js';
import {auditCupOfChampion} from '../src/cup-of-champion.js';
const setup=()=>{const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-competitions-'));return {directory,store:new JsonCompetitionStore(directory,{seasonId:'test-season',now:()=>1000}),cleanup:()=>rmSync(directory,{recursive:true,force:true})};};
const finishPromotionPlayoffs=store=>{
 store.previewSeasonMovements();
 for(const round of [1,2]){
  const fixtures=store.activeSeason.competitions.filter(item=>item.type==='promotion-playoff').flatMap(item=>item.fixtures.filter(fixture=>fixture.round===round&&fixture.status==='scheduled'));
  for(const fixture of fixtures){
   const result=store.recordFixtureResult(fixture.id,{roomId:'test-'+fixture.id,homeGoals:2,awayGoals:1,finalizedAt:round*1000});
   assert.equal(result.ok,true,JSON.stringify(result));
  }
 }
};
test('P27 compétitions : génère les neuf groupes de championnat et la COC à 26 groupes',()=>{const f=setup();try{const data=f.store.snapshot();assert.equal(data.competitions.filter(c=>c.type==='league').length,9);assert.equal(data.competitions.find(c=>c.division==='D4'&&c.conference==='A').name,'Challenger League · Conférence A');assert.deepEqual(data.competitions.filter(c=>c.division==='D5').map(c=>c.conference),['A','B','C','D']);assert.ok(data.competitions.filter(c=>c.type==='league').every(c=>c.status==='active'));assert.equal(data.competitions.find(c=>c.id==='test-season-league-D1').members.length,16);assert.equal(data.competitions.find(c=>c.id==='test-season-league-D1').fixtures.length,240);assert.equal(new Set(data.competitions.find(c=>c.id==='test-season-league-D1').fixtures.map(f=>f.round)).size,30);assert.equal(data.competitions.find(c=>c.id==='test-season-league-D1').matchFormat,'home-away');assert.equal(data.competitions.find(c=>c.id==='test-season-league-D4-A').fixtures.length,120);const cup=data.competitions.find(c=>c.type==='cup');assert.equal(cup.name,'CUP OF CHAMPION (COC)');assert.equal(cup.members.length,156);assert.equal(cup.pots.length,6);assert.ok(cup.pots.every(pot=>pot.clubIds.length===26));assert.equal(cup.groups.length,26);assert.ok(cup.groups.every(group=>group.members.length===6));assert.equal(cup.fixtures.length,390);assert.equal(cup.fixtures.filter(item=>item.stage==='group').length,390);assert.equal(data.cupAudit.ok,true,JSON.stringify(data.cupAudit));}finally{f.cleanup();}});
test('P27 COC : les six pots alimentent chacun des 26 groupes une seule fois',()=>{const f=setup();try{const cup=f.store.snapshot().competitions.find(c=>c.type==='cup');for(const pot of cup.pots)assert.equal(pot.clubIds.length,26);const assigned=cup.groups.flatMap(group=>group.members);assert.equal(assigned.length,156);assert.equal(new Set(assigned.map(item=>item.id)).size,156);for(const group of cup.groups){assert.deepEqual(group.members.map(item=>item.pot).sort(),[1,2,3,4,5,6]);assert.equal(cup.fixtures.filter(item=>item.groupId===group.id).length,15);}assert.equal(cup.fixtures.length,390);}finally{f.cleanup();}});
test('P27 COC : 5 journées de groupe qualifient 64 clubs puis créent 63 matchs à élimination directe',()=>{const f=setup();try{const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup');const groupFixtures=cup.fixtures.filter(item=>item.stage==='group');for(let i=0;i<groupFixtures.length;i++){const result=f.store.recordFixtureResult(groupFixtures[i].id,{roomId:`coc-group-${i}`,homeGoals:2,awayGoals:1,finalizedAt:1000+i});assert.equal(result.ok,true,JSON.stringify(result));}const updated=f.store.snapshot().competitions.find(item=>item.type==='cup');assert.equal(updated.stage,'knockout');assert.equal(updated.qualifiers.length,64);assert.equal(new Set(updated.qualifiers.map(item=>item.id)).size,64);assert.equal(updated.fixtures.filter(item=>item.stage==='knockout').length,63);assert.equal(updated.fixtures.filter(item=>item.stage==='knockout'&&item.round===1&&item.status==='scheduled').length,32);assert.equal(f.store.snapshot().cupAudit.ok,true,JSON.stringify(f.store.snapshot().cupAudit));}finally{f.cleanup();}});
test('P27 COC : les phases finales attribuent le trophée au vainqueur',()=>{const f=setup();try{const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup');for(let i=0;i<cup.fixtures.filter(item=>item.stage==='group').length;i++){const fixture=cup.fixtures.filter(item=>item.stage==='group')[i];f.store.recordFixtureResult(fixture.id,{roomId:`groups-${i}`,homeGoals:1,awayGoals:0,finalizedAt:2000+i});}for(let round=1;round<=6;round++){const ready=f.store.activeSeason.competitions.find(item=>item.type==='cup').fixtures.filter(item=>item.stage==='knockout'&&item.round===round&&item.status==='scheduled');assert.equal(ready.length,[0,32,16,8,4,2,1][round]);for(let i=0;i<ready.length;i++){const result=f.store.recordFixtureResult(ready[i].id,{roomId:`coc-r${round}-${i}`,homeGoals:2,awayGoals:1,finalizedAt:3000+round*100+i});assert.equal(result.ok,true,JSON.stringify(result));}}const finished=f.store.activeSeason.competitions.find(item=>item.type==='cup');assert.equal(finished.status,'completed');assert.ok(finished.championClubId);assert.equal(finished.fixtures.length,453);assert.ok(finished.fixtures.every(item=>item.status==='completed'));assert.equal(f.store.snapshot().trophies.filter(item=>item.competitionId===finished.id).length,1);}finally{f.cleanup();}});

test('P27 compétitions : classement serveur idempotent et persistant',()=>{const f=setup();try{const league=f.store.snapshot().competitions.find(c=>c.id==='test-season-league-D1'),fixture=league.fixtures[0];assert.equal(f.store.recordFixtureResult(fixture.id,{roomId:'room-a',homeGoals:2,awayGoals:1,finalizedAt:200}).ok,true);assert.equal(f.store.recordFixtureResult(fixture.id,{roomId:'room-a',homeGoals:99,awayGoals:0,finalizedAt:201}).duplicate,true);assert.equal(f.store.recordFixtureResult(fixture.id,{roomId:'room-b',homeGoals:0,awayGoals:9}).reason,'fixture-already-completed');const table=f.store.snapshot().competitions.find(c=>c.id===league.id).standings;assert.equal(table.reduce((n,row)=>n+row.played,0),2);assert.equal(table.find(row=>row.id===fixture.homeClubId).points,3);const restored=new JsonCompetitionStore(f.directory,{seasonId:'test-season'});assert.equal(restored.getFixture(fixture.id).status,'completed');}finally{f.cleanup();}});
test('P27 compétitions : seul un salon lié au bon match officiel crédite le classement',()=>{const f=setup();try{const league=f.store.snapshot().competitions.find(c=>c.type==='league'),fixture=league.fixtures[0];const manager=new RoomManager({competitionStore:f.store,now:()=>2000});const created=manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id});const room=manager.rooms.get(created.id);room.phase='fulltime';room.elapsedMs=300000;room.score={blue:2,red:0};const result=manager.finalizeResult(room);assert.equal(result.competition.fixtureId,fixture.id);assert.equal(f.store.getFixture(fixture.id).result.home,2);assert.throws(()=>manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id}),/COMPETITION_FIXTURE_NOT_READY/);}finally{f.cleanup();}});
test('P27 COC : un nul est conservé en groupes et un nul à élimination directe exige prolongation puis tirs au but',()=>{const f=setup();try{const cup=f.store.activeSeason.competitions.find(c=>c.type==='cup'),first=cup.fixtures[0];assert.equal(f.store.recordFixtureResult(first.id,{roomId:'coc-draw',homeGoals:1,awayGoals:1}).ok,true);assert.equal(f.store.getFixture(first.id).status,'completed');const group=cup.groups.find(item=>item.id===first.groupId);assert.equal(group.standings.reduce((sum,row)=>sum+row.points,0),2);for(const fixture of cup.fixtures.filter(item=>item.stage==='group'&&item.id!==first.id))f.store.recordFixtureResult(fixture.id,{roomId:`g-${fixture.id}`,homeGoals:1,awayGoals:0});const knockout=f.store.activeSeason.competitions.find(c=>c.type==='cup').fixtures.find(item=>item.stage==='knockout'&&item.round===1);assert.equal(f.store.recordFixtureResult(knockout.id,{roomId:'ko-draw',homeGoals:1,awayGoals:1}).reason,'coc-extra-time-required');assert.equal(f.store.recordFixtureResult(knockout.id,{roomId:'ko-et',homeGoals:1,awayGoals:1,extraTime:{home:0,away:0}}).reason,'coc-penalty-shootout-required');assert.equal(f.store.recordFixtureResult(knockout.id,{roomId:'ko-pens',homeGoals:1,awayGoals:1,extraTime:{home:0,away:0},penalties:{home:5,away:4}}).ok,true);}finally{f.cleanup();}});


test('P27 COC : refuse les prolongations et tirs au but incohérents ou hors phase finale',()=>{const f=setup();try{
 const league=f.store.activeSeason.competitions.find(item=>item.type==='league'),leagueFixture=league.fixtures[0];
 assert.equal(f.store.recordFixtureResult(leagueFixture.id,{roomId:'league-no-et',homeGoals:1,awayGoals:0,extraTime:{home:1,away:0}}).reason,'tiebreak-not-allowed-for-fixture');
 const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup'),groupFixture=cup.fixtures[0];
 assert.equal(f.store.recordFixtureResult(groupFixture.id,{roomId:'group-no-pens',homeGoals:1,awayGoals:0,penalties:{home:5,away:4}}).reason,'tiebreak-not-allowed-for-fixture');
 for(const fixture of cup.fixtures.filter(item=>item.stage==='group'))f.store.recordFixtureResult(fixture.id,{roomId:`validation-${fixture.id}`,homeGoals:1,awayGoals:0});
 const knockout=f.store.activeSeason.competitions.find(item=>item.type==='cup').fixtures.find(item=>item.stage==='knockout'&&item.round===1);
 assert.equal(f.store.recordFixtureResult(knockout.id,{roomId:'winner-with-et',homeGoals:2,awayGoals:1,extraTime:{home:0,away:0}}).reason,'tiebreak-not-allowed-after-regulation-winner');
 assert.equal(f.store.recordFixtureResult(knockout.id,{roomId:'et-winner-with-pens',homeGoals:1,awayGoals:1,extraTime:{home:1,away:0},penalties:{home:5,away:4}}).reason,'coc-penalties-not-allowed-after-extra-time-winner');
 assert.equal(f.store.recordFixtureResult(knockout.id,{roomId:'valid-et-winner',homeGoals:1,awayGoals:1,extraTime:{home:1,away:0}}).ok,true);
}finally{f.cleanup();}});


test('P27 COC : audit détecte un score final à égalité sans prolongation',()=>{const f=setup();try{
 const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup');
 for(const fixture of cup.fixtures.filter(item=>item.stage==='group'))f.store.recordFixtureResult(fixture.id,{roomId:`audit-${fixture.id}`,homeGoals:1,awayGoals:0});
 const knockout=f.store.activeSeason.competitions.find(item=>item.type==='cup');
 const match=knockout.fixtures.find(item=>item.stage==='knockout'&&item.round===1);
 match.status='completed';match.result={home:1,away:1,finalizedAt:9000};match.roomId='tampered-result';
 const audit=auditCupOfChampion(knockout);
 assert.equal(audit.ok,false);
 assert.equal(audit.reason,'coc-extra-time-result-required');
}finally{f.cleanup();}});

test('P27 saisons : refuse de clôturer une saison incomplète',()=>{const f=setup();try{assert.equal(f.store.finalizeSeason({nextSeasonId:'2027-28'}).reason,'season-competitions-incomplete');assert.equal(f.store.seasonHistory().length,1);assert.equal(f.store.activeSeason.status,'active');}finally{f.cleanup();}});
test('P27 saisons : archive les trophées et ouvre une saison suivante avec des quotas conservés',()=>{const f=setup();try{
  const season=f.store.activeSeason;
  for(const competition of season.competitions){competition.status='completed';if(competition.type==='league')competition.championClubId=competition.standings[0].id;else competition.championClubId=competition.members[0].id;}
  const archivedFixture=season.competitions.find(c=>c.id==='test-season-league-D1').fixtures[0];archivedFixture.status='completed';archivedFixture.result={home:3,away:2,finalizedAt:850};archivedFixture.roomId='archived-room';
    season.trophies.push({id:'test-trophy',competitionId:'test-season-league-D1',competitionName:'Premier League',clubId:season.competitions.find(c=>c.id==='test-season-league-D1').championClubId,clubName:'Champion test',awardedAt:900});
  finishPromotionPlayoffs(f.store);const preview=f.store.previewSeasonMovements();
  const d1=preview.movements.find(item=>item.fromDivision==='D1'&&item.type==='relegation').clubId;
  const d2=preview.movements.find(item=>item.fromDivision==='D2'&&item.type==='promotion').clubId;
  const result=f.store.finalizeSeason({nextSeasonId:'2027-28',completedAt:2000,movements:preview.movements});
  assert.equal(result.ok,true);assert.equal(result.movements,40);assert.equal(f.store.activeSeason.id,'2027-28');
  assert.equal(f.store.activeSeason.status,'active');
  const next=f.store.snapshot().competitions;
  assert.equal(next.find(c=>c.id==='2027-28-league-D1').members.length,16);
  assert.equal(next.find(c=>c.id==='2027-28-league-D2').members.length,20);
  const history=f.store.seasonHistory();assert.equal(history.length,2);assert.equal(history[0].status,'completed');assert.equal(history[0].trophies.length,1);assert.equal(history[0].movements.length,40);const archivedLeague=history[0].competitions.find(c=>c.id==='test-season-league-D1');assert.equal(archivedLeague.finalStandings.length,16);assert.equal(archivedLeague.results.length,1);assert.equal(archivedLeague.results[0].result.home,3);
  const restored=new JsonCompetitionStore(f.directory,{seasonId:'ignored'});assert.equal(restored.activeSeason.id,'2027-28');assert.equal(restored.seasonHistory()[0].trophies.length,1);assert.equal(restored.clubs.get(d1).division,'D2');assert.equal(restored.clubs.get(d2).division,'D1');
}finally{f.cleanup();}});
test('P27 saisons : rejette les mouvements qui cassent les divisions ou les conférences',()=>{const f=setup();try{
  for(const competition of f.store.activeSeason.competitions)competition.status='completed';
  finishPromotionPlayoffs(f.store);const preview=f.store.previewSeasonMovements();const selected=preview.movements[0];
  assert.equal(f.store.finalizeSeason({nextSeasonId:'bad-hop',movements:[{clubId:selected.clubId,toDivision:'D3'}]}).reason,'movement-list-does-not-match-approved-preview');
  assert.equal(f.store.finalizeSeason({nextSeasonId:'bad-conference',movements:preview.movements.map(item=>item.clubId===selected.clubId?{...item,toConference:'Z'}:item)}).reason,'movement-list-does-not-match-approved-preview');
}finally{f.cleanup();}});

test('P27 palmarès : agrège les saisons, les titres et les bilans sans dupliquer les matchs',()=>{
 const f=setup();try{
  const league=f.store.snapshot().competitions.find(c=>c.id==='test-season-league-D1');
  const fixture=league.fixtures[0];
  assert.equal(f.store.recordFixtureResult(fixture.id,{roomId:'history-room',homeGoals:2,awayGoals:1,finalizedAt:1200}).ok,true);
  const home=fixture.homeClubId, away=fixture.awayClubId;
  f.store.activeSeason.trophies.push({id:'history-title',competitionId:'test-season-league-D1',competitionName:'Premier League',clubId:home,clubName:f.store.clubs.get(home).name,awardedAt:1300});
  f.store.persist();
  const restored=new JsonCompetitionStore(f.directory,{seasonId:'ignored'});
  const records=new Map(restored.clubHistoricalRecords().map(item=>[item.clubId,item]));
  assert.equal(records.get(home).matches,1);assert.equal(records.get(home).wins,1);
  assert.equal(records.get(home).goalsFor,2);assert.equal(records.get(home).leagueTitles,1);
  assert.equal(records.get(home).seasonsParticipated,1);
  assert.equal(records.get(away).losses,1);assert.equal(records.get(away).goalsAgainst,2);
  const duel=restored.headToHead(home,away);
  assert.equal(duel.matches,1);assert.equal(duel.clubAWins+duel.clubBWins,1);
  assert.equal(restored.headToHead(home,home),null);
 }finally{f.cleanup();}
});


test('P27 mouvements : propose un barème complet et conserve exactement les quotas des divisions',()=>{
 const f=setup();try{
  for(const competition of f.store.activeSeason.competitions) if(competition.type==='league') competition.status='completed';
  finishPromotionPlayoffs(f.store);
  const preview=f.store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  assert.equal(preview.policy.status,'approved');
  assert.equal(preview.totalMovements,40);
  assert.equal(preview.promotions,20);
  assert.equal(preview.relegations,20);
  assert.deepEqual(preview.divisionCounts,{D1:16,D2:20,D3:24,D4:32,D5:64});
  assert.deepEqual(preview.conferenceCounts,{D4:{A:16,B:16},D5:{A:16,B:16,C:16,D:16}});
  assert.equal(new Set(preview.movements.map(item=>item.clubId)).size,40);
 }finally{f.cleanup();}
});

test('P27 mouvements : respecte les places nationales et les quatre conférences régionales',()=>{
 const f=setup();try{
  for(const competition of f.store.activeSeason.competitions){
   if(competition.type!=='league')continue;
   competition.status='completed';
   competition.standings=competition.standings.map((row,index)=>({...row,points:competition.standings.length-index,goalsFor:100-index,goalsAgainst:index}));
  }
  finishPromotionPlayoffs(f.store);
  const preview=f.store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  const byDivision=(division,type)=>preview.movements.filter(item=>item.fromDivision===division&&item.type===type);
  assert.equal(byDivision('D1','relegation').length,4);
  assert.equal(byDivision('D2','promotion').length,4);
  assert.equal(byDivision('D2','relegation').length,4);
  assert.equal(byDivision('D3','promotion').length,4);
  assert.equal(byDivision('D3','relegation').length,4);
  assert.equal(byDivision('D4','promotion').length,4);
  assert.equal(byDivision('D4','relegation').length,8);
  assert.equal(byDivision('D5','promotion').length,8);
  for(const conference of ['A','B','C','D']){
   const winner=byDivision('D5','promotion').find(item=>item.fromConference===conference);
   assert.ok(winner);
   assert.equal(winner.finalPosition,1);
  }
  assert.deepEqual(byDivision('D4','relegation').map(item=>item.toConference).sort(),['A','A','B','B','C','C','D','D']);
 }finally{f.cleanup();}
});

test('P27 mouvements : ne calcule pas de promotions sur un championnat incomplet ou une table tronquée',()=>{
 const f=setup();try{
  assert.equal(f.store.previewSeasonMovements().reason,'league-table-incomplete');
  for(const competition of f.store.activeSeason.competitions) if(competition.type==='league')competition.status='completed';
  const d5=f.store.activeSeason.competitions.find(item=>item.division==='D5'&&item.conference==='B');
  d5.standings.pop();
  assert.equal(f.store.previewSeasonMovements().reason,'league-table-incomplete');
 }finally{f.cleanup();}
});

test('P27 API snapshot : publie une prévision de mouvements seulement lorsque les neuf classements sont terminés',()=>{
 const f=setup();try{
  assert.equal(f.store.snapshot().movementPreview,null);
  for(const competition of f.store.activeSeason.competitions) if(competition.type==='league')competition.status='completed';
  finishPromotionPlayoffs(f.store);
  const snapshot=f.store.snapshot();
  assert.equal(snapshot.movementPreview.ok,true);
  assert.equal(snapshot.movementPreview.totalMovements,40);
  assert.equal(snapshot.movementPreview.policy.status,'approved');
 }finally{f.cleanup();}
});


test('P27 saisons : applique la prévision validée et archive les détails de chaque mouvement',()=>{
 const f=setup();try{
  for(const competition of f.store.activeSeason.competitions) if(competition.type==='league')competition.status='completed';
  for(const competition of f.store.activeSeason.competitions) if(competition.type==='cup')competition.status='completed';
  finishPromotionPlayoffs(f.store);
  const preview=f.store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  const result=f.store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:3000});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.movements,40);
  const archived=f.store.seasonHistory()[0].movements;
  assert.equal(archived.length,40);
  assert.ok(archived.every(item=>item.clubName&&item.fromDivision&&item.toDivision&&item.type&&Number.isSafeInteger(item.finalPosition)&&item.competitionId&&['direct','playoff'].includes(item.qualificationStage)));
  const archivedPlayoff= f.store.seasonHistory()[0].competitions.find(item=>item.type==='promotion-playoff');
  assert.ok(archivedPlayoff);
  assert.ok(archivedPlayoff.results.some(item=>item.stage==='semi-final'));
  assert.ok(archivedPlayoff.results.some(item=>item.stage==='final'));
  const promotions=archived.filter(item=>item.type==='promotion');
  const relegations=archived.filter(item=>item.type==='relegation');
  assert.equal(promotions.length,20);
  assert.equal(relegations.length,20);
  assert.deepEqual(Object.fromEntries(['A','B'].map(conference=>[conference,f.store.clubs.size? [...f.store.clubs.values()].filter(club=>club.division==='D4'&&club.conference===conference).length:0])),{A:16,B:16});
  assert.equal(f.store.activeSeason.competitions.find(item=>item.division==='D5'&&item.conference==='B').members.length,16);
  const restored=new JsonCompetitionStore(f.directory,{seasonId:'ignored'});
  assert.equal(restored.seasonHistory()[0].movements[0].type!==undefined,true);
 }finally{f.cleanup();}
});

test('P27 saisons : refuse une liste de mouvements mal formée sans modifier la saison',()=>{
 const f=setup();try{
  const result=f.store.finalizeSeason({nextSeasonId:'invalid',movements:null});
  assert.equal(result.reason,'invalid-movement-list');
  assert.equal(f.store.seasonHistory().length,1);
  assert.equal(f.store.activeSeason.status,'active');
 }finally{f.cleanup();}
});


test('P27 calendrier : audite les neuf groupes, chaque journée et les 1 892 rencontres',()=>{
 const f=setup();try{
  const snapshot=f.store.snapshot();
  const audit=snapshot.scheduleAudit;
  assert.equal(audit.ok,true,JSON.stringify(audit.errors));
  assert.equal(audit.leagueCount,9);
  assert.equal(audit.fixtureCount,1892);
  assert.equal(audit.errors.length,0);
  assert.deepEqual(audit.competitions.map(item=>item.rounds),[30,38,46,15,15,15,15,15,15]);
  assert.ok(audit.competitions.every(item=>item.ok&&item.appearancesPerClub===item.rounds));
 }finally{f.cleanup();}
});

test('P27 calendrier : détecte une double programmation et une confrontation manquante',()=>{
 const f=setup();try{
  const league=f.store.activeSeason.competitions.find(item=>item.division==='D1');
  const fixture=league.fixtures[1];
  fixture.homeClubId=league.fixtures[0].homeClubId;
  const audit=f.store.snapshot().scheduleAudit;
  assert.equal(audit.ok,false);
  assert.ok(audit.errors.some(item=>['club-scheduled-twice-in-round','duplicate-league-pairing','invalid-club-appearance-count'].includes(item.reason)));
 }finally{f.cleanup();}
});

test('P27 calendriers : D1, D2 et D3 jouent en aller-retour ; D4 et D5 en aller simple',()=>{
 const f=setup();try{
  const leagues=f.store.snapshot().competitions.filter(c=>c.type==='league');
  const expected={D1:{format:'home-away',fixtures:240,rounds:30},D2:{format:'home-away',fixtures:380,rounds:38},D3:{format:'home-away',fixtures:552,rounds:46},D4:{format:'single-leg',fixtures:120,rounds:15},D5:{format:'single-leg',fixtures:120,rounds:15}};
  for(const league of leagues){
   const rule=expected[league.division];
   assert.equal(league.matchFormat,rule.format,league.id);
   assert.equal(league.fixtures.length,rule.fixtures,league.id);
   assert.equal(new Set(league.fixtures.map(item=>item.round)).size,rule.rounds,league.id);
   assert.ok(league.fixtures.every(item=>Number.isInteger(item.leg)&&item.leg>0),league.id);
  }
  for(const division of ['D1','D2','D3']){
   const league=leagues.find(item=>item.division===division);
   const pairs=new Map();
   for(const fixture of league.fixtures){const key=[fixture.homeClubId,fixture.awayClubId].sort().join('|');if(!pairs.has(key))pairs.set(key,[]);pairs.get(key).push(fixture);}
   assert.equal(pairs.size,league.members.length*(league.members.length-1)/2);
   for(const pair of pairs.values()){assert.equal(pair.length,2);assert.equal(pair[0].homeClubId,pair[1].awayClubId);assert.equal(pair[0].awayClubId,pair[1].homeClubId);}
  }
  assert.equal(f.store.snapshot().scheduleAudit.fixtureCount,1892);
  assert.equal(f.store.snapshot().scheduleAudit.ok,true,JSON.stringify(f.store.snapshot().scheduleAudit.errors));
 }finally{f.cleanup();}
});

test('P27 migration calendrier : convertit une ancienne saison active en aller-retour sans perdre les résultats aller',()=>{
 const f=setup();try{
  const d1=f.store.activeSeason.competitions.find(item=>item.division==='D1');
  const d4=f.store.activeSeason.competitions.find(item=>item.division==='D4');
  d1.fixtures=d1.fixtures.filter(item=>item.leg===1).map(({leg,...fixture})=>fixture);
  delete d1.matchFormat;
  d1.status='active';
  d4.fixtures=d4.fixtures.map(({leg,...fixture})=>fixture);
  delete d4.matchFormat;
  f.store.persist();
  const restored=new JsonCompetitionStore(f.directory,{seasonId:'ignored'});
  const migratedD1=restored.activeSeason.competitions.find(item=>item.division==='D1');
  const migratedD4=restored.activeSeason.competitions.find(item=>item.division==='D4');
  assert.equal(migratedD1.fixtures.length,240);
  assert.equal(migratedD1.matchFormat,'home-away');
  assert.equal(migratedD1.fixtures.filter(item=>item.leg===2).length,120);
  assert.equal(migratedD4.fixtures.length,120);
  assert.equal(migratedD4.matchFormat,'single-leg');
  assert.ok(migratedD4.fixtures.every(item=>item.leg===1));
  assert.equal(restored.snapshot().scheduleAudit.ok,true,JSON.stringify(restored.snapshot().scheduleAudit.errors));
 }finally{f.cleanup();}
});

test('P27 COC : audit structurel valide les 156 clubs, six pots et 26 groupes',()=>{const f=setup();try{
 const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup'),audit=f.store.snapshot().cupAudit;
 assert.equal(audit.ok,true,JSON.stringify(audit));
 assert.deepEqual({clubs:audit.clubs,pots:audit.pots,groups:audit.groups,groupFixtures:audit.groupFixtures},{clubs:156,pots:6,groups:26,groupFixtures:390});
 cup.pots[0].clubIds[0]=cup.pots[1].clubIds[0];
 const broken=f.store.snapshot().cupAudit;
 assert.equal(broken.ok,false);
 assert.equal(broken.reason,'invalid-coc-pot-coverage');
}finally{f.cleanup();}});
test('P27 COC : audit refuse un même club deux fois dans un groupe',()=>{const f=setup();try{
 const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup');
 cup.groups[0].members[0].id=cup.groups[0].members[1].id;
 const audit=f.store.snapshot().cupAudit;
 assert.equal(audit.ok,false);
 assert.equal(audit.reason,'invalid-coc-groups');
}finally{f.cleanup();}});
test('P27 COC : audit vérifie les 64 qualifiés et les 32 affiches de seizièmes',()=>{const f=setup();try{
 const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup');
 for(const [index,match] of cup.fixtures.filter(item=>item.stage==='group').entries())
  assert.equal(f.store.recordFixtureResult(match.id,{roomId:`qualify-${index}`,homeGoals:2,awayGoals:1}).ok,true);
 assert.equal(cup.stage,'knockout');
 const audit=f.store.snapshot().cupAudit;
 assert.equal(audit.ok,true,JSON.stringify(audit));
 assert.equal(audit.qualifiers,64);
 assert.equal(cup.fixtures.filter(item=>item.stage==='knockout'&&item.round===1).length,32);
}finally{f.cleanup();}});
test('P27 COC : un trophée ne peut pas être attribué avant une finale valide',()=>{const f=setup();try{
 const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup');
 cup.championClubId=cup.members[0].id;
 const audit=f.store.snapshot().cupAudit;
 assert.equal(audit.ok,false);
 assert.equal(audit.reason,'coc-champion-before-completion');
}finally{f.cleanup();}});
test('P27 COC : simule les 453 rencontres jusqu’au champion et au trophée',()=>{const f=setup();try{
 const cup=f.store.activeSeason.competitions.find(item=>item.type==='cup');
 let played=0;
 for(const fixture of [...cup.fixtures.filter(item=>item.stage==='group')]){
  const result=f.store.recordFixtureResult(fixture.id,{roomId:`coc-g-${fixture.id}`,homeGoals:2,awayGoals:1});
  assert.equal(result.ok,true,JSON.stringify(result));played++;
 }
 for(let round=1;round<=6;round++){
  const ready=cup.fixtures.filter(item=>item.stage==='knockout'&&item.round===round&&item.status==='scheduled');
  for(const fixture of ready){
   const result=f.store.recordFixtureResult(fixture.id,{roomId:`coc-k-${fixture.id}`,homeGoals:2,awayGoals:1});
   assert.equal(result.ok,true,JSON.stringify(result));played++;
  }
 }
 const audit=f.store.snapshot().cupAudit;
 assert.equal(played,453);
 assert.equal(cup.fixtures.filter(item=>item.status==='completed').length,453);
 assert.equal(cup.status,'completed');
 assert.ok(cup.championClubId);
 assert.equal(audit.ok,true,JSON.stringify(audit));
 assert.equal(audit.completedFixtures,453);
 assert.equal(f.store.activeSeason.trophies.filter(item=>item.competitionId===cup.id&&item.clubId===cup.championClubId).length,1);
 const championRecord=f.store.clubHistoricalRecords().find(item=>item.clubId===cup.championClubId);
 assert.equal(championRecord.cupTitles,1);
 assert.equal(f.store.snapshot().historicalAudit.ok,true,JSON.stringify(f.store.snapshot().historicalAudit));
}finally{f.cleanup();}});


test('P27 barrages : un nul impose une revanche et seul le vainqueur de la finale obtient la montée',()=>{
 const f=setup();try{
  for(const competition of f.store.activeSeason.competitions) if(competition.type==='league') competition.status='completed';
  f.store.previewSeasonMovements();
  const playoff=f.store.activeSeason.competitions.find(item=>item.type==='promotion-playoff'&&item.division==='D2');
  const semifinal=playoff.fixtures.find(item=>item.round===1);
  assert.equal(f.store.recordFixtureResult(semifinal.id,{roomId:'playoff-draw',homeGoals:1,awayGoals:1}).ok,true);
  assert.equal(semifinal.status,'replay-required');
  assert.equal(playoff.fixtures.find(item=>item.round===2).status,'waiting');
  assert.equal(f.store.recordFixtureResult(semifinal.id,{roomId:'playoff-replay',homeGoals:2,awayGoals:1}).ok,true);
  const other=playoff.fixtures.find(item=>item.round===1&&item.id!==semifinal.id);
  assert.equal(f.store.recordFixtureResult(other.id,{roomId:'playoff-semi-2',homeGoals:2,awayGoals:0}).ok,true);
  const final=playoff.fixtures.find(item=>item.round===2);
  assert.equal(final.status,'scheduled');
  assert.equal(f.store.recordFixtureResult(final.id,{roomId:'playoff-final',homeGoals:0,awayGoals:2}).ok,true);
  assert.equal(playoff.status,'completed');
  assert.equal(playoff.championClubId,final.awayClubId);
  finishPromotionPlayoffs(f.store);
  const preview=f.store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  const promotion=preview.movements.find(item=>item.fromDivision==='D2'&&item.type==='promotion'&&item.qualificationStage==='playoff');
  assert.equal(promotion.clubId,final.awayClubId);
  assert.ok(promotion.finalPosition>=4&&promotion.finalPosition<=7);
 }finally{f.cleanup();}
});


test('P27 saisons : interdit le renouvellement tant que les huit barrages de promotion ne sont pas décidés',()=>{
 const f=setup();try{
  for(const competition of f.store.activeSeason.competitions){
   if(competition.type==='league'||competition.type==='cup')competition.status='completed';
  }
  const preview=f.store.previewSeasonMovements();
  assert.equal(preview.ok,false);
  assert.equal(preview.reason,'promotion-playoffs-incomplete');
  assert.equal(f.store.activeSeason.competitions.filter(item=>item.type==='promotion-playoff').length,8);
  const result=f.store.finalizeSeason({nextSeasonId:'2027-28',movements:[]});
  assert.equal(result.ok,false);
  assert.equal(result.reason,'season-competitions-incomplete');
  assert.equal(f.store.activeSeason.id,'test-season');
  assert.equal(f.store.seasonHistory().length,1);
 }finally{f.cleanup();}
});


test('P27 résultats : refuse les scores invalides sans altérer le calendrier',()=>{
 const f=setup();try{
  const fixture=f.store.snapshot().competitions.find(item=>item.type==='league').fixtures[0];
  for(const [homeGoals,awayGoals] of [[-1,0],[0,-1],[1.5,0],[0,1.5],[100,0],[0,100],[NaN,0],[0,Infinity]]){
   const result=f.store.recordFixtureResult(fixture.id,{roomId:'invalid-score',homeGoals,awayGoals});
   assert.equal(result.ok,false,JSON.stringify({homeGoals,awayGoals,result}));
   assert.equal(result.reason,'invalid-result');
  }
  assert.equal(f.store.getFixture(fixture.id).status,'scheduled');
  assert.equal(f.store.snapshot().competitions.find(item=>item.type==='league').standings.reduce((sum,row)=>sum+row.played,0),0);
 }finally{f.cleanup();}
});

test('P27 affectations : respecte chaque destination de conférence lors des montées et descentes',()=>{
 const f=setup();try{
  for(const competition of f.store.activeSeason.competitions){
   if(competition.type!=='league')continue;
   competition.status='completed';
   competition.standings=competition.standings.map((row,index)=>({...row,points:competition.standings.length-index,goalsFor:100-index,goalsAgainst:index}));
  }
  finishPromotionPlayoffs(f.store);
  const preview=f.store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  const movements=preview.movements;
  const select=(division,conference,type)=>movements.filter(item=>item.fromDivision===division&&(item.fromConference||null)===conference&&item.type===type);
  assert.deepEqual(select('D3',null,'relegation').map(item=>item.toConference).sort(),['A','A','B','B']);
  assert.deepEqual(select('D4','A','relegation').map(item=>item.toConference).sort(),['A','A','B','B']);
  assert.deepEqual(select('D4','B','relegation').map(item=>item.toConference).sort(),['C','C','D','D']);
  for(const conference of ['A','B']) assert.ok(select('D5',conference,'promotion').every(item=>item.toDivision==='D4'&&item.toConference==='A'));
  for(const conference of ['C','D']) assert.ok(select('D5',conference,'promotion').every(item=>item.toDivision==='D4'&&item.toConference==='B'));
  assert.deepEqual(preview.conferenceCounts,{D4:{A:16,B:16},D5:{A:16,B:16,C:16,D:16}});
 }finally{f.cleanup();}
});

test('P27 renouvellement : refuse un doublon de mouvement et conserve intégralement la saison active',()=>{
 const f=setup();try{
  for(const competition of f.store.activeSeason.competitions){
   if(competition.type==='league'||competition.type==='cup')competition.status='completed';
   if(competition.type==='league')competition.standings=competition.standings.map((row,index)=>({...row,points:competition.standings.length-index,goalsFor:100-index,goalsAgainst:index}));
  }
  finishPromotionPlayoffs(f.store);
  const preview=f.store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  const duplicated=[...preview.movements];
  duplicated[1]={...duplicated[0]};
  const result=f.store.finalizeSeason({nextSeasonId:'duplicate-movement',movements:duplicated});
  assert.equal(result.ok,false);
  assert.equal(result.reason,'invalid-or-duplicate-club-movement');
  assert.equal(f.store.activeSeason.id,'test-season');
  assert.equal(f.store.activeSeason.status,'active');
  assert.equal(f.store.seasonHistory().length,1);
 }finally{f.cleanup();}
});

test('P27 match officiel : peut réessayer la finalisation si la validation du résultat échoue temporairement',()=>{
 const f=setup();
 try{
  const fixture=f.store.snapshot().competitions.find(item=>item.type==='league').fixtures[0];
  let saves=0;
  const manager=new RoomManager({competitionStore:f.store,resultStore:{save(){saves++;if(saves===1)throw new Error('temporary-result-store-rejection');}},roomTtlMs:1000,now:()=>50000});
  const roomState=manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id});
  const room=manager.rooms.get(roomState.id);
  room.score={blue:2,red:1};
  room.updatedAt=0;
  room.players.set('offline-test-player',{id:'offline-test-player',name:'Offline',team:'blue',role:'MID',isBot:false,connected:false,disconnectedAt:1,matchTimePlayedMs:0,stats:{passes:0,completedPasses:0,shots:0,tackles:0,goals:0,assists:0,saves:0,interceptions:0}});
  const record=f.store.recordFixtureResult.bind(f.store);
  let attempts=0;
  f.store.recordFixtureResult=(...args)=>{
   attempts++;
   if(attempts===1)return {ok:false,reason:'temporary-storage-rejection'};
   return record(...args);
  };
  room.phase='fulltime';
  manager.tick(0.05);
  assert.equal(room.result,null);
  assert.equal(room.finalizationError,'temporary-storage-rejection');
  assert.equal(manager.rooms.has(room.id),true);
  assert.equal(f.store.getFixture(fixture.id).status,'scheduled');
  manager.tick(0.05);
  assert.equal(room.result,null);
  assert.equal(f.store.getFixture(fixture.id).status,'completed');
  manager.tick(0.05);
  const result=room.result;
  assert.equal(result.competition.fixtureId,fixture.id);
  assert.deepEqual(result.competition.result,{home:2,away:1,finalizedAt:50000});
  assert.equal(f.store.getFixture(fixture.id).status,'completed');
  assert.equal(attempts,3);
  assert.equal(saves,2);
 }finally{f.cleanup();}
});


test('P27 compétitions : restaure le classement en mémoire si l’écriture du résultat échoue',()=>{
 const f=setup();try{
  const league=f.store.snapshot().competitions.find(c=>c.type==='league');
  const fixture=league.fixtures[0];
  const persist=f.store.persist.bind(f.store);
  f.store.persist=()=>{throw new Error('disk unavailable');};
  assert.throws(()=>f.store.recordFixtureResult(fixture.id,{roomId:'atomic-result-room',homeGoals:3,awayGoals:1}),/disk unavailable/);
  assert.equal(f.store.getFixture(fixture.id).status,'scheduled');
  assert.equal(f.store.snapshot().competitions.find(c=>c.id===league.id).standings.reduce((sum,row)=>sum+row.played,0),0);
  f.store.persist=persist;
  assert.equal(f.store.recordFixtureResult(fixture.id,{roomId:'atomic-result-room',homeGoals:3,awayGoals:1}).ok,true);
  assert.equal(f.store.getFixture(fixture.id).status,'completed');
 }finally{f.cleanup();}
});

test('P27 saisons : annule en mémoire les mouvements si la sauvegarde de transition échoue',()=>{
 const f=setup();try{
  for(const competition of f.store.activeSeason.competitions) competition.status='completed';
  finishPromotionPlayoffs(f.store);
  const preview=f.store.previewSeasonMovements();
  assert.equal(preview.ok,true);
  const before=[...f.store.clubs.values()].map(club=>[club.id,club.division,club.conference]);
  const persist=f.store.persist.bind(f.store);
  f.store.persist=()=>{throw new Error('disk unavailable');};
  assert.throws(()=>f.store.finalizeSeason({nextSeasonId:'atomic-next-season',movements:preview.movements,completedAt:2000}),/disk unavailable/);
  assert.equal(f.store.activeSeason.id,'test-season');
  assert.deepEqual([...f.store.clubs.values()].map(club=>[club.id,club.division,club.conference]),before);
  assert.equal(f.store.seasonHistory().length,1);
  f.store.persist=persist;
  assert.equal(f.store.finalizeSeason({nextSeasonId:'atomic-next-season',movements:preview.movements,completedAt:2000}).ok,true);
  assert.equal(f.store.activeSeason.id,'atomic-next-season');
 }finally{f.cleanup();}
});


test('P27 calendrier : refuse une fixture rattachée à une autre compétition',()=>{
 const f=setup();try{
  const league=f.store.snapshot().competitions.find(item=>item.type==='league');
  assert.equal(auditLeagueSchedule(league).ok,true);
  league.fixtures[0].competitionId='foreign-competition';
  const audit=auditLeagueSchedule(league);
  assert.equal(audit.ok,false);
  assert.equal(audit.reason,'fixture-competition-link-mismatch');
 }finally{f.cleanup();}
});

test('P27 calendrier : refuse un statut incohérent ou un résultat prématuré',()=>{
 const f=setup();try{
  const league=f.store.snapshot().competitions.find(item=>item.type==='league');
  league.fixtures[0].status='cancelled';
  assert.equal(auditLeagueSchedule(league).reason,'invalid-league-fixture-status');
  league.fixtures[0].status='scheduled';
  league.fixtures[0].result={home:1,away:0};
  assert.equal(auditLeagueSchedule(league).reason,'scheduled-fixture-has-result');
 }finally{f.cleanup();}
});


test('P27 championnat : recalcule le classement depuis les rencontres terminées',()=>{
 const f=setup();
 try {
  const league=f.store.activeSeason.competitions.find(item=>item.type==='league'&&item.division==='D4'&&item.conference==='A');
  const fixture=league.fixtures[0];
  fixture.status='completed';fixture.result={home:2,away:1};
  const home=league.standings.find(row=>row.id===fixture.homeClubId);
  const away=league.standings.find(row=>row.id===fixture.awayClubId);
  home.played++;home.wins++;home.goalsFor+=2;home.goalsAgainst++;home.points+=3;
  away.played++;away.losses++;away.goalsFor++;away.goalsAgainst+=2;
  assert.equal(auditLeagueSchedule(league).ok,true);
  home.points++;
  const mismatch=auditLeagueSchedule(league);
  assert.equal(mismatch.ok,false);
  assert.equal(mismatch.reason,'league-standings-fixture-mismatch');
  assert.equal(mismatch.field,'points');
 } finally {f.cleanup();}
});

test('P27 championnat : refuse un score terminé hors limites même si le classement est modifié',()=>{
 const f=setup();
 try {
  const league=f.store.activeSeason.competitions.find(item=>item.type==='league'&&item.division==='D4'&&item.conference==='A');
  const fixture=league.fixtures[0];
  fixture.status='completed';fixture.result={home:100,away:0};
  const home=league.standings.find(row=>row.id===fixture.homeClubId);
  const away=league.standings.find(row=>row.id===fixture.awayClubId);
  home.played++;home.wins++;home.goalsFor+=100;home.points+=3;
  away.played++;away.losses++;away.goalsAgainst+=100;
  const result=auditLeagueSchedule(league);
  assert.equal(result.ok,false);
  assert.equal(result.reason,'completed-fixture-result-invalid');
 } finally {f.cleanup();}
});


test('P27 calendrier : lie le statut terminé au calendrier complet et au champion du classement',()=>{
 const f=setup();
 try {
  const league=f.store.activeSeason.competitions.find(item=>item.type==='league'&&item.division==='D4'&&item.conference==='A');
  const fixture=league.fixtures[0];
  fixture.status='completed';fixture.result={home:1,away:0};
  const home=league.standings.find(row=>row.id===fixture.homeClubId);
  const away=league.standings.find(row=>row.id===fixture.awayClubId);
  home.played++;home.wins++;home.goalsFor++;home.points+=3;
  away.played++;away.losses++;away.goalsAgainst++;
  league.status='completed';league.championClubId=home.id;
  assert.equal(auditLeagueSchedule(league).reason,'league-completion-state-mismatch');
  league.status='active';league.championClubId=null;
  assert.equal(auditLeagueSchedule(league).ok,true);
  for(const item of league.fixtures) {
   if(item===fixture)continue;
   item.status='completed';item.result={home:0,away:0};
   const h=league.standings.find(row=>row.id===item.homeClubId);
   const v=league.standings.find(row=>row.id===item.awayClubId);
   h.played++;v.played++;h.draws++;v.draws++;h.points++;v.points++;
  }
  league.standings.sort((x,y)=>y.points-x.points||(y.goalsFor-y.goalsAgainst)-(x.goalsFor-x.goalsAgainst)||y.goalsFor-x.goalsFor||x.name.localeCompare(y.name));
  league.status='completed';league.championClubId=league.standings[0].id;
  assert.equal(auditLeagueSchedule(league).ok,true);
  league.championClubId=league.standings[1].id;
  assert.equal(auditLeagueSchedule(league).reason,'league-completion-state-mismatch');
 } finally {f.cleanup();}
});


test('P27 historique des compétitions : vérifie les bilans par groupe et détecte les statistiques altérées',()=>{
 const f=setup();try{
  const league=f.store.snapshot().competitions.find(item=>item.type==='league'&&item.division==='D1');
  const fixture=league.fixtures[0];
  assert.equal(f.store.recordFixtureResult(fixture.id,{roomId:'history-competition',homeGoals:3,awayGoals:1,finalizedAt:1500}).ok,true);
  const records=f.store.competitionHistoricalRecords();
  assert.equal(f.store.auditCompetitionHistoricalRecords(records).ok,true);
  const row=records.find(item=>item.competitionId===league.id);
  assert.equal(row.completedFixtures,1);
  const home=row.clubs.find(item=>item.clubId===fixture.homeClubId);
  assert.equal(home.matches,1);assert.equal(home.wins,1);assert.equal(home.goalsFor,3);
  const altered=records.map(item=>({...item,clubs:item.clubs.map(club=>({...club}))}));
  altered.find(item=>item.competitionId===league.id).clubs.find(item=>item.clubId===fixture.homeClubId).goalsFor++;
  assert.equal(f.store.auditCompetitionHistoricalRecords(altered).reason,'historical-competition-stat-mismatch');
  const restored=new JsonCompetitionStore(f.directory,{seasonId:'ignored'});
  assert.equal(restored.snapshot().competitionHistoryAudit.ok,true);
 }finally{f.cleanup();}
});

test('P27 confrontations directes : les bilans historiques restent cohérents après rechargement',()=>{
 const f=setup();try{
  const league=f.store.snapshot().competitions.find(item=>item.type==='league'&&item.division==='D1');
  const fixture=league.fixtures[0];
  assert.equal(f.store.recordFixtureResult(fixture.id,{roomId:'head-to-head-a',homeGoals:2,awayGoals:0,finalizedAt:1600}).ok,true);
  const restored=new JsonCompetitionStore(f.directory,{seasonId:'ignored'});
  const duel=restored.headToHead(fixture.homeClubId,fixture.awayClubId);
  assert.equal(duel.matches,1);assert.equal(duel.clubAWins+duel.clubBWins,1);
  assert.equal(duel.goalsA+duel.goalsB,2);
  assert.equal(restored.headToHead('unknown-club',fixture.homeClubId),null);
  assert.equal(restored.headToHead(fixture.awayClubId,fixture.homeClubId).matches,1);
 }finally{f.cleanup();}
});

test('P27 compétitions : une panne disque pendant le résultat annule aussi le classement avant reprise',()=>{
 const f=setup();try{
  const league=f.store.snapshot().competitions.find(c=>c.id==='test-season-league-D1');
  const fixture=league.fixtures[0];
  const before=f.store.snapshot().competitions.find(c=>c.id===league.id).standings;
  const persist=f.store.persist.bind(f.store);
  f.store.persist=()=>{throw new Error('DISK_FULL');};
  assert.throws(()=>f.store.recordFixtureResult(fixture.id,{roomId:'room-retry',homeGoals:2,awayGoals:1,finalizedAt:200}),/DISK_FULL/);
  assert.equal(f.store.getFixture(fixture.id).status,'scheduled');
  assert.deepEqual(f.store.snapshot().competitions.find(c=>c.id===league.id).standings,before);
  const restoredBeforeRetry=new JsonCompetitionStore(f.directory,{seasonId:'test-season'});
  assert.equal(restoredBeforeRetry.getFixture(fixture.id).status,'scheduled');
  f.store.persist=persist;
  const committed=f.store.recordFixtureResult(fixture.id,{roomId:'room-retry',homeGoals:2,awayGoals:1,finalizedAt:200});
  assert.equal(committed.ok,true);
  assert.equal(committed.duplicate,false);
  const duplicate=f.store.recordFixtureResult(fixture.id,{roomId:'room-retry',homeGoals:0,awayGoals:0,finalizedAt:300});
  assert.equal(duplicate.duplicate,true);
  const finalStore=new JsonCompetitionStore(f.directory,{seasonId:'test-season'});
  const finalLeague=finalStore.snapshot().competitions.find(c=>c.id===league.id);
  assert.equal(finalLeague.standings.reduce((sum,row)=>sum+row.played,0),2);
  assert.equal(finalStore.getFixture(fixture.id).result.finalizedAt,200);
 }finally{f.cleanup();}
});
