import { randomUUID } from "crypto";
import { fetchPriceForItemWithCacheAndLimit } from "./itemFetch.js";
import { buildSearchUrl } from "./utils.js";
const currency = "INR";
const listingBase = "https://www.bigbasket.com/listing-svc/v2/products";
const DEFAULT_BUCKET_ID = 72;
const SEO_MATCH_MIN = 0.66;
/** When strict SEO is below {@link SEO_MATCH_MIN}, allow “~half” line matches (brand + title tokens in slug + desc). */
const SEO_FALLBACK_LINE_MIN = 0.45;
/** Extra signal when hyphen-slugs share category words (disambiguates plain “oats”). */
const KNOWN_BRANDS = [
    "quaker",
    "bagrrys",
    "kellogg",
    "kelloggs",
    "nestle",
    "mtr",
    "amul",
    "britannia",
    "parle",
    "saffola",
    "yogabar",
    "yoga-bar"
];
const LISTING_MARKERS = [
    "breakfast",
    "cereal",
    "instant",
    "rolled",
    "protein",
    "fibre",
    "fiber",
    "porridge",
    "multipack",
    "jumbo",
    "nutritious"
];
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** High-signal nouns — try as listing `slug=` first (matches PLPs like `slug=oats`). */
const LISTING_SLUG_PRIORITY = [
    "oats",
    "milk",
    "bread",
    "rice",
    "atta",
    "sugar",
    "salt",
    "oil",
    "water",
    "tea",
    "coffee",
    "butter",
    "cheese",
    "eggs",
    "honey",
    "muesli",
    "cornflakes",
    "noodles",
    "biscuits"
];
const STOP = new Set([
    "the",
    "and",
    "or",
    "in",
    "to",
    "of",
    "for",
    "a",
    "an",
    "with",
    "from",
    "per",
    "pack",
    "multipack",
    "kg",
    "g",
    "ml",
    "l",
    "pcs",
    "pc"
]);
const collectSetCookiePair = (headers) => {
    const ext = headers;
    if (typeof ext.getSetCookie === "function") {
        return ext
            .getSetCookie()
            .map((line) => line.split(";")[0]?.trim() ?? "")
            .filter(Boolean);
    }
    const single = headers.get("set-cookie");
    return single ? [single.split(";")[0]?.trim() ?? ""].filter(Boolean) : [];
};
const bootstrapCookies = async (userAgent) => {
    const res = await fetch("https://www.bigbasket.com/", {
        redirect: "follow",
        headers: { "User-Agent": userAgent, Accept: "text/html" }
    });
    const pairs = collectSetCookiePair(res.headers);
    if (!pairs.length) {
        throw new Error("BigBasket homepage returned no Set-Cookie headers");
    }
    return pairs.join("; ");
};
/**
 * Inject / replace `_bb_pin_code` in a Cookie header value (BigBasket listing
 * expects serviceability for the user pincode).
 */
export const withBbPinCode = (cookie, pincode) => {
    if (!pincode) {
        return cookie;
    }
    const p = pincode.replace(/\D/g, "").slice(0, 6);
    if (p.length !== 6) {
        return cookie;
    }
    const re = /(_bb_pin_code=)[^;]*/gi;
    if (re.test(cookie)) {
        return cookie.replace(re, `$1${p}`);
    }
    const trimmed = cookie.trim();
    return trimmed.length > 0 ? `${trimmed}; _bb_pin_code=${p}` : `_bb_pin_code=${p}`;
};
/**
 * Optionally rotate Django `csrftoken` — **off by default**: Postman curls work because
 * the cookie string matches the baked session; random CSRF tokens can **increase**
 * rejects (403/429) vs the CDN. Set `BBNOW_ROTATE_CSRF=1` to experiment.
 */
export const withBbCsrfToken = (cookie) => {
    const token = randomUUID();
    const replaced = cookie.replace(/(csrftoken=)[^;]*/i, `$1${token}`);
    if (replaced !== cookie) {
        return replaced;
    }
    const trimmed = cookie.trim();
    return trimmed.length > 0 ? `${trimmed}; csrftoken=${token}` : `csrftoken=${token}`;
};
const bbRotateCsrfEnabled = () => {
    const v = process.env.BBNOW_ROTATE_CSRF?.trim().toLowerCase();
    return v === "1" || v === "true" || v === "yes";
};
/** Milliseconds between sequential listing slug fetches (burst control). Default 350; set `BBNOW_LISTING_GAP_MS=0` to disable. */
const bbListingGapMs = () => {
    const raw = process.env.BBNOW_LISTING_GAP_MS?.trim();
    if (raw === "" || raw === undefined) {
        return 350;
    }
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 ? n : 350;
};
const sleep = (ms) => new Promise((resolve) => {
    setTimeout(resolve, ms);
});
const prepareBbListingCookie = (cookie) => bbRotateCsrfEnabled() ? withBbCsrfToken(cookie) : cookie;
const buildBbListingHeaders = (cookie, userAgent) => ({
    Accept: "application/json, text/plain, */*",
    "Accept-Encoding": "gzip, deflate, br",
    "Accept-Language": "en-IN,en;q=0.9",
    Origin: "https://www.bigbasket.com",
    Referer: "https://www.bigbasket.com/",
    "User-Agent": userAgent,
    Cookie: prepareBbListingCookie(cookie),
    "common-client-static-version": "101"
});
/** Normalized cart / catalog line for word-based matching (spaces, not SEO hyphens). */
export const bbNormalizeDisplayLine = (name) => name
    .trim()
    .replace(/\|/g, " ")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
/** Hyphen SEO string from cart title (`|` → space), for matching `absolute_url` path segments. */
export const bbCartSeoFromName = (name) => name
    .trim()
    .replace(/\|/g, " ")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
const wordSetFromDisplayLine = (name) => {
    const norm = bbNormalizeDisplayLine(name);
    const out = new Set();
    for (const w of norm.split(/[^a-z0-9]+/)) {
        const x = w.trim().toLowerCase();
        if (x.length > 2 && !STOP.has(x)) {
            out.add(x);
        }
    }
    return out;
};
const cartWordCoverageInDesc = (cartLineName, descLower) => {
    const words = wordSetFromDisplayLine(cartLineName);
    if (words.size === 0) {
        return 0;
    }
    let hit = 0;
    for (const w of words) {
        if (descLower.includes(w)) {
            hit += 1;
        }
    }
    return hit / words.size;
};
const listingMarkerBonusDisplay = (cartLineName, descLower) => {
    const c = bbNormalizeDisplayLine(cartLineName);
    let b = 0;
    for (const m of LISTING_MARKERS) {
        if (c.includes(m) && descLower.includes(m)) {
            b += 0.035;
        }
    }
    return Math.min(b, 0.12);
};
/** Strong noun shared by cart + listing — helps “no refined sugar” titles vs PDP `desc`. */
const PRODUCT_CATEGORY_COHESION = [
    "muesli",
    "oats",
    "cornflakes",
    "granola",
    "noodles"
];
const categoryCohesionBonus = (cartLineName, urlSeo, descNorm) => {
    const c = bbNormalizeDisplayLine(cartLineName);
    const u = `${normalizeBbPdpSlug(urlSeo)} ${descNorm}`.toLowerCase();
    for (const m of PRODUCT_CATEGORY_COHESION) {
        if (c.includes(m) && u.includes(m)) {
            return 0.04;
        }
    }
    return 0;
};
/** `/pd/1216013/quaker-oats-...-pouch/` → `quaker-oats-...-pouch` */
export const bbSeoSlugFromAbsoluteUrl = (absoluteUrl) => {
    const m = absoluteUrl.trim().match(/^\/pd\/\d+\/([^/]+)\/?$/i);
    if (!m?.[1]) {
        return null;
    }
    return m[1].replace(/\/$/, "").toLowerCase();
};
/**
 * BigBasket often repeats the brand in the PDP slug (`amul-amul-gold-…`).
 * Collapse `token-token` duplicates so cart `amul-gold-…` scores sensibly.
 */
export const normalizeBbPdpSlug = (seo) => {
    let s = seo.toLowerCase().trim();
    let prev = "";
    while (prev !== s) {
        prev = s;
        s = s.replace(/(^|-)([a-z0-9]+)-\2(?=-|$)/gi, "$1$2");
    }
    return s;
};
const tokenSet = (slug) => {
    const out = new Set();
    for (const t of slug.split("-")) {
        const x = t.trim().toLowerCase();
        if (x.length < 2 || STOP.has(x)) {
            continue;
        }
        out.add(x);
    }
    return out;
};
const jaccard = (a, b) => {
    if (a.size === 0 && b.size === 0) {
        return 1;
    }
    let inter = 0;
    for (const t of a) {
        if (b.has(t)) {
            inter += 1;
        }
    }
    const union = a.size + b.size - inter;
    return union > 0 ? inter / union : 0;
};
/** Rolled / instant oats lines should not pick muesli PLPs. */
const productFormGate = (cartSeo, urlSeo) => {
    const c = cartSeo.toLowerCase();
    const u = urlSeo.toLowerCase();
    if (c.includes("rolled") && c.includes("instant") && u.includes("muesli")) {
        return 0.52;
    }
    return 1;
};
/** Unless the cart mentions multipack / 2x, avoid the 2×1 kg combo PDP slug. */
const packSizeGate = (cartSeo, urlSeo) => {
    const c = cartSeo.toLowerCase();
    const u = urlSeo.toLowerCase();
    if (c.includes("2x") || c.includes("multipack") || c.includes("2-x")) {
        return 1;
    }
    if (u.includes("2x1")) {
        return 0.55;
    }
    return 1;
};
/** Prefer PDP slugs that include the same brand token as the cart SEO slug. */
const brandGate = (cartSeo, urlSeo) => {
    const c = cartSeo.toLowerCase();
    const u = urlSeo.toLowerCase();
    const brand = KNOWN_BRANDS.find((b) => c.includes(b));
    if (!brand) {
        return 1;
    }
    if (u.includes(brand)) {
        return 1;
    }
    return 0.42;
};
/** When the cart line is clearly “breakfast cereal”, down-rank oats SKUs whose PDP slug is not that line. */
const breakfastCerealGate = (cartSeo, urlSeo) => {
    const c = cartSeo.toLowerCase();
    const u = urlSeo.toLowerCase();
    if (c.includes("breakfast") && c.includes("cereal")) {
        if (u.includes("breakfast") && u.includes("cereal")) {
            return 1;
        }
        return 0.62;
    }
    return 1;
};
const listingMarkerBonus = (cartSeo, urlSeo) => {
    const u = urlSeo.toLowerCase();
    const c = cartSeo.toLowerCase();
    let b = 0;
    for (const m of LISTING_MARKERS) {
        if (c.includes(m) && u.includes(m)) {
            b += 0.035;
        }
    }
    return Math.min(b, 0.12);
};
const diceCoefficient = (a, b) => {
    const x = a.replace(/-/g, "");
    const y = b.replace(/-/g, "");
    if (x.length < 2 || y.length < 2) {
        return x === y ? 1 : 0;
    }
    const bigrams = (s) => {
        const m = new Map();
        for (let i = 0; i < s.length - 1; i++) {
            const bg = s.slice(i, i + 2);
            m.set(bg, (m.get(bg) ?? 0) + 1);
        }
        return m;
    };
    const A = bigrams(x);
    const B = bigrams(y);
    let inter = 0;
    for (const [bg, na] of A) {
        const nb = B.get(bg) ?? 0;
        if (nb) {
            inter += Math.min(na, nb);
        }
    }
    return (2 * inter) / (x.length - 1 + y.length - 1);
};
/** Share of cart tokens that appear as substrings in the PDP SEO slug. */
const cartTokenCoverage = (cartSeo, urlSeo) => {
    const c = tokenSet(cartSeo);
    if (c.size === 0) {
        return 0;
    }
    const u = urlSeo.toLowerCase();
    let hit = 0;
    for (const t of c) {
        if (u.includes(t)) {
            hit += 1;
        }
    }
    return hit / c.size;
};
/**
 * Match strength in [0, 1] — max of token Jaccard and cart-token coverage on
 * the listing `absolute_url` slug (70%+ style threshold).
 * Uses both raw and {@link normalizeBbPdpSlug} URL segments so `amul-amul-gold-…`
 * lines up with cart `amul-gold-…`.
 */
const bbSeoMatchScoreOne = (cartSeo, urlForTokens, urlForGates) => {
    const a = tokenSet(cartSeo);
    const b = tokenSet(urlForTokens);
    const base = Math.max(jaccard(a, b), cartTokenCoverage(cartSeo, urlForTokens), diceCoefficient(cartSeo, urlForTokens));
    const raw = Math.min(1, base + listingMarkerBonus(cartSeo, urlForTokens));
    return Math.min(1, raw *
        breakfastCerealGate(cartSeo, urlForGates) *
        brandGate(cartSeo, urlForGates) *
        productFormGate(cartSeo, urlForGates) *
        packSizeGate(cartSeo, urlForGates));
};
export const bbSeoMatchScore = (cartSeo, urlSeo) => {
    if (!cartSeo || !urlSeo) {
        return 0;
    }
    const norm = normalizeBbPdpSlug(urlSeo);
    return Math.max(bbSeoMatchScoreOne(cartSeo, urlSeo, urlSeo), bbSeoMatchScoreOne(cartSeo, norm, urlSeo));
};
/**
 * Like {@link bbSeoMatchScore} but also scores the catalog `desc` against the
 * cart **display name** (`cartLineName` — normal words, not the hyphen SEO slug).
 */
export const bbSeoMatchScoreWithDesc = (cartSeo, urlSeo, desc, cartLineName) => {
    const urlScore = bbSeoMatchScore(cartSeo, urlSeo);
    const t = desc.trim();
    if (!t) {
        return urlScore;
    }
    const dn = bbNormalizeDisplayLine(desc);
    if (!dn) {
        return urlScore;
    }
    const a = wordSetFromDisplayLine(cartLineName);
    const b = wordSetFromDisplayLine(desc);
    const j = a.size > 0 && b.size > 0 ? jaccard(a, b) : 0;
    const cov = cartWordCoverageInDesc(cartLineName, dn);
    const ca = bbNormalizeDisplayLine(cartLineName).replace(/[^a-z0-9]/g, "");
    const db = dn.replace(/[^a-z0-9]/g, "");
    const dice = ca.length >= 2 && db.length >= 2 ? diceCoefficient(ca, db) : 0;
    const inner = Math.max(j, cov, dice);
    const raw = Math.min(1, inner +
        listingMarkerBonusDisplay(cartLineName, dn) +
        categoryCohesionBonus(cartLineName, urlSeo, dn));
    const brandBlob = `${normalizeBbPdpSlug(urlSeo)} ${dn}`;
    const descScore = Math.min(1, raw *
        breakfastCerealGate(cartSeo, urlSeo) *
        brandGate(cartSeo, brandBlob) *
        productFormGate(cartSeo, urlSeo) *
        packSizeGate(cartSeo, urlSeo));
    return Math.max(urlScore, descScore);
};
/** Share of hyphen tokens from the cart SEO that appear in normalized slug + description (~half-match). */
export const bbFallbackLineHitRate = (cartSeo, urlSeo, desc) => {
    const blob = `${normalizeBbPdpSlug(urlSeo)} ${String(desc).toLowerCase()}`.replace(/\s+/g, " ");
    const parts = cartSeo
        .split("-")
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length >= 2 && !STOP.has(t));
    if (parts.length === 0) {
        return 0;
    }
    const hits = parts.filter((p) => blob.includes(p)).length;
    return hits / parts.length;
};
const brandMatchesCartBlob = (cartSeo, urlSeo, desc) => {
    const brand = KNOWN_BRANDS.find((b) => cartSeo.includes(b));
    if (!brand) {
        return true;
    }
    const blob = `${urlSeo} ${desc}`.toLowerCase();
    return blob.includes(brand);
};
/**
 * Words like `sugar` match {@link LISTING_SLUG_PRIORITY} before `muesli`, so titles
 * such as “No Refined Sugar” used to fetch only the sugar PLP and never the muesli
 * listing. Try those slugs after product-specific ones.
 */
const LISTING_SLUG_DEPRIORITIZED = new Set(["sugar"]);
const prioritizeBbListingSlugs = (slugs) => {
    const head = [];
    const tail = [];
    for (const s of slugs) {
        if (LISTING_SLUG_DEPRIORITIZED.has(s)) {
            tail.push(s);
        }
        else {
            head.push(s);
        }
    }
    return [...head, ...tail];
};
const listingSlugsToTry = (name) => {
    const first = name.replace(/\|/g, " ").trim();
    const words = first
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2);
    const uniq = [];
    const add = (s) => {
        const v = s
            .replace(/[^a-z0-9-]/g, "")
            .replace(/-+/g, "-")
            .replace(/^-|-$/g, "");
        if (v.length > 0 && !uniq.includes(v)) {
            uniq.push(v);
        }
    };
    for (const p of LISTING_SLUG_PRIORITY) {
        if (words.includes(p)) {
            add(p);
        }
    }
    if (words.length >= 3) {
        add(words.slice(0, 3).join("-"));
    }
    if (words.length >= 2) {
        add(words.slice(0, 2).join("-"));
    }
    if (words.length >= 1) {
        add(words[words.length - 1]);
    }
    for (const w of words) {
        add(w);
    }
    add(words.join("-").slice(0, 48).replace(/-+$/g, "") || words[0] || "groceries");
    return prioritizeBbListingSlugs(uniq).slice(0, 8);
};
const parseSp = (r) => {
    const pricing = r.pricing;
    if (!isRecord(pricing)) {
        return null;
    }
    const disc = pricing.discount;
    if (!isRecord(disc)) {
        return null;
    }
    const prim = disc.prim_price;
    if (!isRecord(prim)) {
        return null;
    }
    const spRaw = prim.sp;
    if (spRaw === undefined || spRaw === null) {
        return null;
    }
    const sp = Number.parseFloat(String(spRaw));
    return Number.isFinite(sp) && sp > 0 ? sp : null;
};
const pushProductTree = (product, out) => {
    if (!isRecord(product)) {
        return;
    }
    const au = product.absolute_url;
    if (typeof au === "string" && au.startsWith("/pd/")) {
        const sp = parseSp(product);
        const slug = bbSeoSlugFromAbsoluteUrl(au);
        if (sp !== null && slug) {
            out.push({
                absoluteUrl: au,
                desc: typeof product.desc === "string" ? product.desc : "",
                sp,
                urlSeo: slug
            });
        }
    }
    const ch = product.children;
    if (Array.isArray(ch)) {
        for (const c of ch) {
            pushProductTree(c, out);
        }
    }
};
/** Escape for use inside double quotes in a shell `curl` command. */
const shellDoubleQuote = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/`/g, "\\`")}"`;
const logBbListingCurl = (url, headers) => {
    const lines = [`curl --location ${shellDoubleQuote(url)}`];
    for (const [k, v] of Object.entries(headers)) {
        lines.push(`  --header ${shellDoubleQuote(`${k}: ${v}`)}`);
    }
    console.log("[bbnow] listing request curl:\n" + lines.join(" \\\n"));
};
const collectCandidatesFromListing = (data) => {
    const out = [];
    const tabs = data?.tabs;
    if (!Array.isArray(tabs)) {
        return out;
    }
    for (const tab of tabs) {
        if (!isRecord(tab)) {
            continue;
        }
        const products = tab.product_info
            ?.products;
        if (!Array.isArray(products)) {
            continue;
        }
        for (const p of products) {
            pushProductTree(p, out);
        }
    }
    const seen = new Set();
    const deduped = [];
    for (const c of out) {
        if (seen.has(c.absoluteUrl)) {
            continue;
        }
        seen.add(c.absoluteUrl);
        deduped.push(c);
    }
    return deduped;
};
const listing429MaxAttempts = () => {
    const raw = process.env.BBNOW_LISTING_429_RETRIES?.trim();
    if (raw === "" || raw === undefined) {
        return 4;
    }
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 1 ? Math.min(n, 8) : 4;
};
const fetchListingJson = async (slug, bucketId, cookie, userAgent, location) => {
    const u = new URL(listingBase);
    u.searchParams.set("type", "ps");
    u.searchParams.set("slug", slug);
    u.searchParams.set("page", "1");
    u.searchParams.set("bucket_id", String(bucketId));
    const lat = location?.lat;
    const lng = location?.lng;
    if (lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng)) {
        u.searchParams.set("latitude", String(lat));
        u.searchParams.set("longitude", String(lng));
    }
    const urlStr = u.toString();
    const max429 = listing429MaxAttempts();
    let lastStatus = 0;
    for (let attempt = 0; attempt < max429; attempt++) {
        const requestHeaders = buildBbListingHeaders(cookie, userAgent);
        logBbListingCurl(urlStr, requestHeaders);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 14_000);
        try {
            const response = await fetch(urlStr, {
                signal: controller.signal,
                headers: requestHeaders
            });
            lastStatus = response.status;
            const raw = await response.text();
            if (response.status === 429) {
                if (attempt + 1 < max429) {
                    const base = 600 * 2 ** attempt;
                    const jitter = Math.floor(Math.random() * 500);
                    await sleep(base + jitter);
                    continue;
                }
                throw new Error(`HTTP ${response.status}`);
            }
            if (response.status < 200 || response.status >= 300) {
                throw new Error(`HTTP ${response.status}`);
            }
            return JSON.parse(raw);
        }
        finally {
            clearTimeout(timeout);
        }
    }
    throw new Error(`HTTP ${lastStatus}`);
};
const fetchBbNowPrice = async (item, context) => {
    const cartSeo = bbCartSeoFromName(item.name);
    if (!cartSeo) {
        return {
            platform: "bbnow",
            available: false,
            price: null,
            currency,
            productName: item.name,
            reason: "Empty search term"
        };
    }
    const userAgent = process.env.BBNOW_USER_AGENT?.trim() ||
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
    const bucketRaw = process.env.BBNOW_BUCKET_ID?.trim();
    const bucket = bucketRaw && /^\d+$/.test(bucketRaw)
        ? Number.parseInt(bucketRaw, 10)
        : DEFAULT_BUCKET_ID;
    const pincode = context.location?.pincode?.trim();
    try {
        let cookie = process.env.BBNOW_COOKIE?.trim() || (await bootstrapCookies(userAgent));
        cookie = withBbPinCode(cookie, pincode);
        const slugs = listingSlugsToTry(item.name);
        let allCandidates = [];
        let pl400Hint = null;
        const seenListingUrls = new Set();
        const mergeListingBatch = (batch) => {
            for (const c of batch) {
                if (seenListingUrls.has(c.absoluteUrl)) {
                    continue;
                }
                seenListingUrls.add(c.absoluteUrl);
                allCandidates.push(c);
            }
        };
        const bestMatchScoreSoFar = () => {
            let best = 0;
            for (const c of allCandidates) {
                best = Math.max(best, bbSeoMatchScoreWithDesc(cartSeo, c.urlSeo, c.desc, item.name));
            }
            return best;
        };
        const gapMs = bbListingGapMs();
        for (let si = 0; si < slugs.length; si++) {
            if (si > 0 && gapMs > 0) {
                await sleep(gapMs);
            }
            const slug = slugs[si];
            const data = await fetchListingJson(slug, bucket, cookie, userAgent, context.location);
            const errList = data
                ?.errors;
            if (Array.isArray(errList) && errList.length > 0) {
                const first = errList[0];
                if (first?.code_str === "PL400" && !process.env.BBNOW_COOKIE?.trim()) {
                    pl400Hint =
                        first.msg ??
                            "Missing serviceability context (cookies / pincode / session).";
                }
                continue;
            }
            const batch = collectCandidatesFromListing(data);
            mergeListingBatch(batch);
            if (allCandidates.length > 0 &&
                bestMatchScoreSoFar() >= SEO_MATCH_MIN) {
                break;
            }
        }
        if (allCandidates.length === 0) {
            return {
                platform: "bbnow",
                available: false,
                price: null,
                currency,
                productName: item.name,
                reason: pl400Hint && !process.env.BBNOW_COOKIE?.trim()
                    ? `${pl400Hint} Set BBNOW_COOKIE from a logged-in bigbasket.com session, or ensure compare sends a 6-digit pincode.`
                    : "No products returned for listing search slugs"
            };
        }
        const tieBreak = (c) => {
            const blob = `${c.urlSeo} ${c.desc}`.toLowerCase();
            let n = 0;
            for (const k of ["rolled", "instant", "1-kg", "2x1"]) {
                if (!cartSeo.includes(k)) {
                    continue;
                }
                const compact = k.replace(/-/g, "");
                if (blob.includes(k) || (compact.length > 0 && blob.includes(compact))) {
                    n += 2;
                }
            }
            if (cartSeo.includes("pouch")) {
                if (blob.includes("pouch") || blob.includes("500-ml") || blob.includes("500ml")) {
                    n += 3;
                }
            }
            return n;
        };
        const packPreference = (c) => {
            const blob = `${normalizeBbPdpSlug(c.urlSeo)} ${c.desc}`.toLowerCase();
            let n = 0;
            if (cartSeo.includes("pouch")) {
                if (blob.includes("pouch") || blob.includes("500-ml") || blob.includes("500ml")) {
                    n += 4;
                }
            }
            const nm = item.name.toLowerCase();
            if (nm.includes("1 l") || nm.includes("1l") || nm.includes("1 litre")) {
                if (blob.includes("1-l") || blob.includes("1l")) {
                    n += 4;
                }
            }
            return n;
        };
        let bestStrict = null;
        let bestScore = 0;
        let bestTie = -1;
        for (const c of allCandidates) {
            const s = bbSeoMatchScoreWithDesc(cartSeo, c.urlSeo, c.desc, item.name);
            const t = tieBreak(c);
            if (s > bestScore + 1e-9 || (Math.abs(s - bestScore) < 1e-9 && t > bestTie)) {
                bestScore = s;
                bestTie = t;
                bestStrict = c;
            }
        }
        let chosen = bestStrict;
        let usedLineFallback = false;
        if (chosen && bestScore < SEO_MATCH_MIN) {
            const soft = allCandidates.filter((c) => brandMatchesCartBlob(cartSeo, c.urlSeo, c.desc) &&
                bbFallbackLineHitRate(cartSeo, c.urlSeo, c.desc) >= SEO_FALLBACK_LINE_MIN);
            if (soft.length > 0) {
                soft.sort((a, b) => {
                    const fa = bbFallbackLineHitRate(cartSeo, a.urlSeo, a.desc);
                    const fb = bbFallbackLineHitRate(cartSeo, b.urlSeo, b.desc);
                    if (Math.abs(fa - fb) > 1e-6) {
                        return fb - fa;
                    }
                    const pa = packPreference(a);
                    const pb = packPreference(b);
                    if (pa !== pb) {
                        return pb - pa;
                    }
                    return a.sp - b.sp;
                });
                chosen = soft[0] ?? chosen;
                usedLineFallback = true;
            }
        }
        if (!chosen || (!usedLineFallback && bestScore < SEO_MATCH_MIN)) {
            return {
                platform: "bbnow",
                available: false,
                price: null,
                currency,
                productName: item.name,
                reason: `No listing row reached ${Math.round(SEO_MATCH_MIN * 100)}% SEO match (best ${(bestScore * 100).toFixed(0)}%)`
            };
        }
        return {
            platform: "bbnow",
            available: true,
            price: chosen.sp * item.quantity,
            currency,
            productName: chosen.desc.trim() || item.name
        };
    }
    catch (error) {
        return {
            platform: "bbnow",
            available: false,
            price: null,
            currency,
            productName: item.name,
            reason: error instanceof Error ? error.message : "BigBasket request failed"
        };
    }
};
const bbnowFetchItem = (item, context) => fetchPriceForItemWithCacheAndLimit("bbnow", item, context, () => fetchBbNowPrice(item, context));
export const bbnowConnector = {
    info: {
        id: "bbnow",
        label: "BigBasket Now",
        homepage: "https://www.bigbasket.com"
    },
    fetchPriceForItem: bbnowFetchItem,
    fetchPrices: async (items, context) => Promise.all(items.map((item) => bbnowFetchItem(item, context))),
    buildHandoffLink: (items) => {
        const query = items[0]?.name;
        const searchUrl = query ? buildSearchUrl("bbnow", query) : null;
        return {
            platform: "bbnow",
            url: searchUrl ?? "https://www.bigbasket.com",
            method: searchUrl ? "deeplink" : "manual",
            note: searchUrl
                ? `Search BigBasket for "${query}" then add remaining items.`
                : "Open BigBasket and add items manually."
        };
    }
};
