/**
 * Rainy Service Worker â€” PWA support with offline shell caching
 */
const CACHE_NAME = 'rainy-v78';
const THEME_CACHE = 'rainy-themes-v1';
const SHELL_ASSETS = [
  '/',
  '/manifest.json',
  '/css/style.css',
  '/js/app.js',
  '/js/player.js',
  '/css/base.css',
  '/css/guard.css',
  '/css/components/buttons.css',
  '/css/components/cards.css',
  '/css/components/connect.css',
  '/css/components/context-menu.css',
  '/css/components/forms.css',
  '/css/components/friends.css',
  '/css/components/chat.css',
  '/css/components/fullscreen.css',
  '/css/components/lightshow.css',
  '/css/components/header.css',
  '/css/components/modals.css',
  '/css/components/new-features.css',
  '/css/components/player-bar.css',
  '/css/components/settings-page.css',
  '/css/components/sidebar.css',
  '/css/components/toast.css',
  '/css/components/ui-consistency.css',
  '/css/pages/artists.css',
  '/css/pages/discover.css',
  '/css/pages/library.css',
  '/css/pages/login.css',
  '/css/pages/mixes.css',
  '/css/pages/setup.css',
  '/css/variables.css',
  '/js/components/addMusicModal.js',
  '/js/components/connectModal.js',
  '/js/components/contextMenu.js',
  '/js/components/environments.js',
  '/js/components/hardwareLighting.js',
  '/js/components/packageUi.js',
  '/js/components/themes.js',
  '/js/components/icon.js',
  '/js/components/index.js',
  '/js/components/lyricsModal.js',
  '/js/components/metadataModal.js',
  '/js/components/modal.js',
  '/js/components/newPlaylistModal.js',
  '/js/components/songContextMenu.js',
  '/js/components/songSettingsModal.js',
  '/js/data/playlist-icons.js',
  '/js/helper/context.js',
  '/js/helper/icons.js',
  '/js/helper/logger.js',
  '/js/helper/request.js',
  '/js/helper/result.js',
  '/js/helper/router.js',
  '/js/i18n/index.js',
  '/js/i18n/locales/ca.js',
  '/js/i18n/locales/en.js',
  '/js/i18n/locales/es.js',
  '/js/i18n/locales/pl.js',
  '/js/audioGraph.js',
  '/js/lightshow/clock.js',
  '/js/lightshow/conductor.js',
  '/js/lightshow/coverPalette.js',
  '/js/lightshow/engine.js',
  '/js/lightshow/environments/classic/fixtures.js',
  '/js/lightshow/environments/classic/index.js',
  '/js/lightshow/environments/classic/lyrics.js',
  '/js/lightshow/environments/classic/scenes.js',
  '/js/lightshow/environments/host.js',
  '/js/lightshow/environments/index.js',
  '/js/lightshow/hardwareBridge.js',
  '/js/lightshow/lyricsTimeline.js',
  '/js/lightshow/motion.js',
  '/js/lightshow/palette.js',
  '/js/lightshow/score.js',
  '/js/lightshow/sdk.js',
  '/js/lightshow/sources.js',
  '/js/main.js',
  '/js/theme/audit.js',
  '/js/theme/color.js',
  '/js/theme/host.js',
  '/js/theme/icons.js',
  '/js/theme/index.js',
  '/js/theme/state.js',
  '/js/modules/bpmShuffle.js',
  '/js/modules/chat.js',
  '/js/modules/listen.js',
  '/js/modules/friends.js',
  '/js/modules/globalSearch.js',
  '/js/modules/keyboardShortcuts.js',
  '/js/modules/library.js',
  '/js/modules/libraryStage.js',
  '/js/modules/mediaSession.js',
  '/js/modules/mixes.js',
  '/js/modules/newViews.js',
  '/js/modules/playlists.js',
  '/js/modules/sidebarResize.js',
  '/js/modules/shortcutOverlay.js',
  '/js/modules/sleepTimer.js',
  '/js/modules/utils.js',
  '/js/services/album.js',
  '/js/services/auth.js',
  '/js/services/base.js',
  '/js/services/cast.js',
  '/js/services/connect.js',
  '/js/services/enrichment.js',
  '/js/services/environments.js',
  '/js/services/themes.js',
  '/js/services/chat.js',
  '/js/services/listen.js',
  '/js/services/friends.js',
  '/js/services/importJobs.js',
  '/js/services/index.js',
  '/js/services/lightshow.js',
  '/js/services/listenTracker.js',
  '/js/services/lyrics.js',
  '/js/services/metadata.js',
  '/js/services/music.js',
  '/js/services/offline.js',
  '/js/services/playback.js',
  '/js/services/playlist.js',
  '/js/services/rating.js',
  '/js/services/scan.js',
  '/js/services/server.js',
  '/js/services/setup.js',
  '/js/services/users.js',
  '/js/setup.js',
  '/js/view/app.js',
  '/js/view/login.js',
  '/js/view/setup.js',
];

// Install: cache the app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(SHELL_ASSETS).catch(() => {
        // Non-critical: some assets may not exist yet
        return Promise.resolve();
      });
    })
  );
  self.skipWaiting();
});

// Activate: clean old caches (keep the dedicated immutable theme cache)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((k) => k !== CACHE_NAME && k !== THEME_CACHE).map((k) => caches.delete(k))
      );
    })
  );
  self.clients.claim();
});

const DEV_THEME_RE = /^\/themes\/[^/]+\/dev-/;
const THEME_REV_RE = /^(\/themes\/[^/]+\/)([^/]+)\//;

/** Drop cached entries of earlier revisions of the same theme. */
function pruneThemeRevisions(cache, pathname) {
  const m = pathname.match(THEME_REV_RE);
  if (!m) return;
  const [, prefix, rev] = m;
  cache.keys().then((keys) => {
    for (const req of keys) {
      const p = new URL(req.url).pathname;
      if (p.startsWith(prefix) && !p.startsWith(prefix + rev + '/')) {
        cache.delete(req);
      }
    }
  }).catch(() => {});
}

// Fetch: API never cached; immutable installed theme packages are CACHE-FIRST
// in their own cache (dev-* themes bypass the SW completely); CODE assets
// (js/css) are NETWORK-FIRST; images/icons keep cache-first with network
// fallback. Non-navigation requests never fall back to index.html.
// Downloaded audio never goes through this cache: it lives in IndexedDB
// (see static/js/services/offline.js) and the player serves it as a blob URL.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Never cache API calls or streams
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // UI theme package files: dev-* always goes straight to the server; installed
  // revisions are content-addressed and immutable, so serve cache-first.
  if (url.pathname.startsWith('/themes/')) {
    if (DEV_THEME_RE.test(url.pathname)) {
      return;
    }
    event.respondWith(
      caches.open(THEME_CACHE).then((cache) =>
        cache.match(event.request).then((cached) => {
          if (cached) return cached;
          return fetch(event.request).then((response) => {
            if (response.ok) {
              cache.put(event.request, response.clone());
              pruneThemeRevisions(cache, url.pathname);
            }
            return response;
          });
        })
      )
    );
    return;
  }

  // Code assets: network-first — the server is on the user's LAN, so a
  // stale cache must never outlive a deploy. The last-good copy is kept
  // as an offline fallback.
  if (url.pathname.match(/\.(js|css)$/)) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => caches.match(event.request).then((r) => r || Response.error()))
    );
    return;
  }

  // Other static assets (images, icons, fonts, manifests): cache-first.
  if (url.pathname.match(/\.(png|jpg|svg|woff2?|json)$/)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        });
      }).catch(() => Response.error())
    );
    return;
  }

  // Network-first for HTML pages
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((r) => r || (event.request.mode === 'navigate' ? caches.match('/') : Response.error())))
  );
});
