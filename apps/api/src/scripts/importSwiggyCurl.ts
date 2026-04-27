import { readFile, writeFile } from "fs/promises";
import { join } from "path";

const envPath = join(process.cwd(), ".env");

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf-8").trim();
};

const stripQuotes = (value: string): string => {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

const parseQueryParams = (url: string): Record<string, string> => {
  try {
    const parsed = new URL(url);
    const params: Record<string, string> = {};
    parsed.searchParams.forEach((value, key) => {
      params[key] = value;
    });
    return params;
  } catch {
    return {};
  }
};

const parseCurlHeaders = (
  curl: string
): { headers: Record<string, string>; url: string | null } => {
  const headers: Record<string, string> = {};
  let url: string | null = null;

  const urlMatch =
    curl.match(/curl\s+['"]([^'"]+)['"]/) ??
    curl.match(/curl\s+(\S+)/);
  if (urlMatch?.[1]) {
    url = urlMatch[1];
  }

  const headerRegex = /-H\s+['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = headerRegex.exec(curl)) !== null) {
    const raw = match[1];
    const colonIndex = raw.indexOf(":");
    if (colonIndex === -1) {
      continue;
    }
    const name = raw.slice(0, colonIndex).trim().toLowerCase();
    const value = raw.slice(colonIndex + 1).trim();
    headers[name] = value;
  }

  const cookieMatch = curl.match(/-b\s+['"]([^'"]+)['"]/);
  if (cookieMatch?.[1]) {
    headers.cookie = cookieMatch[1];
  }

  return { headers, url };
};

const pickCookieValue = (cookieHeader: string, key: string): string | null => {
  const parts = cookieHeader.split(";").map((part) => part.trim());
  for (const part of parts) {
    if (part.toLowerCase().startsWith(`${key.toLowerCase()}=`)) {
      return part.slice(key.length + 1);
    }
  }
  return null;
};

const decodeUserLocation = (
  cookieHeader: string
): { lat: string | null; lng: string | null } => {
  const raw = pickCookieValue(cookieHeader, "userLocation");
  if (!raw) {
    return { lat: null, lng: null };
  }

  try {
    const decoded = decodeURIComponent(raw);
    const parsed = JSON.parse(decoded) as { lat?: number; lng?: number };
    return {
      lat: typeof parsed.lat === "number" ? String(parsed.lat) : null,
      lng: typeof parsed.lng === "number" ? String(parsed.lng) : null
    };
  } catch {
    return { lat: null, lng: null };
  }
};

const parseEnvFile = (content: string): Record<string, string> => {
  const entries: Record<string, string> = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      continue;
    }
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    entries[key] = value;
  }
  return entries;
};

const serializeEnvFile = (entries: Record<string, string>): string =>
  `${Object.entries(entries)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n")}\n`;

const run = async () => {
  const inputPath = process.argv[2];
  const curl = inputPath
    ? (await readFile(inputPath, "utf-8")).trim()
    : await readStdin();

  if (!curl) {
    console.error("Provide curl via stdin or a file path argument.");
    process.exit(1);
  }

  const { headers, url } = parseCurlHeaders(curl);
  const cookieHeader = headers.cookie ?? "";
  const userAgent = headers["user-agent"];
  const matcher = headers.matcher;
  const deviceId = headers["x-device-id"];
  const buildVersion = headers["x-build-version"];
  const referer = headers.referer;

  const query = url ? parseQueryParams(url) : {};
  const storeId = query.storeId ?? query.primaryStoreId;
  const categoryName = query.categoryName;
  const taxonomyType = query.taxonomyType;
  const trackingId = query.trackingId;

  const { lat, lng } = cookieHeader
    ? decodeUserLocation(cookieHeader)
    : { lat: null, lng: null };

  const isItemEndpoint = url?.includes("/api/instamart/item/v2/");
  const isCategoryListingEndpoint = url?.includes(
    "/api/instamart/category-listing/"
  );
  const isSuggestItemsEndpoint = url?.includes(
    "/api/instamart/search/suggest-items"
  );
  const useItemEndpoint = isItemEndpoint ? "true" : undefined;

  let existing: Record<string, string> = {};
  try {
    existing = parseEnvFile(await readFile(envPath, "utf-8"));
  } catch {
    existing = {};
  }

  const next = { ...existing };

  const assignIfPresent = (key: string, value: string | undefined) => {
    if (value !== undefined && value !== "") {
      next[key] = value;
    }
  };

  assignIfPresent("SWIGGY_LAT", lat ?? undefined);
  assignIfPresent("SWIGGY_LNG", lng ?? undefined);
  assignIfPresent("SWIGGY_COOKIE", cookieHeader || undefined);
  assignIfPresent("SWIGGY_USER_AGENT", userAgent || undefined);
  assignIfPresent("SWIGGY_STORE_ID", storeId || undefined);
  assignIfPresent(
    "SWIGGY_CATEGORY_NAME",
    categoryName ? stripQuotes(categoryName) : undefined
  );
  assignIfPresent(
    "SWIGGY_TAXONOMY_TYPE",
    taxonomyType ? stripQuotes(taxonomyType) : undefined
  );
  assignIfPresent("SWIGGY_MATCHER", matcher || undefined);
  if (isCategoryListingEndpoint) {
    next.SWIGGY_USE_CATEGORY_LISTING = "true";
    assignIfPresent("SWIGGY_MATCHER_CATEGORY", matcher || undefined);
    assignIfPresent("SWIGGY_REFERER_CATEGORY", referer || undefined);
  }
  if (isItemEndpoint) {
    assignIfPresent("SWIGGY_MATCHER_ITEM", matcher || undefined);
    assignIfPresent("SWIGGY_REFERER_ITEM", referer || undefined);
  }
  if (isSuggestItemsEndpoint) {
    assignIfPresent("SWIGGY_MATCHER_SEARCH", matcher || undefined);
    assignIfPresent("SWIGGY_REFERER_SEARCH_SUGGEST", referer || undefined);
    assignIfPresent("SWIGGY_TRACKING_ID", trackingId || undefined);
  }
  assignIfPresent("SWIGGY_DEVICE_ID", deviceId || undefined);
  assignIfPresent("SWIGGY_BUILD_VERSION", buildVersion || undefined);
  assignIfPresent("SWIGGY_REFERER", referer || undefined);
  if (useItemEndpoint) {
    next.SWIGGY_USE_ITEM_ENDPOINT = "true";
  }

  await writeFile(envPath, serializeEnvFile(next), "utf-8");
  console.log(`Wrote ${envPath}`);
};

run().catch((error) => {
  console.error("Failed to import curl", error);
  process.exit(1);
});
