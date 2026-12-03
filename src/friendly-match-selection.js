/**
 * Select two distinct system clubs for an instant friendly match.
 * A valid active career club is kept as the home side; otherwise both sides
 * are selected from the system club pool. No network or human opponent needed.
 */
export function selectAutomaticFriendlyMatchup(clubs, preferredClubId = null, random = Math.random) {
  const available = (Array.isArray(clubs) ? clubs : [])
    .filter(club => club && typeof club.id === 'string' && club.id.length > 0);
  if (available.length < 2) throw new Error('FRIENDLY_MATCH_REQUIRES_TWO_CLUBS');

  const preferred = preferredClubId
    ? available.find(club => club.id === preferredClubId)
    : null;
  const pickIndex = (length) => {
    const sample = Number(random());
    const safe = Number.isFinite(sample) ? Math.min(0.999999999, Math.max(0, sample)) : 0;
    return Math.floor(safe * length);
  };

  const home = preferred || available[pickIndex(available.length)];
  const opponents = available.filter(club => club.id !== home.id);
  const away = opponents[pickIndex(opponents.length)];
  return { home: home.id, away: away.id };
}
