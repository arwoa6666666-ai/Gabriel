"use strict";

const DEVELOPER_COMMANDS = new Set(["commands", "prefix", "nik", "nm", "info", "unsend", "song", "addlok", "atomic", "devil", "admin"]);
const ALLOWED_COMMANDS = new Set(DEVELOPER_COMMANDS);
const COMMAND_ALIASES = new Map([
  ["commands", "commands"], ["help", "commands"], ["اوامر", "commands"], ["الأوامر", "commands"], ["الاوامر", "commands"], ["مساعدة", "commands"],
  ["prefix", "prefix"], ["بادئة", "prefix"], ["بادئه", "prefix"],
  ["nik", "nik"], ["كنيات", "nik"],
  ["nm", "nm"], ["اسم", "nm"],
  ["info", "info"], ["معلومات", "info"], ["معلوماتي", "info"],
  ["unsend", "unsend"], ["delete", "unsend"], ["حذف", "unsend"],
  ["song", "song"], ["اغنية", "song"], ["أغنية", "song"], ["اغنيه", "song"],
  ["addlok", "addlok"], ["addlock", "addlok"], ["اضافة", "addlok"], ["إضافة", "addlok"],
  ["atomic", "atomic"], ["اتوميك", "atomic"],
  ["devil", "devil"], ["ديفل", "devil"],
  ["admin", "admin"], ["ادارة", "admin"], ["إدارة", "admin"]
]);

function canonicalCommand(value) {
  const name = String(value || "").trim().toLocaleLowerCase("ar");
  return COMMAND_ALIASES.get(name) || name;
}

function canExecuteCommand({ cmd, isDeveloper }) {
  return ALLOWED_COMMANDS.has(canonicalCommand(cmd)) && isDeveloper === true;
}

module.exports = { canExecuteCommand, canonicalCommand, DEVELOPER_COMMANDS, ALLOWED_COMMANDS, COMMAND_ALIASES };
