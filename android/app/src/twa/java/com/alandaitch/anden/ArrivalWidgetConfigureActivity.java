package com.alandaitch.anden;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.text.InputType;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.AutoCompleteTextView;
import android.widget.Button;
import android.widget.Filter;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native configuration screen used when adding or editing one widget instance. */
public final class ArrivalWidgetConfigureActivity extends Activity {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final List<Choice> trainChoices = new ArrayList<>();
    private final List<Choice> subwayChoices = new ArrayList<>();
    private final List<RouteChoice> busRoutes = new ArrayList<>();
    private final List<StopChoice> busStops = new ArrayList<>();
    private final Map<String, String> trainLines = new HashMap<>();

    private int widgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private Spinner mode;
    private AutoCompleteTextView primary;
    private AutoCompleteTextView secondary;
    private TextView primaryLabel;
    private TextView secondaryLabel;
    private TextView helper;
    private TextView status;
    private Button save;
    private Choice selectedChoice;
    private RouteChoice selectedRoute;
    private StopChoice selectedStop;
    private ArrivalWidgetConfig existing;
    private boolean catalogsLoaded;
    private boolean suppressClear;
    private int displayedMode = -1;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        widgetId = getIntent().getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID,
                AppWidgetManager.INVALID_APPWIDGET_ID);
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }
        existing = ArrivalWidgetConfig.read(this, widgetId);
        setContentView(buildContent());
        loadCatalogs();
    }

    @Override
    protected void onDestroy() {
        executor.shutdownNow();
        super.onDestroy();
    }

    private View buildContent() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(Color.rgb(248, 249, 251));
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(24), dp(24), dp(24), dp(24));
        scroll.addView(root, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView title = text(getString(R.string.widget_config_title), 26, true);
        root.addView(title);
        TextView intro = text(
                getString(R.string.widget_config_intro),
                16,
                false);
        intro.setTextColor(Color.rgb(87, 96, 113));
        root.addView(intro, spaced());

        root.addView(label(getString(R.string.widget_config_transport)), spaced());
        mode = new Spinner(this);
        ArrayAdapter<String> modeAdapter = new ArrayAdapter<>(
                this,
                android.R.layout.simple_spinner_dropdown_item,
                getResources().getStringArray(R.array.widget_config_modes));
        mode.setAdapter(modeAdapter);
        root.addView(mode, fieldParams());

        primaryLabel = label(getString(R.string.widget_config_station));
        root.addView(primaryLabel, spaced());
        primary = input(getString(R.string.widget_config_station_hint));
        root.addView(primary, fieldParams());

        secondaryLabel = label(getString(R.string.widget_config_stop));
        root.addView(secondaryLabel, spaced());
        secondary = input(getString(R.string.widget_config_stop_hint));
        root.addView(secondary, fieldParams());

        helper = text("", 14, false);
        helper.setTextColor(Color.rgb(87, 96, 113));
        root.addView(helper, spaced());

        status = text(getString(R.string.widget_config_loading), 14, false);
        status.setTextColor(Color.rgb(87, 96, 113));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(status, spaced());

        save = new Button(this);
        save.setText(R.string.widget_config_save);
        save.setEnabled(false);
        save.setOnClickListener(view -> saveSelection());
        root.addView(save, buttonParams());

        Button cancel = new Button(this);
        cancel.setText(R.string.widget_config_cancel);
        cancel.setOnClickListener(view -> finish());
        root.addView(cancel, buttonParams());

        primary.setOnItemClickListener((parent, view, position, id) -> selectPrimary(parent.getItemAtPosition(position)));
        secondary.setOnItemClickListener((parent, view, position, id) -> selectStop(parent.getItemAtPosition(position)));
        primary.addTextChangedListener(clearSelectionWatcher(true));
        secondary.addTextChangedListener(clearSelectionWatcher(false));
        return scroll;
    }

    private void loadCatalogs() {
        executor.execute(() -> {
            try {
                parseTrainCatalog();
                parseSubwayCatalog();
                parseBusCatalog();
                runOnUiThread(() -> {
                    catalogsLoaded = true;
                    int initialMode = existing == null ? 0
                            : "subte".equals(existing.mode) ? 1
                            : "bondi".equals(existing.mode) ? 2 : 0;
                    mode.setSelection(initialMode);
                    showMode(initialMode);
                    restoreExisting(initialMode);
                    attachModeListener();
                });
            } catch (IOException | JSONException error) {
                runOnUiThread(() -> status.setText(R.string.widget_config_load_error));
            }
        });
    }

    private void attachModeListener() {
        mode.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (position == displayedMode) return;
                showMode(position);
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });
    }

    private void showMode(int position) {
        displayedMode = position;
        selectedChoice = null;
        selectedRoute = null;
        selectedStop = null;
        save.setEnabled(false);
        suppressClear = true;
        primary.setText("");
        secondary.setText("");
        suppressClear = false;
        boolean bus = position == 2;
        secondaryLabel.setVisibility(bus ? View.VISIBLE : View.GONE);
        secondary.setVisibility(bus ? View.VISIBLE : View.GONE);
        if (position == 0) {
            primaryLabel.setText(R.string.widget_config_train_station);
            primary.setHint(R.string.widget_config_train_hint);
            helper.setText(R.string.widget_config_search_helper);
            setPrimaryChoices(trainChoices);
        } else if (position == 1) {
            primaryLabel.setText(R.string.widget_config_subway_station);
            primary.setHint(R.string.widget_config_subway_hint);
            helper.setText(R.string.widget_config_search_helper);
            setPrimaryChoices(subwayChoices);
        } else {
            primaryLabel.setText(R.string.widget_config_bus_line);
            primary.setHint(R.string.widget_config_bus_hint);
            helper.setText(R.string.widget_config_bus_helper);
            setPrimaryChoices(new ArrayList<>(busRoutes));
            secondary.setAdapter(new SearchAdapter<>(this, Collections.emptyList()));
        }
        status.setText(catalogsLoaded
                ? R.string.widget_config_choose : R.string.widget_config_loading);
    }

    private void setPrimaryChoices(List<? extends Choice> choices) {
        primary.setAdapter(new SearchAdapter<>(this, choices));
    }

    private void selectPrimary(Object item) {
        if (!(item instanceof Choice)) return;
        suppressClear = true;
        if (item instanceof RouteChoice) {
            selectedRoute = (RouteChoice) item;
            selectedChoice = null;
            selectedStop = null;
            List<StopChoice> matching = new ArrayList<>();
            for (StopChoice stop : busStops) {
                if (stop.routeIds.contains(selectedRoute.referenceId)) matching.add(stop);
            }
            secondary.setAdapter(new SearchAdapter<>(this, matching));
            secondary.setText("");
            secondary.requestFocus();
            status.setText(matching.isEmpty()
                    ? getString(R.string.widget_config_no_stops)
                    : getString(R.string.widget_config_choose_stop));
            save.setEnabled(false);
        } else {
            selectedChoice = (Choice) item;
            selectedRoute = null;
            selectedStop = null;
            status.setText(R.string.widget_config_ready);
            save.setEnabled(true);
        }
        suppressClear = false;
    }

    private void selectStop(Object item) {
        if (!(item instanceof StopChoice) || selectedRoute == null) return;
        selectedStop = (StopChoice) item;
        status.setText(R.string.widget_config_ready);
        save.setEnabled(true);
    }

    private void saveSelection() {
        ArrivalWidgetConfig config;
        if (mode.getSelectedItemPosition() == 2) {
            if (selectedRoute == null || selectedStop == null) return;
            config = new ArrivalWidgetConfig(
                    widgetId,
                    "bondi",
                    selectedStop.referenceId,
                    selectedRoute.line,
                    "Línea " + selectedRoute.line,
                    selectedStop.title,
                    selectedStop.latitude,
                    selectedStop.longitude);
        } else {
            if (selectedChoice == null) return;
            config = new ArrivalWidgetConfig(
                    widgetId,
                    selectedChoice.mode,
                    selectedChoice.referenceId,
                    selectedChoice.line,
                    selectedChoice.title,
                    selectedChoice.subtitle,
                    selectedChoice.latitude,
                    selectedChoice.longitude);
        }
        config.save(this);
        ArrivalWidgetProvider.requestNetworkRefresh(this, new int[]{widgetId});
        Intent result = new Intent();
        result.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        setResult(RESULT_OK, result);
        finish();
    }

    private void restoreExisting(int initialMode) {
        if (existing == null) return;
        suppressClear = true;
        if (initialMode == 2) {
            StopChoice stop = null;
            for (StopChoice candidate : busStops) {
                if (candidate.referenceId.equals(existing.referenceId)) {
                    stop = candidate;
                    break;
                }
            }
            if (stop != null) {
                for (RouteChoice route : busRoutes) {
                    if (same(route.line, existing.line) && stop.routeIds.contains(route.referenceId)) {
                        selectedRoute = route;
                        break;
                    }
                }
                if (selectedRoute != null) {
                    primary.setText(selectedRoute.label, false);
                    List<StopChoice> matching = new ArrayList<>();
                    for (StopChoice candidate : busStops) {
                        if (candidate.routeIds.contains(selectedRoute.referenceId)) matching.add(candidate);
                    }
                    secondary.setAdapter(new SearchAdapter<>(this, matching));
                    selectedStop = stop;
                    secondary.setText(stop.label, false);
                    save.setEnabled(true);
                    status.setText(R.string.widget_config_change_bus);
                }
            }
        } else {
            List<Choice> candidates = initialMode == 0 ? trainChoices : subwayChoices;
            for (Choice candidate : candidates) {
                if (candidate.referenceId.equals(existing.referenceId)
                        && same(candidate.line, existing.line)) {
                    selectedChoice = candidate;
                    primary.setText(candidate.label, false);
                    save.setEnabled(true);
                    status.setText(R.string.widget_config_change_station);
                    break;
                }
            }
        }
        suppressClear = false;
    }

    private TextWatcher clearSelectionWatcher(boolean first) {
        return new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence value, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence value, int start, int before, int count) {
                if (suppressClear) return;
                if (first) {
                    selectedChoice = null;
                    selectedRoute = null;
                    selectedStop = null;
                    secondary.setText("");
                } else {
                    selectedStop = null;
                }
                save.setEnabled(false);
            }

            @Override
            public void afterTextChanged(Editable value) {
            }
        };
    }

    private void parseTrainCatalog() throws IOException, JSONException {
        JSONArray lines = readArray(R.raw.lineas);
        for (int index = 0; index < lines.length(); index++) {
            JSONObject line = lines.optJSONObject(index);
            if (line != null) trainLines.put(String.valueOf(line.optInt("id")), line.optString("nombre", "Tren"));
        }
        addTrainStations(readArray(R.raw.estaciones), null);
        addTrainStations(readArray(R.raw.urquiza_estaciones), "Urquiza");
        addTrainStations(readArray(R.raw.belgrano_norte_estaciones), "Belgrano Norte");
        Collections.sort(trainChoices);
    }

    private void addTrainStations(JSONArray values, String forcedLine) {
        for (int index = 0; index < values.length(); index++) {
            JSONObject station = values.optJSONObject(index);
            if (station == null || station.optBoolean("visibleEnApp", true) == false) continue;
            String reference = String.valueOf(station.opt("id"));
            String lineId = String.valueOf(station.optInt("gerenciaId"));
            String lineName = forcedLine == null ? trainLines.getOrDefault(lineId, "Tren") : forcedLine;
            String title = station.optString("nombre", "Estación");
            trainChoices.add(new Choice(
                    title + " · " + lineName,
                    title + " " + lineName,
                    "tren",
                    reference,
                    lineId,
                    title,
                    "Tren " + lineName,
                    station.optDouble("lat", Double.NaN),
                    station.optDouble("lng", Double.NaN)));
        }
    }

    private void parseSubwayCatalog() throws IOException, JSONException {
        JSONArray values = readArray(R.raw.subte_estaciones);
        for (int index = 0; index < values.length(); index++) {
            JSONObject station = values.optJSONObject(index);
            if (station == null) continue;
            String line = station.optString("line");
            String letter = line.replace("Linea", "");
            String title = station.optString("name", "Estación");
            subwayChoices.add(new Choice(
                    title + " · Línea " + letter,
                    title + " linea " + letter,
                    "subte",
                    line + "-" + title,
                    line,
                    title,
                    "Subte " + letter,
                    station.optDouble("lat", Double.NaN),
                    station.optDouble("lng", Double.NaN)));
        }
        Collections.sort(subwayChoices);
    }

    private void parseBusCatalog() throws IOException, JSONException {
        JSONObject root = readObject(R.raw.colectivos_current_fallback);
        JSONArray routes = root.optJSONArray("routes");
        if (routes != null) {
            for (int index = 0; index < routes.length(); index++) {
                JSONObject route = routes.optJSONObject(index);
                if (route == null) continue;
                String shortName = route.optString("shortName", "");
                String description = route.optString("description", "");
                busRoutes.add(new RouteChoice(
                        shortName + (description.isEmpty() ? "" : " · " + description),
                        shortName + " " + description,
                        route.optString("id", ""),
                        shortName));
            }
        }
        JSONArray stops = root.optJSONArray("stops");
        if (stops != null) {
            for (int index = 0; index < stops.length(); index++) {
                JSONObject stop = stops.optJSONObject(index);
                JSONArray routeIds = stop == null ? null : stop.optJSONArray("routeIds");
                if (stop == null || routeIds == null) continue;
                List<String> ids = new ArrayList<>();
                for (int routeIndex = 0; routeIndex < routeIds.length(); routeIndex++) {
                    ids.add(routeIds.optString(routeIndex));
                }
                String title = stop.optString("name", "Parada");
                busStops.add(new StopChoice(
                        title,
                        title,
                        stop.optString("id", ""),
                        title,
                        stop.optDouble("lat", Double.NaN),
                        stop.optDouble("lng", Double.NaN),
                        ids));
            }
        }
        Collections.sort(busRoutes);
        Collections.sort(busStops);
    }

    private JSONArray readArray(int resource) throws IOException, JSONException {
        return new JSONArray(readResource(resource));
    }

    private JSONObject readObject(int resource) throws IOException, JSONException {
        return new JSONObject(readResource(resource));
    }

    private String readResource(int resource) throws IOException {
        try (InputStream input = getResources().openRawResource(resource);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16_384];
            int read;
            while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    private AutoCompleteTextView input(String hint) {
        AutoCompleteTextView input = new AutoCompleteTextView(this);
        input.setHint(hint);
        input.setSingleLine(true);
        input.setThreshold(1);
        input.setTextSize(17);
        input.setInputType(InputType.TYPE_CLASS_TEXT);
        input.setDropDownHeight(dp(280));
        input.setPadding(dp(12), dp(4), dp(12), dp(4));
        return input;
    }

    private TextView label(String value) {
        TextView label = text(value, 15, true);
        label.setTextColor(Color.rgb(36, 44, 79));
        return label;
    }

    private TextView text(String value, int size, boolean bold) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(Color.rgb(19, 23, 34));
        if (bold) text.setTypeface(text.getTypeface(), android.graphics.Typeface.BOLD);
        return text;
    }

    private LinearLayout.LayoutParams spaced() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(16);
        return params;
    }

    private LinearLayout.LayoutParams fieldParams() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(56));
        params.topMargin = dp(6);
        return params;
    }

    private LinearLayout.LayoutParams buttonParams() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        params.topMargin = dp(12);
        return params;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static boolean same(String left, String right) {
        return normalize(left).equals(normalize(right));
    }

    private static String normalize(String value) {
        return Normalizer.normalize(String.valueOf(value), Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", " ")
                .trim();
    }

    private static class Choice implements Comparable<Choice> {
        final String label;
        final String searchable;
        final String mode;
        final String referenceId;
        final String line;
        final String title;
        final String subtitle;
        final double latitude;
        final double longitude;

        Choice(String label, String searchable, String mode, String referenceId, String line,
               String title, String subtitle, double latitude, double longitude) {
            this.label = label;
            this.searchable = normalize(searchable);
            this.mode = mode;
            this.referenceId = referenceId;
            this.line = line;
            this.title = title;
            this.subtitle = subtitle;
            this.latitude = latitude;
            this.longitude = longitude;
        }

        @Override
        public String toString() {
            return label;
        }

        @Override
        public int compareTo(Choice other) {
            return label.compareToIgnoreCase(other.label);
        }
    }

    private static final class RouteChoice extends Choice {
        RouteChoice(String label, String searchable, String referenceId, String line) {
            super(label, searchable, "bondi", referenceId, line,
                    "Línea " + line, "Colectivo", Double.NaN, Double.NaN);
        }
    }

    private static final class StopChoice extends Choice {
        final List<String> routeIds;

        StopChoice(String label, String searchable, String referenceId, String title,
                   double latitude, double longitude, List<String> routeIds) {
            super(label, searchable, "bondi", referenceId, "", title, "",
                    latitude, longitude);
            this.routeIds = routeIds;
        }
    }

    private static final class SearchAdapter<T extends Choice> extends ArrayAdapter<T> {
        private final List<T> all;
        private final List<T> visible = new ArrayList<>();

        SearchAdapter(Context context, List<? extends T> values) {
            super(context, android.R.layout.simple_dropdown_item_1line, new ArrayList<>());
            all = new ArrayList<>(values);
            visible.addAll(all);
            addAll(visible);
        }

        @Override
        public Filter getFilter() {
            return new Filter() {
                @Override
                protected FilterResults performFiltering(CharSequence constraint) {
                    String query = normalize(constraint == null ? "" : constraint.toString());
                    List<T> matches = new ArrayList<>();
                    for (T item : all) {
                        if (query.isEmpty() || item.searchable.contains(query)) {
                            matches.add(item);
                            if (matches.size() >= 80) break;
                        }
                    }
                    FilterResults results = new FilterResults();
                    results.values = matches;
                    results.count = matches.size();
                    return results;
                }

                @SuppressWarnings("unchecked")
                @Override
                protected void publishResults(CharSequence constraint, FilterResults results) {
                    clear();
                    if (results.values != null) addAll((List<T>) results.values);
                    notifyDataSetChanged();
                }
            };
        }
    }
}
