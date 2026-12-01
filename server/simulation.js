import { classifyTackle } from '../src/referee.js';
import {
  dribbleLead, paceSpeedFactor, paceAccelerationRate, shootingPowerFactor,
  passingPowerFactor, skillAimError, tackleControlScore, firstTouchDamping,
  roleActionFactor, goalkeeperSaveReach,
} from '../src/gameplay-tuning.js';
import { updateStamina, staminaSpeedFactor } from '../src/stamina.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const FIELD = Object.freeze({ halfLength: 28, halfWidth: 17, goalHalfWidth: 3.3, goalHeight: 2.4, ballRadius: 0.36, playerRadius: 0.62 });

function resetBall(room, x = 0, z = 0) {
  room.ball = { x, y: FIELD.ballRadius, z, vx: 0, vy: 0, vz: 0, ownerId: null, lastTouchTeam: null, pendingPasserId: null };
}

function prepareBallRestart(room) {
  const restart = room.stoppageRestart;
  if (!restart || !['blue', 'red'].includes(restart.team)) {
    room.stoppageRestart = restart ? { ...restart, status: 'unassigned' } : null;
    return false;
  }
  const team = restart.team;
  const direction = room.attackDirection?.[team] || (team === 'blue' ? 1 : -1);
  let x = Number.isFinite(restart.x) ? restart.x : 0;
  let z = Number.isFinite(restart.z) ? restart.z : 0;
  if (restart.type === 'throw-in') {
    x = clamp(x, -FIELD.halfLength + 1, FIELD.halfLength - 1);
    z = Math.sign(z || 1) * (FIELD.halfWidth - 1.1);
  } else if (restart.type === 'corner') {
    x = direction * (FIELD.halfLength - 0.8);
    z = Math.sign(z || 1) * (FIELD.halfWidth - 0.8);
  } else if (restart.type === 'goal-kick') {
    x = -direction * (FIELD.halfLength - 5);
    z = 0;
  } else if (restart.type === 'penalty') {
    x = direction * (FIELD.halfLength - 11);
    z = 0;
  } else if (restart.type === 'free-kick') {
    x = clamp(x, -FIELD.halfLength + 2, FIELD.halfLength - 2);
    z = clamp(z, -FIELD.halfWidth + 2, FIELD.halfWidth - 2);
  } else {
    room.stoppageRestart = { ...restart, status: 'unsupported' };
    return false;
  }
  const active = [...room.players.values()].filter(player =>
    player.team === team && player.isOnPitch !== false && (player.connected || player.aiControlled || player.isBot)
  );
  const penaltyHumanTaker = restart.type === 'penalty'
    ? active.filter(player => !player.isBot && player.connected && player.role !== 'GK').sort((a, b) =>
        Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)
      )[0]
    : null;
  const taker = restart.type === 'goal-kick'
    ? active.find(player => player.role === 'GK') || active[0]
    : penaltyHumanTaker || active.filter(player => player.role !== 'GK').sort((a, b) =>
        Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)
      )[0] || active[0];
  if (!taker) {
    room.stoppageRestart = { ...restart, status: 'no-taker', x, z };
    return false;
  }
  const activePlayers = [...room.players.values()].filter(player =>
    player.isOnPitch !== false && (player.connected || player.aiControlled || player.isBot)
  );
  for (const player of activePlayers) {
    player.input = { x: 0, z: 0, sprint: false };
    player.vx = 0;
    player.vz = 0;
    if (player.id === taker.id) continue;
    const playerDirection = room.attackDirection?.[player.team] || (player.team === 'blue' ? 1 : -1);
    if (player.role === 'GK') {
      player.x = -playerDirection * (FIELD.halfLength - 1.8);
      player.z = clamp(z * 0.18, -2.2, 2.2);
      player.facing = playerDirection * Math.PI / 2;
      continue;
    }
    const lane = clamp((Number.isInteger(player.slot) ? player.slot : 2) - 2, -2, 2);
    const side = Math.sign(z || 1);
    if (restart.type === 'throw-in') {
      if (player.team === team) {
        const depth = player.role === 'FWD' ? 5.5 : player.role === 'MID' ? 1.5 : -2.5;
        player.x = clamp(x + direction * depth + lane * 0.55, -FIELD.halfLength + 1.2, FIELD.halfLength - 1.2);
        player.z = z - side * (3.2 + Math.abs(lane) * 0.45);
        player.facing = side > 0 ? Math.PI : 0;
      } else {
        player.x = clamp(x - direction * (2.2 + Math.abs(lane) * 0.9), -FIELD.halfLength + 1.2, FIELD.halfLength - 1.2);
        player.z = z - side * (1.4 + Math.abs(lane) * 0.35);
        player.facing = Math.atan2(x - player.x, z - player.z);
      }
    } else if (restart.type === 'corner') {
      const depth = (2 - Math.abs(lane)) * 1.7;
      player.x = direction * (FIELD.halfLength - (player.team === team ? 4.2 : 5.8) - depth);
      player.z = lane * (player.team === team ? 2.25 : 2.05);
      // Les deux lignes regardent le point de corner pour suivre le ballon
      // et garder une orientation cohérente pendant la remise en jeu.
      player.facing = Math.atan2(x - player.x, z - player.z);
    } else if (restart.type === 'free-kick') {
      if (player.team === team) {
        const depth = player.role === 'FWD' ? 5.5 : player.role === 'MID' ? 2.5 : -2.5;
        player.x = clamp(x + direction * depth + lane * 0.65, -FIELD.halfLength + 1.2, FIELD.halfLength - 1.2);
        player.z = clamp(z + lane * 1.5, -FIELD.halfWidth + 1.2, FIELD.halfWidth - 1.2);
      } else {
        // The defending line stays at least 3.5 m from the restart point.
        player.x = clamp(x - direction * (3.7 + Math.abs(lane) * 0.35), -FIELD.halfLength + 1.2, FIELD.halfLength - 1.2);
        player.z = clamp(z + lane * 1.05, -FIELD.halfWidth + 1.2, FIELD.halfWidth - 1.2);
      }
      player.facing = Math.atan2(x - player.x, z - player.z);
    } else {
      if (player.team === team) {
        const depth = player.role === 'DEF' ? 17 : player.role === 'MID' ? 10 : 4;
        player.x = -direction * depth;
        player.z = lane * 3.35;
        player.facing = direction * Math.PI / 2;
      } else {
        player.x = -direction * (13 + (2 - Math.abs(lane)) * 1.2);
        player.z = lane * 3.0;
        player.facing = Math.atan2(x - player.x, z - player.z);
      }
    }
  }
  taker.x = x;
  taker.z = z;
  taker.facing = restart.type === 'throw-in'
    ? (Math.sign(z) > 0 ? Math.PI : 0)
    : restart.type === 'corner'
      ? Math.atan2(-direction, -Math.sign(z))
      : direction * Math.PI / 2;
  resetBall(room, x, z);
  room.ball.ownerId = taker.id;
  room.ball.lastTouchTeam = team;
  room.ball.lastTouchPlayerId = taker.id;
  room.stoppageRestart = { ...restart, status: 'ready', x, z, takerId: taker.id };
  room.events.push({
    type: 'restart-ready', restartType: restart.type, team,
    playerId: taker.id, x, z, at: room.elapsedMs,
  });
  return true;
}

export function prepareRoomKickoff(room, team) {
  if (!['blue', 'red'].includes(team)) return false;
  room.stoppageMs = 0;
  room.stoppageRestart = null;
  const active = [...room.players.values()].filter(player => player.isOnPitch !== false);
  const candidates = active.filter(player => player.team === team).sort((a, b) => {
    const score = player => (player.role === 'FWD' ? 0 : player.role === 'MID' ? 1 : player.role === 'DEF' ? 2 : 3) + (player.isBot ? 0.15 : 0);
    return score(a) - score(b) || a.slot - b.slot;
  });
  const kicker = candidates[0];
  if (!kicker) return false;
  const direction = room.attackDirection?.[team] || (team === 'blue' ? 1 : -1);
  for (const player of active) {
    const ownKickoff = player.team === team;
    const lane = (Number.isInteger(player.slot) ? player.slot : 2) - 2;
    if (player.role === 'GK') { player.x = (ownKickoff ? -direction : direction) * 24; player.z = 0; }
    else if (ownKickoff && player.id === kicker.id) { player.x = -direction * 0.92; player.z = 0; }
    else if (ownKickoff) {
      const depth = player.role === 'DEF' ? 13 : player.role === 'MID' ? 7 : 7;
      player.x = -direction * depth;
      player.z = lane * (player.role === 'DEF' ? 3.2 : 2.8);
    } else {
      const depth = player.role === 'DEF' ? 13 : 10;
      player.x = direction * depth;
      player.z = lane * 2.5;
    }
    player.vx = 0; player.vz = 0;
    player.input = { x: 0, z: 0, sprint: false };
    player.facing = ownKickoff ? direction * Math.PI / 2 : -direction * Math.PI / 2;
  }
  resetBall(room);
  room.ball.ownerId = null;
  room.kickoffTeam = team;
  room.kickoffPlayerId = kicker.id;
  room.kickoffPending = true;
  const delayMs = clamp(Number(room.kickoffDelayMs) || 0, 0, 3_000);
  const kickoffStartedAt = Number.isFinite(room.lastTickAt) ? room.lastTickAt : Date.now();
  room.kickoffUntil = kickoffStartedAt + delayMs;
  room.kickoffDeadline = room.kickoffUntil;
  if (Number.isFinite(room.startedAt)) room.startedAt += delayMs;
  room.nextKickoffTeam = null;
  return true;
}


function actionPressure(room, player) {
  let nearest = Infinity;
  for (const opponent of room.players.values()) {
    if (opponent.team === player.team || opponent.isOnPitch === false) continue;
    nearest = Math.min(nearest, Math.hypot(opponent.x - player.x, opponent.z - player.z));
  }
  return Number.isFinite(nearest) ? clamp((4.5 - nearest) / 4.5, 0, 1) : 0;
}

function kick(room, player, action, restartType = null) {
  const b = room.ball;
  const pressure = actionPressure(room, player);
  const aimError = skillAimError(
    player, action === 'shoot' ? 'shooting' : 'passing',
    pressure, room.elapsedMs, action === 'shoot' ? 0.22 : 0.28,
  );
  const angle = player.facing + aimError;
  const forwardX = Math.sin(angle);
  const forwardZ = Math.cos(angle);
  const baseSpeed = restartType === 'throw-in' ? 9.5 : restartType === 'corner' ? 14 : restartType === 'goal-kick' ? 16 : action === 'shoot' ? 19 : 11;
  const skillFactor = action === 'shoot' ? shootingPowerFactor(player) : passingPowerFactor(player);
  // Les remises en jeu gardent leur trajectoire calibrée indépendamment du poste.
  const speed = baseSpeed * skillFactor * (restartType ? 1 : roleActionFactor(player, action));
  b.ownerId = null;
  // Preserve the previous teammate touch as the potential assist while the current carrier shoots/passes.
  b.lastTouchPlayerId = player.id;
  b.lastTouchTeam = player.team;
  b.pendingPasserId = action === 'pass' ? player.id : null;
  if (action === 'shoot') { b.lastShotPlayerId = player.id; b.lastShotTeam = player.team; b.lastShotAt = room.elapsedMs; }
  b.vx = forwardX * speed;
  b.vz = forwardZ * speed;
  b.vy = restartType === 'throw-in' ? 3.1 : restartType === 'corner' ? 2.8 : restartType === 'goal-kick' ? 2.2 : action === 'shoot' ? 2.5 : 0.45;
}

export function applyPlayerAction(room, player, action, now) {
  if (!player || !['pass', 'shoot', 'tackle'].includes(action) || !Number.isFinite(now)) return false;
  const lastActionAt = Number.isFinite(player.lastActionAt) ? player.lastActionAt : null;
  if (lastActionAt !== null && (now < lastActionAt || now - lastActionAt < 280)) return false;

  // Une reprise prête reste protégée : l'adversaire ne peut pas tacler
  // le tireur avant que le ballon soit effectivement remis en jeu.
  if (action === 'tackle' && room.stoppageRestart?.status === 'ready') return false;

  // Validate the football situation before consuming the action cooldown.
  // A failed attempt must not block the next legitimate pass, shot or tackle.
  if (action === 'tackle') {
    const owner = room.players.get(room.ball.ownerId);
    if (!owner || owner.team === player.team) return false;
    const distance = Math.hypot(owner.x - player.x, owner.z - player.z);
    if (distance > 1.75) return false;
    const fx = Math.sin(player.facing), fz = Math.cos(player.facing);
    const dx = owner.x - player.x, dz = owner.z - player.z;
    const facing = distance > 0.001 ? (fx * dx + fz * dz) / distance : 1;
    if (facing < -0.25) return false;
    const closingSpeed = Math.hypot(
      (Number(player.vx) || 0) - (Number(owner.vx) || 0),
      (Number(player.vz) || 0) - (Number(owner.vz) || 0)
    );
    const foul = classifyTackle({ tackler: player, victim: owner, distance, closingSpeed });
    if (foul.foul) {
      player.lastActionAt = now;
      player.stats ||= {};
      player.stats.fouls = (player.stats.fouls || 0) + 1;
      room.ball.ownerId = null;
      room.ball.x = owner.x;
      room.ball.y = FIELD.ballRadius;
      room.ball.z = owner.z;
      room.ball.vx = 0;
      room.ball.vy = 0;
      room.ball.vz = 0;
      room.ball.lastTouchPlayerId = owner.id;
      room.ball.lastTouchTeam = owner.team;
      room.ball.pendingPasserId = null;
      room.stoppageMs = Math.max(Number(room.stoppageMs) || 0, 900);
      const attackDirection = room.attackDirection?.[owner.team] || (owner.team === 'blue' ? 1 : -1);
      const distanceToGoal = FIELD.halfLength - attackDirection * owner.x;
      const penaltyAwarded = distanceToGoal >= 0 && distanceToGoal <= 16.5 && Math.abs(owner.z) <= 10.5;
      room.stoppageRestart = {
        type: penaltyAwarded ? 'penalty' : 'free-kick', team: owner.team,
        x: penaltyAwarded ? attackDirection * (FIELD.halfLength - 11) : owner.x,
        z: penaltyAwarded ? 0 : owner.z,
        foulingTeam: player.team, offenderId: player.id, victimId: owner.id,
        reason: foul.reason, at: room.elapsedMs, status: 'pending',
      };
      room.events.push({
        type: 'foul', team: player.team, playerId: player.id,
        victimId: owner.id, reason: foul.reason, restartType: penaltyAwarded ? 'penalty' : 'free-kick',
        restartTeam: owner.team, at: room.elapsedMs,
      });
      room.events.push({
        type: 'restart-awarded', restartType: penaltyAwarded ? 'penalty' : 'free-kick', team: owner.team,
        foulingTeam: player.team, playerId: owner.id, offenderId: player.id,
        x: owner.x, z: owner.z, at: room.elapsedMs,
      });
      return true;
    }
    player.lastActionAt = now;
    const duelScore = tackleControlScore(player, owner, distance, closingSpeed);
    const recoveryReach = clamp(1.15 + duelScore * 0.95, 1.25, 1.7);
    if (distance > recoveryReach) {
      room.events.push({
        type: 'tackle-missed', team: player.team, playerId: player.id,
        opponentId: owner.id, duelScore: Number(duelScore.toFixed(3)), at: room.elapsedMs,
      });
      return true;
    }
    const previousPlayerId = room.ball.lastTouchPlayerId || owner.id;
    const previousTeam = room.ball.lastTouchTeam || owner.team;
    room.ball.previousTouchPlayerId = previousPlayerId;
    room.ball.previousTouchTeam = previousTeam;
    room.ball.previousTouchAt = room.elapsedMs;
    room.ball.ownerId = player.id;
    room.ball.lastTouchPlayerId = player.id;
    room.ball.lastTouchTeam = player.team;
    // Une récupération au duel termine la chaîne de passe précédente.
    room.ball.pendingPasserId = null;
    player.stats ||= {};
    player.stats.tackles = (player.stats.tackles || 0) + 1;
    room.events.push({
      type: 'tackle', team: player.team, playerId: player.id,
      opponentId: owner.id, previousTeam, at: room.elapsedMs,
    });
    room.events.push({
      type: 'possession', team: player.team, playerId: player.id,
      previousPlayerId: owner.id, previousTeam, reason: 'tackle', at: room.elapsedMs,
    });
    return true;
  }
  if (room.ball.ownerId !== player.id) return false;
  const restart = room.stoppageRestart;
  const takingRestart = restart?.status === 'ready' && restart.takerId === player.id;
  const takingThrowIn = takingRestart && restart.type === 'throw-in';
  // Une touche doit être lancée à la main : le tir direct est refusé.
  if (takingThrowIn && action !== 'pass') return false;
  player.lastActionAt = now;
  kick(room, player, action, takingRestart ? restart.type : null);
  if (restart?.status === 'ready' && restart.takerId === player.id) {
    room.stoppageRestart = { ...restart, status: 'taken', takenAt: room.elapsedMs, action };
    room.events.push({ type: 'restart-taken', restartType: restart.type, team: player.team, playerId: player.id, action, at: room.elapsedMs });
  }
  room.events.push({ type: action, team: player.team, playerId: player.id, at: room.elapsedMs });
  return true;
}

export function stepRoomSimulation(room, dt) {
  const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.05);
  // Après un but, conserver un court arrêt de jeu : les joueurs et le ballon
  // restent figés pendant la célébration avant la reprise automatique.
  if (room.goalPauseMs > 0) {
    const wasPaused = room.goalPauseMs > 0;
    room.goalPauseMs = Math.max(0, room.goalPauseMs - safeDt * 1000);
    for (const player of room.players.values()) {
      player.input = { x: 0, z: 0, sprint: false };
      player.vx = 0; player.vz = 0;
    }
    room.ball.vx = 0; room.ball.vy = 0; room.ball.vz = 0;
    if (wasPaused && room.goalPauseMs === 0) {
      // L'équipe qui vient d'encaisser engage depuis le rond central.
      prepareRoomKickoff(room, room.nextKickoffTeam || 'blue');
    }
    return;
  }
  if (room.stoppageMs > 0) {
    room.stoppageMs = Math.max(0, room.stoppageMs - safeDt * 1000);
    for (const player of room.players.values()) {
      player.input = { x: 0, z: 0, sprint: false };
      player.vx = 0; player.vz = 0;
    }
    room.ball.vx = 0; room.ball.vy = 0; room.ball.vz = 0;
    if (room.stoppageMs === 0) prepareBallRestart(room);
    return;
  }
  // Une reprise préparée reste immobile jusqu'au geste du tireur :
  // aucun joueur ne peut emporter le ballon avant la remise en jeu.
  const preparedRestart = room.stoppageRestart;
  if (preparedRestart?.status === 'ready' &&
      preparedRestart.takerId && room.ball.ownerId === preparedRestart.takerId) {
    for (const player of room.players.values()) {
      player.input = { x: 0, z: 0, sprint: false };
      player.vx = 0;
      player.vz = 0;
    }
    room.ball.x = preparedRestart.x;
    room.ball.y = FIELD.ballRadius;
    room.ball.z = preparedRestart.z;
    room.ball.vx = 0;
    room.ball.vy = 0;
    room.ball.vz = 0;
    return;
  }
  const players = [...room.players.values()].filter(p => p.isOnPitch !== false && (p.connected || p.aiControlled));
  for (const p of players) {
    const inputX = Number.isFinite(p.input?.x) ? p.input.x : 0;
    const inputZ = Number.isFinite(p.input?.z) ? p.input.z : 0;
    const moving = Math.hypot(inputX, inputZ) > 0.05;
    if (p.aiControlled) {
      // Disconnected humans remain under average system control; career ratings
      // must not give the fallback controller a competitive speed advantage.
      p.vx = moving ? inputX * 4.6 : 0;
      p.vz = moving ? inputZ * 4.6 : 0;
    } else {
      p.stamina = updateStamina(p, safeDt, {
        sprinting: moving && p.input?.sprint === true,
        effort: room.ball?.ownerId === p.id ? 1.08 : 1,
        endurance: p.attributes?.stamina ?? 55,
      });
      if (moving) {
        const speed = (p.input?.sprint ? 7.2 : 5.2)
          * paceSpeedFactor(p) * staminaSpeedFactor(p.stamina);
        const response = Math.min(1, safeDt * paceAccelerationRate(p));
        p.vx += (inputX * speed - (Number(p.vx) || 0)) * response;
        p.vz += (inputZ * speed - (Number(p.vz) || 0)) * response;
      } else {
        p.vx = 0;
        p.vz = 0;
      }
    }
    p.x = clamp(p.x + p.vx * safeDt, -27.2, 27.2);
    p.z = clamp(p.z + p.vz * safeDt, -16.2, 16.2);
    if (Math.hypot(p.vx, p.vz) > 0.05) p.facing = Math.atan2(p.vx, p.vz);
  }
  for (let i = 0; i < players.length; i++) for (let j = i + 1; j < players.length; j++) {
    const a = players[i], b = players[j];
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
    const min = FIELD.playerRadius * 2;
    if (d > 0.001 && d < min) {
      const push = (min - d) * 0.5 / d;
      a.x -= dx * push; a.z -= dz * push;
      b.x += dx * push; b.z += dz * push;
      // Separation must not push either avatar beyond the playable surface.
      a.x = clamp(a.x, -27.2, 27.2); a.z = clamp(a.z, -16.2, 16.2);
      b.x = clamp(b.x, -27.2, 27.2); b.z = clamp(b.z, -16.2, 16.2);
    }
  }

  const ball = room.ball;
  const owner = ball.ownerId ? room.players.get(ball.ownerId) : null;
  if (owner && owner.isOnPitch !== false && (owner.connected || owner.aiControlled)) {
    const ownerSpeed = Math.hypot(owner.vx || 0, owner.vz || 0);
    const lead = dribbleLead(owner, ownerSpeed, owner.input?.sprint === true);
    ball.x = owner.x + Math.sin(owner.facing) * lead;
    ball.z = owner.z + Math.cos(owner.facing) * lead;
    ball.y = FIELD.ballRadius;
    ball.vx = owner.vx; ball.vy = 0; ball.vz = owner.vz;
  } else {
    ball.ownerId = null;
    const previousBall = { x: ball.x, y: ball.y, z: ball.z, vx: ball.vx, vy: ball.vy, vz: ball.vz };
    ball.vy -= 24 * safeDt;
    ball.x += ball.vx * safeDt;
    ball.y += ball.vy * safeDt;
    ball.z += ball.vz * safeDt;
    if (ball.y <= FIELD.ballRadius) {
      ball.y = FIELD.ballRadius;
      if (ball.vy < -2) ball.vy = -ball.vy * 0.48; else ball.vy = 0;
      const drag = Math.pow(0.22, safeDt);
      ball.vx *= drag; ball.vz *= drag;
    } else {
      const drag = Math.pow(0.84, safeDt);
      ball.vx *= drag; ball.vz *= drag;
    }
    const crossedGoalLine = Math.abs(previousBall.x) <= FIELD.halfLength && Math.abs(ball.x) > FIELD.halfLength;
    const crossedGoalPlane = crossedGoalLine && Math.abs(ball.z) < FIELD.goalHalfWidth + FIELD.ballRadius && ball.y < FIELD.goalHeight + FIELD.ballRadius;
    const shotIsRecent = Number.isFinite(ball.lastShotAt) && room.elapsedMs - ball.lastShotAt >= 0 && room.elapsedMs - ball.lastShotAt <= 8_000;
    const postZ = Math.sign(ball.z || 1) * FIELD.goalHalfWidth;
    const postContact = crossedGoalPlane && Math.abs(Math.abs(ball.z) - FIELD.goalHalfWidth) <= FIELD.ballRadius + 0.12 && ball.y <= FIELD.goalHeight + FIELD.ballRadius;
    const crossbarContact = crossedGoalPlane && Math.abs(ball.z) < FIELD.goalHalfWidth - 0.12 && ball.y + FIELD.ballRadius >= FIELD.goalHeight;
    if (postContact) {
      ball.x = Math.sign(previousBall.x || ball.x) * (FIELD.halfLength - 0.05);
      ball.vx = -Math.sign(previousBall.x || ball.x) * Math.max(2, Math.abs(previousBall.vx) * 0.58);
      ball.vz = Math.sign(ball.z - postZ || 1) * Math.max(1.5, Math.abs(previousBall.vz) * 0.55 + 1.2);
      ball.ownerId = null;
      room.events.push({ type: 'goalpost', side: ball.x > 0 ? 'right' : 'left', post: ball.z > 0 ? 'upper' : 'lower', shooterId: shotIsRecent ? ball.lastShotPlayerId || null : null, shotAt: shotIsRecent ? ball.lastShotAt : null, at: room.elapsedMs });
    } else if (crossbarContact) {
      ball.x = Math.sign(previousBall.x || ball.x) * (FIELD.halfLength - 0.05);
      ball.vx = -Math.sign(previousBall.x || ball.x) * Math.max(2, Math.abs(previousBall.vx) * 0.58);
      ball.vy = -Math.max(1.5, Math.abs(previousBall.vy) * 0.45);
      ball.ownerId = null;
      room.events.push({ type: 'crossbar', side: ball.x > 0 ? 'right' : 'left', shooterId: shotIsRecent ? ball.lastShotPlayerId || null : null, shotAt: shotIsRecent ? ball.lastShotAt : null, at: room.elapsedMs });
    }
    if (!postContact && !crossbarContact && crossedGoalLine && Math.abs(ball.x) > FIELD.halfLength && Math.abs(ball.z) < FIELD.goalHalfWidth && ball.y < FIELD.goalHeight - FIELD.ballRadius) {
      const scorer = ball.x > 0 ? (room.attackDirection?.blue === 1 ? 'blue' : 'red') : (room.attackDirection?.red === -1 ? 'red' : 'blue');
      room.score[scorer]++;
      const scorerPlayer = room.players.get(ball.lastTouchPlayerId);
      if (scorerPlayer && scorerPlayer.team === scorer) { scorerPlayer.stats ||= {}; scorerPlayer.stats.goals = (scorerPlayer.stats.goals || 0) + 1; }
      const assistPlayer = room.players.get(ball.previousTouchPlayerId);
      const assistAge = room.elapsedMs - (Number.isFinite(ball.previousTouchAt) ? ball.previousTouchAt : -Infinity);
      if (assistPlayer && assistPlayer.team === scorer && assistPlayer.id !== ball.lastTouchPlayerId && assistAge >= 0 && assistAge <= 12_000) { assistPlayer.stats ||= {}; assistPlayer.stats.assists = (assistPlayer.stats.assists || 0) + 1; }
      const creditedAssist = assistPlayer && assistPlayer.team === scorer && assistPlayer.id !== ball.lastTouchPlayerId && assistAge >= 0 && assistAge <= 12_000 ? assistPlayer : null;
      room.events.push({ type: 'goal', team: scorer, period: room.period || 1, playerId: scorerPlayer?.id || null, assistPlayerId: creditedAssist?.id || null, score: { ...room.score }, at: room.elapsedMs });
      room.nextKickoffTeam = scorer === 'blue' ? 'red' : 'blue';
      resetBall(room);
      room.goalPauseMs = 1800;
    } else if (!postContact && !crossbarContact && (Math.abs(ball.x) > FIELD.halfLength + 1 || Math.abs(ball.z) > FIELD.halfWidth + 1)) {
      // Keep touch history before resetBall clears it.
      const outPosition = { x: ball.x, y: ball.y, z: ball.z };
      const lastTouchPlayerId = ball.lastTouchPlayerId || null;
      const lastShotPlayerId = ball.lastShotPlayerId || null;
      const lastShotAt = ball.lastShotAt;
      const lastShotTeam = ball.lastShotTeam || null;
      const lastTouchTeam = ball.lastTouchTeam || room.players.get(lastTouchPlayerId)?.team || null;
      const crossedSideLine = Math.abs(ball.z) > FIELD.halfWidth + 1;
      const endSide = ball.x >= 0 ? 'right' : 'left';
      const attackingTeam = endSide === 'right'
        ? (room.attackDirection?.blue === 1 ? 'blue' : 'red')
        : (room.attackDirection?.red === -1 ? 'red' : 'blue');
      const defendingTeam = attackingTeam === 'blue' ? 'red' : 'blue';
      const restart = crossedSideLine
        ? { type: 'throw-in', team: lastTouchTeam ? (lastTouchTeam === 'blue' ? 'red' : 'blue') : null }
        : lastTouchTeam === defendingTeam
          ? { type: 'corner', team: attackingTeam }
          : { type: 'goal-kick', team: defendingTeam };
      room.stoppageMs = 2_500;
      room.stoppageRestart = {
        ...restart, at: room.elapsedMs,
        x: clamp(ball.x, -FIELD.halfLength, FIELD.halfLength),
        z: clamp(ball.z, -FIELD.halfWidth, FIELD.halfWidth),
      };
      resetBall(room, room.stoppageRestart.x, room.stoppageRestart.z);
      room.ball.lastTouchTeam = lastTouchTeam;
      room.events.push({ type: 'ball-out', restartType: restart.type, restartTeam: restart.team, lastTouchTeam, at: room.elapsedMs });
      const shooter = room.players.get(lastShotPlayerId);
      const shotAge = room.elapsedMs - (Number.isFinite(lastShotAt) ? lastShotAt : -Infinity);
      const attackDirection = room.attackDirection?.[lastShotTeam] || (lastShotTeam === 'red' ? -1 : 1);
      const distanceToGoal = shooter
        ? attackDirection * (attackDirection * FIELD.halfLength - shooter.x)
        : Infinity;
      const missedInFrontOfGoal = attackDirection * outPosition.x > FIELD.halfLength + 1 &&
        Math.abs(outPosition.z) <= FIELD.goalHalfWidth + 3.5 &&
        outPosition.y <= FIELD.goalHeight + 2;
      const clearChance = shooter && ['blue', 'red'].includes(lastShotTeam) &&
        shotAge >= 0 && shotAge <= 8_000 && missedInFrontOfGoal &&
        distanceToGoal >= 0 && distanceToGoal <= 12 && Math.abs(shooter.z) <= 8;
      if (clearChance) room.events.push({
        type: 'one-on-one-miss', shooterId: shooter.id, team: shooter.team,
        shotAt: lastShotAt, x: outPosition.x, y: outPosition.y, z: outPosition.z, at: room.elapsedMs,
      });
      // The restart ball and its stoppage window were already established above.
    } else if (!postContact && !crossbarContact && ball.y < 1.5) {
      let nearest = null, nearestDistance = Infinity;
      for (const p of players) {
        const d = Math.hypot(ball.x - p.x, ball.z - p.z);
        const ballSpeed = Math.hypot(ball.vx, ball.vz);
        const reach = p.role === 'GK' ? goalkeeperSaveReach(d, p, ballSpeed) : 0.95;
        if (d < reach && d < nearestDistance && ballSpeed < (p.role === 'GK' ? 14 : 11)) { nearest = p; nearestDistance = d; }
      }
      if (nearest) {
        const opposingShot = ball.lastShotTeam && ball.lastShotTeam !== nearest.team && room.elapsedMs - (ball.lastShotAt || 0) <= 8_000;
        const opponentLastTouch = ball.lastTouchTeam && ball.lastTouchTeam !== nearest.team;
        const pendingPasserId = ball.pendingPasserId;
        let passIntercepted = false;
        if (pendingPasserId) {
          const passer = room.players.get(pendingPasserId);
          if (passer && passer.id !== nearest.id && passer.team === nearest.team) {
            passer.stats ||= {};
            passer.stats.completedPasses = (passer.stats.completedPasses || 0) + 1;
            room.events.push({ type: 'pass-completed', team: passer.team, playerId: passer.id, receiverId: nearest.id, at: room.elapsedMs });
          } else if (passer && passer.team !== nearest.team) {
            passIntercepted = true;
            room.events.push({
              type: 'pass-intercepted', team: nearest.team,
              passerId: passer.id, playerId: nearest.id,
              previousPlayerId: passer.id, previousTeam: passer.team,
              at: room.elapsedMs,
            });
          }
          // Une réception par le passeur lui-même n'est pas une passe réussie :
          // dans tous les cas, le suivi doit être consommé une seule fois.
          ball.pendingPasserId = null;
        }
        if (opponentLastTouch && nearest.role !== 'GK') {
          nearest.stats ||= {}; nearest.stats.interceptions = (nearest.stats.interceptions || 0) + 1;
          room.events.push({
            type: 'interception', team: nearest.team, playerId: nearest.id,
            previousPlayerId: ball.lastTouchPlayerId || null,
            previousTeam: ball.lastTouchTeam || null,
            reason: passIntercepted ? 'pass-interception' : 'loose-ball-recovery',
            at: room.elapsedMs,
          });
        }
        if (opposingShot && nearest.role === 'GK') {
          nearest.stats ||= {}; nearest.stats.saves = (nearest.stats.saves || 0) + 1;
          room.events.push({ type: 'save', team: nearest.team, playerId: nearest.id, shooterId: ball.lastShotPlayerId || null, shotAt: ball.lastShotAt, shotSpeed: Math.hypot(ball.vx, ball.vz), exceptional: Math.hypot(ball.vx, ball.vz) >= 9.5, at: room.elapsedMs });
          ball.lastShotPlayerId = null; ball.lastShotTeam = null; ball.lastShotAt = null;
        }
        if (opposingShot && nearest.role !== 'GK' &&
            Math.abs(Math.abs(ball.x) - FIELD.halfLength) <= 4 &&
            Math.abs(ball.z) <= FIELD.goalHalfWidth + 2.5) {
          room.events.push({
            type: 'goal-line-clearance', team: nearest.team,
            defenderId: nearest.id, shooterId: ball.lastShotPlayerId || null,
            shotAt: ball.lastShotAt, x: ball.x, y: ball.y, z: ball.z, at: room.elapsedMs,
          });
        }
        ball.ownerId = nearest.id;
        ball.previousTouchPlayerId = ball.lastTouchPlayerId || null;
        ball.previousTouchTeam = ball.lastTouchTeam || null;
        ball.previousTouchAt = room.elapsedMs;
        ball.lastTouchPlayerId = nearest.id;
        ball.lastTouchTeam = nearest.team;
        // Première touche : amortir davantage un ballon lent et abordé de face,
        // sans neutraliser brutalement une passe rapide ou mal maîtrisée.
        const incomingSpeed = Math.hypot(ball.vx, ball.vz);
        const incomingX = incomingSpeed > 0.001 ? -ball.vx / incomingSpeed : Math.sin(nearest.facing || 0);
        const incomingZ = incomingSpeed > 0.001 ? -ball.vz / incomingSpeed : Math.cos(nearest.facing || 0);
        const facingDot = clamp(
          Math.sin(nearest.facing || 0) * incomingX + Math.cos(nearest.facing || 0) * incomingZ,
          -1, 1,
        );
        const orientationQuality = (facingDot + 1) * 0.5;
        const speedQuality = clamp(1 - incomingSpeed / 16, 0.2, 1);
        const touchQuality = speedQuality * (0.75 + orientationQuality * 0.25);
        const damping = firstTouchDamping(nearest, incomingSpeed, facingDot);
        ball.vx *= damping; ball.vy = 0; ball.vz *= damping;
        room.events.push({
          type: 'first-touch', team: nearest.team, playerId: nearest.id,
          previousPlayerId: ball.previousTouchPlayerId,
          previousTeam: ball.previousTouchTeam,
          incomingSpeed: Number(incomingSpeed.toFixed(3)),
          orientationQuality: Number(orientationQuality.toFixed(3)),
          quality: Number(touchQuality.toFixed(3)), at: room.elapsedMs,
        });
        room.events.push({
          type: 'possession', team: nearest.team, playerId: nearest.id,
          previousPlayerId: ball.previousTouchPlayerId || null,
          previousTeam: ball.previousTouchTeam || null,
          reason: passIntercepted
            ? 'pass-interception'
            : 'loose-ball-recovery',
          at: room.elapsedMs,
        });
      }
    }
  }
  if (room.events.length > 40) room.events.splice(0, room.events.length - 40);
}

export function resetRoomBall(room) { resetBall(room); }
