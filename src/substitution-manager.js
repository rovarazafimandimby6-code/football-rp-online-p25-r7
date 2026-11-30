const fail = (code, message) => ({ ok: false, code, message });

/** Valide un remplacement sans modifier l'effectif ni l'état du match. */
export function validateSubstitution({ phase, online = false, outgoing, incoming, activePlayer, used = 0, limit = null, elapsedMatchSeconds = 0 }) {
  if (!['paused', 'halftime', 'stoppage', 'goal'].includes(phase)) return fail('match-not-paused', 'Un remplacement est possible uniquement pendant un arrêt de jeu ou la mi-temps.');
  if (online) return fail('online-not-supported', 'Les remplacements en ligne ne sont pas encore disponibles.');
  if (!Number.isFinite(used) || used < 0 || (Number.isFinite(limit) && used >= limit)) return fail('substitution-limit', 'Limite de remplacements atteinte.');
  if (!outgoing || outgoing.team !== 'blue') return fail('invalid-outgoing', 'Joueur sortant invalide.');
  if (outgoing === activePlayer || outgoing.isControlled || outgoing.id === activePlayer?.id) {
    return fail('controlled-player-protected', 'Votre footballeur personnel ne peut pas être remplacé.');
  }
  if (!incoming || incoming.id === null || incoming.id === undefined || incoming.id === outgoing.id) {
    return fail('invalid-incoming', 'Joueur entrant invalide.');
  }
  if (incoming.team && incoming.team !== outgoing.team) return fail('different-teams', 'Un remplacement doit concerner deux joueurs de la même équipe.');
  const hasPreviousExit = incoming.lastSubstitutedOutAt !== null && incoming.lastSubstitutedOutAt !== undefined;
  const lastExit = hasPreviousExit ? Number(incoming.lastSubstitutedOutAt) : NaN;
  if (Number.isFinite(lastExit) && elapsedMatchSeconds - lastExit < 600) {
    return fail('return-cooldown', 'Ce joueur doit attendre 10 minutes de match avant de revenir.');
  }
  return { ok: true, code: 'valid-substitution', message: 'Rotation autorisée.' };
}
