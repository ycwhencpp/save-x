import type { CartItem, PlatformPrice } from "@quickiest/shared";

import { buildQuantityMismatchNote, parseQuantity } from "../connectors/utils.js";

const roundInr = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

const parseRequestedQuantity = (item: CartItem) => {
  const fromName = parseQuantity(item.name);
  if (fromName) {
    return fromName;
  }
  const fromNote =
    typeof item.note === "string" && item.note.trim().length > 0
      ? parseQuantity(item.note)
      : null;
  if (fromNote) {
    return fromNote;
  }
  const fromUnit =
    typeof item.unit === "string" && item.unit.trim().length > 0
      ? parseQuantity(item.unit)
      : null;
  return fromUnit ?? null;
};

/**
 * Enrich a vendor line with quantity-aware details:
 * - infers matched quantity when missing,
 * - preserves raw matched-SKU price,
 * - computes equivalent requested-quantity price only for compatible units.
 */
export const applyQuantityPricingDetails = (
  item: CartItem,
  row: PlatformPrice
): PlatformPrice => {
  if (!row.available || row.price === null || !Number.isFinite(row.price) || row.price <= 0) {
    return row;
  }

  const inferredMatchedQuantity =
    row.matchedQuantity ?? parseQuantity(row.productName ?? "")?.display;
  const mismatchNote =
    row.quantityMismatchNote ??
    buildQuantityMismatchNote(item.name, inferredMatchedQuantity);

  const base: PlatformPrice = {
    ...row,
    ...(inferredMatchedQuantity ? { matchedQuantity: inferredMatchedQuantity } : {}),
    ...(mismatchNote ? { quantityMismatchNote: mismatchNote } : {})
  };

  if (!inferredMatchedQuantity) {
    return base;
  }

  const requestedQty = parseRequestedQuantity(item);
  const matchedQty = parseQuantity(inferredMatchedQuantity);
  if (!requestedQty || !matchedQty) {
    return base;
  }
  if (requestedQty.unit !== matchedQty.unit) {
    return base;
  }
  if (requestedQty.totalGrams <= 0 || matchedQty.totalGrams <= 0) {
    return base;
  }

  const ratio = requestedQty.totalGrams / matchedQty.totalGrams;
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return base;
  }

  // Treat near-equal quantities as exact to avoid noisy "equivalent" overlays.
  if (Math.abs(ratio - 1) <= 0.05) {
    return base;
  }

  const rawMatchedPrice = row.price;
  const equivalentRequestedPrice = roundInr(rawMatchedPrice * ratio);
  if (
    !Number.isFinite(equivalentRequestedPrice) ||
    equivalentRequestedPrice <= 0
  ) {
    return base;
  }

  return {
    ...base,
    rawMatchedPrice,
    equivalentRequestedPrice,
    equivalentQuantityNote: `Estimated for requested ${requestedQty.display} using matched ${matchedQty.display}${item.quantity > 1 ? ` (x${item.quantity})` : ""}`,
    // Use equivalent price for subtotals/totals so platforms compare like-for-like quantity.
    price: equivalentRequestedPrice
  };
};
