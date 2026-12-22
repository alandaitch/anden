if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
}
window.webkit?.messageHandlers?.andenReady?.postMessage('ready');
