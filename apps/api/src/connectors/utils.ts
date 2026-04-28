import type { PlatformId } from "@quickiest/shared";

/** Skip pack-size tokens so "500 ml" in the cart still matches titles without that text. */
const QUERY_MATCH_STOPWORDS = new Set([
  "ml",
  "l",
  "ltr",
  "g",
  "gm",
  "kg",
  "pcs",
  "pc",
  "pack",
  "pkt",
  "the",
  "a",
  "an",
  "oz",
  "fl"
]);

/**
 * Whether a catalog/product title matches the user’s search / cart line.
 * Accepts listings shorter than the query (extra size words) and minor wording differences.
 */
/** Strip trailing marketing clauses so cart lines match catalog titles. */
export const stripCartLineMarketingSuffix = (name: string): string => {
  const i = name.indexOf("(");
  const base = (i > 0 ? name.slice(0, i) : name).trim();
  return base.length > 0 ? base : name.trim();
};

/**
 * How well a Zepto listing title matches a saved cart line (token overlap).
 * Used when strict `productNameMatchesSearchQuery` fails on long parenthetical names.
 */
const normalizeApostrophes = (s: string): string =>
  s.toLowerCase().replace(/[''`]/g, "").replace(/\s+/g, " ").trim();

export const scoreCatalogNameVsCartLine = (
  catalogName: string,
  cartLine: string
): number => {
  const p = normalizeApostrophes(catalogName);
  const c = normalizeApostrophes(stripCartLineMarketingSuffix(cartLine));
  if (!p || !c) {
    return 0;
  }
  if (p.includes(c) || c.includes(p)) {
    return 1;
  }
  const tokens = c
    .split(/[\s|,.()/]+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => {
      if (t.length < 2) {
        return false;
      }
      if (/^\d+$/.test(t)) {
        return false;
      }
      return !QUERY_MATCH_STOPWORDS.has(t);
    });
  if (tokens.length === 0) {
    return 0;
  }
  const hits = tokens.filter((t) => p.includes(t)).length;
  return hits / tokens.length;
};

export const productNameMatchesSearchQuery = (
  productName: string,
  searchQuery: string
): boolean => {
  const pn = productName.toLowerCase().trim();
  const q = searchQuery.toLowerCase().trim();
  if (!pn || !q) {
    return false;
  }
  if (pn.includes(q)) {
    return true;
  }
  const tokens = q
    .split(/[\s|,.()/]+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => {
      if (t.length < 2) {
        return false;
      }
      if (/^\d+$/.test(t)) {
        return false;
      }
      return !QUERY_MATCH_STOPWORDS.has(t);
    });
  if (tokens.length === 0) {
    return pn.includes(q);
  }
  return tokens.every((t) => pn.includes(t));
};

/** Public web search URLs for handoff / “open in browser” — not the BFF JSON APIs. */
const searchTemplates: Partial<Record<PlatformId, string>> = {
  zepto: "https://www.zepto.com/search?query=",
  blinkit: "https://blinkit.com/s/?q=",
  instamart: "https://www.swiggy.com/instamart/search?query=",
  bbnow: "https://www.bigbasket.com/ps/?q=",
  amazon_now: "https://www.amazon.in/s?k=",
  flipkart_minutes:
    "https://www.flipkart.com/hyperlocal/pr/search?marketplace=HYPERLOCAL&q="
};

export const buildSearchUrl = (
  platform: PlatformId,
  query: string
): string | null => {
  const template = searchTemplates[platform];
  if (!template) {
    return null;
  }

  return `${template}${encodeURIComponent(query)}`;
};
