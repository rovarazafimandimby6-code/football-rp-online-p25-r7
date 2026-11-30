import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/room-manager.js';
import { TeamVoiceChat } from '../src/team-voice-chat.js';

test('P27 chat vocal : relaie les signaux uniquement entre humains connectés de la même équipe', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const blueA = manager.join(room.id, { displayName: 'Bleu A', preferredTeam: 'blue' });
  const blueB = manager.join(room.id, { displayName: 'Bleu B', preferredTeam: 'blue' });
  const red = manager.join(room.id, { displayName: 'Rouge', preferredTeam: 'red' });

  assert.equal(manager.sendTeamVoiceSignal(room.id, blueA.token, {
    targetId: blueB.playerId, type: 'offer', signal: { sdp: 'offer-sdp' }
  }).accepted, true);
  assert.deepEqual(manager.pollTeamVoiceSignals(room.id, blueB.token).signals.map(item => ({
    fromId: item.fromId, type: item.type, signal: item.signal
  })), [{ fromId: blueA.playerId, type: 'offer', signal: { sdp: 'offer-sdp' } }]);
  assert.deepEqual(manager.pollTeamVoiceSignals(room.id, red.token).signals, []);
  assert.throws(() => manager.sendTeamVoiceSignal(room.id, blueA.token, {
    targetId: red.playerId, type: 'offer', signal: { sdp: 'private' }
  }), /VOICE_TARGET_FORBIDDEN/);
});

test('P27 chat vocal : autorise les joueurs humains sur le banc et exclut les joueurs du système', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const speaker = manager.join(room.id, { displayName: 'Titulaire', preferredTeam: 'blue' });
  const teammate = manager.join(room.id, { displayName: 'Remplaçant', preferredTeam: 'blue' });
  const state = manager.rooms.get(room.id);
  state.players.get(teammate.playerId).isOnPitch = false;

  assert.equal(manager.sendTeamVoiceSignal(room.id, speaker.token, {
    targetId: teammate.playerId, type: 'ice-candidate', signal: { candidate: 'candidate-data' }
  }).accepted, true);
  const systemPlayer = [...state.players.values()].find(player => player.isBot && player.team === 'blue');
  assert.ok(systemPlayer);
  assert.throws(() => manager.sendTeamVoiceSignal(room.id, speaker.token, {
    targetId: systemPlayer.id, type: 'offer', signal: { sdp: 'not-for-bots' }
  }), /VOICE_TARGET_FORBIDDEN/);
});

test('P27 chat vocal : refuse les signaux invalides, trop volumineux et les expéditeurs non autorisés', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const first = manager.join(room.id, { preferredTeam: 'blue' });
  const second = manager.join(room.id, { preferredTeam: 'blue' });
  assert.throws(() => manager.sendTeamVoiceSignal(room.id, 'invalid-token', {
    targetId: second.playerId, type: 'offer', signal: { sdp: 'x' }
  }), /UNAUTHORIZED/);
  assert.throws(() => manager.sendTeamVoiceSignal(room.id, first.token, {
    targetId: second.playerId, type: 'microphone-open', signal: {}
  }), /VOICE_SIGNAL_INVALID/);
  assert.throws(() => manager.sendTeamVoiceSignal(room.id, first.token, {
    targetId: second.playerId, type: 'offer', signal: { sdp: 'x'.repeat(8_001) }
  }), /VOICE_SIGNAL_TOO_LARGE/);
});

test('P27 chat vocal : limite le débit de signalisation par expéditeur et libère la fenêtre après 10 secondes', () => {
  let now = 1_000;
  const manager = new RoomManager({ now: () => now });
  const room = manager.create();
  const sender = manager.join(room.id, { preferredTeam: 'blue' });
  const receiver = manager.join(room.id, { preferredTeam: 'blue' });

  for (let index = 0; index < 80; index++) {
    assert.equal(manager.sendTeamVoiceSignal(room.id, sender.token, {
      targetId: receiver.playerId,
      type: 'ice-candidate',
      signal: { candidate: `candidate-${index}` }
    }).accepted, true);
  }
  assert.throws(() => manager.sendTeamVoiceSignal(room.id, sender.token, {
    targetId: receiver.playerId, type: 'offer', signal: { sdp: 'rate-limited' }
  }), /VOICE_SIGNAL_RATE_LIMITED/);

  now += 10_001;
  assert.equal(manager.sendTeamVoiceSignal(room.id, sender.token, {
    targetId: receiver.playerId, type: 'offer', signal: { sdp: 'window-reset' }
  }).accepted, true);
});

test('P27 chat vocal : coupe le microphone si le joueur relâche avant la permission audio', async () => {
  let resolveCapture;
  const track = { enabled: false, stopped: false, stop() { this.stopped = true; } };
  const chat = new TeamVoiceChat({
    client: {},
    playerId: 'human-a',
    team: 'blue',
    mediaDevices: { getUserMedia: () => new Promise(resolve => { resolveCapture = resolve; }) },
    peerConnectionFactory: () => { throw new Error('no peer expected'); }
  });
  const speaking = chat.beginTalking();
  chat.endTalking();
  resolveCapture({ getAudioTracks: () => [track], getTracks: () => [track] });
  assert.equal(await speaking, false);
  assert.equal(track.enabled, false);
  assert.equal(track.stopped, true);
  chat.dispose();
});

test('P27 chat vocal : ouvre le micro uniquement pendant l’appui et le ferme au relâchement', async () => {
  const track = { enabled: false, stopped: false, stop() { this.stopped = true; } };
  const chat = new TeamVoiceChat({
    client: {},
    playerId: 'human-a',
    team: 'blue',
    mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) },
    peerConnectionFactory: () => { throw new Error('no peer expected'); }
  });
  assert.equal(await chat.beginTalking(), true);
  assert.equal(track.enabled, true);
  chat.endTalking();
  assert.equal(track.enabled, false);
  assert.equal(track.stopped, true);
  chat.dispose();
});

test('P27 chat vocal : inclut le banc mais ignore adversaires, joueurs système et déconnectés', () => {
  const connections = [];
  const chat = new TeamVoiceChat({
    client: {},
    playerId: 'human-z',
    team: 'blue',
    peerConnectionFactory: () => {
      const connection = {
        addTransceiver: () => ({ sender: { replaceTrack: async () => {} } }),
        close() {}
      };
      connections.push(connection);
      return connection;
    }
  });
  chat.syncPeers([
    { id: 'human-b', team: 'blue', isBot: false, connected: true, isOnPitch: false },
    { id: 'opponent-a', team: 'red', isBot: false, connected: true },
    { id: 'system-a', team: 'blue', isBot: true, connected: true },
    { id: 'offline-a', team: 'blue', isBot: false, connected: false }
  ]);
  assert.equal(connections.length, 1);
  assert.deepEqual([...chat.eligiblePeers], ['human-b']);
  chat.dispose();
});
