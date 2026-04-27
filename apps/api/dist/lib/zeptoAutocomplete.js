import { randomUUID } from "crypto";
import { http1WithCurlFallback } from "./curlHttp.js";
const searchUrl = "https://bff-gateway.zepto.com/user-search-service/api/v3/search";
/** From working Zepto autocomplete curl (`mode: TYPED`). */
const zeptoTypedIntentId = "ecb5428d-7da9-455e-ab79-139966720196";
/** Headers from working autocomplete curl (store + session + signature). */
const zeptoAutocompleteHeadersBase = {
    accept: "application/json, text/plain, */*",
    "accept-language": "en-GB,en;q=0.8",
    app_sub_platform: "WEB",
    app_version: "15.8.4",
    appversion: "15.8.4",
    auth_from_cookie: "true",
    auth_revamp_flow: "v2",
    "content-type": "application/json",
    device_id: "04bb3342-b6d6-4664-97e3-4c1c13df2c23",
    deviceid: "04bb3342-b6d6-4664-97e3-4c1c13df2c23",
    marketplace_type: "SUPER_SAVER",
    origin: "https://www.zepto.com",
    platform: "WEB",
    priority: "u=1, i",
    referer: "https://www.zepto.com/",
    "request-signature": "f4524e78175935b13dfd398e5b71e9a2f33a6ee5de786525094228377b97831f",
    "sec-ch-ua": '"Brave";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
    "sec-ch-ua-mobile": "?1",
    "sec-ch-ua-platform": '"Android"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-site",
    "sec-gpc": "1",
    session_id: "34cad9f5-dc03-4049-a1f6-1149a136150e",
    sessionid: "34cad9f5-dc03-4049-a1f6-1149a136150e",
    source: "DIRECT",
    store_etas: '{"b4dc8d65-ed2e-4142-81b6-373982b13500":-1,"0059ff6a-7eb0-477a-a7f5-69256f2c444b":-1}',
    store_id: "b4dc8d65-ed2e-4142-81b6-373982b13500",
    store_ids: "b4dc8d65-ed2e-4142-81b6-373982b13500,0059ff6a-7eb0-477a-a7f5-69256f2c444b",
    storeid: "b4dc8d65-ed2e-4142-81b6-373982b13500",
    tenant: "ZEPTO",
    "user-agent": "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36"
};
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
export async function fetchZeptoAutocompleteSuggestions(query) {
    const q = query.trim();
    if (q.length < 1) {
        return [];
    }
    const requestId = randomUUID();
    const headers = {
        ...zeptoAutocompleteHeadersBase,
        request_id: requestId,
        requestid: requestId
    };
    const body = JSON.stringify({
        query: q,
        pageNumber: 0,
        mode: "TYPED",
        intentId: zeptoTypedIntentId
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
