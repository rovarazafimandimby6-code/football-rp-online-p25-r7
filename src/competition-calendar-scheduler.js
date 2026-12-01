/**
 * Build automatic official-match slots by alternating league rounds and COC rounds.
 * A slot is a logical match window, not a calendar date. Conflicting fixtures are
 * postponed to the next available slot; a club can never be assigned twice at once.
 */
export function buildAlternatingCompetitionCalendar({
  leagueRounds = [],
  cupRounds = [],
  minimumRestSlots = 1
} = {}) {
  if (!Number.isSafeInteger(minimumRestSlots) || minimumRestSlots < 0 || minimumRestSlots > 20)
    throw new RangeError('INVALID_MINIMUM_REST_SLOTS');

  const normalize = (rounds, type) => rounds.map((round, index) => {
    const fixtures = Array.isArray(round?.fixtures) ? round.fixtures : [];
    return {
      type,
      stage: round?.stage ?? null,
      round: round?.round ?? index + 1,
      fixtures: fixtures.map((fixture, fixtureIndex) => {
        const home = fixture?.homeClubId;
        const away = fixture?.awayClubId;
        if (!home || !away || home === away || typeof fixture.id !== 'string' || !fixture.id)
          throw new TypeError('INVALID_CALENDAR_FIXTURE');
        return { ...fixture, type, round: round?.round ?? index + 1, _order: fixtureIndex };
      })
    };
  });

  const league = normalize(leagueRounds, 'league');
  const cup = normalize(cupRounds, 'cup');
  const sequence = [];
  const maxRounds = Math.max(league.length, cup.length);
  for (let index = 0; index < maxRounds; index++) {
    if (league[index]) sequence.push(league[index]);
    if (cup[index]) sequence.push(cup[index]);
  }

  const lastSlotByClub = new Map();
  const assignments = [];
  let slot = 0;
  for (const round of sequence) {
    const pending = [...round.fixtures];
    while (pending.length) {
      slot++;
      const deferred = [];
      const used = new Set();
      for (const fixture of pending) {
        const clubs = [fixture.homeClubId, fixture.awayClubId];
        const conflict = clubs.some(id =>
          used.has(id) ||
          (lastSlotByClub.has(id) && slot - lastSlotByClub.get(id) <= minimumRestSlots)
        );
        if (conflict) {
          deferred.push(fixture);
          continue;
        }
        used.add(fixture.homeClubId);
        used.add(fixture.awayClubId);
        lastSlotByClub.set(fixture.homeClubId, slot);
        lastSlotByClub.set(fixture.awayClubId, slot);
        assignments.push({
          fixtureId: fixture.id,
          competitionType: fixture.type,
          competitionRound: fixture.round,
          homeClubId: fixture.homeClubId,
          awayClubId: fixture.awayClubId,
          slot
        });
      }
      if (deferred.length === pending.length) {
        // No fixture could be placed: advance one slot without losing the queue.
        continue;
      }
      pending.splice(0, pending.length, ...deferred);
    }
  }

  return {
    mode: 'automatic-alternation',
    order: sequence.map(item => ({ competitionType: item.type, ...(item.stage?{stage:item.stage}:{}), round: item.round })),
    assignments,
    slotCount: slot,
    audit: auditAlternatingCompetitionCalendar({ assignments, minimumRestSlots })
  };
}

export function auditAlternatingCompetitionCalendar({ assignments = [], minimumRestSlots = 1 } = {}) {
  const fail = (reason, details = {}) => ({ ok: false, reason, ...details });
  if (!Array.isArray(assignments)) return fail('calendar-assignments-invalid');
  const ids = new Set();
  const bySlot = new Map();
  const lastSlotByClub = new Map();
  for (const item of assignments) {
    if (!item || typeof item.fixtureId !== 'string' || !item.fixtureId || ids.has(item.fixtureId) ||
        !Number.isSafeInteger(item.slot) || item.slot < 1 ||
        !['league', 'cup'].includes(item.competitionType))
      return fail('calendar-assignment-invalid', { fixtureId: item?.fixtureId ?? null });
    ids.add(item.fixtureId);
    const clubsForFixture = item.homeClubId && item.awayClubId ? [item.homeClubId, item.awayClubId] : [];
    if (!clubsForFixture.length) return fail('calendar-club-identities-required', { fixtureId: item.fixtureId });
    const used = bySlot.get(item.slot) || new Set();
    for (const clubId of clubsForFixture) {
      if (used.has(clubId)) return fail('club-double-booked-in-slot', { slot: item.slot, clubId });
      const previous = lastSlotByClub.get(clubId);
      if (previous !== undefined && item.slot - previous <= minimumRestSlots)
        return fail('club-rest-window-violated', { slot: item.slot, previousSlot: previous, clubId });
      used.add(clubId);
      lastSlotByClub.set(clubId, item.slot);
    }
    bySlot.set(item.slot, used);
  }
  return { ok: true, fixtures: assignments.length, slots: bySlot.size };
}
