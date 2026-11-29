import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JsonRoomStore } from '../server/room-store.js';
import { JsonResultStore } from '../server/result-store.js';
import { RoomManager } from '../server/room-manager.js';

test('P27 finalisation : un résultat fulltime en attente survit au redémarrage avec son horodatage officiel', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'p27-fulltime-recovery-'));
  try {
    let now = 1_000;
    const roomStore = new JsonRoomStore(directory);
    const resultStore = new JsonResultStore(directory);
    let attempts = 0;
    const failingCareerStore = {
      recordFinalizedMatch() {
        attempts++;
        throw new Error('CAREER_STORE_TEMPORARILY_UNAVAILABLE');
      },
    };
    const first = new RoomManager({ now: () => now, roomStore, resultStore, careerStore: failingCareerStore });
    const created = first.create({ name: 'Résultat à reprendre' });
    const joined = first.join(created.id, { displayName: 'Joueur carrière', accountId: '123e4567-e89b-42d3-a456-426614174000' });
    const room = first.rooms.get(created.id);
    const player = room.players.get(joined.playerId);
    player.careerPlayerId = 'FRP-123456';
    player.matchTimePlayedMs = 90_000;
    player.stats.goals = 1;
    room.phase = 'fulltime';
    room.elapsedMs = 240_000;
    room.score = { blue: 1, red: 0 };
    room.updatedAt = now;

    assert.equal(first.tryFinalizeResult(room), false);
    assert.equal(attempts, 1);
    const checkpoint = roomStore.readAll().find(item => item.id === created.id);
    assert.equal(checkpoint.phase, 'fulltime');
    assert.equal(checkpoint.finalizedAt, now);
    assert.equal(resultStore.get(created.id), null);

    now = 9_000;
    const committedCareerEvents = [];
    const restarted = new RoomManager({
      now: () => now,
      roomStore: new JsonRoomStore(directory),
      resultStore: new JsonResultStore(directory),
      careerStore: {
        recordFinalizedMatch(accountId, playerId, input) {
          committedCareerEvents.push({ accountId, playerId, input });
          return { ok: true, duplicate: false };
        },
      },
    });
    assert.equal(restarted.rooms.get(created.id).phase, 'fulltime');
    restarted.tick(0);

    const archived = resultStore.get(created.id);
    assert.ok(archived);
    assert.equal(archived.finalizedAt, 1_000);
    assert.equal(committedCareerEvents.length, 1);
    assert.equal(committedCareerEvents[0].input.finalizedAt, archived.finalizedAt);
    assert.equal(roomStore.readAll().some(item => item.id === created.id), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
