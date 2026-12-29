window.__ModuleLoader__.load({id:"@juscite/dsh-legal/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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
    for (let key2 of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key2) && key2 !== except)
        __defProp(to, key2, { get: () => from[key2], enumerable: !(desc = __getOwnPropDesc(from, key2)) || desc.enumerable });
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

// plugins/dsh-engine/legal/client/legal-client.js
var legal_client_exports = {};
__export(legal_client_exports, {
  default: () => legal_client_default
});
module.exports = __toCommonJS(legal_client_exports);
var import_react14 = __toESM(require("react"), 1);

// plugins/dsh-engine/legal/client/authority.js
var import_react = __toESM(require("react"), 1);

// plugins/dsh-engine/legal/upstream/authority-extract.mjs
var REPORTERS = [
  "U\\.?\\s?S\\.?",
  "S\\.?\\s?Ct\\.?",
  "L\\.?\\s?Ed\\.?(?:\\s?2d)?",
  "F\\.?\\s?Supp\\.?(?:\\s?(?:2d|3d))?",
  "F\\.?\\s?App'?x\\.?",
  "F\\.?\\s?(?:2d|3d|4th)",
  "F\\.",
  "A\\.?\\s?(?:2d|3d)?",
  "P\\.?\\s?(?:2d|3d)?",
  "N\\.?\\s?E\\.?(?:\\s?(?:2d|3d))?",
  "N\\.?\\s?W\\.?(?:\\s?(?:2d|3d))?",
  "S\\.?\\s?E\\.?(?:\\s?(?:2d|3d))?",
  "S\\.?\\s?W\\.?(?:\\s?(?:2d|3d))?",
  "So\\.?(?:\\s?(?:2d|3d))?",
  "Cal\\.?(?:\\s?(?:App|Rptr)\\.?)?(?:\\s?(?:2d|3d|4th|5th))?",
  "N\\.?\\s?Y\\.?(?:\\s?(?:2d|3d))?"
];
var CITATION_RE = new RegExp(
  `\\b(\\d{1,4})\\s+(${REPORTERS.join("|")})\\s+(\\d{1,4})\\b`,
  "g"
);
var FEDERAL_STATUTE_RE = /\b\d{1,2}\s+(?:U\.?\s?S\.?\s?C\.?(?:A\.?)?|C\.?\s?F\.?\s?R\.?)\s+(?:§+\s*)?\d[\w.-]*(?:\s*\([\w]+\))*/g;
var STATE_STATUTE_RE = /\b(?:\d{1,3}\s+)?(?:(?:[A-Z][A-Za-z.'&]{0,14}|&)\.?(?:\s+|(?=§))){1,6}§+\s*\d[\w.:-]*(?:\s*\([\w]+\))*/g;
var STATE_CODE_SIGNAL_RE = /\b[A-Z][A-Za-z]{0,3}\.|(?:\bCode\b|\bStat(?:s|utes)?\b|\bAnn\b|\bCPLR\b|\bLaws\b|\bRev\.?\s?Stat)/;
var EXTRACT_CAP = 20;
function normalize(s) {
  return s.replace(/\s+/g, " ").trim();
}
function overlaps(hit, taken) {
  return taken.some((t2) => hit.start < t2.end && t2.start < hit.end);
}
function collect(re, kind, text) {
  const hits = [];
  for (const m of text.matchAll(re)) {
    const whole = m[0];
    if (!whole) continue;
    const start = m.index ?? 0;
    hits.push({ raw: normalize(whole), start, end: start + whole.length, kind });
  }
  return hits;
}
function extractCaseCitations(text, offset = 0, cap = EXTRACT_CAP) {
  const cases = collect(CITATION_RE, "case", text);
  const federal = collect(FEDERAL_STATUTE_RE, "statute", text);
  const state = collect(STATE_STATUTE_RE, "statute", text).filter(
    (h14) => STATE_CODE_SIGNAL_RE.test(h14.raw)
  );
  const claimed = [...cases, ...federal];
  const stateKept = state.filter((h14) => !overlaps(h14, claimed));
  const ordered = [...claimed, ...stateKept].sort((a, b) => a.start - b.start);
  const byKey = /* @__PURE__ */ new Map();
  for (const h14 of ordered) {
    const key2 = h14.raw.toLowerCase();
    const existing = byKey.get(key2);
    if (existing) existing.count += 1;
    else
      byKey.set(key2, {
        raw: h14.raw,
        count: 1,
        kind: h14.kind,
        context: text.slice(Math.max(0, h14.start - 60), h14.end + 60),
        start: h14.start,
        end: h14.end
      });
  }
  const unique = Array.from(byKey.values());
  const items = unique.slice(offset, offset + cap);
  const end = offset + items.length;
  return { items, spans: ordered, coverage: { detected: unique.length, checked: items.length, cap, offset, next: end < unique.length ? end : null } };
}

// plugins/dsh-engine/legal/client/authority.js
var { createElement: h, useState, useRef, useEffect, useMemo } = import_react.default;
var base = "/v1/dsh/plugin-api/api/juscite-";
var button = (label, onClick, disabled = false) => h("button", { type: "button", onClick, disabled }, label);
var row = (...children) => h("div", { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "8px 0" } }, ...children);
var panel = (title, ...children) => h("section", { style: { borderTop: "1px solid #89969755", paddingBlock: 12 } }, h("h3", { style: { margin: 0 } }, title), ...children);
var display = (data) => data && h("pre", { style: { fontSize: 13, whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 320, overflow: "auto" } }, JSON.stringify(data, null, 2));
var states = { queued: "\u5F85\u6293\u53D6", running: "\u6293\u53D6\u4E2D", failed: "\u5931\u8D25", cancelled: "\u5DF2\u53D6\u6D88", fetched: "\u5DF2\u6536\u539F\u4EF6\uFF0C\u5F85\u6838\u9A8C" };
var checkbox = (label, checked, onChange) => h("label", null, h("input", { type: "checkbox", checked, onChange: (e) => onChange(e.target.checked) }), label);
var toggle = (entries, set, key2, label) => checkbox(label, entries.includes(key2), (yes) => set(yes ? [...entries, key2] : entries.filter((k) => k !== key2)));
function AuthorityPage({ runtimeRequest: runtimeRequest2, caseId = "" }) {
  const [matter, setMatter] = useState(caseId);
  return h(
    "div",
    { style: { height: "100%", overflow: "auto", padding: 20, boxSizing: "border-box" } },
    h("h2", { style: { marginTop: 0 } }, "\u6743\u5A01\u5F15\u6587"),
    h("p", null, "\u5728\u672C\u673A\u8BC6\u522B\u5F15\u6587\u3002\u547D\u4E2D\u53EA\u80FD\u5E2E\u52A9\u5B9A\u4F4D\u539F\u6587\uFF0C\u4ECD\u9700\u6838\u5BF9\u7248\u672C\u3001\u9002\u7528\u8303\u56F4\u4E0E\u6548\u529B\u3002"),
    h("label", null, "\u6848\u4EF6 ID ", h("input", { value: matter, placeholder: "\u53EF\u7559\u7A7A\uFF0C\u4EC5\u505A\u672C\u5730\u62BD\u53D6", onChange: (e) => setMatter(e.target.value) })),
    h(Workspace, { key: matter, caseId: matter.trim(), runtimeRequest: runtimeRequest2 })
  );
}
function CourtListenerSection({ form, setForm, field: field6, status: status2, setStatus, result, setResult, api: api2, run }) {
  const pass = useRef(null), file = useRef(null);
  const configure = (change) => run(async () => {
    setStatus(await api2("cl_configure", change));
    setResult(null);
  });
  const cl = (name, offset = 0) => run(async () => {
    setResult(null);
    const ids = (form.ids || "").split(",").map(Number);
    const data = name === "search" ? { query: form.query, court: form.court } : name === "get_cases" ? { clusterIds: ids } : name === "verify_citations" && !form.quote ? { citation: form.query } : { clusterId: ids[0], opinionId: Number(form.opinion), quote: form.quote, offset };
    setResult(await api2("cl_" + name, { ...data, publicConfirmed: form.consent === true }));
    setStatus(await api2("cl_status"));
  });
  return panel(
    "CourtListener \xB7 \u7F8E\u56FD\u5224\u4F8B",
    h("p", null, status2 ? [status2.configured ? "\u5BC6\u94A5\u5DF2\u4FDD\u5B58" : "\u65E0\u5BC6\u94A5", status2.enabled ? "\u5DF2\u542F\u7528" : "\u5DF2\u505C\u7528", status2.reachable === null ? "\u672A\u6D4B\u8FDE\u901A" : status2.reachable ? "\u4E0A\u6B21\u5DF2\u8FDE\u63A5" : "\u8FDE\u63A5\u5931\u8D25", status2.bulkInstalled ? "\u672C\u5730\u7D22\u5F15\u53EF\u7528" : "\u672A\u88C5\u7D22\u5F15", status2.code].filter(Boolean).join(" \xB7 ") : "\u6B63\u5728\u8BFB\u53D6\u8FDE\u63A5\u72B6\u6001"),
    row(
      h("input", { type: "password", ref: pass, autoComplete: "off", placeholder: "\u4EC5\u5B58\u5165\u7CFB\u7EDF\u94A5\u5319\u4E32" }),
      button("\u4FDD\u5B58\u5BC6\u94A5", () => {
        const token = pass.current.value;
        pass.current.value = "";
        return configure({ token })();
      }),
      button(status2?.enabled ? "\u505C\u7528" : "\u542F\u7528", () => configure({ enabled: !status2?.enabled })()),
      button("\u6E05\u9664\u5BC6\u94A5", () => configure({ clear: true })())
    ),
    row(field6("query", "\u516C\u5F00\u5F15\u6587\u6216\u68C0\u7D22\u8BCD", "345 U.S. 123"), field6("court", "\u6CD5\u9662", "scotus")),
    row(field6("ids", "\u6848\u4EF6\u7C07 ID", "\u591A\u4E2A\u7528\u82F1\u6587\u9017\u53F7\u5206\u9694"), field6("opinion", "\u610F\u89C1 ID"), field6("quote", "\u672C\u673A\u67E5\u627E\u539F\u53E5")),
    checkbox("\u786E\u8BA4\u4E0A\u8FF0\u5F15\u6587\u3001\u68C0\u7D22\u8BCD\u6216 ID \u516C\u5F00\uFF0C\u5141\u8BB8\u53D1\u9001\u81F3 CourtListener\u3002\u5F15\u53E5\u7559\u5728\u672C\u673A\u3002", !!form.consent, (v) => setForm({ ...form, consent: v })),
    row(button("\u68C0\u7D22\u5224\u4F8B", cl("search")), button("\u67E5\u5143\u6570\u636E", cl("get_cases")), button("\u8BFB\u610F\u89C1\u6B63\u6587", cl("read_case")), button("\u672C\u673A\u67E5\u53E5", cl("find_in_case")), button("\u6838\u5BF9\u5F15\u6587\u6216\u5F15\u53E5", cl("verify_citations")), result?.next != null && button("\u7EED\u8BFB\u6B63\u6587", cl("read_case", result.next))),
    display(result),
    h(
      "details",
      null,
      h("summary", null, "\u5B89\u88C5\u516C\u5F00\u5224\u4F8B\u7D22\u5F15\uFF08\u672C\u673A\uFF09"),
      h("p", null, "\u6BCF\u6B21\u6700\u591A 5000 \u6761\u3002\u9009\u62E9 JSON \u6570\u7EC4\uFF0C\u5B57\u6BB5\u4E3A volume\u3001reporter\u3001page \u5B57\u7B26\u4E32\u53CA cluster_id \u6574\u6570\u3002\u7D22\u5F15\u4E0D\u542B\u5224\u51B3\u6B63\u6587\u3002"),
      h("input", { type: "file", accept: ".json", ref: file }),
      button("\u786E\u8BA4\u4EC5\u542B\u516C\u5F00\u5F15\u6587\u5E76\u5BFC\u5165", run(async () => {
        const source = file.current.files[0];
        if (!source || source.size > 8e5) throw Error("\u8BF7\u9009\u62E9 800 KB \u4EE5\u5185\u7684\u7D22\u5F15\u5206\u7247");
        setResult(await api2("cl_bulk", { rows: JSON.parse(await source.text()), publicConfirmed: true }));
        setStatus(await api2("cl_status"));
      }))
    )
  );
}
function Workspace({ caseId, runtimeRequest: runtimeRequest2 }) {
  const [form, setForm] = useState({ text: "", query: "", offset: 0 }), [candidates, setCandidates] = useState([]), [selected, setSelected] = useState([]);
  const [queue, setQueue] = useState(null), [checked, setChecked] = useState([]), [reminder, setReminder] = useState(null);
  const [info, setInfo] = useState(null), [status2, setStatus] = useState(null), [result, setResult] = useState(null);
  const [notice, setNotice] = useState(""), [pending, setPending] = useState(false), target = useRef(null);
  const preview = useMemo(() => extractCaseCitations(form.text, form.offset), [form.text, form.offset]);
  const field6 = (key2, label, placeholder = "", type = "text") => h("label", null, label, " ", h("input", { value: form[key2] || "", placeholder, type, onChange: (e) => {
    setForm({ ...form, [key2]: e.target.value, consent: false });
    setResult(null);
  } }));
  const request = async (path, body) => {
    const res = await runtimeRequest2(base + path, body ? "POST" : "GET", body ? JSON.stringify(body) : void 0);
    const v = JSON.parse(res.body || "{}");
    if (!res.ok || v.ok === false) throw Error(v.code || "\u670D\u52A1\u6682\u4E0D\u53EF\u7528");
    return v;
  };
  const api2 = (action, data = {}) => request("legal/authorities", { action, ...data }), local = (action, data) => api2(action, { caseId, ...data });
  const run = (fn) => async () => {
    setNotice("\u5904\u7406\u4E2D\u2026");
    try {
      await fn();
      setNotice("\u64CD\u4F5C\u5B8C\u6210");
    } catch (e) {
      setNotice(e.message);
    }
  };
  const reload = async (offset = 0) => {
    setQueue(await local("list", { offset }));
    setChecked([]);
    setReminder(await request("butler/authority-reminder?caseId=" + encodeURIComponent(caseId)).catch(() => null));
  };
  useEffect(() => {
    run(async () => setStatus(await api2("cl_status")))();
  }, []);
  const processQueue = (action) => run(async () => {
    setPending(action === "claim");
    try {
      await local(action, { keys: checked, snapshot_date: form.snapshot_date, release_point: form.release_point });
    } finally {
      setPending(false);
      await reload(queue.offset);
    }
  });
  return h(
    import_react.default.Fragment,
    null,
    h("p", { role: "status", style: { position: "sticky", top: 0, background: "Canvas", color: "CanvasText" } }, notice),
    panel(
      "\u4ECE\u6587\u4E66\u62BD\u53D6",
      row(field6("originalId", "\u539F\u4EF6 ID"), field6("revision", "\u4FEE\u8BA2\u53F7"), field6("asOf", "\u6CD5\u89C4\u65F6\u70B9", "", "date")),
      h("textarea", { style: { width: "100%", minHeight: 100 }, maxLength: 5e5, placeholder: "\u7C98\u8D34\u6587\u4E66\u539F\u6587\uFF0C\u4EC5\u5728\u672C\u673A\u89E3\u6790", value: form.text, onChange: (e) => {
        setForm({ ...form, text: e.target.value, offset: 0 });
        setCandidates([]);
        setSelected([]);
      } }),
      row("\u7F8E\u56FD\u5F15\u6587\u9884\u89C8 \xB7 \u672C\u9875 " + preview.coverage.checked + " / \u5171 " + preview.coverage.detected + " \u79CD", button("\u4E0A\u4E00\u6279", () => setForm({ ...form, offset: Math.max(0, form.offset - 20) }), !form.offset), button("\u4E0B\u4E00\u6279", () => setForm({ ...form, offset: preview.coverage.next }), preview.coverage.next === null)),
      h("div", null, preview.items.map((x) => x.raw + " \xD7 " + x.count).join(" \xB7 ")),
      row(
        checkbox("\u540C\u65F6\u67E5\u4E2D\u6587\u6CD5\u89C4\u5B58\u5728\u6027", !!form.checkChinese, (v) => setForm({ ...form, checkChinese: v })),
        button("\u62BD\u53D6\u5168\u6587\u5019\u9009", run(async () => {
          const { text, originalId, revision, checkChinese, asOf } = form;
          setCandidates((await local("extract", { text, originalId, revision, checkChinese, asOf })).items);
          setSelected([]);
        }), !form.text)
      ),
      h("div", { style: { maxHeight: 320, overflow: "auto" } }, candidates.map((r, i) => h("div", { key: i }, toggle(selected, setSelected, i, r.raw_text + " \xB7 " + r.key + " \xB7 " + (r.version || r.detection_tier) + " \xB7 " + r.start + "\u2013" + r.end + " \xB7 \u5F85\u6838"), display(r.existence)))),
      row("\u5171 " + candidates.length + " \u5904", button("\u52A0\u5165\u6848\u4EF6\u7F3A\u6E90\u961F\u5217", run(async () => {
        await local("enqueue", { keys: selected.map((i) => candidates[i].key) });
        await reload();
      }), !caseId || !selected.length))
    ),
    panel(
      "\u6848\u4EF6\u547D\u540D\u7A7A\u95F4\u4E0E\u5E73\u884C\u5F15\u6587",
      row(field6("prefix", "\u524D\u7F00"), field6("title", "\u540D\u79F0"), field6("version", "\u7248\u672C"), field6("aliases", "\u522B\u540D", "\u9017\u53F7\u5206\u9694"), field6("abbreviations", "\u7F29\u5199", "\u9017\u53F7\u5206\u9694"), field6("kind", "\u6587\u79CD"), field6("jurisdiction", "\u8F96\u533A")),
      row(button("\u4FDD\u5B58\u4EBA\u5DE5\u522B\u540D", run(async () => {
        const { prefix, title, version, aliases, abbreviations, kind, jurisdiction } = form;
        setInfo(await local("manual", { namespaces: [{ prefix, title, version, kind, jurisdiction, abbreviations: (abbreviations || "").split(/[,，]/).filter(Boolean), aliases: (aliases || "").split(/[,，]/).filter(Boolean) }] }));
      }), !caseId || !form.prefix), button("\u91CD\u8F7D\u57FA\u7EBF", run(async () => setInfo(await local("reload"))), !caseId), button("\u67E5\u770B\u767B\u8BB0", run(async () => setInfo(await local("registry"))), !caseId)),
      row(field6("a", "\u5F15\u6587\u952E"), field6("b", "\u7B49\u4EF7\u952E"), button("\u786E\u8BA4\u7B49\u4EF7", run(async () => setInfo(await local("manual", { pairs: [{ a: form.a, b: form.b }] }))), !caseId || !form.a || !form.b), button("\u67E5\u7B49\u4EF7\u952E", run(async () => setInfo(await local("resolve", { key: form.a }))), !caseId || !form.a)),
      display(info)
    ),
    panel(
      "\u7F3A\u6E90\u53D1\u73B0\u961F\u5217",
      row(button("\u5237\u65B0\u961F\u5217", run(() => reload()), !caseId), reminder?.due && button("\u7BA1\u5BB6\u63D0\u9192 \xB7 \u5F85\u6293 " + reminder.queued + " \xB7 \u5931\u8D25 " + reminder.failed, () => target.current.scrollIntoView())),
      row(field6("release_point", "USC \u53D1\u5E03\u70B9", "119/95"), field6("snapshot_date", "CFR \u5FEB\u7167\u65E5", "", "date")),
      h("div", { ref: target }, queue?.items.map((item) => h("div", { key: item.key }, toggle(checked, setChecked, item.key, item.key + " \xD7 " + item.mentions + " \xB7 " + states[item.state]), item.attempts.length > 0 && h("details", null, h("summary", null, "\u6765\u6E90\u4E0E\u5C1D\u8BD5\u8BB0\u5F55"), display(item.attempts))))),
      queue && row("\u5171 " + queue.total + " \u952E", button("\u4E0A\u9875", run(() => reload(queue.offset - 10)), !queue.offset), button("\u4E0B\u9875", run(() => reload(queue.next)), queue.next === null), button("\u6293\u53D6\u9009\u5B9A\u5B98\u65B9\u539F\u4EF6", processQueue("claim"), pending || !checked.length), button("\u53D6\u6D88\u9009\u5B9A\u4EFB\u52A1", processQueue("cancel"), !checked.length), button("\u91CD\u65B0\u6392\u961F", processQueue("reset"), pending || !checked.length))
    ),
    h(CourtListenerSection, { form, setForm, field: field6, status: status2, setStatus, result, setResult, api: api2, run })
  );
}

// plugins/dsh-engine/legal/client/casebrief-card.js
var import_react2 = __toESM(require("react"), 1);
var h2 = import_react2.default.createElement;
var button2 = "rounded-md border border-ds-border px-2 py-1 disabled:opacity-60";
var field = "rounded-md border border-ds-border bg-ds-surface px-2 py-1";
function CaseBriefCard({ request, onInsert }) {
  const [form, setForm] = import_react2.default.useState({ citation: "", sourceRef: "", jurisdiction: "US", model: "", sourceConsent: false, modelConsent: false });
  const [matched, setMatched] = import_react2.default.useState(null), [brief, setBrief] = import_react2.default.useState(null), [status2, setStatus] = import_react2.default.useState(""), [busy, setBusy] = import_react2.default.useState(false);
  const session = import_react2.default.useRef(null), active = import_react2.default.useRef(null);
  const cancelCurrent = import_react2.default.useCallback(() => {
    const task = active.current;
    active.current = null;
    task?.controller.abort();
    if (task?.generating) request("casebrief/cancel", task.input).catch((e) => setStatus(e.message));
  }, [request]);
  import_react2.default.useEffect(() => cancelCurrent, [cancelCurrent]);
  const update = (key2, value) => {
    cancelCurrent();
    if (["citation", "sourceRef", "sourceConsent", "jurisdiction"].includes(key2)) setMatched(null);
    setBrief(null);
    setBusy(false);
    setStatus("");
    setForm((c) => ({ ...c, [key2]: value }));
  };
  const loadCaseBrief = async (generating) => {
    cancelCurrent();
    setBusy(true);
    setStatus("");
    setBrief(null);
    if (!generating) setMatched(null);
    const controller = new AbortController();
    session.current ??= crypto.randomUUID();
    const input4 = { ...form, sessionId: session.current, requestId: crypto.randomUUID() }, task = { controller, input: input4, generating };
    active.current = task;
    try {
      const value = await request(generating ? "casebrief/generate" : "casebrief/lookup", input4);
      if (active.current !== task || controller.signal.aborted) return;
      if (generating) setBrief(value);
      else setMatched(value);
    } catch (e) {
      if (active.current === task) setStatus(e.message);
    } finally {
      if (active.current === task) {
        active.current = null;
        setBusy(false);
      }
    }
  };
  const input3 = (key2, label) => h2("label", null, label, h2("input", { className: field, value: form[key2], onChange: (e) => update(key2, e.target.value) }));
  const consent = (key2, label) => h2("label", null, h2("input", { type: "checkbox", checked: form[key2], onChange: (e) => update(key2, e.target.checked) }), label);
  return h2(
    "section",
    null,
    h2("h2", null, "\u6848\u4F8B\u7B80\u62A5"),
    h2("label", null, "\u6CD5\u57DF", h2("select", { value: form.jurisdiction, onChange: (e) => update("jurisdiction", e.target.value) }, ...["US", "EU", "CN"].map((d) => h2("option", { key: d }, d)))),
    input3("citation", "\u6848\u4F8B\u5F15\u6CE8"),
    input3("sourceRef", "\u9009\u5B9A\u539F\u6587\uFF08\u6587\u4E66\u7F16\u53F7@\u7248\u672C\uFF09"),
    consent("sourceConsent", "\u6211\u6709\u6743\u4F7F\u7528\u9009\u5B9A\u7248\u672C\u7684\u6848\u4F8B\u539F\u6587"),
    h2("button", { type: "button", className: button2, disabled: busy || !form.sourceConsent, onClick: () => loadCaseBrief(false) }, "\u5B9A\u4F4D\u5F15\u6CE8"),
    matched && h2("p", null, matched.sourceVersion.title, " \xB7 r", matched.sourceVersion.revision, " \xB7 \u539F\u6587\u504F\u79FB ", matched.sourceVersion.offset, matched.generationAvailable ? "" : " \xB7 \u4E25\u683C\u7ED3\u6784\u5316\u8F93\u51FA\u4E0D\u53EF\u7528"),
    input3("model", "\u751F\u6210\u6A21\u578B"),
    consent("modelConsent", "\u540C\u610F\u5C06\u9009\u5B9A\u539F\u6587\u7528\u4E8E\u672C\u6B21\u751F\u6210"),
    h2("button", { type: "button", className: button2, disabled: busy || !matched?.generationAvailable || !form.modelConsent || !form.model, onClick: () => loadCaseBrief(true) }, "\u751F\u6210\u7B80\u62A5"),
    busy && h2("button", { type: "button", className: button2, onClick: () => {
      cancelCurrent();
      setBusy(false);
      setStatus("\u5DF2\u53D6\u6D88");
    } }, "\u53D6\u6D88"),
    status2 && h2("p", { role: "status" }, status2),
    brief && h2(
      "article",
      null,
      h2("p", null, brief.sourceVersion.title, " \xB7 r", brief.sourceVersion.revision),
      ...Object.entries(brief.sections).map(([name, text]) => h2("p", { key: name }, h2("strong", null, name), " ", text)),
      onInsert && h2("button", { type: "button", className: button2, onClick: () => Promise.resolve().then(() => onInsert(brief)).catch((e) => setStatus(e.message)) }, "\u63D2\u5165\u5230\u5149\u6807")
    )
  );
}

// plugins/dsh-engine/legal/client/law-library-view.js
var o = __toESM(require("react"), 1);
var t = __toESM(require("react/jsx-runtime"), 1);
var ICONS = {
  drive: ["M5.5 5.5h13l3 9h-19l3-9Z", "M2.5 14.5v4a1 1 0 0 0 1 1h17a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4", "M16 17h.01M18.5 17h.01"],
  search: ["M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z", "M15.5 15.5 20 20"],
  chevD: ["M6 9l6 6 6-6"],
  chevR: ["M9 6l6 6-6 6"],
  chevL: ["M15 6l-6 6 6 6"],
  file: ["M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z", "M14 3v4h4", "M9.5 12.5h5", "M9.5 16h5"],
  shield: ["M12 3.5 5 6v5.3c0 4.4 3 7.6 7 9.2 4-1.6 7-4.8 7-9.2V6l-7-2.5Z", "m9.3 11.8 2 2 3.4-3.6"],
  link: ["M10 14a4.2 4.2 0 0 0 6 0l3-3a4.24 4.24 0 0 0-6-6l-1.5 1.5", "M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.24 4.24 0 0 0 6 6L12.5 17.5"],
  arrowR: ["M4 12h15", "m13 6 6 6-6 6"],
  scale: ["M12 4v16", "M6 7h12", "M6 7 3.5 13a3 3 0 0 0 5 0L6 7Z", "M18 7l-2.5 6a3 3 0 0 0 5 0L18 7Z", "M8.5 20h7"],
  refresh: ["M20 12a8 8 0 1 1-2.5-5.8", "M20 3.5V8h-4.5"],
  download: ["M12 4v11", "m7 10.5 5 5 5-5", "M5 19.5h14"],
  warn: ["M12 4 2.8 19.5h18.4L12 4Z", "M12 10v4.2", "M12 16.8h.01"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 10.5v5", "M12 8h.01"]
};
var STATUS_TABS = [
  { key: "current", label: "\u73B0\u884C\u6709\u6548" },
  { key: "not_yet_effective", label: "\u5C1A\u672A\u65BD\u884C" },
  { key: "amended", label: "\u5DF2\u4FEE\u6539" },
  { key: "repealed", label: "\u5DF2\u5E9F\u6B62" },
  { key: "expired", label: "\u5DF2\u5931\u6548" },
  { key: "unknown", label: "\u672A\u6807\u6CE8" },
  { key: "all", label: "\u5168\u90E8" }
];
var STATUS_LABELS = { "01": "\u73B0\u884C\u6709\u6548", "02": "\u5C1A\u672A\u65BD\u884C", "03": "\u5DF2\u4FEE\u6539", "04": "\u5DF2\u5E9F\u6B62", "05": "\u5DF2\u5931\u6548", not_yet_effective: "\u5C1A\u672A\u65BD\u884C", amended: "\u5DF2\u4FEE\u6539", repealed: "\u5DF2\u5E9F\u6B62", expired: "\u5DF2\u5931\u6548", unknown: "\u5B98\u65B9\u672A\u6807\u6CE8" };
var FONT_KEY = "juscite.legal-reader.font-size";
var FONT_SIZES = [16, 18, 20, 22, 24];
var Icon = ({ name, size = 16, className, style: style2, strokeWidth = 1.6 }) => t.jsx("svg", {
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  className,
  style: style2,
  stroke: "currentColor",
  strokeWidth,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
  children: (ICONS[name] ?? ICONS.file).map((d, i) => t.jsx("path", { d }, i))
});
var errMsg = (e) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
var fmtBytes = (n) => !n ? "" : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;
var loadFont = () => {
  try {
    const v = Number(window.localStorage.getItem(FONT_KEY));
    return FONT_SIZES.includes(v) ? v : 18;
  } catch {
    return 18;
  }
};
function findSpans(text, query2) {
  const raw = query2.trim().split(/[\s,，。；;、/|]+/u).map((s) => s.trim()).filter(Boolean);
  const terms = [...new Set(raw.length ? raw : [query2.trim()])].sort((a, b) => b.length - a.length);
  const lower = text.toLocaleLowerCase(), spans = [];
  for (const term of terms) {
    const needle = term.toLocaleLowerCase();
    for (let pos = 0; needle && pos < lower.length; ) {
      const idx = lower.indexOf(needle, pos);
      if (idx < 0) break;
      const end = idx + needle.length;
      if (!spans.some((v) => idx < v.end && end > v.start)) spans.push({ start: idx, end });
      pos = end;
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}
function Highlight({ text, query: query2, detail = false }) {
  const spans = findSpans(text, query2);
  if (!spans.length) return t.jsx(t.Fragment, { children: text });
  const out = [];
  let pos = 0;
  for (const s of spans) {
    if (s.start > pos) out.push(text.slice(pos, s.start));
    out.push(t.jsx("mark", { className: detail ? "legal-reader-match" : void 0, children: text.slice(s.start, s.end) }, `${s.start}-${s.end}`));
    pos = s.end;
  }
  if (pos < text.length) out.push(text.slice(pos));
  return t.jsx(t.Fragment, { children: out });
}
function BackToCaseButton({ caseId, onBack }) {
  if (!caseId || typeof onBack !== "function") return null;
  return t.jsxs("button", {
    type: "button",
    className: "legal-source-button legal-back-case-button",
    "data-action": "back-to-case",
    "data-case-id": caseId,
    onClick: onBack,
    title: `\u8FD4\u56DE\u6765\u6E90\u6848\u4EF6 ${caseId}`,
    children: [t.jsx(Icon, { name: "chevL", size: 13 }), "\u8FD4\u56DE\u6848\u4EF6"]
  });
}
function LawLibraryHeader({ st, disabled, onUpdate, sourceCaseId, onBackToCase }) {
  const titleText = st.updatePhase === "available" ? `\u53D1\u73B0\u955C\u50CF\u66F4\u65B0 ${st.latestVersion || ""} \xB7 ${fmtBytes(st.updateBytes)}` : st.updatePhase === "downloading" ? `\u6B63\u5728\u4E0B\u8F7D\u955C\u50CF\u66F4\u65B0 ${st.updatePercent ?? 0}%` : st.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u5168\u5B89\u88C5" : st.updatePhase === "checking" ? "\u6B63\u5728\u68C0\u67E5\u955C\u50CF\u66F4\u65B0" : st.updatePhase === "error" ? st.error || "\u955C\u50CF\u66F4\u65B0\u68C0\u67E5\u5931\u8D25" : `\u672C\u673A\u6CD5\u89C4\u955C\u50CF${st.complete === false ? "\u4E0D\u5B8C\u6574" : "\u5C31\u7EEA"} \xB7 \u6307\u7EB9 ${st.dataVersion || "\u2014"}`;
  const subText = st.updatePhase === "available" ? "\u70B9\u51FB\u7ECF\u5B98\u65B9\u54C8\u5E0C\u94FE\u6838\u5BF9\u540E\u5B89\u88C5" : st.updatePhase === "downloading" ? `${fmtBytes(st.updateDownloadedBytes) || "0 KB"} / ${fmtBytes(st.updateBytes) || "\u672A\u77E5\u5927\u5C0F"}` : st.updatePhase === "installing" ? "\u6B63\u5728\u6821\u9A8C\u5E76\u539F\u5B50\u66FF\u6362\uFF0C\u8BF7\u4FDD\u6301\u5E94\u7528\u5F00\u542F" : st.updatePhase === "checking" ? "\u6B63\u5728\u8FDE\u63A5\u66F4\u65B0\u670D\u52A1" : st.updatePhase === "error" ? "\u70B9\u51FB\u91CD\u65B0\u68C0\u67E5" : "\u70B9\u51FB\u68C0\u67E5\u6700\u65B0\u7248\u672C";
  return t.jsx("header", {
    className: "legal-data-head",
    children: t.jsxs("div", {
      children: [
        t.jsxs("div", { className: "legal-data-head-row", children: [t.jsx("h1", { children: "\u6CD5\u5F8B\u6CD5\u89C4" }), t.jsx(BackToCaseButton, { caseId: sourceCaseId, onBack: onBackToCase })] }),
        t.jsx("p", { className: "legal-data-description", children: t.jsxs(t.Fragment, { children: [t.jsx("span", { title: st.sourceName || void 0, children: "\u672C\u673A\u6CD5\u89C4\u955C\u50CF \xB7 lccc \u552F\u4E00\u5165\u53E3" }), st.sourceDatasetCount > 1 ? ` \xB7 ${st.sourceDatasetCount} \u4E2A\u5B98\u65B9\u6570\u636E\u96C6` : ""] }) }),
        Boolean(st.sourceCoverage?.length) && t.jsxs("details", {
          className: "legal-coverage",
          children: [
            t.jsx("summary", { children: "\u67E5\u770B\u6570\u636E\u8986\u76D6\u8303\u56F4" }),
            t.jsxs("div", {
              className: "legal-coverage-panel",
              children: [
                t.jsxs("header", { children: [t.jsx("strong", { children: "\u5F53\u524D\u5DF2\u5B89\u88C5\u6CD5\u89C4\u955C\u50CF" }), t.jsxs("span", { children: ["\u5171 ", st.documentCount?.toLocaleString("zh-CN") || 0, " \u4EFD \xB7 \u6570\u636E\u7248\u672C ", st.dataVersion || "\u672A\u6807\u6CE8"] })] }),
                t.jsx("div", {
                  className: "legal-coverage-list",
                  children: st.sourceCoverage.map((item, i) => t.jsxs("section", {
                    children: [
                      t.jsxs("div", { children: [t.jsx("strong", { children: item.included.map((f) => f.label).join("\u3001") || item.dataset || `\u6570\u636E\u96C6 ${i + 1}` }), t.jsxs("span", { children: [item.catalogCount.toLocaleString("zh-CN"), " \u4EFD"] })] }),
                      item.coverageCaveat && t.jsxs("p", { children: [t.jsx(Icon, { name: "info", size: 13 }), item.coverageCaveat] }),
                      item.validityCaveat && t.jsxs("p", { children: [t.jsx(Icon, { name: "warn", size: 13 }), item.validityCaveat] })
                    ]
                  }, `${item.dataset}-${i}`))
                }),
                t.jsx("footer", { children: "\u8986\u76D6\u8303\u56F4\u968F\u6CD5\u89C4\u955C\u50CF\u66F4\u65B0\uFF1B\u68C0\u7D22\u4E0E\u5F15\u7528\u4EE5\u5F53\u524D\u5DF2\u5B89\u88C5\u7248\u672C\u4E3A\u51C6\u3002" })
              ]
            })
          ]
        }),
        st.available && t.jsxs("button", {
          type: "button",
          className: `legal-version-card is-${st.updatePhase}`,
          onClick: onUpdate,
          disabled,
          children: [
            t.jsx("span", { children: t.jsx(Icon, { name: st.updatePhase === "available" ? "download" : "refresh", size: 16 }) }),
            t.jsxs("div", { children: [t.jsx("strong", { children: titleText }), t.jsx("small", { children: subText }), st.updatePhase === "downloading" && t.jsx("i", { className: "legal-version-progress", "aria-label": `\u4E0B\u8F7D\u8FDB\u5EA6 ${st.updatePercent ?? 0}%`, children: t.jsx("b", { style: { width: `${st.updatePercent ?? 0}%` } }) })] })
          ]
        })
      ]
    })
  });
}
function LawSearchFilters({ q, setQ, statusFilter, setStatusFilter, fieldCode, setFieldCode, authority, setAuthority, categories }) {
  return t.jsxs("section", {
    className: "legal-search-panel",
    children: [
      t.jsxs("div", {
        className: "legal-search-box",
        children: [
          t.jsx(Icon, { name: "search", size: 18 }),
          t.jsx("input", { value: q, onChange: (e) => setQ(e.target.value), placeholder: "\u641C\u7D22\u6CD5\u89C4\u540D\u79F0\u3001\u6587\u53F7\uFF0C\u4F8B\u5982\uFF1A\u52B3\u52A8\u5408\u540C \u8BC9\u8BBC\u8D39\u7528", autoFocus: true }),
          q && t.jsx("button", { type: "button", onClick: () => setQ(""), "aria-label": "\u6E05\u7A7A\u641C\u7D22", children: "\xD7" })
        ]
      }),
      t.jsxs("div", {
        className: "legal-filters",
        children: [
          t.jsx("div", { className: "legal-status-tabs", children: STATUS_TABS.map((tab) => t.jsx("button", { type: "button", "aria-pressed": statusFilter === tab.key, className: statusFilter === tab.key ? "active" : "", onClick: () => setStatusFilter(tab.key), children: tab.label }, tab.key)) }),
          t.jsxs("label", { children: [t.jsx("span", { children: "\u6587\u4EF6\u7C7B\u578B\u539F\u7801" }), t.jsxs("select", { value: fieldCode, onChange: (e) => setFieldCode(e.target.value), children: [t.jsx("option", { value: "", children: "\u5168\u90E8\uFF08\u672A\u6838\u5B57\u5178\uFF09" }), categories.map((c) => t.jsxs("option", { value: c.key, children: [c.label, " \xB7 ", c.count] }, c.key))] })] }),
          t.jsxs("label", { children: [t.jsx("span", { children: "\u5730\u533A / \u5236\u5B9A\u673A\u5173" }), t.jsx("input", { value: authority, onChange: (e) => setAuthority(e.target.value), placeholder: "\u4F8B\u5982\uFF1A\u6DF1\u5733\u5E02\u3001\u5E7F\u4E1C\u7701\u4EBA\u5927" })] })
        ]
      })
    ]
  });
}
function LawResultColumn({ loading, items, total, page, totalPages, setPage, statusFilter, hasFilters, resetFilters, activeId, openDoc, q }) {
  return t.jsxs("section", {
    className: `legal-result-column${loading ? " is-loading" : ""}`,
    "aria-busy": loading,
    children: [
      t.jsx("span", { className: "legal-result-progress", "aria-hidden": true }),
      t.jsxs("div", {
        className: "legal-result-summary",
        children: [
          t.jsxs("div", { children: [t.jsx("strong", { children: loading ? "\u68C0\u7D22\u4E2D" : total.toLocaleString("zh-CN") }), t.jsx("span", { children: loading ? "\u8BF7\u7A0D\u5019\u2026" : "\u4EFD\u6CD5\u89C4" }), statusFilter === "current" && t.jsx("em", { children: "\u4EC5\u542B\u5B98\u65B9\u6807\u6CE8\u73B0\u884C\u6709\u6548\u7684\u6587\u4EF6\uFF1B\u672A\u6807\u6CE8\u6548\u529B\u7684\u5728\u300C\u672A\u6807\u6CE8\u300D\u7EC4\u5355\u72EC\u6838\u5BF9" }), !["current", "all"].includes(statusFilter) && t.jsx("em", { children: "\u5305\u542B\u975E\u73B0\u884C\u4F9D\u636E\uFF0C\u5F15\u7528\u524D\u8BF7\u6838\u5BF9\u9002\u7528\u65F6\u95F4" })] }),
          hasFilters && t.jsx("button", { type: "button", onClick: resetFilters, children: "\u91CD\u7F6E\u7B5B\u9009" })
        ]
      }),
      !loading && items.length === 0 ? t.jsxs("div", { className: "legal-empty", children: [t.jsx("span", { className: "legal-empty-icon", children: t.jsx(Icon, { name: "search", size: 24 }) }), t.jsx("strong", { children: "\u6CA1\u6709\u627E\u5230\u5339\u914D\u6CD5\u89C4" }), t.jsx("span", { children: "\u5C1D\u8BD5\u7F29\u77ED\u5173\u952E\u8BCD\uFF0C\u6216\u8C03\u6574\u6548\u529B\u72B6\u6001\u548C\u7B5B\u9009\u3002" }), hasFilters && t.jsx("button", { type: "button", onClick: resetFilters, children: "\u6E05\u9664\u5168\u90E8\u7B5B\u9009" })] }) : t.jsx("div", {
        className: "legal-result-list",
        children: items.map((item) => t.jsxs("button", {
          type: "button",
          className: `legal-result-card${activeId === item.id ? " active" : ""}`,
          onClick: () => void openDoc(item.id),
          children: [
            t.jsxs("div", { className: "legal-result-title", children: [t.jsx("strong", { children: t.jsx(Highlight, { text: item.title, query: q }) }), t.jsx("span", { className: `legal-status s-${item.status}`, children: STATUS_LABELS[item.status] || "\u5B98\u65B9\u672A\u6807\u6CE8" })] }),
            t.jsxs("div", { className: "legal-result-meta", children: [t.jsx("span", { children: item.category || "\u6CD5\u5F8B\u6587\u4EF6" }), item.documentNumber && t.jsxs(t.Fragment, { children: [t.jsx("i", {}), t.jsx("span", { children: item.documentNumber })] }), item.issuingAuthority && t.jsxs(t.Fragment, { children: [t.jsx("i", {}), t.jsx("span", { children: item.issuingAuthority })] }), item.effectiveDate && t.jsxs(t.Fragment, { children: [t.jsx("i", {}), t.jsxs("span", { children: [item.effectiveDate, " \u65BD\u884C"] })] })] }),
            item.snippet && t.jsxs("p", { children: [item.articleNo && t.jsxs("b", { children: [item.articleNo, "\u3000"] }), t.jsx(Highlight, { text: item.snippet, query: q })] }),
            t.jsxs("footer", { children: [t.jsx("span", { children: item.contentAvailability === "metadata_only" ? "\u4EC5\u76EE\u5F55\u5143\u6570\u636E" : item.articleCount ? `${item.articleCount} \u6761` : "\u5168\u6587\u6587\u4EF6" }), t.jsxs("span", { children: [item.contentAvailability === "metadata_only" ? "\u67E5\u770B\u76EE\u5F55\u4FE1\u606F" : "\u67E5\u770B\u5168\u6587", t.jsx(Icon, { name: "arrowR", size: 13 })] })] })
          ]
        }, item.id))
      }),
      totalPages > 1 && t.jsxs("div", { className: "legal-pagination", children: [t.jsx("button", { disabled: page <= 1, onClick: () => setPage((p) => p - 1), children: "\u4E0A\u4E00\u9875" }), t.jsxs("span", { children: [page, " / ", totalPages] }), t.jsx("button", { disabled: page >= totalPages, onClick: () => setPage((p) => p + 1), children: "\u4E0B\u4E00\u9875" })] })
    ]
  });
}
function LawDetailPanel({ doc, loading, fontSize, setFontSize, detailQuery, setDetailQuery, matchIdx, matchCount, stepMatch, detailRef, searchInputRef, fontMenuRef, onClose, openDoc, lawApi, sourceCaseId, onBackToCase }) {
  return t.jsxs("aside", {
    ref: detailRef,
    className: "legal-detail-panel",
    style: { "--legal-reader-font-size": `${fontSize}px` },
    children: [
      t.jsxs("header", {
        children: [
          t.jsx("button", { type: "button", className: "legal-detail-close", onClick: onClose, "aria-label": "\u5173\u95ED\u8BE6\u60C5", children: "\xD7" }),
          t.jsxs("div", { className: "legal-detail-title-row", children: [t.jsx("span", { className: `legal-status s-${doc.status}`, children: STATUS_LABELS[doc.status] || "\u5B98\u65B9\u672A\u6807\u6CE8" }), t.jsx("h2", { children: doc.title })] }),
          t.jsxs("div", {
            className: "legal-detail-info-row",
            children: [
              t.jsxs("div", { className: "legal-detail-meta", children: [doc.documentNumber && t.jsxs("span", { children: [t.jsx("b", { children: "\u6587\u53F7" }), doc.documentNumber] }), doc.issuingAuthority && t.jsxs("span", { children: [t.jsx("b", { children: "\u5236\u5B9A\u673A\u5173" }), doc.issuingAuthority] }), doc.publicationDate && t.jsxs("span", { children: [t.jsx("b", { children: "\u516C\u5E03\u65E5\u671F" }), doc.publicationDate] }), doc.effectiveDate && t.jsxs("span", { children: [t.jsx("b", { children: "\u65BD\u884C\u65E5\u671F" }), doc.effectiveDate] })] }),
              t.jsxs("div", { className: "legal-detail-actions", children: [t.jsx(BackToCaseButton, { caseId: sourceCaseId, onBack: onBackToCase }), t.jsxs("button", { type: "button", className: "legal-source-button", title: doc.sourceUrl || "\u955C\u50CF\u672A\u63D0\u4F9B\u539F\u6587\u94FE\u63A5", onClick: () => lawApi.openSource({ id: doc.id, url: doc.sourceUrl }), children: [t.jsx(Icon, { name: "link", size: 13 }), "\u5B98\u65B9\u6765\u6E90"] })] })
            ]
          })
        ]
      }),
      t.jsxs("div", {
        className: "legal-reader-toolbar",
        children: [
          t.jsxs("details", {
            ref: fontMenuRef,
            className: "legal-reader-font-menu",
            children: [
              t.jsxs("summary", { "aria-label": `\u6B63\u6587\u5B57\u53F7 ${fontSize} \u50CF\u7D20`, children: [t.jsx("span", { className: "legal-reader-font-glyph", children: "Aa" }), t.jsx("span", { className: "legal-reader-font-value", children: fontSize }), t.jsx(Icon, { name: "chevD", size: 12 })] }),
              t.jsxs("div", { className: "legal-reader-font-popover", children: [t.jsxs("header", { children: [t.jsx("strong", { children: "\u6B63\u6587\u5B57\u53F7" }), t.jsxs("span", { children: [fontSize, "px"] })] }), t.jsx("div", { children: FONT_SIZES.map((sz) => t.jsx("button", { type: "button", className: fontSize === sz ? "active" : "", "aria-pressed": fontSize === sz, onClick: () => {
                setFontSize(sz);
                fontMenuRef.current?.removeAttribute("open");
              }, children: sz }, sz)) })] })
            ]
          }),
          t.jsxs("div", {
            className: `legal-reader-search${detailQuery ? " has-query" : ""}`,
            children: [
              t.jsx(Icon, { name: "search", size: 15 }),
              t.jsx("input", { ref: searchInputRef, value: detailQuery, onChange: (e) => setDetailQuery(e.target.value), onKeyDown: (e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  stepMatch(e.shiftKey ? -1 : 1);
                }
              }, placeholder: "\u5728\u6B63\u6587\u4E2D\u641C\u7D22\uFF08Ctrl+F\uFF09", "aria-label": "\u5728\u6CD5\u89C4\u6B63\u6587\u4E2D\u641C\u7D22" }),
              detailQuery && t.jsxs("span", { className: "legal-reader-search-count", children: [matchCount ? Math.min(matchIdx + 1, matchCount) : 0, " / ", matchCount] }),
              detailQuery && t.jsx("button", { type: "button", onClick: () => stepMatch(-1), disabled: !matchCount, "aria-label": "\u4E0A\u4E00\u4E2A\u5339\u914D", children: t.jsx(Icon, { name: "chevL", size: 14 }) }),
              detailQuery && t.jsx("button", { type: "button", onClick: () => stepMatch(1), disabled: !matchCount, "aria-label": "\u4E0B\u4E00\u4E2A\u5339\u914D", children: t.jsx(Icon, { name: "chevR", size: 14 }) }),
              detailQuery && t.jsx("button", { type: "button", className: "legal-reader-search-clear", onClick: () => {
                setDetailQuery("");
                searchInputRef.current?.focus();
              }, "aria-label": "\u6E05\u7A7A\u6B63\u6587\u641C\u7D22", children: "\xD7" })
            ]
          })
        ]
      }),
      t.jsx("div", {
        className: "legal-detail-body",
        children: loading ? t.jsx("div", { className: "legal-detail-loading", children: "\u6B63\u5728\u52A0\u8F7D\u6CD5\u89C4\u5168\u6587\u2026" }) : t.jsxs(t.Fragment, {
          children: [
            doc.status !== "01" && t.jsxs("div", { className: "legal-validity-warning", children: [t.jsx(Icon, { name: "warn", size: 15 }), t.jsxs("span", { children: [t.jsx("strong", { children: STATUS_LABELS[doc.status] || "\u5B98\u65B9\u672A\u6807\u6CE8" }), "\u3000\u672C\u6587\u4EF6\u4E0D\u662F\u5DF2\u6838\u9A8C\u7684\u73B0\u884C\u4F9D\u636E\uFF0C\u5F15\u7528\u524D\u8BF7\u7ED3\u5408\u884C\u4E3A\u53D1\u751F\u65F6\u95F4\u548C\u540E\u7EED\u6CBF\u9769\u6838\u5BF9\uFF1B\u300C\u6CD5\u89C4\u6838\u9A8C\u300D\u9875\u53EF\u6309\u5177\u4F53\u65F6\u70B9\u8D70\u6548\u529B\u95F8\u3002"] })] }),
            doc.contentAvailability === "metadata_only" && t.jsxs("div", { className: "legal-content-warning", children: [t.jsx(Icon, { name: "warn", size: 15 }), t.jsxs("span", { children: [t.jsx("strong", { children: "\u5B98\u65B9\u4EC5\u63D0\u4F9B\u76EE\u5F55\u5143\u6570\u636E" }), "\u3000\u53EF\u6309\u6807\u9898\u3001\u6587\u53F7\u548C\u5236\u5B9A\u673A\u5173\u53D1\u73B0\u672C\u6587\u4EF6\uFF0C\u4F46\u5F53\u524D\u955C\u50CF\u6CA1\u6709\u53EF\u6838\u9A8C\u6B63\u6587\uFF0C\u4E0D\u80FD\u636E\u6B64\u5F15\u7528\u5177\u4F53\u6761\u6587\u3002\u8BF7\u901A\u8FC7\u300C\u5B98\u65B9\u6765\u6E90\u300D\u53E6\u884C\u6838\u9A8C\u539F\u6587\u3002"] })] }),
            doc.contentAvailability === "ocr_text" && t.jsxs("div", { className: "legal-content-warning", children: [t.jsx(Icon, { name: "warn", size: 15 }), t.jsxs("span", { children: [t.jsx("strong", { children: "\u56FE\u7247 OCR \u6587\u672C\uFF0C\u5F15\u7528\u524D\u5FC5\u987B\u6838\u5BF9\u539F\u56FE" }), "\u3000\u672C\u9875\u6587\u5B57\u7531\u672C\u673A\u4ECE\u5B98\u65B9\u9875\u9762\u56FE\u7247\u8BC6\u522B\uFF0C\u53EF\u7528\u4E8E\u68C0\u7D22\u548C\u5B9A\u4F4D\uFF0C\u4F46\u4E0D\u4F5C\u4E3A\u5DF2\u6838\u9A8C\u6761\u6587\u8BC1\u636E\u3002\u8BF7\u70B9\u51FB\u300C\u5B98\u65B9\u6765\u6E90\u300D\u9010\u5B57\u6838\u5BF9\u540E\u518D\u5F15\u7528\u3002"] })] }),
            doc.history.length > 1 && t.jsxs("section", { className: "legal-history", children: [t.jsx("h3", { children: "\u7248\u672C\u6CBF\u9769" }), t.jsx("div", { children: doc.history.map((h14, i) => t.jsxs("button", { type: "button", className: h14.bbbs === doc.id || h14.highLight ? "current" : "", disabled: !h14.bbbs || h14.bbbs === doc.id, onClick: () => h14.bbbs && void openDoc(h14.bbbs), children: [t.jsx("span", { children: h14.gbrq || "\u65E5\u671F\u672A\u6807\u6CE8" }), t.jsx("strong", { children: h14.bbbs === doc.id || h14.highLight ? "\u5F53\u524D\u67E5\u770B" : h14.status ? STATUS_LABELS[h14.status] || "\u67E5\u770B\u7248\u672C" : "\u67E5\u770B\u7248\u672C" })] }, `${h14.bbbs || h14.gbrq || i}`)) })] }),
            doc.contentAvailability !== "metadata_only" && doc.preamble && t.jsx("div", { className: "legal-preamble", children: t.jsx(Highlight, { text: doc.preamble, query: detailQuery, detail: true }) }),
            t.jsx("div", { className: "legal-articles", children: doc.articles.map((a) => t.jsxs("article", { id: `law-article-${a.index}`, children: [a.context.length > 0 && t.jsx("div", { className: "legal-article-context", children: t.jsx(Highlight, { text: a.context.join("\u3000"), query: detailQuery, detail: true }) }), a.articleNo && t.jsx("h3", { children: t.jsx(Highlight, { text: a.articleNo, query: detailQuery, detail: true }) }), t.jsx("p", { children: t.jsx(Highlight, { text: a.content, query: detailQuery, detail: true }) })] }, a.index)) })
          ]
        })
      })
    ]
  });
}
function LawSetupView({ st, ready, busy, disabled, error, lawApi, onUpdate }) {
  const title = ready ? st.updatePhase === "downloading" ? "\u6B63\u5728\u4E0B\u8F7D\u6CD5\u89C4\u955C\u50CF" : st.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u88C5\u6CD5\u89C4\u955C\u50CF" : "\u83B7\u53D6\u672C\u673A\u6CD5\u89C4\u955C\u50CF" : "\u6B63\u5728\u8BFB\u53D6\u6CD5\u89C4\u955C\u50CF\u72B6\u6001";
  const cta = ready ? st.updatePhase === "checking" ? "\u6B63\u5728\u83B7\u53D6\u4E0B\u8F7D\u4FE1\u606F\u2026" : st.updatePhase === "downloading" ? `\u6B63\u5728\u4E0B\u8F7D ${st.updatePercent ?? 0}%` : st.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u88C5\u2026" : busy ? "\u6B63\u5728\u51C6\u5907\u4E0B\u8F7D\u2026" : st.updatePhase === "error" || error ? "\u91CD\u8BD5" : "\u68C0\u67E5\u5E76\u83B7\u53D6\u955C\u50CF\u66F4\u65B0" : "\u6B63\u5728\u8BFB\u53D6\u2026";
  return t.jsx("section", {
    className: "legal-setup",
    "aria-labelledby": "legal-setup-title",
    "aria-busy": disabled,
    children: t.jsxs("div", {
      className: "legal-setup-card",
      children: [
        t.jsx("span", { className: "legal-setup-icon", children: t.jsx(Icon, { name: "scale", size: 26 }) }),
        t.jsx("h2", { id: "legal-setup-title", children: title }),
        t.jsx("p", { children: "\u5B89\u88C5\u672C\u673A\u6CD5\u89C4\u955C\u50CF\u540E\uFF0C\u53EF\u68C0\u7D22\u6CD5\u89C4\u540D\u79F0\u3001\u6587\u53F7\uFF0C\u5E76\u9605\u8BFB\u539F\u6587\uFF1B\u5168\u7A0B\u672C\u673A\u8BFB\u53D6\uFF0C\u4E0D\u8981\u6C42\u4EFB\u4F55\u7B2C\u4E09\u65B9\u8D26\u53F7\u3002" }),
        t.jsxs("div", { className: "legal-setup-benefits", children: [t.jsxs("span", { children: [t.jsx(Icon, { name: "drive", size: 14 }), "\u672C\u5730\u5B58\u50A8 \xB7 \u79BB\u7EBF\u67E5\u9605"] }), t.jsxs("span", { children: [t.jsx(Icon, { name: "shield", size: 14 }), "\u5B89\u88C5\u7ECF\u5B98\u65B9\u54C8\u5E0C\u94FE\u6838\u5BF9"] })] }),
        t.jsxs("div", {
          className: "legal-setup-download",
          children: [
            t.jsx("div", {
              className: "legal-setup-status",
              role: "status",
              children: st.updatePhase === "downloading" ? t.jsxs(t.Fragment, { children: [t.jsxs("strong", { children: ["\u4E0B\u8F7D\u8FDB\u5EA6 ", st.updatePercent ?? 0, "%"] }), t.jsxs("span", { children: [fmtBytes(st.updateDownloadedBytes) || "0 KB", " / ", fmtBytes(st.updateBytes) || "\u6B63\u5728\u83B7\u53D6\u5927\u5C0F"] })] }) : st.updatePhase === "installing" ? t.jsxs(t.Fragment, { children: [t.jsx("strong", { children: "\u6B63\u5728\u6821\u9A8C\u5E76\u5B89\u88C5\uFF0C\u8BF7\u4FDD\u6301\u5E94\u7528\u5F00\u542F" }), t.jsx("span", { children: "\u5B8C\u6210\u540E\u81EA\u52A8\u8FDB\u5165\u68C0\u7D22\u9875\u9762" })] }) : t.jsxs(t.Fragment, { children: [t.jsx("strong", { children: st.updateBytes ? `\u4E0B\u8F7D\u5927\u5C0F ${fmtBytes(st.updateBytes)}` : "\u955C\u50CF\u66F4\u65B0\u9700\u8981\u8054\u7F51" }), t.jsx("span", { children: "\u66F4\u65B0\u53EA\u7ECF\u73B0\u6709\u955C\u50CF\u66F4\u65B0\u5165\u53E3\uFF0C\u5B8C\u6210\u540E\u81EA\u52A8\u542F\u7528" })] })
            }),
            st.updatePhase === "downloading" && t.jsx("div", { className: "legal-setup-progress", role: "progressbar", "aria-label": "\u6CD5\u89C4\u955C\u50CF\u4E0B\u8F7D\u8FDB\u5EA6", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": st.updatePercent ?? 0, children: t.jsx("span", { style: { width: `${st.updatePercent ?? 0}%` } }) }),
            (error || st.updatePhase === "error") && t.jsxs("div", { className: "legal-setup-error", role: "alert", children: [t.jsx(Icon, { name: "warn", size: 16 }), t.jsx("span", { children: error || st.error || "\u955C\u50CF\u4E0D\u53EF\u7528\u6216\u66F4\u65B0\u68C0\u67E5\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u672C\u673A\u955C\u50CF\u5B89\u88C5\u72B6\u6001\u540E\u91CD\u8BD5\u3002" })] }),
            t.jsxs("button", { type: "button", className: "legal-setup-action", onClick: onUpdate, disabled: disabled || !lawApi, children: [t.jsx(Icon, { name: disabled ? "refresh" : "download", size: 16 }), cta] }),
            t.jsx("small", { children: "\u66F4\u65B0\u671F\u95F4\u53EF\u4F7F\u7528\u5176\u4ED6\u529F\u80FD\uFF0C\u8FD4\u56DE\u6B64\u9875\u67E5\u770B\u8FDB\u5EA6\u3002" })
          ]
        })
      ]
    })
  });
}
function useDetailHighlights(doc, detailQuery, setDetailQuery, matchIdx, setMatchIdx, detailRef, searchInputRef, fontMenuRef) {
  const matchCount = o.useMemo(() => {
    if (!doc || !detailQuery.trim()) return 0;
    return findSpans([doc.preamble || "", ...doc.articles.flatMap((a) => [a.context.join("\u3000"), a.articleNo || "", a.content])].join("\n"), detailQuery).length;
  }, [doc, detailQuery]);
  o.useEffect(() => {
    setMatchIdx(0);
  }, [doc?.id, detailQuery]);
  o.useEffect(() => {
    const els = detailRef.current?.querySelectorAll(".legal-reader-match");
    if (!els?.length || !detailQuery.trim()) return;
    els.forEach((el) => el.classList.remove("is-current"));
    const hit = els[Math.min(matchIdx, els.length - 1)];
    hit?.classList.add("is-current");
    hit?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [matchIdx, doc?.id, matchCount, detailQuery]);
  o.useEffect(() => {
    if (!doc) return;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLocaleLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "Escape" && document.activeElement === searchInputRef.current) {
        setDetailQuery("");
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doc]);
  o.useEffect(() => {
    const onPtr = (e) => {
      const m = fontMenuRef.current;
      if (m?.open && !m.contains(e.target)) m.removeAttribute("open");
    };
    document.addEventListener("pointerdown", onPtr);
    return () => document.removeEventListener("pointerdown", onPtr);
  }, []);
  return matchCount;
}
function useLawMirrorStatus(lawApi, setError) {
  const [st, setSt] = o.useState({ available: false, updatePhase: "idle" }), [ready, setReady] = o.useState(false), [updBusy, setUpdBusy] = o.useState(false);
  const updLock = o.useRef(false), [categories, setCategories] = o.useState([]);
  o.useEffect(() => {
    if (!lawApi) {
      setReady(true);
      setError("\u6CD5\u89C4\u5E93\u63A5\u53E3\u672A\u63A5\u5165\uFF1A\u8BF7\u786E\u8BA4 legal \u63D2\u4EF6\u5DF2\u542F\u7528\u3002");
      return;
    }
    let dead = false;
    lawApi.status().then(async (s) => {
      if (dead) return;
      setSt(s);
      setReady(true);
      if (!s.available && ["idle", "current"].includes(s.updatePhase)) {
        setSt({ ...s, updatePhase: "checking" });
        const next = await lawApi.updateCheck();
        if (!dead) setSt(next);
      }
    }).catch((e) => {
      if (!dead) {
        setReady(true);
        setError(errMsg(e));
      }
    });
    return () => {
      dead = true;
    };
  }, []);
  o.useEffect(() => {
    if (!st.available || !lawApi) return;
    let dead = false;
    lawApi.facets().then((f) => {
      if (!dead) setCategories(f?.categories || []);
    }).catch((e) => {
      if (!dead) setError(errMsg(e));
    });
    return () => {
      dead = true;
    };
  }, [st.available, st.dataVersion]);
  const triggerUpdate = async () => {
    if (!lawApi || updLock.current || ["checking", "downloading", "installing"].includes(st.updatePhase)) return;
    updLock.current = true;
    setUpdBusy(true);
    setError("");
    try {
      let cur = st;
      if (cur.updatePhase !== "available") {
        cur = await lawApi.updateCheck();
        setSt(cur);
      }
      if ((!st.available || st.updatePhase === "available") && cur.updatePhase === "available") setSt(await lawApi.updateInstall());
      else if (!cur.available && cur.updatePhase === "current") setError("\u672C\u673A\u6CD5\u89C4\u955C\u50CF\u5DF2\u662F\u53EF\u7528\u72B6\u6001\uFF0C\u6CA1\u6709\u53EF\u4E0B\u8F7D\u7684\u66F4\u65B0\u3002");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      updLock.current = false;
      setUpdBusy(false);
    }
  };
  return { st, ready, updBusy, categories, triggerUpdate, disabled: !ready || updBusy || ["checking", "downloading", "installing"].includes(st.updatePhase) };
}
function LawLibraryView({ lawApi, navigationTarget, onNavigateApplication }) {
  const [error, setError] = o.useState(""), { st, ready, updBusy, categories, triggerUpdate, disabled } = useLawMirrorStatus(lawApi, setError);
  const [q, setQ] = o.useState(""), [statusFilter, setStatusFilter] = o.useState("current"), [fieldCode, setFieldCode] = o.useState(""), [authority, setAuthority] = o.useState("");
  const [items, setItems] = o.useState([]), [total, setTotal] = o.useState(0), [page, setPage] = o.useState(1), [loading, setLoading] = o.useState(false);
  const [activeId, setActiveId] = o.useState(""), [doc, setDoc] = o.useState(null), [docLoading, setDocLoading] = o.useState(false);
  const [fontSize, setFontSize] = o.useState(loadFont), [detailQuery, setDetailQuery] = o.useState(""), [matchIdx, setMatchIdx] = o.useState(0);
  const detailRef = o.useRef(null), searchInputRef = o.useRef(null), fontMenuRef = o.useRef(null), pageSize = 20;
  const sourceCaseId = typeof navigationTarget?.caseId === "string" ? navigationTarget.caseId.trim() : "";
  const onBackToCase = o.useMemo(() => sourceCaseId && typeof onNavigateApplication === "function" ? () => {
    if (onNavigateApplication("juscite-cases-workbench", { caseId: sourceCaseId }) === false) setError("\u6848\u4EF6\u5165\u53E3\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
  } : null, [sourceCaseId, onNavigateApplication]);
  const runSearch = o.useCallback(async () => {
    if (!st.available || !lawApi) return;
    setLoading(true);
    setError("");
    try {
      const r = await lawApi.search({ q, status: statusFilter, fieldCode: fieldCode || void 0, authority: authority.trim() || void 0, page, pageSize });
      setItems(r.items || []);
      setTotal(r.total || 0);
    } catch (e) {
      setItems([]);
      setTotal(0);
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [authority, fieldCode, page, q, statusFilter, st.available, st.dataVersion]);
  o.useEffect(() => {
    const id = window.setTimeout(() => void runSearch(), q ? 260 : 0);
    return () => window.clearTimeout(id);
  }, [runSearch, q]);
  o.useEffect(() => {
    setPage(1);
  }, [q, statusFilter, fieldCode, authority]);
  o.useEffect(() => {
    try {
      window.localStorage.setItem(FONT_KEY, String(fontSize));
    } catch {
    }
  }, [fontSize]);
  const openDoc = o.useCallback(async (id) => {
    if (!lawApi) return;
    setActiveId(id);
    setDetailQuery("");
    setMatchIdx(0);
    setDocLoading(true);
    try {
      setDoc(await lawApi.get({ id }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setDocLoading(false);
    }
  }, []);
  const matchCount = useDetailHighlights(doc, detailQuery, setDetailQuery, matchIdx, setMatchIdx, detailRef, searchInputRef, fontMenuRef);
  const hasFilters = !!(q.trim() || statusFilter !== "current" || fieldCode || authority.trim());
  const resetFilters = () => {
    setQ("");
    setStatusFilter("current");
    setFieldCode("");
    setAuthority("");
  };
  return t.jsxs("div", {
    className: "juscite-law-library",
    children: [
      t.jsx(LawLibraryHeader, { st, disabled, onUpdate: () => void triggerUpdate(), sourceCaseId, onBackToCase }),
      st.available ? t.jsxs(t.Fragment, {
        children: [
          t.jsx(LawSearchFilters, { q, setQ, statusFilter, setStatusFilter, fieldCode, setFieldCode, authority, setAuthority, categories }),
          error && t.jsxs("div", { className: "legal-data-error", children: [t.jsx(Icon, { name: "warn", size: 15 }), error] }),
          t.jsxs("div", {
            className: `legal-data-workspace${doc ? " with-detail" : ""}`,
            children: [
              t.jsx(LawResultColumn, { loading, items, total, page, totalPages: Math.max(1, Math.ceil(total / pageSize)), setPage, statusFilter, hasFilters, resetFilters, activeId, openDoc, q }),
              doc && t.jsx(LawDetailPanel, { doc, loading: docLoading, fontSize, setFontSize, detailQuery, setDetailQuery, matchIdx, matchCount, stepMatch: (d) => matchCount && setMatchIdx((i) => (i + d + matchCount) % matchCount), detailRef, searchInputRef, fontMenuRef, onClose: () => {
                setDoc(null);
                setActiveId("");
              }, openDoc, lawApi, sourceCaseId, onBackToCase })
            ]
          })
        ]
      }) : t.jsx(LawSetupView, { st, ready, busy: updBusy, disabled, error, lawApi, onUpdate: () => void triggerUpdate() })
    ]
  });
}

// plugins/dsh-engine/legal/client/delivery.tsx
var import_react3 = require("react");

// plugins/dsh-engine/legal/client/law-api.js
var API = "/v1/dsh/plugin-api/api/juscite-legal";
async function call(runtimeRequest2, path, method = "GET", body) {
  const response = await runtimeRequest2(path, method, body === void 0 ? void 0 : JSON.stringify(body));
  let value;
  try {
    value = JSON.parse(response.body || "{}");
  } catch {
    throw new Error("\u6CD5\u89C4\u63A5\u53E3\u54CD\u5E94\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u91CD\u8BD5");
  }
  if (!response.ok) {
    const error = new Error(typeof value.error === "string" && !value.message ? value.error : value.message || `\u6CD5\u89C4\u63A5\u53E3 HTTP ${response.status}`);
    error.code = value.error || value.code;
    error.status = response.status;
    throw error;
  }
  return value;
}
var qs = (params = {}) => {
  const search = new URLSearchParams();
  for (const [key2, value] of Object.entries(params)) {
    if (value !== void 0 && value !== null && value !== "") search.set(key2, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};
function citationText(doc, gate, asOf) {
  const parts = [`\u300A${doc.title || ""}\u300B`];
  if (doc.documentNumber) parts.push(doc.documentNumber);
  if (doc.issuingAuthority) parts.push(doc.issuingAuthority);
  if (doc.publicationDate) parts.push(`${doc.publicationDate}\u516C\u5E03`);
  parts.push(`WJBS ${doc.id || ""}`);
  const tail = gate.decision === "ALLOWED" ? `\u7ECF\u672C\u673A\u955C\u50CF\u6548\u529B\u6838\u5BF9\uFF1A\u73B0\u884C\u6709\u6548\uFF08\u9002\u7528\u65F6\u70B9 ${asOf}\uFF0C\u65BD\u884C ${doc.effectiveDate || "\u672A\u6807\u6CE8"}\uFF09` : `\u6548\u529B\u6838\u5BF9\u672A\u901A\u8FC7\uFF08${gate.decision}\uFF1A${gate.code}\uFF09\uFF0C\u4E0D\u5F97\u4F5C\u4E3A\u73B0\u884C\u5F15\u6587`;
  return `${parts.join("\uFF0C")}
${tail}`;
}
function createLawApi(runtimeRequest2) {
  const request = (path, method, body) => call(runtimeRequest2, path, method, body);
  return {
    catalog: (params) => request(API + "/case-map/catalog" + qs(params)),
    catalogAction: (action, id) => request(API + "/case-map/" + action, "POST", { id, confirm: true }),
    delivery: (action, body) => request(API + "/case-map/delivery/" + action, "POST", body),
    caseMapList: (params = {}) => request(API + "/case-map/list" + qs(params)),
    caseMapRefresh: () => request(API + "/case-map/refresh", "POST", {}),
    caseComparisonRun: (body) => request(API + "/case-map/compare", "POST", body),
    caseComparisonGet: (params) => request(API + "/case-map/matrix" + qs(params)),
    caseComparisonEdit: (body) => request(API + "/case-map/edit", "POST", body),
    caseComparisonExport: (body) => request(API + "/case-map/export", "POST", body),
    /** 镜像安装/更新状态（缺镜像时 available=false + 真实失败信息）。 */
    referenceMaterial: (id) => request(API + "/reference-materials" + qs({ id })),
    status: () => request(`${API}/laws/status`),
    /** 分面（服务端 scope='all'|'filtered' 明确口径；categories=文件类型原码，未核）。 */
    facets: (params = {}) => request(`${API}/laws/facets${qs(params)}`),
    /** 检索（服务端游标分页：total=过滤后真实命中数，超 100 可翻到最后一条）。 */
    search: (params = {}) => request(`${API}/laws/search${qs(params)}`),
    /** 详情 + 可选 asOf 效力闸（citation.decision=ALLOWED/BLOCKED/UNKNOWN）。
     * exact Fetch 路由无参数段：id 走 query。 */
    get: ({ id, asOf } = {}) => request(`${API}/laws/documents${qs({ id, asOf })}`),
    /** 条文全文（wjbs/codes/limit）。 */
    articles: (params = {}) => request(`${API}/laws/articles${qs(params)}`),
    /** 更新三入口：只消费既有 R 路由（GET update / POST check / POST install）。 */
    updateStatus: () => request("/v1/juscite.law.library/update"),
    updateCheck: () => request("/v1/juscite.law.library/update/check", "POST", {}),
    updateInstall: () => request("/v1/juscite.law.library/update/install", "POST", {}),
    /** 官方来源：仅 http(s) 经现壳 openExternal；缺链接/未知 scheme 不执行。 */
    openSource({ url } = {}) {
      if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
      const target = window.dsGui && typeof window.dsGui.openExternal === "function" ? window.dsGui.openExternal(url) : window.open(url, "_blank", "noopener");
      return target;
    }
  };
}

// plugins/dsh-engine/legal/client/delivery.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var reasons = {
  short: "\u6B63\u6587\u4E0D\u8DB3 300 \u5B57\u7B26",
  "missing-sections": "\u6709\u6548\u8282\u4E0D\u8DB3\u56DB\u8282",
  "plan-only": "\u4EC5\u6709\u89C4\u5212",
  "trailing-announcement": "\u672B\u6BB5\u4ECD\u5728\u64AD\u62A5",
  unfinished: "\u56DE\u5408\u672A\u6B63\u5E38\u4EA4\u4ED8",
  "no-turn": "\u672A\u53D6\u5F97\u6700\u7EC8\u56DE\u5408"
};
var labels = { unread: "\u672A\u8BFB", unreadable: "\u65E0\u6CD5\u8BFB", "non-official": "\u975E\u5B98\u7F51\u6216\u5B98\u7F51\u8EAB\u4EFD\u672A\u6838", "database-unverified": "\u672A\u6838\u6743\u5A01\u6570\u636E\u5E93" };
var providers = { "not-configured": "\u670D\u52A1\u672A\u914D\u7F6E", unreachable: "\u670D\u52A1\u4E0D\u53EF\u8FBE", "no-results": "\u672A\u68C0\u7D22\u5230\u7ED3\u679C", "not-used": "\u672A\u8BB0\u5F55\u68C0\u7D22", candidates: "\u4EC5\u4F5C\u53D1\u73B0\u7EBF\u7D22" };
var bridge = createLawApi((...args) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(...args));
function DeliveryLookup({ lawApi }) {
  const [runId, run] = (0, import_react3.useState)("");
  const [caseId, select2] = (0, import_react3.useState)("");
  const [lookup, set] = (0, import_react3.useState)(null);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: "\u6309\u8C03\u7814\u7F16\u53F7\u6838\u5BF9\u4EA4\u4ED8\u72B6\u6001" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
      "\u8C03\u7814\u7F16\u53F7 ",
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { value: runId, onChange: (e) => run(e.target.value) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
      "\u6848\u4EF6\u7F16\u53F7\uFF08\u72EC\u7ACB\u8C03\u7814\u7559\u7A7A\uFF09 ",
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { value: caseId, onChange: (e) => select2(e.target.value) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { disabled: !runId.trim(), onClick: () => set({ runId: runId.trim(), caseId: caseId.trim() }), children: "\u67E5\u770B\u62A5\u544A" }),
    lookup && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DeliveryPanel, { ...lookup, lawApi }, JSON.stringify(lookup))
  ] });
}
function DeliveryPanel({ runId, caseId, lawApi = bridge }) {
  const [data, set] = (0, import_react3.useState)(null);
  const [busy, pending] = (0, import_react3.useState)(false);
  const [error, warn] = (0, import_react3.useState)("");
  const [refresh, reload] = (0, import_react3.useState)(0);
  const [consent, agree] = (0, import_react3.useState)(false);
  (0, import_react3.useEffect)(() => {
    let live = true, timer;
    const poll = async () => {
      try {
        const value = await lawApi.delivery("status", { runId, caseId });
        if (!live) return;
        set(value);
        if (value.busy) timer = setTimeout(poll, 1500);
      } catch (e) {
        if (live) {
          set(null);
          warn(e.message || "\u4EA4\u4ED8\u670D\u52A1\u4E0D\u53EF\u7528");
        }
      }
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [runId, caseId, refresh, lawApi]);
  async function act(op) {
    pending(true);
    warn("");
    try {
      await lawApi.delivery(op, { runId, caseId, turnId: data.turnId, consent });
    } catch (e) {
      warn(e.message);
    } finally {
      agree(false);
      pending(false);
      reload((x) => x + 1);
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { "aria-label": "\u8C03\u7814\u62A5\u544A\u4EA4\u4ED8", className: "jr-panel", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h3", { children: [
      "\u8C03\u7814\u62A5\u544A \xB7 ",
      runId
    ] }),
    error && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { role: "alert", children: [
      "\u4EA4\u4ED8\u72B6\u6001\u4E0D\u53EF\u7528 \xB7 ",
      error
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { disabled: busy, onClick: () => {
      warn("");
      reload((x) => x + 1);
    }, children: "\u5237\u65B0\u72B6\u6001" }),
    data && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { role: "status", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: data.state === "complete" ? "\u683C\u5F0F\u5B8C\u6574" : "\u8349\u7A3F \xB7 \u90E8\u5206\u5B8C\u6210" }),
        " \xB7 ",
        data.status,
        " ",
        reasons[data.reason],
        data.missing.length > 0 && " \xB7 \u672A\u5C55\u5F00\uFF1A" + data.missing.join("\u3001")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "\u4EC5\u68C0\u67E5\u6700\u7EC8\u56DE\u590D\u683C\u5F0F\uFF0C\u539F\u62A5\u544A\u548C\u5F15\u6587\u6838\u9A8C\u72B6\u6001\u4E0D\u53D8\u3002" }),
      data.canContinue && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: consent, onChange: (e) => agree(e.target.checked) }),
          "\u540C\u610F\u5411\u5F53\u524D\u6A21\u578B\u53D1\u9001\u539F\u7EBF\u7A0B\u4E0A\u4E0B\u6587\uFF08\u53EF\u80FD\u542B\u6848\u4EF6\u6750\u6599\uFF09\uFF0C\u53EF\u80FD\u4EA7\u751F\u8D39\u7528\u3002\u7981\u7528\u5DE5\u5177\uFF0C\u4E0D\u5199\u5165\u6587\u4E66\u3002"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { disabled: busy || !consent, onClick: () => act("continue"), children: "\u7EE7\u7EED\u4E00\u6B21" })
      ] }),
      data.continuedOnce && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
        " \u5DF2\u7533\u8BF7\u7EED\u5199\u4E00\u6B21 ",
        data.startStatus !== "started" && "\xB7 \u542F\u52A8\u672A\u786E\u8BA4\uFF0C\u8BF7\u6838\u67E5\u539F\u7EBF\u7A0B"
      ] }),
      data.busy && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { disabled: busy, onClick: () => act("stop"), children: "\u505C\u6B62\u7EED\u5199" }),
      data.continuation && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { open: true, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: "\u7EED\u5199\u6B63\u6587 \xB7 \u5F85\u590D\u6838" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("pre", { style: { whiteSpace: "pre-wrap" }, children: data.continuation })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { children: [
        data.offline && "\u79BB\u7EBF\u6216\u72B6\u6001\u4E0D\u53EF\u7528 \xB7 \u672A\u53D1\u5916\u90E8\u8BF7\u6C42\u3002",
        providers[data.provider]
      ] }),
      data.references.map((ref2, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("summary", { children: [
          "\u5019\u9009 \xB7 ",
          labels[ref2.status],
          " \xB7 ",
          ref2.title
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { overflowWrap: "anywhere" }, children: ref2.url }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { children: [
          "\u68C0\u7D22\u6458\u8981 \xB7 ",
          ref2.snippet
        ] }),
        ref2.readExcerpt && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("blockquote", { children: [
          "\u540C\u8F6E\u7F51\u9875\u8282\u9009\uFF08\u5F85\u6838\uFF09 \xB7 ",
          ref2.readExcerpt
        ] })
      ] }, i))
    ] })
  ] });
}

// plugins/dsh-engine/legal/client/research-library.js
var o2 = __toESM(require("react"), 1);
var h3 = o2.createElement;
function ResearchDocResult({ doc, gate, historical, hasText, dialog, canCopyCurrentCitation, copied, copyCitation }) {
  return h3(
    "div",
    null,
    h3("div", { className: "legal-result-title" }, h3("strong", null, doc.title || ""), h3("span", { className: `legal-status s-${doc.status}` }, doc.statusLabel || doc.status || "\u5B98\u65B9\u672A\u6807\u6CE8")),
    h3("div", { className: "legal-result-meta" }, doc.documentNumber && h3("span", null, `\u6587\u53F7 ${doc.documentNumber}`), doc.issuingAuthority && h3("span", null, doc.issuingAuthority), doc.publicationDate && h3("span", null, `${doc.publicationDate}\u516C\u5E03`), doc.effectiveDate && h3("span", null, `${doc.effectiveDate}\u65BD\u884C`)),
    historical && h3("strong", null, "\u5386\u53F2\u7248\u672C\uFF0C\u4EC5\u4F9B\u56DE\u8BFB\uFF0C\u4E0D\u4F5C\u73B0\u884C\u4F9D\u636E"),
    h3("button", { type: "button", className: "legal-setup-action", onClick: () => dialog.current.showModal() }, "\u67E5\u770B\u4F9D\u636E"),
    h3(
      "dialog",
      { ref: dialog, className: "legal-basis", "aria-label": "\u6CD5\u5F8B\u4F9D\u636E" },
      h3("button", { type: "button", className: "legal-setup-action", onClick: () => dialog.current.close() }, "\u5173\u95ED"),
      h3("h3", null, doc.title),
      h3("p", null, "\u7248\u672C\u6807\u8BC6 " + doc.id + " \xB7 \u516C\u5E03 " + (doc.publicationDate || "\u672A\u53D6\u5F97") + " \xB7 \u65BD\u884C " + (doc.effectiveDate || "\u672A\u53D6\u5F97")),
      h3("p", null, "\u9002\u7528\u65F6\u70B9 " + (doc.asOf || "\u672A\u6307\u5B9A") + " \xB7 " + (doc.statusLabel || "\u72B6\u6001\u672A\u6838") + " \xB7 " + (gate?.decision || "UNKNOWN")),
      historical && h3("strong", null, "\u5386\u53F2\u7248\u672C\uFF0C\u4E0D\u4F5C\u73B0\u884C\u4F9D\u636E"),
      doc.sourceUrl && h3("p", null, doc.sourceUrl),
      !hasText ? h3("p", null, "\u6B63\u6587\u672A\u53D6\u5F97") : doc.articles.map((a) => h3("section", { key: a.index }, h3("strong", null, a.articleNo || "\u6761\u53F7\u672A\u53D6\u5F97"), h3("p", null, a.content?.trim() || "\u6B63\u6587\u672A\u53D6\u5F97"))),
      doc.capped && h3("p", null, "\u4EC5\u663E\u793A\u5DF2\u53D6\u5F97\u7684\u6761\u6587\uFF0C\u672A\u53D6\u5F97\u5B8C\u6574\u6B63\u6587\u3002")
    ),
    gate && h3("div", { className: `legal-research-gate is-${gate.decision.toLowerCase()}`, role: "status" }, `\u5F15\u8BC1\u95F8\uFF1A${gate.decision}\uFF08${gate.code}\uFF09${gate.reasons?.length ? "\uFF1B" + gate.reasons.join("\uFF1B") : ""}`),
    h3("button", { type: "button", className: "legal-research-copy", onClick: () => void copyCitation(), disabled: !canCopyCurrentCitation, title: canCopyCurrentCitation ? "\u590D\u5236\u73B0\u884C\u5F15\u6587" : "\u95F8\u4E0D\u5141\u8BB8\u65F6\u4E0D\u53EF\u4F5C\u73B0\u884C\u5F15\u6587\u590D\u5236" }, copied ? "\u5DF2\u590D\u5236\u73B0\u884C\u5F15\u6587" : "\u590D\u5236\u73B0\u884C\u5F15\u6587"),
    !doc.asOf && h3("p", { className: "legal-research-link-note" }, "\u672A\u7ED9\u65F6\u70B9\uFF1A\u95F8\u6309\u7F3A\u65F6\u70B9 fail-closed\uFF08UNKNOWN\uFF09\uFF0C\u4E0D\u7B7E\u73B0\u884C\u3002")
  );
}
function ResearchLibraryView({ lawApi }) {
  const [query2, setQuery] = o2.useState(""), [asOf, setAsOf] = o2.useState(""), [busy, setBusy] = o2.useState(false), [error, setError] = o2.useState("");
  const [doc, setDoc] = o2.useState(null), [navigation, setNavigation] = o2.useState(null), [navigationError, setNavigationError] = o2.useState(""), [copied, setCopied] = o2.useState(false);
  const revision = o2.useRef(0), dialog = o2.useRef(null);
  o2.useEffect(() => {
    let active = true;
    lawApi.referenceMaterial("fi-official-sources-navigation").then((v) => {
      if (active) setNavigation(v);
    }).catch((e) => {
      if (active) setNavigationError(e.message);
    });
    return () => {
      active = false;
    };
  }, [lawApi]);
  const invalidate = () => {
    revision.current++;
    setBusy(false);
    setDoc(null);
    setError("");
    setCopied(false);
  };
  const lookup = async () => {
    if (!lawApi || !query2.trim()) return;
    invalidate();
    const cur = revision.current;
    setBusy(true);
    try {
      const v = await lawApi.get({ id: query2.trim(), asOf: asOf.trim() || void 0 });
      if (cur === revision.current) setDoc({ ...v, asOf: asOf.trim() });
    } catch (e) {
      if (cur === revision.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (cur === revision.current) setBusy(false);
    }
  };
  const gate = doc?.citation, historical = ["03", "04", "05"].includes(doc?.status), hasText = doc?.articles?.some((a) => a.content?.trim());
  const canCopyCurrentCitation = !!(hasText && !historical && doc.asOf && gate?.decision === "ALLOWED" && gate.signs_current);
  const copyCitation = async () => {
    if (!canCopyCurrentCitation || !doc) return;
    const cur = revision.current;
    try {
      await navigator.clipboard.writeText(citationText(doc, gate, doc.asOf));
      if (cur === revision.current) setCopied(true);
    } catch {
      if (cur === revision.current) setError("\u526A\u8D34\u677F\u4E0D\u53EF\u7528\uFF1A\u5F15\u7528\u5355\u672A\u80FD\u590D\u5236");
    }
  };
  return h3(
    "section",
    { className: "juscite-law-library legal-research", "aria-label": "\u6CD5\u89C4\u6838\u9A8C" },
    h3("h2", { style: { margin: "0", fontSize: "16px" } }, "\u6CD5\u89C4\u6838\u9A8C\uFF08\u6309\u5177\u4F53\u65F6\u70B9\uFF09"),
    h3("p", { className: "legal-data-description", style: { margin: "4px 0 0" } }, "\u8F93\u5165\u6CD5\u89C4\u540D\u79F0\u3001\u6587\u53F7\u6216 WJBS\uFF0C\u9009\u9002\u7528\u65F6\u70B9\uFF08YYYYMMDD\uFF0C\u53EF\u7A7A\uFF09\uFF1B\u6548\u529B\u6309\u672C\u673A\u955C\u50CF + \u65F6\u70B9\u6838\u5BF9\uFF0C\u95F8\u4E0D\u5141\u8BB8\u4E0D\u4F5C\u73B0\u884C\u5F15\u6587\u590D\u5236\u3002"),
    h3(
      "div",
      { className: "legal-research-form" },
      h3("input", { value: query2, onChange: (e) => {
        invalidate();
        setQuery(e.target.value);
      }, placeholder: "\u6CD5\u89C4\u540D\u79F0 / \u6587\u53F7 / WJBS", "aria-label": "\u6CD5\u89C4\u5B9A\u4F4D\u8BCD" }),
      h3("input", { name: "asOf", value: asOf, onChange: (e) => {
        invalidate();
        setAsOf(e.target.value);
      }, placeholder: "\u65F6\u70B9 YYYYMMDD", "aria-label": "\u9002\u7528\u65F6\u70B9" }),
      h3("button", { type: "button", className: "legal-setup-action", onClick: () => void lookup(), disabled: busy || !query2.trim() || !lawApi }, busy ? "\u6838\u9A8C\u4E2D\u2026" : "\u6838\u9A8C")
    ),
    error && h3("div", { className: "legal-data-error", role: "alert" }, error),
    doc && h3(ResearchDocResult, { doc, gate, historical, hasText, dialog, canCopyCurrentCitation, copied, copyCitation }),
    navigationError && h3("p", { role: "alert" }, "\u6CD5\u6E90\u5BFC\u822A\u672A\u53D6\u5F97\uFF1A" + navigationError),
    navigation && h3("section", { "aria-label": navigation.title }, h3("h3", null, navigation.title), h3("p", null, navigation.note), navigation.sources.map((s) => h3("button", { key: s.name, type: "button", className: "legal-setup-action", onClick: () => lawApi.openSource({ url: s.url }) }, s.name + " \xB7 " + s.role))),
    h3("p", { className: "legal-research-link-note" }, "\u79BB\u7EBF\u53EF\u7528\u672C\u673A\u955C\u50CF\uFF1B\u5728\u7EBF\u5B98\u65B9\u68C0\u7D22\u9700\u5728\u8BBE\u7F6E\u4E2D\u914D\u7F6E\u5BF9\u5E94\u8FDE\u63A5\uFF08\u5143\u5178/\u4F01\u67E5\u67E5\u7B49\u4EC5\u5728\u771F\u5B9E\u6388\u6743\u8FDE\u901A\u65F6\u624D\u53EF\u6807\u5DF2\u8FDE\u63A5\uFF09\u3002")
  );
}

// plugins/dsh-engine/legal/client/case-map.tsx
var import_react4 = require("react");
var import_jsx_runtime2 = require("react/jsx-runtime");
var labels2 = { unverified: "\u5F85\u6838", foreign: "\u5883\u5916\u6CD5 \xB7 \u4EC5\u4F9B\u6BD4\u8F83\u7814\u7A76", verified: "\u5DF2\u6838\u6848\u53F7" };
var relationships = { supporting: "\u6709\u5229", adverse: "\u4E0D\u5229", distinguished: "\u53EF\u533A\u5206", neutral: "\u4E2D\u6027" };
var scopes = { detail: "\u8BE6\u60C5\u5DF2\u53D6\u5F97", summary: "\u4EC5\u6458\u8981", unavailable: "\u6B63\u6587\u4E0D\u53EF\u7528" };
var unknown = "\u672A\u77E5";
var itemKey = (item) => JSON.stringify([item.sourceId, item.itemId]);
function CaseMapHub({ lawApi }) {
  const [data, setData] = (0, import_react4.useState)(null);
  const [region, setRegion] = (0, import_react4.useState)("");
  const [topic, setTopic] = (0, import_react4.useState)("");
  const [busy, setBusy] = (0, import_react4.useState)(false);
  const [error, setError] = (0, import_react4.useState)("");
  (0, import_react4.useEffect)(() => {
    let active = true;
    lawApi.caseMapList({ region, topic }).then(
      (value) => {
        if (active) setData(value);
      },
      (failure) => {
        if (active) setError(failure.message);
      }
    );
    return () => {
      active = false;
    };
  }, [lawApi, region, topic]);
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      await lawApi.caseMapRefresh();
      setData(await lawApi.caseMapList({ region, topic }));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("main", { className: "juscite-law-library", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { children: "\u6848\u4F8B\u5730\u56FE" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(CaseMapPanel, { lawApi }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h3", { children: "\u5DF2\u914D\u7F6E\u7684\u52A8\u6001\u6765\u6E90" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      "\u6CD5\u57DF ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { disabled: busy, value: region, onChange: (event) => {
        setRegion(event.target.value);
        setTopic("");
      }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: "\u5168\u90E8" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "CN", children: "\u4E2D\u56FD" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "US", children: "\u7F8E\u56FD" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "Europe", children: "\u6B27\u6D32" })
      ] })
    ] }),
    " ",
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      "\u4E3B\u9898 ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { disabled: busy, value: topic, onChange: (event) => setTopic(event.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: "\u5168\u90E8" }),
        data?.topics.map((name) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { children: name }, name))
      ] })
    ] }),
    " ",
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy, onClick: refresh, children: busy ? "\u6B63\u5728\u5237\u65B0\u2026" : "\u5237\u65B0\u6765\u6E90" }),
    error && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", children: error }),
    data?.sources.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { "aria-label": "\u6765\u6E90\u5237\u65B0\u72B6\u6001", children: data.sources.map((source) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { children: [
      source.sourceId,
      " \xB7 \u6700\u8FD1\u6210\u529F ",
      source.updatedAt ? new Date(source.updatedAt).toLocaleString() : unknown,
      source.error && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { role: "status", children: [
        " \xB7 ",
        source.error.code,
        " \xB7 ",
        source.error.message
      ] })
    ] }, source.sourceId)) }),
    data && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(CaseMapExplorer, { groups: data.groups, openSource: lawApi.openSource })
  ] });
}
function CaseMapExplorer({ groups, openSource }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { children: Object.entries(groups).map(([group2, items]) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("h3", { children: [
      labels2[group2],
      "\uFF08",
      items.length,
      "\uFF09"
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { children: items.map((item) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { children: item.title }),
      " \xB7 ",
      item.region,
      " \xB7 ",
      item.topic,
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        "\u6848\u53F7 ",
        item.caseNumber ?? unknown,
        " \xB7 \u6CD5\u9662 ",
        item.court ?? unknown,
        " \xB7 \u88C1\u5224\u65E5\u671F ",
        item.judgmentDate ?? unknown
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        item.sourceId,
        " \xB7 ",
        scopes[item.evidenceScope],
        " \xB7 \u6765\u6E90\u7248\u672C ",
        item.version,
        " ",
        item.url && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { onClick: () => openSource(item), children: "\u6253\u5F00\u6765\u6E90" })
      ] }),
      item.excerpt && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: item.excerpt })
    ] }, itemKey(item))) })
  ] }, group2)) });
}
var emptyFact = () => ({ document: "", revision: "", page: 1 });
var factors = (fields) => Object.values(fields).flat().join("\uFF1B") || "\u2014";
function ComparisonRow({ row: row2, disabled, save, openSource }) {
  const [relation, setRelation] = (0, import_react4.useState)(row2.manualRelation ?? "");
  const [reason, setReason] = (0, import_react4.useState)(row2.manualReason);
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("tr", { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("th", { scope: "row", children: [
      row2.title,
      row2.url && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { onClick: () => openSource(row2), children: "\u6765\u6E90" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("td", { children: [
      row2.caseNumber ?? unknown,
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("br", {}),
      row2.court ?? unknown,
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("br", {}),
      row2.judgmentDate ?? unknown
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("td", { children: [
      labels2[row2.verification],
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("br", {}),
      scopes[row2.evidenceScope],
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("br", {}),
      row2.sourceId,
      " \xB7 v",
      row2.sourceVersion
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("td", { children: factors(row2.model.similarity) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("td", { children: factors(row2.model.difference) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("td", { children: factors(row2.model.risk) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("td", { children: relationships[row2.model.legal_value] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("td", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { "aria-label": row2.title + " \u4EBA\u5DE5\u5224\u65AD", value: relation, onChange: (event) => setRelation(event.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: "\u672A\u786E\u5B9A" }),
        Object.entries(relationships).map(([value, label]) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value, children: label }, value))
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("textarea", { "aria-label": row2.title + " \u4EBA\u5DE5\u7406\u7531", value: reason, onChange: (event) => setReason(event.target.value) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled, onClick: () => save(row2, relation || null, reason), children: "\u4FDD\u5B58\u4EBA\u5DE5\u5224\u65AD" })
    ] })
  ] });
}
function ComparisonForm({ busy, matrix, caseId, setCaseId, model, setModel, items, selected, setSelected, facts, setFacts, approved, setApproved, generate }) {
  const editFact = (index, key2, value) => {
    setApproved(false);
    setFacts((cur) => cur.map((f, pos) => pos === index ? { ...f, [key2]: value } : f));
  };
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("form", { onSubmit: generate, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("fieldset", { disabled: busy, children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("legend", { children: "\u9009\u62E9\u6BD4\u8F83\u8303\u56F4" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      "\u6848\u5377 ID ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { required: true, disabled: Boolean(matrix), value: caseId, onChange: (e) => {
        setCaseId(e.target.value);
        setApproved(false);
      } })
    ] }),
    " ",
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      "\u6A21\u578B ID ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { required: true, value: model, onChange: (e) => {
        setModel(e.target.value);
        setApproved(false);
      } })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("fieldset", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("legend", { children: "\u6848\u4F8B\uFF08\u6700\u591A 12 \u4E2A\uFF09" }),
      items.map((item) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "block" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "input",
          {
            type: "checkbox",
            disabled: selected.length >= 12 && !selected.includes(itemKey(item)),
            checked: selected.includes(itemKey(item)),
            onChange: (e) => {
              const k = itemKey(item);
              setSelected((cur) => e.target.checked ? [...cur, k] : cur.filter((v) => v !== k));
              setApproved(false);
            }
          }
        ),
        item.title,
        " \xB7 ",
        item.sourceId,
        " \xB7 ",
        labels2[item.verification]
      ] }, itemKey(item)))
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("fieldset", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("legend", { children: "\u672C\u6848\u6750\u6599\u9875\u5F15\u7528" }),
      facts.map((fact, i) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
          "\u6750\u6599 ID ",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { required: true, value: fact.document, onChange: (e) => editFact(i, "document", e.target.value) })
        ] }),
        " ",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
          "\u7248\u672C ",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { required: true, value: fact.revision, onChange: (e) => editFact(i, "revision", e.target.value) })
        ] }),
        " ",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
          "\u9875\u53F7 ",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "number", min: 1, required: true, value: fact.page, onChange: (e) => editFact(i, "page", Number(e.target.value)) })
        ] }),
        " ",
        facts.length > 1 && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", onClick: () => {
          setFacts(facts.filter((_, r) => r !== i));
          setApproved(false);
        }, children: "\u79FB\u9664" })
      ] }, i)),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", disabled: facts.length >= 12, onClick: () => {
        setFacts([...facts, emptyFact()]);
        setApproved(false);
      }, children: "\u6DFB\u52A0\u6750\u6599\u9875" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "checkbox", checked: approved, onChange: (e) => setApproved(e.target.checked) }),
      " \u786E\u8BA4\u5C06\u6240\u9009\u6848\u4F8B\u4E0E\u6750\u6599\u9875\u6458\u5F55\u53D1\u9001\u7ED9\u6240\u9009\u6A21\u578B\uFF0C\u5185\u5BB9\u987B\u901A\u8FC7\u9690\u79C1\u5BA1\u67E5"
    ] }),
    " ",
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: !approved || !selected.length, children: matrix ? "\u91CD\u65B0\u751F\u6210" : "\u751F\u6210\u77E9\u9635" })
  ] }) });
}
function CaseComparisonRegion({ lawApi }) {
  const [items, setItems] = (0, import_react4.useState)([]), [selected, setSelected] = (0, import_react4.useState)([]), [facts, setFacts] = (0, import_react4.useState)([emptyFact()]);
  const [caseId, setCaseId] = (0, import_react4.useState)(""), [model, setModel] = (0, import_react4.useState)(""), [approved, setApproved] = (0, import_react4.useState)(false);
  const [matrixId, setMatrixId] = (0, import_react4.useState)(""), [matrix, setMatrix] = (0, import_react4.useState)(null), [busy, setBusy] = (0, import_react4.useState)(false), [error, setError] = (0, import_react4.useState)("");
  (0, import_react4.useEffect)(() => {
    let active = true;
    lawApi.caseMapList().then((d) => {
      if (active) setItems(Object.values(d.groups).flat());
    }, (e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, [lawApi]);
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
  const load = (value) => {
    setMatrix(value);
    setMatrixId(value.id);
    setCaseId(value.caseId);
    setModel(value.model);
    setSelected(value.rows.map(itemKey));
    setFacts(value.factRefs);
    setApproved(false);
  };
  const generate = (event) => {
    event.preventDefault();
    run(async () => load(await lawApi.caseComparisonRun({ caseId, model, factRefs: facts, outboundApproved: approved, caseIds: selected.map((k) => {
      const [sourceId, itemId] = JSON.parse(k);
      return { sourceId, itemId };
    }), ...matrix ? { matrixId: matrix.id, version: matrix.version } : {} })));
  };
  const save = (row2, relation, reason) => run(async () => setMatrix(await lawApi.caseComparisonEdit({ id: matrix.id, version: matrix.version, itemId: row2.itemId, sourceId: row2.sourceId, relation, reason })));
  const exportDoc = async () => {
    const file = await lawApi.caseComparisonExport({ id: matrix.id, version: matrix.version });
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0))], { type: file.mime }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "\u6848\u4F8B\u6BD4\u8F83\u77E9\u9635-v" + file.version + ".docx";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("main", { className: "juscite-law-library", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { children: "\u6848\u4F8B\u6BD4\u8F83\u77E9\u9635" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u5DF2\u5B58\u77E9\u9635 ID ",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { value: matrixId, onChange: (e) => setMatrixId(e.target.value) })
      ] }),
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy || !matrixId.trim(), onClick: () => run(async () => load(await lawApi.caseComparisonGet({ id: matrixId }))), children: "\u6253\u5F00\u77E9\u9635" }),
      " ",
      matrix && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy, onClick: () => {
        setMatrix(null);
        setMatrixId("");
        setApproved(false);
      }, children: "\u65B0\u5EFA\u77E9\u9635" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(ComparisonForm, { busy, matrix, caseId, setCaseId, model, setModel, items, selected, setSelected, facts, setFacts, approved, setApproved, generate }),
    error && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", children: error }),
    matrix && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("h3", { children: [
        "\u5DF2\u5B58\u77E9\u9635 \xB7 \u7248\u672C ",
        matrix.version
      ] }),
      matrix.status === "matrix_stale" && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "status", children: "\u6765\u6E90\u5DF2\u53D8\u66F4\uFF0C\u987B\u91CD\u65B0\u6838\u5BF9\u3002\u5F53\u524D\u5C55\u793A\u5386\u53F2\u7ED3\u679C\u53CA\u4EBA\u5DE5\u5224\u65AD\u3002" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: matrix.disclaimer }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("button", { disabled: busy, onClick: () => run(exportDoc), children: [
        "\u5BFC\u51FA\u7248\u672C ",
        matrix.version,
        "\uFF08DOCX\uFF09"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { overflowX: "auto" }, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("table", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("tr", { children: ["\u6848\u4F8B", "\u6848\u53F7 / \u6CD5\u9662 / \u65E5\u671F", "\u6765\u6E90", "\u76F8\u4F3C\u70B9", "\u533A\u522B", "\u9002\u7528\u9650\u5236", "\u6A21\u578B\u5224\u65AD", "\u4EBA\u5DE5\u5224\u65AD\u4E0E\u7406\u7531"].map((l) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("th", { scope: "col", children: l }, l)) }) }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("tbody", { children: matrix.rows.map((row2) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(ComparisonRow, { row: row2, disabled: busy, save, openSource: lawApi.openSource }, itemKey(row2) + ":" + matrix.version)) })
      ] }) })
    ] })
  ] });
}
function CaseMapPanel({ lawApi }) {
  const [jurisdiction, region] = (0, import_react4.useState)("cn");
  const [theme, filter] = (0, import_react4.useState)("");
  const [year, byYear] = (0, import_react4.useState)("");
  const [data, show] = (0, import_react4.useState)(null);
  const [error, warn] = (0, import_react4.useState)("");
  const [busy, pending] = (0, import_react4.useState)(false);
  const [refresh, reload] = (0, import_react4.useState)(0);
  (0, import_react4.useEffect)(() => {
    let current = true;
    show(null);
    warn("");
    lawApi.catalog({ jurisdiction, theme }).then(
      (value) => {
        if (current) show(value);
      },
      (e) => {
        if (current) warn(e.message);
      }
    );
    return () => {
      current = false;
    };
  }, [jurisdiction, theme, refresh, lawApi]);
  async function act(action, id) {
    pending(true);
    warn("");
    try {
      await lawApi.catalogAction(action, id);
      reload((x) => x + 1);
    } catch (e) {
      warn(e.message);
    } finally {
      pending(false);
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { "aria-label": "\u6848\u4EF6\u5730\u56FE\u6765\u6E90\u76EE\u5F55", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h3", { children: "\u6848\u4EF6\u5730\u56FE \xB7 \u516C\u5F00\u6765\u6E90\u76EE\u5F55" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: "\u5E74\u4EFD\u4E0E\u4E89\u8BAE\u540D\u79F0\u4EC5\u4F5C\u68C0\u7D22\u7EBF\u7D22\u3002\u94FE\u63A5\u53EF\u80FD\u662F\u673A\u6784\u9996\u9875\uFF0C\u8FDE\u901A\u6027\u4E0D\u80FD\u8BC1\u660E\u53D6\u5F97\u88C1\u5224\u6B63\u6587\u3002\u672C\u5730\u786E\u8BA4\u4EC5\u9488\u5BF9\u672C\u884C\u76EE\u5F55\u4FE1\u606F\u3002" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      "\u8303\u56F4 ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { disabled: busy, value: jurisdiction, onChange: (e) => {
        show(null);
        region(e.target.value);
        filter("");
        byYear("");
      }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "cn", children: "\u4E2D\u56FD" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "intl", children: "\u5883\u5916 \xB7 \u4EC5\u4F9B\u6BD4\u8F83\uFF0C\u4E0D\u4F5C\u4E2D\u56FD\u6CD5\u7ED3\u8BBA" })
      ] })
    ] }),
    " ",
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      "\u4E3B\u9898 ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { disabled: busy, value: theme, onChange: (e) => filter(e.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: "\u5168\u90E8\u4E3B\u9898" }),
        data?.themes.map((t2) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { children: t2 }, t2))
      ] })
    ] }),
    " ",
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      "\u5E74\u4EFD ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "number", style: { width: "6em" }, value: year, placeholder: "\u5168\u90E8", onChange: (e) => byYear(e.target.value) })
    ] }),
    " ",
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy, onClick: () => reload((x) => x + 1), children: "\u91CD\u8BFB\u672C\u673A\u76EE\u5F55" }),
    error && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", children: error }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { overflowX: "auto" }, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("table", { style: { textAlign: "left", width: "100%", borderSpacing: "12px" }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("tr", { children: ["\u6765\u6E90\u7EBF\u7D22", "\u5E74\u4EFD\u4E0E\u4E3B\u9898", "\u672C\u673A\u6838\u9A8C", "\u94FE\u63A5\u72B6\u6001", "\u64CD\u4F5C"].map((v) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("th", { children: v }, v)) }) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("tbody", { children: data?.items.filter((row2) => {
        if (!year) return true;
        const [from, to = from] = row2.timeRange.split("\u2013").map(Number);
        return from <= Number(year) && Number(year) <= to;
      }).map((row2) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("tr", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("td", { children: [
          row2.region,
          " \xB7 ",
          row2.title,
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("br", {}),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("small", { style: { overflowWrap: "anywhere" }, children: row2.sourceUrl })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("td", { children: [
          row2.timeRange,
          " \xB7 ",
          row2.themes.join("\u3001")
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("td", { children: row2.localVerified ? "\u6211\u5DF2\u6838\u9A8C\u76EE\u5F55 \xB7 " + new Date(row2.confirmedAt).toLocaleDateString() : "\u5F85\u6838" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("td", { style: { opacity: row2.linkOk === false ? 0.65 : 1 }, children: [
          row2.linkOk == null ? "\u672A\u68C0\u67E5" : row2.linkOk ? "\u53EF\u8FBE" : "\u5931\u6548\u6216\u65E0\u6CD5\u8BBF\u95EE",
          row2.lastCheckedAt && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("small", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("br", {}),
            new Date(row2.lastCheckedAt).toLocaleString()
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("td", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy, onClick: () => act("check-link", row2.id), children: "\u6838\u5BF9\u94FE\u63A5\uFF08\u8054\u7F51\uFF09" }),
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy || row2.localVerified, onClick: () => act("confirm", row2.id), children: "\u6211\u5DF2\u6838\u9A8C" })
        ] })
      ] }, row2.id)) })
    ] }) })
  ] });
}

// plugins/dsh-engine/legal/client/pkulaw-claim.js
var sourceProfiles = Object.freeze({
  pkulaw: "\u5317\u5927\u6CD5\u5B9D",
  yuandian: "\u5143\u5178",
  wk: "\u5A01\u79D1\u5148\u884C",
  qcc: "\u4F01\u67E5\u67E5",
  tyc: "\u5929\u773C\u67E5"
});
async function openSourceConsole(nativeCommand, source, signal) {
  if (!Object.hasOwn(sourceProfiles, source)) throw new Error("remote_window_source_denied");
  signal?.throwIfAborted();
  const { id, reused } = await nativeCommand({ op: "open", source });
  let closing;
  const close = () => closing ??= closeWindow(nativeCommand, id);
  const onAbort = () => {
    if (!reused) void close().catch(() => void 0);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    signal?.throwIfAborted();
    await nativeCommand({ op: "wait-load", id });
    signal?.throwIfAborted();
    await nativeCommand({ op: "show", id });
  } catch (error) {
    if (!reused) await close();
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}
async function closeWindow(nativeCommand, id) {
  try {
    await nativeCommand({ op: "close", id });
  } catch (error) {
    if (!String(error.message).includes("remote_window_closed")) throw error;
  }
}
function pause(clock, signal) {
  return new Promise((resolve, reject) => {
    const aborted = () => {
      clock.clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = clock.setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resolve();
    }, 2500);
    signal.addEventListener("abort", aborted, { once: true });
  });
}
async function claimDailyToken(nativeCommand, signal, clock = globalThis, statusOnly = false) {
  signal.throwIfAborted();
  const { id } = await nativeCommand({ op: "open", source: "pkulaw", mode: "claim" });
  let closing;
  const close = () => closing ??= closeWindow(nativeCommand, id);
  const onAbort = () => {
    void close().catch(() => void 0);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  const run = async (action) => {
    signal.throwIfAborted();
    return (await nativeCommand({ op: "evaluate", id, action })).status;
  };
  try {
    signal.throwIfAborted();
    await nativeCommand({ op: "wait-load", id });
    signal.throwIfAborted();
    await pause(clock, signal);
    if (statusOnly) return await run("verify");
    const initial = await run("status");
    if (initial !== "ready") return initial;
    const submit = await run("claim");
    if (submit !== "clicked") return submit;
    signal.throwIfAborted();
    await pause(clock, signal);
    const result = await run("verify");
    return result === "already" ? "claimed" : result;
  } finally {
    signal.removeEventListener("abort", onAbort);
    await close();
  }
}

// plugins/dsh-engine/legal/client/pkulaw-auto-claim.js
function localToday(date = /* @__PURE__ */ new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}
var settingsPath = "/v1/dsh/plugin-api/api/juscite-legal/source-settings";
async function getAutoClaimState(request, enabled) {
  const isRead = enabled === void 0;
  const response = await request(settingsPath, isRead ? "GET" : "POST", isRead ? void 0 : JSON.stringify({ enabled }));
  if (!response.ok) throw new Error(isRead ? "source_settings_read_failed" : "source_settings_write_failed");
  return JSON.parse(response.body);
}
function setAutoClaimEnabled(request, enabled) {
  return getAutoClaimState(request, enabled);
}
function startAutoClaim({ read, claim, report, saveError, clock = globalThis, today = localToday }) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer = clock.setTimeout(tick, 45e3);
  let stoppedDay;
  async function tick() {
    let delay;
    try {
      const state = await read();
      if (signal.aborted || !state.enabled) return;
      if (state.lastClaimDate === today()) {
        report("already", state);
        delay = 36e5;
        return;
      }
      if (stoppedDay === today()) {
        delay = 36e5;
        return;
      }
      let result;
      try {
        result = await claim(signal, state.lastAttemptDate === today());
      } catch (error) {
        if (signal.aborted) return;
        result = "failed";
      }
      if (signal.aborted) return;
      if (result !== "already" && result !== "claimed") {
        if (result !== "unknown") stoppedDay = today();
        await saveError?.(result);
      }
      if (signal.aborted) return;
      const updated = await read();
      if (signal.aborted) return;
      report(result, updated);
      delay = 36e5;
    } catch {
      if (!signal.aborted) report("failed");
    } finally {
      if (!signal.aborted && delay !== void 0) timer = clock.setTimeout(tick, delay);
    }
  }
  return () => {
    clock.clearTimeout(timer);
    controller.abort();
  };
}

// plugins/dsh-engine/legal/client/patent-page.js
var import_react5 = __toESM(require("react"), 1);
var api = async (path, body) => {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-patent" + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(response.body || "{}");
  if (!response.ok) throw new Error(value.message || "\u8BF7\u6C42\u5931\u8D25");
  return value;
};
var bibliography = async (params) => {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-data-provider/patents?" + params, "GET");
  let value;
  try {
    value = JSON.parse(response.body || "{}");
  } catch {
    throw new Error("\u8457\u5F55\u6765\u6E90\u8FD4\u56DE\u65E0\u6CD5\u8BFB\u53D6\u7684\u7ED3\u679C\uFF0C\u672A\u5F53\u4F5C\u7A7A\u5E93\u3002");
  }
  if (!response.ok) throw new Error((response.status === 401 ? "\u5F53\u524D\u8D26\u6237\u672A\u83B7\u51C6\u8BFB\u53D6\u8457\u5F55\u6765\u6E90\uFF1A" : "\u8457\u5F55\u6765\u6E90\u6682\u4E0D\u53EF\u7528\uFF1A") + (value.message || value.error?.message || "\u8BF7\u6838\u5BF9\u672C\u673A\u670D\u52A1\u4E0E\u8D26\u6237"));
  if (!Array.isArray(value.records) || !Number.isSafeInteger(value.total)) throw new Error("\u8457\u5F55\u6765\u6E90\u5408\u540C\u4E0D\u5B8C\u6574\uFF0C\u672A\u5F53\u4F5C\u7A7A\u5E93\u3002");
  return value;
};
var money = (value) => {
  const n = BigInt(value), sign = n < 0n ? "-" : "";
  const a = n < 0n ? -n : n;
  return sign + String(a / 100n) + "." + String(a % 100n).padStart(2, "0");
};
var empty = () => ({ title: "", kind: "disclosure", patent_type: "invention", case_id: "", input: { sources: [], claims: [], responses: [] }, body: "" });
var support = (value) => value.split("\n").filter((v) => v.trim()).map((line2) => {
  const n = line2.indexOf("|");
  if (n < 1) throw new Error("\u652F\u6301\u4F9D\u636E\u8BF7\u6BCF\u884C\u586B\u5199 \u6765\u6E90ID|\u9010\u5B57\u5F15\u6587");
  return { sourceId: line2.slice(0, n).trim(), quote: line2.slice(n + 1).trim() };
});
var supportText = (value) => (value || []).map((ref2) => ref2.sourceId + "|" + ref2.quote).join("\n");
function PatentPage({ navigationTarget, onNavigateApplication } = {}) {
  const [tab, setTab] = (0, import_react5.useState)("documents"), [meta, setMeta] = (0, import_react5.useState)(null), [caseRows, setCaseRows] = (0, import_react5.useState)([]), [rows2, setRows] = (0, import_react5.useState)([]), [query2, setQuery] = (0, import_react5.useState)(""), [archive, setArchive] = (0, import_react5.useState)("active"), [selected, setSelected] = (0, import_react5.useState)(null), [form, setForm] = (0, import_react5.useState)(null), [busy, setBusy] = (0, import_react5.useState)(false), [notice, setNotice] = (0, import_react5.useState)(""), [error, setError] = (0, import_react5.useState)(""), [confirm, setConfirm] = (0, import_react5.useState)(""), [catalog, setCatalog] = (0, import_react5.useState)(null), [catalogItem, setCatalogItem] = (0, import_react5.useState)(null), [field6, setField] = (0, import_react5.useState)("all"), [page, setPage] = (0, import_react5.useState)(1), [calcMethod, setCalcMethod] = (0, import_react5.useState)("fees"), [calc, setCalc] = (0, import_react5.useState)({ asOf: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE"), patentType: "invention", fee: "application", reduction: "none", claims: "1", pages: "1", priorities: "0", patentYear: "1", grantPatentYear: "", lateBracket: "0", applicationDate: "", confirm_policy: false, confirm_reduction: false }), [valuation, setValuation] = (0, import_react5.useState)({ technology: "", legal: "", market: "", economic: "", strategy: "", assumptions: "", cashflows: "", discountBasisPoints: "" }), [mapping, setMapping] = (0, import_react5.useState)({ claimTerms: "", targetTerms: "" }), [result, setResult] = (0, import_react5.useState)(null);
  const intent = (0, import_react5.useRef)(0), targetRef = (0, import_react5.useRef)(navigationTarget);
  targetRef.current = navigationTarget;
  const run = async (fn) => {
    const seq = ++intent.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn(() => seq === intent.current);
    } catch (error2) {
      if (seq === intent.current) setError(error2.message);
    } finally {
      if (seq === intent.current) setBusy(false);
    }
  };
  const list = async () => {
    const value = await api("/documents?" + new URLSearchParams({ q: query2, status: archive, ...navigationTarget?.caseId ? { caseId: navigationTarget.caseId } : {} }));
    setRows(value.documents);
  };
  const open = async (id) => {
    const target = navigationTarget, value = await api("/document?id=" + encodeURIComponent(id));
    if (targetRef.current !== target) return;
    if (navigationTarget?.caseId && value.document.case_id !== navigationTarget.caseId) throw new Error("\u4E13\u5229\u8D44\u6599\u4E0D\u5C5E\u4E8E\u5BFC\u822A\u6848\u4EF6");
    setSelected(value);
    setForm(null);
    setTab("documents");
    setConfirm("");
  };
  (0, import_react5.useEffect)(() => {
    let live = true;
    (async () => {
      try {
        const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-data-provider/cases", "GET");
        const value = JSON.parse(response.body || "{}");
        if (!response.ok) throw new Error(value.message || "\u6848\u4EF6\u6765\u6E90\u6682\u4E0D\u53EF\u7528");
        if (live) setCaseRows(value.cases || []);
      } catch (e) {
        if (live) setError(e.message + "\uFF1B\u4ECD\u53EF\u4E0D\u5173\u8054\u6848\u4EF6\u767B\u8BB0\u4E13\u5229\u8349\u7A3F\u3002");
      }
    })();
    return () => {
      live = false;
    };
  }, []);
  (0, import_react5.useEffect)(() => {
    let live = true;
    api("/state").then((value) => {
      if (live) setMeta(value);
    }).catch((e) => {
      if (live) setError(e.message);
    });
    return () => {
      live = false;
    };
  }, []);
  (0, import_react5.useEffect)(() => {
    let live = true;
    api("/documents?" + new URLSearchParams({ q: query2, status: archive, ...navigationTarget?.caseId ? { caseId: navigationTarget.caseId } : {} })).then((value) => {
      if (live) setRows(value.documents);
    }).catch((e) => {
      if (live) setError(e.message);
    });
    return () => {
      live = false;
    };
  }, [query2, archive, navigationTarget]);
  (0, import_react5.useEffect)(() => {
    intent.current++;
    setForm(null);
    setSelected(null);
    setBusy(false);
    if (navigationTarget?.sourceId) run(() => open(navigationTarget.sourceId));
  }, [navigationTarget]);
  const change = (key2, value) => setForm({ ...form, [key2]: value }), input3 = (key2, value) => setForm({ ...form, input: { ...form.input, [key2]: value } }), collection = (key2, index, patch) => input3(key2, form.input[key2].map((row2, i) => i === index ? { ...row2, ...patch } : row2)), remove = (key2, index) => input3(key2, form.input[key2].filter((_, i) => i !== index));
  const button9 = (label, fn, disabled = busy, props = {}) => (0, import_react5.createElement)("button", { type: "button", onClick: fn, disabled, ...props }, label), muted = (message) => (0, import_react5.createElement)("p", { className: "patent-muted" }, message);
  const fieldInput = (label, value, onChange, type = "text", required = false) => (0, import_react5.createElement)("label", null, label, (0, import_react5.createElement)("input", { "aria-label": label, type, value: value ?? "", required, onChange: (e) => onChange(e.target.value) }));
  const area = (label, value, onChange, required = false) => (0, import_react5.createElement)("label", null, label, (0, import_react5.createElement)("textarea", { "aria-label": label, value: value ?? "", rows: 3, required, onChange: (e) => onChange(e.target.value) }));
  const choose = (label, value, onChange, values) => (0, import_react5.createElement)("label", null, label, (0, import_react5.createElement)("select", { "aria-label": label, value, onChange: (e) => onChange(e.target.value) }, Object.entries(values).map(([key2, label2]) => (0, import_react5.createElement)("option", { key: key2, value: key2 }, label2))));
  const download2 = async (path, filename) => {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-patent" + path, "GET");
    if (!response.ok) throw new Error(JSON.parse(response.body || "{}").message || "\u5BFC\u51FA\u5931\u8D25");
    const url = URL.createObjectURL(new Blob([response.body], { type: "text/plain;charset=utf-8" })), a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };
  const word = async () => {
    const row2 = selected.document, response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-docs/review/revisions", "POST", JSON.stringify({ text: row2.body, edits: [], allowCleanExport: true, author: "\u4E13\u5229\u5DE5\u4F5C\u53F0", filename: row2.id + "-r" + row2.revision + "-" + crypto.randomUUID() + ".docx" }));
    const value = JSON.parse(response.body || "{}");
    if (!response.ok || typeof value.base64 !== "string") throw new Error(value.error || value.message || "\u6587\u4E66\u5BFC\u51FA\u63A5\u53E3\u672A\u8FD4\u56DEWord\u8349\u7A3F\uFF0C\u8BF7\u6838\u5BF9\u6587\u4E66\u670D\u52A1\u3002");
    const bytes = Uint8Array.from(atob(value.base64), (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })), a = document.createElement("a");
    a.href = url;
    a.download = value.filename;
    a.click();
    URL.revokeObjectURL(url);
    setNotice("Word\u8349\u7A3F\u5DF2\u5BFC\u51FA\uFF0C\u8BF7\u6309\u6B63\u5F0F\u7533\u8BF7\u8981\u6C42\u7EE7\u7EED\u4EBA\u5DE5\u6838\u5BF9\u3002");
  };
  const save = () => run(async () => {
    const claims = form.input.claims.map((row2) => ({ ...row2, support: row2.supportText === void 0 ? row2.support : support(row2.supportText) })), responses = form.input.responses.map((row2) => ({ ...row2, support: row2.supportText === void 0 ? row2.support : support(row2.supportText) }));
    const value = await api("/documents/save", { ...form, input: { ...form.input, claims, responses }, ...form.id ? { expectedRevision: form.revision } : {}, ...form.body ? {} : { body: void 0 } });
    setSelected(value);
    setForm(null);
    await list();
    setNotice("\u4E13\u5229\u8349\u7A3F\u5DF2\u4FDD\u5B58\uFF0C\u539F\u6750\u6599\u4E0E\u7F3A\u53E3\u4E00\u5E76\u4FDD\u7559\u3002");
  });
  const state = async (status2) => {
    const value = await api("/documents/state", { id: selected.document.id, expectedRevision: selected.document.revision, status: status2, ...status2 === "reviewed" ? { confirm_review: true } : {} });
    setSelected(value);
    setConfirm("");
    await list();
    setNotice(status2 === "archived" ? "\u5DF2\u5F52\u6863\uFF0C\u53EF\u6062\u590D\u3002" : status2 === "reviewed" ? "\u5DF2\u8BB0\u5F55\u4EBA\u5DE5\u590D\u6838\uFF0C\u4E0D\u7B49\u540C\u5B98\u65B9\u5BA1\u5B9A\u3002" : "\u5DF2\u6062\u590D\u8349\u7A3F\u3002");
  };
  const search = async (next) => {
    setCatalog(null);
    setCatalogItem(null);
    const value = await bibliography(new URLSearchParams({ q: query2, field: field6, page: String(next), pageSize: "20" }));
    setCatalog(value);
    setCatalogItem(null);
    setPage(next);
  };
  const calculate = () => run(async () => {
    let input4;
    if (calcMethod === "fees") {
      input4 = { ...calc, method: "fees" };
      for (const key2 of ["claims", "pages", "priorities", "patentYear", "lateBracket"]) input4[key2] = Number(input4[key2]);
      if (calc.grantPatentYear !== "") input4.grantPatentYear = Number(calc.grantPatentYear);
      else delete input4.grantPatentYear;
    } else if (calcMethod === "mapping") input4 = { method: "mapping", claimTerms: mapping.claimTerms.split(/\n/).filter(Boolean), targetTerms: mapping.targetTerms.split(/\n/).filter(Boolean) };
    else input4 = { method: "valuation", assumptions: valuation.assumptions, scores: Object.fromEntries(["technology", "legal", "market", "economic", "strategy"].map((key2) => [key2, valuation[key2] === "" ? NaN : Number(valuation[key2])])), cashflows: valuation.cashflows.split(/\n/).filter(Boolean), discountBasisPoints: valuation.discountBasisPoints === "" ? NaN : Number(valuation.discountBasisPoints) };
    setResult((await api("/calculate", input4)).result);
    setNotice("\u8BD5\u7B97\u5DF2\u5B8C\u6210\uFF0C\u8F93\u5165\u5047\u8BBE\u4E0E\u6765\u6E90\u53EF\u5728\u7ED3\u679C\u4E2D\u590D\u6838\u3002");
  });
  return (0, import_react5.createElement)(
    "section",
    { "data-patent-workbench": true, className: "patent-page" },
    (0, import_react5.createElement)("style", null, `.patent-page{padding:24px;background:var(--ds-bg-main);color:var(--ds-text);font:inherit;max-width:1180px;margin:auto}.patent-page input,.patent-page textarea,.patent-page select,.patent-page button{font:inherit;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:5px;padding:8px 10px}.patent-page textarea{width:100%;box-sizing:border-box;resize:vertical}.patent-page label{display:grid;gap:6px}.patent-page button{cursor:pointer}.patent-page button:disabled{opacity:.5;cursor:default}.patent-page button[aria-selected=true],.patent-page .patent-primary{background:var(--ds-accent);color:var(--ds-accent-foreground)}.patent-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.patent-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:16px 0}.patent-muted{color:var(--ds-text-muted);line-height:1.7}.patent-box{border:1px solid var(--ds-border);border-radius:6px;padding:14px;margin:14px 0}.patent-page pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8;font:inherit}.patent-page table{width:100%;border-collapse:collapse}.patent-page td,.patent-page th{text-align:left;padding:12px 8px;border-bottom:1px solid var(--ds-border)}.patent-page [role=alert]{color:var(--ds-danger)}@media(max-width:760px){.patent-page{padding:16px}.patent-fields{grid-template-columns:1fr}}`),
    (0, import_react5.createElement)("div", { className: "patent-actions", style: { justifyContent: "space-between" } }, (0, import_react5.createElement)("h1", null, "\u4E13\u5229\u5DE5\u4F5C\u53F0"), button9("\u65B0\u5EFA\u4E13\u5229\u8349\u7A3F", () => {
      setForm({ ...empty(), case_id: navigationTarget?.caseId || "" });
      setSelected(null);
      setTab("documents");
      setNotice("");
      setError("");
    }, busy, { className: "patent-primary" })),
    muted("\u4EA4\u5E95\u3001\u7533\u8BF7\u6587\u4EF6\u4E0E\u5BA1\u67E5\u7B54\u590D\u6CBF\u767B\u8BB0\u6750\u6599\u5F62\u6210\u53EF\u7F16\u8F91\u8349\u7A3F\u3002\u68C0\u7D22\u53EA\u8986\u76D6\u5BFC\u5165\u8457\u5F55\uFF0C\u4E0D\u81EA\u52A8\u7533\u8BF7\u6216\u8BA4\u5B9A\u4E13\u5229\u6709\u6548\u6027\u3002"),
    (0, import_react5.createElement)("nav", { role: "tablist", "aria-label": "\u4E13\u5229\u4F5C\u4E1A", className: "patent-actions" }, Object.entries({ documents: "\u4E13\u5229\u8349\u7A3F", catalog: "\u8457\u5F55\u68C0\u7D22", calculate: "\u4E13\u5229\u8BD5\u7B97" }).map(([key2, label]) => button9(label, () => {
      if (form) {
        setError("\u8BF7\u5148\u4FDD\u5B58\u6216\u53D6\u6D88\u5F53\u524D\u8349\u7A3F\u518D\u5207\u6362\u4F5C\u4E1A\u3002");
        return;
      }
      setTab(key2);
      setNotice("");
      setError("");
    }, false, { key: key2, role: "tab", "aria-selected": tab === key2 }))),
    error && (0, import_react5.createElement)("p", { role: "alert" }, error),
    notice && (0, import_react5.createElement)("p", { role: "status" }, notice),
    tab === "documents" && (form ? (0, import_react5.createElement)(
      "form",
      { "aria-label": "\u4E13\u5229\u8349\u7A3F\u8868\u5355", onSubmit: (e) => {
        e.preventDefault();
        save();
      } },
      (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u4E13\u5229\u540D\u79F0", form.title, (v) => change("title", v), "text", true), choose("\u5173\u8054\u6848\u4EF6\uFF08\u53EF\u7559\u7A7A\uFF09", form.case_id, (v) => change("case_id", v), { "": "\u4E0D\u5173\u8054\u6848\u4EF6", ...Object.fromEntries(caseRows.map((row2) => [row2.id, row2.title + (row2.caseNo ? " \xB7 " + row2.caseNo : "")])), ...form.case_id && !caseRows.some((row2) => row2.id === form.case_id) ? { [form.case_id]: "\u539F\u5173\u8054\u6848\u4EF6\uFF08\u9700\u6838\u5BF9\u6765\u6E90\uFF09" } : {} }), choose("\u4F5C\u4E1A\u7C7B\u578B", form.kind, (v) => change("kind", v), meta?.kinds || { disclosure: "\u6280\u672F\u4EA4\u5E95", application: "\u7533\u8BF7\u6587\u4EF6", response: "\u5BA1\u67E5\u7B54\u590D" }), choose("\u4E13\u5229\u7C7B\u578B", form.patent_type, (v) => change("patent_type", v), meta?.patentTypes || { invention: "\u53D1\u660E", utility: "\u5B9E\u7528\u65B0\u578B", design: "\u5916\u89C2\u8BBE\u8BA1" })),
      muted("\u672A\u786E\u8BA4\u7684\u4E8B\u5B9E\u8BF7\u7559\u7A7A\uFF1B\u7F3A\u53E3\u660E\u786E\u5217\u51FA\u3002\u652F\u6301\u4F9D\u636E\u6BCF\u884C\u201C\u6765\u6E90ID|\u9010\u5B57\u5F15\u6587\u201D\uFF0C\u53EA\u4F5C\u539F\u6587\u56DE\u9A8C\u3002"),
      Object.entries(meta?.fields || {}).filter(([key2]) => form.kind === "response" ? key2 === "notice" : key2 !== "notice").map(([key2, label]) => (0, import_react5.createElement)("div", { key: key2, style: { margin: "12px 0" } }, area(label, form.input[key2], (v) => input3(key2, v)))),
      (0, import_react5.createElement)("h2", null, "\u6750\u6599\u6765\u6E90"),
      form.input.sources.map((row2, index) => (0, import_react5.createElement)("fieldset", { key: index, className: "patent-box" }, (0, import_react5.createElement)("legend", null, "\u6765\u6E90 " + (index + 1)), (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u6765\u6E90" + (index + 1) + " ID", row2.id, (v) => collection("sources", index, { id: v }), "text", true), fieldInput("\u6765\u6E90" + (index + 1) + "\u540D\u79F0", row2.title, (v) => collection("sources", index, { title: v }), "text", true), fieldInput("\u6765\u6E90" + (index + 1) + "\u94FE\u63A5", row2.url, (v) => collection("sources", index, { url: v }))), area("\u6765\u6E90" + (index + 1) + "\u539F\u6587", row2.text, (v) => collection("sources", index, { text: v }), true), button9("\u79FB\u9664\u6765\u6E90" + (index + 1), () => remove("sources", index)))),
      button9("\u6DFB\u52A0\u6750\u6599\u6765\u6E90", () => input3("sources", [...form.input.sources, { id: "S" + (form.input.sources.length + 1), title: "", text: "", url: "" }])),
      form.kind !== "response" && (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("h2", null, "\u6743\u5229\u8981\u6C42"), form.input.claims.map((row2, index) => (0, import_react5.createElement)("fieldset", { key: index, className: "patent-box" }, (0, import_react5.createElement)("legend", null, "\u6743\u5229\u8981\u6C42 " + (index + 1)), (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u6743\u8981" + (index + 1) + "\u7F16\u53F7", row2.number, (v) => collection("claims", index, { number: Number(v) }), "number", true), fieldInput("\u6743\u8981" + (index + 1) + "\u5F15\u7528\uFF08\u9017\u53F7\u5206\u9694\uFF09", (row2.refs || []).join(","), (v) => collection("claims", index, { refs: v.split(/[,，]/).filter(Boolean).map(Number) }))), area("\u6743\u8981" + (index + 1) + "\u5185\u5BB9", row2.text, (v) => collection("claims", index, { text: v }), true), area("\u6743\u8981" + (index + 1) + "\u652F\u6301\u4F9D\u636E", row2.supportText ?? supportText(row2.support), (v) => collection("claims", index, { supportText: v })), button9("\u79FB\u9664\u6743\u8981" + (index + 1), () => remove("claims", index)))), button9("\u6DFB\u52A0\u6743\u5229\u8981\u6C42", () => input3("claims", [...form.input.claims, { number: form.input.claims.length + 1, text: "", refs: [], support: [] }]))),
      form.kind === "response" && (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("h2", null, "\u9010\u9879\u7B54\u590D"), form.input.responses.map((row2, index) => (0, import_react5.createElement)("fieldset", { key: index, className: "patent-box" }, (0, import_react5.createElement)("legend", null, "\u7B54\u590D " + (index + 1)), area("\u7B54\u590D" + (index + 1) + "\u610F\u89C1\u6458\u5F55", row2.objection, (v) => collection("responses", index, { objection: v }), true), area("\u7B54\u590D" + (index + 1) + "\u4EBA\u5DE5\u7ACB\u573A", row2.position, (v) => collection("responses", index, { position: v }), true), area("\u7B54\u590D" + (index + 1) + "\u652F\u6301\u4F9D\u636E", row2.supportText ?? supportText(row2.support), (v) => collection("responses", index, { supportText: v })), button9("\u79FB\u9664\u7B54\u590D" + (index + 1), () => remove("responses", index)))), button9("\u6DFB\u52A0\u7B54\u590D\u610F\u89C1", () => input3("responses", [...form.input.responses, { id: "response-" + (form.input.responses.length + 1), objection: "", position: "", support: [] }]))),
      (0, import_react5.createElement)("h2", null, "\u4EBA\u5DE5\u7F16\u8F91\u6B63\u6587"),
      area("\u4EBA\u5DE5\u7F16\u8F91\u6B63\u6587\uFF08\u53EF\u7559\u7A7A\uFF0C\u4FDD\u5B58\u65F6\u6309\u6750\u6599\u751F\u6210\uFF09", form.body, (v) => change("body", v)),
      muted("\u624B\u5DE5\u6B63\u6587\u4E0E\u7ED3\u6784\u5316\u6750\u6599\u5206\u522B\u4FDD\u7559\u3002\u4FEE\u6539\u6B63\u6587\u4E0D\u4EE3\u8868\u5176\u5DF2\u901A\u8FC7\u7ED3\u6784\u6216\u6CD5\u5F8B\u5BA1\u5B9A\uFF1B\u4FDD\u5B58\u540E\u53EF\u8BFB\u53D6\u6280\u672F\u50A8\u5907\u539F\u578B\u3002"),
      (0, import_react5.createElement)("div", { className: "patent-actions" }, (0, import_react5.createElement)("button", { type: "submit", className: "patent-primary", disabled: busy }, "\u4FDD\u5B58\u4E13\u5229\u8349\u7A3F"), button9("\u53D6\u6D88\u8349\u7A3F\u7F16\u8F91", () => {
        setForm(null);
        setNotice("\u5DF2\u53D6\u6D88\uFF0C\u4FEE\u6539\u672A\u4FDD\u5B58\u3002");
      }, busy))
    ) : selected ? (0, import_react5.createElement)(
      "article",
      null,
      (0, import_react5.createElement)("div", { className: "patent-actions", style: { marginTop: 20 } }, (0, import_react5.createElement)("h2", null, selected.document.title), button9("\u7F16\u8F91\u4E13\u5229\u8349\u7A3F", () => setForm(JSON.parse(JSON.stringify(selected.document))), busy), button9("\u8FD4\u56DE\u8349\u7A3F\u5217\u8868", () => setSelected(null), busy), button9("\u5BFC\u51FAWord\u8349\u7A3F", () => run(word)), button9("\u5BFC\u51FAMarkdown", () => run(() => download2("/documents/export?id=" + selected.document.id, selected.document.id + ".md"))), button9("\u5BFC\u51FA\u6765\u6E90\u4E0E\u5386\u53F2JSON", () => run(() => download2("/documents/export?id=" + selected.document.id + "&format=json", selected.document.id + ".json")))),
      muted("\u72B6\u6001\uFF1A" + { draft: "\u8349\u7A3F", reviewed: "\u4EBA\u5DE5\u5DF2\u590D\u6838", archived: "\u5DF2\u5F52\u6863" }[selected.document.status] + " \xB7 \u4FEE\u8BA2 " + selected.document.revision + " \xB7 \u4E13\u4E1A\u7ED3\u8BBA\u5C1A\u5F85\u6838\u9A8C"),
      (0, import_react5.createElement)("div", { className: "patent-actions" }, selected.document.case_id && button9("\u6253\u5F00\u5173\u8054\u6848\u4EF6", () => {
        if (!onNavigateApplication?.("juscite-cases-workbench", { caseId: selected.document.case_id })) setError("\u6848\u4EF6\u5165\u53E3\u6682\u4E0D\u53EF\u7528\u3002");
      }, busy), selected.document.status !== "reviewed" && selected.document.status !== "archived" && button9("\u767B\u8BB0\u4EBA\u5DE5\u590D\u6838", () => setConfirm("reviewed"), busy), selected.document.status === "archived" ? button9("\u6062\u590D\u5F52\u6863\u8349\u7A3F", () => run(() => state("draft")), busy) : button9("\u5F52\u6863\u4E13\u5229\u8349\u7A3F", () => run(() => state("archived")), busy)),
      confirm === "reviewed" && (0, import_react5.createElement)("div", { className: "patent-box" }, (0, import_react5.createElement)("p", null, "\u4EC5\u8BB0\u5F55\u4F60\u5DF2\u6838\u5BF9\u672C\u7A3F\uFF0C\u4E0D\u8BA4\u8BC1\u4E13\u5229\u6027\u3001\u4FDD\u62A4\u8303\u56F4\u6216\u5B98\u65B9\u53D7\u7406\u3002"), button9("\u786E\u8BA4\u4EBA\u5DE5\u590D\u6838", () => run(() => state("reviewed"))), button9("\u53D6\u6D88\u4EBA\u5DE5\u590D\u6838", () => setConfirm(""))),
      (0, import_react5.createElement)("section", { "aria-label": "\u4E13\u5229\u6750\u6599\u68C0\u67E5", className: "patent-box" }, (0, import_react5.createElement)("h3", null, "\u6750\u6599\u4E0E\u673A\u68B0\u6838\u5BF9"), muted("\u7F3A\u9879\uFF1A" + (selected.document.report.missing.join("\u3001") || "\u672C\u6B21\u6E05\u5355\u672A\u89C1\u7F3A\u9879") + "\uFF1B\u9010\u5B57\u56DE\u9A8C\uFF1A" + (selected.document.report.mechanicalPass ? "\u901A\u8FC7" : "\u9700\u6838\u5BF9") + "\u3002\u6B63\u5F0F\u63D0\u4EA4\u51C6\u5907\u72B6\u6001\uFF1A\u672A\u786E\u8BA4\u3002"), selected.document.report.bodyEdited && muted("\u6B63\u6587\u5DF2\u7531\u4EBA\u5DE5\u72EC\u7ACB\u7F16\u8F91\uFF0C\u7ED3\u6784\u56DE\u9A8C\u53EA\u9488\u5BF9\u767B\u8BB0\u6750\u6599\uFF0C\u4E0D\u8986\u76D6\u6B63\u6587\u542B\u4E49\u3002"), (0, import_react5.createElement)("ul", null, selected.document.report.findings.map((f, i) => (0, import_react5.createElement)("li", { key: i }, f.subject + " \xB7 " + f.message)))),
      (0, import_react5.createElement)("pre", { "aria-label": "\u4E13\u5229\u8349\u7A3F\u6B63\u6587" }, selected.document.body),
      (0, import_react5.createElement)("h3", null, "\u7248\u672C\u5386\u53F2"),
      selected.versions.length ? selected.versions.map((row2) => (0, import_react5.createElement)("div", { key: row2.revision, className: "patent-actions" }, (0, import_react5.createElement)("span", null, "\u4FEE\u8BA2 " + row2.revision + " \xB7 " + row2.reason), button9("\u6062\u590D\u4FEE\u8BA2" + row2.revision, () => setConfirm("restore:" + row2.revision)), confirm === "restore:" + row2.revision && (0, import_react5.createElement)(import_react5.default.Fragment, null, button9("\u786E\u8BA4\u6062\u590D\u4FEE\u8BA2" + row2.revision, () => run(async () => {
        setSelected(await api("/documents/restore", { id: selected.document.id, expectedRevision: selected.document.revision, version: row2.revision }));
        setConfirm("");
        setNotice("\u5DF2\u53E6\u5B58\u4E3A\u65B0\u4FEE\u8BA2\uFF0C\u65E7\u7248\u4FDD\u7559\u3002");
        await list();
      })), button9("\u53D6\u6D88\u7248\u672C\u6062\u590D", () => setConfirm(""))))) : muted("\u5C1A\u65E0\u88AB\u66FF\u6362\u7684\u65E7\u7248\u672C\u3002")
    ) : (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u641C\u7D22\u4E13\u5229\u8349\u7A3F", query2, setQuery), choose("\u8349\u7A3F\u5F52\u6863\u8303\u56F4", archive, setArchive, { active: "\u672A\u5F52\u6863", archived: "\u5DF2\u5F52\u6863", all: "\u5168\u90E8" })), rows2.length ? (0, import_react5.createElement)("table", { "aria-label": "\u4E13\u5229\u8349\u7A3F\u5217\u8868" }, (0, import_react5.createElement)("thead", null, (0, import_react5.createElement)("tr", null, ["\u540D\u79F0", "\u4F5C\u4E1A", "\u72B6\u6001"].map((label) => (0, import_react5.createElement)("th", { key: label }, label)))), (0, import_react5.createElement)("tbody", null, rows2.map((row2) => (0, import_react5.createElement)("tr", { key: row2.id }, (0, import_react5.createElement)("td", null, button9(row2.title, () => run(() => open(row2.id)))), (0, import_react5.createElement)("td", null, meta?.kinds[row2.kind]), (0, import_react5.createElement)("td", null, { draft: "\u8349\u7A3F", reviewed: "\u4EBA\u5DE5\u5DF2\u590D\u6838", archived: "\u5DF2\u5F52\u6863" }[row2.status]))))) : muted("\u5C1A\u65E0\u4E13\u5229\u8349\u7A3F\uFF0C\u70B9\u51FB\u201C\u65B0\u5EFA\u4E13\u5229\u8349\u7A3F\u201D\u767B\u8BB0\u6280\u672F\u6750\u6599\u3002"))),
    tab === "catalog" && (0, import_react5.createElement)("section", null, (0, import_react5.createElement)("h2", null, "\u672C\u5730\u8457\u5F55\u68C0\u7D22"), muted("\u4EC5\u5728\u7528\u6237\u5BFC\u5165\u7684\u8BB0\u5F55\u4E2D\u68C0\u7D22\u3002\u6765\u6E90\u58F0\u660E\u5B8C\u6574\u4E5F\u4E0D\u7B49\u4E8E\u5DF2\u7ECF\u904D\u5386\u5B98\u65B9\u6570\u636E\u5E93\uFF1B\u5B98\u65B9\u6CD5\u5F8B\u72B6\u6001\u4E0E\u8EAB\u4EFD\u5747\u672A\u6838\u9A8C\u3002"), (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u8457\u5F55\u68C0\u7D22\u8BCD", query2, setQuery), choose("\u8457\u5F55\u68C0\u7D22\u5B57\u6BB5", field6, setField, { all: "\u5168\u90E8\u6587\u5B57", publication_no: "\u516C\u5E03/\u516C\u544A\u53F7", title: "\u540D\u79F0", applicant: "\u7533\u8BF7\u4EBA", inventor: "\u53D1\u660E\u4EBA", ipc: "IPC", abstract: "\u6458\u8981" })), (0, import_react5.createElement)("div", { className: "patent-actions" }, button9("\u68C0\u7D22\u8457\u5F55", () => run(() => search(1)), busy, { className: "patent-primary" }), (0, import_react5.createElement)("label", null, "\u5BFC\u5165\u8457\u5F55JSON", (0, import_react5.createElement)("input", { "aria-label": "\u5BFC\u5165\u8457\u5F55JSON", type: "file", accept: ".json", disabled: busy, onChange: (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) run(async () => {
        const value = await api("/catalog/import", JSON.parse(await file.text()));
        await search(1);
        setNotice("\u5DF2\u5BFC\u5165 " + value.count + " \u6761\uFF0C\u6765\u6E90\u8EAB\u4EFD\u4ECD\u672A\u6838\u9A8C\u3002");
      });
    } }))), catalog && (0, import_react5.createElement)(import_react5.default.Fragment, null, muted("\u5339\u914D " + catalog.total + " \u6761 \xB7 \u672C\u5730\u5171 " + catalog.coverage.localRecords + " \u6761 \xB7 \u7B2C " + catalog.page + " \u9875 \xB7 \u5F53\u524D\u7ED3\u679C" + (catalog.complete ? "\u5DF2\u8BFB\u5B8C" : "\u672A\u8BFB\u5B8C")), catalog.coverage.batches.map((batch) => muted(batch.title + "\uFF1A\u5BFC\u5165 " + batch.record_count + " \u6761\uFF0C\u6765\u6E90\u8986\u76D6\u4E3A\u4EBA\u5DE5\u58F0\u660E " + batch.coverage)), catalog.records.length ? (0, import_react5.createElement)("table", { "aria-label": "\u8457\u5F55\u68C0\u7D22\u7ED3\u679C" }, (0, import_react5.createElement)("tbody", null, catalog.records.map((row2) => (0, import_react5.createElement)("tr", { key: row2.id }, (0, import_react5.createElement)("td", null, row2.publication_no), (0, import_react5.createElement)("td", null, button9(row2.title, () => run(async () => setCatalogItem(await api("/catalog/item?id=" + row2.id))))), (0, import_react5.createElement)("td", null, row2.applicants || "\u7533\u8BF7\u4EBA\u672A\u767B\u8BB0"))))) : muted("\u5F53\u524D\u672C\u5730\u8303\u56F4\u672A\u547D\u4E2D\uFF0C\u8BF7\u8C03\u6574\u5173\u952E\u8BCD\u6216\u5BFC\u5165\u6709\u6765\u6E90\u7684\u8457\u5F55\u8BB0\u5F55\u3002"), (0, import_react5.createElement)("div", { className: "patent-actions" }, button9("\u8457\u5F55\u4E0A\u4E00\u9875", () => run(() => search(page - 1)), busy || page <= 1), button9("\u8457\u5F55\u4E0B\u4E00\u9875", () => run(() => search(page + 1)), busy || catalog.complete))), catalogItem && (0, import_react5.createElement)("article", { className: "patent-box" }, (0, import_react5.createElement)("h3", null, catalogItem.record.title), (0, import_react5.createElement)("dl", null, Object.entries({ \u516C\u5E03\u53F7: catalogItem.record.publication_no, \u7533\u8BF7\u4EBA: catalogItem.record.applicants, \u53D1\u660E\u4EBA: catalogItem.record.inventors, IPC: catalogItem.record.ipc, \u7533\u8BF7\u65E5: catalogItem.record.application_date, \u516C\u5F00\u65E5: catalogItem.record.publication_date, \u6765\u6E90: catalogItem.source.title, \u539F\u59CB\u94FE\u63A5: catalogItem.record.source_url || catalogItem.source.url }).map(([key2, value]) => (0, import_react5.createElement)("div", { key: key2 }, (0, import_react5.createElement)("dt", null, key2), (0, import_react5.createElement)("dd", null, value || "\u672A\u767B\u8BB0")))), (0, import_react5.createElement)("p", { style: { whiteSpace: "pre-wrap" } }, catalogItem.record.abstract || "\u6458\u8981\u672A\u767B\u8BB0"))),
    tab === "calculate" && (0, import_react5.createElement)("section", null, (0, import_react5.createElement)("h2", null, "\u4E13\u5229\u8BD5\u7B97"), choose("\u8BD5\u7B97\u9879\u76EE", calcMethod, (v) => {
      setCalcMethod(v);
      setResult(null);
    }, { fees: "\u56FD\u5185\u666E\u901A\u5B98\u8D39", valuation: "\u4EBA\u5DE5\u4F30\u503C\u5047\u8BBE", mapping: "\u6587\u5B57\u96C6\u5408\u5BF9\u7167" }), calcMethod === "fees" ? (0, import_react5.createElement)("div", { className: "patent-fields" }, choose("\u5B98\u8D39\u4E13\u5229\u7C7B\u578B", calc.patentType, (v) => setCalc({ ...calc, patentType: v }), meta?.patentTypes || { invention: "\u53D1\u660E", utility: "\u5B9E\u7528\u65B0\u578B", design: "\u5916\u89C2\u8BBE\u8BA1" }), choose("\u8D39\u79CD", calc.fee, (v) => setCalc({ ...calc, fee: v }), { application: "\u7533\u8BF7\u8D39\u53CA\u9644\u52A0", examination: "\u5B9E\u8D28\u5BA1\u67E5\u8D39", review: "\u590D\u5BA1\u8D39", annual: "\u5E74\u8D39" }), fieldInput("\u6536\u8D39\u9002\u7528\u65E5\u671F", calc.asOf, (v) => setCalc({ ...calc, asOf: v }), "date", true), choose("\u5DF2\u83B7\u51C6\u9002\u7528\u7684\u8D39\u51CF", calc.reduction, (v) => setCalc({ ...calc, reduction: v }), { none: "\u4E0D\u51CF\u7F34", 85: "\u51CF\u7F3485%", 70: "\u51CF\u7F3470%", open15: "\u5F00\u653E\u8BB8\u53EF\u5E74\u8D39\u51CF\u514D15%" }), ...Object.entries(calc.fee === "annual" ? { patentYear: "\u660E\u786E\u4E13\u5229\u5E74\u5EA6", grantPatentYear: "\u6388\u6743\u6240\u5728\u4E13\u5229\u5E74\u5EA6", lateBracket: "\u4EBA\u6838\u6EDE\u7EB3\u68630\u20135", applicationDate: "\u5916\u89C2\u5B9E\u9645\u7533\u8BF7\u65E5" } : calc.fee === "application" ? { claims: "\u6743\u5229\u8981\u6C42\u9879\u6570", pages: "\u8BF4\u660E\u4E66\u9875\u6570", priorities: "\u4F18\u5148\u6743\u9879\u6570" } : {}).map(([key2, label]) => fieldInput(label, calc[key2], (v) => setCalc({ ...calc, [key2]: v }), key2 === "applicationDate" ? "date" : "number")), (0, import_react5.createElement)("label", null, (0, import_react5.createElement)("span", null, (0, import_react5.createElement)("input", { type: "checkbox", checked: calc.confirm_policy, onChange: (e) => setCalc({ ...calc, confirm_policy: e.target.checked }) }), " \u5DF2\u6838\u5BF9\u4E3A\u56FD\u5185\u666E\u901A\u7A0B\u5E8F\uFF0C\u4E0D\u542BPCT/\u6D77\u7259/\u8865\u507F\u671F")), (0, import_react5.createElement)("label", null, (0, import_react5.createElement)("span", null, (0, import_react5.createElement)("input", { type: "checkbox", checked: calc.confirm_reduction, onChange: (e) => setCalc({ ...calc, confirm_reduction: e.target.checked }) }), " \u6240\u9009\u8D39\u51CF\u5DF2\u83B7\u51C6\u4E14\u9002\u7528\u672C\u6B21\u8D39\u79CD"))) : calcMethod === "valuation" ? (0, import_react5.createElement)(import_react5.default.Fragment, null, muted("\u4E94\u7EF4\u6743\u91CD25/25/25/15/10\u4E3A\u81EA\u8BBE\u542F\u53D1\u5F0F\uFF0C\u975E\u6CD5\u5B9A\u4F30\u4EF7\u3002\u8BC4\u5206/\u73B0\u91D1\u6D41/\u6298\u73B0\u7387\u5FC5\u987B\u660E\u786E\uFF1B\u654F\u611F\u6027\u53EA\u5C55\u793A\u6298\u73B0\u7387\xB1100\u57FA\u70B9\u3002"), (0, import_react5.createElement)("div", { className: "patent-fields" }, ...Object.entries({ technology: "\u6280\u672F\u8BC4\u52060\u2013100", legal: "\u6CD5\u5F8B\u8BC4\u52060\u2013100", market: "\u5E02\u573A\u8BC4\u52060\u2013100", economic: "\u7ECF\u6D4E\u8BC4\u52060\u2013100", strategy: "\u6218\u7565\u8BC4\u52060\u2013100", discountBasisPoints: "\u5E74\u6298\u73B0\u7387\uFF08\u57FA\u70B9\uFF09" }).map(([key2, label]) => fieldInput(label, valuation[key2], (v) => setValuation({ ...valuation, [key2]: v }), "number"))), area("\u53C2\u6570\u5047\u8BBE\u4E0E\u5C40\u9650", valuation.assumptions, (v) => setValuation({ ...valuation, assumptions: v }), true), area("\u5404\u5E74\u51C0\u73B0\u91D1\u6D41\uFF08\u6574\u6570\u5206\uFF0C\u6BCF\u884C\u4E00\u5E74\uFF09", valuation.cashflows, (v) => setValuation({ ...valuation, cashflows: v }), true)) : (0, import_react5.createElement)(import_react5.default.Fragment, null, muted("\u8BCD\u9879\u5B8C\u5168\u7531\u4EBA\u5DE5\u6307\u5B9A\uFF1B\u96C6\u5408\u91CD\u53E0\u4E0D\u662F\u6280\u672F\u7279\u5F81\u7B49\u540C\u3001\u4FB5\u6743\u6216\u4E13\u5229\u6027\u7ED3\u8BBA\u3002"), area("\u6743\u8981\u8BCD\u9879\uFF08\u6BCF\u884C\u4E00\u4E2A\uFF09", mapping.claimTerms, (v) => setMapping({ ...mapping, claimTerms: v })), area("\u5BF9\u7167\u8BCD\u9879\uFF08\u6BCF\u884C\u4E00\u4E2A\uFF09", mapping.targetTerms, (v) => setMapping({ ...mapping, targetTerms: v }))), button9("\u6267\u884C\u4E13\u5229\u8BD5\u7B97", calculate, busy, { className: "patent-primary", style: { marginTop: 16 } }), result && (0, import_react5.createElement)("section", { "aria-label": "\u4E13\u5229\u8BD5\u7B97\u7ED3\u679C", className: "patent-box" }, (0, import_react5.createElement)("h3", null, "\u8BD5\u7B97\u7ED3\u679C"), result.method === "fees" ? (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("p", null, "\u6240\u9009\u5B98\u8D39\u5408\u8BA1 ", (0, import_react5.createElement)("strong", null, money(result.total_cents) + " \u5143")), (0, import_react5.createElement)("table", { "aria-label": "\u5B98\u8D39\u8BA1\u7B97\u660E\u7EC6" }, (0, import_react5.createElement)("tbody", null, result.lines.map((row2, index) => (0, import_react5.createElement)("tr", { key: index }, (0, import_react5.createElement)("td", null, row2.name), (0, import_react5.createElement)("td", null, money(row2.amount_cents) + " \u5143"))))), (0, import_react5.createElement)("p", null, (0, import_react5.createElement)("a", { href: result.authority.source, target: "_blank", rel: "noreferrer" }, "\u56FD\u5BB6\u77E5\u8BC6\u4EA7\u6743\u5C40\u6536\u8D39\u6307\u5357"), " \xB7 \u6838\u9A8C\u81F3 " + result.authority.verifiedOn)) : result.method === "valuation" ? (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("p", null, "\u4EBA\u5DE5\u7EFC\u5408\u8BC4\u5206 ", (0, import_react5.createElement)("strong", null, result.score + " / 100"), " \xB7 \u5047\u8BBE\u6536\u76CA\u73B0\u503C ", (0, import_react5.createElement)("strong", null, money(result.npv_cents) + " \u5143")), (0, import_react5.createElement)("p", null, "\u53C2\u6570\u5047\u8BBE\uFF1A" + result.assumptions), (0, import_react5.createElement)("table", { "aria-label": "\u4F30\u503C\u654F\u611F\u6027" }, (0, import_react5.createElement)("tbody", null, result.sensitivity.map((row2) => (0, import_react5.createElement)("tr", { key: row2.discountBasisPoints }, (0, import_react5.createElement)("td", null, "\u5E74\u6298\u73B0\u7387 " + row2.discountBasisPoints / 100 + "%"), (0, import_react5.createElement)("td", null, money(row2.npv_cents) + " \u5143")))))) : (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("p", null, "\u8BCD\u9879\u91CD\u53E0 ", (0, import_react5.createElement)("strong", null, result.similarityPercent + "%"), " \xB7 " + result.numerator + " / " + result.denominator + " \u4E2A\u4E0D\u540C\u8BCD\u9879"), (0, import_react5.createElement)("p", null, "\u5171\u540C\u8BCD\u9879\uFF1A" + (result.intersection.join("\u3001") || "\u65E0"))), muted(result.scope), (0, import_react5.createElement)("details", null, (0, import_react5.createElement)("summary", null, "\u67E5\u770B\u8BA1\u7B97\u56DE\u6267"), (0, import_react5.createElement)("pre", null, JSON.stringify(result, null, 2)))))
  );
}

// plugins/dsh-engine/legal/client/calc/calc-client-source.js
var import_react10 = __toESM(require("react"), 1);

// plugins/dsh-engine/legal/client/calc/accounting.js
var import_react6 = __toESM(require("react"), 1);
var h5 = import_react6.default.createElement;
var { useState: useState7, useEffect: useEffect7 } = import_react6.default;
var group = (...children) => h5("div", { className: "jc-fields" }, ...children);
var line = (...children) => h5("div", { className: "jc-actions", style: { padding: "6px 0", flexWrap: "wrap" } }, ...children);
var btn = (label, onClick, disabled = false) => h5("button", { type: "button", onClick, disabled }, label);
var box = (title, ...children) => h5("fieldset", { style: { margin: "10px 0", minWidth: 0, border: "1px solid var(--ds-border)", borderRadius: 8 } }, h5("legend", null, title), ...children);
var orders = [["fees_first", "\u5148\u8D39\u7528\u3001\u5229\u606F\u3001\u672C\u91D1"], ["principal_first", "\u5148\u672C\u91D1\u3001\u5229\u606F\u3001\u8D39\u7528"]];
var basis = ["360", "365", "actual"].map((k) => [k, k]);
var status = { invoiced: "\u5DF2\u5F00\u7968", uninvoiced: "\u672A\u5F00\u7968", partial: "\u90E8\u5206\u5F00\u7968", reversed_pending: "\u51B2\u7EA2\u5F85\u91CD\u5F00", open: "\u8BA1\u65F6\u4E2D", stopped: "\u5DF2\u505C\u6B62", released: "\u5DF2\u89E3\u51BB", paused: "\u6682\u505C", billed: "\u5DF2\u5165\u8D26", pending: "\u4ED8\u6B3E\u51C6\u5907", paid: "\u5DF2\u4ED8", failed: "\u5931\u8D25", issued: "\u5DF2\u51FA\u8D26", void: "\u5DF2\u4F5C\u5E9F" };
var kinds = { income: "\u5F8B\u5E08\u8D39\u5B9E\u6536", expense: "\u652F\u51FA", expenditure: "\u57AB\u4ED8", escrow: "\u4EE3\u7BA1", client_recovery: "\u5BA2\u6237\u56DE\u6B3E" };
var decimal = (v) => {
  const n = BigInt(v), s = String(n < 0n ? -n : n).padStart(3, "0");
  return (n < 0n ? "-" : "") + s.slice(0, -2) + "." + s.slice(-2);
};
var ref = (row2) => ({ documentId: row2.doc_fid, revision: row2.doc_revision, wiki_id: row2.wiki_id });
var keyOf = (r) => r.documentId + "@" + r.revision;
var options = (list, fn) => list.map((r) => [r.id, fn(r)]);
var query = (object) => new URLSearchParams(object).toString();
var browse = (list, draw) => list.map((r) => h5("div", { key: r.id, style: { borderTop: "1px solid var(--ds-border)" } }, draw(r)));
var entryLabel = (r) => r.received_on + " \xB7 " + (r.receipt_key || "\u51B2\u6B63") + " \xB7 " + decimal(r.amount_cents) + " \u5143";
var voucherLabel = (r) => r.number + " \xB7 " + decimal(r.amount_cents) + " \u5143 \xB7 " + r.doc_fid;
var claimLabel = (r) => r.name + " \xB7 " + (r.computable ? r.total_yuan + " \u5143" : "\u7F3A\u57FA\u51C6\uFF0C\u65E0\u6CD5\u8BA1\u7B97");
function input(label, value, change, type = "text") {
  const attrs = { "aria-label": label, value: value ?? "", onChange: (e) => change(e.target.value) };
  return h5("label", null, label, Array.isArray(type) ? h5("select", attrs, h5("option", { value: "" }, "\u8BF7\u9009\u62E9"), type.map(([v, t2]) => h5("option", { value: v, key: v }, t2))) : h5("input", { ...attrs, type }));
}
function rows(items, change, draw, add, seed = {}) {
  return h5("div", null, items.map((row2, i) => {
    const edit = (k, v) => change(items.map((r, j) => i === j ? { ...r, [k]: v } : r));
    return h5("div", { key: i }, draw(row2, (k, t2, type) => input(t2, row2[k], (v) => edit(k, v), type), edit, i), btn("\u79FB\u9664\u7B2C " + (i + 1) + " \u9879", () => change(items.filter((_, j) => j !== i))));
  }), btn(add, () => change([...items, seed])));
}
function download({ filename, content }) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(content), (c) => c.charCodeAt(0))], { type: "application/octet-stream" }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 15e3);
}
function ExecutionInput({ field: field6, value, onChange }) {
  const pay = field6.key === "repayments";
  const renderRates = (list2, set2) => rows(list2, set2, (r, f) => group(f("from", "\u8D77\u65E5", "date"), f("to", "\u6B62\u65E5", "date"), f("era", "\u4F7F\u7528\u672C\u673A\u5229\u7387\uFF08\u7559\u7A7A\u5219\u624B\u586B\uFF09", [["LPR", "LPR"]]), r.era ? f("tenor", "\u671F\u9650") : f("annual_rate_percent", "\u5E74\u5229\u7387 %"), !r.era && f("rate_source", "\u5229\u7387\u4F9D\u636E")), "\u589E\u52A0\u5229\u7387\u6BB5");
  const list = value ? JSON.parse(value) : pay ? [] : [{}], set = (v) => onChange(JSON.stringify(v));
  if (field6.key === "segments") return renderRates(list, set);
  return rows(list, set, (r, f, edit, i) => pay ? group(f("date", "\u8FD8\u6B3E\u65E5", "date"), f("amount_cents", "\u91D1\u989D\uFF08\u5206\uFF09"), f("caseId", "\u5206\u914D\u6848\u53F7\uFF08\u7A7A\u5219\u5F85\u5206\uFF09"), f("receipt_id", "\u6D41\u6C34\u53F7"), f("allocation", "\u5355\u7B14\u987A\u5E8F\uFF08\u53EF\u7EE7\u627F\uFF09", orders)) : box("\u7B2C " + (i + 1) + " \u6848 \xB7 \u542B\u9996\u4E0D\u542B\u5C3E", group(f("caseId", "\u5206\u914D\u6848\u53F7"), f("label", "\u540D\u79F0"), f("principal_yuan", "\u672C\u91D1\uFF08\u5143\uFF09"), f("fee_yuan", "\u8D39\u7528\uFF08\u5143\uFF09"), f("year_days", "\u672C\u6848\u5E74\u65E5\u6570\uFF08\u53EF\u7EE7\u627F\uFF09", basis), f("delay_days_from", "\u8FDF\u5EF6\u8D77\u65E5", "date"), f("delay_days_to", "\u8FDF\u5EF6\u6B62\u65E5", "date"), f("delay_rate_locked", "\u786E\u8BA4\u65E5\u4E07\u5206\u6BD4", [["1.75", "1.75\uFF08\u4EC5\u8BD5\u7B97\uFF09"]])), renderRates(r.rate_segments || [{}], (l) => edit("rate_segments", l))), pay ? "\u589E\u52A0\u8FD8\u6B3E" : "\u589E\u52A0\u6267\u884C\u6848");
}
function ExecutionSteps({ result }) {
  const describe = (b) => "\u672C " + b.principal_yuan + " \xB7 \u606F " + b.interest_yuan + " \xB7 \u8D39 " + b.cost_yuan;
  return box("\u9010\u6848\u6E05\u507F \xB7 \u672A\u5206\u914D " + result.unallocated_yuan + " \u5143", result.cases.map((c) => h5("div", { key: c.caseId }, h5("strong", null, c.caseId + " " + (c.label || "") + " \xB7 " + describe(c) + " \xB7 \u52A0\u500D " + c.delayed_yuan), c.steps.map((s, i) => h5("p", { key: i }, s.date + " " + (s.receipt || "") + " \u8FD8\u6B3E " + s.amount_yuan + " \u5143\uFF0C" + describe(s.before) + " \u2192 " + describe(s.after))), c.interestSegments.map((s, i) => h5("p", { key: "r" + i }, s.from + " \u81F3 " + s.to + " \u4E00\u822C\u5229\u606F " + s.interest_yuan + " \u5143\uFF0C\u636E " + JSON.stringify(s.rate_source))), c.doubleSegments.map((s, i) => h5("p", { key: "d" + i }, s.from + " \u81F3 " + s.to + " \u52A0\u500D\u57FA\u6570 " + s.principal_yuan + " \u5143\uFF0C\u8BA1 " + s.interest_yuan + " \u5143")))));
}
function ClaimsTab({ data, caseId, call: call3, form, f, edit, post, action, source, filePicker, common, items, components, parts, allocate, preview, offer }) {
  const { claims, parties } = data, selected = claims.find((c) => c.id === form.ledger);
  const claim = { ...common, ledgerId: selected?.id, expectedRevision: selected?.revision, receiptId: form.receiptKey, order: form.order, parts, handling: form.handling };
  const schedule = (list, replace) => rows(list, replace, (r, fld, ed) => box("\u8BA1\u606F\u89C4\u5219 \xB7 \u622A\u6B62\u65E5\u4E0D\u542B\u5F53\u65E5", group(fld("effective_from", "\u751F\u6548\u65E5", "date"), fld("effective_to", "\u622A\u6B62\u65E5", "date"), fld("basis", "\u5E74\u65E5\u6570", basis), fld("rate_source", "\u8BA1\u606F\u4F9D\u636E"), fld("legal_basis", "\u6CD5\u5F8B\u4F9D\u636E"), fld("rate_percent", "\u7EA6\u5B9A\u5E74\u5229\u7387 %")), h5("label", null, h5("input", { type: "checkbox", checked: !!r.variable, onChange: (e) => ed("variable", e.target.checked) }), "\u6309\u53D8\u52A8\u57FA\u51C6\u8BA1\u7B97"), r.variable && rows(r.reference || [], (l) => ed("reference", l), (v, g) => group(g("from", "\u57FA\u51C6\u65E5", "date"), g("rate_percent", "\u57FA\u51C6 %"), g("source", "\u57FA\u51C6\u6765\u6E90")), "\u589E\u52A0\u57FA\u51C6")), "\u589E\u52A0\u8BA1\u606F\u89C4\u5219");
  return h5(
    "div",
    null,
    filePicker,
    h5(
      "details",
      null,
      h5("summary", null, "\u65B0\u5EFA\u503A\u6743\u8D26"),
      group(f("name", "\u8D26\u540D"), f("parent", "\u4E0A\u7EA7\u8D26", options(claims, claimLabel)), f("confirm", "\u4F9D\u636E\u51FA\u5904")),
      rows(items, components, (r, fld, ed) => box("\u5206\u91CF", group(fld("label", "\u5206\u91CF\u540D\u79F0"), fld("partyId", "\u5F53\u4E8B\u4EBA", options(parties, (p) => p.name)), fld("principal_yuan", "\u672C\u91D1\uFF08\u5143\uFF09"), fld("interest_yuan", "\u521D\u59CB\u5229\u606F\uFF08\u5143\uFF09"), fld("cost_yuan", "\u8D39\u7528\uFF08\u5143\uFF09"), fld("opened_on", "\u8D77\u7B97\u65E5", "date"), fld("closed_on", "\u8BA1\u606F\u622A\u6B62\u65E5", "date")), schedule(r.rules || [], (v) => ed("rules", v))), "\u589E\u52A0\u503A\u6743\u5206\u91CF", { cost_yuan: "0", interest_yuan: "0" }),
      action("\u786E\u8BA4\u6240\u9009\u6765\u6E90\u5E76\u5EFA\u8D26", async () => {
        const c = await post("claims/save", { name: form.name, confirmed: true, confirmed_source: form.confirm, parentId: form.parent, components: items.map((r) => ({ ...r, doc: common.doc })) });
        components([]);
        edit("ledger", c.ledger.id);
      })
    ),
    f("ledger", "\u67E5\u9605\u503A\u6743\u8D26", options(claims, claimLabel)),
    selected && box(
      claimLabel(selected),
      selected.confirmed_source,
      browse(selected.components, (c) => h5("div", null, line(c.label, "\u672C\u91D1 " + c.principal_yuan, "\u5229\u606F " + (c.computable ? c.interest_yuan : "\u5F85\u8865"), "\u8D39\u7528 " + c.cost_yuan, source(c)), c.periods.map((p) => h5("div", { key: p.from }, p.from + " \u81F3 " + p.to + " \xB7 " + p.days + " / " + p.basis + " \u5929 \xB7 " + p.rate_percent + "% \xB7 " + p.interest_yuan + " \u5143 \xB7 " + p.rate_source)))),
      line(...["csv", "docx"].map((format) => action("\u5BFC\u51FA " + format, async () => download(await call3("claims/statement?" + query({ caseId, ledgerId: selected.id, expectedRevision: selected.revision, basisDate: data.date, format })))))),
      group(f("date", "\u4E1A\u52A1\u65E5\u671F", "date"), f("amount", "\u672C\u6B21\u91D1\u989D\uFF08\u5143\uFF09"), f("receiptKey", "\u94F6\u884C\u56DE\u5355\u53F7"), f("order", "\u5206\u914D\u987A\u5E8F", orders), f("handling", "\u8D85\u4ED8\u5904\u7406", [["unallocated", "\u7559\u5F85\u5206\u914D"], ["refund_pending", "\u5F85\u9000\u6B3E"]]), f("reason", "\u767B\u8BB0\u6216\u66F4\u6B63\u4F9D\u636E")),
      rows(parts, (v) => {
        allocate(v);
        offer(null);
      }, (r, g) => group(g("componentId", "\u6307\u5B9A\u5206\u91CF", options(selected.components, (c) => c.label)), g("target", "\u6307\u5B9A\u79D1\u76EE", [["principal", "\u672C\u91D1"], ["interest", "\u5229\u606F"], ["cost", "\u8D39\u7528"]]), g("amount_yuan", "\u6307\u5B9A\u5206\u914D\u989D\uFF08\u5143\uFF09")), "\u624B\u5DE5\u6307\u5B9A\u5206\u914D"),
      action("\u9884\u89C8\u5206\u914D", async () => offer((await call3("claims/preview", { caseId, ...claim })).preview)),
      preview && box("\u5F85\u786E\u8BA4 \xB7 \u672A\u5206\u914D " + decimal(preview.unallocated_cents) + " \u5143", preview.allocations.map((r, i) => h5("div", { key: i }, selected.components.find((c) => c.id === r.componentId)?.label + " " + { interest: "\u5229\u606F", cost: "\u8D39\u7528", principal: "\u672C\u91D1" }[r.target] + " " + decimal(r.amount_cents) + " \u5143")), action("\u786E\u8BA4\u56DE\u5355\u4E0E\u5206\u914D", () => post("claims/confirm", { ...claim, preview, confirmed: true })), btn("\u53D6\u6D88\u5206\u914D", () => offer(null))),
      browse(selected.entries, (e) => line(e.occurred_on, e.allocation_target, decimal(e.amount_cents) + " \u5143", source(e), !e.ref_entry_id && action("\u51B2\u6B63\u5206\u914D", () => post("claims/reverse", { ...claim, entryId: e.id, reason: form.reason }))))
    )
  );
}
function TimesheetTab({ data, today, form, f, update, post, action, call: call3, load, timeUrl, selectBill, bill }) {
  const { time } = data, cfg = { rate_yuan: form.rate, interval_minutes: Number(form.interval) }, preset = time.templates.find((t2) => t2.id === form.template);
  const position = { ...cfg, description: form.description, started_at: form.start ? Date.parse(form.start) : void 0, stopped_at: form.end ? Date.parse(form.end) : void 0, actor: form.worker || void 0, templateId: preset?.id, templateRevision: preset?.revision, parallel: form.parallel === "yes" };
  const record = (op, r) => post("timesheet/" + op, { ...position, id: r?.id, expectedRevision: r?.revision || 0, operationId: crypto.randomUUID(), invoiceId: bill?.id, invoiceRevision: bill?.revision });
  return h5(
    "div",
    null,
    box("\u6309\u4EBA\u548C\u65F6\u6BB5\u7B5B\u9009 \xB7 \u7ED3\u675F\u4E0D\u542B\u5F53\u65E5", group(f("actor", "\u4EBA\u5458\u7F16\u53F7"), f("from", "\u8D77\u65E5", "datetime-local"), f("to", "\u6B62\u65E5", "datetime-local")), line(action("\u67E5\u8BE2\u5DE5\u65F6", load), ...["xlsx", "docx"].map((fmt) => action("\u5BFC\u51FA\u5DE5\u65F6 " + fmt, async () => download(await call3(timeUrl + "&format=" + fmt)))))),
    box(
      "\u8BA1\u65F6\u4E0E\u8865\u5F55 \xB7 \u7559\u7A7A\u65F6\u95F4\u6309\u5F53\u524D\u65F6\u523B",
      group(f("rate", "\u5C0F\u65F6\u5355\u4EF7\uFF08\u5143\uFF09"), f("interval", "\u8BA1\u8D39\u6863\uFF08\u5206\u949F\uFF09"), f("label", "\u65B0\u6A21\u677F\u540D\u79F0"), f("template", "\u8BA1\u8D39\u6A21\u677F", options(time.templates, (t2) => t2.label + " \xB7 " + decimal(t2.hourly_cents) + " \u5143 / \u5C0F\u65F6 \xB7 " + t2.interval_minutes + " \u5206\u949F")), f("description", "\u5DE5\u4F5C\u5185\u5BB9"), f("worker", "\u4EE3\u8BB0\u4EBA\u5458\u7F16\u53F7\uFF08\u9650\u7BA1\u7406\u5458\uFF09"), f("start", "\u5F00\u59CB\u6216\u7EED\u8BA1", "datetime-local"), f("end", "\u7ED3\u675F\u6216\u6682\u505C", "datetime-local"), f("parallel", "\u540C\u65F6\u8BA1\u65F6", [["yes", "\u5141\u8BB8\u5E76\u884C\u8BA1\u65F6"]]), selectBill),
      line(action("\u53E6\u5B58\u8BA1\u4EF7\u6A21\u677F", () => post("timesheet/template", { ...cfg, label: form.label })), action("\u5F00\u59CB\u8BA1\u65F6", () => record("start")), action("\u8865\u5F55\u5DE5\u65F6", () => record("update")), btn("\u53D6\u6D88\u7F16\u8F91", () => update({ basisDate: data.date, date: today })))
    ),
    h5("strong", null, "\u6709\u6548\u8BA1\u8D39 " + time.total_yuan + " \u5143"),
    browse(time.items, (r) => box(
      status[r.position_status] + " \xB7 " + r.description,
      line(r.actor, new Date(r.started_at).toLocaleString(), r.stopped_at && new Date(r.stopped_at).toLocaleString(), r.hourly_yuan + " \u5143 / \u5C0F\u65F6\uFF0C" + r.interval_minutes + " \u5206\u949F\u6863"),
      line("\u5B9E\u9645 " + r.raw_ms / 6e4 + " \u5206", "\u8BA1\u8D39 " + r.billed_ms / 6e4 + " \u5206", "\u8FDB\u4F4D " + r.rounded_ms / 6e4 + " \u5206\uFF0C\u5DEE\u989D " + r.rounding_yuan + " \u5143", "\u5408\u8BA1 " + r.amount_yuan + " \u5143"),
      line(...(["open", "paused"].includes(r.position_status) ? [[r.position_status === "open" ? "pause" : "resume", r.position_status === "open" ? "\u6682\u505C" : "\u7EED\u8BA1"], ["stop", "\u505C\u6B62"]] : r.invoice_id ? [] : [["update", "\u6309\u8868\u5355\u66F4\u6B63"], ["link-invoice", "\u8BA1\u5165\u6240\u9009\u8D26\u5355"]]).map(([op, l]) => action(l, () => record(op, r))))
    ))
  );
}
function CaseFinanceBody({ tab, data, caseId, today, navigate, form, f, edit, update, post, action, source, filePicker, common, selectBill, bill, call: call3, load, timeUrl, show, items, components, parts, allocate, preview, offer }) {
  const { contracts, entries, invoices, payments, bills, claims } = data, relevant = (r) => !form.contract || r.contract_id === form.contract;
  const contract = f("contract", "\u59D4\u6258\u5408\u540C", options(contracts, (c) => c.name)), amount = f("amount", "\u672C\u6B21\u91D1\u989D\uFF08\u5143\uFF09"), date = f("date", "\u4E1A\u52A1\u65E5\u671F", "date"), reason = f("reason", "\u767B\u8BB0\u6216\u66F4\u6B63\u4F9D\u636E");
  const receipts = entries.filter((r) => r.entry_kind === "income" && !r.source_entry_id && relevant(r)), receipt = receipts.find((r) => r.id === form.receipt), voucherList = invoices.filter(relevant);
  const entryRows = (list) => browse(list, (r) => line(h5("span", { style: { color: r.entry_kind === "client_recovery" ? "var(--ds-accent)" : void 0 } }, kinds[r.entry_kind] + " " + entryLabel(r) + " " + (status[r.status] || "") + " " + (r.notes || []).join(" ")), source(r), ["\u6536\u652F\u5F80\u6765", "\u5BA2\u6237\u56DE\u6B3E"].includes(tab) && !r.source_entry_id && action("\u767B\u8BB0\u51B2\u6B63", () => post("account/reverse", { entryId: r.id, expectedRevision: r.revision, date: form.date, reason: form.reason })), tab === "\u6536\u652F\u5F80\u6765" && !r.source_entry_id && action("\u4ED8\u6B3E\u51C6\u5907", () => post("payment/save", { entryId: r.id, amount_yuan: form.amount, date: form.date, state: "pending", reason: form.reason }))));
  if (tab === "\u6848\u4EF6\u8D22\u52A1\u56DB\u5C42") {
    const paymentRows = browse(payments, (p) => line(p.occurred_on, status[p.state], decimal(p.amount_cents) + " \u5143", p.reason, source(entries.find((e) => e.id === p.entry_id)), ...(p.state === "pending" ? ["paid", "failed"] : p.state === "failed" ? ["pending"] : []).map((st) => action("\u767B\u8BB0" + status[st], () => post("payment/save", { id: p.id, expectedRevision: p.revision, state: st, reason: form.reason, date: form.date })))));
    return h5("div", null, box("\u51ED\u8BC1\u53CA\u8D26\u5355", browse(bills, (b) => line("\u5185\u90E8\u8D26\u5355 " + b.number, status[b.status], decimal(b.amount_cents) + " \u5143", btn("\u8D26\u5355\u660E\u7EC6", () => navigate?.("calc-invoices", { caseId, sourceId: b.id })))), browse(invoices, (i) => line(voucherLabel(i), source(i)))), box("\u5F80\u6765", line(...Object.entries(data.totals).map(([k, v]) => kinds[k] + " " + v + " \u5143")), entryRows(entries)), box("\u4ED8\u6B3E\u767B\u8BB0\uFF08\u4EC5\u7EBF\u4E0B\u51ED\u636E\uFF09", line(reason, date), paymentRows), box("\u503A\u6743 \xB7 \u6BCF\u8D26\u5355\u5217", browse(claims, (r) => line(claimLabel(r), btn("\u4F59\u989D\u660E\u7EC6", () => {
      edit("ledger", r.id);
      show("\u503A\u6743\u8D26");
    })))));
  }
  if (tab === "\u5BA2\u6237\u56DE\u6B3E" || tab === "\u6536\u652F\u5F80\u6765") {
    const client = tab === "\u5BA2\u6237\u56DE\u6B3E", recoveries = entries.filter((r) => relevant(r) && r.entry_kind === "client_recovery" && !r.source_entry_id && !entries.some((x) => x.source_entry_id === r.id));
    const chosen = recoveries.find((r) => r.id === form.recovery), terms = chosen && contracts.find((x) => x.id === chosen.contract_id);
    return h5("div", null, filePicker, group(contract, amount, date, f("occurred", "\u53D1\u751F\u65E5", "date"), f("receiptKey", "\u6D41\u6C34\u53F7"), client ? "\u5BA2\u6237\u56DE\u6B3E\u4E0D\u8BA1\u5165\u5F8B\u5E08\u8D39\u5B9E\u6536" : f("kind", "\u5F80\u6765\u7C7B\u522B", Object.entries(kinds).filter(([k]) => k !== "client_recovery")), selectBill, f("ledger", "\u5173\u8054\u503A\u6743\u8D26\uFF08\u4E0D\u81EA\u52A8\u62B5\u5145\uFF09", options(claims, claimLabel)), reason), action("\u767B\u8BB0\u5F80\u6765", () => post("account/save", { ...common, kind: client ? "client_recovery" : form.kind, receiptKey: form.receiptKey, occurred_on: form.occurred, received_on: form.date, invoiceId: form.bill, ledgerId: form.ledger })), entryRows(entries.filter((r) => relevant(r) && r.entry_kind === "client_recovery" === client)), client && box("\u98CE\u9669\u6536\u8D39\u6838\u5BF9 \xB7 \u4EC5\u67E5\u770B", f("recovery", "\u9009\u5B9A\u5B9E\u9645\u56DE\u6B3E", options(recoveries, entryLabel)), terms && h5("div", null, line(terms.name + " v" + terms.revision, entryLabel(chosen), source(chosen)), h5("p", null, terms.notes || "\u5408\u540C\u5907\u6CE8\u7F3A\u5931\uFF0C\u6536\u8D39\u6761\u6B3E\u5F85\u6838"), h5("p", null, "\u5408\u540C\u4F9D\u636E " + (terms.legal_basis || "\u5F85\u6838") + " \xB7 \u6765\u6E90 " + (terms.source || "\u5F85\u6838"))), "\u987B\u5F8B\u5E08\u6838\u5B9E\u6761\u6B3E\u53CA\u539F\u4EF6\uFF0C\u7CFB\u7EDF\u4E0D\u6263\u8D39\u3001\u4E0D\u5F00\u7968\u3001\u4E0D\u5BF9\u5916\u53D1\u9001\u3002"));
  }
  if (tab === "\u53D1\u7968") {
    const voucher = { ...common, entryId: receipt?.id, entryRevision: receipt?.revision, kind_relation: form.relation, issued_on: form.date, number: form.number, originalId: form.original || void 0 };
    return h5("div", null, filePicker, group(contract, f("receipt", "\u6536\u6B3E\u8BB0\u5F55", options(receipts, entryLabel)), f("relation", "\u539F\u4EF6\u5F52\u5C5E", [["contract", "\u5408\u540C"], ["receipt", "\u6536\u6B3E"]]), amount, date, f("number", "\u7968\u53F7"), f("original", "\u51B2\u7EA2\u6216\u91CD\u5F00\u5BF9\u5E94\u539F\u7968", options(voucherList, voucherLabel))), line(action("\u767B\u8BB0\u84DD\u7968", () => post("invoices/save", { ...voucher, originalId: void 0 })), action("\u51B2\u7EA2", () => post("invoices/save", { ...voucher, red: true })), action("\u91CD\u5F00", () => post("invoice/reissue", voucher))), entryRows(receipts), browse(voucherList, (i) => {
      const linked = receipts.find((e2) => e2.invoice_ids.includes(i.id)), e = linked || receipt;
      return line(i.issued_on, voucherLabel(i), source(i), linked && entryLabel(linked), action(linked ? "\u89E3\u9664\u5173\u8054" : "\u5173\u8054\u6240\u9009\u6536\u6B3E", () => post(linked ? "invoice/unlink" : "invoice/link", { id: i.id, expectedRevision: i.revision, entryId: e.id, entryRevision: e.revision }), !e));
    }));
  }
  if (tab === "\u503A\u6743\u8D26") return h5(ClaimsTab, { data, caseId, call: call3, form, f, edit, post, action, source, filePicker, common, items, components, parts, allocate, preview, offer });
  if (tab === "\u5DE5\u65F6") return h5(TimesheetTab, { data, today, form, f, update, post, action, call: call3, load, timeUrl, selectBill, bill });
  return null;
}
function CaseFinance({ call: call3, caseId, today, refresh, navigate }) {
  const [tab, show] = useState7("\u6848\u4EF6\u8D22\u52A1\u56DB\u5C42"), [data, set] = useState7(), [note, say] = useState7(""), [error, warn] = useState7("");
  const [busy, lock] = useState7(false), [form, update] = useState7({ date: today, basisDate: today }), [preview, offer] = useState7();
  const [items, components] = useState7([]), [parts, allocate] = useState7([]);
  const docs = "/v1/dsh/plugin-api/api/juscite-docs/source-versions", scope = { caseId, wiki_id: "@finance" };
  const edit = (k, v) => {
    offer(null);
    update((p) => ({ ...p, [k]: v }));
  };
  const f = (k, l, t2) => input(l, form[k], (v) => edit(k, v), t2);
  const timeUrl = "timesheet/list?" + query({ caseId, actor: form.actor || "", from: form.from ? Date.parse(form.from) : "", to: form.to ? Date.parse(form.to) : "" });
  const load = async () => {
    const [st, time, files] = await Promise.all([call3("case-finance?" + query({ caseId, basisDate: form.basisDate })), call3(timeUrl), call3(docs, { action: "list", ...scope })]);
    set({ ...st, time, files: files.items.filter((r) => r.source_kind === "original") });
  };
  const run = async (fn) => {
    lock(true);
    say("");
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(e.message);
      set(void 0);
    } finally {
      lock(false);
    }
  };
  useEffect7(() => {
    run(load);
  }, []);
  const action = (t2, fn, disabled) => btn(t2, () => run(fn), busy || disabled);
  const nav = line(...["\u6848\u4EF6\u8D22\u52A1\u56DB\u5C42", "\u6536\u652F\u5F80\u6765", "\u53D1\u7968", "\u5BA2\u6237\u56DE\u6B3E", "\u503A\u6743\u8D26", "\u5DE5\u65F6"].map((name) => btn(name, () => {
    show(name);
    offer(null);
    say("");
  }, name === tab)), f("basisDate", "\u67E5\u770B\u622A\u81F3", "date"), action("\u5237\u65B0\u8D22\u52A1", async () => {
    offer(null);
    await load();
  }));
  if (!data) return box("\u672C\u6848\u8D22\u52A1", nav, error && h5("p", { role: "alert" }, error));
  const doc = data.files.find((x) => keyOf(x) === form.doc);
  const post = async (path, q) => {
    const r = await call3(path, { caseId, expectedRevision: 0, ...q });
    offer(null);
    say(r.duplicate ? "\u6309\u5185\u5BB9\u6216\u6D41\u6C34\u53BB\u91CD\uFF0C\u5DF2\u767B\u8BB0 " + (r.invoice?.doc_fid || r.entry?.id) : r.numberConflict ? "\u540C\u53F7\u4E0D\u540C\u5185\u5BB9\uFF0C\u4E24\u4EFD\u539F\u4EF6\u5747\u5DF2\u4FDD\u7559\uFF0C\u8BF7\u4EBA\u5DE5\u6838\u5BF9\u3002" : "\u767B\u8BB0\u5B8C\u6210");
    await load();
    await refresh();
    return r;
  };
  const source = (row2) => action(row2.sourceState === "stale" ? "\u539F\u4EF6\u7248\u672C\u5DF2\u53D8\u66F4" : "\u53D6\u539F\u4EF6 v" + row2.doc_revision, async () => download(await call3("finance/original?" + query({ caseId, ...ref(row2) }))), row2.sourceState === "stale");
  const filePicker = line(h5("label", null, "\u6750\u6599\u5165\u5E93\uFF08\u4E0A\u9650 10 MiB\uFF09", h5("input", { type: "file", onChange: (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = "";
    run(async () => {
      if (file.size > 10 * 1024 * 1024) throw Error("\u8D85\u8FC7 10 MiB");
      const content = await new Promise((ok, no) => {
        const rd = new FileReader();
        rd.onload = () => ok(rd.result.split(",")[1]);
        rd.onerror = () => no(rd.error);
        rd.readAsDataURL(file);
      });
      const row2 = await call3(docs, { ...scope, action: "write", filename: file.name, source_kind: "original", content });
      edit("doc", keyOf(row2));
      await load();
    });
  } })), f("doc", "\u51ED\u8BC1\u539F\u4EF6", data.files.map((r) => [keyOf(r), r.filename + " \xB7 " + r.documentId + " v" + r.revision])));
  const common = { doc: doc && { ...scope, documentId: doc.documentId, revision: doc.revision }, date: form.date, amount_yuan: form.amount, contractId: form.contract };
  const selectBill = f("bill", "\u5185\u90E8\u8D26\u5355", options(data.bills.filter((x) => x.status !== "void"), (x) => x.number + " \xB7 " + decimal(x.amount_cents))), bill = data.bills.find((x) => x.id === form.bill);
  return box("\u672C\u6848\u8D22\u52A1", h5("fieldset", { disabled: busy, style: { padding: 0, border: 0, minWidth: 0 } }, nav, h5("p", { className: "jc-muted" }, data.date + " \xB7 " + data.boundary), note && h5("p", { role: "status" }, note), h5(CaseFinanceBody, { tab, data, caseId, today, navigate, form, f, edit, update, post, action, source, filePicker, common, selectBill, bill, call: call3, load, timeUrl, show, items, components, parts, allocate, preview, offer })));
}

// plugins/dsh-engine/legal/client/calc/fee-panels.js
var import_react7 = __toESM(require("react"), 1);
var { createElement: h6, useState: useState8, useEffect: useEffect8 } = import_react7.default;
var button3 = (title, onClick, disabled = false) => h6("button", { type: "button", onClick, disabled }, title);
var field2 = (label, value, change, type = "text") => h6(
  "label",
  null,
  label,
  h6("input", { "aria-label": label, value: value ?? "", type, onChange: (e) => change(e.target.value) })
);
var select = (label, value, choices, change) => h6("label", null, label, h6("select", {
  "aria-label": label,
  value: value || "",
  onChange: (e) => change(e.target.value)
}, h6("option", { value: "" }, "\u8BF7\u9009\u62E9"), choices.map(([id, name]) => h6("option", { key: id, value: id }, name))));
function DirectoryFields({ catalog, values, setValues }) {
  if (!catalog.causeTree) return h6("p", { className: "jc-muted" }, catalog.directory_note);
  const flatten = (rows2, prefix = "") => rows2.flatMap((row2) => [[row2.id, prefix + row2.name + " \xB7 " + row2.id], ...flatten(row2.children, prefix + row2.name + " / ")]);
  return h6(
    "fieldset",
    null,
    h6("legend", null, "\u53EF\u9009\u76EE\u5F55\uFF0C\u4EC5\u8BB0\u5F55\u6240\u9009\u8EAB\u4EFD\uFF0C\u8D39\u7528\u7C7B\u578B\u8BF7\u624B\u9009"),
    select("\u6848\u7531", values.cause_id, flatten(catalog.causeTree), (id) => setValues({ ...values, cause_id: id })),
    select("\u6CD5\u9662", values.court_id, catalog.courts.map((c) => [c.id, c.name + " \xB7 " + c.id]), (id) => setValues({ ...values, court_id: id }))
  );
}
function ScenarioField({ field: spec, value, onChange }) {
  const rows2 = value ? JSON.parse(value) : void 0;
  if (spec.key === "difficulty_rates") return h6(
    "div",
    null,
    field2("\u57FA\u7840\u8D39\u6BD4\u4F8B\uFF08%\uFF09", rows2?.base_percent, (s) => onChange(JSON.stringify({ ...rows2, base_percent: s || void 0 }))),
    field2("\u98CE\u9669\u8D39\u7387\uFF08%\uFF09", rows2?.risk_percent, (s) => onChange(JSON.stringify({ ...rows2, risk_percent: s || void 0 })))
  );
  const bonus = spec.key === "bonuses", hour = spec.key === "hourly_nonexcluded";
  const update = (i, key2, next) => onChange(JSON.stringify(rows2.map((row2, index) => index === i ? { ...row2, [key2]: next } : row2)));
  return h6(
    "div",
    null,
    !rows2 && button3(hour ? "\u6DFB\u52A0\u5DE5\u65F6\u6BB5" : bonus ? "\u6DFB\u52A0\u5956\u91D1" : "\u8F7D\u5165\u793A\u4F8B\u5206\u6863\uFF08\u975E\u6838\u5B9A\u6807\u51C6\uFF09", () => onChange(JSON.stringify(hour || bonus ? [{}] : spec.example))),
    bonus && button3("\u786E\u8BA4\u65E0\u5956\u91D1\u6216\u9644\u52A0\u9879", () => onChange("[]")),
    bonus && rows2?.length === 0 && h6("p", null, "\u5DF2\u660E\u786E\u65E0\u5956\u91D1\u6216\u9644\u52A0\u9879"),
    rows2?.map((row2, i) => h6(
      "div",
      { key: i, className: "jc-fields" },
      bonus ? select("\u5956\u91D1\u5206\u7C7B", row2.category, [["included", "\u8BA1\u5165"], ["excluded", "\u6392\u9664"]], (v) => update(i, "category", v)) : hour ? field2("\u6210\u5206\u7C7B\u522B", row2.category, (v) => update(i, "category", v)) : field2("\u7B2C " + (i + 1) + " \u6863\u7D2F\u8BA1\u4E0A\u9650\uFF08\u672B\u6863\u7559\u7A7A\u4E0D\u9650\uFF09", row2.up_to_yuan, (v) => update(i, "up_to_yuan", v || null)),
      hour && field2("\u65F6\u85AA\uFF08\u6240\u9009\u5E01\u79CD\uFF09", row2.component_yuan, (v) => update(i, "component_yuan", v)),
      ...(bonus ? [["amount_yuan", "\u671F\u95F4\u91D1\u989D"]] : hour ? [["hours", "\u5B9E\u9645\u5DE5\u65F6"]] : spec.key === "bands" && !i ? [["fixed_yuan", "\u56FA\u5B9A\u91D1\u989D"]] : [["rate_percent", "\u8D39\u7387\uFF08%\uFF09"]]).map(([key2, label]) => field2(label, row2[key2], (v) => update(i, key2, v))),
      spec.key !== "bands" && button3("\u79FB\u9664\u6B64\u9879", () => onChange(JSON.stringify(rows2.filter((_, j) => i !== j))))
    )),
    rows2 && spec.key !== "bands" && button3("\u589E\u52A0\u4E00\u9879", () => onChange(JSON.stringify([...rows2, {}])))
  );
}
var blank = { kind: "step_increment", currency: "CNY", brackets: [], verified: false };
var kinds2 = [["step_increment", "\u6B65\u8FDB"], ["progressive_percent", "\u7D2F\u8FDB\u767E\u5206\u6BD4"], ["fixed", "\u5B9A\u989D"]];
function FeeTable({ call: call3, run, submit, busy, invalidate }) {
  const [list, setList] = useState8([]), [draft, setDraft] = useState8(blank), [error, report] = useState8("");
  const [amount, amountChange] = useState8(""), [date, dateChange] = useState8("");
  const set = (next) => {
    invalidate();
    setDraft(next);
  };
  const load = async () => setList((await call3("fee-scales")).scales);
  useEffect8(() => {
    load().catch((e) => report(e.message));
  }, []);
  const change = (patch) => set({ ...draft, ...patch, verified: false });
  const fixed = draft.kind === "fixed";
  const save = () => run(async () => {
    const { scale } = await call3("fee-scales/save", draft);
    set(scale);
    await load();
  });
  return h6(
    "section",
    null,
    error && h6("p", { role: "alert" }, error),
    select(
      "\u8F7D\u5165\u8D39\u7387\u8868",
      draft.id,
      list.map((s) => [s.id, s.name + " V" + s.revision + (s.verified ? " \xB7 \u516C\u544A\u5DF2\u6838" : " \xB7 \u672A\u6838")]),
      (id) => set(list.find((s) => s.id === id) || blank)
    ),
    button3("\u65B0\u5EFA\u8D39\u7387\u8868", () => set(blank)),
    button3("\u91CD\u65B0\u8F7D\u5165", () => run(load)),
    select("\u8BA1\u8D39\u65B9\u5F0F", draft.kind, kinds2, (kind) => change({ kind, brackets: [], base_up_to_yuan: "0" })),
    h6("div", { className: "jc-fields" }, [
      ["name", "\u8868\u540D"],
      ["jurisdiction", "\u9002\u7528\u5730\u533A"],
      ["currency", "\u5E01\u79CD"],
      ["source", "\u516C\u544A\u6765\u6E90"],
      ["reference", "\u516C\u544A\u7F16\u53F7\u6216\u539F\u6587\u5B9A\u4F4D"],
      ["as_of", "\u751F\u6548\u65E5", "date"],
      ["expires_on", "\u5230\u671F\u65E5\uFF08\u542B\u5F53\u65E5\uFF09", "date"],
      ["base_fee_yuan", fixed ? "\u5B9A\u989D" : "\u57FA\u7840\u8D39"],
      ...fixed ? [] : [["base_up_to_yuan", "\u57FA\u7840\u8D39\u8986\u76D6\u81F3"]],
      ["minimum_yuan", "\u6700\u4F4E\u6536\u8D39"]
    ].map(([key2, label, type]) => field2(label, draft[key2], (v) => change({ [key2]: v }), type))),
    draft.brackets.map((row2, i) => h6(
      "fieldset",
      { key: i },
      h6("legend", null, "\u7B2C " + (i + 1) + " \u6863"),
      [
        ["from_yuan", "\u7D2F\u8BA1\u4E0B\u754C"],
        ["up_to_yuan", "\u7D2F\u8BA1\u4E0A\u754C\uFF08\u672B\u6863\u7559\u7A7A\u4E0D\u9650\uFF09"],
        ...draft.kind === "step_increment" ? [["step_yuan", "\u6BCF\u6EE1\u6216\u4E0D\u8DB3"], ["increment_yuan", "\u6BCF\u6B65\u589E\u52A0"]] : [["rate_percent", "\u8D39\u7387\uFF08%\uFF09"]]
      ].map(([key2, label]) => field2(label, row2[key2], (v) => change({ brackets: draft.brackets.map((b, j) => i === j ? { ...b, [key2]: key2 === "up_to_yuan" && !v ? null : v } : b) }))),
      button3("\u5220\u9664\u6863\u4F4D", () => change({ brackets: draft.brackets.filter((_, j) => j !== i) }))
    )),
    !fixed && button3("\u589E\u52A0\u6863\u4F4D", () => change({ brackets: [...draft.brackets, { from_yuan: draft.brackets.at(-1)?.up_to_yuan ?? draft.base_up_to_yuan ?? "0", up_to_yuan: null }] })),
    h6("label", null, h6("input", { type: "checkbox", checked: draft.verified, onChange: (e) => set({ ...draft, verified: e.target.checked }) }), "\u5DF2\u6838\u5BF9\u516C\u544A\u6570\u503C\uFF0C\u9002\u7528\u6027\u53E6\u6838"),
    button3("\u4FDD\u5B58\u8D39\u7387\u8868", save, busy),
    button3("\u53D6\u6D88\u7F16\u8F91", () => set(blank), busy),
    field2("\u8BD5\u7B97\u65E5\u671F", date, (v) => {
      invalidate();
      dateChange(v);
    }, "date"),
    field2("\u8BA1\u8D39\u91D1\u989D", amount, (v) => {
      invalidate();
      amountChange(v);
    }),
    button3(
      "\u6309\u4FDD\u5B58\u7248\u672C\u8BD5\u7B97",
      () => submit({ scale_id: draft.id, revision: draft.revision, amount_yuan: amount, date }),
      busy || !draft.id || !draft.verified || !list.some((s) => JSON.stringify(s) === JSON.stringify(draft))
    )
  );
}
function InstalledTools({ call: call3, run, submit, busy, activeThreadId, invalidate }) {
  const [tools, setTools] = useState8([]), [id, choose] = useState8(""), [params, set] = useState8({}), [error, report] = useState8("");
  useEffect8(() => {
    call3("tools-catalog").then((r) => setTools(r.tools)).catch((e) => report(e.message));
  }, []);
  const tool = tools.find((t2) => t2.toolId === id);
  const schema = tool?.inputSchema ?? {};
  const [confirm, ask] = useState8(false);
  const clear = () => {
    invalidate();
    ask(false);
    choose("");
    set({});
  };
  const send = () => run(async () => {
    const args = {};
    for (const [key2, value] of Object.entries(params)) {
      const type = schema.properties[key2].type;
      if (value !== "") args[key2] = type === "string" ? value : JSON.parse(value);
    }
    ask(false);
    await submit({ tool_id: id, params: args, confirmed: true, threadId: activeThreadId, turnId: confirm });
  });
  const review = () => run(async () => {
    invalidate();
    if (!activeThreadId) throw Error("\u8BF7\u4ECE\u5F53\u524D\u8FD0\u884C\u7684\u4F1A\u8BDD\u8FDB\u5165\u8BA1\u7B97\u5668");
    const thread = await call3("/v1/threads/" + encodeURIComponent(activeThreadId));
    if (thread.id !== activeThreadId || !thread.runningTurnId) throw Error("\u5F53\u524D\u4F1A\u8BDD\u65E0\u8FD0\u884C\u56DE\u5408\uFF0C\u8BF7\u5728\u524D\u53F0\u56DE\u5408\u4E2D\u590D\u6838");
    ask(thread.runningTurnId);
  });
  return h6(
    "section",
    null,
    error && h6("p", { role: "alert" }, error),
    h6("p", null, "\u4EC5\u9650\u672C\u4EBA\u5F53\u524D\u524D\u53F0\u56DE\u5408\uFF0C\u987B\u9009\u62E9\u540C\u4E00\u6848\u4EF6\u3002\u5DE5\u5177\u5BA1\u6279\u8BF7\u5728\u539F\u4F1A\u8BDD\u5904\u7406\u3002"),
    !tools.length && h6("p", null, "\u5F53\u524D\u65E0\u83B7\u51C6\u7684\u8BA1\u7B97\u5DE5\u5177\uFF1B\u56E2\u961F\u7EBF\u7A0B\u5F52\u5C5E\u65E0\u6CD5\u6838\u9A8C\u65F6\u4E0D\u5F00\u653E\u3002"),
    select("\u5DF2\u88C5\u8BA1\u7B97\u5DE5\u5177", id, tools.map((t2) => [t2.toolId, t2.name]), (id2) => {
      clear();
      choose(id2);
    }),
    tool && h6(
      "div",
      null,
      h6("p", null, tool.description),
      Object.entries(schema.properties || {}).map(([key2, s]) => field2(key2 + " \xB7 " + (s.description || s.type) + (s.type === "string" ? "" : "\uFF08JSON\uFF09"), params[key2], (v) => {
        invalidate();
        ask(false);
        set({ ...params, [key2]: v });
      })),
      confirm && h6("pre", null, JSON.stringify({ tool: id, thread: activeThreadId, turn: confirm, params }, null, 2)),
      confirm ? button3("\u786E\u8BA4\u8C03\u7528\u5E76\u4FDD\u5B58\u5E95\u7A3F", send, busy) : button3("\u590D\u6838\u53C2\u6570", review, busy),
      button3("\u53D6\u6D88\u8C03\u7528", clear, busy)
    )
  );
}

// plugins/dsh-engine/legal/client/calc/finance-import-client.js
var import_react8 = __toESM(require("react"), 1);
var { useState: useState9, useEffect: useEffect9, useRef: useRef5, createElement: h7 } = import_react8.default;
var key = () => crypto.randomUUID();
var centsText = (value) => value == null ? "\u672A\u8BC6\u522B" : value + " \u5206";
var input2 = (label, value, update, type = "text") => h7("label", null, label, h7("input", { type, value, onChange: (e) => update(e.target.value) }));
function PreviewSection({ invoice, preview, fixes, fix, submit, button: button9 }) {
  const bankRow = (row2, i) => {
    const value = fixes[i] || row2, change = (patch) => fix((old) => ({ ...old, [i]: { ...value, reviewed: true, ...patch } }));
    return h7(
      "tr",
      { key: i },
      h7("td", null, h7("details", null, h7("summary", null, row2.sheet + " \xB7 \u7B2C " + row2.row + " \u884C"), h7("pre", null, JSON.stringify(row2.raw, null, 2)))),
      h7("td", null, row2.account, " \xB7 ", row2.counterparty, " \xB7 ", row2.currency),
      h7("td", null, h7("select", { "aria-label": "\u65B9\u5411", value: value.direction, onChange: (e) => change({ direction: e.target.value }) }, h7("option", { value: "unknown" }, "\u5F85\u6838"), h7("option", { value: "inflow" }, "\u6536\u5165"), h7("option", { value: "outflow" }, "\u652F\u51FA"))),
      h7("td", null, input2("\u65E5\u671F", value.date || "", (date) => change({ date }), "date")),
      h7("td", null, input2("\u91D1\u989D\uFF08\u5206\uFF09", value.amountCents || "", (amountCents) => change({ amountCents }))),
      h7("td", null, { needs_review: "\u5F85\u6838", duplicate: "\u91CD\u590D", imported: "\u53EF\u5BFC\u5165" }[row2.status], row2.warnings.join(" \xB7 "), row2.status === "needs_review" && h7("label", null, h7("input", { type: "checkbox", checked: !!value.reviewed, onChange: (e) => change({ reviewed: e.target.checked }) }), "\u5DF2\u9010\u9879\u590D\u6838"))
    );
  };
  const draft = (d, i) => h7(
    "article",
    { key: i },
    h7("h3", null, d.number + " \xB7 " + d.date),
    h7("p", null, d.seller_name + " \u2192 " + d.buyer_name + " \xB7 " + d.member),
    h7("table", null, h7("caption", null, "\u660E\u7EC6"), h7("tbody", null, d.lines.map((r, k) => h7("tr", { key: k }, h7("td", null, r.name), h7("td", null, centsText(r.netCents)), h7("td", null, "\u7A0E\u7387 " + r.rate), h7("td", null, centsText(r.taxCents)))))),
    h7("table", null, h7("caption", null, "\u6C47\u603B"), h7("tbody", null, h7("tr", null, h7("td", null, "\u4E0D\u542B\u7A0E " + centsText(d.netCents)), h7("td", null, "\u7A0E\u989D " + centsText(d.taxCents)), h7("td", null, "\u4EF7\u7A0E\u5408\u8BA1 " + centsText(d.amountCents))))),
    h7("p", { role: "alert", style: { color: "var(--ds-danger,red)" } }, d.issues.join(" \xB7 ")),
    h7("p", null, "\u7A0E\u52A1\u67E5\u9A8C\u3001\u7B7E\u7AE0\u72B6\u6001\u5747\u672A\u77E5\u3002"),
    h7("details", null, h7("summary", null, "\u539F XML \u8282\u70B9"), h7("pre", null, JSON.stringify(d.nodes, null, 2))),
    button9("\u786E\u8BA4\u7B2C " + (i + 1) + " \u5F20\u5165\u8D26", () => submit(i), !!d.issues.length)
  );
  return h7(
    "section",
    null,
    h7("p", null, preview.filename + " \xB7 \u539F\u4EF6\u7248\u672C " + preview.revision),
    invoice ? preview.drafts.map(draft) : h7(
      import_react8.default.Fragment,
      null,
      h7("p", null, "\u539F\u8868\u5206\u5E01\u79CD\u7EDF\u8BA1\uFF08\u6700\u5C0F\u5355\u4F4D\uFF0C\u542B\u5F85\u6838\u53CA\u91CD\u590D\u884C\uFF09\u3002\u5B9E\u9645\u5BF9\u624B\u4EE5\u539F\u4EF6\u4E3A\u51C6\uFF0C\u672A\u63A8\u65AD\u501F\u8D37\u5408\u610F\u6216\u73B0\u91D1\u4EA4\u4ED8\u3002"),
      ...preview.summary.map((s) => h7("p", { key: s.currency }, s.currency + " \u6536\u5165 " + s.inflow + " \xB7 \u652F\u51FA " + s.outflow + " \xB7 \u65B9\u5411\u5F85\u6838 " + s.unknown)),
      preview.changed && h7("p", null, "\u6765\u6E90\u5DF2\u4FEE\u8BA2\uFF0C\u672A\u9010\u884C\u590D\u6838\u7684\u8BB0\u5F55\u53EA\u8FDB\u5F85\u6838\u3002"),
      h7("table", null, h7("tbody", null, preview.rows.map(bankRow))),
      button9("\u786E\u8BA4\u5BFC\u5165", () => submit())
    )
  );
}
function RegisteredItemsSection({ invoice, items, active, mark, propose, call: call3, caseId, refresh, set, button: button9 }) {
  return h7(import_react8.default.Fragment, null, h7("h2", null, "\u5DF2\u767B\u8BB0\u8BB0\u5F55"), ...items.map((row2) => h7(
    "article",
    { key: row2.id },
    invoice ? h7("p", null, row2.number + " \xB7 " + centsText(row2.amount_cents) + " \xB7 \u4F59\u989D " + centsText(row2.balanceCents) + " \xB7 " + (row2.document ? row2.document.docID + " \u7248\u672C " + row2.document.revision + " \u7B2C " + (row2.document.idx + 1) + " \u5F20" : "\u5185\u90E8\u8D26\u5355")) : h7(
      import_react8.default.Fragment,
      null,
      h7("p", null, row2.account + " \xB7 " + row2.value_date + " \xB7 " + centsText(row2.amount_cents) + " \xB7 " + (row2.status === "imported" ? "\u5DF2\u5BFC\u5165" : "\u5F85\u6838")),
      button9(row2.source_id + " \xB7 " + row2.sheet + " \u7B2C " + row2.row + " \u884C", () => mark(active === row2.id ? null : row2.id)),
      active === row2.id && h7("pre", null, row2.source_revision + "\n" + JSON.stringify(JSON.parse(row2.raw_json), null, 2)),
      row2.status === "imported" && row2.remainingCents !== "0" && h7(
        import_react8.default.Fragment,
        null,
        row2.direction === "inflow" && button9("\u751F\u6210\u6838\u9500\u63D0\u6848", () => propose(row2)),
        ...Object.entries(row2.direction === "inflow" ? { income: "\u6536\u5165", collection: "\u4EE3\u6536" } : { expense: "\u652F\u51FA", disbursement: "\u4EE3\u4ED8" }).map(([kind, label]) => button9("\u767B\u8BB0\u5269\u4F59\u4E3A" + label, async () => {
          await call3("bank/apply", { txnId: row2.id, expectedRevision: row2.revision, kind, amountCents: row2.remainingCents, confirm: true, operationId: key() });
          await refresh(caseId);
          set(null);
        }))
      )
    )
  )));
}
function Workbench({ invoice, style: style2, call: call3 }) {
  const [cases, load] = useState9([]), [caseId, choose] = useState9(""), [preview, show] = useState9(null), [file, pick] = useState9(null);
  const [fixes, fix] = useState9({}), [items, list] = useState9([]), [proposal, set] = useState9(null), [amounts, allocate] = useState9({});
  const [busy, lock] = useState9(false), [message, tell] = useState9(""), [active, mark] = useState9(null);
  const [options2, configure] = useState9({ skip: 0, tail: 0, delimiter: ",", decimal: ".", perspective: "statement" }), [mapping, map] = useState9("{}"), [directions, define] = useState9("{}"), pending = useRef5("");
  const run = async (task) => {
    tell("");
    lock(true);
    try {
      await task();
    } catch (e) {
      tell(e.message);
    } finally {
      lock(false);
    }
  };
  const button9 = (label, action, disabled = false) => h7("button", { type: "button", disabled: disabled || busy, onClick: () => run(action) }, label);
  useEffect9(() => {
    run(async () => load((await call3("finance/setup")).cases));
  }, []);
  const refresh = async (id) => {
    if (id) list((await call3((invoice ? "invoices" : "bank/txns") + "?caseId=" + encodeURIComponent(id))).items);
  };
  const discard = async () => {
    const id = pending.current || preview?.previewId;
    pending.current = "";
    show(null);
    fix({});
    if (id) await call3("finance/import/cancel", { previewId: id });
  };
  const inspect = async () => {
    if (preview) await discard();
    const requestId = key();
    pending.current = requestId;
    try {
      if (file.size > (invoice ? 20 : 50) * 1024 * 1024) throw Error("\u6587\u4EF6\u8FC7\u5927");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      if (pending.current !== requestId) return;
      const res = await call3(invoice ? "invoices/preview" : "bank/import/preview", { caseId, filename: file.name, base64: btoa(text), requestId, ...!invoice ? { options: { ...options2, columns: JSON.parse(mapping), directions: JSON.parse(directions) } } : {} });
      if (pending.current === requestId) {
        show(res);
        fix({});
        mark(null);
      }
    } finally {
      pending.current = "";
    }
  };
  const submit = async (index) => {
    const res = await call3(invoice ? "invoices/confirm" : "bank/import/confirm", { caseId, previewId: preview.previewId, revision: preview.revision, confirm: true, index, corrections: Object.values(fixes) });
    if (!invoice || preview.drafts.length === 1) show(null);
    tell(invoice ? (res.created ? "\u5DF2\u767B\u8BB0 " : "\u5DF2\u767B\u8BB0\u8FC7 ") + res.invoice.number + "\uFF0C\u672A\u67E5\u9A8C\u7A0E\u52A1\u6216\u7B7E\u7AE0\u72B6\u6001" : "\u65B0\u589E " + res.inserted + " \u6761\uFF0C\u91CD\u590D " + res.duplicate + " \u6761\uFF0C\u5F85\u6838 " + res.needs_review + " \u6761");
    await refresh(caseId);
  };
  const propose = async (row2) => {
    set({ ...await call3("bank/writeoff/propose", { txnId: row2.id }), txnId: row2.id, operationId: key() });
    allocate({});
  };
  const writeoff = async () => {
    const res = await call3("bank/writeoff/confirm", { txnId: proposal.txnId, expectedRevision: proposal.expectedRevision, allocations: proposal.candidates.filter((c) => amounts[c.id]).map((c) => ({ proposalId: c.id, expectedRevision: c.expectedRevision, amountCents: amounts[c.id] })), operationId: proposal.operationId, confirm: true });
    tell("\u6838\u9500\u540E\u5404\u5355\u4F59\u989D\uFF08\u5206\uFF09 " + res.bills.map((b) => b.balanceCents).join("\u3001"));
    set(null);
    await refresh(caseId);
  };
  return h7(
    "div",
    { className: "jc-calc" },
    h7("style", null, style2),
    h7("h1", null, invoice ? "\u53D1\u7968\u89E3\u6790" : "\u6D41\u6C34\u5BFC\u5165"),
    h7("label", null, "\u6240\u5C5E\u6848\u4EF6", h7("select", { value: caseId, disabled: busy || !!preview, onChange: (e) => {
      const id = e.target.value;
      choose(id);
      set(null);
      list([]);
      mark(null);
      run(() => refresh(id));
    } }, h7("option", { value: "" }, "\u8BF7\u9009\u62E9"), ...cases.map((c) => h7("option", { key: c.id, value: c.id }, c.title)))),
    h7("label", null, "\u9009\u62E9\u672C\u673A\u6587\u4EF6", h7("input", { type: "file", disabled: busy || !!preview, accept: invoice ? ".xml,.ofd,.pdf" : ".csv,.xlsx,.xls", onChange: (e) => pick(e.target.files[0]) })),
    !invoice && h7(
      "details",
      null,
      h7("summary", null, "\u65B9\u5411\u3001\u683C\u5F0F\u548C\u5217\u6620\u5C04"),
      h7("label", null, "\u8D26\u6237\u89C6\u89D2", h7("select", { value: options2.perspective, onChange: (e) => configure({ ...options2, perspective: e.target.value }) }, h7("option", { value: "statement" }, "\u94F6\u884C\u5BF9\u8D26\u5355\uFF08\u8D37\u4E3A\u6536\u5165\uFF09"), h7("option", { value: "ledger" }, "\u4F01\u4E1A\u5B58\u6B3E\u8D26\uFF08\u501F\u4E3A\u6536\u5165\uFF09"))),
      h7("label", null, h7("input", { type: "checkbox", checked: !!options2.signed, onChange: (e) => configure({ ...options2, signed: e.target.checked }) }), "\u65E0\u65B9\u5411\u5217\u65F6\u6B63\u6570\u4E3A\u6536\u5165"),
      ...["skip", "tail", "decimal", "delimiter"].map((k, i) => input2(["\u8DF3\u8FC7\u5F00\u5934\u884C\u6570", "\u5FFD\u7565\u672B\u5C3E\u884C\u6570", "\u5C0F\u6570\u70B9", "\u5206\u9694\u7B26"][i], options2[k], (v) => configure({ ...options2, [k]: i < 2 ? Number(v) : v }), i < 2 ? "number" : "text")),
      input2('\u5217\u540D\u6620\u5C04\uFF0C\u4F8B\u5982 {"amount":"\u53D1\u751F\u91D1\u989D"}', mapping, map),
      input2('\u65B9\u5411\u6620\u5C04\uFF0C\u4F8B\u5982 {"\u6536":"inflow"}', directions, define)
    ),
    button9("\u89E3\u6790\u9884\u89C8", inspect, !caseId || !file || !!preview),
    (preview || busy) && h7("button", { type: "button", onClick: () => discard().catch((e) => tell(e.message)) }, "\u653E\u5F03\u9884\u89C8"),
    h7("p", { role: "status" }, message),
    preview && h7(PreviewSection, { invoice, preview, fixes, fix, submit, button: button9 }),
    proposal && h7("section", null, h7("h2", null, "\u6838\u9500\u5019\u9009 \xB7 " + proposal.source.sheet + " \u7B2C " + proposal.source.row + " \u884C"), h7("p", null, "\u4EC5\u4F5C\u672C\u5730\u767B\u8BB0\uFF0C\u4E0D\u53D1\u8D77\u8F6C\u8D26\u3002\u5206\u914D\u4E0A\u9650 " + centsText(proposal.remainingCents)), ...proposal.candidates.map((c) => h7("div", { key: c.id }, input2(c.number + " \xB7 \u4F59\u989D " + centsText(c.balanceCents) + " \xB7 " + (c.reasons.join("\u3001") || "\u540C\u6848\u624B\u5DE5\u5206\u914D") + "\uFF0C\u672C\u6B21\u5206\u914D\uFF08\u5206\uFF09", amounts[c.id] || "", (v) => allocate({ ...amounts, [c.id]: v })), button9("\u9A73\u56DE", async () => {
      await call3("bank/writeoff/confirm", { txnId: proposal.txnId, decision: "reject", proposalId: c.id });
      set({ ...proposal, candidates: proposal.candidates.filter((r) => r.id !== c.id) });
    }))), button9("\u786E\u8BA4\u6838\u9500\u5206\u914D", writeoff)),
    h7(RegisteredItemsSection, { invoice, items, active, mark, propose, call: call3, caseId, refresh, set, button: button9 })
  );
}
function BankImportPanel(props) {
  return h7(Workbench, props);
}
function InvoicePreviewPanel(props) {
  return h7(Workbench, { ...props, invoice: true });
}

// plugins/dsh-engine/legal/client/calc/finance-panels.js
var import_react9 = __toESM(require("react"), 1);
var h8 = import_react9.default.createElement;
var { useState: useState10, useEffect: useEffect10 } = import_react9.default;
var button4 = (text, action, disabled, props = {}) => h8("button", { type: "button", onClick: action, disabled, ...props }, text);
var financeRow = (...children) => h8("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "end", gap: 10, marginBlock: 12 } }, ...children);
var localDate = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE");
function saveFinanceFile(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes]));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1e3);
}
function useFinance(call3, css, initial) {
  const [setup, load] = useState10({ cases: [], fees: [], stages: [], pools: [], templates: [] });
  const [state, set] = useState10(initial), [error, report] = useState10(""), [busy, lock] = useState10(false);
  const change = (key2, v) => set((s) => ({ ...s, [key2]: v }));
  const run = async (task) => {
    report("");
    lock(true);
    try {
      await task();
    } catch (e) {
      report(e.message);
    } finally {
      lock(false);
    }
  };
  const refresh = async () => load(await call3("finance/setup"));
  useEffect10(() => {
    run(refresh);
  }, []);
  const field6 = (key2, label, type = "text") => h8("label", null, label, h8(type === "textarea" ? "textarea" : "input", { type, value: state[key2] ?? "", onChange: (e) => change(key2, e.target.value) }));
  const select2 = (key2, label, items) => h8("label", null, label, h8("select", { value: state[key2] || "", onChange: (e) => change(key2, e.target.value) }, h8("option", { value: "" }, "\u8BF7\u9009\u62E9"), ...items.map((it) => h8("option", { key: it.id, value: it.id }, it.name || it.title || it.id))));
  const act = (title, fn, disabled = false) => button4(title, () => run(fn), busy || disabled);
  const page = (title, ...children) => h8("main", { className: "jc-calc", "aria-label": title }, h8("style", null, css), h8("h1", null, title), error && h8("p", { role: "alert" }, error), ...children);
  return { setup, field: field6, select: select2, act, page, state, set, change, refresh, run };
}
function DunningPanel({ call: call3, css }) {
  const { setup, field: field6, select: select2, act, page, state: s, set, change, refresh, run } = useFinance(call3, css, { at: localDate(), date: localDate(), period: "7", sequence: "1", charge_cents: "0" });
  const [result, display2] = useState10(null), [preview, show] = useState10(null);
  const ledger = setup.fees.find((i) => i.id === s.ledgerId), stage = setup.stages.find((i) => i.id === s.stageId), base2 = { caseId: ledger?.case_id, ledgerId: s.ledgerId };
  const read = async () => display2(await call3("dunning/status?" + new URLSearchParams({ ...base2, at: s.at })));
  useEffect10(() => {
    display2(null);
    show(null);
    if (ledger) run(read);
  }, [s.ledgerId, s.at]);
  const edit = (row2) => set((p) => ({ ...p, editing: row2.id, version: row2.revision, name: row2.name, period: row2.period, sequence: row2.sequence, charge_cents: row2.charge_cents, template: row2.template, templateId: row2.templateId, triggersDefault: row2.triggersDefault }));
  const save = async () => {
    await call3("dunning/stages", { name: s.name, id: s.editing, expectedRevision: s.version, sequence: Number(s.sequence), period: Number(s.period), template: s.template, templateId: s.templateId, charge_cents: s.charge_cents, triggersDefault: s.triggersDefault });
    change("editing", void 0);
    await refresh();
  };
  const register = async (row2, channel) => {
    await call3("dunning/events", { ...base2, operationId: row2.operations[0]?.id || row2.id, channel, draftId: row2.id, revision: row2.revision, sentDate: s.date, jobId: s.jobId, confirm: true });
    await read();
  };
  const review = async (ev, kind) => {
    await call3("dunning/review", { ...base2, operationId: ev.operationId, kind, date: s.date, basis: s.basis, confirm: true });
    await read();
  };
  const status2 = result?.status;
  return page(
    "\u5206\u7EA7\u50AC\u544A",
    h8("p", null, "\u4EC5\u4F9D\u636E\u8D39\u7528\u8BB0\u5F55\u62DF\u7A3F\u3002\u503A\u6743\u4F59\u989D\u3001\u671F\u95F4\u4F9D\u636E\u548C\u8FDD\u7EA6\u8BA4\u5B9A\u5747\u5F85\u6838\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u5BC4\u9001\u6216\u5165\u8D26\u3002"),
    setup.manager && h8(
      "details",
      null,
      h8("summary", null, "\u9636\u6BB5\u8BBE\u7F6E"),
      financeRow(field6("name", "\u9636\u6BB5\u540D\u79F0"), field6("sequence", "\u5E8F\u53F7", "number"), field6("period", "\u671F\u95F4\u5929\u6570", "number"), field6("charge_cents", "\u5EFA\u8BAE\u8D39\u7528\uFF08\u5206\uFF09")),
      financeRow(
        field6("template", "\u6587\u7A3F\u6B63\u6587\uFF08\u53EF\u7528 {{name}}\u3001{{amount}}\u3001{{period}}\uFF09", "textarea"),
        field6("templateId", "\u6587\u4E66\u6A21\u677F ID\uFF08\u4F18\u5148\uFF0C\u53EF\u9009\uFF09"),
        h8("label", null, h8("input", { type: "checkbox", checked: !!s.triggersDefault, onChange: (e) => change("triggersDefault", e.target.checked) }), "\u63D0\u51FA\u8D77\u606F\u590D\u6838"),
        act(s.editing ? "\u4FDD\u5B58\u65B0\u7248\u672C" : "\u65B0\u589E\u9636\u6BB5", save),
        s.editing && button4("\u53D6\u6D88\u7F16\u8F91", () => change("editing", void 0))
      ),
      ...setup.stages.map((item) => h8("div", { key: item.id }, financeRow(item.sequence + " \xB7 " + item.name + " v" + item.revision, item.enabled ? "\u542F\u7528" : "\u505C\u7528", button4("\u7F16\u8F91", () => edit(item)), act(item.enabled ? "\u505C\u7528" : "\u6062\u590D", async () => {
        await call3("dunning/stages", { ...item, expectedRevision: item.revision, enabled: !item.enabled });
        await refresh();
      }))))
    ),
    financeRow(select2("ledgerId", "\u6765\u6E90\u8D39\u7528", setup.fees.map((f) => ({ ...f, name: (setup.cases.find((c) => c.id === f.case_id)?.title || f.case_id) + " / " + f.name }))), field6("at", "\u590D\u7B97\u622A\u6B62\u65E5", "date"), act("\u590D\u7B97", read, !ledger)),
    status2 && h8("p", { role: "status" }, "\u6700\u8FD1\u53D1\u51FA " + (status2.lastStage?.name || "\u65E0") + " \xB7 " + (status2.lastStageOverdue ? "\u8D85\u8FC7\u8BBE\u7F6E\u671F\u95F4" : "\u672A\u8D85\u8BBE\u7F6E\u671F\u95F4") + " \xB7 \u4E0B\u4E00\u9636\u6BB5 " + (status2.nextStage?.name || "\u65E0") + " \xB7 \u503A\u6743\u4F59\u989D " + status2.claimBalance),
    financeRow(select2("stageId", "\u62DF\u7A3F\u9636\u6BB5", setup.stages.filter((i) => i.enabled)), act("\u751F\u6210 DOCX \u8349\u7A3F", async () => {
      const r = await call3("dunning/draft", { ...base2, stageId: stage.id, stageRevision: stage.revision });
      show(r.draft.content);
      await read();
    }, !stage || !ledger)),
    preview && h8("pre", { style: { whiteSpace: "pre-wrap" } }, preview),
    financeRow(field6("date", "\u7EB8\u4EF6\u53D1\u51FA\u6216\u590D\u6838\u65E5\u671F", "date"), field6("jobId", "\u5DF2\u786E\u8BA4\u53D1\u4FE1\u4EFB\u52A1 ID"), field6("basis", "\u7B7E\u6536\u6216\u590D\u6838\u4F9D\u636E")),
    ...(result?.drafts || []).map((d) => h8("section", { key: d.id }, financeRow(d.stage.name, d.document_id + " r" + d.revision, d.operations[0]?.state || "\u8349\u7A3F", act("\u4E0B\u8F7D\u8BE5\u7248\u672C", async () => {
      const f = await call3("dunning/original?" + new URLSearchParams({ ...base2, draftId: d.id }));
      saveFinanceFile(d.stage.name + "-r" + d.revision + ".docx", Uint8Array.from(atob(f.contentBase64), (c) => c.charCodeAt(0)));
    }), !d.operations.length && act("\u786E\u8BA4\u7EB8\u4EF6\u5DF2\u53D1\u51FA", () => register(d, "paper")), d.operations[0]?.state !== "sent" && act("\u6838\u5BF9\u53D1\u4FE1\u8BB0\u5F55", () => register(d, "mail"), !s.jobId)))),
    h8("h2", null, "\u53D1\u51FA\u4E0E\u590D\u6838\u5386\u53F2"),
    ...(status2?.sentStages || []).map((e) => h8(
      "section",
      { key: e.id },
      financeRow(e.sentDate, e.name, e.channel, "\u8BBE\u7F6E\u5230\u671F\u65E5 " + e.dueDate, "\u5EFA\u8BAE\u8D39\u7528 " + e.charge_cents + " \u5206", "\u6CD5\u5F8B\u6548\u679C UNKNOWN"),
      financeRow(...["receipt", "charge", "interest"].filter((k) => k === "receipt" || (k === "charge" ? e.charge : e.triggersDefault)).map((k) => {
        const note = e.reviews.find((n) => n.kind === k), label = { receipt: "\u7B7E\u6536", charge: "\u8D39\u7528\u5EFA\u8BAE", interest: "\u8D77\u606F\u5EFA\u8BAE" }[k];
        return note ? h8("span", { key: k }, label + " \xB7 " + note.recorded_on + " \xB7 " + note.basis) : act("\u767B\u8BB0" + label, () => review(e, k), !s.basis);
      }))
    ))
  );
}
function InvoiceListSection({ call: call3, setup, field: field6, select: select2, act, s, change, result, filter, list, run }) {
  const status2 = async (row2, st) => {
    await call3("invoices/state", { id: row2.id, status: st, reason: s.reason, paidOn: s.paidOn, expectedRevision: row2.revision });
    await list();
  };
  const download2 = async (row2) => {
    const f = await call3("invoices/original?id=" + row2.id);
    saveFinanceFile(f.filename, Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)));
  };
  return h8(
    import_react9.default.Fragment,
    null,
    h8("h2", null, "\u8D26\u5355\u68C0\u7D22\u4E0E\u6C47\u603B"),
    financeRow(select2("filterCase", "\u7B5B\u9009\u6848\u4EF6", setup.cases), field6("q", "\u6848\u53F7\u3001\u540D\u79F0\u6216\u7968\u53F7"), select2("status", "\u72B6\u6001", ["issued", "paid", "void"].map((id, i) => ({ id, name: ["\u5DF2\u51FA\u8D26", "\u5DF2\u4ED8\u6B3E", "\u5DF2\u4F5C\u5E9F"][i] }))), field6("from", "\u8D77\u59CB\u65E5", "date"), field6("to", "\u622A\u6B62\u65E5", "date"), act("\u67E5\u8BE2\u8D26\u5355", () => list()), act("\u5BFC\u51FA\u7B5B\u9009\u7ED3\u679C", async () => saveFinanceFile("\u5185\u90E8\u8D26\u5355.json", JSON.stringify(await call3("invoices/export?" + filter()), null, 2)))),
    result && financeRow(result.count + " \u7B14 \xB7 \u6709\u6548\u91D1\u989D " + result.total_cents + " \u5206", ...Object.entries(result.summary).map(([k, x]) => k + " " + x.count + " \u7B14 " + x.amount_cents + " \u5206"), act("\u4E0A\u4E00\u9875", () => list(result.offset - 30), !result.offset), act("\u4E0B\u4E00\u9875", () => list(result.offset + 30), result.offset + 30 >= result.count)),
    financeRow(field6("reason", "\u4ED8\u6B3E\u6216\u4F5C\u5E9F\u4F9D\u636E"), field6("paidOn", "\u5B9E\u6536\u65E5\u671F", "date"), field6("taxNo", "\u7A0E\u7968\u539F\u4EF6\u53F7\u7801\uFF0820 \u4F4D\uFF09")),
    ...(result?.items || []).map((row2) => h8(
      "article",
      { key: row2.id },
      financeRow(
        h8("strong", null, row2.number),
        row2.case_title,
        row2.case_no,
        row2.issued_on,
        row2.amount_cents + " \u5206",
        row2.status,
        row2.change?.reason,
        row2.status === "issued" && act("\u767B\u8BB0\u5DF2\u4ED8\u6B3E", () => status2(row2, "paid"), !s.reason),
        row2.status === "issued" && act("\u4F5C\u5E9F\u4FDD\u53F7", () => status2(row2, "void"), !s.reason),
        row2.tax ? act("\u4E0B\u8F7D\u7A0E\u7968 " + row2.tax.tax_no, () => download2(row2)) : row2.status !== "void" && h8("label", null, "\u5BFC\u5165\u7A0E\u7968\u539F\u4EF6 ", h8("input", {
          type: "file",
          disabled: !/^\d{20}$/.test(s.taxNo || ""),
          onChange: (e) => {
            const file = e.target.files[0];
            if (file) run(async () => {
              const bytes = new Uint8Array(await file.arrayBuffer());
              let raw = "";
              for (let i = 0; i < bytes.length; i += 32768) raw += String.fromCharCode(...bytes.subarray(i, i + 32768));
              await call3("invoices/tax", { id: row2.id, taxNo: s.taxNo, filename: file.name, base64: btoa(raw), expectedRevision: row2.revision });
              change("taxNo", "");
              await list();
            });
          }
        }))
      ),
      ...row2.positions.map((p, i) => h8("p", { key: i }, p.name + " v" + p.revision + " \xB7 " + p.unit_cents + " \u5206 \xD7 " + p.numerator + "/" + p.denominator + " \xB7 " + p.tax_note))
    ))
  );
}
function InvoicePanel({ call: call3, css }) {
  const { setup, field: field6, select: select2, act, page, state: s, set, change, refresh, run } = useFinance(call3, css, { pattern: "J-yyyymm-nnnn", issuedOn: localDate(), paidOn: localDate(), numerator: "1", denominator: "1", startIndex: "1" });
  const [preview, show] = useState10(null), [result, display2] = useState10(null), [positions, cart] = useState10([]), [operation, renew] = useState10(() => crypto.randomUUID());
  const pool = setup.pools.find((p) => p.id === s.poolId), template = setup.templates.find((t2) => t2.id === s.templateId);
  const filter = () => new URLSearchParams({ q: s.q || "", status: s.status || "", from: s.from || "", to: s.to || "", caseId: s.filterCase || "" });
  const list = async (offset = 0) => display2({ ...await call3("invoices?" + filter() + "&offset=" + offset), offset });
  useEffect10(() => {
    run(list);
  }, []);
  const grant = async (revoke) => {
    await call3("invoices/grant", { poolId: pool.id, principal: s.principal, revoke });
    await refresh();
  };
  const issue = async () => {
    await call3("invoices/next", { caseId: s.caseId, poolId: pool.id, poolRevision: pool.revision, positions, operationId: operation, issuedOn: s.issuedOn, confirm: true });
    renew(crypto.randomUUID());
    cart([]);
    show(null);
    await refresh();
    await list();
  };
  return page(
    "\u5185\u90E8\u8D26\u5355",
    h8("p", null, "\u5185\u90E8\u53D6\u53F7\u4E0D\u4EE3\u8868\u5F00\u5177\u7A0E\u52A1\u53D1\u7968\u3002\u767B\u8BB0\u4ED8\u6B3E\u4EE5\u5B9E\u9645\u56DE\u5355\u4E3A\u51C6\uFF0C\u7A0E\u7968\u4EC5\u652F\u6301\u6309\u539F\u4EF6\u5BFC\u5165\u3002"),
    setup.manager && h8(
      "details",
      null,
      h8("summary", null, "\u7F16\u53F7\u6C60\u548C\u6536\u8D39\u9879\u76EE"),
      financeRow(field6("poolName", "\u6C60\u540D\u79F0"), field6("pattern", "\u7F16\u53F7\u89C4\u5219"), field6("startIndex", "\u8D77\u59CB\u5E8F\u53F7", "number"), act("\u9884\u89C8\u89C4\u5219", async () => show(await call3("invoices/preview?" + new URLSearchParams({ pattern: s.pattern, startIndex: s.startIndex, issuedOn: s.issuedOn, poolId: s.editPool || "" })))), act(s.editPool ? "\u4FDD\u5B58\u7F16\u53F7\u89C4\u5219" : "\u65B0\u5EFA\u7F16\u53F7\u6C60", async () => {
        const r = await call3("invoices/pools", { name: s.poolName, pattern: s.pattern, startIndex: Number(s.startIndex), id: s.editPool, expectedRevision: s.poolVersion });
        set({ ...s, poolId: r.pool.id, editPool: void 0 });
        await refresh();
      }), s.editPool && button4("\u53D6\u6D88\u7F16\u8F91\u7F16\u53F7\u89C4\u5219", () => change("editPool", void 0))),
      h8("small", null, "yyyy \u5E74 \xB7 mm \u6708 \xB7 dd \u65E5 \xB7 nnn \u8D77\u8FDE\u7EED\u5E8F\u53F7 \xB7 r \u968F\u673A\u6570\u5B57 \xB7 c \u968F\u673A\u5B57\u6BCD"),
      financeRow(field6("itemName", "\u6536\u8D39\u9879\u76EE"), field6("unit", "\u5355\u4EF7\uFF08\u5206\uFF09"), field6("taxNote", "\u7A0E\u7387\u8BF4\u660E"), act(s.editTemplate ? "\u66F4\u65B0\u6536\u8D39\u9879\u76EE" : "\u65B0\u589E\u6536\u8D39\u9879\u76EE", async () => {
        const r = await call3("invoices/templates", { name: s.itemName, unit_cents: s.unit, taxNote: s.taxNote, id: s.editTemplate, expectedRevision: s.itemVersion });
        set({ ...s, templateId: r.template.id, editTemplate: void 0 });
        await refresh();
      }), s.editTemplate && button4("\u53D6\u6D88\u7F16\u8F91\u9879\u76EE", () => change("editTemplate", void 0)))
    ),
    financeRow(select2("poolId", "\u7F16\u53F7\u6C60", setup.pools), field6("issuedOn", "\u5F00\u5355\u65E5", "date"), act("\u9884\u89C8\u4E0B\u4E00\u6279\u7F16\u53F7", async () => show(await call3("invoices/preview?" + new URLSearchParams({ poolId: pool.id, issuedOn: s.issuedOn }))), !pool)),
    preview && h8("p", { role: "status" }, "\u793A\u4F8B\uFF08\u4E0D\u5360\u53F7\uFF09 " + preview.examples.join(" \xB7 ")),
    pool && setup.manager && financeRow(button4("\u7F16\u8F91\u89C4\u5219", () => set({ ...s, editPool: pool.id, poolVersion: pool.revision, poolName: pool.name, pattern: pool.pattern })), "\u5DF2\u6388\u6743 " + pool.grants.join("\u3001"), field6("principal", "\u6210\u5458 ID"), act("\u6388\u6743\u53D6\u53F7", () => grant(false)), act("\u64A4\u9500\u6388\u6743", () => grant(true))),
    financeRow(select2("caseId", "\u5173\u8054\u6848\u4EF6", setup.cases), select2("templateId", "\u6536\u8D39\u6A21\u677F", setup.templates), template && setup.manager && button4("\u7F16\u8F91\u9879\u76EE", () => set({ ...s, editTemplate: template.id, itemVersion: template.revision, itemName: template.name, unit: template.unit_cents, taxNote: template.tax_note }))),
    financeRow(field6("numerator", "\u6570\u91CF\u5206\u5B50"), field6("denominator", "\u6570\u91CF\u5206\u6BCD"), button4("\u52A0\u5165\u660E\u7EC6", () => cart([...positions, { templateId: template.id, name: template.name, unit: template.unit_cents, revision: template.revision, numerator: s.numerator, denominator: s.denominator }]), !template)),
    ...positions.map((p, i) => h8("div", { key: i }, financeRow(p.name + " v" + p.revision, p.unit + " \u5206 \xD7 " + p.numerator + "/" + p.denominator, button4("\u79FB\u9664", () => cart(positions.filter((_, n) => n !== i)))))),
    act("\u786E\u8BA4\u51FA\u8D26\u5E76\u53D6\u53F7", issue, !pool || !s.caseId || !positions.length || !pool.grants.includes(setup.principal)),
    h8(InvoiceListSection, { call: call3, setup, field: field6, select: select2, act, s, change, result, filter, list, run })
  );
}

// plugins/dsh-engine/legal/client/calc/calc-client-source.js
var h9 = import_react10.default.createElement;
var { useState: useState11, useEffect: useEffect11, useRef: useRef6 } = import_react10.default;
var API2 = "/v1/dsh/plugin-api/api/juscite-calc/";
var style = `.jc-calc{height:100%;overflow:auto;padding:24px;color:var(--ds-text);background:var(--ds-background);font:inherit}.jc-calc *{box-sizing:border-box}.jc-calc button,.jc-calc input,.jc-calc select,.jc-calc textarea{font:inherit;color:inherit;border:1px solid var(--ds-border);background:var(--ds-panel);border-radius:6px;padding:8px 10px;min-height:36px}.jc-calc button{cursor:pointer}.jc-calc button:disabled{opacity:.5;cursor:default}.jc-calc button:focus-visible,.jc-calc input:focus-visible,.jc-calc textarea:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}.jc-calc .jc-muted{color:var(--ds-text-muted);line-height:1.6}.jc-calc .jc-layout{display:grid;grid-template-columns:200px minmax(0,1fr);gap:28px;margin-top:22px}.jc-calc .jc-groups{display:flex;flex-direction:column;gap:5px}.jc-calc .jc-groups button{text-align:left;border-color:transparent;background:transparent}.jc-calc button[aria-pressed=true],.jc-calc button[aria-selected=true]{color:var(--ds-accent);background:var(--ds-accent-soft);border-color:var(--ds-accent)}.jc-calc .jc-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px 18px}.jc-calc label{display:flex;flex-direction:column;gap:7px;line-height:1.5}.jc-calc .jc-wide{grid-column:1/-1}.jc-calc .jc-actions{display:flex;gap:9px;flex-wrap:wrap;align-items:center}.jc-calc .jc-primary{background:var(--ds-accent);color:var(--ds-accent-foreground);border-color:var(--ds-accent)}.jc-calc .jc-result{border-top:2px solid var(--ds-accent);margin-top:24px;padding-top:20px}.jc-calc .jc-values{display:flex;gap:28px;flex-wrap:wrap;font-variant-numeric:tabular-nums}.jc-calc .jc-values b{display:block;font-size:24px;line-height:1.5;font-weight:550}.jc-calc table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}.jc-calc td,.jc-calc th{text-align:left;vertical-align:top;border-bottom:1px solid var(--ds-border);padding:10px 8px;line-height:1.6}.jc-calc th{font-weight:500;color:var(--ds-text-muted)}.jc-calc .jc-rate{display:flex;gap:22px;align-items:center;flex-wrap:wrap;padding:14px 0;border-bottom:1px solid var(--ds-border)}.jc-calc .jc-alert{color:var(--ds-danger);padding:12px 0;white-space:pre-wrap}.jc-calc .jc-law{white-space:pre-wrap;max-height:360px;overflow:auto;padding:16px;border:1px solid var(--ds-border);border-radius:6px}.jc-calc h1{font-size:24px;font-weight:550;margin:0}.jc-calc h2{font-size:18px;font-weight:550}.jc-calc a{color:var(--ds-accent)}@media(max-width:850px){.jc-calc{padding:16px}.jc-calc .jc-layout{grid-template-columns:1fr;gap:18px}.jc-calc .jc-groups{flex-direction:row;overflow-x:auto}.jc-calc .jc-groups button{white-space:nowrap}.jc-calc .jc-fields{grid-template-columns:1fr}}`;
var financeStyle = `.jc-calc .jc-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px;padding:22px 0;border-block:1px solid var(--ds-border);margin:20px 0}.jc-calc .jc-metrics strong{display:block;font-size:28px;font-weight:550;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;margin:7px 0}.jc-calc .jc-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:26px}.jc-calc figure{margin:20px 0}.jc-calc .jc-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0}.jc-calc .jc-form{padding:20px;border:1px solid var(--ds-border);border-radius:8px;margin:20px 0}.jc-calc .jc-chart{width:100%;height:auto;max-height:270px;overflow:visible}.jc-calc progress{accent-color:var(--ds-accent);width:100%;height:10px}@media(max-width:1000px){.jc-calc .jc-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.jc-calc .jc-charts{grid-template-columns:1fr}}@media(max-width:520px){.jc-calc .jc-metrics{grid-template-columns:1fr}}`;
var labels3 = {
  principal_plus_interest_yuan: "\u672C\u606F\u5408\u8BA1\uFF08\u5143\uFF09",
  before_uplift_yuan: "\u4E0A\u6D6E\u524D\u8D39\u7528\uFF08\u5143\uFF09",
  pension_uncapped_monthly_yuan: "\u629A\u6064\u91D1\u6708\u5408\u8BA1\uFF08\u9650\u989D\u524D\uFF0C\u5143\uFF09",
  pension_maximum_monthly_yuan: "\u629A\u6064\u91D1\u6708\u4E0A\u9650\uFF08\u5143\uFF09",
  simplified_half_yuan: "\u7B80\u6613\u7A0B\u5E8F\u51CF\u534A\uFF08\u5143\uFF09",
  total_yuan: "\u5408\u8BA1\uFF08\u5143\uFF09",
  interest_yuan: "\u5229\u606F\uFF08\u5143\uFF09",
  n_yuan: "\u8865\u507F\u8BD5\u7B97\uFF08\u5143\uFF09",
  plus_one_yuan: "\u4EE3\u901A\u77E5\u91D1\u8BD5\u7B97\uFF08\u5143\uFF09",
  overtime_yuan: "\u52A0\u73ED\u8D39\uFF08\u5143\uFF09",
  due_date: "\u8BD5\u7B97\u65E5\u671F",
  due: "\u5C4A\u6EE1\u65E5\u671F",
  cap_total_yuan: "\u5206\u6BB5\u4E0A\u9650\u5408\u8BA1\uFF08\u5143\uFF09",
  words: "\u4EBA\u6C11\u5E01\u5927\u5199",
  days: "\u65E5\u6570",
  inclusive_days: "\u542B\u9996\u5C3E\u65E5\u6570",
  months: "\u8865\u52A9\u6708\u6570",
  monthly_yuan: "\u6BCF\u6708\u91D1\u989D\uFF08\u5143\uFF09",
  annual_days: "\u5168\u5E74\u5E74\u4F11\u5047\u5929\u6570",
  entitlement_days: "\u6298\u7B97\u5E94\u4F11\u5929\u6570",
  remaining_days: "\u672A\u4F11\u5929\u6570",
  total_300_percent_yuan: "\u542B\u6B63\u5E38\u5DE5\u8D44300%\uFF08\u5143\uFF09",
  extra_200_percent_yuan: "\u53E6\u4ED8200%\u5DEE\u989D\uFF08\u5143\uFF09",
  compensation_yuan: "\u6B8B\u75BE/\u6B7B\u4EA1\u8D54\u507F\u91D1\uFF08\u5143\uFF09",
  compensation_years: "\u8D54\u507F\u5E74\u6570",
  wage_base_yuan: "\u672C\u4EBA\u5DE5\u8D44\u57FA\u6570\uFF08\u5143\uFF09",
  monthly_allowance_trial_yuan: "\u6708\u4F24\u6B8B\u6D25\u8D34\u8BD5\u7B97\uFF08\u5143\uFF09",
  funeral_yuan: "\u4E27\u846C\u8865\u52A9\uFF08\u5143\uFF09",
  lump_sum_yuan: "\u4E00\u6B21\u6027\u5DE5\u4EA1\u8865\u52A9\uFF08\u5143\uFF09",
  first_payment_yuan: "\u9996\u671F\u8FD8\u6B3E\uFF08\u5143\uFF09",
  annual_rate_percent: "\u5E74\u5229\u7387\uFF08%\uFF09",
  local_medical_trial_yuan: "\u5730\u65B9\u533B\u7597\u8865\u52A9\u8BD5\u7B97\uFF08\u5143\uFF09",
  local_employment_trial_yuan: "\u5730\u65B9\u5C31\u4E1A\u8865\u52A9\u8BD5\u7B97\uFF08\u5143\uFF09",
  extra_one_times_yuan: "\u989D\u5916\u4E00\u500D\uFF08\u5143\uFF09",
  full_two_times_yuan: "\u4E24\u500D\u5408\u8BA1\uFF08\u5143\uFF09",
  dependent_living_expenses_yuan: "\u88AB\u6276\u517B\u4EBA\u751F\u6D3B\u8D39\uFF08\u5143\uFF09",
  principal_yuan: "\u672C\u91D1\uFF08\u5143\uFF09",
  amount_yuan: "\u91D1\u989D\uFF08\u5143\uFF09",
  rate_percent: "\u5E74\u5229\u7387\uFF08%\uFF09",
  start_date: "\u8D77\u59CB\u65E5",
  end_date: "\u622A\u6B62\u65E5",
  month: "\u671F\u6B21",
  payment_yuan: "\u672C\u671F\u8FD8\u6B3E\uFF08\u5143\uFF09",
  balance_yuan: "\u4F59\u989D\uFF08\u5143\uFF09",
  claim_yuan: "\u627F\u62C5\u6807\u7684\u989D\uFF08\u5143\uFF09",
  share_yuan: "\u5206\u644A\u8D39\u7528\uFF08\u5143\uFF09",
  name: "\u540D\u79F0",
  label: "\u9879\u76EE",
  expression: "\u8BA1\u7B97\u5F0F",
  tier: "\u65F6\u6BB5",
  hours: "\u5C0F\u65F6",
  multiplier_percent: "\u500D\u7387\uFF08%\uFF09",
  segment_yuan: "\u533A\u6BB5\u91D1\u989D\uFF08\u5143\uFF09",
  loss_yuan: "\u635F\u5931\uFF08\u5143\uFF09",
  compulsory_yuan: "\u4EA4\u5F3A\u9669\u8D54\u4ED8\uFF08\u5143\uFF09",
  excess_by_responsibility_yuan: "\u8D85\u989D\u6309\u8D23\u4EFB\u6BD4\u4F8B\uFF08\u5143\uFF09",
  taxable_segment_yuan: "\u672C\u6863\u7A0E\u57FA\uFF08\u5143\uFF09"
};
var METHOD_TITLES = { "interest.execution": "\u6267\u884C\u5229\u606F\u4E0E\u6E05\u507F\u5206\u914D", "interest.day_count": "\u5206\u6BB5\u8BA1\u606F\u4E0E\u65E5\u6570\u8BA1\u7B97", "lawyer.quote_scenarios": "\u5F8B\u5E08\u8D39\u62A5\u4EF7\u60C5\u666F", "court_fee.divorce": "\u79BB\u5A5A\u6848\u4EF6\u53D7\u7406\u8D39", regular_rate_overtime: "\u6B63\u5E38\u65F6\u85AA\u4E0E\u52A0\u73ED\u5DEE\u989D", "fee_scale.calculate": "\u8D39\u7387\u8868\u8BD5\u7B97", "tool.invoke": "\u5DF2\u88C5\u8BA1\u7B97\u5DE5\u5177", "court_fee.court_fee": "\u8D22\u4EA7\u6848\u4EF6\u53D7\u7406\u8D39", "court_fee.preservation": "\u4FDD\u5168\u7533\u8BF7\u8D39", "court_fee.share": "\u53D7\u7406\u8D39\u4E0E\u4FDD\u5168\u8D39\u5206\u644A", "court_fee.execution": "\u6267\u884C\u7533\u8BF7\u8D39", "court_fee.payment_order": "\u652F\u4ED8\u4EE4\u7533\u8BF7\u8D39", "court_fee.public_notice": "\u516C\u793A\u50AC\u544A\u7533\u8BF7\u8D39", "interest.segmented": "\u6240\u7ED9\u65E5\u671F\u4E0E\u5229\u7387\u5206\u6BB5\u8BA1\u606F", "interest.simple": "\u5177\u540D\u5229\u7387\u5355\u5229", "interest.reference": "\u6309\u5DF2\u6838LPR/\u57FA\u51C6\u8282\u70B9\u5206\u6BB5", "loan.lpr_four_times": "\u5408\u540C\u65E5LPR\u56DB\u500D\u9010\u7B14\u8BD5\u7B97", "personal_injury.compensation": "\u4EBA\u8EAB\u635F\u5BB3\u9879\u76EE\u8BD5\u7B97", "traffic.allocate": "\u4EA4\u5F3A\u9669\u4E0E\u8D85\u989D\u8D23\u4EFB\u5206\u5C42", "civil.penalty": "\u8FDD\u7EA6\u91D1\u8BD5\u7B97", "interest.delay": "\u8FDF\u5EF6\u5C65\u884C\u52A0\u500D\u90E8\u5206\u5229\u606F", "lawyer.contingency_fee": "\u98CE\u9669\u4EE3\u7406\u6536\u8D39\u4E0A\u9650", "lawyer.quote": "\u5177\u540D\u5206\u6BB5\u5F8B\u5E08\u8D39\u62A5\u4EF7", "work_injury.disability": "\u5DE5\u4F24\u4F24\u6B8B\u8865\u52A9\u4E0E\u5730\u65B9\u9879\u76EE", "work_injury.death": "\u5DE5\u4EA1\u8865\u52A9\u53CA\u4F9B\u517B\u4EB2\u5C5E", "work_injury.nursing": "\u751F\u6D3B\u62A4\u7406\u8D39", "work_injury.suspension": "\u505C\u5DE5\u7559\u85AA\u671F\u5DE5\u8D44", "labor.severance": "\u7ECF\u6D4E\u8865\u507FN/N+1/2N", "labor.wage_arrears": "\u6B20\u85AA\u5DEE\u989D", "labor.double_wage": "\u672A\u7B7E\u5408\u540C\u4E8C\u500D\u5DE5\u8D44\u5DEE\u989D", "labor.non_compete": "\u7ADE\u4E1A\u9650\u5236\u8865\u507F\u53C2\u8003", "labor.overtime_parameters": "\u6807\u51C6\u5DE5\u65F6\u52A0\u73ED\u5DE5\u8D44", "labor.special_overtime": "\u5177\u540D\u7279\u6B8A\u5DE5\u65F6\u5468\u671F\u8BD5\u7B97", "labor.piece_rate": "\u8BA1\u4EF6\u989D\u5916\u62A5\u916C", annual_leave: "\u5E74\u4F11\u5047\u6298\u7B97\u4E0E\u672A\u4F11\u62A5\u916C", "period.generic": "\u6240\u9009\u89C4\u5219\u81EA\u7136\u65E5/\u5DE5\u4F5C\u65E5\u671F\u95F4", "period.add_days": "\u7EAF\u65E5\u5386\u52A0\u65E5", "period.add_months": "\u7EAF\u65E5\u5386\u52A0\u6708", "tax.annual": "\u5C45\u6C11\u7EFC\u5408\u6240\u5F97\u5E74\u5EA6\u7A0E\u989D", "loan.repayment": "\u7B49\u989D\u672C\u606F/\u7B49\u989D\u672C\u91D1", "deposit.simple": "\u5B58\u6B3E\u5355\u5229", "sentence.term": "\u5DF2\u6838\u5211\u671F\u4E0E\u6298\u62B5\u65E5\u671F", "date.interval": "\u65E5\u671F\u95F4\u9694", "amount.reading": "\u91D1\u989D\u666E\u901A\u8BFB\u6CD5", "date.difference": "\u65E5\u5386\u65E5\u671F\u5DEE", "amount.words": "\u4EBA\u6C11\u5E01\u91D1\u989D\u5927\u5199" };
var methodTitle = (id) => METHOD_TITLES[id] || id;
var kindName = { income: "\u6536\u5165", expense: "\u652F\u51FA", advance: "\u57AB\u4ED8\u6B3E" };
var sourceName = { manual: "\u624B\u5DE5\u767B\u8BB0", consultation: "\u6CD5\u5F8B\u54A8\u8BE2\u8D39", case: "\u6848\u4EF6\u4EE3\u7406\u8D39", advance: "\u57AB\u4ED8\u6B3E", other: "\u5176\u4ED6\u6765\u6E90" };
var localToday2 = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE");
var button5 = (text, action, disabled, props = {}) => h9("button", { type: "button", onClick: action, disabled, ...props }, text);
var centsOf = (value) => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error("\u91D1\u989D\u8BF7\u586B\u5199\u975E\u8D1F\u6570\uFF0C\u6700\u591A\u4E24\u4F4D\u5C0F\u6570");
  const [w, f = ""] = String(value).split(".");
  return (BigInt(w) * 100n + BigInt(f.padEnd(2, "0"))).toString();
};
var moneyOf = (value) => {
  const a = BigInt(value || 0);
  return `${a / 100n}.${String(a % 100n).padStart(2, "0")}`;
};
var displayValue = (key2, value) => {
  if (key2 === "\u8D39\u7387" && /^\d+\/\d+$/.test(String(value))) {
    const [n, d] = value.split("/").map(BigInt);
    if (d) {
      const p = n * 10000n / d;
      return `${p / 100n}.${String(p % 100n).padStart(2, "0")}%`;
    }
  }
  return String(value);
};
var emptyForm = (fields) => Object.fromEntries(fields.filter((f) => f.type === "boolean").map((f) => [f.key, false]));
var citationMissing = (ref2) => ref2.local_missing || (ref2.local_reference?.id && ref2.local_reference?.paragraphs?.length && ref2.local_path ? null : !ref2.local_document?.code || !ref2.article_codes?.length ? "\u65E7\u5E95\u7A3F\u5C1A\u65E0\u7CBE\u786E\u7248\u672C\u4E0E\u6761\u6587\u5B9A\u4F4D\uFF0C\u8BF7\u91CD\u65B0\u8BD5\u7B97\uFF1B\u539F\u5E95\u7A3F\u4FDD\u6301\u4E0D\u53D8\u3002" : null);
async function call2(path, body) {
  const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path.startsWith("/v1/") ? path : API2 + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  let data;
  try {
    data = JSON.parse(res.body || "{}");
  } catch {
    throw new Error("\u8FD4\u56DE\u5185\u5BB9\u65E0\u6CD5\u8BFB\u53D6\uFF0C\u8BF7\u91CD\u8BD5");
  }
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message || data.message || "\u64CD\u4F5C\u672A\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5");
  return data;
}
function fieldValue(field6, value) {
  if (field6.type === "boolean") return value === true;
  if (field6.key === "repayments" && !value) return [];
  if (value === void 0 || value === "") return void 0;
  if (field6.type === "integer") {
    if (!/^-?\d+$/.test(value)) throw new Error(`${field6.label}\u8BF7\u586B\u5199\u6574\u6570`);
    return Number(value);
  }
  if (field6.type === "json") {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return parsed;
    return parsed.filter((r) => typeof r === "string" ? r !== "" : Object.values(r).some((i) => i !== "" && i !== null && i !== void 0)).map((r) => field6.key === "bands" ? { ...r, up_to_yuan: r.up_to_yuan === void 0 || r.up_to_yuan === "" ? null : r.up_to_yuan } : r);
  }
  return value;
}
function StructuredField({ field: field6, value, onChange, method }) {
  if (["interest.execution", "interest.day_count"].includes(method)) return h9(ExecutionInput, { field: field6, value, onChange });
  if (["lawyer.quote_scenarios", "court_fee.divorce", "regular_rate_overtime"].includes(method)) return h9(ScenarioField, { field: field6, value, onChange });
  const parsed = value ? JSON.parse(value) : void 0;
  if (["holidays", "makeup"].includes(field6.key)) {
    const dates = parsed?.length ? parsed : [""];
    return h9("div", { className: "jc-actions" }, dates.map((d, i) => h9("div", { key: i, className: "jc-actions" }, h9("input", { type: "date", "aria-label": `${field6.label}\u7B2C${i + 1}\u65E5`, value: d, onChange: (e) => onChange(JSON.stringify(dates.map((v, j) => j === i ? e.target.value : v))) }), button5("\u79FB\u9664\u6B64\u65E5", () => onChange(JSON.stringify(dates.filter((_, j) => j !== i))), dates.length === 1))), button5("\u589E\u52A0\u65E5\u671F", () => onChange(JSON.stringify([...dates, ""])), false));
  }
  if (field6.key === "rule") {
    const rule = parsed || { name: "\u8C03\u7528\u65B9\u786E\u8BA4\u89C4\u5219", cat: "\u671F\u95F4", unit: "day", from: "next", skip: true, law: "", desc: "" }, upd2 = (k, n) => onChange(JSON.stringify({ ...rule, [k]: n }));
    return h9("div", { className: "jc-fields" }, h9("label", null, "\u671F\u95F4\u6570\u91CF", h9("input", { type: "number", min: 1, "aria-label": "\u671F\u95F4\u6570\u91CF", value: rule.n ?? "", placeholder: "15", onChange: (e) => upd2("n", e.target.value === "" ? void 0 : Number(e.target.value)) })), h9("label", null, "\u65E5\u6570\u53E3\u5F84", h9("select", { "aria-label": "\u65E5\u6570\u53E3\u5F84", value: rule.unit, onChange: (e) => upd2("unit", e.target.value) }, h9("option", { value: "day" }, "\u81EA\u7136\u65E5"), h9("option", { value: "work_day" }, "\u5DE5\u4F5C\u65E5"))), h9("label", null, "\u8D77\u7B97\u65B9\u5F0F", h9("select", { "aria-label": "\u8D77\u7B97\u65B9\u5F0F", value: rule.from, onChange: (e) => upd2("from", e.target.value) }, h9("option", { value: "next" }, "\u8D77\u7B97\u65E5\u4E0D\u8BA1\u5165\uFF0C\u4ECE\u6B21\u65E5\u8BA1"), h9("option", { value: "same" }, "\u8D77\u7B97\u65E5\u4F5C\u4E3A\u7B2C\u4E00\u65E5"))), h9("label", null, "\u672B\u65E5\u4F11\u5047\u987A\u5EF6", h9("input", { type: "checkbox", "aria-label": "\u672B\u65E5\u4F11\u5047\u987A\u5EF6", checked: rule.skip, onChange: (e) => upd2("skip", e.target.checked), style: { alignSelf: "flex-start", width: 18 } })), h9("label", { className: "jc-wide" }, "\u5DF2\u6838\u671F\u95F4\u89C4\u5219\u4F9D\u636E", h9("input", { "aria-label": "\u5DF2\u6838\u671F\u95F4\u89C4\u5219\u4F9D\u636E", value: rule.law, placeholder: "\u586B\u5199\u5DF2\u6838\u6CD5\u6761\u3001\u88C1\u5B9A\u6216\u7EA6\u5B9A", onChange: (e) => upd2("law", e.target.value) })));
  }
  const defs = field6.key === "segments" ? [["from", "\u8D77\u59CB\u65E5", "date"], ["to", "\u622A\u6B62\u65E5\uFF08\u4E0D\u542B\uFF09", "date"], ["annual_rate_percent", "\u5E74\u5229\u7387\uFF08%\uFF09"], ["rate_source", "\u5229\u7387\u4F9D\u636E"]] : field6.key === "parties" ? [["name", "\u5206\u644A\u65B9\u540D\u79F0"], ["amount_yuan", "\u627F\u62C5\u6807\u7684\u91D1\u989D\uFF08\u5143\uFF09"]] : field6.key === "bands" ? [["up_to_yuan", "\u672C\u6863\u7D2F\u8BA1\u4E0A\u9650\uFF08\u5143\uFF0C\u6700\u540E\u4E00\u6863\u7A7A\u767D\u8868\u793A\u4E0D\u9650\uFF09"], ["rate_percent", "\u8D39\u7387\uFF08%\uFF09"]] : method === "work_injury.death" ? [["relation", "\u4EB2\u5C5E\u5173\u7CFB", "relation"], ["orphan_or_solitary", "\u5DF2\u6838\u5C5E\u4E8E\u5B64\u5BE1/\u5B64\u513F", "boolean"]] : [["age", "\u88AB\u6276\u517B\u4EBA\u5E74\u9F84", "integer"], ["providers", "\u4F9D\u6CD5\u627F\u62C5\u6276\u517B\u4E49\u52A1\u7684\u4EBA\u6570", "integer"]];
  const rows2 = parsed?.length ? parsed : [{}], upd = (i, k, n) => onChange(JSON.stringify(rows2.map((r, j) => j === i ? { ...r, [k]: n } : r)));
  return h9("div", null, rows2.map((row2, i) => h9("div", { key: i, className: "jc-fields", style: { marginBottom: 12 } }, defs.map(([k, l, t2]) => h9("label", { key: k }, `${i + 1} \xB7 ${l}`, t2 === "relation" ? h9("select", { "aria-label": `${field6.label}\u7B2C${i + 1}\u9879${l}`, value: row2[k] || "", onChange: (e) => upd(i, k, e.target.value) }, h9("option", { value: "" }, "\u8BF7\u9009\u62E9"), h9("option", { value: "spouse" }, "\u914D\u5076"), h9("option", { value: "other" }, "\u5176\u4ED6\u4F9B\u517B\u4EB2\u5C5E")) : h9("input", { "aria-label": `${field6.label}\u7B2C${i + 1}\u9879${l}`, type: t2 === "date" ? "date" : t2 === "boolean" ? "checkbox" : t2 === "integer" ? "number" : "text", ...t2 === "boolean" ? { checked: row2[k] === true } : { value: row2[k] ?? "", placeholder: field6.example?.[i]?.[k] ?? field6.example?.[0]?.[k] ?? "" }, onChange: (e) => upd(i, k, t2 === "boolean" ? e.target.checked : t2 === "integer" ? e.target.value === "" ? void 0 : Number(e.target.value) : k === "up_to_yuan" && e.target.value === "" ? null : e.target.value) }))), button5("\u79FB\u9664\u672C\u9879", () => onChange(JSON.stringify(rows2.filter((_, j) => j !== i))), rows2.length === 1))), h9("div", { className: "jc-actions" }, button5("\u589E\u52A0\u4E00\u9879", () => onChange(JSON.stringify([...rows2, {}])), false), button5("\u6E05\u7A7A\u6B64\u9879\u8F93\u5165", () => onChange(""), !parsed?.length)));
}
function CalcResultView({ record, busy, exportRecord, showLaw, copyText }) {
  const value = record.result, scalars = Object.entries(value).filter(([k, v]) => record.method !== "date.interval" && labels3[k] && !(k === "due" && value.due_date === v) && ["string", "number"].includes(typeof v));
  const rows2 = value.breakdown || [];
  return h9(
    "section",
    { className: "jc-result", "aria-label": "\u8BD5\u7B97\u7ED3\u679C" },
    h9("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h9("h2", null, "\u8BD5\u7B97\u7ED3\u679C"), button5("\u5BFC\u51FA XLSX \u5E95\u7A3F", () => exportRecord(record.history_id), busy), button5("\u5BFC\u51FA DOCX \u5E95\u7A3F", () => exportRecord(record.history_id, "docx"), busy)),
    record.method === "interest.execution" && h9(ExecutionSteps, { result: value }),
    value.directory && h9("p", null, "\u76EE\u5F55\u9009\u62E9\uFF08\u4EC5\u4F9B\u6838\u5BF9\uFF09 ", value.directory.cause_path?.map((c) => c.name + " \xB7 " + c.id).join(" / "), " ", value.directory.court?.name, " ", value.directory.court?.id),
    value.toolId && h9("div", null, h9("p", null, value.toolId + " \xB7 \u7248\u672C " + value.version + " \xB7 \u8C03\u7528 " + value.callId + " \xB7 \u7CBE\u5EA6 " + value.precision + " \xB7 \u820D\u5165 " + value.rounding), h9("pre", null, JSON.stringify(value.result, null, 2))),
    value.scale && h9("p", null, value.scale.jurisdiction + " \xB7 " + value.scale.as_of + " \u81F3 " + (value.scale.expires_on || "\u65E0\u5230\u671F\u65E5")),
    value.steps && h9("details", null, h9("summary", null, "\u56FA\u5B9A\u62A5\u4EF7\u5206\u6863"), value.steps.map((s, i) => h9("p", { key: i }, s.segment_yuan + " \u5143 \xB7 " + s.expression + " \xB7 " + s.amount_yuan + " \u5143"))),
    h9("div", { className: "jc-values" }, scalars.map(([k, v]) => h9("div", { key: k }, h9("span", { className: "jc-muted" }, k === "total_yuan" && value.currency ? "\u5408\u8BA1\uFF08" + value.currency + "\uFF09" : labels3[k]), h9("b", null, String(v))))),
    record.method === "work_injury.death" && Array.isArray(value.dependents) && value.dependents.length > 0 && h9(
      "section",
      { "aria-label": "\u4F9B\u517B\u4EB2\u5C5E\u629A\u6064\u91D1" },
      h9("h3", null, "\u4F9B\u517B\u4EB2\u5C5E\u629A\u6064\u91D1\uFF08\u9650\u989D\u524D\uFF09"),
      h9("ol", null, value.dependents.map((person, index) => h9(
        "li",
        { key: index },
        person.relation === "spouse" ? "\u914D\u5076" : "\u5176\u4ED6\u4F9B\u517B\u4EB2\u5C5E",
        " \xB7 ",
        person.percent,
        "% \xB7 ",
        person.monthly_yuan,
        " \u5143/\u6708"
      ))),
      value.pension_allocation_required && h9(
        "p",
        { className: "jc-alert", role: "alert" },
        "\u629A\u6064\u91D1\u6708\u5408\u8BA1\u8D85\u8FC7\u4E0A\u9650\uFF0C\u987B\u4F9D\u6CD5\u5206\u914D\u3002\u4EE5\u4E0A\u5206\u9879\u4E3A\u9650\u989D\u524D\u8BD5\u7B97\u91D1\u989D\u3002"
      )
    ),
    record.method === "date.interval" && h9("div", null, h9("p", null, { forward: "\u6B63\u5411", backward: "\u53CD\u5411", same: "\u540C\u65E5" }[value.direction] + " \xB7 \u76F8\u9694 " + Math.abs(value.days) + " \u5929\uFF0C\u542B " + value.weeks + " \u4E2A\u6574\u5468"), h9("p", null, "\u6309\u8F83\u65E9\u65E5\u671F\u8D77\u7B97\uFF0C\u6EE1 " + value.years + " \u5E74 " + value.remainingMonths + " \u4E2A\u6708\uFF08\u5171 " + value.months + " \u4E2A\u6574\u6708\uFF0C\u7EA6 " + Number(value.yearsApprox.toFixed(3)) + " \u5E74\uFF09"), h9("p", { className: "jc-muted" }, "\u5929\u6570\u4E0D\u662F\u6CD5\u5F8B\u671F\u9650\uFF0C\u671F\u9650\u8BA1\u7B97\u6309\u6CD5\u5B9A\u89C4\u5219\u53E6\u7B97\u3002")),
    value.reading && h9("div", { className: "jc-actions" }, h9("b", null, "\u666E\u901A\u8BFB\u6CD5 \xB7 " + value.reading), copyText("\u666E\u901A\u8BFB\u6CD5", value.reading)),
    value.words && copyText("\u8D22\u52A1\u5927\u5199", value.words),
    value.reading && h9("p", { className: "jc-muted" }, "\u666E\u901A\u8BFB\u6CD5\u4E0D\u662F\u8D22\u52A1\u5927\u5199\uFF0C\u7968\u636E\u8BF7\u7528\u4EBA\u6C11\u5E01\u91D1\u989D\u5927\u5199\u3002"),
    value.refusal && h9("p", { className: "jc-alert" }, value.refusal.text),
    value.basis && typeof value.basis === "string" && h9("p", { className: "jc-muted" }, value.basis),
    rows2.length > 0 && h9("div", { style: { overflowX: "auto", marginTop: 16 } }, h9("table", null, h9("thead", null, h9("tr", null, h9("th", null, "\u6B65\u9AA4"), h9("th", null, "\u8BA1\u7B97\u660E\u7EC6"))), h9("tbody", null, rows2.map((r, i) => h9("tr", { key: i }, h9("td", null, i + 1), h9("td", null, Object.entries(r).filter(([, v]) => ["string", "number"].includes(typeof v)).map(([k, v]) => `${labels3[k] || k}\uFF1A${displayValue(k, v)}`).join("\uFF1B"))))))),
    value.trace && h9("ol", null, value.trace.map((line2, i) => h9("li", { key: i }, line2))),
    h9("h2", null, "\u4F9D\u636E\u4E0E\u53E3\u5F84"),
    (value.law_references || []).map((ref2) => h9("div", { key: ref2.title, style: { marginBottom: 10 } }, button5(`${ref2.local_missing ? "\u672C\u673A\u7F3A\u6587" : citationMissing(ref2) ? "\u65E7\u5F15\u7528\u5F85\u5B9A\u4F4D" : ref2.local_reference ? "\u672C\u673A\u653F\u7B56\u539F\u6587" : "\u672C\u673A\u6CD5\u6761"} \xB7 ${ref2.title}`, () => showLaw(ref2), busy || Boolean(citationMissing(ref2))), h9("span", { className: "jc-muted", style: { marginLeft: 10 } }, ref2.articles), ref2.url && h9("a", { href: ref2.url, target: "_blank", rel: "noreferrer", style: { marginLeft: 10 } }, "\u5B98\u65B9\u539F\u6587"), ref2.local_reference && h9("p", { className: "jc-muted" }, "\u653F\u7B56\u53C2\u8003\u8D44\u6599\uFF0C\u672A\u5165 LCCC\uFF1B\u4EC5\u4F5C\u539F\u6587\u67E5\u9605\uFF0C\u4E0D\u4F5C\u6548\u529B\u6216\u4E2A\u6848\u9002\u7528\u8BA4\u8BC1\u3002"), ref2.local_document && h9("p", { className: "jc-muted" }, `\u955C\u50CF\u7248\u672C\uFF1A\u516C\u5E03 ${ref2.local_document.promulgated_on || "\u672A\u8F7D"}\uFF1B\u65BD\u884C ${ref2.local_document.effective_on || "\u672A\u8F7D"}\u3002\u9002\u7528\u7248\u672C\u8BF7\u53E6\u6838\u3002`), citationMissing(ref2) && h9("p", { className: "jc-muted" }, citationMissing(ref2)))),
    !value.law_references?.length && h9(
      "p",
      { className: "jc-muted" },
      value.basis?.name || value.ref?.source?.name || "\u6309\u6240\u7ED9\u53C2\u6570\u8FDB\u884C\u7B97\u672F\uFF1B\u89C4\u5219\u9002\u7528\u4E0E\u4E8B\u5B9E\u7531\u5F8B\u5E08\u786E\u8BA4\u3002",
      value.basis?.articles && " \xB7 " + value.basis.articles,
      value.basis?.url?.startsWith("https://") && h9("a", { href: value.basis.url, target: "_blank", rel: "noreferrer", style: { marginLeft: 10 } }, "\u5B98\u65B9\u539F\u6587")
    ),
    value.rate_reference && h9("p", { className: "jc-muted" }, `\u5408\u540C\u65E5\u53C2\u8003\uFF1A${value.rate_reference.published_on} \u4E00\u5E74\u671FLPR ${value.rate_reference.rate_percent}%\uFF1B\u56DB\u500D\u5E74\u7387${value.annual_rate_percent}%\u3002\u6B64\u9879\u4E0D\u81EA\u52A8\u8BA4\u5B9A\u53F8\u6CD5\u4FDD\u62A4\u4E0A\u9650\u9002\u7528\u3002`),
    value.conflict_disclosure && h9("p", { className: "jc-muted" }, value.conflict_disclosure),
    (value.notes || []).map((n, i) => h9("p", { key: i, className: "jc-muted" }, n)),
    h9("p", { className: "jc-muted" }, "\u91D1\u989D\u6309\u7ED3\u679C\u6240\u793A\u4F4D\u7F6E\u56DB\u820D\u4E94\u5165\u5230\u5206\uFF1B\u4E8B\u5B9E\u3001\u5C5E\u5730\u6807\u51C6\u548C\u6CD5\u5F8B\u9002\u7528\u8BF7\u590D\u6838\u3002")
  );
}
function CalculatorPage({ activeThreadId } = {}) {
  const extensions = [{ id: "fee_scale.calculate", name: "\u8D39\u7387\u8868" }, { id: "tool.invoke", name: "\u5DF2\u88C5\u8BA1\u7B97\u5DE5\u5177" }];
  const [catalog, setCatalog] = useState11(null), [group2, setGroup] = useState11("court_fee"), [method, setMethod] = useState11("court_fee.court_fee");
  const [values, setValues] = useState11({}), [cases, setCases] = useState11([]), [caseId, setCaseId] = useState11("");
  const [result, setResult] = useState11(null), [history, setHistory] = useState11([]), [tab, setTab] = useState11("calculate");
  const [rates, setRates] = useState11(null), [error, setError] = useState11(""), [notice, setNotice] = useState11(""), [law, setLaw] = useState11(null);
  const [busy, setBusy] = useState11(false), [clearing, setClearing] = useState11(false), [loans, setLoans] = useState11([{}]), [batch, setBatch] = useState11([]);
  const stopped = useRef6(false), historyRequest = useRef6(0), fields = catalog?.methods.find((r) => r.id === method)?.fields || [];
  const refreshHistory = async () => {
    const req = ++historyRequest.current;
    const d = await call2(`history${caseId ? `?case_id=${encodeURIComponent(caseId)}` : ""}`);
    if (req === historyRequest.current) setHistory(d.records);
  };
  useEffect11(() => {
    let live = true;
    call2("catalog").then((c) => {
      if (live) {
        setCatalog({ ...c, groups: [...c.groups, ...extensions.map((t2) => ({ ...t2, methods: [t2.id] }))], methods: [...c.methods, ...extensions.map((t2) => ({ ...t2, fields: [] }))] });
        setRates((p) => p || c.rates);
      }
    }).catch((e) => live && setError(e.message));
    call2("rates?refresh=auto").then((r) => live && setRates(r)).catch((e) => live && setNotice(`\u62A5\u4EF7\u66F4\u65B0\u672A\u5B8C\u6210\uFF1A${e.message}\u3002\u4ECD\u53EF\u4F7F\u7528\u5DF2\u6838\u53C2\u6570\u8BD5\u7B97\u3002`));
    call2("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases").then((d) => live && setCases(d.cases)).catch((e) => live && setNotice(`\u6848\u4EF6\u5217\u8868\u6682\u4E0D\u53EF\u8BFB\uFF1A${e.message}\u3002\u53EF\u5148\u4E0D\u5173\u8054\u6848\u4EF6\u8BD5\u7B97\u3002`));
    return () => {
      live = false;
      stopped.current = true;
    };
  }, []);
  useEffect11(() => {
    refreshHistory().catch((e) => setError(e.message));
  }, [caseId]);
  const run = async (action) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const revision = useRef6(0);
  const invalidate = () => {
    revision.current++;
    setResult(null);
    setLaw(null);
    setBatch([]);
    setNotice("");
  };
  const editValues = (next) => {
    invalidate();
    setValues(next);
  };
  const editLoans = (next) => {
    invalidate();
    setLoans(next);
  };
  const choose = (id) => {
    const entry = catalog.methods.find((r) => r.id === id);
    setMethod(id);
    setValues(emptyForm(entry.fields));
    setResult(null);
    setLaw(null);
    setBatch([]);
    setError("");
    setNotice("");
    setLoans([{}]);
  };
  const exportRecord = (id, type = "xlsx") => run(async () => {
    const file = await call2(`export?id=${encodeURIComponent(id)}&format=base64&type=${type}`);
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], { type: file.mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3e4);
    setNotice("\u5E95\u7A3F\u5DF2\u5BFC\u51FA");
  });
  const submit = async (params) => {
    invalidate();
    const submitted = revision.current;
    if (method.startsWith("court_fee.") || method === "fee_scale.calculate") {
      if (values.cause_id) params.cause_id = values.cause_id;
      if (values.court_id) params.court_id = values.court_id;
    }
    const value = await call2("calculate", { method, params, ...caseId ? { case_id: caseId } : {} });
    if (submitted === revision.current) setResult({ ...value, method, params });
    await refreshHistory();
    if (submitted === revision.current) setNotice("\u8BD5\u7B97\u5DF2\u4FDD\u5B58\u5230\u672C\u673A");
  };
  const calculate = () => run(() => submit(Object.fromEntries(fields.map((f) => [f.key, fieldValue(f, values[f.key])]).filter(([, v]) => v !== void 0))));
  const calculateBatch = () => run(async () => {
    invalidate();
    const submitted = revision.current;
    stopped.current = false;
    const out = [];
    for (const [index, input3] of loans.entries()) {
      if (stopped.current) break;
      const params = { principal_yuan: input3.principal_yuan, contract_date: input3.contract_date, days: Number(input3.days) };
      try {
        out.push({ ...await call2("calculate", { method: "loan.lpr_four_times", params, ...caseId ? { case_id: caseId } : {} }), params, index });
      } catch (e) {
        out.push({ params, index, error: e.message });
      }
      if (submitted !== revision.current) break;
      setBatch([...out]);
    }
    await refreshHistory();
    if (submitted === revision.current) setNotice(stopped.current ? `\u5DF2\u505C\u6B62\u540E\u7EED\u8BD5\u7B97\uFF0C\u5B8C\u6210\u7684${out.length}\u7B14\u4FDD\u7559\u672C\u673A\u5E95\u7A3F` : `\u5DF2\u9010\u7B14\u5904\u7406${out.length}\u7B14`);
  });
  const showLaw = (ref2) => run(async () => {
    const submitted = revision.current;
    setLaw(null);
    if (citationMissing(ref2)) throw Error(citationMissing(ref2));
    const text = await call2(ref2.local_path);
    if (submitted !== revision.current) return;
    if (text.capped || text.missing?.length || !text.articles?.length) throw Error(`\u672C\u673A\u7F3A\u5C11\u300A${ref2.title}\u300B\u6240\u5F15\u5B8C\u6574\u6761\u6587\uFF0C\u8BF7\u6838\u5BF9\u6CD5\u6E90\u955C\u50CF\u53CA\u9002\u7528\u7248\u672C\u3002`);
    setLaw({ title: text.BT || ref2.title, articles: text.articles, policy: text.kind === "policy_reference", source: text.source, documentNo: text.documentNo, note: text.note });
    setNotice(text.kind === "policy_reference" ? "\u5DF2\u8BFB\u53D6\u672C\u673A\u653F\u7B56\u53C2\u8003\u539F\u6587\uFF1B\u672A\u5165 LCCC\uFF0C\u4E0D\u4EE3\u8868\u6548\u529B\u6216\u4E2A\u6848\u9002\u7528\u5DF2\u6838" : "\u5DF2\u8BFB\u53D6\u6240\u5F15\u672C\u673A\u6761\u6587\uFF1B\u955C\u50CF\u7248\u672C\u4E0D\u4EE3\u8868\u4E2A\u6848\u9002\u7528\u5DF2\u6838");
  });
  const choices = { ...["interest.execution", "interest.day_count"].includes(method) ? { year_days: [["360", "360"], ["365", "365"], ["actual", "\u5B9E\u9645\u5E74\u65E5\u6570"]], delay_basis: [["fees_first", "\u5148\u8D39\u606F\u672C"], ["principal_first", "\u5148\u672C\u606F\u8D39"]], date_inclusion: [["both", "\u542B\u9996\u5C3E"], ["neither", "\u5747\u4E0D\u542B"], ["start", "\u4EC5\u542B\u9996\u65E5"]] } : {}, difficulty: [["simple", "\u7B80\u5355"], ["normal", "\u4E00\u822C"], ["hard", "\u56F0\u96BE"]], paid_posture: [["paid", "\u5DF2\u4ED8"], ["unpaid", "\u672A\u4ED8"]] };
  const renderField = (field6) => choices[field6.key] ? h9("label", { key: field6.key }, field6.label, h9("select", { "aria-label": field6.label, value: values[field6.key] || "", onChange: (e) => editValues({ ...values, [field6.key]: e.target.value }) }, h9("option", { value: "" }, "\u8BF7\u9009\u62E9"), choices[field6.key].map(([id, l]) => h9("option", { key: id, value: id }, l)))) : field6.type === "json" ? h9("fieldset", { key: field6.key, className: "jc-wide", style: { border: "1px solid var(--ds-border)", borderRadius: 6, padding: 14 } }, h9("legend", null, field6.label), h9(StructuredField, { field: field6, method, value: values[field6.key], onChange: (v) => editValues({ ...values, [field6.key]: v }) })) : h9("label", { key: field6.key }, field6.label, field6.type === "boolean" ? h9("input", { type: "checkbox", checked: values[field6.key] === true, onChange: (e) => editValues({ ...values, [field6.key]: e.target.checked }), "aria-label": field6.label, style: { alignSelf: "flex-start", width: 18 } }) : h9("input", { type: field6.type === "date" ? "date" : "text", value: values[field6.key] ?? "", placeholder: typeof field6.example === "object" ? JSON.stringify(field6.example) : String(field6.example), "aria-label": field6.label, disabled: busy, onChange: (e) => {
    editValues({ ...values, [field6.key]: e.target.value });
    if (group2 === "date") {
      setResult(null);
      setNotice("");
      setError("");
    }
  } }));
  const copyText = (label, text) => button5("\u590D\u5236", () => run(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(label + "\u5DF2\u590D\u5236");
    } catch {
      setNotice(label + "\u672A\u590D\u5236\uFF0C\u8BF7\u624B\u52A8\u9009\u62E9\u6587\u672C\u590D\u5236");
    }
  }), busy, { "aria-label": "\u590D\u5236" + label });
  const latest = rates?.latest;
  return h9(
    "div",
    { className: "jc-calc", "data-calc-workbench": true },
    h9("style", null, style),
    h9(
      "header",
      null,
      h9("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h9("h1", null, "\u6CD5\u5F8B\u8BA1\u7B97\u5668"), h9("div", { className: "jc-actions" }, button5("\u8BA1\u7B97", () => setTab("calculate"), false, { "aria-pressed": tab === "calculate" }), button5("\u672C\u673A\u5386\u53F2", () => {
        setTab("history");
        refreshHistory().catch((e) => setError(e.message));
      }, false, { "aria-pressed": tab === "history" }))),
      h9("p", { className: "jc-muted", style: { margin: "8px 0" } }, "\u4F9D\u636E\u5DF2\u786E\u8BA4\u7684\u4E8B\u5B9E\u4E0E\u89C4\u5219\u8BD5\u7B97\uFF0C\u91D1\u989D\u3001\u6B65\u9AA4\u4E0E\u6765\u6E90\u4E00\u8D77\u4FDD\u5B58\u5728\u672C\u673A\u3002"),
      h9("div", { className: "jc-rate", "aria-label": "LPR\u6700\u65B0\u62A5\u4EF7" }, h9("strong", null, "\u8D37\u6B3E\u5E02\u573A\u62A5\u4EF7\u5229\u7387"), h9("span", null, latest ? `\u4E00\u5E74\u671F ${latest.rates_percent["1y"]}%` : "\u6B63\u5728\u8BFB\u53D6\u62A5\u4EF7"), h9("span", null, latest ? `\u4E94\u5E74\u4EE5\u4E0A ${latest.rates_percent.over_5y}%` : ""), h9("span", { className: "jc-muted" }, latest ? `\u516C\u5E03\u4E8E ${latest.published_on}` : ""), button5("\u66F4\u65B0\u62A5\u4EF7", () => run(async () => {
        await call2("rates-refresh", {});
        setRates(await call2("rates"));
        setNotice("\u62A5\u4EF7\u5DF2\u66F4\u65B0");
      }), busy)),
      rates?.refresh_error && h9("p", { className: "jc-muted" }, `\u81EA\u52A8\u66F4\u65B0\u672A\u5B8C\u6210\uFF0C\u4ECD\u663E\u793A\u5DF2\u6709\u62A5\u4EF7\uFF1A${rates.refresh_error}`)
    ),
    h9("div", { style: { maxWidth: 450, marginTop: 16 } }, h9("label", null, "\u5173\u8054\u6848\u4EF6", h9("select", { value: caseId, disabled: busy, onChange: (e) => {
      historyRequest.current++;
      setHistory([]);
      setCaseId(e.target.value);
      invalidate();
    }, "aria-label": "\u5173\u8054\u6848\u4EF6" }, h9("option", { value: "" }, "\u4E0D\u5173\u8054\u6848\u4EF6\uFF08\u5386\u53F2\u663E\u793A\u5168\u90E8\uFF09"), cases.map((r) => h9("option", { key: r.id, value: r.id }, r.title))))),
    error && h9("div", { role: "alert", className: "jc-alert" }, error),
    notice && h9("p", { role: "status", className: "jc-muted" }, notice),
    !catalog && !error && h9("p", { className: "jc-muted" }, "\u6B63\u5728\u51C6\u5907\u8BA1\u7B97\u5668\u2026"),
    catalog && tab === "calculate" && h9(
      "div",
      { className: "jc-layout" },
      h9("nav", { className: "jc-groups", "aria-label": "\u8BA1\u7B97\u5668\u5206\u7C7B" }, catalog.groups.map((item) => button5(item.name, () => {
        setGroup(item.id);
        choose(item.methods[0]);
      }, busy, { key: item.id, "aria-pressed": group2 === item.id }))),
      h9(
        "main",
        null,
        h9("label", { style: { marginBottom: 18 } }, "\u8BA1\u7B97\u9879\u76EE", h9("select", { value: method, "aria-label": "\u8BA1\u7B97\u9879\u76EE", disabled: busy, onChange: (e) => choose(e.target.value) }, catalog.groups.find((i) => i.id === group2)?.methods.map((id) => h9("option", { key: id, value: id }, methodTitle(id))))),
        (method.startsWith("court_fee.") || method === "fee_scale.calculate") && h9(DirectoryFields, { catalog, values, setValues: editValues }),
        method === "fee_scale.calculate" ? h9(FeeTable, { call: call2, run, busy, invalidate, submit: (p) => run(() => submit(p)) }) : method === "tool.invoke" ? h9(InstalledTools, { key: JSON.stringify([activeThreadId, caseId]), call: call2, run, busy, invalidate, submit, activeThreadId }) : method === "loan.lpr_four_times" ? h9("section", null, h9("p", { className: "jc-muted" }, "\u5404\u7B14\u6309\u5408\u540C\u6210\u7ACB\u65E5\u7684\u4E00\u5E74\u671F LPR \u5206\u522B\u8BD5\u7B97\u56DB\u500D\u5E74\u7387\uFF1B\u6CD5\u5F8B\u9002\u7528\u53E6\u884C\u786E\u8BA4\u3002"), loans.map((loan, i) => h9("div", { key: i, className: "jc-fields", style: { marginBottom: 18 } }, [["principal_yuan", "\u672C\u91D1\uFF08\u5143\uFF09", "100000.00"], ["contract_date", "\u5408\u540C\u6210\u7ACB\u65E5", "2025-05-20"], ["days", "\u8BD5\u7B97\u65E5\u6570", "365"]].map(([k, l, ex]) => h9("label", { key: k }, `${i + 1} \xB7 ${l}`, h9("input", { "aria-label": `\u7B2C${i + 1}\u7B14${l}`, type: k === "contract_date" ? "date" : "text", value: loan[k] || "", placeholder: ex, onChange: (e) => editLoans(loans.map((r, j) => j === i ? { ...r, [k]: e.target.value } : r)) }))), button5("\u5220\u9664\u672C\u7B14", () => editLoans(loans.filter((_, j) => j !== i)), busy || loans.length === 1))), h9("div", { className: "jc-actions" }, button5("\u589E\u52A0\u4E00\u7B14", () => editLoans([...loans, {}]), busy), button5("\u9010\u7B14\u8BD5\u7B97\u5E76\u4FDD\u5B58", calculateBatch, busy, { className: "jc-primary" }), busy && button5("\u505C\u6B62\u540E\u7EED\u8BD5\u7B97", () => {
          stopped.current = true;
        }, false)), batch.map((r) => h9("section", { key: r.index }, h9("h2", null, `\u7B2C${r.index + 1}\u7B14`), r.error ? h9("p", { role: "alert", className: "jc-alert" }, r.error) : h9(CalcResultView, { record: r, busy, exportRecord, showLaw, copyText })))) : h9("form", { onSubmit: (e) => {
          e.preventDefault();
          calculate();
        } }, h9("div", { className: "jc-fields" }, fields.map(renderField)), h9("div", { className: "jc-actions", style: { marginTop: 20 } }, h9("button", { type: "submit", className: "jc-primary", disabled: busy }, busy ? "\u6B63\u5728\u8BD5\u7B97\u2026" : "\u8BD5\u7B97\u5E76\u4FDD\u5B58"), button5("\u53D6\u6D88\u7F16\u8F91", () => {
          editValues(emptyForm(fields));
          setError("");
          setNotice("\u8F93\u5165\u5DF2\u53D6\u6D88\uFF0C\u672A\u751F\u6210\u65B0\u5E95\u7A3F");
        }, busy))),
        result && h9(CalcResultView, { record: result, busy, exportRecord, showLaw, copyText }),
        law && h9("section", { className: "jc-law", "aria-label": law.policy ? "\u672C\u673A\u653F\u7B56\u539F\u6587" : "\u672C\u673A\u6CD5\u6761\u539F\u6587" }, h9("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h9("h2", null, law.title), button5("\u6536\u8D77\u6761\u6587", () => setLaw(null), false)), law.policy && h9("div", { className: "jc-muted" }, h9("p", null, law.note), h9("p", null, `${law.documentNo} \xB7 \u843D\u6B3E ${law.source.issuedOn}\uFF1B\u5B98\u65B9\u8F6C\u8F7D ${law.source.publishedOn}\u3002`), h9("p", null, "\u6765\u6E90\uFF1A" + law.source.publisher), h9("a", { href: law.source.url, target: "_blank", rel: "noreferrer" }, "\u5DF2\u5B58\u6B63\u6587\u7684\u5B98\u65B9\u8F6C\u8F7D\u9875\u9762")), law.articles.map((a) => h9("p", { key: a.contentCode }, a.text)))
      )
    ),
    tab === "history" && h9(
      "section",
      { style: { marginTop: 24 } },
      h9("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h9("h2", null, caseId ? "\u672C\u6848\u8BA1\u7B97\u5E95\u7A3F" : "\u5168\u90E8\u672C\u673A\u8BA1\u7B97\u5E95\u7A3F"), button5("\u6E05\u7A7A\u672C\u673A\u5386\u53F2", () => setClearing(true), busy || !history.length)),
      clearing && h9("div", { role: "dialog", "aria-label": "\u786E\u8BA4\u6E05\u7A7A\u5386\u53F2", className: "jc-actions" }, h9("span", null, caseId ? "\u6E05\u7A7A\u672C\u6848\u8BA1\u7B97\u5E95\u7A3F\uFF1F\u5176\u4ED6\u6848\u4EF6\u4FDD\u7559\u3002" : "\u6E05\u7A7A\u5168\u90E8\u672C\u673A\u8BA1\u7B97\u5E95\u7A3F\uFF1F\u8D39\u7528\u53F0\u8D26\u548C\u5229\u7387\u8D44\u6599\u4FDD\u7559\u3002"), button5("\u786E\u8BA4\u6E05\u7A7A", () => run(async () => {
        await call2("history-clear", { confirm: true, ...caseId ? { case_id: caseId } : {} });
        setClearing(false);
        setResult(null);
        await refreshHistory();
        setNotice("\u8BA1\u7B97\u5386\u53F2\u5DF2\u6E05\u7A7A");
      }), busy), button5("\u53D6\u6D88", () => setClearing(false), busy)),
      !history.length ? h9("p", { className: "jc-muted" }, "\u8FD8\u6CA1\u6709\u4FDD\u5B58\u7684\u8BA1\u7B97\u5E95\u7A3F\u3002\u9009\u597D\u9879\u76EE\u8BD5\u7B97\u540E\u4F1A\u663E\u793A\u5728\u8FD9\u91CC\u3002") : h9("div", { style: { overflowX: "auto" } }, h9("table", null, h9("thead", null, h9("tr", null, ["\u4FDD\u5B58\u65F6\u95F4", "\u8BA1\u7B97\u9879\u76EE", "\u64CD\u4F5C"].map((n) => h9("th", { key: n }, n)))), h9("tbody", null, history.map((row2) => h9("tr", { key: row2.id }, h9("td", null, new Date(row2.created_at).toLocaleString()), h9("td", null, methodTitle(row2.method)), h9("td", null, h9("div", { className: "jc-actions" }, button5("\u67E5\u770B\u5E95\u7A3F", () => {
        setTab("calculate");
        setGroup(catalog.groups.find((i) => i.methods.includes(row2.method))?.id || "court_fee");
        setMethod(row2.method);
        setValues(Object.fromEntries(Object.entries(row2.params).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? v : String(v)])));
        setResult({ result: row2.result, history_id: row2.id, method: row2.method, params: row2.params });
        setLaw(null);
      }, busy), button5("\u5BFC\u51FA XLSX", () => exportRecord(row2.id), busy))))))))
    )
  );
}
function MetricCards({ rows: rows2 }) {
  return h9("div", { className: "jc-metrics" }, rows2.map(([l, v, n]) => h9("div", { key: l }, h9("span", null, l), h9("strong", null, v), n && h9("small", { className: "jc-muted" }, n))));
}
function LineChart({ title, rows: rows2, series, unit = "\u5143" }) {
  const num = (r, k) => unit === "\u5143" ? BigInt(centsOf(r[k] || "0")) : BigInt(r[k] || 0);
  const max = rows2.reduce((v, r) => series.reduce((c, it) => {
    const n = num(r, it.key);
    return n > c ? n : c;
  }, v), 0n);
  const x = (i) => rows2.length === 1 ? 430 : 85 + i * 690 / Math.max(1, rows2.length - 1), y = (v) => 190 - Number(v * 1000n / (max || 1n)) * 0.16;
  const ticks = max < 4n ? Array.from({ length: Number(max) + 1 }, (_, i) => BigInt(i)) : [0n, max / 4n, max / 2n, max * 3n / 4n, max];
  return h9("figure", null, h9("h2", null, title), h9("p", { className: "jc-muted" }, `\u5355\u4F4D\uFF1A${unit}\uFF1B${series.map((it) => it.name).join(" / ")}`), !rows2.length || max === 0n ? h9("p", { className: "jc-muted" }, "\u672C\u65F6\u6BB5\u6682\u65E0\u53EF\u7ED8\u5236\u8BB0\u5F55\uFF0C\u767B\u8BB0\u5230\u8D26\u6216\u529E\u7406\u65E5\u671F\u540E\u4F1A\u663E\u793A\u3002") : h9(
    "svg",
    { className: "jc-chart", viewBox: "0 0 800 230", role: "img", "aria-label": title },
    ticks.map((v, i) => h9("g", { key: i }, h9("line", { x1: 85, x2: 775, y1: y(v), y2: y(v), stroke: "var(--ds-border)" }), h9("text", { x: 75, y: y(v) + 4, textAnchor: "end", fill: "var(--ds-text-muted)", fontSize: 12 }, unit === "\u5143" ? moneyOf(v) : String(v)))),
    rows2.map((r, i) => h9("text", { key: i, x: x(i), y: 215, textAnchor: "middle", fill: "var(--ds-text-muted)", fontSize: 12 }, r.month ? r.month.slice(5) + "\u6708" : r.year)),
    series.map((it, i) => h9("g", { key: it.key }, h9("polyline", { points: rows2.map((r, n) => `${x(n)},${y(num(r, it.key))}`).join(" "), fill: "none", stroke: i ? "var(--ds-text-muted)" : "var(--ds-accent)", strokeWidth: 2.5, strokeDasharray: i ? "7 4" : void 0 }), rows2.map((r, n) => h9("circle", { key: n, cx: x(n), cy: y(num(r, it.key)), r: 3.5, fill: i ? "var(--ds-text-muted)" : "var(--ds-accent)", tabIndex: 0, "aria-label": `${r.month || r.year} ${it.name} ${r[it.key]}${unit}` }, h9("title", null, `${r.month || r.year} ${it.name} ${r[it.key]}${unit}`)))))
  ));
}
function BarList({ title, rows: rows2 }) {
  const max = Math.max(1, ...rows2.map((r) => r.count));
  return h9("section", null, h9("h2", null, title), rows2.length ? rows2.map((r) => h9("div", { key: r.label, style: { marginBottom: 14 } }, h9("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h9("span", null, r.label), h9("span", null, `${r.count}\u4EF6`)), h9("progress", { value: r.count, max, "aria-label": `${r.label} ${r.count}\u4EF6` }))) : h9("p", { className: "jc-muted" }, "\u8BE5\u8303\u56F4\u5185\u5C1A\u65E0\u8BB0\u5F55\u3002"));
}
function CounterpartyGraphPanel({ call: apiCall, caseId }) {
  const [filters, setFilters] = useState11({ counterparty: "", direction: "", currency: "" });
  const [data, setData] = useState11(null), [error, setError] = useState11(""), [notice, setNotice] = useState11(""), [selected, setSelected] = useState11(null), [busy, setBusy] = useState11(false);
  const query2 = () => new URLSearchParams(Object.entries({ ...caseId ? { case_id: caseId } : {}, ...filters }).filter(([, v]) => v !== "" && v !== void 0 && v !== null)).toString();
  const load = async () => {
    setBusy(true);
    setError("");
    try {
      setData(await apiCall("ledger/graph" + (query2() ? "?" + query2() : "")));
      setSelected(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect11(() => {
    load();
  }, [caseId]);
  const deliver = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await apiCall("ledger/deliver", { filters, caseId: caseId || "", title: "\u6D41\u6C34\u53F0\u8D26\u5BF9\u624B\u65B9\u56FE\u8C31" });
      setNotice("\u5DF2\u767B\u8BB0\u4EA4\u4ED8\uFF1A" + (r.delivery?.id || "") + " \xB7 \u7C7B\u578B " + (r.delivery?.type || "ledger-graph") + " \xB7 \u6587\u6863 " + (r.delivery?.documentId || "\u2014"));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return h9(
    "section",
    { "data-counterparty-graph": true, "aria-label": "\u5BF9\u624B\u65B9\u56FE\u8C31", style: { marginBottom: 14, border: "1px solid var(--ds-border)", borderRadius: 6, padding: 12 } },
    h9("h2", null, "\u5BF9\u624B\u65B9\u56FE\u8C31"),
    h9("p", { className: "jc-muted" }, "\u6309\u5F53\u524D\u6848\u4EF6\u5168\u90E8\u6D41\u6C34\u805A\u5408\uFF08\u4E0D\u628A\u5355\u9875\u5F53\u5168\u91CF\uFF09\uFF1B\u672A\u77E5\u65B9\u5411\u5355\u5217\u4E0D\u5E76\u5165\u652F\u51FA\uFF1B\u70B9\u51FB\u8FB9\u67E5\u770B\u539F\u59CB\u6750\u6599 sheet/\u884C\u3002"),
    h9(
      "div",
      { className: "jc-actions", style: { flexWrap: "wrap" } },
      h9("label", null, "\u5BF9\u624B\u65B9", h9("input", { "aria-label": "\u56FE\u8C31\u5BF9\u624B\u65B9\u7B5B\u9009", value: filters.counterparty, onChange: (e) => setFilters({ ...filters, counterparty: e.target.value }) })),
      h9("label", null, "\u65B9\u5411", h9("select", { "aria-label": "\u56FE\u8C31\u65B9\u5411\u7B5B\u9009", value: filters.direction, onChange: (e) => setFilters({ ...filters, direction: e.target.value }) }, h9("option", { value: "" }, "\u5168\u90E8"), h9("option", { value: "inflow" }, "\u6536\u5165"), h9("option", { value: "outflow" }, "\u652F\u51FA"), h9("option", { value: "unknown" }, "\u5F85\u6838"))),
      h9("label", null, "\u5E01\u79CD", h9("input", { "aria-label": "\u56FE\u8C31\u5E01\u79CD\u7B5B\u9009", value: filters.currency, onChange: (e) => setFilters({ ...filters, currency: e.target.value.toUpperCase() }) })),
      h9("button", { type: "button", disabled: busy, onClick: load }, "\u67E5\u8BE2\u56FE\u8C31"),
      h9("button", { type: "button", disabled: busy || !data, onClick: deliver }, "\u5BFC\u51FA\u4EA4\u4ED8\u767B\u8BB0")
    ),
    error && h9("p", { role: "alert", className: "jc-alert" }, error),
    notice && h9("p", { role: "status", className: "jc-muted" }, notice),
    data && h9(
      "div",
      null,
      h9("p", { className: "jc-muted" }, "\u4EA4\u6613 " + data.transaction_count + " \u7B14 \xB7 \u8282\u70B9 " + data.nodes.length + " \xB7 \u8FB9 " + data.edges.length + (data.boundary ? " \xB7 " + data.boundary : "")),
      h9("table", { "aria-label": "\u5BF9\u624B\u65B9\u56FE\u8C31\u8FB9" }, h9("thead", null, h9("tr", null, ["\u65B9\u5411", "\u5BF9\u624B\u65B9 / \u8D26\u6237", "\u5E01\u79CD", "\u7B14\u6570", "\u91D1\u989D\uFF08\u5143\uFF09", "\u6765\u6E90\uFF08sheet/\u884C\uFF09"].map((l) => h9("th", { key: l }, l)))), h9("tbody", null, data.edges.map((e) => h9("tr", { key: e.id, "data-graph-edge-id": e.id, onClick: () => setSelected(e), style: { cursor: "pointer" } }, h9("td", null, e.unknown_direction ? "\u5F85\u6838\uFF08\u672A\u5B9A\u65B9\u5411\uFF09" : e.direction === "inflow" ? "\u6536\u5165" : "\u652F\u51FA"), h9("td", null, e.counterparty + " / " + e.account), h9("td", null, e.currency), h9("td", null, e.count), h9("td", null, e.amount_yuan), h9("td", null, e.transactions.slice(0, 3).map((tx) => (tx.sheet || "") + " \u7B2C" + tx.row + "\u884C").join("\u3001") + (e.truncated_transactions ? " \u2026" : "")))))),
      selected && h9("div", { "data-graph-edge-transactions": selected.id, style: { marginTop: 10 } }, h9("h3", null, "\u8FB9\u4EA4\u6613\u660E\u7EC6\uFF08\u70B9\u51FB\u56DE\u6D41\u6C34\u5E73\u7EC6\uFF09"), h9("table", null, h9("tbody", null, selected.transactions.map((tx) => h9("tr", { key: tx.id, "data-graph-tx-ref": (tx.sheet || "") + ":" + (tx.row ?? "") }, h9("td", null, (tx.sheet || "") + " \u7B2C" + tx.row + "\u884C"), h9("td", null, tx.occurredOn), h9("td", null, tx.amountYuan + " " + tx.currency), h9("td", null, tx.counterparty)))))),
      data.summary && h9("p", { className: "jc-muted" }, Object.entries(data.summary.by_currency || {}).map(([cur, it]) => cur + " \u6536\u5165 " + it.inflow_yuan + " / \u652F\u51FA " + it.outflow_yuan + " / \u5F85\u6838 " + it.unknown_yuan + " / \u51C0\u989D " + it.net_yuan).join("\uFF1B"))
    )
  );
}
function RevenuePage({ navigationTarget, onNavigateApplication } = {}) {
  const [rows2, setRows] = useState11([]), [summary, setSummary] = useState11(null), [cases, setCases] = useState11([]), [caseId, setCaseId] = useState11("");
  const [tab, setTab] = useState11("revenue"), [form, setForm] = useState11(null), [receipt, setReceipt] = useState11(null), [remove, setRemove] = useState11(null), [error, setError] = useState11(""), [notice, setNotice] = useState11(""), [busy, setBusy] = useState11(false);
  const request = useRef6(0), [locatedFeeId, setLocatedFeeId] = useState11("");
  const load = async () => {
    const seq = ++request.current, q = caseId ? `?case_id=${encodeURIComponent(caseId)}` : "";
    const [fees, rev] = await Promise.all([call2("fees" + q), call2("revenue" + q)]);
    if (seq === request.current) {
      setRows(fees.records);
      setSummary(rev);
    }
  };
  useEffect11(() => {
    load().catch((e) => setError(e.message));
    call2("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases").then((v) => setCases(v.cases)).catch((e) => setError(e.message));
  }, [caseId]);
  useEffect11(() => {
    if (!navigationTarget?.sourceId && navigationTarget?.caseId) {
      setCaseId(navigationTarget.caseId);
      return;
    }
    if (!navigationTarget?.sourceId) return;
    let active = true;
    call2("fees").then(async (v) => {
      const row2 = v.records.find((i) => i.id === navigationTarget.sourceId);
      if (!active) return;
      if (!row2) {
        setError("\u5B9A\u4F4D\u8D39\u7528\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664\uFF0C\u8BF7\u5728\u6765\u6E90\u4E1A\u52A1\u590D\u6838\u3002");
        return;
      }
      setForm(null);
      setReceipt(null);
      setRemove(null);
      setError("");
      setTab("ledger");
      setLocatedFeeId(row2.id);
      if ((row2.case_id || "") !== caseId) {
        request.current++;
        setRows([]);
        setSummary(null);
        setCaseId(row2.case_id || "");
      } else await load();
      if (active) setNotice("\u5DF2\u5B9A\u4F4D\u8D39\u7528\uFF1A" + row2.name);
    }).catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [navigationTarget]);
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const change = (k, v) => setForm({ ...form, [k]: v });
  const fresh = () => ({ name: "", amount: "", kind: "income", status: "pending", occurred_on: localToday2(), received_on: "", paid_on: "", due_on: "", case_id: caseId, source_type: "manual", source_id: "", notes: "" });
  const save = () => run(async () => {
    await call2("fees/save", { ...form, amount_cents: centsOf(form.amount), ...form.id ? { expected_revision: form.revision } : {} });
    setForm(null);
    setNotice("\u8D39\u7528\u5DF2\u4FDD\u5B58\uFF0C\u7EDF\u8BA1\u5DF2\u66F4\u65B0");
  });
  const toggle2 = (r) => r.status === "pending" ? setReceipt({ row: r, date: localToday2() }) : run(async () => {
    await call2("fees/state", { id: r.id, expected_revision: r.revision, status: "pending" });
    setNotice("\u5DF2\u6539\u4E3A\u5F85\u6536\u4ED8\uFF0C\u5230\u8D26\u8D8B\u52BF\u5DF2\u91CD\u65B0\u8BA1\u7B97");
  });
  const caseName = (id) => cases.find((r) => r.id === id)?.title || (id ? "\u5173\u8054\u6848\u4EF6\u6682\u4E0D\u53EF\u8BFB" : "\u672A\u5173\u8054\u6848\u4EF6");
  const input3 = (k, l, t2 = "text") => h9("label", { key: k }, l, h9("input", { type: t2, disabled: k === "source_id" && !!form.source_key, value: form[k] || "", "aria-label": l, onChange: (e) => change(k, e.target.value) }));
  return h9(
    "div",
    { className: "jc-calc", "data-revenue-workbench": true },
    h9("style", null, style + financeStyle),
    h9("header", null, h9("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h9("h1", null, "\u8425\u6536\u5206\u6790"), button5("\u767B\u8BB0\u8D39\u7528", () => {
      setForm(fresh());
      setError("");
      setNotice("");
    }, busy, { className: "jc-primary" })), h9("p", { className: "jc-muted" }, "\u5B9E\u6536\u6309\u5B9E\u9645\u5230\u8D26\u65E5\uFF1B\u5DF2\u53D1\u751F\u672A\u6536\u56DE\u7684\u6536\u5165\u4E0E\u57AB\u4ED8\u6B3E\u5206\u522B\u8DDF\u8E2A\u3002")),
    h9("label", { style: { maxWidth: 430, marginTop: 16 } }, "\u8425\u6536\u6848\u4EF6\u8303\u56F4", h9("select", { "aria-label": "\u8425\u6536\u6848\u4EF6\u8303\u56F4", value: caseId, disabled: busy, onChange: (e) => {
      request.current++;
      setRows([]);
      setSummary(null);
      setCaseId(e.target.value);
      setForm(null);
      setReceipt(null);
      setRemove(null);
      setNotice("");
      setError("");
    } }, h9("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6\u53CA\u672A\u5173\u8054\u8D39\u7528"), cases.map((r) => h9("option", { key: r.id, value: r.id }, r.title)))),
    error && h9("p", { role: "alert", className: "jc-alert" }, error),
    notice && h9("p", { role: "status", className: "jc-muted" }, notice),
    caseId && h9(CaseFinance, { key: caseId, caseId, call: call2, today: localToday2(), refresh: load, navigate: onNavigateApplication }),
    summary && h9(MetricCards, { rows: [["\u672C\u6708\u5DF2\u6536\uFF08\u5143\uFF09", summary.cards.month_received_yuan, "\u5F8B\u5E08\u8D39\u7B49\u6536\u5165\uFF0C\u6309\u5230\u8D26\u65E5\uFF0C\u4E0D\u542B\u57AB\u4ED8\u6536\u56DE"], ["\u5F85\u6536\uFF08\u5143\uFF09", summary.cards.pending_yuan, `\u5F8B\u5E08\u8D39\u7B49 ${summary.cards.fee_pending_yuan}\uFF1B\u57AB\u4ED8\u6B3E ${summary.cards.advance_pending_yuan}`], ["\u5DF2\u4ED8\uFF08\u5143\uFF09", summary.cards.paid_yuan, "\u7D2F\u8BA1\u5B9E\u9645\u652F\u51FA\u4E0E\u57AB\u4ED8\uFF0C\u6309\u4ED8\u6B3E\u65E5"], ["\u672C\u5E74\u5DF2\u6536\uFF08\u5143\uFF09", summary.cards.year_received_yuan, "\u5F8B\u5E08\u8D39\u7B49\u6536\u5165\uFF0C\u6309\u5230\u8D26\u65E5\uFF0C\u4E0D\u542B\u57AB\u4ED8\u6536\u56DE"]] }),
    h9("div", { className: "jc-tabs", role: "tablist", "aria-label": "\u8425\u6536\u9875\u9762" }, [["revenue", "\u5B9E\u6536\u8D8B\u52BF"], ["ledger", "\u8D39\u7528\u53F0\u8D26"]].map(([k, l]) => button5(l, () => setTab(k), busy, { key: k, role: "tab", "aria-selected": k === tab }))),
    form && h9("form", { className: "jc-form", onSubmit: (e) => {
      e.preventDefault();
      save();
    }, "aria-label": "\u8D39\u7528\u767B\u8BB0\u8868" }, h9("h2", null, form.id ? "\u7F16\u8F91\u8D39\u7528" : "\u767B\u8BB0\u8D39\u7528"), h9("div", { className: "jc-fields" }, input3("name", "\u8D39\u7528\u540D\u76EE"), input3("amount", "\u8D39\u7528\u91D1\u989D\uFF08\u5143\uFF09"), h9("label", null, "\u8D39\u7528\u7C7B\u522B", h9("select", { value: form.kind, disabled: !!form.source_key, "aria-label": "\u8D39\u7528\u7C7B\u522B", onChange: (e) => setForm({ ...form, kind: e.target.value, status: "pending", received_on: "", paid_on: e.target.value === "advance" ? localToday2() : "" }) }, Object.entries(kindName).map(([k, l]) => h9("option", { key: k, value: k }, l)))), h9("label", null, "\u6536\u4ED8\u72B6\u6001", h9("select", { value: form.status, "aria-label": "\u6536\u4ED8\u72B6\u6001", onChange: (e) => setForm({ ...form, status: e.target.value, received_on: e.target.value === "received" ? localToday2() : "", paid_on: e.target.value === "paid" ? localToday2() : form.kind === "advance" ? form.paid_on : "" }) }, h9("option", { value: "pending" }, form.kind === "expense" ? "\u5F85\u4ED8" : "\u5F85\u6536"), h9("option", { value: form.kind === "expense" ? "paid" : "received" }, form.kind === "expense" ? "\u5DF2\u4ED8" : "\u5DF2\u6536"))), input3("occurred_on", "\u8D39\u7528\u53D1\u751F\u65E5", "date"), input3("due_on", form.kind === "advance" ? "\u7EA6\u5B9A\u57AB\u4ED8\u56DE\u6536\u65E5\uFF08\u53EF\u7559\u7A7A\uFF09" : form.kind === "expense" ? "\u7EA6\u5B9A\u4ED8\u6B3E\u65E5\uFF08\u53EF\u7559\u7A7A\uFF09" : "\u7EA6\u5B9A\u6536\u6B3E\u65E5\uFF08\u53EF\u7559\u7A7A\uFF09", "date"), form.status === "received" && input3("received_on", "\u5B9E\u9645\u5230\u8D26\u65E5", "date"), (form.status === "paid" || form.kind === "advance") && input3("paid_on", "\u5B9E\u9645\u4ED8\u6B3E/\u57AB\u4ED8\u65E5", "date"), h9("label", null, "\u8D39\u7528\u5173\u8054\u6848\u4EF6", h9("select", { value: form.case_id, disabled: !!form.source_key && form.source_type === "case", "aria-label": "\u8D39\u7528\u5173\u8054\u6848\u4EF6", onChange: (e) => change("case_id", e.target.value) }, h9("option", { value: "" }, "\u4E0D\u5173\u8054\u6848\u4EF6"), cases.map((r) => h9("option", { key: r.id, value: r.id }, r.title)))), h9("label", null, "\u8D39\u7528\u6765\u6E90", h9("select", { value: form.source_type, disabled: !!form.source_key, "aria-label": "\u8D39\u7528\u6765\u6E90", onChange: (e) => change("source_type", e.target.value) }, Object.entries(sourceName).map(([k, l]) => h9("option", { key: k, value: k }, l)))), input3("source_id", "\u6765\u6E90\u7F16\u53F7\uFF08\u53EF\u7559\u7A7A\uFF09"), h9("label", { className: "jc-wide" }, "\u8D39\u7528\u5907\u6CE8", h9("textarea", { "aria-label": "\u8D39\u7528\u5907\u6CE8", value: form.notes, onChange: (e) => change("notes", e.target.value), rows: 2 }))), h9("div", { className: "jc-actions", style: { marginTop: 18 } }, h9("button", { className: "jc-primary", type: "submit", disabled: busy }, "\u4FDD\u5B58\u8D39\u7528"), button5("\u53D6\u6D88\u767B\u8BB0", () => {
      setForm(null);
      setError("");
      setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672A\u65B0\u589E\u8D39\u7528");
    }, busy))),
    receipt && h9("section", { className: "jc-form", role: "dialog", "aria-label": "\u786E\u8BA4\u5B9E\u9645\u6536\u4ED8" }, h9("h2", null, receipt.row.kind === "expense" ? "\u767B\u8BB0\u5B9E\u9645\u4ED8\u6B3E" : "\u767B\u8BB0\u5B9E\u9645\u5230\u8D26"), h9("p", null, `${receipt.row.name} \xB7 ${moneyOf(receipt.row.amount_cents)}\u5143`), h9("label", null, "\u5B9E\u9645\u6536\u4ED8\u65E5\u671F", h9("input", { type: "date", "aria-label": "\u5B9E\u9645\u6536\u4ED8\u65E5\u671F", value: receipt.date, onChange: (e) => setReceipt({ ...receipt, date: e.target.value }) })), h9("div", { className: "jc-actions", style: { marginTop: 14 } }, button5("\u786E\u8BA4\u6536\u4ED8", () => run(async () => {
      await call2("fees/state", { id: receipt.row.id, expected_revision: receipt.row.revision, status: receipt.row.kind === "expense" ? "paid" : "received", ...receipt.row.kind === "expense" ? { paid_on: receipt.date } : { received_on: receipt.date } });
      setReceipt(null);
      setNotice("\u5B9E\u9645\u6536\u4ED8\u5DF2\u767B\u8BB0\uFF0C\u7EDF\u8BA1\u5DF2\u66F4\u65B0");
    }), busy, { className: "jc-primary" }), button5("\u53D6\u6D88", () => setReceipt(null), busy))),
    remove && h9("section", { className: "jc-form", role: "dialog", "aria-label": "\u786E\u8BA4\u5220\u9664\u8D39\u7528" }, h9("p", null, `\u5220\u9664\u201C${remove.name}\u201D ${moneyOf(remove.amount_cents)}\u5143\uFF1F\u5BF9\u5E94\u7EDF\u8BA1\u5C06\u91CD\u65B0\u8BA1\u7B97\u3002`), h9("div", { className: "jc-actions" }, button5("\u786E\u8BA4\u5220\u9664\u8D39\u7528", () => run(async () => {
      await call2("fees/delete", { id: remove.id, expected_revision: remove.revision });
      setRemove(null);
      setNotice("\u8D39\u7528\u5DF2\u5220\u9664\uFF0C\u7EDF\u8BA1\u5DF2\u66F4\u65B0");
    }), busy), button5("\u53D6\u6D88", () => setRemove(null), busy))),
    tab === "revenue" && summary && h9("section", null, h9(LineChart, { title: "\u6708\u5EA6\u5B9E\u6536\u8D8B\u52BF", rows: summary.months, series: [{ key: "received_yuan", name: "\u5B9E\u6536\u5F8B\u5E08\u8D39\u7B49" }] }), h9("p", { className: "jc-muted" }, summary.paid_basis), !rows2.length && h9("p", { className: "jc-muted" }, "\u8FD8\u6CA1\u6709\u8D39\u7528\u8BB0\u5F55\u3002\u70B9\u51FB\u201C\u767B\u8BB0\u8D39\u7528\u201D\u8BB0\u5F55\u7B2C\u4E00\u7B14\u6536\u5165\u3001\u652F\u51FA\u6216\u57AB\u4ED8\u6B3E\u3002")),
    tab === "ledger" && h9("div", { style: { overflowX: "auto" } }, h9(CounterpartyGraphPanel, { call: call2, caseId }), rows2.length ? h9("table", { "aria-label": "\u8D39\u7528\u53F0\u8D26" }, h9("thead", null, h9("tr", null, ["\u8D39\u7528\u540D\u76EE", "\u91D1\u989D\uFF08\u5143\uFF09", "\u6536\u4ED8\u72B6\u6001 / \u65E5\u671F", "\u6765\u6E90 / \u6848\u4EF6", "\u64CD\u4F5C"].map((l) => h9("th", { key: l }, l)))), h9("tbody", null, rows2.map((r) => h9("tr", { key: r.id, "data-fee-id": r.id, ...locatedFeeId === r.id ? { "aria-label": "\u5B9A\u4F4D\u8D39\u7528", style: { background: "var(--ds-accent-soft)" } } : {} }, h9("td", null, r.name, h9("div", { className: "jc-muted" }, kindName[r.kind])), h9("td", null, moneyOf(r.amount_cents)), h9("td", null, r.status === "pending" ? r.kind === "expense" ? "\u5F85\u4ED8" : "\u5F85\u6536" : r.status === "paid" ? "\u5DF2\u4ED8" : "\u5DF2\u6536", h9("div", { className: "jc-muted" }, r.received_on || r.paid_on || "\u65E5\u671F\u5F85\u8865\u5145"), r.due_on && h9("div", { className: "jc-muted" }, `${r.kind === "advance" ? "\u7EA6\u5B9A\u56DE\u6536" : "\u7EA6\u5B9A\u6536\u4ED8"} ${r.due_on}`)), h9("td", null, sourceName[r.source_type] || r.source_type, h9("div", { className: "jc-muted" }, caseName(r.case_id)), r.source_key && ["consultation", "case"].includes(r.source_type) && button5(r.source_type === "consultation" ? "\u67E5\u770B\u54A8\u8BE2" : "\u67E5\u770B\u6848\u4EF6", () => {
      const dest = r.source_type === "consultation" ? "case-consultations" : "juscite-cases-workbench";
      const tgt = r.source_type === "consultation" ? { sourceId: r.source_id } : { caseId: r.source_id };
      if (!onNavigateApplication || onNavigateApplication(dest, tgt) === false) setError("\u6765\u6E90\u9875\u9762\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
    }, busy)), h9("td", null, h9("div", { className: "jc-actions" }, button5(r.status === "pending" ? r.kind === "expense" ? "\u767B\u8BB0\u4ED8\u6B3E" : "\u767B\u8BB0\u5230\u8D26" : r.kind === "expense" ? "\u6539\u4E3A\u5F85\u4ED8" : "\u6539\u4E3A\u5F85\u6536", () => toggle2(r), busy), button5("\u7F16\u8F91", () => setForm({ ...r, amount: moneyOf(r.amount_cents) }), busy), button5("\u5220\u9664", () => setRemove(r), busy))))))) : h9("p", { className: "jc-muted" }, "\u5F53\u524D\u8303\u56F4\u6CA1\u6709\u8D39\u7528\u8BB0\u5F55\uFF0C\u53EF\u70B9\u51FB\u201C\u767B\u8BB0\u8D39\u7528\u201D\u65B0\u5EFA\u3002")),
    summary?.undated_count > 0 && h9("p", { className: "jc-muted" }, `${summary.undated_count}\u6761\u8BB0\u5F55\u7F3A\u5C11\u53D1\u751F\u6216\u57AB\u4ED8\u65E5\u671F\uFF0C\u8BF7\u5728\u53F0\u8D26\u8865\u9F50\uFF0C\u907F\u514D\u7EDF\u8BA1\u5E74\u4EFD\u7F3A\u5931\u3002`),
    summary && h9("p", { className: "jc-muted" }, summary.boundary)
  );
}
function StatisticsPage({ navigationTarget } = {}) {
  const [data, setData] = useState11(null), [cases, setCases] = useState11([]), [caseId, setCaseId] = useState11(""), [year, setYear] = useState11(""), [tab, setTab] = useState11(navigationTarget?.section === "history" ? "history" : "overview"), [error, setError] = useState11(""), [procedures, setProcedures] = useState11({});
  const request = useRef6(0), procName = (id) => procedures[id] || id;
  useEffect11(() => {
    if (navigationTarget?.section === "history") setTab("history");
  }, [navigationTarget]);
  useEffect11(() => {
    call2("/v1/dsh/plugin-api/api/juscite-cases/workbench/meta").then((v) => setProcedures(v.procedures)).catch((e) => setError(e.message));
  }, []);
  useEffect11(() => {
    const seq = ++request.current, q = new URLSearchParams();
    if (caseId) q.set("case_id", caseId);
    if (year) q.set("year", year);
    call2("statistics?" + q).then((v) => seq === request.current && setData(v)).catch((e) => seq === request.current && setError(e.message));
    call2("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases").then((v) => setCases(v.cases)).catch((e) => setError(e.message));
  }, [year, caseId]);
  const change = (setter, v) => {
    request.current++;
    setData(null);
    setError("");
    setter(v);
  };
  const cards = data && [["\u6536\u6848\uFF08\u4EF6\uFF09", data.cards.opened, "\u6309\u6536\u6848\u65E5"], ["\u5B9E\u6536\u5F8B\u5E08\u8D39\u7B49\uFF08\u5143\uFF09", data.cards.received_yuan, "\u6309\u5230\u8D26\u65E5\uFF0C\u4E0D\u542B\u57AB\u4ED8\u6536\u56DE"], ["\u5F8B\u5E08\u8D39\u7B49\u5F85\u6536\uFF08\u5143\uFF09", data.cards.pending_yuan, "\u6309\u8D39\u7528\u53D1\u751F\u5E74\uFF0C\u5F53\u524D\u4F59\u989D"], ["\u57AB\u4ED8\u6B3E\u5F85\u6536\uFF08\u5143\uFF09", data.cards.advances_yuan, "\u6309\u57AB\u4ED8\u53D1\u751F\u5E74\uFF0C\u5F53\u524D\u4F59\u989D"]];
  return h9(
    "div",
    { className: "jc-calc", "data-statistics-workbench": true },
    h9("style", null, style + financeStyle),
    h9("h1", null, "\u4E1A\u52A1\u7EDF\u8BA1"),
    h9("p", { className: "jc-muted" }, "\u4EE5\u73B0\u6709\u6848\u4EF6\u4E0E\u8D39\u7528\u53F0\u8D26\u8BA1\u7B97\uFF0C\u7F3A\u5931\u65E5\u671F\u4E0D\u731C\u6D4B\u5F52\u5E74\u3002"),
    h9("div", { className: "jc-fields", style: { maxWidth: 850, marginTop: 20 } }, h9("label", null, "\u7EDF\u8BA1\u5E74\u4EFD", h9("select", { "aria-label": "\u7EDF\u8BA1\u5E74\u4EFD", value: year, onChange: (e) => change(setYear, e.target.value) }, h9("option", { value: "" }, "\u5168\u90E8\u5E74\u4EFD"), [.../* @__PURE__ */ new Set([...data?.years || [], ...year ? [year] : []])].sort().reverse().map((v) => h9("option", { key: v, value: v }, v + "\u5E74")))), h9("label", null, "\u7EDF\u8BA1\u6848\u4EF6\u8303\u56F4", h9("select", { "aria-label": "\u7EDF\u8BA1\u6848\u4EF6\u8303\u56F4", value: caseId, onChange: (e) => change(setCaseId, e.target.value) }, h9("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6\u53CA\u672A\u5173\u8054\u8D39\u7528"), cases.map((r) => h9("option", { key: r.id, value: r.id }, r.title))))),
    h9("div", { className: "jc-tabs", role: "tablist", "aria-label": "\u7EDF\u8BA1\u7EF4\u5EA6" }, [["overview", "\u7EFC\u5408\u6982\u89C8"], ["history", "\u5386\u5E74\u8D8B\u52BF"], ["sources", "\u6848\u6E90\u8F6C\u5316"], ["structure", "\u6848\u4EF6\u7ED3\u6784"], ["workload", "\u5DE5\u4F5C\u8D1F\u8377"]].map(([k, l]) => button5(l, () => setTab(k), false, { key: k, role: "tab", "aria-selected": tab === k }))),
    error && h9("p", { role: "alert", className: "jc-alert" }, error),
    !data && !error && h9("p", { className: "jc-muted" }, "\u6B63\u5728\u6309\u6240\u9009\u8303\u56F4\u7EDF\u8BA1\u2026"),
    data && h9(
      "div",
      null,
      h9("p", { className: "jc-muted" }, `${year || "\u5168\u90E8\u5E74\u4EFD"} \xB7 ${caseId ? cases.find((r) => r.id === caseId)?.title || "\u6240\u9009\u6848\u4EF6" : "\u5168\u90E8\u6848\u4EF6"} \xB7 \u622A\u81F3 ${data.as_of}`),
      ["overview", "history"].includes(tab) && h9(MetricCards, { rows: cards }),
      tab === "overview" && h9("div", { className: "jc-charts" }, h9(BarList, { title: "\u672C\u8303\u56F4\u6848\u4EF6\u72B6\u6001", rows: [{ label: "\u5168\u90E8\u6848\u4EF6", count: data.overview.cases }, { label: "\u5728\u529E\u6848\u4EF6", count: data.overview.active }, { label: "\u5DF2\u7ED3/\u5F52\u6863", count: data.overview.closed }] }), h9(BarList, { title: "\u6536\u6848\u7A0B\u5E8F\u5206\u5E03", rows: data.structure.procedure.map((r) => ({ ...r, label: procName(r.label) })) })),
      tab === "history" && h9("section", null, h9("div", { className: "jc-charts" }, h9(LineChart, { title: "\u5386\u5E74\u6536\u6848\u4E0E\u7ED3\u6848", rows: data.annual, unit: "\u4EF6", series: [{ key: "opened", name: "\u6536\u6848" }, { key: "closed", name: "\u7ED3\u6848" }] }), h9(LineChart, { title: "\u5386\u5E74\u5B9E\u6536\u4E0E\u5F53\u524D\u672A\u6536\u4F59\u989D", rows: data.annual, series: [{ key: "received_yuan", name: "\u5B9E\u6536" }, { key: "total_pending_yuan", name: "\u5F53\u524D\u672A\u6536\u4F59\u989D\uFF08\u542B\u57AB\u4ED8\uFF09" }] })), h9("div", { style: { overflowX: "auto" } }, h9("table", { "aria-label": "\u5E74\u5EA6\u4E1A\u52A1\u660E\u7EC6" }, h9("thead", null, h9("tr", null, ["\u5E74\u4EFD", "\u6536\u6848", "\u7ED3\u6848", "\u5B9E\u6536\u5F8B\u5E08\u8D39\u7B49", "\u5F8B\u5E08\u8D39\u7B49\u5F85\u6536", "\u57AB\u4ED8\u6B3E\u5F85\u6536", "\u603B\u672A\u6536\u4F59\u989D"].map((l) => h9("th", { key: l }, l)))), h9("tbody", null, data.annual.map((r) => h9("tr", { key: r.year }, ["year", "opened", "closed", "received_yuan", "pending_yuan", "advances_yuan", "total_pending_yuan"].map((k) => h9("td", { key: k }, r[k]))))))), !data.annual.length && h9("p", { className: "jc-muted" }, "\u8BE5\u5E74\u4EFD\u6CA1\u6709\u5E26\u65E5\u671F\u7684\u4E1A\u52A1\u8BB0\u5F55\u3002")),
      tab === "sources" && h9("section", null, h9("h2", null, "\u6848\u6E90\u8F6C\u5316"), data.source_conversion.status === "AVAILABLE" ? h9("div", null, h9(MetricCards, { rows: [["\u767B\u8BB0\u7EBF\u7D22\uFF08\u6761\uFF09", data.source_conversion.denominator, "\u5B9E\u9645\u6848\u6E90\u8BB0\u5F55\u5206\u6BCD"], ["\u5DF2\u59D4\u6258\uFF08\u6761\uFF09", data.source_conversion.converted, "\u5B8C\u6210\u59D4\u6258\u8F6C\u6362\u5E76\u5173\u8054\u6848\u4EF6"], ["\u59D4\u6258\u8F6C\u5316\u7387", data.source_conversion.conversion_percent === null ? "\u2014" : data.source_conversion.conversion_percent + "%", "\u5DF2\u59D4\u6258 \xF7 \u5B9E\u9645\u7EBF\u7D22"], ["\u903E\u671F\u8DDF\u8FDB\uFF08\u6761\uFF09", data.source_conversion.overdue, "\u4ECD\u5728\u8054\u7CFB\u4E14\u5DF2\u8D85\u8FC7\u7EA6\u5B9A\u8DDF\u8FDB\u65E5"]] }), h9(BarList, { title: "\u6848\u6E90\u9636\u6BB5\u5206\u5E03", rows: Object.entries(data.source_conversion.stages).map(([k, count]) => ({ label: data.source_conversion.stage_labels[k] || k, count })) }), !data.source_conversion.denominator && h9("p", { className: "jc-muted" }, "\u5F53\u524D\u8303\u56F4\u5C1A\u65E0\u7EBF\u7D22\u8BB0\u5F55\uFF0C\u4E0D\u8BA1\u7B97\u8F6C\u5316\u7387\uFF1B\u6848\u4EF6\u6570\u91CF\u4E0D\u80FD\u66FF\u4EE3\u6848\u6E90\u5206\u6BCD\u3002"), h9("p", { className: "jc-muted" }, data.source_conversion.boundary)) : h9("p", { className: "jc-muted" }, data.source_conversion.reason)),
      tab === "structure" && h9("div", { className: "jc-charts" }, h9(BarList, { title: "\u6848\u7531\u5206\u5E03", rows: data.structure.cause }), h9(BarList, { title: "\u7A0B\u5E8F\u5206\u5E03", rows: data.structure.procedure.map((r) => ({ ...r, label: procName(r.label) })) }), h9(BarList, { title: "\u53D7\u7406\u673A\u5173\u5206\u5E03", rows: data.structure.court }), h9(BarList, { title: "\u59D4\u6258\u4EBA\u5206\u5E03", rows: data.structure.client })),
      tab === "workload" && h9("section", null, h9("p", { className: "jc-muted" }, "\u6309\u5F53\u524D\u5728\u529E\u6848\u4EF6\u53CA\u627F\u529E\u4EBA\u5206\u5E03\uFF1B\u5E74\u4EFD\u7B5B\u9009\u4F9D\u636E\u6536\u6848\u65E5\uFF0C\u672A\u767B\u8BB0\u627F\u529E\u4EBA\u5355\u72EC\u5217\u51FA\u3002"), h9(BarList, { title: "\u5728\u529E\u6848\u4EF6\u5DE5\u4F5C\u8D1F\u8377", rows: data.workload })),
      h9("p", { className: "jc-muted" }, data.boundary),
      (data.undated.cases > 0 || data.undated.fees > 0) && h9("p", { className: "jc-muted" }, `\u7F3A\u5C11\u6536\u6848\u65E5\u7684\u6848\u4EF6 ${data.undated.cases}\u4EF6\uFF1B\u7F3A\u5C11\u53D1\u751F\u65E5\u7684\u8D39\u7528 ${data.undated.fees}\u6761\u3002${data.annual_undated_policy}`)
    )
  );
}
var CALC_SLOTS = [
  ["juscite-calculators", "calculators", "\u6CD5\u5F8B\u8BA1\u7B97\u5668", "deadlines", 20, CalculatorPage],
  ["juscite-revenue", "revenue", "\u8425\u6536\u5206\u6790", "deadlines", 10, RevenuePage],
  ["juscite-statistics", "statistics", "\u4E1A\u52A1\u7EDF\u8BA1", "cases", 30, StatisticsPage],
  ["calc-dunning", "calc-dunning", "\u5206\u7EA7\u50AC\u544A", "cases", 32, () => h9(DunningPanel, { call: call2, css: style + financeStyle })],
  ["calc-invoices", "calc-invoices", "\u5185\u90E8\u8D26\u5355", "cases", 33, () => h9(InvoicePanel, { call: call2, css: style + financeStyle })],
  ["bank-import", "bank-import", "\u6D41\u6C34\u5BFC\u5165", "cases", 34, () => h9(BankImportPanel, { style, call: call2 })],
  ["invoice-preview", "invoice-preview", "\u53D1\u7968\u89E3\u6790", "cases", 35, () => h9(InvoicePreviewPanel, { style, call: call2 })]
];
function registerCalcSlots(ctx) {
  const register = (decl, render) => typeof ctx.effect === "function" ? ctx.effect(() => ctx.slots.register(decl, render)) : ctx.slots.register(decl, render);
  for (const [key2, id, label, category, order, component] of CALC_SLOTS) {
    register({ name: "sidebar.pages", key: key2, id, scope: "application", category, order, label }, (ownerProps) => h9(component, { activeThreadId: ownerProps?.activeThreadId, navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication }));
  }
}

// plugins/dsh-engine/legal/client/citation-audit-panel.js
var import_react11 = __toESM(require("react"), 1);
var h10 = import_react11.default.createElement;
var button6 = "rounded-md border border-ds-border px-2 py-1 disabled:opacity-60";
var field3 = "rounded-md border border-ds-border bg-ds-surface px-2 py-1";
function AuditReportView({ report, capabilities, busy, command }) {
  const counts = report.objective.counts;
  return h10(
    "div",
    { className: "space-y-3", "aria-live": "polite" },
    h10("p", null, "\u62A5\u544A ", report.id, " \xB7 \u7248\u672C ", report.revision, " \xB7 ", { running: "\u6838\u7A3F\u4E2D", completed: "\u6838\u7A3F\u5B8C\u6210", failed: "\u6838\u7A3F\u5931\u8D25", cancelled: "\u5DF2\u505C\u6B62", interrupted: "\u8FD0\u884C\u5DF2\u4E2D\u65AD" }[report.status], report.limit === "round_limit" ? " \xB7 \u5DF2\u8FBE\u4E09\u8F6E\u4E0A\u9650" : report.limit === "budget_limit" ? " \xB7 \u8C03\u7528\u9884\u7B97\u8017\u5C3D" : ""),
    report.status === "running" && h10("button", { className: button6, disabled: busy, onClick: () => void command("cancel", { runId: report.id }) }, "\u505C\u6B62\u6838\u7A3F"),
    h10(
      "div",
      { className: "grid gap-4 md:grid-cols-2" },
      h10(
        "section",
        { "aria-label": "\u5BA2\u89C2\u6838\u5BF9" },
        h10("h2", null, "\u5BA2\u89C2\u6838\u5BF9"),
        h10(
          "p",
          { className: report.objective.status === "unavailable" || counts?.unverified || counts?.mismatch ? "border-l-4 border-red-600 pl-2" : "" },
          report.objective.message || (report.objective.status === "checked" ? "\u5DF2\u5B9E\u9645\u6838\u5BF9 " + counts.matched + " \xB7 \u65E0\u6CD5\u6838\u5BF9 " + counts.unverified + " \xB7 \u4E0D\u5339\u914D " + counts.mismatch : "\u7B49\u5F85\u6838\u5BF9")
        ),
        ...report.objective.findings.map((row2) => h10(
          "article",
          { key: row2.id, className: "border-b border-ds-border py-1" },
          h10("p", null, { matched: "\u5DF2\u5B9E\u9645\u6838\u5BF9", unverified: "\u65E0\u6CD5\u6838\u5BF9", mismatch: "\u4E0D\u5339\u914D" }[row2.category], " \xB7 ", row2.reason),
          h10("p", null, row2.original || row2.occurrence?.text, " \u2192 ", row2.observed, " ", row2.sourceLocation),
          ...[["accept", "\u91C7\u7EB3"], ["reject", "\u9A73\u56DE"]].map(([decision, label]) => h10("button", { key: decision, className: button6, disabled: busy || !capabilities.humanReviewAvailable || report.status === "running", onClick: () => void command("review", { runId: report.id, findingId: row2.id, decision }) }, label))
        )),
        report.objective.findings.length > 0 && !capabilities.humanReviewAvailable && h10("p", null, "\u8BF7\u4F7F\u7528\u6587\u4E66\u6539\u52A8\u5361\u88C1\u5B9A\u3002")
      ),
      h10(
        "section",
        { "aria-label": "\u4E3B\u89C2\u8BC4\u5206" },
        h10("h2", null, "\u4E3B\u89C2\u8BC4\u5206"),
        report.subjective.message && h10("p", null, report.subjective.message),
        report.subjective.recommendation && h10("p", null, "\u5E73\u5747\u5206 ", report.subjective.average, "/5 \xB7 ", { verify: "\u5EFA\u8BAE\u8865\u5145\u6838\u9A8C", revise: "\u5EFA\u8BAE\u4FEE\u8BA2", ready_for_review: "\u5EFA\u8BAE\u63D0\u4EA4\u5F8B\u5E08\u5BA1\u9605" }[report.subjective.recommendation]),
        ...report.subjective.scores.map((row2) => h10("p", { key: row2.dimension }, row2.dimension, " ", row2.score, "/5 \xB7 ", row2.reason)),
        ...report.rounds.flatMap((round) => round.results.map((row2) => h10("p", { key: round.round + row2.role }, "\u7B2C ", round.round, " \u8F6E \xB7 ", row2.role, " \xB7 ", row2.error || row2.suggestions?.join("\uFF1B")))),
        report.bestCandidate && h10("details", null, h10("summary", null, "\u6700\u4F73\u5019\u9009"), h10("p", { className: "whitespace-pre-wrap" }, report.bestCandidate.candidate))
      )
    )
  );
}
function CitationAuditPanel({ auditRequest: auditRequest2 }) {
  const [documents, setDocuments] = import_react11.default.useState([]), [capabilities, setCapabilities] = import_react11.default.useState({});
  const [documentId, setDocumentId] = import_react11.default.useState(""), [revision, setRevision] = import_react11.default.useState(""), [mode, setMode] = import_react11.default.useState("score");
  const [sourceRefs, setSourceRefs] = import_react11.default.useState(""), [model, setModel] = import_react11.default.useState(""), [budget, setBudget] = import_react11.default.useState(12);
  const [scoreConsent, setScoreConsent] = import_react11.default.useState(false), [report, setReport] = import_react11.default.useState(null), [busy, setBusy] = import_react11.default.useState(false), [error, setError] = import_react11.default.useState("");
  import_react11.default.useEffect(() => {
    let active = true;
    Promise.all([auditRequest2("docs/documents?limit=100"), auditRequest2("legal/citation-audits/capabilities")]).then(([value, available]) => {
      if (active) {
        setDocuments(value.documents);
        setCapabilities(available);
      }
    }).catch((e) => {
      if (active) setError(e.message);
    });
    return () => {
      active = false;
    };
  }, []);
  import_react11.default.useEffect(() => {
    if (report?.status !== "running") return;
    let active = true;
    const timer = setTimeout(() => {
      auditRequest2("legal/citation-audits/status?" + new URLSearchParams({ runId: report.id })).then((v) => {
        if (active) setReport(v);
      }).catch((e) => {
        if (active) setError(e.message);
      });
    }, 800);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [report]);
  const command = async (name, body) => {
    setBusy(true);
    setError("");
    try {
      setReport(await auditRequest2("legal/citation-audits/" + name, body));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return h10(
    "section",
    { className: "space-y-3 p-4", "aria-label": "\u6CD5\u5F8B\u6838\u7A3F", "data-citation-audit": true },
    h10("h1", { className: "text-lg font-semibold" }, "\u6CD5\u5F8B\u6838\u7A3F"),
    h10(
      "form",
      { className: "flex flex-wrap items-end gap-3", onSubmit: (e) => {
        e.preventDefault();
        void command("start", { documentId, revision: Number(revision), mode, model, scoreConsent, budget: Number(budget), sourceRefs: sourceRefs.split(",").map((v) => v.trim()).filter(Boolean) });
      } },
      h10("label", null, "\u6587\u7A3F ", h10("select", { required: true, className: field3, value: documentId, onChange: (e) => {
        const id = e.target.value;
        setDocumentId(id);
        setRevision(documents.find((i) => i.id === id)?.revision ?? "");
        setScoreConsent(false);
      } }, h10("option", { value: "" }, "\u9009\u62E9\u6587\u7A3F"), ...documents.map((i) => h10("option", { key: i.id, value: i.id }, i.title)))),
      h10("label", null, "\u7248\u672C ", h10("input", { type: "number", min: 1, required: true, className: field3, value: revision, onChange: (e) => {
        setRevision(e.target.value);
        setScoreConsent(false);
      } })),
      h10("label", null, "\u6A21\u5F0F ", h10("select", { className: field3, value: mode, onChange: (e) => setMode(e.target.value) }, h10("option", { value: "score" }, "\u4E24\u5C42\u8BC4\u5206"), h10("option", { value: "adversarial", disabled: !capabilities.adversarial }, "\u6DF1\u5165\u6838\u7A3F"))),
      h10("label", null, "\u6A21\u578B ", h10("input", { className: field3, value: model, onChange: (e) => {
        setModel(e.target.value);
        setScoreConsent(false);
      } })),
      h10("label", null, "\u8C03\u7528\u9884\u7B97 ", h10("input", { type: "number", min: 1, max: 12, required: true, className: field3, value: budget, onChange: (e) => setBudget(e.target.value) })),
      h10("label", null, "\u6CD5\u6E90\u7248\u672C\u5F15\u7528 ", h10("input", { className: field3, placeholder: "\u7528\u9017\u53F7\u5206\u9694", value: sourceRefs, onChange: (e) => setSourceRefs(e.target.value) })),
      h10("label", null, h10("input", { type: "checkbox", checked: scoreConsent, onChange: (e) => setScoreConsent(e.target.checked) }), "\u5141\u8BB8\u5C06\u6240\u9009\u6587\u7A3F\u7248\u672C\u63D0\u4EA4\u7ED9\u8BE5\u8BC4\u5206\u6A21\u578B"),
      h10("button", { className: button6, disabled: busy || report?.status === "running" }, "\u5F00\u59CB\u6838\u7A3F")
    ),
    !capabilities.adversarial && h10("p", { className: "text-ds-muted" }, "\u6DF1\u5165\u6838\u7A3F\u4E0D\u53EF\u7528\uFF08P10-W04 \u9694\u79BB\u5B50\u4EFB\u52A1\u672A\u63A5\u5165\uFF09"),
    error && h10("p", { role: "alert" }, error),
    report && h10(AuditReportView, { report, capabilities, busy, command })
  );
}

// plugins/dsh-engine/legal/client/legal-sidecar-panel.js
var import_react12 = __toESM(require("react"), 1);
var h11 = import_react12.default.createElement;
var button7 = "rounded-md border border-ds-border px-2 py-1 disabled:opacity-60";
var field4 = "rounded-md border border-ds-border bg-ds-surface px-2 py-1";
function SidecarResearchSection({ query: query2, setQuery, asOf, setAsOf, busy, request, runSearch, research, setPlan, setIntegrity, integrity, plan, search, segment, setSegment, verification, setVerification }) {
  const reviewCard = (card, uncertain) => h11(
    "article",
    { key: card.segment_id, className: "border-b border-ds-border py-2" },
    h11("h3", null, card.title, " ", card.article_label ?? card.heading),
    h11("p", null, uncertain ? "\u5F85\u6838\u5019\u9009" : "\u7814\u7A76\u8BC1\u636E\u5019\u9009", " \xB7 ", card.temporal_classification, " \xB7 ", card.status),
    h11("p", null, card.excerpt),
    h11("p", null, card.official_source, " \xB7 ", card.receipt_id),
    h11("p", null, "\u5173\u8054\u4E49\u52A1 ", search.obligation_coverage.filter((r) => r.evidence_segment_ids.includes(card.segment_id)).map((r) => r.obligation_id).join("\u3001") || "\u65E0"),
    (card.extraction_review_required || card.temporal_review_required) && h11("p", null, "\u9700\u590D\u6838", card.extraction_warnings.length ? " \xB7 " + card.extraction_warnings.join("\u3001") : ""),
    h11("button", { className: button7, disabled: busy, onClick: () => void research("get_segment", { release_id: card.release_id, segment_id: card.segment_id }, (r) => {
      setSegment(r);
      setVerification(null);
    }) }, "\u8BFB\u53D6\u8BC1\u636E\u6BB5")
  );
  return h11(
    "section",
    { "aria-label": "\u56FA\u5B9A\u7248\u672C\u8BC1\u636E\u68C0\u7D22", className: "space-y-2" },
    h11(
      "form",
      { onSubmit: (e) => {
        e.preventDefault();
        if (!busy && request.query) void runSearch();
      } },
      h11("label", null, "\u68C0\u7D22\u8BCD ", h11("input", { className: field4, value: query2, maxLength: 8e3, onChange: (e) => setQuery(e.target.value) })),
      h11("label", null, "\u67E5\u8BE2\u65F6\u70B9 ", h11("input", { className: field4, type: "date", value: asOf, onChange: (e) => setAsOf(e.target.value) })),
      h11("button", { className: button7, type: "submit", disabled: busy || !request.query }, "\u68C0\u7D22"),
      h11("button", { className: button7, type: "button", disabled: busy || !request.query, onClick: () => void research("query_plan", request, setPlan) }, "\u67E5\u770B\u672C\u6B21\u67E5\u8BE2\u8BA1\u5212")
    ),
    h11("button", { className: button7, disabled: busy, onClick: () => void research("verify_release", {}, setIntegrity) }, "\u6838\u9A8C\u53D1\u5E03\u4EF6\u8D44\u4EA7"),
    integrity && h11("p", { role: "status" }, "\u8D44\u4EA7\u5B8C\u6574\u6027\u5DF2\u6838\u9A8C \xB7 ", integrity.release_id),
    plan && h11("details", null, h11("summary", null, "\u67E5\u8BE2\u8BA1\u5212 ", plan.plan_id), h11("p", null, plan.query, " \xB7 ", plan.route, plan.as_of ? " \xB7 " + plan.as_of : ""), h11("ul", null, ...plan.obligations.map((r) => h11("li", { key: r.id }, r.id, " \xB7 ", r.required ? "\u5FC5\u9700" : "\u53EF\u9009", " \xB7 ", r.query_cues.join("\u3001"))))),
    search && h11(
      import_react12.default.Fragment,
      null,
      h11("section", { "aria-label": "\u8BC1\u636E\u5361" }, ...search.evidence.length || search.uncertain_evidence.length ? [...search.evidence.map((c) => reviewCard(c, false)), ...search.uncertain_evidence.map((c) => reviewCard(c, true))] : [h11("p", { key: "empty" }, "\u6B64\u7248\u672C\u672A\u627E\u5230\u8BC1\u636E\u5019\u9009\u3002")]),
      h11(
        "section",
        { "aria-label": "\u4E49\u52A1\u8986\u76D6\u4E0E\u7F3A\u53E3" },
        ...search.obligation_coverage.map((r) => h11("p", { key: r.obligation_id }, r.obligation_id, " \xB7 ", r.required ? "\u5FC5\u9700" : "\u53EF\u9009", " \xB7 ", { covered: "\u673A\u68B0\u8986\u76D6", uncertain: "\u5F85\u6838", gap: "\u7F3A\u53E3" }[r.status], r.evidence_segment_ids.length ? " \xB7 " + r.evidence_segment_ids.join("\u3001") : "")),
        ...search.gaps.map((r) => h11("p", { key: r.code + (r.obligation_id ?? "") }, r.message, " \xB7 ", r.code)),
        ...search.notices.map((n) => h11("p", { key: n }, n))
      )
    ),
    segment && h11(
      "section",
      { "aria-label": "\u8BC1\u636E\u6BB5\u548C\u56DE\u6267" },
      h11("p", null, segment.title, " \xB7 ", segment.article_label ?? segment.heading, " \xB7 ", segment.official_source),
      segment.page_start != null && h11("p", null, "\u9875 ", segment.page_start, "\u2013", segment.page_end ?? segment.page_start),
      segment.paragraph_start != null && h11("p", null, "\u6BB5 ", segment.paragraph_start, "\u2013", segment.paragraph_end ?? segment.paragraph_start),
      h11("p", { className: "whitespace-pre-wrap" }, segment.text),
      segment.truncated && h11("p", null, "\u5DF2\u622A\u65AD \xB7 \u6458\u8981\u4ECD\u5BF9\u5E94\u5B8C\u6574\u8BC1\u636E\u6BB5"),
      h11("p", null, "\u5B8C\u6574\u6BB5 SHA-256 ", segment.segment_sha256),
      h11("button", { className: button7, disabled: busy, onClick: () => void research("verify_segment", { segment_id: segment.segment_id, receipt_id: segment.receipt_id }, setVerification) }, "\u6838\u9A8C\u6B64\u56DE\u6267"),
      verification && h11("p", { role: "status" }, verification.valid ? "\u6BB5\u548C\u56DE\u6267\u5DF2\u6838\u9A8C" : "\u6838\u9A8C\u5931\u8D25 \xB7 " + verification.reason)
    )
  );
}
function LegalSidecarPanel({ auditRequest: auditRequest2 }) {
  const [inputs, setInputs] = import_react12.default.useState([]), [selected, setSelected] = import_react12.default.useState(""), [built, setBuilt] = import_react12.default.useState(null), [active, setActive] = import_react12.default.useState(null);
  const [busy, setBusy] = import_react12.default.useState(false), [error, setError] = import_react12.default.useState(""), [query2, setQuery] = import_react12.default.useState(""), [asOf, setAsOf] = import_react12.default.useState("");
  const [search, setSearch] = import_react12.default.useState(null), [plan, setPlan] = import_react12.default.useState(null), [segment, setSegment] = import_react12.default.useState(null), [verification, setVerification] = import_react12.default.useState(null), [integrity, setIntegrity] = import_react12.default.useState(null);
  import_react12.default.useEffect(() => {
    let present = true;
    Promise.all([auditRequest2("legal/legal_sidecar/inputs"), auditRequest2("legal/legal_sidecar/query")]).then(([list, state]) => {
      if (present) {
        setInputs(list.inputs);
        setActive(state);
      }
    }).catch((e) => {
      if (present) setError(e.message);
    });
    return () => {
      present = false;
    };
  }, []);
  const publish = async (op) => {
    setBusy(true);
    setError("");
    try {
      const result = await auditRequest2("legal/legal_sidecar/" + op, { inputId: selected, ...op === "activate" ? { releaseId: built.releaseId } : {} });
      setBuilt(result);
      if (op === "activate" && result.status === "active") {
        setActive(await auditRequest2("legal/legal_sidecar/query"));
        setSearch(null);
        setPlan(null);
        setSegment(null);
        setVerification(null);
        setIntegrity(null);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const research = async (op, input3, receive) => {
    setBusy(true);
    setError("");
    try {
      const result = await auditRequest2("legal/legal_sidecar/" + op, { release_id: active.releaseId, ...input3 });
      if (!result.available) throw new Error("\u5F53\u524D\u53D1\u5E03\u4EF6\u4E0D\u53EF\u7528 \xB7 " + result.reason);
      receive(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const request = { query: query2.trim(), ...asOf ? { as_of: asOf } : {} };
  const runSearch = () => research("search", request, (r) => {
    setSearch(r);
    setPlan(r.query_plan);
    setSegment(null);
    setVerification(null);
  });
  return h11(
    "section",
    { className: "space-y-3 p-4", "aria-label": "LegalSidecar \u6CD5\u6E90\u4FA7\u8F66", "data-legal_sidecar-release": true },
    h11("h1", { className: "text-lg font-semibold" }, "LegalSidecar \u6CD5\u6E90\u4FA7\u8F66"),
    h11("p", null, active?.releaseId ? "\u5F53\u524D\u7248\u672C " + active.releaseId : "\u5C1A\u672A\u6FC0\u6D3B\u6CD5\u6E90"),
    !active?.humanReviewAvailable && h11("p", null, "\u4EBA\u5DE5\u5BA1\u67E5\u8EAB\u4EFD\u5165\u53E3\u672A\u914D\u7F6E\u3002\u5F53\u524D\u6761\u76EE\u7684\u9884\u68C0\u8BB0\u5F55\u4E0D\u80FD\u63D0\u5347\u4E3A\u5DF2\u9A8C\u8BC1\u3002"),
    h11("label", null, "\u5DF2\u767B\u8BB0\u6CD5\u6E90\u5305 ", h11("select", { className: field4, value: selected, onChange: (e) => {
      setSelected(e.target.value);
      setBuilt(null);
    } }, h11("option", { value: "" }, inputs.length ? "\u9009\u62E9\u6CD5\u6E90\u5305" : "\u65E0\u5DF2\u767B\u8BB0\u6CD5\u6E90\u5305"), ...inputs.map((i) => h11("option", { key: i, value: i }, i)))),
    h11("button", { className: button7, disabled: !selected || busy, onClick: () => void publish("build") }, "\u6784\u5EFA"),
    h11("button", { className: button7, disabled: !built?.releaseId || busy, onClick: () => void publish("activate") }, "\u6FC0\u6D3B\u8BE5\u7248\u672C"),
    error && h11("p", { role: "alert" }, error),
    active?.releaseId && h11(SidecarResearchSection, { query: query2, setQuery, asOf, setAsOf, busy, request, runSearch, research, setPlan, setIntegrity, integrity, plan, search, segment, setSegment, verification, setVerification }),
    built?.status === "partial" && h11("p", { role: "alert" }, "\u6CD5\u6E90\u4E0D\u5B8C\u6574 \xB7 \u7F3A\u5C11 ", built.missing.join("\u3001")),
    built?.releaseId && h11("p", null, "\u6240\u9009\u7248\u672C ", built.releaseId, " \xB7 \u6E05\u5355 ", built.manifestSha256),
    ...(built?.changes ?? []).map((c) => h11("details", { key: c.path }, h11("summary", null, c.path), h11("dl", null, ...Object.entries(c.after).filter(([k, v]) => v !== c.before[k]).map(([k, v]) => h11("div", { key: k }, h11("dt", null, k), h11("dd", null, c.before[k] ?? "\u672A\u767B\u8BB0", " \u2192 ", v ?? "\u672A\u767B\u8BB0")))))),
    ...(active?.current ?? []).map((r) => h11("article", { key: r.sourceSha256 }, h11("p", null, r.sourceSha256, " \xB7 ", r.admission === "verified" ? "\u5DF2\u9A8C\u8BC1" : "\u672A\u9A8C\u8BC1"), h11("p", null, r.actor || "\u65E0\u4EBA\u5DE5\u8EAB\u4EFD\u51ED\u8BC1", " \xB7 ", r.reviewDate || "\u65E0\u4EBA\u5DE5\u5BA1\u67E5\u65E5\u671F", " \xB7 ", r.basis))),
    active?.history?.length > 0 && h11("details", null, h11("summary", null, "\u5BA1\u67E5\u8BB0\u5F55"), ...active.history.map((r, i) => h11("p", { key: i }, r.sourceSha256, " \xB7 ", r.actor || "AI \u9884\u68C0", " \xB7 ", r.reviewDate || r.recordedAt, " \xB7 ", r.validFrom, " \u81F3 ", r.validTo, " \xB7 ", r.basis)))
  );
}

// plugins/dsh-engine/legal/client/foreign-law-region.js
var import_react13 = __toESM(require("react"), 1);
var h12 = import_react13.default.createElement;
var box2 = { display: "grid", gap: 10, padding: 16, border: "1px solid var(--ds-border,#d8dfe6)", borderRadius: 10 };
var grid = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))" };
var translated = (orig, trans) => h12(
  "div",
  { style: grid },
  h12("div", { style: { whiteSpace: "pre-wrap" } }, h12("strong", null, "\u539F\u6587"), "\n", orig || "\u539F\u6587\u7F3A\u5931"),
  h12("div", { style: { whiteSpace: "pre-wrap" } }, h12("strong", null, "AI \u8BD1\u6587 \xB7 \u975E\u6743\u5A01\u539F\u6587"), "\n", trans || "\u6682\u65E0\u8BD1\u6587")
);
function ForeignVerifySection({ form, update, field: field6, button: button9, busy, current, active, request, setReport, setCurrent, setNotice, setForm, report }) {
  const draft = { caseId: form.caseId, documentId: form.documentId, revision: Number(form.revision) };
  return h12(
    import_react13.default.Fragment,
    null,
    h12(
      "section",
      { style: box2 },
      h12("h2", null, "\u6838\u9A8C\u4E3B\u5F20\u4E0E\u56DE\u67E5\u5E95\u7A3F"),
      h12("div", { style: grid }, field6("caseId", "\u6848\u4EF6 ID"), field6("documentId", "\u5E95\u7A3F ID"), field6("revision", "\u5E95\u7A3F\u7248\u672C", "number"), field6("model", "\u6A21\u578B ID")),
      h12("textarea", { "aria-label": "\u5E95\u7A3F\u539F\u53E5", placeholder: "\u7C98\u8D34\u5E95\u7A3F\u539F\u53E5\uFF0C\u6309\u5206\u53F7\u6216\u6362\u884C\u62C6\u5206\u8981\u4EF6", value: form.claim, disabled: busy, onChange: (e) => update("claim", e.target.value) }),
      h12("label", null, h12("input", { type: "checkbox", disabled: busy, checked: form.consent, onChange: (e) => update("consent", e.target.checked) }), "\u540C\u610F\u672C\u6B21\u5C06\u4E3B\u5F20\u548C\u6240\u9009\u6761\u6587\u539F\u6587\u7ECF\u5BA1\u67E5\u53D1\u7ED9\u6A21\u578B\u3002\u4E0D\u52FE\u9009\u4EC5\u672C\u5730\u56DE\u67E5\u3002"),
      button9("\u6309\u6307\u5B9A\u7248\u672C\u6838\u9A8C", async () => {
        const operation = crypto.randomUUID();
        active.current = operation;
        const { country, lawId, language, version, materialRevision, no, dupIndex, source, paragraph, asOf } = current;
        const result = await request("verify", { ...draft, operation, articleRef: { country, lawId, language, version, materialRevision, no, dupIndex, source, paragraph, asOf }, claim: form.claim, model: form.model, consent: form.consent });
        setReport(result);
        setNotice(result.error || "");
        setForm({ ...form, consent: false, reportId: result.id || "" });
      }, !current?.anchor || !form.claim),
      busy && h12("button", { type: "button", onClick: () => {
        if (active.current) void request("cancel", { operation: active.current }).catch((e) => setNotice(e.message));
      } }, "\u53D6\u6D88\u6838\u9A8C"),
      field6("reportId", "\u62A5\u544A\u7F16\u53F7"),
      button9("\u56DE\u5B9A\u4F4D\u62A5\u544A\u539F\u6587", async () => {
        const v = await request("report", { ...draft, id: form.reportId });
        setReport(v.saved);
        setCurrent(v.article);
        setNotice(v.article.error || "");
      }, !form.reportId)
    ),
    report?.id && h12(
      "section",
      { style: box2 },
      h12("h2", null, report.opinion),
      h12("p", null, report.id + " \xB7 " + report.checkedAt + " \xB7 " + report.status),
      h12("p", null, report.issues.join(" \xB7 ")),
      report.judgments.map((item) => h12("article", { key: item.index }, h12("b", null, item.element + " \xB7 " + item.decision), item.votes.map((v) => h12("p", { key: v.round }, v.decision + " " + v.quote)))),
      h12("details", null, h12("summary", null, "\u6838\u9A8C\u8F68\u8FF9"), h12("pre", { style: { whiteSpace: "pre-wrap" } }, JSON.stringify({ trace: report.trace, votes: report.votes }, null, 2)))
    )
  );
}
function ForeignLawRegion({ runtimeRequest: runtimeRequest2 }) {
  const [form, setForm] = import_react13.default.useState({ country: "", title: "", source: "", asOf: "", article: "", paragraph: "", claim: "", consent: false });
  const [countries, setCountries] = import_react13.default.useState([]), [found, setFound] = import_react13.default.useState(null), [current, setCurrent] = import_react13.default.useState(null);
  const [report, setReport] = import_react13.default.useState(null), [notice, setNotice] = import_react13.default.useState(""), [busy, setBusy] = import_react13.default.useState(false);
  const [authorized, setAuthorized] = import_react13.default.useState(false), [file, setFile] = import_react13.default.useState(null), active = import_react13.default.useRef();
  const request = async (action, body = {}) => {
    const res = await runtimeRequest2("/v1/dsh/plugin-api/api/juscite-legal/foreign/" + action, "POST", JSON.stringify(body));
    const value = JSON.parse(res.body);
    if (!res.ok || !value.ok) throw new Error(value.error || value.message || "\u8BFB\u53D6\u5931\u8D25");
    return value;
  };
  const run = async (work) => {
    setBusy(true);
    setNotice("");
    try {
      await work();
    } catch (e) {
      setNotice(e.message);
    } finally {
      active.current = null;
      setBusy(false);
    }
  };
  const loadCountries = async () => setCountries((await request("countries")).available);
  import_react13.default.useEffect(() => {
    void run(loadCountries);
    return () => {
      if (active.current) void request("cancel", { operation: active.current }).catch((e) => setNotice(e.message));
    };
  }, []);
  const reset = () => {
    setFound(null);
    setCurrent(null);
    setReport(null);
  };
  const update = (key2, value) => {
    if (["country", "article", "paragraph", "title", "keyword", "source", "asOf"].includes(key2)) reset();
    if (key2 !== "consent") {
      setReport(null);
      setForm({ ...form, [key2]: value, consent: false });
    } else setForm({ ...form, consent: value });
  };
  const field6 = (key2, label, type = "text") => h12("label", { style: { display: "grid", gap: 4 } }, label, h12("input", { type, value: form[key2] || "", disabled: busy, onChange: (e) => update(key2, e.target.value) }));
  const button9 = (label, work, off = false) => h12("button", { type: "button", disabled: off || busy, onClick: () => run(work) }, label);
  const search = async (page) => {
    setCurrent(null);
    setReport(null);
    const r = await request("search", { country: form.country, title: form.title, keyword: form.keyword, source: form.source, article: form.article, asOf: form.asOf, page });
    setFound(r);
    setNotice(r.error || "");
  };
  const open = async (law, a = {}) => {
    const r = await request("read", { country: law.country, source: law.source, language: law.language, lawId: law.lawId, version: law.version, materialRevision: law.materialRevision, article: a.no || form.article, dupIndex: a.dupIndex, paragraph: form.paragraph, asOf: form.asOf });
    setCurrent(r);
    setReport(null);
    setForm({ ...form, consent: false });
    setNotice(r.error || "");
  };
  return h12(
    "main",
    { "aria-label": "\u57DF\u5916\u6CD5\u67E5\u660E", style: { display: "grid", gap: 16, padding: 24, overflow: "auto", maxHeight: "100%", overflowWrap: "anywhere" } },
    h12("h1", null, "\u57DF\u5916\u6CD5\u67E5\u660E"),
    h12("p", null, "\u4EC5\u5217\u5DF2\u5B89\u88C5\u7684\u6CD5\u57DF\u3002\u68C0\u7D22\u65E0\u7ED3\u679C\u4E0D\u4EE3\u8868\u6CD5\u5F8B\u4E0D\u5B58\u5728\u3002\u6761\u6587\u53EF\u5B9A\u4F4D\u4E0D\u4EE3\u8868\u4E3B\u5F20\u83B7\u652F\u6301\uFF0C\u6548\u529B\u987B\u72EC\u7ACB\u6838\u67E5\u3002"),
    h12(
      "details",
      { style: box2 },
      h12("summary", null, "\u5BFC\u5165\u83B7\u51C6\u516C\u5F00\u6CD5\u6E90"),
      h12("p", null, "\u9009\u62E9 CALR \u6CD5\u89C4 JSON\uFF0C\u6309\u540C\u6765\u6E90\u3001\u6CD5\u57DF\u3001\u6CD5\u89C4\u3001\u7248\u672C\u53CA\u8BED\u79CD\u5237\u65B0\u3002\u8BF7\u52FF\u5BFC\u5165\u6848\u4EF6\u6216\u79C1\u4EBA\u6750\u6599\u3002"),
      h12("input", { type: "file", accept: ".json", disabled: busy, onChange: (e) => {
        setFile(e.target.files[0]);
        setAuthorized(false);
      } }),
      h12("label", null, h12("input", { type: "checkbox", checked: authorized, onChange: (e) => setAuthorized(e.target.checked) }), "\u786E\u8BA4\u5DF2\u83B7\u6388\u6743\u5E76\u4EC5\u542B\u516C\u5F00\u6CD5\u89C4"),
      button9("\u5BFC\u5165\u7D22\u5F15", async () => {
        const data = JSON.parse(await file.text());
        const res = await request("import", { publicAuthorized: true, laws: Array.isArray(data) ? data : data.laws || [data] });
        reset();
        await loadCountries();
        setNotice("\u5DF2\u5BFC\u5165 " + res.receipts.length + " \u90E8\u6CD5\u89C4");
        setAuthorized(false);
      }, !file || !authorized)
    ),
    h12(
      "section",
      { style: box2 },
      h12(
        "div",
        { style: grid },
        h12("label", null, "\u6CD5\u57DF ", h12("select", { value: form.country, disabled: busy, onChange: (e) => update("country", e.target.value) }, h12("option", { value: "" }, "\u660E\u786E\u9009\u62E9\u6CD5\u57DF"), countries.map((c) => h12("option", { key: c.country, value: c.country }, c.name + " \xB7 " + c.country)))),
        h12("label", null, "\u6CD5\u6E90 ", h12("select", { value: form.source, disabled: busy, onChange: (e) => update("source", e.target.value) }, h12("option", { value: "" }, "\u5DF2\u5B89\u88C5"), ...["CALR", "public", "BARLC"].map((n) => h12("option", { value: n, key: n }, n)))),
        field6("title", "\u6CD5\u89C4\u540D\u79F0"),
        field6("keyword", "\u539F\u6587\u68C0\u7D22\u8BCD"),
        field6("article", "\u6761\u53F7"),
        field6("paragraph", "\u6B3E\u53F7"),
        field6("asOf", "\u6838\u9A8C\u65F6\u70B9", "date")
      ),
      button9("\u67E5\u8BE2\u6CD5\u6E90", () => search(1), !form.country && form.source !== "BARLC"),
      found?.items?.map((l) => h12("article", { key: l.materialId, style: box2 }, h12("strong", null, [l.country, l.title, l.version, l.language, l.source, l.near ? "\u8FD1\u4F3C\u6807\u9898\uFF0C\u987B\u786E\u8BA4" : ""].join(" \xB7 ")), h12("div", null, [l.lawId, l.coverage, l.error, ...l.gaps].filter(Boolean).join(" \xB7 ")), h12("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } }, l.articles.length ? l.articles.map((a) => h12("span", { key: a.no + "-" + a.dupIndex }, button9("\u786E\u8BA4\u5E76\u8BFB " + a.noLabel + " #" + a.dupIndex, () => open(l, a)))) : button9("\u67E5\u770B\u8986\u76D6\u60C5\u51B5", () => open(l))))),
      found?.total > 10 && h12("div", null, button9("\u4E0A\u4E00\u9875", () => search(found.page - 1), found.page === 1), " " + found.page + " / " + Math.ceil(found.total / 10) + " ", button9("\u4E0B\u4E00\u9875", () => search(found.page + 1), found.page * 10 >= found.total))
    ),
    notice && h12("p", { role: "status" }, notice),
    current && h12("section", { style: box2 }, h12("h2", null, current.citation || current.title || current.error), h12("div", null, [current.sourceUrl, current.coverage, current.effectiveDate, current.asOf, ...current.gaps || []].filter(Boolean).join(" \xB7 ")), translated(current.original, current.translation), [current.before, current.after].map((a, i) => a && h12("details", { key: i }, h12("summary", null, (i ? "\u4E0B\u4E00\u6761 " : "\u4E0A\u4E00\u6761 ") + a.noLabel), translated(a.original, a.translation)))),
    h12(ForeignVerifySection, { form, update, field: field6, button: button9, busy, current, active, request, setReport, setCurrent, setNotice, setForm, report })
  );
}

// plugins/dsh-engine/legal/client/legal-client.js
var h13 = import_react14.default.createElement;
var runtimeRequest = (...args) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(...args);
var nativeWindowCommand = (command) => window.dsGui.nativeWindowCommand(command);
var button8 = "rounded-md border border-ds-border px-2 py-1 disabled:opacity-60";
var field5 = "rounded-md border border-ds-border bg-ds-surface px-2 py-1";
var sourceStatus = {
  already: "\u4ECA\u65E5\u5DF2\u9886\u53D6",
  claimed: "\u9886\u53D6\u6210\u529F\uFF0C\u5DF2\u786E\u8BA4\u4ECA\u65E5\u9886\u53D6",
  needs_login: "\u8BF7\u5148\u5728\u5317\u5927\u6CD5\u5B9D\u63A7\u5236\u53F0\u767B\u5F55",
  blocked: "\u7AD9\u70B9\u9700\u8981\u9A8C\u8BC1\u6216\u62D2\u7EDD\u4E86\u64CD\u4F5C\uFF0C\u5DF2\u505C\u6B62",
  page_changed: "\u9886\u53D6\u9875\u53D8\u5316\uFF0C\u5DF2\u505C\u6B62",
  unknown: "\u4ECA\u65E5\u9886\u53D6\u7ED3\u679C\u672A\u786E\u8BA4\uFF0C\u5C06\u53EA\u590D\u67E5\u72B6\u6001",
  failed: "\u9886\u53D6\u68C0\u67E5\u5931\u8D25\uFF0C\u5DF2\u505C\u6B62",
  settings_failed: "\u81EA\u52A8\u9886\u53D6\u8BBE\u7F6E\u672A\u4FDD\u5B58",
  read_failed: "\u65E0\u6CD5\u8BFB\u53D6\u81EA\u52A8\u9886\u53D6\u8BBE\u7F6E"
};
async function auditRequest(path, body) {
  const response = await runtimeRequest("/v1/dsh/plugin-api/api/juscite-" + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(response.body || "{}");
  if (!response.ok) throw new Error(value.message || value.error || "\u8BF7\u6C42\u5931\u8D25");
  return value;
}
var legalCaseBriefRequest = (path, body) => auditRequest("legal/" + path, body);
function createSourceConsole() {
  let snapshot = { state: null, status: "", saving: false }, stop, mounted = false;
  const listeners = /* @__PURE__ */ new Set(), read = () => getAutoClaimState(runtimeRequest);
  const publish = (update) => {
    if (!mounted) return;
    snapshot = { ...snapshot, ...update };
    for (const l of listeners) l();
  };
  const schedule = () => {
    stop?.();
    stop = snapshot.state?.enabled && startAutoClaim({
      read,
      claim: (signal, statusOnly) => claimDailyToken(nativeWindowCommand, signal, globalThis, statusOnly),
      saveError: async (lastError) => {
        const r = await runtimeRequest("/v1/dsh/plugin-api/api/juscite-legal/source-settings", "POST", JSON.stringify({ lastError }));
        if (!r.ok) throw new Error("source_settings_write_failed");
      },
      report: (status2, state) => publish(state ? { status: status2, state } : { status: status2 })
    }) || void 0;
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    mount() {
      mounted = true;
      let disposed = false;
      void read().then((state) => {
        if (disposed) return;
        publish({ state, status: state.enabled ? state.lastError ?? "" : "" });
        schedule();
      }).catch(() => {
        if (!disposed) publish({ status: "read_failed" });
      });
      return () => {
        disposed = true;
        mounted = false;
        stop?.();
      };
    },
    async toggle() {
      if (!snapshot.state || snapshot.saving) return;
      const enabled = !snapshot.state.enabled;
      if (!enabled) stop?.();
      publish({ saving: true, status: "" });
      try {
        const state = await setAutoClaimEnabled(runtimeRequest, enabled);
        publish({ state, saving: false });
        if (mounted) schedule();
      } catch {
        publish({ saving: false, status: "settings_failed" });
      }
    }
  };
}
function SourceConsoleToolbar({ sourceConsole }) {
  const { state, status: status2, saving } = import_react14.default.useSyncExternalStore(sourceConsole.subscribe, sourceConsole.getSnapshot);
  const opening = import_react14.default.useRef(null), [pending, setPending] = import_react14.default.useState(null), [openError, setOpenError] = import_react14.default.useState(false);
  import_react14.default.useEffect(() => () => {
    const c = opening.current;
    opening.current = null;
    c?.abort();
  }, []);
  const open = async (source) => {
    if (opening.current) return;
    const controller = new AbortController();
    opening.current = controller;
    setPending(source);
    setOpenError(false);
    try {
      await openSourceConsole(nativeWindowCommand, source, controller.signal);
    } catch {
      if (!controller.signal.aborted) setOpenError(true);
    } finally {
      if (opening.current === controller) {
        opening.current = null;
        setPending(null);
      }
    }
  };
  const btnStyle = "rounded-md border border-ds-border px-2 py-1 text-ds-ink hover:bg-ds-hover disabled:opacity-60";
  return h13(
    "section",
    { "aria-label": "\u6CD5\u6E90\u63A7\u5236\u53F0", className: "shrink-0 border-b border-ds-border px-4 py-3 text-sm" },
    h13("div", { className: "mb-2 font-medium" }, "\u6CD5\u6E90\u63A7\u5236\u53F0"),
    h13(
      "div",
      { className: "flex flex-wrap items-center gap-2" },
      ...Object.entries(sourceProfiles).map(([source, name]) => h13("button", { key: source, type: "button", disabled: pending !== null, className: btnStyle, onClick: () => void open(source) }, name)),
      pending && h13("button", { type: "button", className: btnStyle, onClick: () => opening.current?.abort() }, "\u53D6\u6D88\u6253\u5F00")
    ),
    h13(
      "label",
      { className: "mt-2 inline-flex items-center gap-2" },
      h13("input", { type: "checkbox", checked: state?.enabled === true, disabled: !state || saving, onChange: () => void sourceConsole.toggle() }),
      "\u5317\u5927\u6CD5\u5B9D\u6BCF\u65E5\u81EA\u52A8\u9886\u53D6\u79EF\u5206\uFF08\u6CD5\u5F8B\u6CD5\u89C4\u9875\u6253\u5F00\u671F\u95F4\uFF09"
    ),
    h13("p", { role: "status", className: "mt-1 text-ds-muted" }, openError ? "\u63A7\u5236\u53F0\u6253\u5F00\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5" : sourceStatus[status2] ?? (state?.enabled && state.lastClaimDate ? "\u4E0A\u6B21\u786E\u8BA4\u9886\u53D6 " + state.lastClaimDate : ""))
  );
}
function SourceConsolePage({ lawApi, navigationTarget, onNavigateApplication, ...rest }) {
  const sourceConsole = import_react14.default.useMemo(createSourceConsole, []);
  import_react14.default.useEffect(() => sourceConsole.mount(), [sourceConsole]);
  return h13("div", { className: "flex h-full min-h-0 flex-col overflow-auto" }, h13(SourceConsoleToolbar, { sourceConsole }), h13(DeliveryLookup, { lawApi }), h13(LawLibraryView, { ...rest, lawApi, navigationTarget, onNavigateApplication }));
}
function LegalLibraryEntries() {
  const [caseId, setCaseId] = import_react14.default.useState(""), [notice, setNotice] = import_react14.default.useState("");
  const fillFromCases = async (entry) => {
    setNotice("");
    try {
      const response = await runtimeRequest("/v1/dsh/plugin-api/api/juscite-cases/cases?limit=1", "GET");
      const value = JSON.parse(response.body || "{}");
      if (!response.ok) throw new Error(value.message || value.error || "\u6848\u4EF6\u8BFB\u53D6\u5931\u8D25");
      const id = value?.cases?.[0]?.id ?? "";
      setCaseId(id);
      setNotice(id ? `${entry}\uFF1A\u5DF2\u586B\u5165\u6848\u4EF6 ID ${id}\uFF1B\u8BF7\u5728\u5BF9\u5E94\u8F93\u5165\u786E\u8BA4\u540E\u624B\u52A8\u53D1\u8D77\uFF0C\u4E0D\u81EA\u52A8\u6267\u884C\u3002` : `${entry}\uFF1A\u6682\u65E0\u6848\u4EF6\uFF0C\u8BF7\u5148\u5728\u6848\u4EF6\u9762\u5EFA\u6863\u540E\u518D\u6765\u3002`);
    } catch (error) {
      setNotice(`${entry}\uFF1A${error.message}`);
    }
  };
  return h13(
    "section",
    { "aria-label": "\u6CD5\u5F8B\u56FE\u4E66\u9986\u5FEB\u6377\u5165\u53E3", className: "shrink-0 border-b border-ds-border px-4 py-2 text-sm" },
    h13(
      "div",
      { className: "flex flex-wrap items-center gap-2" },
      h13("span", { className: "font-medium" }, "\u5FEB\u6377\u5165\u53E3"),
      ...["\u6CD5\u6761\u68C0\u7D22", "\u7C7B\u6848\u68C0\u7D22", "\u6587\u4E66\u8D77\u8349"].map((label) => h13("button", { key: label, type: "button", className: button8, onClick: () => void fillFromCases(label) }, label)),
      h13("input", { "aria-label": "\u5F53\u524D\u6848\u4EF6 ID", value: caseId, readOnly: true, className: field5, placeholder: "\u70B9\u51FB\u5165\u53E3\u586B\u5165\u6848\u4EF6 ID" })
    ),
    notice && h13("p", { role: "status", className: "mt-1 text-ds-muted" }, notice)
  );
}
function LegalLibraryPage(props) {
  return h13("div", { className: "flex h-full min-h-0 flex-col overflow-auto" }, h13(LegalLibraryEntries), h13("div", { className: "min-h-0 flex-1" }, h13(SourceConsolePage, props)));
}
var plugin = {
  name: "juscite-legal-client",
  inject: ["slots"],
  apply(ctx) {
    const lawApi = createLawApi(runtimeRequest);
    ctx.slots.register({ name: "sidebar.pages", key: "legal-foreign", id: "legal-foreign", scope: "application", category: "knowledge", label: "\u57DF\u5916\u6CD5", order: 32 }, () => h13(ForeignLawRegion, { runtimeRequest }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-library", id: "legal-library", scope: "application", category: "knowledge", label: "\u6CD5\u5F8B\u6CD5\u89C4", order: 25 }, (props) => h13(LegalLibraryPage, { ...props, lawApi }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-research", id: "legal-research", scope: "application", category: "knowledge", label: "\u6CD5\u89C4\u6838\u9A8C", order: 26 }, (props) => h13(ResearchLibraryView, { ...props, lawApi }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-case-map", id: "legal-case-map", scope: "application", category: "knowledge", label: "\u6848\u4F8B\u5730\u56FE", order: 27 }, (props) => h13(CaseMapHub, { ...props, lawApi }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-case-comparison", id: "legal-case-comparison", scope: "application", category: "knowledge", label: "\u6BD4\u8F83\u77E9\u9635", order: 28 }, (props) => h13(CaseComparisonRegion, { ...props, lawApi }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-audit", id: "legal-audit", scope: "application", category: "knowledge", label: "\u6CD5\u5F8B\u6838\u7A3F", order: 29 }, () => h13(CitationAuditPanel, { auditRequest }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-brief", id: "legal-brief", scope: "application", category: "knowledge", label: "\u6848\u4F8B\u7B80\u62A5", order: 31 }, () => h13(CaseBriefCard, { request: legalCaseBriefRequest }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-legal_sidecar", id: "legal-legal_sidecar", scope: "application", category: "knowledge", label: "LegalSidecar \u6CD5\u6E90", order: 30 }, () => h13(LegalSidecarPanel, { auditRequest }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-authorities", id: "legal-authorities", scope: "application", category: "knowledge", label: "\u6743\u5A01\u5F15\u6587", order: 34 }, (props) => h13(AuthorityPage, { ...props, runtimeRequest }));
    ctx.slots.register({ name: "sidebar.pages", key: "case-patent", id: "case-patent", scope: "application", category: "cases", order: 45, label: "\u4E13\u5229\u5DE5\u4F5C\u53F0" }, (props) => h13(PatentPage, { navigationTarget: props?.navigationTarget, onNavigateApplication: props?.onNavigateApplication }));
    registerCalcSlots(ctx);
  }
};
var legal_client_default = plugin;

const __plugin=module.exports.default??module.exports;const __apply=__plugin.apply;__plugin.apply=function(ctx){ctx.effect(()=>{const style=document.createElement('style');style.dataset.plugin="@juscite/dsh-legal/client";style.textContent="/* plugins/dsh-engine/legal/client/law-library.css */\n.juscite-law-library {\n  --jll-border: var(--ds-border, #d8d4cc);\n  --jll-text: var(--ds-text, #2f2a24);\n  --jll-muted: var(--ds-text-muted, #7d766c);\n  --jll-panel: var(--ds-panel, #fbfaf7);\n  --jll-accent: var(--ds-accent, #2f6f5e);\n  --jll-danger: var(--ds-danger, #b4372f);\n  color: var(--jll-text);\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n  height: 100%;\n  min-height: 0;\n  overflow: auto;\n  padding: 16px 20px;\n  font-size: 14px;\n}\n.juscite-law-library button {\n  font: inherit;\n  cursor: pointer;\n}\n.juscite-law-library input,\n.juscite-law-library select {\n  font: inherit;\n  color: inherit;\n  background: var(--jll-panel);\n  border: 1px solid var(--jll-border);\n  border-radius: 6px;\n  padding: 7px 10px;\n}\n.juscite-law-library .legal-data-head {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n.juscite-law-library .legal-data-head-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n}\n.juscite-law-library .legal-data-head h1 {\n  margin: 0;\n  font-size: 20px;\n}\n.juscite-law-library .legal-data-head .legal-data-description {\n  color: var(--jll-muted);\n  margin: 0;\n}\n.juscite-law-library .legal-version-card {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  align-self: flex-end;\n  border: 1px solid var(--jll-border);\n  background: var(--jll-panel);\n  border-radius: 8px;\n  padding: 6px 12px;\n  text-align: left;\n}\n.juscite-law-library .legal-version-card:disabled {\n  opacity: .6;\n  cursor: default;\n}\n.juscite-law-library .legal-version-card.is-available {\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-version-card.is-error {\n  border-color: var(--jll-danger);\n}\n.juscite-law-library .legal-version-card strong {\n  display: block;\n  font-size: 13px;\n}\n.juscite-law-library .legal-version-card small {\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-version-progress {\n  display: block;\n  height: 3px;\n  background: var(--jll-border);\n  border-radius: 2px;\n  overflow: hidden;\n}\n.juscite-law-library .legal-version-progress b {\n  display: block;\n  height: 100%;\n  background: var(--jll-accent);\n}\n.juscite-law-library .legal-coverage {\n  border: 1px solid var(--jll-border);\n  border-radius: 8px;\n  padding: 8px 12px;\n}\n.juscite-law-library .legal-coverage summary {\n  cursor: pointer;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-coverage-panel header {\n  display: flex;\n  gap: 12px;\n  align-items: baseline;\n  padding: 8px 0;\n}\n.juscite-law-library .legal-coverage-panel footer {\n  color: var(--jll-muted);\n  font-size: 12px;\n  padding-top: 8px;\n}\n.juscite-law-library .legal-coverage-list section {\n  border-top: 1px dashed var(--jll-border);\n  padding: 8px 0;\n}\n.juscite-law-library .legal-coverage-list p {\n  color: var(--jll-muted);\n  margin: 4px 0 0;\n}\n.juscite-law-library .legal-search-panel {\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n}\n.juscite-law-library .legal-search-box {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  background: var(--jll-panel);\n  border: 1px solid var(--jll-border);\n  border-radius: 8px;\n  padding: 6px 12px;\n}\n.juscite-law-library .legal-search-box input {\n  flex: 1;\n  border: none;\n  background: transparent;\n  padding: 4px 0;\n  outline: none;\n}\n.juscite-law-library .legal-filters {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 12px;\n  align-items: center;\n}\n.juscite-law-library .legal-filters label {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-status-tabs {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px;\n}\n.juscite-law-library .legal-status-tabs button {\n  border: 1px solid transparent;\n  background: transparent;\n  border-radius: 999px;\n  padding: 4px 12px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-status-tabs button.active {\n  background: var(--jll-accent);\n  color: #fff;\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-data-error {\n  display: flex;\n  gap: 8px;\n  align-items: center;\n  color: var(--jll-danger);\n  border: 1px solid var(--jll-danger);\n  border-radius: 8px;\n  padding: 8px 12px;\n}\n.juscite-law-library .legal-data-workspace {\n  display: flex;\n  gap: 16px;\n  min-height: 0;\n  flex: 1;\n}\n.juscite-law-library .legal-result-column {\n  flex: 1;\n  min-width: 0;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n.juscite-law-library .legal-result-summary {\n  display: flex;\n  align-items: baseline;\n  justify-content: space-between;\n  gap: 8px;\n}\n.juscite-law-library .legal-result-summary strong {\n  font-size: 18px;\n  margin-right: 4px;\n}\n.juscite-law-library .legal-result-summary em {\n  color: var(--jll-muted);\n  font-style: normal;\n  font-size: 12px;\n  margin-left: 8px;\n}\n.juscite-law-library .legal-result-list {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  overflow: auto;\n  min-height: 0;\n}\n.juscite-law-library .legal-result-card {\n  display: block;\n  width: 100%;\n  text-align: left;\n  border: 1px solid var(--jll-border);\n  background: var(--jll-panel);\n  border-radius: 8px;\n  padding: 10px 12px;\n}\n.juscite-law-library .legal-result-card.active,\n.juscite-law-library .legal-result-card:hover {\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-result-title {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n.juscite-law-library .legal-result-title strong {\n  font-size: 15px;\n}\n.juscite-law-library .legal-result-meta {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n  color: var(--jll-muted);\n  font-size: 12px;\n  margin-top: 4px;\n}\n.juscite-law-library .legal-result-meta i {\n  width: 1px;\n  align-self: stretch;\n  background: var(--jll-border);\n}\n.juscite-law-library .legal-result-card p {\n  margin: 6px 0 0;\n  color: var(--jll-muted);\n  font-size: 13px;\n}\n.juscite-law-library .legal-result-card footer {\n  display: flex;\n  justify-content: space-between;\n  color: var(--jll-muted);\n  font-size: 12px;\n  margin-top: 6px;\n}\n.juscite-law-library .legal-empty {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 8px;\n  padding: 32px 0;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-pagination {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  justify-content: center;\n  padding: 8px 0;\n}\n.juscite-law-library .legal-pagination button {\n  border: 1px solid var(--jll-border);\n  background: var(--jll-panel);\n  border-radius: 6px;\n  padding: 4px 12px;\n}\n.juscite-law-library .legal-pagination button:disabled {\n  opacity: .5;\n  cursor: default;\n}\n.juscite-law-library .legal-status {\n  flex-shrink: 0;\n  border-radius: 999px;\n  padding: 1px 10px;\n  font-size: 12px;\n  border: 1px solid var(--jll-border);\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-status.s-01 {\n  color: var(--jll-accent);\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-status.s-04,\n.juscite-law-library .legal-status.s-05 {\n  color: var(--jll-danger);\n  border-color: var(--jll-danger);\n}\n.juscite-law-library .legal-detail-panel {\n  width: min(560px, 46%);\n  flex-shrink: 0;\n  border: 1px solid var(--jll-border);\n  border-radius: 10px;\n  background: var(--jll-panel);\n  display: flex;\n  flex-direction: column;\n  min-height: 0;\n}\n.juscite-law-library .legal-detail-panel > header {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  padding: 12px 14px;\n  border-bottom: 1px solid var(--jll-border);\n}\n.juscite-law-library .legal-detail-close {\n  align-self: flex-end;\n  border: none;\n  background: transparent;\n  font-size: 18px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-detail-title-row {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n.juscite-law-library .legal-detail-title-row h2 {\n  margin: 0;\n  font-size: 17px;\n}\n.juscite-law-library .legal-detail-info-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n}\n.juscite-law-library .legal-detail-meta {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 10px;\n  font-size: 12px;\n}\n.juscite-law-library .legal-detail-meta b {\n  color: var(--jll-muted);\n  font-weight: normal;\n  margin-right: 4px;\n}\n.juscite-law-library .legal-detail-actions {\n  display: inline-flex;\n  align-items: center;\n  gap: 8px;\n  flex-shrink: 0;\n}\n.juscite-law-library .legal-source-button {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  border: 1px solid var(--jll-border);\n  background: transparent;\n  border-radius: 6px;\n  padding: 4px 10px;\n  color: var(--jll-accent);\n  white-space: nowrap;\n}\n.juscite-law-library .legal-reader-toolbar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  padding: 8px 14px;\n  border-bottom: 1px dashed var(--jll-border);\n}\n.juscite-law-library .legal-reader-font-menu summary {\n  list-style: none;\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  cursor: pointer;\n  border: 1px solid var(--jll-border);\n  border-radius: 6px;\n  padding: 3px 10px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-reader-font-menu summary::-webkit-details-marker {\n  display: none;\n}\n.juscite-law-library .legal-reader-font-popover {\n  position: absolute;\n  z-index: 20;\n  margin-top: 6px;\n  background: var(--jll-panel);\n  border: 1px solid var(--jll-border);\n  border-radius: 8px;\n  padding: 10px 12px;\n  box-shadow: 0 6px 24px rgba(0, 0, 0, .12);\n}\n.juscite-law-library .legal-reader-font-popover header {\n  display: flex;\n  justify-content: space-between;\n  gap: 16px;\n  margin-bottom: 8px;\n}\n.juscite-law-library .legal-reader-font-popover div {\n  display: flex;\n  gap: 6px;\n}\n.juscite-law-library .legal-reader-font-popover button {\n  border: 1px solid var(--jll-border);\n  background: transparent;\n  border-radius: 6px;\n  padding: 3px 10px;\n}\n.juscite-law-library .legal-reader-font-popover button.active {\n  background: var(--jll-accent);\n  color: #fff;\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-reader-search {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  border: 1px solid var(--jll-border);\n  border-radius: 6px;\n  padding: 3px 8px;\n}\n.juscite-law-library .legal-reader-search input {\n  border: none;\n  background: transparent;\n  outline: none;\n  width: 170px;\n}\n.juscite-law-library .legal-reader-search-count {\n  color: var(--jll-muted);\n  font-size: 12px;\n  white-space: nowrap;\n}\n.juscite-law-library .legal-reader-search button {\n  border: none;\n  background: transparent;\n  color: var(--jll-muted);\n  padding: 2px;\n}\n.juscite-law-library .legal-reader-search button:disabled {\n  opacity: .4;\n  cursor: default;\n}\n.juscite-law-library .legal-detail-body {\n  overflow: auto;\n  min-height: 0;\n  padding: 12px 14px;\n  font-size: var(--legal-reader-font-size, 18px);\n  line-height: 1.8;\n}\n.juscite-law-library .legal-detail-loading {\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-validity-warning,\n.juscite-law-library .legal-content-warning {\n  display: flex;\n  gap: 8px;\n  align-items: flex-start;\n  border: 1px solid var(--jll-danger);\n  color: var(--jll-danger);\n  border-radius: 8px;\n  padding: 8px 12px;\n  margin-bottom: 12px;\n  font-size: 13px;\n  line-height: 1.6;\n}\n.juscite-law-library .legal-history {\n  margin-bottom: 12px;\n}\n.juscite-law-library .legal-history h3 {\n  margin: 0 0 6px;\n  font-size: 13px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-history button {\n  display: inline-flex;\n  gap: 8px;\n  align-items: center;\n  margin: 0 6px 6px 0;\n  border: 1px solid var(--jll-border);\n  background: transparent;\n  border-radius: 6px;\n  padding: 3px 10px;\n  font-size: 12px;\n}\n.juscite-law-library .legal-history button.current {\n  border-color: var(--jll-accent);\n  color: var(--jll-accent);\n}\n.juscite-law-library .legal-history button:disabled {\n  cursor: default;\n}\n.juscite-law-library .legal-preamble {\n  margin-bottom: 12px;\n}\n.juscite-law-library .legal-articles article {\n  margin-bottom: 14px;\n}\n.juscite-law-library .legal-article-context {\n  color: var(--jll-muted);\n  font-size: .82em;\n}\n.juscite-law-library mark {\n  background: #f5dfa0;\n  color: inherit;\n  padding: 0 1px;\n}\n.juscite-law-library mark.legal-reader-match.is-current {\n  background: var(--jll-accent);\n  color: #fff;\n}\n.juscite-law-library .legal-setup {\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: 48px 0;\n}\n.juscite-law-library .legal-setup-card {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 10px;\n  text-align: center;\n  max-width: 420px;\n}\n.juscite-law-library .legal-setup-card h2 {\n  margin: 0;\n  font-size: 18px;\n}\n.juscite-law-library .legal-setup-card > p {\n  margin: 0;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-setup-benefits {\n  display: flex;\n  gap: 14px;\n  color: var(--jll-muted);\n  font-size: 12px;\n}\n.juscite-law-library .legal-setup-download {\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n  width: 100%;\n}\n.juscite-law-library .legal-setup-status strong {\n  display: block;\n}\n.juscite-law-library .legal-setup-status span {\n  color: var(--jll-muted);\n  font-size: 12px;\n}\n.juscite-law-library .legal-setup-progress {\n  height: 5px;\n  background: var(--jll-border);\n  border-radius: 3px;\n  overflow: hidden;\n}\n.juscite-law-library .legal-setup-progress span {\n  display: block;\n  height: 100%;\n  background: var(--jll-accent);\n}\n.juscite-law-library .legal-setup-error {\n  display: flex;\n  gap: 8px;\n  align-items: center;\n  color: var(--jll-danger);\n  font-size: 13px;\n}\n.juscite-law-library .legal-setup-action {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  background: var(--jll-accent);\n  color: #fff;\n  border: none;\n  border-radius: 8px;\n  padding: 8px 18px;\n}\n.juscite-law-library .legal-setup-action:disabled {\n  opacity: .6;\n  cursor: default;\n}\n.juscite-law-library .legal-research-form {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px;\n  align-items: center;\n}\n.juscite-law-library .legal-research-form input[name=asOf] {\n  width: 120px;\n}\n.juscite-law-library .legal-research-gate {\n  border-radius: 8px;\n  padding: 8px 12px;\n  margin-top: 10px;\n  font-size: 13px;\n  border: 1px solid var(--jll-border);\n}\n.juscite-law-library .legal-research-gate.is-allowed {\n  border-color: var(--jll-accent);\n  color: var(--jll-accent);\n}\n.juscite-law-library .legal-research-gate.is-blocked {\n  border-color: var(--jll-danger);\n  color: var(--jll-danger);\n}\n.juscite-law-library .legal-research-gate.is-unknown {\n  border-color: var(--jll-muted);\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-research-copy {\n  margin-top: 10px;\n  border: 1px solid var(--jll-accent);\n  color: var(--jll-accent);\n  background: transparent;\n  border-radius: 8px;\n  padding: 6px 16px;\n}\n.juscite-law-library .legal-research-copy:disabled {\n  border-color: var(--jll-border);\n  color: var(--jll-muted);\n  cursor: default;\n}\n.juscite-law-library .legal-research-link-note {\n  color: var(--jll-muted);\n  font-size: 12px;\n  margin-top: 8px;\n}\n.juscite-law-library .legal-basis {\n  width: min(680px, 85vw);\n  max-height: 78vh;\n  overflow: auto;\n  overflow-wrap: anywhere;\n  color: var(--jll-text);\n  background: var(--jll-panel);\n  border: 1px solid var(--jll-border);\n  padding: 24px;\n  border-radius: 12px;\n  line-height: 1.65;\n}\n.juscite-law-library .legal-basis::backdrop {\n  background: rgb(0 0 0 / 36%);\n}\n.juscite-law-library .legal-basis p {\n  white-space: pre-wrap;\n}\n.juscite-law-library .legal-basis > button {\n  float: right;\n}\n";document.head.appendChild(style);return()=>style.remove()},undefined,'application');return __apply?.call(this,ctx)};return __plugin;}});
