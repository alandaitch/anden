import SwiftUI
import MapKit
import CoreLocation

struct ManualLocationView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var model = DestinationSearchModel()

    let onSelect: (CLLocationCoordinate2D, String) -> Void

    private var trimmedQuery: String {
        model.query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            content
                .background(Palette.background)
                .navigationTitle("Elegí tu ubicación")
                .navigationBarTitleDisplayMode(.inline)
                .searchable(
                    text: $model.query,
                    placement: .navigationBarDrawer(displayMode: .always),
                    prompt: "Dirección o lugar"
                )
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancelar") { dismiss() }
                    }
                }
        }
    }

    @ViewBuilder
    private var content: some View {
        if trimmedQuery.isEmpty {
            EmptyStateView(
                icon: "mappin.and.ellipse",
                title: "Ingresá una dirección",
                message: "Podés usar Andén sin compartir tu ubicación."
            )
        } else if let searchError = model.searchError {
            ErrorStateView(message: searchError) { model.retry() }
        } else if model.isSearching && model.suggestions.isEmpty {
            LoadingStateView(message: "Buscando dirección…")
        } else if model.suggestions.isEmpty {
            EmptyStateView(
                icon: "questionmark.circle",
                title: "Sin resultados",
                message: "Probá agregando la localidad."
            )
        } else {
            List {
                ForEach(model.suggestions, id: \.self) { completion in
                    Button {
                        select(completion)
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "mappin.and.ellipse")
                                .foregroundStyle(Palette.brand)
                                .frame(width: 24)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(completion.title)
                                    .font(.anden(15, weight: .semibold))
                                    .foregroundStyle(Palette.textPrimary)
                                    .lineLimit(1)
                                if !completion.subtitle.isEmpty {
                                    Text(completion.subtitle)
                                        .font(.anden(12, weight: .medium))
                                        .foregroundStyle(Palette.textSecondary)
                                        .lineLimit(1)
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 4)
                    }
                    .buttonStyle(.plain)
                }
                .listRowBackground(Palette.surface)
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .overlay(alignment: .top) {
                if model.isResolving {
                    ProgressView()
                        .padding(10)
                        .background(Circle().fill(Palette.elevated))
                        .padding(.top, 8)
                }
            }
        }
    }

    private func select(_ completion: MKLocalSearchCompletion) {
        Task {
            guard let item = await model.resolve(completion) else { return }
            let name = item.name ?? completion.title
            onSelect(item.placemark.coordinate, name)
            dismiss()
        }
    }
}
