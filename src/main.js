import { P27_OFFLINE_ONLY } from './offline-runtime.js';
import { LocalPlayerBackup } from './local-player-backup.js';
import { readJsonWithBackup, writeJsonWithBackup } from './persistent-json.js';
import { ClubManager } from './club-manager.js';
import { PlayerProfileStore } from './player-profile.js';
import { listP27Players } from './p27-player-library.js';
import { buildP27Rankings } from './p27-rankings.js';
import { buildP27ServerMercatoView } from './p27-server-mercato.js';
import { LocalPlayerProfile } from './local-player-profile.js';
import { CareerManager } from './career-manager.js';
import { syncCareerPlayerRoster } from './career-roster-sync.js';
import { PlayerSeasonStats } from './player-season-stats.js';
import { renderClubCrest, renderCompetitionMark } from './club-identity.js';
import { renderClubFinanceIdentityCards } from './club-finance-identity.js';
import { Player } from './player.js';
import { createMatchSquad } from './match-squad.js';
import { selectAutomaticFriendlyMatchup } from './friendly-match-selection.js';
import { buildLocalLeagueSchedule } from './local-league-schedule.js';
import { simulateDueSystemFixtures } from './offline-fixture-simulation.js';
import { createCupOfChampion, auditCupOfChampion } from './cup-of-champion.js';
import { simulateOfflineCocProgress, recordOfflineCocMatchResult } from './offline-coc-simulation.js';
import { OnlineMatchClient } from './online-client.js';
import { OnlineAccountClient } from './online-account-client.js';
import { PlayerSyncOutbox } from './player-sync-outbox.js';
import { OfflineMatchOutbox } from './offline-match-outbox.js';
import { ProfileSyncCoordinator } from './profile-sync-coordinator.js';
import { createAccountRecoveryAdapters, hasAccountRecoveryData } from './account-recovery-adapters.js';
import { restoreAccountSnapshot } from './account-recovery.js';
import { createLegacyProfileBackup, buildLegacyProfileMigrationPayload } from './legacy-profile-migration.js';
import * as THREE from 'three';

const OFFLINE_ONLY = P27_OFFLINE_ONLY;
const shell = document.getElementById('game-shell');
const menu = document.getElementById('main-menu');
const container = document.getElementById('webgl-container');
const progressionFeedbackValues = new Map();
function animateProgressionIncrease(element, key, nextValue, formatDelta = value => `+${value.toLocaleString('fr-FR')}`) {
  const value = Number(nextValue);
  if (!element || !Number.isFinite(value)) return;
  const previous = progressionFeedbackValues.get(key);
  progressionFeedbackValues.set(key, value);
  if (previous === undefined || value <= previous) return;
  element.classList.remove('value-increase-pop');
  void element.offsetWidth;
  element.classList.add('value-increase-pop');
  const feedback = document.createElement('span');
  feedback.className = 'value-increase-float';
  feedback.textContent = formatDelta(value - previous);
  feedback.setAttribute('aria-hidden', 'true');
  element.appendChild(feedback);
  feedback.addEventListener('animationend', () => feedback.remove(), { once: true });
  element.addEventListener('animationend', event => {
    if (event.target === element) element.classList.remove('value-increase-pop');
  }, { once: true });
}
let pendingRewardCoinFlight = 0;
function animateRewardCoinsToCounter(amount) {
  const target = document.querySelector('[data-hub-coins]');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!target || !amount || reducedMotion || typeof document.createElement('span').animate !== 'function') return;
  const rect = target.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const originX = Math.min(window.innerWidth - 18, Math.max(18, window.innerWidth * 0.52));
  const originY = Math.min(window.innerHeight - 18, Math.max(18, window.innerHeight * 0.48));
  const destinationX = rect.left + rect.width / 2;
  const destinationY = rect.top + rect.height / 2;
  const layer = document.createElement('div');
  layer.className = 'reward-coin-flight-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);
  for (let i = 0; i < 7; i++) {
    const coin = document.createElement('span');
    coin.className = 'reward-coin-particle';
    coin.style.left = `${originX}px`;
    coin.style.top = `${originY}px`;
    layer.appendChild(coin);
    const spreadX = (i - 3) * 13;
    const spreadY = ((i % 3) - 1) * 15;
    coin.animate([
      { transform: 'translate(-50%, -50%) scale(.35) rotate(0deg)', opacity: 0 },
      { transform: `translate(calc(-50% + ${spreadX}px), calc(-50% + ${spreadY}px)) scale(1) rotate(100deg)`, opacity: 1, offset: .2 },
      { transform: `translate(calc(-50% + ${destinationX - originX}px), calc(-50% + ${destinationY - originY}px)) scale(.35) rotate(300deg)`, opacity: 0 }
    ], { duration: 720 + i * 35, delay: i * 45, easing: 'cubic-bezier(.22,.72,.25,1)', fill: 'forwards' });
  }
  target.classList.remove('reward-counter-arrival');
  void target.offsetWidth;
  target.classList.add('reward-counter-arrival');
  window.setTimeout(() => { layer.remove(); target.classList.remove('reward-counter-arrival'); }, 1250);
}
function showMatchRewardCelebration(reward) {
  if (!reward || reward.ok === false || reward.duplicate) return;
  const host = document.getElementById('game-shell') || document.body;
  host.querySelector('.match-reward-celebration')?.remove();
  const panel = document.createElement('div');
  panel.className = 'match-reward-celebration';
  panel.setAttribute('role', 'status');
  panel.setAttribute('aria-live', 'polite');
  const coins = Math.max(0, Number(reward.coins) || 0);
  const experience = Math.max(0, Number(reward.experience) || 0);
  pendingRewardCoinFlight += coins;
  panel.innerHTML = `<span class="reward-kicker">MATCH TERMINÉ</span><strong class="reward-title">RÉCOMPENSE</strong><span class="reward-coins">🪙 +${coins.toLocaleString('fr-FR')} PIÈCES</span><span class="reward-xp">+${experience.toLocaleString('fr-FR')} XP</span><span class="reward-coin-hint">LES PIÈCES REJOINDRONT TON SOLDE</span>`;
  host.appendChild(panel);
  const finish = () => panel.remove();
  panel.addEventListener('animationend', event => {
    if (event.animationName === 'reward-celebration-out') finish();
  });
  window.setTimeout(finish, 2800);
}

const fullscreenButtons = [document.getElementById('menu-fullscreen'), document.getElementById('match-fullscreen')].filter(Boolean);
function refreshFullscreenControls() {
  const active = Boolean(document.fullscreenElement);
  for (const button of fullscreenButtons) {
    button.setAttribute('aria-pressed', String(active));
    button.hidden = active;
    button.setAttribute('aria-label', 'Passer en plein écran');
    const label = button.querySelector('span');
    if (label) label.textContent = active ? 'QUITTER PLEIN ÉCRAN' : 'PLEIN ÉCRAN';
  }
  window.dispatchEvent(new Event('resize'));
}
async function toggleMobileFullscreen() {
  const target = shell.classList.contains('hidden') ? menu : shell;
  if (document.fullscreenElement) {
    if (document.exitFullscreen) await document.exitFullscreen();
    try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (_) {}
    return;
  }
  if (!target || !target.requestFullscreen) {
    const message = 'Plein écran non pris en charge. Sur Android, ouvre le menu du navigateur puis choisis « Ajouter à l’écran d’accueil » pour lancer le jeu sans barre de navigation.';
    const status = document.getElementById('menu-page-subtitle');
    if (!shell.classList.contains('hidden')) document.getElementById('status').textContent = 'PLEIN ÉCRAN INDISPONIBLE · OUVREZ LE JEU DEPUIS L’ÉCRAN D’ACCUEIL';
    else if (status) status.textContent = message;
    return;
  }
  try {
    try { await target.requestFullscreen({ navigationUI: 'hide' }); }
    catch (_) { await target.requestFullscreen(); }
    try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (_) {}
  } catch (_) {
    const status = document.getElementById('menu-page-subtitle');
    if (status && shell.classList.contains('hidden')) status.textContent = 'Le navigateur a refusé le plein écran. Réessaie depuis le bouton après une interaction directe.';
  }
}
for (const button of fullscreenButtons) button.addEventListener('click', () => { toggleMobileFullscreen().catch(() => {}); });
document.addEventListener('fullscreenchange', refreshFullscreenControls);
const clubs = new ClubManager();
let hasSavedPlayerProfile = false;
try { hasSavedPlayerProfile = Boolean(globalThis.localStorage?.getItem('football-rp-online.player-profile.v1')); } catch (_) {}
const profileStore = new PlayerProfileStore();
let localPlayerProfileStore = null;
let localPlayerIdentity = null;
try {
  localPlayerProfileStore = new LocalPlayerProfile();
  localPlayerIdentity = localPlayerProfileStore.load();
  if (!localPlayerIdentity && hasSavedPlayerProfile) localPlayerIdentity = localPlayerProfileStore.create({ displayName: profileStore.profile.identity.displayName });
  else if (localPlayerIdentity && localPlayerIdentity.displayName !== profileStore.profile.identity.displayName) localPlayerIdentity = localPlayerProfileStore.update({ displayName: profileStore.profile.identity.displayName });
} catch (_) {
  // The football career remains playable even if local profile metadata storage is unavailable.
}
const seasonStats = new PlayerSeasonStats();
const localPlayerBackup = new LocalPlayerBackup();
function buildTransferWindows() {
  const now = new Date(); const windows = [];
  for (let year = now.getFullYear(); year <= now.getFullYear() + 3; year++) {
    for (const month of [0, 6]) windows.push({ start: new Date(Date.UTC(year, month, 1)).toISOString(), end: new Date(Date.UTC(year, month + 1, 1) - 1).toISOString() });
  }
  return windows;
}
const career = new CareerManager({ initialCoins: 2500, transferWindows: buildTransferWindows() });

const OFFLINE_COC_STORAGE_KEY = 'p27.offline-coc-season.v1';
const normalizeOfflineCocSeason = value => value && auditCupOfChampion(value).ok ? value : null;
let offlineCocSeason = null;
function getOfflineCocSeason() {
  if (offlineCocSeason) return offlineCocSeason;
  offlineCocSeason = readJsonWithBackup(globalThis.localStorage, OFFLINE_COC_STORAGE_KEY, normalizeOfflineCocSeason);
  if (!offlineCocSeason) {
    offlineCocSeason = createCupOfChampion({
      seasonId:'p27-offline-season-1',
      clubs:clubs.listClubs(),
      drawSeed:'p27-offline-coc-season-1'
    });
    writeJsonWithBackup(globalThis.localStorage, OFFLINE_COC_STORAGE_KEY, offlineCocSeason, normalizeOfflineCocSeason);
  }
  return offlineCocSeason;
}
function progressOfflineCocSeason() {
  const competition = getOfflineCocSeason();
  const playerClubId = career.clubId && career.contract?.clubId === career.clubId && !career.getContractStatus()?.expired
    ? career.clubId : null;
  const progress = playerClubId
    ? simulateOfflineCocProgress(competition, clubs.listClubs(), { playerClubId })
    : { groupResults:0, knockoutResults:0, stage:competition.stage, championClubId:competition.championClubId, audit:auditCupOfChampion(competition) };
  writeJsonWithBackup(globalThis.localStorage, OFFLINE_COC_STORAGE_KEY, competition, normalizeOfflineCocSeason);
  return { competition, progress, playerClubId };
}
function saveOfflineCocSeason() {
  return writeJsonWithBackup(globalThis.localStorage, OFFLINE_COC_STORAGE_KEY, getOfflineCocSeason(), normalizeOfflineCocSeason);
}
syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
let game = null;
let pendingOnlineMatch = null;
let pendingCompetitionFixture = null;
let activeMenuPage = 'home';
let serverMercatoRequestSequence = 0;
const accountClient = new OnlineAccountClient({ baseUrl: location.origin });
let pendingAccountRecoveryPreview = null;
// Online account sessions are paused during the offline-only P27 phase.
const profileSyncOutbox = new PlayerSyncOutbox();
const offlineMatchOutbox = new OfflineMatchOutbox();
const profileSyncCoordinator = new ProfileSyncCoordinator({
  accountClient,
  outbox: profileSyncOutbox,
  getProfile: () => profileStore.profile,
  getLocalIdentity: () => localPlayerIdentity
});
const queueAndSyncCurrentProfile = async () => {
  if (OFFLINE_ONLY) return { uploaded: 0, skipped: true };
  profileSyncCoordinator.enqueueCurrentProfile();
  return profileSyncCoordinator.flush();
};
let offlineMatchEvidenceSyncPromise = null;
function syncPendingOfflineMatchEvidence() {
  if (OFFLINE_ONLY || !accountClient.hasSession || !localPlayerIdentity?.accountId || !localPlayerIdentity?.id) {
    return Promise.resolve({ submitted: 0, skipped: true });
  }
  if (offlineMatchEvidenceSyncPromise) return offlineMatchEvidenceSyncPromise;
  const pending = accountClient.submitOfflineMatchEvidence(offlineMatchOutbox, { localIdentity: localPlayerIdentity })
    .then(result => {
      // Failed uploads are rate-limited by the outbox; retry after its first backoff
      // window so a single online event is enough to resume delivery.
      if (result.remaining > 0 && navigator.onLine) {
        window.setTimeout(() => { if (navigator.onLine) void syncPendingOfflineMatchEvidence(); }, 31_000);
      }
      return result;
    })
    .catch(error => {
      console.warn('[Football RP Online] Résultats hors ligne en attente de synchronisation :', error);
      return { submitted: 0, failed: 1 };
    })
    .finally(() => { if (offlineMatchEvidenceSyncPromise === pending) offlineMatchEvidenceSyncPromise = null; });
  offlineMatchEvidenceSyncPromise = pending;
  return pending;
}
// Online account restoration and background synchronization are paused.
const onlineClient = new OnlineMatchClient({ baseUrl: location.origin, accountTokenProvider: () => accountClient.token });
let avatarPreview = null;
function disposeAvatarPreview() {
  if (!avatarPreview) return;
  cancelAnimationFrame(avatarPreview.raf);
  avatarPreview.resizeObserver?.disconnect();
  avatarPreview.player.visual.dispose?.();
  avatarPreview.scene.traverse((obj) => { obj.geometry?.dispose?.(); const mats = Array.isArray(obj.material) ? obj.material : [obj.material]; for (const mat of mats) { if (!mat) continue; for (const value of Object.values(mat)) if (value?.isTexture) value.dispose(); mat.dispose?.(); } });
  avatarPreview.renderer.dispose();
  avatarPreview.renderer.domElement.remove();
  avatarPreview = null;
}
function mountAvatarPreview(profile, club = null) {
  const host = document.getElementById('avatar-preview');
  if (!host) return;
  try {
    const width = Math.max(180, host.clientWidth || 280);
    const height = Math.max(220, host.clientHeight || 300);
    const scene = new THREE.Scene();
    scene.background = null;
    scene.fog = null;
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 30);
    camera.position.set(0.08, 1.92, 4.25); camera.lookAt(0, 0.98, 0);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.0));
    renderer.setSize(width, height); renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    host.replaceChildren(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xe8f1ff, 0x344052, 1.75));
    const key = new THREE.DirectionalLight(0xffead4, 2.35); key.position.set(-3, 5, 4); scene.add(key);
    const rim = new THREE.DirectionalLight(0x8fc5ff, 1.25); rim.position.set(3, 3, -3); scene.add(rim);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1.2, 32), new THREE.MeshStandardMaterial({ color: 0x1b4735, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = 0.015; scene.add(floor);
    const clubEntry = club?.roster?.find(item => item.id === 'career-player');
    const kitColors = club?.colors?.length >= 3 ? { primary: club.colors[0], secondary: club.colors[1], accent: club.colors[2] } : null;
    const player = new Player({ id: 'avatar-preview', team: 'blue', number: clubEntry?.number ?? profile.identity.number, name: profile.identity.displayName, role: profile.identity.role, slotIndex: 0, homePos: { x: 0, z: 0 }, appearance: { ...profile.appearance, ...(kitColors ? { kitColors } : {}) }, attributes: profile.progression.attributes, preferredFoot: profile.identity.preferredFoot });
    player.isControlled = true; player.visual.ring.visible = false; player.visual.root.rotation.y = 0.12; scene.add(player.visual.root);
    let last = performance.now();
    const state = { scene, renderer, player, raf: 0, dragging: false, pointerId: null, lastPointerX: 0, resumeAutoAt: 0, resizeObserver: null };
    avatarPreview = state;
    const canvas = renderer.domElement;
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    const onPointerDown = (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      state.dragging = true;
      state.pointerId = event.pointerId;
      state.lastPointerX = event.clientX;
      state.resumeAutoAt = performance.now() + 1800;
      canvas.style.cursor = 'grabbing';
      canvas.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    };
    const onPointerMove = (event) => {
      if (!state.dragging || event.pointerId !== state.pointerId) return;
      const deltaX = event.clientX - state.lastPointerX;
      state.lastPointerX = event.clientX;
      player.visual.root.rotation.y += deltaX * 0.009;
      state.resumeAutoAt = performance.now() + 1800;
      event.preventDefault();
    };
    const endDrag = (event) => {
      if (!state.dragging || (event && event.pointerId !== state.pointerId)) return;
      state.dragging = false;
      state.pointerId = null;
      state.resumeAutoAt = performance.now() + 1800;
      canvas.style.cursor = 'grab';
    };
    canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
    canvas.addEventListener('pointermove', onPointerMove, { passive: false });
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('lostpointercapture', endDrag);
    const hint = document.createElement('span');
    hint.className = 'avatar-preview-hint';
    hint.textContent = 'FAITES GLISSER POUR TOURNER';
    hint.setAttribute('aria-hidden', 'true');
    host.append(hint);
    if (typeof ResizeObserver !== 'undefined') {
      state.resizeObserver = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width < 1 || rect.height < 1 || avatarPreview !== state) return;
        renderer.setSize(Math.round(rect.width), Math.round(rect.height), false);
        camera.aspect = rect.width / rect.height;
        camera.updateProjectionMatrix();
      });
      state.resizeObserver.observe(host);
    }
    const frame = (now) => {
      if (avatarPreview !== state) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      player.updateVisual(dt);
      if (!state.dragging && now >= state.resumeAutoAt) player.visual.root.rotation.y += dt * 0.12;
      renderer.render(scene, camera);
      state.raf = requestAnimationFrame(frame);
    };
    state.raf = requestAnimationFrame(frame);
  } catch (error) { host.textContent = 'Aperçu 3D indisponible sur ce navigateur.'; }
}

let selectedMatchup = { home: 'antananarivo-fc', away: 'toamasina-united' };
let selectedClubId = null;
let playerLibraryLimit = 24;
let playerLibraryProfiles = [];
let selectedPlayerProfile = null;
let playerCareerRequestSequence = 0;
let playerProfileReturnPage = 'players'; let mercatoActiveTab = 'overview'; let clubDetailActiveTab = 'overview';
let preferences = { duration: 4, quality: 'auto', cameraMode: 'player', cameraZoom: 55, nameDisplay: 'standard' };
try {
  const saved = JSON.parse(localStorage.getItem('fpro-menu-preferences') || '{}');
  preferences.quality = ['auto', 'low', 'medium', 'high'].includes(saved.quality) ? saved.quality : 'auto';
  preferences.cameraMode = ['player','touchline','broadcast','close','tactical','spectator'].includes(saved.cameraMode) ? saved.cameraMode : 'player';
  preferences.cameraZoom = Number.isFinite(Number(saved.cameraZoom)) ? Math.max(0, Math.min(100, Number(saved.cameraZoom))) : 55;
  preferences.nameDisplay = 'standard';
} catch (_) {}

const crest = (club) => renderClubCrest({ id: club.id, name: club.name, size: 58, colors: club.colors });
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

async function reserveLocalPlayerIdentity() {
  if (OFFLINE_ONLY) return localPlayerIdentity;
  if (!localPlayerProfileStore || !localPlayerIdentity || localPlayerIdentity.identityStatus === 'reserved') return;
  try {
    localPlayerIdentity = await localPlayerProfileStore.reserveWithServer();
    await accountClient.resumeCookieSession().catch(() => null);
    document.querySelectorAll('[data-player-id]').forEach(node => { node.textContent = localPlayerIdentity.id; });
    void profileSyncCoordinator?.flush().catch(() => {});
  } catch (_) {
    // Keep the provisional local FRP number and retry on a later launch.
  }
}

function renderGoogleProtectionCard({ compact = false } = {}) {
  const playerId = localPlayerIdentity?.id || 'FRP en attente';
  return `<section class="competition-panel google-protection-card">
    <div class="panel-heading"><div><span class="eyebrow">IDENTITÉ FOOTBALL RP</span><h2>Protéger votre carrière</h2></div><span class="local-tag">LOCAL</span></div>
    <p class="notice">Identifiant joueur : <strong data-player-id>${escapeHTML(playerId)}</strong></p>
    <p class="notice">${compact
      ? "Votre carrière fonctionne sans compte Google. Associez Google plus tard pour la retrouver sur un autre appareil."
      : "L'association Google est facultative. Elle protégera ce profil et cette carrière existants, sans créer un nouveau joueur."}</p>
    <button class="small-action" type="button" data-action="google-link">ASSOCIER CE PROFIL À GOOGLE</button><button class="small-action" type="button" data-action="google-login">CONTINUER AVEC GOOGLE · RÉCUPÉRER</button>
    <p class="notice">Le parcours Google est intégré au code, mais nécessite encore la configuration OAuth sur le serveur. La synchronisation complète de la carrière est en cours.</p>
  </section>`;
}


function loadPlayerCareer(player) {
  const target = document.getElementById('player-career-stats');
  if (!target) return;
  const local = seasonStats.snapshot();
  const isCareerPlayer = player?.id === 'career-player' || player?.careerPlayerId === 'career-player';
  if (!isCareerPlayer || !local.totals.matches) {
    target.innerHTML = '<b>Parcours local prêt</b><p>Les statistiques personnelles apparaîtront ici après tes premières rencontres jouées.</p>';
    return;
  }
  const t = local.totals;
  const rows = local.matches.slice().reverse().slice(0, 8).map(match =>
    '<article><b>' + (match.result === 'win' ? 'Victoire' : match.result === 'draw' ? 'Match nul' : 'Défaite') + '</b>'
    + '<span>' + escapeHTML(match.opponent || 'Match amical') + '</span>'
    + '<small>' + Math.floor((match.minutesPlayedMs || 0) / 60000) + ' min · note ' + match.rating + ' · ' + match.goals + ' but(s)</small></article>'
  ).join('');
  target.innerHTML = '<h3>Statistiques personnelles</h3><div class="player-career-stat-grid">'
    + '<span><b>' + t.matches + '</b><small>MATCHS</small></span><span><b>' + Math.floor(t.minutesPlayedMs / 60000) + '</b><small>MINUTES</small></span>'
    + '<span><b>' + t.goals + '</b><small>BUTS</small></span><span><b>' + t.assists + '</b><small>PASSES DÉC.</small></span>'
    + '<span><b>' + t.shots + '</b><small>TIRS</small></span><span><b>' + t.passes + '</b><small>PASSES</small></span>'
    + '<span><b>' + t.wins + '</b><small>VICTOIRES</small></span><span><b>' + (local.averageRating ?? '—') + '</b><small>NOTE MOY.</small></span>'
    + '</div><div class="player-career-match-history"><h3>Derniers matchs locaux</h3>' + rows + '</div>';
}

let publicClubDirectoryCache = new Map();
let publicClubDirectoryRequest = 0;
const publicDivisionNames = {D1:'Premier League',D2:'Ligue 2',D3:'National League',D4:'Challenger League',D5:'Regional League'};
async function loadPublicClubDirectory() {
  const requestId = ++publicClubDirectoryRequest;
  const status = document.getElementById('club-directory-status');
  if (!status || !document.getElementById('club-search')) return;
  const items = clubs.listClubs();
  if (requestId !== publicClubDirectoryRequest) return;
  publicClubDirectoryCache = new Map(items.map(item => [item.id, item]));
  status.textContent = 'Catalogue local prêt · ' + items.length + ' clubs disponibles sans connexion.';
  const counter = document.getElementById('club-filter-count');
  if (counter) counter.textContent = items.length + ' clubs locaux';
}

async function loadClubFinanceIdentitySection(clubId) {
  const host = document.getElementById('club-finance-identities-list');
  if (!host) return;
  const club = clubs.getClub(clubId);
  const identities = renderClubFinanceIdentityCards({
    sponsors: Array.isArray(club?.sponsors) ? club.sponsors : [],
    loans: Array.isArray(club?.bankLoans) ? club.bankLoans : []
  });
  host.innerHTML = identities || '<p class="notice">Aucun partenariat ni financement enregistré pour ce club dans la sauvegarde locale.</p>';
}

let publicCompetitionRequest = 0;
async function loadServerCompetitionOverview() {
  // Competition screens are backed only by the local ClubManager during this phase.
  return { offline: true };
}

async function loadServerMercato(statusMessage = '') {
  if (OFFLINE_ONLY) return;
  const requestId = ++serverMercatoRequestSequence;
  const host = document.getElementById('menu-content');
  if (!host || activeMenuPage !== 'mercato' || !accountClient.hasSession) return;
  host.innerHTML = '<section class="competition-panel"><p class="notice">Chargement de votre carrière serveur…</p></section>';
  try {
    const payload = await accountClient.getContract();
    const view = buildP27ServerMercatoView(payload, clubs.listClubs());
    if (!view.ok) throw new Error(view.reason);
    if (requestId !== serverMercatoRequestSequence || activeMenuPage !== 'mercato') return;
    const date = value => value ? new Date(value).toLocaleDateString('fr-FR') : '—';
    const money = value => Number(value || 0).toLocaleString('fr-FR');
    const otherClubs = clubs.listClubs().filter(club => club.id !== view.clubId);
    const options = otherClubs.map(club => '<option value="' + escapeHTML(club.id) + '">' + escapeHTML(club.name) + '</option>').join('');
    const active = Boolean(view.contract && view.contract.status === 'active' && Date.parse(view.contract.expiresAt) > Date.now());
    const offers = view.pendingOffers.map(item => '<article class="offer-card"><div class="offer-heading"><b>' + escapeHTML(item.clubName) + '</b><span>OFFRE SERVEUR</span></div><div class="offer-terms"><span>Salaire : ' + money(item.salary) + ' crédits / semaine</span><span>Indemnité : ' + money(item.fee) + ' crédits</span></div><div class="offer-actions"><button class="small-action accept-action" data-action="server-accept-transfer" data-offer="' + escapeHTML(item.id) + '" ' + (view.transferWindowOpen ? '' : 'disabled') + '>ACCEPTER</button><button class="text-cta" data-action="server-reject-transfer" data-offer="' + escapeHTML(item.id) + '">REFUSER</button></div><small>Expire le ' + date(item.expiresAt) + '</small></article>').join('');
    const loans = view.pendingLoanOffers.map(item => '<article class="offer-card"><div class="offer-heading"><b>' + escapeHTML(item.clubName) + '</b><span>PROPOSITION DE PRÊT</span></div><p>Durée : ' + item.durationDays + ' jours</p><div class="offer-actions"><button class="small-action accept-action" data-action="server-accept-loan" data-offer="' + escapeHTML(item.id) + '" ' + (view.transferWindowOpen ? '' : 'disabled') + '>ACCEPTER LE PRÊT</button><button class="text-cta" data-action="server-reject-loan" data-offer="' + escapeHTML(item.id) + '">REFUSER</button></div></article>').join('');
    const history = view.history.map(item => {
      const label = item.type === 'signing' ? 'Signature' : item.type === 'transfer' ? 'Transfert' : item.type === 'renewal' ? 'Renouvellement' : item.type === 'contract-termination' ? 'Résiliation' : item.type === 'contract-expired' ? 'Fin de contrat' : item.type === 'salary' ? 'Salaire' : item.type;
      const detail = item.type === 'transfer' ? (clubs.getClub(item.fromClubId)?.name || item.fromClubId || 'Sans club') + ' → ' + (clubs.getClub(item.toClubId)?.name || item.toClubId) : item.clubId ? (clubs.getClub(item.clubId)?.name || item.clubId) : item.amount ? '+' + money(item.amount) + ' crédits' : '';
      return '<div><b>' + escapeHTML(label) + '</b><span>' + escapeHTML(detail) + '</span><small>' + date(item.at) + '</small></div>';
    }).join('');
    const contract = active
      ? '<div class="contract-details"><b>' + escapeHTML(view.clubName) + '</b><span>Salaire : ' + money(view.contract.salary) + ' crédits / semaine</span><span>Signé le ' + date(view.contract.signedAt) + ' · Expire le ' + date(view.contract.expiresAt) + '</span>' + (view.contract.loan?.status === 'active' ? '<small>Prêt actif · club parent : ' + escapeHTML(clubs.getClub(view.contract.loan.parentClubId)?.name || view.contract.loan.parentClubId) + '</small>' : '') + '<div class="contract-actions"><label>Nouveau salaire / semaine<input id="server-renew-salary" type="number" min="0" max="100000" value="' + view.contract.salary + '"></label><button class="small-action" data-action="server-renew-contract">RENOUVELER · 180 JOURS</button><button class="text-cta" data-action="server-terminate-contract">RÉSILIER LE CONTRAT</button></div></div>'
      : '<p class="notice">Aucun contrat serveur actif. Choisissez un club pour signer votre premier contrat.</p><div class="sign-contract-row"><label>Club<select id="server-contract-club">' + clubs.listClubs().map(club => '<option value="' + escapeHTML(club.id) + '">' + escapeHTML(club.name) + '</option>').join('') + '</select></label><label>Salaire / semaine<input id="server-contract-salary" type="number" min="0" max="100000" value="120"></label><button class="primary-cta" data-action="server-sign-contract">SIGNER MON CONTRAT</button></div>';
    host.innerHTML = '<div class="career-summary"><div><span class="eyebrow">SOLDE DE CARRIÈRE SERVEUR</span><strong>' + money(view.wallet) + ' crédits</strong><small>Solde personnel confirmé par votre compte.</small></div><div><span class="eyebrow">FENÊTRE OFFICIELLE</span><strong class="' + (view.transferWindowOpen ? 'window-open' : 'window-closed') + '">' + (view.transferWindowOpen ? 'OUVERTE' : 'FERMÉE') + '</strong><small>' + (view.transferWindowOpen ? 'Les transferts et prêts sont autorisés.' : 'Les transferts et prêts sont suspendus.') + '</small></div></div>'
      + (statusMessage ? '<p class="notice" role="status">' + escapeHTML(statusMessage) + '</p>' : '')
      + '<section class="competition-panel contract-panel"><div class="panel-heading"><div><span class="eyebrow">SITUATION PROFESSIONNELLE</span><h2>Mon contrat</h2></div><span class="local-tag">SERVEUR SYNCHRONISÉ</span></div>' + contract + '</section>'
      + '<section class="competition-panel market-panel"><div class="panel-heading"><div><span class="eyebrow">OFFRES DES CLUBS</span><h2>Offres et négociations</h2></div></div>'
      + (active ? '<div class="sign-contract-row"><label>Club à solliciter<select id="server-transfer-club">' + options + '</select></label><button class="small-action" data-action="server-request-transfer" ' + (view.transferWindowOpen && options ? '' : 'disabled') + '>DEMANDER UNE OFFRE</button></div>' : '')
      + (offers || '<p class="notice">Aucune offre de transfert en attente sur le serveur.</p>') + '</section>'
      + (active ? '<section class="competition-panel market-panel"><div class="panel-heading"><div><span class="eyebrow">MOBILITÉ TEMPORAIRE</span><h2>Prêt</h2></div></div><div class="sign-contract-row"><label>Club d’accueil<select id="server-loan-club">' + options + '</select></label><label>Durée<input id="server-loan-days" type="number" min="7" max="365" value="30"></label><button class="small-action" data-action="server-request-loan" ' + (view.transferWindowOpen && options ? '' : 'disabled') + '>DEMANDER UN PRÊT</button></div>' + (loans || '<p class="notice">Aucune proposition de prêt en attente.</p>') + '</section>' : '')
      + '<section class="competition-panel market-history"><div class="panel-heading"><div><span class="eyebrow">JOURNAL DE CARRIÈRE</span><h2>Historique serveur</h2></div></div>' + (history ? '<div class="history-list">' + history + '</div>' : '<p class="notice">Aucun événement enregistré.</p>') + '</section>'
      + '<p class="notice">Données du compte serveur · Synchronisations d’effectif en attente : ' + view.rosterSyncPending + '.</p>';
    mountMercatoScreenTabs(host);
  } catch (error) {
    if (requestId !== serverMercatoRequestSequence || activeMenuPage !== 'mercato') return;
    host.innerHTML = '<section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">MARCHÉ SERVEUR</span><h2>Données indisponibles</h2></div></div><p class="notice">Impossible de charger votre carrière : ' + escapeHTML(String(error?.message || error).slice(0, 120)) + '.</p><button class="small-action" data-action="retry-server-mercato">RÉESSAYER</button><button class="text-cta" data-page="account">OUVRIR MON COMPTE</button></section>';
  }
}

function mountMercatoScreenTabs(content) {
  if (!content || content.querySelector('[data-mercato-screen-tabs]')) return;
  const summary = content.querySelector('.career-summary');
  const contract = content.querySelector('.contract-panel');
  const offers = [...content.querySelectorAll('.market-panel')];
  const history = content.querySelector('.market-history');
  if (!summary || (!contract && !offers.length && !history)) return;
  content.classList.add('has-market-tabs');
  const groups = [
    { id:'overview', label:'APERÇU', nodes:[summary] },
    { id:'contract', label:'CONTRAT', nodes:[contract] },
    { id:'offers', label:'TRANSFERTS', nodes:offers.slice(0,1) },
    { id:'loans', label:'PRÊTS', nodes:offers.slice(1) },
    { id:'history', label:'HISTORIQUE', nodes:[history] }
  ].map(group => ({ ...group, nodes:group.nodes.filter(Boolean) })).filter(group => group.nodes.length);
  if (!groups.length) return;
  const activeId = groups.some(group => group.id === mercatoActiveTab) ? mercatoActiveTab : groups[0].id;
  mercatoActiveTab = activeId;
  const nav=document.createElement('nav');
  nav.className='game-screen-tabs mercato-screen-tabs';
  nav.dataset.mercatoScreenTabs='true';
  nav.setAttribute('role','tablist');
  nav.setAttribute('aria-label','Rubriques du mercato');
  const panels=document.createElement('div');
  panels.className='game-screen-panels mercato-screen-panels';
  for(const group of groups){
    const selected = group.id === activeId;
    const panel=document.createElement('section');
    panel.className='game-screen-panel mercato-screen-panel';
    panel.dataset.mercatoPanel=group.id;
    panel.id='mercato-panel-'+group.id;
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby','mercato-tab-'+group.id);
    panel.hidden=!selected;
    for(const node of group.nodes) panel.appendChild(node);
    const button=document.createElement('button');
    button.type='button';button.className='game-screen-tab';
    button.id='mercato-tab-'+group.id;
    button.dataset.mercatoTab=group.id;button.setAttribute('role','tab');
    button.setAttribute('aria-controls',panel.id);
    button.setAttribute('aria-selected',String(selected));
    button.tabIndex=selected?0:-1;
    button.textContent=group.label;
    if(selected) button.classList.add('active');
    nav.appendChild(button);panels.appendChild(panel);
  }
  content.prepend(panels);content.prepend(nav);
}

function mountPlayerScreenTabs(content) {
  if (!content || content.querySelector('[data-player-screen-tabs]')) return;
  content.classList.add('has-player-tabs');
  const groups = [
    { id: 'player', label: 'JOUEUR', selectors: ['.profile-layout'] },
    { id: 'season', label: 'SAISON', selectors: ['.player-stats-panel'] },
    { id: 'appearance', label: 'APPARENCE', selectors: ['#profile-editor'] },
    { id: 'training', label: 'ENTRAÎNEMENT', selectors: ['.training-panel'] }
  ];
  const nav = document.createElement('nav');
  nav.className = 'game-screen-tabs';
  nav.dataset.playerScreenTabs = 'true';
  nav.setAttribute('aria-label', 'Rubriques du joueur');
  const panels = document.createElement('div');
  panels.className = 'game-screen-panels';
  let active = true;
  for (const group of groups) {
    const panel = document.createElement('section');
    panel.className = 'game-screen-panel';
    panel.dataset.playerPanel = group.id;
    panel.hidden = true;
    for (const selector of group.selectors) {
      const node = content.querySelector(selector);
      if (node && node.parentElement === content) panel.appendChild(node);
    }
    if (!panel.childElementCount) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'game-screen-tab';
    button.dataset.playerTab = group.id;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(active));
    button.textContent = group.label;
    if (active) {
      button.classList.add('active');
      panel.hidden = false;
      active = false;
    }
    nav.appendChild(button);
    panels.appendChild(panel);
  }
  if (!nav.childElementCount) return;
  content.prepend(panels);
  content.prepend(nav);
}

function selectPlayerScreenTab(content, id) {
  const buttons = [...content.querySelectorAll('[data-player-tab]')];
  const panels = [...content.querySelectorAll('[data-player-panel]')];
  if (!buttons.some(button => button.dataset.playerTab === id)) return false;
  for (const button of buttons) {
    const selected = button.dataset.playerTab === id;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', String(selected));
  }
  for (const panel of panels) panel.hidden = panel.dataset.playerPanel !== id;
  return true;
}


function mountClubDetailTabs(content) {
  if (!content || content.querySelector('[data-club-detail-tabs]')) return;
  const back = content.querySelector('[data-action="back-clubs"]');
  const hero = content.querySelector('.club-detail-hero');
  const roster = content.querySelector('.roster-panel');
  if (!back || !hero || !roster) return;
  const action = content.querySelector('[data-action="take-club"]');
  const note = roster.nextElementSibling?.classList.contains('notice') ? roster.nextElementSibling : null;
  const groups = [
    { id: 'overview', label: 'APERÇU', nodes: [hero, action, note] },
    { id: 'partners', label: 'PARTENAIRES', nodes: [content.querySelector('.club-partners-panel')] },
    { id: 'squad', label: 'EFFECTIF', nodes: [roster] }
  ];
  const activeId = groups.some(group => group.id === clubDetailActiveTab) ? clubDetailActiveTab : 'overview';
  clubDetailActiveTab = activeId;
  const nav = document.createElement('nav');
  nav.className = 'game-screen-tabs club-detail-tabs';
  nav.dataset.clubDetailTabs = 'true';
  nav.setAttribute('role', 'tablist');
  nav.setAttribute('aria-label', 'Fiche du club');
  const panels = document.createElement('div');
  panels.className = 'game-screen-panels club-detail-panels';
  groups.forEach(group => {
    const selected = group.id === activeId;
    const panel = document.createElement('section');
    panel.className = 'game-screen-panel club-detail-panel';
    panel.dataset.clubDetailPanel = group.id;
    panel.id = 'club-panel-' + group.id;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', 'club-tab-' + group.id);
    panel.hidden = !selected;
    group.nodes.filter(Boolean).forEach(node => panel.appendChild(node));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'game-screen-tab' + (selected ? ' active' : '');
    button.id = 'club-tab-' + group.id;
    button.dataset.clubDetailTab = group.id;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panel.id);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    button.textContent = group.label;
    nav.appendChild(button);
    panels.appendChild(panel);
  });
  back.insertAdjacentElement('afterend', nav);
  nav.insertAdjacentElement('afterend', panels);
}

function renderPage(page = 'home') {
  activeMenuPage = page;
  syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
  if (page !== 'results') resultsRequestSequence++;
  disposeAvatarPreview();
  const content = document.getElementById('menu-content');
  const title = document.getElementById('menu-page-title');
  const subtitle = document.getElementById('menu-page-subtitle');
  content.classList.remove('has-player-tabs');
  document.querySelectorAll('[data-page]').forEach(button => button.classList.toggle('active', button.dataset.page === page));
  document.querySelector('.menu-heading')?.classList.toggle('home-heading-hidden', page === 'home');
  const headerProgress = profileStore.profile.progression;
  const headerLevel = document.querySelector('[data-hub-level]');
  const headerCoins = document.querySelector('[data-hub-coins]');
  const headerStars = document.querySelector('[data-hub-stars]');
  const starCount = Math.min(5, Math.max(1, Math.ceil(headerProgress.level / 20)));
  if (headerStars) { headerStars.textContent = '★'.repeat(starCount) + '☆'.repeat(5 - starCount); headerStars.setAttribute('aria-label', `Progression ${starCount} étoiles sur 5`); }
  if (headerLevel) headerLevel.textContent = `NIVEAU ${headerProgress.level}`;
  if (headerCoins) { headerCoins.textContent = Number(headerProgress.coins || 0).toLocaleString('fr-FR'); animateProgressionIncrease(headerCoins, 'hub-coins', headerProgress.coins); }
  if (page === 'onboarding') {
    title.textContent = 'Nouvelle carrière';
    subtitle.textContent = 'Crée ton joueur et lance ta carrière.';
    content.innerHTML = `<section class="career-entry-screen">
      <div class="career-entry-visual"><span class="eyebrow">PLAYER LIFE · FOOTBALL RP</span><div id="avatar-preview" class="avatar-preview-stage entry-player-preview" role="img" aria-label="Modèle 3D du footballeur à personnaliser"></div><div class="career-entry-tag">TA CARRIÈRE · TON JOUEUR · TON CLUB</div></div>
      <div class="career-entry-form"><span class="eyebrow">NOUVEAU JOUEUR</span><h2>Crée ton joueur.</h2><p>Choisis le nom affiché sur ton maillot. Tu pourras ensuite commencer ta carrière.</p>
        <form id="player-onboarding-form" class="career-form">
          <label>TON NOM<input name="displayName" maxlength="20" autocomplete="nickname" value="${escapeHTML(profileStore.profile.identity.displayName === 'Nouveau joueur' ? '' : profileStore.profile.identity.displayName)}" placeholder="Nom sur le maillot" required></label>
          <button class="primary-cta" type="submit">CRÉER MA CARRIÈRE <span>→</span></button>
          <p class="notice onboarding-status" role="status" aria-live="polite"></p>
        </form>
        <small class="career-entry-footnote">Profil local · Jouable hors ligne · Google facultatif</small>
      </div>
    </section>`;
    mountAvatarPreview(profileStore.profile);
  } else if (page === 'home') {
    const profile = profileStore.profile;
    const level = profile.progression.level;
    const homeClubId = career.clubId || career.contract?.clubId || null;
    const homeClub = homeClubId ? clubs.getClub(homeClubId) : null;
    const homeClubLabel = homeClub
      ? [homeClub.name, homeClub.division, homeClub.conference ? 'GROUPE ' + homeClub.conference : null].filter(Boolean).join(' · ')
      : 'Joueur libre · à la recherche d’un club';
    const displayName = profile.identity.displayName || 'Ton joueur';
    title.textContent = 'Accueil';
    subtitle.textContent = 'Ton football. Ta carrière. Ton histoire.';
    content.innerHTML = `
      <section class="home-hub-grid" aria-label="Hub principal du jeu">
        <button class="hub-tile hub-tile-career hub-tile-primary" data-action="online-menu" aria-label="Continuer ma carrière">
          <span class="hub-tile-ribbon">CARRIÈRE <i>→</i></span>
          <span id="avatar-preview" class="avatar-preview-stage hub-player-preview" role="img" aria-label="Aperçu 3D de ton footballeur en tenue de match"></span>
          <span class="career-hub-copy">
            <span class="career-hub-eyebrow">PLAYER LIFE · FOOTBALL RP</span>
            <b>REPRENDS TA<br>CARRIÈRE</b>
            <small>${escapeHTML(displayName)} <i>·</i> ${escapeHTML(homeClubLabel)}</small>
            <span class="career-hub-cta">REPRENDRE <i>→</i></span>
          </span>
          <span class="career-hub-shine" aria-hidden="true"></span>
        </button>

        <div class="hub-side-stack">
          <button class="hub-tile hub-tile-friendly hub-side-tile" data-action="choose-match">
            <span class="hub-tile-ribbon">MATCH AMICAL <i>→</i></span>
            <span class="hub-side-copy"><b>ENTRE SUR LE TERRAIN</b><small>Un match rapide · 5 contre 5</small></span>
            <span class="hub-tile-visual hub-pitch-visual" aria-hidden="true">
              <svg viewBox="0 0 120 76"><rect x="4" y="4" width="112" height="68" rx="3" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M60 4v68M60 23a15 15 0 1 0 0 30a15 15 0 1 0 0-30M4 22h17v32H4M116 22H99v32h17M4 30h7v16H4M116 30h-7v16h7" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="60" cy="38" r="2" fill="currentColor"/></svg>
            </span>
          </button>

          <button class="hub-tile hub-tile-competitions hub-side-tile" data-page="competitions">
            <span class="hub-tile-ribbon">COMPÉTITIONS <i>→</i></span>
            <span class="hub-side-copy"><b>SUIS LES CHAMPIONNATS</b><small>Classements · calendriers</small></span>
            <span class="hub-tile-visual hub-cup-visual" aria-hidden="true">
              <svg viewBox="0 0 72 72"><path d="M22 10h28v12c0 12-6 20-14 20s-14-8-14-20V10zM22 16H10v7c0 9 6 14 15 14M50 16h12v7c0 9-6 14-15 14M36 42v12M25 58h22M20 64h32" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </span>
          </button>
        </div>

        <nav class="hub-quick-links" aria-label="Accès rapides">
          <button class="hub-quick-link" data-page="player">
            <span class="quick-link-icon" aria-hidden="true"><svg viewBox="0 0 32 32"><circle cx="16" cy="10" r="6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 29c1-7 5-11 11-11s10 4 11 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span>
            <span><b>MON JOUEUR</b><small>Profil & progression</small></span><i>→</i>
          </button>
          <button class="hub-quick-link" data-page="mercato">
            <span class="quick-link-icon" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M5 10h22l-5-5M27 22H5l5 5M16 10v12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
            <span><b>MERCATO</b><small>Contrats & transferts</small></span><i>→</i>
          </button>
          <button class="hub-quick-link" data-page="rankings">
            <span class="quick-link-icon" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M5 27V5h22v22zM10 11h12M10 16h12M10 21h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span>
            <span><b>CLASSEMENTS</b><small>Tableaux des ligues</small></span><i>→</i>
          </button>
          <button class="hub-quick-link" data-page="clubs">
            <span class="quick-link-icon" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M16 3l12 7v13l-12 6L4 23V10zM16 3v26M4 10l24 13M28 10L4 23" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></span>
            <span><b>CLUBS</b><small>Équipes & effectifs</small></span><i>→</i>
          </button>
          <button class="hub-quick-link" data-page="results">
            <span class="quick-link-icon" aria-hidden="true"><svg viewBox="0 0 32 32"><rect x="4" y="6" width="24" height="20" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4 12h24M12 6v20M20 6v20" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></span>
            <span><b>RÉSULTATS</b><small>Scores & historique</small></span><i>→</i>
          </button>
        </nav>
      </section>`;
    const hubLevel = document.querySelector('[data-hub-level]');
    const hubCoins = document.querySelector('[data-hub-coins]');
    if (hubLevel) hubLevel.textContent = `NIVEAU ${level}`;
    const hubStars = document.querySelector('[data-hub-stars]');
    const hubStarCount = Math.min(5, Math.max(1, Math.ceil(level / 20)));
    if (hubStars) { hubStars.textContent = '★'.repeat(hubStarCount) + '☆'.repeat(5 - hubStarCount); hubStars.setAttribute('aria-label', `Progression ${hubStarCount} étoiles sur 5`); }
    if (hubCoins) hubCoins.textContent = Number(profile.progression.coins || 0).toLocaleString('fr-FR');
    mountAvatarPreview(profile);
  } else if (page === 'player') {
    const p = profileStore.profile;
    const a = p.progression.attributes;
    const seasonSnapshot = seasonStats.snapshot();
    const season = seasonSnapshot.totals;
    const recent = seasonSnapshot.matches.slice(-8).reverse();
    const positionLabel = ({GK:'Gardien',DEF:'Défenseur',MID:'Milieu',FWD:'Attaquant'})[p.identity.role] || p.identity.role;
    const playerClubId = career.clubId || career.contract?.clubId || null;
    const playerClub = playerClubId ? clubs.getClub(playerClubId) : null;
    const playerClubEntry = playerClub?.roster?.find(player => player.id === 'career-player') || null;
    const playerNumber = playerClubEntry?.number ?? p.identity.number;
    const numberControl = playerClub
      ? '<label>Numéro du club<input value="' + escapeHTML(playerNumber) + '" disabled aria-label="Numéro attribué par le club"></label>'
      : '<label>Numéro<input name="number" type="number" min="1" max="99" value="' + p.identity.number + '" required></label>';
    const contractState = career.getContractStatus();
    const xpTarget = p.progression.level >= 99 ? 0 : p.progression.level * 100;
    const xpProgress = p.progression.level >= 99 ? 100 : Math.max(0, Math.min(100, Math.round((p.progression.experience / Math.max(1, xpTarget)) * 100)));
    const clubDivisionLabel = playerClub ? playerClub.division + (playerClub.conference ? ' · GROUPE ' + playerClub.conference : '') : 'JOUEUR LIBRE';
    title.textContent = 'Mon joueur'; subtitle.textContent = 'Profil · statistiques · apparence.';
    content.innerHTML = `<div class="profile-layout player-profile-modern"><div class="player-card player-identity-card"><span class="eyebrow">PROFIL JOUEUR</span><h2>${escapeHTML(p.identity.displayName)}</h2><p>#${playerNumber} · ${escapeHTML(positionLabel)} · Pied ${p.identity.preferredFoot === 'left' ? 'gauche' : 'droit'}</p><div class="player-profile-level">NIVEAU <b>${p.progression.level}</b></div><div class="player-xp-progress"><div class="player-xp-label"><span>PROGRESSION</span><b>${p.progression.level >= 99 ? 'NIVEAU MAX' : p.progression.experience.toLocaleString('fr-FR') + ' / ' + xpTarget.toLocaleString('fr-FR') + ' XP'}</b></div><div class="player-xp-track" role="progressbar" aria-label="Progression vers le niveau suivant" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${xpProgress}"><i style="width:${xpProgress}%"></i></div></div><div class="player-career-context"><div><span>CLUB ACTUEL</span><b>${escapeHTML(playerClub?.name || 'Aucun club')}</b><small>${escapeHTML(clubDivisionLabel)}</small></div><div><span>CONTRAT</span><b>${contractState && !contractState.expired ? 'ACTIF' : 'LIBRE'}</b><small>${contractState && !contractState.expired ? contractState.daysRemaining + ' jour(s) restant(s)' : 'Sans engagement'}</small></div><div><span>POINTS D’ENTRAÎNEMENT</span><b>${Number(p.progression.trainingPoints || 0).toLocaleString('fr-FR')}</b><small>Disponibles</small></div></div></div><div class="player-attributes-panel"><div class="player-attributes-heading"><span class="eyebrow">FICHE TECHNIQUE</span><b>ATTRIBUTS</b></div><div class="attribute-list">${Object.entries(a).map(([key,val])=>`<div><span>${({pace:'Vitesse',shooting:'Finition',passing:'Passe',defense:'Défense',stamina:'Endurance',control:'Contrôle'})[key]}</span><b>${val}</b><i><em style="width:${val}%"></em></i></div>`).join('')}</div></div></div>

      <section class="competition-panel player-stats-panel"><div class="panel-heading"><div><span class="eyebrow">SAISON</span><h2>Performances</h2></div></div><div class="quick-grid player-season-grid"><div class="quick-card"><b>${season.matches}</b><small>Matchs</small></div><div class="quick-card"><b>${season.goals}</b><small>Buts</small></div><div class="quick-card"><b>${season.assists}</b><small>Passes décisives</small></div><div class="quick-card"><b>${season.playerOfMatch}</b><small>Homme du match</small></div></div><div class="career-form"><div class="panel-heading"><div><span class="eyebrow">DYNAMIQUE RÉCENTE</span><h3>Forme · 5 derniers matchs</h3></div><b data-career-rating>${seasonSnapshot.averageRating === null ? '—' : seasonSnapshot.averageRating.toFixed(1)+'/10'} <small>MOYENNE</small></b></div><div class="form-strip">${seasonSnapshot.currentForm.length ? seasonSnapshot.currentForm.map(m=>`<span class="form-chip ${m.result}" title="${new Date(m.date).toLocaleDateString('fr-FR')} · ${m.rating.toFixed(1)}/10">${m.result==='win'?'V':m.result==='draw'?'N':'D'}<small>${m.rating.toFixed(1)}</small></span>`).join('') : '<span class="notice">La forme apparaîtra après vos premiers matchs.</span>'}</div></div>${recent.length ? `<div class="history-list">${recent.map(m=>`<div><b>${m.rating.toFixed(1)} / 10 ${m.playerOfMatch?'★':''}</b><span>${m.result==='win'?'Victoire':m.result==='draw'?'Nul':'Défaite'} · ${m.goals} but(s) · ${m.assists} passe(s) décisive(s)${m.opponent?' · '+escapeHTML(m.opponent):''}</span><small>${Math.floor(m.minutesPlayedMs/60000)} min · ${new Date(m.date).toLocaleDateString('fr-FR')}</small></div>`).join('')}</div>` : '<p class="notice">Aucun match enregistré pour le moment.</p>'}</section>
      <form class="profile-editor appearance-studio" id="profile-editor"><h3>Profil du joueur</h3><div class="appearance-studio-layout"><div class="appearance-preview-column"><div id="avatar-preview" class="avatar-preview-stage appearance-avatar-preview" role="img" aria-label="Aperçu 3D de ton footballeur"></div><span>APERÇU 3D · GLISSE POUR TOURNER</span></div><div class="appearance-controls"><div class="editor-grid"><section class="editor-group"><h4>IDENTITÉ</h4><div class="editor-fields"><label>Nom du joueur<input name="displayName" maxlength="20" value="${escapeHTML(p.identity.displayName)}" required></label>${numberControl}<label>Poste<select name="role"><option value="GK" ${p.identity.role==='GK'?'selected':''}>Gardien</option><option value="DEF" ${p.identity.role==='DEF'?'selected':''}>Défenseur</option><option value="MID" ${p.identity.role==='MID'?'selected':''}>Milieu</option><option value="FWD" ${p.identity.role==='FWD'?'selected':''}>Attaquant</option></select></label><label>Pied fort<select name="preferredFoot"><option value="right" ${p.identity.preferredFoot==='right'?'selected':''}>Droit</option><option value="left" ${p.identity.preferredFoot==='left'?'selected':''}>Gauche</option></select></label></div></section><details class="appearance-advanced"><summary>APPARENCE <span>Visage · coiffure · morphologie</span></summary><div class="editor-fields"><label>Teint<select name="skinTone"><option value="light" ${p.appearance.skinTone==='light'?'selected':''}>Clair</option><option value="olive" ${p.appearance.skinTone==='olive'?'selected':''}>Olive</option><option value="tan" ${p.appearance.skinTone==='tan'?'selected':''}>Hâlé</option><option value="medium" ${p.appearance.skinTone==='medium'?'selected':''}>Moyen</option><option value="brown" ${p.appearance.skinTone==='brown'?'selected':''}>Brun</option><option value="dark" ${p.appearance.skinTone==='dark'?'selected':''}>Foncé</option><option value="deep" ${p.appearance.skinTone==='deep'?'selected':''}>Très foncé</option></select></label><label>Coiffure<select name="hairStyle"><option value="short" ${p.appearance.hairStyle==='short'?'selected':''}>Courte</option><option value="curly" ${p.appearance.hairStyle==='curly'?'selected':''}>Bouclée</option><option value="afro" ${p.appearance.hairStyle==='afro'?'selected':''}>Afro</option><option value="fade" ${p.appearance.hairStyle==='fade'?'selected':''}>Dégradé</option><option value="shaved" ${p.appearance.hairStyle==='shaved'?'selected':''}>Rasée</option><option value="long" ${p.appearance.hairStyle==='long'?'selected':''}>Longue</option><option value="buns" ${p.appearance.hairStyle==='buns'?'selected':''}>Attachée</option></select></label><label>Morphologie<select name="bodyBuild"><option value="lean" ${p.appearance.bodyBuild==='lean'?'selected':''}>Fine</option><option value="athletic" ${p.appearance.bodyBuild==='athletic'?'selected':''}>Athlétique</option><option value="strong" ${p.appearance.bodyBuild==='strong'?'selected':''}>Puissante</option></select></label><label>Forme du visage<select name="faceShape"><option value="oval" ${p.appearance.faceShape==='oval'?'selected':''}>Ovale</option><option value="round" ${p.appearance.faceShape==='round'?'selected':''}>Rond</option><option value="angular" ${p.appearance.faceShape==='angular'?'selected':''}>Anguleux</option><option value="long" ${p.appearance.faceShape==='long'?'selected':''}>Allongé</option><option value="square" ${p.appearance.faceShape==='square'?'selected':''}>Carré</option></select></label><label>Forme des yeux<select name="eyeShape"><option value="almond" ${p.appearance.eyeShape==='almond'?'selected':''}>En amande</option><option value="round" ${p.appearance.eyeShape==='round'?'selected':''}>Ronds</option><option value="deep-set" ${p.appearance.eyeShape==='deep-set'?'selected':''}>Enfoncés</option><option value="hooded" ${p.appearance.eyeShape==='hooded'?'selected':''}>Paupières tombantes</option></select></label><label>Pilosité faciale<select name="beardStyle"><option value="none" ${p.appearance.beardStyle==='none'?'selected':''}>Sans barbe</option><option value="beard" ${p.appearance.beardStyle==='beard'?'selected':''}>Barbe</option></select></label><label>Couleur des cheveux<select name="hairColor"><option value="dark" ${p.appearance.hairColor==='dark'?'selected':''}>Noir profond</option><option value="black" ${p.appearance.hairColor==='black'?'selected':''}>Noir</option><option value="brown" ${p.appearance.hairColor==='brown'?'selected':''}>Brun</option><option value="auburn" ${p.appearance.hairColor==='auburn'?'selected':''}>Auburn</option><option value="blond" ${p.appearance.hairColor==='blond'?'selected':''}>Blond</option><option value="gray" ${p.appearance.hairColor==='gray'?'selected':''}>Gris</option></select></label></div></details></div><p class="notice appearance-autosave-status" id="profile-save-status" aria-live="polite">Modifications enregistrées automatiquement.</p></div></div></form>
      <section class="profile-editor training-panel"><h3>Entraînement</h3><div class="training-controls game-training-controls"><div class="training-choice"><span class="training-choice-label">CAPACITÉ À DÉVELOPPER</span><nav class="training-pills" role="group" aria-label="Choisir une capacité"><button type="button" class="training-pill active" data-training-attribute="pace" aria-pressed="true">VITESSE</button><button type="button" class="training-pill" data-training-attribute="shooting" aria-pressed="false">FINITION</button><button type="button" class="training-pill" data-training-attribute="passing" aria-pressed="false">PASSE</button><button type="button" class="training-pill" data-training-attribute="defense" aria-pressed="false">DÉFENSE</button><button type="button" class="training-pill" data-training-attribute="stamina" aria-pressed="false">ENDURANCE</button><button type="button" class="training-pill" data-training-attribute="control" aria-pressed="false">CONTRÔLE</button></nav><select id="practice-attribute" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="pace" selected>Vitesse</option><option value="shooting">Finition</option><option value="passing">Passe</option><option value="defense">Défense</option><option value="stamina">Endurance</option><option value="control">Contrôle</option></select></div><div class="training-choice"><span class="training-choice-label">PROGRAMME</span><nav class="training-pills training-method-pills" role="group" aria-label="Choisir un programme"><button type="button" class="training-pill active" data-training-method="practice" aria-pressed="true">INDIVIDUEL · 80 PIÈCES / PT + XP</button><button type="button" class="training-pill" data-training-method="train" aria-pressed="false">ENCADRÉ · 1 PT + 40 PIÈCES / PT</button></nav><select id="training-method" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="practice" selected>Séance individuelle</option><option value="train">Entraînement encadré</option></select></div><div class="training-choice"><span class="training-choice-label">INTENSITÉ</span><nav class="training-pills" role="group" aria-label="Choisir l’intensité"><button type="button" class="training-pill active" data-training-amount="1" aria-pressed="true">LÉGÈRE · 1 PT</button><button type="button" class="training-pill" data-training-amount="2" aria-pressed="false">MOYENNE · 2 PT</button><button type="button" class="training-pill" data-training-amount="3" aria-pressed="false">INTENSE · 3 PT</button></nav><select id="practice-amount" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="1" selected>1</option><option value="2">2</option><option value="3">3</option></select></div><button class="primary-cta training-submit" data-action="practice-player">EFFECTUER LA SÉANCE</button></div></section>`;
    if (seasonSnapshot.averageRating !== null) animateProgressionIncrease(content.querySelector('[data-career-rating]'), 'career-average-rating', seasonSnapshot.averageRating, value => `+${value.toFixed(1)}`);
    mountAvatarPreview(p, playerClub);
    const appearanceEditor = document.getElementById('profile-editor');
    appearanceEditor?.addEventListener('change', () => {
      const values = new FormData(appearanceEditor);
      const nextIdentity = {
        displayName: String(values.get('displayName') || p.identity.displayName),
        number: Number(values.get('number') || p.identity.number),
        role: String(values.get('role') || p.identity.role),
        preferredFoot: String(values.get('preferredFoot') || p.identity.preferredFoot)
      };
      const nextAppearance = {
        skinTone: String(values.get('skinTone') || p.appearance.skinTone),
        hairStyle: String(values.get('hairStyle') || p.appearance.hairStyle),
        hairColor: String(values.get('hairColor') || p.appearance.hairColor),
        bodyBuild: String(values.get('bodyBuild') || p.appearance.bodyBuild),
        faceShape: String(values.get('faceShape') || p.appearance.faceShape),
        eyeShape: String(values.get('eyeShape') || p.appearance.eyeShape),
        beardStyle: String(values.get('beardStyle') || p.appearance.beardStyle)
      };
      profileStore.updateIdentity(nextIdentity);
      profileStore.updateAppearance(nextAppearance);
      try { localPlayerIdentity = localPlayerProfileStore?.update({ displayName: profileStore.profile.identity.displayName }) || localPlayerIdentity; } catch (_) {}
      syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
      const saveStatus = document.getElementById('profile-save-status');
      if (saveStatus) saveStatus.textContent = 'Modifications enregistrées.';
      void queueAndSyncCurrentProfile().then(result => {
        const currentStatus = document.getElementById('profile-save-status');
        if (currentStatus && result.uploaded > 0) currentStatus.textContent = 'Profil synchronisé.';
      }).catch(() => {});
      const previewProfile = {
        ...p,
        identity: {
          ...p.identity,
          displayName: String(values.get('displayName') || p.identity.displayName),
          number: Number(values.get('number') || p.identity.number),
          role: String(values.get('role') || p.identity.role),
          preferredFoot: String(values.get('preferredFoot') || p.identity.preferredFoot)
        },
        appearance: {
          ...p.appearance,
          skinTone: String(values.get('skinTone') || p.appearance.skinTone),
          hairStyle: String(values.get('hairStyle') || p.appearance.hairStyle),
          hairColor: String(values.get('hairColor') || p.appearance.hairColor),
          bodyBuild: String(values.get('bodyBuild') || p.appearance.bodyBuild),
          faceShape: String(values.get('faceShape') || p.appearance.faceShape),
          eyeShape: String(values.get('eyeShape') || p.appearance.eyeShape),
          beardStyle: String(values.get('beardStyle') || p.appearance.beardStyle)
        }
      };
      disposeAvatarPreview();
      mountAvatarPreview(previewProfile, playerClub);
    });
  } else if (page === 'players') {
    const clubRows = clubs.listClubs();
    const firstPage = listP27Players({ clubs:clubRows, filters:{ limit:100, offset:0 } });
    const directoryPlayers = [...firstPage.players];
    for (let offset=100; offset<firstPage.total; offset+=100) directoryPlayers.push(...listP27Players({ clubs:clubRows, filters:{ limit:100, offset } }).players);
    const rosterPlayers = directoryPlayers.map(player => ({ ...player, clubDivision:player.division || '—', clubName:player.status === 'free' ? `Libre · ancien club : ${player.lastClubName || 'inconnu'}` : (player.clubName || 'Club inconnu') }));
    playerLibraryProfiles = rosterPlayers.map(player => ({ ...player, careerPlayerId:player.clubId ? `club-${player.clubId}-${player.id}` : null }));
    const roleNames={GK:'Gardien',DEF:'Défenseur',MID:'Milieu',FWD:'Attaquant'};
    const average=rosterPlayers.length?Math.round(rosterPlayers.reduce((sum,p)=>sum+p.rating,0)/rosterPlayers.length):0;
    playerLibraryLimit=24;
    title.textContent='Effectif';
    subtitle.textContent='Joueurs, clubs, postes et notes.';
    content.innerHTML=`<div class="player-library">
      <div class="player-library-toolbar game-player-library-toolbar">
        <label class="player-library-search"><span>RECHERCHER UN JOUEUR</span><input id="library-search" type="search" placeholder="Nom ou archétype…" autocomplete="off"></label>
        <label>CLUB<select id="library-club"><option value="all">Tous les clubs</option>${clubRows.map(club=>`<option value="${escapeHTML(club.id)}">${escapeHTML(club.name)}</option>`).join('')}</select></label>
        <label>NOTE MINIMALE<input id="library-min-rating" type="number" min="1" max="99" value="1"></label>
        <label>TRIER<select id="library-sort"><option value="rating">Note</option><option value="potential">Potentiel</option><option value="name">Nom A–Z</option><option value="age">Âge</option></select></label>
        <select id="library-role" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="all">Tous les postes</option><option value="GK">Gardien</option><option value="DEF">Défenseur</option><option value="MID">Milieu</option><option value="FWD">Attaquant</option></select>
        <div class="player-role-pills" role="group" aria-label="Filtrer par poste">
          <button type="button" class="player-role-pill active" data-library-role="all" aria-pressed="true">TOUS</button>
          <button type="button" class="player-role-pill" data-library-role="GK" aria-pressed="false">GARDIENS</button>
          <button type="button" class="player-role-pill" data-library-role="DEF" aria-pressed="false">DÉFENSEURS</button>
          <button type="button" class="player-role-pill" data-library-role="MID" aria-pressed="false">MILIEUX</button>
          <button type="button" class="player-role-pill" data-library-role="FWD" aria-pressed="false">ATTAQUANTS</button>
        </div>
      </div>
      <div class="player-library-resultline"><span id="library-count">${rosterPlayers.length} joueurs</span><span>EFFECTIF</span></div>
      <div class="player-library-grid" id="player-library-grid">${rosterPlayers.map((player,index)=>`<article class="player-library-card" role="button" tabindex="0" aria-label="Ouvrir le profil de ${escapeHTML(player.name)}" data-player-profile="${index}" data-library-card data-name="${escapeHTML(player.name.toLocaleLowerCase('fr'))}" data-archetype="${escapeHTML(player.archetype.toLocaleLowerCase('fr'))}" data-club="${escapeHTML(player.clubId||'')}" data-division="${escapeHTML(player.division||'')}" data-status="${player.status||'active'}" data-type="${player.playerType||'system'}" data-role="${player.role}" data-rating="${player.rating}" data-potential="${player.potential}" data-age="${player.age}" data-index="${index}">
        <div class="player-card-top"><span class="player-card-number">#${player.number}</span><span class="player-card-role">${roleNames[player.role]||player.role}</span><b class="player-card-rating">${player.rating}</b></div>
        <div class="player-card-identity"><span class="player-card-monogram">${escapeHTML(player.name.split(/\s+/).map(part=>part[0]).slice(0,2).join('').toUpperCase())}</span><div><h3>${escapeHTML(player.name)}</h3><p>${escapeHTML(player.clubName)}</p></div></div>
        <div class="player-card-meta"><span>${escapeHTML(player.nationality||'—')}</span><span>${player.age||'—'} ans</span><span>Pot. ${player.potential||player.rating}</span></div>
        <div class="player-card-status"><span>${player.status==='free'?'JOUEUR LIBRE':player.status==='loaned'?'EN PRÊT':'SOUS CONTRAT'}</span><span>${player.playerType==='human'?'JOUEUR HUMAIN':'JOUEUR DU SYSTÈME'}</span></div>
        <div class="player-card-attributes">${[['pace','VIT'],['shooting','TIR'],['passing','PAS'],['defense','DEF'],['stamina','END'],['control','CTR']].map(([key,label])=>`<span><small>${label}</small><b>${player.attributes?.[key]??player.rating}</b></span>`).join('')}</div>
        <details class="player-card-details"><summary>Profil & archétype</summary><div><b>${escapeHTML(player.archetype)}</b><span>Pied préféré : ${player.preferredFoot==='left'?'Gauche':'Droit'}</span><span>Potentiel : ${player.potential}/99</span><span>Division : ${escapeHTML(player.clubDivision)}</span></div></details>
      </article>`).join('')}</div>
      <div class="player-library-footer"><span id="library-visible-count">0 affiché</span><button class="small-action" data-action="players-load-more" id="library-load-more">AFFICHER 24 JOUEURS DE PLUS</button></div>
      <p class="notice">La bibliothèque utilise les effectifs locaux et les archives de libération disponibles. Les joueurs transférés ne sont pas reclassés comme libres ; un prêt est signalé uniquement si son statut est enregistré dans le contrat.</p>
    </div>`;
    filterPlayerLibrary();
  } else if (page === 'player-detail') {
    const player = selectedPlayerProfile;
    if (!player) { renderPage('players'); return; }
    const roleNames = { GK:'Gardien', DEF:'Défenseur', MID:'Milieu', FWD:'Attaquant' };
    const attributeNames = { pace:'Vitesse', shooting:'Finition', passing:'Passe', defense:'Défense', stamina:'Endurance', control:'Contrôle' };
    const nationalityNames = { MG:'Madagascar', FR:'France', SN:'Sénégal', BR:'Brésil', ES:'Espagne', AR:'Argentine', PT:'Portugal', JP:'Japon', NG:'Nigeria', IT:'Italie', GB:'Angleterre', KE:'Kenya' };
    title.textContent = player.name;
    subtitle.textContent = 'Profil du joueur · poste, club et statistiques.';
    const initials = player.name.split(/\s+/).map(part=>part[0]).slice(0,2).join('').toUpperCase();
    content.innerHTML = `<button class="text-cta" data-action="back-player-library">← RETOUR À L’EFFECTIF</button>
      <section class="player-career-hero">
        <div class="player-career-avatar"><span>#${player.number}</span><b>${escapeHTML(initials)}</b></div>
        <div class="player-career-identity"><span class="eyebrow">${escapeHTML(player.status==='free'?'JOUEUR LIBRE':player.status==='loaned'?'PRÊT EN COURS':player.clubDivision)} · ${escapeHTML(roleNames[player.role]||player.role)}</span><h2>${escapeHTML(player.name)}</h2><p>${escapeHTML(player.clubName)} · ${escapeHTML(nationalityNames[player.nationality]||player.nationality)} · ${player.age} ans</p><div class="player-career-tags"><span>NOTE ${player.rating}</span><span>POTENTIEL ${player.potential}</span><span>PIED ${player.preferredFoot==='left'?'GAUCHE':'DROIT'}</span></div></div>
      </section>
      <div class="player-career-columns">
        <section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">IDENTITÉ SPORTIVE</span><h2>Profil technique</h2></div></div><div class="player-career-attributes">${Object.entries(attributeNames).map(([key,label])=>{const value=Number(player.attributes?.[key]??player.rating);return `<div><span>${label}</span><b>${value}</b><i><em style="width:${Math.max(0,Math.min(99,value))}%"></em></i></div>`;}).join('')}</div><p class="notice">${escapeHTML(player.archetype)} · Les attributs décrivent le joueur dans l'effectif actuel.</p></section>
        <section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">PARCOURS EN CLUB</span><h2>Historique des clubs</h2></div></div><div class="player-career-timeline" id="player-career-club-history"><div class="player-career-timeline-item"><i></i><div><b>${escapeHTML(player.status==='free'?'Joueur libre':player.clubName)}</b><span>${player.status==='free'?'Dernier club connu · '+escapeHTML(player.lastClubName||'inconnu'):player.status==='loaned'?'Prêt en cours · '+escapeHTML(player.clubDivision):'Club actuel · '+escapeHTML(player.clubDivision)}</span><small>Statut issu des données de l’effectif</small></div><strong>${player.status==='free'?'LIBRE':player.status==='loaned'?'PRÊT':'ACTUEL'}</strong></div></div><p class="notice">Les anciens clubs et dates de transfert apparaîtront lorsqu'ils seront enregistrés par le système de mercato.</p></section>
      </div>
      <div class="player-career-columns">
        <section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">STATISTIQUES OFFICIELLES</span><h2>Matchs · buts · passes</h2></div></div><div class="player-career-empty" id="player-career-stats"><b>Chargement du parcours sportif…</b><p>Recherche des matchs validés sur le serveur.</p></div></section>
        <section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">PALMARÈS</span><h2>Coupes & trophées</h2></div></div><div class="player-career-empty"><b>Palmarès à construire</b><p>Aucun titre n'est attribué automatiquement. Les coupes et distinctions apparaîtront après les compétitions réellement disputées et leurs résultats validés.</p></div></section>
      </div>`;
    loadPlayerCareer(player);
  } else if (page === 'clubs') {
    const divisionLabels = { D1: 'D1 · PREMIER LEAGUE', D2: 'D2 · LIGUE 2', D3: 'D3 · NATIONAL LEAGUE', D4: 'D4 · CHALLENGER LEAGUE', D5: 'D5 · REGIONAL LEAGUE', AMATEUR: 'AMATEUR' };
    const nationalityNames = { MG:'Madagascar', FR:'France', SN:'Sénégal', BR:'Brésil', ES:'Espagne', AR:'Argentine', PT:'Portugal', JP:'Japon', NG:'Nigeria', IT:'Italie', GB:'Angleterre', KE:'Kenya' };
    const roleNames = { GK:'Gardien', DEF:'Défenseur', MID:'Milieu', FWD:'Attaquant' };
    const allClubs = clubs.listClubs();
    const localSelectedClub = selectedClubId ? clubs.getClub(selectedClubId) : null;
    const selectedClub = selectedClubId ? { ...(localSelectedClub || {}), ...(publicClubDirectoryCache.get(selectedClubId) || {}) } : null;
    title.textContent = selectedClub ? selectedClub.name : 'Clubs & championnats';
    subtitle.textContent = selectedClub ? `${selectedClub.city} · ${selectedClub.country} · ${divisionLabels[selectedClub.division]}${selectedClub.conference ? ' · CONFÉRENCE '+selectedClub.conference : ''}` : 'Clubs, identités et effectifs des championnats.';
    if (selectedClub) {
      const roster = (selectedClub.roster || []).slice().sort((a,b) => ({GK:0,DEF:1,MID:2,FWD:3}[a.role]-({GK:0,DEF:1,MID:2,FWD:3}[b.role]) || b.rating-a.rating));
      playerLibraryProfiles = roster.map(player => ({...player,clubId:selectedClub.id,clubName:selectedClub.name,clubDivision:selectedClub.division,careerPlayerId:`club-${selectedClub.id}-${player.id}`}));
      const average = roster.length ? Math.round(roster.reduce((sum,p)=>sum+p.rating,0)/roster.length) : 0;
      content.innerHTML = `<button class="text-cta" data-action="back-clubs">← RETOUR AUX CLUBS</button><section class="club-detail-hero">${crest(selectedClub)}<div><span class="eyebrow">${divisionLabels[selectedClub.division]}</span><h2>${escapeHTML(selectedClub.name)}</h2><p>${escapeHTML(selectedClub.city)} · ${escapeHTML(selectedClub.country)}</p><div class="club-detail-stats"><span><b>${selectedClub.rating}</b><small>NOTE CLUB</small></span><span><b>${roster.length}</b><small>JOUEURS</small></span><span><b>${average}</b><small>MOYENNE EFFECTIF</small></span><span><b>${selectedClub.reputation}</b><small>RÉPUTATION</small></span></div></div></section><section class="competition-panel club-partners-panel"><div class="panel-heading"><div><span class="eyebrow">IDENTITÉ ÉCONOMIQUE</span><h2>Partenaires & banques</h2></div></div><div id="club-finance-identities-list"><p class="notice">Chargement des partenaires du club…</p></div></section><section class="competition-panel roster-panel"><div class="panel-heading"><div><span class="eyebrow">EFFECTIF COMPLET</span><h2>Effectif · ${roster.length} joueurs</h2></div></div><div class="roster-filters game-roster-toolbar"><label>RECHERCHER<input id="roster-search" type="search" placeholder="Nom du joueur…" autocomplete="off"></label><div class="roster-role-quick"><span>POSTE</span><nav aria-label="Filtrer par poste"><button type="button" class="roster-role-pill active" data-roster-role="all" aria-pressed="true">TOUS</button><button type="button" class="roster-role-pill" data-roster-role="GK" aria-pressed="false">GARDIENS</button><button type="button" class="roster-role-pill" data-roster-role="DEF" aria-pressed="false">DÉFENSEURS</button><button type="button" class="roster-role-pill" data-roster-role="MID" aria-pressed="false">MILIEUX</button><button type="button" class="roster-role-pill" data-roster-role="FWD" aria-pressed="false">ATTAQUANTS</button></nav><select id="roster-role" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="all">Tous</option><option value="GK">Gardiens</option><option value="DEF">Défenseurs</option><option value="MID">Milieux</option><option value="FWD">Attaquants</option></select></div></div><div class="roster-player-grid" id="club-roster-rows">${roster.map((player,index)=>`<article class="roster-player-card" role="button" tabindex="0" aria-label="Ouvrir le profil de ${escapeHTML(player.name)}" data-player-profile="${index}" data-profile-origin="clubs" data-player-row data-name="${escapeHTML(player.name.toLowerCase())}" data-role="${player.role}"><div class="roster-player-top"><span class="roster-shirt-number">#${player.number}</span><span class="roster-position">${roleNames[player.role]||player.role}</span><b class="player-rating">${player.rating}</b></div><div class="roster-player-identity"><div class="roster-player-monogram">${escapeHTML(player.name.split(/\s+/).map(part=>part[0]).slice(0,2).join("").toUpperCase())}</div><div><h3>${escapeHTML(player.name)}</h3><p>${escapeHTML(player.archetype)}</p></div></div><div class="roster-player-meta"><span>${escapeHTML(nationalityNames[player.nationality]||player.nationality)}</span><span>${player.age} ANS</span><span>POT. ${player.potential}</span></div><div class="roster-player-attributes">${[["pace","VIT"],["shooting","TIR"],["passing","PAS"],["defense","DÉF"],["stamina","END"],["control","CTR"]].map(([key,label])=>`<span><small>${label}</small><b>${player.attributes?.[key]??player.rating}</b></span>`).join("")}</div></article>`).join("")}</div><p class="roster-empty hidden" id="roster-empty">Aucun joueur ne correspond à ces filtres.</p></section>${selectedClub.control==='open'?`<button class="primary-cta" data-action="take-club" data-club="${escapeHTML(selectedClub.id)}">REPRENDRE CE CLUB</button>`:''}<p class="notice">Les profils et identités sont fictifs. Les notes et potentiels sont des valeurs de jeu, pas des évaluations de personnes réelles.</p>`;
      mountClubDetailTabs(content);
      loadClubFinanceIdentitySection(selectedClub.id);
    } else {
      content.innerHTML = `<div class="club-discovery-toolbar game-club-toolbar">
        <label class="club-search-field"><span>RECHERCHER</span><input id="club-search" type="search" placeholder="Club, ville ou stade…" autocomplete="off"></label>
        <nav class="club-division-pills" aria-label="Choisir une division">
          <button type="button" class="club-division-pill active" data-club-division="all">TOUTES</button>
          ${clubs.listDivisions().map(d=>`<button type="button" class="club-division-pill" data-club-division="${escapeHTML(d.id)}">${escapeHTML(d.id)}</button>`).join('')}
        </nav>
        <nav class="club-conference-pills" aria-label="Choisir un groupe">
          <button type="button" class="club-conference-pill active" data-club-conference="all" aria-pressed="true">TOUS GROUPES</button>
          ${['A','B','C','D'].map(value=>`<button type="button" class="club-conference-pill" data-club-conference="${value}" aria-pressed="false">${value}</button>`).join('')}
        </nav>
        <select id="club-division-filter" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="all">Toutes les divisions</option>${clubs.listDivisions().map(d=>`<option value="${escapeHTML(d.id)}">${escapeHTML(d.name)}</option>`).join('')}</select>
        <select id="club-conference-filter" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="all">Toutes les conférences</option><option>A</option><option>B</option><option>C</option><option>D</option></select>
        <select id="club-country-filter" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="all">Tous les pays</option>${[...new Set(allClubs.map(c=>c.country))].sort().map(country=>`<option value="${escapeHTML(country)}">${escapeHTML(country)}</option>`).join('')}</select>
        <select id="club-sort" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="rating">Niveau du club</option><option value="name">Nom A–Z</option><option value="roster">Taille de l’effectif</option><option value="reputation">Réputation</option></select>
        
      </div>${clubs.listDivisions().map(division=>`<details class="club-division" data-division="${escapeHTML(division.id)}" ${division.id==='D1'?'open':''}><summary class="club-division-heading"><div><span class="eyebrow">${divisionLabels[division.id]}</span><h2>${escapeHTML(division.name)}</h2></div></summary><div class="club-grid">${division.clubs.map(club=>`<article class="club-card" data-club-card data-name="${escapeHTML(club.name.toLocaleLowerCase('fr'))}" data-location="${escapeHTML(`${club.city} ${club.country} ${club.stadium}`.toLocaleLowerCase('fr'))}" data-country="${escapeHTML(club.country)}" data-division="${escapeHTML(club.division)}" data-rating="${club.rating}" data-roster="${club.roster.length}" data-reputation="${club.reputation}">${crest(club)}<div class="club-card-copy"><h3>${escapeHTML(club.name)}</h3><p>${escapeHTML(club.city)} · ${escapeHTML(club.country)}</p><div class="club-meta-line"><span>Niveau ${club.rating}</span><span>${club.roster.length} joueurs</span><span>${club.reputation} réputation</span></div><div class="club-stadium">${escapeHTML(club.stadium)}</div><div class="club-roster-preview"><b>EFFECTIF · ${club.roster.length} JOUEURS</b><span>${club.roster.slice(0,3).map(player=>escapeHTML(player.name)).join(' · ')}${club.roster.length>3?' · …':''}</span></div><button class="small-action" data-action="view-roster" data-club="${escapeHTML(club.id)}">VOIR L’EFFECTIF COMPLET</button>${club.control === 'open' ? `<button class="small-action" data-action="take-club" data-club="${escapeHTML(club.id)}">REPRENDRE CE CLUB</button>` : ''}</div></article>`).join('')}</div></section>`).join('')}<p class="notice">Catalogue local chargé · vérification de la saison active en cours.</p><p class="notice" id="club-directory-status" aria-live="polite">Synchronisation du catalogue…</p><p class="notice">Les identités des clubs et joueurs sont fictives. Les fiches publiques n’exposent pas les contrats privés.</p>`;
      loadPublicClubDirectory();
    }
  } else if (page === 'competitions') {
    const playerClubId = career.clubId || null;
    const activePlayerContract = Boolean(playerClubId && career.contract && career.contract.clubId === playerClubId && !career.getContractStatus()?.expired);
    simulateDueSystemFixtures({
      clubManager: clubs,
      playerClubId: activePlayerContract ? playerClubId : null,
      now: Date.now()
    });
    const divisions = clubs.listDivisions();
    const division = divisions[0] || { id:'D1', name:'Premier League' };
    const standings = clubs.standings(division.id);
    const fixtures = clubs.fixtures.slice().sort((a,b) => {
      const aPlayer = playerClubId && (a.homeClubId === playerClubId || a.awayClubId === playerClubId) ? 0 : 1;
      const bPlayer = playerClubId && (b.homeClubId === playerClubId || b.awayClubId === playerClubId) ? 0 : 1;
      return aPlayer - bPlayer || new Date(a.scheduledAt) - new Date(b.scheduledAt);
    });
    const divisionOptions = divisions.map(item=>`<option value="${escapeHTML(item.id)}">${escapeHTML(item.id)} · ${escapeHTML(item.name)}</option>`).join('');
    const standingsRows = standings.map((club,index)=>`<tr><td>${index+1}</td><td><b>${escapeHTML(club.name)}</b></td><td>${club.played}</td><td>${club.wins}</td><td>${club.draws}</td><td>${club.losses}</td><td>${club.goalsFor}</td><td>${club.goalsAgainst}</td><td><b>${club.points}</b></td></tr>`).join('');
    const fixtureCards = fixtures.slice(0,12).map(f=>{
      const home=clubs.getClub(f.homeClubId),away=clubs.getClub(f.awayClubId);
      const isPlayerFixture = activePlayerContract && f.status === 'scheduled' && (f.homeClubId === playerClubId || f.awayClubId === playerClubId);
      const score = f.status === 'completed' ? `${f.result.home} – ${f.result.away}` : 'VS';
      return `<article class="fixture-row"><span><b>${escapeHTML(home?.name||'Club')}</b><small>${new Date(f.scheduledAt).toLocaleDateString('fr-FR')} · ${escapeHTML(f.division||'Championnat')}</small></span><strong>${score}</strong><span><b>${escapeHTML(away?.name||'Club')}</b><small>${f.status==='completed'?'TERMINÉ':escapeHTML(f.conference ? 'GROUPE '+f.conference : 'CHAMPIONNAT')}</small></span>${isPlayerFixture ? `<button class="small-action" data-action="play-fixture" data-fixture="${escapeHTML(f.id)}">JOUER</button>` : ''}</article>`;
    }).join('');
    const cocState = progressOfflineCocSeason();
    const coc = cocState.competition;
    const cocGroup = coc.groups.find(group => group.members.some(member => member.id === cocState.playerClubId)) || coc.groups[0];
    const cocGroupRows = cocGroup.standings.map((club,index)=>`<tr><td>${index+1}</td><td><b>${escapeHTML(club.name)}</b></td><td>${club.played}</td><td>${club.wins}</td><td>${club.draws}</td><td>${club.losses}</td><td><b>${club.points}</b></td></tr>`).join('');
    const cocFixtureStage = coc.stage === 'group-stage' ? 'group' : 'knockout';
    const cocFixtures = coc.fixtures.filter(match => cocState.playerClubId
      ? match.stage === cocFixtureStage && (match.homeClubId === cocState.playerClubId || match.awayClubId === cocState.playerClubId)
      : match.stage === 'group' && match.groupId === cocGroup.id).sort((a,b)=>a.round-b.round);
    const cocFixtureRows = cocFixtures.map(match=>{
      const home=coc.members.find(item=>item.id===match.homeClubId),away=coc.members.find(item=>item.id===match.awayClubId);
      const score=match.status==='completed'?`${match.result.home} – ${match.result.away}`:'VS';
      const playable=Boolean(cocState.playerClubId && match.status==='scheduled' && match.homeClubId && match.awayClubId);
      return `<article class="fixture-row"><span><b>${escapeHTML(home?.name||'À déterminer')}</b><small>${match.stage==='group'?'PHASE DE GROUPES':match.roundLabel||'ÉLIMINATION DIRECTE'}</small></span><strong>${score}</strong><span><b>${escapeHTML(away?.name||'À déterminer')}</b><small>${match.status==='completed'?'TERMINÉ':match.status==='waiting'?'EN ATTENTE':'À JOUER'}</small></span>${playable?`<button class="small-action" data-action="play-coc-fixture" data-fixture="${escapeHTML(match.id)}">JOUER</button>`:''}</article>`;
    }).join('');
    const cocStatus = coc.stage==='completed' ? `COC · VAINQUEUR : ${escapeHTML(coc.members.find(item=>item.id===coc.championClubId)?.name||'Club champion')}` : coc.stage==='knockout' ? 'COC · PHASE À ÉLIMINATION DIRECTE' : 'COC · 26 GROUPES · 156 CLUBS';
    const cocParticipationHint = cocState.playerClubId ? '' : '<p class="notice">Signe un contrat avec un club pour participer au COC. Le tournoi reste en attente jusque-là.</p>';
    title.textContent = 'Compétitions'; subtitle.textContent = 'Championnats et coupe continentale en mode local.';
    content.innerHTML = `<div class="game-competition-screen">
      <nav class="game-screen-tabs competition-tabs" aria-label="Rubriques compétition"><button class="game-screen-tab active" data-competition-tab="standings" aria-selected="true">CLASSEMENT</button><button class="game-screen-tab" data-competition-tab="calendar" aria-selected="false">CALENDRIER</button><button class="game-screen-tab" data-competition-tab="coc" aria-selected="false">COC</button></nav>
      <section class="game-screen-panel competition-view" data-competition-panel="standings">
        <div class="competition-quick-header"><div><span class="eyebrow">SAISON LOCALE</span><h2 id="competition-division-name">${escapeHTML(division.name)}</h2></div><div class="competition-division-pills" role="group" aria-label="Choisir une division">${divisions.map(item=>`<button type="button" class="competition-division-pill ${item.id===division.id?'active':''}" data-competition-division="${escapeHTML(item.id)}" aria-pressed="${item.id===division.id?'true':'false'}">${escapeHTML(item.id)}</button>`).join('')}</div><select id="competition-division" class="club-filter-proxy" tabindex="-1" aria-hidden="true">${divisionOptions}</select></div>
        <div class="competition-table-wrap"><table class="standings-table compact-standings"><thead><tr><th>#</th><th>CLUB</th><th>J</th><th>V</th><th>N</th><th>D</th><th>BP</th><th>BC</th><th>PTS</th></tr></thead><tbody id="competition-standings-body">${standingsRows||'<tr><td colspan="9">Aucun club enregistré.</td></tr>'}</tbody></table></div>
        <p class="notice">Les points évoluent uniquement après un résultat enregistré.</p>
      </section>
      <section class="game-screen-panel competition-view" data-competition-panel="calendar" hidden>
        <div class="competition-quick-header"><div><span class="eyebrow">RENCONTRES PROGRAMMÉES</span><h2>Calendrier</h2></div><span class="local-tag">${fixtures.length} MATCHS</span></div>${fixtures.length ? "" : '<button class="primary-cta" data-action="create-schedule">GÉNÉRER LE CALENDRIER</button>'}
        <div class="fixture-list compact-fixtures">${fixtureCards||'<div class="empty-fixtures"><b>Calendrier vide</b><p>Les prochaines rencontres apparaîtront ici.</p></div>'}</div>
      </section>
      <section class="game-screen-panel competition-view" data-competition-panel="coc" hidden>
        <div class="competition-quick-header"><div><span class="eyebrow">CUP OF CHAMPION</span><h2>${cocStatus}</h2></div><span class="local-tag">LOCAL · OFFLINE</span></div>${cocParticipationHint}
        <div class="competition-table-wrap"><table class="standings-table compact-standings"><thead><tr><th>#</th><th>CLUB · GROUPE ${escapeHTML(cocGroup.id)}</th><th>J</th><th>V</th><th>N</th><th>D</th><th>PTS</th></tr></thead><tbody>${cocGroupRows}</tbody></table></div>
        <div class="fixture-list compact-fixtures">${cocFixtureRows||'<div class="empty-fixtures"><b>Aucune rencontre à afficher</b><p>Le calendrier COC local est à jour.</p></div>'}</div>
      </section>
    </div>`;
  } else if (page === 'results') {
    title.textContent = 'Résultats des matchs';
    subtitle.textContent = 'Scores et rencontres terminées.';
    renderResultsPage(0);
  } else if (page === 'rankings') {
    title.textContent = 'Classements';
    const rankingScope = getDefaultRankingScope();
    subtitle.textContent = rankingScope.clubId ? 'Votre championnat en premier · autres divisions accessibles.' : 'Classements de la saison locale.';
    content.innerHTML = '<section class="competition-panel"><p class="notice" id="rankings-status">Calcul des classements locaux…</p></section>';
    loadServerRankings(rankingScope.division, rankingScope.conference);
  } else if (page === 'settings') {
    title.textContent = 'Paramètres';
    subtitle.textContent = 'Réglages rapides · effet au prochain match.';
    const cameraOptions = [['player','JOUEUR'],['touchline','TOUCHE'],['broadcast','TV'],['close','PROCHE'],['tactical','TACTIQUE'],['spectator','LIBRE']];
    const qualityOptions = [['auto','AUTO'],['low','ÉCO'],['medium','STANDARD'],['high','ÉLEVÉE']];
    content.innerHTML = `<section class="settings-card settings-quick-card" aria-label="Paramètres du jeu">
      <div class="settings-quick-group">
        <div class="settings-quick-heading"><span class="settings-icon" aria-hidden="true">◉</span><div><b>Caméra</b><small>Vue du match</small></div></div>
        <nav class="settings-pills settings-camera-options" aria-label="Choisir la caméra">${cameraOptions.map(([value,label])=>'<button type="button" class="settings-pill'+(preferences.cameraMode===value?' active':'')+'" data-setting-camera="'+value+'" aria-pressed="'+(preferences.cameraMode===value)+'">'+label+'</button>').join('')}</nav>
      </div>
      <div class="settings-quick-group">
        <div class="settings-quick-heading"><span class="settings-icon" aria-hidden="true">◐</span><div><b>Zoom caméra</b><small>Réglage de distance</small></div><strong class="settings-zoom-value" id="settings-zoom-value">${preferences.cameraZoom}%</strong></div>
        <div class="settings-stepper" aria-label="Régler le zoom caméra">
          <button type="button" class="settings-step-button" data-setting-zoom-step="-5" aria-label="Diminuer le zoom">−</button>
          <div class="settings-zoom-track"><span style="width:${preferences.cameraZoom}%"></span></div>
          <button type="button" class="settings-step-button" data-setting-zoom-step="5" aria-label="Augmenter le zoom">+</button>
        </div>
      </div>
      <div class="settings-quick-group">
        <div class="settings-quick-heading"><span class="settings-icon" aria-hidden="true">▧</span><div><b>Qualité graphique</b><small>Adaptée aux performances du téléphone</small></div></div>
        <nav class="settings-pills settings-quality-options" aria-label="Choisir la qualité graphique">${qualityOptions.map(([value,label])=>'<button type="button" class="settings-pill'+(preferences.quality===value?' active':'')+'" data-setting-quality="'+value+'" aria-pressed="'+(preferences.quality===value)+'">'+label+'</button>').join('')}</nav>
      </div>
      <p class="settings-feedback" id="settings-feedback" role="status" aria-live="polite">Les changements sont enregistrés automatiquement.</p>
    </section>
    <section class="competition-panel settings-account-shortcut"><div class="panel-heading"><div><span class="eyebrow">JOUEUR</span><h2>Profil et sauvegarde</h2></div><span class="local-tag">LOCAL</span></div><p class="notice">Protège ta carrière et retrouve-la sur un autre appareil.</p><button class="small-action" type="button" data-page="account"><span aria-hidden="true">◎</span> PROFIL & SAUVEGARDE <span aria-hidden="true">→</span></button></section>`;
  } else if (page === 'account') {
    title.textContent = 'Profil local';
    subtitle.textContent = 'Votre joueur et votre progression restent sur cet appareil.';
    const profile = profileStore.profile;
    const localId = localPlayerIdentity?.id || 'Profil local';
    const matches = seasonStats.snapshot().totals.matches;
    content.innerHTML = '<section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">IDENTITÉ FOOTBALL RP</span><h2>' + escapeHTML(profile.identity.displayName) + '</h2></div><span class="local-tag">LOCAL</span></div>'
      + '<p class="notice">Identifiant : ' + escapeHTML(localId) + ' · Niveau ' + profile.progression.level + ' · ' + matches + ' match(s) joués.</p>'
      + '<p class="notice">Toutes les fonctions du jeu sont en mode local. Aucun compte, serveur, matchmaking ou service Internet n’est requis.</p></section>'
      + '<section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">SAUVEGARDE</span><h2>Données sur cet appareil</h2></div><span class="local-tag">AUTOMATIQUE</span></div>'
      + '<p class="notice">Le joueur, son apparence, ses attributs, ses pièces, sa carrière, ses contrats, les effectifs et les résultats sont enregistrés localement.</p>'
      + '<p class="notice">Conserve une copie de sauvegarde avant de désinstaller le jeu ou d’effacer ses données.</p><div class="backup-actions"><button class="primary-cta" data-action="export-local-backup">EXPORTER LA SAUVEGARDE</button><button class="small-action" data-action="import-local-backup">IMPORTER UNE SAUVEGARDE</button><input id="local-backup-file" type="file" accept="application/json,.json" hidden></div><p class="notice" id="local-backup-status" aria-live="polite">La sauvegarde contient le joueur, la carrière, les clubs, les finances et les paramètres.</p></section>';

  } else if (page === 'mercato') {
    if (!OFFLINE_ONLY && accountClient.hasSession) {
      title.textContent = 'Mercato & contrats';
      subtitle.textContent = 'Contrat, offres et transferts de votre carrière.';
      content.innerHTML = '<section class="competition-panel"><p class="notice">Chargement de votre carrière serveur…</p></section>';
      void loadServerMercato();
    } else {
    career.refreshContractStatus();
    career.refreshOfferStatuses();
    const clubsList = clubs.listClubs();
    const currentClub = career.clubId ? clubs.getClub(career.clubId) : null;
    const hasActiveContract = Boolean(career.contract && !career.getContractStatus()?.expired);
    const pending = [...career.offers.values()].filter(offer => offer.status === 'pending');
    const history = career.history.slice().reverse().slice(0, 8);
    const salaryStatus = career.getSalaryStatus();
    const open = career.isTransferWindowOpen();
    const nextWindow = career.transferWindows.find(window => window.start > Date.now());
    const dateLabel = value => new Date(value).toLocaleDateString('fr-FR');
    title.textContent = 'Mercato & contrats'; subtitle.textContent = 'Votre parcours professionnel, vos offres et vos négociations.';
    content.innerHTML = `<div class="career-summary"><div><span class="eyebrow">BUDGET DE TRANSFERT LOCAL</span><strong>${career.wallet.toLocaleString('fr-FR')} crédits</strong><small>Solde indépendant des crédits d'entraînement.</small></div><div><span class="eyebrow">FENÊTRE DE TRANSFERT</span><strong class="${open?'window-open':'window-closed'}">${open?'OUVERTE':'FERMÉE'}</strong><small>${open?'Les transferts peuvent être conclus.':nextWindow?`Prochaine ouverture : ${dateLabel(nextWindow.start)} au ${dateLabel(nextWindow.end)}.`:'Aucune fenêtre programmée.'}</small></div></div>
      <section class="competition-panel contract-panel"><div class="panel-heading"><div><span class="eyebrow">SITUATION PROFESSIONNELLE</span><h2>Mon contrat</h2></div><span class="local-tag">CARRIÈRE LOCALE</span></div>${hasActiveContract?`<div class="contract-details"><b>${escapeHTML(currentClub?.name || career.contract.clubId)}</b><span>Salaire : ${career.contract.salary.toLocaleString('fr-FR')} crédits / semaine</span><span>Signé le ${dateLabel(career.contract.signedAt)} · Expire le ${dateLabel(career.contract.expiresAt)}</span><small>${salaryStatus?.paymentBeforeExpiry ? 'Prochain versement estimé : ' + dateLabel(salaryStatus.nextPaymentAt) + ' · ' + (salaryStatus.daysUntilPayment === 0 ? 'échéance atteinte' : 'dans ' + salaryStatus.daysUntilPayment + ' jour(s)') : 'Aucun versement hebdomadaire prévu avant la fin du contrat.'}</small><small>Statut : ${escapeHTML(career.getContractStatus()?.status || career.contract.status)} · ${career.getContractStatus()?.daysRemaining || 0} jour(s) restant(s)</small><div class="contract-actions"><label>Nouveau salaire / semaine<input id="renew-contract-salary" type="number" min="0" max="100000" value="${career.contract.salary}"></label><button class="small-action" data-action="renew-contract">RENOUVELER · 180 JOURS</button><button class="text-cta" data-action="terminate-contract">RÉSILIER LE CONTRAT</button></div></div>`:`<p class="notice">Vous n'avez pas encore de contrat. Choisissez un club pour commencer votre carrière.</p><div class="sign-contract-row"><label>Club<select id="contract-club">${clubsList.map(c=>`<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)} · niveau ${c.rating}</option>`).join('')}</select></label><label>Salaire / semaine<input id="contract-salary" type="number" min="0" max="100000" value="120"></label><button class="primary-cta" data-action="sign-contract">SIGNER MON PREMIER CONTRAT</button></div>`}</section>
      <section class="competition-panel market-panel"><div class="panel-heading"><div><span class="eyebrow">OFFRES DES CLUBS</span><h2>Table des négociations</h2></div><button class="small-action" data-page="players">BIBLIOTHÈQUE DES JOUEURS</button><button class="small-action" data-action="generate-offers" ${hasActiveContract?'':'disabled'}>SOLLICITER DES OFFRES</button></div>${pending.length?`<div class="offer-list">${pending.map(offer=>{const club=clubs.getClub(offer.fromClubId);return `<article class="offer-card"><div class="offer-heading"><b>${escapeHTML(club?.name||offer.fromClubId)}</b><span>OFFRE EN ATTENTE</span></div><div class="offer-terms"><label>Salaire / semaine<input type="number" min="0" max="100000" id="salary-${escapeHTML(offer.id)}" value="${offer.salary}"></label><label>Indemnité de transfert<input type="number" min="0" max="1000000" id="fee-${escapeHTML(offer.id)}" value="${offer.fee}"></label></div><div class="offer-actions"><button class="small-action" data-action="negotiate-offer" data-offer="${escapeHTML(offer.id)}">NÉGOCIER</button><button class="small-action accept-action" data-action="accept-offer" data-offer="${escapeHTML(offer.id)}" ${open?'':'disabled'}>ACCEPTER</button><button class="text-cta" data-action="reject-offer" data-offer="${escapeHTML(offer.id)}">REFUSER</button></div></article>`;}).join('')}</div>`:`<div class="empty-fixtures"><b>Aucune offre en attente</b><p>${hasActiveContract?'Sollicitez les clubs pour recevoir des propositions de démonstration.':'Signez d’abord un contrat pour accéder au marché.'}</p></div>`}</section>
      <section class="competition-panel market-history"><div class="panel-heading"><div><span class="eyebrow">JOURNAL DE CARRIÈRE</span><h2>Historique</h2></div></div>${history.length?`<div class="history-list">${history.map(item=>`<div><b>${item.type==='signing'?'Signature':item.type==='transfer'?'Transfert':item.type==='renewal'?'Renouvellement':item.type==='termination'?'Résiliation':item.type==='contract-expired'?'Fin de contrat':item.type==='salary'?'Salaire':'Match'}</b><span>${item.type==='signing'?`Contrat avec ${escapeHTML(clubs.getClub(item.clubId)?.name||item.clubId)}`:item.type==='transfer'?`${escapeHTML(clubs.getClub(item.from)?.name||item.from||'Sans club')} → ${escapeHTML(clubs.getClub(item.to)?.name||item.to)}`:item.type==='renewal'?`Contrat renouvelé avec ${escapeHTML(clubs.getClub(item.clubId)?.name||item.clubId)} · ${item.salary} crédits / semaine`:item.type==='termination'?`Contrat résilié · ${escapeHTML(clubs.getClub(item.clubId)?.name||item.clubId)}`:item.type==='contract-expired'?`Contrat arrivé à échéance · ${escapeHTML(clubs.getClub(item.clubId)?.name||item.clubId)}`:item.type==='salary'?`${item.periods} semaine(s) payée(s) · +${item.amount.toLocaleString('fr-FR')} crédits`:`${item.result==='win'?'Victoire':item.result==='draw'?'Match nul':'Défaite'} · ${item.goals||0} but(s)`}</span><small>${dateLabel(item.date)}</small></div>`).join('')}</div>`:`<p class="notice">Votre historique apparaîtra ici après vos signatures et transferts.</p>`}</section><p class="notice">Mode prototype hors ligne : les offres sont générées localement à partir des niveaux des clubs. Aucun joueur réel, club réel ou serveur de transfert n'est connecté.</p>`;
      mountMercatoScreenTabs(content);
    }
  } else {
    const labels = {rankings:['Classements','Les classements seront alimentés par les résultats officiels une fois le système de compétition connecté.'],community:['Communauté','Les profils en ligne, invitations et interactions sociales nécessitent le serveur multijoueur.']};
    const [t,d] = labels[page] || ['Module','Ce module sera disponible dans une prochaine version.'];
    title.textContent = t; subtitle.textContent = d;
    content.innerHTML = `<div class="coming-soon"><span>EN DÉVELOPPEMENT</span><h2>${escapeHTML(t)}</h2><p>${escapeHTML(d)}</p><button class="secondary-cta" data-page="home">RETOUR À L’ACCUEIL</button></div>`;
  }
  if (page === 'player') mountPlayerScreenTabs(content);
  if (page === 'mercato') mountMercatoScreenTabs(content);

}

function getDefaultRankingScope() {
  const clubId = career.clubId || career.contract?.clubId || null;
  const club = clubId ? clubs.getClub(clubId) : null;
  if (!club || !['D1','D2','D3','D4','D5'].includes(club.division)) {
    return { division: 'all', conference: 'all', clubId: null };
  }
  return {
    division: club.division,
    conference: club.conference || 'all',
    clubId: club.id
  };
}

let publicRankingsRequest = 0;
async function loadServerRankings(division = null, conference = null) {
  const scope = getDefaultRankingScope();
  division = division || scope.division;
  conference = conference || scope.conference;
  const host = document.getElementById('menu-content');
  if (!host) return;
  const selectedDivisions = division === 'all' ? clubs.listDivisions() : clubs.listDivisions().filter(item => item.id === division);
  const groups = selectedDivisions.map(item => {
    const rows = clubs.standings(item.id).filter(club => conference === 'all' || !club.conference || club.conference === conference);
    const body = rows.map((club, index) => '<tr' + (club.id === scope.clubId ? ' class="ranking-current-club"' : '') + '><td>' + (index + 1) + '</td><td><b>' + escapeHTML(club.name) + (club.id === scope.clubId ? ' · VOUS' : '') + '</b></td><td>' + club.played + '</td><td>' + club.wins + '</td><td>' + club.draws + '</td><td>' + club.losses + '</td><td>' + club.goalsFor + '</td><td>' + club.goalsAgainst + '</td><td>' + (club.goalsFor - club.goalsAgainst) + '</td><td><b>' + club.points + '</b></td></tr>').join('');
    return '<details class="division-table-block ranking-group" ' + (item.id === (scope.clubId ? clubs.getClub(scope.clubId)?.division : 'D1') ? 'open' : '') + '><summary class="division-table-title"><b>' + item.id + '</b><span>' + escapeHTML(item.name) + '</span><small>' + rows.length + ' clubs · classement local</small></summary><div class="ranking-group-content"><div class="table-scroll"><table class="standings-table"><thead><tr><th>#</th><th>CLUB</th><th>J</th><th>V</th><th>N</th><th>D</th><th>BP</th><th>BC</th><th>Diff.</th><th>PTS</th></tr></thead><tbody>' + (body || '<tr><td colspan="10">Aucun club dans ce groupe.</td></tr>') + '</tbody></table></div></div></details>';
  }).join('');
  host.innerHTML = '<div class="competition-layout" data-rankings-page><section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">SAISON LOCALE</span><h2>Classements</h2></div><span class="local-tag">SUR CET APPAREIL</span></div><div class="ranking-filter-bar"><div class="ranking-filter-group"><span>DIVISION</span><nav class="ranking-pills">' + ['all','D1','D2','D3','D4','D5'].map(value => '<button type="button" class="ranking-pill' + (division === value ? ' active' : '') + '" data-ranking-division="' + value + '" aria-pressed="' + (division === value) + '">' + (value === 'all' ? 'TOUTES' : value) + '</button>').join('') + '</nav></div><div class="ranking-filter-group"><span>GROUPE</span><nav class="ranking-pills ranking-conference-pills">' + ['all','A','B','C','D'].map(value => '<button type="button" class="ranking-pill' + (conference === value ? ' active' : '') + '" data-ranking-conference="' + value + '" aria-pressed="' + (conference === value) + '">' + (value === 'all' ? 'TOUS' : value) + '</button>').join('') + '</nav></div><select id="ranking-division" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="all">Toutes</option>' + ['D1','D2','D3','D4','D5'].map(value => '<option value="' + value + '"' + (division === value ? ' selected' : '') + '>' + value + '</option>').join('') + '</select><select id="ranking-conference" class="club-filter-proxy" aria-hidden="true" tabindex="-1"><option value="all">Tous</option>' + ['A','B','C','D'].map(value => '<option value="' + value + '"' + (conference === value ? ' selected' : '') + '>' + value + '</option>').join('') + '</select></div>' + (groups || '<p class="notice">Aucun classement disponible.</p>') + '</section></div><p class="notice">Les classements sont enregistrés localement. Les résultats des matchs amicaux ne modifient pas automatiquement les championnats.</p>';
}

let resultsRequestSequence = 0;
const resultNumber = value => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;

async function renderResultsPage(offset = 0, selectedMatchId = null) {
  const content = document.getElementById('menu-content');
  if (!content) return;
  const matches = seasonStats.snapshot().matches.slice().reverse();
  const limit = 10;
  const start = Math.max(0, Math.floor(offset / limit) * limit);
  const rows = matches.slice(start, start + limit);
  const cards = rows.map(match => {
    const outcome = match.result === 'win' ? 'VICTOIRE' : match.result === 'draw' ? 'MATCH NUL' : 'DÉFAITE';
    const stats = '<div class="result-player-table"><span>' + match.goals + ' BUTS</span><span>' + match.assists + ' PD</span><span>' + match.shots + ' TIRS</span><span>' + match.passes + ' PASSES</span><span>' + match.tackles + ' TACKLES</span><span>' + match.interceptions + ' INTERCEPTIONS</span><span>' + match.saves + ' ARRÊTS</span></div>';
    return '<article class="result-card"><div class="result-card-top"><span>' + new Date(match.date).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) + '</span><small>MATCH LOCAL</small></div><div class="result-scoreline"><div><b>' + escapeHTML(profileStore.profile.identity.displayName) + '</b><strong>' + match.goals + ' but(s)</strong></div><i>·</i><div><b>' + escapeHTML(match.opponent || 'Équipe du système') + '</b><strong>' + escapeHTML(outcome) + '</strong></div></div>' + stats + '<div class="result-card-bottom"><span class="result-outcome">' + outcome + '</span><span>NOTE ' + match.rating + ' · ' + Math.floor(match.minutesPlayedMs / 60000) + ' min</span></div></article>';
  }).join('');
  content.innerHTML = '<section class="competition-panel results-panel"><div class="panel-heading"><div><span class="eyebrow">HISTORIQUE PERSONNEL</span><h2>' + matches.length + ' rencontre(s)</h2></div><span class="local-tag">SAUVEGARDE LOCALE</span></div>' + (cards || '<div class="empty-fixtures"><b>Aucun match terminé</b><p>Tes rencontres et performances apparaîtront ici après le premier coup de sifflet final.</p></div>') + '<div class="results-pagination"><span>Page ' + (Math.floor(start / limit) + 1) + ' · ' + matches.length + ' résultat(s)</span><div><button class="small-action" data-action="results-page" data-offset="' + Math.max(0, start - limit) + '" ' + (!start ? 'disabled' : '') + '>← PRÉCÉDENTS</button><button class="small-action" data-action="results-page" data-offset="' + (start + limit) + '" ' + (start + limit >= matches.length ? 'disabled' : '') + '>SUIVANTS →</button></div></div></section>';
}

async function renderResultDetail(roomId, requestId = resultsRequestSequence) {
  if (OFFLINE_ONLY) return;
  const host = document.getElementById('result-detail');
  if (!host || !/^[a-f0-9]{12}$/.test(roomId)) return;
  host.innerHTML = '<p class="notice">Chargement de la feuille de match…</p>';
  try {
    const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/result`, { cache: 'no-store' });
    if (!response.ok) throw new Error('La feuille de match n’est plus disponible sur le serveur.');
    const result = await response.json();
    if (requestId !== resultsRequestSequence || !document.getElementById('result-detail')) return;
    const detailBlueName=result.teams?.blue?.name||'Équipe bleue';
    const detailRedName=result.teams?.red?.name||'Équipe rouge';
    const detailBlueScore=resultNumber(result.score?.blue);
    const detailRedScore=resultNumber(result.score?.red);
    const detailOutcome=result.outcome==='draw'?'MATCH NUL':result.outcome==='blue'?'VICTOIRE · '+detailBlueName:result.outcome==='red'?'VICTOIRE · '+detailRedName:'RENCONTRE TERMINÉE';
    const detailDate=Number.isFinite(Number(result.finalizedAt))?new Date(Number(result.finalizedAt)).toLocaleString('fr-FR',{dateStyle:'full',timeStyle:'short'}):'Date non renseignée';
    const stats = result.teamStats || {};
    const teamPanel = (key, fallback) => { const row = stats[key] || {}; const label = result.teams?.[key]?.name || fallback; return `<div class="result-team-stats"><b>${escapeHTML(label)}</b><span>${resultNumber(row.goals)} but(s)</span><span>${resultNumber(row.shots)} tir(s)</span><span>${resultNumber(row.passes)} passe(s)</span><span>${resultNumber(row.tackles)} tacle(s)</span><span>${resultNumber(row.interceptions)} interception(s)</span><span>${resultNumber(row.saves)} arrêt(s)</span></div>`; };
    const players = Array.isArray(result.players) ? result.players : [];
    const playerCards = players.slice().sort((a,b) => (a.team || '').localeCompare(b.team || '') || (b.stats?.goals || 0) - (a.stats?.goals || 0)).map(player => {
      const teamName = result.teams?.[player.team]?.name || (player.team === 'blue' ? 'Équipe bleue' : 'Équipe rouge');
      const statsRow = player.stats || {};
      return `<article class="result-player-card"><div class="result-player-identity"><div><b>${escapeHTML(player.name || 'Joueur')}</b><small>${escapeHTML(teamName)}</small></div><span class="result-player-type">${player.isBot ? 'SYSTÈME' : 'HUMAIN'}</span></div><div class="result-player-numbers"><span><b>${resultNumber(statsRow.goals)}</b><small>BUTS</small></span><span><b>${resultNumber(statsRow.assists)}</b><small>PD</small></span><span><b>${resultNumber(statsRow.shots)}</b><small>TIRS</small></span><span><b>${resultNumber(statsRow.passes)}</b><small>PASSES</small></span><span><b>${resultNumber(statsRow.tackles)}</b><small>TACLES</small></span><span><b>${resultNumber(statsRow.interceptions)}</b><small>INT.</small></span><span><b>${resultNumber(statsRow.saves)}</b><small>ARRÊTS</small></span></div></article>`;
    }).join('');
    host.innerHTML = `<section class="result-detail-card"><div class="panel-heading"><div><span class="eyebrow">FEUILLE DE MATCH</span><h2>Résumé de la rencontre</h2><small class="result-detail-date">${escapeHTML(detailDate)}</small></div><button class="small-action" data-action="close-result">FERMER</button></div><div class="result-detail-score"><div><b>${escapeHTML(detailBlueName)}</b><strong>${detailBlueScore}</strong></div><span>–</span><div><b>${escapeHTML(detailRedName)}</b><strong>${detailRedScore}</strong></div><small>${escapeHTML(detailOutcome)}</small></div><h3 class="result-section-title">STATISTIQUES DES ÉQUIPES</h3><div class="result-team-grid">${teamPanel('blue','ÉQUIPE BLEUE')}${teamPanel('red','ÉQUIPE ROUGE')}</div><div class="result-player-section"><div class="result-player-heading"><b>PERFORMANCES INDIVIDUELLES</b><span>${players.length} joueurs</span></div><div class="result-player-grid">${playerCards || '<p class="notice">Aucune statistique individuelle disponible.</p>'}</div></div></section>`;
  } catch (error) {
    if (requestId === resultsRequestSequence && host.isConnected) host.innerHTML = `<p class="notice">${escapeHTML(error?.message || 'Erreur de chargement de la feuille de match.')}</p>`;
  }
}

async function refreshOnlineRooms() {
  if (OFFLINE_ONLY) return;
  const list = document.getElementById('online-room-list');
  const status = document.getElementById('online-status');
  if (!list) return;
  list.innerHTML = '<p class="notice">Recherche des salons…</p>';
  try {
    const rooms = await onlineClient.listRooms();
    if (!document.getElementById('online-room-list')) return;
    list.innerHTML = rooms.length ? rooms.map(room => `<div class="fixture-row"><span><b>${escapeHTML(room.name)}</b><small>${room.phase === 'playing' ? 'EN COURS' : 'EN ATTENTE'} · ${room.durationMinutes} min · ${room.humanCounts.blue + room.humanCounts.red}/10 humains</small></span><button class="small-action" data-action="join-listed-room" data-room="${room.id}">REJOINDRE</button></div>`).join('') : '<p class="notice">Aucun salon actif. Crée le premier.</p>';
    if (status) status.textContent = `${rooms.length} salon(s) disponible(s).`;
  } catch (error) {
    list.innerHTML = '<p class="notice">Impossible de contacter le serveur de match.</p>';
    if (status) status.textContent = `Connexion indisponible : ${String(error.message || error).slice(0, 80)}`;
  }
}

async function createOnlineRoom() {
  if (OFFLINE_ONLY) return;
  const status = document.getElementById('online-status');
  if (status) status.textContent = 'Création du salon…';
  try {
    const homeClub = clubs.getClub(selectedMatchup.home);
    const awayClub = clubs.getClub(selectedMatchup.away);
    const clubMatch = homeClub && awayClub && homeClub.id !== awayClub.id
      ? { blueClubId: homeClub.id, redClubId: awayClub.id }
      : {};
    const room = await onlineClient.createRoom({ name: `${profileStore.profile.identity.displayName} · Match`, durationMinutes: 4, ...clubMatch });
    const id = room.id;
    const field = document.getElementById('online-room-id'); if (field) field.value = id;
    if (status) status.textContent = `Salon créé : ${id}. Connexion en cours…`;
    await joinOnlineRoom(id);
  } catch (error) { if (status) status.textContent = `Création impossible : ${String(error.message || error).slice(0, 80)}`; }
}

async function startAutomaticFriendlyMatch() {
  const availableClubs = clubs.listClubs();
  const preferredClubId = career.clubId && !career.getContractStatus()?.expired ? career.clubId : null;
  selectedMatchup = selectAutomaticFriendlyMatchup(availableClubs, preferredClubId);
  pendingOnlineMatch = null;
  await startMatch(null);
}

async function joinOnlineRoom(roomId) {
  if (OFFLINE_ONLY) return;
  const status = document.getElementById('online-status');
  const id = String(roomId).trim().toLowerCase();
  if (!/^[a-f0-9]{12}$/.test(id)) { if (status) status.textContent = 'Code invalide : 12 caractères hexadécimaux attendus.'; return; }
  if (status) status.textContent = 'Connexion au salon…';
  try {
    const displayName = String(document.getElementById('online-name')?.value || profileStore.profile.identity.displayName).slice(0, 20);
    const joinResult = await onlineClient.joinRoom(id, { displayName, role: profileStore.profile.identity.role });
    pendingOnlineMatch = { client: onlineClient, joinResult };
    if (status) status.textContent = `Connecté · équipe ${joinResult.team === 'blue' ? 'bleue' : 'rouge'} · lancement du match…`;
    await startMatch(pendingOnlineMatch);
  } catch (error) { if (status) status.textContent = `Impossible de rejoindre : ${String(error.message || error).slice(0, 80)}`; }
}

function showMainMenu() {
  if (game) { game.dispose(); game = null; }
  if (pendingOnlineMatch) { onlineClient.leave().catch(() => {}); pendingOnlineMatch = null; }
  pendingCompetitionFixture = null;
  if (container) container.innerHTML = '';
  shell.classList.add('hidden');
  menu.classList.remove('hidden');
  renderPage('home');
  const earnedCoins = pendingRewardCoinFlight;
  pendingRewardCoinFlight = 0;
  if (earnedCoins > 0) window.setTimeout(() => animateRewardCoinsToCounter(earnedCoins), 160);
}

async function startMatch(online = null) {
  if (OFFLINE_ONLY) online = null;
  menu.classList.add('hidden');
  shell.classList.remove('hidden');
  try {
    if (!container) throw new Error('Conteneur de jeu introuvable.');
    const probe = document.createElement('canvas');
    const gl2 = probe.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    if (!gl2) throw new Error('WebGL 2 est indisponible. Essaie un navigateur récent et active l’accélération matérielle.');
    gl2.getExtension('WEBGL_lose_context')?.loseContext();
    const { Game } = await import('./game.js');
    const onlineTeams = online?.joinResult?.state?.teams || null;
    const activeCareerClub = career.clubId && !career.getContractStatus()?.expired ? clubs.getClub(career.clubId) : null;
    const homeClub = onlineTeams?.blue?.id ? clubs.getClub(onlineTeams.blue.id) : (activeCareerClub || clubs.getClub(selectedMatchup.home));
    const careerClubEntry = homeClub?.roster?.find(player => player.id === 'career-player') || null;
    const awayClub = onlineTeams?.red?.id ? clubs.getClub(onlineTeams.red.id) : clubs.getClub(selectedMatchup.away);
    const loadActiveClubSponsor = async (clubId) => {
      // Local matches must not wait on optional sponsor API requests.
      if (OFFLINE_ONLY || !online || !clubId) return null;
      try {
        const data = await onlineClient.request(`/api/clubs/${encodeURIComponent(clubId)}/partners`);
        const sponsor = (Array.isArray(data?.sponsors) ? data.sponsors : [])
          .filter(item => item?.status === 'active' && typeof item.name === 'string' && item.name.trim())
          .sort((left, right) => String(left.id).localeCompare(String(right.id)))[0];
        return sponsor ? { id: String(sponsor.id), name: sponsor.name.trim().slice(0, 48), industry: String(sponsor.industry || 'general').slice(0, 24) } : null;
      } catch (_) {
        // Un club sans contrat actif ou un serveur indisponible conserve son maillot nu de marque.
        return null;
      }
    };
    const [homeSponsor, awaySponsor] = await Promise.all([
      loadActiveClubSponsor(homeClub?.id),
      loadActiveClubSponsor(awayClub?.id)
    ]);
    const kitPalette = (club, sponsor) => club?.colors?.length >= 3
      ? { primary: club.colors[0], secondary: club.colors[1], accent: club.colors[2], ...(sponsor ? { sponsor } : {}) }
      : (sponsor ? { sponsor } : null);
    game = new Game(container, {
      careerPlayerId: 'career-player',
      playerRole: profileStore.profile.identity.role,
      playerName: profileStore.profile.identity.displayName,
      playerNumber: careerClubEntry?.number ?? profileStore.profile.identity.number,
      playerAppearance: profileStore.profile.appearance,
      playerAttributes: profileStore.profile.progression.attributes,
      onlineClient: online?.client || null,
      onlineJoinResult: online?.joinResult || null,
      extraTimeEnabled: Boolean(pendingCompetitionFixture?.type === 'coc' && getOfflineCocSeason().fixtures.find(item => item.id === pendingCompetitionFixture.id)?.stage === 'knockout'),
      preferredFoot: profileStore.profile.identity.preferredFoot,
      homeRoster: homeClub?.roster,
      awayRoster: awayClub?.roster,
      homeKitColors: kitPalette(homeClub, homeSponsor),
      awayKitColors: kitPalette(awayClub, awaySponsor),
      cameraMode: preferences.cameraMode,
      cameraZoom: preferences.cameraZoom,
      onCameraMode: (mode) => { preferences.cameraMode = mode; try { localStorage.setItem('fpro-menu-preferences', JSON.stringify(preferences)); } catch (_) {} },
      onCameraZoom: (zoom) => { preferences.cameraZoom = zoom; try { localStorage.setItem('fpro-menu-preferences', JSON.stringify(preferences)); } catch (_) {} },
      onExitMatch: showMainMenu,
      onMatchEnd: (result) => {
        // Online result authority is paused; all match outcomes are processed locally.
        const outcome = !result.winner ? 'draw' : result.winner === 'blue' ? 'win' : 'loss';
        const cleanSheet = outcome === 'win' && (result.winner === 'blue' ? result.redScore === 0 : result.blueScore === 0);
        const matchId = result.matchId || game.match.matchId;
        const reward = career.recordMatch({ matchId, result: outcome, goals: result.playerStats?.goals, assists: result.playerStats?.assists, cleanSheet });
        reward.matchId = matchId;
        profileStore.grantMatchRewards(reward);
              showMatchRewardCelebration(reward);
        seasonStats.recordMatch({ matchId, result: outcome, stats: { ...result.playerStats, cleanSheet }, minutesPlayedMs: result.playerStats?.minutesPlayedMs, role: profileStore.profile.identity.role });
        if (pendingCompetitionFixture) {
          if (pendingCompetitionFixture.type === 'coc') {
            const coc = getOfflineCocSeason();
            const fixture = coc.fixtures.find(item => item.id === pendingCompetitionFixture.id && item.status === 'scheduled');
            if (fixture) {
              const homeGoals = pendingCompetitionFixture.userWasHome ? result.blueScore : result.redScore;
              const awayGoals = pendingCompetitionFixture.userWasHome ? result.redScore : result.blueScore;
              const playerClubId = career.clubId;
              const opponentId = fixture.homeClubId === playerClubId ? fixture.awayClubId : fixture.homeClubId;
              const winnerClubId = result.winner === 'blue' ? playerClubId : result.winner === 'red' ? opponentId : null;
              const penalties = result.penalties
                ? (pendingCompetitionFixture.userWasHome
                  ? { home: result.penalties.blue, away: result.penalties.red }
                  : { home: result.penalties.red, away: result.penalties.blue })
                : null;
              const recorded = recordOfflineCocMatchResult(coc, fixture.id, Number(homeGoals) || 0, Number(awayGoals) || 0, winnerClubId, penalties);
              if (recorded.ok) {
                progressOfflineCocSeason();
                saveOfflineCocSeason();
              } else console.warn('[Football RP Offline] Résultat COC non enregistré :', recorded.reason);
            }
          } else {
            const fixture = clubs.fixtures.find(item => item.id === pendingCompetitionFixture.id);
            if (fixture) {
              const attendance = clubs.resolveAttendance(fixture.id, 5, 5);
              if (attendance.ok) {
                const homeGoals = pendingCompetitionFixture.userWasHome ? result.blueScore : result.redScore;
                const awayGoals = pendingCompetitionFixture.userWasHome ? result.redScore : result.blueScore;
                const recorded = clubs.recordResult(fixture.id, Number(homeGoals) || 0, Number(awayGoals) || 0);
                if (!recorded.ok) console.warn('[Football RP Offline] Résultat de championnat non enregistré :', recorded.reason);
              }
            }
          }
          pendingCompetitionFixture = null;
        }
        // Keep solo/offline match evidence on-device for a later authenticated review.
        // It remains unverified and must never be treated as an official online result.
        if (localPlayerIdentity?.id && matchId) {
          try {
            // The outbox deduplicates independently of career-stat processing.
            // This also repairs a missing queue entry if a previous enqueue failed.
            offlineMatchOutbox.enqueue({
              playerId: localPlayerIdentity.id,
              accountId: localPlayerIdentity.accountId || null,
              match: {
                matchId, result: outcome, finalizedAt: Date.now(),
                teamName: clubs.getClub(career.clubId)?.name || '',
                opponent: selectedMatchup?.away || selectedMatchup?.home || '',
                role: profileStore.profile.identity.role,
                minutesPlayedMs: result.playerStats?.minutesPlayedMs,
                rating: result.playerStats?.rating,
                cleanSheet,
                stats: result.playerStats || {}
              }
            });
            // If the account is already linked and the network is available,
            // submit the evidence now; otherwise online/visibility events retry it later.
            void syncPendingOfflineMatchEvidence();
          } catch (error) {
            // Preserve the completed local match even if browser storage is full
            // or unavailable; expose the queue failure for diagnostics.
            console.warn('[Football RP Online] Résultat hors ligne non mis en file :', error);
          }
        }
      }
    });
    document.getElementById('blue-name').textContent = homeClub?.name || 'ÉQUIPE DOMICILE';
    document.getElementById('red-name').textContent = awayClub?.name || 'ÉQUIPE EXTÉRIEURE';
    const blueCrest = document.querySelector('#board .team.blue .crest');
    const redCrest = document.querySelector('#board .team.red .crest');
    if (blueCrest && homeClub) blueCrest.outerHTML = renderClubCrest({ id: homeClub.id, name: homeClub.name, size: 27, compact: true, colors: homeClub.colors });
    if (redCrest && awayClub) redCrest.outerHTML = renderClubCrest({ id: awayClub.id, name: awayClub.name, size: 27, compact: true, colors: awayClub.colors });
    const qualityControl = document.getElementById('quality');
    if (qualityControl) qualityControl.value = preferences.quality;
    
    game.sceneMgr.setQuality(preferences.quality);
    game.start();
  } catch (error) {
    if (online) onlineClient.leave().catch(() => {});
    console.error('[Football RP Online] Échec du démarrage :', error);
    shell.classList.add('hidden'); menu.classList.remove('hidden');
    const content = document.getElementById('menu-content');
    content.innerHTML = `<div class="error-card"><b>Impossible de lancer le match</b><p>${escapeHTML(error?.message || 'Erreur inconnue')}</p><button class="secondary-cta" data-page="home">RETOUR</button></div>`;
  }
}

async function submitAccountTraining(action, attribute) {
  const status = document.getElementById('account-status');
  if (OFFLINE_ONLY) {
    const result = action === 'account-train' ? profileStore.train(attribute, 1) : profileStore.practice(attribute, 1);
    if (status) status.textContent = result.ok ? 'Progression enregistrée localement.' : 'Séance impossible : ressources insuffisantes ou attribut au maximum.';
    if (activeMenuPage === 'player') renderPage('player');
    return;
  }
  if (status) status.textContent = 'Entraînement envoyé au serveur…';
  try {
    const result = action === 'account-train' ? await accountClient.trainAttribute(attribute, 1) : await accountClient.practiceAttribute(attribute, 1);
    await loadAccountProgressionSummary();
    if (status) status.textContent = result.ok === false ? 'Entraînement refusé : ressources insuffisantes ou attribut au plafond.' : 'Attribut amélioré et progression enregistrée sur le serveur.';
  } catch (error) {
    if (status) status.textContent = `Entraînement impossible : ${String(error?.message || error).slice(0, 90)}`;
  }
}

async function loadAccountProgressionSummary() {
  const host = document.getElementById('account-progression-stats');
  if (!host || !accountClient.hasSession) return;
  try {
    const payload = await accountClient.getProgression();
    if (!host.isConnected) return;
    const p = payload?.progression || {};
    const attrs = p.attributes || {};
    const names = { pace:'Vitesse', shooting:'Tir', passing:'Passe', defense:'Défense', stamina:'Endurance', control:'Contrôle' };
    const attributeRows = Object.entries(names).map(([key,label]) => `<div class="list-row"><b>${label}</b><span>${Math.max(1,Math.min(99,Number(attrs[key])||1))}/99</span><span class="training-controls"><button class="small-action" data-action="account-train" data-attribute="${key}" ${Number(p.trainingPoints)<1?'disabled':''}>+1 PT</button><button class="small-action" data-action="account-practice" data-attribute="${key}" ${Number(p.coins)<80?'disabled':''}>+1 · 80 CR</button></span></div>`).join('');
    host.innerHTML = `<section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">PROGRESSION SERVEUR</span><h3>Niveau ${Math.max(1,Math.min(99,Number(p.level)||1))}</h3></div><span class="local-tag">${Math.max(0,Number(p.coins)||0)} CRÉDITS</span></div><div class="quick-grid"><div class="quick-card"><b>${Math.max(0,Number(p.experience)||0)}</b><small>EXPÉRIENCE</small></div><div class="quick-card"><b>${Math.max(0,Number(p.trainingPoints)||0)}</b><small>POINTS D'ENTRAÎNEMENT</small></div></div><h4>Attributs officiels</h4>${attributeRows}</section>`;
  } catch (error) {
    if (host.isConnected) host.innerHTML = `<p class="notice">Progression serveur indisponible : ${escapeHTML(String(error?.message || error).slice(0,80))}</p>`;
  }
}

async function loadAccountCareerSummary() {
  const host = document.getElementById('account-career-stats');
  if (!host || !accountClient.token) return;
  try {
    const payload = await accountClient.getCareer();
    if (!host.isConnected) return;
    const totals = payload?.career?.totals || {};
    const count = key => Number.isFinite(Number(totals[key])) ? Math.max(0, Math.floor(Number(totals[key]))) : 0;
    const matches = Array.isArray(payload?.career?.matches) ? payload.career.matches.slice(-5).reverse() : [];
        const resultLabel = result => result === 'win' ? 'Victoire' : result === 'draw' ? 'Nul' : result === 'loss' ? 'Défaite' : 'Match';
        const recent = matches.length ? matches.map(match => `<div class="list-row"><div><b>${escapeHTML(resultLabel(match.result))}</b><small> vs ${escapeHTML(match.opponent || 'Adversaire')}</small></div><div><b>${Number.isFinite(Number(match.rating)) ? Number(match.rating).toFixed(1) : '—'}</b><small>Note · ${Number(match.stats?.goals) || 0} but(s)</small></div></div>`).join('') : '<p class="notice">Aucun match en ligne enregistré pour le moment.</p>';
        host.innerHTML = `<div class="quick-card"><b>${count('matches')}</b><small>MATCHS EN LIGNE</small></div><div class="quick-card"><b>${count('wins')}</b><small>VICTOIRES</small></div><div class="quick-card"><b>${count('goals')}</b><small>BUTS</small></div><div class="quick-card"><b>${count('assists')}</b><small>PASSES DÉCISIVES</small></div><div class="quick-card"><b>${count('playerOfMatch')}</b><small>HOMMES DU MATCH</small></div><div class="quick-card"><b>${(Number(totals.minutesPlayedMs) / 60000 || 0).toFixed(0)}</b><small>MINUTES JOUÉES</small></div><section class="competition-panel"><div class="panel-heading"><div><span class="eyebrow">FORME RÉCENTE</span><h3>Derniers matchs</h3></div><span class="local-tag">${payload?.career?.averageRating == null ? '—' : Number(payload.career.averageRating).toFixed(1)} MOY.</span></div>${recent}</section>`;
  } catch (error) {
    if (host.isConnected) host.innerHTML = `<p class="notice">Carrière serveur indisponible : ${escapeHTML(String(error?.message || error).slice(0, 80))}</p>`;
  }
}

function hasStoredRecoveryData(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return true;
  try { return Boolean(storage.getItem(key) || storage.getItem(`${key}.backup`)); }
  catch (_) { return true; }
}

function readAccountRecoveryLocalState() {
  return {
    profile: hasStoredRecoveryData(profileStore.storage, profileStore.key),
    career: hasStoredRecoveryData(career.storage, career.storageKey),
    progression: hasStoredRecoveryData(profileStore.storage, profileStore.key),
    seasonStats: hasStoredRecoveryData(seasonStats.storage, seasonStats.key),
    archives: hasAccountRecoveryData(profileStore.storage)
  };
}

async function previewAccountRecoveryFromUi() {
  if (OFFLINE_ONLY) return;
  const status = document.getElementById('account-recovery-status');
  const button = document.querySelector('[data-action="account-recovery-preview"]');
  if (!accountClient.hasSession) {
    if (status) status.textContent = 'Connectez le compte associé à votre joueur avant toute vérification.';
    return;
  }
  if (button) button.disabled = true;
  if (status) status.textContent = 'Vérification de la sauvegarde serveur et des données locales…';
  try {
    const localState = readAccountRecoveryLocalState();
    const preview = await accountClient.previewAccountRecovery({
      outbox: profileSyncOutbox,
      localIdentity: localPlayerIdentity || null,
      localState
    });
    if (!status?.isConnected) return;
    if (!preview.ready) {
      pendingAccountRecoveryPreview = null;
      const restoreButton = document.querySelector('[data-action="account-recovery-restore"]');
      if (restoreButton) restoreButton.disabled = true;
      const reasons = {
        ACCOUNT_PLAYER_ID_MISMATCH: 'Le compte connecté ne correspond pas à l’identifiant joueur de la sauvegarde.',
        LOCAL_IDENTITY_MISSING: 'L’identité locale sécurisée n’est pas encore disponible sur cet appareil. Réessayez après la connexion au compte associé.',
        LOCAL_IDENTITY_MISMATCH: 'L’identité locale ne correspond pas à ce compte. Aucune donnée n’a été modifiée.',
        LOCAL_OUTBOX_NOT_ASSESSED: 'La file de synchronisation locale ne peut pas être vérifiée.',
        LOCAL_CHANGES_PENDING: 'Des changements locaux attendent leur synchronisation. La récupération est bloquée pour les préserver.',
        LOCAL_STATE_NOT_ASSESSED: 'L’état des données locales ne peut pas être vérifié.',
        LOCAL_DATA_PRESENT: 'Des données de carrière existent déjà sur cet appareil. Aucun remplacement automatique n’est autorisé.',
        LOCAL_OUTBOX_INVALID: 'La file de synchronisation locale est invalide.',
        SNAPSHOT_INCOMPLETE: 'La sauvegarde cloud est partielle. Les sections manquantes doivent être synchronisées avant toute récupération.'
      };
      status.textContent = reasons[preview.reason] || 'La récupération est bloquée par une vérification de sécurité.';
      return;
    }
    pendingAccountRecoveryPreview = preview;
    const restoreButton = document.querySelector('[data-action="account-recovery-restore"]');
    if (restoreButton) restoreButton.disabled = false;
    const matches = Number(preview.snapshot.career?.totals?.matches) || 0;
    const level = Number(preview.snapshot.progression?.level) || 1;
    status.textContent = 'Sauvegarde serveur vérifiée pour ' + preview.playerId + ' · Niveau ' + level + ' · ' + matches + ' match(s) en carrière. Aperçu uniquement : aucune donnée n’a été importée. Révision ' + preview.revision.slice(0, 12) + '.';
  } catch (error) {
    if (status?.isConnected) status.textContent = 'Vérification impossible : ' + String(error?.message || error).slice(0, 100);
  } finally {
    if (button?.isConnected) button.disabled = !accountClient.hasSession;
  }
}

async function restoreAccountRecoveryFromUi() {
  if (OFFLINE_ONLY) return;
  const status = document.getElementById('account-recovery-status');
  const button = document.querySelector('[data-action="account-recovery-restore"]');
  const preview = pendingAccountRecoveryPreview;
  if (!preview?.ready || !accountClient.hasSession) {
    if (status) status.textContent = 'Effectuez d’abord une analyse valide de la sauvegarde.';
    return;
  }
  if (!window.confirm('Restaurer cette sauvegarde serveur sur cet appareil ? Cette opération remplacera les données locales de profil, progression, statistiques et mercato après une dernière vérification.')) return;
  if (button) button.disabled = true;
  if (status) status.textContent = 'Nouvelle vérification de sécurité avant restauration…';
  try {
    const fresh = await accountClient.getAccountSnapshot();
    if (fresh.revision !== preview.revision) throw new Error('SNAPSHOT_REVISION_CHANGED');
    if (fresh.snapshot.player?.playerId !== preview.playerId || accountClient.account?.playerId !== preview.playerId) {
      throw new Error('ACCOUNT_PLAYER_ID_MISMATCH');
    }
    accountClient.assertLocalIdentity(localPlayerIdentity);
    const outboxStatus = profileSyncOutbox.status();
    if (outboxStatus.pending !== 0) throw new Error('LOCAL_CHANGES_PENDING');
    const localState = readAccountRecoveryLocalState();
    if (Object.values(localState).some(Boolean)) throw new Error('LOCAL_DATA_PRESENT');
    const adapters = createAccountRecoveryAdapters({ profileStore, seasonStatsStore: seasonStats, careerManager: career });
    const result = await restoreAccountSnapshot({
      preview: { ...preview, snapshot: fresh.snapshot },
      currentRevision: fresh.revision,
      confirmed: true,
      adapters
    });
    if (!result.ok) throw new Error(result.reason || 'RESTORE_FAILED');
    const displayName = fresh.snapshot.profile.identity.displayName;
    let identityMetadataUpdated = true;
    try {
      if (localPlayerProfileStore && localPlayerIdentity?.displayName !== displayName) {
        localPlayerIdentity = localPlayerProfileStore.update({ displayName });
      }
    } catch (_) { identityMetadataUpdated = false; }
    try { syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile }); } catch (_) {}
    pendingAccountRecoveryPreview = null;
    renderPage('account');
    const restoredStatus = document.getElementById('account-recovery-status');
    if (restoredStatus) restoredStatus.textContent = identityMetadataUpdated
      ? 'Restauration terminée : profil, progression, statistiques de saison et carrière mercato importés. Les historiques détaillés restent conservés dans les archives locales.'
      : 'Restauration des données terminée. La mise à jour du nom dans les métadonnées locales reste à effectuer.';
  } catch (error) {
    if (status?.isConnected) {
      const messages = {
        SNAPSHOT_REVISION_CHANGED: 'La sauvegarde a changé depuis l’analyse. Relancez une vérification avant de réessayer.',
        ACCOUNT_PLAYER_ID_MISMATCH: 'Le compte ne correspond plus à cette identité joueur.',
        LOCAL_IDENTITY_MISMATCH: 'L’identité locale ne correspond pas au compte connecté.',
        LOCAL_CHANGES_PENDING: 'Des changements locaux sont en attente. Synchronisez-les avant la restauration.',
        LOCAL_DATA_PRESENT: 'Des données locales existent désormais. La restauration est bloquée pour éviter leur écrasement.'
      };
      status.textContent = messages[error.message] || 'Restauration impossible : ' + String(error?.message || error).slice(0, 100);
    }
    if (button?.isConnected) button.disabled = false;
  }
}

async function submitAccountForm(action) {
  if (OFFLINE_ONLY) return;
  const status = document.getElementById('account-status');
  const username = String(document.getElementById('account-username')?.value || '').trim().toLowerCase();
  const password = String(document.getElementById('account-password')?.value || '');
  const displayName = String(document.getElementById('account-display-name')?.value || profileStore.profile.identity.displayName).trim();
  if (status) status.textContent = 'Traitement de la demande…';
  try {
    if (action === 'login') await accountClient.login({ username, password });
    else if (action === 'register') await accountClient.register({ username, password, displayName });
    else if (action === 'refresh') await accountClient.refresh();
    else if (action === 'sync-profile') {
      await queueAndSyncCurrentProfile();
      renderPage('account');
      const refreshedStatus = document.getElementById('account-status');
      if (refreshedStatus) refreshedStatus.textContent = 'Identité et apparence enregistrées sur le compte. Progression et attributs locaux inchangés.';
      return;
    } else if (action === 'migrate-legacy') {
      const backup = createLegacyProfileBackup(profileStore.storage, profileStore.profile);
      const payload = buildLegacyProfileMigrationPayload(profileStore.profile);
      profileSyncCoordinator.enqueueProfile(payload);
      const syncResult = await profileSyncCoordinator.flush();
      renderPage('account');
      const refreshedStatus = document.getElementById('account-status');
      if (refreshedStatus) refreshedStatus.textContent = syncResult.uploaded > 0
        ? (backup.created
          ? 'Migration terminée : sauvegarde locale intégrale créée ; identité et apparence confirmées sur le compte. Progression locale préservée.'
          : 'Migration actualisée : sauvegarde locale existante conservée ; identité et apparence confirmées sur le compte. Progression locale préservée.')
        : 'Sauvegarde locale conservée ; synchronisation cloud en attente du compte correspondant.';
      return;
    } else if (action === 'restore-profile') {
      const result = await accountClient.getProfile();
      if (!result?.profile) throw new Error('NO_CLOUD_PROFILE');
      profileStore.save({ ...profileStore.profile, identity: result.profile.identity, appearance: result.profile.appearance });
      renderPage('account');
      const refreshedStatus = document.getElementById('account-status');
      if (refreshedStatus) refreshedStatus.textContent = 'Identité et apparence restaurées depuis le compte. Progression, attributs et monnaie locaux préservés.';
      return;
    }
    else if (action === 'logout') await accountClient.logout();
    if (['login', 'register', 'refresh'].includes(action)) await profileSyncCoordinator.flush();
    renderPage('account');
  } catch (error) {
    if (status) status.textContent = `Opération impossible : ${String(error?.message || error).slice(0, 100)}`;
  }
}

async function performServerMercatoAction(action, target) {
  if (OFFLINE_ONLY) return;
  const status = document.getElementById('menu-page-subtitle');
  if (status) status.textContent = 'Transmission de l’opération au serveur…';
  try {
    let result;
    const offerId = target?.closest('[data-offer]')?.dataset.offer;
    if (action === 'server-sign-contract') {
      result = await accountClient.signContract({ clubId: document.getElementById('server-contract-club')?.value, salary: Number(document.getElementById('server-contract-salary')?.value || 0), durationDays: 180 });
    } else if (action === 'server-renew-contract') {
      result = await accountClient.renewContract({ salary: Number(document.getElementById('server-renew-salary')?.value), durationDays: 180 });
    } else if (action === 'server-terminate-contract') {
      result = await accountClient.terminateContract();
    } else if (action === 'server-request-transfer') {
      result = await accountClient.requestTransferOffer({ toClubId: document.getElementById('server-transfer-club')?.value });
    } else if (action === 'server-accept-transfer') {
      result = await accountClient.acceptTransferOffer(offerId);
    } else if (action === 'server-reject-transfer') {
      result = await accountClient.rejectTransferOffer(offerId);
    } else if (action === 'server-request-loan') {
      result = await accountClient.requestLoanOffer({ toClubId: document.getElementById('server-loan-club')?.value, durationDays: Number(document.getElementById('server-loan-days')?.value || 30) });
    } else if (action === 'server-accept-loan') {
      result = await accountClient.acceptLoanOffer(offerId);
    } else if (action === 'server-reject-loan') {
      result = await accountClient.rejectLoanOffer(offerId);
    } else return;
    if (result?.ok === false) throw new Error(result.reason || 'SERVER_ACTION_REJECTED');
    const messages = {
      'server-sign-contract': 'Contrat signé et enregistré sur le serveur.',
      'server-renew-contract': 'Contrat renouvelé sur le serveur.',
      'server-terminate-contract': 'Contrat résilié sur le serveur.',
      'server-request-transfer': 'Demande envoyée : la réponse du club apparaîtra dans les offres.',
      'server-accept-transfer': 'Transfert accepté et synchronisation des effectifs lancée.',
      'server-reject-transfer': 'Offre refusée.',
      'server-request-loan': 'Demande de prêt enregistrée sur le serveur.',
      'server-accept-loan': 'Prêt accepté et synchronisation des effectifs lancée.',
      'server-reject-loan': 'Proposition de prêt refusée.'
    };
    await loadServerMercato(messages[action] || 'Opération terminée.');
    if (status) status.textContent = messages[action] || 'Opération terminée.';
  } catch (error) {
    if (status) status.textContent = 'Opération refusée : ' + String(error?.message || error).slice(0, 110);
  }
}

menu.addEventListener('click', event => {
  const rosterPill = event.target.closest('[data-roster-role]');
  if (rosterPill) {
    const select = document.getElementById('roster-role');
    if (select) {
      select.value = rosterPill.dataset.rosterRole;
      menu.querySelectorAll('[data-roster-role]').forEach(button => { const active = button === rosterPill; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return;
  }
  const trainingPill = event.target.closest('[data-training-attribute], [data-training-method], [data-training-amount]');
  if (trainingPill) {
    const kind = trainingPill.hasAttribute('data-training-attribute') ? 'attribute' : trainingPill.hasAttribute('data-training-method') ? 'method' : 'amount';
    const selector = kind === 'attribute' ? '[data-training-attribute]' : kind === 'method' ? '[data-training-method]' : '[data-training-amount]';
    const select = document.getElementById(kind === 'attribute' ? 'practice-attribute' : kind === 'method' ? 'training-method' : 'practice-amount');
    const value = kind === 'attribute' ? trainingPill.dataset.trainingAttribute : kind === 'method' ? trainingPill.dataset.trainingMethod : trainingPill.dataset.trainingAmount;
    if (select) select.value = value;
    menu.querySelectorAll(selector).forEach(button => {
      const active = button === trainingPill;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    return;
  }
  const zoomStep = event.target.closest('[data-setting-zoom-step]');
  if (zoomStep) {
    preferences.cameraZoom = Math.max(0, Math.min(100, preferences.cameraZoom + Number(zoomStep.dataset.settingZoomStep)));
    const value = document.getElementById('settings-zoom-value');
    const track = menu.querySelector('.settings-zoom-track span');
    if (value) value.textContent = preferences.cameraZoom + '%';
    if (track) track.style.width = preferences.cameraZoom + '%';
    try { localStorage.setItem('fpro-menu-preferences', JSON.stringify(preferences)); } catch (_) {}
    const feedback = document.getElementById('settings-feedback');
    if (feedback) feedback.textContent = 'Zoom mis à jour.';
    return;
  }
  const settingPill = event.target.closest('[data-setting-camera], [data-setting-quality]');
  if (settingPill) {
    const camera = settingPill.hasAttribute('data-setting-camera');
    if (camera) preferences.cameraMode = settingPill.dataset.settingCamera;
    else preferences.quality = settingPill.dataset.settingQuality;
    try { localStorage.setItem('fpro-menu-preferences', JSON.stringify(preferences)); } catch (_) {}
    menu.querySelectorAll(camera ? '[data-setting-camera]' : '[data-setting-quality]').forEach(button => {
      const active = button === settingPill;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    const feedback = document.getElementById('settings-feedback');
    if (feedback) feedback.textContent = camera ? 'Caméra mise à jour.' : 'Qualité graphique mise à jour.';
    return;
  }
  const rankingPill = event.target.closest('[data-ranking-division], [data-ranking-conference]');
  if (rankingPill) {
    const divisionSelect = document.getElementById('ranking-division');
    const conferenceSelect = document.getElementById('ranking-conference');
    if (divisionSelect && conferenceSelect) {
      if (rankingPill.hasAttribute('data-ranking-division')) divisionSelect.value = rankingPill.dataset.rankingDivision;
      else conferenceSelect.value = rankingPill.dataset.rankingConference;
      const division = divisionSelect.value;
      const conference = conferenceSelect.value;
      menu.querySelectorAll('[data-ranking-division]').forEach(button => { const active = button.dataset.rankingDivision === division; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
      menu.querySelectorAll('[data-ranking-conference]').forEach(button => { const active = button.dataset.rankingConference === conference; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
      loadServerRankings(division, conference);
    }
    return;
  }
  const clubConferencePill = event.target.closest('[data-club-conference]');
  if (clubConferencePill) {
    const filter = document.getElementById('club-conference-filter');
    if (filter) {
      filter.value = clubConferencePill.dataset.clubConference;
      menu.querySelectorAll('[data-club-conference]').forEach(button => {
        const active = button === clubConferencePill;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      });
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return;
  }
  const divisionPill = event.target.closest('[data-club-division]');
  if (divisionPill) {
    const filter = document.getElementById('club-division-filter');
    if (filter) {
      filter.value = divisionPill.dataset.clubDivision;
      menu.querySelectorAll('[data-club-division]').forEach(button => button.classList.toggle('active', button === divisionPill));
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return;
  }
  const competitionTab = event.target.closest('[data-competition-tab]');
  if (competitionTab) {
    const root = document.getElementById('menu-content');
    const selected = competitionTab.dataset.competitionTab;
    root.querySelectorAll('[data-competition-tab]').forEach(button => {
      const active = button.dataset.competitionTab === selected;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    root.querySelectorAll('[data-competition-panel]').forEach(panel => {
      panel.hidden = panel.dataset.competitionPanel !== selected;
    });
    return;
  }

  const mercatoTab = event.target.closest('[data-mercato-tab]');
  if (mercatoTab) {
    const root=document.getElementById('menu-content');
    const id=mercatoTab.dataset.mercatoTab;
    mercatoActiveTab=id;
    root.querySelectorAll('[data-mercato-tab]').forEach(button=>{const active=button.dataset.mercatoTab===id;button.classList.toggle('active',active);button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;});
    root.querySelectorAll('[data-mercato-panel]').forEach(panel=>{panel.hidden=panel.dataset.mercatoPanel!==id;});
    return;
  }
  const clubDetailTab = event.target.closest('[data-club-detail-tab]');
  if (clubDetailTab) {
    const root = document.getElementById('menu-content');
    const id = clubDetailTab.dataset.clubDetailTab;
    clubDetailActiveTab = id;
    root.querySelectorAll('[data-club-detail-tab]').forEach(button => {
      const active = button.dataset.clubDetailTab === id;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    root.querySelectorAll('[data-club-detail-panel]').forEach(panel => {
      panel.hidden = panel.dataset.clubDetailPanel !== id;
    });
    return;
  }
  const playerTab = event.target.closest('[data-player-tab]');
  if (playerTab) { selectPlayerScreenTab(document.getElementById('menu-content'), playerTab.dataset.playerTab); return; }
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) { renderPage(pageButton.dataset.page); return; }
  const playerCard = event.target.closest('[data-player-profile]');
  if (playerCard && event.target.closest('.player-card-details') && !event.target.closest('[data-action="open-player-profile"]')) return;
  if (playerCard) { const index = Number(playerCard.dataset.playerProfile); selectedPlayerProfile = Number.isInteger(index) ? playerLibraryProfiles[index] || null : null; playerProfileReturnPage = playerCard.dataset.profileOrigin || 'players'; renderPage('player-detail'); return; }
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'export-local-backup') {
    void (async () => {
      const status = document.getElementById('local-backup-status');
      try {
        const backup = await localPlayerBackup.export();
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'football-rp-p27-sauvegarde-' + new Date().toISOString().slice(0,10) + '.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        if (status) status.textContent = 'Sauvegarde locale exportée.';
      } catch (error) {
        if (status) status.textContent = 'Export impossible : ' + String(error?.message || error).slice(0,100);
      }
    })();
  } else if (action === 'import-local-backup') {
    document.getElementById('local-backup-file')?.click();
  }
  if (action === 'retry-server-mercato') { void loadServerMercato(); }
  else if (action?.startsWith('server-')) { void performServerMercatoAction(action, event.target); }
  else if (action === 'retry-server-competitions') { void loadServerCompetitionOverview(); }
  else if (action === 'retry-rankings') { loadServerRankings(document.getElementById('ranking-division')?.value || 'all', document.getElementById('ranking-conference')?.value || 'all'); }
  else if (action === 'players-load-more') { playerLibraryLimit += 24; filterPlayerLibrary(); }
  else if (action === 'open-player-profile') { const card = event.target.closest('[data-player-profile]'); const index = Number(card?.dataset.playerProfile); selectedPlayerProfile = Number.isInteger(index) ? playerLibraryProfiles[index] || null : null; if (!selectedPlayerProfile) return; playerProfileReturnPage = card.dataset.profileOrigin || activeMenuPage || 'players'; renderPage('player-detail'); }
  else if (action === 'back-player-library') { selectedPlayerProfile = null; renderPage(playerProfileReturnPage); }
  else if (action === 'view-roster') { selectedClubId = event.target.closest('[data-club]')?.dataset.club || null; clubDetailActiveTab = 'overview'; renderPage('clubs'); }
  else if (action === 'back-clubs') { selectedClubId = null; clubDetailActiveTab = 'overview'; renderPage('clubs'); }
  else if (action === 'results-page') { renderResultsPage(Number(event.target.closest('[data-offset]')?.dataset.offset || 0)); }
  else if (action === 'show-result') { const roomId = event.target.closest('[data-room]')?.dataset.room; if (roomId) renderResultDetail(roomId); }
  else if (action === 'close-result') { document.getElementById('result-detail')?.replaceChildren(); }
  else if (action === 'retry-results') { renderResultsPage(0); }
  else if (action === 'account-login') {
    submitAccountForm('login');
  } else if (action === 'account-register') {
    submitAccountForm('register');
  } else if (action === 'account-refresh') {
    submitAccountForm('refresh');
  } else if (action === 'account-sync-profile') {
    submitAccountForm('sync-profile');
  } else if (action === 'account-migrate-legacy') {
    submitAccountForm('migrate-legacy');
  } else if (action === 'account-restore-profile') {
    submitAccountForm('restore-profile');
  } else if (action === 'google-link' || action === 'google-login') {
    if (OFFLINE_ONLY) return;
    const googleStatus = document.getElementById('account-recovery-status');
    if (googleStatus) googleStatus.textContent = 'Connexion sécurisée en cours…';
    void (async () => {
      try {
        let response;
        if (action === 'google-login') response = await fetch('/api/auth/google/login/start', { method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' } });
        else {
          const identity = localPlayerProfileStore && localPlayerProfileStore.load();
          if (!identity || identity.identityStatus !== 'reserved') throw new Error('LOCAL_IDENTITY_NOT_SERVER_RESERVED');
          response = await fetch('/api/auth/google/link/start', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ localProfileKey: identity.localProfileKey, localProofSecret: identity.localProofSecret }) });
        }
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'GOOGLE_AUTH_START_FAILED');
        if (!payload.authorizationUrl || !payload.authorizationUrl.startsWith('https://accounts.google.com/')) throw new Error('INVALID_GOOGLE_AUTHORIZATION_URL');
        window.location.assign(payload.authorizationUrl);
      } catch (error) {
        if (googleStatus && googleStatus.isConnected) googleStatus.textContent = error.message === 'GOOGLE_OIDC_NOT_CONFIGURED' ? 'Google OAuth doit encore être configuré sur le serveur.' : 'Google indisponible : ' + String(error.message || error).slice(0, 90);
      }
    })();
  } else if (action === 'account-recovery-preview') {
    void previewAccountRecoveryFromUi();
  } else if (action === 'account-recovery-restore') {
    void restoreAccountRecoveryFromUi();
  } else if (action === 'account-logout') {
    submitAccountForm('logout');
  } else if (action === 'account-train' || action === 'account-practice') {
    submitAccountTraining(action, event.target.closest('[data-attribute]')?.dataset.attribute || '');
  } else if (action === 'online-menu') {
    // Offline career entry: open the player's local career/profile, never the online mercato.
    renderPage('player');
  } else if (action === 'create-online') {
    if (OFFLINE_ONLY) return;
    createOnlineRoom();
  } else if (action === 'refresh-online') {
    if (OFFLINE_ONLY) return;
    refreshOnlineRooms();
  } else if (action === 'join-online') {
    if (OFFLINE_ONLY) return;
    joinOnlineRoom(document.getElementById('online-room-id')?.value || '');
  } else if (action === 'join-listed-room') {
    if (OFFLINE_ONLY) return;
    const id = event.target.closest('[data-room]')?.dataset.room || '';
    const field = document.getElementById('online-room-id'); if (field) field.value = id;
    joinOnlineRoom(id);
  } else if (action === 'choose-match') {
    // P27 V1 is strictly local: launch immediately against system players.
    // Online matchmaking remains paused and is never probed in this build.
    void startAutomaticFriendlyMatch();
  } else if (action === 'show-lineup') {
    void startAutomaticFriendlyMatch();
  } else if (action === 'start-match') startMatch();
  else if (action === 'take-club') {
    const result=clubs.takeOver(event.target.closest('[data-club]')?.dataset.club,'local-player');
    renderPage('clubs');
    if(!result.ok) document.querySelector('.menu-main .menu-heading p').textContent='Ce club ne peut pas être repris dans cette session.';
  } else if (action === 'play-fixture') {
    const fixtureId = event.target.closest('[data-fixture]')?.dataset.fixture;
    const fixture = clubs.fixtures.find(item => item.id === fixtureId && item.status === 'scheduled');
    const playerClubId = career.clubId;
    if (!fixture || !playerClubId || !career.contract || career.contract.clubId !== playerClubId || career.getContractStatus()?.expired) return;
    const userWasHome = fixture.homeClubId === playerClubId;
    const opponentId = userWasHome ? fixture.awayClubId : fixture.homeClubId;
    selectedMatchup = { home: playerClubId, away: opponentId };
    pendingCompetitionFixture = { type:'league', id: fixture.id, userWasHome };
    void startMatch(null);
  } else if (action === 'play-coc-fixture') {
    const fixtureId = event.target.closest('[data-fixture]')?.dataset.fixture;
    const coc = getOfflineCocSeason();
    const fixture = coc.fixtures.find(item => item.id === fixtureId && item.status === 'scheduled');
    const playerClubId = career.clubId;
    if (!fixture || !playerClubId || !career.contract || career.contract.clubId !== playerClubId || career.getContractStatus()?.expired) return;
    const userWasHome = fixture.homeClubId === playerClubId;
    const opponentId = userWasHome ? fixture.awayClubId : fixture.homeClubId;
    selectedMatchup = { home: playerClubId, away: opponentId };
    pendingCompetitionFixture = { type:'coc', id: fixture.id, userWasHome };
    void startMatch(null);
  } else if (action === 'create-schedule') {
    const schedule = buildLocalLeagueSchedule(clubs.listClubs(), { startAt: Date.now() + 5 * 60 * 1000, matchIntervalHours: 4 });
    clubs.fixtures = schedule.fixtures.map(fixture => ({ ...fixture, status: 'scheduled', result: null }));
    clubs.saveSeason();
    renderPage('competitions');
  }
  else if (action === 'practice-player') {
    const amount = Number(document.getElementById('practice-amount')?.value || 1);
    const attribute = document.getElementById('practice-attribute')?.value;
    const method = document.getElementById('training-method')?.value || 'practice';
    const result = method === 'train' ? profileStore.train(attribute, amount) : profileStore.practice(attribute, amount);
    renderPage('player');
    const status = document.querySelector('.training-panel .notice');
    if (status) status.textContent = result.ok
      ? (method === 'train' ? `Entraînement encadré réussi : +${amount} point(s), ${amount} point(s) d’entraînement et ${result.spentCoins} crédits dépensés.` : `Séance individuelle réussie : +${amount} point(s), +${amount * 25} XP et ${result.spentCoins} crédits dépensés.`)
      : result.reason === 'insufficient-coins' ? 'Crédits insuffisants : une séance individuelle coûte 80 crédits par point.'
      : result.reason === 'insufficient-resources' ? 'Ressources insuffisantes : il faut 1 point d’entraînement et 40 crédits par point.'
      : result.reason === 'attribute-cap' ? 'Cette capacité a atteint son maximum de 99.'
      : 'Séance impossible.';
  } else if (action === 'sign-contract') {
    const clubId = document.getElementById('contract-club')?.value;
    const targetClub = clubs.getClub(clubId);
    const alreadyRegistered = clubs.listClubs().some(club => club.roster.some(player => player.id === 'career-player'));
    const canRegister = targetClub && (alreadyRegistered || targetClub.roster.length < targetClub.capacity);
    const result = canRegister
      ? career.signContract({ clubId, salary: Number(document.getElementById('contract-salary')?.value || 0), durationDays: 180 })
      : { ok: false, reason: targetClub ? 'roster-full' : 'invalid-club' };
    if (result.ok) syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
    renderPage('mercato');
    if (!result.ok) document.getElementById('menu-page-subtitle').textContent = result.reason === 'active-contract' ? 'Vous avez déjà un contrat actif.' : result.reason === 'roster-full' ? 'Effectif complet : ce club ne peut pas inscrire votre footballeur.' : 'Impossible de signer ce contrat.';
  } else if (action === 'renew-contract') {
    const result = career.renewContract({ salary: Number(document.getElementById('renew-contract-salary')?.value), durationDays: 180 });
    if (result.ok) syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
    renderPage('mercato');
    if (!result.ok) document.getElementById('menu-page-subtitle').textContent = result.reason === 'contract-expired' ? 'Contrat expiré : signez un nouveau contrat.' : 'Renouvellement impossible : vérifiez le salaire.';
  } else if (action === 'terminate-contract') {
    const result = career.terminateContract();
    if (result.ok) syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
    renderPage('mercato');
    if (!result.ok) document.getElementById('menu-page-subtitle').textContent = 'Aucun contrat actif à résilier.';
  } else if (action === 'generate-offers') {
    if (career.contract && !career.getContractStatus()?.expired) {
      clubs.listClubs().filter(club => club.id !== career.clubId).forEach(club => {
        const duplicate = [...career.offers.values()].some(offer => offer.fromClubId === club.id && offer.status === 'pending');
        if (!duplicate) {
          const nextWindow = career.transferWindows.find(window => window.end >= Date.now());
          career.makeOffer({ fromClubId: club.id, salary: Math.max(40, club.rating * 4), fee: club.rating * 8, expiresAt: new Date(nextWindow?.end || Date.now() + 30 * 86400000).toISOString() });
        }
      });
    }
    renderPage('mercato');
  } else if (action === 'negotiate-offer') {
    const id = event.target.closest('[data-offer]')?.dataset.offer;
    const result = career.negotiate(id, { salary: Number(document.getElementById(`salary-${id}`)?.value), fee: Number(document.getElementById(`fee-${id}`)?.value) });
    renderPage('mercato');
    if (!result.ok) document.getElementById('menu-page-subtitle').textContent = 'Cette offre ne peut plus être négociée.';
  } else if (action === 'accept-offer') {
    const id = event.target.closest('[data-offer]')?.dataset.offer;
    const offer = career.offers.get(id);
    const targetClub = clubs.getClub(offer?.fromClubId);
    const alreadyRegistered = targetClub?.roster.some(player => player.id === 'career-player');
    const canRegister = targetClub && (alreadyRegistered || targetClub.roster.length < targetClub.capacity);
    const result = canRegister
      ? career.acceptOffer(id)
      : { ok: false, reason: targetClub ? 'roster-full' : 'invalid-club' };
    if (result.ok) syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
    renderPage('mercato');
    if (!result.ok) document.getElementById('menu-page-subtitle').textContent = result.reason === 'window-closed' ? 'Transfert impossible : la fenêtre officielle est fermée.' : result.reason === 'insufficient-funds' ? 'Budget de transfert insuffisant.' : result.reason === 'roster-full' ? 'Transfert refusé : l’effectif du club cible est complet.' : 'Cette offre ne peut pas être acceptée.';
  } else if (action === 'reject-offer') {
    career.rejectOffer(event.target.closest('[data-offer]')?.dataset.offer);
    renderPage('mercato');

});

menu.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const card = event.target.closest('[data-player-profile]');
  if (!card || event.target.closest('summary,button,a,input,select,textarea')) return;
  event.preventDefault();
  const index = Number(card.dataset.playerProfile);
  selectedPlayerProfile = Number.isInteger(index) ? playerLibraryProfiles[index] || null : null;
  playerProfileReturnPage = card.dataset.profileOrigin || 'players';
  renderPage('player-detail');
});

menu.addEventListener('change', event => {
  if (event.target.id !== 'local-backup-file') return;
  const file = event.target.files?.[0];
  if (!file) return;
  void (async () => {
    const status = document.getElementById('local-backup-status');
    try {
      const backup = JSON.parse(await file.text());
      const verification = await localPlayerBackup.verify(backup);
      if (!verification.ok) throw new Error(verification.reason);
      if (!window.confirm('Remplacer les données locales actuelles par cette sauvegarde ?')) return;
      await localPlayerBackup.restore(backup);
      if (status) status.textContent = 'Sauvegarde restaurée. Redémarrage du jeu…';
      window.location.reload();
    } catch (error) {
      if (status) status.textContent = 'Import refusé : ' + String(error?.message || error).slice(0,100);
    } finally {
      event.target.value = '';
    }
  })();
});

menu.addEventListener('submit', event => {
  if (event.target.id === 'player-onboarding-form') {
    event.preventDefault();
    const data = new FormData(event.target);
    const displayName = String(data.get('displayName') || '').trim();
    try {
      profileStore.updateIdentity({ displayName });
      localPlayerIdentity = localPlayerIdentity
        ? localPlayerProfileStore?.update({ displayName }) || localPlayerIdentity
        : localPlayerProfileStore?.create({ displayName }) || null;
      if (!localPlayerIdentity) throw new Error('LOCAL_PLAYER_ID_UNAVAILABLE');
      hasSavedPlayerProfile = true;
      syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
      renderPage('home');
    } catch (error) {
      const status = event.target.querySelector('.onboarding-status');
      if (status) status.textContent = `Création impossible : ${String(error?.message || error)}`;
    }
    return;
  }
  if (event.target.id !== 'profile-editor') return;
  event.preventDefault();
  const data = new FormData(event.target);
  profileStore.updateIdentity({displayName:data.get('displayName'),number:data.get('number'),role:data.get('role'),preferredFoot:data.get('preferredFoot')});
  profileStore.updateAppearance({kit:data.get('kit'),skinTone:data.get('skinTone'),hairStyle:data.get('hairStyle'),hairColor:data.get('hairColor'),bodyBuild:data.get('bodyBuild'),faceShape:data.get('faceShape'),eyeShape:data.get('eyeShape'),beardStyle:data.get('beardStyle')});
  try { localPlayerIdentity = localPlayerProfileStore?.update({ displayName: profileStore.profile.identity.displayName }) || localPlayerIdentity; } catch (_) {}
  syncCareerPlayerRoster({ clubs, career, profile: profileStore.profile });
  renderPage('player');
  selectPlayerScreenTab(document.getElementById('menu-content'), 'appearance');
  const status=document.getElementById('profile-save-status');
  if(status) status.textContent='Personnalisation enregistrée.';
  if (status) status.textContent = 'Personnalisation enregistrée localement.';
});

try {
  renderPage(hasSavedPlayerProfile ? 'home' : 'onboarding');
  window.dispatchEvent(new Event('p27:ready'));
} catch (error) {
  console.error('[P27] Initialisation de l’accueil impossible', error);
  const host = document.getElementById('menu-content');
  const heading = document.getElementById('menu-page-title');
  const subtitle = document.getElementById('menu-page-subtitle');
  if (heading) heading.textContent = 'Accueil';
  if (subtitle) subtitle.textContent = 'Le chargement a rencontré un problème.';
  if (host && !host.querySelector('.home-hub-grid')) {
    host.innerHTML = `<section class="competition-panel boot-error-card" role="alert">
      <span class="eyebrow">PLAYER LIFE · FOOTBALL RP</span>
      <h2>Le jeu n’a pas terminé son chargement.</h2>
      <p>Vos données locales sont conservées. Relancez le jeu pour réessayer.</p>
      <button class="primary-cta" type="button" onclick="window.location.reload()">RELANCER LE JEU ↻</button>
    </section>`;
  }
}
window.addEventListener('pagehide', () => game?.dispose?.(), { once: true });

const filterPlayerLibrary = () => {
  const root=document.getElementById('player-library-grid');
  if(!root) return;
  const query=(document.getElementById('library-search')?.value||'').trim().toLocaleLowerCase('fr');
  const activeRole=document.querySelector('[data-library-role].active');
  const role=document.getElementById('library-role')?.value || activeRole?.dataset.libraryRole || 'all';
  const club=document.getElementById('library-club')?.value || 'all';
  const minimum=Math.max(1,Math.min(99,Number(document.getElementById('library-min-rating')?.value)||1));
  const sort=document.getElementById('library-sort')?.value || 'rating';
  const cards=[...root.querySelectorAll('[data-library-card]')];
  cards.sort((a,b)=>sort==='name' ? a.dataset.name.localeCompare(b.dataset.name,'fr')
    : sort==='potential' ? Number(b.dataset.potential)-Number(a.dataset.potential)
    : sort==='age' ? Number(a.dataset.age)-Number(b.dataset.age)
    : Number(b.dataset.rating)-Number(a.dataset.rating));
  let matched=0,visible=0;
  for(const card of cards){
    const match=(card.dataset.name.includes(query)||card.dataset.archetype.includes(query))
      &&(role==='all'||card.dataset.role===role)
      &&(club==='all'||card.dataset.club===club)
      &&Number(card.dataset.rating)>=minimum;
    card.classList.toggle('hidden',!match);
    if(match){matched++; if(visible<playerLibraryLimit){card.classList.remove('hidden');visible++;} else card.classList.add('hidden');}
    root.appendChild(card);
  }
  const count=document.getElementById('library-count');
  const shown=document.getElementById('library-visible-count');
  const more=document.getElementById('library-load-more');
  if(count) count.textContent=matched+' joueur'+(matched>1?'s':'')+' trouvé'+(matched>1?'s':'');
  if(shown) shown.textContent=visible+' / '+matched+' affichés';
  if(more) more.hidden=visible>=matched;
};
const onPlayerLibraryFilter = event => {
  if(['library-search','library-club','library-role','library-sort','library-min-rating'].includes(event.target.id)){
    playerLibraryLimit=24;
    const role=document.getElementById('library-role')?.value||'all';
    menu.querySelectorAll('[data-library-role]').forEach(button=>{
      const active=button.dataset.libraryRole===role;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    filterPlayerLibrary();
  }
};
menu.addEventListener('click',event=>{
  const pill=event.target.closest('[data-library-role]');
  if(!pill||!document.getElementById('player-library-grid')) return;
  menu.querySelectorAll('[data-library-role]').forEach(button=>{
    const active=button===pill;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',String(active));
  });
  const roleSelect=document.getElementById('library-role');
  if(roleSelect) roleSelect.value=pill.dataset.libraryRole||'all';
  playerLibraryLimit=24;
  filterPlayerLibrary();
});
menu.addEventListener('input',onPlayerLibraryFilter);
menu.addEventListener('change',onPlayerLibraryFilter);

menu.addEventListener('click', event => {
  const divisionPill=event.target.closest('[data-competition-division]');
  if(!divisionPill||!document.getElementById('competition-division')) return;
  const select=document.getElementById('competition-division');
  select.value=divisionPill.dataset.competitionDivision;
  select.dispatchEvent(new Event('change',{bubbles:true}));
  menu.querySelectorAll('[data-competition-division]').forEach(button=>{
    const active=button===divisionPill;
    button.classList.toggle('active',active);
    button.setAttribute('aria-pressed',String(active));
  });
});
menu.addEventListener('change', event => {
  if (event.target.id === 'competition-division') {
    const divisionId = event.target.value;
    const division = clubs.listDivisions().find(item => item.id === divisionId);
    const heading = document.getElementById('competition-division-name');
    if (heading && division) heading.textContent = division.name;
    const body = document.getElementById('competition-standings-body');
    if (body) {
      const rows = clubs.standings(divisionId);
      body.innerHTML = rows.map((club,index)=>`<tr><td>${index+1}</td><td><b>${escapeHTML(club.name)}</b></td><td>${club.played}</td><td>${club.wins}</td><td>${club.draws}</td><td>${club.losses}</td><td>${club.goalsFor}</td><td>${club.goalsAgainst}</td><td><b>${club.points}</b></td></tr>`).join('') || '<tr><td colspan="9">Aucun club enregistré.</td></tr>';
    }
  } else if (event.target.id === 'ranking-division') {
    loadServerRankings(event.target.value, document.getElementById('ranking-conference')?.value || 'all');
  } else if (event.target.id === 'ranking-conference') {
    loadServerRankings(document.getElementById('ranking-division')?.value || 'all', event.target.value);
  }
});

const filterClubDiscovery = event => {
  if (!['club-search','club-division-filter','club-conference-filter','club-country-filter','club-sort'].includes(event.target.id)) return;
  const query=(document.getElementById('club-search')?.value||'').trim().toLocaleLowerCase('fr');
  const division=document.getElementById('club-division-filter')?.value||'all';
  const conference=document.getElementById('club-conference-filter')?.value||'all';
  const country=document.getElementById('club-country-filter')?.value||'all';
  const sort=document.getElementById('club-sort')?.value||'rating';
  const groups=[...document.querySelectorAll('.club-division')];
  let visible=0;
  for(const group of groups){
    const cards=[...group.querySelectorAll('[data-club-card]')];
    cards.sort((a,b)=>{
      if(sort==='name') return a.dataset.name.localeCompare(b.dataset.name,'fr');
      const key=sort==='roster'?'roster':sort==='reputation'?'reputation':'rating';
      return Number(b.dataset[key])-Number(a.dataset[key]);
    });
    for(const card of cards){
      const match=(card.dataset.name.includes(query)||card.dataset.location.includes(query))
        && (division==='all'||card.dataset.division===division)
        && (conference==='all'||card.dataset.conference===conference)
        && (country==='all'||card.dataset.country===country);
      card.classList.toggle('hidden',!match);
      if(match) visible++;
      group.querySelector('.club-grid')?.appendChild(card);
    }
    const hasMatches=cards.some(card=>!card.classList.contains('hidden'));
    group.classList.toggle('hidden',!hasMatches);
    group.open=hasMatches && (Boolean(query) || division!=='all' || conference!=='all' || country!=='all' || group.dataset.division==='D1');
  }
  const counter=document.getElementById('club-filter-count');
  if(counter) counter.textContent=visible+' club'+(visible>1?'s':'')+' affiché'+(visible>1?'s':'');
};
menu.addEventListener('input', filterClubDiscovery);
menu.addEventListener('change', filterClubDiscovery);

const filterClubRoster = event => {
  if (event.target.id !== 'roster-search' && event.target.id !== 'roster-role') return;
  const query = (document.getElementById('roster-search')?.value || '').trim().toLocaleLowerCase('fr');
  const role = document.getElementById('roster-role')?.value || 'all';
  let visible = 0;
  document.querySelectorAll('[data-player-row]').forEach(row => {
    const match = row.dataset.name.includes(query) && (role === 'all' || row.dataset.role === role);
    row.classList.toggle('hidden', !match); if (match) visible++;
  });
  document.getElementById('roster-empty')?.classList.toggle('hidden', visible > 0);
};
menu.addEventListener('input', filterClubRoster);
menu.addEventListener('change', filterClubRoster);

/* P27 LOT 20 — installable offline shell; server/account endpoints stay network-only. */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('../service-worker.js', import.meta.url)).catch(() => {
      // Offline play remains available in the current tab if service-worker installation is unavailable.
    });
  }, { once: true });
}

/* P27 offline-only phase: network state never changes game behavior or UI. */
const networkStatusNotice = document.getElementById('network-status');
if (networkStatusNotice) networkStatusNotice.hidden = true;
