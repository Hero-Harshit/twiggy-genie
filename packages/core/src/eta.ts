const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Delivery ETA = dish prep_minutes + travel time derived from restaurant->user distance.
 * Assumes ~20 km/h urban delivery speed (3 min/km) + 4 min pickup/handoff buffer.
 */
export function computeDeliveryEtaMinutes(prepMinutes: number, distanceKm: number): number {
  const travelMinutes = Math.max(4, Math.min(45, Math.round(distanceKm * 3 + 4)));
  return Math.round(prepMinutes + travelMinutes);
}
