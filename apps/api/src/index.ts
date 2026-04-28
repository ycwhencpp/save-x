import cors from "cors";
import express from "express";

import autocompleteRouter from "./routes/autocomplete.js";
import cartRouter from "./routes/cart.js";
import geocodeRouter from "./routes/geocode.js";
import priceRouter from "./routes/price.js";
import searchRouter from "./routes/search.js";
import zeptoPdpRouter from "./routes/zeptoPdp.js";

const app = express();
const port = 4000;

app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/price", priceRouter);
app.use("/api/search", searchRouter);
app.use("/api/cart", cartRouter);
app.use("/api/geocode", geocodeRouter);
app.use("/api/autocomplete", autocompleteRouter);
app.use("/api/zepto", zeptoPdpRouter);

app.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});
