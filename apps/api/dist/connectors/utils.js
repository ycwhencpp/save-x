/** Skip pack-size tokens so "500 ml" in the cart still matches titles without that text. */
const QUERY_MATCH_STOPWORDS = new Set([
    "ml",
    "l",
    "ltr",
    "g",
    "gm",
    "kg",
    "pcs",
    "pc",
    "pack",
    "pkt",
    "the",
    "a",
    "an",
    "oz",
    "fl"
]);
/** Filler words that add no product-identity signal in search queries or matching. */
const FILLER_WORDS = new Set([
    "with", "and", "no", "high", "low", "extra", "added", "free", "rich",
    "pure", "fresh", "premium", "natural", "organic", "best", "new", "super",
    "real", "original", "classic", "special", "quality", "finest",
    "refined", "unrefined", "contains", "made", "from", "for", "its",
    "the", "a", "an", "of", "in", "on", "by", "to"
]);
/** Core product nouns — high signal for what the product actually IS. */
const PRODUCT_NOUNS = new Set([
    "milk", "muesli", "oats", "bread", "rice", "atta", "sugar", "salt", "oil",
    "water", "tea", "coffee", "butter", "cheese", "eggs", "honey", "cornflakes",
    "noodles", "biscuits", "biscuit", "cookies", "chips", "juice", "yogurt",
    "curd", "paneer", "ghee", "flour", "dal", "soap", "shampoo", "toothpaste",
    "detergent", "cereal", "granola", "protein", "bar", "chocolate", "cream",
    "paste", "sauce", "ketchup", "jam", "pickle", "masala", "spice", "powder",
    "poha", "upma", "dosa", "idli", "roti", "chapati", "paratha", "sambar",
    "chutney", "mayonnaise", "vinegar", "soda", "drink", "energy", "snack",
    "nuts", "almonds", "cashew", "raisin", "peanut", "walnut", "seeds",
    "flakes", "porridge", "millet", "quinoa", "chia"
]);
// ─── Brand aliases ───────────────────────────────────────────────────────────
const BRAND_ALIASES = {
    "yogabar": "yogabar", "yoga bar": "yogabar", "yoga-bar": "yogabar",
    "kellogg": "kelloggs", "kelloggs": "kelloggs",
    "coca cola": "cocacola", "coca-cola": "cocacola", "coke": "cocacola",
    "pepsi": "pepsi", "pepsico": "pepsi",
    "sprite": "sprite", "fanta": "fanta", "thumbs up": "thumbsup", "thums up": "thumbsup",
    "amul": "amul", "mother dairy": "motherdairy", "motherdairy": "motherdairy",
    "nestle": "nestle", "nescafe": "nestle",
    "britannia": "britannia", "parle": "parle",
    "haldiram": "haldirams", "haldirams": "haldirams",
    "bikano": "bikano", "balaji": "balaji",
    "lays": "lays",
    "kurkure": "kurkure", "bingo": "bingo",
    "sunfeast": "sunfeast", "oreo": "oreo",
    "saffola": "saffola", "quaker": "quaker",
    "bagrry": "bagrrys", "bagrrys": "bagrrys",
    "true elements": "trueelements", "trueelements": "trueelements",
    "red bull": "redbull", "redbull": "redbull",
    "bisleri": "bisleri", "kinley": "kinley",
    "dove": "dove", "pantene": "pantene",
    "head shoulders": "headandshoulders", "head & shoulders": "headandshoulders",
    "head and shoulders": "headandshoulders",
    "sunsilk": "sunsilk", "clinic plus": "clinicplus",
    "dettol": "dettol", "lifebuoy": "lifebuoy", "lux": "lux",
    "pears": "pears", "santoor": "santoor",
    "colgate": "colgate", "pepsodent": "pepsodent", "closeup": "closeup", "close up": "closeup",
    "oral b": "oralb", "oral-b": "oralb",
    "surf excel": "surfexcel", "surfexcel": "surfexcel",
    "ariel": "ariel", "tide": "tide", "rin": "rin", "wheel": "wheel",
    "vim": "vim", "pril": "pril", "exo": "exo",
    "harpic": "harpic", "lizol": "lizol",
    "maggi": "maggi", "knorr": "knorr",
    "mtr": "mtr", "everest": "everest", "mdh": "mdh",
    "tata": "tata", "tata tea": "tatatea",
    "dabur": "dabur", "patanjali": "patanjali",
    "maaza": "maaza", "frooti": "frooti", "tropicana": "tropicana",
    "act ii": "actii", "act2": "actii",
    "too yumm": "tooyumm", "tooyumm": "tooyumm",
    "epigamia": "epigamia", "raw pressery": "rawpressery",
    "paper boat": "paperboat", "paperboat": "paperboat",
    "sting": "sting", "limca": "limca",
    "nandini": "nandini", "go cheese": "gocheese",
    "kwality walls": "kwalitywalls", "kwality": "kwalitywalls",
    "vadilal": "vadilal",
    "aashirvaad": "aashirvaad", "fortune": "fortune", "sundrop": "sundrop",
    "del monte": "delmonte", "delmonte": "delmonte",
    "kissan": "kissan",
    "glucon d": "glucond", "glucon-d": "glucond",
    "boost": "boost", "horlicks": "horlicks", "bournvita": "bournvita",
    "complan": "complan"
};
/** Multi-word brands sorted longest-first for greedy matching. */
const MULTI_WORD_BRANDS = Object.keys(BRAND_ALIASES)
    .filter((k) => k.includes(" ") || k.includes("-"))
    .sort((a, b) => b.length - a.length);
/**
 * Extract canonical brand id from a product name.
 * Checks multi-word brands first ("yoga bar"), then single tokens.
 */
export const normalizeBrand = (name) => {
    const lower = name.toLowerCase().replace(/['\u2019`]/g, "");
    for (const mw of MULTI_WORD_BRANDS) {
        if (lower.includes(mw)) {
            return BRAND_ALIASES[mw];
        }
    }
    const words = lower.replace(/[^a-z0-9\s]/g, " ").split(/\s+/);
    for (const w of words) {
        if (w.length >= 2 && BRAND_ALIASES[w]) {
            return BRAND_ALIASES[w];
        }
    }
    return null;
};
/** Check if two (possibly null) brand ids refer to the same brand. */
const brandsMatch = (a, b) => {
    if (!a || !b)
        return null;
    if (a === b)
        return true;
    const strip = (s) => s.replace(/s$/, "");
    return strip(a) === strip(b);
};
const QTY_PATTERNS = [
    [
        /(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*(kg|g|gm|l|ltr|litre|liter|ml)/i,
        (m) => {
            const count = parseInt(m[1], 10);
            const val = parseFloat(m[2]);
            const u = m[3].toLowerCase();
            const isLiquid = u === "l" || u === "ltr" || u === "litre" || u === "liter" || u === "ml";
            const mult = u === "kg" || u === "l" || u === "ltr" || u === "litre" || u === "liter" ? 1000 : 1;
            const total = count * val * mult;
            return { totalGrams: total, unit: isLiquid ? "ml" : "g", display: m[0] };
        }
    ],
    [
        /pack\s+of\s+(\d+)/i,
        (m) => ({ totalGrams: parseInt(m[1], 10), unit: "pcs", display: m[0] })
    ],
    [
        /(\d+(?:\.\d+)?)\s*(kg|kgs)/i,
        (m) => ({ totalGrams: parseFloat(m[1]) * 1000, unit: "g", display: m[0] })
    ],
    [
        /(\d+(?:\.\d+)?)\s*(g|gm|gms|gram|grams)/i,
        (m) => ({ totalGrams: parseFloat(m[1]), unit: "g", display: m[0] })
    ],
    [
        /(\d+(?:\.\d+)?)\s*(l|ltr|ltrs|litre|litres|liter|liters)/i,
        (m) => ({ totalGrams: parseFloat(m[1]) * 1000, unit: "ml", display: m[0] })
    ],
    [
        /(\d+(?:\.\d+)?)\s*(ml|mls)/i,
        (m) => ({ totalGrams: parseFloat(m[1]), unit: "ml", display: m[0] })
    ]
];
export const parseQuantity = (text) => {
    if (!text)
        return null;
    const s = text.toLowerCase().trim();
    for (const [re, build] of QTY_PATTERNS) {
        const m = s.match(re);
        if (m)
            return build(m);
    }
    return null;
};
/**
 * Compare the cart line's quantity against the matched product's quantity.
 * Returns a user-facing note like "Price is for 1 L" when there's a mismatch,
 * or undefined when quantities match (or can't be compared).
 *
 * @param cartLineName  Full cart line name (e.g. "Amul Gold 500 ml")
 * @param matchedQtyDisplay  The matched product's quantity string (e.g. "1 L", "400 g").
 *                           Can come from BB's `w` field or parsed from product name.
 */
export const buildQuantityMismatchNote = (cartLineName, matchedQtyDisplay) => {
    if (!matchedQtyDisplay)
        return undefined;
    const cartQty = parseQuantity(cartLineName);
    const matchedQty = parseQuantity(matchedQtyDisplay);
    if (!cartQty || !matchedQty) {
        return `Price is for ${matchedQtyDisplay}`;
    }
    if (cartQty.unit !== matchedQty.unit) {
        return `Price is for ${matchedQtyDisplay}`;
    }
    const maxQ = Math.max(cartQty.totalGrams, matchedQty.totalGrams);
    if (maxQ === 0)
        return undefined;
    const diff = Math.abs(cartQty.totalGrams - matchedQty.totalGrams);
    if (diff / maxQ <= 0.05)
        return undefined;
    return `Price is for ${matchedQtyDisplay}`;
};
/** Strip quantity mentions from a string (for cleaner token comparison). */
const stripQuantityMentions = (s) => s
    .replace(/\d+\s*x\s*\d+(?:\.\d+)?\s*(?:kg|g|gm|l|ltr|litre|liter|ml)/gi, " ")
    .replace(/pack\s+of\s+\d+/gi, " ")
    .replace(/\d+(?:\.\d+)?\s*(?:kg|kgs|g|gm|gms|gram|grams|l|ltr|ltrs|litre|litres|liter|liters|ml|mls|pcs|pc|oz)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
// ─── Smart search query ─────────────────────────────────────────────────────
/**
 * Shorten a long cart line name into an effective search query for external platforms.
 *
 * "Yoga Bar High Protein Muesli With Probiotics and Whey,No Refined Sugar,Choco Almond,High Fiber"
 *  -> "Yoga Bar Protein Muesli"
 */
export const smartSearchQuery = (cartLineName) => {
    let s = cartLineName.trim();
    if (!s)
        return s;
    // 1. Cut at first comma, pipe, or parenthesis — everything after is variant/marketing
    const cutIdx = s.search(/[,()|]/);
    if (cutIdx > 4) {
        s = s.slice(0, cutIdx).trim();
    }
    // 2. Remove quantity mentions
    s = stripQuantityMentions(s);
    // 3. Tokenize and classify
    const raw = s.split(/\s+/).filter((w) => w.length > 0);
    if (raw.length <= 5) {
        return raw.join(" ");
    }
    const lower = s.toLowerCase();
    // 4. Extract brand (keep original casing from the raw tokens)
    const brandId = normalizeBrand(lower);
    let brandTokens = [];
    if (brandId) {
        for (const mw of MULTI_WORD_BRANDS) {
            const idx = lower.indexOf(mw);
            if (idx !== -1 && BRAND_ALIASES[mw] === brandId) {
                const wordCount = mw.split(/[\s-]+/).length;
                const before = s.slice(0, idx).split(/\s+/).filter(Boolean).length;
                brandTokens = raw.slice(before, before + wordCount);
                break;
            }
        }
        if (brandTokens.length === 0) {
            for (let i = 0; i < raw.length; i++) {
                const w = raw[i].toLowerCase().replace(/[^a-z0-9]/g, "");
                if (BRAND_ALIASES[w] === brandId) {
                    brandTokens = [raw[i]];
                    break;
                }
            }
        }
    }
    // 5. Pick important product tokens (nouns first, then non-filler)
    const brandLower = new Set(brandTokens.map((t) => t.toLowerCase()));
    const nounTokens = [];
    const otherTokens = [];
    for (const t of raw) {
        const tl = t.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (brandLower.has(t.toLowerCase()))
            continue;
        if (FILLER_WORDS.has(tl))
            continue;
        if (QUERY_MATCH_STOPWORDS.has(tl))
            continue;
        if (/^\d+$/.test(tl))
            continue;
        if (tl.length < 2)
            continue;
        if (PRODUCT_NOUNS.has(tl)) {
            nounTokens.push(t);
        }
        else {
            otherTokens.push(t);
        }
    }
    // Prefer nouns, then fill with other meaningful tokens, cap at 3 product tokens
    const productTokens = [...nounTokens, ...otherTokens].slice(0, 3);
    const parts = [...brandTokens, ...productTokens];
    return parts.length > 0 ? parts.join(" ") : raw.slice(0, 4).join(" ");
};
// ─── Scored cross-platform matcher ───────────────────────────────────────────
/** Extract the set of PRODUCT_NOUNS present in a string. */
const extractProductNouns = (s) => {
    const nouns = new Set();
    for (const t of s.split(/[\s|,.()/\-]+/)) {
        const w = t.replace(/[^a-z0-9]/g, "");
        if (PRODUCT_NOUNS.has(w)) {
            nouns.add(w);
        }
    }
    return nouns;
};
/**
 * Score how well a catalog product name matches a cart line name.
 * Returns 0..1 where higher is better.
 * Weights: brand 0.3, token overlap 0.5, quantity 0.2.
 *
 * Hard vetoes (return 0):
 * - Both sides have a detected brand and they differ.
 * - Both sides have product nouns and they share none in common.
 */
export const scoreCrossplatformMatch = (catalogProductName, cartLineName) => {
    const cat = catalogProductName.toLowerCase().replace(/['\u2019`]/g, "").trim();
    const cart = cartLineName.toLowerCase().replace(/['\u2019`]/g, "").trim();
    if (!cat || !cart)
        return 0;
    if (cat === cart)
        return 1;
    // --- Hard veto: brand mismatch ---
    const catBrand = normalizeBrand(cat);
    const cartBrand = normalizeBrand(cart);
    const bm = brandsMatch(catBrand, cartBrand);
    if (bm === false)
        return 0;
    // --- Hard veto: product noun mismatch ---
    const catNouns = extractProductNouns(cat);
    const cartNouns = extractProductNouns(cart);
    if (catNouns.size > 0 && cartNouns.size > 0) {
        let nounOverlap = false;
        for (const n of catNouns) {
            if (cartNouns.has(n)) {
                nounOverlap = true;
                break;
            }
        }
        if (!nounOverlap)
            return 0;
    }
    const catClean = stripQuantityMentions(cat);
    const cartClean = stripQuantityMentions(stripCartLineMarketingSuffix(cart));
    if (catClean && cartClean && (catClean.includes(cartClean) || cartClean.includes(catClean))) {
        return 0.95;
    }
    // --- Brand score (0.3) ---
    let brandScore;
    if (bm === true)
        brandScore = 1;
    else
        brandScore = 0.5;
    // --- Token overlap score (0.5) ---
    const tokenize = (s) => {
        const cleaned = stripQuantityMentions(s);
        const tokens = new Set();
        for (const t of cleaned.split(/[\s|,.()/\-]+/)) {
            const w = t.replace(/[^a-z0-9]/g, "");
            if (w.length < 2)
                continue;
            if (QUERY_MATCH_STOPWORDS.has(w))
                continue;
            if (FILLER_WORDS.has(w))
                continue;
            if (/^\d+$/.test(w))
                continue;
            tokens.add(w);
        }
        return tokens;
    };
    const catTokens = tokenize(cat);
    const cartTokens = tokenize(cart);
    if (catTokens.size === 0 || cartTokens.size === 0)
        return 0;
    let intersection = 0;
    for (const t of catTokens) {
        if (cartTokens.has(t))
            intersection++;
    }
    const union = new Set([...catTokens, ...cartTokens]).size;
    const jaccard = union > 0 ? intersection / union : 0;
    let coverageHits = 0;
    for (const t of cartTokens) {
        if (cat.includes(t))
            coverageHits++;
    }
    const coverage = coverageHits / cartTokens.size;
    const tokenScore = Math.max(jaccard, coverage);
    // --- Quantity score (0.2) + hard veto for large mismatches ---
    const catQty = parseQuantity(catalogProductName);
    const cartQty = parseQuantity(cartLineName);
    let qtyScore;
    if (catQty && cartQty && catQty.unit === cartQty.unit) {
        const diff = Math.abs(catQty.totalGrams - cartQty.totalGrams);
        const maxQty = Math.max(catQty.totalGrams, cartQty.totalGrams);
        if (maxQty === 0) {
            qtyScore = 0.5;
        }
        else if (diff === 0) {
            qtyScore = 1;
        }
        else if (diff / maxQty <= 0.05) {
            qtyScore = 0.8;
        }
        else if (diff / maxQty <= 0.15) {
            qtyScore = 0.4;
        }
        else if (diff / maxQty >= 0.4) {
            return 0;
        }
        else {
            qtyScore = 0;
        }
    }
    else if (!catQty && !cartQty) {
        qtyScore = 0.5;
    }
    else {
        qtyScore = 0.3;
    }
    return brandScore * 0.3 + tokenScore * 0.5 + qtyScore * 0.2;
};
export const CROSSPLATFORM_MATCH_THRESHOLD = 0.5;
// ─── Original matching (kept for backward compat) ────────────────────────────
/** Strip trailing marketing clauses so cart lines match catalog titles. */
export const stripCartLineMarketingSuffix = (name) => {
    const i = name.indexOf("(");
    const base = (i > 0 ? name.slice(0, i) : name).trim();
    return base.length > 0 ? base : name.trim();
};
const normalizeApostrophes = (s) => s.toLowerCase().replace(/['\u2019`]/g, "").replace(/\s+/g, " ").trim();
export const scoreCatalogNameVsCartLine = (catalogName, cartLine) => {
    const p = normalizeApostrophes(catalogName);
    const c = normalizeApostrophes(stripCartLineMarketingSuffix(cartLine));
    if (!p || !c) {
        return 0;
    }
    if (p.includes(c) || c.includes(p)) {
        return 1;
    }
    const tokens = c
        .split(/[\s|,.()/]+/)
        .map((t) => t.replace(/[^a-z0-9]/g, ""))
        .filter((t) => {
        if (t.length < 2) {
            return false;
        }
        if (/^\d+$/.test(t)) {
            return false;
        }
        return !QUERY_MATCH_STOPWORDS.has(t);
    });
    if (tokens.length === 0) {
        return 0;
    }
    const hits = tokens.filter((t) => p.includes(t)).length;
    return hits / tokens.length;
};
export const productNameMatchesSearchQuery = (productName, searchQuery) => {
    const pn = productName.toLowerCase().trim();
    const q = searchQuery.toLowerCase().trim();
    if (!pn || !q) {
        return false;
    }
    if (pn.includes(q)) {
        return true;
    }
    const tokens = q
        .split(/[\s|,.()/]+/)
        .map((t) => t.replace(/[^a-z0-9]/g, ""))
        .filter((t) => {
        if (t.length < 2) {
            return false;
        }
        if (/^\d+$/.test(t)) {
            return false;
        }
        return !QUERY_MATCH_STOPWORDS.has(t);
    });
    if (tokens.length === 0) {
        return pn.includes(q);
    }
    return tokens.every((t) => pn.includes(t));
};
// ─── Search URLs ─────────────────────────────────────────────────────────────
/** Public web search URLs for handoff / "open in browser" — not the BFF JSON APIs. */
const searchTemplates = {
    zepto: "https://www.zepto.com/search?query=",
    blinkit: "https://blinkit.com/s/?q=",
    instamart: "https://www.swiggy.com/instamart/search?query=",
    bbnow: "https://www.bigbasket.com/ps/?q=",
    amazon_now: "https://www.amazon.in/s?k=",
    flipkart_minutes: "https://www.flipkart.com/hyperlocal/pr/search?marketplace=HYPERLOCAL&q="
};
export const buildSearchUrl = (platform, query) => {
    const template = searchTemplates[platform];
    if (!template) {
        return null;
    }
    return `${template}${encodeURIComponent(query)}`;
};
