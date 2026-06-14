# QuickCommerce Price Compare

A starter monorepo that compares a single cart across multiple quick-commerce
platforms. The backend exposes comparison endpoints, while the web app lets
users build a cart, select platforms, and view totals.

## Apps

- `apps/web`: Next.js web UI.
- `apps/api`: Express API for price comparison and handoff links.
- `packages/shared`: Shared types for cart items and price responses.

## Getting started

1. Install dependencies (root workspace):
   - `npm install`
2. Start the API:
   - `npm run dev:api`
3. Start the web app in another terminal:
   - `npm run dev:web`

The web app expects the API at `http://localhost:4000`. Override with:

```
NEXT_PUBLIC_API_BASE=http://localhost:4000
```

Instamart scraping uses Swiggy's public API with default Bangalore coordinates.
Override with:

```
SWIGGY_LAT=12.9611
SWIGGY_LNG=77.6387
```

If Swiggy blocks requests, you can pass a browser session cookie:

```
SWIGGY_COOKIE="your_cookie_here"
```

Optional override:

```
SWIGGY_USER_AGENT="your user agent"
```

Instamart category listing API override (optional):

```
SWIGGY_STORE_ID=1395722
SWIGGY_CATEGORY_NAME="Health and Pharma"
SWIGGY_TAXONOMY_TYPE="taxonomy 14"
SWIGGY_MATCHER="fdee78eed8c8f9dg9egb8d7"
SWIGGY_MATCHER_CATEGORY="fdee78eed8c8f9dg9egb8d7"
SWIGGY_MATCHER_ITEM="gcgf78eed8c8g8eceb8ggc7"
SWIGGY_DEVICE_ID="771d9bf8-a1ad-4e81-b247-3edba7e0d83a"
SWIGGY_BUILD_VERSION="2.337.0"
SWIGGY_REFERER="https://www.swiggy.com/instamart/category-listing?..."
SWIGGY_REFERER_CATEGORY="https://www.swiggy.com/instamart/category-listing?..."
SWIGGY_REFERER_ITEM="https://www.swiggy.com/instamart/item/..."
```

**Search (dynamic, per cart line):** the API calls  
`GET /api/instamart/search/suggest-items/v2?query=<item>&storeId=...` first.  
Import a curl from the Instamart search box to capture matcher + referer + optional `trackingId`:

```
SWIGGY_MATCHER_SEARCH="89f8b8eed8ce9977cde9c7f"
SWIGGY_REFERER_SEARCH_SUGGEST="https://www.swiggy.com/instamart/search?custom_back=true"
SWIGGY_TRACKING_ID="_h316v7ucy"
```

(`SWIGGY_TRACKING_ID` is optional; omit it if your session works without it.)

Enable item detail fetch (requires store ID + cookies):

```
SWIGGY_USE_ITEM_ENDPOINT=true
```

You can copy `apps/api/.env.example` to `apps/api/.env` and fill in values.

The API also calls `GET /api/instamart/home/v2` (this is what the current Instamart web
client uses; the legacy `/api/instamart/home` path returns 404).

### Import Swiggy curl into `.env`

Paste a working `curl` from DevTools and generate `apps/api/.env` automatically:

```
pbpaste | npm run -w apps/api import:swiggy-curl
```

Or pass a file:

```
npm run -w apps/api import:swiggy-curl -- ./swiggy.curl
```

Re-running the importer **merges** into the existing `apps/api/.env` (it won't wipe
`SWIGGY_CATEGORY_NAME` if your latest curl is only an item PDP request).

## Instamart session pool (Playwright)

To keep cookies fresh without manual copy/paste, use Playwright to open
Instamart once, select location, and save cookies:

```
npm run -w apps/api refresh:instamart
```

This saves cookies in `apps/api/.cache/swiggy-cookies.json`, which the API reads
automatically on subsequent requests.

## API endpoints

- `GET /api/price/platforms` — list supported platforms.
- `POST /api/price/compare` — compare cart prices.
- `POST /api/cart/handoff` — build cart handoff links.

Example request:

```
curl -X POST http://localhost:4000/api/price/compare \
  -H "Content-Type: application/json" \
  -d '{"items":[{"id":"1","name":"Milk","quantity":1}],"platforms":["zepto","blinkit"]}'
```

For **Zepto**, send browse cart line ids as `zepto:<listingId>` (same `id` as add-to-cart from search results). The API runs user-search with that id as `query` first, then matches `id` / `productId` / `storeProductId` / `sku` / `objectId` in the response before falling back to name search:

```
curl -X POST http://localhost:4000/api/price/compare \
  -H "Content-Type: application/json" \
  -d '{"items":[{"id":"zepto:YOUR_STORE_PRODUCT_ID","name":"Milk full name","quantity":2}],"platforms":["zepto"]}'
```

## BigBasket (BBNow) API contract

The connector uses BigBasket's listing-svc v2 endpoint.

### Endpoint

```
GET https://www.bigbasket.com/listing-svc/v2/products?type=ps&slug={slug}&page=1&bucket_id=72
```

Required headers: `Cookie` (session), `User-Agent`, `x-entry-context: bbnow`,
`x-channel: BB-PWA`, `common-client-static-version: 101`.

### Response structure

```
{
  tabs: [
    {
      product_info: {
        products: [ <Product>, ... ]
      }
    }
  ]
}
```

### Product object — key fields

| Field | Example | Notes |
|-------|---------|-------|
| `brand` | `{ name: "Amul", slug: "amul" }` | Brand info. |
| `desc` | `"Gold Full Cream Milk"` | Short product title (does NOT include quantity). |
| `w` | `"500 ml"` or `"1 L"` | **Authoritative** quantity/weight string. Use this to match the cart line's size. |
| `absolute_url` | `"/pd/40175764/amul-amul-gold-1-l/"` | PDP path. Contains SEO slug with brand + title. |
| `images` | `[{ s, m, l, xl, xxl }]` | Array of image dicts — `m` is medium res. |
| `pricing.discount.prim_price.sp` | `"32"` | Selling price (string — parse to float). |
| `pricing.discount.mrp` | `"32"` | MRP (string). |
| `parent_info` | `{ parent_id, child_id, is_default, ... }` | Links this SKU to its parent product group. |
| `children` | `[ <Product>, ... ]` | **Other variants** of the same product (e.g. 1L sibling of a 500ml SKU). |

### Variant matching — the `w` + `children` + `parent_info` relationship

This is the most important part for correct pricing:

1. Each product in `tabs.product_info.products` represents **one SKU** (e.g. Amul Gold 500 ml).
2. Its `w` field is the **definitive** quantity: `"500 ml"`, `"1 L"`, `"200 g"`, etc.
3. `children` contains **sibling variants** of the same product line (e.g. the 1L version).
   Each child is a full product object with its own `w`, `pricing`, `absolute_url`, etc.
4. `parent_info` links the SKU to its product group:
   - `parent_id` = the "canonical" product ID of the group
   - `child_id` = this specific SKU's ID
   - `is_default` = `1` if this is the default variant shown on the listing page
5. To match the correct variant for a cart line like "Amul Gold 500 ml":
   - Collect the product **and** all its `children` as candidates.
   - Compare each candidate's `w` against the cart line's parsed quantity.
   - A 500ml cart line should pick the candidate with `w = "500 ml"`, NOT the
     child with `w = "1 L"` (which would have a different price).

### Example: Amul Gold 500 ml vs 1 L

```
Product (from listing):
  w: "500 ml"     ← the SKU we see first
  desc: "Gold Full Cream Milk"
  pricing.discount.prim_price.sp: "32"
  children: [
    {
      w: "1 L"    ← sibling variant
      desc: "Gold"
      pricing.discount.prim_price.sp: "65"
      absolute_url: "/pd/40175764/amul-amul-gold-1-l/"
    }
  ]
```

If the user's cart says "Amul Gold **500 ml**", the connector must return Rs.32
(the 500ml SKU), not Rs.65 (the 1L child).

### Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `GEMINI_API_KEY` | _(empty)_ | Google AI Studio API key for Gemini-powered product normalization. |
| `GEMINI_MODEL` | `gemini-1.5-flash` | Gemini model name for normalization calls. |
| `AI_MATCH_ENABLED` | `1` | Set to `0` to disable Gemini-assisted matching. |
| `BBNOW_COOKIE` | _(auto-bootstrap)_ | Full cookie string from a logged-in bigbasket.com session. |
| `BBNOW_USER_AGENT` | Chrome UA | Browser User-Agent to send. |
| `BBNOW_BUCKET_ID` | `72` | Listing bucket ID (serviceability zone). |
| `BBNOW_ROTATE_CSRF` | `false` | Rotate `csrftoken` on each request (experimental). |
| `BBNOW_LISTING_GAP_MS` | `350` | Delay between sequential listing slug fetches. |
| `BBNOW_LISTING_429_RETRIES` | `4` | Max retries on HTTP 429. |

## Current limitations

- Instamart uses a best-effort HTML scrape; results may be blocked or empty
  depending on Swiggy protections.
- Other connectors return placeholder results until API or scraping integrations
  are wired in.
- Deep links open platform search pages for the first item; users must add the
  rest of the cart manually.
- Playwright automation is stubbed in `apps/api/src/handoff/automation.ts`.

## Next steps

- Add real pricing connectors per platform (API, partner feed, or scraping).
- Implement full cart handoff flows (deep links or automation).
- Add user accounts if you want persistent carts across devices.
