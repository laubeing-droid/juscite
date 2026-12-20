"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const token = process.argv.find((arg) => arg.startsWith("--capture-token="))?.slice(16) || "";

contextBridge.exposeInMainWorld("captureSelector", {
  onImage(callback) {
    ipcRenderer.once("tg:screenCapture:selector:image", (_event, bytes) => callback(bytes));
  },
  confirm(selection) {
    return ipcRenderer.invoke("tg:screenCapture:selector:confirm", { token, selection });
  },
  cancel() {
    return ipcRenderer.invoke("tg:screenCapture:selector:cancel", { token });
  },
});
