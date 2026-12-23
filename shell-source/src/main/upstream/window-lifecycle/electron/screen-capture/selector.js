"use strict";

const api = window.captureSelector;
const screenImage = document.getElementById("screen");
const selectionElement = document.getElementById("selection");
const actionsElement = document.getElementById("actions");
let rect = null;
let operation = null;
let imageUrl = null;

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function draw() {
  if (!rect) { selectionElement.hidden = true; return; }
  selectionElement.hidden = false;
  selectionElement.style.left = `${rect.left}px`;
  selectionElement.style.top = `${rect.top}px`;
  selectionElement.style.width = `${rect.right - rect.left}px`;
  selectionElement.style.height = `${rect.bottom - rect.top}px`;
  const actionsFitBelow = rect.bottom + 52 <= innerHeight;
  actionsElement.style.top = actionsFitBelow ? "calc(100% + 10px)" : "auto";
  actionsElement.style.bottom = actionsFitBelow ? "auto" : "calc(100% + 10px)";
}
function pointer(event) { return { x: clamp(event.clientX, 0, innerWidth), y: clamp(event.clientY, 0, innerHeight) }; }

document.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || event.target.closest("button")) return;
  const point = pointer(event);
  const handle = event.target.dataset.handle;
  if (rect && handle) operation = { kind: "resize", handle, start: point, initial: { ...rect } };
  else if (rect && event.target.closest("#selection")) operation = { kind: "move", start: point, initial: { ...rect } };
  else { rect = { left: point.x, top: point.y, right: point.x, bottom: point.y }; operation = { kind: "draw", start: point }; }
  document.body.setPointerCapture?.(event.pointerId);
  draw();
});
document.addEventListener("pointermove", (event) => {
  if (!operation) return;
  const point = pointer(event);
  if (operation.kind === "draw") {
    rect = { left: Math.min(operation.start.x, point.x), top: Math.min(operation.start.y, point.y), right: Math.max(operation.start.x, point.x), bottom: Math.max(operation.start.y, point.y) };
  } else if (operation.kind === "move") {
    const width = operation.initial.right - operation.initial.left;
    const height = operation.initial.bottom - operation.initial.top;
    const left = clamp(operation.initial.left + point.x - operation.start.x, 0, innerWidth - width);
    const top = clamp(operation.initial.top + point.y - operation.start.y, 0, innerHeight - height);
    rect = { left, top, right: left + width, bottom: top + height };
  } else {
    rect = { ...operation.initial };
    if (operation.handle.includes("n")) rect.top = clamp(point.y, 0, rect.bottom - 4);
    if (operation.handle.includes("s")) rect.bottom = clamp(point.y, rect.top + 4, innerHeight);
    if (operation.handle.includes("w")) rect.left = clamp(point.x, 0, rect.right - 4);
    if (operation.handle.includes("e")) rect.right = clamp(point.x, rect.left + 4, innerWidth);
  }
  draw();
});
document.addEventListener("pointerup", () => { operation = null; });
// U0147（P13-W41）适配：确认失败必须经浮层具名显示；空 catch 只保留给「会话已关闭」一种。
const errorbarElement = document.createElement("div");
errorbarElement.id = "errorbar";
errorbarElement.hidden = true;
document.body.appendChild(errorbarElement);
function showError(message) {
  errorbarElement.textContent = message;
  errorbarElement.hidden = false;
}
function ignoreClosedSession(promise) {
  void promise.catch((error) => {
    const message = String(error?.message ?? error ?? "");
    if (message.includes("closed")) return;
    showError(message);
  });
}
document.addEventListener("keydown", (event) => { if (event.key === "Escape") ignoreClosedSession(api.cancel()); });
document.getElementById("cancel").addEventListener("click", () => ignoreClosedSession(api.cancel()));
document.getElementById("confirm").addEventListener("click", () => {
  if (!rect || rect.right - rect.left < 4 || rect.bottom - rect.top < 4) return;
  ignoreClosedSession(api.confirm({ x1: rect.left / innerWidth, y1: rect.top / innerHeight, x2: rect.right / innerWidth, y2: rect.bottom / innerHeight }));
});
api.onImage((bytes) => {
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  screenImage.src = imageUrl;
});
