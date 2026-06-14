import assert from "node:assert/strict";
import test from "node:test";

import type { CartItem, CompareContext } from "@quickiest/shared";

import { bbnowConnector } from "./bbnow.js";

const context: CompareContext = {
  clientDeviceId: "bbnow-malformed-test-device",
  location: { pincode: "560017" }
};

const runBbNowWithMockedListing = async (
  item: CartItem,
  responseBody: string,
  contentType: string
): Promise<Awaited<ReturnType<typeof bbnowConnector.fetchPriceForItem>>> => {
  const previousFetch = globalThis.fetch;
  const previousCookie = process.env.BBNOW_COOKIE;
  const previousGap = process.env.BBNOW_LISTING_GAP_MS;
  const previousMaxSlugs = process.env.BBNOW_MAX_SLUGS_PER_ITEM;

  process.env.BBNOW_COOKIE = "csrftoken=test; _bb_pin_code=560017";
  process.env.BBNOW_LISTING_GAP_MS = "0";
  process.env.BBNOW_MAX_SLUGS_PER_ITEM = "2";

  globalThis.fetch = (async (..._args: Parameters<typeof fetch>) =>
    new Response(responseBody, {
      status: 200,
      headers: { "content-type": contentType }
    })) as typeof fetch;

  try {
    return await bbnowConnector.fetchPriceForItem(item, context);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousCookie === undefined) {
      delete process.env.BBNOW_COOKIE;
    } else {
      process.env.BBNOW_COOKIE = previousCookie;
    }
    if (previousGap === undefined) {
      delete process.env.BBNOW_LISTING_GAP_MS;
    } else {
      process.env.BBNOW_LISTING_GAP_MS = previousGap;
    }
    if (previousMaxSlugs === undefined) {
      delete process.env.BBNOW_MAX_SLUGS_PER_ITEM;
    } else {
      process.env.BBNOW_MAX_SLUGS_PER_ITEM = previousMaxSlugs;
    }
  }
};

test("BBNow hides raw parse errors for truncated JSON listing payload", async () => {
  const row = await runBbNowWithMockedListing(
    {
      id: "bbnow-truncated-json",
      name: "Aashirvaad High Fibre Atta with Multigrains",
      quantity: 1
    },
    '{"tabs": [',
    "application/json"
  );

  assert.equal(row.platform, "bbnow");
  assert.equal(row.available, false);
  const reason = row.reason ?? "";
  assert.match(reason, /BigBasket vendor malformed response/i);
  assert.match(reason, /truncated listing json/i);
  assert.doesNotMatch(reason, /Unexpected end of JSON input/i);
});

test("BBNow marks non-JSON listing payload as vendor malformed", async () => {
  const row = await runBbNowWithMockedListing(
    {
      id: "bbnow-non-json",
      name: "Aashirvaad High Fibre Atta with Multigrains",
      quantity: 1
    },
    "<!doctype html><html><body>Access denied</body></html>",
    "text/html"
  );

  assert.equal(row.platform, "bbnow");
  assert.equal(row.available, false);
  const reason = row.reason ?? "";
  assert.match(reason, /BigBasket vendor malformed response/i);
  assert.match(reason, /non-JSON listing payload/i);
  assert.doesNotMatch(reason, /Unexpected end of JSON input/i);
});
