package com.alandaitch.anden;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;

import androidx.core.content.FileProvider;

import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;

@RunWith(AndroidJUnit4.class)
public final class ReleaseContractTest {
    private final Context context = ApplicationProvider.getApplicationContext();

    @Test
    public void sharesSplashFromBrowserHelperFilesDirectory() {
        File splash = new File(context.getFilesDir(), "twa_splash/splash_image.png");
        Uri uri = FileProvider.getUriForFile(
                context, context.getString(R.string.provider_authority), splash);

        assertEquals("content", uri.getScheme());
        assertEquals(context.getString(R.string.provider_authority), uri.getAuthority());
        assertEquals("splash_image.png", uri.getLastPathSegment());
    }

    @Test(expected = IllegalArgumentException.class)
    public void doesNotShareUnrelatedPrivateFiles() {
        File unrelated = new File(context.getFilesDir(), "private.txt");
        FileProvider.getUriForFile(
                context, context.getString(R.string.provider_authority), unrelated);
    }

    @Test(expected = IllegalArgumentException.class)
    public void doesNotShareUnrelatedCacheFiles() {
        File unrelated = new File(context.getCacheDir(), "private.txt");
        FileProvider.getUriForFile(
                context, context.getString(R.string.provider_authority), unrelated);
    }

    @Test
    public void preservesPackageAndVersionContract() throws Exception {
        PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
        assertEquals("com.alandaitch.anden", info.packageName);
        assertEquals((long) BuildConfig.VERSION_CODE, info.getLongVersionCode());
        assertEquals(BuildConfig.VERSION_NAME, info.versionName);
    }

    @Test
    public void requestsOnlyInternetPermission() throws Exception {
        PackageInfo info = context.getPackageManager().getPackageInfo(
                context.getPackageName(),
                PackageManager.GET_PERMISSIONS
        );
        assertNotNull(info.requestedPermissions);
        assertTrue(java.util.Arrays.asList(info.requestedPermissions).contains(Manifest.permission.INTERNET));
        assertFalse(java.util.Arrays.asList(info.requestedPermissions).contains(Manifest.permission.ACCESS_FINE_LOCATION));
        assertFalse(java.util.Arrays.asList(info.requestedPermissions).contains(Manifest.permission.ACCESS_COARSE_LOCATION));
    }

    @Test
    public void disablesBackupAndExportsOnlyLauncher() throws Exception {
        PackageManager manager = context.getPackageManager();
        ApplicationInfo app = manager.getApplicationInfo(context.getPackageName(), 0);
        assertFalse((app.flags & ApplicationInfo.FLAG_ALLOW_BACKUP) != 0);

        Intent launchIntent = manager.getLaunchIntentForPackage(context.getPackageName());
        assertNotNull(launchIntent);
        ActivityInfo launcher = manager.getActivityInfo(launchIntent.getComponent(), 0);
        assertTrue(launcher.exported);
        assertEquals(AndenLauncherActivity.class.getName(), launcher.name);
    }
}
