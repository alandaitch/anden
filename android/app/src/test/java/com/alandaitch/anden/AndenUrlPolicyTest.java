package com.alandaitch.anden;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class AndenUrlPolicyTest {
    @Test
    public void acceptsProductionOriginAndRoutes() {
        assertTrue(AndenUrlPolicy.isAllowed("https://anden.app/"));
        assertTrue(AndenUrlPolicy.isAllowed("https://anden.app/en/"));
        assertTrue(AndenUrlPolicy.isAllowed("https://anden.app/#v=ruta"));
        assertTrue(AndenUrlPolicy.isAllowed("https://anden.app:443/privacy.html"));
    }

    @Test
    public void rejectsOtherOriginsAndUnsafeSchemes() {
        assertFalse(AndenUrlPolicy.isAllowed("http://anden.app/"));
        assertFalse(AndenUrlPolicy.isAllowed("https://anden.app.evil.example/"));
        assertFalse(AndenUrlPolicy.isAllowed("https://evil.example/?next=anden.app"));
        assertFalse(AndenUrlPolicy.isAllowed("javascript:alert(1)"));
    }

    @Test
    public void rejectsCredentialsPortsAndMalformedUrls() {
        assertFalse(AndenUrlPolicy.isAllowed("https://user@anden.app/"));
        assertFalse(AndenUrlPolicy.isAllowed("https://anden.app:8443/"));
        assertFalse(AndenUrlPolicy.isAllowed("not a url"));
        assertFalse(AndenUrlPolicy.isAllowed("   \t"));
        assertFalse(AndenUrlPolicy.isAllowed(null));
    }
}
