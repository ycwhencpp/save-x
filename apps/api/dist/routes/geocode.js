import express from "express";
import { geocodeIndianPincodeWithSource, normalizeIndianPincode } from "../lib/geocodePincode.js";
const router = express.Router();
/**
 * GET /api/geocode/pincode?pincode=560017
 * Returns { pincode, lat, lng, source: "google" | "nominatim" }
 */
router.get("/pincode", async (req, res) => {
    const raw = typeof req.query.pincode === "string" ? req.query.pincode : "";
    const pin = normalizeIndianPincode(raw);
    if (!pin) {
        res.status(400).json({ error: "Provide a 6-digit Indian pincode." });
        return;
    }
    const result = await geocodeIndianPincodeWithSource(pin);
    if (!result) {
        res.status(404).json({
            error: "Could not resolve coordinates for this pincode. Check the number or set GOOGLE_MAPS_GEOCODING_API_KEY."
        });
        return;
    }
    const { lat, lng, source } = result;
    console.log(`[geocode] pincode=${pin} lat=${lat} lng=${lng} source=${source}`);
    res.json({
        pincode: pin,
        lat,
        lng,
        source
    });
});
export default router;
