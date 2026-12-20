"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("capturePreview", {
  onImage(callback) {
    ipcRenderer.once("tg:screenCapture:preview:image", (_event, bytes) => callback(bytes));
  },
});
