# Map dependencies served by Andén

Pinned, unmodified distribution files from Leaflet 1.9.4 (BSD-2-Clause)
and @tomickigrzegorz/leaflet-rotate 0.2.3 (MIT). Licenses are included alongside
each distribution. The existing HTML SRI digests verify the four JS/CSS files.

Sources:
- https://unpkg.com/leaflet@1.9.4/dist/
- https://unpkg.com/@tomickigrzegorz/leaflet-rotate@0.2.3/dist/

These files are served on the same origin and precached by the service worker.
Do not restore external parser-blocking URLs: cellular networks may leave those
requests pending, which blocks app.js and WKWebView's didFinish callback.

To update a dependency, use a new versioned directory, update HTML SRI hashes,
the service worker vendor list and its version salt in refresh-asset-aliases.mjs.
Run tests/cellular-startup.browser.py with the preview server.
