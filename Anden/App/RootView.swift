import SwiftUI

struct RootView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var webPhase: AndenWebPhase = .loading
    @State private var reloadID = UUID()
    @State private var foregroundID = UUID()
    @State private var showsNativeFallback = false

    var body: some View {
        ZStack {
            AndenWebView(phase: $webPhase, reloadID: reloadID, foregroundID: foregroundID)
                .allowsHitTesting(webPhase == .ready)
                .accessibilityHidden(webPhase != .ready)

            if webPhase == .loading {
                Color.white
                    .ignoresSafeArea()
                    .overlay {
                        ProgressView("Cargando Andén…")
                            .padding(20)
                            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
                    }
            }

            if webPhase == .failed {
                Color(.systemBackground)
                    .ignoresSafeArea()
                    .overlay {
                        ContentUnavailableView {
                            Label("No pudimos cargar Andén", systemImage: "wifi.exclamationmark")
                        } description: {
                            Text("Revisá tu conexión. La versión nativa ofrece funciones limitadas como respaldo temporal.")
                        } actions: {
                            Button("Reintentar") {
                                webPhase = .loading
                                reloadID = UUID()
                            }
                            .buttonStyle(.borderedProminent)

                            Button("Usar versión nativa") {
                                showsNativeFallback = true
                            }
                            .buttonStyle(.bordered)
                        }
                        .padding()
                    }
            }
        }
        .background(Color.white)
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            foregroundID = UUID()
            if webPhase == .failed && !showsNativeFallback {
                webPhase = .loading
                reloadID = UUID()
            }
        }
        .fullScreenCover(isPresented: $showsNativeFallback) {
            ZStack(alignment: .topTrailing) {
                NativeRootView()

                Button {
                    showsNativeFallback = false
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.title2)
                        .symbolRenderingMode(.hierarchical)
                }
                .accessibilityLabel("Cerrar versión nativa")
                .padding()
            }
        }
    }
}

private struct NativeRootView: View {
    var body: some View {
        TabView {
            CercaView()
                .tabItem { Label("Cerca", systemImage: "location.fill") }

            FavoritesView()
                .tabItem { Label("Favoritos", systemImage: "star.fill") }

            NetworkMapView()
                .tabItem { Label("Mapa", systemImage: "map.fill") }

            AlertsView()
                .tabItem { Label("Alertas", systemImage: "exclamationmark.triangle.fill") }

            SettingsView()
                .tabItem { Label("Ajustes", systemImage: "gearshape.fill") }
        }
        .tint(Palette.brand)
    }
}
