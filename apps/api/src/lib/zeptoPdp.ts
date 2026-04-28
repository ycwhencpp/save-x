import { http1WithCurlFallback } from "./curlHttp.js";
import { getZeptoEnv } from "./zeptoEnv.js";

const PDP_PATH_RE =
  /^\/pn\/[a-z0-9-]{1,400}\/pvid\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * SEO path segment for `https://www.zepto.com/pn/{slug}/pvid/{uuid}`.
 * Normalizes `|`, `&`, punctuation, and commas (Zepto often merges words
 * around commas in slugs). Slug is mainly cosmetic — `pvid` selects the PDP.
 */
export function zeptoSeoSlugFromName(name: string): string {
  let s = name
    .trim()
    .replace(/\|/g, " ")
    .replace(/&/g, " and ")
    .replace(/[''`´]+/g, "");
  s = s.replace(/,/g, "");
  s = s.replace(/[^a-zA-Z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const slug = s.replace(/\s+/g, "-").toLowerCase();
  return slug.length > 0 ? slug : "item";
}

/** @deprecated Use {@link zeptoSeoSlugFromName} — alias for backwards compatibility. */
export const zeptoSlugFromListingName = zeptoSeoSlugFromName;

export function assertZeptoPdpPath(path: string): string {
  const p = path.trim();
  if (!PDP_PATH_RE.test(p)) {
    throw new Error("Invalid Zepto PDP path.");
  }
  return p;
}

/**
 * Zepto PDP / RSC HTML embeds JSON fragments. `discountedSellingPrice` is the
 * customer-facing line price (usually integer paise). `nonPassTotalDiscount`
 * appears in pass / value-based blocks (also paise) — exposed for callers that
 * need it; use `priceInr` for shelf price.
 */
export function parseZeptoPdpHtmlPrices(html: string): {
  priceInr: number | null;
  nonPassTotalDiscountPaise: number | null;
} {
  const firstMatch = (re: RegExp): string | null => {
    const m = html.match(re);
    return m?.[1] ?? null;
  };

  const discEsc = firstMatch(/discountedSellingPrice\\":(\d{1,12})/);
  const discPlain = firstMatch(/discountedSellingPrice":(\d{1,12})/);
  const disc = discEsc ?? discPlain;

  const npEsc = firstMatch(/nonPassTotalDiscount\\":(\d{1,12})/);
  const npPlain = firstMatch(/nonPassTotalDiscount":(\d{1,12})/);
  const np = npEsc ?? npPlain;

  const nonPassTotalDiscountPaise = np ? Number.parseInt(np, 10) : null;

  let priceInr: number | null = null;
  if (disc) {
    const paise = Number.parseInt(disc, 10);
    if (Number.isFinite(paise) && paise > 0) {
      priceInr = paise >= 1_000 ? paise / 100 : paise;
    }
  }

  return { priceInr, nonPassTotalDiscountPaise };
}

export async function fetchZeptoPdpHtml(path: string): Promise<{
  statusCode: number;
  body: string;
}> {
  const safePath = assertZeptoPdpPath(path);
  const url = `https://www.zepto.com${safePath}?_rsc=1obes`;
  const e = getZeptoEnv();
  const headers: Record<string, string> = {
    accept: "*/*",
    "accept-language": "en-GB,en;q=0.8",
    "user-agent": e.userAgent,
    referer: "https://www.zepto.com/"
  };
  if (e.cookie) {
    headers.cookie = e.cookie;
  }

  return http1WithCurlFallback({
    url,
    method: "GET",
    headers,
    timeoutMs: 20_000,
    logLabel: "zepto-pdp"
  });
}
