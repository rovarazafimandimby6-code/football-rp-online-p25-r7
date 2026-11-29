import test from 'node:test';
import assert from 'node:assert/strict';
import { buildP27Rankings } from '../src/p27-rankings.js';

function snapshot() {
  const groups = [
    ['D1',null,16],['D2',null,20],['D3',null,24],
    ['D4','A',16],['D4','B',16],
    ['D5','A',16],['D5','B',16],['D5','C',16],['D5','D',16]
  ];
  let sequence=0;
  const competitions=groups.map(([division,conference,count],groupIndex)=>{
    const members=Array.from({length:count},(_,index)=>({id:'club-'+sequence++,name:'Club '+(sequence)}));
    const standings=members.map((member,index)=>({
      id:member.id,name:member.name,played:3,wins:index===0?2:1,draws:0,losses:index===0?1:2,
      goalsFor:index===0?5:2,goalsAgainst:index===0?1:4,points:index===0?6:3
    }));
    return {id:'league-'+groupIndex,type:'league',division,conference,name:division+' '+(conference||'National'),
      matchFormat:'home-away',members,standings,fixtures:[{status:'completed'},{status:'scheduled'}]};
  });
  return {season:{id:'season-test'},competitions,scheduleAudit:{ok:true,fixtureCount:1892}};
}

test('P27 classements : valide les 156 clubs et trie les groupes de division',()=>{
  const result=buildP27Rankings(snapshot());
  assert.equal(result.ok,true);
  assert.equal(result.clubCount,156);
  assert.equal(result.groupCount,9);
  assert.deepEqual(result.groups.map(group=>group.division+ (group.conference||'')),
    ['D1','D2','D3','D4A','D4B','D5A','D5B','D5C','D5D']);
  assert.equal(result.completedFixtures,9);
});

test('P27 classements : ordonne les clubs par points, différence de buts et victoires',()=>{
  const data=snapshot();
  const league=data.competitions[0];
  league.standings[0].points=3;
  league.standings[0].goalsFor=9;
  league.standings[0].goalsAgainst=0;
  const result=buildP27Rankings(data,{division:'D1'});
  assert.equal(result.groupCount,1);
  assert.equal(result.groups[0].rows[0].id,league.standings[0].id);
  assert.equal(result.groups[0].rows[0].goalDifference,9);
  assert.equal(result.groups[0].rows[0].position,1);
});

test('P27 classements : filtre une conférence sans mélanger les divisions',()=>{
  const result=buildP27Rankings(snapshot(),{division:'D5',conference:'C'});
  assert.equal(result.groupCount,1);
  assert.equal(result.groups[0].division,'D5');
  assert.equal(result.groups[0].conference,'C');
});

test('P27 classements : refuse un calendrier non audité ou des clubs dupliqués',()=>{
  const invalidAudit=snapshot();
  invalidAudit.scheduleAudit.fixtureCount=1800;
  assert.equal(buildP27Rankings(invalidAudit).reason,'schedule-audit-failed');
  const duplicate=snapshot();
  duplicate.competitions[1].members[0].id=duplicate.competitions[0].members[0].id;
  assert.equal(buildP27Rankings(duplicate).reason,'club-membership-invalid');
});
