"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../../..");

test("runtime stores each session in its own data and status files", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-runtime-test-"));
  const script = `
    global.GoatBot = { config: { prefix: "/", adminBot: [] } };
    const runtime = require(${JSON.stringify(path.join(root, "scripts/jibril/runtime.js"))});
    runtime.saveData({ prefix: process.env.TEST_PREFIX });
    runtime.start({
      getCurrentUserID: () => process.env.TEST_BOT_ID,
      getAppState: () => [{ key: "c_user", value: "1" }, { key: "xs", value: "x" }]
    }).then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
  `;

  try {
    for (const [id, prefix, botID] of [["1", "!", "111111"], ["2", "?", "222222"]]) {
      const result = spawnSync(process.execPath, ["-e", script], {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          JIBRIL_DATA_DIR: dataDir,
          JIBRIL_SESSION_ID: id,
          TEST_PREFIX: prefix,
          TEST_BOT_ID: botID
        }
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
    }

    const firstData = JSON.parse(fs.readFileSync(path.join(dataDir, "data.json"), "utf8"));
    const secondData = JSON.parse(fs.readFileSync(path.join(dataDir, "data2.json"), "utf8"));
    const firstStatus = JSON.parse(fs.readFileSync(path.join(dataDir, "bot-status.json"), "utf8"));
    const secondStatus = JSON.parse(fs.readFileSync(path.join(dataDir, "bot-status2.json"), "utf8"));
    const firstState = JSON.parse(fs.readFileSync(path.join(dataDir, "appState.json"), "utf8"));
    const secondState = JSON.parse(fs.readFileSync(path.join(dataDir, "appState2.json"), "utf8"));

    assert.equal(firstData.prefix, "!");
    assert.equal(secondData.prefix, "?");
    assert.equal(firstStatus.sessionId, "1");
    assert.equal(secondStatus.sessionId, "2");
    assert.equal(firstStatus.botId, "111111");
    assert.equal(secondStatus.botId, "222222");
    assert.equal(firstState[0].value, "1");
    assert.equal(secondState[0].value, "1");
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
