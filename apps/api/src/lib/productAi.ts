import {
  normalizeBrand,
  parseQuantity,
  scoreCrossplatformMatch
} from "../connectors/utils.js";

export type NormalizedProduct = {
  brand: string | null;
  name: string;
  variant: string | null;
  size: number | null;
  unit: "g" | "ml" | "pcs" | "unknown" | null;
  packCount: number | null;
  source: "local" | "gemini";
};

const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() || "";
const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-1.5-flash";
const GEMINI_ENABLED =
  GEMINI_API_KEY.length > 0 && process.env.AI_MATCH_ENABLED !== "0";

const NORMALIZE_CACHE = new Map<string, NormalizedProduct>();

const NAME_STOPWORDS = new Set([
  "with",
  "and",
  "no",
  "free",
  "new",
  "fresh",
  "premium",
  "natural",
  "original",
  "classic",
  "special",
  "of",
  "in",
  "on",
  "for",
  "the",
  "a",
  "an"
]);

const stripQuantityMentions = (s: string): string =>
  s
    .replace(/\d+\s*x\s*\d+(?:\.\d+)?\s*(?:kg|g|gm|l|ltr|litre|liter|ml)/gi, " ")
    .replace(/pack\s+of\s+\d+/gi, " ")
    .replace(
      /\d+(?:\.\d+)?\s*(?:kg|kgs|g|gm|gms|gram|grams|l|ltr|ltrs|litre|litres|liter|liters|ml|mls|pcs|pc|oz)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();

const tokenizeName = (s: string): string[] => {
  const cleaned = stripQuantityMentions(s.toLowerCase());
  return cleaned
    .split(/[\s|,.()/\-]+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t.length > 1 && !NAME_STOPWORDS.has(t));
};

const buildLocalNormalized = (title: string): NormalizedProduct => {
  const qty = parseQuantity(title);
  const brand = normalizeBrand(title);
  const packMatch = title.toLowerCase().match(/pack\s+of\s+(\d+)/);
  const packCount = packMatch ? Number.parseInt(packMatch[1]!, 10) : null;
  const tokens = tokenizeName(title).filter((t) => t !== brand);
  const name = tokens.join(" ").trim() || title.trim();
  return {
    brand,
    name,
    variant: null,
    size: qty?.totalGrams ?? null,
    unit: qty?.unit ?? null,
    packCount,
    source: "local"
  };
};

const extractJsonObject = (text: string): string | null => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  return text.slice(start, end + 1);
};

const parseGeminiResponse = (raw: string): NormalizedProduct | null => {
  const json = extractJsonObject(raw);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<NormalizedProduct>;
    if (!parsed || typeof parsed !== "object") return null;
    const name = typeof parsed.name === "string" ? parsed.name.trim() : "";
    if (!name) return null;
    return {
      brand: typeof parsed.brand === "string" ? parsed.brand.trim() : null,
      name,
      variant: typeof parsed.variant === "string" ? parsed.variant.trim() : null,
      size: typeof parsed.size === "number" && Number.isFinite(parsed.size)
        ? parsed.size
        : null,
      unit:
        parsed.unit === "g" ||
        parsed.unit === "ml" ||
        parsed.unit === "pcs" ||
        parsed.unit === "unknown"
          ? parsed.unit
          : null,
      packCount:
        typeof parsed.packCount === "number" && Number.isFinite(parsed.packCount)
          ? parsed.packCount
          : null,
      source: "gemini"
    };
  } catch {
    return null;
  }
};

const normalizeViaGemini = async (
  title: string,
  description?: string
): Promise<NormalizedProduct | null> => {
  if (!GEMINI_ENABLED) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const prompt = [
      "Extract product attributes from the grocery title below.",
      "Return ONLY a JSON object with keys:",
      'brand (string or null), name (string), variant (string or null), size (number or null), unit ("g"|"ml"|"pcs"|null), packCount (number or null).',
      "Rules:",
      "- name should be the core product name without brand/size/pack.",
      "- size is the numeric quantity (e.g. 500 for 500 ml).",
      "- unit is g/ml/pcs when clear, otherwise null.",
      "",
      `title: ${title}`,
      description ? `description: ${description}` : ""
    ]
      .filter(Boolean)
      .join("\n");

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        GEMINI_MODEL
      )}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
      {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            topP: 0.1,
            maxOutputTokens: 256
          }
        })
      }
    );

    const raw = await response.text();
    if (!response.ok) {
      console.log("[ai] gemini normalize failed", response.status, raw.slice(0, 160));
      return null;
    }

    const data = JSON.parse(raw) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    return parseGeminiResponse(text);
  } catch (error) {
    console.log(
      "[ai] gemini normalize error",
      error instanceof Error ? error.message : error
    );
    return null;
  } finally {
    clearTimeout(timeout);
  }
};

export const normalizeProduct = async (
  title: string,
  description?: string
): Promise<NormalizedProduct> => {
  const key = `${title}::${description ?? ""}`.toLowerCase();
  const cached = NORMALIZE_CACHE.get(key);
  if (cached) return cached;

  const local = buildLocalNormalized(title);
  if (!GEMINI_ENABLED) {
    NORMALIZE_CACHE.set(key, local);
    return local;
  }

  const ai = await normalizeViaGemini(title, description);
  const merged = ai
    ? {
        ...local,
        ...ai,
        brand: ai.brand ?? local.brand,
        size: ai.size ?? local.size,
        unit: ai.unit ?? local.unit,
        packCount: ai.packCount ?? local.packCount,
        source: "gemini" as const
      }
    : local;
  NORMALIZE_CACHE.set(key, merged);
  return merged;
};

export const scoreNormalizedMatch = (
  a: NormalizedProduct,
  b: NormalizedProduct
): number => {
  if (!a.name || !b.name) return 0;
  if (a.brand && b.brand && a.brand !== b.brand) return 0;

  const aTokens = new Set(tokenizeName(a.name));
  const bTokens = new Set(tokenizeName(b.name));
  if (aTokens.size === 0 || bTokens.size === 0) return 0;

  let intersection = 0;
  for (const t of aTokens) {
    if (bTokens.has(t)) intersection++;
  }
  const union = new Set([...aTokens, ...bTokens]).size;
  const nameScore = union ? intersection / union : 0;

  let sizeScore = 0.5;
  if (a.size && b.size && a.unit && b.unit && a.unit === b.unit) {
    const diff = Math.abs(a.size - b.size);
    const max = Math.max(a.size, b.size);
    sizeScore = max === 0 ? 0.5 : Math.max(0, 1 - diff / max);
    if (diff / max > 0.3) return 0;
  }

  const brandScore = a.brand && b.brand ? 1 : 0.6;
  return brandScore * 0.3 + nameScore * 0.5 + sizeScore * 0.2;
};

export const pickBestCandidateWithAi = async <T extends { name: string; price: number }>(
  candidates: T[],
  cartLineName: string,
  threshold: number
): Promise<T | null> => {
  if (candidates.length === 0) return null;

  const baseline = candidates
    .map((c) => ({ candidate: c, score: scoreCrossplatformMatch(c.name, cartLineName) }))
    .sort((a, b) => b.score - a.score);

  let bestScore = baseline[0]?.score ?? 0;
  let best = bestScore >= threshold ? baseline[0]!.candidate : null;

  if (!GEMINI_ENABLED) {
    return best;
  }

  const top = baseline.slice(0, 6).map((b) => b.candidate);
  const cartNorm = await normalizeProduct(cartLineName);
  for (const candidate of top) {
    const candNorm = await normalizeProduct(candidate.name);
    const aiScore = scoreNormalizedMatch(candNorm, cartNorm);
    const baseScore =
      baseline.find((b) => b.candidate.name === candidate.name)?.score ?? 0;
    const finalScore = Math.max(aiScore, baseScore);
    if (finalScore >= threshold && finalScore > bestScore) {
      bestScore = finalScore;
      best = candidate;
    }
  }

  return best;
};
