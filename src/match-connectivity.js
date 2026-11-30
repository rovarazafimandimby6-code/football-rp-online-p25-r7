export const MATCH_MODES = Object.freeze(['season', 'cup', 'friendly']);
export const DEFAULT_RECONNECT_WINDOW_MS = 15_000;

/**
 * A match can run without a network only while the local user is its sole
 * human participant. Merely having human players on either club roster does
 * not make those players participants.
 */
export function resolveMatchConnectivity({ humanParticipantCount = 1 } = {}) {
  if (!Number.isSafeInteger(humanParticipantCount) || humanParticipantCount < 0) {
    throw new Error('INVALID_HUMAN_PARTICIPANT_COUNT');
  }
  const requiresInternet = humanParticipantCount >= 2;
  return {
    humanParticipantCount,
    requiresInternet,
    mode: requiresInternet ? 'online-required' : 'offline-capable',
  };
}

export function resolveHumanAvailability({ connected = false, inMatch = false, available = true } = {}) {
  if (inMatch) return 'occupied';
  if (!available) return 'unavailable';
  if (!connected) return 'disconnected';
  return 'available';
}

/** Pick a real system reserve, preferring the disconnected player's position. */
export function chooseSystemReplacement(teamPlayers, disconnectedPlayer) {
  if (!Array.isArray(teamPlayers) || !disconnectedPlayer || typeof disconnectedPlayer.team !== 'string') return null;
  return teamPlayers
    .filter(player => player && player.isBot === true && player.team === disconnectedPlayer.team && player.isOnPitch === false)
    .sort((a, b) => {
      const roleA = a.role === disconnectedPlayer.role ? 0 : 1;
      const roleB = b.role === disconnectedPlayer.role ? 0 : 1;
      if (roleA !== roleB) return roleA - roleB;
      const ratingA = Number.isFinite(Number(a.rating)) ? Number(a.rating) : 50;
      const ratingB = Number.isFinite(Number(b.rating)) ? Number(b.rating) : 50;
      const targetRating = Number.isFinite(Number(disconnectedPlayer.rating)) ? Number(disconnectedPlayer.rating) : 50;
      return Math.abs(ratingA - targetRating) - Math.abs(ratingB - targetRating)
        || String(a.id).localeCompare(String(b.id));
    })[0] || null;
}

export function reconnectDeadline(now, windowMs = DEFAULT_RECONNECT_WINDOW_MS) {
  if (!Number.isFinite(now) || !Number.isFinite(windowMs) || windowMs < 0) {
    throw new Error('INVALID_RECONNECT_DEADLINE');
  }
  return Math.floor(now + Math.min(30_000, windowMs));
}
