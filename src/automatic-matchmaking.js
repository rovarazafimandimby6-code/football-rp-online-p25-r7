import { resolveMatchConnectivity } from './match-connectivity.js';

/**
 * Finds active match rooms that already contain at least one other human.
 * System players do not count: a solo room is never an online matchmaking target.
 */
export function listJoinableHumanMatchRooms(rooms) {
  if (!Array.isArray(rooms)) return [];
  return rooms
    .filter(room => {
      if (!room || !/^[a-f0-9]{12}$/i.test(String(room.id || ''))) return false;
      if (!['lobby', 'playing'].includes(room.phase)) return false;
      const blue = Number(room.humanCounts?.blue);
      const red = Number(room.humanCounts?.red);
      const total = Number.isSafeInteger(room.totalHumans)
        ? room.totalHumans
        : (Number.isSafeInteger(blue) ? blue : 0) + (Number.isSafeInteger(red) ? red : 0);
      return total >= 0 && total < 10
        && resolveMatchConnectivity({ humanParticipantCount: total + 1 }).requiresInternet;
    })
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
}
