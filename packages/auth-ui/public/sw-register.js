// Service worker registration helper.
//
// Registers `/sw.js` (secure contexts + localhost), watches for updates, and
// dispatches a `sw-update-available` CustomEvent when a new worker is
// waiting. Pages may listen and offer a reload; `window.__skipWaiting()`
// activates the waiting worker immediately.
(() => {
  if (!('serviceWorker' in navigator)) return;

  const { protocol, hostname } = window.location;
  const isLocalhost = ['localhost', '127.0.0.1'].includes(hostname);
  if (protocol !== 'https:' && !isLocalhost) return;

  const register = () =>
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (
              installing.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              window.dispatchEvent(new CustomEvent('sw-update-available'));
            }
          });
        });
      })
      .catch((error) => console.warn('[sw] registration failed:', error));

  window.__skipWaiting = () =>
    navigator.serviceWorker.controller?.postMessage({ type: 'SKIP_WAITING' });

  if (document.readyState === 'complete') void register();
  else window.addEventListener('load', () => void register(), { once: true });
})();
