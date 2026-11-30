// Deliberately ordinary football decisions for a disconnected human avatar.
// Stable per player/time bucket so the server stays deterministic across ticks.
function hashRoll(player, elapsedMs, action) {
  const id = String(player?.id ?? 'unknown');
  const bucket = Math.floor(Math.max(0, Number(elapsedMs) || 0) / 850);
  let hash = 2166136261;
  const input = `${id}:${bucket}:${action}`;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

export function averageAiShouldAct(player, elapsedMs, action, probability) {
  const chance = Math.max(0, Math.min(1, Number(probability) || 0));
  return hashRoll(player, elapsedMs, action) < chance;
}

export function averageAiAim(player, elapsedMs, facing, action = 'kick') {
  const roll = hashRoll(player, elapsedMs, `${action}-accuracy`);
  // Up to roughly 23 degrees of error: basic technique with visibly imperfect execution.
  return facing + (roll * 2 - 1) * 0.40;
}

export function averageAiMovement(player, elapsedMs, x, z) {
  const drift = (hashRoll(player, elapsedMs, 'movement') * 2 - 1) * 0.30;
  const scale = 0.70;
  const length = Math.hypot(x, z) || 1;
  const nx = x / length, nz = z / length;
  return {
    x: (nx - nz * drift) * scale,
    z: (nz + nx * drift) * scale,
  };
}


/**
 * Position de soutien/couverture en fonction du poste.
 * depth suit l'axe d'attaque de l'équipe ; lane répartit les couloirs.
 */
export function roleTacticalOffset(role, slot = 2, phase = 'attack') {
  const laneIndex = Math.max(-2, Math.min(2, (Number.isInteger(slot) ? slot : 2) - 2));
  if (role === 'GK') return { depth: -24, lane: laneIndex * 0.25 };
  const profiles = {
    defend: { DEF: { depth: -3.2, width: 3.8 }, MID: { depth: -6.2, width: 3.1 }, FWD: { depth: 2.4, width: 2.8 } },
    loose: { DEF: { depth: -2.8, width: 4.0 }, MID: { depth: 1.5, width: 3.2 }, FWD: { depth: 4.8, width: 2.7 } },
    attack: { DEF: { depth: -2.0, width: 4.2 }, MID: { depth: 3.6, width: 3.4 }, FWD: { depth: 7.4, width: 2.8 } },
  };
  const profile = profiles[phase]?.[role] || profiles.attack.MID;
  return { depth: profile.depth, lane: laneIndex * profile.width };
}


/** Probabilité de duel adaptée au poste, sans rendre un poste passif. */
export function roleTackleProbability(role, baseProbability = 0.4) {
  const base = Math.max(0, Math.min(1, Number(baseProbability) || 0));
  const factor = role === 'DEF' ? 1.25 : role === 'FWD' ? 0.8 : role === 'GK' ? 0 : 1;
  return Math.max(0, Math.min(1, base * factor));
}
