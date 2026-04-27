import { readFile, writeFile } from "fs/promises";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
const __dirname = dirname(fileURLToPath(import.meta.url));
/** Prefer `apps/api/.env` whether you run from repo root or `apps/api`. */
const envPath = resolve(__dirname, "../../.env");
const readStdin = async () => {
    const chunks = [];
    for await (const chunk of process.stdin) {
        chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf-8").trim();
};
const parseCurlHeaders = (curl) => {
    const headers = {};
    const cookies = {};
    const headerRegex = /-H\s+['"]([^'"]+)['"]/g;
    let match;
    while ((match = headerRegex.exec(curl)) !== null) {
        const header = match[1];
        const colonIdx = header.indexOf(":");
        if (colonIdx > 0) {
            const key = header.slice(0, colonIdx).trim().toLowerCase();
            const value = header.slice(colonIdx + 1).trim();
            headers[key] = value;
        }
    }
    const cookieMatch = curl.match(/-b\s+['"]([^'"]+)['"]/);
    if (cookieMatch?.[1]) {
        const cookieStr = cookieMatch[1];
        for (const part of cookieStr.split(";")) {
            const eqIdx = part.indexOf("=");
            if (eqIdx > 0) {
                const key = part.slice(0, eqIdx).trim();
                const value = part.slice(eqIdx + 1).trim();
                cookies[key] = value;
            }
        }
    }
    return { headers, cookies };
};
const main = async () => {
    console.log("Paste the Blinkit curl command and press Ctrl+D when done:\n");
    const curl = await readStdin();
    if (!curl) {
        console.error("No curl input received.");
        process.exit(1);
    }
    const { headers, cookies } = parseCurlHeaders(curl);
    const updates = {};
    if (headers.auth_key) {
        updates.BLINKIT_AUTH_KEY = headers.auth_key;
    }
    if (headers.device_id) {
        updates.BLINKIT_DEVICE_ID = headers.device_id;
    }
    if (headers.session_uuid) {
        updates.BLINKIT_SESSION_ID = headers.session_uuid;
    }
    if (headers.app_version) {
        updates.BLINKIT_APP_VERSION = headers.app_version;
    }
    if (headers.web_app_version) {
        updates.BLINKIT_WEB_APP_VERSION = headers.web_app_version;
    }
    if (headers.rn_bundle_version) {
        updates.BLINKIT_RN_BUNDLE_VERSION = headers.rn_bundle_version;
    }
    if (headers["user-agent"]) {
        updates.BLINKIT_USER_AGENT = headers["user-agent"];
    }
    if (headers.lat) {
        updates.BLINKIT_LAT = headers.lat;
    }
    if (headers.lon) {
        updates.BLINKIT_LON = headers.lon;
    }
    /** Full `Cookie` header from `-b` (needed for Cloudflare __cf_bm — partial subsets often get 403 HTML). */
    const rawCookieMatch = curl.match(/-b\s+['"]([^'"]+)['"]/);
    if (rawCookieMatch?.[1]?.trim()) {
        updates.BLINKIT_COOKIE = rawCookieMatch[1].trim();
    }
    else {
        const cookieKeys = [
            "gr_1_deviceId",
            "gr_1_lat",
            "gr_1_lon",
            "__cf_bm",
            "_cfuvid"
        ];
        const importantCookies = cookieKeys
            .filter((k) => cookies[k])
            .map((k) => `${k}=${cookies[k]}`)
            .join("; ");
        if (importantCookies) {
            updates.BLINKIT_COOKIE = importantCookies;
        }
    }
    if (Object.keys(updates).length === 0) {
        console.log("No Blinkit headers found in the curl.");
        return;
    }
    let envContent = "";
    try {
        envContent = await readFile(envPath, "utf-8");
    }
    catch {
        console.log("Creating new .env file.");
    }
    for (const [key, value] of Object.entries(updates)) {
        const escapedValue = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        const line = `${key}="${escapedValue}"`;
        const regex = new RegExp(`^${key}=.*$`, "m");
        if (regex.test(envContent)) {
            envContent = envContent.replace(regex, line);
        }
        else {
            envContent = envContent.trimEnd() + "\n" + line + "\n";
        }
    }
    await writeFile(envPath, envContent, "utf-8");
    console.log("\nUpdated .env with Blinkit credentials:");
    for (const key of Object.keys(updates)) {
        console.log(`  - ${key}`);
    }
};
main().catch((err) => {
    console.error("Error:", err);
    process.exit(1);
});
