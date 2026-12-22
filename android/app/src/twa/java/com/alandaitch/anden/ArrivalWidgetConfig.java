package com.alandaitch.anden;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import java.util.Locale;

/** One independent configuration per home-screen widget instance. */
public final class ArrivalWidgetConfig {
    private static final String PREFERENCES = "anden_arrival_widgets_v1";

    public final int widgetId;
    public final String mode;
    public final String referenceId;
    public final String line;
    public final String title;
    public final String subtitle;
    public final double latitude;
    public final double longitude;

    public ArrivalWidgetConfig(
            int widgetId,
            String mode,
            String referenceId,
            String line,
            String title,
            String subtitle,
            double latitude,
            double longitude) {
        this.widgetId = widgetId;
        this.mode = mode;
        this.referenceId = referenceId;
        this.line = line;
        this.title = title;
        this.subtitle = subtitle;
        this.latitude = latitude;
        this.longitude = longitude;
    }

    public static ArrivalWidgetConfig read(Context context, int widgetId) {
        SharedPreferences prefs = preferences(context);
        String prefix = prefix(widgetId);
        String mode = prefs.getString(prefix + "mode", null);
        String referenceId = prefs.getString(prefix + "reference", null);
        if (mode == null || referenceId == null) return null;
        return new ArrivalWidgetConfig(
                widgetId,
                mode,
                referenceId,
                prefs.getString(prefix + "line", ""),
                prefs.getString(prefix + "title", "Andén"),
                prefs.getString(prefix + "subtitle", ""),
                Double.longBitsToDouble(prefs.getLong(prefix + "latitude", Double.doubleToLongBits(Double.NaN))),
                Double.longBitsToDouble(prefs.getLong(prefix + "longitude", Double.doubleToLongBits(Double.NaN))));
    }

    public void save(Context context) {
        String prefix = prefix(widgetId);
        preferences(context).edit()
                .putString(prefix + "mode", mode)
                .putString(prefix + "reference", referenceId)
                .putString(prefix + "line", line)
                .putString(prefix + "title", title)
                .putString(prefix + "subtitle", subtitle)
                .putLong(prefix + "latitude", Double.doubleToRawLongBits(latitude))
                .putLong(prefix + "longitude", Double.doubleToRawLongBits(longitude))
                .apply();
    }

    public static void delete(Context context, int widgetId) {
        String prefix = prefix(widgetId);
        SharedPreferences prefs = preferences(context);
        SharedPreferences.Editor editor = prefs.edit();
        for (String key : prefs.getAll().keySet()) {
            if (key.startsWith(prefix)) editor.remove(key);
        }
        editor.apply();
    }

    public static ArrivalWidgetSnapshot readSnapshot(Context context, int widgetId) {
        return ArrivalWidgetSnapshot.fromJson(
                preferences(context).getString(prefix(widgetId) + "snapshot", null));
    }

    public static void saveSnapshot(Context context, int widgetId, ArrivalWidgetSnapshot snapshot) {
        preferences(context).edit()
                .putString(prefix(widgetId) + "snapshot", snapshot.toJson())
                .apply();
    }

    public static long lastNetworkAttempt(Context context, int widgetId) {
        return preferences(context).getLong(prefix(widgetId) + "networkAttempt", 0L);
    }

    public static void markNetworkAttempt(Context context, int widgetId, long atMillis) {
        preferences(context).edit()
                .putLong(prefix(widgetId) + "networkAttempt", atMillis)
                .apply();
    }

    public String sourceKey() {
        return mode + ":" + referenceId + ":" + line;
    }

    public Uri boardUri() {
        Uri.Builder builder = Uri.parse("https://anden.app/").buildUpon();
        String boardName = "bondi".equals(mode) && !subtitle.isEmpty() ? subtitle : title;
        String fragment = "v=board&mode=" + Uri.encode(mode)
                + "&id=" + Uri.encode(referenceId)
                + "&name=" + Uri.encode(boardName);
        if (!line.isEmpty()) fragment += "&line=" + Uri.encode(line);
        if (Double.isFinite(latitude) && Double.isFinite(longitude)) {
            fragment += "&lat=" + String.format(Locale.US, "%.6f", latitude)
                    + "&lng=" + String.format(Locale.US, "%.6f", longitude);
        }
        return builder.encodedFragment(fragment).build();
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    private static String prefix(int widgetId) {
        return "widget." + widgetId + ".";
    }
}
