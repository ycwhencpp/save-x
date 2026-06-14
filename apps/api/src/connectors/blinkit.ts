import type { CartItem, CompareContext, PlatformPrice } from "@quickiest/shared";

import { http1WithCurlFallback } from "../lib/curlHttp.js";
import { pickBestCandidateWithAi } from "../lib/productAi.js";
import { fetchPriceForItemWithCacheAndLimit } from "./itemFetch.js";
import type { PlatformConnector } from "./types.js";
import {
  buildQuantityMismatchNote,
  buildSearchUrl,
  CROSSPLATFORM_MATCH_THRESHOLD,
  parseQuantity,
  productNameMatchesSearchQuery,
  smartSearchQuery
} from "./utils.js";

const currency = "INR";

const searchBaseUrl = "https://blinkit.com/v1/layout/search";

const defaultUserAgent =
  "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36";

/** Default `-b` cookie; override with `BLINKIT_COOKIE` in `apps/api/.env` when Cloudflare rotates. */
const blinkitCookieDefault =
  "gr_1_deviceId=16bb8ec6-fbe4-4d15-b8f5-7338ce39b9c3; city=Dallas; gr_1_lat=12.955105999999999; gr_1_lon=77.6593211; gr_1_locality=Bengaluru; gr_1_landmark=Bengaluru%2C%20Karnataka%20560017%2C%20India; __cf_bm=4uMvTpDuu2eEREVPx8okL8SHlsSCIlGLpaRCxeaMShM-1776589602-1.0.1.1-mH3o_y8K.xtH49kcV2uJSswKeSHkoMw5GDNzkN5uyaoeEhn5DWl5MZFeIpiZeFT8HCrPdG1bVe3uT7gQDzT1bBgUFmB_GAXa9QWiDmrqTBY; _cfuvid=RPWqKKP5SAChL0OZ4nvYm3e3z389_y0SKWoq8Bp3wxo-1776589607662-0.0.1.1-604800000";

const blinkitAuthKeyDefault =
  "c761ec3633c22afad934fb17a66385c1c06c5472b4898b866b7306186d0bb477";
const blinkitDeviceIdDefault = "9740169a532cc3ef";
const blinkitSessionUuidDefault = "312e3cdf-52a1-475f-b937-a9cb8db064ba";

const blinkitCookie = () =>
  process.env.BLINKIT_COOKIE?.trim() || blinkitCookieDefault;
const blinkitAuthKey = () =>
  process.env.BLINKIT_AUTH_KEY?.trim() || blinkitAuthKeyDefault;
const blinkitDeviceId = () =>
  process.env.BLINKIT_DEVICE_ID?.trim() || blinkitDeviceIdDefault;
const blinkitSessionUuid = () =>
  process.env.BLINKIT_SESSION_UUID?.trim() || blinkitSessionUuidDefault;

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

type BlinkitCandidate = {
  name: string;
  price: number;
  imageUrl?: string;
};

const imageKeys = [
  "imageUrl",
  "image_url",
  "image",
  "thumbnail",
  "thumbnailUrl",
  "primaryImage",
  "mediaUrl"
] as const;

const resolveBlinkitImageUrl = (value: string): string | null => {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  if (trimmed.startsWith("//")) {
    return `https:${trimmed}`;
  }
  if (trimmed.startsWith("/")) {
    return `https://blinkit.com${trimmed}`;
  }
  return null;
};

const pickImageFromValue = (value: unknown): string | undefined => {
  if (typeof value === "string") {
    return resolveBlinkitImageUrl(value) ?? undefined;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = pickImageFromValue(entry);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  if (!isRecord(value)) {
    return undefined;
  }
  for (const key of ["url", "imageUrl", "image", "thumbnail"] as const) {
    const raw = value[key];
    if (typeof raw === "string") {
      const resolved = resolveBlinkitImageUrl(raw);
      if (resolved) {
        return resolved;
      }
    }
  }
  return undefined;
};

const extractImageUrl = (r: Record<string, unknown>): string | undefined => {
  for (const key of imageKeys) {
    const found = pickImageFromValue(r[key]);
    if (found) {
      return found;
    }
  }
  return undefined;
};

/** Try to extract a priced product from a record (strict: all tokens must match). */
const extractProductMatch = (
  r: Record<string, unknown>,
  query: string
): BlinkitCandidate | null => {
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

  return { name, price, imageUrl: extractImageUrl(r) };
};

/** Collect a priced candidate from a record if it has name + price. */
const extractCandidate = (r: Record<string, unknown>): BlinkitCandidate | null => {
  const name = pickName(r);
  if (!name) return null;
  const price = coercePrice(r);
  if (price === null) return null;
  return { name, price, imageUrl: extractImageUrl(r) };
};

/** Walk the JSON tree and collect ALL priced candidates (up to `max`). */
const collectBlinkitCandidates = (
  node: unknown,
  out: BlinkitCandidate[],
  max: number,
  depth = 0
): void => {
  if (depth > 14 || node === null || node === undefined || out.length >= max) {
    return;
  }

  if (isRecord(node)) {
    const hit = extractCandidate(node);
    if (hit) {
      out.push(hit);
    }
    for (const value of Object.values(node)) {
      collectBlinkitCandidates(value, out, max, depth + 1);
    }
  } else if (Array.isArray(node)) {
    for (const entry of node) {
      collectBlinkitCandidates(entry, out, max, depth + 1);
    }
  }
};

/**
 * Find the best matching product from Blinkit search response.
 * First tries strict token matching; falls back to scored cross-platform matching
 * across all candidates.
 */
export const walkForBlinkitProduct = async (
  node: unknown,
  query: string
): Promise<BlinkitCandidate | null> => {
  const candidates: BlinkitCandidate[] = [];
  collectBlinkitCandidates(node, candidates, 30);

  if (candidates.length === 0) return null;

  // Try strict match first (backward compat)
  for (const c of candidates) {
    if (productNameMatchesSearchQuery(c.name, query)) {
      return c;
    }
  }

  // Fall back to scored matching
  const best = await pickBestCandidateWithAi(
    candidates,
    query,
    CROSSPLATFORM_MATCH_THRESHOLD
  );

  return best;
};

/**
 * Headers aligned with Blinkit `POST /v1/layout/search` (empty JSON body) browser curl:
 * `auth_key`, `device_id`, `lat`, `lon`, `session_uuid`, `cookie`, plus `user-agent` for Cloudflare.
 */
const buildBlinkitSearchHeaders = (
  lat: number,
  lng: number,
  deviceId: string,
  sessionId: string
): Record<string, string> => ({
  accept: "*/*",
  "content-type": "application/json",
  "user-agent": defaultUserAgent,
  auth_key: blinkitAuthKey(),
  device_id: deviceId,
  lat: String(lat),
  lon: String(lng),
  session_uuid: sessionId,
  cookie: blinkitCookie()
});

/**
 * POST `https://blinkit.com/v1/layout/search?...` with empty body.
 * `actual_query` and `q` are both set to the same searched value (cart line name).
 * Count fields are first-page placeholders (Blinkit tolerates small integers for new searches).
 */
const buildBlinkitLayoutSearchUrl = (searchedValue: string): string => {
  const term = searchedValue.trim();
  const params = new URLSearchParams({
    offset: "0",
    limit: "12",
    actual_query: term,
    q: term,
    search_count: "1",
    search_method: "basic",
    search_type: "auto_suggest",
    page_index: "0",
    total_entities_processed: "1",
    total_pagination_items: "1"
  });
  return `${searchBaseUrl}?${params.toString()}`;
};

const fetchBlinkitSearch = async (
  searchedValue: string,
  lat: number,
  lng: number,
  deviceId: string,
  sessionId: string
): Promise<unknown> => {
  const url = buildBlinkitLayoutSearchUrl(searchedValue);
  const headers = buildBlinkitSearchHeaders(lat, lng, deviceId, sessionId);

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
    const searched = smartSearchQuery(item.name);
    console.log("[blinkit] layout/search actual_query & q=", searched.slice(0, 80));
    const data = await fetchBlinkitSearch(searched, lat, lng, deviceId, sessionId);
    const match = await walkForBlinkitProduct(data, item.name);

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

    const blinkMqd = parseQuantity(match.name)?.display;
    return {
      platform: "blinkit",
      available: true,
      price: match.price * item.quantity,
      currency,
      productName: match.name,
      productImageUrl: match.imageUrl,
      matchedQuantity: blinkMqd,
      quantityMismatchNote: buildQuantityMismatchNote(item.name, blinkMqd)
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

const blinkitFetchItem = (item: CartItem, context: CompareContext) =>
  fetchPriceForItemWithCacheAndLimit("blinkit", item, context, async () => {
    const result = await fetchBlinkitPrice(
      item,
      context.location!.lat!,
      context.location!.lng!,
      context.clientDeviceId?.trim() || blinkitDeviceId(),
      blinkitSessionUuid()
    );
    if (result.available && result.productName) {
      result.productUrl = buildSearchUrl("blinkit", smartSearchQuery(result.productName)) ?? undefined;
    }
    return result;
  });

export const blinkitConnector: PlatformConnector = {
  info: {
    id: "blinkit",
    label: "Blinkit",
    homepage: "https://blinkit.com"
  },
  fetchPriceForItem: async (item, context) => {
    const lat = context.location?.lat;
    const lng = context.location?.lng;
    if (
      lat === undefined ||
      lng === undefined ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      return {
        platform: "blinkit",
        available: false,
        price: null,
        currency,
        productName: item.name,
        reason: "Blinkit requires latitude and longitude coordinates"
      };
    }
    return blinkitFetchItem(item, context);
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

    return Promise.all(
      items.map((item) => blinkitConnector.fetchPriceForItem(item, context))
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
