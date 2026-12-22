import Foundation
import CoreLocation

// Cliente de colectivos mediante el gateway público de Andén.
//
// La aplicación nunca incorpora credenciales OBA o gubernamentales.
// El gateway devuelve únicamente predicciones vivas validadas.
// Las búsquedas usan coordenadas de paradas públicas, no la ubicación personal.
actor ObaClient {
    static let shared = ObaClient()

    private let base = URL(string: "https://anden.app")!
    private let session: URLSession
    private let decoder = JSONDecoder()

    init(session: URLSession? = nil) {
        if let session {
            self.session = session
        } else {
            let configuration = URLSessionConfiguration.ephemeral
            configuration.timeoutIntervalForRequest = 12
            configuration.timeoutIntervalForResource = 15
            configuration.waitsForConnectivity = false
            configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
            self.session = URLSession(configuration: configuration)
        }
    }

    // MARK: - Líneas cercanas

    func nearbyBusLines(
        near userCoordinate: CLLocationCoordinate2D,
        radius: Int = 500,
        maxStops: Int = 10
    ) async throws -> [BusLineNearby] {
        guard let probe = publicProbe(near: userCoordinate) else { return [] }
        let response = try await nearby(probe: probe, radius: 1500)
        try requireLive(response)

        let origin = CLLocation(latitude: userCoordinate.latitude, longitude: userCoordinate.longitude)
        let maximumDistance = CLLocationDistance(max(500, radius) + 100)
        var byService: [String: BusLineNearby] = [:]

        let nearbyResults = response.results
            .filter { result in
                origin.distance(from: result.stop.location) <= maximumDistance
            }
            .sorted { lhs, rhs in
                origin.distance(from: lhs.stop.location) < origin.distance(from: rhs.stop.location)
            }
            .prefix(max(1, maxStops))

        for result in nearbyResults {
            for arrival in result.arrivals.compactMap(validArrival) {
                let line = BusLineNearby(
                    lineShort: arrival.line,
                    headsign: arrival.destination,
                    eta: arrival.eta,
                    secondsUntil: arrival.secondsUntil,
                    isLive: true,
                    stopName: result.stop.name,
                    stopId: result.stop.id,
                    stopCoordinate: result.stop.coordinate
                )
                let key = "\(line.lineShort)|\(line.headsign)"
                if let current = byService[key], current.secondsUntil <= line.secondsUntil { continue }
                byService[key] = line
            }
        }

        return byService.values.sorted { $0.secondsUntil < $1.secondsUntil }
    }

    // MARK: - Arribos de una parada

    func stopArrivals(stopId: String, near stopCoordinate: CLLocationCoordinate2D) async throws -> [BusArrivalOba] {
        let response = try await nearby(probe: stopCoordinate, radius: 500)
        try requireLive(response)

        let candidates = matchingResults(
            stopId: stopId,
            stopCoordinate: stopCoordinate,
            results: response.results
        )
        var seen = Set<String>()
        return candidates
            .flatMap(\.arrivals)
            .compactMap(validArrival)
            .sorted { $0.secondsUntil < $1.secondsUntil }
            .compactMap { item in
                let key = "\(item.line)|\(item.destination)|\(Int(item.eta.timeIntervalSince1970))"
                guard seen.insert(key).inserted else { return nil }
                return BusArrivalOba(
                    lineShort: item.line,
                    headsign: item.destination,
                    eta: item.eta,
                    secondsUntil: item.secondsUntil,
                    isLive: true,
                    vehicleCoordinate: nil,
                    tripId: item.tripId
                )
            }
    }

    // El gateway omite posiciones y shapes para minimizar datos.
    func tripShape(tripId: String) async -> [CLLocationCoordinate2D] {
        []
    }

    // MARK: - Privacidad

    private func publicProbe(near coordinate: CLLocationCoordinate2D) -> CLLocationCoordinate2D? {
        guard let stop = ColectivoCatalog.shared.nearbyStops(to: coordinate, limit: 1).first?.0 else {
            return nil
        }
        return stop.coordinate
    }

    // MARK: - Validación

    private func requireLive(_ response: NearbyResponse) throws {
        guard response.degraded != true, response.realtime?.available == true else {
            throw APIError.serviceUnavailable(
                message: "Los arribos oficiales de colectivos están temporalmente caídos."
            )
        }
    }

    private func validArrival(_ arrival: NearbyArrival) -> ValidArrival? {
        guard arrival.predicted == true,
              let epochMilliseconds = arrival.predictedArrivalTime,
              epochMilliseconds > 0,
              let tripId = arrival.tripId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !tripId.isEmpty else { return nil }

        let line = arrival.routeShortName.trimmingCharacters(in: .whitespacesAndNewlines)
        let destination = arrival.tripHeadsign.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !line.isEmpty, !destination.isEmpty else { return nil }

        let eta = Date(timeIntervalSince1970: epochMilliseconds / 1000)
        let secondsUntil = Int(eta.timeIntervalSinceNow.rounded())
        guard secondsUntil >= -45, secondsUntil <= 3 * 60 * 60 else { return nil }

        return ValidArrival(
            line: line,
            destination: destination,
            eta: eta,
            secondsUntil: max(0, secondsUntil),
            tripId: tripId
        )
    }

    private func matchingResults(
        stopId: String,
        stopCoordinate: CLLocationCoordinate2D,
        results: [NearbyResult]
    ) -> [NearbyResult] {
        let exact = results.filter { $0.stop.id == stopId || $0.stop.stopCode == stopId }
        if !exact.isEmpty { return exact }

        let origin = CLLocation(latitude: stopCoordinate.latitude, longitude: stopCoordinate.longitude)
        guard let closest = results.min(by: {
            origin.distance(from: $0.stop.location) < origin.distance(from: $1.stop.location)
        }), origin.distance(from: closest.stop.location) <= 120 else { return [] }
        return [closest]
    }

    // MARK: - Red

    private func nearby(probe: CLLocationCoordinate2D, radius: Int) async throws -> NearbyResponse {
        let url = base.appending(path: "api/nearby-bondi")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        request.httpBody = try JSONEncoder().encode(NearbyRequest(
            lat: probe.latitude,
            lon: probe.longitude,
            radius: normalizedRadius(radius),
            alternatives: 1,
            providerPolicy: "app-store-licensed-v1"
        ))

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw APIError.transport(error)
        }
        guard let http = response as? HTTPURLResponse else {
            throw APIError.transport(URLError(.badServerResponse))
        }
        guard (200..<300).contains(http.statusCode) else {
            throw APIError.http(status: http.statusCode, body: String(data: data, encoding: .utf8))
        }
        do {
            return try decoder.decode(NearbyResponse.self, from: data)
        } catch {
            throw APIError.decoding(error)
        }
    }

    private func normalizedRadius(_ radius: Int) -> Int {
        if radius <= 500 { return 500 }
        if radius <= 1000 { return 1000 }
        return 1500
    }
}

private struct NearbyRequest: Encodable {
    let lat: Double
    let lon: Double
    let radius: Int
    let alternatives: Int
    let providerPolicy: String
}

private struct NearbyResponse: Decodable {
    let degraded: Bool?
    let realtime: RealtimeStatus?
    let results: [NearbyResult]

    private enum CodingKeys: String, CodingKey {
        case degraded, realtime, results
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        degraded = try container.decodeIfPresent(Bool.self, forKey: .degraded)
        realtime = try container.decodeIfPresent(RealtimeStatus.self, forKey: .realtime)
        results = try container.decodeIfPresent([NearbyResult].self, forKey: .results) ?? []
    }
}

private struct RealtimeStatus: Decodable {
    let available: Bool
}

private struct NearbyResult: Decodable {
    let stop: NearbyStop
    let arrivals: [NearbyArrival]
}

private struct NearbyStop: Decodable {
    let id: String
    let stopCode: String?
    let name: String
    let lat: Double
    let lng: Double

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: lat, longitude: lng)
    }

    var location: CLLocation {
        CLLocation(latitude: lat, longitude: lng)
    }
}

private struct NearbyArrival: Decodable {
    let routeShortName: String
    let tripHeadsign: String
    let tripId: String?
    let predicted: Bool?
    let predictedArrivalTime: Double?
}

private struct ValidArrival {
    let line: String
    let destination: String
    let eta: Date
    let secondsUntil: Int
    let tripId: String
}
