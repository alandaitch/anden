package com.alandaitch.anden;

import android.net.Uri;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

/**
 * Limits external deep links to Anden's production origin.
 *
 * <p>The default Trusted Web Activity launcher accepts every HTTPS URL supplied by an Intent.
 * This subclass prevents another application from using Anden as a generic browser surface.
 */
public final class AndenLauncherActivity extends LauncherActivity {
    @Override
    protected Uri getLaunchingUrl() {
        Uri candidate = super.getLaunchingUrl();
        if (candidate != null && AndenUrlPolicy.isAllowed(candidate.toString())) {
            return candidate;
        }
        return Uri.parse(getString(R.string.launch_url));
    }
}
