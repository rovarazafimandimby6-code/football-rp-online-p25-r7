/**
 * Mandatory replays are atomic match sequences. Neither local nor online
 * playback may be interrupted by pause or overlay actions.
 */
export function isMatchReplayActive(localReplay, onlineBridge) {
  return Boolean(localReplay?.active || onlineBridge?.activeReplay);
}
