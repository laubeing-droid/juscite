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

// plugins/dsh-engine/legal/client/legal-client.js
var legal_client_exports = {};
__export(legal_client_exports, {
  default: () => legal_client_default
});
module.exports = __toCommonJS(legal_client_exports);
var import_react6 = __toESM(require("react"), 1);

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
    (h6) => STATE_CODE_SIGNAL_RE.test(h6.raw)
  );
  const claimed = [...cases, ...federal];
  const stateKept = state.filter((h6) => !overlaps(h6, claimed));
  const ordered = [...claimed, ...stateKept].sort((a, b) => a.start - b.start);
  const byKey = /* @__PURE__ */ new Map();
  for (const h6 of ordered) {
    const key = h6.raw.toLowerCase();
    const existing = byKey.get(key);
    if (existing) existing.count += 1;
    else
      byKey.set(key, {
        raw: h6.raw,
        count: 1,
        kind: h6.kind,
        context: text.slice(Math.max(0, h6.start - 60), h6.end + 60),
        start: h6.start,
        end: h6.end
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
function Workspace({ caseId, runtimeRequest: runtimeRequest2 }) {
  const [form, setForm] = useState({ text: "", query: "", offset: 0 });
  const [candidates, setCandidates] = useState([]), [selected, setSelected] = useState([]);
  const [queue, setQueue] = useState(null), [checked, setChecked] = useState([]), [reminder, setReminder] = useState(null);
  const [info, setInfo] = useState(null), [status, setStatus] = useState(null), [result, setResult] = useState(null);
  const [notice, setNotice] = useState(""), [pending, setPending] = useState(false);
  const pass = useRef(null), target = useRef(null), file = useRef(null);
  const preview = useMemo(() => extractCaseCitations(form.text, form.offset), [form.text, form.offset]);
  const field3 = (key, label, placeholder = "", type = "text") => h("label", null, label, " ", h("input", {
    value: form[key] || "",
    placeholder,
    type,
    onChange: (e) => {
      setForm({ ...form, [key]: e.target.value, consent: false });
      setResult(null);
    }
  }));
  const checkbox = (label, checked2, onChange) => h("label", null, h("input", { type: "checkbox", checked: checked2, onChange: (e) => onChange(e.target.checked) }), label);
  function toggle(entries, set, key, label) {
    return checkbox(label, entries.includes(key), (yes) => set(yes ? [...entries, key] : entries.filter((k) => k !== key)));
  }
  async function request(path, body) {
    const res = await runtimeRequest2(base + path, body ? "POST" : "GET", body ? JSON.stringify(body) : void 0);
    const value = JSON.parse(res.body || "{}");
    if (!res.ok || value.ok === false) throw Error(value.code || "\u670D\u52A1\u6682\u4E0D\u53EF\u7528");
    return value;
  }
  const api2 = (action, data = {}) => request("legal/authorities", { action, ...data });
  const local = (action, data) => api2(action, { caseId, ...data });
  const run = (fn) => async () => {
    setNotice("\u5904\u7406\u4E2D\u2026");
    try {
      await fn();
      setNotice("\u64CD\u4F5C\u5B8C\u6210");
    } catch (error) {
      setNotice(error.message);
    }
  };
  async function reload(offset = 0) {
    const value = await local("list", { offset });
    setQueue(value);
    setChecked([]);
    setReminder(await request("butler/authority-reminder?caseId=" + encodeURIComponent(caseId)).catch(() => null));
  }
  useEffect(() => {
    run(async () => setStatus(await api2("cl_status")))();
  }, []);
  function processQueue(action) {
    return run(async () => {
      setPending(action === "claim");
      try {
        await local(action, { keys: checked, snapshot_date: form.snapshot_date, release_point: form.release_point });
      } finally {
        setPending(false);
        await reload(queue.offset);
      }
    });
  }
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
  return h(
    import_react.default.Fragment,
    null,
    h("p", { role: "status", style: { position: "sticky", top: 0, background: "Canvas", color: "CanvasText" } }, notice),
    panel(
      "\u4ECE\u6587\u4E66\u62BD\u53D6",
      row(field3("originalId", "\u539F\u4EF6 ID"), field3("revision", "\u4FEE\u8BA2\u53F7"), field3("asOf", "\u6CD5\u89C4\u65F6\u70B9", "", "date")),
      h("textarea", {
        style: { width: "100%", minHeight: 100 },
        maxLength: 5e5,
        placeholder: "\u7C98\u8D34\u6587\u4E66\u539F\u6587\uFF0C\u4EC5\u5728\u672C\u673A\u89E3\u6790",
        value: form.text,
        onChange: (e) => {
          setForm({ ...form, text: e.target.value, offset: 0 });
          setCandidates([]);
          setSelected([]);
        }
      }),
      row(
        "\u7F8E\u56FD\u5F15\u6587\u9884\u89C8 \xB7 \u672C\u9875 " + preview.coverage.checked + " / \u5171 " + preview.coverage.detected + " \u79CD",
        button("\u4E0A\u4E00\u6279", () => setForm({ ...form, offset: Math.max(0, form.offset - 20) }), !form.offset),
        button("\u4E0B\u4E00\u6279", () => setForm({ ...form, offset: preview.coverage.next }), preview.coverage.next === null)
      ),
      h("div", null, preview.items.map((x) => x.raw + " \xD7 " + x.count).join(" \xB7 ")),
      row(
        checkbox("\u540C\u65F6\u67E5\u4E2D\u6587\u6CD5\u89C4\u5B58\u5728\u6027", !!form.checkChinese, (v) => setForm({ ...form, checkChinese: v })),
        button("\u62BD\u53D6\u5168\u6587\u5019\u9009", run(async () => {
          const { text, originalId, revision, checkChinese, asOf } = form;
          const answer = await local("extract", { text, originalId, revision, checkChinese, asOf });
          setCandidates(answer.items);
          setSelected([]);
        }), !form.text)
      ),
      h("div", { style: { maxHeight: 320, overflow: "auto" } }, candidates.map((r, i) => h(
        "div",
        { key: i },
        toggle(selected, setSelected, i, r.raw_text + " \xB7 " + r.key + " \xB7 " + (r.version || r.detection_tier) + " \xB7 " + r.start + "\u2013" + r.end + " \xB7 \u5F85\u6838"),
        display(r.existence)
      ))),
      row(
        "\u5171 " + candidates.length + " \u5904",
        button("\u52A0\u5165\u6848\u4EF6\u7F3A\u6E90\u961F\u5217", run(async () => {
          await local("enqueue", { keys: selected.map((i) => candidates[i].key) });
          await reload();
        }), !caseId || !selected.length)
      )
    ),
    panel(
      "\u6848\u4EF6\u547D\u540D\u7A7A\u95F4\u4E0E\u5E73\u884C\u5F15\u6587",
      row(field3("prefix", "\u524D\u7F00"), field3("title", "\u540D\u79F0"), field3("version", "\u7248\u672C"), field3("aliases", "\u522B\u540D", "\u9017\u53F7\u5206\u9694"), field3("abbreviations", "\u7F29\u5199", "\u9017\u53F7\u5206\u9694"), field3("kind", "\u6587\u79CD"), field3("jurisdiction", "\u8F96\u533A")),
      row(
        button("\u4FDD\u5B58\u4EBA\u5DE5\u522B\u540D", run(async () => {
          const { prefix, title, version, aliases, abbreviations, kind, jurisdiction } = form;
          setInfo(await local("manual", { namespaces: [{ prefix, title, version, kind, jurisdiction, abbreviations: (abbreviations || "").split(/[,，]/).filter(Boolean), aliases: (aliases || "").split(/[,，]/).filter(Boolean) }] }));
        }), !caseId || !form.prefix),
        button("\u91CD\u8F7D\u57FA\u7EBF", run(async () => setInfo(await local("reload"))), !caseId),
        button("\u67E5\u770B\u767B\u8BB0", run(async () => setInfo(await local("registry"))), !caseId)
      ),
      row(
        field3("a", "\u5F15\u6587\u952E"),
        field3("b", "\u7B49\u4EF7\u952E"),
        button("\u786E\u8BA4\u7B49\u4EF7", run(async () => setInfo(await local("manual", { pairs: [{ a: form.a, b: form.b }] }))), !caseId || !form.a || !form.b),
        button("\u67E5\u7B49\u4EF7\u952E", run(async () => setInfo(await local("resolve", { key: form.a }))), !caseId || !form.a)
      ),
      display(info)
    ),
    panel(
      "\u7F3A\u6E90\u53D1\u73B0\u961F\u5217",
      row(button("\u5237\u65B0\u961F\u5217", run(() => reload()), !caseId), reminder?.due && button("\u7BA1\u5BB6\u63D0\u9192 \xB7 \u5F85\u6293 " + reminder.queued + " \xB7 \u5931\u8D25 " + reminder.failed, () => target.current.scrollIntoView())),
      row(field3("release_point", "USC \u53D1\u5E03\u70B9", "119/95"), field3("snapshot_date", "CFR \u5FEB\u7167\u65E5", "", "date")),
      h("div", { ref: target }, queue?.items.map((item) => h(
        "div",
        { key: item.key },
        toggle(checked, setChecked, item.key, item.key + " \xD7 " + item.mentions + " \xB7 " + states[item.state]),
        item.attempts.length > 0 && h("details", null, h("summary", null, "\u6765\u6E90\u4E0E\u5C1D\u8BD5\u8BB0\u5F55"), display(item.attempts))
      ))),
      queue && row(
        "\u5171 " + queue.total + " \u952E",
        button("\u4E0A\u9875", run(() => reload(queue.offset - 10)), !queue.offset),
        button("\u4E0B\u9875", run(() => reload(queue.next)), queue.next === null),
        button("\u6293\u53D6\u9009\u5B9A\u5B98\u65B9\u539F\u4EF6", processQueue("claim"), pending || !checked.length),
        button("\u53D6\u6D88\u9009\u5B9A\u4EFB\u52A1", processQueue("cancel"), !checked.length),
        button("\u91CD\u65B0\u6392\u961F", processQueue("reset"), pending || !checked.length)
      )
    ),
    panel(
      "CourtListener \xB7 \u7F8E\u56FD\u5224\u4F8B",
      h("p", null, status ? [
        status.configured ? "\u5BC6\u94A5\u5DF2\u4FDD\u5B58" : "\u65E0\u5BC6\u94A5",
        status.enabled ? "\u5DF2\u542F\u7528" : "\u5DF2\u505C\u7528",
        status.reachable === null ? "\u672A\u6D4B\u8FDE\u901A" : status.reachable ? "\u4E0A\u6B21\u5DF2\u8FDE\u63A5" : "\u8FDE\u63A5\u5931\u8D25",
        status.bulkInstalled ? "\u672C\u5730\u7D22\u5F15\u53EF\u7528" : "\u672A\u88C5\u7D22\u5F15",
        status.code
      ].filter(Boolean).join(" \xB7 ") : "\u6B63\u5728\u8BFB\u53D6\u8FDE\u63A5\u72B6\u6001"),
      row(
        h("input", { type: "password", ref: pass, autoComplete: "off", placeholder: "\u4EC5\u5B58\u5165\u7CFB\u7EDF\u94A5\u5319\u4E32" }),
        button("\u4FDD\u5B58\u5BC6\u94A5", () => {
          const token = pass.current.value;
          pass.current.value = "";
          return configure({ token })();
        }),
        button(status?.enabled ? "\u505C\u7528" : "\u542F\u7528", () => configure({ enabled: !status?.enabled })()),
        button("\u6E05\u9664\u5BC6\u94A5", () => configure({ clear: true })())
      ),
      row(field3("query", "\u516C\u5F00\u5F15\u6587\u6216\u68C0\u7D22\u8BCD", "345 U.S. 123"), field3("court", "\u6CD5\u9662", "scotus")),
      row(field3("ids", "\u6848\u4EF6\u7C07 ID", "\u591A\u4E2A\u7528\u82F1\u6587\u9017\u53F7\u5206\u9694"), field3("opinion", "\u610F\u89C1 ID"), field3("quote", "\u672C\u673A\u67E5\u627E\u539F\u53E5")),
      checkbox("\u786E\u8BA4\u4E0A\u8FF0\u5F15\u6587\u3001\u68C0\u7D22\u8BCD\u6216 ID \u516C\u5F00\uFF0C\u5141\u8BB8\u53D1\u9001\u81F3 CourtListener\u3002\u5F15\u53E5\u7559\u5728\u672C\u673A\u3002", !!form.consent, (v) => setForm({ ...form, consent: v })),
      row(
        button("\u68C0\u7D22\u5224\u4F8B", cl("search")),
        button("\u67E5\u5143\u6570\u636E", cl("get_cases")),
        button("\u8BFB\u610F\u89C1\u6B63\u6587", cl("read_case")),
        button("\u672C\u673A\u67E5\u53E5", cl("find_in_case")),
        button("\u6838\u5BF9\u5F15\u6587\u6216\u5F15\u53E5", cl("verify_citations")),
        result?.next != null && button("\u7EED\u8BFB\u6B63\u6587", cl("read_case", result.next))
      ),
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
          const rows = JSON.parse(await source.text());
          setResult(await api2("cl_bulk", { rows, publicConfirmed: true }));
          setStatus(await api2("cl_status"));
        }))
      )
    )
  );
}

// plugins/dsh-engine/legal/client/casebrief-card.js
var import_react2 = __toESM(require("react"), 1);
var h2 = import_react2.default.createElement;
var button2 = "rounded-md border border-ds-border px-2 py-1 disabled:opacity-60";
var field = "rounded-md border border-ds-border bg-ds-surface px-2 py-1";
function CaseBriefCard({ request, onInsert }) {
  const [form, setForm] = import_react2.default.useState({ citation: "", sourceRef: "", jurisdiction: "US", model: "", sourceConsent: false, modelConsent: false });
  const [matched, setMatched] = import_react2.default.useState(null);
  const [brief, setBrief] = import_react2.default.useState(null);
  const [status, setStatus] = import_react2.default.useState("");
  const [busy, setBusy] = import_react2.default.useState(false);
  const session = import_react2.default.useRef(null);
  const active = import_react2.default.useRef(null);
  const cancelCurrent = import_react2.default.useCallback(() => {
    const task = active.current;
    active.current = null;
    task?.controller.abort();
    if (task?.generating) request("casebrief/cancel", task.input).catch((error) => setStatus(error.message));
  }, [request]);
  import_react2.default.useEffect(() => cancelCurrent, [cancelCurrent]);
  const update = (key, value) => {
    cancelCurrent();
    if (["citation", "sourceRef", "sourceConsent", "jurisdiction"].includes(key)) setMatched(null);
    setBrief(null);
    setBusy(false);
    setStatus("");
    setForm((current) => ({ ...current, [key]: value }));
  };
  const loadCaseBrief = async (generating) => {
    cancelCurrent();
    setBusy(true);
    setStatus("");
    setBrief(null);
    if (!generating) setMatched(null);
    const controller = new AbortController();
    session.current ??= crypto.randomUUID();
    const input2 = { ...form, sessionId: session.current, requestId: crypto.randomUUID() };
    const task = { controller, input: input2, generating };
    active.current = task;
    try {
      const value = await request(generating ? "casebrief/generate" : "casebrief/lookup", input2);
      if (active.current !== task || controller.signal.aborted) return;
      if (generating) setBrief(value);
      else setMatched(value);
    } catch (error) {
      if (active.current === task) setStatus(error.message);
    } finally {
      if (active.current === task) {
        active.current = null;
        setBusy(false);
      }
    }
  };
  const input = (key, label) => h2(
    "label",
    null,
    label,
    h2("input", { className: field, value: form[key], onChange: (event) => update(key, event.target.value) })
  );
  const consent = (key, label) => h2(
    "label",
    null,
    h2("input", { type: "checkbox", checked: form[key], onChange: (event) => update(key, event.target.checked) }),
    label
  );
  return h2(
    "section",
    null,
    h2("h2", null, "\u6848\u4F8B\u7B80\u62A5"),
    h2("label", null, "\u6CD5\u57DF", h2(
      "select",
      { value: form.jurisdiction, onChange: (event) => update("jurisdiction", event.target.value) },
      ...["US", "EU", "CN"].map((domain) => h2("option", { key: domain }, domain))
    )),
    input("citation", "\u6848\u4F8B\u5F15\u6CE8"),
    input("sourceRef", "\u9009\u5B9A\u539F\u6587\uFF08\u6587\u4E66\u7F16\u53F7@\u7248\u672C\uFF09"),
    consent("sourceConsent", "\u6211\u6709\u6743\u4F7F\u7528\u9009\u5B9A\u7248\u672C\u7684\u6848\u4F8B\u539F\u6587"),
    h2("button", {
      type: "button",
      className: button2,
      disabled: busy || !form.sourceConsent,
      onClick: () => loadCaseBrief(false)
    }, "\u5B9A\u4F4D\u5F15\u6CE8"),
    matched && h2(
      "p",
      null,
      matched.sourceVersion.title,
      " \xB7 r",
      matched.sourceVersion.revision,
      " \xB7 \u539F\u6587\u504F\u79FB ",
      matched.sourceVersion.offset,
      matched.generationAvailable ? "" : " \xB7 \u4E25\u683C\u7ED3\u6784\u5316\u8F93\u51FA\u4E0D\u53EF\u7528"
    ),
    input("model", "\u751F\u6210\u6A21\u578B"),
    consent("modelConsent", "\u540C\u610F\u5C06\u9009\u5B9A\u539F\u6587\u7528\u4E8E\u672C\u6B21\u751F\u6210"),
    h2("button", {
      type: "button",
      className: button2,
      disabled: busy || !matched?.generationAvailable || !form.modelConsent || !form.model,
      onClick: () => loadCaseBrief(true)
    }, "\u751F\u6210\u7B80\u62A5"),
    busy && h2("button", { type: "button", className: button2, onClick: () => {
      cancelCurrent();
      setBusy(false);
      setStatus("\u5DF2\u53D6\u6D88");
    } }, "\u53D6\u6D88"),
    status && h2("p", { role: "status" }, status),
    brief && h2(
      "article",
      null,
      h2("p", null, brief.sourceVersion.title, " \xB7 r", brief.sourceVersion.revision),
      ...Object.entries(brief.sections).map(([name, text]) => h2("p", { key: name }, h2("strong", null, name), " ", text)),
      onInsert && h2("button", {
        type: "button",
        className: button2,
        onClick: () => Promise.resolve().then(() => onInsert(brief)).catch((error) => setStatus(error.message))
      }, "\u63D2\u5165\u5230\u5149\u6807")
    )
  );
}

// plugins/dsh-engine/legal/client/law-library-view.js
var o = __toESM(require("react"), 1);
var t = __toESM(require("react/jsx-runtime"), 1);
var sm = {
  drive: ["M5.5 5.5h13l3 9h-19l3-9Z", "M2.5 14.5v4a1 1 0 0 0 1 1h17a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4", "M16 17h.01M18.5 17h.01"],
  cloud: ["M7 18.5h10a4.5 4.5 0 0 0 .6-8.96A5.8 5.8 0 0 0 6.3 8.2 5.2 5.2 0 0 0 7 18.5Z"],
  chip: ["M7 7h10v10H7V7Z", "M10 10h4v4h-4v-4Z", "M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4"],
  wechat: ["M8.8 5C5.6 5 3 7 3 9.5c0 1.4.8 2.7 2.1 3.5L4.5 15l2.5-1.1c.6.1 1.2.2 1.8.2 3.2 0 5.8-2 5.8-4.6S12 5 8.8 5Z", "M15.6 9c3 0 5.4 1.9 5.4 4.3 0 1.3-.7 2.4-1.9 3.2l.5 1.8-2.3-1a8 8 0 0 1-1.7.2c-3 0-5.4-1.9-5.4-4.3S12.6 9 15.6 9Z", "M7 8.7h.01", "M10.5 8.7h.01", "M14 12.6h.01", "M17.5 12.6h.01"],
  chat: ["M12 3a8 8 0 0 1 8 8 8 8 0 0 1-8 8H5.6a.6.6 0 0 1-.42-1.03l1.2-1.18A8 8 0 1 1 12 3Z", "M9 11h6", "M9 8.5h6"],
  case: ["M7 3h8l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z", "M15 3v4h4", "M9.5 12h5", "M9.5 15.5h5"],
  doc: ["M6 4h9l4 4v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z", "M14 4v5h5", "M9 13h6", "M9 16.5h4"],
  calendar: ["M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.5Z", "M4 10h16", "M8.5 3.5v3", "M15.5 3.5v3"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M4.5 20a7.5 7.5 0 0 1 15 0"],
  search: ["M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z", "M15.5 15.5 20 20"],
  gear: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z", "M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-2.6-1.5L14 2.6h-4l-.5 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.3-1-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-1a7.6 7.6 0 0 0 2.6 1.5l.5 2.5h4l.5-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3 1 2-3.4-2-1.5Z"],
  clip: ["M8 12.5 15.6 5a4 4 0 0 1 5.6 5.6l-9 9a6.4 6.4 0 0 1-9-9l8.6-8.6", "M8 12.5a2.8 2.8 0 0 0 4 4l7-7"],
  sliders: ["M4 7h10", "M18 7h2", "M16 4.8v4.4", "M4 17h2", "M10 17h10", "M8 14.8v4.4"],
  up: ["M12 19V5", "M6 11l6-6 6 6"],
  stop: ["M7.4 5h9.2a2.4 2.4 0 0 1 2.4 2.4v9.2a2.4 2.4 0 0 1-2.4 2.4H7.4A2.4 2.4 0 0 1 5 16.6V7.4A2.4 2.4 0 0 1 7.4 5Z"],
  chevD: ["M6 9l6 6 6-6"],
  chevR: ["M9 6l6 6-6 6"],
  chevL: ["M15 6l-6 6 6 6"],
  star: ["m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8L12 3Z"],
  folder: ["M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9.5V17A1.5 1.5 0 0 1 19 18.5H5A1.5 1.5 0 0 1 3.5 17V7Z"],
  building: ["M5 20.5V4.5A1 1 0 0 1 6 3.5h8a1 1 0 0 1 1 1v16", "M15 9.5h3a1 1 0 0 1 1 1v10", "M8.5 7.5h3", "M8.5 11h3", "M8.5 14.5h3", "M4 20.5h16"],
  file: ["M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z", "M14 3v4h4", "M9.5 12.5h5", "M9.5 16h5"],
  quote: ["M5 11.5A4.5 4.5 0 0 1 9.5 7v2A2.5 2.5 0 0 0 7 11.5h2.5v5H5v-5Z", "M13 11.5A4.5 4.5 0 0 1 17.5 7v2A2.5 2.5 0 0 0 15 11.5h2.5v5H13v-5Z"],
  spark: ["m12 3 1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3Z", "M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z"],
  skill: ["M5.5 4h3A1.5 1.5 0 0 1 10 5.5v3A1.5 1.5 0 0 1 8.5 10h-3A1.5 1.5 0 0 1 4 8.5v-3A1.5 1.5 0 0 1 5.5 4Z", "M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 14 8.5v-3A1.5 1.5 0 0 1 15.5 4Z", "M5.5 14h3A1.5 1.5 0 0 1 10 15.5v3A1.5 1.5 0 0 1 8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3A1.5 1.5 0 0 1 5.5 14Z", "M15.5 14h3A1.5 1.5 0 0 1 20 15.5v3a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 14 18.5v-3a1.5 1.5 0 0 1 1.5-1.5Z"],
  shield: ["M12 3.5 5 6v5.3c0 4.4 3 7.6 7 9.2 4-1.6 7-4.8 7-9.2V6l-7-2.5Z", "m9.3 11.8 2 2 3.4-3.6"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 7.5V12l3 2"],
  pin: ["M12 21s-6.5-5.4-6.5-10.2A6.5 6.5 0 0 1 12 4.3a6.5 6.5 0 0 1 6.5 6.5C18.5 15.6 12 21 12 21Z", "M12 12.8a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6Z"],
  car: ["M5 16.5h14M6.5 16.5v1.8M17.5 16.5v1.8", "M4 16.5v-4l1.8-4.3A1.5 1.5 0 0 1 7.2 7h9.6a1.5 1.5 0 0 1 1.4.9L20 12.5v4", "M4.5 12.5h15", "M7.5 14.6h.01M16.5 14.6h.01"],
  bell: ["M12 4a5.5 5.5 0 0 1 5.5 5.5c0 3 .8 4.6 1.7 5.7H4.8c.9-1.1 1.7-2.7 1.7-5.7A5.5 5.5 0 0 1 12 4Z", "M10 18.7a2 2 0 0 0 4 0"],
  check: ["m5.5 12.5 4 4 9-9.5"],
  copy: ["M9 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z", "M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  undo: ["M8 5 4 9l4 4", "M4 9h9.5a6 6 0 0 1 0 12H9"],
  redo: ["m16 5 4 4-4 4", "M20 9h-9.5a6 6 0 0 0 0 12H15"],
  bold: ["M7 4.5h5.6a3.6 3.6 0 0 1 0 7.2H7v-7.2Z", "M7 11.7h6.4a3.9 3.9 0 0 1 0 7.8H7v-7.8Z"],
  italic: ["M10.5 4.5h8", "M5.5 19.5h8", "M14.5 4.5 9.5 19.5"],
  under: ["M7 4.5V11a5 5 0 0 0 10 0V4.5", "M5.5 20.5h13"],
  ul: ["M9 6h11", "M9 12h11", "M9 18h11", "M4.5 6h.01", "M4.5 12h.01", "M4.5 18h.01"],
  ol: ["M10 6h10", "M10 12h10", "M10 18h10", "M4 5.2 5.5 4.5V8", "M4 11.5h3l-3 3.5h3", "M4 17.5c0-1 3-1 3 0s-3 1.5-3 2.5h3"],
  link: ["M10 14a4.2 4.2 0 0 0 6 0l3-3a4.24 4.24 0 0 0-6-6l-1.5 1.5", "M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.24 4.24 0 0 0 6 6L12.5 17.5"],
  image: ["M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1 1 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11Z", "m5 17 5-5.5 3.5 4 2.5-2.5 3 4", "M9.5 10a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6Z"],
  more: ["M6 12h.01", "M12 12h.01", "M18 12h.01"],
  sort: ["m8 8 4-4 4 4", "m8 16 4 4 4-4", "M12 4v16"],
  target: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z", "M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"],
  arrowR: ["M4 12h15", "m13 6 6 6-6 6"],
  scale: ["M12 4v16", "M6 7h12", "M6 7 3.5 13a3 3 0 0 0 5 0L6 7Z", "M18 7l-2.5 6a3 3 0 0 0 5 0L18 7Z", "M8.5 20h7"],
  docPen: ["M14 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h6", "M14 4l4 4v3", "M14 4v4h4", "M19.5 12.5 21 14l-5.5 5.5-2 .5.5-2 5.5-5.5Z"],
  chatSearch: ["M11 18.5a7 7 0 1 0-6.8-8.6L3 21l3.6-1A7 7 0 0 0 11 18.5Z", "m14.5 9.5 3.5 3.5", "M18 8.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z"],
  chart: ["M4 20.5h16", "M7.5 20.5V13", "M12 20.5V6.5", "M16.5 20.5v-10"],
  yen: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "m9 7.5 3 4 3-4", "M12 11.5V16", "M9.5 13h5", "M9.5 15.2h5"],
  record: ["M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"],
  pen: ["m14.5 4.5 5 5L8 21l-5.5 1L4 16.5 14.5 4.5Z", "m13 6 5 5"],
  refresh: ["M20 12a8 8 0 1 1-2.5-5.8", "M20 3.5V8h-4.5"],
  download: ["M12 4v11", "m7 10.5 5 5 5-5", "M5 19.5h14"],
  layers: ["m12 3.5 8.5 4.5L12 12.5 3.5 8 12 3.5Z", "m4.5 12.5 7.5 4 7.5-4", "m4.5 16.5 7.5 4 7.5-4"],
  users: ["M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z", "M3 19.5a6.5 6.5 0 0 1 13 0", "M16 4.6a3.5 3.5 0 0 1 0 6.3", "M17.5 13.6a3.5 3.5 0 0 1 3.5 5.9"],
  judge: ["M12 3v3", "M5 6h14", "M7 6l-2.2 5.2a2.6 2.6 0 0 0 4.4 0L7 6Z", "M17 6l-2.2 5.2a2.6 2.6 0 0 0 4.4 0L17 6Z", "M12 6v13", "M8.5 19h7"],
  trash: ["M4.5 6.5h15", "M8.5 6.5V5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v1.5", "m6.5 6.5.9 12.6a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9l.9-12.6", "M10 10.5v5.5", "M14 10.5v5.5"],
  warn: ["M12 4 2.8 19.5h18.4L12 4Z", "M12 10v4.2", "M12 16.8h.01"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 10.5v5", "M12 8h.01"]
};
function w({
  name: e,
  size: n = 16,
  className: s,
  style: a,
  strokeWidth: i = 1.6,
  fill: l = false
}) {
  const r = sm[e] ?? sm.file;
  return t.jsx("svg", {
    width: n,
    height: n,
    viewBox: "0 0 24 24",
    fill: "none",
    className: s,
    style: a,
    stroke: "currentColor",
    strokeWidth: i,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    children: r.map((c, h6) => l && (e === "star" || e === "quote") || e === "stop" ? t.jsx("path", {
      d: c,
      fill: "currentColor",
      stroke: "none"
    }, h6) : t.jsx("path", {
      d: c
    }, h6))
  });
}
function mt(e) {
  return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}
function PageHeader({
  title: e,
  description: n,
  actions: a,
  children: i,
  className: l = ""
}) {
  return t.jsx("header", {
    className: `legal-data-head ${l}`.trim(),
    children: t.jsxs("div", {
      children: [t.jsx("h1", {
        children: e
      }), n && t.jsx("p", {
        className: "legal-data-description",
        children: n
      }), i, a]
    })
  });
}
var ck = [{
  key: "current",
  label: "\u73B0\u884C\u6709\u6548"
}, {
  key: "not_yet_effective",
  label: "\u5C1A\u672A\u65BD\u884C"
}, {
  key: "amended",
  label: "\u5DF2\u4FEE\u6539"
}, {
  key: "repealed",
  label: "\u5DF2\u5E9F\u6B62"
}, {
  key: "expired",
  label: "\u5DF2\u5931\u6548"
}, {
  key: "unknown",
  label: "\u672A\u6807\u6CE8"
}, {
  key: "all",
  label: "\u5168\u90E8"
}];
var Sr = {
  "01": "\u73B0\u884C\u6709\u6548",
  "02": "\u5C1A\u672A\u65BD\u884C",
  "03": "\u5DF2\u4FEE\u6539",
  "04": "\u5DF2\u5E9F\u6B62",
  "05": "\u5DF2\u5931\u6548",
  not_yet_effective: "\u5C1A\u672A\u65BD\u884C",
  amended: "\u5DF2\u4FEE\u6539",
  repealed: "\u5DF2\u5E9F\u6B62",
  expired: "\u5DF2\u5931\u6548",
  unknown: "\u5B98\u65B9\u672A\u6807\u6CE8"
};
var ev = "juscite.legal-reader.font-size";
var tv = [16, 18, 20, 22, 24];
function dk() {
  try {
    const e = Number(window.localStorage.getItem(ev));
    return tv.includes(e) ? e : 18;
  } catch {
    return 18;
  }
}
function oi(e) {
  return e ? e >= 1024 ** 3 ? `${(e / 1024 ** 3).toFixed(2)} GB` : e >= 1024 * 1024 ? `${(e / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(e / 1024)} KB` : "";
}
function uk(e) {
  const n = e.trim().split(/[\s,，。；;、/|]+/u).map((s) => s.trim()).filter(Boolean);
  return [...new Set(n.length ? n : [e.trim()])].sort((s, a) => a.length - s.length);
}
function nv(e, n) {
  const s = e.toLocaleLowerCase(), a = [];
  for (const i of uk(n)) {
    const l = i.toLocaleLowerCase();
    let r = 0;
    for (; l && r < s.length; ) {
      const c = s.indexOf(l, r);
      if (c < 0) break;
      const h6 = c + l.length;
      a.some((v) => c < v.end && h6 > v.start) || a.push({
        start: c,
        end: h6
      }), r = h6;
    }
  }
  return a.sort((i, l) => i.start - l.start);
}
function sv({
  text: e,
  query: n,
  detail: s = false
}) {
  const a = nv(e, n);
  if (!a.length) return t.jsx(t.Fragment, {
    children: e
  });
  const i = [];
  let l = 0;
  for (const r of a) r.start > l && i.push(e.slice(l, r.start)), i.push(t.jsx("mark", {
    className: s ? "legal-reader-match" : void 0,
    children: e.slice(r.start, r.end)
  }, `${r.start}-${r.end}`)), l = r.end;
  return l < e.length && i.push(e.slice(l)), t.jsx(t.Fragment, {
    children: i
  });
}
function Bm({
  text: e,
  query: n
}) {
  return t.jsx(sv, {
    text: e,
    query: n
  });
}
function hk(e, n) {
  return nv(e, n).length;
}
function Cr({
  text: e,
  query: n
}) {
  return t.jsx(sv, {
    text: e,
    query: n,
    detail: true
  });
}
function LawLibraryView({
  lawApi
}) {
  var ot, gt;
  const [e, n] = o.useState({
    available: false,
    updatePhase: "idle"
  }), [s, a] = o.useState(false), [i, l] = o.useState(false), r = o.useRef(false), [c, h6] = o.useState([]), [v, E] = o.useState(""), [j, p] = o.useState("current"), [S, N] = o.useState(""), [M, $] = o.useState(""), [m, g] = o.useState([]), [f, x] = o.useState(0), [k, D] = o.useState(1), [W, X] = o.useState(false), [ne, re] = o.useState(""), [de, ye] = o.useState(""), [ce, Te] = o.useState(null), [K, he] = o.useState(false), [P, U] = o.useState(dk), [H, G] = o.useState(""), [Q, fe] = o.useState(0), R = o.useRef(null), ie = o.useRef(null), Ce = o.useRef(null), ve = 20;
  o.useEffect(() => {
    if (!lawApi) {
      a(true), re("\u6CD5\u89C4\u5E93\u63A5\u53E3\u672A\u63A5\u5165\uFF1A\u8BF7\u786E\u8BA4 legal \u63D2\u4EF6\u5DF2\u542F\u7528\u3002");
      return;
    }
    let Se = false;
    lawApi.status().then(async (Fe) => {
      if (Se) return;
      const Qe = Fe;
      if (n(Qe), a(true), !Qe.available && ["idle", "current"].includes(Qe.updatePhase)) {
        n({
          ...Qe,
          updatePhase: "checking"
        });
        const De = await lawApi.updateCheck();
        Se || n(De);
      }
    }).catch((Fe) => {
      Se || (a(true), re(mt(Fe)));
    });
    return () => {
      Se = true;
    };
  }, []), o.useEffect(() => {
    if (!e.available || !lawApi) return;
    let L = false;
    return lawApi.facets().then((Se) => {
      L || h6((Se == null ? void 0 : Se.categories) || []);
    }).catch((Se) => {
      L || re(mt(Se));
    }), () => {
      L = true;
    };
  }, [e.available, e.dataVersion]);
  const Oe = o.useCallback(async () => {
    if (!(!e.available || !lawApi)) {
      X(true), re("");
      try {
        const L = await lawApi.search({
          q: v,
          status: j,
          fieldCode: S || void 0,
          authority: M.trim() || void 0,
          page: k,
          pageSize: ve
        });
        g(L.items || []), x(L.total || 0);
      } catch (L) {
        g([]), x(0), re(mt(L));
      } finally {
        X(false);
      }
    }
  }, [M, S, k, v, j, e.available, e.dataVersion]);
  o.useEffect(() => {
    const L = window.setTimeout(() => void Oe(), v ? 260 : 0);
    return () => window.clearTimeout(L);
  }, [Oe, v]), o.useEffect(() => {
    D(1);
  }, [v, j, S, M]), o.useEffect(() => {
    try {
      window.localStorage.setItem(ev, String(P));
    } catch {
    }
  }, [P]);
  const Je = o.useCallback(async (L) => {
    if (lawApi) {
      ye(L), G(""), fe(0), he(true);
      try {
        Te(await lawApi.get({
          id: L
        }));
      } catch (Se) {
        re(mt(Se));
      } finally {
        he(false);
      }
    }
  }, []), q = Math.max(1, Math.ceil(f / ve)), me = !!(v.trim() || j !== "current" || S || M.trim()), _e = o.useMemo(() => {
    if (!ce || !H.trim()) return 0;
    const L = [ce.preamble || "", ...ce.articles.flatMap((Se) => [Se.context.join("\u3000"), Se.articleNo || "", Se.content])].join(`
`);
    return hk(L, H);
  }, [ce, H]);
  o.useEffect(() => {
    fe(0);
  }, [ce == null ? void 0 : ce.id, H]), o.useEffect(() => {
    var st;
    const L = (st = R.current) == null ? void 0 : st.querySelectorAll(".legal-reader-match");
    if (!(L != null && L.length) || !H.trim()) return;
    L.forEach((Fe) => Fe.classList.remove("is-current"));
    const Se = L[Math.min(Q, L.length - 1)];
    Se == null || Se.classList.add("is-current"), Se == null || Se.scrollIntoView({
      block: "center",
      behavior: "smooth"
    });
  }, [Q, ce == null ? void 0 : ce.id, _e, H]), o.useEffect(() => {
    if (!ce) return;
    const L = (Se) => {
      var st, Fe, Qe;
      (Se.ctrlKey || Se.metaKey) && Se.key.toLocaleLowerCase() === "f" ? (Se.preventDefault(), (st = ie.current) == null || st.focus(), (Fe = ie.current) == null || Fe.select()) : Se.key === "Escape" && document.activeElement === ie.current && (G(""), (Qe = ie.current) == null || Qe.blur());
    };
    return window.addEventListener("keydown", L), () => window.removeEventListener("keydown", L);
  }, [ce]), o.useEffect(() => {
    const L = (Se) => {
      const st = Ce.current;
      st != null && st.open && !st.contains(Se.target) && st.removeAttribute("open");
    };
    return document.addEventListener("pointerdown", L), () => document.removeEventListener("pointerdown", L);
  }, []);
  const qe = o.useMemo(() => e.updatePhase === "available" ? `\u53D1\u73B0\u955C\u50CF\u66F4\u65B0 ${e.latestVersion || ""} \xB7 ${oi(e.updateBytes)}` : e.updatePhase === "downloading" ? `\u6B63\u5728\u4E0B\u8F7D\u955C\u50CF\u66F4\u65B0 ${e.updatePercent ?? 0}%` : e.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u5168\u5B89\u88C5" : e.updatePhase === "checking" ? "\u6B63\u5728\u68C0\u67E5\u955C\u50CF\u66F4\u65B0" : e.updatePhase === "error" ? e.error || "\u955C\u50CF\u66F4\u65B0\u68C0\u67E5\u5931\u8D25" : `\u672C\u673A\u6CD5\u89C4\u955C\u50CF${e.complete === false ? "\u4E0D\u5B8C\u6574" : "\u5C31\u7EEA"} \xB7 \u6307\u7EB9 ${e.dataVersion || "\u2014"}`, [e]), xt = o.useMemo(() => e.updatePhase === "available" ? "\u70B9\u51FB\u7ECF\u5B98\u65B9\u54C8\u5E0C\u94FE\u6838\u5BF9\u540E\u5B89\u88C5" : e.updatePhase === "downloading" ? `${oi(e.updateDownloadedBytes) || "0 KB"} / ${oi(e.updateBytes) || "\u672A\u77E5\u5927\u5C0F"}` : e.updatePhase === "installing" ? "\u6B63\u5728\u6821\u9A8C\u5E76\u539F\u5B50\u66FF\u6362\uFF0C\u8BF7\u4FDD\u6301\u5E94\u7528\u5F00\u542F" : e.updatePhase === "checking" ? "\u6B63\u5728\u8FDE\u63A5\u66F4\u65B0\u670D\u52A1" : e.updatePhase === "error" ? "\u70B9\u51FB\u91CD\u65B0\u68C0\u67E5" : "\u70B9\u51FB\u68C0\u67E5\u6700\u65B0\u7248\u672C", [e]), rt = async () => {
    if (!(!lawApi || r.current || ["checking", "downloading", "installing"].includes(e.updatePhase))) {
      r.current = true, l(true), re("");
      try {
        let L = e;
        L.updatePhase !== "available" && (L = await lawApi.updateCheck(), n(L)), (!e.available || e.updatePhase === "available") && L.updatePhase === "available" ? n(await lawApi.updateInstall()) : !L.available && L.updatePhase === "current" && re("\u672C\u673A\u6CD5\u89C4\u955C\u50CF\u5DF2\u662F\u53EF\u7528\u72B6\u6001\uFF0C\u6CA1\u6709\u53EF\u4E0B\u8F7D\u7684\u66F4\u65B0\u3002");
      } catch (L) {
        re(mt(L));
      } finally {
        r.current = false, l(false);
      }
    }
  }, Ke = !s || i || ["checking", "downloading", "installing"].includes(e.updatePhase), ct = s ? e.updatePhase === "downloading" ? "\u6B63\u5728\u4E0B\u8F7D\u6CD5\u89C4\u955C\u50CF" : e.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u88C5\u6CD5\u89C4\u955C\u50CF" : "\u83B7\u53D6\u672C\u673A\u6CD5\u89C4\u955C\u50CF" : "\u6B63\u5728\u8BFB\u53D6\u6CD5\u89C4\u955C\u50CF\u72B6\u6001", pt = s ? e.updatePhase === "checking" ? "\u6B63\u5728\u83B7\u53D6\u4E0B\u8F7D\u4FE1\u606F\u2026" : e.updatePhase === "downloading" ? `\u6B63\u5728\u4E0B\u8F7D ${e.updatePercent ?? 0}%` : e.updatePhase === "installing" ? "\u6B63\u5728\u5B89\u88C5\u2026" : i ? "\u6B63\u5728\u51C6\u5907\u4E0B\u8F7D\u2026" : e.updatePhase === "error" || ne ? "\u91CD\u8BD5" : "\u68C0\u67E5\u5E76\u83B7\u53D6\u955C\u50CF\u66F4\u65B0" : "\u6B63\u5728\u8BFB\u53D6\u2026", wt = () => {
    E(""), p("current"), N(""), $("");
  }, Ve = (L) => {
    _e && fe((Se) => (Se + L + _e) % _e);
  };
  return t.jsxs("div", {
    className: "juscite-law-library",
    children: [t.jsx(PageHeader, {
      title: "\u6CD5\u5F8B\u6CD5\u89C4",
      description: t.jsxs(t.Fragment, {
        children: [t.jsx("span", {
          title: e.sourceName || void 0,
          children: "\u672C\u673A\u6CD5\u89C4\u955C\u50CF \xB7 lccc \u552F\u4E00\u5165\u53E3"
        }), e.sourceDatasetCount && e.sourceDatasetCount > 1 ? ` \xB7 ${e.sourceDatasetCount} \u4E2A\u5B98\u65B9\u6570\u636E\u96C6` : ""]
      }),
      actions: e.available && t.jsxs("button", {
        type: "button",
        className: `legal-version-card is-${e.updatePhase}`,
        onClick: () => void rt(),
        disabled: Ke,
        children: [t.jsx("span", {
          children: t.jsx(w, {
            name: e.updatePhase === "available" ? "download" : "refresh",
            size: 16
          })
        }), t.jsxs("div", {
          children: [t.jsx("strong", {
            children: qe
          }), t.jsx("small", {
            children: xt
          }), e.updatePhase === "downloading" && t.jsx("i", {
            className: "legal-version-progress",
            "aria-label": `\u4E0B\u8F7D\u8FDB\u5EA6 ${e.updatePercent ?? 0}%`,
            children: t.jsx("b", {
              style: {
                width: `${e.updatePercent ?? 0}%`
              }
            })
          })]
        })]
      }),
      children: !!((ot = e.sourceCoverage) != null && ot.length) && t.jsxs("details", {
        className: "legal-coverage",
        children: [t.jsx("summary", {
          children: "\u67E5\u770B\u6570\u636E\u8986\u76D6\u8303\u56F4"
        }), t.jsxs("div", {
          className: "legal-coverage-panel",
          children: [t.jsxs("header", {
            children: [t.jsx("strong", {
              children: "\u5F53\u524D\u5DF2\u5B89\u88C5\u6CD5\u89C4\u955C\u50CF"
            }), t.jsxs("span", {
              children: ["\u5171 ", ((gt = e.documentCount) == null ? void 0 : gt.toLocaleString("zh-CN")) || 0, " \u4EFD \xB7 \u6570\u636E\u7248\u672C ", e.dataVersion || "\u672A\u6807\u6CE8"]
            })]
          }), t.jsx("div", {
            className: "legal-coverage-list",
            children: e.sourceCoverage.map((L, Se) => {
              const st = L.included.map((Fe) => Fe.label);
              return t.jsxs("section", {
                children: [t.jsxs("div", {
                  children: [t.jsx("strong", {
                    children: st.join("\u3001") || L.dataset || `\u6570\u636E\u96C6 ${Se + 1}`
                  }), t.jsxs("span", {
                    children: [L.catalogCount.toLocaleString("zh-CN"), " \u4EFD"]
                  })]
                }), L.coverageCaveat && t.jsxs("p", {
                  children: [t.jsx(w, {
                    name: "info",
                    size: 13
                  }), L.coverageCaveat]
                }), L.validityCaveat && t.jsxs("p", {
                  children: [t.jsx(w, {
                    name: "warn",
                    size: 13
                  }), L.validityCaveat]
                })]
              }, `${L.dataset}-${Se}`);
            })
          }), t.jsx("footer", {
            children: "\u8986\u76D6\u8303\u56F4\u968F\u6CD5\u89C4\u955C\u50CF\u66F4\u65B0\uFF1B\u68C0\u7D22\u4E0E\u5F15\u7528\u4EE5\u5F53\u524D\u5DF2\u5B89\u88C5\u7248\u672C\u4E3A\u51C6\u3002"
          })]
        })]
      })
    }), e.available ? t.jsxs(t.Fragment, {
      children: [t.jsxs("section", {
        className: "legal-search-panel",
        children: [t.jsxs("div", {
          className: "legal-search-box",
          children: [t.jsx(w, {
            name: "search",
            size: 18
          }), t.jsx("input", {
            value: v,
            onChange: (L) => E(L.target.value),
            placeholder: "\u641C\u7D22\u6CD5\u89C4\u540D\u79F0\u3001\u6587\u53F7\uFF0C\u4F8B\u5982\uFF1A\u52B3\u52A8\u5408\u540C \u8BC9\u8BBC\u8D39\u7528",
            autoFocus: true
          }), v && t.jsx("button", {
            type: "button",
            onClick: () => E(""),
            "aria-label": "\u6E05\u7A7A\u641C\u7D22",
            children: "\xD7"
          })]
        }), t.jsxs("div", {
          className: "legal-filters",
          children: [t.jsx("div", {
            className: "legal-status-tabs",
            children: ck.map((L) => t.jsx("button", {
              type: "button",
              "aria-pressed": j === L.key,
              className: j === L.key ? "active" : "",
              onClick: () => p(L.key),
              children: L.label
            }, L.key))
          }), t.jsxs("label", {
            children: [t.jsx("span", {
              children: "\u6587\u4EF6\u7C7B\u578B\u539F\u7801"
            }), t.jsxs("select", {
              value: S,
              onChange: (L) => N(L.target.value),
              children: [t.jsx("option", {
                value: "",
                children: "\u5168\u90E8\uFF08\u672A\u6838\u5B57\u5178\uFF09"
              }), c.map((L) => t.jsxs("option", {
                value: L.key,
                children: [L.label, " \xB7 ", L.count]
              }, L.key))]
            })]
          }), t.jsxs("label", {
            children: [t.jsx("span", {
              children: "\u5730\u533A / \u5236\u5B9A\u673A\u5173"
            }), t.jsx("input", {
              value: M,
              onChange: (L) => $(L.target.value),
              placeholder: "\u4F8B\u5982\uFF1A\u6DF1\u5733\u5E02\u3001\u5E7F\u4E1C\u7701\u4EBA\u5927"
            })]
          })]
        })]
      }), ne && t.jsxs("div", {
        className: "legal-data-error",
        children: [t.jsx(w, {
          name: "warn",
          size: 15
        }), ne]
      }), t.jsxs("div", {
        className: `legal-data-workspace${ce ? " with-detail" : ""}`,
        children: [t.jsxs("section", {
          className: `legal-result-column${W ? " is-loading" : ""}`,
          "aria-busy": W,
          children: [t.jsx("span", {
            className: "legal-result-progress",
            "aria-hidden": true
          }), t.jsxs("div", {
            className: "legal-result-summary",
            children: [t.jsxs("div", {
              children: [t.jsx("strong", {
                children: W ? "\u68C0\u7D22\u4E2D" : f.toLocaleString("zh-CN")
              }), t.jsx("span", {
                children: W ? "\u8BF7\u7A0D\u5019\u2026" : "\u4EFD\u6CD5\u89C4"
              }), j === "current" && t.jsx("em", {
                children: "\u4EC5\u542B\u5B98\u65B9\u6807\u6CE8\u73B0\u884C\u6709\u6548\u7684\u6587\u4EF6\uFF1B\u672A\u6807\u6CE8\u6548\u529B\u7684\u5728\u300C\u672A\u6807\u6CE8\u300D\u7EC4\u5355\u72EC\u6838\u5BF9"
              }), !["current", "all"].includes(j) && t.jsx("em", {
                children: "\u5305\u542B\u975E\u73B0\u884C\u4F9D\u636E\uFF0C\u5F15\u7528\u524D\u8BF7\u6838\u5BF9\u9002\u7528\u65F6\u95F4"
              })]
            }), me && t.jsx("button", {
              type: "button",
              onClick: wt,
              children: "\u91CD\u7F6E\u7B5B\u9009"
            })]
          }), !W && m.length === 0 ? t.jsxs("div", {
            className: "legal-empty",
            children: [t.jsx("span", {
              className: "legal-empty-icon",
              children: t.jsx(w, {
                name: "search",
                size: 24
              })
            }), t.jsx("strong", {
              children: "\u6CA1\u6709\u627E\u5230\u5339\u914D\u6CD5\u89C4"
            }), t.jsx("span", {
              children: "\u5C1D\u8BD5\u7F29\u77ED\u5173\u952E\u8BCD\uFF0C\u6216\u8C03\u6574\u6548\u529B\u72B6\u6001\u548C\u7B5B\u9009\u3002"
            }), me && t.jsx("button", {
              type: "button",
              onClick: wt,
              children: "\u6E05\u9664\u5168\u90E8\u7B5B\u9009"
            })]
          }) : t.jsx("div", {
            className: "legal-result-list",
            children: m.map((L) => t.jsxs("button", {
              type: "button",
              className: `legal-result-card${de === L.id ? " active" : ""}`,
              onClick: () => void Je(L.id),
              children: [t.jsxs("div", {
                className: "legal-result-title",
                children: [t.jsx("strong", {
                  children: t.jsx(Bm, {
                    text: L.title,
                    query: v
                  })
                }), t.jsx("span", {
                  className: `legal-status s-${L.status}`,
                  children: Sr[L.status] || "\u5B98\u65B9\u672A\u6807\u6CE8"
                })]
              }), t.jsxs("div", {
                className: "legal-result-meta",
                children: [t.jsx("span", {
                  children: L.category || "\u6CD5\u5F8B\u6587\u4EF6"
                }), L.documentNumber && t.jsxs(t.Fragment, {
                  children: [t.jsx("i", {}), t.jsx("span", {
                    children: L.documentNumber
                  })]
                }), L.issuingAuthority && t.jsxs(t.Fragment, {
                  children: [t.jsx("i", {}), t.jsx("span", {
                    children: L.issuingAuthority
                  })]
                }), L.effectiveDate && t.jsxs(t.Fragment, {
                  children: [t.jsx("i", {}), t.jsxs("span", {
                    children: [L.effectiveDate, " \u65BD\u884C"]
                  })]
                })]
              }), L.snippet && t.jsxs("p", {
                children: [L.articleNo && t.jsxs("b", {
                  children: [L.articleNo, "\u3000"]
                }), t.jsx(Bm, {
                  text: L.snippet,
                  query: v
                })]
              }), t.jsxs("footer", {
                children: [t.jsx("span", {
                  children: L.contentAvailability === "metadata_only" ? "\u4EC5\u76EE\u5F55\u5143\u6570\u636E" : L.articleCount ? `${L.articleCount} \u6761` : "\u5168\u6587\u6587\u4EF6"
                }), t.jsxs("span", {
                  children: [L.contentAvailability === "metadata_only" ? "\u67E5\u770B\u76EE\u5F55\u4FE1\u606F" : "\u67E5\u770B\u5168\u6587", t.jsx(w, {
                    name: "arrowR",
                    size: 13
                  })]
                })]
              })]
            }, L.id))
          }), q > 1 && t.jsxs("div", {
            className: "legal-pagination",
            children: [t.jsx("button", {
              disabled: k <= 1,
              onClick: () => D((L) => L - 1),
              children: "\u4E0A\u4E00\u9875"
            }), t.jsxs("span", {
              children: [k, " / ", q]
            }), t.jsx("button", {
              disabled: k >= q,
              onClick: () => D((L) => L + 1),
              children: "\u4E0B\u4E00\u9875"
            })]
          })]
        }), ce && t.jsxs("aside", {
          ref: R,
          className: "legal-detail-panel",
          style: {
            "--legal-reader-font-size": `${P}px`
          },
          children: [t.jsxs("header", {
            children: [t.jsx("button", {
              type: "button",
              className: "legal-detail-close",
              onClick: () => {
                Te(null), ye("");
              },
              "aria-label": "\u5173\u95ED\u8BE6\u60C5",
              children: "\xD7"
            }), t.jsxs("div", {
              className: "legal-detail-title-row",
              children: [t.jsx("span", {
                className: `legal-status s-${ce.status}`,
                children: Sr[ce.status] || "\u5B98\u65B9\u672A\u6807\u6CE8"
              }), t.jsx("h2", {
                children: ce.title
              })]
            }), t.jsxs("div", {
              className: "legal-detail-info-row",
              children: [t.jsxs("div", {
                className: "legal-detail-meta",
                children: [ce.documentNumber && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "\u6587\u53F7"
                  }), ce.documentNumber]
                }), ce.issuingAuthority && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "\u5236\u5B9A\u673A\u5173"
                  }), ce.issuingAuthority]
                }), ce.publicationDate && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "\u516C\u5E03\u65E5\u671F"
                  }), ce.publicationDate]
                }), ce.effectiveDate && t.jsxs("span", {
                  children: [t.jsx("b", {
                    children: "\u65BD\u884C\u65E5\u671F"
                  }), ce.effectiveDate]
                })]
              }), t.jsx("button", {
                type: "button",
                className: "legal-source-button",
                title: ce.sourceUrl || "\u955C\u50CF\u672A\u63D0\u4F9B\u539F\u6587\u94FE\u63A5",
                onClick: () => lawApi.openSource({
                  id: ce.id,
                  url: ce.sourceUrl
                }),
                children: [t.jsx(w, {
                  name: "link",
                  size: 13
                }), "\u5B98\u65B9\u6765\u6E90"]
              })]
            })]
          }), t.jsxs("div", {
            className: "legal-reader-toolbar",
            children: [t.jsxs("details", {
              ref: Ce,
              className: "legal-reader-font-menu",
              children: [t.jsxs("summary", {
                "aria-label": `\u6B63\u6587\u5B57\u53F7 ${P} \u50CF\u7D20`,
                children: [t.jsx("span", {
                  className: "legal-reader-font-glyph",
                  children: "Aa"
                }), t.jsx("span", {
                  className: "legal-reader-font-value",
                  children: P
                }), t.jsx(w, {
                  name: "chevD",
                  size: 12
                })]
              }), t.jsxs("div", {
                className: "legal-reader-font-popover",
                children: [t.jsxs("header", {
                  children: [t.jsx("strong", {
                    children: "\u6B63\u6587\u5B57\u53F7"
                  }), t.jsxs("span", {
                    children: [P, "px"]
                  })]
                }), t.jsx("div", {
                  children: tv.map((L) => t.jsx("button", {
                    type: "button",
                    className: P === L ? "active" : "",
                    "aria-pressed": P === L,
                    onClick: () => {
                      var Se;
                      U(L), (Se = Ce.current) == null || Se.removeAttribute("open");
                    },
                    children: L
                  }, L))
                })]
              })]
            }), t.jsxs("div", {
              className: `legal-reader-search${H ? " has-query" : ""}`,
              children: [t.jsx(w, {
                name: "search",
                size: 15
              }), t.jsx("input", {
                ref: ie,
                value: H,
                onChange: (L) => G(L.target.value),
                onKeyDown: (L) => {
                  L.key === "Enter" && (L.preventDefault(), Ve(L.shiftKey ? -1 : 1));
                },
                placeholder: "\u5728\u6B63\u6587\u4E2D\u641C\u7D22\uFF08Ctrl+F\uFF09",
                "aria-label": "\u5728\u6CD5\u89C4\u6B63\u6587\u4E2D\u641C\u7D22"
              }), H && t.jsxs("span", {
                className: "legal-reader-search-count",
                children: [_e ? Math.min(Q + 1, _e) : 0, " / ", _e]
              }), H && t.jsx("button", {
                type: "button",
                onClick: () => Ve(-1),
                disabled: !_e,
                "aria-label": "\u4E0A\u4E00\u4E2A\u5339\u914D",
                children: t.jsx(w, {
                  name: "chevL",
                  size: 14
                })
              }), H && t.jsx("button", {
                type: "button",
                onClick: () => Ve(1),
                disabled: !_e,
                "aria-label": "\u4E0B\u4E00\u4E2A\u5339\u914D",
                children: t.jsx(w, {
                  name: "chevR",
                  size: 14
                })
              }), H && t.jsx("button", {
                type: "button",
                className: "legal-reader-search-clear",
                onClick: () => {
                  var L;
                  G(""), (L = ie.current) == null || L.focus();
                },
                "aria-label": "\u6E05\u7A7A\u6B63\u6587\u641C\u7D22",
                children: "\xD7"
              })]
            })]
          }), t.jsx("div", {
            className: "legal-detail-body",
            children: K ? t.jsx("div", {
              className: "legal-detail-loading",
              children: "\u6B63\u5728\u52A0\u8F7D\u6CD5\u89C4\u5168\u6587\u2026"
            }) : t.jsxs(t.Fragment, {
              children: [ce.status !== "01" && t.jsxs("div", {
                className: "legal-validity-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: Sr[ce.status] || "\u5B98\u65B9\u672A\u6807\u6CE8"
                  }), "\u3000\u672C\u6587\u4EF6\u4E0D\u662F\u5DF2\u6838\u9A8C\u7684\u73B0\u884C\u4F9D\u636E\uFF0C\u5F15\u7528\u524D\u8BF7\u7ED3\u5408\u884C\u4E3A\u53D1\u751F\u65F6\u95F4\u548C\u540E\u7EED\u6CBF\u9769\u6838\u5BF9\uFF1B\u300C\u6CD5\u89C4\u6838\u9A8C\u300D\u9875\u53EF\u6309\u5177\u4F53\u65F6\u70B9\u8D70\u6548\u529B\u95F8\u3002"]
                })]
              }), ce.contentAvailability === "metadata_only" && t.jsxs("div", {
                className: "legal-content-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: "\u5B98\u65B9\u4EC5\u63D0\u4F9B\u76EE\u5F55\u5143\u6570\u636E"
                  }), "\u3000\u53EF\u6309\u6807\u9898\u3001\u6587\u53F7\u548C\u5236\u5B9A\u673A\u5173\u53D1\u73B0\u672C\u6587\u4EF6\uFF0C\u4F46\u5F53\u524D\u955C\u50CF\u6CA1\u6709\u53EF\u6838\u9A8C\u6B63\u6587\uFF0C\u4E0D\u80FD\u636E\u6B64\u5F15\u7528\u5177\u4F53\u6761\u6587\u3002\u8BF7\u901A\u8FC7\u300C\u5B98\u65B9\u6765\u6E90\u300D\u53E6\u884C\u6838\u9A8C\u539F\u6587\u3002"]
                })]
              }), ce.contentAvailability === "ocr_text" && t.jsxs("div", {
                className: "legal-content-warning",
                children: [t.jsx(w, {
                  name: "warn",
                  size: 15
                }), t.jsxs("span", {
                  children: [t.jsx("strong", {
                    children: "\u56FE\u7247 OCR \u6587\u672C\uFF0C\u5F15\u7528\u524D\u5FC5\u987B\u6838\u5BF9\u539F\u56FE"
                  }), "\u3000\u672C\u9875\u6587\u5B57\u7531\u672C\u673A\u4ECE\u5B98\u65B9\u9875\u9762\u56FE\u7247\u8BC6\u522B\uFF0C\u53EF\u7528\u4E8E\u68C0\u7D22\u548C\u5B9A\u4F4D\uFF0C\u4F46\u4E0D\u4F5C\u4E3A\u5DF2\u6838\u9A8C\u6761\u6587\u8BC1\u636E\u3002\u8BF7\u70B9\u51FB\u300C\u5B98\u65B9\u6765\u6E90\u300D\u9010\u5B57\u6838\u5BF9\u540E\u518D\u5F15\u7528\u3002"]
                })]
              }), ce.history.length > 1 && t.jsxs("section", {
                className: "legal-history",
                children: [t.jsx("h3", {
                  children: "\u7248\u672C\u6CBF\u9769"
                }), t.jsx("div", {
                  children: ce.history.map((L, Se) => t.jsxs("button", {
                    type: "button",
                    className: L.bbbs === ce.id || L.highLight ? "current" : "",
                    disabled: !L.bbbs || L.bbbs === ce.id,
                    onClick: () => L.bbbs && void Je(L.bbbs),
                    children: [t.jsx("span", {
                      children: L.gbrq || "\u65E5\u671F\u672A\u6807\u6CE8"
                    }), t.jsx("strong", {
                      children: L.bbbs === ce.id || L.highLight ? "\u5F53\u524D\u67E5\u770B" : L.status ? Sr[L.status] || "\u67E5\u770B\u7248\u672C" : "\u67E5\u770B\u7248\u672C"
                    })]
                  }, `${L.bbbs || L.gbrq || Se}`))
                })]
              }), ce.contentAvailability !== "metadata_only" && ce.preamble && t.jsx("div", {
                className: "legal-preamble",
                children: t.jsx(Cr, {
                  text: ce.preamble,
                  query: H
                })
              }), t.jsx("div", {
                className: "legal-articles",
                children: ce.articles.map((L) => t.jsxs("article", {
                  id: `law-article-${L.index}`,
                  children: [L.context.length > 0 && t.jsx("div", {
                    className: "legal-article-context",
                    children: t.jsx(Cr, {
                      text: L.context.join("\u3000"),
                      query: H
                    })
                  }), L.articleNo && t.jsx("h3", {
                    children: t.jsx(Cr, {
                      text: L.articleNo,
                      query: H
                    })
                  }), t.jsx("p", {
                    children: t.jsx(Cr, {
                      text: L.content,
                      query: H
                    })
                  })]
                }, L.index))
              })]
            })
          })]
        })]
      })]
    }) : t.jsx("section", {
      className: "legal-setup",
      "aria-labelledby": "legal-setup-title",
      "aria-busy": Ke,
      children: t.jsxs("div", {
        className: "legal-setup-card",
        children: [t.jsx("span", {
          className: "legal-setup-icon",
          children: t.jsx(w, {
            name: "scale",
            size: 26
          })
        }), t.jsx("h2", {
          id: "legal-setup-title",
          children: ct
        }), t.jsx("p", {
          children: "\u5B89\u88C5\u672C\u673A\u6CD5\u89C4\u955C\u50CF\u540E\uFF0C\u53EF\u68C0\u7D22\u6CD5\u89C4\u540D\u79F0\u3001\u6587\u53F7\uFF0C\u5E76\u9605\u8BFB\u539F\u6587\uFF1B\u5168\u7A0B\u672C\u673A\u8BFB\u53D6\uFF0C\u4E0D\u8981\u6C42\u4EFB\u4F55\u7B2C\u4E09\u65B9\u8D26\u53F7\u3002"
        }), t.jsxs("div", {
          className: "legal-setup-benefits",
          children: [t.jsxs("span", {
            children: [t.jsx(w, {
              name: "drive",
              size: 14
            }), "\u672C\u5730\u5B58\u50A8 \xB7 \u79BB\u7EBF\u67E5\u9605"]
          }), t.jsxs("span", {
            children: [t.jsx(w, {
              name: "shield",
              size: 14
            }), "\u5B89\u88C5\u7ECF\u5B98\u65B9\u54C8\u5E0C\u94FE\u6838\u5BF9"]
          })]
        }), t.jsxs("div", {
          className: "legal-setup-download",
          children: [t.jsx("div", {
            className: "legal-setup-status",
            role: "status",
            children: e.updatePhase === "downloading" ? t.jsxs(t.Fragment, {
              children: [t.jsxs("strong", {
                children: ["\u4E0B\u8F7D\u8FDB\u5EA6 ", e.updatePercent ?? 0, "%"]
              }), t.jsxs("span", {
                children: [oi(e.updateDownloadedBytes) || "0 KB", " / ", oi(e.updateBytes) || "\u6B63\u5728\u83B7\u53D6\u5927\u5C0F"]
              })]
            }) : e.updatePhase === "installing" ? t.jsxs(t.Fragment, {
              children: [t.jsx("strong", {
                children: "\u6B63\u5728\u6821\u9A8C\u5E76\u5B89\u88C5\uFF0C\u8BF7\u4FDD\u6301\u5E94\u7528\u5F00\u542F"
              }), t.jsx("span", {
                children: "\u5B8C\u6210\u540E\u81EA\u52A8\u8FDB\u5165\u68C0\u7D22\u9875\u9762"
              })]
            }) : t.jsxs(t.Fragment, {
              children: [t.jsx("strong", {
                children: e.updateBytes ? `\u4E0B\u8F7D\u5927\u5C0F ${oi(e.updateBytes)}` : "\u955C\u50CF\u66F4\u65B0\u9700\u8981\u8054\u7F51"
              }), t.jsx("span", {
                children: "\u66F4\u65B0\u53EA\u7ECF\u73B0\u6709\u955C\u50CF\u66F4\u65B0\u5165\u53E3\uFF0C\u5B8C\u6210\u540E\u81EA\u52A8\u542F\u7528"
              })]
            })
          }), e.updatePhase === "downloading" && t.jsx("div", {
            className: "legal-setup-progress",
            role: "progressbar",
            "aria-label": "\u6CD5\u89C4\u955C\u50CF\u4E0B\u8F7D\u8FDB\u5EA6",
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": e.updatePercent ?? 0,
            children: t.jsx("span", {
              style: {
                width: `${e.updatePercent ?? 0}%`
              }
            })
          }), (ne || e.updatePhase === "error") && t.jsxs("div", {
            className: "legal-setup-error",
            role: "alert",
            children: [t.jsx(w, {
              name: "warn",
              size: 16
            }), t.jsx("span", {
              children: ne || e.error || "\u955C\u50CF\u4E0D\u53EF\u7528\u6216\u66F4\u65B0\u68C0\u67E5\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u672C\u673A\u955C\u50CF\u5B89\u88C5\u72B6\u6001\u540E\u91CD\u8BD5\u3002"
            })]
          }), t.jsxs("button", {
            type: "button",
            className: "legal-setup-action",
            onClick: () => void rt(),
            disabled: Ke || !lawApi,
            children: [t.jsx(w, {
              name: Ke ? "refresh" : "download",
              size: 16
            }), pt]
          }), t.jsx("small", {
            children: "\u66F4\u65B0\u671F\u95F4\u53EF\u4F7F\u7528\u5176\u4ED6\u529F\u80FD\uFF0C\u8FD4\u56DE\u6B64\u9875\u67E5\u770B\u8FDB\u5EA6\u3002"
          })]
        })]
      })
    })]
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
  for (const [key, value] of Object.entries(params)) {
    if (value !== void 0 && value !== null && value !== "") search.set(key, String(value));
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
  const [caseId, select] = (0, import_react3.useState)("");
  const [lookup, set] = (0, import_react3.useState)(null);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: "\u6309\u8C03\u7814\u7F16\u53F7\u6838\u5BF9\u4EA4\u4ED8\u72B6\u6001" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
      "\u8C03\u7814\u7F16\u53F7 ",
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { value: runId, onChange: (e) => run(e.target.value) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
      "\u6848\u4EF6\u7F16\u53F7\uFF08\u72EC\u7ACB\u8C03\u7814\u7559\u7A7A\uFF09 ",
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { value: caseId, onChange: (e) => select(e.target.value) })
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
      data.references.map((ref, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("summary", { children: [
          "\u5019\u9009 \xB7 ",
          labels[ref.status],
          " \xB7 ",
          ref.title
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { overflowWrap: "anywhere" }, children: ref.url }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { children: [
          "\u68C0\u7D22\u6458\u8981 \xB7 ",
          ref.snippet
        ] }),
        ref.readExcerpt && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("blockquote", { children: [
          "\u540C\u8F6E\u7F51\u9875\u8282\u9009\uFF08\u5F85\u6838\uFF09 \xB7 ",
          ref.readExcerpt
        ] })
      ] }, i))
    ] })
  ] });
}

// plugins/dsh-engine/legal/client/research-library.js
var o2 = __toESM(require("react"), 1);
var h3 = o2.createElement;
function ResearchLibraryView({ lawApi }) {
  const [query, setQuery] = o2.useState("");
  const [asOf, setAsOf] = o2.useState("");
  const [busy, setBusy] = o2.useState(false);
  const [error, setError] = o2.useState("");
  const [doc, setDoc] = o2.useState(null);
  const [navigation, setNavigation] = o2.useState(null);
  const [navigationError, setNavigationError] = o2.useState("");
  const revision = o2.useRef(0);
  const dialog = o2.useRef(null);
  o2.useEffect(() => {
    let active = true;
    lawApi.referenceMaterial("fi-official-sources-navigation").then((value) => {
      if (active) setNavigation(value);
    }).catch((error2) => {
      if (active) setNavigationError(error2.message);
    });
    return () => {
      active = false;
    };
  }, [lawApi]);
  const [copied, setCopied] = o2.useState(false);
  const invalidate = () => {
    revision.current++;
    setBusy(false);
    setDoc(null);
    setError("");
    setCopied(false);
  };
  const lookup = async () => {
    if (!lawApi || !query.trim()) return;
    invalidate();
    const current = revision.current;
    setBusy(true);
    try {
      const value = await lawApi.get({ id: query.trim(), asOf: asOf.trim() || void 0 });
      if (current === revision.current) setDoc({ ...value, asOf: asOf.trim() });
    } catch (failure) {
      if (current === revision.current) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (current === revision.current) setBusy(false);
    }
  };
  const gate = doc?.citation;
  const historical = ["03", "04", "05"].includes(doc?.status);
  const hasText = doc?.articles?.some((article) => article.content?.trim());
  const canCopyCurrentCitation = !!(hasText && !historical && doc.asOf && gate?.decision === "ALLOWED" && gate.signs_current);
  const copyCitation = async () => {
    if (!canCopyCurrentCitation || !doc) return;
    const current = revision.current;
    const text = citationText(doc, gate, doc.asOf);
    try {
      await navigator.clipboard.writeText(text);
      if (current === revision.current) setCopied(true);
    } catch {
      if (current === revision.current) setError("\u526A\u8D34\u677F\u4E0D\u53EF\u7528\uFF1A\u5F15\u7528\u5355\u672A\u80FD\u590D\u5236");
    }
  };
  return h3(
    "section",
    { className: "juscite-law-library legal-research", "aria-label": "\u6CD5\u89C4\u6838\u9A8C" },
    h3("h2", { style: { margin: "0", fontSize: "16px" } }, "\u6CD5\u89C4\u6838\u9A8C\uFF08\u6309\u5177\u4F53\u65F6\u70B9\uFF09"),
    h3(
      "p",
      { className: "legal-data-description", style: { margin: "4px 0 0" } },
      "\u8F93\u5165\u6CD5\u89C4\u540D\u79F0\u3001\u6587\u53F7\u6216 WJBS\uFF0C\u9009\u9002\u7528\u65F6\u70B9\uFF08YYYYMMDD\uFF0C\u53EF\u7A7A\uFF09\uFF1B\u6548\u529B\u6309\u672C\u673A\u955C\u50CF + \u65F6\u70B9\u6838\u5BF9\uFF0C\u95F8\u4E0D\u5141\u8BB8\u4E0D\u4F5C\u73B0\u884C\u5F15\u6587\u590D\u5236\u3002"
    ),
    h3(
      "div",
      { className: "legal-research-form" },
      h3("input", {
        value: query,
        onChange: (e) => {
          invalidate();
          setQuery(e.target.value);
        },
        placeholder: "\u6CD5\u89C4\u540D\u79F0 / \u6587\u53F7 / WJBS",
        "aria-label": "\u6CD5\u89C4\u5B9A\u4F4D\u8BCD"
      }),
      h3("input", {
        name: "asOf",
        value: asOf,
        onChange: (e) => {
          invalidate();
          setAsOf(e.target.value);
        },
        placeholder: "\u65F6\u70B9 YYYYMMDD",
        "aria-label": "\u9002\u7528\u65F6\u70B9"
      }),
      h3(
        "button",
        { type: "button", className: "legal-setup-action", onClick: () => void lookup(), disabled: busy || !query.trim() || !lawApi },
        busy ? "\u6838\u9A8C\u4E2D\u2026" : "\u6838\u9A8C"
      )
    ),
    error && h3("div", { className: "legal-data-error", role: "alert" }, error),
    doc && h3(
      "div",
      null,
      h3(
        "div",
        { className: "legal-result-title" },
        h3("strong", null, doc.title || ""),
        h3("span", { className: `legal-status s-${doc.status}` }, doc.statusLabel || doc.status || "\u5B98\u65B9\u672A\u6807\u6CE8")
      ),
      h3(
        "div",
        { className: "legal-result-meta" },
        doc.documentNumber && h3("span", null, `\u6587\u53F7 ${doc.documentNumber}`),
        doc.issuingAuthority && h3("span", null, doc.issuingAuthority),
        doc.publicationDate && h3("span", null, `${doc.publicationDate}\u516C\u5E03`),
        doc.effectiveDate && h3("span", null, `${doc.effectiveDate}\u65BD\u884C`)
      ),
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
        !hasText ? h3("p", null, "\u6B63\u6587\u672A\u53D6\u5F97") : doc.articles.map((article) => h3("section", { key: article.index }, h3("strong", null, article.articleNo || "\u6761\u53F7\u672A\u53D6\u5F97"), h3("p", null, article.content?.trim() || "\u6B63\u6587\u672A\u53D6\u5F97"))),
        doc.capped && h3("p", null, "\u4EC5\u663E\u793A\u5DF2\u53D6\u5F97\u7684\u6761\u6587\uFF0C\u672A\u53D6\u5F97\u5B8C\u6574\u6B63\u6587\u3002")
      ),
      gate && h3(
        "div",
        { className: `legal-research-gate is-${gate.decision.toLowerCase()}`, role: "status" },
        `\u5F15\u8BC1\u95F8\uFF1A${gate.decision}\uFF08${gate.code}\uFF09${gate.reasons?.length ? "\uFF1B" + gate.reasons.join("\uFF1B") : ""}`
      ),
      h3("button", {
        type: "button",
        className: "legal-research-copy",
        onClick: () => void copyCitation(),
        disabled: !canCopyCurrentCitation,
        title: canCopyCurrentCitation ? "\u590D\u5236\u73B0\u884C\u5F15\u6587" : "\u95F8\u4E0D\u5141\u8BB8\u65F6\u4E0D\u53EF\u4F5C\u73B0\u884C\u5F15\u6587\u590D\u5236"
      }, copied ? "\u5DF2\u590D\u5236\u73B0\u884C\u5F15\u6587" : "\u590D\u5236\u73B0\u884C\u5F15\u6587"),
      !doc.asOf && h3("p", { className: "legal-research-link-note" }, "\u672A\u7ED9\u65F6\u70B9\uFF1A\u95F8\u6309\u7F3A\u65F6\u70B9 fail-closed\uFF08UNKNOWN\uFF09\uFF0C\u4E0D\u7B7E\u73B0\u884C\u3002")
    ),
    navigationError && h3("p", { role: "alert" }, "\u6CD5\u6E90\u5BFC\u822A\u672A\u53D6\u5F97\uFF1A" + navigationError),
    navigation && h3(
      "section",
      { "aria-label": navigation.title },
      h3("h3", null, navigation.title),
      h3("p", null, navigation.note),
      navigation.sources.map((source) => h3("button", {
        key: source.name,
        type: "button",
        className: "legal-setup-action",
        onClick: () => lawApi.openSource({ url: source.url })
      }, source.name + " \xB7 " + source.role))
    ),
    h3(
      "p",
      { className: "legal-research-link-note" },
      "\u79BB\u7EBF\u53EF\u7528\u672C\u673A\u955C\u50CF\uFF1B\u5728\u7EBF\u5B98\u65B9\u68C0\u7D22\u9700\u5728\u8BBE\u7F6E\u4E2D\u914D\u7F6E\u5BF9\u5E94\u8FDE\u63A5\uFF08\u5143\u5178/\u4F01\u67E5\u67E5\u7B49\u4EC5\u5728\u771F\u5B9E\u6388\u6743\u8FDE\u901A\u65F6\u624D\u53EF\u6807\u5DF2\u8FDE\u63A5\uFF09\u3002"
    )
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
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { children: Object.entries(groups).map(([group, items]) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("h3", { children: [
      labels2[group],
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
  ] }, group)) });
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
function CaseComparisonRegion({ lawApi }) {
  const [items, setItems] = (0, import_react4.useState)([]);
  const [selected, setSelected] = (0, import_react4.useState)([]);
  const [facts, setFacts] = (0, import_react4.useState)([emptyFact()]);
  const [caseId, setCaseId] = (0, import_react4.useState)("");
  const [model, setModel] = (0, import_react4.useState)("");
  const [approved, setApproved] = (0, import_react4.useState)(false);
  const [matrixId, setMatrixId] = (0, import_react4.useState)("");
  const [matrix, setMatrix] = (0, import_react4.useState)(null);
  const [busy, setBusy] = (0, import_react4.useState)(false);
  const [error, setError] = (0, import_react4.useState)("");
  (0, import_react4.useEffect)(() => {
    let active = true;
    lawApi.caseMapList().then(
      (data) => {
        if (active) setItems(Object.values(data.groups).flat());
      },
      (failure) => {
        if (active) setError(failure.message);
      }
    );
    return () => {
      active = false;
    };
  }, [lawApi]);
  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  function load(value) {
    setMatrix(value);
    setMatrixId(value.id);
    setCaseId(value.caseId);
    setModel(value.model);
    setSelected(value.rows.map(itemKey));
    setFacts(value.factRefs);
    setApproved(false);
  }
  function generate(event) {
    event.preventDefault();
    run(async () => load(await lawApi.caseComparisonRun({
      caseId,
      model,
      factRefs: facts,
      outboundApproved: approved,
      caseIds: selected.map((key) => {
        const [sourceId, itemId] = JSON.parse(key);
        return { sourceId, itemId };
      }),
      ...matrix ? { matrixId: matrix.id, version: matrix.version } : {}
    })));
  }
  const editFact = (index, key, value) => {
    setApproved(false);
    setFacts((current) => current.map((fact, position) => position === index ? { ...fact, [key]: value } : fact));
  };
  function save(row2, relation, reason) {
    run(async () => setMatrix(await lawApi.caseComparisonEdit({
      id: matrix.id,
      version: matrix.version,
      itemId: row2.itemId,
      sourceId: row2.sourceId,
      relation,
      reason
    })));
  }
  async function exportDoc() {
    const file = await lawApi.caseComparisonExport({ id: matrix.id, version: matrix.version });
    const bytes = Uint8Array.from(atob(file.contentBase64), (char) => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "\u6848\u4F8B\u6BD4\u8F83\u77E9\u9635-v" + file.version + ".docx";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("main", { className: "juscite-law-library", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h2", { children: "\u6848\u4F8B\u6BD4\u8F83\u77E9\u9635" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u5DF2\u5B58\u77E9\u9635 ID ",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { value: matrixId, onChange: (event) => setMatrixId(event.target.value) })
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
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("form", { onSubmit: generate, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("fieldset", { disabled: busy, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("legend", { children: "\u9009\u62E9\u6BD4\u8F83\u8303\u56F4" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u6848\u5377 ID ",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { required: true, disabled: Boolean(matrix), value: caseId, onChange: (event) => {
          setCaseId(event.target.value);
          setApproved(false);
        } })
      ] }),
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u6A21\u578B ID ",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { required: true, value: model, onChange: (event) => {
          setModel(event.target.value);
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
              onChange: (event) => {
                const key = itemKey(item);
                setSelected((current) => event.target.checked ? [...current, key] : current.filter((value) => value !== key));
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
        facts.map((fact, index) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
            "\u6750\u6599 ID ",
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { required: true, value: fact.document, onChange: (event) => editFact(index, "document", event.target.value) })
          ] }),
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
            "\u7248\u672C ",
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { required: true, value: fact.revision, onChange: (event) => editFact(index, "revision", event.target.value) })
          ] }),
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
            "\u9875\u53F7 ",
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "number", min: 1, required: true, value: fact.page, onChange: (event) => editFact(index, "page", Number(event.target.value)) })
          ] }),
          " ",
          facts.length > 1 && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", onClick: () => {
            setFacts(facts.filter((_, row2) => row2 !== index));
            setApproved(false);
          }, children: "\u79FB\u9664" })
        ] }, index)),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", disabled: facts.length >= 12, onClick: () => {
          setFacts([...facts, emptyFact()]);
          setApproved(false);
        }, children: "\u6DFB\u52A0\u6750\u6599\u9875" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "checkbox", checked: approved, onChange: (event) => setApproved(event.target.checked) }),
        " \u786E\u8BA4\u5C06\u6240\u9009\u6848\u4F8B\u4E0E\u6750\u6599\u9875\u6458\u5F55\u53D1\u9001\u7ED9\u6240\u9009\u6A21\u578B\uFF0C\u5185\u5BB9\u987B\u901A\u8FC7\u9690\u79C1\u5BA1\u67E5"
      ] }),
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: !approved || !selected.length, children: matrix ? "\u91CD\u65B0\u751F\u6210" : "\u751F\u6210\u77E9\u9635" })
    ] }) }),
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
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("tr", { children: ["\u6848\u4F8B", "\u6848\u53F7 / \u6CD5\u9662 / \u65E5\u671F", "\u6765\u6E90", "\u76F8\u4F3C\u70B9", "\u533A\u522B", "\u9002\u7528\u9650\u5236", "\u6A21\u578B\u5224\u65AD", "\u4EBA\u5DE5\u5224\u65AD\u4E0E\u7406\u7531"].map((label) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("th", { scope: "col", children: label }, label)) }) }),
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
var support = (value) => value.split("\n").filter((v) => v.trim()).map((line) => {
  const n = line.indexOf("|");
  if (n < 1) throw new Error("\u652F\u6301\u4F9D\u636E\u8BF7\u6BCF\u884C\u586B\u5199 \u6765\u6E90ID|\u9010\u5B57\u5F15\u6587");
  return { sourceId: line.slice(0, n).trim(), quote: line.slice(n + 1).trim() };
});
var supportText = (value) => (value || []).map((ref) => ref.sourceId + "|" + ref.quote).join("\n");
function PatentPage({ navigationTarget, onNavigateApplication } = {}) {
  const [tab, setTab] = (0, import_react5.useState)("documents"), [meta, setMeta] = (0, import_react5.useState)(null), [caseRows, setCaseRows] = (0, import_react5.useState)([]), [rows, setRows] = (0, import_react5.useState)([]), [query, setQuery] = (0, import_react5.useState)(""), [archive, setArchive] = (0, import_react5.useState)("active"), [selected, setSelected] = (0, import_react5.useState)(null), [form, setForm] = (0, import_react5.useState)(null), [busy, setBusy] = (0, import_react5.useState)(false), [notice, setNotice] = (0, import_react5.useState)(""), [error, setError] = (0, import_react5.useState)(""), [confirm, setConfirm] = (0, import_react5.useState)(""), [catalog, setCatalog] = (0, import_react5.useState)(null), [catalogItem, setCatalogItem] = (0, import_react5.useState)(null), [field3, setField] = (0, import_react5.useState)("all"), [page, setPage] = (0, import_react5.useState)(1), [calcMethod, setCalcMethod] = (0, import_react5.useState)("fees"), [calc, setCalc] = (0, import_react5.useState)({ asOf: (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE"), patentType: "invention", fee: "application", reduction: "none", claims: "1", pages: "1", priorities: "0", patentYear: "1", grantPatentYear: "", lateBracket: "0", applicationDate: "", confirm_policy: false, confirm_reduction: false }), [valuation, setValuation] = (0, import_react5.useState)({ technology: "", legal: "", market: "", economic: "", strategy: "", assumptions: "", cashflows: "", discountBasisPoints: "" }), [mapping, setMapping] = (0, import_react5.useState)({ claimTerms: "", targetTerms: "" }), [result, setResult] = (0, import_react5.useState)(null);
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
    const value = await api("/documents?" + new URLSearchParams({ q: query, status: archive, ...navigationTarget?.caseId ? { caseId: navigationTarget.caseId } : {} }));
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
    api("/documents?" + new URLSearchParams({ q: query, status: archive, ...navigationTarget?.caseId ? { caseId: navigationTarget.caseId } : {} })).then((value) => {
      if (live) setRows(value.documents);
    }).catch((e) => {
      if (live) setError(e.message);
    });
    return () => {
      live = false;
    };
  }, [query, archive, navigationTarget]);
  (0, import_react5.useEffect)(() => {
    intent.current++;
    setForm(null);
    setSelected(null);
    setBusy(false);
    if (navigationTarget?.sourceId) run(() => open(navigationTarget.sourceId));
  }, [navigationTarget]);
  const change = (key, value) => setForm({ ...form, [key]: value }), input = (key, value) => setForm({ ...form, input: { ...form.input, [key]: value } }), collection = (key, index, patch) => input(key, form.input[key].map((row2, i) => i === index ? { ...row2, ...patch } : row2)), remove = (key, index) => input(key, form.input[key].filter((_, i) => i !== index));
  const button4 = (label, fn, disabled = busy, props = {}) => (0, import_react5.createElement)("button", { type: "button", onClick: fn, disabled, ...props }, label), muted = (message) => (0, import_react5.createElement)("p", { className: "patent-muted" }, message);
  const fieldInput = (label, value, onChange, type = "text", required = false) => (0, import_react5.createElement)("label", null, label, (0, import_react5.createElement)("input", { "aria-label": label, type, value: value ?? "", required, onChange: (e) => onChange(e.target.value) }));
  const area = (label, value, onChange, required = false) => (0, import_react5.createElement)("label", null, label, (0, import_react5.createElement)("textarea", { "aria-label": label, value: value ?? "", rows: 3, required, onChange: (e) => onChange(e.target.value) }));
  const choose = (label, value, onChange, values) => (0, import_react5.createElement)("label", null, label, (0, import_react5.createElement)("select", { "aria-label": label, value, onChange: (e) => onChange(e.target.value) }, Object.entries(values).map(([key, label2]) => (0, import_react5.createElement)("option", { key, value: key }, label2))));
  const download = async (path, filename) => {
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
  const state = async (status) => {
    const value = await api("/documents/state", { id: selected.document.id, expectedRevision: selected.document.revision, status, ...status === "reviewed" ? { confirm_review: true } : {} });
    setSelected(value);
    setConfirm("");
    await list();
    setNotice(status === "archived" ? "\u5DF2\u5F52\u6863\uFF0C\u53EF\u6062\u590D\u3002" : status === "reviewed" ? "\u5DF2\u8BB0\u5F55\u4EBA\u5DE5\u590D\u6838\uFF0C\u4E0D\u7B49\u540C\u5B98\u65B9\u5BA1\u5B9A\u3002" : "\u5DF2\u6062\u590D\u8349\u7A3F\u3002");
  };
  const search = async (next) => {
    setCatalog(null);
    setCatalogItem(null);
    const value = await bibliography(new URLSearchParams({ q: query, field: field3, page: String(next), pageSize: "20" }));
    setCatalog(value);
    setCatalogItem(null);
    setPage(next);
  };
  const calculate = () => run(async () => {
    let input2;
    if (calcMethod === "fees") {
      input2 = { ...calc, method: "fees" };
      for (const key of ["claims", "pages", "priorities", "patentYear", "lateBracket"]) input2[key] = Number(input2[key]);
      if (calc.grantPatentYear !== "") input2.grantPatentYear = Number(calc.grantPatentYear);
      else delete input2.grantPatentYear;
    } else if (calcMethod === "mapping") input2 = { method: "mapping", claimTerms: mapping.claimTerms.split(/\n/).filter(Boolean), targetTerms: mapping.targetTerms.split(/\n/).filter(Boolean) };
    else input2 = { method: "valuation", assumptions: valuation.assumptions, scores: Object.fromEntries(["technology", "legal", "market", "economic", "strategy"].map((key) => [key, valuation[key] === "" ? NaN : Number(valuation[key])])), cashflows: valuation.cashflows.split(/\n/).filter(Boolean), discountBasisPoints: valuation.discountBasisPoints === "" ? NaN : Number(valuation.discountBasisPoints) };
    setResult((await api("/calculate", input2)).result);
    setNotice("\u8BD5\u7B97\u5DF2\u5B8C\u6210\uFF0C\u8F93\u5165\u5047\u8BBE\u4E0E\u6765\u6E90\u53EF\u5728\u7ED3\u679C\u4E2D\u590D\u6838\u3002");
  });
  return (0, import_react5.createElement)(
    "section",
    { "data-patent-workbench": true, className: "patent-page" },
    (0, import_react5.createElement)("style", null, `.patent-page{padding:24px;background:var(--ds-bg-main);color:var(--ds-text);font:inherit;max-width:1180px;margin:auto}.patent-page input,.patent-page textarea,.patent-page select,.patent-page button{font:inherit;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:5px;padding:8px 10px}.patent-page textarea{width:100%;box-sizing:border-box;resize:vertical}.patent-page label{display:grid;gap:6px}.patent-page button{cursor:pointer}.patent-page button:disabled{opacity:.5;cursor:default}.patent-page button[aria-selected=true],.patent-page .patent-primary{background:var(--ds-accent);color:var(--ds-accent-foreground)}.patent-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.patent-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:16px 0}.patent-muted{color:var(--ds-text-muted);line-height:1.7}.patent-box{border:1px solid var(--ds-border);border-radius:6px;padding:14px;margin:14px 0}.patent-page pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8;font:inherit}.patent-page table{width:100%;border-collapse:collapse}.patent-page td,.patent-page th{text-align:left;padding:12px 8px;border-bottom:1px solid var(--ds-border)}.patent-page [role=alert]{color:var(--ds-danger)}@media(max-width:760px){.patent-page{padding:16px}.patent-fields{grid-template-columns:1fr}}`),
    (0, import_react5.createElement)("div", { className: "patent-actions", style: { justifyContent: "space-between" } }, (0, import_react5.createElement)("h1", null, "\u4E13\u5229\u5DE5\u4F5C\u53F0"), button4("\u65B0\u5EFA\u4E13\u5229\u8349\u7A3F", () => {
      setForm({ ...empty(), case_id: navigationTarget?.caseId || "" });
      setSelected(null);
      setTab("documents");
      setNotice("");
      setError("");
    }, busy, { className: "patent-primary" })),
    muted("\u4EA4\u5E95\u3001\u7533\u8BF7\u6587\u4EF6\u4E0E\u5BA1\u67E5\u7B54\u590D\u6CBF\u767B\u8BB0\u6750\u6599\u5F62\u6210\u53EF\u7F16\u8F91\u8349\u7A3F\u3002\u68C0\u7D22\u53EA\u8986\u76D6\u5BFC\u5165\u8457\u5F55\uFF0C\u4E0D\u81EA\u52A8\u7533\u8BF7\u6216\u8BA4\u5B9A\u4E13\u5229\u6709\u6548\u6027\u3002"),
    (0, import_react5.createElement)("nav", { role: "tablist", "aria-label": "\u4E13\u5229\u4F5C\u4E1A", className: "patent-actions" }, Object.entries({ documents: "\u4E13\u5229\u8349\u7A3F", catalog: "\u8457\u5F55\u68C0\u7D22", calculate: "\u4E13\u5229\u8BD5\u7B97" }).map(([key, label]) => button4(label, () => {
      if (form) {
        setError("\u8BF7\u5148\u4FDD\u5B58\u6216\u53D6\u6D88\u5F53\u524D\u8349\u7A3F\u518D\u5207\u6362\u4F5C\u4E1A\u3002");
        return;
      }
      setTab(key);
      setNotice("");
      setError("");
    }, false, { key, role: "tab", "aria-selected": tab === key }))),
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
      Object.entries(meta?.fields || {}).filter(([key]) => form.kind === "response" ? key === "notice" : key !== "notice").map(([key, label]) => (0, import_react5.createElement)("div", { key, style: { margin: "12px 0" } }, area(label, form.input[key], (v) => input(key, v)))),
      (0, import_react5.createElement)("h2", null, "\u6750\u6599\u6765\u6E90"),
      form.input.sources.map((row2, index) => (0, import_react5.createElement)("fieldset", { key: index, className: "patent-box" }, (0, import_react5.createElement)("legend", null, "\u6765\u6E90 " + (index + 1)), (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u6765\u6E90" + (index + 1) + " ID", row2.id, (v) => collection("sources", index, { id: v }), "text", true), fieldInput("\u6765\u6E90" + (index + 1) + "\u540D\u79F0", row2.title, (v) => collection("sources", index, { title: v }), "text", true), fieldInput("\u6765\u6E90" + (index + 1) + "\u94FE\u63A5", row2.url, (v) => collection("sources", index, { url: v }))), area("\u6765\u6E90" + (index + 1) + "\u539F\u6587", row2.text, (v) => collection("sources", index, { text: v }), true), button4("\u79FB\u9664\u6765\u6E90" + (index + 1), () => remove("sources", index)))),
      button4("\u6DFB\u52A0\u6750\u6599\u6765\u6E90", () => input("sources", [...form.input.sources, { id: "S" + (form.input.sources.length + 1), title: "", text: "", url: "" }])),
      form.kind !== "response" && (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("h2", null, "\u6743\u5229\u8981\u6C42"), form.input.claims.map((row2, index) => (0, import_react5.createElement)("fieldset", { key: index, className: "patent-box" }, (0, import_react5.createElement)("legend", null, "\u6743\u5229\u8981\u6C42 " + (index + 1)), (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u6743\u8981" + (index + 1) + "\u7F16\u53F7", row2.number, (v) => collection("claims", index, { number: Number(v) }), "number", true), fieldInput("\u6743\u8981" + (index + 1) + "\u5F15\u7528\uFF08\u9017\u53F7\u5206\u9694\uFF09", (row2.refs || []).join(","), (v) => collection("claims", index, { refs: v.split(/[,，]/).filter(Boolean).map(Number) }))), area("\u6743\u8981" + (index + 1) + "\u5185\u5BB9", row2.text, (v) => collection("claims", index, { text: v }), true), area("\u6743\u8981" + (index + 1) + "\u652F\u6301\u4F9D\u636E", row2.supportText ?? supportText(row2.support), (v) => collection("claims", index, { supportText: v })), button4("\u79FB\u9664\u6743\u8981" + (index + 1), () => remove("claims", index)))), button4("\u6DFB\u52A0\u6743\u5229\u8981\u6C42", () => input("claims", [...form.input.claims, { number: form.input.claims.length + 1, text: "", refs: [], support: [] }]))),
      form.kind === "response" && (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("h2", null, "\u9010\u9879\u7B54\u590D"), form.input.responses.map((row2, index) => (0, import_react5.createElement)("fieldset", { key: index, className: "patent-box" }, (0, import_react5.createElement)("legend", null, "\u7B54\u590D " + (index + 1)), area("\u7B54\u590D" + (index + 1) + "\u610F\u89C1\u6458\u5F55", row2.objection, (v) => collection("responses", index, { objection: v }), true), area("\u7B54\u590D" + (index + 1) + "\u4EBA\u5DE5\u7ACB\u573A", row2.position, (v) => collection("responses", index, { position: v }), true), area("\u7B54\u590D" + (index + 1) + "\u652F\u6301\u4F9D\u636E", row2.supportText ?? supportText(row2.support), (v) => collection("responses", index, { supportText: v })), button4("\u79FB\u9664\u7B54\u590D" + (index + 1), () => remove("responses", index)))), button4("\u6DFB\u52A0\u7B54\u590D\u610F\u89C1", () => input("responses", [...form.input.responses, { id: "response-" + (form.input.responses.length + 1), objection: "", position: "", support: [] }]))),
      (0, import_react5.createElement)("h2", null, "\u4EBA\u5DE5\u7F16\u8F91\u6B63\u6587"),
      area("\u4EBA\u5DE5\u7F16\u8F91\u6B63\u6587\uFF08\u53EF\u7559\u7A7A\uFF0C\u4FDD\u5B58\u65F6\u6309\u6750\u6599\u751F\u6210\uFF09", form.body, (v) => change("body", v)),
      muted("\u624B\u5DE5\u6B63\u6587\u4E0E\u7ED3\u6784\u5316\u6750\u6599\u5206\u522B\u4FDD\u7559\u3002\u4FEE\u6539\u6B63\u6587\u4E0D\u4EE3\u8868\u5176\u5DF2\u901A\u8FC7\u7ED3\u6784\u6216\u6CD5\u5F8B\u5BA1\u5B9A\uFF1B\u4FDD\u5B58\u540E\u53EF\u8BFB\u53D6\u6280\u672F\u50A8\u5907\u539F\u578B\u3002"),
      (0, import_react5.createElement)("div", { className: "patent-actions" }, (0, import_react5.createElement)("button", { type: "submit", className: "patent-primary", disabled: busy }, "\u4FDD\u5B58\u4E13\u5229\u8349\u7A3F"), button4("\u53D6\u6D88\u8349\u7A3F\u7F16\u8F91", () => {
        setForm(null);
        setNotice("\u5DF2\u53D6\u6D88\uFF0C\u4FEE\u6539\u672A\u4FDD\u5B58\u3002");
      }, busy))
    ) : selected ? (0, import_react5.createElement)(
      "article",
      null,
      (0, import_react5.createElement)("div", { className: "patent-actions", style: { marginTop: 20 } }, (0, import_react5.createElement)("h2", null, selected.document.title), button4("\u7F16\u8F91\u4E13\u5229\u8349\u7A3F", () => setForm(JSON.parse(JSON.stringify(selected.document))), busy), button4("\u8FD4\u56DE\u8349\u7A3F\u5217\u8868", () => setSelected(null), busy), button4("\u5BFC\u51FAWord\u8349\u7A3F", () => run(word)), button4("\u5BFC\u51FAMarkdown", () => run(() => download("/documents/export?id=" + selected.document.id, selected.document.id + ".md"))), button4("\u5BFC\u51FA\u6765\u6E90\u4E0E\u5386\u53F2JSON", () => run(() => download("/documents/export?id=" + selected.document.id + "&format=json", selected.document.id + ".json")))),
      muted("\u72B6\u6001\uFF1A" + { draft: "\u8349\u7A3F", reviewed: "\u4EBA\u5DE5\u5DF2\u590D\u6838", archived: "\u5DF2\u5F52\u6863" }[selected.document.status] + " \xB7 \u4FEE\u8BA2 " + selected.document.revision + " \xB7 \u4E13\u4E1A\u7ED3\u8BBA\u5C1A\u5F85\u6838\u9A8C"),
      (0, import_react5.createElement)("div", { className: "patent-actions" }, selected.document.case_id && button4("\u6253\u5F00\u5173\u8054\u6848\u4EF6", () => {
        if (!onNavigateApplication?.("juscite-cases-workbench", { caseId: selected.document.case_id })) setError("\u6848\u4EF6\u5165\u53E3\u6682\u4E0D\u53EF\u7528\u3002");
      }, busy), selected.document.status !== "reviewed" && selected.document.status !== "archived" && button4("\u767B\u8BB0\u4EBA\u5DE5\u590D\u6838", () => setConfirm("reviewed"), busy), selected.document.status === "archived" ? button4("\u6062\u590D\u5F52\u6863\u8349\u7A3F", () => run(() => state("draft")), busy) : button4("\u5F52\u6863\u4E13\u5229\u8349\u7A3F", () => run(() => state("archived")), busy)),
      confirm === "reviewed" && (0, import_react5.createElement)("div", { className: "patent-box" }, (0, import_react5.createElement)("p", null, "\u4EC5\u8BB0\u5F55\u4F60\u5DF2\u6838\u5BF9\u672C\u7A3F\uFF0C\u4E0D\u8BA4\u8BC1\u4E13\u5229\u6027\u3001\u4FDD\u62A4\u8303\u56F4\u6216\u5B98\u65B9\u53D7\u7406\u3002"), button4("\u786E\u8BA4\u4EBA\u5DE5\u590D\u6838", () => run(() => state("reviewed"))), button4("\u53D6\u6D88\u4EBA\u5DE5\u590D\u6838", () => setConfirm(""))),
      (0, import_react5.createElement)("section", { "aria-label": "\u4E13\u5229\u6750\u6599\u68C0\u67E5", className: "patent-box" }, (0, import_react5.createElement)("h3", null, "\u6750\u6599\u4E0E\u673A\u68B0\u6838\u5BF9"), muted("\u7F3A\u9879\uFF1A" + (selected.document.report.missing.join("\u3001") || "\u672C\u6B21\u6E05\u5355\u672A\u89C1\u7F3A\u9879") + "\uFF1B\u9010\u5B57\u56DE\u9A8C\uFF1A" + (selected.document.report.mechanicalPass ? "\u901A\u8FC7" : "\u9700\u6838\u5BF9") + "\u3002\u6B63\u5F0F\u63D0\u4EA4\u51C6\u5907\u72B6\u6001\uFF1A\u672A\u786E\u8BA4\u3002"), selected.document.report.bodyEdited && muted("\u6B63\u6587\u5DF2\u7531\u4EBA\u5DE5\u72EC\u7ACB\u7F16\u8F91\uFF0C\u7ED3\u6784\u56DE\u9A8C\u53EA\u9488\u5BF9\u767B\u8BB0\u6750\u6599\uFF0C\u4E0D\u8986\u76D6\u6B63\u6587\u542B\u4E49\u3002"), (0, import_react5.createElement)("ul", null, selected.document.report.findings.map((f, i) => (0, import_react5.createElement)("li", { key: i }, f.subject + " \xB7 " + f.message)))),
      (0, import_react5.createElement)("pre", { "aria-label": "\u4E13\u5229\u8349\u7A3F\u6B63\u6587" }, selected.document.body),
      (0, import_react5.createElement)("h3", null, "\u7248\u672C\u5386\u53F2"),
      selected.versions.length ? selected.versions.map((row2) => (0, import_react5.createElement)("div", { key: row2.revision, className: "patent-actions" }, (0, import_react5.createElement)("span", null, "\u4FEE\u8BA2 " + row2.revision + " \xB7 " + row2.reason), button4("\u6062\u590D\u4FEE\u8BA2" + row2.revision, () => setConfirm("restore:" + row2.revision)), confirm === "restore:" + row2.revision && (0, import_react5.createElement)(import_react5.default.Fragment, null, button4("\u786E\u8BA4\u6062\u590D\u4FEE\u8BA2" + row2.revision, () => run(async () => {
        setSelected(await api("/documents/restore", { id: selected.document.id, expectedRevision: selected.document.revision, version: row2.revision }));
        setConfirm("");
        setNotice("\u5DF2\u53E6\u5B58\u4E3A\u65B0\u4FEE\u8BA2\uFF0C\u65E7\u7248\u4FDD\u7559\u3002");
        await list();
      })), button4("\u53D6\u6D88\u7248\u672C\u6062\u590D", () => setConfirm(""))))) : muted("\u5C1A\u65E0\u88AB\u66FF\u6362\u7684\u65E7\u7248\u672C\u3002")
    ) : (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u641C\u7D22\u4E13\u5229\u8349\u7A3F", query, setQuery), choose("\u8349\u7A3F\u5F52\u6863\u8303\u56F4", archive, setArchive, { active: "\u672A\u5F52\u6863", archived: "\u5DF2\u5F52\u6863", all: "\u5168\u90E8" })), rows.length ? (0, import_react5.createElement)("table", { "aria-label": "\u4E13\u5229\u8349\u7A3F\u5217\u8868" }, (0, import_react5.createElement)("thead", null, (0, import_react5.createElement)("tr", null, ["\u540D\u79F0", "\u4F5C\u4E1A", "\u72B6\u6001"].map((label) => (0, import_react5.createElement)("th", { key: label }, label)))), (0, import_react5.createElement)("tbody", null, rows.map((row2) => (0, import_react5.createElement)("tr", { key: row2.id }, (0, import_react5.createElement)("td", null, button4(row2.title, () => run(() => open(row2.id)))), (0, import_react5.createElement)("td", null, meta?.kinds[row2.kind]), (0, import_react5.createElement)("td", null, { draft: "\u8349\u7A3F", reviewed: "\u4EBA\u5DE5\u5DF2\u590D\u6838", archived: "\u5DF2\u5F52\u6863" }[row2.status]))))) : muted("\u5C1A\u65E0\u4E13\u5229\u8349\u7A3F\uFF0C\u70B9\u51FB\u201C\u65B0\u5EFA\u4E13\u5229\u8349\u7A3F\u201D\u767B\u8BB0\u6280\u672F\u6750\u6599\u3002"))),
    tab === "catalog" && (0, import_react5.createElement)("section", null, (0, import_react5.createElement)("h2", null, "\u672C\u5730\u8457\u5F55\u68C0\u7D22"), muted("\u4EC5\u5728\u7528\u6237\u5BFC\u5165\u7684\u8BB0\u5F55\u4E2D\u68C0\u7D22\u3002\u6765\u6E90\u58F0\u660E\u5B8C\u6574\u4E5F\u4E0D\u7B49\u4E8E\u5DF2\u7ECF\u904D\u5386\u5B98\u65B9\u6570\u636E\u5E93\uFF1B\u5B98\u65B9\u6CD5\u5F8B\u72B6\u6001\u4E0E\u8EAB\u4EFD\u5747\u672A\u6838\u9A8C\u3002"), (0, import_react5.createElement)("div", { className: "patent-fields" }, fieldInput("\u8457\u5F55\u68C0\u7D22\u8BCD", query, setQuery), choose("\u8457\u5F55\u68C0\u7D22\u5B57\u6BB5", field3, setField, { all: "\u5168\u90E8\u6587\u5B57", publication_no: "\u516C\u5E03/\u516C\u544A\u53F7", title: "\u540D\u79F0", applicant: "\u7533\u8BF7\u4EBA", inventor: "\u53D1\u660E\u4EBA", ipc: "IPC", abstract: "\u6458\u8981" })), (0, import_react5.createElement)("div", { className: "patent-actions" }, button4("\u68C0\u7D22\u8457\u5F55", () => run(() => search(1)), busy, { className: "patent-primary" }), (0, import_react5.createElement)("label", null, "\u5BFC\u5165\u8457\u5F55JSON", (0, import_react5.createElement)("input", { "aria-label": "\u5BFC\u5165\u8457\u5F55JSON", type: "file", accept: ".json", disabled: busy, onChange: (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) run(async () => {
        const value = await api("/catalog/import", JSON.parse(await file.text()));
        await search(1);
        setNotice("\u5DF2\u5BFC\u5165 " + value.count + " \u6761\uFF0C\u6765\u6E90\u8EAB\u4EFD\u4ECD\u672A\u6838\u9A8C\u3002");
      });
    } }))), catalog && (0, import_react5.createElement)(import_react5.default.Fragment, null, muted("\u5339\u914D " + catalog.total + " \u6761 \xB7 \u672C\u5730\u5171 " + catalog.coverage.localRecords + " \u6761 \xB7 \u7B2C " + catalog.page + " \u9875 \xB7 \u5F53\u524D\u7ED3\u679C" + (catalog.complete ? "\u5DF2\u8BFB\u5B8C" : "\u672A\u8BFB\u5B8C")), catalog.coverage.batches.map((batch) => muted(batch.title + "\uFF1A\u5BFC\u5165 " + batch.record_count + " \u6761\uFF0C\u6765\u6E90\u8986\u76D6\u4E3A\u4EBA\u5DE5\u58F0\u660E " + batch.coverage)), catalog.records.length ? (0, import_react5.createElement)("table", { "aria-label": "\u8457\u5F55\u68C0\u7D22\u7ED3\u679C" }, (0, import_react5.createElement)("tbody", null, catalog.records.map((row2) => (0, import_react5.createElement)("tr", { key: row2.id }, (0, import_react5.createElement)("td", null, row2.publication_no), (0, import_react5.createElement)("td", null, button4(row2.title, () => run(async () => setCatalogItem(await api("/catalog/item?id=" + row2.id))))), (0, import_react5.createElement)("td", null, row2.applicants || "\u7533\u8BF7\u4EBA\u672A\u767B\u8BB0"))))) : muted("\u5F53\u524D\u672C\u5730\u8303\u56F4\u672A\u547D\u4E2D\uFF0C\u8BF7\u8C03\u6574\u5173\u952E\u8BCD\u6216\u5BFC\u5165\u6709\u6765\u6E90\u7684\u8457\u5F55\u8BB0\u5F55\u3002"), (0, import_react5.createElement)("div", { className: "patent-actions" }, button4("\u8457\u5F55\u4E0A\u4E00\u9875", () => run(() => search(page - 1)), busy || page <= 1), button4("\u8457\u5F55\u4E0B\u4E00\u9875", () => run(() => search(page + 1)), busy || catalog.complete))), catalogItem && (0, import_react5.createElement)("article", { className: "patent-box" }, (0, import_react5.createElement)("h3", null, catalogItem.record.title), (0, import_react5.createElement)("dl", null, Object.entries({ \u516C\u5E03\u53F7: catalogItem.record.publication_no, \u7533\u8BF7\u4EBA: catalogItem.record.applicants, \u53D1\u660E\u4EBA: catalogItem.record.inventors, IPC: catalogItem.record.ipc, \u7533\u8BF7\u65E5: catalogItem.record.application_date, \u516C\u5F00\u65E5: catalogItem.record.publication_date, \u6765\u6E90: catalogItem.source.title, \u539F\u59CB\u94FE\u63A5: catalogItem.record.source_url || catalogItem.source.url }).map(([key, value]) => (0, import_react5.createElement)("div", { key }, (0, import_react5.createElement)("dt", null, key), (0, import_react5.createElement)("dd", null, value || "\u672A\u767B\u8BB0")))), (0, import_react5.createElement)("p", { style: { whiteSpace: "pre-wrap" } }, catalogItem.record.abstract || "\u6458\u8981\u672A\u767B\u8BB0"))),
    tab === "calculate" && (0, import_react5.createElement)("section", null, (0, import_react5.createElement)("h2", null, "\u4E13\u5229\u8BD5\u7B97"), choose("\u8BD5\u7B97\u9879\u76EE", calcMethod, (v) => {
      setCalcMethod(v);
      setResult(null);
    }, { fees: "\u56FD\u5185\u666E\u901A\u5B98\u8D39", valuation: "\u4EBA\u5DE5\u4F30\u503C\u5047\u8BBE", mapping: "\u6587\u5B57\u96C6\u5408\u5BF9\u7167" }), calcMethod === "fees" ? (0, import_react5.createElement)("div", { className: "patent-fields" }, choose("\u5B98\u8D39\u4E13\u5229\u7C7B\u578B", calc.patentType, (v) => setCalc({ ...calc, patentType: v }), meta?.patentTypes || { invention: "\u53D1\u660E", utility: "\u5B9E\u7528\u65B0\u578B", design: "\u5916\u89C2\u8BBE\u8BA1" }), choose("\u8D39\u79CD", calc.fee, (v) => setCalc({ ...calc, fee: v }), { application: "\u7533\u8BF7\u8D39\u53CA\u9644\u52A0", examination: "\u5B9E\u8D28\u5BA1\u67E5\u8D39", review: "\u590D\u5BA1\u8D39", annual: "\u5E74\u8D39" }), fieldInput("\u6536\u8D39\u9002\u7528\u65E5\u671F", calc.asOf, (v) => setCalc({ ...calc, asOf: v }), "date", true), choose("\u5DF2\u83B7\u51C6\u9002\u7528\u7684\u8D39\u51CF", calc.reduction, (v) => setCalc({ ...calc, reduction: v }), { none: "\u4E0D\u51CF\u7F34", 85: "\u51CF\u7F3485%", 70: "\u51CF\u7F3470%", open15: "\u5F00\u653E\u8BB8\u53EF\u5E74\u8D39\u51CF\u514D15%" }), ...Object.entries(calc.fee === "annual" ? { patentYear: "\u660E\u786E\u4E13\u5229\u5E74\u5EA6", grantPatentYear: "\u6388\u6743\u6240\u5728\u4E13\u5229\u5E74\u5EA6", lateBracket: "\u4EBA\u6838\u6EDE\u7EB3\u68630\u20135", applicationDate: "\u5916\u89C2\u5B9E\u9645\u7533\u8BF7\u65E5" } : calc.fee === "application" ? { claims: "\u6743\u5229\u8981\u6C42\u9879\u6570", pages: "\u8BF4\u660E\u4E66\u9875\u6570", priorities: "\u4F18\u5148\u6743\u9879\u6570" } : {}).map(([key, label]) => fieldInput(label, calc[key], (v) => setCalc({ ...calc, [key]: v }), key === "applicationDate" ? "date" : "number")), (0, import_react5.createElement)("label", null, (0, import_react5.createElement)("span", null, (0, import_react5.createElement)("input", { type: "checkbox", checked: calc.confirm_policy, onChange: (e) => setCalc({ ...calc, confirm_policy: e.target.checked }) }), " \u5DF2\u6838\u5BF9\u4E3A\u56FD\u5185\u666E\u901A\u7A0B\u5E8F\uFF0C\u4E0D\u542BPCT/\u6D77\u7259/\u8865\u507F\u671F")), (0, import_react5.createElement)("label", null, (0, import_react5.createElement)("span", null, (0, import_react5.createElement)("input", { type: "checkbox", checked: calc.confirm_reduction, onChange: (e) => setCalc({ ...calc, confirm_reduction: e.target.checked }) }), " \u6240\u9009\u8D39\u51CF\u5DF2\u83B7\u51C6\u4E14\u9002\u7528\u672C\u6B21\u8D39\u79CD"))) : calcMethod === "valuation" ? (0, import_react5.createElement)(import_react5.default.Fragment, null, muted("\u4E94\u7EF4\u6743\u91CD25/25/25/15/10\u4E3A\u81EA\u8BBE\u542F\u53D1\u5F0F\uFF0C\u975E\u6CD5\u5B9A\u4F30\u4EF7\u3002\u8BC4\u5206/\u73B0\u91D1\u6D41/\u6298\u73B0\u7387\u5FC5\u987B\u660E\u786E\uFF1B\u654F\u611F\u6027\u53EA\u5C55\u793A\u6298\u73B0\u7387\xB1100\u57FA\u70B9\u3002"), (0, import_react5.createElement)("div", { className: "patent-fields" }, ...Object.entries({ technology: "\u6280\u672F\u8BC4\u52060\u2013100", legal: "\u6CD5\u5F8B\u8BC4\u52060\u2013100", market: "\u5E02\u573A\u8BC4\u52060\u2013100", economic: "\u7ECF\u6D4E\u8BC4\u52060\u2013100", strategy: "\u6218\u7565\u8BC4\u52060\u2013100", discountBasisPoints: "\u5E74\u6298\u73B0\u7387\uFF08\u57FA\u70B9\uFF09" }).map(([key, label]) => fieldInput(label, valuation[key], (v) => setValuation({ ...valuation, [key]: v }), "number"))), area("\u53C2\u6570\u5047\u8BBE\u4E0E\u5C40\u9650", valuation.assumptions, (v) => setValuation({ ...valuation, assumptions: v }), true), area("\u5404\u5E74\u51C0\u73B0\u91D1\u6D41\uFF08\u6574\u6570\u5206\uFF0C\u6BCF\u884C\u4E00\u5E74\uFF09", valuation.cashflows, (v) => setValuation({ ...valuation, cashflows: v }), true)) : (0, import_react5.createElement)(import_react5.default.Fragment, null, muted("\u8BCD\u9879\u5B8C\u5168\u7531\u4EBA\u5DE5\u6307\u5B9A\uFF1B\u96C6\u5408\u91CD\u53E0\u4E0D\u662F\u6280\u672F\u7279\u5F81\u7B49\u540C\u3001\u4FB5\u6743\u6216\u4E13\u5229\u6027\u7ED3\u8BBA\u3002"), area("\u6743\u8981\u8BCD\u9879\uFF08\u6BCF\u884C\u4E00\u4E2A\uFF09", mapping.claimTerms, (v) => setMapping({ ...mapping, claimTerms: v })), area("\u5BF9\u7167\u8BCD\u9879\uFF08\u6BCF\u884C\u4E00\u4E2A\uFF09", mapping.targetTerms, (v) => setMapping({ ...mapping, targetTerms: v }))), button4("\u6267\u884C\u4E13\u5229\u8BD5\u7B97", calculate, busy, { className: "patent-primary", style: { marginTop: 16 } }), result && (0, import_react5.createElement)("section", { "aria-label": "\u4E13\u5229\u8BD5\u7B97\u7ED3\u679C", className: "patent-box" }, (0, import_react5.createElement)("h3", null, "\u8BD5\u7B97\u7ED3\u679C"), result.method === "fees" ? (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("p", null, "\u6240\u9009\u5B98\u8D39\u5408\u8BA1 ", (0, import_react5.createElement)("strong", null, money(result.total_cents) + " \u5143")), (0, import_react5.createElement)("table", { "aria-label": "\u5B98\u8D39\u8BA1\u7B97\u660E\u7EC6" }, (0, import_react5.createElement)("tbody", null, result.lines.map((row2, index) => (0, import_react5.createElement)("tr", { key: index }, (0, import_react5.createElement)("td", null, row2.name), (0, import_react5.createElement)("td", null, money(row2.amount_cents) + " \u5143"))))), (0, import_react5.createElement)("p", null, (0, import_react5.createElement)("a", { href: result.authority.source, target: "_blank", rel: "noreferrer" }, "\u56FD\u5BB6\u77E5\u8BC6\u4EA7\u6743\u5C40\u6536\u8D39\u6307\u5357"), " \xB7 \u6838\u9A8C\u81F3 " + result.authority.verifiedOn)) : result.method === "valuation" ? (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("p", null, "\u4EBA\u5DE5\u7EFC\u5408\u8BC4\u5206 ", (0, import_react5.createElement)("strong", null, result.score + " / 100"), " \xB7 \u5047\u8BBE\u6536\u76CA\u73B0\u503C ", (0, import_react5.createElement)("strong", null, money(result.npv_cents) + " \u5143")), (0, import_react5.createElement)("p", null, "\u53C2\u6570\u5047\u8BBE\uFF1A" + result.assumptions), (0, import_react5.createElement)("table", { "aria-label": "\u4F30\u503C\u654F\u611F\u6027" }, (0, import_react5.createElement)("tbody", null, result.sensitivity.map((row2) => (0, import_react5.createElement)("tr", { key: row2.discountBasisPoints }, (0, import_react5.createElement)("td", null, "\u5E74\u6298\u73B0\u7387 " + row2.discountBasisPoints / 100 + "%"), (0, import_react5.createElement)("td", null, money(row2.npv_cents) + " \u5143")))))) : (0, import_react5.createElement)(import_react5.default.Fragment, null, (0, import_react5.createElement)("p", null, "\u8BCD\u9879\u91CD\u53E0 ", (0, import_react5.createElement)("strong", null, result.similarityPercent + "%"), " \xB7 " + result.numerator + " / " + result.denominator + " \u4E2A\u4E0D\u540C\u8BCD\u9879"), (0, import_react5.createElement)("p", null, "\u5171\u540C\u8BCD\u9879\uFF1A" + (result.intersection.join("\u3001") || "\u65E0"))), muted(result.scope), (0, import_react5.createElement)("details", null, (0, import_react5.createElement)("summary", null, "\u67E5\u770B\u8BA1\u7B97\u56DE\u6267"), (0, import_react5.createElement)("pre", null, JSON.stringify(result, null, 2)))))
  );
}

// plugins/dsh-engine/legal/client/legal-client.js
var h5 = import_react6.default.createElement;
var runtimeRequest = (...args) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(...args);
var nativeWindowCommand = (command) => window.dsGui.nativeWindowCommand(command);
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
function createSourceConsole() {
  let snapshot = { state: null, status: "", saving: false };
  const listeners = /* @__PURE__ */ new Set();
  let stop;
  let mounted = false;
  const read = () => getAutoClaimState(runtimeRequest);
  const publish = (update) => {
    if (!mounted) return;
    snapshot = { ...snapshot, ...update };
    for (const listener of listeners) listener();
  };
  const schedule = () => {
    stop?.();
    stop = snapshot.state?.enabled && startAutoClaim({
      read,
      claim: (signal, statusOnly) => claimDailyToken(nativeWindowCommand, signal, globalThis, statusOnly),
      saveError: async (lastError) => {
        const result = await runtimeRequest("/v1/dsh/plugin-api/api/juscite-legal/source-settings", "POST", JSON.stringify({ lastError }));
        if (!result.ok) throw new Error("source_settings_write_failed");
      },
      report: (status, state) => publish(state ? { status, state } : { status })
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
  const { state, status, saving } = import_react6.default.useSyncExternalStore(sourceConsole.subscribe, sourceConsole.getSnapshot);
  const opening = import_react6.default.useRef(null);
  const [pending, setPending] = import_react6.default.useState(null);
  const [openError, setOpenError] = import_react6.default.useState(false);
  import_react6.default.useEffect(() => () => {
    const current = opening.current;
    opening.current = null;
    current?.abort();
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
  const buttonStyle = "rounded-md border border-ds-border px-2 py-1 text-ds-ink hover:bg-ds-hover disabled:opacity-60";
  return h5(
    "section",
    { "aria-label": "\u6CD5\u6E90\u63A7\u5236\u53F0", className: "shrink-0 border-b border-ds-border px-4 py-3 text-sm" },
    h5("div", { className: "mb-2 font-medium" }, "\u6CD5\u6E90\u63A7\u5236\u53F0"),
    h5(
      "div",
      { className: "flex flex-wrap items-center gap-2" },
      ...Object.entries(sourceProfiles).map(([source, name]) => h5("button", {
        key: source,
        type: "button",
        disabled: pending !== null,
        className: buttonStyle,
        onClick: () => void open(source)
      }, name)),
      pending && h5("button", { type: "button", className: buttonStyle, onClick: () => opening.current?.abort() }, "\u53D6\u6D88\u6253\u5F00")
    ),
    h5(
      "label",
      { className: "mt-2 inline-flex items-center gap-2" },
      h5("input", { type: "checkbox", checked: state?.enabled === true, disabled: !state || saving, onChange: () => void sourceConsole.toggle() }),
      "\u5317\u5927\u6CD5\u5B9D\u6BCF\u65E5\u81EA\u52A8\u9886\u53D6\u79EF\u5206\uFF08\u6CD5\u5F8B\u6CD5\u89C4\u9875\u6253\u5F00\u671F\u95F4\uFF09"
    ),
    h5(
      "p",
      { role: "status", className: "mt-1 text-ds-muted" },
      openError ? "\u63A7\u5236\u53F0\u6253\u5F00\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5" : sourceStatus[status] ?? (state?.enabled && state.lastClaimDate ? "\u4E0A\u6B21\u786E\u8BA4\u9886\u53D6 " + state.lastClaimDate : "")
    )
  );
}
function SourceConsolePage(props) {
  const sourceConsole = import_react6.default.useMemo(createSourceConsole, []);
  import_react6.default.useEffect(() => sourceConsole.mount(), [sourceConsole]);
  return h5(
    "div",
    { className: "flex h-full min-h-0 flex-col overflow-auto" },
    h5(SourceConsoleToolbar, { sourceConsole }),
    h5(DeliveryLookup, { lawApi: props.lawApi }),
    h5(LawLibraryView, props)
  );
}
var button3 = "rounded-md border border-ds-border px-2 py-1 disabled:opacity-60";
var field2 = "rounded-md border border-ds-border bg-ds-surface px-2 py-1";
async function auditRequest(path, body) {
  const response = await runtimeRequest(
    "/v1/dsh/plugin-api/api/juscite-" + path,
    body === void 0 ? "GET" : "POST",
    body === void 0 ? void 0 : JSON.stringify(body)
  );
  const value = JSON.parse(response.body || "{}");
  if (!response.ok) throw new Error(value.message || value.error || "\u8BF7\u6C42\u5931\u8D25");
  return value;
}
var legalCaseBriefRequest = (path, body) => auditRequest("legal/" + path, body);
function CitationAuditPanel() {
  const [documents, setDocuments] = import_react6.default.useState([]);
  const [capabilities, setCapabilities] = import_react6.default.useState({});
  const [documentId, setDocumentId] = import_react6.default.useState("");
  const [revision, setRevision] = import_react6.default.useState("");
  const [mode, setMode] = import_react6.default.useState("score");
  const [sourceRefs, setSourceRefs] = import_react6.default.useState("");
  const [model, setModel] = import_react6.default.useState("");
  const [budget, setBudget] = import_react6.default.useState(12);
  const [scoreConsent, setScoreConsent] = import_react6.default.useState(false);
  const [report, setReport] = import_react6.default.useState(null);
  const [busy, setBusy] = import_react6.default.useState(false);
  const [error, setError] = import_react6.default.useState("");
  import_react6.default.useEffect(() => {
    let active = true;
    Promise.all([auditRequest("docs/documents?limit=100"), auditRequest("legal/citation-audits/capabilities")]).then(([value, available]) => {
      if (active) {
        setDocuments(value.documents);
        setCapabilities(available);
      }
    }).catch((error2) => {
      if (active) setError(error2.message);
    });
    return () => {
      active = false;
    };
  }, []);
  import_react6.default.useEffect(() => {
    if (report?.status !== "running") return;
    let active = true;
    const timer = setTimeout(() => {
      auditRequest("legal/citation-audits/status?" + new URLSearchParams({ runId: report.id })).then((value) => {
        if (active) setReport(value);
      }).catch((error2) => {
        if (active) setError(error2.message);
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
      setReport(await auditRequest("legal/citation-audits/" + name, body));
    } catch (error2) {
      setError(error2.message);
    } finally {
      setBusy(false);
    }
  };
  const counts = report?.objective.counts;
  return h5(
    "section",
    { className: "space-y-3 p-4", "aria-label": "\u6CD5\u5F8B\u6838\u7A3F", "data-citation-audit": true },
    h5("h1", { className: "text-lg font-semibold" }, "\u6CD5\u5F8B\u6838\u7A3F"),
    h5(
      "form",
      { className: "flex flex-wrap items-end gap-3", onSubmit: (event) => {
        event.preventDefault();
        void command("start", {
          documentId,
          revision: Number(revision),
          mode,
          model,
          scoreConsent,
          budget: Number(budget),
          sourceRefs: sourceRefs.split(",").map((value) => value.trim()).filter(Boolean)
        });
      } },
      h5("label", null, "\u6587\u7A3F ", h5("select", { required: true, className: field2, value: documentId, onChange: (event) => {
        const id = event.target.value;
        setDocumentId(id);
        setRevision(documents.find((item) => item.id === id)?.revision ?? "");
        setScoreConsent(false);
      } }, h5("option", { value: "" }, "\u9009\u62E9\u6587\u7A3F"), ...documents.map((item) => h5("option", { key: item.id, value: item.id }, item.title)))),
      h5("label", null, "\u7248\u672C ", h5("input", {
        type: "number",
        min: 1,
        required: true,
        className: field2,
        value: revision,
        onChange: (event) => {
          setRevision(event.target.value);
          setScoreConsent(false);
        }
      })),
      h5("label", null, "\u6A21\u5F0F ", h5(
        "select",
        { className: field2, value: mode, onChange: (event) => setMode(event.target.value) },
        h5("option", { value: "score" }, "\u4E24\u5C42\u8BC4\u5206"),
        h5("option", { value: "adversarial", disabled: !capabilities.adversarial }, "\u6DF1\u5165\u6838\u7A3F")
      )),
      h5("label", null, "\u6A21\u578B ", h5("input", { className: field2, value: model, onChange: (event) => {
        setModel(event.target.value);
        setScoreConsent(false);
      } })),
      h5("label", null, "\u8C03\u7528\u9884\u7B97 ", h5("input", {
        type: "number",
        min: 1,
        max: 12,
        required: true,
        className: field2,
        value: budget,
        onChange: (event) => setBudget(event.target.value)
      })),
      h5("label", null, "\u6CD5\u6E90\u7248\u672C\u5F15\u7528 ", h5("input", { className: field2, placeholder: "\u7528\u9017\u53F7\u5206\u9694", value: sourceRefs, onChange: (event) => setSourceRefs(event.target.value) })),
      h5(
        "label",
        null,
        h5("input", { type: "checkbox", checked: scoreConsent, onChange: (event) => setScoreConsent(event.target.checked) }),
        "\u5141\u8BB8\u5C06\u6240\u9009\u6587\u7A3F\u7248\u672C\u63D0\u4EA4\u7ED9\u8BE5\u8BC4\u5206\u6A21\u578B"
      ),
      h5("button", { className: button3, disabled: busy || report?.status === "running" }, "\u5F00\u59CB\u6838\u7A3F")
    ),
    !capabilities.adversarial && h5("p", { className: "text-ds-muted" }, "\u6DF1\u5165\u6838\u7A3F\u4E0D\u53EF\u7528\uFF08P10-W04 \u9694\u79BB\u5B50\u4EFB\u52A1\u672A\u63A5\u5165\uFF09"),
    error && h5("p", { role: "alert" }, error),
    report && h5(
      "div",
      { className: "space-y-3", "aria-live": "polite" },
      h5("p", null, "\u62A5\u544A ", report.id, " \xB7 \u7248\u672C ", report.revision, " \xB7 ", {
        running: "\u6838\u7A3F\u4E2D",
        completed: "\u6838\u7A3F\u5B8C\u6210",
        failed: "\u6838\u7A3F\u5931\u8D25",
        cancelled: "\u5DF2\u505C\u6B62",
        interrupted: "\u8FD0\u884C\u5DF2\u4E2D\u65AD"
      }[report.status], report.limit === "round_limit" ? " \xB7 \u5DF2\u8FBE\u4E09\u8F6E\u4E0A\u9650" : report.limit === "budget_limit" ? " \xB7 \u8C03\u7528\u9884\u7B97\u8017\u5C3D" : ""),
      report.status === "running" && h5("button", {
        className: button3,
        disabled: busy,
        onClick: () => void command("cancel", { runId: report.id })
      }, "\u505C\u6B62\u6838\u7A3F"),
      h5(
        "div",
        { className: "grid gap-4 md:grid-cols-2" },
        h5(
          "section",
          { "aria-label": "\u5BA2\u89C2\u6838\u5BF9" },
          h5("h2", null, "\u5BA2\u89C2\u6838\u5BF9"),
          h5(
            "p",
            { className: report.objective.status === "unavailable" || counts?.unverified || counts?.mismatch ? "border-l-4 border-red-600 pl-2" : "" },
            report.objective.message || (report.objective.status === "checked" ? "\u5DF2\u5B9E\u9645\u6838\u5BF9 " + counts.matched + " \xB7 \u65E0\u6CD5\u6838\u5BF9 " + counts.unverified + " \xB7 \u4E0D\u5339\u914D " + counts.mismatch : "\u7B49\u5F85\u6838\u5BF9")
          ),
          ...report.objective.findings.map((row2) => h5(
            "article",
            { key: row2.id, className: "border-b border-ds-border py-1" },
            h5("p", null, { matched: "\u5DF2\u5B9E\u9645\u6838\u5BF9", unverified: "\u65E0\u6CD5\u6838\u5BF9", mismatch: "\u4E0D\u5339\u914D" }[row2.category], " \xB7 ", row2.reason),
            h5("p", null, row2.original || row2.occurrence?.text, " \u2192 ", row2.observed, " ", row2.sourceLocation),
            ...[["accept", "\u91C7\u7EB3"], ["reject", "\u9A73\u56DE"]].map(([decision, label]) => h5("button", {
              key: decision,
              className: button3,
              disabled: busy || !capabilities.humanReviewAvailable || report.status === "running",
              onClick: () => void command("review", { runId: report.id, findingId: row2.id, decision })
            }, label))
          )),
          report.objective.findings.length > 0 && !capabilities.humanReviewAvailable && h5("p", null, "\u8BF7\u4F7F\u7528\u6587\u4E66\u6539\u52A8\u5361\u88C1\u5B9A\u3002")
        ),
        h5(
          "section",
          { "aria-label": "\u4E3B\u89C2\u8BC4\u5206" },
          h5("h2", null, "\u4E3B\u89C2\u8BC4\u5206"),
          report.subjective.message && h5("p", null, report.subjective.message),
          report.subjective.recommendation && h5("p", null, "\u5E73\u5747\u5206 ", report.subjective.average, "/5 \xB7 ", {
            verify: "\u5EFA\u8BAE\u8865\u5145\u6838\u9A8C",
            revise: "\u5EFA\u8BAE\u4FEE\u8BA2",
            ready_for_review: "\u5EFA\u8BAE\u63D0\u4EA4\u5F8B\u5E08\u5BA1\u9605"
          }[report.subjective.recommendation]),
          ...report.subjective.scores.map((row2) => h5("p", { key: row2.dimension }, row2.dimension, " ", row2.score, "/5 \xB7 ", row2.reason)),
          ...report.rounds.flatMap((round) => round.results.map((row2) => h5(
            "p",
            { key: round.round + row2.role },
            "\u7B2C ",
            round.round,
            " \u8F6E \xB7 ",
            row2.role,
            " \xB7 ",
            row2.error || row2.suggestions?.join("\uFF1B")
          ))),
          report.bestCandidate && h5("details", null, h5("summary", null, "\u6700\u4F73\u5019\u9009"), h5("p", { className: "whitespace-pre-wrap" }, report.bestCandidate.candidate))
        )
      )
    )
  );
}
function LegalSidecarPanel() {
  const [inputs, setInputs] = import_react6.default.useState([]);
  const [selected, setSelected] = import_react6.default.useState("");
  const [built, setBuilt] = import_react6.default.useState(null);
  const [active, setActive] = import_react6.default.useState(null);
  const [busy, setBusy] = import_react6.default.useState(false);
  const [error, setError] = import_react6.default.useState("");
  const [query, setQuery] = import_react6.default.useState("");
  const [asOf, setAsOf] = import_react6.default.useState("");
  const [search, setSearch] = import_react6.default.useState(null);
  const [plan, setPlan] = import_react6.default.useState(null);
  const [segment, setSegment] = import_react6.default.useState(null);
  const [verification, setVerification] = import_react6.default.useState(null);
  const [integrity, setIntegrity] = import_react6.default.useState(null);
  const load = () => Promise.all([auditRequest("legal/legal_sidecar/inputs"), auditRequest("legal/legal_sidecar/query")]);
  import_react6.default.useEffect(() => {
    let present = true;
    load().then(([list, state]) => {
      if (present) {
        setInputs(list.inputs);
        setActive(state);
      }
    }).catch((error2) => {
      if (present) setError(error2.message);
    });
    return () => {
      present = false;
    };
  }, []);
  const publish = async (operation) => {
    setBusy(true);
    setError("");
    try {
      const result = await auditRequest("legal/legal_sidecar/" + operation, {
        inputId: selected,
        ...operation === "activate" ? { releaseId: built.releaseId } : {}
      });
      setBuilt(result);
      if (operation === "activate" && result.status === "active") {
        setActive(await auditRequest("legal/legal_sidecar/query"));
        setSearch(null);
        setPlan(null);
        setSegment(null);
        setVerification(null);
        setIntegrity(null);
      }
    } catch (error2) {
      setError(error2.message);
    } finally {
      setBusy(false);
    }
  };
  const research = async (operation, input, receive) => {
    setBusy(true);
    setError("");
    try {
      const result = await auditRequest("legal/legal_sidecar/" + operation, { release_id: active.releaseId, ...input });
      if (!result.available) throw new Error("\u5F53\u524D\u53D1\u5E03\u4EF6\u4E0D\u53EF\u7528 \xB7 " + result.reason);
      receive(result);
    } catch (error2) {
      setError(error2.message);
    } finally {
      setBusy(false);
    }
  };
  const request = { query: query.trim(), ...asOf ? { as_of: asOf } : {} };
  const runSearch = () => research("search", request, (result) => {
    setSearch(result);
    setPlan(result.query_plan);
    setSegment(null);
    setVerification(null);
  });
  const reviewCard = (card, uncertain) => h5(
    "article",
    { key: card.segment_id, className: "border-b border-ds-border py-2" },
    h5("h3", null, card.title, " ", card.article_label ?? card.heading),
    h5("p", null, uncertain ? "\u5F85\u6838\u5019\u9009" : "\u7814\u7A76\u8BC1\u636E\u5019\u9009", " \xB7 ", card.temporal_classification, " \xB7 ", card.status),
    h5("p", null, card.excerpt),
    h5("p", null, card.official_source, " \xB7 ", card.receipt_id),
    h5("p", null, "\u5173\u8054\u4E49\u52A1 ", search.obligation_coverage.filter((row2) => row2.evidence_segment_ids.includes(card.segment_id)).map((row2) => row2.obligation_id).join("\u3001") || "\u65E0"),
    (card.extraction_review_required || card.temporal_review_required) && h5(
      "p",
      null,
      "\u9700\u590D\u6838",
      card.extraction_warnings.length ? " \xB7 " + card.extraction_warnings.join("\u3001") : ""
    ),
    h5("button", { className: button3, disabled: busy, onClick: () => void research(
      "get_segment",
      { release_id: card.release_id, segment_id: card.segment_id },
      (result) => {
        setSegment(result);
        setVerification(null);
      }
    ) }, "\u8BFB\u53D6\u8BC1\u636E\u6BB5")
  );
  return h5(
    "section",
    { className: "space-y-3 p-4", "aria-label": "LegalSidecar \u6CD5\u6E90\u4FA7\u8F66", "data-legal_sidecar-release": true },
    h5("h1", { className: "text-lg font-semibold" }, "LegalSidecar \u6CD5\u6E90\u4FA7\u8F66"),
    h5("p", null, active?.releaseId ? "\u5F53\u524D\u7248\u672C " + active.releaseId : "\u5C1A\u672A\u6FC0\u6D3B\u6CD5\u6E90"),
    !active?.humanReviewAvailable && h5("p", null, "\u4EBA\u5DE5\u5BA1\u67E5\u8EAB\u4EFD\u5165\u53E3\u672A\u914D\u7F6E\u3002\u5F53\u524D\u6761\u76EE\u7684\u9884\u68C0\u8BB0\u5F55\u4E0D\u80FD\u63D0\u5347\u4E3A\u5DF2\u9A8C\u8BC1\u3002"),
    h5("label", null, "\u5DF2\u767B\u8BB0\u6CD5\u6E90\u5305 ", h5(
      "select",
      {
        className: field2,
        value: selected,
        onChange: (event) => {
          setSelected(event.target.value);
          setBuilt(null);
        }
      },
      h5("option", { value: "" }, inputs.length ? "\u9009\u62E9\u6CD5\u6E90\u5305" : "\u65E0\u5DF2\u767B\u8BB0\u6CD5\u6E90\u5305"),
      ...inputs.map((input) => h5("option", { key: input, value: input }, input))
    )),
    h5("button", { className: button3, disabled: !selected || busy, onClick: () => void publish("build") }, "\u6784\u5EFA"),
    h5("button", { className: button3, disabled: !built?.releaseId || busy, onClick: () => void publish("activate") }, "\u6FC0\u6D3B\u8BE5\u7248\u672C"),
    error && h5("p", { role: "alert" }, error),
    active?.releaseId && h5(
      "section",
      { "aria-label": "\u56FA\u5B9A\u7248\u672C\u8BC1\u636E\u68C0\u7D22", className: "space-y-2" },
      h5(
        "form",
        { onSubmit: (event) => {
          event.preventDefault();
          if (!busy && request.query) void runSearch();
        } },
        h5("label", null, "\u68C0\u7D22\u8BCD ", h5("input", { className: field2, value: query, maxLength: 8e3, onChange: (event) => setQuery(event.target.value) })),
        h5("label", null, "\u67E5\u8BE2\u65F6\u70B9 ", h5("input", { className: field2, type: "date", value: asOf, onChange: (event) => setAsOf(event.target.value) })),
        h5("button", { className: button3, type: "submit", disabled: busy || !request.query }, "\u68C0\u7D22"),
        h5("button", {
          className: button3,
          type: "button",
          disabled: busy || !request.query,
          onClick: () => void research("query_plan", request, setPlan)
        }, "\u67E5\u770B\u672C\u6B21\u67E5\u8BE2\u8BA1\u5212")
      ),
      h5("button", { className: button3, disabled: busy, onClick: () => void research("verify_release", {}, setIntegrity) }, "\u6838\u9A8C\u53D1\u5E03\u4EF6\u8D44\u4EA7"),
      integrity && h5("p", { role: "status" }, "\u8D44\u4EA7\u5B8C\u6574\u6027\u5DF2\u6838\u9A8C \xB7 ", integrity.release_id),
      plan && h5(
        "details",
        null,
        h5("summary", null, "\u67E5\u8BE2\u8BA1\u5212 ", plan.plan_id),
        h5("p", null, plan.query, " \xB7 ", plan.route, plan.as_of ? " \xB7 " + plan.as_of : ""),
        h5("ul", null, ...plan.obligations.map((row2) => h5(
          "li",
          { key: row2.id },
          row2.id,
          " \xB7 ",
          row2.required ? "\u5FC5\u9700" : "\u53EF\u9009",
          " \xB7 ",
          row2.query_cues.join("\u3001")
        )))
      ),
      search && h5(
        import_react6.default.Fragment,
        null,
        h5(
          "section",
          { "aria-label": "\u8BC1\u636E\u5361" },
          ...search.evidence.length || search.uncertain_evidence.length ? [
            ...search.evidence.map((card) => reviewCard(card, false)),
            ...search.uncertain_evidence.map((card) => reviewCard(card, true))
          ] : [h5("p", { key: "empty" }, "\u6B64\u7248\u672C\u672A\u627E\u5230\u8BC1\u636E\u5019\u9009\u3002")]
        ),
        h5(
          "section",
          { "aria-label": "\u4E49\u52A1\u8986\u76D6\u4E0E\u7F3A\u53E3" },
          ...search.obligation_coverage.map((row2) => h5(
            "p",
            { key: row2.obligation_id },
            row2.obligation_id,
            " \xB7 ",
            row2.required ? "\u5FC5\u9700" : "\u53EF\u9009",
            " \xB7 ",
            { covered: "\u673A\u68B0\u8986\u76D6", uncertain: "\u5F85\u6838", gap: "\u7F3A\u53E3" }[row2.status],
            row2.evidence_segment_ids.length ? " \xB7 " + row2.evidence_segment_ids.join("\u3001") : ""
          )),
          ...search.gaps.map((row2) => h5("p", { key: row2.code + (row2.obligation_id ?? "") }, row2.message, " \xB7 ", row2.code)),
          ...search.notices.map((notice) => h5("p", { key: notice }, notice))
        )
      ),
      segment && h5(
        "section",
        { "aria-label": "\u8BC1\u636E\u6BB5\u548C\u56DE\u6267" },
        h5("p", null, segment.title, " \xB7 ", segment.article_label ?? segment.heading, " \xB7 ", segment.official_source),
        segment.page_start != null && h5("p", null, "\u9875 ", segment.page_start, "\u2013", segment.page_end ?? segment.page_start),
        segment.paragraph_start != null && h5("p", null, "\u6BB5 ", segment.paragraph_start, "\u2013", segment.paragraph_end ?? segment.paragraph_start),
        h5("p", { className: "whitespace-pre-wrap" }, segment.text),
        segment.truncated && h5("p", null, "\u5DF2\u622A\u65AD \xB7 \u6458\u8981\u4ECD\u5BF9\u5E94\u5B8C\u6574\u8BC1\u636E\u6BB5"),
        h5("p", null, "\u5B8C\u6574\u6BB5 SHA-256 ", segment.segment_sha256),
        h5("button", { className: button3, disabled: busy, onClick: () => void research(
          "verify_segment",
          { segment_id: segment.segment_id, receipt_id: segment.receipt_id },
          setVerification
        ) }, "\u6838\u9A8C\u6B64\u56DE\u6267"),
        verification && h5("p", { role: "status" }, verification.valid ? "\u6BB5\u548C\u56DE\u6267\u5DF2\u6838\u9A8C" : "\u6838\u9A8C\u5931\u8D25 \xB7 " + verification.reason)
      )
    ),
    built?.status === "partial" && h5("p", { role: "alert" }, "\u6CD5\u6E90\u4E0D\u5B8C\u6574 \xB7 \u7F3A\u5C11 ", built.missing.join("\u3001")),
    built?.releaseId && h5("p", null, "\u6240\u9009\u7248\u672C ", built.releaseId, " \xB7 \u6E05\u5355 ", built.manifestSha256),
    ...(built?.changes ?? []).map((change) => h5(
      "details",
      { key: change.path },
      h5("summary", null, change.path),
      h5("dl", null, ...Object.entries(change.after).filter(([key, value]) => value !== change.before[key]).map(([key, value]) => h5(
        "div",
        { key },
        h5("dt", null, key),
        h5("dd", null, change.before[key] ?? "\u672A\u767B\u8BB0", " \u2192 ", value ?? "\u672A\u767B\u8BB0")
      )))
    )),
    ...(active?.current ?? []).map((row2) => h5(
      "article",
      { key: row2.sourceSha256 },
      h5("p", null, row2.sourceSha256, " \xB7 ", row2.admission === "verified" ? "\u5DF2\u9A8C\u8BC1" : "\u672A\u9A8C\u8BC1"),
      h5("p", null, row2.actor || "\u65E0\u4EBA\u5DE5\u8EAB\u4EFD\u51ED\u8BC1", " \xB7 ", row2.reviewDate || "\u65E0\u4EBA\u5DE5\u5BA1\u67E5\u65E5\u671F", " \xB7 ", row2.basis)
    )),
    active?.history?.length > 0 && h5(
      "details",
      null,
      h5("summary", null, "\u5BA1\u67E5\u8BB0\u5F55"),
      ...active.history.map((row2, index) => h5(
        "p",
        { key: index },
        row2.sourceSha256,
        " \xB7 ",
        row2.actor || "AI \u9884\u68C0",
        " \xB7 ",
        row2.reviewDate || row2.recordedAt,
        " \xB7 ",
        row2.validFrom,
        " \u81F3 ",
        row2.validTo,
        " \xB7 ",
        row2.basis
      ))
    )
  );
}
function LegalLibraryEntries() {
  const [caseId, setCaseId] = import_react6.default.useState("");
  const [notice, setNotice] = import_react6.default.useState("");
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
  return h5(
    "section",
    { "aria-label": "\u6CD5\u5F8B\u56FE\u4E66\u9986\u5FEB\u6377\u5165\u53E3", className: "shrink-0 border-b border-ds-border px-4 py-2 text-sm" },
    h5(
      "div",
      { className: "flex flex-wrap items-center gap-2" },
      h5("span", { className: "font-medium" }, "\u5FEB\u6377\u5165\u53E3"),
      ...["\u6CD5\u6761\u68C0\u7D22", "\u7C7B\u6848\u68C0\u7D22", "\u6587\u4E66\u8D77\u8349"].map((label) => h5("button", {
        key: label,
        type: "button",
        className: button3,
        onClick: () => void fillFromCases(label)
      }, label)),
      h5("input", { "aria-label": "\u5F53\u524D\u6848\u4EF6 ID", value: caseId, readOnly: true, className: field2, placeholder: "\u70B9\u51FB\u5165\u53E3\u586B\u5165\u6848\u4EF6 ID" })
    ),
    notice && h5("p", { role: "status", className: "mt-1 text-ds-muted" }, notice)
  );
}
function LegalLibraryPage(props) {
  return h5(
    "div",
    { className: "flex h-full min-h-0 flex-col overflow-auto" },
    h5(LegalLibraryEntries),
    h5("div", { className: "min-h-0 flex-1" }, h5(SourceConsolePage, props))
  );
}
function foreignLawRegion() {
  const [form, setForm] = import_react6.default.useState({ country: "", title: "", source: "", asOf: "", article: "", paragraph: "", claim: "", consent: false });
  const [countries, setCountries] = import_react6.default.useState([]), [found, setFound] = import_react6.default.useState(null), [current, setCurrent] = import_react6.default.useState(null);
  const [report, setReport] = import_react6.default.useState(null), [notice, setNotice] = import_react6.default.useState(""), [busy, setBusy] = import_react6.default.useState(false);
  const [authorized, setAuthorized] = import_react6.default.useState(false), [file, setFile] = import_react6.default.useState(null);
  const active = import_react6.default.useRef();
  const request = async (action, body = {}) => {
    const response = await runtimeRequest("/v1/dsh/plugin-api/api/juscite-legal/foreign/" + action, "POST", JSON.stringify(body));
    const value = JSON.parse(response.body);
    if (!response.ok || !value.ok) throw new Error(value.error || value.message || "\u8BFB\u53D6\u5931\u8D25");
    return value;
  };
  const run = async (work) => {
    setBusy(true);
    setNotice("");
    try {
      await work();
    } catch (error) {
      setNotice(error.message);
    } finally {
      active.current = null;
      setBusy(false);
    }
  };
  const loadCountries = async () => setCountries((await request("countries")).available);
  import_react6.default.useEffect(() => {
    void run(loadCountries);
    return () => {
      if (active.current) void request("cancel", { operation: active.current }).catch((error) => setNotice(error.message));
    };
  }, []);
  const reset = () => {
    setFound(null);
    setCurrent(null);
    setReport(null);
  };
  const update = (key, value) => {
    if (["country", "article", "paragraph", "title", "keyword", "source", "asOf"].includes(key)) reset();
    if (key !== "consent") {
      setReport(null);
      setForm({ ...form, [key]: value, consent: false });
    } else setForm({ ...form, consent: value });
  };
  const box = { display: "grid", gap: 10, padding: 16, border: "1px solid var(--ds-border,#d8dfe6)", borderRadius: 10 };
  const grid = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))" };
  const field3 = (key, label, type = "text") => h5(
    "label",
    { style: { display: "grid", gap: 4 } },
    label,
    h5("input", { type, value: form[key] || "", disabled: busy, onChange: (e) => update(key, e.target.value) })
  );
  const button4 = (label, work, off = false) => h5("button", { type: "button", disabled: off || busy, onClick: () => run(work) }, label);
  const draft = { caseId: form.caseId, documentId: form.documentId, revision: Number(form.revision) };
  const search = async (page) => {
    setCurrent(null);
    setReport(null);
    const result = await request("search", { country: form.country, title: form.title, keyword: form.keyword, source: form.source, article: form.article, asOf: form.asOf, page });
    setFound(result);
    setNotice(result.error || "");
  };
  const open = async (law, a = {}) => {
    const input = {
      country: law.country,
      source: law.source,
      language: law.language,
      lawId: law.lawId,
      version: law.version,
      materialRevision: law.materialRevision,
      article: a.no || form.article,
      dupIndex: a.dupIndex,
      paragraph: form.paragraph,
      asOf: form.asOf
    };
    const result = await request("read", input);
    setCurrent(result);
    setReport(null);
    setForm({ ...form, consent: false });
    setNotice(result.error || "");
  };
  const translated = (original, translation) => h5(
    "div",
    { style: grid },
    h5("div", { style: { whiteSpace: "pre-wrap" } }, h5("strong", null, "\u539F\u6587"), "\n", original || "\u539F\u6587\u7F3A\u5931"),
    h5("div", { style: { whiteSpace: "pre-wrap" } }, h5("strong", null, "AI \u8BD1\u6587 \xB7 \u975E\u6743\u5A01\u539F\u6587"), "\n", translation || "\u6682\u65E0\u8BD1\u6587")
  );
  return h5(
    "main",
    { "aria-label": "\u57DF\u5916\u6CD5\u67E5\u660E", style: { display: "grid", gap: 16, padding: 24, overflow: "auto", maxHeight: "100%", overflowWrap: "anywhere" } },
    h5("h1", null, "\u57DF\u5916\u6CD5\u67E5\u660E"),
    h5("p", null, "\u4EC5\u5217\u5DF2\u5B89\u88C5\u7684\u6CD5\u57DF\u3002\u68C0\u7D22\u65E0\u7ED3\u679C\u4E0D\u4EE3\u8868\u6CD5\u5F8B\u4E0D\u5B58\u5728\u3002\u6761\u6587\u53EF\u5B9A\u4F4D\u4E0D\u4EE3\u8868\u4E3B\u5F20\u83B7\u652F\u6301\uFF0C\u6548\u529B\u987B\u72EC\u7ACB\u6838\u67E5\u3002"),
    h5(
      "details",
      { style: box },
      h5("summary", null, "\u5BFC\u5165\u83B7\u51C6\u516C\u5F00\u6CD5\u6E90"),
      h5("p", null, "\u9009\u62E9 CALR \u6CD5\u89C4 JSON\uFF0C\u6309\u540C\u6765\u6E90\u3001\u6CD5\u57DF\u3001\u6CD5\u89C4\u3001\u7248\u672C\u53CA\u8BED\u79CD\u5237\u65B0\u3002\u8BF7\u52FF\u5BFC\u5165\u6848\u4EF6\u6216\u79C1\u4EBA\u6750\u6599\u3002"),
      h5("input", { type: "file", accept: ".json", disabled: busy, onChange: (e) => {
        setFile(e.target.files[0]);
        setAuthorized(false);
      } }),
      h5("label", null, h5("input", { type: "checkbox", checked: authorized, onChange: (e) => setAuthorized(e.target.checked) }), "\u786E\u8BA4\u5DF2\u83B7\u6388\u6743\u5E76\u4EC5\u542B\u516C\u5F00\u6CD5\u89C4"),
      button4("\u5BFC\u5165\u7D22\u5F15", async () => {
        const data = JSON.parse(await file.text());
        const result = await request("import", { publicAuthorized: true, laws: Array.isArray(data) ? data : data.laws || [data] });
        reset();
        await loadCountries();
        setNotice("\u5DF2\u5BFC\u5165 " + result.receipts.length + " \u90E8\u6CD5\u89C4");
        setAuthorized(false);
      }, !file || !authorized)
    ),
    h5(
      "section",
      { style: box },
      h5(
        "div",
        { style: grid },
        h5("label", null, "\u6CD5\u57DF ", h5(
          "select",
          { value: form.country, disabled: busy, onChange: (e) => update("country", e.target.value) },
          h5("option", { value: "" }, "\u660E\u786E\u9009\u62E9\u6CD5\u57DF"),
          countries.map((c) => h5("option", { key: c.country, value: c.country }, c.name + " \xB7 " + c.country))
        )),
        h5("label", null, "\u6CD5\u6E90 ", h5(
          "select",
          { value: form.source, disabled: busy, onChange: (e) => update("source", e.target.value) },
          h5("option", { value: "" }, "\u5DF2\u5B89\u88C5"),
          ...["CALR", "public", "BARLC"].map((name) => h5("option", { value: name, key: name }, name))
        )),
        field3("title", "\u6CD5\u89C4\u540D\u79F0"),
        field3("keyword", "\u539F\u6587\u68C0\u7D22\u8BCD"),
        field3("article", "\u6761\u53F7"),
        field3("paragraph", "\u6B3E\u53F7"),
        field3("asOf", "\u6838\u9A8C\u65F6\u70B9", "date")
      ),
      button4("\u67E5\u8BE2\u6CD5\u6E90", () => search(1), !form.country && form.source !== "BARLC"),
      found?.items?.map((l) => h5(
        "article",
        { key: l.materialId, style: box },
        h5("strong", null, [l.country, l.title, l.version, l.language, l.source, l.near ? "\u8FD1\u4F3C\u6807\u9898\uFF0C\u987B\u786E\u8BA4" : ""].join(" \xB7 ")),
        h5("div", null, [l.lawId, l.coverage, l.error, ...l.gaps].filter(Boolean).join(" \xB7 ")),
        h5("div", { style: { display: "flex", gap: 6, flexWrap: "wrap" } }, l.articles.length ? l.articles.map((a) => h5(
          "span",
          { key: a.no + "-" + a.dupIndex },
          button4("\u786E\u8BA4\u5E76\u8BFB " + a.noLabel + " #" + a.dupIndex, () => open(l, a))
        )) : button4("\u67E5\u770B\u8986\u76D6\u60C5\u51B5", () => open(l)))
      )),
      found?.total > 10 && h5(
        "div",
        null,
        button4("\u4E0A\u4E00\u9875", () => search(found.page - 1), found.page === 1),
        " " + found.page + " / " + Math.ceil(found.total / 10) + " ",
        button4("\u4E0B\u4E00\u9875", () => search(found.page + 1), found.page * 10 >= found.total)
      )
    ),
    notice && h5("p", { role: "status" }, notice),
    current && h5(
      "section",
      { style: box },
      h5("h2", null, current.citation || current.title || current.error),
      h5("div", null, [current.sourceUrl, current.coverage, current.effectiveDate, current.asOf, ...current.gaps || []].filter(Boolean).join(" \xB7 ")),
      translated(current.original, current.translation),
      [current.before, current.after].map((a, i) => a && h5("details", { key: i }, h5("summary", null, (i ? "\u4E0B\u4E00\u6761 " : "\u4E0A\u4E00\u6761 ") + a.noLabel), translated(a.original, a.translation)))
    ),
    h5(
      "section",
      { style: box },
      h5("h2", null, "\u6838\u9A8C\u4E3B\u5F20\u4E0E\u56DE\u67E5\u5E95\u7A3F"),
      h5("div", { style: grid }, field3("caseId", "\u6848\u4EF6 ID"), field3("documentId", "\u5E95\u7A3F ID"), field3("revision", "\u5E95\u7A3F\u7248\u672C", "number"), field3("model", "\u6A21\u578B ID")),
      h5("textarea", { "aria-label": "\u5E95\u7A3F\u539F\u53E5", placeholder: "\u7C98\u8D34\u5E95\u7A3F\u539F\u53E5\uFF0C\u6309\u5206\u53F7\u6216\u6362\u884C\u62C6\u5206\u8981\u4EF6", value: form.claim, disabled: busy, onChange: (e) => update("claim", e.target.value) }),
      h5("label", null, h5("input", { type: "checkbox", disabled: busy, checked: form.consent, onChange: (e) => update("consent", e.target.checked) }), "\u540C\u610F\u672C\u6B21\u5C06\u4E3B\u5F20\u548C\u6240\u9009\u6761\u6587\u539F\u6587\u7ECF\u5BA1\u67E5\u53D1\u7ED9\u6A21\u578B\u3002\u4E0D\u52FE\u9009\u4EC5\u672C\u5730\u56DE\u67E5\u3002"),
      button4("\u6309\u6307\u5B9A\u7248\u672C\u6838\u9A8C", async () => {
        const operation = crypto.randomUUID();
        active.current = operation;
        const { country, lawId, language, version, materialRevision, no, dupIndex, source, paragraph, asOf } = current;
        const result = await request("verify", { ...draft, operation, articleRef: { country, lawId, language, version, materialRevision, no, dupIndex, source, paragraph, asOf }, claim: form.claim, model: form.model, consent: form.consent });
        setReport(result);
        setNotice(result.error || "");
        setForm({ ...form, consent: false, reportId: result.id || "" });
      }, !current?.anchor || !form.claim),
      busy && h5("button", { type: "button", onClick: () => {
        if (active.current) void request("cancel", { operation: active.current }).catch((e) => setNotice(e.message));
      } }, "\u53D6\u6D88\u6838\u9A8C"),
      field3("reportId", "\u62A5\u544A\u7F16\u53F7"),
      button4("\u56DE\u5B9A\u4F4D\u62A5\u544A\u539F\u6587", async () => {
        const value = await request("report", { ...draft, id: form.reportId });
        setReport(value.saved);
        setCurrent(value.article);
        setNotice(value.article.error || "");
      }, !form.reportId)
    ),
    report?.id && h5(
      "section",
      { style: box },
      h5("h2", null, report.opinion),
      h5("p", null, report.id + " \xB7 " + report.checkedAt + " \xB7 " + report.status),
      h5("p", null, report.issues.join(" \xB7 ")),
      report.judgments.map((item) => h5(
        "article",
        { key: item.index },
        h5("b", null, item.element + " \xB7 " + item.decision),
        item.votes.map((v) => h5("p", { key: v.round }, v.decision + " " + v.quote))
      )),
      h5("details", null, h5("summary", null, "\u6838\u9A8C\u8F68\u8FF9"), h5("pre", { style: { whiteSpace: "pre-wrap" } }, JSON.stringify({ trace: report.trace, votes: report.votes }, null, 2)))
    )
  );
}
var plugin = {
  name: "juscite-legal-client",
  inject: ["slots"],
  apply(ctx) {
    const lawApi = createLawApi(runtimeRequest);
    ctx.slots.register({ name: "sidebar.pages", key: "legal-foreign", id: "legal-foreign", scope: "application", category: "knowledge", label: "\u57DF\u5916\u6CD5", order: 32 }, () => h5(foreignLawRegion));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-library", id: "legal-library", scope: "application", category: "knowledge", label: "\u6CD5\u5F8B\u6CD5\u89C4", order: 25 }, (props) => h5(LegalLibraryPage, { ...props, lawApi }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-research", id: "legal-research", scope: "application", category: "knowledge", label: "\u6CD5\u89C4\u6838\u9A8C", order: 26 }, (props) => h5(ResearchLibraryView, { ...props, lawApi }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-case-map", id: "legal-case-map", scope: "application", category: "knowledge", label: "\u6848\u4F8B\u5730\u56FE", order: 27 }, (props) => h5(CaseMapHub, { ...props, lawApi }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-case-comparison", id: "legal-case-comparison", scope: "application", category: "knowledge", label: "\u6BD4\u8F83\u77E9\u9635", order: 28 }, (props) => h5(CaseComparisonRegion, { ...props, lawApi }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-audit", id: "legal-audit", scope: "application", category: "knowledge", label: "\u6CD5\u5F8B\u6838\u7A3F", order: 29 }, () => h5(CitationAuditPanel));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-brief", id: "legal-brief", scope: "application", category: "knowledge", label: "\u6848\u4F8B\u7B80\u62A5", order: 31 }, () => h5(CaseBriefCard, { request: legalCaseBriefRequest }));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-legal_sidecar", id: "legal-legal_sidecar", scope: "application", category: "knowledge", label: "LegalSidecar \u6CD5\u6E90", order: 30 }, () => h5(LegalSidecarPanel));
    ctx.slots.register({ name: "sidebar.pages", key: "legal-authorities", id: "legal-authorities", scope: "application", category: "knowledge", label: "\u6743\u5A01\u5F15\u6587", order: 34 }, (props) => h5(AuthorityPage, { ...props, runtimeRequest }));
    ctx.slots.register({ name: "sidebar.pages", key: "case-patent", id: "case-patent", scope: "application", category: "cases", order: 45, label: "\u4E13\u5229\u5DE5\u4F5C\u53F0" }, (props) => h5(PatentPage, { navigationTarget: props?.navigationTarget, onNavigateApplication: props?.onNavigateApplication }));
  }
};
var legal_client_default = plugin;

const __plugin=module.exports.default??module.exports;const __apply=__plugin.apply;__plugin.apply=function(ctx){ctx.effect(()=>{const style=document.createElement('style');style.dataset.plugin="@juscite/dsh-legal/client";style.textContent="/* plugins/dsh-engine/legal/client/law-library.css */\n.juscite-law-library {\n  --jll-border: var(--ds-border, #d8d4cc);\n  --jll-text: var(--ds-text, #2f2a24);\n  --jll-muted: var(--ds-text-muted, #7d766c);\n  --jll-panel: var(--ds-panel, #fbfaf7);\n  --jll-accent: var(--ds-accent, #2f6f5e);\n  --jll-danger: var(--ds-danger, #b4372f);\n  color: var(--jll-text);\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n  height: 100%;\n  min-height: 0;\n  overflow: auto;\n  padding: 16px 20px;\n  font-size: 14px;\n}\n.juscite-law-library button {\n  font: inherit;\n  cursor: pointer;\n}\n.juscite-law-library input,\n.juscite-law-library select {\n  font: inherit;\n  color: inherit;\n  background: var(--jll-panel);\n  border: 1px solid var(--jll-border);\n  border-radius: 6px;\n  padding: 7px 10px;\n}\n.juscite-law-library .legal-data-head {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n.juscite-law-library .legal-data-head h1 {\n  margin: 0;\n  font-size: 20px;\n}\n.juscite-law-library .legal-data-head .legal-data-description {\n  color: var(--jll-muted);\n  margin: 0;\n}\n.juscite-law-library .legal-version-card {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  align-self: flex-end;\n  border: 1px solid var(--jll-border);\n  background: var(--jll-panel);\n  border-radius: 8px;\n  padding: 6px 12px;\n  text-align: left;\n}\n.juscite-law-library .legal-version-card:disabled {\n  opacity: .6;\n  cursor: default;\n}\n.juscite-law-library .legal-version-card.is-available {\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-version-card.is-error {\n  border-color: var(--jll-danger);\n}\n.juscite-law-library .legal-version-card strong {\n  display: block;\n  font-size: 13px;\n}\n.juscite-law-library .legal-version-card small {\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-version-progress {\n  display: block;\n  height: 3px;\n  background: var(--jll-border);\n  border-radius: 2px;\n  overflow: hidden;\n}\n.juscite-law-library .legal-version-progress b {\n  display: block;\n  height: 100%;\n  background: var(--jll-accent);\n}\n.juscite-law-library .legal-coverage {\n  border: 1px solid var(--jll-border);\n  border-radius: 8px;\n  padding: 8px 12px;\n}\n.juscite-law-library .legal-coverage summary {\n  cursor: pointer;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-coverage-panel header {\n  display: flex;\n  gap: 12px;\n  align-items: baseline;\n  padding: 8px 0;\n}\n.juscite-law-library .legal-coverage-panel footer {\n  color: var(--jll-muted);\n  font-size: 12px;\n  padding-top: 8px;\n}\n.juscite-law-library .legal-coverage-list section {\n  border-top: 1px dashed var(--jll-border);\n  padding: 8px 0;\n}\n.juscite-law-library .legal-coverage-list p {\n  color: var(--jll-muted);\n  margin: 4px 0 0;\n}\n.juscite-law-library .legal-search-panel {\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n}\n.juscite-law-library .legal-search-box {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  background: var(--jll-panel);\n  border: 1px solid var(--jll-border);\n  border-radius: 8px;\n  padding: 6px 12px;\n}\n.juscite-law-library .legal-search-box input {\n  flex: 1;\n  border: none;\n  background: transparent;\n  padding: 4px 0;\n  outline: none;\n}\n.juscite-law-library .legal-filters {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 12px;\n  align-items: center;\n}\n.juscite-law-library .legal-filters label {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-status-tabs {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px;\n}\n.juscite-law-library .legal-status-tabs button {\n  border: 1px solid transparent;\n  background: transparent;\n  border-radius: 999px;\n  padding: 4px 12px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-status-tabs button.active {\n  background: var(--jll-accent);\n  color: #fff;\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-data-error {\n  display: flex;\n  gap: 8px;\n  align-items: center;\n  color: var(--jll-danger);\n  border: 1px solid var(--jll-danger);\n  border-radius: 8px;\n  padding: 8px 12px;\n}\n.juscite-law-library .legal-data-workspace {\n  display: flex;\n  gap: 16px;\n  min-height: 0;\n  flex: 1;\n}\n.juscite-law-library .legal-result-column {\n  flex: 1;\n  min-width: 0;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n.juscite-law-library .legal-result-summary {\n  display: flex;\n  align-items: baseline;\n  justify-content: space-between;\n  gap: 8px;\n}\n.juscite-law-library .legal-result-summary strong {\n  font-size: 18px;\n  margin-right: 4px;\n}\n.juscite-law-library .legal-result-summary em {\n  color: var(--jll-muted);\n  font-style: normal;\n  font-size: 12px;\n  margin-left: 8px;\n}\n.juscite-law-library .legal-result-list {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  overflow: auto;\n  min-height: 0;\n}\n.juscite-law-library .legal-result-card {\n  display: block;\n  width: 100%;\n  text-align: left;\n  border: 1px solid var(--jll-border);\n  background: var(--jll-panel);\n  border-radius: 8px;\n  padding: 10px 12px;\n}\n.juscite-law-library .legal-result-card.active,\n.juscite-law-library .legal-result-card:hover {\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-result-title {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n.juscite-law-library .legal-result-title strong {\n  font-size: 15px;\n}\n.juscite-law-library .legal-result-meta {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n  color: var(--jll-muted);\n  font-size: 12px;\n  margin-top: 4px;\n}\n.juscite-law-library .legal-result-meta i {\n  width: 1px;\n  align-self: stretch;\n  background: var(--jll-border);\n}\n.juscite-law-library .legal-result-card p {\n  margin: 6px 0 0;\n  color: var(--jll-muted);\n  font-size: 13px;\n}\n.juscite-law-library .legal-result-card footer {\n  display: flex;\n  justify-content: space-between;\n  color: var(--jll-muted);\n  font-size: 12px;\n  margin-top: 6px;\n}\n.juscite-law-library .legal-empty {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 8px;\n  padding: 32px 0;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-pagination {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  justify-content: center;\n  padding: 8px 0;\n}\n.juscite-law-library .legal-pagination button {\n  border: 1px solid var(--jll-border);\n  background: var(--jll-panel);\n  border-radius: 6px;\n  padding: 4px 12px;\n}\n.juscite-law-library .legal-pagination button:disabled {\n  opacity: .5;\n  cursor: default;\n}\n.juscite-law-library .legal-status {\n  flex-shrink: 0;\n  border-radius: 999px;\n  padding: 1px 10px;\n  font-size: 12px;\n  border: 1px solid var(--jll-border);\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-status.s-01 {\n  color: var(--jll-accent);\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-status.s-04,\n.juscite-law-library .legal-status.s-05 {\n  color: var(--jll-danger);\n  border-color: var(--jll-danger);\n}\n.juscite-law-library .legal-detail-panel {\n  width: min(560px, 46%);\n  flex-shrink: 0;\n  border: 1px solid var(--jll-border);\n  border-radius: 10px;\n  background: var(--jll-panel);\n  display: flex;\n  flex-direction: column;\n  min-height: 0;\n}\n.juscite-law-library .legal-detail-panel > header {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  padding: 12px 14px;\n  border-bottom: 1px solid var(--jll-border);\n}\n.juscite-law-library .legal-detail-close {\n  align-self: flex-end;\n  border: none;\n  background: transparent;\n  font-size: 18px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-detail-title-row {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n.juscite-law-library .legal-detail-title-row h2 {\n  margin: 0;\n  font-size: 17px;\n}\n.juscite-law-library .legal-detail-info-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n}\n.juscite-law-library .legal-detail-meta {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 10px;\n  font-size: 12px;\n}\n.juscite-law-library .legal-detail-meta b {\n  color: var(--jll-muted);\n  font-weight: normal;\n  margin-right: 4px;\n}\n.juscite-law-library .legal-source-button {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  border: 1px solid var(--jll-border);\n  background: transparent;\n  border-radius: 6px;\n  padding: 4px 10px;\n  color: var(--jll-accent);\n  white-space: nowrap;\n}\n.juscite-law-library .legal-reader-toolbar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  padding: 8px 14px;\n  border-bottom: 1px dashed var(--jll-border);\n}\n.juscite-law-library .legal-reader-font-menu summary {\n  list-style: none;\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  cursor: pointer;\n  border: 1px solid var(--jll-border);\n  border-radius: 6px;\n  padding: 3px 10px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-reader-font-menu summary::-webkit-details-marker {\n  display: none;\n}\n.juscite-law-library .legal-reader-font-popover {\n  position: absolute;\n  z-index: 20;\n  margin-top: 6px;\n  background: var(--jll-panel);\n  border: 1px solid var(--jll-border);\n  border-radius: 8px;\n  padding: 10px 12px;\n  box-shadow: 0 6px 24px rgba(0, 0, 0, .12);\n}\n.juscite-law-library .legal-reader-font-popover header {\n  display: flex;\n  justify-content: space-between;\n  gap: 16px;\n  margin-bottom: 8px;\n}\n.juscite-law-library .legal-reader-font-popover div {\n  display: flex;\n  gap: 6px;\n}\n.juscite-law-library .legal-reader-font-popover button {\n  border: 1px solid var(--jll-border);\n  background: transparent;\n  border-radius: 6px;\n  padding: 3px 10px;\n}\n.juscite-law-library .legal-reader-font-popover button.active {\n  background: var(--jll-accent);\n  color: #fff;\n  border-color: var(--jll-accent);\n}\n.juscite-law-library .legal-reader-search {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  border: 1px solid var(--jll-border);\n  border-radius: 6px;\n  padding: 3px 8px;\n}\n.juscite-law-library .legal-reader-search input {\n  border: none;\n  background: transparent;\n  outline: none;\n  width: 170px;\n}\n.juscite-law-library .legal-reader-search-count {\n  color: var(--jll-muted);\n  font-size: 12px;\n  white-space: nowrap;\n}\n.juscite-law-library .legal-reader-search button {\n  border: none;\n  background: transparent;\n  color: var(--jll-muted);\n  padding: 2px;\n}\n.juscite-law-library .legal-reader-search button:disabled {\n  opacity: .4;\n  cursor: default;\n}\n.juscite-law-library .legal-detail-body {\n  overflow: auto;\n  min-height: 0;\n  padding: 12px 14px;\n  font-size: var(--legal-reader-font-size, 18px);\n  line-height: 1.8;\n}\n.juscite-law-library .legal-detail-loading {\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-validity-warning,\n.juscite-law-library .legal-content-warning {\n  display: flex;\n  gap: 8px;\n  align-items: flex-start;\n  border: 1px solid var(--jll-danger);\n  color: var(--jll-danger);\n  border-radius: 8px;\n  padding: 8px 12px;\n  margin-bottom: 12px;\n  font-size: 13px;\n  line-height: 1.6;\n}\n.juscite-law-library .legal-history {\n  margin-bottom: 12px;\n}\n.juscite-law-library .legal-history h3 {\n  margin: 0 0 6px;\n  font-size: 13px;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-history button {\n  display: inline-flex;\n  gap: 8px;\n  align-items: center;\n  margin: 0 6px 6px 0;\n  border: 1px solid var(--jll-border);\n  background: transparent;\n  border-radius: 6px;\n  padding: 3px 10px;\n  font-size: 12px;\n}\n.juscite-law-library .legal-history button.current {\n  border-color: var(--jll-accent);\n  color: var(--jll-accent);\n}\n.juscite-law-library .legal-history button:disabled {\n  cursor: default;\n}\n.juscite-law-library .legal-preamble {\n  margin-bottom: 12px;\n}\n.juscite-law-library .legal-articles article {\n  margin-bottom: 14px;\n}\n.juscite-law-library .legal-article-context {\n  color: var(--jll-muted);\n  font-size: .82em;\n}\n.juscite-law-library mark {\n  background: #f5dfa0;\n  color: inherit;\n  padding: 0 1px;\n}\n.juscite-law-library mark.legal-reader-match.is-current {\n  background: var(--jll-accent);\n  color: #fff;\n}\n.juscite-law-library .legal-setup {\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: 48px 0;\n}\n.juscite-law-library .legal-setup-card {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 10px;\n  text-align: center;\n  max-width: 420px;\n}\n.juscite-law-library .legal-setup-card h2 {\n  margin: 0;\n  font-size: 18px;\n}\n.juscite-law-library .legal-setup-card > p {\n  margin: 0;\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-setup-benefits {\n  display: flex;\n  gap: 14px;\n  color: var(--jll-muted);\n  font-size: 12px;\n}\n.juscite-law-library .legal-setup-download {\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n  width: 100%;\n}\n.juscite-law-library .legal-setup-status strong {\n  display: block;\n}\n.juscite-law-library .legal-setup-status span {\n  color: var(--jll-muted);\n  font-size: 12px;\n}\n.juscite-law-library .legal-setup-progress {\n  height: 5px;\n  background: var(--jll-border);\n  border-radius: 3px;\n  overflow: hidden;\n}\n.juscite-law-library .legal-setup-progress span {\n  display: block;\n  height: 100%;\n  background: var(--jll-accent);\n}\n.juscite-law-library .legal-setup-error {\n  display: flex;\n  gap: 8px;\n  align-items: center;\n  color: var(--jll-danger);\n  font-size: 13px;\n}\n.juscite-law-library .legal-setup-action {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  background: var(--jll-accent);\n  color: #fff;\n  border: none;\n  border-radius: 8px;\n  padding: 8px 18px;\n}\n.juscite-law-library .legal-setup-action:disabled {\n  opacity: .6;\n  cursor: default;\n}\n.juscite-law-library .legal-research-form {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px;\n  align-items: center;\n}\n.juscite-law-library .legal-research-form input[name=asOf] {\n  width: 120px;\n}\n.juscite-law-library .legal-research-gate {\n  border-radius: 8px;\n  padding: 8px 12px;\n  margin-top: 10px;\n  font-size: 13px;\n  border: 1px solid var(--jll-border);\n}\n.juscite-law-library .legal-research-gate.is-allowed {\n  border-color: var(--jll-accent);\n  color: var(--jll-accent);\n}\n.juscite-law-library .legal-research-gate.is-blocked {\n  border-color: var(--jll-danger);\n  color: var(--jll-danger);\n}\n.juscite-law-library .legal-research-gate.is-unknown {\n  border-color: var(--jll-muted);\n  color: var(--jll-muted);\n}\n.juscite-law-library .legal-research-copy {\n  margin-top: 10px;\n  border: 1px solid var(--jll-accent);\n  color: var(--jll-accent);\n  background: transparent;\n  border-radius: 8px;\n  padding: 6px 16px;\n}\n.juscite-law-library .legal-research-copy:disabled {\n  border-color: var(--jll-border);\n  color: var(--jll-muted);\n  cursor: default;\n}\n.juscite-law-library .legal-research-link-note {\n  color: var(--jll-muted);\n  font-size: 12px;\n  margin-top: 8px;\n}\n.juscite-law-library .legal-basis {\n  width: min(680px, 85vw);\n  max-height: 78vh;\n  overflow: auto;\n  overflow-wrap: anywhere;\n  color: var(--jll-text);\n  background: var(--jll-panel);\n  border: 1px solid var(--jll-border);\n  padding: 24px;\n  border-radius: 12px;\n  line-height: 1.65;\n}\n.juscite-law-library .legal-basis::backdrop {\n  background: rgb(0 0 0 / 36%);\n}\n.juscite-law-library .legal-basis p {\n  white-space: pre-wrap;\n}\n.juscite-law-library .legal-basis > button {\n  float: right;\n}\n";document.head.appendChild(style);return()=>style.remove()},undefined,'application');return __apply?.call(this,ctx)};return __plugin;}});
