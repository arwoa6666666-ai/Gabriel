"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForHealth(url, child) {
  const deadline = Date.now() + 8000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`panel process exited: ${child.exitCode}`);
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return response.json();
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw lastError || new Error("panel health endpoint did not become ready");
}

test("celestial panel requires a private access token for every API route", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-panel-test-"));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const accessToken = "test-panel-access-token-that-is-long-enough";
  const authHeaders = { authorization: `Bearer ${accessToken}` };
  const cookieState1 = JSON.stringify([{ key: "c_user", value: "111111" }, { key: "xs", value: "test-cookie-one" }]);
  const cookieState2 = JSON.stringify([{ key: "c_user", value: "222222" }, { key: "xs", value: "test-cookie-two" }]);
  const child = spawn(process.execPath, [path.resolve(__dirname, "../../../panel.js")], {
    cwd: path.resolve(__dirname, "../../.."),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      JIBRIL_DATA_DIR: dataDir,
      PANEL_ACCESS_TOKEN: accessToken,
      FACEBOOK_APPSTATE: cookieState1,
      FACEBOOK_APPSTATE_2: cookieState2,
      AUTO_START_SESSIONS: "false",
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk.toString(); });
  child.stderr.on("data", chunk => { stderr += chunk.toString(); });

  try {
    const health = await waitForHealth(baseUrl, child);
    assert.equal(health.ok, true);

    const page = await fetch(baseUrl);
    assert.equal(page.status, 200);
    const legacyLogin = await fetch(`${baseUrl}/api/login`, { method: "POST", headers: { "content-type": "application/json", ...authHeaders }, body: "{}" });
    assert.equal(legacyLogin.status, 404);
    const html = await page.text();
    assert.match(html, /CELESTIAL CONSOLE/);
    assert.match(html, /رمز وصول خاص يحمي/);
    assert.doesNotMatch(html, /loginForm|PANEL_PASSWORD|كلمة مرور اللوحة/);
    const styleResponse = await fetch(`${baseUrl}/style.css`);
    assert.equal(styleResponse.status, 200);
    assert.match(await styleResponse.text(), /JIBRIL CELESTIAL BLUE|welcome-hero|angel-art/i);
    const angelResponse = await fetch(`${baseUrl}/angel.svg`);
    assert.equal(angelResponse.status, 200);
    assert.match(await angelResponse.text(), /ملاك بأجنحة بيضاء/);
    const scriptResponse = await fetch(`${baseUrl}/app.js`);
    assert.equal(scriptResponse.status, 200);
    const script = await scriptResponse.text();
    assert.match(script, /refreshStatus|renderSessions/);
    assert.match(script, /jibrilAccessToken|PANEL_ACCESS_TOKEN/);
    assert.doesNotMatch(script, /loginForm|showLogin|logoutBtn/);

    const unauthorizedStatus = await fetch(`${baseUrl}/api/status`);
    assert.equal(unauthorizedStatus.status, 401);
    const wrongToken = await fetch(`${baseUrl}/api/status`, { headers: { authorization: "Bearer invalid-token" } });
    assert.equal(wrongToken.status, 401);
    const statusResponse = await fetch(`${baseUrl}/api/status`, { headers: authHeaders });
    assert.equal(statusResponse.status, 200);
    const status = await statusResponse.json();
    assert.deepEqual(status.sessions.map(item => item.id), ["1", "2"]);
    assert.equal(status.sessions[0].appStateExists, true);
    assert.equal(status.sessions[1].appStateExists, true);

    assert.equal(status.system.protectionLayers.find(layer => layer.id === "panel-access-token")?.enabled, true);
    assert.equal(status.system.protectionLayers.find(layer => layer.id === "command-cooldown")?.name, "تأخير ثابت 3 ثوانٍ قبل تنفيذ الأوامر");
    assert.equal(status.panel.accessMode, "token-protected");

    const blockedOrigin = await fetch(`${baseUrl}/api/sessions/2/config`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://attacker.example", ...authHeaders },
      body: JSON.stringify({ developerIds: ["12345678901"] })
    });
    assert.equal(blockedOrigin.status, 403);

    const configResponse = await fetch(`${baseUrl}/api/sessions/2/config`, { headers: authHeaders });
    assert.equal(configResponse.status, 200);
    const unauthorizedLogs = await fetch(`${baseUrl}/api/sessions/2/logs`);
    assert.equal(unauthorizedLogs.status, 401);
    const config = await configResponse.json();
    assert.deepEqual(config.developerIds, []);

    const dataFile1 = path.join(dataDir, "appState.json");
    const dataFile2 = path.join(dataDir, "appState2.json");
    assert.equal(JSON.parse(fs.readFileSync(dataFile1, "utf8"))[0].value, "111111");
    assert.equal(JSON.parse(fs.readFileSync(dataFile2, "utf8"))[0].value, "222222");
  } catch (error) {
    error.message += `\nPANEL STDOUT:\n${stdout}\nPANEL STDERR:\n${stderr}`;
    throw error;
  } finally {
    child.kill("SIGTERM");
    await Promise.race([
      new Promise(resolve => child.once("exit", resolve)),
      new Promise(resolve => setTimeout(resolve, 3000))
    ]);
    if (child.exitCode === null) child.kill("SIGKILL");
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
