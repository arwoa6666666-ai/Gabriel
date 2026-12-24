'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2] || '/opt/sifat-source');
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(path.join(root, file), JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
if (!fs.existsSync(path.join(root, 'Goat.js'))) throw new Error('Sifat source root is invalid.');

// Use Nexus-FCA as the only Messenger transport for the Sifat runtime.
const upstreamPackage = readJson('package.json');
upstreamPackage.dependencies = { ...(upstreamPackage.dependencies || {}) };
delete upstreamPackage.dependencies['ws3-fca'];
upstreamPackage.dependencies['nexus-fca'] = '4.4.1';
writeJson('package.json', upstreamPackage);

const loginFile = path.join(root, 'bot', 'login', 'login.js');
let loginSource = fs.readFileSync(loginFile, 'utf8');
const legacyFcaImport = /ws3-fca/g;
const legacyImportMatches = loginSource.match(legacyFcaImport) || [];
if (legacyImportMatches.length !== 1) {
  throw new Error('Expected exactly one ws3-fca import token in Sifat login.js; found ' + legacyImportMatches.length);
}
loginSource = loginSource.replace(legacyFcaImport, "nexus-fca");
if (!loginSource.includes("'nexus-fca'")) throw new Error('Nexus-FCA import replacement failed');

// Nexus-FCA reports login failures through the first callback argument only.
// Sifat's legacy callback dereferenced the API object before checking that error,
// masking the real authentication failure as getCurrentUserID on undefined.
const legacyLoginCallback = "async function(_0x3f689f,_0x4d5048){const _0x4a05f1=_0x30572a;";
const guardedLoginCallback = legacyLoginCallback +
  "if(_0x3f689f||!_0x4d5048){console.error('[SIFAT LOGIN ERROR]',_0x3f689f&&(_0x3f689f.message||_0x3f689f.type)||'Nexus-FCA returned no API object');global['statusAccountBot']='NOT LOGGEG IN';return;}";
const callbackMatches = loginSource.split(legacyLoginCallback).length - 1;
if (callbackMatches !== 1) throw new Error('Expected exactly one legacy login callback; found ' + callbackMatches);
loginSource = loginSource.replace(legacyLoginCallback, guardedLoginCallback);
if (!loginSource.includes('[SIFAT LOGIN ERROR]')) throw new Error('Nexus login error guard was not applied');
fs.writeFileSync(loginFile, loginSource);


const config = readJson('config.json');
config.facebookAccount = { ...(config.facebookAccount || {}), email: '', password: '', '2FASecret': '', i_user: '', proxy: null, intervalGetNewCookie: null };
config.adminBot = [];
config.DEV = [];
config.GOD = [];
config.security = { ...(config.security || {}), enableOwnerLock: false, ownerUID: '', ownerIndex: 0 };
config.credentials = {
  gmailAccount: { email: '', clientId: '', clientSecret: '', refreshToken: '', apiKey: '' },
  gRecaptcha: { siteKey: '', secretKey: '' }
};
config.authorName = 'Sifat Goat Bot';
config.authorEmail = '';
config.authorFB = '';
config.nickNameBot = 'Sifat Goat Bot';
config.autoSetNickname = false;
config.autoRefreshFbstate = false;
config.autoReloginWhenChangeAccount = false;
if (config.database && typeof config.database === 'object') config.database.uriMongodb = '';
for (const key of ['dashBoard', 'serverUptime', 'autoUptime']) if (config[key] && typeof config[key] === 'object') config[key].enable = false;
if (config.notiWhenListenMqttError) {
  if (config.notiWhenListenMqttError.gmail) config.notiWhenListenMqttError.gmail.emailGetNoti = '';
  if (config.notiWhenListenMqttError.telegram) {
    config.notiWhenListenMqttError.telegram.botToken = '';
    config.notiWhenListenMqttError.telegram.chatId = '';
  }
  if (config.notiWhenListenMqttError.discordHook) config.notiWhenListenMqttError.discordHook.webhookUrl = '';
}
writeJson('config.json', config);

const commandConfig = readJson('configCommands.json');
commandConfig.envGlobal = { ...(commandConfig.envGlobal || {}), weatherApiKey: '', goatbotApikey: '' };
writeJson('configCommands.json', commandConfig);

function replaceCredential(fileName, pattern, replacement) {
  const file = path.join(root, fileName);
  const original = fs.readFileSync(file, 'utf8');
  const changed = original.replace(pattern, replacement);
  if (changed === original) throw new Error('Expected embedded credential not found in ' + fileName);
  fs.writeFileSync(file, changed);
}
replaceCredential('scripts/cmds/imgbb.js', /const\s+imgbbApiKey\s*=\s*["'][^"']+["']\s*;/, "const imgbbApiKey = process.env.IMGBB_API_KEY || '';");
replaceCredential('scripts/cmds/nc.js', /const\s+apikey\s*=\s*["'][^"']+["']\s*;/, "const apikey = process.env.KAIZ_API_KEY || '';");
replaceCredential('scripts/cmds/rbg.js', /const\s+apiKey\s*=\s*["'][^"']+["']\s*;/, "const apiKey = process.env.KAIZ_API_KEY || '';");
replaceCredential('scripts/cmds/chipay.js', /const\s+accessToken\s*=\s*["'][^"']+["']\s*;/, "const accessToken = encodeURIComponent(process.env.FACEBOOK_GRAPH_APP_TOKEN || '');");
replaceCredential('scripts/cmds/hack.js', /const\s+fbToken\s*=\s*["'][^"']+["']\s*;/, "const fbToken = encodeURIComponent(process.env.FACEBOOK_GRAPH_APP_TOKEN || '');");
replaceCredential('scripts/cmds/kola.js', /const\s+accessToken\s*=\s*["'][^"']+["']\s*;/, "const accessToken = encodeURIComponent(process.env.FACEBOOK_GRAPH_APP_TOKEN || '');");

const utilsFile = path.join(root, 'utils.js');
const utilsOriginal = fs.readFileSync(utilsFile, 'utf8');
const googleInitPattern = /const \{ clientId, clientSecret, refreshToken, apiKey: googleApiKey \} = gmailAccount;\s*if \(!clientId\) \{[\s\S]*?const driveApi = google\.drive\(\{\s*version:\s*['"]v3['"],\s*auth:\s*oauth2ClientForGGDrive\s*\}\);/;
const googleOptionalInit = `const { clientId, clientSecret, refreshToken, apiKey: googleApiKey } = gmailAccount;
const googleDriveConfigured = Boolean(clientId && clientSecret && refreshToken);
let driveApi = null;
if (googleDriveConfigured) {
  const oauth2ClientForGGDrive = new google.auth.OAuth2(clientId, clientSecret, "https://developers.google.com/oauthplayground");
  oauth2ClientForGGDrive.setCredentials({ refresh_token: refreshToken });
  driveApi = google.drive({
    version: 'v3',
    auth: oauth2ClientForGGDrive
  });
}
const requireGoogleDrive = () => {
  if (!driveApi) throw new Error("Google Drive integration is not configured; add the SIFAT_GMAIL_* Railway variables to enable it.");
  return driveApi;
};`;
if (!googleInitPattern.test(utilsOriginal)) throw new Error('Could not locate Google Drive OAuth startup gate in utils.js');
let utilsChanged = utilsOriginal.replace(googleInitPattern, googleOptionalInit);
utilsChanged = utilsChanged.replace(/driveApi\.files/g, 'requireGoogleDrive().files');
if (utilsChanged === utilsOriginal) throw new Error('Google Drive optional integration patch was not applied');
fs.writeFileSync(utilsFile, utilsChanged);

const weatherFile = path.join(root, 'scripts/cmds/weather.js');
if (fs.existsSync(weatherFile)) {
  const original = fs.readFileSync(weatherFile, 'utf8');
  const changed = original.replace(/weatherApiKey\s*:\s*["'][^"']+["']/, "weatherApiKey: ''");
  if (changed !== original) fs.writeFileSync(weatherFile, changed);
}
const socketExample = path.join(root, 'bot/login/connectSocketIO.example.js');
if (fs.existsSync(socketExample)) {
  const original = fs.readFileSync(socketExample, 'utf8');
  const changed = original.replace(/verifyToken\s*:\s*["'][^"']+["']/, "verifyToken: process.env.SOCKETIO_VERIFY_TOKEN || ''");
  if (changed !== original) fs.writeFileSync(socketExample, changed);
}
for (const file of ['account.txt', 'account.dev.txt', 'fb_dtsg_data.json', 'config.dev.json', 'configCommands.dev.json']) {
  const target = path.join(root, file);
  if (fs.existsSync(target)) fs.rmSync(target, { force: true });
}
const databaseDir = path.join(root, 'database', 'data');
if (fs.existsSync(databaseDir)) fs.rmSync(databaseDir, { recursive: true, force: true });
fs.mkdirSync(databaseDir, { recursive: true, mode: 0o700 });
process.stdout.write('Sifat source sanitized; optional Google Drive and session/API credentials were isolated.\n');
