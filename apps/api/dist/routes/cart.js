import { randomUUID } from "crypto";
import express from "express";
import { connectors, resolveConnectors } from "../connectors/index.js";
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
router.post("/handoff", (req, res) => {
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
    const handoff = resolveConnectors(platforms).map((connector) => connector.buildHandoffLink(items));
    res.json({ handoff });
});
export default router;
