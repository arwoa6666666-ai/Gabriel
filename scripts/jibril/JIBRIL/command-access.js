"use strict";

const DEVELOPER_COMMANDS = new Set(["commands", "prefix", "nik", "nm", "info", "unsend", "song", "addlock", "devil", "admin", "groupinfo", "botinfo"]);
const ALLOWED_COMMANDS = new Set(DEVELOPER_COMMANDS);
const COMMAND_ALIASES = new Map([
  ["commands", "commands"], ["help", "commands"], ["اوامر", "commands"], ["الأوامر", "commands"], ["الاوامر", "commands"], ["مساعدة", "commands"],
  ["prefix", "prefix"], ["بادئة", "prefix"], ["بادئه", "prefix"],
  ["nik", "nik"], ["كنيات", "nik"],
  ["nm", "nm"], ["اسم", "nm"],
  ["info", "info"], ["معلومات", "info"], ["معلوماتي", "info"],
  ["unsend", "unsend"], ["delete", "unsend"], ["حذف", "unsend"],
  ["song", "song"], ["اغنية", "song"], ["أغنية", "song"], ["اغنيه", "song"],
  ["addlock", "addlock"], ["اضافة", "addlock"], ["إضافة", "addlock"],
  ["devil", "devil"], ["ديفل", "devil"],
  ["admin", "admin"], ["ادارة", "admin"], ["إدارة", "admin"],
  ["groupinfo", "groupinfo"], ["boxinfo", "groupinfo"], ["مجموعة", "groupinfo"],
  ["botinfo", "botinfo"], ["binfo", "botinfo"], ["معلومات", "botinfo"]
]);

function canonicalCommand(value) {
  const name = String(value || "").trim().toLocaleLowerCase("ar");
  return COMMAND_ALIASES.get(name) || name;
}

function canExecuteCommand({ cmd, isDeveloper }) {
  return ALLOWED_COMMANDS.has(canonicalCommand(cmd)) && isDeveloper === true;
}

module.exports = { canExecuteCommand, canonicalCommand, DEVELOPER_COMMANDS, ALLOWED_COMMANDS, COMMAND_ALIASES };
