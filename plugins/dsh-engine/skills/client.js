window.__ModuleLoader__.load({id:"@juscite/dsh-skills/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/skills/client-source.js
var client_source_exports = {};
__export(client_source_exports, {
  default: () => client_source_default
});
module.exports = __toCommonJS(client_source_exports);
var import_react = __toESM(require("react"), 1);
var h = import_react.default.createElement;
var { useEffect, useState } = import_react.default;
async function api(path, body) {
  const reply = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-skills-catalog/" + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(reply.body);
  if (!reply.ok) throw new Error(value.message || value.error?.message || "\u6280\u80FD\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
async function skillsApi(path, body) {
  const reply = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-skills/" + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(reply.body);
  if (!reply.ok) throw new Error(value.error || value.message || "\u6280\u80FD\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
function downloadZip(skillName, base64) {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = skillName + ".zip";
  link.click();
  URL.revokeObjectURL(url);
}
function formatBytes(sizeBytes) {
  if (sizeBytes >= 1024 * 1024) return (sizeBytes / 1024 / 1024).toFixed(1) + " MB";
  if (sizeBytes >= 1024) return (sizeBytes / 1024).toFixed(1) + " KB";
  return sizeBytes + " B";
}
async function downloadMaterialBytes(skillName, material) {
  const value = await skillsApi("materials/download?skill=" + encodeURIComponent(skillName) + "&id=" + encodeURIComponent(material.id) + "&format=base64");
  const bytes = Uint8Array.from(atob(value.dataBase64), (character) => character.charCodeAt(0));
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (digest !== value.material.sha256) throw new Error("\u4E0B\u8F7D\u5B57\u8282\u4E0E\u6258\u7BA1\u526F\u672C sha256 \u4E0D\u4E00\u81F4\uFF0C\u5DF2\u4E2D\u6B62\u4EA4\u4ED8");
  return { bytes, name: value.material.name };
}
function SkillMaterials({ skillName }) {
  const [materials, setMaterials] = useState(null), [message, setMessage] = useState(""), [previewText, setPreviewText] = useState(null), [previewName, setPreviewName] = useState(""), [previewError, setPreviewError] = useState("");
  const load = async () => {
    const value = await skillsApi("materials?skill=" + encodeURIComponent(skillName));
    setMaterials(value.materials || []);
  };
  useEffect(() => {
    let alive = true;
    load().catch((error) => {
      if (alive) setMessage(error.message);
    });
    return () => {
      alive = false;
    };
  }, []);
  const upload = async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    setMessage("\u6B63\u5728\u4E0A\u4F20 " + file.name + "\u2026");
    try {
      const buffer = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < buffer.length; offset += 32768) binary += String.fromCharCode(...buffer.subarray(offset, offset + 32768));
      await skillsApi("materials", { skill: skillName, name: file.name, dataBase64: btoa(binary) });
      setMessage("");
      await load();
    } catch (error) {
      setMessage(error.message);
    }
  };
  const preview = async (material) => {
    setPreviewError("");
    setPreviewText(null);
    setPreviewName(material.name);
    try {
      const { bytes } = await downloadMaterialBytes(skillName, material);
      try {
        setPreviewText(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, 4096)).slice(0, 2e3));
      } catch {
        setPreviewError("\u4E8C\u8FDB\u5236\u539F\u4EF6\u4E0D\u63D0\u4F9B\u6587\u672C\u9884\u89C8\uFF0C\u8BF7\u4E0B\u8F7D\u539F\u4EF6\u6821\u5BF9\u539F\u59CB\u5B57\u8282");
      }
    } catch (error) {
      setPreviewError(error.message);
    }
  };
  const download = async (material) => {
    try {
      const { bytes, name } = await downloadMaterialBytes(skillName, material);
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setPreviewError(material.name + "\uFF1A" + error.message);
    }
  };
  const remove = async (material) => {
    if (!window.confirm("\u79FB\u9664\u6258\u7BA1\u6750\u6599\u300C" + material.name + "\u300D\uFF1F\u5C06\u540C\u65F6\u6E05\u9664\u5176\u884D\u751F\u9644\u4EF6\u7F13\u5B58\uFF08" + (material.derivedCount || 0) + " \u4EF6\uFF09\u3002")) return;
    if (!window.confirm("\u518D\u6B21\u786E\u8BA4\u79FB\u9664\uFF1F\u6258\u7BA1\u526F\u672C\u5220\u9664\u540E\u4E0D\u53EF\u6062\u590D\uFF1B\u4F60\u7684\u539F\u8F93\u5165\u6587\u4EF6\u4E0D\u53D7\u5F71\u54CD\u3002")) return;
    try {
      await skillsApi("materials/remove", { skill: skillName, id: material.id });
      if (previewName === material.name) {
        setPreviewText(null);
        setPreviewName("");
      }
      await load();
    } catch (error) {
      setMessage(error.message);
    }
  };
  return h(
    "div",
    { "data-skill-materials": skillName, style: { margin: "12px 0 4px", padding: 12, border: "1px solid var(--ds-border)", borderRadius: 6, background: "var(--ds-surface-subtle)" } },
    h("p", { style: { fontSize: 12, color: "var(--ds-text-muted)", margin: "0 0 8px" } }, "\u79C1\u6709\u6750\u6599\u6309\u6280\u80FD\u6258\u7BA1\u5728\u6570\u636E\u76EE\u5F55\uFF08skills-materials\uFF09\uFF0C\u4E0E\u6280\u80FD\u5305\u8D44\u6E90\u5206\u5E93\u5B58\u653E\u3001\u5206\u6E05\u5355\uFF1B\u4E0D\u8FDB\u5165\u6A21\u578B\u6307\u4EE4\u3001\u8D44\u6E90\u68C0\u7D22\u6216\u9ED8\u8BA4\u4E0A\u4E0B\u6587\u3002\u4E0A\u4F20\u4F1A\u590D\u5236\u4E3A\u6258\u7BA1\u526F\u672C\uFF0C\u4F60\u7684\u539F\u6587\u4EF6\u4E0D\u52A8\u3002"),
    materials === null && h("p", { role: "status", style: { fontSize: 12 } }, "\u6B63\u5728\u8BFB\u53D6\u6258\u7BA1\u6750\u6599\u2026"),
    materials !== null && materials.length === 0 && h("p", { style: { fontSize: 12, color: "var(--ds-text-muted)" } }, "\u8BE5\u6280\u80FD\u8FD8\u6CA1\u6709\u6258\u7BA1\u6750\u6599\u3002"),
    materials !== null && materials.map((material) => h(
      "div",
      { key: material.id, style: { display: "flex", gap: 8, alignItems: "center", padding: "4px 0", flexWrap: "wrap" } },
      h("span", { style: { fontSize: 13, overflowWrap: "anywhere" } }, material.name),
      h("span", { style: { fontSize: 11, color: "var(--ds-text-muted)" } }, formatBytes(material.sizeBytes) + " \xB7 " + material.createdAt + (material.derivedCount > 0 ? " \xB7 \u884D\u751F " + material.derivedCount + " \u4EF6" : "")),
      h("button", { type: "button", style: control, onClick: () => preview(material) }, "\u9884\u89C8"),
      h("button", { type: "button", style: control, onClick: () => download(material) }, "\u4E0B\u8F7D\u539F\u4EF6"),
      h("button", { type: "button", style: control, onClick: () => remove(material) }, "\u79FB\u9664")
    )),
    h("label", { style: { display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13, marginTop: 8 } }, "\u4E0A\u4F20\u6258\u7BA1\u526F\u672C", h("input", { type: "file", "aria-label": "\u4E0A\u4F20\u6258\u7BA1\u526F\u672C", onChange: upload })),
    message && h("p", { role: "alert", style: { fontSize: 12 } }, message),
    previewName && (previewError ? h("p", { role: "alert", style: { fontSize: 12 } }, previewName + "\uFF1A" + previewError) : previewText !== null && h("pre", { style: { fontSize: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "var(--ds-surface-card)", padding: 8, marginTop: 8 } }, previewName + " \u9884\u89C8\uFF08\u524D 2000 \u5B57\u7B26\uFF09\uFF1A\n" + previewText))
  );
}
function SkillsPanel() {
  const [data, setData] = useState(null), [installed, setInstalled] = useState(null), [query, setQuery] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [showHidden, setShowHidden] = useState(false), [mode, setMode] = useState("on"), [materialsOpen, setMaterialsOpen] = useState(null);
  const load = async () => {
    const [list, state] = await Promise.all([api("list"), skillsApi("state")]);
    setData(list);
    setInstalled(state);
  };
  useEffect(() => {
    let alive = true;
    load().catch((error2) => {
      if (alive) setError(error2.message);
    });
    return () => {
      alive = false;
    };
  }, []);
  const act = async (work) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
    } catch (error2) {
      setError(error2.message);
    } finally {
      setBusy(false);
    }
  };
  const installOf = (skill) => (installed?.skills || []).find((entry) => entry.name === skill.name || entry.name === skill.id);
  const skills = (data?.skills || []).filter((skill) => [skill.name, skill.id, skill.description].some((value) => String(value || "").toLowerCase().includes(query.toLowerCase()))).filter((skill) => showHidden || skill.hidden !== true);
  return h(
    "section",
    { "data-skills-panel": "", style: { font: "inherit", color: "var(--ds-text)", maxWidth: 960, margin: "auto", padding: 24 } },
    h(
      "div",
      { style: { display: "flex", justifyContent: "space-between", gap: 16, alignItems: "center" } },
      h("div", null, h("h2", { style: { fontSize: 18, margin: "0 0 8px" } }, "\u672C\u673A\u6280\u80FD"), h("p", { style: { fontSize: 13, color: "var(--ds-text-muted)", margin: 0 } }, "\u542F\u505C\u6CBF\u540C\u4E00\u6280\u80FD\u76EE\u5F55\u751F\u6548\u3002\u5173\u95ED\u540E\u4E0D\u4F1A\u81EA\u52A8\u6CE8\u5165\uFF0C\u4E5F\u4E0D\u80FD\u7531\u52A0\u8F7D\u5DE5\u5177\u91CD\u65B0\u542F\u7528\u3002")),
      h(
        "div",
        { style: { display: "flex", gap: 8, alignItems: "center", flexShrink: 0 } },
        h(
          "label",
          { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 13 } },
          "\u6CE8\u5165\u6A21\u5F0F",
          h(
            "select",
            { "aria-label": "\u6CE8\u5165\u6A21\u5F0F", value: mode, disabled: busy, onChange: (event) => {
              const next = event.target.value;
              setMode(next);
              act(() => api("activation", { mode: next }));
            }, style: control },
            h("option", { value: "on" }, "on"),
            h("option", { value: "dry" }, "dry"),
            h("option", { value: "off" }, "off")
          )
        ),
        h("label", { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 13 } }, h("input", { type: "checkbox", "aria-label": "\u67E5\u770B\u9690\u85CF", disabled: busy, checked: showHidden, onChange: (event) => setShowHidden(event.target.checked) }), "\u67E5\u770B\u9690\u85CF"),
        h("button", { type: "button", disabled: busy, onClick: () => act(() => api("refresh", {})), style: control }, "\u5237\u65B0\u6280\u80FD")
      )
    ),
    error && h("p", { role: "alert", style: { background: "var(--ds-surface-subtle)", padding: 12 } }, error),
    h("label", { style: { display: "block", margin: "20px 0 8px", fontSize: 13 } }, "\u641C\u7D22\u6280\u80FD", h("input", { "aria-label": "\u641C\u7D22\u6280\u80FD", value: query, onChange: (event) => setQuery(event.target.value), style: { ...control, width: "100%", boxSizing: "border-box", marginTop: 8 } })),
    // A0943：外部候选只作参考，安装一律走本机导入。
    h("p", { style: { fontSize: 12, color: "var(--ds-text-muted)", margin: "0 0 16px" } }, "\u5916\u90E8\u5019\u9009\u6280\u80FD\u53EA\u4F5C\u53C2\u8003\uFF0C\u5B89\u88C5\u4E00\u5F8B\u8D70\u672C\u673A\u5BFC\u5165\u3002"),
    data ? h("p", { style: { fontSize: 12, color: "var(--ds-text-muted)" } }, `\u5171 ${data.skills.length} \u9879\uFF0C\u5DF2\u542F\u7528 ${data.skills.filter((skill) => skill.enabled !== false).length} \u9879`) : !error && h("p", { role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u672C\u673A\u6280\u80FD\u2026"),
    data && !skills.length && h("p", { style: { padding: "24px 0", color: "var(--ds-text-muted)" } }, data.skills.length ? "\u6CA1\u6709\u5339\u914D\u7684\u6280\u80FD\u3002" : "\u5C1A\u672A\u53D1\u73B0\u6280\u80FD\u3002\u6280\u80FD\u5305\u7684\u5B89\u88C5\u4E0E\u5BFC\u5165\u4F7F\u7528\u73B0\u6709\u63D2\u4EF6\u7BA1\u7406\u5165\u53E3\u3002"),
    skills.map((skill) => {
      const own = installOf(skill);
      const hints = own?.riskHints;
      return h(
        "div",
        { key: skill.id },
        h(
          "div",
          { style: { borderTop: "1px solid var(--ds-border)", padding: "16px 0", display: "flex", gap: 20, alignItems: "start", justifyContent: "space-between" } },
          h(
            "div",
            { style: { minWidth: 0 } },
            h("strong", { style: { fontSize: 14 } }, skill.name),
            skill.hidden === true && h("span", { style: { marginLeft: 8, fontSize: 11, color: "var(--ds-text-muted)", background: "var(--ds-surface-subtle)", padding: "2px 8px", borderRadius: 4 } }, "\u5DF2\u9690\u85CF"),
            h("p", { style: { fontSize: 13, lineHeight: 1.7, color: "var(--ds-text-muted)", margin: "6px 0", overflowWrap: "anywhere" } }, skill.description || "\u6B64\u6280\u80FD\u672A\u63D0\u4F9B\u8BF4\u660E\u3002"),
            h("span", { style: { fontSize: 11, color: "var(--ds-text-muted)" } }, skill.id),
            own && h(
              "div",
              { style: { display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" } },
              h("button", { type: "button", disabled: busy, style: control, onClick: () => {
                const title = window.prompt("\u65B0\u6807\u9898", own.title || skill.name);
                if (title && title.trim()) act(() => skillsApi("rename", { name: own.name, title: title.trim() }));
              } }, "\u91CD\u547D\u540D"),
              h("button", { type: "button", disabled: busy, style: control, onClick: () => act(async () => {
                const value = await skillsApi("export", { name: own.name });
                downloadZip(own.name, value.zip);
              }) }, "\u5BFC\u51FA ZIP"),
              h("button", { type: "button", "aria-label": "\u6750\u6599" + skill.name, style: control, onClick: () => setMaterialsOpen(materialsOpen === skill.id ? null : skill.id) }, materialsOpen === skill.id ? "\u6536\u8D77\u6750\u6599" : "\u6750\u6599"),
              own.scripts && h(
                "label",
                { style: { display: "flex", gap: 6, alignItems: "center", fontSize: 13 } },
                h("input", { type: "checkbox", "aria-label": "\u811A\u672C\u6388\u6743" + skill.name, disabled: busy, checked: own.scriptsAuthorized === true, onChange: (event) => act(() => skillsApi("authorize", { name: own.name, scriptsAuthorized: event.target.checked })) }),
                "\u811A\u672C\u6388\u6743"
              ),
              hints && h("span", { style: { fontSize: 11, color: "var(--ds-text-muted)" } }, `hooks ${hints.hooks} \xB7 \u811A\u672C ${own.scripts?.count ?? 0} \xB7 \u5916\u94FE ${hints.externalUrls}`)
            )
          ),
          h(
            "label",
            { style: { display: "flex", gap: 8, alignItems: "center", flexShrink: 0, fontSize: 13 } },
            own && h("label", { style: { display: "flex", gap: 4, alignItems: "center", marginRight: 8 } }, h("input", { type: "checkbox", "aria-label": "\u9690\u85CF" + skill.name, disabled: busy, checked: skill.hidden === true, onChange: (event) => act(() => skillsApi("hidden", { name: own.name, hidden: event.target.checked })) }), "\u9690\u85CF"),
            h("input", { type: "checkbox", "aria-label": "\u542F\u7528" + skill.name, disabled: busy, checked: skill.enabled !== false, onChange: (event) => act(() => api("activation", { id: skill.id, enabled: event.target.checked })) }),
            skill.enabled === false ? "\u5DF2\u5173\u95ED" : "\u5DF2\u542F\u7528"
          )
        ),
        own && materialsOpen === skill.id && h(SkillMaterials, { skillName: own.name })
      );
    }),
    data?.validationErrors?.length > 0 && h("p", { role: "note", style: { fontSize: 12, color: "var(--ds-text-muted)" } }, `${data.validationErrors.length} \u9879\u6280\u80FD\u672A\u901A\u8FC7\u539F\u76EE\u5F55\u6821\u9A8C\uFF0C\u672A\u4F5C\u4E3A\u53EF\u7528\u6280\u80FD\u5217\u51FA\u3002`)
  );
}
var control = { font: "inherit", fontSize: 13, padding: "8px 12px", border: "1px solid var(--ds-border)", borderRadius: 6, background: "var(--ds-surface-card)", color: "var(--ds-text)" };
async function docsApi(path, body) {
  const reply = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-docs/" + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(reply.body);
  if (!reply.ok) throw new Error(value.error || value.message || "\u6587\u4E66\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
function QuickActionsPanel({ onAskAgent } = {}) {
  const [actions, setActions] = useState(null), [skills, setSkills] = useState(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [newSkill, setNewSkill] = useState(""), [newTitle, setNewTitle] = useState(""), [newPrompt, setNewPrompt] = useState(""), [newNeedsMaterial, setNewNeedsMaterial] = useState(false);
  const [picking, setPicking] = useState(null), [docQuery, setDocQuery] = useState(""), [docs, setDocs] = useState(null);
  const load = async () => {
    const [list, catalogList] = await Promise.all([skillsApi("quick-actions?surface=app"), api("list")]);
    setActions(list.actions || []);
    setSkills((catalogList.skills || []).filter((skill) => skill.enabled !== false));
  };
  useEffect(() => {
    let alive = true;
    load().catch((error2) => {
      if (alive) setError(error2.message);
    });
    return () => {
      alive = false;
    };
  }, []);
  const act = async (work) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
    } catch (error2) {
      setError(error2.message);
    } finally {
      setBusy(false);
    }
  };
  const create = () => act(async () => {
    if (!newSkill) throw new Error("\u8BF7\u9009\u62E9\u8981\u7ED1\u5B9A\u7684\u6280\u80FD");
    await skillsApi("quick-actions", { skillId: newSkill, ...newTitle.trim() ? { title: newTitle.trim() } : {}, prompt: newPrompt, needsMaterial: newNeedsMaterial, order: (actions || []).length });
    setNewTitle("");
    setNewPrompt("");
    setNewNeedsMaterial(false);
  });
  const patch = (id, fields) => act(() => skillsApi("quick-actions/update", { id, ...fields }));
  const move = (action, direction) => act(async () => {
    const at = actions.findIndex((item) => item.id === action.id);
    const neighbor = actions[at + direction];
    if (!neighbor) return;
    await skillsApi("quick-actions/update", { id: action.id, order: neighbor.order });
    await skillsApi("quick-actions/update", { id: neighbor.id, order: action.order });
  });
  const rename = (action) => {
    const title = window.prompt("\u65B0\u540D\u79F0", action.title);
    if (title && title.trim()) patch(action.id, { title: title.trim() });
  };
  const run = async (action) => {
    if (!onAskAgent) throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u5BF9\u8BDD");
    if (!action.needsMaterial) {
      await onAskAgent("@" + action.skillId + " " + action.prompt);
      return;
    }
    setDocQuery("");
    setDocs(null);
    setPicking(action);
  };
  const searchDocs = async () => {
    const value = await docsApi("documents?query=" + encodeURIComponent(docQuery));
    setDocs(value.documents || []);
  };
  const launchWith = async (doc) => {
    const action = picking;
    if (!action || !onAskAgent) return;
    setPicking(null);
    await onAskAgent("@" + action.skillId + " \u5904\u7406\u6587\u6863 " + doc.title + "\uFF08document_id=" + doc.id + "\uFF0Crevision=" + doc.revision + "\uFF09\n" + action.prompt);
  };
  return h(
    "section",
    { "data-quick-actions-panel": "", style: { font: "inherit", color: "var(--ds-text)", maxWidth: 960, margin: "auto", padding: 24 } },
    h("h2", { style: { fontSize: 18, margin: "0 0 8px" } }, "\u5FEB\u6377\u52A8\u4F5C"),
    h("p", { style: { fontSize: 13, color: "var(--ds-text-muted)", margin: "0 0 16px" } }, "\u4E00\u952E\u542F\u52A8\u5DF2\u88C5\u6280\u80FD\u3002\u7ED1\u5B9A\u7684\u6280\u80FD\u5378\u8F7D\u6216\u505C\u7528\u540E\u52A8\u4F5C\u81EA\u52A8\u9690\u85CF\uFF1B\u505C\u7528\u7684\u52A8\u4F5C\u4E0D\u6D88\u5931\uFF0C\u53EF\u518D\u542F\u7528\u3002"),
    error && h("p", { role: "alert", style: { background: "var(--ds-surface-subtle)", padding: 12 } }, error),
    h(
      "div",
      { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "0 0 16px" } },
      h(
        "select",
        { "aria-label": "\u9009\u62E9\u6280\u80FD", value: newSkill, disabled: busy, onChange: (event) => setNewSkill(event.target.value), style: control },
        h("option", { value: "" }, "\u9009\u62E9\u6280\u80FD\u2026"),
        (skills || []).map((skill) => h("option", { key: skill.id, value: skill.id }, skill.name))
      ),
      h("input", { "aria-label": "\u52A8\u4F5C\u540D\u79F0", placeholder: "\u52A8\u4F5C\u540D\u79F0\uFF08\u7F3A\u7701\u7528\u6280\u80FD\u540D\uFF09", value: newTitle, disabled: busy, onChange: (event) => setNewTitle(event.target.value), style: control }),
      h("input", { "aria-label": "\u63D0\u793A\u8BCD", placeholder: "\u63D0\u793A\u8BCD", value: newPrompt, disabled: busy, onChange: (event) => setNewPrompt(event.target.value), style: { ...control, flex: 1, minWidth: 160 } }),
      h("label", { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 13 } }, h("input", { type: "checkbox", "aria-label": "\u9700\u6750\u6599", disabled: busy, checked: newNeedsMaterial, onChange: (event) => setNewNeedsMaterial(event.target.checked) }), "\u9700\u6750\u6599"),
      h("button", { type: "button", disabled: busy, onClick: create, style: control }, "\u65B0\u5EFA\u52A8\u4F5C")
    ),
    actions === null && h("p", { role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u5FEB\u6377\u52A8\u4F5C\u2026"),
    actions !== null && actions.length === 0 && h("p", { style: { padding: "16px 0", color: "var(--ds-text-muted)" } }, "\u8FD8\u6CA1\u6709\u5FEB\u6377\u52A8\u4F5C\u3002"),
    (actions || []).map((action, index) => h(
      "div",
      { key: action.id, style: { borderTop: "1px solid var(--ds-border)", padding: "12px 0", display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" } },
      h(
        "div",
        { style: { minWidth: 0 } },
        h("strong", { style: { fontSize: 14 } }, action.title),
        h("span", { style: { fontSize: 11, color: "var(--ds-text-muted)", marginLeft: 8 } }, "@" + action.skillId + (action.needsMaterial ? " \xB7 \u9700\u6750\u6599" : "")),
        action.prompt && h("p", { style: { fontSize: 12, color: "var(--ds-text-muted)", margin: "4px 0 0", overflowWrap: "anywhere" } }, action.prompt)
      ),
      h(
        "div",
        { style: { display: "flex", gap: 8, alignItems: "center", flexShrink: 0 } },
        h("button", { type: "button", "aria-label": "\u542F\u52A8" + action.title, disabled: busy, style: control, onClick: () => run(action) }, "\u542F\u52A8"),
        h("button", { type: "button", "aria-label": "\u4E0A\u79FB" + action.title, disabled: busy || index === 0, style: control, onClick: () => move(action, -1) }, "\u2191"),
        h("button", { type: "button", "aria-label": "\u4E0B\u79FB" + action.title, disabled: busy || index === actions.length - 1, style: control, onClick: () => move(action, 1) }, "\u2193"),
        h("button", { type: "button", disabled: busy, style: control, onClick: () => rename(action) }, "\u6539\u540D"),
        h(
          "label",
          { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 13 } },
          h("input", { type: "checkbox", "aria-label": "\u542F\u7528" + action.title, disabled: busy, checked: action.enabled !== false, onChange: (event) => patch(action.id, { enabled: event.target.checked }) }),
          action.enabled === false ? "\u5DF2\u505C\u7528" : "\u5DF2\u542F\u7528"
        ),
        h("button", { type: "button", disabled: busy, style: control, onClick: () => {
          if (window.confirm("\u5220\u9664\u5FEB\u6377\u52A8\u4F5C\u300C" + action.title + "\u300D\uFF1F")) act(() => skillsApi("quick-actions/delete", { id: action.id }));
        } }, "\u5220\u9664")
      )
    )),
    picking && h(
      "div",
      { role: "dialog", "aria-label": "\u9009\u62E9\u6750\u6599\u6587\u6863", style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 } },
      h(
        "div",
        { style: { background: "var(--ds-surface-card)", border: "1px solid var(--ds-border)", borderRadius: 8, padding: 20, maxWidth: 560, width: "90%", maxHeight: "70vh", overflow: "auto" } },
        h("h3", { style: { fontSize: 15, margin: "0 0 8px" } }, "\u4E3A\u300C" + picking.title + "\u300D\u9009\u62E9\u6750\u6599\u6587\u6863"),
        h(
          "div",
          { style: { display: "flex", gap: 8, margin: "0 0 12px" } },
          h("input", { "aria-label": "\u641C\u7D22\u6587\u6863", value: docQuery, onChange: (event) => setDocQuery(event.target.value), style: { ...control, flex: 1 } }),
          h("button", { type: "button", onClick: searchDocs, style: control }, "\u641C\u7D22")
        ),
        docs === null && h("p", { role: "status", style: { fontSize: 13 } }, "\u8F93\u5165\u5173\u952E\u8BCD\u641C\u7D22\u73B0\u6587\u4E66\u5E93\u2026"),
        docs !== null && docs.length === 0 && h("p", { style: { fontSize: 13, color: "var(--ds-text-muted)" } }, "\u6CA1\u6709\u5339\u914D\u7684\u6587\u6863\u3002"),
        (docs || []).map((doc) => h(
          "div",
          { key: doc.id, style: { display: "flex", justifyContent: "space-between", gap: 8, padding: "6px 0", borderTop: "1px solid var(--ds-border)" } },
          h("span", { style: { fontSize: 13, overflowWrap: "anywhere" } }, doc.title + "\uFF08rev " + doc.revision + "\uFF09"),
          h("button", { type: "button", style: control, onClick: () => launchWith(doc) }, "\u9009\u62E9\u5E76\u542F\u52A8")
        )),
        h("div", { style: { marginTop: 12 } }, h("button", { type: "button", style: control, onClick: () => setPicking(null) }, "\u53D6\u6D88"))
      )
    )
  );
}
var client_source_default = { name: "juscite-skills-client", inject: ["slots"], apply(ctx) {
  ctx.slots.register({ name: "sidebar.pages", key: "skills-catalog", id: "skills-catalog", scope: "application", category: "knowledge", label: "\u672C\u673A\u6280\u80FD", order: 40 }, () => h(SkillsPanel));
  ctx.slots.register({ name: "sidebar.pages", key: "skills-quick-actions", id: "skills-quick-actions", scope: "application", category: "knowledge", label: "\u5FEB\u6377\u52A8\u4F5C", order: 41 }, (props) => h(QuickActionsPanel, props));
} };

const __plugin=module.exports.default??module.exports;return __plugin;}});
