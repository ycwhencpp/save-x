import { randomUUID } from "crypto";
import { http1WithCurlFallback } from "../lib/curlHttp.js";
import { buildSearchUrl, productNameMatchesSearchQuery } from "./utils.js";
const currency = "INR";
/** Zepto BFF search (v3). */
const searchUrl = "https://bff-gateway.zepto.com/user-search-service/api/v3/search";
const lmsGetPageUrl = "https://bff-gateway.zepto.com/lms/api/v2/get_page";
/** Search POST body — session matches search headers (same as LMS curl). */
const zeptoSearchUserSessionId = "c67a7eb4-b8b9-4766-add8-f905a0254c23";
/** LMS get_page — headers copied verbatim from a working browser curl (store resolution). */
const zeptoLmsGetPageHeaders = {
    accept: "application/json, text/plain, */*",
    "accept-language": "en-GB,en;q=0.6",
    app_sub_platform: "WEB",
    app_version: "15.8.4",
    appversion: "15.8.4",
    auth_from_cookie: "true",
    auth_revamp_flow: "v2",
    device_id: "802b7b52-2e18-42be-8959-bc455613b837",
    deviceid: "802b7b52-2e18-42be-8959-bc455613b837",
    marketplace_type: "SUPER_SAVER",
    origin: "https://www.zepto.com",
    platform: "WEB",
    priority: "u=1, i",
    referer: "https://www.zepto.com/",
    "request-signature": "deee273db9c34724b6b5220ade993ecc66c3ddc4b794cfb776bcd64c521e9e0e",
    request_id: "869dc4a5-d861-4a66-8ee9-a50e68fbc92d",
    requestid: "869dc4a5-d861-4a66-8ee9-a50e68fbc92d",
    "sec-ch-ua": '"Brave";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
    "sec-ch-ua-mobile": "?1",
    "sec-ch-ua-platform": '"Android"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-site",
    "sec-gpc": "1",
    session_id: "c67a7eb4-b8b9-4766-add8-f905a0254c23",
    sessionid: "c67a7eb4-b8b9-4766-add8-f905a0254c23",
    source: "DIRECT",
    tenant: "ZEPTO",
    "user-agent": "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36"
};
/** user-search v3 — headers from working curl except store_* (filled from LMS). */
const zeptoSearchHeadersBase = {
    accept: "application/json, text/plain, */*",
    "accept-language": "en-GB,en;q=0.6",
    app_sub_platform: "WEB",
    app_version: "15.8.4",
    appversion: "15.8.4",
    auth_from_cookie: "true",
    auth_revamp_flow: "v2",
    "content-type": "application/json",
    device_id: "802b7b52-2e18-42be-8959-bc455613b837",
    deviceid: "802b7b52-2e18-42be-8959-bc455613b837",
    origin: "https://www.zepto.com",
    platform: "WEB",
    priority: "u=1, i",
    referer: "https://www.zepto.com/",
    "sec-ch-ua": '"Brave";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
    "sec-ch-ua-mobile": "?1",
    "sec-ch-ua-platform": '"Android"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-site",
    "sec-gpc": "1",
    session_id: "c67a7eb4-b8b9-4766-add8-f905a0254c23",
    sessionid: "c67a7eb4-b8b9-4766-add8-f905a0254c23",
    source: "DIRECT",
    tenant: "ZEPTO",
    "user-agent": "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36"
};
const staticZeptoStores = () => ({
    storeId: "b4dc8d65-ed2e-4142-81b6-373982b13500",
    storeIds: "b4dc8d65-ed2e-4142-81b6-373982b13500,0059ff6a-7eb0-477a-a7f5-69256f2c444b",
    storeEtas: '{"b4dc8d65-ed2e-4142-81b6-373982b13500":-1,"0059ff6a-7eb0-477a-a7f5-69256f2c444b":-1}'
});
const nameKeys = ["name", "title", "productName", "displayName"];
const priceKeys = [
    "discountedSellingPrice",
    "sellingPrice",
    "salePrice",
    "finalPrice",
    "price"
];
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const ZEPTO_LOG_JSON_MAX = 400_000;
const logZeptoJson = (label, payload) => {
    const text = JSON.stringify(payload, null, 2);
    if (text.length <= ZEPTO_LOG_JSON_MAX) {
        console.log(label, text);
        return;
    }
    console.log(label, `${text.slice(0, ZEPTO_LOG_JSON_MAX)}\n... [zepto log truncated, ${text.length} chars total]`);
};
/** Zepto usually returns rupees; some payloads use integer paise (e.g. 2850 → 28.5). */
const normalizeRupee = (n) => n > 1_000 && Number.isInteger(n) ? n / 100 : n;
const coercePrice = (r) => {
    for (const key of priceKeys) {
        const v = r[key];
        if (typeof v === "number" && Number.isFinite(v) && v > 0) {
            return normalizeRupee(v);
        }
        if (typeof v === "string") {
            const parsed = Number.parseFloat(v.replace(/,/g, ""));
            if (Number.isFinite(parsed) && parsed > 0) {
                return normalizeRupee(parsed);
            }
        }
    }
    return null;
};
const pickName = (r) => {
    for (const key of nameKeys) {
        const v = r[key];
        if (typeof v === "string" && v.trim().length > 0) {
            return v.trim();
        }
    }
    return null;
};
const extractProductMatch = (r, query) => {
    const q = query.toLowerCase().trim();
    if (!q) {
        return null;
    }
    const nested = r.storeProduct;
    if (isRecord(nested)) {
        const inner = extractProductMatch(nested, query);
        if (inner) {
            return inner;
        }
    }
    /** SEARCH grid rows: `items[]` → `{ productResponse: { product.name, sellingPrice, … } }`. */
    const productResponse = r.productResponse;
    if (isRecord(productResponse)) {
        const prod = productResponse.product;
        const forMatch = { ...productResponse };
        if (isRecord(prod)) {
            const fromProduct = pickName(prod);
            if (fromProduct) {
                forMatch.name = fromProduct;
            }
        }
        const inner = extractProductMatch(forMatch, query);
        if (inner) {
            return inner;
        }
    }
    const name = pickName(r);
    if (!name || !productNameMatchesSearchQuery(name, query)) {
        return null;
    }
    const price = coercePrice(r);
    if (price === null) {
        return null;
    }
    return { name, price };
};
/** Product rows may be a top-level array or nested under `data` (Zepto layout varies). */
const productRowsFromWidgetData = (widgetData) => {
    if (Array.isArray(widgetData)) {
        return widgetData;
    }
    if (!isRecord(widgetData)) {
        return [];
    }
    const keys = [
        "products",
        "items",
        "productList",
        "storeProducts",
        "data",
        "results"
    ];
    for (const k of keys) {
        const v = widgetData[k];
        if (Array.isArray(v)) {
            return v;
        }
    }
    for (const v of Object.values(widgetData)) {
        if (Array.isArray(v) && v.length > 0 && isRecord(v[0])) {
            return v;
        }
    }
    return [];
};
/** Search PRODUCT_GRID: `data` → `resolver` → `data` → `items[]`. */
const productRowsFromSearchGridWidget = (widgetData) => {
    if (isRecord(widgetData)) {
        const resolver = widgetData.resolver;
        if (isRecord(resolver)) {
            const inner = resolver.data;
            if (isRecord(inner) && Array.isArray(inner.items)) {
                return inner.items;
            }
        }
    }
    return productRowsFromWidgetData(widgetData);
};
/** Zepto search wraps `layout` at root or under `data` (BFF envelope). */
const zeptoLayoutFromPayload = (root) => {
    if (Array.isArray(root.layout)) {
        return root.layout;
    }
    const inner = root.data;
    if (isRecord(inner) && Array.isArray(inner.layout)) {
        return inner.layout;
    }
    return null;
};
/** Flatten Zepto grid row (`productResponse`, `storeProduct`) for name/price/image without query filter. */
const flattenZeptoGridRow = (row) => {
    const merged = { ...row };
    delete merged.productResponse;
    delete merged.storeProduct;
    const pr = row.productResponse;
    if (isRecord(pr)) {
        Object.assign(merged, pr);
        const prod = pr.product;
        if (isRecord(prod)) {
            Object.assign(merged, prod);
        }
    }
    const sp = row.storeProduct;
    if (isRecord(sp)) {
        Object.assign(merged, flattenZeptoGridRow(sp));
    }
    return merged;
};
const imageKeys = [
    "imageUrl",
    "heroImageUrl",
    "primaryImageUrl",
    "thumbnailImage",
    "thumbnail",
    "image"
];
const pickImageUrl = (r) => {
    for (const key of imageKeys) {
        const v = r[key];
        if (typeof v === "string" && (v.startsWith("http") || v.startsWith("//"))) {
            return v.startsWith("//") ? `https:${v}` : v;
        }
    }
    const images = r.images;
    if (Array.isArray(images) && images.length > 0 && isRecord(images[0])) {
        const first = images[0];
        for (const key of ["url", "path", "uri"]) {
            const u = first[key];
            if (typeof u === "string" && (u.startsWith("http") || u.startsWith("//"))) {
                return u.startsWith("//") ? `https:${u}` : u;
            }
        }
    }
    return undefined;
};
const pickStableProductId = (flat, index, name) => {
    for (const key of ["id", "productId", "storeProductId", "sku", "objectId"]) {
        const v = flat[key];
        if (typeof v === "string" && v.length > 0) {
            return `zepto:${v}`;
        }
    }
    return `zepto-synth:${index}:${name.slice(0, 48)}`;
};
const extractListingProduct = (row, index) => {
    const flat = flattenZeptoGridRow(row);
    const name = pickName(flat);
    const price = coercePrice(flat);
    if (!name || price === null) {
        return null;
    }
    const id = pickStableProductId(flat, index, name);
    const cat = typeof flat.category === "string"
        ? flat.category
        : typeof flat.categoryName === "string"
            ? flat.categoryName
            : undefined;
    return {
        id,
        name,
        price,
        currency,
        imageUrl: pickImageUrl(flat),
        category: cat
    };
};
/** Collect priced rows from Zepto SHOW_ALL_RESULTS layout (no per-row query filter). */
export const collectZeptoSearchProducts = (data, max = 48) => {
    if (!isRecord(data)) {
        return [];
    }
    const layout = zeptoLayoutFromPayload(data);
    if (!layout) {
        return [];
    }
    const out = [];
    const seen = new Set();
    for (const widget of layout) {
        if (!isRecord(widget))
            continue;
        const wid = widget.widgetId;
        const wname = widget.widgetName?.toString() ?? "";
        const isSearchGrid = wid === "PRODUCT_GRID" && wname.startsWith("SEARCHED_PRODUCTS");
        if (!isSearchGrid) {
            continue;
        }
        const rows = productRowsFromSearchGridWidget(widget.data);
        for (const product of rows) {
            if (!isRecord(product))
                continue;
            const item = extractListingProduct(product, out.length);
            if (!item)
                continue;
            const dedupeKey = `${item.id}|${item.name}|${item.price}`;
            if (seen.has(dedupeKey))
                continue;
            seen.add(dedupeKey);
            out.push(item);
            if (out.length >= max) {
                return out;
            }
        }
    }
    return out;
};
/** Extract products from layout → PRODUCT_GRID + SEARCHED_PRODUCTS_* → data.resolver.data.items. */
const extractFromProductGrid = (data, query) => {
    if (!isRecord(data))
        return null;
    const layout = zeptoLayoutFromPayload(data);
    if (!layout)
        return null;
    for (const widget of layout) {
        if (!isRecord(widget))
            continue;
        const id = widget.widgetId;
        const name = widget.widgetName?.toString() ?? "";
        const isSearchGrid = id === "PRODUCT_GRID" && name.startsWith("SEARCHED_PRODUCTS");
        if (!isSearchGrid) {
            continue;
        }
        const rows = productRowsFromSearchGridWidget(widget.data);
        for (const product of rows) {
            if (!isRecord(product))
                continue;
            const match = extractProductMatch(product, query);
            if (match)
                return match;
        }
    }
    return null;
};
const walkForZeptoProduct = (node, query, depth = 0) => {
    if (depth > 14 || node === null || node === undefined) {
        return null;
    }
    if (isRecord(node)) {
        const gridMatch = extractFromProductGrid(node, query);
        if (gridMatch)
            return gridMatch;
        const hit = extractProductMatch(node, query);
        if (hit) {
            return hit;
        }
        for (const value of Object.values(node)) {
            const found = walkForZeptoProduct(value, query, depth + 1);
            if (found) {
                return found;
            }
        }
    }
    else if (Array.isArray(node)) {
        for (const entry of node) {
            const found = walkForZeptoProduct(entry, query, depth + 1);
            if (found) {
                return found;
            }
        }
    }
    return null;
};
const buildEtasJson = (primary, secondaries, view) => {
    const map = {};
    for (const id of [primary, ...secondaries]) {
        const entry = view?.[id];
        const eta = isRecord(entry) && typeof entry.etaInMinutes === "number"
            ? entry.etaInMinutes
            : null;
        map[id] =
            eta !== null && Number.isFinite(eta) ? Math.round(eta) : -1;
    }
    return JSON.stringify(map);
};
/** Resolve primary + secondary store IDs and ETAs from LMS using coordinates. */
const fetchStoresFromLms = async (lat, lng) => {
    const params = new URLSearchParams({
        latitude: String(lat),
        longitude: String(lng),
        page_type: "HOME",
        version: "v2",
        show_new_eta_banner: "true",
        page_size: "3",
        enforce_platform_type: "WEB"
    });
    try {
        const { statusCode, body: raw } = await http1WithCurlFallback({
            url: `${lmsGetPageUrl}?${params}`,
            method: "GET",
            headers: { ...zeptoLmsGetPageHeaders },
            timeoutMs: 12_000,
            logLabel: "zepto-lms"
        });
        if (statusCode < 200 || statusCode >= 300) {
            console.log("[zepto] lms non-2xx", statusCode, raw.slice(0, 150));
            return null;
        }
        const data = JSON.parse(raw);
        console.log("[zepto] lms get_page request lat/lng:", lat, lng);
        logZeptoJson("[zepto] lms get_page response:", data);
        const ssr = data.storeServiceableResponse;
        if (!ssr || ssr.serviceable !== true) {
            console.log("[zepto] lms not serviceable", ssr);
            return null;
        }
        const storeId = typeof ssr.storeId === "string" ? ssr.storeId : null;
        if (!storeId) {
            return null;
        }
        const secondaryRaw = ssr.secondaryStoreIds;
        const secondaries = Array.isArray(secondaryRaw)
            ? secondaryRaw.filter((x) => typeof x === "string")
            : [];
        const storeIds = [storeId, ...secondaries].join(",");
        const info = data.storeServiceableInfo;
        const view = isRecord(info)
            ? info.storeServiceabilityView
            : undefined;
        const storeEtas = buildEtasJson(storeId, secondaries, view);
        console.log("[zepto] lms resolved stores", storeId, secondaries.length, "secondary");
        return { storeId, storeIds, storeEtas };
    }
    catch (error) {
        console.log("[zepto] lms fetch failed", error instanceof Error ? error.message : error);
        return null;
    }
};
const resolveZeptoStores = async (context) => {
    const lat = context.location?.lat;
    const lng = context.location?.lng;
    if (lat !== undefined &&
        lng !== undefined &&
        Number.isFinite(lat) &&
        Number.isFinite(lng)) {
        const fromLms = await fetchStoresFromLms(lat, lng);
        if (fromLms) {
            return fromLms;
        }
    }
    return staticZeptoStores();
};
const fetchZeptoSearch = async (query, headers) => {
    // SHOW_ALL_RESULTS yields priced PRODUCT_GRID; AUTOSUGGEST is suggestions-only.
    const payload = JSON.stringify({
        query: query.trim(),
        pageNumber: 0,
        mode: "SHOW_ALL_RESULTS",
        userSessionId: zeptoSearchUserSessionId
    });
    const { statusCode, body: raw } = await http1WithCurlFallback({
        url: searchUrl,
        method: "POST",
        headers,
        body: payload,
        timeoutMs: 15_000,
        logLabel: "zepto-search"
    });
    if (statusCode < 200 || statusCode >= 300) {
        console.log("[zepto] non-2xx", statusCode, raw.slice(0, 200));
        throw new Error(`HTTP ${statusCode}`);
    }
    if (raw === "invalid request") {
        throw new Error("invalid request (check Zepto headers / session)");
    }
    const parsed = JSON.parse(raw);
    console.log("[zepto] user-search v3 query:", query.trim());
    logZeptoJson("[zepto] user-search v3 response:", parsed);
    return parsed;
};
const buildSearchHeaders = (stores) => {
    const requestId = randomUUID();
    return {
        ...zeptoSearchHeadersBase,
        request_id: requestId,
        requestid: requestId,
        store_id: stores.storeId,
        storeid: stores.storeId,
        store_ids: stores.storeIds,
        store_etas: stores.storeEtas
    };
};
/** Zepto browse: search + collect priced grid rows (for HTTP search API). */
export async function zeptoSearchProducts(context, query, max = 48) {
    const q = query.trim();
    if (!q) {
        return [];
    }
    const stores = await resolveZeptoStores(context);
    const headers = buildSearchHeaders(stores);
    const data = await fetchZeptoSearch(q, headers);
    return collectZeptoSearchProducts(data, max);
}
const fetchZeptoPrice = async (item, stores) => {
    const headers = buildSearchHeaders(stores);
    try {
        const data = await fetchZeptoSearch(item.name, headers);
        const match = walkForZeptoProduct(data, item.name);
        if (!match) {
            return {
                platform: "zepto",
                available: false,
                price: null,
                currency,
                productName: item.name,
                reason: "No priced product matched in Zepto search response"
            };
        }
        return {
            platform: "zepto",
            available: true,
            price: match.price * item.quantity,
            currency,
            productName: match.name
        };
    }
    catch (error) {
        return {
            platform: "zepto",
            available: false,
            price: null,
            currency,
            productName: item.name,
            reason: error instanceof Error ? error.message : "Zepto request failed"
        };
    }
};
export const zeptoConnector = {
    info: {
        id: "zepto",
        label: "Zepto",
        homepage: "https://www.zepto.com"
    },
    fetchPrices: async (items, context) => {
        const stores = await resolveZeptoStores(context);
        return Promise.all(items.map((item) => fetchZeptoPrice(item, stores)));
    },
    buildHandoffLink: (items) => {
        const query = items[0]?.name;
        const search = query ? buildSearchUrl("zepto", query) : null;
        return {
            platform: "zepto",
            url: search ?? "https://www.zepto.com",
            method: search ? "deeplink" : "manual",
            note: search
                ? `Search Zepto for "${query}" then add remaining items.`
                : "Open Zepto and add items manually."
        };
    }
};
