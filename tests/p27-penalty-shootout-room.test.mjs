import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JsonCompetitionStore } from '../server/competition-store.js';
import { RoomManager } from '../server/room-manager.js';

test('P27 COC : la phase tirs au but attribue la commande de gardien au gardien humain dans tous les tours', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'fpro-penalty-room-'));
  try {
    const store = new JsonCompetitionStore(directory, { seasonId: 'penalty-room-test', now: () => 1000 });
    const cup = store.activeSeason.competitions.find(item => item.type === 'cup');
    for (const [index, fixture] of cup.fixtures.filter(item => item.stage === 'group').entries()) {
      store.recordFixtureResult(fixture.id, { roomId: 'gr-' + index, homeGoals: 1, awayGoals: 0, finalizedAt: 2000 + index });
    }
    const fixture = cup.fixtures.find(item => item.stage === 'knockout' && item.round === 1);
    const manager = new RoomManager({ competitionStore: store, now: () => 8000 });
    const created = manager.create({ blueClubId: fixture.homeClubId, redClubId: fixture.awayClubId, competitionFixtureId: fixture.id });
    const human = manager.join(created.id, { displayName: 'Gardien humain', preferredTeam: 'blue', role: 'GK' });
    const room = manager.rooms.get(created.id);
    room.firstKickoffTeam = 'red';
    assert.equal(manager.startPenaltyShootout(room), true);
    const state = manager.get(room.id);
    assert.equal(state.phase, 'penalty-shootout');
    assert.equal(state.penaltyShootout.turn.team, 'red');
    const assignment = state.penaltyShootout.control.find(item => item.playerId === human.playerId);
    assert.equal(assignment.control, 'goalkeeper');
    const accepted = manager.submitPenaltyInput(room.id, human.token, { dive: { x: -0.6, y: 0.55 } });
    assert.equal(accepted.accepted, true);
    assert.equal(room.penaltyActions[human.playerId].kind, 'dive');
    manager.tick(0.016);
    assert.equal(room.penaltyShootout.attempts.length, 1);
    assert.equal(room.penaltyShootout.attempts[0].team, 'red');
    assert.equal(room.events.some(event => event.type === 'penalty-attempt'), true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('P27 tirs au but : le client ne peut pas envoyer directement le verdict but/arrêt', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const human = manager.join(room.id);
  room.phase = 'penalty-shootout';
  assert.throws(() => manager.submitPenaltyInput(room.id, human.token, { scored: true }), /PENALTY_NOT_ACTIVE|PENALTY_NOT_YOUR_TURN|PENALTY_INVALID_INPUT/);
});
