import Foundation

// Política temporal compartida, independiente de la frecuencia de actualización del sistema.
enum ArrivalCountdown {
    static func interval(eta: Date, now: Date) -> ClosedRange<Date>? {
        guard eta > now else { return nil }
        return now...eta
    }

    static func upcoming<T>(_ arrivals: [T], at date: Date, eta: (T) -> Date) -> [T] {
        arrivals.filter { eta($0) > date }.sorted { eta($0) < eta($1) }
    }

    static func transitionDates(etas: [Date], now: Date) -> [Date] {
        [now] + Set(etas.filter { $0 > now }).sorted()
    }
}
