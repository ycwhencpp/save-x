import { randomUUID } from "crypto";
import { http1WithCurlFallback } from "./curlHttp.js";
import { buildZeptoSearchHeadersBase, zeptoFallbackStores } from "./zeptoEnv.js";
const searchUrl = "https://bff-gateway.zepto.com/user-search-service/api/v3/search";
/** From working Zepto autocomplete curl (`mode: TYPED`). */
export const ZEPTO_TYPED_SEARCH_INTENT_ID = "ecb5428d-7da9-455e-ab79-139966720196";
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const layoutFromPayload = (root) => {
    if (Array.isArray(root.layout)) {
        return root.layout;
    }
    const inner = root.data;
    if (isRecord(inner) && Array.isArray(inner.layout)) {
        return inner.layout;
    }
    return null;
};
/**
 * layout → AUTO_SUGGEST_V2 / AUTO_SUGGEST_SEARCH → data.resolver.data.items[].name
 */
export const parseZeptoAutocompleteResponse = (data) => {
    if (!isRecord(data)) {
        return [];
    }
    const layout = layoutFromPayload(data);
    if (!layout) {
        return [];
    }
    for (const widget of layout) {
        if (!isRecord(widget)) {
            continue;
        }
        if (widget.widgetId !== "AUTO_SUGGEST_V2") {
            continue;
        }
        if (String(widget.widgetName) !== "AUTO_SUGGEST_SEARCH") {
            continue;
        }
        const wdata = widget.data;
        if (!isRecord(wdata)) {
            continue;
        }
        const resolver = wdata.resolver;
        if (!isRecord(resolver)) {
            continue;
        }
        const inner = resolver.data;
        if (!isRecord(inner) || !Array.isArray(inner.items)) {
            continue;
        }
        const out = [];
        for (const it of inner.items) {
            if (!isRecord(it)) {
                continue;
            }
            const typ = it.type;
            if (typ === "pip_autosuggestion") {
                continue;
            }
            const n = it.name;
            if (typeof n === "string" && n.trim().length > 0) {
                out.push(n.trim());
            }
        }
        return out;
    }
    return [];
};
const buildAutocompleteHeaders = () => {
    const stores = zeptoFallbackStores();
    const requestId = randomUUID();
    return {
        ...buildZeptoSearchHeadersBase(),
        request_id: requestId,
        requestid: requestId,
        store_id: stores.storeId,
        storeid: stores.storeId,
        store_ids: stores.storeIds,
        store_etas: stores.storeEtas
    };
};
export async function fetchZeptoAutocompleteSuggestions(query) {
    const q = query.trim();
    if (q.length < 1) {
        return [];
    }
    const headers = buildAutocompleteHeaders();
    const body = JSON.stringify({
        query: q,
        pageNumber: 0,
        mode: "TYPED",
        intentId: ZEPTO_TYPED_SEARCH_INTENT_ID
    });
    const { statusCode, body: raw } = await http1WithCurlFallback({
        url: searchUrl,
        method: "POST",
        headers,
        body,
        timeoutMs: 12_000,
        logLabel: "zepto-autocomplete"
    });
    if (statusCode < 200 || statusCode >= 300) {
        console.log("[zepto-autocomplete] non-2xx", statusCode, raw.slice(0, 120));
        return [];
    }
    try {
        const parsed = JSON.parse(raw);
        return parseZeptoAutocompleteResponse(parsed);
    }
    catch {
        return [];
    }
}
