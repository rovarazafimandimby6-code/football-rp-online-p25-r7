import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseSystemReplacement,
  reconnectDeadline,
  resolveHumanAvailability,
  resolveMatchConnectivity,
} from '../src/match-connectivity.js';

test('P27 connectivité : un match solo reste jouable hors ligne même si les effectifs contiennent des humains indisponibles', () => {
  assert.deepEqual(resolveMatchConnectivity({ humanParticipantCount: 1 }), {
    humanParticipantCount: 1, requiresInternet: false, mode: 'offline-capable',
  });
});

test('P27 connectivité : deux participants humains réels imposent Internet', () => {
  for (const count of [2, 3, 7]) {
    assert.equal(resolveMatchConnectivity({ humanParticipantCount: count }).requiresInternet, true);
  }
});

test('P27 connectivité : refuse un nombre de participants invalide', () => {
  for (const count of [-1, 1.5, Number.NaN, '2']) {
    assert.throws(() => resolveMatchConnectivity({ humanParticipantCount: count }), /INVALID_HUMAN_PARTICIPANT_COUNT/);
  }
});

test('P27 disponibilité : distingue occupation, indisponibilité et déconnexion', () => {
  assert.equal(resolveHumanAvailability({ connected: true, inMatch: true }), 'occupied');
  assert.equal(resolveHumanAvailability({ connected: true, available: false }), 'unavailable');
  assert.equal(resolveHumanAvailability({ connected: false }), 'disconnected');
  assert.equal(resolveHumanAvailability({ connected: true }), 'available');
});

test('P27 remplacement : privilégie une réserve du même poste et du même club', () => {
  const human = { id: 'human-1', team: 'blue', role: 'DEF', rating: 70 };
  const reserve = [
    { id: 'wrong-team', team: 'red', role: 'DEF', isBot: true, isOnPitch: false },
    { id: 'wrong-role', team: 'blue', role: 'FWD', isBot: true, isOnPitch: false },
    { id: 'same-role', team: 'blue', role: 'DEF', isBot: true, isOnPitch: false },
    { id: 'already-playing', team: 'blue', role: 'DEF', isBot: true, isOnPitch: true },
  ];
  assert.equal(chooseSystemReplacement(reserve, human).id, 'same-role');
});

test('P27 reconnexion : borne la fenêtre à 15 secondes par défaut et refuse les temps invalides', () => {
  assert.equal(reconnectDeadline(10_000), 25_000);
  assert.equal(reconnectDeadline(10_000, 60_000), 40_000);
  assert.throws(() => reconnectDeadline(Number.NaN), /INVALID_RECONNECT_DEADLINE/);
});
