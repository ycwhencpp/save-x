import { randomUUID } from "crypto";
const t = (value, fallback) => {
    if (typeof value === "string" && value.trim().length > 0) {
        return value.trim();
    }
    return fallback;
};
const LEGACY_SESSION = "c67a7eb4-b8b9-4766-add8-f905a0254c23";
const LEGACY_DEVICE = "802b7b52-2e18-42be-8959-bc455613b837";
const LEGACY_SIGNATURE = "deee273db9c34724b6b5220ade993ecc66c3ddc4b794cfb776bcd64c521e9e0e";
const LEGACY_STORE_PRIMARY = "b4dc8d65-ed2e-4142-81b6-373982b13500";
const LEGACY_STORE_SECONDARY = "0059ff6a-7eb0-477a-a7f5-69256f2c444b";
/**
 * Zepto BFF auth is session + device + signature bound; values expire.
 * Run `npm run import:zepto-curl -- < apps/api/curl.txt` (or stdin) to refresh `.env`.
 */
export function getZeptoEnv() {
    const sessionId = t(process.env.ZEPTO_SESSION_ID, LEGACY_SESSION);
    const deviceId = t(process.env.ZEPTO_DEVICE_ID, LEGACY_DEVICE);
    return {
        sessionId,
        /** POST body `userSessionId` — must match session headers when Zepto enforces it */
        searchUserSessionId: t(process.env.ZEPTO_SEARCH_USER_SESSION_ID, sessionId),
        deviceId,
        requestSignature: t(process.env.ZEPTO_REQUEST_SIGNATURE, LEGACY_SIGNATURE),
        appVersion: t(process.env.ZEPTO_APP_VERSION, "15.8.4"),
        appSubPlatform: t(process.env.ZEPTO_APP_SUB_PLATFORM, "WEB"),
        marketplaceType: t(process.env.ZEPTO_MARKETPLACE_TYPE, "SUPER_SAVER"),
        source: t(process.env.ZEPTO_SOURCE, "DIRECT"),
        authRevampFlow: t(process.env.ZEPTO_AUTH_REVAMP_FLOW, "v2"),
        userAgent: t(process.env.ZEPTO_USER_AGENT, "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36"),
        cookie: process.env.ZEPTO_COOKIE?.trim() || undefined,
        xsrfToken: process.env.ZEPTO_X_XSRF_TOKEN?.trim() || undefined,
        csrfSecret: process.env.ZEPTO_X_CSRF_SECRET?.trim() || undefined,
        timezone: process.env.ZEPTO_X_TIMEZONE?.trim() || undefined,
        compatibleComponents: process.env.ZEPTO_COMPATIBLE_COMPONENTS?.trim() || undefined,
        storeId: process.env.ZEPTO_STORE_ID?.trim() || undefined,
        storeIds: process.env.ZEPTO_STORE_IDS?.trim() || undefined,
        storeEtas: process.env.ZEPTO_STORE_ETAS?.trim() || undefined,
        imageCdnBase: t(process.env.ZEPTO_IMAGE_CDN_BASE, "https://cdn.zeptonow.com"),
        debugJson: process.env.ZEPTO_DEBUG_JSON === "1"
    };
}
function applyOptionalSecurityHeaders(headers) {
    const e = getZeptoEnv();
    if (e.cookie) {
        headers.cookie = e.cookie;
    }
    if (e.xsrfToken) {
        headers["x-xsrf-token"] = e.xsrfToken;
    }
    if (e.csrfSecret) {
        headers["x-csrf-secret"] = e.csrfSecret;
    }
    if (e.timezone) {
        headers["x-timezone"] = e.timezone;
    }
    if (e.compatibleComponents) {
        headers.compatible_components = e.compatibleComponents;
    }
}
/** GET lms/api/v2/get_page — store resolution from lat/lng */
export function buildZeptoLmsGetPageHeaders() {
    const e = getZeptoEnv();
    const headers = {
        accept: "application/json, text/plain, */*",
        "accept-language": "en-GB,en;q=0.6",
        app_sub_platform: e.appSubPlatform,
        app_version: e.appVersion,
        appversion: e.appVersion,
        auth_from_cookie: "true",
        auth_revamp_flow: e.authRevampFlow,
        device_id: e.deviceId,
        deviceid: e.deviceId,
        marketplace_type: e.marketplaceType,
        origin: "https://www.zepto.com",
        platform: "WEB",
        priority: "u=1, i",
        referer: "https://www.zepto.com/",
        "request-signature": e.requestSignature,
        request_id: randomUUID(),
        requestid: randomUUID(),
        "sec-ch-ua": '"Brave";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"Android"',
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-site",
        "sec-gpc": "1",
        session_id: e.sessionId,
        sessionid: e.sessionId,
        source: e.source,
        tenant: "ZEPTO",
        "user-agent": e.userAgent
    };
    applyOptionalSecurityHeaders(headers);
    return headers;
}
/** Base for POST user-search v3 (store_* added per request) */
export function buildZeptoSearchHeadersBase() {
    const e = getZeptoEnv();
    const headers = {
        accept: "application/json, text/plain, */*",
        "accept-language": "en-GB,en;q=0.6",
        app_sub_platform: e.appSubPlatform,
        app_version: e.appVersion,
        appversion: e.appVersion,
        auth_from_cookie: "true",
        auth_revamp_flow: e.authRevampFlow,
        "content-type": "application/json",
        device_id: e.deviceId,
        deviceid: e.deviceId,
        marketplace_type: e.marketplaceType,
        origin: "https://www.zepto.com",
        platform: "WEB",
        priority: "u=1, i",
        referer: "https://www.zepto.com/",
        "request-signature": e.requestSignature,
        "sec-ch-ua": '"Brave";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
        "sec-ch-ua-mobile": "?1",
        "sec-ch-ua-platform": '"Android"',
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-site",
        "sec-gpc": "1",
        session_id: e.sessionId,
        sessionid: e.sessionId,
        source: e.source,
        tenant: "ZEPTO",
        "user-agent": e.userAgent
    };
    applyOptionalSecurityHeaders(headers);
    return headers;
}
/** Fallback stores when LMS fails: `.env` from import:zepto-curl, then legacy defaults */
export function zeptoFallbackStores() {
    const e = getZeptoEnv();
    if (e.storeId) {
        const storeIds = e.storeIds ?? e.storeId;
        const storeEtas = e.storeEtas ??
            JSON.stringify(Object.fromEntries(storeIds.split(",").map((id) => [id.trim(), -1])));
        return { storeId: e.storeId, storeIds, storeEtas };
    }
    return {
        storeId: LEGACY_STORE_PRIMARY,
        storeIds: `${LEGACY_STORE_PRIMARY},${LEGACY_STORE_SECONDARY}`,
        storeEtas: `{"${LEGACY_STORE_PRIMARY}":-1,"${LEGACY_STORE_SECONDARY}":-1}`
    };
}
