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
import { resolveZeptoStores } from "../connectors/zepto.js";
import { resolveLocationForCompare } from "../lib/compareLocation.js";
import { applyQuantityPricingDetails } from "../lib/quantityPricing.js";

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

/** One Zepto LMS round-trip shared across parallel item fetches. */
const withZeptoStoreSnapshot = async (
  base: CompareContext,
  platforms: PlatformId[]
): Promise<CompareContext> => {
  if (!platforms.includes("zepto")) {
    return base;
  }
  if (base.zeptoStoreSnapshot) {
    return base;
  }
  try {
    const stores = await resolveZeptoStores(base);
    return { ...base, zeptoStoreSnapshot: stores };
  } catch (error) {
    console.warn(
      "[price] zepto store snapshot failed, continuing without snapshot:",
      error instanceof Error ? error.message : error
    );
    return base;
  }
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
  try {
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

    let compareContext: CompareContext = {
      location,
      clientDeviceId
    };
    compareContext = await withZeptoStoreSnapshot(compareContext, platforms);

    const selectedConnectors = resolveConnectors(platforms);
    const priceEntries = await Promise.all(
      selectedConnectors.map(async (connector) => {
        try {
          const list = await connector.fetchPrices(items, compareContext);
          const withQuantityDetails = list.map((row, idx) =>
            applyQuantityPricingDetails(items[idx]!, row)
          );
          return [connector.info.id, withQuantityDetails] as const;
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
  } catch (error) {
    console.error(
      "[price] compare failed:",
      error instanceof Error ? error.message : error
    );
    res.status(500).json({
      error: "Failed to compare prices due to a temporary server issue."
    });
  }
});

router.post("/compare/stream", async (req, res) => {
  try {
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

    let compareContext: CompareContext = {
      location,
      clientDeviceId
    };
    compareContext = await withZeptoStoreSnapshot(compareContext, platforms);

    const selectedConnectors = resolveConnectors(platforms);

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      send("ready", {
        items,
        platforms: selectedConnectors.map((c) => c.info)
      });

      const priceByPlatform = new Map<PlatformId, Map<string, PlatformPrice>>();
      for (const c of selectedConnectors) {
        priceByPlatform.set(c.info.id, new Map());
      }

      const tasks = selectedConnectors.flatMap((connector) =>
        items.map((item) =>
          connector.fetchPriceForItem(item, compareContext).then((row) => {
            const enriched = applyQuantityPricingDetails(item, row);
            priceByPlatform.get(connector.info.id)!.set(item.id, enriched);
            send("price", {
              platform: connector.info.id,
              itemId: item.id,
              row: enriched
            });
          })
        )
      );

      await Promise.allSettled(tasks);

      const prices = Object.fromEntries(
        selectedConnectors.map((c) => {
          const m = priceByPlatform.get(c.info.id)!;
          const list = items.map(
            (it) =>
              m.get(it.id) ?? {
                platform: c.info.id,
                available: false,
                price: null,
                currency: "INR",
                productName: it.name,
                reason: "Vendor returned no price row for this cart line"
              }
          );
          return [c.info.id, list] as const;
        })
      ) as Record<PlatformId, PlatformPrice[]>;

      const totals = selectedConnectors.map((c) =>
        buildTotals(c.info.id, prices[c.info.id])
      );
      const handoff = selectedConnectors.map((c) => c.buildHandoffLink(items));

      send("done", {
        items,
        prices,
        totals,
        handoff,
        generatedAt: new Date().toISOString()
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Compare stream failed";
      send("error", { message });
    }

    res.end();
  } catch (error) {
    console.error(
      "[price] compare/stream failed:",
      error instanceof Error ? error.message : error
    );
    if (!res.headersSent) {
      res.status(500).json({
        error: "Failed to start compare stream due to a temporary server issue."
      });
      return;
    }
    res.write(
      `event: error\ndata: ${JSON.stringify({
        message: "Compare stream failed due to a temporary server issue."
      })}\n\n`
    );
    res.end();
  }
});

export default router;
