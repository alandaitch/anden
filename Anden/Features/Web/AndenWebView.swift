import SwiftUI
import UIKit
import WebKit
import MapKit
import Network

enum AndenWebPhase: Equatable {
    case loading
    case ready
    case failed
}

struct AndenWebView: UIViewRepresentable {
    @Binding var phase: AndenWebPhase
    let reloadID: UUID
    let foregroundID: UUID

    private static let defaultHomeURL = URL(string: "https://anden.app/")!

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .audio
        configuration.userContentController.add(context.coordinator, name: "andenFavorites")
        configuration.userContentController.add(context.coordinator, name: "andenReady")
        configuration.userContentController.add(context.coordinator, name: "andenLocation")
        configuration.userContentController.addUserScript(WKUserScript(
            source: NativeGeolocationBridge.script,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        configuration.userContentController.addUserScript(WKUserScript(
            source: Self.nativeBridgeScript(),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
        webView.accessibilityIdentifier = "anden-webview"

        context.coordinator.webView = webView
        context.coordinator.locationBridge.webView = webView
        context.coordinator.lastReloadID = reloadID
        context.coordinator.lastForegroundID = foregroundID
        context.coordinator.startNetworkRecovery()
        context.coordinator.load(Self.homeURL(), in: webView)
        return webView
    }

    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        coordinator.stop()
        webView.stopLoading()
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "andenFavorites")
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "andenReady")
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "andenLocation")
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.parent = self
        if context.coordinator.lastForegroundID != foregroundID {
            context.coordinator.lastForegroundID = foregroundID
            webView.evaluateJavaScript("window.dispatchEvent(new Event('anden:foreground'));")
        }
        guard context.coordinator.lastReloadID != reloadID else { return }
        context.coordinator.lastReloadID = reloadID
        phase = .loading
        let destination = webView.url.flatMap { context.coordinator.isAndenURL($0) ? $0 : nil }
            ?? Self.homeURL()
        context.coordinator.load(destination, in: webView)
    }

    private static func freshRequest(for url: URL) -> URLRequest {
        var request = URLRequest(url: url, cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 20)
        request.allowsCellularAccess = true
        request.allowsExpensiveNetworkAccess = true
        request.allowsConstrainedNetworkAccess = true
        return request
    }

    private static func homeURL(
        defaults: UserDefaults = .standard,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> URL {
        // Xcode trata valores negativos como nuevas opciones. El entorno conserva ambas coordenadas.
        let previewParts = environment["ANDEN_UI_TEST_LOCATION"]?.split(
            separator: "|",
            maxSplits: 2,
            omittingEmptySubsequences: false
        )
        let hasPreviewLocation = previewParts?.count == 3
        guard hasPreviewLocation || defaults.bool(forKey: "location.manual.enabled") else {
            return defaultHomeURL
        }

        let latitude = hasPreviewLocation
            ? Double(previewParts?[0] ?? "") ?? .nan
            : defaults.double(forKey: "location.manual.latitude")
        let longitude = hasPreviewLocation
            ? Double(previewParts?[1] ?? "") ?? .nan
            : defaults.double(forKey: "location.manual.longitude")
        let place = hasPreviewLocation
            ? String(previewParts?[2] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            : defaults.string(forKey: "location.manual.name")?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard (-90...90).contains(latitude),
              (-180...180).contains(longitude),
              !place.isEmpty
        else { return defaultHomeURL }

        var fragment = URLComponents()
        fragment.queryItems = [
            URLQueryItem(name: "v", value: "cerca"),
            URLQueryItem(name: "lat", value: String(latitude)),
            URLQueryItem(name: "lng", value: String(longitude)),
            URLQueryItem(name: "place", value: place)
        ]

        var destination = URLComponents(url: defaultHomeURL, resolvingAgainstBaseURL: false)
        destination?.percentEncodedFragment = fragment.percentEncodedQuery
        return destination?.url ?? defaultHomeURL
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var parent: AndenWebView
        weak var webView: WKWebView?
        var lastReloadID: UUID?
        var lastForegroundID: UUID?
        let locationBridge = NativeGeolocationBridge()
        private let networkMonitor = NWPathMonitor()
        private var lastNetworkSignature: String?
        private var loadDeadline: DispatchWorkItem?
        private var activeNavigation: WKNavigation?

        func load(_ url: URL, in webView: WKWebView) {
            loadDeadline?.cancel()
            webView.stopLoading()
            parent.phase = .loading
            activeNavigation = webView.load(AndenWebView.freshRequest(for: url))
            // URLRequest's timeout does not bound a stalled subresource. Bound the
            // entire startup independently of WebKit's didFinish callback.
            let deadline = DispatchWorkItem { [weak self] in
                guard let self, self.parent.phase == .loading else { return }
                self.parent.phase = .failed
            }
            loadDeadline = deadline
            DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: deadline)
        }

        func startNetworkRecovery() {
            networkMonitor.pathUpdateHandler = { [weak self] path in
                let signature = "\(path.status)-\(path.usesInterfaceType(.cellular))-\(path.usesInterfaceType(.wifi))-\(path.isExpensive)-\(path.isConstrained)"
                DispatchQueue.main.async {
                    guard let self else { return }
                    let previous = self.lastNetworkSignature
                    self.lastNetworkSignature = signature
                    guard let previous, previous != signature,
                          path.status == .satisfied, self.parent.phase != .ready,
                          let webView = self.webView else { return }
                    let destination = webView.url.flatMap { self.isAndenURL($0) ? $0 : nil }
                        ?? AndenWebView.homeURL()
                    self.load(destination, in: webView)
                }
            }
            networkMonitor.start(queue: DispatchQueue(label: "app.anden.network-recovery"))
        }

        func stop() {
            loadDeadline?.cancel()
            networkMonitor.cancel()
            networkMonitor.pathUpdateHandler = nil
            locationBridge.stop()
        }

        private func markReady() {
            loadDeadline?.cancel()
            parent.phase = .ready
        }

        init(_ parent: AndenWebView) {
            self.parent = parent
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            activeNavigation = navigation
            locationBridge.stop()
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            guard navigation === activeNavigation else { return }
            markReady()
        }

        func webView(
            _ webView: WKWebView,
            didFailProvisionalNavigation navigation: WKNavigation!,
            withError error: Error
        ) {
            guard navigation === activeNavigation else { return }
            finishWithError(error, in: webView)
        }

        func webView(
            _ webView: WKWebView,
            didFail navigation: WKNavigation!,
            withError error: Error
        ) {
            guard navigation === activeNavigation else { return }
            finishWithError(error, in: webView)
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.cancel)
                return
            }

            if isAndenURL(url) || url.scheme == "about" {
                decisionHandler(.allow)
                return
            }

            if navigationAction.targetFrame?.isMainFrame != false {
                openExternally(url)
            }
            decisionHandler(.cancel)
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            guard let url = navigationAction.request.url else { return nil }
            if isAndenURL(url) {
                load(url, in: webView)
            } else {
                openExternally(url)
            }
            return nil
        }

        func webView(
            _ webView: WKWebView,
            requestMediaCapturePermissionFor origin: WKSecurityOrigin,
            initiatedByFrame frame: WKFrameInfo,
            type: WKMediaCaptureType,
            decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void
        ) {
            guard type == .camera,
                  frame.isMainFrame,
                  let url = frame.request.url, isAndenURL(url),
                  let host = url.host?.lowercased(),
                  origin.protocol == "https",
                  origin.host.lowercased() == host,
                  origin.port == 0 || origin.port == 443
            else {
                decisionHandler(.deny)
                return
            }
            decisionHandler(.prompt)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            locationBridge.stop()
            loadDeadline?.cancel()
            parent.phase = .failed
        }

        func userContentController(
            _ userContentController: WKUserContentController,
            didReceive message: WKScriptMessage
        ) {
            if message.name == "andenReady" {
                guard message.frameInfo.isMainFrame,
                      let url = message.frameInfo.request.url, isAndenURL(url),
                      (message.body as? String) == "ready" else { return }
                markReady()
                return
            }
            if message.name == "andenLocation" {
                locationBridge.receive(message)
                return
            }

            guard message.name == "andenFavorites",
                  ["anden.app", "www.anden.app"].contains(
                      message.frameInfo.securityOrigin.host.lowercased()
                  ),
                  let payload = message.body as? String,
                  let data = payload.data(using: .utf8),
                  let webFavorites = try? JSONDecoder().decode([WebFavorite].self, from: data)
            else { return }

            let favorites = webFavorites.compactMap(\.nativeFavorite)
            FavoritesStore.shared.replaceFromWeb(favorites)
            Task { await WidgetSnapshot.refreshFromApp() }
        }

        private func finishWithError(_ error: Error, in webView: WKWebView) {
            let code = (error as NSError).code
            guard code != NSURLErrorCancelled else { return }
            loadDeadline?.cancel()
            parent.phase = .failed
        }

        func isAndenURL(_ url: URL) -> Bool {
            guard url.scheme == "https", let host = url.host?.lowercased() else {
                return false
            }
            return host == "anden.app" || host == "www.anden.app"
        }

        private func openExternally(_ url: URL) {
            // Los enlaces de mapas que genera la web no salen a Google Maps.
            // Se resuelven con MapKit y abren la app nativa Apple Maps.
            if openInAppleMapsIfNeeded(url) {
                return
            }

            let allowedSchemes = Set(["https", "mailto", "maps", "comgooglemaps"])
            guard let scheme = url.scheme?.lowercased(), allowedSchemes.contains(scheme) else {
                return
            }
            guard UIApplication.shared.canOpenURL(url) else { return }
            UIApplication.shared.open(url)
        }

        /// Intercepta URLs de Google Maps y los esquemas de mapas del contenido web.
        /// Las URLs propias siempre incluyen las coordenadas del destino; para enlaces
        /// externos que sólo contienen texto se usa la búsqueda nativa de MapKit.
        @discardableResult
        private func openInAppleMapsIfNeeded(_ url: URL) -> Bool {
            guard let request = nativeMapsRequest(from: url) else { return false }

            if let coordinate = request.coordinate {
                openAppleMaps(
                    at: coordinate,
                    name: request.name ?? "Destino",
                    directionsMode: request.directionsMode
                )
            } else if let query = request.query, !query.isEmpty {
                Task { @MainActor in
                    let searchRequest = MKLocalSearch.Request()
                    searchRequest.naturalLanguageQuery = query

                    guard let item = try? await MKLocalSearch(request: searchRequest).start().mapItems.first else {
                        return
                    }
                    item.openInMaps(launchOptions: launchOptions(for: request.directionsMode))
                }
            }

            return true
        }

        private func openAppleMaps(
            at coordinate: CLLocationCoordinate2D,
            name: String,
            directionsMode: String?
        ) {
            let item = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
            item.name = name
            item.openInMaps(launchOptions: launchOptions(for: directionsMode))
        }

        private func launchOptions(for directionsMode: String?) -> [String: Any] {
            guard let directionsMode else { return [:] }
            return [MKLaunchOptionsDirectionsModeKey: directionsMode]
        }

        private struct NativeMapsRequest {
            let coordinate: CLLocationCoordinate2D?
            let name: String?
            let query: String?
            let directionsMode: String?
        }

        private func nativeMapsRequest(from url: URL) -> NativeMapsRequest? {
            guard isWebMapsURL(url) else { return nil }

            let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
            let queryItems = components?.queryItems ?? []
            let destination = queryValue(
                named: ["destination", "query", "q", "daddr", "ll", "center"],
                in: queryItems
            )
            let mode = directionsMode(from: queryValue(named: ["travelmode", "dirflg"], in: queryItems))

            if let coordinate = coordinate(in: destination) ?? coordinate(in: url.absoluteString) {
                return NativeMapsRequest(
                    coordinate: coordinate,
                    name: destinationName(from: destination),
                    query: nil,
                    directionsMode: mode
                )
            }

            guard let destination, !destination.isEmpty else {
                return NativeMapsRequest(coordinate: nil, name: nil, query: nil, directionsMode: mode)
            }
            return NativeMapsRequest(
                coordinate: nil,
                name: destination,
                query: destination,
                directionsMode: mode
            )
        }

        private func isWebMapsURL(_ url: URL) -> Bool {
            let scheme = url.scheme?.lowercased()
            if scheme == "maps" || scheme == "comgooglemaps" {
                return true
            }

            guard (scheme == "https" || scheme == "http"), let host = url.host?.lowercased() else {
                return false
            }

            if host == "maps.google.com" || host == "maps.apple.com" {
                return true
            }

            return (host == "google.com" || host.hasSuffix(".google.com"))
                && url.path.hasPrefix("/maps")
        }

        private func queryValue(named names: [String], in items: [URLQueryItem]) -> String? {
            items.first { item in names.contains(item.name.lowercased()) }?.value
        }

        private func directionsMode(from value: String?) -> String? {
            switch value?.lowercased() {
            case "walking", "w":
                return MKLaunchOptionsDirectionsModeWalking
            case "transit", "r":
                return MKLaunchOptionsDirectionsModeTransit
            case "driving", "d":
                return MKLaunchOptionsDirectionsModeDriving
            default:
                return nil
            }
        }

        private func destinationName(from value: String?) -> String? {
            guard let value else { return nil }
            let withoutCoordinate = value.replacingOccurrences(
                of: #"-?\d{1,2}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?"#,
                with: "",
                options: .regularExpression
            ).trimmingCharacters(in: .whitespacesAndNewlines)
            return withoutCoordinate.isEmpty ? nil : withoutCoordinate
        }

        private func coordinate(in value: String?) -> CLLocationCoordinate2D? {
            guard let value else { return nil }
            let pattern = #"(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)"#
            guard let expression = try? NSRegularExpression(pattern: pattern),
                  let match = expression.firstMatch(
                    in: value,
                    range: NSRange(value.startIndex..., in: value)
                  ),
                  let latitudeRange = Range(match.range(at: 1), in: value),
                  let longitudeRange = Range(match.range(at: 2), in: value),
                  let latitude = Double(value[latitudeRange]),
                  let longitude = Double(value[longitudeRange]),
                  (-90...90).contains(latitude),
                  (-180...180).contains(longitude)
            else {
                return nil
            }
            return CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        }
    }

    private struct WebFavorite: Codable {
        let mode: FavoriteMode
        let id: String
        let name: String
        let lat: Double
        let lng: Double
        let line: String?
        let targetId: String?

        var nativeFavorite: FavoriteItem? {
            let refId = targetId ?? id
            switch mode {
            case .tren:
                if let stationId = Int(refId), let station = StationCatalog.shared.station(id: stationId) {
                    return .train(station)
                }
            case .subte:
                let subteLine = line.map { SubteLine.line(routeId: $0) }
                if let station = SubteCatalog.shared.station(name: name, line: subteLine) {
                    return .subte(station)
                }
            case .bondi, .bici:
                break
            }

            return FavoriteItem(
                mode: mode,
                refId: refId,
                name: name,
                lat: lat,
                lng: lng,
                lineLabel: line,
                lineColorHex: nil,
                routeId: mode == .subte ? line : nil,
                role: .none,
                addedAt: Date()
            )
        }
    }

    private static func nativeBridgeScript() -> String {
        let seed = FavoritesStore.shared.items.map {
            WebFavorite(
                mode: $0.mode,
                id: $0.refId,
                name: $0.name,
                lat: $0.lat,
                lng: $0.lng,
                line: $0.mode == .subte ? $0.routeId : $0.lineLabel,
                targetId: nil
            )
        }
        let seedJSON = (try? JSONEncoder().encode(seed))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        let hasNativeSnapshot = FavoritesStore.shared.hasPersistedState ? "true" : "false"

        return #"""
    (() => {
      if (location.protocol === 'https:' && !location.port &&
          ['anden.app', 'www.anden.app'].includes(location.hostname)) {
        window.AndenNativeCamera = true;
      }
      const favoriteKey = 'anden.favs.v1';
      const nativeSeed = \#(seedJSON);
      const hasNativeSnapshot = \#(hasNativeSnapshot);
      const postFavorites = () => {
        try {
          window.webkit.messageHandlers.andenFavorites.postMessage(
            window.localStorage.getItem(favoriteKey) || '[]'
          );
        } catch (_) {}
      };

      const originalSetItem = Storage.prototype.setItem;
      if (hasNativeSnapshot && window.localStorage.getItem(favoriteKey) === null) {
        originalSetItem.call(window.localStorage, favoriteKey, JSON.stringify(nativeSeed));
      }
      Storage.prototype.setItem = function(key, value) {
        originalSetItem.call(this, key, value);
        if (this === window.localStorage && key === favoriteKey) postFavorites();
      };

      const style = document.createElement('style');
      style.textContent = `
        .install-guide,.brand-tag{display:none!important}
        a.btn[data-anden-apple-maps="true"]::after,
        a.overview-go[data-anden-apple-maps="true"]::after,
        a.route-stop-link[data-anden-apple-maps="true"]::after {
          content:" · Apple Maps";
          white-space:nowrap;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
      window.addEventListener('DOMContentLoaded', () => {
        const markAppleMapsLinks = (root = document) => {
          const links = root.querySelectorAll ? root.querySelectorAll('a[href]') : [];
          for (const link of links) {
            const href = link.getAttribute('href') || '';
            if (!/^https?:\/\/(?:maps\.)?(?:www\.)?google\.com\/maps\b/i.test(href) &&
                !/^https?:\/\/maps\.google\.com\b/i.test(href)) continue;
            link.dataset.andenAppleMaps = 'true';
            link.setAttribute('aria-label', 'Abrir en Apple Maps');
            link.setAttribute('title', 'Abrir en Apple Maps');
          }
        };
        markAppleMapsLinks();
        new MutationObserver((changes) => {
          for (const change of changes) {
            for (const node of change.addedNodes) markAppleMapsLinks(node);
          }
        }).observe(document.documentElement, { childList: true, subtree: true });

        const privacyCopy = {
          '/privacy.html': [
            'La app de iPhone envía la coordenada de la parada pública más cercana.',
            'La app de iPhone usa esta experiencia web y envía tu ubicación al proxy durante la consulta de colectivos.'
          ],
          '/en/privacy.html': [
            'The iPhone app sends the nearest public stop coordinates.',
            'The iPhone app uses this web experience and sends your location to the proxy during bus requests.'
          ],
          '/pt/privacy.html': [
            'O app para iPhone envia as coordenadas da parada pública mais próxima.',
            'O app para iPhone usa esta experiência web e envia sua localização ao proxy durante consultas de ônibus.'
          ]
        }[window.location.pathname];
        if (privacyCopy) {
          for (const paragraph of document.querySelectorAll('p')) {
            if (paragraph.textContent.trim() === privacyCopy[0]) paragraph.textContent = privacyCopy[1];
          }
        }
        postFavorites();
      }, { once: true });
    })();
    """#
    }
}
