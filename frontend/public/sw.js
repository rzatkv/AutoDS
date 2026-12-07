/* AutoDS service worker — modelled on LicenseManagerPro's
 * frontend/public/service-worker.js (no PWA plugin in either app).
 *
 * App-shell caching for the PWA: the precached shell makes the app load
 * offline, and navigation requests fall back to the cached index.html.
 * API calls are never cached (they must always reach the backend, and
 * in the canned-data build the data layer is local canned data, so the
 * installed app works fully offline once loaded).
 */

const CACHE_NAME = "autods-v2";
const APP_SHELL = ["./", "./index.html", "./manifest.webmanifest", "./logo.svg"];

self.addEventListener("install", (event) => {
    // Cache each shell asset on its own: the old bulk precache call
    // rejects the whole install if a single asset fails (e.g. a 404),
    // while a per-item add lets the worker install with whatever
    // succeeded.
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) =>
            Promise.all(
                APP_SHELL.map((url) => cache.add(url).catch(() => undefined))
            )
        )
    );
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys
                    .filter((key) => key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            )
        )
    );
    self.clients.claim();
});

self.addEventListener("fetch", (event) => {
    const {request} = event;
    if (request.method !== "GET") return;
    // Only handle same-origin requests; API calls and third-party
    // resources always go to the network untouched.
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.includes("/api/")) return;

    if (request.mode === "navigate") {
        // App navigation: try the network first so the shell stays fresh,
        // fall back to the cached shell when offline.
        event.respondWith(
            fetch(request)
                .then((response) => {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                    return response;
                })
                .catch(() => caches.match("./index.html"))
        );
        return;
    }

    // Static assets (JS/CSS/images): cache first, refresh in the background.
    event.respondWith(
        caches.match(request).then((cached) => {
            const network = fetch(request)
                .then((response) => {
                    if (response && response.ok) {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                    }
                    return response;
                })
                .catch(() => cached);
            return cached || network;
        })
    );
});
