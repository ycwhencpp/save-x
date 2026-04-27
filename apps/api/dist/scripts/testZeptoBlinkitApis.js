/**
 * Smoke-test Zepto + Blinkit BFF URLs (same values as `connectors/zepto.ts` / `blinkit.ts`).
 *
 *   cd apps/api && npx tsx src/scripts/testZeptoBlinkitApis.ts milk
 */
import { randomUUID } from "node:crypto";
import { http1WithCurlFallback } from "../lib/curlHttp.js";
const ZEPTO_SEARCH_URL = "https://bff-gateway.zepto.com/user-search-service/api/v3/search";
const ZEPTO_COMPATIBLE_COMPONENTS = "EXTERNAL_COUPONS,BUNDLE,MULTI_SELLER_ENABLED,ROLLUPS,SCHEDULED_DELIVERY,HOMEPAGE_V2,NEW_ETA_BANNER,VERTICAL_FEED_PRODUCT_GRID,AUTOSUGGESTION_PAGE_ENABLED,AUTOSUGGESTION_PIP,AUTOSUGGESTION_AD_PIP,BOTTOM_NAV_FULL_ICON,COUPON_WIDGET_CART_REVAMP,DELIVERY_UPSELLING_WIDGET,MARKETPLACE_CATEGORY_GRID,NO_PLATFORM_CHECK_ENABLED_V2,SUPER_SAVER:1,SUPERSTORE_V1,PROMO_CASH:0,24X7_ENABLED_V1,TABBED_CAROUSEL_V2,HP_V4_FEED,WIDGET_BASED_ETA,PC_REVAMP_1,NO_COST_EMI_V1,PRE_SEARCH,ITEMISATION_ENABLED,ZEPTO_PASS:5,BACHAT_FOR_ALL,SAMPLING_UPSELL_CAMPAIGN,DISCOUNTED_ADDONS_ENABLED,UPSELL_COUPON_SS:0,ENABLE_FLOATING_CART_BUTTON,FASHION_REVAMP,WIDGET_RESTRUCTURE,MULTITAB_V2,NEW_ROLLUPS_ENABLED,RERANKING_QCL_RELATED_PRODUCTS,PLP_ON_SEARCH,PAAN_BANNER_WIDGETIZED,ROLLUPS_UOM,DYNAMIC_FILTERS,PHARMA_ENABLED,AUTOSUGGESTION_RECIPE_PIP,SEARCH_FILTERS_V1,QUERY_DESCRIPTION_WIDGET,MEDS_WITH_SIMILAR_SALT_WIDGET,SEARCH_RELOOK,FILTER_ATTRIBUTES,LMS_BROWSE,SEARCH_PRODUCT_GRID_V2,FASHION_REVAMP,L3_UNDERSTANDING_LAYOUT,NEW_BILL_INFO,RE_PROMISE_ETA_ORDER_SCREEN_ENABLED,SUPERSTORE_V1,MANUALLY_APPLIED_DELIVERY_FEE_RECEIVABLE,MARKETPLACE_REPLACEMENT,ZEPTO_PASS:5,CART_REDESIGN_ENABLED,SHIPMENT_WIDGETIZATION_ENABLED,TABBED_CAROUSEL_V2,24X7_ENABLED_V1,PROMO_CASH:0,HOMEPAGE_V2,SUPER_SAVER:1,NO_PLATFORM_CHECK_ENABLED_V2,HP_V4_FEED,GIFT_CARD,SCLP_ADD_MONEY,GIFTING_ENABLED,OFSE,WIDGET_BASED_ETA,PC_REVAMP_1,NEW_ETA_BANNER,NO_COST_EMI_V1,ITEMISATION_ENABLED,SWAP_AND_SAVE_ON_CART,WIDGET_RESTRUCTURE,PRICING_CAMPAIGN_ID,BACHAT_FOR_ALL,TABBED_CAROUSEL_V3,CART_LMS:2,SAMPLING_UPSELL_CAMPAIGN,DISCOUNTED_ADDONS_ENABLED,UPSELL_COUPON_SS:0,SIZE_EXCHANGE_ENABLED,ENABLE_FLOATING_CART_BUTTON,SAMPLING_V3,HYBRID_CAMPAIGN";
const zeptoGuestUserSessionId = "d6c36068-434f-4c21-8724-2f6b15b9d29c";
const zeptoDeviceFallback = "04bb3342-b6d6-4664-97e3-4c1c13df2c23";
const zeptoSessionFixed = "c0c90f47-5513-46f5-a04e-67268a7425dd";
const staticStores = {
    storeId: "b4dc8d65-ed2e-4142-81b6-373982b13500",
    storeIds: "b4dc8d65-ed2e-4142-81b6-373982b13500,0059ff6a-7eb0-477a-a7f5-69256f2c444b",
    storeEtas: '{"b4dc8d65-ed2e-4142-81b6-373982b13500":-1,"0059ff6a-7eb0-477a-a7f5-69256f2c444b":-1}'
};
const defaultZeptoUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const defaultBlinkitUa = "Mozilla/5.0 (Linux; Android 6.0; Nexus 5 Build/MRA58N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36";
const blinkitCookie = "gr_1_deviceId=16bb8ec6-fbe4-4d15-b8f5-7338ce39b9c3; city=Dallas; gr_1_lat=12.955105999999999; gr_1_lon=77.6593211; gr_1_locality=Bengaluru; gr_1_landmark=Bengaluru%2C%20Karnataka%20560017%2C%20India; __cf_bm=4uMvTpDuu2eEREVPx8okL8SHlsSCIlGLpaRCxeaMShM-1776589602-1.0.1.1-mH3o_y8K.xtH49kcV2uJSswKeSHkoMw5GDNzkN5uyaoeEhn5DWl5MZFeIpiZeFT8HCrPdG1bVe3uT7gQDzT1bBgUFmB_GAXa9QWiDmrqTBY; _cfuvid=RPWqKKP5SAChL0OZ4nvYm3e3z389_y0SKWoq8Bp3wxo-1776589607662-0.0.1.1-604800000";
function preview(raw, n = 400) {
    const t = raw.replace(/\s+/g, " ").trim();
    return t.length <= n ? t : `${t.slice(0, n)}…`;
}
function buildZeptoSearchHeaders(deviceId, sessionId) {
    const requestId = randomUUID();
    return {
        accept: "application/json, text/plain, */*",
        "accept-language": "en-GB,en;q=0.8",
        "user-agent": defaultZeptoUa,
        origin: "https://www.zepto.com",
        referer: "https://www.zepto.com/",
        platform: "WEB",
        tenant: "ZEPTO",
        "app_sub_platform": "WEB",
        "app_version": "15.8.4",
        appversion: "15.8.4",
        marketplace_type: "SUPER_SAVER",
        device_id: deviceId,
        deviceid: deviceId,
        session_id: sessionId,
        sessionid: sessionId,
        source: "DIRECT",
        "auth_from_cookie": "true",
        "auth_revamp_flow": "v2",
        "x-without-bearer": "true",
        store_id: staticStores.storeId,
        storeid: staticStores.storeId,
        store_ids: staticStores.storeIds,
        store_etas: staticStores.storeEtas,
        request_id: requestId,
        requestid: requestId,
        compatible_components: ZEPTO_COMPATIBLE_COMPONENTS,
        "request-signature": "35007da04e8726400e4ecc5b3388165dad4596215506c88fc0f83ad9956529fd",
        "x-xsrf-token": "Jq0_aWYLd3kemNqO_v9wk:vXsAx9KMEcZgPCkYU23-e9HsmOI.b29Pt2Sq1Pbs40KP+VQ7RQiVb1uO2qhCq27TSJUxsIU",
        "x-csrf-secret": "4pVYReUdltc",
        "x-timezone": "99bf66adf8dee94996defbde7f3e092a73ef9a57eb9406976be1281d8478d6e1",
        cookie: "_fbp=fb.1.1776588650451.531901886632840469",
        "content-type": "application/json"
    };
}
async function hitZepto(query) {
    console.log("\n--- Zepto BFF ---");
    console.log("POST", ZEPTO_SEARCH_URL);
    const body = JSON.stringify({
        query: query.trim(),
        pageNumber: 0,
        mode: "SHOW_ALL_RESULTS",
        userSessionId: zeptoGuestUserSessionId
    });
    const headers = buildZeptoSearchHeaders(zeptoDeviceFallback, zeptoSessionFixed);
    const { statusCode, body: raw } = await http1WithCurlFallback({
        url: ZEPTO_SEARCH_URL,
        method: "POST",
        headers,
        body,
        timeoutMs: 15_000,
        logLabel: "zepto-search-probe"
    });
    console.log("status:", statusCode);
    console.log("body preview:", preview(raw));
}
function buildBlinkitSearchUrl(q) {
    const trimmed = q.trim();
    const params = new URLSearchParams({
        offset: "0",
        limit: "12",
        actual_query: trimmed,
        q: trimmed,
        search_count: "83",
        search_method: "basic",
        search_type: "auto_suggest",
        page_index: "0",
        total_entities_processed: "1",
        total_pagination_items: "83"
    });
    return `https://blinkit.com/v1/layout/search?${params.toString()}`;
}
async function hitBlinkit(query) {
    const lat = "12.955105999999999";
    const lng = "77.6593211";
    console.log("\n--- Blinkit BFF ---");
    const url = buildBlinkitSearchUrl(query);
    console.log("POST", url.split("?")[0]);
    console.log("query string:", url.includes("?") ? url.split("?")[1] : "");
    const enc = encodeURIComponent(query.trim());
    const headers = {
        accept: "*/*",
        "accept-language": "en-GB,en;q=0.8",
        "content-type": "application/json",
        origin: "https://blinkit.com",
        referer: `https://blinkit.com/s/?q=${enc}`,
        "user-agent": defaultBlinkitUa,
        access_token: "null",
        app_client: "consumer_web",
        app_version: "1010101010",
        auth_key: "c761ec3633c22afad934fb17a66385c1c06c5472b4898b866b7306186d0bb477",
        device_id: "9740169a532cc3ef",
        lat,
        lon: lng,
        session_uuid: "312e3cdf-52a1-475f-b937-a9cb8db064ba",
        web_app_version: "1008010016",
        rn_bundle_version: "1009003012",
        cookie: blinkitCookie
    };
    const { statusCode, body: raw } = await http1WithCurlFallback({
        url,
        method: "POST",
        headers,
        body: "",
        timeoutMs: 15_000,
        logLabel: "blinkit-search-probe"
    });
    console.log("status:", statusCode);
    console.log("body preview:", preview(raw));
}
async function main() {
    const query = process.argv[2]?.trim() || "milk";
    await hitZepto(query);
    await hitBlinkit(query);
    console.log("\nPostman: apps/api/postman/quickiest-platform-apis.postman_collection.json\n");
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
