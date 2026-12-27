window.__ModuleLoader__.load({id:"@juscite/dsh-schedule-links/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/schedule-links/client/schedule-client-source.js
var schedule_client_source_exports = {};
__export(schedule_client_source_exports, {
  default: () => schedule_client_source_default
});
module.exports = __toCommonJS(schedule_client_source_exports);
var import_react6 = __toESM(require("react"), 1);

// plugins/dsh-engine/schedule-links/client/client-shared.js
var import_react = __toESM(require("react"), 1);
var h = import_react.default.createElement;
var API = "/v1/dsh/plugin-api/api/juscite-schedule-links";
var TRAY_ENABLED_STORAGE_KEY = "juscite.schedule.trayEnabled";
var states = { queued: "\u672A\u5B8C\u6210", done: "\u5DF2\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88" };
var hearingStates = { planned: "\u8BA1\u5212\u4E2D", confirmed: "\u5DF2\u786E\u8BA4", held: "\u5DF2\u5F00\u5EAD", rescheduled: "\u5DF2\u6539\u671F", cancelled: "\u5DF2\u53D6\u6D88" };
var transitions = { planned: ["confirmed", "rescheduled", "cancelled"], confirmed: ["held", "rescheduled", "cancelled"], held: ["confirmed"], rescheduled: ["planned", "confirmed", "cancelled"], cancelled: ["planned"] };
async function request(path, body, external = false) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
    external ? path : API + path,
    body === void 0 ? "GET" : "POST",
    body === void 0 ? void 0 : JSON.stringify(body)
  );
  let value;
  try {
    value = JSON.parse(response.body || "{}");
  } catch {
    throw new Error("\u670D\u52A1\u54CD\u5E94\u65E0\u6CD5\u8BFB\u53D6\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5");
  }
  if (!response.ok) {
    const error = new Error(response.status === 401 ? "\u8BF7\u5148\u767B\u5F55\u8D26\u6237\u4E0E\u5B89\u5168\uFF0C\u518D\u8BFB\u53D6\u65E5\u7A0B" : value.message || (typeof value.error === "string" ? value.error : value.error?.message) || "\u65E5\u7A0B\u64CD\u4F5C\u672A\u5B8C\u6210");
    error.status = response.status;
    throw error;
  }
  return value;
}
var button = (label, onClick, options = {}) => h("button", { type: "button", className: "juscite-schedule-button", onClick, ...options }, label);
var Field = ({ label, ...props }) => h("label", null, label, h("input", props));
var caseRead = (id) => request("/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=" + encodeURIComponent(id), void 0, true);
var factsChanged = () => window.dispatchEvent(new Event("juscite-business-facts-changed"));
var dateOf = (date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
var shiftDay = (date, n) => new Date(Date.parse(date + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
var readTrayEnabled = () => {
  try {
    return window.localStorage?.getItem(TRAY_ENABLED_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
};
var reportReminderTrayStatus = (count, enabled) => {
  const sender = window.dsGui?.setReminderTrayStatus ?? window.juscite?.setReminderTrayStatus;
  if (typeof sender === "function") sender(Number.isInteger(count) && count > 0 ? count : 0, Boolean(enabled));
};
function Calculation({ value }) {
  if (!value) return null;
  return h(
    "section",
    { className: "juscite-schedule-calculation", "aria-label": "\u671F\u95F4\u8BA1\u7B97\u4E0E\u6765\u6E90" },
    h("h3", null, "\u63A8\u7B97\u5230\u671F\u65E5\uFF1A" + value.result.due),
    h("p", null, `\u8D77\u7B97\u65E5 ${value.input.start} \xB7 \u89C4\u5219\u590D\u6838\u65F6\u70B9 ${value.input.applicableOn}`),
    h("p", null, "\u5177\u4F53\u671F\u95F4\u4F9D\u636E\uFF1A" + value.input.rule.law),
    h("ol", null, value.result.trace.map((line, i) => h("li", { key: i }, line))),
    value.calendars.length ? h("ul", null, value.calendars.map((c) => h(
      "li",
      { key: c.year },
      `${c.country || "CN"} / ${c.region || "\u5168\u56FD"} \xB7 ${c.year} \u5E74 \xB7 ${c.version} \xB7 ${c.source.notice} `,
      c.source.url && h("a", { href: c.source.url, target: "_blank", rel: "noreferrer" }, "\u67E5\u770B\u5E74\u5EA6\u6765\u6E90"),
      h("small", null, `\u6765\u6E90\u53D1\u5E03\u65E5\u671F ${c.source.published_on || "\u672A\u5217\u660E"} \xB7 \u6765\u6E90\u6838\u5BF9\u65E5\u671F ${c.source.fetched_on || "\u672A\u5217\u660E"}`)
    ))) : h("p", { className: "muted" }, "\u672C\u6B21\u4E3A\u660E\u786E\u4E0D\u987A\u5EF6\u7684\u81EA\u7136\u65E5\u8FD0\u7B97\uFF0C\u672A\u501F\u7528\u7F3A\u5E74\u65E5\u5386\u3002"),
    h("p", { className: "muted" }, value.confirmation ? `\u7528\u6237\u786E\u8BA4\u4E8E ${new Date(value.confirmation.confirmedAt).toLocaleString()}\uFF1B\u5177\u4F53\u6CD5\u5F8B\u9002\u7528\u672A\u7531\u7CFB\u7EDF\u81EA\u52A8\u8BA4\u8BC1\u3002` : "\u8BF7\u590D\u6838\u89C4\u5219\u3001\u8D77\u7B97\u4E8B\u5B9E\u3001\u9002\u7528\u65F6\u70B9\u548C\u65E5\u5386\u6765\u6E90\uFF1B\u8BA1\u7B97\u4E0D\u4F1A\u81EA\u52A8\u8BA4\u5B9A\u672C\u6848\u6CD5\u5B9A\u671F\u9650\u3002")
  );
}
function CalendarModal({ title, close, children }) {
  const panel = import_react.default.useRef(null), [full, setFull] = import_react.default.useState(false);
  import_react.default.useEffect(() => {
    const before = document.activeElement, overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.querySelector("input,button,select")?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (before?.isConnected) before.focus();
    };
  }, []);
  return h("div", { className: "juscite-calendar-overlay", onKeyDown: (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
    if (e.key === "Tab") {
      const nodes = [...panel.current.querySelectorAll("input:not([disabled]),button:not([disabled]),select:not([disabled]),textarea:not([disabled])")];
      const next = e.shiftKey && document.activeElement === nodes[0] ? nodes.at(-1) : !e.shiftKey && document.activeElement === nodes.at(-1) ? nodes[0] : null;
      if (next) {
        e.preventDefault();
        next.focus();
      }
    }
  } }, h(
    "section",
    { ref: panel, role: "dialog", "aria-modal": true, "aria-label": title, className: "juscite-calendar-modal" + (full ? " fullscreen" : "") },
    h("header", { className: "juscite-schedule-heading" }, h("h2", null, title), h("div", { className: "juscite-schedule-actions" }, button(full ? "\u9000\u51FA\u5168\u5C4F" : "\u5168\u5C4F\u7F16\u8F91", () => setFull(!full)), button("\u5173\u95ED", close))),
    children
  ));
}

// plugins/dsh-engine/schedule-links/client/deadlines-page.js
var import_react4 = __toESM(require("react"), 1);

// plugins/dsh-engine/schedule-links/client/scheduled-jobs-tab.js
var import_react2 = __toESM(require("react"), 1);
var { useState, useEffect, useRef } = import_react2.default;
var jobKinds = [["manual", "\u624B\u52A8\u8FD0\u884C"], ["at", "\u4E00\u6B21\u6027"], ["interval", "\u56FA\u5B9A\u95F4\u9694"], ["daily", "\u6BCF\u5929"], ["cron", "Cron \u8868\u8FBE\u5F0F"]];
var jobStatusLabels = { idle: "\u672A\u8FD0\u884C", queued: "\u6392\u961F\u4E2D", running: "\u8FD0\u884C\u4E2D", cancelling: "\u53D6\u6D88\u4E2D", completed: "\u5DF2\u5B8C\u6210", failed: "\u5931\u8D25", cancelled: "\u5DF2\u53D6\u6D88", error: "\u9519\u8BEF" };
var newClientRunId = () => "ui-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
var blankJob = (v) => ({ id: "", revision: 0, title: "", prompt: "", workspaceRoot: "", modelId: "", mode: "agent", kind: "manual", at: "", everyMinutes: 60, anchorAt: "", hour: 9, minute: 0, timeZone: "Asia/Shanghai", expression: "0 9 * * *", enabled: true, ...v });
var formField = (label, input, wide) => h("label", { className: wide ? "wide" : void 0 }, label, input);
function jobScheduleFromForm(form) {
  if (form.kind === "manual") return { kind: "manual" };
  if (form.kind === "at") return { kind: "at", at: new Date(form.at).toISOString() };
  if (form.kind === "interval") return { kind: "interval", everyMinutes: Number(form.everyMinutes), anchorAt: form.anchorAt ? new Date(form.anchorAt).toISOString() : (/* @__PURE__ */ new Date()).toISOString() };
  if (form.kind === "daily") return { kind: "daily", hour: Number(form.hour), minute: Number(form.minute), timeZone: form.timeZone };
  return { kind: "cron", expression: form.expression, timeZone: form.timeZone };
}
function jobToForm(job) {
  return blankJob({
    id: job.id,
    revision: job.revision,
    title: job.title,
    prompt: job.prompt,
    workspaceRoot: job.workspaceRoot,
    modelId: job.modelId,
    mode: job.mode || "agent",
    kind: job.schedule?.kind || "manual",
    ...job.schedule?.kind === "at" ? { at: job.schedule.at ? job.schedule.at.slice(0, 16) : "" } : {},
    ...job.schedule?.kind === "interval" ? { everyMinutes: job.schedule.everyMinutes || 60 } : {},
    ...job.schedule?.kind === "daily" ? { hour: job.schedule.hour ?? 9, minute: job.schedule.minute ?? 0, timeZone: job.schedule.timeZone || "Asia/Shanghai" } : {},
    ...job.schedule?.kind === "cron" ? { expression: job.schedule.expression || "0 9 * * *", timeZone: job.schedule.timeZone || "Asia/Shanghai" } : {}
  });
}
function JobEditorForm({ form, models, busy, setForm, onSave }) {
  const set = (k, v) => setForm((c) => ({ ...c, [k]: v }));
  return h(
    "form",
    { className: "juscite-schedule-editor", onSubmit: onSave, onKeyDown: (e) => {
      if (e.key === "Escape" && !busy) setForm(null);
    } },
    h("h2", null, form.id ? "\u4FEE\u6539\u5B9A\u65F6\u4EFB\u52A1" : "\u65B0\u5EFA\u5B9A\u65F6\u4EFB\u52A1"),
    h(
      "div",
      { className: "juscite-schedule-grid" },
      formField("\u4EFB\u52A1\u6807\u9898", h("input", { required: true, autoFocus: true, value: form.title, onChange: (e) => set("title", e.target.value) })),
      formField("\u6A21\u578B", h(
        "select",
        { "aria-label": "\u6A21\u578B", required: true, value: form.modelId, onChange: (e) => set("modelId", e.target.value) },
        h("option", { value: "" }, models.length ? "\u8BF7\u9009\u62E9\u6A21\u578B\u76EE\u5F55\u4E2D\u7684\u6A21\u578B" : "\u6A21\u578B\u76EE\u5F55\u8BFB\u53D6\u4E2D\u2026"),
        models.map((id) => h("option", { key: id, value: id }, id))
      )),
      formField("\u5DE5\u4F5C\u533A\u76EE\u5F55", h("input", { required: true, value: form.workspaceRoot, onChange: (e) => set("workspaceRoot", e.target.value), placeholder: "\u672C\u673A\u5DE5\u4F5C\u533A\u7EDD\u5BF9\u8DEF\u5F84" })),
      formField("\u5BF9\u8BDD\u65B9\u5F0F", h("select", { "aria-label": "\u5BF9\u8BDD\u65B9\u5F0F", value: form.mode, onChange: (e) => set("mode", e.target.value) }, h("option", { value: "agent" }, "\u667A\u80FD\u4F53"), h("option", { value: "plan" }, "\u8BA1\u5212"))),
      formField("\u6BCF\u8F6E\u63D0\u793A\u8BCD", h("textarea", { required: true, rows: 3, value: form.prompt, onChange: (e) => set("prompt", e.target.value) }), true),
      formField("\u8FD0\u884C\u8282\u594F", h("select", { "aria-label": "\u8FD0\u884C\u8282\u594F", value: form.kind, onChange: (e) => set("kind", e.target.value) }, jobKinds.map(([v, l]) => h("option", { key: v, value: v }, l)))),
      form.kind === "at" && formField("\u4E00\u6B21\u6027\u65F6\u95F4", h("input", { required: true, type: "datetime-local", value: form.at, onChange: (e) => set("at", e.target.value) })),
      form.kind === "interval" && formField("\u95F4\u9694\u5206\u949F", h("input", { required: true, type: "number", min: 1, step: 1, value: form.everyMinutes, onChange: (e) => set("everyMinutes", e.target.value) })),
      form.kind === "daily" && h(
        import_react2.default.Fragment,
        null,
        formField("\u6BCF\u5929\u70B9\uFF080-23\uFF09", h("input", { required: true, type: "number", min: 0, max: 23, step: 1, value: form.hour, onChange: (e) => set("hour", e.target.value) })),
        formField("\u6BCF\u5929\u5206\uFF080-59\uFF09", h("input", { required: true, type: "number", min: 0, max: 59, step: 1, value: form.minute, onChange: (e) => set("minute", e.target.value) })),
        formField("\u65F6\u533A\uFF08IANA\uFF0C\u5B58\u5B9A\u540E\u4E0D\u968F\u7CFB\u7EDF\u533A\u6F02\u79FB\uFF09", h("input", { required: true, value: form.timeZone, onChange: (e) => set("timeZone", e.target.value), placeholder: "Asia/Shanghai" }), true)
      ),
      form.kind === "cron" && h(
        import_react2.default.Fragment,
        null,
        formField("Cron \u8868\u8FBE\u5F0F\uFF08\u4E94\u4E2A\u6570\u5B57\u5B57\u6BB5\uFF09", h("input", { required: true, value: form.expression, onChange: (e) => set("expression", e.target.value), placeholder: "0 9 * * *" })),
        formField("\u65F6\u533A\uFF08IANA\uFF0C\u5B58\u5B9A\u540E\u4E0D\u968F\u7CFB\u7EDF\u533A\u6F02\u79FB\uFF09", h("input", { required: true, value: form.timeZone, onChange: (e) => set("timeZone", e.target.value), placeholder: "Asia/Shanghai" }), true)
      )
    ),
    h("div", { className: "juscite-schedule-actions" }, h("button", { type: "submit", className: "juscite-schedule-button primary", disabled: busy }, busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u5B9A\u65F6\u4EFB\u52A1"), button("\u53D6\u6D88\u7F16\u8F91", () => setForm(null), { disabled: busy }))
  );
}
function JobDetailPanel({ detail, onClose }) {
  return h(
    "article",
    { className: "juscite-schedule-detail", "aria-label": "\u4EFB\u52A1\u8BE6\u60C5" },
    h("header", { className: "juscite-schedule-heading" }, h("h2", null, detail.job?.title), button("\u6536\u8D77\u8BE6\u60C5", onClose)),
    h("p", { className: "muted" }, `\u6A21\u578B ${detail.job?.modelId || "\u672A\u767B\u8BB0"} \xB7 ${detail.job?.workspaceRoot || ""} \xB7 \u4F1A\u8BDD\u72B6\u6001 ${detail.runtimeStatus || "\u2014"}`),
    (detail.runs || []).length === 0 ? h("p", { className: "muted" }, "\u8FD8\u6CA1\u6709\u8FD0\u884C\u8BB0\u5F55\u3002") : h(
      "table",
      null,
      h("thead", null, h("tr", null, ["\u5F00\u59CB\u65F6\u95F4", "\u89E6\u53D1", "\u72B6\u6001", "\u771F\u5B9E\u7ED3\u679C / \u9519\u8BEF", "\u4F1A\u8BDD"].map((l) => h("th", { key: l }, l)))),
      h("tbody", null, detail.runs.map((row) => h(
        "tr",
        { key: row.id },
        h("td", { "data-label": "\u5F00\u59CB\u65F6\u95F4" }, row.startedAt ? new Date(row.startedAt).toLocaleString("zh-CN") : "\u2014"),
        h("td", { "data-label": "\u89E6\u53D1" }, row.triggerKind === "manual" ? "\u624B\u52A8" : "\u5230\u70B9"),
        h("td", { "data-label": "\u72B6\u6001" }, jobStatusLabels[row.status] || row.status),
        h("td", { "data-label": "\u771F\u5B9E\u7ED3\u679C / \u9519\u8BEF" }, row.errorMessage ? h("span", { className: "error" }, row.errorMessage) : row.resultSummary || "\u2014"),
        h("td", { "data-label": "\u4F1A\u8BDD" }, row.threadId || "\u2014")
      )))
    )
  );
}
function JobsTable({ jobs, loading, busy, error, onDetail, onEdit, onPause, onEnable, onRunNow, onCancel, onCopy }) {
  if (loading) return h("p", { className: "juscite-schedule-empty", role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u5B9A\u65F6\u4EFB\u52A1\u2026");
  if (!jobs.length) return h("p", { className: "juscite-schedule-empty" }, error ? "\u5217\u8868\u6682\u4E0D\u53EF\u8BFB\u53D6\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002" : "\u8FD8\u6CA1\u6709\u5B9A\u65F6\u4EFB\u52A1\uFF1B\u70B9\u51FB\u53F3\u4E0A\u89D2\u300C\u65B0\u5EFA\u5B9A\u65F6\u4EFB\u52A1\u300D\u521B\u5EFA\u3002");
  return h(
    "table",
    null,
    h("thead", null, h("tr", null, ["\u4EFB\u52A1 / \u8282\u594F", "\u4E0B\u6B21\u8FD0\u884C", "\u6700\u8FD1\u72B6\u6001 / \u7ED3\u679C", "\u7248\u672C", "\u64CD\u4F5C"].map((l) => h("th", { key: l }, l)))),
    h("tbody", null, jobs.map((job) => h(
      "tr",
      { key: job.id, "data-job-id": job.id },
      h("td", { "data-label": "\u4EFB\u52A1 / \u8282\u594F" }, h("strong", null, job.title), h("small", null, (jobKinds.find(([k]) => k === job.schedule?.kind)?.[1] || job.schedule?.kind || "?") + (job.enabled ? " \xB7 \u542F\u7528\u4E2D" : " \xB7 \u5DF2\u6682\u505C"))),
      h("td", { "data-label": "\u4E0B\u6B21\u8FD0\u884C" }, job.nextRunAt || "\u2014", h("small", null, job.nextRunAt ? new Date(job.nextRunAt).toLocaleString("zh-CN") : job.schedule?.kind === "manual" ? "\u624B\u52A8\u89E6\u53D1" : job.enabled ? "\u5F85\u8BA1\u7B97" : "\u5DF2\u6682\u505C")),
      h("td", { "data-label": "\u6700\u8FD1\u72B6\u6001 / \u7ED3\u679C" }, h("small", null, jobStatusLabels[job.lastStatus] || job.lastStatus), job.lastMessage ? h("div", { className: "muted" }, job.lastMessage) : null),
      h("td", { "data-label": "\u7248\u672C" }, job.revision),
      h("td", { "data-label": "\u64CD\u4F5C" }, h(
        "div",
        { className: "juscite-schedule-actions" },
        button("\u8BE6\u60C5", () => onDetail(job), { disabled: busy }),
        button("\u7F16\u8F91", () => onEdit(job), { disabled: busy }),
        job.enabled ? button("\u6682\u505C", () => onPause(job), { disabled: busy }) : button("\u542F\u7528", () => onEnable(job), { disabled: busy }),
        button("\u7ACB\u5373\u8FD0\u884C", () => onRunNow(job), { disabled: busy }),
        ["queued", "running", "cancelling"].includes(job.lastStatus) ? button("\u53D6\u6D88\u5728\u9014", () => onCancel(job), { disabled: busy }) : null,
        job.lastThreadId ? button("\u590D\u5236\u4F1A\u8BDD ID", () => onCopy(job), { disabled: busy }) : null
      ))
    )))
  );
}
function ScheduledJobsTab({ TextToJobPanel: TextToJobPanel2 }) {
  const [data, setData] = useState(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null), [models, setModels] = useState([]), [modelError, setModelError] = useState(""), [detail, setDetail] = useState(null);
  const serial = useRef(0);
  const load = async () => {
    const seq = ++serial.current;
    try {
      const v = await request("/scheduled-jobs/list");
      if (seq === serial.current) {
        setData(v);
        setError("");
      }
    } catch (f) {
      if (seq === serial.current) {
        setData(null);
        setError(f.message);
      }
    } finally {
      if (seq === serial.current) setLoading(false);
    }
  };
  const run = async (work, msg) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const v = await work();
      if (msg) setNotice(msg);
      return v;
    } catch (f) {
      setError(f.message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, 5e3);
    return () => {
      clearInterval(t);
      serial.current++;
    };
  }, []);
  useEffect(() => {
    const onErr = (e) => {
      if (e?.detail) setError("\u5B9A\u65F6\u4EFB\u52A1\u4F1A\u8BDD\u63A5\u901A\u5931\u8D25\uFF1A" + e.detail);
    };
    window.addEventListener("juscite-schedule-jobs-admit-error", onErr);
    return () => window.removeEventListener("juscite-schedule-jobs-admit-error", onErr);
  }, []);
  useEffect(() => {
    let live = true;
    request("/v1/runtime/models", void 0, true).then((v) => {
      if (live) setModels(Array.isArray(v?.catalog?.entries) ? v.catalog.entries : []);
    }, (f) => {
      if (live) setModelError(f.message);
    });
    return () => {
      live = false;
    };
  }, []);
  const save = async (e) => {
    e.preventDefault();
    const v = await run(() => request(form.id ? "/scheduled-jobs/update" : "/scheduled-jobs/create", { ...form.id ? { id: form.id, expectedRevision: form.revision } : {}, title: form.title, prompt: form.prompt, workspaceRoot: form.workspaceRoot, modelId: form.modelId, mode: form.mode, schedule: jobScheduleFromForm(form), enabled: form.enabled !== false }), form.id ? "\u5B9A\u65F6\u4EFB\u52A1\u5DF2\u4FDD\u5B58\uFF0C\u65B0\u8282\u594F\u4ECE\u73B0\u5728\u8D77\u7B97" : "\u5B9A\u65F6\u4EFB\u52A1\u5DF2\u521B\u5EFA");
    if (v) {
      setForm(null);
      await load();
    }
  };
  const edit = (job) => {
    setForm(job ? jobToForm(job) : blankJob());
    setError("");
    setNotice("");
  };
  const cancelInFlight = async (job) => {
    const t = await run(() => request("/scheduled-jobs/get?id=" + encodeURIComponent(job.id)), "");
    if (!t) return;
    const inFlight = (t.runs || []).find((r) => ["queued", "running", "cancelling"].includes(r.status));
    if (!inFlight) {
      setNotice("\u8BE5\u4EFB\u52A1\u6CA1\u6709\u5728\u9014\u56DE\u5408");
      return;
    }
    await run(() => request("/scheduled-jobs/cancel-run", { runId: inFlight.id }), "\u5DF2\u8BF7\u6C42\u4E2D\u65AD\u5F53\u524D\u56DE\u5408\uFF1B\u7B49\u5F85\u771F\u5B9E\u7EC8\u6001\u540E\u6807\u8BB0");
    await load();
  };
  return h(
    "section",
    { className: "juscite-schedule-page", "aria-label": "\u5B9A\u65F6\u4EFB\u52A1" },
    h(
      "header",
      { className: "juscite-schedule-heading" },
      h("div", null, h("h1", null, "\u5B9A\u65F6\u4EFB\u52A1"), h("p", { className: "muted" }, data ? `\u5171 ${data.total} \u9879 \xB7 \u6267\u884C\u9700\u8981 Juscite \u6B63\u5728\u8FD0\u884C\u4E14\u5DF2\u767B\u5F55\uFF1B\u5173\u7A0B\u5E8F\u4E0D\u6267\u884C${data.runtimeStatus === "auth_paused" ? " \xB7 \u767B\u5F55\u5DF2\u6682\u505C\uFF0C\u91CD\u65B0\u767B\u5F55\u540E\u81EA\u52A8\u6062\u590D" : ""}` : loading ? "\u6B63\u5728\u8BFB\u53D6\u5B9A\u65F6\u4EFB\u52A1\u2026" : "\u5B9A\u65F6\u4EFB\u52A1\u6C47\u603B\u6682\u4E0D\u53EF\u7528")),
      h("div", { className: "juscite-schedule-actions" }, button("\u65B0\u5EFA\u5B9A\u65F6\u4EFB\u52A1", () => edit(), { className: "juscite-schedule-button primary", disabled: busy }))
    ),
    h(TextToJobPanel2, { models, onCreated: load }),
    data?.runtimeStatus === "auth_paused" && h("p", { role: "status", className: "notice" }, "\u540E\u53F0\u767B\u5F55\u5DF2\u6682\u505C\uFF08401/403\uFF09\uFF1A\u5DF2\u505C\u53D1\u65B0\u4EFB\u52A1\uFF1B\u91CD\u65B0\u8FDB\u5165\u5E94\u7528\u767B\u5F55\u540E\u5C06\u81EA\u52A8\u8865\u6700\u8FD1\u4E00\u8F6E\u3002"),
    error && h("p", { role: "alert", className: "error" }, error),
    notice && h("p", { role: "status", className: "notice" }, notice),
    modelError && h("p", { className: "muted" }, "\u6A21\u578B\u76EE\u5F55\u6682\u4E0D\u53EF\u8BFB\u53D6\uFF1A" + modelError),
    form && h(JobEditorForm, { form, models, busy, setForm, onSave: save }),
    h("div", { className: "juscite-schedule-table-wrap", "aria-busy": loading || busy }, h(JobsTable, {
      jobs: data?.items || [],
      loading,
      busy,
      error,
      onEdit: edit,
      onCancel: cancelInFlight,
      onDetail: async (job) => {
        const v = await run(() => request("/scheduled-jobs/get?id=" + encodeURIComponent(job.id)), "");
        if (v) {
          setDetail((c) => c?.job?.id === job.id ? null : v);
          await load();
        }
      },
      onPause: (job) => run(async () => {
        await request("/scheduled-jobs/pause", { id: job.id, expectedRevision: job.revision });
        await load();
      }, "\u5DF2\u6682\u505C\uFF1A\u5230\u70B9\u4E0D\u518D\u5F00\u65B0\u8F6E\uFF0C\u8FDB\u884C\u4E2D\u7684\u4E00\u8F6E\u4E0D\u4E2D\u65AD"),
      onEnable: (job) => run(async () => {
        await request("/scheduled-jobs/update", { id: job.id, expectedRevision: job.revision, enabled: true });
        await load();
      }, "\u5DF2\u542F\u7528\uFF0C\u4E0B\u6B21\u8FD0\u884C\u65F6\u95F4\u5DF2\u91CD\u7B97"),
      onRunNow: (job) => run(async () => {
        await request("/scheduled-jobs/run", { id: job.id, expectedRevision: job.revision, clientRunId: newClientRunId() });
        await load();
      }, "\u5DF2\u53D1\u8D77\u672C\u8F6E\u8FD0\u884C\uFF1B\u771F\u5B9E\u7ED3\u679C\u56DE\u586B\u540E\u663E\u793A"),
      onCopy: (job) => run(async () => {
        await navigator.clipboard.writeText(job.lastThreadId);
      }, "\u4F1A\u8BDD ID \u5DF2\u590D\u5236\uFF1B\u53EF\u5728\u5BF9\u8BDD\u5217\u8868\u4E2D\u67E5\u627E\u8BE5\u4F1A\u8BDD")
    })),
    detail && h(JobDetailPanel, { detail, onClose: () => setDetail(null) })
  );
}

// plugins/dsh-engine/schedule-links/client/case-schedule-tab.js
var import_react3 = __toESM(require("react"), 1);
var { useState: useState2, useEffect: useEffect2, useRef: useRef2 } = import_react3.default;
var caseScheduleKinds = { motion: "\u52A8\u8BAE", evidence: "\u8BC1\u636E", deadline: "\u671F\u9650\u8DDF\u8E2A", external: "\u7B49\u5F85\u5916\u90E8", meeting: "\u4F1A\u8BBF", other: "\u5176\u4ED6\u529E\u6848\u4E8B\u9879" };
var caseScheduleDueLabels = { due_at: "\u5230\u671F", waiting_on: "\u7B49\u8C01", waiting_since: "\u4ECE\u4F55\u65E5\u8D77\u7B49" };
function dueCell(row) {
  if (row.meta.due_type === "waiting_on") return `\u7B49 ${row.meta.waiting_on || "\u2014"}${row.meta.waiting_since ? `\uFF08\u81EA ${row.meta.waiting_since} \u8D77\uFF09` : ""}`;
  if (row.meta.due_type === "waiting_since") return `\u81EA ${row.meta.waiting_since || "\u2014"} \u8D77\u7B49`;
  return row.due_at || "\u672A\u5B9A\u65E5";
}
function CaseScheduleTable({ label, list, nameOfCase, actions }) {
  return h(
    "section",
    { "aria-label": label },
    h("h2", null, `${label}\uFF08${list.length}\uFF09`),
    list.length === 0 ? h("p", { className: "muted" }, "\u5F53\u524D\u7B5B\u9009\u4E0B\u6682\u65E0\u8BB0\u5F55\u3002") : h("div", { className: "juscite-schedule-table-wrap" }, h(
      "table",
      null,
      h("thead", null, h("tr", null, ["\u4E8B\u9879", "\u516D\u7C7B", "\u516B\u7C7B", "\u5230\u671F / \u7B49\u5F85", "\u6765\u6E90\u4F9D\u636E", "\u6765\u6E90\u6750\u6599", "\u5173\u8054\u6848\u4EF6", "\u64CD\u4F5C"].map((t) => h("th", { key: t }, t)))),
      h("tbody", null, list.map((row) => h(
        "tr",
        { key: row.id, "data-case-schedule-id": row.id },
        h("td", { "data-label": "\u4E8B\u9879" }, h("strong", null, row.title), row.note ? h("small", null, row.note) : null),
        h("td", { "data-label": "\u516D\u7C7B" }, caseScheduleKinds[row.meta.kind] || row.meta.kind || "\u2014", h("small", null, caseScheduleDueLabels[row.meta.due_type] || row.meta.due_type || "")),
        h("td", { "data-label": "\u516B\u7C7B" }, row.category || "\u5176\u4ED6"),
        h("td", { "data-label": "\u5230\u671F / \u7B49\u5F85" }, dueCell(row)),
        h("td", { "data-label": "\u6765\u6E90\u4F9D\u636E" }, row.meta.source_ref || "\u2014"),
        h("td", { "data-label": "\u6765\u6E90\u6750\u6599" }, row.origin ? `${row.origin.materialId || "\u2014"}${row.origin.revision !== void 0 && row.origin.revision !== null ? " \xB7 rev " + row.origin.revision : ""}` : "\u2014"),
        h("td", { "data-label": "\u5173\u8054\u6848\u4EF6" }, nameOfCase(row.case_id)),
        h("td", { "data-label": "\u64CD\u4F5C" }, actions(row))
      )))
    ))
  );
}
function ReminderEditor({ form, categories, busy, setForm, onSave }) {
  return h(
    "form",
    { className: "juscite-schedule-editor", "aria-label": "\u7F16\u8F91\u529E\u6848\u65E5\u7A0B\u63D0\u9192", onSubmit: onSave, onKeyDown: (e) => {
      if (e.key === "Escape" && !busy) setForm(null);
    } },
    h("h2", null, "\u63D0\u9192\u8BE6\u60C5 / \u7F16\u8F91"),
    h(
      "div",
      { className: "juscite-schedule-grid" },
      h("label", null, "\u6807\u9898", h("input", { required: true, value: form.title, onChange: (e) => setForm((c) => ({ ...c, title: e.target.value })) })),
      h("label", null, "\u516B\u7C7B", h("select", { "aria-label": "\u516B\u7C7B", value: form.category || "\u5176\u4ED6", onChange: (e) => setForm((c) => ({ ...c, category: e.target.value })) }, (categories.length ? categories : ["\u5176\u4ED6"]).map((v) => h("option", { key: v, value: v }, v)))),
      h("label", null, "\u5230\u671F\u65F6\u95F4", h("input", { value: form.due_at || "", onChange: (e) => setForm((c) => ({ ...c, due_at: e.target.value })), placeholder: "YYYY-MM-DD HH:mm\uFF1B\u7559\u7A7A=\u672A\u5B9A\u65E5" })),
      h("label", { className: "wide" }, "\u5907\u6CE8\uFF08\u6CD5\u5B9A\u4F9D\u636E\u539F\u6587\u7B49\uFF09", h("textarea", { rows: 2, value: form.note || "", onChange: (e) => setForm((c) => ({ ...c, note: e.target.value })) }))
    ),
    h("p", { className: "muted" }, `\u8BB0\u5F55\u7248\u672C ${form.revision}${form.origin ? ` \xB7 \u6765\u6E90\u6750\u6599 ${form.origin.materialId || "\u2014"}${form.origin.revision !== void 0 && form.origin.revision !== null ? " rev " + form.origin.revision : ""}` : ""}\uFF1B\u624B\u5F55\u975E\u65E5\u671F\u4E0E\u672A\u77E5\u7C7B\u578B\u4E0D\u4F1A\u88AB\u4F2A\u62A5\u4E3A\u6CD5\u5B9A\u671F\u9650\u3002`),
    h("div", { className: "juscite-schedule-actions" }, h("button", { type: "submit", className: "juscite-schedule-button primary", disabled: busy }, busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u4FEE\u6539"), button("\u53D6\u6D88\u7F16\u8F91", () => setForm(null), { disabled: busy }))
  );
}
function ReminderParsePanel({ parseText, setParseText, parsed, busy, onParse, onConfirm }) {
  return h(
    "section",
    { "aria-label": "\u6587\u672C\u89E3\u6790\u5EFA\u63D0\u9192\uFF08\u5019\u9009\u786E\u8BA4\u540E\u624D\u5165\u65E5\u7A0B\uFF09" },
    h("h2", null, "\u4ECE\u6587\u672C\u89E3\u6790\u63D0\u9192\u5019\u9009"),
    h("p", { className: "muted" }, "\u7C98\u8D34\u542B\u7EDD\u5BF9\u65E5\u671F\u4E0E\u65F6\u95F4\u7684\u6750\u6599\u6587\u672C\uFF1B\u5019\u9009\u5148\u9884\u89C8\uFF0C\u9010\u6761\u786E\u8BA4\u624D\u843D\u6B63\u5F0F\u65E5\u7A0B\uFF1B\u672A\u6307\u5B9A\u65F6\u95F4\u7684\u5019\u9009\u6807\u6CE8\u300C\u672A\u6307\u5B9A\u65F6\u95F4\uFF08\u53EF\u5168\u5929\uFF09\u300D\uFF0C\u4E0D\u81EA\u52A8\u8865 9 \u70B9\u3002"),
    h(
      "form",
      { onSubmit: (e) => {
        e.preventDefault();
        void onParse();
      } },
      h("textarea", { required: true, rows: 3, value: parseText, onChange: (e) => setParseText(e.target.value), "aria-label": "\u5F85\u89E3\u6790\u6587\u672C", placeholder: "\u4F8B\uFF1A2026\u5E7412\u670815\u65E5\u4E0A\u53489\u70B9\u5F00\u5EAD\uFF1B\u540C\u65E5\u4E0B\u534815\u70B9\u4F1A\u89C1\u5F53\u4E8B\u4EBA\u3002", style: { width: "100%", maxWidth: 880 } }),
      h("div", { className: "juscite-schedule-actions" }, h("button", { type: "submit", className: "juscite-schedule-button primary", disabled: busy || !parseText.trim() }, busy ? "\u89E3\u6790\u4E2D\u2026" : "\u89E3\u6790\u5019\u9009"))
    ),
    parsed?.unparsed?.length > 0 && h("p", { role: "note" }, "\u4EE5\u4E0B\u65E5\u671F\u7247\u6BB5\u65E0\u6CD5\u6784\u6210\u771F\u5B9E\u65E5\u5386\u65E5\u671F\uFF0C\u672A\u5165\u5019\u9009\uFF1A" + parsed.unparsed.map((r) => r.text).join("\u3001")),
    parsed?.candidates?.length ? h("ul", null, parsed.candidates.map((c, i) => h(
      "li",
      { key: i },
      h("strong", null, c.title),
      h("span", null, ` \xB7 ${c.date}${c.time ? " " + c.time : " \xB7 \u672A\u6307\u5B9A\u65F6\u95F4\uFF08\u53EF\u5168\u5929\uFF09"}`),
      c.confirmedEventId ? h("span", { className: "muted" }, " \xB7 \u5DF2\u5165\u65E5\u7A0B") : button("\u786E\u8BA4\u5165\u65E5\u7A0B", () => {
        void onConfirm(c);
      }, { disabled: busy })
    ))) : null
  );
}
function CaseScheduleTab({ caseId, setCaseId, cases, nameOfCase, onNavigateApplication }) {
  const [rows, setRows] = useState2(null), [kind, setKind] = useState2(""), [error, setError] = useState2(""), [notice, setNotice] = useState2(""), [busy, setBusy] = useState2(false), [loading, setLoading] = useState2(true);
  const [form, setForm] = useState2(null), [categories, setCategories] = useState2([]), [parseText, setParseText] = useState2(""), [parsed, setParsed] = useState2(null);
  const serial = useRef2(0);
  const load = async () => {
    const seq = ++serial.current;
    setLoading(true);
    try {
      const v = await request("/reminders?" + new URLSearchParams({ includeDone: "1", includeProposed: "1", ...caseId ? { caseId } : {}, limit: "500" }));
      if (seq === serial.current) {
        setRows(v.reminders || []);
        setError("");
      }
    } catch (f) {
      if (seq === serial.current) {
        setRows(null);
        setError(f.message);
      }
    } finally {
      if (seq === serial.current) setLoading(false);
    }
  };
  useEffect2(() => {
    void load();
    return () => {
      serial.current++;
    };
  }, [caseId]);
  useEffect2(() => {
    let live = true;
    request("/reminders/categories").then((v) => {
      if (live) setCategories(Array.isArray(v.categories) ? v.categories : []);
    }, () => {
      if (live) setCategories([]);
    });
    return () => {
      live = false;
    };
  }, []);
  const run = async (work, msg) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      if (msg) setNotice(msg);
      await load();
    } catch (f) {
      setError(f.status === 409 ? "\u8BE5\u8BB0\u5F55\u5DF2\u88AB\u5176\u4ED6\u7A97\u53E3\u4FEE\u6539\uFF08\u7248\u672C\u5DF2\u53D8\u66F4\uFF09\uFF0C\u5DF2\u91CD\u65B0\u8BFB\u53D6\uFF0C\u8BF7\u6838\u5BF9\u540E\u91CD\u8BD5\u3002" : f.message);
    } finally {
      setBusy(false);
    }
  };
  const filtered = (rows || []).filter((r) => kind === "" || r.meta.kind === kind);
  const pending = filtered.filter((r) => r.meta.state === "proposed" && !r.done), effective = filtered.filter((r) => r.meta.state !== "proposed" && !r.done), waiting = filtered.filter((r) => r.origin && r.meta.state !== "confirmed" && !r.done);
  const rowActions = (row) => h(
    "div",
    { className: "juscite-schedule-actions" },
    row.meta.state === "proposed" ? button("\u786E\u8BA4\u751F\u6548", () => run(() => request("/reminders/confirm", { id: row.id, expectedRevision: row.revision }), "\u5DF2\u786E\u8BA4\u751F\u6548\uFF1B\u8981\u6210\u4E3A\u771F\u5B9E\u6CD5\u5F8B\u671F\u9650/\u5EAD\u671F\u8BF7\u5230\u300C\u671F\u9650\u7BA1\u7406\u300D\u6216\u300C\u5F00\u5EAD\u65E5\u5386\u300D\u767B\u8BB0\u3002"), { disabled: busy }) : row.done ? button("\u64A4\u9500\u5B8C\u6210", () => run(() => request("/reminders/undo", { id: row.id }), "\u5DF2\u64A4\u9500\u5B8C\u6210\uFF1B\u8BB0\u5F55\u6062\u590D\u4E3A\u672A\u5B8C\u6210\u3002"), { disabled: busy }) : button("\u5B8C\u6210", () => run(() => request("/reminders/done", { id: row.id }), "\u5DF2\u6807\u4E3A\u5B8C\u6210\u3002"), { disabled: busy }),
    row.meta.state === "proposed" && button("\u9A73\u56DE", () => run(() => request("/reminders/delete", { id: row.id }), "\u5DF2\u9A73\u56DE\u8BE5\u5019\u9009\uFF1B\u4E0D\u8FDB\u6B63\u5F0F\u5217\u8868\uFF0C\u6765\u6E90\u6750\u6599\u4FDD\u7559\u4E0D\u53D8\u3002"), { disabled: busy }),
    button("\u8BE6\u60C5 / \u7F16\u8F91", () => {
      void run(async () => {
        setForm((await request("/reminders/item?id=" + encodeURIComponent(row.id))).reminder);
      }, "");
    }, { disabled: busy }),
    row.meta.source_ref && button("\u67E5\u6765\u6E90", () => {
      if (!onNavigateApplication || onNavigateApplication("juscite-cases-workbench", { caseId: row.case_id, sourceRef: row.meta.source_ref || void 0 }) === false) setError("\u6765\u6E90\u9875\u9762\u6682\u4E0D\u53EF\u7528\uFF1B\u6765\u6E90\u4F9D\u636E\u4ECD\u5B8C\u6574\u4FDD\u7559\u5728\u672C\u6761\u8BB0\u5F55\u91CC\u3002");
    }, { disabled: busy }),
    row.case_id && button("\u5B9A\u4F4D\u6848\u4EF6", () => {
      if (!onNavigateApplication || onNavigateApplication("juscite-cases-workbench", { caseId: row.case_id }) === false) setError("\u6848\u4EF6\u5165\u53E3\u6682\u4E0D\u53EF\u7528\uFF1B\u8BB0\u5F55\u4FDD\u7559\u4E0D\u53D8\u3002");
    }, { disabled: busy })
  );
  return h(
    "section",
    { className: "juscite-schedule-page", "aria-label": "\u529E\u6848\u65E5\u7A0B" },
    h(
      "header",
      { className: "juscite-schedule-heading" },
      h("div", null, h("h1", null, "\u529E\u6848\u65E5\u7A0B"), h("p", { className: "muted" }, rows ? `\u5F85\u786E\u8BA4 ${pending.length} \u6761 \xB7 \u7B49\u5F85\u6765\u6E90\u786E\u8BA4 ${waiting.length} \u6761 \xB7 \u5DF2\u751F\u6548 ${effective.length} \u6761 \xB7 \u5DF2\u5B8C\u6210 ${filtered.filter((r) => r.done).length} \u6761\uFF1B\u62DF\u529E\u4E0D\u8FDB\u771F\u5B9E\u671F\u9650/\u5EAD\u671F\u7EDF\u8BA1` : loading ? "\u6B63\u5728\u8BFB\u53D6\u529E\u6848\u65E5\u7A0B\u2026" : "\u529E\u6848\u65E5\u7A0B\u6682\u4E0D\u53EF\u7528")),
      h("div", { className: "juscite-schedule-actions" }, button("\u5237\u65B0", () => {
        void load();
      }, { disabled: loading || busy }))
    ),
    error && h("p", { role: "alert", className: "error" }, error),
    notice && h("p", { role: "status", className: "notice" }, notice),
    form && h(ReminderEditor, { form, categories, busy, setForm, onSave: (e) => {
      e.preventDefault();
      void run(async () => {
        await request("/reminders/update", { id: form.id, expectedRevision: form.revision, title: form.title, due_at: form.due_at, note: form.note, category: form.category });
        setForm(null);
      }, "\u5DF2\u4FDD\u5B58\uFF1B\u6539\u5230\u671F\u65F6\u95F4\u540E\u6309\u65B0\u65F6\u70B9\u63D0\u9192\uFF0C\u624B\u5F55\u65E5\u671F\u4E0D\u4F1A\u88AB\u5F53\u4F5C\u6CD5\u5B9A\u671F\u9650\u3002");
    } }),
    h(ReminderParsePanel, {
      parseText,
      setParseText,
      parsed,
      busy,
      onParse: () => run(async () => {
        const v = await request("/reminders/parse", { text: parseText });
        setParsed(v);
        if (!v.candidates?.length && !v.unparsed?.length) setNotice("\u672A\u4ECE\u6587\u672C\u89E3\u6790\u51FA\u5019\u9009\uFF1B\u53EA\u8BA4\u7EDD\u5BF9\u65E5\u671F\uFF08YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD / YYYY\u5E74MM\u6708DD\u65E5\uFF09\uFF0C\u76F8\u5BF9\u65E5\u671F\u4E0D\u731C\u3002");
      }, ""),
      onConfirm: (c) => run(async () => {
        if (c.confirmedEventId) {
          setNotice("\u8BE5\u5019\u9009\u5DF2\u5165\u65E5\u7A0B\uFF0C\u4E0D\u91CD\u590D\u521B\u5EFA\u3002");
          return;
        }
        ;
        await request("/events", { title: c.title, start: c.date + "T" + (c.time ?? "00:00") + ":00+08:00" });
        setParsed(await request("/reminders/parse", { text: parseText }));
      }, "\u5DF2\u786E\u8BA4\u5165\u65E5\u7A0B\uFF1B\u91CD\u8DD1\u76F8\u540C span \u4E0D\u4F1A\u518D\u51FA\u73B0\u786E\u8BA4\u5165\u53E3\u3002")
    }),
    h(
      "div",
      { className: "juscite-schedule-filters" },
      h("label", null, "\u516D\u7C7B\u7B5B\u9009", h("select", { "aria-label": "\u516D\u7C7B\u7B5B\u9009", value: kind, onChange: (e) => setKind(e.target.value) }, h("option", { value: "" }, "\u5168\u90E8\u516D\u7C7B"), Object.entries(caseScheduleKinds).map(([v, l]) => h("option", { key: v, value: v }, l)))),
      h("label", null, "\u6848\u4EF6\u7B5B\u9009", h("select", { "aria-label": "\u6848\u4EF6\u7B5B\u9009", value: caseId, onChange: (e) => setCaseId(e.target.value) }, h("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6"), cases.map((r) => h("option", { key: r.id, value: r.id }, r.title))))
    ),
    loading && !rows ? h("p", { className: "juscite-schedule-empty", role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u529E\u6848\u65E5\u7A0B\u2026") : h(
      import_react3.default.Fragment,
      null,
      h(CaseScheduleTable, { label: "\u5F85\u786E\u8BA4\uFF08\u6765\u6E90\u63D0\u53D6\u5019\u9009\uFF09", list: pending, nameOfCase, actions: rowActions }),
      h(CaseScheduleTable, { label: "\u7B49\u5F85\u6765\u6E90\u786E\u8BA4\uFF08\u6709\u6765\u6E90\u6750\u6599\u3001\u5C1A\u672A\u786E\u8BA4\u751F\u6548\uFF09", list: waiting, nameOfCase, actions: rowActions }),
      h(CaseScheduleTable, { label: "\u5DF2\u751F\u6548\u8BB0\u5F55", list: effective, nameOfCase, actions: rowActions })
    )
  );
}

// plugins/dsh-engine/schedule-links/client/deadlines-page.js
var { useState: useState3, useEffect: useEffect3, useRef: useRef3, useId } = import_react4.default;
var newDeadline = (v = {}) => ({
  title: "",
  mode: "manual",
  caseId: "",
  nodeId: "",
  dueDate: "",
  description: "",
  computation: { start: "", applicableOn: "", rule: { name: "", cat: "custom", unit: "day", n: "", from: "next", skip: true, law: "", desc: "" } },
  ...v
});
var calculationOf = (form) => ({ ...form.computation, rule: { ...form.computation.rule, n: Number(form.computation.rule.n) } });
function DeadlineEditorForm({ form, cases, nodes, preview, confirmed, setConfirmed, conflict, busy, heading, changeForm, changeComputation, changeRule, onPreview, onSave, onReload, onCancel, Evidence: Evidence2 }) {
  return h(
    "form",
    { className: "juscite-schedule-editor", "aria-labelledby": heading, onSubmit: onSave, onKeyDown: (e) => {
      if (e.key === "Escape" && !busy) onCancel();
    } },
    h("h2", { id: heading }, form.id ? "\u4FEE\u6539\u671F\u9650" : "\u767B\u8BB0\u671F\u9650"),
    h(
      "div",
      { className: "juscite-schedule-grid" },
      h(Field, { label: "\u627F\u529E\u6807\u8BC6", value: form.assignee || "", onChange: (e) => changeForm({ assignee: e.target.value }, false) }),
      h(Field, { label: "\u627F\u529E\u663E\u793A\u540D\uFF08\u81EA\u586B\uFF0C\u672A\u9A8C\u8BC1\uFF09", value: form.assigneeName || "", onChange: (e) => changeForm({ assigneeName: e.target.value }, false) }),
      h(Field, { label: "\u671F\u9650\u7C7B\u578B", value: form.type || "", onChange: (e) => changeForm({ type: e.target.value }, false) }),
      form.candidate && h(
        import_react4.default.Fragment,
        null,
        h(Evidence2, { row: form.candidate }),
        h("label", null, h("input", { type: "checkbox", required: true, checked: !!form.sourceConfirmed, onChange: (e) => changeForm({ sourceConfirmed: e.target.checked }, false) }), "\u5DF2\u6838\u5BF9\u6765\u6E90\u3001\u8D77\u7B97\u4E8B\u4EF6\u53CA\u671F\u95F4\uFF0C\u6309\u4E0B\u65B9\u5B9E\u9645\u4F9D\u636E\u9884\u89C8")
      ),
      h("label", { className: "wide" }, "\u671F\u9650\u6807\u9898", h("input", { required: true, autoFocus: true, value: form.title, onChange: (e) => changeForm({ title: e.target.value }, false) })),
      h("label", null, "\u5173\u8054\u6848\u4EF6", h("select", { "aria-label": "\u5173\u8054\u6848\u4EF6", value: form.caseId, disabled: !!form.candidate || !!form.origin, onChange: (e) => changeForm({ caseId: e.target.value, nodeId: "" }) }, h("option", { value: "" }, "\u672A\u5173\u8054\u6848\u4EF6"), cases.map((r) => h("option", { key: r.id, value: r.id }, r.title)))),
      h("label", null, "\u7A0B\u5E8F\u8282\u70B9", h("select", { "aria-label": "\u7A0B\u5E8F\u8282\u70B9", value: form.nodeId, disabled: !form.caseId, onChange: (e) => changeForm({ nodeId: e.target.value }) }, h("option", { value: "" }, "\u4E0D\u5173\u8054\u8282\u70B9"), nodes.map((n) => h("option", { key: n.id, value: n.id }, n.name)))),
      h("label", { className: "wide" }, "\u767B\u8BB0\u65B9\u5F0F", h("select", { "aria-label": "\u767B\u8BB0\u65B9\u5F0F", value: form.mode, disabled: !!form.candidate, onChange: (e) => changeForm({ mode: e.target.value }) }, h("option", { value: "manual" }, "\u6309\u5B9E\u9645\u901A\u77E5\u6216\u5DF2\u77E5\u65E5\u671F\u767B\u8BB0"), h("option", { value: "computed" }, "\u6309\u5DF2\u6838\u5BF9\u89C4\u5219\u63A8\u7B97\u5E76\u590D\u6838"))),
      form.mode === "computed" && h(
        import_react4.default.Fragment,
        null,
        h(Field, { label: "\u56FD\u5BB6\u4EE3\u7801", value: form.computation.country ?? "CN", onChange: (e) => changeComputation({ country: e.target.value.toUpperCase() }) }),
        h(Field, { label: "\u5730\u533A\u4EE3\u7801\uFF08\u7559\u7A7A\u4E3A\u5168\u56FD\uFF09", value: form.computation.region || "", onChange: (e) => changeComputation({ region: e.target.value || null }) })
      ),
      form.mode === "manual" ? h("label", null, "\u5230\u671F\u65E5", h("input", { required: true, type: "date", value: form.dueDate, onChange: (e) => changeForm({ dueDate: e.target.value }) })) : h(
        import_react4.default.Fragment,
        null,
        h("label", null, "\u8D77\u7B97\u65E5", h("input", { required: true, type: "date", value: form.computation.start, onChange: (e) => changeComputation({ start: e.target.value }) })),
        h("label", null, "\u89C4\u5219\u590D\u6838\u9002\u7528\u65F6\u70B9", h("input", { required: true, type: "date", value: form.computation.applicableOn, onChange: (e) => changeComputation({ applicableOn: e.target.value }) })),
        h("label", null, "\u89C4\u5219\u540D\u79F0", h("input", { required: true, value: form.computation.rule.name, onChange: (e) => changeRule({ name: e.target.value }) })),
        h("label", null, "\u671F\u95F4\u6570\u503C", h("input", { required: true, type: "number", min: 1, max: 1e5, step: 1, value: form.computation.rule.n, onChange: (e) => changeRule({ n: e.target.value }) })),
        h("label", null, "\u8BA1\u6570\u5355\u4F4D", h("select", { "aria-label": "\u8BA1\u6570\u5355\u4F4D", value: form.computation.rule.unit, onChange: (e) => changeRule({ unit: e.target.value }) }, h("option", { value: "day" }, "\u81EA\u7136\u65E5"), h("option", { value: "work_day" }, "\u5DE5\u4F5C\u65E5"))),
        h("label", null, "\u8D77\u7B97\u65B9\u5F0F", h("select", { "aria-label": "\u8D77\u7B97\u65B9\u5F0F", value: form.computation.rule.from, onChange: (e) => changeRule({ from: e.target.value }) }, h("option", { value: "next" }, "\u6B21\u65E5\u8D77\u7B97\uFF08\u8D77\u7B97\u65E5\u4E0D\u8BA1\u5165\uFF09"), h("option", { value: "same" }, "\u5F53\u65E5\u8D77\u7B97\uFF08\u987B\u6709\u9002\u7528\u4F9D\u636E\uFF09"))),
        h("label", { className: "wide" }, "\u5177\u4F53\u671F\u95F4\u4F9D\u636E\uFF08\u6761\u6587\u6216\u901A\u77E5\uFF09", h("input", { required: true, value: form.computation.rule.law, onChange: (e) => changeRule({ law: e.target.value }), placeholder: "\u586B\u5199\u89C4\u5B9A\u8BE5\u671F\u95F4\u6570\u503C\u548C\u8D77\u7B97\u65B9\u5F0F\u7684\u5B9E\u9645\u4F9D\u636E" })),
        h("label", { className: "wide inline" }, h("input", { type: "checkbox", checked: form.computation.rule.skip !== false, onChange: (e) => changeRule({ skip: e.target.checked }) }), "\u5C4A\u6EE1\u9047\u975E\u5DE5\u4F5C\u65E5\u987A\u5EF6\uFF08\u8BF7\u6838\u5BF9\u9002\u7528\u89C4\u5219\uFF09")
      ),
      h("label", { className: "wide" }, "\u767B\u8BB0\u8BF4\u660E", h("textarea", { value: form.description, onChange: (e) => changeForm({ description: e.target.value }, false), rows: 2 }))
    ),
    form.mode === "computed" && h(
      import_react4.default.Fragment,
      null,
      button(busy ? "\u8BFB\u53D6\u4E0E\u8BA1\u7B97\u4E2D\u2026" : "\u9884\u89C8\u671F\u95F4\u8BA1\u7B97", onPreview, { disabled: busy }),
      preview && h(Calculation, { value: preview }),
      preview && h("label", { className: "juscite-schedule-confirm" }, h("input", { type: "checkbox", checked: confirmed, onChange: (e) => setConfirmed(e.target.checked) }), "\u6211\u5DF2\u6838\u5BF9\u89C4\u5219\u3001\u8D77\u7B97\u4E8B\u5B9E\u3001\u9002\u7528\u65F6\u70B9\u548C\u65E5\u5386\u6765\u6E90\uFF0C\u786E\u8BA4\u7528\u4E8E\u672C\u6848\u3002")
    ),
    conflict && form.id && button("\u6309\u5F53\u524D\u8BB0\u5F55\u91CD\u8F7D\u8868\u5355", onReload),
    h("div", { className: "juscite-schedule-actions" }, h("button", { type: "submit", className: "juscite-schedule-button primary", disabled: busy || form.mode === "computed" && (!preview || !confirmed) }, busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u786E\u8BA4\u4FDD\u5B58\u671F\u9650"), button("\u53D6\u6D88\u7F16\u8F91", onCancel, { disabled: busy }))
  );
}
function DeadlineListAndDetail({ detail, setDetail, data, status, windowMode, caseId, query, cases, page, pages, loading, busy, error, nameOfCase, actions, pick, setStatus, setWindowMode, setCaseId, setQuery, load, setData, setLoading, setPage, onNavigateApplication, setError }) {
  return h(
    import_react4.default.Fragment,
    null,
    detail && h(
      "article",
      { className: "juscite-schedule-detail", "aria-label": "\u671F\u9650\u8BE6\u60C5" },
      h("header", { className: "juscite-schedule-heading" }, h("h2", null, detail.deadline?.title || detail.legacyEvent?.title), button("\u6536\u8D77\u8BE6\u60C5", () => setDetail(null))),
      detail.deadline ? h(
        import_react4.default.Fragment,
        null,
        h("p", null, `${detail.deadline.dueDate} \xB7 ${states[detail.deadline.status]} \xB7 ${nameOfCase(detail.deadline.caseId)} \xB7 ${detail.deadline.calculation ? "\u671F\u95F4\u63A8\u7B97\uFF0C\u7ECF\u7528\u6237\u786E\u8BA4" : "\u4EBA\u5DE5\u767B\u8BB0\uFF0C\u672A\u81EA\u52A8\u8BA4\u5B9A\u6CD5\u5F8B\u4F9D\u636E"}`),
        detail.deadline.description && h("p", null, detail.deadline.description),
        actions(detail.deadline),
        h(Calculation, { value: detail.deadline.calculation }),
        h("details", null, h("summary", null, `\u4FEE\u6539\u4E0E\u590D\u6838\u5386\u53F2\uFF08${detail.history?.length || 0}\uFF09`), detail.history?.map((entry, idx) => h("details", { key: idx, className: "juscite-schedule-history" }, h("summary", null, `${new Date(entry.at).toLocaleString()} \xB7 ${entry.kind} \xB7 ${entry.before?.dueDate || "\u672A\u767B\u8BB0"} \u2192 ${entry.after.dueDate}`), h("p", null, `${states[entry.after.status]} \xB7 ${entry.after.title}`), h(Calculation, { value: entry.after.calculation }))))
      ) : h(import_react4.default.Fragment, null, h("p", null, detail.note), h("p", null, "\u539F\u65E5\u7A0B\u65F6\u95F4\uFF1A" + detail.legacyEvent.start), button("\u5728\u65E5\u5386\u67E5\u770B\u539F\u65E5\u7A0B", () => {
        if (!onNavigateApplication || onNavigateApplication("hearing-calendar", { sourceId: detail.legacyEvent.id }) === false) setError("\u65E5\u5386\u5165\u53E3\u5C1A\u672A\u5C31\u7EEA\uFF0C\u5386\u53F2\u65E5\u7A0B\u4FDD\u7559\u4E0D\u53D8");
      }))
    ),
    h(
      "div",
      { className: "juscite-schedule-filters" },
      h("label", null, "\u72B6\u6001\u7B5B\u9009", h("select", { "aria-label": "\u72B6\u6001\u7B5B\u9009", value: status, onChange: (e) => {
        pick(setStatus, e.target.value, status);
        if (e.target.value !== "queued") setWindowMode("");
      } }, [["queued", "\u672A\u5B8C\u6210"], ["done", "\u5DF2\u5B8C\u6210"], ["cancelled", "\u5DF2\u53D6\u6D88"], ["all", "\u5168\u90E8"]].map(([v, l]) => h("option", { key: v, value: v }, l)))),
      h("label", null, "\u671F\u9650\u7A97\u53E3", h("select", { "aria-label": "\u671F\u9650\u7A97\u53E3", value: windowMode, onChange: (e) => {
        pick(setWindowMode, e.target.value, windowMode);
        if (e.target.value) setStatus("queued");
      } }, h("option", { value: "" }, "\u5168\u90E8\u65E5\u671F"), h("option", { value: "seven" }, "\u4E34\u671F\uFF08\u5269\u4F590\u81F37\u5929\uFF09"), h("option", { value: "overdue" }, "\u5DF2\u903E\u671F"))),
      h("label", null, "\u6848\u4EF6\u7B5B\u9009", h("select", { "aria-label": "\u6848\u4EF6\u7B5B\u9009", value: caseId, onChange: (e) => pick(setCaseId, e.target.value, caseId) }, h("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6"), cases.map((r) => h("option", { key: r.id, value: r.id }, r.title)))),
      h("label", null, "\u641C\u7D22\u671F\u9650", h("input", { value: query, onChange: (e) => pick(setQuery, e.target.value, query), placeholder: "\u6807\u9898\u6216\u8BF4\u660E" })),
      button("\u5237\u65B0", () => {
        void load();
      }, { disabled: loading || busy })
    ),
    h("div", { className: "juscite-schedule-table-wrap", "aria-busy": loading || busy }, loading ? h("p", { className: "juscite-schedule-empty", role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u671F\u9650\u2026") : data?.deadlines.length ? h(
      "table",
      null,
      h("thead", null, h("tr", null, ["\u671F\u9650 / \u767B\u8BB0\u65B9\u5F0F", "\u5230\u671F / \u5269\u4F59", "\u5173\u8054\u6848\u4EF6", "\u72B6\u6001", "\u64CD\u4F5C"].map((l) => h("th", { key: l }, l)))),
      h("tbody", null, data.deadlines.map((d) => h(
        "tr",
        { key: d.id, "data-deadline-id": d.id },
        h("td", { "data-label": "\u671F\u9650" }, h("strong", null, d.title), h("small", null, [d.type, d.assignee, d.assigneeName].filter(Boolean).join(" \xB7 ")), h("small", null, d.calculation ? "\u671F\u95F4\u63A8\u7B97\uFF0C\u7ECF\u7528\u6237\u786E\u8BA4" : "\u4EBA\u5DE5\u767B\u8BB0")),
        h("td", { "data-label": "\u5230\u671F / \u5269\u4F59", className: d.remainingDays < 0 ? "error" : "" }, d.dueDate, h("small", null, d.remainingDays === null ? "\u2014" : d.remainingDays < 0 ? `\u903E\u671F ${-d.remainingDays} \u5929` : d.remainingDays === 0 ? "\u4ECA\u5929\u5230\u671F" : `\u5269\u4F59 ${d.remainingDays} \u5929`)),
        h("td", { "data-label": "\u5173\u8054\u6848\u4EF6" }, nameOfCase(d.caseId)),
        h("td", { "data-label": "\u72B6\u6001" }, states[d.status]),
        h("td", { "data-label": "\u64CD\u4F5C" }, actions(d))
      )))
    ) : h("p", { className: "juscite-schedule-empty" }, error ? "\u5217\u8868\u6682\u4E0D\u53EF\u8BFB\u53D6\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002" : "\u5F53\u524D\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u671F\u9650\uFF1B\u53EF\u767B\u8BB0\u671F\u9650\u6216\u8C03\u6574\u7B5B\u9009\u3002")),
    h(
      "footer",
      { className: "juscite-schedule-footer" },
      h("span", null, loading ? "\u6B63\u5728\u8BFB\u53D6\u672C\u9875\u2026" : data ? `\u5171 ${data.total} \u9879 \xB7 \u7B2C ${page} / ${pages} \u9875` : "\u672A\u80FD\u8BFB\u53D6\u5217\u8868"),
      h("div", { className: "juscite-schedule-actions" }, button("\u4E0A\u4E00\u9875", () => {
        setData(null);
        setLoading(true);
        setPage(page - 1);
      }, { disabled: loading || page <= 1 }), button("\u4E0B\u4E00\u9875", () => {
        setData(null);
        setLoading(true);
        setPage(page + 1);
      }, { disabled: loading || page >= pages }))
    )
  );
}
function useDeadlinesNavigation({ navigationTarget, caseId, status, page, setTab, setDetail, setForm, setPreview, setConfirmed, setNotice, setError, setData, setLoading, setCaseId, setStatus, setPage }) {
  useEffect3(() => {
    let active = true;
    const target = navigationTarget;
    if (target?.view === "case-schedule") setTab("case-schedule");
    if (target?.sourceId) void (async () => {
      try {
        let value;
        try {
          value = await request("/deadlines/item?" + new URLSearchParams({ id: target.sourceId, ...target.caseId ? { caseId: target.caseId } : {} }));
        } catch (f) {
          if (f.status !== 404 || !target.caseId) throw f;
          const source = await caseRead(target.caseId), node = source.nodes?.find((r) => r.id === target.sourceId && r.caseId === target.caseId);
          if (!node) throw new Error("\u6240\u9009\u6848\u4EF6\u4E2D\u6CA1\u6709\u6B64\u671F\u9650\u6216\u7A0B\u5E8F\u8282\u70B9\uFF0C\u672A\u6253\u5F00\u5176\u4ED6\u6848\u4EF6");
          const linked = await request("/deadlines?" + new URLSearchParams({ caseId: target.caseId, nodeId: node.id, status: "all" }));
          if (linked.deadlines.length) value = await request("/deadlines/item?id=" + encodeURIComponent(linked.deadlines[0].id));
          else if (active) {
            setForm(newDeadline({ title: node.name + "\u671F\u9650", caseId: target.caseId, nodeId: node.id }));
            setPreview(null);
            setConfirmed(false);
            setNotice("\u8BE5\u7A0B\u5E8F\u8282\u70B9\u5C1A\u672A\u767B\u8BB0\u671F\u9650\uFF1B\u8BF7\u6309\u5B9E\u9645\u901A\u77E5\u6216\u5DF2\u6838\u5BF9\u89C4\u5219\u586B\u5199\uFF0C\u4E0D\u81EA\u52A8\u6CBF\u7528\u5DE5\u4F5C\u6E05\u5355\u65E5\u671F\u3002");
          }
        }
        if (active) {
          if (value) setDetail(value);
          if (caseId !== (target.caseId || "") || status !== "all" || page !== 1) {
            setData(null);
            setLoading(true);
          }
          ;
          setCaseId(target.caseId || "");
          setStatus("all");
          setPage(1);
        }
      } catch (f) {
        if (active) setError(f.message);
      }
    })();
    else if (target?.caseId) {
      if (caseId !== target.caseId) {
        setData(null);
        setLoading(true);
      }
      ;
      setCaseId(target.caseId);
      setPage(1);
    }
    return () => {
      active = false;
    };
  }, [navigationTarget?.sourceId, navigationTarget?.caseId, navigationTarget?.view]);
}
function DeadlinesPage({ navigationTarget, onNavigateApplication, ScanPanel: ScanPanel2, Advanced: Advanced2, Evidence: Evidence2, TextToJobPanel: TextToJobPanel2 } = {}) {
  const [data, setData] = useState3(null), [status, setStatus] = useState3("queued"), [windowMode, setWindowMode] = useState3(""), [caseId, setCaseId] = useState3(navigationTarget?.caseId || "");
  const [query, setQuery] = useState3(""), [page, setPage] = useState3(1), [cases, setCases] = useState3([]), [caseError, setCaseError] = useState3(""), [nodes, setNodes] = useState3([]);
  const [form, setForm] = useState3(null), [preview, setPreview] = useState3(null), [confirmed, setConfirmed] = useState3(false), [detail, setDetail] = useState3(null);
  const [error, setError] = useState3(""), [notice, setNotice] = useState3(""), [busy, setBusy] = useState3(false), [loading, setLoading] = useState3(true), [conflict, setConflict] = useState3(false);
  const [trayEnabled, setTrayEnabled] = useState3(() => readTrayEnabled()), [summary, setSummary] = useState3(null), [filters, setFilters] = useState3({}), [tab, setTab] = useState3("deadlines");
  const serial = useRef3(0), nodeSerial = useRef3(0), heading = useId();
  const nameOfCase = (id) => cases.find((r) => r.id === id)?.title || (id ? "\u5173\u8054\u6848\u4EF6 \xB7 " + id.slice(-6) : "\u672A\u5173\u8054\u6848\u4EF6");
  const load = async () => {
    const seq = ++serial.current;
    setLoading(true);
    try {
      const v = await request("/deadlines?" + new URLSearchParams({ ...filters, status, window: windowMode, caseId, q: query, page, pageSize: 20 }));
      if (serial.current === seq) {
        setData(v);
        setError("");
        reportReminderTrayStatus(Number.isInteger(v?.unviewedCount) ? v.unviewedCount : 0, trayEnabled);
      }
    } catch (f) {
      if (serial.current === seq) {
        setError(f.message);
        if (f.status === 401) reportReminderTrayStatus(0, false);
      }
    } finally {
      if (serial.current === seq) setLoading(false);
    }
  };
  const open = async (id) => {
    const v = await request("/deadlines/item?id=" + encodeURIComponent(id));
    setDetail(v);
    return v;
  };
  const loadSummary = async () => {
    try {
      setSummary(await request("/reminders/summary"));
    } catch {
      setSummary(null);
    }
  };
  useEffect3(() => {
    void loadSummary();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") void loadSummary();
    }, 3e4);
    return () => clearInterval(t);
  }, []);
  useEffect3(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, 3e4);
    return () => {
      clearInterval(t);
      serial.current++;
    };
  }, [filters, status, windowMode, caseId, query, page]);
  useEffect3(() => {
    let a = true;
    request("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases", void 0, true).then((v) => {
      if (a) setCases(v.cases || []);
    }, (f) => {
      if (a) setCaseError(f.message);
    });
    return () => {
      a = false;
    };
  }, []);
  useEffect3(() => {
    const s = ++nodeSerial.current;
    setNodes([]);
    if (form?.caseId) caseRead(form.caseId).then((v) => {
      if (nodeSerial.current === s) {
        setNodes(v.nodes || []);
        setCaseError("");
      }
    }, (f) => {
      if (nodeSerial.current === s) setCaseError(f.message);
    });
    return () => {
      nodeSerial.current++;
    };
  }, [form?.caseId]);
  useDeadlinesNavigation({ navigationTarget, caseId, status, page, setTab, setDetail, setForm, setPreview, setConfirmed, setNotice, setError, setData, setLoading, setCaseId, setStatus, setPage });
  const run = async (action, msg) => {
    setBusy(true);
    setError("");
    setNotice("");
    setConflict(false);
    try {
      const v = await action();
      setNotice(msg);
      return v;
    } catch (f) {
      setError(f.message);
      setConflict(f.status === 409);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const edit = (d) => {
    setForm(d ? newDeadline({ ...d, expectedRevision: d.revision, caseId: d.caseId || "", nodeId: d.nodeId || "", mode: d.calculation ? "computed" : "manual", ...d.calculation ? { computation: d.calculation.input } : {} }) : newDeadline({ caseId }));
    setPreview(null);
    setConfirmed(false);
    setError("");
    setNotice("");
    setConflict(false);
  };
  const changeForm = (p, rec = true) => {
    setForm((c) => ({ ...c, ...p }));
    if (rec) {
      setPreview(null);
      setConfirmed(false);
    }
  };
  const save = async (e) => {
    e.preventDefault();
    if (form.mode === "computed" && (!preview || !confirmed)) {
      setError("\u8BF7\u5148\u9884\u89C8\u5E76\u590D\u6838\u5F53\u524D\u8BA1\u7B97\u7ED3\u679C");
      return;
    }
    const v = await run(() => request("/deadlines/save", { id: form.id, expectedRevision: form.expectedRevision, title: form.title, description: form.description, type: form.type || void 0, assignee: form.assignee, assigneeName: form.assigneeName, candidate: form.candidate, sourceConfirmed: form.sourceConfirmed, caseId: form.caseId, nodeId: form.nodeId, mode: form.mode, dueDate: form.dueDate, ...form.mode === "computed" ? { computation: calculationOf(form), confirmed, reviewedDue: preview.result.due, reviewedInput: preview.input, reviewedCalendars: preview.calendars } : {} }), "\u671F\u9650\u5DF2\u4FDD\u5B58");
    if (v) {
      setForm(null);
      window.dispatchEvent(new Event("juscite-business-facts-changed"));
      await load();
      try {
        await open(v.deadline.id);
        if (v.preserved) setNotice("\u8BE5\u8282\u70B9\u5DF2\u6709\u671F\u9650\uFF0C\u5DF2\u4FDD\u7559\u539F\u8BB0\u5F55\uFF1B\u8BF7\u6253\u5F00\u539F\u8BB0\u5F55\u4FEE\u6539\u6216\u6062\u590D\u3002");
      } catch (f) {
        setError("\u671F\u9650\u5DF2\u4FDD\u5B58\uFF1B\u8BE6\u60C5\u91CD\u8BFB\u672A\u5B8C\u6210\uFF1A" + f.message);
      }
    }
  };
  const changeState = (d) => (next) => run(async () => {
    await request("/deadlines/state", { id: d.id, status: next, expectedRevision: d.revision });
    await load();
    if (detail?.deadline?.id === d.id) await open(d.id);
    window.dispatchEvent(new Event("juscite-business-facts-changed"));
  }, next === "queued" ? "\u671F\u9650\u5DF2\u6062\u590D" : next === "done" ? "\u671F\u9650\u5DF2\u6807\u4E3A\u5B8C\u6210" : "\u671F\u9650\u5DF2\u53D6\u6D88");
  const actions = (d) => h(
    "div",
    { className: "juscite-schedule-actions" },
    button("\u8BE6\u60C5 / \u8F68\u8FF9", () => run(() => open(d.id), "")),
    button("\u7F16\u8F91", () => edit(d), { disabled: busy }),
    d.status === "queued" ? button("\u5B8C\u6210", () => changeState(d)("done"), { disabled: busy }) : button("\u6062\u590D", () => changeState(d)("queued"), { disabled: busy }),
    d.status === "queued" && button("\u53D6\u6D88\u671F\u9650", () => changeState(d)("cancelled"), { disabled: busy }),
    d.caseId && button("\u5173\u8054\u6848\u4EF6", () => {
      if (!onNavigateApplication || onNavigateApplication("juscite-cases-workbench", { caseId: d.caseId, ...d.nodeId ? { sourceId: d.nodeId } : {} }) === false) setError("\u5173\u8054\u6848\u4EF6\u5165\u53E3\u6682\u4E0D\u53EF\u7528\uFF0C\u4FDD\u5B58\u7684\u671F\u9650\u4E0D\u53D8");
    }, { disabled: busy })
  );
  const pick = (setter, v, prev) => {
    if (v === prev && page === 1) return;
    setData(null);
    setLoading(true);
    setter(v);
    setPage(1);
  };
  const openReminderTarget = async (entry) => {
    try {
      await request("/reminders/viewed", { eventId: entry.deadlineId });
    } catch (f) {
      setError("\u5DF2\u8BFB\u56DE\u6267\u672A\u843D\u8D26\uFF08\u4FDD\u6301\u672A\u67E5\u770B\uFF09\uFF1A" + f.message);
    }
    void loadSummary();
    if (!onNavigateApplication || onNavigateApplication("butler-deadlines", { sourceId: entry.deadlineId, ...entry.caseId ? { caseId: entry.caseId } : {} }) === false) {
      try {
        await open(entry.deadlineId);
      } catch (f) {
        setError("\u671F\u9650\u5B9A\u4F4D\u672A\u5B8C\u6210\uFF1A" + f.message);
      }
    }
  };
  const deadlinesPanel = h(
    "section",
    { className: "juscite-schedule-page", "aria-label": "\u671F\u9650\u7BA1\u7406" },
    h(
      "header",
      { className: "juscite-schedule-heading" },
      h("div", null, h("h1", null, "\u671F\u9650\u7BA1\u7406"), h("p", { className: "muted" }, data ? `\u5F53\u524D\u7B5B\u9009 ${data.total} \u9879 \xB7 \u65E5\u671F\u7531\u4EBA\u5DE5\u767B\u8BB0\u6216\u590D\u6838\u786E\u8BA4` : loading ? "\u6B63\u5728\u8BFB\u53D6\u671F\u9650\u2026" : "\u671F\u9650\u6C47\u603B\u6682\u4E0D\u53EF\u7528")),
      h("div", { className: "juscite-schedule-actions" }, h("label", { className: "juscite-schedule-tray-toggle" }, h("input", { type: "checkbox", checked: trayEnabled, onChange: (e) => {
        const en = Boolean(e.target.checked);
        setTrayEnabled(en);
        try {
          window.localStorage?.setItem(TRAY_ENABLED_STORAGE_KEY, en ? "true" : "false");
        } catch {
        }
        ;
        reportReminderTrayStatus(Number.isInteger(data?.unviewedCount) ? data.unviewedCount : 0, en);
      } }), " \u6258\u76D8\u672A\u8BFB\u63D0\u793A"), button("\u767B\u8BB0\u671F\u9650", () => edit(), { className: "juscite-schedule-button primary", disabled: busy }))
    ),
    error && h("p", { role: "alert", className: "error" }, error),
    notice && h("p", { role: "status", className: "notice" }, notice),
    summary && Number(summary.unviewedCount) > 0 && h(
      "section",
      { className: "juscite-schedule-detail", "aria-label": "\u63D0\u9192\u6458\u8981", role: "status" },
      h("p", null, `${summary.unviewedCount} \u6761\u672A\u67E5\u770B \xB7 ${summary.deadlineCount} \u4E2A\u671F\u9650`),
      h("div", { className: "juscite-schedule-actions" }, (summary.deadlines || []).map((en) => button(`${en.title || en.deadlineId}\uFF08${en.count} \u6761\u672A\u67E5\u770B\uFF09`, () => {
        void openReminderTarget(en);
      }, { key: en.deadlineId, disabled: busy })), button("\u53EA\u770B\u6982\u89C8", () => {
        void loadSummary();
      }, { disabled: busy }))
    ),
    h(ScanPanel2, { cases, accept: (row) => {
      setForm(newDeadline({ caseId: row.caseId, candidate: row, title: row.title, description: row.quote, mode: "computed" }));
      setPreview(null);
      setConfirmed(false);
      setError("");
      setDetail(null);
    } }),
    detail?.deadline?.origin && h("article", null, h("p", null, detail.deadline.stale ? "\u6765\u6E90\u5DF2\u53D8\u5316\uFF08stale\uFF09\uFF0C\u4FDD\u7559\u5DF2\u767B\u8BB0\u65E5\u671F\uFF0C\u8BF7\u4EBA\u5DE5\u6838\u5BF9" : "\u5DF2\u590D\u8BFB\u767B\u8BB0\u6765\u6E90"), h(Evidence2, { row: detail.deadline.origin })),
    h(Advanced2, { filters, change: (v) => pick(setFilters, v, filters), path: "/deadlines", params: { status, window: windowMode, caseId, q: query } }),
    caseError && h("p", { className: "muted" }, "\u6848\u4EF6\u6216\u8282\u70B9\u6E05\u5355\u6682\u4E0D\u53EF\u8BFB\u53D6\uFF1A" + caseError),
    form && h(DeadlineEditorForm, { form, cases, nodes, preview, confirmed, setConfirmed, conflict, busy, heading, changeForm, changeComputation: (p) => changeForm({ computation: { ...form.computation, ...p } }), changeRule: (p) => changeForm({ computation: { ...form.computation, rule: { ...form.computation.rule, ...p } } }), onPreview: () => run(async () => {
      const v = await request("/deadlines/preview", { ...calculationOf(form), caseId: form.caseId, nodeId: form.nodeId });
      setPreview(v.calculation);
      setConfirmed(false);
    }, "\u5DF2\u53D6\u5F97\u5F53\u524D\u9884\u89C8\uFF0C\u8BF7\u6838\u5BF9\u540E\u786E\u8BA4\u4FDD\u5B58"), onSave: save, onReload: () => run(async () => edit((await request("/deadlines/item?id=" + encodeURIComponent(form.id))).deadline), "\u5DF2\u91CD\u8F7D\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9"), onCancel: () => setForm(null), Evidence: Evidence2 }),
    h(DeadlineListAndDetail, { detail, setDetail, data, status, windowMode, caseId, query, cases, page, pages: Math.max(1, Math.ceil((data?.total || 0) / 20)), loading, busy, error, nameOfCase, actions, pick, setStatus, setWindowMode, setCaseId, setQuery, load, setData, setLoading, setPage, onNavigateApplication, setError })
  );
  return h(
    import_react4.default.Fragment,
    null,
    h(
      "div",
      { className: "juscite-calendar-tabs", role: "tablist", "aria-label": "\u671F\u9650\u4E0E\u5B9A\u65F6\u4EFB\u52A1" },
      button("\u671F\u9650\u7BA1\u7406", () => setTab("deadlines"), { role: "tab", "aria-selected": tab === "deadlines" }),
      button("\u529E\u6848\u65E5\u7A0B", () => setTab("case-schedule"), { role: "tab", "aria-selected": tab === "case-schedule" }),
      button("\u5B9A\u65F6\u4EFB\u52A1", () => setTab("jobs"), { role: "tab", "aria-selected": tab === "jobs" })
    ),
    tab === "jobs" ? h(ScheduledJobsTab, { TextToJobPanel: TextToJobPanel2 }) : tab === "case-schedule" ? h(CaseScheduleTab, { caseId, cases, nameOfCase, onNavigateApplication, setCaseId }) : deadlinesPanel
  );
}

// plugins/dsh-engine/schedule-links/client/hearing-calendar.js
var import_react5 = __toESM(require("react"), 1);
var { useState: useState4, useEffect: useEffect4, useRef: useRef4 } = import_react5.default;
var blankHearing = (v) => ({ caseId: "", type: "\u5F00\u5EAD", date: "", time: "", court: "", courtroom: "", chiefJudge: "", judge: "", clerk: "", notes: "", ...v });
var CONFLICT_REASONS = {
  both_changed: "\u672C\u673A\u4E0E\u8FDC\u7AEF\u5747\u6709\u4FEE\u6539\uFF0C\u4FDD\u7559\u53CC\u65B9\u5185\u5BB9",
  remote_changed_during_write: "\u5199\u5165\u524D\u8FDC\u7AEF\u518D\u6B21\u4FEE\u6539\uFF0C\u672A\u8986\u76D6",
  remote_deleted_local_changed: "\u8FDC\u7AEF\u5220\u9664\u800C\u672C\u673A\u6709\u4FEE\u6539\uFF0C\u672A\u81EA\u52A8\u53D6\u6D88",
  etag_unavailable: "\u8FDC\u7AEF\u7F3A\u5C11\u5E76\u53D1\u7248\u672C\uFF0C\u672A\u5F3A\u884C\u5199\u5165",
  no_synchronization_baseline: "\u7F3A\u5C11\u53EF\u6838\u5BF9\u7684\u540C\u6B65\u57FA\u7EBF\uFF0C\u8BF7\u6838\u5BF9\u4E24\u7AEF\u8BB0\u5F55"
};
function RescheduleModal({ initial, save, close, busy, error }) {
  const [value, setValue] = useState4(initial);
  const set = (k, next) => setValue((p) => ({ ...p, [k]: next }));
  return h(
    CalendarModal,
    { title: "\u4EBA\u5DE5\u6539\u671F \xB7 " + ((value.hearing.caseTitle || "\u672A\u5173\u8054\u6848\u4EF6") + " \xB7 " + (value.hearing.type || "\u5EAD\u671F")), close: () => {
      if (!busy) close();
    } },
    h(
      "form",
      { onSubmit: (e) => {
        e.preventDefault();
        save(value);
      } },
      h("p", { className: "muted" }, "\u4EBA\u5DE5\u65E5\u671F\u4EC5\u5728\u672C\u673A\u751F\u6548\uFF1A\u62BD\u53D6\u5237\u65B0\u540E\u4E0D\u88AB\u8986\u76D6\uFF0C\u53EF\u968F\u65F6\u6062\u590D\u62BD\u53D6\u6E90\u503C\u3002\u4EE5\u6CD5\u9662\u901A\u77E5\u4E3A\u51C6\u3002"),
      h(
        "div",
        { className: "juscite-schedule-grid" },
        h(Field, { label: "\u4EBA\u5DE5\u65E5\u671F", type: "date", required: true, value: value.date, onChange: (e) => set("date", e.target.value) }),
        h(Field, { label: "\u65F6\u95F4\uFF08\u5317\u4EAC\u65F6\u95F4\uFF0C\u53EF\u6CBF\u7528\u539F\u65F6\u523B\uFF09", type: "time", required: true, value: value.time, onChange: (e) => set("time", e.target.value) })
      ),
      error && h("p", { role: "alert", className: "error" }, error),
      h("div", { className: "juscite-schedule-actions" }, h("button", { type: "submit", className: "juscite-schedule-button primary", disabled: busy }, busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u786E\u8BA4\u4EBA\u5DE5\u6539\u671F"), button("\u53D6\u6D88", close, { disabled: busy }))
    )
  );
}
function HearingEditor({ initial, cases, save, close, busy, error }) {
  const [value, setValue] = useState4(initial), [query, setQuery] = useState4(""), [review, reviewed] = useState4(null);
  const [note, explain] = useState4(""), [override, approve] = useState4(false), [issue, warn] = useState4(""), [located, locate] = useState4(null);
  const sequence = useRef4(0);
  const set = (k, next) => {
    sequence.current++;
    reviewed(null);
    approve(false);
    explain("");
    setValue((p) => ({ ...p, [k]: next, ...p.externalId && k !== "courtNoticeConfirmed" ? { courtNoticeConfirmed: false } : {} }));
  };
  const submit = async (e) => {
    e.preventDefault();
    const seq = ++sequence.current;
    warn("");
    try {
      const input = { ...value, estimatedMinutes: value.estimatedMinutes ? Number(value.estimatedMinutes) : null };
      const result = await request("/conflicts", { date: value.date, time: value.time, assignee: value.assignee, actualEnd: value.actualEnd, estimatedMinutes: input.estimatedMinutes, excludeId: value.id });
      if (seq !== sequence.current) return;
      if ((result.incomplete || result.items.length) && (!override || !note.trim() || JSON.stringify(result) !== JSON.stringify(review))) {
        reviewed(result);
        approve(false);
        return;
      }
      save({ ...input, reviewedConflicts: result.items, conflictNote: note });
    } catch (err) {
      warn(err.message);
    }
  };
  useEffect4(() => () => {
    sequence.current++;
  }, []);
  return h(CalendarModal, { title: value.id ? "\u7F16\u8F91\u4F20\u7968\u5EAD\u671F" : "\u65B0\u589E\u5F00\u5EAD\uFF08\u4F20\u7968\u5F55\u5165\uFF09", close: () => {
    if (!busy) close();
  } }, h(
    "form",
    { onSubmit: submit },
    h("p", { className: "muted" }, "\u8BF7\u6838\u5BF9\u6CD5\u9662\u901A\u77E5\u540E\u767B\u8BB0\u3002\u65E5\u671F\u6216\u65F6\u95F4\u6539\u53D8\u540E\u6807\u4E3A\u300C\u5DF2\u6539\u671F\u300D\uFF0C\u987B\u6309\u5B9E\u9645\u4E8B\u5B9E\u91CD\u65B0\u786E\u8BA4\u3002"),
    h(
      "div",
      { className: "juscite-schedule-grid" },
      h(Field, { label: "\u641C\u7D22\u5173\u8054\u6848\u4EF6", value: query, onChange: (e) => setQuery(e.target.value), placeholder: "\u6848\u53F7\u3001\u6848\u4EF6\u540D\u6216\u5F53\u4E8B\u4EBA" }),
      h("label", null, "\u5173\u8054\u6848\u4EF6", h("select", { "aria-label": "\u5173\u8054\u6848\u4EF6", value: value.caseId, onChange: (e) => set("caseId", e.target.value) }, h("option", { value: "" }, "\u672A\u5173\u8054\u6848\u4EF6\uFF08\u6309\u65B0\u5EFA\u5904\u7406\uFF09"), cases.filter((r) => r.id === value.caseId || !query || [r.title, r.caseNo, r.party].filter(Boolean).some((t) => t.includes(query))).map((r) => h("option", { key: r.id, value: r.id }, [r.caseNo, r.title, r.party].filter(Boolean).join(" \xB7 "))))),
      h("label", null, "\u5EAD\u671F\u7C7B\u578B", h("select", { "aria-label": "\u5EAD\u671F\u7C7B\u578B", value: value.type, onChange: (e) => set("type", e.target.value) }, ["\u5F00\u5EAD", "\u8C08\u8BDD", "\u5BA3\u5224", "\u5EAD\u524D\u4F1A\u8BAE"].map((t) => h("option", { key: t }, t)))),
      h(Field, { label: "\u65E5\u671F", type: "date", required: true, value: value.date, onChange: (e) => set("date", e.target.value) }),
      h(Field, { label: "\u65F6\u95F4\uFF08\u5317\u4EAC\u65F6\u95F4\uFF09", type: "time", required: true, value: value.time, onChange: (e) => set("time", e.target.value) }),
      h(Field, { label: "\u627F\u529E\u6807\u8BC6", value: value.assignee || "", onChange: (e) => set("assignee", e.target.value) }),
      h(Field, { label: "\u627F\u529E\u663E\u793A\u540D\uFF08\u81EA\u586B\uFF0C\u672A\u9A8C\u8BC1\uFF09", value: value.assigneeName || "", onChange: (e) => set("assigneeName", e.target.value) }),
      h(Field, { label: "\u5B9E\u9645\u7ED3\u675F\uFF08\u5317\u4EAC\u65F6\u95F4\uFF09", type: "datetime-local", value: value.actualEnd || "", onChange: (e) => set("actualEnd", e.target.value) }),
      h(Field, { label: "\u9884\u8BA1\u5206\u949F\u6570", type: "number", min: 1, max: 10080, disabled: !!value.actualEnd, value: value.estimatedMinutes ?? "", onChange: (e) => set("estimatedMinutes", e.target.value) }),
      review && h(
        "section",
        { className: "wide" },
        h("strong", null, review.incomplete ? "\u7ED3\u675F\u65F6\u95F4\u4E0D\u660E\u786E\uFF0C\u8986\u76D6\u4E0D\u8DB3\uFF0C\u8BF7\u4EBA\u5DE5\u6838\u5BF9" : "\u53D1\u73B0\u6392\u671F\u51B2\u7A81"),
        review.items.map((v) => h(
          "details",
          { key: v.eventId },
          h("summary", null, v.title + " \xB7 " + v.start + " \xB7 " + v.coverage),
          h("p", null, (v.caseId || "\u672A\u5173\u8054\u6848\u4EF6") + " / " + v.eventId + " \xB7 \u7248\u672C " + v.revision + " \xB7 " + (v.end || "\u7ED3\u675F\u672A\u660E")),
          v.kind === "hearing" && button("\u67E5\u770B\u51B2\u7A81\u5EAD\u671F", async () => {
            try {
              locate((await request("/hearings/item?id=" + encodeURIComponent(v.eventId))).hearing);
            } catch (e) {
              warn(e.message);
            }
          }),
          located?.id === v.eventId && h("p", null, [located.caseNo, located.court, located.courtroom, located.time, located.notes].join(" \xB7 "))
        )),
        h(Field, { label: "\u4ECD\u8981\u767B\u8BB0\u7684\u539F\u56E0", required: true, value: note, onChange: (e) => explain(e.target.value) }),
        h("label", null, h("input", { type: "checkbox", required: true, checked: override, onChange: (e) => approve(e.target.checked) }), "\u5DF2\u6838\u5BF9\uFF0C\u4ECD\u8981\u767B\u8BB0")
      ),
      issue && h("p", { role: "alert" }, issue),
      ...[["court", "\u627F\u529E\u6CD5\u9662"], ["courtroom", "\u6CD5\u5EAD / \u623F\u95F4"], ["chiefJudge", "\u5BA1\u5224\u957F"], ["judge", "\u627F\u529E\u6CD5\u5B98"], ["clerk", "\u4E66\u8BB0\u5458"]].map(([k, l]) => h(Field, { key: k, label: l, value: value[k], onChange: (e) => set(k, e.target.value) })),
      h("label", { className: "wide" }, "\u5907\u6CE8", h("textarea", { rows: 3, value: value.notes, onChange: (e) => set("notes", e.target.value) }))
    ),
    value.externalId && h(
      import_react5.default.Fragment,
      null,
      h("p", { className: "muted" }, "\u4EE5\u4E0B\u5916\u90E8\u63D0\u793A\u5C1A\u672A\u6838\u5BF9\uFF1B\u8BF7\u4EE5\u6CD5\u9662\u901A\u77E5\u590D\u6838\u6BCF\u9879\u5185\u5BB9\u3002"),
      h("label", null, "\u6838\u5BF9\u540E\u7684\u5EAD\u671F\u72B6\u6001", h("select", { "aria-label": "\u6838\u5BF9\u540E\u7684\u5EAD\u671F\u72B6\u6001", value: value.confirmedState || "planned", onChange: (e) => set("confirmedState", e.target.value) }, Object.entries(hearingStates).map(([k, l]) => h("option", { key: k, value: k }, l)))),
      h("label", { className: "juscite-schedule-confirm" }, h("input", { type: "checkbox", checked: value.courtNoticeConfirmed === true, onChange: (e) => set("courtNoticeConfirmed", e.target.checked) }), "\u6211\u5DF2\u6838\u5BF9\u6CD5\u9662\u901A\u77E5\u5E76\u786E\u8BA4\u672C\u6B21\u767B\u8BB0")
    ),
    error && h("p", { role: "alert", className: "error" }, error),
    h("div", { className: "juscite-schedule-actions" }, h("button", { type: "submit", className: "juscite-schedule-button primary", disabled: busy || value.externalId && !value.courtNoticeConfirmed }, busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u5EAD\u671F"), button("\u53D6\u6D88\u7F16\u8F91", close, { disabled: busy }))
  ));
}
function CalendarConnections({ close }) {
  const blank = () => ({ kind: "ics", name: "", url: "", username: "", password: "" });
  const [form, setForm] = useState4(blank), [visible, setVisible] = useState4(false), [rows, setRows] = useState4([]), [error, setError] = useState4("");
  const [notice, setNotice] = useState4(""), [busy, setBusy] = useState4(false), [result, setResult] = useState4(null), [deleting, setDeleting] = useState4(null);
  const run = async (work, msg) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      setRows((await request("/calendars/status")).connections);
      if (msg) setNotice(msg);
    } catch (f) {
      setError(f.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect4(() => {
    void run(async () => {
    }, "");
  }, []);
  const field = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const select = (id, calId, k, v) => setRows((p) => p.map((r) => r.id === id ? { ...r, calendars: r.calendars.map((c) => ({ ...c, ...c.id === calId ? { [k]: v, ...k === "selected" && !v ? { defaultWrite: false } : {} } : k === "defaultWrite" && v ? { defaultWrite: false } : {} })) } : r));
  return h(
    CalendarModal,
    { title: "\u8FDE\u63A5\u5916\u90E8\u65E5\u5386", close: () => {
      if (!busy) close();
    } },
    h("p", { className: "muted" }, "\u79C1\u6709\u94FE\u63A5\u548C\u5E94\u7528\u5BC6\u7801\u4EC5\u5B58\u672C\u673A\u4FDD\u9669\u5E93\uFF0C\u4E0D\u968F\u4E1A\u52A1\u5907\u4EFD\u5BFC\u51FA\u3002\u4F7F\u7528\u5BC6\u7801\u5FC5\u987B\u91C7\u7528 HTTPS\u3002\u65E5\u5386\u5BFC\u5165\u4E0D\u4F1A\u81EA\u52A8\u5EFA\u7ACB\u5F00\u5EAD\u6216\u6CD5\u5B9A\u671F\u9650\uFF0C\u8BF7\u6838\u5BF9\u6CD5\u9662\u901A\u77E5\u3002\u98DE\u4E66\u3001\u9489\u9489\u53EF\u5148\u5BFC\u51FA ICS \u6587\u4EF6\u518D\u5BFC\u5165\u3002"),
    h(
      "form",
      { className: "juscite-schedule-grid", onSubmit: (e) => {
        e.preventDefault();
        void run(async () => {
          await request("/calendars/connect", form);
          setForm(blank());
        }, "\u8FDE\u63A5\u5DF2\u4FDD\u5B58\uFF0C\u8BF7\u9009\u62E9\u65E5\u5386\u5E76\u540C\u6B65");
      } },
      h("label", null, "\u63A5\u5165\u65B9\u5F0F", h("select", { "aria-label": "\u63A5\u5165\u65B9\u5F0F", value: form.kind, onChange: (e) => field("kind", e.target.value) }, h("option", { value: "ics" }, "\u65E5\u5386\u8BA2\u9605\u94FE\u63A5\uFF08ICS\uFF0C\u53EA\u8BFB\uFF09"), h("option", { value: "caldav" }, "CalDAV \u8D26\u6237"), h("option", { value: "google" }, "Google \u65E5\u5386\uFF08\u7ECF\u5DF2\u8FDE\u63A5\u7684 Google Workspace\uFF09"), h("option", { value: "feishu-cli" }, "\u98DE\u4E66 CLI"))),
      ...[["name", "\u663E\u793A\u540D\u79F0", "text", true], ["url", "\u65E5\u5386\u94FE\u63A5 / \u8D26\u6237\u6216\u96C6\u5408\u5730\u5740", "url", true], ["username", "\u7528\u6237\u540D\uFF08\u53EF\u7559\u7A7A\uFF09", "text", false], ["password", "\u5E94\u7528\u4E13\u7528\u5BC6\u7801 / \u6388\u6743\u7801\uFF08\u53EF\u7559\u7A7A\uFF09", visible ? "text" : "password", false]].map(([k, l, t, req]) => h(Field, { key: k, label: l, type: t, required: req, value: form[k], autoComplete: k === "password" ? "new-password" : "off", onChange: (e) => field(k, e.target.value) })),
      h("label", { className: "inline" }, h("input", { type: "checkbox", checked: visible, onChange: (e) => setVisible(e.target.checked) }), "\u663E\u793A\u672C\u6B21\u586B\u5199\u7684\u5BC6\u7801"),
      h("button", { type: "submit", className: "juscite-schedule-button primary", disabled: busy }, busy ? "\u6B63\u5728\u5904\u7406\u2026" : "\u4FDD\u5B58\u5E76\u53D1\u73B0\u65E5\u5386")
    ),
    error && h("p", { role: "alert", className: "error" }, error),
    notice && h("p", { role: "status", className: "notice" }, notice),
    rows.map((row) => h(
      "article",
      { key: row.id, className: "juscite-schedule-detail", "aria-label": row.name },
      h("h3", null, row.name + " \xB7 " + (row.kind === "ics" ? "ICS\u53EA\u8BFB\u8BA2\u9605" : "CalDAV\u8D26\u6237")),
      h("p", { className: "muted" }, row.lastSync ? "\u4E0A\u6B21\u540C\u6B65\u8FD4\u56DE\uFF1A" + new Date(row.lastSync).toLocaleString() : "\u5C1A\u672A\u540C\u6B65"),
      row.calendars.map((c) => h("div", { key: c.id, className: "juscite-calendar-connection-row" }, h("label", null, h("input", { type: "checkbox", checked: c.selected, onChange: (e) => select(row.id, c.id, "selected", e.target.checked) }), "\u63A5\u5165 " + c.name), row.kind === "caldav" && h("label", null, h("input", { type: "checkbox", checked: c.defaultWrite, disabled: !c.selected, onChange: (e) => select(row.id, c.id, "defaultWrite", e.target.checked) }), "\u9ED8\u8BA4\u5199\u5165\u65E5\u5386\uFF08\u540C\u6B65\u672C\u673A\u5EAD\u671F\uFF09"))),
      h(
        "div",
        { className: "juscite-schedule-actions" },
        button("\u4FDD\u5B58\u63A5\u5165\u9009\u62E9", () => {
          void run(() => request("/calendars/select", { id: row.id, selectedIds: row.calendars.filter((i) => i.selected).map((i) => i.id), defaultId: row.calendars.find((i) => i.defaultWrite)?.id || null }), "\u63A5\u5165\u9009\u62E9\u5DF2\u4FDD\u5B58");
        }, { disabled: busy }),
        button("\u7ACB\u5373\u540C\u6B65", () => {
          void run(async () => {
            setResult(await request("/calendars/sync", { id: row.id }));
            factsChanged();
          }, "\u540C\u6B65\u5DF2\u8FD4\u56DE\uFF0C\u8BF7\u67E5\u770B\u5B9E\u9645\u7ED3\u679C");
        }, { disabled: busy }),
        button("\u65AD\u5F00\u8FDE\u63A5", () => setDeleting(row.id), { disabled: busy })
      ),
      deleting === row.id && h("div", { role: "alertdialog", "aria-label": "\u65AD\u5F00\u65E5\u5386\u786E\u8BA4" }, h("p", null, "\u65AD\u5F00\u5C06\u5220\u9664\u6B64\u8FDE\u63A5\u548C\u5B83\u7684\u5916\u90E8\u65E5\u7A0B\u6295\u5F71\uFF0C\u672C\u673A\u5EAD\u671F\u4FDD\u7559\u3002"), button("\u4FDD\u7559\u8FDE\u63A5", () => setDeleting(null)), button("\u786E\u8BA4\u65AD\u5F00", () => {
        void run(async () => {
          await request("/calendars/disconnect", { id: row.id });
          setDeleting(null);
          factsChanged();
        }, "\u5DF2\u65AD\u5F00\u8FDE\u63A5\uFF0C\u672C\u673A\u5EAD\u671F\u4FDD\u7559");
      }, { disabled: busy }))
    )),
    result && h(
      "section",
      { "aria-label": "\u540C\u6B65\u7ED3\u679C" },
      h("h3", null, result.skipped ? "\u672A\u9009\u62E9\u63A5\u5165\u65E5\u5386\uFF0C\u672A\u8FDB\u884C\u8054\u7F51\u540C\u6B65" : result.complete ? "\u672C\u8F6E\u540C\u6B65\u5B8C\u6210" : "\u5B58\u5728\u51B2\u7A81\uFF0C\u672A\u8986\u76D6\u51B2\u7A81\u5EAD\u671F"),
      h("p", null, `\u5916\u90E8\u5BFC\u5165 ${result.imported ?? result.created ?? 0} \u9879 \xB7 \u63A8\u9001 ${result.pushed || 0} \u9879 \xB7 \u56DE\u5199 ${result.pulled || 0} \u9879`),
      result.conflicts?.length > 0 && h("ul", null, result.conflicts.map((it) => h("li", { key: it.id }, it.id + " \xB7 " + (CONFLICT_REASONS[it.reason] || "\u9700\u8981\u4EBA\u5DE5\u6838\u5BF9"))))
    ),
    h(
      "section",
      { "aria-label": "\u53EA\u8BFB ICS \u8BA2\u9605\u4E0E\u672C\u5730\u5BFC\u5165", style: { marginTop: 12, borderTop: "1px solid var(--ds-border)", paddingTop: 10 } },
      h("h3", null, "\u5BF9\u5916\u53EA\u8BFB ICS \u8BA2\u9605"),
      h("p", { className: "muted" }, "\u5E94\u7528\u5173\u95ED\u65F6\u8BA2\u9605\u6E90\u79BB\u7EBF\uFF0C\u4E0D\u63D0\u4F9B\u4E91\u7AEF\u5E38\u9A7B\u3002\u91CD\u7B7E\u540E\u65E7\u94FE\u63A5\u7ACB\u5373\u5931\u6548\u3002\u8FDC\u7AEF\u6539\u52A8\u5C06\u901A\u77E5\u53C2\u4E0E\u8005\uFF08sendUpdates=all\uFF09\uFF0C\u540C\u6B65\u524D\u8BF7\u6838\u5BF9\u8BA1\u5212\u9884\u89C8\u3002"),
      h(
        "div",
        { className: "juscite-schedule-actions" },
        button("\u7B7E\u53D1\u8BA2\u9605", () => {
          void run(async () => {
            setNotice("\u8BA2\u9605\u8DEF\u5F84\uFF08\u4EC5\u663E\u793A\u4E00\u6B21\uFF09\uFF1A" + (await request("/calendar-feed/issue", { scope: "all" })).path);
          }, "");
        }, { disabled: busy }),
        button("\u91CD\u7B7E\u8BA2\u9605", () => {
          void run(async () => {
            setNotice("\u65E7\u94FE\u63A5\u5DF2\u5931\u6548\uFF1B\u65B0\u8BA2\u9605\u8DEF\u5F84\uFF08\u4EC5\u663E\u793A\u4E00\u6B21\uFF09\uFF1A" + (await request("/calendar-feed/rotate", { scope: "all" })).path);
          }, "");
        }, { disabled: busy })
      )
    )
  );
}
function CalendarViews({ view, data, listing, month, selected, today, from, loading, error, status, query, sort, direction, page, filters, overrides, choose, move, keyDay, open, items, itemView, setFilters, setPage, setListing, setQuery, setStatus, sortButton, countdown, actions, Advanced: Advanced2 }) {
  const dates = Array.from({ length: 42 }, (_, i) => shiftDay(from, i)), pages = Math.max(1, Math.ceil((listing?.total || 0) / 20)), culture = data?.culture;
  const monthView = h(
    "div",
    { className: "juscite-calendar-layout" },
    h(
      "div",
      null,
      h("nav", { className: "juscite-calendar-monthnav", "aria-label": "\u6708\u4EFD\u5BFC\u822A" }, button("\u2039", () => move(-1), { "aria-label": "\u4E0A\u4E2A\u6708" }), h("h2", null, month.slice(0, 4) + "\u5E74" + Number(month.slice(5)) + "\u6708"), button("\u203A", () => move(1), { "aria-label": "\u4E0B\u4E2A\u6708" }), button("\u56DE\u5230\u4ECA\u5929", () => choose(today))),
      h(
        "div",
        { role: "grid", "aria-label": "\u5F00\u5EAD\u6708\u5386", "aria-busy": loading, className: "juscite-calendar-grid" },
        h("div", { role: "row", className: "juscite-calendar-week" }, ["\u65E5", "\u4E00", "\u4E8C", "\u4E09", "\u56DB", "\u4E94", "\u516D"].map((d) => h("span", { role: "columnheader", key: d }, d))),
        ...Array.from({ length: 6 }, (_, w) => h("div", { role: "row", key: w, className: "juscite-calendar-week" }, ...dates.slice(w * 7, w * 7 + 7).map((date) => {
          const day = data?.days.find((r) => r.date === date), pack = data?.calendars.find((r) => r.year === Number(date.slice(0, 4))), holiday = pack?.holidays?.find((r) => r.date === date), makeup = pack?.makeup?.find((r) => r.date === date), counts = {};
          for (const it of items(date)) {
            const l = { hearing: "\u5EAD\u671F", todo: "\u5F85\u529E", deadline: "\u671F\u9650", external: "\u5916\u90E8", event: "\u65E5\u7A0B" }[it.kind];
            counts[l] = (counts[l] || 0) + 1;
          }
          return h(
            "button",
            { type: "button", role: "gridcell", key: date, "data-calendar-date": date, "aria-label": date + " " + (day?.lunar.monthText || "") + (day?.lunar.dayText || "") + (holiday ? " \u4F11 " + holiday.name : makeup ? " \u73ED " + makeup.name : ""), "aria-selected": selected === date, "aria-current": date === today ? "date" : void 0, tabIndex: selected === date ? 0 : -1, className: "juscite-calendar-day" + (date.slice(0, 7) !== month ? " outside" : ""), onClick: () => choose(date), onKeyDown: (e) => keyDay(e, date) },
            h("span", { className: "juscite-calendar-date" }, Number(date.slice(8)), holiday ? h("em", { className: "holiday", title: holiday.name }, "\u4F11") : makeup ? h("em", { className: "makeup", title: makeup.name }, "\u73ED") : null),
            h("small", null, day ? day.lunar.day === 1 ? day.lunar.monthText : day.lunar.dayText : loading ? "\u5386\u6CD5\u8BFB\u53D6\u4E2D" : "\u2014"),
            h("span", { className: "juscite-calendar-badges" }, Object.entries(counts).map(([l, n]) => h("i", { key: l }, l + " " + n)))
          );
        })))
      ),
      h("p", { className: "muted" }, "\u4F11\uFF1D\u5E74\u5EA6\u516C\u544A\u653E\u5047\u65E5\uFF1B\u73ED\uFF1D\u5E74\u5EA6\u516C\u544A\u8C03\u4F11\u4E0A\u73ED\u65E5\u3002\u5916\u90E8\u65E5\u7A0B\u987B\u6838\u5BF9\u6CD5\u9662\u901A\u77E5\u3002"),
      h("details", { className: "muted" }, h("summary", null, "\u5E74\u5EA6\u4F11\u73ED\u6765\u6E90"), data?.calendars.map((pack) => h("p", { key: pack.year }, pack.available ? h(import_react5.default.Fragment, null, pack.year + "\u5E74 \xB7 " + pack.calendar_version + " \xB7 ", h("a", { href: pack.source.url, target: "_blank", rel: "noreferrer" }, pack.source.notice), h("small", null, pack.source.note)) : pack.year + "\u5E74\u5B89\u6392\u5C1A\u672A\u7EB3\u5165")))
    ),
    h(
      "aside",
      { className: "juscite-calendar-daypanel", "aria-label": "\u5F53\u65E5\u4E8B\u9879" },
      h("header", { className: "juscite-schedule-heading" }, h("h2", null, selected + " " + (/* @__PURE__ */ new Date(selected + "T12:00:00Z")).toLocaleDateString("zh-CN", { weekday: "long", timeZone: "UTC" })), button("+", () => open(), { "aria-label": "\u4E3A\u6240\u9009\u65E5\u65B0\u589E\u5F00\u5EAD" })),
      loading ? h("p", { role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u5F53\u65E5\u4E8B\u9879\u2026") : !data ? h("p", null, "\u5F53\u65E5\u4E8B\u9879\u6682\u4E0D\u53EF\u8BFB\u53D6") : items(selected).length ? items(selected).map((it) => itemView(it)) : h("p", { className: "muted" }, "\u5F53\u65E5\u65E0\u4E8B\u9879")
    )
  );
  const listView = h(
    "section",
    { "aria-label": "\u6392\u671F\u5217\u8868" },
    h(Advanced2, { filters, change: (v) => {
      setFilters(v);
      setPage(1);
      setListing(null);
    }, path: "/hearings", params: { status, q: query, sort, direction } }),
    h("label", { className: "juscite-calendar-search" }, "\u641C\u7D22\u6848\u53F7 / \u5F53\u4E8B\u4EBA / \u6CD5\u5EAD / \u5BA1\u5224\u957F", h("input", { value: query, onChange: (e) => {
      setQuery(e.target.value);
      setPage(1);
      setListing(null);
    } })),
    h("div", { role: "tablist", "aria-label": "\u5EAD\u671F\u72B6\u6001", className: "juscite-calendar-tabs" }, [["all", "\u5168\u90E8"], ...Object.entries(hearingStates)].map(([k, l]) => button(l, () => {
      if (status !== k || page !== 1) {
        setStatus(k);
        setPage(1);
        setListing(null);
      }
    }, { key: k, role: "tab", "aria-selected": status === k }))),
    h("div", { className: "juscite-schedule-table-wrap" }, !listing ? h("p", { role: "status", className: "juscite-schedule-empty" }, error ? "\u6392\u671F\u6682\u4E0D\u53EF\u8BFB\u53D6\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002" : "\u6B63\u5728\u8BFB\u53D6\u6392\u671F\u2026") : !listing.hearings.length ? h("p", { className: "juscite-schedule-empty" }, "\u6682\u65E0\u5F00\u5EAD\u8BB0\u5F55\u2014\u2014\u70B9\u51FB\u53F3\u4E0A\u89D2\u300C\u65B0\u589E\u5F00\u5EAD\u300D\u5F55\u5165\u4F20\u7968\u4FE1\u606F") : h(
      "table",
      null,
      h("thead", null, h("tr", null, [["start", "\u5F00\u5EAD\u65F6\u95F4"], ["type", "\u7C7B\u578B"], ["case", "\u6848\u4EF6"], ["court", "\u627F\u529E\u6CD5\u9662"], ["courtroom", "\u6CD5\u5EAD"], ["chiefJudge", "\u5BA1\u5224\u957F"], ["status", "\u72B6\u6001"], ["countdown", "\u5012\u8BA1\u65F6"], ["actions", "\u64CD\u4F5C"]].map(([k, l]) => h("th", { key: k }, sortButton(k, l))))),
      h("tbody", null, listing.hearings.map((r) => h("tr", { key: r.id, "data-hearing-id": r.id }, h("td", { "data-label": "\u5F00\u5EAD\u65F6\u95F4" }, r.date, h("small", null, r.time)), h("td", { "data-label": "\u7C7B\u578B" }, r.type), h("td", { "data-label": "\u6848\u4EF6" }, r.caseTitle || "\u672A\u5173\u8054\u6848\u4EF6", h("small", null, r.caseNo)), h("td", { "data-label": "\u627F\u529E\u6CD5\u9662" }, r.court || "\u672A\u767B\u8BB0"), h("td", { "data-label": "\u6CD5\u5EAD" }, r.courtroom || "\u672A\u767B\u8BB0"), h("td", { "data-label": "\u5BA1\u5224\u957F" }, r.chiefJudge || "\u672A\u767B\u8BB0"), h("td", { "data-label": "\u72B6\u6001" }, hearingStates[r.status], overrides[r.id]?.manualDeleted ? h("small", null, "\u4EBA\u5DE5\u5220\u9664") : overrides[r.id]?.manualDate ? h("small", null, "\u4EBA\u5DE5 " + overrides[r.id].manualDate.replace("T", " ")) : null), h("td", { "data-label": "\u5012\u8BA1\u65F6" }, countdown(r)), h("td", { "data-label": "\u64CD\u4F5C" }, actions(r)))))
    )),
    h("footer", { className: "juscite-schedule-footer" }, h("span", null, listing ? `\u5171 ${listing.total} \u573A \xB7 \u7B2C ${page} / ${pages} \u9875` : "\u6392\u671F\u603B\u6570\u6682\u4E0D\u53EF\u8BFB\u53D6"), h("div", { className: "juscite-schedule-actions" }, button("\u4E0A\u4E00\u9875", () => {
      setPage(page - 1);
      setListing(null);
    }, { disabled: !listing || page <= 1 }), button("\u4E0B\u4E00\u9875", () => {
      setPage(page + 1);
      setListing(null);
    }, { disabled: !listing || page >= pages })))
  );
  const bottom = h(
    "div",
    { className: "juscite-calendar-bottom" },
    h("section", { "aria-label": "\u4F20\u7EDF\u5386\u6CD5", className: "juscite-calendar-culture" }, h("h2", null, "\u4F20\u7EDF\u5386\u6CD5 \xB7 " + selected), culture ? h(import_react5.default.Fragment, null, h("p", null, "\u519C\u5386" + culture.lunar.monthText + culture.lunar.dayText + " \xB7 " + culture.lunar.yearGanZhi + "\u5E74 \xB7 " + culture.lunar.zodiac + "\u5E74 \xB7 " + culture.lunar.dayGanZhi + "\u65E5"), h("h3", null, culture.hexagram.name + "\u5366 \u2192 " + culture.hexagram.changedName + "\u5366"), h("p", null, "\u4E0A" + culture.hexagram.upper + "\u4E0B" + culture.hexagram.lower + " \xB7 \u7B2C" + culture.hexagram.movingLine + "\u723B\u52A8"), h("p", null, "\u5B9C\uFF08\u6C11\u4FD7\uFF09\uFF1A" + culture.yi.join("\u3001")), h("p", null, "\u5FCC\uFF08\u6C11\u4FD7\uFF09\uFF1A" + culture.ji.join("\u3001")), h("details", null, h("summary", null, "\u516C\u5F00\u8D77\u5366\u53E3\u5F84\u4E0E\u5386\u4E66\u6765\u6E90"), h("p", null, culture.rule), h("a", { href: culture.source.url, target: "_blank", rel: "noreferrer" }, culture.source.name)), h("p", { className: "muted" }, culture.disclaimer)) : h("p", null, "\u5386\u6CD5\u6765\u6E90\u5C1A\u4E0D\u53EF\u8BFB\u53D6")),
    h("section", { "aria-label": "\u81EA\u6240\u9009\u65E5\u8D777\u65E5\u5185", className: "juscite-calendar-weekpanel" }, h("h2", null, "\u81EA\u6240\u9009\u65E5\u8D777\u65E5\u5185"), h("p", { className: "muted" }, selected + " \u81F3 " + shiftDay(selected, 6) + "\uFF1B\u5F85\u529E\u548C\u671F\u9650\u53EA\u8BFB\u5448\u73B0\u3002"), data ? Array.from({ length: 7 }, (_, i) => shiftDay(selected, i)).map((d) => items(d).length ? h("div", { key: d }, h("h3", null, d + " \xB7 " + items(d).length + " \u9879"), items(d).map((it) => itemView(it, d + ":" + (it.occurrenceId || it.id)))) : null) : h("p", null, "\u4E8B\u9879\u6765\u6E90\u6682\u4E0D\u53EF\u8BFB\u53D6"))
  );
  return h(import_react5.default.Fragment, null, view === "month" ? monthView : listView, bottom);
}
function HearingCalendarPage({ navigationTarget, onNavigateApplication, ScanPanel: ScanPanel2, Advanced: Advanced2 } = {}) {
  const [now, setNow] = useState4(Date.now()), today = dateOf(new Date(now)), [month, setMonth] = useState4(today.slice(0, 7)), [selected, setSelected] = useState4(today), [view, setView] = useState4("month");
  const [data, setData] = useState4(null), [listing, setListing] = useState4(null), [status, setStatus] = useState4("all"), [query, setQuery] = useState4(""), [sort, setSort] = useState4("start"), [direction, setDirection] = useState4("asc"), [page, setPage] = useState4(1);
  const [form, setForm] = useState4(null), [detail, setDetail] = useState4(null), [connections, setConnections] = useState4(false), [cases, setCases] = useState4([]), [error, setError] = useState4(""), [notice, setNotice] = useState4(""), [busy, setBusy] = useState4(false), [loading, setLoading] = useState4(true);
  const [filters, setFilters] = useState4({}), [overrides, setOverrides] = useState4({}), [reschedule, setReschedule] = useState4(null);
  const calendarSerial = useRef4(0), listSerial = useRef4(0), file = useRef4(null), first = month + "-01", from = shiftDay(first, -(/* @__PURE__ */ new Date(first + "T12:00:00Z")).getUTCDay()), last = shiftDay(from, 41), to = last > shiftDay(selected, 6) ? last : shiftDay(selected, 6);
  const loadOverrides = async () => {
    try {
      setOverrides(Object.fromEntries(((await request("/hearings/overrides")).items || []).map((r) => [r.id, r])));
    } catch {
      setOverrides({});
    }
  };
  const loadCalendar = async () => {
    const s = ++calendarSerial.current;
    setLoading(true);
    try {
      const v = await request("/calendar?" + new URLSearchParams({ from, to, selected }));
      if (s === calendarSerial.current) {
        setData(v);
        setError("");
      }
    } catch (f) {
      if (s === calendarSerial.current) {
        setData(null);
        setError(f.message);
      }
    } finally {
      if (s === calendarSerial.current) setLoading(false);
    }
  };
  const loadList = async () => {
    const s = ++listSerial.current;
    try {
      const v = await request("/hearings?" + new URLSearchParams({ ...filters, status, q: query, sort, direction, page, pageSize: 20 }));
      if (s === listSerial.current) setListing(v);
    } catch (f) {
      if (s === listSerial.current) {
        setListing(null);
        setError(f.message);
      }
    }
  };
  useEffect4(() => {
    const t = setInterval(() => setNow(Date.now()), 1e3);
    return () => clearInterval(t);
  }, []);
  useEffect4(() => {
    void loadCalendar();
    return () => {
      calendarSerial.current++;
    };
  }, [month, selected]);
  useEffect4(() => {
    void loadList();
    void loadOverrides();
    return () => {
      listSerial.current++;
    };
  }, [filters, status, query, sort, direction, page]);
  useEffect4(() => {
    const refresh = () => {
      void loadCalendar();
      void loadList();
      void loadOverrides();
    };
    window.addEventListener("juscite-business-facts-changed", refresh);
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") refresh();
    }, 3e4);
    return () => {
      window.removeEventListener("juscite-business-facts-changed", refresh);
      clearInterval(t);
    };
  }, [month, selected, filters, status, query, sort, direction, page]);
  useEffect4(() => {
    let live = true;
    request("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases", void 0, true).then((v) => {
      if (live) setCases(v.cases || []);
    }, (f) => {
      if (live) setError("\u6848\u4EF6\u5217\u8868\u4E0D\u53EF\u8BFB\u53D6\uFF1A" + f.message);
    });
    return () => {
      live = false;
    };
  }, []);
  const choose = (d) => {
    if (d !== selected || d.slice(0, 7) !== month) setData(null);
    setSelected(d);
    setMonth(d.slice(0, 7));
  };
  useEffect4(() => {
    let live = true;
    const target = navigationTarget;
    if (target?.sourceId) void (async () => {
      try {
        let v;
        try {
          v = await request("/hearings/item?" + new URLSearchParams({ id: target.sourceId, ...target.caseId ? { caseId: target.caseId } : {} }));
        } catch (f) {
          if (f.status !== 404) throw f;
          const old = await request("/deadlines/item?id=" + encodeURIComponent(target.sourceId));
          if (!old.legacyEvent || target.caseId) throw f;
          v = old;
        }
        ;
        if (live) {
          setDetail(v);
          choose(v.hearing?.date || v.legacyEvent.start.slice(0, 10));
          setError("");
        }
      } catch (f) {
        if (live) setError(f.message);
      }
    })();
    return () => {
      live = false;
    };
  }, [navigationTarget?.sourceId, navigationTarget?.caseId]);
  const run = async (work, msg) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      if (msg) setNotice(msg);
    } catch (f) {
      setError(f.message);
    } finally {
      setBusy(false);
    }
  };
  const open = (hearing) => {
    setForm(blankHearing({ date: selected, ...hearing, expectedRevision: hearing?.revision }));
    setError("");
    setNotice("");
  };
  const show = (id) => run(async () => {
    const v = await request("/hearings/item?id=" + encodeURIComponent(id));
    setDetail(v);
    choose(v.hearing.date);
  }, "");
  const overrideRun = (work, msg) => run(async () => {
    await work();
    await loadOverrides();
    factsChanged();
  }, msg);
  const actions = (hearing) => {
    const cur = overrides[hearing.id] || null;
    return h(
      "div",
      { className: "juscite-schedule-actions" },
      button("\u8BE6\u60C5", () => {
        void show(hearing.id);
      }),
      button("\u7F16\u8F91", () => open(hearing), { disabled: busy }),
      ...transitions[hearing.status].map((n) => button(hearingStates[n], () => {
        void run(async () => {
          await request("/hearings/state", { id: hearing.id, status: n, expectedRevision: hearing.revision });
          setDetail(await request("/hearings/item?id=" + encodeURIComponent(hearing.id)));
          factsChanged();
        }, "\u5EAD\u671F\u72B6\u6001\u5DF2\u66F4\u65B0");
      }, { key: n, disabled: busy })),
      button("\u6539\u671F\u2026", () => {
        if (!cur) {
          setError("\u6765\u6E90\u952E\u672A\u5C31\u7EEA\uFF0C\u8BF7\u5237\u65B0\u540E\u518D\u6539\u671F");
          return;
        }
        ;
        setReschedule({ hearing, date: cur.manualDate && !cur.manualDate.includes("T") ? cur.manualDate : hearing.date, time: cur.manualDate && cur.manualDate.includes("T") ? cur.manualDate.slice(11, 16) : hearing.time });
      }, { disabled: busy || !cur }),
      !cur?.manualDeleted && button("\u6807\u8BB0\u5220\u9664", () => {
        if (!cur) {
          setError("\u6765\u6E90\u952E\u672A\u5C31\u7EEA\uFF0C\u8BF7\u5237\u65B0\u540E\u518D\u64CD\u4F5C");
          return;
        }
        ;
        void overrideRun(() => request("/hearings/override", { id: hearing.id, manualDeleted: true, expectedSourceKey: cur.sourceKey }), "\u5DF2\u6807\u8BB0\u5220\u9664\uFF1B\u62BD\u53D6\u5237\u65B0\u540E\u4E0D\u4F1A\u88AB\u8986\u76D6\uFF0C\u6062\u590D\u6E90\u503C\u53EF\u56DE\u9000\u3002");
      }, { disabled: busy || !cur }),
      cur && (cur.manualDate || cur.manualDeleted) && button("\u6062\u590D\u6E90\u503C", () => {
        void overrideRun(() => request("/hearings/clear-override", { id: hearing.id }), "\u5DF2\u6062\u590D\u62BD\u53D6\u6E90\u503C\uFF1B\u4EBA\u5DE5\u6807\u8BB0\u5DF2\u6E05\u9664\u3002");
      }, { disabled: busy }),
      hearing.caseId && button("\u5173\u8054\u6848\u4EF6", () => {
        if (!onNavigateApplication || onNavigateApplication("juscite-cases-workbench", { caseId: hearing.caseId }) === false) setError("\u6765\u6E90\u9875\u9762\u6682\u4E0D\u53EF\u7528\uFF0C\u8BB0\u5F55\u4FDD\u7559\u4E0D\u53D8");
      })
    );
  };
  const other = [...data?.tasks || [], ...data?.deadlines || [], ...data?.external || [], ...data?.events || []], items = (d) => [...(data?.hearings || []).filter((r) => r.date === d), ...other.filter((r) => r.date === d)];
  const itemView = (it, key) => h(
    "article",
    { key: key || it.occurrenceId || it.id, className: "juscite-calendar-item", "data-calendar-item": it.id },
    h("strong", null, it.title),
    h("p", null, it.kind === "hearing" ? `${it.time} \xB7 ${hearingStates[it.status]} \xB7 ${it.court} ${it.courtroom}` : it.kind === "todo" ? "\u5F85\u529E \xB7 \u53EA\u8BFB\u6765\u6E90" : it.kind === "deadline" ? "\u671F\u9650 \xB7 \u53EA\u8BFB\u6765\u6E90" : it.kind === "external" ? `\u5916\u90E8\u65E5\u7A0B ${it.time || "\u5168\u5929"} \xB7 \u5C1A\u672A\u6838\u5BF9\u6CD5\u9662\u901A\u77E5` : "\u5386\u53F2\u65E5\u7A0B \xB7 \u672A\u8BA4\u5B9A\u6CD5\u5F8B\u6027\u8D28"),
    it.kind === "hearing" ? button("\u67E5\u770B\u5EAD\u671F", () => {
      void show(it.id);
    }) : ["todo", "deadline"].includes(it.kind) ? button("\u67E5\u770B\u6765\u6E90", () => {
      if (!onNavigateApplication || onNavigateApplication(it.kind === "todo" ? "butler-tasks" : "butler-deadlines", { sourceId: it.id, caseId: it.caseId || null }) === false) setError("\u6765\u6E90\u9875\u9762\u6682\u4E0D\u53EF\u7528\uFF0C\u8BB0\u5F55\u4FDD\u7559\u4E0D\u53D8");
    }) : button("\u6838\u5BF9\u901A\u77E5\u540E\u767B\u8BB0\u5EAD\u671F", () => open({ date: it.date, time: it.time || "", notes: it.description || "", ...it.kind === "external" ? { ...it.registrationHint, externalId: it.id, externalRevision: it.revision, courtNoticeConfirmed: false } : { notes: "\u53C2\u8003\u5386\u53F2\u65E5\u7A0B\uFF1A" + it.title + "\u3002\u8BF7\u6838\u5BF9\u6CD5\u9662\u901A\u77E5\u540E\u767B\u8BB0\u3002" } }))
  );
  const countdown = (hr) => {
    if (!["planned", "confirmed"].includes(hr.status)) return "\u2014";
    const sec = Math.ceil((Date.parse(hr.start) - now) / 1e3), n = Math.abs(sec);
    return (sec < 0 ? "\u5DF2\u8FC7 " : "\u5269\u4F59 ") + Math.floor(n / 86400) + "\u5929 " + Math.floor(n % 86400 / 3600) + "\u65F6 " + Math.floor(n % 3600 / 60) + "\u5206 " + n % 60 + "\u79D2";
  };
  const summary = data?.summary || listing?.summary;
  const problems = data ? [data.sourceStatus.todo !== "available" ? "\u5F85\u529E\u6765\u6E90\u6682\u4E0D\u53EF\u7528\uFF0C\u672A\u6309\u7A7A\u6E05\u5355\u5C55\u793A" : "", data.issues.length ? "\u90E8\u5206\u5916\u90E8\u91CD\u590D\u6216\u65F6\u533A\u65E5\u7A0B\u672A\u5B8C\u6574\u5C55\u5F00\uFF0C\u8BF7\u6838\u5BF9\u539F\u65E5\u5386" : "", ...data.calendars.filter((r) => !r.available).map((r) => r.year + "\u5E74\u8282\u5047\u65E5\u5C1A\u672A\u7EB3\u5165\uFF0C\u672A\u63A8\u6D4B\u4F11\u73ED")].filter(Boolean) : [];
  return h(
    "section",
    { className: "juscite-schedule-page juscite-calendar-page", "aria-label": "\u5F00\u5EAD\u65E5\u5386" },
    h("header", { className: "juscite-schedule-heading" }, h("div", null, h("h1", null, "\u5F00\u5EAD\u65E5\u5386"), h("p", { className: "muted" }, summary ? `\u5171 ${summary.count} \u573A\u8BB0\u5F55 \xB7 \u8FD130\u65E5 ${summary.near30} \u573A\u5F85\u529E \xB7 \u8282\u5047\u65E5\u6309\u5DF2\u7EB3\u5165\u7684\u56FD\u52A1\u9662\u516C\u544A\u6807\u6CE8` : "\u6B63\u5728\u8BFB\u53D6\u5EAD\u671F\u6765\u6E90")), h("time", { "aria-label": "\u5F53\u524D\u65F6\u95F4", dateTime: new Date(now).toISOString(), className: "juscite-calendar-clock" }, new Date(now).toLocaleTimeString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" }))),
    h(
      "div",
      { className: "juscite-calendar-toolbar" },
      button("\u6708\u5386", () => setView("month"), { "aria-pressed": view === "month" }),
      button("\u6392\u671F\u5217\u8868", () => setView("list"), { "aria-pressed": view === "list" }),
      button("\u5237\u65B0\u8282\u5047\u65E5", () => {
        void loadCalendar();
        void loadList();
      }, { disabled: loading || busy }),
      button("\u8FDE\u63A5\u65E5\u5386", () => setConnections(true), { disabled: busy }),
      button("\u5BFC\u5165\u65E5\u7A0B", () => file.current.click(), { disabled: busy }),
      button("\u5BFC\u51FA\u65E5\u5386", () => {
        void run(async () => {
          const v = await request("/ics/export"), u = URL.createObjectURL(new Blob([v.text], { type: v.contentType })), a = document.createElement("a");
          a.href = u;
          a.download = v.fileName;
          a.click();
          setTimeout(() => URL.revokeObjectURL(u), 1e3);
        }, "\u65E5\u5386\u6587\u4EF6\u5DF2\u751F\u6210\uFF0C\u8BF7\u67E5\u770B\u4E0B\u8F7D\u4F4D\u7F6E");
      }, { disabled: busy }),
      button("\u65B0\u589E\u5F00\u5EAD", () => open(), { className: "juscite-schedule-button primary", disabled: busy }),
      h("input", { ref: file, type: "file", hidden: true, accept: ".ics,text/calendar", "aria-label": "\u9009\u62E9ICS\u65E5\u7A0B\u6587\u4EF6", onChange: (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void run(async () => {
          if (f.size > 2 * 1024 * 1024) throw Error("ICS\u6587\u4EF6\u4E0D\u80FD\u8D85\u8FC72MiB");
          let text;
          try {
            text = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()).replace(/^\uFEFF/, "");
          } catch {
            throw Error("ICS\u6587\u4EF6\u987B\u4E3A\u6709\u6548UTF-8\u7F16\u7801\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA\u540E\u5BFC\u5165");
          }
          ;
          const v = await request("/ics/import", { text });
          factsChanged();
          setNotice(`\u5DF2\u5BFC\u5165\u5916\u90E8\u65E5\u7A0B\uFF1A\u65B0\u589E ${v.created} \u9879\uFF0C\u66F4\u65B0 ${v.updated} \u9879\uFF1B\u672A\u81EA\u52A8\u5EFA\u7ACB\u5F00\u5EAD\u6216\u6CD5\u5B9A\u671F\u9650\u3002`);
        }, "");
      } })
    ),
    h(ScanPanel2, { cases, preservation: true }),
    !form && error && h("p", { role: "alert", className: "error" }, error),
    notice && h("p", { role: "status", className: "notice" }, notice),
    problems.map((t) => h("p", { key: t, role: "status", className: "muted" }, t)),
    h(CalendarViews, { view, data, listing, month, selected, today, from, loading, error, status, query, sort, direction, page, filters, overrides, choose, move: (n) => {
      const d = /* @__PURE__ */ new Date(month + "-15T12:00:00Z");
      d.setUTCMonth(d.getUTCMonth() + n);
      choose(d.toISOString().slice(0, 7) + "-01");
      setData(null);
    }, keyDay: (e, d) => {
      const off = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -(/* @__PURE__ */ new Date(d + "T12:00:00Z")).getUTCDay(), End: 6 - (/* @__PURE__ */ new Date(d + "T12:00:00Z")).getUTCDay() }[e.key];
      if (off === void 0) return;
      e.preventDefault();
      const n = shiftDay(d, off);
      choose(n);
      requestAnimationFrame(() => document.querySelector('[data-calendar-date="' + n + '"]')?.focus());
    }, open, items, itemView, setFilters, setPage, setListing, setQuery, setStatus, sortButton: (k, l) => button(l + (k === sort ? direction === "asc" ? " \u2191" : " \u2193" : " \u21C5"), () => {
      setSort(k);
      setDirection(k === sort && direction === "asc" ? "desc" : "asc");
      setPage(1);
      setListing(null);
    }, { className: "juscite-calendar-sort" }), countdown, actions, Advanced: Advanced2 }),
    detail && h("article", { "aria-label": "\u5EAD\u671F\u8BE6\u60C5", className: "juscite-schedule-detail" }, h("header", { className: "juscite-schedule-heading" }, h("h2", null, detail.hearing?.title || detail.legacyEvent.title), button("\u6536\u8D77\u8BE6\u60C5", () => setDetail(null))), detail.hearing ? h(import_react5.default.Fragment, null, h("p", null, `${detail.hearing.date} ${detail.hearing.time}\uFF08\u5317\u4EAC\u65F6\u95F4\uFF09 \xB7 ${hearingStates[detail.hearing.status]} \xB7 ${countdown(detail.hearing)}`), h("p", null, `${detail.hearing.court} ${detail.hearing.courtroom} \xB7 \u5BA1\u5224\u957F ${detail.hearing.chiefJudge || "\u672A\u767B\u8BB0"} \xB7 \u627F\u529E\u6CD5\u5B98 ${detail.hearing.judge || "\u672A\u767B\u8BB0"} \xB7 \u4E66\u8BB0\u5458 ${detail.hearing.clerk || "\u672A\u767B\u8BB0"}`), h("p", null, detail.hearing.notes), actions(detail.hearing), h("details", null, h("summary", null, "\u4FEE\u6539\u4E0E\u72B6\u6001\u5386\u53F2\uFF08" + detail.history.length + "\uFF09"), detail.history.map((en, i) => h("p", { key: i }, new Date(en.at).toLocaleString() + " \xB7 " + en.kind + " \xB7 " + (en.before?.date || "\u672A\u767B\u8BB0") + " \u2192 " + en.after.date + " " + hearingStates[en.after.status])))) : h("p", null, detail.note + " \u539F\u65E5\u7A0B\u65F6\u95F4\uFF1A" + detail.legacyEvent.start)),
    form && h(HearingEditor, { initial: form, cases, busy, error, save: (v) => {
      void run(async () => {
        const r = await request("/hearings/save", v);
        setForm(null);
        choose(r.hearing.date);
        setDetail(await request("/hearings/item?id=" + encodeURIComponent(r.hearing.id)));
        factsChanged();
        setNotice(r.preserved ? "\u8BE5UID\u5DF2\u6709\u5EAD\u671F\uFF0C\u5DF2\u4FDD\u7559\u539F\u8BB0\u5F55\uFF1B\u8BF7\u67E5\u770B\u539F\u8BB0\u5F55\u590D\u6838\uFF0C\u4E0D\u4F1A\u91CD\u590D\u767B\u8BB0\u3002" : "\u5EAD\u671F\u5DF2\u4FDD\u5B58\uFF1B\u4EE5\u5DF2\u6838\u5BF9\u7684\u6CD5\u9662\u901A\u77E5\u4E3A\u51C6");
      }, "");
    }, close: () => setForm(null) }),
    connections && h(CalendarConnections, { close: () => setConnections(false) }),
    reschedule && h(RescheduleModal, { initial: reschedule, busy, error, save: (v) => {
      void overrideRun(async () => {
        await request("/hearings/override", { id: v.hearing.id, manualDate: v.date + "T" + v.time, expectedSourceKey: overrides[v.hearing.id]?.sourceKey });
        setReschedule(null);
      }, "\u5DF2\u6309\u4EBA\u5DE5\u65E5\u671F\u8986\u76D6\uFF1B\u62BD\u53D6\u5237\u65B0\u540E\u4E0D\u4F1A\u88AB\u8986\u76D6\uFF0C\u6062\u590D\u6E90\u503C\u53EF\u56DE\u9000\u3002");
    }, close: () => setReschedule(null) })
  );
}

// plugins/dsh-engine/schedule-links/client/schedule-client-source.js
var { useState: useState5, useEffect: useEffect5, useRef: useRef5 } = import_react6.default;
var toLocalInput = (iso) => {
  const d = new Date(iso), pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function TextToJobPanel({ models, onCreated }) {
  const [text, setText] = useState5(""), [parsed, setParsed] = useState5(null), [drafts, setDrafts] = useState5([]);
  const [created, setCreated] = useState5({}), [error, setError] = useState5(""), [notice, setNotice] = useState5(""), [busy, setBusy] = useState5(false);
  const editDraft = (idx, patch) => setDrafts((c) => c.map((r, i) => i === idx ? { ...r, ...patch } : r));
  const parse = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setCreated({});
    try {
      const value = await request("/jobs/prepare-from-text", { text });
      setParsed(value);
      setDrafts((value.candidates || []).map((c) => ({ title: c.title, dueAtLocal: c.dueAt ? toLocalInput(c.dueAt) : "", workspaceRoot: "", modelId: "" })));
      if (!(value.candidates || []).length) setNotice((value.ambiguities || []).join(" ") || "\u672A\u4ECE\u6587\u672C\u89E3\u6790\u51FA\u4EFB\u52A1\u5019\u9009\u3002");
    } catch (f) {
      setError(f.message);
    } finally {
      setBusy(false);
    }
  };
  const confirmJob = async (idx) => {
    const draft = drafts[idx] || {};
    if (!draft.title?.trim() || !draft.modelId || !draft.workspaceRoot.trim()) {
      setError("\u8BF7\u5148\u8865\u5168\u4EFB\u52A1\u76EE\u6807\u3001\u6A21\u578B\u4E0E\u5DE5\u4F5C\u533A\u76EE\u5F55\uFF0C\u518D\u786E\u8BA4\u5EFA\u5355");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const value = await request("/scheduled-jobs/create", {
        title: draft.title,
        prompt: draft.title,
        workspaceRoot: draft.workspaceRoot.trim(),
        modelId: draft.modelId,
        mode: "agent",
        schedule: draft.dueAtLocal ? { kind: "at", at: new Date(draft.dueAtLocal).toISOString() } : { kind: "manual" }
      });
      const job = value.job || {};
      setCreated((c) => ({ ...c, [idx]: job }));
      setNotice("\u5DF2\u5EFA\u5355\uFF1A" + job.id + " \xB7 \u4E0B\u6B21\u8FD0\u884C " + (job.nextRunAt ? new Date(job.nextRunAt).toLocaleString("zh-CN") : "\u624B\u52A8\u8282\u594F\uFF0C\u65E0\u4E0B\u6B21\u8FD0\u884C"));
      onCreated?.();
    } catch (f) {
      setError(f.message);
    } finally {
      setBusy(false);
    }
  };
  const candidates = parsed?.candidates || [];
  return h(
    "section",
    { className: "juscite-schedule-detail", "aria-label": "\u4ECE\u6587\u672C\u5EFA\u4EFB\u52A1\uFF08\u5019\u9009\u786E\u8BA4\u540E\u624D\u5EFA\u5355\uFF09" },
    h("h2", null, "\u4ECE\u6587\u672C\u5EFA\u4EFB\u52A1"),
    h("p", { className: "muted" }, "\u7C98\u8D34\u4E00\u53E5\u5E26\u65F6\u95F4/\u8303\u56F4/\u76EE\u6807\u4EFB\u52A1\u7684\u8BDD\uFF1B\u5148\u751F\u6210\u53EF\u7F16\u8F91\u5019\u9009\uFF0C\u6B67\u4E49\u65F6\u95F4\u4FDD\u5F85\u586B\uFF08\u9AD8\u4EAE\uFF09\uFF0C\u9010\u6761\u786E\u8BA4\u540E\u624D\u771F\u6B63\u5EFA\u5355\uFF1B\u51C6\u5907\u8FC7\u7A0B\u96F6\u6A21\u578B\u5916\u5199\u3001\u96F6\u81EA\u52A8\u63D0\u4EA4\u3002"),
    h(
      "form",
      { onSubmit: parse },
      h("textarea", { required: true, rows: 2, value: text, onChange: (e) => setText(e.target.value), "aria-label": "\u5F85\u89E3\u6790\u4EFB\u52A1\u6587\u672C", placeholder: "\u4F8B\uFF1A\u4E0B\u5468\u4E09 10 \u70B9\u63D0\u9192\u6211\u63D0\u4EA4\u7B54\u8FA9", style: { width: "100%", maxWidth: 880 } }),
      h("div", { className: "juscite-schedule-actions" }, h("button", { type: "submit", className: "juscite-schedule-button primary", disabled: busy || !text.trim() }, busy ? "\u89E3\u6790\u4E2D\u2026" : "\u751F\u6210\u5019\u9009"))
    ),
    error && h("p", { role: "alert", className: "error" }, error),
    notice && h("p", { role: "status", className: "notice" }, notice),
    (parsed?.ambiguities || []).length > 0 && candidates.length > 0 && h("ul", { className: "muted" }, parsed.ambiguities.map((l, i) => h("li", { key: i }, l))),
    candidates.length ? h("ol", null, candidates.map((c, idx) => {
      const draft = drafts[idx] || {}, receipt = created[idx];
      return h(
        "li",
        { key: idx, "data-candidate-index": idx },
        h(
          "div",
          { className: "juscite-schedule-grid" },
          h("label", null, "\u4EFB\u52A1\u76EE\u6807\uFF08\u53EF\u7F16\u8F91\uFF09", h("input", { value: draft.title || "", onChange: (e) => editDraft(idx, { title: e.target.value }) })),
          h("label", null, "\u8FD0\u884C\u65F6\u95F4", h("input", { type: "datetime-local", className: c.dueAt ? void 0 : "juscite-schedule-due-pending", value: draft.dueAtLocal || "", "aria-label": c.dueAt ? "\u8FD0\u884C\u65F6\u95F4" : "\u8FD0\u884C\u65F6\u95F4\uFF08\u5F85\u586B\uFF09", placeholder: c.dueAt ? "" : "\u65F6\u95F4\u5F85\u586B\uFF1A\u4EBA\u5DE5\u786E\u8BA4\u540E\u9009\u62E9", onChange: (e) => editDraft(idx, { dueAtLocal: e.target.value }) })),
          h("label", null, "\u6A21\u578B", h("select", { "aria-label": "\u6A21\u578B", value: draft.modelId || "", onChange: (e) => editDraft(idx, { modelId: e.target.value }) }, h("option", { value: "" }, models.length ? "\u8BF7\u9009\u62E9\u6A21\u578B" : "\u6A21\u578B\u76EE\u5F55\u8BFB\u53D6\u4E2D\u2026"), models.map((id) => h("option", { key: id, value: id }, id)))),
          h("label", null, "\u5DE5\u4F5C\u533A\u76EE\u5F55", h("input", { value: draft.workspaceRoot || "", placeholder: "\u672C\u673A\u5DE5\u4F5C\u533A\u7EDD\u5BF9\u8DEF\u5F84", onChange: (e) => editDraft(idx, { workspaceRoot: e.target.value }) }))
        ),
        h("p", { className: "muted" }, "\u8BC6\u522B\u7247\u6BB5\uFF1A" + (c.range || "\u2014") + " \xB7 \u7F6E\u4FE1\uFF1A" + (c.confidence === "high" ? "\u9AD8\uFF08\u65E5\u671F\u4E0E\u65F6\u70B9\u660E\u786E\uFF09" : "\u4F4E\uFF08\u5F85\u4EBA\u5DE5\u786E\u8BA4\uFF09")),
        receipt ? h("p", { role: "status", className: "notice", "data-created-job-id": receipt.id }, "\u5DF2\u5EFA\u5355\uFF1A" + receipt.id + " \xB7 \u4E0B\u6B21\u8FD0\u884C " + (receipt.nextRunAt ? new Date(receipt.nextRunAt).toLocaleString("zh-CN") : "\u624B\u52A8\u8282\u594F\uFF0C\u65E0\u4E0B\u6B21\u8FD0\u884C")) : h("div", { className: "juscite-schedule-actions" }, h("button", { type: "button", className: "juscite-schedule-button primary", disabled: busy || !draft.title?.trim() || !draft.modelId || !draft.workspaceRoot?.trim(), onClick: () => {
          void confirmJob(idx);
        } }, busy ? "\u5EFA\u5355\u4E2D\u2026" : "\u786E\u8BA4\u5EFA\u5355"))
      );
    })) : null
  );
}
function Advanced({ filters, change, path, params }) {
  const [error, setError] = useState5("");
  async function download() {
    try {
      const rows = [];
      for (let page = 1; ; page++) {
        const result = await request(path + "?" + new URLSearchParams({ ...params, ...filters, page, pageSize: 100, export: 1 }));
        const chunk = result[path.slice(1)];
        rows.push(...chunk);
        if (rows.length >= result.total) break;
        if (!chunk.length) throw Error("\u5217\u8868\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u5BFC\u51FA");
      }
      if (!rows.length) throw Error("\u6CA1\u6709\u6709\u6743\u5BFC\u51FA\u7684\u5339\u914D\u8BB0\u5F55");
      const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.download = "\u5DF2\u7B5B\u9009\u65E5\u7A0B.json";
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1e3);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }
  return h(
    "div",
    { className: "juscite-schedule-grid" },
    ...[["from", "\u8D77\u59CB\u65E5"], ["to", "\u622A\u81F3\u65E5"], ["assignee", "\u627F\u529E\u6807\u8BC6"], ["type", "\u7C7B\u578B\uFF08\u591A\u9879\u7528\u9017\u53F7\u9694\u5F00\uFF09"]].map(([k, l]) => h(Field, { key: k, label: l, type: ["from", "to"].includes(k) ? "date" : "text", value: filters[k] || "", onChange: (e) => change({ ...filters, [k]: e.target.value.replaceAll("\uFF0C", ",") }) })),
    button("\u5BFC\u51FA\u7B5B\u9009\u7ED3\u679C", download),
    error && h("p", { role: "alert" }, error)
  );
}
function Evidence({ row }) {
  const [context, update] = useState5(null);
  const locate = async () => {
    try {
      update({ row, value: await request("/deadlines/extract/start", { caseId: row.caseId, locate: row }) });
    } catch (e) {
      update({ row, error: e.message });
    }
  };
  return h(
    "div",
    { style: { overflowWrap: "anywhere" } },
    h("strong", null, row.title + " \xB7 " + (row.date || "\u5F85\u6838")),
    h("p", null, [row.assetKey, row.start, row.ruleVersion, row.basis, row.period, row.trigger, row.reason].filter(Boolean).join(" \xB7 ")),
    row.quote && h(
      "details",
      null,
      h("summary", null, `${row.materialId} \xB7 ${row.revision} \xB7 \u7B2C${row.page}\u9875 \xB7 \u7B2C${row.segment}\u6BB5 \xB7 \u5B57\u7B26 ${row.offset}\u2013${row.end}`),
      h("blockquote", null, row.quote),
      button("\u590D\u8BFB\u539F\u9875\u4E0A\u4E0B\u6587", locate),
      context?.row === row && (context.error ? h("p", { role: "alert" }, context.error) : h("p", null, context.value.before, h("mark", null, context.value.quote), context.value.after))
    )
  );
}
function ScanPlanView({ plan, rows, active, preservation, model, setModel, allow, setAllow, busy, checked, tick, accept, store, onNextBatch }) {
  const candidates = rows.flatMap((r) => r.candidates || []), valid = candidates.filter((r) => r.date && !r.release);
  return h(
    import_react6.default.Fragment,
    null,
    h("p", null, `\u6309\u6279\u5904\u7406\uFF0C\u6BCF\u6279\u6700\u591A 80 \u6BB5\u3001\u6B63\u6587\u7EA6 11000 \u5B57\u7B26\u3002\u5DF2\u8BFB ${plan.pages} \u9875 / ${plan.segments} \u6BB5 \xB7 ${rows.length}/${plan.batchCount} \u6279${active ? " \xB7 \u5904\u7406\u4E2D " + active : ""} \xB7 \u8DF3\u8FC7 ${rows.reduce((n, r) => n + (r.skipped?.length || 0), 0)} \u6BB5`),
    h("details", null, h("summary", null, plan.partial ? "\u8986\u76D6\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u6838\u5BF9\u7F3A\u9875\u6216\u5931\u6548\u6765\u6E90" : "\u672C\u6B21\u8303\u56F4\u4EC5\u542B\u5DF2\u53D1\u5E03\u6750\u6599"), plan.documents.map((v) => h("p", { key: v.materialId }, v.title + " \xB7 " + v.revision)), plan.missing.map((v, i) => h("p", { key: i }, v.materialId + " \xB7 " + v.reason + " " + (v.page || "")))),
    rows.some((r) => r.skipped?.length > 0) && h("details", null, h("summary", null, "\u90E8\u5206\u6750\u6599\u5931\u6548\uFF0C\u9700\u91CD\u65B0\u626B\u63CF"), rows.flatMap((r) => r.skipped || []).map((v, i) => h("p", { key: i }, `${v.materialId} \xB7 ${v.revision} \xB7 \u7B2C${v.page}\u9875 \xB7 \u7B2C${v.segment}\u6BB5`))),
    !preservation && rows.length < plan.batchCount && h(
      "div",
      null,
      h(Field, { label: "\u5DF2\u914D\u7F6E\u6A21\u578B\u6807\u8BC6", value: model, disabled: busy, onChange: (e) => {
        setModel(e.target.value);
        setAllow(false);
      } }),
      h("label", null, h("input", { type: "checkbox", checked: allow, disabled: busy, onChange: (e) => setAllow(e.target.checked) }), "\u6211\u786E\u8BA4\u6709\u6743\u5C06\u4E0B\u4E00\u6279\u9884\u7B5B\u6458\u5F55\u53D1\u9001\u7ED9\u6240\u9009\u6A21\u578B"),
      button("\u63D0\u53D6\u4E0B\u4E00\u6279", onNextBatch, { disabled: busy || !allow || !model })
    ),
    preservation && valid.length > 0 && h("div", null, button("\u9009\u4E2D\u53EF\u767B\u8BB0\u9879", () => tick(valid), { disabled: busy }), button("\u5DF2\u6838\u5BF9\u539F\u4EF6\uFF0C\u767B\u8BB0\u6240\u9009 " + checked.length + " \u9879", () => store(checked), { disabled: busy || !checked.length })),
    candidates.map((r, i) => h(
      "article",
      { key: i },
      h(Evidence, { row: r }),
      !preservation ? button("\u5E26\u5165\u9884\u89C8", () => accept(r), { disabled: busy || r.unlocated }) : r.date && (r.release ? button("\u6838\u5BF9\u89E3\u9664\u8BB0\u5F55", () => store([r]), { disabled: busy }) : h("label", null, h("input", { type: "checkbox", disabled: busy, checked: checked.includes(r), onChange: (e) => tick(e.target.checked ? [...checked, r] : checked.filter((v) => v !== r)) }), "\u767B\u8BB0\u6B64\u9879"))
    ))
  );
}
function ScanPanel({ cases, preservation = false, accept }) {
  const [opened, setOpen] = useState5(false), [caseId, pick] = useState5(""), [items, setItems] = useState5([]), [materialId, select] = useState5("");
  const [model, setModel] = useState5(""), [plan, setPlan] = useState5(null), [rows, setRows] = useState5([]), [message, note] = useState5("");
  const [busy, working] = useState5(false), [checked, tick] = useState5([]), [active, setActive] = useState5(null), [allow, setAllow] = useState5(false);
  const seq = useRef5(0), stop = useRef5(false), current = useRef5(null), mode = preservation ? "preservation" : "extract";
  const halt = () => {
    stop.current = true;
    if (current.current) request("/deadlines/extract/batch", { ...current.current, cancel: true }).catch((e) => note(e.message));
  };
  useEffect5(() => () => {
    seq.current++;
    halt();
  }, []);
  const run = async (action) => {
    const id = ++seq.current;
    note("");
    working(true);
    stop.current = false;
    try {
      await action(id);
    } catch (e) {
      if (id === seq.current) note(e.message);
    } finally {
      if (id === seq.current) {
        working(false);
        setActive(null);
        current.current = null;
      }
    }
  };
  const clear = () => {
    setRows([]);
    setPlan(null);
    tick([]);
    setAllow(false);
    note("");
  };
  const process = async (value, prev) => {
    let results = prev.filter((r) => r.status === "done" || r.candidates);
    setRows(results);
    for (let batchId = 1; batchId <= value.batchCount && !stop.current; batchId++) {
      if (results.some((r) => r.batchId === batchId)) continue;
      current.current = { caseId, scanId: value.scanId, batchId };
      setActive(batchId);
      if (!preservation) setAllow(false);
      results = [...results, await request("/deadlines/extract/batch", { ...current.current, model, allowOutbound: allow })];
      setRows(results);
      if (!preservation) break;
    }
    setAllow(false);
  };
  const begin = (resume) => {
    clear();
    void run(async () => {
      const v = await request("/deadlines/extract/start", { caseId, mode, materialId, resume });
      setPlan(v);
      if (preservation) await process(v, v.results || []);
      else setRows((v.results || []).filter((r) => r.status === "done"));
    });
  };
  const store = (selected) => run(async () => {
    let n = 0;
    for (const row of selected) {
      if (stop.current) break;
      const data = { caseId, mode: "manual", title: row.title, dueDate: row.date, type: "\u4FDD\u5168", candidate: row, sourceConfirmed: true };
      if (row.release) {
        const matches = (await request("/deadlines?" + new URLSearchParams({ caseId, type: "\u4FDD\u5168", pageSize: 100 }))).deadlines.filter((v2) => v2.origin?.assetKey === row.assetKey);
        if (matches.length !== 1) throw Error("\u8BF7\u5148\u5728\u671F\u9650\u9875\u786E\u8BA4\u552F\u4E00\u5173\u8054\u7684\u4FDD\u5168\u8BB0\u5F55");
        const v = matches[0];
        if (!window.confirm(`\u786E\u8BA4\u89E3\u9664 ${v.title}\uFF08${v.dueDate}\uFF09\u5E76\u53D6\u6D88\u8BE5\u6761\u671F\u9650\uFF1F`)) return;
        Object.assign(data, { releaseId: v.id, releaseRevision: v.revision });
      }
      const res = await request("/deadlines/save", data);
      n++;
      note(`\u5DF2\u5904\u7406 ${n} \u9879\uFF0C\u6700\u8FD1\u4E00\u9879 ${res.deadline.id}${res.preserved ? " \xB7 \u5DF2\u4FDD\u7559\u539F\u767B\u8BB0\uFF0C\u8BF7\u6838\u5BF9\u662F\u5426\u8FC7\u671F" : ""}`);
      window.dispatchEvent(new Event("juscite-business-facts-changed"));
    }
    tick([]);
  });
  return h(
    "section",
    { className: "juscite-schedule-detail" },
    button(preservation ? "\u4FDD\u5168\u5230\u671F\u63A8\u7B97" : "\u4ECE\u6750\u6599\u63D0\u53D6\u671F\u9650", () => setOpen(!opened), { "aria-expanded": opened, disabled: busy }),
    opened && h(
      import_react6.default.Fragment,
      null,
      h("p", null, "\u4EC5\u4F9B\u590D\u6838\u3002\u8BF7\u6838\u5BF9\u539F\u4EF6\u3001\u8D77\u7B97\u4E8B\u5B9E\u3001\u671F\u9650\u4E0E\u9002\u7528\u4F9D\u636E\uFF0C\u6CD5\u5F8B\u6548\u529B\u672A\u77E5\u3002"),
      h("label", null, "\u626B\u63CF\u6848\u4EF6", h("select", { disabled: busy, value: caseId, onChange: (e) => {
        clear();
        pick(e.target.value);
        select("");
        setItems([]);
        if (e.target.value && preservation) void run(async () => setItems((await request("/deadlines/extract/start", { caseId: e.target.value, list: true })).items));
      } }, h("option", { value: "" }, "\u8BF7\u9009\u62E9\u6848\u4EF6"), cases.map((v) => h("option", { key: v.id, value: v.id }, v.title)))),
      preservation && h("label", null, "\u88C1\u5B9A\u6750\u6599", h("select", { disabled: busy, value: materialId, onChange: (e) => {
        clear();
        select(e.target.value);
      } }, h("option", { value: "" }, "\u8BF7\u9009\u62E9\u6750\u6599"), items.map((v) => h("option", { key: v.document, value: v.document }, v.title)))),
      button("\u672C\u673A\u626B\u63CF", () => begin(false), { disabled: busy || !caseId || preservation && !materialId }),
      button("\u6062\u590D\u4E0A\u6B21\u6279\u6B21", () => begin(true), { disabled: busy || !caseId }),
      busy && button("\u505C\u6B62\u5904\u7406", halt),
      message && h("p", { role: "status" }, message),
      plan && h(ScanPlanView, { plan, rows, active, preservation, model, setModel, allow, setAllow, busy, checked, tick, accept, store, onNextBatch: () => run(() => process(plan, rows)) })
    )
  );
}
var css = `
  .juscite-schedule-page{max-width:1260px;padding:24px;color:var(--ds-text)}.juscite-schedule-heading{display:flex;justify-content:space-between;align-items:center;gap:14px}.juscite-schedule-heading h1{font-size:22px;margin:0}.juscite-schedule-heading h2{font-size:17px;margin:0}.juscite-schedule-page .muted{color:var(--ds-text-muted);font-size:12px;line-height:1.7}.juscite-schedule-page .error{color:var(--ds-danger);font-size:13px}.juscite-schedule-page .notice{color:var(--ds-accent);font-size:13px}.juscite-schedule-button{font:inherit;cursor:pointer;padding:7px 10px;min-height:34px;border:1px solid var(--ds-border);border-radius:6px;color:var(--ds-text);background:var(--ds-surface-card)}.juscite-schedule-button:disabled{opacity:.5;cursor:default}.juscite-schedule-button.primary{color:var(--ds-accent-foreground,#fff);background:var(--ds-accent);border-color:var(--ds-accent)}.juscite-schedule-button:hover:not(:disabled){background:var(--ds-surface-hover)}.juscite-schedule-button.primary:hover:not(:disabled){filter:brightness(.95);background:var(--ds-accent)}
  .juscite-schedule-editor,.juscite-schedule-detail{border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);padding:18px;margin:18px 0}.juscite-schedule-editor h2{font-size:17px;margin:0 0 16px}.juscite-schedule-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:880px}.juscite-schedule-grid label,.juscite-schedule-filters label{display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:0}.juscite-schedule-grid .wide{grid-column:1/-1}.juscite-schedule-grid label.inline{flex-direction:row;align-items:center}.juscite-schedule-page input,.juscite-schedule-page select,.juscite-schedule-page textarea{font:inherit;padding:8px 10px;min-height:36px;border:1px solid var(--ds-border);border-radius:6px;background:var(--ds-surface-card);color:var(--ds-text);max-width:100%}.juscite-schedule-page input[type=checkbox]{min-height:0}.juscite-schedule-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}.juscite-schedule-confirm{display:flex;align-items:center;gap:8px;margin:14px 0;font-size:13px}.juscite-schedule-filters{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:20px 0 14px}.juscite-schedule-filters label{min-width:135px}.juscite-schedule-calculation{margin:16px 0;padding:14px;background:var(--ds-accent-soft);border-radius:6px;font-size:13px;line-height:1.7}.juscite-schedule-calculation h3{margin:0 0 10px;font-size:16px}.juscite-schedule-calculation p{margin:7px 0}.juscite-schedule-calculation small{display:block;color:var(--ds-text-muted)}.juscite-schedule-calculation a{color:var(--ds-accent)}.juscite-schedule-history{padding:10px 0;border-top:1px solid var(--ds-border)}.juscite-schedule-page summary{cursor:pointer;line-height:1.8;font-size:13px}
  .juscite-schedule-table-wrap{border:1px solid var(--ds-border);border-radius:8px;overflow:auto;background:var(--ds-surface-card)}.juscite-schedule-page table{border-collapse:collapse;width:100%;font-size:13px;min-width:760px}.juscite-schedule-page th,.juscite-schedule-page td{text-align:left;vertical-align:top;padding:13px 12px;border-bottom:1px solid var(--ds-border-muted)}.juscite-schedule-page th{font-weight:500;color:var(--ds-text-muted);white-space:nowrap}.juscite-schedule-page tr:last-child td{border-bottom:0}.juscite-schedule-page td small{display:block;margin-top:5px;color:var(--ds-text-muted);font-size:11px}.juscite-schedule-page td .juscite-schedule-actions{margin:0;min-width:210px}.juscite-schedule-page td button{font-size:11px;padding:4px 7px;min-height:29px}.juscite-schedule-empty{padding:28px 16px;text-align:center;color:var(--ds-text-muted);font-size:13px}.juscite-schedule-footer{display:flex;justify-content:space-between;gap:12px;align-items:center;color:var(--ds-text-muted);font-size:12px;padding-top:4px}.juscite-schedule-page :focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}
  @media(max-width:640px){.juscite-schedule-page{padding:16px}.juscite-schedule-heading{align-items:flex-start}.juscite-schedule-grid{grid-template-columns:1fr}.juscite-schedule-grid .wide{grid-column:auto}.juscite-schedule-filters{display:grid;grid-template-columns:1fr 1fr}.juscite-schedule-filters label{min-width:0}.juscite-schedule-page table{min-width:0}.juscite-schedule-page thead{display:none}.juscite-schedule-page tr{display:block;border-bottom:1px solid var(--ds-border);padding:10px 12px}.juscite-schedule-page td{display:block;padding:5px 0;border:0}.juscite-schedule-page td:before{content:attr(data-label);display:inline-block;min-width:85px;font-size:11px;color:var(--ds-text-muted)}.juscite-schedule-page td small{display:inline-block;margin:0 0 0 8px}.juscite-schedule-page td .juscite-schedule-actions{min-width:0;margin-top:5px}}
  .juscite-schedule-due-pending{border-color:var(--ds-accent);background:var(--ds-accent-soft);box-shadow:inset 0 0 0 1px var(--ds-accent)}
  .juscite-calendar-page{max-width:1540px}.juscite-calendar-clock{font-size:22px;font-variant-numeric:tabular-nums;white-space:nowrap;letter-spacing:1px}.juscite-calendar-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:18px 0}.juscite-calendar-toolbar [aria-pressed=true],.juscite-calendar-tabs [aria-selected=true]{color:var(--ds-accent);border-color:var(--ds-accent);background:var(--ds-accent-soft)}.juscite-calendar-layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px}.juscite-calendar-monthnav{display:flex;align-items:center;gap:12px;margin:8px 0 14px}.juscite-calendar-monthnav h2{font-size:18px;font-weight:550;margin:0 4px}.juscite-calendar-grid{border:1px solid var(--ds-border);border-radius:8px;overflow:hidden;background:var(--ds-surface-card)}.juscite-calendar-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}.juscite-calendar-week [role=columnheader]{text-align:center;font-size:12px;color:var(--ds-text-muted);padding:10px 0;background:var(--ds-surface-hover)}.juscite-calendar-day{font:inherit;min-width:0;min-height:90px;text-align:left;padding:9px 7px;background:var(--ds-surface-card);border:0;border-top:1px solid var(--ds-border-muted);border-right:1px solid var(--ds-border-muted);color:var(--ds-text);cursor:pointer;position:relative}.juscite-calendar-day:nth-child(7){border-right:0}.juscite-calendar-day:hover{background:var(--ds-surface-hover)}.juscite-calendar-day[aria-selected=true]{background:var(--ds-accent-soft);box-shadow:inset 0 0 0 2px var(--ds-accent)}.juscite-calendar-day[aria-current=date] .juscite-calendar-date{font-weight:700;color:var(--ds-accent)}.juscite-calendar-day.outside{color:var(--ds-text-muted);background:var(--ds-surface-hover)}.juscite-calendar-date{display:flex;align-items:center;justify-content:space-between;font-variant-numeric:tabular-nums}.juscite-calendar-day em{font-size:10px;font-style:normal;padding:1px 3px;border-radius:3px}.juscite-calendar-day .holiday{color:var(--ds-danger);background:var(--ds-surface-hover)}.juscite-calendar-day .makeup{color:var(--ds-accent);background:var(--ds-accent-soft)}.juscite-calendar-day small{font-size:10px;display:block;margin:5px 0;color:var(--ds-text-muted)}.juscite-calendar-badges{display:flex;flex-wrap:wrap;gap:3px}.juscite-calendar-badges i{font-style:normal;font-size:9px;white-space:nowrap;color:var(--ds-accent);background:var(--ds-accent-soft);padding:1px 3px;border-radius:3px}.juscite-calendar-daypanel{float:none;width:auto;padding:16px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);max-height:710px;overflow:auto}.juscite-calendar-daypanel h2{font-size:14px}.juscite-calendar-item{padding:12px 0;border-bottom:1px solid var(--ds-border-muted);font-size:12px;line-height:1.7;overflow-wrap:anywhere}.juscite-calendar-item:last-child{border:0}.juscite-calendar-item strong{font-weight:550}.juscite-calendar-item p{color:var(--ds-text-muted);margin:4px 0}.juscite-calendar-item button{font-size:11px;padding:4px 7px;min-height:28px}.juscite-calendar-bottom{align-items:start;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;margin-top:20px}.juscite-calendar-culture,.juscite-calendar-weekpanel{padding:18px;border:1px solid var(--ds-border);border-radius:8px;background:var(--ds-surface-card);font-size:12px;line-height:1.8}.juscite-calendar-bottom h2{font-size:16px;font-weight:550;margin:0 0 12px}.juscite-calendar-bottom h3{font-size:14px;font-weight:550}.juscite-calendar-weekpanel{max-height:650px;overflow:auto}.juscite-calendar-culture a{color:var(--ds-accent)}.juscite-calendar-search{display:flex;flex-direction:column;gap:8px;font-size:12px;max-width:500px;margin:18px 0}.juscite-calendar-tabs{display:flex;gap:7px;flex-wrap:wrap;margin-bottom:14px}.juscite-calendar-sort{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;white-space:nowrap}.juscite-calendar-page table{min-width:1100px}.juscite-calendar-page td .juscite-schedule-actions{min-width:260px}
  .juscite-calendar-overlay{position:fixed;inset:0;background:#0005;z-index:60;display:flex;align-items:center;justify-content:center;padding:20px}.juscite-calendar-modal{width:800px;max-width:100%;max-height:calc(100vh - 40px);overflow:auto;padding:22px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:10px;box-shadow:0 18px 55px #0003}.juscite-calendar-modal.fullscreen{width:100%;height:100%;max-height:none}.juscite-calendar-modal>.juscite-schedule-heading{margin-bottom:18px}.juscite-calendar-modal h2{font-size:18px}.juscite-calendar-modal h3{font-size:15px}.juscite-calendar-modal .juscite-schedule-grid{max-width:none}.juscite-calendar-connection-row{display:flex;flex-wrap:wrap;gap:10px 20px;padding:7px 0;font-size:12px}.juscite-calendar-connection-row label{display:flex;align-items:center;gap:6px}.juscite-calendar-page .juscite-calendar-modal .inline{display:flex;flex-direction:row;align-items:center;gap:8px}.juscite-calendar-overlay [role=alertdialog]{border-top:1px solid var(--ds-border);margin-top:12px;padding-top:8px;font-size:12px}
  @media(max-width:1120px){.juscite-calendar-layout{grid-template-columns:minmax(0,1fr)}.juscite-calendar-daypanel{max-height:370px}.juscite-calendar-bottom{grid-template-columns:1fr}}@media(max-width:640px){.juscite-calendar-clock{font-size:18px}.juscite-calendar-day{padding:7px 3px;min-height:84px}.juscite-calendar-day small{font-size:9px}.juscite-calendar-badges i{font-size:8px;padding:0 1px}.juscite-calendar-monthnav{gap:8px}.juscite-calendar-monthnav h2{font-size:16px}.juscite-calendar-page table{min-width:0}.juscite-calendar-page td .juscite-schedule-actions{min-width:0}.juscite-calendar-overlay{padding:10px}.juscite-calendar-modal{padding:16px;max-height:calc(100vh - 20px)}.juscite-calendar-modal .juscite-schedule-heading{align-items:flex-start}}
`;
var schedule_client_source_default = {
  name: "juscite-schedule-client",
  inject: ["slots"],
  apply(ctx) {
    ctx.effect(() => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.appendChild(style);
      return () => style.remove();
    }, void 0, "application");
    ctx.effect(() => {
      const admit = () => request("/scheduled-jobs/session/admit", {}).catch((error) => {
        if (error.status !== 401 && error.status !== 403) window.dispatchEvent(new CustomEvent("juscite-schedule-jobs-admit-error", { detail: String(error.message || error) }));
      });
      void admit();
      const onAdmitError = (event) => {
        if (event?.detail) console.warn("[juscite-schedule-links] \u5B9A\u65F6\u4F1A\u8BDD\u63A5\u901A\u5931\u8D25\uFF1A", event.detail);
      };
      window.addEventListener("juscite:access-changed", admit);
      window.addEventListener("juscite-schedule-jobs-admit-error", onAdmitError);
      return () => {
        window.removeEventListener("juscite:access-changed", admit);
        window.removeEventListener("juscite-schedule-jobs-admit-error", onAdmitError);
      };
    }, void 0, "application");
    ctx.slots.register({ name: "sidebar.pages", key: "butler-deadlines", id: "butler-deadlines", scope: "application", category: "deadlines", order: 5, label: "\u671F\u9650\u7BA1\u7406" }, (props) => h(DeadlinesPage, { ...props, ScanPanel, Advanced, Evidence, TextToJobPanel }));
    ctx.slots.register({ name: "sidebar.pages", key: "hearing-calendar", id: "hearing-calendar", scope: "application", category: "deadlines", order: 0, label: "\u5F00\u5EAD\u65E5\u5386" }, (props) => h(HearingCalendarPage, { ...props, ScanPanel, Advanced }));
  }
};

const __plugin=module.exports.default??module.exports;return __plugin;}});
