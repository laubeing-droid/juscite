window.__ModuleLoader__.load({id:"@juscite/dsh-docs/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// plugins/dsh-engine/docs/client/docs-client.js
var docs_client_exports = {};
__export(docs_client_exports, {
  default: () => docs_client_default
});
module.exports = __toCommonJS(docs_client_exports);
var React = require("react");
var h = React.createElement;
var { useEffect, useRef, useState } = React;
var MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
var API = "/v1/dsh/plugin-api/api/juscite-docs/";
async function api(action, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + action, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(response.body);
  if (!response.ok || value.ok === false) throw new Error(value.message || value.error || "\u6587\u4E66\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
var docxBytesCache = /* @__PURE__ */ new Map();
var docxBytesInFlight = /* @__PURE__ */ new Map();
var docxCacheKey = (documentId, revision) => `${documentId}:${revision ?? "latest"}`;
function invalidateDocxBytesCache(documentId) {
  if (documentId == null) {
    docxBytesCache.clear();
    docxBytesInFlight.clear();
    return;
  }
  const prefix = documentId + ":";
  for (const key of [...docxBytesCache.keys()]) if (key.startsWith(prefix)) docxBytesCache.delete(key);
  for (const key of [...docxBytesInFlight.keys()]) if (key.startsWith(prefix)) docxBytesInFlight.delete(key);
}
function fetchDocxOpen(documentId, revision, fetcher = api) {
  const hasRevision = revision !== void 0 && revision !== null;
  const key = docxCacheKey(documentId, hasRevision ? revision : "latest");
  if (hasRevision && docxBytesCache.has(key)) return Promise.resolve(docxBytesCache.get(key));
  if (docxBytesInFlight.has(key)) return docxBytesInFlight.get(key);
  const query = "docx/open?documentId=" + encodeURIComponent(documentId) + (hasRevision ? "&revision=" + encodeURIComponent(revision) : "");
  const pending = Promise.resolve().then(() => fetcher(query)).then((result) => {
    const resolvedRev = result?.revision ?? result?.document?.revision;
    if (resolvedRev !== void 0 && resolvedRev !== null) docxBytesCache.set(docxCacheKey(documentId, resolvedRev), result);
    return result;
  }).finally(() => {
    docxBytesInFlight.delete(key);
  });
  docxBytesInFlight.set(key, pending);
  return pending;
}
var fromBase64 = (text) => Uint8Array.from(atob(text), (value) => value.charCodeAt(0));
function toBase64(bytes) {
  let text = "";
  for (let index = 0; index < bytes.length; index += 32768) text += String.fromCharCode(...bytes.subarray(index, index + 32768));
  return btoa(text);
}
function groupAgentChanges(native, proposals) {
  const grouped = [], paired = /* @__PURE__ */ new Set();
  const compare = (a, b) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const order = (a[i] ?? -1) - (b[i] ?? -1);
      if (order) return order;
    }
    return 0;
  };
  const adjacent = (a, b) => JSON.stringify(a.end) === JSON.stringify(b.start) || a.end?.length === 2 && b.start?.length === 2 && a.end[0] + 1 === b.start[0] && b.start[1] === 0;
  for (const proposal of proposals.filter((row) => row.status === "applied")) {
    const matches = (type) => native.filter((row) => !paired.has(row.id) && row.author === proposal.author && row.type === type && (type === "deletion" ? row.deletedText === proposal.before : row.insertedText === proposal.after) && (proposal.paragraphIndex === void 0 || row.paragraphIndex === proposal.paragraphIndex));
    const removed = proposal.before ? matches("deletion") : [null], added = proposal.after ? matches("insertion") : [null], candidates = [];
    for (const deletion of removed) for (const insertion of added) {
      const rows = [deletion, insertion].filter(Boolean).sort((a, b) => compare(a.start || [], b.start || []));
      if (!rows.length || rows.length === 2 && (rows[0].paragraphId !== rows[1].paragraphId || !adjacent(rows[0], rows[1]))) continue;
      const before = rows[0].contextBefore || "", after = rows.at(-1).contextAfter || "";
      const beforeAt = proposal.contextBefore ? before.lastIndexOf(proposal.contextBefore) : before.length, afterAt = proposal.contextAfter ? after.indexOf(proposal.contextAfter) : 0;
      if (beforeAt < 0 || afterAt < 0) continue;
      candidates.push({ rows, distance: before.length - beforeAt - (proposal.contextBefore?.length || 0) + afterAt });
    }
    candidates.sort((a, b) => a.distance - b.distance);
    if (!candidates.length || candidates.length > 1 && candidates[0].distance === candidates[1].distance) continue;
    const nativeIds = [...candidates[0].rows].sort((a, b) => (a.type === "deletion" ? 0 : 1) - (b.type === "deletion" ? 0 : 1)).map((row) => row.id);
    nativeIds.forEach((id) => paired.add(id));
    const firstRow = candidates[0].rows[0];
    grouped.push({ id: "agent-" + proposal.id, proposalId: proposal.id, nativeIds, author: proposal.author, deletedText: proposal.before, insertedText: proposal.after, paragraphIndex: proposal.paragraphIndex ?? firstRow?.paragraphIndex, baseRevision: proposal.base_revision ?? proposal.revision });
  }
  return [...grouped, ...native.filter((row) => !paired.has(row.id))];
}
async function createDocxEditor({ element, toolbar, bytes, filename, assetBase, onChange, onChanges, onError }) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const frame = document.createElement("iframe"), pending = /* @__PURE__ */ new Map(), revisions = /* @__PURE__ */ new Map(), identities = /* @__PURE__ */ new WeakMap(), paragraphs = /* @__PURE__ */ new WeakMap();
  let sequence = 0, revisionSequence = 0, paragraphSequence = 0, poll;
  frame.title = "Word \u6587\u4E66\u7F16\u8F91\u5668";
  frame.className = "jd-onlyoffice";
  toolbar.hidden = true;
  const inner = () => frame.contentDocument?.querySelector('iframe[name="frameEditor"]')?.contentWindow;
  const nativeApi = () => inner()?.Asc?.editor;
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  const readyTimeout = setTimeout(() => readyReject(new Error("Word \u7F16\u8F91\u5668\u672A\u80FD\u5728 60 \u79D2\u5185\u5C31\u7EEA")), 6e4);
  const receive = (event) => {
    if (event.source !== frame.contentWindow) return;
    const { id, type, payload } = event.data || {};
    if (type === "document:editor-ready") {
      clearTimeout(readyTimeout);
      readyResolve();
    }
    const request = pending.get(id);
    if (!request) return;
    clearTimeout(request.timeout);
    pending.delete(id);
    if (type === "document:error") request.reject(new Error(payload?.message || "Word \u64CD\u4F5C\u672A\u5B8C\u6210"));
    else request.resolve(payload);
  };
  window.addEventListener("message", receive);
  function send(type, payload = {}) {
    const id = "juscite-docx-" + ++sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Word \u64CD\u4F5C\u8D85\u65F6\uFF1A" + type));
      }, 65e3);
      pending.set(id, { resolve, reject, timeout });
      frame.contentWindow.postMessage({ id, type, payload }, "*");
    });
  }
  function refreshChanges() {
    const api2 = nativeApi(), constants = inner().Asc.c_oAscRevisionsChangeType;
    const wrappers = api2.GetDocument().GetAllParagraphs();
    const items = Object.values(api2.asc_GetTrackRevisionsReportByAuthors()).flat().map((change) => {
      if (!identities.has(change)) identities.set(change, "revision-" + ++revisionSequence);
      const id = identities.get(change), type = change.get_Type(), raw = change.get_Value();
      const text = Array.isArray(raw) ? raw.filter((value) => typeof value === "string").join("") : typeof raw === "string" ? raw : "";
      revisions.set(id, change);
      const position = (value) => value ? value.ub.slice(0, value.Zq) : [], start = position(change.get_StartPos()), end = position(change.get_EndPos());
      const paragraphIndex = wrappers.findIndex((wrapper2) => wrapper2.Ha === change.Element), wrapper = wrappers[paragraphIndex];
      if (change.Element && !paragraphs.has(change.Element)) paragraphs.set(change.Element, "paragraph-" + ++paragraphSequence);
      const elements = wrapper ? Array.from({ length: wrapper.GetElementsCount() }, (_, index) => wrapper.GetElement(index)?.GetText?.() || "") : [];
      return {
        id,
        type: type === constants.TextAdd ? "insertion" : type === constants.TextRem ? "deletion" : "formatting",
        author: change.get_UserName(),
        date: change.get_DateTime(),
        deletedText: type === constants.TextRem ? text : "",
        insertedText: type === constants.TextAdd ? text : "",
        excerpt: text,
        paragraphId: paragraphs.get(change.Element),
        paragraphIndex,
        start,
        end,
        contextBefore: start.length === 2 ? elements.slice(0, start[0]).join("") + (elements[start[0]] || "").slice(0, start[1]) : "",
        contextAfter: end.length === 2 ? (elements[end[0]] || "").slice(end[1]) + elements.slice(end[0] + 1).join("") : ""
      };
    });
    onChanges?.({ items });
    return items;
  }
  try {
    const loaded = new Promise((resolve, reject) => {
      frame.onload = resolve;
      frame.onerror = () => reject(new Error("Word \u9759\u6001\u8D44\u6E90\u672A\u80FD\u52A0\u8F7D"));
    });
    frame.src = assetBase + "onlyoffice/index.html?embed=1&lang=zh-CN";
    element.replaceChildren(frame);
    await loaded;
    await send("document:open-buffer", { fileName: /\.docx$/i.test(filename || "") ? filename : (filename || "\u6587\u4E66") + ".docx", buffer: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), mimeType: MIME, readonly: false });
    await ready;
    nativeApi().asc_registerCallback("asc_onDocumentModifiedChanged", (modified) => {
      if (modified) {
        onChange?.();
        refreshChanges();
      }
    });
    refreshChanges();
    poll = setInterval(() => {
      try {
        refreshChanges();
      } catch (error) {
        onError?.(error);
      }
    }, 500);
  } catch (error) {
    clearTimeout(readyTimeout);
    window.removeEventListener("message", receive);
    frame.remove();
    throw error;
  }
  return {
    frame,
    nativeApi,
    refreshChanges,
    // P01-W12：targetExt 沿 client/index.js:104 原 document:save 通道——'DOCX' 保存
    // 工作副本，'PDF' 走 OnlyOffice/x2t 原链出普通 PDF（原件保真路径）。
    async save(targetExt = "DOCX") {
      const result = await send("document:save", { targetExt });
      return new Uint8Array(await result.file.arrayBuffer());
    },
    async decide(id, decision) {
      const change = revisions.get(id);
      if (!change) throw new Error("\u4FEE\u8BA2\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u540E\u5BA1\u9605");
      const api2 = nativeApi();
      const signature = (value) => JSON.stringify([value.get_Type(), value.get_UserName(), value.get_DateTime(), value.get_Value()]);
      const key = signature(change), active = Object.values(api2.asc_GetTrackRevisionsReportByAuthors()).flat();
      const position = (value) => JSON.stringify(value.get_StartPos());
      const candidates = active.includes(change) ? [change] : active.filter((value) => signature(value) === key && value.Element === change.Element && position(value) === position(change));
      if (candidates.length !== 1) throw new Error("\u4FEE\u8BA2\u5B9A\u4F4D\u5DF2\u53D8\u5316\uFF0C\u65E0\u6CD5\u552F\u4E00\u51B3\u5B9A\u6B64\u9879\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u540E\u5BA1\u9605");
      const beforeCount = active.filter((value) => signature(value) === key).length;
      if (decision === "accept") api2.asc_AcceptChanges(candidates[0]);
      else api2.asc_RejectChanges(candidates[0]);
      const remaining = Object.values(api2.asc_GetTrackRevisionsReportByAuthors()).flat().filter((value) => signature(value) === key).length;
      if (remaining >= beforeCount) throw new Error("\u7F16\u8F91\u5668\u672A\u5B8C\u6210\u4FEE\u8BA2\u51B3\u5B9A\uFF0C\u8BF7\u5728\u539F\u751F\u5BA1\u9605\u83DC\u5355\u6838\u5BF9");
      refreshChanges();
    },
    async locate(id) {
      const change = revisions.get(id), api2 = nativeApi();
      if (!change) throw new Error("\u4FEE\u8BA2\u5DF2\u53D8\u66F4\uFF0C\u65E0\u6CD5\u5B9A\u4F4D");
      for (let count = 0; count <= refreshChanges().length; count++) {
        api2.asc_GetNextRevisionsChange();
        if (api2.asc_GetRevisionsChangesStack().includes(change)) return;
      }
      throw new Error("\u5F53\u524D\u4FEE\u8BA2\u672A\u80FD\u5B9A\u4F4D\uFF0C\u8BF7\u5728\u539F\u751F\u5BA1\u9605\u83DC\u5355\u9009\u62E9\u4E0A\u4E00\u9879\u6216\u4E0B\u4E00\u9879");
    },
    setMode(mode) {
      nativeApi().asc_SetLocalTrackRevisions(mode === "suggesting");
    },
    destroy() {
      clearInterval(poll);
      clearTimeout(readyTimeout);
      window.removeEventListener("message", receive);
      pending.forEach((request) => {
        clearTimeout(request.timeout);
        request.reject(new Error("\u6587\u4E66\u7F16\u8F91\u5668\u5DF2\u5173\u95ED"));
      });
      frame.remove();
    }
  };
}
async function updateDocumentFields({ editor: current, save: saveCurrent } = {}) {
  if (!current || typeof current.nativeApi !== "function") throw new Error("\u5148\u6253\u5F00\u6587\u4E66\u5E76\u8F7D\u5165\u7F16\u8F91\u5668");
  const api2 = current.nativeApi();
  if (!api2 || typeof api2.asc_UpdateFields !== "function") throw new Error("\u5F53\u524D\u7F16\u8F91\u5668\u4E0D\u652F\u6301\u5F15\u7528\u57DF\u5237\u65B0\uFF08asc_UpdateFields \u4E0D\u53EF\u7528\uFF09\uFF0C\u8BF7\u5728 Word/OnlyOffice \u539F\u751F\u83DC\u5355\u66F4\u65B0\u57DF");
  api2.asc_UpdateFields(false);
  if (typeof saveCurrent !== "function") throw new Error("\u7F3A\u5C11\u73B0 save\uFF08expectedRevision CAS\uFF09\u901A\u9053\uFF0C\u672A\u4FDD\u5B58\u5237\u65B0\u7ED3\u679C");
  return await saveCurrent();
}
async function exportNativePdf({ editor: current, document: entry, save: saveCurrent, changeToken, download } = {}) {
  if (!current || typeof current.save !== "function") throw new Error("\u5148\u6253\u5F00\u6587\u4E66\u5E76\u8F7D\u5165\u7F16\u8F91\u5668");
  if (!entry) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
  if (typeof changeToken !== "function") throw new Error("\u7F3A\u5C11\u5BFC\u51FA\u65F6\u70B9\u6807\u8BB0\uFF08changeToken\uFF09\uFF0C\u65E0\u6CD5\u5982\u5B9E\u6807\u6CE8\u6765\u6E90\u7248\u672C\uFF0C\u5DF2\u505C\u6B62\u5BFC\u51FA");
  if (typeof saveCurrent === "function") await saveCurrent();
  const live = typeof entry === "function" ? entry() : entry;
  if (!live || live.revision === void 0) throw new Error("\u6587\u4E66\u7248\u672C\u4FE1\u606F\u7F3A\u5931\uFF0C\u65E0\u6CD5\u6807\u6CE8 PDF \u6765\u6E90\u7248\u672C");
  const baseRevision = live.revision;
  const tokenAtStart = changeToken();
  const bytes = await current.save("PDF");
  const mutated = changeToken() !== tokenAtStart;
  const result = {
    bytes,
    baseRevision,
    // 同版成套：CAS 保存的 DOCX 与交给 x2t 的内容同源（导出期间无新编辑）才标
    // sourceRevision；否则只给 draft 快照标记（baseRevision + 导出时点）。
    sourceRevision: mutated ? null : baseRevision,
    draftSnapshotId: mutated ? `draft-r${baseRevision}-${tokenAtStart}` : null
  };
  if (typeof download === "function") download(result.bytes, result);
  return result;
}
function renderPdfOptions({ flags, onFlags, onExport, busy = false, disabled = false } = {}) {
  if (!flags || typeof onFlags !== "function" || typeof onExport !== "function") {
    throw new Error("renderPdfOptions \u9700\u8981 flags/onFlags/onExport");
  }
  return h(
    "div",
    { className: "jd-actions", role: "group", "aria-label": "PDF \u5BFC\u51FA\u9009\u9879" },
    h("label", null, h("input", {
      type: "checkbox",
      checked: !!flags.pdfa,
      disabled: busy || disabled,
      onChange: (event) => onFlags({ ...flags, pdfa: event.target.checked })
    }), " PDF/A-2b"),
    h("label", null, h("input", {
      type: "checkbox",
      checked: !!flags.tagged,
      disabled: busy || disabled,
      onChange: (event) => onFlags({ ...flags, tagged: event.target.checked })
    }), " tagged"),
    h("button", { type: "button", disabled: busy || disabled || !flags.pdfa && !flags.tagged, onClick: onExport }, "\u5BFC\u51FA\u5F52\u6863 PDF")
  );
}
function renderCopyTemplateDialog({ documents, busy, form, onForm, onCopy, result }) {
  const option = (item) => item.title + (item.display_no ? " \xB7 " + item.display_no : "") + (item.artifact_role === "deliverable" ? " \xB7 \u4EA4\u4ED8\u7269" : item.artifact_role === "source" ? " \xB7 \u539F\u6750\u6599" : "");
  return h(
    "section",
    { className: "jd-stage", "aria-label": "\u6A21\u677F\u526F\u672C\u8D77\u8349" },
    h(
      "div",
      { className: "jd-stage-head" },
      h("h2", null, "\u6A21\u677F\u526F\u672C\u8D77\u8349"),
      h("p", { className: "jd-muted" }, "\u4ECE\u6A21\u677F\u590D\u5236\u51FA\u53EF\u7F16\u8F91\u526F\u672C\uFF1A\u539F\u4EF6\u4E0D\u53EF\u53D8\uFF0C\u586B\u5199\u524D\u5FC5\u987B\u5148\u590D\u5236\uFF1B\u7F3A\u4E8B\u5B9E\u4EE5\u6E05\u6670\u5360\u4F4D\u4FDD\u7559\u3002"),
      h(
        "div",
        { className: "jd-actions" },
        h(
          "select",
          { value: form.sourceId, disabled: busy, onChange: (event) => onForm({ ...form, sourceId: event.target.value }), "aria-label": "\u6E90\u6A21\u677F" },
          h("option", { value: "" }, "\u9009\u62E9\u6E90\u6587\u4E66/\u6A21\u677F"),
          documents.map((item) => h("option", { value: item.id, key: item.id }, option(item)))
        ),
        h("input", { type: "number", min: 1, max: 20, value: form.count, disabled: busy, "aria-label": "\u590D\u5236\u4EFD\u6570\uFF081-20\uFF09", style: { width: 72 }, onChange: (event) => onForm({ ...form, count: event.target.value }) }),
        h("input", { type: "text", value: form.name, disabled: busy, placeholder: "\u65B0\u6587\u4EF6\u540D\uFF08\u53EF\u9009\uFF09", "aria-label": "\u65B0\u6587\u4EF6\u540D", onChange: (event) => onForm({ ...form, name: event.target.value }) }),
        h("button", { type: "button", disabled: busy || form.sourceId === "", onClick: onCopy }, "\u590D\u5236\u5E76\u6253\u5F00\u526F\u672C")
      )
    ),
    result && h(
      "div",
      null,
      h("p", { className: "jd-muted" }, "\u6E90 " + result.sourceDocId + "@" + result.revision + " \xB7 \u5DF2\u590D\u5236 " + result.copies.length + " \u4EFD" + (result.partial ? " \xB7 \u90E8\u5206\u5931\u8D25\uFF1A" + result.failed.map((row) => row.filename + "\uFF08" + row.error + "\uFF09").join("\u3001") : " \xB7 \u5168\u90E8\u6210\u529F")),
      result.placeholders.length > 0 ? h(
        "div",
        null,
        h("p", { className: "jd-muted" }, "\u7F3A\u503C\u5360\u4F4D\u6E05\u5355\uFF08" + result.placeholders.length + " \u9879\uFF0C\u586B\u5199\u524D\u8BF7\u9010\u9879\u786E\u8BA4\u6765\u6E90\uFF09\uFF1A"),
        result.placeholders.map((name) => h("span", { key: name, className: "jd-muted" }, "{{" + name + "}} "))
      ) : h("p", { className: "jd-muted" }, "\u526F\u672C\u6CA1\u6709\u68C0\u6D4B\u5230\u7F3A\u503C\u5360\u4F4D\u3002")
    )
  );
}
function renderTranslationPanel({ busy, hasCurrent, trans, onTrans, onTranslate, onConfirm, onExport }) {
  const segments = trans.draft && trans.draft.segments || [];
  return h(
    "section",
    { className: "jd-stage", "aria-label": "\u6309\u6BB5\u7FFB\u8BD1\u8349\u7A3F" },
    h(
      "div",
      { className: "jd-stage-head" },
      h("h2", null, "\u6309\u6BB5\u7FFB\u8BD1\u8349\u7A3F\uFF08\u8F85\u52A9\uFF09"),
      h("p", { className: "jd-muted" }, "\u6309\u6BB5\u7F16\u53F7\u8BF7\u6C42\u5DF2\u914D\u7F6E\u7684\u6A21\u578B\u4F1A\u8BDD\uFF0C\u539F\u53E5/\u8BD1\u53E5/\u672F\u8BED\u5E76\u6392\u9010\u6BB5\u4EBA\u5DE5\u786E\u8BA4\uFF1B\u672A\u786E\u8BA4\u7A3F\u53EA\u662F\u8F85\u52A9\uFF0C\u4E0D\u8986\u76D6\u539F\u4EF6\u3002"),
      h(
        "div",
        { className: "jd-actions" },
        h("input", { type: "text", value: trans.target, disabled: busy || !hasCurrent, placeholder: "\u76EE\u6807\u8BED\u8A00\uFF08\u5982 \u82F1\u6587\uFF09", "aria-label": "\u76EE\u6807\u8BED\u8A00", onChange: (event) => onTrans({ ...trans, target: event.target.value }) }),
        h("input", { type: "text", value: trans.jurisdiction, disabled: busy || !hasCurrent, placeholder: "\u6CD5\u57DF\uFF08\u53EF\u9009\uFF09", "aria-label": "\u6CD5\u57DF", onChange: (event) => onTrans({ ...trans, jurisdiction: event.target.value }) }),
        h("input", { type: "text", value: trans.segments, disabled: busy || !hasCurrent, placeholder: "\u6BB5\u53F7\uFF08\u53EF\u9009\uFF0C\u5982 0,3,7\uFF09", "aria-label": "\u6BB5\u53F7", onChange: (event) => onTrans({ ...trans, segments: event.target.value }) }),
        h("button", { type: "button", disabled: busy || !hasCurrent || trans.target.trim() === "", onClick: onTranslate }, "\u6309\u6BB5\u7FFB\u8BD1")
      )
    ),
    trans.notice && h("p", { className: "jd-muted", role: "status" }, trans.notice),
    trans.warnings.map((row, index) => h(
      "p",
      { className: "jd-error", key: index, role: "alert" },
      (row.paragraphIndex !== void 0 ? "\u6BB5 " + row.paragraphIndex + "\uFF1A" : "") + row.message
    )),
    segments.length > 0 && h("div", null, segments.map((row) => h(
      "article",
      { className: "jd-change", key: row.paragraphIndex },
      h(
        "div",
        { className: "jd-change-meta" },
        h("strong", null, "\u6BB5 " + row.paragraphIndex),
        h("span", null, row.confirmed ? "\u5DF2\u786E\u8BA4" : "\u8F85\u52A9\uFF08\u672A\u786E\u8BA4\uFF0C\u4E0D\u8986\u76D6\u539F\u4EF6\uFF09")
      ),
      h("div", { className: "jd-before" }, h("small", null, "\u539F\u53E5"), h("p", null, row.source)),
      h("div", { className: "jd-after" }, h("small", null, "\u8BD1\u53E5"), h("p", null, row.translation || "\uFF08\u672A\u8FD4\u56DE\u8BD1\u6587\uFF0C\u4FDD\u7559\u539F\u6587\uFF09")),
      row.terms.length > 0 && h("p", { className: "jd-muted" }, "\u672F\u8BED\uFF1A" + row.terms.join("\uFF1B")),
      h(
        "div",
        { className: "jd-actions" },
        h("button", { type: "button", disabled: busy || row.confirmed || row.translation === "", onClick: () => onConfirm(row, true) }, "\u786E\u8BA4\u6B64\u6BB5"),
        row.confirmed && h("button", { type: "button", disabled: busy, onClick: () => onConfirm(row, false) }, "\u64A4\u9500\u786E\u8BA4")
      )
    ))),
    trans.draft && h(
      "div",
      { className: "jd-actions" },
      h(
        "button",
        { type: "button", disabled: busy || !trans.draft.confirmed_count, onClick: onExport },
        "\u5355\u72EC\u5BFC\u51FA\u5DF2\u786E\u8BA4\u6BB5\uFF08" + trans.draft.confirmed_count + "/" + trans.draft.segment_count + "\uFF09"
      )
    )
  );
}
function renderReviewDeliveryPanel({ busy, hasCurrent, form, onForm, onSnapshot, onRegister, onReconcile, onSend, deliveries, reconcileResult }) {
  const kindLabel = (row) => ({ "stakeholder-summary": "\u53D7\u4F17\u6458\u8981", "written-consent": "\u4E66\u9762\u51B3\u8BAE", "board-minutes": "\u8463\u4E8B\u4F1A\u7EAA\u8981", "plain-language-explanation": "\u767D\u8BDD\u89E3\u91CA" })[row.kind] || row.kind;
  const statusLabel = (row) => ({ draft: "\u8349\u7A3F", pending_signature: "\u5F85\u7B7E", registered: "\u5DF2\u767B\u8BB0", sent: "\u5DF2\u53D1\u9001" })[row.status] || row.status;
  return h(
    "section",
    { className: "jd-stage", "aria-label": "\u6587\u4E66\u4EA4\u4ED8" },
    h(
      "div",
      { className: "jd-stage-head" },
      h("h2", null, "\u6587\u4E66\u4EA4\u4ED8"),
      h("p", { className: "jd-muted" }, "\u6458\u8981/\u51B3\u8BAE/\u7EAA\u8981\u6309\u53D7\u4F17\u51FA\u7A3F\uFF0C\u957F\u5EA6\u4E0E\u6536\u4EF6\u4EBA\u6838\u9500\u901A\u8FC7\u540E\u767B\u8BB0\u4EA4\u4ED8\uFF1B\u8349\u7A3F\u4E0D\u663E\u793A\u5DF2\u53D1\u9001\uFF0C\u672A\u771F\u5B9E\u767B\u8BB0\u4E0D\u5199 tracked\u3002"),
      h(
        "div",
        { className: "jd-actions" },
        h(
          "select",
          { value: form.kind, disabled: busy || !hasCurrent, "aria-label": "\u4EA4\u4ED8\u7C7B\u578B", onChange: (event) => onForm({ ...form, kind: event.target.value }) },
          [["stakeholder-summary", "\u53D7\u4F17\u6458\u8981"], ["written-consent", "\u4E66\u9762\u51B3\u8BAE"], ["board-minutes", "\u8463\u4E8B\u4F1A\u7EAA\u8981"]].map(([value, label]) => h("option", { value, key: value }, label))
        ),
        h("input", { type: "text", value: form.audience, disabled: busy || !hasCurrent, placeholder: "\u53D7\u4F17/\u4F1A\u8BAE/\u51B3\u8BAE\u7F3A\u9879\uFF08\u5FC5\u586B\uFF09", "aria-label": "\u53D7\u4F17", onChange: (event) => onForm({ ...form, audience: event.target.value }) }),
        h(
          "select",
          { value: form.channel, disabled: busy || !hasCurrent, "aria-label": "\u6E20\u9053", onChange: (event) => onForm({ ...form, channel: event.target.value }) },
          [["email", "email\uFF08<200 \u8BCD\uFF09"], ["slack", "Slack\uFF08<150 \u8BCD\uFF09"]].map(([value, label]) => h("option", { value, key: value }, label))
        ),
        h("button", { type: "button", disabled: busy || !hasCurrent || form.audience.trim() === "", onClick: onSnapshot }, "\u4FDD\u5B58\u8349\u7A3F\u5FEB\u7167")
      )
    ),
    !hasCurrent && h("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u4FDD\u5B58\u4EA4\u4ED8\u5FEB\u7167\uFF08\u5FEB\u7167\u767B\u8BB0\u6765\u6E90\u6587\u4E66\u4E0E\u7248\u672C\uFF09\u3002"),
    form.text !== void 0 && h("textarea", { value: form.text, rows: 3, disabled: busy || !hasCurrent, "aria-label": "\u6E05\u6D01\u7A3F\u6587\u672C\uFF08\u767B\u8BB0\u524D\u5FC5\u586B\uFF09", placeholder: "\u6E05\u6D01\u7A3F\u6587\u672C\uFF08\u6A21\u578B\u4F1A\u8BDD\u4EA7\u51FA\u540E\u7C98\u8D34\uFF1B\u5185\u90E8\u8BF4\u660E\u53E6\u5B58\u4E0D\u5916\u53D1\uFF09", style: { width: "100%", font: "inherit" }, onChange: (event) => onForm({ ...form, text: event.target.value }) }),
    reconcileResult && h(
      "div",
      null,
      h("p", { className: "jd-muted" }, "\u957F\u5EA6\u6838\u9500\uFF1A" + reconcileResult.length.words + "/" + reconcileResult.length.cap + "\uFF08" + (reconcileResult.length.pass ? "\u8FC7" : "\u62D2") + "\uFF09 \xB7 \u6536\u4EF6\u4EBA\uFF1A" + (reconcileResult.recipients.complete ? "\u9F50" : "\u7F3A " + reconcileResult.recipients.missing.join("\u3001")) + " \xB7 \u53EF\u5199 tracked\uFF1A" + (reconcileResult.canClaimTracked ? "\u662F" : "\u5426\uFF08\u672A\u771F\u5B9E\u767B\u8BB0\u6216\u6536\u4EF6\u4EBA\u672A\u9F50\uFF09")),
      reconcileResult.unverified.map((row, index) => h("p", { className: "jd-error", key: index }, row))
    ),
    h("h2", null, "\u4EA4\u4ED8\u8BB0\u5F55 ", h("span", null, deliveries.length)),
    !deliveries.length && h("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u8FD8\u6CA1\u6709\u4EA4\u4ED8\u8BB0\u5F55\u3002"),
    deliveries.map((row) => h(
      "article",
      { className: "jd-change", key: row.id },
      h("div", { className: "jd-change-meta" }, h("strong", null, kindLabel(row) + " \xB7 " + row.audience), h("span", null, statusLabel(row) + " \xB7 \u957F\u5EA6 " + row.length.words + "/" + row.length.cap + (row.length.pass ? " \u8FC7" : " \u62D2"))),
      h("p", { className: "jd-muted" }, "\u6765\u6E90 " + row.source_of + (row.gate ? " \xB7 \u95F8 " + row.gate : "") + (row.document_id ? " \xB7 \u4EA4\u4ED8\u6587\u4E66 " + row.document_id : "") + (row.sent_evidence ? " \xB7 \u8BC1\u636E " + row.sent_evidence : "")),
      h(
        "div",
        { className: "jd-actions" },
        row.status === "draft" && h("button", { type: "button", disabled: busy, onClick: () => onRegister("pending", row) }, "\u8F6C\u5F85\u7B7E"),
        (row.status === "draft" || row.status === "pending_signature") && h("button", { type: "button", disabled: busy, onClick: () => onRegister("register", row) }, "\u767B\u8BB0\u4EA4\u4ED8"),
        row.status === "registered" && h("button", { type: "button", disabled: busy, onClick: () => onSend(row) }, "\u6807\u8BB0\u5DF2\u53D1\u9001"),
        h("button", { type: "button", disabled: busy, onClick: () => onReconcile(row) }, "\u6838\u9500")
      )
    ))
  );
}
function renderPlainLanguageAction({ busy, hasCurrent, plain, onPlain, onExplain }) {
  return h(
    "section",
    { className: "jd-stage", "aria-label": "\u767D\u8BDD\u89E3\u91CA" },
    h(
      "div",
      { className: "jd-stage-head" },
      h("h2", null, "\u767D\u8BDD\u89E3\u91CA\uFF08\u6D3E\u751F\uFF09"),
      h("p", { className: "jd-muted" }, "\u9009\u5B9A\u53D7\u4F17\u4E0E\u6587\u672C\u8D70\u73B0\u65B9\u6CD5\u4FA7\u4F1A\u8BDD\u4EA7\u51FA\u89E3\u91CA\uFF1B\u4FDD\u6301\u4E49\u52A1\u5F3A\u5EA6\u4E0E\u671F\u9650\uFF0C\u4E0D\u56E0\u7B80\u5316\u5220\u4F8B\u5916\uFF1B\u767B\u8BB0\u4E3A\u6D3E\u751F\u6587\u6863\uFF0C\u539F\u4EF6\uFF08canonical\uFF09\u4E0D\u6539\u3002"),
      h(
        "div",
        { className: "jd-actions" },
        h("input", { type: "text", value: plain.audience, disabled: busy || !hasCurrent, placeholder: "\u53D7\u4F17\uFF08\u53EF\u9009\uFF0C\u5165\u6D3E\u751F\u6587\u6863\u6807\u9898\uFF09", "aria-label": "\u767D\u8BDD\u89E3\u91CA\u53D7\u4F17", onChange: (event) => onPlain({ ...plain, audience: event.target.value }) }),
        h("button", { type: "button", disabled: busy || !hasCurrent || plain.explanation.trim() === "", onClick: onExplain }, "\u767B\u8BB0\u6D3E\u751F\u6587\u6863")
      )
    ),
    !hasCurrent && h("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u539F\u4EF6\u518D\u767B\u8BB0\u6D3E\u751F\u89E3\u91CA\uFF08\u767B\u8BB0\u65F6\u8BB0\u5F55\u6765\u6E90 revision\uFF09\u3002"),
    h("textarea", { value: plain.explanation, rows: 3, disabled: busy || !hasCurrent, "aria-label": "\u767D\u8BDD\u89E3\u91CA\u6587\u672C", placeholder: "\u89E3\u91CA\u6587\u672C\uFF08\u6A21\u578B\u4F1A\u8BDD\u4EA7\u51FA\u540E\u7C98\u8D34\uFF1B\u53D6\u4E0D\u5230\u6761\u6587\u539F\u6587\u65F6\u6807\u5F85\u6838\uFF0C\u4E0D\u51ED\u8BB0\u5FC6\u8865\u5185\u5BB9\uFF09", style: { width: "100%", font: "inherit" }, onChange: (event) => onPlain({ ...plain, explanation: event.target.value }) }),
    plain.result && h("p", { className: "jd-muted" }, "\u6D3E\u751F\u6587\u6863 " + plain.result.derivedId + " \xB7 \u539F\u4EF6 " + plain.result.canonicalId + "@r" + plain.result.canonicalRevision + " \u672A\u6539\u52A8")
  );
}
var COMPLIANCE_METHOD_STEPS = {
  "hiring-review": [["jurisdiction", "Step1 \u6CD5\u57DF"], ["classification", "Step2 \u5206\u7C7B"], ["covenants", "Step3 \u9650\u5236\u6027\u6761\u6B3E"], ["requirements", "Step4 \u6CD5\u57DF\u4E13\u9879"], ["letter", "Step5 \u4FE1\u51FD\u5185\u5BB9"]],
  "policy-drafting": [["core", "\u6838\u5FC3\u653F\u7B56"], ["supplements", "\u5730\u533A\u8865\u5145\uFF08\u4EC5\u5DEE\u5F02\uFF09"], ["cross-check", "\u4EA4\u53C9\u6838\u5BF9"]],
  "pia": [["trigger", "Step0 \u662F\u5426\u9700\u8981 PIA"], ["writing", "PIA \u64B0\u5199\uFF08house format/\u98CE\u9669\u8D28\u91CF\uFF09"], ["gate", "\u7ED3\u8BBA\u4E0E DPIA \u95F8"]]
};
var COMPLIANCE_METHOD_HINT = {
  "hiring-review": "\u4E94\u6B65\u5404\u51FA covered/unknown/not_applicable \u5E76\u4FDD\u5206\u6BCD\uFF1B\u4E0D\u56E0\u603B\u90E8\u6216\u6A21\u677F\u81EA\u52A8\u52A0 at-will\uFF0C\u6761\u6B3E\u6CD5\u57DF\u51B2\u7A81\u72EC\u7ACB\u6807\u5F85\u6838\uFF1B\u672A\u63D0\u4F9B\u80CC\u666F\u8C03\u67E5\u8D44\u6599\u4E0D\u5BA3\u79F0\u5408\u89C4\u3002",
  "policy-drafting": "\u6838\u5FC3\u4E00\u4EFD\u3001\u8865\u5145\u4EC5\u5DEE\u5F02\u3001\u5185\u90E8\u8D77\u8349\u6CE8\u5355\u72EC\u4EA4\u4ED8\uFF1B\u793A\u4F8B\u4E0D\u6784\u6210\u300C\u65E0\u5730\u533A\u5DEE\u5F02\u300D\u7684\u786E\u5B9A\u89C4\u5219\uFF0C\u4E0D\u786C\u642C\u5DDE\u8868\uFF1B\u6838\u5FC3\u4FEE\u6539\u540E\u8865\u5145\u4EA4\u53C9\u5F15\u7528\u987B\u53EF\u56DE\u67E5\u3002",
  "pia": "\u5185\u90E8 PIA \u4E0D\u542B\u76D1\u7BA1\u6B63\u5F0F DPIA\uFF1B\u8BF7\u6C42\u76D1\u7BA1 DPIA \u65F6\u6307\u51FA\u7F3A\u5177\u4F53\u76D1\u7BA1\u8868/\u5B57\u6BB5\u5E76\u7EE7\u7EED\u6309\u5177\u540D\u8981\u6C42\u751F\u6210\u5B8C\u6574\u8349\u7A3F\uFF0C\u4E0D\u628A\u5185\u90E8\u6A21\u677F\u6807\u6B63\u5F0F\u901A\u8FC7\uFF1B\u4E0A\u6E38\u653F\u7B56\u63A8\u8FDB\u540E\u65E7 PIA \u6807\u8FC7\u65F6\u3002"
};
function renderCompliancePanel({ busy, hasCurrent, form, onForm, onLoadManifest }) {
  const manifest = form.manifest;
  const steps = COMPLIANCE_METHOD_STEPS[form.method] || [];
  const unknownSteps = steps.filter(([id]) => (form.steps[id] || "unknown") === "unknown").map(([, label]) => label);
  const kindRows = [["pia", "\u5185\u90E8 PIA"], ["policy_core", "\u6838\u5FC3\u653F\u7B56"], ["policy_supplements", "\u5730\u533A\u8865\u5145"]].map(([key, label]) => ({ key, label, rows: manifest ? manifest.manifest[key] : [] }));
  const statusLabel = { draft: "\u8349\u7A3F", pending_signature: "\u5F85\u7B7E", registered: "\u5DF2\u767B\u8BB0", sent: "\u5DF2\u53D1\u9001" };
  return h(
    "section",
    { className: "jd-stage", "aria-label": "\u5408\u89C4\u5BA1\u67E5" },
    h(
      "div",
      { className: "jd-stage-head" },
      h("h2", null, "\u5408\u89C4\u5BA1\u67E5\u65B9\u6CD5"),
      h("p", { className: "jd-muted" }, "\u5165\u804C\u5BA1\u67E5\u4E94\u6B65/\u653F\u7B56\u8D77\u8349\u4E09\u5C42/\u5185\u90E8 PIA\uFF1A\u65B9\u6CD5\u6267\u884C\u5728\u6A21\u578B\u4F1A\u8BDD\u5B8C\u6210\uFF0C\u6B64\u5904\u767B\u8BB0\u5BA1\u67E5\u72B6\u6001\u4E0E\u7F3A\u9879\u5E76\u8BFB\u53D6\u6210\u5957\u4EA7\u7269 manifest\uFF08\u540C\u7248\u672C\u5BF9\u8D26\uFF09\u3002"),
      h(
        "div",
        { className: "jd-actions" },
        h(
          "select",
          { value: form.method, disabled: busy, "aria-label": "\u5408\u89C4\u65B9\u6CD5", onChange: (event) => onForm({ method: event.target.value, steps: {}, unverified_jurisdictions: form.unverified_jurisdictions, manifest: null }) },
          [["hiring-review", "\u5165\u804C\u5BA1\u67E5\uFF08\u4E94\u6B65\uFF09"], ["policy-drafting", "\u653F\u7B56\u8D77\u8349\uFF08\u4E09\u5C42\uFF09"], ["pia", "\u5185\u90E8 PIA"]].map(([value, label]) => h("option", { value, key: value }, label))
        ),
        h("button", { type: "button", disabled: busy || !hasCurrent, onClick: onLoadManifest }, "\u8BFB\u53D6\u6210\u5957\u4EA7\u7269 manifest")
      )
    ),
    !hasCurrent && h("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u8BFB\u53D6 manifest\uFF08\u6210\u5957\u4EA7\u7269\u6309\u6765\u6E90\u6587\u4E66\u7248\u672C\u5BF9\u8D26\uFF09\u3002"),
    h("p", { className: "jd-muted" }, COMPLIANCE_METHOD_HINT[form.method] || ""),
    steps.map(([id, label]) => h(
      "div",
      { className: "jd-actions", key: id },
      h(
        "label",
        null,
        label + " ",
        h(
          "select",
          { value: form.steps[id] || "unknown", disabled: busy, "aria-label": label + " \u72B6\u6001", onChange: (event) => onForm({ ...form, steps: { ...form.steps, [id]: event.target.value } }) },
          [["covered", "covered"], ["unknown", "unknown"], ["not_applicable", "not_applicable"]].map(([value, text]) => h("option", { value, key: value }, text))
        )
      )
    )),
    h(
      "div",
      { className: "jd-actions" },
      h("input", { type: "text", value: form.unverified_jurisdictions, disabled: busy, placeholder: "\u672A\u6838\u5730\u533A\uFF08\u9017\u53F7\u5206\u9694\uFF0C\u660E\u5217\u4E0D\u9759\u9ED8\uFF09", "aria-label": "\u672A\u6838\u5730\u533A", style: { width: 260 }, onChange: (event) => onForm({ ...form, unverified_jurisdictions: event.target.value }) })
    ),
    unknownSteps.length > 0 && h("p", { className: "jd-muted" }, "\u7F3A\u9879\uFF08unknown\uFF09\uFF1A" + unknownSteps.join("\u3001") + "\u2014\u2014unknown \u4E0D\u5F97\u9759\u9ED8\u53D8 covered\u3002"),
    manifest && h(
      "div",
      null,
      h("p", { className: "jd-muted" }, "\u6765\u6E90 " + manifest.review_id + " \xB7 \u5F53\u524D r" + manifest.current_revision + " \xB7 \u6210\u5957\u540C\u7248\u672C\uFF1A" + (manifest.same_revision ? "\u662F" : "\u5426\uFF08\u4EA7\u7269\u7248\u672C\u4E0D\u4E00\u81F4\uFF09") + " \xB7 \u5185\u90E8\u610F\u89C1\u5206\u79BB\uFF1A" + (manifest.separation_ok ? "\u901A\u8FC7" : "\u5931\u8D25\uFF08\u89C1\u4E0B\uFF09")),
      manifest.stale_ids.length > 0 && h("p", { className: "jd-error", role: "alert" }, "\u8FC7\u65F6\u4EA7\u7269\uFF08\u4E0A\u6E38\u5DF2\u63A8\u8FDB\uFF09\uFF1A" + manifest.stale_ids.join("\u3001")),
      manifest.separation_checks.filter((row) => !row.internal_notes_separated).map((row) => h("p", { className: "jd-error", key: row.delivery_id, role: "alert" }, "\u5185\u90E8\u610F\u89C1\u6DF7\u5165\u5458\u5DE5\u6B63\u6587\uFF1A" + row.delivery_id + " \u2192 " + row.document_id)),
      kindRows.map((group) => h(
        "div",
        { key: group.key },
        h("h2", null, group.label + " ", h("span", null, group.rows.length)),
        !group.rows.length && h("p", { className: "jd-muted" }, "\u6682\u65E0\u3002"),
        group.rows.map((row) => h(
          "p",
          { className: "jd-muted", key: row.id },
          row.id + " \xB7 " + (statusLabel[row.status] || row.status) + " \xB7 \u6765\u6E90 r" + row.review_revision + (row.stale ? "\uFF08\u8FC7\u65F6\uFF1A\u4E0A\u6E38\u5DF2\u63A8\u8FDB r" + manifest.current_revision + "\uFF09" : "") + (row.document_id ? " \xB7 \u6587\u4E66 " + row.document_id : "") + (row.conditions.length > 0 ? " \xB7 \u6761\u4EF6 " + row.conditions.length + " \u9879" : "") + (row.has_internal_notes ? " \xB7 \u542B\u5185\u90E8\u610F\u89C1\uFF08\u4E0D\u5916\u53D1\uFF09" : "")
        ))
      )),
      manifest.manifest.internal_notes.length > 0 && h(
        "div",
        null,
        h("h2", null, "\u5185\u90E8\u610F\u89C1\uFF08\u5355\u72EC\u6210\u5217\uFF0C\u4E0D\u6DF7\u5458\u5DE5\u6B63\u6587\uFF09", h("span", null, manifest.manifest.internal_notes.length)),
        manifest.manifest.internal_notes.map((row) => h(
          "p",
          { className: "jd-muted", key: row.delivery_id },
          row.delivery_id + "\uFF08" + row.kind + "\uFF09\uFF1A" + row.internal_notes.slice(0, 80)
        ))
      ),
      manifest.manifest.conditions.length > 0 && h(
        "div",
        null,
        h("h2", null, "\u6761\u4EF6\u8868", h("span", null, manifest.manifest.conditions.length)),
        manifest.manifest.conditions.map((row) => h(
          "p",
          { className: "jd-muted", key: row.delivery_id },
          row.delivery_id + "\uFF1A" + row.items.map((item) => (item.item || "") + " [" + (item.status || "gap") + (item.owner ? " \xB7 " + item.owner : "") + "]").join("\uFF1B")
        ))
      )
    )
  );
}
function DocsPage({ onAskAgent } = {}) {
  const [agentRequest, setAgentRequest] = useState("");
  const [documents, setDocuments] = useState([]), [selected, setSelected] = useState(""), [current, setCurrent] = useState(null);
  const [native, setNative] = useState([]), [proposals, setProposals] = useState([]), [history, setHistory] = useState([]);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [mode, setMode] = useState("editing"), [externalRevision, setExternalRevision] = useState(null);
  const mount = useRef(), toolbar = useRef(), fileInput = useRef(), editor = useRef(), documentRef = useRef(), dirtyRef = useRef(false), changeSequence = useRef(0), alive = useRef(true), operation = useRef(false), savePromise = useRef(), cursor = useRef("0"), openSequence = useRef(0);
  const [staged, setStaged] = useState([]), [templates, setTemplates] = useState([]), [office, setOffice] = useState(null);
  const stageInput = useRef();
  const [ocrEngines, setOcrEngines] = useState(null), [ocrJobs, setOcrJobs] = useState([]), [ocrPaths, setOcrPaths] = useState([]), [ocrMode, setOcrMode] = useState("pipeline");
  const [doclingReport, setDoclingReport] = useState(null);
  const ocrInput = useRef(), doclingInput = useRef(), runningOcr = useRef(/* @__PURE__ */ new Set());
  const [renditions, setRenditions] = useState([]), [pdfArchive, setPdfArchive] = useState({ pdfa: false, tagged: false });
  const [ann, setAnn] = useState({ page: 1, pageUrl: "", pageSource: null, items: [], structural: [], region: null, drawing: null, box: null, boxPt: null });
  const [copyForm, setCopyForm] = useState({ sourceId: "", count: 1, name: "" }), [copyResult, setCopyResult] = useState(null);
  const [trans, setTrans] = useState({ target: "", jurisdiction: "", segments: "", draft: null, warnings: [], notice: "" });
  const [deliveryForm, setDeliveryForm] = useState({ kind: "stakeholder-summary", audience: "", channel: "email", text: "" }), [deliveries, setDeliveries] = useState([]), [reconcileResult, setReconcileResult] = useState(null);
  const [plain, setPlain] = useState({ audience: "", explanation: "", result: null });
  const [compliance, setCompliance] = useState({ method: "hiring-review", steps: {}, unverified_jurisdictions: "", manifest: null });
  const [downloadAs, setDownloadAs] = useState("");
  const assetBase = new URL("dsh/docs/", document.baseURI).href;
  const refresh = async () => {
    const result = await api("documents");
    if (alive.current) setDocuments(result.documents || result.items || []);
  };
  const refreshStaged = async () => {
    const result = await api("templates/stage");
    if (alive.current) setStaged(result.items || []);
  };
  const refreshTemplates = async () => {
    const result = await api("state");
    if (alive.current) setTemplates(result.templates || []);
  };
  const refreshOffice = async () => {
    const result = await api("templates/libreoffice");
    if (alive.current) setOffice(result);
  };
  const changed = () => {
    changeSequence.current++;
    dirtyRef.current = true;
    if (alive.current) setDirty(true);
  };
  const refreshRenditions = async () => {
    if (!documentRef.current) return;
    const result = await api("documents/renditions?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setRenditions(result.items || []);
  };
  const downloadRendition = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const file = await api("documents/renditions?documentId=" + encodeURIComponent(documentRef.current.id) + "&revision=" + row.revision + "&kind=" + encodeURIComponent(row.kind) + "&download=1&format=json");
    const bytes = fromBase64(file.contentBase64), url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setNotice("\u5DF2\u4E0B\u8F7D\u7248\u672C r" + row.revision + " \u7684\u771F\u5B9E\u6D3E\u751F PDF\uFF08" + row.kind + "\uFF09");
  });
  const act = async (work) => {
    const previous = operation.current;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      if (alive.current) setError(failure.message);
    } finally {
      operation.current = previous;
      if (alive.current) setBusy(false);
    }
  };
  const copyTemplate = () => act(async () => {
    const body = { sourceDocId: copyForm.sourceId, count: Number(copyForm.count) || 1 };
    if (copyForm.name.trim() !== "") body.filename = copyForm.name.trim();
    const result = await api("documents/copy-template", body);
    await refresh();
    const first = (result.documents || [])[0];
    if (!first) throw new Error(result.failed && result.failed[0] && result.failed[0].error || "\u590D\u5236\u672A\u4EA7\u51FA\u526F\u672C");
    const placeholders = [...new Set([...(first.content || "").matchAll(/\{\{\s*([^{}\n]+?)\s*\}\}/g)].map((row) => row[1]))];
    if (alive.current) setCopyResult({ sourceDocId: body.sourceDocId, revision: result.source ? result.source.revision : "", partial: result.partial, failed: result.failed || [], copies: result.documents || [], placeholders });
    await open(first.id, true);
    if (alive.current) setNotice("\u5DF2\u590D\u5236 " + result.count + " \u4EFD\u526F\u672C \xB7 \u6E90 " + body.sourceDocId + "@" + (result.source ? result.source.revision : "") + (result.partial ? " \xB7 \u90E8\u5206\u5931\u8D25\uFF1A" + result.failed.map((row) => row.filename).join("\u3001") : "") + "\uFF08\u539F\u4EF6\u4FDD\u6301\u4E0D\u53D8\uFF09");
  });
  const translateSegments = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const body = { documentId: documentRef.current.id, revision: documentRef.current.revision, targetLanguage: trans.target.trim() };
    if (trans.jurisdiction.trim() !== "") body.jurisdiction = trans.jurisdiction.trim();
    if (trans.segments.trim() !== "") body.segments = trans.segments.split(/[,，\s]+/).map(Number).filter((value) => Number.isSafeInteger(value));
    const result = await api("translations/translate", body);
    if (alive.current) setTrans((state) => ({ ...state, draft: result.draft, warnings: result.warnings || [], notice: result.notice || "" }));
  });
  const confirmSegment = (row, confirmed) => act(async () => {
    const result = await api("translations/confirm", { draftId: row.draft_id, paragraphIndex: row.paragraphIndex, confirmed });
    if (alive.current) setTrans((state) => ({ ...state, draft: result.draft, notice: confirmed ? "\u5DF2\u786E\u8BA4\u6BB5 " + row.paragraphIndex : "\u5DF2\u64A4\u9500\u6BB5 " + row.paragraphIndex + " \u7684\u786E\u8BA4" }));
  });
  const exportTranslation = () => act(async () => {
    if (!trans.draft) throw new Error("\u5148\u6309\u6BB5\u7FFB\u8BD1\u5E76\u9010\u6BB5\u786E\u8BA4");
    const result = await api("translations/export", { draftId: trans.draft.id });
    const blob = new Blob([result.content], { type: "text/markdown" }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "\u7FFB\u8BD1\u8349\u7A3F-\u5DF2\u786E\u8BA4" + result.confirmed_count + "\u6BB5-" + trans.draft.id + ".md";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setNotice("\u5DF2\u5355\u72EC\u5BFC\u51FA\u5DF2\u786E\u8BA4 " + result.confirmed_count + "/" + result.total + " \u6BB5\uFF08\u8F85\u52A9\u7A3F\uFF0C\u539F DOCX \u672A\u6539\u52A8\uFF09");
  });
  const refreshDeliveries = async () => {
    if (!documentRef.current) return;
    const result = await api("review-deliveries?review_id=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) {
      setDeliveries(result.items || []);
      setReconcileResult(null);
    }
  };
  const snapshotDelivery = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const body = { review_id: documentRef.current.id, revision: documentRef.current.revision, kind: deliveryForm.kind, audience: deliveryForm.audience.trim(), channel: deliveryForm.channel };
    if (deliveryForm.text.trim() !== "") body.clean_copy = deliveryForm.text;
    const result = await api("review-deliveries/snapshot", body);
    await refreshDeliveries();
    if (alive.current) setNotice("\u5DF2\u4FDD\u5B58\u4EA4\u4ED8\u8349\u7A3F\u5FEB\u7167 \xB7 " + result.delivery.id + " \xB7 \u957F\u5EA6 " + result.length.words + "/" + result.length.cap + (result.length.pass ? " \u8FC7" : " \u62D2"));
  });
  const registerDelivery = (mode2, row) => act(async () => {
    const result = mode2 === "pending" ? await api("review-deliveries/sign-pending", { id: row.id }) : await api("review-deliveries/register", { id: row.id, expected_revision: row.review_revision });
    await refreshDeliveries();
    if (alive.current) setNotice(mode2 === "pending" ? "\u5DF2\u8F6C\u5F85\u7B7E\uFF08\u672A\u6536\u7B7E\u5B57\u4ECD\u662F\u8349\u7A3F/\u5F85\u7B7E\uFF09\xB7 " + row.id : "\u5DF2\u767B\u8BB0\u4EA4\u4ED8\uFF08artifact_role=deliverable\uFF09\xB7 " + (result.document ? result.document.id : row.id));
  });
  const reconcileDelivery = (row) => act(async () => {
    const result = await api("review-deliveries/reconcile", { id: row.id });
    if (alive.current) setReconcileResult(result);
  });
  const sendDelivery = (row) => act(async () => {
    const evidence = prompt("\u53D1\u9001\u8BC1\u636E\u6CE8\u8BB0\uFF08\u5982 SMTP message id / \u56DE\u6267\u7F16\u53F7\uFF1B\u65E0\u8BC1\u636E\u4E0D\u5199\u5DF2\u53D1\u9001\uFF09") || "";
    if (evidence.trim() === "") throw new Error("\u7F3A\u5C11\u53D1\u9001\u8BC1\u636E\u6CE8\u8BB0\uFF1A\u672A\u771F\u5B9E\u53D1\u9001\u4E0D\u5199\u5DF2\u53D1\u9001");
    const result = await api("review-deliveries/send", { id: row.id, evidence: evidence.trim() });
    await refreshDeliveries();
    if (alive.current) setNotice("\u5DF2\u6807\u8BB0\u5DF2\u53D1\u9001\uFF08\u4E0D\u542B\u9001\u8FBE\u8BED\u4E49\uFF09\xB7 " + result.delivery.id);
  });
  const registerPlainLanguage = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u539F\u4EF6");
    const body = { document_id: documentRef.current.id, revision: documentRef.current.revision, explanation: plain.explanation };
    if (plain.audience.trim() !== "") body.title = (documentRef.current.title || "\u6587\u4E66") + " \u767D\u8BDD\u89E3\u91CA\uFF08" + plain.audience.trim() + "\uFF09";
    const result = await api("review-deliveries/plain-language", body);
    await refresh();
    if (alive.current) setPlain((state) => ({ ...state, result: { derivedId: result.derived.id, canonicalId: result.canonical.id, canonicalRevision: result.canonical.revision } }));
    if (alive.current) setNotice("\u5DF2\u767B\u8BB0\u767D\u8BDD\u89E3\u91CA\u6D3E\u751F\u6587\u6863 \xB7 \u539F\u4EF6 r" + result.canonical.revision + " \u672A\u6539\u52A8 \xB7 " + result.derived.id);
  });
  const loadComplianceManifest = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("review-deliveries/compliance-manifest?review_id=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setCompliance((state) => ({ ...state, manifest: result }));
  });
  async function save() {
    if (!editor.current || !documentRef.current) return;
    if (savePromise.current) return savePromise.current;
    savePromise.current = (async () => {
      const entry = documentRef.current, sequence = changeSequence.current, bytes = await editor.current.save();
      const result = await api("docx/save", { documentId: entry.id, expectedRevision: entry.revision, contentBase64: toBase64(bytes) });
      documentRef.current = result.document || { ...entry, revision: result.revision };
      dirtyRef.current = changeSequence.current !== sequence;
      if (alive.current) {
        setCurrent(documentRef.current);
        setDirty(dirtyRef.current);
        setNotice("\u5DF2\u4FDD\u5B58 DOCX \xB7 \u7248\u672C " + documentRef.current.revision);
      }
    })();
    try {
      return await savePromise.current;
    } finally {
      savePromise.current = void 0;
    }
  }
  async function open(id, discard = false, revision, sourceNote = "\u5DF2\u6253\u5F00\u539F DOCX") {
    if (dirtyRef.current && !discard) await save();
    const previousId = documentRef.current?.id;
    if (previousId && previousId !== id) invalidateDocxBytesCache(previousId);
    const seq = ++openSequence.current;
    const result = await fetchDocxOpen(id, revision);
    if (!alive.current || openSequence.current !== seq) return;
    editor.current?.destroy();
    editor.current = null;
    if (documentRef.current?.id !== id) {
      cursor.current = "0";
      setProposals([]);
      setHistory([]);
    }
    setNative([]);
    setExternalRevision(null);
    documentRef.current = result.document;
    setCurrent(result.document);
    setSelected(result.document.id);
    editor.current = await createDocxEditor({
      element: mount.current,
      toolbar: toolbar.current,
      bytes: fromBase64(result.contentBase64),
      filename: result.document.title,
      assetBase,
      onChange: changed,
      onChanges: (value) => {
        if (alive.current) setNative([...value.items]);
      },
      onError: (failure) => {
        if (alive.current) setError(failure.message);
      }
    });
    dirtyRef.current = false;
    setDirty(false);
    setMode("editing");
    setNotice(sourceNote);
    refreshRenditions().catch(() => {
    });
    refreshDeliveries().catch(() => {
    });
  }
  async function saveAsCopy() {
    if (!editor.current || !documentRef.current) return;
    const bytes = await editor.current.save();
    const baseTitle = (documentRef.current.title || "\u6587\u4E66").replace(/\.docx$/i, "");
    const result = await api("docx/import", { filename: baseTitle + "\uFF08\u672C\u5730\u526F\u672C\uFF09.docx", contentBase64: toBase64(bytes) });
    await refresh();
    await open(result.document.id, true);
    if (alive.current) setNotice("\u5DF2\u53E6\u5B58\u4E3A\u672C\u5730\u526F\u672C \xB7 \u7248\u672C " + result.document.revision);
  }
  async function receive() {
    if (!editor.current || !documentRef.current || operation.current || savePromise.current) return;
    operation.current = true;
    try {
      const result = await api("docx/changes?documentId=" + encodeURIComponent(documentRef.current.id) + "&after=" + encodeURIComponent(cursor.current));
      const incomingRevision = Math.max(documentRef.current.revision, result.revision || 0, ...(result.items || []).map((row) => Number(row.revision) || 0));
      if (incomingRevision > documentRef.current.revision) {
        if (dirtyRef.current) {
          setExternalRevision(incomingRevision);
          setError("Agent \u5DF2\u4FDD\u5B58\u66F4\u65B0\u7248\u672C\u3002\u672C\u5730\u8FD8\u6709\u672A\u4FDD\u5B58\u7F16\u8F91\uFF0C\u53EF\u300C\u53E6\u5B58\u4E3A\u526F\u672C\u300D\u4FDD\u7559\u672C\u5730\u5185\u5BB9\uFF0C\u6216\u8F7D\u5165\u6700\u65B0\u7248\u672C\u3002");
        } else await open(documentRef.current.id);
        refreshRenditions().catch(() => {
        });
      }
      for (const row of result.items || []) {
        if (!alive.current) return;
        setProposals((rows) => [...rows.filter((old) => old.id !== row.id), row]);
      }
      if (result.cursor !== void 0) cursor.current = result.cursor;
    } finally {
      operation.current = false;
    }
  }
  useEffect(() => {
    alive.current = true;
    refresh().catch((failure) => setError(failure.message));
    refreshStaged().catch((failure) => {
      if (alive.current) setError(failure.message);
    });
    refreshTemplates().catch((failure) => {
      if (alive.current) setError(failure.message);
    });
    refreshOffice().catch(() => {
      if (alive.current) setOffice({ candidates: [], counts: { available: 0, available_unverified: 0, incompatible: 0 }, reason: "LibreOffice \u68C0\u6D4B\u4E0D\u53EF\u7528", download_url: "https://www.libreoffice.org/" });
    });
    const poll = setInterval(() => {
      receive().catch((failure) => {
        if (alive.current) setError(failure.message);
      });
    }, 500);
    const stagePoll = setInterval(() => {
      refreshStaged().catch(() => {
      });
    }, 2e3);
    const ocrPoll = setInterval(() => {
      for (const id of [...runningOcr.current]) {
        api("ocr/status?id=" + encodeURIComponent(id)).then((result) => {
          if (!alive.current) return;
          if (result.job && result.job.status !== "running") runningOcr.current.delete(id);
          patchJob(id, { status: result.job?.status ?? "unknown" });
        }).catch(() => {
          runningOcr.current.delete(id);
        });
      }
    }, 2e3);
    const autosave = setInterval(() => {
      if (dirtyRef.current && !operation.current) save().catch((failure) => {
        if (alive.current) setError(failure.message);
      });
    }, 3e4);
    const blur = () => {
      if (dirtyRef.current && !operation.current) save().catch((failure) => {
        if (alive.current) setError(failure.message);
      });
    };
    const beforeUnload = (event) => {
      if (dirtyRef.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("blur", blur);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      alive.current = false;
      clearInterval(poll);
      clearInterval(stagePoll);
      clearInterval(ocrPoll);
      clearInterval(autosave);
      window.removeEventListener("blur", blur);
      window.removeEventListener("beforeunload", beforeUnload);
      invalidateDocxBytesCache(documentRef.current?.id);
      editor.current?.destroy();
    };
  }, []);
  async function decide(row, decision) {
    operation.current = true;
    try {
      for (const id of row.nativeIds || [row.id]) await editor.current.decide(id, decision);
      changed();
      await save();
      const sourceIds = [row.id, row.sourceIds?.wordIdInsert, row.sourceIds?.wordIdDelete, ...row.sourceIds?.wordIdOther || []];
      const candidates = proposals.filter((item) => item.id === row.proposalId || (item.changeIds || item.change_ids || []).some((id) => sourceIds.includes(String(id))));
      const proposal = candidates.length === 1 ? candidates[0] : void 0;
      if (proposal) {
        await api("docx/changes/ack", { documentId: documentRef.current.id, id: proposal.id, status: decision === "accept" ? "accepted" : "rejected", revision: documentRef.current.revision, changeIds: proposal.changeIds || proposal.change_ids });
        setProposals((rows) => rows.map((item) => item.id === proposal.id ? { ...item, status: decision === "accept" ? "accepted" : "rejected" } : item));
      }
      setHistory((rows) => [...rows, { ...row, decision }]);
    } finally {
      operation.current = false;
    }
  }
  const stageStatusText = (row) => ({ staged: "\u5F85\u89E3\u6790", ready: "\u89E3\u6790\u5B8C\u6210", error: "\u89E3\u6790\u5931\u8D25", committed: "\u5DF2\u91C7\u7EB3 \xB7 \u6765\u6E90 r" + row.material_revision, discarded: "\u5DF2\u88AB\u65B0\u4E0A\u4F20\u66FF\u6362" })[row.status] || row.status;
  const stageUpload = (file) => act(async () => {
    await api("templates/stage", { filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) });
    await refreshStaged();
  });
  const stageRetry = (row) => act(async () => {
    await api("templates/stage/retry", { id: row.id });
    await refreshStaged();
  });
  const stageRemove = (row) => act(async () => {
    await api("templates/stage/remove", { id: row.id });
    await refreshStaged();
  });
  const stageCommit = (row) => act(async () => {
    await api("templates/stage/commit", { id: row.id });
    await refreshStaged();
    await refreshTemplates();
  });
  const openOfficeDownload = () => {
    const url = office && office.download_url || "https://www.libreoffice.org/";
    if (window.dsGui && typeof window.dsGui.openExternal === "function") window.dsGui.openExternal(url);
    else window.open(url, "_blank", "noopener");
  };
  const localPathOf = (file) => {
    const path = window.dsGui && typeof window.dsGui.getLocalFilePath === "function" ? window.dsGui.getLocalFilePath(file) : null;
    if (!path) throw new Error("\u65E0\u6CD5\u53D6\u5F97\u672C\u673A\u6587\u4EF6\u8DEF\u5F84\uFF0C\u8BF7\u4ECE\u684C\u9762\u6587\u4EF6\u9009\u62E9\u5668\u9009\u62E9");
    return path;
  };
  const refreshEngines = () => api("ocr/engines").then((value) => {
    if (alive.current) setOcrEngines(value);
  });
  const patchJob = (id, patch) => setOcrJobs((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row));
  const startOcr = () => act(async () => {
    if (!ocrPaths.length) throw new Error("\u5148\u9009\u62E9\u8981\u89E3\u6790\u7684\u6587\u4EF6");
    const result = await api("ocr/start", { paths: ocrPaths, mode: ocrMode });
    runningOcr.current.add(result.job.id);
    if (alive.current) {
      setOcrJobs((rows) => [{ ...result.job, mode: ocrMode }, ...rows]);
      setNotice("OCR \u4F5C\u4E1A\u5DF2\u542F\u52A8 \xB7 " + result.job.id);
    }
  });
  const cancelOcr = (job) => act(async () => {
    const result = await api("ocr/cancel", { id: job.id });
    runningOcr.current.delete(job.id);
    patchJob(job.id, { status: result.status });
    setNotice("\u5DF2\u53D6\u6D88\u4F5C\u4E1A\uFF0C\u5DF2\u6210\u4EA7\u7269\u4FDD\u7559 \xB7 " + job.id);
  });
  const loadArtifacts = (job) => act(async () => {
    const result = await api("ocr/artifacts?id=" + encodeURIComponent(job.id));
    patchJob(job.id, { artifacts: result.files });
  });
  const downloadArtifact = (job, name) => act(async () => {
    const result = await api("ocr/artifacts?id=" + encodeURIComponent(job.id) + "&name=" + encodeURIComponent(name));
    const blob = new Blob([result.content], { type: /\.md$/i.test(name) ? "text/markdown" : "application/json" }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name.split("/").pop();
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  });
  const importDocling = (file) => act(async () => {
    const sourcePath = localPathOf(file);
    const stagedPath = await api("ocr/import-stage", { sourcePath });
    const report = await api("ocr/docling-import", { path: stagedPath.path });
    if (alive.current) {
      setDoclingReport(report);
      setNotice("Docling JSON \u5DF2\u5BFC\u5165 \xB7 \u6BB5\u843D " + report.paragraph_count + " \xB7 \u56FE " + report.image_count);
    }
  });
  const exportPdf = () => act(async () => {
    if (!editor.current || !documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) await save();
    const entry = documentRef.current;
    const bytes = await editor.current.save("PDF");
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (entry.title || "\u6587\u4E66").replace(/\.(docx|doc)$/i, "") + "-r" + entry.revision + ".pdf";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setNotice("\u5DF2\u5BFC\u51FA PDF\uFF08\u7F16\u8F91\u5668\u539F\u94FE\uFF0C\u6240\u89C1\u5373\u6240\u5F97\uFF09\xB7 \u6765\u6E90\u7248\u672C r" + entry.revision);
  });
  const exportPdfArchive = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!pdfArchive.pdfa && !pdfArchive.tagged) throw new Error("\u5148\u52FE\u9009 PDF/A-2b \u6216 tagged\uFF08\u666E\u901A PDF \u7528\u300C\u5BFC\u51FA PDF\u300D\uFF09");
    if (dirtyRef.current) await save();
    const entry = documentRef.current;
    const result = await api("documents/pdf-export", { documentId: entry.id, expected_revision: entry.revision, pdfa: pdfArchive.pdfa, tagged: pdfArchive.tagged });
    await downloadRendition({ revision: result.revision, kind: result.kind });
    await refreshRenditions();
    if (alive.current) setNotice("\u5DF2\u5BFC\u51FA " + (pdfArchive.pdfa ? "PDF/A-2b" : "") + (pdfArchive.pdfa && pdfArchive.tagged ? "+" : "") + (pdfArchive.tagged ? "tagged" : "") + " PDF \xB7 \u6765\u6E90\u7248\u672C r" + result.revision + " \xB7 \u5F15\u64CE " + (result.engine || "LibreOffice"));
  });
  const retryRendition = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("documents/pdf-export", {
      documentId: documentRef.current.id,
      revision: row.revision,
      pdfa: String(row.kind).includes("pdf-a"),
      tagged: String(row.kind).includes("tagged")
    });
    await refreshRenditions();
    if (alive.current) setNotice("PDF \u6D3E\u751F\u91CD\u8BD5\u6210\u529F \xB7 \u7248\u672C r" + result.revision + "\uFF08" + result.kind + "\uFF09");
  });
  const renditionLabel = (kind) => ({ "pdf": "\u666E\u901A PDF", "pdf-a": "PDF/A-2b", "pdf-tagged": "tagged PDF", "pdf-a+tagged": "PDF/A-2b+tagged", "doc-source": "\u539F .doc \u6765\u6E90" })[kind] || kind;
  const refreshAnnotations = async () => {
    if (!documentRef.current) return;
    const result = await api("annotations/list?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setAnn((state) => ({ ...state, items: result.items || [], structural: result.structural && result.structural.groups || [] }));
  };
  const round2 = (value) => Math.round(value * 100) / 100;
  const loadAnnotationPage = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("annotations/region-image?documentId=" + encodeURIComponent(documentRef.current.id) + "&page=" + ann.page);
    if (alive.current) setAnn((state) => ({ ...state, pageUrl: "data:image/png;base64," + result.image_base64, pageSource: result.source, region: null, box: null, boxPt: null }));
    await refreshAnnotations();
  });
  const annotationPoint = (img, event) => {
    const rect = img.getBoundingClientRect();
    return { x: Math.min(Math.max(event.clientX - rect.left, 0), rect.width) / rect.width, y: Math.min(Math.max(event.clientY - rect.top, 0), rect.height) / rect.height };
  };
  const annotationMove = (event) => {
    if (!ann.drawing) return;
    const point = annotationPoint(event.currentTarget, event);
    const drawing = ann.drawing;
    setAnn((state) => ({ ...state, box: { left: Math.min(drawing.x, point.x), top: Math.min(drawing.y, point.y), width: Math.abs(point.x - drawing.x), height: Math.abs(point.y - drawing.y) } }));
  };
  const annotationStart = (event) => {
    const point = annotationPoint(event.currentTarget, event);
    setAnn((state) => ({ ...state, drawing: point, box: null, boxPt: null }));
  };
  const annotationEnd = (event) => {
    if (!ann.drawing) return;
    const point = annotationPoint(event.currentTarget, event);
    const drawing = ann.drawing;
    const source = ann.pageSource;
    const box = { left: Math.min(drawing.x, point.x), top: Math.min(drawing.y, point.y), width: Math.abs(point.x - drawing.x), height: Math.abs(point.y - drawing.y) };
    const boxPt = source ? [round2(box.left * source.page_width), round2(box.top * source.page_height), round2((box.left + box.width) * source.page_width), round2((box.top + box.height) * source.page_height)] : null;
    setAnn((state) => ({ ...state, drawing: null, box, boxPt }));
  };
  const saveUserNote = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!ann.boxPt) throw new Error("\u5148\u5728\u9875\u9762\u56FE\u4E0A\u6846\u9009\u4E00\u4E2A\u533A\u57DF");
    const result = await api("annotations/create", { documentId: documentRef.current.id, page: ann.page, bbox: ann.boxPt });
    await refreshAnnotations();
    if (alive.current) setNotice("\u5DF2\u4FDD\u5B58\u7528\u6237\u6CE8 " + result.annotation.annotation_id + " \xB7 \u7248\u672C r" + result.annotation.revision + " \xB7 \u9009\u533A " + JSON.stringify(result.annotation.bbox));
  });
  const viewRegionImage = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("annotations/region-image?documentId=" + encodeURIComponent(documentRef.current.id) + "&revision=" + row.revision + "&annotationId=" + encodeURIComponent(row.annotation_id));
    if (alive.current) setAnn((state) => ({ ...state, region: result.images ? { empty: true, row } : { url: "data:image/png;base64," + result.image_base64, source: result.source } }));
  });
  const regionLocator = (source) => source ? "\u6765\u6E90 r" + source.revision + " \xB7 \u7B2C " + source.page + " \u9875 \xB7 \u9009\u533A [" + (source.bbox || []).join(", ") + "]" + (source.parser_version ? " \xB7 \u89E3\u6790 " + source.parser_version : " \xB7 \u7528\u6237\u6CE8") : "";
  const button = (text, callback, props = {}) => h("button", { type: "button", disabled: busy, onClick: callback, ...props }, text);
  const before = (row) => row.deletedText ?? row.replacement?.deleted?.excerpt ?? "";
  const after = (row) => row.insertedText ?? row.replacement?.inserted?.excerpt ?? "";
  const reviewRows = groupAgentChanges(native, proposals);
  const resolvedRows = [...history, ...proposals.filter((row) => ["accepted", "rejected"].includes(row.status) && !history.some((item) => item.proposalId === row.id)).map((row) => ({ id: "resolved-" + row.id, author: row.author, deletedText: row.before, insertedText: row.after, paragraphIndex: row.paragraphIndex, baseRevision: row.base_revision ?? row.revision, decision: row.status === "accepted" ? "accept" : "reject" }))];
  const cardLocation = (row) => {
    const parts = [];
    if (row.paragraphIndex != null && row.paragraphIndex >= 0) parts.push("\u7B2C " + (row.paragraphIndex + 1) + " \u6BB5");
    const rev = row.baseRevision ?? current?.revision;
    if (rev != null) parts.push("\u57FA\u4E8E\u7248\u672C " + rev);
    return parts.join(" \xB7 ");
  };
  const card = (row, resolved) => h(
    "article",
    { className: "jd-change", key: row.id, "data-change-id": row.id, "data-paragraph-index": row.paragraphIndex ?? "", "data-base-revision": row.baseRevision ?? current?.revision ?? "" },
    h("div", { className: "jd-change-meta" }, h("strong", null, row.author || "\u539F\u6587\u4FEE\u8BA2"), h("span", null, resolved ? row.decision === "accept" ? "\u5DF2\u63A5\u53D7" : "\u5DF2\u62D2\u7EDD" : "\u5F85\u5BA1\u9605")),
    cardLocation(row) && h("div", { className: "jd-change-loc" }, cardLocation(row)),
    h("div", { className: "jd-before" }, h("small", null, "\u4FEE\u6539\u524D"), h("p", null, before(row) || (row.type === "insert" ? "\uFF08\u63D2\u5165\uFF09" : "\uFF08\u683C\u5F0F\u6216\u7ED3\u6784\u4FEE\u8BA2\uFF09"))),
    h("div", { className: "jd-after" }, h("small", null, "\u4FEE\u6539\u540E"), h("p", null, after(row) || (row.type === "delete" ? "\uFF08\u5220\u9664\uFF09" : row.excerpt || "\uFF08\u683C\u5F0F\u6216\u7ED3\u6784\u4FEE\u8BA2\uFF09"))),
    !resolved && h("div", { className: "jd-actions" }, button("\u5B9A\u4F4D", () => act(() => editor.current.locate(row.nativeIds?.at(-1) || row.id))), button("\u63A5\u53D7", () => act(() => decide(row, "accept"))), button("\u62D2\u7EDD", () => act(() => decide(row, "reject"))))
  );
  return h(
    "main",
    { className: "jd-page" },
    h(
      "header",
      { className: "jd-header" },
      h("div", null, h("h1", null, "\u6587\u4E66\u8D77\u8349"), h("p", null, current ? current.title + " \xB7 \u7248\u672C " + current.revision + (dirty ? " \xB7 \u5C1A\u672A\u4FDD\u5B58" : " \xB7 \u5DF2\u4FDD\u5B58") : "\u6253\u5F00 DOCX\uFF0C\u5728\u539F\u6587\u4E2D\u7F16\u8F91\u5E76\u9010\u9879\u5BA1\u9605 Agent \u4FEE\u6539\u3002")),
      h(
        "div",
        { className: "jd-actions" },
        button("\u5BFC\u5165 DOCX/DOC", () => fileInput.current.click()),
        button("\u4FDD\u5B58", () => act(save), { disabled: busy || !current }),
        h("input", { type: "text", value: downloadAs, disabled: busy || !current, placeholder: "\u672C\u6B21\u4E0B\u8F7D\u540D\uFF08\u53EF\u9009\uFF09", "aria-label": "\u672C\u6B21\u4E0B\u8F7D\u540D", style: { width: 160 }, onChange: (event) => setDownloadAs(event.target.value) }),
        button("\u4E0B\u8F7D DOCX", () => act(async () => {
          const bytes = await editor.current.save();
          const stem = (current.title || "\u6587\u4E66").replace(/\.(docx|doc|pdf|xlsx)$/i, "");
          const explicit = downloadAs.trim();
          let name;
          if (explicit !== "") name = explicit.toLowerCase().endsWith(".docx") ? explicit : explicit + ".docx";
          else if (dirtyRef.current) name = stem + "\uFF08\u672A\u4FDD\u5B58\uFF09.docx";
          else {
            const opened = await fetchDocxOpen(current.id, current.revision).catch(() => null);
            name = opened && opened.filename || stem + " [Edited V" + current.revision + "].docx";
          }
          const url = URL.createObjectURL(new Blob([bytes], { type: MIME })), anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = name;
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 1e3);
        }), { disabled: busy || !current }),
        button("\u5BFC\u51FA PDF", () => exportPdf(), { disabled: busy || !current })
      )
    ),
    h("input", { type: "file", accept: ".doc,.docx", ref: fileInput, hidden: true, onChange: (event) => {
      const file = event.target.files[0];
      if (file) act(async () => {
        if (dirtyRef.current) await save();
        const result = await api("docx/import", { filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) });
        await refresh();
        await open(result.document.id, false, void 0, /\.doc$/i.test(file.name) ? "\u5DF2\u6253\u5F00 .doc \u8F6C\u6362\u7684\u5DE5\u4F5C\u526F\u672C\uFF08\u539F DOC \u6765\u6E90\u4FDD\u7559\uFF0C\u89C1 PDF \u6D3E\u751F\u533A\uFF09" : "\u5DF2\u6253\u5F00\u539F DOCX");
      });
      event.target.value = "";
    } }),
    h(
      "div",
      { className: "jd-document-picker" },
      h("label", null, "\u6587\u4E66 ", h("select", { value: selected, disabled: busy, onChange: (event) => setSelected(event.target.value) }, h("option", { value: "" }, "\u9009\u62E9\u5DF2\u767B\u8BB0\u7684 DOCX"), documents.filter((item) => /\.docx$/i.test(item.attachment_path || item.title || "") || item.docx_available).map((item) => h(
        "option",
        { value: item.id, key: item.id },
        // P02-W54：列表带业务编号 / 角色（交付物·原材料）/ 生成状态（有原件·无原件）/ 同批来源。
        item.title + (item.display_no ? " \xB7 " + item.display_no : "") + (item.artifact_role === "deliverable" ? " \xB7 \u4EA4\u4ED8\u7269" : item.artifact_role === "source" ? " \xB7 \u539F\u6750\u6599" : "") + (item.source_mode === "text_only" ? " \xB7 \u65E0\u539F\u4EF6\uFF08\u6587\u672C\uFF09" : "") + (item.deliverable_batch ? " \xB7 \u6279 " + item.deliverable_batch : "")
      )))),
      button("\u6253\u5F00", () => act(() => open(selected)), { disabled: busy || !selected }),
      current && h("label", null, "\u7F16\u8F91\u65B9\u5F0F ", h("select", { value: mode, disabled: busy, onChange: (event) => {
        setMode(event.target.value);
        editor.current.setMode(event.target.value);
      } }, h("option", { value: "editing" }, "\u76F4\u63A5\u7F16\u8F91"), h("option", { value: "suggesting" }, "\u4FEE\u8BA2\u6A21\u5F0F")))
    ),
    error && h("p", { className: "jd-error", role: "alert" }, error),
    externalRevision && h("div", { className: "jd-actions" }, button("\u53E6\u5B58\u4E3A\u526F\u672C", () => act(saveAsCopy)), button("\u8F7D\u5165\u6700\u65B0\u7248\u672C " + externalRevision, () => {
      if (!dirtyRef.current || confirm("\u8F7D\u5165\u6700\u65B0\u7248\u672C\u4F1A\u653E\u5F03\u5C1A\u672A\u4FDD\u5B58\u7684\u672C\u5730\u7F16\u8F91\u3002\u8BF7\u5148\u4E0B\u8F7D DOCX \u4FDD\u7559\u526F\u672C\u3002\u786E\u8BA4\u8F7D\u5165\uFF1F")) act(() => open(documentRef.current.id, true));
    })),
    notice && h("p", { className: "jd-notice", role: "status" }, notice),
    h(
      "section",
      { className: "jd-stage", "aria-label": "\u6A21\u677F\u6682\u5B58" },
      office && !(office.candidates || []).some((row) => row.status === "available") && h(
        "div",
        { className: "jd-office", role: "status" },
        h("span", null, office.reason || "\u672A\u68C0\u6D4B\u5230\u53EF\u7528\u7684 LibreOffice"),
        button("\u6253\u5F00\u5B98\u65B9\u4E0B\u8F7D\u9875", openOfficeDownload),
        h("small", null, "DOC/XLS/PPT \u65E7\u683C\u5F0F\u8F6C\u6362\u9700\u8981\u672C\u673A LibreOffice\uFF1BPDF \u5BFC\u51FA\u4F18\u5148\u4F7F\u7528\u5185\u7F6E OnlyOffice \u5BFC\u51FA\u3002")
      ),
      h(
        "div",
        { className: "jd-stage-head" },
        h("h2", null, "\u6A21\u677F\u6682\u5B58 ", h("span", null, staged.length)),
        h("p", { className: "jd-muted" }, "\u4E0A\u4F20 .docx \u5148\u6682\u5B58\u89E3\u6790\uFF0C\u786E\u8BA4\u540E\u624D\u300C\u91C7\u7EB3\u4E3A\u6A21\u677F\u300D\uFF1B\u672A\u91C7\u7EB3\u7684\u4E0D\u4F1A\u8FDB\u5165\u6B63\u5F0F\u6A21\u677F\u5217\u8868\u3002"),
        button("\u4E0A\u4F20\u6A21\u677F\u5230\u6682\u5B58\u533A", () => stageInput.current.click())
      ),
      staged.map((row) => h(
        "article",
        { className: "jd-change", key: row.id },
        h("div", { className: "jd-change-meta" }, h("strong", null, row.file_name), h("span", null, stageStatusText(row))),
        h("p", { className: "jd-muted" }, (row.error_code ? row.error_code + " \xB7 " : "") + row.limits),
        (row.status === "error" || row.status === "ready") && h(
          "div",
          { className: "jd-actions" },
          row.status === "error" && button("\u91CD\u8BD5", () => stageRetry(row)),
          button("\u79FB\u9664", () => stageRemove(row)),
          row.status === "ready" && button("\u91C7\u7EB3\u4E3A\u6A21\u677F", () => stageCommit(row))
        )
      )),
      h("h2", null, "\u6B63\u5F0F\u6A21\u677F ", h("span", null, templates.length)),
      !templates.length && h("p", { className: "jd-muted" }, "\u8FD8\u6CA1\u6709\u6B63\u5F0F\u6A21\u677F\u3002"),
      templates.map((row) => h("p", { className: "jd-muted", key: row.id }, row.name + "\uFF08" + (row.kind || "\u672A\u5206\u7C7B") + " \xB7 \u5360\u4F4D\u7B26 " + row.placeholders.length + " \u4E2A\uFF09")),
      h("input", { type: "file", accept: ".docx", ref: stageInput, hidden: true, onChange: (event) => {
        const file = event.target.files[0];
        if (file) stageUpload(file);
        event.target.value = "";
      } })
    ),
    // P01-W10：OCR 管线区（选件→启动→取消→产物下载）+ Docling JSON 导入动作。
    h(
      "section",
      { className: "jd-stage", "aria-label": "OCR \u7BA1\u7EBF" },
      h(
        "div",
        { className: "jd-stage-head" },
        h("h2", null, "OCR \u7BA1\u7EBF"),
        h("p", { className: "jd-muted" }, "\u672C\u673A\u89E3\u6790\u626B\u63CF\u4EF6/\u6570\u5B57 PDF/\u56FE\u7247/DOCX/TXT\uFF0C\u4EA7\u51FA raw/md/ldir/report\uFF08+semantic\uFF09\u56DB\u4EF6\uFF1B\u5168\u7A0B\u672C\u673A\uFF0C\u4E0D\u5916\u53D1\uFF0C\u4E0D\u81EA\u52A8\u8054\u7F51\u3002"),
        button("\u67E5\u770B\u5F15\u64CE", () => act(refreshEngines))
      ),
      ocrEngines && h("p", { className: "jd-muted" }, "\u53EF\u7528\u5F15\u64CE\uFF1A" + ((ocrEngines.engines && ocrEngines.engines.available || []).join("\u3001") || "\u65E0\uFF08\u7F3A\u5F15\u64CE\u7684\u6587\u4EF6\u4F1A\u5177\u540D\u5931\u8D25\uFF0C\u6570\u5B57 PDF \u4ECD\u53EF\u89E3\u6790\uFF09") + "\u3000\u6CE8\u518C\uFF1A" + ((ocrEngines.engines && ocrEngines.engines.registered || []).join("\u3001") || "\u65E0")),
      h(
        "div",
        { className: "jd-actions" },
        h(
          "select",
          { value: ocrMode, disabled: busy, onChange: (event) => setOcrMode(event.target.value), "aria-label": "\u4F5C\u4E1A\u6A21\u5F0F" },
          ["pipeline", "batch", "scan", "auto"].map((item) => h("option", { value: item, key: item }, item))
        ),
        button("\u9009\u62E9\u6587\u4EF6", () => ocrInput.current.click()),
        button("\u542F\u52A8\u4F5C\u4E1A", startOcr, { disabled: busy || !ocrPaths.length })
      ),
      ocrPaths.length > 0 && h("p", { className: "jd-muted" }, "\u5DF2\u9009 " + ocrPaths.length + " \u9879\uFF1A" + ocrPaths.map((path) => path.split(/[\\/]/).pop()).join("\u3001") + " ", button("\u6E05\u7A7A", () => setOcrPaths([]))),
      ocrJobs.map((job) => h(
        "article",
        { className: "jd-change", key: job.id },
        h("div", { className: "jd-change-meta" }, h("strong", null, (job.mode || "\u4F5C\u4E1A") + " \xB7 " + job.id), h("span", null, job.status || "running")),
        h(
          "div",
          { className: "jd-actions" },
          (job.status || "running") === "running" && button("\u53D6\u6D88", () => cancelOcr(job)),
          button("\u67E5\u770B\u4EA7\u7269", () => act(() => loadArtifacts(job))),
          button("\u79FB\u9664\u8BB0\u5F55", () => {
            runningOcr.current.delete(job.id);
            setOcrJobs((rows) => rows.filter((row) => row.id !== job.id));
          })
        ),
        job.artifacts && h(
          "details",
          null,
          h("summary", null, "\u4EA7\u7269 " + job.artifacts.length + " \u4EF6\uFF08\u70B9\u51FB\u6587\u4EF6\u540D\u4E0B\u8F7D\uFF09"),
          job.artifacts.map((file) => h("div", { key: file.name }, button(file.name + " \xB7 " + file.bytes + "B", () => act(() => downloadArtifact(job, file.name)))))
        )
      )),
      h("input", { type: "file", multiple: true, accept: ".pdf,.png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp,.docx,.txt,.md", ref: ocrInput, hidden: true, onChange: (event) => {
        const files = [...event.target.files];
        event.target.value = "";
        if (files.length) act(async () => {
          const paths = files.map(localPathOf);
          if (alive.current) setOcrPaths((previous) => [...previous, ...paths]);
        });
      } }),
      h("h2", null, "\u5BFC\u5165 Docling JSON"),
      h("p", { className: "jd-muted" }, "\u9009\u672C\u673A Docling JSON \u5BFC\u5165\u4E3A\u6587\u4E66\u6765\u6E90\uFF1A\u6309\u9875/\u6807\u9898/\u8868\u884C\u6838\u5BF9\u7ED3\u6784\u4E0E bbox \u5750\u6807\u3001self_ref\uFF1B\u672A\u5173\u8054\u539F PDF \u65F6\u4EC5\u63D0\u4F9B JSON/prov \u5B9A\u4F4D\uFF0C\u4E0D\u4F2A\u88C5\u53EF\u6253\u5F00\u539F\u4EF6\uFF1Bcheckbox \u4E0E\u6A21\u578B\u89E3\u6790\u7ED3\u679C\u6807\u5F85\u4EBA\u5DE5\u6838\u3002"),
      button("\u9009\u62E9 Docling JSON \u5E76\u5BFC\u5165", () => doclingInput.current.click()),
      doclingReport && h(
        "div",
        null,
        h("p", { className: "jd-muted" }, "\u6BB5\u843D " + doclingReport.paragraph_count + " \xB7 \u56FE " + doclingReport.image_count + " \xB7 \u7F3A\u56FE\u6309\u539F\u56E0\uFF1A" + JSON.stringify(doclingReport.unattached && doclingReport.unattached.missing_by_reason || {}) + "\u3000" + (doclingReport.unattached && doclingReport.unattached.note || "")),
        doclingReport.paragraphs.slice(0, 50).map((row, index) => h(
          "p",
          { className: "jd-muted", key: index },
          "[p" + (row.page_numbers || []).join(",") + "] " + (row.additional_context ? row.additional_context + " \xB7 " : "") + row.raw_text.slice(0, 120) + "\u3000self_ref=" + (row.custom_data && row.custom_data.docling && row.custom_data.docling.self_ref || "-")
        ))
      ),
      h("input", { type: "file", accept: ".json", ref: doclingInput, hidden: true, onChange: (event) => {
        const file = event.target.files[0];
        if (file) importDocling(file);
        event.target.value = "";
      } })
    ),
    // P01-W12：PDF 导出区——PDF/A-2b/tagged 走本机 LibreOffice 真分支；rendition
    // 状态行固定来源版本，失败给重试入口；未装 LibreOffice 时服务端具名 unsupported。
    h(
      "section",
      { className: "jd-stage", "aria-label": "PDF \u5BFC\u51FA" },
      h(
        "div",
        { className: "jd-stage-head" },
        h("h2", null, "PDF \u5BFC\u51FA"),
        h("p", { className: "jd-muted" }, "\u666E\u901A PDF \u7528\u300C\u5BFC\u51FA PDF\u300D\uFF08\u7F16\u8F91\u5668\u539F\u94FE\uFF0C\u6240\u89C1\u5373\u6240\u5F97\uFF09\uFF1B\u52FE\u9009\u540E\u8D70\u672C\u673A LibreOffice \u5BFC\u51FA PDF/A-2b / tagged\uFF0C\u4E0D\u56DE\u5B58\u8986\u76D6 DOCX\u3002"),
        h(
          "div",
          { className: "jd-actions" },
          h("label", null, h("input", { type: "checkbox", checked: pdfArchive.pdfa, disabled: busy || !current, onChange: (event) => setPdfArchive((flags) => ({ ...flags, pdfa: event.target.checked })) }), " PDF/A-2b"),
          h("label", null, h("input", { type: "checkbox", checked: pdfArchive.tagged, disabled: busy || !current, onChange: (event) => setPdfArchive((flags) => ({ ...flags, tagged: event.target.checked })) }), " tagged"),
          button("\u5BFC\u51FA\u5F52\u6863 PDF", () => exportPdfArchive(), { disabled: busy || !current || !pdfArchive.pdfa && !pdfArchive.tagged })
        )
      ),
      !renditions.length && h("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u8FD8\u6CA1\u6709 PDF \u6D3E\u751F\u8BB0\u5F55\u3002"),
      renditions.map((row) => h(
        "article",
        { className: "jd-change", key: row.id },
        h("div", { className: "jd-change-meta" }, h("strong", null, renditionLabel(row.kind)), h("span", null, row.status === "ok" ? "\u6210\u529F" : "\u5931\u8D25")),
        h("p", { className: "jd-muted" }, "\u7248\u672C r" + row.revision + " \xB7 " + (row.engine || "\u5F15\u64CE\u672A\u77E5") + (row.status === "ok" ? "" : " \xB7 " + (row.error || "\u6D3E\u751F\u5931\u8D25"))),
        h(
          "div",
          { className: "jd-actions" },
          row.status === "ok" && row.kind !== "doc-source" && button("\u4E0B\u8F7D PDF", () => downloadRendition(row)),
          row.status !== "ok" && row.kind !== "doc-source" && button("\u91CD\u8BD5", () => retryRendition(row))
        )
      ))
    ),
    // P01-W13：材料标注区——页面图框选保存用户注、区域图查看（来源版本/页/区域）、
    // 结构标注集按解析版本分组；撤权（403）只显示具名错误，不出字节。
    h(
      "section",
      { className: "jd-stage", "aria-label": "\u6750\u6599\u6807\u6CE8" },
      h(
        "div",
        { className: "jd-stage-head" },
        h("h2", null, "\u6750\u6599\u6807\u6CE8"),
        h("p", { className: "jd-muted" }, "\u52A0\u8F7D\u9875\u9762\u56FE\u540E\u6846\u9009\u533A\u57DF\u4FDD\u5B58\u7528\u6237\u6CE8\uFF1B\u70B9\u5F00\u6807\u6CE8\u67E5\u770B\u670D\u52A1\u7AEF\u88C1\u51FA\u7684\u533A\u57DF\u56FE\u4E0E\u6765\u6E90\u5B9A\u4F4D\uFF08\u7248\u672C/\u9875/\u533A\u57DF\uFF09\uFF1B\u7ED3\u6784\u6807\u6CE8\u96C6\u6309\u89E3\u6790\u7248\u672C\u5206\u7EC4\u5C55\u793A\u3002"),
        h(
          "div",
          { className: "jd-actions" },
          h("input", { type: "number", min: 1, value: ann.page, disabled: busy || !current, "aria-label": "\u9875\u7801", style: { width: 64 }, onChange: (event) => setAnn((state) => ({ ...state, page: Number(event.target.value) || 1 })) }),
          button("\u52A0\u8F7D\u9875\u9762\u56FE", () => loadAnnotationPage(), { disabled: busy || !current })
        )
      ),
      ann.pageUrl && h(
        "div",
        { className: "jd-annotation-page" },
        h(
          "div",
          { className: "jd-annotation-canvas" },
          h("img", {
            src: ann.pageUrl,
            alt: "\u6587\u4E66\u9875\u9762\u56FE",
            draggable: false,
            onMouseDown: annotationStart,
            onMouseMove: annotationMove,
            onMouseUp: annotationEnd
          }),
          ann.box && h("div", { className: "jd-annotation-box", style: { left: ann.box.left * 100 + "%", top: ann.box.top * 100 + "%", width: ann.box.width * 100 + "%", height: ann.box.height * 100 + "%" } })
        ),
        h(
          "div",
          { className: "jd-actions" },
          button("\u4FDD\u5B58\u4E3A\u7528\u6237\u6CE8", () => saveUserNote(), { disabled: busy || !ann.boxPt }),
          ann.boxPt && h("small", { className: "jd-muted" }, "\u9009\u533A(pt)\uFF1A[" + ann.boxPt.join(", ") + "]")
        )
      ),
      ann.region && h(
        "div",
        { className: "jd-annotation-region" },
        ann.region.empty ? h("p", { className: "jd-muted" }, "\u8BE5\u6CE8\u6CA1\u6709\u5173\u8054\u533A\u57DF\u56FE\u3002") : h("div", null, h("img", { src: ann.region.url, alt: "\u6807\u6CE8\u533A\u57DF\u56FE" }), h("p", { className: "jd-muted" }, regionLocator(ann.region.source)))
      ),
      h("h2", null, "\u7528\u6237\u6CE8 ", h("span", null, ann.items.length)),
      !ann.items.length && h("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u8FD8\u6CA1\u6709\u7528\u6237\u6CE8\u3002"),
      ann.items.map((row) => h(
        "article",
        { className: "jd-change", key: row.id },
        h("div", { className: "jd-change-meta" }, h("strong", null, row.annotation_id), h("span", null, "r" + row.revision + " \xB7 \u7B2C " + row.page + " \u9875")),
        h("p", { className: "jd-muted" }, "\u9009\u533A [" + (row.bbox || []).join(", ") + "]"),
        h("div", { className: "jd-actions" }, button("\u67E5\u770B\u533A\u57DF\u56FE", () => viewRegionImage(row)))
      )),
      h("h2", null, "\u7ED3\u6784\u6807\u6CE8\u96C6 ", h("span", null, ann.structural.length)),
      !ann.structural.length && h("p", { className: "jd-muted" }, "\u8FD8\u6CA1\u6709\u7ED3\u6784\u6807\u6CE8\u5C42\uFF08\u89E3\u6790\u767B\u8BB0\u540E\u6309\u89E3\u6790\u7248\u672C\u5206\u7EC4\u5C55\u793A\uFF09\u3002"),
      ann.structural.map((group) => h(
        "details",
        { key: group.parser_version || "default" },
        h("summary", null, (group.parser_version || "(\u672A\u6807\u7248\u672C)") + (group.shared ? "\uFF08\u8DE8\u4E8B\u9879\u5171\u4EAB\uFF09" : "") + " \xB7 " + group.items.length + " \u9879"),
        group.items.map((row) => h("p", { className: "jd-muted", key: row.id }, "\u7B2C " + row.page + " \u9875 \xB7 " + row.annotation_id + " \xB7 \u9009\u533A [" + (row.bbox || []).join(", ") + "]"))
      ))
    ),
    // P02-W54：模板副本起草（源只读、占位清单）与按段翻译草稿（辅助、逐段确认）两区块。
    renderCopyTemplateDialog({ documents, busy, form: copyForm, onForm: setCopyForm, onCopy: () => act(copyTemplate), result: copyResult }),
    renderTranslationPanel({ busy, hasCurrent: !!current, trans, onTrans: (value) => setTrans(value), onTranslate: () => act(translateSegments), onConfirm: (row, confirmed) => act(() => confirmSegment(row, confirmed)), onExport: () => act(exportTranslation) }),
    // P02-W09：文书交付面板（草稿/待签/已登记/已发送真实状态）与白话解释派生入口。
    renderReviewDeliveryPanel({ busy, hasCurrent: !!current, form: deliveryForm, onForm: setDeliveryForm, onSnapshot: () => act(snapshotDelivery), onRegister: (mode2, row) => act(() => registerDelivery(mode2, row)), onReconcile: (row) => act(() => reconcileDelivery(row)), onSend: (row) => act(() => sendDelivery(row)), deliveries, reconcileResult }),
    renderPlainLanguageAction({ busy, hasCurrent: !!current, plain, onPlain: setPlain, onExplain: () => act(registerPlainLanguage) }),
    // P02-W59：合规审查面板（方法选择→状态缺项→成套产物入口）。
    renderCompliancePanel({ busy, hasCurrent: !!current, form: compliance, onForm: setCompliance, onLoadManifest: () => act(loadComplianceManifest) }),
    h(
      "div",
      { className: "jd-workspace" },
      h("section", { className: "jd-document", "aria-label": "DOCX \u7F16\u8F91\u5668" }, h("div", { ref: toolbar, className: "jd-toolbar" }), h("div", { ref: mount, className: "jd-editor" })),
      h(
        "aside",
        { className: "jd-review", "aria-label": "Agent \u4E0E\u539F\u6587\u4FEE\u8BA2" },
        h(
          "form",
          { onSubmit: (event) => {
            event.preventDefault();
            act(async () => {
              if (dirtyRef.current) await save();
              if (!onAskAgent) throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD");
              const entry = documentRef.current;
              await onAskAgent("\u5904\u7406\u5F53\u524D\u6587\u4E66\uFF1A" + JSON.stringify({ document_id: entry.id, title: entry.title, revision: entry.revision }) + "\n\u5148\u7528docx_read\u6838\u5BF9\u539F\u4EF6\u4E0E\u5F53\u524D\u7248\u672C\uFF1B\u5982\u672C\u6761\u8981\u6C42\u4FEE\u6539\uFF0C\u7528docx_edit\u5199\u5165\u539F\u751FWord\u4FEE\u8BA2\uFF0C\u4FDD\u7559\u5176\u4F59\u5185\u5BB9\u548C\u683C\u5F0F\u3002\n\u7528\u6237\u8981\u6C42\uFF1A" + agentRequest.trim());
              setAgentRequest("");
            });
          } },
          h("label", null, "\u544A\u8BC9 Agent \u8981\u505A\u4EC0\u4E48", h("textarea", { value: agentRequest, required: true, rows: 3, style: { width: "100%", font: "inherit" }, onChange: (event) => setAgentRequest(event.target.value), placeholder: "\u4F8B\u5982\uFF1A\u6838\u5BF9\u91D1\u989D\u548C\u4EA4\u4ED8\u65E5\u671F\uFF0C\u63D0\u51FA\u9010\u9879\u4FEE\u6539\u5EFA\u8BAE" })),
          h("button", { type: "submit", disabled: busy || !current || !agentRequest.trim() }, "\u8BA9 Agent \u534F\u52A9\u8FD9\u4EFD\u6587\u4E66")
        ),
        h("h2", null, "\u4FEE\u8BA2\u5BA1\u9605 ", h("span", null, reviewRows.length)),
        h("p", { className: "jd-muted" }, "Agent \u7684\u4FEE\u6539\u4EE5\u539F\u751F Word \u4FEE\u8BA2\u5199\u5165\uFF0C\u4FDD\u5B58\u540E\u4ECD\u53EF\u5728 Word \u4E2D\u5BA1\u9605\u3002"),
        proposals.filter((row) => row.status === "pending" || row.revision > (current?.revision || 0)).map((row) => h("article", { key: row.id, className: "jd-change" }, h("strong", null, row.author || "Agent"), h("span", null, " \xB7 \u7B49\u5F85\u8F7D\u5165\u6700\u65B0\u7248\u672C"), h("small", null, "\u4FEE\u6539\u524D"), h("p", null, row.before), h("small", null, "\u4FEE\u6539\u540E"), h("p", null, row.after))),
        reviewRows.map((row) => card(row, false)),
        !reviewRows.length && h("p", { className: "jd-muted" }, "\u5F53\u524D\u6CA1\u6709\u5F85\u5BA1\u9605\u4FEE\u8BA2\u3002"),
        resolvedRows.length > 0 && h("details", null, h("summary", null, "\u5DF2\u5904\u7406 " + resolvedRows.length + " \u9879"), resolvedRows.map((row) => card(row, true)))
      )
    )
  );
}
var css = `.jd-page{padding:20px 24px;color:var(--ds-text);font:inherit;box-sizing:border-box;height:100%;display:flex;flex-direction:column;min-height:0}.jd-header{display:flex;align-items:start;justify-content:space-between;gap:16px}.jd-header h1{font-size:22px;font-weight:600;margin:0 0 8px}.jd-header p,.jd-muted{font-size:13px;color:var(--ds-text-muted);line-height:1.6}.jd-actions{display:flex;gap:8px;flex-wrap:wrap}.jd-page>header button,.jd-document-picker button,.jd-review button{font:inherit;font-size:13px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:5px;background:var(--ds-surface-card);color:var(--ds-text);cursor:pointer}.jd-page button:disabled{opacity:.5;cursor:default}.jd-page :focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}.jd-document-picker{display:flex;gap:12px;align-items:center;margin:12px 0 16px;font-size:13px}.jd-document-picker select{font:inherit;max-width:320px;padding:7px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:5px}.jd-workspace{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;flex:1;min-height:480px}.jd-document{min-width:0;display:flex;flex-direction:column;min-height:0;background:#eceef0;border:1px solid var(--ds-border);border-radius:6px;overflow:hidden}.jd-toolbar{background:#fff;z-index:2;color:#202124}.jd-editor{height:100%;flex:1;min-height:440px;color:#202124;overflow:auto}.jd-onlyoffice{width:100%;height:100%;min-height:600px;border:0}.jd-review{overflow:auto;min-width:0}.jd-review h2{font-size:16px;margin:0 0 8px}.jd-review h2 span{font-size:12px;color:var(--ds-text-muted);margin-left:6px}.jd-change{border:1px solid var(--ds-border);border-radius:6px;padding:12px;margin:12px 0;font-size:13px;line-height:1.6;overflow-wrap:anywhere}.jd-change-meta{display:flex;justify-content:space-between;gap:8px;margin-bottom:8px}.jd-change-meta span,.jd-change small,.jd-change-loc{color:var(--ds-text-muted);font-size:12px}.jd-change-loc{margin:-4px 0 8px}.jd-change p{white-space:pre-wrap;margin:3px 0 10px}.jd-before p{color:#a13f3f}.jd-after p{color:#277244}.jd-error,.jd-notice{font-size:13px;padding:10px 12px;margin:0 0 12px;background:var(--ds-surface-subtle);border-left:3px solid var(--ds-danger)}.jd-notice{border-color:var(--ds-accent)}.jd-review summary{cursor:pointer;font-size:13px}.jd-review details .jd-change{opacity:.8}@media(max-width:900px){.jd-page{padding:16px}.jd-workspace{grid-template-columns:minmax(0,1fr)}.jd-review{max-height:320px}.jd-header{flex-wrap:wrap}.jd-document-picker{flex-wrap:wrap}}.jd-stage{margin:0 0 16px;border:1px solid var(--ds-border);border-radius:6px;padding:12px 14px;font-size:13px;line-height:1.6}.jd-stage h2{font-size:15px;margin:10px 0 6px}.jd-stage h2 span{font-size:12px;color:var(--ds-text-muted);margin-left:6px}.jd-stage-head{display:flex;align-items:start;justify-content:space-between;gap:12px}.jd-stage button{font:inherit;font-size:13px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:5px;background:var(--ds-surface-card);color:var(--ds-text);cursor:pointer}.jd-stage .jd-change{margin:8px 0}.jd-office{display:flex;align-items:center;gap:10px;flex-wrap:wrap;border-left:3px solid var(--ds-danger);background:var(--ds-surface-subtle);padding:8px 10px;margin:0 0 10px}.jd-annotation-canvas{position:relative;display:inline-block;max-width:100%}.jd-annotation-canvas img{max-width:100%;cursor:crosshair;user-select:none;border:1px solid var(--ds-border)}.jd-annotation-box{position:absolute;border:2px solid var(--ds-accent);background:color-mix(in srgb,var(--ds-accent) 18%,transparent);pointer-events:none}.jd-annotation-region img{max-width:100%;border:1px solid var(--ds-border)}`;
var docs_client_default = { name: "juscite-docs-client", inject: ["slots"], createDocxEditor, groupAgentChanges, DocsPage, fetchDocxOpen, invalidateDocxBytesCache, updateDocumentFields, renderCopyTemplateDialog, renderTranslationPanel, renderReviewDeliveryPanel, renderPlainLanguageAction, renderCompliancePanel, exportNativePdf, renderPdfOptions, apply(ctx) {
  ctx.effect(() => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  }, void 0, "application");
  ctx.slots.register({ name: "sidebar.pages", key: "docs-writing", id: "docs-writing", scope: "application", keepAlive: true, category: "documents", label: "\u6587\u4E66\u8D77\u8349", order: 20 }, (props) => h(DocsPage, props));
} };

const __plugin=module.exports.default??module.exports;return __plugin;}});
