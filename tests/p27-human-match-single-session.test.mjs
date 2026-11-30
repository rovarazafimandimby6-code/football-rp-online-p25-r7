import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/room-manager.js';

function managerFixture() {
  let now = 50_000;
  const manager = new RoomManager({
    now: () => now,
    disconnectGraceMs: 300_000,
    reconnectWindowMs: 15_000,
  });
  return {
    manager,
    advance(ms) { now += ms; manager.tick(0); },
  };
}

test('P27 présence humaine : un même compte ne peut pas rejoindre deux matchs actifs', () => {
  const { manager } = managerFixture();
  const first = manager.create();
  manager.join(first.id, { accountId: 'account-unique-001' });
  assert.throws(
    () => manager.join(first.id, { accountId: 'account-unique-001' }),
    /HUMAN_ALREADY_IN_ACTIVE_MATCH/,
  );

  const second = manager.create();
  assert.throws(
    () => manager.join(second.id, { accountId: 'account-unique-001' }),
    /HUMAN_ALREADY_IN_ACTIVE_MATCH/,
  );
});

test('P27 présence humaine : une déconnexion temporaire ne libère pas le joueur pour un autre match', () => {
  const { manager } = managerFixture();
  const first = manager.create();
  const joined = manager.join(first.id, { accountId: 'account-disconnected-001' });
  manager.leave(first.id, joined.token);

  const second = manager.create();
  assert.throws(
    () => manager.join(second.id, { accountId: 'account-disconnected-001' }),
    /HUMAN_ALREADY_IN_ACTIVE_MATCH/,
  );
});

test('P27 présence humaine : après remplacement système, le compte reste engagé jusqu’à la fin du match', () => {
  const { manager, advance } = managerFixture();
  const first = manager.create();
  const joined = manager.join(first.id, { accountId: 'account-replaced-001' });
  manager.leave(first.id, joined.token);
  advance(15_000);

  const human = manager.get(first.id).players.find(player => player.id === joined.playerId);
  assert.equal(human.isOnPitch, false);
  assert.equal(human.controlMode, 'bench');

  const second = manager.create();
  assert.throws(
    () => manager.join(second.id, { accountId: 'account-replaced-001' }),
    /HUMAN_ALREADY_IN_ACTIVE_MATCH/,
  );
});

test('P27 présence humaine : l’identifiant de footballeur carrière protège aussi contre une double participation', () => {
  const { manager } = managerFixture();
  const first = manager.create();
  manager.join(first.id, { accountId: 'account-a', careerPlayerId: 'FRP-123456' });

  const second = manager.create();
  assert.throws(
    () => manager.join(second.id, { accountId: 'account-b', careerPlayerId: 'FRP-123456' }),
    /HUMAN_ALREADY_IN_ACTIVE_MATCH/,
  );
});
