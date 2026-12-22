import CoreLocation
import Observation

// Envuelve CLLocationManager. Publica permiso, coordenada actual y estaciones
// cercanas (calculadas contra StationCatalog.shared). Actualizaciones livianas:
// precisión de ~100m y filtro de distancia de 50m, suficiente para ordenar estaciones.
@Observable
final class LocationManager: NSObject, CLLocationManagerDelegate {
    static let shared = LocationManager()

    private static let manualEnabledKey = "location.manual.enabled"
    private static let manualLatitudeKey = "location.manual.latitude"
    private static let manualLongitudeKey = "location.manual.longitude"
    private static let manualNameKey = "location.manual.name"

    private(set) var authorizationStatus: CLAuthorizationStatus
    private(set) var coordinate: CLLocationCoordinate2D?
    private(set) var nearest: [(Station, CLLocationDistance)] = []
    private(set) var isUpdating = false
    private(set) var lastError: String?
    private(set) var usesManualLocation = false
    private(set) var manualLocationName: String?

    private let manager: CLLocationManager
    private let catalog: StationCatalog
    private let nearbyLimit: Int

    init(catalog: StationCatalog = .shared, nearbyLimit: Int = 8) {
        self.manager = CLLocationManager()
        self.catalog = catalog
        self.nearbyLimit = nearbyLimit
        self.authorizationStatus = manager.authorizationStatus
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.distanceFilter = 50
        restoreManualLocation()
    }

    // Dispara el diálogo de permiso del sistema. Solo tiene efecto si el estado es .notDetermined.
    func requestPermission() {
        guard authorizationStatus == .notDetermined else {
            startUpdatingLocation()
            return
        }
        manager.requestWhenInUseAuthorization()
    }

    // Arranque liviano: no hace nada si todavía no hay permiso.
    func startUpdatingLocation() {
        guard !usesManualLocation else { return }
        guard authorizationStatus == .authorizedWhenInUse || authorizationStatus == .authorizedAlways else { return }
        isUpdating = true
        manager.startUpdatingLocation()
    }

    func stopUpdatingLocation() {
        isUpdating = false
        manager.stopUpdatingLocation()
    }

    func useManualLocation(_ coordinate: CLLocationCoordinate2D, name: String) {
        manager.stopUpdatingLocation()
        isUpdating = false
        usesManualLocation = true
        manualLocationName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        self.coordinate = coordinate
        lastError = nil
        recomputeNearest()

        let defaults = UserDefaults.standard
        defaults.set(true, forKey: Self.manualEnabledKey)
        defaults.set(coordinate.latitude, forKey: Self.manualLatitudeKey)
        defaults.set(coordinate.longitude, forKey: Self.manualLongitudeKey)
        defaults.set(manualLocationName, forKey: Self.manualNameKey)
    }

    func useDeviceLocation() {
        usesManualLocation = false
        manualLocationName = nil
        coordinate = nil
        recomputeNearest()

        let defaults = UserDefaults.standard
        defaults.removeObject(forKey: Self.manualEnabledKey)
        defaults.removeObject(forKey: Self.manualLatitudeKey)
        defaults.removeObject(forKey: Self.manualLongitudeKey)
        defaults.removeObject(forKey: Self.manualNameKey)

        switch authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            startUpdatingLocation()
        case .notDetermined:
            requestPermission()
        case .denied, .restricted:
            break
        @unknown default:
            break
        }
    }

    private func recomputeNearest() {
        guard let coordinate else {
            nearest = []
            return
        }
        nearest = catalog.nearest(to: coordinate, limit: nearbyLimit)
    }

    private func restoreManualLocation() {
        let defaults = UserDefaults.standard
        guard defaults.bool(forKey: Self.manualEnabledKey) else { return }

        let latitude = defaults.double(forKey: Self.manualLatitudeKey)
        let longitude = defaults.double(forKey: Self.manualLongitudeKey)
        guard (-90...90).contains(latitude), (-180...180).contains(longitude) else { return }

        coordinate = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        manualLocationName = defaults.string(forKey: Self.manualNameKey)
        usesManualLocation = true
        recomputeNearest()
    }

    // MARK: - CLLocationManagerDelegate

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        authorizationStatus = manager.authorizationStatus
        switch authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            lastError = nil
            startUpdatingLocation()
        case .denied, .restricted:
            stopUpdatingLocation()
        case .notDetermined:
            break
        @unknown default:
            break
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard !usesManualLocation else { return }
        guard let location = locations.last else { return }
        coordinate = location.coordinate
        lastError = nil
        recomputeNearest()
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // No pisar una posición ya obtenida por un error transitorio puntual.
        guard coordinate == nil else { return }
        if let clError = error as? CLError, clError.code == .denied {
            return // ya lo cubre authorizationStatus
        }
        lastError = "No pudimos obtener tu ubicación."
    }
}
