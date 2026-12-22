package com.alandaitch.anden;

/** Network cadence by source. Direct public train data does not consume Andén proxy requests. */
public final class WidgetRefreshPolicy {
    static final long DIRECT_TRAIN_REFRESH_MILLIS = 60_000L;
    static final long PROXY_REFRESH_MILLIS = 5 * 60_000L;

    private WidgetRefreshPolicy() {
    }

    static long intervalMillis(String mode, String referenceId) {
        boolean directSofse = "tren".equals(mode)
                && referenceId != null
                && referenceId.matches("^[0-9]{1,6}$");
        return directSofse ? DIRECT_TRAIN_REFRESH_MILLIS : PROXY_REFRESH_MILLIS;
    }
}
