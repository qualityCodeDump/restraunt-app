import type { RestaurantLocation } from './models';

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function isValidCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Computes straight-line distance in kilometres using the Haversine formula
 * (docs/workflows.md D4 — client-side enforcement for Spark demo; server-side
 * enforcement moves to a Cloud Function on Blaze).
 */
export function haversineDistanceKm(
  from: RestaurantLocation,
  to: RestaurantLocation
): number {
  if (!isValidCoordinates(from.lat, from.lng) || !isValidCoordinates(to.lat, to.lng)) {
    throw new Error('Invalid latitude or longitude coordinates.');
  }

  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);

  const a =
    sinHalfLat * sinHalfLat +
    Math.cos(lat1) * Math.cos(lat2) * sinHalfLng * sinHalfLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export interface RadiusCheckResult {
  validCoords: boolean;
  distanceKm: number | null;
  radiusKm: number;
  withinRadius: boolean;
}

export function checkDeliveryRadius(
  restaurantLocation: RestaurantLocation,
  deliveryLocation: RestaurantLocation,
  deliveryRadiusKm: number
): RadiusCheckResult {
  const safeRadius = Number.isFinite(deliveryRadiusKm) && deliveryRadiusKm > 0 ? deliveryRadiusKm : 0;
  if (
    !isValidCoordinates(restaurantLocation.lat, restaurantLocation.lng) ||
    !isValidCoordinates(deliveryLocation.lat, deliveryLocation.lng)
  ) {
    return {
      validCoords: false,
      distanceKm: null,
      radiusKm: safeRadius,
      withinRadius: false,
    };
  }

  const distanceKm = haversineDistanceKm(restaurantLocation, deliveryLocation);
  return {
    validCoords: true,
    distanceKm,
    radiusKm: safeRadius,
    withinRadius: distanceKm <= safeRadius,
  };
}
