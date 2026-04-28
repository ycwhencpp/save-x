import { randomUUID } from "crypto";
import express from "express";

import type {
  CartItem,
  CompareContext,
  PlatformId,
  PlatformInfo,
  PlatformPrice,
  PriceCompareRequest,
  PriceCompareResponse
} from "@quickiest/shared";

import { connectors, resolveConnectors } from "../connectors/index.js";
import type { PlatformConnector } from "../connectors/types.js";
import { resolveLocationForCompare } from "../lib/compareLocation.js";

const router = express.Router();

const platformIds = Object.keys(connectors) as PlatformId[];

const isPlatformId = (value: unknown): value is PlatformId =>
  typeof value === "string" && platformIds.includes(value as PlatformId);

const normalizeItems = (items: PriceCompareRequest["items"]): CartItem[] =>
  items
    .filter((item): item is CartItem => Boolean(item?.name))
    .map((item) => ({
      id: item.id ?? randomUUID(),
      name: item.name.trim(),
      quantity: Number.isFinite(item.quantity) ? item.quantity : 1,
      unit: item.unit,
      note: item.note
    }))
    .filter((item) => item.name.length > 0 && item.quantity > 0);

/**
 * Zepto: one connector call with the full cart (each line still priced inside the
 * connector). Other vendors: one `fetchPrices([item])` per cart line so every
 * request is scoped to that line’s id / name / quantity only.
 */
const fetchPricesPerCartLine = async (
  connector: PlatformConnector,
  items: CartItem[],
  context: CompareContext
): Promise<PlatformPrice[]> => {
  if (connector.info.id === "zepto") {
    return connector.fetchPrices(items, context);
  }

  const out: PlatformPrice[] = [];
  for (const item of items) {
    try {
      const chunk = await connector.fetchPrices([item], context);
      const row = chunk[0];
      if (row) {
        out.push(row);
      } else {
        out.push({
          platform: connector.info.id,
          available: false,
          price: null,
          currency: "INR",
          productName: item.name,
          reason: "Vendor returned no price row for this cart line"
        });
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Vendor price fetch failed";
      out.push({
        platform: connector.info.id,
        available: false,
        price: null,
        currency: "INR",
        productName: item.name,
        reason: message
      });
    }
  }
  return out;
};

const buildTotals = (platform: PlatformId, prices: PlatformPrice[]) => {
  const availablePrices = prices.filter(
    (price) => price.available && price.price !== null
  );
  /** Sum priced lines only; null when nothing matched (UI shows N/A). */
  const subtotal =
    availablePrices.length > 0
      ? availablePrices.reduce((sum, price) => sum + (price.price ?? 0), 0)
      : null;

  return {
    platform,
    currency: "INR",
    itemCount: prices.length,
    availableCount: availablePrices.length,
    unavailableCount: prices.length - availablePrices.length,
    subtotal
  };
};

router.get("/platforms", (_req, res) => {
  const platforms: PlatformInfo[] = platformIds.map((id) => connectors[id].info);
  res.json({ platforms });
});

router.post("/compare", async (req, res) => {
  const body = (req.body ?? {}) as PriceCompareRequest;
  const items = normalizeItems(Array.isArray(body.items) ? body.items : []);
  const platforms = Array.isArray(body.platforms)
    ? body.platforms.filter(isPlatformId)
    : platformIds;

  if (items.length === 0) {
    res.status(400).json({ error: "Provide at least one cart item." });
    return;
  }

  if (platforms.length === 0) {
    res.status(400).json({ error: "Select at least one platform." });
    return;
  }

  const resolved = await resolveLocationForCompare(body.location);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error });
    return;
  }
  const location = resolved.location;

  const clientRaw = body.clientDeviceId;
  const clientDeviceId =
    typeof clientRaw === "string" && clientRaw.trim().length > 0
      ? clientRaw.trim()
      : randomUUID();

  const compareContext: CompareContext = {
    location,
    clientDeviceId
  };

  const selectedConnectors = resolveConnectors(platforms);
  const priceEntries = await Promise.all(
    selectedConnectors.map(async (connector) => {
      try {
        const list = await fetchPricesPerCartLine(
          connector,
          items,
          compareContext
        );
        return [connector.info.id, list] as const;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Vendor price fetch failed";
        const fallback: PlatformPrice[] = items.map((item) => ({
          platform: connector.info.id,
          available: false,
          price: null,
          currency: "INR",
          productName: item.name,
          reason: message
        }));
        return [connector.info.id, fallback] as const;
      }
    })
  );

  const prices = Object.fromEntries(priceEntries) as Record<
    PlatformId,
    PlatformPrice[]
  >;

  const totals = selectedConnectors.map((connector) =>
    buildTotals(connector.info.id, prices[connector.info.id])
  );

  const handoff = selectedConnectors.map((connector) =>
    connector.buildHandoffLink(items)
  );

  const response: PriceCompareResponse = {
    items,
    prices,
    totals,
    handoff,
    generatedAt: new Date().toISOString()
  };

  res.json(response);
});

export default router;
