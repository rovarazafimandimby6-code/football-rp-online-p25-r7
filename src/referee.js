/** Conservative foul classifier shared by local and authoritative match simulation. */
function readPosition(player) {
  return player?.pos && typeof player.pos === 'object' ? player.pos : player;
}

function readVelocity(player) {
  if (player?.vel && typeof player.vel === 'object') return player.vel;
  return { x: player?.vx, z: player?.vz };
}

export function classifyTackle({ tackler, victim, distance, closingSpeed = null }) {
  if (!tackler || !victim || tackler.team === victim.team) return { foul: false, reason: 'no-contact' };
  const tacklerPos = readPosition(tackler);
  const victimPos = readPosition(victim);
  const tx = Number(tacklerPos?.x), tz = Number(tacklerPos?.z);
  const vx = Number(victimPos?.x), vz = Number(victimPos?.z);
  if (![tx, tz, vx, vz].every(Number.isFinite)) return { foul: false, reason: 'invalid-position' };
  const contactDistance = Number.isFinite(distance) ? distance : Math.hypot(tx - vx, tz - vz);
  if (contactDistance > 1.35) return { foul: false, reason: 'no-contact' };

  const dx = tx - vx;
  const dz = tz - vz;
  const len = Math.hypot(dx, dz) || 1;
  const facing = Number.isFinite(victim.facing) ? victim.facing : 0;
  const behind = (dx * Math.sin(facing) + dz * Math.cos(facing)) / len;
  const tacklerVelocity = readVelocity(tackler);
  const victimVelocity = readVelocity(victim);
  const measuredClosingSpeed = Number.isFinite(closingSpeed)
    ? closingSpeed
    : Math.hypot(
        (Number(tacklerVelocity?.x ?? tacklerVelocity?.vx) || 0) - (Number(victimVelocity?.x ?? victimVelocity?.vx) || 0),
        (Number(tacklerVelocity?.z ?? tacklerVelocity?.vz) || 0) - (Number(victimVelocity?.z ?? victimVelocity?.vz) || 0)
      );
  if (behind < -0.2 && measuredClosingSpeed > 2.2) return { foul: true, reason: 'rear-challenge' };
  if (measuredClosingSpeed > 9.5) return { foul: true, reason: 'excessive-force' };
  return { foul: false, reason: 'fair-challenge' };
}
