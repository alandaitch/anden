package com.alandaitch.anden;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** Pure countdown rules shared by the widget renderer and tests. */
public final class ArrivalTimePolicy {
    static final long NOW_GRACE_MILLIS = 30_000L;

    private ArrivalTimePolicy() {
    }

    public static List<ArrivalWidgetSnapshot.Arrival> upcoming(
            List<ArrivalWidgetSnapshot.Arrival> arrivals,
            long nowMillis,
            int limit) {
        List<ArrivalWidgetSnapshot.Arrival> result = new ArrayList<>();
        for (ArrivalWidgetSnapshot.Arrival arrival : arrivals) {
            if (arrival.arrivalAtMillis >= nowMillis - NOW_GRACE_MILLIS) {
                result.add(arrival);
            }
        }
        result.sort(Comparator.comparingLong(item -> item.arrivalAtMillis));
        if (result.size() > limit) return new ArrayList<>(result.subList(0, limit));
        return result;
    }

    public static String label(long arrivalAtMillis, long nowMillis) {
        long remaining = arrivalAtMillis - nowMillis;
        if (remaining <= NOW_GRACE_MILLIS) return "Ahora";
        long minutes = Math.max(1L, (remaining + 59_999L) / 60_000L);
        return "en " + minutes + " min";
    }

    /**
     * Returns the next moment when a cached label can change.
     * This drives a local-only render. It never triggers a network request.
     */
    public static long nextVisualTransition(
            List<ArrivalWidgetSnapshot.Arrival> arrivals,
            long nowMillis) {
        List<ArrivalWidgetSnapshot.Arrival> visible = upcoming(arrivals, nowMillis, 2);
        long next = Long.MAX_VALUE;
        for (ArrivalWidgetSnapshot.Arrival arrival : visible) {
            long remaining = arrival.arrivalAtMillis - nowMillis;
            if (remaining > NOW_GRACE_MILLIS) {
                long untilNextLabel;
                if (remaining <= 60_000L) {
                    untilNextLabel = remaining - NOW_GRACE_MILLIS;
                } else {
                    untilNextLabel = remaining % 60_000L;
                    if (untilNextLabel == 0L) untilNextLabel = 60_000L;
                }
                next = Math.min(next, nowMillis + untilNextLabel);
            } else {
                next = Math.min(next, arrival.arrivalAtMillis + NOW_GRACE_MILLIS + 1L);
            }
        }
        return next;
    }
}
