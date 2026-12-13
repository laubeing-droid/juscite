window.__ModuleLoader__.load({id:"@juscite/dsh-calc/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/calc/client/calc-client-source.js
var calc_client_source_exports = {};
__export(calc_client_source_exports, {
  default: () => calc_client_source_default
});
module.exports = __toCommonJS(calc_client_source_exports);
var import_react = __toESM(require("react"), 1);
var h = import_react.default.createElement;
var { useState, useEffect, useRef } = import_react.default;
var API = "/v1/dsh/plugin-api/api/juscite-calc/";
var style = `.jc-calc{height:100%;overflow:auto;padding:24px;color:var(--ds-text);background:var(--ds-background);font:inherit}.jc-calc *{box-sizing:border-box}.jc-calc button,.jc-calc input,.jc-calc select,.jc-calc textarea{font:inherit;color:inherit;border:1px solid var(--ds-border);background:var(--ds-panel);border-radius:6px;padding:8px 10px;min-height:36px}.jc-calc button{cursor:pointer}.jc-calc button:disabled{opacity:.5;cursor:default}.jc-calc button:focus-visible,.jc-calc input:focus-visible,.jc-calc textarea:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}.jc-calc .jc-muted{color:var(--ds-text-muted);line-height:1.6}.jc-calc .jc-layout{display:grid;grid-template-columns:200px minmax(0,1fr);gap:28px;margin-top:22px}.jc-calc .jc-groups{display:flex;flex-direction:column;gap:5px}.jc-calc .jc-groups button{text-align:left;border-color:transparent;background:transparent}.jc-calc button[aria-pressed=true],.jc-calc button[aria-selected=true]{color:var(--ds-accent);background:var(--ds-accent-soft);border-color:var(--ds-accent)}.jc-calc .jc-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px 18px}.jc-calc label{display:flex;flex-direction:column;gap:7px;line-height:1.5}.jc-calc .jc-wide{grid-column:1/-1}.jc-calc .jc-actions{display:flex;gap:9px;flex-wrap:wrap;align-items:center}.jc-calc .jc-primary{background:var(--ds-accent);color:var(--ds-accent-foreground);border-color:var(--ds-accent)}.jc-calc .jc-result{border-top:2px solid var(--ds-accent);margin-top:24px;padding-top:20px}.jc-calc .jc-values{display:flex;gap:28px;flex-wrap:wrap;font-variant-numeric:tabular-nums}.jc-calc .jc-values b{display:block;font-size:24px;line-height:1.5;font-weight:550}.jc-calc table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}.jc-calc td,.jc-calc th{text-align:left;vertical-align:top;border-bottom:1px solid var(--ds-border);padding:10px 8px;line-height:1.6}.jc-calc th{font-weight:500;color:var(--ds-text-muted)}.jc-calc .jc-rate{display:flex;gap:22px;align-items:center;flex-wrap:wrap;padding:14px 0;border-bottom:1px solid var(--ds-border)}.jc-calc .jc-alert{color:var(--ds-danger);padding:12px 0;white-space:pre-wrap}.jc-calc .jc-law{white-space:pre-wrap;max-height:360px;overflow:auto;padding:16px;border:1px solid var(--ds-border);border-radius:6px}.jc-calc h1{font-size:24px;font-weight:550;margin:0}.jc-calc h2{font-size:18px;font-weight:550}.jc-calc a{color:var(--ds-accent)}@media(max-width:850px){.jc-calc{padding:16px}.jc-calc .jc-layout{grid-template-columns:1fr;gap:18px}.jc-calc .jc-groups{flex-direction:row;overflow-x:auto}.jc-calc .jc-groups button{white-space:nowrap}.jc-calc .jc-fields{grid-template-columns:1fr}}`;
var labels = { total_yuan: "\u5408\u8BA1\uFF08\u5143\uFF09", interest_yuan: "\u5229\u606F\uFF08\u5143\uFF09", n_yuan: "\u8865\u507F\u8BD5\u7B97\uFF08\u5143\uFF09", plus_one_yuan: "\u4EE3\u901A\u77E5\u91D1\u8BD5\u7B97\uFF08\u5143\uFF09", overtime_yuan: "\u52A0\u73ED\u8D39\uFF08\u5143\uFF09", due_date: "\u8BD5\u7B97\u65E5\u671F", due: "\u5C4A\u6EE1\u65E5\u671F", cap_total_yuan: "\u5206\u6BB5\u4E0A\u9650\u5408\u8BA1\uFF08\u5143\uFF09", words: "\u4EBA\u6C11\u5E01\u5927\u5199", days: "\u65E5\u6570", inclusive_days: "\u542B\u9996\u5C3E\u65E5\u6570", months: "\u8865\u52A9\u6708\u6570", monthly_yuan: "\u6BCF\u6708\u91D1\u989D\uFF08\u5143\uFF09", annual_days: "\u5168\u5E74\u5E74\u4F11\u5047\u5929\u6570", entitlement_days: "\u6298\u7B97\u5E94\u4F11\u5929\u6570", remaining_days: "\u672A\u4F11\u5929\u6570", total_300_percent_yuan: "\u542B\u6B63\u5E38\u5DE5\u8D44300%\uFF08\u5143\uFF09", extra_200_percent_yuan: "\u53E6\u4ED8200%\u5DEE\u989D\uFF08\u5143\uFF09", compensation_yuan: "\u6B8B\u75BE/\u6B7B\u4EA1\u8D54\u507F\u91D1\uFF08\u5143\uFF09", compensation_years: "\u8D54\u507F\u5E74\u6570", wage_base_yuan: "\u672C\u4EBA\u5DE5\u8D44\u57FA\u6570\uFF08\u5143\uFF09", monthly_allowance_trial_yuan: "\u6708\u4F24\u6B8B\u6D25\u8D34\u8BD5\u7B97\uFF08\u5143\uFF09", funeral_yuan: "\u4E27\u846C\u8865\u52A9\uFF08\u5143\uFF09", lump_sum_yuan: "\u4E00\u6B21\u6027\u5DE5\u4EA1\u8865\u52A9\uFF08\u5143\uFF09", first_payment_yuan: "\u9996\u671F\u8FD8\u6B3E\uFF08\u5143\uFF09", annual_rate_percent: "\u5E74\u5229\u7387\uFF08%\uFF09", local_medical_trial_yuan: "\u5730\u65B9\u533B\u7597\u8865\u52A9\u8BD5\u7B97\uFF08\u5143\uFF09", local_employment_trial_yuan: "\u5730\u65B9\u5C31\u4E1A\u8865\u52A9\u8BD5\u7B97\uFF08\u5143\uFF09", extra_one_times_yuan: "\u989D\u5916\u4E00\u500D\uFF08\u5143\uFF09", full_two_times_yuan: "\u4E24\u500D\u5408\u8BA1\uFF08\u5143\uFF09", dependent_living_expenses_yuan: "\u88AB\u6276\u517B\u4EBA\u751F\u6D3B\u8D39\uFF08\u5143\uFF09", principal_yuan: "\u672C\u91D1\uFF08\u5143\uFF09", amount_yuan: "\u91D1\u989D\uFF08\u5143\uFF09", rate_percent: "\u5E74\u5229\u7387\uFF08%\uFF09", start_date: "\u8D77\u59CB\u65E5", end_date: "\u622A\u6B62\u65E5", month: "\u671F\u6B21", payment_yuan: "\u672C\u671F\u8FD8\u6B3E\uFF08\u5143\uFF09", balance_yuan: "\u4F59\u989D\uFF08\u5143\uFF09", claim_yuan: "\u627F\u62C5\u6807\u7684\u989D\uFF08\u5143\uFF09", share_yuan: "\u5206\u644A\u8D39\u7528\uFF08\u5143\uFF09", name: "\u540D\u79F0", label: "\u9879\u76EE", expression: "\u8BA1\u7B97\u5F0F", tier: "\u65F6\u6BB5", hours: "\u5C0F\u65F6", multiplier_percent: "\u500D\u7387\uFF08%\uFF09", segment_yuan: "\u533A\u6BB5\u91D1\u989D\uFF08\u5143\uFF09", loss_yuan: "\u635F\u5931\uFF08\u5143\uFF09", compulsory_yuan: "\u4EA4\u5F3A\u9669\u8D54\u4ED8\uFF08\u5143\uFF09", excess_by_responsibility_yuan: "\u8D85\u989D\u6309\u8D23\u4EFB\u6BD4\u4F8B\uFF08\u5143\uFF09", taxable_segment_yuan: "\u672C\u6863\u7A0E\u57FA\uFF08\u5143\uFF09" };
async function call(path, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path.startsWith("/v1/") ? path : API + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  let data;
  try {
    data = JSON.parse(response.body || "{}");
  } catch {
    throw new Error("\u8FD4\u56DE\u5185\u5BB9\u65E0\u6CD5\u8BFB\u53D6\uFF0C\u8BF7\u91CD\u8BD5");
  }
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message || data.message || "\u64CD\u4F5C\u672A\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5");
  return data;
}
var button = (text, action, disabled, props = {}) => h("button", { type: "button", onClick: action, disabled, ...props }, text);
function fieldValue(field, value) {
  if (field.type === "boolean") return value === true;
  if (value === void 0 || value === "") return void 0;
  if (field.type === "integer") {
    if (!/^-?\d+$/.test(value)) throw new Error(`${field.label}\u8BF7\u586B\u5199\u6574\u6570`);
    return Number(value);
  }
  if (field.type === "json") {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return parsed;
    return parsed.filter((row) => typeof row === "string" ? row !== "" : Object.values(row).some((item) => item !== "" && item !== null && item !== void 0)).map((row) => field.key === "bands" ? { ...row, up_to_yuan: row.up_to_yuan === void 0 || row.up_to_yuan === "" ? null : row.up_to_yuan } : row);
  }
  return value;
}
var displayValue = (key, value) => {
  if (key === "\u8D39\u7387" && /^\d+\/\d+$/.test(String(value))) {
    const [n, d] = value.split("/").map(BigInt);
    if (d) {
      const p = n * 10000n / d;
      return `${p / 100n}.${String(p % 100n).padStart(2, "0")}%`;
    }
  }
  return String(value);
};
var emptyForm = (fields) => Object.fromEntries(fields.filter((field) => field.type === "boolean").map((field) => [field.key, false]));
function StructuredField({ field, value, onChange, method }) {
  const parsed = value ? JSON.parse(value) : void 0;
  if (["holidays", "makeup"].includes(field.key)) {
    const dates = parsed?.length ? parsed : [""];
    return h("div", { className: "jc-actions" }, dates.map((date, index) => h("div", { key: index, className: "jc-actions" }, h("input", { type: "date", "aria-label": `${field.label}\u7B2C${index + 1}\u65E5`, value: date, onChange: (e) => onChange(JSON.stringify(dates.map((value2, i) => i === index ? e.target.value : value2))) }), button("\u79FB\u9664\u6B64\u65E5", () => onChange(JSON.stringify(dates.filter((_, i) => i !== index))), dates.length === 1))), button("\u589E\u52A0\u65E5\u671F", () => onChange(JSON.stringify([...dates, ""])), false));
  }
  if (field.key === "rule") {
    const rule = parsed || { name: "\u8C03\u7528\u65B9\u786E\u8BA4\u89C4\u5219", cat: "\u671F\u95F4", unit: "day", from: "next", skip: true, law: "", desc: "" };
    const update2 = (key, next) => onChange(JSON.stringify({ ...rule, [key]: next }));
    return h(
      "div",
      { className: "jc-fields" },
      h("label", null, "\u671F\u95F4\u6570\u91CF", h("input", { type: "number", min: 1, "aria-label": "\u671F\u95F4\u6570\u91CF", value: rule.n ?? "", placeholder: "15", onChange: (e) => update2("n", e.target.value === "" ? void 0 : Number(e.target.value)) })),
      h("label", null, "\u65E5\u6570\u53E3\u5F84", h("select", { "aria-label": "\u65E5\u6570\u53E3\u5F84", value: rule.unit, onChange: (e) => update2("unit", e.target.value) }, h("option", { value: "day" }, "\u81EA\u7136\u65E5"), h("option", { value: "work_day" }, "\u5DE5\u4F5C\u65E5"))),
      h("label", null, "\u8D77\u7B97\u65B9\u5F0F", h("select", { "aria-label": "\u8D77\u7B97\u65B9\u5F0F", value: rule.from, onChange: (e) => update2("from", e.target.value) }, h("option", { value: "next" }, "\u8D77\u7B97\u65E5\u4E0D\u8BA1\u5165\uFF0C\u4ECE\u6B21\u65E5\u8BA1"), h("option", { value: "same" }, "\u8D77\u7B97\u65E5\u4F5C\u4E3A\u7B2C\u4E00\u65E5"))),
      h("label", null, "\u672B\u65E5\u4F11\u5047\u987A\u5EF6", h("input", { type: "checkbox", "aria-label": "\u672B\u65E5\u4F11\u5047\u987A\u5EF6", checked: rule.skip, onChange: (e) => update2("skip", e.target.checked), style: { alignSelf: "flex-start", width: 18 } })),
      h("label", { className: "jc-wide" }, "\u5DF2\u6838\u671F\u95F4\u89C4\u5219\u4F9D\u636E", h("input", { "aria-label": "\u5DF2\u6838\u671F\u95F4\u89C4\u5219\u4F9D\u636E", value: rule.law, placeholder: "\u586B\u5199\u5DF2\u6838\u6CD5\u6761\u3001\u88C1\u5B9A\u6216\u7EA6\u5B9A", onChange: (e) => update2("law", e.target.value) }))
    );
  }
  const definitions = field.key === "segments" ? [["from", "\u8D77\u59CB\u65E5", "date"], ["to", "\u622A\u6B62\u65E5\uFF08\u4E0D\u542B\uFF09", "date"], ["annual_rate_percent", "\u5E74\u5229\u7387\uFF08%\uFF09"], ["rate_source", "\u5229\u7387\u4F9D\u636E"]] : field.key === "parties" ? [["name", "\u5206\u644A\u65B9\u540D\u79F0"], ["amount_yuan", "\u627F\u62C5\u6807\u7684\u91D1\u989D\uFF08\u5143\uFF09"]] : field.key === "bands" ? [["up_to_yuan", "\u672C\u6863\u7D2F\u8BA1\u4E0A\u9650\uFF08\u5143\uFF0C\u6700\u540E\u4E00\u6863\u7A7A\u767D\u8868\u793A\u4E0D\u9650\uFF09"], ["rate_percent", "\u8D39\u7387\uFF08%\uFF09"]] : method === "work_injury.death" ? [["relation", "\u4EB2\u5C5E\u5173\u7CFB", "relation"], ["orphan_or_solitary", "\u5DF2\u6838\u5C5E\u4E8E\u5B64\u5BE1/\u5B64\u513F", "boolean"]] : [["age", "\u88AB\u6276\u517B\u4EBA\u5E74\u9F84", "integer"], ["providers", "\u4F9D\u6CD5\u627F\u62C5\u6276\u517B\u4E49\u52A1\u7684\u4EBA\u6570", "integer"]];
  const rows = parsed?.length ? parsed : [{}];
  const update = (index, key, next) => onChange(JSON.stringify(rows.map((row, i) => i === index ? { ...row, [key]: next } : row)));
  return h(
    "div",
    null,
    rows.map((row, index) => h("div", { key: index, className: "jc-fields", style: { marginBottom: 12 } }, definitions.map(([key, label, type]) => h(
      "label",
      { key },
      `${index + 1} \xB7 ${label}`,
      type === "relation" ? h("select", { "aria-label": `${field.label}\u7B2C${index + 1}\u9879${label}`, value: row[key] || "", onChange: (e) => update(index, key, e.target.value) }, h("option", { value: "" }, "\u8BF7\u9009\u62E9"), h("option", { value: "spouse" }, "\u914D\u5076"), h("option", { value: "other" }, "\u5176\u4ED6\u4F9B\u517B\u4EB2\u5C5E")) : h("input", { "aria-label": `${field.label}\u7B2C${index + 1}\u9879${label}`, type: type === "date" ? "date" : type === "boolean" ? "checkbox" : type === "integer" ? "number" : "text", ...type === "boolean" ? { checked: row[key] === true } : { value: row[key] ?? "", placeholder: field.example?.[index]?.[key] ?? field.example?.[0]?.[key] ?? "" }, onChange: (e) => update(index, key, type === "boolean" ? e.target.checked : type === "integer" ? e.target.value === "" ? void 0 : Number(e.target.value) : key === "up_to_yuan" && e.target.value === "" ? null : e.target.value) })
    )), button("\u79FB\u9664\u672C\u9879", () => onChange(JSON.stringify(rows.filter((_, i) => i !== index))), rows.length === 1))),
    h("div", { className: "jc-actions" }, button("\u589E\u52A0\u4E00\u9879", () => onChange(JSON.stringify([...rows, {}])), false), button("\u6E05\u7A7A\u6B64\u9879\u8F93\u5165", () => onChange(""), !parsed?.length))
  );
}
function CalculatorPage() {
  const [catalog, setCatalog] = useState(null), [group, setGroup] = useState("court_fee"), [method, setMethod] = useState("court_fee.court_fee");
  const [values, setValues] = useState({}), [cases, setCases] = useState([]), [caseId, setCaseId] = useState("");
  const [result, setResult] = useState(null), [history, setHistory] = useState([]), [tab, setTab] = useState("calculate");
  const [rates, setRates] = useState(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [law, setLaw] = useState(null);
  const [busy, setBusy] = useState(false), [clearing, setClearing] = useState(false), [loans, setLoans] = useState([{}]), [batch, setBatch] = useState([]);
  const stopped = useRef(false), historyRequest = useRef(0);
  const selected = catalog?.methods.find((row) => row.id === method), fields = selected?.fields || [];
  const refreshHistory = async () => {
    const request = ++historyRequest.current;
    const data = await call(`history${caseId ? `?case_id=${encodeURIComponent(caseId)}` : ""}`);
    if (request === historyRequest.current) setHistory(data.records);
  };
  useEffect(() => {
    let live = true;
    call("catalog").then((c) => {
      if (live) {
        setCatalog(c);
        setRates((prior) => prior || c.rates);
      }
    }).catch((e) => live && setError(e.message));
    call("rates?refresh=auto").then((r) => live && setRates(r)).catch((e) => live && setNotice(`\u62A5\u4EF7\u66F4\u65B0\u672A\u5B8C\u6210\uFF1A${e.message}\u3002\u4ECD\u53EF\u4F7F\u7528\u5DF2\u6838\u53C2\u6570\u8BD5\u7B97\u3002`));
    call("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases").then((data) => live && setCases(data.cases)).catch((e) => live && setNotice(`\u6848\u4EF6\u5217\u8868\u6682\u4E0D\u53EF\u8BFB\uFF1A${e.message}\u3002\u53EF\u5148\u4E0D\u5173\u8054\u6848\u4EF6\u8BD5\u7B97\u3002`));
    return () => {
      live = false;
      stopped.current = true;
    };
  }, []);
  useEffect(() => {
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
  const choose = (id) => {
    const entry = catalog.methods.find((row) => row.id === id);
    setMethod(id);
    setValues(emptyForm(entry.fields));
    setResult(null);
    setLaw(null);
    setBatch([]);
    setError("");
    setNotice("");
    setLoans([{}]);
  };
  const exportRecord = (id) => run(async () => {
    const file = await call(`export?id=${encodeURIComponent(id)}&format=base64`);
    const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
    const link = document.createElement("a");
    link.href = url;
    link.download = file.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 3e4);
    setNotice("\u5E95\u7A3F\u5DF2\u5BFC\u51FA");
  });
  const calculate = () => run(async () => {
    const params = Object.fromEntries(fields.map((field) => [field.key, fieldValue(field, values[field.key])]).filter(([, value2]) => value2 !== void 0));
    const value = await call("calculate", { method, params, ...caseId ? { case_id: caseId } : {} });
    setResult({ ...value, method, params });
    setLaw(null);
    await refreshHistory();
    setNotice("\u8BD5\u7B97\u5DF2\u4FDD\u5B58\u5230\u672C\u673A");
  });
  const calculateBatch = () => run(
    async () => {
      stopped.current = false;
      const out = [];
      setBatch([]);
      for (const [index, input] of loans.entries()) {
        if (stopped.current) break;
        const params = { principal_yuan: input.principal_yuan, contract_date: input.contract_date, days: Number(input.days) };
        try {
          const value = await call("calculate", { method: "loan.lpr_four_times", params, ...caseId ? { case_id: caseId } : {} });
          out.push({ ...value, params, index });
        } catch (e) {
          out.push({ params, index, error: e.message });
        }
        setBatch([...out]);
      }
      await refreshHistory();
      setNotice(stopped.current ? `\u5DF2\u505C\u6B62\u540E\u7EED\u8BD5\u7B97\uFF0C\u5B8C\u6210\u7684${out.length}\u7B14\u4FDD\u7559\u672C\u673A\u5E95\u7A3F` : `\u5DF2\u9010\u7B14\u5904\u7406${out.length}\u7B14`);
    }
  );
  const citationMissing = (ref) => ref.local_missing || (ref.local_reference?.id && ref.local_reference?.paragraphs?.length && ref.local_path ? null : !ref.local_document?.code || !ref.article_codes?.length ? "\u65E7\u5E95\u7A3F\u5C1A\u65E0\u7CBE\u786E\u7248\u672C\u4E0E\u6761\u6587\u5B9A\u4F4D\uFF0C\u8BF7\u91CD\u65B0\u8BD5\u7B97\uFF1B\u539F\u5E95\u7A3F\u4FDD\u6301\u4E0D\u53D8\u3002" : null);
  const showLaw = (ref) => run(async () => {
    setLaw(null);
    if (citationMissing(ref)) throw Error(citationMissing(ref));
    const text = await call(ref.local_path);
    if (text.capped || text.missing?.length || !text.articles?.length) throw Error(`\u672C\u673A\u7F3A\u5C11\u300A${ref.title}\u300B\u6240\u5F15\u5B8C\u6574\u6761\u6587\uFF0C\u8BF7\u6838\u5BF9\u6CD5\u6E90\u955C\u50CF\u53CA\u9002\u7528\u7248\u672C\u3002`);
    setLaw({ title: text.BT || ref.title, articles: text.articles, policy: text.kind === "policy_reference", source: text.source, documentNo: text.documentNo, note: text.note });
    setNotice(text.kind === "policy_reference" ? "\u5DF2\u8BFB\u53D6\u672C\u673A\u653F\u7B56\u53C2\u8003\u539F\u6587\uFF1B\u672A\u5165 LCCC\uFF0C\u4E0D\u4EE3\u8868\u6548\u529B\u6216\u4E2A\u6848\u9002\u7528\u5DF2\u6838" : "\u5DF2\u8BFB\u53D6\u6240\u5F15\u672C\u673A\u6761\u6587\uFF1B\u955C\u50CF\u7248\u672C\u4E0D\u4EE3\u8868\u4E2A\u6848\u9002\u7528\u5DF2\u6838");
  });
  const renderField = (field) => field.type === "json" ? h("fieldset", { key: field.key, className: "jc-wide", style: { border: "1px solid var(--ds-border)", borderRadius: 6, padding: 14 } }, h("legend", null, field.label), h(StructuredField, { field, method, value: values[field.key], onChange: (value) => setValues({ ...values, [field.key]: value }) })) : h(
    "label",
    { key: field.key },
    field.label,
    field.type === "boolean" ? h("input", { type: "checkbox", checked: values[field.key] === true, onChange: (e) => setValues({ ...values, [field.key]: e.target.checked }), "aria-label": field.label, style: { alignSelf: "flex-start", width: 18 } }) : h(field.type === "json" ? "textarea" : "input", { type: field.type === "date" ? "date" : "text", value: values[field.key] ?? "", placeholder: typeof field.example === "object" ? JSON.stringify(field.example) : String(field.example), rows: field.type === "json" ? 3 : void 0, "aria-label": field.label, onChange: (e) => setValues({ ...values, [field.key]: e.target.value }) })
  );
  const renderResult = (record) => {
    const value = record.result, scalars = Object.entries(value).filter(([key, val]) => labels[key] && !(key === "due" && value.due_date === val) && ["string", "number"].includes(typeof val));
    const rows = value.breakdown || [];
    return h(
      "section",
      { className: "jc-result", "aria-label": "\u8BD5\u7B97\u7ED3\u679C" },
      h("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h("h2", null, "\u8BD5\u7B97\u7ED3\u679C"), button("\u5BFC\u51FA XLSX \u5E95\u7A3F", () => exportRecord(record.history_id), busy)),
      h("div", { className: "jc-values" }, scalars.map(([key, val]) => h("div", { key }, h("span", { className: "jc-muted" }, labels[key]), h("b", null, String(val))))),
      value.refusal && h("p", { className: "jc-alert" }, value.refusal.text),
      value.basis && typeof value.basis === "string" && h("p", { className: "jc-muted" }, value.basis),
      rows.length > 0 && h("div", { style: { overflowX: "auto", marginTop: 16 } }, h("table", null, h("thead", null, h("tr", null, h("th", null, "\u6B65\u9AA4"), h("th", null, "\u8BA1\u7B97\u660E\u7EC6"))), h("tbody", null, rows.map((row, index) => h("tr", { key: index }, h("td", null, index + 1), h("td", null, Object.entries(row).filter(([, val]) => ["string", "number"].includes(typeof val)).map(([key, val]) => `${labels[key] || key}\uFF1A${displayValue(key, val)}`).join("\uFF1B"))))))),
      value.trace && h("ol", null, value.trace.map((line, index) => h("li", { key: index }, line))),
      h("h2", null, "\u4F9D\u636E\u4E0E\u53E3\u5F84"),
      (value.law_references || []).map((ref) => h("div", { key: ref.title, style: { marginBottom: 10 } }, button(`${ref.local_missing ? "\u672C\u673A\u7F3A\u6587" : citationMissing(ref) ? "\u65E7\u5F15\u7528\u5F85\u5B9A\u4F4D" : ref.local_reference ? "\u672C\u673A\u653F\u7B56\u539F\u6587" : "\u672C\u673A\u6CD5\u6761"} \xB7 ${ref.title}`, () => showLaw(ref), busy || Boolean(citationMissing(ref))), h("span", { className: "jc-muted", style: { marginLeft: 10 } }, ref.articles), ref.url && h("a", { href: ref.url, target: "_blank", rel: "noreferrer", style: { marginLeft: 10 } }, "\u5B98\u65B9\u539F\u6587"), ref.local_reference && h("p", { className: "jc-muted" }, "\u653F\u7B56\u53C2\u8003\u8D44\u6599\uFF0C\u672A\u5165 LCCC\uFF1B\u4EC5\u4F5C\u539F\u6587\u67E5\u9605\uFF0C\u4E0D\u4F5C\u6548\u529B\u6216\u4E2A\u6848\u9002\u7528\u8BA4\u8BC1\u3002"), ref.local_document && h("p", { className: "jc-muted" }, `\u955C\u50CF\u7248\u672C\uFF1A\u516C\u5E03 ${ref.local_document.promulgated_on || "\u672A\u8F7D"}\uFF1B\u65BD\u884C ${ref.local_document.effective_on || "\u672A\u8F7D"}\u3002\u9002\u7528\u7248\u672C\u8BF7\u53E6\u6838\u3002`), citationMissing(ref) && h("p", { className: "jc-muted" }, citationMissing(ref)))),
      !value.law_references?.length && h("p", { className: "jc-muted" }, value.basis?.name || value.ref?.source?.name || "\u6309\u6240\u7ED9\u53C2\u6570\u8FDB\u884C\u7B97\u672F\uFF1B\u89C4\u5219\u9002\u7528\u4E0E\u4E8B\u5B9E\u7531\u5F8B\u5E08\u786E\u8BA4\u3002"),
      value.rate_reference && h("p", { className: "jc-muted" }, `\u5408\u540C\u65E5\u53C2\u8003\uFF1A${value.rate_reference.published_on} \u4E00\u5E74\u671FLPR ${value.rate_reference.rate_percent}%\uFF1B\u56DB\u500D\u5E74\u7387${value.annual_rate_percent}%\u3002\u6B64\u9879\u4E0D\u81EA\u52A8\u8BA4\u5B9A\u53F8\u6CD5\u4FDD\u62A4\u4E0A\u9650\u9002\u7528\u3002`),
      value.conflict_disclosure && h("p", { className: "jc-muted" }, value.conflict_disclosure),
      (value.notes || []).map((note, index) => h("p", { key: index, className: "jc-muted" }, note)),
      h("p", { className: "jc-muted" }, "\u91D1\u989D\u6309\u7ED3\u679C\u6240\u793A\u4F4D\u7F6E\u56DB\u820D\u4E94\u5165\u5230\u5206\uFF1B\u4E8B\u5B9E\u3001\u5C5E\u5730\u6807\u51C6\u548C\u6CD5\u5F8B\u9002\u7528\u8BF7\u590D\u6838\u3002")
    );
  };
  const latest = rates?.latest;
  return h(
    "div",
    { className: "jc-calc", "data-calc-workbench": true },
    h("style", null, style),
    h(
      "header",
      null,
      h("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h("h1", null, "\u6CD5\u5F8B\u8BA1\u7B97\u5668"), h("div", { className: "jc-actions" }, button("\u8BA1\u7B97", () => setTab("calculate"), false, { "aria-pressed": tab === "calculate" }), button("\u672C\u673A\u5386\u53F2", () => {
        setTab("history");
        refreshHistory().catch((e) => setError(e.message));
      }, false, { "aria-pressed": tab === "history" }))),
      h("p", { className: "jc-muted", style: { margin: "8px 0" } }, "\u4F9D\u636E\u5DF2\u786E\u8BA4\u7684\u4E8B\u5B9E\u4E0E\u89C4\u5219\u8BD5\u7B97\uFF0C\u91D1\u989D\u3001\u6B65\u9AA4\u4E0E\u6765\u6E90\u4E00\u8D77\u4FDD\u5B58\u5728\u672C\u673A\u3002"),
      h("div", { className: "jc-rate", "aria-label": "LPR\u6700\u65B0\u62A5\u4EF7" }, h("strong", null, "\u8D37\u6B3E\u5E02\u573A\u62A5\u4EF7\u5229\u7387"), h("span", null, latest ? `\u4E00\u5E74\u671F ${latest.rates_percent["1y"]}%` : "\u6B63\u5728\u8BFB\u53D6\u62A5\u4EF7"), h("span", null, latest ? `\u4E94\u5E74\u4EE5\u4E0A ${latest.rates_percent.over_5y}%` : ""), h("span", { className: "jc-muted" }, latest ? `\u516C\u5E03\u4E8E ${latest.published_on}` : ""), button("\u66F4\u65B0\u62A5\u4EF7", () => run(async () => {
        await call("rates-refresh", {});
        setRates(await call("rates"));
        setNotice("\u62A5\u4EF7\u5DF2\u66F4\u65B0");
      }), busy)),
      rates?.refresh_error && h("p", { className: "jc-muted" }, `\u81EA\u52A8\u66F4\u65B0\u672A\u5B8C\u6210\uFF0C\u4ECD\u663E\u793A\u5DF2\u6709\u62A5\u4EF7\uFF1A${rates.refresh_error}`)
    ),
    h("div", { style: { maxWidth: 450, marginTop: 16 } }, h("label", null, "\u5173\u8054\u6848\u4EF6", h("select", { value: caseId, disabled: busy, onChange: (e) => {
      historyRequest.current++;
      setHistory([]);
      setCaseId(e.target.value);
      setResult(null);
      setBatch([]);
    }, "aria-label": "\u5173\u8054\u6848\u4EF6" }, h("option", { value: "" }, "\u4E0D\u5173\u8054\u6848\u4EF6\uFF08\u5386\u53F2\u663E\u793A\u5168\u90E8\uFF09"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title))))),
    error && h("div", { role: "alert", className: "jc-alert" }, error),
    notice && h("p", { role: "status", className: "jc-muted" }, notice),
    !catalog && !error && h("p", { className: "jc-muted" }, "\u6B63\u5728\u51C6\u5907\u8BA1\u7B97\u5668\u2026"),
    catalog && tab === "calculate" && h(
      "div",
      { className: "jc-layout" },
      h("nav", { className: "jc-groups", "aria-label": "\u8BA1\u7B97\u5668\u5206\u7C7B" }, catalog.groups.map((item) => button(item.name, () => {
        setGroup(item.id);
        choose(item.methods[0]);
      }, busy, { key: item.id, "aria-pressed": group === item.id }))),
      h(
        "main",
        null,
        h("label", { style: { marginBottom: 18 } }, "\u8BA1\u7B97\u9879\u76EE", h("select", { value: method, "aria-label": "\u8BA1\u7B97\u9879\u76EE", disabled: busy, onChange: (e) => choose(e.target.value) }, catalog.groups.find((item) => item.id === group)?.methods.map((id) => h("option", { key: id, value: id }, methodTitle(id))))),
        method === "loan.lpr_four_times" ? h("section", null, h("p", { className: "jc-muted" }, "\u5404\u7B14\u6309\u5408\u540C\u6210\u7ACB\u65E5\u7684\u4E00\u5E74\u671F LPR \u5206\u522B\u8BD5\u7B97\u56DB\u500D\u5E74\u7387\uFF1B\u6CD5\u5F8B\u9002\u7528\u53E6\u884C\u786E\u8BA4\u3002"), loans.map((loan, index) => h("div", { key: index, className: "jc-fields", style: { marginBottom: 18 } }, [["principal_yuan", "\u672C\u91D1\uFF08\u5143\uFF09", "100000.00"], ["contract_date", "\u5408\u540C\u6210\u7ACB\u65E5", "2025-05-20"], ["days", "\u8BD5\u7B97\u65E5\u6570", "365"]].map(([key, label, example]) => h("label", { key }, `${index + 1} \xB7 ${label}`, h("input", { "aria-label": `\u7B2C${index + 1}\u7B14${label}`, type: key === "contract_date" ? "date" : "text", value: loan[key] || "", placeholder: example, onChange: (e) => setLoans(loans.map((row, i) => i === index ? { ...row, [key]: e.target.value } : row)) }))), button("\u5220\u9664\u672C\u7B14", () => setLoans(loans.filter((_, i) => i !== index)), busy || loans.length === 1))), h("div", { className: "jc-actions" }, button("\u589E\u52A0\u4E00\u7B14", () => setLoans([...loans, {}]), busy), button("\u9010\u7B14\u8BD5\u7B97\u5E76\u4FDD\u5B58", calculateBatch, busy, { className: "jc-primary" }), busy && button("\u505C\u6B62\u540E\u7EED\u8BD5\u7B97", () => {
          stopped.current = true;
        }, false)), batch.map((row) => h("section", { key: row.index }, h("h2", null, `\u7B2C${row.index + 1}\u7B14`), row.error ? h("p", { role: "alert", className: "jc-alert" }, row.error) : renderResult(row)))) : h("form", { onSubmit: (event) => {
          event.preventDefault();
          calculate();
        } }, h("div", { className: "jc-fields" }, fields.map(renderField)), h("div", { className: "jc-actions", style: { marginTop: 20 } }, h("button", { type: "submit", className: "jc-primary", disabled: busy }, busy ? "\u6B63\u5728\u8BD5\u7B97\u2026" : "\u8BD5\u7B97\u5E76\u4FDD\u5B58"), button("\u53D6\u6D88\u7F16\u8F91", () => {
          setValues(emptyForm(fields));
          setResult(null);
          setLaw(null);
          setError("");
          setNotice("\u8F93\u5165\u5DF2\u53D6\u6D88\uFF0C\u672A\u751F\u6210\u65B0\u5E95\u7A3F");
        }, busy))),
        result && renderResult(result),
        law && h("section", { className: "jc-law", "aria-label": law.policy ? "\u672C\u673A\u653F\u7B56\u539F\u6587" : "\u672C\u673A\u6CD5\u6761\u539F\u6587" }, h("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h("h2", null, law.title), button("\u6536\u8D77\u6761\u6587", () => setLaw(null), false)), law.policy && h("div", { className: "jc-muted" }, h("p", null, law.note), h("p", null, `${law.documentNo} \xB7 \u843D\u6B3E ${law.source.issuedOn}\uFF1B\u5B98\u65B9\u8F6C\u8F7D ${law.source.publishedOn}\u3002`), h("p", null, "\u6765\u6E90\uFF1A" + law.source.publisher), h("a", { href: law.source.url, target: "_blank", rel: "noreferrer" }, "\u5DF2\u5B58\u6B63\u6587\u7684\u5B98\u65B9\u8F6C\u8F7D\u9875\u9762")), law.articles.map((article) => h("p", { key: article.contentCode }, article.text)))
      )
    ),
    tab === "history" && h(
      "section",
      { style: { marginTop: 24 } },
      h("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h("h2", null, caseId ? "\u672C\u6848\u8BA1\u7B97\u5E95\u7A3F" : "\u5168\u90E8\u672C\u673A\u8BA1\u7B97\u5E95\u7A3F"), button("\u6E05\u7A7A\u672C\u673A\u5386\u53F2", () => setClearing(true), busy || !history.length)),
      clearing && h("div", { role: "dialog", "aria-label": "\u786E\u8BA4\u6E05\u7A7A\u5386\u53F2", className: "jc-actions" }, h("span", null, caseId ? "\u6E05\u7A7A\u672C\u6848\u8BA1\u7B97\u5E95\u7A3F\uFF1F\u5176\u4ED6\u6848\u4EF6\u4FDD\u7559\u3002" : "\u6E05\u7A7A\u5168\u90E8\u672C\u673A\u8BA1\u7B97\u5E95\u7A3F\uFF1F\u8D39\u7528\u53F0\u8D26\u548C\u5229\u7387\u8D44\u6599\u4FDD\u7559\u3002"), button("\u786E\u8BA4\u6E05\u7A7A", () => run(async () => {
        await call("history-clear", { confirm: true, ...caseId ? { case_id: caseId } : {} });
        setClearing(false);
        setResult(null);
        await refreshHistory();
        setNotice("\u8BA1\u7B97\u5386\u53F2\u5DF2\u6E05\u7A7A");
      }), busy), button("\u53D6\u6D88", () => setClearing(false), busy)),
      !history.length ? h("p", { className: "jc-muted" }, "\u8FD8\u6CA1\u6709\u4FDD\u5B58\u7684\u8BA1\u7B97\u5E95\u7A3F\u3002\u9009\u597D\u9879\u76EE\u8BD5\u7B97\u540E\u4F1A\u663E\u793A\u5728\u8FD9\u91CC\u3002") : h("div", { style: { overflowX: "auto" } }, h("table", null, h("thead", null, h("tr", null, ["\u4FDD\u5B58\u65F6\u95F4", "\u8BA1\u7B97\u9879\u76EE", "\u64CD\u4F5C"].map((name) => h("th", { key: name }, name)))), h("tbody", null, history.map((row) => h("tr", { key: row.id }, h("td", null, new Date(row.created_at).toLocaleString()), h("td", null, methodTitle(row.method)), h("td", null, h("div", { className: "jc-actions" }, button("\u67E5\u770B\u5E95\u7A3F", () => {
        setTab("calculate");
        setGroup(catalog.groups.find((item) => item.methods.includes(row.method))?.id || "court_fee");
        setMethod(row.method);
        setValues(Object.fromEntries(Object.entries(row.params).map(([key, value]) => [key, typeof value === "object" ? JSON.stringify(value) : typeof value === "boolean" ? value : String(value)])));
        setResult({ result: row.result, history_id: row.id, method: row.method, params: row.params });
        setLaw(null);
      }, busy), button("\u5BFC\u51FA XLSX", () => exportRecord(row.id), busy))))))))
    )
  );
}
function methodTitle(id) {
  return { "court_fee.court_fee": "\u8D22\u4EA7\u6848\u4EF6\u53D7\u7406\u8D39", "court_fee.preservation": "\u4FDD\u5168\u7533\u8BF7\u8D39", "court_fee.share": "\u53D7\u7406\u8D39\u4E0E\u4FDD\u5168\u8D39\u5206\u644A", "court_fee.execution": "\u6267\u884C\u7533\u8BF7\u8D39", "court_fee.payment_order": "\u652F\u4ED8\u4EE4\u7533\u8BF7\u8D39", "court_fee.public_notice": "\u516C\u793A\u50AC\u544A\u7533\u8BF7\u8D39", "interest.segmented": "\u6240\u7ED9\u65E5\u671F\u4E0E\u5229\u7387\u5206\u6BB5\u8BA1\u606F", "interest.simple": "\u5177\u540D\u5229\u7387\u5355\u5229", "interest.reference": "\u6309\u5DF2\u6838LPR/\u57FA\u51C6\u8282\u70B9\u5206\u6BB5", "loan.lpr_four_times": "\u5408\u540C\u65E5LPR\u56DB\u500D\u9010\u7B14\u8BD5\u7B97", "personal_injury.compensation": "\u4EBA\u8EAB\u635F\u5BB3\u9879\u76EE\u8BD5\u7B97", "traffic.allocate": "\u4EA4\u5F3A\u9669\u4E0E\u8D85\u989D\u8D23\u4EFB\u5206\u5C42", "civil.penalty": "\u8FDD\u7EA6\u91D1\u8BD5\u7B97", "interest.delay": "\u8FDF\u5EF6\u5C65\u884C\u52A0\u500D\u90E8\u5206\u5229\u606F", "lawyer.contingency_fee": "\u98CE\u9669\u4EE3\u7406\u6536\u8D39\u4E0A\u9650", "lawyer.quote": "\u5177\u540D\u5206\u6BB5\u5F8B\u5E08\u8D39\u62A5\u4EF7", "work_injury.disability": "\u5DE5\u4F24\u4F24\u6B8B\u8865\u52A9\u4E0E\u5730\u65B9\u9879\u76EE", "work_injury.death": "\u5DE5\u4EA1\u8865\u52A9\u53CA\u4F9B\u517B\u4EB2\u5C5E", "work_injury.nursing": "\u751F\u6D3B\u62A4\u7406\u8D39", "work_injury.suspension": "\u505C\u5DE5\u7559\u85AA\u671F\u5DE5\u8D44", "labor.severance": "\u7ECF\u6D4E\u8865\u507FN/N+1/2N", "labor.wage_arrears": "\u6B20\u85AA\u5DEE\u989D", "labor.double_wage": "\u672A\u7B7E\u5408\u540C\u4E8C\u500D\u5DE5\u8D44\u5DEE\u989D", "labor.non_compete": "\u7ADE\u4E1A\u9650\u5236\u8865\u507F\u53C2\u8003", "labor.overtime_parameters": "\u6807\u51C6\u5DE5\u65F6\u52A0\u73ED\u5DE5\u8D44", "labor.special_overtime": "\u5177\u540D\u7279\u6B8A\u5DE5\u65F6\u5468\u671F\u8BD5\u7B97", "labor.piece_rate": "\u8BA1\u4EF6\u989D\u5916\u62A5\u916C", "annual_leave": "\u5E74\u4F11\u5047\u6298\u7B97\u4E0E\u672A\u4F11\u62A5\u916C", "period.generic": "\u6240\u9009\u89C4\u5219\u81EA\u7136\u65E5/\u5DE5\u4F5C\u65E5\u671F\u95F4", "period.add_days": "\u7EAF\u65E5\u5386\u52A0\u65E5", "period.add_months": "\u7EAF\u65E5\u5386\u52A0\u6708", "tax.annual": "\u5C45\u6C11\u7EFC\u5408\u6240\u5F97\u5E74\u5EA6\u7A0E\u989D", "loan.repayment": "\u7B49\u989D\u672C\u606F/\u7B49\u989D\u672C\u91D1", "deposit.simple": "\u5B58\u6B3E\u5355\u5229", "sentence.term": "\u5DF2\u6838\u5211\u671F\u4E0E\u6298\u62B5\u65E5\u671F", "date.difference": "\u65E5\u5386\u65E5\u671F\u5DEE", "amount.words": "\u4EBA\u6C11\u5E01\u91D1\u989D\u5927\u5199" }[id] || id;
}
var financeStyle = `.jc-calc .jc-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px;padding:22px 0;border-block:1px solid var(--ds-border);margin:20px 0}.jc-calc .jc-metrics strong{display:block;font-size:28px;font-weight:550;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;margin:7px 0}.jc-calc .jc-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:26px}.jc-calc figure{margin:20px 0}.jc-calc .jc-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0}.jc-calc .jc-form{padding:20px;border:1px solid var(--ds-border);border-radius:8px;margin:20px 0}.jc-calc .jc-chart{width:100%;height:auto;max-height:270px;overflow:visible}.jc-calc progress{accent-color:var(--ds-accent);width:100%;height:10px}@media(max-width:1000px){.jc-calc .jc-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.jc-calc .jc-charts{grid-template-columns:1fr}}@media(max-width:520px){.jc-calc .jc-metrics{grid-template-columns:1fr}}`;
var kindName = { income: "\u6536\u5165", expense: "\u652F\u51FA", advance: "\u57AB\u4ED8\u6B3E" };
var sourceName = { manual: "\u624B\u5DE5\u767B\u8BB0", consultation: "\u6CD5\u5F8B\u54A8\u8BE2\u8D39", case: "\u6848\u4EF6\u4EE3\u7406\u8D39", advance: "\u57AB\u4ED8\u6B3E", other: "\u5176\u4ED6\u6765\u6E90" };
var localToday = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE");
function centsOf(value) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error("\u91D1\u989D\u8BF7\u586B\u5199\u975E\u8D1F\u6570\uFF0C\u6700\u591A\u4E24\u4F4D\u5C0F\u6570");
  const [whole, fraction = ""] = String(value).split(".");
  return (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))).toString();
}
function moneyOf(value) {
  const amount = BigInt(value || 0);
  return `${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`;
}
function MetricCards({ rows }) {
  return h("div", { className: "jc-metrics" }, rows.map(([label, value, note]) => h("div", { key: label }, h("span", null, label), h("strong", null, value), note && h("small", { className: "jc-muted" }, note))));
}
function LineChart({ title, rows, series, unit = "\u5143" }) {
  const numeric = (row, key) => unit === "\u5143" ? BigInt(centsOf(row[key] || "0")) : BigInt(row[key] || 0);
  const max = rows.reduce((value, row) => series.reduce((current, item) => {
    const number = numeric(row, item.key);
    return number > current ? number : current;
  }, value), 0n);
  const x = (index) => rows.length === 1 ? 430 : 85 + index * 690 / Math.max(1, rows.length - 1), y = (value) => 190 - Number(value * 1000n / (max || 1n)) * 0.16;
  const ticks = max < 4n ? Array.from({ length: Number(max) + 1 }, (_, index) => BigInt(index)) : [0n, max / 4n, max / 2n, max * 3n / 4n, max];
  return h("figure", null, h("h2", null, title), h("p", { className: "jc-muted" }, `\u5355\u4F4D\uFF1A${unit}\uFF1B${series.map((item) => item.name).join(" / ")}`), !rows.length || max === 0n ? h("p", { className: "jc-muted" }, "\u672C\u65F6\u6BB5\u6682\u65E0\u53EF\u7ED8\u5236\u8BB0\u5F55\uFF0C\u767B\u8BB0\u5230\u8D26\u6216\u529E\u7406\u65E5\u671F\u540E\u4F1A\u663E\u793A\u3002") : h(
    "svg",
    { className: "jc-chart", viewBox: "0 0 800 230", role: "img", "aria-label": title },
    ticks.map((value, index) => h("g", { key: index }, h("line", { x1: 85, x2: 775, y1: y(value), y2: y(value), stroke: "var(--ds-border)" }), h("text", { x: 75, y: y(value) + 4, textAnchor: "end", fill: "var(--ds-text-muted)", fontSize: 12 }, unit === "\u5143" ? moneyOf(value) : String(value)))),
    rows.map((row, index) => h("text", { key: index, x: x(index), y: 215, textAnchor: "middle", fill: "var(--ds-text-muted)", fontSize: 12 }, row.month ? row.month.slice(5) + "\u6708" : row.year)),
    series.map((item, index) => h("g", { key: item.key }, h("polyline", { points: rows.map((row, n) => `${x(n)},${y(numeric(row, item.key))}`).join(" "), fill: "none", stroke: index ? "var(--ds-text-muted)" : "var(--ds-accent)", strokeWidth: 2.5, strokeDasharray: index ? "7 4" : void 0 }), rows.map((row, n) => h("circle", { key: n, cx: x(n), cy: y(numeric(row, item.key)), r: 3.5, fill: index ? "var(--ds-text-muted)" : "var(--ds-accent)", tabIndex: 0, "aria-label": `${row.month || row.year} ${item.name} ${row[item.key]}${unit}` }, h("title", null, `${row.month || row.year} ${item.name} ${row[item.key]}${unit}`)))))
  ));
}
function BarList({ title, rows }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return h("section", null, h("h2", null, title), rows.length ? rows.map((row) => h("div", { key: row.label, style: { marginBottom: 14 } }, h("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h("span", null, row.label), h("span", null, `${row.count}\u4EF6`)), h("progress", { value: row.count, max, "aria-label": `${row.label} ${row.count}\u4EF6` }))) : h("p", { className: "jc-muted" }, "\u8BE5\u8303\u56F4\u5185\u5C1A\u65E0\u8BB0\u5F55\u3002"));
}
function RevenuePage({ navigationTarget, onNavigateApplication } = {}) {
  const [rows, setRows] = useState([]), [summary, setSummary] = useState(null), [cases, setCases] = useState([]), [caseId, setCaseId] = useState("");
  const [tab, setTab] = useState("revenue"), [form, setForm] = useState(null), [receipt, setReceipt] = useState(null), [remove, setRemove] = useState(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const request = useRef(0), [locatedFeeId, setLocatedFeeId] = useState("");
  const load = async () => {
    const seq = ++request.current, query = caseId ? `?case_id=${encodeURIComponent(caseId)}` : "";
    const [fees, revenue] = await Promise.all([call("fees" + query), call("revenue" + query)]);
    if (seq === request.current) {
      setRows(fees.records);
      setSummary(revenue);
    }
  };
  useEffect(() => {
    load().catch((e) => setError(e.message));
    call("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases").then((value) => setCases(value.cases)).catch((e) => setError(e.message));
  }, [caseId]);
  useEffect(() => {
    if (!navigationTarget?.sourceId) return;
    let active = true;
    call("fees").then(async (value) => {
      const row = value.records.find((item) => item.id === navigationTarget.sourceId);
      if (!active) return;
      if (!row) {
        setError("\u5B9A\u4F4D\u8D39\u7528\u4E0D\u5B58\u5728\u6216\u5DF2\u5220\u9664\uFF0C\u8BF7\u5728\u6765\u6E90\u4E1A\u52A1\u590D\u6838\u3002");
        return;
      }
      setForm(null);
      setReceipt(null);
      setRemove(null);
      setError("");
      setTab("ledger");
      setLocatedFeeId(row.id);
      if ((row.case_id || "") !== caseId) {
        request.current++;
        setRows([]);
        setSummary(null);
        setCaseId(row.case_id || "");
      } else await load();
      if (active) setNotice("\u5DF2\u5B9A\u4F4D\u8D39\u7528\uFF1A" + row.name);
    }).catch((error2) => active && setError(error2.message));
    return () => {
      active = false;
    };
  }, [navigationTarget]);
  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const change = (key, value) => setForm({ ...form, [key]: value });
  const fresh = () => ({ name: "", amount: "", kind: "income", status: "pending", occurred_on: localToday(), received_on: "", paid_on: "", due_on: "", case_id: caseId, source_type: "manual", source_id: "", notes: "" });
  const save = () => run(async () => {
    await call("fees/save", { ...form, amount_cents: centsOf(form.amount), ...form.id ? { expected_revision: form.revision } : {} });
    setForm(null);
    setNotice("\u8D39\u7528\u5DF2\u4FDD\u5B58\uFF0C\u7EDF\u8BA1\u5DF2\u66F4\u65B0");
  });
  const toggle = (row) => row.status === "pending" ? setReceipt({ row, date: localToday() }) : run(async () => {
    await call("fees/state", { id: row.id, expected_revision: row.revision, status: "pending" });
    setNotice("\u5DF2\u6539\u4E3A\u5F85\u6536\u4ED8\uFF0C\u5230\u8D26\u8D8B\u52BF\u5DF2\u91CD\u65B0\u8BA1\u7B97");
  });
  const caseName = (id) => cases.find((row) => row.id === id)?.title || (id ? "\u5173\u8054\u6848\u4EF6\u6682\u4E0D\u53EF\u8BFB" : "\u672A\u5173\u8054\u6848\u4EF6");
  const input = (key, label, type = "text") => h("label", { key }, label, h("input", { type, disabled: key === "source_id" && !!form.source_key, value: form[key] || "", "aria-label": label, onChange: (event) => change(key, event.target.value) }));
  return h(
    "div",
    { className: "jc-calc", "data-revenue-workbench": true },
    h("style", null, style + financeStyle),
    h("header", null, h("div", { className: "jc-actions", style: { justifyContent: "space-between" } }, h("h1", null, "\u8425\u6536\u5206\u6790"), button("\u767B\u8BB0\u8D39\u7528", () => {
      setForm(fresh());
      setError("");
      setNotice("");
    }, busy, { className: "jc-primary" })), h("p", { className: "jc-muted" }, "\u5B9E\u6536\u6309\u5B9E\u9645\u5230\u8D26\u65E5\uFF1B\u5DF2\u53D1\u751F\u672A\u6536\u56DE\u7684\u6536\u5165\u4E0E\u57AB\u4ED8\u6B3E\u5206\u522B\u8DDF\u8E2A\u3002")),
    h("label", { style: { maxWidth: 430, marginTop: 16 } }, "\u8425\u6536\u6848\u4EF6\u8303\u56F4", h("select", { "aria-label": "\u8425\u6536\u6848\u4EF6\u8303\u56F4", value: caseId, disabled: busy, onChange: (e) => {
      request.current++;
      setRows([]);
      setSummary(null);
      setCaseId(e.target.value);
      setForm(null);
      setReceipt(null);
      setRemove(null);
      setNotice("");
      setError("");
    } }, h("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6\u53CA\u672A\u5173\u8054\u8D39\u7528"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title)))),
    error && h("p", { role: "alert", className: "jc-alert" }, error),
    notice && h("p", { role: "status", className: "jc-muted" }, notice),
    summary && h(MetricCards, { rows: [["\u672C\u6708\u5DF2\u6536\uFF08\u5143\uFF09", summary.cards.month_received_yuan, "\u5F8B\u5E08\u8D39\u7B49\u6536\u5165\uFF0C\u6309\u5230\u8D26\u65E5\uFF0C\u4E0D\u542B\u57AB\u4ED8\u6536\u56DE"], ["\u5F85\u6536\uFF08\u5143\uFF09", summary.cards.pending_yuan, `\u5F8B\u5E08\u8D39\u7B49 ${summary.cards.fee_pending_yuan}\uFF1B\u57AB\u4ED8\u6B3E ${summary.cards.advance_pending_yuan}`], ["\u5DF2\u4ED8\uFF08\u5143\uFF09", summary.cards.paid_yuan, "\u7D2F\u8BA1\u5B9E\u9645\u652F\u51FA\u4E0E\u57AB\u4ED8\uFF0C\u6309\u4ED8\u6B3E\u65E5"], ["\u672C\u5E74\u5DF2\u6536\uFF08\u5143\uFF09", summary.cards.year_received_yuan, "\u5F8B\u5E08\u8D39\u7B49\u6536\u5165\uFF0C\u6309\u5230\u8D26\u65E5\uFF0C\u4E0D\u542B\u57AB\u4ED8\u6536\u56DE"]] }),
    h("div", { className: "jc-tabs", role: "tablist", "aria-label": "\u8425\u6536\u9875\u9762" }, [["revenue", "\u5B9E\u6536\u8D8B\u52BF"], ["ledger", "\u8D39\u7528\u53F0\u8D26"]].map(([key, label]) => button(label, () => setTab(key), busy, { key, role: "tab", "aria-selected": key === tab }))),
    form && h("form", { className: "jc-form", onSubmit: (e) => {
      e.preventDefault();
      save();
    }, "aria-label": "\u8D39\u7528\u767B\u8BB0\u8868" }, h("h2", null, form.id ? "\u7F16\u8F91\u8D39\u7528" : "\u767B\u8BB0\u8D39\u7528"), h(
      "div",
      { className: "jc-fields" },
      input("name", "\u8D39\u7528\u540D\u76EE"),
      input("amount", "\u8D39\u7528\u91D1\u989D\uFF08\u5143\uFF09"),
      h("label", null, "\u8D39\u7528\u7C7B\u522B", h("select", { value: form.kind, disabled: !!form.source_key, "aria-label": "\u8D39\u7528\u7C7B\u522B", onChange: (e) => setForm({ ...form, kind: e.target.value, status: "pending", received_on: "", paid_on: e.target.value === "advance" ? localToday() : "" }) }, Object.entries(kindName).map(([key, label]) => h("option", { key, value: key }, label)))),
      h("label", null, "\u6536\u4ED8\u72B6\u6001", h("select", { value: form.status, "aria-label": "\u6536\u4ED8\u72B6\u6001", onChange: (e) => setForm({ ...form, status: e.target.value, received_on: e.target.value === "received" ? localToday() : "", paid_on: e.target.value === "paid" ? localToday() : form.kind === "advance" ? form.paid_on : "" }) }, h("option", { value: "pending" }, form.kind === "expense" ? "\u5F85\u4ED8" : "\u5F85\u6536"), h("option", { value: form.kind === "expense" ? "paid" : "received" }, form.kind === "expense" ? "\u5DF2\u4ED8" : "\u5DF2\u6536"))),
      input("occurred_on", "\u8D39\u7528\u53D1\u751F\u65E5", "date"),
      input("due_on", form.kind === "advance" ? "\u7EA6\u5B9A\u57AB\u4ED8\u56DE\u6536\u65E5\uFF08\u53EF\u7559\u7A7A\uFF09" : form.kind === "expense" ? "\u7EA6\u5B9A\u4ED8\u6B3E\u65E5\uFF08\u53EF\u7559\u7A7A\uFF09" : "\u7EA6\u5B9A\u6536\u6B3E\u65E5\uFF08\u53EF\u7559\u7A7A\uFF09", "date"),
      form.status === "received" && input("received_on", "\u5B9E\u9645\u5230\u8D26\u65E5", "date"),
      (form.status === "paid" || form.kind === "advance") && input("paid_on", "\u5B9E\u9645\u4ED8\u6B3E/\u57AB\u4ED8\u65E5", "date"),
      h("label", null, "\u8D39\u7528\u5173\u8054\u6848\u4EF6", h("select", { value: form.case_id, disabled: !!form.source_key && form.source_type === "case", "aria-label": "\u8D39\u7528\u5173\u8054\u6848\u4EF6", onChange: (e) => change("case_id", e.target.value) }, h("option", { value: "" }, "\u4E0D\u5173\u8054\u6848\u4EF6"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title)))),
      h("label", null, "\u8D39\u7528\u6765\u6E90", h("select", { value: form.source_type, disabled: !!form.source_key, "aria-label": "\u8D39\u7528\u6765\u6E90", onChange: (e) => change("source_type", e.target.value) }, Object.entries(sourceName).map(([key, label]) => h("option", { key, value: key }, label)))),
      input("source_id", "\u6765\u6E90\u7F16\u53F7\uFF08\u53EF\u7559\u7A7A\uFF09"),
      h("label", { className: "jc-wide" }, "\u8D39\u7528\u5907\u6CE8", h("textarea", { "aria-label": "\u8D39\u7528\u5907\u6CE8", value: form.notes, onChange: (e) => change("notes", e.target.value), rows: 2 }))
    ), h("div", { className: "jc-actions", style: { marginTop: 18 } }, h("button", { className: "jc-primary", type: "submit", disabled: busy }, "\u4FDD\u5B58\u8D39\u7528"), button("\u53D6\u6D88\u767B\u8BB0", () => {
      setForm(null);
      setError("");
      setNotice("\u5DF2\u53D6\u6D88\uFF0C\u672A\u65B0\u589E\u8D39\u7528");
    }, busy))),
    receipt && h("section", { className: "jc-form", role: "dialog", "aria-label": "\u786E\u8BA4\u5B9E\u9645\u6536\u4ED8" }, h("h2", null, receipt.row.kind === "expense" ? "\u767B\u8BB0\u5B9E\u9645\u4ED8\u6B3E" : "\u767B\u8BB0\u5B9E\u9645\u5230\u8D26"), h("p", null, `${receipt.row.name} \xB7 ${moneyOf(receipt.row.amount_cents)}\u5143`), h("label", null, "\u5B9E\u9645\u6536\u4ED8\u65E5\u671F", h("input", { type: "date", "aria-label": "\u5B9E\u9645\u6536\u4ED8\u65E5\u671F", value: receipt.date, onChange: (e) => setReceipt({ ...receipt, date: e.target.value }) })), h("div", { className: "jc-actions", style: { marginTop: 14 } }, button("\u786E\u8BA4\u6536\u4ED8", () => run(async () => {
      await call("fees/state", { id: receipt.row.id, expected_revision: receipt.row.revision, status: receipt.row.kind === "expense" ? "paid" : "received", ...receipt.row.kind === "expense" ? { paid_on: receipt.date } : { received_on: receipt.date } });
      setReceipt(null);
      setNotice("\u5B9E\u9645\u6536\u4ED8\u5DF2\u767B\u8BB0\uFF0C\u7EDF\u8BA1\u5DF2\u66F4\u65B0");
    }), busy, { className: "jc-primary" }), button("\u53D6\u6D88", () => setReceipt(null), busy))),
    remove && h("section", { className: "jc-form", role: "dialog", "aria-label": "\u786E\u8BA4\u5220\u9664\u8D39\u7528" }, h("p", null, `\u5220\u9664\u201C${remove.name}\u201D ${moneyOf(remove.amount_cents)}\u5143\uFF1F\u5BF9\u5E94\u7EDF\u8BA1\u5C06\u91CD\u65B0\u8BA1\u7B97\u3002`), h("div", { className: "jc-actions" }, button("\u786E\u8BA4\u5220\u9664\u8D39\u7528", () => run(async () => {
      await call("fees/delete", { id: remove.id, expected_revision: remove.revision });
      setRemove(null);
      setNotice("\u8D39\u7528\u5DF2\u5220\u9664\uFF0C\u7EDF\u8BA1\u5DF2\u66F4\u65B0");
    }), busy), button("\u53D6\u6D88", () => setRemove(null), busy))),
    tab === "revenue" && summary && h("section", null, h(LineChart, { title: "\u6708\u5EA6\u5B9E\u6536\u8D8B\u52BF", rows: summary.months, series: [{ key: "received_yuan", name: "\u5B9E\u6536\u5F8B\u5E08\u8D39\u7B49" }] }), h("p", { className: "jc-muted" }, summary.paid_basis), !rows.length && h("p", { className: "jc-muted" }, "\u8FD8\u6CA1\u6709\u8D39\u7528\u8BB0\u5F55\u3002\u70B9\u51FB\u201C\u767B\u8BB0\u8D39\u7528\u201D\u8BB0\u5F55\u7B2C\u4E00\u7B14\u6536\u5165\u3001\u652F\u51FA\u6216\u57AB\u4ED8\u6B3E\u3002")),
    tab === "ledger" && h("div", { style: { overflowX: "auto" } }, rows.length ? h("table", { "aria-label": "\u8D39\u7528\u53F0\u8D26" }, h("thead", null, h("tr", null, ["\u8D39\u7528\u540D\u76EE", "\u91D1\u989D\uFF08\u5143\uFF09", "\u6536\u4ED8\u72B6\u6001 / \u65E5\u671F", "\u6765\u6E90 / \u6848\u4EF6", "\u64CD\u4F5C"].map((label) => h("th", { key: label }, label)))), h("tbody", null, rows.map((row) => h("tr", { key: row.id, "data-fee-id": row.id, ...locatedFeeId === row.id ? { "aria-label": "\u5B9A\u4F4D\u8D39\u7528", style: { background: "var(--ds-accent-soft)" } } : {} }, h("td", null, row.name, h("div", { className: "jc-muted" }, kindName[row.kind])), h("td", null, moneyOf(row.amount_cents)), h("td", null, row.status === "pending" ? row.kind === "expense" ? "\u5F85\u4ED8" : "\u5F85\u6536" : row.status === "paid" ? "\u5DF2\u4ED8" : "\u5DF2\u6536", h("div", { className: "jc-muted" }, row.received_on || row.paid_on || "\u65E5\u671F\u5F85\u8865\u5145"), row.due_on && h("div", { className: "jc-muted" }, `${row.kind === "advance" ? "\u7EA6\u5B9A\u56DE\u6536" : "\u7EA6\u5B9A\u6536\u4ED8"} ${row.due_on}`)), h("td", null, sourceName[row.source_type] || row.source_type, h("div", { className: "jc-muted" }, caseName(row.case_id)), row.source_key && ["consultation", "case"].includes(row.source_type) && button(row.source_type === "consultation" ? "\u67E5\u770B\u54A8\u8BE2" : "\u67E5\u770B\u6848\u4EF6", () => {
      const destination = row.source_type === "consultation" ? "case-consultations" : "juscite-cases-workbench";
      const target = row.source_type === "consultation" ? { sourceId: row.source_id } : { caseId: row.source_id };
      if (!onNavigateApplication || onNavigateApplication(destination, target) === false) setError("\u6765\u6E90\u9875\u9762\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
    }, busy)), h("td", null, h("div", { className: "jc-actions" }, button(row.status === "pending" ? row.kind === "expense" ? "\u767B\u8BB0\u4ED8\u6B3E" : "\u767B\u8BB0\u5230\u8D26" : row.kind === "expense" ? "\u6539\u4E3A\u5F85\u4ED8" : "\u6539\u4E3A\u5F85\u6536", () => toggle(row), busy), button("\u7F16\u8F91", () => setForm({ ...row, amount: moneyOf(row.amount_cents) }), busy), button("\u5220\u9664", () => setRemove(row), busy))))))) : h("p", { className: "jc-muted" }, "\u5F53\u524D\u8303\u56F4\u6CA1\u6709\u8D39\u7528\u8BB0\u5F55\uFF0C\u53EF\u70B9\u51FB\u201C\u767B\u8BB0\u8D39\u7528\u201D\u65B0\u5EFA\u3002")),
    summary?.undated_count > 0 && h("p", { className: "jc-muted" }, `${summary.undated_count}\u6761\u8BB0\u5F55\u7F3A\u5C11\u53D1\u751F\u6216\u57AB\u4ED8\u65E5\u671F\uFF0C\u8BF7\u5728\u53F0\u8D26\u8865\u9F50\uFF0C\u907F\u514D\u7EDF\u8BA1\u5E74\u4EFD\u7F3A\u5931\u3002`),
    summary && h("p", { className: "jc-muted" }, summary.boundary)
  );
}
function StatisticsPage({ navigationTarget } = {}) {
  const [data, setData] = useState(null), [cases, setCases] = useState([]), [caseId, setCaseId] = useState(""), [year, setYear] = useState(""), [tab, setTab] = useState(navigationTarget?.section === "history" ? "history" : "overview"), [error, setError] = useState("");
  useEffect(() => {
    if (navigationTarget?.section === "history") setTab("history");
  }, [navigationTarget]);
  const request = useRef(0), [procedures, setProcedures] = useState({});
  useEffect(() => {
    call("/v1/dsh/plugin-api/api/juscite-cases/workbench/meta").then((value) => setProcedures(value.procedures)).catch((e) => setError(e.message));
  }, []);
  const procedureName = (id) => procedures[id] || id;
  useEffect(() => {
    const seq = ++request.current;
    const query = new URLSearchParams();
    if (caseId) query.set("case_id", caseId);
    if (year) query.set("year", year);
    call("statistics?" + query).then((value) => seq === request.current && setData(value)).catch((e) => seq === request.current && setError(e.message));
    call("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases").then((value) => setCases(value.cases)).catch((e) => setError(e.message));
  }, [year, caseId]);
  const change = (setter, value) => {
    request.current++;
    setData(null);
    setError("");
    setter(value);
  };
  const cards = data && [["\u6536\u6848\uFF08\u4EF6\uFF09", data.cards.opened, "\u6309\u6536\u6848\u65E5"], ["\u5B9E\u6536\u5F8B\u5E08\u8D39\u7B49\uFF08\u5143\uFF09", data.cards.received_yuan, "\u6309\u5230\u8D26\u65E5\uFF0C\u4E0D\u542B\u57AB\u4ED8\u6536\u56DE"], ["\u5F8B\u5E08\u8D39\u7B49\u5F85\u6536\uFF08\u5143\uFF09", data.cards.pending_yuan, "\u6309\u8D39\u7528\u53D1\u751F\u5E74\uFF0C\u5F53\u524D\u4F59\u989D"], ["\u57AB\u4ED8\u6B3E\u5F85\u6536\uFF08\u5143\uFF09", data.cards.advances_yuan, "\u6309\u57AB\u4ED8\u53D1\u751F\u5E74\uFF0C\u5F53\u524D\u4F59\u989D"]];
  return h(
    "div",
    { className: "jc-calc", "data-statistics-workbench": true },
    h("style", null, style + financeStyle),
    h("h1", null, "\u4E1A\u52A1\u7EDF\u8BA1"),
    h("p", { className: "jc-muted" }, "\u4EE5\u73B0\u6709\u6848\u4EF6\u4E0E\u8D39\u7528\u53F0\u8D26\u8BA1\u7B97\uFF0C\u7F3A\u5931\u65E5\u671F\u4E0D\u731C\u6D4B\u5F52\u5E74\u3002"),
    h("div", { className: "jc-fields", style: { maxWidth: 850, marginTop: 20 } }, h("label", null, "\u7EDF\u8BA1\u5E74\u4EFD", h("select", { "aria-label": "\u7EDF\u8BA1\u5E74\u4EFD", value: year, onChange: (e) => change(setYear, e.target.value) }, h("option", { value: "" }, "\u5168\u90E8\u5E74\u4EFD"), [.../* @__PURE__ */ new Set([...data?.years || [], ...year ? [year] : []])].sort().reverse().map((value) => h("option", { key: value, value }, value + "\u5E74")))), h("label", null, "\u7EDF\u8BA1\u6848\u4EF6\u8303\u56F4", h("select", { "aria-label": "\u7EDF\u8BA1\u6848\u4EF6\u8303\u56F4", value: caseId, onChange: (e) => change(setCaseId, e.target.value) }, h("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6\u53CA\u672A\u5173\u8054\u8D39\u7528"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title))))),
    h("div", { className: "jc-tabs", role: "tablist", "aria-label": "\u7EDF\u8BA1\u7EF4\u5EA6" }, [["overview", "\u7EFC\u5408\u6982\u89C8"], ["history", "\u5386\u5E74\u8D8B\u52BF"], ["sources", "\u6848\u6E90\u8F6C\u5316"], ["structure", "\u6848\u4EF6\u7ED3\u6784"], ["workload", "\u5DE5\u4F5C\u8D1F\u8377"]].map(([key, label]) => button(label, () => setTab(key), false, { key, role: "tab", "aria-selected": tab === key }))),
    error && h("p", { role: "alert", className: "jc-alert" }, error),
    !data && !error && h("p", { className: "jc-muted" }, "\u6B63\u5728\u6309\u6240\u9009\u8303\u56F4\u7EDF\u8BA1\u2026"),
    data && h(
      "div",
      null,
      h("p", { className: "jc-muted" }, `${year || "\u5168\u90E8\u5E74\u4EFD"} \xB7 ${caseId ? cases.find((row) => row.id === caseId)?.title || "\u6240\u9009\u6848\u4EF6" : "\u5168\u90E8\u6848\u4EF6"} \xB7 \u622A\u81F3 ${data.as_of}`),
      ["overview", "history"].includes(tab) && h(MetricCards, { rows: cards }),
      tab === "overview" && h("div", { className: "jc-charts" }, h(BarList, { title: "\u672C\u8303\u56F4\u6848\u4EF6\u72B6\u6001", rows: [{ label: "\u5168\u90E8\u6848\u4EF6", count: data.overview.cases }, { label: "\u5728\u529E\u6848\u4EF6", count: data.overview.active }, { label: "\u5DF2\u7ED3/\u5F52\u6863", count: data.overview.closed }] }), h(BarList, { title: "\u6536\u6848\u7A0B\u5E8F\u5206\u5E03", rows: data.structure.procedure.map((row) => ({ ...row, label: procedureName(row.label) })) })),
      tab === "history" && h("section", null, h("div", { className: "jc-charts" }, h(LineChart, { title: "\u5386\u5E74\u6536\u6848\u4E0E\u7ED3\u6848", rows: data.annual, unit: "\u4EF6", series: [{ key: "opened", name: "\u6536\u6848" }, { key: "closed", name: "\u7ED3\u6848" }] }), h(LineChart, { title: "\u5386\u5E74\u5B9E\u6536\u4E0E\u5F53\u524D\u672A\u6536\u4F59\u989D", rows: data.annual, series: [{ key: "received_yuan", name: "\u5B9E\u6536" }, { key: "total_pending_yuan", name: "\u5F53\u524D\u672A\u6536\u4F59\u989D\uFF08\u542B\u57AB\u4ED8\uFF09" }] })), h("div", { style: { overflowX: "auto" } }, h("table", { "aria-label": "\u5E74\u5EA6\u4E1A\u52A1\u660E\u7EC6" }, h("thead", null, h("tr", null, ["\u5E74\u4EFD", "\u6536\u6848", "\u7ED3\u6848", "\u5B9E\u6536\u5F8B\u5E08\u8D39\u7B49", "\u5F8B\u5E08\u8D39\u7B49\u5F85\u6536", "\u57AB\u4ED8\u6B3E\u5F85\u6536", "\u603B\u672A\u6536\u4F59\u989D"].map((label) => h("th", { key: label }, label)))), h("tbody", null, data.annual.map((row) => h("tr", { key: row.year }, ["year", "opened", "closed", "received_yuan", "pending_yuan", "advances_yuan", "total_pending_yuan"].map((key) => h("td", { key }, row[key]))))))), !data.annual.length && h("p", { className: "jc-muted" }, "\u8BE5\u5E74\u4EFD\u6CA1\u6709\u5E26\u65E5\u671F\u7684\u4E1A\u52A1\u8BB0\u5F55\u3002")),
      tab === "sources" && h("section", null, h("h2", null, "\u6848\u6E90\u8F6C\u5316"), data.source_conversion.status === "AVAILABLE" ? h(
        "div",
        null,
        h(MetricCards, { rows: [["\u767B\u8BB0\u7EBF\u7D22\uFF08\u6761\uFF09", data.source_conversion.denominator, "\u5B9E\u9645\u6848\u6E90\u8BB0\u5F55\u5206\u6BCD"], ["\u5DF2\u59D4\u6258\uFF08\u6761\uFF09", data.source_conversion.converted, "\u5B8C\u6210\u59D4\u6258\u8F6C\u6362\u5E76\u5173\u8054\u6848\u4EF6"], ["\u59D4\u6258\u8F6C\u5316\u7387", data.source_conversion.conversion_percent === null ? "\u2014" : data.source_conversion.conversion_percent + "%", "\u5DF2\u59D4\u6258 \xF7 \u5B9E\u9645\u7EBF\u7D22"], ["\u903E\u671F\u8DDF\u8FDB\uFF08\u6761\uFF09", data.source_conversion.overdue, "\u4ECD\u5728\u8054\u7CFB\u4E14\u5DF2\u8D85\u8FC7\u7EA6\u5B9A\u8DDF\u8FDB\u65E5"]] }),
        h(BarList, { title: "\u6848\u6E90\u9636\u6BB5\u5206\u5E03", rows: Object.entries(data.source_conversion.stages).map(([key, count]) => ({ label: data.source_conversion.stage_labels[key] || key, count })) }),
        !data.source_conversion.denominator && h("p", { className: "jc-muted" }, "\u5F53\u524D\u8303\u56F4\u5C1A\u65E0\u7EBF\u7D22\u8BB0\u5F55\uFF0C\u4E0D\u8BA1\u7B97\u8F6C\u5316\u7387\uFF1B\u6848\u4EF6\u6570\u91CF\u4E0D\u80FD\u66FF\u4EE3\u6848\u6E90\u5206\u6BCD\u3002"),
        h("p", { className: "jc-muted" }, data.source_conversion.boundary)
      ) : h("p", { className: "jc-muted" }, data.source_conversion.reason)),
      tab === "structure" && h("div", { className: "jc-charts" }, h(BarList, { title: "\u6848\u7531\u5206\u5E03", rows: data.structure.cause }), h(BarList, { title: "\u7A0B\u5E8F\u5206\u5E03", rows: data.structure.procedure.map((row) => ({ ...row, label: procedureName(row.label) })) }), h(BarList, { title: "\u53D7\u7406\u673A\u5173\u5206\u5E03", rows: data.structure.court }), h(BarList, { title: "\u59D4\u6258\u4EBA\u5206\u5E03", rows: data.structure.client })),
      tab === "workload" && h("section", null, h("p", { className: "jc-muted" }, "\u6309\u5F53\u524D\u5728\u529E\u6848\u4EF6\u53CA\u627F\u529E\u4EBA\u5206\u5E03\uFF1B\u5E74\u4EFD\u7B5B\u9009\u4F9D\u636E\u6536\u6848\u65E5\uFF0C\u672A\u767B\u8BB0\u627F\u529E\u4EBA\u5355\u72EC\u5217\u51FA\u3002"), h(BarList, { title: "\u5728\u529E\u6848\u4EF6\u5DE5\u4F5C\u8D1F\u8377", rows: data.workload })),
      h("p", { className: "jc-muted" }, data.boundary),
      (data.undated.cases > 0 || data.undated.fees > 0) && h("p", { className: "jc-muted" }, `\u7F3A\u5C11\u6536\u6848\u65E5\u7684\u6848\u4EF6 ${data.undated.cases}\u4EF6\uFF1B\u7F3A\u5C11\u53D1\u751F\u65E5\u7684\u8D39\u7528 ${data.undated.fees}\u6761\u3002${data.annual_undated_policy}`)
    )
  );
}
var financeRow = (...children) => h("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "end", gap: 10, marginBlock: 12 } }, ...children);
var localDate = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE");
function useFinance(initial) {
  const [setup, load] = useState({ cases: [], fees: [], stages: [], pools: [], templates: [] });
  const [state, set] = useState(initial), [error, report] = useState(""), [busy, lock] = useState(false);
  const change = (key, v) => set((s) => ({ ...s, [key]: v }));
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
  const refresh = async () => load(await call("finance/setup"));
  useEffect(() => {
    run(refresh);
  }, []);
  const field = (key, label, type = "text") => h(
    "label",
    null,
    label,
    h(type === "textarea" ? "textarea" : "input", { type, value: state[key] ?? "", onChange: (e) => change(key, e.target.value) })
  );
  const select = (key, label, items) => h(
    "label",
    null,
    label,
    h(
      "select",
      { value: state[key] || "", onChange: (e) => change(key, e.target.value) },
      h("option", { value: "" }, "\u8BF7\u9009\u62E9"),
      ...items.map((it) => h("option", { key: it.id, value: it.id }, it.name || it.title || it.id))
    )
  );
  const act = (title, fn, disabled = false) => button(title, () => run(fn), busy || disabled);
  const page = (title, ...children) => h(
    "main",
    { className: "jc-calc", "aria-label": title },
    h("style", null, style + financeStyle),
    h("h1", null, title),
    error && h("p", { role: "alert" }, error),
    ...children
  );
  return { setup, field, select, act, page, state, set, change, refresh, run };
}
function saveFinanceFile(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes]));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1e3);
}
function DunningPanel() {
  const { setup, field, select, act, page, state: s, set, change, refresh, run } = useFinance({ at: localDate(), date: localDate(), period: "7", sequence: "1", charge_cents: "0" });
  const [result, display] = useState(null), [preview, show] = useState(null);
  const ledger = setup.fees.find((item) => item.id === s.ledgerId);
  const stage = setup.stages.find((item) => item.id === s.stageId);
  const base = { caseId: ledger?.case_id, ledgerId: s.ledgerId };
  const read = async () => display(await call("dunning/status?" + new URLSearchParams({ ...base, at: s.at })));
  useEffect(() => {
    display(null);
    show(null);
    if (ledger) run(read);
  }, [s.ledgerId, s.at]);
  const edit = (row) => set((prev) => ({
    ...prev,
    editing: row.id,
    version: row.revision,
    name: row.name,
    period: row.period,
    sequence: row.sequence,
    charge_cents: row.charge_cents,
    template: row.template,
    templateId: row.templateId,
    triggersDefault: row.triggersDefault
  }));
  const save = async () => {
    await call("dunning/stages", {
      name: s.name,
      id: s.editing,
      expectedRevision: s.version,
      sequence: Number(s.sequence),
      period: Number(s.period),
      template: s.template,
      templateId: s.templateId,
      charge_cents: s.charge_cents,
      triggersDefault: s.triggersDefault
    });
    change("editing", void 0);
    await refresh();
  };
  const register = async (row, channel) => {
    const operationId = row.operations[0]?.id || row.id;
    await call("dunning/events", { ...base, operationId, channel, draftId: row.id, revision: row.revision, sentDate: s.date, jobId: s.jobId, confirm: true });
    await read();
  };
  const review = async (event, kind) => {
    await call("dunning/review", { ...base, operationId: event.operationId, kind, date: s.date, basis: s.basis, confirm: true });
    await read();
  };
  const status = result?.status;
  return page(
    "\u5206\u7EA7\u50AC\u544A",
    h("p", null, "\u4EC5\u4F9D\u636E\u8D39\u7528\u8BB0\u5F55\u62DF\u7A3F\u3002\u503A\u6743\u4F59\u989D\u3001\u671F\u95F4\u4F9D\u636E\u548C\u8FDD\u7EA6\u8BA4\u5B9A\u5747\u5F85\u6838\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u5BC4\u9001\u6216\u5165\u8D26\u3002"),
    setup.manager && h(
      "details",
      null,
      h("summary", null, "\u9636\u6BB5\u8BBE\u7F6E"),
      financeRow(field("name", "\u9636\u6BB5\u540D\u79F0"), field("sequence", "\u5E8F\u53F7", "number"), field("period", "\u671F\u95F4\u5929\u6570", "number"), field("charge_cents", "\u5EFA\u8BAE\u8D39\u7528\uFF08\u5206\uFF09")),
      financeRow(
        field("template", "\u6587\u7A3F\u6B63\u6587\uFF08\u53EF\u7528 {{name}}\u3001{{amount}}\u3001{{period}}\uFF09", "textarea"),
        field("templateId", "\u6587\u4E66\u6A21\u677F ID\uFF08\u4F18\u5148\uFF0C\u53EF\u9009\uFF09"),
        h("label", null, h("input", { type: "checkbox", checked: !!s.triggersDefault, onChange: (e) => change("triggersDefault", e.target.checked) }), "\u63D0\u51FA\u8D77\u606F\u590D\u6838"),
        act(s.editing ? "\u4FDD\u5B58\u65B0\u7248\u672C" : "\u65B0\u589E\u9636\u6BB5", save),
        s.editing && button("\u53D6\u6D88\u7F16\u8F91", () => change("editing", void 0))
      ),
      ...setup.stages.map((item) => h("div", { key: item.id }, financeRow(
        item.sequence + " \xB7 " + item.name + " v" + item.revision,
        item.enabled ? "\u542F\u7528" : "\u505C\u7528",
        button("\u7F16\u8F91", () => edit(item)),
        act(item.enabled ? "\u505C\u7528" : "\u6062\u590D", async () => {
          await call("dunning/stages", { ...item, expectedRevision: item.revision, enabled: !item.enabled });
          await refresh();
        })
      )))
    ),
    financeRow(
      select("ledgerId", "\u6765\u6E90\u8D39\u7528", setup.fees.map((f) => ({ ...f, name: (setup.cases.find((c) => c.id === f.case_id)?.title || f.case_id) + " / " + f.name }))),
      field("at", "\u590D\u7B97\u622A\u6B62\u65E5", "date"),
      act("\u590D\u7B97", read, !ledger)
    ),
    status && h("p", { role: "status" }, "\u6700\u8FD1\u53D1\u51FA " + (status.lastStage?.name || "\u65E0") + " \xB7 " + (status.lastStageOverdue ? "\u8D85\u8FC7\u8BBE\u7F6E\u671F\u95F4" : "\u672A\u8D85\u8BBE\u7F6E\u671F\u95F4") + " \xB7 \u4E0B\u4E00\u9636\u6BB5 " + (status.nextStage?.name || "\u65E0") + " \xB7 \u503A\u6743\u4F59\u989D " + status.claimBalance),
    financeRow(select("stageId", "\u62DF\u7A3F\u9636\u6BB5", setup.stages.filter((i) => i.enabled)), act("\u751F\u6210 DOCX \u8349\u7A3F", async () => {
      const r = await call("dunning/draft", { ...base, stageId: stage.id, stageRevision: stage.revision });
      show(r.draft.content);
      await read();
    }, !stage || !ledger)),
    preview && h("pre", { style: { whiteSpace: "pre-wrap" } }, preview),
    financeRow(field("date", "\u7EB8\u4EF6\u53D1\u51FA\u6216\u590D\u6838\u65E5\u671F", "date"), field("jobId", "\u5DF2\u786E\u8BA4\u53D1\u4FE1\u4EFB\u52A1 ID"), field("basis", "\u7B7E\u6536\u6216\u590D\u6838\u4F9D\u636E")),
    ...(result?.drafts || []).map((d) => h("section", { key: d.id }, financeRow(
      d.stage.name,
      d.document_id + " r" + d.revision,
      d.operations[0]?.state || "\u8349\u7A3F",
      act("\u4E0B\u8F7D\u8BE5\u7248\u672C", async () => {
        const file = await call("dunning/original?" + new URLSearchParams({ ...base, draftId: d.id }));
        saveFinanceFile(d.stage.name + "-r" + d.revision + ".docx", Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0)));
      }),
      !d.operations.length && act("\u786E\u8BA4\u7EB8\u4EF6\u5DF2\u53D1\u51FA", () => register(d, "paper")),
      d.operations[0]?.state !== "sent" && act("\u6838\u5BF9\u53D1\u4FE1\u8BB0\u5F55", () => register(d, "mail"), !s.jobId)
    ))),
    h("h2", null, "\u53D1\u51FA\u4E0E\u590D\u6838\u5386\u53F2"),
    ...(status?.sentStages || []).map((e) => h(
      "section",
      { key: e.id },
      financeRow(
        e.sentDate,
        e.name,
        e.channel,
        "\u8BBE\u7F6E\u5230\u671F\u65E5 " + e.dueDate,
        "\u5EFA\u8BAE\u8D39\u7528 " + e.charge_cents + " \u5206",
        "\u6CD5\u5F8B\u6548\u679C UNKNOWN"
      ),
      financeRow(...["receipt", "charge", "interest"].filter((k) => k === "receipt" || (k === "charge" ? e.charge : e.triggersDefault)).map((k) => {
        const note = e.reviews.find((n) => n.kind === k);
        const label = { receipt: "\u7B7E\u6536", charge: "\u8D39\u7528\u5EFA\u8BAE", interest: "\u8D77\u606F\u5EFA\u8BAE" }[k];
        return note ? h("span", { key: k }, label + " \xB7 " + note.recorded_on + " \xB7 " + note.basis) : act("\u767B\u8BB0" + label, () => review(e, k), !s.basis);
      }))
    ))
  );
}
function InvoicePanel() {
  const { setup, field, select, act, page, state: s, set, change, refresh, run } = useFinance({
    pattern: "J-yyyymm-nnnn",
    issuedOn: localDate(),
    paidOn: localDate(),
    numerator: "1",
    denominator: "1",
    startIndex: "1"
  });
  const [preview, show] = useState(null), [result, display] = useState(null), [positions, cart] = useState([]);
  const [operation, renew] = useState(() => crypto.randomUUID());
  const pool = setup.pools.find((p) => p.id === s.poolId);
  const template = setup.templates.find((t) => t.id === s.templateId);
  const filter = () => new URLSearchParams({ q: s.q || "", status: s.status || "", from: s.from || "", to: s.to || "", caseId: s.filterCase || "" });
  const list = async (offset = 0) => display({ ...await call("invoices?" + filter() + "&offset=" + offset), offset });
  useEffect(() => {
    run(list);
  }, []);
  const grant = async (revoke) => {
    await call("invoices/grant", { poolId: pool.id, principal: s.principal, revoke });
    await refresh();
  };
  const status = async (row, status2) => {
    await call("invoices/state", { id: row.id, status: status2, reason: s.reason, paidOn: s.paidOn, expectedRevision: row.revision });
    await list();
  };
  const download = async (row) => {
    const file = await call("invoices/original?id=" + row.id);
    saveFinanceFile(file.filename, Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0)));
  };
  const issue = async () => {
    const payload = { caseId: s.caseId, poolId: pool.id, poolRevision: pool.revision, positions, operationId: operation, issuedOn: s.issuedOn, confirm: true };
    await call("invoices/next", payload);
    renew(crypto.randomUUID());
    cart([]);
    show(null);
    await refresh();
    await list();
  };
  return page(
    "\u5185\u90E8\u8D26\u5355",
    h("p", null, "\u5185\u90E8\u53D6\u53F7\u4E0D\u4EE3\u8868\u5F00\u5177\u7A0E\u52A1\u53D1\u7968\u3002\u767B\u8BB0\u4ED8\u6B3E\u4EE5\u5B9E\u9645\u56DE\u5355\u4E3A\u51C6\uFF0C\u7A0E\u7968\u4EC5\u652F\u6301\u6309\u539F\u4EF6\u5BFC\u5165\u3002"),
    setup.manager && h(
      "details",
      null,
      h("summary", null, "\u7F16\u53F7\u6C60\u548C\u6536\u8D39\u9879\u76EE"),
      financeRow(
        field("poolName", "\u6C60\u540D\u79F0"),
        field("pattern", "\u7F16\u53F7\u89C4\u5219"),
        field("startIndex", "\u8D77\u59CB\u5E8F\u53F7", "number"),
        act("\u9884\u89C8\u89C4\u5219", async () => show(await call("invoices/preview?" + new URLSearchParams({ pattern: s.pattern, startIndex: s.startIndex, issuedOn: s.issuedOn, poolId: s.editPool || "" })))),
        act(s.editPool ? "\u4FDD\u5B58\u7F16\u53F7\u89C4\u5219" : "\u65B0\u5EFA\u7F16\u53F7\u6C60", async () => {
          const r = await call("invoices/pools", { name: s.poolName, pattern: s.pattern, startIndex: Number(s.startIndex), id: s.editPool, expectedRevision: s.poolVersion });
          set({ ...s, poolId: r.pool.id, editPool: void 0 });
          await refresh();
        }),
        s.editPool && button("\u53D6\u6D88\u7F16\u8F91\u7F16\u53F7\u89C4\u5219", () => change("editPool", void 0))
      ),
      h("small", null, "yyyy \u5E74 \xB7 mm \u6708 \xB7 dd \u65E5 \xB7 nnn \u8D77\u8FDE\u7EED\u5E8F\u53F7 \xB7 r \u968F\u673A\u6570\u5B57 \xB7 c \u968F\u673A\u5B57\u6BCD"),
      financeRow(
        field("itemName", "\u6536\u8D39\u9879\u76EE"),
        field("unit", "\u5355\u4EF7\uFF08\u5206\uFF09"),
        field("taxNote", "\u7A0E\u7387\u8BF4\u660E"),
        act(s.editTemplate ? "\u66F4\u65B0\u6536\u8D39\u9879\u76EE" : "\u65B0\u589E\u6536\u8D39\u9879\u76EE", async () => {
          const r = await call("invoices/templates", { name: s.itemName, unit_cents: s.unit, taxNote: s.taxNote, id: s.editTemplate, expectedRevision: s.itemVersion });
          set({ ...s, templateId: r.template.id, editTemplate: void 0 });
          await refresh();
        }),
        s.editTemplate && button("\u53D6\u6D88\u7F16\u8F91\u9879\u76EE", () => change("editTemplate", void 0))
      )
    ),
    financeRow(
      select("poolId", "\u7F16\u53F7\u6C60", setup.pools),
      field("issuedOn", "\u5F00\u5355\u65E5", "date"),
      act("\u9884\u89C8\u4E0B\u4E00\u6279\u7F16\u53F7", async () => show(await call("invoices/preview?" + new URLSearchParams({ poolId: pool.id, issuedOn: s.issuedOn }))), !pool)
    ),
    preview && h("p", { role: "status" }, "\u793A\u4F8B\uFF08\u4E0D\u5360\u53F7\uFF09 " + preview.examples.join(" \xB7 ")),
    pool && setup.manager && financeRow(
      button("\u7F16\u8F91\u89C4\u5219", () => set({ ...s, editPool: pool.id, poolVersion: pool.revision, poolName: pool.name, pattern: pool.pattern })),
      "\u5DF2\u6388\u6743 " + pool.grants.join("\u3001"),
      field("principal", "\u6210\u5458 ID"),
      act("\u6388\u6743\u53D6\u53F7", () => grant(false)),
      act("\u64A4\u9500\u6388\u6743", () => grant(true))
    ),
    financeRow(
      select("caseId", "\u5173\u8054\u6848\u4EF6", setup.cases),
      select("templateId", "\u6536\u8D39\u6A21\u677F", setup.templates),
      template && setup.manager && button("\u7F16\u8F91\u9879\u76EE", () => set({ ...s, editTemplate: template.id, itemVersion: template.revision, itemName: template.name, unit: template.unit_cents, taxNote: template.tax_note }))
    ),
    financeRow(
      field("numerator", "\u6570\u91CF\u5206\u5B50"),
      field("denominator", "\u6570\u91CF\u5206\u6BCD"),
      button("\u52A0\u5165\u660E\u7EC6", () => cart([...positions, {
        templateId: template.id,
        name: template.name,
        unit: template.unit_cents,
        revision: template.revision,
        numerator: s.numerator,
        denominator: s.denominator
      }]), !template)
    ),
    ...positions.map((p, i) => h("div", { key: i }, financeRow(
      p.name + " v" + p.revision,
      p.unit + " \u5206 \xD7 " + p.numerator + "/" + p.denominator,
      button("\u79FB\u9664", () => cart(positions.filter((_, n) => n !== i)))
    ))),
    act("\u786E\u8BA4\u51FA\u8D26\u5E76\u53D6\u53F7", issue, !pool || !s.caseId || !positions.length || !pool.grants.includes(setup.principal)),
    h("h2", null, "\u8D26\u5355\u68C0\u7D22\u4E0E\u6C47\u603B"),
    financeRow(
      select("filterCase", "\u7B5B\u9009\u6848\u4EF6", setup.cases),
      field("q", "\u6848\u53F7\u3001\u540D\u79F0\u6216\u7968\u53F7"),
      select("status", "\u72B6\u6001", ["issued", "paid", "void"].map((id, i) => ({ id, name: ["\u5DF2\u51FA\u8D26", "\u5DF2\u4ED8\u6B3E", "\u5DF2\u4F5C\u5E9F"][i] }))),
      field("from", "\u8D77\u59CB\u65E5", "date"),
      field("to", "\u622A\u6B62\u65E5", "date"),
      act("\u67E5\u8BE2\u8D26\u5355", () => list()),
      act("\u5BFC\u51FA\u7B5B\u9009\u7ED3\u679C", async () => saveFinanceFile("\u5185\u90E8\u8D26\u5355.json", JSON.stringify(await call("invoices/export?" + filter()), null, 2)))
    ),
    result && financeRow(
      result.count + " \u7B14 \xB7 \u6709\u6548\u91D1\u989D " + result.total_cents + " \u5206",
      ...Object.entries(result.summary).map(([key, x]) => key + " " + x.count + " \u7B14 " + x.amount_cents + " \u5206"),
      act("\u4E0A\u4E00\u9875", () => list(result.offset - 30), !result.offset),
      act("\u4E0B\u4E00\u9875", () => list(result.offset + 30), result.offset + 30 >= result.count)
    ),
    financeRow(field("reason", "\u4ED8\u6B3E\u6216\u4F5C\u5E9F\u4F9D\u636E"), field("paidOn", "\u5B9E\u6536\u65E5\u671F", "date"), field("taxNo", "\u7A0E\u7968\u539F\u4EF6\u53F7\u7801\uFF0820 \u4F4D\uFF09")),
    ...(result?.items || []).map((row) => h(
      "article",
      { key: row.id },
      financeRow(
        h("strong", null, row.number),
        row.case_title,
        row.case_no,
        row.issued_on,
        row.amount_cents + " \u5206",
        row.status,
        row.change?.reason,
        row.status === "issued" && act("\u767B\u8BB0\u5DF2\u4ED8\u6B3E", () => status(row, "paid"), !s.reason),
        row.status === "issued" && act("\u4F5C\u5E9F\u4FDD\u53F7", () => status(row, "void"), !s.reason),
        row.tax ? act("\u4E0B\u8F7D\u7A0E\u7968 " + row.tax.tax_no, () => download(row)) : row.status !== "void" && h("label", null, "\u5BFC\u5165\u7A0E\u7968\u539F\u4EF6 ", h("input", {
          type: "file",
          disabled: !/^\d{20}$/.test(s.taxNo || ""),
          onChange: (e) => {
            const file = e.target.files[0];
            if (file) run(async () => {
              const bytes = new Uint8Array(await file.arrayBuffer());
              let raw = "";
              for (let i = 0; i < bytes.length; i += 32768) raw += String.fromCharCode(...bytes.subarray(i, i + 32768));
              await call("invoices/tax", { id: row.id, taxNo: s.taxNo, filename: file.name, base64: btoa(raw), expectedRevision: row.revision });
              change("taxNo", "");
              await list();
            });
          }
        }))
      ),
      ...row.positions.map((p, i) => h("p", { key: i }, p.name + " v" + p.revision + " \xB7 " + p.unit_cents + " \u5206 \xD7 " + p.numerator + "/" + p.denominator + " \xB7 " + p.tax_note))
    ))
  );
}
var calc_client_source_default = { name: "juscite-calc-client", inject: ["slots"], apply(ctx) {
  for (const [key, id, label, category, order, component] of [["juscite-calculators", "calculators", "\u6CD5\u5F8B\u8BA1\u7B97\u5668", "deadlines", 20, CalculatorPage], ["juscite-revenue", "revenue", "\u8425\u6536\u5206\u6790", "deadlines", 10, RevenuePage], ["juscite-statistics", "statistics", "\u4E1A\u52A1\u7EDF\u8BA1", "cases", 30, StatisticsPage], ["calc-dunning", "calc-dunning", "\u5206\u7EA7\u50AC\u544A", "cases", 32, DunningPanel], ["calc-invoices", "calc-invoices", "\u5185\u90E8\u8D26\u5355", "cases", 33, InvoicePanel]]) ctx.effect(() => ctx.slots.register({ name: "sidebar.pages", key, id, scope: "application", category, order, label }, (ownerProps) => h(component, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })));
} };

const __plugin=module.exports.default??module.exports;return __plugin;}});
