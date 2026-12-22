package com.alandaitch.anden;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Persistable widget payload. No searches or device coordinates are stored. */
public final class ArrivalWidgetSnapshot {
    public static final class Arrival {
        public final String destination;
        public final long arrivalAtMillis;
        public final boolean live;

        public Arrival(String destination, long arrivalAtMillis, boolean live) {
            this.destination = destination;
            this.arrivalAtMillis = arrivalAtMillis;
            this.live = live;
        }
    }

    public final List<Arrival> arrivals;
    public final long fetchedAtMillis;
    public final boolean scheduledOnly;

    public ArrivalWidgetSnapshot(List<Arrival> arrivals, long fetchedAtMillis, boolean scheduledOnly) {
        this.arrivals = Collections.unmodifiableList(new ArrayList<>(arrivals));
        this.fetchedAtMillis = fetchedAtMillis;
        this.scheduledOnly = scheduledOnly;
    }

    public String toJson() {
        JSONObject root = new JSONObject();
        JSONArray values = new JSONArray();
        try {
            root.put("fetchedAt", fetchedAtMillis);
            root.put("scheduledOnly", scheduledOnly);
            for (Arrival arrival : arrivals) {
                JSONObject value = new JSONObject();
                value.put("destination", arrival.destination);
                value.put("arrivalAt", arrival.arrivalAtMillis);
                value.put("live", arrival.live);
                values.put(value);
            }
            root.put("arrivals", values);
        } catch (JSONException ignored) {
            return "";
        }
        return root.toString();
    }

    public static ArrivalWidgetSnapshot fromJson(String raw) {
        if (raw == null || raw.isEmpty()) return null;
        try {
            JSONObject root = new JSONObject(raw);
            JSONArray values = root.optJSONArray("arrivals");
            List<Arrival> arrivals = new ArrayList<>();
            if (values != null) {
                for (int index = 0; index < values.length(); index++) {
                    JSONObject value = values.getJSONObject(index);
                    arrivals.add(new Arrival(
                            value.optString("destination", ""),
                            value.optLong("arrivalAt", 0L),
                            value.optBoolean("live", false)));
                }
            }
            return new ArrivalWidgetSnapshot(
                    arrivals,
                    root.optLong("fetchedAt", 0L),
                    root.optBoolean("scheduledOnly", false));
        } catch (JSONException error) {
            return null;
        }
    }
}
