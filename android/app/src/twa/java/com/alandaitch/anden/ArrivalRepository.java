package com.alandaitch.anden;

import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.text.Normalizer;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Loads arrivals without transmitting analytics or configuration events. */
final class ArrivalRepository {
    private static final String BASE = "https://anden.app/";
    private static final String SOFSE_BASE = "https://api-servicios.sofse.gob.ar/v1/arribos/estacion/";
    private static final long MEMORY_CACHE_MILLIS = 55_000L;
    private static final Map<String, ArrivalWidgetSnapshot> MEMORY_CACHE = new HashMap<>();
    private final HttpJsonClient client;

    ArrivalRepository() {
        this(new HttpJsonClient());
    }

    ArrivalRepository(HttpJsonClient client) {
        this.client = client;
    }

    synchronized ArrivalWidgetSnapshot load(ArrivalWidgetConfig config, long now)
            throws IOException, JSONException {
        ArrivalWidgetSnapshot cached = MEMORY_CACHE.get(config.sourceKey());
        if (cached != null && now - cached.fetchedAtMillis < MEMORY_CACHE_MILLIS) return cached;
        ArrivalWidgetSnapshot loaded;
        switch (config.mode) {
            case "tren":
                loaded = loadTrain(config, now);
                break;
            case "subte":
                loaded = loadSubway(config, now);
                break;
            case "bondi":
                loaded = loadBus(config, now);
                break;
            default:
                throw new IOException("Unsupported widget mode");
        }
        MEMORY_CACHE.put(config.sourceKey(), loaded);
        return loaded;
    }

    private ArrivalWidgetSnapshot loadTrain(ArrivalWidgetConfig config, long now)
            throws IOException, JSONException {
        if (config.referenceId.startsWith("urquiza:")) return loadUrquiza(config, now);
        if (config.referenceId.startsWith("belgrano-norte:")) return loadBelgranoNorte(config, now);

        JSONObject root = client.get(SOFSE_BASE
                + Uri.encode(config.referenceId) + "?cantidad=12");
        long observedAt = normalizeEpoch(root.optLong("timestamp", now), now);
        JSONArray results = root.optJSONArray("results");
        List<ArrivalWidgetSnapshot.Arrival> arrivals = new ArrayList<>();
        boolean hasLive = false;
        if (results != null) {
            for (int index = 0; index < results.length(); index++) {
                JSONObject result = results.optJSONObject(index);
                JSONObject stop = result == null ? null : result.optJSONObject("arribo");
                JSONObject service = result == null ? null : result.optJSONObject("servicio");
                if (stop == null || service == null || !stop.has("segundos")) continue;
                long arrivalAt = observedAt + Math.max(0L, stop.optLong("segundos")) * 1_000L;
                boolean live = trainIsLive(stop, service);
                hasLive |= live;
                arrivals.add(new ArrivalWidgetSnapshot.Arrival(
                        trainDestination(service), arrivalAt, live));
            }
        }
        return new ArrivalWidgetSnapshot(arrivals, now, !hasLive);
    }

    private ArrivalWidgetSnapshot loadSubway(ArrivalWidgetConfig config, long now)
            throws IOException, JSONException {
        JSONObject root = client.get(BASE + "api/ba?ep=subte");
        JSONArray entities = root.optJSONArray("Entity");
        List<ArrivalWidgetSnapshot.Arrival> arrivals = new ArrayList<>();
        if (entities != null) {
            for (int index = 0; index < entities.length(); index++) {
                JSONObject entity = entities.optJSONObject(index);
                JSONObject line = entity == null ? null : entity.optJSONObject("Linea");
                if (line == null || !same(line.optString("Route_Id"), config.line)) continue;
                JSONArray stations = line.optJSONArray("Estaciones");
                if (stations == null || stations.length() == 0) continue;
                JSONObject target = null;
                for (int stationIndex = 0; stationIndex < stations.length(); stationIndex++) {
                    JSONObject station = stations.optJSONObject(stationIndex);
                    if (station != null && same(station.optString("stop_name"), config.title)) {
                        target = station;
                        break;
                    }
                }
                JSONObject arrival = target == null ? null : target.optJSONObject("arrival");
                long epochSeconds = arrival == null ? 0L : arrival.optLong("time", 0L);
                if (epochSeconds <= 0L) continue;
                JSONObject destination = stations.optJSONObject(stations.length() - 1);
                arrivals.add(new ArrivalWidgetSnapshot.Arrival(
                        destination == null ? "" : destination.optString("stop_name"),
                        epochSeconds * 1_000L,
                        true));
            }
        }
        return new ArrivalWidgetSnapshot(arrivals, now, false);
    }

    private ArrivalWidgetSnapshot loadBus(ArrivalWidgetConfig config, long now)
            throws IOException, JSONException {
        JSONObject root = client.get(BASE + "api/oba-arrivals?ids="
                + Uri.encode(config.referenceId));
        JSONArray entries = root.optJSONArray("entries");
        JSONObject entry = entries == null ? null : entries.optJSONObject(0);
        JSONArray values = entry == null ? null : entry.optJSONArray("arrivalsAndDepartures");
        List<ArrivalWidgetSnapshot.Arrival> arrivals = new ArrayList<>();
        if (values != null) {
            for (int index = 0; index < values.length(); index++) {
                JSONObject value = values.optJSONObject(index);
                if (value == null || !value.optBoolean("predicted", false)) continue;
                if (!sameBusLine(value.optString("routeShortName"), config.line)) continue;
                long arrivalAt = value.optLong("predictedArrivalTime", 0L);
                if (arrivalAt <= 0L) continue;
                arrivals.add(new ArrivalWidgetSnapshot.Arrival(
                        value.optString("tripHeadsign", ""), arrivalAt, true));
            }
        }
        return new ArrivalWidgetSnapshot(arrivals, now, false);
    }

    private ArrivalWidgetSnapshot loadBelgranoNorte(ArrivalWidgetConfig config, long now)
            throws IOException, JSONException {
        JSONObject root = client.get(BASE + "api/belgrano-norte?station="
                + Uri.encode(config.referenceId));
        JSONArray values = root.optJSONArray("arrivals");
        List<ArrivalWidgetSnapshot.Arrival> arrivals = new ArrayList<>();
        if (values != null) {
            for (int index = 0; index < values.length(); index++) {
                JSONObject value = values.optJSONObject(index);
                if (value == null) continue;
                arrivals.add(new ArrivalWidgetSnapshot.Arrival(
                        value.optString("destination", ""),
                        now + Math.max(0L, value.optLong("seconds", 0L)) * 1_000L,
                        false));
            }
        }
        return new ArrivalWidgetSnapshot(arrivals, now, true);
    }

    private ArrivalWidgetSnapshot loadUrquiza(ArrivalWidgetConfig config, long now)
            throws IOException, JSONException {
        JSONObject root = client.get(BASE + "api/urquiza-schedule");
        ZoneId zone = ZoneId.of(root.optString("timezone", "America/Argentina/Buenos_Aires"));
        ZonedDateTime current = Instant.ofEpochMilli(now).atZone(zone);
        JSONObject schedules = root.optJSONObject("schedules");
        JSONArray holidays = root.optJSONArray("nationalHolidays");
        List<ArrivalWidgetSnapshot.Arrival> arrivals = new ArrayList<>();
        for (int delta = -1; delta <= 0; delta++) {
            LocalDate serviceDate = current.toLocalDate().plusDays(delta);
            String dayType = urquizaDayType(serviceDate, holidays);
            JSONObject day = schedules == null ? null : schedules.optJSONObject(dayType);
            JSONObject station = day == null ? null : day.optJSONObject(config.referenceId);
            if (station == null) continue;
            addScheduledTimes(arrivals, station.optJSONArray("toGeneralLemos"),
                    "General Lemos", serviceDate, zone, now);
            addScheduledTimes(arrivals, station.optJSONArray("toFedericoLacroze"),
                    "Federico Lacroze", serviceDate, zone, now);
        }
        return new ArrivalWidgetSnapshot(arrivals, now, true);
    }

    private static void addScheduledTimes(
            List<ArrivalWidgetSnapshot.Arrival> output,
            JSONArray values,
            String destination,
            LocalDate serviceDate,
            ZoneId zone,
            long now) {
        if (values == null) return;
        for (int index = 0; index < values.length(); index++) {
            long elapsedMinutes = values.optLong(index, -1L);
            if (elapsedMinutes < 0L) continue;
            long arrivalAt = serviceDate.atStartOfDay(zone).plusMinutes(elapsedMinutes)
                    .toInstant().toEpochMilli();
            if (arrivalAt >= now - ArrivalTimePolicy.NOW_GRACE_MILLIS) {
                output.add(new ArrivalWidgetSnapshot.Arrival(destination, arrivalAt, false));
            }
        }
    }

    private static String urquizaDayType(LocalDate date, JSONArray holidays) {
        String day = date.toString();
        if (holidays != null) {
            for (int index = 0; index < holidays.length(); index++) {
                if (day.equals(holidays.optString(index))) return "sundayHoliday";
            }
        }
        DayOfWeek weekday = date.getDayOfWeek();
        if (weekday == DayOfWeek.SUNDAY) return "sundayHoliday";
        if (weekday == DayOfWeek.SATURDAY) return "saturday";
        return "weekday";
    }

    private static long normalizeEpoch(long value, long fallback) {
        if (value <= 0L) return fallback;
        return value < 10_000_000_000L ? value * 1_000L : value;
    }

    private static boolean trainIsLive(JSONObject stop, JSONObject service) {
        JSONObject arrival = stop.optJSONObject("llegada");
        JSONObject departure = stop.optJSONObject("salida");
        return service.optJSONObject("location") != null
                || (arrival != null && arrival.has("estimada"))
                || (departure != null && departure.has("estimada"));
    }

    private static String trainDestination(JSONObject service) {
        JSONObject to = service.optJSONObject("hasta");
        JSONObject station = to == null ? null : to.optJSONObject("estacion");
        if (station != null && !station.optString("nombre").isEmpty()) {
            return station.optString("nombre");
        }
        JSONObject branch = service.optJSONObject("ramal");
        int direction = service.optInt("sentido", 1);
        JSONObject terminal = branch == null ? null
                : branch.optJSONObject(direction == 2 ? "cabeceraInicial" : "cabeceraFinal");
        return terminal == null ? "" : terminal.optString("nombre", "");
    }

    private static boolean same(String left, String right) {
        return normalize(left).equals(normalize(right));
    }

    private static boolean sameBusLine(String left, String right) {
        String a = normalize(left).replace(" ", "");
        String b = normalize(right).replace(" ", "");
        return a.equals(b);
    }

    private static String normalize(String value) {
        return Normalizer.normalize(String.valueOf(value), Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .trim()
                .toLowerCase(Locale.ROOT);
    }
}
