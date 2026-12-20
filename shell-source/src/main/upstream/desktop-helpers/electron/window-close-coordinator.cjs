"use strict";

const WINDOW_CLOSE_CONFIRMATION = Object.freeze({
  type: "question",
  title: "退出APP",
  message: "即将退出APP，确认关闭系统么？",
  buttons: ["确认关闭", "取消"],
  defaultId: 1,
  cancelId: 1,
  noLink: true,
});

function createWindowCloseCoordinator({ app, dialog, getWindow }) {
  let allowClose = false;
  let requestPending = false;

  return {
    reset() {
      allowClose = false;
      requestPending = false;
    },

    allowClose() {
      allowClose = true;
      requestPending = false;
    },

    isCloseAllowed() {
      return allowClose;
    },

    isRequestPending() {
      return requestPending;
    },

    shouldInterceptQuit() {
      const window = getWindow();
      return !allowClose && Boolean(window && !window.isDestroyed());
    },

    async request() {
      const window = getWindow();
      if (requestPending || !window || window.isDestroyed()) {
        return false;
      }

      requestPending = true;
      let result;
      try {
        result = await dialog.showMessageBox(window, WINDOW_CLOSE_CONFIRMATION);
      } catch {
        requestPending = false;
        return false;
      }

      const currentWindow = getWindow();
      if (!currentWindow || currentWindow !== window || window.isDestroyed()) {
        requestPending = false;
        return false;
      }
      if (result.response !== 0) {
        requestPending = false;
        return false;
      }

      window.webContents.send("tg:window:close-requested");
      return true;
    },

    confirm() {
      allowClose = true;
      requestPending = false;
      app.quit();
    },

    cancel() {
      requestPending = false;
    },
  };
}

module.exports = {
  WINDOW_CLOSE_CONFIRMATION,
  createWindowCloseCoordinator,
};
