import { mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";

export type CookieRecord = {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Lax" | "None" | "Strict";
};

export type CookieSnapshot = {
  savedAt: string;
  cookies: CookieRecord[];
};

const cacheDir = join(process.cwd(), ".cache");
const swiggyCookiePath = join(cacheDir, "swiggy-cookies.json");

export const loadSwiggyCookies = async (): Promise<CookieSnapshot | null> => {
  try {
    const data = await readFile(swiggyCookiePath, "utf-8");
    return JSON.parse(data) as CookieSnapshot;
  } catch {
    return null;
  }
};

export const saveSwiggyCookies = async (
  cookies: CookieRecord[]
): Promise<void> => {
  await mkdir(cacheDir, { recursive: true });
  const snapshot: CookieSnapshot = {
    savedAt: new Date().toISOString(),
    cookies
  };
  await writeFile(swiggyCookiePath, JSON.stringify(snapshot, null, 2), "utf-8");
};

export const buildCookieHeader = (cookies: CookieRecord[]): string =>
  cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
