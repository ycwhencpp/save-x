import https from "node:https";
import type { RequestOptions } from "node:https";
import { URL } from "node:url";

export type Http1Result = { statusCode: number; body: string };

/**
 * Blinkit (and some CDNs) reject Node's global fetch() with HTTP 403 while
 * curl and Node's https module over HTTP/1.1 succeed — TLS/JA3 differs.
 * Use this for third-party APIs that block Undici's fingerprint.
 */
export const http1Request = (options: {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
}): Promise<Http1Result> => {
  const u = new URL(options.url);
  const body = options.body ?? "";
  const headers = { ...options.headers };

  if (options.method === "POST") {
    headers["Content-Length"] = String(Buffer.byteLength(body));
  }

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        method: options.method,
        hostname: u.hostname,
        path: `${u.pathname}${u.search}`,
        headers,
        ALPNProtocols: ["http/1.1"]
      } as RequestOptions,
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8")
          });
        });
      }
    );
    req.on("error", reject);
    req.end(body.length > 0 ? body : undefined);
  });
};
