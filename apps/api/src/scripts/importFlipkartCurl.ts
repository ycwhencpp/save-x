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
  const rawBody = parseDataRaw(curl);
  if (!rawBody) {
    console.error("Could not find --data-raw JSON body in curl.");
    process.exit(1);
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    console.error("Body is not valid JSON.");
    process.exit(1);
  }

  const loc = body.locationContext as Record<string, unknown> | undefined;
  const req = body.requestContext as Record<string, unknown> | undefined;
  const pincode = loc?.pincode;
  const ssid = req?.ssid;
  const sqid = req?.sqid;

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

  assignIfPresent("FLIPKART_COOKIE", headers.cookie || undefined);
  assignIfPresent("FLIPKART_USER_AGENT", headers["user-agent"] || undefined);
  assignIfPresent("FLIPKART_X_USER_AGENT", headers["x-user-agent"] || undefined);

  if (typeof pincode === "number") {
    next.FLIPKART_PINCODE = String(pincode);
  }
  if (typeof ssid === "string") {
    next.FLIPKART_REQUEST_SSID = ssid;
  }
  if (typeof sqid === "string") {
    next.FLIPKART_REQUEST_SQID = sqid;
  }

  try {
    if (url) {
      const parsed = new URL(url);
      next.FLIPKART_API_BASE = `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    /* ignore */
  }

  const net = (body.pageContext as Record<string, unknown> | undefined)
    ?.networkSpeed;
  if (typeof net === "number") {
    next.FLIPKART_NETWORK_SPEED = String(net);
  }

  await writeFile(envPath, serializeEnvFile(next), "utf-8");
  console.log(`Wrote ${envPath}`);
};

run().catch((error) => {
  console.error("Failed to import curl", error);
  process.exit(1);
});
