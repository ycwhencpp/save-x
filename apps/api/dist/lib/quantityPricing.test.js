import assert from "node:assert/strict";
import test from "node:test";
import { applyQuantityPricingDetails } from "./quantityPricing.js";
const baseItem = (name) => ({
    id: "line-1",
    name,
    quantity: 1
});
const baseRow = (overrides = {}) => ({
    platform: "bbnow",
    available: true,
    price: 100,
    currency: "INR",
    productName: "Sample Product",
    ...overrides
});
test("exact quantity match keeps matched SKU price", () => {
    const item = baseItem("Bagrry's Dark Chocolate Muesli 400 g");
    const row = baseRow({
        productName: "Bagrry's Dark Chocolate Muesli",
        matchedQuantity: "400 g",
        price: 249
    });
    const out = applyQuantityPricingDetails(item, row);
    assert.equal(out.price, 249);
    assert.equal(out.matchedQuantity, "400 g");
    assert.equal(out.rawMatchedPrice, undefined);
    assert.equal(out.equivalentRequestedPrice, undefined);
});
test("smaller pack match computes equivalent requested cost", () => {
    const item = baseItem("Dark Chocolate & Cranberry Super Muesli 1 kg");
    const row = baseRow({
        matchedQuantity: "500 g",
        price: 220
    });
    const out = applyQuantityPricingDetails(item, row);
    assert.equal(out.rawMatchedPrice, 220);
    assert.equal(out.equivalentRequestedPrice, 440);
    assert.equal(out.price, 440);
    assert.match(out.equivalentQuantityNote ?? "", /requested 1 kg/i);
    assert.match(out.quantityMismatchNote ?? "", /Price is for 500 g/i);
});
test("larger pack match computes lower equivalent requested cost", () => {
    const item = baseItem("Amul Gold Milk 500 ml");
    const row = baseRow({
        matchedQuantity: "1 L",
        price: 68
    });
    const out = applyQuantityPricingDetails(item, row);
    assert.equal(out.rawMatchedPrice, 68);
    assert.equal(out.equivalentRequestedPrice, 34);
    assert.equal(out.price, 34);
    assert.match(out.quantityMismatchNote ?? "", /Price is for 1 L/i);
});
test("incompatible units do not compute equivalent cost", () => {
    const item = baseItem("Protein Oats 1 kg");
    const row = baseRow({
        matchedQuantity: "1 L",
        price: 180
    });
    const out = applyQuantityPricingDetails(item, row);
    assert.equal(out.price, 180);
    assert.equal(out.rawMatchedPrice, undefined);
    assert.equal(out.equivalentRequestedPrice, undefined);
});
test("missing quantity parse keeps raw pricing", () => {
    const item = baseItem("Amul Gold Milk");
    const row = baseRow({
        matchedQuantity: undefined,
        productName: "Amul Gold Full Cream Milk",
        price: 72
    });
    const out = applyQuantityPricingDetails(item, row);
    assert.equal(out.price, 72);
    assert.equal(out.rawMatchedPrice, undefined);
    assert.equal(out.equivalentRequestedPrice, undefined);
});
test("multipack request scales equivalent correctly", () => {
    const item = baseItem("Quaker Oats 2 x 500 g");
    const row = baseRow({
        matchedQuantity: "500 g",
        price: 120
    });
    const out = applyQuantityPricingDetails(item, row);
    assert.equal(out.rawMatchedPrice, 120);
    assert.equal(out.equivalentRequestedPrice, 240);
    assert.equal(out.price, 240);
});
test("cart quantity and note fallback keep equivalent pricing quantity-aware", () => {
    const item = {
        id: "line-2",
        name: "Amul Lactose Free Milk (Tetra Pack)",
        quantity: 2,
        note: "250 ml"
    };
    const row = baseRow({
        matchedQuantity: "200 ml",
        // Connectors already return row.price as line total for cart quantity.
        price: 17
    });
    const out = applyQuantityPricingDetails(item, row);
    assert.equal(out.rawMatchedPrice, 17);
    assert.equal(out.equivalentRequestedPrice, 21.25);
    assert.equal(out.price, 21.25);
    assert.match(out.equivalentQuantityNote ?? "", /x2/i);
});
