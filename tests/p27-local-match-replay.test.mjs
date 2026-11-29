import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalMatchReplay } from '../src/local-match-replay.js';

function fixture() {
  const player = {
    id: 'p1', isOnPitch: true, facing: 0,
    pos: { x: 0, y: 0, z: 0 },
    vel: { set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
  };
  const ball = {
    pos: { x: 0, y: 0.36, z: 0 },
    vel: { set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    syncVisual() { this.synced = true; },
  };
  return { game: { players: [player], ball }, player, ball };
}

test('P27 local replay : enregistre des images de jeu bornées en mémoire', () => {
  const replay = new LocalMatchReplay({ maxFrames: 3 });
  const { game } = fixture();
  for (let tick = 0; tick < 5; tick++) {
    game.players[0].pos.x = tick;
    assert.equal(replay.capture(game, tick * 50), true);
  }
  assert.equal(replay.frames.length, 3);
  assert.equal(replay.frames[0].players[0].x, 2);
});

test('P27 local replay : interpole les joueurs et le ballon pendant une lecture gelée', () => {
  const replay = new LocalMatchReplay();
  const { game, player, ball } = fixture();
  replay.capture(game, 0);
  player.pos.x = 10; player.pos.z = 4; player.facing = 1;
  ball.pos.x = 8; ball.pos.y = 1; ball.pos.z = 2;
  replay.capture(game, 100);
  assert.equal(replay.begin(game, 'goal', 100, 100), true);
  const finished = replay.render(game, 150);
  assert.equal(finished, false);
  assert.equal(player.pos.x, 5);
  assert.equal(player.pos.z, 2);
  assert.equal(ball.pos.x, 4);
  assert.ok(Math.abs(ball.pos.y - 0.68) < 1e-9);
  assert.equal(ball.owner, null);
  assert.equal(ball.synced, true);
  assert.equal(replay.render(game, 200), true);
  assert.equal(replay.finish().type, 'goal');
  assert.equal(replay.active, null);
});

test('P27 local replay : synchronise le delta des animations avec la vitesse de lecture', () => {
  const replay = new LocalMatchReplay();
  const { game } = fixture();
  replay.capture(game, 1_000);
  replay.players = undefined;
  replay.capture(game, 5_000);
  assert.equal(replay.begin(game, 'goal', 2_000, 5_000), true);
  assert.equal(replay.playbackDelta(0.02), 0.04);
  assert.equal(replay.playbackDelta(0), 0);
  replay.finish();
});

test('P27 local replay : gère les entrées et sorties de joueurs entre deux images', () => {
  const replay = new LocalMatchReplay();
  const { game } = fixture();
  const makePlayer = (id, onPitch, x) => ({
    id, isOnPitch: onPitch, facing: 0,
    pos: { x, y: 0, z: 0 },
    vel: { set(vx, vy, vz) { this.x = vx; this.y = vy; this.z = vz; } },
    visual: { root: { visible: true } },
  });
  const entrant = makePlayer('entrant', false, 5);
  const outgoing = makePlayer('outgoing', true, 10);
  game.players.push(entrant, outgoing);
  replay.capture(game, 0);

  entrant.isOnPitch = true;
  entrant.pos.x = 7;
  outgoing.isOnPitch = false;
  replay.capture(game, 100);

  assert.equal(replay.begin(game, 'important-chance', 100, 100), true);
  replay.render(game, 125);
  assert.equal(entrant.visual.root.visible, false, 'le remplaçant reste caché avant son entrée');
  assert.equal(outgoing.visual.root.visible, true, 'le sortant reste visible avant sa sortie');

  replay.render(game, 175);
  assert.equal(entrant.visual.root.visible, true, 'le remplaçant apparaît après la transition');
  assert.equal(outgoing.visual.root.visible, false, 'le sortant disparaît après la transition');
  replay.render(game, 200);
  replay.finish();
  assert.equal(entrant.visual.root.visible, true, 'la visibilité initiale est restaurée après le replay');
  assert.equal(outgoing.visual.root.visible, true, 'la visibilité initiale est restaurée après le replay');
});

test('P27 local replay : restaure le propriétaire du ballon après la lecture', () => {
  const replay = new LocalMatchReplay();
  const { game, player, ball } = fixture();
  ball.owner = player;
  replay.capture(game, 0);
  player.pos.x = 2;
  ball.pos.x = 3;
  replay.capture(game, 100);

  assert.equal(replay.begin(game, 'important-chance', 100, 100), true);
  assert.equal(replay.render(game, 150), false);
  assert.equal(ball.owner, null, 'le ballon est libre pendant la restitution');
  assert.equal(replay.render(game, 200), true);
  replay.finish();
  assert.equal(ball.owner, player, 'la possession initiale est restaurée à la reprise');
});

test('P27 local replay : restaure la rotation visuelle du ballon à la reprise', () => {
  const replay = new LocalMatchReplay();
  const { game, ball } = fixture();
  const quaternion = {
    x: 0, y: 0, z: 0, w: 1,
    clone() { return { x: this.x, y: this.y, z: this.z, w: this.w }; },
    copy(value) { this.x = value.x; this.y = value.y; this.z = value.z; this.w = value.w; return this; },
  };
  ball.mesh = { quaternion };
  let syncedWith = null;
  ball.syncVisual = (dt) => { syncedWith = dt; };
  replay.capture(game, 0);
  ball.pos.x = 2;
  replay.capture(game, 100);

  assert.equal(replay.begin(game, 'important-chance', 100, 100), true);
  quaternion.x = 0.5;
  quaternion.y = 0.25;
  replay.finish();

  assert.equal(quaternion.x, 0);
  assert.equal(quaternion.y, 0);
  assert.equal(quaternion.z, 0);
  assert.equal(quaternion.w, 1);
  assert.equal(syncedWith, 0, 'la position et l’ombre du ballon sont resynchronisées sans rotation supplémentaire');
});

test('P27 local replay : restaure les animations et poses visuelles après lecture', () => {
  const replay = new LocalMatchReplay();
  const { game, player } = fixture();
  const transform = () => {
    const vector = (x, y, z) => ({
      x, y, z,
      clone() { return { x: this.x, y: this.y, z: this.z }; },
      copy(value) { this.x = value.x; this.y = value.y; this.z = value.z; return this; },
    });
    return { position: vector(1, 2, 3), rotation: vector(0.1, 0.2, 0.3), scale: vector(1, 1, 1) };
  };
  player.animState = 'shoot';
  player.animTimer = 0.24;
  player.stridePhase = 1.2;
  player.dribblePhase = 2.3;
  player.previousVisualSpeed = 4.5;
  player.visual = { root: { ...transform(), visible: true }, body: transform() };
  replay.capture(game, 0);
  player.pos.x = 2;
  replay.capture(game, 100);

  assert.equal(replay.begin(game, 'important-chance', 100, 100), true);
  player.animState = 'idle';
  player.animTimer = 0;
  player.stridePhase = 9;
  player.dribblePhase = 8;
  player.previousVisualSpeed = 7;
  player.visual.root.position.x = 99;
  player.visual.root.rotation.y = 99;
  player.visual.body.rotation.x = 99;
  replay.render(game, 150);
  replay.finish();

  assert.equal(player.animState, 'shoot');
  assert.equal(player.animTimer, 0.24);
  assert.equal(player.stridePhase, 1.2);
  assert.equal(player.dribblePhase, 2.3);
  assert.equal(player.previousVisualSpeed, 4.5);
  assert.equal(player.visual.root.position.x, 1);
  assert.equal(player.visual.root.rotation.y, 0.2);
  assert.equal(player.visual.body.rotation.x, 0.1);
});

test('P27 local replay : regroupe les événements du même tir et laisse le temps au but de rebond', () => {
  const replay = new LocalMatchReplay({ groupingWindowMs: 900 });
  assert.equal(replay.noteOpportunity('woodwork', 'p1:1200', 1_000), true);
  replay.noteOpportunity('exceptional-save', 'p1:1200', 1_500);
  assert.equal(replay.takePending(2_399), null);
  const pending = replay.takePending(2_400);
  assert.equal(pending.type, 'exceptional-save');
  assert.deepEqual(pending.events.map(event => event.type), ['woodwork', 'exceptional-save']);
  assert.equal(replay.takePending(3_500), null);
});

test('P27 local replay : les doublons et événements au-delà de la limite ne prolongent pas le regroupement', () => {
  const replay = new LocalMatchReplay({ groupingWindowMs: 900, maxEventsPerGroup: 2 });
  assert.equal(replay.noteOpportunity('woodwork', 'shot-1', 1_000), true);
  assert.equal(replay.noteOpportunity('woodwork', 'shot-1', 1_700), false);
  assert.equal(replay.noteOpportunity('exceptional-save', 'shot-1', 1_800), true);
  assert.equal(replay.noteOpportunity('goal-line-clearance', 'shot-1', 2_500), false);
  assert.equal(replay.pending[0].lastEventAt, 1_800);
  assert.equal(replay.takePending(2_699), null);
  const ready = replay.takePending(2_700);
  assert.deepEqual(ready.events.map(event => event.type), ['woodwork', 'exceptional-save']);
});

test('P27 local replay : une nouvelle frappe ne supprime pas le groupe précédent', () => {
  const replay = new LocalMatchReplay({ groupingWindowMs: 900 });
  replay.noteOpportunity('woodwork', 'shot-1', 1_000);
  replay.noteOpportunity('one-on-one-miss', 'shot-2', 1_700);

  const first = replay.takePending(1_900);
  assert.equal(first.type, 'woodwork');
  assert.deepEqual(first.events.map(event => event.type), ['woodwork']);

  const second = replay.takePending(2_600);
  assert.equal(second.type, 'important-chance');
  assert.deepEqual(second.events.map(event => event.type), ['one-on-one-miss']);
  assert.equal(replay.takePending(3_000), null);
});

test('P27 local replay : preserves queued opportunities across begin and finish', () => {
  const replay = new LocalMatchReplay({ groupingWindowMs: 900 });
  const { game } = fixture();
  replay.noteOpportunity('woodwork', 'shot-1', 1_000);
  replay.noteOpportunity('one-on-one-miss', 'shot-2', 1_100);
  const first = replay.takePending(2_000);
  assert.equal(first.events[0].type, 'woodwork');
  assert.equal(replay.pending.length, 1);
  assert.equal(replay.begin(game, first.type, 3_500, 2_000, first.events), true);
  assert.equal(replay.pending.length, 1);
  replay.render(game, 5_500);
  replay.finish();
  assert.equal(replay.pending.length, 1);
  assert.ok(replay.frames.length > 0, 'frames remain buffered for the queued replay');
  const second = replay.takePending(5_600);
  assert.equal(second.events[0].type, 'one-on-one-miss');
  // Live play resumes between replays, so new frames must be captured before the next playback.
  game.players[0].pos.x = 3;
  replay.capture(game, 5_550);
  game.players[0].pos.x = 4;
  replay.capture(game, 5_575);
  assert.equal(replay.begin(game, second.type, 3_500, 5_600, second.events), true);
  assert.ok(replay.active.frames.length > 1, 'the next replay has captured movement frames');
});

test('P27 local replay : a goal clears pending chance replays', () => {
  const replay = new LocalMatchReplay();
  replay.noteOpportunity('woodwork', 'shot-1', 1_000);
  const { game } = fixture();
  assert.equal(replay.begin(game, 'goal', 4_000, 1_100), true);
  assert.equal(replay.pending.length, 0);
});

test('P27 local replay : limite la mémoire des groupes et des événements en rafale', () => {
  const replay = new LocalMatchReplay({ maxPendingGroups: 2, maxEventsPerGroup: 2 });
  replay.noteOpportunity('woodwork', 'shot-a', 100);
  replay.noteOpportunity('exceptional-save', 'shot-a', 120);
  replay.noteOpportunity('one-on-one-miss', 'shot-a', 130);
  assert.equal(replay.pending[0].events.length, 2);
  replay.noteOpportunity('woodwork', 'shot-b', 200);
  replay.noteOpportunity('one-on-one-miss', 'shot-c', 300);
  assert.deepEqual(replay.pending.map(group => group.shotKey), ['shot-b', 'shot-c']);
});

test('P27 local replay : ne sort pas un replay en concurrence pendant la lecture', () => {
  const replay = new LocalMatchReplay({ groupingWindowMs: 0 });
  const { game } = fixture();
  replay.noteOpportunity('woodwork', 'shot-a', 100);
  const pending = replay.takePending(100);
  assert.ok(pending);
  assert.equal(replay.begin(game, pending.type, 300, 100, pending.events), true);
  replay.noteOpportunity('one-on-one-miss', 'shot-b', 110);
  assert.equal(replay.takePending(500), null);
});

test('P27 local replay : garde le type sauvetage sur la ligne et lui donne la priorité de classification', () => {
  const replay = new LocalMatchReplay({ groupingWindowMs: 900 });
  replay.noteOpportunity('one-on-one-miss', 'shot-line', 1_000);
  replay.noteOpportunity('goal-line-clearance', 'shot-line', 1_200);
  const pending = replay.takePending(2_100);
  assert.equal(pending.type, 'goal-line-clearance');
  assert.deepEqual(pending.events.map(event => event.type), ['one-on-one-miss', 'goal-line-clearance']);
});

test('P27 local replay : les autres tirs en attente survivent au début et à la fin du replay', () => {
  const replay = new LocalMatchReplay({ groupingWindowMs: 900 });
  const { game } = fixture();
  replay.noteOpportunity('woodwork', 'shot-active', 1_000);
  replay.noteOpportunity('one-on-one-miss', 'shot-next', 1_100);

  // Le groupe courant est retiré de la file avant le lancement ; seul le suivant reste en attente.
  const current = replay.takePending(2_000);
  assert.equal(current.type, 'woodwork');
  assert.equal(replay.pending.length, 1);
  assert.equal(replay.begin(game, current.type, 3_500, 2_000, current.events), true);
  assert.equal(replay.pending.length, 1);
  replay.finish();
  assert.equal(replay.pending.length, 1);
  const queued = replay.takePending(2_100);
  assert.equal(queued.type, 'important-chance');
  assert.deepEqual(queued.events.map(event => event.type), ['one-on-one-miss']);
});

test('P27 local replay : conserve des limites mémoire sûres si les options sont invalides', () => {
  const replay = new LocalMatchReplay({
    maxFrames: Number.NaN,
    groupingWindowMs: Number.POSITIVE_INFINITY,
    maxPendingGroups: Number.NaN,
    maxEventsPerGroup: Number.NaN,
  });
  const { game } = fixture();
  for (let tick = 0; tick < 305; tick++) replay.capture(game, tick * 50);
  assert.equal(replay.maxFrames, 300);
  assert.equal(replay.frames.length, 300);
  assert.equal(replay.groupingWindowMs, 900);

  for (let shot = 0; shot < 14; shot++) {
    replay.noteOpportunity('woodwork', `shot-${shot}`, 20_000 + shot);
  }
  assert.equal(replay.maxPendingGroups, 12);
  assert.equal(replay.pending.length, 12);

  const bounded = new LocalMatchReplay({ maxEventsPerGroup: -5 });
  for (let event = 0; event < 20; event++) {
    bounded.noteOpportunity(`event-${event}`, 'one-shot', 30_000 + event);
  }
  assert.equal(bounded.maxEventsPerGroup, 1);
  assert.equal(bounded.pending[0].events.length, 1);
});
