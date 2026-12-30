"use strict";
const { execFileSync } = require("node:child_process");
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// Keep small PNGs lossless. Delegate other formats and downsampling to ImageIO.
module.exports = function png(input, limit = 0) {
  if (
    input.length > 24 &&
    input.subarray(0, 8).equals(signature) &&
    (!limit ||
      Math.max(input.readUInt32BE(16), input.readUInt32BE(20)) <= limit)
  )
    return input;
  return execFileSync(process.env.DEALER_APP, ["--png", String(limit)], {
    input,
    maxBuffer: 256 * 1024 * 1024,
    timeout: 30000,
    stdio: ["pipe", "pipe", "ignore"],
  });
};
