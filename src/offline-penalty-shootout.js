import {
  createPenaltyShootout,
  evaluatePenaltyKick,
  getPenaltyShootoutScore,
  getPenaltyShootoutTurn,
  resolvePenaltyAttempt
} from './penalty-shootout.js';

const TEAM_KEYS = Object.freeze(['blue', 'red']);

function normalizeTeamRoster(roster, team) {
  if (!Array.isArray(roster) || roster.length < 5) throw new Error('OFFLINE_PENALTY_FIVE_PLAYERS_REQUIRED');
  const players = roster.slice(0, 5).map((player, index) => {
    const id = String(player?.id ?? '').trim();
    if (!id) throw new Error('OFFLINE_PENALTY_INVALID_PLAYER');
    return {
      id,
      role: ['GK', 'DEF', 'MID', 'FWD'].includes(player?.role) ? player.role : 'MID',
      attributes: {
        control: Number(player?.attributes?.control ?? player?.attributes?.passing ?? 50),
        shooting: Number(player?.attributes?.shooting ?? 50),
        reflexes: Number(player?.attributes?.reflexes ?? player?.attributes?.defense ?? 50)
      },
      order: index
    };
  });
  if (new Set(players.map(player => player.id)).size !== players.length) {
    throw new Error('OFFLINE_PENALTY_DUPLICATE_PLAYER');
  }
  return players;
}

function systemShot(random) {
  return {
    x: random() * 1.5 - 0.75,
    y: 0.18 + random() * 0.72,
    power: 0.48 + random() * 0.47
  };
}

function systemDive(random) {
  return {
    x: random() * 2 - 1,
    y: 0.08 + random() * 0.88
  };
}

/**
 * Creates a fully local shootout. The user's footballer is included in the
 * blue kicking order; if that footballer is a goalkeeper, they also control
 * blue's saves. All other participants remain system-controlled.
 */
export function createOfflinePenaltyShootout({
  blueRoster,
  redRoster,
  playerId,
  firstTeam = 'blue'
} = {}) {
  if (!TEAM_KEYS.includes(firstTeam)) throw new Error('OFFLINE_PENALTY_INVALID_FIRST_TEAM');
  const blue = normalizeTeamRoster(blueRoster, 'blue');
  const red = normalizeTeamRoster(redRoster, 'red');
  const human = blue.find(player => player.id === playerId);
  if (!human) throw new Error('OFFLINE_PENALTY_PLAYER_NOT_IN_BLUE_TEAM');
  const playersById = Object.fromEntries([...blue, ...red].map(player => [player.id, player]));
  const engine = createPenaltyShootout({
    blueKickers: blue.map(player => player.id),
    redKickers: red.map(player => player.id),
    blueKeeperId: human.role === 'GK' ? human.id : null,
    redKeeperId: null,
    firstTeam
  });
  return {
    ...engine,
    mode: 'offline',
    playerId: human.id,
    playersById
  };
}

/**
 * Resolves exactly one kick. Human-controlled shot/dive input is mandatory
 * only when the career footballer is taking the kick or defending the goal.
 * Every other action is simulated locally.
 */
export function resolveOfflinePenaltyAttempt(state, {
  shot = null,
  dive = null,
  random = Math.random
} = {}) {
  if (!state || state.mode !== 'offline' || state.phase !== 'active') {
    throw new Error('OFFLINE_PENALTY_NOT_ACTIVE');
  }
  if (typeof random !== 'function') throw new Error('OFFLINE_PENALTY_INVALID_RANDOM');
  const turn = getPenaltyShootoutTurn(state);
  if (!turn) throw new Error('OFFLINE_PENALTY_NO_ACTIVE_TURN');
  const humanShooter = turn.shooterId === state.playerId;
  const humanKeeper = turn.goalkeeperId === state.playerId;
  if (humanShooter && !shot) throw new Error('OFFLINE_PENALTY_SHOT_REQUIRED');
  if (humanKeeper && !dive) throw new Error('OFFLINE_PENALTY_DIVE_REQUIRED');

  const shooter = state.playersById[turn.shooterId];
  const keeper = state.playersById[turn.goalkeeperId] || null;
  const resolvedShot = humanShooter ? shot : systemShot(random);
  const resolvedDive = humanKeeper ? dive : systemDive(random);
  const evaluation = evaluatePenaltyKick({
    shot: resolvedShot,
    dive: resolvedDive,
    shooterAttributes: shooter?.attributes,
    goalkeeperAttributes: keeper?.attributes,
    random
  });
  const next = resolvePenaltyAttempt(state, {
    team: turn.team,
    scored: evaluation.scored
  });
  return {
    state: { ...next, mode: 'offline', playerId: state.playerId, playersById: state.playersById },
    turn,
    evaluation,
    score: getPenaltyShootoutScore(next)
  };
}

export function getOfflinePenaltyShootoutView(state) {
  const score = getPenaltyShootoutScore(state);
  return {
    phase: score.phase,
    winner: score.winner,
    blue: score.blue,
    red: score.red,
    blueAttempts: score.attempts.blue,
    redAttempts: score.attempts.red,
    turn: getPenaltyShootoutTurn(state)
  };
}
