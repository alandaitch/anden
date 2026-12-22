import Foundation
import WidgetKit
import CoreLocation

// Arribo mínimo para el widget. El bundle del widget no tiene los JSON del catálogo,
// así que todo lo que el widget necesita viaja en este snapshot por App Group.
struct MiniArrival: Codable, Identifiable, Hashable {
    let destino: String
    let eta: Date
    let delaySeconds: Int
    let statusLabel: String
    let trackName: String?   // andén (solo tren); nil en subte/colectivo

    var id: String { "\(destino)-\(Int(eta.timeIntervalSince1970))" }
}

extension MiniArrival {
    init(from a: Arrival) {
        self.init(
            destino: a.destinationName,
            eta: a.estimated ?? Date().addingTimeInterval(TimeInterval(a.secondsUntil)),
            delaySeconds: a.delay.delaySeconds ?? 0,
            statusLabel: a.delay.label,
            trackName: a.trackName
        )
    }

    init(from s: SubteArrival) {
        self.init(
            destino: s.destinationName,
            eta: s.eta,
            delaySeconds: s.delay.delaySeconds ?? 0,
            statusLabel: s.delay.label,
            trackName: nil
        )
    }

    init(from b: BusArrivalOba) {
        let dest = b.headsign.isEmpty ? "Línea \(b.lineShort)" : "\(b.lineShort) · \(b.headsign)"
        self.init(
            destino: dest,
            eta: b.eta ?? Date().addingTimeInterval(TimeInterval(b.secondsUntil)),
            delaySeconds: 0,
            statusLabel: "En vivo",
            trackName: nil
        )
    }
}

// Snapshot que la app escribe y el widget lee. Persiste en App Group.
struct WidgetSnapshot: Codable {
    let mode: FavoriteMode
    let refId: String          // id de la parada en su modo (tren: stationId como String)
    let stationId: Int         // solo tren (para refrescar desde el widget); 0 en otros modos
    let stationName: String
    let lineShortCode: String  // badge; "" en colectivo (se muestra ícono de bondi)
    let lineColorHex: String
    let generatedAt: Date
    let arrivals: [MiniArrival]
    var lat: Double? = nil
    var lng: Double? = nil

    static let key = "widget.snapshot.v2"

    private static var store: UserDefaults {
        AppGroup.defaults
    }

    // Ícono SF Symbol según el modo.
    var modeIcon: String {
        switch mode {
        case .tren, .subte: return "tram.fill"
        case .bondi: return "bus.fill"
        case .bici: return "bicycle"
        }
    }

    static func write(_ snapshot: WidgetSnapshot) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        store.set(data, forKey: key)
        writeSelected(snapshot)
    }

    static func read() -> WidgetSnapshot? {
        guard let data = store.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
    }

    // Lee nuevamente el App Group: los procesos no comparten el singleton en memoria.
    static func widgetFavorites() -> [FavoriteItem] {
        guard let data = store.data(forKey: "favorites.v2"),
              let items = try? JSONDecoder().decode([FavoriteItem].self, from: data) else { return [] }
        return items.filter { $0.mode != .bici }
    }

    private static func selectionKey(_ id: String) -> String {
        "widget.selection.v1." + id
    }

    static func writeSelected(_ snapshot: WidgetSnapshot) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        store.set(data, forKey: selectionKey("\(snapshot.mode.rawValue):\(snapshot.refId)"))
    }

    static func read(selectionID: String?) -> WidgetSnapshot? {
        // Sin configuración explícita, conservamos el comportamiento del widget existente.
        guard let selectionID else { return read() }
        guard let favorite = widgetFavorites().first(where: { $0.id == selectionID }) else { return nil }
        if let data = store.data(forKey: selectionKey(selectionID)),
           let snapshot = try? JSONDecoder().decode(WidgetSnapshot.self, from: data),
           "\(snapshot.mode.rawValue):\(snapshot.refId)" == selectionID {
            return snapshot
        }
        return placeholder(for: favorite)
    }

    func upcoming(at date: Date) -> WidgetSnapshot {
        WidgetSnapshot(
            mode: mode, refId: refId, stationId: stationId,
            stationName: stationName, lineShortCode: lineShortCode, lineColorHex: lineColorHex,
            generatedAt: generatedAt,
            arrivals: ArrivalCountdown.upcoming(arrivals, at: date, eta: { $0.eta }),
            lat: lat, lng: lng
        )
    }

    // Segundos desde que se generó.
    var age: TimeInterval { Date().timeIntervalSince(generatedAt) }

    // Snapshot de muestra para placeholders del widget.
    static let sample = WidgetSnapshot(
        mode: .tren,
        refId: "87",
        stationId: 87,
        stationName: "Retiro Mitre",
        lineShortCode: "MI",
        lineColorHex: "#1E7FD4",
        generatedAt: Date(),
        arrivals: [
            MiniArrival(destino: "Tigre", eta: Date().addingTimeInterval(180), delaySeconds: 0, statusLabel: "En horario", trackName: "2"),
            MiniArrival(destino: "Tigre", eta: Date().addingTimeInterval(720), delaySeconds: 240, statusLabel: "+4 min", trackName: "3"),
            MiniArrival(destino: "Bartolomé Mitre", eta: Date().addingTimeInterval(1140), delaySeconds: 0, statusLabel: "En horario", trackName: "1")
        ]
    )
}

extension WidgetSnapshot {
    // Corre en la app: toma el favorito contextual (de cualquier modo con arribos)
    // y persiste su snapshot. La app tiene catálogo y claves; el widget no.
    static func refreshFromApp() async {
        let favorites = widgetFavorites()
        let activeKeys = Set(favorites.map { selectionKey($0.id) })
        for key in store.dictionaryRepresentation().keys
            where key.hasPrefix("widget.selection.v1.") && !activeKeys.contains(key) {
            store.removeObject(forKey: key)
        }
        guard let fav = FavoritesStore.shared.contextualPrimary(among: [.tren, .subte, .bondi]) else {
            // Sin favorito con arribos: limpiamos para no mostrar uno viejo.
            clear()
            WidgetCenter.shared.reloadAllTimelines()
            return
        }
        if let snapshot = await buildSnapshot(for: fav) {
            write(snapshot)
        } else {
            // El fetch falló. Si el favorito CAMBIÓ, no dejamos el snapshot anterior:
            // escribimos la parada nueva sin arribos (el widget muestra "sin arribos").
            // Si es el mismo favorito, conservamos el último snapshot bueno.
            let prev = read()
            if prev?.mode != fav.mode || prev?.refId != fav.refId {
                write(placeholder(for: fav))
            }
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    // Borra el snapshot persistido (cuando no hay ningún favorito con arribos).
    static func clear() {
        store.removeObject(forKey: key)
    }

    // Snapshot de una parada sin arribos (para no mostrar el favorito anterior).
    private static func placeholder(for fav: FavoriteItem) -> WidgetSnapshot {
        WidgetSnapshot(
            mode: fav.mode,
            refId: fav.refId,
            stationId: fav.mode == .tren ? (Int(fav.refId) ?? 0) : 0,
            stationName: fav.name,
            lineShortCode: fav.mode == .bondi ? "" : (fav.lineLabel ?? ""),
            lineColorHex: fav.lineColorHex ?? "#3A4A63",
            generatedAt: Date(),
            arrivals: []
        )
    }

    // Arma el snapshot pidiendo arribos al cliente correcto según el modo.
    private static func buildSnapshot(for fav: FavoriteItem) async -> WidgetSnapshot? {
        let color = fav.lineColorHex ?? "#3A4A63"
        let code = fav.lineLabel ?? ""
        switch fav.mode {
        case .tren:
            guard let stationId = Int(fav.refId),
                  let arrivals = try? await SofseClient.shared.arrivals(stationId: stationId, limit: 4) else { return nil }
            return WidgetSnapshot(mode: .tren, refId: fav.refId, stationId: stationId,
                                  stationName: fav.name, lineShortCode: code, lineColorHex: color,
                                  generatedAt: Date(), arrivals: arrivals.prefix(4).map(MiniArrival.init(from:)))
        case .subte:
            guard let arrivals = try? await BAClient.shared.subteArrivals(stationName: fav.name) else { return nil }
            return WidgetSnapshot(mode: .subte, refId: fav.refId, stationId: 0,
                                  stationName: fav.name, lineShortCode: code, lineColorHex: color,
                                  generatedAt: Date(), arrivals: arrivals.prefix(4).map(MiniArrival.init(from:)))
        case .bondi:
            guard let arrivals = try? await ObaClient.shared.stopArrivals(
                stopId: fav.refId,
                near: fav.coordinate
            ) else { return nil }
            return WidgetSnapshot(mode: .bondi, refId: fav.refId, stationId: 0,
                                  stationName: fav.name, lineShortCode: "", lineColorHex: color,
                                  generatedAt: Date(), arrivals: arrivals.prefix(4).map(MiniArrival.init(from:)))
        case .bici:
            return nil
        }
    }

    // Resuelve coordenadas públicas desde el favorito; no duplica ubicaciones en el cache.
    // El refresh explícito nunca cambia el snapshot contextual de otras instancias.
    static func refreshInWidget(previous: WidgetSnapshot) async -> WidgetSnapshot? {
        guard let favorite = widgetFavorites().first(where: {
            $0.mode == previous.mode && $0.refId == previous.refId
        }), let snapshot = await buildSnapshot(for: favorite) else { return nil }
        writeSelected(snapshot)
        return snapshot
    }
}
