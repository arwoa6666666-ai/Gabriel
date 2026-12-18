"use strict";

const express = require("express");
const app = express();
const port = Number(process.env.PORT) || 3000;

app.disable("x-powered-by");
app.get("/", (_req, res) => {
  res.status(200).type("text/plain").send("Goat Bot is running.");
});

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", uptime: process.uptime() });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`[KEEP-ALIVE] HTTP server listening on port ${port}`);
});
