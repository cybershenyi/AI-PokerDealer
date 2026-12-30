"use strict";

const { execFileSync } = require("node:child_process");

// Photoshop's Actions menu consumes classic Mac Pascal strings. JSON ZString
// defaults go through UTF-8 first and appear garbled in a Simplified Chinese UI.
// This menu's characters round-trip through MacChineseSimp (CF encoding 25).
function menuBytes(text) {
  return execFileSync("/usr/bin/iconv", ["-f", "UTF-8", "-t", "GBK"], { input: text });
}
const ascii = (s) => Buffer.from(s, "ascii");
const join = (...buffers) => Buffer.concat(buffers);
function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
  return b;
}
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function pascal(bytes) {
  if (bytes.length > 255) throw new Error("Menu string exceeds 255 bytes");
  return join(Buffer.from([bytes.length]), bytes);
}
function aligned(bytes, alignment) {
  return join(bytes, Buffer.alloc((alignment - bytes.length % alignment) % alignment));
}
function property(key, bytes) {
  return join(ascii("8BIM" + key), u32(0), u32(bytes.length), aligned(bytes, 4));
}
function resource(type, id, bytes) {
  const hex = bytes.toString("hex").match(/.{1,64}/g).map((s) => '  $"' + s + '"');
  console.log("data '" + type + "' (" + id + ", purgeable) {\n" + hex.join("\n") + "\n};");
}
function command(id, symbol, label, english, suite, event) {
  const name = process.env.PANEL_LANG === "en" ? "AI Poker Dealer - " + english : "AI 发牌手 · " + label;
  const title = pascal(menuBytes(name));
  const scope = ascii("cn.aifapishou.photoshop." + symbol + "\0");
  // Actions Event Guide p. 61: even EnableInfo("true") requires an open
  // document. Leave the enbl property absent for these window commands.
  const properties = [
    property("kind", ascii("8LIZ")),
    property("name", title),
    property("znam", pascal(menuBytes("$$$/AIPokerDealer/Menu/" + symbol + "=" + name))),
    property("vers", u32(0x10000)),
    property("cmpt", join(u32(100000), scope)),
    property("ma64", pascal(ascii(symbol))),
    property("hstm", join(u32(0), ascii(suite + event), u16(id), scope)),
  ];
  resource("PiPL", id, join(u32(0), u32(properties.length), ...properties));

  // Apple event dictionary: one suite, one event, no required parameters,
  // classes, comparisons or enumerations. Each text pair ends on a word.
  const text = (string) => aligned(join(string, Buffer.from([0])), 2);
  resource("aete", id, join(
    u16(0x100), u16(0), u16(0), u16(1),
    text(pascal(ascii("AI Poker Dealer"))), ascii(suite), u16(1), u16(1), u16(1),
    text(title), ascii(suite + event),
    ascii("null"), u16(0), u16(0), ascii("#ImR"), u16(0), u16(0xa000),
    u16(0), u16(0), u16(0), u16(0),
  ));
}
command(18240, "AIPokerTools", "贴边面板", "Tools", "ApTl", "apTl");
command(18241, "AIPokerTable", "牌桌", "Table", "ApDl", "apDl");
