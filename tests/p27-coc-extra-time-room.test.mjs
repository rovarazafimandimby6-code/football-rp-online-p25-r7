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
