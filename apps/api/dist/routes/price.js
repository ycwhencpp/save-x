import { randomUUID } from "crypto";
import express from "express";
import { connectors, resolveConnectors } from "../connectors/index.js";
import { resolveLocationForCompare } from "../lib/compareLocation.js";
const router = express.Router();
const platformIds = Object.keys(connectors);
const isPlatformId = (value) => typeof value === "string" && platformIds.includes(value);
const normalizeItems = (items) => items
    .filter((item) => Boolean(item?.name))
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
const fetchPricesPerCartLine = async (connector, items, context) => {
    if (connector.info.id === "zepto") {
        return connector.fetchPrices(items, context);
    }
    const out = [];
    for (const item of items) {
        try {
            const chunk = await connector.fetchPrices([item], context);
            const row = chunk[0];
            if (row) {
                out.push(row);
            }
            else {
                out.push({
                    platform: connector.info.id,
                    available: false,
                    price: null,
                    currency: "INR",
                    productName: item.name,
                    reason: "Vendor returned no price row for this cart line"
                });
            }
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "Vendor price fetch failed";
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
const buildTotals = (platform, prices) => {
    const availablePrices = prices.filter((price) => price.available && price.price !== null);
    /** Sum priced lines only; null when nothing matched (UI shows N/A). */
    const subtotal = availablePrices.length > 0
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
    const platforms = platformIds.map((id) => connectors[id].info);
    res.json({ platforms });
});
router.post("/compare", async (req, res) => {
    const body = (req.body ?? {});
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
    const clientDeviceId = typeof clientRaw === "string" && clientRaw.trim().length > 0
        ? clientRaw.trim()
        : randomUUID();
    const compareContext = {
        location,
        clientDeviceId
    };
    const selectedConnectors = resolveConnectors(platforms);
    const priceEntries = await Promise.all(selectedConnectors.map(async (connector) => {
        try {
            const list = await fetchPricesPerCartLine(connector, items, compareContext);
            return [connector.info.id, list];
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "Vendor price fetch failed";
            const fallback = items.map((item) => ({
                platform: connector.info.id,
                available: false,
                price: null,
                currency: "INR",
                productName: item.name,
                reason: message
            }));
            return [connector.info.id, fallback];
        }
    }));
    const prices = Object.fromEntries(priceEntries);
    const totals = selectedConnectors.map((connector) => buildTotals(connector.info.id, prices[connector.info.id]));
    const handoff = selectedConnectors.map((connector) => connector.buildHandoffLink(items));
    const response = {
        items,
        prices,
        totals,
        handoff,
        generatedAt: new Date().toISOString()
    };
    res.json(response);
});
export default router;
