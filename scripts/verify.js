"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const ignored = new Set(["node_modules", ".git"]);
const jsFiles = [];
const jsonFiles = [];

function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(fullPath);
    else if (entry.isFile()) {
      if (entry.name.endsWith(".js")) jsFiles.push(fullPath);
      if (entry.name.endsWith(".json")) jsonFiles.push(fullPath);
    }
  }
}

walk(root);
let failures = 0;
for (const file of jsonFiles) {
  try {
    JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    failures++;
    console.error(`[JSON] ${path.relative(root, file)}: ${error.message}`);
  }
}
for (const file of jsFiles) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    failures++;
    console.error(`[JS] ${path.relative(root, file)}\n${result.stderr || result.stdout}`);
  }
}

console.log(`[VERIFY] ${jsFiles.length} JavaScript files, ${jsonFiles.length} JSON files checked.`);
if (failures) {
  console.error(`[VERIFY] ${failures} validation error(s).`);
  process.exitCode = 1;
} else {
  console.log("[VERIFY] All static checks passed.");
}
