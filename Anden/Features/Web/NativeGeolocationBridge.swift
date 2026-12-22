import CoreLocation
import WebKit

// La web embebida usa Core Location y evita el permiso separado de WebKit.
final class NativeGeolocationBridge: NSObject, CLLocationManagerDelegate {
    private struct Request {
        let watch: Bool
        let precise: Bool
    }

    weak var webView: WKWebView?

    private let manager = CLLocationManager()
    private var requests: [Int: Request] = [:]
    private var waitingForAuthorization = false
    private var documentID: String?

    override init() {
        super.init()
        manager.delegate = self
        updateAccuracy()
    }

    func receive(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == "https",
              ["anden.app", "www.anden.app"].contains(
                  message.frameInfo.securityOrigin.host.lowercased()
              ),
              let body = message.body as? [String: Any],
              let id = body["id"] as? Int,
              let action = body["action"] as? String,
              let document = body["document"] as? String
        else { return }

        if action == "clear" {
            guard documentID == document else { return }
            guard requests.removeValue(forKey: id) != nil else { return }
            updateAccuracy()
            if requests.isEmpty { manager.stopUpdatingLocation() }
            return
        }

        guard action == "get" || action == "watch" else { return }
        if documentID != document {
            stop()
            documentID = document
        }
        let watch = action == "watch"
        let precise = watch && (body["enableHighAccuracy"] as? Bool == true)
        requests[id] = Request(watch: watch, precise: precise)
        updateAccuracy()
        updateAuthorization()
    }

    func stop() {
        requests.removeAll()
        documentID = nil
        waitingForAuthorization = false
        manager.stopUpdatingLocation()
        updateAccuracy()
    }

    private func updateAccuracy() {
        let precise = requests.values.contains { $0.precise }
        manager.desiredAccuracy = precise ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters
        manager.distanceFilter = precise ? 5 : 50
    }

    private func updateAuthorization() {
        guard !requests.isEmpty else { return }
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            waitingForAuthorization = false
            manager.startUpdatingLocation()
        case .notDetermined:
            guard !waitingForAuthorization else { return }
            waitingForAuthorization = true
            manager.requestWhenInUseAuthorization()
        case .denied, .restricted:
            waitingForAuthorization = false
            fail(code: 1, message: "Activá la ubicación desde Ajustes de iOS.")
        @unknown default:
            fail(code: 2, message: "Ubicación no disponible.")
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        updateAuthorization()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last, location.horizontalAccuracy >= 0 else { return }
        let position: [String: Any] = [
            "coords": [
                "latitude": location.coordinate.latitude,
                "longitude": location.coordinate.longitude,
                "accuracy": location.horizontalAccuracy,
                "altitude": NSNull(),
                "altitudeAccuracy": NSNull(),
                "heading": NSNull(),
                "speed": NSNull()
            ],
            "timestamp": location.timestamp.timeIntervalSince1970 * 1000
        ]

        for (id, request) in Array(requests) {
            deliver(id: id, payload: ["position": position])
            if !request.watch { requests.removeValue(forKey: id) }
        }
        if requests.isEmpty { manager.stopUpdatingLocation() }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied {
            fail(code: 1, message: "Activá la ubicación desde Ajustes de iOS.")
        } else {
            fail(code: 2, message: "No pudimos obtener tu ubicación.")
        }
    }

    private func fail(code: Int, message: String) {
        for id in Array(requests.keys) {
            deliver(id: id, payload: ["error": ["code": code, "message": message]])
        }
        stop()
    }

    private func deliver(id: Int, payload: [String: Any]) {
        guard let documentID else { return }
        webView?.callAsyncJavaScript(
            "window.__andenLocationResult?.(id, payload, documentID)",
            arguments: ["id": id, "payload": payload, "documentID": documentID],
            in: nil,
            in: .page,
            completionHandler: nil
        )
    }

    static let script = #"""
    (() => {
      if (location.protocol !== 'https:' || !['anden.app', 'www.anden.app'].includes(location.hostname)) return;
      const documentID = crypto.randomUUID();
      const pending = new Map();
      let nextID = 0;
      const post = (action, id, precise = false) => {
        const message = { action, id, document: documentID };
        if (precise) message.enableHighAccuracy = true;
        window.webkit.messageHandlers.andenLocation.postMessage(message);
      };
      const clear = (id) => {
        const request = pending.get(id);
        if (!request) return;
        clearTimeout(request.timer);
        pending.delete(id);
        post('clear', id);
      };
      const request = (watch, success, error, options = {}) => {
        if (typeof success !== 'function') throw new TypeError('Se requiere un callback');
        const id = ++nextID;
        const entry = { success, error, watch };
        pending.set(id, entry);
        if (Number.isFinite(options.timeout)) {
          entry.timer = setTimeout(() => {
            clear(id);
            if (typeof error === 'function') error({ code: 3, message: 'Tiempo de ubicación agotado.' });
          }, Math.max(0, options.timeout));
        }
        const precise = watch && options?.andenCamera === true && options.enableHighAccuracy === true;
        post(watch ? 'watch' : 'get', id, precise);
        return id;
      };
      window.__andenLocationResult = (id, payload, document) => {
        if (document !== documentID) return;
        const entry = pending.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        if (!entry.watch || payload.error) clear(id);
        if (payload.error) {
          if (typeof entry.error === 'function') entry.error(payload.error);
        } else entry.success(payload.position);
      };
      window.AndenNativeGeolocation = Object.freeze({
        getCurrentPosition(success, error, options) { request(false, success, error, options); },
        watchPosition(success, error, options) { return request(true, success, error, options); },
        clearWatch: clear
      });
      window.addEventListener('pagehide', () => {
        for (const id of Array.from(pending.keys())) clear(id);
      });
    })();
    """#
}
