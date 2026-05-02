import type { CartItem, CompareContext, PlatformId, PlatformPrice } from "@quickiest/shared";

import {
  buildPriceCacheKey,
  priceCacheGet,
  priceCacheMaybePrune,
  priceCacheSet
} from "../lib/priceCache.js";
import { runWithVendorConcurrency } from "../lib/concurrency.js";

const currency = "INR";

/**
 * Cache hit bypasses the vendor concurrency slot. Miss runs under per-vendor limit.
 */
export const fetchPriceForItemWithCacheAndLimit = async (
  platform: PlatformId,
  item: CartItem,
  context: CompareContext,
  impl: () => Promise<PlatformPrice>
): Promise<PlatformPrice> => {
  priceCacheMaybePrune();
  const key = buildPriceCacheKey(platform, item.name, context.location);
  const cached = priceCacheGet(key);
  if (cached) {
    return { ...cached, platform };
  }

  return runWithVendorConcurrency(platform, async () => {
    const cached2 = priceCacheGet(key);
    if (cached2) {
      return { ...cached2, platform };
    }
    try {
      const row = await impl();
      if (row.available && row.price !== null) {
        priceCacheSet(key, row);
      }
      return row;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Vendor price fetch failed";
      return {
        platform,
        available: false,
        price: null,
        currency,
        productName: item.name,
        reason: message
      };
    }
  });
};
