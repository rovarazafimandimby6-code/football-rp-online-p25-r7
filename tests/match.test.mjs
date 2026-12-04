import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchState } from '../src/match.js';

test('P27 : un match réglementaire dure quatre minutes de jeu au total', () => {
  const match = new MatchState();
  assert.equal(match.durationMinutes, 4);
  assert.equal(match.halfDuration, 120);
  assert.equal(match.halfDuration * 2, 240);
  assert.equal(match.halftimePauseSeconds, 15);
  assert.equal(match.formatClock(), '00:00');
});

test('P27 : la première mi-temps dure deux minutes et ouvre une pause réelle de 15 secondes', () => {
  const match = new MatchState();
  assert.equal(match.stepClock(119.5, 'blue'), null);
  assert.equal(match.formatClock(), '44:48');
  assert.equal(match.stepClock(0.5, 'red'), 'halftime');
  assert.equal(match.phase, 'halftime');
  assert.equal(match.phaseTimer, 15);
  assert.equal(match.elapsedMatchTime, 120);
});

test('P27 : la seconde mi-temps termine le match à quatre minutes de jeu cumulées', () => {
  const match = new MatchState();
  match.stepClock(120, 'blue');
  assert.equal(match.startSecondHalf(), true);
  assert.equal(match.period, 2);
  assert.equal(match.timeLeft, 120);
  assert.equal(match.formatClock(), '45:00');
  assert.equal(match.stepClock(120, 'red'), 'fulltime');
  assert.equal(match.phase, 'fulltime');
  assert.equal(match.formatClock(), '90:00');
});

test('les statistiques de possession restent bornées à 100 %', () => {
  const match = new MatchState();
  match.totalPossessionTime.blue = 30;
  match.totalPossessionTime.red = 20;
  const possession = match.getPossessionPercent();
  assert.equal(possession.blue + possession.red, 100);
  assert.equal(possession.blue, 60);
});

test('le chronomètre ignore les deltas invalides et comptabilise le temps écoulé', () => {
  const match = new MatchState();
  match.stepClock(Number.NaN, 'blue');
  assert.equal(match.timeLeft, 120);
  match.stepClock(5, 'blue');
  assert.equal(match.timeLeft, 115);
  assert.equal(match.elapsedMatchTime, 5);
  assert.equal(match.formatClock(), '01:52');
});

test('un but ne peut être enregistré que pendant le jeu et pour une équipe valide', () => {
  const match = new MatchState();
  assert.equal(match.recordGoal('green'), false);
  assert.equal(match.recordGoal('blue'), true);
  assert.equal(match.blueScore, 1);
  assert.equal(match.recordGoal('blue'), false);
  assert.equal(match.events.at(-1).type, 'goal');
});

test('le passage en seconde période est autorisé une seule fois après la mi-temps', () => {
  const match = new MatchState();
  assert.equal(match.startSecondHalf(), false);
  match.stepClock(120, null);
  assert.equal(match.phase, 'halftime');
  assert.equal(match.startSecondHalf(), true);
  assert.equal(match.startSecondHalf(), false);
  assert.equal(match.period, 2);
});

test('le journal de match conserve les événements les plus récents sans dépasser 80 entrées', () => {
  const match = new MatchState();
  for (let i = 0; i < 100; i++) match.recordEvent('test', 'blue', String(i));
  assert.equal(match.events.length, 80);
  assert.equal(match.events[0].detail, '20');
  assert.equal(match.events.at(-1).detail, '99');
});

test('le résultat final est indisponible avant le coup de sifflet final', () => {
  const match = new MatchState();
  assert.equal(match.getResult(), null);
  match.stepClock(120, null);
  match.startSecondHalf();
  match.stepClock(120, null);
  const result = match.getResult();
  assert.equal(result.winner, null);
  assert.equal(result.durationSeconds, 240);
});

test('le temps de jeu continue pendant une célébration sans dépasser 120 secondes par période', () => {
  const match = new MatchState();
  match.stepClock(119, 'blue');
  assert.equal(match.recordGoal('blue'), true);
  match.stepClock(1, 'blue');
  assert.equal(match.timeLeft, 0);
  assert.equal(match.phase, 'halftime');
  assert.equal(match.elapsedMatchTime, 120);
});

test('le chronomètre ne comptabilise pas de possession au-delà de la première période', () => {
  const match = new MatchState();
  match.stepClock(119.99, 'blue');
  match.stepClock(10, 'red');
  assert.equal(match.elapsedMatchTime, 120);
  assert.ok(Math.abs(match.totalPossessionTime.red - 0.01) < 1e-9);
  assert.equal(match.timeLeft, 0);
});

test('P27 : aucune préférence ne peut modifier la durée réglementaire fixe de quatre minutes', () => {
  const match = new MatchState();
  assert.equal(match.setDurationMinutes(3), false);
  assert.equal(match.setDurationMinutes(5), false);
  assert.equal(match.durationMinutes, 4);
  assert.equal(match.halfDuration, 120);
});

test('P27 : chaque match local reçoit un identifiant distinct et le conserve dans son résultat', async () => {
  const match = new MatchState(3);
  const firstId = match.matchId;
  assert.equal(typeof firstId, 'string');
  assert.ok(firstId.startsWith('local-'));
  match.phase = 'fulltime';
  const result = match.getResult();
  assert.equal(result.matchId, firstId);
  match.reset();
  assert.notEqual(match.matchId, firstId);
  assert.equal(match.getResult(), null);
});

test('P27 : un même identifiant de match local ne crédite pas deux fois les récompenses', async () => {
  const { CareerManager } = await import('../src/career-manager.js');
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  const career = new CareerManager({ storage, storageKey: 'p27-local-idempotence', initialCoins: 20 });
  const first = career.recordMatch({ matchId: 'local-match-unique', result: 'win', goals: 1 });
  const balance = career.wallet;
  const repeated = career.recordMatch({ matchId: 'local-match-unique', result: 'win', goals: 1 });
  assert.ok(first.experience > 0);
  assert.equal(repeated.duplicate, true);
  assert.equal(career.wallet, balance);
});


test('P27 : affiche le temps additionnel séparément après 45 et 90 minutes', () => {
  const match = new MatchState();
  match.period = 1;
  match.elapsedMatchTime = 133.34;
  assert.equal(match.formatClock(), '45+5:00');
  match.period = 2;
  match.elapsedMatchTime = 248;
  assert.equal(match.formatClock(), '90+3:00');
  match.period = 3;
  match.elapsedMatchTime = 280;
  assert.equal(match.formatClock(), '105:00');
  match.period = 4;
  match.elapsedMatchTime = 320;
  assert.equal(match.formatClock(), '120:00');
  match.elapsedMatchTime = 321.34;
  assert.equal(match.formatClock(), '120+0:30');
  match.period = 4;
  match.halftimeKind = 'extra-time-break';
  match.elapsedMatchTime = 286;
  assert.equal(match.formatClock(), '105+2:15');
});


test('COC knockout: a level score after regulation enters two 80-second extra-time halves', () => {
  const match = new MatchState({ extraTimeEnabled:true });
  match.blueScore = 1;
  match.redScore = 1;
  match.stepClock(120, 'blue');
  assert.equal(match.phase, 'halftime');
  assert.equal(match.startSecondHalf(), true);
  match.stepClock(120, 'red');
  assert.equal(match.phase, 'halftime');
  assert.equal(match.period, 3);
  assert.equal(match.timeLeft, 80);
  assert.equal(match.halftimeKind, 'extra-time-break');
  assert.equal(match.startSecondHalf(), true);
  assert.equal(match.period, 4);
  assert.equal(match.timeLeft, 80);
  match.stepClock(80, 'blue');
  assert.equal(match.phase, 'halftime');
  assert.equal(match.period, 4);
  assert.equal(match.startSecondHalf(), false);
  match.stepClock(80, 'red');
  assert.equal(match.phase, 'fulltime');
  const result = match.getResult();
  assert.equal(result.requiresPenaltyShootout, true);
  assert.equal(result.durationSeconds, 400);
  assert.equal(result.winner, null);
});

test('regular matches and COC ties after regulation keep their original duration and result rules', () => {
  const regular = new MatchState();
  regular.stepClock(120, 'blue'); regular.startSecondHalf(); regular.stepClock(120, 'red');
  assert.equal(regular.getResult().durationSeconds, 240);
  assert.equal(regular.getResult().requiresPenaltyShootout, false);
  const cup = new MatchState({ extraTimeEnabled:true });
  cup.blueScore = 1; cup.redScore = 0;
  cup.stepClock(120, 'blue'); cup.startSecondHalf(); cup.stepClock(120, 'red');
  assert.equal(cup.phase, 'fulltime');
  assert.equal(cup.getResult().winner, 'blue');
});
