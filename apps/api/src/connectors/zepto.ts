import { randomUUID } from "crypto";

import type {
  CartItem,
  CompareContext,
  PlatformPrice,
  ZeptoSearchProduct
} from "@quickiest/shared";

import { http1WithCurlFallback } from "../lib/curlHttp.js";
import { ZEPTO_TYPED_SEARCH_INTENT_ID } from "../lib/zeptoAutocomplete.js";
import {
  assertZeptoPdpPath,
  fetchZeptoPdpHtml,
  parseZeptoPdpHtmlPrices,
  zeptoSeoSlugFromName
} from "../lib/zeptoPdp.js";
import {
  buildZeptoLmsGetPageHeaders,
  buildZeptoSearchHeadersBase,
  getZeptoEnv,
  zeptoFallbackStores,
  type ZeptoResolvedStores
} from "../lib/zeptoEnv.js";
import { fetchPriceForItemWithCacheAndLimit } from "./itemFetch.js";
import type { PlatformConnector } from "./types.js";
import {
  buildQuantityMismatchNote,
  buildSearchUrl,
  parseQuantity,
  productNameMatchesSearchQuery,
  scoreCatalogNameVsCartLine,
  smartSearchQuery,
  stripCartLineMarketingSuffix
} from "./utils.js";

const currency = "INR";

/** Zepto BFF search (v3). */
const searchUrl =
  "https://bff-gateway.zepto.com/user-search-service/api/v3/search";
const lmsGetPageUrl = "https://bff-gateway.zepto.com/lms/api/v2/get_page";

const nameKeys = ["name", "title", "productName", "displayName"] as const;
const priceKeys = [
  "discountedSellingPrice",
  "sellingPrice",
  "salePrice",
  "finalPrice",
  "price"
] as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const ZEPTO_LOG_JSON_MAX = 400_000;

const logZeptoJson = (label: string, payload: unknown) => {
  if (!getZeptoEnv().debugJson) {
    return;
  }
  const text = JSON.stringify(payload, null, 2);
  if (text.length <= ZEPTO_LOG_JSON_MAX) {
    console.log(label, text);
    return;
  }
  console.log(
    label,
    `${text.slice(0, ZEPTO_LOG_JSON_MAX)}\n... [zepto log truncated, ${text.length} chars total]`
  );
};

/** Zepto usually returns rupees; some payloads use integer paise (e.g. 2850 → 28.5). */
const normalizeRupee = (n: number): number =>
  n > 1_000 && Number.isInteger(n) ? n / 100 : n;

const coercePrice = (r: Record<string, unknown>): number | null => {
  for (const key of priceKeys) {
    const v = r[key];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      return normalizeRupee(v);
    }
    if (typeof v === "string") {
      const parsed = Number.parseFloat(v.replace(/,/g, ""));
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

  const nested = r.storeProduct;
  if (isRecord(nested)) {
    const inner = extractProductMatch(nested, query);
    if (inner) {
      return inner;
    }
  }

  /** SEARCH grid rows: `items[]` → `{ productResponse: { product.name, sellingPrice, … } }`. */
  const productResponse = r.productResponse;
  if (isRecord(productResponse)) {
    const prod = productResponse.product;
    const forMatch: Record<string, unknown> = { ...productResponse };
    if (isRecord(prod)) {
      const fromProduct = pickName(prod);
      if (fromProduct) {
        forMatch.name = fromProduct;
      }
    }
    const inner = extractProductMatch(forMatch, query);
    if (inner) {
      return inner;
    }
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

/** Product rows may be a top-level array or nested under `data` (Zepto layout varies). */
const productRowsFromWidgetData = (widgetData: unknown): unknown[] => {
  if (Array.isArray(widgetData)) {
    return widgetData;
  }
  if (!isRecord(widgetData)) {
    return [];
  }
  const keys = [
    "products",
    "items",
    "productList",
    "storeProducts",
    "data",
    "results"
  ] as const;
  for (const k of keys) {
    const v = widgetData[k];
    if (Array.isArray(v)) {
      return v;
    }
  }
  for (const v of Object.values(widgetData)) {
    if (Array.isArray(v) && v.length > 0 && isRecord(v[0])) {
      return v;
    }
  }
  return [];
};

/** Search PRODUCT_GRID: `data` → `resolver` → `data` → `items[]`. */
const productRowsFromSearchGridWidget = (widgetData: unknown): unknown[] => {
  if (isRecord(widgetData)) {
    const resolver = widgetData.resolver;
    if (isRecord(resolver)) {
      const inner = resolver.data;
      if (isRecord(inner) && Array.isArray(inner.items)) {
        return inner.items;
      }
    }
  }
  return productRowsFromWidgetData(widgetData);
};

/** Zepto search wraps `layout` at root or under `data` (BFF envelope). */
const zeptoLayoutFromPayload = (root: Record<string, unknown>): unknown[] | null => {
  if (Array.isArray(root.layout)) {
    return root.layout;
  }
  const inner = root.data;
  if (isRecord(inner) && Array.isArray(inner.layout)) {
    return inner.layout;
  }
  return null;
};

/** Flatten Zepto grid row (`productResponse`, `storeProduct`) for name/price/image without query filter. */
const flattenZeptoGridRow = (row: Record<string, unknown>): Record<string, unknown> => {
  const merged: Record<string, unknown> = { ...row };
  delete merged.productResponse;
  delete merged.storeProduct;

  const pr = row.productResponse;
  if (isRecord(pr)) {
    Object.assign(merged, pr);
    const prod = pr.product;
    if (isRecord(prod)) {
      Object.assign(merged, prod);
    }
    const pv = pr.productVariant;
    if (isRecord(pv)) {
      Object.assign(merged, pv);
    }
  }

  const sp = row.storeProduct;
  if (isRecord(sp)) {
    Object.assign(merged, flattenZeptoGridRow(sp));
  }

  return merged;
};

const imageKeys = [
  "imageUrl",
  "heroImageUrl",
  "primaryImageUrl",
  "thumbnailImage",
  "thumbnail",
  "image"
] as const;

const resolveImagePath = (raw: string): string | undefined => {
  const u = raw.trim();
  if (!u) {
    return undefined;
  }
  if (u.startsWith("http://") || u.startsWith("https://")) {
    return u;
  }
  if (u.startsWith("//")) {
    return `https:${u}`;
  }
  const base = getZeptoEnv().imageCdnBase.replace(/\/$/, "");
  const path = u.startsWith("/") ? u : `/${u}`;
  return `${base}${path}`;
};

const pickImageUrl = (r: Record<string, unknown>): string | undefined => {
  for (const key of imageKeys) {
    const v = r[key];
    if (typeof v === "string" && v.trim().length > 0) {
      const resolved = resolveImagePath(v);
      if (resolved) {
        return resolved;
      }
    }
  }
  const images = r.images;
  if (Array.isArray(images) && images.length > 0 && isRecord(images[0])) {
    const first = images[0];
    for (const key of ["url", "path", "uri"] as const) {
      const u = first[key];
      if (typeof u === "string" && u.trim().length > 0) {
        const resolved = resolveImagePath(u);
        if (resolved) {
          return resolved;
        }
      }
    }
  }
  return undefined;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const zeptoQuantityFieldKeys = [
  "displayQuantity",
  "packsize",
  "packSize",
  "weight",
  "quantity",
  "netQuantity",
  "variantQuantity",
  "formattedPacksize"
] as const;

const parseQuantityDisplayFromValue = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const parsed = parseQuantity(value);
  return parsed?.display ?? null;
};

const pushQuantityCandidate = (
  out: string[],
  value: unknown
): void => {
  if (typeof value !== "string") {
    return;
  }
  const t = value.trim();
  if (!t) {
    return;
  }
  out.push(t);
};

const pushQuantityFromWeightInGms = (
  out: string[],
  value: unknown
): void => {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number.parseFloat(value)
        : NaN;
  if (Number.isFinite(n) && n > 0) {
    out.push(`${n} g`);
  }
};

const pushQuantityFromValueAndUnit = (
  out: string[],
  value: unknown,
  unit: unknown
): void => {
  const raw =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  const u = typeof unit === "string" ? unit.trim() : "";
  if (raw && u) {
    out.push(`${raw} ${u}`);
  }
};

const extractZeptoMatchedQuantity = (
  row: Record<string, unknown>,
  flat: Record<string, unknown>,
  fallbackName?: string
): string | undefined => {
  const candidates: string[] = [];

  for (const key of zeptoQuantityFieldKeys) {
    pushQuantityCandidate(candidates, flat[key]);
  }
  pushQuantityFromWeightInGms(candidates, flat.weightInGms);
  pushQuantityFromValueAndUnit(candidates, flat.quantity, flat.unitOfMeasure);
  pushQuantityFromValueAndUnit(candidates, flat.value, flat.unit);

  const pr = row.productResponse;
  if (isRecord(pr)) {
    for (const key of zeptoQuantityFieldKeys) {
      pushQuantityCandidate(candidates, pr[key]);
    }
    pushQuantityFromWeightInGms(candidates, pr.weightInGms);
    pushQuantityFromValueAndUnit(candidates, pr.quantity, pr.unitOfMeasure);

    const pv = pr.productVariant;
    if (isRecord(pv)) {
      for (const key of zeptoQuantityFieldKeys) {
        pushQuantityCandidate(candidates, pv[key]);
      }
      pushQuantityFromWeightInGms(candidates, pv.weightInGms);
      pushQuantityFromValueAndUnit(candidates, pv.quantity, pv.unitOfMeasure);
      pushQuantityFromValueAndUnit(candidates, pv.value, pv.unit);
    }
  }

  if (fallbackName) {
    candidates.push(fallbackName);
  }

  for (const candidate of candidates) {
    const parsed = parseQuantityDisplayFromValue(candidate);
    if (parsed) {
      return parsed;
    }
  }
  return undefined;
};

const nutritionSourceFields = [
  "name",
  "description",
  "subtitle",
  "highlights",
  "benefits",
  "ingredients"
] as const;

const pushNutritionText = (out: string[], value: unknown): void => {
  if (typeof value === "string") {
    const t = value.trim();
    if (t.length > 0) {
      out.push(t);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      pushNutritionText(out, item);
    }
  }
};

const collectNutritionSourceText = (
  row: Record<string, unknown>,
  flat: Record<string, unknown>,
  fallbackName: string
): string => {
  const parts: string[] = [fallbackName];
  for (const key of nutritionSourceFields) {
    pushNutritionText(parts, flat[key]);
  }

  const pr = row.productResponse;
  if (isRecord(pr)) {
    for (const key of nutritionSourceFields) {
      pushNutritionText(parts, pr[key]);
    }
    const product = pr.product;
    if (isRecord(product)) {
      for (const key of nutritionSourceFields) {
        pushNutritionText(parts, product[key]);
      }
    }
  }

  return parts.join(" | ");
};

const nutritionTagRules: ReadonlyArray<[string, RegExp]> = [
  ["protein", /\bprotein\b/i],
  ["fat", /\bfat(?:ty)?\b|\bomega[-\s]?3\b/i],
  ["carbs", /\bcarb(?:s|ohydrate(?:s)?)\b/i],
  ["fibre", /\bfib(?:er|re)\b/i],
  ["low-sugar", /\blow\s+sugar\b|\bno\s+added\s+sugar\b|\bsugar[-\s]?free\b/i],
  ["gluten-free", /\bgluten[-\s]?free\b/i]
];

const extractNutritionTags = (
  row: Record<string, unknown>,
  flat: Record<string, unknown>,
  fallbackName: string
): string[] | undefined => {
  const text = collectNutritionSourceText(row, flat, fallbackName);
  if (!text) {
    return undefined;
  }
  const tags: string[] = [];
  for (const [tag, re] of nutritionTagRules) {
    if (re.test(text)) {
      tags.push(tag);
    }
  }
  return tags.length > 0 ? tags : undefined;
};

const variantIdForZeptoPdp = (row: Record<string, unknown>): string | null => {
  const pr = row.productResponse;
  if (!isRecord(pr)) {
    return null;
  }
  const pv = pr.productVariant;
  if (!isRecord(pv) || typeof pv.id !== "string") {
    return null;
  }
  const t = pv.id.trim();
  return UUID_RE.test(t) ? t : null;
};

const pickStableProductId = (
  flat: Record<string, unknown>,
  index: number,
  name: string
): string => {
  for (const key of ["id", "productId", "storeProductId", "sku", "objectId"] as const) {
    const v = flat[key];
    if (typeof v === "string" && v.length > 0) {
      return `zepto:${v}`;
    }
  }
  return `zepto-synth:${index}:${name.slice(0, 48)}`;
};

const extractListingProduct = (
  row: Record<string, unknown>,
  index: number
): ZeptoSearchProduct | null => {
  const flat = flattenZeptoGridRow(row);
  const name = pickName(flat);
  const price = coercePrice(flat);
  if (!name || price === null) {
    return null;
  }
  const id = pickStableProductId(flat, index, name);
  const cat =
    typeof flat.primaryCategoryName === "string"
      ? flat.primaryCategoryName
      : typeof flat.category === "string"
        ? flat.category
        : typeof flat.categoryName === "string"
          ? flat.categoryName
          : undefined;

  const pvid = variantIdForZeptoPdp(row);
  const pdpPath =
    pvid && !id.startsWith("zepto-synth:")
      ? `/pn/${zeptoSeoSlugFromName(name)}/pvid/${pvid}`
      : undefined;
  const matchedQuantity = extractZeptoMatchedQuantity(row, flat, name);
  const nutritionTags = extractNutritionTags(row, flat, name);

  return {
    id,
    name,
    price,
    currency,
    imageUrl: pickImageUrl(flat),
    category: cat,
    ...(nutritionTags ? { nutritionTags } : {}),
    ...(matchedQuantity ? { matchedQuantity } : {}),
    ...(pdpPath ? { pdpPath } : {})
  };
};

/** Collect priced rows from Zepto search layout (PRODUCT_GRID / SEARCHED_PRODUCTS_*), e.g. SHOW_ALL_RESULTS or TYPED. */
export const collectZeptoSearchProducts = (
  data: unknown,
  max = 48
): ZeptoSearchProduct[] => {
  if (!isRecord(data)) {
    return [];
  }

  const layout = zeptoLayoutFromPayload(data);
  if (!layout) {
    return [];
  }

  const out: ZeptoSearchProduct[] = [];
  const seen = new Set<string>();

  for (const widget of layout) {
    if (!isRecord(widget)) continue;

    const wid = widget.widgetId;
    const wname = widget.widgetName?.toString() ?? "";
    const isSearchGrid =
      wid === "PRODUCT_GRID" && wname.startsWith("SEARCHED_PRODUCTS");
    if (!isSearchGrid) {
      continue;
    }

    const rows = productRowsFromSearchGridWidget(widget.data);
    for (const product of rows) {
      if (!isRecord(product)) continue;
      const item = extractListingProduct(product, out.length);
      if (!item) continue;
      const dedupeKey = `${item.id}|${item.name}|${item.price}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push(item);
      if (out.length >= max) {
        return out;
      }
    }
  }

  return out;
};

/** Extract products from layout → PRODUCT_GRID + SEARCHED_PRODUCTS_* → data.resolver.data.items. */
const extractFromProductGrid = (
  data: unknown,
  query: string
): { name: string; price: number } | null => {
  if (!isRecord(data)) return null;

  const layout = zeptoLayoutFromPayload(data);
  if (!layout) return null;

  for (const widget of layout) {
    if (!isRecord(widget)) continue;

    const id = widget.widgetId;
    const name = widget.widgetName?.toString() ?? "";
    const isSearchGrid =
      id === "PRODUCT_GRID" && name.startsWith("SEARCHED_PRODUCTS");
    if (!isSearchGrid) {
      continue;
    }

    const rows = productRowsFromSearchGridWidget(widget.data);
    for (const product of rows) {
      if (!isRecord(product)) continue;
      const match = extractProductMatch(product, query);
      if (match) return match;
    }
  }

  return null;
};

/** Zepto search POST `query` — shorter than full cart line improves recall. */
const zeptoSearchQueryForCartLine = (name: string): string => {
  let s = stripCartLineMarketingSuffix(name)
    .replace(/\|/g, " ")
    .replace(/&/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) {
    return name.replace(/\|/g, " ").replace(/\s+/g, " ").trim();
  }
  const words = s.split(" ");
  if (words.length > 6 || s.length > 72) {
    // Four tokens (e.g. "Quaker Rolled Instant Oats") hits Zepto more reliably
    // than five when the 5th is a weak tail ("High", "With", …).
    s = words.slice(0, 4).join(" ").trim();
  } else if (s.length > 120) {
    s = s.slice(0, 120).trim();
    const cut = s.lastIndexOf(" ");
    if (cut > 48) {
      s = s.slice(0, cut).trim();
    }
  }
  return s.length > 0 ? s : name.trim();
};

const LISTING_MATCH_THRESHOLD = 0.52;

type ZeptoResolvedMatch = {
  name: string;
  price: number;
  imageUrl?: string;
  matchedQuantity?: string;
  pdpPath?: string;
};

const zeptoProductUrlFromMatch = (match: ZeptoResolvedMatch): string | undefined => {
  const pdpPath = match.pdpPath?.trim();
  if (pdpPath) {
    return pdpPath.startsWith("http://") || pdpPath.startsWith("https://")
      ? pdpPath
      : `https://www.zepto.com${pdpPath.startsWith("/") ? pdpPath : `/${pdpPath}`}`;
  }
  return buildSearchUrl("zepto", smartSearchQuery(match.name)) ?? undefined;
};

/** Id fields on Zepto grid rows used to match browse cart lines (`zepto:<value>`). */
const zeptoPrimaryIdKeys = [
  "id",
  "productId",
  "storeProductId",
  "sku",
  "objectId"
] as const;

const flatRowMatchesZeptoPrimaryId = (
  flat: Record<string, unknown>,
  rawId: string
): boolean => {
  const want = rawId.trim();
  if (!want) {
    return false;
  }
  for (const key of zeptoPrimaryIdKeys) {
    const v = flat[key];
    if (typeof v === "string" && v === want) {
      return true;
    }
  }
  return false;
};

/**
 * Browse cart lines use `id` like `zepto:<storeProductId>` from
 * `pickStableProductId`. That value is sent on POST /api/price/compare; we use
 * it here before fuzzy name matching (Zepto search curl only has `query` in JSON).
 */
const parseZeptoPrimaryIdFromCartItem = (item: CartItem): string | null => {
  const id = item.id.trim();
  if (id.startsWith("zepto-synth:")) {
    return null;
  }
  if (id.startsWith("zepto:")) {
    const raw = id.slice("zepto:".length).trim();
    return raw.length > 0 ? raw : null;
  }
  return null;
};

/** Find a priced PRODUCT_GRID row whose Zepto id fields equal `rawId`. */
const findPricedRowByZeptoPrimaryId = (
  data: unknown,
  rawId: string
): ZeptoResolvedMatch | null => {
  if (!isRecord(data)) {
    return null;
  }
  const layout = zeptoLayoutFromPayload(data);
  if (!layout) {
    return null;
  }

  for (const widget of layout) {
    if (!isRecord(widget)) {
      continue;
    }
    const wid = widget.widgetId;
    const wname = widget.widgetName?.toString() ?? "";
    const isSearchGrid =
      wid === "PRODUCT_GRID" && wname.startsWith("SEARCHED_PRODUCTS");
    if (!isSearchGrid) {
      continue;
    }
    const rows = productRowsFromSearchGridWidget(widget.data);
    for (const product of rows) {
      if (!isRecord(product)) {
        continue;
      }
      const flat = flattenZeptoGridRow(product);
      if (!flatRowMatchesZeptoPrimaryId(flat, rawId)) {
        continue;
      }
      const name = pickName(flat);
      const price = coercePrice(flat);
      if (name && price !== null) {
        const matchedQuantity = extractZeptoMatchedQuantity(product, flat, name);
        const pvid = variantIdForZeptoPdp(product);
        const pdpPath = pvid ? `/pn/${zeptoSeoSlugFromName(name)}/pvid/${pvid}` : undefined;
        return {
          name,
          price,
          imageUrl: pickImageUrl(flat),
          ...(matchedQuantity ? { matchedQuantity } : {}),
          ...(pdpPath ? { pdpPath } : {})
        };
      }
    }
  }
  return null;
};

export const pickBestListingForCart = (
  item: CartItem,
  listings: ZeptoSearchProduct[]
): ZeptoResolvedMatch | null => {
  let best: ZeptoSearchProduct | null = null;
  let bestScore = 0;
  const strictQuery = stripCartLineMarketingSuffix(item.name);
  for (const row of listings) {
    // Avoid weak near-matches (e.g. lactose-free vs toned milk).
    if (!productNameMatchesSearchQuery(row.name, strictQuery)) {
      continue;
    }
    const s = scoreCatalogNameVsCartLine(row.name, item.name);
    if (s > bestScore) {
      bestScore = s;
      best = row;
    }
  }
  if (!best || bestScore < LISTING_MATCH_THRESHOLD) {
    return null;
  }
  return {
    name: best.name,
    price: best.price,
    imageUrl: best.imageUrl,
    matchedQuantity: best.matchedQuantity,
    pdpPath: best.pdpPath
  };
};

export const hydrateMatchFromListings = (
  match:
    | ZeptoResolvedMatch
    | null,
  listings: ZeptoSearchProduct[]
): ZeptoResolvedMatch | null => {
  if (!match) {
    return null;
  }
  if (match.imageUrl && match.matchedQuantity && match.pdpPath) {
    return match;
  }

  const sameNameAndPrice = listings.find(
    (row) =>
      row.name.trim().toLowerCase() === match.name.trim().toLowerCase() &&
      Math.abs(row.price - match.price) < 0.001
  );
  const sameName = listings.find(
    (row) => row.name.trim().toLowerCase() === match.name.trim().toLowerCase()
  );
  const sameSku = sameNameAndPrice ?? sameName;
  if (!sameSku) {
    return match;
  }

  const matchedQuantity =
    match.matchedQuantity ??
    sameSku.matchedQuantity ??
    parseQuantity(sameSku.name)?.display;
  return {
    ...match,
    imageUrl: match.imageUrl ?? sameSku.imageUrl,
    pdpPath: match.pdpPath ?? sameSku.pdpPath,
    ...(matchedQuantity ? { matchedQuantity } : {})
  };
};

const walkForZeptoProduct = (
  node: unknown,
  query: string,
  depth = 0
): ZeptoResolvedMatch | null => {
  if (depth > 14 || node === null || node === undefined) {
    return null;
  }

  if (isRecord(node)) {
    const gridMatch = extractFromProductGrid(node, query);
    if (gridMatch) return gridMatch;

    const hit = extractProductMatch(node, query);
    if (hit) {
      return hit;
    }
    for (const value of Object.values(node)) {
      const found = walkForZeptoProduct(value, query, depth + 1);
      if (found) {
        return found;
      }
    }
  } else if (Array.isArray(node)) {
    for (const entry of node) {
      const found = walkForZeptoProduct(entry, query, depth + 1);
      if (found) {
        return found;
      }
    }
  }

  return null;
};

const buildEtasJson = (
  primary: string,
  secondaries: string[],
  view: Record<string, unknown> | undefined
): string => {
  const map: Record<string, number> = {};
  for (const id of [primary, ...secondaries]) {
    const entry = view?.[id];
    const eta =
      isRecord(entry) && typeof entry.etaInMinutes === "number"
        ? entry.etaInMinutes
        : null;
    map[id] =
      eta !== null && Number.isFinite(eta) ? Math.round(eta) : -1;
  }
  return JSON.stringify(map);
};

/** Resolve primary + secondary store IDs and ETAs from LMS using coordinates. */
const fetchStoresFromLms = async (
  lat: number,
  lng: number
): Promise<ZeptoResolvedStores | null> => {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    page_type: "HOME",
    version: "v2",
    show_new_eta_banner: "true",
    page_size: "3",
    enforce_platform_type: "WEB"
  });

  try {
    const { statusCode, body: raw } = await http1WithCurlFallback({
      url: `${lmsGetPageUrl}?${params}`,
      method: "GET",
      headers: buildZeptoLmsGetPageHeaders(),
      timeoutMs: 12_000,
      logLabel: "zepto-lms"
    });
    if (statusCode < 200 || statusCode >= 300) {
      console.log("[zepto] lms non-2xx", statusCode, raw.slice(0, 150));
      return null;
    }
    const data = JSON.parse(raw) as Record<string, unknown>;
    console.log("[zepto] lms get_page request lat/lng:", lat, lng);
    logZeptoJson("[zepto] lms get_page response:", data);
    const ssr = data.storeServiceableResponse as Record<string, unknown> | undefined;
    if (!ssr || ssr.serviceable !== true) {
      console.log("[zepto] lms not serviceable", ssr);
      return null;
    }
    const storeId = typeof ssr.storeId === "string" ? ssr.storeId : null;
    if (!storeId) {
      return null;
    }
    const secondaryRaw = ssr.secondaryStoreIds;
    const secondaries = Array.isArray(secondaryRaw)
      ? secondaryRaw.filter((x): x is string => typeof x === "string")
      : [];
    const storeIds = [storeId, ...secondaries].join(",");

    const info = data.storeServiceableInfo as Record<string, unknown> | undefined;
    const view = isRecord(info)
      ? (info.storeServiceabilityView as Record<string, unknown> | undefined)
      : undefined;
    const storeEtas = buildEtasJson(storeId, secondaries, view);

    console.log("[zepto] lms resolved stores", storeId, secondaries.length, "secondary");
    return { storeId, storeIds, storeEtas };
  } catch (error) {
    console.log(
      "[zepto] lms fetch failed",
      error instanceof Error ? error.message : error
    );
    return null;
  }
};

export const resolveZeptoStores = async (
  context: CompareContext
): Promise<ZeptoResolvedStores> => {
  if (context.zeptoStoreSnapshot) {
    return context.zeptoStoreSnapshot;
  }
  const lat = context.location?.lat;
  const lng = context.location?.lng;
  if (
    lat !== undefined &&
    lng !== undefined &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
  ) {
    const fromLms = await fetchStoresFromLms(lat, lng);
    if (fromLms) {
      return fromLms;
    }
  }
  return zeptoFallbackStores();
};

const fetchZeptoSearch = async (
  query: string,
  headers: Record<string, string>
): Promise<unknown> => {
  // SHOW_ALL_RESULTS yields priced PRODUCT_GRID; AUTOSUGGEST is suggestions-only.
  const payload = JSON.stringify({
    query: query.trim(),
    pageNumber: 0,
    mode: "SHOW_ALL_RESULTS",
    userSessionId: getZeptoEnv().searchUserSessionId
  });

  const { statusCode, body: raw } = await http1WithCurlFallback({
    url: searchUrl,
    method: "POST",
    headers,
    body: payload,
    timeoutMs: 15_000,
    logLabel: "zepto-search"
  });

  if (statusCode < 200 || statusCode >= 300) {
    console.log("[zepto] non-2xx", statusCode, raw.slice(0, 200));
    throw new Error(`HTTP ${statusCode}`);
  }
  if (raw === "invalid request") {
    throw new Error(
      "Zepto returned invalid request — session/signature/cookie likely expired. Run `npm run import:zepto-curl` in apps/api with a fresh browser curl, restart the API, and set ZEPTO_COOKIE if your curl includes cookies."
    );
  }
  const parsed = JSON.parse(raw) as unknown;
  console.log("[zepto] user-search v3 query:", query.trim());
  logZeptoJson("[zepto] user-search v3 response:", parsed);
  return parsed;
};

/** Same BFF call as Zepto web when a typed autosuggest row is selected (`mode: TYPED` + intent). */
const fetchZeptoSearchTyped = async (
  query: string,
  headers: Record<string, string>
): Promise<unknown> => {
  const payload = JSON.stringify({
    query: query.trim(),
    pageNumber: 0,
    mode: "TYPED",
    intentId: ZEPTO_TYPED_SEARCH_INTENT_ID
  });

  const { statusCode, body: raw } = await http1WithCurlFallback({
    url: searchUrl,
    method: "POST",
    headers,
    body: payload,
    timeoutMs: 15_000,
    logLabel: "zepto-search-typed"
  });

  if (statusCode < 200 || statusCode >= 300) {
    console.log("[zepto] typed non-2xx", statusCode, raw.slice(0, 200));
    throw new Error(`HTTP ${statusCode}`);
  }
  if (raw === "invalid request") {
    throw new Error(
      "Zepto returned invalid request — session/signature/cookie likely expired. Run `npm run import:zepto-curl` in apps/api with a fresh browser curl, restart the API, and set ZEPTO_COOKIE if your curl includes cookies."
    );
  }
  const parsed = JSON.parse(raw) as unknown;
  console.log("[zepto] user-search v3 typed query:", query.trim());
  logZeptoJson("[zepto] user-search v3 typed response:", parsed);
  return parsed;
};

const buildSearchHeaders = (
  stores: ZeptoResolvedStores
): Record<string, string> => {
  const requestId = randomUUID();
  return {
    ...buildZeptoSearchHeadersBase(),
    request_id: requestId,
    requestid: requestId,
    store_id: stores.storeId,
    storeid: stores.storeId,
    store_ids: stores.storeIds,
    store_etas: stores.storeEtas
  };
};

const normalizeZeptoBrowseQuery = (query: string): string =>
  query.trim().replace(/\|/g, " ").replace(/\s+/g, " ").trim();

/** Zepto browse: search + collect priced grid rows (for HTTP search API). */
export async function zeptoSearchProducts(
  context: CompareContext,
  query: string,
  max = 48
): Promise<ZeptoSearchProduct[]> {
  const q = zeptoSearchQueryForCartLine(normalizeZeptoBrowseQuery(query));
  if (!q) {
    return [];
  }
  const stores = await resolveZeptoStores(context);
  const headers = buildSearchHeaders(stores);
  const data = await fetchZeptoSearch(q, headers);
  const showAll = collectZeptoSearchProducts(data, max);
  if (showAll.length > 0) {
    return showAll;
  }
  // SHOW_ALL can occasionally return no PRODUCT_GRID; TYPED is a stable fallback.
  const typedData = await fetchZeptoSearchTyped(q, headers);
  return collectZeptoSearchProducts(typedData, max);
}

/** Zepto typed autosuggest selection: same `mode: TYPED` body as zepto.com; priced rows when PRODUCT_GRID is present. */
export async function zeptoSearchProductsTyped(
  context: CompareContext,
  query: string,
  max = 48
): Promise<ZeptoSearchProduct[]> {
  const q = zeptoSearchQueryForCartLine(normalizeZeptoBrowseQuery(query));
  if (!q) {
    return [];
  }
  const stores = await resolveZeptoStores(context);
  const headers = buildSearchHeaders(stores);
  const data = await fetchZeptoSearchTyped(q, headers);
  return collectZeptoSearchProducts(data, max);
}

const PDP_FALLBACK_MIN_SCORE = 0.12;

const pickLooseListingForPdp = (
  item: CartItem,
  listings: ZeptoSearchProduct[]
): ZeptoSearchProduct | null => {
  if (listings.length === 0) {
    return null;
  }
  let best: ZeptoSearchProduct | null = null;
  let bestScore = 0;
  for (const row of listings) {
    const s = scoreCatalogNameVsCartLine(row.name, item.name);
    if (s > bestScore) {
      bestScore = s;
      best = row;
    }
  }
  if (best && bestScore >= PDP_FALLBACK_MIN_SCORE) {
    return best;
  }
  if (listings.length === 1) {
    return listings[0] ?? null;
  }
  return null;
};

const pvidFromZeptoListingId = (listingId: string): string | null => {
  const t = listingId.trim();
  if (!t.startsWith("zepto:") || t.startsWith("zepto-synth:")) {
    return null;
  }
  const raw = t.slice("zepto:".length).trim();
  return UUID_RE.test(raw) ? raw : null;
};

/**
 * When BFF search cannot match a grid row, try www.zepto.com PDP HTML
 * (`/pn/{seo-slug}/pvid/{uuid}`) using the cart line name for the slug.
 */
const tryZeptoPdpCartLinePrice = async (
  item: CartItem,
  primaryId: string | null,
  listings: ZeptoSearchProduct[]
): Promise<PlatformPrice | null> => {
  let matchedQtyFromListing: string | undefined;
  let pvid =
    primaryId && UUID_RE.test(primaryId.trim()) ? primaryId.trim() : null;
  if (!pvid) {
    const loose = pickLooseListingForPdp(item, listings);
    if (loose) {
      pvid = pvidFromZeptoListingId(loose.id);
      matchedQtyFromListing = loose.matchedQuantity;
    }
  }
  if (!pvid) {
    return null;
  }

  const slug = zeptoSeoSlugFromName(item.name);
  let path: string;
  try {
    path = assertZeptoPdpPath(`/pn/${slug}/pvid/${pvid}`);
  } catch {
    return null;
  }

  try {
    const { statusCode, body } = await fetchZeptoPdpHtml(path);
    if (statusCode < 200 || statusCode >= 300) {
      return null;
    }
    const { priceInr } = parseZeptoPdpHtmlPrices(body);
    if (priceInr === null) {
      return null;
    }
    const mqd = matchedQtyFromListing ?? parseQuantity(item.name)?.display;
    return {
      platform: "zepto",
      available: true,
      price: priceInr * item.quantity,
      currency,
      productName: item.name,
      matchedQuantity: mqd,
      quantityMismatchNote: buildQuantityMismatchNote(item.name, mqd)
    };
  } catch {
    return null;
  }
};

const fetchZeptoPrice = async (
  item: CartItem,
  stores: ZeptoResolvedStores
): Promise<PlatformPrice> => {
  const headers = buildSearchHeaders(stores);
  const primaryId = parseZeptoPrimaryIdFromCartItem(item);

  try {
    if (primaryId) {
      const dataById = await fetchZeptoSearch(primaryId, headers);
      const idHit = findPricedRowByZeptoPrimaryId(dataById, primaryId);
      if (idHit) {
        const idMqd = idHit.matchedQuantity ?? parseQuantity(idHit.name)?.display;
        return {
          platform: "zepto",
          available: true,
          price: idHit.price * item.quantity,
          currency,
          productName: idHit.name,
          productUrl: zeptoProductUrlFromMatch(idHit),
          productImageUrl: idHit.imageUrl,
          matchedQuantity: idMqd,
          quantityMismatchNote: buildQuantityMismatchNote(item.name, idMqd)
        };
      }
    }

    const searchQuery = zeptoSearchQueryForCartLine(item.name);
    const data = await fetchZeptoSearch(searchQuery, headers);
    let listings = collectZeptoSearchProducts(data, 80);
    let fallbackTypedData: unknown | null = null;
    if (listings.length === 0) {
      try {
        fallbackTypedData = await fetchZeptoSearchTyped(searchQuery, headers);
        const typedListings = collectZeptoSearchProducts(fallbackTypedData, 80);
        if (typedListings.length > 0) {
          listings = typedListings;
        }
      } catch {
        /* keep SHOW_ALL data path */
      }
    }

    if (primaryId) {
      const idHitNameSearch = findPricedRowByZeptoPrimaryId(data, primaryId);
      if (idHitNameSearch) {
        const idNsMqd =
          idHitNameSearch.matchedQuantity ??
          parseQuantity(idHitNameSearch.name)?.display;
        return {
          platform: "zepto",
          available: true,
          price: idHitNameSearch.price * item.quantity,
          currency,
          productName: idHitNameSearch.name,
          productUrl: zeptoProductUrlFromMatch(idHitNameSearch),
          productImageUrl: idHitNameSearch.imageUrl,
          matchedQuantity: idNsMqd,
          quantityMismatchNote: buildQuantityMismatchNote(item.name, idNsMqd)
        };
      }
      if (fallbackTypedData) {
        const idHitTyped = findPricedRowByZeptoPrimaryId(
          fallbackTypedData,
          primaryId
        );
        if (idHitTyped) {
          const typedMqd =
            idHitTyped.matchedQuantity ?? parseQuantity(idHitTyped.name)?.display;
          return {
            platform: "zepto",
            available: true,
            price: idHitTyped.price * item.quantity,
            currency,
            productName: idHitTyped.name,
            productUrl: zeptoProductUrlFromMatch(idHitTyped),
            productImageUrl: idHitTyped.imageUrl,
            matchedQuantity: typedMqd,
            quantityMismatchNote: buildQuantityMismatchNote(item.name, typedMqd)
          };
        }
      }
    }

    const narrow = stripCartLineMarketingSuffix(item.name);
    let match:
      | {
          name: string;
          price: number;
          imageUrl?: string;
          matchedQuantity?: string;
        }
      | null =
      pickBestListingForCart(item, listings) ??
      walkForZeptoProduct(data, narrow) ??
      walkForZeptoProduct(data, item.name);
    if (!match && fallbackTypedData) {
      match =
        pickBestListingForCart(item, listings) ??
        walkForZeptoProduct(fallbackTypedData, narrow) ??
        walkForZeptoProduct(fallbackTypedData, item.name);
    }
    match = hydrateMatchFromListings(match, listings);

    if (!match) {
      const pdpHit = await tryZeptoPdpCartLinePrice(item, primaryId, listings);
      if (pdpHit) {
        return pdpHit;
      }
      return {
        platform: "zepto",
        available: false,
        price: null,
        currency,
        productName: item.name,
        reason: primaryId
          ? "No Zepto listing matched this cart line id or name search"
          : "No priced product matched in Zepto search response"
      };
    }

    const matchMqd = match.matchedQuantity ?? parseQuantity(match.name)?.display;
    return {
      platform: "zepto",
      available: true,
      price: match.price * item.quantity,
      currency,
      productName: match.name,
      productUrl: zeptoProductUrlFromMatch(match),
      productImageUrl: match.imageUrl,
      matchedQuantity: matchMqd,
      quantityMismatchNote: buildQuantityMismatchNote(item.name, matchMqd)
    };
  } catch (error) {
    return {
      platform: "zepto",
      available: false,
      price: null,
      currency,
      productName: item.name,
      reason: error instanceof Error ? error.message : "Zepto request failed"
    };
  }
};

const zeptoFetchPriceForItem = (item: CartItem, context: CompareContext) =>
  fetchPriceForItemWithCacheAndLimit("zepto", item, context, async () => {
    const stores = await resolveZeptoStores(context);
    const result = await fetchZeptoPrice(item, stores);
    if (result.available && result.productName && !result.productUrl) {
      result.productUrl = buildSearchUrl("zepto", smartSearchQuery(result.productName)) ?? undefined;
    }
    return result;
  });

export const zeptoConnector: PlatformConnector = {
  info: {
    id: "zepto",
    label: "Zepto",
    homepage: "https://www.zepto.com"
  },
  fetchPriceForItem: zeptoFetchPriceForItem,
  fetchPrices: async (items: CartItem[], context: CompareContext) =>
    Promise.all(items.map((item) => zeptoFetchPriceForItem(item, context))),
  buildHandoffLink: (items: CartItem[]) => {
    const query = items[0]?.name;
    const search = query ? buildSearchUrl("zepto", query) : null;

    return {
      platform: "zepto",
      url: search ?? "https://www.zepto.com",
      method: search ? "deeplink" : "manual",
      note: search
        ? `Search Zepto for "${query}" then add remaining items.`
        : "Open Zepto and add items manually."
    };
  }
};
