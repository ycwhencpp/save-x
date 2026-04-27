import type {
  CartItem,
  CompareContext,
  PlatformId,
  PlatformPrice
} from "@quickiest/shared";

import type { ConnectorMap, PlatformConnector } from "./types.js";
import { bbnowConnector } from "./bbnow.js";
import { blinkitConnector } from "./blinkit.js";
import { zeptoConnector } from "./zepto.js";
import { flipkartMinutesConnector } from "./flipkartMinutes.js";
import { instamartConnector } from "./instamart.js";
import { buildSearchUrl } from "./utils.js";

const currency = "INR";

const createUnavailableConnector = (
  platform: PlatformId,
  label: string,
  homepage: string
): PlatformConnector => ({
  info: {
    id: platform,
    label,
    homepage
  },
  fetchPrices: async (
    items: CartItem[],
    _context: CompareContext
  ): Promise<PlatformPrice[]> =>
    items.map((item) => ({
      platform,
      available: false,
      price: null,
      currency,
      productName: item.name,
      reason: "Connector not configured yet"
    })),
  buildHandoffLink: (items: CartItem[]) => {
    const query = items[0]?.name;
    const searchUrl = query ? buildSearchUrl(platform, query) : null;

    if (searchUrl) {
      return {
        platform,
        url: searchUrl,
        method: "deeplink",
        note: `Search for "${query}" then add remaining items.`
      };
    }

    return {
      platform,
      url: homepage,
      method: "manual",
      note:
        items.length > 0
          ? "Open the platform and add items manually."
          : "Open the platform to start a cart."
    };
  }
});

export const connectors: ConnectorMap = {
  zepto: zeptoConnector,
  blinkit: blinkitConnector,
  instamart: instamartConnector,
  bbnow: bbnowConnector,
  amazon_now: createUnavailableConnector(
    "amazon_now",
    "Amazon Now",
    "https://www.amazon.in"
  ),
  flipkart_minutes: flipkartMinutesConnector
};

export const resolveConnectors = (platforms: PlatformId[]): PlatformConnector[] =>
  platforms.map((platform) => connectors[platform]);
