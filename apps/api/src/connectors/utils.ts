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
