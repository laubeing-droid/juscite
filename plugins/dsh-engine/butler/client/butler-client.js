window.__ModuleLoader__.load({id:"@juscite/dsh-butler/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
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
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// plugins/dsh-engine/butler/client/butler-client-source.js
var butler_client_source_exports = {};
__export(butler_client_source_exports, {
  default: () => butler_client_source_default
});
module.exports = __toCommonJS(butler_client_source_exports);
var import_react4 = __toESM(require("react"), 1);

// plugins/dsh-engine/butler/client/maintenance-panel.js
var import_react2 = __toESM(require("react"), 1);

// plugins/dsh-engine/butler/client/client-shared.js
var import_react = __toESM(require("react"), 1);
var h = import_react.default.createElement;
var BUTLER_API_BASE = "/v1/dsh/plugin-api/api/juscite-butler";
var NOTICE_LABELS = {
  todo: "\u5F85\u529E",
  deadline: "\u671F\u9650",
  hearing: "\u5F00\u5EAD",
  intake: "\u6750\u6599",
  lead: "\u6848\u6E90",
  advance: "\u57AB\u4ED8\u6B3E",
  mail: "\u90AE\u4EF6",
  doc_share: "\u6587\u4E66\u5206\u4EAB",
  comment: "\u8BC4\u8BBA",
  review_pending: "\u5F85\u590D\u6838",
  status_change: "\u72B6\u6001\u6539\u53D8",
  batch_done: "\u6279\u6B21\u5B8C\u6210",
  batch_failed: "\u6279\u6B21\u5931\u8D25",
  renewal_brief: "\u7EED\u671F\u7B80\u62A5"
};
var NOTICE_SYMBOLS = {
  todo: "\u5F85",
  deadline: "\u671F",
  hearing: "\u5EAD",
  intake: "\u6750",
  lead: "\u6E90",
  advance: "\u57AB",
  mail: "\u90AE",
  doc_share: "\u4EAB",
  comment: "\u8BC4",
  review_pending: "\u6838",
  status_change: "\u53D8",
  batch_done: "\u6210",
  batch_failed: "\u8D25",
  renewal_brief: "\u7EED"
};
var button = (text, onClick, extra = {}) => h("button", { type: "button", className: "juscite-notice-button", onClick, ...extra }, text);
async function butlerRequest(path, body, { external = false, authMsg = "\u8BF7\u5148\u767B\u5F55\u8D26\u6237\u4E0E\u5B89\u5168\uFF0C\u7136\u540E\u91CD\u8BD5", fallbackMsg = "\u64CD\u4F5C\u672A\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5", parseMsg = "\u670D\u52A1\u54CD\u5E94\u6682\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5", preferDsGui = false } = {}) {
  const call = preferDsGui ? window.dsGui?.runtimeRequest || window.jusciteRuntimeRequest : window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest;
  if (typeof call !== "function") throw new Error("\u754C\u9762\u8FD0\u884C\u901A\u9053\u6682\u4E0D\u53EF\u7528");
  const response = await call(external ? path : BUTLER_API_BASE + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  let value;
  try {
    value = JSON.parse(response.body || "{}");
  } catch {
    throw new Error(parseMsg);
  }
  if (!response.ok) {
    const msg = typeof value.error === "string" ? value.error : value.message || value.error?.message || fallbackMsg;
    throw new Error(response.status === 401 ? authMsg : msg);
  }
  return value;
}

// plugins/dsh-engine/butler/client/maintenance-panel.js
var { useState, useEffect, useCallback } = import_react2.default;
var BUCKET_LABELS = { "0-13": "0\u201313 \u5929\uFF08\u5373\u65F6\uFF09", "14-44": "14\u201344 \u5929", "45-89": "45\u201389 \u5929" };
var TASK_STATE_LABELS = { idle: "\u5F85\u673A", stopped: "\u5DF2\u505C\u6B62", running: "\u8FD0\u884C\u4E2D", ok: "\u6210\u529F", blocked: "blocked\uFF08\u6743\u9650/\u63A5\u53E3\u4E0D\u53EF\u7528\uFF09", failed: "\u5931\u8D25" };
var DEFAULT_CHANNELS = [{ id: "inApp", label: "\u5E94\u7528\u5185", configured: true }, { id: "desktop", label: "\u684C\u9762", configured: true }, { id: "email", label: "\u90AE\u4EF6", configured: false }];
var formatTime = (value) => {
  if (value === null || value === void 0) return "\u2014";
  try {
    return new Date(Number(value)).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return String(value);
  }
};
function MaintTasksSection({ tasks, preview, busy, onToggle, onPreview, onClean }) {
  return h(
    "section",
    { "data-butler-maint-tasks": "", "aria-label": "\u4E03\u7C7B\u7EF4\u62A4\u4EFB\u52A1" },
    h("h3", null, "\u7EF4\u62A4\u4EFB\u52A1\uFF08\u4E03\u7C7B\uFF0C\u72EC\u7ACB\u5468\u671F\u4E0E\u542F\u505C\uFF09"),
    tasks.length === 0 ? h("p", { className: "juscite-task-empty" }, "\u6B63\u5728\u8BFB\u53D6\u7EF4\u62A4\u4EFB\u52A1\u2026") : h("ul", { className: "juscite-maint-list" }, tasks.map((task) => {
      const pv = preview[task.task_id];
      const actions = [h("button", { key: "toggle", type: "button", className: "juscite-notice-button", disabled: busy, onClick: () => void onToggle(task) }, task.enabled === true ? "\u505C\u7528" : "\u542F\u7528")];
      if (task.kind === "cleanup") {
        actions.push(h("button", { key: "preview", type: "button", className: "juscite-notice-button", disabled: busy, "data-preview-cleanup": task.task_id, onClick: () => void onPreview(task) }, "\u9884\u89C8\u6570\u91CF"));
        if (pv?.status === "ready") actions.push(h("button", { key: "clean", type: "button", className: "juscite-notice-button", disabled: busy, "data-execute-cleanup": task.task_id, onClick: () => void onClean(task) }, "\u542F\u7528\u6E05\u7406"));
      }
      return h(
        "li",
        { key: task.task_id, "data-maint-task": task.task_id, "data-task-enabled": String(task.enabled === true), "data-task-timer": String(task.timer === true) },
        h("strong", null, task.label || task.task_id),
        h("span", { className: "juscite-maint-meta" }, `\u5468\u671F ${Math.round((task.interval_ms || 0) / 1e3)} \u79D2 \xB7 \u72B6\u6001 ${TASK_STATE_LABELS[task.status] || task.status || "\u2014"} \xB7 \u6700\u8FD1\u8FD0\u884C ${formatTime(task.last_finished)} \xB7 \u6700\u540E\u9519\u8BEF ${task.last_error || "\u65E0"}`),
        h("div", { className: "juscite-task-actions" }, actions),
        pv ? h("p", { role: "status", "data-cleanup-preview": task.task_id }, pv.status === "ready" ? `\u9884\u89C8\u6570\u91CF\uFF1A\u5019\u9009 ${pv.counts.candidates} \xB7 \u53EF\u6E05 ${pv.counts.removable} \xB7 \u4FDD\u7559\u53D7\u4FDD\u62A4 ${pv.counts.protected}\uFF08\u9884\u89C8\u4E0D\u8DE8\u8FDB\u7A0B\u4FDD\u5B58\uFF0C\u91CD\u542F\u540E\u9700\u91CD\u65B0\u9884\u89C8\uFF09` : `\u6E05\u7406\u4E0D\u53EF\u7528\uFF08${pv.status}\uFF09\uFF1A${pv.reason || "\u7F3A\u6388\u6743 owner \u6216\u8EAB\u4EFD\u4E0D\u53EF\u7528"}`) : null
      );
    }))
  );
}
function NotificationPrefsSection({ catalog, prefs, busy, onSetPref }) {
  const channels = catalog?.channels || DEFAULT_CHANNELS;
  const prefOf = (kind, channel) => prefs.find((row) => row.kind === kind && row.channel === channel);
  return h(
    "section",
    { "data-butler-notification-prefs": "", "aria-label": "\u901A\u77E5\u504F\u597D" },
    h("h3", null, "\u901A\u77E5\u504F\u597D ", h("span", { className: "juscite-maint-badge", "data-pref-scope": "personal" }, "\u4E2A\u4EBA\u4F5C\u7528\u57DF")),
    h("p", null, "\u6309\u4E8B\u4EF6\u4E0E\u901A\u9053\u5F00\u5173\uFF1B\u504F\u597D\u53EA\u5F71\u54CD\u5F53\u524D\u672C\u673A\u8EAB\u4EFD\uFF1B\u7EC4\u7EC7\u7EA7\u8BBE\u7F6E\u4E0D\u5192\u5145\u4E2A\u4EBA\uFF1B\u90AE\u4EF6\u901A\u9053\u672A\u914D\u7F6E\u3002"),
    h("div", { className: "juscite-maint-prefs" }, (catalog?.kinds || []).map((entry) => h(
      "div",
      { key: entry.kind, "data-pref-kind": entry.kind, className: "juscite-maint-pref-row" },
      h("span", { key: "label" }, NOTICE_LABELS[entry.kind] || entry.label || entry.kind),
      channels.map((ch) => ch.configured === false ? h("span", { key: ch.id, className: "juscite-maint-muted", "data-pref-unconfigured": ch.id }, `${ch.label}\uFF1A\u672A\u914D\u7F6E`) : h(
        "label",
        { key: ch.id, className: "juscite-maint-check" },
        h("input", { type: "checkbox", checked: prefOf(entry.kind, ch.id)?.enabled !== false, disabled: busy, "data-pref-toggle": entry.kind + ":" + ch.id, onChange: (e) => void onSetPref(entry.kind, ch.id, e.target.checked) }),
        ch.label
      ))
    )))
  );
}
function RenewalBriefBody({ brief }) {
  if (!brief) return h("p", { className: "juscite-task-empty" }, "\u6B63\u5728\u8BFB\u53D6\u7EED\u671F\u7B80\u62A5\u2026");
  if (brief.status !== "ok") {
    return h("p", { role: "alert", "data-renewal-status": brief.status }, `${brief.status === "unauthorized" ? "\u672A\u6388\u6743\u8BFB\u53D6\u7EED\u671F\u53F0\u8D26" : "\u7EED\u671F\u53F0\u8D26\u8BFB\u53D6\u5931\u8D25"}\uFF1A${brief.error || brief.status}\uFF08\u4E0D\u662F\u5168\u6E05\uFF0C\u4E0D\u63A8\u8FDB\uFF09`);
  }
  const openAnchor = (item) => {
    if (typeof window !== "undefined") window.dispatchEvent(new window.CustomEvent("juscite-open-anchor", { detail: { anchor: item.anchor, caseId: item.caseId, taskId: item.taskId } }));
  };
  return h(
    import_react2.default.Fragment,
    null,
    brief.stale ? h("p", { role: "status", "data-renewal-stale": "true", className: "juscite-task-error" }, `\u6570\u636E\u8FC7\u65E7\uFF1A\u6700\u8FD1\u540C\u6B65\u8D85\u8FC7 ${brief.staleDays || 30} \u5929\uFF0C\u4E0D\u663E\u793A\u5168\u6E05\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u53F0\u8D26\u3002`) : null,
    brief.allClear ? h("p", { role: "status", "data-renewal-all-clear": "true", className: "juscite-task-notice" }, "\u5168\u6E05\uFF1A\u5DF2\u6210\u529F\u8BFB\u53D6\u7EED\u671F\u53F0\u8D26\uFF0C\u5F53\u524D\u65E0\u5F85\u7EED\u671F\u4E8B\u9879\u3002") : null,
    brief.missingDate?.length ? h("p", { "data-renewal-missing-date": String(brief.missingDate.length) }, `\u7F3A\u65E5\u671F\u5355\u5217\uFF1A${brief.missingDate.map((i) => i.contract || i.id).join("\u3001")}`) : null,
    brief.overdue?.length ? h("p", { "data-renewal-overdue": String(brief.overdue.length) }, `\u5DF2\u8FC7\u53D6\u6D88/\u5230\u671F\u65E5\uFF1A${brief.overdue.map((i) => `${i.contract}(${i.cancelBy})`).join("\u3001")}`) : null,
    ["0-13", "14-44", "45-89"].map((id) => h(
      "div",
      { key: id, "data-bucket": id, className: "juscite-maint-bucket" },
      h("h4", null, `${BUCKET_LABELS[id]} \xB7 ${brief.buckets?.[id]?.length || 0} \u9879`),
      (brief.buckets?.[id] || []).length === 0 ? h("p", { className: "juscite-maint-muted" }, "\u65E0") : h("ul", null, brief.buckets[id].map((item) => h(
        "li",
        { key: item.id, "data-renewal-item": item.id },
        `${item.contract} \xB7 cancel-by ${item.cancelBy} \xB7 ${item.daysUntil} \u5929 \xB7 \u8D1F\u8D23\u4EBA ${item.owner || "\u672A\u586B"} \xB7 \u951A\u70B9 ${item.anchor}`,
        h("button", { type: "button", className: "juscite-notice-button", "data-open-anchor": item.anchor, onClick: () => openAnchor(item) }, "\u6253\u5F00\u7B7E\u7F72\u539F\u4EF6")
      )))
    ))
  );
}
function PatrolReportBody({ caseId, report, launchDays, busy, onLaunchDays, onSaveLaunchDays }) {
  if (!caseId) return h("p", { className: "juscite-task-hint" }, "\u8BF7\u4ECE\u6848\u4EF6\u9875\u6253\u5F00\u4EE5\u67E5\u770B\u8BE5\u6848 VDR \u5DEE\u91CF\u6458\u8981\u3002");
  if (!report) return h("p", { className: "juscite-task-empty" }, "\u6B63\u5728\u8BFB\u53D6\u5DE1\u68C0\u62A5\u544A\u2026");
  if (report.ok === false) return h("p", { role: "alert", "data-patrol-status": "error" }, `\u5DE1\u68C0\u62A5\u544A\u4E0D\u53EF\u7528\uFF1A${report.error || "\u8BFB\u53D6\u5931\u8D25"}`);
  const vdr = report.vdr || {};
  return h(
    "div",
    { "data-butler-patrol-report": "", "data-vdr-status": vdr.status || "" },
    h("p", { "data-vdr-summary": vdr.status || "" }, vdr.status === "ok" ? `VDR \u672C\u5730\u6E05\u5355\uFF1A\u6C34\u4F4D ${vdr.scanId} \xB7 \u65B0\u589E ${vdr.newCount} \u9879\uFF08\u9AD8\u4F18 ${vdr.highPriorityCount}\uFF0C\u5230\u671F ${vdr.due?.length || 0}\uFF09\xB7 \u5206\u7C7B ${JSON.stringify(vdr.categories || {})}` : `VDR \u672C\u5730\u6E05\u5355\uFF1A${vdr.status || "\u4E0D\u53EF\u7528"} \xB7 ${vdr.reason || "\u7F3A\u6388\u6743\u6216\u6765\u6E90\uFF0C\u4E0D\u63A8\u8FDB\u6C34\u4F4D\u3001\u4E0D\u4F2A\u79F0\u5168\u6E05"}`),
    h("p", { "data-skills-summary": report.skills?.status || "" }, report.skills?.status === "ok" ? `\u6280\u80FD\u76EE\u5F55\uFF08\u4EC5\u672C\u5730\u6BD4\u8F83\uFF0C\u4E0D\u8054\u7F51\uFF09\uFF1A\u5DF2\u88C5 ${report.skills.installed} \xB7 \u53EF\u88C5 ${report.skills.installable} \xB7 \u672A\u81EA\u52A8\u66F4\u65B0` : `\u6280\u80FD\u76EE\u5F55\uFF1A${report.skills?.status || "\u4E0D\u53EF\u7528"}`),
    h("p", { "data-special-review": String(report.specialReview?.stats?.exceptions ?? 0) }, `\u4E13\u9879\u590D\u76D8\uFF1A\u5386\u53F2 ${report.specialReview?.stats?.total ?? 0} \u6761\uFF0C\u4E00\u6B21\u6027\u4F8B\u5916 ${report.specialReview?.stats?.exceptions ?? 0} \u6761\uFF08\u6392\u9664\u51FA\u7EDF\u8BA1\uFF09\uFF0C\u8BA1\u5165\u7EDF\u8BA1 ${report.specialReview?.stats?.counted ?? 0} \u6761`),
    h("p", { "data-employment-status": report.employment?.status || "" }, report.employment?.status === "not_configured" ? "\u96C7\u4F63\u6838\u5BF9\uFF1A\u672A\u914D\u7F6E\u5408\u6CD5\u6388\u6743/\u57DF\uFF0C\u4E0D\u8FD0\u884C\uFF08\u4E0D\u63A5 HRIS\uFF09" : `\u96C7\u4F63\u6838\u5BF9\uFF1A${report.employment?.status}`),
    h(
      "p",
      { "data-launch-window": String(report.launch?.defaultWindowDays ?? "") },
      `launch \u5355\u72EC agent \u9ED8\u8BA4\u7A97\u53E3\uFF1A${report.launch?.defaultWindowDays ?? "\u2014"} \u5929\uFF08\u53EF\u89C1\u53EF\u6539\uFF09`,
      h("input", { type: "number", min: 1, max: 365, value: launchDays === "" ? String(report.launch?.defaultWindowDays ?? 30) : launchDays, "aria-label": "launch \u7A97\u53E3\u5929\u6570", "data-launch-window-input": "", onChange: (e) => onLaunchDays(e.target.value) }),
      h("button", { type: "button", className: "juscite-notice-button", disabled: busy, onClick: () => void onSaveLaunchDays() }, "\u4FDD\u5B58\u7A97\u53E3\u5929\u6570")
    ),
    h("p", { "data-reg-status": report.reg?.status || "" }, `reg \u62A5\u544A\uFF1A${report.reg?.status || "\u8349\u7A3F"}\uFF08\u5DF2\u5E94\u7528 ${report.reg?.applied === true ? "\u662F" : "\u5426"}\uFF1B\u53EA\u751F\u6210 policy-diff \u8349\u7A3F\u4E0D\u6539\u5236\u5EA6\uFF09`),
    h("p", { "data-playbook-status": report.playbook?.status || "" }, `playbook\uFF1A${report.playbook?.status || "\u62DF\u8BAE"}\uFF08\u62DF\u8BAE ${report.playbook?.proposalCount ?? 0} \u6761\uFF0C\u6392\u9664\u4E00\u6B21\u6027\u4F8B\u5916 ${report.playbook?.excludedExceptions ?? 0} \u6761\uFF09`)
  );
}
function MaintenancePanel({ navigationTarget } = {}) {
  const [tasks, setTasks] = useState([]), [brief, setBrief] = useState(null), [report, setReport] = useState(null);
  const [prefs, setPrefs] = useState([]), [catalog, setCatalog] = useState(null), [preview, setPreview] = useState({});
  const [launchDays, setLaunchDays] = useState(""), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const caseId = navigationTarget?.caseId || "";
  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const [tv, bv, pv, cv] = await Promise.all([butlerRequest("/maint/tasks"), butlerRequest("/renewal/brief"), butlerRequest("/notifications/prefs"), butlerRequest("/notifications/catalog")]);
      setTasks(tv.tasks || []);
      setBrief(bv.brief || null);
      setPrefs(pv.prefs || []);
      setCatalog(cv);
      if (caseId) {
        try {
          setReport(await butlerRequest("/patrol/report?caseId=" + encodeURIComponent(caseId)));
        } catch (f) {
          setReport({ ok: false, error: f.message });
        }
      } else setReport(null);
    } catch (f) {
      setError(f.message);
    } finally {
      setBusy(false);
    }
  }, [caseId]);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (action, msg) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await load();
      setNotice(msg);
    } catch (f) {
      setError(f.message);
    } finally {
      setBusy(false);
    }
  };
  const toggleTask = (t) => run(() => butlerRequest("/maint/tasks", { taskId: t.task_id, enabled: t.enabled !== true }), t.enabled === true ? `\u5DF2\u505C\u7528\uFF1A${t.label}` : `\u5DF2\u542F\u7528\uFF1A${t.label}`);
  const previewClean = (t) => run(async () => {
    const v = await butlerRequest("/maint/preview-cleanup", { taskId: t.task_id });
    setPreview((c) => ({ ...c, [t.task_id]: v.preview }));
  }, `\u5DF2\u51FA\u9884\u89C8\uFF1A${t.label}`);
  const executeClean = (t) => run(async () => {
    const v = preview[t.task_id];
    if (!v?.previewToken) throw new Error("\u8BF7\u5148\u9884\u89C8\u6570\u91CF\uFF08\u9884\u89C8\u4E0D\u8DE8\u8FDB\u7A0B\u4FDD\u5B58\uFF0C\u91CD\u542F\u540E\u9700\u91CD\u65B0\u9884\u89C8\uFF09");
    const r = await butlerRequest("/maint/clean", { taskId: t.task_id, previewToken: v.previewToken });
    setPreview((c) => ({ ...c, [t.task_id]: null }));
    return r;
  }, `\u5DF2\u6309\u9884\u89C8\u7CBE\u786E\u6E05\u7406\uFF1A${t.label}`);
  return h(
    "section",
    { className: "juscite-maint-panel", "data-butler-maint-panel": "", "aria-label": "\u4EFB\u52A1\u7EF4\u62A4\u4E0E\u5DE1\u68C0" },
    h(
      "div",
      { className: "juscite-maint-heading" },
      h("div", null, h("h2", null, "\u4EFB\u52A1\u7EF4\u62A4\u4E0E\u5DE1\u68C0"), h("p", null, "\u5BBF\u4E3B\u5173\u95ED\u540E\u4E0D\u4F1A\u7EE7\u7EED\u5B9A\u65F6\uFF1B\u540E\u53F0\u4EFB\u52A1\u4F7F\u7528\u72EC\u7ACB\u670D\u52A1\u8EAB\u4EFD\uFF0C\u4E0D\u501F\u7528\u9875\u9762\u767B\u5F55\uFF1B\u6E05\u7406\u5148\u9884\u89C8\u540E\u7CBE\u786E\u6267\u884C\u3002")),
      h("button", { type: "button", className: "juscite-notice-button", onClick: () => void load(), disabled: busy }, busy ? "\u5237\u65B0\u4E2D\u2026" : "\u5237\u65B0")
    ),
    notice ? h("p", { role: "status", className: "juscite-task-notice" }, notice) : null,
    error ? h("p", { role: "alert", className: "juscite-task-error" }, error) : null,
    h(MaintTasksSection, { tasks, preview, busy, onToggle: toggleTask, onPreview: previewClean, onClean: executeClean }),
    h(NotificationPrefsSection, { catalog, prefs, busy, onSetPref: (kind, channel, enabled) => run(() => butlerRequest("/notifications/prefs", { kind, channel, enabled, scope: "personal" }), "\u901A\u77E5\u504F\u597D\u5DF2\u4FDD\u5B58\uFF08\u4EC5\u672C\u4EBA\u8EAB\u4EFD\uFF09") }),
    h(
      "section",
      { "data-butler-renewal-brief": "", "aria-label": "\u7EED\u671F\u7B80\u62A5" },
      h("h3", null, "\u7EED\u671F\u53EA\u8BFB\u7B80\u62A5\uFF080\u201313 / 14\u201344 / 45\u201389 \u5929\uFF09"),
      h(RenewalBriefBody, { brief }),
      h("h3", null, "\u5DE1\u68C0\u53EA\u8BFB\u62A5\u544A"),
      h(PatrolReportBody, { caseId, report, launchDays, busy, onLaunchDays: setLaunchDays, onSaveLaunchDays: () => run(() => butlerRequest("/settings", { launchWindowDays: Number(launchDays) }), "launch \u7A97\u53E3\u5929\u6570\u5DF2\u4FDD\u5B58") })
    )
  );
}

// plugins/dsh-engine/butler/client/tick-panel.js
var import_react3 = __toESM(require("react"), 1);
var { useState: useState2, useEffect: useEffect2, useRef } = import_react3.default;
var TICK_BASE = BUTLER_API_BASE + "/ticktick/";
var TICK_NAMES = {
  ok: "\u5DF2\u540C\u6B65",
  pending: "\u5F85\u53D1\u9001",
  creating: "\u521B\u5EFA\u5F85\u6838\u5B9E",
  unknown: "\u521B\u5EFA\u7ED3\u679C\u672A\u77E5\uFF0C\u8BF7\u6838\u5BF9\u8FDC\u7AEF\u7F16\u53F7\uFF0C\u52FF\u91CD\u590D\u65B0\u5EFA",
  verify: "\u5DF2\u63D0\u4EA4\uFF0C\u5F85\u590D\u67E5",
  retry: "\u5C1A\u672A\u786E\u8BA4\uFF0C\u8BF7\u91CD\u8BD5",
  tombstone: "\u672C\u5730\u5DF2\u5220\u9664\uFF0C\u8FDC\u7AEF\u5220\u9664\u5F85\u6838\u9500",
  conflict: "\u4E24\u7AEF\u4E0D\u540C\uFF0C\u8BF7\u9009\u62E9",
  remote_missing: "\u8FDC\u7AEF\u672A\u627E\u5230\uFF0C\u53EF\u80FD\u5DF2\u5220\u9664\u3001\u5B8C\u6210\u6216\u79FB\u51FA\uFF0C\u5F85\u6838\u5B9E",
  out_of_scope: "\u5DF2\u5173\u8054\u6848\u4EF6\u6216\u53D6\u6D88\uFF0C\u505C\u6B62\u540C\u6B65"
};
var TICK_ERRORS = {
  tick_offline: "\u5916\u90E8\u8BBF\u95EE\u5DF2\u5173\u95ED",
  tick_network_unknown: "\u7F51\u7EDC\u4E2D\u65AD\u6216\u8D85\u65F6\uFF0C\u5199\u5165\u7ED3\u679C\u5F85\u6838\u5B9E\uFF0C\u8BF7\u590D\u67E5",
  tick_account_exists: "\u8D26\u6237\u540D\u79F0\u6216\u4EE4\u724C\u5DF2\u767B\u8BB0\uFF0C\u8BF7\u5207\u6362\u8D26\u6237",
  tick_unavailable: "\u5B89\u5168\u5B58\u50A8\u6216\u8FDE\u63A5\u6682\u4E0D\u53EF\u7528",
  tick_http_401: "\u53E3\u4EE4\u5931\u6548\uFF0C\u8BF7\u5148\u89E3\u9664\u8FDE\u63A5\u518D\u6DFB\u52A0"
};
var RESOLVE_LABELS = {
  remote: "\u4EE5\u8FDC\u7AEF\u5185\u5BB9\u66F4\u65B0\u672C\u5730",
  local: "\u7528\u672C\u5730\u5185\u5BB9\u8986\u76D6\u8FDC\u7AEF",
  delete: "\u5220\u9664\u5DF2\u53D8\u66F4\u7684\u8FDC\u7AEF\u4EFB\u52A1",
  detach: "\u4EC5\u89E3\u9664\u6761\u76EE\u94FE\u63A5\uFF0C\u4FDD\u7559\u4E24\u7AEF\u73B0\u6709\u5185\u5BB9",
  match: "\u6838\u5BF9\u5E76\u7ED1\u5B9A\u8FDC\u7AEF\u7F16\u53F7"
};
var tickText = (v) => v ? [v.title, v.due || "\u65E0\u65E5\u671F", v.done ? "\u5DF2\u5B8C\u6210" : "\u672A\u5B8C\u6210"].join(" \xB7 ") : "\u2014";
var tickReq = (path, body) => butlerRequest(path, body, { external: true, fallbackMsg: "\u5F85\u529E\u64CD\u4F5C\u672A\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5" });
function TickAccountControls({ info, lists, project, auto, busy, btn, confirm, invoke, onProject, onAuto }) {
  const options = [...lists, ...info.inbox && !lists.some((x) => x.id === info.inbox) ? [{ id: info.inbox, name: "\u6536\u4EF6\u7BB1" }] : []];
  return h(
    "div",
    null,
    btn("\u83B7\u53D6\u6E05\u5355", () => invoke("lists")),
    !info.inbox && !info.probe && btn("\u63A2\u6D4B\u6536\u4EF6\u7BB1", () => confirm("\u6B64\u64CD\u4F5C\u4F1A\u5728\u6EF4\u7B54\u521B\u5EFA\u4E00\u9879\u6D4B\u8BD5\u4EFB\u52A1\uFF0C\u8BC6\u522B\u540E\u8BF7\u6E05\u7406\u3002", "connect", { inbox: "discover", consent: true })),
    info.probe && h("p", null, info.probe === "unknown" ? "\u6D4B\u8BD5\u5199\u5165\u7ED3\u679C\u672A\u77E5\uFF0C\u8BF7\u5230\u6EF4\u7B54\u624B\u5DE5\u590D\u6838\u5E76\u6E05\u7406\u3002" : btn("\u6E05\u7406\u6D4B\u8BD5\u4EFB\u52A1", () => invoke("connect", { inbox: "cleanup", consent: true }))),
    h("label", null, "\u9009\u62E9\u6EF4\u7B54\u6E05\u5355 ", h(
      "select",
      { value: project, disabled: busy, onChange: (e) => onProject(e.target.value) },
      h("option", { value: "" }, "\u8BF7\u9009\u62E9"),
      info.project && !options.some((x) => x.id === info.project) && h("option", { value: info.project }, info.project),
      options.map((x) => h("option", { key: x.id, value: x.id }, x.name))
    )),
    h("label", null, h("input", { type: "checkbox", checked: auto, onChange: (e) => onAuto(e.target.checked) }), "\u56DE\u5230\u5F85\u529E\u9875\u7A97\u53E3\u65F6\u540C\u6B65"),
    project && btn("\u5E94\u7528\u6E05\u5355\u4E0E\u8BBE\u7F6E", () => confirm("\u5141\u8BB8\u4E0E api.dida365.com \u6E05\u5355 " + project + " \u53CC\u5411\u540C\u6B65\u5DF2\u94FE\u63A5\u6761\u76EE\u7684\u6807\u9898\u3001\u65E5\u671F\u548C\u5B8C\u6210\u72B6\u6001\u3002\u672C\u5730\u5220\u9664\u4F1A\u8BF7\u6C42\u8FDC\u7AEF\u5220\u9664\u3002" + (auto ? "\u5C06\u542F\u7528\u805A\u7126\u540C\u6B65\u3002" : "\u4EC5\u624B\u52A8\u3002"), "connect", { project, auto, consent: true })),
    button("\u89E3\u9664\u8FDE\u63A5", () => confirm("\u6E05\u9664\u8BE5\u8D26\u6237\u7684\u53E3\u4EE4\u548C\u5168\u90E8\u540C\u6B65\u5173\u7CFB\uFF0C\u4FDD\u7559\u5F8B\u5E08\u539F\u4EFB\u52A1\u3002" + (info.probe ? "\u6D4B\u8BD5\u4EFB\u52A1\u987B\u624B\u5DE5\u6E05\u7406\u3002" : ""), "disconnect", { acknowledgeProbe: true }))
  );
}
function TickProjectSection({ info, tasks, btn, confirm, resolve, invoke }) {
  const linked = new Set((info.items || []).map((x) => x.local));
  const unlinked = tasks.filter((t) => !linked.has(t.id) && !t.caseId && !t.origin && !t.threadId && t.status !== "cancelled" && ["ticktick", "manual"].includes(t.source));
  return h(
    "div",
    null,
    h("p", null, "\u5F53\u524D\u6E05\u5355 " + info.project + " \xB7 " + (info.baseline ? "\u5386\u53F2\u57FA\u7EBF " + info.history + " \u9879" : "\u5C1A\u672A\u5EFA\u7ACB\u57FA\u7EBF") + (info.lastSync ? " \xB7 \u6700\u8FD1\u68C0\u67E5 " + new Date(info.lastSync).toLocaleString() : "") + (info.error ? " \xB7 \u4ECD\u6709\u5F85\u786E\u8BA4\u9879" : "")),
    btn("\u7ACB\u5373\u540C\u6B65 / \u91CD\u8BD5", () => invoke("sync")),
    unlinked.map((t) => {
      const expected = { title: t.title, due: t.due || null, done: t.status === "done" };
      return h("div", { key: t.id }, btn("\u94FE\u63A5\u4E2A\u4EBA\u5F85\u529E \xB7 " + t.title, () => confirm("\u5411 " + info.label + " \u7684\u6E05\u5355 " + info.project + " \u53D1\u9001 " + tickText(expected), "sync", { link: t.id, expected, consent: true })));
    }),
    info.items.map((item) => h(
      "div",
      { key: item.local },
      h("strong", null, TICK_NAMES[item.state] || item.state),
      " \xB7 ",
      item.remote || item.local,
      h("div", null, "\u672C\u5730 " + tickText(item.localValue)),
      item.observed && h("div", null, "\u8FDC\u7AEF " + tickText(item.observed)),
      item.state === "conflict" && [btn("\u91C7\u7528\u672C\u5730", () => resolve(item, "local")), btn("\u91C7\u7528\u8FDC\u7AEF", () => resolve(item, "remote"))],
      item.state === "tombstone" && item.observed && btn("\u786E\u8BA4\u8FDC\u7AEF\u5220\u9664", () => resolve(item, "delete")),
      ["creating", "unknown"].includes(item.state) && info.candidates?.map(({ remote, ...value }) => h("div", { key: remote }, btn("\u6838\u5BF9\u7F16\u53F7 " + remote + " \xB7 " + tickText(value), () => resolve(item, "match", { remote, observed: value })))),
      btn("\u4EC5\u89E3\u9664\u6B64\u9879", () => resolve(item, "detach"))
    )),
    !info.items.some((x) => ["creating", "unknown"].includes(x.state)) && info.candidates?.map((x) => h("div", { key: x.remote }, btn("\u5BFC\u5165\u5386\u53F2 \xB7 " + tickText(x), () => invoke("sync", { importIds: [x.remote] }))))
  );
}
function TickPanel({ tasks, refreshBoard }) {
  const [info, setInfo] = useState2({}), [lists, setLists] = useState2([]), [error, setError] = useState2(""), [busy, setBusy] = useState2(false);
  const [project, setProject] = useState2(""), [auto, setAuto] = useState2(false), [pending2, setPending] = useState2(null);
  const epoch = useRef(0), last = useRef(), editing = useRef(false);
  async function invoke(action, body = {}) {
    const n = ++epoch.current;
    setBusy(true);
    setError("");
    setPending(null);
    try {
      const list = action === "lists";
      const value = await tickReq(
        TICK_BASE + action + (list ? "?account=" + encodeURIComponent(info.account) : ""),
        list || action === "status" ? void 0 : { account: info.account, project: info.project, ...body }
      );
      if (epoch.current !== n) return;
      if (list) {
        setLists(value.lists);
        return;
      }
      if (["connect", "disconnect", "status"].includes(action)) {
        setLists([]);
        setProject(value.project || "");
        setAuto(!!value.auto);
        editing.current = false;
      }
      setInfo(value);
      if (action === "sync") refreshBoard();
    } catch (e) {
      if (epoch.current !== n) return;
      if (/登录|session/.test(e.message)) {
        setInfo({});
        setLists([]);
      }
      setError(TICK_ERRORS[e.message] || e.message);
      if (action !== "status" && action !== "lists") {
        const now = await tickReq(TICK_BASE + "status").catch(() => null);
        if (now && epoch.current === n) setInfo(now);
      }
    } finally {
      if (epoch.current === n) setBusy(false);
    }
  }
  last.current = { invoke, refreshBoard };
  useEffect2(() => {
    void invoke("status");
    return () => {
      epoch.current++;
    };
  }, []);
  useEffect2(() => {
    if (!info.auto || !info.project) return;
    const focus = () => {
      if (!busy && !pending2 && !editing.current) void last.current.invoke("sync", { focus: true });
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [busy, pending2, info.auto, info.account, info.project]);
  const btn = (label, fn) => button(label, fn, { disabled: busy });
  const confirm = (text, action, body) => setPending({ text, action, body });
  const resolve = (item, choice, extra) => confirm(`\u8BF7\u786E\u8BA4\u5904\u7406 ${item.remote || item.local} \xB7 ${RESOLVE_LABELS[choice]}`, "sync", { resolve: { choice, local: item.local, observed: item.observed, expected: item.localValue, ...extra } });
  return h(
    "details",
    { className: "juscite-task-hint" },
    h("summary", null, "\u6EF4\u7B54\u6E05\u5355 \xB7 " + (info.label || "\u672A\u8FDE\u63A5") + (info.auto ? " \xB7 \u805A\u7126\u540C\u6B65\u5DF2\u542F\u7528" : "")),
    h("p", null, "\u4EC5\u4E2A\u4EBA\u3001\u975E\u6848\u4EF6\u5F85\u529E\u3002\u9996\u6B21\u6210\u529F\u540C\u6B65\u6309\u5F53\u65F6\u7684\u8FDC\u7AEF\u7F16\u53F7\u5EFA\u7ACB\u57FA\u7EBF\uFF0C\u8FDE\u63A5\u540E\u81F3\u9996\u6B21\u540C\u6B65\u95F4\u65B0\u589E\u7684\u4EFB\u52A1\u4E5F\u5C5E\u4E8E\u5386\u53F2\u3002\u6B64\u540E\u81EA\u52A8\u62C9\u53D6\u65B0\u4EFB\u52A1\uFF0C\u5386\u53F2\u4E8B\u9879\u53EF\u9010\u9879\u9009\u53D6\u3002"),
    h(
      "form",
      { onSubmit: (e) => {
        e.preventDefault();
        const f = e.currentTarget, label = f.elements.label.value, token = f.elements.token.value;
        f.reset();
        void invoke("connect", { label, token });
      } },
      h("label", null, "\u8D26\u6237\u522B\u540D ", h("input", { name: "label", required: true, maxLength: 60 })),
      h("label", null, " API \u53E3\u4EE4 ", h("input", { name: "token", type: "password", autoComplete: "off", required: true })),
      h("button", { type: "submit", disabled: busy }, "\u4FDD\u5B58\u5230\u94A5\u5319\u4E32")
    ),
    info.accounts?.map((x) => x.id !== info.account && h("button", { key: x.id, type: "button", disabled: busy, onClick: () => invoke("connect", { account: x.id, project: void 0 }) }, "\u5207\u6362\u81F3 " + x.label)),
    info.account && h(TickAccountControls, { info, lists, project, auto, busy, btn, confirm, invoke, onProject: (v) => {
      setProject(v);
      setAuto(false);
      editing.current = true;
      setPending(null);
    }, onAuto: (v) => {
      setAuto(v);
      editing.current = true;
      setPending(null);
    } }),
    info.project && h(TickProjectSection, { info, tasks, btn, confirm, resolve, invoke }),
    pending2 && h("div", { role: "alert" }, pending2.text, button("\u786E\u8BA4\u64CD\u4F5C", () => invoke(pending2.action, pending2.body)), button("\u8FD4\u56DE", () => setPending(null))),
    busy && h("p", { role: "status" }, "\u6B63\u5728\u6838\u5BF9\u6E05\u5355\u2026"),
    error && h("p", { role: "alert" }, error)
  );
}

// plugins/dsh-engine/butler/client/butler-client-source.js
var { useState: useState3, useEffect: useEffect3, useRef: useRef2, useId, useSyncExternalStore } = import_react4.default;
var api = (path = "", body) => butlerRequest("/notifications" + path, body, {
  preferDsGui: true,
  authMsg: "\u8BF7\u5148\u5728\u8D26\u6237\u4E0E\u5B89\u5168\u767B\u5F55\uFF0C\u7136\u540E\u5237\u65B0\u63D0\u9192",
  fallbackMsg: "\u63D0\u9192\u6682\u65F6\u65E0\u6CD5\u66F4\u65B0\uFF0C\u8BF7\u91CD\u8BD5",
  parseMsg: "\u672A\u6536\u5230\u53EF\u8BFB\u53D6\u7684\u63D0\u9192\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5"
});
var taskRequest = (path, body, external = false) => butlerRequest(external ? path : "/tasks" + path, body, { external, fallbackMsg: "\u5F85\u529E\u64CD\u4F5C\u672A\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5" });
var priorityNames = { high: "\u9AD8", normal: "\u666E\u901A", low: "\u4F4E" };
var taskStates = { queued: "\u5F85\u529E", done: "\u5DF2\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88" };
var model = { summary: null, error: "", revision: 0, refreshing: false };
var pending = null;
var timer = null;
var listeners = /* @__PURE__ */ new Set();
var publish = (patch) => {
  model = { ...model, ...patch };
  for (const listener of listeners) listener();
};
async function refresh() {
  if (pending) return pending;
  publish({ refreshing: true });
  pending = api("/refresh", {}).then(
    (summary) => {
      publish({ summary, error: "", revision: model.revision + 1 });
      return true;
    },
    (error) => {
      publish({ error: error.message });
      return false;
    }
  ).finally(() => {
    pending = null;
    publish({ refreshing: false });
  });
  return pending;
}
var stop = () => {
  if (timer !== null) clearInterval(timer);
  timer = null;
};
var subscribe = (listener) => {
  listeners.add(listener);
  if (listeners.size === 1) {
    void refresh();
    timer = setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh();
    }, 3e4);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) stop();
  };
};
async function markRead(body) {
  await api("/read", body);
  if (pending) await pending;
  await refresh();
}
function BellIcon() {
  return h(
    "svg",
    { width: 19, height: 19, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, "aria-hidden": true },
    h("path", { d: "M6 9a6 6 0 0 1 12 0v6l2 3H4l2-3V9Z" }),
    h("path", { d: "M9.5 21h5M12 1v2" })
  );
}
function SourceState({ sourceStatus = {} }) {
  const auth = [], unavailable = [], partial = [];
  for (const [kind, value] of Object.entries(sourceStatus)) {
    if (value.state === "authorization_required") auth.push(NOTICE_LABELS[kind]);
    else if (value.state !== "available") unavailable.push(NOTICE_LABELS[kind]);
    if (value.completeness === "PARTIAL") {
      const details = value.partial || {}, missing = [];
      if (details.missing_due_on) missing.push(`${details.missing_due_on} \u7B14\u672A\u7EA6\u5B9A\u56DE\u6536\u65E5`);
      if (details.missing_paid_on) missing.push(`${details.missing_paid_on} \u7B14\u672A\u767B\u8BB0\u4ED8\u6B3E\u65E5`);
      partial.push(`${NOTICE_LABELS[kind]}\uFF1A${missing.join("\u3001") || "\u90E8\u5206\u8D44\u6599\u5C1A\u4E0D\u5B8C\u6574"}\uFF0C\u4EC5\u5217\u65E5\u671F\u660E\u786E\u7684\u9879\u76EE\u3002`);
    }
  }
  if (!auth.length && !unavailable.length && !partial.length) return null;
  return h(
    "div",
    { className: "juscite-notice-sources", role: "status" },
    auth.length ? h("p", null, `\u767B\u5F55\u540E\u53EF\u5237\u65B0${auth.join("\u3001")}\u3002`) : null,
    unavailable.length ? h("p", null, `${unavailable.join("\u3001")}\u6682\u4E0D\u53EF\u7528\uFF1B\u5DF2\u6709\u63D0\u9192\u4FDD\u7559\uFF0C\u8BF7\u5728\u6765\u6E90\u5C31\u7EEA\u540E\u5237\u65B0\u3002`) : null,
    partial.map((text) => h("p", { key: text }, text))
  );
}
function noticeBody(item, expanded, onToggle) {
  const lines = String(item.detail || "").split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length <= 1) return [h("p", null, [item.detail, item.target.caseId ? "\u5173\u8054\u6848\u4EF6" : "", "\u8BF7\u53CA\u65F6\u529E\u7406"].filter(Boolean).join(" \xB7 "))];
  const parts = (expanded ? lines : lines.slice(0, 3)).map((line, i) => h("p", { key: i }, line));
  if (!expanded && lines.length > 3) parts.push(h("p", { key: "more" }, `\u53E6\u6709 ${lines.length - 3} \u6761`));
  parts.push(h("p", { key: "meta" }, [item.target.caseId ? "\u5173\u8054\u6848\u4EF6" : "", "\u8BF7\u53CA\u65F6\u529E\u7406"].filter(Boolean).join(" \xB7 ")));
  if (lines.length > 3) parts.push(button(expanded ? "\u6536\u8D77\u9010\u4EF6" : `\u5C55\u5F00\u9010\u4EF6\uFF08\u5171 ${lines.length} \u6761\uFF09`, onToggle, { "aria-expanded": !!expanded }));
  return parts;
}
function NotificationDialogPanel({ identity, summary, unread, counts, kind, unreadOnly, number, pages, listing, reading, busy, error, state, delivered, expanded, filtersRef, onClose, onFilter, onUnreadOnly, onMarkAll, onNavigate, onMarkOne, onToggleExpand, onPage }) {
  const tabs = ["", ...Object.keys(NOTICE_LABELS)];
  return h(
    "div",
    { className: "juscite-notice-panel" },
    h("header", { className: "juscite-notice-header" }, h(
      "div",
      null,
      h("h2", { id: identity + "-title" }, "\u6D88\u606F\u4E0E\u63D0\u9192"),
      h("p", null, summary ? `${unread} \u6761\u672A\u8BFB\uFF0C\u663E\u793A\u903E\u671F\u4E0E\u672A\u6765\u4E03\u5929\u4E8B\u9879` : "\u6B63\u5728\u8BFB\u53D6\u63D0\u9192")
    ), button("\xD7", onClose, { "aria-label": "\u5173\u95ED\u6D88\u606F\u4E0E\u63D0\u9192", autoFocus: true })),
    h("div", { className: "juscite-notice-tabs", ref: filtersRef, role: "tablist", "aria-label": "\u901A\u77E5\u5206\u7C7B", onKeyDown: (e) => {
      const idx = tabs.indexOf(kind), next = e.key === "ArrowRight" ? (idx + 1) % tabs.length : e.key === "ArrowLeft" ? (idx + tabs.length - 1) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
      if (next >= 0) {
        e.preventDefault();
        onFilter(tabs[next]);
        filtersRef.current.querySelectorAll("[role=tab]")[next].focus();
      }
    } }, tabs.map((v) => button(h(import_react4.default.Fragment, null, v ? NOTICE_LABELS[v] : "\u5168\u90E8", h("span", { className: "juscite-notice-tab-count" }, v ? counts[v] || 0 : unread)), () => onFilter(v), {
      key: v,
      role: "tab",
      id: identity + "-tab-" + (v || "all"),
      "aria-selected": kind === v,
      "aria-controls": identity + "-list",
      tabIndex: kind === v ? 0 : -1,
      className: "juscite-notice-tab" + (kind === v ? " is-selected" : "")
    }))),
    h(
      "div",
      { className: "juscite-notice-tools" },
      h("label", null, h("input", { type: "checkbox", checked: unreadOnly, onChange: (e) => onUnreadOnly(e.target.checked) }), "\u53EA\u770B\u672A\u8BFB"),
      h("span", { className: "juscite-notice-tool-spacer" }),
      button("\u5168\u90E8\u5DF2\u8BFB", onMarkAll, { disabled: busy || !unread }),
      button(state.refreshing ? "\u5237\u65B0\u4E2D\u2026" : "\u5237\u65B0", () => {
        void refresh();
      }, { disabled: state.refreshing })
    ),
    h(SourceState, { sourceStatus: summary?.sourceStatus }),
    delivered.length ? h("p", { role: "status", className: "juscite-notice-sources" }, `\u5DF2\u6295\u9012\uFF08\u6765\u6E90\u5DF2\u9886\u53D6\uFF0C\u4E0D\u7B97\u5DF2\u8BFB\uFF09\uFF1A${delivered.join("\u3001")}`) : null,
    error || state.error ? h("p", { role: "alert", className: "juscite-notice-error" }, error || state.error) : null,
    h(
      "div",
      { id: identity + "-list", role: "tabpanel", "aria-labelledby": identity + "-tab-" + (kind || "all"), className: "juscite-notice-list", "aria-busy": reading || busy },
      reading ? h("p", { className: "juscite-notice-empty", role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u63D0\u9192\u2026") : listing?.items.length ? listing.items.map((item) => h(
        "article",
        { key: item.id, className: "juscite-notice-row", "data-notification-id": item.id },
        h("span", { className: "juscite-notice-kind", "aria-hidden": true }, NOTICE_SYMBOLS[item.kind]),
        h(
          "div",
          { className: "juscite-notice-content" },
          h("h3", null, item.title),
          ...noticeBody(item, expanded[item.id], () => onToggleExpand(item.id)),
          h("span", { className: "juscite-notice-state" }, item.read_at === null ? h("i", { className: "juscite-notice-unread-dot", "aria-hidden": true }) : null, `${NOTICE_LABELS[item.kind]} \xB7 ${item.read_at === null ? "\u5F85\u67E5\u770B" : "\u5DF2\u67E5\u770B"}`),
          item.source_key ? h("span", { className: "juscite-notice-source", "data-notification-source": String(item.source_key), "data-notification-revision": String(item.source_revision ?? "") }, `\u6765\u6E90 ${item.source_key} \xB7 \u7248\u672C ${item.source_revision ?? "\u2014"}`) : null
        ),
        h(
          "div",
          { className: "juscite-notice-row-actions" },
          button("\u67E5\u770B", () => onNavigate(item), { disabled: busy, "aria-label": `\u67E5\u770B${item.title}` }),
          button(item.read_at === null ? "\u6807\u4E3A\u5DF2\u8BFB" : "\u5DF2\u8BFB", () => onMarkOne(item), { disabled: busy || item.read_at !== null, "aria-label": `\u6807\u4E3A\u5DF2\u8BFB\uFF1A${item.title}` })
        )
      )) : !error ? h("p", { className: "juscite-notice-empty" }, "\u5DF2\u8FDE\u63A5\u7684\u6765\u6E90\u4E2D\uFF0C\u5F53\u524D\u6CA1\u6709\u7B26\u5408\u7B5B\u9009\u6761\u4EF6\u7684\u63D0\u9192\u3002") : null
    ),
    h("p", { className: "juscite-notice-explanation" }, "\u6807\u8BB0\u5DF2\u8BFB\u53EA\u8868\u793A\u67E5\u770B\u4E86\u63D0\u9192\u3002\u5F85\u529E\u5B8C\u6210\u3001\u6750\u6599\u5F52\u6863\u548C\u90AE\u4EF6\u5DF2\u8BFB\u8BF7\u5230\u6765\u6E90\u9875\u9762\u529E\u7406\u3002\u672C\u5217\u8868\u663E\u793A\u903E\u671F\u548C\u672A\u6765\u4E03\u5929\u7684\u4E8B\u9879\u3002"),
    h(
      "footer",
      { className: "juscite-notice-footer" },
      h("span", null, reading ? "\u6B63\u5728\u8BFB\u53D6\u672C\u9875\u2026" : `\u5171 ${listing?.total ?? 0} \u6761 \xB7 \u7B2C ${number} / ${pages} \u9875`),
      h("div", null, button("\u4E0A\u4E00\u9875", () => onPage(number - 1), { disabled: reading || number <= 1 }), button("\u4E0B\u4E00\u9875", () => onPage(number + 1), { disabled: reading || number >= pages }))
    )
  );
}
function Notifications({ page = false, onNavigateApplication }) {
  const state = useSyncExternalStore(subscribe, () => model);
  const [open, setOpen] = useState3(page), [kind, setKind] = useState3(""), [unreadOnly, setUnreadOnly] = useState3(false);
  const [number, setNumber] = useState3(1), [listing, setListing] = useState3(null), [loading, setLoading] = useState3(false), [busy, setBusy] = useState3(false), [error, setError] = useState3("");
  const [expanded, setExpanded] = useState3({}), [delivered, setDelivered] = useState3([]);
  const seenIntakeIds = useRef2(null), dialog = useRef2(null), trigger = useRef2(null), filters = useRef2(null), identity = useId().replaceAll(":", "");
  const summary = state.summary, unread = summary?.unread ?? 0, counts = summary?.counts ?? {}, pages = Math.max(1, Math.ceil((listing?.total ?? 0) / 20));
  const reading = loading || open && listing === null && !error;
  useEffect3(() => {
    if (open && !dialog.current.open) dialog.current.showModal();
    else if (!open && dialog.current.open) dialog.current.close();
  }, [open]);
  useEffect3(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    setListing(null);
    setError("");
    const query = new URLSearchParams({ page: String(number), pageSize: "20", ...kind ? { kind } : {}, ...unreadOnly ? { unread: "1" } : {} });
    api("?" + query).then((value) => {
      if (!current) return;
      const finalPage = Math.max(1, Math.ceil(value.total / 20));
      if (number > finalPage) {
        setNumber(finalPage);
        return;
      }
      const nextTitles = new Map((value.items || []).filter((i) => i.kind === "intake").map((i) => [i.id, i.title]));
      const prev = seenIntakeIds.current, viewKey = `${number}|${kind}|${unreadOnly ? "u" : "a"}`;
      if (prev && prev.key === viewKey) {
        const gone = [...prev.titles.entries()].filter(([id]) => !nextTitles.has(id)).map(([, t]) => t);
        if (gone.length) setDelivered(gone);
      }
      seenIntakeIds.current = { key: viewKey, titles: nextTitles };
      setListing(value);
    }, (f) => {
      if (current) setError(f.message);
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [open, kind, unreadOnly, number, state.revision]);
  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (f) {
      setError(f.message);
    } finally {
      setBusy(false);
    }
  };
  const navigate = (item) => run(async () => {
    if (typeof onNavigateApplication !== "function" || await onNavigateApplication(item.route, item.target) === false) throw new Error("\u6765\u6E90\u9875\u9762\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u4FDD\u7559\u63D0\u9192\u5E76\u7A0D\u540E\u91CD\u8BD5");
    setOpen(false);
    await markRead({ ids: [item.id] });
  });
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const heading = state.error ? `\u6D88\u606F\u4E0E\u63D0\u9192 \xB7 \u66F4\u65B0\u5931\u8D25${summary ? `\uFF0C\u4E0A\u6B21 ${unread} \u6761\u672A\u8BFB` : ""}` : summary ? `\u6D88\u606F\u4E0E\u63D0\u9192 \xB7 ${unread} \u6761\u672A\u8BFB` : "\u6D88\u606F\u4E0E\u63D0\u9192 \xB7 \u6B63\u5728\u8BFB\u53D6";
  return h(
    import_react4.default.Fragment,
    null,
    page ? h("section", { className: "juscite-notice-entry", "aria-label": "\u63D0\u9192\u4E2D\u5FC3" }, h("h1", null, "\u63D0\u9192\u4E2D\u5FC3"), h("p", null, "\u96C6\u4E2D\u67E5\u770B\u5F85\u529E\u3001\u671F\u9650\u3001\u5F00\u5EAD\u3001\u6750\u6599\u3001\u6848\u6E90\u3001\u57AB\u4ED8\u6B3E\u4E0E\u90AE\u4EF6\u63D0\u9192\u3002"), button("\u6253\u5F00\u6D88\u606F\u4E0E\u63D0\u9192", () => setOpen(true))) : null,
    !page ? button(
      h(import_react4.default.Fragment, null, h(BellIcon), unread > 0 ? h("span", { className: "juscite-notice-badge", "aria-hidden": true }, unread > 99 ? "99+" : String(unread)) : null),
      () => setOpen(true),
      { ref: trigger, className: "juscite-notice-bell", title: heading, "aria-label": heading, "aria-haspopup": "dialog", "aria-expanded": open }
    ) : null,
    h(
      "dialog",
      { ref: dialog, className: "juscite-notice-dialog", "aria-labelledby": identity + "-title", onCancel: (e) => {
        e.preventDefault();
        close();
      }, onClose: () => setOpen(false), onClick: (e) => {
        if (e.target === dialog.current) close();
      } },
      h(NotificationDialogPanel, {
        identity,
        summary,
        unread,
        counts,
        kind,
        unreadOnly,
        number,
        pages,
        listing,
        reading,
        busy,
        error,
        state,
        delivered,
        expanded,
        filtersRef: filters,
        onClose: close,
        onFilter: (s) => {
          if (s !== kind || number !== 1) {
            setLoading(true);
            setListing(null);
            setKind(s);
            setNumber(1);
          }
        },
        onUnreadOnly: (v) => {
          setLoading(true);
          setListing(null);
          setUnreadOnly(v);
          setNumber(1);
        },
        onMarkAll: () => run(() => markRead({ all_active: true })),
        onNavigate: navigate,
        onMarkOne: (i) => run(() => markRead({ ids: [i.id] })),
        onToggleExpand: (id) => setExpanded((c) => ({ ...c, [id]: !c[id] })),
        onPage: (p) => {
          if (p !== number) {
            setLoading(true);
            setListing(null);
            setNumber(p);
          }
        }
      })
    )
  );
}
function TaskEditorForm({ form, cases, busy, formHeading, onChange, onCancel, onSubmit }) {
  return h(
    "form",
    { className: "juscite-task-editor", "aria-labelledby": formHeading, onKeyDown: (e) => {
      if (e.key === "Escape" && !busy) onCancel();
    }, onSubmit },
    h("h2", { id: formHeading }, form.id ? "\u7F16\u8F91\u5F85\u529E" : "\u65B0\u589E\u5F85\u529E"),
    h(
      "div",
      { className: "juscite-task-form-grid" },
      h("label", { className: "juscite-task-wide" }, "\u5F85\u529E\u6807\u9898", h("input", { required: true, autoFocus: true, value: form.title, onChange: (e) => onChange({ ...form, title: e.target.value }) })),
      h("label", null, "\u5230\u671F\u65E5\uFF08\u53EF\u7559\u7A7A\uFF09", h("input", { type: "date", value: form.due, onChange: (e) => onChange({ ...form, due: e.target.value }) })),
      h("label", null, "\u4F18\u5148\u7EA7", h("select", { "aria-label": "\u4F18\u5148\u7EA7", value: form.priority, onChange: (e) => onChange({ ...form, priority: e.target.value }) }, Object.entries(priorityNames).map(([v, l]) => h("option", { key: v, value: v }, l)))),
      h("label", { className: "juscite-task-wide" }, "\u5173\u8054\u6848\u4EF6", h(
        "select",
        { "aria-label": "\u5173\u8054\u6848\u4EF6", value: form.caseId, disabled: !!form.origin, onChange: (e) => onChange({ ...form, caseId: e.target.value }) },
        h("option", { value: "" }, "\u672A\u5173\u8054\u6848\u4EF6"),
        cases.map((r) => h("option", { key: r.id, value: r.id }, [r.title, r.caseNo].filter(Boolean).join(" \xB7 ")))
      ))
    ),
    h("p", { className: "juscite-task-hint" }, form.origin ? "\u6765\u6E90\u6848\u4EF6\u4FDD\u6301\u5173\u8054\uFF1B\u6807\u9898\u3001\u4F18\u5148\u7EA7\u548C\u65E5\u671F\u53EF\u4EBA\u5DE5\u8C03\u6574\u3002\u6765\u6E90\u91CD\u8BD5\u4E0D\u4F1A\u8986\u76D6\u8FD9\u4E9B\u8C03\u6574\u3002" : "\u65E5\u671F\u7531\u4F60\u767B\u8BB0\uFF1B\u672A\u6307\u5B9A\u65F6\u4FDD\u6301\u4E3A\u7A7A\uFF0C\u4E0D\u81EA\u52A8\u63A8\u7B97\u671F\u9650\u3002"),
    h("div", { className: "juscite-task-actions" }, h("button", { type: "submit", disabled: busy, className: "juscite-notice-button juscite-task-primary" }, busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u5F85\u529E"), button("\u53D6\u6D88\u7F16\u8F91", onCancel, { disabled: busy }))
  );
}
function TasksBoardSection({ data, counts, cases, status, priority, due, query, caseId, sort, page, pages, loading, busy, error, pick, setStatus, setQuery, setCaseId, setDue, setPriority, setSort, load, turnPage, setSelected, caseName, sourceName, rowActions }) {
  return h(
    import_react4.default.Fragment,
    null,
    h("div", { className: "juscite-task-tabs", role: "group", "aria-label": "\u5F85\u529E\u72B6\u6001\u7B5B\u9009" }, [["queued", "\u5F85\u529E"], ["done", "\u5DF2\u5B8C\u6210"], ["cancelled", "\u5DF2\u53D6\u6D88"], ["all", "\u5168\u90E8"]].map(([v, l]) => button(l + " " + (!data ? "\u2014" : v === "all" ? (counts.queued || 0) + (counts.done || 0) + (counts.cancelled || 0) : counts[v] || 0), () => pick(setStatus, v, status), { key: v, "aria-pressed": status === v }))),
    h(
      "div",
      { className: "juscite-task-filters" },
      h("label", null, "\u641C\u7D22\u5F85\u529E", h("input", { value: query, placeholder: "\u6807\u9898\u6216\u4EFB\u52A1\u6807\u8BC6", onChange: (e) => pick(setQuery, e.target.value, query) })),
      h("label", null, "\u6848\u4EF6\u7B5B\u9009", h("select", { "aria-label": "\u6848\u4EF6\u7B5B\u9009", value: caseId, onChange: (e) => pick(setCaseId, e.target.value, caseId) }, h("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6"), cases.map((r) => h("option", { key: r.id, value: r.id }, r.title)))),
      h("label", null, "\u65E5\u671F\u7B5B\u9009", h("select", { "aria-label": "\u65E5\u671F\u7B5B\u9009", value: due, onChange: (e) => pick(setDue, e.target.value, due) }, [["", "\u5168\u90E8\u65E5\u671F"], ["overdue", "\u5DF2\u903E\u671F"], ["today", "\u4ECA\u5929\u5230\u671F"], ["upcoming", "\u672A\u6765\u5230\u671F"], ["undated", "\u672A\u5B9A\u65E5\u671F"]].map(([v, l]) => h("option", { key: v, value: v }, l)))),
      h("label", null, "\u4F18\u5148\u7EA7\u7B5B\u9009", h("select", { "aria-label": "\u4F18\u5148\u7EA7\u7B5B\u9009", value: priority, onChange: (e) => pick(setPriority, e.target.value, priority) }, h("option", { value: "" }, "\u5168\u90E8\u4F18\u5148\u7EA7"), Object.entries(priorityNames).map(([v, l]) => h("option", { key: v, value: v }, l)))),
      h("label", null, "\u6392\u5E8F", h("select", { "aria-label": "\u6392\u5E8F", value: sort, onChange: (e) => pick(setSort, e.target.value, sort) }, [["due", "\u5230\u671F\u65E5"], ["priority", "\u4F18\u5148\u7EA7"], ["updatedAt", "\u6700\u8FD1\u66F4\u65B0"]].map(([v, l]) => h("option", { key: v, value: v }, l)))),
      button("\u5237\u65B0", () => {
        void load();
      }, { disabled: loading || busy })
    ),
    h("div", { className: "juscite-task-table-wrap", "aria-busy": loading || busy }, loading ? h("p", { className: "juscite-task-empty", role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u5F85\u529E\u2026") : data?.tasks.length ? h(
      "table",
      { className: "juscite-task-table" },
      h("thead", null, h("tr", null, ["\u5F85\u529E / \u6765\u6E90", "\u4F18\u5148\u7EA7", "\u5230\u671F / \u5269\u4F59", "\u5173\u8054\u6848\u4EF6", "\u72B6\u6001", "\u64CD\u4F5C"].map((l) => h("th", { key: l }, l)))),
      h("tbody", null, data.tasks.map((task) => h(
        "tr",
        { key: task.id, "data-task-id": task.id },
        h("td", { "data-label": "\u5F85\u529E / \u6765\u6E90" }, button(task.title, () => setSelected(task), { className: "juscite-task-title" }), h("small", null, sourceName(task))),
        h("td", { "data-label": "\u4F18\u5148\u7EA7" }, h("span", { className: task.priority === "high" ? "juscite-task-high" : "" }, priorityNames[task.priority])),
        h("td", { "data-label": "\u5230\u671F / \u5269\u4F59", className: task.remainingDays < 0 ? "juscite-task-error" : "" }, task.due || "\u672A\u5B9A\u65E5\u671F", h("small", null, task.remainingDays === null ? "\u2014" : task.remainingDays < 0 ? `\u903E\u671F ${-task.remainingDays} \u5929` : task.remainingDays === 0 ? "\u4ECA\u5929\u5230\u671F" : `\u5269\u4F59 ${task.remainingDays} \u5929`)),
        h("td", { "data-label": "\u5173\u8054\u6848\u4EF6" }, caseName(task.caseId)),
        h("td", { "data-label": "\u72B6\u6001" }, taskStates[task.status]),
        h("td", { "data-label": "\u64CD\u4F5C" }, rowActions(task))
      )))
    ) : h("p", { className: "juscite-task-empty" }, error ? "\u5217\u8868\u6682\u4E0D\u53EF\u8BFB\u53D6\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002" : "\u5F53\u524D\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u5F85\u529E\uFF1B\u53EF\u65B0\u589E\u5F85\u529E\u6216\u8C03\u6574\u7B5B\u9009\u3002")),
    h(
      "footer",
      { className: "juscite-task-footer" },
      h("span", null, loading ? "\u6B63\u5728\u8BFB\u53D6\u672C\u9875\u2026" : data ? `\u5171 ${data.total} \u9879 \xB7 \u7B2C ${page} / ${pages} \u9875` : "\u672A\u80FD\u8BFB\u53D6\u5217\u8868"),
      h("div", { className: "juscite-task-actions" }, button("\u4E0A\u4E00\u9875", () => turnPage(page - 1), { disabled: loading || page <= 1 }), button("\u4E0B\u4E00\u9875", () => turnPage(page + 1), { disabled: loading || page >= pages }))
    )
  );
}
function useTaskEventsStream(caseId, latestLoad) {
  const [streamError, setStreamError] = useState3("");
  useEffect3(() => {
    setStreamError("");
    if (!caseId) return;
    let stopped = false, t, since = 0;
    const poll = async () => {
      let delay = 2500;
      try {
        const p = await taskRequest("/events?" + new URLSearchParams({ caseId, since }));
        if (stopped) return;
        if (p.events.length) {
          since = p.since;
          if (p.more) delay = 50;
          await latestLoad.current();
        }
        if (!stopped) setStreamError("");
      } catch (e) {
        if (!stopped) setStreamError("\u589E\u91CF\u66F4\u65B0\u6682\u505C\uFF0C" + e.message);
      }
      if (!stopped) t = setTimeout(poll, delay);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(t);
    };
  }, [caseId]);
  return streamError;
}
function TaskOverlays({ form, deleting, selected, cases, busy, formHeading, setForm, setDeleting, setSelected, run, caseName, sourceName, rowActions }) {
  return h(
    import_react4.default.Fragment,
    null,
    form && h(TaskEditorForm, { form, cases, busy, formHeading, onChange: setForm, onCancel: () => setForm(null), onSubmit: (e) => {
      e.preventDefault();
      void run(() => taskRequest(form.id ? "/update" : "", { ...form.id ? { id: form.id } : {}, title: form.title, due: form.due || null, caseId: form.caseId || "", priority: form.priority }), form.id ? "\u5F85\u529E\u5DF2\u4FDD\u5B58" : "\u5F85\u529E\u5DF2\u65B0\u589E");
    } }),
    deleting && h(
      "section",
      { className: "juscite-task-confirm", role: "alertdialog", "aria-label": "\u5220\u9664\u5F85\u529E\u786E\u8BA4" },
      h("h2", null, "\u5220\u9664\u201C" + deleting.title + "\u201D\uFF1F"),
      h("p", null, deleting.origin ? "\u6B64\u6D3E\u751F\u5F85\u529E\u4F1A\u4FDD\u7559\u6765\u6E90\u8BB0\u5F55\u5E76\u53D6\u6D88\uFF0C\u6765\u6E90\u91CD\u8BD5\u4E0D\u4F1A\u91CD\u65B0\u751F\u6210\u3002" : "\u5220\u9664\u540E\u5C06\u4ECE\u5F85\u529E\u5217\u8868\u79FB\u9664\u3002"),
      h("div", { className: "juscite-task-actions" }, button("\u786E\u8BA4\u5220\u9664", () => run(() => taskRequest("/delete", { id: deleting.id }), "\u5F85\u529E\u5DF2\u5220\u9664"), { disabled: busy }), button("\u4FDD\u7559\u5F85\u529E", () => setDeleting(null), { disabled: busy }))
    ),
    selected && h(
      "article",
      { className: "juscite-task-detail", "aria-label": "\u5F85\u529E\u8BE6\u60C5" },
      h("div", { className: "juscite-task-heading" }, h("h2", null, selected.title), button("\u6536\u8D77\u8BE6\u60C5", () => setSelected(null))),
      h("p", null, `${sourceName(selected)} \xB7 ${caseName(selected.caseId)} \xB7 ${taskStates[selected.status]} \xB7 ${selected.due || "\u672A\u5B9A\u65E5\u671F"}`),
      rowActions(selected)
    )
  );
}
function TasksPage({ navigationTarget, onNavigateApplication } = {}) {
  const [data, setData] = useState3(null), [cases, setCases] = useState3([]), [caseError, setCaseError] = useState3("");
  const [status, setStatus] = useState3("queued"), [priority, setPriority] = useState3(""), [due, setDue] = useState3(""), [query, setQuery] = useState3("");
  const [caseId, setCaseId] = useState3(navigationTarget?.caseId || ""), [page, setPage] = useState3(1), [sort, setSort] = useState3("due");
  const [form, setForm] = useState3(null), [selected, setSelected] = useState3(null), [deleting, setDeleting] = useState3(null);
  const [error, setError] = useState3(""), [notice, setNotice] = useState3(""), [busy, setBusy] = useState3(false), [loading, setLoading] = useState3(true), [showMaintenance, setShowMaintenance] = useState3(false);
  const sequence = useRef2(0), formHeading = useId();
  async function load() {
    const current = ++sequence.current;
    setLoading(true);
    try {
      const value = await taskRequest("/board?" + new URLSearchParams({ status, priority, due, q: query, caseId, page, pageSize: 20, sort }));
      if (sequence.current === current) {
        setData(value);
        setError("");
      }
    } catch (f) {
      if (sequence.current === current) setError(f.message);
    } finally {
      if (sequence.current === current) setLoading(false);
    }
  }
  const latestLoad = useRef2(load);
  latestLoad.current = load;
  const streamError = useTaskEventsStream(caseId, latestLoad);
  useEffect3(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, 3e4);
    return () => {
      clearInterval(t);
      sequence.current++;
    };
  }, [status, priority, due, query, caseId, page, sort]);
  useEffect3(() => {
    let a = true;
    taskRequest("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases", void 0, true).then((v) => {
      if (a) setCases(v.cases || []);
    }, (f) => {
      if (a) setCaseError(f.message);
    });
    return () => {
      a = false;
    };
  }, []);
  useEffect3(() => {
    let a = true;
    if (navigationTarget?.sourceId) {
      const target = navigationTarget;
      taskRequest("/item?" + new URLSearchParams({ id: target.sourceId, ...target.caseId ? { caseId: target.caseId } : {} })).then((v) => {
        if (a) {
          setSelected(v.task);
          if (status !== "all" || caseId !== (target.caseId || "") || page !== 1) {
            setData(null);
            setLoading(true);
          }
          ;
          setStatus("all");
          setCaseId(target.caseId || "");
          setPage(1);
        }
      }, (f) => {
        if (a) setError(f.message);
      });
    } else if (navigationTarget?.caseId) {
      if (caseId !== navigationTarget.caseId || page !== 1) {
        setData(null);
        setLoading(true);
      }
      ;
      setCaseId(navigationTarget.caseId);
      setPage(1);
    }
    return () => {
      a = false;
    };
  }, [navigationTarget?.sourceId, navigationTarget?.caseId]);
  const caseName = (id) => cases.find((r) => r.id === id)?.title || (id ? "\u5173\u8054\u6848\u4EF6 \xB7 " + id.slice(-6) : "\u672A\u5173\u8054\u6848\u4EF6");
  const edit = (t) => {
    setForm(t ? { ...t, due: t.due || "", caseId: t.caseId || "" } : { title: "", due: "", caseId, priority: "normal" });
    setError("");
    setNotice("");
  };
  const sourceName = (t) => t.source === "ticktick" ? "\u6EF4\u7B54\u6E05\u5355" : !t.origin ? "\u624B\u52A8" : t.origin.kind === "lead-action" ? "\u59D4\u6258\u6D3E\u751F" : "\u8282\u70B9\u6D3E\u751F";
  async function run(action, msg) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setForm(null);
      setDeleting(null);
      await load();
      setNotice(msg);
      void refresh();
      if (selected) {
        try {
          setSelected((await taskRequest("/item?id=" + encodeURIComponent(selected.id))).task);
        } catch {
          setSelected(null);
        }
      }
    } catch (f) {
      setError(f.message);
    } finally {
      setBusy(false);
    }
  }
  const change = (task, action) => run(() => taskRequest("/" + action, { id: task.id }), action === "complete" ? "\u5F85\u529E\u5DF2\u5B8C\u6210\uFF0C\u63D0\u9192\u5DF2\u540C\u6B65" : action === "restore" ? "\u5F85\u529E\u5DF2\u6062\u590D" : "\u5F85\u529E\u5DF2\u53D6\u6D88");
  const navigate = (task) => {
    const id = task.origin?.kind === "lead-action" ? "case-leads" : "juscite-cases-workbench";
    if (!onNavigateApplication || onNavigateApplication(id, { ...task.origin ? { sourceId: task.origin.id } : {}, ...task.caseId ? { caseId: task.caseId } : {} }) === false) setError("\u6765\u6E90\u5165\u53E3\u6682\u672A\u5C31\u7EEA\uFF0C\u5DF2\u4FDD\u5B58\u7684\u5F85\u529E\u4E0D\u53D8\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
  };
  const rowActions = (task) => h(
    "div",
    { className: "juscite-task-actions" },
    task.status === "queued" ? button("\u5B8C\u6210", () => change(task, "complete"), { disabled: busy }) : button("\u6062\u590D", () => change(task, "restore"), { disabled: busy }),
    button("\u7F16\u8F91", () => edit(task), { disabled: busy }),
    (task.origin || task.caseId) && button(task.origin ? "\u67E5\u770B\u6765\u6E90" : "\u5173\u8054\u6848\u4EF6", () => navigate(task), { disabled: busy }),
    task.status === "queued" && button("\u53D6\u6D88\u5F85\u529E", () => change(task, "cancel"), { disabled: busy }),
    button("\u5220\u9664", () => setDeleting(task), { disabled: busy })
  );
  const pick = (setter, v, prev) => {
    if (v === prev && page === 1) return;
    setData(null);
    setLoading(true);
    setter(v);
    setPage(1);
    setSelected(null);
  };
  const pages = Math.max(1, Math.ceil((data?.total || 0) / 20)), counts = data?.counts || {};
  return h(
    "section",
    { className: "juscite-tasks-page", "aria-label": "\u5F85\u529E\u4E8B\u9879" },
    h(
      "header",
      { className: "juscite-task-heading" },
      h("div", null, h("h1", null, "\u5F85\u529E\u4E8B\u9879"), h("p", null, data ? `${counts.queued || 0} \u9879\u5F85\u529E \xB7 ${counts.overdue || 0} \u9879\u903E\u671F \xB7 ${counts.today || 0} \u9879\u4ECA\u5929\u5230\u671F` : loading ? "\u6B63\u5728\u8BFB\u53D6\u5F85\u529E\u6C47\u603B\u2026" : "\u5F85\u529E\u6C47\u603B\u6682\u4E0D\u53EF\u7528")),
      h(
        "div",
        { className: "juscite-task-actions" },
        button(showMaintenance ? "\u6536\u8D77\u4EFB\u52A1\u7EF4\u62A4\u4E0E\u5DE1\u68C0" : "\u4EFB\u52A1\u7EF4\u62A4\u4E0E\u5DE1\u68C0", () => setShowMaintenance((v) => !v), { "data-open-maintenance": "", "aria-expanded": showMaintenance }),
        button("\u65B0\u589E\u5F85\u529E", () => edit(), { className: "juscite-notice-button juscite-task-primary", disabled: busy })
      )
    ),
    showMaintenance ? h(MaintenancePanel, { navigationTarget }) : null,
    h(TickPanel, { tasks: data?.tasks || [], refreshBoard: () => latestLoad.current() }),
    streamError && h("p", { role: "status" }, streamError),
    notice && h("p", { role: "status", className: "juscite-task-notice" }, notice),
    error && h("p", { role: "alert", className: "juscite-task-error" }, error),
    caseError && h("p", { className: "juscite-task-hint" }, "\u6848\u4EF6\u9009\u62E9\u6682\u4E0D\u53EF\u7528\uFF1A" + caseError + "\uFF1B\u4ECD\u53EF\u767B\u8BB0\u672A\u5173\u8054\u5F85\u529E\u3002"),
    h(TaskOverlays, { form, deleting, selected, cases, busy, formHeading, setForm, setDeleting, setSelected, run, caseName, sourceName, rowActions }),
    h(TasksBoardSection, { data, counts, cases, status, priority, due, query, caseId, sort, page, pages, loading, busy, error, pick, setStatus, setQuery, setCaseId, setDue, setPriority, setSort, load, turnPage: (v) => {
      setData(null);
      setLoading(true);
      setPage(v);
    }, setSelected, caseName, sourceName, rowActions })
  );
}
var css = `
  .juscite-notice-button,.juscite-notice-tab,.juscite-notice-bell{font:inherit;color:var(--ds-text);border:1px solid var(--ds-border);background:var(--ds-surface-card);border-radius:6px;padding:6px 10px;cursor:pointer;min-height:32px}
  .juscite-notice-button:disabled{opacity:.5;cursor:default}.juscite-notice-button:hover:not(:disabled),.juscite-notice-tab:hover{background:var(--ds-surface-hover)}
  .juscite-notice-button:focus-visible,.juscite-notice-tab:focus-visible,.juscite-notice-bell:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}
  .juscite-notice-bell{position:relative;display:flex;align-items:center;justify-content:center;width:34px;height:34px;padding:6px;background:transparent;border-color:transparent}
  .juscite-notice-badge{position:absolute;right:-5px;top:-4px;border-radius:12px;background:var(--ds-danger);color:white;font-size:10px;line-height:16px;min-width:16px;padding:0 3px;font-variant-numeric:tabular-nums}
  .juscite-notice-dialog{position:fixed;inset:56px 16px auto auto;margin:0;padding:0;width:min(690px,calc(100vw - 24px));max-height:calc(100vh - 72px);border:1px solid var(--ds-border);border-radius:10px;background:var(--ds-surface-elevated);color:var(--ds-text);font:inherit;box-shadow:0 12px 36px rgb(0 0 0 / .16)}
  .juscite-notice-dialog::backdrop{background:rgb(0 0 0 / .16)}.juscite-notice-panel{display:flex;flex-direction:column;max-height:calc(100vh - 76px)}
  .juscite-notice-header{display:flex;justify-content:space-between;align-items:flex-start;padding:16px 18px 12px}.juscite-notice-header h2{font-size:18px;font-weight:600;margin:0}.juscite-notice-header p{margin:5px 0 0;font-size:12px;color:var(--ds-text-muted)}
  .juscite-notice-tabs{display:flex;gap:4px;flex-wrap:wrap;padding:0 14px 12px;border-bottom:1px solid var(--ds-border)}.juscite-notice-tab{display:flex;gap:5px;align-items:center;border-color:transparent;background:transparent;padding:5px 8px;font-size:13px}.juscite-notice-tab.is-selected{color:var(--ds-accent);background:var(--ds-accent-soft);font-weight:600}.juscite-notice-tab-count{font-size:11px;font-variant-numeric:tabular-nums;opacity:.8}
  .juscite-notice-tools{display:flex;gap:8px;align-items:center;padding:12px 18px}.juscite-notice-tools label{display:flex;align-items:center;gap:7px;font-size:13px}.juscite-notice-tool-spacer{flex:1}
  .juscite-notice-sources{padding:0 18px 8px;color:var(--ds-text-muted);font-size:12px}.juscite-notice-sources p{margin:3px 0;line-height:1.5}.juscite-notice-error{color:var(--ds-danger);margin:4px 18px 10px;font-size:13px}
  .juscite-notice-list{overflow:auto;min-height:160px;flex:1;border-top:1px solid var(--ds-border)}.juscite-notice-row{display:flex;gap:11px;align-items:flex-start;padding:13px 18px;border-bottom:1px solid var(--ds-border-muted)}
  .juscite-notice-kind{display:flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;border:1px solid var(--ds-border);border-radius:5px;color:var(--ds-text-muted);font-size:13px}.juscite-notice-content{flex:1;min-width:0}.juscite-notice-content h3{font-size:14px;line-height:1.5;font-weight:600;margin:0;overflow-wrap:anywhere}.juscite-notice-content p{font-size:12px;line-height:1.6;color:var(--ds-text-muted);margin:4px 0;overflow-wrap:anywhere}
  .juscite-notice-state{font-size:12px;color:var(--ds-text-muted);display:flex;align-items:center;gap:5px}.juscite-notice-unread-dot{display:inline-block;background:var(--ds-accent);width:6px;height:6px;border-radius:50%}.juscite-notice-row-actions{display:flex;gap:6px;flex:none}.juscite-notice-row-actions button{font-size:12px;padding:4px 8px}
  .juscite-notice-empty{padding:28px 18px;color:var(--ds-text-muted);font-size:13px;text-align:center}.juscite-notice-explanation{padding:11px 18px;margin:0;color:var(--ds-text-muted);font-size:12px;line-height:1.6;border-top:1px solid var(--ds-border)}.juscite-notice-footer{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:10px 18px 14px;font-size:12px;color:var(--ds-text-muted)}.juscite-notice-footer>div{display:flex;gap:6px}
  .juscite-notice-entry{padding:24px;max-width:740px;color:var(--ds-text)}.juscite-notice-entry h1{font-size:20px;margin:0 0 12px}.juscite-notice-entry p{color:var(--ds-text-muted);line-height:1.7}
  @media(max-width:540px){.juscite-notice-dialog{inset:12px 12px auto 12px;max-height:calc(100vh - 24px)}.juscite-notice-panel{max-height:calc(100vh - 28px)}.juscite-notice-row{flex-wrap:wrap;padding:12px}.juscite-notice-row-actions{margin-left:39px}.juscite-notice-content{flex-basis:calc(100% - 40px)}}
  .juscite-tasks-page{max-width:1240px;padding:24px;color:var(--ds-text)}.juscite-task-heading{display:flex;justify-content:space-between;align-items:center;gap:16px}.juscite-task-heading h1{font-size:22px;margin:0}.juscite-task-heading h2{font-size:16px;margin:0}.juscite-task-heading p,.juscite-task-hint{color:var(--ds-text-muted);font-size:12px;line-height:1.7}.juscite-task-primary{background:var(--ds-accent);border-color:var(--ds-accent);color:var(--ds-accent-foreground,#fff)}
  .juscite-task-actions,.juscite-task-tabs{display:flex;flex-wrap:wrap;gap:6px}.juscite-task-tabs{margin:18px 0 12px}.juscite-task-tabs [aria-pressed=true]{background:var(--ds-accent-soft);color:var(--ds-accent);border-color:var(--ds-accent)}.juscite-task-filters{display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin:12px 0 18px}.juscite-task-filters label,.juscite-task-form-grid label{display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:130px}.juscite-task-filters input,.juscite-task-filters select,.juscite-task-editor input,.juscite-task-editor select{font:inherit;padding:8px 10px;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;min-height:36px;max-width:100%}
  .juscite-task-editor,.juscite-task-detail,.juscite-task-confirm{padding:18px;margin:16px 0;background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:8px}.juscite-task-editor h2,.juscite-task-confirm h2{margin:0 0 14px;font-size:16px}.juscite-task-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:720px}.juscite-task-wide{grid-column:1/-1}.juscite-task-notice{color:var(--ds-accent);font-size:13px}.juscite-task-error{color:var(--ds-danger);font-size:13px}.juscite-task-high{color:var(--ds-danger);font-weight:600}
  .juscite-task-table-wrap{border:1px solid var(--ds-border);border-radius:8px;overflow:auto;background:var(--ds-surface-card)}.juscite-task-table{border-collapse:collapse;width:100%;font-size:13px;min-width:800px}.juscite-task-table th,.juscite-task-table td{padding:13px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--ds-border-muted)}.juscite-task-table th{font-weight:500;color:var(--ds-text-muted);white-space:nowrap}.juscite-task-table tr:last-child td{border-bottom:0}.juscite-task-table small{display:block;margin-top:5px;color:var(--ds-text-muted);font-size:11px}.juscite-task-title{font:inherit;cursor:pointer;color:var(--ds-text);padding:0;background:none;border:0;text-align:left;max-width:300px;overflow-wrap:anywhere}.juscite-task-title:hover{text-decoration:underline}.juscite-task-table .juscite-task-actions{min-width:190px}.juscite-task-table .juscite-task-actions button{font-size:11px;padding:4px 7px;min-height:29px}.juscite-task-empty{text-align:center;padding:28px 16px;color:var(--ds-text-muted);font-size:13px}.juscite-task-footer{display:flex;justify-content:space-between;gap:12px;align-items:center;font-size:12px;color:var(--ds-text-muted);padding:14px 0}
  .juscite-tasks-page input:focus-visible,.juscite-tasks-page select:focus-visible,.juscite-task-title:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}@media(max-width:640px){.juscite-tasks-page{padding:16px}.juscite-task-heading{align-items:flex-start}.juscite-task-filters{display:grid;grid-template-columns:1fr 1fr}.juscite-task-filters label{min-width:0}.juscite-task-table{min-width:0}.juscite-task-table thead{display:none}.juscite-task-table tr{display:block;padding:10px 12px;border-bottom:1px solid var(--ds-border)}.juscite-task-table td{display:block;border:0;padding:5px 0}.juscite-task-table td:before{content:attr(data-label);display:inline-block;min-width:85px;color:var(--ds-text-muted);font-size:11px}.juscite-task-table small{display:inline-block;margin:0 0 0 8px}.juscite-task-table .juscite-task-actions{margin-top:6px;min-width:0}.juscite-task-form-grid{grid-template-columns:1fr}.juscite-task-wide{grid-column:auto}.juscite-task-heading h1{font-size:20px}}
  .juscite-maint-panel{margin:18px 0;padding:18px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card)}.juscite-maint-panel h2{margin:0 0 6px;font-size:18px}.juscite-maint-panel h3{margin:16px 0 8px;font-size:15px}.juscite-maint-panel h4{margin:8px 0 4px;font-size:13px}.juscite-maint-panel p{color:var(--ds-text-muted);font-size:12px;line-height:1.65;margin:4px 0}
  .juscite-maint-heading{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start;justify-content:space-between}.juscite-maint-list{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px}.juscite-maint-list li{padding:10px 12px;border:1px solid var(--ds-border-muted);border-radius:6px}.juscite-maint-meta{display:block;color:var(--ds-text-muted);font-size:12px;margin:4px 0 6px;line-height:1.6}.juscite-maint-badge{font-size:11px;padding:2px 6px;border-radius:10px;background:var(--ds-accent-soft);color:var(--ds-accent);vertical-align:middle}.juscite-maint-pref-row{display:flex;flex-wrap:wrap;gap:10px;align-items:center;font-size:12px;padding:4px 0}.juscite-maint-check{display:flex;align-items:center;gap:4px}.juscite-maint-muted{color:var(--ds-text-muted);font-size:12px}.juscite-maint-bucket ul{margin:4px 0 8px;padding-left:18px;font-size:12px;line-height:1.7}.juscite-notice-source{display:block;font-size:11px;color:var(--ds-text-muted);margin-top:2px}
`;
var butler_client_source_default = {
  name: "juscite-butler-client",
  inject: ["slots"],
  apply(ctx) {
    ctx.effect(() => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.appendChild(style);
      const changed = () => {
        void refresh();
      };
      window.addEventListener("juscite-business-facts-changed", changed);
      return () => {
        window.removeEventListener("juscite-business-facts-changed", changed);
        style.remove();
        stop();
      };
    }, void 0, "application");
    ctx.slots.register({ name: "application.toolbar", id: "butler-notification-bell", scope: "application", order: 10 }, (props) => h(Notifications, props));
    ctx.slots.register({ name: "sidebar.pages", key: "butler-notifications", id: "butler-notifications", scope: "application", category: "proactive", label: "\u63D0\u9192\u4E2D\u5FC3", order: 10 }, (props) => h(Notifications, { ...props, page: true }));
    ctx.slots.register({ name: "sidebar.pages", key: "butler-tasks", id: "butler-tasks", scope: "application", category: "cases", label: "\u5F85\u529E\u4E8B\u9879", order: 30 }, (props) => h(TasksPage, props));
  }
};

const __plugin=module.exports.default??module.exports;return __plugin;}});
