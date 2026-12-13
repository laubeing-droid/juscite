window.__ModuleLoader__.load({id:"juscite-knowledge-client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/knowledge/client/knowledge-client-source.js
var knowledge_client_source_exports = {};
__export(knowledge_client_source_exports, {
  default: () => knowledge_client_source_default,
  verifyQuote: () => verifyQuote
});
module.exports = __toCommonJS(knowledge_client_source_exports);

// plugins/dsh-engine/flow/quote-back.mjs
var QUOTE_BACK_SEVERITY = Object.freeze({ pass: 0, unclear: 1, mismatch: 2, fabricated: 3 });
var PUNCT_FOLD = /* @__PURE__ */ new Map([
  ["\uFF0C", ","],
  ["\u3001", ","],
  ["\u3002", "."],
  ["\uFF1B", ";"],
  ["\uFF1A", ":"],
  ["\uFF08", "("],
  ["\uFF09", ")"],
  ["\uFF01", "!"],
  ["\uFF1F", "?"],
  ["\u300A", "<"],
  ["\u300B", ">"],
  ["\u3010", "["],
  ["\u3011", "]"],
  ["\u3014", "["],
  ["\u3015", "]"],
  ["\u300C", '"'],
  ["\u300D", '"'],
  ["\u300E", '"'],
  ["\u300F", '"'],
  ["\u201C", '"'],
  ["\u201D", '"'],
  ["\u2018", "'"],
  ["\u2019", "'"],
  ["\uFF0D", "-"],
  ["\uFF5E", "~"],
  ["\u3000", ""]
]);
function normalizeQuoteText(text) {
  let s = String(text ?? "");
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0);
    let c = ch;
    if (PUNCT_FOLD.has(ch)) c = PUNCT_FOLD.get(ch);
    else if (code >= 65281 && code <= 65374) c = String.fromCharCode(code - 65248);
    if (/\s/u.test(c)) continue;
    out += c;
  }
  return out;
}

// plugins/dsh-engine/knowledge/client/knowledge-client-source.js
function verifyQuote(value, quote, candidate = false) {
  const needle = normalizeQuoteText(quote);
  if (!needle) return { status: "fabricated" };
  if (typeof value !== "string" || !value.trim()) return { status: "unavailable" };
  let text = "";
  const spans = [];
  for (let offset = 0; offset < value.length; ) {
    const character = String.fromCodePoint(value.codePointAt(offset));
    const folded = normalizeQuoteText(character);
    for (let i = 0; i < folded.length; i++) spans.push([offset, offset + character.length]);
    text += folded;
    offset += character.length;
  }
  const start = text.indexOf(needle);
  if (start < 0) return { status: "mismatch" };
  if (text.indexOf(needle, start + 1) >= 0) return { status: "ambiguous" };
  if (candidate) return { status: "candidate" };
  return { status: "exact", charStart: spans[start][0], charEnd: spans[start + needle.length - 1][1] };
}
var React = require("react");
var h = React.createElement;
var useState = React.useState;
var useEffect = React.useEffect;
var useRef = React.useRef;
var useCallback = React.useCallback;
var API = "/v1/dsh/plugin-api/api/juscite-knowledge";
var SLOT_DECL = { name: "sidebar.pages", key: "juscite-knowledge", id: "knowledge-page", scope: "application", category: "materials", order: 20, label: "\u77E5\u8BC6\u5E93" };
function rt(path, method, body) {
  var dsGui = typeof window !== "undefined" && window.dsGui ? window.dsGui : null;
  if (!dsGui || typeof dsGui.runtimeRequest !== "function") {
    return Promise.reject(new Error("knowledge_client: \u58F3\u6865 window.dsGui \u4E0D\u5728\u4F4D\uFF08\u975E\u5BBF\u4E3B\u9875\u73AF\u5883\uFF09"));
  }
  return Promise.resolve().then(function() {
    return dsGui.runtimeRequest(path, method, body === void 0 ? void 0 : JSON.stringify(body));
  }).then(function(result) {
    var parsed = null;
    try {
      parsed = result && result.body ? JSON.parse(result.body) : null;
    } catch (e) {
      parsed = null;
    }
    if (!result || !result.ok) {
      throw new Error(parsed && parsed.error || result && result.body || "\u8BF7\u6C42\u5931\u8D25\uFF1A" + (result && result.status));
    }
    return parsed;
  });
}
function api(suffix, body) {
  return rt(API + suffix, "POST", body || {});
}
function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function markSourceReferences(answer) {
  return String(answer || "").replace(/\[来源\s*(\d+)\](?!\()/g, function(_m, n) {
    return "[\u6765\u6E90 " + n + "](#knowledge-source-" + n + ")";
  });
}
function renderMarkdown(text) {
  var escaped = escapeHtml(markSourceReferences(text));
  var fences = [];
  escaped = escaped.replace(/```[\s\S]*?```/g, function(m) {
    fences.push(m.replace(/^```[a-z]*\n?/i, "").replace(/```$/, ""));
    return "\0FENCE" + (fences.length - 1) + "\0";
  });
  escaped = escaped.replace(/\[来源\s*(\d+)\]\(#knowledge-source-\d+\)/g, function(_m, n) {
    return '<a href="#" data-kb-source-link="" data-kb-source-ref="' + n + '">[\u6765\u6E90 ' + n + "]</a>";
  });
  escaped = escaped.replace(/`([^`\n]+)`/g, function(_m, code) {
    return "<code>" + code + "</code>";
  });
  escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, function(_m, b) {
    return "<strong>" + b + "</strong>";
  });
  escaped = escaped.replace(/^#{1,6}\s+(.+)$/gm, function(_m, title) {
    return "<strong>" + title + "</strong>";
  });
  escaped = escaped.replace(/\u0000FENCE(\d+)\u0000/g, function(_m, i) {
    return '<pre data-kb-fence="">' + fences[Number(i)] + "</pre>";
  });
  return escaped;
}
function parseFrontmatterSources(content) {
  var m = String(content || "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return [];
  var out = [];
  var sm = m[1].match(/^sources:\s*\[([^\]]*)\]/m);
  if (sm) {
    sm[1].split(",").forEach(function(piece) {
      var name = piece.trim().replace(/^["']|["']$/g, "");
      if (name) out.push(name);
    });
    return out;
  }
  var lines = m[1].match(/^sources:\s*$/m);
  if (lines) {
    var rest = m[1].slice(m[1].indexOf(lines[0]) + lines[0].length).split(/\r?\n/);
    for (var i = 0; i < rest.length; i++) {
      var lm = rest[i].match(/^\s*-\s*(.+)$/);
      if (!lm) break;
      out.push(lm[1].trim().replace(/^["']|["']$/g, ""));
    }
  }
  return out;
}
function pageTextOf(item) {
  if (!item) return "";
  return String(item.content ?? item.text ?? item.body ?? "");
}
var recentSourceMap = {};
var debugUploadRef = null;
var debugSendRef = null;
var debugLog = [];
function dlog(entry) {
  debugLog.push(Object.assign({ t: (/* @__PURE__ */ new Date()).toISOString().slice(11, 23) }, entry));
  if (debugLog.length > 60) debugLog.shift();
}
function setRecentSourceMap(map) {
  recentSourceMap = map || {};
}
var TEXT_EXTS = [".md", ".markdown", ".txt", ".text", ".html", ".htm", ".json", ".csv", ".log", ".xml", ".yml", ".yaml"];
function isTextFile(name) {
  var lower = String(name || "").toLowerCase();
  return TEXT_EXTS.some(function(ext) {
    return lower.endsWith(ext);
  });
}
function svg(paths, size) {
  return h("svg", {
    viewBox: "0 0 24 24",
    width: size || 14,
    height: size || 14,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    style: { flexShrink: 0 },
    "aria-hidden": true,
    dangerouslySetInnerHTML: { __html: paths }
  });
}
var I_UPLOAD = '<path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/>';
var I_FOLDER = '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>';
var I_DOC = '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v6h6"/>';
var I_SEARCH = '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>';
var I_CHAT = '<path d="M21 12a8 8 0 0 1-8 8H4l2.5-2.5A8 8 0 1 1 21 12z"/>';
var I_BACK = '<path d="m14 6-6 6 6 6"/>';
var I_SEND = '<path d="m3 11 18-8-8 18-2.5-7.5L3 11z"/>';
var I_BOOK = '<path d="M4 4h7a3 3 0 0 1 3 3v13a2.5 2.5 0 0 0-2.5-2.5H4V4z"/><path d="M20 4h-6v13.5"/>';
var C = {
  ink: "var(--ds-ink, var(--ds-text, inherit))",
  muted: "var(--ds-muted, var(--ds-text-muted, inherit))",
  faint: "var(--ds-faint, inherit)",
  border: "var(--ds-border, rgba(127,127,127,.35))",
  borderSoft: "var(--ds-border-muted, rgba(127,127,127,.22))",
  card: "var(--ds-card-soft, var(--ds-surface-card, transparent))",
  accent: "var(--ds-accent, #4b7bd6)",
  danger: "var(--ds-danger, #d05656)"
};
function Row(props) {
  return h(
    "div",
    {
      onClick: props.onClick,
      "data-kb-row": props.tag || "",
      style: {
        display: "flex",
        alignItems: "flex-start",
        gap: 6,
        width: "100%",
        textAlign: "left",
        padding: "7px 8px",
        borderRadius: 9,
        border: "1px solid " + C.borderSoft,
        background: C.card,
        cursor: props.onClick ? "pointer" : "default",
        minWidth: 0,
        boxSizing: "border-box"
      }
    },
    h("span", { style: { color: C.muted, marginTop: 1 } }, props.icon || svg(I_DOC)),
    h(
      "div",
      { style: { minWidth: 0, flex: 1 } },
      h("div", {
        style: { fontSize: 12.5, color: C.ink, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
      }, props.title),
      props.subtitle ? h("div", {
        style: { fontSize: 11, color: C.muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
      }, props.subtitle) : null
    )
  );
}
function TabButton(props) {
  var active = props.active;
  return h("button", {
    type: "button",
    onClick: props.onClick,
    "data-kb-tab": props.tag,
    style: {
      flex: 1,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      padding: "6px 0",
      fontSize: 12,
      borderRadius: 8,
      cursor: "pointer",
      border: "1px solid " + (active ? C.accent : C.borderSoft),
      background: active ? "color-mix(in srgb, " + C.accent + " 12%, transparent)" : "transparent",
      color: active ? C.accent : C.muted,
      fontWeight: active ? 600 : 400
    }
  }, props.icon, props.label);
}
function StatusPill(props) {
  var st = props.status;
  var text;
  var color;
  if (!st) {
    text = "\u72B6\u6001\u2026";
    color = C.muted;
  } else if (!st.ksOk) {
    text = "\u670D\u52A1\u4E0D\u53EF\u8FBE";
    color = C.danger;
  } else if (!st.wikiStatus) {
    text = "\u7A7A\u5E93";
    color = C.muted;
  } else {
    text = String(st.wikiStatus) + (st.pageCount != null ? " \xB7 " + st.pageCount + " \u9875" : "");
    color = st.wikiStatus === "ready" ? C.accent : st.wikiStatus === "failed" ? C.danger : C.muted;
  }
  return h("span", {
    "data-kb-wiki-status": "",
    style: {
      fontSize: 10.5,
      color,
      border: "1px solid " + C.borderSoft,
      borderRadius: 999,
      padding: "2px 8px",
      whiteSpace: "nowrap",
      maxWidth: "60%",
      overflow: "hidden",
      textOverflow: "ellipsis"
    }
  }, text);
}
function patrolBudgetLine(budgets) {
  if (!budgets) return "";
  return ["sources", "hits", "chars", "hops", "draftSteps"].map(function(key) {
    var b = budgets[key];
    if (!b) return "";
    return key + " " + b.used + "/" + b.limit + (b.truncated ? "\uFF08\u622A\u65AD\uFF09" : "");
  }).filter(Boolean).join(" \xB7 ");
}
function renderPatrolPanel(patrol) {
  var result = patrol && patrol.result;
  if (!result) return null;
  var gaps = result.gaps || {};
  var gapGroups = [
    { key: "emptySearch", label: "\u7A7A\u68C0\u7D22", items: gaps.emptySearch || [], fmt: function(g) {
      return "\u67E5\u8BE2\u300C" + g.query + "\u300D\u65E0\u547D\u4E2D";
    } },
    { key: "missingSources", label: "\u7F3A\u6765\u6E90\u9875", items: gaps.missingSources || [], fmt: function(g) {
      return (g.title || g.path) + "\uFF08" + g.path + "\uFF09";
    } },
    { key: "unresolvedLinks", label: "\u672A\u89E3\u6790\u94FE\u63A5", items: gaps.unresolvedLinks || [], fmt: function(g) {
      return "[[" + g.target + "]] \u2190 " + g.from;
    } },
    { key: "orphanCandidates", label: "\u5B64\u7ACB\u5019\u9009\uFF08\u62A5\u544A\u8303\u56F4\u5185\uFF09", items: gaps.orphanCandidates || [], fmt: function(g) {
      return (g.title || g.path) + "\uFF08" + g.path + "\uFF09";
    } },
    { key: "missingRawFiles", label: "\u58F0\u660E\u7684\u539F\u6587\u7F3A\u5931", items: gaps.missingRawFiles || [], fmt: function(g) {
      return g.filename;
    } }
  ];
  var needsReview = result.conflicts && result.conflicts.needsReview || [];
  var draftText = (result.draftSteps || []).map(function(s) {
    return "- " + s.instruction + " :: " + s.standard + "  \uFF08\u6765\u6E90\uFF1A" + s.source.path + "\uFF09";
  }).join("\n") || "";
  return h(
    "div",
    { "data-kb-patrol-panel": "", style: { display: "flex", flexDirection: "column", gap: 6, padding: "6px 2px" } },
    h("div", { style: { fontSize: 11, color: C.muted } }, "\u9884\u7B97\uFF1A" + patrolBudgetLine(result.budgets)),
    (result.degradedPaths || []).length > 0 ? h(
      "div",
      { "data-kb-patrol-degraded": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } },
      "\u8BFB\u53D6\u5931\u8D25\uFF1A" + result.degradedPaths.map(function(d) {
        return d.path;
      }).join("\u3001")
    ) : null,
    // 区 1：结果与预算
    h(
      "div",
      { "data-kb-patrol-results": "", style: { display: "flex", flexDirection: "column", gap: 3 } },
      h("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u7ED3\u679C\u4E0E\u9884\u7B97\uFF08" + (result.results || []).length + " \u6761\uFF09"),
      (result.results || []).map(function(r, i) {
        return h(
          "div",
          { key: "pr" + i, style: { fontSize: 11.5, color: C.ink, wordBreak: "break-all" } },
          (r.truncated ? "\u3010\u5DF2\u622A\u65AD\u3011" : "") + (r.title || r.path) + " \xB7 " + r.chars + " \u5B57\u7B26 \xB7 \u6765\u6E90 " + (r.sources || []).length + " \u4E2A"
        );
      })
    ),
    // 区 2：待复核关系
    h(
      "div",
      { "data-kb-patrol-conflicts": "", style: { display: "flex", flexDirection: "column", gap: 3 } },
      h("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u5F85\u590D\u6838\u5173\u7CFB\uFF08" + needsReview.length + "\uFF09"),
      needsReview.length === 0 ? h("div", { style: { fontSize: 11, color: C.muted } }, "\u65E0\u5F85\u590D\u6838\u5173\u7CFB\u3002") : null,
      needsReview.map(function(c, i) {
        return h(
          "div",
          { key: "pc" + i, "data-kb-patrol-needs-review": "", style: { fontSize: 11.5, color: C.ink, wordBreak: "break-all" } },
          "\u3010needs_review\u3011" + c.relation + "\uFF1A" + c.source.path + " \u21C4 " + c.target.path + "\uFF08\u4E24\u6761\u8BC1\u636E\u5E76\u5217\uFF0C\u5F85\u4EBA\u5DE5\u590D\u6838\uFF09"
        );
      })
    ),
    // 区 3：缺口
    h(
      "div",
      { "data-kb-patrol-gaps": "", style: { display: "flex", flexDirection: "column", gap: 3 } },
      h("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u7F3A\u53E3"),
      gapGroups.map(function(group) {
        return group.items.length === 0 ? null : h(
          "div",
          { key: group.key, "data-kb-patrol-gap": group.key, style: { fontSize: 11.5, color: C.ink, wordBreak: "break-all" } },
          group.label + "\uFF08" + group.items.length + "\uFF09\uFF1A" + group.items.map(group.fmt).join("\uFF1B")
        );
      })
    ),
    // 区 4：步骤草稿（只有复制按钮）
    h(
      "div",
      { "data-kb-patrol-drafts": "", style: { display: "flex", flexDirection: "column", gap: 3 } },
      h("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u6B65\u9AA4\u8349\u7A3F\uFF08" + (result.draftSteps || []).length + "\uFF0C\u4EC5\u9884\u89C8\u4E0D\u5B89\u88C5\uFF09"),
      (result.draftSteps || []).length === 0 ? h("div", { style: { fontSize: 11, color: C.muted } }, "\u672A\u53D1\u73B0\u663E\u6027\u53EF\u6838\u5BF9\u6B65\u9AA4\u3002") : null,
      (result.draftSteps || []).map(function(s, i) {
        return h(
          "div",
          { key: "pd" + i, style: { fontSize: 11.5, color: C.ink, wordBreak: "break-all" } },
          i + 1 + ". " + s.instruction + " => " + s.standard + "\uFF08" + s.source.path + "\uFF09"
        );
      }),
      draftText ? h("button", {
        type: "button",
        "data-kb-patrol-copy": "",
        onClick: function() {
          var dsGui = typeof window !== "undefined" && window.dsGui ? window.dsGui : null;
          if (dsGui && typeof dsGui.clipboardWriteText === "function") {
            dsGui.clipboardWriteText(draftText);
            return;
          }
          try {
            navigator.clipboard.writeText(draftText);
          } catch (e) {
          }
        },
        style: { alignSelf: "flex-start", fontSize: 11, padding: "3px 10px", borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" }
      }, "\u590D\u5236") : null
    )
  );
}
function renderFeedbackButtons(feedback, fbForm, setFbForm, onSubmit, toggling) {
  if (!feedback || !feedback.receiptId) return null;
  var disabled = feedback.busy || feedback.done;
  var linesValue = function(key) {
    return fbForm[key] || "";
  };
  var setLines = function(key) {
    return function(e) {
      setFbForm(Object.assign({}, fbForm, { [key]: e.target.value }));
    };
  };
  return h(
    "div",
    { "data-kb-feedback": "", style: { display: "flex", flexDirection: "column", gap: 4, padding: "4px 2px" } },
    h("button", {
      type: "button",
      "data-kb-feedback-btn": "",
      disabled,
      onClick: toggling,
      style: { alignSelf: "flex-start", fontSize: 11, padding: "3px 10px", borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: disabled ? C.faint : C.ink, cursor: disabled ? "default" : "pointer" }
    }, feedback.done ? "\u5DF2\u63D0\u4EA4\u53CD\u9988" : "\u53CD\u9988"),
    feedback.duplicate ? h("div", { "data-kb-feedback-duplicate": "", style: { fontSize: 11, color: C.muted } }, "\u8BE5\u56DE\u6267\u5DF2\u63D0\u4EA4\u8FC7\u53CD\u9988\uFF0C\u4E0D\u4F1A\u91CD\u590D\u8BB0\u5F55\u3002") : null,
    feedback.error ? h("div", { "data-kb-feedback-error": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } }, feedback.error) : null,
    feedback.open && !feedback.done ? h(
      "div",
      { "data-kb-feedback-form": "", style: { display: "flex", flexDirection: "column", gap: 4, padding: 6, border: "1px solid " + C.borderSoft, borderRadius: 8 } },
      h("input", {
        value: fbForm.outcome,
        "data-kb-feedback-outcome": "",
        onChange: function(e) {
          setFbForm(Object.assign({}, fbForm, { outcome: e.target.value }));
        },
        placeholder: "\u7ED3\u679C\u5982\u4F55\uFF08\u6709\u5E2E\u52A9/\u65E0\u5E2E\u52A9/\u90E8\u5206\u6709\u5E2E\u52A9\u2026\uFF09",
        style: { height: 26, fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "0 6px" }
      }),
      h("textarea", {
        value: linesValue("observation"),
        "data-kb-feedback-observation": "",
        onChange: setLines("observation"),
        placeholder: "\u89C2\u5BDF\uFF08\u53EF\u9009\uFF0C\u22642000 \u5B57\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h("textarea", {
        value: linesValue("missing_knowledge"),
        "data-kb-feedback-missing-knowledge": "",
        onChange: setLines("missing_knowledge"),
        placeholder: "\u7F3A\u7684\u77E5\u8BC6\uFF08\u6BCF\u884C\u4E00\u6761\uFF0C\u53EF\u9009\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h("textarea", {
        value: linesValue("missing_sources"),
        "data-kb-feedback-missing-sources": "",
        onChange: setLines("missing_sources"),
        placeholder: "\u7F3A\u7684\u6765\u6E90\uFF08\u6BCF\u884C\u4E00\u6761\uFF0C\u53EF\u9009\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h("textarea", {
        value: linesValue("incorrect_relations"),
        "data-kb-feedback-incorrect-relations": "",
        onChange: setLines("incorrect_relations"),
        placeholder: "\u4E0D\u6B63\u786E\u7684\u5173\u7CFB\uFF08\u6BCF\u884C\u4E00\u6761\uFF0C\u53EF\u9009\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h("textarea", {
        value: linesValue("budget_failures"),
        "data-kb-feedback-budget-failures": "",
        onChange: setLines("budget_failures"),
        placeholder: "\u9884\u7B97\u4E0D\u8DB3\uFF08\u6BCF\u884C\u4E00\u6761\uFF0C\u53EF\u9009\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h("button", {
        type: "button",
        "data-kb-feedback-submit": "",
        disabled: feedback.busy,
        onClick: onSubmit,
        style: { alignSelf: "flex-start", fontSize: 11, padding: "3px 12px", borderRadius: 8, border: "1px solid " + C.accent, background: "color-mix(in srgb, " + C.accent + " 12%, transparent)", color: C.accent, cursor: feedback.busy ? "default" : "pointer" }
      }, feedback.busy ? "\u63D0\u4EA4\u4E2D\u2026" : "\u63D0\u4EA4\u53CD\u9988")
    ) : null
  );
}
function VoteBlock(props) {
  var wikiId = props.wikiId;
  var sumState = useState(null);
  var sum = sumState[0], setSum = sumState[1];
  var mineState = useState(null);
  var mine = mineState[0], setMine = mineState[1];
  var busyState = useState(false);
  var voteBusy = busyState[0], setVoteBusy = busyState[1];
  var errState = useState("");
  var voteError = errState[0], setVoteError = errState[1];
  var liveRefSum = useRef(true);
  var refresh = useCallback(function() {
    if (!wikiId) return;
    api("/votes/summary", { wiki_id: wikiId }).then(function(d) {
      if (liveRefSum.current) setSum({ up: d.up, down: d.down, score: d.score });
    }).catch(function() {
      if (liveRefSum.current) setSum(null);
    });
    api("/votes/mine", { wiki_id: wikiId }).then(function(d) {
      if (liveRefSum.current) setMine(d.vote || null);
    }).catch(function() {
      if (liveRefSum.current) setMine(null);
    });
  }, [wikiId]);
  useEffect(function() {
    liveRefSum.current = true;
    refresh();
    return function() {
      liveRefSum.current = false;
    };
  }, [refresh]);
  var cast = useCallback(function(vote) {
    if (!wikiId || voteBusy) return;
    setVoteBusy(true);
    setVoteError("");
    api("/votes", { wiki_id: wikiId, vote }).then(function() {
      if (liveRefSum.current) {
        setVoteBusy(false);
        refresh();
      }
    }).catch(function(err) {
      if (liveRefSum.current) {
        setVoteBusy(false);
        setVoteError(String(err && err.message ? err.message : err));
      }
    });
  }, [wikiId, voteBusy, refresh]);
  if (!wikiId) return null;
  var mineText = mine === "up" ? "\u6211\u7684\u7968\uFF1A\u8D5E\u6210" : mine === "down" ? "\u6211\u7684\u7968\uFF1A\u53CD\u5BF9" : "\u672A\u6295\u7968";
  return h(
    "div",
    { "data-kb-vote-block": "", style: { display: "flex", flexDirection: "column", gap: 4, paddingBottom: 8 } },
    h(
      "div",
      { style: { display: "flex", alignItems: "center", gap: 6 } },
      h("button", {
        type: "button",
        "data-kb-vote-up": "",
        disabled: voteBusy,
        onClick: function() {
          cast("up");
        },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 8, border: "1px solid " + (mine === "up" ? C.accent : C.borderSoft), background: mine === "up" ? "color-mix(in srgb, " + C.accent + " 12%, transparent)" : C.card, color: mine === "up" ? C.accent : C.ink, cursor: voteBusy ? "default" : "pointer" }
      }, "\u8D5E\u6210"),
      h("button", {
        type: "button",
        "data-kb-vote-down": "",
        disabled: voteBusy,
        onClick: function() {
          cast("down");
        },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 8, border: "1px solid " + (mine === "down" ? C.danger : C.borderSoft), background: mine === "down" ? "color-mix(in srgb, " + C.danger + " 12%, transparent)" : C.card, color: mine === "down" ? C.danger : C.ink, cursor: voteBusy ? "default" : "pointer" }
      }, "\u53CD\u5BF9"),
      h("button", {
        type: "button",
        "data-kb-vote-withdraw": "",
        disabled: voteBusy || !mine,
        onClick: function() {
          cast("none");
        },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: mine ? C.ink : C.faint, cursor: mine && !voteBusy ? "pointer" : "default" }
      }, "\u64A4\u7968"),
      h("span", { "data-kb-vote-mine": "", style: { fontSize: 11, color: C.muted } }, mineText)
    ),
    h(
      "div",
      { "data-kb-vote-summary": "", style: { fontSize: 11, color: C.muted } },
      sum ? "\u5408\u8BA1\uFF1A\u8D5E\u6210 " + sum.up + " \xB7 \u53CD\u5BF9 " + sum.down + " \xB7 \u5F97\u5206 " + sum.score : "\u5408\u8BA1\uFF1A\u2014"
    ),
    h("span", { "data-kb-vote-disclaimer": "", style: { fontSize: 10.5, color: C.faint } }, "\u4F7F\u7528\u53CD\u9988\uFF0C\u4E0D\u4EE3\u8868\u6743\u5A01\u6216\u73B0\u884C\u6709\u6548"),
    voteError ? h("div", { "data-kb-vote-error": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } }, voteError) : null
  );
}
function KnowledgeApp({ navigationTarget } = {}) {
  var tabState = useState("library");
  var tab = tabState[0], setTab = tabState[1];
  var stState = useState(null);
  var status = stState[0], setStatus = stState[1];
  var pagesState = useState([]);
  var pages = pagesState[0], setPages = pagesState[1];
  var busyState = useState(false);
  var busy = busyState[0], setBusy = busyState[1];
  var errState = useState("");
  var error = errState[0], setError = errState[1];
  var uploadState = useState(null);
  var uploading = uploadState[0], setUploading = uploadState[1];
  const [source, setSource] = useState({ caseId: "", materialId: "" }), [preview, setPreview] = useState(null);
  const [reading, setReading] = useState(false), readingRef = useRef(null);
  async function readStructured() {
    const request = { ...source, requestId: crypto.randomUUID() };
    readingRef.current = request;
    setReading(true);
    setPreview(null);
    try {
      const result = await api("/extract", request);
      if (readingRef.current === request) setPreview(result.result);
    } catch (error2) {
      if (readingRef.current === request) setPreview({ error: error2.message });
    } finally {
      if (readingRef.current === request) {
        readingRef.current = null;
        setReading(false);
      }
    }
  }
  async function cancelStructured() {
    const request = readingRef.current;
    if (!request) return;
    try {
      await api("/extract/cancel", request);
      if (readingRef.current === request) {
        readingRef.current = null;
        setReading(false);
        setPreview({ error: "\u672C\u6B21\u89E3\u6790\u5DF2\u53D6\u6D88" });
      }
    } catch (error2) {
      if (readingRef.current === request) setPreview({ error: error2.message });
    }
  }
  useEffect(() => () => {
    if (readingRef.current) {
      const request = readingRef.current;
      readingRef.current = null;
      api("/extract/cancel", request).catch(() => console.warn("\u89E3\u6790\u5DF2\u7ED3\u675F\u6216\u53D6\u6D88\u672A\u786E\u8BA4"));
    }
  }, []);
  var uploadMsgState = useState("");
  var uploadMsg = uploadMsgState[0], setUploadMsg = uploadMsgState[1];
  var distillState = useState("");
  var distill = distillState[0], setDistill = distillState[1];
  var detailState = useState(null);
  var detail = detailState[0], setDetail = detailState[1];
  var qState = useState("");
  var query = qState[0], setQuery = qState[1];
  var resultsState = useState(null);
  var results = resultsState[0], setResults = resultsState[1];
  var msgsState = useState([]);
  var messages = msgsState[0], setMessages = msgsState[1];
  var inputState = useState("");
  var input = inputState[0], setInput = inputState[1];
  var sendingState = useState(false);
  var sending = sendingState[0], setSending = sendingState[1];
  var chatErrState = useState("");
  var chatError = chatErrState[0], setChatError = chatErrState[1];
  var srcViewState = useState(null);
  var sourceView = srcViewState[0], setSourceView = srcViewState[1];
  var materialAnchor = navigationTarget?.materialAnchor;
  var sourceGeneration = useRef(0);
  useEffect(function() {
    if (!materialAnchor) return;
    var generation = ++sourceGeneration.current;
    var { caseId, sourceId: chunkId } = navigationTarget;
    var { revision, page, candidate } = materialAnchor;
    setSourceView({ title: "\u6750\u6599\u539F\u9875", pending: true });
    api("/materials/source-page", { caseId, chunkId, revision, page }).then(function(item) {
      if (generation !== sourceGeneration.current) return;
      if (item.chunkId !== chunkId || item.revision !== revision || item.page !== page) {
        setSourceView({ title: "\u6750\u6599\u539F\u9875", match: { status: "unavailable" } });
        return;
      }
      var quote = item.quote;
      var tentative = candidate || item.source !== "text-layer";
      var match = item.pdfBase64 ? { status: !normalizeQuoteText(quote) ? "fabricated" : item.source === "missing" ? "unavailable" : "pdf" } : verifyQuote(item.content, quote, tentative);
      var citation = match.status === "pdf" ? { quote, verify: (text, passage) => verifyQuote(text, passage, tentative) } : void 0;
      setSourceView({ ...item, match, citation });
    }).catch(function() {
      if (generation === sourceGeneration.current) setSourceView({ title: "\u6750\u6599\u539F\u9875", match: { status: "unavailable" } });
    });
    return function() {
      sourceGeneration.current++;
    };
  }, [navigationTarget, materialAnchor]);
  var threadIdRef = useRef(null);
  var fileInputRef = useRef(null);
  var folderInputRef = useRef(null);
  var liveRef = useRef(true);
  var onFilesChosenRef = useRef(null);
  var wikiIdRef = useRef(null);
  var wikiIdState = useState(null);
  var wikiId = wikiIdState[0], setWikiId = wikiIdState[1];
  var patrolState = useState({ busy: false, error: "", result: null });
  var patrol = patrolState[0], setPatrol = patrolState[1];
  var feedbackState = useState(null);
  var feedback = feedbackState[0], setFeedback = feedbackState[1];
  var fbFormState = useState({ outcome: "", observation: "", missing_knowledge: "", missing_sources: "", incorrect_relations: "", budget_failures: "" });
  var fbForm = fbFormState[0], setFbForm = fbFormState[1];
  useEffect(function() {
    liveRef.current = true;
    return function() {
      liveRef.current = false;
    };
  }, []);
  var refreshStatus = useCallback(function() {
    return api("/status", {}).then(function(data) {
      if (data && data.wiki && data.wiki.wiki_id) {
        wikiIdRef.current = data.wiki.wiki_id;
        setWikiId(data.wiki.wiki_id);
      }
      setStatus({ ksOk: Boolean(data && data.ks && data.ks.ok), wikiStatus: data && data.wiki ? data.wiki.status : null, pageCount: data && data.wiki ? data.wiki.page_count : null });
    });
  }, []);
  var refreshPages = useCallback(function() {
    return api("/pages/list", {}).then(function(data) {
      setPages(data && data.items || []);
    });
  }, []);
  useEffect(function() {
    refreshStatus().then(function() {
      return refreshPages();
    }).catch(function(err) {
      setError(String(err && err.message ? err.message : err));
    });
  }, [refreshStatus, refreshPages]);
  var pollDistill = useCallback(function() {
    setDistill("\u84B8\u998F\u4E2D\u2026");
    var tries = 0;
    var loop = function() {
      if (!liveRef.current) return;
      tries += 1;
      api("/status", {}).then(function(data) {
        setStatus({ ksOk: Boolean(data && data.ks && data.ks.ok), wikiStatus: data && data.wiki ? data.wiki.status : null, pageCount: data && data.wiki ? data.wiki.page_count : null });
        var st = data && data.wiki ? data.wiki.status : null;
        if (st === "ready") {
          setDistill("\u84B8\u998F\u5B8C\u6210");
          refreshPages().catch(function() {
          });
          return;
        }
        if (st === "failed") {
          setDistill("\u84B8\u998F\u5931\u8D25" + (data.wiki && data.wiki.error ? "\uFF1A" + data.wiki.error : ""));
          return;
        }
        if (tries >= 90) {
          setDistill("\u84B8\u998F\u8D85\u65F6\uFF08\u4ECD\u5728\u540E\u53F0\u7EE7\u7EED\uFF0C\u53EF\u7A0D\u540E\u624B\u52A8\u5237\u65B0\uFF09");
          return;
        }
        setTimeout(loop, 2e3);
      }).catch(function() {
        if (tries >= 90) {
          setDistill("\u84B8\u998F\u72B6\u6001\u67E5\u8BE2\u8D85\u65F6");
          return;
        }
        setTimeout(loop, 2e3);
      });
    };
    setTimeout(loop, 1500);
  }, [refreshPages]);
  var onFilesChosen = useCallback(function(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (files.length === 0) return;
    var accepted = [];
    var skipped = [];
    files.forEach(function(f) {
      var rel = f.webkitRelativePath || f.name;
      if (isTextFile(rel)) accepted.push(f);
      else skipped.push(rel);
    });
    if (skipped.length > 0) {
      setUploadMsg("\u8DF3\u8FC7 " + skipped.length + " \u4E2A\u975E\u6587\u672C\u6587\u4EF6\uFF08\u5F53\u524D\u901A\u9053\u4EC5\u6536 md/txt/html \u7B49\u6587\u672C\u7C7B\uFF09\uFF1A" + skipped.slice(0, 3).join("\u3001") + (skipped.length > 3 ? "\u2026" : ""));
    } else {
      setUploadMsg("");
    }
    if (accepted.length === 0) {
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (folderInputRef.current) folderInputRef.current.value = "";
      return;
    }
    setError("");
    setDistill("");
    var seq = accepted.map(function(f) {
      return f;
    });
    var idx = 0;
    setUploading({ done: 0, total: seq.length });
    var sendNext = function() {
      if (!liveRef.current) return;
      if (idx >= seq.length) {
        setUploading(null);
        pollDistill();
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (folderInputRef.current) folderInputRef.current.value = "";
        return;
      }
      var chunk = seq.slice(idx, idx + 10);
      idx += chunk.length;
      Promise.all(chunk.map(function(f) {
        return f.text().then(function(content) {
          return { filename: f.name, content, encoding: "utf8" };
        });
      })).then(function(filesPayload) {
        return api("/upload", { files: filesPayload });
      }).then(function() {
        setUploading({ done: Math.min(idx, seq.length), total: seq.length });
        sendNext();
      }).catch(function(err) {
        setUploading(null);
        setError("\u4E0A\u4F20\u5931\u8D25\uFF1A" + String(err && err.message ? err.message : err));
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (folderInputRef.current) folderInputRef.current.value = "";
      });
    };
    sendNext();
  }, [pollDistill]);
  onFilesChosenRef.current = onFilesChosen;
  debugUploadRef = function(fileList) {
    onFilesChosen(fileList);
  };
  var openPage = useCallback(function(path, title) {
    setError("");
    api("/pages/read", { refs: [path] }).then(function(data) {
      var item = data && data.items && data.items[0] || null;
      var content = pageTextOf(item);
      setDetail({ title: title || item && (item.title || item.ref || path) || path, content, sources: parseFrontmatterSources(content) });
    }).catch(function(err) {
      setError(String(err && err.message ? err.message : err));
    });
  }, []);
  var openRawByName = useCallback(function(rawName, fallbackPath, title) {
    setError("");
    api("/raw/read", { filenames: [rawName] }).then(function(data) {
      var item = data && data.items && data.items[0] || null;
      var content = item ? String(item.content ?? item.text ?? "") : "";
      var missing = !item || item.not_found === true || !content;
      if (missing && fallbackPath) return openPage(fallbackPath, title);
      setSourceView({ title: title || rawName, content: content || "\uFF08\u539F\u6587\u4E3A\u7A7A\uFF09" });
    }).catch(function() {
      if (fallbackPath) {
        openPage(fallbackPath, title);
        return;
      }
      setError("\u539F\u6587\u8BFB\u53D6\u5931\u8D25\uFF1A" + rawName);
    });
  }, [openPage]);
  var jumpToSource = useCallback(function(n) {
    var src = recentSourceMap[String(n)];
    if (!src) {
      setError("\u6765\u6E90 " + n + " \u6620\u5C04\u4E0D\u5B58\u5728\uFF08\u672C\u8F6E\u95EE\u7B54\u672A\u643A\u5E26\u8BE5\u6765\u6E90\uFF09");
      return;
    }
    setError("");
    api("/pages/read", { refs: [src.path] }).then(function(data) {
      var item = data && data.items && data.items[0] || null;
      var content = pageTextOf(item);
      var names = parseFrontmatterSources(content);
      if (names.length === 0) {
        setSourceView({ title: src.title || src.path, content: content || "\uFF08\u539F\u6587\u4E0E\u84B8\u998F\u9875\u5747\u4E3A\u7A7A\uFF09" });
        return null;
      }
      return api("/raw/read", { filenames: names }).then(function(rawData) {
        var rawItem = rawData && rawData.items && rawData.items[0] || null;
        var rawContent = rawItem ? String(rawItem.content ?? rawItem.text ?? "") : "";
        if (!rawContent || rawItem && rawItem.not_found === true) {
          setSourceView({ title: src.title || src.path, content });
          return null;
        }
        setSourceView({ title: names[0], content: rawContent });
        return null;
      });
    }).catch(function(err) {
      setError("\u539F\u6587\u8BFB\u53D6\u5931\u8D25\uFF1A" + String(err && err.message ? err.message : err));
    });
  }, []);
  var runPatrol = useCallback(function() {
    if (!wikiIdRef.current) {
      setPatrol({ busy: false, error: "\u5F53\u524D\u6CA1\u6709\u5DF2\u767B\u8BB0\u5E93\uFF1A\u5148\u4E0A\u4F20\u6750\u6599\u7B49\u6574\u7406\u5B8C\u6210\uFF0C\u518D\u5BF9\u5DF2\u767B\u8BB0\u5E93\u5DE1\u68C0\u3002", result: null });
      return;
    }
    setPatrol({ busy: true, error: "", result: null });
    api("/patrol", { wiki_id: wikiIdRef.current }).then(function(data) {
      setPatrol({ busy: false, error: "", result: data });
    }).catch(function(err) {
      setPatrol({ busy: false, error: String(err && err.message ? err.message : err), result: null });
    });
  }, []);
  var issueFeedbackForResults = useCallback(function(data) {
    var hits2 = data && Array.isArray(data.results) ? data.results : [];
    if (hits2.length === 0 || !wikiIdRef.current) {
      setFeedback(null);
      return;
    }
    api("/feedback/issue", { wiki_id: wikiIdRef.current, results: hits2 }).then(function(r) {
      setFeedback({ receiptId: r && r.receiptId, wikiId: wikiIdRef.current, open: false, busy: false, done: false, duplicate: false, error: "" });
    }).catch(function() {
      setFeedback(null);
    });
  }, []);
  var toggleFeedbackForm = useCallback(function() {
    setFeedback(function(prev) {
      return prev ? Object.assign({}, prev, { open: !prev.open }) : prev;
    });
  }, []);
  var submitFeedbackAction = useCallback(function() {
    if (!feedback || !feedback.receiptId || feedback.busy || feedback.done) return;
    var lines = function(text) {
      return String(text || "").split(/\r?\n/).map(function(s) {
        return s.trim();
      }).filter(Boolean);
    };
    setFeedback(Object.assign({}, feedback, { busy: true, error: "" }));
    api("/feedback", {
      receiptId: feedback.receiptId,
      wiki_id: feedback.wikiId,
      outcome: fbForm.outcome,
      observation: fbForm.observation,
      missing_knowledge: lines(fbForm.missing_knowledge),
      missing_sources: lines(fbForm.missing_sources),
      incorrect_relations: lines(fbForm.incorrect_relations),
      budget_failures: lines(fbForm.budget_failures)
    }).then(function(res) {
      if (res && res.code === "feedback_duplicate") {
        setFeedback(Object.assign({}, feedback, { busy: false, duplicate: true, open: false }));
      } else if (res && res.ok) {
        setFeedback(Object.assign({}, feedback, { busy: false, done: true, open: false }));
      } else {
        setFeedback(Object.assign({}, feedback, { busy: false, error: String(res && res.error ? res.error : "\u63D0\u4EA4\u5931\u8D25") }));
      }
    }).catch(function(err) {
      setFeedback(Object.assign({}, feedback, { busy: false, error: String(err && err.message ? err.message : err) }));
    });
  }, [feedback, fbForm]);
  var doSearch = useCallback(function() {
    var q = query.trim();
    if (!q || busy) return;
    setBusy(true);
    setError("");
    setDetail(null);
    setFeedback(null);
    api("/search", { query: q, limit: 20 }).then(function(data) {
      setResults(data || { count: 0, results: [] });
      issueFeedbackForResults(data);
    }).catch(function(err) {
      setResults({ count: 0, results: [] });
      setError(String(err && err.message ? err.message : err));
    }).finally(function() {
      if (liveRef.current) setBusy(false);
    });
  }, [query, busy, issueFeedbackForResults]);
  var pollTurn = function(threadId, turnId) {
    var deadline = Date.now() + 24e4;
    var loop = function() {
      if (!liveRef.current) return Promise.reject(new Error("\u9875\u9762\u5DF2\u5378\u8F7D"));
      return rt("/v1/threads/" + threadId + "/turns/" + turnId, "GET").then(function(t) {
        if (t.status === "completed") {
          var reasoning = (t.items || []).filter(function(i) {
            return (i.kind === "assistant_reasoning" || i.kind === "reasoning_text") && i.text;
          }).map(function(i) {
            return i.text;
          }).join("\n\n");
          var text = (t.items || []).filter(function(i) {
            return i.kind === "assistant_text" && i.text;
          }).map(function(i) {
            return i.text;
          }).join("\n\n");
          return { content: text, reasoning };
        }
        if (t.status === "failed") throw new Error(t.error || "AI \u54CD\u5E94\u5931\u8D25");
        if (t.status === "aborted") throw new Error("\u5BF9\u8BDD\u88AB\u4E2D\u65AD");
        if (Date.now() > deadline) throw new Error("AI \u54CD\u5E94\u8D85\u65F6");
        return new Promise(function(r) {
          setTimeout(r, 1e3);
        }).then(loop);
      });
    };
    return loop();
  };
  var sendChat = useCallback(function(overrideQ) {
    var q = String(typeof overrideQ === "string" ? overrideQ : input).trim();
    dlog({ step: "send", q: q.slice(0, 40), sending, inputLen: input.length });
    if (!q || sending) return;
    setSending(true);
    setChatError("");
    var userMsg = { role: "user", content: q, ts: Date.now() };
    var pending2 = { role: "assistant", content: "\u2026", pending: true, sources: [], ts: Date.now() };
    setMessages(function(prev) {
      return prev.concat([userMsg, pending2]);
    });
    setInput("");
    var sourceMapping = {};
    var contextText = "\uFF08\u672A\u68C0\u7D22\u5230\u76F8\u5173\u77E5\u8BC6\u5E93\u5185\u5BB9\uFF09";
    var citations = "\u65E0";
    api("/search", { query: q, limit: 8 }).then(function searchWithRetry(data, attempt) {
      attempt = attempt || 0;
      dlog({ step: "search", attempt, count: data && data.count, hits: data && data.results ? data.results.length : null });
      if ((data && data.count) > 0) return data;
      if (!(data && data.results) || attempt >= 3) return data;
      return new Promise(function(r) {
        setTimeout(r, 3e3);
      }).then(function() {
        return api("/search", { query: q, limit: 8 }).then(function(d2) {
          return searchWithRetry(d2, attempt + 1);
        });
      });
    }).then(function(data) {
      var hits2 = data && data.results || [];
      if (hits2.length === 0) return null;
      var top = hits2.slice(0, 6);
      top.forEach(function(s, i) {
        var path = String(s.path || "");
        sourceMapping[String(i + 1)] = { path, title: String(s.title || path) };
      });
      setRecentSourceMap(sourceMapping);
      return api("/pages/read", { refs: top.map(function(s) {
        return String(s.path);
      }) }).then(function(pd) {
        var items = pd && pd.items || [];
        var parts = items.map(function(it) {
          return pageTextOf(it).slice(0, 1600);
        }).filter(Boolean);
        contextText = parts.join("\n\n---\n\n").slice(0, 4e3) || contextText;
        citations = top.map(function(s, i) {
          return "[\u6765\u6E90 " + (i + 1) + "] " + String(s.title || s.path) + "\uFF08" + String(s.path) + "\uFF0C\u76F8\u5173\u5EA6 " + Math.round((s.score || 0) * 100) + "%\uFF09";
        }).join("\n") || citations;
        return null;
      });
    }).then(function() {
      var prompt = "\u4F60\u662F\u4E00\u4E2A\u4E13\u4E1A\u7684\u6CD5\u5F8B\u77E5\u8BC6\u52A9\u624B\u3002\u8BF7\u57FA\u4E8E\u4EE5\u4E0B\u4ECE\u77E5\u8BC6\u5E93\u4E2D\u68C0\u7D22\u5230\u7684\u76F8\u5173\u5185\u5BB9\u56DE\u7B54\u7528\u6237\u7684\u95EE\u9898\u3002\n\n## RAG \u68C0\u7D22\u4E0A\u4E0B\u6587\n" + contextText + "\n\n## \u53EF\u5F15\u7528\u6765\u6E90\n" + citations + "\n\n## \u7528\u6237\u95EE\u9898\n" + q + "\n\n## \u56DE\u7B54\u8981\u6C42\n\u76F4\u63A5\u56DE\u7B54\u7528\u6237\u95EE\u9898\uFF0C\u4E0D\u8981\u5728\u56DE\u7B54\u5F00\u5934\u91CD\u590D\u3001\u6539\u5199\u6216\u6982\u62EC\u7528\u6237\u95EE\u9898\uFF1B\u5F15\u7528\u6765\u6E90\u65F6\u8BF7\u6807\u6CE8\u5BF9\u5E94\u7684 [\u6765\u6E90\u7F16\u53F7]\uFF08\u5982 [\u6765\u6E90 1]\uFF09\uFF0C\u4E0D\u8981\u7F16\u9020\u672A\u51FA\u73B0\u5728\u4E0A\u4E0B\u6587\u4E2D\u7684\u4F9D\u636E\u3002\u5982\u679C\u5185\u5BB9\u4E0D\u8DB3\u4EE5\u56DE\u7B54\u95EE\u9898\uFF0C\u8BF7\u660E\u786E\u8BF4\u660E\u3002";
      var ensureThread = threadIdRef.current ? Promise.resolve(threadIdRef.current) : Promise.resolve().then(function() {
        var dsGui = window.dsGui;
        return Promise.resolve(dsGui.getSettings ? dsGui.getSettings() : null).then(function(settings) {
          var model = settings && settings.agents && settings.agents.juscite && settings.agents.juscite.model ? String(settings.agents.juscite.model).trim() : "";
          var body = { workspace: settings && settings.workspaceRoot || "", title: "\u77E5\u8BC6\u5E93\u95EE\u7B54 \xB7 " + q.slice(0, 24), relation: "side" };
          if (model) body.model = model;
          return rt("/v1/threads", "POST", body).then(function(t) {
            threadIdRef.current = t.id;
            return t.id;
          });
        });
      });
      return ensureThread.then(function(threadId) {
        return rt("/v1/threads/" + threadId + "/turns", "POST", { prompt }).then(function(tr) {
          return pollTurn(threadId, tr.turnId);
        });
      });
    }).then(function(answer) {
      setMessages(function(prev) {
        return prev.map(function(m) {
          if (m !== pending2) return m;
          return Object.assign({}, m, {
            pending: false,
            content: answer && answer.content || "\uFF08AI \u672A\u8FD4\u56DE\u4EFB\u4F55\u5185\u5BB9\uFF09",
            reasoning: answer && answer.reasoning || "",
            sources: Object.keys(sourceMapping).map(function(k) {
              return { n: k, title: sourceMapping[k].title };
            })
          });
        });
      });
      dlog({ step: "answered", sources: Object.keys(sourceMapping).length });
    }).catch(function(err) {
      dlog({ step: "error", err: String(err && err.message ? err.message : err).slice(0, 120) });
      setMessages(function(prev) {
        return prev.filter(function(m) {
          return m !== pending2;
        });
      });
      setChatError(String(err && err.message ? err.message : err));
    }).finally(function() {
      if (liveRef.current) setSending(false);
    });
  }, [input, sending]);
  debugSendRef = function(q) {
    sendChat(q);
  };
  var onSourceClick = function(event) {
    var target = event.target;
    while (target && target !== event.currentTarget) {
      if (target.getAttribute && target.getAttribute("data-kb-source-ref")) {
        event.preventDefault();
        jumpToSource(target.getAttribute("data-kb-source-ref"));
        return;
      }
      target = target.parentNode;
    }
  };
  var statusPill = h(StatusPill, { status });
  var header = h(
    "div",
    { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, padding: "2px 2px 6px" } },
    h(
      "div",
      { style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0 } },
      h("span", { style: { color: C.accent, display: "flex" } }, svg(I_BOOK, 15)),
      h("span", { style: { fontSize: 13, fontWeight: 600, color: C.ink } }, "\u77E5\u8BC6\u5E93")
    ),
    statusPill
  );
  var tabs = h(
    "div",
    { style: { display: "flex", gap: 6, paddingBottom: 8 } },
    h(TabButton, { tag: "library", active: tab === "library", onClick: function() {
      setTab("library");
      setSourceView(null);
    }, icon: svg(I_FOLDER, 13), label: "\u5E93\u9762" }),
    h(TabButton, { tag: "chat", active: tab === "chat", onClick: function() {
      setTab("chat");
      setDetail(null);
    }, icon: svg(I_CHAT, 13), label: "\u95EE\u7B54" })
  );
  var uploadBlock = h(
    "div",
    { style: { display: "flex", flexDirection: "column", gap: 4, paddingBottom: 8 } },
    h(
      "div",
      { style: { display: "flex", gap: 6 } },
      h("button", {
        type: "button",
        "data-kb-upload-btn": "",
        onClick: function() {
          fileInputRef.current && fileInputRef.current.click();
        },
        style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "6px 0", fontSize: 12, borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" }
      }, svg(I_UPLOAD, 13), "\u4E0A\u4F20\u6587\u4EF6"),
      h("button", {
        type: "button",
        "data-kb-upload-folder-btn": "",
        onClick: function() {
          folderInputRef.current && folderInputRef.current.click();
        },
        style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "6px 0", fontSize: 12, borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" }
      }, svg(I_FOLDER, 13), "\u4E0A\u4F20\u6587\u4EF6\u5939")
    ),
    h("input", {
      ref: function(el) {
        fileInputRef.current = el;
        if (el) el.onchange = function(e) {
          if (onFilesChosenRef.current) onFilesChosenRef.current(e.target.files);
        };
      },
      type: "file",
      multiple: true,
      "data-kb-upload-input": "",
      accept: TEXT_EXTS.join(","),
      style: { display: "none" }
    }),
    h("input", {
      ref: function(el) {
        folderInputRef.current = el;
        if (el) el.onchange = function(e) {
          if (onFilesChosenRef.current) onFilesChosenRef.current(e.target.files);
        };
      },
      type: "file",
      multiple: true,
      "data-kb-upload-folder-input": "",
      webkitdirectory: "true",
      directory: "true",
      style: { display: "none" }
    }),
    h(
      "details",
      null,
      h("summary", null, "\u9884\u8BFB\u672C\u6848\u5DF2\u767B\u8BB0\u6750\u6599"),
      ["caseId", "materialId"].map((key) => h(
        "label",
        { key },
        key === "caseId" ? "\u6848\u4EF6\u7F16\u53F7" : "\u6750\u6599\u7F16\u53F7",
        h("input", { value: source[key], disabled: reading, onChange: (e) => {
          setPreview(null);
          setSource({ ...source, [key]: e.target.value });
        } })
      )),
      h("button", { disabled: !source.caseId || !source.materialId, onClick: reading ? cancelStructured : readStructured }, reading ? "\u53D6\u6D88\u89E3\u6790" : "\u89E3\u6790\u9884\u89C8"),
      preview && h(
        "div",
        null,
        preview.error || [preview.truncated ? "\u5DF2\u622A\u65AD" : "", preview.needs_ocr ? "\u9700\u8865\u5145 OCR" : "", ...(preview.warnings || []).map((w) => w.message)].join(" "),
        h("pre", { style: { maxHeight: 240, overflow: "auto", whiteSpace: "pre-wrap" } }, preview.text)
      )
    ),
    uploading ? h(
      "div",
      { "data-kb-upload-status": "", style: { fontSize: 11, color: C.muted } },
      "\u4E0A\u4F20\u4E2D " + uploading.done + "/" + uploading.total + "\u2026"
    ) : null,
    uploadMsg ? h("div", { "data-kb-upload-skip": "", style: { fontSize: 11, color: C.muted, wordBreak: "break-all" } }, uploadMsg) : null,
    distill ? h("div", { "data-kb-distill-status": "", style: { fontSize: 11, color: distill.indexOf("\u5931\u8D25") >= 0 ? C.danger : distill === "\u84B8\u998F\u5B8C\u6210" ? C.accent : C.muted } }, distill) : null
  );
  const [expanded, setExpanded] = useState(false), [purpose, setPurpose] = useState("verify");
  const [retrieval, setRetrieval] = useState(null), pending = useRef(null);
  function cancelSearch() {
    const requestId = pending.current;
    pending.current = null;
    if (requestId) api("/materials/search", { expanded: true, cancel: true, requestId }).catch((err) => {
      if (liveRef.current) setError("\u53D6\u6D88\u68C0\u7D22\u672A\u83B7\u786E\u8BA4 " + err.message);
    });
  }
  useEffect(() => {
    setRetrieval(null);
    return () => {
      if (pending.current) {
        cancelSearch();
        setBusy(false);
      }
    };
  }, [query, source.caseId, expanded, purpose]);
  async function searchMaterials(review) {
    const caseId = source.caseId.trim();
    if (!caseId || !query.trim()) {
      setError("\u8BF7\u586B\u5199\u6848\u4EF6\u7F16\u53F7\u548C\u68C0\u7D22\u8BCD");
      return;
    }
    const requestId = crypto.randomUUID();
    pending.current = requestId;
    setBusy(true);
    setError("");
    setRetrieval(null);
    setResults(null);
    setFeedback(null);
    try {
      const data = await api("/materials/search", { expanded: true, scope: "current_case", requestId, query: query.trim(), caseId, purpose, review });
      if (liveRef.current && pending.current === requestId) setRetrieval(data);
    } catch (err) {
      if (liveRef.current && pending.current === requestId) setError(err.message);
    } finally {
      if (pending.current === requestId) {
        pending.current = null;
        if (liveRef.current) setBusy(false);
      }
    }
  }
  const plan = retrieval?.plan;
  const retrievalStatus = (on, used) => used ? "\u5DF2\u91C7\u7528" : on ? "\u672A\u91C7\u7528" : "\u672A\u542F\u7528";
  const advancedBlock = h(
    "div",
    { style: { paddingBottom: 8, overflowWrap: "anywhere" } },
    h("label", null, h("input", { type: "checkbox", checked: expanded, onChange: (e) => {
      setExpanded(e.target.checked);
      setResults(null);
      setFeedback(null);
    } }), "\u6269\u5C55\u68C0\u7D22\uFF08\u672C\u6848\u5DF2\u53D1\u5E03\u6750\u6599\uFF09"),
    expanded && h(
      "div",
      null,
      h("input", { "aria-label": "\u68C0\u7D22\u6848\u4EF6\u7F16\u53F7", placeholder: "\u6848\u4EF6\u7F16\u53F7", value: source.caseId, disabled: reading, onChange: (e) => {
        setPreview(null);
        setSource({ ...source, caseId: e.target.value });
      } }),
      h(
        "select",
        { "aria-label": "\u68C0\u7D22\u76EE\u7684", value: purpose, onChange: (e) => setPurpose(e.target.value) },
        [["verify", "\u6838\u5BF9"], ["quote", "\u5F15\u7528"], ["timeline", "\u65F6\u95F4\u7EBF"]].map(([value, label]) => h("option", { key: value, value }, label))
      ),
      pending.current && h("button", { onClick: () => {
        cancelSearch();
        setBusy(false);
      } }, "\u53D6\u6D88\u68C0\u7D22"),
      retrieval && h(
        "div",
        { "aria-live": "polite" },
        !plan ? h("p", null, "\u5B57\u6BB5\u67E5\u8BE2\u4EC5\u4F7F\u7528\u539F\u8BCD") : h(
          "div",
          null,
          h("p", null, "\u539F\u67E5\u8BE2 " + plan.queries[0] + " \xB7 " + plan.mode + " \xB7 \u5DF2\u6267\u884C\u6269\u5C55 " + (plan.executed?.slice(1).join("\u3001") || "\u65E0")),
          h("p", null, "\u8BED\u4E49 " + retrievalStatus(plan.semanticEnabled, plan.semanticApplied) + " \xB7 \u7CBE\u6392 " + retrievalStatus(plan.rerankEnabled, plan.rerankApplied) + " \xB7 \u6A21\u578B\u7528\u91CF " + (plan.usage?.totalTokens ?? "\u65E0\u8BB0\u5F55")),
          h("p", null, "\u672A\u8BFB " + plan.unread.count + " \u5757 " + plan.unread.documents.join("\u3001")),
          plan.reasons.length > 0 && h("p", null, "\u4FDD\u7559\u672C\u5730\u7ED3\u679C \xB7 " + plan.reasons.join("\u3001")),
          plan.reasons.includes("review_required") && h("button", { onClick: () => searchMaterials({ preview: true }) }, "\u9884\u89C8\u8131\u654F\u51FA\u7AD9\u5185\u5BB9"),
          plan.preview && h(
            "details",
            null,
            h("summary", null, "\u9010\u9879\u5BA1\u9605\u51FA\u7AD9\u5185\u5BB9\uFF08\u4E24\u5206\u949F\u5185\u6709\u6548\uFF09"),
            h("pre", { style: { whiteSpace: "pre-wrap" } }, JSON.stringify(plan.preview.payload, null, 2)),
            h("button", { onClick: () => searchMaterials({ ticket: plan.preview.ticket, confirm: true }) }, "\u6211\u5DF2\u6838\u5BF9\uFF0C\u53D1\u9001\u672C\u6B21\u5185\u5BB9")
          ),
          plan.capsule && h("ol", null, plan.capsule.parts.filter((p) => p.text).map((p) => h("li", { key: p.chunkId }, p.assessment.day, " ", p.text, " \xB7 ", p.chunkId, " ", p.assessment.gaps.join("\u3001"))))
        ),
        h("p", null, "\u5019\u9009 " + retrieval.items.length + " \u6761\uFF0C\u8BF7\u56DE\u539F\u6587\u6838\u5BF9"),
        retrieval.items.map((item) => h("details", { key: item.chunkId || item.id }, h("summary", null, item.documentTitle || item.title || item.chunkId, " \xB7 ", item.page || "\u9875\u7801\u5F85\u6838", " \xB7 ", item.revision), item.quote || item.content))
      )
    )
  );
  var searchBlock = h(
    "div",
    { style: { display: "flex", gap: 6, paddingBottom: 8 } },
    h("input", {
      value: query,
      "data-kb-search-input": "",
      onChange: function(e) {
        setQuery(e.target.value);
      },
      onKeyDown: function(e) {
        if (e.key === "Enter" && !busy) expanded ? searchMaterials() : doSearch();
      },
      placeholder: "\u68C0\u7D22\u77E5\u8BC6\u5E93\u2026",
      style: { flex: 1, minWidth: 0, height: 30, fontSize: 12.5, borderRadius: 8, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "0 8px", outline: "none", boxSizing: "border-box" }
    }),
    h("button", {
      type: "button",
      "data-kb-search-btn": "",
      onClick: expanded ? () => searchMaterials() : doSearch,
      disabled: busy,
      style: { display: "flex", alignItems: "center", gap: 4, padding: "0 10px", height: 30, fontSize: 12, borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" }
    }, svg(I_SEARCH, 13), "\u68C0\u7D22")
  );
  var resultRows = null;
  if (results) {
    var hits = results.results || [];
    resultRows = h(
      "div",
      { "data-kb-search-results": "", style: { paddingBottom: 8 } },
      h("div", { style: { fontSize: 11, color: C.muted, padding: "0 2px 4px" } }, "\u68C0\u7D22\u547D\u4E2D " + (results.count || hits.length) + " \u6761"),
      hits.length === 0 ? h("div", { style: { fontSize: 11.5, color: C.muted, padding: "2px 2px 6px" } }, "\u65E0\u547D\u4E2D\u3002\u53EF\u5148\u5728\u4E0A\u65B9\u4E0A\u4F20\u8D44\u6599\u5E76\u7B49\u84B8\u998F\u5B8C\u6210\u3002") : null,
      hits.map(function(s, i) {
        return h(Row, {
          key: "r" + i,
          tag: "search",
          icon: svg(I_DOC, 13),
          title: String(s.title || s.path || "\u7ED3\u679C " + (i + 1)),
          subtitle: (s.score != null ? "\u76F8\u5173\u5EA6 " + Math.round(s.score * 100) + "% \xB7 " : "") + String(s.snippet || s.path || "").slice(0, 60),
          onClick: function() {
            openPage(String(s.path), String(s.title || s.path));
          }
        });
      }),
      // P12-W19 追加：绑定当次搜索回执的反馈按钮（结果列表尾部）。
      renderFeedbackButtons(feedback, fbForm, setFbForm, submitFeedbackAction, toggleFeedbackForm)
    );
  }
  var pageRows = h(
    "div",
    { "data-kb-pages-list": "", style: { paddingBottom: 8 } },
    h("div", { style: { fontSize: 11, color: C.muted, padding: "0 2px 4px" } }, "\u5E93\u5185\u9875\u9762 " + pages.length),
    pages.length === 0 && !busy ? h("div", { style: { fontSize: 11.5, color: C.muted, padding: "2px 2px 6px" } }, "\u5E93\u4E3A\u7A7A\u3002\u4E0A\u4F20 md/txt \u7B49\u6587\u672C\u6587\u4EF6\u540E\u81EA\u52A8\u84B8\u998F\u6210\u9875\u3002") : null,
    pages.map(function(p, i) {
      var path = String(p.path || p.ref || "");
      var title = String(p.title || path || "\u9875 " + (i + 1));
      return h(Row, { key: "p" + i, tag: "page", icon: svg(I_DOC, 13), title, subtitle: path, onClick: function() {
        openPage(path, title);
      } });
    })
  );
  var patrolBlock = h(
    "div",
    { "data-kb-patrol-block": "", style: { display: "flex", flexDirection: "column", gap: 4, paddingBottom: 8 } },
    h("button", {
      type: "button",
      "data-kb-patrol-btn": "",
      disabled: patrol.busy,
      onClick: runPatrol,
      style: { alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 4, fontSize: 12, padding: "5px 12px", borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: patrol.busy ? C.faint : C.ink, cursor: patrol.busy ? "default" : "pointer" }
    }, svg(I_SEARCH, 13), patrol.busy ? "\u5DE1\u68C0\u4E2D\u2026" : "\u5DE1\u68C0\u6B64\u5E93"),
    patrol.error ? h("div", { "data-kb-patrol-error": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } }, patrol.error) : null,
    patrol.busy ? h("div", { style: { fontSize: 11, color: C.muted } }, "\u5355\u6B21\u53EA\u8BFB\u5DE1\u68C0\u8FDB\u884C\u4E2D\uFF08\u9875\u9762\u5173\u95ED\u5373\u7ED3\u675F\uFF09\u3002") : null,
    renderPatrolPanel(patrol)
  );
  var libraryView = h(
    "div",
    { style: { display: "flex", flexDirection: "column", minHeight: 0, overflowY: "auto", flex: 1 } },
    uploadBlock,
    searchBlock,
    advancedBlock,
    resultRows,
    pageRows,
    h(VoteBlock, { wikiId }),
    // P14-W71 追加：库投票行（up/down/撤票/票态/合计 + 角标）。
    patrolBlock
  );
  var detailView = detail ? h(
    "div",
    { "data-kb-page-view": "", style: { display: "flex", flexDirection: "column", minHeight: 0, flex: 1 } },
    h(
      "div",
      { style: { display: "flex", alignItems: "center", gap: 4, paddingBottom: 6 } },
      h("button", {
        type: "button",
        "data-kb-back-btn": "",
        onClick: function() {
          setDetail(null);
        },
        style: { display: "flex", alignItems: "center", gap: 2, fontSize: 12, color: C.muted, background: "transparent", border: "none", cursor: "pointer", padding: "2px 4px" }
      }, svg(I_BACK, 13), "\u8FD4\u56DE"),
      h("span", { style: { fontSize: 12.5, fontWeight: 600, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 } }, detail.title)
    ),
    h("div", {
      "data-kb-page-content": "",
      onClick: onSourceClick,
      dangerouslySetInnerHTML: { __html: renderMarkdown(detail.content || "\uFF08\u7A7A\u9875\uFF09") },
      style: { fontSize: 12.5, lineHeight: 1.6, color: C.ink, whiteSpace: "pre-wrap", wordBreak: "break-word", overflowY: "auto", flex: 1, minHeight: 0, background: C.card, border: "1px solid " + C.borderSoft, borderRadius: 9, padding: "8px 10px" }
    }),
    detail.sources && detail.sources.length > 0 ? h(
      "div",
      { style: { display: "flex", flexWrap: "wrap", gap: 4, paddingTop: 6 } },
      detail.sources.map(function(name) {
        return h("button", {
          key: name,
          type: "button",
          "data-kb-raw-link": "",
          onClick: function() {
            openRawByName(name, null, name);
          },
          style: { fontSize: 11, color: C.accent, background: "transparent", border: "1px solid " + C.borderSoft, borderRadius: 999, padding: "2px 8px", cursor: "pointer", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
        }, "\u539F\u6587 \xB7 " + name);
      })
    ) : null
  ) : null;
  var chatView = h(
    "div",
    { style: { display: "flex", flexDirection: "column", minHeight: 0, flex: 1 } },
    h(
      "div",
      {
        "data-kb-chat-messages": "",
        onClick: onSourceClick,
        style: { flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, padding: "2px 0 6px" }
      },
      messages.length === 0 ? h("div", { style: { fontSize: 11.5, color: C.muted, padding: "8px 2px" } }, "\u5C31\u5E93\u5185\u8D44\u6599\u63D0\u95EE\uFF08\u81EA\u52A8\u68C0\u7D22\u5E76\u5F15\u7528 [\u6765\u6E90 N]\uFF0C\u70B9\u6765\u6E90\u8DF3\u539F\u6587\uFF09\u3002") : null,
      messages.map(function(m, i) {
        var isUser = m.role === "user";
        return h(
          "div",
          { key: "m" + i, style: { display: "flex", justifyContent: isUser ? "flex-end" : "flex-start" } },
          h(
            "div",
            {
              "data-kb-message": isUser ? "user" : "assistant",
              style: {
                maxWidth: "92%",
                padding: "7px 10px",
                borderRadius: 12,
                fontSize: 12.5,
                lineHeight: 1.6,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                border: "1px solid " + (isUser ? "transparent" : C.borderSoft),
                background: isUser ? "color-mix(in srgb, " + C.accent + " 16%, transparent)" : C.card,
                color: C.ink
              }
            },
            h("div", { dangerouslySetInnerHTML: { __html: renderMarkdown(m.content) } }),
            !isUser && m.sources && m.sources.length > 0 ? h(
              "div",
              { "data-kb-source-chips": "", style: { display: "flex", flexWrap: "wrap", gap: 4, paddingTop: 6 } },
              m.sources.map(function(s) {
                return h("button", {
                  key: s.n,
                  type: "button",
                  "data-kb-source-chip": "",
                  "data-kb-source-ref": s.n,
                  onClick: function() {
                    jumpToSource(s.n);
                  },
                  style: { fontSize: 11, color: C.accent, background: "transparent", border: "1px solid " + C.borderSoft, borderRadius: 999, padding: "1px 8px", cursor: "pointer", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
                }, "[\u6765\u6E90 " + s.n + "] " + s.title);
              })
            ) : null
          )
        );
      })
    ),
    chatError ? h("div", { "data-kb-chat-error": "", style: { fontSize: 11, color: C.danger, padding: "0 2px 4px", wordBreak: "break-all" } }, chatError) : null,
    h(
      "div",
      { style: { display: "flex", gap: 6, paddingBottom: 2 } },
      h("input", {
        value: input,
        "data-kb-chat-input": "",
        onChange: function(e) {
          setInput(e.target.value);
        },
        onKeyDown: function(e) {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            sendChat();
          }
        },
        placeholder: sending ? "\u56DE\u7B54\u4E2D\u2026" : "\u5C31\u77E5\u8BC6\u5E93\u63D0\u95EE\u2026",
        disabled: sending,
        style: { flex: 1, minWidth: 0, height: 32, fontSize: 12.5, borderRadius: 10, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "0 9px", outline: "none", boxSizing: "border-box" }
      }),
      h("button", {
        type: "button",
        "data-kb-chat-send": "",
        onClick: function() {
          sendChat();
        },
        disabled: sending || !input.trim(),
        style: { display: "flex", alignItems: "center", justifyContent: "center", width: 32, height: 32, borderRadius: 10, border: "1px solid " + C.borderSoft, background: C.card, color: C.accent, cursor: input.trim() && !sending ? "pointer" : "default" }
      }, svg(I_SEND, 14))
    )
  );
  var sourceMatch = sourceView?.match;
  var sourceStatus = sourceMatch && {
    exact: "\u5DF2\u6838\u5BF9\u9010\u5B57\u5F15\u6587",
    candidate: "\u5B9A\u4F4D\u5019\u9009\uFF08\u975E\u9010\u5B57\uFF09",
    mismatch: "\u539F\u9875\u672A\u5339\u914D\u5F15\u6587",
    ambiguous: "\u5F15\u6587\u5728\u672C\u9875\u591A\u5904\u91CD\u590D",
    fabricated: "\u7F3A\u5C11\u9010\u5B57\u5F15\u6587",
    unavailable: "\u65E0\u6E90\u6216\u539F\u9875\u4E0D\u53EF\u8BFB\u53D6"
  }[sourceMatch.status];
  var sourceContent = sourceView?.content;
  if (sourceMatch?.status === "exact") {
    sourceContent = [
      sourceContent.slice(0, sourceMatch.charStart),
      h(
        "mark",
        {
          key: "quote",
          "data-kb-char-start": sourceMatch.charStart,
          style: { background: "rgba(58, 200, 123, .32)", color: "inherit" }
        },
        sourceContent.slice(sourceMatch.charStart, sourceMatch.charEnd)
      ),
      sourceContent.slice(sourceMatch.charEnd)
    ];
  }
  if (sourceView?.pdfBase64) {
    var PdfPreview = window.__ModuleLoader__.require("juscite/pdf-preview");
    sourceContent = h(
      React.Suspense,
      { fallback: h("div", { role: "status" }, "\u6B63\u5728\u52A0\u8F7D PDF\u2026") },
      h(PdfPreview, {
        base64Content: sourceView.pdfBase64,
        fileName: sourceView.title,
        pageNumber: sourceView.page,
        citation: sourceView.citation
      })
    );
  }
  var sourceOverlay = sourceView ? h(
    "div",
    {
      "data-kb-source-view": "",
      style: { position: "absolute", inset: 0, display: "flex", flexDirection: "column", background: "var(--ds-bg, inherit)", padding: 6, boxSizing: "border-box", zIndex: 5 }
    },
    h(
      "div",
      { style: { display: "flex", alignItems: "center", gap: 4, paddingBottom: 6 } },
      h("button", {
        type: "button",
        "data-kb-source-back-btn": "",
        onClick: function() {
          sourceGeneration.current++;
          setSourceView(null);
        },
        style: { display: "flex", alignItems: "center", gap: 2, fontSize: 12, color: C.muted, background: "transparent", border: "none", cursor: "pointer", padding: "2px 4px" }
      }, svg(I_BACK, 13), "\u8FD4\u56DE"),
      h("span", { style: { fontSize: 12.5, fontWeight: 600, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 } }, "\u6765\u6E90 \xB7 " + sourceView.title)
    ),
    sourceView.pending && h("div", { role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u539F\u9875\u2026"),
    sourceStatus && h("div", {
      role: "status",
      "data-kb-quote-status": sourceMatch.status,
      "data-kb-source-page": sourceView.page,
      style: sourceMatch.status === "candidate" ? { background: "rgba(248, 196, 60, .28)" } : void 0
    }, sourceStatus),
    h("div", {
      "data-kb-source-content": "",
      style: { fontSize: 12, lineHeight: 1.6, color: C.ink, whiteSpace: "pre-wrap", wordBreak: "break-word", overflowY: "auto", flex: 1, minHeight: 0, background: C.card, border: "1px solid " + C.borderSoft, borderRadius: 9, padding: "8px 10px" }
    }, sourceContent)
  ) : null;
  return h(
    "div",
    {
      "data-kb-app": "",
      onClick: onSourceClick,
      style: {
        position: "relative",
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 0,
        overflow: "hidden",
        fontSize: 12.5,
        color: C.ink,
        boxSizing: "border-box"
      }
    },
    header,
    tabs,
    error ? h("div", { "data-kb-error": "", style: { fontSize: 11.5, color: C.danger, padding: "0 2px 6px", wordBreak: "break-all" } }, error) : null,
    tab === "library" ? detail ? detailView : libraryView : chatView,
    sourceOverlay
  );
}
var keepAliveTimers = [];
var registeredDisposers = [];
function registerOnce(ctx) {
  var dispose = ctx.slots.register(SLOT_DECL, function(props) {
    return h(KnowledgeApp, props || {});
  });
  registeredDisposers.push(dispose);
  return dispose;
}
var knowledge_client_source_default = {
  name: "juscite-knowledge-client",
  inject: ["slots"],
  apply: function(ctx) {
    var current = registerOnce(ctx);
    var timer = setInterval(function() {
      var alive = false;
      try {
        var btns = document.querySelectorAll("button[data-sidebar-hover-target]");
        for (var i = 0; i < btns.length; i++) {
          if ((btns[i].textContent || "").indexOf("\u77E5\u8BC6\u5E93") >= 0) {
            alive = true;
            break;
          }
        }
      } catch (e) {
        alive = true;
      }
      if (alive) return;
      try {
        current();
      } catch (e) {
      }
      registeredDisposers = [];
      current = registerOnce(ctx);
    }, 2e3);
    keepAliveTimers.push(timer);
    if (typeof window !== "undefined") {
      window.__JUSCITE_KB_DEBUG__ = {
        version: 1,
        markSourceReferences,
        renderMarkdown,
        parseFrontmatterSources,
        sources: function() {
          return JSON.parse(JSON.stringify(recentSourceMap));
        },
        upload: function(fileList) {
          if (!debugUploadRef) return false;
          debugUploadRef(fileList);
          return true;
        },
        send: function(q) {
          if (!debugSendRef) return false;
          debugSendRef(String(q || ""));
          return true;
        },
        log: function() {
          return JSON.parse(JSON.stringify(debugLog));
        }
      };
    }
  }
};

const __plugin=module.exports.default??module.exports;return __plugin;}});
