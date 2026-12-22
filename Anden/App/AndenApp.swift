import SwiftUI

@main
struct AndenApp: App {
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // BGTaskScheduler exige registro temprano, antes de terminar el launch.
        NotificationManager.shared.registerBackgroundTasks()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .onChange(of: scenePhase) { _, phase in
                    switch phase {
                    case .active:
                        break
                    case .background:
                        NotificationManager.shared.scheduleNext()
                    default:
                        break
                    }
                }
        }
    }
}
