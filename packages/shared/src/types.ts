export type PlatformId =
  | "zepto"
  | "blinkit"
  | "instamart"
  | "bbnow"
  | "amazon_now"
  | "flipkart_minutes";

export type PlatformInfo = {
  id: PlatformId;
  label: string;
  homepage: string;
};

export type ProductQuery = {
  name: string;
  quantity: number;
  unit?: string;
  note?: string;
};

/**
 * Cart line for compare / handoff. `id` is a stable line key; when it is
 * `zepto:<listingId>` (from browse add-to-cart), the Zepto connector uses
 * `<listingId>` to match search results before falling back to name search.
 */
export type CartItem = ProductQuery & {
  id: string;
};

export type PlatformPrice = {
  platform: PlatformId;
  available: boolean;
  price: number | null;
  currency: string;
  productName?: string;
  /** Vendor search/product page URL so the user can verify which product was matched. */
  productUrl?: string;
  /** Product thumbnail from the vendor catalog (when available). */
  productImageUrl?: string;
  /** Matched product size/quantity display string (e.g. "500 ml", "1 kg"). */
  matchedQuantity?: string;
  /** Shown when the matched product's quantity differs from the cart line (e.g. "Price is for 1 L"). */
  quantityMismatchNote?: string;
  /** Original matched SKU line price before any equivalent-quantity normalization. */
  rawMatchedPrice?: number;
  /** Estimated price for requested parsed quantity when matched SKU quantity differs but unit is compatible. */
  equivalentRequestedPrice?: number;
  /** User-facing explanation for equivalentRequestedPrice. */
  equivalentQuantityNote?: string;
  reason?: string;
};

export type CartTotals = {
  platform: PlatformId;
  currency: string;
  itemCount: number;
  availableCount: number;
  unavailableCount: number;
  subtotal: number | null;
};

export type HandoffMethod = "deeplink" | "automation" | "manual";

export type HandoffLink = {
  platform: PlatformId;
  url: string;
  method: HandoffMethod;
  note?: string;
};

/** Delivery / browse location from the user (coordinates + optional pincode). */
export type CompareLocation = {
  lat?: number;
  lng?: number;
  pincode?: string;
  city?: string;
};

/** Zepto LMS snapshot (store IDs + ETAs). Set by the API for batched pricing; clients omit. */
export type ZeptoStoreSnapshot = {
  storeId: string;
  storeIds: string;
  storeEtas: string;
};

/**
 * Per-request context from the client. `clientDeviceId` should be a stable UUID
 * (e.g. from localStorage) and is sent as `device_id` on platforms that support it.
 */
export type CompareContext = {
  location?: CompareLocation;
  clientDeviceId: string;
  /**
   * Server-only: when set, Zepto skips repeated LMS calls during parallel item fetches.
   */
  zeptoStoreSnapshot?: ZeptoStoreSnapshot;
};

export type PriceCompareRequest = {
  items: CartItem[];
  platforms: PlatformId[];
  location?: CompareLocation;
  /** Stable UUID from the browser; used as device id for Zepto, Swiggy, etc. */
  clientDeviceId?: string;
};

export type PriceCompareResponse = {
  items: CartItem[];
  prices: Record<PlatformId, PlatformPrice[]>;
  totals: CartTotals[];
  handoff: HandoffLink[];
  generatedAt: string;
};

/** Priced SKU row from Zepto user-search (PRODUCT_GRID) for browse UI. */
export type ZeptoSearchProduct = {
  id: string;
  name: string;
  price: number;
  currency: string;
  imageUrl?: string;
  category?: string;
  /**
   * Nutrition-related signals inferred from Zepto listing text (name/description),
   * e.g. ["protein", "fibre", "fat"].
   */
  nutritionTags?: string[];
  /** Listing pack-size label (e.g. "400 g", "1 L") when available. */
  matchedQuantity?: string;
  /** `/pn/{slug}/pvid/{variantId}` — used to refresh price from zepto.com PDP HTML. */
  pdpPath?: string;
};

export type SearchProductsResponse = {
  platform: "zepto";
  query: string;
  products: ZeptoSearchProduct[];
  generatedAt: string;
};
