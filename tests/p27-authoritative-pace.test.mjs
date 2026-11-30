import test from "node:test";
import assert from "node:assert/strict";
import { RoomManager } from "../server/room-manager.js";
import { stepRoomSimulation } from "../server/simulation.js";

function makeMovementRoom(attributes, { aiControlled = false } = {}) {
  const player = {
    id: "runner", team: "blue", role: "FWD", isOnPitch: true,
    connected: true, aiControlled, attributes,
    x: 0, z: 0, vx: 0, vz: 0, facing: Math.PI / 2,
    input: { x: 1, z: 0, sprint: false }, stats: {},
  };
  return {
    players: new Map([[player.id, player]]),
    ball: { x: 20, y: 0.36, z: 10, vx: 0, vy: 0, vz: 0, ownerId: null, lastTouchTeam: null },
    score: { blue: 0, red: 0 }, events: [], elapsedMs: 0,
    goalPauseMs: 0, stoppageMs: 0, attackDirection: { blue: 1, red: -1 },
  };
}

function firstTick(pace, options) {
  const room = makeMovementRoom({ pace, shooting: 50, passing: 50, defense: 45, stamina: 55, control: 50 }, options);
  stepRoomSimulation(room, 1 / 30);
  return room.players.get("runner");
}

test("P27 serveur : le RAP validé par le serveur modifie vitesse et accélération en match", () => {
  const slow = firstTick(45);
  const fast = firstTick(75);
  assert.ok(slow.vx < fast.vx, "un RAP 45 doit accélérer moins vite qu'un RAP 75");
  assert.ok(slow.x < fast.x, "le RAP 45 doit parcourir moins de distance sur le même tick");
});

test("P27 serveur : un joueur sans progression conserve le niveau de référence RAP 50", () => {
  const defaults = firstTick(undefined);
  const reference = firstTick(50);
  assert.ok(Math.abs(defaults.vx - reference.vx) < 1e-9);
  assert.ok(Math.abs(defaults.x - reference.x) < 1e-9);
});

test("P27 serveur : les attributs de carrière ne renforcent pas un joueur repris par le système", () => {
  const slowFallback = firstTick(1, { aiControlled: true });
  const fastFallback = firstTick(99, { aiControlled: true });
  assert.equal(slowFallback.vx, 4.6);
  assert.equal(fastFallback.vx, 4.6);
  assert.equal(slowFallback.x, fastFallback.x);
});

test("P27 salon : seules les notes de carrière fournies au serveur sont attachées au joueur authentifié", () => {
  const manager = new RoomManager();
  const room = manager.create();
  const joined = manager.join(room.id, {
    accountId: "account-authoritative",
    careerPlayerId: "FRP-123456",
    careerAttributes: { pace: 45, shooting: 61, passing: 62, defense: 63, stamina: 64, control: 65 },
  });
  const player = manager.rooms.get(room.id).players.get(joined.playerId);
  assert.deepEqual(player.attributes, {
    pace: 45, shooting: 61, passing: 62, defense: 63, stamina: 64, control: 65,
  });
});

test("P27 salon : les notes hors plage sont normalisées avant d'entrer dans la simulation", () => {
  const manager = new RoomManager();
  const room = manager.create();
  const joined = manager.join(room.id, {
    accountId: "account-bounded",
    careerAttributes: { pace: 999, shooting: -4 },
  });
  const player = manager.rooms.get(room.id).players.get(joined.playerId);
  assert.equal(player.attributes.pace, 99);
  assert.equal(player.attributes.shooting, 1);
  assert.equal(player.attributes.passing, 50);
});
