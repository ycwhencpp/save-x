import type { CompareLocation, PlatformId, PlatformPrice } from "@quickiest/shared";

import { stripCartLineMarketingSuffix } from "../connectors/utils.js";

const DEFAULT_TTL_MS = 7 * 60 * 1000;

const ttlMs = (): number => {
  const raw = process.env.PRICE_CACHE_TTL_MS;
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_TTL_MS;
  }
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_TTL_MS;
};

type Entry = { value: PlatformPrice; expiresAt: number };

const store = new Map<string, Entry>();

const bucketCoord = (n: number | undefined): string => {
  if (n === undefined || !Number.isFinite(n)) {
    return "na";
  }
  return n.toFixed(2);
};

export const normalizeQueryForCache = (name: string): string =>
  stripCartLineMarketingSuffix(name)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

export const buildPriceCacheKey = (
  platform: PlatformId,
  itemName: string,
  location: CompareLocation | undefined
): string => {
  const q = normalizeQueryForCache(itemName);
  const lat = bucketCoord(location?.lat);
  const lng = bucketCoord(location?.lng);
  const pc =
    typeof location?.pincode === "string" && location.pincode.trim().length > 0
      ? location.pincode.trim()
      : "na";
  return `${platform}:${q}:${lat}:${lng}:${pc}`;
};

export const priceCacheGet = (key: string): PlatformPrice | null => {
  const now = Date.now();
  const e = store.get(key);
  if (!e) {
    return null;
  }
  if (e.expiresAt <= now) {
    store.delete(key);
    return null;
  }
  return e.value;
};

export const priceCacheSet = (key: string, value: PlatformPrice): void => {
  store.set(key, { value, expiresAt: Date.now() + ttlMs() });
};

/** Best-effort eviction of expired entries (called occasionally). */
export const priceCachePrune = (): void => {
  const now = Date.now();
  for (const [k, e] of store) {
    if (e.expiresAt <= now) {
      store.delete(k);
    }
  }
};

let pruneCounter = 0;
export const priceCacheMaybePrune = (): void => {
  if (++pruneCounter % 200 === 0) {
    priceCachePrune();
  }
};
