import assert from "node:assert/strict";
import test from "node:test";
import { walkForCandidate } from "./instamart.js";
test("Instamart candidate carries variation image", () => {
    const payload = {
        data: [
            {
                name: "Amul Gold Milk 500 ml",
                variations: [
                    {
                        price: {
                            offerPrice: {
                                units: "38",
                                nanos: 0
                            }
                        },
                        images: [
                            {
                                url: "https://images.example/amul-gold.jpg"
                            }
                        ]
                    }
                ]
            }
        ]
    };
    const candidate = walkForCandidate(payload, "Amul Gold Milk 500 ml");
    assert.ok(candidate, "expected a strict name match");
    assert.equal(candidate?.name, "Amul Gold Milk 500 ml");
    assert.equal(candidate?.imageUrl, "https://images.example/amul-gold.jpg");
});
