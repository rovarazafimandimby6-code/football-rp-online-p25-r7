import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/room-manager.js';

test('P27 salon : le profil humain validé côté serveur est transmis à tous les clients du match', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const appearance = {
    skinTone: 'deep', bodyBuild: 'lean', hairStyle: 'long', hairColor: 'blond',
    faceShape: 'square', eyeShape: 'hooded',
    kitColors: { primary: '#112233', secondary: '#223344', accent: '#334455' }
  };
  const joined = manager.join(room.id, {
    displayName: 'Joueur humain', accountId: 'account-human-appearance',
    careerPlayerId: 'FRP-123456', appearance
  });
  const publicPlayer = manager.get(room.id).players.find(player => player.id === joined.playerId);
  assert.equal(publicPlayer.appearance.skinTone, 'deep');
  assert.equal(publicPlayer.appearance.faceShape, 'square');
  assert.equal(publicPlayer.appearance.eyeShape, 'hooded');
  assert.deepEqual(publicPlayer.appearance.kitColors, appearance.kitColors);
  assert.equal(Object.hasOwn(publicPlayer, 'token'), false);
});

test('P27 salon : les joueurs du système reçoivent une apparence stable issue de leur fiche de club', () => {
  const manager = new RoomManager();
  const room = manager.create({
    blueClubId: 'antananarivo-fc',
    redClubId: 'manparis-sporting'
  });
  const internalRoom = manager.rooms.get(room.id);
  manager.ensureBotCoverage(internalRoom);
  const state = manager.get(room.id);
  const bots = state.players.filter(player => player.isBot);
  assert.ok(bots.length >= 8);
  for (const player of bots) {
    assert.ok(player.appearance);
    assert.ok(['light','olive','tan','medium','brown','dark','deep'].includes(player.appearance.skinTone));
    assert.ok(['oval','round','angular','long','square'].includes(player.appearance.faceShape));
  }
});


test('P27 salon : un nouvel humain sans ID de carrière reçoit une apparence distincte et stable dans son match', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const first = manager.join(room.id, { displayName: 'Humain A', preferredTeam: 'blue' });
  const second = manager.join(room.id, { displayName: 'Humain B', preferredTeam: 'red' });
  const firstPlayer = manager.get(room.id).players.find(player => player.id === first.playerId);
  const secondPlayer = manager.get(room.id).players.find(player => player.id === second.playerId);
  assert.ok(firstPlayer.appearance && secondPlayer.appearance);
  assert.notDeepEqual(firstPlayer.appearance, secondPlayer.appearance);
});
