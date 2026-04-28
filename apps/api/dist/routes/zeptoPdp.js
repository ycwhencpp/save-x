import express from "express";
import { assertZeptoPdpPath, fetchZeptoPdpHtml, parseZeptoPdpHtmlPrices } from "../lib/zeptoPdp.js";
const router = express.Router();
/**
 * POST /api/zepto/pdp-price
 * Body: `{ "path": "/pn/{slug}/pvid/{uuid}" }`
 * Parses Zepto PDP (RSC) HTML for `discountedSellingPrice` (INR) and
 * `nonPassTotalDiscount` (paise, informational).
 */
router.post("/pdp-price", async (req, res) => {
    const body = (req.body ?? {});
    const pathRaw = typeof body.path === "string" ? body.path.trim() : "";
    let path;
    try {
        path = assertZeptoPdpPath(pathRaw);
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : "Invalid path";
        res.status(400).json({ error: msg });
        return;
    }
    try {
        const { statusCode, body: html } = await fetchZeptoPdpHtml(path);
        if (statusCode < 200 || statusCode >= 300) {
            res.status(502).json({ error: `Zepto PDP returned HTTP ${statusCode}` });
            return;
        }
        const parsed = parseZeptoPdpHtmlPrices(html);
        if (parsed.priceInr === null) {
            res.status(422).json({
                error: "Could not parse discountedSellingPrice from PDP HTML.",
                nonPassTotalDiscountPaise: parsed.nonPassTotalDiscountPaise
            });
            return;
        }
        res.json({
            path,
            priceInr: parsed.priceInr,
            nonPassTotalDiscountPaise: parsed.nonPassTotalDiscountPaise,
            currency: "INR"
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "Zepto PDP request failed";
        res.status(502).json({ error: message });
    }
});
export default router;
