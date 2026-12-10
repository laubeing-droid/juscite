"use strict";
/**
 * Windows 强更判定 + 更新请求防缓存纯函数（P13-W36 / A1080）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md）：
 * - 来源仓库：juscite-desktop-helpers阅卷-261205-v1.1.13（无许可文件，未授予复制权；照搬须自有授权，
 *   不得标 MIT 或其他宽许可）
 * - 原文件一：source/electron/bridge/updater-http.cjs（1-36 行整文件）：
 *   UPDATE_MANIFEST_REQUEST_HEADERS、appendUpdateManifestCacheBuster（含文件级
 *   manifestRequestSequence）、createUpdateManifestRequestOptions（含
 *   Cache-Control: no-cache, no-store, max-age=0 头）。
 * - 原文件二：source/electron/bridge/updater-runtime.cjs 73-77 行 readForceUpdatePolicy
 *   纯函数（policy.version 与 latestVersion 严格相等且 force_update===true 才判强更）。
 * - 改了什么（施工单具名适配，仅装配级两处）：
 *   1) 两个竞品源文件的纯函数合成一件，逐行复制不改算法、不改头/参数常量；
 *   2) 不复制两文件里的 Velopack/MAS/dmg 运行时装配（updater-runtime.cjs 的
 *      createDesktopUpdaterRuntime/resolveWindowsUpdatePolicyUrl/readFetch 运行时
 *      全部不搬；upstream-doc-tools 镜像兜底不借本条算已接）。
 * - 本模块零依赖，探针与主进程（updater.ts 经 createRequire 两级候选加载）直接可用。
 */

const UPDATE_MANIFEST_REQUEST_HEADERS = Object.freeze({
  "Cache-Control": "no-cache, no-store, max-age=0",
  Pragma: "no-cache",
});

let manifestRequestSequence = 0;

function appendUpdateManifestCacheBuster(url, now = Date.now) {
  const requestUrl = new URL(url);
  manifestRequestSequence += 1;
  requestUrl.searchParams.set(
    "__tg_update_check",
    `${now()}-${manifestRequestSequence}`,
  );
  return requestUrl.toString();
}

function createUpdateManifestRequestOptions(options = {}) {
  return {
    ...options,
    cache: "no-store",
    headers: {
      ...UPDATE_MANIFEST_REQUEST_HEADERS,
      ...(options.headers || {}),
    },
  };
}

function readForceUpdatePolicy(payload, latestVersion) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const policyVersion = typeof payload.version === "string" ? payload.version.trim() : "";
  return policyVersion === String(latestVersion || "").trim() && payload.force_update === true;
}

module.exports = {
  UPDATE_MANIFEST_REQUEST_HEADERS,
  appendUpdateManifestCacheBuster,
  createUpdateManifestRequestOptions,
  readForceUpdatePolicy,
};
