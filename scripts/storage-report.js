"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MAX_ENTRIES = 10000;
const MAX_DEPTH = 8;
const REPORT_LIMIT = 20;
const REPORT_INTERVAL_MS = 6 * 60 * 60 * 1000;
let running = false;
let timer = null;

function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index++;
  }
  return size.toFixed(1) + " " + units[index];
}

function safeDisplayPath(relativePath) {
  if (/(app.?state|account|cookie|session|auth|token|credential|secret)/i.test(relativePath)) {
    return "[protected session/auth file]";
  }
  return relativePath;
}

async function scanStorage(dataDir) {
  if (running) return;
  running = true;
  const root = path.resolve(dataDir);
  const pending = [{ directory: root, depth: 0 }];
  const files = [];
  let entriesSeen = 0;
  let inaccessible = 0;
  let totalBytes = 0;
  let truncated = false;

  try {
    while (pending.length && entriesSeen < MAX_ENTRIES) {
      const current = pending.pop();
      let entries;
      try {
        entries = await fs.promises.readdir(current.directory, { withFileTypes: true });
      } catch {
        inaccessible++;
        continue;
      }

      for (const entry of entries) {
        entriesSeen++;
        if (entriesSeen >= MAX_ENTRIES) {
          truncated = true;
          break;
        }
        const fullPath = path.join(current.directory, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (current.depth < MAX_DEPTH) pending.push({ directory: fullPath, depth: current.depth + 1 });
          else truncated = true;
          continue;
        }
        if (!entry.isFile()) continue;

        try {
          const stat = await fs.promises.stat(fullPath);
          const relativePath = path.relative(root, fullPath).split(path.sep).join("/");
          totalBytes += stat.size;
          files.push({ path: relativePath, bytes: stat.size, modifiedAt: stat.mtime.toISOString() });
        } catch {
          inaccessible++;
        }
      }
    }

    files.sort((a, b) => b.bytes - a.bytes);
    let filesystem = null;
    try {
      const stats = await fs.promises.statfs(root);
      filesystem = {
        total: formatBytes(Number(stats.blocks) * Number(stats.bsize)),
        free: formatBytes(Number(stats.bfree) * Number(stats.bsize)),
        available: formatBytes(Number(stats.bavail) * Number(stats.bsize))
      };
    } catch {}

    const largest = files.slice(0, REPORT_LIMIT).map((file, index) =>
      (index + 1) + ". " + safeDisplayPath(file.path) + " — " + formatBytes(file.bytes) +
      " — modified " + file.modifiedAt
    );
    console.log("[STORAGE REPORT] DATA_DIR=" + root);
    console.log("[STORAGE REPORT] scannedFiles=" + files.length +
      " scannedEntries=" + entriesSeen + " totalFileBytes=" + formatBytes(totalBytes) +
      " inaccessible=" + inaccessible + " truncated=" + truncated);
    if (filesystem) {
      console.log("[STORAGE REPORT] filesystem total=" + filesystem.total +
        " free=" + filesystem.free + " available=" + filesystem.available);
    } else {
      console.log("[STORAGE REPORT] filesystem capacity unavailable.");
    }
    console.log("[STORAGE REPORT] largest files (names of session/auth files are hidden):\n" +
      (largest.length ? largest.join("\n") : "No regular files found."));
    return { scannedFiles: files.length, scannedEntries: entriesSeen, totalBytes, inaccessible, truncated, filesystem, largest };
  } catch (error) {
    console.error("[STORAGE REPORT] scan failed:", String(error?.message || error).slice(0, 180));
  } finally {
    running = false;
  }
}

function start(dataDir) {
  if (timer) return;
  const run = () => { scanStorage(dataDir).catch(error => console.error("[STORAGE REPORT]", error?.message || error)); };
  run();
  timer = setInterval(run, REPORT_INTERVAL_MS);
  timer.unref?.();
}

module.exports = { start, scanStorage, formatBytes };
