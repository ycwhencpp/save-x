import { Pool } from "undici";
const pools = new Map();
const getPool = (origin) => {
    let pool = pools.get(origin);
    if (!pool) {
        pool = new Pool(origin, {
            connections: 16,
            keepAliveTimeout: 30_000,
            keepAliveMaxTimeout: 60_000
        });
        pools.set(origin, pool);
    }
    return pool;
};
const headersToUndici = (headers, method, body) => {
    const out = { ...headers };
    if (method === "POST") {
        out["content-length"] = String(Buffer.byteLength(body));
    }
    return out;
};
/**
 * HTTP/1.1 requests with a keep-alive connection pool (undici).
 * Blinkit / some CDNs reject Undici/fetch fingerprints less often when pooled;
 * caller may still fall back to curl via {@link ../curlHttp.js}.
 */
export const http1Request = async (options) => {
    const u = new URL(options.url);
    const origin = u.origin;
    const pathAndQuery = `${u.pathname}${u.search}`;
    const body = options.body ?? "";
    const pool = getPool(origin);
    const reqHeaders = headersToUndici(options.headers, options.method, body);
    const reqOpts = {
        path: pathAndQuery,
        method: options.method,
        headers: reqHeaders,
        ...(options.method === "POST" ? { body } : {})
    };
    const res = await pool.request(reqOpts);
    const chunks = [];
    for await (const chunk of res.body) {
        chunks.push(Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString("utf8");
    return {
        statusCode: res.statusCode,
        body: text
    };
};
