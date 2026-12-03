const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
const attr = (p, key, fallback = 50) => clamp(Number(p?.attributes?.[key] ?? p?.profile?.progression?.attributes?.[key] ?? fallback), 1, 99);

/** Pace rating translated into a visible but bounded movement advantage. */
export function paceSpeedFactor(playerOrPace = 55) {
  const raw = typeof playerOrPace === 'number' ? playerOrPace : attr(playerOrPace, 'pace');
  const pace = clamp(raw, 1, 99);
  return clamp(0.725 + pace * 0.005, 0.75, 1.22);
}

/** Higher pace also means a quicker response when accelerating from low speed. */
export function paceAccelerationRate(playerOrPace = 55) {
  const raw = typeof playerOrPace === 'number' ? playerOrPace : attr(playerOrPace, 'pace');
  return clamp(6 + clamp(raw, 1, 99) * 0.11, 6.1, 16.9);
}


/** Shooting rating changes shot velocity without making elite shots unstoppable. */
export function shootingPowerFactor(player) {
  return clamp(0.88 + attr(player, 'shooting') * 0.0024, 0.88, 1.12);
}

/** Passing rating changes delivery pace; precision is handled separately. */
export function passingPowerFactor(player) {
  return clamp(0.9 + attr(player, 'passing') * 0.002, 0.9, 1.1);
}

/** Attribute-driven contact quality: low control leaves more speed on the ball. */
export function firstTouchDamping(player, ballSpeed, approach = 0) {
  // Keep the familiar soft-touch baseline while letting technique reduce
  // residual ball speed; poor orientation and high incoming pace still matter.
  return clamp(firstTouchRetention(player, ballSpeed, approach) * 0.4, 0.02, 0.72);
}

/** A stable, time-varying side offset makes low-skill deliveries less repeatable. */
export function skillAimError(player, skill = 'passing', pressure = 0, elapsedMs = 0, maxRadians = 0.2) {
  const accuracy = skillAccuracy(player, skill, pressure);
  const phase = (Number.isFinite(elapsedMs) ? elapsedMs : 0) * 0.0017
    + (Number.isFinite(player?.slot) ? player.slot : 0) * 1.731;
  return Math.sin(phase) * (1 - accuracy) * clamp(maxRadians, 0, 0.35);
}

/** Skill-driven ball handling shared by human and AI players. */
export function firstTouchRetention(player, ballSpeed, approach = 0) {
  const control = attr(player, 'control');
  const speedPenalty = clamp(Math.max(0, ballSpeed - 4) / 28, 0, 0.72);
  const bodyPenalty = clamp((0.35 - approach) * 0.22, 0, 0.18);
  return clamp(0.035 + (100 - control) / 100 * 0.22 + speedPenalty + bodyPenalty, 0.025, 0.82);
}

/**
 * First-touch response for a moving ball.
 * approach is body-facing alignment (-1 behind, +1 in front); pressureSide
 * is the nearest defender's lateral position in the receiver's local frame.
 */
export function firstTouchProfile(player, ballSpeed, approach = 0, pressure = 0, pressureSide = 0, contactFoot = 'right', receiverSpeed = 0) {
  const control = attr(player, 'control');
  const technique = control / 100;
  const preferred = player?.preferredFoot || player?.profile?.identity?.preferredFoot || 'right';
  const weakFoot = contactFoot && preferred !== contactFoot;
  const threat = clamp(pressure, 0, 1);
  const side = clamp(pressureSide, -1, 1);
  const orientation = clamp(approach, -1, 1);
  const baseRetention = firstTouchRetention(player, ballSpeed, orientation);
  const balance = attr(player, 'balance', attr(player, 'stamina', 50)) / 100;
  const strength = attr(player, 'strength', attr(player, 'tackling', 50)) / 100;
  const bodyStability = clamp(0.7 + balance * 0.18 + strength * 0.12, 0.78, 1.0);
  // Physical stability slightly cushions the pressure component, not the technical/speed penalties.
  const pressureRetention = (0.075 + (1 - technique) * 0.075) * (1.16 - bodyStability * 0.28);
  // Un joueur lancé doit absorber son propre élan en même temps que celui du ballon.
  // L'équilibre réduit ce surcoût sans l'annuler ; la borne évite une réception punitive.
  const momentum = clamp(receiverSpeed, 0, 12) / 12;
  const momentumPenalty = momentum * (0.018 + (1 - balance) * 0.045);
  const retention = clamp(
    baseRetention + threat * pressureRetention + (weakFoot ? 0.045 : 0) + momentumPenalty,
    0.025, 0.9
  );
  const redirect = clamp((0.1 + technique * 0.16) * (1 - Math.max(0, orientation) * 0.25)
    * (weakFoot ? 0.72 : 1), 0.06, 0.28);
  // Small lateral outlet moves the first touch away from the nearest opponent.
  const lateralOutlet = side === 0 ? 0 : -Math.sign(side) * threat * (0.035 + technique * 0.075);
  return { retention, redirect, lateralOutlet, pressure: threat, weakFoot: Boolean(weakFoot), momentumPenalty };
}

export function dribbleLead(player, speed = 0, sprinting = false) {
  const control = attr(player, 'control');
  const base = 0.48 + control / 100 * 0.38 + Math.max(0, speed) * 0.018;
  if (!sprinting) return clamp(base, 0.48, 1.12);
  // En sprint, le porteur pousse davantage le ballon devant lui.
  // Le bonus varie selon le poste et le contrôle technique : un attaquant
  // peut attaquer l'espace, tandis qu'un gardien garde une conduite prudente.
  const roleLead = { GK: 0.14, DEF: 0.24, MID: 0.30, FWD: 0.36 }[player?.role] ?? 0.28;
  const controlFactor = 1.15 - control / 200;
  return clamp(base + roleLead * controlFactor, 0.55, 1.58);
}

/** Alternating foot-to-ball touch offsets for a controlled dribble. */
export function dribbleTouchOffset(player, phase, speed = 0) {
  const control = attr(player, 'control');
  const preferred = player?.preferredFoot || player?.profile?.identity?.preferredFoot || 'right';
  const footPhase = (Number.isFinite(phase) ? phase : 0) + (preferred === 'left' ? Math.PI : 0);
  const rhythm = Math.sin(footPhase);
  const intensity = clamp(0.085 + (100 - control) * 0.00045 + Math.max(0, speed) * 0.004, 0.075, 0.16);
  return {
    lateral: rhythm * intensity,
    forward: Math.max(0, Math.cos(footPhase)) * intensity * 0.28
  };
}

/** Duel de tacle : avantage défensif modulé par la maîtrise du porteur et la qualité d'approche. */
export function roleActionFactor(player, action) {
  const role = player?.role;
  const factors = {
    GK: { shoot: 0.97, pass: 0.97, tackle: 1.015 },
    DEF: { shoot: 0.985, pass: 1.015, tackle: 1.045 },
    MID: { shoot: 1.015, pass: 1.045, tackle: 1 },
    FWD: { shoot: 1.045, pass: 0.985, tackle: 0.985 },
  };
  return factors[role]?.[action] ?? 1;
}

export function tackleControlScore(tackler, victim, distance = 1.2, closingSpeed = 0) {
  const defense = attr(tackler, 'defense');
  const control = attr(victim, 'control');
  const victimStrength = attr(victim, 'strength', attr(victim, 'tackling', 50));
  const victimBalance = attr(victim, 'balance', attr(victim, 'stamina', 50));
  const tackling = attr(tackler, 'tackling', defense);
  const rangePenalty = clamp(Math.max(0, distance - 0.45) * 0.24, 0, 0.3);
  const speedBonus = clamp(Math.max(0, closingSpeed - 2) * 0.018, 0, 0.12);
  const physicalResistance = (victimStrength - 50) * 0.0013 + (victimBalance - 50) * 0.0012;
  const technicalScore = 0.38 + (defense - 50) * 0.0035 + (tackling - 50) * 0.0025
    - (control - 50) * 0.0028 - physicalResistance - rangePenalty + speedBonus;
  return clamp(technicalScore * roleActionFactor(tackler, 'tackle'), 0.12, 0.9);
}

/** Physical shoulder duel: strength, balance and ball control influence contact response. */
export function duelContactProfile(player, opponent, closingSpeed = 0) {
  const strength = attr(player, 'strength', attr(player, 'tackling', 50));
  const balance = attr(player, 'balance', attr(player, 'stamina', 50));
  const control = attr(player, 'control');
  const opponentStrength = attr(opponent, 'strength', attr(opponent, 'tackling', 50));
  const opponentBalance = attr(opponent, 'balance', attr(opponent, 'stamina', 50));
  const opponentControl = attr(opponent, 'control');
  const impact = clamp(Math.max(0, closingSpeed) / 8, 0, 1);
  const stability = clamp(0.58 + balance * 0.0032 + strength * 0.0018 + control * 0.0012, 0.72, 1.12);
  const opponentStability = clamp(0.58 + opponentBalance * 0.0032 + opponentStrength * 0.0018 + opponentControl * 0.0012, 0.72, 1.12);
  const mass = clamp(0.82 + strength * 0.004 + balance * 0.0015, 0.9, 1.42);
  const opponentMass = clamp(0.82 + opponentStrength * 0.004 + opponentBalance * 0.0015, 0.9, 1.42);
  return {
    stability,
    opponentStability,
    mass,
    opponentMass,
    impact,
    carrierRetention: clamp(0.68 + control * 0.002 + balance * 0.0015 - impact * 0.12, 0.58, 0.94)
  };
}

/** Portée de prise du gardien : réflexes/prise en main contre vitesse du tir. */
export function goalkeeperSaveReach(distance, goalkeeper, ballSpeed = 0) {
  // P27 V1 n'a pas encore de notes réflexes/prise dédiées : utiliser les
  // notes défensives et de contrôle déjà validées, sans créer de statistique fictive.
  const reflexes = attr(goalkeeper, 'reflexes', attr(goalkeeper, 'goalkeeping', attr(goalkeeper, 'defense', 50)));
  const handling = attr(goalkeeper, 'handling', attr(goalkeeper, 'goalkeeping', attr(goalkeeper, 'control', 50)));
  const skill = (reflexes * 0.65 + handling * 0.35) / 100;
  const reactionPenalty = clamp(Math.max(0, ballSpeed - 8) * 0.025, 0, 0.2);
  return clamp(1.05 + skill * 0.48 - reactionPenalty + Math.max(0, 2.4 - distance) * 0.06, 1.05, 1.65);
}

export function skillAccuracy(player, skill = 'passing', pressure = 0, foot = 'right') {
  const rating = attr(player, skill);
  const preferred = player?.preferredFoot || player?.profile?.identity?.preferredFoot || 'right';
  const footPenalty = foot && preferred !== foot ? 0.12 : 0;
  return clamp(0.72 + rating / 100 * 0.28 - clamp(pressure, 0, 1) * 0.2 - footPenalty, 0.48, 1);
}

export function dominantFootFactor(player, foot) {
  const preferred = player?.preferredFoot || player?.profile?.identity?.preferredFoot || 'right';
  return preferred === foot ? 1 : 0.88;
}

/** Select the contact foot from the ball's lateral position relative to body facing. */
export function strikeFoot(player, ball) {
  const dx = (ball?.pos?.x ?? player?.pos?.x ?? 0) - (player?.pos?.x ?? 0);
  const dz = (ball?.pos?.z ?? player?.pos?.z ?? 0) - (player?.pos?.z ?? 0);
  const facing = Number.isFinite(player?.facing) ? player.facing : 0;
  const lateral = dx * Math.cos(facing) - dz * Math.sin(facing);
  return lateral < 0 ? 'left' : 'right';
}


/** Controlled lateral spin for shots; technical skill and weak-foot contact reduce it. */
export function shotSpin(player, foot = 'right', power = 0.8, aimSide = 0) {
  const shooting = attr(player, 'shooting');
  const control = attr(player, 'control');
  const preferred = player?.preferredFoot || player?.profile?.identity?.preferredFoot || 'right';
  const footQuality = preferred === foot ? 1 : 0.72;
  const side = clamp(aimSide, -1, 1);
  const strength = clamp((0.18 + shooting / 160 + control / 500) * clamp(power, 0, 1) * footQuality, 0.12, 0.95);
  return clamp(side * strength, -0.95, 0.95);
}

/** Bounded Magnus-like lateral acceleration for a spinning airborne/rolling ball. */
export function spinAcceleration(velocity, spin) {
  const vx = Number.isFinite(velocity?.x) ? velocity.x : 0;
  const vz = Number.isFinite(velocity?.z) ? velocity.z : 0;
  const speed = Math.hypot(vx, vz);
  const s = clamp(spin, -1, 1);
  const magnitude = Math.min(4.2, speed * 0.16) * s;
  return { x: (vz / (speed || 1)) * magnitude, z: (-vx / (speed || 1)) * magnitude };
}


/**
 * Contextual close-control response against nearby opponents.
 * pressure is 0..1; pressureSide is the opponent's lateral position in the
 * carrier's local frame (-1 left, +1 right). It affects ball placement only.
 */
export function dribbleControlProfile(player, speed = 0, pressure = 0, pressureSide = 0, sprinting = false) {
  const control = attr(player, 'control');
  const safeSpeed = clamp(speed, 0, 12);
  const threat = clamp(pressure, 0, 1);
  const side = clamp(pressureSide, -1, 1);
  const skill = control / 100;
  const strength = attr(player, 'strength', attr(player, 'tackling', 50)) / 100;
  const balance = attr(player, 'balance', attr(player, 'stamina', 50)) / 100;
  const energy = clamp(player?.stamina ?? 1, 0, 1);
  const fatigue = 1 - energy;
  // Force et équilibre protègent, mais la fatigue réduit progressivement cet avantage.
  const shielding = clamp((0.72 + strength * 0.14 + balance * 0.14) * (1 - fatigue * 0.12), 0.72, 1.0);
  const pressureLoss = (0.22 + (1 - skill) * 0.18 + fatigue * 0.055) * (1.18 - shielding * 0.35);
  const leadScale = clamp(
    1 + safeSpeed * 0.006 + threat * (0.12 - skill * 0.2) + (sprinting ? 0.035 : 0),
    0.86, 1.22
  );
  const touchRateScale = clamp(
    1.04 + skill * 0.12 - threat * pressureLoss - (sprinting ? 0.12 : 0),
    0.62, 1.16
  );
  // Le ballon s'écarte du défenseur ; la qualité physique reste un avantage borné.
  const shieldOffset = side === 0 ? 0 : -Math.sign(side) * threat * (0.025 + skill * 0.065) * shielding;
  return { leadScale, touchRateScale, shieldOffset, pressure: threat, shielding };
}
