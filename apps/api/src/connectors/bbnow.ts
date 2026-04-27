import type { CartItem, CompareContext, PlatformPrice } from "@quickiest/shared";

import type { PlatformConnector } from "./types.js";
import { productNameMatchesSearchQuery } from "./utils.js";
import { buildSearchUrl } from "./utils.js";

const currency = "INR";
const listingBase = "https://www.bigbasket.com/listing-svc/v2/products";

const slugFromQuery = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");

const collectSetCookiePair = (headers: Headers): string[] => {
  const ext = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof ext.getSetCookie === "function") {
    return ext.getSetCookie().map((line) => line.split(";")[0]?.trim() ?? "").filter(Boolean);
  }
  const single = headers.get("set-cookie");
  return single ? [single.split(";")[0]?.trim() ?? ""].filter(Boolean) : [];
};

const bootstrapCookies = async (userAgent: string): Promise<string> => {
  const res = await fetch("https://www.bigbasket.com/", {
    redirect: "follow",
    headers: { "User-Agent": userAgent, Accept: "text/html" }
  });
  const pairs = collectSetCookiePair(res.headers);
  if (!pairs.length) {
    throw new Error("BigBasket homepage returned no Set-Cookie headers");
  }
  return pairs.join("; ");
};

type ListingProduct = {
  desc?: string;
  pricing?: {
    discount?: { prim_price?: { sp?: string | number } };
  };
};

const collectListingProducts = (data: unknown): { desc: string; sp: number }[] => {
  const tabs = (data as { tabs?: unknown[] })?.tabs;
  if (!Array.isArray(tabs)) {
    return [];
  }
  const out: { desc: string; sp: number }[] = [];
  for (const tab of tabs) {
    const products = (tab as { product_info?: { products?: ListingProduct[] } })
      ?.product_info?.products;
    if (!Array.isArray(products)) {
      continue;
    }
    for (const p of products) {
      const desc = p.desc;
      const spRaw = p.pricing?.discount?.prim_price?.sp;
      if (typeof desc !== "string" || spRaw === undefined || spRaw === null) {
        continue;
      }
      const sp = Number.parseFloat(String(spRaw));
      if (Number.isFinite(sp)) {
        out.push({ desc, sp });
      }
    }
  }
  return out;
};

const fetchListingJson = async (
  slug: string,
  bucketId: number,
  cookie: string,
  userAgent: string
): Promise<unknown> => {
  const url = `${listingBase}?type=ps&slug=${encodeURIComponent(slug)}&page=1&bucket_id=${bucketId}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        Referer: "https://www.bigbasket.com/",
        "User-Agent": userAgent,
        Cookie: cookie
      }
    });
    const raw = await response.text();
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`HTTP ${response.status}`);
    }
    return JSON.parse(raw) as unknown;
  } finally {
    clearTimeout(timeout);
  }
};

const fetchBbNowPrice = async (item: CartItem): Promise<PlatformPrice> => {
  const slug = slugFromQuery(item.name);
  if (!slug) {
    return {
      platform: "bbnow",
      available: false,
      price: null,
      currency,
      productName: item.name,
      reason: "Empty search term"
    };
  }

  const userAgent =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
  const bucket = 8;

  try {
    const cookie = await bootstrapCookies(userAgent);

    const data = await fetchListingJson(slug, bucket, cookie, userAgent);
    const errList = (data as { errors?: { msg?: string }[] })?.errors;
    if (Array.isArray(errList) && errList.length > 0) {
      const msg = errList[0]?.msg ?? "BigBasket listing error";
      return {
        platform: "bbnow",
        available: false,
        price: null,
        currency,
        productName: item.name,
        reason: msg
      };
    }

    const products = collectListingProducts(data);
    const match = products.find((p) =>
      productNameMatchesSearchQuery(p.desc, item.name)
    );

    if (!match) {
      return {
        platform: "bbnow",
        available: false,
        price: null,
        currency,
        productName: item.name,
        reason: "No product on first page matched your search text"
      };
    }

    return {
      platform: "bbnow",
      available: true,
      price: match.sp * item.quantity,
      currency,
      productName: match.desc
    };
  } catch (error) {
    return {
      platform: "bbnow",
      available: false,
      price: null,
      currency,
      productName: item.name,
      reason:
        error instanceof Error ? error.message : "BigBasket request failed"
    };
  }
};

export const bbnowConnector: PlatformConnector = {
  info: {
    id: "bbnow",
    label: "BigBasket Now",
    homepage: "https://www.bigbasket.com"
  },
  fetchPrices: async (items: CartItem[], _context: CompareContext) =>
    Promise.all(items.map((item) => fetchBbNowPrice(item))),
  buildHandoffLink: (items: CartItem[]) => {
    const query = items[0]?.name;
    const searchUrl = query ? buildSearchUrl("bbnow", query) : null;

    return {
      platform: "bbnow",
      url: searchUrl ?? "https://www.bigbasket.com",
      method: searchUrl ? "deeplink" : "manual",
      note: searchUrl
        ? `Search BigBasket for "${query}" then add remaining items.`
        : "Open BigBasket and add items manually."
    };
  }
};
