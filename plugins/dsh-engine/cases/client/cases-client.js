window.__ModuleLoader__.load({id:"@juscite/dsh-cases/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/cases/client/cases-client-source.js
var cases_client_source_exports = {};
__export(cases_client_source_exports, {
  default: () => cases_client_source_default
});
module.exports = __toCommonJS(cases_client_source_exports);
var React = require("react");
var h = React.createElement;
var { useState, useEffect, useRef } = React;
var API = "/v1/dsh/plugin-api/api/juscite-cases";
var color = { text: "var(--ds-text)", muted: "var(--ds-text-muted)", border: "var(--ds-border)", card: "var(--ds-panel)", background: "var(--ds-background)", danger: "var(--ds-danger)" };
var control = { font: "inherit", color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: "7px 10px", minHeight: 34 };
var primaryControl = { ...control, background: "var(--ds-accent)", color: "var(--ds-accent-foreground)", borderColor: "var(--ds-accent)" };
var leadCell = { padding: "12px 8px", textAlign: "left", borderBottom: "1px solid var(--ds-border)", verticalAlign: "top" };
var button = (label, onClick, disabled = false, more = {}) => h("button", { type: "button", onClick, disabled, style: { ...control, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.55 : 1 }, ...more }, label);
async function api(path, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  let result;
  try {
    result = JSON.parse(response.body || "{}");
  } catch {
    throw new Error("\u672A\u6536\u5230\u53EF\u8BFB\u53D6\u7684\u54CD\u5E94\uFF0C\u8BF7\u91CD\u8BD5");
  }
  if (!response.ok) {
    const error = new Error(typeof result.error === "string" ? result.error : result.error?.message || result.message || "\u64CD\u4F5C\u672A\u5B8C\u6210");
    error.payload = result;
    throw error;
  }
  return result;
}
var money = (cents) => {
  const value = BigInt(cents || 0), abs = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
};
var centsTextOf = (value, label = "\u91D1\u989D") => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error(`${label}\u8BF7\u586B\u5199\u975E\u8D1F\u91D1\u989D\uFF0C\u6700\u591A\u4E24\u4F4D\u5C0F\u6570`);
  const [whole, fraction = ""] = value.split(".");
  return String(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")));
};
var centsOf = (value) => {
  const cents = Number(centsTextOf(value, "\u6807\u7684\u989D"));
  if (!Number.isSafeInteger(cents)) throw new Error("\u91D1\u989D\u8D85\u51FA\u5F53\u524D\u8868\u5355\u7CBE\u786E\u8303\u56F4");
  return cents;
};
var statusNames = { draft: "\u8349\u7A3F", active: "\u5728\u529E", closed: "\u5DF2\u7ED3\u6848", archived: "\u5DF2\u5F52\u6863" };
var fresh = () => ({ title: "", party: "", caseNo: "", owner: "", case_type: "civil_first", cause: "", court: "", procedure_code: "", our_role: "", opponent: "", amount: "", agency_fee: "", opened_on: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE"), closed_on: "", case_status: "draft", conflictReviewed: false, conflictReason: "" });
var WAPI = "/v1/dsh/plugin-api/api/juscite-workspace";
var itemStatusNames = { queued: "\u6392\u961F", parsing: "\u89E3\u6790\u4E2D", recognizing: "\u8BC6\u522B\u4E2D", done: "\u5B8C\u6210", partial: "\u90E8\u5206\u5B8C\u6210", rejected: "\u62D2\u7EDD", failed: "\u5931\u8D25", cancelled: "\u5DF2\u53D6\u6D88", interrupted: "\u5DF2\u4E2D\u65AD" };
function CaseMaterialJobs({ caseId }) {
  const [paths, setPaths] = useState([]), [folder, setFolder] = useState("");
  const [job, setJob] = useState(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const pollRef = useRef(null), seqRef = useRef(0);
  const wcall = async (path, body) => {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(WAPI + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
    let result;
    try {
      result = JSON.parse(response.body || "{}");
    } catch {
      throw new Error("\u672A\u6536\u5230\u53EF\u8BFB\u53D6\u7684\u54CD\u5E94\uFF0C\u8BF7\u91CD\u8BD5");
    }
    if (!response.ok) {
      const e = new Error(typeof result.error === "string" ? result.error : result.error?.message || result.message || "\u64CD\u4F5C\u672A\u5B8C\u6210");
      e.payload = result;
      throw e;
    }
    return result;
  };
  const stopPoll = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };
  const poll = (jobId) => {
    stopPoll();
    const seq = seqRef.current;
    pollRef.current = setInterval(async () => {
      try {
        const value = await wcall("/materials/job?id=" + encodeURIComponent(jobId));
        if (seq !== seqRef.current) return;
        setJob(value.job);
        if (!["queued", "running"].includes(value.job.status)) stopPoll();
      } catch {
      }
    }, 1500);
  };
  useEffect(() => {
    seqRef.current += 1;
    stopPoll();
    setJob(null);
    setPaths([]);
    setError("");
    setNotice("");
    let active = true;
    wcall("/materials/jobs?caseId=" + encodeURIComponent(caseId)).then((value) => {
      if (!active) return;
      const latest = (value.jobs || [])[0];
      if (latest) {
        setJob(latest);
        if (["queued", "running"].includes(latest.status)) poll(latest.id);
      }
    }).catch(() => {
    });
    return () => {
      active = false;
      stopPoll();
    };
  }, [caseId]);
  useEffect(() => () => stopPoll(), []);
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const pickFiles = async (event) => {
    const files = [...event.target.files ?? []];
    if (!files.length) return;
    try {
      const picked = [];
      for (const file of files) {
        const localPath = await window.dsGui.getLocalFilePath(file);
        if (localPath) picked.push(localPath);
      }
      if (!picked.length) throw new Error("\u65E0\u6CD5\u53D6\u5F97\u6240\u9009\u6587\u4EF6\u7684\u672C\u673A\u8DEF\u5F84\uFF0C\u8BF7\u5728\u684C\u9762\u5E94\u7528\u4E2D\u9009\u62E9");
      setPaths(picked);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };
  const start = () => run(async () => {
    const value = await wcall("/materials/jobs", { caseId, ...paths.length ? { paths } : { directories: folder.trim() ? [folder.trim()] : [] } });
    setJob(value.job);
    setNotice(value.reused ? "\u540C\u6279\u6750\u6599\u5DF2\u5728\u4F5C\u4E1A\u4E2D\uFF0C\u590D\u7528\u539F\u4F5C\u4E1A\u3002" : "\u6750\u6599\u4F5C\u4E1A\u5DF2\u63D0\u4EA4\u3002");
    poll(value.job.id);
  });
  const cancel = () => run(async () => {
    if (!job) return;
    const value = await wcall("/materials/cancel", { id: job.id });
    setJob(value.job);
    setNotice("\u5DF2\u8BF7\u6C42\u53D6\u6D88\uFF1B\u5DF2\u5B8C\u6210\u6750\u6599\u4FDD\u7559\u3002");
  });
  const retryFailed = () => run(async () => {
    if (!job) return;
    const value = await wcall("/materials/retry", { id: job.id });
    setJob(value.job);
    setNotice("\u5931\u8D25/\u7F3A\u9875\u4EF6\u5DF2\u91CD\u65B0\u6392\u961F\uFF1B\u6210\u529F\u4EF6\u76F4\u63A5\u590D\u7528\u7F13\u5B58\u3002");
    poll(value.job.id);
  });
  const retryOne = (materialId) => run(async () => {
    if (!job) return;
    const value = await wcall("/materials/retry", { id: job.id, materialId });
    setJob(value.job);
    poll(value.job.id);
  });
  const refresh = () => run(async () => {
    const value = await wcall("/materials/refresh", { caseId, ...folder.trim() ? { root: folder.trim() } : {} });
    const scan = value.scan || {};
    setNotice(`\u626B\u63CF\u5B8C\u6210\uFF1A\u65B0\u589E ${scan.added ?? 0} \xB7 \u66F4\u65B0 ${scan.updated ?? 0} \xB7 \u79FB\u52A8 ${scan.moved ?? 0} \xB7 \u5220\u9664 ${scan.deleted ?? 0}` + ((scan.warnings || []).length ? ` \xB7 \u8B66\u544A ${scan.warnings.length} \u6761\uFF08\u89C1\u660E\u7EC6\uFF09` : ""));
  });
  const relink = () => run(async () => {
    if (!folder.trim()) throw new Error("\u8BF7\u5148\u5728\u76EE\u5F55\u6846\u586B\u5199\u65B0\u7684\u672C\u673A\u6848\u4EF6\u76EE\u5F55");
    const value = await wcall("/materials/relink", { caseId, newRoot: folder.trim() });
    setNotice(`\u5DF2\u91CD\u94FE\u5230 ${value.caseRoot}\uFF1B\u767B\u8BB0\u6750\u6599 ${value.materials} \u4EFD\u3002`);
  });
  const shortPath = (value) => String(value).split(/[\\/]/).at(-1);
  return h(
    "section",
    { "data-material-jobs": true, "aria-label": "\u6750\u6599\u89E3\u6790\u4F5C\u4E1A", style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 14 } },
    h(
      "div",
      { style: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" } },
      h("label", { style: control }, "\u9009\u6750\u6599\u6587\u4EF6 ", h("input", { type: "file", multiple: true, style: { maxWidth: 220 }, onChange: pickFiles, "aria-label": "\u9009\u62E9\u672C\u673A\u6750\u6599\u6587\u4EF6" })),
      h("input", { value: folder, onChange: (e) => setFolder(e.target.value), placeholder: "\u6216\u660E\u786E\u672C\u673A\u6750\u6599\u76EE\u5F55\uFF08\u7EDD\u5BF9\u8DEF\u5F84\uFF09", "aria-label": "\u672C\u673A\u6750\u6599\u76EE\u5F55", style: { ...control, flex: "1 1 220px" } }),
      button("\u5F00\u59CB\u89E3\u6790", start, busy || !paths.length && !folder.trim(), { "aria-label": "\u5F00\u59CB\u6750\u6599\u89E3\u6790" }),
      button("\u6682\u505C\u53D6\u6D88", cancel, busy || !job || !["queued", "running"].includes(job.status)),
      button("\u91CD\u8BD5\u5931\u8D25", retryFailed, busy || !job),
      button("\u5237\u65B0\u626B\u63CF", refresh, busy),
      button("\u91CD\u94FE\u76EE\u5F55", relink, busy || !folder.trim())
    ),
    paths.length > 0 && h("p", { style: { color: color.muted, margin: "6px 0 0" } }, `\u5DF2\u9009 ${paths.length} \u4EF6\uFF1A${paths.map(shortPath).join("\u3001")}`),
    error && h("p", { role: "alert", style: { color: color.danger, margin: "6px 0 0" } }, error),
    notice && h("p", { role: "status", style: { color: color.muted, margin: "6px 0 0" } }, notice),
    job && h(
      "div",
      null,
      h("p", { style: { color: color.muted, margin: "8px 0 4px" } }, `\u4F5C\u4E1A ${job.id} \xB7 ${itemStatusNames[job.status] || job.status} \xB7 \u7B2C ${job.attempt} \u8F6E \xB7 ${job.message || ""}`),
      h("ul", { style: { listStyle: "none", margin: 0, padding: 0 } }, job.items.map((item) => h(
        "li",
        { key: item.materialId, style: { borderBottom: `1px solid ${color.border}`, padding: "6px 0" } },
        h("span", null, `${item.name} \xB7 ${itemStatusNames[item.status] || item.status}${item.cached ? "\uFF08\u7F13\u5B58\u590D\u7528\uFF09" : ""}`),
        h("span", { style: { color: color.muted } }, ` \xB7 \u8986\u76D6 ${(item.pages || []).filter((row) => row.source === "text-layer" || row.source === "ocr").length}/${(item.pages || []).length} \u9875${(item.missing || []).length ? ` \xB7 \u7F3A\u9875 ${item.missing.join("\u3001")}` : ""}${item.encryption && item.encryption.state !== "none" ? ` \xB7 \u52A0\u5BC6\uFF1A${item.encryption.state}${item.encryption.reason ? "\uFF08" + item.encryption.reason + "\uFF09" : ""}` : ""}`),
        ["failed", "partial", "rejected", "cancelled", "interrupted"].includes(item.status) && h("div", { style: { color: color.danger } }, item.error?.message || itemStatusNames[item.status]),
        ["failed", "partial", "rejected", "cancelled", "interrupted"].includes(item.status) && button("\u5355\u4EF6\u91CD\u8BC6\u522B", () => retryOne(item.materialId), busy, { "aria-label": "\u91CD\u8BC6\u522B " + item.name })
      )))
    )
  );
}
function CaseApplication({ navigationTarget, onNavigateApplication } = {}) {
  const [rows, setRows] = useState([]), [procedures, setProcedures] = useState({});
  const [query, setQuery] = useState(""), [status, setStatus] = useState("");
  const [courtFilter, setCourtFilter] = useState(""), [roleFilter, setRoleFilter] = useState("");
  const [selected, setSelected] = useState(null), [form, setForm] = useState(null);
  const [tab, setTab] = useState("nodes"), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(true);
  const [parties, setParties] = useState([]), [evidence, setEvidence] = useState([]);
  const [note, setNote] = useState(""), [source, setSource] = useState(""), [nodeName, setNodeName] = useState("");
  const [conflictCheck, setConflictCheck] = useState(null);
  const [links, setLinks] = useState(null), [nodeEditing, setNodeEditing] = useState(null);
  const viewRequest = useRef(0), navigationRef = useRef(navigationTarget), runRequest = useRef(0);
  navigationRef.current = navigationTarget;
  const superseded = () => Object.assign(new Error("\u6848\u4EF6\u89C6\u56FE\u5DF2\u5207\u6362"), { code: "view_superseded" });
  const caseRequest = async (path, body) => {
    const intent = navigationTarget;
    if (navigationRef.current !== intent) throw superseded();
    const value = await api(path, body);
    if (navigationRef.current !== intent) throw superseded();
    return value;
  };
  const targetNodeRef = useRef(null);
  const targetEvidenceRef = useRef(null);
  const targetNodeId = selected?.case.id === navigationTarget?.caseId ? navigationTarget?.sourceId || "" : "";
  useEffect(() => {
    if (targetNodeId) targetNodeRef.current?.scrollIntoView({ block: "center" });
  }, [targetNodeId, selected?.case.id]);
  useEffect(() => {
    if (targetNodeId) targetEvidenceRef.current?.scrollIntoView({ block: "center" });
  }, [targetNodeId, selected?.case.id, tab]);
  const refresh = async () => {
    const result = await api("/workbench/cases");
    setRows(result.cases);
  };
  useEffect(() => {
    let active = true;
    Promise.all([api("/workbench/meta"), api("/workbench/cases")]).then(([meta, result]) => {
      if (active) {
        setProcedures(meta.procedures);
        setRows(result.cases);
        if (runRequest.current === 0) setBusy(false);
      }
    }).catch((e) => {
      if (active) {
        setError(e.message);
        setBusy(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  const run = async (fn) => {
    const intent = navigationTarget, runId = ++runRequest.current;
    setBusy(true);
    setError("");
    setNotice("");
    setConflictCheck(null);
    try {
      await fn();
    } catch (e) {
      if (e.code !== "view_superseded" && navigationRef.current === intent && runId === runRequest.current) {
        setError(e.message);
        setConflictCheck(e.payload?.check || null);
      }
    } finally {
      if (navigationRef.current === intent && runId === runRequest.current) setBusy(false);
    }
  };
  const open = async (id, nodeId) => {
    if (navigationRef.current !== navigationTarget) throw superseded();
    const seq = ++viewRequest.current;
    setSelected(null);
    setForm(null);
    setLinks(null);
    setNodeEditing(null);
    const [detail, files] = await Promise.all([caseRequest("/workbench/case?id=" + encodeURIComponent(id)), caseRequest("/evidence?caseId=" + encodeURIComponent(id))]);
    if (seq !== viewRequest.current) throw superseded();
    const actualFiles = files.items || files.evidence || [], isNode = nodeId && detail.nodes.some((node) => node.id === nodeId && node.caseId === id), isEvidence = nodeId && actualFiles.some((file) => file.id === nodeId && file.caseId === id);
    if (nodeId && !isNode && !isEvidence) throw new Error("\u5B9A\u4F4D\u8282\u70B9\u6216\u6750\u6599\u4E0D\u5C5E\u4E8E\u8BE5\u6848\u4EF6\u6216\u5DF2\u79FB\u9664\uFF0C\u8BF7\u4ECE\u6765\u6E90\u590D\u6838\u3002");
    const closure = ["closed", "archived"].includes(detail.case.case_status) || detail.case.closureFee?.id ? await caseRequest("/workbench/closure-fee?id=" + encodeURIComponent(id)) : null;
    if (seq !== viewRequest.current) throw superseded();
    setSelected({ ...detail, closure });
    setParties(detail.parties);
    setEvidence(files.items || files.evidence || []);
    setForm(null);
    const associated = await caseRequest("/workbench/links?caseId=" + encodeURIComponent(id));
    if (seq !== viewRequest.current) throw superseded();
    setLinks(associated);
    if (nodeId) setTab(isNode ? "nodes" : "evidence");
  };
  useEffect(() => {
    const id = navigationTarget?.caseId || navigationTarget?.sourceId;
    if (id) run(() => open(id, navigationTarget?.caseId ? navigationTarget?.sourceId : void 0));
  }, [navigationTarget]);
  useEffect(() => {
    if (navigationTarget?.filters) {
      viewRequest.current++;
      if (runRequest.current > 0) {
        runRequest.current++;
        setBusy(false);
      }
      setLinks(null);
      setNodeEditing(null);
      setCourtFilter(typeof navigationTarget.filters.court === "string" ? navigationTarget.filters.court : "");
      setRoleFilter(typeof navigationTarget.filters.ourRole === "string" ? navigationTarget.filters.ourRole : "");
      setQuery("");
      setStatus("");
      setSelected(null);
      setForm(null);
      setError("");
    }
  }, [navigationTarget]);
  const save = () => run(async () => {
    const result = await caseRequest("/workbench/save", { ...form, amount_cents: centsOf(form.amount), agency_fee_cents: form.agency_fee === "" ? "" : centsTextOf(form.agency_fee, "\u4EE3\u7406\u8D39"), ...form.id ? { expectedRevision: form.revision } : {} });
    await refresh();
    await open(result.case.id);
    setNotice("\u6848\u4EF6\u5DF2\u4FDD\u5B58");
  });
  const navigateCaseLink = (page, target) => {
    if (!onNavigateApplication?.(page, target)) setError("\u5173\u8054\u5E94\u7528\u5165\u53E3\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5237\u65B0\u5E94\u7528\u5165\u53E3\u3002");
  };
  const commitNodeState = (node, status2) => run(async () => {
    const result = await caseRequest("/workbench/node-state", { caseId: selected.case.id, nodeId: node.id, status: status2, expectedRevision: selected.case.revision });
    await open(selected.case.id);
    setNotice(result.partial?.task || (result.taskSync?.reason === "manual_state_preserved" ? "\u8282\u70B9\u72B6\u6001\u5DF2\u4FDD\u5B58\uFF1B\u5173\u8054\u5F85\u529E\u4FDD\u6301\u7528\u6237\u624B\u52A8\u72B6\u6001\u3002" : "\u8282\u70B9\u72B6\u6001\u5DF2\u4FDD\u5B58\uFF0C\u6CD5\u5F8B\u671F\u9650\u72B6\u6001\u72EC\u7ACB\u4FDD\u7559\u3002"));
  });
  const moveNode = (node, move) => run(async () => {
    await caseRequest("/workbench/node", { caseId: selected.case.id, nodeId: node.id, expectedRevision: selected.case.revision, move });
    await open(selected.case.id);
    setNotice("\u8282\u70B9\u987A\u5E8F\u5DF2\u4FDD\u5B58\u3002");
  });
  const field = (label, key, type = "text", required = false) => h(
    "label",
    { style: { display: "grid", gap: 5 } },
    h("span", null, label, required ? " *" : ""),
    h("input", { type, required, value: form[key] || "", style: control, onChange: (e) => {
      if (key === "opponent") {
        setConflictCheck(null);
        setError("");
      }
      setForm({ ...form, [key]: e.target.value, ...key === "opponent" ? { conflictReviewed: false, conflictReason: "" } : {} });
    } })
  );
  const selectField = (label, key, values) => h(
    "label",
    { style: { display: "grid", gap: 5 } },
    h("span", null, label),
    h("select", { "aria-label": label, style: control, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }, Object.entries(values).map(([value, text]) => h("option", { key: value, value }, text)))
  );
  const visible = rows.filter((r) => (!status || r.case_status === status) && (!courtFilter || r.court === courtFilter) && (!roleFilter || r.our_role === roleFilter) && (!query || [r.title, r.caseNo, r.party, r.court, r.owner].some((v) => String(v || "").toLowerCase().includes(query.toLowerCase()))));
  const th = (text) => h("th", { key: text, style: { textAlign: "left", padding: 10, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text);
  const td = (content, props = {}) => h("td", { style: { padding: 10, borderBottom: `1px solid ${color.border}` }, ...props }, content);
  return h(
    "section",
    { "data-cases-workbench": true, style: { padding: 24, color: color.text, height: "100%", overflow: "auto", background: color.background, fontSize: 13 } },
    h(
      "header",
      { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 20 } },
      h("div", null, h("h1", { style: { margin: "0 0 5px", fontSize: 22, fontWeight: 600 } }, "\u6848\u4EF6"), h("span", { style: { color: color.muted } }, `${visible.length} \u4EF6${visible.length !== rows.length ? ` / \u5168\u90E8 ${rows.length} \u4EF6` : ""} \xB7 \u672C\u673A\u4FDD\u5B58`)),
      h("div", { style: { display: "flex", gap: 8 } }, button("\u5237\u65B0", () => run(async () => {
        await refresh();
        if (selected && !form) await open(selected.case.id);
      }), busy), button("\u65B0\u5EFA\u6848\u4EF6", () => {
        setForm(fresh());
        setConflictCheck(null);
        setError("");
        setNotice("");
      }, busy))
    ),
    error && h("div", { role: "alert", style: { color: color.danger, marginBottom: 12 } }, error),
    notice && h("div", { role: "status", style: { marginBottom: 12 } }, notice),
    conflictCheck && h(ConflictFindings, { check: conflictCheck }),
    form ? h(
      "form",
      { onSubmit: (e) => {
        e.preventDefault();
        save();
      }, style: { maxWidth: 820 } },
      h("h2", { style: { fontSize: 17 } }, form.id ? "\u7F16\u8F91\u6848\u4EF6" : "\u65B0\u5EFA\u6848\u4EF6"),
      h(
        "div",
        { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: 14 } },
        field("\u6848\u540D", "title", "text", true),
        field("\u59D4\u6258\u4EBA", "party", "text", true),
        field("\u6848\u53F7", "caseNo"),
        field("\u627F\u529E\u4EBA", "owner"),
        selectField("\u7A0B\u5E8F", "case_type", procedures),
        field("\u7A0B\u5E8F\u4EE3\u5B57", "procedure_code"),
        field("\u6848\u7531", "cause"),
        field("\u53D7\u7406\u673A\u5173", "court"),
        field("\u6211\u65B9\u89D2\u8272", "our_role", "text", true),
        field("\u5BF9\u65B9\u4E3B\u4F53", "opponent"),
        field("\u6807\u7684\u989D\uFF08\u5143\uFF09", "amount", "text", true),
        field("\u7EA6\u5B9A\u6848\u4EF6\u4EE3\u7406\u8D39\uFF08\u5143\uFF0C\u53EF\u7559\u7A7A\uFF09", "agency_fee"),
        field("\u6536\u6848\u65E5\u671F", "opened_on", "date"),
        selectField("\u72B6\u6001", "case_status", statusNames),
        field("\u7ED3\u6848\u65E5\u671F", "closed_on", "date")
      ),
      h("p", { style: { color: color.muted, lineHeight: 1.7 } }, "\u6807\u7684\u989D\u9700\u4EBA\u5DE5\u786E\u8BA4\uFF0C\u975E\u8D22\u4EA7\u6807\u7684\u8BF7\u660E\u786E\u586B0\u3002\u8349\u7A3F\u53EF\u4FDD\u7559\u5176\u4F59\u672A\u9F50\u4FE1\u606F\u3002\u6807\u8BB0\u5728\u529E\u524D\u8FDB\u884C\u51B2\u7A81\u68C0\u67E5\uFF1B23\u4E2A\u5DE5\u4F5C\u8282\u70B9\u7528\u4E8E\u5B89\u6392\u5DE5\u4F5C\uFF0C\u671F\u9650\u987B\u7ED3\u5408\u5177\u4F53\u6750\u6599\u548C\u9002\u7528\u89C4\u5219\u53E6\u884C\u786E\u8BA4\u3002"),
      h("label", { style: { display: "block", margin: "12px 0" } }, h("input", { type: "checkbox", checked: form.conflictReviewed, onChange: (e) => setForm({ ...form, conflictReviewed: e.target.checked }) }), " \u6211\u5DF2\u5BF9\u547D\u4E2D\u7EBF\u7D22\u5B8C\u6210\u4E13\u4E1A\u590D\u6838\uFF0C\u5141\u8BB8\u6536\u6848"),
      form.conflictReviewed && h("label", { style: { display: "grid", gap: 5, marginBottom: 14 } }, "\u4E13\u4E1A\u590D\u6838\u7406\u7531", h("textarea", { value: form.conflictReason, style: control, required: true, onChange: (e) => setForm({ ...form, conflictReason: e.target.value }) })),
      h("div", { style: { display: "flex", gap: 8 } }, h("button", { type: "submit", style: control, disabled: busy }, busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u6848\u4EF6"), button("\u53D6\u6D88", () => {
        setForm(null);
        setConflictCheck(null);
        setError("");
      }, busy))
    ) : h(
      React.Fragment,
      null,
      h(
        "div",
        { style: { display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 } },
        h("input", { "aria-label": "\u6309\u53D7\u8BC9\u6CD5\u9662\u7CBE\u786E\u7B5B\u9009", placeholder: "\u53D7\u8BC9\u6CD5\u9662\uFF08\u7CBE\u786E\uFF09", value: courtFilter, onChange: (e) => setCourtFilter(e.target.value), style: control }),
        h("input", { "aria-label": "\u6309\u6211\u65B9\u89D2\u8272\u7CBE\u786E\u7B5B\u9009", placeholder: "\u6211\u65B9\u89D2\u8272\uFF08\u7CBE\u786E\uFF09", value: roleFilter, onChange: (e) => setRoleFilter(e.target.value), style: control }),
        (courtFilter || roleFilter) && button("\u6E05\u9664\u6CD5\u9662\u4E0E\u89D2\u8272\u7B5B\u9009", () => {
          setCourtFilter("");
          setRoleFilter("");
        }, busy),
        h("input", { "aria-label": "\u641C\u7D22\u6848\u4EF6", placeholder: "\u641C\u7D22\u6848\u540D\u3001\u6848\u53F7\u3001\u5F53\u4E8B\u4EBA\u3001\u673A\u5173", value: query, onChange: (e) => setQuery(e.target.value), style: { ...control, flex: "1 1 230px" } }),
        h("select", { "aria-label": "\u6848\u4EF6\u72B6\u6001", style: control, value: status, onChange: (e) => setStatus(e.target.value) }, h("option", { value: "" }, "\u5168\u90E8\u72B6\u6001"), Object.entries(statusNames).map(([key, label]) => h("option", { key, value: key }, label)))
      ),
      h("div", { style: { overflowX: "auto" } }, h(
        "table",
        { style: { width: "100%", borderCollapse: "collapse" } },
        h("thead", null, h("tr", null, ["\u6848\u540D / \u6848\u53F7", "\u59D4\u6258\u4EBA", "\u7A0B\u5E8F / \u673A\u5173", "\u6807\u7684\u989D\uFF08\u5143\uFF09", "\u72B6\u6001", "\u64CD\u4F5C"].map(th))),
        h("tbody", null, visible.map((r) => h("tr", { key: r.id }, td(h("div", null, h("strong", { style: { fontWeight: 500 } }, r.title), h("div", { style: { color: color.muted, marginTop: 4 } }, r.caseNo || "\u5C1A\u65E0\u6848\u53F7"))), td(r.party || "\u5F85\u8865\u5145"), td(h("div", null, procedures[r.case_type] || "\u5F85\u786E\u8BA4\u7A0B\u5E8F", h("div", { style: { color: color.muted } }, r.court))), td(money(r.amount_cents)), td(statusNames[r.case_status] || "\u5F85\u786E\u8BA4"), td(button("\u6253\u5F00", () => run(() => open(r.id)), busy)))))
      )),
      visible.length === 0 && h("p", { style: { padding: "28px 0", color: color.muted } }, rows.length ? "\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u6848\u4EF6\uFF0C\u8C03\u6574\u7B5B\u9009\u540E\u91CD\u8BD5\u3002" : "\u8FD8\u6CA1\u6709\u6848\u4EF6\u3002\u70B9\u51FB\u201C\u65B0\u5EFA\u6848\u4EF6\u201D\u5EFA\u7ACB\u7B2C\u4E00\u4EFD\u6848\u5377\u3002"),
      selected && h(
        "article",
        { style: { marginTop: 24, borderTop: `1px solid ${color.border}`, paddingTop: 18 } },
        h("div", { style: { display: "flex", justifyContent: "space-between", gap: 12 } }, h("h2", { style: { margin: 0, fontSize: 18 } }, selected.case.title), button("\u7F16\u8F91", () => setForm({ ...selected.case, amount: money(selected.case.amount_cents), agency_fee: selected.case.agency_fee_cents ? money(selected.case.agency_fee_cents) : "", conflictReviewed: false, conflictReason: "" }), busy)),
        h("p", { style: { color: color.muted } }, `${selected.case.caseNo || "\u5C1A\u65E0\u6848\u53F7"} \xB7 ${selected.case.party || "\u59D4\u6258\u4EBA\u5F85\u8865\u5145"} \xB7 ${selected.case.court || "\u53D7\u7406\u673A\u5173\u5F85\u786E\u8BA4"}`),
        (["closed", "archived"].includes(selected.case.case_status) || selected.closure?.fee || selected.case.closureFee?.id) && h("section", { "aria-label": "\u6848\u4EF6\u7ED3\u6848\u4EE3\u7406\u8D39", style: { padding: 14, border: "1px solid var(--ds-border)", borderRadius: 6, margin: "14px 0" } }, h("h3", { style: { marginTop: 0 } }, "\u7ED3\u6848\u4EE3\u7406\u8D39"), h("p", null, "\u4E3B\u6863\u7EA6\u5B9A\uFF1A" + (selected.case.agency_fee_cents === "" ? "\u5C1A\u672A\u786E\u8BA4" : money(selected.case.agency_fee_cents) + "\u5143") + " \xB7 \u7ED3\u6848\u65E5\u671F\uFF1A" + (selected.case.closed_on || "\u5C1A\u672A\u767B\u8BB0")), selected.closure?.partial?.fee && h("p", { role: "note", style: { color: color.danger } }, selected.closure.partial.fee), selected.closure?.fee ? h("div", null, h("p", { "aria-label": "\u5B9E\u9645\u6848\u4EF6\u4EE3\u7406\u8D39" }, `${money(selected.closure.fee.amount_cents)}\u5143 \xB7 ${selected.closure.fee.status === "received" ? "\u5DF2\u6536\uFF0C\u5B9E\u9645\u5230\u8D26\u65E5 " + selected.closure.fee.received_on : "\u5F85\u6536"}`), button("\u6253\u5F00\u6848\u4EF6\u8D39\u7528\u53F0\u8D26", () => {
          if (!onNavigateApplication?.("juscite-revenue", { sourceId: selected.closure.fee.id, caseId: selected.case.id })) setError("\u8D39\u7528\u53F0\u8D26\u5165\u53E3\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5237\u65B0\u5E94\u7528\u5165\u53E3\u3002");
        }, busy)) : selected.case.closed_on && !selected.closure?.fee_deleted && button("\u91CD\u8BD5\u7ED3\u6848\u4EE3\u7406\u8D39\u5165\u8D26", () => run(async () => {
          const result = await caseRequest("/workbench/closure-fee", { id: selected.case.id });
          await open(selected.case.id);
          setNotice(result.partial?.fee || "\u6848\u4EF6\u6765\u6E90\u8D39\u7528\u5DF2\u5173\u8054\uFF0C\u91CD\u590D\u63D0\u4EA4\u4E0D\u4F1A\u589E\u52A0\u8BB0\u5F55\u3002");
        }), busy), h("p", { style: { color: color.muted } }, "\u6807\u7684\u989D\u4E0E\u4EE3\u7406\u8D39\u5206\u522B\u767B\u8BB0\u3002\u5B9E\u9645\u5230\u8D26\u3001\u4EBA\u5DE5\u6539\u8D26\u548C\u5220\u9664\u7531\u552F\u4E00\u8D39\u7528\u53F0\u8D26\u4FDD\u5B58\uFF1B\u91CD\u590D\u7ED3\u6848\u4E0D\u8986\u76D6\u8FD9\u4E9B\u8BB0\u5F55\u3002")),
        h("div", { role: "tablist", "aria-label": "\u6848\u4EF6\u8D44\u6599", style: { display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 } }, [["nodes", "\u5DE5\u4F5C\u8282\u70B9"], ["tasks", "\u5173\u8054\u5F85\u529E"], ["deadlines", "\u6CD5\u5F8B\u671F\u9650"], ["schedule", "\u529E\u6848\u65E5\u7A0B"], ["hearings", "\u5EAD\u671F"], ["parties", "\u5F53\u4E8B\u4EBA"], ["evidence", "\u8BC1\u636E\u6750\u6599"], ["notes", "\u529E\u6848\u7B14\u8BB0"]].map(([key, label]) => button(label, () => setTab(key), false, { key, role: "tab", "aria-selected": tab === key }))),
        tab === "nodes" && h(
          "div",
          null,
          h("p", { style: { color: color.muted } }, "\u8282\u70B9\u65E5\u671F\u5F85\u5F8B\u5E08\u786E\u8BA4\uFF0C\u4E0D\u81EA\u52A8\u751F\u6210\u6CD5\u5B9A\u671F\u9650\u3002"),
          h(
            "form",
            { style: { display: "flex", gap: 8 }, onSubmit: (e) => {
              e.preventDefault();
              run(async () => {
                await caseRequest("/stages/add", { caseId: selected.case.id, name: nodeName });
                setNodeName("");
                await open(selected.case.id);
              });
            } },
            h("input", { required: true, value: nodeName, onChange: (e) => setNodeName(e.target.value), "aria-label": "\u65B0\u589E\u5DE5\u4F5C\u8282\u70B9", placeholder: "\u8865\u5145\u672C\u6848\u5DE5\u4F5C\u8282\u70B9", style: { ...control, flex: 1 } }),
            h("button", { type: "submit", disabled: busy, style: control }, "\u65B0\u589E\u8282\u70B9")
          ),
          nodeEditing && h("form", { "aria-label": "\u8C03\u6574\u5DE5\u4F5C\u8282\u70B9", onSubmit: (e) => {
            e.preventDefault();
            run(async () => {
              await caseRequest("/workbench/node", { caseId: selected.case.id, nodeId: nodeEditing.id, expectedRevision: selected.case.revision, name: nodeEditing.name, dueDate: nodeEditing.dueDate || null });
              await open(selected.case.id);
              setNotice("\u8282\u70B9\u540D\u79F0\u548C\u5DE5\u4F5C\u65E5\u671F\u5DF2\u4FDD\u5B58\uFF1B\u5173\u8054\u5F85\u529E\u7684\u4EBA\u5DE5\u5185\u5BB9\u4E0E\u6CD5\u5F8B\u671F\u9650\u4FDD\u6301\u72EC\u7ACB\u3002");
            });
          }, style: { padding: 14, border: "1px solid var(--ds-border)", margin: "12px 0", display: "flex", gap: 10, flexWrap: "wrap" } }, h("label", null, "\u8282\u70B9\u540D\u79F0 ", h("input", { "aria-label": "\u8282\u70B9\u540D\u79F0", required: true, value: nodeEditing.name, style: control, onChange: (e) => setNodeEditing({ ...nodeEditing, name: e.target.value }) })), h("label", null, "\u8282\u70B9\u5DE5\u4F5C\u65E5\u671F ", h("input", { "aria-label": "\u8282\u70B9\u5DE5\u4F5C\u65E5\u671F", type: "date", value: nodeEditing.dueDate || "", style: control, onChange: (e) => setNodeEditing({ ...nodeEditing, dueDate: e.target.value }) })), h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u8282\u70B9\u8C03\u6574"), button("\u53D6\u6D88\u8282\u70B9\u8C03\u6574", () => {
            setNodeEditing(null);
            setNotice("\u5DF2\u53D6\u6D88\uFF0C\u8282\u70B9\u4FEE\u6539\u672A\u4FDD\u5B58\u3002");
          }, busy)),
          selected.nodes.map((node, index) => {
            const task = links?.tasks?.find((task2) => task2.origin?.kind === "case-node" && task2.origin.id === node.id && task2.origin.action === "execute"), deadlines = links?.deadlines?.filter((deadline) => deadline.nodeId === node.id) || [];
            return h(
              "div",
              { key: node.id, role: "group", "aria-label": targetNodeId === node.id ? "\u5B9A\u4F4D\u7A0B\u5E8F\u8282\u70B9" : node.name, "data-case-node-id": node.id, ref: targetNodeId === node.id ? targetNodeRef : null, style: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "10px 0", borderBottom: "1px solid var(--ds-border)", ...targetNodeId === node.id ? { background: "var(--ds-accent-soft)" } : {} } },
              h("input", { type: "checkbox", checked: node.status === "done", disabled: busy, "aria-label": `${node.status === "done" ? "\u6062\u590D" : "\u5B8C\u6210"}${node.name}`, onChange: () => commitNodeState(node, node.status === "done" ? "open" : "done") }),
              h("span", { style: { flex: "1 1 190px" } }, node.name, h("small", { style: { display: "block", color: color.muted, marginTop: 4 } }, "\u5DE5\u4F5C\u65E5\u671F\uFF1A" + (node.dueDate || "\u672A\u767B\u8BB0") + (node.templateKey ? " \xB7 " + (procedures[node.templateKey.split(":")[0]] || "") : " \xB7 \u8865\u5145\u6216\u5386\u53F2\u8282\u70B9"))),
              button("\u8C03\u6574\u8282\u70B9", () => setNodeEditing({ id: node.id, name: node.name, dueDate: node.dueDate || "" }), busy, { "aria-label": "\u8C03\u6574\u8282\u70B9 " + node.name }),
              button("\u2191", () => moveNode(node, "up"), busy || index === 0, { "aria-label": "\u4E0A\u79FB\u8282\u70B9 " + node.name }),
              button("\u2193", () => moveNode(node, "down"), busy || index === selected.nodes.length - 1, { "aria-label": "\u4E0B\u79FB\u8282\u70B9 " + node.name }),
              task ? h(React.Fragment, null, button("\u5F85\u529E \xB7 " + ({ queued: "\u5F85\u529E", done: "\u5DF2\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88" }[task.status] || task.status), () => navigateCaseLink("butler-tasks", { caseId: selected.case.id, sourceId: task.id }), busy, { "aria-label": "\u67E5\u770B\u8282\u70B9\u5F85\u529E " + node.name }), button("\u540C\u6B65\u5F85\u529E\u72B6\u6001", () => commitNodeState(node, node.status), busy, { "aria-label": "\u540C\u6B65\u8282\u70B9\u5F85\u529E " + node.name })) : node.status !== "done" && button("\u5173\u8054\u6216\u751F\u6210\u5F85\u529E", () => run(async () => {
                const result = await caseRequest("/workbench/node-task", { caseId: selected.case.id, nodeId: node.id });
                await open(selected.case.id);
                setNotice(result.partial?.task || (result.task.status === "cancelled" ? "\u539F\u5F85\u529E\u5DF2\u88AB\u7528\u6237\u53D6\u6D88\uFF0C\u672C\u6B21\u4FDD\u7559\u5176\u72B6\u6001\u3002" : "\u771F\u5B9E\u5F85\u529E\u5DF2\u5173\u8054\uFF0C\u540C\u6765\u6E90\u91CD\u8BD5\u4E0D\u91CD\u590D\u6216\u8986\u76D6\u4EBA\u5DE5\u5185\u5BB9\u3002"));
              }), busy, { "aria-label": "\u751F\u6210\u8282\u70B9\u5F85\u529E " + node.name }),
              button(deadlines.length ? "\u671F\u9650 " + deadlines.map((row) => row.dueDate + " \xB7 " + ({ queued: "\u672A\u5B8C\u6210", done: "\u5DF2\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88" }[row.status] || row.status)).join("\uFF1B") : "\u767B\u8BB0/\u590D\u6838\u671F\u9650", () => navigateCaseLink("butler-deadlines", { caseId: selected.case.id, sourceId: deadlines[0]?.id || node.id }), busy, { "aria-label": "\u67E5\u770B\u8282\u70B9\u671F\u9650 " + node.name })
            );
          })
        ),
        ["tasks", "deadlines", "hearings"].includes(tab) && h("section", { "aria-label": { tasks: "\u672C\u6848\u771F\u5B9E\u5F85\u529E", deadlines: "\u672C\u6848\u6CD5\u5F8B\u671F\u9650", hearings: "\u672C\u6848\u771F\u5B9E\u5EAD\u671F" }[tab] }, h("p", { style: { color: color.muted } }, tab === "tasks" ? "\u7531\u5F85\u529E\u6A21\u5757\u4FDD\u5B58\uFF1B\u624B\u52A8\u4E8B\u9879\u4E0E\u8282\u70B9\u6D3E\u751F\u4E8B\u9879\u5747\u6309\u771F\u5B9E\u6765\u6E90\u663E\u793A\u3002" : tab === "deadlines" ? "\u4EC5\u663E\u793A\u671F\u9650\u62E5\u6709\u8005\u5DF2\u767B\u8BB0\u8BB0\u5F55\uFF0C\u5DE5\u4F5C\u8282\u70B9\u65E5\u671F\u4E0D\u5F53\u4F5C\u6CD5\u5B9A\u671F\u9650\uFF1B\u8282\u70B9\u5B8C\u6210\u4E5F\u4E0D\u81EA\u52A8\u5B8C\u6210\u6CD5\u5F8B\u671F\u9650\u3002" : "\u4EC5\u6309\u6848\u4EF6\u5173\u8054\u771F\u5B9E\u5EAD\u671F\uFF0C\u4E0D\u63A8\u65AD\u5EAD\u671F\u4E0E\u5DE5\u4F5C\u8282\u70B9\u7684\u5173\u7CFB\u3002"), button({ tasks: "\u6253\u5F00\u672C\u6848\u5F85\u529E", deadlines: "\u6253\u5F00\u672C\u6848\u671F\u9650", hearings: "\u767B\u8BB0/\u67E5\u770B\u672C\u6848\u5EAD\u671F" }[tab], () => navigateCaseLink({ tasks: "butler-tasks", deadlines: "butler-deadlines", hearings: "hearing-calendar" }[tab], { caseId: selected.case.id }), busy), !links ? h("p", null, "\u6B63\u5728\u8BFB\u53D6\u5173\u8054\u6765\u6E90\u2026") : !links.available[tab] ? h("p", { role: "note", style: { color: color.danger } }, "\u5173\u8054\u62E5\u6709\u8005\u6682\u4E0D\u53EF\u7528\uFF1A" + links.partial?.[tab]) : !links[tab].length ? h("p", { style: { color: color.muted } }, "\u672C\u6848\u5C1A\u65E0\u5BF9\u5E94\u767B\u8BB0\uFF0C\u53EF\u901A\u8FC7\u4E0A\u65B9\u5165\u53E3\u529E\u7406\u3002") : h("ul", null, links[tab].map((row) => h("li", { key: row.id, style: { margin: "14px 0" } }, button(row.title, () => navigateCaseLink({ tasks: "butler-tasks", deadlines: "butler-deadlines", hearings: "hearing-calendar" }[tab], { caseId: selected.case.id, sourceId: row.id }), busy), h("span", null, " \xB7 " + ({ queued: "\u672A\u5B8C\u6210", done: "\u5DF2\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88", planned: "\u8BA1\u5212\u4E2D", confirmed: "\u5DF2\u786E\u8BA4", rescheduled: "\u5DF2\u6539\u671F", held: "\u5DF2\u5F00\u5EAD" }[row.status] || row.status) + " \xB7 " + (row.dueDate || row.due || row.start || "\u65E5\u671F\u672A\u767B\u8BB0")))))),
        tab === "parties" && h("div", null, parties.length ? parties.map((p) => h("p", { key: p.id }, `${p.name} \xB7 ${p.role}`)) : h("p", { style: { color: color.muted } }, "\u6682\u65E0\u5355\u72EC\u767B\u8BB0\u7684\u5F53\u4E8B\u4EBA\uFF1B\u59D4\u6258\u4EBA\u5DF2\u4FDD\u5B58\u5728\u6848\u4EF6\u4E3B\u6863\u3002")),
        tab === "schedule" && h("div", null, h("p", { style: { color: color.muted } }, "\u6309\u516D\u7C7B\u8BB0\u5F55\u672C\u6848\u529E\u6848\u5F85\u529E\uFF08\u52A8\u8BAE/\u8BC1\u636E/\u671F\u9650\u8DDF\u8E2A/\u7B49\u5F85\u5916\u90E8/\u4F1A\u8BBF/\u5176\u4ED6\u529E\u6848\u4E8B\u9879\uFF09\uFF1B\u6765\u6E90\u63D0\u53D6\u7684\u5019\u9009\u5148\u5F85\u786E\u8BA4\uFF0C\u62DF\u529E\u4E0D\u8FDB\u771F\u5B9E\u671F\u9650/\u5EAD\u671F\u7EDF\u8BA1\u3002"), button("\u6253\u5F00\u672C\u6848\u529E\u6848\u65E5\u7A0B", () => navigateCaseLink("butler-deadlines", { caseId: selected.case.id, view: "case-schedule" }), busy)),
        tab === "evidence" && h("div", null, h("form", { onSubmit: (e) => {
          e.preventDefault();
          run(async () => {
            await caseRequest("/evidence", { caseId: selected.case.id, fromPath: source, name: source.split(/[\\/]/).at(-1) });
            setSource("");
            await open(selected.case.id);
          });
        }, style: { display: "flex", gap: 8 } }, h("input", { required: true, value: source, onChange: (e) => setSource(e.target.value), placeholder: "\u672C\u673A\u539F\u4EF6\u7684\u5B8C\u6574\u8DEF\u5F84", "aria-label": "\u8BC1\u636E\u539F\u4EF6\u8DEF\u5F84", style: { ...control, flex: 1 } }), h("button", { type: "submit", disabled: busy, style: control }, "\u767B\u8BB0\u539F\u4EF6")), evidence.map((item) => h("p", { key: item.id, "data-case-evidence-id": item.id, ref: targetNodeId === item.id ? targetEvidenceRef : null, style: targetNodeId === item.id ? { background: "var(--ds-accent-soft)", padding: 8 } : void 0 }, `${item.name || item.fileName} \xB7 ${item.size} \u5B57\u8282${item.sha256 ? " \xB7 \u5B8C\u6574\u6027\u5DF2\u8BB0\u5F55" : ""}`)), h(CaseMaterialJobs, { caseId: selected.case.id })),
        tab === "notes" && h("div", null, selected.notes.map((n) => h("p", { key: n.id, style: { whiteSpace: "pre-wrap" } }, n.body)), h("form", { onSubmit: (e) => {
          e.preventDefault();
          run(async () => {
            await caseRequest("/notes/add", { caseId: selected.case.id, body: note });
            setNote("");
            await open(selected.case.id);
          });
        } }, h("textarea", { required: true, value: note, onChange: (e) => setNote(e.target.value), "aria-label": "\u65B0\u589E\u529E\u6848\u7B14\u8BB0", style: { ...control, width: "100%", minHeight: 80 } }), h("button", { type: "submit", disabled: busy, style: control }, "\u4FDD\u5B58\u7B14\u8BB0")))
      )
    )
  );
}
var leadStyles = `.jc-leads{height:100%;overflow:auto;padding:24px;color:var(--ds-text);background:var(--ds-background)}.jc-leads *{box-sizing:border-box}.jc-leads input,.jc-leads select,.jc-leads textarea{font:inherit;color:inherit;background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px 10px;min-height:36px}.jc-leads label{display:grid;gap:6px}.jc-leads .muted{color:var(--ds-text-muted);line-height:1.6}.jc-leads .actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.jc-leads .fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}.jc-leads .board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-top:22px}.jc-leads .column{min-width:0;border-top:2px solid var(--ds-border);padding-top:12px}.jc-leads .lead{border-bottom:1px solid var(--ds-border);padding:15px 0}.jc-leads h1{font-size:24px;margin:0;font-weight:600}.jc-leads h2{font-size:18px;font-weight:550}.jc-leads .danger{color:var(--ds-danger)}.jc-leads .primary{background:var(--ds-accent);color:var(--ds-accent-foreground);border-color:var(--ds-accent)}@media(max-width:1000px){.jc-leads .board{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.jc-leads{padding:16px}.jc-leads .board,.jc-leads .fields{grid-template-columns:1fr}}`;
var leadStages = { lead: "\u6F5C\u5728\u7EBF\u7D22", prospect: "\u610F\u5411\u6C9F\u901A", converted: "\u5DF2\u59D4\u6258", lost: "\u5DF2\u6D41\u5931" };
var freshLead = () => ({ title: "", contact_name: "", phone: "", source: "", owner: "", party: "", caseNo: "", case_type: "civil_first", cause: "", court: "", our_role: "", opponent: "", note: "", client_id: "", amount: "0.00", agency_fee: "", status: "lead", registered_on: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE"), next_follow_up: "", opened_on: "" });
function LeadApplication({ navigationTarget, onNavigateApplication } = {}) {
  const [data, setData] = useState(null), [query, setQuery] = useState(""), [stage, setStage] = useState(""), [selected, setSelected] = useState(null), [form, setForm] = useState(null);
  const [procedures, setProcedures] = useState({}), [clients, setClients] = useState([]), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const [follow, setFollow] = useState(null), [review, setReview] = useState(false), [reason, setReason] = useState("");
  const listRequest = useRef(0), detailRequest = useRef(0);
  const refresh = async () => {
    const seq = ++listRequest.current;
    const value = await api("/leads?" + new URLSearchParams({ q: query, status: stage }));
    if (seq === listRequest.current) setData(value);
  };
  const open = async (id) => {
    const seq = ++detailRequest.current;
    setSelected(null);
    setForm(null);
    setFollow(null);
    setError("");
    setNotice("");
    setReview(false);
    setReason("");
    const value = await api("/leads/item?id=" + encodeURIComponent(id));
    if (seq === detailRequest.current) setSelected(value);
  };
  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, [query, stage]);
  useEffect(() => {
    Promise.all([api("/workbench/meta"), api("/clients?limit=500")]).then(([meta, roster]) => {
      setProcedures(meta.procedures);
      setClients(roster.clients);
    }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (navigationTarget?.sourceId) run(() => open(navigationTarget.sourceId));
  }, [navigationTarget]);
  const reset = () => {
    detailRequest.current++;
    setSelected(null);
    setForm(null);
    setFollow(null);
    setError("");
    setNotice("");
  };
  const edit = (row2) => {
    setForm({ ...row2, amount: money(row2.amount_cents), agency_fee: row2.agency_fee_cents === "" ? "" : money(row2.agency_fee_cents) });
    setFollow(null);
    setError("");
  };
  const save = () => run(async () => {
    const value = await api("/leads/save", { ...form, amount_cents: centsOf(form.amount), agency_fee_cents: form.agency_fee === "" ? "" : centsTextOf(form.agency_fee, "\u4EE3\u7406\u8D39"), ...form.id ? { expectedRevision: form.revision } : {} });
    setForm(null);
    setSelected(value);
    await refresh();
    setNotice("\u7EBF\u7D22\u5DF2\u4FDD\u5B58\u5230\u672C\u673A");
  });
  const convert = () => run(async () => {
    const value = await api("/leads/convert", { id: selected.lead.id, expectedRevision: selected.lead.revision, conflictReviewed: review, conflictReason: reason });
    setSelected(value);
    await refresh();
    setNotice(value.partial?.task || "\u529E\u7406\u59D4\u6258\u5B8C\u6210\uFF0C\u6848\u4EF6\u4E0E\u5F85\u529E\u5DF2\u5173\u8054");
  });
  const field = (label, key, type = "text", required = false, disabled = false) => h("label", null, label, h("input", { "aria-label": label, type, required, disabled, value: form[key] ?? "", onChange: (e) => setForm({ ...form, [key]: e.target.value }) }));
  const row = selected?.lead, stats = data?.statistics;
  return h(
    "section",
    { className: "jc-leads", "data-leads-workbench": true },
    h("style", null, leadStyles),
    h("header", { className: "actions", style: { justifyContent: "space-between" } }, h("div", null, h("h1", null, "\u6848\u6E90\u7A7A\u95F4"), h("p", { className: "muted" }, "\u4ECE\u521D\u6B21\u8054\u7CFB\u5230\u6B63\u5F0F\u59D4\u6258\uFF0C\u8DDF\u8FDB\u4E0E\u8F6C\u6362\u8BB0\u5F55\u4FDD\u5B58\u5728\u672C\u673A\u3002")), h("div", { className: "actions" }, button("\u5237\u65B0\u7EBF\u7D22", () => run(refresh), busy), button("\u65B0\u5EFA\u7EBF\u7D22", () => {
      reset();
      setForm(freshLead());
    }, busy, { style: primaryControl }))),
    error && h("p", { role: "alert", className: "danger" }, error),
    notice && h("p", { role: "status" }, notice),
    form ? h(
      "form",
      { onSubmit: (e) => {
        e.preventDefault();
        save();
      }, style: { maxWidth: 960 } },
      h("h2", null, form.id ? "\u7F16\u8F91\u7EBF\u7D22" : "\u767B\u8BB0\u7EBF\u7D22"),
      h(
        "div",
        { className: "fields" },
        field("\u7EBF\u7D22\u6807\u9898", "title", "text", true),
        field("\u8054\u7CFB\u4EBA\u59D3\u540D", "contact_name", "text", true),
        field("\u8054\u7CFB\u7535\u8BDD", "phone"),
        field("\u7EBF\u7D22\u6765\u6E90", "source"),
        field("\u7EBF\u7D22\u627F\u529E\u4EBA", "owner"),
        field("\u7EBF\u7D22\u767B\u8BB0\u65E5", "registered_on", "date", true),
        field("\u4E0B\u6B21\u8DDF\u8FDB\u65E5", "next_follow_up", "date"),
        h("label", null, "\u7EBF\u7D22\u9636\u6BB5", h("select", { "aria-label": "\u7EBF\u7D22\u9636\u6BB5", value: form.status, disabled: !!form.case_id, onChange: (e) => setForm({ ...form, status: e.target.value }) }, Object.entries(leadStages).filter(([key]) => key !== "converted" || form.case_id).map(([key, label]) => h("option", { key, value: key }, label)))),
        h("label", null, "\u5173\u8054\u65E2\u6709\u5F53\u4E8B\u4EBA", h("select", { "aria-label": "\u5173\u8054\u65E2\u6709\u5F53\u4E8B\u4EBA", value: form.client_id, onChange: (e) => setForm({ ...form, client_id: e.target.value }) }, h("option", { value: "" }, "\u6682\u4E0D\u5173\u8054"), clients.map((client) => h("option", { key: client.id, value: client.id }, client.name + " \xB7 " + client.id.slice(-6))))),
        field("\u62DF\u59D4\u6258\u4EBA", "party", "text", false, !!form.case_id),
        field("\u62DF\u6848\u4EF6\u6848\u53F7", "caseNo", "text", false, !!form.case_id),
        h("label", null, "\u62DF\u6848\u4EF6\u7A0B\u5E8F", h("select", { "aria-label": "\u62DF\u6848\u4EF6\u7A0B\u5E8F", disabled: !!form.case_id, value: form.case_type, onChange: (e) => setForm({ ...form, case_type: e.target.value }) }, Object.entries(procedures).map(([key, label]) => h("option", { key, value: key }, label)))),
        field("\u62DF\u6848\u4EF6\u6848\u7531", "cause", "text", false, !!form.case_id),
        field("\u62DF\u53D7\u7406\u673A\u5173", "court", "text", false, !!form.case_id),
        field("\u62DF\u6211\u65B9\u89D2\u8272", "our_role", "text", false, !!form.case_id),
        field("\u62DF\u5BF9\u65B9\u4E3B\u4F53", "opponent", "text", false, !!form.case_id),
        field("\u6807\u7684\u989D\uFF08\u5143\uFF09", "amount", "text", true, !!form.case_id),
        field("\u7EA6\u5B9A\u4EE3\u7406\u8D39\uFF08\u5143\uFF0C\u53EF\u7559\u7A7A\uFF09", "agency_fee", "text", false, !!form.case_id),
        field("\u62DF\u6536\u6848\u65E5\u671F", "opened_on", "date"),
        h("label", { style: { gridColumn: "1/-1" } }, "\u7EBF\u7D22\u5907\u6CE8", h("textarea", { "aria-label": "\u7EBF\u7D22\u5907\u6CE8", rows: 3, value: form.note, onChange: (e) => setForm({ ...form, note: e.target.value }) }))
      ),
      h("p", { className: "muted" }, "\u6848\u4EF6\u5B57\u6BB5\u53EF\u5728\u521D\u6B21\u8054\u7CFB\u540E\u8865\u9F50\uFF0C\u529E\u7406\u59D4\u6258\u65F6\u6309\u65E2\u6709\u6536\u6848\u8981\u6C42\u6838\u5BF9\u3002\u6807\u7684\u989D\u4E0E\u4EE3\u7406\u8D39\u5206\u522B\u8BB0\u5F55\uFF1B\u6B64\u5904\u4EE3\u7406\u8D39\u5C1A\u672A\u5165\u6536\u5165\u8D26\u3002"),
      h("div", { className: "actions" }, h("button", { type: "submit", disabled: busy, style: primaryControl }, "\u4FDD\u5B58\u7EBF\u7D22"), button("\u53D6\u6D88\u7EBF\u7D22\u7F16\u8F91", () => {
        setForm(null);
        setError("");
        setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u7F16\u8F91\u672A\u4FDD\u5B58");
      }, busy))
    ) : selected ? h(
      "div",
      null,
      h("div", { className: "actions" }, button("\u8FD4\u56DE\u7EBF\u7D22\u5217\u8868", reset, busy), button("\u7F16\u8F91\u7EBF\u7D22", () => edit(row), busy), button("\u767B\u8BB0\u8DDF\u8FDB", () => {
        setFollow({ body: "", followed_on: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE"), next_follow_up: row.next_follow_up });
        setError("");
      }, busy)),
      h("h2", null, row.title),
      h("p", null, `${row.contact_name} \xB7 ${row.phone || "\u672A\u767B\u8BB0\u7535\u8BDD"} \xB7 ${leadStages[row.status]}`),
      h("p", { className: "muted" }, `${row.source || "\u6765\u6E90\u5F85\u8865"} \xB7 ${row.owner || "\u627F\u529E\u4EBA\u5F85\u8865"} \xB7 \u4E0B\u6B21\u8DDF\u8FDB ${row.next_follow_up || "\u672A\u7EA6\u5B9A\u65E5\u671F"}`),
      h("p", null, `${row.party || "\u62DF\u59D4\u6258\u4EBA\u5F85\u8865"} \xB7 ${row.court || "\u53D7\u7406\u673A\u5173\u5F85\u8865"} \xB7 ${row.our_role || "\u6211\u65B9\u89D2\u8272\u5F85\u8865"} \xB7 \u6807\u7684\u989D${money(row.amount_cents)}\u5143`),
      row.note && h("p", { style: { whiteSpace: "pre-wrap" } }, row.note),
      row.case_id && h("div", { className: "actions" }, h("span", null, "\u5DF2\u5173\u8054\u6848\u4EF6 " + row.case_id), button("\u6253\u5F00\u5173\u8054\u6848\u4EF6", () => {
        if (!onNavigateApplication || onNavigateApplication("juscite-cases-workbench", { caseId: row.case_id }) === false) setError("\u5173\u8054\u6848\u4EF6\u5165\u53E3\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\uFF1B\u5DF2\u4FDD\u5B58\u7684\u5173\u8054\u4E0D\u53D8\u3002");
      }, busy)),
      (!row.case_id && ["lead", "prospect"].includes(row.status) || row.task_status === "pending") && h("section", { style: { borderTop: "1px solid var(--ds-border)", paddingTop: 14, marginTop: 16 } }, h("h2", null, row.case_id ? "\u8865\u9F50\u59D4\u6258\u5F85\u529E" : "\u529E\u7406\u59D4\u6258"), h("p", { className: "muted" }, "\u6CBF\u65E2\u6709\u6848\u4EF6\u4E3B\u6863\u5EFA\u6848\uFF0C\u5E76\u751F\u621023\u4E2A\u5DE5\u4F5C\u6E05\u5355\u8282\u70B9\uFF1B\u5DE5\u4F5C\u6E05\u5355\u4E0D\u7B49\u4E8E\u6CD5\u5B9A\u671F\u9650\u3002"), !row.case_id && h("div", null, h("label", { className: "actions" }, h("input", { type: "checkbox", checked: review, onChange: (e) => setReview(e.target.checked), "aria-label": "\u5DF2\u5B8C\u6210\u4EBA\u5DE5\u51B2\u7A81\u590D\u6838" }), "\u547D\u4E2D\u51B2\u7A81\u7EBF\u7D22\u65F6\uFF0C\u5DF2\u8FDB\u884C\u4E13\u4E1A\u590D\u6838"), review && h("label", null, "\u4EBA\u5DE5\u590D\u6838\u7406\u7531", h("input", { "aria-label": "\u4EBA\u5DE5\u590D\u6838\u7406\u7531", value: reason, onChange: (e) => setReason(e.target.value) }))), row.task_error && h("p", { className: "danger" }, row.task_error), button(row.case_id ? "\u91CD\u8BD5\u59D4\u6258\u5F85\u529E" : "\u786E\u8BA4\u529E\u7406\u59D4\u6258", convert, busy)),
      follow && h("form", { onSubmit: (e) => {
        e.preventDefault();
        run(async () => {
          const value = await api("/leads/follow", { ...follow, id: row.id, expectedRevision: row.revision });
          setSelected(value);
          setFollow(null);
          await refresh();
          setNotice("\u8DDF\u8FDB\u8BB0\u5F55\u5DF2\u4FDD\u5B58");
        });
      }, style: { marginTop: 22, maxWidth: 700 } }, h("h2", null, "\u767B\u8BB0\u672C\u6B21\u8DDF\u8FDB"), h("label", null, "\u672C\u6B21\u8DDF\u8FDB\u5185\u5BB9", h("textarea", { "aria-label": "\u672C\u6B21\u8DDF\u8FDB\u5185\u5BB9", required: true, rows: 3, value: follow.body, onChange: (e) => setFollow({ ...follow, body: e.target.value }) })), h("div", { className: "fields" }, h("label", null, "\u672C\u6B21\u8DDF\u8FDB\u65E5\u671F", h("input", { "aria-label": "\u672C\u6B21\u8DDF\u8FDB\u65E5\u671F", type: "date", required: true, value: follow.followed_on, onChange: (e) => setFollow({ ...follow, followed_on: e.target.value }) })), h("label", null, "\u7EA6\u5B9A\u4E0B\u6B21\u8DDF\u8FDB\u65E5", h("input", { "aria-label": "\u7EA6\u5B9A\u4E0B\u6B21\u8DDF\u8FDB\u65E5", type: "date", value: follow.next_follow_up, onChange: (e) => setFollow({ ...follow, next_follow_up: e.target.value }) }))), h("div", { className: "actions", style: { marginTop: 12 } }, h("button", { type: "submit", disabled: busy, style: control }, "\u4FDD\u5B58\u8DDF\u8FDB"), button("\u53D6\u6D88\u8DDF\u8FDB", () => setFollow(null), busy))),
      h("h2", null, "\u8DDF\u8FDB\u5386\u53F2"),
      selected.follows.length ? selected.follows.map((item) => h("article", { key: item.id, style: { borderBottom: "1px solid var(--ds-border)", padding: "12px 0" } }, h("strong", null, item.followed_on), h("p", { style: { whiteSpace: "pre-wrap" } }, item.body), h("p", { className: "muted" }, "\u5F53\u65F6\u7EA6\u5B9A\u4E0B\u6B21\u8DDF\u8FDB\uFF1A" + (item.next_follow_up || "\u65E0\u65E5\u671F")))) : h("p", { className: "muted" }, "\u6682\u65E0\u8DDF\u8FDB\u8BB0\u5F55\u3002")
    ) : h(
      "div",
      null,
      h("label", { style: { maxWidth: 500 } }, "\u641C\u7D22\u59D3\u540D\u3001\u7535\u8BDD\u6216\u7EBF\u7D22", h("input", { "aria-label": "\u641C\u7D22\u59D3\u540D\u3001\u7535\u8BDD\u6216\u7EBF\u7D22", placeholder: "\u59D3\u540D / \u7535\u8BDD / \u59D4\u6258\u4EBA / \u6765\u6E90", value: query, onChange: (e) => setQuery(e.target.value) })),
      stats && h("p", { className: "muted", "aria-label": "\u6848\u6E90\u8F6C\u5316\u53E3\u5F84" }, `\u5B9E\u9645\u7EBF\u7D22${stats.denominator}\u6761 \xB7 \u5DF2\u59D4\u6258${stats.converted}\u6761 \xB7 \u8F6C\u5316\u7387${stats.conversion_percent === null ? "\u6682\u65E0\u5206\u6BCD" : stats.conversion_percent + "%"} \xB7 \u903E\u671F\u8DDF\u8FDB${stats.overdue}\u6761`),
      h("div", { className: "actions", style: { marginTop: 12 } }, button("\u5168\u90E8\u9636\u6BB5", () => setStage(""), busy), ...Object.entries(leadStages).map(([key, label]) => button(`${label} ${stats?.stages[key] ?? 0}`, () => setStage(key), busy, { "aria-pressed": stage === key }))),
      !data && !error && h("p", { className: "muted" }, "\u6B63\u5728\u8BFB\u53D6\u672C\u673A\u7EBF\u7D22\u2026"),
      data && !data.records.length && h("p", { className: "muted" }, "\u5F53\u524D\u8303\u56F4\u8FD8\u6CA1\u6709\u7EBF\u7D22\uFF0C\u53EF\u767B\u8BB0\u65B0\u7684\u8054\u7CFB\u3002"),
      data && data.records.length > 0 && h(
        "div",
        { style: { overflowX: "auto", marginTop: 20 } },
        h(
          "table",
          { "aria-label": "\u6848\u6E90\u7EBF\u7D22\u8868", style: { width: "100%", borderCollapse: "collapse" } },
          h("thead", null, h("tr", null, ["\u7EBF\u7D22\u4E0E\u8054\u7CFB\u4EBA", "\u9636\u6BB5", "\u4E0B\u6B21\u8DDF\u8FDB", "\u6765\u6E90 / \u627F\u529E"].map((label) => h("th", { key: label, style: { ...leadCell, color: color.muted, fontWeight: 500 } }, label)))),
          h("tbody", null, data.records.map((item) => h(
            "tr",
            { key: item.id },
            h("td", { style: leadCell }, button(item.title, () => run(() => open(item.id)), busy), h("div", { className: "muted" }, item.contact_name + " \xB7 " + (item.phone || "\u672A\u7559\u7535\u8BDD"))),
            h("td", { style: leadCell }, leadStages[item.status]),
            h("td", { style: leadCell, className: item.next_follow_up && item.next_follow_up < (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE") && ["lead", "prospect"].includes(item.status) ? "danger" : "muted" }, item.next_follow_up || "\u672A\u7EA6\u5B9A"),
            h("td", { style: leadCell }, item.source || "\u6765\u6E90\u5F85\u8865", h("div", { className: "muted" }, item.owner || "\u627F\u529E\u4EBA\u5F85\u8865"))
          )))
        )
      )
    )
  );
}
var freshConsultation = () => ({ title: "", party_name: "", client_id: "", case_id: "", lead_id: "", topic: "", channel: "", minutes: "", consulted_on: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE"), quoted_fee: "", planned_payment_status: "pending", initial_received_on: "", notes: "" });
function ConsultationApplication({ navigationTarget, onNavigateApplication } = {}) {
  const [rows, setRows] = useState([]), [query, setQuery] = useState(""), [status, setStatus] = useState(""), [caseId, setCaseId] = useState("");
  const [selected, setSelected] = useState(null), [form, setForm] = useState(null), [closing, setClosing] = useState(null), [receiving, setReceiving] = useState(null);
  const [clients, setClients] = useState([]), [cases, setCases] = useState([]), [leads, setLeads] = useState([]), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const listRequest = useRef(0), detailRequest = useRef(0);
  const refresh = async () => {
    const seq = ++listRequest.current, q = new URLSearchParams({ q: query, status });
    if (caseId) q.set("case_id", caseId === "__none__" ? "" : caseId);
    const value = await api("/consultations?" + q);
    if (seq === listRequest.current) {
      setRows(value.records);
      if (value.partial?.fee) setError(value.partial.fee);
    }
  };
  const open = async (id) => {
    const seq = ++detailRequest.current;
    setSelected(null);
    setForm(null);
    setClosing(null);
    setReceiving(null);
    setError("");
    setNotice("");
    const value = await api("/consultations/item?id=" + encodeURIComponent(id));
    if (seq === detailRequest.current) setSelected(value);
  };
  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, [query, status, caseId]);
  useEffect(() => {
    Promise.all([api("/clients?limit=500"), api("/workbench/cases"), api("/leads")]).then(([roster, matters, sources]) => {
      setClients(roster.clients);
      setCases(matters.cases);
      setLeads(sources.records);
    }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (navigationTarget?.sourceId) run(() => open(navigationTarget.sourceId));
  }, [navigationTarget]);
  const reset = () => {
    detailRequest.current++;
    setSelected(null);
    setForm(null);
    setClosing(null);
    setReceiving(null);
    setError("");
    setNotice("");
  };
  const edit = (row) => {
    setForm({ ...row, quoted_fee: row.quoted_fee_cents === "" ? "" : money(row.quoted_fee_cents), minutes: row.minutes === null ? "" : String(row.minutes) });
    setClosing(null);
    setReceiving(null);
    setError("");
  };
  const save = () => run(async () => {
    if (form.minutes !== "" && !/^\d+$/.test(form.minutes)) throw Error("\u54A8\u8BE2\u65F6\u957F\u8BF7\u586B\u975E\u8D1F\u6574\u6570\u5206\u949F");
    const value = await api("/consultations/save", { ...form, quoted_fee_cents: form.quoted_fee === "" ? "" : centsTextOf(form.quoted_fee, "\u54A8\u8BE2\u8D39"), minutes: form.minutes === "" ? null : Number(form.minutes), ...form.id ? { expectedRevision: form.revision } : {} });
    setForm(null);
    setSelected(value);
    await refresh();
    setNotice("\u54A8\u8BE2\u8BB0\u5F55\u5DF2\u4FDD\u5B58\u5230\u672C\u673A");
  });
  const close = (closedOn) => run(async () => {
    const value = await api("/consultations/close", { id: selected.consultation.id, expectedRevision: selected.consultation.revision, closed_on: closedOn });
    setSelected(value);
    setClosing(null);
    await refresh();
    setNotice(value.partial?.fee || (value.fee_created ? "\u54A8\u8BE2\u5DF2\u7ED3\u6848\uFF0C\u8D39\u7528\u5DF2\u767B\u8BB0" : "\u5DF2\u6838\u5BF9\u65E2\u6709\u54A8\u8BE2\u8D39\u7528\uFF0C\u672A\u91CD\u590D\u5165\u8D26"));
  });
  const changePayment = (next, date) => run(async () => {
    const value = await api("/consultations/fee-state", { id: selected.consultation.id, expectedFeeRevision: selected.fee.revision, status: next, received_on: date });
    setSelected(value);
    setReceiving(null);
    await refresh();
    setNotice("\u54A8\u8BE2\u8D39\u7528\u6536\u4ED8\u5DF2\u66F4\u65B0\uFF0C\u8425\u6536\u4F7F\u7528\u540C\u4E00\u53F0\u8D26");
  });
  const navigate = (page, target) => {
    if (!onNavigateApplication || onNavigateApplication(page, target) === false) setError("\u5173\u8054\u9875\u9762\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\uFF1B\u5DF2\u4FDD\u5B58\u7684\u6765\u6E90\u5173\u8054\u4E0D\u53D8\u3002");
  };
  const field = (label, key, type = "text", required = false, disabled = false) => h("label", null, label, h("input", { "aria-label": label, type, required, disabled, value: form[key] ?? "", onChange: (e) => setForm({ ...form, [key]: e.target.value }) }));
  const select = (label, key, records, disabled = false, onSelected) => h("label", null, label, h("select", { "aria-label": label, value: form[key], disabled, onChange: (e) => setForm({ ...form, [key]: e.target.value, ...onSelected ? onSelected(e.target.value) : {} }) }, h("option", { value: "" }, "\u6682\u4E0D\u5173\u8054"), records.map((record) => h("option", { key: record.id, value: record.id }, (record.name || record.title) + " \xB7 " + record.id.slice(-6)))));
  const current = selected?.consultation, fee = selected?.fee;
  return h(
    "section",
    { className: "jc-leads", "data-consultations-workbench": true },
    h("style", null, leadStyles),
    h("header", { className: "actions", style: { justifyContent: "space-between" } }, h("div", null, h("h1", null, "\u6CD5\u5F8B\u54A8\u8BE2"), h("p", { className: "muted" }, "\u8BB0\u5F55\u54A8\u8BE2\u4E8B\u9879\uFF0C\u7ED3\u6848\u540E\u6CBF\u552F\u4E00\u8D39\u7528\u53F0\u8D26\u8DDF\u8E2A\u5B9E\u9645\u6536\u4ED8\u3002")), h("div", { className: "actions" }, button("\u5237\u65B0\u54A8\u8BE2", () => run(refresh), busy), button("\u65B0\u5EFA\u54A8\u8BE2", () => {
      reset();
      setForm({ ...freshConsultation(), case_id: caseId && caseId !== "__none__" ? caseId : "" });
    }, busy, { style: primaryControl }))),
    error && h("p", { role: "alert", className: "danger" }, error),
    notice && h("p", { role: "status" }, notice),
    form ? h(
      "form",
      { onSubmit: (e) => {
        e.preventDefault();
        save();
      }, style: { maxWidth: 960 } },
      h("h2", null, form.id ? "\u7F16\u8F91\u54A8\u8BE2" : "\u767B\u8BB0\u54A8\u8BE2"),
      h(
        "div",
        { className: "fields" },
        field("\u54A8\u8BE2\u6807\u9898", "title", "text", true),
        field("\u54A8\u8BE2\u5F53\u4E8B\u4EBA", "party_name", "text", true),
        select("\u5173\u8054\u5F53\u4E8B\u4EBA\u6863\u6848", "client_id", clients, form.status === "closed", (id) => {
          const client = clients.find((item) => item.id === id);
          return client ? { party_name: client.name } : {};
        }),
        select("\u5173\u8054\u6848\u4EF6", "case_id", cases, form.status === "closed"),
        select("\u5173\u8054\u6848\u6E90\u7EBF\u7D22", "lead_id", leads, form.status === "closed"),
        field("\u54A8\u8BE2\u65E5\u671F\uFF08\u672A\u767B\u8BB0\u53EF\u7559\u7A7A\uFF09", "consulted_on", "date"),
        field("\u54A8\u8BE2\u6E20\u9053", "channel"),
        field("\u54A8\u8BE2\u65F6\u957F\uFF08\u5206\u949F\uFF0C\u53EF\u7559\u7A7A\uFF09", "minutes"),
        field("\u7EA6\u5B9A\u54A8\u8BE2\u8D39\uFF08\u5143\uFF0C\u514D\u8D39\u8BF7\u586B0\uFF09", "quoted_fee", "text", false, form.status === "closed"),
        h("label", null, "\u7ED3\u6848\u524D\u6536\u4ED8\u767B\u8BB0", h("select", { "aria-label": "\u7ED3\u6848\u524D\u6536\u4ED8\u767B\u8BB0", value: form.planned_payment_status, disabled: form.status === "closed", onChange: (e) => setForm({ ...form, planned_payment_status: e.target.value, initial_received_on: e.target.value === "received" ? form.initial_received_on || (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE") : "" }) }, h("option", { value: "pending" }, "\u5F85\u6536"), h("option", { value: "received" }, "\u5DF2\u6536"))),
        form.planned_payment_status === "received" && field("\u54A8\u8BE2\u8D39\u5B9E\u9645\u5230\u8D26\u65E5", "initial_received_on", "date", true, form.status === "closed"),
        field("\u54A8\u8BE2\u4E3B\u9898", "topic"),
        h("label", { style: { gridColumn: "1/-1" } }, "\u54A8\u8BE2\u8BB0\u5F55", h("textarea", { "aria-label": "\u54A8\u8BE2\u8BB0\u5F55", rows: 5, value: form.notes, onChange: (e) => setForm({ ...form, notes: e.target.value }) }))
      ),
      h("p", { className: "muted" }, form.status === "closed" ? "\u7ED3\u6848\u65F6\u62A5\u4EF7\u4E0E\u5173\u8054\u4FDD\u7559\u539F\u8BB0\u5F55\uFF0C\u5F53\u524D\u5B9E\u9645\u91D1\u989D\u548C\u6536\u4ED8\u4EE5\u8D39\u7528\u53F0\u8D26\u4E3A\u51C6\uFF0C\u53EF\u4ECE\u8BE6\u60C5\u6253\u5F00\u53F0\u8D26\u4FEE\u6539\u3002" : "\u672A\u7ED3\u6848\u8BB0\u5F55\u4E0D\u8FDB\u5165\u8D39\u7528\u53F0\u8D26\u3002\u54A8\u8BE2\u65E5\u671F\u53EF\u5982\u5B9E\u7559\u7A7A\uFF1B\u7ED3\u6848\u5165\u8D26\u9700\u660E\u786E\u91D1\u989D\u3001\u6536\u4ED8\u53CA\u5B9E\u9645\u7ED3\u6848\u65E5\u671F\u3002"),
      h("div", { className: "actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u54A8\u8BE2"), button("\u53D6\u6D88\u54A8\u8BE2\u7F16\u8F91", () => {
        setForm(null);
        setError("");
        setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u7F16\u8F91\u672A\u4FDD\u5B58");
      }, busy))
    ) : selected ? h(
      "div",
      null,
      h("div", { className: "actions" }, button("\u8FD4\u56DE\u54A8\u8BE2\u5217\u8868", reset, busy), button("\u7F16\u8F91\u54A8\u8BE2", () => edit(current), busy)),
      h("h2", null, current.title),
      h("p", null, `${current.party_name} \xB7 ${current.status === "closed" ? "\u5DF2\u7ED3\u6848" : "\u529E\u7406\u4E2D"} \xB7 \u54A8\u8BE2\u65E5\u671F ${current.consulted_on || "\u672A\u767B\u8BB0"}`),
      h("p", { className: "muted" }, `${current.channel || "\u6E20\u9053\u672A\u767B\u8BB0"} \xB7 ${current.minutes === null ? "\u65F6\u957F\u672A\u767B\u8BB0" : current.minutes + "\u5206\u949F"}`),
      current.topic && h("p", null, current.topic),
      current.notes && h("p", { style: { whiteSpace: "pre-wrap" } }, current.notes),
      h("div", { className: "actions" }, current.case_id && button("\u6253\u5F00\u54A8\u8BE2\u5173\u8054\u6848\u4EF6", () => navigate("juscite-cases-workbench", { caseId: current.case_id }), busy), current.lead_id && button("\u6253\u5F00\u54A8\u8BE2\u5173\u8054\u7EBF\u7D22", () => navigate("case-leads", { sourceId: current.lead_id }), busy)),
      current.status === "open" ? h("section", { style: { borderTop: "1px solid var(--ds-border)", paddingTop: 14, marginTop: 20 } }, h("h2", null, "\u7ED3\u6848\u5165\u8D26"), h("p", null, current.quoted_fee_cents === "" ? "\u54A8\u8BE2\u8D39\u5C1A\u672A\u786E\u8BA4" : `\u5F53\u524D\u62A5\u4EF7 ${money(current.quoted_fee_cents)}\u5143 \xB7 ${current.planned_payment_status === "received" ? "\u5DF2\u767B\u8BB0\u5230\u8D26 " + current.initial_received_on : "\u5F85\u6536"}`), !closing && button("\u7ED3\u6848\u5E76\u767B\u8BB0\u8D39\u7528", () => setClosing({ date: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE") }), busy), closing && h("form", { onSubmit: (e) => {
        e.preventDefault();
        close(closing.date);
      }, style: { maxWidth: 500 } }, h("label", null, "\u5B9E\u9645\u54A8\u8BE2\u7ED3\u6848\u65E5", h("input", { "aria-label": "\u5B9E\u9645\u54A8\u8BE2\u7ED3\u6848\u65E5", type: "date", required: true, value: closing.date, onChange: (e) => setClosing({ date: e.target.value }) })), h("p", { className: "muted" }, "\u8D39\u7528\u53D1\u751F\u65E5\u6309\u6B64\u5B9E\u9645\u7ED3\u6848\u5165\u8D26\u65E5\uFF1B\u5B9E\u6536\u4ECD\u6309\u5B9E\u9645\u5230\u8D26\u65E5\u3002\u91CD\u590D\u786E\u8BA4\u6CBF\u540C\u4E00\u6765\u6E90\u6838\u5BF9\uFF0C\u4E0D\u518D\u65B0\u589E\u8D39\u7528\u3002"), h("div", { className: "actions" }, h("button", { type: "submit", disabled: busy, style: primaryControl }, "\u786E\u8BA4\u7ED3\u6848\u5165\u8D26"), button("\u53D6\u6D88\u54A8\u8BE2\u7ED3\u6848", () => setClosing(null), busy)))) : h(
        "section",
        { style: { borderTop: "1px solid var(--ds-border)", paddingTop: 14, marginTop: 20 } },
        h("h2", null, "\u5B9E\u9645\u54A8\u8BE2\u8D39\u7528"),
        h("p", { className: "muted" }, "\u5B9E\u9645\u7ED3\u6848\u65E5 " + current.closed_on + "\uFF1B\u54A8\u8BE2\u65E5\u671F\u7F3A\u5931\u4E0D\u6309\u767B\u8BB0\u65F6\u95F4\u731C\u6D4B\u3002"),
        selected.partial?.fee && h("p", { className: "danger" }, selected.partial.fee),
        fee ? h("div", null, h("p", { "aria-label": "\u54A8\u8BE2\u5B9E\u9645\u8D39\u7528" }, `${money(fee.amount_cents)}\u5143 \xB7 ${fee.status === "received" ? "\u5DF2\u6536\uFF0C\u5230\u8D26\u65E5 " + fee.received_on : "\u5F85\u6536"}`), h("div", { className: "actions" }, button("\u6253\u5F00\u54A8\u8BE2\u8D39\u7528\u53F0\u8D26", () => navigate("juscite-revenue", { sourceId: fee.id, caseId: fee.case_id }), busy), fee.status === "received" ? button("\u6539\u4E3A\u54A8\u8BE2\u8D39\u5F85\u6536", () => changePayment("pending"), busy) : button("\u767B\u8BB0\u54A8\u8BE2\u8D39\u5230\u8D26", () => setReceiving({ date: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE") }), busy))) : current.fee_sync !== "deleted" && button("\u91CD\u8BD5\u54A8\u8BE2\u5165\u8D26", () => close(current.closed_on), busy),
        receiving && h("form", { onSubmit: (e) => {
          e.preventDefault();
          changePayment("received", receiving.date);
        }, style: { maxWidth: 500, marginTop: 16 } }, h("label", null, "\u786E\u8BA4\u54A8\u8BE2\u8D39\u5230\u8D26\u65E5", h("input", { "aria-label": "\u786E\u8BA4\u54A8\u8BE2\u8D39\u5230\u8D26\u65E5", type: "date", required: true, value: receiving.date, onChange: (e) => setReceiving({ date: e.target.value }) })), h("div", { className: "actions", style: { marginTop: 12 } }, h("button", { type: "submit", disabled: busy, style: primaryControl }, "\u786E\u8BA4\u54A8\u8BE2\u8D39\u5230\u8D26"), button("\u53D6\u6D88\u54A8\u8BE2\u6536\u4ED8", () => setReceiving(null), busy)))
      )
    ) : h(
      "div",
      null,
      h("div", { className: "fields", style: { maxWidth: 960 } }, h("label", null, "\u641C\u7D22\u54A8\u8BE2", h("input", { "aria-label": "\u641C\u7D22\u54A8\u8BE2", placeholder: "\u6807\u9898 / \u5F53\u4E8B\u4EBA / \u4E3B\u9898 / \u8BB0\u5F55", value: query, onChange: (e) => setQuery(e.target.value) })), h("label", null, "\u54A8\u8BE2\u72B6\u6001", h("select", { "aria-label": "\u54A8\u8BE2\u72B6\u6001", value: status, onChange: (e) => setStatus(e.target.value) }, h("option", { value: "" }, "\u5168\u90E8\u72B6\u6001"), h("option", { value: "open" }, "\u529E\u7406\u4E2D"), h("option", { value: "closed" }, "\u5DF2\u7ED3\u6848"))), h("label", null, "\u54A8\u8BE2\u6848\u4EF6\u8303\u56F4", h("select", { "aria-label": "\u54A8\u8BE2\u6848\u4EF6\u8303\u56F4", value: caseId, onChange: (e) => {
        setRows([]);
        setCaseId(e.target.value);
      } }, h("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6\u53CA\u672A\u5173\u8054"), h("option", { value: "__none__" }, "\u672A\u5173\u8054\u6848\u4EF6"), cases.map((item) => h("option", { key: item.id, value: item.id }, item.title))))),
      rows.length ? h("div", { style: { overflowX: "auto", marginTop: 20 } }, h("table", { "aria-label": "\u54A8\u8BE2\u8BB0\u5F55\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u54A8\u8BE2\u4E8B\u9879 / \u5F53\u4E8B\u4EBA", "\u65E5\u671F / \u72B6\u6001", "\u54A8\u8BE2\u8D39\u7528", "\u5173\u8054\u6848\u4EF6"].map((label) => h("th", { key: label, style: { ...leadCell, color: color.muted, fontWeight: 500 } }, label)))), h("tbody", null, rows.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.title, () => run(() => open(row.id)), busy), h("div", { className: "muted" }, row.party_name)), h("td", { style: leadCell }, row.consulted_on || "\u65E5\u671F\u672A\u767B\u8BB0", h("div", { className: "muted" }, row.status === "closed" ? "\u5DF2\u7ED3\u6848" : "\u529E\u7406\u4E2D")), h("td", { style: leadCell }, row.fee ? `${money(row.fee.amount_cents)}\u5143 \xB7 ${row.fee.status === "received" ? "\u5DF2\u6536" : "\u5F85\u6536"}` : row.status === "closed" ? "\u53F0\u8D26\u5F85\u590D\u6838" : row.quoted_fee_cents === "" ? "\u62A5\u4EF7\u672A\u786E\u8BA4" : `\u62A5\u4EF7${money(row.quoted_fee_cents)}\u5143\uFF0C\u672A\u5165\u8D26`), h("td", { style: leadCell }, row.case_id ? cases.find((item) => item.id === row.case_id)?.title || "\u5173\u8054\u6848\u4EF6\u6682\u4E0D\u53EF\u8BFB" : "\u672A\u5173\u8054\u6848\u4EF6")))))) : h("p", { className: "muted", style: { marginTop: 24 } }, "\u5F53\u524D\u8303\u56F4\u8FD8\u6CA1\u6709\u54A8\u8BE2\u8BB0\u5F55\uFF0C\u53EF\u70B9\u51FB\u201C\u65B0\u5EFA\u54A8\u8BE2\u201D\u767B\u8BB0\u3002")
    )
  );
}
function NonlitApplication({ navigationTarget, onNavigateApplication } = {}) {
  const [rows, setRows] = useState([]), [selected, setSelected] = useState(null), [form, setForm] = useState(null), [service, setService] = useState(null);
  const [cases, setCases] = useState([]), [clients, setClients] = useState([]), [query, setQuery] = useState(""), [kind, setKind] = useState(""), [status, setStatus] = useState(""), [caseId, setCaseId] = useState(navigationTarget?.caseId || "");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    const result = await api("/nonlit");
    setRows(result.records);
  };
  const open = async (id) => {
    setSelected(null);
    setForm(null);
    setService(null);
    setSelected(await api("/nonlit/item?id=" + encodeURIComponent(id)));
  };
  useEffect(() => {
    run(async () => {
      await refresh();
      const [a, b] = await Promise.all([api("/workbench/cases"), api("/clients")]);
      setCases(a.cases);
      setClients(b.clients);
      if (navigationTarget?.sourceId) await open(navigationTarget.sourceId);
    });
  }, []);
  useEffect(() => {
    if (navigationTarget?.sourceId) run(() => open(navigationTarget.sourceId));
    if (navigationTarget?.caseId) setCaseId(navigationTarget.caseId);
  }, [navigationTarget]);
  const blank = () => ({ title: "", party_name: "", client_id: "", case_id: caseId === "__none__" ? "" : caseId, kind: "nonlit", status: "active", owner: "", scope: "", notes: "", started_on: "", ended_on: "" });
  const edit = (record) => {
    setError("");
    setNotice("");
    setForm({ ...record });
    setService(null);
  };
  const save = () => run(async () => {
    const value = await api("/nonlit/save", { ...form, ...form.id ? { expectedRevision: form.revision } : {} });
    setSelected(value);
    setForm(null);
    await refresh();
    setNotice("\u975E\u8BC9\u9879\u76EE\u5DF2\u4FDD\u5B58");
  });
  const saveService = () => run(async () => {
    const value = await api("/nonlit/services/save", { ...service, project_id: selected.project.id, minutes: service.minutes === "" ? null : Number(service.minutes), ...service.id ? { expectedRevision: service.revision } : {} });
    setSelected(value);
    setService(null);
    setNotice("\u670D\u52A1\u8BB0\u5F55\u5DF2\u4FDD\u5B58");
  });
  const input = (label, key, type = "text") => h("label", null, label, h("input", { "aria-label": label, type, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }));
  const select = (label, key, values) => h("label", null, label, h("select", { "aria-label": label, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }, values.map(([value, label2]) => h("option", { key: value, value }, label2))));
  const visible = rows.filter((row) => (!kind || row.kind === kind) && (!status || row.status === status) && (!caseId || row.case_id === (caseId === "__none__" ? "" : caseId)) && (!query || [row.title, row.party_name, row.owner, row.scope].some((v) => v.toLowerCase().includes(query.toLowerCase()))));
  const kinds = { advisory: "\u5E38\u5E74\u987E\u95EE", nonlit: "\u975E\u8BC9\u9879\u76EE" }, states = { active: "\u529E\u7406\u4E2D", closed: "\u5DF2\u7ED3\u675F", archived: "\u5DF2\u5F52\u6863" }, serviceStates = { open: "\u5F85\u529E\u7406", done: "\u5DF2\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88" };
  return h(
    "section",
    { "data-nonlit-workbench": true, style: { padding: 24, height: "100%", overflow: "auto", color: color.text, background: color.background, fontSize: 13 } },
    h("style", null, ".nonlit-form{max-width:980px;display:grid;gap:16px}.nonlit-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.nonlit-form label{display:grid;gap:6px}.nonlit-form input,.nonlit-form select,.nonlit-form textarea{font:inherit;color:var(--ds-text);background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px;box-sizing:border-box;width:100%}.nonlit-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.nonlit-muted{color:var(--ds-text-muted)}"),
    h("header", { className: "nonlit-actions", style: { justifyContent: "space-between", marginBottom: 20 } }, h("div", null, h("h1", { style: { margin: 0, fontSize: 22 } }, "\u975E\u8BC9\u4E0E\u987E\u95EE"), h("p", { className: "nonlit-muted" }, "\u9879\u76EE\u3001\u670D\u52A1\u8BB0\u5F55\u4E0E\u5408\u540C\u5BA1\u67E5")), button("\u65B0\u5EFA\u975E\u8BC9\u9879\u76EE", () => edit(blank()), busy, { style: primaryControl })),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    form ? h(
      "form",
      { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        save();
      } },
      h("h2", null, form.id ? "\u7F16\u8F91\u975E\u8BC9\u9879\u76EE" : "\u65B0\u5EFA\u975E\u8BC9\u9879\u76EE"),
      h("div", { className: "nonlit-fields" }, input("\u9879\u76EE\u540D\u79F0", "title"), input("\u670D\u52A1\u5BF9\u8C61", "party_name"), select("\u9879\u76EE\u7C7B\u522B", "kind", Object.entries(kinds)), select("\u9879\u76EE\u72B6\u6001", "status", Object.entries(states)), input("\u9879\u76EE\u627F\u529E\u4EBA", "owner"), select("\u9879\u76EE\u5173\u8054\u5F53\u4E8B\u4EBA", "client_id", [["", "\u672A\u5173\u8054\u6863\u6848"], ...clients.map((row) => [row.id, row.name])]), select("\u9879\u76EE\u5173\u8054\u6848\u4EF6", "case_id", [["", "\u672A\u5173\u8054\u6848\u4EF6"], ...cases.map((row) => [row.id, row.title])]), input("\u670D\u52A1\u5F00\u59CB\u65E5", "started_on", "date"), input("\u670D\u52A1\u7ED3\u675F\u65E5", "ended_on", "date")),
      h("label", null, "\u670D\u52A1\u8303\u56F4", h("textarea", { "aria-label": "\u670D\u52A1\u8303\u56F4", rows: 4, value: form.scope, onChange: (e) => setForm({ ...form, scope: e.target.value }) })),
      h("label", null, "\u9879\u76EE\u5907\u6CE8", h("textarea", { "aria-label": "\u9879\u76EE\u5907\u6CE8", rows: 3, value: form.notes, onChange: (e) => setForm({ ...form, notes: e.target.value }) })),
      h("p", { className: "nonlit-muted" }, "\u65E5\u671F\u672A\u767B\u8BB0\u53EF\u7559\u7A7A\uFF0C\u670D\u52A1\u8BB0\u5F55\u4FDD\u7559\u5728\u672C\u9879\u76EE\u3002\u8D39\u7528\u901A\u8FC7\u8425\u6536\u53F0\u8D26\u767B\u8BB0\u3002"),
      h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u975E\u8BC9\u9879\u76EE"), button("\u53D6\u6D88\u9879\u76EE\u7F16\u8F91", () => {
        setForm(null);
        setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u7F16\u8F91\u672A\u4FDD\u5B58");
      }, busy))
    ) : selected ? h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, button("\u8FD4\u56DE\u9879\u76EE\u5217\u8868", () => {
        setSelected(null);
        setService(null);
      }, busy), button("\u7F16\u8F91\u975E\u8BC9\u9879\u76EE", () => edit(selected.project), busy), selected.project.case_id && button("\u6253\u5F00\u9879\u76EE\u5173\u8054\u6848\u4EF6", () => {
        if (!onNavigateApplication?.("juscite-cases-workbench", { caseId: selected.project.case_id })) setError("\u5173\u8054\u6848\u4EF6\u5165\u53E3\u6682\u4E0D\u53EF\u7528");
      }, busy)),
      h("h2", null, selected.project.title),
      h("p", null, `${selected.project.party_name} \xB7 ${kinds[selected.project.kind]} \xB7 ${states[selected.project.status]}`),
      h("p", { className: "nonlit-muted" }, `\u670D\u52A1\u671F\u95F4 ${selected.project.started_on || "\u672A\u767B\u8BB0"} \u81F3 ${selected.project.ended_on || "\u672A\u767B\u8BB0"} \xB7 ${selected.project.owner || "\u627F\u529E\u4EBA\u672A\u767B\u8BB0"}`),
      h("p", { style: { whiteSpace: "pre-wrap" } }, selected.project.scope),
      h("p", { style: { whiteSpace: "pre-wrap" } }, selected.project.notes),
      h("div", { className: "nonlit-actions", style: { marginTop: 24 } }, h("h2", null, "\u670D\u52A1\u8BB0\u5F55"), button("\u767B\u8BB0\u670D\u52A1", () => setService({ title: "", body: "", service_on: "", minutes: "", status: "open" }), busy)),
      service ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveService();
      } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u670D\u52A1\u4E8B\u9879", h("input", { "aria-label": "\u670D\u52A1\u4E8B\u9879", required: true, value: service.title, onChange: (e) => setService({ ...service, title: e.target.value }) })), h("label", null, "\u5B9E\u9645\u670D\u52A1\u65E5", h("input", { "aria-label": "\u5B9E\u9645\u670D\u52A1\u65E5", type: "date", value: service.service_on, onChange: (e) => setService({ ...service, service_on: e.target.value }) })), h("label", null, "\u670D\u52A1\u65F6\u957F\uFF08\u5206\u949F\uFF09", h("input", { "aria-label": "\u670D\u52A1\u65F6\u957F\uFF08\u5206\u949F\uFF09", type: "number", min: 0, step: 1, value: service.minutes ?? "", onChange: (e) => setService({ ...service, minutes: e.target.value }) })), h("label", null, "\u670D\u52A1\u72B6\u6001", h("select", { "aria-label": "\u670D\u52A1\u72B6\u6001", value: service.status, onChange: (e) => setService({ ...service, status: e.target.value }) }, Object.entries(serviceStates).map(([value, label]) => h("option", { key: value, value }, label))))), h("label", null, "\u670D\u52A1\u5185\u5BB9", h("textarea", { "aria-label": "\u670D\u52A1\u5185\u5BB9", required: true, rows: 5, value: service.body, onChange: (e) => setService({ ...service, body: e.target.value }) })), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u670D\u52A1\u8BB0\u5F55"), button("\u53D6\u6D88\u670D\u52A1\u7F16\u8F91", () => {
        setService(null);
        setNotice("\u670D\u52A1\u7F16\u8F91\u5DF2\u53D6\u6D88");
      }, busy))) : selected.services.length ? h("div", { style: { overflowX: "auto" } }, h("table", { "aria-label": "\u9879\u76EE\u670D\u52A1\u8BB0\u5F55", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u4E8B\u9879\u4E0E\u8BB0\u5F55", "\u65E5\u671F / \u65F6\u957F", "\u72B6\u6001", "\u64CD\u4F5C"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, selected.services.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, h("strong", null, row.title), h("p", { style: { whiteSpace: "pre-wrap" } }, row.body)), h("td", { style: leadCell }, row.service_on || "\u65E5\u671F\u672A\u767B\u8BB0", h("p", null, row.minutes === null ? "\u65F6\u957F\u672A\u767B\u8BB0" : row.minutes + "\u5206\u949F")), h("td", { style: leadCell }, serviceStates[row.status]), h("td", { style: leadCell }, button("\u7F16\u8F91\u670D\u52A1\uFF1A" + row.title, () => setService({ ...row }), busy))))))) : h("p", { className: "nonlit-muted" }, "\u8FD8\u6CA1\u6709\u670D\u52A1\u8BB0\u5F55\uFF0C\u70B9\u51FB\u201C\u767B\u8BB0\u670D\u52A1\u201D\u4FDD\u7559\u529E\u7406\u8FC7\u7A0B\u3002"),
      h(CompliancePanel, { projectId: selected.project.id, caseId: selected.project.case_id, key: "compliance-" + selected.project.id }),
      h(PostClosingPanel, { projectId: selected.project.id, caseId: selected.project.case_id, key: "postclosing-" + selected.project.id }),
      h(DisclosureSchedulePanel, { projectId: selected.project.id, caseId: selected.project.case_id, key: "disclosure-" + selected.project.id }),
      h(InvestigationPanel, { projectId: selected.project.id, caseId: selected.project.case_id, key: "investigation-" + selected.project.id }),
      h(ExpansionPanel, { projectId: selected.project.id, key: "expansion-" + selected.project.id }),
      h(DataRequestPanel, { projectId: selected.project.id, caseId: selected.project.case_id, key: "datarequest-" + selected.project.id }),
      h(ContractReviewApplication, { projectId: selected.project.id, key: selected.project.id })
    ) : h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, h("input", { "aria-label": "\u641C\u7D22\u975E\u8BC9\u9879\u76EE", placeholder: "\u540D\u79F0\u3001\u5BF9\u8C61\u3001\u627F\u529E\u4EBA\u3001\u670D\u52A1\u8303\u56F4", value: query, onChange: (e) => setQuery(e.target.value), style: { ...control, flex: "1 1 240px" } }), h("select", { "aria-label": "\u7B5B\u9009\u9879\u76EE\u7C7B\u522B", value: kind, onChange: (e) => setKind(e.target.value), style: control }, h("option", { value: "" }, "\u5168\u90E8\u7C7B\u522B"), Object.entries(kinds).map(([value, label]) => h("option", { key: value, value }, label))), h("select", { "aria-label": "\u7B5B\u9009\u9879\u76EE\u72B6\u6001", value: status, onChange: (e) => setStatus(e.target.value), style: control }, h("option", { value: "" }, "\u5168\u90E8\u72B6\u6001"), Object.entries(states).map(([value, label]) => h("option", { key: value, value }, label))), h("select", { "aria-label": "\u975E\u8BC9\u6848\u4EF6\u8303\u56F4", value: caseId, onChange: (e) => setCaseId(e.target.value), style: control }, h("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6\u53CA\u672A\u5173\u8054"), h("option", { value: "__none__" }, "\u672A\u5173\u8054\u6848\u4EF6"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title)))),
      visible.length ? h("table", { "aria-label": "\u975E\u8BC9\u9879\u76EE\u8868", style: { width: "100%", borderCollapse: "collapse", marginTop: 16 } }, h("thead", null, h("tr", null, ["\u9879\u76EE / \u5BF9\u8C61", "\u7C7B\u522B / \u72B6\u6001", "\u627F\u529E\u4EBA / \u671F\u95F4"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, visible.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.title, () => run(() => open(row.id)), busy), h("p", null, row.party_name)), h("td", { style: leadCell }, kinds[row.kind], h("p", { className: "nonlit-muted" }, states[row.status])), h("td", { style: leadCell }, row.owner || "\u672A\u767B\u8BB0", h("p", { className: "nonlit-muted" }, (row.started_on || "\u672A\u767B\u8BB0") + " \u81F3 " + (row.ended_on || "\u672A\u767B\u8BB0"))))))) : h("p", { className: "nonlit-muted", style: { marginTop: 24 } }, "\u5F53\u524D\u8303\u56F4\u8FD8\u6CA1\u6709\u975E\u8BC9\u9879\u76EE\uFF0C\u53EF\u70B9\u51FB\u201C\u65B0\u5EFA\u975E\u8BC9\u9879\u76EE\u201D\u767B\u8BB0\u3002")
    )
  );
}
function ContractReviewApplication({ projectId }) {
  const [jobs, setJobs] = useState([]), [value, setValue] = useState(null), [form, setForm] = useState(null), [picked, setPicked] = useState([]), [author, setAuthor] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const states = { draft: "\u5C1A\u672A\u5F00\u59CB", running: "\u5BA1\u67E5\u4E2D", partial: "\u90E8\u5206\u5B8C\u6210", completed: "\u5DF2\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88" }, phases = { segment: "\u5206\u6BB5\u521D\u5BA1", independent: "\u72EC\u7ACB\u590D\u6838", cross: "\u8DE8\u6BB5\u8054\u52A8" };
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const list = async () => setJobs((await api("/nonlit/reviews?project_id=" + encodeURIComponent(projectId))).reviews);
  const show = (result) => {
    setValue(result);
    setPicked(result.review.selected_ids);
  };
  const open = async (id) => {
    setValue(null);
    setForm(null);
    show(await api("/nonlit/reviews/item?id=" + encodeURIComponent(id)));
  };
  useEffect(() => {
    run(list);
  }, [projectId]);
  useEffect(() => {
    if (value?.review.status !== "running") return;
    let active = true;
    const timer = setInterval(() => api("/nonlit/reviews/item?id=" + encodeURIComponent(value.review.id)).then((result) => {
      if (active) {
        setValue(result);
        if (result.review.status !== "running") list();
      }
    }).catch((e) => {
      if (active) setError(e.message);
    }), 750);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [value?.review.id, value?.review.status]);
  const create = () => run(async () => {
    show(await api("/nonlit/reviews/create", { project_id: projectId, ...form }));
    setForm(null);
    await list();
    setNotice("\u5BA1\u67E5\u4EFB\u52A1\u5DF2\u4FDD\u5B58\uFF0C\u539F\u6587\u4FDD\u6301\u72EC\u7ACB\u526F\u672C\uFF1B\u70B9\u51FB\u201C\u5F00\u59CB\u5BA1\u67E5\u201D\u8FD0\u884C\u3002");
  });
  const start = () => run(async () => {
    show(await api("/nonlit/reviews/start", { id: value.review.id, expectedRevision: value.review.revision }));
    await list();
    setNotice("\u5BA1\u67E5\u5DF2\u5F00\u59CB\uFF0C\u53EF\u968F\u65F6\u53D6\u6D88\uFF1B\u5DF2\u53D6\u5F97\u610F\u89C1\u4F1A\u4FDD\u7559\u3002");
  });
  const cancel = () => run(async () => {
    const result = await api("/nonlit/reviews/cancel", { id: value.review.id });
    show(result);
    await list();
    setNotice(result.partial?.interrupt || "\u5BA1\u67E5\u5DF2\u53D6\u6D88\uFF0C\u5DF2\u53D6\u5F97\u610F\u89C1\u4FDD\u7559\uFF0C\u53EF\u91CD\u8BD5\u5269\u4F59\u73AF\u8282\u3002");
  });
  const select = async () => {
    const result = await api("/nonlit/reviews/select", { id: value.review.id, expectedRevision: value.review.revision, ids: picked });
    show(result);
    return result;
  };
  const download = () => run(async () => {
    const selected = await select(), result = await api("/nonlit/reviews/export", { id: selected.review.id, expectedRevision: selected.review.revision, author });
    show(result);
    const bytes = Uint8Array.from(atob(result.export.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })), link = document.createElement("a");
    link.href = url;
    link.download = result.export.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    setNotice(`\u6240\u9009${result.export.applied_ids.length}\u6761\u4FEE\u8BA2\u5DF2\u5BFC\u51FA\uFF1A${result.export.path}\u3002\u539F\u6587\u672A\u6539\u3002`);
  });
  return h(
    "section",
    { "data-contract-review": true, style: { borderTop: "1px solid var(--ds-border)", paddingTop: 20, marginTop: 28 } },
    h("div", { className: "nonlit-actions", style: { justifyContent: "space-between" } }, h("h2", null, "\u5408\u540C\u5BA1\u67E5"), button("\u65B0\u5EFA\u5408\u540C\u5BA1\u67E5", () => {
      setForm({ title: "", stance: "", text: "" });
      setValue(null);
      setError("");
      setNotice("");
    }, busy)),
    h("p", { className: "nonlit-muted" }, "\u5168\u6587\u5206\u6BB5\u521D\u5BA1\u3001\u72EC\u7ACB\u590D\u6838\u53CA\u8DE8\u6BB5\u8054\u52A8\u540E\uFF0C\u9010\u6761\u9009\u62E9\u4FEE\u6539\u3002\u610F\u89C1\u4E2D\u7684\u6CD5\u5F8B\u4F9D\u636E\u4ECD\u9700\u4E13\u4E1A\u6838\u9A8C\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    form ? h(
      "form",
      { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        create();
      } },
      h("div", { className: "nonlit-fields" }, h("label", null, "\u5BA1\u67E5\u6807\u9898", h("input", { "aria-label": "\u5BA1\u67E5\u6807\u9898", required: true, value: form.title, onChange: (e) => setForm({ ...form, title: e.target.value }) })), h("label", null, "\u5BA1\u67E5\u7ACB\u573A", h("input", { "aria-label": "\u5BA1\u67E5\u7ACB\u573A", placeholder: "\u4F8B\u5982\uFF1A\u670D\u52A1\u63A5\u53D7\u65B9\uFF1B\u5173\u6CE8\u4ED8\u6B3E\u3001\u9A8C\u6536\u4E0E\u8D23\u4EFB", required: true, value: form.stance, onChange: (e) => setForm({ ...form, stance: e.target.value }) }))),
      h("label", null, "\u8BFB\u53D6UTF-8\u5408\u540C\u6587\u672C", h("input", { "aria-label": "\u8BFB\u53D6UTF-8\u5408\u540C\u6587\u672C", type: "file", accept: ".txt,.md", onChange: (e) => {
        const file = e.target.files?.[0];
        if (file) run(async () => {
          const text = await file.text();
          if (text.length > 5e5) throw Error("\u5408\u540C\u8D85\u8FC7500000\u5B57\u7B26\uFF0C\u8BF7\u6309\u72EC\u7ACB\u5408\u540C\u5904\u7406\uFF0C\u4E0D\u80FD\u622A\u65AD");
          setForm((current) => ({ ...current, text }));
        });
      } })),
      h("label", null, "\u5408\u540C\u5168\u6587", h("textarea", { "aria-label": "\u5408\u540C\u5168\u6587", required: true, rows: 14, value: form.text, onChange: (e) => setForm({ ...form, text: e.target.value }) })),
      h("p", { className: "nonlit-muted" }, `${form.text.length}\u5B57\u7B26\u3002\u5BFC\u51FA\u4E3A\u6587\u672C\u5408\u540C\u7684Word\u4FEE\u8BA2\u526F\u672C\uFF1B\u4FDD\u7559\u6362\u884C\uFF0C\u4E0D\u7EE7\u627F\u6765\u6E90Word\u7684\u7248\u5F0F\u3002\u539F\u59CB\u6587\u4EF6\u53EA\u8BFB\u3002`),
      h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u5BA1\u67E5\u4EFB\u52A1"), button("\u53D6\u6D88\u5BA1\u67E5\u8349\u7A3F", () => {
        setForm(null);
        setNotice("\u8349\u7A3F\u5DF2\u53D6\u6D88\uFF0C\u672A\u521B\u5EFA\u5BA1\u67E5\u4EFB\u52A1");
      }, busy))
    ) : value ? h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, button("\u8FD4\u56DE\u5BA1\u67E5\u5217\u8868", () => {
        setValue(null);
        setError("");
        list();
      }, busy), h("strong", null, value.review.title), h("span", { "aria-label": "\u5408\u540C\u5BA1\u67E5\u72B6\u6001" }, states[value.review.status]), value.review.status === "running" ? button("\u53D6\u6D88\u6B63\u5728\u8FDB\u884C\u7684\u5BA1\u67E5", cancel, busy) : value.review.status !== "completed" && button(value.review.status === "draft" ? "\u5F00\u59CB\u5BA1\u67E5" : "\u91CD\u8BD5\u672A\u5B8C\u6210\u5BA1\u67E5", start, busy, { style: primaryControl })),
      value.review.error && h("p", { style: { color: color.danger } }, value.review.error),
      h("p", { className: "nonlit-muted" }, `${value.review.original_text.length}\u5B57\u7B26 \xB7 ${value.steps.filter((step) => step.status === "completed").length}/${value.steps.length}\u4E2A\u5BA1\u67E5\u73AF\u8282\u5B8C\u6210 \xB7 ${value.issues.length}\u6761\u5DF2\u53D6\u5F97\u610F\u89C1`),
      h("details", null, h("summary", null, "\u67E5\u770B\u5BA1\u67E5\u539F\u6587"), h("pre", { style: { whiteSpace: "pre-wrap", font: "inherit", maxHeight: 320, overflow: "auto" } }, value.review.original_text)),
      h("ul", { "aria-label": "\u5408\u540C\u5BA1\u67E5\u73AF\u8282", style: { paddingLeft: 20 } }, value.steps.map((step) => h("li", { key: step.id }, `${phases[step.phase]}${step.phase === "cross" ? "" : " \u7B2C" + (step.part_no + 1) + "\u6BB5"}\uFF1A${{ queued: "\u7B49\u5F85", running: "\u8FDB\u884C\u4E2D", completed: "\u5DF2\u5B8C\u6210", failed: "\u5931\u8D25", cancelled: "\u5DF2\u53D6\u6D88" }[step.status]}`, step.error && h("span", { style: { color: color.danger } }, "\uFF1B" + step.error)))),
      value.issues.length ? h(
        "div",
        null,
        value.issues.map((issue, index) => h(
          "article",
          { key: issue.id, "data-review-issue-id": issue.id, style: { padding: "16px 0", borderTop: "1px solid var(--ds-border)" } },
          h("label", { style: { display: "flex", gap: 8, alignItems: "center" } }, h("input", { type: "checkbox", "aria-label": "\u9009\u7528\u4FEE\u6539 " + (index + 1), disabled: busy || value.review.status === "running", checked: picked.includes(issue.id), onChange: (e) => setPicked(e.target.checked ? [...picked, issue.id] : picked.filter((id) => id !== issue.id)) }), h("strong", null, `${index + 1}. ${phases[issue.source.phase]}${issue.source.phase === "cross" ? "" : " \xB7 \u7B2C" + (issue.source.part + 1) + "\u6BB5"}`)),
          h("p", null, "\u539F\u6587\uFF1A", h("q", null, issue.quote)),
          h("p", null, "\u5EFA\u8BAE\u6539\u4E3A\uFF1A", issue.replacement || "\uFF08\u5220\u9664\u6240\u5F15\u539F\u6587\uFF09"),
          h("p", null, issue.reason),
          h("p", { className: "nonlit-muted" }, "\u4F9D\u636E\u5F85\u6838\uFF1A" + (issue.sources.join("\uFF1B") || "\u672A\u63D0\u4F9B\u6CD5\u5F8B\u4F9D\u636E\uFF0C\u4E0D\u636E\u6B64\u786E\u8BA4\u6CD5\u5F8B\u7ED3\u8BBA")),
          h("details", null, h("summary", null, "\u67E5\u770B\u610F\u89C1\u6765\u6E90\u4E0E\u8054\u52A8"), h("p", null, `\u539F\u6587\u5B57\u7B26 ${issue.start}\u2013${issue.end} \xB7 \u610F\u89C1 ${issue.id}`), h("p", null, `\u6A21\u578B\u4F1A\u8BDD ${issue.source.threadId} / \u56DE\u5408 ${issue.source.turnId}`), issue.links.length ? h("p", null, "\u5173\u8054\u610F\u89C1\uFF1A" + issue.links.join("\uFF1B")) : h("p", null, "\u672A\u5173\u8054\u5176\u4ED6\u610F\u89C1"))
        )),
        h("div", { className: "nonlit-form", style: { marginTop: 20 } }, h("p", { className: "nonlit-muted" }, "\u76F8\u4E92\u91CD\u53E0\u7684\u5EFA\u8BAE\u9700\u6BD4\u8F83\u540E\u53EA\u9009\u4E00\u6761\u3002\u4EC5\u5C06\u5F53\u524D\u52FE\u9009\u9879\u5199\u6210Word\u63D2\u5165/\u5220\u9664\u4FEE\u8BA2\u3002"), h("div", { className: "nonlit-actions" }, button("\u4FDD\u5B58\u6240\u9009\u4FEE\u8BA2", () => run(async () => {
          await select();
          setNotice("\u6240\u9009\u4FEE\u8BA2\u5DF2\u4FDD\u5B58");
        }), busy || value.review.status === "running"), h("label", null, "\u4FEE\u8BA2\u7F72\u540D", h("input", { "aria-label": "\u4FEE\u8BA2\u7F72\u540D", value: author, onChange: (e) => setAuthor(e.target.value) })), button("\u5BFC\u51FA\u6240\u9009Word\u4FEE\u8BA2", download, busy || value.review.status === "running" || !author.trim(), { style: { ...primaryControl, opacity: busy || value.review.status === "running" || !author.trim() ? 0.55 : 1 } }))),
        value.review.last_export.path && h("p", { "aria-label": "\u4E0A\u6B21\u5408\u540C\u4FEE\u8BA2\u5BFC\u51FA" }, "\u4E0A\u6B21\u5BFC\u51FA\uFF1A" + value.review.last_export.path)
      ) : h("p", { className: "nonlit-muted" }, value.review.status === "completed" ? "\u672C\u8F6E\u5BA1\u67E5\u672A\u63D0\u51FA\u4FEE\u6539\u610F\u89C1\uFF0C\u4ECD\u9700\u4EBA\u5DE5\u6838\u5BF9\u5408\u540C\u3002" : "\u5C1A\u672A\u53D6\u5F97\u6709\u6548\u610F\u89C1\uFF0C\u5931\u8D25\u6216\u53D6\u6D88\u4E0D\u4F1A\u8BB0\u4F5C\u5BA1\u67E5\u901A\u8FC7\u3002")
    ) : jobs.length ? h("ul", { "aria-label": "\u5408\u540C\u5BA1\u67E5\u4EFB\u52A1", style: { listStyle: "none", padding: 0 } }, jobs.map((job) => h("li", { key: job.id, style: { borderBottom: "1px solid var(--ds-border)", padding: "10px 0" } }, button(job.title, () => run(() => open(job.id)), busy), h("span", { className: "nonlit-muted", style: { marginLeft: 12 } }, states[job.status])))) : h("p", { className: "nonlit-muted" }, "\u8FD8\u6CA1\u6709\u5408\u540C\u5BA1\u67E5\u4EFB\u52A1\uFF0C\u70B9\u51FB\u201C\u65B0\u5EFA\u5408\u540C\u5BA1\u67E5\u201D\u8BFB\u53D6\u6216\u7C98\u8D34\u5168\u6587\u3002")
  );
}
function ConflictFindings({ check }) {
  const [facts, setFacts] = useState(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const roleNames = { CLIENT: "\u59D4\u6258\u65B9", OPPOSING_PARTY: "\u5BF9\u65B9", THIRD_PARTY: "\u7B2C\u4E09\u4EBA", CO_LITIGANT: "\u5171\u540C\u8BC9\u8BBC\u4EBA", AGENT: "\u4EE3\u7406\u4EBA", WITNESS: "\u8BC1\u4EBA", OTHER: "\u5176\u4ED6\u5F53\u4E8B\u4EBA" }, hits = check.hitDetail?.hits || [], groups = { direct: "\u76F4\u63A5\u98CE\u9669\u7EBF\u7D22", historical: "\u5386\u53F2\u5173\u8054", unknown: "\u8EAB\u4EFD\u6216\u5173\u7CFB\u5F85\u6838" }, severity = { LOW: "\u4E00\u822C\u63D0\u793A", MEDIUM: "\u9700\u6838\u5B9E", HIGH: "\u9AD8\u98CE\u9669", BLOCKING: "\u91CD\u70B9\u89C4\u907F" };
  const basis = { registered_client_id: "\u5DF2\u767B\u8BB0\u540C\u4E00\u4E3B\u4F53ID", identifier_text: "\u767B\u8BB0\u8BC6\u522B\u7801\u6587\u5B57\u4E00\u81F4", different_identifier_text: "\u767B\u8BB0\u8BC6\u522B\u7801\u6587\u5B57\u4E0D\u540C", different_document_types: "\u8BC1\u4EF6\u7C7B\u578B\u4E0D\u540C\uFF0C\u9700\u590D\u6838", name_only: "\u4EC5\u540D\u79F0\u5339\u914D\uFF0C\u8EAB\u4EFD\u672A\u6838" };
  const inspect = async (hit) => {
    setBusy(true);
    setError("");
    setFacts(null);
    try {
      if (hit.caseId) {
        const value = await api("/workbench/case?id=" + encodeURIComponent(hit.caseId));
        setFacts({ kind: "\u6848\u4EF6", title: value.case.title, identity: value.case.id, description: [value.case.caseNo, value.case.party, value.case.case_status].filter(Boolean).join(" \xB7 "), parties: value.parties.map((row) => row.name + "\uFF08" + row.role + "\uFF09").join("\uFF1B") });
      } else {
        const value = await api("/clients/profile?id=" + encodeURIComponent(hit.clientId));
        setFacts({ kind: "\u6863\u6848", title: value.client.name, identity: value.client.id, description: [value.client.profile.idType, value.client.profile.idNumber, value.client.profile.creditCode, value.client.profile.phone].filter(Boolean).join(" \xB7 ") });
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return h(
    "div",
    { "data-conflict-findings": true, style: { margin: "16px 0" } },
    h("p", { className: "client-muted" }, "\u4EE5\u4E0B\u4E3A\u672C\u6B21\u68C0\u7D22\u65F6\u7684\u767B\u8BB0\u5FEB\u7167\uFF0C\u6765\u6E90\u8D44\u6599\u6309\u5F53\u524D\u5E93\u53EA\u8BFB\u6838\u5BF9\u3002\u59D3\u540D\u6216\u8BC6\u522B\u7801\u5339\u914D\u4E0D\u4EE3\u66FF\u8EAB\u4EFD\u6838\u9A8C\u53CA\u5229\u76CA\u51B2\u7A81\u7684\u4E13\u4E1A\u5224\u65AD\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    hits.length ? Object.entries(groups).map(([key, label]) => {
      const rows = hits.filter((hit) => (hit.classification || "unknown") === key);
      return rows.length ? h("section", { key, "aria-label": label, style: { marginTop: 18 } }, h("h3", null, `${label}\uFF08${rows.length}\uFF09`), rows.map((hit, index) => h("article", { key: (hit.sourceId || hit.name) + index, "data-conflict-source-id": hit.sourceId || "", style: { padding: "12px 0", borderTop: "1px solid var(--ds-border)" } }, h("strong", null, hit.name), h("span", null, " \xB7 " + (severity[hit.severity] || hit.severity) + " \xB7 " + (hit.source === "client_roster" ? "\u540D\u518C\u5173\u7CFB\u672A\u6838" : roleNames[hit.storedRole] || hit.storedRole || "\u8EAB\u4EFD\u672A\u767B\u8BB0")), h("p", null, hit.reason), h("p", { className: "client-muted" }, basis[hit.identity?.basis] || "\u4EC5\u540D\u79F0\u5339\u914D\uFF0C\u8EAB\u4EFD\u672A\u6838"), h("p", { className: "client-muted" }, hit.caseTitle ? hit.caseTitle + " \xB7 " + hit.caseId : hit.clientId ? "\u4E3B\u4F53ID\uFF1A" + hit.clientId : hit.caseId ? "\u6765\u6E90\u6848\u4EF6\uFF1A" + hit.caseId : "\u6765\u6E90\u4E3A\u540D\u518C\u540D\u79F0\uFF0C\u672A\u5173\u8054\u7A33\u5B9A\u4E3B\u4F53ID"), (hit.caseId || hit.clientId) && button("\u67E5\u770B\u6765\u6E90\u8D44\u6599", () => inspect(hit), busy, { "aria-label": "\u67E5\u770B\u6765\u6E90\u8D44\u6599 " + (hit.sourceId || index) })))) : null;
    }) : h("p", { "aria-label": "\u51B2\u7A81\u68C0\u7D22\u672A\u547D\u4E2D" }, "\u672A\u547D\u4E2D\u5DF2\u767B\u8BB0\u7684\u51B2\u7A81\u7EBF\u7D22\uFF1B\u4E0D\u7B49\u540C\u4E8E\u6CD5\u5F8B\u4E0A\u4E0D\u5B58\u5728\u51B2\u7A81\u3002"),
    facts && h("aside", { "aria-label": "\u51B2\u7A81\u6765\u6E90\u8D44\u6599", style: { padding: 14, border: "1px solid var(--ds-border)", marginTop: 12 } }, h("div", { className: "client-actions" }, h("strong", null, facts.kind + "\uFF1A" + facts.title), button("\u5173\u95ED\u6765\u6E90\u8D44\u6599", () => setFacts(null))), h("p", { className: "client-muted" }, facts.identity), h("p", null, facts.description), facts.parties && h("p", null, facts.parties))
  );
}
function ConflictApplication({ initialClientId, initialCheckId, onBack, roles }) {
  const [query, setQuery] = useState({ queryName: "", idNumber: "", idType: "", clientId: initialClientId || "", queryRole: "OPPOSING_PARTY" }), [selected, setSelected] = useState(null), [records, setRecords] = useState([]), [page, setPage] = useState(1), [total, setTotal] = useState(0), [filter, setFilter] = useState(""), [word, setWord] = useState("");
  const [review, setReview] = useState({ conclusion: "NEED_INFO", note: "", reviewer: "" }), [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const show = (check) => {
    const source = check.hitDetail?.query;
    setQuery({ queryName: source?.name || check.queryName, idNumber: source?.idNumber || "", idType: source?.idType || "", clientId: source?.clientId || "", queryRole: source?.role || check.hitDetail?.queryRole || "OPPOSING_PARTY" });
    setSelected(check);
    setReview({ conclusion: "NEED_INFO", note: "", reviewer: "", ...check.hitDetail?.review });
    setEditing(false);
  };
  const refresh = async () => {
    const result = await api("/conflicts/records?" + new URLSearchParams({ q: word, classification: filter, page: String(page) }));
    setRecords(result.records);
    setTotal(result.total);
  };
  useEffect(() => {
    run(async () => {
      if (initialClientId) {
        const value = (await api("/clients/profile?id=" + encodeURIComponent(initialClientId))).client;
        setQuery((current) => ({ ...current, queryName: value.name, clientId: value.id }));
      }
      if (initialCheckId) show((await api("/conflicts/item?id=" + encodeURIComponent(initialCheckId))).check);
    });
  }, [initialClientId, initialCheckId]);
  useEffect(() => {
    let active = true;
    api("/conflicts/records?" + new URLSearchParams({ q: word, classification: filter, page: String(page) })).then((result) => {
      if (active) {
        setRecords(result.records);
        setTotal(result.total);
      }
    }).catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [word, filter, page]);
  const search = () => run(async () => {
    show((await api("/conflicts", { ...query, detailed: true })).check);
    await refresh();
    setNotice("\u51B2\u7A81\u68C0\u7D22\u5DF2\u4FDD\u5B58\uFF0C\u8BF7\u6838\u5BF9\u547D\u4E2D\u6765\u6E90\u5E76\u8BB0\u5F55\u4E13\u4E1A\u5224\u65AD\u3002");
  });
  const save = () => run(async () => {
    show(await api("/conflicts/resolve", { id: selected.id, ...review, expectedRevision: selected.hitDetail?.revision || 1 }));
    await refresh();
    setNotice("\u4E13\u4E1A\u5904\u7F6E\u5DF2\u4FDD\u5B58\uFF1B\u540E\u7EED\u6536\u6848\u4ECD\u6309\u5F53\u65F6\u8D44\u6599\u91CD\u65B0\u68C0\u67E5\u3002");
  });
  const conclusions = { NEED_INFO: "\u8D44\u6599\u4E0D\u8DB3\uFF0C\u7EE7\u7EED\u6838\u5B9E", SAME_SUBJECT: "\u5224\u65AD\u4E3A\u540C\u4E00\u4E3B\u4F53\uFF0C\u9700\u5904\u7406\u98CE\u9669", DIFFERENT: "\u5224\u65AD\u4E3A\u4E0D\u540C\u4E3B\u4F53\uFF0C\u8BB0\u5F55\u4F9D\u636E" };
  return h(
    "div",
    { "data-conflict-workbench": true },
    h("div", { className: "client-actions" }, button("\u8FD4\u56DE\u5F53\u4E8B\u4EBA\u6863\u6848", onBack, busy), h("h2", null, "\u51B2\u7A81\u68C0\u7D22")),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    h("form", { onSubmit: (e) => {
      e.preventDefault();
      search();
    }, style: { maxWidth: 1100 } }, h("div", { className: "client-fields" }, h("label", null, "\u62DF\u68C0\u7D22\u4E3B\u4F53\u540D\u79F0", h("input", { "aria-label": "\u62DF\u68C0\u7D22\u4E3B\u4F53\u540D\u79F0", readOnly: !!query.clientId, value: query.queryName, onChange: (e) => setQuery({ ...query, queryName: e.target.value }) })), h("label", null, "\u62DF\u6536\u6848\u4E2D\u7684\u8EAB\u4EFD", h("select", { "aria-label": "\u62DF\u6536\u6848\u4E2D\u7684\u8EAB\u4EFD", value: query.queryRole, onChange: (e) => setQuery({ ...query, queryRole: e.target.value }) }, Object.entries(roles).map(([value, label]) => h("option", { key: value, value }, label)))), !query.clientId && h("label", null, "\u68C0\u7D22\u8BC1\u4EF6\u7C7B\u578B", h("input", { "aria-label": "\u68C0\u7D22\u8BC1\u4EF6\u7C7B\u578B", value: query.idType, onChange: (e) => setQuery({ ...query, idType: e.target.value }) })), !query.clientId && h("label", null, "\u68C0\u7D22\u8BC6\u522B\u7801", h("input", { "aria-label": "\u68C0\u7D22\u8BC6\u522B\u7801", value: query.idNumber, onChange: (e) => setQuery({ ...query, idNumber: e.target.value }) }))), query.clientId && h("p", { className: "client-muted" }, "\u6309\u9009\u4E2D\u4E3B\u4F53ID\u8BFB\u53D6\u5F53\u524D\u6863\u6848\u8BC6\u522B\u4FE1\u606F\uFF1A" + query.clientId), h("div", { className: "client-actions", style: { marginTop: 12 } }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u8FD0\u884C\u51B2\u7A81\u68C0\u7D22"), query.clientId && button("\u6539\u4E3A\u624B\u586B\u4E3B\u4F53", () => setQuery({ ...query, clientId: "", idNumber: "", idType: "" }), busy))),
    selected && h(
      "section",
      { "aria-label": "\u5DF2\u4FDD\u5B58\u51B2\u7A81\u68C0\u7D22", style: { borderTop: "1px solid var(--ds-border)", marginTop: 20 } },
      h("h2", null, selected.queryName || "\u8BC6\u522B\u7801\u68C0\u7D22"),
      h("p", { className: "client-muted" }, selected.id + " \xB7 " + new Date(selected.createdAt).toLocaleString() + " \xB7 " + (selected.status === "resolved" ? "\u5DF2\u8BB0\u5F55\u5904\u7F6E" : "\u5F85\u6838\u5BF9")),
      h(ConflictFindings, { check: selected, key: selected.id }),
      selected.hitDetail?.review && !editing && h("div", { "aria-label": "\u5DF2\u4FDD\u5B58\u4E13\u4E1A\u5904\u7F6E" }, h("h3", null, conclusions[selected.hitDetail.review.conclusion]), h("p", null, selected.hitDetail.review.note), h("p", { className: "client-muted" }, "\u5BA1\u9605\u7F72\u540D\uFF1A" + selected.hitDetail.review.reviewer)),
      !editing ? button("\u8BB0\u5F55\u4E13\u4E1A\u5904\u7F6E", () => setEditing(true), busy) : h("form", { onSubmit: (e) => {
        e.preventDefault();
        save();
      }, style: { maxWidth: 980 } }, h("div", { className: "client-fields" }, h("label", null, "\u4E13\u4E1A\u5224\u65AD\u7ED3\u8BBA", h("select", { "aria-label": "\u4E13\u4E1A\u5224\u65AD\u7ED3\u8BBA", value: review.conclusion, onChange: (e) => setReview({ ...review, conclusion: e.target.value }) }, Object.entries(conclusions).map(([value, label]) => h("option", { key: value, value }, label)))), h("label", null, "\u51B2\u7A81\u5BA1\u9605\u7F72\u540D", h("input", { "aria-label": "\u51B2\u7A81\u5BA1\u9605\u7F72\u540D", required: true, value: review.reviewer, onChange: (e) => setReview({ ...review, reviewer: e.target.value }) })), h("label", null, "\u4E13\u4E1A\u5224\u65AD\u7406\u7531", h("textarea", { "aria-label": "\u4E13\u4E1A\u5224\u65AD\u7406\u7531", required: true, rows: 4, value: review.note, onChange: (e) => setReview({ ...review, note: e.target.value }) }))), h("p", { className: "client-muted" }, "\u586B\u5199\u672C\u6B21\u6838\u5BF9\u7684\u4E8B\u5B9E\u4E0E\u8BC1\u636E\u3002\u8D44\u6599\u4E0D\u8DB3\u4FDD\u7559\u5F85\u6838\uFF1B\u5904\u7F6E\u8BB0\u5F55\u4E0D\u4F1A\u66FF\u4EE3\u540E\u7EED\u6536\u6848\u7684\u5F53\u573A\u590D\u6838\u3002"), h("div", { className: "client-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u4E13\u4E1A\u5904\u7F6E"), button("\u53D6\u6D88\u4E13\u4E1A\u5904\u7F6E", () => {
        setEditing(false);
        setReview({ conclusion: "NEED_INFO", note: "", reviewer: "", ...selected.hitDetail?.review });
        setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u5904\u7F6E\u672A\u4FDD\u5B58");
      }, busy)))
    ),
    h("section", { style: { borderTop: "1px solid var(--ds-border)", marginTop: 28, paddingTop: 16 } }, h("h2", null, "\u5386\u53F2\u68C0\u7D22\u4E0E\u5904\u7F6E"), h("div", { className: "client-actions" }, h("input", { "aria-label": "\u641C\u7D22\u51B2\u7A81\u8BB0\u5F55", placeholder: "\u4E3B\u4F53\u3001\u8BC6\u522B\u7801\u6216\u5904\u7F6E\u7406\u7531", value: word, onChange: (e) => {
      setWord(e.target.value);
      setPage(1);
    }, style: control }), h("select", { "aria-label": "\u7B5B\u9009\u51B2\u7A81\u7EBF\u7D22\u5206\u7C7B", value: filter, onChange: (e) => {
      setFilter(e.target.value);
      setPage(1);
    }, style: control }, h("option", { value: "" }, "\u5168\u90E8\u5206\u7C7B"), h("option", { value: "direct" }, "\u76F4\u63A5\u98CE\u9669\u7EBF\u7D22"), h("option", { value: "historical" }, "\u5386\u53F2\u5173\u8054"), h("option", { value: "unknown" }, "\u8EAB\u4EFD\u6216\u5173\u7CFB\u5F85\u6838"))), records.length ? h("ul", { style: { listStyle: "none", padding: 0 } }, records.map((row) => h("li", { key: row.id, style: { padding: "10px 0", borderBottom: "1px solid var(--ds-border)" } }, button((row.queryName || "\u8BC6\u522B\u7801\u68C0\u7D22") + " \xB7 " + row.id, () => run(async () => show((await api("/conflicts/item?id=" + encodeURIComponent(row.id))).check)), busy), h("span", { className: "client-muted" }, " \xB7 " + (row.status === "resolved" ? "\u5DF2\u8BB0\u5F55\u5904\u7F6E" : "\u5F85\u6838\u5BF9"))))) : h("p", { className: "client-muted" }, "\u5F53\u524D\u8303\u56F4\u8FD8\u6CA1\u6709\u68C0\u7D22\u8BB0\u5F55\u3002"), h("div", { className: "client-actions" }, button("\u4E0A\u4E00\u9875\u51B2\u7A81\u8BB0\u5F55", () => setPage(page - 1), busy || page <= 1), h("span", null, `\u7B2C${page}\u9875 \xB7 \u5171${total}\u6B21\u68C0\u7D22`), button("\u4E0B\u4E00\u9875\u51B2\u7A81\u8BB0\u5F55", () => setPage(page + 1), busy || page * 50 >= total)))
  );
}
function ContactApplication({ navigationTarget, onNavigateApplication } = {}) {
  const [meta, setMeta] = useState({ fields: [], roles: {} }), [rows, setRows] = useState([]), [total, setTotal] = useState(0), [page, setPage] = useState(1), [cases, setCases] = useState([]);
  const [selected, setSelected] = useState(null), [form, setForm] = useState(null), [link, setLink] = useState(null), [deleting, setDeleting] = useState(false);
  const [query, setQuery] = useState(""), [category, setCategory] = useState(""), [entity, setEntity] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false), [conflictId, setConflictId] = useState("");
  const filters = () => new URLSearchParams({ q: query, category, entityType: entity });
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    const result = await api("/clients/profiles?" + filters() + "&page=" + page);
    setRows(result.records);
    setTotal(result.total);
  };
  const open = async (id) => {
    setSelected(null);
    setForm(null);
    setLink(null);
    setDeleting(false);
    setSelected(await api("/clients/profile?id=" + encodeURIComponent(id)));
  };
  useEffect(() => {
    run(async () => {
      const [a, b] = await Promise.all([api("/clients/meta"), api("/workbench/cases")]);
      setMeta(a);
      setCases(b.cases);
    });
  }, []);
  useEffect(() => {
    let active = true;
    api("/clients/profiles?" + filters() + "&page=" + page).then((result) => {
      if (active) {
        setRows(result.records);
        setTotal(result.total);
      }
    }).catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [query, category, entity, page]);
  useEffect(() => {
    const id = navigationTarget?.sourceId;
    if (id?.startsWith("conflict_")) {
      setConflictId(id);
      setConflict(true);
    } else if (id) run(() => {
      setConflict(false);
      return open(id);
    });
  }, [navigationTarget]);
  const edit = (row) => {
    setConflict(false);
    setForm({ name: "", contact: "", note: "", ...row, profile: Object.fromEntries(meta.fields.map((field) => [field.key, row?.profile?.[field.key] ?? (field.options ? "unknown" : "")])) });
    setLink(null);
    setDeleting(false);
    setError("");
    setNotice("");
  };
  const save = () => run(async () => {
    const result = await api(form.id ? "/clients/update" : "/clients", { ...form, ...form.id ? { expectedRevision: form.revision } : {} });
    await refresh();
    await open(result.id);
    setNotice("\u5F53\u4E8B\u4EBA\u6863\u6848\u5DF2\u4FDD\u5B58");
  });
  const navigate = (key, target) => {
    if (!onNavigateApplication?.(key, target)) setError("\u6765\u6E90\u5165\u53E3\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5237\u65B0\u5E94\u7528\u5165\u53E3\u540E\u91CD\u8BD5");
  };
  const exportRows = (format) => run(async () => {
    const result = await api("/clients/export?" + filters() + "&format=" + format), bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: result.contentType })), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = result.filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    setNotice(`\u5DF2\u5BFC\u51FA\u5F53\u524D\u7B5B\u9009\u8303\u56F4\u5168\u90E8${result.count}\u4EFD\u6863\u6848\uFF0C\u5305\u542B\u4E3B\u4F53ID\u3002`);
  });
  const historyNames = { lead: "\u6F5C\u5728\u7EBF\u7D22", prospect: "\u610F\u5411\u6C9F\u901A", converted: "\u5DF2\u59D4\u6258", lost: "\u5DF2\u6D41\u5931", open: "\u529E\u7406\u4E2D", closed: "\u5DF2\u7ED3\u675F", active: "\u529E\u7406\u4E2D", archived: "\u5DF2\u5F52\u6863" };
  const profileLabel = (key, value) => {
    const field = meta.fields.find((field2) => field2.key === key);
    return field?.options?.[value] || value || "\u672A\u767B\u8BB0";
  };
  return h(
    "section",
    { "data-client-profiles": true, style: { padding: 24, height: "100%", overflow: "auto", color: color.text, background: color.background, fontSize: 13 } },
    h("style", null, ".client-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(225px,1fr));gap:12px}.client-fields label{display:grid;gap:6px}.client-fields input,.client-fields textarea,.client-fields select{box-sizing:border-box;font:inherit;color:var(--ds-text);background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px;width:100%}.client-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.client-muted{color:var(--ds-text-muted)}"),
    h("header", { className: "client-actions", style: { justifyContent: "space-between", marginBottom: 20 } }, h("div", null, h("h1", { style: { fontSize: 22, margin: 0 } }, "\u5F53\u4E8B\u4EBA"), h("p", { className: "client-muted" }, "\u6863\u6848\u3001\u6848\u4EF6\u8EAB\u4EFD\u4E0E\u5386\u53F2\u5F80\u6765")), h("div", { className: "client-actions" }, button("\u51B2\u7A81\u68C0\u7D22", () => {
      setConflictId("");
      setConflict(true);
      setError("");
      setNotice("");
    }, busy), button("\u65B0\u5EFA\u5F53\u4E8B\u4EBA", () => edit(), busy, { style: primaryControl }))),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    conflict ? h(ConflictApplication, { initialClientId: selected?.client.id, initialCheckId: conflictId, roles: meta.roles, onBack: () => setConflict(false) }) : form ? h("form", { onSubmit: (e) => {
      e.preventDefault();
      save();
    }, style: { maxWidth: 1100 } }, h("h2", null, form.id ? "\u7F16\u8F91\u5F53\u4E8B\u4EBA\u6863\u6848" : "\u65B0\u5EFA\u5F53\u4E8B\u4EBA\u6863\u6848"), h("div", { className: "client-fields" }, h("label", null, "\u59D3\u540D\u6216\u540D\u79F0", h("input", { "aria-label": "\u59D3\u540D\u6216\u540D\u79F0", required: true, value: form.name, onChange: (e) => setForm({ ...form, name: e.target.value }) })), ...meta.fields.map((field) => h("label", { key: field.key }, field.label, field.options ? h("select", { "aria-label": field.label, value: form.profile[field.key], onChange: (e) => setForm({ ...form, profile: { ...form.profile, [field.key]: e.target.value } }) }, Object.entries(field.options).map(([value, label]) => h("option", { key: value, value }, label))) : h("input", { "aria-label": field.label, value: form.profile[field.key], onChange: (e) => setForm({ ...form, profile: { ...form.profile, [field.key]: e.target.value } }) }))), h("label", null, "\u5176\u4ED6\u8054\u7CFB\u65B9\u5F0F", h("input", { "aria-label": "\u5176\u4ED6\u8054\u7CFB\u65B9\u5F0F", value: form.contact || "", onChange: (e) => setForm({ ...form, contact: e.target.value }) })), h("label", null, "\u5F53\u4E8B\u4EBA\u5907\u6CE8", h("textarea", { "aria-label": "\u5F53\u4E8B\u4EBA\u5907\u6CE8", rows: 3, value: form.note || "", onChange: (e) => setForm({ ...form, note: e.target.value }) }))), h("p", { className: "client-muted" }, "\u672A\u767B\u8BB0\u5B57\u6BB5\u53EF\u5982\u5B9E\u7559\u7A7A\u3002\u540C\u540D\u6863\u6848\u5206\u522B\u4FDD\u5B58\u4E3B\u4F53ID\uFF0C\u4E0D\u81EA\u52A8\u5408\u5E76\u3002\u6848\u4EF6\u8EAB\u4EFD\u5728\u5173\u8054\u65F6\u5355\u72EC\u767B\u8BB0\u3002"), h("div", { className: "client-actions", style: { marginTop: 20 } }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u5F53\u4E8B\u4EBA\u6863\u6848"), button("\u53D6\u6D88\u5F53\u4E8B\u4EBA\u7F16\u8F91", () => {
      setForm(null);
      setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u7F16\u8F91\u672A\u4FDD\u5B58");
    }, busy))) : selected ? h(
      "div",
      null,
      h("div", { className: "client-actions" }, button("\u8FD4\u56DE\u5F53\u4E8B\u4EBA\u5217\u8868", () => {
        setSelected(null);
        setLink(null);
        setDeleting(false);
      }, busy), button("\u7F16\u8F91\u5F53\u4E8B\u4EBA\u6863\u6848", () => edit(selected.client), busy), button("\u5220\u9664\u5F53\u4E8B\u4EBA\u6863\u6848", () => setDeleting(true), busy)),
      h("h2", null, selected.client.name),
      h("p", { className: "client-muted" }, "\u4E3B\u4F53ID\uFF1A" + selected.client.id),
      deleting && h("div", { role: "group", "aria-label": "\u786E\u8BA4\u5220\u9664\u5F53\u4E8B\u4EBA", style: { padding: 12, border: "1px solid var(--ds-border)", marginBottom: 16 } }, h("p", null, "\u5220\u9664\u8FD9\u4EFD\u6863\u6848\uFF1F\u4ECD\u88AB\u6848\u4EF6\u6216\u4E1A\u52A1\u8BB0\u5F55\u5F15\u7528\u65F6\u4F1A\u4FDD\u7559\u6863\u6848\u5E76\u8BF4\u660E\u539F\u56E0\u3002"), button("\u786E\u8BA4\u5220\u9664\u6B64\u6863\u6848", () => run(async () => {
        await api("/clients/delete", { id: selected.client.id });
        setSelected(null);
        setDeleting(false);
        await refresh();
        setNotice("\u5F53\u4E8B\u4EBA\u6863\u6848\u5DF2\u5220\u9664");
      }), busy), button("\u53D6\u6D88\u5220\u9664\u5F53\u4E8B\u4EBA", () => setDeleting(false), busy)),
      h("div", { className: "client-fields" }, meta.fields.map((field) => h("div", { key: field.key, style: { padding: "7px 0", borderBottom: "1px solid var(--ds-border)" } }, h("span", { className: "client-muted" }, field.label + "\uFF1A"), profileLabel(field.key, selected.client.profile[field.key]))), h("div", null, "\u5176\u4ED6\u8054\u7CFB\u65B9\u5F0F\uFF1A" + (selected.client.contact || "\u672A\u767B\u8BB0")), h("div", null, "\u5907\u6CE8\uFF1A" + (selected.client.note || "\u672A\u767B\u8BB0"))),
      h("div", { className: "client-actions", style: { marginTop: 24 } }, h("h2", null, "\u5DF2\u786E\u8BA4\u5173\u8054\u6848\u4EF6"), button("\u5173\u8054\u65E2\u6709\u6848\u4EF6", () => setLink({ caseId: "", role: "" }), busy)),
      link && h("form", { onSubmit: (e) => {
        e.preventDefault();
        run(async () => {
          setSelected(await api("/clients/link", { clientId: selected.client.id, ...link }));
          setLink(null);
          setNotice("\u6848\u4EF6\u8EAB\u4EFD\u5173\u8054\u5DF2\u4FDD\u5B58");
        });
      }, style: { maxWidth: 760 } }, h("div", { className: "client-fields" }, h("label", null, "\u5173\u8054\u5DF2\u6709\u6848\u4EF6", h("select", { "aria-label": "\u5173\u8054\u5DF2\u6709\u6848\u4EF6", required: true, value: link.caseId, onChange: (e) => setLink({ ...link, caseId: e.target.value }) }, h("option", { value: "" }, "\u9009\u62E9\u6848\u4EF6"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title)))), h("label", null, "\u672C\u6848\u5F53\u4E8B\u4EBA\u8EAB\u4EFD", h("select", { "aria-label": "\u672C\u6848\u5F53\u4E8B\u4EBA\u8EAB\u4EFD", required: true, value: link.role, onChange: (e) => setLink({ ...link, role: e.target.value }) }, h("option", { value: "" }, "\u9009\u62E9\u672C\u6848\u8EAB\u4EFD"), Object.entries(meta.roles).map(([value, label]) => h("option", { key: value, value }, label))))), h("div", { className: "client-actions", style: { marginTop: 12 } }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u6848\u4EF6\u8EAB\u4EFD\u5173\u8054"), button("\u53D6\u6D88\u6848\u4EF6\u5173\u8054", () => setLink(null), busy))),
      selected.links.length ? h("ul", null, selected.links.map((row) => h("li", { key: row.partyId, style: { marginBottom: 10 } }, button(row.case.title, () => navigate("juscite-cases-workbench", { caseId: row.case.id }), busy), h("span", null, " \xB7 " + (meta.roles[row.role] || row.role) + " \xB7 \u767B\u8BB0\u540D\u79F0 " + row.nameAtRegistration)))) : h("p", { className: "client-muted" }, "\u5C1A\u65E0\u4EE5\u4E3B\u4F53ID\u786E\u8BA4\u7684\u6848\u4EF6\u5173\u8054\u3002"),
      selected.legacyCandidates.length > 0 && h("details", null, h("summary", null, "\u5386\u53F2\u540C\u540D\u7EBF\u7D22\uFF08\u8EAB\u4EFD\u5F85\u6838\uFF09" + selected.legacyCandidates.length + "\u6761"), selected.legacyCandidates.map((row) => h("p", { key: row.case.id }, button(row.case.title, () => navigate("juscite-cases-workbench", { caseId: row.case.id }), busy), "\uFF1B" + row.basis))),
      h("h2", null, "\u5386\u53F2\u4E1A\u52A1\u5F80\u6765"),
      selected.history.length ? h("ul", null, selected.history.map((row) => h("li", { key: row.kind + row.id, style: { marginBottom: 12 } }, button(row.title, () => navigate(row.route, { sourceId: row.id, caseId: row.caseId || void 0 }), busy), h("span", { className: "client-muted" }, ` \xB7 ${row.kind} \xB7 ${row.date || "\u65E5\u671F\u672A\u767B\u8BB0"} \xB7 ${historyNames[row.status] || row.status}`)))) : h("p", { className: "client-muted" }, "\u5C1A\u65E0\u4EE5\u6B64\u4E3B\u4F53ID\u5173\u8054\u7684\u6848\u6E90\u3001\u54A8\u8BE2\u6216\u975E\u8BC9\u8BB0\u5F55\u3002")
    ) : h(
      "div",
      null,
      h("div", { className: "client-actions" }, h("input", { "aria-label": "\u641C\u7D22\u5F53\u4E8B\u4EBA\u6863\u6848", placeholder: "\u59D3\u540D\u3001\u8BC6\u522B\u53F7\u3001\u7535\u8BDD\u6216\u6863\u6848\u5B57\u6BB5", value: query, onChange: (e) => {
        setQuery(e.target.value);
        setPage(1);
      }, style: { ...control, flex: "1 1 240px" } }), ...["category", "entityType"].map((key) => h("select", { key, "aria-label": key === "category" ? "\u7B5B\u9009\u6863\u6848\u7C7B\u522B" : "\u7B5B\u9009\u4E3B\u4F53\u7C7B\u578B", value: key === "category" ? category : entity, onChange: (e) => {
        (key === "category" ? setCategory : setEntity)(e.target.value);
        setPage(1);
      }, style: control }, h("option", { value: "" }, key === "category" ? "\u5168\u90E8\u7C7B\u522B" : "\u5168\u90E8\u4E3B\u4F53\u7C7B\u578B"), Object.entries(meta.fields.find((field) => field.key === key)?.options || {}).map(([value, label]) => h("option", { key: value, value }, label)))), button("\u5BFC\u51FA\u5F53\u4E8B\u4EBACSV", () => exportRows("csv"), busy), button("\u5BFC\u51FA\u5F53\u4E8B\u4EBAJSON", () => exportRows("json"), busy)),
      rows.length ? h("div", { style: { overflowX: "auto", marginTop: 16 } }, h("table", { "aria-label": "\u5F53\u4E8B\u4EBA\u6863\u6848\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u59D3\u540D\u6216\u540D\u79F0 / \u4E3B\u4F53ID", "\u7C7B\u578B / \u7C7B\u522B", "\u8BC6\u522B\u4FE1\u606F", "\u8054\u7CFB\u65B9\u5F0F"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, rows.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.name, () => run(() => open(row.id)), busy), h("div", { className: "client-muted" }, row.id)), h("td", { style: leadCell }, profileLabel("entityType", row.profile.entityType), h("div", { className: "client-muted" }, profileLabel("category", row.profile.category))), h("td", { style: leadCell }, row.profile.idNumber || row.profile.creditCode || "\u672A\u767B\u8BB0"), h("td", { style: leadCell }, row.profile.phone || row.contact || "\u672A\u767B\u8BB0")))))) : h("p", { className: "client-muted", style: { marginTop: 24 } }, "\u5F53\u524D\u8303\u56F4\u8FD8\u6CA1\u6709\u5F53\u4E8B\u4EBA\u6863\u6848\uFF0C\u53EF\u70B9\u51FB\u201C\u65B0\u5EFA\u5F53\u4E8B\u4EBA\u201D\u767B\u8BB0\u3002"),
      h("div", { className: "client-actions", style: { marginTop: 16 } }, button("\u4E0A\u4E00\u9875\u5F53\u4E8B\u4EBA", () => setPage(page - 1), busy || page <= 1), h("span", null, `\u7B2C${page}\u9875 \xB7 \u5171${total}\u4EFD\u6863\u6848`), button("\u4E0B\u4E00\u9875\u5F53\u4E8B\u4EBA", () => setPage(page + 1), busy || page * 50 >= total))
    )
  );
}
function MailApplication({ navigationTarget, onNavigateApplication } = {}) {
  const [accounts, setAccounts] = useState([]), [cases, setCases] = useState([]), [threads, setThreads] = useState([]), [jobs, setJobs] = useState([]);
  const [accountId, setAccountId] = useState(""), [caseId, setCaseId] = useState(""), [query, setQuery] = useState(""), [archive, setArchive] = useState("active");
  const [selected, setSelected] = useState(null), [messageId, setMessageId] = useState(""), [accountForm, setAccountForm] = useState(null), [draft, setDraft] = useState(null);
  const [link, setLink] = useState(null), [confirm, setConfirm] = useState(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const current = selected?.messages.find((row) => row.id === messageId), account = accounts.find((row) => row.id === accountId), live = jobs.some((row) => row.status === "running"), targetRef = useRef(null), selectedRef = useRef(null), filtersRef = useRef(null), loadVersion = useRef(0);
  selectedRef.current = selected;
  filtersRef.current = { accountId, caseId, query, archive };
  const names = { draft: "\u8349\u7A3F", sending: "\u53D1\u9001\u4E2D", sent: "\u670D\u52A1\u5668\u5DF2\u63A5\u7EB3", partially_sent: "\u90E8\u5206\u6536\u4EF6\u4EBA\u88AB\u62D2", received: "\u5DF2\u6536\u53D6", failed: "\u672A\u5B8C\u6210", unknown: "\u63A5\u7EB3\u72B6\u6001\u672A\u77E5", running: "\u8FDB\u884C\u4E2D", completed: "\u5DF2\u5B8C\u6210", partial: "\u90E8\u5206\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88" };
  const load = async () => {
    const { accountId: accountId2, caseId: caseId2, query: query2, archive: archive2 } = filtersRef.current, version = ++loadVersion.current;
    const [a, t, j, c] = await Promise.all([api("/mail/accounts"), api("/mail/threads?" + new URLSearchParams({ ...accountId2 ? { account_id: accountId2 } : {}, ...caseId2 ? { caseId: caseId2 } : {}, q: query2, archive: archive2 })), api("/mail/jobs" + (accountId2 ? "?account_id=" + encodeURIComponent(accountId2) : "")), api("/workbench/cases")]);
    if (version !== loadVersion.current || Object.entries({ accountId: accountId2, caseId: caseId2, query: query2, archive: archive2 }).some(([key, value]) => filtersRef.current[key] !== value)) return;
    setAccounts(a.accounts);
    setThreads(t.threads);
    setJobs(j.jobs);
    setCases(c.cases);
  };
  const openThread = async (id, target) => {
    const value = await api("/mail/thread?id=" + encodeURIComponent(id));
    setSelected(value);
    setMessageId(target || value.messages.at(-1)?.id || "");
    setDraft(null);
    setLink(null);
    setConfirm(null);
  };
  const refreshSelected = async () => {
    const id = selectedRef.current?.thread.id;
    if (id) {
      const value = await api("/mail/thread?id=" + encodeURIComponent(id));
      setSelected((prior) => prior?.thread.id === id ? value : prior);
    }
  };
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    let active = true;
    load().catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [accountId, caseId, query, archive]);
  useEffect(() => {
    if (!navigationTarget?.sourceId) {
      if (navigationTarget?.caseId) setCaseId(navigationTarget.caseId);
      return;
    }
    run(async () => {
      const result = await api("/mail/message?id=" + encodeURIComponent(navigationTarget.sourceId) + (navigationTarget.caseId ? "&caseId=" + encodeURIComponent(navigationTarget.caseId) : ""));
      await openThread(result.thread.id, result.message.id);
    });
  }, [navigationTarget]);
  useEffect(() => {
    targetRef.current?.scrollIntoView({ block: "center" });
  }, [messageId, selected?.thread.id]);
  useEffect(() => {
    if (!live) return;
    let active = true, running = false;
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        const value = await api("/mail/jobs" + (accountId ? "?account_id=" + encodeURIComponent(accountId) : ""));
        if (!active) return;
        setJobs(value.jobs);
        if (!value.jobs.some((row) => row.status === "running")) {
          await load();
          await refreshSelected();
          if (active) setNotice("\u90AE\u4EF6\u4EFB\u52A1\u5DF2\u7ED3\u675F\uFF0C\u8BF7\u6838\u5BF9\u4E0B\u65B9\u4EFB\u52A1\u56DE\u6267\u4E0E\u90AE\u4EF6\u72B6\u6001\u3002");
        }
      } catch (e) {
        if (active) setError(e.message);
      } finally {
        running = false;
      }
    }, 600);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [live, accountId, selected?.thread.id]);
  const freshAccount = () => ({ label: "", address: "", smtp_host: "", smtp_port: 465, smtp_username: "", smtp_security: "tls", smtp_password: "", imap_host: "", imap_port: 993, imap_username: "", imap_security: "tls", imap_password: "", mailbox: "INBOX" });
  const editAccount = (row) => {
    setAccountForm({ ...freshAccount(), ...row, smtp_password: "", imap_password: "" });
    setDraft(null);
    setConfirm(null);
    setError("");
    setNotice("");
  };
  const compose = (source, reply = false) => {
    const id = source?.account_id || accountId || accounts.find((row) => row.status === "active")?.id || "";
    setDraft({ account_id: id, to: reply ? source.sender : "", cc: "", bcc: "", subject: reply ? "Re: " + source.subject : "", text: reply ? "\n\n---- \u539F\u90AE\u4EF6 ----\n" + source.content.text : "", attachments: [], case_id: selected?.thread.case_id || caseId, ...reply ? { thread_id: selected.thread.id } : {}, ...source?.draft && !reply ? { ...source.draft, account_id: id, case_id: selected?.thread.case_id || "", thread_id: selected?.thread.id } : {}, ...source && ["draft", "failed"].includes(source.status) && !reply ? { id: source.id, expectedRevision: source.revision } : {} });
    setAccountForm(null);
    setConfirm(null);
    setError("");
    setNotice("");
  };
  const saveDraft = () => run(async () => {
    const value = await api("/mail/drafts/save", draft);
    await load();
    await openThread(value.thread.id, value.message.id);
    setNotice("\u8349\u7A3F\u5DF2\u4FDD\u5B58\uFF0C\u5C1A\u672A\u53D1\u9001\u3002");
  });
  const download = async (path) => {
    const value = await api(path), bytes = Uint8Array.from(atob(value.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: value.contentType || "application/octet-stream" })), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = value.filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    setNotice("\u6587\u4EF6\u5DF2\u5BFC\u51FA\uFF1A" + value.filename);
  };
  const importFile = (file) => run(async () => {
    if (!file) return;
    if (!accountId) throw Error("\u8BF7\u5148\u9009\u62E9\u5BFC\u5165\u6240\u5C5E\u90AE\u7BB1");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > 64 * 1024 * 1024) throw Error("\u90AE\u4EF6\u8D85\u8FC764MiB\u5904\u7406\u8FB9\u754C");
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const value = await api("/mail/import", { account_id: accountId, case_id: caseId, raw_base64: btoa(binary) });
    await load();
    await openThread(value.message.thread_id, value.message.id);
    setNotice("EML\u539F\u4EF6\u5DF2\u5BFC\u5165\uFF1B\u624B\u5DE5\u5BFC\u5165\u4E0D\u7B49\u540C\u4E8E\u90AE\u7BB1\u8BA4\u8BC1\u6765\u6E90\u3002");
  });
  const field = (label, key, form, setter, type = "text") => h("label", null, label, h("input", { "aria-label": label, type, value: form[key] ?? "", autoComplete: type === "password" ? "new-password" : "off", onChange: (e) => setter({ ...form, [key]: type === "number" ? Number(e.target.value) : e.target.value }) }));
  const chooseCase = (value, onChange, label = "\u5173\u8054\u6848\u4EF6") => h("label", null, label, h("select", { "aria-label": label, value, onChange: (e) => onChange(e.target.value) }, h("option", { value: "" }, label === "\u7B5B\u9009\u90AE\u4EF6\u6848\u4EF6" ? "\u5168\u90E8\u6848\u4EF6" : "\u672A\u5173\u8054\u6848\u4EF6"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title))));
  const startJob = (path, body) => run(async () => {
    const value = await api("/mail/" + path, body);
    setJobs((rows) => [value.job, ...rows.filter((row) => row.id !== value.job.id)]);
    setNotice("\u4EFB\u52A1\u5DF2\u63D0\u4EA4\uFF0C\u6B63\u5728\u7B49\u5F85\u5B9E\u9645\u534F\u8BAE\u56DE\u6267\u3002");
  });
  return h(
    "section",
    { "data-mail-workbench": true, style: { height: "100%", overflow: "auto", padding: 24, boxSizing: "border-box", fontSize: 13, color: color.text, background: color.background } },
    h("style", null, ".mail-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.mail-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.mail-fields label{display:grid;gap:5px}.mail-fields input,.mail-fields select,.mail-fields textarea{font:inherit;padding:8px;border-radius:6px;border:1px solid var(--ds-border);background:var(--ds-panel);color:var(--ds-text);box-sizing:border-box;width:100%}.mail-muted{color:var(--ds-text-muted)}.mail-original{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;font:inherit}.mail-card{padding:16px;border:1px solid var(--ds-border);border-radius:8px;margin-top:12px}"),
    h("header", { className: "mail-actions", style: { justifyContent: "space-between", marginBottom: 18 } }, h("div", null, h("h1", { style: { fontSize: 22, margin: 0 } }, "\u90AE\u4EF6"), h("p", { className: "mail-muted" }, "\u529E\u6848\u5F80\u6765\u3001\u8349\u7A3F\u4E0E\u539F\u4EF6")), h("div", { className: "mail-actions" }, button("\u5199\u90AE\u4EF6", () => compose(), busy || !accounts.some((row) => row.status === "active"), { style: primaryControl }), button("\u65B0\u5EFA\u90AE\u7BB1\u8D26\u53F7", () => editAccount(), busy), button("\u5237\u65B0\u90AE\u4EF6", () => run(async () => {
      await load();
      await refreshSelected();
    }), busy))),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    accountForm ? h("form", { "aria-label": "\u90AE\u7BB1\u8D26\u53F7\u8868\u5355", onSubmit: (e) => {
      e.preventDefault();
      run(async () => {
        const value = await api("/mail/accounts/save", { ...accountForm, ...accountForm.id ? { expectedRevision: accountForm.revision } : {} });
        setAccountForm(null);
        setAccountId(value.account.id);
        await load();
        setNotice(value.partial?.credentials || "\u90AE\u7BB1\u8D26\u53F7\u5DF2\u4FDD\u5B58\uFF0C\u5BC6\u7801\u4EC5\u5B58\u5165\u684C\u9762\u5BC6\u94A5\u94FE\u3002");
      });
    } }, h("h2", null, accountForm.id ? "\u7F16\u8F91\u90AE\u7BB1\u8D26\u53F7" : "\u65B0\u5EFA\u90AE\u7BB1\u8D26\u53F7"), h("div", { className: "mail-fields" }, field("\u90AE\u7BB1\u540D\u79F0", "label", accountForm, setAccountForm), field("\u90AE\u7BB1\u5730\u5740", "address", accountForm, setAccountForm), ...["smtp", "imap"].map((channel) => h("fieldset", { key: channel, style: { border: "1px solid var(--ds-border)", padding: 12, minWidth: 0 } }, h("legend", null, channel.toUpperCase()), h("div", { className: "mail-fields" }, field(channel.toUpperCase() + "\u670D\u52A1\u5668", channel + "_host", accountForm, setAccountForm), field(channel.toUpperCase() + "\u7AEF\u53E3", channel + "_port", accountForm, setAccountForm, "number"), field(channel.toUpperCase() + "\u767B\u5F55\u8D26\u53F7", channel + "_username", accountForm, setAccountForm), h("label", null, channel.toUpperCase() + "\u52A0\u5BC6\u65B9\u5F0F", h("select", { "aria-label": channel.toUpperCase() + "\u52A0\u5BC6\u65B9\u5F0F", value: accountForm[channel + "_security"], onChange: (e) => setAccountForm({ ...accountForm, [channel + "_security"]: e.target.value }) }, h("option", { value: "tls" }, "TLS"), h("option", { value: "starttls" }, "STARTTLS"), h("option", { value: "plain" }, "\u660E\u6587\uFF08\u4EC5\u672C\u673A\u5408\u6210\u6D4B\u8BD5\uFF09"))), field(channel.toUpperCase() + "\u5BC6\u7801\u6216\u6388\u6743\u7801", channel + "_password", accountForm, setAccountForm, "password"), channel === "imap" && field("IMAP\u6587\u4EF6\u5939", "mailbox", accountForm, setAccountForm))))), h("p", { className: "mail-muted" }, "\u5DF2\u6709\u5BC6\u7801\u7559\u7A7A\u5219\u4FDD\u7559\u3002\u8FDC\u7A0B\u90AE\u7BB1\u5FC5\u987B\u4F7F\u7528TLS\u6216STARTTLS\uFF1B\u4FDD\u5B58\u914D\u7F6E\u4E0D\u9A8C\u8BC1\u8D26\u53F7\u3001\u4E0D\u53D1\u9001\u90AE\u4EF6\u3002"), h("div", { className: "mail-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u90AE\u7BB1\u8D26\u53F7"), button("\u53D6\u6D88\u90AE\u7BB1\u7F16\u8F91", () => {
      setAccountForm(null);
      setNotice("\u5DF2\u53D6\u6D88\uFF0C\u8D26\u53F7\u4FEE\u6539\u672A\u4FDD\u5B58\u3002");
    }, busy))) : draft ? h("form", { "aria-label": "\u90AE\u4EF6\u8349\u7A3F\u8868\u5355", onSubmit: (e) => {
      e.preventDefault();
      saveDraft();
    } }, h("h2", null, draft.id ? "\u7F16\u8F91\u8349\u7A3F" : "\u5199\u90AE\u4EF6"), h("div", { className: "mail-fields" }, h("label", null, "\u53D1\u4FE1\u90AE\u7BB1", h("select", { "aria-label": "\u53D1\u4FE1\u90AE\u7BB1", value: draft.account_id, disabled: !!draft.id || !!draft.thread_id, onChange: (e) => setDraft({ ...draft, account_id: e.target.value }) }, accounts.filter((row) => row.status === "active").map((row) => h("option", { key: row.id, value: row.id }, row.label + " \xB7 " + row.address)))), chooseCase(draft.case_id, (id) => setDraft({ ...draft, case_id: id }), "\u8349\u7A3F\u5173\u8054\u6848\u4EF6"), ...["to", "cc", "bcc", "subject"].map((key) => field({ to: "\u6536\u4EF6\u4EBA", cc: "\u6284\u9001", bcc: "\u5BC6\u9001", subject: "\u90AE\u4EF6\u4E3B\u9898" }[key], key, draft, setDraft)), h("label", { style: { gridColumn: "1/-1" } }, "\u90AE\u4EF6\u6B63\u6587", h("textarea", { "aria-label": "\u90AE\u4EF6\u6B63\u6587", rows: 12, value: draft.text, onChange: (e) => setDraft({ ...draft, text: e.target.value }) })), h("label", null, "\u6DFB\u52A0\u9644\u4EF6", h("input", { "aria-label": "\u6DFB\u52A0\u9644\u4EF6", type: "file", multiple: true, onChange: (e) => {
      const files = [...e.target.files];
      run(async () => {
        const additions = [];
        for (const file of files) {
          if (file.size > 64 * 1024 * 1024) throw Error("\u9644\u4EF6\u8D85\u8FC764MiB\u5904\u7406\u8FB9\u754C");
          const bytes = new Uint8Array(await file.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          additions.push({ name: file.name, content_type: file.type || "application/octet-stream", base64: btoa(binary) });
        }
        setDraft((value) => ({ ...value, attachments: [...value.attachments, ...additions] }));
      });
    } }))), draft.attachments.map((row, index) => h("p", { key: index }, row.name, " ", button("\u79FB\u9664\u9644\u4EF6 " + row.name, () => setDraft({ ...draft, attachments: draft.attachments.filter((_, i) => i !== index) }), busy))), h("p", { className: "mail-muted" }, "\u5148\u4FDD\u5B58\u8349\u7A3F\uFF0C\u518D\u6838\u5BF9\u5E76\u786E\u8BA4\u53D1\u9001\u3002\u8349\u7A3F\u4E0D\u4F1A\u53D1\u4FE1\u3002"), h("div", { className: "mail-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u90AE\u4EF6\u8349\u7A3F"), button("\u53D6\u6D88\u90AE\u4EF6\u7F16\u8F91", () => {
      setDraft(null);
      setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u8349\u7A3F\u4FEE\u6539\u672A\u4FDD\u5B58\u3002");
    }, busy))) : h(
      React.Fragment,
      null,
      h("div", { className: "mail-fields" }, h("label", null, "\u7B5B\u9009\u90AE\u7BB1", h("select", { "aria-label": "\u7B5B\u9009\u90AE\u7BB1", value: accountId, onChange: (e) => {
        setAccountId(e.target.value);
        setSelected(null);
      } }, h("option", { value: "" }, "\u5168\u90E8\u90AE\u7BB1"), accounts.map((row) => h("option", { key: row.id, value: row.id }, row.label + (row.status === "disabled" ? "\uFF08\u505C\u7528\uFF09" : ""))))), chooseCase(caseId, (id) => {
        setCaseId(id);
        setSelected(null);
      }, "\u7B5B\u9009\u90AE\u4EF6\u6848\u4EF6"), h("label", null, "\u641C\u7D22\u90AE\u4EF6", h("input", { "aria-label": "\u641C\u7D22\u90AE\u4EF6", placeholder: "\u4E3B\u9898\u3001\u6B63\u6587\u6216\u5F80\u6765\u5730\u5740", value: query, onChange: (e) => setQuery(e.target.value) })), h("label", null, "\u90AE\u4EF6\u5F52\u6863\u8303\u56F4", h("select", { "aria-label": "\u90AE\u4EF6\u5F52\u6863\u8303\u56F4", value: archive, onChange: (e) => setArchive(e.target.value) }, h("option", { value: "active" }, "\u672A\u5F52\u6863"), h("option", { value: "archived" }, "\u5DF2\u5F52\u6863"), h("option", { value: "all" }, "\u5168\u90E8")))),
      account && h("div", { className: "mail-card" }, h("div", { className: "mail-actions" }, h("strong", null, account.label), h("span", null, account.address), button("\u7F16\u8F91\u5F53\u524D\u90AE\u7BB1", () => editAccount(account), busy), button("\u9A8C\u8BC1SMTP", () => startJob("accounts/verify", { id: account.id, channel: "smtp" }), busy || live || account.status !== "active" || !account.smtp_host), button("\u9A8C\u8BC1IMAP", () => startJob("accounts/verify", { id: account.id, channel: "imap" }), busy || live || account.status !== "active" || !account.imap_host), button("\u6536\u53D6\u90AE\u4EF6", () => startJob("receive", { account_id: account.id }), busy || live || account.status !== "active" || !account.imap_host), button("\u505C\u7528\u5F53\u524D\u90AE\u7BB1", () => setConfirm({ disable: account }), busy || live || account.status === "disabled")), h("p", { className: "mail-muted" }, "\u5BC6\u7801\uFF1ASMTP " + (account.smtp_password_configured ? "\u5DF2\u914D\u7F6E" : "\u672A\u914D\u7F6E") + " \xB7 IMAP " + (account.imap_password_configured ? "\u5DF2\u914D\u7F6E" : "\u672A\u914D\u7F6E") + "\uFF1B\u90AE\u7BB1\u8BA4\u8BC1\u4E0D\u7B49\u540C\u4E8E\u53D1\u4EF6\u4EBA\u6CD5\u5F8B\u8EAB\u4EFD\u8BA4\u8BC1\u3002"), account.credential_cleanup_pending > 0 && button("\u91CD\u8BD5\u6E05\u7406\u65E7\u5BC6\u7801", () => run(async () => {
        const value = await api("/mail/accounts/clean-credentials", { id: account.id });
        await load();
        setNotice(value.partial?.credentials || "\u65E7\u5BC6\u7801\u5DF2\u6E05\u7406\u3002");
      }), busy), h("label", null, "\u5BFC\u5165EML\u539F\u4EF6 ", h("input", { "aria-label": "\u5BFC\u5165EML\u539F\u4EF6", type: "file", accept: ".eml,message/rfc822", disabled: busy, onChange: (e) => {
        importFile(e.target.files?.[0]);
        e.target.value = "";
      } }))),
      !accounts.length ? h("div", { className: "mail-card" }, h("p", null, "\u8FD8\u6CA1\u6709\u90AE\u7BB1\u8D26\u53F7\u3002\u5148\u4FDD\u5B58\u914D\u7F6E\uFF0C\u518D\u9A8C\u8BC1\u901A\u9053\uFF1B\u8349\u7A3F\u548C\u624B\u5DE5\u5BFC\u5165\u5747\u4FDD\u7559\u6765\u6E90\u3002"), button("\u914D\u7F6E\u7B2C\u4E00\u4E2A\u90AE\u7BB1", () => editAccount(), busy)) : selected ? h(
        "div",
        { className: "mail-card" },
        h("div", { className: "mail-actions" }, button("\u8FD4\u56DE\u90AE\u4EF6\u5217\u8868", () => {
          setSelected(null);
          setConfirm(null);
        }, busy), h("h2", { style: { margin: 0 } }, selected.thread.subject || "\u672A\u547D\u540D\u90AE\u4EF6"), button(selected.thread.archived ? "\u6062\u590D\u672A\u5F52\u6863" : "\u5F52\u6863\u90AE\u4EF6\u7EBF\u7A0B", () => run(async () => {
          await api("/mail/threads/update", { id: selected.thread.id, expectedRevision: selected.thread.revision, archived: !selected.thread.archived });
          await openThread(selected.thread.id, messageId);
          await load();
          setNotice("\u90AE\u4EF6\u5F52\u6863\u72B6\u6001\u5DF2\u4FDD\u5B58\u3002");
        }), busy), button("\u5173\u8054\u90AE\u4EF6\u6848\u4EF6", () => setLink(selected.thread.case_id), busy)),
        h("p", { className: "mail-muted" }, "\u5173\u8054\u6848\u4EF6\uFF1A" + (cases.find((row) => row.id === selected.thread.case_id)?.title || "\u672A\u5173\u8054") + " \xB7 \u7EBF\u7A0BID " + selected.thread.id),
        selected.thread.case_id && button("\u67E5\u770B\u5173\u8054\u6848\u4EF6", () => {
          if (!onNavigateApplication?.("juscite-cases-workbench", { caseId: selected.thread.case_id })) setError("\u6848\u4EF6\u5165\u53E3\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5237\u65B0\u5E94\u7528\u5165\u53E3\u3002");
        }, busy),
        link !== null && h("form", { onSubmit: (e) => {
          e.preventDefault();
          run(async () => {
            await api("/mail/threads/update", { id: selected.thread.id, expectedRevision: selected.thread.revision, case_id: link });
            await openThread(selected.thread.id, messageId);
            await load();
            setNotice("\u90AE\u4EF6\u6848\u4EF6\u5173\u8054\u5DF2\u4FDD\u5B58\u3002");
          });
        }, className: "mail-fields" }, chooseCase(link, setLink, "\u7EBF\u7A0B\u5173\u8054\u6848\u4EF6"), h("div", { className: "mail-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u90AE\u4EF6\u6848\u4EF6\u5173\u8054"), button("\u53D6\u6D88\u90AE\u4EF6\u5173\u8054", () => setLink(null), busy))),
        h("div", { className: "mail-actions", style: { marginTop: 14 } }, selected.messages.map((row) => button((row.business_read ? "" : "\u672A\u8BFB \xB7 ") + (row.subject || "\u672A\u547D\u540D\u90AE\u4EF6") + " \xB7 " + (names[row.status] || row.status), () => setMessageId(row.id), busy, { "aria-label": "\u6253\u5F00\u90AE\u4EF6 " + row.id, "aria-pressed": messageId === row.id }))),
        current && h("article", { "data-mail-message": current.id, ref: targetRef, style: { marginTop: 16 } }, h("h3", null, current.subject || "\u672A\u547D\u540D\u90AE\u4EF6"), h("p", null, "\u53D1\u4EF6\u4EBA\uFF1A" + current.sender), h("p", null, "\u6536\u4EF6\u4EBA\uFF1A" + current.recipients), h("p", { className: "mail-muted" }, "\u72B6\u6001\uFF1A" + names[current.status] + " \xB7 \u6765\u6E90\uFF1A" + ({ imap: "\u8BA4\u8BC1\u90AE\u7BB1UID\u5BFC\u5165", manual_eml: "\u624B\u5DE5EML\uFF08\u8EAB\u4EFD\u672A\u6838\uFF09", draft: "\u672C\u5730\u8349\u7A3F" }[current.source_type] || current.source_type) + " \xB7 \u539F\u4FE1\u65F6\u95F4\uFF1A" + (current.content.date_header || "\u672A\u767B\u8BB0")), h("p", { className: "mail-muted" }, "\u9605\u8BFB\u6B63\u6587\u4E0D\u4F1A\u81EA\u52A8\u6807\u8BB0\u4E1A\u52A1\u5DF2\u8BFB\uFF0C\u901A\u77E5\u5DF2\u8BFB\u53E6\u884C\u7BA1\u7406\u3002\u670D\u52A1\u5668\u63A5\u7EB3\u4E0D\u4EE3\u8868\u9001\u8FBE\u6216\u9605\u8BFB\u3002"), h("pre", { className: "mail-original" }, current.content.text), current.content.attachments.map((row, index) => button("\u4E0B\u8F7D\u9644\u4EF6 " + row.name, () => run(() => download("/mail/attachment?id=" + current.id + "&index=" + index)), busy)), h("div", { className: "mail-actions", style: { marginTop: 18 } }, button("\u5BFC\u51FA\u6B64\u90AE\u4EF6EML", () => run(() => download("/mail/export?id=" + current.id)), busy), current.direction === "inbound" && button(current.business_read ? "\u6807\u4E3A\u4E1A\u52A1\u672A\u8BFB" : "\u6807\u4E3A\u4E1A\u52A1\u5DF2\u8BFB", () => run(async () => {
          await api("/mail/messages/read", { id: current.id, expectedRevision: current.revision, read: !current.business_read });
          await openThread(selected.thread.id, current.id);
          await load();
          setNotice("\u90AE\u4EF6\u4E1A\u52A1\u5DF2\u8BFB\u72B6\u6001\u5DF2\u4FDD\u5B58\u3002");
        }), busy), current.direction === "inbound" && button("\u56DE\u590D\u6B64\u90AE\u4EF6", () => compose(current, true), busy), current.direction === "outbound" && button(["draft", "failed"].includes(current.status) ? "\u7F16\u8F91\u6B64\u8349\u7A3F" : "\u53E6\u5B58\u65B0\u8349\u7A3F", () => compose(current), busy), current.direction === "outbound" && ["draft", "failed", "partially_sent"].includes(current.status) && button(current.status === "partially_sent" ? "\u91CD\u8BD5\u88AB\u62D2\u6536\u4EF6\u4EBA" : "\u6838\u5BF9\u5E76\u53D1\u9001", () => setConfirm({ message: current }), busy || live, { style: primaryControl })), current.status === "unknown" && h("p", { role: "note", style: { color: color.danger } }, "\u63A5\u7EB3\u72B6\u6001\u672A\u77E5\u3002\u8BF7\u6838\u5BF9\u670D\u52A1\u5668\u540E\u518D\u51B3\u5B9A\uFF0C\u7CFB\u7EDF\u4E0D\u81EA\u52A8\u91CD\u53D1\uFF1B\u53E6\u5B58\u8349\u7A3F\u5C06\u4EA7\u751F\u65B0\u7684\u90AE\u4EF6\u3002"), current.rejected.length > 0 && h("p", null, "\u670D\u52A1\u5668\u62D2\u6536\uFF1A" + current.rejected.map((row) => row.address + " (" + row.code + ")").join("\u3001")))
      ) : threads.length ? h("table", { "aria-label": "\u90AE\u4EF6\u7EBF\u7A0B\u8868", style: { width: "100%", borderCollapse: "collapse", marginTop: 16 } }, h("thead", null, h("tr", null, ["\u4E3B\u9898", "\u5F80\u6765 / \u72B6\u6001", "\u6848\u4EF6 / \u672A\u8BFB"].map((text) => h("th", { key: text, style: leadCell }, text)))), h("tbody", null, threads.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.subject || "\u672A\u547D\u540D\u90AE\u4EF6", () => run(() => openThread(row.id)), busy)), h("td", { style: leadCell }, row.last?.sender, h("div", { className: "mail-muted" }, names[row.last?.status] || row.last?.status)), h("td", { style: leadCell }, cases.find((value) => value.id === row.case_id)?.title || "\u672A\u5173\u8054", h("div", { className: "mail-muted" }, `${row.messages}\u5C01 \xB7 ${row.unread}\u672A\u8BFB`)))))) : h("p", { className: "mail-muted", style: { marginTop: 24 } }, "\u5F53\u524D\u8303\u56F4\u6CA1\u6709\u90AE\u4EF6\uFF0C\u53EF\u5199\u8349\u7A3F\u3001\u6536\u53D6\u90AE\u4EF6\u6216\u5BFC\u5165EML\u539F\u4EF6\u3002")
    ),
    confirm && h("div", { role: "dialog", "aria-label": confirm.disable ? "\u786E\u8BA4\u505C\u7528\u90AE\u7BB1" : "\u786E\u8BA4\u53D1\u4FE1", className: "mail-card", style: { borderColor: "var(--ds-accent)" } }, confirm.disable ? h(React.Fragment, null, h("p", null, "\u505C\u7528\u90AE\u7BB1\u5E76\u6E05\u7406\u5BC6\u94A5\u94FE\u4E2D\u7684\u6B64\u8D26\u53F7\u5BC6\u7801\uFF1F\u5386\u53F2\u90AE\u4EF6\u4FDD\u7559\u3002"), button("\u786E\u8BA4\u505C\u7528\u5E76\u6E05\u7406\u5BC6\u7801", () => run(async () => {
      const value = await api("/mail/accounts/disable", { id: confirm.disable.id, expectedRevision: confirm.disable.revision });
      setConfirm(null);
      await load();
      setNotice(value.partial?.credentials || "\u90AE\u7BB1\u5DF2\u505C\u7528\uFF0C\u5BC6\u7801\u5DF2\u6E05\u7406\u3002");
    }), busy), button("\u53D6\u6D88\u505C\u7528\u90AE\u7BB1", () => setConfirm(null), busy)) : h(React.Fragment, null, h("h2", null, "\u786E\u8BA4\u53D1\u9001\u6B64\u90AE\u4EF6"), h("p", null, "\u4E3B\u9898\uFF1A" + confirm.message.subject), h("p", null, "\u672C\u6B21\u6536\u4EF6\u4EBA\uFF1A" + (confirm.message.status === "partially_sent" ? confirm.message.rejected.map((row) => row.address) : confirm.message.content.recipients).join("\u3001")), h("p", null, "\u786E\u8BA4\u540E\u5C06\u8FDE\u63A5\u90AE\u7BB1\u670D\u52A1\u5668\u5E76\u63D0\u4EA4\u539F\u4EF6\u3002\u90E8\u5206\u62D2\u6536\u91CD\u8BD5\u53EA\u53D1\u9001\u7ED9\u6B64\u524D\u88AB\u62D2\u6536\u7684\u5730\u5740\u3002"), h("div", { className: "mail-actions" }, button("\u786E\u8BA4\u53D1\u9001\u90AE\u4EF6", () => run(async () => {
      const value = await api("/mail/send", { id: confirm.message.id, expectedRevision: confirm.message.revision, confirm_send: true });
      setConfirm(null);
      setJobs((rows) => [value.job, ...rows]);
      await refreshSelected();
      setNotice("\u53D1\u9001\u4EFB\u52A1\u5DF2\u63D0\u4EA4\uFF0C\u8BF7\u7B49\u5F85\u670D\u52A1\u5668\u56DE\u6267\u3002");
    }), busy, { style: primaryControl }), button("\u53D6\u6D88\u53D1\u9001\u90AE\u4EF6", () => setConfirm(null), busy)))),
    jobs.length > 0 && h("details", { open: live, style: { marginTop: 24 } }, h("summary", null, "\u6536\u53D1\u4EFB\u52A1\u4E0E\u56DE\u6267\uFF08" + jobs.length + "\uFF09"), jobs.slice(0, 30).map((row) => h("div", { key: row.id, className: "mail-card" }, h("div", { className: "mail-actions" }, h("strong", null, ({ receive: "\u6536\u53D6\u90AE\u4EF6", send: "\u53D1\u9001\u90AE\u4EF6", smtp_verify: "\u9A8C\u8BC1SMTP", imap_verify: "\u9A8C\u8BC1IMAP" }[row.operation] || row.operation) + " \xB7 " + names[row.status]), h("span", { className: "mail-muted" }, new Date(row.created_at).toLocaleString()), row.status === "running" && button("\u53D6\u6D88\u4EFB\u52A1 " + row.id, () => run(async () => {
      await api("/mail/jobs/cancel", { id: row.id });
      await load();
      await refreshSelected();
      setNotice("\u4EFB\u52A1\u5DF2\u505C\u6B62\uFF0C\u5DF2\u63A5\u7EB3\u6216\u5DF2\u5BFC\u5165\u7684\u5185\u5BB9\u4FDD\u7559\u3002");
    }), busy), ["failed", "partial", "cancelled"].includes(row.status) && row.operation !== "send" && button("\u91CD\u8BD5\u4EFB\u52A1 " + row.id, () => startJob(row.operation === "receive" ? "receive" : "accounts/verify", row.operation === "receive" ? { account_id: row.account_id } : { id: row.account_id, channel: row.operation.startsWith("smtp") ? "smtp" : "imap" }), busy || live)), row.error && h("p", null, row.error), row.operation === "receive" && h("p", { className: "mail-muted" }, "\u672C\u6B21\u5B9E\u9645\u5BFC\u5165 " + row.imported + " \u5C01\uFF1BUID\u91CD\u8BD5\u4E0D\u91CD\u590D\u5BFC\u5165\u3002"))))
  );
}
function CourierApplication({ navigationTarget, onNavigateApplication } = {}) {
  const labels = { preparing: "\u5F85\u5BC4\u9001", in_transit: "\u5DF2\u5BC4\u51FA/\u8DDF\u8FDB\u4E2D", delivered: "\u5DF2\u7B7E\u6536", exception: "\u5F02\u5E38\u5F85\u5904\u7406", cancelled: "\u5DF2\u64A4\u9500" }, [rows, setRows] = useState([]), [cases, setCases] = useState([]), [selected, setSelected] = useState(null), [form, setForm] = useState(null), [materials, setMaterials] = useState([]);
  const [query, setQuery] = useState(""), [caseId, setCaseId] = useState(""), [status, setStatus] = useState(""), [sort, setSort] = useState("updated"), [archive, setArchive] = useState("active"), [eventForm, setEventForm] = useState(null), [due, setDue] = useState(""), [remind, setRemind] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [duplicate, setDuplicate] = useState(null), sequence = useRef(0);
  const filters = () => new URLSearchParams({ q: query, ...caseId ? { caseId } : {}, status, sort, archive }).toString();
  const refresh = async () => {
    const seq = ++sequence.current, [value, owners] = await Promise.all([api("/couriers?" + filters()), api("/workbench/cases")]);
    if (seq === sequence.current) {
      setRows(value.records);
      setCases(owners.cases);
    }
  };
  const open = async (id, scope) => {
    setSelected(await api("/couriers/item?id=" + encodeURIComponent(id) + (scope ? "&caseId=" + encodeURIComponent(scope) : "")));
    setForm(null);
    setEventForm(null);
    setRemind(false);
    setDue("");
    setDuplicate(null);
  };
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    setDuplicate(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
      setDuplicate(e.payload?.existing || null);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, [query, caseId, status, sort, archive]);
  useEffect(() => {
    if (navigationTarget?.sourceId) run(() => open(navigationTarget.sourceId, navigationTarget.caseId));
    else if (navigationTarget?.caseId) setCaseId(navigationTarget.caseId);
  }, [navigationTarget]);
  const edit = (row) => run(async () => {
    const value = row || { title: "", case_id: caseId || "", direction: "outbound", carrier: "", tracking_no: "", sender: "", recipient: "", material_note: "", material_ids: [], sent_on: "", received_on: "", status: "preparing", note: "" };
    setMaterials(value.case_id ? (await api("/evidence?caseId=" + encodeURIComponent(value.case_id))).evidence : []);
    setForm({ ...value, change_reason: "" });
    setEventForm(null);
    setRemind(false);
  });
  const field = (label, key, type = "text") => h("label", null, label, h("input", { "aria-label": label, type, value: form[key] || "", onChange: (e) => setForm({ ...form, [key]: e.target.value }) }));
  const chooseCase = (value, onChange, label, required = false) => h("label", null, label, h("select", { "aria-label": label, value, required, onChange: (e) => onChange(e.target.value) }, h("option", { value: "" }, required ? "\u9009\u62E9\u6848\u4EF6" : "\u5168\u90E8\u6848\u4EF6"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title))));
  const navigate = (page, target) => {
    if (!onNavigateApplication?.(page, target)) setError("\u76EE\u6807\u5E94\u7528\u5165\u53E3\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5237\u65B0\u5165\u53E3\u540E\u91CD\u8BD5\u3002");
  };
  const exportRows = (format) => run(async () => {
    const value = await api("/couriers/export?" + filters() + "&format=" + format), bytes = Uint8Array.from(atob(value.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: value.contentType })), a = document.createElement("a");
    a.href = url;
    a.download = value.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    setNotice("\u5DF2\u5BFC\u51FA\u5F53\u524D\u5168\u90E8\u7B5B\u9009\u8303\u56F4 " + value.count + " \u6761\u4EBA\u5DE5\u767B\u8BB0\u8BB0\u5F55\u3002");
  });
  const record = selected?.record;
  return h(
    "section",
    { "data-courier-workbench": true, style: { padding: 24, height: "100%", overflow: "auto", boxSizing: "border-box", fontSize: 13, color: color.text, background: color.background } },
    h("style", null, ".courier-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.courier-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.courier-fields label{display:grid;gap:5px}.courier-fields input,.courier-fields select,.courier-fields textarea{box-sizing:border-box;width:100%;font:inherit;color:var(--ds-text);background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px}.courier-muted{color:var(--ds-text-muted)}"),
    h("header", { className: "courier-actions", style: { justifyContent: "space-between", marginBottom: 20 } }, h("div", null, h("h1", { style: { fontSize: 22, margin: 0 } }, "\u5FEB\u9012\u5BC4\u6536"), h("p", { className: "courier-muted" }, "\u8BC9\u8BBC\u6750\u6599\u3001\u8DDF\u8FDB\u4E0E\u7B7E\u6536\u8BB0\u5F55")), h("div", { className: "courier-actions" }, button("\u5237\u65B0\u5BC4\u6536\u8BB0\u5F55", () => run(refresh), busy), button("\u767B\u8BB0\u5BC4\u6536", () => edit(), busy, { style: primaryControl }))),
    h("p", { role: "note", className: "courier-muted" }, "\u5F53\u524D\u5747\u4E3A\u4EBA\u5DE5\u767B\u8BB0\uFF0C\u672A\u63A5\u5B9E\u65F6\u7269\u6D41\u6E90\uFF1B\u72B6\u6001\u548C\u65E5\u671F\u4E0D\u4EE3\u8868\u627F\u8FD0\u4EBA\u5916\u90E8\u6838\u9A8C\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    duplicate && button("\u6253\u5F00\u5DF2\u6709\u5355\u53F7\u8BB0\u5F55", () => run(() => open(duplicate.id, duplicate.caseId)), busy),
    notice && h("p", { role: "status" }, notice),
    form ? h(
      "form",
      { "aria-label": "\u5BC4\u6536\u767B\u8BB0\u8868\u5355", onSubmit: (e) => {
        e.preventDefault();
        run(async () => {
          const value = await api("/couriers/save", { ...form, ...form.id ? { expectedRevision: form.revision } : {} });
          setSelected(value);
          setForm(null);
          await refresh();
          setNotice("\u5BC4\u6536\u8BB0\u5F55\u5DF2\u4FDD\u5B58\u3002");
        });
      } },
      h("h2", null, form.id ? "\u4FEE\u6539\u5BC4\u6536\u8BB0\u5F55" : "\u767B\u8BB0\u5BC4\u6536"),
      h("div", { className: "courier-fields" }, field("\u5BC4\u6536\u4E3B\u9898", "title"), chooseCase(form.case_id, (id) => run(async () => {
        const value = id ? await api("/evidence?caseId=" + encodeURIComponent(id)) : { evidence: [] };
        setMaterials(value.evidence);
        setForm({ ...form, case_id: id, material_ids: [] });
      }), "\u5BC4\u6536\u5173\u8054\u6848\u4EF6", true), h("label", null, "\u5BC4\u6536\u65B9\u5411", h("select", { "aria-label": "\u5BC4\u6536\u65B9\u5411", value: form.direction, onChange: (e) => setForm({ ...form, direction: e.target.value }) }, h("option", { value: "outbound" }, "\u5BC4\u51FA"), h("option", { value: "inbound" }, "\u6536\u5230"))), field("\u627F\u8FD0\u4EBA", "carrier"), field("\u5FEB\u9012\u5355\u53F7", "tracking_no"), field("\u5BC4\u4EF6\u4EBA", "sender"), field("\u6536\u4EF6\u4EBA", "recipient"), field("\u6750\u6599\u8BF4\u660E", "material_note"), field("\u5BC4\u51FA\u65E5\u671F", "sent_on", "date"), field("\u7B7E\u6536\u65E5\u671F", "received_on", "date"), h("label", null, "\u767B\u8BB0\u72B6\u6001", h("select", { "aria-label": "\u767B\u8BB0\u72B6\u6001", value: form.status, onChange: (e) => setForm({ ...form, status: e.target.value }) }, Object.entries(labels).map(([key, label]) => h("option", { key, value: key }, label)))), field("\u5BC4\u6536\u5907\u6CE8", "note"), form.id && field("\u4FEE\u6539\u7559\u75D5\u7406\u7531", "change_reason")),
      h("fieldset", { style: { margin: "16px 0", border: "1px solid var(--ds-border)" } }, h("legend", null, "\u5173\u8054\u672C\u6848\u6750\u6599"), materials.length ? materials.map((row) => h("label", { key: row.id, style: { display: "block", margin: 8 } }, h("input", { type: "checkbox", "aria-label": "\u9009\u62E9\u6750\u6599 " + row.name, checked: form.material_ids.includes(row.id), onChange: (e) => setForm({ ...form, material_ids: e.target.checked ? [...form.material_ids, row.id] : form.material_ids.filter((id) => id !== row.id) }) }), " " + row.name)) : h("p", { className: "courier-muted" }, "\u672C\u6848\u5C1A\u65E0\u5DF2\u767B\u8BB0\u6750\u6599\u3002\u53EF\u5148\u586B\u5199\u6750\u6599\u8BF4\u660E\uFF0C\u518D\u5230\u6848\u4EF6\u8BC1\u636E\u9875\u767B\u8BB0\u540E\u5173\u8054\u3002")),
      h("div", { className: "courier-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u5BC4\u6536\u8BB0\u5F55"), button("\u53D6\u6D88\u5BC4\u6536\u7F16\u8F91", () => {
        setForm(null);
        setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672C\u6B21\u5BC4\u6536\u4FEE\u6539\u672A\u4FDD\u5B58\u3002");
      }, busy))
    ) : record ? h(
      "article",
      { "data-courier-record": record.id },
      h("div", { className: "courier-actions" }, button("\u8FD4\u56DE\u5BC4\u6536\u5217\u8868", () => {
        setSelected(null);
        setEventForm(null);
        setRemind(false);
      }, busy), button("\u4FEE\u6539\u5BC4\u6536\u8BB0\u5F55", () => edit(record), busy), button(record.archived ? "\u6062\u590D\u5BC4\u6536\u8BB0\u5F55" : "\u5F52\u6863\u5BC4\u6536\u8BB0\u5F55", () => run(async () => {
        setSelected(await api("/couriers/archive", { id: record.id, expectedRevision: record.revision, archived: !record.archived }));
        await refresh();
        setNotice("\u5BC4\u6536\u5F52\u6863\u72B6\u6001\u5DF2\u4FDD\u5B58\uFF0C\u539F\u4EF6\u548C\u5386\u53F2\u4FDD\u7559\u3002");
      }), busy)),
      h("h2", null, record.title),
      h("p", null, record.carrier + " \xB7 " + (record.tracking_no || "\u5355\u53F7\u672A\u767B\u8BB0") + " \xB7 " + labels[record.status]),
      h("p", null, "\u6848\u4EF6\uFF1A" + (selected.case?.title || "\u6848\u4EF6\u5DF2\u4E0D\u53EF\u8BFB\u53D6")),
      h("p", null, (record.direction === "outbound" ? "\u5BC4\u51FA" : "\u6536\u5230") + " \xB7 \u5BC4\u4EF6\u4EBA " + (record.sender || "\u672A\u767B\u8BB0") + " \xB7 \u6536\u4EF6\u4EBA " + (record.recipient || "\u672A\u767B\u8BB0")),
      h("p", null, "\u5BC4\u51FA\u65E5\u671F\uFF1A" + (record.sent_on || "\u672A\u767B\u8BB0") + " \xB7 \u7B7E\u6536\u65E5\u671F\uFF1A" + (record.received_on || "\u672A\u767B\u8BB0")),
      h("p", { style: { whiteSpace: "pre-wrap" } }, record.material_note),
      h("p", { style: { whiteSpace: "pre-wrap" } }, record.note),
      h("h3", null, "\u5173\u8054\u6750\u6599"),
      selected.materials.length ? selected.materials.map((row) => h("p", { key: row.id }, row.available ? button("\u5B9A\u4F4D\u6848\u4EF6\u6750\u6599 " + row.name, () => navigate("juscite-cases-workbench", { caseId: record.case_id, sourceId: row.id }), busy) : row.id + " \xB7 " + row.reason)) : h("p", { className: "courier-muted" }, "\u672A\u5173\u8054\u6750\u6599\u539F\u4EF6\uFF0C\u53EF\u5728\u4FEE\u6539\u8BB0\u5F55\u65F6\u9009\u62E9\u672C\u6848\u5B9E\u9645\u8BC1\u636E\u3002"),
      h("div", { className: "courier-actions", style: { marginTop: 20 } }, button("\u8BB0\u5F55\u8DDF\u8FDB\u4E8B\u4EF6", () => {
        setEventForm({ kind: "note", event_on: "", note: "" });
        setRemind(false);
      }, busy || record.archived), button("\u751F\u6210\u8DDF\u8FDB\u5F85\u529E", () => {
        setRemind(true);
        setEventForm(null);
        setDue("");
      }, busy || record.archived || ["delivered", "cancelled"].includes(record.status)), record.task_id && button("\u67E5\u770B\u8DDF\u8FDB\u5F85\u529E", () => navigate("butler-tasks", { caseId: record.case_id, sourceId: record.task_id }), busy), record.node_id && button("\u67E5\u770B\u8DDF\u8FDB\u5DE5\u4F5C\u8282\u70B9", () => navigate("juscite-cases-workbench", { caseId: record.case_id, sourceId: record.node_id }), busy)),
      record.task_error && h("p", { role: "note", style: { color: color.danger } }, record.task_error),
      record.task_id && h("p", { className: "courier-muted" }, "\u5DF2\u5173\u8054\u771F\u5B9E\u5F85\u529E " + record.task_id + "\uFF1B\u4E8B\u9879\u72B6\u6001\u4EE5\u5F85\u529E\u6A21\u5757\u4E3A\u51C6\u3002\u7B7E\u6536\u6216\u64A4\u9500\u5FEB\u9012\u4E0D\u81EA\u52A8\u5B8C\u6210\u5F8B\u5E08\u5DE5\u4F5C\u3002"),
      eventForm && h("form", { onSubmit: (e) => {
        e.preventDefault();
        run(async () => {
          setSelected(await api("/couriers/events/add", { id: record.id, expectedRevision: record.revision, ...eventForm }));
          setEventForm(null);
          await refresh();
          setNotice("\u8DDF\u8FDB\u4E8B\u4EF6\u5DF2\u4FDD\u5B58\uFF0C\u6765\u6E90\u4E3A\u4EBA\u5DE5\u767B\u8BB0\u3002");
        });
      }, className: "courier-fields", style: { marginTop: 16 } }, h("label", null, "\u8DDF\u8FDB\u7C7B\u578B", h("select", { "aria-label": "\u8DDF\u8FDB\u7C7B\u578B", value: eventForm.kind, onChange: (e) => setEventForm({ ...eventForm, kind: e.target.value }) }, Object.entries({ note: "\u8DDF\u8FDB\u5907\u6CE8", dispatched: "\u5BC4\u51FA\u767B\u8BB0", in_transit: "\u9014\u4E2D\u8DDF\u8FDB", delivered: "\u7B7E\u6536\u767B\u8BB0", exception: "\u5F02\u5E38\u8BB0\u5F55", cancelled: "\u64A4\u9500\u767B\u8BB0" }).map(([key, label]) => h("option", { key, value: key }, label)))), h("label", null, "\u4E8B\u4EF6\u53D1\u751F\u65E5\u671F", h("input", { "aria-label": "\u4E8B\u4EF6\u53D1\u751F\u65E5\u671F", type: "date", value: eventForm.event_on, onChange: (e) => setEventForm({ ...eventForm, event_on: e.target.value }) })), h("label", null, "\u8DDF\u8FDB\u5185\u5BB9", h("textarea", { "aria-label": "\u8DDF\u8FDB\u5185\u5BB9", rows: 3, required: true, value: eventForm.note, onChange: (e) => setEventForm({ ...eventForm, note: e.target.value }) })), h("div", { className: "courier-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u8DDF\u8FDB\u4E8B\u4EF6"), button("\u53D6\u6D88\u8DDF\u8FDB\u4E8B\u4EF6", () => setEventForm(null), busy))),
      remind && h("form", { onSubmit: (e) => {
        e.preventDefault();
        run(async () => {
          const value = await api("/couriers/reminder", { id: record.id, expectedRevision: record.revision, due });
          setSelected(value);
          setRemind(false);
          await refresh();
          setNotice(value.partial?.task || (value.task?.status === "cancelled" ? "\u539F\u5F85\u529E\u5DF2\u7531\u7528\u6237\u53D6\u6D88\uFF0C\u5DF2\u4FDD\u7559\u5176\u72B6\u6001\uFF0C\u4E0D\u4F1A\u6062\u590D\u3002" : "\u771F\u5B9E\u5F85\u529E\u5DF2\u5173\u8054\uFF0C\u91CD\u8BD5\u4E0D\u8986\u76D6\u5F85\u529E\u6A21\u5757\u4E2D\u7684\u4EBA\u5DE5\u4FEE\u6539\u3002"));
        });
      }, style: { marginTop: 16 } }, h("p", { className: "courier-muted" }, "\u660E\u786E\u65E5\u671F\u540E\u5EFA\u7ACB\u4E00\u4E2A\u771F\u5B9E\u6848\u4EF6\u5DE5\u4F5C\u8282\u70B9\u5E76\u4EA4\u7531\u5F85\u529E\u6A21\u5757\u6D3E\u751F\uFF1B\u91CD\u8BD5\u590D\u7528\u539F\u8282\u70B9/\u4E8B\u9879\uFF0C\u4E0D\u4F1A\u66FF\u4F60\u6539\u671F\u6216\u6062\u590D\u5DF2\u53D6\u6D88\u4E8B\u9879\u3002"), h("label", null, "\u5FEB\u9012\u8DDF\u8FDB\u65E5 ", h("input", { "aria-label": "\u5FEB\u9012\u8DDF\u8FDB\u65E5", type: "date", required: true, value: due, style: control, onChange: (e) => setDue(e.target.value) })), h("div", { className: "courier-actions", style: { marginTop: 10 } }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u786E\u8BA4\u751F\u6210\u8DDF\u8FDB\u5F85\u529E"), button("\u53D6\u6D88\u751F\u6210\u8DDF\u8FDB\u5F85\u529E", () => setRemind(false), busy))),
      h("h3", { style: { marginTop: 24 } }, "\u767B\u8BB0\u4E0E\u4FEE\u6539\u5386\u53F2"),
      h("ol", null, selected.events.map((row) => h("li", { key: row.id, style: { margin: "12px 0" } }, h("strong", null, ({ registered: "\u521D\u6B21\u767B\u8BB0", edit: "\u4FEE\u6539\u8BB0\u5F55", archive: "\u5F52\u6863\u53D8\u66F4", reminder: "\u8DDF\u8FDB\u5F85\u529E", note: "\u8DDF\u8FDB\u5907\u6CE8", dispatched: "\u5BC4\u51FA\u767B\u8BB0", in_transit: "\u9014\u4E2D\u8DDF\u8FDB", delivered: "\u7B7E\u6536\u767B\u8BB0", exception: "\u5F02\u5E38\u8BB0\u5F55", cancelled: "\u64A4\u9500\u767B\u8BB0" }[row.kind] || row.kind) + " \xB7 " + (row.event_on || "\u53D1\u751F\u65E5\u671F\u672A\u767B\u8BB0")), h("p", { style: { whiteSpace: "pre-wrap" } }, row.detail.note || row.detail.reason || (row.kind === "archive" ? row.detail.archived ? "\u5DF2\u5F52\u6863" : "\u5DF2\u6062\u590D" : "\u672C\u6B21\u8BF7\u6C42\u8DDF\u8FDB\u65E5\uFF1A" + row.detail.due)), row.kind === "edit" && h("p", { className: "courier-muted" }, "\u5355\u53F7\uFF1A" + (row.detail.before.tracking_no || "\u672A\u767B\u8BB0") + " \u2192 " + (row.detail.after.tracking_no || "\u672A\u767B\u8BB0") + "\uFF1B\u72B6\u6001\uFF1A" + labels[row.detail.before.status] + " \u2192 " + labels[row.detail.after.status]), h("small", { className: "courier-muted" }, "\u8BB0\u5F55\u4E8E " + new Date(row.created_at).toLocaleString()))))
    ) : h(React.Fragment, null, h("div", { className: "courier-fields" }, h("label", null, "\u641C\u7D22\u5BC4\u6536\u8BB0\u5F55", h("input", { "aria-label": "\u641C\u7D22\u5BC4\u6536\u8BB0\u5F55", value: query, placeholder: "\u4E3B\u9898\u3001\u5355\u53F7\u3001\u627F\u8FD0\u4EBA\u6216\u6750\u6599\u8BF4\u660E", onChange: (e) => setQuery(e.target.value) })), chooseCase(caseId, setCaseId, "\u7B5B\u9009\u5BC4\u6536\u6848\u4EF6"), h("label", null, "\u7B5B\u9009\u5BC4\u6536\u72B6\u6001", h("select", { "aria-label": "\u7B5B\u9009\u5BC4\u6536\u72B6\u6001", value: status, onChange: (e) => setStatus(e.target.value) }, h("option", { value: "" }, "\u5168\u90E8\u72B6\u6001"), Object.entries(labels).map(([key, label]) => h("option", { key, value: key }, label)))), h("label", null, "\u5BC4\u6536\u6392\u5E8F", h("select", { "aria-label": "\u5BC4\u6536\u6392\u5E8F", value: sort, onChange: (e) => setSort(e.target.value) }, Object.entries({ updated: "\u6700\u8FD1\u4FEE\u6539", sent: "\u5BC4\u51FA\u65E5\u671F", received: "\u7B7E\u6536\u65E5\u671F", title: "\u4E3B\u9898" }).map(([key, label]) => h("option", { key, value: key }, label)))), h("label", null, "\u5BC4\u6536\u5F52\u6863\u8303\u56F4", h("select", { "aria-label": "\u5BC4\u6536\u5F52\u6863\u8303\u56F4", value: archive, onChange: (e) => setArchive(e.target.value) }, h("option", { value: "active" }, "\u672A\u5F52\u6863"), h("option", { value: "archived" }, "\u5DF2\u5F52\u6863"), h("option", { value: "all" }, "\u5168\u90E8")))), h("div", { className: "courier-actions", style: { marginTop: 14 } }, button("\u5BFC\u51FA\u5BC4\u6536JSON", () => exportRows("json"), busy), button("\u5BFC\u51FA\u5BC4\u6536CSV", () => exportRows("csv"), busy), h("label", null, "\u5BFC\u5165\u5BC4\u6536JSON ", h("input", { "aria-label": "\u5BFC\u5165\u5BC4\u6536JSON", type: "file", accept: ".json,application/json", disabled: busy, onChange: (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) run(async () => {
        const value = JSON.parse(await file.text()), result = await api("/couriers/import", value);
        await refresh();
        setNotice("\u5DF2\u5BFC\u5165 " + result.count + " \u6761\u4EBA\u5DE5\u8BB0\u5F55\uFF0C\u672A\u58F0\u660E\u5916\u90E8\u6838\u9A8C\u3002");
      });
    } }))), rows.length ? h("table", { "aria-label": "\u5BC4\u6536\u8BB0\u5F55\u8868", style: { width: "100%", borderCollapse: "collapse", marginTop: 16 } }, h("thead", null, h("tr", null, ["\u5BC4\u6536\u4E3B\u9898 / \u6848\u4EF6", "\u627F\u8FD0\u4EBA / \u5355\u53F7", "\u767B\u8BB0\u72B6\u6001 / \u65E5\u671F"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, rows.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.title, () => run(() => open(row.id)), busy), h("div", { className: "courier-muted" }, cases.find((value) => value.id === row.case_id)?.title || row.case_id)), h("td", { style: leadCell }, row.carrier, h("div", null, row.tracking_no || "\u5355\u53F7\u672A\u767B\u8BB0")), h("td", { style: leadCell }, labels[row.status], h("div", { className: "courier-muted" }, "\u5BC4\u51FA " + (row.sent_on || "\u672A\u767B\u8BB0") + " \xB7 \u7B7E\u6536 " + (row.received_on || "\u672A\u767B\u8BB0"))))))) : h("p", { className: "courier-muted", style: { marginTop: 24 } }, "\u5F53\u524D\u8303\u56F4\u6CA1\u6709\u5BC4\u6536\u8BB0\u5F55\u3002\u70B9\u51FB\u201C\u767B\u8BB0\u5BC4\u6536\u201D\u8BB0\u5F55\u6750\u6599\u4E0E\u8DDF\u8FDB\u3002"))
  );
}
var COMPLIANCE_METHOD_FIELDS = {
  "pipl-cross-border-triage": {
    group: "PIPL",
    label: "PIPL \u51FA\u5883\u8DEF\u5F84\u5206\u8BCA\uFF08Art.38\u201340 \u4E0E 2024 \u51FA\u5883\u89C4\u5B9A\uFF09",
    facts: [["CIIO", "\u662F\u5426\u5173\u57FA\u8FD0\u8425\u8005\uFF08CIIO\uFF09"], ["sensitive", "\u662F\u5426\u542B\u654F\u611F\u4E2A\u4EBA\u4FE1\u606F\uFF08PIPL Art.28\uFF09"], ["important", "\u662F\u5426\u5DF2\u88AB\u8BC6\u522B/\u901A\u77E5\u4E3A\u91CD\u8981\u6570\u636E"], ["annualCount", "\u672C\u81EA\u7136\u5E74\u51FA\u5883\u4EBA\u6570\uFF08\u53BB\u91CD\u81EA\u7136\u4EBA\u6570\uFF09"], ["FTZ", "\u81EA\u8D38\u533A\u8D1F\u9762\u6E05\u5355\u60C5\u5F62\uFF08Art.6\uFF09"], ["exemption", "\u51FA\u5883\u89C4\u5B9A Art.5 \u8C41\u514D\u679D"], ["sourceAsOf", "\u6570\u5B57\u6765\u6E90\u4E0E\u6838\u9A8C\u65F6\u70B9"]],
    draft: [["path", "\u8DEF\u5F84\u7ED3\u8BBA\uFF08\u5B89\u5168\u8BC4\u4F30/\u6807\u51C6\u5408\u540C/\u8BA4\u8BC1/\u514D\u4E09\u673A\u5236\uFF09"], ["Art39", "Art.39 \u544A\u77E5\u4E0E\u5355\u72EC\u540C\u610F\u5F00\u9879"], ["Art55", "Art.55(4) \u5F71\u54CD\u8BC4\u4F30\u5F85\u529E"]],
    required: ["CIIO", "annualCount"],
    citations: "PIPL Art.4/28/38/39/40/55(4)\uFF1B\u51FA\u5883\u89C4\u5B9A Art.3/5/6/7/8/9"
  },
  "pipl-impact-assessment": {
    group: "PIPL",
    label: "PIPL 55-56 \u6761\u5F71\u54CD\u8BC4\u4F30\uFF08PIPIA\uFF09",
    facts: [["trigger5", "\u4E94\u5F3A\u5236\u89E6\u53D1\u5668\u9010\u9879\u4E8B\u5B9E\u4E0E\u4F9D\u636E"]],
    draft: [["purposeNecessity", "\u5904\u7406\u76EE\u7684\u5FC5\u8981\u5408\u6CD5\u8BC4\u4F30"], ["rightsRisk", "\u5BF9\u4E2A\u4EBA\u6743\u76CA\u5F71\u54CD\u4E0E\u5B89\u5168\u98CE\u9669"], ["measures", "\u4FDD\u62A4\u63AA\u65BD\u662F\u5426\u5408\u6CD5\u6709\u6548\u4E0E\u98CE\u9669\u5339\u914D"], ["residualAcceptance", "\u5269\u4F59\u98CE\u9669\u63A5\u53D7"], ["processingRecord", "\u5904\u7406\u8BB0\u5F55"], ["retention", "\u8BB0\u5F55\u4FDD\u5B58\uFF08\u4E0D\u5C11\u4E8E\u4E09\u5E74\uFF09"]],
    required: ["trigger5"],
    citations: "PIPL Art.55/56\uFF1BArt.5\uFF08\u8C41\u514D\u51FA\u5883\u4ECD\u8BC4\u4F30\uFF09"
  },
  "pipl-incident-notification": {
    group: "PIPL",
    label: "PIPL 57 \u6761\u4E8B\u4EF6\u901A\u77E5\u6811",
    facts: [["occurredOrMay", "\u5DF2\u53D1\u751F\u6216\u53EF\u80FD\u53D1\u751F\u6CC4\u9732"], ["type", "\u6CC4\u9732/\u7BE1\u6539/\u4E22\u5931\u7C7B\u578B\u4E0E\u8BC1\u636E"], ["remedial", "\u5DF2\u91C7\u53D6\u8865\u6551\u63AA\u65BD"], ["authority", "\u4E2A\u4EBA\u4FE1\u606F\u4FDD\u62A4\u90E8\u95E8/\u4E3B\u7BA1\u90E8\u95E8"], ["individualException", "Art.57 \u4F8B\u5916\uFF08\u63AA\u65BD\u6709\u6548\u907F\u514D\u635F\u5BB3\uFF09"], ["overlays", "\u884C\u4E1A\u53E0\u52A0\u671F\u9650"]],
    draft: [["notices", "\u90E8\u95E8\u901A\u77E5/\u4E2A\u4EBA\u901A\u77E5\u8349\u7A3F"], ["internalRecord", "\u5185\u90E8\u8BB0\u5F55"]],
    required: ["occurredOrMay", "authority"],
    citations: "PIPL Art.57 \u53CA\u5176\u4F8B\u5916"
  },
  "pipl-individual-rights-requests": {
    group: "PIPL",
    label: "PIPL 44-50 \u6761\u6743\u5229\u8BF7\u6C42\u5904\u7406",
    facts: [["receiptDate", "\u8BF7\u6C42\u6536\u4EF6\u65E5"], ["right", "\u4E3B\u5F20\u6743\u5229\uFF08Art.44\u201350\uFF09"], ["identityEvidence", "\u8EAB\u4EFD\u6838\u9A8C\u6B65\u9AA4\u4E0E\u8BC1\u636E"], ["Article47", "Art.47 \u5220\u9664\u4E8B\u7531\u6838\u5BF9"], ["refusalBasis", "\u62D2\u7EDD\u4F9D\u636E\uFF08Art.50 \u987B\u8BF4\u660E\uFF09"], ["deadlineSource", "\u671F\u9650\u6765\u6E90"]],
    draft: [["actualAction", "\u5B9E\u9645\u5904\u7406"], ["reply", "\u56DE\u590D\u8349\u7A3F"]],
    required: ["receiptDate", "right"],
    citations: "PIPL Art.44\u201350\u3001Art.47\u3001Art.50"
  },
  "gdpr-breach-notification": {
    group: "GDPR",
    label: "GDPR 33-34 \u6761\u6CC4\u9732\u901A\u77E5\u51B3\u7B56\u6811",
    facts: [["incident", "\u4E8B\u6545\u4E0E\u7C7B\u578B\uFF08\u4FDD\u5BC6/\u5B8C\u6574/\u53EF\u7528\uFF09"], ["awareness", "controller \u77E5\u6089\u65F6\u523B\uFF08ISO\uFF0C72h \u81EA\u6B64\u8D77\u7B97\uFF09"], ["timezone", "\u65F6\u533A"], ["risk", "\u98CE\u9669\u8BC4\u7EA7\uFF08\u65E0/\u6709/\u9AD8\u98CE\u9669\uFF09"]],
    draft: [["Article33", "\u76D1\u7BA1\u673A\u6784\u901A\u77E5\u8349\u7A3F\uFF08Art.33\uFF09"], ["Article34", "\u6570\u636E\u4E3B\u4F53\u6C9F\u901A\u5224\u5B9A\uFF08Art.34\uFF09"], ["phases", "\u5206\u9636\u6BB5\u8865\u5145"], ["register", "\u5185\u90E8\u767B\u8BB0\uFF08Art.33(5)\uFF09"], ["actualReceipt", "\u5B9E\u9645\u901A\u77E5/\u63A5\u6536\u8BB0\u5F55"]],
    required: ["awareness"],
    citations: "GDPR Art.4(12)/33/34\uFF1BEDPB Guidelines 9/2022"
  },
  "gdpr-data-subject-requests": {
    group: "GDPR",
    label: "GDPR \u6570\u636E\u4E3B\u4F53\u8BF7\u6C42\u5904\u7406\uFF08Art.12\u300115\u201322\uFF09",
    facts: [["originalReceipt", "\u539F\u59CB\u6536\u4EF6\u65E5\uFF08\u8865\u4EF6\u4E0D\u91CD\u7F6E\uFF09"], ["identityNeeded", "\u8EAB\u4EFD\u8865\u4EF6\u5FC5\u8981\u6027\uFF08EDPB 01/2022\uFF09"], ["right", "\u4E3B\u5F20\u6743\u5229\uFF08Art.15\u201322\uFF09"], ["exemption", "\u8C41\u514D/\u62D2\u7EDD\u4F9D\u636E"], ["exportSource", "\u5B9E\u9645\u6301\u6709\u7CFB\u7EDF\u5BFC\u51FA\u6765\u6E90"]],
    draft: [["monthDeadline", "\u4E00\u4E2A\u6708\u671F\u9650\uFF08\u670D\u52A1\u7AEF\u6309\u65E5\u5386\u6708\u8BA1\u7B97\uFF09"], ["extensionNotice", "\u5EF6\u957F\u544A\u77E5\uFF08\u9996\u6708\u5185\uFF09"], ["outcome", "\u5904\u7406\u7ED3\u679C"]],
    required: ["originalReceipt", "right"],
    citations: "GDPR Art.12/15\u201322\uFF1BEDPB Guidelines 01/2022\uFF1BReg (EEC) No 1182/71"
  },
  "gdpr-dpia": {
    group: "GDPR",
    label: "GDPR DPIA \u9608\u503C\u5224\u5B9A\u4E0E\u8D77\u8349\uFF08Art.35\uFF09",
    facts: [["thresholdRoutes", "WP248/Art.35(3) \u9608\u503C\u679D"], ["nationalList", "\u6210\u5458\u56FD\u76D1\u7BA1\u9ED1\u540D\u5355"], ["criteria9", "\u4E5D\u51C6\u5219\u9010\u9879"]],
    draft: [["pillars4", "Art.35(7) \u56DB\u6BB5\u8349\u7A3F"], ["DPO", "DPO \u610F\u89C1"], ["consultation", "Art.36 \u4E8B\u524D\u54A8\u8BE2\u5224\u5B9A"], ["residualRisk", "\u5269\u4F59\u98CE\u9669"]],
    required: ["thresholdRoutes"],
    citations: "GDPR Art.35(3)/35(7)/36\uFF1BWP248"
  },
  "eu-ai-act-triage": {
    group: "EU AI Act",
    label: "EU AI Act \u516B\u95EE\u5206\u6D41\uFF08Reg (EU) 2024/1689\uFF09",
    facts: [["systemPurpose", "\u7CFB\u7EDF\u7528\u9014"], ["definition", "\u662F\u5426 AI \u7CFB\u7EDF\uFF08Art.3(1)\uFF09"], ["prohibitions", "\u7981\u6B62\u884C\u4E3A\u6838\u5BF9\uFF08Art.5\uFF09"], ["highRisk", "\u9AD8\u98CE\u9669\uFF08Annex I/III\uFF09"], ["GPAI", "\u901A\u7528\u76EE\u7684\u6A21\u578B\uFF08Chapter V\uFF09"], ["transparency", "\u900F\u660E\u4E49\u52A1\uFF08Art.50\uFF09"], ["operator", "\u8FD0\u8425\u8005\u89D2\u8272\uFF08provider/deployer \u7B49\uFF09"], ["Article25", "Art.25 \u91CD\u8BA4\u5B9A"], ["FRIA", "\u57FA\u672C\u6743\u5229\u5F71\u54CD\u8BC4\u4F30\uFF08Art.27\uFF09"]],
    draft: [["dateMap", "\u4E49\u52A1\u56FE\u4E0E\u671F\u9650\uFF08\u6309\u5206\u6790\u65E5\u91CD\u7B97\u4FDD\u5386\u53F2\uFF09"]],
    required: ["definition"],
    citations: "Reg (EU) 2024/1689 Art.3(1)/5/6+Annex I/III/Ch.V/50/25/27"
  },
  "nis2-compliance-triage": {
    group: "NIS2",
    label: "NIS2 \u8303\u56F4\u4E0E\u4E49\u52A1\u5206\u8BCA\uFF08Directive (EU) 2022/2555\uFF09",
    facts: [["memberState", "\u6210\u5458\u56FD"], ["transposition", "\u8F6C\u7F6E\u72B6\u6001\uFF08\u7F6E\u524D\u5F85\u67E5\uFF09"], ["sector", "\u884C\u4E1A\uFF08Annex I/II\uFF09"], ["size", "\u89C4\u6A21\uFF08\u4EBA\u6570/\u8425\u4E1A\u989D\uFF09"], ["essentialOrImportant", "essential/important"], ["measures10", "Art.21(2) \u5341\u9879\u63AA\u65BD"], ["awareness", "\u4E8B\u4EF6\u77E5\u6089\u65F6\u523B"], ["parallelClocks", "\u5E76\u884C\u65F6\u949F\uFF08NIS2 \u4E0E GDPR \u72EC\u7ACB\uFF09"]],
    draft: [["management", "\u7BA1\u7406\u5C42\u4E49\u52A1\u4E0E\u7F5A\u5219\uFF08Art.20/34\uFF09"]],
    required: ["memberState", "sector"],
    citations: "NIS2 Art.2+Annex I/II\u300121(2)\u300123\u300120\u300134"
  }
};
var complianceGroupOf = (framework) => framework.startsWith("pipl") ? "PIPL" : framework.startsWith("gdpr") ? "GDPR" : framework === "eu-ai-act-triage" ? "EU AI Act" : "NIS2";
function CompliancePanel({ projectId, caseId }) {
  const [rows, setRows] = useState([]), [framework, setFramework] = useState(""), [selected, setSelected] = useState(null);
  const [wizard, setWizard] = useState(null), [editing, setEditing] = useState(null), [confirmSend, setConfirmSend] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    const q = new URLSearchParams({ caseId: caseId || "" });
    if (framework) q.set("framework", framework);
    const value = await api("/compliance/matters?" + q);
    setRows(value.matters);
  };
  const open = async (id) => {
    const value = await api("/compliance/matters/item?id=" + encodeURIComponent(id));
    setSelected(value.matter);
    setEditing(null);
    setConfirmSend(null);
  };
  useEffect(() => {
    run(refresh);
  }, [framework]);
  const groups = ["PIPL", "GDPR", "EU AI Act", "NIS2"];
  const wizardFields = wizard ? [...COMPLIANCE_METHOD_FIELDS[wizard.framework].facts, ...COMPLIANCE_METHOD_FIELDS[wizard.framework].draft] : [];
  const wizardStep = wizardFields[wizard?.step];
  const show = (matter) => setSelected(matter);
  const saveWizard = () => run(async () => {
    const value = await api("/compliance/matters", { framework: wizard.framework, title: wizard.title, caseId: caseId || "", facts: wizard.facts, draft: wizard.draft, createdBy: wizard.createdBy || "" });
    setWizard(null);
    show(value.matter);
    await refresh();
    setNotice("\u5408\u89C4\u4E8B\u9879\u5DF2\u5EFA\u7ACB\uFF1B\u7F3A\u5173\u952E\u4E8B\u5B9E\u5904\u4EE5\u7F3A\u53E3\u5361\u4FDD\u7559\uFF0C\u4E0D\u7ED9\u7ED3\u8BBA\u3002");
  });
  const saveEdit = () => run(async () => {
    try {
      const value = await api("/compliance/matters/update", { id: editing.id, expectedRevision: editing.revision, facts: editing.facts, draft: editing.draft, decision: editing.decision });
      show(value.matter);
      setEditing(null);
      await refresh();
      setNotice(value.matter.toVerify ? "\u5DF2\u4FDD\u5B58\uFF1B\u5B58\u5728 [TO VERIFY] \u5F85\u6838\u9879\uFF0C\u4E0D\u80FD\u6807\u8BB0\u5DF2\u51B3\u5B9A/\u5DF2\u5916\u53D1\u3002" : "\u5DF2\u4FDD\u5B58\u3002");
    } catch (e) {
      if (e.payload?.code === "revision_conflict") setError(e.message + "\uFF08\u5F53\u524D\u8868\u5355\u5DF2\u4FDD\u7559\uFF0C\u8BF7\u5237\u65B0\u6838\u5BF9\u540E\u518D\u63D0\u4EA4\uFF09");
      else throw e;
    }
  });
  const mark = (state) => run(async () => {
    const value = await api("/compliance/matters/update", { id: selected.id, expectedRevision: selected.revision, decision: { state, by: selected.decision?.by || "", note: selected.decision?.note || "" } });
    show(value.matter);
    setConfirmSend(null);
    await refresh();
    setNotice(state === "sent" ? "\u5DF2\u767B\u8BB0\u4E3A\u4EBA\u5DE5\u5916\u53D1\uFF1B\u53D1\u9001\u6CBF\u73B0\u90AE\u4EF6\u786E\u8BA4\u6D41\uFF0C\u7CFB\u7EDF\u4E0D\u81EA\u52A8\u5916\u53D1\u3002" : "\u5DF2\u767B\u8BB0\u4EBA\u5DE5\u51B3\u5B9A\u3002");
  });
  const download = () => run(async () => {
    const value = await api("/compliance/matters/export?" + new URLSearchParams({ caseId: caseId || "", ...framework ? { framework } : {} })), bytes = Uint8Array.from(atob(value.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: value.contentType })), a = document.createElement("a");
    a.href = url;
    a.download = value.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    setNotice(`\u5DF2\u5BFC\u51FA ${value.count} \u6761\u5408\u89C4\u4E8B\u9879\u6570\u636E\uFF08JSON\uFF09\uFF1B\u6587\u4E66\u751F\u6210\u7531 docs \u63D2\u4EF6\u5904\u7406\u3002`);
  });
  const fieldRow = (key, [name, tip], value, onChange) => h("label", { key, style: { display: "grid", gap: 4, marginBottom: 10 } }, h("span", null, name, COMPLIANCE_METHOD_FIELDS[framework || wizard?.framework]?.required.includes(key) ? " *" : ""), h("textarea", { "aria-label": name, rows: 2, value: value || "", onChange, style: { ...control, width: "100%", boxSizing: "border-box" } }), h("small", { style: { color: color.muted } }, "\u6CD5\u6E90\uFF1A" + tip, (value || "").includes("[TO VERIFY]") ? " \xB7 \u2691 TO VERIFY \u5F85\u6838" : ""));
  return h(
    "section",
    { "data-compliance-panel": true, style: { borderTop: "1px solid var(--ds-border)", paddingTop: 20, marginTop: 28 } },
    h("div", { className: "nonlit-actions", style: { justifyContent: "space-between" } }, h("h2", null, "\u5408\u89C4\u4E8B\u9879\uFF08PIPL / GDPR / EU AI Act / NIS2\uFF09"), h("div", { className: "nonlit-actions" }, button("\u5BFC\u51FA\u4E8B\u9879\u6570\u636E", download, busy), wizard && !wizard.hidden ? null : button(wizard ? "\u7EE7\u7EED\u672A\u5B8C\u6210\u7684\u65B0\u5EFA\u5411\u5BFC" : "\u65B0\u5EFA\u5408\u89C4\u4E8B\u9879", () => {
      if (wizard) {
        setWizard({ ...wizard, hidden: false });
        return;
      }
      setEditing(null);
      setWizard({ framework: "pipl-cross-border-triage", title: "", createdBy: "", step: 0, facts: {}, draft: {} });
    }, busy, { style: primaryControl }))),
    h("p", { className: "nonlit-muted" }, "\u6309\u539F\u65B9\u6CD5 SKILL \u8D44\u4EA7\u9010\u6B65\u95EE\u4E8B\u5B9E\uFF1B\u6BCF\u5B57\u6BB5\u5E26\u6CD5\u6E90\u5F15\u7528\uFF0C[TO VERIFY] \u5F85\u6838\u4E0D\u95ED\u5408\u7ED3\u8BBA\u3002\u4E0D\u81EA\u52A8\u5916\u53D1\u3001\u4E0D\u81EA\u52A8\u4E0B\u7ED3\u8BBA\uFF1B\u6587\u4E66\u7531 docs \u751F\u6210\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    wizard && !wizard.hidden ? h(
      "form",
      { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveWizard();
      } },
      h("div", { className: "nonlit-fields" }, h("label", null, "\u65B9\u6CD5", h("select", { "aria-label": "\u5408\u89C4\u65B9\u6CD5", value: wizard.framework, onChange: (e) => setWizard({ ...wizard, framework: e.target.value, step: 0, facts: {}, draft: {} }) }, Object.entries(COMPLIANCE_METHOD_FIELDS).map(([key, spec]) => h("option", { key, value: key }, complianceGroupOf(key) + " \xB7 " + spec.label)))), h("label", null, "\u4E8B\u9879\u6807\u9898", h("input", { "aria-label": "\u4E8B\u9879\u6807\u9898", required: true, value: wizard.title, onChange: (e) => setWizard({ ...wizard, title: e.target.value }) })), h("label", null, "\u7ECF\u529E\u4EBA", h("input", { "aria-label": "\u7ECF\u529E\u4EBA", value: wizard.createdBy, onChange: (e) => setWizard({ ...wizard, createdBy: e.target.value }) }))),
      wizardStep && h(
        "div",
        { style: { border: "1px solid var(--ds-border)", padding: 14, margin: "14px 0" } },
        h("p", { className: "nonlit-muted" }, `\u5411\u5BFC\u7B2C ${wizard.step + 1}/${wizardFields.length} \u6B65\uFF1A${wizard.step < COMPLIANCE_METHOD_FIELDS[wizard.framework].facts.length ? "\u4E8B\u5B9E" : "\u5224\u65AD\u8349\u7A3F"}\u5B57\u6BB5\uFF1B\u7559\u7A7A\u4FDD\u7559\u4E3A\u7F3A\u53E3\uFF0C\u4E0D\u95ED\u5408\u7ED3\u8BBA\u3002`),
        fieldRow(wizardStep[0], wizardStep, (wizard.step < COMPLIANCE_METHOD_FIELDS[wizard.framework].facts.length ? wizard.facts : wizard.draft)[wizardStep[0]], (e) => {
          const bucket = wizard.step < COMPLIANCE_METHOD_FIELDS[wizard.framework].facts.length ? "facts" : "draft";
          setWizard({ ...wizard, [bucket]: { ...wizard[bucket], [wizardStep[0]]: e.target.value } });
        }),
        h("div", { className: "nonlit-actions" }, button("\u4E0A\u4E00\u6B65", () => setWizard({ ...wizard, step: Math.max(0, wizard.step - 1) }), busy || wizard.step === 0), wizard.step < wizardFields.length - 1 ? button("\u4E0B\u4E00\u6B65", () => setWizard({ ...wizard, step: wizard.step + 1 }), busy) : null)
      ),
      h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u5408\u89C4\u4E8B\u9879"), button("\u6682\u5B58\u5E76\u8FD4\u56DE", () => setWizard({ ...wizard, hidden: true }), busy), button("\u653E\u5F03\u5411\u5BFC", () => {
        setWizard(null);
        setNotice("\u5411\u5BFC\u5DF2\u653E\u5F03\uFF0C\u672A\u5EFA\u7ACB\u4E8B\u9879\u3002");
      }, busy))
    ) : editing ? h(
      "form",
      { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveEdit();
      } },
      h("h3", null, "\u7F16\u8F91\uFF1A" + editing.title),
      [...COMPLIANCE_METHOD_FIELDS[editing.framework].facts, ...COMPLIANCE_METHOD_FIELDS[editing.framework].draft].map((pair) => {
        const isFact = COMPLIANCE_METHOD_FIELDS[editing.framework].facts.some((f) => f[0] === pair[0]);
        return fieldRow(pair[0], pair, (isFact ? editing.facts : editing.draft)[pair[0]], (e) => {
          if (isFact) setEditing({ ...editing, facts: { ...editing.facts, [pair[0]]: e.target.value } });
          else setEditing({ ...editing, draft: { ...editing.draft, [pair[0]]: e.target.value } });
        });
      }),
      h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u4FEE\u6539\uFF08\u7248\u672C\u6838\u5BF9\uFF09"), button("\u53D6\u6D88\u7F16\u8F91", () => setEditing(null), busy))
    ) : selected ? h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, button("\u8FD4\u56DE\u4E8B\u9879\u5217\u8868", () => {
        setSelected(null);
        setConfirmSend(null);
      }, busy), button("\u7F16\u8F91\u4E8B\u9879", () => setEditing({ ...selected, facts: { ...selected.facts }, draft: { ...selected.draft }, decision: { ...selected.decision } }), busy)),
      h("h3", null, selected.title),
      h("p", { className: "nonlit-muted" }, `${complianceGroupOf(selected.framework)} \xB7 ${COMPLIANCE_METHOD_FIELDS[selected.framework]?.label || selected.framework} \xB7 \u7248\u672C r${selected.revision} \xB7 ${selected.createdBy || "\u7ECF\u529E\u4EBA\u672A\u767B\u8BB0"}`),
      selected.computed?.breachDeadline && h("p", null, `72h \u65F6\u949F\uFF1A\u81EA\u77E5\u6089 ${selected.computed.breachDeadline.awareness} \u2192 \u671F\u9650 ${selected.computed.breachDeadline.deadline}\uFF08${selected.computed.breachDeadline.basis}\uFF09`),
      selected.computed?.monthDeadline && h("p", null, `\u4E00\u4E2A\u6708\u671F\u9650\uFF1A${selected.computed.monthDeadline.deadline}\uFF08${selected.computed.monthDeadline.basis}\uFF09`, selected.computed.extensionDeadline ? `\uFF1B\u6700\u8FDF\u5EF6\u957F\u81F3 ${selected.computed.extensionDeadline.deadline}` : ""),
      selected.gaps.length ? h("div", { role: "note", "aria-label": "\u7F3A\u53E3\u5361", style: { border: "1px solid var(--ds-danger)", padding: 12, margin: "12px 0" } }, h("strong", null, "\u7F3A\u53E3\uFF08\u4E0D\u95ED\u5408\u7ED3\u8BBA\uFF09\uFF1A"), h("p", null, selected.gaps.join("\u3001") + " \u672A\u6838\u5B9E\uFF1B\u8865\u9F50\u4E8B\u5B9E\u524D\u4E0D\u7ED9\u7ED3\u8BBA\u3001\u4E0D\u542F\u52A8\u65F6\u949F\u3002")) : h("p", { className: "nonlit-muted" }, "\u5173\u952E\u4E8B\u5B9E\u5DF2\u9F50\u3002"),
      selected.toVerify && h("p", { role: "note", style: { color: color.danger } }, "\u2691 \u5B58\u5728 [TO VERIFY] \u5F85\u6838\u9879\uFF1A\u4E0D\u80FD\u6807\u8BB0\u5DF2\u51B3\u5B9A/\u5DF2\u5916\u53D1\u3002"),
      [...COMPLIANCE_METHOD_FIELDS[selected.framework].facts, ...COMPLIANCE_METHOD_FIELDS[selected.framework].draft].map((pair) => {
        const isFact = COMPLIANCE_METHOD_FIELDS[selected.framework].facts.some((f) => f[0] === pair[0]);
        const value = (isFact ? selected.facts : selected.draft)[pair[0]];
        return h("div", { key: pair[0], style: { padding: "8px 0", borderBottom: "1px solid var(--ds-border)" } }, h("strong", null, pair[1] + "\uFF1A"), h("span", { style: { whiteSpace: "pre-wrap" } }, value || "\uFF08\u7559\u7A7A\u2014\u2014" + (selected.gaps.includes(pair[0]) ? "\u7F3A\u53E3" : "\u672A\u767B\u8BB0") + "\uFF09"), h("small", { style: { display: "block", color: color.muted } }, "\u6CD5\u6E90\uFF1A" + pair[1].match(/（([^）]+)）|（(.+)）$/)?.slice(1).filter(Boolean).join("") || "\u89C1\u65B9\u6CD5\u5361"), value && value.includes("[TO VERIFY]") && h("span", { style: { color: color.danger } }, " \u2691 TO VERIFY"));
      }),
      h("p", { className: "nonlit-muted" }, "\u4EBA\u5DE5\u6838\u9500\uFF1A"),
      h(
        "div",
        { className: "nonlit-actions" },
        button(selected.decision?.state === "decided" ? "\u5DF2\u51B3\u5B9A\uFF08r" + selected.revision + "\uFF09" : "\u6807\u8BB0\u5DF2\u51B3\u5B9A", () => mark("decided"), busy || selected.toVerify),
        selected.decision?.state === "sent" ? h("span", null, "\u5DF2\u767B\u8BB0\u4EBA\u5DE5\u5916\u53D1\uFF1Bdraft\u2260\u5DF2\u901A\u77E5\u2260\u5DF2\u9605\uFF0C\u56DE\u6267\u4EE5\u90AE\u4EF6\u4EFB\u52A1\u4E3A\u51C6\u3002") : button("\u6807\u8BB0\u5DF2\u5916\u53D1", () => setConfirmSend(true), busy || selected.toVerify),
        selected.decision?.note && h("span", { className: "nonlit-muted" }, "\u5907\u6CE8\uFF1A" + selected.decision.note)
      ),
      confirmSend && h("div", { role: "dialog", "aria-label": "\u786E\u8BA4\u5DF2\u5916\u53D1", style: { border: "1px solid var(--ds-accent)", padding: 12, marginTop: 10 } }, h("p", null, "\u786E\u8BA4\u8BE5\u4E8B\u9879\u7684\u4EBA\u5DE5\u5916\u53D1\u5DF2\u5B8C\u6210\uFF1F\u53D1\u9001\u6CBF\u73B0\u90AE\u4EF6\u786E\u8BA4/\u961F\u5217\u884C\u4E3A\uFF0C\u7CFB\u7EDF\u4E0D\u4EE3\u53D1\u3002"), h("div", { className: "nonlit-actions" }, button("\u786E\u8BA4\u767B\u8BB0\u5DF2\u5916\u53D1", () => mark("sent"), busy, { style: primaryControl }), button("\u53D6\u6D88", () => setConfirmSend(null), busy))),
      selected.decision?.state === "decided" && !["sent"].includes(selected.decision.state) && h("p", { className: "nonlit-muted" }, "\u5DF2\u51B3\u5B9A\u4E8B\u9879\u5C1A\u672A\u5916\u53D1\uFF1B\u5916\u53D1\u9700\u53E6\u884C\u4EBA\u5DE5\u786E\u8BA4\u3002")
    ) : h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, h("select", { "aria-label": "\u6309\u6846\u67B6\u7B5B\u9009\u5408\u89C4\u4E8B\u9879", value: framework, onChange: (e) => setFramework(e.target.value), style: control }, h("option", { value: "" }, "\u5168\u90E8\u6846\u67B6"), groups.map((g) => h("option", { key: g, value: g }, g)))),
      rows.length ? h("table", { "aria-label": "\u5408\u89C4\u4E8B\u9879\u8868", style: { width: "100%", borderCollapse: "collapse", marginTop: 12 } }, h("thead", null, h("tr", null, ["\u4E8B\u9879 / \u65B9\u6CD5", "\u6846\u67B6 / \u7248\u672C", "\u7F3A\u53E3\u4E0E\u5F85\u6838", "\u4EBA\u5DE5\u51B3\u5B9A"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, rows.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.title, () => run(() => open(row.id)), busy), h("div", { className: "nonlit-muted" }, COMPLIANCE_METHOD_FIELDS[row.framework]?.label || row.framework)), h("td", { style: leadCell }, complianceGroupOf(row.framework), h("div", { className: "nonlit-muted" }, "r" + row.revision)), h("td", { style: leadCell }, row.gaps.length ? "\u7F3A\u53E3\uFF1A" + row.gaps.join("\u3001") : "\u5173\u952E\u4E8B\u5B9E\u5DF2\u9F50", row.toVerify && h("div", { style: { color: color.danger } }, "\u2691 TO VERIFY")), h("td", { style: leadCell }, { decided: "\u5DF2\u51B3\u5B9A", sent: "\u5DF2\u767B\u8BB0\u5916\u53D1" }[row.decision?.state] || "\u672A\u6838\u9500"))))) : h("p", { className: "nonlit-muted" }, "\u5F53\u524D\u8303\u56F4\u8FD8\u6CA1\u6709\u5408\u89C4\u4E8B\u9879\uFF0C\u70B9\u51FB\u201C\u65B0\u5EFA\u5408\u89C4\u4E8B\u9879\u201D\u6309\u65B9\u6CD5\u9010\u6B65\u767B\u8BB0\u3002")
    )
  );
}
function PostClosingPanel({ projectId, caseId }) {
  const [deals, setDeals] = useState([]), [selected, setSelected] = useState(null), [form, setForm] = useState(null), [itemForm, setItemForm] = useState(null), [consentForm, setConsentForm] = useState(null), [contractForm, setContractForm] = useState(null), [uploadForm, setUploadForm] = useState(null), [candidates, setCandidates] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => setDeals((await api("/deals" + (caseId ? "?caseId=" + encodeURIComponent(caseId) : ""))).deals);
  const open = async (id) => setSelected(await api("/deals/item?id=" + encodeURIComponent(id)));
  useEffect(() => {
    run(refresh);
  }, [caseId]);
  const saveDeal = () => run(async () => {
    const value = await api("/deals/save", { ...form, caseId: caseId || "", closeDate: form.closeDate || "" });
    setForm(null);
    await open(value.deal.id);
    await refresh();
    setNotice("\u4EA4\u6613\u4E3B\u6863\u5DF2\u5EFA\u7ACB\uFF1BDay1/30/90/180 \u5EFA\u8BAE\u8BA1\u5212\u65E5\u671F\u7531\u4F60\u663E\u5F0F\u767B\u8BB0\uFF0C\u7CFB\u7EDF\u4E0D\u505A Day1+N \u6697\u6539\u3002");
  });
  const saveItem = () => run(async () => {
    await api("/deals/obligations", { dealId: selected.deal.id, description: itemForm.description, phase: itemForm.phase, owner: itemForm.owner, deadline: itemForm.deadline || "", deadlineBasis: itemForm.deadlineBasis, plannedOn: itemForm.plannedOn || "", status: itemForm.status || "not_started" });
    setItemForm(null);
    await open(selected.deal.id);
    setNotice("\u4EA4\u5272\u540E\u4E8B\u9879\u5DF2\u767B\u8BB0\uFF1A\u786C\u671F\u9650\u4E0E\u5EFA\u8BAE\u8BA1\u5212\u5206\u5F00\u4FDD\u5B58\u3002");
  });
  const saveConsent = () => run(async () => {
    await api("/deals/consents", { dealId: selected.deal.id, counterparty: consentForm.counterparty, contractType: consentForm.contractType || "", required: consentForm.required, paDeadline: consentForm.paDeadline || "", notes: consentForm.notes || "" });
    setConsentForm(null);
    await open(selected.deal.id);
    setNotice("\u540C\u610F\u884C\u5DF2\u767B\u8BB0\uFF1ARequired Consent \u5E26 PA \u786C\u65E5\u671F\uFF0CDesired \u65E0\u786C\u671F\u9650\u3002");
  });
  const saveContract = () => run(async () => {
    const value = await api("/deals/contracts", { dealId: selected.deal.id, name: contractForm.name, counterparty: contractForm.counterparty || "", contractType: contractForm.contractType || "", annualValueCents: contractForm.annualValue === "" ? null : centsOf(contractForm.annualValue), assignmentMechanism: contractForm.assignmentMechanism, mechanismNote: contractForm.mechanismNote || "", requiredConsent: contractForm.requiredConsent === true, documentId: contractForm.documentId || "", notes: contractForm.notes || "" });
    setContractForm(null);
    await open(selected.deal.id);
    setNotice(value.merged ? "\u540C\u952E\u5408\u540C\u5DF2\u5408\u5E76\u5230\u65E2\u6709\u884C\uFF08merged\uFF0C\u4E0D\u91CD\u590D\u63D2\u884C\uFF09\uFF0C\u603B\u6570\u53EF\u590D\u7B97\u3002" : "\u5408\u540C\u884C\u5DF2\u767B\u8BB0\uFF1Bsilent \u673A\u5236\u5F85\u6838\u9002\u7528\u6CD5\uFF0C\u7F3A\u539F\u6587\u6807 not_reviewed\u3002");
  });
  const runUpload = () => run(async () => {
    const updates = uploadForm.text.split("\n").map((row) => row.trim()).filter(Boolean).map((row) => {
      const [name, counterparty, status] = row.split("|").map((v) => (v || "").trim());
      return { name, counterparty, status: status || "" };
    });
    const value = await api("/deals/post-closing/update", { dealId: selected.deal.id, updates });
    setCandidates(value);
    setNotice("\u5019\u9009\u672A\u843D\u5E93\uFF1B\u76F8\u4F3C\u540D\u79F0\u884C\u987B\u56DE\u7A33\u5B9A ID \u6D88\u6B67\u540E\u9010\u6761\u786E\u8BA4\u3002");
  });
  const confirmCandidate = (candidate2) => run(async () => {
    const value = await api("/deals/post-closing/confirm", { dealId: selected.deal.id, confirmations: [{ ref: candidate2.ref, matchId: candidate2.matchId, matchKind: candidate2.matchKind, expectedRevision: candidate2.expectedRevision, status: candidate2.status || "in_progress" }] });
    const result = value.results[0];
    if (result.applied) {
      setCandidates((current) => ({ ...current, candidates: current.candidates.filter((row) => row !== candidate2) }));
      await open(selected.deal.id);
      setNotice("\u5019\u9009\u5DF2\u6309\u7A33\u5B9A ID + \u7248\u672C\u6838\u5BF9\u843D\u5E93\u3002");
    } else setError(result.message || "\u8BE5\u5019\u9009\u672A\u843D\u5E93");
  });
  const download = () => run(async () => {
    const value = await api("/deals/export?dealId=" + encodeURIComponent(selected.deal.id)), bytes = Uint8Array.from(atob(value.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: value.contentType })), a = document.createElement("a");
    a.href = url;
    a.download = value.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    setNotice("CSV \u5DF2\u6309\u73B0 csv_export_guard + RFC4180 \u8F6C\u4E49\u5BFC\u51FA\uFF08\u5408\u540C\u540D=HYPERLINK \u4E0E\u5E26\u9017\u53F7\u6362\u884C\u4EE5\u6587\u672C\u6253\u5F00\uFF0C\u91D1\u989D\u6574\u6570\u5206\uFF09\u3002");
  });
  const tierNames = { 1: "Tier 1 \xB7 Required Consents\uFF08\u786C\u65E5\u671F\uFF09", 2: "Tier 2 \xB7 Material\uFF08\u987B\u540C\u610F\uFF09", 3: "Tier 3 \xB7 CoC \u89E6\u53D1\u26A0\uFE0F", 4: "Tier 4 \xB7 \u81EA\u52A8\u8F6C\u8BA9", 0: "\u672A\u5BA1/not_reviewed" };
  return h(
    "section",
    { "data-post-closing-panel": true, style: { borderTop: "1px solid var(--ds-border)", paddingTop: 20, marginTop: 28 } },
    h("div", { className: "nonlit-actions", style: { justifyContent: "space-between" } }, h("h2", null, "\u4EA4\u5272\u540E\u6574\u5408\uFF08\u4E49\u52A1 / \u540C\u610F / \u8F6C\u8BA9\uFF09"), h("div", { className: "nonlit-actions" }, button("\u5237\u65B0\u4EA4\u6613", () => run(refresh), busy), button("\u65B0\u5EFA\u4EA4\u6613\u4E3B\u6863", () => {
      setForm({ title: "", target: "", closeDate: "", dealLead: "", outsideCounsel: "", requiredConsentsDeadline: "", repSurvivalExpires: "", escrowRelease: "", notes: "" });
      setSelected(null);
    }, busy, { style: primaryControl }))),
    h("p", { className: "nonlit-muted" }, "Required Consent \u786C\u65E5\u671F\u4E0E Desired \u5EFA\u8BAE\u5206\u5F00\uFF1BDay1/30/90/180 \u4E3A\u53EF\u7F16\u8F91\u5EFA\u8BAE\u8BA1\u5212\uFF08\u65E0\u81EA\u52A8 +N\uFF09\uFF1B\u4E0A\u4F20\u66F4\u65B0\u53EA\u63D0\u5019\u9009\u9010\u6761\u786E\u8BA4\uFF1BCSV/XLSX \u5BFC\u51FA\u8D70\u73B0 csv_export_guard\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    form ? h("form", { className: "nonlit-form", onSubmit: (e) => {
      e.preventDefault();
      saveDeal();
    } }, h("h3", null, "\u65B0\u5EFA\u4EA4\u6613\u4E3B\u6863"), h("div", { className: "nonlit-fields" }, h("label", null, "\u4EA4\u6613\u540D\u79F0", h("input", { "aria-label": "\u4EA4\u6613\u540D\u79F0", required: true, value: form.title, onChange: (e) => setForm({ ...form, title: e.target.value }) })), h("label", null, "\u76EE\u6807\u516C\u53F8", h("input", { "aria-label": "\u76EE\u6807\u516C\u53F8", value: form.target, onChange: (e) => setForm({ ...form, target: e.target.value }) })), h("label", null, "\u4EA4\u5272\u65E5", h("input", { "aria-label": "\u4EA4\u5272\u65E5", type: "date", value: form.closeDate, onChange: (e) => setForm({ ...form, closeDate: e.target.value }) })), h("label", null, "Required Consents \u786C\u671F\u9650", h("input", { "aria-label": "Required Consents \u786C\u671F\u9650", type: "date", value: form.requiredConsentsDeadline, onChange: (e) => setForm({ ...form, requiredConsentsDeadline: e.target.value }) }))), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u4EA4\u6613\u4E3B\u6863"), button("\u53D6\u6D88", () => setForm(null), busy))) : selected ? h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, button("\u8FD4\u56DE\u4EA4\u6613\u5217\u8868", () => {
        setSelected(null);
        setCandidates(null);
      }, busy), h("strong", null, selected.deal.title + " \xB7 " + (selected.deal.target || "\u76EE\u6807\u672A\u767B\u8BB0") + " \xB7 \u4EA4\u5272 " + (selected.deal.close_date || "\u672A\u767B\u8BB0")), button("\u5BFC\u51FA CSV\uFF08\u5B88\u536B\u8F6C\u4E49\uFF09", download, busy)),
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u5DE5\u4F5C\u8BA1\u5212\u4E0E\u8D2D\u7EA6\u4E49\u52A1"), button("\u767B\u8BB0\u4E8B\u9879", () => setItemForm({ description: "", phase: "day_1", owner: "", deadline: "", deadlineBasis: "best-practice", plannedOn: "", status: "not_started" }), busy)),
      h("table", { "aria-label": "\u4EA4\u5272\u540E\u4E8B\u9879\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u4E8B\u9879", "\u9636\u6BB5", "\u786C\u671F\u9650 / \u4F9D\u636E", "\u5EFA\u8BAE\u8BA1\u5212", "\u72B6\u6001"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, selected.items.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, h("strong", null, row.description), h("div", { className: "nonlit-muted" }, row.source || "\u6765\u6E90\u672A\u767B\u8BB0")), h("td", { style: leadCell }, row.phase), h("td", { style: leadCell }, row.deadline || "\u65E0\u786C\u671F\u9650", h("div", { className: "nonlit-muted" }, row.deadline_basis), row.depends_on && h("div", { className: "nonlit-muted" }, "\u4F9D\u8D56 " + row.depends_on)), h("td", { style: leadCell }, row.planned_on || "\u672A\u586B\uFF08\u4E0D\u6697\u6539\uFF09"), h("td", { style: leadCell }, row.status, row.blocker && h("div", { style: { color: color.danger } }, "\u963B\u585E\uFF1A" + row.blocker)))))),
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u540C\u610F\u8DDF\u8E2A"), button("\u767B\u8BB0\u540C\u610F", () => setConsentForm({ counterparty: "", contractType: "", required: true, paDeadline: "", notes: "" }), busy)),
      h("table", { "aria-label": "\u540C\u610F\u8DDF\u8E2A\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u76F8\u5BF9\u65B9", "Required / Desired", "PA \u786C\u65E5\u671F", "\u72B6\u6001"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, selected.consents.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, row.counterparty), h("td", { style: leadCell }, row.required ? "Required\uFF08PA schedule\uFF09" : "Desired\uFF08\u65E0 PA \u671F\u9650\uFF09"), h("td", { style: leadCell }, row.pa_deadline || "\u2014"), h("td", { style: leadCell }, row.status))))),
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u5408\u540C\u8F6C\u8BA9\u5206\u5C42"), button("\u767B\u8BB0\u5408\u540C", () => setContractForm({ name: "", counterparty: "", contractType: "", annualValue: "", assignmentMechanism: "not_reviewed", mechanismNote: "", requiredConsent: false, documentId: "", notes: "" }), busy)),
      h("table", { "aria-label": "\u5408\u540C\u8F6C\u8BA9\u5206\u5C42\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u5408\u540C / \u76F8\u5BF9\u65B9", "\u5C42\u7EA7", "\u8F6C\u8BA9\u673A\u5236\uFF08\u5F85\u6838\u65D7\uFF09", "\u72B6\u6001"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, selected.contracts.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, h("strong", null, row.name), h("div", { className: "nonlit-muted" }, row.counterparty)), h("td", { style: leadCell }, tierNames[row.tier] || "Tier " + row.tier), h("td", { style: leadCell }, row.assignment_mechanism, row.basis_pending && h("span", { style: { color: color.danger } }, " \u2691\u5F85\u6838"), row.annual_value_cents !== null && h("div", { className: "nonlit-muted" }, "\u5E74\u503C " + money(row.annual_value_cents) + "\u5143\uFF08\u6574\u6570\u5206\uFF09")), h("td", { style: leadCell }, row.status, row.coc_triggered && h("div", { style: { color: color.danger } }, "CoC \u53EF\u80FD\u5DF2\u89E6\u53D1\uFF1A\u7ACB\u5373\u8054\u7CFB\u76F8\u5BF9\u65B9")))))),
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u4E0A\u4F20\u72B6\u6001\u66F4\u65B0"), button("\u7C98\u8D34\u66F4\u65B0\u884C", () => setUploadForm({ text: "" }), busy)),
      uploadForm ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        runUpload();
      } }, h("p", { className: "nonlit-muted" }, "\u6BCF\u884C\u4E00\u6761\uFF1A\u540D\u79F0|\u76F8\u5BF9\u65B9|\u65B0\u72B6\u6001\u3002\u6309\u7A33\u5B9A ID \u7CBE\u786E\u5339\u914D\uFF1B\u76F8\u4F3C\u540D\u79F0\u8FD4\u56DE\u5F85\u6D88\u6B67\u5019\u9009\u3002"), h("textarea", { "aria-label": "\u4E0A\u4F20\u66F4\u65B0\u884C", rows: 4, required: true, value: uploadForm.text, onChange: (e) => setUploadForm({ text: e.target.value }) }), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u751F\u6210\u5019\u9009\uFF08\u4E0D\u843D\u5E93)"), button("\u53D6\u6D88", () => {
        setUploadForm(null);
        setCandidates(null);
      }, busy))) : null,
      candidates && h(
        "div",
        { style: { border: "1px solid var(--ds-border)", padding: 14, marginTop: 12 } },
        h("h4", null, "\u66F4\u65B0\u5019\u9009\uFF08\u9010\u6761\u786E\u8BA4\uFF09"),
        candidates.candidates.map((candidate2, index) => h("div", { key: index, style: { padding: "8px 0", borderBottom: "1px solid var(--ds-border)" } }, h("strong", null, candidate2.ref + "\uFF1A" + candidate2.status), " ", candidate2.matchId && h("span", { className: "nonlit-muted" }, "\u7A33\u5B9A ID " + candidate2.matchId), candidate2.status !== "matched" && h("p", { className: "nonlit-muted" }, candidate2.reason), candidate2.suggestions && h("p", { className: "nonlit-muted" }, "\u76F8\u8FD1\uFF1A" + candidate2.suggestions.map((row) => row.id + " " + row.label).join("\uFF1B")), candidate2.status === "matched" && button("\u786E\u8BA4\u843D\u5E93", () => confirmCandidate({ ...candidate2, expectedRevision: 1 }), busy, { style: primaryControl })), candidate.status === "matched" && h("div", { className: "nonlit-actions", style: { marginTop: 6 } }, [...selected.items, ...selected.consents, ...selected.contracts].filter((row) => row.id === candidate.matchId).map((row) => button("\u786E\u8BA4 " + row.id + "\uFF08r" + row.revision + "\uFF09", () => confirmCandidate({ ...candidate, expectedRevision: row.revision }), busy, { style: primaryControl })))),
        h("p", { className: "nonlit-muted" }, "\u5E94\u7528 " + candidates.applied + " \u6761\uFF1B\u603B\u6570\u4EE5\u660E\u7EC6\u53EF\u590D\u7B97\u3002")
      )
    ) : h("div", null, deals.length ? h("table", { "aria-label": "\u4EA4\u6613\u4E3B\u6863\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u4EA4\u6613 / \u76EE\u6807", "\u4EA4\u5272\u65E5", "Required \u786C\u671F\u9650"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, deals.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.title, () => run(() => open(row.id)), busy), h("div", { className: "nonlit-muted" }, row.target)), h("td", { style: leadCell }, row.close_date || "\u672A\u767B\u8BB0"), h("td", { style: leadCell }, row.required_consents_deadline || "\u672A\u767B\u8BB0"))))) : h("p", { className: "nonlit-muted" }, "\u672C\u9879\u76EE\u8FD8\u6CA1\u6709\u4EA4\u6613\u4E3B\u6863\uFF1B\u65B0\u5EFA\u540E\u6309\u539F tracker \u65B9\u6CD5\u5206\u5C42\u767B\u8BB0\u4E49\u52A1/\u540C\u610F/\u5408\u540C\u3002"))
  );
}
function DisclosureSchedulePanel({ projectId, caseId }) {
  const [deals, setDeals] = useState([]), [dealId, setDealId] = useState(""), [schedule, setSchedule] = useState(null), [prongForm, setProngForm] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    run(async () => setDeals((await api("/deals" + (caseId ? "?caseId=" + encodeURIComponent(caseId) : ""))).deals));
  }, [caseId]);
  const load = () => run(async () => setSchedule((await api("/deals/schedule?dealId=" + encodeURIComponent(dealId))).schedule));
  const download = () => run(async () => {
    const value = await api("/deals/schedule?dealId=" + encodeURIComponent(dealId) + "&format=csv"), bytes = Uint8Array.from(atob(value.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: value.contentType })), a = document.createElement("a");
    a.href = url;
    a.download = value.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    setNotice("\u5916\u53D1 schedule CSV \u5DF2\u6309\u73B0 csv_export_guard \u8F6C\u4E49\u3002");
  });
  const saveProng = () => run(async () => {
    await api("/deals/prongs", { dealId, contractId: prongForm.contractId, prong: prongForm.prong, verdict: prongForm.verdict, reason: prongForm.reason || "", evidence: prongForm.evidence || "", readState: prongForm.readState });
    setProngForm(null);
    await load();
    setNotice("prong \u5224\u5B9A\u5DF2\u767B\u8BB0\uFF1B\u672A\u8BFB/\u53E3\u5934/side letter \u4FDD unknown \u5F85\u6838\u3002");
  });
  return h(
    "section",
    { "data-disclosure-schedule-panel": true, style: { borderTop: "1px solid var(--ds-border)", paddingTop: 20, marginTop: 28 } },
    h("h2", null, "\u91CD\u5927\u5408\u540C\u62AB\u9732\u6E05\u5355\uFF08\u9010 prong\uFF09"),
    h("p", { className: "nonlit-muted" }, "\u6309 PA Material Contract \u5B9A\u4E49\u9010 prong \u673A\u68B0\u5224\u5B9A yes/no/unknown + \u89E6\u53D1\u7406\u7531 + \u8BC1\u636E\uFF1B\u5916\u53D1 schedule \u4E0E\u5185\u90E8 consent overlay \u5206\u6210\u54C1\u540C\u6E90\u540C\u7248\u672C\uFF1B\u6E05\u5355\u4E0D\u662F\u7B2C\u4E8C\u5408\u540C\u5E93\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    h("div", { className: "nonlit-actions" }, h("select", { "aria-label": "\u9009\u62E9\u4EA4\u6613", value: dealId, onChange: (e) => {
      setDealId(e.target.value);
      setSchedule(null);
    } }, h("option", { value: "" }, "\u9009\u62E9\u4EA4\u6613"), deals.map((row) => h("option", { key: row.id, value: row.id }, row.title))), button("\u751F\u6210\u6E05\u5355\u9884\u89C8", load, busy || !dealId, { style: primaryControl })),
    schedule ? h(
      "div",
      null,
      h("p", { className: "nonlit-muted" }, "\u7248\u672C " + schedule.scheduleVersion + " \xB7 \u5408\u540C " + schedule.counts.contracts + " \u6761 \xB7 \u672A\u5BA1 " + schedule.counts.notReviewed + " \u6761" + (schedule.caveat ? " \xB7 " + schedule.caveat : "")),
      h("h3", null, "\u5916\u53D1 schedule\uFF08\u65E0\u5185\u90E8 consent \u8BC4\u4F30\uFF09"),
      h("table", { "aria-label": "\u5916\u53D1\u62AB\u9732\u6E05\u5355\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u6E05\u5355\u7F16\u53F7", "\u5408\u540C / \u76F8\u5BF9\u65B9", "\u547D\u4E2D prong", "unknown prong", "\u4EA4\u53C9\u5F15\u7528", "\u6765\u6E90\u884C"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, schedule.external.rows.map((row) => h("tr", { key: row.scheduleNumber }, h("td", { style: leadCell }, row.scheduleNumber), h("td", { style: leadCell }, h("strong", null, row.contractName), h("div", { className: "nonlit-muted" }, row.counterparty)), h("td", { style: leadCell }, row.prongsMet.join("\uFF1B") || "\u2014"), h("td", { style: leadCell }, row.prongsUnknown.length ? h("span", { style: { color: color.danger } }, row.prongsUnknown.join("\uFF1B")) : "\u2014"), h("td", { style: leadCell }, row.crossRefs || "\u2014"), h("td", { style: leadCell }, row.documentId || row.sourceRow || "\u2014"))))),
      h("div", { className: "nonlit-actions", style: { marginTop: 10 } }, button("\u4E0B\u8F7D\u5916\u53D1 CSV", download, busy), h("pre", { "aria-label": "\u5916\u53D1CSV\u9884\u89C8", style: { whiteSpace: "pre-wrap", font: "inherit", border: "1px solid var(--ds-border)", padding: 10, maxHeight: 160, overflow: "auto", flex: 1 } }, schedule.external.csv)),
      h("h3", { style: { marginTop: 16 } }, "\u5185\u90E8 consent overlay\uFF08\u4E0D\u5916\u53D1\uFF09"),
      h("table", { "aria-label": "\u5185\u90E8\u540C\u610F\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u76F8\u5BF9\u65B9", "Required", "\u786C\u65E5\u671F", "\u72B6\u6001", "\u8D1F\u8D23\u4EBA"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, schedule.internal.consentOverlay.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, row.counterparty), h("td", { style: leadCell }, row.required ? "\u662F" : "\u5426"), h("td", { style: leadCell }, row.paDeadline || "\u2014"), h("td", { style: leadCell }, row.status), h("td", { style: leadCell }, row.assignedTo || "\u2014"))))),
      h("h3", { style: { marginTop: 16 } }, "\u9010 prong \u5224\u5B9A"),
      h("div", { className: "nonlit-actions" }, button("\u767B\u8BB0 prong \u5224\u5B9A", () => setProngForm({ contractId: schedule.external.rows[0]?.documentId || "", prong: "", verdict: "unknown", reason: "", evidence: "", readState: "unread" }), busy)),
      prongForm ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveProng();
      } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u5408\u540C\u7A33\u5B9A ID", h("input", { "aria-label": "\u5408\u540C\u7A33\u5B9A ID", required: true, value: prongForm.contractId, onChange: (e) => setProngForm({ ...prongForm, contractId: e.target.value }) })), h("label", null, "prong\uFF08PA \u5B9A\u4E49\u5206\u652F\u540D\uFF09", h("input", { "aria-label": "prong", required: true, value: prongForm.prong, onChange: (e) => setProngForm({ ...prongForm, prong: e.target.value }) })), h("label", null, "\u5224\u5B9A", h("select", { "aria-label": "\u5224\u5B9A", value: prongForm.verdict, onChange: (e) => setProngForm({ ...prongForm, verdict: e.target.value }) }, h("option", { value: "yes" }, "yes"), h("option", { value: "no" }, "no"), h("option", { value: "unknown" }, "unknown\uFF08\u4FDD\u5F85\u6838\uFF09"))), h("label", null, "\u8BFB\u53D6\u72B6\u6001", h("select", { "aria-label": "\u8BFB\u53D6\u72B6\u6001", value: prongForm.readState, onChange: (e) => setProngForm({ ...prongForm, readState: e.target.value }) }, h("option", { value: "read" }, "\u5DF2\u8BFB\u539F\u6587"), h("option", { value: "unread" }, "\u672A\u8BFB"), h("option", { value: "oral" }, "\u53E3\u5934\u7EA6\u5B9A"), h("option", { value: "side-letter" }, "side letter"))), h("label", null, "\u89E6\u53D1\u7406\u7531", h("input", { "aria-label": "\u89E6\u53D1\u7406\u7531", value: prongForm.reason, onChange: (e) => setProngForm({ ...prongForm, reason: e.target.value }) })), h("label", null, "\u8BC1\u636E\uFF08\u6765\u6E90\u884C\uFF09", h("input", { "aria-label": "\u8BC1\u636E", value: prongForm.evidence, onChange: (e) => setProngForm({ ...prongForm, evidence: e.target.value }) }))), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58 prong \u5224\u5B9A"), button("\u53D6\u6D88", () => setProngForm(null), busy))) : null,
      h("table", { "aria-label": "prong\u5224\u5B9A\u8868", style: { width: "100%", borderCollapse: "collapse", marginTop: 12 } }, h("thead", null, h("tr", null, ["\u5408\u540C ID", "prong", "\u5224\u5B9A", "\u5F85\u6838", "\u7406\u7531 / \u8BC1\u636E"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, schedule.internal.consentEvaluation.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, row.name), h("td", { style: leadCell }, row.mechanism, row.basisPending && h("span", { style: { color: color.danger } }, " \u2691"), h("div", { className: "nonlit-muted" }, row.legalBasis || "\u9002\u7528\u6CD5\u5F85\u67E5")), h("td", { style: leadCell }, "tier " + row.tier), h("td", { style: leadCell }, row.cocTriggered ? "CoC\u26A0\uFE0F" : "\u2014"), h("td", { style: leadCell }, row.mechanismNote || "\u2014")))))
    ) : h("p", { className: "nonlit-muted" }, dealId ? "\u70B9\u51FB\u300C\u751F\u6210\u6E05\u5355\u9884\u89C8\u300D\u6309\u73B0\u884C PA \u5B9A\u4E49\u51FA\u5185\u5916\u4E24\u7248\u3002" : "\u5148\u9009\u62E9\u4EA4\u6613\u4E3B\u6863\u3002")
  );
}
function InvestigationPanel({ projectId, caseId }) {
  const [rows, setRows] = useState([]), [selected, setSelected] = useState(null), [form, setForm] = useState(null), [batchForm, setBatchForm] = useState(null), [entryForm, setEntryForm] = useState(null), [keywords, setKeywords] = useState(""), [scan, setScan] = useState(null), [memo, setMemo] = useState(null), [audience, setAudience] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => setRows((await api("/investigations")).investigations || []);
  const open = async (id) => {
    const value = await api("/investigations/item?id=" + encodeURIComponent(id));
    setSelected(value);
    setScan(null);
    setMemo(null);
    setAudience(null);
    setBatchForm(null);
    setEntryForm(null);
  };
  useEffect(() => {
    run(refresh);
  }, []);
  const stateNames = { unread: "\u672A\u8BFB", readable: "\u53EF\u8BFB", failed: "\u65E0\u6CD5\u8BFB\uFF08\u4E0D\u8BA1\u5DF2\u5BA1\uFF09", surfaced: "\u5DF2\u6D6E\u51FA", "reviewed-no-significance": "\u5DF2\u8BFB\xB7\u65E0\u663E\u8457\u9879" };
  const saveMatter = () => run(async () => {
    const value = await api("/investigations", { matterName: form.matterName, allegation: form.allegation, complainant: form.complainant || "", respondent: form.respondent || "", investigationType: form.investigationType || "", attorneyDirected: form.attorneyDirected, jurisdiction: form.jurisdiction || "", caseId: caseId || "" });
    setForm(null);
    await open(value.investigation.id);
    await refresh();
    setNotice("\u8C03\u67E5\u4E8B\u9879\u5DF2\u5EFA\u7ACB\uFF1B\u7279\u6743\u72B6\u6001\u4E00\u5F8B\u5F85\u6838\uFF08\u6807\u8BB0\u4E0D\u521B\u9020\u7279\u6743\uFF09\u3002");
  });
  const saveBatch = () => run(async () => {
    const documents = batchForm.text.split("\n").map((row) => row.trim()).filter(Boolean).map((row) => {
      const [name, state, ...rest] = row.split("|");
      return { name: (name || "").trim(), state: (state || "readable").trim(), text: rest.join("|") };
    });
    const value = await api("/investigations/documents/batch", { investigationId: selected.investigation.id, documents });
    setSelected(value);
    setBatchForm(null);
    setNotice("\u6279\u6B21\u5DF2\u9010\u4EF6\u767B\u8BB0\uFF1A\u65E0\u6CD5\u8BFB\uFF08failed\uFF09\u4E0D\u8BA1\u5DF2\u5BA1\u5206\u6BCD\u3002");
  });
  const runScan = () => run(async () => {
    const value = await api("/investigations/keywords/scan", { investigationId: selected.investigation.id, keywords: keywords.split(/[，,]/).map((row) => row.trim()).filter(Boolean) });
    setScan(value);
    setNotice("\u5173\u952E\u8BCD\u53EA\u4EA7\u5019\u9009\uFF08\u6BCF\u6761\u5E26\u6587\u6863 ID\uFF09\uFF1Bsurfaced \u7531\u4F60\u9010\u6761\u786E\u8BA4\u3002");
  });
  const markState = (documentId, state) => run(async () => {
    const row = selected.coverage.rows.find((item) => item.id === documentId);
    setSelected(await api("/investigations/documents/state", { id: documentId, expectedRevision: row.revision, state }));
    setNotice("\u5DF2\u66F4\u65B0 " + documentId + " \u2192 " + state);
  });
  const saveEntry = () => run(async () => {
    await api("/investigations/entries", { investigationId: selected.investigation.id, entryType: entryForm.entryType, summary: entryForm.summary, sourceId: entryForm.sourceId || "", sourceRevision: entryForm.sourceRevision || "", source: entryForm.source || "", sourceType: entryForm.sourceType || "", issues: entryForm.issues.split(/[，,]/).map((row) => row.trim()).filter(Boolean), significance: entryForm.significance, quote: entryForm.quote || "", contradictsEntry: entryForm.contradictsEntry || "", pullCriterion: entryForm.pullCriterion || "" });
    setEntryForm(null);
    const value = await api("/investigations/item?id=" + encodeURIComponent(selected.investigation.id));
    setSelected(value);
    setNotice("\u65E5\u5FD7\u5DF2\u8FFD\u52A0\uFF1B\u77DB\u76FE\u7528 contradicts_entry \u5E76\u5217\uFF0C\u4E0D\u62B9\u5E73\u3002");
  });
  const makeMemo = () => run(async () => setMemo(await api("/investigations/memo", { investigationId: selected.investigation.id, basedOnRevision: memo?.memo.basedOnRevision || 0 })));
  const makeAudience = (value) => run(async () => {
    const result = await api("/investigations/audience", { investigationId: selected.investigation.id, audience: value });
    setAudience(result);
    setNotice(value === "hr" ? "HR \u7248\u5DF2\u9690\u85CF\u5185\u90E8 entry ID \u4E0E\u6CD5\u5F8B\u5370\u8C61\uFF1B\u53EF\u9006 manifest \u5DF2\u968F\u4EA7\u7269\u4FDD\u5B58\u3002" : value === "leadership" ? "\u7BA1\u7406\u5C42\u7248\u53EA\u542B\u6CBB\u7406\u89C6\u89D2\u3002" : "\u5916\u90E8\u5F8B\u5E08\u7248\u5E26\u5B8C\u6574\u6E90\u94FE\u3002");
  });
  return h(
    "section",
    { "data-investigation-panel": true, style: { borderTop: "1px solid var(--ds-border)", paddingTop: 20, marginTop: 28 } },
    h("div", { className: "nonlit-actions", style: { justifyContent: "space-between" } }, h("h2", null, "\u5185\u90E8\u8C03\u67E5\uFF08\u4E94\u6A21\u5F0F\uFF09"), button("\u65B0\u5EFA\u8C03\u67E5", () => setForm({ matterName: "", allegation: "", complainant: "", respondent: "", investigationType: "HR", attorneyDirected: "unknown", jurisdiction: "" }), busy, { style: primaryControl })),
    h("p", { className: "nonlit-muted" }, "\u6BCF\u6279\u6587\u6863\u9010\u4EF6\u767B\u8BB0\uFF08\u65E0\u6CD5\u8BFB\u4E0D\u8BA1\u5DF2\u5BA1\uFF09\uFF1B\u5173\u952E\u8BCD\u4EC5\u5019\u9009\uFF1Bmemo \u6309\u95EE\u9898\u5F52\u7EB3\u3001\u77DB\u76FE\u5E76\u5217\uFF1BHR/\u7BA1\u7406\u5C42/\u5916\u90E8\u5F8B\u5E08\u4E09\u6863\u4FE1\u606F\u8303\u56F4\uFF1B\u7279\u6743\u4E00\u5F8B\u5F85\u6838\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    form ? h("form", { className: "nonlit-form", onSubmit: (e) => {
      e.preventDefault();
      saveMatter();
    } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u4E8B\u9879\u540D", h("input", { "aria-label": "\u8C03\u67E5\u4E8B\u9879\u540D", required: true, value: form.matterName, onChange: (e) => setForm({ ...form, matterName: e.target.value }) })), h("label", null, "\u6307\u63A7\uFF08plain terms\uFF09", h("input", { "aria-label": "\u6307\u63A7", required: true, value: form.allegation, onChange: (e) => setForm({ ...form, allegation: e.target.value }) })), h("label", null, "\u5F8B\u5E08\u4E3B\u5BFC\uFF08\u8BB0\u5F55\u4E8B\u5B9E\uFF09", h("select", { "aria-label": "\u5F8B\u5E08\u4E3B\u5BFC", value: form.attorneyDirected, onChange: (e) => setForm({ ...form, attorneyDirected: e.target.value }) }, h("option", { value: "yes" }, "yes"), h("option", { value: "no" }, "no\uFF08privilege \u98CE\u9669\u5148\u884C\u65D7\uFF09"), h("option", { value: "unknown" }, "unknown"))), h("label", null, "\u6CD5\u57DF", h("input", { "aria-label": "\u6CD5\u57DF", value: form.jurisdiction, onChange: (e) => setForm({ ...form, jurisdiction: e.target.value }) }))), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u5EFA\u7ACB\u8C03\u67E5"), button("\u53D6\u6D88", () => setForm(null), busy))) : selected ? h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, button("\u8FD4\u56DE\u8C03\u67E5\u5217\u8868", () => setSelected(null), busy), h("strong", null, selected.investigation.matter_name), h("span", { className: "nonlit-muted" }, " \xB7 \u6CD5\u57DF " + selected.investigation.jurisdiction + " \xB7 \u7279\u6743 " + selected.investigation.privilege_status)),
      h("div", { className: "nonlit-actions", style: { marginTop: 14 } }, h("h3", null, "\u6750\u6599\u8986\u76D6"), button("\u6279\u6B21\u767B\u8BB0", () => setBatchForm({ text: "" }), busy)),
      h("p", { className: "nonlit-muted" }, `\u603B ${selected.coverage.total} \xB7 \u5DF2\u8BFB\u5206\u6BCD ${selected.coverage.readable + selected.coverage.surfaced + selected.coverage.reviewedNoSignificance}\uFF08\u53EF\u8BFB ${selected.coverage.readable} / \u6D6E\u51FA ${selected.coverage.surfaced} / \u65E0\u663E\u8457 ${selected.coverage.reviewedNoSignificance}\uFF09 \xB7 \u65E0\u6CD5\u8BFB ${selected.coverage.failed}\uFF08\u4E0D\u8BA1\u5DF2\u5BA1\uFF09`),
      batchForm ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveBatch();
      } }, h("p", { className: "nonlit-muted" }, "\u6BCF\u884C\u4E00\u6761\uFF1A\u540D\u79F0|\u72B6\u6001(readable/failed)|\u5168\u6587\u6587\u672C\uFF08\u53EF\u7A7A\u4F46 failed \u5916\u987B\u6709\u6765\u6E90\uFF09\u3002"), h("textarea", { "aria-label": "\u6279\u6B21\u767B\u8BB0\u884C", rows: 4, required: true, value: batchForm.text, onChange: (e) => setBatchForm({ text: e.target.value }) }), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u9010\u4EF6\u843D\u8D26"), button("\u53D6\u6D88", () => setBatchForm(null), busy))) : null,
      h("table", { "aria-label": "\u9010\u4EF6\u8986\u76D6\u8868", style: { width: "100%", borderCollapse: "collapse", marginTop: 10 } }, h("thead", null, h("tr", null, ["\u6750\u6599", "\u72B6\u6001", "\u64CD\u4F5C"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, selected.coverage.rows.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, h("strong", null, row.name), h("div", { className: "nonlit-muted" }, row.source_id || "\u65E0\u7A33\u5B9A ID")), h("td", { style: leadCell }, stateNames[row.state] || row.state), h("td", { style: leadCell }, ["readable", "surfaced"].includes(row.state) ? button("\u6807\u65E0\u663E\u8457\u9879", () => markState(row.id, "reviewed-no-significance"), busy) : row.state === "unread" ? button("\u6807\u53EF\u8BFB", () => markState(row.id, "readable"), busy) : null))))),
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u5173\u952E\u8BCD\u7B5B\u9009\uFF08\u4EC5\u5019\u9009\uFF09"), h("input", { "aria-label": "\u5173\u952E\u8BCD", placeholder: "\u9017\u53F7\u5206\u9694", value: keywords, onChange: (e) => setKeywords(e.target.value), style: control }), button("\u8DD1\u626B\u63CF", runScan, busy || !keywords.trim())),
      scan && h("div", { style: { border: "1px solid var(--ds-border)", padding: 12, marginTop: 10 } }, h("p", { className: "nonlit-muted" }, "\u547D\u4E2D " + scan.hits.length + " \u6761 / \u672A\u547D\u4E2D\u5DF2\u8BFB " + scan.missed.length + " \u6761\uFF1B\u672A\u547D\u4E2D\u2260\u65E0\u9057\u6F0F\u4E8B\u5B9E\u3002"), scan.hits.map((hit) => h("div", { key: hit.documentId, style: { padding: "6px 0" } }, h("strong", null, hit.name), h("span", { className: "nonlit-muted" }, " \xB7 ID " + hit.documentId + " \xB7 \u547D\u4E2D " + hit.matched.join("\u3001")), hit.state !== "surfaced" && button("\u786E\u8BA4\u4E3A\u6D6E\u51FA", () => markState(hit.documentId, "surfaced"), busy)))),
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u8C03\u67E5\u65E5\u5FD7"), button("\u8FFD\u52A0\u6761\u76EE", () => setEntryForm({ entryType: "document", summary: "", sourceId: "", sourceRevision: "", source: "", sourceType: "", issues: "", significance: "medium", quote: "", contradictsEntry: "", pullCriterion: "" }), busy)),
      entryForm ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveEntry();
      } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u6761\u76EE\u7C7B\u578B", h("select", { "aria-label": "\u6761\u76EE\u7C7B\u578B", value: entryForm.entryType, onChange: (e) => setEntryForm({ ...entryForm, entryType: e.target.value }) }, h("option", { value: "interview" }, "\u8BBF\u8C08"), h("option", { value: "document" }, "\u6750\u6599"), h("option", { value: "attorney-note" }, "\u5F8B\u5E08\u5224\u65AD"), h("option", { value: "gap" }, "\u7F3A\u53E3"))), h("label", null, "\u7A33\u5B9A\u6750\u6599 ID\uFF08\u6750\u6599\u7C7B\u5FC5\u586B\uFF09", h("input", { "aria-label": "\u7A33\u5B9A\u6750\u6599 ID", value: entryForm.sourceId, onChange: (e) => setEntryForm({ ...entryForm, sourceId: e.target.value }) })), h("label", null, "\u6750\u6599\u7248\u672C", h("input", { "aria-label": "\u6750\u6599\u7248\u672C", value: entryForm.sourceRevision, onChange: (e) => setEntryForm({ ...entryForm, sourceRevision: e.target.value }) })), h("label", null, "\u77DB\u76FE\u6761\u76EE ID", h("input", { "aria-label": "\u77DB\u76FE\u6761\u76EE", value: entryForm.contradictsEntry, onChange: (e) => setEntryForm({ ...entryForm, contradictsEntry: e.target.value }) })), h("label", null, "\u663E\u8457\u5EA6", h("select", { "aria-label": "\u663E\u8457\u5EA6", value: entryForm.significance, onChange: (e) => setEntryForm({ ...entryForm, significance: e.target.value }) }, h("option", { value: "high" }, "high"), h("option", { value: "medium" }, "medium"), h("option", { value: "background" }, "background")))), h("label", null, "\u589E\u91CF\u6458\u8981\uFF082\u20135 \u53E5\uFF09", h("textarea", { "aria-label": "\u589E\u91CF\u6458\u8981", required: true, rows: 3, value: entryForm.summary, onChange: (e) => setEntryForm({ ...entryForm, summary: e.target.value }) })), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u843D\u8D26"), button("\u53D6\u6D88", () => setEntryForm(null), busy))) : null,
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u5907\u5FD8\u4E0E\u6458\u8981"), button(memo ? "\u589E\u91CF\u91CD\u51FA memo" : "\u751F\u6210 memo", makeMemo, busy), ["hr", "leadership", "outside-counsel"].map((value) => button(value === "hr" ? "HR \u7248" : value === "leadership" ? "\u7BA1\u7406\u5C42\u7248" : "\u5916\u90E8\u5F8B\u5E08\u7248", () => makeAudience(value), busy, { key: value }))),
      memo && h("div", { style: { border: "1px solid var(--ds-border)", padding: 12, marginTop: 10 } }, h("p", { className: "nonlit-muted" }, memo.memo.caveat), memo.changedSections.newOrRevisedEntries.length ? h("p", null, "\u81EA\u4E0A\u7248 r" + (memo.memo.basedOnRevision - memo.changedSections.newOrRevisedEntries.length) + " \u4FEE\u8BA2\u6761\u76EE\uFF1A" + memo.changedSections.affectedSections.join("\u3001")) : h("p", { className: "nonlit-muted" }, "\u65E0\u65B0\u589E/\u4FEE\u8BA2\u6761\u76EE\u3002"), memo.memo.sections.map((section) => h("div", { key: section.issue, style: { padding: "8px 0", borderTop: "1px solid var(--ds-border)" } }, h("strong", null, "\u95EE\u9898\uFF1A" + section.issue), section.evidence.map((row) => h("p", { key: "e" + row.entryId }, "\u8BC1\u636E [" + row.entryId + "]\uFF1A" + row.summary)), section.statements.map((row) => h("p", { key: "s" + row.entryId }, "\u9648\u8FF0 [" + row.entryId + "]\uFF1A" + row.summary)), section.conflicts.map((row) => h("p", { key: "c" + row.entryId, style: { color: color.danger } }, "\u77DB\u76FE\u5E76\u5217 [" + row.entryId + " \u2194 " + row.contradicts + "]\uFF1A" + row.sideA + " \u2016 " + (row.sideB || "\u2014") + "\uFF08" + row.note + "\uFF09")), h("p", { className: "nonlit-muted" }, "\u5F8B\u5E08\u5206\u6790\u4EE5 attorney-note \u6761\u76EE\u4FDD\u5B58\uFF1B\u53F8\u6CD5\u8BA4\u5B9A\u5355\u72EC\u5217\u793A\u3002"))), h("p", { className: "nonlit-muted" }, "\u7ED3\u8BBA\u6807\u51C6\uFF1A" + memo.memo.conclusions.standard)),
      audience && h("div", { style: { border: "1px solid var(--ds-accent)", padding: 12, marginTop: 10 } }, h("strong", null, audience.header), h("pre", { style: { whiteSpace: "pre-wrap", font: "inherit" } }, JSON.stringify(audience.body, null, 1)), h("p", { className: "nonlit-muted" }, audience.excluded + (audience.entryIdsHidden ? " \xB7 \u5185\u90E8 entry ID \u5DF2\u9690\u85CF\uFF1Bmanifest " + audience.manifest.length + " \u6761\u53EF\u9006\u6620\u5C04\u5DF2\u4FDD\u5B58" : " \xB7 \u5B8C\u6574\u6E90\u94FE")))
    ) : rows.length ? h("table", { "aria-label": "\u8C03\u67E5\u5217\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u4E8B\u9879", "\u6307\u63A7", "\u6CD5\u57DF"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, rows.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.matter_name, () => run(() => open(row.id)), busy)), h("td", { style: leadCell }, row.allegation), h("td", { style: leadCell }, row.jurisdiction || "\u2014"))))) : h("p", { className: "nonlit-muted" }, "\u672C\u9879\u76EE\u8FD8\u6CA1\u6709\u8C03\u67E5\u4E8B\u9879\u3002")
  );
}
function ExpansionPanel({ projectId }) {
  const [rows, setRows] = useState([]), [selected, setSelected] = useState(null), [form, setForm] = useState(null), [itemForm, setItemForm] = useState(null), [briefingForm, setBriefingForm] = useState(null), [replyForm, setReplyForm] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => setRows((await api("/nonlit/expansions?project_id=" + encodeURIComponent(projectId))).expansions);
  const open = async (id) => setSelected(await api("/nonlit/expansions/item?id=" + encodeURIComponent(id)));
  useEffect(() => {
    run(refresh);
  }, [projectId]);
  const savePlan = () => run(async () => {
    const value = await api("/nonlit/expansions/save", { project_id: projectId, country: form.country, roles: form.roles || "", headcount_12mo: Number(form.headcount || 0), first_hire_target: form.firstHireTarget || "", structure: form.structure || "undecided", pe_risk_flagged: form.peRisk === true, outside_counsel: form.outsideCounsel || "", notes: form.notes || "" });
    setForm(null);
    await open(value.id);
    await refresh();
    setNotice("\u6269\u5F20\u8BA1\u5212\u5DF2\u5EFA\uFF1BEOR/\u5B9E\u4F53\u53EA\u5B58\u56E0\u7D20\u4E0E\u95EE\u9898\uFF0C\u4E0D\u505A\u51B3\u5B9A\uFF0C\u4E0D\u7B97 break-even\u3002");
  });
  const saveItem = () => run(async () => {
    const value = itemForm.id ? await api("/nonlit/expansions/items/save", { id: itemForm.id, expectedRevision: itemForm.revision, item: itemForm.item, owner: itemForm.owner, due: itemForm.due || "", depends_on: itemForm.dependsOn || "", notes: itemForm.notes || "", status: itemForm.status }) : await api("/nonlit/expansions/items/add", { expansion_id: selected.id, category: itemForm.category || "", item: itemForm.item, owner: itemForm.owner || "", due: itemForm.due || "", depends_on: itemForm.dependsOn || "", notes: itemForm.notes || "" });
    setSelected(value);
    setItemForm(null);
    setNotice(value === void 0 || itemForm.id ? "\u4E8B\u9879\u5DF2\u6309\u7A33\u5B9A ID \u66F4\u65B0\uFF08\u672A\u6309\u76F8\u4F3C\u540D\u79F0\u547D\u4E2D\uFF09\u3002" : "\u4E8B\u9879\u5DF2\u767B\u8BB0\uFF08\u4E00\u4E8B\u4E00 owner\uFF09\u3002");
  });
  const saveBriefing = () => run(async () => {
    const questions = briefingForm.text.split("\n").map((row) => row.trim()).filter(Boolean);
    await api("/nonlit/expansions/briefing/save", { id: selected.id, expectedRevision: selected.revision, questions });
    await open(selected.id);
    setBriefingForm(null);
    setNotice("\u7B80\u62A5\u5DF2\u4FDD\u5B58\uFF08" + questions.length + " \u95EE\uFF09\uFF1B\u53D1\u9001\u4ECD\u7531\u5F8B\u5E08\u63A7\u5236\u3002");
  });
  const saveReply = () => run(async () => {
    await api("/nonlit/expansions/items/reply", { id: replyForm.id, expectedRevision: replyForm.revision, reply: replyForm.reply, mark_done: replyForm.markDone === true });
    await open(selected.id);
    setReplyForm(null);
    setNotice("\u7B54\u590D\u5DF2\u6838\u9500\uFF1B\u524D\u7F6E\u5B8C\u6210\u624D\u89E3\u9501\u4E0B\u6E38\uFF0C\u672A\u660E\u793A\u4F9D\u8D56\u4E0D\u5047\u5173\u952E\u8DEF\u5F84\u3002");
  });
  return h(
    "section",
    { "data-expansion-panel": true, style: { borderTop: "1px solid var(--ds-border)", paddingTop: 20, marginTop: 28 } },
    h("div", { className: "nonlit-actions", style: { justifyContent: "space-between" } }, h("h2", null, "\u8DE8\u56FD\u7528\u5DE5\u6269\u5F20"), button("\u65B0\u5EFA\u6269\u5F20\u8BA1\u5212", () => setForm({ country: "", roles: "", headcount: "", firstHireTarget: "", structure: "undecided", peRisk: false, outsideCounsel: "", notes: "" }), busy, { style: primaryControl })),
    h("p", { className: "nonlit-muted" }, "country/roles/headcount/owner/due/depends_on \u7A33\u5B9A ID\uFF08\u4F9D\u8D56\u5B57\u6BB5\u4E3A\u5177\u540D\u8865\u9F50\uFF09\uFF1B\u66F4\u65B0\u5FC5\u987B\u6309\u7A33\u5B9A ID\uFF1B\u56FD\u5BB6\u5207\u6362\u4E0D\u8986\u76D6\u65E7\u9879\u76EE\u8BB0\u5F55\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    form ? h("form", { className: "nonlit-form", onSubmit: (e) => {
      e.preventDefault();
      savePlan();
    } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u56FD\u5BB6", h("input", { "aria-label": "\u6269\u5F20\u56FD\u5BB6", required: true, value: form.country, onChange: (e) => setForm({ ...form, country: e.target.value }) })), h("label", null, "\u5C97\u4F4D", h("input", { "aria-label": "\u5C97\u4F4D", value: form.roles, onChange: (e) => setForm({ ...form, roles: e.target.value }) })), h("label", null, "12 \u4E2A\u6708\u4EBA\u6570", h("input", { "aria-label": "12\u4E2A\u6708\u4EBA\u6570", type: "number", min: 0, value: form.headcount, onChange: (e) => setForm({ ...form, headcount: e.target.value }) })), h("label", null, "\u9996\u96C7\u76EE\u6807\u65E5", h("input", { "aria-label": "\u9996\u96C7\u76EE\u6807\u65E5", type: "date", value: form.firstHireTarget, onChange: (e) => setForm({ ...form, firstHireTarget: e.target.value }) })), h("label", null, "\u7ED3\u6784\uFF08\u4E0D\u4EE3\u51B3\u5B9A\uFF09", h("select", { "aria-label": "\u7ED3\u6784", value: form.structure, onChange: (e) => setForm({ ...form, structure: e.target.value }) }, h("option", { value: "undecided" }, "undecided"), h("option", { value: "EOR" }, "EOR"), h("option", { value: "entity" }, "entity")))), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u6269\u5F20\u8BA1\u5212"), button("\u53D6\u6D88", () => setForm(null), busy))) : selected ? h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, button("\u8FD4\u56DE\u6269\u5F20\u5217\u8868", () => setSelected(null), busy), h("strong", null, selected.country + " \xB7 " + (selected.roles || "\u5C97\u4F4D\u672A\u767B\u8BB0") + " \xB7 " + selected.headcount_12mo + " \u4EBA \xB7 \u9996\u96C7 " + (selected.first_hire_target || "\u672A\u767B\u8BB0")), h("span", { className: "nonlit-muted" }, " \xB7 \u7ED3\u6784 " + selected.structure + "\uFF08\u56E0\u7D20\u4E0E\u95EE\u9898\u89C1\u7B80\u62A5\uFF09")),
      h("div", { className: "nonlit-actions", style: { marginTop: 14 } }, h("h3", null, "\u672C\u5730\u5F8B\u5E08\u7B80\u62A5\uFF0813 \u95EE\uFF09"), button("\u7F16\u8F91\u7B80\u62A5\u95EE\u9898", () => setBriefingForm({ text: selected.briefing.join("\n") }), busy)),
      briefingForm ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveBriefing();
      } }, h("p", { className: "nonlit-muted" }, "\u6BCF\u884C\u4E00\u95EE\uFF1B\u539F\u65B9\u6CD5 13 \u95EE\uFF08\u7ED3\u6784/\u5408\u540C/\u89E3\u96C7/\u798F\u5229/\u7ADE\u9650/\u5458\u5DE5\u4EE3\u8868/\u6570\u636E/\u5DE5\u7B7E/\u884C\u4E1A/\u627F\u5305\u5546/\u80A1\u6743/D1 \u5408\u89C4/\u6613\u9519\u70B9\uFF09\u3002"), h("textarea", { "aria-label": "\u7B80\u62A5\u95EE\u9898", rows: 8, required: true, value: briefingForm.text, onChange: (e) => setBriefingForm({ text: e.target.value }) }), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u7B80\u62A5"), button("\u53D6\u6D88", () => setBriefingForm(null), busy))) : h("p", { className: "nonlit-muted" }, selected.briefing.length ? selected.briefing.length + " \u95EE\u5DF2\u767B\u8BB0\u3002" : "\u7B80\u62A5\u672A\u767B\u8BB0\u3002"),
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u5F00\u653E\u4E8B\u9879\uFF08\u4E00\u4E8B\u4E00 owner\uFF09"), button("\u65B0\u589E\u4E8B\u9879", () => setItemForm({ id: "", category: "", item: "", owner: "", due: "", dependsOn: "", notes: "", status: "open" }), busy)),
      itemForm ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveItem();
      } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u4E8B\u9879\uFF08\u66F4\u65B0\u65F6\u987B\u6309\u7A33\u5B9A ID\uFF09", h("input", { "aria-label": "\u4E8B\u9879\u5185\u5BB9", required: true, value: itemForm.item, onChange: (e) => setItemForm({ ...itemForm, item: e.target.value }) })), h("label", null, "owner\uFF08\u4E00\u4E8B\u4E00\u4EBA\uFF09", h("input", { "aria-label": "owner", value: itemForm.owner, onChange: (e) => setItemForm({ ...itemForm, owner: e.target.value }) })), h("label", null, "\u5230\u671F\u65E5", h("input", { "aria-label": "\u5230\u671F\u65E5", type: "date", value: itemForm.due, onChange: (e) => setItemForm({ ...itemForm, due: e.target.value }) })), h("label", null, "\u4F9D\u8D56\u4E8B\u9879 ID\uFF08\u5177\u540D\u8865\u9F50\uFF09", h("input", { "aria-label": "\u4F9D\u8D56\u4E8B\u9879", value: itemForm.dependsOn, onChange: (e) => setItemForm({ ...itemForm, dependsOn: e.target.value }) })), h("label", null, "\u72B6\u6001", h("select", { "aria-label": "\u72B6\u6001", value: itemForm.status, onChange: (e) => setItemForm({ ...itemForm, status: e.target.value }) }, h("option", { value: "open" }, "open"), h("option", { value: "in-progress" }, "in-progress"), h("option", { value: "done" }, "done"), h("option", { value: "blocked" }, "blocked")))), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, itemForm.id ? "\u6309\u7A33\u5B9A ID \u66F4\u65B0" : "\u65B0\u589E\u4E8B\u9879"), button("\u53D6\u6D88", () => setItemForm(null), busy))) : null,
      h("table", { "aria-label": "\u6269\u5F20\u4E8B\u9879\u8868", style: { width: "100%", borderCollapse: "collapse", marginTop: 10 } }, h("thead", null, h("tr", null, ["\u4E8B\u9879 / owner", "\u4F9D\u8D56 / \u72B6\u6001", "\u64CD\u4F5C"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, selected.items.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, h("strong", null, row.item), h("div", { className: "nonlit-muted" }, row.owner || "owner \u672A\u767B\u8BB0", " \xB7 \u5230\u671F " + (row.due || "\u672A\u767B\u8BB0")), h("div", { className: "nonlit-muted" }, "\u6765\u6E90 " + (row.source || "\u672A\u767B\u8BB0"))), h("td", { style: leadCell }, row.depends_on || "\u65E0\u4F9D\u8D56", h("div", null, row.status), row.blocked && h("div", { style: { color: color.danger } }, "\u26D4 \u4F9D\u8D56\u672A\u5B8C\u6210\uFF1Bunblock-ready=" + (row.unblockReady ? "\u662F" : "\u5426")), row.reply_state && h("div", { className: "nonlit-muted" }, "\u7B54\u590D\u5DF2\u6838\u9500")), h("td", { style: leadCell }, button("\u7F16\u8F91", () => setItemForm({ id: row.id, category: row.category, item: row.item, owner: row.owner, due: row.due, dependsOn: row.depends_on, notes: row.notes, status: row.status, revision: row.revision }), busy), button("\u767B\u8BB0\u7B54\u590D", () => setReplyForm({ id: row.id, revision: row.revision, reply: "", markDone: false }), busy)))))),
      replyForm && h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveReply();
      } }, h("p", { className: "nonlit-muted" }, "\u56DE\u6536 " + replyForm.id + " \u7684\u7B54\u590D\uFF1B\u52FE\u9009\u5B8C\u6210\u5219\u6838\u9500\u5E76\u6309 depends_on \u89E3\u9501\u4E0B\u6E38\u3002"), h("textarea", { "aria-label": "\u7B54\u590D\u5185\u5BB9", required: true, rows: 3, value: replyForm.reply, onChange: (e) => setReplyForm({ ...replyForm, reply: e.target.value }) }), h("label", { style: { display: "flex", gap: 8, alignItems: "center", marginTop: 8 } }, h("input", { type: "checkbox", "aria-label": "\u6838\u9500\u4E3A\u5B8C\u6210", checked: replyForm.markDone, onChange: (e) => setReplyForm({ ...replyForm, markDone: e.target.checked }) }), " \u6838\u9500\u4E3A\u5B8C\u6210\uFF08done\uFF09"), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u7B54\u590D"), button("\u53D6\u6D88", () => setReplyForm(null), busy)))
    ) : rows.length ? h("table", { "aria-label": "\u6269\u5F20\u8BA1\u5212\u5217\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u56FD\u5BB6 / \u5C97\u4F4D", "\u4EBA\u6570 / \u9996\u96C7", "\u72B6\u6001"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, rows.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, button(row.country, () => run(() => open(row.id)), busy), h("div", { className: "nonlit-muted" }, row.roles)), h("td", { style: leadCell }, row.headcount_12mo + " \u4EBA \xB7 " + (row.first_hire_target || "\u672A\u767B\u8BB0")), h("td", { style: leadCell }, row.status))))) : h("p", { className: "nonlit-muted" }, "\u672C\u9879\u76EE\u8FD8\u6CA1\u6709\u6269\u5F20\u8BA1\u5212\u3002")
  );
}
function DataRequestPanel({ projectId, caseId }) {
  const [selected, setSelected] = useState(null), [form, setForm] = useState(null), [systemForm, setSystemForm] = useState(null), [exemptionForm, setExemptionForm] = useState(null), [letters, setLetters] = useState({}), [accounts, setAccounts] = useState([]), [accountId, setAccountId] = useState(""), [mailNotice, setMailNotice] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async (id) => {
    const value = await api("/data-requests/item?id=" + encodeURIComponent(id));
    setSelected(value);
    return value;
  };
  useEffect(() => {
    run(async () => {
      const value = await api("/mail/accounts");
      setAccounts(value.accounts || []);
    });
  }, []);
  const rightsLabels = { access: "\u67E5\u9605/\u590D\u5236", deletion: "\u5220\u9664", portability: "\u53EF\u643A", correction: "\u66F4\u6B63", objection: "\u53CD\u5BF9", restriction: "\u9650\u5236", "opt-out": "\u9000\u51FA\u51FA\u552E" };
  const saveRequest = () => run(async () => {
    const value = await api("/data-requests", { title: form.title, subjectRef: form.subjectRef || "", receivedAt: form.receivedAt, rights: form.rights, identityStatus: form.identityStatus, identityMethod: form.identityMethod || "", jurisdiction: form.jurisdiction || "", legalDeadlineRule: form.legalDeadlineRule, legalDeadline: form.legalDeadline || "", internalSla: form.internalSla || "", caseId: caseId || "" });
    setForm(null);
    await refresh(value.request.id);
    setNotice("\u8BF7\u6C42\u5DF2\u767B\u8BB0\uFF1B\u65F6\u949F\u81EA\u6536\u5230\u8D77\u7B97\uFF0C\u8EAB\u4EFD\u6838\u9A8C\u4E0D\u9ED8\u8BA4\u505C\u949F\u3002");
  });
  const saveSystem = () => run(async () => {
    await api("/data-requests/systems", { requestId: selected.request.id, systemName: systemForm.systemName, checkState: systemForm.checkState, dataFound: systemForm.dataFound || "", action: systemForm.action || "", receipt: systemForm.receipt || "", receiptState: systemForm.receiptState });
    await refresh(selected.request.id);
    setSystemForm(null);
    setNotice("\u7CFB\u7EDF\u767B\u8BB0\u5DF2\u843D\u8D26\uFF1B\u672A\u63A5\u901A/\u5F85\u67E5\u5728\u7B54\u590D\u4E2D\u5982\u5B9E\u5217\u660E\u3002");
  });
  const decideExemption = (exemption) => run(async () => {
    await api("/data-requests/exemptions", { requestId: selected.request.id, exemptionId: exemption.id, expectedRevision: exemption.revision, state: "decided", decidedBy: exemption.decidedBy || "\uFF08\u5F8B\u5E08\uFF09", decisionNote: exemption.decisionNote || "" });
    await refresh(selected.request.id);
    setNotice("\u8C41\u514D\u5DF2\u7531\u5F8B\u5E08\u51B3\u5B9A\uFF1Bproposed \u5386\u53F2\u4FDD\u7559\u3002");
  });
  const draft = (letter) => run(async () => {
    const value = await api("/data-requests/letters/draft", { requestId: selected.request.id, letter });
    setLetters((current) => ({ ...current, [letter]: value }));
    setNotice("\u6210\u54C1\u4E3A\u8349\u7A3F\u6570\u636E\uFF08\u96F6\u7F51\u7EDC\uFF09\uFF1B\u5916\u90E8\u4FE1\u4E0D\u542B\u5185\u90E8\u8C41\u514D\u5206\u6790\u4E0E\u98CE\u9669\u6CE8\u3002");
  });
  const saveMailDraft = (letter) => run(async () => {
    const value = letters[letter];
    if (!value) throw new Error("\u5148\u9884\u89C8\u518D\u4FDD\u5B58");
    if (!accountId) throw new Error("\u8BF7\u9009\u62E9\u53D1\u4EF6\u90AE\u7BB1\u8D26\u53F7");
    await api("/mail/drafts/save", { account_id: accountId, to: value.to || "", cc: "", bcc: "", subject: value.subject, text: value.text, case_id: caseId || "" });
    setMailNotice(letter + " \u8349\u7A3F\u5DF2\u5B58\u5165\u73B0\u90AE\u4EF6\u8349\u7A3F\u7BB1\uFF08\u4FDD\u5B58\u4E0D\u53D1\u9001\uFF1B\u53D1\u9001\u8D70\u73B0\u786E\u8BA4\u6D41\uFF09\u3002");
  });
  const checkNames = { pending: "\u5F85\u67E5", queried: "\u5DF2\u67E5", unreachable: "\u672A\u63A5\u901A", "no-data": "\u5DF2\u67E5\xB7\u65E0\u6570\u636E" };
  return h(
    "section",
    { "data-data-request-panel": true, style: { borderTop: "1px solid var(--ds-border)", paddingTop: 20, marginTop: 28 } },
    h("div", { className: "nonlit-actions", style: { justifyContent: "space-between" } }, h("h2", null, "DSAR \u4E24\u5C01\u4FE1\u54CD\u5E94"), button("\u767B\u8BB0\u8BF7\u6C42", () => setForm({ title: "", subjectRef: "", receivedAt: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE"), rights: ["access"], identityStatus: "pending", identityMethod: "", jurisdiction: "", legalDeadlineRule: "", legalDeadline: "", internalSla: "" }), busy, { style: primaryControl })),
    h("p", { className: "nonlit-muted" }, "\u53CA\u65F6\u786E\u8BA4\u4FE1\u4E0E\u5B9E\u8D28\u7B54\u590D\u4FE1\u5206\u79BB\uFF08\u4E0D\u5408\u5E76\u5230\u671F\u9650\u65E5\u53D1\uFF09\uFF1B\u8C41\u514D proposed\u2192\u5F8B\u5E08 decided\uFF1B\u9010\u7CFB\u7EDF\u767B\u8BB0\u56DE\u6267\uFF1B\u59D3\u540D\u4E0D\u8FDB\u6587\u4EF6\u540D\uFF1B\u5B9E\u9645\u67E5\u8BE2/\u5220\u9664\u7531\u4EBA\u5DE5\u5728\u73B0\u6709\u5DE5\u5177\u6267\u884C\u3002"),
    error && h("p", { role: "alert", style: { color: color.danger } }, error),
    notice && h("p", { role: "status" }, notice),
    mailNotice && h("p", { role: "status" }, mailNotice),
    form ? h("form", { className: "nonlit-form", onSubmit: (e) => {
      e.preventDefault();
      saveRequest();
    } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u8BF7\u6C42\u6807\u9898\uFF08\u4E0D\u542B\u59D3\u540D\uFF09", h("input", { "aria-label": "\u8BF7\u6C42\u6807\u9898", required: true, value: form.title, onChange: (e) => setForm({ ...form, title: e.target.value }) })), h("label", null, "\u4E3B\u4F53\u5F15\u7528\u53F7", h("input", { "aria-label": "\u4E3B\u4F53\u5F15\u7528\u53F7", value: form.subjectRef, onChange: (e) => setForm({ ...form, subjectRef: e.target.value }) })), h("label", null, "\u6536\u5230\u65E5\uFF08\u65F6\u949F\u8D77\u70B9\uFF09", h("input", { "aria-label": "\u6536\u5230\u65E5", type: "date", required: true, value: form.receivedAt, onChange: (e) => setForm({ ...form, receivedAt: e.target.value }) })), h("label", null, "\u6CD5\u57DF", h("input", { "aria-label": "\u6CD5\u57DF", value: form.jurisdiction, onChange: (e) => setForm({ ...form, jurisdiction: e.target.value }) })), h("label", null, "\u6CD5\u5B9A\u65F6\u9650\u89C4\u5219\uFF08\u5177\u540D\u6CD5\u6E90\uFF09", h("input", { "aria-label": "\u6CD5\u5B9A\u65F6\u9650\u89C4\u5219", required: true, placeholder: "\u5982\uFF1AGDPR Art.12(3) \u4E00\u4E2A\u6708", value: form.legalDeadlineRule, onChange: (e) => setForm({ ...form, legalDeadlineRule: e.target.value }) })), h("label", null, "\u6CD5\u5B9A\u622A\u6B62\u65E5", h("input", { "aria-label": "\u6CD5\u5B9A\u622A\u6B62\u65E5", type: "date", value: form.legalDeadline, onChange: (e) => setForm({ ...form, legalDeadline: e.target.value }) })), h("label", null, "internal SLA\uFF08\u66F4\u7D27\u5219\u7528\uFF09", h("input", { "aria-label": "internal SLA", type: "date", value: form.internalSla, onChange: (e) => setForm({ ...form, internalSla: e.target.value }) }))), h("label", null, "\u6743\u5229\u7EC4\u5408\uFF08\u7EC4\u5408\u8BF7\u6C42\u62C6 linked subtasks\uFF0C\u526F\u672C\u7C7B\u5148\u884C\uFF09"), h("div", { className: "nonlit-actions" }, Object.entries(rightsLabels).map(([value, label]) => h("label", { key: value, style: { display: "flex", gap: 6, alignItems: "center" } }, h("input", { type: "checkbox", "aria-label": "\u6743\u5229 " + label, checked: form.rights.includes(value), onChange: (e) => setForm({ ...form, rights: e.target.checked ? [...form.rights, value] : form.rights.filter((row) => row !== value) }) }), label))), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u4FDD\u5B58\u8BF7\u6C42"), button("\u53D6\u6D88", () => setForm(null), busy))) : selected ? h(
      "div",
      null,
      h("div", { className: "nonlit-actions" }, h("strong", null, selected.request.title + " \xB7 " + selected.request.subject_ref + " \xB7 \u6536\u5230 " + selected.request.received_at), h("span", { className: "nonlit-muted" }, " \xB7 \u6CD5\u57DF " + selected.request.jurisdiction + " \xB7 \u8EAB\u4EFD " + selected.request.identity_status + "\uFF08" + (selected.request.identity_method || "\u65B9\u6CD5\u672A\u767B\u8BB0") + "\uFF09" + (selected.request.identity_verified_at ? " \xB7 \u6838\u9A8C\u65E5 " + selected.request.identity_verified_at + "\uFF08\u65F6\u949F\u4ECD\u81EA\u6536\u5230\u8D77\u7B97\uFF09" : ""))),
      h("div", { className: "nonlit-actions", style: { marginTop: 14 } }, h("h3", null, "\u9010\u7CFB\u7EDF\u8986\u76D6"), button("\u767B\u8BB0\u7CFB\u7EDF", () => setSystemForm({ systemName: "", checkState: "pending", dataFound: "", action: "", receipt: "", receiptState: "unknown" }), busy)),
      h("table", { "aria-label": "\u7CFB\u7EDF\u8986\u76D6\u8868", style: { width: "100%", borderCollapse: "collapse" } }, h("thead", null, h("tr", null, ["\u7CFB\u7EDF", "\u72B6\u6001", "\u6709\u65E0\u6570\u636E", "\u52A8\u4F5C", "\u771F\u5B9E\u56DE\u6267"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, selected.systems.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, row.system_name), h("td", { style: leadCell }, checkNames[row.check_state] || row.check_state), h("td", { style: leadCell }, row.data_found || "\u2014"), h("td", { style: leadCell }, row.action || "\u2014"), h("td", { style: leadCell }, row.receipt_state, row.receipt && h("div", { className: "nonlit-muted" }, row.receipt)))))),
      systemForm ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        saveSystem();
      } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u7CFB\u7EDF\u540D", h("input", { "aria-label": "\u7CFB\u7EDF\u540D", required: true, value: systemForm.systemName, onChange: (e) => setSystemForm({ ...systemForm, systemName: e.target.value }) })), h("label", null, "\u6838\u67E5\u72B6\u6001", h("select", { "aria-label": "\u6838\u67E5\u72B6\u6001", value: systemForm.checkState, onChange: (e) => setSystemForm({ ...systemForm, checkState: e.target.value }) }, Object.entries(checkNames).map(([value, label]) => h("option", { key: value, value }, label)))), h("label", null, "\u6709\u65E0\u6570\u636E", h("input", { "aria-label": "\u6709\u65E0\u6570\u636E", value: systemForm.dataFound, onChange: (e) => setSystemForm({ ...systemForm, dataFound: e.target.value }) })), h("label", null, "\u52A8\u4F5C\uFF08\u4FDD\u7559/\u5220\u9664/\u66F4\u6B63\uFF09", h("input", { "aria-label": "\u52A8\u4F5C", value: systemForm.action, onChange: (e) => setSystemForm({ ...systemForm, action: e.target.value }) })), h("label", null, "\u56DE\u6267\u72B6\u6001\uFF08\u53EA\u6709 SMTP \u4E8B\u5B9E\u624D\u6539\uFF09", h("select", { "aria-label": "\u56DE\u6267\u72B6\u6001", value: systemForm.receiptState, onChange: (e) => setSystemForm({ ...systemForm, receiptState: e.target.value }) }, h("option", { value: "unknown" }, "unknown"), h("option", { value: "confirmed" }, "confirmed\uFF08SMTP \u63A5\u7EB3\uFF09"), h("option", { value: "bounced" }, "bounced\uFF08\u9000\u56DE\uFF09")))), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u843D\u8D26"), button("\u53D6\u6D88", () => setSystemForm(null), busy))) : null,
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u8C41\u514D\uFF08proposed\u2192\u5F8B\u5E08 decided\uFF09"), button("\u767B\u8BB0 proposed \u8C41\u514D", () => setExemptionForm({ item: "", basis: "", decisionNote: "" }), busy)),
      exemptionForm ? h("form", { className: "nonlit-form", onSubmit: (e) => {
        e.preventDefault();
        run(async () => {
          await api("/data-requests/exemptions", { requestId: selected.request.id, item: exemptionForm.item, basis: exemptionForm.basis, decisionNote: exemptionForm.decisionNote || "" });
          setExemptionForm(null);
          await refresh(selected.request.id);
        });
      } }, h("div", { className: "nonlit-fields" }, h("label", null, "\u8C41\u514D\u5BF9\u8C61\uFF08\u8BB0\u5F55/\u7C7B\u522B\uFF09", h("input", { "aria-label": "\u8C41\u514D\u5BF9\u8C61", required: true, value: exemptionForm.item, onChange: (e) => setExemptionForm({ ...exemptionForm, item: e.target.value }) })), h("label", null, "\u4F9D\u636E\u7EBF\u7D22\uFF08\u5F8B\u5E08\u6536\u7A84\u524D\u5FC5\u586B\uFF09", h("input", { "aria-label": "\u4F9D\u636E", required: true, value: exemptionForm.basis, onChange: (e) => setExemptionForm({ ...exemptionForm, basis: e.target.value }) }))), h("div", { className: "nonlit-actions" }, h("button", { type: "submit", style: primaryControl, disabled: busy }, "\u767B\u8BB0 proposed"), button("\u53D6\u6D88", () => setExemptionForm(null), busy))) : null,
      h("table", { "aria-label": "\u8C41\u514D\u8868", style: { width: "100%", borderCollapse: "collapse", marginTop: 10 } }, h("thead", null, h("tr", null, ["\u5BF9\u8C61", "\u4F9D\u636E", "\u72B6\u6001", "\u51B3\u5B9A"].map((label) => h("th", { key: label, style: leadCell }, label)))), h("tbody", null, selected.exemptions.map((row) => h("tr", { key: row.id }, h("td", { style: leadCell }, row.item), h("td", { style: leadCell }, row.basis), h("td", { style: leadCell }, row.state === "proposed" ? "proposed\uFF08\u5F85\u5F8B\u5E08\u6536\u7A84\uFF09" : "decided"), h("td", { style: leadCell }, row.decided_by || "\u2014", row.state === "proposed" && button("\u5F8B\u5E08\u51B3\u5B9A", () => decideExemption(row), busy)))))),
      h("div", { className: "nonlit-actions", style: { marginTop: 16 } }, h("h3", null, "\u53CC\u4FE1\u4E0E\u5185\u90E8\u5206\u6790"), ["acknowledgment", "substantive", "exemption-analysis"].map((letter) => button({ acknowledgment: "\u53CA\u65F6\u786E\u8BA4\u4FE1\u9884\u89C8", substantive: "\u5B9E\u8D28\u7B54\u590D\u4FE1\u9884\u89C8", "exemption-analysis": "\u5185\u90E8\u8C41\u514D\u5206\u6790\u9884\u89C8" }[letter], () => draft(letter), busy, { key: letter }))),
      ["acknowledgment", "substantive"].map((letter) => letters[letter] && h("div", { key: letter, style: { border: "1px solid var(--ds-border)", padding: 12, marginTop: 10 } }, h("strong", null, letter + "\uFF08\u5916\u90E8\u4FE1\uFF09"), h("p", { className: "nonlit-muted" }, "\u4E3B\u9898\uFF1A" + letters[letter].subject), h("pre", { style: { whiteSpace: "pre-wrap", font: "inherit" } }, letters[letter].text), h("p", { className: "nonlit-muted" }, letters[letter].caveat), h("div", { className: "nonlit-actions" }, h("select", { "aria-label": "\u53D1\u4EF6\u90AE\u7BB1", value: accountId, onChange: (e) => setAccountId(e.target.value) }, h("option", { value: "" }, "\u9009\u62E9\u53D1\u4EF6\u90AE\u7BB1"), accounts.map((row) => h("option", { key: row.id, value: row.id }, row.label + " <" + row.address + ">"))), button("\u5B58\u5165\u90AE\u4EF6\u8349\u7A3F\u7BB1\uFF08\u4E0D\u53D1\u9001\uFF09", () => saveMailDraft(letter), busy || !accountId)))),
      letters["exemption-analysis"] && h("div", { style: { border: "1px solid var(--ds-danger)", padding: 12, marginTop: 10 } }, h("strong", null, "\u5185\u90E8\u8C41\u514D\u5206\u6790\uFF08\u4E0D\u5916\u53D1\uFF09"), h("pre", { style: { whiteSpace: "pre-wrap", font: "inherit" } }, letters["exemption-analysis"].text))
    ) : null
  );
}
var cases_client_source_default = { name: "juscite-cases-client", inject: ["slots"], apply(ctx) {
  ctx.effect(() => ctx.slots.register({ name: "sidebar.pages", key: "juscite-cases-workbench", id: "cases-workbench", scope: "application", category: "cases", order: 10, label: "\u6848\u4EF6" }, (ownerProps) => h(CaseApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })));
  ctx.effect(() => ctx.slots.register({ name: "sidebar.pages", key: "case-leads", id: "case-leads", scope: "application", category: "cases", order: 5, label: "\u6848\u6E90\u7A7A\u95F4" }, (ownerProps) => h(LeadApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })));
  ctx.effect(() => ctx.slots.register({ name: "sidebar.pages", key: "case-consultations", id: "case-consultations", scope: "application", category: "cases", order: 20, label: "\u6CD5\u5F8B\u54A8\u8BE2" }, (ownerProps) => h(ConsultationApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })));
  ctx.effect(() => ctx.slots.register({ name: "sidebar.pages", key: "case-nonlit", id: "case-nonlit", scope: "application", category: "cases", order: 30, label: "\u975E\u8BC9\u4E0E\u987E\u95EE" }, (ownerProps) => h(NonlitApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })));
  ctx.effect(() => ctx.slots.register({ name: "sidebar.pages", key: "case-parties", id: "case-parties", scope: "application", category: "cases", order: 40, label: "\u5F53\u4E8B\u4EBA" }, (ownerProps) => h(ContactApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })));
  ctx.effect(() => ctx.slots.register({ name: "sidebar.pages", key: "case-mail", id: "case-mail", scope: "application", category: "cases", order: 50, label: "\u90AE\u4EF6" }, (ownerProps) => h(MailApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })));
  ctx.effect(() => ctx.slots.register({ name: "sidebar.pages", key: "case-couriers", id: "case-couriers", scope: "application", category: "cases", order: 60, label: "\u5FEB\u9012\u5BC4\u6536" }, (ownerProps) => h(CourierApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })));
} };

const __plugin=module.exports.default??module.exports;return __plugin;}});
