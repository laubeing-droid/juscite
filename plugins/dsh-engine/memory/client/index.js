window.__ModuleLoader__.load({id:"@juscite/dsh-memory/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/memory/client/memory-client.tsx
var memory_client_exports = {};
__export(memory_client_exports, {
  MemoryLibraryPage: () => MemoryLibraryPage,
  default: () => memory_client_default
});
module.exports = __toCommonJS(memory_client_exports);
var import_react = require("react");
var import_jsx_runtime = require("react/jsx-runtime");
var MEMORY_API = "/v1/dsh/plugin-api/api/juscite-memory";
var CASES_API = "/v1/dsh/plugin-api/api/juscite-cases";
var RUNTIME_DIAGNOSTICS_PATH = "/v1/memory/diagnostics";
var SLOT_DECL = { name: "sidebar.pages", key: "memory-library", id: "memory-library-page", scope: "application", order: 70, label: "\u8BB0\u5FC6\u5E93" };
var HOME_TABS = [
  { key: "personal", label: "\u4E2A\u4EBA", hint: "\u4E2A\u4EBA\u504F\u597D\u4E0E\u5199\u4F5C\u4E60\u60EF\uFF08\u8DE8\u6848\u590D\u7528\uFF09" },
  { key: "case", label: "\u5F53\u524D\u6848\u4EF6", hint: "\u7ED1\u5B9A\u6848\u4EF6\u7684\u80CC\u666F\u4E0E\u4E8B\u5B9E\uFF08\u4EC5\u672C\u6848\u53EC\u56DE\uFF09" },
  { key: "approved-experience", label: "\u5DF2\u6279\u51C6\u7ECF\u9A8C", hint: "\u5BA1\u9605\u7ECF\u9A8C\u5019\u9009\u4E0E\u5DF2\u6279\u51C6\u65B9\u6CD5" },
  { key: "legacy-unassigned", label: "\u5F85\u5F52\u5C5E", hint: "\u65E7\u7248\u5BFC\u5165\u5F85\u5F52\u6848\u6761\u76EE\uFF1A\u539F\u6587\u53EF\u89C1\uFF0C\u4E0D\u53C2\u52A0\u6A21\u578B\u53EC\u56DE" }
];
var EMPTY_DRAFT = { home: "personal", content: "", category: "preference", recallPolicy: "relevant", tags: "", confidence: "1" };
var MEMORY_CATEGORIES = ["profile", "preference", "workflow", "project", "interest", "matter", "other"];
var CAPTURE_SOURCE_LABEL = {
  manual: "\u624B\u52A8\u521B\u5EFA",
  explicit: "\u660E\u786E\u6307\u4EE4",
  confirmed: "\u786E\u8BA4\u540E\u4FDD\u5B58",
  automatic: "\u81EA\u52A8\u4FDD\u5B58",
  legacy: "\u65E7\u7248\u5BFC\u5165"
};
var color = {
  text: "var(--ds-text)",
  muted: "var(--ds-text-muted)",
  faint: "var(--ds-text-faint, var(--ds-text-muted))",
  border: "var(--ds-border)",
  card: "var(--ds-panel)",
  background: "var(--ds-background)",
  accent: "var(--ds-accent)",
  danger: "var(--ds-danger)"
};
var control = { font: "inherit", color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: "7px 10px", minHeight: 34 };
var cardStyle = { border: `1px solid ${color.border}`, borderRadius: 10, padding: 14, marginBottom: 14, background: color.card };
async function runtimeRequest(path, method, body) {
  const send = typeof window !== "undefined" ? window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest : null;
  if (typeof send !== "function") {
    throw new Error("\u8BB0\u5FC6\u5E93\u9875\u9762\uFF1A\u58F3\u6865 runtimeRequest \u4E0D\u5728\u4F4D\uFF08\u9700\u5728\u684C\u9762\u5E94\u7528\u5185\u6253\u5F00\uFF09");
  }
  const response = await send(path, method ?? "GET", body);
  let parsed = null;
  try {
    parsed = response?.body ? JSON.parse(response.body) : null;
  } catch {
    parsed = null;
  }
  if (!response || !response.ok) {
    const error = new Error(String(parsed?.error ?? parsed?.message ?? `\u8BF7\u6C42\u672A\u5B8C\u6210\uFF08HTTP ${response?.status ?? 0}\uFF09`));
    error.code = typeof parsed?.code === "string" ? parsed.code : "";
    throw error;
  }
  return parsed;
}
var memoryApi = (suffix, body) => runtimeRequest(MEMORY_API + suffix, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
async function verifyCaseName(caseId) {
  const detail = await runtimeRequest(`${CASES_API}/workbench/case?id=${encodeURIComponent(caseId)}`);
  const title = String(detail?.case?.title ?? detail?.case?.caseNo ?? "");
  if (!title) throw new Error("\u6848\u4EF6\u5B58\u5728\u4F46\u8BFB\u4E0D\u5230\u6848\u540D\uFF0C\u8BF7\u5148\u8865\u5168\u6848\u4EF6\u6807\u9898");
  return title;
}
function errorCodeOf(error) {
  return error?.code ?? "";
}
function revisionOf(record) {
  return Number(record?.revision ?? 0);
}
function adoptionLabel(record) {
  if (record.sourceActor === "user") return { label: "\u7528\u6237\u9648\u8FF0\uFF08\u5F85\u5F8B\u5E08\u786E\u8BA4\uFF09", byLawyer: false };
  if (record.sourceActor === "model") return { label: "\u6A21\u578B\u8F93\u51FA\uFF08\u5F85\u5F8B\u5E08\u786E\u8BA4\uFF09", byLawyer: false };
  if (record.captureSource === "manual" || record.captureSource === "explicit" || record.captureSource === "confirmed") {
    return { label: `\u5F8B\u5E08\u786E\u8BA4\uFF08${CAPTURE_SOURCE_LABEL[record.captureSource]}\uFF09`, byLawyer: true };
  }
  if (record.captureSource === "automatic") {
    return { label: `\u6A21\u578B\u5019\u9009\uFF08\u8BC4\u5206 ${Math.round((record.confidence ?? 0) * 100)}%\uFF0C\u672A\u7ECF\u5F8B\u5E08\u786E\u8BA4\uFF09`, byLawyer: false };
  }
  return { label: "\u65E7\u7248\u5BFC\u5165\uFF08\u672A\u7ECF\u672C\u8F6E\u5F8B\u5E08\u786E\u8BA4\uFF09", byLawyer: false };
}
function sourceLabel(record) {
  const parts = [];
  if (record.sourceThreadId) parts.push(`thread ${record.sourceThreadId}`);
  if (record.sourceTurnId) parts.push(`turn ${record.sourceTurnId}`);
  if (record.captureSource === "legacy") parts.push("legacy \u5BFC\u5165");
  return parts.length > 0 ? parts.join(" \xB7 ") : "\u672C\u673A\u5F55\u5165";
}
function ExperienceReview({ threadId, inCase }) {
  const [candidates, setCandidates] = (0, import_react.useState)([]);
  const [text, setText] = (0, import_react.useState)("");
  const [kind, setKind] = (0, import_react.useState)("experience");
  const [method, setMethod] = (0, import_react.useState)("chronology");
  const [edit, setEdit] = (0, import_react.useState)(null);
  const [notice, setNotice] = (0, import_react.useState)("");
  const [busy, setBusy] = (0, import_react.useState)(false);
  const suffix = threadId ? "?threadId=" + encodeURIComponent(threadId) : "";
  const refresh = (0, import_react.useCallback)(async () => {
    const page = await memoryApi("/experience/candidates" + suffix);
    setCandidates(page.candidates);
  }, [suffix]);
  (0, import_react.useEffect)(() => {
    setEdit(null);
    setText("");
    void refresh().catch((error) => setNotice(error.message));
  }, [refresh]);
  async function submit(path, payload, completed) {
    setBusy(true);
    setNotice("");
    try {
      await memoryApi(path, payload);
      completed?.();
      await refresh();
    } catch (error) {
      if (errorCodeOf(error) === "memory_revision_conflict") {
        setNotice("\u5019\u9009\u5DF2\u6539\u53D8\u3002\u8BF7\u91CD\u8BFB\u5F53\u524D\u7248\u672C\uFF0C\u539F\u7F16\u8F91\u7A3F\u4ECD\u4FDD\u7559\u3002");
      } else setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  const candidateThread = (candidate) => candidate.caseId ? threadId : void 0;
  const statusLabels = { pending: "\u5F85\u5F8B\u5E08\u5BA1\u9605", approved: "\u5F8B\u5E08\u5DF2\u6279\u51C6", rejected: "\u5F8B\u5E08\u5DF2\u62D2\u7EDD", stale: "\u6765\u6E90\u5DF2\u53D8\u5316", withdrawn: "\u5DF2\u64A4\u56DE" };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { style: cardStyle, "aria-label": "\u7ECF\u9A8C\u5019\u9009", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { children: "\u7ECF\u9A8C\u5019\u9009" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { color: color.muted }, children: "\u683C\u5F0F\u5B66\u4E60\u5DF2\u5173\u95ED\u3002\u987B\u6709\u4EBA\u5DE5\u63D0\u4EA4\u6765\u6E90\u540E\u624D\u80FD\u5F00\u59CB\uFF0C\u4EC5\u7EDF\u8BA1\u767D\u540D\u5355\u683C\u5F0F\u64CD\u4F5C\u3002" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/learning/observe", { action: "clear" }), children: "\u6E05\u7A7A\u89C2\u5BDF\u7F13\u51B2" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
      "\u5019\u9009\u6B63\u6587 ",
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", { style: control, value: text, onChange: (event) => setText(event.target.value) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
      "\u7C7B\u578B ",
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { style: control, value: kind, onChange: (event) => setKind(event.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "experience", children: "\u7ECF\u9A8C" }),
        !inCase && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "preference", children: "\u4E2A\u4EBA\u504F\u597D" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "method", children: "\u65B9\u6CD5" })
      ] })
    ] }),
    kind === "method" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
      "\u9759\u6001\u65B9\u6CD5 ",
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { style: control, value: method, onChange: (event) => setMethod(event.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "chronology", children: "\u6574\u7406\u65F6\u95F4\u7EBF" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "issue-checklist", children: "\u5217\u51FA\u5F85\u6838\u5B9E\u4E89\u70B9" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "citation-review", children: "\u6838\u5BF9\u5F15\u7528" })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busy || !text.trim(), onClick: () => void submit("/experience/candidates", {
      outputId: crypto.randomUUID(),
      outputRevision: 0,
      content: text,
      kind,
      method,
      threadId
    }, () => setText("")), children: "\u6C89\u6DC0\u4E3A\u5019\u9009" }),
    notice && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "status", children: notice }),
    candidates.map((candidate) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("article", { style: cardStyle, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("small", { children: [
        candidate.sourceKind === "format" ? "\u683C\u5F0F\u89C2\u5BDF" : "\u5F8B\u5E08\u9762\u677F\u63D0\u4EA4",
        " \xB7 ",
        candidate.outputId,
        "@",
        candidate.outputRevision,
        " \xB7 ",
        statusLabels[candidate.status]
      ] }),
      candidate.modelSignal && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("small", { children: [
        "\u6A21\u578B\u4FE1\u53F7 \xB7 ",
        candidate.modelSignal.validated === true ? "\u6821\u9A8C\u901A\u8FC7" : candidate.modelSignal.validated === false ? "\u6821\u9A8C\u672A\u901A\u8FC7" : "\u65E0\u6821\u9A8C",
        candidate.modelSignal.score !== null ? " \xB7 " + Math.round(candidate.modelSignal.score * 100) + "%" : ""
      ] }),
      candidate.content && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" }, children: candidate.content }),
      candidate.status === "pending" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => setEdit({ id: candidate.id, revision: candidate.revision, content: candidate.content ?? "" }), children: "\u4FEE\u6539" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/experience/decide", {
          id: candidate.id,
          expectedRevision: candidate.revision,
          action: "reject",
          threadId: candidateThread(candidate)
        }), children: "\u62D2\u7EDD" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/experience/decide", {
          id: candidate.id,
          expectedRevision: candidate.revision,
          action: "approve",
          threadId: candidateThread(candidate),
          redacted: candidate.kind === "method"
        }), children: candidate.kind === "method" ? "\u786E\u8BA4\u8131\u654F\u5E76\u6279\u51C6" : "\u6279\u51C6" })
      ] }),
      edit?.id === candidate.id && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", { "aria-label": "\u4FEE\u6539\u5019\u9009\u6B63\u6587", style: control, value: edit.content, onChange: (event) => setEdit({ ...edit, content: event.target.value }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/experience/decide", {
          id: candidate.id,
          expectedRevision: edit.revision,
          action: "edit",
          content: edit.content,
          threadId: candidateThread(candidate)
        }, () => setEdit(null)), children: "\u4FDD\u5B58\u4FEE\u6539" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void refresh().then(() => setNotice("\u8BF7\u6BD4\u5BF9\u4E0A\u65B9\u5019\u9009\u6B63\u6587\uFF0C\u518D\u786E\u8BA4\u91C7\u7528\u5F53\u524D\u7248\u672C\u7EE7\u7EED\u7F16\u8F91\u3002")).catch((error) => setNotice(error.message)), children: "\u91CD\u8BFB\u5019\u9009" }),
        edit.revision !== candidate.revision && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, onClick: () => setEdit({ ...edit, revision: candidate.revision }), children: "\u6309\u5F53\u524D\u7248\u672C\u4FDD\u7559\u8349\u7A3F" })
      ] }),
      candidate.status === "approved" && candidate.kind === "method" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/experience/publish", {
        id: candidate.id,
        action: candidate.installed ? "uninstall" : "install",
        threadId: candidateThread(candidate)
      }), children: candidate.installed ? "\u5DF2\u5B89\u88C5\u5230\u6280\u80FD\u76EE\u5F55\uFF0C\u64A4\u9500" : "\u5B89\u88C5\u9759\u6001\u65B9\u6CD5" })
    ] }, candidate.id))
  ] });
}
function MemoryLibraryPage({ activeThreadId, onNavigateApplication } = {}) {
  const [homeTab, setHomeTab] = (0, import_react.useState)("personal");
  const [records, setRecords] = (0, import_react.useState)([]);
  const [loading, setLoading] = (0, import_react.useState)(false);
  const [busyId, setBusyId] = (0, import_react.useState)(null);
  const [notice, setNotice] = (0, import_react.useState)(null);
  const [query, setQuery] = (0, import_react.useState)("");
  const [draft, setDraft] = (0, import_react.useState)(null);
  const [conflictHint, setConflictHint] = (0, import_react.useState)(null);
  const [rereadTarget, setRereadTarget] = (0, import_react.useState)(null);
  const [purgeTarget, setPurgeTarget] = (0, import_react.useState)(null);
  const [binding, setBinding] = (0, import_react.useState)({ loaded: false, bound: false, caseId: null, caseName: null, bindingRevision: 0 });
  const [bindCaseId, setBindCaseId] = (0, import_react.useState)("");
  const [auditRows, setAuditRows] = (0, import_react.useState)([]);
  const [auditHistoryCount, setAuditHistoryCount] = (0, import_react.useState)(0);
  const [lastInjectedIds, setLastInjectedIds] = (0, import_react.useState)([]);
  const [assignCaseId, setAssignCaseId] = (0, import_react.useState)("");
  const refreshBinding = (0, import_react.useCallback)(async () => {
    if (!activeThreadId) {
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 });
      return;
    }
    try {
      const state = await memoryApi(`/panel/binding?threadId=${encodeURIComponent(activeThreadId)}`);
      let caseName = null;
      if (state.bound && state.caseId) {
        caseName = await verifyCaseName(String(state.caseId)).catch(() => null);
      }
      setBinding({ loaded: true, bound: Boolean(state.bound), caseId: state.caseId ?? null, caseName, bindingRevision: Number(state.bindingRevision ?? 0) });
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : String(error) });
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 });
    }
  }, [activeThreadId]);
  const refreshAudit = (0, import_react.useCallback)(async () => {
    try {
      const page = await memoryApi("/audit?limit=20");
      setAuditRows(Array.isArray(page.actions) ? page.actions : []);
      setAuditHistoryCount(Array.isArray(page.history) ? page.history.length : 0);
    } catch (error) {
      setNotice({ tone: "error", message: `\u5BA1\u8BA1\u8BFB\u53D6\u672A\u5B8C\u6210\uFF1A${error instanceof Error ? error.message : String(error)}` });
    }
  }, []);
  const refresh = (0, import_react.useCallback)(async () => {
    setLoading(true);
    try {
      if (homeTab === "personal") {
        const page = await memoryApi("/records?includeInactive=1&limit=200");
        setRecords(Array.isArray(page.memories) ? page.memories : []);
      } else if (homeTab === "case") {
        if (!binding.bound || !binding.caseId) {
          setRecords([]);
        } else {
          const page = await memoryApi(`/panel/list?home=case&caseId=${encodeURIComponent(String(binding.caseId))}`);
          setRecords(Array.isArray(page.memories) ? page.memories : []);
        }
      } else {
        const page = await memoryApi(`/panel/list?home=${homeTab}`);
        setRecords(Array.isArray(page.memories) ? page.memories : []);
      }
      setNotice(null);
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setLoading(false);
    }
  }, [binding.bound, binding.caseId, homeTab]);
  (0, import_react.useEffect)(() => {
    void refreshBinding();
  }, [refreshBinding]);
  (0, import_react.useEffect)(() => {
    void refresh();
  }, [refresh]);
  (0, import_react.useEffect)(() => {
    void refreshAudit();
  }, [refreshAudit]);
  (0, import_react.useEffect)(() => {
    runtimeRequest(RUNTIME_DIAGNOSTICS_PATH + (activeThreadId ? "?threadId=" + encodeURIComponent(activeThreadId) : "")).then((page) => setLastInjectedIds(Array.isArray(page?.lastInjectedIds) ? page.lastInjectedIds : [])).catch(() => setLastInjectedIds([]));
  }, [activeThreadId]);
  const runAction = async (payload, memoryId, successMessage) => {
    setBusyId(memoryId);
    setNotice(null);
    try {
      await memoryApi("/audit/action", payload);
      await refresh();
      await refreshAudit();
      setNotice({ tone: "success", message: successMessage });
      return true;
    } catch (error) {
      if (errorCodeOf(error) === "memory_revision_conflict") {
        setConflictHint({ id: memoryId, message: error instanceof Error ? error.message : String(error) });
        setRereadTarget(null);
        setNotice(null);
      } else {
        setNotice({ tone: "error", message: error instanceof Error ? error.message : String(error) });
      }
      return false;
    } finally {
      setBusyId(null);
    }
  };
  const actionPayload = (record, extra) => ({
    traceId: record.id,
    expectedRevision: revisionOf(record),
    home: homeTab === "personal" ? "personal" : homeTab,
    ...homeTab === "case" && binding.caseId ? { caseId: String(binding.caseId) } : {},
    ...extra
  });
  const rereadForConflict = async () => {
    setLoading(true);
    try {
      await refresh();
      const target = conflictHint ? records.find((record) => record.id === conflictHint.id) ?? (homeTab === "personal" ? (await memoryApi("/records?includeInactive=1&limit=200")).memories.find((record) => record.id === conflictHint.id) ?? null : null) : null;
      if (!target) {
        setNotice({ tone: "error", message: "\u672A\u627E\u5230\u8BE5\u8BB0\u5FC6\uFF08\u53EF\u80FD\u5DF2\u88AB\u6C38\u4E45\u5220\u9664\uFF09" });
        return;
      }
      setRereadTarget(target);
    } finally {
      setLoading(false);
    }
  };
  const saveDraft = async () => {
    if (!draft?.content.trim()) {
      setNotice({ tone: "error", message: "\u8BB0\u5FC6\u6B63\u6587\u4E0D\u80FD\u4E3A\u7A7A" });
      return;
    }
    const tags = draft.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
    if (!draft.id) {
      setBusyId("new");
      try {
        await memoryApi("/records", {
          content: draft.content.trim(),
          scope: "user",
          category: draft.category,
          recallPolicy: draft.recallPolicy,
          tags,
          confidence: Number.isFinite(Number(draft.confidence)) ? Math.min(1, Math.max(0, Number(draft.confidence))) : 1,
          captureSource: "manual",
          origin: "manual"
        });
        setDraft(null);
        await refresh();
        await refreshAudit();
        setNotice({ tone: "success", message: "\u8BB0\u5FC6\u5DF2\u4FDD\u5B58\u5230\u4E2A\u4EBA\u533A" });
      } catch (error) {
        setNotice({ tone: "error", message: error instanceof Error ? error.message : String(error) });
      } finally {
        setBusyId(null);
      }
      return;
    }
    const ok = await runAction(actionPayload({ id: draft.id, revision: draft.revision }, {
      action: "update",
      content: draft.content.trim(),
      tags
    }), draft.id, "\u8BB0\u5FC6\u5DF2\u66F4\u6B63");
    if (ok) {
      setDraft(null);
      setConflictHint(null);
      setRereadTarget(null);
    }
  };
  const editRecord = (record) => {
    setDraft({
      id: record.id,
      home: homeTab,
      caseId: homeTab === "case" ? binding.caseId ?? void 0 : void 0,
      content: record.content,
      category: record.category,
      recallPolicy: record.recallPolicy,
      tags: (record.tags ?? []).join(", "),
      confidence: String(record.confidence ?? 1),
      revision: revisionOf(record)
    });
    setConflictHint(null);
    setRereadTarget(null);
  };
  const bindForSession = async () => {
    const caseId = bindCaseId.trim();
    if (!caseId) {
      setNotice({ tone: "error", message: "\u8BF7\u5148\u586B\u5199\u8981\u7ED1\u5B9A\u7684\u6848\u4EF6 ID" });
      return;
    }
    if (!activeThreadId) {
      setNotice({ tone: "error", message: "\u5F53\u524D\u6CA1\u6709\u8FDB\u884C\u4E2D\u7684\u4F1A\u8BDD\u7EBF\u7A0B\uFF0C\u65E0\u6CD5\u7ED1\u5B9A" });
      return;
    }
    setBusyId("bind");
    setNotice(null);
    try {
      const caseName = await verifyCaseName(caseId);
      await memoryApi("/thread/bind", { threadId: activeThreadId, caseId });
      setBinding({ loaded: true, bound: true, caseId, caseName, bindingRevision: 0 });
      setNotice({ tone: "success", message: `\u5DF2\u7ED1\u5B9A\u5F53\u524D\u4F1A\u8BDD\u5230\u300A${caseName}\u300B\uFF1B\u672C\u7EBF\u7A0B\u5C06\u53EC\u56DE\u8BE5\u6848\u80CC\u666F` });
      await refresh();
    } catch (error) {
      setNotice({ tone: "error", message: `\u7ED1\u5B9A\u672A\u5B8C\u6210\uFF1A${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusyId(null);
    }
  };
  const unbindSession = async () => {
    if (!activeThreadId) return;
    setBusyId("bind");
    try {
      await memoryApi("/panel/binding/unbind", { threadId: activeThreadId });
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 });
      setNotice({ tone: "info", message: "\u5DF2\u89E3\u7ED1\uFF1A\u672C\u7EBF\u7A0B\u56DE\u5230\u672A\u7ED1\u5B9A\uFF08\u53EA\u53EC\u56DE\u5DF2\u91C7\u7EB3\u4E2A\u4EBA\u504F\u597D\uFF09" });
      await refresh();
    } catch (error) {
      setNotice({ tone: "error", message: `\u89E3\u7ED1\u672A\u5B8C\u6210\uFF1A${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusyId(null);
    }
  };
  const assignRecord = async (record) => {
    const caseId = assignCaseId.trim();
    if (!caseId) {
      setNotice({ tone: "error", message: "\u8BF7\u5148\u5728\u300C\u5F52\u6848\u76EE\u6807\u6848\u4EF6 ID\u300D\u586B\u5165\u6848\u4EF6 ID" });
      return;
    }
    const ok = await runAction({
      action: "assign-case",
      traceId: record.id,
      expectedRevision: revisionOf(record),
      home: "legacy-unassigned",
      caseId
    }, record.id, `\u5DF2\u5F52\u6848\u5230 ${caseId}\uFF08\u539F\u6761\u76EE\u4FDD\u7559\u6765\u6E90\u6807\u8BB0\uFF09`);
    if (ok) await refreshBinding();
  };
  const visibleRecords = (0, import_react.useMemo)(() => {
    const normalized = query.normalize("NFKC").toLocaleLowerCase().trim();
    if (!normalized) return records;
    return records.filter((record) => `${record.content} ${(record.tags ?? []).join(" ")}`.normalize("NFKC").toLocaleLowerCase().includes(normalized));
  }, [query, records]);
  const activeHint = HOME_TABS.find((tab) => tab.key === homeTab)?.hint ?? "";
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { padding: 16, color: color.text, background: color.background, minHeight: "100%", overflow: "auto" }, "data-memory-library-page": true, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", { style: { margin: "0 0 4px", fontSize: 20, fontWeight: 600 }, children: "\u8BB0\u5FC6\u5E93" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: "0 0 12px", fontSize: 12.5, color: color.muted }, children: "\u4E2A\u4EBA\uFF0F\u5F53\u524D\u6848\u4EF6\uFF0F\u5DF2\u6279\u51C6\u7ECF\u9A8C\u4E09\u4E2A\u4F5C\u7528\u57DF\u5206\u5F00\u4FDD\u5B58\uFF1B\u6BCF\u6761\u663E\u793A\u6765\u6E90\u4E0E\u7248\u672C\uFF0C\u7F16\u8F91\u51B2\u7A81\u65F6\u4FDD\u4F4F\u4F60\u7684\u8349\u7A3F\u3002" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { style: cardStyle, "data-memory-binding": true, "aria-label": "\u4F1A\u8BDD\u7ED1\u5B9A", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { style: { fontSize: 13 }, children: "\u4F1A\u8BDD\u7ED1\u5B9A" }),
        binding.loaded ? binding.bound && binding.caseId ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { role: "status", "data-memory-binding-state": "bound", children: [
          "\u5F53\u524D\u7EBF\u7A0B\u5DF2\u7ED1\u5B9A\uFF1A",
          binding.caseName ? `\u300A${binding.caseName}\u300B` : "",
          "\uFF08",
          binding.caseId,
          "\uFF0C\u7ED1\u5B9A\u7248\u672C ",
          binding.bindingRevision,
          "\uFF09"
        ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { role: "status", "data-memory-binding-state": "unbound", children: "\u672A\u7ED1\u5B9A\uFF1A\u672C\u7EBF\u7A0B\u53EA\u53EC\u56DE\u5DF2\u91C7\u7EB3\u4E2A\u4EBA\u504F\u597D\uFF0C\u6848\u4EF6\u80CC\u666F\u4E0D\u5728\u53EC\u56DE\u8303\u56F4" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { color: color.muted }, children: "\u8BFB\u53D6\u7ED1\u5B9A\u72B6\u6001\u4E2D\u2026" }),
        binding.bound && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busyId === "bind", onClick: () => void unbindSession(), "data-memory-unbind": true, children: "\u89E3\u7ED1" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "input",
          {
            "aria-label": "\u7ED1\u5B9A\u6848\u4EF6 ID",
            placeholder: "\u6848\u4EF6 ID\uFF08\u6848\u4EF6\u9875\u300C\u7528\u4E8E\u672C\u4F1A\u8BDD\u300D\u6216\u4ECE\u6848\u4EF6\u5217\u8868\u590D\u5236\uFF09",
            value: bindCaseId,
            onChange: (event) => setBindCaseId(event.target.value),
            style: { ...control, flex: "1 1 260px" }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busyId === "bind", onClick: () => void bindForSession(), "data-memory-bind": true, children: "\u7528\u4E8E\u672C\u4F1A\u8BDD" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: "8px 0 0", fontSize: 12, color: color.muted }, children: "\u7ED1\u5B9A\u524D\u4F1A\u5148\u6838\u9A8C\u6848\u4EF6\u5E76\u5C55\u793A\u6848\u540D\uFF1B\u7ED1\u5B9A\u5931\u8D25\u4E0D\u6539\u53D8\u73B0\u6709\u7ED1\u5B9A\u3002" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { role: "tablist", "aria-label": "\u8BB0\u5FC6\u4F5C\u7528\u57DF", style: { display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }, children: HOME_TABS.map((tab) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "button",
      {
        type: "button",
        role: "tab",
        "aria-selected": homeTab === tab.key,
        onClick: () => {
          setHomeTab(tab.key);
          setDraft(null);
          setConflictHint(null);
          setRereadTarget(null);
        },
        style: {
          ...control,
          ...homeTab === tab.key ? { background: color.accent, color: "var(--ds-accent-foreground)", borderColor: color.accent } : {}
        },
        "data-memory-tab": tab.key,
        children: tab.label
      },
      tab.key
    )) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: "0 0 12px", fontSize: 12, color: color.muted }, children: activeHint }),
    homeTab === "legacy-unassigned" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { style: { ...cardStyle, borderColor: color.danger }, "aria-label": "\u5F85\u5F52\u5C5E\u8BF4\u660E", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: 0, fontSize: 12.5, color: color.muted }, children: "\u5F85\u5F52\u5C5E\u533A\u539F\u6587\u53EF\u89C1\uFF0C\u4F46\u4E0D\u53C2\u52A0\u6A21\u578B\u53EC\u56DE\uFF1B\u5F52\u6848\u524D\u8BF7\u586B\u76EE\u6807\u6848\u4EF6 ID\uFF08\u670D\u52A1\u7AEF\u4F1A\u518D\u6B21\u6838\u9A8C\u6848\u4EF6\u5B58\u5728\uFF09\u3002" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "input",
        {
          "aria-label": "\u5F52\u6848\u76EE\u6807\u6848\u4EF6 ID",
          placeholder: "\u5F52\u6848\u76EE\u6807\u6848\u4EF6 ID",
          value: assignCaseId,
          onChange: (event) => setAssignCaseId(event.target.value),
          style: { ...control, marginTop: 8, flex: "1 1 260px" }
        }
      )
    ] }),
    homeTab === "approved-experience" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ExperienceReview, { threadId: activeThreadId, inCase: binding.bound }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { style: cardStyle, "aria-label": "\u8BB0\u5FC6\u5217\u8868", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "input",
          {
            "aria-label": "\u641C\u7D22\u8BB0\u5FC6",
            placeholder: "\u641C\u7D22\u6B63\u6587\u4E0E\u6807\u7B7E",
            value: query,
            onChange: (event) => setQuery(event.target.value),
            style: { ...control, flex: "1 1 220px" }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, onClick: () => void refresh(), disabled: loading, children: "\u5237\u65B0" }),
        homeTab === "personal" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, onClick: () => {
          setDraft({ ...EMPTY_DRAFT });
          setConflictHint(null);
          setRereadTarget(null);
        }, children: "\u65B0\u5EFA\u8BB0\u5FC6" })
      ] }),
      notice && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { role: notice.tone === "error" ? "alert" : "status", style: { color: notice.tone === "error" ? color.danger : color.muted, marginBottom: 10 }, children: notice.message }),
      conflictHint && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { border: `1px solid ${color.danger}`, borderRadius: 8, padding: 10, marginBottom: 10 }, "data-memory-conflict-notice": true, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { style: { margin: 0, color: color.danger, fontSize: 12.5 }, children: [
          "\u5DF2\u6709\u65B0\u7248\u672C\uFF1A",
          conflictHint.message
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", gap: 8, marginTop: 8 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, onClick: () => void rereadForConflict(), disabled: loading, "data-memory-reread": true, children: "\u91CD\u8BFB\u590D\u6838" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: 12, color: color.muted, alignSelf: "center" }, children: "\u4F60\u7684\u8349\u7A3F\u5DF2\u539F\u6837\u4FDD\u7559\uFF1B\u786E\u8BA4\u8986\u76D6\u524D\u4E0D\u4F1A\u63D0\u4EA4\u3002" })
        ] }),
        rereadTarget && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { marginTop: 8, borderTop: `1px solid ${color.border}`, paddingTop: 8 }, "data-memory-reread-target": true, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { style: { margin: 0, fontSize: 12.5 }, children: [
            "\u65B0\u7248\u672C\uFF08v",
            revisionOf(rereadTarget),
            "\uFF0C",
            new Date(rereadTarget.updatedAt).toLocaleString(),
            "\uFF09\uFF1A"
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: "4px 0", whiteSpace: "pre-wrap" }, children: rereadTarget.content }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", gap: 8 }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, onClick: () => editRecord(rereadTarget), children: "\u91C7\u7528\u65B0\u7248\u672C\u8986\u76D6\u8349\u7A3F" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, onClick: () => setRereadTarget(null), children: "\u4FDD\u7559\u6211\u7684\u8349\u7A3F" })
          ] })
        ] })
      ] }),
      loading && records.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { color: color.muted }, children: "\u8BFB\u53D6\u4E2D\u2026" }) : visibleRecords.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { color: color.muted }, children: homeTab === "case" && !binding.bound ? "\u5F53\u524D\u7EBF\u7A0B\u672A\u7ED1\u5B9A\u6848\u4EF6\uFF1B\u7ED1\u5B9A\u540E\u6B64\u5904\u663E\u793A\u672C\u6848\u80CC\u666F\u8BB0\u5FC6\u3002" : "\u6B64\u4F5C\u7528\u57DF\u6682\u65E0\u8BB0\u5FC6\u6761\u76EE\u3002" }) : visibleRecords.map((record) => {
        const adoption = adoptionLabel(record);
        const tombstone = Boolean(record.deletedAt);
        const disabled = Boolean(record.disabledAt);
        return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("article", { style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: "10px 12px", marginBottom: 8 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13.5, lineHeight: 1.6 }, children: record.content }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { marginTop: 6, display: "flex", flexWrap: "wrap", gap: 8, fontSize: 11, color: color.faint }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: adoption.label }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
              "\u6765\u6E90\uFF1A",
              sourceLabel(record)
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { fontFamily: "monospace" }, "data-memory-revision": true, children: [
              "v",
              revisionOf(record)
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: CAPTURE_SOURCE_LABEL[record.captureSource] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: new Date(record.updatedAt).toLocaleString() }),
            tombstone && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "\u5DF2\u5220\u9664\uFF08\u56DE\u6536\u7AD9\uFF09" }),
            !tombstone && disabled && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "\u5DF2\u9759\u9ED8\uFF08\u4ECD\u53EF\u7BA1\u7406\uFF0C\u4E0D\u6CE8\u5165\uFF09" }),
            homeTab === "legacy-unassigned" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "\u4E0D\u53C2\u52A0\u6A21\u578B\u53EC\u56DE" })
          ] }),
          (record.tags ?? []).length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { marginTop: 6, display: "flex", flexWrap: "wrap", gap: 4 }, children: (record.tags ?? []).map((tag) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { borderRadius: 999, background: "var(--ds-subtle, transparent)", border: `1px solid ${color.border}`, padding: "1px 8px", fontSize: 10.5, color: color.muted }, children: tag }, tag)) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { marginTop: 8, display: "flex", flexWrap: "wrap", gap: 6 }, children: [
            !tombstone && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busyId === record.id, onClick: () => editRecord(record), children: "\u7F16\u8F91" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "button",
                {
                  type: "button",
                  style: control,
                  disabled: busyId === record.id,
                  onClick: () => void runAction(actionPayload(record, { action: disabled ? "restore" : "disable" }), record.id, disabled ? "\u5DF2\u6062\u590D\uFF08\u7248\u672C +1\uFF09" : "\u5DF2\u9759\u9ED8\uFF08\u7248\u672C +1\uFF09"),
                  children: disabled ? "\u6062\u590D" : "\u9759\u9ED8"
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "button",
                {
                  type: "button",
                  style: control,
                  disabled: busyId === record.id,
                  onClick: () => void runAction(actionPayload(record, { action: "delete" }), record.id, "\u5DF2\u79FB\u5165\u56DE\u6536\u7AD9\uFF08\u53EF\u6062\u590D\uFF09"),
                  children: "\u5220\u9664"
                }
              )
            ] }),
            tombstone && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "button",
                {
                  type: "button",
                  style: control,
                  disabled: busyId === record.id,
                  onClick: () => void runAction(actionPayload(record, { action: "restore" }), record.id, "\u5DF2\u6062\u590D\uFF08\u7248\u672C +1\uFF09"),
                  children: "\u6062\u590D"
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: { ...control, color: color.danger }, onClick: () => setPurgeTarget(record), children: "\u5F7B\u5E95\u5220\u9664" })
            ] }),
            homeTab === "legacy-unassigned" && !tombstone && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, disabled: busyId === record.id, onClick: () => void assignRecord(record), "data-memory-assign": true, children: "\u5F52\u6848" })
          ] })
        ] }, record.id);
      })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { style: cardStyle, "aria-label": "\u8BB0\u5FC6\u5BA1\u8BA1", "data-memory-audit": true, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { style: { margin: "0 0 6px", fontSize: 14 }, children: "\u6700\u8FD1\u4FEE\u6539\uFF0F\u6062\u590D\u5BA1\u8BA1\uFF08\u52A8\u4F5C\xB7ID\xB7\u7248\u672C\uFF0C\u4E0D\u542B\u6B63\u6587\uFF09" }),
      auditRows.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: 0, color: color.muted, fontSize: 12.5 }, children: "\u6682\u65E0\u5BA1\u8BA1\u8BB0\u5F55\uFF08\u7F16\u8F91/\u9759\u9ED8/\u6062\u590D/\u5220\u9664/\u5F52\u6848\u540E\u5728\u6B64\u7559\u75D5\uFF09\u3002" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: 12 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tr", { children: ["\u65F6\u95F4", "\u52A8\u4F5C", "\u8BB0\u5FC6 ID", "\u7248\u672C", "\u64CD\u4F5C\u8005"].map((label) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: { textAlign: "left", padding: "6px 8px", borderBottom: `1px solid ${color.border}`, color: color.muted, fontWeight: 500 }, children: label }, label)) }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tbody", { children: auditRows.map((row) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}` }, children: new Date(row.ts).toLocaleString() }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}` }, children: [
            row.kind,
            row.detail?.action ? `\uFF08${row.detail.action}\uFF09` : ""
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}`, fontFamily: "monospace" }, children: row.target }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}` }, children: row.detail?.revision ?? "" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}` }, children: row.actor })
        ] }, String(row.id ?? row.ts))) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { style: { margin: "8px 0 0", fontSize: 12, color: color.muted }, children: [
        "\u5386\u53F2\u7248\u672C\u526F\u672C\u7D22\u5F15 ",
        auditHistoryCount,
        " \u6761\uFF08kv juscite.memory.history.*\uFF1B\u65E7\u6B63\u6587\u53EA\u5728\u663E\u5F0F\u56DE\u8BFB\u65F6\u4F7F\u7528\uFF0C\u5BA1\u8BA1\u533A\u4E0D\u663E\u793A\uFF09\u3002"
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { style: cardStyle, "aria-label": "\u672C\u8F6E\u5B9E\u9645\u5F15\u7528", "data-memory-last-injected": true, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { style: { margin: "0 0 6px", fontSize: 14 }, children: "\u672C\u8F6E\u5B9E\u9645\u5F15\u7528" }),
      lastInjectedIds.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: 0, color: color.muted, fontSize: 12.5 }, children: "\u672C\u8F6E\u6CA1\u6709\u6CE8\u5165\u8BB0\u5FC6\uFF08\u6216\u521A\u5207\u6362\u4F1A\u8BDD\uFF09\u3002" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: 0, fontSize: 12.5, fontFamily: "monospace" }, children: lastInjectedIds.join(" \xB7 ") })
    ] }),
    draft && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { role: "dialog", "aria-label": draft.id ? "\u7F16\u8F91\u8BB0\u5FC6" : "\u65B0\u5EFA\u8BB0\u5FC6", style: { position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", display: "grid", placeItems: "center", zIndex: 60 }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { ...cardStyle, width: "min(680px, 92vw)", maxHeight: "86vh", overflow: "auto", marginBottom: 0 }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { style: { margin: "0 0 10px", fontSize: 16 }, children: draft.id ? `\u7F16\u8F91\u8BB0\u5FC6\uFF08v${draft.revision ?? 0}\uFF09` : "\u65B0\u5EFA\u8BB0\u5FC6\uFF08\u4E2A\u4EBA\u533A\uFF09" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "textarea",
        {
          "aria-label": "\u8BB0\u5FC6\u6B63\u6587",
          value: draft.content,
          onChange: (event) => setDraft({ ...draft, content: event.target.value }),
          maxLength: 1e4,
          required: true,
          style: { ...control, minHeight: 120, width: "100%" }
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10, marginTop: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "grid", gap: 4, fontSize: 12.5 }, children: [
          "\u5206\u7C7B",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { "aria-label": "\u5206\u7C7B", value: draft.category, onChange: (event) => setDraft({ ...draft, category: event.target.value }), style: control, children: MEMORY_CATEGORIES.map((value) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value, children: value }, value)) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "grid", gap: 4, fontSize: 12.5 }, children: [
          "\u53EC\u56DE\u7B56\u7565",
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { "aria-label": "\u53EC\u56DE\u7B56\u7565", value: draft.recallPolicy, onChange: (event) => setDraft({ ...draft, recallPolicy: event.target.value }), style: control, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "relevant", children: "\u76F8\u5173\u65F6\u6CE8\u5165" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "always", children: "\u603B\u662F\u6CE8\u5165" })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "grid", gap: 4, fontSize: 12.5 }, children: [
          "\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { "aria-label": "\u6807\u7B7E", value: draft.tags, onChange: (event) => setDraft({ ...draft, tags: event.target.value }), style: control })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "grid", gap: 4, fontSize: 12.5 }, children: [
          "\u6A21\u578B\u8BC4\u5206\uFF080\u20131\uFF0C\u4E0D\u7B49\u4E8E\u5F8B\u5E08\u786E\u8BA4\uFF09",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { "aria-label": "\u6A21\u578B\u8BC4\u5206", type: "number", min: 0, max: 1, step: 0.05, value: draft.confidence, onChange: (event) => setDraft({ ...draft, confidence: event.target.value }), style: control })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { fontSize: 12, color: color.muted, marginTop: 8 }, children: "\u542B\u5BC6\u7801\u3001\u5BC6\u94A5\u3001\u9A8C\u8BC1\u7801\u7B49\u51ED\u636E\u6837\u5F0F\u7684\u6B63\u6587\u4F1A\u88AB\u62D2\u7EDD\uFF1B\u624B\u673A\u53F7\u7B49\u654F\u611F\u6807\u8BC6\u4EC5\u663E\u5F0F\u786E\u8BA4\u6765\u6E90\u53EF\u4FDD\u5B58\u3002" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", gap: 8, marginTop: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, onClick: () => {
          setDraft(null);
          setConflictHint(null);
          setRereadTarget(null);
        }, children: "\u53D6\u6D88" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            style: { ...control, background: color.accent, color: "var(--ds-accent-foreground)", borderColor: color.accent },
            disabled: busyId !== null,
            onClick: () => void saveDraft(),
            "data-memory-save-draft": true,
            children: busyId ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58"
          }
        )
      ] }),
      conflictHint && draft.id === conflictHint.id && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: "8px 0 0", color: color.danger, fontSize: 12.5 }, children: "\u5DF2\u6709\u65B0\u7248\u672C\uFF1A\u8349\u7A3F\u4FDD\u7559\u4E2D\uFF0C\u8BF7\u70B9\u5217\u8868\u4E0A\u65B9\u300C\u91CD\u8BFB\u590D\u6838\u300D\u5BF9\u7167\u65B0\u7248\u672C\u3002" })
    ] }) }),
    purgeTarget && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { role: "dialog", "aria-label": "\u5F7B\u5E95\u5220\u9664\u786E\u8BA4", style: { position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", display: "grid", placeItems: "center", zIndex: 60 }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { ...cardStyle, width: "min(520px, 92vw)", marginBottom: 0 }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { style: { margin: "0 0 8px", fontSize: 16 }, children: "\u5F7B\u5E95\u5220\u9664\uFF08\u4E0D\u53EF\u6062\u590D\uFF09" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: 0, whiteSpace: "pre-wrap", fontSize: 13 }, children: purgeTarget.content }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", gap: 8, marginTop: 12 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: control, onClick: () => setPurgeTarget(null), children: "\u53D6\u6D88" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            style: { ...control, color: color.danger },
            disabled: busyId !== null,
            onClick: () => {
              const target = purgeTarget;
              setPurgeTarget(null);
              void runAction(actionPayload(target, { action: "purge" }), target.id, "\u5DF2\u5F7B\u5E95\u5220\u9664");
            },
            children: "\u5F7B\u5E95\u5220\u9664"
          }
        )
      ] })
    ] }) })
  ] });
}
var memory_client_default = {
  name: "@juscite/dsh-memory/client",
  inject: ["slots"],
  apply(ctx) {
    ctx.effect(() => ctx.slots.register(SLOT_DECL, (ownerProps) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      MemoryLibraryPage,
      {
        activeThreadId: ownerProps?.activeThreadId,
        onNavigateApplication: ownerProps?.onNavigateApplication
      }
    )));
  }
};

const __plugin=module.exports.default??module.exports;return __plugin;}});
