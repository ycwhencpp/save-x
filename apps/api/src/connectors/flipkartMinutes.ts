import { randomUUID } from "crypto";

import type { CartItem, CompareContext, PlatformPrice } from "@quickiest/shared";

import { fetchPriceForItemWithCacheAndLimit } from "./itemFetch.js";
import { pickBestCandidateWithAi } from "../lib/productAi.js";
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

const defaultApiBase = "https://2.rome.api.flipkart.com";

const flipkartCookie = "";
const flipkartPincode = 560017;
const flipkartSsid = "auidwasbww000000";
const flipkartSqid = "jcv63m6icw000000";
const flipkartNetworkSpeed = 9100;
const flipkartUserAgent =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const flipkartXUserAgent = `${flipkartUserAgent} FKUA/msite/0.0.3/msite/Mobile`;

type FlipkartPageBody = {
  pageUri: string;
  pageContext: {
    trackingContext: { context: Record<string, string> };
    networkSpeed: number;
  };
  requestContext: { type: string; ssid: string; sqid: string };
  locationContext: { pincode: number; changed: boolean };
};

const buildSearchPageUri = (query: string): string => {
  const q = query.trim();
  const enc = encodeURIComponent(q);
  const requestId = randomUUID();
  return `/hyperlocal/pr/search?q=${enc}&as=on&as-show=on&marketplace=HYPERLOCAL&sid=search.flipkart.com&as-pos=2&as-type=RECENT&as-searchtext=${enc}&requestId=${requestId}&suggestionId=${enc}&otracker=AS_Query_OrganicAutoSuggest_%7BPOSITION%7D_4_na_na_na&isSearchQuery=true`;
};

const buildPageBody = (
  pageUri: string,
  pincode: number,
  ssid: string,
  sqid: string,
  networkSpeed: number
): FlipkartPageBody => ({
  pageUri,
  pageContext: {
    trackingContext: { context: { eVar51: "config", eVar61: "search" } },
    networkSpeed
  },
  requestContext: { type: "BROWSE_PAGE", ssid, sqid },
  locationContext: { pincode, changed: false }
});

const extractPreviewPageUri = (data: unknown): string | null => {
  const resp = data as Record<string, unknown> | null;
  const pageMeta = (resp?.RESPONSE as Record<string, unknown> | undefined)
    ?.pageMeta as Record<string, unknown> | undefined;
  const ro = pageMeta?.redirectionObject as Record<string, unknown> | undefined;
  const url =
    (typeof ro?.url === "string" && ro.url) ||
    (typeof (ro?.redirectionAction as Record<string, unknown> | undefined)
      ?.url === "string"
      ? String((ro?.redirectionAction as Record<string, unknown>).url)
      : null);
  if (!url?.startsWith("http")) {
    return null;
  }
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
};

type ProductTitles = {
  superTitle?: string;
  title?: string;
  newTitle?: string;
  subtitle?: string;
};

type FlipkartCandidate = {
  name: string;
  price: number;
  imageUrl?: string;
};

const displayNameFromTitles = (titles: ProductTitles | undefined): string => {
  if (!titles) {
    return "";
  }
  const fromParts = [titles.superTitle, titles.title]
    .filter((x): x is string => typeof x === "string" && x.length > 0)
    .join(" ")
    .trim();
  if (fromParts) {
    return fromParts;
  }
  return typeof titles.newTitle === "string" ? titles.newTitle : "";
};

const resolveFlipkartImageUrl = (value: string): string | null => {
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
    return `https://www.flipkart.com${trimmed}`;
  }
  return null;
};

const pickImageFromUnknown = (value: unknown): string | undefined => {
  if (typeof value === "string") {
    return resolveFlipkartImageUrl(value) ?? undefined;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = pickImageFromUnknown(entry);
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  for (const key of ["url", "imageUrl", "image", "thumbnail", "path", "src"] as const) {
    const raw = record[key];
    if (typeof raw === "string") {
      const resolved = resolveFlipkartImageUrl(raw);
      if (resolved) {
        return resolved;
      }
    }
  }
  return undefined;
};

const imageFromFlipkartListing = (
  value: Record<string, unknown>
): string | undefined => {
  for (const key of [
    "imageUrl",
    "image",
    "thumbnail",
    "thumbnailUrl",
    "primaryImage",
    "productImage"
  ] as const) {
    const found = pickImageFromUnknown(value[key]);
    if (found) {
      return found;
    }
  }
  const media = value.media;
  if (media && typeof media === "object") {
    const mrec = media as Record<string, unknown>;
    for (const key of ["images", "imageInfo", "gallery", "thumbnails"] as const) {
      const found = pickImageFromUnknown(mrec[key]);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
};

const priceFromListing = (pricing: Record<string, unknown> | undefined): number | null => {
  if (!pricing) {
    return null;
  }
  const final = pricing.finalPrice as Record<string, unknown> | undefined;
  if (final && typeof final.value === "number" && final.value > 0) {
    return final.value;
  }
  const prices = pricing.prices;
  if (Array.isArray(prices)) {
    for (const p of prices) {
      if (p && typeof p === "object" && typeof (p as { value?: unknown }).value === "number") {
        const v = (p as { value: number }).value;
        if (v > 0) {
          return v;
        }
      }
    }
  }
  return null;
};

/**
 * Find best matching product from Flipkart search response.
 * Tries strict token match first, then falls back to scored cross-platform matching.
 */
export const matchProductInResponse = async (
  data: unknown,
  query: string
): Promise<FlipkartCandidate | null> => {
  const q = query.toLowerCase().trim();
  if (!q) {
    return null;
  }

  const slots = (data as { RESPONSE?: { slots?: unknown[] } })?.RESPONSE?.slots;
  if (!Array.isArray(slots)) {
    return null;
  }

  const candidates: FlipkartCandidate[] = [];

  for (const slot of slots) {
    const widget = (slot as { widget?: Record<string, unknown> })?.widget;
    if (widget?.type !== "PRODUCT_SUMMARY_EXTENDED") {
      continue;
    }
    const products = (widget.data as Record<string, unknown> | undefined)?.products;
    if (!Array.isArray(products)) {
      continue;
    }
    for (const p of products) {
      const value = (p as { productInfo?: { value?: Record<string, unknown> } })
        ?.productInfo?.value;
      if (!value) {
        continue;
      }
      const display = displayNameFromTitles(value.titles as ProductTitles);
      if (!display) continue;
      const pricing = value.pricing as Record<string, unknown> | undefined;
      const price = priceFromListing(pricing);
      if (price !== null) {
        const imageUrl = imageFromFlipkartListing(value);
        if (productNameMatchesSearchQuery(display, query)) {
          return { name: display, price, imageUrl };
        }
        candidates.push({ name: display, price, imageUrl });
      }
    }
  }

  // Fall back to scored matching across all candidates
  const best = await pickBestCandidateWithAi(
    candidates,
    query,
    CROSSPLATFORM_MATCH_THRESHOLD
  );
  return best;
};

const fetchFlipkartJson = async (
  apiBase: string,
  body: FlipkartPageBody,
  headers: Record<string, string>
): Promise<unknown> => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(`${apiBase}/api/4/page/fetch?cacheFirst=false`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        Accept: "*/*",
        "Content-Type": "application/json",
        Origin: "https://www.flipkart.com",
        Referer: "https://www.flipkart.com/",
        "flipkart_secure": "true",
        ...headers
      },
      body: JSON.stringify(body)
    });

    const raw = await response.text();
    if (response.status < 200 || response.status >= 300) {
      console.log("[flipkart_minutes] non-2xx", response.status, raw.slice(0, 200));
      throw new Error(`HTTP ${response.status}`);
    }
    if (!raw) {
      throw new Error("Empty response body");
    }
    return JSON.parse(raw) as unknown;
  } finally {
    clearTimeout(timeout);
  }
};

const pinFromLocation = (context: CompareContext): number | null => {
  const raw = context.location?.pincode?.replace(/\D/g, "") ?? "";
  if (!raw) {
    return null;
  }
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const fetchFlipkartMinutesPrice = async (
  item: CartItem,
  context: CompareContext
): Promise<PlatformPrice> => {
  const pincode = pinFromLocation(context) ?? flipkartPincode;
  const apiBase = defaultApiBase.replace(/\/$/, "");

  const headerExtras: Record<string, string> = {
    "User-Agent": flipkartUserAgent,
    "X-User-Agent": flipkartXUserAgent,
    Cookie: flipkartCookie
  };

  const searchTerm = smartSearchQuery(item.name);
  const searchUri = buildSearchPageUri(searchTerm);
  let body = buildPageBody(
    searchUri,
    pincode,
    flipkartSsid,
    flipkartSqid,
    flipkartNetworkSpeed
  );

  try {
    console.log("[flipkart_minutes] page/fetch q=", searchTerm.slice(0, 80), "…");
    let data = await fetchFlipkartJson(apiBase, body, headerExtras);
    let match = await matchProductInResponse(data, item.name);

    if (!match) {
      const previewUri = extractPreviewPageUri(data);
      if (previewUri) {
        console.log("[flipkart_minutes] follow preview", previewUri.slice(0, 80), "…");
        body = buildPageBody(
          previewUri,
          pincode,
          flipkartSsid,
          flipkartSqid,
          flipkartNetworkSpeed
        );
        data = await fetchFlipkartJson(apiBase, body, headerExtras);
        match = await matchProductInResponse(data, item.name);
      }
    }

    if (!match) {
      return {
        platform: "flipkart_minutes",
        available: false,
        price: null,
        currency,
        productName: item.name,
        reason:
          "No matching product in search results (check pincode / cookie / query)"
      };
    }

    const fkMqd = parseQuantity(match.name)?.display;
    return {
      platform: "flipkart_minutes",
      available: true,
      price: match.price * item.quantity,
      currency,
      productName: match.name,
      productImageUrl: match.imageUrl,
      matchedQuantity: fkMqd,
      quantityMismatchNote: buildQuantityMismatchNote(item.name, fkMqd)
    };
  } catch (error) {
    return {
      platform: "flipkart_minutes",
      available: false,
      price: null,
      currency,
      productName: item.name,
      reason:
        error instanceof Error ? error.message : "Flipkart Minutes request failed"
    };
  }
};

const flipkartFetchItem = (item: CartItem, ctx: CompareContext) =>
  fetchPriceForItemWithCacheAndLimit("flipkart_minutes", item, ctx, async () => {
    const result = await fetchFlipkartMinutesPrice(item, ctx);
    if (result.available && result.productName) {
      result.productUrl = buildSearchUrl("flipkart_minutes", smartSearchQuery(result.productName)) ?? undefined;
    }
    return result;
  });

export const flipkartMinutesConnector: PlatformConnector = {
  info: {
    id: "flipkart_minutes",
    label: "Flipkart Minutes",
    homepage: "https://www.flipkart.com"
  },
  fetchPriceForItem: flipkartFetchItem,
  fetchPrices: async (items: CartItem[], ctx: CompareContext) =>
    Promise.all(items.map((item) => flipkartFetchItem(item, ctx))),
  buildHandoffLink: (items: CartItem[]) => {
    const query = items[0]?.name?.trim();
    const url = query
      ? `https://www.flipkart.com/hyperlocal/pr/search?marketplace=HYPERLOCAL&q=${encodeURIComponent(query)}`
      : "https://www.flipkart.com";

    return {
      platform: "flipkart_minutes",
      url,
      method: query ? "deeplink" : "manual",
      note: query
        ? `Open Flipkart Minutes search for "${query}" and add other lines if needed.`
        : "Open Flipkart and add items manually."
    };
  }
};
