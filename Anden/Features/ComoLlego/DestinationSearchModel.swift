import Foundation
import MapKit
import Observation

// Envuelve MKLocalSearchCompleter. Publica sugerencias de autocompletado de
// lugares mientras el usuario escribe un destino, sesgadas a la región del
// AMBA. Resuelve la sugerencia elegida a su MKMapItem (coordenada + nombre)
// para abrir Apple Maps. No depende de la API de Transporte BA: usa
// directamente el motor de búsqueda de Apple.
@Observable
final class DestinationSearchModel: NSObject, MKLocalSearchCompleterDelegate {

    private enum ResolutionError: LocalizedError {
        case timedOut

        var errorDescription: String? {
            switch self {
            case .timedOut:
                return "Demoró demasiado en responder. Revisá tu conexión y probá de nuevo."
            }
        }
    }

    private static let resolveTimeout: Duration = .seconds(12)

    // Región de sesgo: Obelisco, radio amplio para cubrir CABA + conurbano
    // (Pilar, Ezeiza, La Plata aprox).
    static let ambaRegion = MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: -34.6037, longitude: -58.3816),
        span: MKCoordinateSpan(latitudeDelta: 1.0, longitudeDelta: 1.0)
    )

    private(set) var suggestions: [MKLocalSearchCompletion] = []
    private(set) var isSearching = false
    private(set) var searchError: String?
    private(set) var isResolving = false
    private(set) var resolveError: String?
    private(set) var resolvingTitle: String?
    private var lastResolutionCompletion: MKLocalSearchCompletion?
    private var activeResolutionSearch: MKLocalSearch?

    var query: String = "" {
        didSet {
            searchError = nil
            let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                suggestions = []
                isSearching = false
                completer.queryFragment = ""
            } else {
                isSearching = true
                completer.queryFragment = query
            }
        }
    }

    private let completer: MKLocalSearchCompleter

    override init() {
        completer = MKLocalSearchCompleter()
        super.init()
        completer.resultTypes = [.address, .pointOfInterest]
        completer.region = Self.ambaRegion
        completer.delegate = self
    }

    // Reintento manual desde el estado de error: repite la búsqueda actual.
    func retry() {
        guard !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        searchError = nil
        isSearching = true
        completer.queryFragment = query
    }

    // MARK: - MKLocalSearchCompleterDelegate

    func completerDidUpdateResults(_ completer: MKLocalSearchCompleter) {
        suggestions = completer.results
        searchError = nil
        isSearching = false
    }

    func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {
        suggestions = []
        isSearching = false
        searchError = Self.message(for: error)
    }

    // MARK: - Resolución

    // Resuelve una sugerencia elegida a su lugar real (coordenada + nombre).
    @MainActor
    func resolve(_ completion: MKLocalSearchCompletion) async -> MKMapItem? {
        lastResolutionCompletion = completion
        isResolving = true
        resolveError = nil
        resolvingTitle = completion.title

        let request = MKLocalSearch.Request(completion: completion)
        request.region = Self.ambaRegion
        let search = MKLocalSearch(request: request)
        activeResolutionSearch = search
        defer {
            if activeResolutionSearch === search {
                activeResolutionSearch = nil
            }
            isResolving = false
            resolvingTitle = nil
        }

        do {
            let response = try await response(from: search)
            guard let item = response.mapItems.first else {
                resolveError = "No encontramos ese destino."
                return nil
            }
            return item
        } catch {
            guard !Task.isCancelled else { return nil }
            resolveError = Self.message(for: error)
            return nil
        }
    }

    @MainActor
    func retryResolve() async -> MKMapItem? {
        guard let completion = lastResolutionCompletion else { return nil }
        return await resolve(completion)
    }

    @MainActor
    func cancelResolution() {
        activeResolutionSearch?.cancel()
        activeResolutionSearch = nil
        isResolving = false
        resolvingTitle = nil
        resolveError = nil
    }

    func clearResolveError() {
        resolveError = nil
    }

    private func response(from search: MKLocalSearch) async throws -> MKLocalSearch.Response {
        try await withThrowingTaskGroup(of: MKLocalSearch.Response.self) { group in
            group.addTask {
                try await search.start()
            }
            group.addTask {
                try await Task.sleep(for: Self.resolveTimeout)
                try Task.checkCancellation()
                throw ResolutionError.timedOut
            }

            defer {
                group.cancelAll()
                search.cancel()
            }
            guard let result = try await group.next() else {
                throw CancellationError()
            }
            return result
        }
    }

    // MARK: - Mensajes

    // Distingue una caída del servicio de búsqueda (server-side) de un error
    // transitorio de red, con mensaje es-AR propio para cada caso.
    private static func message(for error: Error) -> String {
        if let resolutionError = error as? ResolutionError,
           let message = resolutionError.errorDescription {
            return message
        }
        if let mkError = error as? MKError {
            switch mkError.code {
            case .serverFailure, .loadingThrottled, .decodingFailed:
                return "Búsqueda de lugares no disponible en este momento."
            default:
                break
            }
        }
        return "No pudimos buscar destinos. Revisá tu conexión."
    }
}
