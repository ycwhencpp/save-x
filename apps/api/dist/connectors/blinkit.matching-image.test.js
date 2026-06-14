import assert from "node:assert/strict";
import test from "node:test";
import { walkForBlinkitProduct } from "./blinkit.js";
test("Blinkit match keeps image from matched row", async () => {
    const payload = {
        data: {
            widgets: [
                {
                    products: [
                        {
                            name: "Amul Taaza Milk 500 ml",
                            price: 32,
                            imageUrl: "https://images.example/taaza.jpg"
                        },
                        {
                            name: "Amul Gold Milk 500 ml",
                            price: 38,
                            imageUrl: "https://images.example/gold.jpg"
                        }
                    ]
                }
            ]
        }
    };
    const match = await walkForBlinkitProduct(payload, "Amul Gold Milk 500 ml");
    assert.ok(match, "expected a product match");
    assert.equal(match?.name, "Amul Gold Milk 500 ml");
    assert.equal(match?.imageUrl, "https://images.example/gold.jpg");
});
