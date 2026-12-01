import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAlternatingCompetitionCalendar, auditAlternatingCompetitionCalendar } from '../src/competition-calendar-scheduler.js';

const match=(id,homeClubId,awayClubId)=>({id,homeClubId,awayClubId});
test('P27 calendrier : alterne championnat et COC dans l’ordre des journées',()=>{
 const result=buildAlternatingCompetitionCalendar({
  leagueRounds:[{round:1,fixtures:[match('L1-A','A','B'),match('L1-C','C','D')]},{round:2,fixtures:[match('L2-A','A','C')]}],
  cupRounds:[{round:1,fixtures:[match('C1-E','E','F')]},{round:2,fixtures:[match('C2-G','G','H')]}]
 });
 assert.deepEqual(result.order,[
  {competitionType:'league',round:1},{competitionType:'cup',round:1},
  {competitionType:'league',round:2},{competitionType:'cup',round:2}
 ]);
 assert.equal(result.audit.ok,true);
 assert.equal(result.assignments.length,5);
});
test('P27 calendrier : décale les matchs qui se chevauchent et préserve le repos',()=>{
 const result=buildAlternatingCompetitionCalendar({
  leagueRounds:[{round:1,fixtures:[match('L1','A','B')]}],
  cupRounds:[{round:1,fixtures:[match('C1','A','C')]}],
  minimumRestSlots:1
 });
 const league=result.assignments.find(x=>x.fixtureId==='L1');
 const cup=result.assignments.find(x=>x.fixtureId==='C1');
 assert.ok(cup.slot-league.slot>1);
 assert.equal(result.audit.ok,true);
});
test('P27 calendrier : refuse les doublons et les rencontres invalides',()=>{
 assert.throws(()=>buildAlternatingCompetitionCalendar({leagueRounds:[{fixtures:[match('bad','A','A')]}]}),/INVALID_CALENDAR_FIXTURE/);
 assert.throws(()=>buildAlternatingCompetitionCalendar({minimumRestSlots:-1}),/INVALID_MINIMUM_REST_SLOTS/);
});
test('P27 calendrier : l’audit détecte deux matchs simultanés pour un même club',()=>{
 const result=auditAlternatingCompetitionCalendar({assignments:[
  {fixtureId:'one',competitionType:'league',slot:1,homeClubId:'A',awayClubId:'B'},
  {fixtureId:'two',competitionType:'cup',slot:1,homeClubId:'A',awayClubId:'C'}
 ]});
 assert.equal(result.ok,false);
 assert.equal(result.reason,'club-double-booked-in-slot');
});
