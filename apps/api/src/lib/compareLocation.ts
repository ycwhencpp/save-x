import type { CompareLocation } from "@quickiest/shared";

import { geocodeIndianPincode, normalizeIndianPincode } from "./geocodePincode.js";

export type ResolvedCompareLocation = CompareLocation & {
  lat: number;
  lng: number;
};

export const parseCoord = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return undefined;
    }
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
};

export const normalizeLocationInput = (raw: unknown): CompareLocation | undefined => {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const o = raw as Record<string, unknown>;
  const lat = parseCoord(o.lat);
  const lng = parseCoord(o.lng);
  const pincode =
    typeof o.pincode === "string" ? o.pincode.trim() || undefined : undefined;
  const city =
    typeof o.city === "string" ? o.city.trim() || undefined : undefined;
  if (
    lat === undefined &&
    lng === undefined &&
    pincode === undefined &&
    city === undefined
  ) {
    return undefined;
  }
  return { lat, lng, pincode, city };
};

/**
 * Normalize pincode to coordinates when needed (same rules as POST /api/price/compare).
 */
export async function resolveLocationForCompare(
  rawLocation: unknown
): Promise<
  | { ok: true; location: ResolvedCompareLocation }
  | { ok: false; status: number; error: string }
> {
  let location = normalizeLocationInput(rawLocation);
  if (!location) {
    return {
      ok: false,
      status: 400,
      error:
        "Add a delivery location: 6-digit Indian pincode (we geocode it) or latitude & longitude."
    };
  }

  const pinNorm = normalizeIndianPincode(location.pincode);
  const hasCoords =
    location.lat !== undefined &&
    location.lng !== undefined &&
    Number.isFinite(location.lat) &&
    Number.isFinite(location.lng);

  if (!hasCoords) {
    if (!pinNorm) {
      return {
        ok: false,
        status: 400,
        error:
          "Enter a 6-digit Indian pincode (server resolves coordinates) or provide latitude and longitude."
      };
    }
    const coords = await geocodeIndianPincode(pinNorm);
    if (!coords) {
      return {
        ok: false,
        status: 400,
        error:
          "Could not geocode that pincode. Check it, or enter latitude and longitude."
      };
    }
    location = {
      ...location,
      pincode: pinNorm,
      lat: coords.lat,
      lng: coords.lng
    };
  } else if (pinNorm) {
    location = { ...location, pincode: pinNorm };
  }

  const lat = location.lat!;
  const lng = location.lng!;
  return {
    ok: true,
    location: { ...location, lat, lng }
  };
}
