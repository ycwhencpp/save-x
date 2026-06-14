import assert from "node:assert/strict";
import test from "node:test";
import { hydrateMatchFromListings, pickBestListingForCart } from "./zepto.js";
const cartLine = {
    id: "zepto:cart-line",
    name: "Amul Lactose Free Milk (Tetra Pack) 250 ml",
    quantity: 1
};
test("pickBestListingForCart rejects weak near-match when only toned milk is returned", () => {
    const listings = [
        {
            id: "zepto:taaza-200",
            name: "Amul Taaza Homogenised Toned Milk (Tetra Pack) 200 ml",
            price: 21.25,
            currency: "INR",
            matchedQuantity: "200 ml"
        }
    ];
    const match = pickBestListingForCart(cartLine, listings);
    assert.equal(match, null);
});
test("pickBestListingForCart prefers exact lactose-free listing over toned milk", () => {
    const listings = [
        {
            id: "zepto:taaza-200",
            name: "Amul Taaza Homogenised Toned Milk (Tetra Pack) 200 ml",
            price: 21.25,
            currency: "INR",
            matchedQuantity: "200 ml"
        },
        {
            id: "zepto:lactosefree-250",
            name: "Amul Lactose Free Milk (Tetra Pack) 250 ml",
            price: 26,
            currency: "INR",
            matchedQuantity: "250 ml",
            imageUrl: "https://cdn.example/lactose-free.jpg",
            pdpPath: "/pn/amul-lactose-free-milk/pvid/123"
        }
    ];
    const match = pickBestListingForCart(cartLine, listings);
    assert.ok(match, "expected a strong match");
    assert.equal(match?.name, listings[1]?.name);
    assert.equal(match?.price, listings[1]?.price);
    assert.equal(match?.matchedQuantity, "250 ml");
});
test("hydrateMatchFromListings does not borrow metadata from a different SKU", () => {
    const listings = [
        {
            id: "zepto:taaza-200",
            name: "Amul Taaza Homogenised Toned Milk (Tetra Pack) 200 ml",
            price: 21.25,
            currency: "INR",
            matchedQuantity: "200 ml",
            imageUrl: "https://cdn.example/taaza.jpg",
            pdpPath: "/pn/amul-taaza/pvid/456"
        }
    ];
    const hydrated = hydrateMatchFromListings({
        name: "Amul Lactose Free Milk (Tetra Pack) 250 ml",
        price: 26
    }, listings);
    assert.deepEqual(hydrated, {
        name: "Amul Lactose Free Milk (Tetra Pack) 250 ml",
        price: 26
    });
});
