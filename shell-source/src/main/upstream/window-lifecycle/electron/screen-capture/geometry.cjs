"use strict";

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeSelection(selection) {
  const x1 = clamp(Number(selection?.x1), 0, 1);
  const y1 = clamp(Number(selection?.y1), 0, 1);
  const x2 = clamp(Number(selection?.x2), 0, 1);
  const y2 = clamp(Number(selection?.y2), 0, 1);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const right = Math.max(x1, x2);
  const bottom = Math.max(y1, y2);
  if (right - left < 0.002 || bottom - top < 0.002) return null;
  return { left, top, right, bottom };
}

function selectionToPixelRect(selection, imageSize) {
  const normalized = normalizeSelection(selection);
  const width = Math.floor(Number(imageSize?.width));
  const height = Math.floor(Number(imageSize?.height));
  if (!normalized || width < 1 || height < 1) return null;
  const x = clamp(Math.floor(normalized.left * width), 0, width - 1);
  const y = clamp(Math.floor(normalized.top * height), 0, height - 1);
  const right = clamp(Math.ceil(normalized.right * width), x + 1, width);
  const bottom = clamp(Math.ceil(normalized.bottom * height), y + 1, height);
  return { x, y, width: right - x, height: bottom - y };
}

function contentBoundsToPixelRect(contentBounds, displayBounds, imageSize) {
  const displayWidth = Number(displayBounds?.width);
  const displayHeight = Number(displayBounds?.height);
  const contentWidth = Number(contentBounds?.width);
  const contentHeight = Number(contentBounds?.height);
  if (
    ![displayWidth, displayHeight, contentWidth, contentHeight].every(Number.isFinite)
    || displayWidth < 1
    || displayHeight < 1
    || contentWidth < 1
    || contentHeight < 1
  ) {
    return null;
  }
  return selectionToPixelRect({
    x1: (Number(contentBounds.x) - Number(displayBounds.x)) / displayWidth,
    y1: (Number(contentBounds.y) - Number(displayBounds.y)) / displayHeight,
    x2: (Number(contentBounds.x) - Number(displayBounds.x) + contentWidth) / displayWidth,
    y2: (Number(contentBounds.y) - Number(displayBounds.y) + contentHeight) / displayHeight,
  }, imageSize);
}

function initialPreviewBounds(imageSize, workArea, cascadeIndex = 0, fixedChromeHeight = 0) {
  const maxWidth = Math.max(240, Math.floor(workArea.width * 0.6));
  const maxHeight = Math.max(160, Math.floor(workArea.height * 0.6));
  const chromeHeight = clamp(Math.floor(Number(fixedChromeHeight) || 0), 0, maxHeight - 1);
  const scale = Math.min(maxWidth / imageSize.width, (maxHeight - chromeHeight) / imageSize.height, 1);
  const width = Math.max(240, Math.round(imageSize.width * scale));
  const height = Math.max(160, Math.round(imageSize.height * scale) + chromeHeight);
  const offset = (cascadeIndex % 8) * 24;
  return {
    width,
    height,
    x: clamp(workArea.x + 40 + offset, workArea.x, workArea.x + workArea.width - width),
    y: clamp(workArea.y + 40 + offset, workArea.y, workArea.y + workArea.height - height),
  };
}

function displaySignature(display) {
  const { bounds, scaleFactor, rotation = 0 } = display;
  return [display.id, bounds.x, bounds.y, bounds.width, bounds.height, scaleFactor, rotation].join(":");
}

module.exports = {
  contentBoundsToPixelRect,
  displaySignature,
  initialPreviewBounds,
  normalizeSelection,
  selectionToPixelRect,
};
