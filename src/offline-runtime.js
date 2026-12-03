export const P27_OFFLINE_ONLY = true;
export const P27_RUNTIME_MODE = 'offline';

export function getP27RuntimeCapabilities() {
  return Object.freeze({
    localProfile: true,
    localCareer: true,
    localMatchSimulation: true,
    localProgression: true,
    localTransferMarket: true,
    localCompetitions: true,
    localResults: true,
    onlineAccounts: false,
    onlineMatchmaking: false,
    cloudSynchronization: false,
    networkRequired: false
  });
}
