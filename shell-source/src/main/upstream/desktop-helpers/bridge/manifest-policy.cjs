"use strict";
/**
 * desktop-manifest 启动校验与强更策略（P13-W36 / A1066）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md）：
 * - 来源仓库：juscite-desktop-helpers阅卷-261205-v1.1.13（无许可文件，未授予复制权；照搬须自有授权，
 *   不得标 MIT 或其他宽许可）
 * - 原文件：source/electron/bridge/manifest.cjs（validateDesktopManifest 77-113、
 *   resolveManifest 113-123，及其纯 helper compareSemver/isSemver/validateManifestShape）
 * - 改了什么（施工单具名适配）：
 *   1) 导出签名改为 validateDesktopManifest(manifest, environment, { signatureVerified })：
 *      signatureVerified 由调用方显式传入，false/缺省时直接返回
 *      { accepted:false, block:false, reason:'unsupported', disabledCapabilities:[] }——
 *      绝不复制源『不传 signatureVerified 则生产静默忽略』的装配（原 90-95 行
 *      options.signatureVerified === true || (environment === "test" && 占位签名) 的
 *      test 联调分支一并删除，environment 仅保留签名位不再参与判定）。
 *   2) 删原 fetchDesktopManifest 网络函数（依赖 constants.cjs 的 MANIFEST_PATH/
 *      DEV_MANIFEST_SIGNATURE_PLACEHOLDER 与 state.cjs 的 nowSecs，均不属于
 *      "validateDesktopManifest、resolveManifest 与其纯 helper"）；nowSecs 内联为
 *      Math.floor(Date.now()/1000)；manifest 取件由本宿主 updater.ts 的受信更新流程承担。
 *   3) resolveManifest 首参由 frontendUrl 改为已取回的 manifest（取件在调用方），
 *      校验组合与异常软失败返回空策略的语义保持原样。
 *   4) 原 101 行 compareSemver(BRIDGE_VERSION, ...) 的常量 BRIDGE_VERSION（constants.cjs，
 *      值未随本包交底）改为 options.currentBridgeVersion 注入（updater.ts 传
 *      app.getVersion()）；未注入时跳过 minBridgeVersion 比对（无版本信息不凭空阻断）。
 * - 保原样：shape 校验字段集与全部报错文案、issuedAt/expiresAt 秒级时间窗
 *   （expiresAt<=now 过期、issuedAt>now+300 签发异常）、securityUpdateRequired→block、
 *   minBridgeVersion 高于当前→block、disabledCapabilities 透传、resolveManifest 软失败。
 */

// 简单 semver 比较：a<b 返回负、相等 0、a>b 正。仅处理 x.y.z 数字段。
function compareSemver(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function isSemver(value) {
  return typeof value === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value);
}

function validateManifestShape(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return "manifest 必须是 JSON 对象";
  }
  if (!isSemver(manifest.frontendVersion)) {
    return "manifest.frontendVersion 必须是 SemVer";
  }
  if (!isSemver(manifest.minBridgeVersion)) {
    return "manifest.minBridgeVersion 必须是 SemVer";
  }
  if (!Number.isSafeInteger(manifest.issuedAt) || !Number.isSafeInteger(manifest.expiresAt)) {
    return "manifest issuedAt/expiresAt 必须是秒级整数时间戳";
  }
  if (manifest.expiresAt <= manifest.issuedAt) {
    return "manifest.expiresAt 必须晚于 issuedAt";
  }
  if (typeof manifest.securityUpdateRequired !== "boolean") {
    return "manifest.securityUpdateRequired 必须是布尔值";
  }
  if (
    !Array.isArray(manifest.disabledCapabilities) ||
    manifest.disabledCapabilities.some((item) => typeof item !== "string" || !item.trim())
  ) {
    return "manifest.disabledCapabilities 必须是非空字符串数组";
  }
  if (typeof manifest.signature !== "string" || !manifest.signature.trim()) {
    return "manifest.signature 不能为空";
  }
  return null;
}

function nowSecs() {
  return Math.floor(Date.now() / 1000);
}

// 校验 manifest。返回 { accepted, block, reason, disabledCapabilities }。
// accepted:false ＝调用方未显式传入 signatureVerified，全部策略字段按『无有效策略』忽略，
// 一切本地功能照常——伪造 securityUpdateRequired 等字段不能借未验签路径生效。
function validateDesktopManifest(manifest, environment, options = {}) {
  if (!options || options.signatureVerified !== true) {
    return { accepted: false, block: false, reason: "unsupported", disabledCapabilities: [] };
  }
  const shapeError = validateManifestShape(manifest);
  if (shapeError) {
    return { accepted: true, block: false, reason: `${shapeError}，忽略`, disabledCapabilities: [] };
  }

  const now = nowSecs();
  if (manifest.expiresAt <= now) {
    return { accepted: true, block: false, reason: `manifest 已过期(expiresAt=${manifest.expiresAt})，忽略`, disabledCapabilities: [] };
  }
  if (manifest.issuedAt > now + 300) {
    return { accepted: true, block: false, reason: "manifest 签发时间异常，忽略", disabledCapabilities: [] };
  }

  if (manifest.securityUpdateRequired) {
    return { accepted: true, block: true, reason: "manifest 要求强制安全更新，禁止继续启动", disabledCapabilities: [] };
  }
  const currentBridgeVersion = typeof options.currentBridgeVersion === "string" ? options.currentBridgeVersion : "";
  if (currentBridgeVersion && compareSemver(currentBridgeVersion, manifest.minBridgeVersion) < 0) {
    return {
      accepted: true,
      block: true,
      reason: `当前 bridge ${currentBridgeVersion} 低于前端要求 ${manifest.minBridgeVersion}，请升级桌面端`,
      disabledCapabilities: [],
    };
  }

  return { accepted: true, block: false, reason: "ok", disabledCapabilities: manifest.disabledCapabilities || [] };
}

// 组合：对已取回的 manifest 做校验。任何校验异常都软失败，返回空能力开关，不阻断启动。
async function resolveManifest(manifest, environment, options = {}) {
  try {
    const result = validateDesktopManifest(manifest, environment, options);
    return { manifest, ...result };
  } catch (error) {
    void error;
    return { manifest: null, block: false, reason: "manifest 不可用", disabledCapabilities: [] };
  }
}

module.exports = { compareSemver, validateDesktopManifest, resolveManifest };
