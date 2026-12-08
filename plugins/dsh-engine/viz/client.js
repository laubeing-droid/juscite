window.__ModuleLoader__.load({id:"@juscite/dsh-viz/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/viz/client-source.js
var client_source_exports = {};
__export(client_source_exports, {
  default: () => client_source_default
});
module.exports = __toCommonJS(client_source_exports);
var import_react = __toESM(require("react"), 1);
var h = import_react.default.createElement;
var { useEffect, useRef, useState } = import_react.default;
var types = { timeline: "\u65F6\u95F4\u7EBF\u4E0E\u671F\u95F4\u56FE", relation_graph: "\u5173\u7CFB\u56FE", flowchart: "\u6D41\u7A0B\u56FE" };
var formats = { svg: "\u77E2\u91CF\u56FE SVG", html: "\u79BB\u7EBF HTML", drawio: "\u53EF\u7F16\u8F91 draw.io", vsdx: "\u53EF\u7F16\u8F91 Visio", mmd: "Mermaid \u6E90\u7801", pptx: "\u53EF\u7F16\u8F91 PowerPoint", trace: "\u6765\u6E90\u7D22\u5F15" };
async function api(action, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-viz/" + action, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(response.body);
  if (!response.ok || value.ok === false) throw new Error(value.message || "\u672C\u673A\u56FE\u4EF6\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
var emptyItem = (id) => ({ id, kind: "event", date: "", start: "", end: "", endConvention: "exclusive", title: "", note: "", lane: "a", src_sids: ["s1"], factualState: "unreviewed" });
var nextId = (prefix, rows, key = "id") => {
  let n = 1;
  while (rows.some((row) => row[key] === prefix + n)) n++;
  return prefix + n;
};
function VizPage() {
  const [type, setType] = useState("timeline"), [title, setTitle] = useState(""), [items, setItems] = useState([emptyItem("e1")]);
  const [sources, setSources] = useState([{ sid: "s1", document: "", locator: "", quote: "", medium: "text" }]), [dual, setDual] = useState(false);
  const [laneLabels, setLaneLabels] = useState(["", ""]), [laneConfirmed, setLaneConfirmed] = useState(false), [plan, setPlan] = useState(null);
  const [entities, setEntities] = useState([{ id: "n1", label: "", kind: "person" }]), [relations, setRelations] = useState([]);
  const [steps, setSteps] = useState([{ id: "step1", title: "", note: "", kind: "start", branches: [] }]);
  const [explicitEdges, setExplicitEdges] = useState(false), [edges, setEdges] = useState([]);
  const [result, setResult] = useState(null), [preview, setPreview] = useState(""), [saved, setSaved] = useState([]), [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState(""), [zoom, setZoom] = useState(1);
  const sequence = useRef(0), currentRequest = useRef(""), cancelled = useRef(false), live = useRef(true);
  useEffect(() => {
    live.current = true;
    api("artifacts").then((value) => {
      if (live.current) setSaved(value.items);
    }).catch((error2) => {
      if (live.current) setError(error2.message);
    });
    return () => {
      live.current = false;
    };
  }, []);
  const refresh = async () => {
    const value = await api("artifacts");
    if (live.current) setSaved(value.items);
  };
  const act = async (work) => {
    cancelled.current = false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (error2) {
      if (live.current && !cancelled.current) setError(error2.message);
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const field = (label, value, onChange, extra = {}) => h("label", { className: "jv-field" }, label, h("input", { value, "aria-label": label, onChange: (event) => onChange(event.target.value), ...extra }));
  const area = (label, value, onChange, extra = {}) => h("label", { className: "jv-field" }, label, h("textarea", { value, rows: 3, "aria-label": label, onChange: (event) => onChange(event.target.value), ...extra }));
  const button = (label, onClick, extra = {}) => h("button", { type: "button", disabled: busy, onClick, ...extra }, label);
  const select = (label, value, options, onChange) => h("label", { className: "jv-field" }, label, h("select", { value, "aria-label": label, onChange: (event) => onChange(event.target.value) }, options.map(([id, label2]) => h("option", { key: id, value: id }, label2))));
  const changeItem = (index, key, value) => {
    setItems((previous) => previous.map((row, n) => n === index ? { ...row, [key]: value } : row));
    if (!["title", "note", "src_sids", "factualState"].includes(key)) setPlan(null);
  };
  const changeSource = (index, key, value) => setSources((previous) => previous.map((row, n) => n === index ? { ...row, [key]: value } : row));
  const changeStep = (index, key, value) => setSteps((previous) => previous.map((row, n) => n === index ? { ...row, [key]: value } : row));
  function argumentsFor(planning = false) {
    if (type === "relation_graph") return { title, entities, relations, formats: Object.keys(formats).filter((key) => key !== "trace") };
    if (type === "flowchart") return { title, steps, ...explicitEdges ? { edges } : {}, formats: Object.keys(formats).filter((key) => key !== "trace") };
    const validSources = planning ? sources.filter((row) => row.document.trim() && row.locator.trim() && row.quote.trim()) : sources;
    const ids = new Set(validSources.map((row) => row.sid));
    const rows = items.map(({ kind, ...row }) => ({ ...row, lane: dual ? row.lane : "a", ...planning ? { src_sids: row.src_sids.filter((id) => ids.has(id)) } : {} }));
    return {
      title,
      protocol: "capacity-v1",
      action: planning ? "plan" : "render",
      sources: validSources,
      lanes: dual ? [{ id: "a", label: laneLabels[0], confirmed: laneConfirmed }, { id: "b", label: laneLabels[1], confirmed: laneConfirmed }] : [{ id: "a", label: "\u6750\u6599\u4E8B\u9879", confirmed: true }],
      events: rows.filter((_, index) => items[index].kind === "event"),
      spans: rows.filter((_, index) => items[index].kind === "period"),
      formats: Object.keys(formats)
    };
  }
  async function show(value) {
    setResult(value);
    setPreview("");
    setZoom(1);
    const file = value.files.find((file2) => file2.format === "svg");
    if (file) {
      const content = await api("artifact?encoding=base64&file=" + encodeURIComponent(file.path.split(/[\\/]/).at(-1)));
      if (live.current) setPreview("data:image/svg+xml;base64," + content.contentBase64);
    }
  }
  async function render(planning) {
    cancelled.current = false;
    const requestId = "viz-ui-" + ++sequence.current;
    currentRequest.current = requestId;
    let value;
    try {
      value = await api("render", { type, args: argumentsFor(planning), requestId });
    } finally {
      currentRequest.current = "";
    }
    if (planning) {
      setPlan(value.plan);
      setNotice("\u7248\u9762\u5DF2\u8BA1\u7B97\u3002\u6309\u6BCF\u9879\u5BB9\u91CF\u6458\u5F55\u539F\u6587\uFF0C\u518D\u751F\u6210\u56FE\u4EF6\u3002");
    } else {
      await show(value);
      await refresh();
      setNotice("\u56FE\u4EF6\u548C\u8F93\u5165\u5DF2\u4FDD\u5B58\u5728\u672C\u673A\u3002\u8BF7\u5BF9\u7167\u539F\u6750\u6599\u590D\u6838\u540E\u4F7F\u7528\u3002");
    }
  }
  async function download(file) {
    const content = await api("artifact?encoding=base64&file=" + encodeURIComponent(file.path.split(/[\\/]/).at(-1)));
    const bytes = Uint8Array.from(atob(content.contentBase64), (char) => char.charCodeAt(0)), url = URL.createObjectURL(new Blob([bytes], { type: content.mime }));
    const link = document.createElement("a");
    link.href = url;
    link.download = content.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  }
  async function reopen() {
    const value = await api("artifact?file=" + encodeURIComponent(selected)), input = value.input;
    setType(value.type);
    setTitle(input.title || "");
    setPlan(null);
    if (value.type === "timeline") {
      setSources(input.sources?.length ? input.sources : [{ sid: "s1", document: "", locator: "", quote: "", medium: "text" }]);
      setItems([...(input.spans || []).map((row, n) => ({ ...emptyItem(row.id || "p" + (n + 1)), ...row, kind: "period" })), ...(input.events || []).map((row, n) => ({ ...emptyItem(row.id || "e" + (n + 1)), ...row, kind: "event" }))]);
      setDual(input.lanes?.length === 2);
      setLaneLabels(input.lanes?.map((row) => row.label) || ["", ""]);
      setLaneConfirmed(input.lanes?.every((row) => row.confirmed) || false);
    } else if (value.type === "relation_graph") {
      setEntities(input.entities.map((row) => ({ kind: "other", ...row })));
      setRelations(input.relations || []);
    } else {
      setSteps(input.steps.map((row) => ({ note: "", kind: "process", branches: [], ...row })));
      setExplicitEdges(Array.isArray(input.edges));
      setEdges(input.edges || []);
    }
    await show(value.result);
    setNotice("\u5DF2\u6253\u5F00\u672C\u673A\u4FDD\u5B58\u7684\u56FE\u4EF6\u4E0E\u8F93\u5165\u3002\u4FEE\u6539\u65F6\u95F4\u6216\u7ED3\u6784\u540E\u8BF7\u91CD\u65B0\u8BA1\u7B97\u7248\u9762\u3002");
  }
  return h(
    "main",
    { className: "jv-page" },
    h("header", { className: "jv-header" }, h("div", null, h("h1", null, "\u6848\u4EF6\u53EF\u89C6\u5316"), h("p", null, "\u672C\u673A\u6392\u56FE\u3001\u539F\u6587\u6EAF\u6E90\u3001\u53EF\u7F16\u8F91\u4EA4\u4ED8\u3002")), h("span", null, "\u672C\u673A\u4FDD\u5B58")),
    h("nav", { className: "jv-tabs", "aria-label": "\u56FE\u4EF6\u7C7B\u578B" }, Object.entries(types).map(([key, label]) => button(label, () => {
      setType(key);
      setPlan(null);
      setError("");
    }, { key, "aria-pressed": type === key }))),
    error && h("p", { role: "alert", className: "jv-error" }, error),
    notice && h("p", { role: "status", className: "jv-notice" }, notice),
    saved.length > 0 && h("section", { className: "jv-saved" }, select("\u5DF2\u4FDD\u5B58\u56FE\u4EF6", selected, [["", "\u9009\u62E9\u672C\u673A\u56FE\u4EF6"], ...saved.map((row) => [row.file, row.title])], setSelected), button("\u6253\u5F00\u56FE\u4EF6\u4E0E\u8F93\u5165", () => act(reopen), { disabled: busy || !selected })),
    h(
      "div",
      { className: "jv-columns" },
      h(
        "section",
        { className: "jv-editor" },
        field("\u56FE\u9898", title, setTitle, { maxLength: 80 }),
        type === "timeline" ? h(
          import_react.default.Fragment,
          null,
          h(
            "details",
            { open: true },
            h("summary", null, "1 \xB7 \u539F\u6587\u4E0E\u4F4D\u7F6E"),
            sources.map((source, index) => h(
              "fieldset",
              { key: source.sid },
              h("legend", null, `\u6765\u6E90 ${index + 1}`),
              field(`\u6765\u6E90${index + 1}\u6750\u6599\u540D`, source.document, (value) => changeSource(index, "document", value), { maxLength: 240 }),
              field(`\u6765\u6E90${index + 1}\u9875\u7801\u6216\u4F4D\u7F6E`, source.locator, (value) => changeSource(index, "locator", value), { maxLength: 160 }),
              area(`\u6765\u6E90${index + 1}\u539F\u6587`, source.quote, (value) => changeSource(index, "quote", value), { maxLength: 8e3 }),
              select(`\u6765\u6E90${index + 1}\u4ECB\u8D28`, source.medium, [["text", "\u6587\u5B57\u6750\u6599"], ["image", "\u8BFB\u56FE\u8F6C\u5199\uFF08\u987B\u5BF9\u7167\u539F\u56FE\uFF09"]], (value) => changeSource(index, "medium", value))
            )),
            button("\u6DFB\u52A0\u6765\u6E90\u6750\u6599", () => setSources((previous) => [...previous, { sid: nextId("s", previous, "sid"), document: "", locator: "", quote: "", medium: "text" }]))
          ),
          h("details", null, h("summary", null, "\u8BED\u4E49\u6CF3\u9053"), h("label", { className: "jv-check" }, h("input", { type: "checkbox", checked: dual, onChange: (event) => {
            setDual(event.target.checked);
            setPlan(null);
          } }), " \u4F7F\u7528\u4E24\u4E2A\u5DF2\u6838\u5B9E\u8EAB\u4EFD\u7684\u6CF3\u9053"), dual && h(
            import_react.default.Fragment,
            null,
            field("\u4E0A\u65B9\u6CF3\u9053\u8EAB\u4EFD", laneLabels[0], (value) => {
              setLaneLabels([value, laneLabels[1]]);
              setLaneConfirmed(false);
              setPlan(null);
            }, { maxLength: 20 }),
            field("\u4E0B\u65B9\u6CF3\u9053\u8EAB\u4EFD", laneLabels[1], (value) => {
              setLaneLabels([laneLabels[0], value]);
              setLaneConfirmed(false);
              setPlan(null);
            }, { maxLength: 20 }),
            h("p", null, "\u6CF3\u9053\u8868\u793A\u5DF2\u6838\u5B9E\u7684\u6750\u6599\u4E3B\u4F53\uFF1B\u4E00\u65B9\u8F6C\u8FF0\u7684\u5185\u5BB9\u4ECD\u5C5E\u8BE5\u65B9\u6750\u6599\u3002"),
            h("label", { className: "jv-check" }, h("input", { type: "checkbox", checked: laneConfirmed, onChange: (event) => {
              setLaneConfirmed(event.target.checked);
              setPlan(null);
            } }), " \u5DF2\u6838\u5BF9\u4E24\u4E2A\u8EAB\u4EFD")
          )),
          h("h2", null, "2 \xB7 \u4E8B\u9879\u4E0E\u671F\u95F4"),
          items.map((row, index) => h(
            "fieldset",
            { key: row.id },
            h("legend", null, `\u4E8B\u9879 ${index + 1}`),
            select(`\u4E8B\u9879${index + 1}\u7C7B\u578B`, row.kind, [["event", "\u65F6\u70B9"], ["period", "\u671F\u95F4"]], (value) => changeItem(index, "kind", value)),
            row.kind === "period" ? h(import_react.default.Fragment, null, field(`\u4E8B\u9879${index + 1}\u5F00\u59CB\u65E5\u671F`, row.start || "", (value) => changeItem(index, "start", value), { type: "date" }), field(`\u4E8B\u9879${index + 1}\u7ED3\u675F\u65E5\u671F`, row.end || "", (value) => changeItem(index, "end", value), { type: "date" }), select(`\u4E8B\u9879${index + 1}\u672B\u65E5\u53E3\u5F84`, row.endConvention, [["exclusive", "\u4E0D\u542B\u672B\u65E5"], ["inclusive", "\u542B\u672B\u65E5"]], (value) => changeItem(index, "endConvention", value))) : field(`\u4E8B\u9879${index + 1}\u65E5\u671F\uFF08\u4E0D\u660E\u53EF\u7559\u7A7A\uFF09`, row.date || "", (value) => changeItem(index, "date", value), { type: "date" }),
            dual && select(`\u4E8B\u9879${index + 1}\u5F52\u5C5E`, row.lane || "a", [["a", laneLabels[0] || "\u4E0A\u65B9\u8EAB\u4EFD"], ["b", laneLabels[1] || "\u4E0B\u65B9\u8EAB\u4EFD"]], (value) => changeItem(index, "lane", value)),
            field(`\u4E8B\u9879${index + 1}\u5361\u7247\u6587\u5B57`, row.title || "", (value) => changeItem(index, "title", value), { maxLength: 60 }),
            area(`\u4E8B\u9879${index + 1}\u9644\u6CE8`, row.note || "", (value) => changeItem(index, "note", value), { maxLength: 200 }),
            h("label", { className: "jv-field" }, "\u539F\u6587\u6765\u6E90\uFF08\u53EF\u591A\u9009\uFF09", h("select", { multiple: true, size: Math.min(4, sources.length), value: row.src_sids || [], "aria-label": `\u4E8B\u9879${index + 1}\u539F\u6587\u6765\u6E90`, onChange: (event) => changeItem(index, "src_sids", [...event.target.selectedOptions].map((option) => option.value)) }, sources.map((source, n) => h("option", { key: source.sid, value: source.sid }, source.document || `\u6765\u6E90 ${n + 1}`)))),
            h("label", { className: "jv-check" }, h("input", { type: "checkbox", checked: row.factualState === "occurred", onChange: (event) => changeItem(index, "factualState", event.target.checked ? "occurred" : "unreviewed") }), " \u5DF2\u6838\u5BF9\u4E3A\u53D1\u751F\u7684\u4E8B\u5B9E\uFF0C\u65E5\u671F\u4E0E\u8EAB\u4EFD\u4ECD\u987B\u4EBA\u5DE5\u786E\u8BA4"),
            plan?.capacities.find((value) => value.id === row.id) && h("p", { className: "jv-capacity" }, "\u672C\u8F6E\u5BB9\u91CF\uFF1A\u5361\u7247\u6587\u5B57\u6700\u591A26\u5B57\uFF0C\u9644\u6CE8\u6700\u591A56\u5B57\uFF1B\u53EA\u5220\u51CF\u539F\u6587\uFF0C\u4E0D\u6DFB\u5199\u4E8B\u5B9E\u3002"),
            items.length > 1 && button(`\u79FB\u9664\u4E8B\u9879 ${index + 1}`, () => {
              setItems(items.filter((_, n) => n !== index));
              setPlan(null);
            })
          )),
          button("\u6DFB\u52A0\u4E8B\u9879", () => {
            setItems((previous) => [...previous, emptyItem(nextId("e", previous))]);
            setPlan(null);
          }, { disabled: busy || items.length >= 100 }),
          button("\u5148\u8BA1\u7B97\u7248\u9762\u4E0E\u5BB9\u91CF", () => act(() => render(true))),
          plan && h("p", { className: "jv-capacity" }, `\u5DF2\u6309\u6570\u636E\u9009\u62E9${{ dated: "\u65E5\u671F\u6BD4\u4F8B\u8F74", numbered: "\u7B49\u8DDD\u7F16\u53F7\u8F74", periods: "\u65E5\u671F\u6BD4\u4F8B\u671F\u95F4\u56FE" }[plan.mode]}\u3002\u5171${plan.capacities.length}\u9879\uFF1B\u4E0D\u4F1A\u8865\u9020\u7F3A\u5931\u65E5\u671F\u3002`)
        ) : type === "relation_graph" ? h(
          import_react.default.Fragment,
          null,
          h("h2", null, "\u5B9E\u4F53"),
          entities.map((row, index) => h(
            "fieldset",
            { key: row.id },
            h("legend", null, `\u5B9E\u4F53 ${index + 1}`),
            field(`\u5B9E\u4F53${index + 1}\u540D\u79F0`, row.label, (value) => setEntities(entities.map((item, n) => n === index ? { ...item, label: value } : item)), { maxLength: 40 }),
            select(`\u5B9E\u4F53${index + 1}\u7C7B\u578B`, row.kind, [["person", "\u5F53\u4E8B\u4EBA"], ["org", "\u673A\u6784"], ["property", "\u8D22\u4EA7"], ["event", "\u4E8B\u4EF6"], ["place", "\u573A\u6240"], ["other", "\u5176\u4ED6"]], (value) => setEntities(entities.map((item, n) => n === index ? { ...item, kind: value } : item)))
          )),
          button("\u6DFB\u52A0\u5B9E\u4F53", () => setEntities([...entities, { id: nextId("n", entities), label: "", kind: "other" }])),
          h("h2", null, "\u5173\u7CFB"),
          relations.map((row, index) => h(
            "fieldset",
            { key: index },
            select(`\u5173\u7CFB${index + 1}\u8D77\u70B9`, row.source, entities.map((item) => [item.id, item.label || item.id]), (value) => setRelations(relations.map((item, n) => n === index ? { ...item, source: value } : item))),
            select(`\u5173\u7CFB${index + 1}\u7EC8\u70B9`, row.target, entities.map((item) => [item.id, item.label || item.id]), (value) => setRelations(relations.map((item, n) => n === index ? { ...item, target: value } : item))),
            field(`\u5173\u7CFB${index + 1}\u8BF4\u660E`, row.label, (value) => setRelations(relations.map((item, n) => n === index ? { ...item, label: value } : item)), { maxLength: 40 }),
            button(`\u79FB\u9664\u5173\u7CFB ${index + 1}`, () => setRelations(relations.filter((_, n) => n !== index)))
          )),
          button("\u6DFB\u52A0\u5173\u7CFB", () => setRelations([...relations, { source: entities[0].id, target: entities[1]?.id || "", label: "" }]), { disabled: busy || entities.length < 2 })
        ) : h(
          import_react.default.Fragment,
          null,
          h("label", { className: "jv-check" }, h("input", { type: "checkbox", checked: explicitEdges, "aria-label": "\u660E\u786E\u8FDE\u63A5\u6D41\u7A0B\u6B65\u9AA4", onChange: (event) => {
            setExplicitEdges(event.target.checked);
            if (event.target.checked && !edges.length) setEdges(steps.slice(1).map((row, i) => ({ source: steps[i].id, target: row.id, label: "" })));
          } }), " \u660E\u786E\u8FDE\u63A5\u6B65\u9AA4\uFF1A\u5206\u53C9\u3001\u6C47\u5408\u4E0E\u8FD4\u56DE"),
          h("p", { className: "jv-muted" }, explicitEdges ? "\u53EA\u7ED8\u5236\u4E0B\u65B9\u767B\u8BB0\u7684\u8FDE\u63A5\uFF0C\u652F\u6301\u56DE\u5230\u524D\u4E00\u6B65\u6216\u672C\u6B65\u91CD\u8BD5\uFF1B\u4E0D\u81EA\u52A8\u589E\u52A0\u6570\u7EC4\u4E3B\u94FE\u3002\u547D\u540D\u4FA7\u652F\u4ECD\u662F\u7EC8\u70B9\u3002" : "\u6309\u6B65\u9AA4\u987A\u5E8F\u7ED8\u5236\u4E3B\u94FE\uFF0C\u5206\u652F\u662F\u547D\u540D\u7EC8\u70B9\u3002\u9700\u8981\u56DE\u63A5\u6216\u5E76\u884C\u6C47\u5408\u65F6\u5F00\u542F\u660E\u786E\u8FDE\u63A5\u3002"),
          h("h2", null, "\u6D41\u7A0B\u6B65\u9AA4"),
          steps.map((row, index) => h(
            "fieldset",
            { key: row.id },
            h("legend", null, `\u6B65\u9AA4 ${index + 1}`),
            select(`\u6B65\u9AA4${index + 1}\u7C7B\u578B`, row.kind, [["start", "\u8D77\u70B9"], ["process", "\u8FC7\u7A0B"], ["decision", "\u5224\u65AD"], ["end", "\u7EC8\u70B9"]], (value) => changeStep(index, "kind", value)),
            field(`\u6B65\u9AA4${index + 1}\u6807\u9898`, row.title, (value) => changeStep(index, "title", value), { maxLength: 60 }),
            area(`\u6B65\u9AA4${index + 1}\u9644\u6CE8`, row.note, (value) => changeStep(index, "note", value), { maxLength: 200 }),
            row.branches.map((branch, n) => h("div", { key: n, className: "jv-branch" }, field(`\u6B65\u9AA4${index + 1}\u5206\u652F${n + 1}\u6761\u4EF6`, branch.label, (value) => changeStep(index, "branches", row.branches.map((item, k) => k === n ? { ...item, label: value } : item)), { maxLength: 20 }), field(`\u6B65\u9AA4${index + 1}\u5206\u652F${n + 1}\u4E8B\u9879`, branch.title, (value) => changeStep(index, "branches", row.branches.map((item, k) => k === n ? { ...item, title: value } : item)), { maxLength: 60 }), button(`\u79FB\u9664\u5206\u652F ${n + 1}`, () => changeStep(index, "branches", row.branches.filter((_, k) => k !== n))))),
            button("\u6DFB\u52A0\u672C\u6B65\u5206\u652F", () => changeStep(index, "branches", [...row.branches, { label: "", title: "", note: "" }]), { disabled: busy || row.branches.length >= 4 }),
            steps.length > 1 && button(`\u79FB\u9664\u6B65\u9AA4 ${index + 1}`, () => {
              if (edges.some((edge) => edge.source === row.id || edge.target === row.id) && !confirm("\u79FB\u9664\u6B64\u6B65\u9AA4\u53CA\u5176\u5DF2\u767B\u8BB0\u8FDE\u63A5\uFF1F")) return;
              setSteps(steps.filter((_, n) => n !== index));
              setEdges(edges.filter((edge) => edge.source !== row.id && edge.target !== row.id));
            })
          )),
          button("\u6DFB\u52A0\u6B65\u9AA4", () => setSteps([...steps, { id: nextId("step", steps), title: "", note: "", kind: "process", branches: [] }]), { disabled: busy || steps.length >= 60 }),
          explicitEdges && h("section", { "aria-label": "\u6D41\u7A0B\u8FDE\u63A5" }, h("h2", null, "\u660E\u786E\u8FDE\u63A5"), edges.map((row, index) => h(
            "fieldset",
            { key: index },
            h("legend", null, `\u8FDE\u63A5 ${index + 1}`),
            select(`\u8FDE\u63A5${index + 1}\u8D77\u70B9`, row.source, steps.map((step) => [step.id, step.title || step.id]), (value) => setEdges(edges.map((edge, n) => n === index ? { ...edge, source: value } : edge))),
            select(`\u8FDE\u63A5${index + 1}\u7EC8\u70B9`, row.target, steps.map((step) => [step.id, step.title || step.id]), (value) => setEdges(edges.map((edge, n) => n === index ? { ...edge, target: value } : edge))),
            field(`\u8FDE\u63A5${index + 1}\u8BF4\u660E`, row.label, (value) => setEdges(edges.map((edge, n) => n === index ? { ...edge, label: value } : edge)), { maxLength: 40 }),
            button(`\u79FB\u9664\u8FDE\u63A5 ${index + 1}`, () => setEdges(edges.filter((_, n) => n !== index)))
          )), button("\u6DFB\u52A0\u6D41\u7A0B\u8FDE\u63A5", () => setEdges([...edges, { source: steps[0].id, target: steps[1]?.id || steps[0].id, label: "" }]), { disabled: busy || edges.length >= 200 }))
        ),
        h("div", { className: "jv-actions" }, button(busy ? "\u6B63\u5728\u672C\u673A\u751F\u6210\u2026" : "\u751F\u6210\u672C\u673A\u56FE\u4EF6", () => act(() => render(false)), { className: "jv-primary", disabled: busy || type === "timeline" && !plan }), busy && currentRequest.current && button("\u53D6\u6D88\u751F\u6210", async () => {
          try {
            const value = await api("cancel", { requestId: currentRequest.current });
            if (value.cancelled) {
              cancelled.current = true;
              setNotice("\u5DF2\u53D6\u6D88\uFF0C\u81EA\u6709\u5BFC\u51FA\u8FDB\u7A0B\u5DF2\u7ED3\u675F\u3002");
            }
          } catch (error2) {
            setError(error2.message);
          }
        }, { disabled: false })),
        h("p", { className: "jv-muted" }, "\u6240\u6709\u8F93\u5165\u3001\u6765\u6E90\u4E0E\u56FE\u4EF6\u7559\u5728\u672C\u673A\u3002\u56FE\u5F62\u4E0D\u8BA4\u8BC1\u4E8B\u5B9E\uFF0C\u4E0D\u4EE3\u66FF\u6CD5\u5F8B\u5224\u65AD\u3002")
      ),
      h("section", { className: "jv-preview" }, h("h2", null, "\u9884\u89C8\u4E0E\u4EA4\u4ED8"), preview ? h(
        import_react.default.Fragment,
        null,
        h("p", { className: "jv-muted" }, `\u5F53\u524D\u56FE\u4EF6\uFF1A${result.title}\u3002\u8F93\u5165\u53D8\u52A8\u540E\u8BF7\u91CD\u65B0\u751F\u6210\uFF1B\u4E0B\u8F7D\u5BF9\u5E94\u8FD9\u91CC\u663E\u793A\u7684\u7248\u672C\u3002`),
        h("div", { className: "jv-actions" }, button("\u7F29\u5C0F\u9884\u89C8", () => setZoom(Math.max(0.25, zoom / 1.25))), button("\u653E\u5927\u9884\u89C8", () => setZoom(Math.min(4, zoom * 1.25))), button("\u9002\u5408\u5BBD\u5EA6", () => setZoom(1))),
        h("div", { className: "jv-canvas" }, h("img", { src: preview, alt: result.title + " \u672C\u673A\u56FE\u4EF6\u9884\u89C8", style: { width: zoom * 100 + "%", maxWidth: "none" } })),
        result.warnings?.map((warning) => h("p", { key: warning, role: "note", className: "jv-muted" }, warning)),
        h("div", { className: "jv-downloads" }, result.files.map((file) => button("\u4E0B\u8F7D " + formats[file.format], () => act(() => download(file)), { key: file.format })))
      ) : h("p", { className: "jv-empty" }, "\u8F93\u5165\u7ED3\u6784\u4E0E\u6765\u6E90\u540E\u751F\u6210\u56FE\u4EF6\u3002\u65F6\u95F4\u7EBF\u5148\u7B97\u7248\u9762\uFF0C\u518D\u6309\u5BB9\u91CF\u6458\u5F55\uFF1B\u8FD9\u91CC\u4F1A\u663E\u793A\u5B9E\u9645\u672C\u673A\u4EA7\u7269\u3002"))
    )
  );
}
var css = `.jv-page{padding:28px;max-width:1600px;margin:auto;color:var(--ds-text);font:inherit}.jv-page h1{font-size:24px;font-weight:600}.jv-page h2{font-size:17px;font-weight:600;margin:20px 0 12px}.jv-page p{line-height:1.6;font-size:13px}.jv-header{display:flex;justify-content:space-between;align-items:start;margin-bottom:24px}.jv-header p,.jv-header>span,.jv-muted{color:var(--ds-text-muted)}.jv-tabs,.jv-actions,.jv-downloads{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.jv-tabs{border-bottom:1px solid var(--ds-border);padding-bottom:12px}.jv-page button{font:inherit;font-size:13px;min-height:34px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:6px;color:var(--ds-text);background:var(--ds-surface-card);cursor:pointer}.jv-page button:disabled{opacity:.45;cursor:default}.jv-page button[aria-pressed=true],.jv-primary{background:var(--ds-accent)!important;color:var(--ds-accent-foreground)!important}.jv-page :focus-visible{outline:2px solid var(--ds-text);outline-offset:2px}.jv-columns{display:grid;grid-template-columns:minmax(320px,440px) minmax(0,1fr);gap:32px}.jv-field{display:flex;flex-direction:column;gap:6px;margin:12px 0;font-size:13px}.jv-field input,.jv-field select,.jv-field textarea{width:100%;box-sizing:border-box;font:inherit;line-height:1.5;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;padding:8px 10px}.jv-field textarea{resize:vertical}.jv-page fieldset{min-width:0;border:1px solid var(--ds-border);border-radius:8px;padding:12px 16px;margin:16px 0}.jv-page legend{font-size:13px;font-weight:600;padding:0 4px}.jv-page summary{cursor:pointer;font-size:14px;margin-top:20px}.jv-check{font-size:13px;display:flex;gap:8px;align-items:start;margin:12px 0}.jv-check input{margin-top:3px}.jv-saved{display:flex;gap:12px;align-items:end;border-bottom:1px solid var(--ds-border);padding-bottom:16px;margin-bottom:20px}.jv-saved .jv-field{margin:0;flex:1;max-width:420px}.jv-canvas{overflow:auto;max-height:75vh;background:var(--ds-surface-subtle);border:1px solid var(--ds-border);padding:12px}.jv-canvas img{display:block;height:auto}.jv-capacity{background:var(--ds-surface-subtle);padding:10px;border-radius:6px;color:var(--ds-text-muted)}.jv-error,.jv-notice{padding:12px 16px;background:var(--ds-surface-subtle);border-left:3px solid var(--ds-danger);margin:12px 0}.jv-notice{border-color:var(--ds-text)}.jv-empty{padding:40px 24px;border:1px dashed var(--ds-border);color:var(--ds-text-muted)}.jv-preview,.jv-editor{min-width:0}.jv-branch{padding-left:16px;border-left:2px solid var(--ds-border)}@media(max-width:950px){.jv-columns{grid-template-columns:1fr}.jv-page{padding:20px}.jv-header{gap:16px}.jv-saved{align-items:stretch;flex-direction:column}.jv-canvas{max-height:65vh}}`;
var client_source_default = { name: "juscite-viz-client", inject: ["slots"], apply(ctx) {
  ctx.effect(() => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  }, void 0, "application");
  ctx.slots.register({ name: "sidebar.pages", key: "case-visualization", id: "case-visualization", scope: "application", category: "cases", label: "\u6848\u4EF6\u53EF\u89C6\u5316", order: 60 }, () => h(VizPage));
} };

const __plugin=module.exports.default??module.exports;return __plugin;}});
