import express from "express";

import { fetchZeptoAutocompleteSuggestions } from "../lib/zeptoAutocomplete.js";

const router = express.Router();

type AutocompleteProvider = "zepto" | "off";

const normalizeProvider = (raw: unknown): AutocompleteProvider =>
  typeof raw === "string" && raw.trim() === "zepto" ? "zepto" : "off";

router.get("/", async (req, res) => {
  const platform = normalizeProvider(req.query.platform);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

  if (platform === "off" || q.length < 2) {
    res.json({ platform, suggestions: [] as string[] });
    return;
  }

  try {
    if (platform === "zepto") {
      const suggestions = await fetchZeptoAutocompleteSuggestions(q);
      res.json({ platform: "zepto", suggestions });
      return;
    }

    res.json({ platform, suggestions: [] as string[] });
  } catch (error) {
    console.log(
      "[autocomplete]",
      error instanceof Error ? error.message : error
    );
    res.json({ platform, suggestions: [] as string[] });
  }
});

export default router;
