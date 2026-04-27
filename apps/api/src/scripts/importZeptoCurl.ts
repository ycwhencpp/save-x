import { readFile, writeFile } from "fs/promises";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, "../../.env");

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf-8").trim();
};

const parseCurlHeaders = (
  curl: string
): { headers: Record<string, string>; url: string | null } => {
  const headers: Record<string, string> = {};
  let url: string | null = null;

  const urlMatch =
    curl.match(/curl\s+['"]([^'"]+)['"]/) ?? curl.match(/curl\s+(\S+)/);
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

const parseDataRaw = (curl: string): string | null => {
  const m =
    curl.match(/--data-raw\s+['"]([\s\S]*?)['"](?:\s|$)/) ??
    curl.match(/--data-raw\s+(\{[\s\S]*\})/);
  return m?.[1]?.trim() ?? null;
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

const assign = (
  next: Record<string, string>,
  key: string,
  value: string | undefined
) => {
  if (value !== undefined && value !== "") {
    next[key] = value;
  }
};

const run = async () => {
  const inputPath = process.argv[2];
  const curl = inputPath
    ? (await readFile(inputPath, "utf-8")).trim()
    : await readStdin();

  if (!curl) {
    console.error("Provide curl via stdin or a file path argument.");
    process.exit(1);
  }

  const { headers } = parseCurlHeaders(curl);
  const rawBody = parseDataRaw(curl);

  let body: Record<string, unknown> = {};
  if (rawBody) {
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      console.error("Body is not valid JSON.");
      process.exit(1);
    }
  }

  let existing: Record<string, string> = {};
  try {
    existing = parseEnvFile(await readFile(envPath, "utf-8"));
  } catch {
    existing = {};
  }

  const next = { ...existing };

  assign(next, "ZEPTO_DEVICE_ID", headers.device_id ?? headers.deviceid);
  assign(next, "ZEPTO_STORE_ID", headers.store_id ?? headers.storeid);
  assign(next, "ZEPTO_STORE_IDS", headers.store_ids);
  assign(next, "ZEPTO_STORE_ETAS", headers.store_etas);
  assign(
    next,
    "ZEPTO_SESSION_ID",
    headers.session_id ??
      headers.sessionid ??
      (typeof body.userSessionId === "string" ? body.userSessionId : undefined)
  );
  assign(next, "ZEPTO_REQUEST_SIGNATURE", headers["request-signature"]);
  assign(next, "ZEPTO_X_XSRF_TOKEN", headers["x-xsrf-token"]);
  assign(next, "ZEPTO_X_CSRF_SECRET", headers["x-csrf-secret"]);
  assign(next, "ZEPTO_X_TIMEZONE", headers["x-timezone"]);
  assign(next, "ZEPTO_COMPATIBLE_COMPONENTS", headers.compatible_components);
  assign(next, "ZEPTO_MARKETPLACE_TYPE", headers.marketplace_type);
  assign(next, "ZEPTO_APP_VERSION", headers.app_version ?? headers.appversion);
  assign(next, "ZEPTO_APP_SUB_PLATFORM", headers.app_sub_platform);
  assign(next, "ZEPTO_SOURCE", headers.source);
  assign(next, "ZEPTO_AUTH_REVAMP_FLOW", headers.auth_revamp_flow);
  assign(next, "ZEPTO_USER_AGENT", headers["user-agent"]);
  assign(next, "ZEPTO_COOKIE", headers.cookie);

  if (typeof body.mode === "string" && body.mode.length > 0) {
    next.ZEPTO_SEARCH_MODE = body.mode;
  }

  await writeFile(envPath, serializeEnvFile(next), "utf-8");
  console.log(`Wrote ${envPath}`);
};

run().catch((error) => {
  console.error("Failed to import curl", error);
  process.exit(1);
});
