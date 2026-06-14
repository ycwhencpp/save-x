import assert from "node:assert/strict";
import test from "node:test";
import { matchProductInResponse } from "./flipkartMinutes.js";
test("Flipkart Minutes match keeps product image from listing", async () => {
    const payload = {
        RESPONSE: {
            slots: [
                {
                    widget: {
                        type: "PRODUCT_SUMMARY_EXTENDED",
                        data: {
                            products: [
                                {
                                    productInfo: {
                                        value: {
                                            titles: {
                                                superTitle: "Amul",
                                                title: "Gold Milk 500 ml"
                                            },
                                            pricing: {
                                                finalPrice: {
                                                    value: 38
                                                }
                                            },
                                            media: {
                                                images: [
                                                    {
                                                        url: "https://images.example/flipkart-amul-gold.jpg"
                                                    }
                                                ]
                                            }
                                        }
                                    }
                                }
                            ]
                        }
                    }
                }
            ]
        }
    };
    const match = await matchProductInResponse(payload, "Amul Gold Milk 500 ml");
    assert.ok(match, "expected a strict match");
    assert.equal(match?.name, "Amul Gold Milk 500 ml");
    assert.equal(match?.imageUrl, "https://images.example/flipkart-amul-gold.jpg");
});
