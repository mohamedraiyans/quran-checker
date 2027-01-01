// Registers isolate-sw.js and reloads once so that it takes effect. Browsers
// without support simply carry on with one processor core.
if (!window.crossOriginIsolated && 'serviceWorker' in navigator && !sessionStorage.getItem('isolated')) {
  navigator.serviceWorker
    .register('isolate-sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      sessionStorage.setItem('isolated', '1'); // never reload twice
      location.reload();
    })
    .catch(() => {});
}
