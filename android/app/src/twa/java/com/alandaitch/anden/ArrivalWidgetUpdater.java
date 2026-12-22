package com.alandaitch.anden;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;

import java.text.DateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Renders widgets and keeps network refreshes separate from local countdown ticks. */
final class ArrivalWidgetUpdater {
    private static final ExecutorService NETWORK_EXECUTOR = Executors.newSingleThreadExecutor();

    private ArrivalWidgetUpdater() {
    }

    static int[] widgetIds(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(
                new ComponentName(context, ArrivalWidgetProvider.class));
    }

    static void refreshNetwork(
            Context context,
            int[] requestedWidgetIds,
            android.content.BroadcastReceiver.PendingResult pendingResult) {
        Context appContext = context.getApplicationContext();
        int[] widgetIds = requestedWidgetIds == null ? widgetIds(appContext) : requestedWidgetIds;
        NETWORK_EXECUTOR.execute(() -> {
            try {
                ArrivalRepository repository = new ArrivalRepository();
                long now = System.currentTimeMillis();
                Map<Integer, ArrivalWidgetConfig> configs = new HashMap<>();
                Map<String, List<Integer>> bySource = new HashMap<>();
                for (int widgetId : widgetIds) {
                    ArrivalWidgetConfig config = ArrivalWidgetConfig.read(appContext, widgetId);
                    if (config == null) {
                        render(appContext, widgetId, null, null, false, now);
                        continue;
                    }
                    ArrivalWidgetConfig.markNetworkAttempt(appContext, widgetId, now);
                    configs.put(widgetId, config);
                    bySource.computeIfAbsent(config.sourceKey(), ignored -> new ArrayList<>())
                            .add(widgetId);
                }
                for (List<Integer> sourceIds : bySource.values()) {
                    ArrivalWidgetConfig representative = configs.get(sourceIds.get(0));
                    ArrivalWidgetSnapshot loaded = null;
                    boolean networkOk;
                    try {
                        loaded = repository.load(representative, now);
                        networkOk = true;
                    } catch (Exception error) {
                        networkOk = false;
                    }
                    for (int widgetId : sourceIds) {
                        ArrivalWidgetSnapshot snapshot = loaded;
                        if (networkOk) {
                            ArrivalWidgetConfig.saveSnapshot(appContext, widgetId, snapshot);
                        } else {
                            snapshot = ArrivalWidgetConfig.readSnapshot(appContext, widgetId);
                        }
                        render(appContext, widgetId, configs.get(widgetId), snapshot, networkOk, now);
                    }
                }
                scheduleNextVisualTransition(appContext);
            } finally {
                if (pendingResult != null) pendingResult.finish();
            }
        });
    }

    static void renderCached(Context context) {
        renderCached(context, widgetIds(context));
    }

    static void renderCached(Context context, int[] widgetIds) {
        long now = System.currentTimeMillis();
        for (int widgetId : widgetIds) {
            ArrivalWidgetConfig config = ArrivalWidgetConfig.read(context, widgetId);
            ArrivalWidgetSnapshot snapshot = ArrivalWidgetConfig.readSnapshot(context, widgetId);
            render(context, widgetId, config, snapshot, true, now);
        }
        requestSelectiveRefresh(context, widgetIds, now);
        scheduleNextVisualTransition(context);
    }

    private static void requestSelectiveRefresh(Context context, int[] widgetIds, long now) {
        Map<String, List<Integer>> bySource = new HashMap<>();
        for (int widgetId : widgetIds) {
            ArrivalWidgetConfig config = ArrivalWidgetConfig.read(context, widgetId);
            if (config == null) continue;
            bySource.computeIfAbsent(config.sourceKey(), ignored -> new ArrayList<>()).add(widgetId);
        }
        List<Integer> requested = new ArrayList<>();
        for (List<Integer> sourceIds : bySource.values()) {
            boolean needsRefresh = false;
            long latestAttempt = 0L;
            ArrivalWidgetConfig representative = ArrivalWidgetConfig.read(context, sourceIds.get(0));
            long refreshInterval = representative == null
                    ? WidgetRefreshPolicy.PROXY_REFRESH_MILLIS
                    : WidgetRefreshPolicy.intervalMillis(
                            representative.mode, representative.referenceId);
            for (int widgetId : sourceIds) {
                ArrivalWidgetSnapshot snapshot = ArrivalWidgetConfig.readSnapshot(context, widgetId);
                latestAttempt = Math.max(latestAttempt,
                        ArrivalWidgetConfig.lastNetworkAttempt(context, widgetId));
                if (snapshot == null
                        || now - snapshot.fetchedAtMillis >= refreshInterval
                        || ArrivalTimePolicy.upcoming(snapshot.arrivals, now, 2).size() < 2) {
                    needsRefresh = true;
                }
            }
            if (needsRefresh && now - latestAttempt >= refreshInterval) {
                requested.addAll(sourceIds);
            }
        }
        if (requested.isEmpty()) return;
        int[] ids = new int[requested.size()];
        for (int index = 0; index < requested.size(); index++) ids[index] = requested.get(index);
        ArrivalWidgetProvider.requestNetworkRefresh(context, ids);
    }

    private static void render(
            Context context,
            int widgetId,
            ArrivalWidgetConfig config,
            ArrivalWidgetSnapshot snapshot,
            boolean networkOk,
            long now) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.arrival_widget);
        if (config == null) {
            views.setTextViewText(R.id.widget_title, context.getString(R.string.widget_name));
            views.setTextViewText(R.id.widget_subtitle, context.getString(R.string.widget_tap_to_configure));
            showEmpty(views, context.getString(R.string.widget_choose_transport));
            views.setOnClickPendingIntent(R.id.widget_root, configureIntent(context, widgetId));
            views.setOnClickPendingIntent(R.id.widget_configure, configureIntent(context, widgetId));
            AppWidgetManager.getInstance(context).updateAppWidget(widgetId, views);
            return;
        }

        views.setTextViewText(R.id.widget_title, config.title);
        views.setTextViewText(R.id.widget_subtitle, config.subtitle);
        views.setOnClickPendingIntent(R.id.widget_root, openIntent(context, config, widgetId));
        views.setOnClickPendingIntent(R.id.widget_configure, configureIntent(context, widgetId));
        views.setOnClickPendingIntent(R.id.widget_refresh, refreshIntent(context, widgetId));

        List<ArrivalWidgetSnapshot.Arrival> arrivals = snapshot == null
                ? java.util.Collections.emptyList()
                : ArrivalTimePolicy.upcoming(snapshot.arrivals, now, 2);
        if (arrivals.isEmpty()) {
            String empty = snapshot == null
                    ? context.getString(R.string.widget_no_connection)
                    : context.getString(R.string.widget_no_arrivals);
            showEmpty(views, empty);
        } else {
            bindRow(views, R.id.widget_destination_1, R.id.widget_eta_1, arrivals.get(0), now);
            if (arrivals.size() > 1) {
                views.setViewVisibility(R.id.widget_row_2, View.VISIBLE);
                bindRow(views, R.id.widget_destination_2, R.id.widget_eta_2, arrivals.get(1), now);
            } else {
                views.setViewVisibility(R.id.widget_row_2, View.GONE);
            }
        }
        views.setTextViewText(R.id.widget_status, statusText(context, snapshot, networkOk, now));
        AppWidgetManager.getInstance(context).updateAppWidget(widgetId, views);
    }

    private static void showEmpty(RemoteViews views, String message) {
        views.setViewVisibility(R.id.widget_row_1, View.VISIBLE);
        views.setViewVisibility(R.id.widget_row_2, View.GONE);
        views.setTextViewText(R.id.widget_destination_1, message);
        views.setTextViewText(R.id.widget_eta_1, "");
        views.setTextViewText(R.id.widget_status, "");
    }

    private static void bindRow(
            RemoteViews views,
            int destinationView,
            int etaView,
            ArrivalWidgetSnapshot.Arrival arrival,
            long now) {
        String destination = arrival.destination == null || arrival.destination.trim().isEmpty()
                ? "Próximo arribo" : "a " + arrival.destination.trim();
        views.setTextViewText(destinationView, destination);
        views.setTextViewText(etaView, ArrivalTimePolicy.label(arrival.arrivalAtMillis, now));
    }

    private static String statusText(
            Context context,
            ArrivalWidgetSnapshot snapshot,
            boolean networkOk,
            long now) {
        if (snapshot == null) return context.getString(R.string.widget_no_data);
        String time = DateFormat.getTimeInstance(DateFormat.SHORT)
                .format(new Date(snapshot.fetchedAtMillis));
        if (!networkOk) return context.getString(R.string.widget_last_data, time);
        if (snapshot.scheduledOnly) return context.getString(R.string.widget_scheduled, time);
        if (now - snapshot.fetchedAtMillis <= 120_000L) {
            return context.getString(R.string.widget_live, time);
        }
        return context.getString(R.string.widget_updated, time);
    }

    static void scheduleNextVisualTransition(Context context) {
        long now = System.currentTimeMillis();
        long next = Long.MAX_VALUE;
        for (int widgetId : widgetIds(context)) {
            ArrivalWidgetConfig config = ArrivalWidgetConfig.read(context, widgetId);
            long refreshInterval = config == null
                    ? WidgetRefreshPolicy.PROXY_REFRESH_MILLIS
                    : WidgetRefreshPolicy.intervalMillis(config.mode, config.referenceId);
            ArrivalWidgetSnapshot snapshot = ArrivalWidgetConfig.readSnapshot(context, widgetId);
            if (snapshot != null) {
                next = Math.min(next, ArrivalTimePolicy.nextVisualTransition(snapshot.arrivals, now));
                if (now - snapshot.fetchedAtMillis >= refreshInterval
                        || ArrivalTimePolicy.upcoming(snapshot.arrivals, now, 2).size() < 2) {
                    long afterAttempt = ArrivalWidgetConfig.lastNetworkAttempt(context, widgetId)
                            + refreshInterval;
                    next = Math.min(next, Math.max(now + 1_000L, afterAttempt));
                }
            } else if (config != null) {
                long afterAttempt = ArrivalWidgetConfig.lastNetworkAttempt(context, widgetId)
                        + refreshInterval;
                next = Math.min(next, Math.max(now + 1_000L, afterAttempt));
            }
        }
        AlarmManager alarm = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        PendingIntent tick = tickIntent(context);
        if (alarm == null) return;
        alarm.cancel(tick);
        if (next == Long.MAX_VALUE) return;
        long triggerAt = Math.max(now + 1_000L, next);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            alarm.setAndAllowWhileIdle(AlarmManager.RTC, triggerAt, tick);
        } else {
            alarm.set(AlarmManager.RTC, triggerAt, tick);
        }
    }

    private static PendingIntent openIntent(Context context, ArrivalWidgetConfig config, int widgetId) {
        Intent intent = new Intent(Intent.ACTION_VIEW, config.boardUri(), context, AndenLauncherActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
                context,
                10_000 + widgetId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent configureIntent(Context context, int widgetId) {
        Intent intent = new Intent(context, ArrivalWidgetConfigureActivity.class)
                .setAction(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
                .setData(Uri.parse("anden://widget/configure/" + widgetId));
        return PendingIntent.getActivity(
                context,
                20_000 + widgetId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent refreshIntent(Context context, int widgetId) {
        Intent intent = new Intent(context, ArrivalWidgetProvider.class)
                .setAction(ArrivalWidgetProvider.ACTION_REFRESH)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
                .setData(Uri.parse("anden://widget/refresh/" + widgetId));
        return PendingIntent.getBroadcast(
                context,
                30_000 + widgetId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent tickIntent(Context context) {
        Intent intent = new Intent(context, ArrivalWidgetProvider.class)
                .setAction(ArrivalWidgetProvider.ACTION_VISUAL_TICK);
        return PendingIntent.getBroadcast(
                context,
                40_001,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
