import Foundation

actor TokenProvider {
    static let shared = TokenProvider()

    func token(force: Bool = false) async throws -> String {
        throw URLError(.userAuthenticationRequired)
    }
}
