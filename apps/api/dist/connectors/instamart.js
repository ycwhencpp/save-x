import { fetchPriceForItemWithCacheAndLimit } from "./itemFetch.js";
import { productNameMatchesSearchQuery } from "./utils.js";
import { buildSearchUrl } from "./utils.js";
const currency = "INR";
const fetchSwiggyJson = async (url, headers) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch(url, {
            signal: controller.signal,
            headers
        });
        const wafAction = response.headers.get("x-amzn-waf-action");
        if (wafAction?.toLowerCase().includes("challenge")) {
            const errorBody = await response.text();
            console.log("[instamart] waf challenge", response.status, wafAction, errorBody);
            throw new Error(`WAF challenge (${response.status})`);
        }
        if (response.status < 200 || response.status >= 300) {
            const errorBody = await response.text();
            console.log("[instamart] non-2xx response", response.status, errorBody);
            throw new Error(`HTTP ${response.status}`);
        }
        const raw = await response.text();
        if (!raw) {
            throw new Error("Empty response body");
        }
        if (raw.includes('"statusCode":"ERR_')) {
            console.log("[instamart] swiggy error json", raw);
            throw new Error("Swiggy returned an error payload");
        }
        return JSON.parse(raw);
    }
    finally {
        clearTimeout(timeout);
    }
};
const priceKeys = ["price", "offerPrice", "finalPrice", "final_price", "mrp"];
const coerceNumber = (value) => {
    if (typeof value === "number" && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === "string") {
        const cleaned = value.replace(/[^0-9.]/g, "");
        const parsed = Number.parseFloat(cleaned);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
};
/** Swiggy Instamart money: `{ currencyCode, units: "190", nanos: 0 }` */
const coerceMoney = (value) => {
    if (value && typeof value === "object" && "units" in value) {
        const rec = value;
        const units = coerceNumber(rec.units);
        const nanos = typeof rec.nanos === "number" && Number.isFinite(rec.nanos)
            ? rec.nanos
            : 0;
        if (units !== null) {
            return units + nanos / 1_000_000_000;
        }
    }
    return coerceNumber(value);
};
const normalizeRupee = (amount) => amount > 1000 ? amount / 100 : amount;
const priceFromInstamartVariation = (record) => {
    const variations = record.variations;
    if (!Array.isArray(variations) || variations.length === 0) {
        return null;
    }
    const v0 = variations[0];
    if (!v0 || typeof v0 !== "object") {
        return null;
    }
    const priceBlock = v0.price;
    if (!priceBlock || typeof priceBlock !== "object") {
        return null;
    }
    const pb = priceBlock;
    const offer = coerceMoney(pb.offerPrice);
    if (offer !== null) {
        return normalizeRupee(offer);
    }
    const mrp = coerceMoney(pb.mrp);
    if (mrp !== null) {
        return normalizeRupee(mrp);
    }
    return null;
};
const extractCandidate = (node, query) => {
    if (!node || typeof node !== "object") {
        return null;
    }
    const record = node;
    const nameValue = record.name ??
        record.title ??
        record.displayName ??
        record.itemName ??
        record.productName ??
        record.label;
    if (typeof nameValue !== "string" ||
        !productNameMatchesSearchQuery(nameValue, query)) {
        return null;
    }
    const instamartPrice = priceFromInstamartVariation(record);
    if (instamartPrice !== null) {
        const idValue = record.id ??
            record.productId ??
            record.parentProductId ??
            record.itemId ??
            record.skuId;
        return {
            name: nameValue,
            price: instamartPrice,
            id: typeof idValue === "string" ? idValue : undefined
        };
    }
    for (const key of priceKeys) {
        if (key in record) {
            const raw = record[key];
            const price = coerceMoney(raw);
            if (price !== null) {
                const normalizedPrice = normalizeRupee(price);
                const idValue = record.id ?? record.productId ?? record.itemId ?? record.skuId;
                return {
                    name: nameValue,
                    price: normalizedPrice,
                    id: typeof idValue === "string" ? idValue : undefined
                };
            }
        }
    }
    return null;
};
const walkForCandidate = (node, query, depth = 0) => {
    if (depth > 10 || node === null || node === undefined) {
        return null;
    }
    const candidate = extractCandidate(node, query);
    if (candidate) {
        return candidate;
    }
    if (Array.isArray(node)) {
        for (const entry of node) {
            const result = walkForCandidate(entry, query, depth + 1);
            if (result) {
                return result;
            }
        }
    }
    else if (typeof node === "object") {
        for (const value of Object.values(node)) {
            const result = walkForCandidate(value, query, depth + 1);
            if (result) {
                return result;
            }
        }
    }
    return null;
};
const collectProducts = (node, results) => {
    if (!node || typeof node !== "object") {
        return;
    }
    const record = node;
    if (record.name && record.price) {
        const name = String(record.name);
        const price = coerceNumber(record.price);
        if (price !== null) {
            results[name] = price > 1000 ? price / 100 : price;
        }
    }
    if (Array.isArray(node)) {
        for (const entry of node) {
            collectProducts(entry, results);
        }
        return;
    }
    for (const value of Object.values(record)) {
        collectProducts(value, results);
    }
};
const extractFirstPrice = (node, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 7) {
        return null;
    }
    const record = node;
    for (const key of priceKeys) {
        if (key in record) {
            const price = coerceNumber(record[key]);
            if (price !== null) {
                return {
                    name: "Instamart item",
                    price: price > 1000 ? price / 100 : price
                };
            }
        }
    }
    if (Array.isArray(node)) {
        for (const entry of node) {
            const result = extractFirstPrice(entry, depth + 1);
            if (result) {
                return result;
            }
        }
        return null;
    }
    for (const value of Object.values(record)) {
        const result = extractFirstPrice(value, depth + 1);
        if (result) {
            return result;
        }
    }
    return null;
};
const fetchInstamartPrice = async (item, context) => {
    const searchUrl = buildSearchUrl("instamart", item.name);
    if (!searchUrl) {
        return {
            platform: "instamart",
            available: false,
            price: null,
            currency,
            productName: item.name,
            reason: "Search URL unavailable"
        };
    }
    const defaultLat = 12.9611;
    const defaultLng = 77.6387;
    const latNum = context.location?.lat ?? defaultLat;
    const lngNum = context.location?.lng ?? defaultLng;
    const lat = String(latNum);
    const lng = String(lngNum);
    const storeId = undefined;
    const categoryName = undefined;
    const taxonomyType = undefined;
    const useCategoryListing = false;
    const matcher = undefined;
    const matcherCategory = undefined;
    const matcherItem = undefined;
    const deviceId = context.clientDeviceId.trim() || "swiggy-device-id";
    const buildVersion = undefined;
    const useItemEndpoint = false;
    const referer = "https://www.swiggy.com/instamart";
    const refererCategory = undefined;
    const refererItem = undefined;
    const refererSearchTemplate = "https://www.swiggy.com/instamart/search?query={query}";
    /** Referer for XHR to suggest-items (matches Instamart search page). */
    const refererSearchSuggest = "https://www.swiggy.com/instamart/search?custom_back=true";
    const matcherSearch = undefined;
    const trackingId = "";
    const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
    const cookie = undefined;
    const buildHeaders = (overrides = {}) => {
        const headers = {
            "User-Agent": userAgent,
            Accept: "*/*",
            "Accept-Language": "en-IN,en;q=0.9",
            "Content-Type": "application/json",
            Referer: referer,
            Origin: "https://www.swiggy.com",
            "X-Requested-With": "XMLHttpRequest"
        };
        for (const [k, v] of Object.entries(overrides)) {
            if (v !== undefined) {
                headers[k] = v;
            }
        }
        if (deviceId) {
            headers["x-device-id"] = deviceId;
        }
        if (buildVersion) {
            headers["x-build-version"] = buildVersion;
        }
        if (cookie) {
            headers.Cookie = cookie;
        }
        return headers;
    };
    /** Browser-like headers Swiggy often expects for search XHR (reduces WAF issues). */
    const searchXHRHeaders = () => ({
        "sec-ch-ua": '"Chromium";v="147", "Not.A/Brand";v="8"',
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"iOS"',
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-origin",
        priority: "u=1, i"
    });
    const fetches = [];
    const encodedQuery = encodeURIComponent(item.name.trim());
    // Primary: typeahead / search suggestions (dynamic query per cart line).
    if (storeId) {
        const suggestBase = `https://www.swiggy.com/api/instamart/search/suggest-items/v2?query=${encodedQuery}&storeId=${storeId}&primaryStoreId=${storeId}&secondaryStoreId=`;
        const suggestUrl = trackingId
            ? `${suggestBase}&trackingId=${encodeURIComponent(trackingId)}`
            : suggestBase;
        fetches.push({
            url: suggestUrl,
            headers: buildHeaders({
                ...searchXHRHeaders(),
                ...(matcherSearch ? { matcher: matcherSearch } : {}),
                Referer: refererSearchSuggest,
                "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8"
            })
        });
    }
    if (useCategoryListing && storeId && categoryName && taxonomyType) {
        const encodedCategory = encodeURIComponent(categoryName);
        const encodedTaxonomy = encodeURIComponent(taxonomyType);
        const categoryUrl = `https://www.swiggy.com/api/instamart/category-listing/v2?categoryName=${encodedCategory}&taxonomyType=${encodedTaxonomy}&offset=0&storeId=${storeId}&primaryStoreId=${storeId}&secondaryStoreId=`;
        const categoryHeaders = buildHeaders({
            ...(matcherCategory ? { matcher: matcherCategory } : {}),
            ...(refererCategory ? { Referer: refererCategory } : {})
        });
        fetches.push({ url: categoryUrl, headers: categoryHeaders });
    }
    const searchReferer = refererSearchTemplate.includes("{query}")
        ? refererSearchTemplate.split("{query}").join(encodeURIComponent(item.name.trim()))
        : refererSearchTemplate;
    // Fallback: home feed with searchQuery + store (may mirror catalog).
    const searchUrls = [];
    if (storeId) {
        searchUrls.push(`https://www.swiggy.com/api/instamart/home/v2?lat=${lat}&lng=${lng}&searchQuery=${encodedQuery}&storeId=${storeId}&primaryStoreId=${storeId}&secondaryStoreId=`, `https://www.swiggy.com/api/instamart/home/v2?lat=${lat}&lng=${lng}&pageType=INSTAMART&searchQuery=${encodedQuery}&storeId=${storeId}&primaryStoreId=${storeId}&secondaryStoreId=`);
    }
    for (const searchUrl of searchUrls) {
        fetches.push({
            url: searchUrl,
            headers: buildHeaders({
                ...searchXHRHeaders(),
                ...(matcher ? { matcher } : {}),
                Referer: searchReferer
            })
        });
    }
    // Current Instamart web client uses home/v2 (the legacy /home path404s).
    const homeUrls = [
        ...(storeId
            ? [
                `https://www.swiggy.com/api/instamart/home/v2?lat=${lat}&lng=${lng}&storeId=${storeId}&primaryStoreId=${storeId}&secondaryStoreId=`,
                `https://www.swiggy.com/api/instamart/home/v2?lat=${lat}&lng=${lng}&pageType=INSTAMART&storeId=${storeId}&primaryStoreId=${storeId}&secondaryStoreId=`
            ]
            : []),
        `https://www.swiggy.com/api/instamart/home/v2?lat=${lat}&lng=${lng}`,
        `https://www.swiggy.com/api/instamart/home/v2?lat=${lat}&lng=${lng}&pageType=INSTAMART`
    ];
    for (const homeUrl of homeUrls) {
        fetches.push({
            url: homeUrl,
            headers: buildHeaders({
                ...(matcher ? { matcher } : {}),
                Referer: referer
            })
        });
    }
    try {
        let data = null;
        let lastError = null;
        for (const { url: apiUrl, headers } of fetches) {
            try {
                console.log("[instamart] fetch", apiUrl);
                data = await fetchSwiggyJson(apiUrl, headers);
                console.log("[instamart] response received");
                break;
            }
            catch (error) {
                lastError =
                    error instanceof Error ? error : new Error("Unknown error");
                console.log("[instamart] fetch failed", apiUrl, lastError.message);
            }
        }
        if (!data) {
            throw lastError ?? new Error("No Instamart API response");
        }
        let candidate = walkForCandidate(data, item.name);
        if (!candidate) {
            const products = {};
            collectProducts(data, products);
            const fallback = Object.entries(products).find(([name]) => productNameMatchesSearchQuery(name, item.name));
            if (fallback) {
                return {
                    platform: "instamart",
                    available: true,
                    price: fallback[1] * item.quantity,
                    currency,
                    productName: fallback[0]
                };
            }
        }
        if (candidate && useItemEndpoint && candidate.id && storeId) {
            const itemUrl = `https://www.swiggy.com/api/instamart/item/v2/${candidate.id}/widgets?storeId=${storeId}&primaryStoreId=${storeId}&secondaryStoreId=`;
            try {
                console.log("[instamart] item fetch", itemUrl);
                const itemHeaders = buildHeaders({
                    ...(matcherItem ? { matcher: matcherItem } : {}),
                    ...(refererItem
                        ? { Referer: refererItem }
                        : { Referer: `https://www.swiggy.com/instamart/item/${candidate.id}` })
                });
                const itemData = await fetchSwiggyJson(itemUrl, itemHeaders);
                const itemCandidate = walkForCandidate(itemData, item.name) ?? extractFirstPrice(itemData);
                if (itemCandidate) {
                    return {
                        platform: "instamart",
                        available: true,
                        price: itemCandidate.price * item.quantity,
                        currency,
                        productName: itemCandidate.name ?? candidate.name
                    };
                }
            }
            catch (error) {
                console.log("[instamart] item fetch failed", error instanceof Error ? error.message : error);
            }
        }
        if (!candidate) {
            return {
                platform: "instamart",
                available: false,
                price: null,
                currency,
                productName: item.name,
                reason: "No matching price found (API returned no match)"
            };
        }
        return {
            platform: "instamart",
            available: true,
            price: candidate.price * item.quantity,
            currency,
            productName: candidate.name
        };
    }
    catch (error) {
        return {
            platform: "instamart",
            available: false,
            price: null,
            currency,
            productName: item.name,
            reason: error instanceof Error
                ? `API fetch failed: ${error.message}`
                : "API fetch failed"
        };
    }
};
const instamartFetchItem = (item, ctx) => fetchPriceForItemWithCacheAndLimit("instamart", item, ctx, () => fetchInstamartPrice(item, ctx));
export const instamartConnector = {
    info: {
        id: "instamart",
        label: "Swiggy Instamart",
        homepage: "https://www.swiggy.com/instamart"
    },
    fetchPriceForItem: instamartFetchItem,
    fetchPrices: async (items, ctx) => Promise.all(items.map((item) => instamartFetchItem(item, ctx))),
    buildHandoffLink: (items) => {
        const query = items[0]?.name;
        const searchUrl = query ? buildSearchUrl("instamart", query) : null;
        return {
            platform: "instamart",
            url: searchUrl ?? "https://www.swiggy.com/instamart",
            method: searchUrl ? "deeplink" : "manual",
            note: searchUrl
                ? `Search for "${query}" then add remaining items.`
                : "Open Instamart and add items manually."
        };
    }
};
