package com.alandaitch.anden;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.Arrays;
import java.util.List;

public final class ArrivalTimePolicyTest {
    private static ArrivalWidgetSnapshot.Arrival arrival(long when) {
        return new ArrivalWidgetSnapshot.Arrival("Destino", when, true);
    }

    @Test
    public void countdownNeverBecomesElapsedOrPositiveAgain() {
        long target = 1_000_000L;
        assertEquals("en 1 min", ArrivalTimePolicy.label(target, target - 59_000L));
        assertEquals("Ahora", ArrivalTimePolicy.label(target, target));
        assertEquals("Ahora", ArrivalTimePolicy.label(target, target + 30_000L));
    }

    @Test
    public void expiredArrivalRotatesToNextArrival() {
        long now = 1_000_000L;
        List<ArrivalWidgetSnapshot.Arrival> arrivals = Arrays.asList(
                arrival(now - 31_000L),
                arrival(now + 90_000L),
                arrival(now + 180_000L));
        List<ArrivalWidgetSnapshot.Arrival> visible = ArrivalTimePolicy.upcoming(arrivals, now, 2);
        assertEquals(2, visible.size());
        assertEquals(now + 90_000L, visible.get(0).arrivalAtMillis);
        assertEquals(now + 180_000L, visible.get(1).arrivalAtMillis);
    }

    @Test
    public void emptyStateStartsAfterGraceWindow() {
        long now = 1_000_000L;
        assertEquals(0, ArrivalTimePolicy.upcoming(
                Arrays.asList(arrival(now - 30_001L)), now, 2).size());
    }

    @Test
    public void localTransitionDoesNotRequireNetworkPolling() {
        long now = 1_000_000L;
        long transition = ArrivalTimePolicy.nextVisualTransition(
                Arrays.asList(arrival(now + 95_000L)), now);
        assertEquals(now + 35_000L, transition);
    }

    @Test
    public void lastMinuteTransitionsToNowAtGraceBoundary() {
        long now = 1_000_000L;
        long transition = ArrivalTimePolicy.nextVisualTransition(
                Arrays.asList(arrival(now + 35_000L)), now);
        assertEquals(now + 5_000L, transition);
    }
}
