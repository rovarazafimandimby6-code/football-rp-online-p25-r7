import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager } from '../server/room-manager.js';
import { OnlineMatchClient } from '../src/online-client.js';
import { recordPeriodStoppage } from '../server/match-clock.js';

function fillTeams(manager, roomId) {
  const joined = [];
  for (let i = 0; i < 6; i++) joined.push(manager.join(roomId, { displayName: `Joueur ${i + 1}` }));
  return joined;
}

test('P27 : les bots complètent un vrai 5 contre 5 et lancent le match dès le premier humain', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const first = manager.join(room.id, { displayName: 'Humain 1' });
  assert.equal(first.state.phase, 'playing');
  assert.deepEqual(first.state.counts, { blue: 5, red: 5 });
  assert.equal(first.state.players.filter(p => p.isBot).length, 13);
  assert.equal(first.state.players.filter(p => p.team === 'blue' && p.isOnPitch !== false).length, 5);
  assert.equal(first.state.players.filter(p => p.team === 'red' && p.isOnPitch !== false).length, 5);
  assert.deepEqual(first.state.players.filter(p => p.team === 'blue' && p.isOnPitch !== false).map(p => p.role).sort(), ['DEF','FWD','FWD','GK','MID'].sort());
  assert.deepEqual(first.state.benchCounts, { blue: 2, red: 2 });
  assert.equal(first.state.players.filter(p => !p.isBot).length, 1);
});


test('P25 R12 : la liste des salons expose uniquement les métadonnées publiques et les comptes humains', () => {
  let now = 10_000;
  const manager = new RoomManager({ now: () => now, roomTtlMs: 5_000 });
  const room = manager.create({ name: 'Salon public' });
  manager.join(room.id, { displayName: 'Joueur A' });
  const listed = manager.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, room.id);
  assert.equal(listed[0].totalHumans, 1);
  assert.equal(listed[0].maxHumans, 10);
  assert.equal('token' in listed[0], false);
  now += 6_000;
  assert.equal(manager.list().length, 0);
});

test('P25 R12 : le client HTTP récupère la liste publique des salons', async () => {
  const client = new OnlineMatchClient({ baseUrl: 'https://game.example', fetchImpl: async url => ({ ok: true, json: async () => ({ rooms: [{ id: 'aabbccddeeff' }] }) }) });
  assert.deepEqual(await client.listRooms(), [{ id: 'aabbccddeeff' }]);
});

test('serveur multijoueur : chaque jeton ne contrôle que son propre joueur', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const players = fillTeams(manager, room.id);
  const own = players[0];
  assert.equal(manager.submitInput(room.id, own.token, { x: 1, z: 0, sprint: true, sequence: 1 }).accepted, true);
  assert.throws(() => manager.submitInput(room.id, 'invalid-token', { x: 0, z: 1, sequence: 1 }), /UNAUTHORIZED/);
  assert.equal(manager.get(room.id).players.find(p => p.id === own.playerId).id, own.playerId);
  assert.equal(manager.get(room.id).players.some(p => 'token' in p), false);
});

test('serveur multijoueur : rejette les entrées anciennes et non numériques', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const players = fillTeams(manager, room.id);
  const token = players[0].token;
  manager.submitInput(room.id, token, { x: 0.5, z: 0, sequence: 2 });
  assert.throws(() => manager.submitInput(room.id, token, { x: 0, z: 1, sequence: 2 }), /STALE_INPUT/);
  assert.throws(() => manager.submitInput(room.id, token, { x: 'NaN', z: 0, sequence: 3 }), /INVALID_INPUT/);
});

test('P27 : le temps de jeu individuel s’accumule uniquement pendant les phases jouées et figure au résultat', () => {
  let now = 10_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create({ durationMinutes: 3 });
  const joined = manager.join(room.id, { displayName: 'Temps de jeu' });
  for (let i = 0; i < 4; i++) { now += 250; manager.tick(0.05); }
  const state = manager.get(room.id);
  const player = state.players.find(candidate => candidate.id === joined.playerId);
  assert.equal(player.matchTimePlayedMs, 1_000);
  assert.equal(player.isOnPitch, true);
  const internal = manager.rooms.get(room.id);
  const resultPlayers = manager.finalizeResult({ ...internal, phase: 'fulltime', result: null, score: { blue: 0, red: 0 } }).players;
  assert.equal(resultPlayers.find(candidate => candidate.playerId === joined.playerId).minutesPlayedMs, 1_000);
});

test('P27 : le 5 contre 5 conserve cinq avatars actifs par équipe après une déconnexion', () => {
  let now = 20_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 100 });
  const room = manager.create();
  const joined = manager.join(room.id);
  now += 150;
  manager.tick(0.05);
  const state = manager.get(room.id);
  assert.deepEqual(state.counts, { blue: 5, red: 5 });
  const disconnected = state.players.find(player => player.id === joined.playerId);
  assert.equal(disconnected.aiControlled, true);
  assert.equal(disconnected.isOnPitch, true);
});

test('P27 rotations : les commandes des joueurs sur le banc sont bloquées', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const joined = manager.join(room.id);
  const player = manager.rooms.get(room.id).players.get(joined.playerId);
  player.isOnPitch = false;
  assert.throws(() => manager.submitInput(room.id, joined.token, { x: 1, z: 0, sequence: 1 }), /PLAYER_ON_BENCH/);
});

test('P27 rotations : changement aux arrêts de jeu, sans quota, avec dix minutes avant retour', () => {
  const manager = new RoomManager({ now: () => 100_000, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id, { displayName: 'Capitaine' });
  const internal = manager.rooms.get(room.id);
  const outgoing = internal.players.get(joined.playerId);
  const incoming = [...internal.players.values()].find(p => p.team === outgoing.team && p.isOnPitch === false);
  assert.ok(incoming);
  assert.throws(() => manager.rotate(room.id, joined.token, { outgoingId: outgoing.id, incomingId: incoming.id }), /NOT_A_STOPPAGE/);
  internal.elapsedMs = 600_000;
  internal.goalPauseMs = 1_500;
  const first = manager.rotate(room.id, joined.token, { outgoingId: outgoing.id, incomingId: incoming.id });
  assert.equal(first.rotated, true);
  assert.equal(outgoing.isOnPitch, false);
  assert.equal(incoming.isOnPitch, true);
  assert.equal(first.state.counts.blue, 5);
  assert.equal(first.state.benchCounts.blue, 2);
  assert.throws(() => manager.rotate(room.id, joined.token, { outgoingId: incoming.id, incomingId: outgoing.id }), /RETURN_COOLDOWN/);
  internal.elapsedMs = 1_200_000;
  const second = manager.rotate(room.id, joined.token, { outgoingId: incoming.id, incomingId: outgoing.id });
  assert.equal(second.rotated, true);
  assert.equal(outgoing.isOnPitch, true);
  assert.equal(incoming.isOnPitch, false);
  assert.equal(second.state.counts.blue, 5);
  assert.equal(second.state.benchCounts.blue, 2);
});

test('P27 rotations : le jeton ne peut pas remplacer un joueur adverse', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const joined = manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  internal.goalPauseMs = 1_000;
  const outgoing = internal.players.get(joined.playerId);
  const rival = [...internal.players.values()].find(p => p.team !== outgoing.team && p.isOnPitch === false);
  assert.throws(() => manager.rotate(room.id, joined.token, { outgoingId: outgoing.id, incomingId: rival.id }), /INVALID_ROTATION_PAIR/);
});

test('client en ligne : envoie une rotation authentifiée au serveur', async () => {
  let call;
  const client = new OnlineMatchClient({ baseUrl: 'https://game.example', fetchImpl: async (url, options) => {
    call = { url, options };
    return { ok: true, json: async () => ({ rotated: true }) };
  } });
  client.roomId = 'aabbccddeeff'; client.token = 'session-token-123456';
  const result = await client.rotate({ outgoingId: 'out-1', incomingId: 'in-2' });
  assert.equal(result.rotated, true);
  assert.match(call.url, /\/rotation$/);
  assert.equal(call.options.headers.authorization, 'Bearer session-token-123456');
  assert.deepEqual(JSON.parse(call.options.body), { outgoingId: 'out-1', incomingId: 'in-2' });
});

test('serveur multijoueur : limite les équipes à cinq joueurs', () => {
  const manager = new RoomManager();
  const room = manager.create();
  for (let i = 0; i < 10; i++) manager.join(room.id);
  assert.equal(manager.get(room.id).players.length, 14);
  assert.throws(() => manager.join(room.id), /ROOM_FULL/);
});

test('P27 : durée réglementaire fixe à quatre minutes même si une autre durée est demandée', () => {
  let now = 1_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create({ durationMinutes: 3 });
  const players = fillTeams(manager, room.id);
  const liveRoom = manager.rooms.get(room.id);
  liveRoom.period = 2;
  now += 240_000;
  for (const player of players) manager.heartbeat(room.id, player.token);
  manager.tick(0.05);
  const state = manager.get(room.id);
  assert.equal(state.phase, 'fulltime');
  assert.equal(state.elapsedMs, 240_000);
});

test('client en ligne : conserve le jeton et numérote les commandes', async () => {
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    calls.push({ url, options });
    const payload = url.endsWith('/join') ? { token: 'secret', playerId: 'p1' } : { accepted: true };
    return { ok: true, json: async () => payload };
  };
  const client = new OnlineMatchClient({ baseUrl: 'https://game.example', fetchImpl: fakeFetch });
  await client.joinRoom('aabbccddeeff');
  await client.sendInput({ x: 0.5, z: -0.5 });
  assert.equal(calls[1].options.headers.authorization, 'Bearer secret');
  assert.equal(JSON.parse(calls[1].options.body).sequence, 1);
});

test('API HTTP : health check et création de salon répondent sans dépendance externe', async () => {
  const { server } = await import('../server/index.js');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Football RP Online/);
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);
    const created = await fetch(`${base}/api/rooms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Test local', durationMinutes: 3 }) });
    assert.equal(created.status, 201);
    const payload = await created.json();
    assert.equal(payload.durationMinutes, 4);
    assert.equal(payload.phase, 'lobby');
    const listed = await fetch(`${base}/api/rooms`);
    assert.equal(listed.status, 200);
    assert.equal((await listed.json()).rooms[0].id, payload.id);
    const resultsPage = await fetch(`${base}/api/results?limit=5&offset=0`);
    assert.equal(resultsPage.status, 200);
    assert.deepEqual((await resultsPage.json()).pagination, { limit: 5, offset: 0, total: 0, hasMore: false, nextOffset: null });
    const invalidResultsPage = await fetch(`${base}/api/results?limit=-1`);
    assert.equal(invalidResultsPage.status, 400);
    assert.equal((await invalidResultsPage.json()).error, 'INVALID_PAGINATION');
    const joined = await fetch(`${base}/api/rooms/${payload.id}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ displayName: 'Joueur test' }) });
    assert.equal(joined.status, 200, await joined.clone().text());
    const player = await joined.json();
    const heartbeat = await fetch(`${base}/api/rooms/${payload.id}/heartbeat`, { method: 'POST', headers: { authorization: `Bearer ${player.token}` } });
    assert.equal(heartbeat.status, 200);
    assert.deepEqual(await heartbeat.json(), { alive: true, nextSequence: 1 });
    const reconnect = await fetch(`${base}/api/rooms/${payload.id}/reconnect`, { method: 'POST', headers: { authorization: `Bearer ${player.token}` } });
    assert.equal(reconnect.status, 200);
    const reconnectPayload = await reconnect.json();
    assert.equal(reconnectPayload.reconnected, true);
    assert.equal(reconnectPayload.nextSequence, 1);
    const initial = await fetch(`${base}/api/rooms/${payload.id}?sinceSequence=-1&afterEventId=0`);
    assert.equal(initial.status, 200);
    assert.equal((await initial.json()).state.id, payload.id);
    const unchanged = await fetch(`${base}/api/rooms/${payload.id}?sinceSequence=0&afterEventId=0`);
    assert.ok([200, 204].includes(unchanged.status));
    if (unchanged.status === 200) assert.equal((await unchanged.json()).state.id, payload.id);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});


test('P24 : les arrivées humaines remplacent les bots sans dépasser cinq joueurs par équipe', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const first = manager.join(room.id, { displayName: 'Humain 1' });
  for (let i = 2; i <= 8; i++) manager.join(room.id, { displayName: `Humain ${i}` });
  const state = manager.get(room.id);
  assert.equal(state.players.filter(p => !p.isBot).length, 8);
  assert.deepEqual(state.counts, { blue: 5, red: 5 });
  assert.equal(state.players.filter(p => p.isBot).length, 6);
  assert.ok(first.token);
});

test('P24 : les bots reçoivent des commandes serveur et déplacent leurs avatars', () => {
  let now = 1000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  const before = joined.state.players.filter(p => p.isBot).map(p => ({ id: p.id, x: p.x, z: p.z }));
  for (let i = 0; i < 12; i++) { now += 50; manager.tick(0.05); }
  const after = manager.get(room.id).players;
  assert.ok(before.some(p => { const q = after.find(v => v.id === p.id); return q && (q.x !== p.x || q.z !== p.z); }));
});

test('P24 : le delta réseau transmet uniquement les nouveaux événements et détecte un snapshot inchangé', () => {
  const manager = new RoomManager();
  const room = manager.create();
  manager.join(room.id);
  const initial = manager.getDelta(room.id, { afterSequence: -1, afterEventId: 0 });
  assert.equal(initial.changed, true);
  const unchanged = manager.getDelta(room.id, { afterSequence: initial.state.sequence, afterEventId: initial.eventCursor });
  assert.equal(unchanged.changed, false);
  assert.deepEqual(unchanged.events, []);
});


test('P24 : restauration de session réutilise le jeton et le joueur sans nouvel enregistrement', async () => {
  const values = new Map();
  const storage = { setItem: (k,v) => values.set(k,v), getItem: k => values.get(k) ?? null, removeItem: k => values.delete(k) };
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ token: 'session-token', playerId: 'player-42' }) });
  const first = new OnlineMatchClient({ baseUrl: 'https://example.test', fetchImpl, storage });
  await first.joinRoom('aabbccddeeff');
  const resumed = new OnlineMatchClient({ baseUrl: 'https://example.test', fetchImpl, storage });
  assert.equal(resumed.restoreSession(), true);
  assert.equal(resumed.roomId, 'aabbccddeeff');
  assert.equal(resumed.token, 'session-token');
  assert.equal(resumed.playerId, 'player-42');
});

test('serveur multijoueur : un jeton absent ou nul ne peut jamais authentifier un bot', () => {
  const manager = new RoomManager();
  const room = manager.create();
  manager.join(room.id);
  assert.throws(() => manager.authenticate(room.id, null), /UNAUTHORIZED/);
  assert.throws(() => manager.authenticate(room.id, undefined), /UNAUTHORIZED/);
});

test('serveur multijoueur : un essai d’action invalide ne consomme pas le délai de récupération', () => {
  const manager = new RoomManager({ now: () => 10_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  const state = manager.get(room.id);
  const human = state.players.find(player => player.id === joined.playerId);
  const opponent = state.players.find(player => player.team !== human.team);
  const internalRoom = manager.rooms.get(room.id);
  const internalHuman = internalRoom.players.get(human.id);
  const internalOpponent = internalRoom.players.get(opponent.id);
  internalRoom.ball.ownerId = internalOpponent.id;
  internalOpponent.x = internalHuman.x + 8;
  assert.equal(manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 1, action: 'tackle' }).actionAccepted, false);
  internalOpponent.x = internalHuman.x + 1;
  internalOpponent.z = internalHuman.z;
  internalHuman.facing = Math.PI / 2;
  assert.equal(manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 2, action: 'tackle' }).actionAccepted, true);
});

test('serveur multijoueur : la séquence réseau doit être un entier numérique, pas une chaîne', () => {
  const manager = new RoomManager();
  const room = manager.create();
  const joined = manager.join(room.id);
  assert.throws(() => manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: '1' }), /STALE_INPUT/);
});

test('client en ligne : la séquence de commande survit à une restauration de session', async () => {
  const values = new Map();
  const storage = { setItem: (k,v) => values.set(k,v), getItem: k => values.get(k) ?? null, removeItem: k => values.delete(k) };
  const fetchImpl = async (url) => ({ ok: true, status: 200, json: async () => url.endsWith('/join') ? { token: 'sequence-token-123456', playerId: 'player-seq' } : { accepted: true } });
  const first = new OnlineMatchClient({ baseUrl: 'https://game.example', fetchImpl, storage });
  await first.joinRoom('aabbccddeeff');
  await first.sendInput({ x: 1, z: 0 });
  await first.sendInput({ x: 0, z: 1 });
  const resumed = new OnlineMatchClient({ baseUrl: 'https://game.example', fetchImpl, storage });
  assert.equal(resumed.restoreSession(), true);
  assert.equal(resumed.sequence, 2);
  await resumed.sendInput({ x: -1, z: 0 });
  assert.equal(resumed.sequence, 3);
});

test('serveur multijoueur : un joueur qui a quitté doit se reconnecter avant de reprendre le contrôle', () => {
  let now = 5_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  manager.leave(room.id, joined.token);
  assert.throws(() => manager.submitInput(room.id, joined.token, { x: 1, z: 0, sequence: 1 }), /PLAYER_DISCONNECTED/);
  now += 100;
  const heartbeat = manager.heartbeat(room.id, joined.token);
  assert.equal(heartbeat.alive, true);
  assert.equal(heartbeat.nextSequence, 1);
  assert.equal(manager.submitInput(room.id, joined.token, { x: 1, z: 0, sequence: 1 }).accepted, true);
});

import { stepRoomSimulation } from '../server/simulation.js';

test('P25 R10 : un but déclenche un arrêt de jeu sans déplacement pendant la célébration', () => {
  const manager = new RoomManager({ now: () => 20_000 });
  const room = manager.create();
  manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const player = [...internal.players.values()][0];
  const before = { x: player.x, z: player.z };
  internal.goalPauseMs = 1_800;
  player.input = { x: 1, z: 0, sprint: true };
  stepRoomSimulation(internal, 0.05);
  assert.equal(player.x, before.x);
  assert.equal(player.z, before.z);
  assert.deepEqual(player.input, { x: 0, z: 0, sprint: false });
  assert.equal(internal.goalPauseMs, 1_750);
});

test('P25 R10 : la fin de célébration replace les équipes et remet le ballon au centre', () => {
  const manager = new RoomManager({ now: () => 30_000 });
  const room = manager.create();
  manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const player = [...internal.players.values()].find(p => p.team === 'blue');
  player.x = 27; player.z = 15;
  internal.ball.x = 24; internal.ball.z = 12;
  internal.goalPauseMs = 40;
  stepRoomSimulation(internal, 0.05);
  assert.equal(internal.goalPauseMs, 0);
  assert.ok(player.x < 0);
  assert.ok(Math.abs(player.z) <= 8.5);
  assert.equal(internal.ball.x, 0);
  assert.equal(internal.ball.z, 0);
  assert.equal(internal.ball.ownerId, null);
});

test('P25 R10 : le gardien IA reste sur sa ligne lorsque le ballon est loin', () => {
  const manager = new RoomManager({ now: () => 40_000 });
  const room = manager.create();
  manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const goalkeeper = [...internal.players.values()].find(p => p.isBot && p.role === 'GK' && p.team === 'red');
  assert.ok(goalkeeper);
  internal.ball.x = 12; internal.ball.z = 10;
  const initialX = goalkeeper.x;
  manager.updateBots(internal);
  assert.ok(Math.abs(goalkeeper.x - initialX) < 0.001, 'la décision de placement ne téléporte pas le gardien');
  assert.ok(goalkeeper.input.x > 0, 'le gardien conserve sa ligne devant le but rouge');
  assert.ok(Math.abs(goalkeeper.input.z) < 1, 'le gardien suit le ballon sans quitter son couloir');
});

test('P25 R10 : un bot sous pression cherche un partenaire disponible vers l’avant', () => {
  const manager = new RoomManager({ now: () => 50_000 });
  const room = manager.create();
  manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  internal.kickoffPending = false;
  internal.attackDirection = { blue: -1, red: 1 };
  const carrier = [...internal.players.values()].find(p => p.isBot && p.team === 'red' && p.role !== 'GK');
  const mate = [...internal.players.values()].find(p => p.isBot && p.team === 'red' && p.id !== carrier.id && p.role !== 'GK');
  const opponent = [...internal.players.values()].find(p => p.team === 'blue' && !p.isBot);
  assert.ok(carrier && mate && opponent);
  carrier.role = 'MID'; carrier.isOnPitch = true; carrier.connected = true; carrier.aiControlled = false; carrier.lastActionAt = 0;
  mate.role = 'FWD'; mate.isOnPitch = true;
  carrier.x = 0; carrier.z = 0;
  mate.x = 8; mate.z = 0;
  for (const rival of internal.players.values()) if (rival.team === 'blue' && rival.isBot) { rival.x = -10; rival.z = 8 + rival.slot; }
  opponent.x = -1.2; opponent.z = 0; opponent.connected = true;
  internal.ball.ownerId = carrier.id;
  internal.ball.x = carrier.x; internal.ball.z = carrier.z;
  manager.updateBots(internal);
  assert.equal(internal.ball.ownerId, null, 'la passe libère le ballon');
  assert.ok(internal.ball.vx > 0, 'la passe part vers le partenaire situé dans le sens offensif');
  assert.equal(internal.ball.lastTouchTeam, 'red');
});


test('P25 R12 : le premier polling réseau reçoit un snapshot complet même avant la première séquence', async () => {
  const client = new OnlineMatchClient({ baseUrl: 'https://game.example', fetchImpl: async url => {
    assert.match(url, /sinceSequence=-1/);
    return { ok: true, json: async () => ({ state: { sequence: 0, phase: 'playing' }, events: [], eventCursor: 0, changed: true }) };
  } });
  client.roomId = 'aabbccddeeff';
  const result = await client.pollState();
  assert.equal(result.state.sequence, 0);
  assert.equal(result.state.phase, 'playing');
});

test('P25 R13 : la reconnexion restaure le même avatar et reprend la séquence serveur', () => {
  let now = 12_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 2_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  manager.submitInput(room.id, joined.token, { x: 1, z: 0, sequence: 1 });
  manager.leave(room.id, joined.token);
  now += 500;
  const resumed = manager.reconnect(room.id, joined.token);
  assert.equal(resumed.reconnected, true);
  assert.equal(resumed.nextSequence, 2);
  assert.equal(resumed.state.players.find(p => p.id === joined.playerId).connected, true);
  assert.equal(manager.submitInput(room.id, joined.token, { x: 0, z: 1, sequence: 2 }).accepted, true);
});

test('P27 : une session déconnectée au-delà du délai de grâce garde son avatar IA et peut reprendre avant la fin du match', () => {
  let now = 30_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 1_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  const player = manager.rooms.get(room.id).players.get(joined.playerId);
  manager.leave(room.id, joined.token);
  now += 1_001;
  assert.equal(player.aiControlled, true);
  assert.equal(manager.get(room.id).players.some(p => p.id === joined.playerId), true);
  const resumed = manager.reconnect(room.id, joined.token);
  assert.equal(resumed.reconnected, true);
  assert.equal(player.aiControlled, false);
  assert.equal(player.connected, true);
});

test('P25 R13 : le client restaure la séquence et utilise la route dédiée de reconnexion', async () => {
  const calls = [];
  const client = new OnlineMatchClient({
    baseUrl: 'https://game.test', storage: null,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { status: 200, ok: true, json: async () => ({ alive: true, reconnected: true, nextSequence: 9, state: { sequence: 44 } }) };
    },
  });
  client.roomId = 'abcdef123456'; client.token = 'a'.repeat(32); client.playerId = 'player-1'; client.sequence = 3;
  const result = await client.reconnectSession();
  assert.equal(result.state.sequence, 44);
  assert.equal(client.sequence, 8);
  assert.match(calls[0].url, /\/reconnect$/);
  assert.equal(calls[0].options.headers.authorization, `Bearer ${client.token}`);
});


test('P27 : la mi-temps suspend le jeu puis reprend après 15 secondes réelles', () => {
  let now = 10_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create({ durationMinutes: 3 });
  const joined = manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const controlled = internal.players.get(joined.playerId);
  controlled.input = { x: 1, z: 0, sprint: true };

  now += 120_000;
  manager.tick(0.05);
  let state = manager.get(room.id);
  assert.equal(state.phase, 'halftime');
  assert.equal(state.period, 1);
  assert.equal(state.elapsedMs, 120_000);
  assert.equal(state.halftimeRemainingMs, 15_000);
  assert.deepEqual(controlled.input, { x: 0, z: 0, sprint: false });
  assert.throws(() => manager.submitInput(room.id, joined.token, { x: 1, z: 0, sequence: 1 }), /MATCH_NOT_PLAYING/);

  now += 14_999;
  manager.tick(0.05);
  state = manager.get(room.id);
  assert.equal(state.phase, 'halftime');
  assert.equal(state.period, 1);
  assert.equal(state.elapsedMs, 120_000);

  now += 1;
  manager.tick(0.05);
  state = manager.get(room.id);
  assert.equal(state.phase, 'playing');
  assert.equal(state.period, 2);
  assert.equal(state.elapsedMs, 120_000);
  assert.equal(state.halftimeRemainingMs, 0);
  assert.equal(state.events.some(event => event.type === 'halftime'), true);
  assert.equal(state.events.some(event => event.type === 'second-half'), true);
  assert.deepEqual(state.attackDirection, { blue: -1, red: 1 });
});

test('P27 : la fin du match est calculée après la pause de 15 secondes, pas pendant celle-ci', () => {
  let now = 1_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create({ durationMinutes: 3 });
  manager.join(room.id);
  now += 120_000; manager.tick(0.05);
  now += 15_000; manager.tick(0.05);
  now += 119_999; manager.tick(0.05);
  assert.equal(manager.get(room.id).phase, 'playing');
  now += 1; manager.tick(0.05);
  assert.equal(manager.get(room.id).phase, 'fulltime');
  assert.equal(manager.get(room.id).elapsedMs, 240_000);
});

test('P25 R17 : le résultat final est figé et expose les statistiques par joueur et par équipe', () => {
  let now = 50_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create({ durationMinutes: 3 });
  const joined = manager.join(room.id, { displayName: 'Capitaine test' });
  const internal = manager.rooms.get(room.id);
  const player = internal.players.get(joined.playerId);
  // Une action valide est comptabilisée uniquement après acceptation serveur.
  internal.ball.ownerId = player.id;
  assert.equal(manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 1, action: 'pass' }).actionAccepted, true);
  assert.equal(player.stats.passes, 1);
  // Une tentative impossible ne gonfle pas les statistiques.
  assert.equal(manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 2, action: 'shoot' }).actionAccepted, false);
  assert.equal(player.stats.shots, 0);
  now += 120_000; manager.tick(0.05);
  now += 15_000; manager.tick(0.05);
  now += 120_000; manager.tick(0.05);
  const result = manager.getResult(room.id);
  assert.equal(result.phase, 'fulltime');
  assert.equal(result.durationMs, 240_000);
  assert.equal(result.players.find(p => p.playerId === player.id).stats.passes, 1);
  assert.equal(result.teamStats[player.team].passes, 1);
  assert.equal(manager.get(room.id).result.score.blue, result.score.blue);
  assert.equal(manager.get(room.id).events.some(e => e.type === 'fulltime'), true);
  assert.throws(() => manager.getResult('ffffffffffff'), /ROOM_NOT_FOUND/);
});

test('P25 R17 : le résultat reste indisponible avant la fin réglementaire', () => {
  const manager = new RoomManager();
  const room = manager.create({ durationMinutes: 3 });
  manager.join(room.id);
  assert.throws(() => manager.getResult(room.id), /RESULT_NOT_READY/);
});


test('P27 appel de balle en ligne : un bot sert le coéquipier humain demandeur si la ligne est libre', () => {
  let now = 50_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id, { displayName: 'Appelant' });
  const internal = manager.rooms.get(room.id);
  const human = internal.players.get(joined.playerId);
  const carrier = [...internal.players.values()].find(p => p.isBot && p.team === human.team && p.role !== 'GK');
  assert.ok(carrier);
  carrier.x = 0; carrier.z = 0; carrier.lastActionAt = 0;
  human.x = 8; human.z = 0;
  for (const opponent of internal.players.values()) if (opponent.team !== human.team) { opponent.x = -20; opponent.z = 14; }
  internal.ball.ownerId = carrier.id;
  internal.ball.x = carrier.x; internal.ball.y = 0.36; internal.ball.z = carrier.z;
  const request = manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 1, callForPass: true });
  assert.equal(request.accepted, true);
  assert.equal(internal.events.some(event => event.type === 'call-for-pass' && event.playerId === human.id), true);
  manager.updateBots(internal);
  assert.equal(internal.ball.ownerId, null, 'le bot a exécuté une passe');
  assert.ok(internal.ball.vx > 0, 'la passe vise le partenaire humain situé devant');
  assert.equal(internal.ball.lastTouchTeam, human.team);
});

test('P27 appel de balle en ligne : le serveur borne les demandes répétées', () => {
  let now = 60_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 1, callForPass: true });
  const until = internal.players.get(joined.playerId).callForPassUntil;
  now += 300;
  manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 2, callForPass: true });
  assert.equal(internal.players.get(joined.playerId).callForPassUntil, until);
  assert.equal(internal.events.filter(event => event.type === 'call-for-pass').length, 1);
});


test('P27 appel de balle en ligne : une demande expirée ne déclenche plus de passe', () => {
  let now = 70_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const human = internal.players.get(joined.playerId);
  const carrier = [...internal.players.values()].find(p => p.isBot && p.team === human.team && p.role !== 'GK');
  carrier.x = 0; carrier.z = 0; carrier.lastActionAt = 0;
  human.x = 8; human.z = 0;
  for (const opponent of internal.players.values()) if (opponent.team !== human.team) { opponent.x = -20; opponent.z = 14; }
  internal.ball.ownerId = carrier.id;
  internal.ball.x = 0; internal.ball.y = 0.36; internal.ball.z = 0;
  manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 1, callForPass: true });
  now += 1_601;
  manager.updateBots(internal);
  assert.equal(internal.ball.ownerId, carrier.id, 'le bot conserve le ballon après expiration de la demande');
});

test('P27 appel de balle en ligne : une ligne bloquée ne force pas la passe au demandeur', () => {
  let now = 80_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const human = internal.players.get(joined.playerId);
  const carrier = [...internal.players.values()].find(p => p.isBot && p.team === human.team && p.role !== 'GK');
  carrier.x = 0; carrier.z = 0; carrier.lastActionAt = 0;
  human.x = 8; human.z = 0;
  const blocker = [...internal.players.values()].find(p => p.team !== human.team);
  blocker.x = 4; blocker.z = 0;
  for (const opponent of internal.players.values()) if (opponent.team !== human.team && opponent.id !== blocker.id) { opponent.x = -20; opponent.z = 14; }
  internal.ball.ownerId = carrier.id;
  internal.ball.x = 0; internal.ball.y = 0.36; internal.ball.z = 0;
  manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 1, callForPass: true });
  manager.updateBots(internal);
  assert.equal(internal.ball.ownerId, carrier.id, 'la passe vers le demandeur est refusée si un adversaire coupe la ligne');
});

test('P27 appel de balle en ligne : quitter le salon invalide immédiatement la demande active', () => {
  let now = 90_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const human = internal.players.get(joined.playerId);
  manager.submitInput(room.id, joined.token, { x: 0, z: 0, sequence: 1, callForPass: true });
  assert.ok(human.callForPassUntil > now);
  manager.leave(room.id, joined.token);
  assert.equal(human.callForPassUntil, 0);
});


test('P27 déconnexion : le même avatar passe sous IA moyenne, conserve le ballon et reste dans la simulation', () => {
  let now = 100_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 500 });
  const room = manager.create();
  const joined = manager.join(room.id, { displayName: 'Joueur déconnecté' });
  const internal = manager.rooms.get(room.id);
  const player = internal.players.get(joined.playerId);
  internal.ball.ownerId = player.id;
  const beforeId = player.id;
  manager.leave(room.id, joined.token);
  assert.equal(player.aiControlled, true);
  assert.equal(player.controlMode, 'ai');
  assert.equal(internal.ball.ownerId, beforeId, 'la possession ne doit pas être perdue au changement de contrôleur');
  assert.equal(manager.get(room.id).players.find(p => p.id === beforeId).aiControlled, true);
  now += 1_000;
  manager.tick(0.05);
  assert.equal(internal.players.has(beforeId), true, 'le joueur ne doit pas être supprimé après le délai de grâce');
  assert.equal(internal.ball.ownerId, beforeId);
});

test('P27 déconnexion : la reconnexion après le délai de grâce rend le contrôle au même joueur sans doublon', () => {
  let now = 200_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 100 });
  const room = manager.create();
  const joined = manager.join(room.id, { displayName: 'Retour humain' });
  const internal = manager.rooms.get(room.id);
  const player = internal.players.get(joined.playerId);
  manager.leave(room.id, joined.token);
  now += 5_000;
  const resumed = manager.reconnect(room.id, joined.token);
  assert.equal(resumed.reconnected, true);
  assert.equal(resumed.state.players.filter(p => p.id === joined.playerId).length, 1);
  assert.equal(player.connected, true);
  assert.equal(player.aiControlled, false);
  assert.equal(player.controlMode, 'human');
  assert.ok(resumed.state.events.some(event => event.type === 'control-restored' && event.playerId === joined.playerId));
});

test('P27 déconnexion : une prise en charge IA ne compte pas comme un nouveau bot et conserve les cinq slots', () => {
  let now = 300_000;
  const manager = new RoomManager({ now: () => now });
  const room = manager.create();
  const joined = manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  manager.leave(room.id, joined.token);
  manager.ensureBotCoverage(internal);
  const teamPlayers = [...internal.players.values()].filter(player => player.team === internal.players.get(joined.playerId).team);
  assert.equal(teamPlayers.filter(player => player.isOnPitch !== false).length, 5);
  assert.equal(teamPlayers.filter(player => player.aiControlled).length, 1);
});


test("P27 demande d'entrée depuis le banc : mise en file puis rotation serveur au prochain arrêt", () => {
  let now = 500_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const joined = manager.join(room.id, { displayName: 'Remplaçant' });
  const internal = manager.rooms.get(room.id);
  const requester = internal.players.get(joined.playerId);
  requester.isOnPitch = false;
  requester.controlMode = 'bench';
  const promotedReserve = [...internal.players.values()].find(player => player.team === requester.team && player.isBot && player.isOnPitch === false);
  promotedReserve.isOnPitch = true;
  const activeHuman = {
    id: 'connected-human-teammate', team: requester.team, slot: 50, role: 'MID',
    isBot: false, connected: true, aiControlled: false, isOnPitch: true,
    x: 0, z: 0, facing: 0, matchTimePlayedMs: 0, lastSubstitutedOutAt: null,
    input: { x: 0, z: 0, sprint: false }, stats: {}
  };
  const displacedBot = [...internal.players.values()].find(player => player.team === requester.team && player.isBot && player.isOnPitch !== false);
  displacedBot.isOnPitch = false;
  internal.players.set(activeHuman.id, activeHuman);
  const activeBotsBefore = [...internal.players.values()].filter(player => player.team === requester.team && player.isBot && player.isOnPitch !== false);
  const queued = manager.requestEntry(room.id, joined.token);
  assert.equal(queued.queued, true);
  assert.equal(internal.rotationRequests.length, 1);
  assert.equal(requester.isOnPitch, false);
  assert.equal(manager.requestEntry(room.id, joined.token).duplicate, true);
  internal.elapsedMs = 600_000;
  internal.goalPauseMs = 1_500;
  manager.processRotationRequests(internal);
  assert.equal(requester.isOnPitch, true);
  assert.equal(internal.rotationRequests.length, 0);
  assert.equal(manager.get(room.id).counts[requester.team], 5);
  assert.equal(activeHuman?.isOnPitch, true, 'un humain connecté ne peut pas être remplacé automatiquement');
  assert.ok(activeBotsBefore.some(player => player.isOnPitch === false), 'un joueur IA actif a été remplacé');
  assert.ok(manager.get(room.id).events.some(event => event.type === 'rotation-request-completed' && event.playerId === requester.id));
});

test("P27 demande d'entrée depuis le banc : refus d'un joueur encore sur le terrain", () => {
  const manager = new RoomManager();
  const room = manager.create();
  const joined = manager.join(room.id);
  assert.throws(() => manager.requestEntry(room.id, joined.token), /PLAYER_NOT_ON_BENCH/);
});


test('P27 banc : les réservistes restent hors du terrain après un but et à la mi-temps', () => {
  let now = 900_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const reserve = [...internal.players.values()].find(player => player.isBot && player.isOnPitch === false);
  assert.ok(reserve);
  assert.ok(Math.abs(reserve.z) > 17, 'le banc doit être positionné au-delà de la ligne de touche');
  const benchPosition = { x: reserve.x, z: reserve.z };
  internal.goalPauseMs = 1;
  now += 50;
  manager.tick(0.05);
  assert.deepEqual({ x: reserve.x, z: reserve.z }, benchPosition, 'la reprise après but ne doit pas téléporter le banc sur la pelouse');
  internal.phase = 'halftime';
  internal.halftimeUntil = now;
  now += 5_000;
  manager.tick(0.05);
  assert.deepEqual({ x: reserve.x, z: reserve.z }, benchPosition, 'le changement de côté ne doit pas déplacer les réservistes sur le terrain');
  assert.equal(reserve.isOnPitch, false);
});

test('P27 performances : note individuelle et distinctions calculées sans noter les non-participants', async () => {
  const { calculatePlayerMatchRating, buildMatchPerformance } = await import('../server/player-rating.js');
  const scorer={playerId:'scorer',name:'Buteur',team:'blue',role:'FWD',minutesPlayedMs:180000,stats:{goals:2,assists:0,passes:5,shots:3,tackles:0,saves:0,interceptions:0}};
  const creator={playerId:'creator',name:'Créateur',team:'red',role:'MID',minutesPlayedMs:180000,stats:{goals:0,assists:2,passes:12,shots:1,tackles:2,saves:0,interceptions:1}};
  const reserve={playerId:'reserve',name:'Réserve',team:'blue',role:'DEF',minutesPlayedMs:0,stats:{}};
  assert.ok(calculatePlayerMatchRating(scorer)>calculatePlayerMatchRating(creator));
  assert.equal(calculatePlayerMatchRating(reserve),null);
  const result=buildMatchPerformance([creator,reserve,scorer]);
  assert.equal(result.awards.playerOfMatch.playerId,'scorer');
  assert.equal(result.awards.teamStandouts.red.playerId,'creator');
  assert.equal(result.players.find(p=>p.playerId==='reserve').rating,null);
  assert.equal(result.awards.topPerformers.length,2);
});

test('P27 rapport de match : finalizeResult inclut notes, homme du match et meilleur joueur de chaque équipe', async () => {
  const manager=new RoomManager({now:()=>700000});
  const room=manager.create();
  const joined=manager.join(room.id,{displayName:'Joueur noté'});
  const internal=manager.rooms.get(room.id);
  const player=internal.players.get(joined.playerId);
  player.matchTimePlayedMs=120000; player.stats.goals=1;
  const result=manager.finalizeResult({...internal,phase:'fulltime',result:null,score:{blue:1,red:0}});
  const reportPlayer=result.players.find(p=>p.playerId===joined.playerId);
  assert.equal(typeof reportPlayer.rating,'number');
  assert.equal(result.awards.playerOfMatch.playerId,joined.playerId);
  assert.equal(result.awards.teamStandouts.blue.playerId,joined.playerId);
});

test('P27 mi-temps : chaque équipe confirme via Reprendre et la reprise est immédiate après les deux confirmations', () => {
  let now = 1_000_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const blue = manager.join(room.id, { displayName: 'Bleu', preferredTeam: 'blue' });
  const red = manager.join(room.id, { displayName: 'Rouge', preferredTeam: 'red' });
  const internal = manager.rooms.get(room.id);
  internal.phase = 'halftime';
  internal.period = 1;
  internal.elapsedMs = 120_000;
  internal.startedAt = now - 120_000;
  const originalStartedAt = internal.startedAt;
  internal.halftimeUntil = now + 15_000;
  const first = manager.continueFromHalftime(room.id, blue.token);
  assert.equal(first.ready, true);
  assert.equal(first.resumed, false);
  assert.deepEqual(first.state.halftimeReady, { blue: true, red: false });
  assert.equal(first.state.phase, 'halftime');
  assert.equal(first.state.halftimeRemainingMs, 15_000);
  now += 6_000;
  const second = manager.continueFromHalftime(room.id, red.token);
  assert.equal(second.ready, true);
  assert.equal(second.resumed, true);
  assert.equal(second.state.phase, 'playing');
  assert.equal(second.state.period, 2);
  assert.equal(internal.startedAt, originalStartedAt + 6_000, 'seuls les six secondes réellement écoulées sont exclues du temps de jeu');
  assert.equal(second.state.elapsedMs, 120_000);
  assert.equal(second.state.halftimeRemainingMs, 0);
  assert.deepEqual(second.state.halftimeReady, { blue: false, red: false });
});

test('P27 mi-temps : sans confirmation adverse, le serveur reprend automatiquement à zéro', () => {
  let now = 2_000_000;
  const manager = new RoomManager({ now: () => now, disconnectGraceMs: 300_000 });
  const room = manager.create();
  const blue = manager.join(room.id, { displayName: 'Bleu', preferredTeam: 'blue' });
  const internal = manager.rooms.get(room.id);
  internal.phase = 'halftime';
  internal.period = 1;
  internal.elapsedMs = 120_000;
  internal.halftimeUntil = now + 15_000;
  const waiting = manager.continueFromHalftime(room.id, blue.token);
  assert.equal(waiting.resumed, false);
  now += 14_999;
  manager.tick(0);
  assert.equal(manager.get(room.id).phase, 'halftime');
  now += 1;
  manager.tick(0);
  const resumed = manager.get(room.id);
  assert.equal(resumed.phase, 'playing');
  assert.equal(resumed.period, 2);
  assert.deepEqual(resumed.halftimeReady, { blue: false, red: false });
});


test('P27 mi-temps : la restauration serveur conserve le temps de pause déjà écoulé sans avancer le match', () => {
  let now = 3_000_000;
  const original = new RoomManager({ now: () => now });
  const created = original.create();
  const room = original.rooms.get(created.id);
  room.phase = 'halftime';
  room.period = 1;
  room.elapsedMs = 120_000;
  room.startedAt = now - 120_000;
  room.halftimeDurationMs = 15_000;
  room.halftimeUntil = now + 6_000;
  const snapshot = original.serializeRoom(room);

  // Le serveur redémarre dix secondes plus tard : il ne reste que six secondes de pause.
  now += 10_000;
  const restored = new RoomManager({
    now: () => now,
    roomStore: { readAll: () => [snapshot], save: () => true, delete: () => true }
  });
  const recovered = restored.rooms.get(created.id);
  assert.equal(recovered.halftimeUntil, now + 6_000);
  assert.equal(recovered.elapsedMs, 120_000);

  now += 6_000;
  restored.tick(0);
  assert.equal(recovered.phase, 'playing');
  assert.equal(recovered.period, 2);
  assert.equal(now - recovered.startedAt, 120_000, 'le redémarrage et la mi-temps ne doivent pas ajouter de temps de jeu');

  now += 1_000;
  restored.tick(0);
  assert.equal(recovered.elapsedMs, 121_000);
});

test('P27 coup d’envoi : tirage initial, placement réglementaire et première possession', () => {
  let now = 50_000;
  const manager = new RoomManager({ now: () => now });
  const room = manager.create();
  const joined = manager.join(room.id, { displayName: 'Premier joueur' });
  const internal = manager.rooms.get(room.id);
  const state = joined.state;
  assert.ok(['blue', 'red'].includes(state.kickoffTeam));
  assert.equal(state.kickoffPending, true);
  const kicker = internal.players.get(state.kickoffPlayerId);
  assert.equal(kicker.team, state.kickoffTeam);
  assert.equal(internal.ball.ownerId, null, 'le ballon reste posé au centre avant le premier tick');
  assert.ok(Math.hypot(kicker.x, kicker.z) < 1.1);
  const direction = internal.attackDirection[state.kickoffTeam];
  const opponents = [...internal.players.values()].filter(p => p.team !== state.kickoffTeam && p.isOnPitch !== false);
  assert.ok(opponents.every(p => p.x * direction >= 9.5));
  assert.ok([...internal.players.values()].filter(p => p.team === state.kickoffTeam && p.id !== kicker.id && p.isOnPitch !== false).every(p => p.x * direction <= -0.9));
  now += 50;
  manager.tick(0.05);
  assert.equal(internal.ball.ownerId, kicker.id, 'le joueur désigné obtient la première possession');
  assert.equal(internal.kickoffPending, false);
});

test('P27 coup d’envoi : après un but, l’équipe qui encaisse reprend au centre', () => {
  let now = 90_000;
  const manager = new RoomManager({ now: () => now });
  const room = manager.create();
  manager.join(room.id);
  const internal = manager.rooms.get(room.id);
  const scorer = internal.kickoffTeam;
  internal.score[scorer] = 1;
  internal.nextKickoffTeam = scorer === 'blue' ? 'red' : 'blue';
  internal.goalPauseMs = 50;
  now += 100;
  manager.tick(0.05);
  const conceding = scorer === 'blue' ? 'red' : 'blue';
  assert.equal(internal.kickoffTeam, conceding);
  assert.equal(internal.kickoffPending, true);
  assert.equal(internal.ball.ownerId, null);
  now += 50;
  manager.tick(0.05);
  assert.equal(internal.ball.ownerId, internal.kickoffPlayerId);
});


test('P27 coup d’envoi : le délai de mise en place est exclu du chronomètre', () => {
  let now = 120_000;
  const manager = new RoomManager({ now: () => now, kickoffDelayMs: 1_200 });
  const room = manager.create();
  const joined = manager.join(room.id, { displayName: 'Départ différé' });
  const internal = manager.rooms.get(room.id);
  const kickerId = internal.kickoffPlayerId;
  assert.equal(internal.kickoffPending, true);
  assert.equal(internal.ball.ownerId, null);
  now += 800;
  manager.tick(0.05);
  assert.equal(internal.ball.ownerId, null);
  assert.equal(internal.elapsedMs, 0);
  now += 400;
  manager.tick(0.05);
  assert.equal(internal.ball.ownerId, kickerId);
  assert.equal(internal.elapsedMs, 0);
  assert.ok(internal.events.some(event => event.type === 'kickoff' && event.playerId === kickerId));
});


test('P27 coup d’envoi : le compte à rebours est conservé après restauration serveur', () => {
  let now = 200_000;
  const original = new RoomManager({ now: () => now, kickoffDelayMs: 1_200 });
  const room = original.create();
  original.join(room.id);
  const snapshot = original.serializeRoom(original.rooms.get(room.id));
  const kickerId = snapshot.kickoffPlayerId;
  now += 500;
  const restored = new RoomManager({ now: () => now, roomStore: { readAll: () => [snapshot], save: () => true, delete: () => true } });
  const recovered = restored.rooms.get(room.id);
  assert.equal(recovered.startedAt, now + 700);
  now += 699;
  restored.tick(0.05);
  assert.equal(recovered.ball.ownerId, null);
  now += 1;
  restored.tick(0.05);
  assert.equal(recovered.ball.ownerId, kickerId);
  assert.equal(recovered.elapsedMs, 0);
});


test('P27 : la célébration après un but est exclue du temps de jeu et ajoutée au compteur de sa mi-temps', () => {
  let now = 100_000;
  const manager = new RoomManager({ now: () => now });
  const room = manager.create();
  manager.join(room.id, { displayName: 'Joueur test' });
  const live = manager.rooms.get(room.id);
  assert.equal(live.phase, 'playing');

  // Simule une pause de but de 1,8 seconde arrivant à son terme.
  live.startedAt = now - 50_000;
  live.elapsedMs = 48_200;
  live.lastTickAt = now - 50;
  live.goalPauseMs = 50;
  live.goalPauseStartedAt = now - 1_800;
  const player = [...live.players.values()].find(item => !item.isBot);
  const playedBefore = player.matchTimePlayedMs || 0;

  manager.tick(0.05);

  assert.equal(live.goalPauseMs, 0);
  assert.equal(live.goalPauseStartedAt, null);
  assert.equal(live.elapsedMs, 48_200);
  assert.equal(live.stoppageLedger['first-half'].lostRealMs, 1_800);
  assert.equal(live.stoppageLedger['first-half'].addedDisplayMinutes, 1);
  assert.equal(player.matchTimePlayedMs || 0, playedBefore);
  assert.ok(live.events.some(event => event.type === 'stoppage-recorded' && event.reason === 'goal-pause'));
});


test('P27 replay : un but ouvre un replay serveur commun de quatre secondes avec des images de jeu', () => {
  let now = 500_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  manager.join(created.id, { displayName: 'Replay test' });
  const room = manager.rooms.get(created.id);

  manager.captureReplayFrame(room);
  now += 50;
  room.elapsedMs += 50;
  manager.captureReplayFrame(room);
  room.score.blue = 1;
  manager.beginGoalReplay(room, now);

  const state = manager.get(created.id);
  assert.equal(state.replay.type, 'goal');
  assert.equal(state.replay.status, 'playing');
  assert.equal(state.replay.durationMs, 4_000);
  assert.equal(state.replay.score.blue, 1);
  assert.ok(state.replay.frames.length >= 3);
  assert.ok(state.replay.frames.every(frame => Array.isArray(frame.players) && frame.ball));
  assert.equal(room.goalPauseMs, 4_000);
});


test('P27 replay : la restauration conserve le temps déjà écoulé et la durée restante du replay', () => {
  let now = 700_000;
  const original = new RoomManager({ now: () => now });
  const created = original.create();
  original.join(created.id);
  const room = original.rooms.get(created.id);
  original.captureReplayFrame(room);
  original.beginGoalReplay(room, now);

  now += 1_000;
  room.goalPauseMs = 3_000;
  const snapshot = original.serializeRoom(room);
  now += 5_000;

  const restored = new RoomManager({
    now: () => now,
    roomStore: { readAll: () => [snapshot], save: () => true, delete: () => true }
  });
  const recovered = restored.rooms.get(created.id);
  assert.equal(recovered.goalPauseMs, 3_000);
  assert.equal(recovered.goalPauseStartedAt, now - 1_000);
  assert.equal(recovered.replay.status, 'playing');
  assert.equal(recovered.replay.durationMs, 4_000);
  assert.equal(recovered.replay.startedAt, now - 1_000);
  assert.equal(recovered.replay.endsAt, now + 3_000);
});


test('P27 replay : une parade exceptionnelle déclenche une séquence commune plus courte', () => {
  let now = 900_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  manager.join(created.id);
  const room = manager.rooms.get(created.id);
  manager.captureReplayFrame(room);
  manager.beginReplay(room, now, 'exceptional-save', 3_500);

  const state = manager.get(created.id);
  assert.equal(state.replay.type, 'exceptional-save');
  assert.equal(state.replay.status, 'playing');
  assert.equal(state.replay.durationMs, 3_500);
  assert.equal(state.replay.score.blue, room.score.blue);
  assert.equal(state.replay.score.red, room.score.red);
  assert.equal(room.goalPauseMs, 3_500);
});


test('P27 replay : un poteau déclenche un replay différé après la fenêtre de regroupement', () => {
  let now = 1_000_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  manager.join(created.id);
  const room = manager.rooms.get(created.id);
  room.kickoffPending = false; room.kickoffUntil = 0; room.startedAt = now; room.lastTickAt = now;
  room.kickoffPending = false;
  room.ball.ownerId = null;
  const shooter = [...room.players.values()].find(player => !player.isBot);
  room.ball.x = 27.6; room.ball.y = 0.36; room.ball.z = 3.1;
  room.ball.vx = 10; room.ball.vy = 0; room.ball.vz = 0;
  room.ball.lastShotPlayerId = shooter.id;
  room.ball.lastShotTeam = shooter.team;
  room.ball.lastShotAt = room.elapsedMs;

  now += 50;
  manager.tick(0.05);
  assert.ok(room.events.some(event => event.type === 'goalpost'));
  assert.equal(room.replay?.status, undefined);
  assert.equal(room.pendingReplayOpportunity?.events[0].type, 'goalpost');

  for (let index = 0; index < 18; index++) {
    now += 50;
    manager.tick(0.05);
  }
  assert.equal(room.pendingReplayOpportunity, null);
  assert.equal(room.replay.type, 'woodwork');
  assert.equal(room.replay.status, 'playing');
  assert.equal(room.replay.durationMs, 3_500);
});

test('P27 replay : un but dans la fenêtre de regroupement reste prioritaire sur le montant', () => {
  let now = 2_000_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  manager.join(created.id);
  const room = manager.rooms.get(created.id);
  room.kickoffPending = false; room.kickoffUntil = 0; room.startedAt = now; room.lastTickAt = now;
  room.kickoffPending = false;
  room.ball.ownerId = null;
  const shooter = [...room.players.values()].find(player => !player.isBot);
  room.ball.x = 27.6; room.ball.y = 0.36; room.ball.z = 3.1;
  room.ball.vx = 10; room.ball.vy = 0; room.ball.vz = 0;
  room.ball.lastShotPlayerId = shooter.id;
  room.ball.lastShotTeam = shooter.team;
  room.ball.lastShotAt = room.elapsedMs;
  now += 50;
  manager.tick(0.05);
  assert.ok(room.pendingReplayOpportunity);

  room.ball.x = 27.6; room.ball.y = 0.36; room.ball.z = 0;
  room.ball.vx = 10; room.ball.vy = 0; room.ball.vz = 0;
  now += 50;
  manager.tick(0.05);
  assert.equal(room.pendingReplayOpportunity, null);
  assert.equal(room.replay.type, 'goal');
  assert.equal(room.replay.durationMs, 4_000);
});


test('P27 replay : un face-à-face manqué devient une occasion importante rejouée', () => {
  let now = 3_000_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  manager.join(created.id);
  const room = manager.rooms.get(created.id);
  room.kickoffPending = false; room.kickoffUntil = 0; room.startedAt = now; room.lastTickAt = now;
  room.kickoffPending = false;
  room.ball.ownerId = null;
  const shooter = [...room.players.values()].find(player => !player.isBot);
  shooter.x = 20; shooter.z = 0;
  room.ball = {
    x: 28.8, y: 0.36, z: 5, vx: 10, vy: 0, vz: 0,
    ownerId: null, lastTouchPlayerId: shooter.id, lastTouchTeam: shooter.team,
    lastShotPlayerId: shooter.id, lastShotTeam: shooter.team, lastShotAt: room.elapsedMs,
  };
  now += 50;
  manager.tick(0.05);
  assert.ok(room.events.some(event => event.type === 'one-on-one-miss'));
  assert.equal(room.pendingReplayOpportunity?.events[0].type, 'one-on-one-miss');
  for (let index = 0; index < 18; index++) { now += 50; manager.tick(0.05); }
  assert.equal(room.replay.type, 'important-chance');
  assert.deepEqual(room.replay.actionEvents.map(event => event.type), ['one-on-one-miss']);
});

test('P27 replay : un tir repoussé par un défenseur près de la ligne est regroupé en replay', () => {
  let now = 3_100_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  manager.join(created.id);
  const room = manager.rooms.get(created.id);
  room.kickoffPending = false; room.kickoffUntil = 0; room.startedAt = now; room.lastTickAt = now;
  room.kickoffPending = false;
  room.ball.ownerId = null;
  const shooter = [...room.players.values()].find(player => !player.isBot);
  const defender = [...room.players.values()].find(player => player.team !== shooter.team && player.role === 'DEF');
  for (const player of room.players.values()) { player.x = -20; player.z = 15; player.input = { x: 0, z: 0, sprint: false }; }
  shooter.x = 20; shooter.z = 0;
  defender.x = 27; defender.z = 0; defender.aiControlled = true; defender.connected = false;
  room.ball = {
    x: 27, y: 0.36, z: 0, vx: 1, vy: 0, vz: 0,
    ownerId: null, lastTouchPlayerId: shooter.id, lastTouchTeam: shooter.team,
    lastShotPlayerId: shooter.id, lastShotTeam: shooter.team, lastShotAt: room.elapsedMs,
  };
  now += 50;
  manager.tick(0.05);
  assert.ok(room.events.some(event => event.type === 'goal-line-clearance'));
  assert.equal(room.pendingReplayOpportunity?.events[0].type, 'goal-line-clearance');
  for (let index = 0; index < 18; index++) { now += 50; manager.tick(0.05); }
  assert.equal(room.replay.type, 'important-chance');
  assert.deepEqual(room.replay.actionEvents.map(event => event.type), ['goal-line-clearance']);
});


test('P27 replay : une opportunité en attente reprend sa fenêtre de regroupement après restauration', () => {
  let now = 4_000_000;
  const original = new RoomManager({ now: () => now });
  const created = original.create();
  original.join(created.id);
  const room = original.rooms.get(created.id);
  room.pendingReplayOpportunity = {
    shotKey: 'shooter-1:1200', shooterId: 'shooter-1',
    startedAt: now - 600, lastEventAt: now - 250,
    events: [{ type: 'goalpost', at: 1_200 }],
  };
  const snapshot = original.serializeRoom(room);
  now += 10_000;
  const restored = new RoomManager({
    now: () => now,
    roomStore: { readAll: () => [snapshot], save: () => true, delete: () => true },
  });
  const recovered = restored.rooms.get(created.id);
  assert.equal(recovered.pendingReplayOpportunity.startedAt, now);
  assert.equal(recovered.pendingReplayOpportunity.lastEventAt, now);
  assert.equal(recovered.pendingReplayOpportunity.events.length, 1);
});


test('P27 temps additionnel : chaque période attend son allowance et laisse finir une attaque décisive', () => {
  let now = 4_000_000;
  const manager = new RoomManager({ now: () => now });
  const created = manager.create();
  manager.join(created.id);
  const room = manager.rooms.get(created.id);
  room.kickoffPending = false; room.kickoffUntil = 0;
  const maxMs = room.durationMinutes * 60_000;
  const halfMs = maxMs / 2;
  const first = recordPeriodStoppage(room.stoppageLedger, 'first-half', 12_000);
  room.startedAt = now - (halfMs + first.allowanceRealMs - 1_000);
  room.lastTickAt = now;
  now += 1_100;
  manager.tick(0.05);
  assert.equal(room.phase, 'halftime');
  assert.equal(room.elapsedMs, halfMs + first.allowanceRealMs);

  room.phase = 'playing'; room.period = 2; room.halftimeUntil = null;
  room.kickoffPending = false; room.periodEndPendingSince = null;
  const second = recordPeriodStoppage(room.stoppageLedger, 'second-half', 6_000);
  const fullTimeTarget = maxMs + second.allowanceRealMs;
  const attacker = [...room.players.values()].find(player => player.team === 'blue' && player.isOnPitch !== false);
  attacker.x = 25; attacker.z = 0;
  room.ball.ownerId = attacker.id;
  room.startedAt = now - (fullTimeTarget + 100);
  room.lastTickAt = now;
  now += 50;
  manager.tick(0.05);
  assert.equal(room.phase, 'playing');
  assert.ok(Number.isFinite(room.periodEndPendingSince));

  room.ball.ownerId = null;
  room.ball.x = 0; room.ball.z = 0; room.ball.vx = 0; room.ball.vz = 0;
  now += 50;
  manager.tick(0.05);
  assert.equal(room.phase, 'fulltime');
  assert.equal(room.elapsedMs, fullTimeTarget);
});


test('P27 prolongations : un match nul activé joue deux périodes de 40 secondes séparées par 15 secondes', () => {
  let now = 5_000_000;
  const manager = new RoomManager({ now: () => now, kickoffDelayMs: 0 });
  const created = manager.create({ extraTimeEnabled: true });
  manager.join(created.id);
  const room = manager.rooms.get(created.id);
  const maxMs = room.durationMinutes * 60_000;
  assert.equal(manager.get(created.id).durationMs, maxMs + 80_000);

  room.phase = 'playing'; room.period = 2;
  room.kickoffPending = false; room.kickoffUntil = 0;
  room.ball.ownerId = null; room.pendingReplayOpportunity = null;
  room.startedAt = now - (maxMs - 1_000); room.lastTickAt = now;
  now += 1_100;
  manager.tick(0.05);
  assert.equal(room.phase, 'playing');
  assert.equal(room.period, 3);
  assert.equal(room.elapsedMs, maxMs);
  assert.equal(room.halftimeKind, null);
  assert.equal(room.kickoffPending, true);
  room.kickoffPending = false; room.ball.ownerId = null;
  room.startedAt = now - (maxMs + 39_000); room.lastTickAt = now;
  now += 1_100;
  manager.tick(0.05);
  assert.equal(room.phase, 'halftime');
  assert.equal(room.period, 4);
  assert.equal(room.elapsedMs, maxMs + 40_000);
  assert.equal(room.halftimeKind, 'extra-time-break');

  now += 15_000;
  manager.tick(0.05);
  assert.equal(room.phase, 'playing');
  assert.equal(room.period, 4);
  assert.equal(room.elapsedMs, maxMs + 40_000);
  room.kickoffPending = false; room.ball.ownerId = null;
  room.startedAt = now - (maxMs + 79_000); room.lastTickAt = now;
  now += 1_100;
  manager.tick(0.05);
  assert.equal(room.phase, 'fulltime');
  assert.equal(room.elapsedMs, maxMs + 80_000);
  assert.equal(room.result.outcome, 'draw');
});


test("P27 replay réseau : les images ne sont renvoyées qu'au premier poll de chaque client", () => {
  const manager = new RoomManager();
  const created = manager.create();
  const room = manager.rooms.get(created.id);
  room.replay = {
    id: 'replay-payload-test', type: 'goal', status: 'playing', durationMs: 4_000,
    startedAt: 100, endsAt: 4_100,
    frames: [{ at: 0, ball: { x: 1, y: 0.36, z: 0 }, players: [{ id: 'p1', x: 0, z: 0, y: 0, facing: 0 }] }],
  };
  const first = manager.getDelta(created.id, { afterSequence: -1, afterEventId: 0 });
  assert.equal(first.state.replay.frames.length, 1);
  const next = manager.getDelta(created.id, {
    afterSequence: -1, afterEventId: 0, afterReplayId: 'replay-payload-test',
  });
  assert.equal(next.state.replay.status, 'playing');
  assert.deepEqual(next.state.replay.frames, []);
});
