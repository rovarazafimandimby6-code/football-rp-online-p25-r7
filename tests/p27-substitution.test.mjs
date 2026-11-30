import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSubstitution } from '../src/substitution-manager.js';

const outgoing = { id: 'mid-a', team: 'blue', role: 'MID' };
const incoming = { id: 'mid-b', role: 'MID' };
const active = { id: 'career-player', team: 'blue', isControlled: true };

test('P27 remplacement : accepte un changement local de même poste pendant la pause', () => {
  assert.equal(validateSubstitution({ phase: 'paused', outgoing, incoming, activePlayer: active }).ok, true);
});

test('P27 remplacement : autorise une rotation pendant un arrêt confirmé (touche, corner, six mètres ou coup franc)', () => {
  assert.equal(validateSubstitution({ phase: 'stoppage', outgoing, incoming, activePlayer: active }).ok, true);
});

test('P27 remplacement : autorise un changement pendant la courte pause après un but', () => {
  assert.equal(validateSubstitution({ phase: 'goal', outgoing, incoming, activePlayer: active }).ok, true);
});

test('P27 remplacement : refuse un changement pendant le jeu', () => {
  assert.equal(validateSubstitution({ phase: 'playing', outgoing, incoming, activePlayer: active }).code, 'match-not-paused');
});

test('P27 remplacement : protège le footballeur personnel contrôlé', () => {
  assert.equal(validateSubstitution({ phase: 'paused', outgoing: active, incoming, activePlayer: active }).code, 'controlled-player-protected');
});

test('P27 remplacement : autorise une rotation vers un autre poste', () => {
  assert.equal(validateSubstitution({ phase: 'paused', outgoing, incoming: { ...incoming, role: 'DEF' }, activePlayer: active }).ok, true);
});

test('P27 remplacement : bloque le retour avant dix minutes de temps de match', () => {
  const returning = { ...incoming, lastSubstitutedOutAt: 900 };
  assert.equal(validateSubstitution({ phase: 'paused', outgoing, incoming: returning, activePlayer: active, elapsedMatchSeconds: 1499 }).code, 'return-cooldown');
  assert.equal(validateSubstitution({ phase: 'paused', outgoing, incoming: returning, activePlayer: active, elapsedMatchSeconds: 1500 }).ok, true);
});

test('P27 remplacement : autorise les rotations successives sans plafond artificiel', () => {
  assert.equal(validateSubstitution({ phase: 'paused', outgoing, incoming, activePlayer: active, used: 12 }).ok, true);
  assert.equal(validateSubstitution({ phase: 'paused', outgoing, incoming, activePlayer: active, used: 3, limit: 3 }).code, 'substitution-limit');
});

test('P27 remplacement : autorise aussi les changements à la mi-temps', () => {
  assert.equal(validateSubstitution({ phase: 'halftime', outgoing, incoming, activePlayer: active }).ok, true);
});

test('P27 remplacement : refuse les joueurs invalides et les changements en ligne', () => {
  assert.equal(validateSubstitution({ phase: 'paused', outgoing: null, incoming, activePlayer: active }).code, 'invalid-outgoing');
  assert.equal(validateSubstitution({ phase: 'paused', outgoing, incoming, activePlayer: active, online: true }).code, 'online-not-supported');
});
