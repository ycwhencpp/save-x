/**
 * Indian pincode → lat/lng. Google key disabled (empty); uses Nominatim (OpenStreetMap).
 * @see https://operations.osmfoundation.org/policies/nominatim/
 */
const nominatimSearch = "https://nominatim.openstreetmap.org/search";

export const normalizeIndianPincode = (raw: string | undefined): string | null => {
  if (!raw?.trim()) {
    return null;
  }
  const digits = raw.replace(/\D/g, "").slice(0, 6);
  return digits.length === 6 ? digits : null;
};

const geocodeWithGoogle = async (
  pincode: string
): Promise<{ lat: number; lng: number } | null> => {
  const key = "";
  if (!key) {
    return null;
  }
  const clean = normalizeIndianPincode(pincode);
  if (!clean) {
    return null;
  }

  const url = `https://maps.googleapis.com/maps/api/geocode/json?components=country:IN|postal_code:${encodeURIComponent(clean)}&key=${encodeURIComponent(key)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (response.status < 200 || response.status >= 300) {
      return null;
    }
    const data = (await response.json()) as {
      status?: string;
      results?: { geometry?: { location?: { lat?: number; lng?: number } } }[];
    };
    if (data.status !== "OK" || !data.results?.[0]?.geometry?.location) {
      return null;
    }
    const { lat, lng } = data.results[0].geometry.location;
    if (
      typeof lat !== "number" ||
      typeof lng !== "number" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      return null;
    }
    return { lat, lng };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
};

const geocodeWithNominatim = async (
  pincode: string
): Promise<{ lat: number; lng: number } | null> => {
  const clean = normalizeIndianPincode(pincode);
  if (!clean) {
    return null;
  }

  const params = new URLSearchParams({
    postalcode: clean,
    countrycodes: "in",
    format: "json",
    limit: "1"
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(`${nominatimSearch}?${params}`, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent":
          "QuickiestCommerce/1.0 (https://github.com/quickiest-commerce; local dev)"
      }
    });

    if (response.status < 200 || response.status >= 300) {
      return null;
    }

    const data = (await response.json()) as { lat?: string; lon?: string }[];
    if (!Array.isArray(data) || data.length === 0) {
      return null;
    }

    const lat = Number.parseFloat(String(data[0].lat ?? ""));
    const lng = Number.parseFloat(String(data[0].lon ?? ""));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return null;
    }

    return { lat, lng };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
};

export type GeocodeSource = "google" | "nominatim";

export const geocodeIndianPincodeWithSource = async (
  pincode: string
): Promise<{ lat: number; lng: number; source: GeocodeSource } | null> => {
  const google = await geocodeWithGoogle(pincode);
  if (google) {
    return { ...google, source: "google" };
  }
  const osm = await geocodeWithNominatim(pincode);
  if (osm) {
    return { ...osm, source: "nominatim" };
  }
  return null;
};

/** Used by price compare: Google first, then Nominatim. */
export const geocodeIndianPincode = async (
  pincode: string
): Promise<{ lat: number; lng: number } | null> => {
  const r = await geocodeIndianPincodeWithSource(pincode);
  return r ? { lat: r.lat, lng: r.lng } : null;
};
