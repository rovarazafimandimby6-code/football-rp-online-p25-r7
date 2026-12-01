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


test('P27 COC : le vainqueur aux tirs au but reçoit une victoire dans le résultat et la carrière',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-coc-penalty-outcome-'));
 try{
  const store=new JsonCompetitionStore(directory,{seasonId:'coc-penalty-outcome-test',now:()=>12000});
  const cup=store.activeSeason.competitions.find(item=>item.type==='cup');
  for(const [index,fixture] of cup.fixtures.filter(item=>item.stage==='group').entries())
   store.recordFixtureResult(fixture.id,{roomId:`group-${index}`,homeGoals:1,awayGoals:0,finalizedAt:13000+index});
  const fixture=store.activeSeason.competitions.find(item=>item.type==='cup').fixtures.find(item=>item.stage==='knockout'&&item.round===1);
  const careerResults=[];
  const manager=new RoomManager({competitionStore:store,now:()=>14000,careerStore:{
   recordFinalizedMatch(accountId,playerId,input){careerResults.push({accountId,playerId,input});}
  }});
  const created=manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id});
  const room=manager.rooms.get(created.id);
  room.phase='fulltime';room.elapsedMs=320000;room.score={blue:2,red:2};
  room.events=[
   {type:'goal',team:'blue',period:1},{type:'goal',team:'red',period:1},
   {type:'goal',team:'blue',period:2},{type:'goal',team:'red',period:2}
  ];
  room.penaltyShootoutResult={blue:5,red:4};
  room.players.set('career-player',{
   id:'career-player',careerPlayerId:'FRP-123456',name:'Joueur test',team:'blue',role:'FWD',
   isBot:false,matchTimePlayedMs:60000,
   stats:{passes:0,completedPasses:0,shots:2,tackles:0,goals:0,assists:0,saves:0,interceptions:0}
  });
  const result=manager.finalizeResult(room);
  assert.equal(result.outcome,'blue');
  assert.deepEqual(result.penaltyShootout,{blue:5,red:4});
  assert.deepEqual(result.competition.result,{home:2,away:2,extraTime:{home:0,away:0},penalties:{home:5,away:4},finalizedAt:14000});
  assert.equal(careerResults.length,1);
  assert.equal(careerResults[0].input.result,'win');
  assert.equal(store.getFixture(fixture.id).status,'completed');
 }finally{rmSync(directory,{recursive:true,force:true});}
});


test('P27 COC : une séance à égalité ne clôture pas la fixture et reste réessayable',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-coc-invalid-pens-'));
 try{
  const store=new JsonCompetitionStore(directory,{seasonId:'coc-invalid-pens-test',now:()=>15000});
  const cup=store.activeSeason.competitions.find(item=>item.type==='cup');
  for(const [index,fixture] of cup.fixtures.filter(item=>item.stage==='group').entries())
   store.recordFixtureResult(fixture.id,{roomId:`group-${index}`,homeGoals:1,awayGoals:0,finalizedAt:15100+index});
  const fixture=store.activeSeason.competitions.find(item=>item.type==='cup').fixtures.find(item=>item.stage==='knockout'&&item.round===1);
  const manager=new RoomManager({competitionStore:store,now:()=>16000});
  const created=manager.create({blueClubId:fixture.homeClubId,redClubId:fixture.awayClubId,competitionFixtureId:fixture.id});
  const room=manager.rooms.get(created.id);
  room.phase='fulltime';room.elapsedMs=320000;room.score={blue:2,red:2};
  room.events=[
   {type:'goal',team:'blue',period:1},{type:'goal',team:'red',period:1},
   {type:'goal',team:'blue',period:3},{type:'goal',team:'red',period:3}
  ];
  room.penaltyShootoutResult={blue:5,red:5};
  assert.throws(()=>manager.finalizeResult(room),/coc-penalty-shootout-required/);
  assert.equal(room.result,null);
  assert.equal(store.getFixture(fixture.id).status,'scheduled');
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('P27 match : un score de tirs au but ne peut pas décider un match sans fixture COC',()=>{
 const directory=mkdtempSync(path.join(os.tmpdir(),'fpro-non-coc-pens-'));
 try{
  const store=new JsonCompetitionStore(directory,{seasonId:'non-coc-pens-test',now:()=>17000});
  const manager=new RoomManager({competitionStore:store,now:()=>18000});
  const created=manager.create({});
  const room=manager.rooms.get(created.id);
  room.phase='fulltime';room.elapsedMs=240000;room.score={blue:1,red:1};
  room.penaltyShootoutResult={blue:5,red:4};
  const result=manager.finalizeResult(room);
  assert.equal(result.outcome,'draw');
  assert.equal(Object.hasOwn(result,'penaltyShootout'),false);
 }finally{rmSync(directory,{recursive:true,force:true});}
});
