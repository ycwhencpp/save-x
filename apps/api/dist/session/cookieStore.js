import { mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
const cacheDir = join(process.cwd(), ".cache");
const swiggyCookiePath = join(cacheDir, "swiggy-cookies.json");
export const loadSwiggyCookies = async () => {
    try {
        const data = await readFile(swiggyCookiePath, "utf-8");
        return JSON.parse(data);
    }
    catch {
        return null;
    }
};
export const saveSwiggyCookies = async (cookies) => {
    await mkdir(cacheDir, { recursive: true });
    const snapshot = {
        savedAt: new Date().toISOString(),
        cookies
    };
    await writeFile(swiggyCookiePath, JSON.stringify(snapshot, null, 2), "utf-8");
};
export const buildCookieHeader = (cookies) => cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
