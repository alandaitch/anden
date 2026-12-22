import SwiftUI

// El intervalo termina en ETA: nunca convierte tiempo transcurrido en tiempo restante.
struct ArrivalCountdownText: View {
    let eta: Date

    var body: some View {
        if let interval = ArrivalCountdown.interval(eta: eta, now: .now) {
            Text(timerInterval: interval, countsDown: true)
        } else {
            Text("—")
                .accessibilityLabel("Datos vencidos")
        }
    }
}
