window.__ModuleLoader__.load({id:"juscite-knowledge-client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/knowledge/client/ima-panel.tsx
var import_react = require("react");
var import_jsx_runtime = require("react/jsx-runtime");
function ImaPanel({ api: api2, threadId }) {
  const [available, ready] = (0, import_react.useState)(false), [sources, show] = (0, import_react.useState)([]), [ids, select] = (0, import_react.useState)([]);
  const [question, edit] = (0, import_react.useState)(""), [review, setReview] = (0, import_react.useState)(null), [job, update] = (0, import_react.useState)(null);
  const [busy, wait] = (0, import_react.useState)(false), [error, notice] = (0, import_react.useState)(""), [now, tick] = (0, import_react.useState)(Date.now());
  const live = (0, import_react.useRef)(true);
  (0, import_react.useEffect)(() => {
    live.current = true;
    if (threadId) api2("/ima/sources", { threadId }).then((result) => {
      if (live.current) ready(result.available === true);
    }, () => ready(false));
    return () => {
      live.current = false;
    };
  }, [threadId]);
  const run = async (fn) => {
    wait(true);
    notice("");
    try {
      const apply = await fn();
      if (live.current) apply();
    } catch (e) {
      if (live.current) {
        show([]);
        select([]);
        setReview(null);
        update(null);
        notice(e.message);
      }
    } finally {
      if (live.current) wait(false);
    }
  };
  (0, import_react.useEffect)(() => {
    if (job?.state !== "running") return;
    let active = true;
    const poll = setTimeout(async () => {
      try {
        const value = await api2("/ima/research", { threadId, requestId: job.requestId, op: "status" });
        if (active) {
          tick(Date.now());
          update(value);
        }
      } catch (e) {
        if (active) {
          notice(e.message);
          update(null);
          show([]);
          select([]);
        }
      }
    }, 700);
    return () => {
      active = false;
      clearTimeout(poll);
    };
  }, [job]);
  if (!available) return null;
  const action = (op, body) => api2("/ima/research", { threadId, op, selected: true, ...body });
  const clear = () => {
    setReview(null);
    update(null);
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "kb-study", "data-ima-source": "", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: "\u53EF\u9009\u8D44\u6599\u6E90 \xB7 IMA" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "\u9ED8\u8BA4\u4EC5\u68C0\u7D22\u672C\u5730\u3002\u8BFB\u53D6\u4E91\u7AEF\u6388\u6743\u76EE\u5F55\u540E\uFF0C\u9009\u5E93\u5E76\u6838\u5BF9\u672C\u6B21\u7EAF\u6587\u672C\u3002\u4E0D\u4F1A\u9644\u5E26\u6587\u6863\u6216\u5BF9\u8BDD\u3002" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("fieldset", { disabled: busy || job?.state === "running", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { onClick: () => run(async () => {
        const data = await api2("/ima/sources", { threadId, selected: true, confirm: true });
        return () => {
          clear();
          show(data.sources);
          select([]);
          notice(data.reason || (!data.sources.length ? "\u65E0\u6388\u6743\u8D44\u6599\u5E93" : ""));
        };
      }), children: "\u9009\u62E9 IMA \u5E76\u8BFB\u53D6\u6388\u6743\u76EE\u5F55" }),
      sources.map((row) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { type: "checkbox", checked: ids.includes(row.id), onChange: (e) => {
          clear();
          select(e.target.checked ? [...ids, row.id] : ids.filter((v) => v !== row.id));
        } }),
        row.name,
        " \xB7 ",
        row.description
      ] }, row.id)),
      sources.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
          "\u672C\u6B21\u7EAF\u6587\u672C\u95EE\u9898",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", { value: question, onChange: (e) => {
            clear();
            edit(e.target.value);
          } })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { disabled: !question.trim() || !ids.length, onClick: () => run(async () => {
          const requestId = crypto.randomUUID();
          const result = await action("preview", { requestId, question, libraryIds: ids });
          return () => {
            update(null);
            setReview({ ...result, requestId });
          };
        }), children: "\u9884\u89C8\u672C\u6B21\u53D1\u9001\u5185\u5BB9" })
      ] }),
      review && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: review.ready ? "\u8BF7\u518D\u6B21\u6838\u5BF9\u8131\u654F\u5185\u5BB9" : "\u81EA\u52A8\u8131\u654F\u672A\u5C31\u7EEA\uFF0C\u8BF7\u9010\u5B57\u68C0\u67E5\u540E\u518D\u786E\u8BA4" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("pre", { children: review.question }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: sources.filter((s) => review.selected.includes(s.id)).map((s) => s.name).join("\uFF0C") || "\u76EE\u5F55\u65E0\u5339\u914D\uFF0C\u5C06\u4EC5\u67E5\u672C\u5730" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { onClick: () => run(async () => {
          const result = await action("start", { requestId: review.requestId, token: review.token, confirm: true });
          return () => {
            tick(Date.now());
            update(result);
            setReview(null);
          };
        }), children: review.selected.length ? "\u786E\u8BA4\u4EC5\u53D1\u9001\u672C\u95EE\u9898\u4E00\u6B21\uFF08\u6700\u591A 210 \u79D2\uFF09" : "\u4EC5\u67E5\u672C\u5730" })
      ] })
    ] }),
    job?.state === "running" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { children: [
        "\u5269\u4F59 ",
        Math.max(0, Math.ceil((job.deadlineAt - now) / 1e3)),
        " \u79D2"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { onClick: () => run(async () => {
        const value = await action("cancel", { requestId: job.requestId });
        return () => update(value);
      }), children: "\u672C\u5730\u53D6\u6D88" })
    ] }),
    job?.state === "cancelled" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "\u672C\u5730\u5DF2\u53D6\u6D88\uFF0C\u8FDC\u7AEF\u672A\u786E\u8BA4" }),
    job?.state === "completed" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h4", { children: "\u4E91\u7AEF\u56DE\u7B54" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("pre", { children: job.answer }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h4", { children: [
        "\u539F\u8FD4\u56DE\u51FA\u5904 \xB7 ",
        job.verification
      ] }),
      job.references.map((r, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { children: [
        r.title,
        " \xB7 ",
        r.libraryId,
        " \xB7 ",
        r.location
      ] }, i))
    ] }),
    job?.error && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { children: [
      "\u4E91\u67E5\u8BE2\u672A\u5B8C\u6210 \xB7 ",
      job.error
    ] }),
    job?.local && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h4", { children: "\u672C\u5730\u77E5\u8BC6\u5E93\u7ED3\u679C" }),
      job.local.map((row) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        row.name,
        " \xB7 ",
        row.state,
        row.hits.map((hit, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("pre", { children: [
          hit.title,
          " ",
          hit.path,
          " ",
          hit.snippet
        ] }, i))
      ] }, row.wiki_id))
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "status", children: busy ? "\u5904\u7406\u4E2D\u2026" : error })
  ] });
}

// plugins/dsh-engine/knowledge/client/research-panel.tsx
var import_react2 = require("react");
var import_jsx_runtime2 = require("react/jsx-runtime");
var labels = { review: "\u5F85\u5BA1\u9605", pending: "\u672C\u6B65\u5DF2\u4FDD\u5B58\uFF0C\u53EF\u7EE7\u7EED", running: "\u63A8\u7406\u4E2D", interrupted: "\u5DF2\u4E2D\u65AD", cancelled: "\u5DF2\u53D6\u6D88", exhausted: "\u9884\u7B97\u8017\u5C3D\uFF0C\u672A\u5B8C\u6210", completed: "\u5DF2\u5B8C\u6210", failed: "\u672C\u6B65\u5931\u8D25\uFF0C\u53EF\u6838\u67E5\u540E\u6062\u590D" };
var done = ["completed", "cancelled", "exhausted"];
function ResearchPanel({ api: api2, initialCase, verifyQuote: verifyQuote2, activeThreadId }) {
  const [caseId, changeCase] = (0, import_react2.useState)(initialCase || ""), [items, setItems] = (0, import_react2.useState)([]), [recent, setRecent] = (0, import_react2.useState)([]);
  const [sources, select] = (0, import_react2.useState)([]), [question, ask] = (0, import_react2.useState)(""), [model, setModel] = (0, import_react2.useState)("");
  const [asOf, asAt] = (0, import_react2.useState)(""), [stance, setStance] = (0, import_react2.useState)(""), [limit, budget] = (0, import_react2.useState)(3);
  const [task, update] = (0, import_react2.useState)(null), [lookup, show] = (0, import_react2.useState)(null), [original, view] = (0, import_react2.useState)(null);
  const [busy, pending] = (0, import_react2.useState)(false), [message, error] = (0, import_react2.useState)(""), [checked, confirm] = (0, import_react2.useState)(false);
  const sequence = (0, import_react2.useRef)(0);
  (0, import_react2.useEffect)(() => () => {
    sequence.current++;
  }, []);
  const request = (action, args) => api2("/research/" + action, { caseId, ...args });
  const invoke = async (fn) => {
    const index = ++sequence.current;
    pending(true);
    error("");
    confirm(false);
    try {
      const save = await fn();
      if (index === sequence.current) save();
    } catch (e) {
      if (index === sequence.current) {
        show(null);
        view(null);
        update(null);
        error(e.message + "\u3002\u82E5\u5DF2\u542F\u52A8\uFF0C\u8BF7\u5237\u65B0\u4EFB\u52A1\u6838\u5BF9\u8FDB\u5EA6\u3002");
      }
    } finally {
      if (index === sequence.current) pending(false);
    }
  };
  function refresh() {
    return invoke(async () => {
      const list = await request("status", { op: "library" });
      const history = await request("status", { op: "recent" });
      return () => {
        setItems(list.items);
        setRecent(history.items);
        select([]);
        show(null);
        view(null);
        update(null);
      };
    });
  }
  function get(id) {
    return invoke(async () => {
      const result = await request("status", { id });
      return () => {
        update(result);
        view(null);
      };
    });
  }
  function operate(action, body) {
    return invoke(async () => {
      let result = await request(action, body);
      if (result.state === "completed" || result.state === "exhausted") result = await request("status", { id: result.id });
      return () => {
        update(result);
        view(null);
        show(null);
      };
    });
  }
  const start = (mode) => operate("start", { mode, question, sources, model, stance, asOf, max_steps: limit });
  const detail = (chunkId, id, quote) => invoke(async () => {
    const { chunk } = await request("status", { op: "chunk", chunkId, ...id ? { id } : { sources } });
    return () => view({ ...chunk, match: quote ? verifyQuote2(chunk.content, quote).status : null });
  });
  function download() {
    return invoke(async () => {
      const file = await request("report", { id: task.id });
      return () => {
        const a = document.createElement("a");
        a.download = file.filename;
        a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.content), (v) => v.charCodeAt(0))]));
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3e4);
      };
    });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("details", { className: "kb-study", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("summary", { children: "\u6DF1\u5EA6\u7814\u7A76\u4E0E\u6D3E\u751F\u68C0\u7D22" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
      "\u6848\u4EF6\u7F16\u53F7",
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { value: caseId, disabled: busy, onChange: (e) => {
        changeCase(e.target.value);
        setItems([]);
        setRecent([]);
        update(null);
        show(null);
        view(null);
        select([]);
        ask("");
        asAt("");
        setStance("");
      } })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: !caseId || busy, onClick: refresh, children: "\u52A0\u8F7D\u6750\u6599\u548C\u8FD1\u671F\u4EFB\u52A1" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { children: recent.map((row) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("button", { disabled: busy, onClick: () => get(row.id), children: [
      new Date(row.updated).toLocaleString(),
      " \xB7 ",
      row.id.slice(0, 8)
    ] }, row.id)) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("fieldset", { disabled: busy, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("legend", { children: "\u4EC5\u4F7F\u7528\u660E\u786E\u52FE\u9009\u7684\u539F\u4EF6" }),
      items.map((row) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "checkbox", checked: sources.includes(row), onChange: (e) => {
          select(e.target.checked ? [...sources, row] : sources.filter((s) => s !== row));
          show(null);
          view(null);
        } }),
        row.wiki || "\u6848\u5377",
        " \xB7 ",
        row.title,
        " \xB7 ",
        row.revision,
        " \xB7 ",
        row.documentId.slice(-8)
      ] }, row.documentId)),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u7814\u7A76\u95EE\u9898\u6216\u68C0\u7D22\u8BCD",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("textarea", { value: question, onChange: (e) => ask(e.target.value) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u7ACB\u573A",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { value: stance, onChange: (e) => setStance(e.target.value) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u6838\u5BF9\u65F6\u70B9",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { value: asOf, onChange: (e) => asAt(e.target.value) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u6A21\u578B ID",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { value: model, onChange: (e) => setModel(e.target.value) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        "\u7814\u7A76\u8C03\u7528\u4E0A\u9650",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "number", min: "1", max: "20", value: limit, onChange: (e) => budget(+e.target.value) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: !sources.length || !question.trim(), onClick: () => start("research"), children: "\u62DF\u8BA2\u7814\u7A76\u4EFB\u52A1" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: sources.length !== 1, onClick: () => start("overview"), children: "\u751F\u6210\u5C42\u7EA7\u6982\u89C8" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: sources.length !== 1, onClick: () => start("graph"), children: "\u63D0\u53D6\u5019\u9009\u5173\u8054" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: !sources.length, onClick: () => invoke(async () => {
        const result = await request("status", { op: "lookup", sources, query: question });
        return () => {
          show(result);
          view(null);
        };
      }), children: "\u6253\u5F00\u5C42\u7EA7\u6982\u89C8\u4E0E\u539F\u6587\u68C0\u7D22" })
    ] }),
    task && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        task.id,
        " \xB7 ",
        labels[task.state],
        " ",
        task.error,
        " \xB7 \u6A21\u578B ",
        task.model || "\u672A\u914D\u7F6E",
        " \xB7 \u5DF2\u8C03\u7528 ",
        task.used,
        "\uFF0C\u4F59 ",
        task.remaining,
        " \u6B21"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: task.pin?.map((d) => d.title + " \xB7 " + (d.wiki_id || d.documentId) + " \xB7 " + d.revision).join("\uFF0C") }),
      task.estimate && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        "\u9884\u8BA1\u5206\u7EC4 ",
        task.estimate.groups,
        "\uFF0C\u672C\u5C42\u6700\u591A\u4E24\u7EC4\u540C\u65F6\u6267\u884C\u3002\u6982\u89C8\u53EF\u80FD\u53EA\u8BFB\u6BCF\u5757\u5F00\u5934\u3002"
      ] }),
      task.question && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        task.question,
        " \xB7 ",
        task.stance,
        " \xB7 ",
        task.asOf
      ] }),
      task.plan && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        "\u8BA1\u5212 ",
        task.plan
      ] }),
      task.notes && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        "\u79C1\u6709\u7B14\u8BB0 ",
        task.notes
      ] }),
      task.log && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("summary", { children: [
          "\u68C0\u7D22\u548C\u539F\u4EF6\u8BFB\u53D6 ",
          task.log.length,
          " \u6B21"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("pre", { children: JSON.stringify(task.log, null, 2) })
      ] }),
      task.preview && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("fieldset", { disabled: busy, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("legend", { children: "\u6838\u5BF9\u672C\u6B65\u5168\u90E8\u53D1\u9001\u5185\u5BB9" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("pre", { children: JSON.stringify(task.preview.messages, null, 2) }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "checkbox", checked, onChange: (e) => confirm(e.target.checked) }),
          "\u5DF2\u9010\u9879\u68C0\u67E5\u8131\u654F\u5185\u5BB9\uFF0C\u540C\u610F\u672C\u6B21\u53D1\u9001"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: !checked, onClick: () => operate("resume", { id: task.id, token: task.preview.token, confirm: true }), children: "\u6267\u884C\u672C\u6B65" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: !checked || !activeThreadId, onClick: () => operate("resume", { id: task.id, token: task.preview.token, threadId: activeThreadId, arm: true }), children: "\u6388\u6743\u5F53\u524D\u4F1A\u8BDD\u5DE5\u5177\u6267\u884C\u672C\u6B65" })
      ] }),
      !done.includes(task.state) && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy, onClick: () => operate("resume", { id: task.id }), children: "\u6062\u590D\u5E76\u9884\u89C8\u4E0B\u4E00\u6B65" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { onClick: () => operate("cancel", { id: task.id }), children: "\u53D6\u6D88\u4EFB\u52A1" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy, onClick: () => get(task.id), children: "\u5237\u65B0\u4EFB\u52A1" }),
      task.report && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("pre", { children: task.report.body }),
        task.report.references.map((r, i) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("button", { onClick: () => detail(r.id, task.id, r.quote), children: [
          "\u56DE\u770B\u811A\u6CE8 ",
          i + 1
        ] }, i)),
        task.state === "completed" && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { disabled: busy, onClick: download, children: "\u4E0B\u8F7D\u7814\u7A76\u62A5\u544A" })
      ] })
    ] }),
    lookup && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        lookup.priority === "original" ? "\u539F\u6587\u4F18\u5148" : "\u6982\u89C8\u8F85\u52A9",
        " \xB7 \u5173\u7CFB\u548C\u6458\u8981\u4EC5\u4F5C\u7EBF\u7D22"
      ] }),
      lookup.errors.map((e, i) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        e.code,
        " \xB7 \u53EF\u9009\u4E2D\u6765\u6E90\u91CD\u65B0\u751F\u6210"
      ] }, i)),
      lookup.hits.map((h3) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("summary", { children: [
          h3.title,
          " \xB7 ",
          h3.content.slice(0, 70)
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { onClick: () => detail(h3.id), children: "\u67E5\u770B\u539F\u6BB5" })
      ] }, h3.id)),
      lookup.tree.map((n) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("summary", { children: [
          "\u7B2C ",
          n.level,
          " \u5C42 \xB7 ",
          n.summary
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: n.ranges.map((r) => r.id + " \u8BFB\u53D6 " + r.end + "/" + r.total + (r.truncated ? "\uFF08\u622A\u65AD\uFF09" : "")).join("\uFF1B") }),
        n.sourceChunkIds.map((id) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("button", { onClick: () => detail(id), children: [
          "\u56DE\u67E5 ",
          id
        ] }, id))
      ] }, n.id)),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h4", { children: "\u5019\u9009\u5173\u8054 \xB7 \u539F\u6BB5\u5171\u73B0" }),
      lookup.svg && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("img", { alt: "\u672A\u6838\u5B9E\u7684\u5171\u73B0\u5173\u7CFB\u56FE", src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(lookup.svg) }),
      lookup.graphCitationChains.map((chain, i) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("summary", { children: [
          chain.length,
          " \u8DF3\u6765\u6E90\u7EBF\u7D22"
        ] }),
        chain.map((s, j) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
          s.from,
          " \u2192 ",
          s.to,
          " \xB7 ",
          s.caution ? "\u542B\u5426\u8BA4\u6216\u5F15\u8FF0\uFF0C\u4E0D\u80FD\u8BA4\u5B9A\u5173\u7CFB" : "\u5171\u73B0\u5019\u9009",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { onClick: () => detail(s.chunkId), children: "\u56DE\u67E5\u539F\u6BB5" }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "checkbox" }),
            "\u6211\u5DF2\u6838\u5BF9\u672C\u6BB5\uFF08\u4EC5\u672C\u9875\uFF0C\u4E0D\u5199\u6848\u4EF6\u4E8B\u5B9E\uFF09"
          ] })
        ] }, j))
      ] }, chain.map((s) => s.chunkId).join() + i))
    ] }),
    original && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        original.title,
        " \xB7 \u7248\u672C ",
        original.revision,
        " \xB7 ",
        original.id,
        " ",
        original.match
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("pre", { children: [
        JSON.stringify(original.position),
        "\n",
        original.content
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "status", children: busy ? "\u5904\u7406\u4E2D\u2026" : message })
  ] });
}

// plugins/dsh-engine/knowledge/client/source-manager.tsx
var import_react3 = require("react");
var import_jsx_runtime3 = require("react/jsx-runtime");
var stateLabel = { idle: "\u672A\u5F00\u542F", closed: "\u5DF2\u5173\u95ED", unavailable: "\u4E0D\u53EF\u7528", interrupted: "\u4E2D\u65AD\uFF0C\u9700\u7EED\u626B", evicted: "\u5DF2\u8BA9\u51FA\u76D1\u542C\u540D\u989D", complete: "\u5B8C\u6574\u626B\u63CF", running: "\u626B\u63CF\u4E2D", partial: "\u626B\u63CF\u4E0D\u5B8C\u6574", failed: "\u5931\u8D25", disabled: "\u4E0D\u7EB3\u5165\u4E8B\u5B9E\u6E90", unsupported: "\u683C\u5F0F\u4E0D\u652F\u6301", degraded: "\u90E8\u5206\u53EF\u7528", ready: "\u53EF\u7528" };
var reasonLabel = { model_missing: "\u5411\u91CF\u6A21\u578B\u672A\u5B89\u88C5\uFF0C\u5F85\u7D22\u5F15", embedding_failed: "\u5411\u91CF\u751F\u6210\u5931\u8D25", parse_failed: "\u89E3\u6790\u5931\u8D25\uFF0C\u8BF7\u8F6C\u6362\u683C\u5F0F", empty: "\u7A7A\u6587\u6863", needsOCR: "OCR \u5F85\u5904\u7406", encrypted: "\u8BF7\u5148\u89E3\u5BC6", missingCachedValue: "\u90E8\u5206\u516C\u5F0F\u7F3A\u5C11\u7F13\u5B58\u503C", video_selection_required: "\u8BF7\u5728\u89C6\u9891\u9875\u660E\u786E\u9009\u53D6", scan_file_limit: "\u6587\u4EF6\u8FC7\u5927", ENOSPC: "\u78C1\u76D8\u7A7A\u95F4\u4E0D\u8DB3" };
function dataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
function SourceManager({ api: api2, initialCase, wiki }) {
  const [entry, setEntry] = (0, import_react3.useState)(initialCase || ""), [caseId, setCase] = (0, import_react3.useState)("");
  const [kind, setKind] = (0, import_react3.useState)("original"), [files, setFiles] = (0, import_react3.useState)([]), [replace, setReplace] = (0, import_react3.useState)(null);
  const [jurisdiction, setJurisdiction] = (0, import_react3.useState)(""), [version, setVersion] = (0, import_react3.useState)("");
  const [scan, setScan] = (0, import_react3.useState)(null), [status, setStatus] = (0, import_react3.useState)(null), [hits, setHits] = (0, import_react3.useState)([]);
  const [text, setText] = (0, import_react3.useState)(""), [message, setMessage] = (0, import_react3.useState)(""), [busy, setBusy] = (0, import_react3.useState)(false), [filtered, setFiltered] = (0, import_react3.useState)(false);
  const mounted = (0, import_react3.useRef)(true), serial = (0, import_react3.useRef)(0);
  const request = (action, extra = {}) => api2("/sources", { caseId, wiki_id: wiki || void 0, action, ...extra });
  (0, import_react3.useEffect)(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      serial.current++;
    };
  }, []);
  (0, import_react3.useEffect)(() => {
    setStatus(null);
    setHits([]);
    setScan(null);
    setReplace(null);
    setFiles([]);
    setMessage("");
    if (!caseId) return;
    void perform(async () => {
      const r = await request("scan");
      return r.scan.state === "complete" ? "\u5DF2\u5B8C\u6210\u9996\u6B21\u626B\u63CF" : "\u8BF7\u6838\u5BF9\u626B\u63CF\u72B6\u6001";
    });
    const timer = setInterval(() => {
      const token = serial.current;
      request("scanStatus").then((r) => {
        if (token === serial.current) setScan(r.scan);
      }, (error) => {
        if (token === serial.current) {
          setScan(null);
          setHits([]);
          setStatus(null);
          setMessage(error.message);
        }
      });
    }, 5e3);
    return () => {
      clearInterval(timer);
      serial.current++;
      request("close").catch((error) => console.warn("\u5173\u95ED\u672C\u6848\u76D1\u542C\u5931\u8D25", error.message));
    };
  }, [caseId, wiki]);
  async function perform(action) {
    const token = ++serial.current;
    setMessage("");
    setBusy(true);
    try {
      const msg = await action();
      if (token !== serial.current) return;
      setMessage(msg || "");
      const { scan: scan2 } = await request("scanStatus");
      if (token !== serial.current) return;
      setScan(scan2);
      try {
        const result = await request("status");
        if (token === serial.current) setStatus(result);
      } catch (error) {
        if (token === serial.current) {
          setStatus(null);
          setMessage((msg || "") + " " + (error.message.includes("not_initialized") ? "\u5C1A\u672A\u4E0A\u4F20\u6848\u4EF6\u539F\u4EF6" : "\u6765\u6E90\u4E0D\u53EF\u7528 \xB7 " + error.message));
        }
      }
    } catch (error) {
      if (token === serial.current) {
        setStatus(null);
        setHits([]);
        setMessage(error.message);
      }
    } finally {
      if (token === serial.current) setBusy(false);
    }
  }
  async function upload() {
    const reports = [];
    setHits([]);
    const token = serial.current;
    for (const file of files) {
      if (!mounted.current || serial.current !== token) break;
      try {
        if (file.size > 10 * 1024 * 1024) throw Error("\u8D85\u8FC7 10 MiB");
        const r = await request("upload", {
          filename: file.name,
          encoding: "base64",
          content: await dataUrl(file),
          metadata: { path: file.webkitRelativePath || file.name, timestamp: new Date(file.lastModified).toISOString(), jurisdiction, version },
          source_kind: replace?.source_kind || kind,
          documentId: replace?.documentId,
          revision: replace?.revision
        });
        reports.push(file.name + " \xB7 " + (reasonLabel[r.reason] || reasonLabel[r.quality] || r.reason || r.quality));
      } catch (error) {
        reports.push(file.name + " \xB7 " + error.message);
      }
    }
    setReplace(null);
    setFiles([]);
    return reports.join("\uFF0C");
  }
  const retry = (id) => perform(async () => {
    const { results } = await request("retry", { sourceId: id });
    return results[0].ok ? "\u91CD\u8BD5\u6210\u529F" : "\u91CD\u8BD5\u672A\u5B8C\u6210 \xB7 " + (reasonLabel[results[0].reason] || results[0].reason || "\u8BF7\u6838\u5BF9\u6587\u4EF6");
  });
  const download = (sourceId, revision) => perform(async () => {
    const row = await request("read", { sourceId, revision });
    if (!mounted.current) return;
    const a = document.createElement("a");
    a.download = row.filename;
    a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(row.content), (x) => x.charCodeAt(0))]));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3e4);
  });
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("details", { "data-kb-sources": "", style: { paddingBlock: 8, overflowWrap: "anywhere" }, children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("summary", { children: "\u6848\u4EF6\u539F\u4EF6\u4E0E\u76EE\u5F55\u5DE1\u68C0" }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { children: "\u4EC5\u7D22\u5F15\u6240\u9009\u6848\u4EF6\u7684\u539F\u6587\u3002\u77E5\u8BC6\u5E93\u5F52\u7EB3\u987B\u53E6\u884C\u6838\u5BF9\uFF0C\u672A\u547D\u4E2D\u4E0D\u80FD\u8BC1\u660E\u6750\u6599\u4E0D\u5B58\u5728\u3002" }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("input", { "aria-label": "\u539F\u4EF6\u6848\u4EF6\u7F16\u53F7", value: entry, onChange: (e) => setEntry(e.target.value) }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { disabled: !entry.trim() || busy, onClick: () => setCase(entry.trim()), children: "\u6253\u5F00\u5E76\u76D1\u542C" }),
    caseId && busy && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => {
      serial.current++;
      setCase("");
      setBusy(false);
    }, children: "\u505C\u6B62\u672C\u6848\u5DE1\u68C0\u5E76\u5173\u95ED" }),
    caseId && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("fieldset", { disabled: busy, style: { minWidth: 0 }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("legend", { children: [
        "\u5F53\u524D\u6848\u4EF6 ",
        caseId
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => setCase(""), children: "\u5173\u95ED\u672C\u6848" }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => perform(() => request("scan").then(() => "")), children: "\u91CD\u65B0\u626B\u63CF" }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
        stateLabel[scan?.state],
        " \xB7 ",
        scan?.watching ? "\u76D1\u542C\u4E2D" : "\u672A\u76D1\u542C",
        scan?.state !== "complete" && " \xB7 \u672A\u786E\u8BA4\u540C\u6B65\uFF0C\u4FDD\u7559\u539F\u7D22\u5F15"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
        "\u4E0A\u6B21\u626B\u63CF ",
        scan?.scannedAt ? new Date(scan.scannedAt).toLocaleString("zh-CN") : "\u6682\u65E0\u8BB0\u5F55"
      ] }),
      scan?.issues.map((i, n) => /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
        i.path,
        " ",
        i.code
      ] }, n)),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("summary", { children: [
          "\u76EE\u5F55\u6587\u4EF6 ",
          scan?.files.length || 0
        ] }),
        scan?.files.map((item) => /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
          item.path,
          " \xB7 ",
          stateLabel[item.state],
          " ",
          reasonLabel[item.reason] || item.reason,
          item.state === "failed" && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => retry(item.id), children: "\u91CD\u8BD5" })
        ] }, item.id))
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("select", { "aria-label": "\u6765\u6E90\u7C7B\u522B", value: replace?.source_kind || kind, disabled: !!replace, onChange: (e) => setKind(e.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("option", { value: "original", children: "\u539F\u6587\u6750\u6599" }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("option", { value: "deliverable", children: "\u5DF1\u65B9\u6210\u679C\uFF08\u4E0D\u8FDB\u5165\u4E8B\u5B9E\u6E90\uFF09" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("input", { "aria-label": "\u6CD5\u57DF", value: jurisdiction, placeholder: "\u6CD5\u57DF\uFF08\u81EA\u8FF0\uFF09", onChange: (e) => setJurisdiction(e.target.value) }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("input", { "aria-label": "\u7248\u672C", value: version, placeholder: "\u7248\u672C\u6216\u65F6\u671F\uFF08\u672A\u6838\uFF09", onChange: (e) => setVersion(e.target.value) })
      ] }),
      replace && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
        "\u66FF\u6362 ",
        replace.filename,
        " v",
        replace.revision,
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => setReplace(null), children: "\u53D6\u6D88\u66FF\u6362" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("label", { children: [
        "\u6587\u4EF6",
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("input", { type: "file", multiple: !replace, onChange: (e) => setFiles(Array.from(e.target.files)) })
      ] }),
      !replace && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("label", { children: [
        "\u6307\u5B9A\u76EE\u5F55",
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("input", { type: "file", webkitdirectory: "", multiple: true, onChange: (e) => setFiles(Array.from(e.target.files)) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("button", { disabled: !files.length || replace && files.length !== 1, onClick: () => perform(upload), children: [
        "\u767B\u8BB0\u539F\u4EF6\uFF08",
        files.length,
        "\uFF09"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { children: files.map((f) => f.webkitRelativePath || f.name).join("\uFF0C") }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("label", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("input", { type: "checkbox", checked: filtered, onChange: (e) => setFiltered(e.target.checked) }),
        "\u4EC5\u5931\u8D25"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
        "\u4E0A\u4F20\u6765\u6E90 \xB7 ",
        stateLabel[status?.health] || "\u5C1A\u672A\u53D6\u5F97"
      ] }),
      status?.items.filter((s) => !filtered || s.state === "failed").map((s) => /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
        s.metadata.path || s.filename,
        " v",
        s.revision,
        " \xB7 ",
        s.metadata.timestamp || new Date(s.created).toISOString(),
        " \xB7 ",
        s.metadata.jurisdiction,
        " ",
        s.metadata.version,
        " \xB7 \u6548\u529B\u672A\u6838",
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("br", {}),
        stateLabel[s.state],
        " ",
        reasonLabel[s.quality] || s.quality,
        " ",
        reasonLabel[s.reason] || s.reason,
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => download(s.documentId, s.revision), children: "\u67E5\u770B\u539F\u4EF6" }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => {
          setReplace(s);
          setFiles([]);
        }, children: "\u63D0\u4EA4\u65B0\u7248" }),
        s.retryable && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => retry(s.sourceId), children: "\u91CD\u8BD5" }),
        s.state === "ready" && s.signature && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => perform(async () => {
          const { results } = await request("retry", { sourceId: s.sourceId, reembed: true });
          return results[0].ok ? "\u5DF2\u66F4\u65B0\u5411\u91CF" : "\u5411\u91CF\u66F4\u65B0\u672A\u6210\u529F\uFF0C\u65E7\u7D22\u5F15\u4FDD\u7559";
        }), children: "\u91CD\u5EFA\u5411\u91CF" })
      ] }, s.documentId)),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("input", { "aria-label": "\u539F\u6587\u68C0\u7D22\u8BCD", value: text, onChange: (e) => setText(e.target.value) }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { disabled: !text.trim(), onClick: () => perform(async () => {
        const result = await request("search", { query: text });
        setHits(result.items);
        return result.note;
      }), children: "\u67E5\u539F\u6587" }),
      hits.map((r) => /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("blockquote", { style: { whiteSpace: "pre-wrap" }, children: [
        r.quote,
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("br", {}),
        r.section.join(" \u203A "),
        " ",
        r.sheet,
        " ",
        r.cell,
        " ",
        r.page && "\u9875 " + r.page,
        " ",
        r.paragraph != null && "\u6BB5 " + (r.paragraph + 1),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("button", { onClick: () => download(r.source_id, r.source_revision), children: [
          "\u539F\u4EF6 v",
          r.source_revision
        ] })
      ] }, r.id))
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "status", children: busy ? "\u6B63\u5728\u5904\u7406\u2026" : message })
  ] });
}

// plugins/dsh-engine/knowledge/client/qa-panel.js
var import_react4 = __toESM(require("react"), 1);
var h = import_react4.default.createElement;
var labels2 = {
  draft: "\u5F85\u6838\u8349\u7A3F",
  completed: "\u5DF2\u751F\u6210",
  full_text_required: "\u4EC5\u6709\u76EE\u5F55",
  indexing: "\u7B49\u5F85\u7D22\u5F15",
  no_hits: "\u672A\u547D\u4E2D",
  running: "\u6B63\u5728\u751F\u6210",
  interrupted: "\u5DF2\u4E2D\u65AD",
  failed: "\u5931\u8D25",
  cancelled: "\u5DF2\u505C\u6B62",
  timeout: "\u5DF2\u8D85\u65F6",
  unindexed: "\u672A\u84B8\u998F",
  empty: "\u672A\u547D\u4E2D",
  matched: "\u6709\u547D\u4E2D",
  privacy_unavailable: "\u8131\u654F\u9884\u89C8\u4E0D\u53EF\u7528\uFF0C\u4EC5\u53EF\u672C\u5730\u6838\u5BF9",
  model_unavailable: "\u6A21\u578B\u672A\u5B8C\u6210\uFF0C\u5DF2\u4FDD\u7559\u6765\u6E90\u548C\u8349\u7A3F",
  box: "\u539F\u5757\u6846",
  page: "\u539F\u9875",
  paragraph: "\u6BB5\u843D",
  line: "\u884C",
  document: "\u6587\u6863",
  summary: "\u5F52\u7EB3\u9875"
};
var label = (v) => labels2[v] || v;
var button = (label2, onClick, disabled = false) => h("button", { type: "button", onClick, disabled }, label2);
var pre = (text) => h("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 330, overflow: "auto", padding: 8 } }, text);
var field = (value, set, placeholder) => h("input", { value, placeholder, "aria-label": placeholder, onChange: (e) => set(e.target.value) });
var toggle = (xs, set, id) => h("input", { type: "checkbox", checked: xs.includes(id), onChange: () => set(xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]) });
function Questions({ api: api2, initialCase }) {
  const [cases, setCases] = (0, import_react4.useState)([]), [id, select] = (0, import_react4.useState)(initialCase || ""), [error, report] = (0, import_react4.useState)("");
  (0, import_react4.useEffect)(() => {
    let live = true;
    if (initialCase) select(initialCase);
    api2("/qa", { action: "cases" }).then((r) => {
      if (live) setCases(r.cases);
    }, (e) => {
      if (live) report(e.message);
    });
    return () => {
      live = false;
    };
  }, [initialCase]);
  return h(
    "section",
    { "data-kb-questions": "", style: { padding: "10px 4px", lineHeight: 1.8, overflowWrap: "anywhere" } },
    h("strong", null, "\u6848\u5377\u95EE\u7B54\u4E0E\u591A\u5E93\u5F15\u6587"),
    error && h("p", { role: "alert" }, error),
    h(
      "select",
      { "aria-label": "\u95EE\u7B54\u6848\u5377", value: id, onChange: (e) => select(e.target.value) },
      h("option", { value: "" }, "\u9009\u62E9\u672C\u6848"),
      cases.map((c) => h("option", { key: c.id, value: c.id }, c.title + " \xB7 " + c.id))
    ),
    id && h(Panel, { api: api2, key: id, caseId: id })
  );
}
function Panel({ api: api2, caseId }) {
  const [library, setLibrary] = (0, import_react4.useState)({ items: [], groups: [] }), [wikiIds, setWiki] = (0, import_react4.useState)([]), [priority, setPriority] = (0, import_react4.useState)([]);
  const [groupId, setGroup] = (0, import_react4.useState)(""), [name, setName] = (0, import_react4.useState)(""), [note, setNote] = (0, import_react4.useState)("");
  const [data, setData] = (0, import_react4.useState)({ items: [], documents: [], history: [] }), [ids, setIds] = (0, import_react4.useState)([]), [files, setFiles] = (0, import_react4.useState)([]);
  const [query, setQuery] = (0, import_react4.useState)(""), [model, setModel] = (0, import_react4.useState)(""), [message, setMessage] = (0, import_react4.useState)(null);
  const [profile, setProfile] = (0, import_react4.useState)({}), [filter, setFilter] = (0, import_react4.useState)(""), [selected, setSelected] = (0, import_react4.useState)([]);
  const [answer, setAnswer] = (0, import_react4.useState)(""), [detail, setDetail] = (0, import_react4.useState)(null), [scan, setScan] = (0, import_react4.useState)(null);
  const [error, report] = (0, import_react4.useState)(""), [busy, setBusy] = (0, import_react4.useState)(false), [running, setRunning] = (0, import_react4.useState)(false);
  const [confirmed, confirm] = (0, import_react4.useState)(false), [hop, setHop] = (0, import_react4.useState)(0);
  const epoch = (0, import_react4.useRef)(0), flight = (0, import_react4.useRef)(null);
  const qa = (action, body) => api2("/qa", { caseId, action, ...body });
  const group = library.groups.find((g) => g.id === groupId);
  function show(msg) {
    confirm(false);
    setSelected([]);
    setMessage(msg);
    setAnswer(msg?.answer || "");
    setDetail(null);
  }
  function act(fn) {
    const token = ++epoch.current;
    setBusy(true);
    report("");
    Promise.resolve().then(fn).then((done2) => {
      if (epoch.current === token) done2?.();
    }, (e) => {
      if (epoch.current === token) {
        report(e.message);
        setDetail(null);
        if (/denied|unavailable|login/.test(e.message)) show(null);
      }
    }).finally(() => {
      if (epoch.current === token) setBusy(false);
    });
  }
  function refresh() {
    act(async () => {
      const [next2, libs] = await Promise.all([qa("list"), api2("/groups", { action: "list" })]);
      return () => {
        setData(next2);
        setLibrary(libs);
        show(null);
        setIds([]);
        setScan(null);
        setWiki([]);
        setGroup("");
        setPriority([]);
      };
    });
  }
  (0, import_react4.useEffect)(() => {
    refresh();
    return () => {
      epoch.current++;
      if (flight.current) qa("stop", { messageId: flight.current }).catch((e) => console.warn(e.message));
    };
  }, []);
  const changeGroup = (action) => act(async () => {
    if (action === "members") await api2("/groups/members", { groupId, add: wikiIds, remove: group.members.filter((i) => !wikiIds.includes(i)) });
    else await api2("/groups", { action, groupId, name, note });
    return refresh;
  });
  const next = (cursor) => act(async () => {
    const result = await qa("scan", cursor ? { cursor } : { documentIds: ids });
    return () => setScan(result);
  });
  const ask = () => act(async () => {
    const result = await qa("preview", { documentIds: ids, query, model, groupId, wikiIds, priority, hop });
    return () => show(result.message);
  });
  const submit = () => act(async () => {
    const { id: messageId, messages, ticket, model: model2 } = message;
    setRunning(true);
    flight.current = messageId;
    confirm(false);
    try {
      const result = await qa("start", { messageId, messages, ticket, model: model2, confirmed: true });
      return () => show(result.message);
    } finally {
      flight.current = null;
      setRunning(false);
    }
  });
  const view = (s) => act(async () => {
    setDetail(null);
    const result = await api2("/citations/detail", { caseId, messageId: message.id, citationId: s.id });
    return () => setDetail(result);
  });
  const row = { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" };
  return h(
    "div",
    null,
    h(
      "fieldset",
      { disabled: busy },
      h("legend", null, "1 \xB7 \u660E\u786E\u9009\u62E9\u6750\u6599\u548C\u8D44\u6599\u5E93"),
      button("\u5237\u65B0\u6E05\u5355", refresh),
      button("\u626B\u63CF\u672C\u6848\u6587\u4EF6", () => act(async () => {
        const r = await qa("refresh");
        return () => setFiles(r.items);
      })),
      files.map((f) => h("div", { key: f.document }, f.path, " \xB7 ", f.revision, button("\u89E3\u6790", () => act(async () => {
        const r = await qa("parse", f);
        return () => report("\u4F5C\u4E1A " + r.jobId + " \xB7 " + r.status + "\uFF0C\u5B8C\u6210\u540E\u8BF7\u5237\u65B0\u6E05\u5355");
      })))),
      h(
        "details",
        null,
        h("summary", null, "\u672C\u6B21\u767B\u8BB0\u4FE1\u606F\uFF08\u4EBA\u5DE5\u586B\u5199\uFF0C\u7F3A\u5931\u5B57\u6BB5\u7559\u7A7A\uFF09"),
        h(
          "div",
          { style: row },
          h(
            "select",
            { "aria-label": "\u6750\u6599\u6027\u8D28", value: profile.kind || "", onChange: (e) => setProfile({ ...profile, kind: e.target.value }) },
            h("option", { value: "" }, "\u5F85\u5206\u7C7B"),
            ["\u6CD5\u89C4", "\u5224\u4F8B", "\u89C2\u70B9", "\u4F01\u4E1A\u5236\u5EA6", "\u5236\u5EA6\u76EE\u5F55", "\u57F9\u8BAD\u5EFA\u8BAE", "\u5F8B\u5E08\u53C2\u8003\u6E05\u5355", "\u4E2A\u4EBA\u7A3F", "\u5458\u5DE5\u6863\u6848"].map((v) => h("option", { key: v }, v))
          ),
          Object.entries({ purpose: "\u7528\u9014", jurisdiction: "\u6CD5\u57DF", maintainer: "\u7EF4\u62A4\u4EBA", checkedAt: "\u6838\u9A8C\u65E5\u671F", source: "\u6765\u6E90\u6216\u5916\u90E8\u94FE\u63A5", author: "\u4F5C\u8005", number: "\u6587\u53F7\u6216\u6848\u53F7", effectiveDate: "\u65BD\u884C\u65E5\u671F", court: "\u6CD5\u9662", topic: "\u89C2\u70B9\u4E3B\u9898" }).map(([key, label2]) => h("label", { key }, field(profile[key] || "", (v) => setProfile({ ...profile, [key]: v }), label2)))
        )
      ),
      data.items.map((i) => h("div", { key: i.document }, i.title, " \xB7 ", i.revision, button("\u767B\u8BB0\u5230\u95EE\u7B54", () => act(async () => {
        await qa("publish", { ...i, profile });
        setProfile({});
        return refresh;
      })))),
      field(filter, (v) => {
        setFilter(v);
        setIds([]);
        setScan(null);
        show(null);
      }, "\u7B5B\u9009\u6765\u6E90\u3001\u7528\u9014\u3001\u6CD5\u57DF\u3001\u7EF4\u62A4\u4EBA\u3001\u7248\u672C\u6216\u65E5\u671F"),
      data.documents.filter((d) => [d.title, d.revision, ...Object.values(d.profile)].join(" ").includes(filter)).map((d) => h("div", { key: d.id }, h(
        "label",
        null,
        toggle(ids, (x) => {
          setIds(x);
          setScan(null);
          show(null);
        }, d.id),
        d.title,
        " \xB7 ",
        Object.values(d.profile).join(" / "),
        " \xB7 ",
        d.revision,
        " \xB7 ",
        d.status,
        " \xB7 ",
        d.chunks,
        " \u5757"
      ))),
      button("\u8FDE\u7EED\u8BFB\u9009\u4EF6", () => next(), !ids.length),
      scan && h(
        "div",
        null,
        scan.coverage.consumed + "/" + scan.coverage.total + " \u5757 \xB7 " + (scan.coverage.complete ? "\u5DF2\u8BFB\u81F3\u672B\u5C3E" : "\u672A\u5B8C\u6574"),
        pre(scan.items.map((i) => i.title + " @ " + i.sourceRevision + " \xB7 " + i.seq + "\n" + i.content).join("\n")),
        scan.cursor && button("\u4E0B\u4E00\u6279", () => next(scan.cursor))
      ),
      h("p", null, "\u672C\u673A KS \xB7 \u591A\u5E93\u6216\u7EC4\u68C0\u7D22\u3002\u4F18\u5148\u7EA7\u53EA\u5F71\u54CD\u68C0\u7D22\u987A\u5E8F\u3002"),
      h("select", { value: groupId, "aria-label": "\u8D44\u6599\u5E93\u7EC4", onChange: (e) => {
        const g = library.groups.find((i) => i.id === e.target.value);
        setGroup(g?.id || "");
        setWiki(g?.members || []);
        setName(g?.name || "");
        setNote(g?.note || "");
        show(null);
      } }, h("option", { value: "" }, "\u76F4\u63A5\u9009\u62E9\u8D44\u6599\u5E93"), library.groups.map((g) => h("option", { key: g.id, value: g.id }, g.name))),
      library.items.map((i) => h(
        "div",
        { key: i.wiki_id },
        h("label", null, toggle(wikiIds, (x) => {
          setWiki(x);
          show(null);
        }, i.wiki_id), i.name, " \xB7 ", i.status),
        h("label", null, toggle(priority, setPriority, i.wiki_id), "\u4F18\u5148")
      )),
      h(
        "div",
        { style: row },
        field(name, setName, "\u7EC4\u540D"),
        field(note, setNote, "\u8BF4\u660E"),
        button("\u65B0\u5EFA\u7A7A\u7EC4", () => changeGroup("create"), !!group),
        group?.editable && button("\u6539\u540D\u4E0E\u8BF4\u660E", () => changeGroup("rename")),
        group?.editable && button("\u66F4\u65B0\u7EC4\u6210\u5458", () => changeGroup("members")),
        group?.editable && button("\u5220\u9664\u7EC4", () => {
          if (window.confirm("\u4EC5\u5220\u9664\u6B64\u7EC4\uFF0C\u4FDD\u7559\u5404\u8D44\u6599\u5E93\uFF1F")) changeGroup("delete");
        })
      ),
      group && h("p", null, "\u68C0\u7D22\u91C7\u7528\u5DF2\u4FDD\u5B58\u7684\u7EC4\u6210\u5458\u53CA\u5F53\u524D\u6743\u9650\u3002\u53D8\u66F4\u540E\u8BF7\u5148\u66F4\u65B0\u7EC4\u6210\u5458\u3002")
    ),
    h(
      "fieldset",
      { disabled: busy },
      h("legend", null, "2 \xB7 \u672C\u5730\u63D0\u95EE\u4E0E\u5BA1\u9605"),
      h(
        "div",
        { style: row },
        field(query, (q) => {
          setQuery(q);
          show(null);
        }, "\u8F93\u5165\u95EE\u9898"),
        field(model, (m) => {
          setModel(m);
          show(null);
        }, "\u6A21\u578B ID\uFF08\u7559\u7A7A\u4EC5\u672C\u5730\uFF09"),
        h("select", { value: hop, onChange: (e) => setHop(Number(e.target.value)) }, [0, 1, 2].map((n) => h("option", { key: n, value: n }, n ? n + " \u8DF3" : "\u7EAF\u5173\u952E\u8BCD"))),
        button("\u68C0\u7D22\u5E76\u9884\u89C8", ask, !query.trim() || !(ids.length || wikiIds.length || group))
      ),
      h(
        "details",
        null,
        h("summary", null, "\u5386\u53F2\u56DE\u7B54 \xB7 " + data.history.length),
        data.history.map((m) => h("div", { key: m.id }, button(new Date(m.updated).toLocaleString(), () => act(async () => {
          const r = await qa("get", { messageId: m.id });
          return () => show(r.message);
        }))))
      )
    ),
    error && h("p", { role: "alert" }, error),
    message && h(
      "div",
      null,
      h("p", null, label(message.status), " \xB7 ", label(message.warning || message.error) || message.binding.label),
      h("p", null, message.query, " \xB7 \u4EC5\u6240\u9009\u8303\u56F4\uFF0C\u5019\u9009\u4E0D\u8868\u793A\u5DF2\u67E5\u5168\u6216\u6CD5\u5F8B\u610F\u89C1\u3002"),
      message.collections.map((c) => h("p", { key: c.wiki_id }, c.name + " @ " + c.version + " \xB7 " + label(c.state) + " \xB7 " + c.hits.length + " \u6761")),
      message.sources.map((s, i) => h(
        "details",
        { key: s.id },
        h("summary", null, "\u6765\u6E90 " + (i + 1) + " \xB7 " + s.title + " @ " + s.sourceRevision + " \xB7 " + label(s.precision)),
        s.kind === "wiki" && h(
          "p",
          null,
          [s.collection, s.book, s.author, s.page, s.edition, s.type, s.maintainer, s.path].filter(Boolean).join(" \xB7 "),
          " \xB7 wiki \u5F52\u7EB3\uFF0C\u4E0D\u4EE3\u8868\u4F5C\u8005\u672C\u4EBA\u3002\u6548\u529B\u672A\u77E5\uFF0C\u65F6\u70B9\u5F85\u67E5\uFF0C\u89C2\u70B9\u5F85\u6838\u3002"
        ),
        s.profile && h("p", null, [
          s.type,
          s.maintainer,
          s.profile.jurisdiction,
          s.profile.purpose,
          s.profile.source,
          ...Object.values(s.fields || {}),
          s.versionStatus === "updated_or_deleted" ? "\u65E7\u7248 \xB7 \u5F15\u7528\u5F85\u590D\u6838" : ""
        ].filter(Boolean).join(" \xB7 ")),
        pre(s.text),
        s.archiveId && ["\u6CD5\u89C4", "\u5224\u4F8B", "\u4F01\u4E1A\u5236\u5EA6", "\u5F8B\u5E08\u53C2\u8003\u6E05\u5355"].includes(s.type) && s.maintainer && s.profile.checkedAt && h("label", null, toggle(selected, setSelected, s.id), "\u6B64\u6761\u5DF2\u4EBA\u5DE5\u5BA1\u5B9A\uFF0C\u9009\u5165\u672C\u673A\u5305"),
        button("\u56DE\u5230\u539F\u4EF6", () => view(s), busy),
        s.archiveId && button("\u5220\u9664\u6B64\u7248\u5F15\u7528\u7559\u5B58", () => {
          if (window.confirm("\u5220\u9664\u6B64\u56DE\u7B54\u5F15\u7528\u7684\u6280\u672F\u50A8\u5907\u539F\u578B\u672C\uFF1F\u540C\u7248\u5F15\u6587\u5C06\u65E0\u6CD5\u56DE\u8DF3\u3002")) act(async () => {
            await qa("forget", { messageId: message.id, citationId: s.id });
            const r = await qa("get", { messageId: message.id });
            return () => show(r.message);
          });
        }, busy)
      )),
      selected.length > 0 && button("\u5BFC\u51FA\u9009\u5B9A\u5BA1\u5B9A\u6761\u76EE\uFF08\u4EC5\u672C\u673A\uFF0C\u4E0D\u5171\u4EAB\uFF09", () => act(async () => {
        const pkg = await qa("local-package", { messageId: message.id, selected, reviewed: true });
        return () => {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([JSON.stringify(pkg, null, 2)], { type: "application/json" }));
          a.download = "\u5BA1\u5B9A\u6761\u76EE.json";
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1e3);
        };
      }), busy),
      message.ticket && h(
        "div",
        null,
        h("strong", null, "\u5F85\u4EBA\u5DE5\u5BA1\u9605 \xB7 " + message.model + " \xB7 \u81EA\u52A8\u66FF\u6362\u53EF\u80FD\u9057\u6F0F"),
        pre(JSON.stringify(message.messages, null, 2)),
        h("label", null, h("input", { type: "checkbox", checked: confirmed, disabled: busy, onChange: (e) => confirm(e.target.checked) }), "\u5DF2\u5BA1\u9605\u4EE5\u4E0A\u5168\u90E8\u5185\u5BB9\uFF0C\u540C\u610F\u672C\u6B21\u53D1\u9001"),
        button("\u6309\u9884\u89C8\u53D1\u9001", submit, busy || !confirmed)
      ),
      running && button("\u505C\u6B62\u751F\u6210", () => qa("stop", { messageId: message.id }).catch((e) => report(e.message))),
      h("textarea", { value: answer, disabled: busy, style: { width: "100%", minHeight: 90 }, placeholder: "\u4FDD\u7559\u8349\u7A3F\uFF0C\u53EF\u5728\u6B64\u8865\u5199", onChange: (e) => setAnswer(e.target.value) }),
      button("\u4FDD\u5B58\u5E76\u6838\u5BF9\u5F15\u6587", () => act(async () => {
        const r = await qa("save", { messageId: message.id, answer });
        return () => show({ ...r.message, ticket: message.ticket });
      }), busy),
      message.binding.quotes.map((q, i) => h("div", { key: i }, button("\u300C" + q.quote + "\u300D \xB7 " + (q.verified ? "\u5B57\u9762\u4E00\u81F4" : "\u5F85\u6838"), () => view(message.sources.find((s) => s.id === q.source)), busy || !q.source)))
    ),
    detail && h(Original, { detail, ask: (text) => {
      setQuery(text);
      show(null);
    } })
  );
}
function Original({ detail, ask }) {
  const s = detail.source, p = s.positions?.[0];
  const pdf = detail.pdfBase64 && window.__ModuleLoader__.require("juscite/pdf-preview");
  return h(
    "article",
    null,
    h("strong", null, s.title + " @ " + s.sourceRevision),
    h("p", null, p?.paragraph != null ? "\u539F\u6BB5\u843D " + p.paragraph : p?.line != null ? "\u539F\u884C " + p.line : p?.precision === "box" ? "\u539F\u63D0\u53D6\u5757\u4F4D\u7F6E" : s.kind === "wiki" ? "wiki \u5F52\u7EB3\u4E0E\u539F\u4EF6\u5206\u5217" : "\u4EC5\u80FD\u5B9A\u4F4D\u539F\u9875\u6216\u539F\u6587\uFF0C\u65E0\u53EF\u6838\u5BF9\u6846"),
    !pdf && s.text && h("blockquote", null, "\u5F15\u6587\u6240\u5728\u539F\u6587\u5757 \xB7 ", s.text),
    pdf ? h(import_react4.default.Suspense, { fallback: "\u52A0\u8F7D\u539F\u9875\u2026" }, h(pdf, {
      key: s.id,
      sourceId: s.sourceDocId,
      revision: s.sourceRevision,
      base64Content: detail.pdfBase64,
      fileName: s.title,
      initialPage: s.page,
      rects: p?.rects,
      onAskAI: (selection) => ask(selection.text)
    })) : h("pre", { style: { maxHeight: 320, overflow: "auto", whiteSpace: "pre-wrap" } }, (() => {
      const text = detail.content || "";
      const start = text.indexOf(s.text);
      if (start < 0 || start !== text.lastIndexOf(s.text)) return text;
      return [text.slice(0, start), h("mark", { key: "match", ref: (el) => el?.scrollIntoView({ block: "nearest" }) }, s.text), text.slice(start + s.text.length)];
    })()),
    detail.originals?.map((o) => h("div", { key: o.filename }, o.filename, o.not_found ? " \xB7 \u539F\u4EF6\u7F3A\u5931" : o.binary ? " \xB7 \u4E8C\u8FDB\u5236\uFF0C\u8BF7\u4ECE\u77E5\u8BC6\u5E93\u539F\u4EF6\u5165\u53E3\u67E5\u9605" : pre(o.content)))
  );
}

// plugins/dsh-engine/knowledge/assets/ai-law-catalog.json
var ai_law_catalog_default = {
  version: "juscite-ai-law-catalog-20261214",
  reviewed_at: "2026-12-14",
  note: "\u672C\u76EE\u5F55\u7531 Juscite P05-W50 \u72EC\u7ACB\u7F16\u5199\uFF1A\u6761\u76EE\uFF087 \u4F8B + 5 \u6CD5\u6761\u5361 + 6 \u6A21\u677F\uFF09\u4E0E\u6765\u6E90\u4E8B\u5B9E\u7D22\u5F15\uFF08URL\u3001\u91C7\u96C6\u65E5\u671F\u3001\u7C7B\u578B\u3001\u5B57\u8282\u6458\u8981\uFF09\u5747\u4E3A\u7EAF\u4E8B\u5B9E\u5143\u6570\u636E\u4E0E\u81EA\u6709\u6458\u8981\u8FB9\u754C\uFF0C\u672A\u590D\u5236\u6765\u6E90\u4ED3\u5E93\u4EFB\u4F55\u53D7\u9650\u6B63\u6587\u3001\u811A\u672C\u6216\u6A21\u677F\u3002\u6765\u6E90\u4ED3\u5E93\uFF08case_compare\uFF09\u65E0\u8BB8\u53EF\u6587\u4EF6\uFF1D\u672A\u6388\u4E88\u590D\u5236\u6743\uFF0C\u5FEB\u7167\u6B63\u6587\u4E0D\u968F\u5305\u5206\u53D1\uFF1B\u7531\u672C\u673A\u6388\u6743\u526F\u672C\u7ECF legal_snapshot_import \u9010\u4EF6\u5BFC\u5165\u5E76\u6309\u5B57\u8282\u6458\u8981\u4E25\u683C\u6821\u9A8C\uFF0C\u7F3A\u4EF6\u4E0E\u5931\u914D\u4E00\u5F8B\u4E0D\u53EF\u5F15\u7528\u5E76\u5177\u4F53\u663E\u793A\u672A\u6838\u72B6\u6001\u3002\u6761\u76EE\u73B0\u884C\u6027/\u751F\u6548\u65E5\u671F\u4E0D\u968F\u672C\u76EE\u5F55\u65AD\u8A00\uFF08\u6052 status=unknown\u3001effective=null\uFF09\uFF0C\u73B0\u884C\u6CD5\u6E90\u8D70 law-library \u53EA\u8BFB\u5171\u4EAB\u8C03\u7528\u3002",
  cases: [
    {
      id: "case-ai-image-copyright",
      title: "AI \u751F\u6210\u56FE\u7247\u8457\u4F5C\u6743\u7EA0\u7EB7\u6848\uFF08\u5317\u4EAC\u4E92\u8054\u7F51\u6CD5\u9662 2023 \u5E74\u53D7\u7406\uFF09",
      caseNumber: "\uFF082023\uFF09\u4EAC0491\u6C11\u521D11279\u53F7",
      court: "\u5317\u4EAC\u4E92\u8054\u7F51\u6CD5\u9662",
      topic: "\u751F\u6210\u7269\u8457\u4F5C\u6743",
      summaryKind: "\u516C\u5F00\u88C1\u5224\u6458\u8981\uFF08\u7D22\u5F15\u6761\u76EE\uFF1B\u6B63\u6587\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      boundary: "\u9002\u7528\u8FB9\u754C\uFF08\u81EA\u5199\uFF09\uFF1A\u5B9C\u7528\u4E8E\u6BD4\u8F83\u4EBA\u7C7B\u6295\u5165\u5177\u4F53\u53EF\u8BC1\u660E\u7684\u751F\u6210\u7269\u573A\u666F\uFF1B\u4E0D\u80FD\u636E\u6B64\u8BA4\u5B9A\u6240\u6709 AI \u8F93\u51FA\u5F53\u7136\u53D7\u8457\u4F5C\u6743\u4FDD\u62A4\u3002",
      lawIds: ["copyright-law", "spc-ai-opinion"],
      source: {
        id: "snap-image",
        url: "https://www.bjrd.gov.cn/zyfb/zt/16j2crdh2024/bgjd/lygzbg/202401/t20240123_3543208.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "d3737e827365da57a839d6b202411fabdbcd5d8aa125d77a4cd0a2c9298ab09e",
        bytes: 17861,
        snapshot: "image.html"
      },
      secondarySources: [
        {
          id: "snap-review",
          url: "https://www.shszfy.gov.cn/detail.jhtml?id=2025051909080633860ec82bf948302e",
          retrieved_at: "2026-10-13",
          type: "html",
          sha256: "01eca0e074f10019db0e488a880eb1faaee5a3b059f3a271dfbf80fb5dfe8c0b",
          bytes: 93423,
          snapshot: "review.html"
        }
      ]
    },
    {
      id: "case-ai-face-copyright",
      title: "AI \u6362\u8138\u89C6\u9891\u8457\u4F5C\u6743\u7EA0\u7EB7\u6848\uFF08\u4E0A\u6D77 2024 \u5E74\u53D7\u7406\uFF09",
      caseNumber: "\uFF082024\uFF09\u6CAA0114\u6C11\u521D1326\u53F7",
      court: "\u4E0A\u6D77\u5E02\u5609\u5B9A\u533A\u4EBA\u6C11\u6CD5\u9662",
      topic: "\u89C6\u9891\u4E8C\u521B\u4FB5\u6743",
      summaryKind: "\u516C\u5F00\u88C1\u5224\u6458\u8981\uFF08\u7D22\u5F15\u6761\u76EE\uFF1B\u6B63\u6587\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      boundary: "\u9002\u7528\u8FB9\u754C\uFF08\u81EA\u5199\uFF09\uFF1A\u9488\u5BF9\u4F7F\u7528\u4ED6\u4EBA\u4F5C\u54C1\u7D20\u6750\u4F5C AI \u6362\u8138\u518D\u521B\u4F5C\u7684\u4E89\u8BAE\uFF1B\u4E0D\u9884\u8BBE\u5E73\u53F0\u5F53\u7136\u62C5\u8D23\u6216\u5F53\u7136\u514D\u8D23\u3002",
      lawIds: ["copyright-law", "civil-platform"],
      source: {
        id: "snap-ip",
        url: "https://www.court.gov.cn/zixun/xiangqing/462881.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "d081d8be63d8e305508c880faa72bc406aef090c411f4377c01a9fed341161d6",
        bytes: 37146,
        snapshot: "ip.html"
      }
    },
    {
      id: "case-ai-voice-rights",
      title: "AI \u5408\u6210\u58F0\u97F3\u4EBA\u683C\u6743\u7EA0\u7EB7\u6848\uFF08\u5317\u4EAC\u4E92\u8054\u7F51\u6CD5\u9662 2023 \u5E74\u53D7\u7406\uFF09",
      caseNumber: "\uFF082023\uFF09\u4EAC0491\u6C11\u521D12142\u53F7",
      court: "\u5317\u4EAC\u4E92\u8054\u7F51\u6CD5\u9662",
      topic: "\u58F0\u97F3\u4EBA\u683C\u6743",
      summaryKind: "\u516C\u5F00\u88C1\u5224\u6458\u8981\uFF08\u7D22\u5F15\u6761\u76EE\uFF1B\u6B63\u6587\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      boundary: "\u9002\u7528\u8FB9\u754C\uFF08\u81EA\u5199\uFF09\uFF1A\u58F0\u97F3\u6743\u76CA\u53EF\u8BC6\u522B\u6027\u987B\u9010\u6848\u8BC1\u660E\uFF1B\u5F55\u97F3\u5236\u54C1\u6388\u6743\u4E0D\u7B49\u4E8E\u58F0\u97F3\u4EBA\u683C\u6388\u6743\u3002",
      lawIds: ["civil-personality", "civil-platform"],
      source: {
        id: "snap-voice",
        url: "https://www.zsfy.gov.cn/article/view/cateid/7382/id/49267.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "97b9c7eba368977fca56bc93557406dbf843e18a73d480d9f365f0519ec0153b",
        bytes: 39062,
        snapshot: "voice.html"
      },
      secondarySources: [
        {
          id: "snap-personality",
          url: "https://www.court.gov.cn/zixun/xiangqing/467511.html",
          retrieved_at: "2026-10-13",
          type: "html",
          sha256: "fe0e47a2bf44fe183af2a8e41046ad8b05ccc4dee3fa50f127ac2db495ed22a6",
          bytes: 32233,
          snapshot: "personality.html"
        }
      ]
    },
    {
      id: "case-ai-portrait",
      title: "AI \u6362\u8138\u8096\u50CF\u6743\u7EA0\u7EB7\u6848\uFF08\u6848\u53F7\u672A\u62AB\u9732\uFF09",
      caseNumber: "",
      court: "\u5BA1\u7406\u6CD5\u9662\u672A\u62AB\u9732",
      topic: "\u8096\u50CF\u4E0E\u4E2A\u4EBA\u4FE1\u606F",
      summaryKind: "\u516C\u5F00\u6848\u4F8B\u6458\u8981\uFF08\u7D22\u5F15\u6761\u76EE\uFF1B\u6B63\u6587\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      boundary: "\u9002\u7528\u8FB9\u754C\uFF08\u81EA\u5199\uFF09\uFF1A\u6848\u53F7\u7A7A\u7F3A\u4ECD\u7A7A\u7F3A\uFF0C\u4E0D\u5192\u5145\u5B8C\u6574\u88C1\u5224\u5E93\uFF1B\u4EBA\u8138\u7D20\u6750\u6388\u6743\u4E0E\u53EF\u8BC6\u522B\u6027\u5F85\u8BC1\u3002",
      lawIds: ["civil-personality"],
      source: {
        id: "snap-personality",
        url: "https://www.court.gov.cn/zixun/xiangqing/467511.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "fe0e47a2bf44fe183af2a8e41046ad8b05ccc4dee3fa50f127ac2db495ed22a6",
        bytes: 32233,
        snapshot: "personality.html"
      }
    },
    {
      id: "case-generative-service-copyright",
      title: "\u751F\u6210\u5F0F AI \u670D\u52A1\u8F93\u51FA\u4E0E\u77E5\u540D\u5F62\u8C61\u8457\u4F5C\u6743\u7EA0\u7EB7\u6848\uFF08\u5E7F\u5DDE\u4E92\u8054\u7F51\u6CD5\u9662 2024 \u5E74\u53D7\u7406\uFF09",
      caseNumber: "\uFF082024\uFF09\u7CA40192\u6C11\u521D113\u53F7",
      court: "\u5E7F\u5DDE\u4E92\u8054\u7F51\u6CD5\u9662",
      topic: "\u5E73\u53F0\u4E0E\u6A21\u578B\u8D23\u4EFB",
      summaryKind: "\u516C\u5F00\u88C1\u5224\u6458\u8981\uFF08\u7D22\u5F15\u6761\u76EE\uFF1B\u6B63\u6587\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      boundary: "\u9002\u7528\u8FB9\u754C\uFF08\u81EA\u5199\uFF09\uFF1A\u670D\u52A1\u63D0\u4F9B\u8005\u6CE8\u610F\u4E49\u52A1\u987B\u7ED3\u5408\u5177\u4F53\u529F\u80FD\u4E0E\u63AA\u65BD\u8BA4\u5B9A\uFF0C\u4E0D\u636E\u6B64\u5F97\u51FA\u5E73\u53F0\u5F53\u7136\u62C5\u8D23\u3002",
      lawIds: ["copyright-law", "civil-platform"],
      source: {
        id: "snap-review",
        url: "https://www.shszfy.gov.cn/detail.jhtml?id=2025051909080633860ec82bf948302e",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "01eca0e074f10019db0e488a880eb1faaee5a3b059f3a271dfbf80fb5dfe8c0b",
        bytes: 93423,
        snapshot: "review.html"
      }
    },
    {
      id: "case-ai-companion",
      title: "AI \u966A\u4F34\u8F6F\u4EF6\u7F51\u7EDC\u4FB5\u6743\u8D23\u4EFB\u7EA0\u7EB7\u6848\uFF08\u6848\u53F7\u672A\u62AB\u9732\uFF09",
      caseNumber: "",
      court: "\u5BA1\u7406\u6CD5\u9662\u672A\u62AB\u9732",
      topic: "\u4EBA\u683C\u5316\u865A\u62DF\u89D2\u8272",
      summaryKind: "\u516C\u5F00\u6848\u4F8B\u6458\u8981\uFF08\u7D22\u5F15\u6761\u76EE\uFF1B\u6B63\u6587\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      boundary: "\u9002\u7528\u8FB9\u754C\uFF08\u81EA\u5199\uFF09\uFF1A\u4EBA\u683C\u6743\u8981\u7D20\u88AB\u7528\u4E8E\u865A\u62DF\u89D2\u8272\u521B\u4F5C\u7684\u8BA4\u5B9A\u987B\u9010\u9879\u5F85\u8BC1\u3002",
      lawIds: ["civil-personality", "civil-platform"],
      source: {
        id: "snap-analysis",
        url: "https://enipc.court.gov.cn/zh-cn/news/view-6039.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "7ac042be1cec45ea0a378c7864013be7c142c53364fcdf49c261b16a6f3e804f",
        bytes: 106893,
        snapshot: "analysis.html"
      }
    },
    {
      id: "case-ai-hallucination",
      title: "AI\u300C\u5E7B\u89C9\u300D\u751F\u6210\u865A\u5047\u4FE1\u606F\u7F51\u7EDC\u4FB5\u6743\u7EA0\u7EB7\u6848\uFF08\u6848\u53F7\u672A\u62AB\u9732\uFF09",
      caseNumber: "",
      court: "\u5BA1\u7406\u6CD5\u9662\u672A\u62AB\u9732",
      topic: "\u6A21\u578B\u8FC7\u9519\u8D23\u4EFB",
      summaryKind: "\u516C\u5F00\u6848\u4F8B\u6458\u8981\uFF08\u7D22\u5F15\u6761\u76EE\uFF1B\u6B63\u6587\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      boundary: "\u9002\u7528\u8FB9\u754C\uFF08\u81EA\u5199\uFF09\uFF1A\u6A21\u578B\u865A\u6784\u5185\u5BB9\u81F4\u5BB3\u7684\u8FC7\u9519\u4E0E\u56E0\u679C\u5173\u7CFB\u987B\u9010\u9879\u5F85\u8BC1\uFF1B\u4E0D\u80FD\u636E\u68C0\u6D4B\u5206\u6570\u76F4\u63A5\u8BA4\u5B9A\u4FB5\u6743\u6210\u7ACB\u3002",
      lawIds: ["civil-platform", "evidence-rules"],
      source: {
        id: "snap-analysis",
        url: "https://enipc.court.gov.cn/zh-cn/news/view-6039.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "7ac042be1cec45ea0a378c7864013be7c142c53364fcdf49c261b16a6f3e804f",
        bytes: 106893,
        snapshot: "analysis.html"
      }
    }
  ],
  laws: [
    {
      id: "copyright-law",
      title: "\u4E2D\u534E\u4EBA\u6C11\u5171\u548C\u56FD\u8457\u4F5C\u6743\u6CD5",
      authority: "\u5168\u56FD\u4EBA\u5927\u5E38\u59D4\u4F1A",
      versionLabel: "2020 \u5E74\u4FEE\u6B63\u6587\u672C\uFF08\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      effective: null,
      status: "unknown",
      note: "\u73B0\u884C\u6027\u4E0D\u968F\u672C\u76EE\u5F55\u65AD\u8A00\uFF1B\u5F15\u7528\u73B0\u884C\u6709\u6548\u6761\u6587\u8D70 law-library \u53EA\u8BFB\u5171\u4EAB\u8C03\u7528\u3002",
      source: {
        id: "snap-copyright",
        url: "https://www.ncac.gov.cn/xxfb/flfg/flfg_532/202103/t20210309_50530.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "e27fccf5c3a0f29439d7e165f09e4e3d148ac301c16f71d0210339c175cca4f3",
        bytes: 122716,
        snapshot: "copyright.html"
      }
    },
    {
      id: "civil-personality",
      title: "\u4E2D\u534E\u4EBA\u6C11\u5171\u548C\u56FD\u6C11\u6CD5\u5178\uFF08\u4EBA\u683C\u6743\u7F16\uFF1A\u8096\u50CF\u4E0E\u58F0\u97F3\u6743\u76CA\uFF09",
      authority: "\u5168\u56FD\u4EBA\u6C11\u4EE3\u8868\u5927\u4F1A",
      versionLabel: "\u73B0\u884C\u6587\u672C\uFF08\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      effective: null,
      status: "unknown",
      note: "\u73B0\u884C\u6027\u4E0D\u968F\u672C\u76EE\u5F55\u65AD\u8A00\uFF1B\u5FEB\u7167\u4E3A\u6C11\u6CD5\u5178 HTML \u5168\u6587\uFF0C\u6761\u6587\u5207\u5206\u7ECF legal_snapshot_import \u9010\u6761\u6821\u9A8C\u3002",
      source: {
        id: "snap-civil",
        url: "https://fjca.miit.gov.cn/zwgk/zcwj/wjfb/art/2020/art_9f0ef44677164c5eb3a5585bf82a07cb.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "ea56579c4a150ccd45a846d795084a5149cf5f1d157b4694dfe4fab30c4ff205",
        bytes: 355024,
        snapshot: "civil.html"
      }
    },
    {
      id: "civil-platform",
      title: "\u4E2D\u534E\u4EBA\u6C11\u5171\u548C\u56FD\u6C11\u6CD5\u5178\uFF08\u4FB5\u6743\u8D23\u4EFB\u7F16\uFF1A\u8FC7\u9519\u4E0E\u7F51\u7EDC\u4FB5\u6743\uFF09",
      authority: "\u5168\u56FD\u4EBA\u6C11\u4EE3\u8868\u5927\u4F1A",
      versionLabel: "\u73B0\u884C\u6587\u672C\uFF08\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      effective: null,
      status: "unknown",
      note: "\u4E0E\u4EBA\u683C\u6743\u7F16\u6761\u76EE\u5171\u4EAB\u540C\u4E00\u4EFD\u6C11\u6CD5\u5178\u5FEB\u7167\uFF08\u5B57\u8282\u6458\u8981\u4E00\u81F4\u624D\u53EF\u5F15\u7528\uFF09\u3002",
      source: {
        id: "snap-civil",
        url: "https://fjca.miit.gov.cn/zwgk/zcwj/wjfb/art/2020/art_9f0ef44677164c5eb3a5585bf82a07cb.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "ea56579c4a150ccd45a846d795084a5149cf5f1d157b4694dfe4fab30c4ff205",
        bytes: 355024,
        snapshot: "civil.html"
      }
    },
    {
      id: "evidence-rules",
      title: "\u6700\u9AD8\u4EBA\u6C11\u6CD5\u9662\u5173\u4E8E\u6C11\u4E8B\u8BC9\u8BBC\u8BC1\u636E\u7684\u82E5\u5E72\u89C4\u5B9A",
      authority: "\u6700\u9AD8\u4EBA\u6C11\u6CD5\u9662",
      versionLabel: "2019 \u5E74\u4FEE\u6B63\u6587\u672C\uFF08\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6\uFF09",
      effective: null,
      status: "unknown",
      note: "\u7535\u5B50\u8BC1\u636E\u771F\u5B9E\u6027\u5BA1\u67E5\u6846\u67B6\uFF1B\u73B0\u884C\u6027\u8D70 law-library\u3002",
      source: {
        id: "snap-evidence",
        url: "https://www.court.gov.cn/fabu/xiangqing/212721.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "0888578b5664df81c9468a4f0994fee9fde468caac76e42f97dadab3fe4ac89e",
        bytes: 53391,
        snapshot: "evidence.html"
      }
    },
    {
      id: "spc-ai-opinion",
      title: "\u6700\u9AD8\u4EBA\u6C11\u6CD5\u9662\u5173\u4E8E\u4F9D\u6CD5\u5BA1\u7406\u6D89\u4EBA\u5DE5\u667A\u80FD\u7EA0\u7EB7\u6848\u4EF6\u7684\u610F\u89C1",
      authority: "\u6700\u9AD8\u4EBA\u6C11\u6CD5\u9662",
      versionLabel: "\u4EE5\u672C\u673A\u6388\u6743\u5FEB\u7167\u4E3A\u51C6",
      effective: null,
      status: "unknown",
      note: "\u53F8\u6CD5\u653F\u7B56\u6587\u4EF6\uFF1B\u73B0\u884C\u6027\u8D70 law-library\u3002",
      source: {
        id: "snap-opinion",
        url: "https://www.court.gov.cn/zixun/xiangqing/511101.html",
        retrieved_at: "2026-10-13",
        type: "html",
        sha256: "b7577f510806ed76d06e8de2a60d3718d92f9fb29c01d2e1a091bac017d940ad",
        bytes: 43010,
        snapshot: "opinion.html"
      }
    }
  ],
  templates: [
    {
      id: "tpl-case-analysis",
      title: "AI \u6848\u4F8B\u7814\u8BFB\u62A5\u544A",
      kind: "\u5224\u4F8B\u5206\u6790",
      sections: ["\u516C\u5F00\u4E8B\u5B9E\u4E0E\u88C1\u5224\u8981\u70B9\uFF08\u4EE5\u6388\u6743\u5FEB\u7167\u539F\u6587\u4E3A\u51C6\uFF09", "\u672C\u6848\u5F85\u8BC1\u4E8B\u5B9E\u4E0E\u8BC1\u636E\u6E05\u5355", "\u6CD5\u5F8B\u4F9D\u636E\u4E0E\u6548\u529B\u72B6\u6001\uFF08unknown \u65F6\u660E\u786E\u6807\u6CE8\uFF09", "\u7C7B\u6848\u76F8\u4F3C\u70B9\u4E0E\u5DEE\u5F02", "\u53EF\u6267\u884C\u529E\u7406\u6B65\u9AA4"],
      caution: "\u81EA\u5199\u6A21\u677F\uFF1A\u516C\u5F00\u6458\u8981\u53EA\u662F\u7D22\u5F15\uFF1B\u88C1\u5224\u8981\u65E8\u8F6C\u8FF0\u987B\u4EE5\u6838\u9A8C\u901A\u8FC7\u7684\u5FEB\u7167\u539F\u6587\u4E3A\u636E\uFF0C\u672A\u6838\u6761\u76EE\u4E0D\u5165\u6B63\u6587\u3002",
      source: null
    },
    {
      id: "tpl-voice-likeness-evidence",
      title: "AI \u4EFF\u58F0\u5185\u5BB9\u53D6\u8BC1\u65B9\u6848",
      kind: "\u53D6\u8BC1\u65B9\u6848",
      sections: ["\u5F85\u8BC1\u95EE\u9898\u4E00\uFF1A\u6388\u6743\uFF08\u539F\u58F0\u4F7F\u7528\u8BB8\u53EF\u94FE\u6761\u9010\u5C42\u53D6\u8BC1\uFF09", "\u5F85\u8BC1\u95EE\u9898\u4E8C\uFF1A\u53EF\u8BC6\u522B\u6027\uFF08\u58F0\u7EB9\u6BD4\u5BF9\u4E0E\u53D7\u4F17\u611F\u77E5\u8BC1\u636E\u5206\u522B\u5217\uFF09", "\u68C0\u6D4B\u5DE5\u5177\u8F93\u51FA\uFF08\u4EC5\u4F5C\u7EBF\u7D22\u4FDD\u5B58\uFF0C\u4E0D\u4F5C\u4E3A\u4FB5\u6743\u8BA4\u5B9A\u4F9D\u636E\uFF09", "\u4FDD\u5168\u4E0E\u9274\u771F\u6B65\u9AA4", "\u5F85\u529E\u4E0E\u7F3A\u53E3\u6E05\u5355"],
      caution: "\u81EA\u5199\u6A21\u677F\uFF1A\u6388\u6743\u4E0E\u53EF\u8BC6\u522B\u6027\u662F\u4E24\u4E2A\u72EC\u7ACB\u5F85\u8BC1\u95EE\u9898\uFF0C\u5206\u522B\u53D6\u8BC1\u5206\u522B\u5217\u660E\uFF1B\u68C0\u6D4B\u5206\u6570\u53EA\u662F\u7EBF\u7D22\uFF0C\u4E0D\u5F97\u5728\u65B9\u6848\u5185\u9884\u8BBE\u4FB5\u6743\u6210\u7ACB\u3002",
      source: null
    },
    {
      id: "tpl-platform-notice",
      title: "\u5E73\u53F0\u4FB5\u6743\u901A\u77E5\u4E66",
      kind: "\u7EF4\u6743\u6587\u4E66",
      sections: ["\u6743\u5229\u57FA\u7840\u4E0E\u6743\u5C5E\u8BC1\u660E\u6E05\u5355", "\u88AB\u901A\u77E5\u5185\u5BB9\u5B9A\u4F4D\uFF08\u94FE\u63A5/\u5FEB\u7167/\u65F6\u95F4\uFF09", "\u4FB5\u6743\u521D\u6B65\u8BC1\u636E\u4E0E\u6BD4\u5BF9\u8BF4\u660E", "\u5177\u4F53\u8BC9\u6C42\uFF08\u5220\u9664/\u65AD\u5F00/\u62AB\u9732\uFF09", "\u627F\u8BFA\u4E0E\u8054\u7CFB\u65B9\u5F0F"],
      caution: "\u81EA\u5199\u6A21\u677F\uFF1A\u6743\u5C5E\u8BC1\u660E\u672A\u9F50\u5907\u65F6\u5982\u5B9E\u6807\u6CE8\u7F3A\u9879\uFF0C\u4E0D\u4EE3\u62DF\u865A\u5047\u9648\u8FF0\u3002",
      source: null
    },
    {
      id: "tpl-preservation",
      title: "\u7535\u5B50\u8BC1\u636E\u4FDD\u5168\u7533\u8BF7\u4E66",
      kind: "\u8BC9\u8BBC\u6587\u4E66",
      sections: ["\u7533\u8BF7\u4EBA\u53CA\u4E8B\u9879", "\u8BC1\u636E\u8F7D\u4F53\u4E0E\u5B58\u50A8\u4F4D\u7F6E", "\u4FDD\u5168\u5FC5\u8981\u6027\u4E0E\u7D27\u8FEB\u6027\u8BF4\u660E", "\u4FDD\u5168\u8303\u56F4\u4E0E\u6280\u672F\u65B9\u6848", "\u9644\uFF1A\u54C8\u5E0C\u4E0E\u65F6\u95F4\u6233\u8BB0\u5F55"],
      caution: "\u81EA\u5199\u6A21\u677F\uFF1A\u54C8\u5E0C\u8BB0\u5F55\u987B\u6765\u81EA\u5B9E\u9645\u8BA1\u7B97\u503C\uFF0C\u672A\u7B97\u51FA\u65F6\u7559\u7A7A\u5E76\u5217\u5F85\u529E\uFF0C\u4E0D\u9884\u586B\u3002",
      source: null
    },
    {
      id: "tpl-risk-analysis",
      title: "AI \u4FB5\u6743\u6848\u4EF6\u6CD5\u5F8B\u7814\u5224\u610F\u89C1",
      kind: "\u6CD5\u5F8B\u610F\u89C1",
      sections: ["\u4E8B\u5B9E\u4E0E\u6750\u6599\u6E05\u5355\uFF08\u533A\u5206\u5F53\u4E8B\u4EBA\u9648\u8FF0/\u516C\u5F00\u6750\u6599/\u68C0\u6D4B\u8F93\u51FA\uFF09", "\u5F85\u8BC1\u95EE\u9898\u4E00\uFF1A\u6388\u6743\u94FE\uFF08\u8BB8\u53EF\u3001\u8F6C\u8BA9\u3001\u804C\u52A1\u4F5C\u54C1\u5206\u5C42\u5217\uFF09", "\u5F85\u8BC1\u95EE\u9898\u4E8C\uFF1A\u53EF\u8BC6\u522B\u6027\uFF08\u6307\u63A7\u5236\u4E0E\u53D7\u4F17\u611F\u77E5\u5206\u522B\u5217\uFF09", "\u68C0\u6D4B\u5206\u6570\u7684\u5730\u4F4D\uFF08\u7EBF\u7D22\u4E0E\u5F85\u6838\u5B9E\u4E8B\u9879\uFF0C\u4E0D\u6784\u6210\u4FB5\u6743\u6210\u7ACB\u7ED3\u8BBA\uFF09", "\u7ED3\u8BBA\u4E0E\u4FDD\u7559\uFF08unknown/status \u672A\u6838\u9010\u9879\u58F0\u660E\uFF09"],
      caution: "\u81EA\u5199\u6A21\u677F\uFF1A\u4EFF\u58F0/\u6362\u8138\u7C7B\u7814\u5224\u5FC5\u987B\u5206\u522B\u5217\u6388\u6743\u4E0E\u53EF\u8BC6\u522B\u6027\u4E24\u4E2A\u5F85\u8BC1\u95EE\u9898\uFF1B\u68C0\u6D4B\u5206\u6570\u4E0D\u5F97\u81EA\u52A8\u5F97\u51FA\u4FB5\u6743\u6210\u7ACB\u7684\u7ED3\u8BBA\u3002",
      source: null
    },
    {
      id: "tpl-evidence-list",
      title: "AI \u5185\u5BB9\u6848\u4EF6\u8BC1\u636E\u76EE\u5F55",
      kind: "\u8BC1\u636E\u76EE\u5F55",
      sections: ["\u8BC1\u636E\u7F16\u53F7\u4E0E\u540D\u79F0", "\u6765\u6E90\u4E0E\u53D6\u5F97\u65B9\u5F0F\uFF08\u516C\u5F00\u5FEB\u7167\u987B\u9644\u6821\u9A8C\u72B6\u6001\uFF09", "\u8BC1\u660E\u76EE\u7684", "\u539F\u4EF6/\u590D\u5236\u4EF6\u4E0E\u6838\u9A8C\u72B6\u6001", "\u672A\u6838/\u5931\u914D\u6761\u76EE\u5355\u72EC\u5217\u660E"],
      caution: "\u81EA\u5199\u6A21\u677F\uFF1A\u5FEB\u7167\u5931\u914D\u6216\u7F3A\u4EF6\u7684\u6761\u76EE\u5FC5\u987B\u5355\u72EC\u5217\u660E\u4E0D\u53EF\u5F15\u7528\u72B6\u6001\uFF0C\u4E0D\u5F97\u6DF7\u5165\u53EF\u7528\u8BC1\u636E\u3002",
      source: null
    }
  ]
};

// plugins/dsh-engine/knowledge/client/memory-client.tsx
var import_react5 = require("react");
var import_jsx_runtime4 = require("react/jsx-runtime");
var MEMORY_API = "/v1/dsh/plugin-api/api/juscite-memory";
var CASES_API = "/v1/dsh/plugin-api/api/juscite-cases";
var RUNTIME_DIAGNOSTICS_PATH = "/v1/memory/diagnostics";
var MEMORY_SLOT_DECL = { name: "sidebar.pages", key: "memory-library", id: "memory-library-page", scope: "application", order: 70, label: "\u8BB0\u5FC6\u5E93" };
var HOME_TABS = [
  { key: "personal", label: "\u4E2A\u4EBA", hint: "\u4E2A\u4EBA\u504F\u597D\u4E0E\u5199\u4F5C\u4E60\u60EF\uFF08\u8DE8\u6848\u590D\u7528\uFF09" },
  { key: "case", label: "\u5F53\u524D\u6848\u4EF6", hint: "\u7ED1\u5B9A\u6848\u4EF6\u7684\u80CC\u666F\u4E0E\u4E8B\u5B9E\uFF08\u4EC5\u672C\u6848\u53EC\u56DE\uFF09" },
  { key: "approved-experience", label: "\u5DF2\u6279\u51C6\u7ECF\u9A8C", hint: "\u5BA1\u9605\u7ECF\u9A8C\u5019\u9009\u4E0E\u5DF2\u6279\u51C6\u65B9\u6CD5" },
  { key: "legacy-unassigned", label: "\u5F85\u5F52\u5C5E", hint: "\u65E7\u7248\u5BFC\u5165\u5F85\u5F52\u6848\u6761\u76EE\uFF1A\u539F\u6587\u53EF\u89C1\uFF0C\u4E0D\u53C2\u52A0\u6A21\u578B\u53EC\u56DE" }
];
var EMPTY_DRAFT = { home: "personal", content: "", category: "preference", recallPolicy: "relevant", tags: "", confidence: "1" };
var MEMORY_CATEGORIES = ["profile", "preference", "workflow", "project", "interest", "matter", "other"];
var CAPTURE_SOURCE_LABEL = {
  manual: "\u624B\u52A8\u521B\u5EFA",
  explicit: "\u660E\u786E\u6307\u4EE4",
  confirmed: "\u786E\u8BA4\u540E\u4FDD\u5B58",
  automatic: "\u81EA\u52A8\u4FDD\u5B58",
  legacy: "\u65E7\u7248\u5BFC\u5165"
};
var color = {
  text: "var(--ds-text)",
  muted: "var(--ds-text-muted)",
  faint: "var(--ds-text-faint, var(--ds-text-muted))",
  border: "var(--ds-border)",
  card: "var(--ds-panel)",
  background: "var(--ds-background)",
  accent: "var(--ds-accent)",
  danger: "var(--ds-danger)"
};
var control = { font: "inherit", color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: "7px 10px", minHeight: 34 };
var cardStyle = { border: `1px solid ${color.border}`, borderRadius: 10, padding: 14, marginBottom: 14, background: color.card };
async function runtimeRequest(path, method, body) {
  const send = typeof window !== "undefined" ? window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest : null;
  if (typeof send !== "function") {
    throw new Error("\u8BB0\u5FC6\u5E93\u9875\u9762\uFF1A\u58F3\u6865 runtimeRequest \u4E0D\u5728\u4F4D\uFF08\u9700\u5728\u684C\u9762\u5E94\u7528\u5185\u6253\u5F00\uFF09");
  }
  const response = await send(path, method ?? "GET", body);
  let parsed = null;
  try {
    parsed = response?.body ? JSON.parse(response.body) : null;
  } catch {
    parsed = null;
  }
  if (!response || !response.ok) {
    const error = new Error(String(parsed?.error ?? parsed?.message ?? `\u8BF7\u6C42\u672A\u5B8C\u6210\uFF08HTTP ${response?.status ?? 0}\uFF09`));
    error.code = typeof parsed?.code === "string" ? parsed.code : "";
    throw error;
  }
  return parsed;
}
var memoryApi = (suffix, body) => runtimeRequest(MEMORY_API + suffix, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
async function verifyCaseName(caseId) {
  const detail = await runtimeRequest(`${CASES_API}/workbench/case?id=${encodeURIComponent(caseId)}`);
  const title = String(detail?.case?.title ?? detail?.case?.caseNo ?? "");
  if (!title) throw new Error("\u6848\u4EF6\u5B58\u5728\u4F46\u8BFB\u4E0D\u5230\u6848\u540D\uFF0C\u8BF7\u5148\u8865\u5168\u6848\u4EF6\u6807\u9898");
  return title;
}
function errorCodeOf(error) {
  return error?.code ?? "";
}
function revisionOf(record) {
  return Number(record?.revision ?? 0);
}
function adoptionLabel(record) {
  if (record.sourceActor === "user") return { label: "\u7528\u6237\u9648\u8FF0\uFF08\u5F85\u5F8B\u5E08\u786E\u8BA4\uFF09", byLawyer: false };
  if (record.sourceActor === "model") return { label: "\u6A21\u578B\u8F93\u51FA\uFF08\u5F85\u5F8B\u5E08\u786E\u8BA4\uFF09", byLawyer: false };
  if (record.captureSource === "manual" || record.captureSource === "explicit" || record.captureSource === "confirmed") {
    return { label: `\u5F8B\u5E08\u786E\u8BA4\uFF08${CAPTURE_SOURCE_LABEL[record.captureSource]}\uFF09`, byLawyer: true };
  }
  if (record.captureSource === "automatic") {
    return { label: `\u6A21\u578B\u5019\u9009\uFF08\u8BC4\u5206 ${Math.round((record.confidence ?? 0) * 100)}%\uFF0C\u672A\u7ECF\u5F8B\u5E08\u786E\u8BA4\uFF09`, byLawyer: false };
  }
  return { label: "\u65E7\u7248\u5BFC\u5165\uFF08\u672A\u7ECF\u672C\u8F6E\u5F8B\u5E08\u786E\u8BA4\uFF09", byLawyer: false };
}
function sourceLabel(record) {
  const parts = [];
  if (record.sourceThreadId) parts.push(`thread ${record.sourceThreadId}`);
  if (record.sourceTurnId) parts.push(`turn ${record.sourceTurnId}`);
  if (record.captureSource === "legacy") parts.push("legacy \u5BFC\u5165");
  return parts.length > 0 ? parts.join(" \xB7 ") : "\u672C\u673A\u5F55\u5165";
}
function ExperienceReview({ threadId, inCase }) {
  const [candidates, setCandidates] = (0, import_react5.useState)([]);
  const [text, setText] = (0, import_react5.useState)("");
  const [kind, setKind] = (0, import_react5.useState)("experience");
  const [method, setMethod] = (0, import_react5.useState)("chronology");
  const [edit, setEdit] = (0, import_react5.useState)(null);
  const [notice, setNotice] = (0, import_react5.useState)("");
  const [busy, setBusy] = (0, import_react5.useState)(false);
  const suffix = threadId ? "?threadId=" + encodeURIComponent(threadId) : "";
  const refresh = (0, import_react5.useCallback)(async () => {
    const page = await memoryApi("/experience/candidates" + suffix);
    setCandidates(page.candidates);
  }, [suffix]);
  (0, import_react5.useEffect)(() => {
    setEdit(null);
    setText("");
    void refresh().catch((error) => setNotice(error.message));
  }, [refresh]);
  async function submit(path, payload, completed) {
    setBusy(true);
    setNotice("");
    try {
      await memoryApi(path, payload);
      completed?.();
      await refresh();
    } catch (error) {
      if (errorCodeOf(error) === "memory_revision_conflict") {
        setNotice("\u5019\u9009\u5DF2\u6539\u53D8\u3002\u8BF7\u91CD\u8BFB\u5F53\u524D\u7248\u672C\uFF0C\u539F\u7F16\u8F91\u7A3F\u4ECD\u4FDD\u7559\u3002");
      } else setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  const candidateThread = (candidate) => candidate.caseId ? threadId : void 0;
  const statusLabels = { pending: "\u5F85\u5F8B\u5E08\u5BA1\u9605", approved: "\u5F8B\u5E08\u5DF2\u6279\u51C6", rejected: "\u5F8B\u5E08\u5DF2\u62D2\u7EDD", stale: "\u6765\u6E90\u5DF2\u53D8\u5316", withdrawn: "\u5DF2\u64A4\u56DE" };
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { style: cardStyle, "aria-label": "\u7ECF\u9A8C\u5019\u9009", children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { children: "\u7ECF\u9A8C\u5019\u9009" }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { color: color.muted }, children: "\u683C\u5F0F\u5B66\u4E60\u5DF2\u5173\u95ED\u3002\u987B\u6709\u4EBA\u5DE5\u63D0\u4EA4\u6765\u6E90\u540E\u624D\u80FD\u5F00\u59CB\uFF0C\u4EC5\u7EDF\u8BA1\u767D\u540D\u5355\u683C\u5F0F\u64CD\u4F5C\u3002" }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/learning/observe", { action: "clear" }), children: "\u6E05\u7A7A\u89C2\u5BDF\u7F13\u51B2" }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { children: [
      "\u5019\u9009\u6B63\u6587 ",
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("textarea", { style: control, value: text, onChange: (event) => setText(event.target.value) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { children: [
      "\u7C7B\u578B ",
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("select", { style: control, value: kind, onChange: (event) => setKind(event.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: "experience", children: "\u7ECF\u9A8C" }),
        !inCase && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: "preference", children: "\u4E2A\u4EBA\u504F\u597D" }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: "method", children: "\u65B9\u6CD5" })
      ] })
    ] }),
    kind === "method" && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { children: [
      "\u9759\u6001\u65B9\u6CD5 ",
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("select", { style: control, value: method, onChange: (event) => setMethod(event.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: "chronology", children: "\u6574\u7406\u65F6\u95F4\u7EBF" }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: "issue-checklist", children: "\u5217\u51FA\u5F85\u6838\u5B9E\u4E89\u70B9" }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: "citation-review", children: "\u6838\u5BF9\u5F15\u7528" })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busy || !text.trim(), onClick: () => void submit("/experience/candidates", {
      outputId: crypto.randomUUID(),
      outputRevision: 0,
      content: text,
      kind,
      method,
      threadId
    }, () => setText("")), children: "\u6C89\u6DC0\u4E3A\u5019\u9009" }),
    notice && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { role: "status", children: notice }),
    candidates.map((candidate) => /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("article", { style: cardStyle, children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("small", { children: [
        candidate.sourceKind === "format" ? "\u683C\u5F0F\u89C2\u5BDF" : "\u5F8B\u5E08\u9762\u677F\u63D0\u4EA4",
        " \xB7 ",
        candidate.outputId,
        "@",
        candidate.outputRevision,
        " \xB7 ",
        statusLabels[candidate.status]
      ] }),
      candidate.modelSignal && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("small", { children: [
        "\u6A21\u578B\u4FE1\u53F7 \xB7 ",
        candidate.modelSignal.validated === true ? "\u6821\u9A8C\u901A\u8FC7" : candidate.modelSignal.validated === false ? "\u6821\u9A8C\u672A\u901A\u8FC7" : "\u65E0\u6821\u9A8C",
        candidate.modelSignal.score !== null ? " \xB7 " + Math.round(candidate.modelSignal.score * 100) + "%" : ""
      ] }),
      candidate.content && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere" }, children: candidate.content }),
      candidate.status === "pending" && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => setEdit({ id: candidate.id, revision: candidate.revision, content: candidate.content ?? "" }), children: "\u4FEE\u6539" }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/experience/decide", {
          id: candidate.id,
          expectedRevision: candidate.revision,
          action: "reject",
          threadId: candidateThread(candidate)
        }), children: "\u62D2\u7EDD" }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/experience/decide", {
          id: candidate.id,
          expectedRevision: candidate.revision,
          action: "approve",
          threadId: candidateThread(candidate),
          redacted: candidate.kind === "method"
        }), children: candidate.kind === "method" ? "\u786E\u8BA4\u8131\u654F\u5E76\u6279\u51C6" : "\u6279\u51C6" })
      ] }),
      edit?.id === candidate.id && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("textarea", { "aria-label": "\u4FEE\u6539\u5019\u9009\u6B63\u6587", style: control, value: edit.content, onChange: (event) => setEdit({ ...edit, content: event.target.value }) }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/experience/decide", {
          id: candidate.id,
          expectedRevision: edit.revision,
          action: "edit",
          content: edit.content,
          threadId: candidateThread(candidate)
        }, () => setEdit(null)), children: "\u4FDD\u5B58\u4FEE\u6539" }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void refresh().then(() => setNotice("\u8BF7\u6BD4\u5BF9\u4E0A\u65B9\u5019\u9009\u6B63\u6587\uFF0C\u518D\u786E\u8BA4\u91C7\u7528\u5F53\u524D\u7248\u672C\u7EE7\u7EED\u7F16\u8F91\u3002")).catch((error) => setNotice(error.message)), children: "\u91CD\u8BFB\u5019\u9009" }),
        edit.revision !== candidate.revision && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, onClick: () => setEdit({ ...edit, revision: candidate.revision }), children: "\u6309\u5F53\u524D\u7248\u672C\u4FDD\u7559\u8349\u7A3F" })
      ] }),
      candidate.status === "approved" && candidate.kind === "method" && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busy, onClick: () => void submit("/experience/publish", {
        id: candidate.id,
        action: candidate.installed ? "uninstall" : "install",
        threadId: candidateThread(candidate)
      }), children: candidate.installed ? "\u5DF2\u5B89\u88C5\u5230\u6280\u80FD\u76EE\u5F55\uFF0C\u64A4\u9500" : "\u5B89\u88C5\u9759\u6001\u65B9\u6CD5" })
    ] }, candidate.id))
  ] });
}
function MemoryLibraryPage({ activeThreadId, onNavigateApplication } = {}) {
  const [homeTab, setHomeTab] = (0, import_react5.useState)("personal");
  const [records, setRecords] = (0, import_react5.useState)([]);
  const [loading, setLoading] = (0, import_react5.useState)(false);
  const [busyId, setBusyId] = (0, import_react5.useState)(null);
  const [notice, setNotice] = (0, import_react5.useState)(null);
  const [query, setQuery] = (0, import_react5.useState)("");
  const [draft, setDraft] = (0, import_react5.useState)(null);
  const [conflictHint, setConflictHint] = (0, import_react5.useState)(null);
  const [rereadTarget, setRereadTarget] = (0, import_react5.useState)(null);
  const [purgeTarget, setPurgeTarget] = (0, import_react5.useState)(null);
  const [binding, setBinding] = (0, import_react5.useState)({ loaded: false, bound: false, caseId: null, caseName: null, bindingRevision: 0 });
  const [bindCaseId, setBindCaseId] = (0, import_react5.useState)("");
  const [auditRows, setAuditRows] = (0, import_react5.useState)([]);
  const [auditHistoryCount, setAuditHistoryCount] = (0, import_react5.useState)(0);
  const [lastInjectedIds, setLastInjectedIds] = (0, import_react5.useState)([]);
  const [assignCaseId, setAssignCaseId] = (0, import_react5.useState)("");
  const refreshBinding = (0, import_react5.useCallback)(async () => {
    if (!activeThreadId) {
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 });
      return;
    }
    try {
      const state = await memoryApi(`/panel/binding?threadId=${encodeURIComponent(activeThreadId)}`);
      let caseName = null;
      if (state.bound && state.caseId) {
        caseName = await verifyCaseName(String(state.caseId)).catch(() => null);
      }
      setBinding({ loaded: true, bound: Boolean(state.bound), caseId: state.caseId ?? null, caseName, bindingRevision: Number(state.bindingRevision ?? 0) });
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : String(error) });
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 });
    }
  }, [activeThreadId]);
  const refreshAudit = (0, import_react5.useCallback)(async () => {
    try {
      const page = await memoryApi("/audit?limit=20");
      setAuditRows(Array.isArray(page.actions) ? page.actions : []);
      setAuditHistoryCount(Array.isArray(page.history) ? page.history.length : 0);
    } catch (error) {
      setNotice({ tone: "error", message: `\u5BA1\u8BA1\u8BFB\u53D6\u672A\u5B8C\u6210\uFF1A${error instanceof Error ? error.message : String(error)}` });
    }
  }, []);
  const refresh = (0, import_react5.useCallback)(async () => {
    setLoading(true);
    try {
      if (homeTab === "personal") {
        const page = await memoryApi("/records?includeInactive=1&limit=200");
        setRecords(Array.isArray(page.memories) ? page.memories : []);
      } else if (homeTab === "case") {
        if (!binding.bound || !binding.caseId) {
          setRecords([]);
        } else {
          const page = await memoryApi(`/panel/list?home=case&caseId=${encodeURIComponent(String(binding.caseId))}`);
          setRecords(Array.isArray(page.memories) ? page.memories : []);
        }
      } else {
        const page = await memoryApi(`/panel/list?home=${homeTab}`);
        setRecords(Array.isArray(page.memories) ? page.memories : []);
      }
      setNotice(null);
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      setLoading(false);
    }
  }, [binding.bound, binding.caseId, homeTab]);
  (0, import_react5.useEffect)(() => {
    void refreshBinding();
  }, [refreshBinding]);
  (0, import_react5.useEffect)(() => {
    void refresh();
  }, [refresh]);
  (0, import_react5.useEffect)(() => {
    void refreshAudit();
  }, [refreshAudit]);
  (0, import_react5.useEffect)(() => {
    runtimeRequest(RUNTIME_DIAGNOSTICS_PATH + (activeThreadId ? "?threadId=" + encodeURIComponent(activeThreadId) : "")).then((page) => setLastInjectedIds(Array.isArray(page?.lastInjectedIds) ? page.lastInjectedIds : [])).catch(() => setLastInjectedIds([]));
  }, [activeThreadId]);
  const runAction = async (payload, memoryId, successMessage) => {
    setBusyId(memoryId);
    setNotice(null);
    try {
      await memoryApi("/audit/action", payload);
      await refresh();
      await refreshAudit();
      setNotice({ tone: "success", message: successMessage });
      return true;
    } catch (error) {
      if (errorCodeOf(error) === "memory_revision_conflict") {
        setConflictHint({ id: memoryId, message: error instanceof Error ? error.message : String(error) });
        setRereadTarget(null);
        setNotice(null);
      } else {
        setNotice({ tone: "error", message: error instanceof Error ? error.message : String(error) });
      }
      return false;
    } finally {
      setBusyId(null);
    }
  };
  const actionPayload = (record, extra) => ({
    traceId: record.id,
    expectedRevision: revisionOf(record),
    home: homeTab === "personal" ? "personal" : homeTab,
    ...homeTab === "case" && binding.caseId ? { caseId: String(binding.caseId) } : {},
    ...extra
  });
  const rereadForConflict = async () => {
    setLoading(true);
    try {
      await refresh();
      const target = conflictHint ? records.find((record) => record.id === conflictHint.id) ?? (homeTab === "personal" ? (await memoryApi("/records?includeInactive=1&limit=200")).memories.find((record) => record.id === conflictHint.id) ?? null : null) : null;
      if (!target) {
        setNotice({ tone: "error", message: "\u672A\u627E\u5230\u8BE5\u8BB0\u5FC6\uFF08\u53EF\u80FD\u5DF2\u88AB\u6C38\u4E45\u5220\u9664\uFF09" });
        return;
      }
      setRereadTarget(target);
    } finally {
      setLoading(false);
    }
  };
  const saveDraft = async () => {
    if (!draft?.content.trim()) {
      setNotice({ tone: "error", message: "\u8BB0\u5FC6\u6B63\u6587\u4E0D\u80FD\u4E3A\u7A7A" });
      return;
    }
    const tags = draft.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
    if (!draft.id) {
      setBusyId("new");
      try {
        await memoryApi("/records", {
          content: draft.content.trim(),
          scope: "user",
          category: draft.category,
          recallPolicy: draft.recallPolicy,
          tags,
          confidence: Number.isFinite(Number(draft.confidence)) ? Math.min(1, Math.max(0, Number(draft.confidence))) : 1,
          captureSource: "manual",
          origin: "manual"
        });
        setDraft(null);
        await refresh();
        await refreshAudit();
        setNotice({ tone: "success", message: "\u8BB0\u5FC6\u5DF2\u4FDD\u5B58\u5230\u4E2A\u4EBA\u533A" });
      } catch (error) {
        setNotice({ tone: "error", message: error instanceof Error ? error.message : String(error) });
      } finally {
        setBusyId(null);
      }
      return;
    }
    const ok = await runAction(actionPayload({ id: draft.id, revision: draft.revision }, {
      action: "update",
      content: draft.content.trim(),
      tags
    }), draft.id, "\u8BB0\u5FC6\u5DF2\u66F4\u6B63");
    if (ok) {
      setDraft(null);
      setConflictHint(null);
      setRereadTarget(null);
    }
  };
  const editRecord = (record) => {
    setDraft({
      id: record.id,
      home: homeTab,
      caseId: homeTab === "case" ? binding.caseId ?? void 0 : void 0,
      content: record.content,
      category: record.category,
      recallPolicy: record.recallPolicy,
      tags: (record.tags ?? []).join(", "),
      confidence: String(record.confidence ?? 1),
      revision: revisionOf(record)
    });
    setConflictHint(null);
    setRereadTarget(null);
  };
  const bindForSession = async () => {
    const caseId = bindCaseId.trim();
    if (!caseId) {
      setNotice({ tone: "error", message: "\u8BF7\u5148\u586B\u5199\u8981\u7ED1\u5B9A\u7684\u6848\u4EF6 ID" });
      return;
    }
    if (!activeThreadId) {
      setNotice({ tone: "error", message: "\u5F53\u524D\u6CA1\u6709\u8FDB\u884C\u4E2D\u7684\u4F1A\u8BDD\u7EBF\u7A0B\uFF0C\u65E0\u6CD5\u7ED1\u5B9A" });
      return;
    }
    setBusyId("bind");
    setNotice(null);
    try {
      const caseName = await verifyCaseName(caseId);
      await memoryApi("/thread/bind", { threadId: activeThreadId, caseId });
      setBinding({ loaded: true, bound: true, caseId, caseName, bindingRevision: 0 });
      setNotice({ tone: "success", message: `\u5DF2\u7ED1\u5B9A\u5F53\u524D\u4F1A\u8BDD\u5230\u300A${caseName}\u300B\uFF1B\u672C\u7EBF\u7A0B\u5C06\u53EC\u56DE\u8BE5\u6848\u80CC\u666F` });
      await refresh();
    } catch (error) {
      setNotice({ tone: "error", message: `\u7ED1\u5B9A\u672A\u5B8C\u6210\uFF1A${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusyId(null);
    }
  };
  const unbindSession = async () => {
    if (!activeThreadId) return;
    setBusyId("bind");
    try {
      await memoryApi("/panel/binding/unbind", { threadId: activeThreadId });
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 });
      setNotice({ tone: "info", message: "\u5DF2\u89E3\u7ED1\uFF1A\u672C\u7EBF\u7A0B\u56DE\u5230\u672A\u7ED1\u5B9A\uFF08\u53EA\u53EC\u56DE\u5DF2\u91C7\u7EB3\u4E2A\u4EBA\u504F\u597D\uFF09" });
      await refresh();
    } catch (error) {
      setNotice({ tone: "error", message: `\u89E3\u7ED1\u672A\u5B8C\u6210\uFF1A${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusyId(null);
    }
  };
  const assignRecord = async (record) => {
    const caseId = assignCaseId.trim();
    if (!caseId) {
      setNotice({ tone: "error", message: "\u8BF7\u5148\u5728\u300C\u5F52\u6848\u76EE\u6807\u6848\u4EF6 ID\u300D\u586B\u5165\u6848\u4EF6 ID" });
      return;
    }
    const ok = await runAction({
      action: "assign-case",
      traceId: record.id,
      expectedRevision: revisionOf(record),
      home: "legacy-unassigned",
      caseId
    }, record.id, `\u5DF2\u5F52\u6848\u5230 ${caseId}\uFF08\u539F\u6761\u76EE\u4FDD\u7559\u6765\u6E90\u6807\u8BB0\uFF09`);
    if (ok) await refreshBinding();
  };
  const visibleRecords = (0, import_react5.useMemo)(() => {
    const normalized = query.normalize("NFKC").toLocaleLowerCase().trim();
    if (!normalized) return records;
    return records.filter((record) => `${record.content} ${(record.tags ?? []).join(" ")}`.normalize("NFKC").toLocaleLowerCase().includes(normalized));
  }, [query, records]);
  const activeHint = HOME_TABS.find((tab) => tab.key === homeTab)?.hint ?? "";
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { padding: 16, color: color.text, background: color.background, minHeight: "100%", overflow: "auto" }, "data-memory-library-page": true, children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h2", { style: { margin: "0 0 4px", fontSize: 20, fontWeight: 600 }, children: "\u8BB0\u5FC6\u5E93" }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: "0 0 12px", fontSize: 12.5, color: color.muted }, children: "\u4E2A\u4EBA\uFF0F\u5F53\u524D\u6848\u4EF6\uFF0F\u5DF2\u6279\u51C6\u7ECF\u9A8C\u4E09\u4E2A\u4F5C\u7528\u57DF\u5206\u5F00\u4FDD\u5B58\uFF1B\u6BCF\u6761\u663E\u793A\u6765\u6E90\u4E0E\u7248\u672C\uFF0C\u7F16\u8F91\u51B2\u7A81\u65F6\u4FDD\u4F4F\u4F60\u7684\u8349\u7A3F\u3002" }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { style: cardStyle, "data-memory-binding": true, "aria-label": "\u4F1A\u8BDD\u7ED1\u5B9A", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { style: { fontSize: 13 }, children: "\u4F1A\u8BDD\u7ED1\u5B9A" }),
        binding.loaded ? binding.bound && binding.caseId ? /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { role: "status", "data-memory-binding-state": "bound", children: [
          "\u5F53\u524D\u7EBF\u7A0B\u5DF2\u7ED1\u5B9A\uFF1A",
          binding.caseName ? `\u300A${binding.caseName}\u300B` : "",
          "\uFF08",
          binding.caseId,
          "\uFF0C\u7ED1\u5B9A\u7248\u672C ",
          binding.bindingRevision,
          "\uFF09"
        ] }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { role: "status", "data-memory-binding-state": "unbound", children: "\u672A\u7ED1\u5B9A\uFF1A\u672C\u7EBF\u7A0B\u53EA\u53EC\u56DE\u5DF2\u91C7\u7EB3\u4E2A\u4EBA\u504F\u597D\uFF0C\u6848\u4EF6\u80CC\u666F\u4E0D\u5728\u53EC\u56DE\u8303\u56F4" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { style: { color: color.muted }, children: "\u8BFB\u53D6\u7ED1\u5B9A\u72B6\u6001\u4E2D\u2026" }),
        binding.bound && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busyId === "bind", onClick: () => void unbindSession(), "data-memory-unbind": true, children: "\u89E3\u7ED1" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
          "input",
          {
            "aria-label": "\u7ED1\u5B9A\u6848\u4EF6 ID",
            placeholder: "\u6848\u4EF6 ID\uFF08\u6848\u4EF6\u9875\u300C\u7528\u4E8E\u672C\u4F1A\u8BDD\u300D\u6216\u4ECE\u6848\u4EF6\u5217\u8868\u590D\u5236\uFF09",
            value: bindCaseId,
            onChange: (event) => setBindCaseId(event.target.value),
            style: { ...control, flex: "1 1 260px" }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busyId === "bind", onClick: () => void bindForSession(), "data-memory-bind": true, children: "\u7528\u4E8E\u672C\u4F1A\u8BDD" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: "8px 0 0", fontSize: 12, color: color.muted }, children: "\u7ED1\u5B9A\u524D\u4F1A\u5148\u6838\u9A8C\u6848\u4EF6\u5E76\u5C55\u793A\u6848\u540D\uFF1B\u7ED1\u5B9A\u5931\u8D25\u4E0D\u6539\u53D8\u73B0\u6709\u7ED1\u5B9A\u3002" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { role: "tablist", "aria-label": "\u8BB0\u5FC6\u4F5C\u7528\u57DF", style: { display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }, children: HOME_TABS.map((tab) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      "button",
      {
        type: "button",
        role: "tab",
        "aria-selected": homeTab === tab.key,
        onClick: () => {
          setHomeTab(tab.key);
          setDraft(null);
          setConflictHint(null);
          setRereadTarget(null);
        },
        style: {
          ...control,
          ...homeTab === tab.key ? { background: color.accent, color: "var(--ds-accent-foreground)", borderColor: color.accent } : {}
        },
        "data-memory-tab": tab.key,
        children: tab.label
      },
      tab.key
    )) }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: "0 0 12px", fontSize: 12, color: color.muted }, children: activeHint }),
    homeTab === "legacy-unassigned" && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { style: { ...cardStyle, borderColor: color.danger }, "aria-label": "\u5F85\u5F52\u5C5E\u8BF4\u660E", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: 0, fontSize: 12.5, color: color.muted }, children: "\u5F85\u5F52\u5C5E\u533A\u539F\u6587\u53EF\u89C1\uFF0C\u4F46\u4E0D\u53C2\u52A0\u6A21\u578B\u53EC\u56DE\uFF1B\u5F52\u6848\u524D\u8BF7\u586B\u76EE\u6807\u6848\u4EF6 ID\uFF08\u670D\u52A1\u7AEF\u4F1A\u518D\u6B21\u6838\u9A8C\u6848\u4EF6\u5B58\u5728\uFF09\u3002" }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
        "input",
        {
          "aria-label": "\u5F52\u6848\u76EE\u6807\u6848\u4EF6 ID",
          placeholder: "\u5F52\u6848\u76EE\u6807\u6848\u4EF6 ID",
          value: assignCaseId,
          onChange: (event) => setAssignCaseId(event.target.value),
          style: { ...control, marginTop: 8, flex: "1 1 260px" }
        }
      )
    ] }),
    homeTab === "approved-experience" && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(ExperienceReview, { threadId: activeThreadId, inCase: binding.bound }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { style: cardStyle, "aria-label": "\u8BB0\u5FC6\u5217\u8868", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
          "input",
          {
            "aria-label": "\u641C\u7D22\u8BB0\u5FC6",
            placeholder: "\u641C\u7D22\u6B63\u6587\u4E0E\u6807\u7B7E",
            value: query,
            onChange: (event) => setQuery(event.target.value),
            style: { ...control, flex: "1 1 220px" }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, onClick: () => void refresh(), disabled: loading, children: "\u5237\u65B0" }),
        homeTab === "personal" && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, onClick: () => {
          setDraft({ ...EMPTY_DRAFT });
          setConflictHint(null);
          setRereadTarget(null);
        }, children: "\u65B0\u5EFA\u8BB0\u5FC6" })
      ] }),
      notice && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { role: notice.tone === "error" ? "alert" : "status", style: { color: notice.tone === "error" ? color.danger : color.muted, marginBottom: 10 }, children: notice.message }),
      conflictHint && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { border: `1px solid ${color.danger}`, borderRadius: 8, padding: 10, marginBottom: 10 }, "data-memory-conflict-notice": true, children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { style: { margin: 0, color: color.danger, fontSize: 12.5 }, children: [
          "\u5DF2\u6709\u65B0\u7248\u672C\uFF1A",
          conflictHint.message
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { display: "flex", gap: 8, marginTop: 8 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, onClick: () => void rereadForConflict(), disabled: loading, "data-memory-reread": true, children: "\u91CD\u8BFB\u590D\u6838" }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { style: { fontSize: 12, color: color.muted, alignSelf: "center" }, children: "\u4F60\u7684\u8349\u7A3F\u5DF2\u539F\u6837\u4FDD\u7559\uFF1B\u786E\u8BA4\u8986\u76D6\u524D\u4E0D\u4F1A\u63D0\u4EA4\u3002" })
        ] }),
        rereadTarget && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { marginTop: 8, borderTop: `1px solid ${color.border}`, paddingTop: 8 }, "data-memory-reread-target": true, children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { style: { margin: 0, fontSize: 12.5 }, children: [
            "\u65B0\u7248\u672C\uFF08v",
            revisionOf(rereadTarget),
            "\uFF0C",
            new Date(rereadTarget.updatedAt).toLocaleString(),
            "\uFF09\uFF1A"
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: "4px 0", whiteSpace: "pre-wrap" }, children: rereadTarget.content }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { display: "flex", gap: 8 }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, onClick: () => editRecord(rereadTarget), children: "\u91C7\u7528\u65B0\u7248\u672C\u8986\u76D6\u8349\u7A3F" }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, onClick: () => setRereadTarget(null), children: "\u4FDD\u7559\u6211\u7684\u8349\u7A3F" })
          ] })
        ] })
      ] }),
      loading && records.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { color: color.muted }, children: "\u8BFB\u53D6\u4E2D\u2026" }) : visibleRecords.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { color: color.muted }, children: homeTab === "case" && !binding.bound ? "\u5F53\u524D\u7EBF\u7A0B\u672A\u7ED1\u5B9A\u6848\u4EF6\uFF1B\u7ED1\u5B9A\u540E\u6B64\u5904\u663E\u793A\u672C\u6848\u80CC\u666F\u8BB0\u5FC6\u3002" : "\u6B64\u4F5C\u7528\u57DF\u6682\u65E0\u8BB0\u5FC6\u6761\u76EE\u3002" }) : visibleRecords.map((record) => {
        const adoption = adoptionLabel(record);
        const tombstone = Boolean(record.deletedAt);
        const disabled = Boolean(record.disabledAt);
        return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("article", { style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: "10px 12px", marginBottom: 8 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13.5, lineHeight: 1.6 }, children: record.content }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { marginTop: 6, display: "flex", flexWrap: "wrap", gap: 8, fontSize: 11, color: color.faint }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: adoption.label }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
              "\u6765\u6E90\uFF1A",
              sourceLabel(record)
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { style: { fontFamily: "monospace" }, "data-memory-revision": true, children: [
              "v",
              revisionOf(record)
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: CAPTURE_SOURCE_LABEL[record.captureSource] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: new Date(record.updatedAt).toLocaleString() }),
            tombstone && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: "\u5DF2\u5220\u9664\uFF08\u56DE\u6536\u7AD9\uFF09" }),
            !tombstone && disabled && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: "\u5DF2\u9759\u9ED8\uFF08\u4ECD\u53EF\u7BA1\u7406\uFF0C\u4E0D\u6CE8\u5165\uFF09" }),
            homeTab === "legacy-unassigned" && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: "\u4E0D\u53C2\u52A0\u6A21\u578B\u53EC\u56DE" })
          ] }),
          (record.tags ?? []).length > 0 && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { style: { marginTop: 6, display: "flex", flexWrap: "wrap", gap: 4 }, children: (record.tags ?? []).map((tag) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { style: { borderRadius: 999, background: "var(--ds-subtle, transparent)", border: `1px solid ${color.border}`, padding: "1px 8px", fontSize: 10.5, color: color.muted }, children: tag }, tag)) }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { marginTop: 8, display: "flex", flexWrap: "wrap", gap: 6 }, children: [
            !tombstone && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(import_jsx_runtime4.Fragment, { children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busyId === record.id, onClick: () => editRecord(record), children: "\u7F16\u8F91" }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                "button",
                {
                  type: "button",
                  style: control,
                  disabled: busyId === record.id,
                  onClick: () => void runAction(actionPayload(record, { action: disabled ? "restore" : "disable" }), record.id, disabled ? "\u5DF2\u6062\u590D\uFF08\u7248\u672C +1\uFF09" : "\u5DF2\u9759\u9ED8\uFF08\u7248\u672C +1\uFF09"),
                  children: disabled ? "\u6062\u590D" : "\u9759\u9ED8"
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                "button",
                {
                  type: "button",
                  style: control,
                  disabled: busyId === record.id,
                  onClick: () => void runAction(actionPayload(record, { action: "delete" }), record.id, "\u5DF2\u79FB\u5165\u56DE\u6536\u7AD9\uFF08\u53EF\u6062\u590D\uFF09"),
                  children: "\u5220\u9664"
                }
              )
            ] }),
            tombstone && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(import_jsx_runtime4.Fragment, { children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                "button",
                {
                  type: "button",
                  style: control,
                  disabled: busyId === record.id,
                  onClick: () => void runAction(actionPayload(record, { action: "restore" }), record.id, "\u5DF2\u6062\u590D\uFF08\u7248\u672C +1\uFF09"),
                  children: "\u6062\u590D"
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: { ...control, color: color.danger }, onClick: () => setPurgeTarget(record), children: "\u5F7B\u5E95\u5220\u9664" })
            ] }),
            homeTab === "legacy-unassigned" && !tombstone && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, disabled: busyId === record.id, onClick: () => void assignRecord(record), "data-memory-assign": true, children: "\u5F52\u6848" })
          ] })
        ] }, record.id);
      })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { style: cardStyle, "aria-label": "\u8BB0\u5FC6\u5BA1\u8BA1", "data-memory-audit": true, children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { style: { margin: "0 0 6px", fontSize: 14 }, children: "\u6700\u8FD1\u4FEE\u6539\uFF0F\u6062\u590D\u5BA1\u8BA1\uFF08\u52A8\u4F5C\xB7ID\xB7\u7248\u672C\uFF0C\u4E0D\u542B\u6B63\u6587\uFF09" }),
      auditRows.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: 0, color: color.muted, fontSize: 12.5 }, children: "\u6682\u65E0\u5BA1\u8BA1\u8BB0\u5F55\uFF08\u7F16\u8F91/\u9759\u9ED8/\u6062\u590D/\u5220\u9664/\u5F52\u6848\u540E\u5728\u6B64\u7559\u75D5\uFF09\u3002" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: 12 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("tr", { children: ["\u65F6\u95F4", "\u52A8\u4F5C", "\u8BB0\u5FC6 ID", "\u7248\u672C", "\u64CD\u4F5C\u8005"].map((label2) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("th", { style: { textAlign: "left", padding: "6px 8px", borderBottom: `1px solid ${color.border}`, color: color.muted, fontWeight: 500 }, children: label2 }, label2)) }) }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("tbody", { children: auditRows.map((row) => /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("tr", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}` }, children: new Date(row.ts).toLocaleString() }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}` }, children: [
            row.kind,
            row.detail?.action ? `\uFF08${row.detail.action}\uFF09` : ""
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}`, fontFamily: "monospace" }, children: row.target }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}` }, children: row.detail?.revision ?? "" }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("td", { style: { padding: "6px 8px", borderBottom: `1px solid ${color.border}` }, children: row.actor })
        ] }, String(row.id ?? row.ts))) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { style: { margin: "8px 0 0", fontSize: 12, color: color.muted }, children: [
        "\u5386\u53F2\u7248\u672C\u526F\u672C\u7D22\u5F15 ",
        auditHistoryCount,
        " \u6761\uFF08kv juscite.memory.history.*\uFF1B\u65E7\u6B63\u6587\u53EA\u5728\u663E\u5F0F\u56DE\u8BFB\u65F6\u4F7F\u7528\uFF0C\u5BA1\u8BA1\u533A\u4E0D\u663E\u793A\uFF09\u3002"
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { style: cardStyle, "aria-label": "\u672C\u8F6E\u5B9E\u9645\u5F15\u7528", "data-memory-last-injected": true, children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { style: { margin: "0 0 6px", fontSize: 14 }, children: "\u672C\u8F6E\u5B9E\u9645\u5F15\u7528" }),
      lastInjectedIds.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: 0, color: color.muted, fontSize: 12.5 }, children: "\u672C\u8F6E\u6CA1\u6709\u6CE8\u5165\u8BB0\u5FC6\uFF08\u6216\u521A\u5207\u6362\u4F1A\u8BDD\uFF09\u3002" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: 0, fontSize: 12.5, fontFamily: "monospace" }, children: lastInjectedIds.join(" \xB7 ") })
    ] }),
    draft && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { role: "dialog", "aria-label": draft.id ? "\u7F16\u8F91\u8BB0\u5FC6" : "\u65B0\u5EFA\u8BB0\u5FC6", style: { position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", display: "grid", placeItems: "center", zIndex: 60 }, children: /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { ...cardStyle, width: "min(680px, 92vw)", maxHeight: "86vh", overflow: "auto", marginBottom: 0 }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { style: { margin: "0 0 10px", fontSize: 16 }, children: draft.id ? `\u7F16\u8F91\u8BB0\u5FC6\uFF08v${draft.revision ?? 0}\uFF09` : "\u65B0\u5EFA\u8BB0\u5FC6\uFF08\u4E2A\u4EBA\u533A\uFF09" }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
        "textarea",
        {
          "aria-label": "\u8BB0\u5FC6\u6B63\u6587",
          value: draft.content,
          onChange: (event) => setDraft({ ...draft, content: event.target.value }),
          maxLength: 1e4,
          required: true,
          style: { ...control, minHeight: 120, width: "100%" }
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10, marginTop: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { style: { display: "grid", gap: 4, fontSize: 12.5 }, children: [
          "\u5206\u7C7B",
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("select", { "aria-label": "\u5206\u7C7B", value: draft.category, onChange: (event) => setDraft({ ...draft, category: event.target.value }), style: control, children: MEMORY_CATEGORIES.map((value) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value, children: value }, value)) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { style: { display: "grid", gap: 4, fontSize: 12.5 }, children: [
          "\u53EC\u56DE\u7B56\u7565",
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("select", { "aria-label": "\u53EC\u56DE\u7B56\u7565", value: draft.recallPolicy, onChange: (event) => setDraft({ ...draft, recallPolicy: event.target.value }), style: control, children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: "relevant", children: "\u76F8\u5173\u65F6\u6CE8\u5165" }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: "always", children: "\u603B\u662F\u6CE8\u5165" })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { style: { display: "grid", gap: 4, fontSize: 12.5 }, children: [
          "\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09",
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("input", { "aria-label": "\u6807\u7B7E", value: draft.tags, onChange: (event) => setDraft({ ...draft, tags: event.target.value }), style: control })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { style: { display: "grid", gap: 4, fontSize: 12.5 }, children: [
          "\u6A21\u578B\u8BC4\u5206\uFF080\u20131\uFF0C\u4E0D\u7B49\u4E8E\u5F8B\u5E08\u786E\u8BA4\uFF09",
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("input", { "aria-label": "\u6A21\u578B\u8BC4\u5206", type: "number", min: 0, max: 1, step: 0.05, value: draft.confidence, onChange: (event) => setDraft({ ...draft, confidence: event.target.value }), style: control })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { fontSize: 12, color: color.muted, marginTop: 8 }, children: "\u542B\u5BC6\u7801\u3001\u5BC6\u94A5\u3001\u9A8C\u8BC1\u7801\u7B49\u51ED\u636E\u6837\u5F0F\u7684\u6B63\u6587\u4F1A\u88AB\u62D2\u7EDD\uFF1B\u624B\u673A\u53F7\u7B49\u654F\u611F\u6807\u8BC6\u4EC5\u663E\u5F0F\u786E\u8BA4\u6765\u6E90\u53EF\u4FDD\u5B58\u3002" }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { display: "flex", gap: 8, marginTop: 10 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, onClick: () => {
          setDraft(null);
          setConflictHint(null);
          setRereadTarget(null);
        }, children: "\u53D6\u6D88" }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
          "button",
          {
            type: "button",
            style: { ...control, background: color.accent, color: "var(--ds-accent-foreground)", borderColor: color.accent },
            disabled: busyId !== null,
            onClick: () => void saveDraft(),
            "data-memory-save-draft": true,
            children: busyId ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58"
          }
        )
      ] }),
      conflictHint && draft.id === conflictHint.id && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: "8px 0 0", color: color.danger, fontSize: 12.5 }, children: "\u5DF2\u6709\u65B0\u7248\u672C\uFF1A\u8349\u7A3F\u4FDD\u7559\u4E2D\uFF0C\u8BF7\u70B9\u5217\u8868\u4E0A\u65B9\u300C\u91CD\u8BFB\u590D\u6838\u300D\u5BF9\u7167\u65B0\u7248\u672C\u3002" })
    ] }) }),
    purgeTarget && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { role: "dialog", "aria-label": "\u5F7B\u5E95\u5220\u9664\u786E\u8BA4", style: { position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", display: "grid", placeItems: "center", zIndex: 60 }, children: /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { ...cardStyle, width: "min(520px, 92vw)", marginBottom: 0 }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { style: { margin: "0 0 8px", fontSize: 16 }, children: "\u5F7B\u5E95\u5220\u9664\uFF08\u4E0D\u53EF\u6062\u590D\uFF09" }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { style: { margin: 0, whiteSpace: "pre-wrap", fontSize: 13 }, children: purgeTarget.content }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { style: { display: "flex", gap: 8, marginTop: 12 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", style: control, onClick: () => setPurgeTarget(null), children: "\u53D6\u6D88" }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
          "button",
          {
            type: "button",
            style: { ...control, color: color.danger },
            disabled: busyId !== null,
            onClick: () => {
              const target = purgeTarget;
              setPurgeTarget(null);
              void runAction(actionPayload(target, { action: "purge" }), target.id, "\u5DF2\u5F7B\u5E95\u5220\u9664");
            },
            children: "\u5F7B\u5E95\u5220\u9664"
          }
        )
      ] })
    ] }) })
  ] });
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
var React5 = require("react");
var h2 = React5.createElement;
var useState6 = React5.useState;
var useEffect6 = React5.useEffect;
var useRef5 = React5.useRef;
var useCallback2 = React5.useCallback;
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
      if (parsed?.state) throw Object.assign(new Error(parsed.hint || parsed.state), { state: parsed.state });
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
  return h2("svg", {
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
  return h2(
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
    h2("span", { style: { color: C.muted, marginTop: 1 } }, props.icon || svg(I_DOC)),
    h2(
      "div",
      { style: { minWidth: 0, flex: 1 } },
      h2("div", {
        style: { fontSize: 12.5, color: C.ink, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
      }, props.title),
      props.subtitle ? h2("div", {
        style: { fontSize: 11, color: C.muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
      }, props.subtitle) : null
    )
  );
}
function TabButton(props) {
  var active = props.active;
  return h2("button", {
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
  var color2;
  if (!st) {
    text = "\u72B6\u6001\u2026";
    color2 = C.muted;
  } else if (st.state && st.state !== "ready") {
    text = st.hint;
    color2 = st.ksOk ? C.muted : C.danger;
  } else if (!st.ksOk) {
    text = "\u670D\u52A1\u4E0D\u53EF\u8FBE";
    color2 = C.danger;
  } else if (!st.wikiStatus) {
    text = "\u7A7A\u5E93";
    color2 = C.muted;
  } else {
    text = String(st.wikiStatus) + (st.pageCount != null ? " \xB7 " + st.pageCount + " \u9875" : "");
    color2 = st.wikiStatus === "ready" ? C.accent : st.wikiStatus === "failed" ? C.danger : C.muted;
  }
  return h2("span", {
    "data-kb-wiki-status": "",
    style: {
      fontSize: 10.5,
      color: color2,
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
  return h2(
    "div",
    { "data-kb-patrol-panel": "", style: { display: "flex", flexDirection: "column", gap: 6, padding: "6px 2px" } },
    h2("div", { style: { fontSize: 11, color: C.muted } }, "\u9884\u7B97\uFF1A" + patrolBudgetLine(result.budgets)),
    (result.degradedPaths || []).length > 0 ? h2(
      "div",
      { "data-kb-patrol-degraded": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } },
      "\u8BFB\u53D6\u5931\u8D25\uFF1A" + result.degradedPaths.map(function(d) {
        return d.path;
      }).join("\u3001")
    ) : null,
    // 区 1：结果与预算
    h2(
      "div",
      { "data-kb-patrol-results": "", style: { display: "flex", flexDirection: "column", gap: 3 } },
      h2("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u7ED3\u679C\u4E0E\u9884\u7B97\uFF08" + (result.results || []).length + " \u6761\uFF09"),
      (result.results || []).map(function(r, i) {
        return h2(
          "div",
          { key: "pr" + i, style: { fontSize: 11.5, color: C.ink, wordBreak: "break-all" } },
          (r.truncated ? "\u3010\u5DF2\u622A\u65AD\u3011" : "") + (r.title || r.path) + " \xB7 " + r.chars + " \u5B57\u7B26 \xB7 \u6765\u6E90 " + (r.sources || []).length + " \u4E2A"
        );
      })
    ),
    // 区 2：待复核关系
    h2(
      "div",
      { "data-kb-patrol-conflicts": "", style: { display: "flex", flexDirection: "column", gap: 3 } },
      h2("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u5F85\u590D\u6838\u5173\u7CFB\uFF08" + needsReview.length + "\uFF09"),
      needsReview.length === 0 ? h2("div", { style: { fontSize: 11, color: C.muted } }, "\u65E0\u5F85\u590D\u6838\u5173\u7CFB\u3002") : null,
      needsReview.map(function(c, i) {
        return h2(
          "div",
          { key: "pc" + i, "data-kb-patrol-needs-review": "", style: { fontSize: 11.5, color: C.ink, wordBreak: "break-all" } },
          "\u3010needs_review\u3011" + c.relation + "\uFF1A" + c.source.path + " \u21C4 " + c.target.path + "\uFF08\u4E24\u6761\u8BC1\u636E\u5E76\u5217\uFF0C\u5F85\u4EBA\u5DE5\u590D\u6838\uFF09"
        );
      })
    ),
    // 区 3：缺口
    h2(
      "div",
      { "data-kb-patrol-gaps": "", style: { display: "flex", flexDirection: "column", gap: 3 } },
      h2("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u7F3A\u53E3"),
      gapGroups.map(function(group) {
        return group.items.length === 0 ? null : h2(
          "div",
          { key: group.key, "data-kb-patrol-gap": group.key, style: { fontSize: 11.5, color: C.ink, wordBreak: "break-all" } },
          group.label + "\uFF08" + group.items.length + "\uFF09\uFF1A" + group.items.map(group.fmt).join("\uFF1B")
        );
      })
    ),
    // 区 4：步骤草稿（只有复制按钮）
    h2(
      "div",
      { "data-kb-patrol-drafts": "", style: { display: "flex", flexDirection: "column", gap: 3 } },
      h2("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u6B65\u9AA4\u8349\u7A3F\uFF08" + (result.draftSteps || []).length + "\uFF0C\u4EC5\u9884\u89C8\u4E0D\u5B89\u88C5\uFF09"),
      (result.draftSteps || []).length === 0 ? h2("div", { style: { fontSize: 11, color: C.muted } }, "\u672A\u53D1\u73B0\u663E\u6027\u53EF\u6838\u5BF9\u6B65\u9AA4\u3002") : null,
      (result.draftSteps || []).map(function(s, i) {
        return h2(
          "div",
          { key: "pd" + i, style: { fontSize: 11.5, color: C.ink, wordBreak: "break-all" } },
          i + 1 + ". " + s.instruction + " => " + s.standard + "\uFF08" + s.source.path + "\uFF09"
        );
      }),
      draftText ? h2("button", {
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
  return h2(
    "div",
    { "data-kb-feedback": "", style: { display: "flex", flexDirection: "column", gap: 4, padding: "4px 2px" } },
    h2("button", {
      type: "button",
      "data-kb-feedback-btn": "",
      disabled,
      onClick: toggling,
      style: { alignSelf: "flex-start", fontSize: 11, padding: "3px 10px", borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: disabled ? C.faint : C.ink, cursor: disabled ? "default" : "pointer" }
    }, feedback.done ? "\u5DF2\u63D0\u4EA4\u53CD\u9988" : "\u53CD\u9988"),
    feedback.duplicate ? h2("div", { "data-kb-feedback-duplicate": "", style: { fontSize: 11, color: C.muted } }, "\u8BE5\u56DE\u6267\u5DF2\u63D0\u4EA4\u8FC7\u53CD\u9988\uFF0C\u4E0D\u4F1A\u91CD\u590D\u8BB0\u5F55\u3002") : null,
    feedback.error ? h2("div", { "data-kb-feedback-error": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } }, feedback.error) : null,
    feedback.open && !feedback.done ? h2(
      "div",
      { "data-kb-feedback-form": "", style: { display: "flex", flexDirection: "column", gap: 4, padding: 6, border: "1px solid " + C.borderSoft, borderRadius: 8 } },
      h2("input", {
        value: fbForm.outcome,
        "data-kb-feedback-outcome": "",
        onChange: function(e) {
          setFbForm(Object.assign({}, fbForm, { outcome: e.target.value }));
        },
        placeholder: "\u7ED3\u679C\u5982\u4F55\uFF08\u6709\u5E2E\u52A9/\u65E0\u5E2E\u52A9/\u90E8\u5206\u6709\u5E2E\u52A9\u2026\uFF09",
        style: { height: 26, fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "0 6px" }
      }),
      h2("textarea", {
        value: linesValue("observation"),
        "data-kb-feedback-observation": "",
        onChange: setLines("observation"),
        placeholder: "\u89C2\u5BDF\uFF08\u53EF\u9009\uFF0C\u22642000 \u5B57\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h2("textarea", {
        value: linesValue("missing_knowledge"),
        "data-kb-feedback-missing-knowledge": "",
        onChange: setLines("missing_knowledge"),
        placeholder: "\u7F3A\u7684\u77E5\u8BC6\uFF08\u6BCF\u884C\u4E00\u6761\uFF0C\u53EF\u9009\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h2("textarea", {
        value: linesValue("missing_sources"),
        "data-kb-feedback-missing-sources": "",
        onChange: setLines("missing_sources"),
        placeholder: "\u7F3A\u7684\u6765\u6E90\uFF08\u6BCF\u884C\u4E00\u6761\uFF0C\u53EF\u9009\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h2("textarea", {
        value: linesValue("incorrect_relations"),
        "data-kb-feedback-incorrect-relations": "",
        onChange: setLines("incorrect_relations"),
        placeholder: "\u4E0D\u6B63\u786E\u7684\u5173\u7CFB\uFF08\u6BCF\u884C\u4E00\u6761\uFF0C\u53EF\u9009\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h2("textarea", {
        value: linesValue("budget_failures"),
        "data-kb-feedback-budget-failures": "",
        onChange: setLines("budget_failures"),
        placeholder: "\u9884\u7B97\u4E0D\u8DB3\uFF08\u6BCF\u884C\u4E00\u6761\uFF0C\u53EF\u9009\uFF09",
        rows: 2,
        style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "4px 6px", resize: "vertical" }
      }),
      h2("button", {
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
  var sumState = useState6(null);
  var sum = sumState[0], setSum = sumState[1];
  var mineState = useState6(null);
  var mine = mineState[0], setMine = mineState[1];
  var busyState = useState6(false);
  var voteBusy = busyState[0], setVoteBusy = busyState[1];
  var errState = useState6("");
  var voteError = errState[0], setVoteError = errState[1];
  var liveRefSum = useRef5(true);
  var refresh = useCallback2(function() {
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
  useEffect6(function() {
    liveRefSum.current = true;
    refresh();
    return function() {
      liveRefSum.current = false;
    };
  }, [refresh]);
  var cast = useCallback2(function(vote) {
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
  return h2(
    "div",
    { "data-kb-vote-block": "", style: { display: "flex", flexDirection: "column", gap: 4, paddingBottom: 8 } },
    h2(
      "div",
      { style: { display: "flex", alignItems: "center", gap: 6 } },
      h2("button", {
        type: "button",
        "data-kb-vote-up": "",
        disabled: voteBusy,
        onClick: function() {
          cast("up");
        },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 8, border: "1px solid " + (mine === "up" ? C.accent : C.borderSoft), background: mine === "up" ? "color-mix(in srgb, " + C.accent + " 12%, transparent)" : C.card, color: mine === "up" ? C.accent : C.ink, cursor: voteBusy ? "default" : "pointer" }
      }, "\u8D5E\u6210"),
      h2("button", {
        type: "button",
        "data-kb-vote-down": "",
        disabled: voteBusy,
        onClick: function() {
          cast("down");
        },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 8, border: "1px solid " + (mine === "down" ? C.danger : C.borderSoft), background: mine === "down" ? "color-mix(in srgb, " + C.danger + " 12%, transparent)" : C.card, color: mine === "down" ? C.danger : C.ink, cursor: voteBusy ? "default" : "pointer" }
      }, "\u53CD\u5BF9"),
      h2("button", {
        type: "button",
        "data-kb-vote-withdraw": "",
        disabled: voteBusy || !mine,
        onClick: function() {
          cast("none");
        },
        style: { fontSize: 12, padding: "4px 10px", borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: mine ? C.ink : C.faint, cursor: mine && !voteBusy ? "pointer" : "default" }
      }, "\u64A4\u7968"),
      h2("span", { "data-kb-vote-mine": "", style: { fontSize: 11, color: C.muted } }, mineText)
    ),
    h2(
      "div",
      { "data-kb-vote-summary": "", style: { fontSize: 11, color: C.muted } },
      sum ? "\u5408\u8BA1\uFF1A\u8D5E\u6210 " + sum.up + " \xB7 \u53CD\u5BF9 " + sum.down + " \xB7 \u5F97\u5206 " + sum.score : "\u5408\u8BA1\uFF1A\u2014"
    ),
    h2("span", { "data-kb-vote-disclaimer": "", style: { fontSize: 10.5, color: C.faint } }, "\u4F7F\u7528\u53CD\u9988\uFF0C\u4E0D\u4EE3\u8868\u6743\u5A01\u6216\u73B0\u884C\u6709\u6548"),
    voteError ? h2("div", { "data-kb-vote-error": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } }, voteError) : null
  );
}
function renderLibraryManager(props) {
  var wikiId = props && props.wikiId;
  var wikis = props && props.wikis || [];
  var categories = props && props.categories || [];
  var selectedCats = props && props.selectedCats || [];
  var onCreateWiki = props && props.onCreateWiki;
  var onRenameWiki = props && props.onRenameWiki;
  var onToggleCat = props && props.onToggleCat;
  var onForkWiki = props && props.onForkWiki;
  return h2(
    "div",
    { "data-kb-library-manager": "", style: { display: "flex", flexDirection: "column", gap: 6, padding: "6px 8px", border: "1px solid " + C.borderSoft, borderRadius: 9, background: C.card, marginBottom: 8 } },
    h2(
      "div",
      { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 } },
      h2("strong", { style: { fontSize: 12, color: C.ink } }, "\u5E93\u7BA1\u7406"),
      wikiId ? h2("span", { "data-kb-wiki-id": wikiId, style: { fontSize: 10.5, color: C.muted } }, "ID: " + wikiId) : null
    ),
    categories.length > 0 ? h2(
      "div",
      { "data-kb-cat-filter": "", style: { display: "flex", flexWrap: "wrap", gap: 4 } },
      categories.map(function(cat) {
        var active = selectedCats.indexOf(cat.id) >= 0;
        return h2("button", {
          key: cat.id,
          type: "button",
          "data-kb-cat-chip": cat.id,
          onClick: function() {
            if (onToggleCat) onToggleCat(cat.id);
          },
          style: { fontSize: 10.5, padding: "2px 7px", borderRadius: 999, border: "1px solid " + (active ? C.accent : C.borderSoft), background: active ? "color-mix(in srgb, " + C.accent + " 14%, transparent)" : "transparent", color: active ? C.accent : C.muted, cursor: "pointer" }
        }, cat.name + (cat.wiki_count != null ? " (" + cat.wiki_count + ")" : ""));
      })
    ) : null,
    h2(
      "div",
      { style: { display: "flex", flexWrap: "wrap", gap: 4 } },
      h2("button", { type: "button", "data-kb-wiki-create-btn": "", onClick: onCreateWiki, style: { fontSize: 11, padding: "3px 8px", borderRadius: 7, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, cursor: "pointer" } }, "\u65B0\u5EFA\u5E93"),
      h2("button", { type: "button", "data-kb-wiki-rename-btn": "", disabled: !wikiId, onClick: onRenameWiki, style: { fontSize: 11, padding: "3px 8px", borderRadius: 7, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, cursor: wikiId ? "pointer" : "default" } }, "\u6539\u540D\uFF08\u4FDD ID\uFF09"),
      h2("button", { type: "button", "data-kb-wiki-fork-btn": "", disabled: !wikiId, onClick: onForkWiki, style: { fontSize: 11, padding: "3px 8px", borderRadius: 7, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, cursor: wikiId ? "pointer" : "default" } }, "Fork \u526F\u672C")
    ),
    wikis.length > 0 ? h2("div", { "data-kb-wiki-count": String(wikis.length), style: { fontSize: 10.5, color: C.muted } }, "\u5DF2\u8F7D\u5165 " + wikis.length + " \u4E2A\u77E5\u8BC6\u5E93") : null
  );
}
function renderLineagePanel(docId, events, onOpenRevision) {
  var list = Array.isArray(events) ? events : [];
  return h2(
    "div",
    { "data-kb-lineage-panel": docId || "", style: { display: "flex", flexDirection: "column", gap: 4, padding: "6px 8px", border: "1px solid " + C.borderSoft, borderRadius: 9, background: C.card } },
    h2("strong", { style: { fontSize: 12, color: C.ink } }, "\u6E90\u7248\u672C\u8840\u7EDF" + (docId ? " \xB7 " + docId : "")),
    list.length === 0 ? h2("div", { style: { fontSize: 11, color: C.muted } }, "\u6682\u65E0\u8840\u7EDF\u4E8B\u4EF6\u3002") : null,
    list.map(function(ev, i) {
      var note = ev.bytesVerified === false ? "\u94FE\u53EF\u8BFB\u3001\u5B57\u8282\u672A\u9A8C\u8BC1" : "\u5B57\u8282\u5DF2\u9A8C\u8BC1";
      return h2(
        "div",
        { key: "ln" + i, "data-kb-lineage-event": ev.event || "new", style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontSize: 11, color: ev.bytesVerified === false ? C.danger : C.ink, borderBottom: "1px solid " + C.borderSoft, paddingBottom: 3 } },
        h2("span", null, "[" + (ev.event || "new") + "] r" + (ev.sourceRevision ?? ev.revision ?? "?") + " \xB7 " + (ev.locator || ev.filename || "") + " \xB7 " + note),
        h2("button", {
          type: "button",
          "data-kb-lineage-open": String(ev.sourceRevision ?? ev.revision ?? ""),
          onClick: function() {
            if (onOpenRevision) onOpenRevision(ev);
          },
          style: { fontSize: 10.5, padding: "2px 6px", borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.accent, cursor: "pointer" }
        }, "\u67E5\u770B\u539F\u4EF6")
      );
    })
  );
}
function renderArticleEditor(state) {
  var st = state || {};
  var draft = st.draft ?? st.content ?? "";
  var candidates = Array.isArray(st.candidates) ? st.candidates : [];
  var unverifiable = Array.isArray(st.unverifiable) ? st.unverifiable : [];
  var conflict = st.conflict || null;
  return h2(
    "div",
    { "data-kb-article-editor": "", style: { display: "flex", flexDirection: "column", gap: 5, padding: "6px 8px", border: "1px solid " + C.borderSoft, borderRadius: 9, background: C.card } },
    h2(
      "div",
      { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 } },
      h2("strong", { style: { fontSize: 12, color: C.ink } }, "CAML \u6587\u7AE0\u7F16\u8F91\u5668"),
      st.revision != null ? h2("span", { "data-kb-article-rev": String(st.revision), style: { fontSize: 10.5, color: C.muted } }, "r" + st.revision) : null
    ),
    conflict ? h2(
      "div",
      { "data-kb-article-conflict": "", role: "alert", style: { fontSize: 11, color: C.danger } },
      "\u7248\u672C\u51B2\u7A81\uFF08\u670D\u52A1\u7AEF\u5F53\u524D r" + (conflict.currentRevision ?? "?") + "\uFF09\uFF0C\u8349\u7A3F\u5DF2\u4FDD\u7559"
    ) : null,
    h2("textarea", {
      "data-kb-article-input": "",
      value: draft,
      rows: 5,
      onChange: st.onChange || function() {
      },
      placeholder: "\u8F93\u5165 Markdown / {{@cite ...}} \u6307\u4EE4\uFF08\u4EE3\u7801\u56F4\u680F\u5185\u6307\u4EE4\u8DF3\u8FC7\u4E0D\u6267\u884C\uFF09",
      style: { fontSize: 11.5, borderRadius: 6, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, padding: "5px 7px", resize: "vertical" }
    }),
    h2(
      "div",
      { style: { display: "flex", gap: 6 } },
      h2("button", { type: "button", "data-kb-article-propose": "", onClick: st.onPropose, style: { fontSize: 11, padding: "3px 9px", borderRadius: 7, border: "1px solid " + C.borderSoft, background: "transparent", color: C.ink, cursor: "pointer" } }, "\u5019\u9009\u5F15\u7528\u6838\u5BF9"),
      h2("button", { type: "button", "data-kb-article-apply": "", onClick: st.onApply, style: { fontSize: 11, padding: "3px 9px", borderRadius: 7, border: "1px solid " + C.accent, background: "color-mix(in srgb, " + C.accent + " 12%, transparent)", color: C.accent, cursor: "pointer" } }, "Apply")
    ),
    candidates.length > 0 ? h2(
      "div",
      { "data-kb-article-candidates": "", style: { fontSize: 11, color: C.ink } },
      candidates.map(function(c, i) {
        return h2("div", { key: "ac" + i }, "\u53EF\u6838\u5F15\u7528\uFF1A" + (c.filename || c.sourceKey) + " @r" + c.sourceRevision + " " + (c.locator || ""));
      })
    ) : null,
    unverifiable.length > 0 ? h2(
      "div",
      { "data-kb-article-unverifiable": "", style: { fontSize: 11, color: C.danger } },
      unverifiable.map(function(u, i) {
        return h2("div", { key: "au" + i }, "\u3010\u672A\u6838\u3011" + (u.ref || "\u65E0\u5339\u914D\u6E90"));
      })
    ) : null
  );
}
function LibraryExtensionsPanel(props) {
  var wikiId = props.wikiId;
  var wikisSt = useState6([]), wikis = wikisSt[0], setWikis = wikisSt[1];
  var catsSt = useState6([]), cats = catsSt[0], setCats = catsSt[1];
  var selCatsSt = useState6([]), selCats = selCatsSt[0], setSelCats = selCatsSt[1];
  var eventsSt = useState6([]), events = eventsSt[0], setEvents = eventsSt[1];
  var artDraftSt = useState6(""), artDraft = artDraftSt[0], setArtDraft = artDraftSt[1];
  var artRevSt = useState6(1), artRev = artRevSt[0], setArtRev = artRevSt[1];
  var artCandSt = useState6([]), artCand = artCandSt[0], setArtCand = artCandSt[1];
  var artUnvSt = useState6([]), artUnv = artUnvSt[0], setArtUnv = artUnvSt[1];
  var artConfSt = useState6(null), artConf = artConfSt[0], setArtConf = artConfSt[1];
  var msgSt = useState6(""), msg = msgSt[0], setMsg = msgSt[1];
  var refresh = useCallback2(function() {
    api("/wikis/list", { category_ids: selCats }).then(function(d) {
      setWikis(d.items || []);
    }).catch(function() {
    });
    api("/categories/list", {}).then(function(d) {
      setCats(d.items || []);
    }).catch(function() {
    });
  }, [selCats]);
  useEffect6(function() {
    refresh();
  }, [refresh]);
  return h2(
    "div",
    { "data-kb-p12-w20": "", style: { display: "flex", flexDirection: "column", gap: 6, paddingBottom: 8 } },
    renderLibraryManager({
      wikiId,
      wikis,
      categories: cats,
      selectedCats: selCats,
      onToggleCat: function(cid) {
        setSelCats(function(prev) {
          return prev.indexOf(cid) >= 0 ? prev.filter(function(x) {
            return x !== cid;
          }) : prev.concat([cid]);
        });
      },
      onCreateWiki: function() {
        var name = typeof window !== "undefined" && window.prompt ? window.prompt("\u65B0\u5EFA\u77E5\u8BC6\u5E93\u540D\u79F0") : "";
        if (!name || !name.trim()) return;
        api("/wikis/create", { name: name.trim() }).then(function() {
          setMsg("\u5DF2\u521B\u5EFA\uFF1A" + name.trim());
          refresh();
        }).catch(function(e) {
          setMsg(String(e.message || e));
        });
      },
      onRenameWiki: function() {
        if (!wikiId) return;
        var name = typeof window !== "undefined" && window.prompt ? window.prompt("\u65B0\u540D\u79F0\uFF08wiki_id \u4E0D\u53D8\uFF09") : "";
        if (!name || !name.trim()) return;
        api("/wikis/rename", { wiki_id: wikiId, name: name.trim() }).then(function() {
          setMsg("\u5DF2\u6539\u540D\uFF08ID \u4E0D\u53D8\uFF09\uFF1A" + wikiId);
          refresh();
        }).catch(function(e) {
          setMsg(String(e.message || e));
        });
      },
      onForkWiki: function() {
        if (!wikiId) return;
        var ok = typeof window !== "undefined" && window.confirm ? window.confirm("\u5C06\u628A\u5F53\u524D\u5E93\uFF08" + wikiId + "\uFF09\u7684\u5168\u90E8\u53EF\u89C1\u5FEB\u7167\u4E0E\u5173\u7CFB fork \u4E3A\u79C1\u6709\u526F\u672C\uFF0C\u786E\u8BA4\u6267\u884C\uFF1F") : false;
        if (!ok) return;
        api("/wikis/fork", { parent_wiki_id: wikiId }).then(function(d) {
          setMsg("\u5DF2 Fork \u79C1\u6709\u526F\u672C\uFF1A" + (d.child_wiki_id || ""));
          refresh();
        }).catch(function(e) {
          setMsg(String(e.message || e));
        });
      }
    }),
    renderLineagePanel(wikiId || "", events, function(ev) {
      api("/source-history/read", { source_key: ev.sourceKey, revision: ev.sourceRevision }).then(function(d) {
        setMsg(d.verification_note || "\u5DF2\u8BFB\u53D6 r" + d.revision);
      }).catch(function(e) {
        setMsg(String(e.message || e));
      });
    }),
    renderArticleEditor({
      draft: artDraft,
      revision: artRev,
      candidates: artCand,
      unverifiable: artUnv,
      conflict: artConf,
      onChange: function(e) {
        setArtDraft(e.target.value);
      },
      onPropose: function() {
        api("/article/propose", { wiki_id: wikiId, markdown: artDraft }).then(function(d) {
          setArtCand(d.candidates || []);
          setArtUnv(d.unverifiable || []);
        }).catch(function(e) {
          setMsg(String(e.message || e));
        });
      },
      onApply: function() {
        setArtConf(null);
        api("/article/apply", { wiki_id: wikiId, markdown: artDraft, current_revision: artRev, expected_revision: artRev, target_text: artDraft, replacement_text: artDraft }).then(function(d) {
          if (!d.ok && d.code === "revision_conflict") {
            setArtConf({ currentRevision: d.currentRevision });
            return;
          }
          if (d.revision != null) setArtRev(d.revision);
        }).catch(function(e) {
          setMsg(String(e.message || e));
        });
      }
    }),
    msg ? h2("div", { style: { fontSize: 10.5, color: C.muted } }, msg) : null
  );
}
function CapsulePanel({ results }) {
  const [selected, choose] = useState6([]);
  const [compiled, save] = useState6(null);
  const [verified, showCheck] = useState6(null);
  const [receipts, list] = useState6([]);
  const [receipt, show] = useState6(null);
  const [busy, working] = useState6(false);
  const [error, report] = useState6("");
  const [binding, bind] = useState6({ threadId: "", turnId: "", outcome: "" });
  const hits = results?.results ?? [];
  const capsule = compiled?.capsule;
  useEffect6(() => {
    choose([]);
    save(null);
    showCheck(null);
  }, [results]);
  async function run(action) {
    working(true);
    report("");
    try {
      await action();
    } catch (e) {
      report(e.message);
    } finally {
      working(false);
    }
  }
  const button2 = (label2, fn, disabled = false) => h2("button", { type: "button", disabled: busy || disabled, onClick: () => run(fn) }, label2);
  const refresh = async () => list((await api("/receipts/list")).receipts);
  const status = (value) => value?.record_valid ? "\u8BB0\u5F55\u6709\u6548" : value?.stale ? "\u6765\u6E90\u5DF2\u53D8\u5316" : "\u672A\u901A\u8FC7 \xB7 " + (value?.reasons || []).join("\u3001");
  return h2(
    "details",
    { style: { padding: 8, overflowWrap: "anywhere" } },
    h2("summary", null, "\u53D7\u63A7\u4E0A\u4E0B\u6587\uFF08Capsule\uFF09"),
    h2("p", null, "\u4EC5\u4F7F\u7528\u9009\u4E2D\u9875\u9762\u3002\u6700\u591A 12 \u9879\u3001\u6B63\u6587 12000 \u5B57\uFF0C\u4FDD\u7559\u6765\u6E90\u7248\u672C\u3002\u77E5\u8BC6\u9875\u4E3A\u5F85\u6838\u6458\u8981\u3002"),
    !hits.length && h2("p", null, "\u8BF7\u5148\u68C0\u7D22\uFF0C\u518D\u9009\u62E9\u6765\u6E90\u3002"),
    ...hits.map((hit) => h2(
      "label",
      { key: hit.path, style: { display: "block" } },
      h2("input", { type: "checkbox", disabled: busy, checked: selected.includes(hit.path), onChange: (e) => {
        choose(e.target.checked ? [...selected, hit.path] : selected.filter((p) => p !== hit.path));
        save(null);
        showCheck(null);
      } }),
      hit.title || hit.path
    )),
    button2("\u7F16\u8BD1\u6240\u9009\u6765\u6E90", async () => {
      showCheck(null);
      save(null);
      save(await api("/capsules/compile", { wiki_id: results.wiki_id, sources: selected }));
    }, !selected.length),
    compiled && h2(
      "div",
      null,
      h2("p", null, "\u9009\u5165 " + capsule.counts.items + " \u9879 \xB7 \u6B63\u6587 " + capsule.counts.chars + " \u5B57 \xB7 \u4F30\u7B97 " + capsule.counts.tokens + " tokens"),
      h2("code", null, capsule.digest),
      ...compiled.gaps.map((g, i) => h2("p", { key: i }, g.path + " \xB7 " + g.reason)),
      ...capsule.items.map((row) => h2(
        "details",
        { key: row.source_ref.path },
        h2("summary", null, row.source_ref.path),
        h2("p", null, row.text),
        h2("code", null, row.source_ref.revision)
      )),
      button2("\u590D\u9A8C\u6765\u6E90", async () => showCheck(await api("/capsules/verify", { capsule })), !capsule.items.length),
      verified && h2("p", { role: "status" }, status(verified)),
      verified?.record_valid && h2(
        "details",
        null,
        h2("summary", null, "\u5173\u8054\u5B9E\u9645\u8FD0\u884C\u56DE\u6267"),
        h2("p", null, "\u6309\u56DE\u5408\u6838\u5BF9\u72B6\u6001\u3002\u8F93\u51FA\u5185\u5BB9\u53EA\u4FDD\u5B58\u6458\u8981\uFF0C\u5173\u8054\u4E0D\u8BC1\u660E\u6A21\u578B\u66FE\u4F7F\u7528\u5168\u90E8\u9875\u9762\u3002"),
        ...Object.entries({ threadId: "\u4F1A\u8BDD\u7F16\u53F7", turnId: "\u56DE\u5408\u7F16\u53F7", outcome: "\u8F93\u51FA\u5185\u5BB9" }).map(([key, label2]) => h2(
          "label",
          { key, style: { display: "block" } },
          label2,
          h2(key === "outcome" ? "textarea" : "input", { value: binding[key], onChange: (e) => bind({ ...binding, [key]: e.target.value }) })
        )),
        button2("\u767B\u8BB0\u56DE\u6267", async () => {
          const row = await api("/receipts/register", { capsule, ...binding });
          bind({ ...binding, outcome: "" });
          await refresh();
          show(await api("/receipts/show", { id: row.id }));
        }, Object.values(binding).some((v) => !v.trim()))
      )
    ),
    h2("div", null, button2("\u8BFB\u53D6\u56DE\u6267", refresh)),
    ...receipts.map((r) => h2("div", { key: r.id }, button2(r.created_at + " \xB7 " + r.turn_id, async () => {
      show(null);
      show(await api("/receipts/show", { id: r.id }));
    }))),
    receipt && h2(
      "div",
      null,
      h2("p", null, status(receipt) + " \xB7 \u5B9E\u9645\u56DE\u5408 " + (receipt.turn?.status || "\u672A\u77E5")),
      h2("p", null, receipt.current_source_stale ? "\u5F53\u524D\u6765\u6E90\u5DF2\u53D8\u5316" : "\u4EE5\u590D\u9A8C\u65F6\u7684\u6765\u6E90\u4E3A\u51C6"),
      h2("code", null, receipt.outcomeDigest),
      button2("\u590D\u9A8C\u56DE\u6267", async () => show(await api("/receipts/verify", { id: receipt.id })))
    ),
    error && h2("p", { role: "alert" }, error)
  );
}
function SnapshotPanel({ api: api2 }) {
  const [state, setState] = useState6(null);
  const [paths, setPaths] = useState6({});
  const [busy, working] = useState6(false);
  const [error, report] = useState6("");
  const [outcome, showOutcome] = useState6(null);
  const stateOf = (id) => state?.items?.find((item) => item.source?.id === id || item.id === id) || { check: "unverified", display: "\u4E0D\u53EF\u5F15\u7528 \xB7 \u5FEB\u7167\u672A\u6838\uFF08NOT_RUN\uFF09" };
  const refresh = async () => setState(await api2("/legal-snapshot/catalog"));
  useEffect6(() => {
    refresh().catch((e) => report(e.message));
  }, []);
  const run = (fn) => async () => {
    working(true);
    report("");
    try {
      showOutcome(await fn());
      await refresh();
    } catch (e) {
      report(e.message);
    } finally {
      working(false);
    }
  };
  const checkColor = (check) => check === "verified" ? "\u53EF\u5F15\u7528" : check === "self_authored" ? "\u81EA\u5199\xB7\u53EF\u7528" : check === "disabled" ? "\u5DF2\u505C\u7528" : check === "mismatch" ? "\u5931\u914D\xB7\u4E0D\u53EF\u5F15\u7528" : check === "unverified" ? "\u672A\u6838\xB7\u4E0D\u53EF\u5F15\u7528" : check;
  const items = [
    ...ai_law_catalog_default.cases.map((item) => ({ kind: "case", item, state: stateOf(item.source?.id) })),
    ...ai_law_catalog_default.laws.map((item) => ({ kind: "law", item, state: stateOf(item.source?.id) })),
    ...ai_law_catalog_default.templates.map((item) => ({ kind: "template", item, state: stateOf(item.id) }))
  ];
  return h2(
    "details",
    { "data-kb-snapshot-panel": "", style: { padding: 8, overflowWrap: "anywhere" } },
    h2("summary", null, "\u6765\u6E90\u7ED1\u5B9A\u6848\u4F8B\u96C6\uFF08AI \u6CD5\u5F8B\u5DE5\u4F5C\u53F0 \xB7 \u4E8B\u5B9E\u7D22\u5F15\uFF09"),
    h2("p", null, "\u5FEB\u7167\u6B63\u6587\u4E0D\u968F\u5305\u5206\u53D1\uFF08\u6765\u6E90\u65E0\u8BB8\u53EF\uFF09\uFF1A\u7531\u672C\u673A\u6388\u6743\u526F\u672C\u9010\u4EF6\u5BFC\u5165\u5E76\u6309\u5B57\u8282\u6458\u8981\u6821\u9A8C\uFF1B\u7F3A\u4EF6/\u5931\u914D\u9879\u4E0D\u53EF\u5F15\u7528\u3002\u6CD5\u6761\u73B0\u884C\u6027\u4E0D\u968F\u672C\u9875\u65AD\u8A00\u3002"),
    h2("div", null, h2("button", { type: "button", disabled: busy, onClick: run(async () => refresh()) }, "\u5237\u65B0\u6838\u9A8C\u72B6\u6001")),
    h2(
      "div",
      null,
      h2("p", { style: { fontSize: 11, color: C.muted } }, "\u76EE\u5F55 " + ai_law_catalog_default.version + " \xB7 \u6838\u5BF9\u65E5 " + ai_law_catalog_default.reviewed_at + " \xB7 \u6761\u76EE " + items.length),
      ...items.map(({ kind, item, state: st }) => h2(
        "details",
        { key: item.id, "data-kb-catalog-item": item.id, style: { padding: "2px 0" } },
        h2("summary", null, (kind === "case" ? "\u6848\u4F8B " : kind === "law" ? "\u6CD5\u6761\u5361 " : "\u6A21\u677F ") + item.title + " \xB7 " + checkColor(st.check)),
        item.source ? h2(
          "div",
          { style: { fontSize: 11, color: C.muted } },
          h2("div", null, "\u6765\u6E90 " + item.source.id + " \xB7 " + item.source.url),
          h2("div", null, "\u91C7\u96C6 " + item.source.retrieved_at + " \xB7 \u7C7B\u578B " + item.source.type + " \xB7 sha256 " + String(item.source.sha256).slice(0, 16) + "\u2026"),
          item.summaryKind ? h2("div", null, "\u6458\u8981\u7C7B\u522B " + item.summaryKind) : item.kind ? h2("div", null, "\u6A21\u677F\u7C7B\u578B " + item.kind) : null,
          h2("div", { role: "status" }, st.display),
          h2(
            "div",
            { style: { display: "flex", gap: 4, paddingTop: 4 } },
            h2("input", { "aria-label": "\u5FEB\u7167\u8DEF\u5F84 " + item.source.id, placeholder: "\u672C\u673A\u6388\u6743\u5FEB\u7167\u8DEF\u5F84", value: paths[item.source.id] || "", onChange: (e) => setPaths({ ...paths, [item.source.id]: e.target.value }), style: { flex: 1, minWidth: 0 } }),
            h2("button", { type: "button", disabled: busy || !paths[item.source.id], onClick: run(async () => api2("/legal-snapshot/import", { sourceId: item.source.id, snapshotPath: paths[item.source.id] })) }, "\u5BFC\u5165\u6821\u9A8C"),
            h2("button", { type: "button", disabled: busy, onClick: run(async () => api2("/legal-snapshot/import", { sourceId: item.source.id, disable: st.check !== "disabled", reason: "\u4EBA\u5DE5\u505C\u7528" })) }, st.check === "disabled" ? "\u6062\u590D" : "\u505C\u7528")
          )
        ) : h2("div", { style: { fontSize: 11, color: C.muted } }, (st.display || "\u81EA\u5199\u6A21\u677F \xB7 \u53EF\u7528\uFF08\u4E0D\u4F9D\u8D56\u5916\u90E8\u5FEB\u7167\uFF09") + " \xB7 \u65E0\u6765\u6E90\u7ED1\u5B9A\uFF08\u81EA\u5199\u6A21\u677F\uFF09"),
        item.boundary ? h2("div", { style: { fontSize: 11, color: C.muted, paddingTop: 2 } }, item.boundary) : null
      )),
      outcome ? h2("p", { role: "status", "data-kb-snapshot-outcome": outcome.check || outcome.ok }, outcome.ok ? "\u6821\u9A8C\u901A\u8FC7\uFF1A" + outcome.sourceId + " \xB7 " + outcome.articles + " \u6761" + (outcome.duplicates?.length ? " \xB7 \u91CD\u590D\u6761 " + outcome.duplicates.join("\u3001") : "") + (outcome.unsupported?.length ? " \xB7 \u4E0D\u652F\u6301 " + outcome.unsupported.map((u) => u.label).join("\u3001") : "") : outcome.display + "\uFF08" + (outcome.check || "") + "\uFF09") : null
    ),
    error ? h2("p", { role: "alert" }, error) : null
  );
}
function WatchPanel({ api: api2 }) {
  const [report, setReport] = useState6(null);
  const [coverage, setCoverage] = useState6(null);
  const [caseId, setCaseId] = useState6("");
  const [configText, setConfigText] = useState6("");
  const [busy, working] = useState6(false);
  const [error, reportError] = useState6("");
  const refresh = async () => {
    const [rep, cov] = await Promise.all([api2("/regulatory-watch/report", {}), api2("/regulatory-watch/coverage", {})]);
    setReport(rep);
    setCoverage(cov);
  };
  useEffect6(() => {
    refresh().catch((e) => reportError(e.message));
  }, []);
  const run = (fn) => async () => {
    working(true);
    reportError("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      reportError(e.message);
    } finally {
      working(false);
    }
  };
  const statusText = (status) => ({ ok: "\u6210\u529F", ok_no_new: "\u6210\u529F\xB7\u65E0\u65B0\u589E", empty: "\u7A7A\u8FD4\u56DE", failed: "\u5931\u8D25", final_rule: "\u5DF2\u751F\u6548\u89C4\u5219", proposed_comment_window: "\u63D0\u6848\xB7\u8BC4\u8BBA\u671F", pre_rule_comment_window: "\u9884\u89C4\u5219\xB7\u8BC4\u8BBA\u5F85\u529E\uFF08\u65E0\u5DF2\u751F\u6548\u4E49\u52A1\uFF09", enforcement_action: "\u6267\u6CD5\u884C\u52A8", guidance: "\u6307\u5F15", notices: "\u901A\u77E5", unverified_secondary: "\u4E8C\u624B\u672A\u6EAF\u6E90\xB7\u4E0D\u6807\u751F\u6548", unverified_manual: "\u4EBA\u5DE5\u63D0\u4F9B\xB7\u672A\u6838\u4E0D\u6807\u751F\u6548" })[status] || status;
  const statusStyle = (status) => ({ color: status === "failed" ? C.danger : status === "unverified_secondary" || status === "unverified_manual" ? "var(--ds-warning, #b8860b)" : C.muted });
  return h2(
    "details",
    { "data-kb-watch-panel": "", style: { padding: 8, overflowWrap: "anywhere" } },
    h2("summary", null, "\u6CD5\u89C4\u589E\u91CF\uFF08\u76D1\u7BA1 watch \xB7 \u4EBA\u63A7\u8DD1\u6279\uFF09"),
    h2("p", null, "\u914D\u7F6E/\u6E38\u6807/\u62A5\u544A\u5B58\u672C\u673A\u77E5\u8BC6\u6570\u636E\u76EE\u5F55\uFF1B\u539F\u6587\u5165\u672C\u6848 source \u5E93\u53BB\u91CD\uFF1B\u6BCF\u6B21\u8FD0\u884C\u90FD\u4EBA\u5DE5\u89E6\u53D1\uFF0C\u65E0\u81EA\u52A8\u8C03\u5EA6\u3002"),
    h2(
      "div",
      { style: { display: "flex", gap: 4, flexWrap: "wrap" } },
      h2("input", { "aria-label": "\u76D1\u7BA1\u8DD1\u6279\u6848\u4EF6\u7F16\u53F7", placeholder: "\u6848\u4EF6\u7F16\u53F7\uFF08\u65B0\u6761\u76EE\u539F\u6587\u5165\u6863\uFF09", value: caseId, onChange: (e) => setCaseId(e.target.value), style: { flex: 1, minWidth: 120 } }),
      h2("button", { type: "button", "data-kb-watch-run": "", disabled: busy, onClick: run(async () => api2("/regulatory-watch/run", { manual: true, caseId: caseId.trim() || void 0 })) }, "\u7ACB\u5373\u8DD1\u6279"),
      h2("button", { type: "button", disabled: busy, onClick: run(refresh) }, "\u5237\u65B0")
    ),
    coverage ? h2(
      "div",
      { "data-kb-watch-coverage": "", style: { fontSize: 11, color: C.muted, paddingTop: 4 } },
      "\u8986\u76D6\uFF1A\u5DF2\u6838\u6E90 " + coverage.coverage.configured.filter((f) => f.checkedAt).length + "/" + coverage.coverage.configured.length,
      coverage.coverage.gaps.length ? h2("div", { style: { color: C.danger } }, "\u7F3A\u53E3\uFF08\u4E0D\u663E\u793A\u5168\u8986\u76D6\uFF09\uFF1A" + coverage.coverage.gaps.map((g) => g.target + "\uFF08" + g.note + "\uFF09").join("\uFF1B")) : null,
      coverage.coverage.untestedFeeds.length ? h2("div", null, "\u672A\u63A2\u6D4B\u6E90\uFF08NOT_RUN\uFF09\uFF1A" + coverage.coverage.untestedFeeds.map((f) => f.id).join("\u3001")) : null
    ) : null,
    report ? h2(
      "div",
      { "data-kb-watch-report": "", style: { paddingTop: 4 } },
      h2("p", { style: { fontSize: 11, color: C.muted } }, "\u8FD0\u884C " + (report.runs?.length ?? 0) + " \u6B21\uFF08\u540C\u65E5\u8FFD\u52A0\u4E0D\u8986\u76D6\uFF09 \xB7 \u6761\u76EE " + (report.items?.length ?? 0)),
      ...(report.runs ?? []).slice(-3).reverse().map((runRow) => h2(
        "div",
        { key: runRow.runId, style: { fontSize: 11 } },
        h2("strong", null, runRow.startedAt),
        " ",
        runRow.results.map((r) => r.feedId + "=" + statusText(r.status) + (r.newItems ? "\uFF08\u65B0 " + r.newItems + "\uFF09" : "")).join(" \xB7 "),
        runRow.coverage?.length ? " \xB7 \u7F3A\u53E3 " + runRow.coverage.length : null
      )),
      ...(report.items ?? []).slice().reverse().map((item) => h2(
        "details",
        { key: item.id, "data-kb-watch-item": item.type, style: { padding: "2px 0" } },
        h2("summary", { style: statusStyle(item.status) }, item.title + " \xB7 " + statusText(item.status)),
        h2(
          "div",
          { style: { fontSize: 11, color: C.muted } },
          "\u7C7B\u578B " + item.type + " \xB7 \u6863 " + item.tier + (item.eventDate ? " \xB7 \u4E8B\u4EF6\u65E5 " + item.eventDate : "") + (item.publishedAt ? " \xB7 \u53D1\u5E03 " + item.publishedAt : ""),
          item.commentDeadline ? h2("div", null, "\u8BC4\u8BBA\u622A\u6B62 " + item.commentDeadline + "\uFF08\u8BC4\u8BBA\u5F85\u529E\uFF0C\u975E\u5DF2\u751F\u6548\u5408\u89C4\u4E49\u52A1\uFF09") : null,
          item.primaryTrace ? h2("div", { style: { color: "#f8c43c" } }, item.primaryTrace) : null,
          h2("div", null, "\u6765\u6E90\uFF08" + item.sources.length + "\uFF0C\u4E00\u624B/\u4E8C\u624B/\u4EBA\u5DE5\u5206\u5217\uFF09\uFF1A" + item.sources.map((s) => (s.scope === "secondary" ? "[\u4E8C\u624B]" : s.scope === "manual" ? "[\u4EBA\u5DE5]" : "[\u4E00\u624B]") + s.feedName).join("\u3001")),
          item.ingested === false ? h2("div", null, "\u539F\u6587\u5165\u6863\uFF1A\u672A\u5165\uFF08" + (item.ingestReason || "\u672A\u914D\u7F6E") + "\uFF09") : item.ingested ? h2("div", null, "\u539F\u6587\u5DF2\u5165\u672C\u6848 source \u5E93") : null
        )
      ))
    ) : null,
    h2(
      "details",
      { style: { paddingTop: 4 } },
      h2("summary", null, "\u914D\u7F6E watchlist \u4E0E\u6E90\uFF08JSON\uFF09"),
      h2("textarea", { "aria-label": "\u76D1\u7BA1\u914D\u7F6E JSON", rows: 5, value: configText, onChange: (e) => setConfigText(e.target.value), style: { width: "100%" }, placeholder: '{"watchlist":[{"region":"US-federal","regulators":["federal-register"]}],"feeds":[{"id":"fr","url":"https://...","format":"json","sinceParam":"since","jurisdictions":["US-federal"],"scope":"primary"}]}' }),
      h2("button", { type: "button", disabled: busy || !configText.trim(), onClick: run(async () => {
        const parsed = JSON.parse(configText);
        await api2("/regulatory-watch/run", { configure: true, watchlist: parsed.watchlist, feeds: parsed.feeds });
      }) }, "\u4FDD\u5B58\u5E76\u771F\u5B9E\u63A2\u6D4B\uFF08\u65B0\u6E90\u8BB0 checkedAt\uFF09")
    ),
    error ? h2("p", { role: "alert" }, error) : null
  );
}
function BrandingPanel({ api: api2, wikiId }) {
  var state0 = useState6({ loading: true, status: null, error: "", notice: "", busy: false, progress: "" });
  var st = state0[0], setSt = state0[1];
  var adoptState = useState6({ text: "", editing: false });
  var adopt = adoptState[0], setAdopt = adoptState[1];
  var load = function() {
    if (!wikiId) return Promise.resolve();
    setSt(function(s) {
      return Object.assign({}, s, { loading: true, error: "" });
    });
    return api2("/branding/status", { wiki_id: wikiId }).then(function(data) {
      setSt(function(s) {
        return Object.assign({}, s, { loading: false, status: data, error: "" });
      });
      if (data && data.readme_candidate && !adopt.editing) setAdopt({ text: data.readme_candidate, editing: false });
    }).catch(function(err) {
      setSt(function(s) {
        return Object.assign({}, s, { loading: false, error: String(err && err.message ? err.message : err) });
      });
    });
  };
  useEffect6(function() {
    setSt(function(s) {
      return Object.assign({}, s, { status: null, notice: "", error: "" });
    });
    setAdopt({ text: "", editing: false });
    load();
  }, [wikiId]);
  var runBranding = function(body, label2) {
    setSt(function(s) {
      return Object.assign({}, s, { busy: true, error: "", notice: "", progress: label2 });
    });
    return api2("/branding/run", Object.assign({ wiki_id: wikiId }, body)).then(function(data) {
      if (data && data.ok === false) {
        setSt(function(s) {
          return Object.assign({}, s, { busy: false, progress: "", error: (data.code || "branding_failed") + "\uFF1A" + (data.error || ""), notice: "AI \u7F8E\u5316\u5931\u8D25\uFF0C\u539F\u5E93\u4E0E\u672C\u5730\u56FE\u6807\u4FDD\u6301\u4E0D\u53D8" });
        });
        return null;
      }
      setSt(function(s) {
        return Object.assign({}, s, { busy: false, progress: "", notice: "\u54C1\u724C\u5DF2\u66F4\u65B0\uFF08" + label2 + "\uFF09" });
      });
      return load();
    }).catch(function(err) {
      setSt(function(s) {
        return Object.assign({}, s, { busy: false, progress: "", error: String(err && err.message ? err.message : err) });
      });
    });
  };
  var acceptReadme = function(action) {
    setSt(function(s) {
      return Object.assign({}, s, { busy: true, error: "", notice: "" });
    });
    return api2("/branding/accept-readme", { wiki_id: wikiId, action, text: action === "accept" ? adopt.text : void 0 }).then(function(data) {
      if (data && data.ok === false) {
        setSt(function(s) {
          return Object.assign({}, s, { busy: false, error: (data.code || "branding_accept_failed") + "\uFF1A" + (data.error || "") });
        });
        return;
      }
      setSt(function(s) {
        return Object.assign({}, s, { busy: false, notice: action === "accept" ? "\u8BF4\u660E\u5019\u9009\u5DF2\u91C7\u7EB3\u4E3A\u5E93\u8BF4\u660E" : "\u8BF4\u660E\u5019\u9009\u5DF2\u653E\u5F03" });
      });
      return load();
    }).catch(function(err) {
      setSt(function(s) {
        return Object.assign({}, s, { busy: false, error: String(err && err.message ? err.message : err) });
      });
    });
  };
  if (!wikiId) return h2("section", { "data-kb-branding": "", style: { paddingBottom: 8, fontSize: 11.5, color: C.muted } }, "\u77E5\u8BC6\u5E93\u5C1A\u672A\u5EFA\u7ACB\uFF1A\u4E0A\u4F20\u6587\u4EF6\u6216\u5237\u65B0\u540E\u5373\u53EF\u751F\u6210\u672C\u5730\u56FE\u6807\u4E0E\u8BF4\u660E\u5019\u9009\u3002");
  var status = st.status || {};
  var state = status.branding_state || {};
  var local = status.local_icon || state.local_icon || null;
  var ai = state.ai || null;
  return h2(
    "section",
    { "data-kb-branding": "", style: { paddingBottom: 10, borderBottom: "1px solid " + C.borderSoft, display: "flex", flexDirection: "column", gap: 6 } },
    h2("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u8BED\u6599\u5E93\u54C1\u724C \xB7 " + (status.name || wikiId)),
    h2(
      "div",
      { "data-kb-branding-icon": "", style: { display: "flex", gap: 10, alignItems: "center" } },
      status.icon_data_url ? h2("img", { src: status.icon_data_url, alt: "\u8BED\u6599\u5E93\u56FE\u6807", width: 56, height: 56, style: { borderRadius: 8, border: "1px solid " + C.borderSoft } }) : local && local.initials ? h2("span", { "data-kb-branding-initials": "", style: { width: 56, height: 56, borderRadius: 8, display: "inline-flex", alignItems: "center", justifyContent: "center", background: local.color || "#2563EB", color: "#fff", fontWeight: 700 } }, local.initials) : null,
      h2(
        "div",
        { style: { fontSize: 11, color: C.muted } },
        h2("div", null, "\u5F53\u524D\u56FE\u6807\u6765\u6E90\uFF1A" + (state.source === "ai" ? "AI \u7F8E\u5316" : state.source === "manual" ? "\u624B\u5DE5\u66F4\u6362" : "\u672C\u5730\u786E\u5B9A\u6027\u56FE\u6807\uFF08\u65E0\u8054\u7F51/\u65E0 key \u53EF\u7528\uFF09")),
        local && local.initials ? h2("div", { "data-kb-branding-local-meta": "" }, "\u672C\u5730\u56FE\u6807\u9996\u5B57\uFF1A" + local.initials + " \xB7 \u8272 " + local.color) : null,
        ai ? h2("div", { "data-kb-branding-ai-status": ai.status || "" }, "AI \u72B6\u6001\uFF1A" + (ai.status === "ok" ? "\u6210\u529F" : ai.status === "cancelled" ? "\u5DF2\u53D6\u6D88" : "\u5931\u8D25") + (ai.code ? "\uFF08" + ai.code + "\uFF09" : "")) : null
      )
    ),
    h2(
      "div",
      { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
      h2("button", { type: "button", "data-kb-branding-run": "", disabled: st.busy, onClick: function() {
        runBranding({ mode: "ai" }, "AI \u7F8E\u5316");
      } }, st.busy ? st.progress || "\u5904\u7406\u4E2D\u2026" : "AI \u7F8E\u5316\uFF08\u5F53\u524D\u914D\u7F6E\uFF09"),
      h2("button", { type: "button", disabled: st.busy, onClick: function() {
        runBranding({ mode: "manual", icon_ref: "manual:local-logo" }, "\u624B\u5DE5\u66F4\u6362\u56FE\u6807");
      } }, "\u624B\u5DE5\u6362 logo"),
      h2("button", { type: "button", disabled: st.busy, onClick: function() {
        load();
      } }, "\u5237\u65B0\u54C1\u724C\u72B6\u6001")
    ),
    st.progress ? h2("div", { role: "status", "data-kb-branding-progress": "", style: { fontSize: 11, color: C.muted } }, "\u8FDB\u884C\u4E2D\uFF1A" + st.progress + "\uFF08\u670D\u52A1\u6765\u6E90\uFF1A" + (state.source === "ai" ? "AI \u56FE\u50CF\u670D\u52A1" : "\u672C\u5730 Pillow monogram") + "\uFF09") : null,
    st.error ? h2("div", { role: "alert", "data-kb-branding-error": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } }, st.error) : null,
    st.notice ? h2("div", { role: "status", style: { fontSize: 11, color: C.muted } }, st.notice) : null,
    h2(
      "div",
      { "data-kb-branding-readme": "", style: { fontSize: 11, color: C.muted } },
      h2("div", { style: { fontWeight: 600, color: C.ink } }, "README \u5019\u9009\uFF08\u4EBA\u5DE5\u91C7\u7EB3\u624D\u5199\u5165\u5E93\u8BF4\u660E\uFF09"),
      h2("textarea", { "aria-label": "README \u5019\u9009", value: adopt.text, rows: 4, style: { width: "100%", fontSize: 11.5 }, onChange: function(e) {
        setAdopt({ text: e.target.value, editing: true });
      } }),
      h2(
        "div",
        { style: { display: "flex", gap: 6, marginTop: 4 } },
        h2("button", { type: "button", "data-kb-branding-accept": "", disabled: st.busy || !adopt.text.trim(), onClick: function() {
          acceptReadme("accept");
        } }, "\u91C7\u7EB3\u8BF4\u660E\u5019\u9009"),
        h2("button", { type: "button", "data-kb-branding-discard": "", disabled: st.busy, onClick: function() {
          acceptReadme("discard");
        } }, "\u653E\u5F03\u5019\u9009"),
        h2("button", { type: "button", disabled: st.busy, onClick: function() {
          runBranding({ mode: "readme" }, "\u91CD\u751F\u6210\u8BF4\u660E\u5019\u9009");
        } }, "\u91CD\u751F\u6210\u8BF4\u660E\u5019\u9009")
      )
    )
  );
}
function KnowledgeApp({ navigationTarget, activeThreadId } = {}) {
  var tabState = useState6("library");
  var tab = tabState[0], setTab = tabState[1];
  var stState = useState6(null);
  var status = stState[0], setStatus = stState[1];
  var pagesState = useState6([]);
  var pages = pagesState[0], setPages = pagesState[1];
  var busyState = useState6(false);
  var busy = busyState[0], setBusy = busyState[1];
  var errState = useState6("");
  var error = errState[0], setError = errState[1];
  var uploadState = useState6(null);
  var uploading = uploadState[0], setUploading = uploadState[1];
  const [source, setSource] = useState6({ caseId: "", materialId: "" }), [preview, setPreview] = useState6(null);
  const [reading, setReading] = useState6(false), readingRef = useRef5(null);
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
  useEffect6(() => () => {
    if (readingRef.current) {
      const request = readingRef.current;
      readingRef.current = null;
      api("/extract/cancel", request).catch(() => console.warn("\u89E3\u6790\u5DF2\u7ED3\u675F\u6216\u53D6\u6D88\u672A\u786E\u8BA4"));
    }
  }, []);
  var uploadMsgState = useState6("");
  var uploadMsg = uploadMsgState[0], setUploadMsg = uploadMsgState[1];
  var distillState = useState6("");
  var distill = distillState[0], setDistill = distillState[1];
  var detailState = useState6(null);
  var detail = detailState[0], setDetail = detailState[1];
  var qState = useState6("");
  var query = qState[0], setQuery = qState[1];
  var resultsState = useState6(null);
  var results = resultsState[0], setResults = resultsState[1];
  var msgsState = useState6([]);
  var messages = msgsState[0], setMessages = msgsState[1];
  var inputState = useState6("");
  var input = inputState[0], setInput = inputState[1];
  var sendingState = useState6(false);
  var sending = sendingState[0], setSending = sendingState[1];
  var chatErrState = useState6("");
  var chatError = chatErrState[0], setChatError = chatErrState[1];
  var srcViewState = useState6(null);
  var sourceView = srcViewState[0], setSourceView = srcViewState[1];
  var materialAnchor = navigationTarget?.materialAnchor;
  var sourceGeneration = useRef5(0);
  useEffect6(function() {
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
  var threadIdRef = useRef5(null);
  var fileInputRef = useRef5(null);
  var folderInputRef = useRef5(null);
  var liveRef = useRef5(true);
  var onFilesChosenRef = useRef5(null);
  var wikiIdRef = useRef5(null);
  var wikiIdState = useState6(null);
  var wikiId = wikiIdState[0], setWikiId = wikiIdState[1];
  var patrolState = useState6({ busy: false, error: "", result: null });
  var patrol = patrolState[0], setPatrol = patrolState[1];
  var feedbackState = useState6(null);
  var feedback = feedbackState[0], setFeedback = feedbackState[1];
  var fbFormState = useState6({ outcome: "", observation: "", missing_knowledge: "", missing_sources: "", incorrect_relations: "", budget_failures: "" });
  var fbForm = fbFormState[0], setFbForm = fbFormState[1];
  useEffect6(function() {
    liveRef.current = true;
    return function() {
      liveRef.current = false;
    };
  }, []);
  var refreshStatus = useCallback2(function() {
    return api("/status", {}).then(function(data) {
      if (data && data.wiki && data.wiki.wiki_id) {
        wikiIdRef.current = data.wiki.wiki_id;
        setWikiId(data.wiki.wiki_id);
      }
      setStatus({ state: data.state, hint: data.hint, ksOk: Boolean(data && data.ks && data.ks.ok), wikiStatus: data && data.wiki ? data.wiki.status : null, pageCount: data && data.wiki ? data.wiki.page_count : null });
      if (!data.wiki) {
        wikiIdRef.current = null;
        setWikiId(null);
      }
      return data;
    });
  }, []);
  var refreshPages = useCallback2(function() {
    return api("/pages/list", {}).then(function(data) {
      setPages(data && data.items || []);
    });
  }, []);
  useEffect6(function() {
    refreshStatus().then(function(data) {
      if (data?.wiki) return refreshPages();
      setPages([]);
    }).catch(function(err) {
      setError(String(err && err.message ? err.message : err));
    });
  }, [refreshStatus, refreshPages]);
  var pollDistill = useCallback2(function() {
    setDistill("\u84B8\u998F\u4E2D\u2026");
    var tries = 0;
    var loop = function() {
      if (!liveRef.current) return;
      tries += 1;
      api("/status", {}).then(function(data) {
        setStatus({ state: data.state, hint: data.hint, ksOk: Boolean(data && data.ks && data.ks.ok), wikiStatus: data && data.wiki ? data.wiki.status : null, pageCount: data && data.wiki ? data.wiki.page_count : null });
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
  var onFilesChosen = useCallback2(function(fileList) {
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
  var openPage = useCallback2(function(path, title) {
    setError("");
    api("/pages/read", { refs: [path] }).then(function(data) {
      var item = data && data.items && data.items[0] || null;
      var content = pageTextOf(item);
      setDetail({ title: title || item && (item.title || item.ref || path) || path, content, sources: parseFrontmatterSources(content) });
    }).catch(function(err) {
      setError(String(err && err.message ? err.message : err));
    });
  }, []);
  var openRawByName = useCallback2(function(rawName, fallbackPath, title) {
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
  var jumpToSource = useCallback2(function(n) {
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
  var runPatrol = useCallback2(function() {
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
  var issueFeedbackForResults = useCallback2(function(data) {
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
  var toggleFeedbackForm = useCallback2(function() {
    setFeedback(function(prev) {
      return prev ? Object.assign({}, prev, { open: !prev.open }) : prev;
    });
  }, []);
  var submitFeedbackAction = useCallback2(function() {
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
  const [diagnostic, setDiagnostic] = useState6(null), [devWiki, setDevWiki] = useState6("");
  useEffect6(() => {
    setDiagnostic(null);
  }, [query, devWiki, wikiId]);
  const [devLimit, setDevLimit] = useState6(8), [devHop, setDevHop] = useState6(0);
  async function inspectSearch(mode) {
    const id = devWiki.trim() || wikiId || void 0;
    setBusy(true);
    setError("");
    setDiagnostic(null);
    try {
      const result = await api("/diagnostics/" + mode, {
        wiki_id: id,
        query: query.trim(),
        limit: Number(devLimit),
        ...mode === "retrieve" ? { hop: Number(devHop) } : {}
      });
      if (liveRef.current) setDiagnostic(result);
    } catch (e) {
      setError(e.message);
    } finally {
      if (liveRef.current) setBusy(false);
    }
  }
  var doSearch = useCallback2(function() {
    var q = query.trim();
    if (!q || busy) return;
    setBusy(true);
    setError("");
    setDetail(null);
    setFeedback(null);
    api("/search", { query: q, limit: 20 }).then(function(data) {
      setResults(data || { count: 0, results: [] });
      if (data?.results?.length) issueFeedbackForResults(data);
    }).catch(function(err) {
      setResults({ count: 0, results: [], state: err.state, hint: err.state ? err.message : "\u68C0\u7D22\u672A\u5B8C\u6210" });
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
  var sendChat = useCallback2(function(overrideQ) {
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
      if (data?.state && data.state !== "ready_no_hits") throw new Error(data.hint || data.state);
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
          return "[\u6765\u6E90 " + (i + 1) + "] " + String(s.title || s.path) + "\uFF08" + String(s.path) + (s.score != null ? "\uFF0C\u672C\u6B21\u68C0\u7D22\u5206 " + s.score : "") + "\uFF09";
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
  var statusPill = h2(StatusPill, { status });
  var header = h2(
    "div",
    { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, padding: "2px 2px 6px" } },
    h2(
      "div",
      { style: { display: "flex", alignItems: "center", gap: 6, minWidth: 0 } },
      h2("span", { style: { color: C.accent, display: "flex" } }, svg(I_BOOK, 15)),
      h2("span", { style: { fontSize: 13, fontWeight: 600, color: C.ink } }, "\u77E5\u8BC6\u5E93")
    ),
    statusPill
  );
  var tabs = h2(
    "div",
    { style: { display: "flex", gap: 6, paddingBottom: 8 } },
    h2(TabButton, { tag: "library", active: tab === "library", onClick: function() {
      setTab("library");
      setSourceView(null);
    }, icon: svg(I_FOLDER, 13), label: "\u5E93\u9762" }),
    h2(TabButton, { tag: "chat", active: tab === "chat", onClick: function() {
      setTab("chat");
      setDetail(null);
    }, icon: svg(I_CHAT, 13), label: "\u95EE\u7B54" })
  );
  var uploadBlock = h2(
    "div",
    { style: { display: "flex", flexDirection: "column", gap: 4, paddingBottom: 8 } },
    h2(
      "div",
      { style: { display: "flex", gap: 6 } },
      h2("button", {
        type: "button",
        "data-kb-upload-btn": "",
        onClick: function() {
          fileInputRef.current && fileInputRef.current.click();
        },
        style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "6px 0", fontSize: 12, borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" }
      }, svg(I_UPLOAD, 13), "\u4E0A\u4F20\u6587\u4EF6"),
      h2("button", {
        type: "button",
        "data-kb-upload-folder-btn": "",
        onClick: function() {
          folderInputRef.current && folderInputRef.current.click();
        },
        style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "6px 0", fontSize: 12, borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" }
      }, svg(I_FOLDER, 13), "\u4E0A\u4F20\u6587\u4EF6\u5939")
    ),
    h2("input", {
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
    h2("input", {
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
    h2(Questions, { api, initialCase: navigationTarget?.caseId }),
    h2(
      "details",
      null,
      h2("summary", null, "\u9884\u8BFB\u672C\u6848\u5DF2\u767B\u8BB0\u6750\u6599"),
      ["caseId", "materialId"].map((key) => h2(
        "label",
        { key },
        key === "caseId" ? "\u6848\u4EF6\u7F16\u53F7" : "\u6750\u6599\u7F16\u53F7",
        h2("input", { value: source[key], disabled: reading, onChange: (e) => {
          setPreview(null);
          setSource({ ...source, [key]: e.target.value });
        } })
      )),
      h2("button", { disabled: !source.caseId || !source.materialId, onClick: reading ? cancelStructured : readStructured }, reading ? "\u53D6\u6D88\u89E3\u6790" : "\u89E3\u6790\u9884\u89C8"),
      preview && h2(
        "div",
        null,
        preview.error || [preview.truncated ? "\u5DF2\u622A\u65AD" : "", preview.needs_ocr ? "\u9700\u8865\u5145 OCR" : "", ...(preview.warnings || []).map((w) => w.message)].join(" "),
        h2("pre", { style: { maxHeight: 240, overflow: "auto", whiteSpace: "pre-wrap" } }, preview.text)
      )
    ),
    uploading ? h2(
      "div",
      { "data-kb-upload-status": "", style: { fontSize: 11, color: C.muted } },
      "\u4E0A\u4F20\u4E2D " + uploading.done + "/" + uploading.total + "\u2026"
    ) : null,
    uploadMsg ? h2("div", { "data-kb-upload-skip": "", style: { fontSize: 11, color: C.muted, wordBreak: "break-all" } }, uploadMsg) : null,
    distill ? h2("div", { "data-kb-distill-status": "", style: { fontSize: 11, color: distill.indexOf("\u5931\u8D25") >= 0 ? C.danger : distill === "\u84B8\u998F\u5B8C\u6210" ? C.accent : C.muted } }, distill) : null
  );
  const [expanded, setExpanded] = useState6(false), [purpose, setPurpose] = useState6("verify");
  const [retrieval, setRetrieval] = useState6(null), pending = useRef5(null);
  function cancelSearch() {
    const requestId = pending.current;
    pending.current = null;
    if (requestId) api("/materials/search", { expanded: true, cancel: true, requestId }).catch((err) => {
      if (liveRef.current) setError("\u53D6\u6D88\u68C0\u7D22\u672A\u83B7\u786E\u8BA4 " + err.message);
    });
  }
  useEffect6(() => {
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
  const advancedBlock = h2(
    "div",
    { style: { paddingBottom: 8, overflowWrap: "anywhere" } },
    h2("label", null, h2("input", { type: "checkbox", checked: expanded, onChange: (e) => {
      setExpanded(e.target.checked);
      setResults(null);
      setFeedback(null);
    } }), "\u6269\u5C55\u68C0\u7D22\uFF08\u672C\u6848\u5DF2\u53D1\u5E03\u6750\u6599\uFF09"),
    expanded && h2(
      "div",
      null,
      h2("input", { "aria-label": "\u68C0\u7D22\u6848\u4EF6\u7F16\u53F7", placeholder: "\u6848\u4EF6\u7F16\u53F7", value: source.caseId, disabled: reading, onChange: (e) => {
        setPreview(null);
        setSource({ ...source, caseId: e.target.value });
      } }),
      h2(
        "select",
        { "aria-label": "\u68C0\u7D22\u76EE\u7684", value: purpose, onChange: (e) => setPurpose(e.target.value) },
        [["verify", "\u6838\u5BF9"], ["quote", "\u5F15\u7528"], ["timeline", "\u65F6\u95F4\u7EBF"]].map(([value, label2]) => h2("option", { key: value, value }, label2))
      ),
      pending.current && h2("button", { onClick: () => {
        cancelSearch();
        setBusy(false);
      } }, "\u53D6\u6D88\u68C0\u7D22"),
      retrieval && h2(
        "div",
        { "aria-live": "polite" },
        !plan ? h2("p", null, "\u5B57\u6BB5\u67E5\u8BE2\u4EC5\u4F7F\u7528\u539F\u8BCD") : h2(
          "div",
          null,
          h2("p", null, "\u539F\u67E5\u8BE2 " + plan.queries[0] + " \xB7 " + plan.mode + " \xB7 \u5DF2\u6267\u884C\u6269\u5C55 " + (plan.executed?.slice(1).join("\u3001") || "\u65E0")),
          h2("p", null, "\u8BED\u4E49 " + retrievalStatus(plan.semanticEnabled, plan.semanticApplied) + " \xB7 \u7CBE\u6392 " + retrievalStatus(plan.rerankEnabled, plan.rerankApplied) + " \xB7 \u6A21\u578B\u7528\u91CF " + (plan.usage?.totalTokens ?? "\u65E0\u8BB0\u5F55")),
          h2("p", null, "\u672A\u8BFB " + plan.unread.count + " \u5757 " + plan.unread.documents.join("\u3001")),
          plan.reasons.length > 0 && h2("p", null, "\u4FDD\u7559\u672C\u5730\u7ED3\u679C \xB7 " + plan.reasons.join("\u3001")),
          plan.reasons.includes("review_required") && h2("button", { onClick: () => searchMaterials({ preview: true }) }, "\u9884\u89C8\u8131\u654F\u51FA\u7AD9\u5185\u5BB9"),
          plan.preview && h2(
            "details",
            null,
            h2("summary", null, "\u9010\u9879\u5BA1\u9605\u51FA\u7AD9\u5185\u5BB9\uFF08\u4E24\u5206\u949F\u5185\u6709\u6548\uFF09"),
            h2("pre", { style: { whiteSpace: "pre-wrap" } }, JSON.stringify(plan.preview.payload, null, 2)),
            h2("button", { onClick: () => searchMaterials({ ticket: plan.preview.ticket, confirm: true }) }, "\u6211\u5DF2\u6838\u5BF9\uFF0C\u53D1\u9001\u672C\u6B21\u5185\u5BB9")
          ),
          plan.capsule && h2("ol", null, plan.capsule.parts.filter((p) => p.text).map((p) => h2("li", { key: p.chunkId }, p.assessment.day, " ", p.text, " \xB7 ", p.chunkId, " ", p.assessment.gaps.join("\u3001"))))
        ),
        h2("p", null, "\u5019\u9009 " + retrieval.items.length + " \u6761\uFF0C\u8BF7\u56DE\u539F\u6587\u6838\u5BF9"),
        retrieval.items.map((item) => h2("details", { key: item.chunkId || item.id }, h2("summary", null, item.documentTitle || item.title || item.chunkId, " \xB7 ", item.page || "\u9875\u7801\u5F85\u6838", " \xB7 ", item.revision), item.quote || item.content))
      )
    )
  );
  var searchBlock = h2(
    "div",
    { style: { display: "flex", gap: 6, paddingBottom: 8 } },
    h2("input", {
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
    h2("button", {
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
    var receiptBlock = results.receipt ? h2(
      "details",
      { "data-kb-receipt": "", style: { fontSize: 11, color: C.muted, padding: "2px 2px 4px" } },
      h2("summary", null, "\u68C0\u7D22\u56DE\u6267 \xB7 " + String(results.receipt.query_plan_sha256).slice(0, 12) + "\u2026 \xB7 \u6765\u6E90\u5206\u533A " + (results.receipt.origin === "user_original" ? "\u7528\u6237\u539F\u4EF6" : "wiki \u63D0\u70BC")),
      h2(
        "div",
        null,
        h2("div", null, "\u8BA1\u5212\uFF1A" + JSON.stringify(results.receipt.query_plan)),
        h2("div", null, "\u6765\u6E90\u7ED1\u5B9A " + (results.receipt.source_bindings?.length ?? 0) + " \u6761 \xB7 \u4E8B\u4EF6\u5934 " + results.receipt.audit_head?.kind + (results.receipt.audit_head?.digest ? "\uFF08" + String(results.receipt.audit_head.digest).slice(0, 12) + "\u2026\uFF09" : "")),
        h2("div", null, "\u7F3A\u53E3\uFF1A" + results.receipt.gaps.join("\u3001") + (results.receipt.gaps.includes("legal_source_partition_not_connected") ? "\uFF08\u672A\u63A5\u5DF2\u6838\u6CD5\u6E90\u5206\u533A\u2014\u2014\u68C0\u7D22\u7ED3\u679C\u4E0D\u4F5C\u6CD5\u5F8B\u6548\u529B\u8BA4\u5B9A\uFF09" : "")),
        h2("div", null, "legal_authority=" + results.receipt.legal_authority + "\uFF08\u4E0D\u501F official \u6807\u7B7E\uFF09"),
        h2("button", {
          type: "button",
          "data-kb-receipt-replay": "",
          disabled: busy,
          onClick: function() {
            var receipt = results.receipt;
            setBusy(true);
            api("/search", { query: receipt.query_plan.query, limit: receipt.query_plan.limit, hop: receipt.query_plan.hop, wiki_id: receipt.query_plan.wiki_id || void 0, receipt }).then(function(data) {
              setResults(data || { count: 0, results: [] });
            }).catch(function(err) {
              setError(String(err && err.message ? err.message : err));
            }).finally(function() {
              if (liveRef.current) setBusy(false);
            });
          }
        }, "\u540C\u53C2\u590D\u9A8C\u672C\u56DE\u6267"),
        results.receipt_verification ? h2(
          "div",
          { "data-kb-receipt-verification": results.receipt_verification.stale ? "stale" : String(results.receipt_verification.valid), role: "status" },
          results.receipt_verification.stale ? "\u56DE\u6267\u5DF2\u8FC7\u671F\uFF08" + results.receipt_verification.reasons.join("\u3001") + "\uFF09" : results.receipt_verification.valid ? "\u56DE\u6267\u590D\u9A8C\u6709\u6548\uFF1A\u540C\u6E90\u540C\u8BA1\u5212\uFF0C\u6765\u6E90\u672A\u53D8\u5316" : "\u590D\u9A8C\u672A\u901A\u8FC7\uFF1A" + results.receipt_verification.reasons.join("\u3001")
        ) : null
      )
    ) : null;
    resultRows = h2(
      "div",
      { "data-kb-search-results": "", "data-kb-state": results.state, style: { paddingBottom: 8 } },
      hits.length > 0 && h2("div", { style: { fontSize: 11, color: C.muted, padding: "0 2px 4px" } }, "\u68C0\u7D22\u547D\u4E2D " + (results.count || hits.length) + " \u6761"),
      hits.length === 0 ? h2("div", { style: { fontSize: 11.5, color: C.muted, padding: "2px 2px 6px" } }, results.hint || "\u672C\u6B21\u672A\u8FD4\u56DE\u7ED3\u679C\uFF0C\u77E5\u8BC6\u5E93\u72B6\u6001\u672A\u786E\u8BA4") : null,
      hits.map(function(s, i) {
        return h2(Row, {
          key: "r" + i,
          tag: "search",
          icon: svg(I_DOC, 13),
          title: String(s.title || s.path || "\u7ED3\u679C " + (i + 1)),
          subtitle: (s.score != null ? "\u672C\u6B21\u68C0\u7D22\u5206 " + s.score + " \xB7 " : "") + String(s.snippet || s.path || "").slice(0, 60),
          onClick: function() {
            openPage(String(s.path), String(s.title || s.path));
          }
        });
      }),
      receiptBlock,
      // P12-W19 追加：绑定当次搜索回执的反馈按钮（结果列表尾部）。
      renderFeedbackButtons(feedback, fbForm, setFbForm, submitFeedbackAction, toggleFeedbackForm)
    );
  }
  var pageRows = h2(
    "div",
    { "data-kb-pages-list": "", style: { paddingBottom: 8 } },
    h2("div", { style: { fontSize: 11, color: C.muted, padding: "0 2px 4px" } }, "\u5E93\u5185\u9875\u9762 " + pages.length),
    pages.length === 0 && !busy ? h2("div", { style: { fontSize: 11.5, color: C.muted, padding: "2px 2px 6px" } }, "\u5E93\u4E3A\u7A7A\u3002\u4E0A\u4F20 md/txt \u7B49\u6587\u672C\u6587\u4EF6\u540E\u81EA\u52A8\u84B8\u998F\u6210\u9875\u3002") : null,
    pages.map(function(p, i) {
      var path = String(p.path || p.ref || "");
      var title = String(p.title || path || "\u9875 " + (i + 1));
      return h2(Row, { key: "p" + i, tag: "page", icon: svg(I_DOC, 13), title, subtitle: path, onClick: function() {
        openPage(path, title);
      } });
    })
  );
  var patrolBlock = h2(
    "div",
    { "data-kb-patrol-block": "", style: { display: "flex", flexDirection: "column", gap: 4, paddingBottom: 8 } },
    h2("button", {
      type: "button",
      "data-kb-patrol-btn": "",
      disabled: patrol.busy,
      onClick: runPatrol,
      style: { alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 4, fontSize: 12, padding: "5px 12px", borderRadius: 8, border: "1px solid " + C.borderSoft, background: C.card, color: patrol.busy ? C.faint : C.ink, cursor: patrol.busy ? "default" : "pointer" }
    }, svg(I_SEARCH, 13), patrol.busy ? "\u5DE1\u68C0\u4E2D\u2026" : "\u5DE1\u68C0\u6B64\u5E93"),
    patrol.error ? h2("div", { "data-kb-patrol-error": "", style: { fontSize: 11, color: C.danger, wordBreak: "break-all" } }, patrol.error) : null,
    patrol.busy ? h2("div", { style: { fontSize: 11, color: C.muted } }, "\u5355\u6B21\u53EA\u8BFB\u5DE1\u68C0\u8FDB\u884C\u4E2D\uFF08\u9875\u9762\u5173\u95ED\u5373\u7ED3\u675F\uFF09\u3002") : null,
    renderPatrolPanel(patrol)
  );
  var libraryView = h2(
    "div",
    { style: { display: "flex", flexDirection: "column", minHeight: 0, overflowY: "auto", flex: 1 } },
    uploadBlock,
    searchBlock,
    h2(SourceManager, { api, initialCase: navigationTarget?.caseId, wiki: wikiId }),
    h2(
      "div",
      { "data-kb-p13-w44": "", style: { display: "flex", flexDirection: "column", gap: 4, padding: "6px 2px", borderTop: "1px solid " + C.borderSoft } },
      h2("div", { style: { fontSize: 12, fontWeight: 600, color: C.ink } }, "\u5DE1\u68C0\u5019\u9009\u4E0E\u6295\u5F71\u9884\u89C8\uFF08authority=derived\uFF0C\u4EC5\u63D0\u793A\u4E0D\u6539\u4E8B\u5B9E\uFF09"),
      h2(
        "div",
        { style: { display: "flex", gap: 6, flexWrap: "wrap" } },
        h2("button", { type: "button", "data-kb-patrol-candidates-btn": "", onClick: function() {
          void api("/patrol/candidates", {}).catch(function(e) {
            setError(e.message);
          });
        }, style: { fontSize: 11.5, padding: "3px 8px", borderRadius: 6, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" } }, "\u67E5\u770B\u5F85\u5BA1\u5019\u9009"),
        h2("button", { type: "button", "data-kb-projections-preview-btn": "", onClick: function() {
          void api("/projections/preview", { sources: [] }).catch(function(e) {
            setError(e.message);
          });
        }, style: { fontSize: 11.5, padding: "3px 8px", borderRadius: 6, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" } }, "\u6295\u5F71\u5DEE\u5F02\u9884\u89C8"),
        h2("button", { type: "button", "data-kb-projections-activate-btn": "", onClick: function() {
          void api("/projections/activate", { sources: [] }).catch(function(e) {
            setError(e.message);
          });
        }, style: { fontSize: 11.5, padding: "3px 8px", borderRadius: 6, border: "1px solid " + C.borderSoft, background: C.card, color: C.ink, cursor: "pointer" } }, "\u6FC0\u6D3B\u6D3E\u751F\u9875\uFF08\u5931\u8D25\u4FDD\u65E7\u9875\uFF09")
      )
    ),
    h2(ImaPanel, { api, threadId: activeThreadId, key: activeThreadId }),
    h2(ResearchPanel, { api, initialCase: navigationTarget?.caseId, verifyQuote, activeThreadId }),
    !expanded && h2(
      "details",
      { "data-kb-dev": "", style: { paddingBottom: 8 } },
      h2("summary", null, "\u5F00\u53D1\u8005\u6A21\u5F0F \xB7 \u53EA\u8BFB\u68C0\u7D22\u8BCA\u65AD"),
      h2("p", null, "\u91C7\u7528\u4E0A\u65B9\u67E5\u8BE2\u8BCD\uFF0C\u4EC5\u67E5\u672C\u673A\uFF0C\u4E0D\u521B\u5EFA\u77E5\u8BC6\u5E93\u6216\u4FDD\u5B58\u8BCA\u65AD\u8BCD\u3002\u4E0B\u65B9\u663E\u793A\u6700\u8FD1\u4E00\u6B21\u7ED3\u679C\u3002"),
      h2("label", null, "\u77E5\u8BC6\u5E93 ID ", h2("input", { value: devWiki, placeholder: wikiId || "\u5F53\u524D\u9ED8\u8BA4\u5E93", onChange: (e) => setDevWiki(e.target.value) })),
      h2("label", null, " \u8FD4\u56DE\u4E0A\u9650 ", h2("input", { type: "number", min: 1, max: 100, value: devLimit, onChange: (e) => setDevLimit(e.target.value) })),
      h2("label", null, " \u56FE\u8DF3\u6570 ", h2("input", { type: "number", min: 0, max: 5, value: devHop, onChange: (e) => setDevHop(e.target.value) })),
      h2("button", { type: "button", disabled: busy || !query.trim(), onClick: () => inspectSearch("retrieve") }, "\u8BCA\u65AD\u672C\u6B21\u68C0\u7D22"),
      h2("button", { type: "button", disabled: busy || !query.trim() || !(devWiki.trim() || wikiId), onClick: () => inspectSearch("compare") }, "\u5BF9\u7167 0 \u8DF3\u4E0E 2 \u8DF3"),
      diagnostic && h2(
        "div",
        { role: "status", "data-kb-diagnostic": diagnostic.state },
        diagnostic.wiki_id && h2("p", null, "\u76EE\u6807\u5E93 " + diagnostic.wiki_id),
        h2("p", null, diagnostic.hint, " ", diagnostic.notice || ""),
        diagnostic.forwarded && h2("p", null, "\u5B9E\u9645\u8F6C\u53D1\u4E0A\u9650 " + diagnostic.forwarded.limit + "\uFF0C\u56FE\u8DF3\u6570 " + diagnostic.forwarded.hop + "\uFF0C\u547D\u4E2D " + (diagnostic.hitCount ?? "\u672A\u77E5") + "\u3002\u5019\u9009\u62D2\u7EDD\u539F\u56E0\u4E0D\u53EF\u5F97\u3002"),
        diagnostic.comparable === false && h2("p", null, "\u4E0D\u53EF\u6BD4\u8F83\uFF0C\u5931\u8D25\u5206\u652F " + diagnostic.failedBranch),
        diagnostic.plans?.map((plan2) => h2(
          "section",
          { key: plan2.hop },
          h2("strong", null, plan2.hop + " \u8DF3\uFF0C\u8FD4\u56DE\u4E0A\u9650 " + plan2.limit + "\uFF0C\u547D\u4E2D " + plan2.hitCount),
          h2("ol", null, plan2.paths.map((path, i) => h2("li", { key: i }, path))),
          h2("p", null, "\u72EC\u6709\u9875 " + (plan2.only.join("\u3001") || "\u65E0"))
        )),
        diagnostic.intersection && h2("p", null, "\u5171\u540C\u9875 " + (diagnostic.intersection.join("\u3001") || "\u65E0"))
      )
    ),
    advancedBlock,
    resultRows,
    h2(CapsulePanel, { results }),
    h2(SnapshotPanel, { api }),
    h2(WatchPanel, { api }),
    h2(BrandingPanel, { api, wikiId }),
    h2(LibraryExtensionsPanel, { wikiId }),
    pageRows,
    h2(VoteBlock, { wikiId }),
    // P14-W71 追加：库投票行（up/down/撤票/票态/合计 + 角标）。
    patrolBlock
  );
  var detailView = detail ? h2(
    "div",
    { "data-kb-page-view": "", style: { display: "flex", flexDirection: "column", minHeight: 0, flex: 1 } },
    h2(
      "div",
      { style: { display: "flex", alignItems: "center", gap: 4, paddingBottom: 6 } },
      h2("button", {
        type: "button",
        "data-kb-back-btn": "",
        onClick: function() {
          setDetail(null);
        },
        style: { display: "flex", alignItems: "center", gap: 2, fontSize: 12, color: C.muted, background: "transparent", border: "none", cursor: "pointer", padding: "2px 4px" }
      }, svg(I_BACK, 13), "\u8FD4\u56DE"),
      h2("span", { style: { fontSize: 12.5, fontWeight: 600, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 } }, detail.title)
    ),
    h2("div", {
      "data-kb-page-content": "",
      onClick: onSourceClick,
      dangerouslySetInnerHTML: { __html: renderMarkdown(detail.content || "\uFF08\u7A7A\u9875\uFF09") },
      style: { fontSize: 12.5, lineHeight: 1.6, color: C.ink, whiteSpace: "pre-wrap", wordBreak: "break-word", overflowY: "auto", flex: 1, minHeight: 0, background: C.card, border: "1px solid " + C.borderSoft, borderRadius: 9, padding: "8px 10px" }
    }),
    detail.sources && detail.sources.length > 0 ? h2(
      "div",
      { style: { display: "flex", flexWrap: "wrap", gap: 4, paddingTop: 6 } },
      detail.sources.map(function(name) {
        return h2("button", {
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
  var chatView = h2(
    "div",
    { style: { display: "flex", flexDirection: "column", minHeight: 0, flex: 1 } },
    h2(
      "div",
      {
        "data-kb-chat-messages": "",
        onClick: onSourceClick,
        style: { flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, padding: "2px 0 6px" }
      },
      messages.length === 0 ? h2("div", { style: { fontSize: 11.5, color: C.muted, padding: "8px 2px" } }, "\u5C31\u5E93\u5185\u8D44\u6599\u63D0\u95EE\uFF08\u81EA\u52A8\u68C0\u7D22\u5E76\u5F15\u7528 [\u6765\u6E90 N]\uFF0C\u70B9\u6765\u6E90\u8DF3\u539F\u6587\uFF09\u3002") : null,
      messages.map(function(m, i) {
        var isUser = m.role === "user";
        return h2(
          "div",
          { key: "m" + i, style: { display: "flex", justifyContent: isUser ? "flex-end" : "flex-start" } },
          h2(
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
            h2("div", { dangerouslySetInnerHTML: { __html: renderMarkdown(m.content) } }),
            !isUser && m.sources && m.sources.length > 0 ? h2(
              "div",
              { "data-kb-source-chips": "", style: { display: "flex", flexWrap: "wrap", gap: 4, paddingTop: 6 } },
              m.sources.map(function(s) {
                return h2("button", {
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
    chatError ? h2("div", { "data-kb-chat-error": "", style: { fontSize: 11, color: C.danger, padding: "0 2px 4px", wordBreak: "break-all" } }, chatError) : null,
    h2(
      "div",
      { style: { display: "flex", gap: 6, paddingBottom: 2 } },
      h2("input", {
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
      h2("button", {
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
      h2(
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
    sourceContent = h2(
      React5.Suspense,
      { fallback: h2("div", { role: "status" }, "\u6B63\u5728\u52A0\u8F7D PDF\u2026") },
      h2(PdfPreview, {
        base64Content: sourceView.pdfBase64,
        fileName: sourceView.title,
        pageNumber: sourceView.page,
        citation: sourceView.citation
      })
    );
  }
  var sourceOverlay = sourceView ? h2(
    "div",
    {
      "data-kb-source-view": "",
      style: { position: "absolute", inset: 0, display: "flex", flexDirection: "column", background: "var(--ds-bg, inherit)", padding: 6, boxSizing: "border-box", zIndex: 5 }
    },
    h2(
      "div",
      { style: { display: "flex", alignItems: "center", gap: 4, paddingBottom: 6 } },
      h2("button", {
        type: "button",
        "data-kb-source-back-btn": "",
        onClick: function() {
          sourceGeneration.current++;
          setSourceView(null);
        },
        style: { display: "flex", alignItems: "center", gap: 2, fontSize: 12, color: C.muted, background: "transparent", border: "none", cursor: "pointer", padding: "2px 4px" }
      }, svg(I_BACK, 13), "\u8FD4\u56DE"),
      h2("span", { style: { fontSize: 12.5, fontWeight: 600, color: C.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0, flex: 1 } }, "\u6765\u6E90 \xB7 " + sourceView.title)
    ),
    sourceView.pending && h2("div", { role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u539F\u9875\u2026"),
    sourceStatus && h2("div", {
      role: "status",
      "data-kb-quote-status": sourceMatch.status,
      "data-kb-source-page": sourceView.page,
      style: sourceMatch.status === "candidate" ? { background: "rgba(248, 196, 60, .28)" } : void 0
    }, sourceStatus),
    h2("div", {
      "data-kb-source-content": "",
      style: { fontSize: 12, lineHeight: 1.6, color: C.ink, whiteSpace: "pre-wrap", wordBreak: "break-word", overflowY: "auto", flex: 1, minHeight: 0, background: C.card, border: "1px solid " + C.borderSoft, borderRadius: 9, padding: "8px 10px" }
    }, sourceContent)
  ) : null;
  return h2(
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
    error ? h2("div", { "data-kb-error": "", style: { fontSize: 11.5, color: C.danger, padding: "0 2px 6px", wordBreak: "break-all" } }, error) : null,
    tab === "library" ? detail ? detailView : libraryView : chatView,
    sourceOverlay
  );
}
var knowledge_client_source_default = {
  name: "juscite-knowledge-client",
  inject: ["slots"],
  apply: function(ctx) {
    ctx.slots.register(SLOT_DECL, function(props) {
      return h2(KnowledgeApp, props || {});
    });
    ctx.slots.register(MEMORY_SLOT_DECL, function(props) {
      return h2(MemoryLibraryPage, {
        activeThreadId: props && props.activeThreadId,
        onNavigateApplication: props && props.onNavigateApplication
      });
    });
    if (typeof window !== "undefined") {
      window.__JUSCITE_KB_DEBUG__ = {
        version: 1,
        markSourceReferences,
        renderMarkdown,
        parseFrontmatterSources,
        renderLibraryManager,
        renderLineagePanel,
        renderArticleEditor,
        jumpToPdfSource: function(target, totalPages) {
          var src = target && target.sourceId ? String(target.sourceId) : "";
          var pg = Number(target && target.pageNumber);
          var validPage = Number.isInteger(pg) && pg >= 1 && (!totalPages || pg <= totalPages);
          var r = target && target.rect;
          var validRect = r && typeof r.x === "number" && typeof r.y === "number" && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
          var res = {
            ok: Boolean(src && validPage),
            sourceId: src,
            pageNumber: validPage ? pg : 0,
            rect: validRect,
            quote: String(target && target.quote || "")
          };
          debugLog.push({ event: "pdf_source_jump", target: res });
          return res;
        },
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

const __plugin=module.exports.default??module.exports;const __apply=__plugin.apply;__plugin.apply=function(ctx){ctx.effect(()=>{const style=document.createElement('style');style.dataset.plugin="juscite-knowledge-client";style.textContent="/* plugins/dsh-engine/knowledge/client/research-panel.css */\n.kb-study {\n  padding-block: 8px;\n  overflow-wrap: anywhere;\n}\n.kb-study summary {\n  cursor: pointer;\n  font-weight: 600;\n}\n.kb-study fieldset,\n.kb-study section {\n  min-width: 0;\n  margin: 6px 0;\n  padding: 8px;\n  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);\n  border-radius: 6px;\n}\n.kb-study label {\n  display: block;\n  margin: 6px 0;\n}\n.kb-study input,\n.kb-study textarea,\n.kb-study button {\n  max-width: 100%;\n  margin: 3px;\n  font: inherit;\n  box-sizing: border-box;\n}\n.kb-study textarea {\n  width: 98%;\n  min-height: 65px;\n}\n.kb-study pre {\n  white-space: pre-wrap;\n  overflow: auto;\n  max-height: 320px;\n  font: inherit;\n}\n.kb-study img {\n  max-width: 100%;\n  height: auto;\n}\n\n/* plugins/dsh-engine/knowledge/client/source-manager.css */\n[data-kb-sources] summary {\n  cursor: pointer;\n  font-weight: 600;\n}\n[data-kb-sources] button,\n[data-kb-sources] input,\n[data-kb-sources] select {\n  font: inherit;\n  max-width: 100%;\n  margin: 3px;\n  box-sizing: border-box;\n}\n[data-kb-sources] fieldset {\n  border: 1px solid color-mix(in srgb, currentColor 20%, transparent);\n  border-radius: 6px;\n}\n[data-kb-sources] blockquote {\n  margin: 8px 0;\n  padding-inline-start: 10px;\n  border-inline-start: 3px solid currentColor;\n}\n";document.head.appendChild(style);return()=>style.remove()},undefined,'application');return __apply?.call(this,ctx)};return __plugin;}});
