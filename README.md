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
