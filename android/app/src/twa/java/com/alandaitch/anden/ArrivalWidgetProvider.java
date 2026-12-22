package com.alandaitch.anden;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** Receives system updates, manual refreshes and local countdown transitions. */
public final class ArrivalWidgetProvider extends AppWidgetProvider {
    static final String ACTION_VISUAL_TICK = "com.alandaitch.anden.widget.VISUAL_TICK";
    static final String ACTION_REFRESH = "com.alandaitch.anden.widget.REFRESH";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] widgetIds) {
        ArrivalWidgetUpdater.refreshNetwork(context, widgetIds, goAsync());
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String action = intent.getAction();
        if (ACTION_VISUAL_TICK.equals(action)) {
            ArrivalWidgetUpdater.renderCached(context);
        } else if (ACTION_REFRESH.equals(action)) {
            int[] requestedIds = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS);
            int widgetId = intent.getIntExtra(
                    AppWidgetManager.EXTRA_APPWIDGET_ID,
                    AppWidgetManager.INVALID_APPWIDGET_ID);
            int[] ids = requestedIds != null ? requestedIds
                    : widgetId == AppWidgetManager.INVALID_APPWIDGET_ID
                    ? ArrivalWidgetUpdater.widgetIds(context) : new int[]{widgetId};
            ArrivalWidgetUpdater.refreshNetwork(context, ids, goAsync());
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(
            Context context,
            AppWidgetManager manager,
            int widgetId,
            Bundle options) {
        ArrivalWidgetUpdater.renderCached(context, new int[]{widgetId});
    }

    @Override
    public void onDeleted(Context context, int[] widgetIds) {
        for (int widgetId : widgetIds) ArrivalWidgetConfig.delete(context, widgetId);
        ArrivalWidgetUpdater.scheduleNextVisualTransition(context);
    }

    public static void requestNetworkRefresh(Context context, int[] widgetIds) {
        Intent intent = new Intent(context, ArrivalWidgetProvider.class)
                .setAction(ACTION_REFRESH);
        if (widgetIds != null && widgetIds.length == 1) {
            intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetIds[0]);
        } else if (widgetIds != null) {
            intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, widgetIds);
        }
        context.sendBroadcast(intent);
    }
}
