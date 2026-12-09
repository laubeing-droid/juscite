window.__ModuleLoader__.load({id:"@juscite/dsh-butler/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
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

// plugins/dsh-engine/butler/client/butler-client-source.js
var butler_client_source_exports = {};
__export(butler_client_source_exports, {
  default: () => butler_client_source_default
});
module.exports = __toCommonJS(butler_client_source_exports);
var import_react = __toESM(require("react"), 1);
var h = import_react.default.createElement;
var { useState, useEffect, useRef, useId, useSyncExternalStore } = import_react.default;
var API = "/v1/dsh/plugin-api/api/juscite-butler/notifications";
var labels = { todo: "\u5F85\u529E", deadline: "\u671F\u9650", hearing: "\u5F00\u5EAD", intake: "\u6750\u6599", lead: "\u6848\u6E90", advance: "\u57AB\u4ED8\u6B3E", mail: "\u90AE\u4EF6" };
var symbols = { todo: "\u5F85", deadline: "\u671F", hearing: "\u5EAD", intake: "\u6750", lead: "\u6E90", advance: "\u57AB", mail: "\u90AE" };
async function api(path = "", body) {
  const response = await window.dsGui.runtimeRequest(API + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  let value;
  try {
    value = JSON.parse(response.body || "{}");
  } catch {
    throw new Error("\u672A\u6536\u5230\u53EF\u8BFB\u53D6\u7684\u63D0\u9192\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5");
  }
  if (!response.ok) throw new Error(response.status === 401 ? "\u8BF7\u5148\u5728\u8D26\u6237\u4E0E\u5B89\u5168\u767B\u5F55\uFF0C\u7136\u540E\u5237\u65B0\u63D0\u9192" : typeof value.error === "string" ? value.error : value.message || "\u63D0\u9192\u6682\u65F6\u65E0\u6CD5\u66F4\u65B0\uFF0C\u8BF7\u91CD\u8BD5");
  return value;
}
var model = { summary: null, error: "", revision: 0, refreshing: false };
var pending = null;
var timer = null;
var listeners = /* @__PURE__ */ new Set();
var publish = (patch) => {
  model = { ...model, ...patch };
  for (const listener of listeners) listener();
};
async function refresh() {
  if (pending) return pending;
  publish({ refreshing: true });
  pending = api("/refresh", {}).then((summary) => {
    publish({ summary, error: "", revision: model.revision + 1 });
    return true;
  }, (error) => {
    publish({ error: error.message });
    return false;
  }).finally(() => {
    pending = null;
    publish({ refreshing: false });
  });
  return pending;
}
var stop = () => {
  if (timer !== null) clearInterval(timer);
  timer = null;
};
var subscribe = (listener) => {
  listeners.add(listener);
  if (listeners.size === 1) {
    void refresh();
    timer = setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh();
    }, 3e4);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) stop();
  };
};
async function markRead(body) {
  await api("/read", body);
  if (pending) await pending;
  await refresh();
}
var button = (text, onClick, extra = {}) => h("button", { type: "button", className: "juscite-notice-button", onClick, ...extra }, text);
function BellIcon() {
  return h(
    "svg",
    { width: 19, height: 19, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, "aria-hidden": true },
    h("path", { d: "M6 9a6 6 0 0 1 12 0v6l2 3H4l2-3V9Z" }),
    h("path", { d: "M9.5 21h5M12 1v2" })
  );
}
function SourceState({ sourceStatus = {} }) {
  const auth = [], unavailable = [], partial = [];
  for (const [kind, value] of Object.entries(sourceStatus)) {
    if (value.state === "authorization_required") auth.push(labels[kind]);
    else if (value.state !== "available") unavailable.push(labels[kind]);
    if (value.completeness === "PARTIAL") {
      const details = value.partial || {}, missing = [];
      if (details.missing_due_on) missing.push(`${details.missing_due_on} \u7B14\u672A\u7EA6\u5B9A\u56DE\u6536\u65E5`);
      if (details.missing_paid_on) missing.push(`${details.missing_paid_on} \u7B14\u672A\u767B\u8BB0\u4ED8\u6B3E\u65E5`);
      partial.push(`${labels[kind]}\uFF1A${missing.join("\u3001") || "\u90E8\u5206\u8D44\u6599\u5C1A\u4E0D\u5B8C\u6574"}\uFF0C\u4EC5\u5217\u65E5\u671F\u660E\u786E\u7684\u9879\u76EE\u3002`);
    }
  }
  if (!auth.length && !unavailable.length && !partial.length) return null;
  return h(
    "div",
    { className: "juscite-notice-sources", role: "status" },
    auth.length ? h("p", null, `\u767B\u5F55\u540E\u53EF\u5237\u65B0${auth.join("\u3001")}\u3002`) : null,
    unavailable.length ? h("p", null, `${unavailable.join("\u3001")}\u6682\u4E0D\u53EF\u7528\uFF1B\u5DF2\u6709\u63D0\u9192\u4FDD\u7559\uFF0C\u8BF7\u5728\u6765\u6E90\u5C31\u7EEA\u540E\u5237\u65B0\u3002`) : null,
    partial.map((text) => h("p", { key: text }, text))
  );
}
function noticeBody(item, expanded, onToggle) {
  const lines = String(item.detail || "").split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length <= 1) return [h("p", null, [item.detail, item.target.caseId ? "\u5173\u8054\u6848\u4EF6" : "", "\u8BF7\u53CA\u65F6\u529E\u7406"].filter(Boolean).join(" \xB7 "))];
  const parts = (expanded ? lines : lines.slice(0, 3)).map((line, index) => h("p", { key: index }, line));
  if (!expanded && lines.length > 3) parts.push(h("p", { key: "more" }, `\u53E6\u6709 ${lines.length - 3} \u6761`));
  parts.push(h("p", { key: "meta" }, [item.target.caseId ? "\u5173\u8054\u6848\u4EF6" : "", "\u8BF7\u53CA\u65F6\u529E\u7406"].filter(Boolean).join(" \xB7 ")));
  if (lines.length > 3) parts.push(button(expanded ? "\u6536\u8D77\u9010\u4EF6" : `\u5C55\u5F00\u9010\u4EF6\uFF08\u5171 ${lines.length} \u6761\uFF09`, onToggle, { "aria-expanded": !!expanded }));
  return parts;
}
function Notifications({ page = false, onNavigateApplication }) {
  const state = useSyncExternalStore(subscribe, () => model);
  const [open, setOpen] = useState(page), [kind, setKind] = useState(""), [unreadOnly, setUnreadOnly] = useState(false);
  const [number, setNumber] = useState(1), [listing, setListing] = useState(null), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [expanded, setExpanded] = useState({}), [delivered, setDelivered] = useState([]);
  const seenIntakeIds = useRef(null);
  const dialog = useRef(null), trigger = useRef(null), filters = useRef(null), identity = useId().replaceAll(":", "");
  const summary = state.summary, unread = summary?.unread ?? 0, counts = summary?.counts ?? {};
  const pages = Math.max(1, Math.ceil((listing?.total ?? 0) / 20));
  const reading = loading || open && listing === null && !error;
  useEffect(() => {
    if (open && !dialog.current.open) dialog.current.showModal();
    else if (!open && dialog.current.open) dialog.current.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    setListing(null);
    setError("");
    const query = new URLSearchParams({ page: String(number), pageSize: "20", ...kind ? { kind } : {}, ...unreadOnly ? { unread: "1" } : {} });
    api("?" + query).then((value) => {
      if (!current) return;
      const finalPage = Math.max(1, Math.ceil(value.total / 20));
      if (number > finalPage) setNumber(finalPage);
      else {
        const nextTitles = new Map((value.items || []).filter((item) => item.kind === "intake").map((item) => [item.id, item.title]));
        const previous = seenIntakeIds.current;
        const viewKey = `${number}|${kind}|${unreadOnly ? "u" : "a"}`;
        if (previous && previous.key === viewKey) {
          const deliveredNow = [];
          for (const [id, title] of previous.titles) if (!nextTitles.has(id)) deliveredNow.push(title);
          if (deliveredNow.length) setDelivered(deliveredNow);
        }
        seenIntakeIds.current = { key: viewKey, titles: nextTitles };
        setListing(value);
      }
    }, (failure) => {
      if (current) setError(failure.message);
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [open, kind, unreadOnly, number, state.revision]);
  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  const navigate = (item) => run(async () => {
    if (typeof onNavigateApplication !== "function" || await onNavigateApplication(item.route, item.target) === false) {
      throw new Error("\u6765\u6E90\u9875\u9762\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u4FDD\u7559\u63D0\u9192\u5E76\u7A0D\u540E\u91CD\u8BD5");
    }
    setOpen(false);
    await markRead({ ids: [item.id] });
  });
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const setFilter = (selected) => {
    if (selected !== kind || number !== 1) {
      setLoading(true);
      setListing(null);
      setKind(selected);
      setNumber(1);
    }
  };
  const setPage = (selected) => {
    if (selected !== number) {
      setLoading(true);
      setListing(null);
      setNumber(selected);
    }
  };
  const tabs = ["", ...Object.keys(labels)];
  const heading = state.error ? `\u6D88\u606F\u4E0E\u63D0\u9192 \xB7 \u66F4\u65B0\u5931\u8D25${summary ? `\uFF0C\u4E0A\u6B21 ${unread} \u6761\u672A\u8BFB` : ""}` : summary ? `\u6D88\u606F\u4E0E\u63D0\u9192 \xB7 ${unread} \u6761\u672A\u8BFB` : "\u6D88\u606F\u4E0E\u63D0\u9192 \xB7 \u6B63\u5728\u8BFB\u53D6";
  return h(
    import_react.default.Fragment,
    null,
    page ? h(
      "section",
      { className: "juscite-notice-entry", "aria-label": "\u63D0\u9192\u4E2D\u5FC3" },
      h("h1", null, "\u63D0\u9192\u4E2D\u5FC3"),
      h("p", null, "\u96C6\u4E2D\u67E5\u770B\u5F85\u529E\u3001\u671F\u9650\u3001\u5F00\u5EAD\u3001\u6750\u6599\u3001\u6848\u6E90\u3001\u57AB\u4ED8\u6B3E\u4E0E\u90AE\u4EF6\u63D0\u9192\u3002"),
      button("\u6253\u5F00\u6D88\u606F\u4E0E\u63D0\u9192", () => setOpen(true))
    ) : null,
    !page ? button(
      h(import_react.default.Fragment, null, h(BellIcon), unread > 0 ? h("span", { className: "juscite-notice-badge", "aria-hidden": true }, unread > 99 ? "99+" : String(unread)) : null),
      () => setOpen(true),
      { ref: trigger, className: "juscite-notice-bell", title: heading, "aria-label": heading, "aria-haspopup": "dialog", "aria-expanded": open }
    ) : null,
    h(
      "dialog",
      {
        ref: dialog,
        className: "juscite-notice-dialog",
        "aria-labelledby": identity + "-title",
        onCancel: (event) => {
          event.preventDefault();
          close();
        },
        onClose: () => setOpen(false),
        onClick: (event) => {
          if (event.target === dialog.current) close();
        }
      },
      h(
        "div",
        { className: "juscite-notice-panel" },
        h(
          "header",
          { className: "juscite-notice-header" },
          h(
            "div",
            null,
            h("h2", { id: identity + "-title" }, "\u6D88\u606F\u4E0E\u63D0\u9192"),
            h("p", null, summary ? `${unread} \u6761\u672A\u8BFB\uFF0C\u663E\u793A\u903E\u671F\u4E0E\u672A\u6765\u4E03\u5929\u4E8B\u9879` : "\u6B63\u5728\u8BFB\u53D6\u63D0\u9192")
          ),
          button("\xD7", close, { "aria-label": "\u5173\u95ED\u6D88\u606F\u4E0E\u63D0\u9192", autoFocus: true })
        ),
        h("div", { className: "juscite-notice-tabs", ref: filters, role: "tablist", "aria-label": "\u901A\u77E5\u5206\u7C7B", onKeyDown: (event) => {
          const index = tabs.indexOf(kind);
          const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
          if (next >= 0) {
            event.preventDefault();
            setFilter(tabs[next]);
            filters.current.querySelectorAll("[role=tab]")[next].focus();
          }
        } }, tabs.map((value) => {
          const count = value ? counts[value] || 0 : unread;
          return button(h(import_react.default.Fragment, null, value ? labels[value] : "\u5168\u90E8", h("span", { className: "juscite-notice-tab-count" }, count)), () => setFilter(value), {
            key: value,
            role: "tab",
            id: identity + "-tab-" + (value || "all"),
            "aria-selected": kind === value,
            "aria-controls": identity + "-list",
            tabIndex: kind === value ? 0 : -1,
            className: "juscite-notice-tab" + (kind === value ? " is-selected" : "")
          });
        })),
        h(
          "div",
          { className: "juscite-notice-tools" },
          h("label", null, h("input", { type: "checkbox", checked: unreadOnly, onChange: (event) => {
            setLoading(true);
            setListing(null);
            setUnreadOnly(event.target.checked);
            setNumber(1);
          } }), "\u53EA\u770B\u672A\u8BFB"),
          h("span", { className: "juscite-notice-tool-spacer" }),
          button("\u5168\u90E8\u5DF2\u8BFB", () => run(() => markRead({ all_active: true })), { disabled: busy || !unread }),
          button(state.refreshing ? "\u5237\u65B0\u4E2D\u2026" : "\u5237\u65B0", () => {
            void refresh();
          }, { disabled: state.refreshing })
        ),
        h(SourceState, { sourceStatus: summary?.sourceStatus }),
        delivered.length ? h("p", { role: "status", className: "juscite-notice-sources" }, `\u5DF2\u6295\u9012\uFF08\u6765\u6E90\u5DF2\u9886\u53D6\uFF0C\u4E0D\u7B97\u5DF2\u8BFB\uFF09\uFF1A${delivered.join("\u3001")}`) : null,
        error || state.error ? h("p", { role: "alert", className: "juscite-notice-error" }, error || state.error) : null,
        h(
          "div",
          { id: identity + "-list", role: "tabpanel", "aria-labelledby": identity + "-tab-" + (kind || "all"), className: "juscite-notice-list", "aria-busy": reading || busy },
          reading ? h("p", { className: "juscite-notice-empty", role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u63D0\u9192\u2026") : listing?.items.length ? listing.items.map((item) => h(
            "article",
            { key: item.id, className: "juscite-notice-row", "data-notification-id": item.id },
            h("span", { className: "juscite-notice-kind", "aria-hidden": true }, symbols[item.kind]),
            h(
              "div",
              { className: "juscite-notice-content" },
              h("h3", null, item.title),
              ...noticeBody(item, expanded[item.id], () => setExpanded((current) => ({ ...current, [item.id]: !current[item.id] }))),
              h("span", { className: "juscite-notice-state" }, item.read_at === null ? h("i", { className: "juscite-notice-unread-dot", "aria-hidden": true }) : null, `${labels[item.kind]} \xB7 ${item.read_at === null ? "\u5F85\u67E5\u770B" : "\u5DF2\u67E5\u770B"}`)
            ),
            h(
              "div",
              { className: "juscite-notice-row-actions" },
              button("\u67E5\u770B", () => navigate(item), { disabled: busy, "aria-label": `\u67E5\u770B${item.title}` }),
              button(item.read_at === null ? "\u6807\u4E3A\u5DF2\u8BFB" : "\u5DF2\u8BFB", () => run(() => markRead({ ids: [item.id] })), { disabled: busy || item.read_at !== null, "aria-label": `\u6807\u4E3A\u5DF2\u8BFB\uFF1A${item.title}` })
            )
          )) : !error ? h("p", { className: "juscite-notice-empty" }, "\u5DF2\u8FDE\u63A5\u7684\u6765\u6E90\u4E2D\uFF0C\u5F53\u524D\u6CA1\u6709\u7B26\u5408\u7B5B\u9009\u6761\u4EF6\u7684\u63D0\u9192\u3002") : null
        ),
        h("p", { className: "juscite-notice-explanation" }, "\u6807\u8BB0\u5DF2\u8BFB\u53EA\u8868\u793A\u67E5\u770B\u4E86\u63D0\u9192\u3002\u5F85\u529E\u5B8C\u6210\u3001\u6750\u6599\u5F52\u6863\u548C\u90AE\u4EF6\u5DF2\u8BFB\u8BF7\u5230\u6765\u6E90\u9875\u9762\u529E\u7406\u3002\u672C\u5217\u8868\u663E\u793A\u903E\u671F\u548C\u672A\u6765\u4E03\u5929\u7684\u4E8B\u9879\u3002"),
        h(
          "footer",
          { className: "juscite-notice-footer" },
          h("span", null, reading ? "\u6B63\u5728\u8BFB\u53D6\u672C\u9875\u2026" : `\u5171 ${listing?.total ?? 0} \u6761 \xB7 \u7B2C ${number} / ${pages} \u9875`),
          h("div", null, button("\u4E0A\u4E00\u9875", () => setPage(number - 1), { disabled: reading || number <= 1 }), button("\u4E0B\u4E00\u9875", () => setPage(number + 1), { disabled: reading || number >= pages }))
        )
      )
    )
  );
}
async function taskRequest(path, body, external = false) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
    external ? path : "/v1/dsh/plugin-api/api/juscite-butler/tasks" + path,
    body === void 0 ? "GET" : "POST",
    body === void 0 ? void 0 : JSON.stringify(body)
  );
  let value;
  try {
    value = JSON.parse(response.body || "{}");
  } catch {
    throw new Error("\u670D\u52A1\u54CD\u5E94\u6682\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5");
  }
  if (!response.ok) throw new Error(response.status === 401 ? "\u8BF7\u5148\u767B\u5F55\u8D26\u6237\u4E0E\u5B89\u5168\uFF0C\u7136\u540E\u91CD\u8BD5" : value.message || (typeof value.error === "string" ? value.error : value.error?.message) || "\u5F85\u529E\u64CD\u4F5C\u672A\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5");
  return value;
}
var priorityNames = { high: "\u9AD8", normal: "\u666E\u901A", low: "\u4F4E" };
var taskStates = { queued: "\u5F85\u529E", done: "\u5DF2\u5B8C\u6210", cancelled: "\u5DF2\u53D6\u6D88" };
function TasksPage({ navigationTarget, onNavigateApplication } = {}) {
  const [data, setData] = useState(null), [cases, setCases] = useState([]), [caseError, setCaseError] = useState("");
  const [status, setStatus] = useState("queued"), [priority, setPriority] = useState(""), [due, setDue] = useState(""), [query, setQuery] = useState("");
  const [caseId, setCaseId] = useState(navigationTarget?.caseId || ""), [page, setPage] = useState(1), [sort, setSort] = useState("due");
  const [form, setForm] = useState(null), [selected, setSelected] = useState(null), [deleting, setDeleting] = useState(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const sequence = useRef(0), formHeading = useId();
  async function load() {
    const current = ++sequence.current;
    setLoading(true);
    try {
      const value = await taskRequest("/board?" + new URLSearchParams({ status, priority, due, q: query, caseId, page, pageSize: 20, sort }));
      if (sequence.current === current) {
        setData(value);
        setError("");
      }
    } catch (failure) {
      if (sequence.current === current) setError(failure.message);
    } finally {
      if (sequence.current === current) setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    const timer2 = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, 3e4);
    return () => {
      clearInterval(timer2);
      sequence.current++;
    };
  }, [status, priority, due, query, caseId, page, sort]);
  useEffect(() => {
    let active = true;
    taskRequest("/v1/dsh/plugin-api/api/juscite-cases/workbench/cases", void 0, true).then((value) => {
      if (active) setCases(value.cases || []);
    }, (failure) => {
      if (active) setCaseError(failure.message);
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    if (navigationTarget?.sourceId) {
      const target = navigationTarget;
      taskRequest("/item?" + new URLSearchParams({ id: target.sourceId, ...target.caseId ? { caseId: target.caseId } : {} })).then((value) => {
        if (active) {
          setSelected(value.task);
          if (status !== "all" || caseId !== (target.caseId || "") || page !== 1) {
            setData(null);
            setLoading(true);
          }
          ;
          setStatus("all");
          setCaseId(target.caseId || "");
          setPage(1);
        }
      }, (failure) => {
        if (active) setError(failure.message);
      });
    } else if (navigationTarget?.caseId) {
      if (caseId !== navigationTarget.caseId || page !== 1) {
        setData(null);
        setLoading(true);
      }
      ;
      setCaseId(navigationTarget.caseId);
      setPage(1);
    }
    return () => {
      active = false;
    };
  }, [navigationTarget?.sourceId, navigationTarget?.caseId]);
  const caseName = (id) => cases.find((row) => row.id === id)?.title || (id ? "\u5173\u8054\u6848\u4EF6 \xB7 " + id.slice(-6) : "\u672A\u5173\u8054\u6848\u4EF6");
  const edit = (task) => {
    setForm(task ? { ...task, due: task.due || "", caseId: task.caseId || "" } : { title: "", due: "", caseId, priority: "normal" });
    setError("");
    setNotice("");
  };
  const sourceName = (task) => !task.origin ? "\u624B\u52A8" : task.origin.kind === "lead-action" ? "\u59D4\u6258\u6D3E\u751F" : "\u8282\u70B9\u6D3E\u751F";
  async function run(action, message) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setForm(null);
      setDeleting(null);
      await load();
      setNotice(message);
      void refresh();
      if (selected) {
        try {
          setSelected((await taskRequest("/item?id=" + encodeURIComponent(selected.id))).task);
        } catch {
          setSelected(null);
        }
      }
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  const change = (task, action) => run(() => taskRequest("/" + action, { id: task.id }), action === "complete" ? "\u5F85\u529E\u5DF2\u5B8C\u6210\uFF0C\u63D0\u9192\u5DF2\u540C\u6B65" : action === "restore" ? "\u5F85\u529E\u5DF2\u6062\u590D" : "\u5F85\u529E\u5DF2\u53D6\u6D88");
  const navigate = (task) => {
    const source = task.origin;
    const id = source?.kind === "lead-action" ? "case-leads" : "juscite-cases-workbench";
    if (!onNavigateApplication || onNavigateApplication(id, { ...source ? { sourceId: source.id } : {}, ...task.caseId ? { caseId: task.caseId } : {} }) === false) setError("\u6765\u6E90\u5165\u53E3\u6682\u672A\u5C31\u7EEA\uFF0C\u5DF2\u4FDD\u5B58\u7684\u5F85\u529E\u4E0D\u53D8\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
  };
  const rowActions = (task) => h(
    "div",
    { className: "juscite-task-actions" },
    task.status === "queued" ? button("\u5B8C\u6210", () => change(task, "complete"), { disabled: busy }) : button("\u6062\u590D", () => change(task, "restore"), { disabled: busy }),
    button("\u7F16\u8F91", () => edit(task), { disabled: busy }),
    (task.origin || task.caseId) && button(task.origin ? "\u67E5\u770B\u6765\u6E90" : "\u5173\u8054\u6848\u4EF6", () => navigate(task), { disabled: busy }),
    task.status === "queued" && button("\u53D6\u6D88\u5F85\u529E", () => change(task, "cancel"), { disabled: busy }),
    button("\u5220\u9664", () => setDeleting(task), { disabled: busy })
  );
  const pick = (setter, value, previous) => {
    if (value === previous && page === 1) return;
    setData(null);
    setLoading(true);
    setter(value);
    setPage(1);
    setSelected(null);
  };
  const turnPage = (value) => {
    setData(null);
    setLoading(true);
    setPage(value);
  };
  const pages = Math.max(1, Math.ceil((data?.total || 0) / 20)), counts = data?.counts || {};
  return h(
    "section",
    { className: "juscite-tasks-page", "aria-label": "\u5F85\u529E\u4E8B\u9879" },
    h(
      "header",
      { className: "juscite-task-heading" },
      h("div", null, h("h1", null, "\u5F85\u529E\u4E8B\u9879"), h("p", null, data ? `${counts.queued || 0} \u9879\u5F85\u529E \xB7 ${counts.overdue || 0} \u9879\u903E\u671F \xB7 ${counts.today || 0} \u9879\u4ECA\u5929\u5230\u671F` : loading ? "\u6B63\u5728\u8BFB\u53D6\u5F85\u529E\u6C47\u603B\u2026" : "\u5F85\u529E\u6C47\u603B\u6682\u4E0D\u53EF\u7528")),
      button("\u65B0\u589E\u5F85\u529E", () => edit(), { className: "juscite-notice-button juscite-task-primary", disabled: busy })
    ),
    notice && h("p", { role: "status", className: "juscite-task-notice" }, notice),
    error && h("p", { role: "alert", className: "juscite-task-error" }, error),
    caseError && h("p", { className: "juscite-task-hint" }, "\u6848\u4EF6\u9009\u62E9\u6682\u4E0D\u53EF\u7528\uFF1A" + caseError + "\uFF1B\u4ECD\u53EF\u767B\u8BB0\u672A\u5173\u8054\u5F85\u529E\u3002"),
    form && h(
      "form",
      { className: "juscite-task-editor", "aria-labelledby": formHeading, onKeyDown: (event) => {
        if (event.key === "Escape" && !busy) setForm(null);
      }, onSubmit: (event) => {
        event.preventDefault();
        void run(() => taskRequest(form.id ? "/update" : "", { ...form.id ? { id: form.id } : {}, title: form.title, due: form.due || null, caseId: form.caseId || "", priority: form.priority }), form.id ? "\u5F85\u529E\u5DF2\u4FDD\u5B58" : "\u5F85\u529E\u5DF2\u65B0\u589E");
      } },
      h("h2", { id: formHeading }, form.id ? "\u7F16\u8F91\u5F85\u529E" : "\u65B0\u589E\u5F85\u529E"),
      h(
        "div",
        { className: "juscite-task-form-grid" },
        h("label", { className: "juscite-task-wide" }, "\u5F85\u529E\u6807\u9898", h("input", { required: true, autoFocus: true, value: form.title, onChange: (event) => setForm({ ...form, title: event.target.value }) })),
        h("label", null, "\u5230\u671F\u65E5\uFF08\u53EF\u7559\u7A7A\uFF09", h("input", { type: "date", value: form.due, onChange: (event) => setForm({ ...form, due: event.target.value }) })),
        h("label", null, "\u4F18\u5148\u7EA7", h("select", { "aria-label": "\u4F18\u5148\u7EA7", value: form.priority, onChange: (event) => setForm({ ...form, priority: event.target.value }) }, Object.entries(priorityNames).map(([value, label]) => h("option", { key: value, value }, label)))),
        h("label", { className: "juscite-task-wide" }, "\u5173\u8054\u6848\u4EF6", h("select", { "aria-label": "\u5173\u8054\u6848\u4EF6", value: form.caseId, disabled: !!form.origin, onChange: (event) => setForm({ ...form, caseId: event.target.value }) }, h("option", { value: "" }, "\u672A\u5173\u8054\u6848\u4EF6"), cases.map((row) => h("option", { key: row.id, value: row.id }, [row.title, row.caseNo].filter(Boolean).join(" \xB7 ")))))
      ),
      h("p", { className: "juscite-task-hint" }, form.origin ? "\u6765\u6E90\u6848\u4EF6\u4FDD\u6301\u5173\u8054\uFF1B\u6807\u9898\u3001\u4F18\u5148\u7EA7\u548C\u65E5\u671F\u53EF\u4EBA\u5DE5\u8C03\u6574\u3002\u6765\u6E90\u91CD\u8BD5\u4E0D\u4F1A\u8986\u76D6\u8FD9\u4E9B\u8C03\u6574\u3002" : "\u65E5\u671F\u7531\u4F60\u767B\u8BB0\uFF1B\u672A\u6307\u5B9A\u65F6\u4FDD\u6301\u4E3A\u7A7A\uFF0C\u4E0D\u81EA\u52A8\u63A8\u7B97\u671F\u9650\u3002"),
      h("div", { className: "juscite-task-actions" }, h("button", { type: "submit", disabled: busy, className: "juscite-notice-button juscite-task-primary" }, busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u5F85\u529E"), button("\u53D6\u6D88\u7F16\u8F91", () => setForm(null), { disabled: busy }))
    ),
    deleting && h(
      "section",
      { className: "juscite-task-confirm", role: "alertdialog", "aria-label": "\u5220\u9664\u5F85\u529E\u786E\u8BA4" },
      h("h2", null, "\u5220\u9664\u201C" + deleting.title + "\u201D\uFF1F"),
      h("p", null, deleting.origin ? "\u6B64\u6D3E\u751F\u5F85\u529E\u4F1A\u4FDD\u7559\u6765\u6E90\u8BB0\u5F55\u5E76\u53D6\u6D88\uFF0C\u6765\u6E90\u91CD\u8BD5\u4E0D\u4F1A\u91CD\u65B0\u751F\u6210\u3002" : "\u5220\u9664\u540E\u5C06\u4ECE\u5F85\u529E\u5217\u8868\u79FB\u9664\u3002"),
      h("div", { className: "juscite-task-actions" }, button("\u786E\u8BA4\u5220\u9664", () => run(() => taskRequest("/delete", { id: deleting.id }), "\u5F85\u529E\u5DF2\u5220\u9664"), { disabled: busy }), button("\u4FDD\u7559\u5F85\u529E", () => setDeleting(null), { disabled: busy }))
    ),
    selected && h(
      "article",
      { className: "juscite-task-detail", "aria-label": "\u5F85\u529E\u8BE6\u60C5" },
      h("div", { className: "juscite-task-heading" }, h("h2", null, selected.title), button("\u6536\u8D77\u8BE6\u60C5", () => setSelected(null))),
      h("p", null, `${sourceName(selected)} \xB7 ${caseName(selected.caseId)} \xB7 ${taskStates[selected.status]} \xB7 ${selected.due || "\u672A\u5B9A\u65E5\u671F"}`),
      rowActions(selected)
    ),
    h("div", { className: "juscite-task-tabs", role: "group", "aria-label": "\u5F85\u529E\u72B6\u6001\u7B5B\u9009" }, [["queued", "\u5F85\u529E"], ["done", "\u5DF2\u5B8C\u6210"], ["cancelled", "\u5DF2\u53D6\u6D88"], ["all", "\u5168\u90E8"]].map(([value, label]) => button(label + " " + (!data ? "\u2014" : value === "all" ? (counts.queued || 0) + (counts.done || 0) + (counts.cancelled || 0) : counts[value] || 0), () => pick(setStatus, value, status), { key: value, "aria-pressed": status === value }))),
    h(
      "div",
      { className: "juscite-task-filters" },
      h("label", null, "\u641C\u7D22\u5F85\u529E", h("input", { value: query, placeholder: "\u6807\u9898\u6216\u4EFB\u52A1\u6807\u8BC6", onChange: (event) => pick(setQuery, event.target.value, query) })),
      h("label", null, "\u6848\u4EF6\u7B5B\u9009", h("select", { "aria-label": "\u6848\u4EF6\u7B5B\u9009", value: caseId, onChange: (event) => pick(setCaseId, event.target.value, caseId) }, h("option", { value: "" }, "\u5168\u90E8\u6848\u4EF6"), cases.map((row) => h("option", { key: row.id, value: row.id }, row.title)))),
      h("label", null, "\u65E5\u671F\u7B5B\u9009", h("select", { "aria-label": "\u65E5\u671F\u7B5B\u9009", value: due, onChange: (event) => pick(setDue, event.target.value, due) }, [["", "\u5168\u90E8\u65E5\u671F"], ["overdue", "\u5DF2\u903E\u671F"], ["today", "\u4ECA\u5929\u5230\u671F"], ["upcoming", "\u672A\u6765\u5230\u671F"], ["undated", "\u672A\u5B9A\u65E5\u671F"]].map(([value, label]) => h("option", { key: value, value }, label)))),
      h("label", null, "\u4F18\u5148\u7EA7\u7B5B\u9009", h("select", { "aria-label": "\u4F18\u5148\u7EA7\u7B5B\u9009", value: priority, onChange: (event) => pick(setPriority, event.target.value, priority) }, h("option", { value: "" }, "\u5168\u90E8\u4F18\u5148\u7EA7"), Object.entries(priorityNames).map(([value, label]) => h("option", { key: value, value }, label)))),
      h("label", null, "\u6392\u5E8F", h("select", { "aria-label": "\u6392\u5E8F", value: sort, onChange: (event) => pick(setSort, event.target.value, sort) }, [["due", "\u5230\u671F\u65E5"], ["priority", "\u4F18\u5148\u7EA7"], ["updatedAt", "\u6700\u8FD1\u66F4\u65B0"]].map(([value, label]) => h("option", { key: value, value }, label)))),
      button("\u5237\u65B0", () => {
        void load();
      }, { disabled: loading || busy })
    ),
    h("div", { className: "juscite-task-table-wrap", "aria-busy": loading || busy }, loading ? h("p", { className: "juscite-task-empty", role: "status" }, "\u6B63\u5728\u8BFB\u53D6\u5F85\u529E\u2026") : data?.tasks.length ? h(
      "table",
      { className: "juscite-task-table" },
      h("thead", null, h("tr", null, ["\u5F85\u529E / \u6765\u6E90", "\u4F18\u5148\u7EA7", "\u5230\u671F / \u5269\u4F59", "\u5173\u8054\u6848\u4EF6", "\u72B6\u6001", "\u64CD\u4F5C"].map((label) => h("th", { key: label }, label)))),
      h("tbody", null, data.tasks.map((task) => h(
        "tr",
        { key: task.id, "data-task-id": task.id },
        h("td", { "data-label": "\u5F85\u529E / \u6765\u6E90" }, button(task.title, () => setSelected(task), { className: "juscite-task-title" }), h("small", null, sourceName(task))),
        h("td", { "data-label": "\u4F18\u5148\u7EA7" }, h("span", { className: task.priority === "high" ? "juscite-task-high" : "" }, priorityNames[task.priority])),
        h("td", { "data-label": "\u5230\u671F / \u5269\u4F59", className: task.remainingDays < 0 ? "juscite-task-error" : "" }, task.due || "\u672A\u5B9A\u65E5\u671F", h("small", null, task.remainingDays === null ? "\u2014" : task.remainingDays < 0 ? `\u903E\u671F ${-task.remainingDays} \u5929` : task.remainingDays === 0 ? "\u4ECA\u5929\u5230\u671F" : `\u5269\u4F59 ${task.remainingDays} \u5929`)),
        h("td", { "data-label": "\u5173\u8054\u6848\u4EF6" }, caseName(task.caseId)),
        h("td", { "data-label": "\u72B6\u6001" }, taskStates[task.status]),
        h("td", { "data-label": "\u64CD\u4F5C" }, rowActions(task))
      )))
    ) : h("p", { className: "juscite-task-empty" }, error ? "\u5217\u8868\u6682\u4E0D\u53EF\u8BFB\u53D6\uFF0C\u8BF7\u5237\u65B0\u91CD\u8BD5\u3002" : "\u5F53\u524D\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u5F85\u529E\uFF1B\u53EF\u65B0\u589E\u5F85\u529E\u6216\u8C03\u6574\u7B5B\u9009\u3002")),
    h("footer", { className: "juscite-task-footer" }, h("span", null, loading ? "\u6B63\u5728\u8BFB\u53D6\u672C\u9875\u2026" : data ? `\u5171 ${data.total} \u9879 \xB7 \u7B2C ${page} / ${pages} \u9875` : "\u672A\u80FD\u8BFB\u53D6\u5217\u8868"), h("div", { className: "juscite-task-actions" }, button("\u4E0A\u4E00\u9875", () => turnPage(page - 1), { disabled: loading || page <= 1 }), button("\u4E0B\u4E00\u9875", () => turnPage(page + 1), { disabled: loading || page >= pages })))
  );
}
var css = `
    .juscite-notice-button,.juscite-notice-tab,.juscite-notice-bell{font:inherit;color:var(--ds-text);border:1px solid var(--ds-border);background:var(--ds-surface-card);border-radius:6px;padding:6px 10px;cursor:pointer;min-height:32px}
    .juscite-notice-button:disabled{opacity:.5;cursor:default}.juscite-notice-button:hover:not(:disabled),.juscite-notice-tab:hover{background:var(--ds-surface-hover)}
    .juscite-notice-button:focus-visible,.juscite-notice-tab:focus-visible,.juscite-notice-bell:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}
    .juscite-notice-bell{position:relative;display:flex;align-items:center;justify-content:center;width:34px;height:34px;padding:6px;background:transparent;border-color:transparent}
    .juscite-notice-badge{position:absolute;right:-5px;top:-4px;border-radius:12px;background:var(--ds-danger);color:white;font-size:10px;line-height:16px;min-width:16px;padding:0 3px;font-variant-numeric:tabular-nums}
    .juscite-notice-dialog{position:fixed;inset:56px 16px auto auto;margin:0;padding:0;width:min(690px,calc(100vw - 24px));max-height:calc(100vh - 72px);border:1px solid var(--ds-border);border-radius:10px;background:var(--ds-surface-elevated);color:var(--ds-text);font:inherit;box-shadow:0 12px 36px rgb(0 0 0 / .16)}
    .juscite-notice-dialog::backdrop{background:rgb(0 0 0 / .16)}.juscite-notice-panel{display:flex;flex-direction:column;max-height:calc(100vh - 76px)}
    .juscite-notice-header{display:flex;justify-content:space-between;align-items:flex-start;padding:16px 18px 12px}.juscite-notice-header h2{font-size:18px;font-weight:600;margin:0}.juscite-notice-header p{margin:5px 0 0;font-size:12px;color:var(--ds-text-muted)}
    .juscite-notice-tabs{display:flex;gap:4px;flex-wrap:wrap;padding:0 14px 12px;border-bottom:1px solid var(--ds-border)}.juscite-notice-tab{display:flex;gap:5px;align-items:center;border-color:transparent;background:transparent;padding:5px 8px;font-size:13px}.juscite-notice-tab.is-selected{color:var(--ds-accent);background:var(--ds-accent-soft);font-weight:600}.juscite-notice-tab-count{font-size:11px;font-variant-numeric:tabular-nums;opacity:.8}
    .juscite-notice-tools{display:flex;gap:8px;align-items:center;padding:12px 18px}.juscite-notice-tools label{display:flex;align-items:center;gap:7px;font-size:13px}.juscite-notice-tool-spacer{flex:1}
    .juscite-notice-sources{padding:0 18px 8px;color:var(--ds-text-muted);font-size:12px}.juscite-notice-sources p{margin:3px 0;line-height:1.5}.juscite-notice-error{color:var(--ds-danger);margin:4px 18px 10px;font-size:13px}
    .juscite-notice-list{overflow:auto;min-height:160px;flex:1;border-top:1px solid var(--ds-border)}.juscite-notice-row{display:flex;gap:11px;align-items:flex-start;padding:13px 18px;border-bottom:1px solid var(--ds-border-muted)}
    .juscite-notice-kind{display:flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;border:1px solid var(--ds-border);border-radius:5px;color:var(--ds-text-muted);font-size:13px}.juscite-notice-content{flex:1;min-width:0}.juscite-notice-content h3{font-size:14px;line-height:1.5;font-weight:600;margin:0;overflow-wrap:anywhere}.juscite-notice-content p{font-size:12px;line-height:1.6;color:var(--ds-text-muted);margin:4px 0;overflow-wrap:anywhere}
    .juscite-notice-state{font-size:12px;color:var(--ds-text-muted);display:flex;align-items:center;gap:5px}.juscite-notice-unread-dot{display:inline-block;background:var(--ds-accent);width:6px;height:6px;border-radius:50%}.juscite-notice-row-actions{display:flex;gap:6px;flex:none}.juscite-notice-row-actions button{font-size:12px;padding:4px 8px}
    .juscite-notice-empty{padding:28px 18px;color:var(--ds-text-muted);font-size:13px;text-align:center}.juscite-notice-explanation{padding:11px 18px;margin:0;color:var(--ds-text-muted);font-size:12px;line-height:1.6;border-top:1px solid var(--ds-border)}.juscite-notice-footer{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:10px 18px 14px;font-size:12px;color:var(--ds-text-muted)}.juscite-notice-footer>div{display:flex;gap:6px}
    .juscite-notice-entry{padding:24px;max-width:740px;color:var(--ds-text)}.juscite-notice-entry h1{font-size:20px;margin:0 0 12px}.juscite-notice-entry p{color:var(--ds-text-muted);line-height:1.7}
    @media(max-width:540px){.juscite-notice-dialog{inset:12px 12px auto 12px;max-height:calc(100vh - 24px)}.juscite-notice-panel{max-height:calc(100vh - 28px)}.juscite-notice-row{flex-wrap:wrap;padding:12px}.juscite-notice-row-actions{margin-left:39px}.juscite-notice-content{flex-basis:calc(100% - 40px)}}
    .juscite-tasks-page{max-width:1240px;padding:24px;color:var(--ds-text)}.juscite-task-heading{display:flex;justify-content:space-between;align-items:center;gap:16px}.juscite-task-heading h1{font-size:22px;margin:0}.juscite-task-heading h2{font-size:16px;margin:0}.juscite-task-heading p,.juscite-task-hint{color:var(--ds-text-muted);font-size:12px;line-height:1.7}.juscite-task-primary{background:var(--ds-accent);border-color:var(--ds-accent);color:var(--ds-accent-foreground,#fff)}
    .juscite-task-actions,.juscite-task-tabs{display:flex;flex-wrap:wrap;gap:6px}.juscite-task-tabs{margin:18px 0 12px}.juscite-task-tabs [aria-pressed=true]{background:var(--ds-accent-soft);color:var(--ds-accent);border-color:var(--ds-accent)}.juscite-task-filters{display:flex;flex-wrap:wrap;align-items:end;gap:10px;margin:12px 0 18px}.juscite-task-filters label,.juscite-task-form-grid label{display:flex;flex-direction:column;gap:6px;font-size:12px;min-width:130px}.juscite-task-filters input,.juscite-task-filters select,.juscite-task-editor input,.juscite-task-editor select{font:inherit;padding:8px 10px;color:var(--ds-text);background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:6px;min-height:36px;max-width:100%}
    .juscite-task-editor,.juscite-task-detail,.juscite-task-confirm{padding:18px;margin:16px 0;background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:8px}.juscite-task-editor h2,.juscite-task-confirm h2{margin:0 0 14px;font-size:16px}.juscite-task-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:720px}.juscite-task-wide{grid-column:1/-1}.juscite-task-notice{color:var(--ds-accent);font-size:13px}.juscite-task-error{color:var(--ds-danger);font-size:13px}.juscite-task-high{color:var(--ds-danger);font-weight:600}
    .juscite-task-table-wrap{border:1px solid var(--ds-border);border-radius:8px;overflow:auto;background:var(--ds-surface-card)}.juscite-task-table{border-collapse:collapse;width:100%;font-size:13px;min-width:800px}.juscite-task-table th,.juscite-task-table td{padding:13px 12px;text-align:left;vertical-align:top;border-bottom:1px solid var(--ds-border-muted)}.juscite-task-table th{font-weight:500;color:var(--ds-text-muted);white-space:nowrap}.juscite-task-table tr:last-child td{border-bottom:0}.juscite-task-table small{display:block;margin-top:5px;color:var(--ds-text-muted);font-size:11px}.juscite-task-title{font:inherit;cursor:pointer;color:var(--ds-text);padding:0;background:none;border:0;text-align:left;max-width:300px;overflow-wrap:anywhere}.juscite-task-title:hover{text-decoration:underline}.juscite-task-table .juscite-task-actions{min-width:190px}.juscite-task-table .juscite-task-actions button{font-size:11px;padding:4px 7px;min-height:29px}.juscite-task-empty{text-align:center;padding:28px 16px;color:var(--ds-text-muted);font-size:13px}.juscite-task-footer{display:flex;justify-content:space-between;gap:12px;align-items:center;font-size:12px;color:var(--ds-text-muted);padding:14px 0}
    .juscite-tasks-page input:focus-visible,.juscite-tasks-page select:focus-visible,.juscite-task-title:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}@media(max-width:640px){.juscite-tasks-page{padding:16px}.juscite-task-heading{align-items:flex-start}.juscite-task-filters{display:grid;grid-template-columns:1fr 1fr}.juscite-task-filters label{min-width:0}.juscite-task-table{min-width:0}.juscite-task-table thead{display:none}.juscite-task-table tr{display:block;padding:10px 12px;border-bottom:1px solid var(--ds-border)}.juscite-task-table td{display:block;border:0;padding:5px 0}.juscite-task-table td:before{content:attr(data-label);display:inline-block;min-width:85px;color:var(--ds-text-muted);font-size:11px}.juscite-task-table small{display:inline-block;margin:0 0 0 8px}.juscite-task-table .juscite-task-actions{margin-top:6px;min-width:0}.juscite-task-form-grid{grid-template-columns:1fr}.juscite-task-wide{grid-column:auto}.juscite-task-heading h1{font-size:20px}}
  `;
var butler_client_source_default = { name: "juscite-butler-client", inject: ["slots"], apply(ctx) {
  ctx.effect(() => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    const changed = () => {
      void refresh();
    };
    window.addEventListener("juscite-business-facts-changed", changed);
    return () => {
      window.removeEventListener("juscite-business-facts-changed", changed);
      style.remove();
      stop();
    };
  }, void 0, "application");
  ctx.slots.register({ name: "application.toolbar", id: "butler-notification-bell", scope: "application", order: 10 }, (props) => h(Notifications, props));
  ctx.slots.register({ name: "sidebar.pages", key: "butler-notifications", id: "butler-notifications", scope: "application", category: "proactive", label: "\u63D0\u9192\u4E2D\u5FC3", order: 10 }, (props) => h(Notifications, { ...props, page: true }));
  ctx.slots.register({ name: "sidebar.pages", key: "butler-tasks", id: "butler-tasks", scope: "application", category: "cases", label: "\u5F85\u529E\u4E8B\u9879", order: 30 }, (props) => h(TasksPage, props));
} };

const __plugin=module.exports.default??module.exports;return __plugin;}});
