import AppIntents

// El identificador incluye transporte y parada; nunca coordenadas ni búsquedas.
struct WidgetStopEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Parada favorita"
    static var defaultQuery = WidgetStopQuery()

    let id: String
    let name: String
    let transport: String
    let line: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: "\(line.isEmpty ? transport : transport + " · " + line)")
    }

    init(_ favorite: FavoriteItem) {
        id = favorite.id
        name = favorite.name
        line = favorite.lineLabel ?? ""
        switch favorite.mode {
        case .tren: transport = "Tren"
        case .subte: transport = "Subte"
        case .bondi: transport = "Colectivo"
        case .bici: transport = "Bicicleta"
        }
    }
}

struct WidgetStopQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [WidgetStopEntity] {
        let favorites = WidgetSnapshot.widgetFavorites()
        return identifiers.compactMap { id in
            favorites.first { $0.id == id }.map(WidgetStopEntity.init)
        }
    }

    func suggestedEntities() async throws -> [WidgetStopEntity] {
        WidgetSnapshot.widgetFavorites().map(WidgetStopEntity.init)
    }
}

struct SelectWidgetStopIntent: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Elegir parada"
    static var description = IntentDescription(
        "Elegí un favorito para este widget. Agregá estaciones o paradas desde Andén."
    )

    @Parameter(title: "Parada y transporte")
    var stop: WidgetStopEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Mostrar \(\.$stop)")
    }
}
