const clamp = (value, min, max) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));

/** Choisit un geste lisible selon la maîtrise technique et la position du défenseur. */
export function chooseSkillMove(player, opponent = null) {
  const control = clamp(Number(player?.attributes?.control ?? 50), 1, 99);
  const pace = clamp(Number(player?.attributes?.pace ?? 50), 1, 99);
  let side = 1;
  if (opponent?.pos && player?.pos) {
    const dx = opponent.pos.x - player.pos.x;
    const dz = opponent.pos.z - player.pos.z;
    const rightX = Math.cos(Number(player.facing) || 0);
    const rightZ = -Math.sin(Number(player.facing) || 0);
    side = (dx * rightX + dz * rightZ) >= 0 ? -1 : 1;
  }
  if (control >= 88) return { id: 'roulette', label: 'ROULETTE', side, duration: 0.78 };
  if (control >= 72) return { id: 'stepover', label: 'PASSEMENT DE JAMBES', side, duration: 0.72 };
  if (control >= 55 && pace >= 55) return { id: 'double-touch', label: 'DOUBLE CONTACT', side, duration: 0.62 };
  return { id: 'body-feint', label: 'FEINTE DE CORPS', side, duration: 0.58 };
}
