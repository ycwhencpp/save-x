import { geocodeIndianPincode, normalizeIndianPincode } from "./geocodePincode.js";
export const parseCoord = (value) => {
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
export const normalizeLocationInput = (raw) => {
    if (!raw || typeof raw !== "object") {
        return undefined;
    }
    const o = raw;
    const lat = parseCoord(o.lat);
    const lng = parseCoord(o.lng);
    const pincode = typeof o.pincode === "string" ? o.pincode.trim() || undefined : undefined;
    const city = typeof o.city === "string" ? o.city.trim() || undefined : undefined;
    if (lat === undefined &&
        lng === undefined &&
        pincode === undefined &&
        city === undefined) {
        return undefined;
    }
    return { lat, lng, pincode, city };
};
/**
 * Normalize pincode to coordinates when needed (same rules as POST /api/price/compare).
 */
export async function resolveLocationForCompare(rawLocation) {
    let location = normalizeLocationInput(rawLocation);
    if (!location) {
        return {
            ok: false,
            status: 400,
            error: "Add a delivery location: 6-digit Indian pincode (we geocode it) or latitude & longitude."
        };
    }
    const pinNorm = normalizeIndianPincode(location.pincode);
    const hasCoords = location.lat !== undefined &&
        location.lng !== undefined &&
        Number.isFinite(location.lat) &&
        Number.isFinite(location.lng);
    if (!hasCoords) {
        if (!pinNorm) {
            return {
                ok: false,
                status: 400,
                error: "Enter a 6-digit Indian pincode (server resolves coordinates) or provide latitude and longitude."
            };
        }
        const coords = await geocodeIndianPincode(pinNorm);
        if (!coords) {
            return {
                ok: false,
                status: 400,
                error: "Could not geocode that pincode. Check it, or enter latitude and longitude."
            };
        }
        location = {
            ...location,
            pincode: pinNorm,
            lat: coords.lat,
            lng: coords.lng
        };
    }
    else if (pinNorm) {
        location = { ...location, pincode: pinNorm };
    }
    const lat = location.lat;
    const lng = location.lng;
    return {
        ok: true,
        location: { ...location, lat, lng }
    };
}
