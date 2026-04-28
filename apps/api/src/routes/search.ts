import { randomUUID } from "crypto";
import express from "express";

import type { CompareContext, SearchProductsResponse } from "@quickiest/shared";

import {
  zeptoSearchProducts,
  zeptoSearchProductsTyped
} from "../connectors/zepto.js";
import { resolveLocationForCompare } from "../lib/compareLocation.js";

const router = express.Router();

router.post("/products", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const query = typeof body.query === "string" ? body.query.trim() : "";
  const platform = typeof body.platform === "string" ? body.platform.trim() : "zepto";
  const modeRaw = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "";
  const zeptoMode = modeRaw === "typed" ? "typed" : "show_all";
  const maxRaw = body.max;
  const max =
    typeof maxRaw === "number" && Number.isFinite(maxRaw) && maxRaw > 0
      ? Math.min(96, Math.floor(maxRaw))
      : 48;

  if (!query) {
    res.status(400).json({ error: "Provide a non-empty search query." });
    return;
  }

  if (platform !== "zepto") {
    res.status(400).json({ error: "Only platform=zepto is supported for search." });
    return;
  }

  const resolved = await resolveLocationForCompare(body.location);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: resolved.error });
    return;
  }

  const clientRaw = body.clientDeviceId;
  const clientDeviceId =
    typeof clientRaw === "string" && clientRaw.trim().length > 0
      ? clientRaw.trim()
      : randomUUID();

  const compareContext: CompareContext = {
    location: resolved.location,
    clientDeviceId
  };

  try {
    const products =
      zeptoMode === "typed"
        ? await zeptoSearchProductsTyped(compareContext, query, max)
        : await zeptoSearchProducts(compareContext, query, max);
    const payload: SearchProductsResponse = {
      platform: "zepto",
      query,
      products,
      generatedAt: new Date().toISOString()
    };
    res.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Zepto search failed";
    res.status(502).json({ error: message });
  }
});

export default router;
