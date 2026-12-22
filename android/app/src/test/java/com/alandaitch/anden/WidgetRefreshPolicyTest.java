package com.alandaitch.anden;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public final class WidgetRefreshPolicyTest {
    @Test
    public void publicSofseStationsRefreshEveryMinute() {
        assertEquals(60_000L, WidgetRefreshPolicy.intervalMillis("tren", "287"));
    }

    @Test
    public void proxiedAndScheduledSourcesKeepFiveMinuteFloor() {
        assertEquals(300_000L, WidgetRefreshPolicy.intervalMillis("subte", "LineaD-Tribunales"));
        assertEquals(300_000L, WidgetRefreshPolicy.intervalMillis("bondi", "0602810284"));
        assertEquals(300_000L,
                WidgetRefreshPolicy.intervalMillis("tren", "urquiza:federico-lacroze"));
        assertEquals(300_000L,
                WidgetRefreshPolicy.intervalMillis("tren", "belgrano-norte:retiro"));
    }
}
