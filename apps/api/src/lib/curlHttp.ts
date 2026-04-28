import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { http1Request, type Http1Result } from "./http1Https.js";

const execFileAsync = promisify(execFile);

const allowedHosts = new Set([
  "blinkit.com",
  "bff-gateway.zepto.com",
  "www.zepto.com"
]);

const assertAllowedUrl = (url: string): void => {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    throw new Error("curl: invalid URL");
  }
  if (!allowedHosts.has(hostname)) {
    throw new Error(`curl: host not allowed: ${hostname}`);
  }
};

const parseCurlStdout = (stdout: string): Http1Result => {
  const idx = stdout.lastIndexOf("\n");
  if (idx === -1) {
    return { statusCode: 0, body: stdout };
  }
  const codeStr = stdout.slice(idx + 1).trim();
  const statusCode = Number.parseInt(codeStr, 10);
  if (!Number.isFinite(statusCode) || statusCode < 100 || statusCode > 599) {
    return { statusCode: 0, body: stdout };
  }
  return { statusCode, body: stdout.slice(0, idx) };
};

const baseCurlArgs = (): string[] => [
  "-sS",
  "--http1.1",
  "--connect-timeout",
  "15",
  "--max-time",
  "30",
  "-H",
  "Accept-Encoding: identity",
  "-w",
  "\n%{http_code}"
];

const headerArgs = (headers: Record<string, string>): string[] => {
  const out: string[] = [];
  for (const [k, v] of Object.entries(headers)) {
    out.push("-H", `${k}: ${v}`);
  }
  return out;
};

/** Same Blinkit/Zepto calls that work in the browser often need real curl (TLS/JA3). */
export const curlGet = async (
  url: string,
  headers: Record<string, string>
): Promise<Http1Result> => {
  assertAllowedUrl(url);
  const args = [...baseCurlArgs(), ...headerArgs(headers), url];
  const { stdout } = await execFileAsync("curl", args, {
    maxBuffer: 10 * 1024 * 1024
  });
  return parseCurlStdout(stdout.toString());
};

export const curlPost = async (
  url: string,
  headers: Record<string, string>,
  body: string
): Promise<Http1Result> => {
  assertAllowedUrl(url);
  const args = [
    ...baseCurlArgs(),
    "-X",
    "POST",
    ...headerArgs(headers),
    "--data-binary",
    body,
    url
  ];
  const { stdout } = await execFileAsync("curl", args, {
    maxBuffer: 10 * 1024 * 1024
  });
  return parseCurlStdout(stdout.toString());
};

export const curlAvailable = async (): Promise<boolean> => {
  try {
    await execFileAsync("curl", ["--version"], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
};

const cfOrHtmlBlock = (raw: string): boolean => {
  const s = raw.trimStart();
  return (
    s.startsWith("<!DOCTYPE") ||
    s.toLowerCase().startsWith("<html") ||
    s.includes("challenge-platform")
  );
};

/**
 * Node `https` can still get Cloudflare HTML (403). If the first attempt fails or
 * returns an HTML block page, retry with the system `curl` (same TLS stack as the CLI).
 */
export const http1WithCurlFallback = async (options: {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  logLabel?: string;
}): Promise<Http1Result> => {
  const body = options.body ?? "";
  const { url, method, headers, timeoutMs, logLabel } = options;

  let result: Http1Result | null = null;
  try {
    result = await Promise.race([
      http1Request({ url, method, headers, body }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timeout")), timeoutMs)
      )
    ]);
  } catch {
    result = null;
  }

  const ok =
    result !== null &&
    result.statusCode >= 200 &&
    result.statusCode < 300 &&
    !cfOrHtmlBlock(result.body);

  if (ok && result) {
    return result;
  }

  if (!(await curlAvailable())) {
    return result ?? { statusCode: 0, body: "" };
  }

  const tag = logLabel ?? "http";
  const why =
    result === null
      ? "timeout"
      : `HTTP ${result.statusCode}${cfOrHtmlBlock(result.body) ? " (HTML block)" : ""}`;
  console.log(`[${tag}] ${why} — retrying with curl`);

  return method === "GET"
    ? await curlGet(url, headers)
    : await curlPost(url, headers, body);
};
