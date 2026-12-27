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
var import_react3 = __toESM(require("react"), 1);

// plugins/dsh-engine/skills/lib/client-api.js
var control = {
  font: "inherit",
  fontSize: 13,
  padding: "8px 12px",
  border: "1px solid var(--ds-border)",
  borderRadius: 6,
  background: "var(--ds-surface-card)",
  color: "var(--ds-text)"
};
var DISTILL_REASON_LABELS = {
  distill_disabled: "\u672C\u673A\u84B8\u998F\u9ED8\u8BA4\u5173\u95ED",
  task_in_progress: "\u5DF2\u6709\u84B8\u998F\u4EFB\u52A1\u5728\u9014\uFF08\u5355\u4EFB\u52A1\u4E92\u65A5\uFF09",
  model_unavailable: "\u672C\u673A\u6A21\u578B\u4E0D\u53EF\u7528\uFF08\u4E0D\u964D\u7EA7\u8F6C\u4E91\uFF09",
  task_incomplete: "\u4EFB\u52A1\u7ED3\u6784\u4E0D\u5B8C\u6574",
  schema_invalid: "\u5019\u9009 schema \u4E0D\u5408\u6CD5",
  classification_invalid: "\u5206\u7C7B scope \u975E\u6CD5",
  content_too_long: "\u5185\u5BB9\u957F\u5EA6\u8D85\u51FA\u4E0A\u9650",
  too_many_atoms: "\u539F\u5B50\u6761\u76EE\u8FC7\u591A",
  secret_detected: "\u68C0\u6D4B\u5230\u5BC6\u94A5/\u4EE4\u724C\uFF0C\u5DF2\u62D2\u7EDD",
  pii_detected: "\u68C0\u6D4B\u5230\u624B\u673A\u53F7/\u8EAB\u4EFD\u8BC1\u53F7\uFF0C\u5DF2\u62D2\u7EDD",
  source_exact_overlap: "\u4E0E\u6E90\u6587\u672C\u9AD8\u5EA6\u91CD\u5408\uFF0C\u7591\u4F3C\u7167\u6284",
  source_version_stale: "\u6E90\u7248\u672C\u5DF2\u53D8\u5316\uFF0C\u5019\u9009\u5DF2\u8FC7\u671F\uFF08\u4E0D\u53EF\u91C7\u7EB3\uFF09",
  stale_cannot_adopt: "\u5019\u9009\u5DF2\u8FC7\u671F\uFF08stale\uFF09\uFF0C\u4E0D\u53EF\u91C7\u7EB3",
  v1_review_only_cannot_adopt: "v1 atoms \u4EC5\u4F9B\u5BA1\u9605\uFF0C\u4E0D\u81EA\u52A8\u5B89\u88C5",
  tool_induction_blocked: "\u68C0\u6D4B\u5230\u5DE5\u5177\u8BF1\u5BFC\u6307\u4EE4\uFF0C\u5DF2\u963B\u65AD"
};
async function runtimeCall(prefix, path, body, fallbackError, preferErrorField) {
  const req = window.jusciteRuntimeRequest || window.dsGui.runtimeRequest;
  const reply = await req(prefix + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(reply.body);
  if (!reply.ok) {
    const msg = preferErrorField ? value.error || value.message : value.message || value.error?.message;
    throw new Error(msg || fallbackError);
  }
  return value;
}
var api = (path, body) => runtimeCall("/v1/dsh/plugin-api/api/juscite-skills-catalog/", path, body, "\u6280\u80FD\u64CD\u4F5C\u672A\u5B8C\u6210", false);
var skillsApi = (path, body) => runtimeCall("/v1/dsh/plugin-api/api/juscite-skills/", path, body, "\u6280\u80FD\u64CD\u4F5C\u672A\u5B8C\u6210", true);
var docsApi = (path, body) => runtimeCall("/v1/dsh/plugin-api/api/juscite-docs/", path, body, "\u6587\u4E66\u64CD\u4F5C\u672A\u5B8C\u6210", true);
function triggerBlobDownload(bytes, filename, mimeType) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
function downloadZip(skillName, base64) {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  triggerBlobDownload(bytes, skillName + ".zip", "application/zip");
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

// plugins/dsh-engine/skills/lib/client-methods.js
var import_react = __toESM(require("react"), 1);
var h = import_react.default.createElement;
var { useEffect, useState } = import_react.default;
function renderField(title, value, change, multi = false, disabled = false) {
  return h("label", { style: { display: "grid", gap: 4 } }, title, h(multi ? "textarea" : "input", {
    value: value || "",
    rows: multi ? 5 : void 0,
    disabled,
    onChange: (e) => change(e.target.value),
    style: control
  }));
}
async function uploadMaterialFile(file, skillName) {
  const buffer = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < buffer.length; offset += 32768) binary += String.fromCharCode(...buffer.subarray(offset, offset + 32768));
  await skillsApi("materials", { skill: skillName, name: file.name, dataBase64: btoa(binary) });
}
function MaterialRow({ material, onPreview, onDownload, onRemove }) {
  return h(
    "div",
    { style: { display: "flex", gap: 8, alignItems: "center", padding: "4px 0", flexWrap: "wrap" } },
    h("span", { style: { fontSize: 13, overflowWrap: "anywhere" } }, material.name),
    h("span", { style: { fontSize: 11, color: "var(--ds-text-muted)" } }, formatBytes(material.sizeBytes) + " \xB7 " + material.createdAt + (material.derivedCount > 0 ? " \xB7 \u884D\u751F " + material.derivedCount + " \u4EF6" : "")),
    h("button", { type: "button", style: control, onClick: () => onPreview(material) }, "\u9884\u89C8"),
    h("button", { type: "button", style: control, onClick: () => onDownload(material) }, "\u4E0B\u8F7D\u539F\u4EF6"),
    h("button", { type: "button", style: control, onClick: () => onRemove(material) }, "\u79FB\u9664")
  );
}
function SkillMaterials({ skillName }) {
  const [materials, setMaterials] = useState(null), [message, setMessage] = useState("");
  const [previewText, setPreviewText] = useState(null), [previewName, setPreviewName] = useState(""), [previewError, setPreviewError] = useState("");
  const load = async () => setMaterials((await skillsApi("materials?skill=" + encodeURIComponent(skillName))).materials || []);
  useEffect(() => {
    let alive = true;
    load().catch((e) => {
      if (alive) setMessage(e.message);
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
      await uploadMaterialFile(file, skillName);
      setMessage("");
      await load();
    } catch (e) {
      setMessage(e.message);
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
    } catch (e) {
      setPreviewError(e.message);
    }
  };
  const download = async (material) => {
    try {
      const { bytes, name } = await downloadMaterialBytes(skillName, material);
      triggerBlobDownload(bytes, name, "application/octet-stream");
    } catch (e) {
      setPreviewError(material.name + "\uFF1A" + e.message);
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
    } catch (e) {
      setMessage(e.message);
    }
  };
  return h(
    "div",
    { "data-skill-materials": skillName, style: { margin: "12px 0 4px", padding: 12, border: "1px solid var(--ds-border)", borderRadius: 6, background: "var(--ds-surface-subtle)" } },
    h("p", { style: { fontSize: 12, color: "var(--ds-text-muted)", margin: "0 0 8px" } }, "\u79C1\u6709\u6750\u6599\u6309\u6280\u80FD\u6258\u7BA1\u5728\u6570\u636E\u76EE\u5F55\uFF08skills-materials\uFF09\uFF0C\u4E0E\u6280\u80FD\u5305\u8D44\u6E90\u5206\u5E93\u5B58\u653E\u3001\u5206\u6E05\u5355\uFF1B\u4E0D\u8FDB\u5165\u6A21\u578B\u6307\u4EE4\u3001\u8D44\u6E90\u68C0\u7D22\u6216\u9ED8\u8BA4\u4E0A\u4E0B\u6587\u3002\u4E0A\u4F20\u4F1A\u590D\u5236\u4E3A\u6258\u7BA1\u526F\u672C\uFF0C\u4F60\u7684\u539F\u6587\u4EF6\u4E0D\u52A8\u3002"),
    materials === null && h("p", { role: "status", style: { fontSize: 12 } }, "\u6B63\u5728\u8BFB\u53D6\u6258\u7BA1\u6750\u6599\u2026"),
    materials !== null && materials.length === 0 && h("p", { style: { fontSize: 12, color: "var(--ds-text-muted)" } }, "\u8BE5\u6280\u80FD\u8FD8\u6CA1\u6709\u6258\u7BA1\u6750\u6599\u3002"),
    materials !== null && materials.map((material) => h(MaterialRow, { key: material.id, material, onPreview: preview, onDownload: download, onRemove: remove })),
    h("label", { style: { display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13, marginTop: 8 } }, "\u4E0A\u4F20\u6258\u7BA1\u526F\u672C", h("input", { type: "file", "aria-label": "\u4E0A\u4F20\u6258\u7BA1\u526F\u672C", onChange: upload })),
    message && h("p", { role: "alert", style: { fontSize: 12 } }, message),
    previewName && (previewError ? h("p", { role: "alert", style: { fontSize: 12 } }, previewName + "\uFF1A" + previewError) : previewText !== null && h("pre", { style: { fontSize: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere", background: "var(--ds-surface-card)", padding: 8, marginTop: 8 } }, previewName + " \u9884\u89C8\uFF08\u524D 2000 \u5B57\u7B26\uFF09\uFF1A\n" + previewText))
  );
}
function parseMethodConfig(meta) {
  try {
    const config = JSON.parse(meta);
    if (!config || typeof config !== "object" || Array.isArray(config)) return null;
    if (["tools", "steps", "requiredConnectors", "templateIds"].some((k) => config[k] !== void 0 && !Array.isArray(config[k]))) return null;
    if (config.steps?.some((step) => !step)) return null;
    return config;
  } catch {
    return null;
  }
}
function PersonasEditor({ people, person, setPerson, updatePerson, button }) {
  return h(
    "details",
    null,
    h("summary", null, "\u4F19\u4F34\u4EBA\u683C \xB7 " + (people.find((p) => p.default)?.name || "")),
    ...people.map((p) => button(p.name + " v" + p.revision, () => setPerson(p))),
    button("\u65B0\u5EFA\u4EBA\u683C", () => setPerson({})),
    button("\u6062\u590D\u5185\u7F6E", () => updatePerson("restore-builtin")),
    person && h(
      "div",
      null,
      ...Object.entries({ name: "\u59D3\u540D", avatar: "\u5934\u50CF\u7B26\u53F7", instructions: "\u6307\u4EE4" }).map(([key, label]) => renderField(label, person[key], (v) => setPerson({ ...person, [key]: v }), key === "instructions")),
      button("\u4FDD\u5B58\u4EBA\u683C", () => updatePerson("save")),
      person.id && button("\u8BBE\u4E3A\u9ED8\u8BA4", () => updatePerson("set-default")),
      person.id && !person.builtin && button("\u505C\u7528\u5E76\u9690\u85CF", () => updatePerson("disable")),
      person.id && !person.builtin && button("\u5220\u9664\u4EBA\u683C", () => updatePerson("delete"))
    )
  );
}
function MethodTypedFields({ edit, setEdit, config, patch, stepEdit, rows, docQuery, setDocQuery, documents, setDocuments, button }) {
  return h(
    "div",
    null,
    edit.assetType === "agent" && h(
      "div",
      null,
      h("select", { style: control, "aria-label": "\u8303\u56F4", value: config.scope || "global", onChange: (e) => patch({ scope: e.target.value }) }, h("option", { value: "global" }, "\u5168\u5C40"), h("option", { value: "corpus" }, "\u6307\u5B9A\u8D44\u6599\u5E93")),
      config.scope === "corpus" && renderField("\u8D44\u6599\u5E93\u7F16\u53F7", config.scopeId, (v) => patch({ scopeId: v })),
      renderField("\u5DE5\u5177\u767D\u540D\u5355\uFF08\u82F1\u6587\u9017\u53F7\u5206\u9694\uFF09", (config.tools || []).join(","), (v) => patch({ tools: v.split(",").filter(Boolean) })),
      renderField("\u504F\u597D\u6A21\u578B", config.preferredLlm, (v) => patch({ preferredLlm: v })),
      h(
        "details",
        null,
        h("summary", null, "\u9ED8\u8BA4\u6587\u6863\u89D2\u8272 \xB7 \u5347\u7248\u540E\u987B\u91CD\u65B0\u9009\u62E9\u5E76\u4FDD\u5B58"),
        (edit.bindDocuments ?? edit.documentBindings ?? []).map((b) => h("p", { key: b.documentId }, b.documentId + " \xB7 \u6587\u6863 v" + b.documentRevision + " \xB7 \u89D2\u8272 " + (b.roleRevision ? "v" + b.roleRevision : "\u5F85\u786E\u8BA4"))),
        renderField("\u6587\u6863\u6807\u9898", docQuery, setDocQuery),
        button("\u67E5\u627E\u6587\u6863", async () => setDocuments((await docsApi("documents?query=" + encodeURIComponent(docQuery))).documents)),
        button("\u89E3\u9664\u5168\u90E8\u7ED1\u5B9A", () => setEdit({ ...edit, bindDocuments: [] })),
        ...documents.map((r) => h("label", { key: r.id }, h("input", {
          type: "checkbox",
          checked: edit.bindDocuments?.some((b) => b.documentId === r.id) || false,
          onChange: (e) => {
            const next = (edit.bindDocuments || []).filter((b) => b.documentId !== r.id);
            if (e.target.checked) next.push({ documentId: r.id, documentRevision: r.revision, caseId: r.case_id });
            setEdit({ ...edit, bindDocuments: next });
          }
        }), r.title + " \xB7 " + r.id + " v" + r.revision)),
        edit.bindDocuments && h("p", null, "\u672C\u6B21\u4FDD\u5B58\u5C06\u4EC5\u7ED1\u5B9A\u4EE5\u4E0A\u52FE\u9009\u6587\u6863\u3002")
      )
    ),
    edit.assetType === "skill" && h(
      "label",
      null,
      "\u7528\u9014 ",
      h(
        "select",
        { style: control, value: config.type || "skill", onChange: (e) => patch({ type: e.target.value }) },
        h("option", { value: "skill" }, "\u901A\u7528\u6280\u80FD"),
        h("option", { value: "prompt" }, "\u63D0\u793A\u8BCD"),
        h("option", { value: "transcript_correction" }, "\u8F6C\u5199\u7EA0\u8BCD\u63D0\u793A\u8BCD")
      ),
      config.type === "transcript_correction" && h("span", null, "\u5728\u914D\u7F6E\u7684 replacementRules \u5217\u8868\u586B\u5199 find\u3001replace\u3001caseSensitive")
    ),
    edit.assetType === "workflow" && h(
      "div",
      null,
      ...(config.steps || []).map((step, i) => h(
        "div",
        { key: i },
        "\u6B65\u9AA4 " + (i + 1),
        h("select", { style: control, value: step.assetId, onChange: (e) => stepEdit(i, { assetId: e.target.value }) }, h("option", { value: "" }, "\u9009\u62E9\u542F\u7528\u4EE3\u7406"), ...rows.filter((r) => r.enabled && r.assetType === "agent").map((r) => h("option", { key: r.assetId, value: r.assetId }, r.title + " \xB7 " + r.assetId))),
        renderField("\u6307\u4EE4", step.instructions, (v) => stepEdit(i, { instructions: v })),
        button("\u79FB\u9664\u6B65\u9AA4", () => patch({ steps: config.steps.filter((s, n) => n !== i) }))
      )),
      button("\u65B0\u589E\u6B65\u9AA4", () => patch({ steps: [...config.steps || [], { assetId: "" }] }))
    )
  );
}
function MethodReadOnlyDetails({ edit, rows, config, jurisdiction, setJurisdiction, refresh, setNotice, button }) {
  return h(
    "div",
    null,
    rows.find((r) => r.assetId === edit.assetId)?.source,
    config?.method && h("div", null, config.method.gap, ...config.unverifiedLegal.map((v) => h("p", { key: v }, v))),
    config?.preset && h("p", null, "\u6B65\u9AA4\u4E0A\u9650\uFF1A" + (Number.isInteger(config.preset.steps) ? config.preset.steps : "\u672A\u8BBE\u7F6E")),
    config?.expert && h("p", null, "\u5DF2\u88C5\uFF1A" + config.availableSkills.join("\u3001") + " \xB7 \u7F3A\u5C11\uFF1A" + config.missingSkills.join("\u3001")),
    config?.installName && h(
      "div",
      null,
      renderField("\u672C\u6B21\u4EFB\u52A1\u6CD5\u57DF", jurisdiction, setJurisdiction),
      button("\u5B89\u88C5\u5185\u5BB9\u5305", async () => {
        await skillsApi("install", { builtinId: edit.assetId });
        await refresh();
        setNotice("\u5DF2\u5B89\u88C5 " + config.installName);
      })
    ),
    ...(config?.references || []).map((ref) => h("details", { key: ref.name }, h("summary", null, ref.name), h("pre", { style: { whiteSpace: "pre-wrap" } }, ref.text)))
  );
}
function MethodEditorFieldset(props) {
  const { edit, setEdit, busy, rows, config, meta, setMeta, patch, stepEdit, files, setFiles, stages, selected, setSelected, stageList, original, refs, setRefs, jurisdiction, setJurisdiction, docQuery, setDocQuery, documents, setDocuments, sessionId, drafts, setDrafts, save, insertApplicationDraft, setToken, setNotice, refresh, act, button } = props;
  const copyToPersonal = () => {
    const { availability, packId, packVersion, packSource, packMembers, ...personal } = config;
    setMeta(JSON.stringify(personal, null, 2));
    setEdit({ ...edit, assetId: "", expectedRevision: void 0, readOnly: false });
  };
  const uploadStageDocx = (event) => act(async () => {
    const file = event.target.files[0];
    if (!file) return;
    let binary = "";
    for (const b of new Uint8Array(await file.arrayBuffer())) binary += String.fromCharCode(b);
    await docsApi("templates/stage", { session_id: sessionId, filename: file.name, contentBase64: btoa(binary) });
    setSelected([]);
    await stageList();
  });
  return h(
    "fieldset",
    { disabled: busy, style: { display: "grid", gap: 8, marginTop: 12 } },
    h("legend", null, edit.assetType + " \xB7 " + (edit.expectedRevision ? "v" + edit.expectedRevision : "\u8349\u7A3F")),
    renderField("\u7A33\u5B9A\u7F16\u53F7", edit.assetId, (v) => setEdit({ ...edit, assetId: v }), false, !!edit.expectedRevision),
    renderField("\u6807\u9898", edit.title, (v) => setEdit({ ...edit, title: v }), false, edit.readOnly || edit.retry),
    edit.readOnly && h(MethodReadOnlyDetails, { edit, rows, config, jurisdiction, setJurisdiction, refresh, setNotice, button }),
    renderField("\u6B63\u6587", edit.body, (v) => setEdit({ ...edit, body: v }), true, edit.readOnly || edit.retry),
    !edit.readOnly && !edit.retry && config && h(MethodTypedFields, { edit, setEdit, config, patch, stepEdit, rows, docQuery, setDocQuery, documents, setDocuments, button }),
    config?.requiredConnectors?.length > 0 && h("p", null, "\u672A\u6838\u5B9E\u8FDE\u63A5\u5668 " + config.requiredConnectors.join("\u3001")),
    config?.templateIds?.map((id) => h("span", { key: id }, button("\u4ECE\u6A21\u677F\u751F\u6210\u526F\u672C " + id, async () => {
      const result = await skillsApi("assets/instantiate-template", { assetId: edit.assetId, templateId: id, packId: config.packId });
      setNotice("\u5DF2\u751F\u6210\u72EC\u7ACB\u526F\u672C " + result.render.id + (result.missing.length ? "\uFF0C\u5F85\u8865 " + result.missing.join("\u3001") : ""));
    }))),
    renderField("\u914D\u7F6E JSON \xB7 steps \u5F15\u7528 assetId\uFF0Ctools \u4EC5\u58F0\u660E\uFF0CpracticeAreaIds \u4E3A\u9886\u57DF\u7F16\u53F7", meta, setMeta, true, edit.readOnly || edit.retry),
    h("details", null, h("summary", null, "\u9884\u89C8\u5DEE\u5F02"), h("pre", { style: { whiteSpace: "pre-wrap" } }, "\u539F\u7A3F\n" + original + "\n\u8349\u7A3F\n" + edit.body + "\n\u9644\u6863\u53D8\u66F4\n" + files)),
    renderField("\u5F85\u5F15\u7528\u7684\u6750\u6599\u7F16\u53F7", refs, setRefs),
    edit.readOnly ? button("\u590D\u5236\u5230\u4E2A\u4EBA\u8349\u7A3F", copyToPersonal) : sessionId && !edit.retry && h(
      "div",
      null,
      renderField("\u4F1A\u8BDD\u9644\u6863\u53D8\u66F4 JSON \xB7 path \u4E3A references/\u6587\u4EF6.md\uFF0C\u586B\u5199 content \u6216 remove", files, setFiles, true),
      h("label", null, "\u6682\u5B58 DOCX \u6A21\u677F ", h("input", { type: "file", accept: ".docx", onChange: uploadStageDocx })),
      button("\u5237\u65B0\u6682\u5B58", stageList),
      ...stages.filter((r) => r.status !== "committed").map((r) => h("label", { key: r.id }, h("input", { type: "checkbox", checked: selected.includes(r.id), onChange: (e) => setSelected(e.target.checked ? [...selected, r.id] : selected.filter((id) => id !== r.id)) }), (r.file_name || r.filename) + " " + r.status))
    ),
    h(
      "div",
      null,
      !edit.readOnly && !edit.retry && sessionId && button("\u6682\u5B58\u672C\u4F1A\u8BDD", () => setDrafts([...drafts.filter((d) => d.edit.draftId !== edit.draftId), { edit, meta, files, selected, original }])),
      !edit.readOnly && !edit.retry && button("\u4FDD\u5B58\u65B9\u6CD5", () => save(false), files !== "[]" || selected.length > 0),
      !edit.readOnly && sessionId && button(edit.retry ? "\u91CD\u8BD5\u672A\u91C7\u7EB3\u6A21\u677F" : "\u91C7\u7EB3\u4F1A\u8BDD\u8349\u7A3F", () => save(true)),
      edit.expectedRevision && config?.plaintextReviewed !== false && insertApplicationDraft && button("\u53EA\u586B\u5165\u5BF9\u8BDD\u6846", async () => {
        const result = await skillsApi("assets/prepare-role-turn", { assetId: edit.assetId, jurisdiction });
        insertApplicationDraft((config?.builtin ? result.instructions : "$" + result.assetId) + (refs.trim() ? "\n\u6750\u6599\u5F15\u7528 " + refs.trim() : ""));
      }),
      edit.expectedRevision && !edit.readOnly && button("\u79FB\u5165\u56DE\u6536\u7AD9", async () => {
        if (!window.confirm("\u5220\u9664 " + edit.assetId + "\uFF1F")) return;
        setToken((await skillsApi("assets/delete", edit)).token);
        setEdit(null);
        await refresh();
      }),
      button("\u5173\u95ED\u8349\u7A3F", () => setEdit(null))
    )
  );
}
function MethodFilterBar({ people, person, setPerson, updatePerson, inventory, filter, setFilter, family, setFamily, type, setType, pack, setPack, packs, area, setArea, counts, token, setToken, open, setEdit, refresh, button }) {
  return h(
    "div",
    { style: { display: "flex", gap: 8, flexWrap: "wrap", marginBlock: 12 } },
    h(PersonasEditor, { people, person, setPerson, updatePerson, button }),
    inventory && h("span", null, "\u9884\u7F6E\u4EE3\u7406 " + inventory.agents + "\uFF08\u9636\u6BB5\u9650\u5B9A " + inventory.hidden + "\uFF09 \xB7 SKILL.md \u6587\u4EF6 " + inventory.files + " \xB7 \u76EE\u5F55\u8F7D\u5165 " + inventory.loaded + " \xB7 \u91CD\u590D " + inventory.duplicate + " \xB7 \u4E0D\u53EF\u7528 " + inventory.unavailable),
    renderField("\u641C\u7D22\u65B9\u6CD5", filter, setFilter),
    h(
      "select",
      { style: control, value: family, "aria-label": "\u9884\u7F6E\u6765\u6E90", onChange: (e) => {
        setFamily(e.target.value);
        setPack("");
        setEdit(null);
      } },
      ...Object.entries({ "": "\u6309\u65B9\u6CD5\u7C7B\u578B", agents: "\u9884\u7F6E\u4EE3\u7406", experts: "\u6CD5\u5F8B\u4E13\u5BB6", criminal: "\u5211\u8FA9\u6A21\u677F", content: "\u6CD5\u5F8B\u5185\u5BB9\u5305", knowledge: "\u77E5\u8BC6 OS", office: "\u529E\u516C\u65B9\u6CD5", encrypted: "\u52A0\u5BC6\u5143\u6570\u636E", reviewed: "\u5DF2\u8BFB\u53C2\u8003", workflow_std: "WORKFLOW_STD \u53C2\u8003" }).map(([k, v]) => h("option", { key: k, value: k }, v))
    ),
    h(
      "select",
      { style: control, value: type, "aria-label": "\u65B9\u6CD5\u7C7B\u578B", onChange: (e) => {
        setFamily("");
        setType(e.target.value);
      } },
      ...Object.entries({ skill: "\u6280\u80FD\u4E0E\u63D0\u793A\u8BCD", agent: "\u4EE3\u7406", workflow: "\u5DE5\u4F5C\u6D41", playbook: "\u529E\u6848\u5267\u672C" }).map(([k, v]) => h("option", { key: k, value: k }, v))
    ),
    h(
      "select",
      { style: control, "aria-label": "\u5DE5\u4F5C\u6D41\u5305", value: pack, onChange: (e) => {
        setPack(e.target.value);
        setType("workflow");
        setEdit(null);
      } },
      h("option", { value: "" }, "\u5168\u90E8\u5305"),
      ...packs.map((id) => h("option", { key: id, value: id }, id))
    ),
    button("\u65B0\u5EFA\u65B9\u6CD5", () => open()),
    token && button("\u6062\u590D\u4E0A\u6B21\u5220\u9664", async () => {
      await skillsApi("restore", { token });
      setToken("");
      await refresh();
    }),
    h(
      "select",
      { style: control, value: area, "aria-label": "\u6267\u4E1A\u9886\u57DF", onChange: (e) => setArea(e.target.value) },
      h("option", { value: "" }, "\u5168\u90E8\u9886\u57DF"),
      ...(counts?.matchedAreas || []).map((a) => h("option", { key: a.id, value: a.id }, a.id + " \xB7 " + a.count))
    )
  );
}
function Methods({ sessionId, insertApplicationDraft, refresh, state, showHidden }) {
  const [family, setFamily] = useState(""), [filter, setFilter] = useState(""), [inventory, setInventory] = useState(null);
  const [people, setPeople] = useState([]), [person, setPerson] = useState(null), [jurisdiction, setJurisdiction] = useState("");
  const [rows, setRows] = useState([]), [type, setType] = useState("skill"), [edit, setEdit] = useState(null);
  const [meta, setMeta] = useState("{}"), [files, setFiles] = useState("[]"), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const [stages, setStages] = useState([]), [selected, setSelected] = useState([]), [area, setArea] = useState(""), [counts, setCounts] = useState(null);
  const [docQuery, setDocQuery] = useState(""), [documents, setDocuments] = useState([]);
  const [token, setToken] = useState(""), [original, setOriginal] = useState(""), [refs, setRefs] = useState("");
  const [drafts, setDrafts] = useState([]), [pack, setPack] = useState(""), [packPath, setPackPath] = useState("");
  const packs = [...new Set(rows.map((r) => r.packId).filter(Boolean))], config = parseMethodConfig(meta);
  const patch = (change) => setMeta(JSON.stringify({ ...config, ...change }, null, 2));
  const stepEdit = (i, change) => patch({ steps: config.steps.map((s, n) => n === i ? { ...s, ...change } : s) });
  useEffect(() => {
    let live = true;
    Promise.all([skillsApi("assets"), skillsApi("personas"), skillsApi("method-counts?areas=" + encodeURIComponent(area))]).then(([r, p, c]) => {
      if (live) {
        setInventory(r.inventory);
        setPeople(p.personas);
        setRows(r.assets);
        setCounts(c);
      }
    }).catch((e) => {
      if (live) setNotice(e.message);
    });
    return () => {
      live = false;
    };
  }, [state, area]);
  const act = async (work) => {
    setBusy(true);
    setNotice("");
    try {
      await work();
    } catch (e) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  };
  const button = (text, work, disabled = false) => h("button", { type: "button", style: control, disabled: busy || disabled, onClick: () => act(work) }, text);
  const stageList = async () => setStages((await docsApi("templates/stage?session_id=" + encodeURIComponent(sessionId))).items);
  const updatePerson = async (action) => {
    const target = action === "restore-builtin" ? people.find((p) => p.builtin) : person;
    const result = await skillsApi("personas", { ...target, expectedRevision: target?.revision, action });
    setPeople(result.personas);
    setPerson(null);
  };
  const open = async (row) => {
    const asset = row ? (await skillsApi("assets?id=" + encodeURIComponent(row.assetId) + (pack ? "&pack=" + encodeURIComponent(pack) : ""))).asset : { assetType: type, body: "" };
    const { assetId, assetType, title, body, revision, readOnly, enabled, hidden, source, description, workshop, updatedAt, installedAt, documentBindings, ...details } = asset;
    if (!row && type === "workflow") details.steps = [{ assetId: rows.find((r) => r.enabled && r.assetType === "agent")?.assetId || "" }];
    setOriginal(body || "");
    setRefs("");
    setDocuments([]);
    setDocQuery("");
    if (!row) details.practiceAreaIds = [];
    setMeta(JSON.stringify(details, null, 2));
    setFiles("[]");
    setSelected([]);
    setStages([]);
    setEdit({ assetId, assetType, title, body, documentBindings, expectedRevision: revision, readOnly, draftId: crypto.randomUUID() });
    if (sessionId) await stageList();
  };
  const save = async (adopt) => {
    if (!config) throw new Error("\u8BF7\u68C0\u67E5\u914D\u7F6E JSON \u4E2D\u7684\u5217\u8868\u53CA\u6B65\u9AA4");
    const input = { ...config, ...edit, ...adopt ? { files: JSON.parse(files), stageIds: selected, sessionId } : {} };
    const out = await skillsApi("assets/" + (adopt ? "adopt-workshop-draft" : edit.expectedRevision ? "update" : "create"), input);
    if (out.partial) {
      setNotice("\u65B9\u6CD5\u548C " + out.adopted.length + " \u9879\u6A21\u677F\u5DF2\u91C7\u7EB3\uFF0C\u6A21\u677F\u5F85\u91CD\u8BD5 " + out.retry.map((r) => r.id + " " + r.reason).join("\u3001"));
      setEdit({ ...edit, expectedRevision: out.asset.revision, retry: true });
    } else {
      setDrafts(drafts.filter((d) => d.edit.draftId !== edit.draftId));
      setEdit(null);
      setNotice("\u5DF2\u4FDD\u5B58 " + out.asset.assetId + " \xB7 v" + out.asset.revision);
    }
    await refresh();
  };
  const visibleRows = rows.filter((r) => (!pack || r.packId === pack) && (family ? r.family === family : r.assetType === type) && [r.title, r.assetId, r.description].join(" ").toLowerCase().includes(filter.toLowerCase()) && (!r.hidden || showHidden) && (!area || r.practiceAreaIds?.includes(area)));
  return h(
    "details",
    { style: { marginBlock: 16, padding: 12, border: "1px solid var(--ds-border)", borderRadius: 8 } },
    h("summary", null, "\u65B9\u6CD5\u5DE5\u574A \xB7 \u672C\u673A\u53EF\u7528 " + (counts?.totalCount ?? "\u2026") + " \xB7 \u672A\u5F52\u7C7B " + (counts?.unclassified ?? "\u2026")),
    h(MethodFilterBar, { people, person, setPerson, updatePerson, inventory, filter, setFilter, family, setFamily, type, setType, pack, setPack, packs, area, setArea, counts, token, setToken, open, setEdit, refresh, button }),
    h(
      "details",
      null,
      h("summary", null, "\u5BFC\u5165\u672C\u673A\u5DE5\u4F5C\u6D41\u5305"),
      renderField("\u672C\u673A -pack \u76EE\u5F55", packPath, setPackPath),
      button("\u786E\u8BA4\u5BFC\u5165", async () => {
        const result = await skillsApi("assets/create", { packPath });
        await refresh();
        setPack(result.packId);
        setType("workflow");
        setPackPath("");
      }, !packPath)
    ),
    counts?.partial?.length > 0 && h("p", null, "\u76EE\u5F55\u6709\u672A\u8BFB\u53D6\u9879\u76EE " + counts.partial.join("\u3001")),
    h(
      "div",
      { style: { display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 180, overflow: "auto" } },
      ...visibleRows.map((r) => h("span", { key: r.assetId }, button(r.title + " \xB7 " + r.assetId + " v" + r.revision + (r.enabled ? "" : "\uFF08\u505C\u7528\uFF09"), () => open(r))))
    ),
    area && h("p", null, "\u5339\u914D " + (counts?.matchedCount || 0) + " \u9879 ", ...(counts?.sampleMethods || []).map((r) => h("span", { key: r.assetId }, button(r.title, () => open(r))))),
    drafts.length > 0 && h("div", { style: { color: "var(--ds-text-muted)" } }, "\u672C\u4F1A\u8BDD\u672A\u91C7\u7EB3 ", ...drafts.map((d) => h("span", { key: d.edit.draftId }, button(d.edit.title || d.edit.assetId, async () => {
      setEdit(d.edit);
      setMeta(d.meta);
      setFiles(d.files);
      setSelected(d.selected);
      setOriginal(d.original);
      await stageList();
    })))),
    notice && h("p", { role: "status" }, notice),
    edit && h(MethodEditorFieldset, { edit, setEdit, busy, rows, config, meta, setMeta, patch, stepEdit, files, setFiles, stages, selected, setSelected, stageList, original, refs, setRefs, jurisdiction, setJurisdiction, docQuery, setDocQuery, documents, setDocuments, sessionId, drafts, setDrafts, save, insertApplicationDraft, setToken, setNotice, refresh, act, button })
  );
}

// plugins/dsh-engine/skills/lib/client-panels.js
var import_react2 = __toESM(require("react"), 1);
var h2 = import_react2.default.createElement;
var { useEffect: useEffect2, useState: useState2 } = import_react2.default;
function WorkflowSharesAndPacksPanel() {
  const [workflowId, setWorkflowId] = useState2(""), [email, setEmail] = useState2(""), [allowEdit, setAllowEdit] = useState2(false);
  const [sharesData, setSharesData] = useState2(null), [packs, setPacks] = useState2([]), [notice, setNotice] = useState2(""), [busy, setBusy] = useState2(false);
  useEffect2(() => {
    skillsApi("packs").then((res) => setPacks(res.packs || [])).catch((e) => setNotice(e.message));
  }, []);
  const run = async (fn) => {
    setBusy(true);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  };
  const loadShares = () => run(async () => {
    if (workflowId.trim()) setSharesData(await skillsApi("shares/read?workflowId=" + encodeURIComponent(workflowId.trim())));
  });
  const upsert = () => run(async () => {
    const res = await skillsApi("shares/upsert", { workflowId: workflowId.trim(), email: email.trim(), allowEdit });
    setNotice("\u5DF2\u767B\u8BB0\u672C\u5730\u5206\u4EAB ACL\uFF08\u672A\u53D1\u9001\u90AE\u4EF6\uFF1B\u5728\u7EBF allow_edit\uFF1A" + (res.onlineAllowEdit?.code || "shared_delivery_unavailable") + "\uFF09");
    await loadShares();
  });
  const copyZip = () => run(async () => {
    const res = await skillsApi("shares/copy", { workflowId: workflowId.trim(), email: email.trim() || void 0 });
    setNotice(res.deliveryNote || "\u5DF2\u751F\u6210\u72EC\u7ACB\u526F\u672C\uFF08\u672A\u5F3A\u5236\u8FDC\u7AEF\u53EA\u8BFB\uFF0C\u672A\u53D1\u9001\u90AE\u4EF6\uFF09");
  });
  return h2(
    "div",
    { "data-workflow-shares-packs": "", style: { margin: "16px 0", padding: 14, border: "1px solid var(--ds-border)", borderRadius: 6, background: "var(--ds-surface-subtle)" } },
    h2("h3", { style: { fontSize: 15, margin: "0 0 8px" } }, "\u5DE5\u4F5C\u6D41\u5206\u4EAB ACL \u4E0E\u65B9\u6CD5 Pack \u76EE\u5F55"),
    h2("p", { style: { fontSize: 12, color: "var(--ds-text-muted)", margin: "0 0 8px" } }, "\u5728\u7EBF allow_edit \u5F53\u524D\u4E0D\u53EF\u7528\uFF08shared_delivery_unavailable\uFF1A\u5F53\u524D\u672C\u5730\u5355\u8D26\u6237\u65E0\u6536\u4EF6\u4EBA\u8BA4\u8BC1\u4E0E\u5171\u540C\u670D\u52A1\u7AEF\u8BFB\u9762\uFF09\u3002\u526F\u672C\u4F20\u9012\u8BF7\u4F7F\u7528\u72EC\u7ACB ZIP \u5BFC\u51FA\u6216\u90AE\u4EF6\u8349\u7A3F\u3002"),
    h2(
      "div",
      { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 } },
      h2("input", { "aria-label": "\u5DE5\u4F5C\u6D41 ID", placeholder: "\u5DE5\u4F5C\u6D41 ID", value: workflowId, onChange: (e) => setWorkflowId(e.target.value), style: control }),
      h2("input", { "aria-label": "\u5206\u4EAB\u90AE\u7BB1", placeholder: "\u90AE\u7BB1", value: email, onChange: (e) => setEmail(e.target.value), style: control }),
      h2(
        "label",
        { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 12 } },
        h2("input", { type: "checkbox", checked: allowEdit, onChange: (e) => setAllowEdit(e.target.checked) }),
        "allow_edit\uFF08\u4EC5 ACL \u8BB0\u5F55\uFF09"
      ),
      h2("button", { type: "button", disabled: busy, style: control, onClick: loadShares }, "\u67E5\u770B\u5206\u4EAB"),
      h2("button", { type: "button", disabled: busy || !workflowId || !email, style: control, onClick: upsert }, "\u4FDD\u5B58 ACL"),
      h2("button", { type: "button", disabled: busy || !workflowId, style: control, onClick: copyZip }, "\u53D1\u72EC\u7ACB\u526F\u672C")
    ),
    notice && h2("p", { role: "status", style: { fontSize: 12 } }, notice),
    sharesData && h2(
      "div",
      { style: { fontSize: 12, marginTop: 8 } },
      h2("p", { style: { margin: "4px 0" } }, "\u5F53\u524D\u89D2\u8272\uFF1A" + sharesData.role + (sharesData.isSystem ? " \xB7 \u7CFB\u7EDF\u5185\u7F6E\u4EF6\u53EA\u8BFB" : "")),
      (sharesData.shares || []).map((s) => h2(
        "div",
        { key: s.email_normalized, style: { display: "flex", gap: 8, alignItems: "center", padding: "4px 0" } },
        h2("span", null, s.email_normalized + " \xB7 " + (s.allow_edit ? "editor" : "reader") + (s.is_system ? " \xB7 system" : "") + " \xB7 rev " + s.revision)
      ))
    ),
    h2(
      "details",
      { style: { marginTop: 10 } },
      h2("summary", { style: { fontSize: 13, cursor: "pointer" } }, "\u5DE5\u4F5C\u6D41\u65B9\u6CD5 Pack\uFF08\u5171 " + packs.length + " \u4EFD\uFF0C\u53EF\u9009\u8D44\u4EA7\uFF09"),
      packs.map((p) => h2(
        "div",
        { key: p.packPath, style: { borderTop: "1px solid var(--ds-border)", padding: "6px 0", fontSize: 12 } },
        h2("strong", null, p.title || p.id),
        " \xB7 " + p.category + " \xB7 " + (p.originKind === "local_modified" ? "\u4E2A\u4EBA\u4FEE\u6539" : "\u6280\u672F\u50A8\u5907"),
        !p.runnable && h2("span", { style: { marginLeft: 8, color: "var(--ds-danger, #c00)" } }, "\u7F3A\u6210\u5458\u4E0D\u53EF\u8FD0\u884C\uFF1A" + (p.missingMembers || []).join(", ")),
        h2("div", { style: { color: "var(--ds-text-muted)" } }, p.sourcePath + " \xB7 " + p.connectorWarning)
      ))
    )
  );
}
function QuickActionRow({ action, index, total, busy, onRun, onMove, onRename, onPatch, onDelete }) {
  return h2(
    "div",
    { style: { borderTop: "1px solid var(--ds-border)", padding: "12px 0", display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" } },
    h2(
      "div",
      { style: { minWidth: 0 } },
      h2("strong", { style: { fontSize: 14 } }, action.title),
      h2("span", { style: { fontSize: 11, color: "var(--ds-text-muted)", marginLeft: 8 } }, "@" + action.skillId + (action.needsMaterial ? " \xB7 \u9700\u6750\u6599" : "")),
      action.prompt && h2("p", { style: { fontSize: 12, color: "var(--ds-text-muted)", margin: "4px 0 0", overflowWrap: "anywhere" } }, action.prompt)
    ),
    h2(
      "div",
      { style: { display: "flex", gap: 8, alignItems: "center", flexShrink: 0 } },
      h2("button", { type: "button", "aria-label": "\u542F\u52A8" + action.title, disabled: busy, style: control, onClick: () => onRun(action) }, "\u542F\u52A8"),
      h2("button", { type: "button", "aria-label": "\u4E0A\u79FB" + action.title, disabled: busy || index === 0, style: control, onClick: () => onMove(action, -1) }, "\u2191"),
      h2("button", { type: "button", "aria-label": "\u4E0B\u79FB" + action.title, disabled: busy || index === total - 1, style: control, onClick: () => onMove(action, 1) }, "\u2193"),
      h2("button", { type: "button", disabled: busy, style: control, onClick: () => onRename(action) }, "\u6539\u540D"),
      h2(
        "label",
        { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 13 } },
        h2("input", { type: "checkbox", "aria-label": "\u542F\u7528" + action.title, disabled: busy, checked: action.enabled !== false, onChange: (e) => onPatch(action.id, { enabled: e.target.checked }) }),
        action.enabled === false ? "\u5DF2\u505C\u7528" : "\u5DF2\u542F\u7528"
      ),
      h2("button", { type: "button", disabled: busy, style: control, onClick: () => onDelete(action) }, "\u5220\u9664")
    )
  );
}
function QuickActionDocModal({ picking, docQuery, setDocQuery, docs, searchDocs, launchWith, onClose }) {
  return h2(
    "div",
    { role: "dialog", "aria-label": "\u9009\u62E9\u6750\u6599\u6587\u6863", style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 } },
    h2(
      "div",
      { style: { background: "var(--ds-surface-card)", border: "1px solid var(--ds-border)", borderRadius: 8, padding: 20, maxWidth: 560, width: "90%", maxHeight: "70vh", overflow: "auto" } },
      h2("h3", { style: { fontSize: 15, margin: "0 0 8px" } }, "\u4E3A\u300C" + picking.title + "\u300D\u9009\u62E9\u6750\u6599\u6587\u6863"),
      h2(
        "div",
        { style: { display: "flex", gap: 8, margin: "0 0 12px" } },
        h2("input", { "aria-label": "\u641C\u7D22\u6587\u6863", value: docQuery, onChange: (e) => setDocQuery(e.target.value), style: { ...control, flex: 1 } }),
        h2("button", { type: "button", onClick: searchDocs, style: control }, "\u641C\u7D22")
      ),
      docs === null && h2("p", { role: "status", style: { fontSize: 13 } }, "\u8F93\u5165\u5173\u952E\u8BCD\u641C\u7D22\u73B0\u6587\u4E66\u5E93\u2026"),
      docs !== null && docs.length === 0 && h2("p", { style: { fontSize: 13, color: "var(--ds-text-muted)" } }, "\u6CA1\u6709\u5339\u914D\u7684\u6587\u6863\u3002"),
      (docs || []).map((doc) => h2(
        "div",
        { key: doc.id, style: { display: "flex", justifyContent: "space-between", gap: 8, padding: "6px 0", borderTop: "1px solid var(--ds-border)" } },
        h2("span", { style: { fontSize: 13, overflowWrap: "anywhere" } }, doc.title + "\uFF08rev " + doc.revision + "\uFF09"),
        h2("button", { type: "button", style: control, onClick: () => launchWith(doc) }, "\u9009\u62E9\u5E76\u542F\u52A8")
      )),
      h2("div", { style: { marginTop: 12 } }, h2("button", { type: "button", style: control, onClick: onClose }, "\u53D6\u6D88"))
    )
  );
}
function QuickActionsPanel({ onAskAgent } = {}) {
  const [actions, setActions] = useState2(null), [skills, setSkills] = useState2(null), [error, setError] = useState2(""), [busy, setBusy] = useState2(false);
  const [newSkill, setNewSkill] = useState2(""), [newTitle, setNewTitle] = useState2(""), [newPrompt, setNewPrompt] = useState2(""), [newNeedsMaterial, setNewNeedsMaterial] = useState2(false);
  const [picking, setPicking] = useState2(null), [docQuery, setDocQuery] = useState2(""), [docs, setDocs] = useState2(null);
  const load = async () => {
    const [list, catalogList] = await Promise.all([skillsApi("quick-actions?surface=app"), api("list")]);
    setActions(list.actions || []);
    setSkills((catalogList.skills || []).filter((skill) => skill.enabled !== false));
  };
  useEffect2(() => {
    let alive = true;
    load().catch((e) => {
      if (alive) setError(e.message);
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
    } catch (e) {
      setError(e.message);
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
    const neighbor = actions[actions.findIndex((item) => item.id === action.id) + direction];
    if (!neighbor) return;
    await skillsApi("quick-actions/update", { id: action.id, order: neighbor.order });
    await skillsApi("quick-actions/update", { id: neighbor.id, order: action.order });
  });
  const rename = (action) => {
    const title = window.prompt("\u65B0\u540D\u79F0", action.title);
    if (title && title.trim()) patch(action.id, { title: title.trim() });
  };
  const remove = (action) => {
    if (window.confirm("\u5220\u9664\u5FEB\u6377\u52A8\u4F5C\u300C" + action.title + "\u300D\uFF1F")) act(() => skillsApi("quick-actions/delete", { id: action.id }));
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
  const searchDocs = async () => setDocs((await docsApi("documents?query=" + encodeURIComponent(docQuery))).documents || []);
  const launchWith = async (doc) => {
    if (!picking || !onAskAgent) return;
    const action = picking;
    setPicking(null);
    await onAskAgent("@" + action.skillId + " \u5904\u7406\u6587\u6863 " + doc.title + "\uFF08document_id=" + doc.id + "\uFF0Crevision=" + doc.revision + "\uFF09\n" + action.prompt);
  };
  return h2(
    "section",
    { "data-quick-actions-panel": "", style: { font: "inherit", color: "var(--ds-text)", maxWidth: 960, margin: "auto", padding: 24 } },
    h2("h2", { style: { fontSize: 18, margin: "0 0 8px" } }, "\u5FEB\u6377\u52A8\u4F5C"),
    h2("p", { style: { fontSize: 13, color: "var(--ds-text-muted)", margin: "0 0 16px" } }, "\u4E00\u952E\u542F\u52A8\u5DF2\u88C5\u6280\u80FD\u3002\u7ED1\u5B9A\u7684\u6280\u80FD\u5378\u8F7D\u6216\u505C\u7528\u540E\u52A8\u4F5C\u81EA\u52A8\u9690\u85CF\uFF1B\u505C\u7528\u7684\u52A8\u4F5C\u4E0D\u6D88\u5931\uFF0C\u53EF\u518D\u542F\u7528\u3002"),
    error && h2("p", { role: "alert", style: { background: "var(--ds-surface-subtle)", padding: 12 } }, error),
    h2(
      "div",
      { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "0 0 16px" } },
      h2(
        "select",
        { "aria-label": "\u9009\u62E9\u6280\u80FD", value: newSkill, disabled: busy, onChange: (e) => setNewSkill(e.target.value), style: control },
        h2("option", { value: "" }, "\u9009\u62E9\u6280\u80FD\u2026"),
        (skills || []).map((skill) => h2("option", { key: skill.id, value: skill.id }, skill.name))
      ),
      h2("input", { "aria-label": "\u52A8\u4F5C\u540D\u79F0", placeholder: "\u52A8\u4F5C\u540D\u79F0\uFF08\u7F3A\u7701\u7528\u6280\u80FD\u540D\uFF09", value: newTitle, disabled: busy, onChange: (e) => setNewTitle(e.target.value), style: control }),
      h2("input", { "aria-label": "\u63D0\u793A\u8BCD", placeholder: "\u63D0\u793A\u8BCD", value: newPrompt, disabled: busy, onChange: (e) => setNewPrompt(e.target.value), style: { ...control, flex: 1, minWidth: 160 } }),
      h2("label", { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 13 } }, h2("input", { type: "checkbox", "aria-label": "\u9700\u6750\u6599", disabled: busy, checked: newNeedsMaterial, onChange: (e) => setNewNeedsMaterial(e.target.checked) }), "\u9700\u6750\u6599"),
      h2("button", { type: "button", disabled: busy, onClick: create, style: control }, "\u65B0\u5EFA\u52A8\u4F5C")
    ),
    actions === null && h2("p", { role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u5FEB\u6377\u52A8\u4F5C\u2026"),
    actions !== null && actions.length === 0 && h2("p", { style: { padding: "16px 0", color: "var(--ds-text-muted)" } }, "\u8FD8\u6CA1\u6709\u5FEB\u6377\u52A8\u4F5C\u3002"),
    (actions || []).map((action, index) => h2(QuickActionRow, { key: action.id, action, index, total: actions.length, busy, onRun: run, onMove: move, onRename: rename, onPatch: patch, onDelete: remove })),
    picking && h2(QuickActionDocModal, { picking, docQuery, setDocQuery, docs, searchDocs, launchWith, onClose: () => setPicking(null) })
  );
}
function DistillWizard({ onAdopted } = {}) {
  const [status, setStatus] = useState2(null), [open, setOpen] = useState2(false), [step, setStep] = useState2(1);
  const [sourceText, setSourceText] = useState2(""), [namesText, setNamesText] = useState2("");
  const [preview, setPreview] = useState2(null), [drafts, setDrafts] = useState2([]), [msg, setMsg] = useState2("");
  useEffect2(() => {
    let alive = true;
    skillsApi("distill/status").then((s) => {
      if (alive) setStatus(s);
    }).catch(() => {
    });
    return () => {
      alive = false;
    };
  }, []);
  if (!status?.enabled) return null;
  const refreshDrafts = async () => setDrafts((await skillsApi("distill/list")).drafts || []);
  const parsedNames = () => namesText.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const doPreview = async () => {
    setPreview(await skillsApi("distill/preview", { projectionTexts: [sourceText], names: parsedNames() }));
    setStep(2);
  };
  const doStart = async () => {
    setStep(3);
    setMsg("\u6B63\u5728\u672C\u673A\u84B8\u998F\u2026");
    const r = await skillsApi("distill/start", { sourceRefs: ["manual-selection"], projectionTexts: [sourceText], names: parsedNames() });
    setMsg(r.ok ? "\u5DF2\u751F\u6210\u8349\u7A3F\uFF0C\u8BF7\u4EBA\u5DE5\u5BA1\u9605\u540E\u518D\u91C7\u7EB3" : DISTILL_REASON_LABELS[r.reason] || r.reason || "\u84B8\u998F\u5931\u8D25");
    await refreshDrafts();
  };
  return h2(
    "div",
    { "data-p12-w06-distill": "1", style: { marginBlock: 12, padding: 12, border: "1px solid var(--ds-border)", borderRadius: 6 } },
    h2("button", { type: "button", style: control, onClick: () => {
      setOpen(!open);
      if (!open) refreshDrafts().catch(() => {
      });
    } }, "\u63D0\u70BC\u65B9\u6CD5\u8349\u7A3F"),
    open && h2(
      "div",
      { style: { marginTop: 8, display: "grid", gap: 8 } },
      step === 1 && h2(
        "div",
        { style: { display: "grid", gap: 6 } },
        h2("textarea", { "aria-label": "\u5DF2\u590D\u6838\u4F1A\u8BDD\u7247\u6BB5", rows: 4, value: sourceText, onChange: (e) => setSourceText(e.target.value), placeholder: "\u7C98\u8D34\u5DF2\u590D\u6838\u4F1A\u8BDD\u7247\u6BB5\u6216\u672C\u673A\u6307\u5F15" }),
        h2("input", { "aria-label": "\u5F85\u6620\u5C04\u4EBA\u540D", value: namesText, onChange: (e) => setNamesText(e.target.value), placeholder: "\u5F85\u533A\u5206\u59D3\u540D\uFF08\u9017\u53F7\u5206\u9694\uFF09" }),
        h2("button", { type: "button", style: control, onClick: doPreview }, "\u9884\u89C8\u8131\u654F\u6295\u5F71")
      ),
      step === 2 && preview && h2(
        "div",
        { style: { display: "grid", gap: 6 } },
        h2("pre", { style: { whiteSpace: "pre-wrap", background: "var(--ds-surface-subtle)", padding: 8 } }, (preview.projected || []).join("\n---\n")),
        h2("button", { type: "button", style: control, onClick: doStart }, "\u5F00\u59CB\u672C\u673A\u84B8\u998F")
      ),
      msg && h2("p", { role: "status" }, msg),
      drafts.map((d) => h2(
        "div",
        { key: d.id, "data-draft-status": d.status, style: { borderTop: "1px solid var(--ds-border)", paddingTop: 6, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
        d.status === "stale" && h2("span", { "data-stale-badge": "1", style: { color: "#c00", fontWeight: "bold" } }, "\u25CF \u5DF2\u8FC7\u671F"),
        h2("span", null, d.id + " \xB7 " + d.status + (d.rejectReason ? " \xB7 " + (DISTILL_REASON_LABELS[d.rejectReason] || d.rejectReason) : "")),
        d.status === "draft" && !d.reviewOnly && h2("button", { type: "button", style: control, onClick: async () => {
          await skillsApi("distill/adopt", { draftId: d.id });
          await refreshDrafts();
          onAdopted?.();
        } }, "\u91C7\u7EB3\u4E3A\u6280\u80FD")
      ))
    )
  );
}
function RunsTelemetryRow({ catalogId }) {
  const [open, setOpen] = useState2(false), [pf, setPf] = useState2(null), [runs, setRuns] = useState2([]);
  const load = async () => {
    const [p, l] = await Promise.all([skillsApi("runs/preflight", { catalogId }), skillsApi("runs/list?catalogId=" + encodeURIComponent(catalogId) + "&limit=10")]);
    setPf(p);
    setRuns(l.runs || []);
  };
  return h2(
    "details",
    { "data-p12-w06-runs": catalogId, style: { marginTop: 6, fontSize: 12 }, onToggle: (e) => {
      if (e.target.open && !open) {
        setOpen(true);
        load().catch(() => {
        });
      }
    } },
    h2("summary", null, "\u8FD0\u884C/\u53D8\u4F53/\u6700\u8FD1\u8BB0\u5F55"),
    pf && h2("div", null, "\u9884\u68C0\uFF1A" + (pf.ok ? "\u5C31\u7EEA" : pf.missing.map((m) => m.detail).join("\uFF1B"))),
    runs.map((r) => h2(
      "div",
      { key: r.runId, style: { display: "flex", gap: 8, alignItems: "center", padding: "2px 0" } },
      h2("span", null, r.runId + " \xB7 " + r.status + " \xB7 " + r.reviewStatus + (r.artifactDocIds?.length ? " \xB7 \u4EA7\u7269 " + r.artifactDocIds.join(",") : "")),
      h2("button", { type: "button", style: control, title: "\u91CD\u65B0\u751F\u6210\u5C06\u521B\u5EFA\u65B0\u8FD0\u884C\uFF0C\u4E0D\u8986\u76D6\u4EBA\u5DE5\u4FEE\u6539\u7A3F", onClick: () => skillsApi("runs/regenerate", { parentRunId: r.runId }).then(load).catch(() => {
      }) }, "\u91CD\u65B0\u751F\u6210")
    ))
  );
}

// plugins/dsh-engine/skills/client-source.js
var h3 = import_react3.default.createElement;
var { useEffect: useEffect3, useState: useState3 } = import_react3.default;
function LocalInstallPanel({ refresh }) {
  const [path, setPath] = useState3(""), [preview, setPreview] = useState3(null), [job, setJob] = useState3(null), [error, setError] = useState3(""), [busy, setBusy] = useState3(false);
  const act = async (work) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const pick = () => act(async () => {
    const bridge = window.dsGui;
    if (!bridge || typeof bridge.pickSkillInstallSource !== "function") throw new Error("\u5F53\u524D\u58F3\u4E0D\u652F\u6301\u9009\u62E9\u6280\u80FD\u5305\uFF0C\u8BF7\u76F4\u63A5\u8F93\u5165\u672C\u673A\u8DEF\u5F84");
    const result = await bridge.pickSkillInstallSource();
    if (!result || result.canceled || !result.path) return;
    setPath(result.path);
    setPreview(null);
    setJob(null);
  });
  const runPreview = () => act(async () => {
    setPreview(await skillsApi("preview", { path }));
    setJob(null);
  });
  const startInstall = () => act(async () => {
    const started = await skillsApi("install-jobs/start", { sourcePath: path });
    setPreview(null);
    setJob({ jobId: started.jobId, status: started.status, stages: [], error: null, installed: null });
  });
  useEffect3(() => {
    if (!job?.jobId) return;
    let alive = true;
    const timer = setInterval(async () => {
      try {
        const value = await skillsApi("install-jobs/status", { jobId: job.jobId });
        if (!alive || !value.job) return;
        setJob(value.job);
        if (["completed", "failed", "interrupted"].includes(value.job.status)) {
          clearInterval(timer);
          if (value.job.status === "completed") await refresh();
        }
      } catch (e) {
        if (alive) setError("\u8F6E\u8BE2\u5931\u8D25\uFF1A" + e.message);
      }
    }, 2e3);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [job?.jobId]);
  const stageText = job ? [job.status, ...job.stages || []].filter((v, i, all) => all.indexOf(v) === i).join(" \u2192 ") : "";
  return h3(
    "details",
    { "data-skills-local-import": "", style: { marginBlock: 12 } },
    h3("summary", null, "\u672C\u673A\u76EE\u5F55\u5BFC\u5165\uFF08\u9884\u89C8 \u2192 \u5F02\u6B65\u5B89\u88C5\uFF09"),
    h3(
      "div",
      { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBlock: 8 } },
      h3("input", { "aria-label": "\u6280\u80FD\u5305\u8DEF\u5F84", placeholder: "\u672C\u673A\u6280\u80FD\u76EE\u5F55\u6216 .zip \u7EDD\u5BF9\u8DEF\u5F84", value: path, disabled: busy, onChange: (e) => setPath(e.target.value), style: { ...control, flex: 1, minWidth: 220 } }),
      h3("button", { type: "button", disabled: busy, style: control, onClick: pick }, "\u9009\u62E9\u76EE\u5F55/ZIP"),
      h3("button", { type: "button", disabled: busy || !path, style: control, onClick: runPreview }, "\u9884\u89C8"),
      h3("button", { type: "button", disabled: busy || !path, style: control, onClick: startInstall }, "\u5F00\u59CB\u5B89\u88C5")
    ),
    preview && h3(
      "div",
      { "data-skills-preview": "", style: { fontSize: 12, background: "var(--ds-surface-subtle)", padding: 8, borderRadius: 6 } },
      h3("p", { style: { margin: "0 0 4px" } }, "\u540D\u79F0 " + (preview.title || preview.name) + " \xB7 \u7248\u672C " + (preview.version || "?") + " \xB7 \u6587\u4EF6 " + preview.fileCount + " \u4E2A \xB7 \u6E20\u9053\u58F0\u660E " + (preview.channelDeclared ? "\u6709" : "\u65E0") + (preview.shadowsInstalled ? " \xB7 \u540C\u540D\u5DF2\u88C5\uFF08\u88C5\u4E0A\u5373\u8986\u76D6\uFF09" : "")),
      h3("p", { style: { margin: "0 0 4px", color: "var(--ds-text-muted)" } }, "\u98CE\u9669\uFF1Ahooks " + preview.risks.riskHints.hooks + " \xB7 \u811A\u672C " + preview.risks.scripts.count + " \xB7 \u53EF\u6267\u884C " + preview.risks.riskHints.executables + " \xB7 \u5916\u94FE " + preview.risks.riskHints.externalUrls),
      h3("details", null, h3("summary", null, "\u6587\u4EF6\u6E05\u5355\uFF08\u524D 20 \u9879\uFF09"), ...(preview.files || []).slice(0, 20).map((file) => h3("div", { key: file.relative }, file.relative + (file.isScript ? "\uFF08\u811A\u672C\uFF09" : ""))))
    ),
    job && h3(
      "p",
      { "data-skills-install-job": "", role: "status", style: { fontSize: 12 } },
      "\u5B89\u88C5\u4F5C\u4E1A " + job.jobId.slice(0, 8) + "\uFF1A" + stageText + (job.error ? " \xB7 " + job.error : "") + (job.installed ? " \xB7 \u5DF2\u88C5 " + job.installed.skillName : "")
    ),
    error && h3("p", { role: "alert", style: { fontSize: 12 } }, error)
  );
}
function ImportedAssetsPanel({ insertApplicationDraft }) {
  const [rows, setRows] = useState3(null), [error, setError] = useState3(""), [notice, setNotice] = useState3(""), [busy, setBusy] = useState3(false);
  const load = async () => setRows((await skillsApi("assets/list")).assets || []);
  useEffect3(() => {
    let alive = true;
    load().catch((e) => {
      if (alive) setError(e.message);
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
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const run = (row) => act(async () => {
    const result = await skillsApi("assets/prepare-role-turn", { assetId: row.assetId, jurisdiction: (row.jurisdictions || [])[0] || "" });
    if (insertApplicationDraft) insertApplicationDraft(result.instructions);
    setNotice("\u5DF2\u6309 " + row.assetId + " v" + row.revision + " \u751F\u6210\u6267\u884C\u6307\u4EE4");
  });
  const copy = (row) => act(async () => {
    const result = await skillsApi("assets/copy", { assetId: row.assetId });
    setNotice("\u5DF2\u53E6\u5B58\u526F\u672C " + result.assetId + "\uFF08\u539F\u8D44\u4EA7\u672A\u6539\u52A8\uFF09");
  });
  return h3(
    "details",
    { "data-skills-imported-assets": "", style: { marginBlock: 12 } },
    h3("summary", null, "\u8D44\u4EA7\u533A \xB7 \u5DF2\u5BFC\u5165\u5DE5\u4F5C\u6D41\u5305 " + (rows ? rows.length : "\u2026")),
    notice && h3("p", { role: "status", style: { fontSize: 12 } }, notice),
    error && h3("p", { role: "alert", style: { fontSize: 12 } }, error),
    rows !== null && rows.length === 0 && h3("p", { style: { fontSize: 12, color: "var(--ds-text-muted)" } }, "\u8FD8\u6CA1\u6709\u5BFC\u5165\u7684\u5DE5\u4F5C\u6D41\u5305\u3002"),
    (rows || []).map((row) => h3(
      "div",
      { key: row.assetId, style: { borderTop: "1px solid var(--ds-border)", padding: "8px 0", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
      h3("strong", { style: { fontSize: 13 } }, row.title),
      h3("span", { style: { fontSize: 11, color: "var(--ds-text-muted)" } }, row.assetId + " \xB7 " + row.packId),
      h3("span", { style: { fontSize: 11, background: "var(--ds-surface-subtle)", padding: "2px 6px", borderRadius: 4 } }, "owner " + (row.owner || "read/edit")),
      h3("span", { style: { fontSize: 11, background: row.readOnly ? "var(--ds-surface-subtle)" : "transparent", padding: "2px 6px", borderRadius: 4 } }, row.readOnly ? "read \u53EA\u8BFB\u5171\u4EAB" : "\u53EF\u7F16\u8F91"),
      ...(row.jurisdictions || []).map((tag) => h3("span", { key: tag, "data-jurisdiction": tag, style: { fontSize: 11, border: "1px solid var(--ds-border)", padding: "1px 6px", borderRadius: 4 } }, "jurisdiction " + tag)),
      h3("span", { style: { flex: 1 } }),
      h3("button", { type: "button", disabled: busy, style: control, onClick: () => run(row) }, "\u6267\u884C"),
      h3("button", { type: "button", disabled: busy, style: control, onClick: () => copy(row) }, "\u53E6\u5B58\u526F\u672C"),
      row.readOnly && h3("span", { style: { fontSize: 11, color: "var(--ds-text-muted)" } }, "\u53EA\u8BFB\u5171\u4EAB\uFF1A\u53EF\u6267\u884C/\u53E6\u5B58\u526F\u672C\uFF0C\u4E0D\u53EF\u6539\u539F\u8D44\u4EA7")
    ))
  );
}
function SkillRow({ skill, own, busy, insertApplicationDraft, materialsOpen, setMaterialsOpen, act }) {
  const hints = own?.riskHints;
  return h3(
    "div",
    null,
    h3(
      "div",
      { style: { borderTop: "1px solid var(--ds-border)", padding: "16px 0", display: "flex", gap: 20, alignItems: "start", justifyContent: "space-between" } },
      h3(
        "div",
        { style: { minWidth: 0 } },
        h3("strong", { style: { fontSize: 14 } }, skill.name),
        skill.hidden === true && h3("span", { style: { marginLeft: 8, fontSize: 11, color: "var(--ds-text-muted)", background: "var(--ds-surface-subtle)", padding: "2px 8px", borderRadius: 4 } }, "\u5DF2\u9690\u85CF"),
        h3("p", { style: { fontSize: 13, lineHeight: 1.7, color: "var(--ds-text-muted)", margin: "6px 0", overflowWrap: "anywhere" } }, skill.description || "\u6B64\u6280\u80FD\u672A\u63D0\u4F9B\u8BF4\u660E\u3002"),
        h3("span", { style: { fontSize: 11, color: "var(--ds-text-muted)" } }, skill.id),
        own && h3(
          "div",
          { style: { display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap", alignItems: "center" } },
          h3("button", { type: "button", "data-insert-skill-ref": skill.id, disabled: busy || typeof insertApplicationDraft !== "function", style: control, onClick: () => insertApplicationDraft("$" + skill.id) }, "\u63D2\u5165\u5F15\u7528"),
          h3("button", { type: "button", disabled: busy, style: control, onClick: () => {
            const title = window.prompt("\u65B0\u6807\u9898", own.title || skill.name);
            if (title && title.trim()) act(() => skillsApi("rename", { name: own.name, title: title.trim() }));
          } }, "\u91CD\u547D\u540D"),
          h3("button", { type: "button", disabled: busy, style: control, onClick: () => act(async () => {
            const value = await skillsApi("export", { name: own.name });
            downloadZip(own.name, value.zip);
          }) }, "\u5BFC\u51FA ZIP"),
          h3("button", { type: "button", "aria-label": "\u6750\u6599" + skill.name, style: control, onClick: () => setMaterialsOpen(materialsOpen === skill.id ? null : skill.id) }, materialsOpen === skill.id ? "\u6536\u8D77\u6750\u6599" : "\u6750\u6599"),
          own.scripts && h3(
            "label",
            { style: { display: "flex", gap: 6, alignItems: "center", fontSize: 13 } },
            h3("input", { type: "checkbox", "aria-label": "\u811A\u672C\u6388\u6743" + skill.name, disabled: busy, checked: own.scriptsAuthorized === true, onChange: (e) => act(() => skillsApi("authorize", { name: own.name, scriptsAuthorized: e.target.checked })) }),
            "\u811A\u672C\u6388\u6743"
          ),
          hints && h3("span", { style: { fontSize: 11, color: "var(--ds-text-muted)" } }, `hooks ${hints.hooks} \xB7 \u811A\u672C ${own.scripts?.count ?? 0} \xB7 \u5916\u94FE ${hints.externalUrls}`)
        )
      ),
      h3(
        "label",
        { style: { display: "flex", gap: 8, alignItems: "center", flexShrink: 0, fontSize: 13 } },
        own && h3(
          "label",
          { style: { display: "flex", gap: 4, alignItems: "center", marginRight: 8 } },
          h3("input", { type: "checkbox", "aria-label": "\u9690\u85CF" + skill.name, disabled: busy, checked: skill.hidden === true, onChange: (e) => act(() => skillsApi("hidden", { name: own.name, hidden: e.target.checked })) }),
          "\u9690\u85CF"
        ),
        h3("input", { type: "checkbox", "aria-label": "\u542F\u7528" + skill.name, disabled: busy, checked: skill.enabled !== false, onChange: (e) => act(() => api("activation", { id: skill.id, enabled: e.target.checked })) }),
        skill.enabled === false ? "\u5DF2\u5173\u95ED" : "\u5DF2\u542F\u7528"
      )
    ),
    own && materialsOpen === skill.id && h3(SkillMaterials, { skillName: own.name }),
    h3(RunsTelemetryRow, { catalogId: skill.id })
  );
}
function SkillsPanel({ insertApplicationDraft, activeThreadId } = {}) {
  const [data, setData] = useState3(null), [installed, setInstalled] = useState3(null), [query, setQuery] = useState3("");
  const [busy, setBusy] = useState3(false), [error, setError] = useState3(""), [showHidden, setShowHidden] = useState3(false);
  const [mode, setMode] = useState3("on"), [materialsOpen, setMaterialsOpen] = useState3(null);
  const load = async () => {
    const [list, state] = await Promise.all([api("list"), skillsApi("state")]);
    setData(list);
    setInstalled(state);
  };
  useEffect3(() => {
    let alive = true;
    load().catch((e) => {
      if (alive) setError(e.message);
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
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const installOf = (skill) => (installed?.skills || []).find((entry) => entry.name === skill.name || entry.name === skill.id);
  const skills = (data?.skills || []).filter((skill) => [skill.name, skill.id, skill.description].some((v) => String(v || "").toLowerCase().includes(query.toLowerCase()))).filter((skill) => showHidden || skill.hidden !== true);
  return h3(
    "section",
    { "data-skills-panel": "", style: { font: "inherit", color: "var(--ds-text)", maxWidth: 960, margin: "auto", padding: 24 } },
    h3(Methods, { key: activeThreadId, sessionId: activeThreadId, insertApplicationDraft, refresh: load, state: installed, showHidden }),
    h3(WorkflowSharesAndPacksPanel, { skills: data?.skills || [] }),
    h3(ImportedAssetsPanel, { insertApplicationDraft }),
    h3(LocalInstallPanel, { refresh: load }),
    h3(
      "div",
      { style: { display: "flex", justifyContent: "space-between", gap: 16, alignItems: "center" } },
      h3("div", null, h3("h2", { style: { fontSize: 18, margin: "0 0 8px" } }, "\u672C\u673A\u6280\u80FD"), h3("p", { style: { fontSize: 13, color: "var(--ds-text-muted)", margin: 0 } }, "\u542F\u505C\u6CBF\u540C\u4E00\u6280\u80FD\u76EE\u5F55\u751F\u6548\u3002\u5173\u95ED\u540E\u4E0D\u4F1A\u81EA\u52A8\u6CE8\u5165\uFF0C\u4E5F\u4E0D\u80FD\u7531\u52A0\u8F7D\u5DE5\u5177\u91CD\u65B0\u542F\u7528\u3002")),
      h3(
        "div",
        { style: { display: "flex", gap: 8, alignItems: "center", flexShrink: 0 } },
        h3(
          "label",
          { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 13 } },
          "\u6CE8\u5165\u6A21\u5F0F",
          h3(
            "select",
            { "aria-label": "\u6CE8\u5165\u6A21\u5F0F", value: mode, disabled: busy, onChange: (e) => {
              const next = e.target.value;
              setMode(next);
              act(() => api("activation", { mode: next }));
            }, style: control },
            h3("option", { value: "on" }, "on"),
            h3("option", { value: "dry" }, "dry"),
            h3("option", { value: "off" }, "off")
          )
        ),
        h3("label", { style: { display: "flex", gap: 4, alignItems: "center", fontSize: 13 } }, h3("input", { type: "checkbox", "aria-label": "\u67E5\u770B\u9690\u85CF", disabled: busy, checked: showHidden, onChange: (e) => setShowHidden(e.target.checked) }), "\u67E5\u770B\u9690\u85CF"),
        h3("button", { type: "button", disabled: busy, onClick: () => act(() => api("refresh", {})), style: control }, "\u5237\u65B0\u6280\u80FD")
      )
    ),
    h3(DistillWizard, { onAdopted: load }),
    error && h3("p", { role: "alert", style: { background: "var(--ds-surface-subtle)", padding: 12 } }, error),
    h3("label", { style: { display: "block", margin: "20px 0 8px", fontSize: 13 } }, "\u641C\u7D22\u6280\u80FD", h3("input", { "aria-label": "\u641C\u7D22\u6280\u80FD", value: query, onChange: (e) => setQuery(e.target.value), style: { ...control, width: "100%", boxSizing: "border-box", marginTop: 8 } })),
    h3("p", { style: { fontSize: 12, color: "var(--ds-text-muted)", margin: "0 0 16px" } }, "\u5916\u90E8\u5019\u9009\u6280\u80FD\u53EA\u4F5C\u53C2\u8003\uFF0C\u5B89\u88C5\u4E00\u5F8B\u8D70\u672C\u673A\u5BFC\u5165\u3002"),
    data ? h3("p", { style: { fontSize: 12, color: "var(--ds-text-muted)" } }, `\u5171 ${data.skills.length} \u9879\uFF0C\u5DF2\u542F\u7528 ${data.skills.filter((skill) => skill.enabled !== false).length} \u9879`) : !error && h3("p", { role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u672C\u673A\u6280\u80FD\u2026"),
    data && !skills.length && h3("p", { style: { padding: "24px 0", color: "var(--ds-text-muted)" } }, data.skills.length ? "\u6CA1\u6709\u5339\u914D\u7684\u6280\u80FD\u3002" : "\u5C1A\u672A\u53D1\u73B0\u6280\u80FD\u3002\u6280\u80FD\u5305\u7684\u5B89\u88C5\u4E0E\u5BFC\u5165\u4F7F\u7528\u73B0\u6709\u63D2\u4EF6\u7BA1\u7406\u5165\u53E3\u3002"),
    skills.map((skill) => h3(SkillRow, { key: skill.id, skill, own: installOf(skill), busy, insertApplicationDraft, materialsOpen, setMaterialsOpen, act })),
    data?.validationErrors?.length > 0 && h3("p", { role: "note", style: { fontSize: 12, color: "var(--ds-text-muted)" } }, `${data.validationErrors.length} \u9879\u6280\u80FD\u672A\u901A\u8FC7\u539F\u76EE\u5F55\u6821\u9A8C\uFF0C\u672A\u4F5C\u4E3A\u53EF\u7528\u6280\u80FD\u5217\u51FA\u3002`)
  );
}
var ROLE_METHODS = [
  { catalogId: "legal-case-analysis", label: "\u4E3B\u52A9\u624B\u5206\u6790", role: "primary" },
  { catalogId: "document_drafting", label: "\u6587\u4E66\u8D77\u8349", role: "draft" },
  { catalogId: "evidence_evaluation", label: "\u8BC1\u636E\u68B3\u7406", role: "evidence" },
  { catalogId: "case_retrieval", label: "\u5224\u4F8B\u68C0\u7D22", role: "precedent" },
  { catalogId: "legal_research", label: "\u6CD5\u89C4\u7814\u7A76", role: "statute" },
  { catalogId: "legal_time_management", label: "\u65E5\u7A0B\u671F\u9650", role: "schedule" }
];
var DOC_WORKER_VARIANTS = [
  { id: "case-context-overview", catalogId: "legal-case-analysis", label: "\u6848\u4EF6\u5168\u8C8C\u6982\u89C8" },
  { id: "case-summary", catalogId: "legal-case-analysis", label: "\u6848\u60C5\u6458\u8981" },
  { id: "complaint-draft", catalogId: "document_drafting", label: "\u8D77\u8BC9\u72B6\u8349\u7A3F\uFF08\u542B\u501F\u8D37\uFF09" },
  { id: "contract-review-opinion", catalogId: "contract_risk_review", label: "\u5408\u540C\u5BA1\u67E5\u610F\u89C1\u4E66" },
  { id: "defense-draft", catalogId: "document_drafting", label: "\u7B54\u8FA9\u72B6\u8349\u7A3F" },
  { id: "due-diligence-report", catalogId: "due_diligence", label: "\u5C3D\u804C\u8C03\u67E5\u62A5\u544A" },
  { id: "lawyer-letter", catalogId: "document_drafting", label: "\u5F8B\u5E08\u51FD" },
  { id: "legal-document-formatting", catalogId: "document_drafting", label: "\u6587\u4E66\u6392\u7248\u89C4\u8303" },
  { id: "legal-risk-alert", catalogId: "legal_risk_assessment", label: "\u6CD5\u5F8B\u98CE\u9669\u63D0\u793A\u51FD" },
  { id: "missing-materials", catalogId: "evidence_evaluation", label: "\u7F3A\u5931\u6750\u6599\u6E05\u5355" },
  { id: "representation-outline", catalogId: "document_drafting", label: "\u4EE3\u7406\u610F\u89C1\u63D0\u7EB2" },
  { id: "timeline", catalogId: "fact_extraction", label: "\u6848\u4EF6\u65F6\u95F4\u7EBF" },
  { id: "trial-outline", catalogId: "litigation-prep", label: "\u5EAD\u5BA1\u63D0\u7EB2" },
  { id: "trial-wakeup", catalogId: "litigation-prep", label: "\u5EAD\u524D\u5524\u9192\u5E95\u7A3F" }
];
function registerMethodPicker({ input = "", setInput, onActiveMethodChange } = {}) {
  const [activeMethod, setActiveMethod] = useState3(null);
  const select = (item) => {
    const token = "$" + item.catalogId + " " + item.label;
    if (typeof setInput === "function") {
      setInput((prev) => {
        const base = typeof prev === "string" ? prev : String(input || "");
        return base.trim() ? token + "\n" + base : token;
      });
    }
    setActiveMethod(item);
    onActiveMethodChange?.(item);
  };
  const resetNormal = () => {
    setActiveMethod(null);
    onActiveMethodChange?.(null);
  };
  return h3(
    "section",
    { "data-p05-w20-method-picker": "1", style: { padding: 12, border: "1px solid var(--ds-border)", borderRadius: 6, marginBlock: 8 } },
    h3(
      "div",
      { style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
      h3("strong", null, "\u65B9\u6CD5\u4E0E\u6280\u80FD\u53D8\u4F53\u9009\u62E9\uFF08\u53EA\u586B\u8349\u7A3F\uFF0C\u4E0D\u81EA\u52A8\u53D1\u9001\uFF09"),
      activeMethod ? h3("span", { "data-active-method": activeMethod.catalogId, role: "status" }, "\u5F53\u524D\u65B9\u6CD5\uFF1A" + activeMethod.label) : h3("span", { "data-active-method": "normal", role: "status" }, "\u5F53\u524D\u65B9\u6CD5\uFF1A\u666E\u901A\u95EE\u7B54"),
      activeMethod && h3("button", { type: "button", style: control, onClick: resetNormal }, "\u5207\u56DE\u666E\u901A\u95EE\u7B54")
    ),
    h3(
      "div",
      { style: { display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 } },
      ROLE_METHODS.map((m) => h3("button", { key: m.catalogId, type: "button", style: control, "data-role-method": m.catalogId, onClick: () => select(m) }, m.label))
    ),
    h3(
      "details",
      { style: { marginTop: 8 } },
      h3("summary", null, "14 \u4E2A\u5DE5\u4F5C\u7A3F\u4E0E\u6A21\u677F\u53D8\u4F53\uFF08DocRef references/doc-practice\uFF09"),
      h3(
        "div",
        { style: { display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 } },
        DOC_WORKER_VARIANTS.map((v) => h3("button", { key: v.id, type: "button", style: control, "data-doc_worker-variant": v.id, onClick: () => select(v) }, v.label))
      )
    )
  );
}
var client_source_default = {
  name: "juscite-skills-client",
  inject: ["slots"],
  registerMethodPicker,
  ROLE_METHODS,
  DOC_WORKER_VARIANTS,
  DistillWizard,
  RunsTelemetryRow,
  DISTILL_REASON_LABELS,
  apply(ctx) {
    ctx.slots.register({ name: "sidebar.pages", key: "skills-catalog", id: "skills-catalog", scope: "application", category: "knowledge", label: "\u672C\u673A\u6280\u80FD", order: 40 }, (props) => h3(SkillsPanel, props));
    ctx.slots.register({ name: "sidebar.pages", key: "skills-quick-actions", id: "skills-quick-actions", scope: "application", category: "knowledge", label: "\u5FEB\u6377\u52A8\u4F5C", order: 41 }, (props) => h3(QuickActionsPanel, props));
  }
};

const __plugin=module.exports.default??module.exports;return __plugin;}});
