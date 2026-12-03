import test from 'node:test';
import assert from 'node:assert/strict';
import { listJoinableHumanMatchRooms } from '../src/automatic-matchmaking.js';

const room = (id, totalHumans, phase = 'playing', updatedAt = 1) => ({
  id, phase, totalHumans, humanCounts: { blue: totalHumans, red: 0 }, updatedAt
});

test('automatic matchmaking ignores empty rooms and system-only squads', () => {
  assert.deepEqual(listJoinableHumanMatchRooms([
    room('aaaaaaaaaaaa', 0),
    room('bbbbbbbbbbbb', 1, 'fulltime')
  ]), []);
});

test('automatic matchmaking chooses active rooms containing another human', () => {
  const rooms = [
    room('aaaaaaaaaaaa', 1, 'playing', 10),
    room('bbbbbbbbbbbb', 2, 'lobby', 20),
    room('cccccccccccc', 10, 'playing', 30),
    room('invalid-id', 1, 'playing', 40)
  ];
  assert.deepEqual(listJoinableHumanMatchRooms(rooms).map(item => item.id), [
    'bbbbbbbbbbbb', 'aaaaaaaaaaaa'
  ]);
});

test('automatic matchmaking handles malformed room data safely', () => {
  assert.deepEqual(listJoinableHumanMatchRooms(null), []);
  assert.deepEqual(listJoinableHumanMatchRooms([null, {}, room('dddddddddddd', 1)]).map(item => item.id), ['dddddddddddd']);
});
