import test from "node:test";
import assert from "node:assert/strict";
import { applyPlayerAction, prepareRoomKickoff, stepRoomSimulation } from "../server/simulation.js";

function makeRoom() {
  const players = new Map();
  for (let index = 0; index < 10; index++) {
    const team = index < 5 ? "blue" : "red";
    const slot = index % 5;
    players.set(`p${index}`, {
      id: `p${index}`,
      team,
      role: slot === 0 ? "GK" : "MID",
      isOnPitch: true,
      connected: true,
      aiControlled: false,
      x: team === "blue" ? -18 + slot * 2 : 18 - slot * 2,
      z: -10 + slot * 5,
      vx: 0,
      vz: 0,
      facing: team === "blue" ? Math.PI / 2 : -Math.PI / 2,
      input: {
        x: slot % 2 === 0 ? 0.6 : -0.25,
        z: slot % 2 === 0 ? -0.2 : 0.75,
        sprint: slot === 2
      },
      stats: {}
    });
  }
  return {
    players,
    ball: {
      x: -0.8, y: 0.36, z: 1.1,
      vx: 8.5, vy: 1.2, vz: -2.4,
      ownerId: null,
      lastTouchTeam: "blue",
      lastTouchPlayerId: "p2",
      previousTouchPlayerId: null,
      pendingPasserId: null,
      lastShotPlayerId: null,
      lastShotTeam: null,
      lastShotAt: null
    },
    score: { blue: 0, red: 0 },
    events: [],
    elapsedMs: 12_000,
    goalPauseMs: 0,
    attackDirection: { blue: 1, red: -1 }
  };
}

function cloneRoom(room) {
  return {
    ...room,
    players: new Map([...room.players].map(([id, player]) => [id, structuredClone(player)])),
    ball: structuredClone(room.ball),
    score: { ...room.score },
    events: structuredClone(room.events),
    attackDirection: { ...room.attackDirection }
  };
}

test("P27 authoritative simulation kernel reproduces identical state for identical snapshots and fixed ticks", () => {
  const initial = makeRoom();
  const first = cloneRoom(initial);
  const second = cloneRoom(initial);

  for (let tick = 0; tick < 90; tick++) {
    stepRoomSimulation(first, 1 / 30);
    stepRoomSimulation(second, 1 / 30);
    first.elapsedMs += 1000 / 30;
    second.elapsedMs += 1000 / 30;
  }

  assert.deepEqual(second, first);
  for (const player of first.players.values()) {
    assert.ok(Number.isFinite(player.x) && Number.isFinite(player.z));
    assert.ok(Number.isFinite(player.vx) && Number.isFinite(player.vz));
  }
  assert.ok(Number.isFinite(first.ball.x) && Number.isFinite(first.ball.y) && Number.isFinite(first.ball.z));
});

test("P27 authoritative simulation kernel clamps oversized frame deltas consistently", () => {
  const oversized = makeRoom();
  const bounded = cloneRoom(oversized);
  stepRoomSimulation(oversized, 0.2);
  stepRoomSimulation(bounded, 0.05);
  assert.deepEqual(oversized, bounded);
});


test("P27 simulation : une sortie latérale déclenche une touche et un arrêt exploitable", () => {
  const room = makeRoom();
  room.ball = { ...room.ball, x: 0, y: 0.36, z: 17.9, vx: 0, vy: 0, vz: 12, ownerId: null, lastTouchTeam: "blue" };
  stepRoomSimulation(room, 1 / 30);
  const event = room.events.find(item => item.type === "ball-out");
  assert.equal(event?.restartType, "throw-in");
  assert.equal(event?.restartTeam, "red");
  assert.ok(room.stoppageMs > 0);
  assert.equal(room.stoppageRestart?.type, "throw-in");
});

test("P27 simulation : une sortie derrière la ligne produit corner ou six mètres selon le dernier toucher", () => {
  const corner = makeRoom();
  corner.ball = { ...corner.ball, x: 28.9, y: 0.36, z: 5, vx: 12, vy: 0, vz: 0, ownerId: null, lastTouchTeam: "red" };
  stepRoomSimulation(corner, 1 / 30);
  assert.equal(corner.events.find(item => item.type === "ball-out")?.restartType, "corner");
  assert.equal(corner.events.find(item => item.type === "ball-out")?.restartTeam, "blue");

  const goalKick = makeRoom();
  goalKick.ball = { ...goalKick.ball, x: 28.9, y: 0.36, z: 5, vx: 12, vy: 0, vz: 0, ownerId: null, lastTouchTeam: "blue" };
  stepRoomSimulation(goalKick, 1 / 30);
  assert.equal(goalKick.events.find(item => item.type === "ball-out")?.restartType, "goal-kick");
  assert.equal(goalKick.events.find(item => item.type === "ball-out")?.restartTeam, "red");
});

test("P27 simulation : prépare réellement les remises en jeu après la fenêtre d'arrêt", () => {
  for (const restart of [
    { type: "throw-in", team: "blue", x: 4, z: 17 },
    { type: "corner", team: "blue", x: 28, z: 17 },
    { type: "goal-kick", team: "red", x: -28, z: 0 }
  ]) {
    const room = makeRoom();
    room.stoppageMs = 1;
    room.stoppageRestart = { ...restart, at: room.elapsedMs };
    stepRoomSimulation(room, 1 / 30);
    assert.equal(room.stoppageMs, 0);
    assert.equal(room.stoppageRestart.status, "ready");
    assert.equal(room.ball.ownerId, room.stoppageRestart.takerId);
    assert.equal(room.players.get(room.ball.ownerId)?.team, restart.team);
    assert.ok(room.events.some(event =>
      event.type === "restart-ready" &&
      event.restartType === restart.type &&
      event.team === restart.team
    ));
    assert.ok(Number.isFinite(room.ball.x) && Number.isFinite(room.ball.z));
  }
});

test("P27 simulation : la première passe du tireur valide la reprise et clôt son état", () => {
  const room = makeRoom();
  room.stoppageMs = 0;
  room.stoppageRestart = { type: "throw-in", team: "blue", x: 0, z: 15.9, status: "ready", takerId: "p2" };
  room.ball.ownerId = "p2";
  room.ball.x = 0;
  room.ball.z = 15.9;
  const taker = room.players.get("p2");
  assert.equal(applyPlayerAction(room, taker, "pass", 1_000), true);
  assert.equal(room.stoppageRestart.status, "taken");
  assert.equal(room.stoppageRestart.action, "pass");
  assert.equal(room.ball.ownerId, null);
  assert.ok(room.events.some(event =>
    event.type === "restart-taken" &&
    event.restartType === "throw-in" &&
    event.playerId === "p2" &&
    event.action === "pass"
  ));
});

test("P27 simulation : une touche utilise un lancer haut et refuse le tir direct", () => {
  const room = makeRoom();
  const taker = room.players.get("p2");
  taker.facing = Math.PI;
  room.stoppageRestart = { type: "throw-in", team: "blue", status: "ready", takerId: taker.id };
  room.ball.ownerId = taker.id;
  assert.equal(applyPlayerAction(room, taker, "shoot", 1_000), false);
  assert.equal(applyPlayerAction(room, taker, "pass", 1_000), true);
  assert.equal(room.ball.ownerId, null);
  assert.ok(room.ball.vy > 2.5);
  assert.ok(room.ball.vz < -9);
  assert.equal(room.stoppageRestart.status, "taken");
  assert.equal(room.stoppageRestart.action, "pass");
});

test("P27 simulation : corner et six mètres utilisent une trajectoire de remise en jeu dédiée", () => {
  for (const restart of [
    { type: "corner", team: "blue", x: 28, z: 17, expectedVy: 2.8, expectedSpeed: 14 },
    { type: "goal-kick", team: "red", x: -28, z: 0, expectedVy: 2.2, expectedSpeed: 16 }
  ]) {
    const room = makeRoom();
    room.stoppageMs = 1;
    room.stoppageRestart = { type: restart.type, team: restart.team, x: restart.x, z: restart.z, at: room.elapsedMs };
    stepRoomSimulation(room, 1 / 30);
    const taker = room.players.get(room.stoppageRestart.takerId);
    assert.ok(taker);
    if (restart.type === "goal-kick") assert.equal(taker.role, "GK");
    assert.equal(applyPlayerAction(room, taker, "pass", 1_000), true);
    assert.equal(room.stoppageRestart.status, "taken");
    assert.equal(room.stoppageRestart.action, "pass");
    assert.equal(room.ball.ownerId, null);
    assert.ok(Math.abs(Math.hypot(room.ball.vx, room.ball.vz) - restart.expectedSpeed) < 0.001);
    assert.equal(room.ball.vy, restart.expectedVy);
  }
});

test("P27 simulation : un nouveau coup d'envoi efface la reprise précédente", () => {
  const room = makeRoom();
  room.stoppageMs = 0;
  room.stoppageRestart = { type: "corner", team: "blue", status: "taken", takerId: "p2" };
  assert.equal(prepareRoomKickoff(room, "red"), true);
  assert.equal(room.stoppageMs, 0);
  assert.equal(room.stoppageRestart, null);
});

test("P27 simulation : un six mètres est exécuté par le gardien disponible", () => {
  const room = makeRoom();
  room.stoppageMs = 1;
  room.stoppageRestart = { type: "goal-kick", team: "blue", x: -28, z: 0, at: room.elapsedMs };
  stepRoomSimulation(room, 1 / 30);
  const taker = room.players.get(room.stoppageRestart.takerId);
  assert.equal(taker?.role, "GK");
  assert.equal(room.ball.ownerId, taker.id);
});

test("P27 simulation : conserve le dernier toucher pour attribuer une touche sans équipe explicite", () => {
  const room = makeRoom();
  room.ball = {
    ...room.ball, x: 0, y: 0.36, z: 17.9, vx: 0, vy: 0, vz: 12,
    ownerId: null, lastTouchTeam: null, lastTouchPlayerId: "p2"
  };
  stepRoomSimulation(room, 1 / 30);
  const event = room.events.find(item => item.type === "ball-out");
  assert.equal(event?.lastTouchTeam, "blue");
  assert.equal(event?.restartType, "throw-in");
  assert.equal(event?.restartTeam, "red");
});

test("P27 simulation : préserve les données du tir manqué après la remise à zéro du ballon", () => {
  const room = makeRoom();
  const shooter = room.players.get("p2");
  shooter.x = 20;
  shooter.z = 5;
  room.ball = {
    ...room.ball, x: 29.2, y: 0.5, z: 5, vx: 0, vy: 0, vz: 0,
    ownerId: null, lastTouchTeam: "blue", lastTouchPlayerId: "p2",
    lastShotPlayerId: "p2", lastShotTeam: "blue", lastShotAt: room.elapsedMs - 500
  };
  stepRoomSimulation(room, 1 / 30);
  const chance = room.events.find(item => item.type === "one-on-one-miss");
  assert.equal(chance?.shooterId, "p2");
  assert.equal(chance?.team, "blue");
  assert.equal(chance?.x, 29.2);
  assert.equal(room.stoppageRestart?.type, "goal-kick");
});


test("P27 reprises : les placements restent cohérents quand l'équipe rouge attaque vers la gauche", () => {
  for (const restart of [
    { type: "throw-in", team: "red", x: -40, z: -17, expectedX: -27, expectedZ: -15.9 },
    { type: "corner", team: "red", x: -28, z: -17, expectedX: -27.2, expectedZ: -16.2 },
    { type: "goal-kick", team: "red", x: 28, z: 0, expectedX: 23, expectedZ: 0 }
  ]) {
    const room = makeRoom();
    room.attackDirection = { blue: 1, red: -1 };
    room.stoppageMs = 1;
    room.stoppageRestart = { ...restart, at: room.elapsedMs };
    stepRoomSimulation(room, 1 / 30);
    const prepared = room.stoppageRestart;
    assert.equal(prepared.status, "ready", restart.type);
    assert.equal(prepared.team, "red");
    assert.ok(Math.abs(prepared.x - restart.expectedX) < 0.001, `${restart.type}: position X`);
    assert.ok(Math.abs(prepared.z - restart.expectedZ) < 0.001, `${restart.type}: position Z`);
    const taker = room.players.get(prepared.takerId);
    assert.equal(taker.team, "red");
    assert.equal(room.ball.ownerId, taker.id);
    if (restart.type === "goal-kick") assert.equal(taker.role, "GK");
    const expectedFacing = restart.type === "throw-in"
      ? 0
      : restart.type === "corner"
        ? Math.atan2(1, 1)
        : -Math.PI / 2;
    const facingError = Math.atan2(
      Math.sin(taker.facing - expectedFacing),
      Math.cos(taker.facing - expectedFacing)
    );
    assert.ok(Math.abs(facingError) < 0.001, `${restart.type}: orientation du tireur`);
  }
});

test("P27 reprises : une équipe sans tireur disponible ne reçoit pas un tireur adverse", () => {
  const room = makeRoom();
  for (const player of room.players.values()) {
    if (player.team === "blue") {
      player.connected = false;
      player.aiControlled = false;
      player.isBot = false;
    }
  }
  room.stoppageMs = 1;
  room.stoppageRestart = { type: "corner", team: "blue", x: 28, z: 17, at: room.elapsedMs };
  stepRoomSimulation(room, 1 / 30);
  assert.equal(room.stoppageRestart.status, "no-taker");
  assert.equal(room.stoppageRestart.takerId, undefined);
  assert.equal(room.ball.ownerId, null);
  assert.ok(!room.events.some(event => event.type === "restart-ready" && event.team === "blue"));
});


test("P27 reprise prête : un adversaire ne peut pas tacler le tireur avant la remise en jeu", () => {
  const room = makeRoom();
  const taker = room.players.get("p2");
  const opponent = room.players.get("p7");
  taker.x = 0; taker.z = 0;
  opponent.x = 1.2; opponent.z = 0;
  opponent.facing = Math.PI / 2;
  room.stoppageRestart = {
    type: "corner", team: "blue", status: "ready", takerId: taker.id, x: 0, z: 0
  };
  room.ball.ownerId = taker.id;
  const previousCooldown = opponent.lastActionAt;
  assert.equal(applyPlayerAction(room, opponent, "tackle", 20_000), false);
  assert.equal(room.ball.ownerId, taker.id);
  assert.equal(opponent.lastActionAt, previousCooldown);
  assert.equal(room.stoppageRestart.status, "ready");
  assert.equal(room.events.some(event => event.type === "tackle"), false);
});


test("P27 reprise prête : les joueurs et le ballon restent au point de remise jusqu'au geste", () => {
  const room = makeRoom();
  const taker = room.players.get("p2");
  room.stoppageMs = 0;
  room.stoppageRestart = {
    type: "corner", team: "blue", status: "ready", takerId: taker.id, x: 27.2, z: 16.2
  };
  room.ball = {
    ...room.ball, x: 27.2, y: 0.36, z: 16.2, vx: 4, vy: 2, vz: -3, ownerId: taker.id
  };
  const before = new Map([...room.players].map(([id, player]) => [id, { x: player.x, z: player.z }]));
  for (const player of room.players.values()) {
    player.input = { x: 1, z: -1, sprint: true };
    player.vx = 7;
    player.vz = -7;
  }

  stepRoomSimulation(room, 1 / 30);

  for (const [id, player] of room.players) {
    assert.deepEqual({ x: player.x, z: player.z }, before.get(id), "aucun joueur ne doit quitter son placement");
    assert.deepEqual(player.input, { x: 0, z: 0, sprint: false });
    assert.equal(player.vx, 0);
    assert.equal(player.vz, 0);
  }
  assert.deepEqual(
    { x: room.ball.x, y: room.ball.y, z: room.ball.z, vx: room.ball.vx, vy: room.ball.vy, vz: room.ball.vz, ownerId: room.ball.ownerId },
    { x: 27.2, y: 0.36, z: 16.2, vx: 0, vy: 0, vz: 0, ownerId: taker.id }
  );

  assert.equal(applyPlayerAction(room, taker, "pass", 20_000), true,
    "le tireur doit pouvoir effectuer la remise malgré le verrouillage du mouvement");
  assert.equal(room.stoppageRestart.status, "taken");
});


test("P27 reprise : après le geste, la physique normale reprend sans replacer le ballon", () => {
  for (const restart of [
    { type: "throw-in", x: 4, z: 16.2, speed: 9.5, vy: 3.1 },
    { type: "corner", x: 27.2, z: 16.2, speed: 14, vy: 2.8 },
    { type: "goal-kick", x: -23, z: 0, speed: 16, vy: 2.2 }
  ]) {
    const room = makeRoom();
    const taker = room.players.get("p2");
    taker.x = restart.x;
    taker.z = restart.z;
    taker.facing = Math.PI / 2;
    room.stoppageRestart = {
      type: restart.type, team: "blue", status: "ready",
      takerId: taker.id, x: restart.x, z: restart.z
    };
    room.ball = {
      ...room.ball, x: restart.x, y: 0.36, z: restart.z,
      vx: 0, vy: 0, vz: 0, ownerId: taker.id
    };

    assert.equal(applyPlayerAction(room, taker, "pass", 20_000), true);
    assert.equal(room.stoppageRestart.status, "taken");
    assert.ok(Math.abs(Math.hypot(room.ball.vx, room.ball.vz) - restart.speed) < 0.001);
    assert.equal(room.ball.vy, restart.vy);

    const launchX = room.ball.x;
    stepRoomSimulation(room, 0.05);

    assert.ok(room.ball.x > launchX + 0.1,
      `${restart.type}: le ballon doit avancer après la remise`);
    assert.equal(room.stoppageRestart.status, "taken",
      "la simulation ne doit pas réactiver la phase de placement");
  }
});


test("P27 reprise : la protection contre les tacles cesse dès que le geste est exécuté", () => {
  const room = makeRoom();
  const taker = room.players.get("p2");
  const opponent = room.players.get("p7");
  const receiver = room.players.get("p3");
  taker.x = 0; taker.z = 0; taker.facing = Math.PI / 2;
  receiver.x = 1; receiver.z = 0;
  opponent.x = 2.2; opponent.z = 0; opponent.facing = -Math.PI / 2;
  room.stoppageRestart = {
    type: "corner", team: "blue", status: "ready", takerId: taker.id, x: 0, z: 0
  };
  room.ball.ownerId = taker.id;

  assert.equal(applyPlayerAction(room, taker, "pass", 20_000), true);
  assert.equal(room.stoppageRestart.status, "taken");
  room.ball.ownerId = receiver.id;
  receiver.x = 1.2;
  opponent.x = 2.4;

  assert.equal(applyPlayerAction(room, opponent, "tackle", 20_300), true,
    "un tacle redevient possible dès que le ballon est remis en jeu");
  assert.equal(room.ball.ownerId, opponent.id);
  assert.equal(room.events.filter(event => event.type === "tackle").length, 1);
});


test("P27 passe après reprise : une réception par un partenaire valide une seule passe", () => {
  const room = makeRoom();
  const passer = room.players.get("p2");
  const receiver = room.players.get("p3");
  passer.x = -5; passer.z = 0;
  receiver.x = 0.4; receiver.z = 0;
  room.ball = {
    ...room.ball, x: 0, y: 0.5, z: 0, vx: 1, vy: 0, vz: 0,
    ownerId: null, lastTouchTeam: "blue", pendingPasserId: passer.id
  };
  room.stoppageRestart = { type: "corner", team: "blue", status: "taken", takerId: passer.id };

  stepRoomSimulation(room, 1 / 30);

  assert.equal(room.ball.ownerId, receiver.id);
  assert.equal(passer.stats.completedPasses, 1);
  assert.equal(room.ball.pendingPasserId, null);
  assert.equal(room.events.filter(event => event.type === "pass-completed").length, 1);
});

test("P27 passe après reprise : une récupération par le passeur ne crédite pas une passe", () => {
  const room = makeRoom();
  const passer = room.players.get("p2");
  passer.x = 0.3; passer.z = 0;
  room.players.get("p3").x = 4;
  room.ball = {
    ...room.ball, x: 0, y: 0.5, z: 0, vx: 0, vy: 0, vz: 0,
    ownerId: null, lastTouchTeam: "blue", pendingPasserId: passer.id
  };
  room.stoppageRestart = { type: "throw-in", team: "blue", status: "taken", takerId: passer.id };

  stepRoomSimulation(room, 1 / 30);

  assert.equal(room.ball.ownerId, passer.id);
  assert.equal(room.ball.pendingPasserId, null);
  assert.equal(passer.stats.completedPasses || 0, 0);
  assert.equal(room.events.some(event => event.type === "pass-completed"), false);
});

test("P27 passe après reprise : une interception adverse consomme la passe sans la créditer", () => {
  const room = makeRoom();
  const passer = room.players.get("p2");
  const opponent = room.players.get("p7");
  passer.x = -5; passer.z = 0;
  opponent.x = 0.2; opponent.z = 0;
  room.ball = {
    ...room.ball, x: 0, y: 0.5, z: 0, vx: 0, vy: 0, vz: 0,
    ownerId: null, lastTouchTeam: "blue", pendingPasserId: passer.id
  };
  room.stoppageRestart = { type: "goal-kick", team: "blue", status: "taken", takerId: passer.id };

  stepRoomSimulation(room, 1 / 30);

  assert.equal(room.ball.ownerId, opponent.id);
  assert.equal(room.ball.pendingPasserId, null);
  assert.equal(passer.stats.completedPasses || 0, 0);
  const passIntercepted = room.events.find(event =>
    event.type === "pass-intercepted" && event.passerId === passer.id && event.playerId === opponent.id
  );
  assert.ok(passIntercepted);
  assert.equal(passIntercepted.previousPlayerId, passer.id);
  assert.equal(passIntercepted.previousTeam, passer.team);
  const possession = room.events.find(event => event.type === "possession" && event.playerId === opponent.id);
  assert.ok(possession);
  assert.equal(possession.previousPlayerId, passer.id);
  assert.equal(possession.previousTeam, passer.team);
  assert.equal(possession.reason, "pass-interception");
  assert.equal(opponent.stats.interceptions, 1,
    "l'interception d'une passe de reprise doit alimenter les statistiques du défenseur");
});


test("P27 tacle : la fonction d’action crédite une seule fois la statistique du défenseur", () => {
  const room = makeRoom();
  const tackler = room.players.get("p2");
  const carrier = room.players.get("p7");
  tackler.x = 0; tackler.z = 0; tackler.facing = Math.PI / 2;
  carrier.x = 1.2; carrier.z = 0;
  room.ball.ownerId = carrier.id;
  room.ball.lastTouchPlayerId = carrier.id;
  room.ball.lastTouchTeam = carrier.team;
  tackler.stats.tackles = 0;
  assert.equal(applyPlayerAction(room, tackler, "tackle", 20_000), true);
  assert.equal(tackler.stats.tackles, 1);
});


test("P27 première touche : l’événement conserve l’origine et les paramètres de réception", () => {
  const room = makeRoom();
  const receiver = room.players.get("p7");
  for (const player of room.players.values()) {
    player.input = { x: 0, z: 0, sprint: false };
    if (player.id !== receiver.id) { player.x = 20; player.z = 12; }
  }
  receiver.x = 0.3; receiver.z = 0; receiver.facing = -Math.PI / 2;
  room.ball = {
    ...room.ball, x: 0, y: 0.36, z: 0, vx: 2, vy: 0, vz: 0,
    ownerId: null, lastTouchPlayerId: "p2", lastTouchTeam: "blue",
    previousTouchPlayerId: null, previousTouchTeam: null, pendingPasserId: null,
  };

  stepRoomSimulation(room, 1 / 30);

  const firstTouch = room.events.find(event => event.type === "first-touch");
  assert.ok(firstTouch);
  assert.equal(firstTouch.playerId, receiver.id);
  assert.equal(firstTouch.previousPlayerId, "p2");
  assert.equal(firstTouch.previousTeam, "blue");
  assert.ok(firstTouch.incomingSpeed > 1.8 && firstTouch.incomingSpeed < 2);
  assert.ok(firstTouch.orientationQuality >= 0 && firstTouch.orientationQuality <= 1);
  assert.ok(firstTouch.quality >= 0 && firstTouch.quality <= 1);
});

test("P27 interception : l’événement distingue une passe interceptée d’un ballon libre", () => {
  const room = makeRoom();
  const receiver = room.players.get("p7");
  for (const player of room.players.values()) {
    player.input = { x: 0, z: 0, sprint: false };
    if (player.id !== receiver.id) { player.x = 20; player.z = 12; }
  }
  receiver.x = 0.3; receiver.z = 0; receiver.facing = -Math.PI / 2;
  room.ball = {
    ...room.ball, x: 0, y: 0.36, z: 0, vx: 2, vy: 0, vz: 0,
    ownerId: null, lastTouchPlayerId: "p2", lastTouchTeam: "blue",
    pendingPasserId: "p2",
  };

  stepRoomSimulation(room, 1 / 30);

  const interception = room.events.find(event => event.type === "interception");
  assert.ok(interception);
  assert.equal(interception.playerId, receiver.id);
  assert.equal(interception.previousPlayerId, "p2");
  assert.equal(interception.previousTeam, "blue");
  assert.equal(interception.reason, "pass-interception");
  assert.equal(room.ball.pendingPasserId, null);
});


test("P27 ballon libre : une récupération adverse est identifiée comme changement de possession", () => {
  const room = makeRoom();
  const receiver = room.players.get("p7");
  for (const player of room.players.values()) {
    player.input = { x: 0, z: 0, sprint: false };
    if (player.id !== receiver.id) { player.x = 20; player.z = 12; }
  }
  receiver.x = 0.3; receiver.z = 0; receiver.facing = -Math.PI / 2;
  room.ball = {
    ...room.ball, x: 0, y: 0.36, z: 0, vx: 2, vy: 0, vz: 0,
    ownerId: null, lastTouchPlayerId: "p2", lastTouchTeam: "blue",
    pendingPasserId: null,
  };

  stepRoomSimulation(room, 1 / 30);

  const interception = room.events.find(event => event.type === "interception");
  const possession = room.events.find(event => event.type === "possession" && event.playerId === receiver.id);
  assert.ok(interception);
  assert.equal(interception.reason, "loose-ball-recovery");
  assert.equal(interception.previousPlayerId, "p2");
  assert.equal(interception.previousTeam, "blue");
  assert.ok(possession);
  assert.equal(possession.reason, "loose-ball-recovery");
  assert.equal(possession.previousPlayerId, "p2");
  assert.equal(possession.previousTeam, "blue");
  assert.equal(receiver.stats.interceptions, 1);
});

test("P27 interception : un identifiant de passeur incohérent ne transforme pas une récupération en passe interceptée", () => {
  const room = makeRoom();
  const receiver = room.players.get("p7");
  const stalePasser = room.players.get("p8");
  for (const player of room.players.values()) {
    player.input = { x: 0, z: 0, sprint: false };
    if (player.id !== receiver.id) { player.x = 20; player.z = 12; }
  }
  receiver.x = 0.3; receiver.z = 0; receiver.facing = -Math.PI / 2;
  stalePasser.x = 20; stalePasser.z = 12;
  room.ball = {
    ...room.ball, x: 0, y: 0.36, z: 0, vx: 2, vy: 0, vz: 0,
    ownerId: null, lastTouchPlayerId: "p2", lastTouchTeam: "blue",
    pendingPasserId: stalePasser.id,
  };

  stepRoomSimulation(room, 1 / 30);

  const interception = room.events.find(event => event.type === "interception");
  const possession = room.events.find(event => event.type === "possession" && event.playerId === receiver.id);
  assert.ok(interception);
  assert.equal(interception.reason, "loose-ball-recovery");
  assert.ok(possession);
  assert.equal(possession.reason, "loose-ball-recovery");
  assert.equal(room.events.some(event => event.type === "pass-intercepted"), false);
  assert.equal(room.ball.pendingPasserId, null);
});


test("P27 arbitrage serveur : un tacle dangereux par derrière accorde un coup franc à l'équipe victime", () => {
  const room = makeRoom();
  const tackler = room.players.get("p2");
  const victim = room.players.get("p7");
  tackler.x = 0;
  tackler.z = -1;
  tackler.facing = 0;
  tackler.vx = 0;
  tackler.vz = 6;
  victim.x = 0;
  victim.z = 0;
  victim.facing = 0;
  victim.vx = 0;
  victim.vz = 0;
  room.ball.ownerId = victim.id;
  room.ball.lastTouchPlayerId = victim.id;
  room.ball.lastTouchTeam = victim.team;

  assert.equal(applyPlayerAction(room, tackler, "tackle", 1_000), true);
  assert.equal(room.ball.ownerId, null);
  assert.equal(room.stoppageRestart.type, "free-kick");
  assert.equal(room.stoppageRestart.team, victim.team);
  assert.equal(room.stoppageRestart.foulingTeam, tackler.team);
  assert.equal(tackler.stats.fouls, 1);
  assert.equal(room.events.find(event => event.type === "foul")?.reason, "rear-challenge");
  assert.equal(room.events.find(event => event.type === "restart-awarded")?.team, victim.team);
});

test("P27 arbitrage serveur : un coup franc est préparé, protégé puis exécuté par l'équipe bénéficiaire", () => {
  const room = makeRoom();
  const tackler = room.players.get("p2");
  const victim = room.players.get("p7");
  tackler.x = 0;
  tackler.z = -1;
  tackler.facing = 0;
  tackler.vx = 0;
  tackler.vz = 6;
  victim.x = 0;
  victim.z = 0;
  victim.facing = 0;
  victim.vx = 0;
  victim.vz = 0;
  room.ball.ownerId = victim.id;

  assert.equal(applyPlayerAction(room, tackler, "tackle", 1_000), true);
  const awarded = room.stoppageRestart;
  room.stoppageMs = 1;
  stepRoomSimulation(room, 1 / 30);
  assert.equal(room.stoppageRestart.status, "ready");
  assert.equal(room.stoppageRestart.type, "free-kick");
  const taker = room.players.get(room.stoppageRestart.takerId);
  assert.ok(taker);
  assert.equal(taker.team, victim.team);
  assert.equal(room.ball.ownerId, taker.id);
  assert.equal(room.stoppageRestart.x, awarded.x);
  assert.equal(room.stoppageRestart.z, awarded.z);
  assert.equal(applyPlayerAction(room, taker, "pass", 1_500), true);
  assert.equal(room.stoppageRestart.status, "taken");
  assert.equal(room.stoppageRestart.action, "pass");
  assert.equal(room.ball.ownerId, null);
  assert.ok(room.events.some(event => event.type === "restart-ready" && event.restartType === "free-kick"));
  assert.ok(room.events.some(event => event.type === "restart-taken" && event.restartType === "free-kick"));
});

test("P27 arbitrage serveur : un duel régulier ne déclenche pas de coup franc", () => {
  const room = makeRoom();
  const tackler = room.players.get("p2");
  const victim = room.players.get("p7");
  tackler.x = 0;
  tackler.z = -1;
  tackler.facing = 0;
  tackler.vx = 0;
  tackler.vz = 1;
  victim.x = 0;
  victim.z = 0;
  victim.facing = 0;
  victim.vx = 0;
  victim.vz = 1;
  room.ball.ownerId = victim.id;

  assert.equal(applyPlayerAction(room, tackler, "tackle", 1_000), true);
  assert.equal(room.ball.ownerId, tackler.id);
  assert.equal(room.stoppageRestart, undefined);
  assert.equal(room.events.some(event => event.type === "foul"), false);
});
