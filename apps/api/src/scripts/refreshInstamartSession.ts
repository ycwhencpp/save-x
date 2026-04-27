import { chromium } from "playwright";

import type { CookieRecord } from "../session/cookieStore.js";
import { saveSwiggyCookies } from "../session/cookieStore.js";

const run = async () => {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  console.log(
    "Opening Instamart. Please set location and log in if prompted."
  );
  await page.goto("https://www.swiggy.com/instamart", {
    waitUntil: "domcontentloaded"
  });

  await page.waitForTimeout(15000);

  const cookies = (await context.cookies()) as CookieRecord[];
  await saveSwiggyCookies(cookies);
  console.log(`Saved ${cookies.length} cookies to .cache/swiggy-cookies.json`);

  await browser.close();
};

run().catch((error) => {
  console.error("Session refresh failed", error);
  process.exit(1);
});
