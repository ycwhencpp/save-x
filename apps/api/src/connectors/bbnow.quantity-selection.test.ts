import assert from "node:assert/strict";
import test from "node:test";

import { bbCartSeoFromName, bbSeoMatchScoreWithDesc } from "./bbnow.js";

test("BBNow scoring prefers exact quantity candidate", () => {
  const cart = "Dark Chocolate & Cranberry Super Muesli 1 kg";
  const cartSeo = bbCartSeoFromName(cart);

  const exactScore = bbSeoMatchScoreWithDesc(
    cartSeo,
    "dark-chocolate-cranberry-super-muesli",
    "Dark Chocolate & Cranberry Super Muesli",
    cart,
    "1 kg"
  );
  const halfPackScore = bbSeoMatchScoreWithDesc(
    cartSeo,
    "dark-chocolate-cranberry-super-muesli",
    "Dark Chocolate & Cranberry Super Muesli",
    cart,
    "500 g"
  );

  assert.ok(
    exactScore > halfPackScore,
    `expected exact score (${exactScore}) > half-pack score (${halfPackScore})`
  );
});

test("BBNow scoring keeps compatible larger pack over incompatible unit", () => {
  const cart = "Amul Gold Milk 500 ml";
  const cartSeo = bbCartSeoFromName(cart);

  const oneLitre = bbSeoMatchScoreWithDesc(
    cartSeo,
    "amul-gold-milk",
    "Amul Gold Milk",
    cart,
    "1 L"
  );
  const oneKg = bbSeoMatchScoreWithDesc(
    cartSeo,
    "amul-gold-milk",
    "Amul Gold Milk",
    cart,
    "1 kg"
  );

  assert.ok(
    oneLitre > oneKg,
    `expected compatible ml score (${oneLitre}) > incompatible g score (${oneKg})`
  );
});

test("BBNow scoring handles multipack request preference", () => {
  const cart = "Quaker Oats 2 x 500 g";
  const cartSeo = bbCartSeoFromName(cart);

  const exactTwoBy500 = bbSeoMatchScoreWithDesc(
    cartSeo,
    "quaker-oats",
    "Quaker Oats",
    cart,
    "2 x 500 g"
  );
  const single500 = bbSeoMatchScoreWithDesc(
    cartSeo,
    "quaker-oats",
    "Quaker Oats",
    cart,
    "500 g"
  );

  assert.ok(
    exactTwoBy500 > single500,
    `expected exact multipack score (${exactTwoBy500}) > single-pack score (${single500})`
  );
});
