import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/room-manager.js';

test('P27 rotations serveur : un joueur authentifié fait entrer un réserviste de son équipe à la mi-temps', () => {
  const manager = new RoomManager();
  const created = manager.create();
  const joined = manager.join(created.id, { displayName: 'Capitaine test' });
  const room = manager.rooms.get(created.id);
  room.phase = 'halftime';
  room.elapsedMs = 30 * 60 * 1000;
  assert.equal(manager.publicState(room).rotationAvailable, true);
  const outgoing = [...room.players.values()].find(player => player.team === joined.team && player.isOnPitch !== false && player.isBot);
  const incoming = [...room.players.values()].find(player => player.team === joined.team && player.isOnPitch === false && player.isBot);
  assert.ok(outgoing);
  assert.ok(incoming);
  const outgoingSlot = outgoing.slot;
  const result = manager.rotate(created.id, joined.token, { outgoingId: outgoing.id, incomingId: incoming.id });
  assert.equal(result.rotated, true);
  assert.equal(room.players.get(outgoing.id).isOnPitch, false);
  assert.equal(room.players.get(incoming.id).isOnPitch, true);
  assert.equal(room.players.get(incoming.id).slot, outgoingSlot);
  assert.equal([...room.players.values()].filter(player => player.team === joined.team && player.isOnPitch !== false).length, 5);
});

test('P27 reprise serveur : un bot tireur de touche passe à un partenaire au lieu de tirer', () => {
  const manager = new RoomManager();
  const created = manager.create();
  manager.join(created.id, { displayName: 'Joueur test', preferredTeam: 'blue' });
  const room = manager.rooms.get(created.id);
  const taker = [...room.players.values()].find(player => player.team === 'blue' && player.isBot && player.isOnPitch !== false && player.role !== 'GK');
  assert.ok(taker);
  taker.role = 'FWD';
  taker.x = 18;
  taker.z = 0;
  room.ball.ownerId = taker.id;
  room.ball.x = taker.x;
  room.ball.z = taker.z;
  room.stoppageRestart = { type: 'throw-in', team: 'blue', status: 'ready', takerId: taker.id, x: 18, z: 16 };
  manager.updateBots(room);
  assert.equal(room.stoppageRestart.status, 'taken');
  assert.equal(room.stoppageRestart.action, 'pass');
  assert.ok(room.events.some(event => event.type === 'restart-taken' && event.playerId === taker.id));
});

test('P27 reprises serveur : les bots exécutent un corner et un six mètres par une passe', () => {
  for (const restartType of ['corner', 'goal-kick']) {
    const manager = new RoomManager();
    const created = manager.create();
    manager.join(created.id, { displayName: 'Joueur test', preferredTeam: 'blue' });
    const room = manager.rooms.get(created.id);
    const restartTeam = restartType === 'corner' ? 'blue' : 'red';
    const taker = [...room.players.values()].find(player =>
      player.team === restartTeam &&
      player.isBot &&
      player.isOnPitch !== false &&
      (restartType === 'goal-kick' ? player.role === 'GK' : player.role !== 'GK')
    );
    assert.ok(taker, `tireur disponible pour ${restartType}`);
    if (restartType === 'corner') taker.role = 'FWD';
    taker.x = restartType === 'corner' ? 27.2 : 23;
    taker.z = restartType === 'corner' ? 16.2 : 0;
    taker.facing = restartType === 'corner' ? -Math.PI / 4 : Math.PI / 2;
    room.ball.ownerId = taker.id;
    room.ball.x = taker.x;
    room.ball.z = taker.z;
    room.stoppageRestart = {
      type: restartType,
      team: restartTeam,
      status: 'ready',
      takerId: taker.id,
      x: taker.x,
      z: taker.z,
    };

    manager.updateBots(room);

    assert.equal(room.stoppageRestart.status, 'taken');
    assert.equal(room.stoppageRestart.action, 'pass');
    assert.equal(room.ball.ownerId, null);
    assert.ok(room.ball.vy > 2);
    assert.ok(room.events.some(event =>
      event.type === 'restart-taken' &&
      event.restartType === restartType &&
      event.playerId === taker.id
    ));
  }
});

test('P27 rotations serveur : applique les 10 minutes sur le chronomètre virtuel du match', () => {
  const manager = new RoomManager();
  const created = manager.create();
  const joined = manager.join(created.id, { displayName: 'Capitaine cooldown' });
  const room = manager.rooms.get(created.id);
  room.phase = 'halftime';
  room.elapsedMs = 20_000; // 7 min 30 s virtuelles dans un match de 4 minutes
  const outgoing = [...room.players.values()].find(player => player.team === joined.team && player.isOnPitch !== false && player.isBot);
  const incoming = [...room.players.values()].find(player => player.team === joined.team && player.isOnPitch === false && player.isBot);
  incoming.lastSubstitutedOutAt = 0;
  assert.throws(() => manager.rotate(created.id, joined.token, { outgoingId: outgoing.id, incomingId: incoming.id }), /RETURN_COOLDOWN/);
  room.elapsedMs = 27_000; // 10 min 07 s virtuelles
  assert.equal(manager.rotate(created.id, joined.token, { outgoingId: outgoing.id, incomingId: incoming.id }).rotated, true);
});

test('P27 rotations serveur : refuse le jeton invalide et les réservistes adverses', () => {
  const manager = new RoomManager();
  const created = manager.create();
  const joined = manager.join(created.id, { displayName: 'Joueur test' });
  const room = manager.rooms.get(created.id);
  room.phase = 'halftime';
  const outgoing = [...room.players.values()].find(player => player.team === joined.team && player.isOnPitch !== false && player.isBot);
  const enemyReserve = [...room.players.values()].find(player => player.team !== joined.team && player.isOnPitch === false && player.isBot);
  assert.throws(() => manager.rotate(created.id, 'invalid-token', { outgoingId: outgoing.id, incomingId: enemyReserve.id }), /UNAUTHORIZED/);
  assert.throws(() => manager.rotate(created.id, joined.token, { outgoingId: outgoing.id, incomingId: enemyReserve.id }), /INVALID_ROTATION_PAIR/);
});

test('P27 rotations serveur : un coéquipier ne peut pas remplacer un humain sans son consentement', () => {
  const manager = new RoomManager();
  const created = manager.create();
  const captain = manager.join(created.id, { displayName: 'Capitaine' });
  const teammate = manager.join(created.id, { displayName: 'Coéquipier', preferredTeam: captain.team });
  const room = manager.rooms.get(created.id);
  room.phase = 'halftime';
  const incoming = [...room.players.values()].find(player => player.team === captain.team && player.isBot && player.isOnPitch !== false);
  assert.ok(incoming);
  incoming.isOnPitch = false;
  assert.throws(() => manager.rotate(created.id, captain.token, { outgoingId: teammate.playerId, incomingId: incoming.id }), /OUTGOING_PLAYER_CONSENT_REQUIRED/);
});


test('P27 rotations serveur : autorise une rotation pendant un arrêt confirmé après une sortie de balle', () => {
  const manager = new RoomManager();
  const created = manager.create();
  const joined = manager.join(created.id, { displayName: 'Capitaine arrêt de jeu' });
  const room = manager.rooms.get(created.id);
  room.phase = 'playing';
  room.stoppageMs = 1800;
  room.stoppageRestart = { type: 'throw-in', team: joined.team, at: 12000, x: 0, z: 17 };
  assert.equal(manager.publicState(room).rotationAvailable, true);
  const outgoing = [...room.players.values()].find(player => player.team === joined.team && player.isOnPitch !== false && player.isBot);
  const incoming = [...room.players.values()].find(player => player.team === joined.team && player.isOnPitch === false && player.isBot);
  assert.ok(outgoing && incoming);
  const result = manager.rotate(created.id, joined.token, { outgoingId: outgoing.id, incomingId: incoming.id });
  assert.equal(result.rotated, true);
  assert.equal(room.players.get(outgoing.id).isOnPitch, false);
  assert.equal(room.players.get(incoming.id).isOnPitch, true);
});

test('P27 rotations serveur : traite une demande de retour dès un arrêt sur sortie de balle', () => {
  const manager = new RoomManager();
  const created = manager.create();
  const joined = manager.join(created.id, { displayName: 'Réserviste sur arrêt' });
  const room = manager.rooms.get(created.id);
  const incoming = room.players.get(joined.playerId);
  incoming.isOnPitch = false;
  room.phase = 'playing';
  room.stoppageMs = 1600;
  room.stoppageRestart = { type: 'throw-in', team: joined.team, at: 12000, x: 0, z: 17 };
  const outgoing = [...room.players.values()].find(player =>
    player.team === joined.team && player.isBot && player.isOnPitch !== false
  );
  assert.ok(outgoing);
  const result = manager.requestEntry(created.id, joined.token);
  assert.equal(result.queued, false);
  assert.equal(incoming.isOnPitch, true);
  const completed = room.events.find(event => event.type === 'rotation-request-completed' && event.playerId === incoming.id);
  assert.ok(completed);
  assert.equal(room.players.get(completed.outgoingId)?.isOnPitch, false);

});

test('P27 rotations serveur : traite une demande déjà en attente dès le prochain arrêt de jeu', () => {
  const manager = new RoomManager({ now: () => 50_000 });
  const created = manager.create();
  const joined = manager.join(created.id, { displayName: 'Retour en attente' });
  const room = manager.rooms.get(created.id);
  room.phase = 'playing';
  const incoming = room.players.get(joined.playerId);
  incoming.isOnPitch = false;
  const outgoing = [...room.players.values()].find(player =>
    player.team === joined.team && player.isBot && player.isOnPitch !== false
  );
  assert.ok(outgoing);
  const queued = manager.requestEntry(created.id, joined.token);
  assert.equal(queued.queued, true);
  assert.equal(incoming.isOnPitch, false);
  room.stoppageMs = 1200;
  room.stoppageRestart = { type: 'throw-in', team: joined.team, at: room.elapsedMs, x: 0, z: 17 };
  manager.tick(0);
  assert.equal(incoming.isOnPitch, true);
  const completed = room.events.find(event => event.type === 'rotation-request-completed' && event.playerId === incoming.id);
  assert.ok(completed);
  assert.equal(room.players.get(completed.outgoingId)?.isOnPitch, false);
  assert.equal(room.rotationRequests.length, 0);
});
