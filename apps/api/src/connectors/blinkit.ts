import type { CartItem, CompareContext, PlatformPrice } from "@quickiest/shared";

import { http1WithCurlFallback } from "../lib/curlHttp.js";
import type { PlatformConnector } from "./types.js";
import { buildSearchUrl, productNameMatchesSearchQuery } from "./utils.js";

const currency = "INR";

const searchBaseUrl = "https://blinkit.com/v1/layout/search";

const defaultUserAgent =
  "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36";

/** Full `-b` cookie from a working Blinkit curl (Cloudflare + session). Replace when expired. */
const blinkitCookie =
  "gr_1_deviceId=16bb8ec6-fbe4-4d15-b8f5-7338ce39b9c3; city=Dallas; gr_1_lat=12.955105999999999; gr_1_lon=77.6593211; gr_1_locality=Bengaluru; gr_1_landmark=Bengaluru%2C%20Karnataka%20560017%2C%20India; __cf_bm=4uMvTpDuu2eEREVPx8okL8SHlsSCIlGLpaRCxeaMShM-1776589602-1.0.1.1-mH3o_y8K.xtH49kcV2uJSswKeSHkoMw5GDNzkN5uyaoeEhn5DWl5MZFeIpiZeFT8HCrPdG1bVe3uT7gQDzT1bBgUFmB_GAXa9QWiDmrqTBY; _cfuvid=RPWqKKP5SAChL0OZ4nvYm3e3z389_y0SKWoq8Bp3wxo-1776589607662-0.0.1.1-604800000";

const blinkitAuthKey =
  "c761ec3633c22afad934fb17a66385c1c06c5472b4898b866b7306186d0bb477";
const blinkitDeviceId = "9740169a532cc3ef";
const blinkitSessionUuid = "312e3cdf-52a1-475f-b937-a9cb8db064ba";

const nameKeys = ["name", "title", "productName", "displayName", "product_name"] as const;
const priceKeys = [
  "price",
  "selling_price",
  "sellingPrice",
  "discounted_price",
  "discountedPrice",
  "offer_price",
  "offerPrice",
  "mrp"
] as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const normalizeRupee = (n: number): number =>
  n > 1_000 && Number.isInteger(n) ? n / 100 : n;

const coercePrice = (r: Record<string, unknown>): number | null => {
  for (const key of priceKeys) {
    const v = r[key];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      return normalizeRupee(v);
    }
    if (typeof v === "string") {
      const parsed = Number.parseFloat(v.replace(/[₹,]/g, "").trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return normalizeRupee(parsed);
      }
    }
  }
  return null;
};

const pickName = (r: Record<string, unknown>): string | null => {
  for (const key of nameKeys) {
    const v = r[key];
    if (typeof v === "string" && v.trim().length > 0) {
      return v.trim();
    }
  }
  return null;
};

const extractProductMatch = (
  r: Record<string, unknown>,
  query: string
): { name: string; price: number } | null => {
  const q = query.toLowerCase().trim();
  if (!q) {
    return null;
  }

  const name = pickName(r);
  if (!name || !productNameMatchesSearchQuery(name, query)) {
    return null;
  }

  const price = coercePrice(r);
  if (price === null) {
    return null;
  }

  return { name, price };
};

const walkForBlinkitProduct = (
  node: unknown,
  query: string,
  depth = 0
): { name: string; price: number } | null => {
  if (depth > 14 || node === null || node === undefined) {
    return null;
  }

  if (isRecord(node)) {
    const hit = extractProductMatch(node, query);
    if (hit) {
      return hit;
    }
    for (const value of Object.values(node)) {
      const found = walkForBlinkitProduct(value, query, depth + 1);
      if (found) {
        return found;
      }
    }
  } else if (Array.isArray(node)) {
    for (const entry of node) {
      const found = walkForBlinkitProduct(entry, query, depth + 1);
      if (found) {
        return found;
      }
    }
  }

  return null;
};

const buildSearchHeaders = (
  lat: number,
  lng: number,
  deviceId: string,
  sessionId: string,
  query: string
): Record<string, string> => {
  const q = encodeURIComponent(query.trim());
  const headers: Record<string, string> = {
    accept: "*/*",
    "accept-language": "en-GB,en;q=0.8",
    "content-type": "application/json",
    origin: "https://blinkit.com",
    referer: `https://blinkit.com/s/?q=${q}`,
    "user-agent": defaultUserAgent,
    access_token: "null",
    app_client: "consumer_web",
    app_version: "1010101010",
    auth_key: blinkitAuthKey,
    device_id: deviceId,
    lat: String(lat),
    lon: String(lng),
    session_uuid: sessionId,
    web_app_version: "1008010016",
    rn_bundle_version: "1009003012",
    cookie: blinkitCookie
  };

  return headers;
};

/**
 * POST /v1/layout/search — query string carries the "payload" (empty body).
 * First page: offset=0, page_index=0. Pagination adds last_snippet_type / last_widget_type (optional).
 * @see Blinkit web: offset/limit/actual_query/q/search_count/search_method/search_type/total_* params
 */
const buildBlinkitSearchUrl = (query: string): string => {
  const q = query.trim();
  const params = new URLSearchParams({
    offset: "0",
    limit: "12",
    actual_query: q,
    q,
    search_count: "83",
    search_method: "basic",
    search_type: "auto_suggest",
    page_index: "0",
    total_entities_processed: "1",
    total_pagination_items: "83"
  });
  return `${searchBaseUrl}?${params.toString()}`;
};

const fetchBlinkitSearch = async (
  query: string,
  lat: number,
  lng: number,
  deviceId: string,
  sessionId: string
): Promise<unknown> => {
  const url = buildBlinkitSearchUrl(query);
  const headers = buildSearchHeaders(lat, lng, deviceId, sessionId, query);

  const { statusCode, body: raw } = await http1WithCurlFallback({
    url,
    method: "POST",
    headers,
    body: "",
    timeoutMs: 15_000,
    logLabel: "blinkit"
  });
  if (statusCode < 200 || statusCode >= 300) {
    console.log("[blinkit] non-2xx", statusCode, raw.slice(0, 200));
    throw new Error(`HTTP ${statusCode}`);
  }
  return JSON.parse(raw) as unknown;
};

const fetchBlinkitPrice = async (
  item: CartItem,
  lat: number,
  lng: number,
  deviceId: string,
  sessionId: string
): Promise<PlatformPrice> => {
  try {
    console.log("[blinkit] search", item.name.slice(0, 40));
    const data = await fetchBlinkitSearch(item.name, lat, lng, deviceId, sessionId);
    const match = walkForBlinkitProduct(data, item.name);

    if (!match) {
      return {
        platform: "blinkit",
        available: false,
        price: null,
        currency,
        productName: item.name,
        reason: "No matching product found in search results"
      };
    }

    return {
      platform: "blinkit",
      available: true,
      price: match.price * item.quantity,
      currency,
      productName: match.name
    };
  } catch (error) {
    return {
      platform: "blinkit",
      available: false,
      price: null,
      currency,
      productName: item.name,
      reason: error instanceof Error ? error.message : "Blinkit request failed"
    };
  }
};

const unavailableAll = (items: CartItem[], reason: string): PlatformPrice[] =>
  items.map((item) => ({
    platform: "blinkit",
    available: false,
    price: null,
    currency,
    productName: item.name,
    reason
  }));

export const blinkitConnector: PlatformConnector = {
  info: {
    id: "blinkit",
    label: "Blinkit",
    homepage: "https://blinkit.com"
  },
  fetchPrices: async (items: CartItem[], context: CompareContext) => {
    const lat = context.location?.lat;
    const lng = context.location?.lng;

    if (
      lat === undefined ||
      lng === undefined ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      return unavailableAll(
        items,
        "Blinkit requires latitude and longitude coordinates"
      );
    }

    const deviceId = context.clientDeviceId?.trim() || blinkitDeviceId;

    const sessionId = blinkitSessionUuid;

    return Promise.all(
      items.map((item) =>
        fetchBlinkitPrice(item, lat, lng, deviceId, sessionId)
      )
    );
  },
  buildHandoffLink: (items: CartItem[]) => {
    const query = items[0]?.name;
    const search = query ? buildSearchUrl("blinkit", query) : null;

    return {
      platform: "blinkit",
      url: search ?? "https://blinkit.com",
      method: search ? "deeplink" : "manual",
      note: search
        ? `Search Blinkit for "${query}" then add remaining items.`
        : "Open Blinkit and add items manually."
    };
  }
};
