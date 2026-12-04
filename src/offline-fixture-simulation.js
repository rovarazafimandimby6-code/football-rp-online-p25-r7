const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function seedFrom(value) {
  let seed = 2166136261;
  for (const char of String(value)) {
    seed ^= char.charCodeAt(0);
    seed = Math.imul(seed, 16777619);
  }
  return seed >>> 0;
}

function randomFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleGoals(expected, random) {
  const threshold = Math.exp(-expected);
  let probability = 1;
  let goals = 0;
  do {
    goals++;
    probability *= random();
  } while (probability > threshold && goals < 7);
  return goals - 1;
}

/**
 * Deterministic local score generation. The fixture identity is the seed, so
 * reopening the competition screen can never change an already simulated score.
 */
export function simulateSystemFixtureScore(fixture, homeClub, awayClub) {
  if (!fixture?.id || !homeClub?.id || !awayClub?.id || homeClub.id === awayClub.id)
    throw new TypeError('INVALID_SYSTEM_FIXTURE');
  const homeRating = clamp(Number(homeClub.rating) || 50, 1, 99);
  const awayRating = clamp(Number(awayClub.rating) || 50, 1, 99);
  const difference = homeRating - awayRating;
  const random = randomFrom(seedFrom(fixture.id + ':' + homeRating + ':' + awayRating));
  const homeExpected = clamp(1.22 + difference / 32 + 0.16, 0.35, 3.2);
  const awayExpected = clamp(1.12 - difference / 34, 0.3, 3.0);
  return { home: sampleGoals(homeExpected, random), away: sampleGoals(awayExpected, random) };
}

/**
 * Select only elapsed league fixtures between system clubs. A user's active
 * career-club fixture remains scheduled for the player to enter and play.
 */
export function collectDueSystemFixtures({ fixtures = [], clubs = [], playerClubId = null, now = Date.now() } = {}) {
  if (!Array.isArray(fixtures) || !Array.isArray(clubs) || !Number.isSafeInteger(now) || now < 0)
    throw new TypeError('INVALID_SYSTEM_FIXTURE_INPUT');
  const byId = new Map(clubs.filter(club => club?.id).map(club => [club.id, club]));
  return fixtures.filter(fixture => {
    if (!fixture || fixture.type !== 'league' || fixture.status !== 'scheduled') return false;
    const scheduledAt = Date.parse(fixture.scheduledAt);
    if (!Number.isFinite(scheduledAt) || scheduledAt > now) return false;
    if (playerClubId && (fixture.homeClubId === playerClubId || fixture.awayClubId === playerClubId)) return false;
    return byId.has(fixture.homeClubId) && byId.has(fixture.awayClubId);
  }).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id));
}


/**
 * Resolve every elapsed league fixture between system clubs through the local
 * ClubManager so the official standings and season save stay in one place.
 * Fixtures involving the player's active club are deliberately left untouched.
 */
export function simulateDueSystemFixtures({ clubManager, playerClubId = null, now = Date.now() } = {}) {
  if (!clubManager || !Array.isArray(clubManager.fixtures)
    || typeof clubManager.listClubs !== 'function'
    || typeof clubManager.getClub !== 'function'
    || typeof clubManager.resolveAttendance !== 'function'
    || typeof clubManager.recordResult !== 'function') {
    throw new TypeError('INVALID_LOCAL_CLUB_MANAGER');
  }
  const due = collectDueSystemFixtures({
    fixtures: clubManager.fixtures,
    clubs: clubManager.listClubs(),
    playerClubId,
    now
  });
  const completed = [];
  for (const fixture of due) {
    const home = clubManager.getClub(fixture.homeClubId);
    const away = clubManager.getClub(fixture.awayClubId);
    if (!home || !away) continue;
    const score = simulateSystemFixtureScore(fixture, home, away);
    const attendance = clubManager.resolveAttendance(fixture.id, 5, 5);
    if (!attendance.ok || attendance.result?.outcome !== 'ready') continue;
    const recorded = clubManager.recordResult(fixture.id, score.home, score.away);
    if (recorded.ok) completed.push({ fixtureId: fixture.id, home: score.home, away: score.away });
  }
  return { considered: due.length, completed, completedCount: completed.length };
}
