#!/usr/bin/env node
"use strict";

const {
  MAX_DECOMPRESSED_BYTES,
  MAX_ENCODED_LENGTH,
  decodeOfflinePayload,
} = require("./offline-qr.cjs");

const MAX_STDIN_BYTES = MAX_ENCODED_LENGTH + 2;
const MAX_OUTPUT_BYTES = MAX_DECOMPRESSED_BYTES + 512;

function usage() {
  return [
    "Usage: node electron/diagnostics/decode-offline-qr.cjs [TGDIAG/1 or TGDIAG/2 text]",
    "       node electron/diagnostics/decode-offline-qr.cjs --image <diagnostic.png>",
    "",
  ].join("\n");
}

function stripTerminalLineEnding(value) {
  if (value.endsWith("\r\n")) return value.slice(0, -2);
  if (value.endsWith("\n")) return value.slice(0, -1);
  return value;
}

async function readStandardInput(input) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of input) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_STDIN_BYTES) {
      throw new RangeError("Offline diagnostic input exceeds the input limit");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function formatOutput(payload) {
  const output = JSON.stringify({ format: `TGDIAG/${payload.v}`, payload });
  if (Buffer.byteLength(output, "utf8") > MAX_OUTPUT_BYTES) {
    throw new RangeError("Offline diagnostic output exceeds the output limit");
  }
  return `${output}\n`;
}

async function runCli(argv, input, output, errorOutput) {
  const args = argv.slice(2);
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    errorOutput.write(usage());
    return 0;
  }
  const hasTextArgument = args.length === 1 && !args[0].startsWith("--");
  const hasImageArgument = args.length === 2 && args[0] === "--image";
  if (args.length > 0 && !hasTextArgument && !hasImageArgument) {
    errorOutput.write(usage());
    return 2;
  }

  try {
    let encoded = null;
    if (args.length === 2) {
      encoded = require("./qr-image.cjs").extractQrTextFromPng(args[1]);
    } else if (args.length === 1) {
      encoded = args[0];
    } else {
      if (input.isTTY) {
        errorOutput.write(usage());
        return 2;
      }
      encoded = stripTerminalLineEnding(await readStandardInput(input));
    }
    const payload = decodeOfflinePayload(encoded);
    output.write(formatOutput(payload));
    return 0;
  } catch {
    errorOutput.write("Unable to decode offline diagnostic payload.\n");
    return 1;
  }
}

if (require.main === module) {
  runCli(process.argv, process.stdin, process.stdout, process.stderr)
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      process.stderr.write("Unable to decode offline diagnostic payload.\n");
      process.exitCode = 1;
    });
}

module.exports = {
  MAX_OUTPUT_BYTES,
  MAX_STDIN_BYTES,
  formatOutput,
  readStandardInput,
  runCli,
  stripTerminalLineEnding,
};
