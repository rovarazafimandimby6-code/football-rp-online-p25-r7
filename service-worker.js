const CACHE_PREFIX = 'football-rp-p27-';
const CACHE_NAME = CACHE_PREFIX + 'offline-v5';
const APP_MODULES = [
  './src/account-recovery-adapters.js',
  './src/account-recovery-mapping.js',
  './src/account-recovery.js',
  './src/ai-substitution-manager.js',
  './src/ai.js',
  './src/animation-tuning.js',
  './src/audio-director.js',
  './src/automatic-matchmaking.js',
  './src/average-ai.js',
  './src/ball.js',
  './src/camera-presets.js',
  './src/camera.js',
  './src/career-manager.js',
  './src/career-roster-sync.js',
  './src/club-catalog-validation.js',
  './src/club-finance-identity.js',
  './src/club-identity.js',
  './src/club-manager.js',
  './src/club-profile.js',
  './src/club-roster.js',
  './src/competition-calendar-scheduler.js',
  './src/controls.js',
  './src/cup-bracket-audit.js',
  './src/cup-of-champion.js',
  './src/deterministic-rng.js',
  './src/field.js',
  './src/friendly-match-selection.js',
  './src/game.js',
  './src/gameplay-tuning.js',
  './src/goalkeeper.js',
  './src/league-schedule-audit.js',
  './src/league-structure.js',
  './src/legacy-profile-migration.js',
  './src/local-match-replay.js',
  './src/local-player-backup.js',
  './src/local-player-profile.js',
  './src/main.js',
  './src/match-connectivity.js',
  './src/match-replay-guard.js',
  './src/match-replay-snapshot.js',
  './src/match-replay.js',
  './src/match-squad.js',
  './src/match.js',
  './src/network-sync.js',
  './src/offline-match-outbox.js',
  './src/offline-coc-simulation.js',
  './src/offline-fixture-simulation.js',
  './src/offline-penalty-shootout.js',
  './src/offline-runtime.js',
  './src/local-league-schedule.js',
  './src/online-account-client.js',
  './src/online-career-sync.js',
  './src/online-client.js',
  './src/online-match-bridge.js',
  './src/p27-club-expansion.js',
  './src/p27-club-finance.js',
  './src/p27-club-lore.js',
  './src/p27-player-contracts.js',
  './src/p27-player-library.js',
  './src/p27-rankings.js',
  './src/p27-rivalries.js',
  './src/p27-server-mercato.js',
  './src/p27-supporters.js',
  './src/penalty-shootout.js',
  './src/performance-tuning.js',
  './src/persistent-json.js',
  './src/physics.js',
  './src/pitch.js',
  './src/player-appearance.js',
  './src/player-camera.js',
  './src/player-guidance.js',
  './src/player-materials.js',
  './src/player-models.js',
  './src/player-profile.js',
  './src/player-season-stats.js',
  './src/player-shadow.js',
  './src/player-specialties.js',
  './src/player-sponsor-badge.js',
  './src/player-sync-outbox.js',
  './src/player.js',
  './src/profile-sync-coordinator.js',
  './src/referee.js',
  './src/role-presentation.js',
  './src/rotation-rules.js',
  './src/scene.js',
  './src/season-archive-audit.js',
  './src/season-movement-policy.js',
  './src/season-timeline-audit.js',
  './src/skill-moves.js',
  './src/stamina.js',
  './src/substitution-manager.js',
  './src/team-voice-chat.js',
  './src/touch-gestures.js',
  './src/ui.js',
  './src/weather.js'
];
const SHELL_FILES = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './assets/p27-app-icon.svg',
  './vendor/three/build/three.module.js',
  './vendor/three/examples/jsm/loaders/GLTFLoader.js',
  './vendor/three/examples/jsm/utils/SkeletonUtils.js',
  './vendor/three/examples/jsm/utils/BufferGeometryUtils.js',
  ...APP_MODULES
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_FILES.map(path => new Request(new URL(path, self.registration.scope), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

function isDynamicEndpoint(url) {
  return /\/(?:api|auth|oauth|health|ready|metrics)(?:\/|$)/i.test(url.pathname)
    || url.pathname.includes('/.well-known/');
}

function isCacheableAsset(request, url) {
  if (request.method !== 'GET' || url.origin !== self.location.origin || isDynamicEndpoint(url)) return false;
  return ['script', 'style', 'image', 'font'].includes(request.destination)
    || /\.(?:js|mjs|css|svg|png|jpe?g|webp|woff2?|webmanifest|glb|gltf|bin|mp3|ogg|wav|ktx2|hdr)$/i.test(url.pathname);
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isDynamicEndpoint(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request) || await cache.match(new URL('./index.html', self.registration.scope));
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(new URL('./index.html', self.registration.scope), response.clone());
        return response;
      } catch (_) {
        return Response.error();
      }
    })());
    return;
  }

  if (!isCacheableAsset(request, url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
      return response;
    } catch (_) {
      return Response.error();
    }
  })());
});
