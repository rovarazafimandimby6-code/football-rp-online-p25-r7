import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {JsonCompetitionStore} from '../server/competition-store.js';
import {RoomManager} from '../server/room-manager.js';

test('P27 COC : le salon transmet séparément le score réglementaire et les buts de prolongation',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-coc-extra-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'coc-extra-test',now:()=>1000});
  const cup=store.activeSeason.competitions.find(item=>item.type==='cup');
  for(const [index,fixture] of cup.fixtures.filter(item=>item.stage==='group').entries())
   store.recordFixtureResult(fixture.id,{roomId:`group-${index}`,homeGoals:1,awayGoals:0,finalizedAt:2000+index});
  const knockout=store.activeSeason.competitions.find(item=>item.type==='cup').fixtures.find(item=>item.stage==='knockout'&&item.round===1);
  assert.equal(knockout.extraTimeEnabled,true);
  const manager=new RoomManager({competitionStore:store,now:()=>5000});
  const created=manager.create({blueClubId:knockout.homeClubId,redClubId:knockout.awayClubId,competitionFixtureId:knockout.id});
  const room=manager.rooms.get(created.id);
  assert.throws(()=>manager.create({blueClubId:knockout.homeClubId,redClubId:knockout.awayClubId,competitionFixtureId:knockout.id}),/COMPETITION_FIXTURE_ALREADY_ASSIGNED/);
  room.phase='fulltime';room.elapsedMs=320000;room.score={blue:2,red:1};
  room.events=[
   {type:'goal',team:'blue',period:1},
   {type:'goal',team:'red',period:2},
   {type:'goal',team:'blue',period:3}
  ];
  const result=manager.finalizeResult(room);
  assert.deepEqual(result.competition.result,{home:1,away:1,extraTime:{home:1,away:0},finalizedAt:5000});
  assert.equal(store.getFixture(knockout.id).status,'completed');
 } finally {rmSync(directory,{recursive:true,force:true});}
});


test('P27 COC : un match de groupe finalisé par le salon crédite le nul et les deux points du groupe',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-coc-group-room-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'coc-group-room-test',now:()=>7000});
  const cup=store.activeSeason.competitions.find(item=>item.type==='cup');
  const fixture=cup.fixtures.find(item=>item.stage==='group');
  const manager=new RoomManager({competitionStore:store,now:()=>8000});
  const created=manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id});
  const room=manager.rooms.get(created.id);
  room.phase='fulltime';room.elapsedMs=240000;room.score={blue:2,red:2};
  const result=manager.finalizeResult(room);
  assert.equal(result.competition.fixtureId,fixture.id);
  assert.deepEqual(result.competition.result,{home:2,away:2,finalizedAt:8000});
  const updated=store.getFixture(fixture.id);
  assert.equal(updated.status,'completed');
  const group=store.activeSeason.competitions.find(item=>item.type==='cup').groups.find(item=>item.id===fixture.groupId);
  assert.equal(group.standings.find(item=>item.id===fixture.homeClubId).points,1);
  assert.equal(group.standings.find(item=>item.id===fixture.awayClubId).points,1);
  assert.throws(()=>manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id}),/COMPETITION_FIXTURE_NOT_READY/);
 } finally {rmSync(directory,{recursive:true,force:true});}
});

test('P27 COC : une fixture avec salon terminé mais résultat non validé reste verrouillée',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-coc-room-lock-'));
 try {
  const store=new JsonCompetitionStore(directory,{seasonId:'coc-room-lock-test',now:()=>9000});
  const fixture=store.activeSeason.competitions.find(item=>item.type==='cup').fixtures[0];
  const manager=new RoomManager({competitionStore:store,now:()=>10000});
  const created=manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id});
  const room=manager.rooms.get(created.id);
  room.phase='fulltime';
  assert.throws(()=>manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id}),/COMPETITION_FIXTURE_ALREADY_ASSIGNED/);
  assert.equal(store.getFixture(fixture.id).status,'scheduled');
 } finally {rmSync(directory,{recursive:true,force:true});}
});
