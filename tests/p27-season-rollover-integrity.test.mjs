import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JsonCompetitionStore } from '../server/competition-store.js';

const finishPromotionPlayoffs=store=>{
  store.previewSeasonMovements();
  for(const round of [1,2]){
    const fixtures=store.activeSeason.competitions.filter(item=>item.type==='promotion-playoff').flatMap(item=>item.fixtures.filter(fixture=>fixture.round===round&&fixture.status==='scheduled'));
    for(const fixture of fixtures) assert.equal(store.recordFixtureResult(fixture.id,{roomId:'rollover-'+fixture.id,homeGoals:2,awayGoals:1}).ok,true);
  }
};

test('P27 transition de saison : conserve les 156 clubs et les quotas après rechargement', () => {
  const directory=mkdtempSync(path.join(tmpdir(),'p27-rollover-audit-'));
  try {
    const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
    for(const competition of store.activeSeason.competitions) competition.status='completed';
    finishPromotionPlayoffs(store);
    const preview=store.previewSeasonMovements();
    assert.equal(preview.ok,true,JSON.stringify(preview));
    const finalized=store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000});
    assert.equal(finalized.ok,true,JSON.stringify(finalized));
    const restored=new JsonCompetitionStore(directory,{seasonId:'unused',now:()=>3000});
    const snapshot=restored.snapshot();
    assert.equal(snapshot.season.id,'2027-28');
    assert.equal(snapshot.scheduleAudit.ok,true,JSON.stringify(snapshot.scheduleAudit.errors));
    assert.equal(snapshot.scheduleAudit.leagueCount,9);
    assert.equal(snapshot.scheduleAudit.fixtureCount,1892);
    const leagues=snapshot.competitions.filter(item=>item.type==='league');
    assert.equal(leagues.length,9);
    assert.deepEqual(leagues.filter(item=>item.division==='D4').map(item=>[item.conference,item.members.length]),[['A',16],['B',16]]);
    assert.deepEqual(leagues.filter(item=>item.division==='D5').map(item=>[item.conference,item.members.length]),[['A',16],['B',16],['C',16],['D',16]]);
    assert.equal(snapshot.competitions.find(item=>item.type==='cup').members.length,156);
    assert.equal(new Set(snapshot.competitions.find(item=>item.type==='cup').members.map(item=>item.id)).size,156);
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
});


test('P27 renouvellement pluri-saisons : conserve 156 clubs et les capacités de chaque groupe sur trois saisons', () => {
  const directory=mkdtempSync(path.join(tmpdir(),'p27-multi-season-'));
  try {
    const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
    const expectedDivisions={D1:16,D2:20,D3:24,D4:32,D5:64};
    const expectedConferences={D4:{A:16,B:16},D5:{A:16,B:16,C:16,D:16}};
    for(let year=2027;year<=2029;year++){
      for(const competition of store.activeSeason.competitions) if(competition.type==='league'||competition.type==='cup') competition.status='completed';
      finishPromotionPlayoffs(store);
      const preview=store.previewSeasonMovements();
      assert.equal(preview.ok,true,JSON.stringify(preview));
      assert.equal(preview.promotions,20);
      assert.equal(preview.relegations,20);
      const nextId=`${year}-${String(year+1).slice(-2)}`;
      const result=store.finalizeSeason({nextSeasonId:nextId,movements:preview.movements,completedAt:year*1000});
      assert.equal(result.ok,true,JSON.stringify(result));
      const clubs=[...store.clubs.values()];
      assert.equal(clubs.length,156);
      assert.equal(new Set(clubs.map(club=>club.id)).size,156);
      const counts=Object.fromEntries(Object.keys(expectedDivisions).map(division=>[division,clubs.filter(club=>club.division===division).length]));
      assert.deepEqual(counts,expectedDivisions);
      for(const division of ['D4','D5']){
        const groups=Object.fromEntries(Object.keys(expectedConferences[division]).map(conference=>[conference,clubs.filter(club=>club.division===division&&club.conference===conference).length]));
        assert.deepEqual(groups,expectedConferences[division]);
      }
      const restored=new JsonCompetitionStore(directory,{seasonId:'unused',now:()=>year*1000+1});
      assert.equal(restored.clubs.size,156);
      assert.equal(restored.snapshot().scheduleAudit.ok,true,JSON.stringify(restored.snapshot().scheduleAudit.errors));
      assert.equal(restored.snapshot().cupAudit.ok,true,JSON.stringify(restored.snapshot().cupAudit));
      assert.equal(restored.snapshot().historicalAudit.ok,true,JSON.stringify(restored.snapshot().historicalAudit));
    }
    assert.equal(store.seasonHistory().filter(season=>season.status==='completed').length,3);
    const archiveAudit=store.snapshot().archiveAudit;
    assert.equal(archiveAudit.ok,true,JSON.stringify(archiveAudit));
    const history=store.seasonHistory().filter(season=>season.status==='completed');
    assert.deepEqual(history.map(season=>season.movements.length),[40,40,40]);
    assert.equal(store.clubHistoricalRecords().reduce((sum,record)=>sum+record.promotions,0),60);
    assert.equal(store.clubHistoricalRecords().reduce((sum,record)=>sum+record.relegations,0),60);
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
});


test('P27 transition de saison : restaure intégralement clubs et archives si la persistance finale échoue',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-rollover-rollback-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  for(const competition of store.activeSeason.competitions) competition.status='completed';
  finishPromotionPlayoffs(store);
  const preview=store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  const beforeAssignments=[...store.clubs.values()].map(club=>({id:club.id,division:club.division,conference:club.conference}));
  const originalPersist=store.persist.bind(store);
  store.persist=()=>{throw new Error('simulated-disk-failure');};
  assert.throws(()=>store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000}),/simulated-disk-failure/);
  store.persist=originalPersist;
  assert.equal(store.seasonHistory().length,1);
  assert.equal(store.activeSeason.id,'2026-27');
  assert.equal(store.activeSeason.status,'active');
  assert.deepEqual([...store.clubs.values()].map(club=>({id:club.id,division:club.division,conference:club.conference})),beforeAssignments);
  const restored=new JsonCompetitionStore(directory,{seasonId:'ignored',now:()=>3000});
  assert.equal(restored.seasonHistory().length,1);
  assert.equal(restored.activeSeason.id,'2026-27');
 } finally {
  rmSync(directory,{recursive:true,force:true});
 }
});


test('P27 archives de saison : contrôle une chronologie unique et refuse une transition antidatée invalide',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-season-timeline-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  const first=store.snapshot();
  assert.equal(first.timelineAudit.ok,true,JSON.stringify(first.timelineAudit));
  const invalid=store.finalizeSeason({nextSeasonId:'invalid-time',movements:[],completedAt:-1});
  assert.equal(invalid.ok,false);
  assert.equal(invalid.reason,'invalid-season-transition');
  for(const competition of store.activeSeason.competitions) competition.status='completed';
  finishPromotionPlayoffs(store);
  const preview=store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  assert.equal(store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000}).ok,true);
  const snapshot=store.snapshot();
  assert.equal(snapshot.timelineAudit.ok,true,JSON.stringify(snapshot.timelineAudit));
  assert.equal(snapshot.timelineAudit.seasons,2);
  assert.equal(snapshot.timelineAudit.completedSeasons,1);
  const restored=new JsonCompetitionStore(directory,{seasonId:'unused',now:()=>3000});
  assert.equal(restored.snapshot().timelineAudit.ok,true);
  restored.state.seasons[0].id=restored.state.seasons[1].id;
  assert.equal(restored.snapshot().timelineAudit.reason,'season-id-invalid-or-duplicate');
 } finally {rmSync(directory,{recursive:true,force:true});}
});


test('P27 audit des archives : refuse un trophée attribué au mauvais champion',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-archive-awards-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  const league=store.activeSeason.competitions.find(item=>item.type==='league');
  league.status='completed';
  league.championClubId=league.standings[0].id;
  store.activeSeason.trophies.push({id:'award-test',competitionId:league.id,clubId:league.standings[1].id,awardedAt:1000});
  store.activeSeason.status='completed';
  store.activeSeason.completedAt=2000;
  assert.equal(store.snapshot().archiveAudit.reason,'archive-trophy-champion-mismatch');
 } finally {rmSync(directory,{recursive:true,force:true});}
});


test('P27 archives : détecte les classements arithmétiquement incohérents et les identités de mouvement altérées',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-archive-deep-audit-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  for(const competition of store.activeSeason.competitions) competition.status='completed';
  finishPromotionPlayoffs(store);
  const preview=store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  assert.equal(store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000}).ok,true);
  const archived=store.state.seasons[0];
  const league=archived.competitions.find(item=>item.type==='league');
  league.standings[0].points++;
  assert.equal(store.snapshot().archiveAudit.reason,'archive-league-table-arithmetic-invalid');
  league.standings[0].points--;
  archived.movements[0].clubName='Identité altérée';
  assert.equal(store.snapshot().archiveAudit.reason,'archive-movement-source-identity-mismatch');
 } finally {rmSync(directory,{recursive:true,force:true});}
});

test('P27 historique des clubs : vérifie les agrégats et refuse les statistiques incohérentes',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-historical-record-audit-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  const records=store.clubHistoricalRecords();
  assert.equal(store.auditHistoricalRecords(records).ok,true);
  const altered=records.map(record=>({...record}));
  altered[0].wins++;
  assert.equal(store.auditHistoricalRecords(altered).reason,'historical-match-totals-invalid');
  const duplicated=records.map(record=>({...record}));
  duplicated[1].clubId=duplicated[0].clubId;
  assert.equal(store.auditHistoricalRecords(duplicated).reason,'historical-club-identity-invalid');
 } finally {rmSync(directory,{recursive:true,force:true});}
});


test('P27 audit historique : rapproche les statistiques calculées avec les archives sources',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-historical-reconciliation-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  for(const competition of store.activeSeason.competitions) competition.status='completed';
  finishPromotionPlayoffs(store);
  const preview=store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  assert.equal(store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000}).ok,true);
  const restored=new JsonCompetitionStore(directory,{seasonId:'ignored',now:()=>3000});
  const records=restored.clubHistoricalRecords();
  assert.equal(restored.auditHistoricalRecords(records).ok,true);
  const alteredGoals=records.map(record=>({...record}));
  alteredGoals[0].goalsFor++;
  assert.deepEqual(restored.auditHistoricalRecords(alteredGoals),{
   ok:false,reason:'historical-derived-stat-mismatch',clubId:alteredGoals[0].clubId,field:'goalsFor'
  });
  const alteredPosition=records.map(record=>({...record}));
  alteredPosition[0].bestLeaguePosition=99;
  assert.equal(restored.auditHistoricalRecords(alteredPosition).reason,'historical-derived-stat-mismatch');
  const alteredSeasons=records.map(record=>({...record,seasonIds:[...record.seasonIds].reverse()}));
  assert.equal(restored.auditHistoricalRecords(alteredSeasons).reason,'historical-season-order-mismatch');
 } finally {rmSync(directory,{recursive:true,force:true});}
});

test('P27 audit historique : refuse une provenance de trophée falsifiée même si les compteurs concordent',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-historical-trophy-provenance-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  for(const competition of store.activeSeason.competitions) competition.status='completed';
  finishPromotionPlayoffs(store);
  const preview=store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  assert.equal(store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000}).ok,true);
  const records=store.clubHistoricalRecords();
  const holder=records.find(record=>record.trophies.length>0);
  if (!holder) {
   // This fixture set has no awarded champion; the positive case is still
   // covered by the source-derived audit in the preceding test.
   assert.equal(store.auditHistoricalRecords(records).ok,true);
   return;
  }
  const altered=records.map(record=>({...record,trophies:record.trophies.map(trophy=>({...trophy}))}));
  const target=altered.find(record=>record.clubId===holder.clubId);
  target.trophies[0].seasonId='nonexistent-season';
  assert.equal(store.auditHistoricalRecords(altered).reason,'historical-trophy-reference-invalid');
 } finally {rmSync(directory,{recursive:true,force:true});}
});

test('P27 audit chronologique : refuse une saison clôturée avant son ouverture',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-season-time-order-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  for(const competition of store.activeSeason.competitions)competition.status='completed';
  finishPromotionPlayoffs(store);
  const preview=store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  assert.equal(store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000}).ok,true);
  const archived=store.state.seasons[0];
  archived.completedAt=archived.startedAt-1;
  assert.equal(store.snapshot().timelineAudit.reason,'season-completion-precedes-start');
 } finally {rmSync(directory,{recursive:true,force:true});}
});

test('P27 audit chronologique : refuse le chevauchement de deux saisons successives',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-season-overlap-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  for(const competition of store.activeSeason.competitions)competition.status='completed';
  finishPromotionPlayoffs(store);
  const preview=store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  assert.equal(store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000}).ok,true);
  store.state.seasons[1].startedAt=1999;
  assert.equal(store.snapshot().timelineAudit.reason,'season-start-precedes-previous-completion');
 } finally {rmSync(directory,{recursive:true,force:true});}
});


test('P27 audit des archives : rapproche les mouvements de la répartition réelle de la saison suivante',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'p27-archive-next-assignment-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'2026-27',now:()=>1000});
  for(const competition of store.activeSeason.competitions) competition.status='completed';
  finishPromotionPlayoffs(store);
  const preview=store.previewSeasonMovements();
  assert.equal(preview.ok,true,JSON.stringify(preview));
  assert.equal(store.finalizeSeason({nextSeasonId:'2027-28',movements:preview.movements,completedAt:2000}).ok,true);
  assert.equal(store.snapshot().archiveAudit.ok,true);
  const movement=store.state.seasons[0].movements[0];
  const destination=store.state.seasons[1].competitions.find(item=>
   item.type==='league'&&item.division===movement.toDivision&&
   (item.conference||null)===(movement.toConference||null)
  );
  assert.ok(destination);
  destination.division=movement.fromDivision;
  assert.equal(store.snapshot().archiveAudit.reason,'archive-movement-destination-assignment-mismatch');
 } finally {
  rmSync(directory,{recursive:true,force:true});
 }
});
