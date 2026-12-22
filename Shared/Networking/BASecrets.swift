import Foundation

// El proxy de Andén conserva las credenciales gubernamentales exclusivamente
// en Vercel. Las apps nunca leen, guardan ni envían credenciales de la Ciudad.
enum BAProxy {
    static let base = URL(string: "https://anden.app/api/ba")!
    static let isConfigured = true
}
