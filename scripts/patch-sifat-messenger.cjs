'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2] || '/opt/sifat-source');
const loginFile = path.join(root, 'bot', 'login', 'login.js');
const bridgeSource = path.resolve(process.env.SIFAT_MESSENGER_BRIDGE_SOURCE || path.join(__dirname, 'sifat-messenger-bridge.cjs'));
if (!fs.existsSync(loginFile)) throw new Error('Sifat login.js not found for Messenger bridge patch.');
if (!fs.existsSync(bridgeSource)) throw new Error('Sifat Messenger bridge module is missing.');
let source = fs.readFileSync(loginFile, 'utf8');
const eventMarker = "const _0x40b7b6=global[_0x2518d5(0x1af)][_0x2518d5(0x1e3)][_0x2518d5(0x1f4)];";
const eventPatch = "try { if (_0xb100c2 && global.__SIFAT_MESSENGER_BRIDGE__) global.__SIFAT_MESSENGER_BRIDGE__.onEvent(_0xb100c2); } catch (bridgeError) { console.error('[SIFAT MESSENGER EVENT]', bridgeError && bridgeError.message || bridgeError); }\n" + eventMarker;
if (source.split(eventMarker).length - 1 !== 1) throw new Error('Expected exactly one Sifat MQTT event dispatch marker.');
source = source.replace(eventMarker, eventPatch);
const listenMarker = "global['GoatBot'][_0x4a05f1(0x2d1)]=_0x290401;";
const dispatcherPatch = [
"global.__SIFAT_PANEL_DISPATCH_COMMAND__ = async function(threadID, command, developerID) {",
"  const id = String(threadID || '');",
"  const developer = String(developerID || '');",
"  const allowed = Array.isArray(global.GoatBot?.config?.adminBot) ? global.GoatBot.config.adminBot.map(String) : [];",
"  if (!/^\\d{5,30}$/.test(id)) throw new Error('Invalid Messenger thread ID.');",
"  if (!developer || !allowed.includes(developer)) throw new Error('Panel command denied: developer ID is not allowed in this session.');",
"  const text = String(command || '').trim();",
"  if (!text || text.length > 1200) throw new Error('Command must contain 1–1200 characters.');",
"  const prefixValue = typeof global.utils?.getPrefix === 'function' ? global.utils.getPrefix(id) : global.GoatBot.config.prefix;",
"  const prefix = String(prefixValue || '!');",
"  const body = text.startsWith(prefix) ? text : prefix + text;",
"  const thread = global.__SIFAT_MESSENGER_BRIDGE__?.getThread(id);",
"  const dispatch = require('../handler/handlerAction.js')(_0x4d5048,_0xedf862,_0x5c414a,_0x1f9059,_0x366d79,_0x84ef91,_0x3b31e7,_0x59866b,_0x2a1319);",
"  return dispatch({ type: 'message', threadID: id, senderID: developer, body, messageID: 'panel-' + Date.now() + '-' + Math.random().toString(36).slice(2), mentions: {}, attachments: [], ...(thread?.isGroup ? { isGroup: true, participantIDs: thread.participantIDs || [] } : {}) });",
"};\n"
].join('\n');
const listenPatch = dispatcherPatch + listenMarker + "require('../../messenger-bridge.cjs')(_0x4d5048);";
if (source.split(listenMarker).length - 1 !== 1) throw new Error('Expected exactly one Sifat listenMqtt registration marker.');
source = source.replace(listenMarker, listenPatch);
fs.writeFileSync(loginFile, source);
fs.copyFileSync(bridgeSource, path.join(root, 'messenger-bridge.cjs'));
process.stdout.write('Sifat Messenger bridge installed: inbox sync, pending requests, history, send, and developer-only panel command dispatch.\n');