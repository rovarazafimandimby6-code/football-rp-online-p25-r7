import test from 'node:test';
import assert from 'node:assert/strict';
import { buildP27ClubSponsorEvidence } from '../server/p27-sponsor-reputation.js';

test('P27 sponsoring club : agrège uniquement les résultats officiels de championnat', () => {
  const result = buildP27ClubSponsorEvidence({
    club:{id:'club-a',name:'Club A',division:'D2'},
    competitionRecords:[
      {seasonId:'S1',competitionId:'S1-D2',competitionType:'league',completedFixtures:20,clubs:[
        {clubId:'club-a',matches:10,wins:6,draws:2,losses:2,goalsFor:18,goalsAgainst:9}
      ]},
      {seasonId:'S1',competitionId:'S1-cup',competitionType:'cup',completedFixtures:4,clubs:[
        {clubId:'club-a',matches:3,wins:3,draws:0,losses:0,goalsFor:8,goalsAgainst:1}
      ]},
      {seasonId:'S2',competitionId:'S2-D2',competitionType:'league',completedFixtures:20,clubs:[
        {clubId:'club-a',matches:8,wins:4,draws:3,losses:1,goalsFor:12,goalsAgainst:7}
      ]}
    ]
  });
  assert.equal(result.ok,true);
  assert.equal(result.source,'server-finalized-official-league-results');
  assert.equal(result.metrics.matches,18);
  assert.equal(result.metrics.wins,10);
  assert.equal(result.metrics.draws,5);
  assert.equal(result.metrics.losses,3);
  assert.equal(result.metrics.winRate,0.5556);
  assert.equal(result.metrics.points,35);
  assert.equal(result.metrics.goalsFor,30);
  assert.equal(result.metrics.goalsAgainst,16);
  assert.equal(result.coverage.competitions,2);
  assert.equal(result.seasonHistory.length,2);
});

test('P27 sponsoring club : renvoie des métriques neutres si aucun championnat terminé', () => {
  const result = buildP27ClubSponsorEvidence({
    club:{id:'club-a',name:'Club A',division:'D5'},
    competitionRecords:[{seasonId:'S1',competitionId:'S1-cup',competitionType:'cup',completedFixtures:2,clubs:[]}]
  });
  assert.equal(result.ok,true);
  assert.equal(result.metrics.matches,0);
  assert.equal(result.metrics.winRate,null);
  assert.equal(result.coverage.competitions,0);
});

test('P27 sponsoring club : refuse une identité de club invalide', () => {
  assert.deepEqual(buildP27ClubSponsorEvidence({club:null}),{ok:false,reason:'club-required'});
});
