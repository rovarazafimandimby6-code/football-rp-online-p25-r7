import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/room-manager.js';
import { applyPlayerAction, stepRoomSimulation } from '../server/simulation.js';

function startedRoom(now = 10_000) {
  let clock = now;
  const manager = new RoomManager({ now: () => clock, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const players = [];
  for (let i = 0; i < 6; i++) players.push(manager.join(room.id, { displayName: `P${i}` }));
  return { manager, room, players, advance(ms) { clock += ms; manager.tick(0.05); }, now: () => clock };
}

test('simulation autoritaire : les joueurs avancent uniquement selon leurs entrées serveur', () => {
  const ctx = startedRoom();
  const p = ctx.players[0];
  const before = ctx.manager.get(ctx.room.id).players.find(x => x.id === p.playerId).x;
  ctx.manager.submitInput(ctx.room.id, p.token, { x: 1, z: 0, sequence: 1 });
  ctx.advance(50);
  const after = ctx.manager.get(ctx.room.id).players.find(x => x.id === p.playerId).x;
  assert.ok(after > before);
});

test('simulation autoritaire : le ballon est attaché au porteur et une frappe le libère', () => {
  const ctx = startedRoom();
  const p = ctx.players[0];
  const room = ctx.manager.rooms.get(ctx.room.id);
  room.ball.ownerId = p.playerId;
  const result = ctx.manager.submitInput(ctx.room.id, p.token, { x: 1, z: 0, action: 'shoot', sequence: 1 });
  assert.equal(result.actionAccepted, true);
  assert.equal(room.ball.ownerId, null);
  assert.ok(room.ball.vx > 0);
  assert.equal(ctx.manager.get(ctx.room.id).events.at(-1).type, 'shoot');
});

test('simulation autoritaire : tacle proche et orienté récupère le ballon', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const [a, b] = ctx.players;
  const pa = room.players.get(a.playerId), pb = room.players.get(b.playerId);
  pa.x = 0; pa.z = 0; pa.facing = Math.PI / 2;
  pb.x = 1.2; pb.z = 0;
  room.ball.ownerId = pb.id;
  const result = ctx.manager.submitInput(ctx.room.id, a.token, { x: 1, z: 0, action: 'tackle', sequence: 1 });
  assert.equal(result.actionAccepted, true);
  assert.equal(room.ball.ownerId, pa.id);
});

test('simulation autoritaire : but validé, score incrémenté et ballon replacé', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  room.ball.x = 27.9; room.ball.y = 0.36; room.ball.z = 0;
  room.ball.vx = 10; room.ball.vy = 0; room.ball.vz = 0;
  stepRoomSimulation(room, 0.05);
  assert.equal(room.score.blue, 1);
  assert.equal(room.ball.x, 0);
  assert.equal(room.events.at(-1).type, 'goal');
});

test('simulation autoritaire : les limites du terrain empêchent les joueurs de sortir', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const p = room.players.get(ctx.players[0].playerId);
  p.input = { x: 1, z: 1, sprint: true };
  p.x = 27.19; p.z = 16.19;
  stepRoomSimulation(room, 0.05);
  assert.ok(p.x <= 27.2 && p.z <= 16.2);
});

test('P27 : le serveur ouvre une pause de 15 secondes puis inverse les côtés', () => {
  const ctx = startedRoom(1_000);
  const room = ctx.manager.rooms.get(ctx.room.id);
  const before = room.players.get(ctx.players[0].playerId).x;
  ctx.advance(120_000);
  assert.equal(room.phase, 'halftime');
  assert.equal(room.period, 1);
  ctx.advance(15_001);
  assert.equal(room.phase, 'playing');
  assert.equal(room.period, 2);
  assert.equal(room.attackDirection.blue, -1);
  assert.equal(room.players.get(ctx.players[0].playerId).x, -before);
});

test('sécurité des snapshots : aucune donnée de jeton ou de présence interne ne fuit', () => {
  const ctx = startedRoom();
  const state = ctx.manager.get(ctx.room.id);
  const p = state.players[0];
  for (const forbidden of ['token', 'input', 'lastInputSequence', 'lastSeen', 'disconnectedAt', 'lastActionAt']) {
    assert.equal(forbidden in p, false);
  }
});

test('actions : un joueur sans possession ne peut pas déclencher un tir', () => {
  const ctx = startedRoom();
  const p = ctx.players[0];
  const result = ctx.manager.submitInput(ctx.room.id, p.token, { x: 0, z: 0, action: 'shoot', sequence: 1 });
  assert.equal(result.accepted, true);
  assert.equal(result.actionAccepted, false);
  assert.equal(ctx.manager.get(ctx.room.id).ball.ownerId, null);
});

test('P27 : les quatre minutes de jeu se terminent exactement au plafond, hors pause', () => {
  const ctx = startedRoom(5_000);
  ctx.advance(120_000);
  assert.equal(ctx.manager.get(ctx.room.id).phase, 'halftime');
  ctx.advance(15_000);
  ctx.advance(119_999);
  assert.equal(ctx.manager.get(ctx.room.id).phase, 'playing');
  assert.equal(ctx.manager.get(ctx.room.id).elapsedMs, 239_999);
  ctx.advance(1);
  assert.equal(ctx.manager.get(ctx.room.id).phase, 'fulltime');
  assert.equal(ctx.manager.get(ctx.room.id).elapsedMs, 240_000);
});


test('P27 occasions : un tir sur un montant rebondit et émet un événement de poteau', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  room.ball.x = 27.6; room.ball.y = 0.36; room.ball.z = 3.1;
  room.ball.vx = 10; room.ball.vy = 0; room.ball.vz = 0;
  room.ball.lastShotPlayerId = ctx.players[0].playerId;
  room.ball.lastShotTeam = 'blue';
  room.ball.lastShotAt = room.elapsedMs;
  stepRoomSimulation(room, 0.05);
  assert.equal(room.score.blue, 0);
  assert.ok(room.ball.vx < 0, 'le ballon doit repartir vers le terrain');
  const event = room.events.find(item => item.type === 'goalpost');
  assert.ok(event);
  assert.equal(event.shooterId, ctx.players[0].playerId);
});

test('P27 occasions : un tir sous la barre transversale rebondit sans être compté comme but', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  room.ball.x = 27.6; room.ball.y = 2.1; room.ball.z = 0;
  room.ball.vx = 10; room.ball.vy = 0; room.ball.vz = 0;
  room.ball.lastShotPlayerId = ctx.players[0].playerId;
  room.ball.lastShotTeam = 'blue';
  room.ball.lastShotAt = room.elapsedMs;
  stepRoomSimulation(room, 0.05);
  assert.equal(room.score.blue, 0);
  assert.ok(room.ball.vx < 0, 'le ballon doit repartir vers le terrain');
  assert.ok(room.ball.vy < 0, 'le ballon doit retomber après la barre');
  const event = room.events.find(item => item.type === 'crossbar');
  assert.ok(event);
  assert.equal(event.shooterId, ctx.players[0].playerId);
});


test('P27 occasions : le face-à-face manqué est reconnu dans le sens d’attaque opposé', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const shooter = [...room.players.values()].find(player => player.team === 'red');
  shooter.x = -20; shooter.z = 0;
  room.ball = {
    x: -28.8, y: 0.36, z: 5, vx: -10, vy: 0, vz: 0,
    ownerId: null, lastTouchPlayerId: shooter.id, lastTouchTeam: 'red',
    lastShotPlayerId: shooter.id, lastShotTeam: 'red', lastShotAt: room.elapsedMs,
  };
  stepRoomSimulation(room, 0.05);
  const event = room.events.find(item => item.type === 'one-on-one-miss');
  assert.ok(event);
  assert.equal(event.shooterId, shooter.id);
});
test('P27 remises en jeu : les joueurs se replacent selon le type de reprise', () => {
  for (const restart of [
    { type: 'throw-in', team: 'blue', x: 8, z: 16 },
    { type: 'corner', team: 'blue', x: 27, z: 16 },
    { type: 'goal-kick', team: 'blue', x: -23, z: 0 },
    { type: 'penalty', team: 'blue', x: 17, z: 0 },
  ]) {
    const ctx = startedRoom();
    const room = ctx.manager.rooms.get(ctx.room.id);
    const blue = [...room.players.values()].filter(player => player.team === 'blue' && player.isOnPitch !== false);
    const red = [...room.players.values()].filter(player => player.team === 'red' && player.isOnPitch !== false);
    blue.forEach((player, index) => {
      player.slot = index;
      player.role = ['GK', 'DEF', 'MID', 'FWD', 'MID'][index] || 'MID';
      player.x = 0; player.z = 0;
    });
    red.forEach((player, index) => {
      player.slot = index;
      player.role = ['GK', 'DEF', 'MID', 'FWD', 'MID'][index] || 'MID';
      player.x = 0; player.z = 0;
    });
    room.stoppageRestart = { ...restart };
    room.stoppageMs = 50;
    stepRoomSimulation(room, 0.05);
    assert.equal(room.stoppageRestart.status, 'ready');
    assert.ok(blue.some(player => player.id !== room.stoppageRestart.takerId && (Math.abs(player.x) > 0.5 || Math.abs(player.z) > 0.5)),
      `${restart.type}: les coéquipiers doivent se replacer`);
    assert.ok(red.some(player => Math.abs(player.x) > 0.5 || Math.abs(player.z) > 0.5),
      `${restart.type}: les adversaires doivent se replacer`);
    assert.equal(room.ball.ownerId, room.stoppageRestart.takerId);
    for (const keeper of [...blue, ...red].filter(player => player.role === 'GK')) {
      const expectedX = keeper.id === room.stoppageRestart.takerId
        ? (restart.type === 'goal-kick' ? -23 : keeper.x)
        : -(keeper.team === 'blue' ? 1 : -1) * 26.2;
      assert.ok(Math.abs(keeper.x - expectedX) < 0.001,
        `${restart.type}: le gardien doit rester près de son but ou tirer le six mètres`);
    }
    if (restart.type === 'corner') {
      for (const player of [...blue, ...red].filter(player =>
        player.role !== 'GK' && player.id !== room.stoppageRestart.takerId
      )) {
        const expectedFacing = Math.atan2(
          room.stoppageRestart.x - player.x,
          room.stoppageRestart.z - player.z
        );
        const angleError = Math.atan2(
          Math.sin(player.facing - expectedFacing),
          Math.cos(player.facing - expectedFacing)
        );
        assert.ok(Math.abs(angleError) < 0.001,
          'corner: les joueurs de champ doivent regarder le point de corner');
      }
    }
    if (restart.type === 'throw-in' || restart.type === 'goal-kick') {
      for (const player of [...blue, ...red].filter(player =>
        player.role !== 'GK' && player.id !== room.stoppageRestart.takerId
      )) {
        const isRestartTeam = player.team === restart.team;
        const expectedFacing = restart.type === 'throw-in'
          ? isRestartTeam
            ? (Math.sign(room.stoppageRestart.z) > 0 ? Math.PI : 0)
            : Math.atan2(room.stoppageRestart.x - player.x, room.stoppageRestart.z - player.z)
          : isRestartTeam
            ? (room.attackDirection?.[player.team] || (player.team === 'blue' ? 1 : -1)) * Math.PI / 2
            : Math.atan2(room.stoppageRestart.x - player.x, room.stoppageRestart.z - player.z);
        const angleError = Math.atan2(
          Math.sin(player.facing - expectedFacing),
          Math.cos(player.facing - expectedFacing)
        );
        assert.ok(Math.abs(angleError) < 0.001,
          `${restart.type}: orientation des joueurs de champ incorrecte pour ${player.team}`);
      }
      const taker = room.players.get(room.stoppageRestart.takerId);
      const expectedTakerFacing = restart.type === 'throw-in'
        ? (Math.sign(room.stoppageRestart.z) > 0 ? Math.PI : 0)
        : (room.attackDirection?.[restart.team] || (restart.team === 'blue' ? 1 : -1)) * Math.PI / 2;
      const takerAngleError = Math.atan2(
        Math.sin(taker.facing - expectedTakerFacing),
        Math.cos(taker.facing - expectedTakerFacing)
      );
      assert.ok(Math.abs(takerAngleError) < 0.001,
        `${restart.type}: le tireur doit être orienté dans le sens de la remise`);
    }
  }
});


test('P27 corners et six mètres : la reprise dédiée accepte une frappe et conserve sa gestuelle', () => {
  for (const restart of [
    { type: 'corner', team: 'blue', x: 27.2, z: 16.2, expectedSpeed: 14 },
    { type: 'goal-kick', team: 'red', x: -23, z: 0, expectedSpeed: 16 },
  ]) {
    const ctx = startedRoom();
    const room = ctx.manager.rooms.get(ctx.room.id);
    const taker = [...room.players.values()].find(player => player.team === restart.team);
    room.stoppageRestart = { ...restart, status: 'ready', takerId: taker.id };
    room.ball.ownerId = taker.id;
    const actionAt = 2_000;
    assert.equal(applyPlayerAction(room, taker, 'shoot', actionAt), true,
      `${restart.type}: la frappe de reprise doit être acceptée`);
    assert.equal(room.stoppageRestart.status, 'taken');
    assert.equal(room.stoppageRestart.action, 'shoot');
    assert.deepEqual(room.events.slice(-2).map(event => event.type), ['restart-taken', 'shoot']);
    assert.equal(room.events.at(-2).restartType, restart.type);
    assert.equal(room.events.at(-2).at, room.events.at(-1).at);
    assert.ok(Math.abs(Math.hypot(room.ball.vx, room.ball.vz) - restart.expectedSpeed) < 0.001,
      `${restart.type}: la vitesse de reprise doit être spécifique`);
  }
});

test('P27 touche : le tireur doit effectuer une passe et la reprise garde son événement dédié', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const taker = [...room.players.values()].find(player => player.team === 'blue');
  taker.facing = Math.PI;
  room.stoppageRestart = {
    type: 'throw-in', team: 'blue', status: 'ready', takerId: taker.id,
    x: 8, z: 15.9,
  };
  room.ball.ownerId = taker.id;

  const lastActionAtBeforeRejectedShot = taker.lastActionAt;
  assert.equal(applyPlayerAction(room, taker, 'shoot', 1_000), false,
    'une touche ne peut pas être exécutée par une frappe');
  assert.equal(taker.lastActionAt, lastActionAtBeforeRejectedShot,
    'une tentative refusée ne doit pas consommer le délai anti-répétition');
  assert.equal(applyPlayerAction(room, taker, 'pass', 1_000), true,
    'le lancer de touche doit être accepté comme une passe');
  assert.deepEqual(room.events.slice(-2).map(event => event.type), ['restart-taken', 'pass']);
  assert.equal(room.events.at(-2).restartType, 'throw-in');
  assert.equal(room.events.at(-2).at, room.events.at(-1).at);
});


test('P27 reprise : un appel de passe pendant un arrêt de jeu ne crée pas un événement de match', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const player = ctx.players[0];
  room.stoppageMs = 700;
  const result = ctx.manager.submitInput(ctx.room.id, player.token, {
    x: 0, z: 0, callForPass: true, sequence: 1
  });
  assert.equal(result.accepted, true);
  assert.equal(room.players.get(player.playerId).callForPassUntil, 0);
  assert.equal(room.events.some(event =>
    event.type === 'call-for-pass' && event.playerId === player.playerId
  ), false);
});


test('P27 reprise : le pipeline réseau refuse aussi le tacle adverse avant le coup de pied', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const takerJoin = ctx.players[0];
  const opponentJoin = ctx.players[1];
  const taker = room.players.get(takerJoin.playerId);
  const opponent = room.players.get(opponentJoin.playerId);
  taker.x = 0; taker.z = 0;
  opponent.x = 1.2; opponent.z = 0;
  opponent.facing = -Math.PI / 2;
  room.stoppageRestart = {
    type: 'goal-kick', team: taker.team, status: 'ready', takerId: taker.id, x: 0, z: 0
  };
  room.ball.ownerId = taker.id;
  const previousActionAt = opponent.lastActionAt;
  const result = ctx.manager.submitInput(ctx.room.id, opponentJoin.token, {
    x: -1, z: 0, action: 'tackle', sequence: 1
  });
  assert.equal(result.accepted, true);
  assert.equal(result.actionAccepted, false);
  assert.equal(room.ball.ownerId, taker.id);
  assert.equal(opponent.lastActionAt, previousActionAt);
  assert.equal(opponent.stats.tackles, 0);
});


test('P27 reprise prête : le mouvement reste bloqué mais la direction de passe est conservée', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const takerJoin = ctx.players[0];
  const taker = room.players.get(takerJoin.playerId);
  taker.x = 4;
  taker.z = 3;
  room.stoppageMs = 0;
  room.stoppageRestart = {
    type: 'corner', team: taker.team, status: 'ready', takerId: taker.id, x: 4, z: 3
  };
  room.ball = {
    ...room.ball, x: 4, y: 0.36, z: 3, vx: 0, vy: 0, vz: 0, ownerId: taker.id
  };

  const before = { x: taker.x, z: taker.z };
  const aim = ctx.manager.submitInput(ctx.room.id, takerJoin.token, {
    x: 1, z: 0, sequence: 1
  });
  assert.equal(aim.accepted, true);
  ctx.advance(50);
  assert.deepEqual({ x: taker.x, z: taker.z }, before,
    'le tireur ne doit pas se déplacer pendant la préparation');
  assert.ok(Math.abs(taker.facing - Math.PI / 2) < 0.001,
    'la direction choisie pour la remise doit rester disponible');

  const action = ctx.manager.submitInput(ctx.room.id, takerJoin.token, {
    x: 0, z: 0, action: 'pass', sequence: 2
  });
  assert.equal(action.actionAccepted, true);
  assert.equal(room.stoppageRestart.status, 'taken');
  assert.ok(room.ball.vx > 13.9,
    'la passe doit partir dans la direction choisie, sans déplacement préalable du tireur');
});


test('P27 pause de but : un appel de passe ne traverse pas la célébration', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const player = ctx.players[0];
  room.goalPauseMs = 1_200;
  const result = ctx.manager.submitInput(ctx.room.id, player.token, {
    x: 0, z: 0, callForPass: true, sequence: 1
  });
  assert.equal(result.accepted, true);
  assert.equal(room.players.get(player.playerId).callForPassUntil, 0);
  assert.equal(room.events.some(event =>
    event.type === 'call-for-pass' && event.playerId === player.playerId
  ), false);
});


test('P27 reprise en ligne : le tireur remet le ballon en jeu puis la simulation avance sa trajectoire', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const join = ctx.players[0];
  const taker = room.players.get(join.playerId);
  taker.x = 4;
  taker.z = 3;
  taker.facing = Math.PI / 2;
  room.stoppageMs = 0;
  room.stoppageRestart = {
    type: 'corner', team: taker.team, status: 'ready', takerId: taker.id, x: 4, z: 3
  };
  room.ball = {
    ...room.ball, x: 4, y: 0.36, z: 3, vx: 0, vy: 0, vz: 0, ownerId: taker.id
  };

  const action = ctx.manager.submitInput(ctx.room.id, join.token, {
    x: 0, z: 0, action: 'pass', sequence: 1
  });
  assert.equal(action.actionAccepted, true);
  assert.equal(room.stoppageRestart.status, 'taken');
  assert.equal(room.ball.ownerId, null);
  assert.equal(room.events.at(-2).type, 'restart-taken');
  assert.equal(room.events.at(-1).type, 'pass');

  assert.ok(room.ball.vx > 13.9);
  assert.equal(room.stoppageRestart.status, 'taken');
});


test('P27 touche : un tir refusé ne consomme pas le délai et ne génère pas de remise', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const join = ctx.players[0];
  const taker = room.players.get(join.playerId);
  taker.x = 0;
  taker.z = 16;
  room.stoppageMs = 0;
  room.stoppageRestart = {
    type: 'throw-in', team: taker.team, status: 'ready', takerId: taker.id, x: 0, z: 16
  };
  room.ball = {
    ...room.ball, x: 0, y: 0.36, z: 16, vx: 0, vy: 0, vz: 0, ownerId: taker.id
  };

  const refused = ctx.manager.submitInput(ctx.room.id, join.token, {
    x: 0, z: 0, action: 'shoot', sequence: 1
  });
  assert.equal(refused.actionAccepted, false);
  assert.equal(taker.lastActionAt, 0);
  assert.equal(room.stoppageRestart.status, 'ready');
  assert.equal(room.events.some(event => event.type === 'restart-taken'), false);

  const accepted = ctx.manager.submitInput(ctx.room.id, join.token, {
    x: 0, z: 0, action: 'pass', sequence: 2
  });
  assert.equal(accepted.actionAccepted, true);
  assert.equal(room.stoppageRestart.status, 'taken');
  assert.equal(room.events.filter(event => event.type === 'restart-taken').length, 1);
});


test('P27 tactique après reprise : un partenaire bot attaque le point de réception de la première passe', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const passer = [...room.players.values()].find(player => player.team === 'blue' && player.isBot);
  const receiver = [...room.players.values()].find(player => player.team === 'blue' && player.isBot && player.id !== passer.id);
  const opponent = [...room.players.values()].find(player => player.team === 'red' && player.isBot);
  assert.ok(passer && receiver && opponent);
  passer.x = -8; passer.z = 0;
  receiver.x = -2; receiver.z = 5;
  opponent.x = 7; opponent.z = 5;
  room.ball = {
    x: 0, y: 0.8, z: 0, vx: 8, vy: 0, vz: 2,
    ownerId: null, lastTouchTeam: 'blue', pendingPasserId: passer.id,
  };
  room.stoppageRestart = { type: 'corner', team: 'blue', status: 'taken', takerId: passer.id };
  ctx.manager.updateBots(room);
  const projectedX = room.ball.x + room.ball.vx * 0.16;
  const projectedZ = room.ball.z + room.ball.vz * 0.16;
  const towardReceive = (receiver.input.x * (projectedX - receiver.x)) +
    (receiver.input.z * (projectedZ - receiver.z));
  assert.ok(towardReceive > 0, 'le partenaire le mieux placé doit attaquer la trajectoire de réception');
});

test('P27 tactique après reprise : un défenseur bot adverse presse la trajectoire de réception', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const passer = [...room.players.values()].find(player => player.team === 'blue' && player.isBot);
  const blueMate = [...room.players.values()].find(player => player.team === 'blue' && player.isBot && player.id !== passer.id);
  const defenders = [...room.players.values()].filter(player => player.team === 'red' && player.isBot);
  assert.ok(passer && blueMate && defenders.length >= 2);
  passer.x = -8; passer.z = 0;
  blueMate.x = -4; blueMate.z = 4;
  defenders.forEach((player, index) => {
    player.x = index === 0 ? 6 : 12;
    player.z = index === 0 ? 4 : -4;
  });
  room.ball = {
    x: 0, y: 0.8, z: 0, vx: 8, vy: 0, vz: 2,
    ownerId: null, lastTouchTeam: 'blue', pendingPasserId: passer.id,
  };
  room.stoppageRestart = { type: 'throw-in', team: 'blue', status: 'taken', takerId: passer.id };
  ctx.manager.updateBots(room);
  const defender = defenders[0];
  const projectedX = room.ball.x + room.ball.vx * 0.16;
  const projectedZ = room.ball.z + room.ball.vz * 0.16;
  const towardReceive = defender.input.x * (projectedX - defender.x) +
    defender.input.z * (projectedZ - defender.z);
  assert.ok(towardReceive > 0, 'le défenseur le plus proche doit fermer la trajectoire de passe');
});


test('P27 synchronisation réseau : la transition ready vers taken et les événements de passe sont diffusés', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const taker = room.players.get(ctx.players[0].playerId);
  room.stoppageRestart = {
    type: 'corner', team: taker.team, status: 'ready',
    takerId: taker.id, x: 27.2, z: 16.2,
  };
  room.ball = {
    ...room.ball, x: 27.2, y: 0.36, z: 16.2,
    vx: 0, vy: 0, vz: 0, ownerId: taker.id,
  };
  const before = ctx.manager.get(room.id);
  assert.equal(before.stoppageRestart.status, 'ready');
  const beforeCursor = before.eventCursor;
  const beforeSequence = before.sequence;

  assert.equal(applyPlayerAction(room, taker, 'pass', ctx.now()), true);
  const afterAction = ctx.manager.get(room.id);
  assert.equal(afterAction.stoppageRestart.status, 'taken');
  assert.equal(afterAction.stoppageRestart.action, 'pass');
  assert.equal(afterAction.ball.pendingPasserId, taker.id);
  assert.ok(afterAction.ball.vx > 0);

  ctx.advance(50);
  const delta = ctx.manager.getDelta(room.id, {
    afterSequence: beforeSequence,
    afterEventId: beforeCursor,
  });
  assert.ok(delta.changed);
  assert.equal(delta.state.stoppageRestart.status, 'taken');
  assert.ok(delta.events.some(event => event.type === 'restart-taken'));
  assert.ok(delta.events.some(event => event.type === 'pass'));
});


test('P27 trajectoire de reprise : le placement anticipe la retombée réelle d’une passe lobée', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const passer = [...room.players.values()].find(player =>
    player.team === 'blue' && player.isBot && player.isOnPitch !== false
  );
  const mates = [...room.players.values()].filter(player =>
    player.team === 'blue' && player.isBot && player.isOnPitch !== false &&
    player.id !== passer.id && (player.connected || player.aiControlled)
  );
  assert.ok(passer && mates.length >= 1);
  passer.x = -10; passer.z = -8;
  for (const player of room.players.values()) {
    if (player.team === 'blue' && player.id !== passer.id && !mates.some(mate => mate.id === player.id)) {
      player.role = 'GK';
    }
  }
  mates.forEach((player, index) => {
    player.role = 'MID';
    player.x = -6 + index * 5;
    player.z = -8 + index * 7;
  });
  room.ball = {
    x: 0, y: 1.8, z: 0, vx: 12, vy: 4.2, vz: 3,
    ownerId: null, lastTouchTeam: 'blue', pendingPasserId: passer.id,
  };
  room.stoppageRestart = { type: 'corner', team: 'blue', status: 'taken', takerId: passer.id };

  const flight = Math.min(0.55, (4.2 + Math.sqrt(4.2 ** 2 + 48 * (1.8 - 0.36))) / 24);
  const drag = -Math.log(0.84);
  const travel = (1 - Math.exp(-drag * flight)) / drag;
  const landing = { x: 12 * travel, z: 3 * travel };
  ctx.manager.updateBots(room);

  const nearestMate = mates.slice().sort((a, b) =>
    Math.hypot(a.x - landing.x, a.z - landing.z) -
    Math.hypot(b.x - landing.x, b.z - landing.z)
  )[0];
  const towardLanding = nearestMate.input.x * (landing.x - nearestMate.x) +
    nearestMate.input.z * (landing.z - nearestMate.z);
  assert.ok(flight > 0.3 && flight < 0.6, 'la durée de vol doit suivre la parabole du ballon');
  assert.ok(towardLanding > 0, 'le partenaire le mieux placé doit anticiper la retombée');
});


test('P27 défense après reprise : le défenseur de champ est prioritaire sur un attaquant proche', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const passer = [...room.players.values()].find(player => player.team === 'blue');
  const redPlayers = [...room.players.values()].filter(player => player.team === 'red');
  assert.ok(passer && redPlayers.length >= 2);
  const defender = redPlayers[0];
  const forward = redPlayers[1];
  defender.role = 'DEF';
  defender.isBot = false; defender.aiControlled = true; defender.connected = false;
  forward.role = 'FWD';
  forward.isBot = false; forward.aiControlled = true; forward.connected = false;
  redPlayers.slice(2).forEach(player => { player.role = 'GK'; });
  defender.x = -1.2; defender.z = 0;
  forward.x = 1; forward.z = 0;
  passer.x = -8; passer.z = 0;
  room.ball = {
    x: 0, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0,
    ownerId: null, lastTouchTeam: 'blue', pendingPasserId: passer.id,
  };
  room.stoppageRestart = { type: 'goal-kick', team: 'blue', status: 'taken', takerId: passer.id };

  ctx.manager.updateBots(room);

  assert.ok(defender.input.x > 0,
    'le défenseur de champ doit fermer le point de réception même si l’attaquant est légèrement plus proche');
});

test('P27 soutien après reprise : le gardien ne devient pas la cible de réception prioritaire', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const passer = [...room.players.values()].find(player => player.team === 'blue' && player.isBot);
  const keeper = [...room.players.values()].find(player => player.team === 'blue' && player.role === 'GK');
  const outfield = [...room.players.values()].find(player =>
    player.team === 'blue' && player.id !== passer?.id && player.role !== 'GK' && player.isBot
  );
  assert.ok(passer && keeper && outfield);
  passer.x = -8; passer.z = 0;
  keeper.x = 0.1; keeper.z = 0;
  outfield.x = 1.4; outfield.z = 0;
  room.ball = {
    x: 0, y: 0.36, z: 0, vx: 0, vy: 0, vz: 0,
    ownerId: null, lastTouchTeam: 'blue', pendingPasserId: passer.id,
  };
  room.stoppageRestart = { type: 'corner', team: 'blue', status: 'taken', takerId: passer.id };

  ctx.manager.updateBots(room);

  assert.ok(Math.hypot(outfield.input.x, outfield.input.z) > 0,
    'le joueur de champ doit proposer la réception plutôt que le gardien');
});


test('P27 première touche : un ballon lent est amorti et produit un événement de contrôle', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const receiver = room.players.get(ctx.players[0].playerId);
  for (const player of room.players.values()) {
    player.input = { x: 0, z: 0, sprint: false };
    if (player.id !== receiver.id) { player.x = 20; player.z = 12; }
  }
  receiver.x = 0.55; receiver.z = 0; receiver.facing = -Math.PI / 2;
  room.ball = {
    x: 0, y: 0.36, z: 0, vx: 2, vy: 0, vz: 0,
    ownerId: null, lastTouchTeam: 'red', pendingPasserId: null,
  };
  stepRoomSimulation(room, 0.05);
  assert.equal(room.ball.ownerId, receiver.id);
  assert.ok(Math.abs(room.ball.vx) < 0.25, 'la première touche doit amortir le ballon lent');
  const touch = room.events.find(event => event.type === 'first-touch');
  assert.ok(touch);
  assert.equal(touch.playerId, receiver.id);
  assert.ok(touch.quality > 0.7);
});

test('P27 récupération au tacle : l’historique de possession est actualisé et la passe en cours annulée', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const [a, b] = ctx.players;
  const tackler = room.players.get(a.playerId);
  const carrier = room.players.get(b.playerId);
  tackler.x = 0; tackler.z = 0; tackler.facing = Math.PI / 2;
  carrier.x = 1.2; carrier.z = 0;
  room.ball.ownerId = carrier.id;
  room.ball.lastTouchPlayerId = carrier.id;
  room.ball.lastTouchTeam = carrier.team;
  room.ball.pendingPasserId = carrier.id;
  const result = ctx.manager.submitInput(ctx.room.id, a.token, {
    x: 1, z: 0, action: 'tackle', sequence: 1,
  });
  assert.equal(result.actionAccepted, true);
  assert.equal(room.ball.ownerId, tackler.id);
  assert.equal(room.ball.lastTouchPlayerId, tackler.id);
  assert.equal(room.ball.lastTouchTeam, tackler.team);
  assert.equal(room.ball.previousTouchPlayerId, carrier.id);
  assert.equal(room.ball.pendingPasserId, null);
  const event = room.events.find(item => item.type === 'tackle');
  assert.equal(event.opponentId, carrier.id);
});

test('P27 joueurs du système : un tacle réussi est ajouté aux statistiques du bot', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const carrier = room.players.get(ctx.players[0].playerId);
  const bot = [...room.players.values()].find(player =>
    player.team !== carrier.team && player.isBot && player.role !== 'GK'
  );
  assert.ok(bot);
  carrier.x = 0; carrier.z = 0;
  bot.x = -1.1; bot.z = 0;
  room.ball.ownerId = carrier.id;
  room.ball.lastTouchPlayerId = carrier.id;
  room.ball.lastTouchTeam = carrier.team;
  bot.stats.tackles = 0;
  ctx.manager.updateBots(room);
  assert.equal(room.ball.ownerId, bot.id);
  assert.equal(bot.stats.tackles, 1);
});


test('P27 possession après tacle : le changement de porteur est diffusé avec sa cause', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const [a, b] = ctx.players;
  const tackler = room.players.get(a.playerId);
  const carrier = room.players.get(b.playerId);
  tackler.x = 0; tackler.z = 0; tackler.facing = Math.PI / 2;
  carrier.x = 1.2; carrier.z = 0;
  room.ball.ownerId = carrier.id;
  room.ball.lastTouchPlayerId = carrier.id;
  room.ball.lastTouchTeam = carrier.team;
  assert.equal(ctx.manager.submitInput(ctx.room.id, a.token, {
    x: 1, z: 0, action: 'tackle', sequence: 1,
  }).actionAccepted, true);
  const possession = room.events.find(event =>
    event.type === 'possession' && event.reason === 'tackle'
  );
  assert.ok(possession);
  assert.equal(possession.playerId, tackler.id);
  assert.equal(possession.previousPlayerId, carrier.id);
  assert.equal(possession.previousTeam, carrier.team);
  assert.equal(tackler.stats.tackles, 1);
});

test('P27 récupération libre : l’événement possession conserve le porteur précédent', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const receiver = room.players.get(ctx.players[0].playerId);
  for (const player of room.players.values()) {
    player.input = { x: 0, z: 0, sprint: false };
    if (player.id !== receiver.id) { player.x = 20; player.z = 12; }
  }
  receiver.x = 0.55; receiver.z = 0; receiver.facing = -Math.PI / 2;
  room.ball = {
    x: 0, y: 0.36, z: 0, vx: 2, vy: 0, vz: 0,
    ownerId: null, lastTouchPlayerId: 'previous-player',
    lastTouchTeam: 'red', previousTouchPlayerId: 'previous-player',
    previousTouchTeam: 'red', pendingPasserId: null,
  };
  stepRoomSimulation(room, 0.05);
  const possession = room.events.find(event =>
    event.type === 'possession' && event.reason === 'loose-ball-recovery'
  );
  assert.ok(possession);
  assert.equal(possession.previousPlayerId, 'previous-player');
  assert.equal(possession.previousTeam, 'red');
});

test('P27 pénalty : une faute dans la surface produit un penalty mark, pas un coup franc', () => {
  const ctx = startedRoom();
  const room = ctx.manager.rooms.get(ctx.room.id);
  const tackler = room.players.get(ctx.players[0].playerId);
  const victim = [...room.players.values()].find(player => player.team === 'red' && player.role !== 'GK');
  tackler.x = -19.2; tackler.z = 0; tackler.facing = -Math.PI / 2; tackler.vx = 10; tackler.vz = 0;
  victim.x = -20; victim.z = 0; victim.facing = -Math.PI / 2; victim.vx = 0; victim.vz = 0;
  room.ball.ownerId = victim.id;
  const result = ctx.manager.submitInput(room.id, ctx.players[0].token, { x: 0, z: 0, action: 'tackle', sequence: 1 });
  assert.equal(result.actionAccepted, true);
  assert.equal(room.stoppageRestart.type, 'penalty');
  assert.equal(room.stoppageRestart.team, 'red');
  assert.equal(room.stoppageRestart.x, -17);
  assert.equal(room.stoppageRestart.z, 0);
});
