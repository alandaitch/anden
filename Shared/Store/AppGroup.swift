import Foundation

enum AppGroup {
    static let identifier = "group.com.alandaitch.anden.shared"

    static var defaults: UserDefaults {
        UserDefaults(suiteName: identifier) ?? .standard
    }
}
