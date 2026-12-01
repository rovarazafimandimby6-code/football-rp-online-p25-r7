const TEAMS = Object.freeze(['blue', 'red']);

function normalizeKickers(value, team) {
  if (!Array.isArray(value) || value.length < 5) throw new Error('PENALTY_FIVE_KICKERS_REQUIRED');
  const kickers = value.slice(0, 5).map(id => typeof id === 'string' ? id.trim() : '');
  if (kickers.some(id => !id) || new Set(kickers).size !== kickers.length) throw new Error('PENALTY_INVALID_KICKERS');
  return kickers;
}

function scoreOf(state, team) {
  return state.attempts.filter(attempt => attempt.team === team && attempt.scored).length;
}

function attemptsOf(state, team) {
  return state.attempts.filter(attempt => attempt.team === team).length;
}

function finishIfDecided(state) {
  const blueTaken = attemptsOf(state, 'blue');
  const redTaken = attemptsOf(state, 'red');
  const blueScore = scoreOf(state, 'blue');
  const redScore = scoreOf(state, 'red');

  if (blueTaken < 5 || redTaken < 5) {
    const blueRemaining = 5 - blueTaken;
    const redRemaining = 5 - redTaken;
    if (blueScore > redScore + redRemaining || redScore > blueScore + blueRemaining) {
      state.phase = 'complete';
      state.winner = blueScore > redScore ? 'blue' : 'red';
    }
    return;
  }

  if (blueTaken === redTaken && blueScore !== redScore) {
    if (blueTaken === 5 || blueTaken > 5) {
      state.phase = 'complete';
      state.winner = blueScore > redScore ? 'blue' : 'red';
    }
  }
}

/** Creates a server-authoritative penalty shootout. Keeper IDs are human IDs only;
 * null means the goalkeeper remains system-controlled. */
export function createPenaltyShootout({
  blueKickers,
  redKickers,
  blueKeeperId = null,
  redKeeperId = null,
  firstTeam = 'blue',
} = {}) {
  if (!TEAMS.includes(firstTeam)) throw new Error('PENALTY_INVALID_FIRST_TEAM');
  const blue = normalizeKickers(blueKickers, 'blue');
  const red = normalizeKickers(redKickers, 'red');
  if (blueKeeperId && blue.includes(blueKeeperId)) throw new Error('PENALTY_KEEPER_CANNOT_BE_KICKER');
  if (redKeeperId && red.includes(redKeeperId)) throw new Error('PENALTY_KEEPER_CANNOT_BE_KICKER');
  return {
    phase: 'active',
    firstTeam,
    lastTeam: null,
    winner: null,
    attempts: [],
    kickers: { blue, red },
    keepers: { blue: blueKeeperId, red: redKeeperId },
    createdAt: Date.now(),
  };
}

/** Returns the exact next kick and the human-control assignment for a participant. */
export function getPenaltyShootoutTurn(state) {
  if (!state || state.phase !== 'active') return null;
  const blueTaken = attemptsOf(state, 'blue');
  const redTaken = attemptsOf(state, 'red');
  let team;
  if (blueTaken < 5 || redTaken < 5) {
    if (blueTaken < redTaken) team = 'blue';
    else if (redTaken < blueTaken) team = 'red';
    else team = state.attempts.length === 0 ? state.firstTeam : (state.lastTeam === 'blue' ? 'red' : 'blue');
  } else {
    team = blueTaken === redTaken
      ? (state.lastTeam === 'blue' ? 'red' : 'blue')
      : (blueTaken < redTaken ? 'blue' : 'red');
  }
  const kickIndex = attemptsOf(state, team);
  const opponent = team === 'blue' ? 'red' : 'blue';
  return {
    team,
    attemptNumber: kickIndex + 1,
    suddenDeath: kickIndex >= 5,
    shooterId: state.kickers[team][kickIndex % state.kickers[team].length],
    goalkeeperId: state.keepers[opponent] || null,
    goalkeeperController: state.keepers[opponent] ? 'human' : 'system',
  };
}

export function getPenaltyControlForPlayer(state, playerId) {
  if (typeof playerId !== 'string' || !playerId) return 'spectator';
  const turn = getPenaltyShootoutTurn(state);
  if (!turn) return 'spectator';
  if (turn.shooterId === playerId) return 'shooter';
  if (turn.goalkeeperId === playerId) return 'goalkeeper';
  return 'spectator';
}

/** Records only the current team's authoritative kick outcome. */
export function resolvePenaltyAttempt(state, { team, scored } = {}) {
  if (!state || state.phase !== 'active') throw new Error('PENALTY_NOT_ACTIVE');
  const turn = getPenaltyShootoutTurn(state);
  if (!turn || team !== turn.team || typeof scored !== 'boolean') throw new Error('PENALTY_INVALID_ATTEMPT');
  const next = {
    ...state,
    attempts: [...state.attempts, {
      index: state.attempts.length + 1,
      team,
      shooterId: turn.shooterId,
      scored,
      suddenDeath: turn.suddenDeath,
    }],
    lastTeam: team,
  };
  finishIfDecided(next);
  return next;
}

export function getPenaltyShootoutScore(state) {
  return {
    blue: scoreOf(state, 'blue'),
    red: scoreOf(state, 'red'),
    attempts: { blue: attemptsOf(state, 'blue'), red: attemptsOf(state, 'red') },
    phase: state?.phase || 'invalid',
    winner: state?.winner || null,
  };
}
