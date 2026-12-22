const EARTH_RADIUS = 6_371_000;
const TO_RADIANS = Math.PI / 180;
const FRAME_HALF_ANGLE = 32;
const AIM_HALF_ANGLE = 22;
const FRAME_DISTANCE = 450;
const MAX_POSITION_ERROR = 50;
const MAX_COMPASS_ERROR = 25;

function wrapHeading(value) {
  return ((value % 360) + 360) % 360;
}

function wrapAngle(value) {
  return wrapHeading(value + 180) - 180;
}

// The rear camera looks along -Z. Screen rotation around Z leaves that ray unchanged.
// https://www.w3.org/TR/orientation-event/#worked-example
export function headingFromEvent(event) {
  const { alpha, beta, gamma, absolute, type, webkitCompassHeading, webkitCompassAccuracy } = event ?? {};
  if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return null;

  const pitch = beta * TO_RADIANS;
  const roll = gamma * TO_RADIANS;
  const east = -Math.sin(roll);
  const north = Math.sin(pitch) * Math.cos(roll);
  if (Math.hypot(east, north) < 0.4) return null;

  const cameraOffset = Math.atan2(east, north) / TO_RADIANS;
  if ((absolute === true || type === 'deviceorientationabsolute') && Number.isFinite(alpha)) {
    return wrapHeading(cameraOffset - alpha);
  }

  // WebKit's compass points along the physical top of the device.
  // Its horizontal projection becomes unreliable when that edge points straight up.
  if (!Number.isFinite(webkitCompassHeading) || webkitCompassHeading < 0 || webkitCompassHeading > 360) return null;
  if (!Number.isFinite(webkitCompassAccuracy) || webkitCompassAccuracy < 0 || webkitCompassAccuracy > MAX_COMPASS_ERROR) return null;
  const topProjection = Math.cos(pitch);
  if (Math.abs(topProjection) < 0.08) return null;
  const topOffset = topProjection < 0 ? 180 : 0;
  return wrapHeading(webkitCompassHeading + cameraOffset - topOffset);
}

function validCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

function distanceAndBearing(fromLat, fromLon, toLat, toLon) {
  const lat1 = fromLat * TO_RADIANS;
  const lat2 = toLat * TO_RADIANS;
  const latDelta = lat2 - lat1;
  const lonDelta = wrapAngle(toLon - fromLon) * TO_RADIANS;
  const haversine = Math.sin(latDelta / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(lonDelta / 2) ** 2;
  const distance = 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(haversine)));
  const east = Math.sin(lonDelta) * Math.cos(lat2);
  const north = Math.cos(lat1) * Math.sin(lat2)
    - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lonDelta);
  const bearing = distance > 0 ? wrapHeading(Math.atan2(east, north) / TO_RADIANS) : null;
  return { distance, bearing };
}

export function cameraCandidates(items, { latitude, longitude, accuracy } = {}, heading) {
  if (!validCoordinates(latitude, longitude)) return [];

  const positionAccurate = Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= MAX_POSITION_ERROR;
  const hasHeading = positionAccurate && Number.isFinite(heading);
  const candidates = [];
  let target = null;
  let competitors = 0;

  for (const item of items) {
    const lat = item?.lat ?? item?.latitude;
    const lon = item?.lng ?? item?.longitude;
    if (!validCoordinates(lat, lon)) continue;

    const { distance, bearing } = distanceAndBearing(latitude, longitude, lat, lon);
    const angle = hasHeading && bearing !== null ? wrapAngle(bearing - heading) : null;
    const canPoint = angle !== null && distance > Math.max(accuracy, 5) && distance <= FRAME_DISTANCE;
    const offset = Math.abs(angle);
    const inFrame = canPoint && offset <= FRAME_HALF_ANGLE;
    const candidate = { item, distance, bearing, angle, inFrame, usable: false };
    candidates.push(candidate);

    if (angle === null || distance <= 5 || distance > FRAME_DISTANCE) continue;
    const positionAngleError = Math.asin(Math.min(1, accuracy / distance)) / TO_RADIANS;
    if (offset - positionAngleError <= AIM_HALF_ANGLE) competitors += 1;
    if (inFrame && offset + positionAngleError <= AIM_HALF_ANGLE) target = candidate;
  }

  if (target && competitors === 1) target.usable = true;
  return candidates.sort((a, b) => a.distance - b.distance);
}
