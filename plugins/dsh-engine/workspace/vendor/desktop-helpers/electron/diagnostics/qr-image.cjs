"use strict";

const fs = require("node:fs");
const { PNG } = require("pngjs");
const jsQR = require("jsqr");

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_IMAGE_FILE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 4096;
const MAX_IMAGE_PIXELS = 4 * 1024 * 1024;
const MAX_PNG_SCANLINE_BYTES = 32 * 1024 * 1024;

const PNG_COLOR_FORMATS = new Map([
  [0, { channels: 1, bitDepths: new Set([1, 2, 4, 8, 16]) }],
  [2, { channels: 3, bitDepths: new Set([8, 16]) }],
  [3, { channels: 1, bitDepths: new Set([1, 2, 4, 8]) }],
  [4, { channels: 2, bitDepths: new Set([8, 16]) }],
  [6, { channels: 4, bitDepths: new Set([8, 16]) }],
]);

function invalidImage() {
  return new Error("Invalid diagnostic QR image");
}

function hasPngSignature(buffer) {
  return buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

function inspectPngHeader(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33 || !hasPngSignature(buffer)) throw invalidImage();
  if (buffer.readUInt32BE(8) !== 13 || buffer.subarray(12, 16).toString("ascii") !== "IHDR") throw invalidImage();

  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  const compression = buffer[26];
  const filter = buffer[27];
  const interlace = buffer[28];
  const colorFormat = PNG_COLOR_FORMATS.get(colorType);

  if (
    width === 0 ||
    height === 0 ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    !colorFormat ||
    !colorFormat.bitDepths.has(bitDepth) ||
    compression !== 0 ||
    filter !== 0 ||
    interlace !== 0
  ) {
    throw invalidImage();
  }
  if (width > Math.floor(MAX_IMAGE_PIXELS / height)) throw invalidImage();

  const pixelCount = width * height;
  const scanlineBytes = Math.ceil((width * colorFormat.channels * bitDepth) / 8) + 1;
  if (scanlineBytes > Math.floor(MAX_PNG_SCANLINE_BYTES / height)) throw invalidImage();

  return { width, height, pixelCount };
}

function readPngImage(imagePath) {
  if (typeof imagePath !== "string" || imagePath.length === 0) throw invalidImage();

  let stats = null;
  let buffer = null;
  try {
    stats = fs.statSync(imagePath);
    if (!stats.isFile() || stats.size <= 0 || stats.size > MAX_IMAGE_FILE_BYTES) throw invalidImage();
    buffer = fs.readFileSync(imagePath);
  } catch {
    throw invalidImage();
  }
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_FILE_BYTES) throw invalidImage();

  const header = inspectPngHeader(buffer);
  let image = null;
  try {
    image = PNG.sync.read(buffer, { checkCRC: true });
  } catch {
    throw invalidImage();
  }
  if (
    image.width !== header.width ||
    image.height !== header.height ||
    !Buffer.isBuffer(image.data) ||
    image.data.length !== header.pixelCount * 4
  ) {
    throw invalidImage();
  }
  return image;
}

function extractQrTextFromPng(imagePath) {
  const image = readPngImage(imagePath);
  const rgba = new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  let result = null;
  try {
    result = jsQR(rgba, image.width, image.height, { inversionAttempts: "dontInvert" });
  } catch {
    throw invalidImage();
  }
  if (!result || typeof result.data !== "string") throw invalidImage();
  return result.data;
}

module.exports = {
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_PIXELS,
  MAX_PNG_SCANLINE_BYTES,
  extractQrTextFromPng,
  inspectPngHeader,
  readPngImage,
};
