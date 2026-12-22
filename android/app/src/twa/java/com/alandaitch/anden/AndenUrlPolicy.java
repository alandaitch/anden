package com.alandaitch.anden;

import java.net.URI;
import java.net.URISyntaxException;

/** Pure URL policy shared by the launcher and unit tests. */
public final class AndenUrlPolicy {
    private static final String TRUSTED_HOST = "anden.app";

    private AndenUrlPolicy() {
    }

    public static boolean isAllowed(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            return false;
        }
        try {
            URI uri = new URI(rawUrl);
            int port = uri.getPort();
            return "https".equalsIgnoreCase(uri.getScheme())
                    && TRUSTED_HOST.equalsIgnoreCase(uri.getHost())
                    && uri.getUserInfo() == null
                    && (port == -1 || port == 443);
        } catch (URISyntaxException ignored) {
            return false;
        }
    }
}
