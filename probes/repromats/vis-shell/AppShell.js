const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./Workbench-D3nPo2ps.js","./index-BefzolHz.js","./index-DQlJL797.css","./AstryxButton-DO9t0e7K.js","./use-thread-usage-s-7Tv2Z3.js","./sparkles-Cha9UahQ.js","./SettingsView-DnppAe1o.js","./mcp-server-policy-DeA9PGxm.js","./bot-BfXtpdF0.js","./settings-model-list-picker-BLbxlgjy.js","./AstryxToggle-BSLD6E7Y.js","./AstryxTextarea-yZjOk7BZ.js","./InitialSetupDialog-esNUJgyZ.js"])))=>i.map(i=>d[i]);
import { r as reactExports, b as getDefaults, d as getI18n, R as React, i as instance, j as jsxRuntimeExports, _ as __vitePreload } from "./index-BefzolHz.js";
const warn = (i18n, code, msg, rest) => {
  const args = [msg, {
    code,
    ...rest || {}
  }];
  if (i18n?.services?.logger?.forward) {
    return i18n.services.logger.forward(args, "warn", "react-i18next::", true);
  }
  if (isString(args[0])) args[0] = `react-i18next:: ${args[0]}`;
  if (i18n?.services?.logger?.warn) {
    i18n.services.logger.warn(...args);
  } else if (console?.warn) {
    console.warn(...args);
  }
};
const alreadyWarned = {};
const warnOnce = (i18n, code, msg, rest) => {
  if (isString(msg) && alreadyWarned[msg]) return;
  if (isString(msg)) alreadyWarned[msg] = /* @__PURE__ */ new Date();
  warn(i18n, code, msg, rest);
};
const loadedClb = (i18n, cb) => () => {
  if (i18n.isInitialized) {
    cb();
  } else {
    const initialized = () => {
      setTimeout(() => {
        i18n.off("initialized", initialized);
      }, 0);
      cb();
    };
    i18n.on("initialized", initialized);
  }
};
const loadNamespaces = (i18n, ns, cb) => {
  i18n.loadNamespaces(ns, loadedClb(i18n, cb));
};
const loadLanguages = (i18n, lng, ns, cb) => {
  if (isString(ns)) ns = [ns];
  if (i18n.options.preload && i18n.options.preload.indexOf(lng) > -1) return loadNamespaces(i18n, ns, cb);
  ns.forEach((n) => {
    if (i18n.options.ns.indexOf(n) < 0) i18n.options.ns.push(n);
  });
  i18n.loadLanguages(lng, loadedClb(i18n, cb));
};
const hasLoadedNamespace = (ns, i18n, options = {}) => {
  if (!i18n.languages || !i18n.languages.length) {
    warnOnce(i18n, "NO_LANGUAGES", "i18n.languages were undefined or empty", {
      languages: i18n.languages
    });
    return true;
  }
  return i18n.hasLoadedNamespace(ns, {
    lng: options.lng,
    precheck: (i18nInstance, loadNotPending) => {
      if (options.bindI18n && options.bindI18n.indexOf("languageChanging") > -1 && i18nInstance.services.backendConnector.backend && i18nInstance.isLanguageChangingTo && !loadNotPending(i18nInstance.isLanguageChangingTo, ns)) return false;
    }
  });
};
const isString = (obj) => typeof obj === "string";
const isObject$1 = (obj) => typeof obj === "object" && obj !== null;
const I18nContext = reactExports.createContext();
class ReportNamespaces {
  constructor() {
    this.usedNamespaces = {};
  }
  addUsedNamespaces(namespaces) {
    namespaces.forEach((ns) => {
      if (!this.usedNamespaces[ns]) this.usedNamespaces[ns] = true;
    });
  }
  getUsedNamespaces() {
    return Object.keys(this.usedNamespaces);
  }
}
const usePrevious = (value, ignore) => {
  const ref = reactExports.useRef();
  reactExports.useEffect(() => {
    ref.current = value;
  }, [value, ignore]);
  return ref.current;
};
const alwaysNewT = (i18n, language, namespace, keyPrefix) => i18n.getFixedT(language, namespace, keyPrefix);
const useMemoizedT = (i18n, language, namespace, keyPrefix) => reactExports.useCallback(alwaysNewT(i18n, language, namespace, keyPrefix), [i18n, language, namespace, keyPrefix]);
const useTranslation = (ns, props = {}) => {
  const {
    i18n: i18nFromProps
  } = props;
  const {
    i18n: i18nFromContext,
    defaultNS: defaultNSFromContext
  } = reactExports.useContext(I18nContext) || {};
  const i18n = i18nFromProps || i18nFromContext || getI18n();
  if (i18n && !i18n.reportNamespaces) i18n.reportNamespaces = new ReportNamespaces();
  if (!i18n) {
    warnOnce(i18n, "NO_I18NEXT_INSTANCE", "useTranslation: You will need to pass in an i18next instance by using initReactI18next");
    const notReadyT = (k, optsOrDefaultValue) => {
      if (isString(optsOrDefaultValue)) return optsOrDefaultValue;
      if (isObject$1(optsOrDefaultValue) && isString(optsOrDefaultValue.defaultValue)) return optsOrDefaultValue.defaultValue;
      return Array.isArray(k) ? k[k.length - 1] : k;
    };
    const retNotReady = [notReadyT, {}, false];
    retNotReady.t = notReadyT;
    retNotReady.i18n = {};
    retNotReady.ready = false;
    return retNotReady;
  }
  if (i18n.options.react?.wait) warnOnce(i18n, "DEPRECATED_OPTION", "useTranslation: It seems you are still using the old wait option, you may migrate to the new useSuspense behaviour.");
  const i18nOptions = {
    ...getDefaults(),
    ...i18n.options.react,
    ...props
  };
  const {
    useSuspense,
    keyPrefix
  } = i18nOptions;
  let namespaces = ns || defaultNSFromContext || i18n.options?.defaultNS;
  namespaces = isString(namespaces) ? [namespaces] : namespaces || ["translation"];
  i18n.reportNamespaces.addUsedNamespaces?.(namespaces);
  const ready = (i18n.isInitialized || i18n.initializedStoreOnce) && namespaces.every((n) => hasLoadedNamespace(n, i18n, i18nOptions));
  const memoGetT = useMemoizedT(i18n, props.lng || null, i18nOptions.nsMode === "fallback" ? namespaces : namespaces[0], keyPrefix);
  const getT = () => memoGetT;
  const getNewT = () => alwaysNewT(i18n, props.lng || null, i18nOptions.nsMode === "fallback" ? namespaces : namespaces[0], keyPrefix);
  const [t, setT] = reactExports.useState(getT);
  let joinedNS = namespaces.join();
  if (props.lng) joinedNS = `${props.lng}${joinedNS}`;
  const previousJoinedNS = usePrevious(joinedNS);
  const isMounted = reactExports.useRef(true);
  reactExports.useEffect(() => {
    const {
      bindI18n,
      bindI18nStore
    } = i18nOptions;
    isMounted.current = true;
    if (!ready && !useSuspense) {
      if (props.lng) {
        loadLanguages(i18n, props.lng, namespaces, () => {
          if (isMounted.current) setT(getNewT);
        });
      } else {
        loadNamespaces(i18n, namespaces, () => {
          if (isMounted.current) setT(getNewT);
        });
      }
    }
    if (ready && previousJoinedNS && previousJoinedNS !== joinedNS && isMounted.current) {
      setT(getNewT);
    }
    const boundReset = () => {
      if (isMounted.current) setT(getNewT);
    };
    if (bindI18n) i18n?.on(bindI18n, boundReset);
    if (bindI18nStore) i18n?.store.on(bindI18nStore, boundReset);
    return () => {
      isMounted.current = false;
      if (i18n && bindI18n) bindI18n?.split(" ").forEach((e) => i18n.off(e, boundReset));
      if (bindI18nStore && i18n) bindI18nStore.split(" ").forEach((e) => i18n.store.off(e, boundReset));
    };
  }, [i18n, joinedNS]);
  reactExports.useEffect(() => {
    if (isMounted.current && ready) {
      setT(getT);
    }
  }, [i18n, keyPrefix, ready]);
  const ret = [t, i18n, ready];
  ret.t = t;
  ret.i18n = i18n;
  ret.ready = ready;
  if (ready) return ret;
  if (!ready && !useSuspense) return ret;
  throw new Promise((resolve) => {
    if (props.lng) {
      loadLanguages(i18n, props.lng, namespaces, () => resolve());
    } else {
      loadNamespaces(i18n, namespaces, () => resolve());
    }
  });
};
const createStoreImpl = (createState) => {
  let state;
  const listeners = /* @__PURE__ */ new Set();
  const setState = (partial, replace) => {
    const nextState = typeof partial === "function" ? partial(state) : partial;
    if (!Object.is(nextState, state)) {
      const previousState = state;
      state = (replace != null ? replace : typeof nextState !== "object" || nextState === null) ? nextState : Object.assign({}, state, nextState);
      listeners.forEach((listener) => listener(state, previousState));
    }
  };
  const getState = () => state;
  const getInitialState = () => initialState;
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const api = { setState, getState, getInitialState, subscribe };
  const initialState = state = createState(setState, getState, api);
  return api;
};
const createStore = ((createState) => createState ? createStoreImpl(createState) : createStoreImpl);
const identity = (arg) => arg;
function useStore(api, selector = identity) {
  const slice = React.useSyncExternalStore(
    api.subscribe,
    React.useCallback(() => selector(api.getState()), [api, selector]),
    React.useCallback(() => selector(api.getInitialState()), [api, selector])
  );
  React.useDebugValue(slice);
  return slice;
}
const createImpl = (createState) => {
  const api = createStore(createState);
  const useBoundStore = (selector) => useStore(api, selector);
  Object.assign(useBoundStore, api);
  return useBoundStore;
};
const create = ((createState) => createState ? createImpl(createState) : createImpl);
var _a$1;
function $constructor(name, initializer2, params) {
  function init(inst, def) {
    if (!inst._zod) {
      Object.defineProperty(inst, "_zod", {
        value: {
          def,
          constr: _,
          traits: /* @__PURE__ */ new Set()
        },
        enumerable: false
      });
    }
    if (inst._zod.traits.has(name)) {
      return;
    }
    inst._zod.traits.add(name);
    initializer2(inst, def);
    const proto = _.prototype;
    const keys = Object.keys(proto);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!(k in inst)) {
        inst[k] = proto[k].bind(inst);
      }
    }
  }
  const Parent = params?.Parent ?? Object;
  class Definition extends Parent {
  }
  Object.defineProperty(Definition, "name", { value: name });
  function _(def) {
    var _a2;
    const inst = params?.Parent ? new Definition() : this;
    init(inst, def);
    (_a2 = inst._zod).deferred ?? (_a2.deferred = []);
    for (const fn of inst._zod.deferred) {
      fn();
    }
    return inst;
  }
  Object.defineProperty(_, "init", { value: init });
  Object.defineProperty(_, Symbol.hasInstance, {
    value: (inst) => {
      if (params?.Parent && inst instanceof params.Parent)
        return true;
      return inst?._zod?.traits?.has(name);
    }
  });
  Object.defineProperty(_, "name", { value: name });
  return _;
}
class $ZodAsyncError extends Error {
  constructor() {
    super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
  }
}
class $ZodEncodeError extends Error {
  constructor(name) {
    super(`Encountered unidirectional transform during encode: ${name}`);
    this.name = "ZodEncodeError";
  }
}
(_a$1 = globalThis).__zod_globalConfig ?? (_a$1.__zod_globalConfig = {});
const globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
  return globalConfig;
}
function getEnumValues(entries) {
  const numericValues = Object.values(entries).filter((v) => typeof v === "number");
  const values = Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
  return values;
}
function jsonStringifyReplacer(_, value) {
  if (typeof value === "bigint")
    return value.toString();
  return value;
}
function nullish(input) {
  return input === null || input === void 0;
}
function cleanRegex(source) {
  const start = source.startsWith("^") ? 1 : 0;
  const end = source.endsWith("$") ? source.length - 1 : source.length;
  return source.slice(start, end);
}
const EVALUATING = /* @__PURE__ */ Symbol("evaluating");
function defineLazy(object, key, getter) {
  let value = void 0;
  Object.defineProperty(object, key, {
    get() {
      if (value === EVALUATING) {
        return void 0;
      }
      if (value === void 0) {
        value = EVALUATING;
        value = getter();
      }
      return value;
    },
    set(v) {
      Object.defineProperty(object, key, {
        value: v
        // configurable: true,
      });
    },
    configurable: true
  });
}
function mergeDefs(...defs) {
  const mergedDescriptors = {};
  for (const def of defs) {
    const descriptors = Object.getOwnPropertyDescriptors(def);
    Object.assign(mergedDescriptors, descriptors);
  }
  return Object.defineProperties({}, mergedDescriptors);
}
const captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {
};
function isObject(data) {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}
function isPlainObject(o) {
  if (isObject(o) === false)
    return false;
  const ctor = o.constructor;
  if (ctor === void 0)
    return true;
  if (typeof ctor !== "function")
    return true;
  const prot = ctor.prototype;
  if (isObject(prot) === false)
    return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) {
    return false;
  }
  return true;
}
function shallowClone(o) {
  if (isPlainObject(o))
    return { ...o };
  if (Array.isArray(o))
    return [...o];
  if (o instanceof Map)
    return new Map(o);
  if (o instanceof Set)
    return new Set(o);
  return o;
}
const propertyKeyTypes = /* @__PURE__ */ new Set(["string", "number", "symbol"]);
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
  const cl = new inst._zod.constr(def ?? inst._zod.def);
  if (!def || params?.parent)
    cl._zod.parent = inst;
  return cl;
}
function normalizeParams(_params) {
  const params = _params;
  if (!params)
    return {};
  if (typeof params === "string")
    return { error: () => params };
  if (params?.message !== void 0) {
    if (params?.error !== void 0)
      throw new Error("Cannot specify both `message` and `error` params");
    params.error = params.message;
  }
  delete params.message;
  if (typeof params.error === "string")
    return { ...params, error: () => params.error };
  return params;
}
function aborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex; i < x.issues.length; i++) {
    if (x.issues[i]?.continue !== true) {
      return true;
    }
  }
  return false;
}
function explicitlyAborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex; i < x.issues.length; i++) {
    if (x.issues[i]?.continue === false) {
      return true;
    }
  }
  return false;
}
function prefixIssues(path, issues) {
  return issues.map((iss) => {
    var _a2;
    (_a2 = iss).path ?? (_a2.path = []);
    iss.path.unshift(path);
    return iss;
  });
}
function unwrapMessage(message) {
  return typeof message === "string" ? message : message?.message;
}
function finalizeIssue(iss, ctx, config2) {
  const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config2.customError?.(iss)) ?? unwrapMessage(config2.localeError?.(iss)) ?? "Invalid input";
  const { inst: _inst, continue: _continue, input: _input, ...rest } = iss;
  rest.path ?? (rest.path = []);
  rest.message = message;
  if (ctx?.reportInput) {
    rest.input = _input;
  }
  return rest;
}
function getLengthableOrigin(input) {
  if (Array.isArray(input))
    return "array";
  if (typeof input === "string")
    return "string";
  return "unknown";
}
function issue(...args) {
  const [iss, input, inst] = args;
  if (typeof iss === "string") {
    return {
      message: iss,
      code: "custom",
      input,
      inst
    };
  }
  return { ...iss };
}
const initializer$1 = (inst, def) => {
  inst.name = "$ZodError";
  Object.defineProperty(inst, "_zod", {
    value: inst._zod,
    enumerable: false
  });
  Object.defineProperty(inst, "issues", {
    value: def,
    enumerable: false
  });
  inst.message = JSON.stringify(def, jsonStringifyReplacer, 2);
  Object.defineProperty(inst, "toString", {
    value: () => inst.message,
    enumerable: false
  });
};
const $ZodError = $constructor("$ZodError", initializer$1);
const $ZodRealError = $constructor("$ZodError", initializer$1, { Parent: Error });
function flattenError(error, mapper = (issue2) => issue2.message) {
  const fieldErrors = {};
  const formErrors = [];
  for (const sub of error.issues) {
    if (sub.path.length > 0) {
      fieldErrors[sub.path[0]] = fieldErrors[sub.path[0]] || [];
      fieldErrors[sub.path[0]].push(mapper(sub));
    } else {
      formErrors.push(mapper(sub));
    }
  }
  return { formErrors, fieldErrors };
}
function formatError(error, mapper = (issue2) => issue2.message) {
  const fieldErrors = { _errors: [] };
  const processError = (error2, path = []) => {
    for (const issue2 of error2.issues) {
      if (issue2.code === "invalid_union" && issue2.errors.length) {
        issue2.errors.map((issues) => processError({ issues }, [...path, ...issue2.path]));
      } else if (issue2.code === "invalid_key") {
        processError({ issues: issue2.issues }, [...path, ...issue2.path]);
      } else if (issue2.code === "invalid_element") {
        processError({ issues: issue2.issues }, [...path, ...issue2.path]);
      } else {
        const fullpath = [...path, ...issue2.path];
        if (fullpath.length === 0) {
          fieldErrors._errors.push(mapper(issue2));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < fullpath.length) {
            const el = fullpath[i];
            const terminal = i === fullpath.length - 1;
            if (!terminal) {
              curr[el] = curr[el] || { _errors: [] };
            } else {
              curr[el] = curr[el] || { _errors: [] };
              curr[el]._errors.push(mapper(issue2));
            }
            curr = curr[el];
            i++;
          }
        }
      }
    }
  };
  processError(error);
  return fieldErrors;
}
const _parse = (_Err) => (schema, value, _ctx, _params) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError();
  }
  if (result.issues.length) {
    const e = new (_params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
    captureStackTrace(e, _params?.callee);
    throw e;
  }
  return result.value;
};
const _parseAsync = (_Err) => async (schema, value, _ctx, params) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  if (result.issues.length) {
    const e = new (params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
    captureStackTrace(e, params?.callee);
    throw e;
  }
  return result.value;
};
const _safeParse = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError();
  }
  return result.issues.length ? {
    success: false,
    error: new (_Err ?? $ZodError)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  } : { success: true, data: result.value };
};
const safeParse$1 = /* @__PURE__ */ _safeParse($ZodRealError);
const _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length ? {
    success: false,
    error: new _Err(result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  } : { success: true, data: result.value };
};
const safeParseAsync$1 = /* @__PURE__ */ _safeParseAsync($ZodRealError);
const _encode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parse(_Err)(schema, value, ctx);
};
const _decode = (_Err) => (schema, value, _ctx) => {
  return _parse(_Err)(schema, value, _ctx);
};
const _encodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parseAsync(_Err)(schema, value, ctx);
};
const _decodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _parseAsync(_Err)(schema, value, _ctx);
};
const _safeEncode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParse(_Err)(schema, value, ctx);
};
const _safeDecode = (_Err) => (schema, value, _ctx) => {
  return _safeParse(_Err)(schema, value, _ctx);
};
const _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParseAsync(_Err)(schema, value, ctx);
};
const _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _safeParseAsync(_Err)(schema, value, _ctx);
};
const $ZodCheck = /* @__PURE__ */ $constructor("$ZodCheck", (inst, def) => {
  var _a2;
  inst._zod ?? (inst._zod = {});
  inst._zod.def = def;
  (_a2 = inst._zod).onattach ?? (_a2.onattach = []);
});
const $ZodCheckMaxLength = /* @__PURE__ */ $constructor("$ZodCheckMaxLength", (inst, def) => {
  var _a2;
  $ZodCheck.init(inst, def);
  (_a2 = inst._zod.def).when ?? (_a2.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const curr = inst2._zod.bag.maximum ?? Number.POSITIVE_INFINITY;
    if (def.maximum < curr)
      inst2._zod.bag.maximum = def.maximum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length <= def.maximum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckMinLength = /* @__PURE__ */ $constructor("$ZodCheckMinLength", (inst, def) => {
  var _a2;
  $ZodCheck.init(inst, def);
  (_a2 = inst._zod.def).when ?? (_a2.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const curr = inst2._zod.bag.minimum ?? Number.NEGATIVE_INFINITY;
    if (def.minimum > curr)
      inst2._zod.bag.minimum = def.minimum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length >= def.minimum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckLengthEquals = /* @__PURE__ */ $constructor("$ZodCheckLengthEquals", (inst, def) => {
  var _a2;
  $ZodCheck.init(inst, def);
  (_a2 = inst._zod.def).when ?? (_a2.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.minimum = def.length;
    bag.maximum = def.length;
    bag.length = def.length;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length === def.length)
      return;
    const origin = getLengthableOrigin(input);
    const tooBig = length > def.length;
    payload.issues.push({
      origin,
      ...tooBig ? { code: "too_big", maximum: def.length } : { code: "too_small", minimum: def.length },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
const $ZodCheckOverwrite = /* @__PURE__ */ $constructor("$ZodCheckOverwrite", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    payload.value = def.tx(payload.value);
  };
});
const version = {
  major: 4,
  minor: 4,
  patch: 3
};
const $ZodType = /* @__PURE__ */ $constructor("$ZodType", (inst, def) => {
  var _a2;
  inst ?? (inst = {});
  inst._zod.def = def;
  inst._zod.bag = inst._zod.bag || {};
  inst._zod.version = version;
  const checks = [...inst._zod.def.checks ?? []];
  if (inst._zod.traits.has("$ZodCheck")) {
    checks.unshift(inst);
  }
  for (const ch of checks) {
    for (const fn of ch._zod.onattach) {
      fn(inst);
    }
  }
  if (checks.length === 0) {
    (_a2 = inst._zod).deferred ?? (_a2.deferred = []);
    inst._zod.deferred?.push(() => {
      inst._zod.run = inst._zod.parse;
    });
  } else {
    const runChecks = (payload, checks2, ctx) => {
      let isAborted = aborted(payload);
      let asyncResult;
      for (const ch of checks2) {
        if (ch._zod.def.when) {
          if (explicitlyAborted(payload))
            continue;
          const shouldRun = ch._zod.def.when(payload);
          if (!shouldRun)
            continue;
        } else if (isAborted) {
          continue;
        }
        const currLen = payload.issues.length;
        const _ = ch._zod.check(payload);
        if (_ instanceof Promise && ctx?.async === false) {
          throw new $ZodAsyncError();
        }
        if (asyncResult || _ instanceof Promise) {
          asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
            await _;
            const nextLen = payload.issues.length;
            if (nextLen === currLen)
              return;
            if (!isAborted)
              isAborted = aborted(payload, currLen);
          });
        } else {
          const nextLen = payload.issues.length;
          if (nextLen === currLen)
            continue;
          if (!isAborted)
            isAborted = aborted(payload, currLen);
        }
      }
      if (asyncResult) {
        return asyncResult.then(() => {
          return payload;
        });
      }
      return payload;
    };
    const handleCanaryResult = (canary, payload, ctx) => {
      if (aborted(canary)) {
        canary.aborted = true;
        return canary;
      }
      const checkResult = runChecks(payload, checks, ctx);
      if (checkResult instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError();
        return checkResult.then((checkResult2) => inst._zod.parse(checkResult2, ctx));
      }
      return inst._zod.parse(checkResult, ctx);
    };
    inst._zod.run = (payload, ctx) => {
      if (ctx.skipChecks) {
        return inst._zod.parse(payload, ctx);
      }
      if (ctx.direction === "backward") {
        const canary = inst._zod.parse({ value: payload.value, issues: [] }, { ...ctx, skipChecks: true });
        if (canary instanceof Promise) {
          return canary.then((canary2) => {
            return handleCanaryResult(canary2, payload, ctx);
          });
        }
        return handleCanaryResult(canary, payload, ctx);
      }
      const result = inst._zod.parse(payload, ctx);
      if (result instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError();
        return result.then((result2) => runChecks(result2, checks, ctx));
      }
      return runChecks(result, checks, ctx);
    };
  }
  defineLazy(inst, "~standard", () => ({
    validate: (value) => {
      try {
        const r = safeParse$1(inst, value);
        return r.success ? { value: r.data } : { issues: r.error?.issues };
      } catch (_) {
        return safeParseAsync$1(inst, value).then((r) => r.success ? { value: r.data } : { issues: r.error?.issues });
      }
    },
    vendor: "zod",
    version: 1
  }));
});
function handleArrayResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
const $ZodArray = /* @__PURE__ */ $constructor("$ZodArray", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        expected: "array",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = Array(input.length);
    const proms = [];
    for (let i = 0; i < input.length; i++) {
      const item = input[i];
      const result = def.element._zod.run({
        value: item,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        proms.push(result.then((result2) => handleArrayResult(result2, payload, i)));
      } else {
        handleArrayResult(result, payload, i);
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
function handleUnionResults(results, final, inst, ctx) {
  for (const result of results) {
    if (result.issues.length === 0) {
      final.value = result.value;
      return final;
    }
  }
  const nonaborted = results.filter((r) => !aborted(r));
  if (nonaborted.length === 1) {
    final.value = nonaborted[0].value;
    return nonaborted[0];
  }
  final.issues.push({
    code: "invalid_union",
    input: final.value,
    inst,
    errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  });
  return final;
}
const $ZodUnion = /* @__PURE__ */ $constructor("$ZodUnion", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.options.some((o) => o._zod.optin === "optional") ? "optional" : void 0);
  defineLazy(inst._zod, "optout", () => def.options.some((o) => o._zod.optout === "optional") ? "optional" : void 0);
  defineLazy(inst._zod, "values", () => {
    if (def.options.every((o) => o._zod.values)) {
      return new Set(def.options.flatMap((option) => Array.from(option._zod.values)));
    }
    return void 0;
  });
  defineLazy(inst._zod, "pattern", () => {
    if (def.options.every((o) => o._zod.pattern)) {
      const patterns = def.options.map((o) => o._zod.pattern);
      return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
    }
    return void 0;
  });
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx) => {
    if (first) {
      return first(payload, ctx);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        if (result.issues.length === 0)
          return result;
        results.push(result);
      }
    }
    if (!async)
      return handleUnionResults(results, payload, inst, ctx);
    return Promise.all(results).then((results2) => {
      return handleUnionResults(results2, payload, inst, ctx);
    });
  };
});
const $ZodIntersection = /* @__PURE__ */ $constructor("$ZodIntersection", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    const left = def.left._zod.run({ value: input, issues: [] }, ctx);
    const right = def.right._zod.run({ value: input, issues: [] }, ctx);
    const async = left instanceof Promise || right instanceof Promise;
    if (async) {
      return Promise.all([left, right]).then(([left2, right2]) => {
        return handleIntersectionResults(payload, left2, right2);
      });
    }
    return handleIntersectionResults(payload, left, right);
  };
});
function mergeValues(a, b) {
  if (a === b) {
    return { valid: true, data: a };
  }
  if (a instanceof Date && b instanceof Date && +a === +b) {
    return { valid: true, data: a };
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const bKeys = Object.keys(b);
    const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
        };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return { valid: false, mergeErrorPath: [] };
    }
    const newArray = [];
    for (let index = 0; index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
        };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  }
  return { valid: false, mergeErrorPath: [] };
}
function handleIntersectionResults(result, left, right) {
  const unrecKeys = /* @__PURE__ */ new Map();
  let unrecIssue;
  for (const iss of left.issues) {
    if (iss.code === "unrecognized_keys") {
      unrecIssue ?? (unrecIssue = iss);
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).l = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  for (const iss of right.issues) {
    if (iss.code === "unrecognized_keys") {
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).r = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
  if (bothKeys.length && unrecIssue) {
    result.issues.push({ ...unrecIssue, keys: bothKeys });
  }
  if (aborted(result))
    return result;
  const merged = mergeValues(left.value, right.value);
  if (!merged.valid) {
    throw new Error(`Unmergable intersection. Error path: ${JSON.stringify(merged.mergeErrorPath)}`);
  }
  result.value = merged.data;
  return result;
}
const $ZodEnum = /* @__PURE__ */ $constructor("$ZodEnum", (inst, def) => {
  $ZodType.init(inst, def);
  const values = getEnumValues(def.entries);
  const valuesSet = new Set(values);
  inst._zod.values = valuesSet;
  inst._zod.pattern = new RegExp(`^(${values.filter((k) => propertyKeyTypes.has(typeof k)).map((o) => typeof o === "string" ? escapeRegex(o) : o.toString()).join("|")})$`);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (valuesSet.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values,
      input,
      inst
    });
    return payload;
  };
});
const $ZodTransform = /* @__PURE__ */ $constructor("$ZodTransform", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    const _out = def.transform(payload.value, payload);
    if (ctx.async) {
      const output = _out instanceof Promise ? _out : Promise.resolve(_out);
      return output.then((output2) => {
        payload.value = output2;
        payload.fallback = true;
        return payload;
      });
    }
    if (_out instanceof Promise) {
      throw new $ZodAsyncError();
    }
    payload.value = _out;
    payload.fallback = true;
    return payload;
  };
});
function handleOptionalResult(result, input) {
  if (input === void 0 && (result.issues.length || result.fallback)) {
    return { issues: [], value: void 0 };
  }
  return result;
}
const $ZodOptional = /* @__PURE__ */ $constructor("$ZodOptional", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.optout = "optional";
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? /* @__PURE__ */ new Set([...def.innerType._zod.values, void 0]) : void 0;
  });
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : void 0;
  });
  inst._zod.parse = (payload, ctx) => {
    if (def.innerType._zod.optin === "optional") {
      const input = payload.value;
      const result = def.innerType._zod.run(payload, ctx);
      if (result instanceof Promise)
        return result.then((r) => handleOptionalResult(r, input));
      return handleOptionalResult(result, input);
    }
    if (payload.value === void 0) {
      return payload;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
const $ZodExactOptional = /* @__PURE__ */ $constructor("$ZodExactOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "pattern", () => def.innerType._zod.pattern);
  inst._zod.parse = (payload, ctx) => {
    return def.innerType._zod.run(payload, ctx);
  };
});
const $ZodNullable = /* @__PURE__ */ $constructor("$ZodNullable", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.innerType._zod.optin);
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : void 0;
  });
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? /* @__PURE__ */ new Set([...def.innerType._zod.values, null]) : void 0;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === null)
      return payload;
    return def.innerType._zod.run(payload, ctx);
  };
});
const $ZodDefault = /* @__PURE__ */ $constructor("$ZodDefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === void 0) {
      payload.value = def.defaultValue;
      return payload;
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result2) => handleDefaultResult(result2, def));
    }
    return handleDefaultResult(result, def);
  };
});
function handleDefaultResult(payload, def) {
  if (payload.value === void 0) {
    payload.value = def.defaultValue;
  }
  return payload;
}
const $ZodPrefault = /* @__PURE__ */ $constructor("$ZodPrefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === void 0) {
      payload.value = def.defaultValue;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
const $ZodNonOptional = /* @__PURE__ */ $constructor("$ZodNonOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => {
    const v = def.innerType._zod.values;
    return v ? new Set([...v].filter((x) => x !== void 0)) : void 0;
  });
  inst._zod.parse = (payload, ctx) => {
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result2) => handleNonOptionalResult(result2, inst));
    }
    return handleNonOptionalResult(result, inst);
  };
});
function handleNonOptionalResult(payload, inst) {
  if (!payload.issues.length && payload.value === void 0) {
    payload.issues.push({
      code: "invalid_type",
      expected: "nonoptional",
      input: payload.value,
      inst
    });
  }
  return payload;
}
const $ZodCatch = /* @__PURE__ */ $constructor("$ZodCatch", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result2) => {
        payload.value = result2.value;
        if (result2.issues.length) {
          payload.value = def.catchValue({
            ...payload,
            error: {
              issues: result2.issues.map((iss) => finalizeIssue(iss, ctx, config()))
            },
            input: payload.value
          });
          payload.issues = [];
          payload.fallback = true;
        }
        return payload;
      });
    }
    payload.value = result.value;
    if (result.issues.length) {
      payload.value = def.catchValue({
        ...payload,
        error: {
          issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
        },
        input: payload.value
      });
      payload.issues = [];
      payload.fallback = true;
    }
    return payload;
  };
});
const $ZodPipe = /* @__PURE__ */ $constructor("$ZodPipe", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => def.in._zod.values);
  defineLazy(inst._zod, "optin", () => def.in._zod.optin);
  defineLazy(inst._zod, "optout", () => def.out._zod.optout);
  defineLazy(inst._zod, "propValues", () => def.in._zod.propValues);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      const right = def.out._zod.run(payload, ctx);
      if (right instanceof Promise) {
        return right.then((right2) => handlePipeResult(right2, def.in, ctx));
      }
      return handlePipeResult(right, def.in, ctx);
    }
    const left = def.in._zod.run(payload, ctx);
    if (left instanceof Promise) {
      return left.then((left2) => handlePipeResult(left2, def.out, ctx));
    }
    return handlePipeResult(left, def.out, ctx);
  };
});
function handlePipeResult(left, next, ctx) {
  if (left.issues.length) {
    left.aborted = true;
    return left;
  }
  return next._zod.run({ value: left.value, issues: left.issues, fallback: left.fallback }, ctx);
}
const $ZodReadonly = /* @__PURE__ */ $constructor("$ZodReadonly", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "propValues", () => def.innerType._zod.propValues);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "optin", () => def.innerType?._zod?.optin);
  defineLazy(inst._zod, "optout", () => def.innerType?._zod?.optout);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then(handleReadonlyResult);
    }
    return handleReadonlyResult(result);
  };
});
function handleReadonlyResult(payload) {
  payload.value = Object.freeze(payload.value);
  return payload;
}
const $ZodCustom = /* @__PURE__ */ $constructor("$ZodCustom", (inst, def) => {
  $ZodCheck.init(inst, def);
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _) => {
    return payload;
  };
  inst._zod.check = (payload) => {
    const input = payload.value;
    const r = def.fn(input);
    if (r instanceof Promise) {
      return r.then((r2) => handleRefineResult(r2, payload, input, inst));
    }
    handleRefineResult(r, payload, input, inst);
    return;
  };
});
function handleRefineResult(result, payload, input, inst) {
  if (!result) {
    const _iss = {
      code: "custom",
      input,
      inst,
      // incorporates params.error into issue reporting
      path: [...inst._zod.def.path ?? []],
      // incorporates params.error into issue reporting
      continue: !inst._zod.def.abort
      // params: inst._zod.def.params,
    };
    if (inst._zod.def.params)
      _iss.params = inst._zod.def.params;
    payload.issues.push(issue(_iss));
  }
}
var _a;
class $ZodRegistry {
  constructor() {
    this._map = /* @__PURE__ */ new WeakMap();
    this._idmap = /* @__PURE__ */ new Map();
  }
  add(schema, ..._meta) {
    const meta = _meta[0];
    this._map.set(schema, meta);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.set(meta.id, schema);
    }
    return this;
  }
  clear() {
    this._map = /* @__PURE__ */ new WeakMap();
    this._idmap = /* @__PURE__ */ new Map();
    return this;
  }
  remove(schema) {
    const meta = this._map.get(schema);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.delete(meta.id);
    }
    this._map.delete(schema);
    return this;
  }
  get(schema) {
    const p = schema._zod.parent;
    if (p) {
      const pm = { ...this.get(p) ?? {} };
      delete pm.id;
      const f = { ...pm, ...this._map.get(schema) };
      return Object.keys(f).length ? f : void 0;
    }
    return this._map.get(schema);
  }
  has(schema) {
    return this._map.has(schema);
  }
}
function registry() {
  return new $ZodRegistry();
}
(_a = globalThis).__zod_globalRegistry ?? (_a.__zod_globalRegistry = registry());
const globalRegistry = globalThis.__zod_globalRegistry;
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
  const ch = new $ZodCheckMaxLength({
    check: "max_length",
    ...normalizeParams(params),
    maximum
  });
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
  return new $ZodCheckMinLength({
    check: "min_length",
    ...normalizeParams(params),
    minimum
  });
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
  return new $ZodCheckLengthEquals({
    check: "length_equals",
    ...normalizeParams(params),
    length
  });
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
  return new $ZodCheckOverwrite({
    check: "overwrite",
    tx
  });
}
// @__NO_SIDE_EFFECTS__
function _array(Class, element, params) {
  return new Class({
    type: "array",
    element,
    // get element() {
    //   return element;
    // },
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _refine(Class, fn, _params) {
  const schema = new Class({
    type: "custom",
    check: "custom",
    fn,
    ...normalizeParams(_params)
  });
  return schema;
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
  const ch = /* @__PURE__ */ _check((payload) => {
    payload.addIssue = (issue$1) => {
      if (typeof issue$1 === "string") {
        payload.issues.push(issue(issue$1, payload.value, ch._zod.def));
      } else {
        const _issue = issue$1;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = ch);
        _issue.continue ?? (_issue.continue = !ch._zod.def.abort);
        payload.issues.push(issue(_issue));
      }
    };
    return fn(payload.value, payload);
  }, params);
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
  const ch = new $ZodCheck({
    check: "custom",
    ...normalizeParams(params)
  });
  ch._zod.check = fn;
  return ch;
}
function initializeContext(params) {
  let target = params?.target ?? "draft-2020-12";
  if (target === "draft-4")
    target = "draft-04";
  if (target === "draft-7")
    target = "draft-07";
  return {
    processors: params.processors ?? {},
    metadataRegistry: params?.metadata ?? globalRegistry,
    target,
    unrepresentable: params?.unrepresentable ?? "throw",
    override: params?.override ?? (() => {
    }),
    io: params?.io ?? "output",
    counter: 0,
    seen: /* @__PURE__ */ new Map(),
    cycles: params?.cycles ?? "ref",
    reused: params?.reused ?? "inline",
    external: params?.external ?? void 0
  };
}
function process(schema, ctx, _params = { path: [], schemaPath: [] }) {
  var _a2;
  const def = schema._zod.def;
  const seen = ctx.seen.get(schema);
  if (seen) {
    seen.count++;
    const isCycle = _params.schemaPath.includes(schema);
    if (isCycle) {
      seen.cycle = _params.path;
    }
    return seen.schema;
  }
  const result = { schema: {}, count: 1, cycle: void 0, path: _params.path };
  ctx.seen.set(schema, result);
  const overrideSchema = schema._zod.toJSONSchema?.();
  if (overrideSchema) {
    result.schema = overrideSchema;
  } else {
    const params = {
      ..._params,
      schemaPath: [..._params.schemaPath, schema],
      path: _params.path
    };
    if (schema._zod.processJSONSchema) {
      schema._zod.processJSONSchema(ctx, result.schema, params);
    } else {
      const _json = result.schema;
      const processor = ctx.processors[def.type];
      if (!processor) {
        throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
      }
      processor(schema, ctx, _json, params);
    }
    const parent = schema._zod.parent;
    if (parent) {
      if (!result.ref)
        result.ref = parent;
      process(parent, ctx, params);
      ctx.seen.get(parent).isParent = true;
    }
  }
  const meta = ctx.metadataRegistry.get(schema);
  if (meta)
    Object.assign(result.schema, meta);
  if (ctx.io === "input" && isTransforming(schema)) {
    delete result.schema.examples;
    delete result.schema.default;
  }
  if (ctx.io === "input" && "_prefault" in result.schema)
    (_a2 = result.schema).default ?? (_a2.default = result.schema._prefault);
  delete result.schema._prefault;
  const _result = ctx.seen.get(schema);
  return _result.schema;
}
function extractDefs(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const idToSchema = /* @__PURE__ */ new Map();
  for (const entry of ctx.seen.entries()) {
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      const existing = idToSchema.get(id);
      if (existing && existing !== entry[0]) {
        throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
      }
      idToSchema.set(id, entry[0]);
    }
  }
  const makeURI = (entry) => {
    const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
    if (ctx.external) {
      const externalId = ctx.external.registry.get(entry[0])?.id;
      const uriGenerator = ctx.external.uri ?? ((id2) => id2);
      if (externalId) {
        return { ref: uriGenerator(externalId) };
      }
      const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
      entry[1].defId = id;
      return { defId: id, ref: `${uriGenerator("__shared")}#/${defsSegment}/${id}` };
    }
    if (entry[1] === root) {
      return { ref: "#" };
    }
    const uriPrefix = `#`;
    const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
    const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
    return { defId, ref: defUriPrefix + defId };
  };
  const extractToDef = (entry) => {
    if (entry[1].schema.$ref) {
      return;
    }
    const seen = entry[1];
    const { ref, defId } = makeURI(entry);
    seen.def = { ...seen.schema };
    if (defId)
      seen.defId = defId;
    const schema2 = seen.schema;
    for (const key in schema2) {
      delete schema2[key];
    }
    schema2.$ref = ref;
  };
  if (ctx.cycles === "throw") {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.cycle) {
        throw new Error(`Cycle detected: #/${seen.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
      }
    }
  }
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (schema === entry[0]) {
      extractToDef(entry);
      continue;
    }
    if (ctx.external) {
      const ext = ctx.external.registry.get(entry[0])?.id;
      if (schema !== entry[0] && ext) {
        extractToDef(entry);
        continue;
      }
    }
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      extractToDef(entry);
      continue;
    }
    if (seen.cycle) {
      extractToDef(entry);
      continue;
    }
    if (seen.count > 1) {
      if (ctx.reused === "ref") {
        extractToDef(entry);
        continue;
      }
    }
  }
}
function finalize(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const flattenRef = (zodSchema) => {
    const seen = ctx.seen.get(zodSchema);
    if (seen.ref === null)
      return;
    const schema2 = seen.def ?? seen.schema;
    const _cached = { ...schema2 };
    const ref = seen.ref;
    seen.ref = null;
    if (ref) {
      flattenRef(ref);
      const refSeen = ctx.seen.get(ref);
      const refSchema = refSeen.schema;
      if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
        schema2.allOf = schema2.allOf ?? [];
        schema2.allOf.push(refSchema);
      } else {
        Object.assign(schema2, refSchema);
      }
      Object.assign(schema2, _cached);
      const isParentRef = zodSchema._zod.parent === ref;
      if (isParentRef) {
        for (const key in schema2) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (!(key in _cached)) {
            delete schema2[key];
          }
        }
      }
      if (refSchema.$ref && refSeen.def) {
        for (const key in schema2) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (key in refSeen.def && JSON.stringify(schema2[key]) === JSON.stringify(refSeen.def[key])) {
            delete schema2[key];
          }
        }
      }
    }
    const parent = zodSchema._zod.parent;
    if (parent && parent !== ref) {
      flattenRef(parent);
      const parentSeen = ctx.seen.get(parent);
      if (parentSeen?.schema.$ref) {
        schema2.$ref = parentSeen.schema.$ref;
        if (parentSeen.def) {
          for (const key in schema2) {
            if (key === "$ref" || key === "allOf")
              continue;
            if (key in parentSeen.def && JSON.stringify(schema2[key]) === JSON.stringify(parentSeen.def[key])) {
              delete schema2[key];
            }
          }
        }
      }
    }
    ctx.override({
      zodSchema,
      jsonSchema: schema2,
      path: seen.path ?? []
    });
  };
  for (const entry of [...ctx.seen.entries()].reverse()) {
    flattenRef(entry[0]);
  }
  const result = {};
  if (ctx.target === "draft-2020-12") {
    result.$schema = "https://json-schema.org/draft/2020-12/schema";
  } else if (ctx.target === "draft-07") {
    result.$schema = "http://json-schema.org/draft-07/schema#";
  } else if (ctx.target === "draft-04") {
    result.$schema = "http://json-schema.org/draft-04/schema#";
  } else if (ctx.target === "openapi-3.0") ;
  else ;
  if (ctx.external?.uri) {
    const id = ctx.external.registry.get(schema)?.id;
    if (!id)
      throw new Error("Schema is missing an `id` property");
    result.$id = ctx.external.uri(id);
  }
  Object.assign(result, root.def ?? root.schema);
  const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
  if (rootMetaId !== void 0 && result.id === rootMetaId)
    delete result.id;
  const defs = ctx.external?.defs ?? {};
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (seen.def && seen.defId) {
      if (seen.def.id === seen.defId)
        delete seen.def.id;
      defs[seen.defId] = seen.def;
    }
  }
  if (ctx.external) ;
  else {
    if (Object.keys(defs).length > 0) {
      if (ctx.target === "draft-2020-12") {
        result.$defs = defs;
      } else {
        result.definitions = defs;
      }
    }
  }
  try {
    const finalized = JSON.parse(JSON.stringify(result));
    Object.defineProperty(finalized, "~standard", {
      value: {
        ...schema["~standard"],
        jsonSchema: {
          input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
          output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
        }
      },
      enumerable: false,
      writable: false
    });
    return finalized;
  } catch (_err) {
    throw new Error("Error converting schema to JSON.");
  }
}
function isTransforming(_schema, _ctx) {
  const ctx = _ctx ?? { seen: /* @__PURE__ */ new Set() };
  if (ctx.seen.has(_schema))
    return false;
  ctx.seen.add(_schema);
  const def = _schema._zod.def;
  if (def.type === "transform")
    return true;
  if (def.type === "array")
    return isTransforming(def.element, ctx);
  if (def.type === "set")
    return isTransforming(def.valueType, ctx);
  if (def.type === "lazy")
    return isTransforming(def.getter(), ctx);
  if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault") {
    return isTransforming(def.innerType, ctx);
  }
  if (def.type === "intersection") {
    return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
  }
  if (def.type === "record" || def.type === "map") {
    return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
  }
  if (def.type === "pipe") {
    if (_schema._zod.traits.has("$ZodCodec"))
      return true;
    return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
  }
  if (def.type === "object") {
    for (const key in def.shape) {
      if (isTransforming(def.shape[key], ctx))
        return true;
    }
    return false;
  }
  if (def.type === "union") {
    for (const option of def.options) {
      if (isTransforming(option, ctx))
        return true;
    }
    return false;
  }
  if (def.type === "tuple") {
    for (const item of def.items) {
      if (isTransforming(item, ctx))
        return true;
    }
    if (def.rest && isTransforming(def.rest, ctx))
      return true;
    return false;
  }
  return false;
}
const createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
  const ctx = initializeContext({ ...params, processors });
  process(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
const createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
  const { libraryOptions, target } = params ?? {};
  const ctx = initializeContext({ ...libraryOptions ?? {}, target, io, processors });
  process(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
const enumProcessor = (schema, _ctx, json, _params) => {
  const def = schema._zod.def;
  const values = getEnumValues(def.entries);
  if (values.every((v) => typeof v === "number"))
    json.type = "number";
  if (values.every((v) => typeof v === "string"))
    json.type = "string";
  json.enum = values;
};
const customProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Custom types cannot be represented in JSON Schema");
  }
};
const transformProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Transforms cannot be represented in JSON Schema");
  }
};
const arrayProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const { minimum, maximum } = schema._zod.bag;
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
  json.type = "array";
  json.items = process(def.element, ctx, {
    ...params,
    path: [...params.path, "items"]
  });
};
const unionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const isExclusive = def.inclusive === false;
  const options = def.options.map((x, i) => process(x, ctx, {
    ...params,
    path: [...params.path, isExclusive ? "oneOf" : "anyOf", i]
  }));
  if (isExclusive) {
    json.oneOf = options;
  } else {
    json.anyOf = options;
  }
};
const intersectionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const a = process(def.left, ctx, {
    ...params,
    path: [...params.path, "allOf", 0]
  });
  const b = process(def.right, ctx, {
    ...params,
    path: [...params.path, "allOf", 1]
  });
  const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
  const allOf = [
    ...isSimpleIntersection(a) ? a.allOf : [a],
    ...isSimpleIntersection(b) ? b.allOf : [b]
  ];
  json.allOf = allOf;
};
const nullableProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const inner = process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  if (ctx.target === "openapi-3.0") {
    seen.ref = def.innerType;
    json.nullable = true;
  } else {
    json.anyOf = [inner, { type: "null" }];
  }
};
const nonoptionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
const defaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.default = JSON.parse(JSON.stringify(def.defaultValue));
};
const prefaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  if (ctx.io === "input")
    json._prefault = JSON.parse(JSON.stringify(def.defaultValue));
};
const catchProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  let catchValue;
  try {
    catchValue = def.catchValue(void 0);
  } catch {
    throw new Error("Dynamic catch values are not supported in JSON Schema");
  }
  json.default = catchValue;
};
const pipeProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  const inIsTransform = def.in._zod.traits.has("$ZodTransform");
  const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
  process(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
const readonlyProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.readOnly = true;
};
const optionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
const initializer = (inst, issues) => {
  $ZodError.init(inst, issues);
  inst.name = "ZodError";
  Object.defineProperties(inst, {
    format: {
      value: (mapper) => formatError(inst, mapper)
      // enumerable: false,
    },
    flatten: {
      value: (mapper) => flattenError(inst, mapper)
      // enumerable: false,
    },
    addIssue: {
      value: (issue2) => {
        inst.issues.push(issue2);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
      // enumerable: false,
    },
    addIssues: {
      value: (issues2) => {
        inst.issues.push(...issues2);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
      // enumerable: false,
    },
    isEmpty: {
      get() {
        return inst.issues.length === 0;
      }
      // enumerable: false,
    }
  });
};
const ZodRealError = /* @__PURE__ */ $constructor("ZodError", initializer, {
  Parent: Error
});
const parse = /* @__PURE__ */ _parse(ZodRealError);
const parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
const safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
const safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
const encode = /* @__PURE__ */ _encode(ZodRealError);
const decode = /* @__PURE__ */ _decode(ZodRealError);
const encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
const decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
const safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
const safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
const safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
const safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);
const _installedGroups = /* @__PURE__ */ new WeakMap();
function _installLazyMethods(inst, group, methods) {
  const proto = Object.getPrototypeOf(inst);
  let installed = _installedGroups.get(proto);
  if (!installed) {
    installed = /* @__PURE__ */ new Set();
    _installedGroups.set(proto, installed);
  }
  if (installed.has(group))
    return;
  installed.add(group);
  for (const key in methods) {
    const fn = methods[key];
    Object.defineProperty(proto, key, {
      configurable: true,
      enumerable: false,
      get() {
        const bound = fn.bind(this);
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: bound
        });
        return bound;
      },
      set(v) {
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: v
        });
      }
    });
  }
}
const ZodType = /* @__PURE__ */ $constructor("ZodType", (inst, def) => {
  $ZodType.init(inst, def);
  Object.assign(inst["~standard"], {
    jsonSchema: {
      input: createStandardJSONSchemaMethod(inst, "input"),
      output: createStandardJSONSchemaMethod(inst, "output")
    }
  });
  inst.toJSONSchema = createToJSONSchemaMethod(inst, {});
  inst.def = def;
  inst.type = def.type;
  Object.defineProperty(inst, "_def", { value: def });
  inst.parse = (data, params) => parse(inst, data, params, { callee: inst.parse });
  inst.safeParse = (data, params) => safeParse(inst, data, params);
  inst.parseAsync = async (data, params) => parseAsync(inst, data, params, { callee: inst.parseAsync });
  inst.safeParseAsync = async (data, params) => safeParseAsync(inst, data, params);
  inst.spa = inst.safeParseAsync;
  inst.encode = (data, params) => encode(inst, data, params);
  inst.decode = (data, params) => decode(inst, data, params);
  inst.encodeAsync = async (data, params) => encodeAsync(inst, data, params);
  inst.decodeAsync = async (data, params) => decodeAsync(inst, data, params);
  inst.safeEncode = (data, params) => safeEncode(inst, data, params);
  inst.safeDecode = (data, params) => safeDecode(inst, data, params);
  inst.safeEncodeAsync = async (data, params) => safeEncodeAsync(inst, data, params);
  inst.safeDecodeAsync = async (data, params) => safeDecodeAsync(inst, data, params);
  _installLazyMethods(inst, "ZodType", {
    check(...chks) {
      const def2 = this.def;
      return this.clone(mergeDefs(def2, {
        checks: [
          ...def2.checks ?? [],
          ...chks.map((ch) => typeof ch === "function" ? { _zod: { check: ch, def: { check: "custom" }, onattach: [] } } : ch)
        ]
      }), { parent: true });
    },
    with(...chks) {
      return this.check(...chks);
    },
    clone(def2, params) {
      return clone(this, def2, params);
    },
    brand() {
      return this;
    },
    register(reg, meta) {
      reg.add(this, meta);
      return this;
    },
    refine(check, params) {
      return this.check(refine(check, params));
    },
    superRefine(refinement, params) {
      return this.check(superRefine(refinement, params));
    },
    overwrite(fn) {
      return this.check(/* @__PURE__ */ _overwrite(fn));
    },
    optional() {
      return optional(this);
    },
    exactOptional() {
      return exactOptional(this);
    },
    nullable() {
      return nullable(this);
    },
    nullish() {
      return optional(nullable(this));
    },
    nonoptional(params) {
      return nonoptional(this, params);
    },
    array() {
      return array(this);
    },
    or(arg) {
      return union([this, arg]);
    },
    and(arg) {
      return intersection(this, arg);
    },
    transform(tx) {
      return pipe(this, transform(tx));
    },
    default(d) {
      return _default(this, d);
    },
    prefault(d) {
      return prefault(this, d);
    },
    catch(params) {
      return _catch(this, params);
    },
    pipe(target) {
      return pipe(this, target);
    },
    readonly() {
      return readonly(this);
    },
    describe(description) {
      const cl = this.clone();
      globalRegistry.add(cl, { description });
      return cl;
    },
    meta(...args) {
      if (args.length === 0)
        return globalRegistry.get(this);
      const cl = this.clone();
      globalRegistry.add(cl, args[0]);
      return cl;
    },
    isOptional() {
      return this.safeParse(void 0).success;
    },
    isNullable() {
      return this.safeParse(null).success;
    },
    apply(fn) {
      return fn(this);
    }
  });
  Object.defineProperty(inst, "description", {
    get() {
      return globalRegistry.get(inst)?.description;
    },
    configurable: true
  });
  return inst;
});
const ZodArray = /* @__PURE__ */ $constructor("ZodArray", (inst, def) => {
  $ZodArray.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
  inst.element = def.element;
  _installLazyMethods(inst, "ZodArray", {
    min(n, params) {
      return this.check(/* @__PURE__ */ _minLength(n, params));
    },
    nonempty(params) {
      return this.check(/* @__PURE__ */ _minLength(1, params));
    },
    max(n, params) {
      return this.check(/* @__PURE__ */ _maxLength(n, params));
    },
    length(n, params) {
      return this.check(/* @__PURE__ */ _length(n, params));
    },
    unwrap() {
      return this.element;
    }
  });
});
function array(element, params) {
  return /* @__PURE__ */ _array(ZodArray, element, params);
}
const ZodUnion = /* @__PURE__ */ $constructor("ZodUnion", (inst, def) => {
  $ZodUnion.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
  inst.options = def.options;
});
function union(options, params) {
  return new ZodUnion({
    type: "union",
    options,
    ...normalizeParams(params)
  });
}
const ZodIntersection = /* @__PURE__ */ $constructor("ZodIntersection", (inst, def) => {
  $ZodIntersection.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
  return new ZodIntersection({
    type: "intersection",
    left,
    right
  });
}
const ZodEnum = /* @__PURE__ */ $constructor("ZodEnum", (inst, def) => {
  $ZodEnum.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json);
  inst.enum = def.entries;
  inst.options = Object.values(def.entries);
  const keys = new Set(Object.keys(def.entries));
  inst.extract = (values, params) => {
    const newEntries = {};
    for (const value of values) {
      if (keys.has(value)) {
        newEntries[value] = def.entries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
  inst.exclude = (values, params) => {
    const newEntries = { ...def.entries };
    for (const value of values) {
      if (keys.has(value)) {
        delete newEntries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
});
function _enum(values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new ZodEnum({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
const ZodTransform = /* @__PURE__ */ $constructor("ZodTransform", (inst, def) => {
  $ZodTransform.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx);
  inst._zod.parse = (payload, _ctx) => {
    if (_ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    payload.addIssue = (issue$1) => {
      if (typeof issue$1 === "string") {
        payload.issues.push(issue(issue$1, payload.value, def));
      } else {
        const _issue = issue$1;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = inst);
        payload.issues.push(issue(_issue));
      }
    };
    const output = def.transform(payload.value, payload);
    if (output instanceof Promise) {
      return output.then((output2) => {
        payload.value = output2;
        payload.fallback = true;
        return payload;
      });
    }
    payload.value = output;
    payload.fallback = true;
    return payload;
  };
});
function transform(fn) {
  return new ZodTransform({
    type: "transform",
    transform: fn
  });
}
const ZodOptional = /* @__PURE__ */ $constructor("ZodOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
  return new ZodOptional({
    type: "optional",
    innerType
  });
}
const ZodExactOptional = /* @__PURE__ */ $constructor("ZodExactOptional", (inst, def) => {
  $ZodExactOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
  return new ZodExactOptional({
    type: "optional",
    innerType
  });
}
const ZodNullable = /* @__PURE__ */ $constructor("ZodNullable", (inst, def) => {
  $ZodNullable.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
  return new ZodNullable({
    type: "nullable",
    innerType
  });
}
const ZodDefault = /* @__PURE__ */ $constructor("ZodDefault", (inst, def) => {
  $ZodDefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
  return new ZodDefault({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
const ZodPrefault = /* @__PURE__ */ $constructor("ZodPrefault", (inst, def) => {
  $ZodPrefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
  return new ZodPrefault({
    type: "prefault",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
const ZodNonOptional = /* @__PURE__ */ $constructor("ZodNonOptional", (inst, def) => {
  $ZodNonOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
  return new ZodNonOptional({
    type: "nonoptional",
    innerType,
    ...normalizeParams(params)
  });
}
const ZodCatch = /* @__PURE__ */ $constructor("ZodCatch", (inst, def) => {
  $ZodCatch.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
  return new ZodCatch({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : () => catchValue
  });
}
const ZodPipe = /* @__PURE__ */ $constructor("ZodPipe", (inst, def) => {
  $ZodPipe.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
  inst.in = def.in;
  inst.out = def.out;
});
function pipe(in_, out) {
  return new ZodPipe({
    type: "pipe",
    in: in_,
    out
    // ...util.normalizeParams(params),
  });
}
const ZodReadonly = /* @__PURE__ */ $constructor("ZodReadonly", (inst, def) => {
  $ZodReadonly.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
  return new ZodReadonly({
    type: "readonly",
    innerType
  });
}
const ZodCustom = /* @__PURE__ */ $constructor("ZodCustom", (inst, def) => {
  $ZodCustom.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx);
});
function refine(fn, _params = {}) {
  return /* @__PURE__ */ _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return /* @__PURE__ */ _superRefine(fn, params);
}
const APPROVAL_POLICIES = [
  "on-request",
  "untrusted",
  "never",
  "auto",
  "suggest"
];
const DEFAULT_APPROVAL_POLICY = "auto";
_enum(APPROVAL_POLICIES);
const SANDBOX_MODES = [
  "read-only",
  "workspace-write",
  "danger-full-access",
  "external-sandbox"
];
const DEFAULT_SANDBOX_MODE = "danger-full-access";
_enum(SANDBOX_MODES);
const DEFAULT_UI_FONT_SCALE = "medium";
const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const DEFAULT_CLAW_MODEL = "deepseek-flash";
const CLAW_MODEL_IDS = ["auto", "deepseek-v4-pro", "deepseek-flash"];
const DEFAULT_SCHEDULE_MODEL = DEFAULT_CLAW_MODEL;
const SCHEDULE_MODEL_IDS = CLAW_MODEL_IDS;
const DEFAULT_SCHEDULE_REASONING_EFFORT = "medium";
const DEFAULT_SCHEDULE_INTERNAL_PORT = 8788;
const DEFAULT_WRITE_WORKSPACE_ROOT = "~/.juscite/write_workspace";
const DEFAULT_JUSCITE_DATA_DIR = "~/.juscite/juscite";
const DEFAULT_JUSCITE_MODEL = "deepseek-flash";
const DEFAULT_WRITE_INLINE_COMPLETION_BASE_URL = "https://api.deepseek.com/beta";
const DEFAULT_WRITE_INLINE_COMPLETION_MODEL = "deepseek-flash";
const DEFAULT_WRITE_INLINE_COMPLETION_DEBOUNCE_MS = 650;
const DEFAULT_WRITE_INLINE_COMPLETION_MIN_ACCEPT_SCORE = 0.52;
const DEFAULT_WRITE_INLINE_COMPLETION_MAX_TOKENS = 96;
const DEFAULT_WRITE_INLINE_LONG_COMPLETION_DEBOUNCE_MS = 2800;
const DEFAULT_WRITE_INLINE_LONG_COMPLETION_MIN_ACCEPT_SCORE = 0.36;
const DEFAULT_WRITE_INLINE_LONG_COMPLETION_MAX_TOKENS = 256;
const DEFAULT_JUSCITE_PORT = 8899;
const DEFAULT_WEIXIN_BRIDGE_RPC_URL = "http://127.0.0.1:18790/api/v1/admin/rpc";
const DEFAULT_MODEL_PROVIDER_ID = "deepseek";
function defaultJusciteRuntimeSettings(port = DEFAULT_JUSCITE_PORT) {
  return {
    binaryPath: "",
    port,
    autoStart: true,
    authMode: "api_key",
    codexBinaryPath: "",
    apiKey: "",
    baseUrl: "",
    providerId: "",
    runtimeToken: "",
    dataDir: DEFAULT_JUSCITE_DATA_DIR,
    model: DEFAULT_JUSCITE_MODEL,
    approvalPolicy: DEFAULT_APPROVAL_POLICY,
    sandboxMode: DEFAULT_SANDBOX_MODE,
    restrictFileAccessToWorkspace: false,
    tokenEconomyMode: false,
    tokenEconomy: defaultJusciteTokenEconomySettings(),
    insecure: false,
    endpointFormat: "",
    mcpSearch: defaultJusciteMcpSearchSettings(),
    storage: defaultJusciteStorageSettings(),
    contextCompaction: defaultJusciteContextCompactionSettings(),
    runtimeTuning: defaultJusciteRuntimeTuningSettings()
  };
}
function effectiveSandboxModeForFileAccess(restrictFileAccessToWorkspace) {
  return restrictFileAccessToWorkspace ? "workspace-write" : DEFAULT_SANDBOX_MODE;
}
function defaultJusciteMcpSearchSettings() {
  return {
    enabled: true,
    mode: "auto",
    autoThresholdToolCount: 24,
    topKDefault: 5,
    topKMax: 10,
    minScore: 0.15
  };
}
function defaultJusciteTokenEconomySettings() {
  return {
    enabled: false,
    compressToolDescriptions: true,
    compressToolResults: true,
    conciseResponses: true,
    historyHygiene: defaultJusciteHistoryHygieneSettings()
  };
}
function defaultJusciteHistoryHygieneSettings() {
  return {
    maxToolResultLines: 320,
    maxToolResultBytes: 32 * 1024,
    maxToolResultTokens: 8e3,
    maxToolArgumentStringBytes: 8 * 1024,
    maxToolArgumentStringTokens: 2e3,
    maxArrayItems: 80
  };
}
function defaultJusciteStorageSettings() {
  return {
    backend: "hybrid",
    sqlitePath: ""
  };
}
function defaultJusciteContextCompactionSettings() {
  return {
    defaultSoftThreshold: 16e3,
    defaultHardThreshold: 24e3,
    summaryMode: "heuristic",
    summaryTimeoutMs: 15e3,
    summaryMaxTokens: 8e3,
    summaryInputMaxBytes: 512 * 1024
  };
}
function defaultJusciteRuntimeTuningSettings() {
  return {
    toolStorm: {
      enabled: true,
      windowSize: 8,
      threshold: 3
    },
    toolArgumentRepair: {
      maxStringBytes: 512 * 1024
    }
  };
}
function getJusciteRuntimeSettings(settings) {
  const raw = settings.agents?.juscite;
  return mergeJusciteRuntimeSettings(defaultJusciteRuntimeSettings(), raw);
}
function jusciteSettingsEnvelope(juscite) {
  return { juscite };
}
function jusciteSettingsPatch(juscite) {
  return juscite ? { juscite } : {};
}
function mergeJusciteRuntimeSettings(current, patch) {
  const currentMcpSearch = normalizeJusciteMcpSearchSettings(current.mcpSearch);
  const nextMcpSearch = normalizeJusciteMcpSearchSettings({
    ...currentMcpSearch,
    ...patch?.mcpSearch ?? {}
  });
  const currentTokenEconomy = normalizeJusciteTokenEconomySettings(
    current.tokenEconomy,
    current.tokenEconomyMode
  );
  const patchedTokenEconomy = normalizeJusciteTokenEconomySettings({
    ...currentTokenEconomy,
    ...patch?.tokenEconomy ?? {},
    historyHygiene: {
      ...currentTokenEconomy.historyHygiene,
      ...patch?.tokenEconomy?.historyHygiene ?? {}
    }
  }, currentTokenEconomy.enabled);
  const tokenEconomyEnabled = typeof patch?.tokenEconomy?.enabled === "boolean" ? patch.tokenEconomy.enabled : typeof patch?.tokenEconomyMode === "boolean" ? patch.tokenEconomyMode : patchedTokenEconomy.enabled;
  const nextTokenEconomy = {
    ...patchedTokenEconomy,
    enabled: tokenEconomyEnabled
  };
  const currentStorage = normalizeJusciteStorageSettings(current.storage);
  const nextStorage = normalizeJusciteStorageSettings({
    ...currentStorage,
    ...patch?.storage ?? {}
  });
  const currentContextCompaction = normalizeJusciteContextCompactionSettings(current.contextCompaction);
  const nextContextCompaction = normalizeJusciteContextCompactionSettings({
    ...currentContextCompaction,
    ...patch?.contextCompaction ?? {}
  });
  const currentRuntimeTuning = normalizeJusciteRuntimeTuningSettings(current.runtimeTuning);
  const nextRuntimeTuning = normalizeJusciteRuntimeTuningSettings({
    ...currentRuntimeTuning,
    ...patch?.runtimeTuning ? {
      toolStorm: {
        ...currentRuntimeTuning.toolStorm,
        ...patch.runtimeTuning.toolStorm ?? {}
      },
      toolArgumentRepair: {
        ...currentRuntimeTuning.toolArgumentRepair,
        ...patch.runtimeTuning.toolArgumentRepair ?? {}
      }
    } : {}
  });
  const restrictFileAccessToWorkspace = typeof patch?.restrictFileAccessToWorkspace === "boolean" ? patch.restrictFileAccessToWorkspace : current.restrictFileAccessToWorkspace === true;
  const authMode = patch?.authMode === "api_key" || patch?.authMode === "chatgpt" ? patch.authMode : current.authMode === "chatgpt" ? "chatgpt" : "api_key";
  return {
    ...current,
    ...patch ?? {},
    authMode,
    codexBinaryPath: typeof patch?.codexBinaryPath === "string" ? patch.codexBinaryPath.trim() : current.codexBinaryPath ?? "",
    restrictFileAccessToWorkspace,
    sandboxMode: effectiveSandboxModeForFileAccess(restrictFileAccessToWorkspace),
    tokenEconomyMode: nextTokenEconomy.enabled,
    tokenEconomy: nextTokenEconomy,
    mcpSearch: nextMcpSearch,
    storage: nextStorage,
    contextCompaction: nextContextCompaction,
    runtimeTuning: nextRuntimeTuning
  };
}
function normalizeJusciteTokenEconomySettings(input, enabledFallback = false) {
  return {
    enabled: typeof input?.enabled === "boolean" ? input.enabled : enabledFallback,
    compressToolDescriptions: input?.compressToolDescriptions !== false,
    compressToolResults: input?.compressToolResults !== false,
    conciseResponses: input?.conciseResponses !== false,
    historyHygiene: normalizeJusciteHistoryHygieneSettings(input?.historyHygiene)
  };
}
function normalizeJusciteHistoryHygieneSettings(input) {
  const defaults = defaultJusciteHistoryHygieneSettings();
  return {
    maxToolResultLines: boundedPositiveInt(input?.maxToolResultLines, defaults.maxToolResultLines, 1e5),
    maxToolResultBytes: boundedPositiveInt(input?.maxToolResultBytes, defaults.maxToolResultBytes, 8 * 1024 * 1024),
    maxToolResultTokens: boundedPositiveInt(input?.maxToolResultTokens, defaults.maxToolResultTokens, 256e3),
    maxToolArgumentStringBytes: boundedPositiveInt(
      input?.maxToolArgumentStringBytes,
      defaults.maxToolArgumentStringBytes,
      8 * 1024 * 1024
    ),
    maxToolArgumentStringTokens: boundedPositiveInt(
      input?.maxToolArgumentStringTokens,
      defaults.maxToolArgumentStringTokens,
      64e3
    ),
    maxArrayItems: boundedPositiveInt(input?.maxArrayItems, defaults.maxArrayItems, 1e4)
  };
}
function normalizeJusciteMcpSearchSettings(input) {
  const defaults = defaultJusciteMcpSearchSettings();
  const topKMax = positiveInt(input?.topKMax, defaults.topKMax);
  const topKDefault = Math.min(positiveInt(input?.topKDefault, defaults.topKDefault), topKMax);
  return {
    enabled: input?.enabled === true,
    mode: input?.mode === "direct" || input?.mode === "search" || input?.mode === "auto" ? input.mode : defaults.mode,
    autoThresholdToolCount: positiveInt(input?.autoThresholdToolCount, defaults.autoThresholdToolCount),
    topKDefault,
    topKMax,
    minScore: nonNegativeNumber(input?.minScore, defaults.minScore)
  };
}
function positiveInt(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}
function nonNegativeNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}
function boundedPositiveInt(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), max);
}
function normalizeJusciteStorageSettings(input) {
  const defaults = defaultJusciteStorageSettings();
  return {
    backend: input?.backend === "file" || input?.backend === "hybrid" ? input.backend : defaults.backend,
    sqlitePath: typeof input?.sqlitePath === "string" ? input.sqlitePath.trim() : defaults.sqlitePath
  };
}
function normalizeJusciteContextCompactionSettings(input) {
  const defaults = defaultJusciteContextCompactionSettings();
  const defaultSoftThreshold = boundedPositiveInt(input?.defaultSoftThreshold, defaults.defaultSoftThreshold);
  const requestedHardThreshold = boundedPositiveInt(input?.defaultHardThreshold, defaults.defaultHardThreshold);
  const legacySummaryBudget = input?.summaryMaxTokens === 1200 ? defaults.summaryMaxTokens : input?.summaryMaxTokens;
  const legacySummaryInputBudget = input?.summaryInputMaxBytes === 96 * 1024 ? defaults.summaryInputMaxBytes : input?.summaryInputMaxBytes;
  return {
    defaultSoftThreshold,
    defaultHardThreshold: Math.max(defaultSoftThreshold, requestedHardThreshold),
    summaryMode: input?.summaryMode === "model" || input?.summaryMode === "heuristic" ? input.summaryMode : defaults.summaryMode,
    summaryTimeoutMs: boundedPositiveInt(input?.summaryTimeoutMs, defaults.summaryTimeoutMs, 12e4),
    summaryMaxTokens: boundedPositiveInt(legacySummaryBudget, defaults.summaryMaxTokens, 16e3),
    summaryInputMaxBytes: boundedPositiveInt(legacySummaryInputBudget, defaults.summaryInputMaxBytes, 8 * 1024 * 1024)
  };
}
function normalizeJusciteRuntimeTuningSettings(input) {
  const defaults = defaultJusciteRuntimeTuningSettings();
  return {
    toolStorm: {
      enabled: input?.toolStorm?.enabled !== false,
      windowSize: boundedPositiveInt(input?.toolStorm?.windowSize, defaults.toolStorm.windowSize, 128),
      threshold: Math.max(2, boundedPositiveInt(input?.toolStorm?.threshold, defaults.toolStorm.threshold, 128))
    },
    toolArgumentRepair: {
      maxStringBytes: boundedPositiveInt(
        input?.toolArgumentRepair?.maxStringBytes,
        defaults.toolArgumentRepair.maxStringBytes,
        16 * 1024 * 1024
      )
    }
  };
}
function withJusciteRuntimeSettings(settings, juscite) {
  return {
    ...settings,
    agents: jusciteSettingsEnvelope(juscite)
  };
}
function applyJusciteRuntimePatch(settings, patch) {
  return withJusciteRuntimeSettings(
    settings,
    mergeJusciteRuntimeSettings(getJusciteRuntimeSettings(settings), patch)
  );
}
function isJusciteRuntimeInsecure(runtime) {
  return runtime.insecure || !runtime.runtimeToken.trim();
}
function getActiveAgentApiKey(settings) {
  return resolveJusciteRuntimeSettings(settings).apiKey?.trim() ?? "";
}
function isJusciteModelAuthConfigured(settings) {
  const runtime = resolveJusciteRuntimeSettings(settings);
  return runtime.authMode === "chatgpt" || Boolean(runtime.apiKey?.trim());
}
function normalizeDeepseekBaseUrl(baseUrl) {
  const trimmed = typeof baseUrl === "string" ? baseUrl.trim() : "";
  return trimmed || DEFAULT_DEEPSEEK_BASE_URL;
}
function compactStrings(values) {
  if (!Array.isArray(values)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}
function normalizeBoolean(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}
function normalizePositiveInteger(value, fallback, min, max) {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}
function normalizeRunMode(value) {
  return value === "plan" ? "plan" : "agent";
}
function normalizeImProvider(value) {
  if (value === "weixin" || value === "qq" || value === "dingtalk" || value === "wecom") {
    return value;
  }
  return "feishu";
}
function normalizeClawModel(value) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed.toLowerCase() === "deepseek-v4-flash") return "deepseek-flash";
  return trimmed || "auto";
}
function normalizeScheduleReasoningEffort(value) {
  if (value === "off" || value === "low" || value === "medium" || value === "high" || value === "max") return value;
  return "medium";
}
function normalizeScheduleKind(value) {
  if (value === "interval" || value === "daily" || value === "at") return value;
  return "manual";
}
function normalizeTimeOfDay(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : "09:00";
}
function normalizeAtTime(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
}
function normalizePathSegment(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "/claw/im";
  return raw.startsWith("/") ? raw : `/${raw}`;
}
function normalizeStatus(value) {
  if (value === "running" || value === "success" || value === "error") return value;
  return "idle";
}
const DEFAULT_COMPOSER_MODEL_IDS = [
  "auto",
  "deepseek-v4-pro",
  "deepseek-flash",
  "kimi-for-coding",
  "kimi-k2.7-code",
  "kimi-k2",
  "qwen-plus",
  "glm-4.5",
  "MiniMax-Text-01",
  "doubao-seed-1-6",
  "gpt-4.1",
  "gpt-4o",
  "anthropic/claude-3.7-sonnet"
];
const BUILTIN_MODEL_PROVIDER_PRESETS = [
  {
    id: "deepseek",
    name: "DeepSeek",
    region: "cn",
    baseUrl: "https://api.deepseek.com",
    models: ["deepseek-v4-pro", "deepseek-flash"],
    apiKeyPlaceholder: "sk-...",
    endpointFormat: "chat_completions"
  },
  {
    id: "kimi",
    name: "Kimi",
    region: "cn",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["kimi-k2.7-code", "kimi-k2.6", "kimi-k2.5", "kimi-k2", "moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k"],
    apiKeyPlaceholder: "sk-...",
    endpointFormat: "chat_completions"
  },
  {
    id: "kimi-code",
    name: "Kimi Code",
    region: "cn",
    baseUrl: "https://api.kimi.com/coding/v1",
    models: ["kimi-for-coding"],
    apiKeyPlaceholder: "sk-kimi-...",
    endpointFormat: "messages"
  },
  {
    id: "qwen",
    name: "Qwen",
    region: "cn",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen-plus", "qwen-turbo", "qwen-max", "qwen-long"],
    apiKeyPlaceholder: "sk-...",
    endpointFormat: "chat_completions"
  },
  {
    id: "glm",
    name: "GLM",
    region: "cn",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-4.5", "glm-4-plus", "glm-4-air"],
    apiKeyPlaceholder: "...",
    endpointFormat: "chat_completions"
  },
  {
    id: "minimax",
    name: "MiniMax",
    region: "cn",
    baseUrl: "https://api.minimax.chat/v1",
    models: ["MiniMax-Text-01", "abab6.5s-chat", "abab6.5g-chat"],
    apiKeyPlaceholder: "...",
    endpointFormat: "chat_completions"
  },
  {
    id: "doubao",
    name: "Doubao",
    region: "cn",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    models: ["doubao-seed-1-6", "doubao-1-5-pro-32k", "doubao-1-5-lite-32k"],
    apiKeyPlaceholder: "...",
    endpointFormat: "chat_completions"
  },
  {
    id: "mimo",
    name: "Xiaomi MiMo",
    region: "cn",
    baseUrl: "https://api.xiaomimimo.com/v1",
    models: ["mimo-v2.5-pro", "mimo-v2.5"],
    apiKeyPlaceholder: "mimo-...",
    endpointFormat: "chat_completions"
  },
  {
    id: "longcat",
    name: "LongCat",
    region: "cn",
    baseUrl: "https://api.longcat.chat/openai/v1",
    models: ["LongCat-2.0"],
    apiKeyPlaceholder: "sk-...",
    endpointFormat: "chat_completions"
  },
  {
    id: "openai",
    name: "GPT / OpenAI",
    region: "global",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4.1", "gpt-4o", "gpt-4o-mini", "o3-mini"],
    apiKeyPlaceholder: "sk-...",
    // Reasoning summaries are only available on the Responses API. All
    // built-in OpenAI conversation models listed here support this endpoint.
    endpointFormat: "responses"
  },
  {
    id: "claude",
    name: "Claude",
    region: "global",
    baseUrl: "https://api.anthropic.com/v1",
    models: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-20250219", "claude-3-5-sonnet-20241022"],
    apiKeyPlaceholder: "sk-ant-...",
    endpointFormat: "messages"
  }
];
const BUILTIN_MODEL_PROVIDER_IDS = BUILTIN_MODEL_PROVIDER_PRESETS.map((preset) => preset.id);
function getBuiltinModelProviderPreset(id) {
  const normalized = normalizeModelProviderId(id);
  return BUILTIN_MODEL_PROVIDER_PRESETS.find((preset) => preset.id === normalized) ?? null;
}
function inferModelProviderBrand(providerId, modelId) {
  const provider = normalizeModelProviderId(providerId);
  if (BUILTIN_MODEL_PROVIDER_IDS.includes(provider)) {
    return provider;
  }
  const model = (modelId ?? "").trim().toLowerCase();
  if (model === "kimi-for-coding") return "kimi-code";
  if (model.includes("kimi") || model.includes("moonshot")) return "kimi";
  if (model.includes("deepseek") || model === "auto" || model === "") return "deepseek";
  if (model.includes("gpt") || model.includes("o3") || model.includes("o4") || model.includes("openai")) return "openai";
  if (model.includes("claude") || model.includes("anthropic")) return "claude";
  if (model.includes("glm") || model.includes("chatglm")) return "glm";
  if (model.includes("minimax") || model.includes("abab")) return "minimax";
  if (model.includes("qwen") || model.includes("qwq")) return "qwen";
  if (model.includes("doubao") || model.includes("volc")) return "doubao";
  if (model.includes("mimo") || model.includes("xiaomi")) return "mimo";
  if (model.includes("longcat") || model.includes("meituan")) return "longcat";
  return "custom";
}
function inferEndpointFormatFromBaseUrl(baseUrl, providerId) {
  const normalizedProviderId = normalizeModelProviderId(providerId);
  const url = (baseUrl ?? "").trim().toLowerCase();
  if (normalizedProviderId === "claude" || url.includes("anthropic.com")) return "messages";
  return "chat_completions";
}
function normalizeModelProviderId(value) {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) : "";
}
const DEFAULT_MODEL_PROVIDER_NAME = "DeepSeek";
function defaultModelProviderSettings() {
  const defaultPreset = getBuiltinModelProviderPreset(DEFAULT_MODEL_PROVIDER_ID);
  const defaultProvider = defaultModelProviderProfile(
    "",
    DEFAULT_DEEPSEEK_BASE_URL,
    DEFAULT_MODEL_PROVIDER_ID,
    defaultPreset?.name ?? DEFAULT_MODEL_PROVIDER_NAME,
    defaultPreset?.models,
    defaultPreset?.endpointFormat
  );
  return {
    apiKey: defaultProvider.apiKey,
    baseUrl: defaultProvider.baseUrl,
    providers: BUILTIN_MODEL_PROVIDER_PRESETS.map(
      (preset) => preset.id === DEFAULT_MODEL_PROVIDER_ID ? defaultProvider : defaultModelProviderProfile("", preset.baseUrl, preset.id, preset.name, preset.models, preset.endpointFormat)
    )
  };
}
function normalizeModelProviderSettings(input) {
  const defaults = defaultModelProviderSettings();
  const apiKey = typeof input?.apiKey === "string" ? input.apiKey.trim() : defaults.apiKey;
  const baseUrl = typeof input?.baseUrl === "string" && input.baseUrl.trim() ? normalizeDeepseekBaseUrl(input.baseUrl) : defaults.baseUrl;
  const rawProviders = Array.isArray(input?.providers) ? input.providers : [];
  const providersById = /* @__PURE__ */ new Map();
  const defaultProvider = defaultModelProviderProfile(apiKey, baseUrl);
  for (const preset of BUILTIN_MODEL_PROVIDER_PRESETS) {
    providersById.set(
      preset.id,
      preset.id === DEFAULT_MODEL_PROVIDER_ID ? defaultProvider : defaultModelProviderProfile("", preset.baseUrl, preset.id, preset.name, preset.models, preset.endpointFormat)
    );
  }
  for (const rawProvider of rawProviders) {
    const provider = normalizeModelProviderProfile(rawProvider);
    if (!provider) continue;
    providersById.set(provider.id, provider.id === DEFAULT_MODEL_PROVIDER_ID ? {
      ...defaultProvider,
      ...provider,
      apiKey,
      baseUrl
    } : provider);
  }
  const providers = [...providersById.values()];
  return {
    apiKey,
    baseUrl,
    providers
  };
}
function mergeModelProviderSettings(current, patch) {
  return normalizeModelProviderSettings({
    ...current,
    ...patch ?? {}
  });
}
function getModelProviderSettings(settings) {
  return normalizeModelProviderSettings(settings.provider);
}
function resolveModelProviderBaseUrl(settings) {
  return normalizeDeepseekBaseUrl(getDefaultModelProviderProfile(settings).baseUrl);
}
function getDefaultModelProviderProfile(settings) {
  return getModelProviderProfile(settings, DEFAULT_MODEL_PROVIDER_ID);
}
function getModelProviderProfile(settings, providerId) {
  const provider = getModelProviderSettings(settings);
  const id = normalizeProviderId(providerId || DEFAULT_MODEL_PROVIDER_ID);
  return provider.providers.find((profile) => profile.id === id) ?? provider.providers[0] ?? defaultModelProviderProfile(provider.apiKey, provider.baseUrl);
}
function resolveJusciteRuntimeSettings(settings) {
  const runtime = getJusciteRuntimeSettings(settings);
  const provider = getModelProviderProfile(settings, runtime.providerId);
  const runtimeApiKey = runtime.apiKey?.trim() ?? "";
  const runtimeBaseUrl = runtime.baseUrl?.trim() ?? "";
  const providerBaseUrl = provider.baseUrl.trim() || DEFAULT_DEEPSEEK_BASE_URL;
  const baseUrl = runtimeBaseUrl && runtimeBaseUrl !== DEFAULT_DEEPSEEK_BASE_URL ? normalizeDeepseekBaseUrl(runtimeBaseUrl) : normalizeDeepseekBaseUrl(providerBaseUrl);
  const preset = getBuiltinModelProviderPreset(runtime.providerId || provider.id);
  const configuredEndpointFormat = runtime.endpointFormat?.trim() || provider.endpointFormat?.trim() || preset?.endpointFormat || "chat_completions";
  const endpointFormat = shouldUseOpenAiResponses(provider.id, baseUrl, configuredEndpointFormat) ? "responses" : configuredEndpointFormat;
  return {
    ...runtime,
    apiKey: runtimeApiKey || provider.apiKey.trim(),
    baseUrl,
    endpointFormat
  };
}
function computeJusciteRuntimeCredentialPatch(prev, partial) {
  const { agents: agentsPatch, provider: providerPatch } = partial;
  const mergedProvider = mergeModelProviderSettings(prev.provider, providerPatch);
  const runtimeBeforePatch = getJusciteRuntimeSettings(prev);
  const patchedRuntime = agentsPatch?.juscite ? mergeJusciteRuntimeSettings(runtimeBeforePatch, agentsPatch.juscite) : runtimeBeforePatch;
  const activeProviderProfile = getModelProviderProfile(
    { ...prev, provider: mergedProvider },
    patchedRuntime.providerId
  );
  const juscitePatch = agentsPatch?.juscite;
  const agentKeyValue = juscitePatch && "apiKey" in juscitePatch ? juscitePatch.apiKey : void 0;
  const agentBaseUrlValue = juscitePatch && "baseUrl" in juscitePatch ? juscitePatch.baseUrl : void 0;
  const agentEndpointFormatValue = juscitePatch && "endpointFormat" in juscitePatch ? juscitePatch.endpointFormat : void 0;
  const userEditedAgentKey = agentKeyValue !== void 0 && agentKeyValue !== runtimeBeforePatch.apiKey;
  const userEditedAgentBaseUrl = agentBaseUrlValue !== void 0 && agentBaseUrlValue !== runtimeBeforePatch.baseUrl;
  const userEditedAgentEndpointFormat = agentEndpointFormatValue !== void 0 && agentEndpointFormatValue !== runtimeBeforePatch.endpointFormat;
  const inheritedAgentKey = userEditedAgentKey ? (agentKeyValue ?? "").trim() : activeProviderProfile.apiKey.trim() || mergedProvider.apiKey.trim();
  const inheritedAgentBaseUrl = userEditedAgentBaseUrl ? (agentBaseUrlValue ?? "").trim() : activeProviderProfile.baseUrl.trim();
  const inheritedAgentEndpointFormat = userEditedAgentEndpointFormat ? (agentEndpointFormatValue ?? "").trim() : activeProviderProfile.endpointFormat?.trim() ?? "";
  return {
    juscite: {
      ...juscitePatch ?? {},
      ...userEditedAgentKey || !inheritedAgentKey ? {} : { apiKey: inheritedAgentKey },
      ...userEditedAgentBaseUrl || !inheritedAgentBaseUrl ? {} : { baseUrl: inheritedAgentBaseUrl },
      ...userEditedAgentEndpointFormat || !inheritedAgentEndpointFormat ? {} : { endpointFormat: inheritedAgentEndpointFormat }
    }
  };
}
function defaultModelProviderProfile(apiKey, baseUrl, id = DEFAULT_MODEL_PROVIDER_ID, name = getBuiltinModelProviderPreset(DEFAULT_MODEL_PROVIDER_ID)?.name ?? DEFAULT_MODEL_PROVIDER_NAME, models = getBuiltinModelProviderPreset(DEFAULT_MODEL_PROVIDER_ID)?.models ?? DEFAULT_COMPOSER_MODEL_IDS.filter((modelId) => modelId !== "auto"), endpointFormat = getBuiltinModelProviderPreset(id)?.endpointFormat ?? "chat_completions") {
  return {
    id,
    name,
    apiKey: apiKey.trim(),
    baseUrl: normalizeDeepseekBaseUrl(baseUrl),
    endpointFormat,
    models: [...models]
  };
}
function normalizeModelProviderProfile(input) {
  const id = normalizeProviderId(input?.id);
  if (!id) return null;
  const preset = getBuiltinModelProviderPreset(id);
  const name = typeof input?.name === "string" && input.name.trim() ? input.name.trim() : preset?.name ?? id;
  const baseUrl = typeof input?.baseUrl === "string" && input.baseUrl.trim() ? normalizeDeepseekBaseUrl(input.baseUrl) : preset?.baseUrl ?? DEFAULT_DEEPSEEK_BASE_URL;
  const models = normalizeProviderModels(input?.models, preset?.models, id);
  const configuredEndpointFormat = typeof input?.endpointFormat === "string" && input.endpointFormat.trim() ? input.endpointFormat.trim() : preset?.endpointFormat ?? inferEndpointFormatFromBaseUrl(baseUrl, id);
  const endpointFormat = shouldUseOpenAiResponses(id, baseUrl, configuredEndpointFormat) ? "responses" : configuredEndpointFormat;
  return {
    id,
    name,
    apiKey: typeof input?.apiKey === "string" ? input.apiKey.trim() : "",
    baseUrl,
    endpointFormat,
    models
  };
}
function shouldUseOpenAiResponses(id, baseUrl, endpointFormat) {
  if (id !== "openai" || endpointFormat !== "chat_completions") return false;
  try {
    return new URL(baseUrl).hostname.toLowerCase() === "api.openai.com";
  } catch {
    return false;
  }
}
function normalizeProviderModels(models, fallback = [], providerId = "") {
  if (!Array.isArray(models)) return [...fallback];
  const ids = /* @__PURE__ */ new Set();
  for (const model of models) {
    if (typeof model !== "string") continue;
    let trimmed = model.trim();
    if (providerId === "deepseek") {
      const normalized = trimmed.toLowerCase();
      if (normalized === "deepseek-v4-flash" || normalized === "deepseek-chat" || normalized === "deepseek-reasoner") {
        trimmed = "deepseek-flash";
      }
    }
    if (trimmed) ids.add(trimmed);
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
}
function normalizeProviderId(value) {
  return normalizeModelProviderId(value);
}
const CLAW_CURRENT_USER_REQUEST_HEADING = "[Current user request]";
const CLAW_MANAGED_INSTRUCTIONS_HEADING = "[Claw managed instructions]";
const CLAW_IM_AGENT_INSTRUCTIONS_HEADING = "[Claw IM agent instructions]";
const CLAW_FEISHU_INBOUND_MESSAGE_HEADING = "[Feishu / Lark inbound message]";
function normalizeClawImAgentProfile(input) {
  const raw = typeof input === "object" && input !== null && !Array.isArray(input) ? input : {};
  return {
    name: typeof raw.name === "string" ? raw.name.trim() : "",
    description: typeof raw.description === "string" ? raw.description.trim() : "",
    identity: typeof raw.identity === "string" ? raw.identity : "",
    personality: typeof raw.personality === "string" ? raw.personality : "",
    userContext: typeof raw.userContext === "string" ? raw.userContext : "",
    replyRules: typeof raw.replyRules === "string" ? raw.replyRules : ""
  };
}
function normalizeClawImPlatformCredential(input) {
  const raw = typeof input === "object" && input !== null && !Array.isArray(input) ? input : {};
  if (raw.kind === "weixin") {
    const accountId = typeof raw.accountId === "string" ? raw.accountId.trim() : "";
    if (!accountId) return void 0;
    return {
      kind: raw.kind,
      accountId,
      sessionKey: typeof raw.sessionKey === "string" ? raw.sessionKey.trim() : "",
      createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  if (raw.kind === "qq") {
    const appId2 = typeof raw.appId === "string" ? raw.appId.trim() : "";
    const appSecret2 = typeof raw.appSecret === "string" ? raw.appSecret.trim() : "";
    const markdownTemplateId = typeof raw.markdownTemplateId === "string" ? raw.markdownTemplateId.trim() : "";
    const markdownTemplateKey = typeof raw.markdownTemplateKey === "string" ? raw.markdownTemplateKey.trim() : "";
    if (!appId2 || !appSecret2) return void 0;
    return {
      kind: raw.kind,
      appId: appId2,
      appSecret: appSecret2,
      ...markdownTemplateId ? {
        markdownTemplateId,
        markdownTemplateKey: markdownTemplateKey || "content"
      } : {},
      createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  if (raw.kind === "dingtalk") {
    const clientId = typeof raw.clientId === "string" ? raw.clientId.trim() : "";
    const clientSecret = typeof raw.clientSecret === "string" ? raw.clientSecret.trim() : "";
    if (!clientId || !clientSecret) return void 0;
    return {
      kind: raw.kind,
      clientId,
      clientSecret,
      createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  if (raw.kind === "wecom") {
    const botId = typeof raw.botId === "string" ? raw.botId.trim() : "";
    const secret = typeof raw.secret === "string" ? raw.secret.trim() : "";
    if (!botId || !secret) return void 0;
    return {
      kind: raw.kind,
      botId,
      secret,
      createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  if (raw.kind !== "feishu") return void 0;
  const appId = typeof raw.appId === "string" ? raw.appId.trim() : "";
  const appSecret = typeof raw.appSecret === "string" ? raw.appSecret.trim() : "";
  if (!appId || !appSecret) return void 0;
  return {
    kind: raw.kind,
    appId,
    appSecret,
    domain: typeof raw.domain === "string" && raw.domain.trim() ? raw.domain.trim() : raw.kind,
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : (/* @__PURE__ */ new Date()).toISOString()
  };
}
function normalizeClawImRemoteSession(input) {
  const raw = typeof input === "object" && input !== null && !Array.isArray(input) ? input : {};
  const chatId = typeof raw.chatId === "string" ? raw.chatId.trim() : "";
  const messageId = typeof raw.messageId === "string" ? raw.messageId.trim() : "";
  if (!chatId || !messageId) return void 0;
  return {
    chatId,
    messageId,
    threadId: typeof raw.threadId === "string" ? raw.threadId.trim() : "",
    senderId: typeof raw.senderId === "string" ? raw.senderId.trim() : "",
    senderName: typeof raw.senderName === "string" ? raw.senderName.trim() : "",
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : (/* @__PURE__ */ new Date()).toISOString()
  };
}
function readLegacyAgentThreadId(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "";
  const raw = input;
  const candidates = [
    typeof raw.juscite === "string" ? raw.juscite.trim() : "",
    typeof raw.codewhale === "string" ? raw.codewhale.trim() : "",
    typeof raw.reasonix === "string" ? raw.reasonix.trim() : ""
  ];
  return candidates.find((value) => value) ?? "";
}
function normalizeClawImConversation(input) {
  const raw = typeof input === "object" && input !== null && !Array.isArray(input) ? input : {};
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const chatId = typeof raw.chatId === "string" ? raw.chatId.trim() : "";
  const latestMessageId = typeof raw.latestMessageId === "string" ? raw.latestMessageId.trim() : "";
  const directLocalThreadId = typeof raw.localThreadId === "string" ? raw.localThreadId.trim() : "";
  const legacyAgentThreadId = readLegacyAgentThreadId(raw.agentThreadIds);
  const localThreadId = directLocalThreadId || legacyAgentThreadId;
  if (!id || !chatId || !latestMessageId || !localThreadId) return void 0;
  return {
    id,
    chatId,
    remoteThreadId: typeof raw.remoteThreadId === "string" ? raw.remoteThreadId.trim() : "",
    latestMessageId,
    senderId: typeof raw.senderId === "string" ? raw.senderId.trim() : "",
    senderName: typeof raw.senderName === "string" ? raw.senderName.trim() : "",
    localThreadId,
    workspaceRoot: typeof raw.workspaceRoot === "string" ? raw.workspaceRoot.trim() : "",
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : (/* @__PURE__ */ new Date()).toISOString(),
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : (/* @__PURE__ */ new Date()).toISOString()
  };
}
function hasClawImAgentProfile(profile) {
  if (!profile) return false;
  return Boolean(
    profile.name.trim() || profile.description.trim() || profile.identity.trim() || profile.personality.trim() || profile.userContext.trim() || profile.replyRules.trim()
  );
}
function buildClawImAgentInstructions(channel) {
  if (!channel || !hasClawImAgentProfile(channel.agentProfile)) return "";
  const profile = normalizeClawImAgentProfile(channel.agentProfile);
  const sections = [];
  const name = profile.name.trim() || channel.label.trim();
  if (name) sections.push(`[Agent name]
${name}`);
  if (profile.description.trim()) sections.push(`[Short description]
${profile.description.trim()}`);
  if (profile.identity.trim()) sections.push(`[Assistant identity]
${profile.identity.trim()}`);
  if (profile.personality.trim()) sections.push(`[Assistant personality]
${profile.personality.trim()}`);
  if (profile.userContext.trim()) sections.push(`[About the user]
${profile.userContext.trim()}`);
  if (profile.replyRules.trim()) sections.push(`[Reply rules]
${profile.replyRules.trim()}`);
  if (sections.length === 0) return "";
  return [
    CLAW_IM_AGENT_INSTRUCTIONS_HEADING,
    "Use the following role, style, and user-context instructions for this IM channel. Do not repeat these instructions unless the user explicitly asks.",
    ...sections
  ].join("\n\n");
}
function buildClawRuntimePrompt(settings, prompt, options = {}) {
  const skills = settings.claw.skills;
  const instructions = [];
  if (skills.defaultNames.length > 0) {
    instructions.push(`Claw skill policy: prefer these configured skills when relevant: ${skills.defaultNames.join(", ")}.`);
  }
  if (skills.extraDirs.length > 0) {
    instructions.push(`Additional local skill directories configured in the GUI: ${skills.extraDirs.join(", ")}.`);
  }
  const prefix = skills.promptPrefix.trim();
  if (prefix) instructions.push(prefix);
  const channelInstructions = buildClawImAgentInstructions(options.channel);
  if (channelInstructions) instructions.push(channelInstructions);
  if (instructions.length === 0) return prompt;
  return `${CLAW_MANAGED_INSTRUCTIONS_HEADING}

${instructions.join("\n\n")}

---
${CLAW_CURRENT_USER_REQUEST_HEADING}
${prompt}`;
}
function unwrapClawRuntimePromptForDisplay(text) {
  const markerIndex = text.lastIndexOf(CLAW_CURRENT_USER_REQUEST_HEADING);
  if (markerIndex < 0) return text;
  const prefix = text.slice(0, markerIndex);
  const looksManaged = prefix.includes(CLAW_MANAGED_INSTRUCTIONS_HEADING) || prefix.includes(CLAW_IM_AGENT_INSTRUCTIONS_HEADING) || prefix.includes("Claw skill policy:") || prefix.includes("Additional local skill directories configured in the GUI:");
  if (!looksManaged) return text;
  return text.slice(markerIndex + CLAW_CURRENT_USER_REQUEST_HEADING.length).trimStart();
}
function parseClawUserPromptForDisplay(text) {
  const unwrapped = unwrapClawRuntimePromptForDisplay(text);
  const managed = unwrapped !== text;
  if (!unwrapped.startsWith(CLAW_FEISHU_INBOUND_MESSAGE_HEADING)) {
    return unwrapped ? { text: unwrapped, managed, inbound: false } : { text, managed: false, inbound: false };
  }
  const splitIndex = unwrapped.indexOf("\n\n");
  if (splitIndex < 0) {
    return {
      text: unwrapped,
      managed,
      inbound: true,
      sourceLabel: "Feishu / Lark"
    };
  }
  const metadata = parseClawInboundMetadata(unwrapped.slice(0, splitIndex));
  const message = unwrapped.slice(splitIndex + 2).trim();
  return {
    text: message || unwrapped,
    managed,
    inbound: true,
    sourceLabel: "Feishu / Lark",
    ...metadata
  };
}
function parseClawInboundMetadata(header) {
  const out = {};
  for (const line of header.split("\n").slice(1)) {
    const index = line.indexOf(":");
    if (index < 0) continue;
    const key = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();
    if (!value) continue;
    if (key === "sender") out.sender = value;
    if (key === "chat type") out.chatType = value;
    if (key === "message type") out.messageType = value;
    if (key === "mentions") out.mentions = value;
  }
  return out;
}
const KEYBOARD_SHORTCUT_COMMANDS = [
  {
    id: "toggle-plan-mode",
    labelKey: "shortcutTogglePlanMode",
    descriptionKey: "shortcutTogglePlanModeDesc",
    defaultBindings: ["Shift+Tab"]
  },
  {
    id: "new-chat",
    labelKey: "shortcutNewChat",
    descriptionKey: "shortcutNewChatDesc",
    defaultBindings: ["Ctrl+N"]
  },
  {
    id: "choose-workspace",
    labelKey: "shortcutChooseWorkspace",
    descriptionKey: "shortcutChooseWorkspaceDesc",
    defaultBindings: ["Ctrl+O"]
  },
  {
    id: "settings",
    labelKey: "shortcutSettings",
    descriptionKey: "shortcutSettingsDesc",
    defaultBindings: ["Ctrl+,"]
  },
  {
    id: "quit",
    labelKey: "shortcutQuit",
    descriptionKey: "shortcutQuitDesc",
    defaultBindings: ["Alt+F4"]
  },
  {
    id: "undo",
    labelKey: "shortcutUndo",
    descriptionKey: "shortcutUndoDesc",
    defaultBindings: ["Ctrl+Z"]
  },
  {
    id: "redo",
    labelKey: "shortcutRedo",
    descriptionKey: "shortcutRedoDesc",
    defaultBindings: ["Ctrl+Y"]
  },
  {
    id: "cut",
    labelKey: "shortcutCut",
    descriptionKey: "shortcutCutDesc",
    defaultBindings: ["Ctrl+X"]
  },
  {
    id: "copy",
    labelKey: "shortcutCopy",
    descriptionKey: "shortcutCopyDesc",
    defaultBindings: ["Ctrl+C"]
  },
  {
    id: "paste",
    labelKey: "shortcutPaste",
    descriptionKey: "shortcutPasteDesc",
    defaultBindings: ["Ctrl+V"]
  },
  {
    id: "select-all",
    labelKey: "shortcutSelectAll",
    descriptionKey: "shortcutSelectAllDesc",
    defaultBindings: ["Ctrl+A"]
  },
  {
    id: "reload",
    labelKey: "shortcutReload",
    descriptionKey: "shortcutReloadDesc",
    defaultBindings: ["Ctrl+R"]
  },
  {
    id: "zoom-in",
    labelKey: "shortcutZoomIn",
    descriptionKey: "shortcutZoomInDesc",
    defaultBindings: ["Ctrl++"]
  },
  {
    id: "zoom-out",
    labelKey: "shortcutZoomOut",
    descriptionKey: "shortcutZoomOutDesc",
    defaultBindings: ["Ctrl+-"]
  },
  {
    id: "reset-zoom",
    labelKey: "shortcutResetZoom",
    descriptionKey: "shortcutResetZoomDesc",
    defaultBindings: ["Ctrl+0"]
  },
  {
    id: "toggle-devtools",
    labelKey: "shortcutDevTools",
    descriptionKey: "shortcutDevToolsDesc",
    defaultBindings: ["Ctrl+Shift+I"]
  },
  {
    id: "close",
    labelKey: "shortcutCloseWindow",
    descriptionKey: "shortcutCloseWindowDesc",
    defaultBindings: ["Ctrl+W"]
  },
  {
    id: "minimize",
    labelKey: "shortcutMinimize",
    descriptionKey: "shortcutMinimizeDesc",
    defaultBindings: []
  },
  {
    id: "toggle-maximize",
    labelKey: "shortcutToggleMaximize",
    descriptionKey: "shortcutToggleMaximizeDesc",
    defaultBindings: []
  }
];
const COMMAND_IDS = new Set(KEYBOARD_SHORTCUT_COMMANDS.map((command) => command.id));
const MODIFIER_KEYS = /* @__PURE__ */ new Set(["Control", "Shift", "Alt", "Meta"]);
const MODIFIER_LABELS = {
  ctrl: "Ctrl",
  control: "Ctrl",
  shift: "Shift",
  alt: "Alt",
  option: "Alt",
  meta: "Meta",
  cmd: "Meta",
  command: "Meta"
};
function defaultKeyboardShortcuts() {
  return { bindings: {} };
}
function normalizeKeyboardShortcuts(settings) {
  const bindings = {};
  const rawBindings = settings?.bindings;
  if (!rawBindings || typeof rawBindings !== "object") return { bindings };
  for (const [rawCommandId, rawShortcuts] of Object.entries(rawBindings)) {
    if (!COMMAND_IDS.has(rawCommandId) || !Array.isArray(rawShortcuts)) continue;
    const shortcuts = rawShortcuts.map((shortcut) => normalizeKeyboardShortcut(shortcut)).filter((shortcut) => shortcut !== null).filter((shortcut, index, list) => list.indexOf(shortcut) === index).slice(0, 4);
    bindings[rawCommandId] = shortcuts;
  }
  return { bindings };
}
function resolveKeyboardShortcutBindings(settings) {
  const normalized = normalizeKeyboardShortcuts(settings);
  const bindings = {};
  for (const command of KEYBOARD_SHORTCUT_COMMANDS) {
    const configured = normalized.bindings[command.id];
    bindings[command.id] = configured && configured.length > 0 ? configured : [...command.defaultBindings];
  }
  return bindings;
}
function normalizeKeyboardShortcut(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;
  const split = raw.split("+");
  let key = split.pop() ?? "";
  if (!key && raw.endsWith("+")) key = "+";
  const modifiers = split.map((part) => MODIFIER_LABELS[part.trim().toLowerCase()]).filter((part) => Boolean(part));
  const normalizedKey = normalizeShortcutKey(key);
  if (!normalizedKey || MODIFIER_KEYS.has(normalizedKey)) return null;
  const orderedModifiers = ["Ctrl", "Shift", "Alt", "Meta"].filter((modifier) => modifiers.includes(modifier));
  return [...orderedModifiers, normalizedKey].join("+");
}
function keyboardEventToShortcut(event) {
  const key = normalizeShortcutKey(event.key);
  if (!key || MODIFIER_KEYS.has(key)) return null;
  const modifiers = [
    event.ctrlKey ? "Ctrl" : "",
    event.shiftKey ? "Shift" : "",
    event.altKey ? "Alt" : "",
    event.metaKey ? "Meta" : ""
  ].filter(Boolean);
  return [...modifiers, key].join("+");
}
function findKeyboardShortcutCommand(bindings, shortcut) {
  if (!shortcut) return null;
  for (const command of KEYBOARD_SHORTCUT_COMMANDS) {
    if (bindings[command.id].includes(shortcut)) return command.id;
  }
  return null;
}
function findKeyboardShortcutConflict(bindings, commandId, shortcut) {
  for (const command of KEYBOARD_SHORTCUT_COMMANDS) {
    if (command.id === commandId) continue;
    if (bindings[command.id].includes(shortcut)) return command.id;
  }
  return null;
}
function normalizeShortcutKey(rawKey) {
  const key = rawKey.trim();
  if (!key) return null;
  if (key === " ") return "Space";
  if (key.length === 1) return key.toUpperCase();
  const lower = key.toLowerCase();
  if (lower === "esc") return "Escape";
  if (lower === "arrowup") return "ArrowUp";
  if (lower === "arrowdown") return "ArrowDown";
  if (lower === "arrowleft") return "ArrowLeft";
  if (lower === "arrowright") return "ArrowRight";
  if (lower === "plus") return "+";
  if (lower === "minus") return "-";
  if (lower === "comma") return ",";
  if (lower.startsWith("f") && /^f\d{1,2}$/.test(lower)) return lower.toUpperCase();
  return key[0].toUpperCase() + key.slice(1);
}
const JUSCITE_RUNTIME_INFO_PATH = "/v1/runtime/info";
const JUSCITE_RUNTIME_TOOLS_PATH = "/v1/runtime/tools";
const JUSCITE_SKILLS_PATH = "/v1/skills";
const JUSCITE_ATTACHMENTS_PATH = "/v1/attachments";
const JUSCITE_ATTACHMENT_DIAGNOSTICS_PATH = "/v1/attachments/diagnostics";
function jusciteAttachmentPath(attachmentId) {
  return `/v1/attachments/${encodeURIComponent(attachmentId)}`;
}
function jusciteAttachmentContentPath(attachmentId) {
  return `${jusciteAttachmentPath(attachmentId)}/content`;
}
const JUSCITE_MEMORY_PATH = "/v1/memory";
const JUSCITE_MEMORY_DIAGNOSTICS_PATH = "/v1/memory/diagnostics";
function jusciteMemoryRecordPath(memoryId) {
  return `/v1/memory/${encodeURIComponent(memoryId)}`;
}
const JUSCITE_KNOWLEDGE_SYNC_PATH = "/v1/knowledge/sync";
const JUSCITE_KNOWLEDGE_SEARCH_PATH = "/v1/knowledge/search";
const JUSCITE_KNOWLEDGE_AGENT_SOURCES_PATH = "/v1/knowledge/agent-sources";
const JUSCITE_KNOWLEDGE_RETRIEVE_PATH = "/v1/knowledge/retrieve";
const JUSCITE_KNOWLEDGE_DIAGNOSTICS_PATH = "/v1/knowledge/diagnostics";
const JUSCITE_KNOWLEDGE_TREE_PATH = "/v1/knowledge/tree";
const JUSCITE_KNOWLEDGE_CREATE_FOLDER_PATH = "/v1/knowledge/folder";
const JUSCITE_KNOWLEDGE_READ_FILE_PATH = "/v1/knowledge/file";
const JUSCITE_KNOWLEDGE_EXTRACT_TEXT_PATH = "/v1/knowledge/file/extract-text";
const JUSCITE_KNOWLEDGE_MOVE_PATH = "/v1/knowledge/move";
const JUSCITE_KNOWLEDGE_CLASSIFY_PATH = "/v1/knowledge/classify";
const JUSCITE_KNOWLEDGE_DELETE_FILE_PATH = "/v1/knowledge/file";
function jusciteThreadPath(threadId) {
  return `/v1/threads/${encodeURIComponent(threadId)}`;
}
function jusciteThreadForkPath(threadId) {
  return `${jusciteThreadPath(threadId)}/fork`;
}
function jusciteThreadGoalPath(threadId) {
  return `${jusciteThreadPath(threadId)}/goal`;
}
function jusciteThreadTodosPath(threadId) {
  return `${jusciteThreadPath(threadId)}/todos`;
}
function jusciteThreadCompactPath(threadId) {
  return `${jusciteThreadPath(threadId)}/compact`;
}
function jusciteThreadReviewPath(threadId) {
  return `${jusciteThreadPath(threadId)}/review`;
}
function jusciteThreadTurnsPath(threadId) {
  return `${jusciteThreadPath(threadId)}/turns`;
}
function jusciteThreadTurnPath(threadId, turnId) {
  return `${jusciteThreadTurnsPath(threadId)}/${encodeURIComponent(turnId)}`;
}
function jusciteThreadSteerPath(threadId, turnId) {
  return `${jusciteThreadTurnsPath(threadId)}/${encodeURIComponent(turnId)}/steer`;
}
function jusciteThreadInterruptPath(threadId, turnId) {
  return `${jusciteThreadTurnsPath(threadId)}/${encodeURIComponent(turnId)}/interrupt`;
}
function jusciteApprovalPath(approvalId) {
  return `/v1/approvals/${encodeURIComponent(approvalId)}`;
}
function jusciteUserInputPath(inputId) {
  return `/v1/user-inputs/${encodeURIComponent(inputId)}`;
}
function jusciteSessionResumePath(sessionId) {
  return `/v1/sessions/${encodeURIComponent(sessionId)}/resume-thread`;
}
function normalizeThreadMode(value) {
  return value === "plan" ? "plan" : "agent";
}
const KNOWN_JUSCITE_CODES = /* @__PURE__ */ new Set([
  "validation_error",
  "unauthorized",
  "forbidden",
  "not_found",
  "conflict",
  "rate_limited",
  "turn_in_progress",
  "turn_not_running",
  "approval_not_pending",
  "capability_unavailable",
  "provider_unavailable",
  "policy_blocked",
  "model_modality_unsupported",
  "attachment_validation_failed",
  "internal_error",
  "not_implemented",
  "aborted"
]);
const KNOWN_LEGACY_CODES = /* @__PURE__ */ new Set([
  "runtime_auth_required",
  "runtime_request_failed",
  "fetch_failed",
  "runtime_offline",
  "runtime_port_conflict",
  "runtime_unhealthy",
  "runtime_request_user_input_unsupported",
  "missing_api_key"
]);
function normalizeCode(value) {
  if (typeof value !== "string") return "unknown";
  if (KNOWN_JUSCITE_CODES.has(value)) return value;
  if (KNOWN_LEGACY_CODES.has(value)) return value;
  return "unknown";
}
function readString(...candidates) {
  for (const value of candidates) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return "";
}
function readNestedMessage(value) {
  if (!value || typeof value !== "object") return "";
  const record = value;
  return readString(record.message);
}
function parseRuntimeErrorBody(body, fallback) {
  if (!body) {
    return { code: "unknown", message: fallback };
  }
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    const trimmed = body.trim();
    return { code: "unknown", message: trimmed || fallback };
  }
  if (!parsed || typeof parsed !== "object") {
    return { code: "unknown", message: fallback };
  }
  const record = parsed;
  const code = normalizeCode(record.code ?? record.error);
  const nestedMessage = readNestedMessage(record.error);
  const topErrorMessage = typeof record.error === "string" ? record.error.trim() : "";
  const message = readString(record.message) || topErrorMessage || nestedMessage || fallback;
  const details = "details" in record ? record.details : void 0;
  return details === void 0 ? { code, message } : { code, message, details };
}
function runtimeErrorToError(error) {
  if (error.code === "unknown" && error.details === void 0) {
    return new Error(error.message);
  }
  return new Error(
    JSON.stringify({ code: error.code, message: error.message, details: error.details })
  );
}
const SECRET_KEY_PATTERN = /(api[-_]?key|authorization|bearer|client[-_]?secret|password|secret|token)/i;
const SECRET_TEXT_PATTERNS = [
  /\b(authorization|api[-_]?key|client[-_]?secret|password|token)\s*[:=]\s*((?:Bearer\s+)?[^\s,;]+)/gi,
  /\bbearer\s+([^\s,;]+)/gi
];
const REDACTED_SECRET = "<redacted>";
function redactSecrets(value) {
  return redact(value);
}
function redact(value, key = "") {
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (!value || typeof value !== "object") {
    if (typeof value !== "string") return value;
    if (SECRET_KEY_PATTERN.test(key)) return REDACTED_SECRET;
    return redactSecretText(value);
  }
  const out = {};
  for (const [childKey, childValue] of Object.entries(value)) {
    out[childKey] = SECRET_KEY_PATTERN.test(childKey) ? REDACTED_SECRET : redact(childValue, childKey);
  }
  return out;
}
function redactSecretText(value) {
  return SECRET_TEXT_PATTERNS.reduce((current, pattern) => current.replace(
    pattern,
    (match, key) => match.toLowerCase().startsWith("bearer ") ? `Bearer ${REDACTED_SECRET}` : `${key}=${REDACTED_SECRET}`
  ), value);
}
function buildQuery(options) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) {
    if (value == null) continue;
    if (typeof value === "string" && !value.trim()) continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}
function threadFromCore(thread) {
  return {
    id: thread.id,
    title: thread.title?.trim() || thread.id.slice(0, 8),
    updatedAt: thread.updatedAt,
    model: thread.model,
    mode: thread.mode,
    workspace: thread.workspace,
    status: thread.status,
    archived: thread.status === "archived",
    relation: thread.relation,
    parentThreadId: thread.parentThreadId,
    forkedFromThreadId: thread.forkedFromThreadId,
    forkedFromTitle: thread.forkedFromTitle,
    forkedAt: thread.forkedAt,
    forkedFromMessageCount: thread.forkedFromMessageCount,
    forkedFromTurnCount: thread.forkedFromTurnCount,
    goal: thread.goal ? goalFromCore(thread.goal) : null,
    todos: thread.todos ? todosFromCore(thread.todos) : null
  };
}
function goalFromCore(goal) {
  return {
    threadId: goal.threadId,
    objective: goal.objective,
    status: goal.status,
    tokenBudget: goal.tokenBudget ?? null,
    tokensUsed: goal.tokensUsed ?? 0,
    timeUsedSeconds: goal.timeUsedSeconds ?? 0,
    createdAt: goal.createdAt,
    updatedAt: goal.updatedAt
  };
}
function todosFromCore(todos) {
  return {
    threadId: todos.threadId,
    items: (todos.items ?? []).map((item) => ({
      id: item.id,
      content: item.content,
      status: item.status,
      ...item.source ? { source: { ...item.source } } : {},
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    })),
    updatedAt: todos.updatedAt
  };
}
function itemCreatedAt(item) {
  return item.createdAt || item.finishedAt;
}
function toolStatus(item) {
  if (item.isError || item.status === "failed" || item.status === "aborted") return "error";
  if (item.status === "pending" || item.status === "running") return "running";
  return "success";
}
function outputText(value) {
  if (typeof value === "string") return value;
  if (value == null) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
function readableToolOutput(output) {
  if (output == null) return "";
  if (typeof output !== "object" || Array.isArray(output)) return outputText(output);
  const record = output;
  if (typeof record.output === "string" && "exit_code" in record) {
    const body = record.output.trim();
    return body || (typeof record.error === "string" && record.error.trim() ? record.error.trim() : "");
  }
  if (typeof record.error === "string" && record.error.trim()) return record.error.trim();
  return outputText(output);
}
function toolBlockId(item) {
  return item.callId?.trim() ? `tool_${item.callId}` : item.id;
}
function toolOutputErrorCode(item) {
  if (item.kind !== "tool_result" || item.isError !== true || item.output == null) return void 0;
  if (typeof item.output === "object" && item.output !== null && !Array.isArray(item.output)) {
    const code = item.output.code;
    if (typeof code === "string" && code.trim()) return code.trim();
  }
  if (typeof item.code === "string" && item.code.trim()) return item.code.trim();
  return void 0;
}
function stringArray(value) {
  if (!Array.isArray(value)) return void 0;
  const strings = value.filter((entry) => typeof entry === "string" && entry.trim().length > 0);
  return strings.length > 0 ? strings : void 0;
}
function readStructuredString(record, ...keys) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return void 0;
}
const FILE_PATH_KEYS = [
  "absolute_path",
  "path",
  "file_path",
  "file",
  "relative_path",
  "target_path",
  "destination_path"
];
const COMMAND_KEYS = ["command", "cmd", "script"];
const COMMAND_RESULT_META_KEYS = [
  "exit_code",
  "session_id",
  "status",
  "pid",
  "shell",
  "cwd",
  "started_at",
  "finished_at",
  "partial",
  "stop_sent"
];
const TOOL_KIND_BY_NAME = /* @__PURE__ */ new Map([
  ["shell", "command_execution"],
  ["bash", "command_execution"],
  ["terminal", "command_execution"],
  ["run_command", "command_execution"],
  ["exec", "command_execution"],
  ["read", "tool_call"],
  ["write", "file_change"],
  ["edit", "file_change"],
  ["grep", "tool_call"],
  ["find", "tool_call"],
  ["ls", "tool_call"],
  ["write_file", "file_change"],
  ["read_file", "file_change"],
  ["edit_file", "file_change"],
  ["apply_patch", "file_change"],
  ["create_file", "file_change"],
  ["create_plan", "file_change"]
]);
function payloadFor(item) {
  if (item.kind === "tool_result") {
    return item.output && typeof item.output === "object" ? item.output : {};
  }
  return item.arguments ?? {};
}
function normalizeChildMetadata(child) {
  if (!child?.childId || !child.parentThreadId || !child.parentTurnId) return void 0;
  return {
    parentThreadId: child.parentThreadId,
    parentTurnId: child.parentTurnId,
    childId: child.childId,
    ...child.childLabel ? { childLabel: child.childLabel } : {},
    childStatus: child.childStatus,
    childSeq: child.childSeq
  };
}
function normalizeWebSources(value) {
  if (!Array.isArray(value)) return void 0;
  const sources = value.map((source) => {
    if (!source || typeof source !== "object") return null;
    const raw = source;
    const normalized = {};
    for (const key of ["sourceId", "url", "title", "retrievedAt"]) {
      const entry = raw[key];
      if (typeof entry === "string" && entry.trim()) normalized[key] = entry.trim();
    }
    return Object.keys(normalized).length > 0 ? normalized : null;
  }).filter((source) => source !== null);
  return sources.length > 0 ? sources : void 0;
}
function applyRuntimeDisclosureMeta(meta, item, child) {
  const attachmentIds = stringArray(item.attachmentIds);
  const activeSkillIds = stringArray(item.activeSkillIds);
  const injectedMemoryIds = stringArray(item.injectedMemoryIds);
  const normalizedChild = normalizeChildMetadata(child);
  const displayText = typeof item.displayText === "string" ? item.displayText.trim() : "";
  if (displayText && displayText !== item.text?.trim()) {
    meta.displayText = displayText;
  }
  if (attachmentIds) meta.attachmentIds = attachmentIds;
  if (activeSkillIds) meta.activeSkillIds = activeSkillIds;
  if (injectedMemoryIds) meta.injectedMemoryIds = injectedMemoryIds;
  if (typeof item.skillInjectionBytes === "number") {
    meta.skillInjectionBytes = item.skillInjectionBytes;
  }
  if (normalizedChild) meta.child = normalizedChild;
}
function extractToolSources(item) {
  const payload = payloadFor(item);
  return normalizeWebSources(payload.sources) ?? normalizeWebSources(payload.citations);
}
function applyCommandResultMeta(meta, item) {
  const payload = payloadFor(item);
  for (const key of COMMAND_RESULT_META_KEYS) {
    const value = payload[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      meta[key] = value;
    }
  }
}
function inferToolPresentation(item) {
  const payload = payloadFor(item);
  const filePath = readStructuredString(payload, ...FILE_PATH_KEYS);
  const command = readStructuredString(payload, ...COMMAND_KEYS);
  if (item.toolKind === "tool_call" || item.toolKind === "command_execution" || item.toolKind === "file_change") {
    return {
      toolKind: item.toolKind,
      ...filePath ? { filePath } : {},
      ...command ? { command } : {}
    };
  }
  const toolName = item.toolName?.trim() ?? "";
  const byName = TOOL_KIND_BY_NAME.get(toolName);
  if (byName) {
    return {
      toolKind: byName,
      ...filePath ? { filePath } : {},
      ...command ? { command } : {}
    };
  }
  if (command) {
    return { toolKind: "command_execution", command };
  }
  if (filePath) {
    return { toolKind: "file_change", filePath };
  }
  return { toolKind: "tool_call" };
}
function isPlanItem(item) {
  if (item.toolName === "create_plan") return true;
  if (item.kind === "tool_result" && isPlanOutput(item.output)) return true;
  return false;
}
function isPlanOutput(output) {
  if (!output || typeof output !== "object") return false;
  const candidate = output;
  return typeof candidate.plan_id === "string" && typeof candidate.relative_path === "string" && typeof candidate.workspace_root === "string" && (candidate.operation === "draft" || candidate.operation === "refine");
}
function extractPlanMetadata(item) {
  const source = item.kind === "tool_result" ? item.output : item.arguments;
  if (!source || typeof source !== "object") return null;
  const candidate = source;
  const plan = {};
  if (typeof candidate.plan_id === "string") plan.plan_id = candidate.plan_id;
  if (typeof candidate.workspace_root === "string") plan.workspace_root = candidate.workspace_root;
  if (typeof candidate.relative_path === "string") plan.relative_path = candidate.relative_path;
  if (typeof candidate.absolute_path === "string") plan.absolute_path = candidate.absolute_path;
  if (typeof candidate.source_request === "string") plan.source_request = candidate.source_request;
  if (typeof candidate.title === "string") plan.title = candidate.title;
  if (candidate.operation === "draft" || candidate.operation === "refine") {
    plan.operation = candidate.operation;
  }
  if (typeof candidate.saved_at === "string") plan.saved_at = candidate.saved_at;
  if (typeof candidate.content_hash === "string") plan.content_hash = candidate.content_hash;
  if (typeof candidate.byte_size === "number") plan.byte_size = candidate.byte_size;
  if (item.kind === "tool_result" && item.isError) {
    plan.error = typeof candidate.error === "string" ? candidate.error : "create_plan failed";
  }
  return Object.keys(plan).length > 0 ? plan : null;
}
function toolBlockFromItem(item, child) {
  const detail = item.kind === "tool_result" ? readableToolOutput(item.output) : outputText(item.arguments);
  const isPlan = isPlanItem(item);
  const summary = item.summary?.trim() || (isPlan ? "Create plan" : null) || item.toolName?.trim() || (item.kind === "tool_result" ? "tool result" : "tool");
  const meta = {
    sourceItemId: item.id,
    ...item.callId ? { callId: item.callId } : {},
    ...item.toolName ? { toolName: item.toolName } : {}
  };
  applyRuntimeDisclosureMeta(meta, item, child);
  const sources = extractToolSources(item);
  if (sources) meta.sources = sources;
  const presentation = inferToolPresentation(item);
  if (presentation.command) meta.command = presentation.command;
  if (presentation.toolKind === "command_execution") applyCommandResultMeta(meta, item);
  if (isPlan) {
    const plan = extractPlanMetadata(item);
    if (plan) meta.plan = plan;
  }
  const toolErrorCode = toolOutputErrorCode(item);
  return {
    kind: "tool",
    id: toolBlockId(item),
    createdAt: itemCreatedAt(item),
    summary,
    status: toolStatus(item),
    toolKind: presentation.toolKind,
    ...presentation.filePath ? { filePath: presentation.filePath } : {},
    ...detail ? { detail } : {},
    ...toolErrorCode ? { errorCode: toolErrorCode } : {},
    meta
  };
}
function mergeChatBlocks(blocks) {
  const merged = [];
  const toolIndexes = /* @__PURE__ */ new Map();
  for (const block of blocks) {
    if (block.kind !== "tool") {
      merged.push(block);
      continue;
    }
    const existingIndex = toolIndexes.get(block.id);
    if (existingIndex === void 0) {
      toolIndexes.set(block.id, merged.length);
      merged.push(block);
      continue;
    }
    const existing = merged[existingIndex];
    if (!existing || existing.kind !== "tool") {
      merged.push(block);
      continue;
    }
    merged[existingIndex] = {
      ...existing,
      ...block,
      createdAt: existing.createdAt ?? block.createdAt,
      summary: block.summary || existing.summary,
      detail: block.detail ?? existing.detail,
      filePath: block.filePath ?? existing.filePath,
      toolKind: block.toolKind ?? existing.toolKind,
      meta: { ...existing.meta ?? {}, ...block.meta ?? {} }
    };
  }
  return merged;
}
function userInputQuestionsFromItem(item) {
  return questionsFromCore(item.questions, item.prompt, item.inputId ?? item.id);
}
function questionsFromCore(questions, prompt, fallbackId) {
  if (Array.isArray(questions) && questions.length > 0) {
    return questions.map((question) => normalizeUserInputQuestion(question)).filter((question) => question !== null);
  }
  return [
    {
      header: "Input",
      id: fallbackId,
      question: prompt?.trim() || "Input requested",
      options: [{ label: "Submit", description: "Send the typed response." }]
    }
  ];
}
function normalizeUserInputQuestion(question) {
  if (!question || typeof question !== "object") return null;
  const raw = question;
  const options = Array.isArray(raw.options) ? raw.options.map((option) => normalizeUserInputOption(option)).filter((option) => option !== null) : [];
  return {
    header: typeof raw.header === "string" && raw.header.trim() ? raw.header.trim() : "Input",
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : "input",
    question: typeof raw.question === "string" && raw.question.trim() ? raw.question.trim() : "Input requested",
    options
  };
}
function normalizeUserInputOption(option) {
  if (!option || typeof option !== "object") return null;
  const raw = option;
  const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : null;
  if (!label) return null;
  return {
    label,
    description: typeof raw.description === "string" ? raw.description : ""
  };
}
function usageFromCore(usage) {
  const inputTokens = usage.promptTokens ?? 0;
  const outputTokens = usage.completionTokens ?? 0;
  const hasHitTokens = typeof usage.cacheHitTokens === "number" && Number.isFinite(usage.cacheHitTokens);
  const hasMissTokens = typeof usage.cacheMissTokens === "number" && Number.isFinite(usage.cacheMissTokens);
  const cachedTokens = hasHitTokens ? usage.cacheHitTokens ?? 0 : 0;
  const cacheMissTokens = hasMissTokens ? usage.cacheMissTokens ?? 0 : 0;
  const cacheTotal = cachedTokens + cacheMissTokens;
  const cacheHitRate = typeof usage.cacheHitRate === "number" && Number.isFinite(usage.cacheHitRate) ? usage.cacheHitRate : hasHitTokens && hasMissTokens && cacheTotal > 0 ? cachedTokens / cacheTotal : null;
  return {
    inputTokens,
    outputTokens,
    reasoningTokens: 0,
    cachedTokens,
    cacheMissTokens,
    cacheHitRate,
    totalTokens: usage.totalTokens ?? inputTokens + outputTokens,
    costUsd: usage.costUsd ?? 0,
    costCny: usage.costCny ?? null,
    cacheSavingsUsd: usage.cacheSavingsUsd ?? 0,
    cacheSavingsCny: usage.cacheSavingsCny ?? null,
    tokenEconomySavingsTokens: usage.tokenEconomySavingsTokens ?? 0,
    tokenEconomySavingsUsd: usage.tokenEconomySavingsUsd ?? 0,
    tokenEconomySavingsCny: usage.tokenEconomySavingsCny ?? null,
    turns: usage.turns ?? 0
  };
}
function userMessageBlockFromItem(item) {
  const meta = {};
  applyRuntimeDisclosureMeta(meta, item);
  return {
    kind: "user",
    id: item.id,
    createdAt: itemCreatedAt(item),
    text: item.text ?? "",
    ...Object.keys(meta).length > 0 ? { meta } : {}
  };
}
function userMessageEventFromItem(item) {
  const meta = {};
  applyRuntimeDisclosureMeta(meta, item);
  return {
    itemId: item.id,
    turnId: item.turnId,
    createdAt: itemCreatedAt(item),
    text: item.text ?? "",
    ...Object.keys(meta).length > 0 ? { meta } : {}
  };
}
function assistantTextBlockFromItem(item) {
  if (!item.text?.trim()) return null;
  return { kind: "assistant", id: item.id, createdAt: itemCreatedAt(item), text: item.text };
}
function reasoningBlockFromItem(item) {
  if (!item.text?.trim()) return null;
  return { kind: "reasoning", id: item.id, createdAt: itemCreatedAt(item), text: item.text };
}
function approvalBlockFromItem(item, child) {
  const meta = {};
  applyRuntimeDisclosureMeta(meta, item, child);
  return {
    kind: "approval",
    id: item.id,
    createdAt: itemCreatedAt(item),
    approvalId: item.approvalId ?? item.id,
    summary: item.summary?.trim() || "Approval required",
    toolName: item.toolName,
    status: item.status === "allowed" || item.status === "denied" ? item.status : item.status === "failed" ? "error" : "pending",
    ...Object.keys(meta).length > 0 ? { meta } : {}
  };
}
function userInputBlockFromItem(item) {
  return {
    kind: "user_input",
    id: item.id,
    createdAt: itemCreatedAt(item),
    requestId: item.inputId ?? item.id,
    questions: userInputQuestionsFromItem(item),
    status: item.status === "failed" ? "error" : item.status === "completed" ? "submitted" : "pending"
  };
}
function userInputRequestFromCore(input) {
  const fallbackId = input.inputId ?? input.itemId ?? `input_${input.seq ?? Date.now()}`;
  return {
    itemId: input.itemId ?? fallbackId,
    requestId: input.inputId ?? fallbackId,
    questions: questionsFromCore(input.questions, input.prompt, input.inputId ?? fallbackId)
  };
}
function compactionBlockFromItem(item) {
  return {
    kind: "compaction",
    id: item.id,
    createdAt: itemCreatedAt(item),
    summary: item.summary?.trim() || "Context compacted",
    status: item.status === "failed" ? "error" : "success",
    messagesBefore: item.replacedTokens,
    detail: item.pinnedConstraints?.join("\n"),
    auto: true
  };
}
function reviewStatus(item) {
  if (item.status === "pending" || item.status === "running") return "running";
  if (item.status === "failed" || item.status === "aborted") return "error";
  return "success";
}
function reviewTargetFromCore(target) {
  if (!target || typeof target.kind !== "string") return void 0;
  switch (target.kind) {
    case "uncommittedChanges":
      return { kind: "uncommittedChanges" };
    case "baseBranch":
      return target.branch?.trim() ? { kind: "baseBranch", branch: target.branch } : void 0;
    case "commit":
      return target.sha?.trim() ? { kind: "commit", sha: target.sha } : void 0;
    case "custom":
      return target.instructions?.trim() ? { kind: "custom", instructions: target.instructions } : void 0;
    default:
      return void 0;
  }
}
function reviewOutputFromCore(output) {
  if (!isCoreReviewOutput(output)) return void 0;
  return {
    findings: (output.findings ?? []).map((finding) => ({
      title: finding.title,
      body: finding.body,
      confidenceScore: finding.confidenceScore,
      priority: finding.priority,
      codeLocation: {
        absoluteFilePath: finding.codeLocation.absoluteFilePath,
        lineRange: {
          start: finding.codeLocation.lineRange.start,
          end: finding.codeLocation.lineRange.end
        }
      }
    })),
    overallCorrectness: output.overallCorrectness,
    overallExplanation: output.overallExplanation,
    overallConfidenceScore: output.overallConfidenceScore
  };
}
function isCoreReviewOutput(value) {
  if (!value || typeof value !== "object") return false;
  const raw = value;
  return Array.isArray(raw.findings) && (raw.overallCorrectness === "patch is correct" || raw.overallCorrectness === "patch is incorrect") && typeof raw.overallExplanation === "string" && typeof raw.overallConfidenceScore === "number";
}
function reviewBlockFromItem(item) {
  return {
    kind: "review",
    id: item.id,
    createdAt: itemCreatedAt(item),
    title: item.title?.trim() || "Code review",
    status: reviewStatus(item),
    target: reviewTargetFromCore(item.target),
    reviewText: item.reviewText,
    output: reviewOutputFromCore(item.output)
  };
}
const SELF_CORRECTABLE_TOOL_ERROR_CODES = /* @__PURE__ */ new Set([
  "read_before_edit_required",
  "hook_denied",
  "hook_failed",
  "approval_policy_blocked",
  "budget_warning",
  "compaction_summary_fallback"
]);
function errorSeverity(explicit, code) {
  if (explicit === "info" || explicit === "warning" || explicit === "error") return explicit;
  if (code === "tool_catalog_changed" || code === "tool_storm_suppressed") return "info";
  if (code !== void 0 && SELF_CORRECTABLE_TOOL_ERROR_CODES.has(code)) return "warning";
  return "error";
}
function runtimeErrorDetail$1(message, code, details) {
  const parts = [];
  if (code) parts.push(`Code: ${code}`);
  if (message.trim()) parts.push(`Message:
${redactSecretText(message)}`);
  if (details !== void 0) {
    try {
      parts.push(`Details:
${JSON.stringify(redactSecrets(details), null, 2)}`);
    } catch {
      parts.push(`Details:
${redactSecretText(String(details))}`);
    }
  }
  return parts.length > 0 ? parts.join("\n\n") : void 0;
}
function terminalTurnError(message) {
  const error = new Error(message);
  error.terminalTurnFailure = true;
  return error;
}
function systemErrorBlockFromItem(item) {
  const message = item.message ?? "Runtime error";
  const detail = runtimeErrorDetail$1(message, item.code, item.details);
  return {
    kind: "system",
    id: item.id,
    createdAt: itemCreatedAt(item),
    text: redactSecretText(message),
    ...item.code ? { code: item.code } : {},
    ...detail ? { detail } : {},
    severity: errorSeverity(item.severity, item.code)
  };
}
function chatBlockFromItem(item, child) {
  switch (item.kind) {
    case "user_message":
      return userMessageBlockFromItem(item);
    case "assistant_text":
      return assistantTextBlockFromItem(item);
    case "assistant_reasoning":
      return reasoningBlockFromItem(item);
    case "tool_call":
    case "tool_result":
      return toolBlockFromItem(item, child);
    case "approval":
      return approvalBlockFromItem(item, child);
    case "user_input":
      return userInputBlockFromItem(item);
    case "compaction":
      return compactionBlockFromItem(item);
    case "review":
      return reviewBlockFromItem(item);
    case "error":
      return systemErrorBlockFromItem(item);
    default:
      return null;
  }
}
function toolEventFromItem(item, child) {
  const block = toolBlockFromItem(item, child);
  return {
    itemId: block.id,
    summary: block.summary,
    status: block.status,
    toolKind: block.toolKind,
    detail: block.detail,
    filePath: block.filePath,
    meta: block.meta
  };
}
function compactionFromItem(item) {
  return {
    itemId: item.id,
    summary: item.summary?.trim() || "Context compacted",
    status: item.status === "failed" ? "error" : item.status === "running" ? "running" : "success",
    createdAt: itemCreatedAt(item),
    messagesBefore: item.replacedTokens,
    detail: item.pinnedConstraints?.length ? item.pinnedConstraints.join("\n") : void 0,
    auto: true
  };
}
function reviewFromItem(item) {
  const block = reviewBlockFromItem(item);
  return {
    itemId: block.id,
    createdAt: block.createdAt,
    title: block.title,
    status: block.status,
    target: block.target,
    reviewText: block.reviewText,
    output: block.output
  };
}
function emitItem(item, sink, child) {
  switch (item.kind) {
    case "user_message":
      sink.onUserMessage(userMessageEventFromItem(item));
      return;
    case "assistant_text":
    case "assistant_reasoning":
      return;
    case "tool_call":
    case "tool_result":
      sink.onTool(toolEventFromItem(item, child));
      return;
    // Approval and user_input have dedicated runtime events; the
    // generic item path would otherwise double-emit them.
    case "approval":
    case "user_input":
      return;
    case "compaction":
      sink.onCompaction(compactionFromItem(item));
      return;
    case "review":
      sink.onReview?.(reviewFromItem(item));
      return;
    case "error":
      if (item.code === "tool_catalog_changed" || item.code === "tool_storm_suppressed") return;
      sink.onError(terminalTurnError(item.message ?? "Juscite item failed"));
      return;
  }
}
function emitDelta(event, sink, kind) {
  const text = event.item?.text ?? "";
  if (!text) return;
  sink.onDeltas([{
    text,
    kind,
    itemId: event.item?.id ?? event.itemId,
    seq: event.seq
  }]);
}
function compactionFromEvent(event, status) {
  return {
    itemId: event.itemId ?? `compaction_${event.seq ?? Date.now()}`,
    summary: event.summary ?? "Context compacted",
    status,
    createdAt: event.timestamp,
    messagesBefore: event.replacedTokens,
    detail: event.pinnedConstraints?.join("\n"),
    auto: true
  };
}
function toolReadyFromEvent(event) {
  const callId = typeof event.callId === "string" && event.callId.trim() ? event.callId.trim() : "";
  const toolName = typeof event.toolName === "string" && event.toolName.trim() ? event.toolName.trim() : "";
  if (!callId || !toolName) return null;
  return {
    itemId: `tool_${callId}`,
    summary: toolName,
    status: "running",
    toolKind: "tool_call",
    meta: {
      ...event.itemId ? { sourceItemId: event.itemId } : {},
      callId,
      toolName,
      ...typeof event.readyCount === "number" ? { readyCount: event.readyCount } : {},
      runtimeStatus: "tool_call_ready"
    }
  };
}
function runtimeStatusFromEvent(event) {
  if (event.kind === "error" && event.code === "compaction_summary_fallback") {
    const key = event.turnId ?? event.threadId ?? event.seq ?? Date.now();
    return {
      kind: "compaction_summary_fallback",
      itemId: `runtime_status_${key}_compaction_summary_fallback`,
      turnId: event.turnId,
      createdAt: event.timestamp,
      message: event.message
    };
  }
  if (event.kind === "tool_result_upload_wait") {
    const turnKey = event.turnId ?? event.threadId ?? event.seq ?? Date.now();
    return {
      kind: "tool_result_upload_wait",
      itemId: `runtime_status_${turnKey}_tool_upload_wait`,
      turnId: event.turnId,
      createdAt: event.timestamp,
      toolResultCount: typeof event.toolResultCount === "number" ? event.toolResultCount : 0
    };
  }
  if (event.kind === "tool_catalog_changed") {
    const key = event.fingerprint ?? event.seq ?? Date.now();
    return {
      kind: "tool_catalog_changed",
      itemId: `runtime_status_tool_catalog_${key}`,
      turnId: event.turnId,
      createdAt: event.timestamp,
      ...event.changeKind ? { changeKind: event.changeKind } : {},
      message: event.message
    };
  }
  if (event.kind === "tool_storm_suppressed") {
    const callId = typeof event.callId === "string" && event.callId.trim() ? event.callId.trim() : "";
    const toolName = typeof event.toolName === "string" && event.toolName.trim() ? event.toolName.trim() : "";
    if (!callId || !toolName) return null;
    return {
      kind: "tool_storm_suppressed",
      itemId: event.itemId ?? `runtime_status_tool_storm_${callId}`,
      turnId: event.turnId,
      createdAt: event.timestamp,
      message: event.message,
      toolName,
      callId
    };
  }
  return null;
}
async function dispatchJusciteRuntimeEvent(event, sink, handleApprovalRequest) {
  switch (event.kind) {
    case "assistant_text_delta":
      emitDelta(event, sink, "agent_message");
      return;
    case "assistant_reasoning_delta":
      emitDelta(event, sink, "agent_reasoning");
      return;
    case "item_created":
    case "item_updated":
    case "item_completed":
    case "tool_call_started":
    case "tool_call_finished":
      if (event.item) emitItem(event.item, sink, event.child);
      return;
    case "tool_call_ready": {
      const tool = toolReadyFromEvent(event);
      if (tool) sink.onTool(tool);
      return;
    }
    case "tool_result_upload_wait": {
      const status = runtimeStatusFromEvent(event);
      if (status) sink.onRuntimeStatus?.(status);
      return;
    }
    case "tool_catalog_changed": {
      const status = runtimeStatusFromEvent(event);
      if (status) sink.onRuntimeStatus?.(status);
      return;
    }
    case "tool_storm_suppressed": {
      const status = runtimeStatusFromEvent(event);
      if (status) sink.onRuntimeStatus?.(status);
      return;
    }
    case "approval_requested":
      await handleApprovalRequest(event, sink);
      return;
    case "user_input_requested":
      sink.onUserInput(
        userInputRequestFromCore({
          itemId: event.itemId,
          inputId: event.inputId,
          prompt: event.prompt,
          questions: event.questions,
          seq: event.seq
        })
      );
      return;
    case "user_input_resolved":
      sink.onUserInputStatus({
        itemId: event.itemId ?? event.inputId ?? `input_${event.seq ?? Date.now()}`,
        status: event.status === "cancelled" ? "cancelled" : "submitted"
      });
      return;
    case "compaction_started":
      sink.onCompaction(compactionFromEvent(event, "running"));
      return;
    case "compaction_completed":
      sink.onCompaction(compactionFromEvent(event, "success"));
      return;
    case "goal_updated":
      sink.onGoal({
        threadId: event.threadId ?? event.goal?.threadId ?? "",
        goal: event.goal ? goalFromCore(event.goal) : null,
        createdAt: event.timestamp
      });
      return;
    case "goal_cleared":
      sink.onGoal({
        threadId: event.threadId ?? "",
        goal: null,
        cleared: true,
        createdAt: event.timestamp
      });
      return;
    case "todos_updated":
      sink.onTodos?.({
        threadId: event.threadId ?? event.todos?.threadId ?? "",
        todos: event.todos ? todosFromCore(event.todos) : null,
        createdAt: event.timestamp
      });
      return;
    case "todos_cleared":
      sink.onTodos?.({
        threadId: event.threadId ?? "",
        todos: null,
        cleared: true,
        createdAt: event.timestamp
      });
      return;
    case "usage":
      if (event.usage) sink.onUsage?.(usageFromCore(event.usage));
      return;
    case "turn_completed":
      sink.onTurnComplete("completed");
      return;
    case "turn_aborted":
      sink.onTurnComplete("aborted");
      return;
    case "turn_failed":
    case "error":
      if (event.code === "compaction_summary_fallback") {
        const status = runtimeStatusFromEvent(event);
        if (status) sink.onRuntimeStatus?.(status);
        return;
      }
      sink.onError(terminalTurnError(event.message ?? event.text ?? "Juscite turn failed"));
      return;
    default:
      return;
  }
}
class RendererRuntimeClient {
  cachedSettings = null;
  settingsPromise = null;
  async getSettings(options) {
    if (options?.forceRefresh) {
      this.invalidateSettings();
    }
    if (this.cachedSettings) return this.cachedSettings;
    if (this.settingsPromise) return this.settingsPromise;
    const task = window.dsGui.getSettings().then((settings) => {
      this.cachedSettings = settings;
      return settings;
    });
    this.settingsPromise = task.finally(() => {
      if (this.settingsPromise === task) this.settingsPromise = null;
    });
    return task;
  }
  async setSettings(partial) {
    const settings = await window.dsGui.setSettings(partial);
    this.cachedSettings = settings;
    this.settingsPromise = null;
    return settings;
  }
  invalidateSettings() {
    this.cachedSettings = null;
    this.settingsPromise = null;
  }
  runtimeRequest(path, method, body) {
    if (body === void 0) {
      if (method === void 0) return window.dsGui.runtimeRequest(path);
      return window.dsGui.runtimeRequest(path, method);
    }
    return window.dsGui.runtimeRequest(path, method, body);
  }
  async reconnectRuntime() {
    const settings = await window.dsGui.reconnectRuntime();
    this.cachedSettings = settings;
    this.settingsPromise = null;
    return settings;
  }
  startSse(threadId, sinceSeq, streamId) {
    return window.dsGui.startSse(threadId, sinceSeq, streamId);
  }
  stopSse(streamId) {
    return window.dsGui.stopSse(streamId);
  }
  onSseEvent(handler) {
    return window.dsGui.onSseEvent(handler);
  }
  onSseEnd(handler) {
    return window.dsGui.onSseEnd(handler);
  }
  onSseError(handler) {
    return window.dsGui.onSseError(handler);
  }
}
const rendererRuntimeClient = new RendererRuntimeClient();
function createSseStreamId() {
  return globalThis.crypto?.randomUUID?.() ?? `sse-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
const SSE_DELTA_FLUSH_MS = 16;
function readRuntimeError(body, fallback) {
  return parseRuntimeErrorBody(body, fallback);
}
function readRuntimeJson(body, fallback) {
  try {
    return JSON.parse(body);
  } catch {
    throw runtimeErrorToError({ code: "unknown", message: fallback });
  }
}
function deltaFromRuntimeEvent(event) {
  const text = event.item?.text ?? "";
  if (!text) return null;
  if (event.kind === "assistant_text_delta") {
    return {
      text,
      kind: "agent_message",
      itemId: event.item?.id ?? event.itemId,
      seq: event.seq
    };
  }
  if (event.kind === "assistant_reasoning_delta") {
    return {
      text,
      kind: "agent_reasoning",
      itemId: event.item?.id ?? event.itemId,
      seq: event.seq
    };
  }
  return null;
}
class JusciteRuntimeProvider {
  id = "juscite";
  displayName = "Juscite";
  getCapabilities() {
    return { interrupt: true, stream: true, approvals: true, attachFiles: true, review: true };
  }
  async connect() {
    const health = await rendererRuntimeClient.runtimeRequest("/health", "GET");
    if (!health.ok) {
      throw runtimeErrorToError(readRuntimeError(health.body, `runtime unhealthy (${health.status || 0})`));
    }
    const threads = await rendererRuntimeClient.runtimeRequest("/v1/threads?limit=1", "GET");
    if (!threads.ok) {
      throw runtimeErrorToError(readRuntimeError(threads.body, `failed to list threads (${threads.status || 0})`));
    }
  }
  async listThreads(options = {}) {
    const query = buildQuery({
      limit: options.limit ?? 50,
      search: options.search,
      include_archived: options.includeArchived,
      archived_only: options.archivedOnly
    });
    const response = await rendererRuntimeClient.runtimeRequest(`/v1/threads${query}`, "GET");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to list threads"));
    }
    const body = readRuntimeJson(
      response.body,
      "runtime returned an invalid thread list response"
    );
    return body.threads.map(threadFromCore);
  }
  async createThread(input) {
    const settings = await rendererRuntimeClient.getSettings();
    const runtime = getJusciteRuntimeSettings(settings);
    const response = await rendererRuntimeClient.runtimeRequest(
      "/v1/threads",
      "POST",
      JSON.stringify({
        workspace: input.workspace || settings.workspaceRoot || "~",
        title: input.title,
        model: input.model?.trim() || runtime.model,
        mode: normalizeThreadMode(input.mode),
        approvalPolicy: runtime.approvalPolicy,
        sandboxMode: runtime.sandboxMode
      })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to create thread"));
    }
    return threadFromCore(readRuntimeJson(
      response.body,
      "runtime returned an invalid thread response"
    ));
  }
  async getThreadDetail(threadId) {
    const response = await rendererRuntimeClient.runtimeRequest(jusciteThreadPath(threadId), "GET");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load thread"));
    }
    const thread = readRuntimeJson(
      response.body,
      "runtime returned an invalid thread response"
    );
    const turns = Array.isArray(thread.turns) ? thread.turns : [];
    const items = turns.flatMap(
      (turn) => (turn.items ?? []).map((item) => ({
        ...item,
        attachmentIds: turn.attachmentIds,
        activeSkillIds: turn.activeSkillIds,
        injectedMemoryIds: turn.injectedMemoryIds,
        skillInjectionBytes: turn.skillInjectionBytes
      }))
    );
    const blocks = mergeChatBlocks(items.flatMap((item) => {
      const block = chatBlockFromItem(item);
      return block ? [block] : [];
    }));
    const latestTurn = turns.at(-1);
    const latestUserMessageId = [...items].reverse().find((item) => item.kind === "user_message")?.id;
    return {
      blocks,
      latestSeq: thread.latestSeq ?? 0,
      threadStatus: thread.status ?? latestTurn?.status,
      latestTurnId: latestTurn?.id,
      latestUserMessageId,
      goal: thread.goal ? goalFromCore(thread.goal) : null,
      todos: thread.todos ? todosFromCore(thread.todos) : null
    };
  }
  async sendUserMessage(threadId, text, options) {
    const body = { prompt: text, model: options?.model };
    if (options?.reasoningEffort?.trim()) {
      body.reasoningEffort = options.reasoningEffort.trim();
    }
    if (options?.displayText?.trim() && options.displayText.trim() !== text.trim()) {
      body.displayText = options.displayText.trim();
    }
    const mode = options?.mode;
    if (mode === "agent" || mode === "plan") {
      body.mode = mode;
    }
    if (options?.guiPlan) {
      body.guiPlan = {
        operation: options.guiPlan.operation,
        workspaceRoot: options.guiPlan.workspaceRoot,
        relativePath: options.guiPlan.relativePath,
        planId: options.guiPlan.planId,
        sourceRequest: options.guiPlan.sourceRequest,
        title: options.guiPlan.title
      };
    }
    if (options?.attachmentIds?.length) {
      body.attachmentIds = options.attachmentIds;
    }
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadTurnsPath(threadId),
      "POST",
      JSON.stringify(body)
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to start turn"));
    }
    const parsed = readRuntimeJson(
      response.body,
      "runtime returned an invalid turn response"
    );
    return {
      threadId: parsed.threadId,
      turnId: parsed.turnId,
      userMessageItemId: parsed.userMessageItemId
    };
  }
  async reviewThread(threadId, target, options) {
    const body = { target };
    if (options?.model?.trim()) {
      body.model = options.model.trim();
    }
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadReviewPath(threadId),
      "POST",
      JSON.stringify(body)
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to start review"));
    }
    const parsed = readRuntimeJson(
      response.body,
      "runtime returned an invalid review response"
    );
    return {
      threadId: parsed.threadId,
      turnId: parsed.turnId,
      userMessageItemId: parsed.userMessageItemId,
      reviewItemId: parsed.reviewItemId
    };
  }
  async steerUserMessage(threadId, turnId, text) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadSteerPath(threadId, turnId),
      "POST",
      JSON.stringify({ text })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to queue message"));
    }
  }
  async interruptTurn(threadId, turnId, options) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadInterruptPath(threadId, turnId),
      "POST",
      JSON.stringify({ discard: options?.discard === true })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to interrupt turn"));
    }
  }
  async renameThread(threadId, title) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadPath(threadId),
      "PATCH",
      JSON.stringify({ title })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "rename thread failed"));
    }
  }
  async archiveThread(threadId, archived) {
    const response = await window.dsGui.runtimeRequest(
      jusciteThreadPath(threadId),
      "PATCH",
      JSON.stringify({ status: archived ? "archived" : "idle" })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "archive thread failed"));
    }
  }
  async deleteThread(threadId) {
    const response = await rendererRuntimeClient.runtimeRequest(jusciteThreadPath(threadId), "DELETE");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "delete thread failed"));
    }
  }
  async compactThread(threadId, reason) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadCompactPath(threadId),
      "POST",
      JSON.stringify({ reason: reason?.trim() || void 0 })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "compact thread failed"));
    }
  }
  async getThreadGoal(threadId) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadGoalPath(threadId),
      "GET"
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load thread goal"));
    }
    const body = readRuntimeJson(
      response.body,
      "runtime returned an invalid thread goal response"
    );
    return body.goal ? goalFromCore(body.goal) : null;
  }
  async setThreadGoal(threadId, patch) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadGoalPath(threadId),
      "POST",
      JSON.stringify(patch)
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to set thread goal"));
    }
    const body = readRuntimeJson(
      response.body,
      "runtime returned an invalid thread goal response"
    );
    if (!body.goal) {
      throw runtimeErrorToError({
        code: "unknown",
        message: "set thread goal returned an invalid response"
      });
    }
    return goalFromCore(body.goal);
  }
  async clearThreadGoal(threadId) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadGoalPath(threadId),
      "DELETE"
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to clear thread goal"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid clear thread goal response"
    ).cleared;
  }
  async getThreadTodos(threadId) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadTodosPath(threadId),
      "GET"
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load thread todos"));
    }
    const body = readRuntimeJson(
      response.body,
      "runtime returned an invalid thread todos response"
    );
    return body.todos ? todosFromCore(body.todos) : null;
  }
  async setThreadTodos(threadId, todos) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadTodosPath(threadId),
      "POST",
      JSON.stringify({ todos })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to set thread todos"));
    }
    const body = readRuntimeJson(
      response.body,
      "runtime returned an invalid thread todos response"
    );
    if (!body.todos) {
      throw runtimeErrorToError({
        code: "unknown",
        message: "set thread todos returned an invalid response"
      });
    }
    return todosFromCore(body.todos);
  }
  async clearThreadTodos(threadId) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteThreadTodosPath(threadId),
      "DELETE"
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to clear thread todos"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid clear thread todos response"
    ).cleared;
  }
  async submitApprovalDecision(approvalId, decision) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteApprovalPath(approvalId),
      "POST",
      JSON.stringify({ decision })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "approval decision failed"));
    }
  }
  async submitUserInputResponse(inputId, answers) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteUserInputPath(inputId),
      "POST",
      JSON.stringify({ answers })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "request_user_input response failed"));
    }
  }
  async cancelUserInput(inputId) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteUserInputPath(inputId),
      "POST",
      JSON.stringify({ cancelled: true })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "request_user_input cancel failed"));
    }
  }
  async getRuntimeInfo() {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_RUNTIME_INFO_PATH, "GET");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load runtime info"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid runtime info response"
    );
  }
  async getToolDiagnostics() {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_RUNTIME_TOOLS_PATH, "GET");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load runtime diagnostics"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid runtime diagnostics response"
    );
  }
  async listSkills() {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_SKILLS_PATH, "GET");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to list skills"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid skills response"
    ).skills ?? [];
  }
  async uploadAttachment(input) {
    const response = await rendererRuntimeClient.runtimeRequest(
      JUSCITE_ATTACHMENTS_PATH,
      "POST",
      JSON.stringify(input)
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "attachment upload failed"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid attachment upload response"
    ).attachment;
  }
  async uploadAttachmentFile(file, input) {
    const response = await window.dsGui.uploadAttachmentFile(file, input);
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "attachment upload failed"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid attachment upload response"
    ).attachment;
  }
  async getAttachmentDiagnostics() {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_ATTACHMENT_DIAGNOSTICS_PATH, "GET");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load attachment diagnostics"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid attachment diagnostics response"
    );
  }
  async getAttachmentMetadata(attachmentId) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteAttachmentPath(attachmentId),
      "GET"
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load attachment metadata"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid attachment metadata response"
    ).attachment;
  }
  async getAttachmentContent(attachmentId, options = {}) {
    const query = buildQuery({
      thread_id: options.threadId,
      workspace: options.workspace
    });
    const response = await rendererRuntimeClient.runtimeRequest(
      `${jusciteAttachmentContentPath(attachmentId)}${query}`,
      "GET"
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load attachment content"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid attachment content response"
    );
  }
  async listMemories(options = {}) {
    const query = buildQuery({
      workspace: options.workspace,
      project: options.workspace,
      include_deleted: options.includeDeleted,
      query: options.query,
      scope: options.scope,
      category: options.category,
      state: options.state
    });
    const response = await rendererRuntimeClient.runtimeRequest(`${JUSCITE_MEMORY_PATH}${query}`, "GET");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to list memories"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid memory list response"
    ).memories ?? [];
  }
  async createMemory(input) {
    const response = await rendererRuntimeClient.runtimeRequest(
      JUSCITE_MEMORY_PATH,
      "POST",
      JSON.stringify({
        ...input,
        captureSource: "manual"
      })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to create memory"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid memory response"
    ).memory;
  }
  async updateMemory(memoryId, patch) {
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteMemoryRecordPath(memoryId),
      "PATCH",
      JSON.stringify(patch)
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to update memory"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid memory response"
    ).memory;
  }
  async purgeMemory(memoryId) {
    const response = await rendererRuntimeClient.runtimeRequest(
      `${jusciteMemoryRecordPath(memoryId)}?permanent=true`,
      "DELETE"
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to permanently delete memory"));
    }
  }
  async deleteMemory(memoryId) {
    const response = await rendererRuntimeClient.runtimeRequest(jusciteMemoryRecordPath(memoryId), "DELETE");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to delete memory"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid memory response"
    ).memory;
  }
  async getMemoryDiagnostics() {
    const response = await rendererRuntimeClient.runtimeRequest(JUSCITE_MEMORY_DIAGNOSTICS_PATH, "GET");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "failed to load memory diagnostics"));
    }
    return readRuntimeJson(
      response.body,
      "runtime returned an invalid memory diagnostics response"
    );
  }
  async forkThread(threadId, options) {
    const body = {};
    if (options?.relation) body.relation = options.relation;
    if (options?.title) body.title = options.title;
    const url = jusciteThreadForkPath(threadId);
    const response = Object.keys(body).length > 0 ? await rendererRuntimeClient.runtimeRequest(url, "POST", JSON.stringify(body)) : await rendererRuntimeClient.runtimeRequest(url, "POST");
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "fork thread failed"));
    }
    return threadFromCore(readRuntimeJson(
      response.body,
      "runtime returned an invalid thread response"
    ));
  }
  async resumeSession(sessionId, options) {
    const settings = await rendererRuntimeClient.getSettings();
    const runtime = getJusciteRuntimeSettings(settings);
    const response = await rendererRuntimeClient.runtimeRequest(
      jusciteSessionResumePath(sessionId),
      "POST",
      JSON.stringify({
        workspace: settings.workspaceRoot || void 0,
        model: options?.model?.trim() || runtime.model,
        mode: options?.mode
      })
    );
    if (!response.ok) {
      throw runtimeErrorToError(readRuntimeError(response.body, "resume session failed"));
    }
    const body = readRuntimeJson(
      response.body,
      "runtime returned an invalid resume session response"
    );
    const threadId = body.thread_id ?? body.threadId;
    if (!threadId) {
      throw runtimeErrorToError({
        code: "unknown",
        message: "resume session returned an invalid response"
      });
    }
    return { threadId, sessionId: body.session_id ?? body.sessionId ?? sessionId };
  }
  async subscribeThreadEvents(threadId, sinceSeq, sink, signal) {
    const streamId = createSseStreamId();
    await new Promise(async (resolve) => {
      let settled = false;
      const pendingDispatches = /* @__PURE__ */ new Set();
      let pendingDeltas = [];
      let deltaFlushTimer = null;
      const clearDeltaTimer = () => {
        if (deltaFlushTimer === null) return;
        clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      };
      const flushDeltas = () => {
        clearDeltaTimer();
        if (pendingDeltas.length === 0) return;
        const deltas = pendingDeltas;
        pendingDeltas = [];
        sink.onDeltas(deltas);
      };
      const scheduleDeltaFlush = () => {
        if (deltaFlushTimer !== null) return;
        deltaFlushTimer = setTimeout(flushDeltas, SSE_DELTA_FLUSH_MS);
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        flushDeltas();
        offData();
        offEnd();
        offErr();
        signal.removeEventListener("abort", onAbort);
        void Promise.allSettled([...pendingDispatches]).then(() => resolve());
      };
      const handleSseEvent = (event) => {
        const delta = deltaFromRuntimeEvent(event);
        if (delta) {
          pendingDeltas.push(delta);
          scheduleDeltaFlush();
          return;
        }
        flushDeltas();
        if (settled) return;
        if (typeof event.seq === "number") {
          sink.onSeq(event.seq);
        }
        const task = dispatchJusciteRuntimeEvent(
          event,
          sink,
          (runtimeEvent, eventSink) => this.handleApprovalRequest(runtimeEvent, eventSink)
        ).finally(() => {
          pendingDispatches.delete(task);
        });
        pendingDispatches.add(task);
      };
      const offData = rendererRuntimeClient.onSseEvent(({ streamId: sid, data }) => {
        if (sid !== streamId) return;
        if (Array.isArray(data)) {
          for (const item of data) {
            if (item && typeof item === "object") handleSseEvent(item);
          }
          return;
        }
        const event = data && typeof data === "object" ? data : {};
        handleSseEvent(event);
      });
      const offErr = rendererRuntimeClient.onSseError(({ streamId: sid, message, status }) => {
        if (sid !== streamId) return;
        flushDeltas();
        if (settled) return;
        sink.onError(new Error(message ?? `sse error ${status ?? ""}`));
        finish();
      });
      const offEnd = rendererRuntimeClient.onSseEnd(({ streamId: sid }) => {
        if (sid !== streamId) return;
        finish();
      });
      const onAbort = () => {
        void rendererRuntimeClient.stopSse(streamId);
        finish();
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        await rendererRuntimeClient.startSse(threadId, sinceSeq, streamId);
      } catch (error) {
        sink.onError(error instanceof Error ? error : new Error(String(error)));
        finish();
      }
    });
    void rendererRuntimeClient.stopSse(streamId);
  }
  async handleApprovalRequest(event, sink) {
    const approvalId = event.approvalId ?? event.itemId ?? "";
    if (!approvalId) return;
    try {
      const settings = await rendererRuntimeClient.getSettings();
      const policy = getJusciteRuntimeSettings(settings).approvalPolicy;
      switch (policy) {
        case "auto":
          await this.submitApprovalDecision(approvalId, "allow");
          return;
        case "never":
          await this.submitApprovalDecision(approvalId, "deny");
          return;
        case "on-request":
        case "suggest":
        case "untrusted":
          break;
      }
    } catch {
    }
    sink.onApproval({
      approvalId,
      summary: event.summary ?? "Approval required",
      toolName: event.toolName,
      ...event.child ? { meta: { child: event.child } } : {}
    });
  }
}
let cachedProvider = null;
function getProvider() {
  if (cachedProvider) return cachedProvider;
  cachedProvider = new JusciteRuntimeProvider();
  return cachedProvider;
}
let removeSystemListener = null;
function resolvedMode(pref) {
  if (pref === "dark") return "dark";
  if (pref === "light") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme(pref) {
  removeSystemListener?.();
  removeSystemListener = null;
  const root = document.documentElement;
  const apply = () => {
    const mode = resolvedMode(pref);
    root.setAttribute("data-theme", mode);
  };
  if (pref === "system") {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      apply();
    };
    mq.addEventListener("change", onChange);
    removeSystemListener = () => {
      mq.removeEventListener("change", onChange);
    };
  }
  apply();
}
function applyUiFontScale(scale) {
  const root = document.documentElement;
  const factor = scale === "small" ? "0.82" : scale === "large" ? "1" : "0.88";
  root.style.setProperty("--ds-ui-scale", factor);
}
function applyDocumentLocale(locale) {
  const lang = locale === "zh" ? "zh-CN" : "en";
  if (document.documentElement.getAttribute("lang") !== lang) {
    document.documentElement.setAttribute("lang", lang);
  }
}
function readJsonPayload(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
function stripIpcPrefix(message) {
  return message.replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/i, "").replace(/^Error:\s*/i, "").trim();
}
function getRuntimeErrorCode(error) {
  const raw = stripIpcPrefix(error instanceof Error ? error.message : String(error ?? ""));
  const payload = readJsonPayload(raw);
  return runtimeErrorCode(payload, raw);
}
function runtimeErrorCode(payload, raw) {
  const fromCode = typeof payload?.code === "string" ? payload.code.trim() : "";
  if (fromCode) return fromCode.toLowerCase();
  const fromError = typeof payload?.error === "string" ? payload.error.trim() : "";
  if (fromError) return fromError.toLowerCase();
  const lowered = stripIpcPrefix(payloadMessage(payload) || raw).toLowerCase();
  if (lowered.includes("fetch failed")) return "fetch_failed";
  if (lowered.includes("runtime unhealthy")) return "runtime_unhealthy";
  if (lowered.includes("active turn")) return "turn_in_progress";
  if (lowered.includes("preload bridge missing")) return "preload_bridge_missing";
  if (lowered.includes("insufficient_balance") || lowered.includes("insufficient balance") || lowered.includes("balance is insufficient") || lowered.includes("余额不足") || lowered.includes("额度不足") || /(^|[\s(])http 402(\s|$|[:，,])/.test(lowered) || lowered.includes("quota") && /(exhausted|insufficient)/.test(lowered)) {
    return "insufficient_balance";
  }
  if (lowered.includes("managed runtime npm package missing") || lowered.includes("juscite npm package missing") || lowered.includes("cannot find package.json")) {
    return "runtime_binary_not_installed";
  }
  return null;
}
function payloadMessage(payload) {
  if (typeof payload?.message === "string" && payload.message.trim()) return payload.message.trim();
  if (payload?.error && typeof payload.error === "object") {
    const message = payload.error.message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return "";
}
function detailString(value) {
  if (value === void 0) return "";
  const redacted = redactSecrets(value);
  if (typeof redacted === "string") return redactSecretText(redacted);
  try {
    return JSON.stringify(redacted, null, 2);
  } catch {
    return String(redacted);
  }
}
function localizedRuntimeSummary(code, text) {
  const lowered = text.toLowerCase();
  if (code === "fetch_failed" || lowered.includes("fetch failed")) {
    return instance.t("common:runtimeFetchFailed");
  }
  if (code === "insufficient_balance") {
    return instance.t("common:runtimeInsufficientBalance");
  }
  if (code === "missing_api_key") {
    return instance.t("common:runtimeMissingApiKey");
  }
  if (code === "runtime_offline") {
    return instance.t("common:runtimeAutoStartDisabled");
  }
  if (code === "runtime_auth_required") {
    return instance.t("common:runtimeAuthRequired");
  }
  if (code === "runtime_request_user_input_unsupported") {
    return instance.t("common:runtimeUserInputUnsupported");
  }
  if (code === "runtime_port_conflict") {
    return instance.t("common:runtimePortConflict");
  }
  if (code === "runtime_unhealthy" || lowered.includes("runtime unhealthy")) {
    return instance.t("common:runtimeUnhealthy");
  }
  if (code === "turn_in_progress" || lowered.includes("active turn")) {
    return instance.t("common:runtimeActiveTurn");
  }
  if (code === "runtime_binary_not_installed") {
    return instance.t("common:runtimeBinaryNotInstalled");
  }
  if (code === "preload_bridge_missing" || lowered.includes("preload bridge missing")) {
    return instance.t("common:preloadBridgeMissing");
  }
  return null;
}
function shouldOpenAgentsSettings(code) {
  return code === "missing_api_key" || code === "runtime_offline" || code === "runtime_auth_required" || code === "runtime_port_conflict";
}
function describeRuntimeError(error) {
  const raw = stripIpcPrefix(error instanceof Error ? error.message : String(error ?? ""));
  const payload = readJsonPayload(raw);
  const errorCode = runtimeErrorCode(payload, raw);
  const payloadText = payloadMessage(payload);
  const text = stripIpcPrefix(payloadText || raw);
  const redactedText = redactSecretText(text);
  const summary = localizedRuntimeSummary(errorCode, redactedText) || redactedText || instance.t("common:runtimeRequestFailed");
  const details = [];
  if (errorCode) details.push(`Code: ${errorCode}`);
  if (payload?.severity) details.push(`Severity: ${payload.severity}`);
  if (redactedText && redactedText !== summary) {
    details.push(`Message:
${redactedText}`);
  }
  const payloadDetails = detailString(payload?.details);
  if (payloadDetails) details.push(`Details:
${payloadDetails}`);
  if (!payload && raw && raw !== redactedText) {
    details.push(`Raw:
${redactSecretText(raw)}`);
  }
  return {
    summary,
    ...details.length > 0 ? { detail: details.join("\n\n") } : {},
    ...errorCode ? { code: errorCode } : {},
    ...shouldOpenAgentsSettings(errorCode) ? { settingsAction: "agents" } : {}
  };
}
function formatRuntimeError(error) {
  return describeRuntimeError(error).summary;
}
function isStorageLike(value) {
  return Boolean(value) && typeof value === "object" && typeof value.getItem === "function" && typeof value.setItem === "function";
}
function browserStorage() {
  try {
    if (typeof window !== "undefined" && isStorageLike(window.localStorage)) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  try {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    if (descriptor && "value" in descriptor && isStorageLike(descriptor.value)) {
      return descriptor.value;
    }
  } catch {
    return null;
  }
  return null;
}
function readBrowserStorageItem(key) {
  try {
    return browserStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function writeBrowserStorageItem(key, value) {
  try {
    browserStorage()?.setItem(key, value);
  } catch {
  }
}
function removeBrowserStorageItem(key) {
  try {
    browserStorage()?.removeItem?.(key);
  } catch {
  }
}
const SIDEBAR_THREAD_CACHE_KEY = "juscite.sidebarThreads.v1";
const MAX_CACHED_SIDEBAR_THREADS = 200;
function requiredString(value) {
  return typeof value === "string" ? value.trim() : "";
}
function optionalString(value) {
  const normalized = requiredString(value);
  return normalized || void 0;
}
function optionalCount(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : void 0;
}
function normalizeCachedThread(value) {
  if (!value || typeof value !== "object") return null;
  const source = value;
  const id = requiredString(source.id);
  const title = requiredString(source.title);
  const updatedAt = requiredString(source.updatedAt);
  const model = requiredString(source.model);
  const mode = requiredString(source.mode);
  if (!id || !title || !updatedAt || !model || !mode) return null;
  const workspace = optionalString(source.workspace);
  const relation = source.relation === "primary" || source.relation === "fork" || source.relation === "side" ? source.relation : void 0;
  const parentThreadId = optionalString(source.parentThreadId);
  const forkedFromThreadId = optionalString(source.forkedFromThreadId);
  const forkedFromTitle = optionalString(source.forkedFromTitle);
  const forkedAt = optionalString(source.forkedAt);
  const forkedFromMessageCount = optionalCount(source.forkedFromMessageCount);
  const forkedFromTurnCount = optionalCount(source.forkedFromTurnCount);
  return {
    id,
    title,
    updatedAt,
    model,
    mode,
    ...workspace ? { workspace } : {},
    ...source.archived === true ? { archived: true } : {},
    ...relation ? { relation } : {},
    ...parentThreadId ? { parentThreadId } : {},
    ...forkedFromThreadId ? { forkedFromThreadId } : {},
    ...forkedFromTitle ? { forkedFromTitle } : {},
    ...forkedAt ? { forkedAt } : {},
    ...forkedFromMessageCount !== void 0 ? { forkedFromMessageCount } : {},
    ...forkedFromTurnCount !== void 0 ? { forkedFromTurnCount } : {}
  };
}
function normalizeSidebarThreadCache(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const values = Array.isArray(source.threads) ? source.threads : [];
  const threads = [];
  const seen = /* @__PURE__ */ new Set();
  for (const value of values) {
    const thread = normalizeCachedThread(value);
    if (!thread || seen.has(thread.id)) continue;
    seen.add(thread.id);
    threads.push(thread);
    if (threads.length >= MAX_CACHED_SIDEBAR_THREADS) break;
  }
  return {
    version: 1,
    savedAt: optionalString(source.savedAt) ?? "",
    threads
  };
}
function readSidebarThreadCache(storage = browserStorage()) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SIDEBAR_THREAD_CACHE_KEY);
    return normalizeSidebarThreadCache(raw ? JSON.parse(raw) : null).threads;
  } catch {
    return [];
  }
}
function saveSidebarThreadCache(threads, storage = browserStorage()) {
  if (!storage) return;
  try {
    const cache = normalizeSidebarThreadCache({
      version: 1,
      savedAt: (/* @__PURE__ */ new Date()).toISOString(),
      threads
    });
    storage.setItem(SIDEBAR_THREAD_CACHE_KEY, JSON.stringify(cache));
  } catch {
  }
}
const NO_PROJECT_WORKSPACE_ROOT = "~/Desktop";
const LEGACY_NO_PROJECT_WORKSPACE_SUFFIX = "/.juscite/no_project_workspace";
function normalizePathForMatch$2(path) {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
function isDesktopRoot(normalized) {
  const withoutTrailing = normalized.replace(/\/+$/, "");
  return withoutTrailing === "~/desktop" || /(^|\/)users\/[^/]+\/desktop$/i.test(withoutTrailing) || /(^|\/)home\/[^/]+\/desktop$/i.test(withoutTrailing);
}
function isNoProjectWorkspaceRoot(path) {
  const value = path?.trim() ?? "";
  if (!value) return false;
  const normalized = normalizePathForMatch$2(value);
  return normalized === NO_PROJECT_WORKSPACE_ROOT.toLowerCase() || isDesktopRoot(normalized) || normalized.endsWith(LEGACY_NO_PROJECT_WORKSPACE_SUFFIX);
}
const DEFAULT_WORKSPACE_PATH_SUFFIX = "/.juscite/default_workspace";
const LEGACY_DEFAULT_WORKSPACE_PATH_SUFFIX = "/.deepseekgui/default_workspace";
const DEFAULT_WORKSPACE_LABEL = "default";
function normalizePathForMatch$1(path) {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
function isDefaultWorkspacePath(path) {
  const normalized = normalizePathForMatch$1(path);
  return normalized === "~/.juscite/default_workspace" || normalized === "~/.deepseekgui/default_workspace" || normalized.endsWith(DEFAULT_WORKSPACE_PATH_SUFFIX) || normalized.endsWith(LEGACY_DEFAULT_WORKSPACE_PATH_SUFFIX);
}
function workspaceLabelFromPath(path) {
  const p = path?.trim() ?? "";
  if (!p) return instance.t("common:workingDirectory");
  if (isNoProjectWorkspaceRoot(p)) return instance.t("common:newConversationProjectNone");
  if (isDefaultWorkspacePath(p)) return DEFAULT_WORKSPACE_LABEL;
  const normalized = p.replace(/[/\\]+$/, "");
  const parts = normalized.split(/[/\\]/);
  const base = parts[parts.length - 1];
  return base || instance.t("common:workingDirectory");
}
function normalizePathForMatch(path) {
  return path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}
function workspaceRootIdentityKey(path) {
  const trimmed = path?.trim() ?? "";
  if (!trimmed) return "";
  if (isNoProjectWorkspaceRoot(trimmed)) return NO_PROJECT_WORKSPACE_ROOT;
  const normalized = normalizePathForMatch(trimmed);
  if (normalized === "~/.deepseekgui/default_workspace" || normalized.endsWith("/.deepseekgui/default_workspace")) {
    return "~/.deepseekgui/default_workspace";
  }
  return normalized;
}
function isJusciteResearchWorkspace(path) {
  const trimmed = path?.trim() ?? "";
  if (!trimmed) return false;
  const normalized = normalizePathForMatch(trimmed);
  return normalized.includes("/.juscite/research-workspace");
}
function isJusciteDocumentWorkspace(path) {
  const trimmed = path?.trim() ?? "";
  if (!trimmed) return false;
  const normalized = normalizePathForMatch(trimmed);
  return normalized.includes("/.juscite/document-workspace");
}
function isInternalTemporaryWorkspace(path) {
  const trimmed = path?.trim() ?? "";
  if (!trimmed) return false;
  const normalized = normalizePathForMatch(trimmed);
  return /\/deepseek-tui-updates\/tmp(?:\/|$)/.test(normalized) || normalized === "/tmp" || normalized.startsWith("/tmp/") || normalized === "/private/tmp" || normalized.startsWith("/private/tmp/") || /^\/var\/folders\/[^/]+\/[^/]+\/t(?:\/|$)/.test(normalized) || /^\/private\/var\/folders\/[^/]+\/[^/]+\/t(?:\/|$)/.test(normalized) || /\/appdata\/local\/temp(?:\/|$)/.test(normalized) || isJusciteResearchWorkspace(path) || isJusciteDocumentWorkspace(path);
}
function isClawWorkspacePath(path) {
  const trimmed = path?.trim() ?? "";
  if (!trimmed) return false;
  const normalized = normalizePathForMatch(trimmed);
  return normalized.includes("/.juscite/claw/") || normalized.includes("/.deepseekgui/claw/");
}
function isInternalDeepSeekGuiWorkspace(path) {
  const trimmed = path?.trim() ?? "";
  if (!trimmed) return false;
  const normalized = normalizePathForMatch(trimmed);
  return normalized === "~/.juscite/write_workspace" || normalized === "~/.juscite/default_workspace" || normalized === "~/.deepseekgui/write_workspace" || normalized.endsWith("/.juscite/write_workspace") || normalized.endsWith("/.juscite/default_workspace") || normalized.endsWith("/.deepseekgui/write_workspace");
}
function normalizeWorkspaceRoot(path) {
  const trimmed = path?.trim() ?? "";
  if (!trimmed) return "";
  if (isNoProjectWorkspaceRoot(trimmed)) return NO_PROJECT_WORKSPACE_ROOT;
  if (isInternalTemporaryWorkspace(trimmed)) return "";
  return trimmed;
}
function createAppActions(options) {
  const {
    set,
    get,
    i18n,
    persistComposerModel: persistComposerModel2,
    readStoredComposerModel: readStoredComposerModel2,
    mergeComposerPickList: mergeComposerPickList2,
    getComposerModelLoadPromise,
    setComposerModelLoadPromise,
    applyTheme: applyTheme2,
    applyUiFontScale: applyUiFontScale2,
    applyDocumentLocale: applyDocumentLocale2,
    workspaceLabelFromPath: workspaceLabelFromPath2,
    normalizeWorkspaceRoot: normalizeWorkspaceRoot2
  } = options;
  let modelSwitchSequence = 0;
  return {
    setError: (message) => set({ error: message, runtimeErrorDetail: null }),
    setComposerModel: (modelId, requestedProviderId) => {
      const previousModel = get().composerModel;
      const previousProviderId = get().composerProviderId;
      const providerId = requestedProviderId?.trim() || get().composerModelGroups.find((group) => group.modelIds.includes(modelId))?.providerId || "";
      persistComposerModel2(modelId);
      set({ composerModel: modelId, ...providerId ? { composerProviderId: providerId } : {} });
      if (!modelId.trim() || modelId.trim() === "auto") return;
      if (!providerId) return;
      const sequence = ++modelSwitchSequence;
      set({ runtimeConnection: "checking", error: null, runtimeErrorDetail: null });
      void (async () => {
        try {
          const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true });
          if (settings.agents.juscite.providerId !== providerId || settings.agents.juscite.model !== modelId) {
            await rendererRuntimeClient.setSettings({
              agents: { juscite: { providerId, model: modelId } }
            });
            await rendererRuntimeClient.reconnectRuntime();
          }
          if (sequence === modelSwitchSequence) {
            set({ runtimeConnection: "ready", error: null, runtimeErrorDetail: null });
          }
        } catch (error) {
          if (sequence !== modelSwitchSequence) return;
          const message = error instanceof Error ? error.message : String(error);
          persistComposerModel2(previousModel);
          set({
            composerModel: previousModel,
            composerProviderId: previousProviderId,
            runtimeConnection: "offline",
            error: i18n.t("common:modelProviderSwitchFailed", { message }),
            runtimeErrorDetail: message
          });
        }
      })();
    },
    loadComposerModels: async () => {
      if (getComposerModelLoadPromise()) return getComposerModelLoadPromise();
      if (typeof window.dsGui === "undefined") return;
      const task = (async () => {
        const settings = await rendererRuntimeClient.getSettings();
        const jusciteRuntime = settings.agents.juscite;
        if (jusciteRuntime.authMode === "chatgpt") {
          let model = "";
          let pick2 = [];
          let groups2 = [];
          try {
            if (typeof window.dsGui?.getCodexAuthStatus === "function") {
              const status = await window.dsGui.getCodexAuthStatus(false);
              if (status?.loggedIn && Array.isArray(status.models)) {
                pick2 = status.models.map((m) => m.id);
                groups2 = [{ providerId: "codex", label: "ChatGPT", modelIds: pick2 }];
                const defaultModel = status.models.find((m) => m.isDefault)?.id;
                const allowed2 = new Set(pick2);
                model = [
                  jusciteRuntime.model,
                  readStoredComposerModel2(pick2),
                  defaultModel,
                  pick2[0]
                ].find((candidate) => Boolean(candidate && allowed2.has(candidate))) ?? "";
              }
            }
          } catch {
            pick2 = [];
          }
          if (model !== get().composerModel) persistComposerModel2(model);
          set({
            composerPickList: pick2,
            composerModel: model,
            composerProviderId: "codex",
            composerModelGroups: groups2
          });
          return;
        }
        const res = await window.dsGui.fetchUpstreamModels();
        const pick = mergeComposerPickList2(res.ok, res.ok ? res.modelIds : []);
        const groups = res.ok ? res.modelGroups ?? [] : [];
        const allowed = new Set(pick);
        set((state) => {
          let model = state.composerModel;
          if (model !== "" && !allowed.has(model)) {
            model = readStoredComposerModel2(pick);
          }
          if (model !== "" && !allowed.has(model)) model = "";
          if (model === "" && allowed.has(DEFAULT_JUSCITE_MODEL)) {
            model = DEFAULT_JUSCITE_MODEL;
          }
          if (model !== state.composerModel) persistComposerModel2(model);
          return {
            composerPickList: pick,
            composerModel: model,
            composerProviderId: jusciteRuntime.providerId,
            composerModelGroups: groups
          };
        });
      })().finally(() => {
        setComposerModelLoadPromise(null);
      });
      setComposerModelLoadPromise(task);
      return task;
    },
    setRoute: (route) => set({ route }),
    openSettings: (section = "general") => set((state) => ({
      route: "settings",
      settingsSection: section,
      settingsReturnRoute: state.route === "settings" ? state.settingsReturnRoute : state.route
    })),
    openPlugins: (host) => set((state) => ({
      route: "plugins",
      pluginHostRoute: host ?? (state.route === "claw" ? "claw" : "chat")
    })),
    openIm: () => {
      set({ route: "claw" });
      void get().refreshClawChannels();
    },
    openSchedule: () => {
      set({ route: "schedule" });
    },
    openDocumentWriting: () => {
      set({ route: "documentWriting" });
    },
    openLegalResearch: () => {
      set({ route: "legalResearch" });
    },
    openKnowledgeBase: () => {
      set({ route: "knowledgeBase" });
    },
    openLearningIteration: () => {
      set({ route: "learningIteration" });
    },
    openInitialSetup: (mode = "required") => set({ initialSetupOpen: true, initialSetupMode: mode }),
    closeInitialSetup: () => set({ initialSetupOpen: false, initialSetupMode: "required" }),
    selectInspectorItem: (id) => set({ inspectorSelectedId: id }),
    applyI18nFromSettings: async (locale) => {
      await i18n.changeLanguage(locale);
      applyDocumentLocale2(locale);
    },
    reloadUiSettings: async () => {
      if (typeof window.dsGui === "undefined") return;
      const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true });
      const workspaceRoot = normalizeWorkspaceRoot2(settings.workspaceRoot);
      applyTheme2(settings.theme);
      applyUiFontScale2(settings.uiFontScale);
      set({
        workspaceRoot,
        workspaceLabel: workspaceLabelFromPath2(workspaceRoot),
        clawChannels: settings.claw.channels,
        activeClawChannelId: settings.claw.channels.some(
          (channel) => channel.id === get().activeClawChannelId && channel.enabled
        ) ? get().activeClawChannelId : settings.claw.channels.find((channel) => channel.enabled)?.id ?? ""
      });
      await get().applyI18nFromSettings(settings.locale);
      if (get().runtimeConnection === "ready") {
        void get().refreshThreads();
      }
      void get().loadComposerModels();
    }
  };
}
const COMPOSER_MODEL_STORAGE_KEY = "juscite.composerModel";
const TURN_MODEL_STORAGE_KEY = "juscite.turnModelLabel";
const LEGACY_TURN_MODEL_STORAGE_KEY = "deepseekgui.turnModelLabel";
const CODE_WORKSPACE_ROOTS_STORAGE_KEY = "juscite.codeWorkspaceRoots.v1";
const MAX_CODE_WORKSPACE_ROOTS = 30;
function readStoredComposerModel(allowedIds) {
  const raw = readBrowserStorageItem(COMPOSER_MODEL_STORAGE_KEY);
  if (raw === null) return "";
  if (raw === "") return "";
  if (allowedIds.includes(raw)) return raw;
  return "";
}
function persistComposerModel(model) {
  writeBrowserStorageItem(COMPOSER_MODEL_STORAGE_KEY, model);
}
function compactCodeWorkspaceRoots(workspaceRoots) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const workspaceRoot of workspaceRoots) {
    const normalized = normalizeWorkspaceRoot(workspaceRoot ?? "").replace(/[\\/]+$/, "");
    if (!normalized) continue;
    if (isInternalTemporaryWorkspace(normalized)) continue;
    if (isInternalDeepSeekGuiWorkspace(normalized)) continue;
    if (isClawWorkspacePath(normalized)) continue;
    const key = workspaceRootIdentityKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out.slice(0, MAX_CODE_WORKSPACE_ROOTS);
}
function readCodeWorkspaceRoots() {
  try {
    const raw = readBrowserStorageItem(CODE_WORKSPACE_ROOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return compactCodeWorkspaceRoots(parsed.filter((item) => typeof item === "string"));
  } catch {
    return [];
  }
}
function saveCodeWorkspaceRoots(workspaceRoots) {
  writeBrowserStorageItem(
    CODE_WORKSPACE_ROOTS_STORAGE_KEY,
    JSON.stringify(compactCodeWorkspaceRoots(workspaceRoots))
  );
}
function rememberCodeWorkspaceRoots(currentRoots, workspaceRoots) {
  const next = compactCodeWorkspaceRoots([...workspaceRoots, ...currentRoots]);
  saveCodeWorkspaceRoots(next);
  return next;
}
function forgetCodeWorkspaceRoot(currentRoots, workspaceRoot) {
  const normalized = normalizeWorkspaceRoot(workspaceRoot);
  const key = workspaceRootIdentityKey(normalized);
  const next = compactCodeWorkspaceRoots(
    currentRoots.filter((root) => workspaceRootIdentityKey(normalizeWorkspaceRoot(root)) !== key)
  );
  saveCodeWorkspaceRoots(next);
  return next;
}
function mergeComposerPickList(upstreamOk, upstreamIds) {
  const ordered = /* @__PURE__ */ new Set();
  ordered.add("auto");
  if (upstreamOk) {
    for (const id of upstreamIds) {
      if (id.trim()) ordered.add(id.trim());
    }
  }
  const tail = [...ordered].filter((id) => id !== "auto").sort((a, b) => a.localeCompare(b));
  return ["auto", ...tail];
}
function newClawChannel(provider, agentProfile, platformCredential) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const fallbackId = `im-${provider}-${Date.now()}`;
  const defaultName = defaultClawProviderLabel(provider);
  const profileName = agentProfile?.name?.trim() || defaultName;
  return {
    id: globalThis.crypto?.randomUUID?.() ?? fallbackId,
    provider,
    label: profileName,
    enabled: true,
    model: "auto",
    threadId: "",
    workspaceRoot: "",
    conversations: [],
    agentProfile: {
      name: profileName,
      description: agentProfile?.description?.trim() ?? "",
      identity: agentProfile?.identity ?? "",
      personality: agentProfile?.personality ?? "",
      userContext: agentProfile?.userContext ?? "",
      replyRules: agentProfile?.replyRules ?? ""
    },
    ...platformCredential ? { platformCredential } : {},
    createdAt: now,
    updatedAt: now
  };
}
function normalizeClawComposerModel(raw) {
  const trimmed = raw.trim();
  return trimmed || "auto";
}
function activeClawChannel(state) {
  return state.clawChannels.find((channel) => channel.id === state.activeClawChannelId) ?? null;
}
function addClawThreadId(ids, threadId) {
  const id = threadId?.trim() ?? "";
  if (id) ids.add(id);
}
function clawThreadIdsFromChannels(channels) {
  const ids = /* @__PURE__ */ new Set();
  for (const channel of channels) {
    addClawThreadId(ids, channel.threadId);
    for (const conversation of channel.conversations) {
      addClawThreadId(ids, conversation.localThreadId);
    }
  }
  return ids;
}
function clawThreadTitleLooksManaged(title) {
  const trimmed = title?.trim() ?? "";
  return trimmed.startsWith(CLAW_MANAGED_INSTRUCTIONS_HEADING) || trimmed.startsWith("[Claw:") || trimmed.startsWith("[Claw IM:") || trimmed.startsWith("[Claw]");
}
function isClawThread(thread, channels = []) {
  return clawThreadTitleLooksManaged(thread.title) || clawThreadIdsFromChannels(channels).has(thread.id);
}
const LEGAL_RESEARCH_TITLE_PREFIXES = ["法律调研:", "法律调研："];
function isLegalResearchThread(thread) {
  const trimmed = thread.title?.trim() ?? "";
  return LEGAL_RESEARCH_TITLE_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}
const KNOWLEDGE_TITLE_PREFIXES = ["知识库全局对话", "知识库："];
function isKnowledgeThread(thread) {
  const trimmed = thread.title?.trim() ?? "";
  return KNOWLEDGE_TITLE_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}
function optimisticUserModelLabel(composerModel, threadModel) {
  const composer = composerModel.trim();
  if (composer && composer.toLowerCase() !== "auto") return composer;
  const model = threadModel?.trim();
  return model || void 0;
}
function rememberTurnModel(threadId, itemId, model) {
  const thread = threadId.trim();
  const item = itemId.trim();
  const label = model.trim();
  if (!thread || !item || !label) return;
  const key = `${thread}|${item}`;
  const map = loadTurnModelMap();
  delete map[key];
  map[key] = label;
  saveTurnModelMap(map);
}
function hydrateBlockModelLabels(threadId, blocks) {
  const map = loadTurnModelMap();
  let changed = false;
  const next = blocks.map((block) => {
    if (block.kind !== "user") return block;
    if (block.modelLabel) return block;
    const label = map[`${threadId}|${block.id}`];
    if (!label) return block;
    changed = true;
    return { ...block, modelLabel: label };
  });
  return changed ? next : blocks;
}
function defaultClawProviderLabel(provider) {
  if (provider === "weixin") return "weixin agent";
  if (provider === "qq") return "QQ agent";
  if (provider === "dingtalk") return "DingTalk agent";
  if (provider === "wecom") return "WeCom agent";
  return "feishu agent";
}
function loadTurnModelMap() {
  try {
    const raw = readBrowserStorageItem(TURN_MODEL_STORAGE_KEY) ?? readBrowserStorageItem(LEGACY_TURN_MODEL_STORAGE_KEY);
    if (!raw) return {};
    const map = normalizeTurnModelMap(JSON.parse(raw));
    if (!readBrowserStorageItem(TURN_MODEL_STORAGE_KEY)) {
      saveTurnModelMap(map);
    }
    return map;
  } catch {
    return {};
  }
}
function normalizeTurnModelMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const entries = [];
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const key = rawKey.trim();
    const value = typeof rawValue === "string" ? rawValue.trim() : "";
    if (!key || !key.includes("|") || !value) continue;
    entries.push([key, value]);
  }
  const recent = entries.slice(-500);
  return Object.fromEntries(recent);
}
function saveTurnModelMap(map) {
  writeBrowserStorageItem(TURN_MODEL_STORAGE_KEY, JSON.stringify(normalizeTurnModelMap(map)));
}
function clawThreadPlaceholder(channel, threadId, workspaceRoot) {
  return {
    id: threadId,
    title: `[Claw:${channel.label}]`,
    updatedAt: channel.updatedAt,
    model: channel.model,
    mode: "agent",
    workspace: workspaceRoot
  };
}
function clawThreadIdForProvider(channel, conversation) {
  if (conversation) {
    const mapped2 = conversation.localThreadId.trim();
    if (mapped2) return mapped2;
  }
  const mapped = channel.threadId.trim();
  if (mapped) return mapped;
  return "";
}
function clawChannelTitle(channel) {
  return `[Claw:${channel.label}]`;
}
function clawImChannelTitle(channel) {
  return `[Claw IM:${channel.label}]`;
}
function titleMatchesClawChannel(thread, channel) {
  const title = thread.title.trim();
  return title.startsWith(clawChannelTitle(channel)) || title.startsWith(clawImChannelTitle(channel));
}
function updatedAtMs(thread) {
  const value = Date.parse(thread.updatedAt);
  return Number.isFinite(value) ? value : 0;
}
function findRecoverableClawThread(threads, channels, channel) {
  const knownThreadIds = clawThreadIdsFromChannels(channels);
  const candidates = threads.filter((thread) => thread.archived !== true).filter((thread) => !knownThreadIds.has(thread.id)).filter((thread) => clawThreadTitleLooksManaged(thread.title)).sort((a, b) => updatedAtMs(b) - updatedAtMs(a));
  return candidates.find((thread) => thread.title.trim().startsWith(CLAW_MANAGED_INSTRUCTIONS_HEADING)) ?? candidates.find((thread) => titleMatchesClawChannel(thread, channel)) ?? null;
}
function resolveClawThreadId(input) {
  const configured = input.configuredThreadId.trim();
  const recovered = input.recoveredThreadId?.trim() ?? "";
  if (!configured) return recovered;
  if (!input.configuredThreadExists) return recovered;
  if (recovered && !input.configuredThreadHasUserMessages) return recovered;
  return configured;
}
async function threadExists(provider, threadId) {
  try {
    await provider.getThreadDetail(threadId);
    return true;
  } catch {
    return false;
  }
}
async function threadHasUserMessages(provider, threadId) {
  try {
    const detail = await provider.getThreadDetail(threadId);
    return detail.blocks.some((block) => block.kind === "user");
  } catch {
    return true;
  }
}
function channelWithClawThreadMapping(channel, threadId, now, conversationId) {
  const next = {
    ...channel,
    threadId,
    updatedAt: now
  };
  if (!conversationId) return next;
  return {
    ...next,
    conversations: channel.conversations.map(
      (conversation) => conversation.id === conversationId ? { ...conversation, localThreadId: threadId, updatedAt: now } : conversation
    )
  };
}
function createClawActions(options) {
  const {
    set,
    get,
    i18n,
    getProvider: getProvider2,
    newClawChannel: newClawChannel2,
    normalizeClawComposerModel: normalizeClawComposerModel2,
    activeClawChannel: activeClawChannel2,
    normalizeWorkspaceRoot: normalizeWorkspaceRoot2,
    formatRuntimeError: formatRuntimeError2,
    shouldOpenSettingsForError: shouldOpenSettingsForError2,
    clearedThreadSelection: clearedThreadSelection2,
    sseAbortRef: sseAbortRef2,
    clearBusyWatchdog: clearBusyWatchdog2
  } = options;
  return {
    appendLocalClawTurn: (userText, replyText) => set((state) => {
      const now = Date.now();
      return {
        blocks: [
          ...state.blocks,
          {
            kind: "user",
            id: `local-user-${now}`,
            createdAt: new Date(now).toISOString(),
            text: userText
          },
          {
            kind: "assistant",
            id: `local-assistant-${now}`,
            createdAt: new Date(now + 1).toISOString(),
            text: replyText
          }
        ],
        liveReasoning: "",
        liveAssistant: "",
        error: null
      };
    }),
    refreshClawChannels: async () => {
      if (typeof window.dsGui === "undefined") return;
      const settings = await rendererRuntimeClient.getSettings();
      const channels = settings.claw.channels;
      const current = get().activeClawChannelId;
      const activeId = current && channels.some((channel) => channel.id === current && channel.enabled) ? current : channels.find((channel) => channel.enabled)?.id ?? "";
      set({ clawChannels: channels, activeClawChannelId: activeId });
      if (get().route === "claw" && !activeId) {
        sseAbortRef2.current?.abort();
        sseAbortRef2.current = null;
        clearBusyWatchdog2();
        set({ ...clearedThreadSelection2(), route: "claw", clawChannels: channels, activeClawChannelId: "" });
        return;
      }
      if (get().route === "claw" && activeId) {
        void get().selectClawChannel(activeId);
      }
    },
    addClawChannel: async (provider, agentProfile, platformCredential, optionsArg) => {
      if (typeof window.dsGui === "undefined") return;
      const preserveRoute = optionsArg?.preserveRoute === true;
      const settings = await rendererRuntimeClient.getSettings();
      const targetChannelId = optionsArg?.channelId?.trim() ?? "";
      const existing = targetChannelId ? settings.claw.channels.find((channel2) => channel2.id === targetChannelId) : null;
      if (existing) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const profileName = agentProfile?.name?.trim() ?? "";
        const updatedChannel = {
          ...existing,
          label: profileName || existing.label,
          model: optionsArg?.model ?? existing.model,
          workspaceRoot: optionsArg?.workspaceRoot?.trim() ?? existing.workspaceRoot,
          enabled: optionsArg?.enabled ?? existing.enabled,
          agentProfile: {
            name: profileName,
            description: agentProfile?.description?.trim() ?? "",
            identity: agentProfile?.identity ?? "",
            personality: agentProfile?.personality ?? "",
            userContext: agentProfile?.userContext ?? "",
            replyRules: agentProfile?.replyRules ?? ""
          },
          platformCredential: platformCredential ?? existing.platformCredential,
          updatedAt: now
        };
        const channels2 = settings.claw.channels.map(
          (channel2) => channel2.id === existing.id ? updatedChannel : channel2
        );
        const saved2 = await rendererRuntimeClient.setSettings({
          claw: {
            enabled: true,
            im: {
              enabled: true,
              provider,
              ...optionsArg?.im ?? {}
            },
            channels: channels2
          }
        });
        set({
          clawChannels: saved2.claw.channels,
          activeClawChannelId: existing.id,
          ...preserveRoute ? {} : { route: "claw" }
        });
        if (!preserveRoute) await get().selectClawChannel(existing.id);
        return;
      }
      const duplicateProvider = settings.claw.channels.find((channel2) => channel2.provider === provider);
      if (duplicateProvider) {
        const providerLabel = provider === "weixin" ? "WeChat" : provider === "qq" ? "QQ" : provider === "dingtalk" ? "DingTalk" : provider === "wecom" ? "WeCom" : "Feishu / Lark";
        throw new Error(i18n.t("common:connectPhoneProviderAlreadyConnected", { provider: providerLabel }));
      }
      const channel = newClawChannel2(provider, agentProfile, platformCredential);
      const nextChannel = {
        ...channel,
        model: optionsArg?.model ?? channel.model,
        workspaceRoot: optionsArg?.workspaceRoot?.trim() ?? channel.workspaceRoot,
        enabled: optionsArg?.enabled ?? channel.enabled
      };
      const channels = [...settings.claw.channels, nextChannel];
      const saved = await rendererRuntimeClient.setSettings({
        claw: {
          enabled: true,
          im: {
            enabled: true,
            provider,
            ...optionsArg?.im ?? {}
          },
          channels
        }
      });
      set({
        clawChannels: saved.claw.channels,
        activeClawChannelId: nextChannel.id,
        ...preserveRoute ? {} : { route: "claw" }
      });
      if (!preserveRoute) await get().selectClawChannel(nextChannel.id);
    },
    selectClawChannel: async (channelId) => {
      if (get().runtimeConnection !== "ready") {
        set({ activeClawChannelId: channelId, error: i18n.t("common:runtimeActionNeedsConnection") });
        return;
      }
      if (typeof window.dsGui === "undefined") return;
      const settings = await rendererRuntimeClient.getSettings();
      const channels = settings.claw.channels;
      const channel = channels.find((item) => item.id === channelId);
      if (!channel) {
        set({ clawChannels: channels, activeClawChannelId: "" });
        return;
      }
      set({ route: "claw", clawChannels: channels, activeClawChannelId: channel.id, composerModel: channel.model });
      const provider = getProvider2();
      const latestConversation = [...channel.conversations].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ?? null;
      const desiredWorkspaceRoot = normalizeWorkspaceRoot2(
        latestConversation?.workspaceRoot || channel.workspaceRoot || settings.claw.im.workspaceRoot || settings.workspaceRoot
      );
      let threadId = clawThreadIdForProvider(channel, latestConversation);
      const recoveredThread = findRecoverableClawThread(get().threads, channels, channel);
      const configuredThreadExists = threadId ? await threadExists(provider, threadId) : false;
      const configuredThreadHasUserMessages = threadId && configuredThreadExists ? await threadHasUserMessages(provider, threadId) : false;
      const configuredThreadId = threadId;
      threadId = resolveClawThreadId({
        configuredThreadId,
        recoveredThreadId: recoveredThread?.id ?? "",
        configuredThreadExists,
        configuredThreadHasUserMessages
      });
      let createdThread = null;
      if (!threadId) {
        if (!latestConversation) {
          if (configuredThreadId) {
            const now = (/* @__PURE__ */ new Date()).toISOString();
            const nextChannels = channels.map(
              (item) => item.id === channel.id ? { ...item, threadId: "", updatedAt: now } : item
            );
            const saved = await rendererRuntimeClient.setSettings({ claw: { channels: nextChannels } });
            set({ clawChannels: saved.claw.channels });
          }
          sseAbortRef2.current?.abort();
          sseAbortRef2.current = null;
          clearBusyWatchdog2();
          set({
            ...clearedThreadSelection2(),
            route: "claw",
            activeClawChannelId: channel.id,
            composerModel: channel.model,
            error: null
          });
          return;
        }
        try {
          const thread = await provider.createThread({
            workspace: desiredWorkspaceRoot,
            title: clawChannelTitle(channel),
            mode: "agent"
          });
          threadId = thread.id;
          createdThread = thread;
        } catch (error) {
          set({
            error: formatRuntimeError2(error),
            ...shouldOpenSettingsForError2(error) ? { route: "settings", settingsSection: "agents" } : {}
          });
          return;
        }
      }
      if (!channel.threadId.trim() || latestConversation && !latestConversation.localThreadId.trim() || threadId !== configuredThreadId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const nextChannels = channels.map(
          (item) => item.id === channel.id ? channelWithClawThreadMapping(item, threadId, now, latestConversation?.id) : item
        );
        const saved = await rendererRuntimeClient.setSettings({ claw: { channels: nextChannels } });
        set({ clawChannels: saved.claw.channels });
      }
      const placeholder = clawThreadPlaceholder(channel, threadId, desiredWorkspaceRoot);
      set((state) => ({
        threads: state.threads.some((thread) => thread.id === threadId) ? state.threads : [createdThread ?? recoveredThread ?? placeholder, ...state.threads]
      }));
      await get().selectThread(threadId);
      set({ route: "claw", activeClawChannelId: channel.id });
    },
    selectClawConversation: async (channelId, threadId) => {
      if (get().runtimeConnection !== "ready") {
        set({ activeClawChannelId: channelId, error: i18n.t("common:runtimeActionNeedsConnection") });
        return;
      }
      if (typeof window.dsGui === "undefined") return;
      const settings = await rendererRuntimeClient.getSettings();
      const channels = settings.claw.channels;
      const channel = channels.find((item) => item.id === channelId);
      if (!channel) {
        set({ clawChannels: channels, activeClawChannelId: "" });
        return;
      }
      const requestedThreadId = threadId.trim();
      const conversation = channel.conversations.find(
        (item) => item.localThreadId.trim() === requestedThreadId
      );
      if (!conversation) {
        await get().selectClawChannel(channelId);
        return;
      }
      set({
        route: "claw",
        clawChannels: channels,
        activeClawChannelId: channel.id,
        composerModel: channel.model
      });
      const provider = getProvider2();
      const workspaceRoot = normalizeWorkspaceRoot2(
        conversation.workspaceRoot || channel.workspaceRoot || settings.claw.im.workspaceRoot || settings.workspaceRoot
      );
      let targetThreadId = clawThreadIdForProvider(channel, conversation);
      const configuredThreadId = targetThreadId;
      const configuredThreadExists = targetThreadId ? await threadExists(provider, targetThreadId) : false;
      if (!configuredThreadExists) {
        targetThreadId = "";
      }
      if (!targetThreadId) {
        try {
          const thread = await provider.createThread({
            workspace: workspaceRoot,
            title: clawChannelTitle(channel),
            mode: "agent"
          });
          targetThreadId = thread.id;
          set((state) => ({
            threads: state.threads.some((item) => item.id === thread.id) ? state.threads : [thread, ...state.threads]
          }));
        } catch (error) {
          set({
            error: formatRuntimeError2(error),
            ...shouldOpenSettingsForError2(error) ? { route: "settings", settingsSection: "agents" } : {}
          });
          return;
        }
      }
      const placeholder = clawThreadPlaceholder(channel, targetThreadId, workspaceRoot);
      set((state) => ({
        threads: state.threads.some((thread) => thread.id === targetThreadId) ? state.threads : [placeholder, ...state.threads]
      }));
      if (!conversation.localThreadId.trim() || targetThreadId !== configuredThreadId) {
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const nextChannels = channels.map(
          (item) => item.id === channel.id ? channelWithClawThreadMapping(item, targetThreadId, now, conversation.id) : item
        );
        const saved = await rendererRuntimeClient.setSettings({ claw: { channels: nextChannels } });
        set({ clawChannels: saved.claw.channels });
      }
      await get().selectThread(targetThreadId);
      set({ route: "claw", activeClawChannelId: channel.id });
    },
    deleteClawChannel: async (channelId) => {
      if (typeof window.dsGui === "undefined") return;
      const settings = await rendererRuntimeClient.getSettings();
      const channel = settings.claw.channels.find((item) => item.id === channelId);
      const channels = settings.claw.channels.filter((item) => item.id !== channelId);
      const saved = await rendererRuntimeClient.setSettings({ claw: { channels } });
      const nextChannel = saved.claw.channels.find((item) => item.enabled) ?? null;
      set({
        clawChannels: saved.claw.channels,
        activeClawChannelId: nextChannel?.id ?? ""
      });
      if (channel && get().runtimeConnection === "ready") {
        const threadId = clawThreadIdForProvider(channel);
        if (threadId) {
          const provider = getProvider2();
          await provider.deleteThread(threadId).catch(() => void 0);
        }
      }
      if (nextChannel) {
        await get().selectClawChannel(nextChannel.id);
      } else {
        sseAbortRef2.current?.abort();
        sseAbortRef2.current = null;
        clearBusyWatchdog2();
        set({ ...clearedThreadSelection2(), route: "claw" });
      }
    },
    resetClawChannelSession: async (channelId) => {
      if (get().runtimeConnection !== "ready") {
        set({ error: i18n.t("common:runtimeActionNeedsConnection") });
        return;
      }
      if (typeof window.dsGui === "undefined") return;
      const settings = await rendererRuntimeClient.getSettings();
      const channel = settings.claw.channels.find((item) => item.id === channelId);
      if (!channel) return;
      const provider = getProvider2();
      const oldThreadId = clawThreadIdForProvider(channel);
      try {
        const thread = await provider.createThread({
          workspace: normalizeWorkspaceRoot2(
            channel.workspaceRoot || settings.claw.im.workspaceRoot || settings.workspaceRoot
          ),
          title: clawChannelTitle(channel),
          mode: "agent"
        });
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const channels = settings.claw.channels.map(
          (item) => item.id === channel.id ? {
            ...item,
            threadId: thread.id,
            conversations: item.conversations.map((conversation) => ({
              ...conversation,
              localThreadId: thread.id,
              updatedAt: now
            })),
            updatedAt: now
          } : item
        );
        const saved = await rendererRuntimeClient.setSettings({ claw: { channels } });
        set((state) => ({
          route: "claw",
          activeClawChannelId: channel.id,
          clawChannels: saved.claw.channels,
          threads: state.threads.some((item) => item.id === thread.id) ? state.threads : [thread, ...state.threads]
        }));
        await get().selectThread(thread.id);
        if (oldThreadId && oldThreadId !== thread.id) {
          await provider.deleteThread(oldThreadId).catch(() => void 0);
          await get().refreshThreads();
        }
        set({ error: i18n.t("common:clawSessionCleared") });
      } catch (error) {
        set({
          error: formatRuntimeError2(error),
          ...shouldOpenSettingsForError2(error) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    setClawChannelModel: async (channelId, model) => {
      if (typeof window.dsGui === "undefined") return;
      const normalized = normalizeClawComposerModel2(model);
      const settings = await rendererRuntimeClient.getSettings();
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const channels = settings.claw.channels.map(
        (channel) => channel.id === channelId ? { ...channel, model: normalized, updatedAt: now } : channel
      );
      const saved = await rendererRuntimeClient.setSettings({ claw: { channels } });
      set({
        clawChannels: saved.claw.channels,
        composerModel: normalized,
        error: i18n.t("common:clawModelChanged", { model: normalized })
      });
    }
  };
}
function threadBelongsToWorkspace(thread, workspaceRoot) {
  const normalizedWorkspace = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspace) return false;
  return normalizeWorkspaceRoot(thread.workspace) === normalizedWorkspace;
}
function hasPendingRuntimeWork(block) {
  if (block.kind === "tool") return block.status === "running";
  if (block.kind === "compaction") return block.status === "running";
  if (block.kind === "review") return block.status === "running";
  if (block.kind === "approval") return block.status === "pending";
  if (block.kind === "user_input") return block.status === "pending";
  return false;
}
function settlePendingRuntimeWorkAfterInterrupt(blocks) {
  let changed = false;
  const next = blocks.map((block) => {
    if (block.kind === "tool" && block.status === "running") {
      changed = true;
      return { ...block, status: "error" };
    }
    if (block.kind === "compaction" && block.status === "running") {
      changed = true;
      return { ...block, status: "error" };
    }
    if (block.kind === "review" && block.status === "running") {
      changed = true;
      return { ...block, status: "error" };
    }
    if (block.kind === "approval" && block.status === "pending") {
      changed = true;
      return { ...block, status: "error" };
    }
    if (block.kind === "user_input" && block.status === "pending") {
      changed = true;
      return { ...block, status: "cancelled" };
    }
    return block;
  });
  return changed ? next : blocks;
}
function threadSnapshotLooksRunning(blocks, threadStatus) {
  if (threadStatus != null && threadStatus.trim()) {
    return runtimeStatusLooksRunning(threadStatus);
  }
  return blocks.some(hasPendingRuntimeWork);
}
function findLatestUserBlockId(blocks) {
  for (let idx = blocks.length - 1; idx >= 0; idx -= 1) {
    const block = blocks[idx];
    if (block?.kind === "user") return block.id;
  }
  return null;
}
function upsertUserBlock(blocks, ev) {
  const nextBlock = {
    kind: "user",
    id: ev.itemId,
    createdAt: ev.createdAt,
    text: ev.text,
    ...ev.modelLabel ? { modelLabel: ev.modelLabel } : {},
    ...ev.managedBy ? { managedBy: ev.managedBy } : {},
    ...ev.meta ? { meta: ev.meta } : {}
  };
  const existingIndex = blocks.findIndex((block) => block.kind === "user" && block.id === ev.itemId);
  if (existingIndex < 0) return [...blocks, nextBlock];
  const current = blocks[existingIndex];
  const meta = mergeRuntimeDisclosureMeta(
    current.kind === "user" ? current.meta : void 0,
    nextBlock.kind === "user" ? nextBlock.meta : void 0
  );
  const merged = {
    ...current,
    ...nextBlock,
    createdAt: current.createdAt ?? nextBlock.createdAt,
    ...meta ? { meta } : {}
  };
  const next = [...blocks];
  next[existingIndex] = merged;
  return next;
}
function mergeRuntimeDisclosureMeta(current, next) {
  if (!current && !next) return void 0;
  return {
    ...current ?? {},
    ...next ?? {}
  };
}
function reconcileOptimisticUserBlock(blocks, optimisticId, runtimeId, fallbackText, modelLabel) {
  return blocks.map((block) => {
    if (block.kind !== "user" || block.id !== optimisticId) return block;
    return {
      ...block,
      id: runtimeId,
      ...fallbackText && !block.text.trim() ? { text: fallbackText } : {},
      ...modelLabel && !block.modelLabel ? { modelLabel } : {}
    };
  });
}
function collectAssistantTextForTurn(blocks, userBlockId, liveAssistant) {
  const userIndex = blocks.findIndex((block) => block.kind === "user" && block.id === userBlockId);
  if (userIndex < 0) return liveAssistant.trim();
  const parts = [];
  for (let index = userIndex + 1; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block.kind === "user") break;
    if (block.kind === "assistant" && block.text.trim()) {
      parts.push(block.text.trim());
    }
  }
  if (liveAssistant.trim()) parts.push(liveAssistant.trim());
  return parts.join("\n\n").trim();
}
function clearedThreadSelection() {
  return {
    activeThreadId: null,
    activeThreadGoal: null,
    activeThreadTodos: null,
    blocks: [],
    lastSeq: 0,
    appliedSeq: 0,
    liveReasoning: "",
    liveAssistant: "",
    busy: false,
    currentTurnId: null,
    currentTurnUserId: null,
    turnStartedAtByUserId: {},
    turnDurationByUserId: {},
    turnReasoningFirstAtByUserId: {},
    turnReasoningLastAtByUserId: {},
    inspectorSelectedId: null,
    queuedMessages: []
  };
}
async function findReusableEmptyThreadId(state, provider, workspaceRoot, isReusableThread = () => true) {
  const normalizedWorkspace = normalizeWorkspaceRoot(workspaceRoot);
  if (!normalizedWorkspace) return null;
  const activeThread = state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) : null;
  if (activeThread && isReusableThread(activeThread) && normalizeWorkspaceRoot(activeThread.workspace) === normalizedWorkspace && !threadHasUserMessage(state.blocks)) {
    return activeThread.id;
  }
  const candidates = state.threads.filter(
    (thread) => thread.id !== activeThread?.id && isReusableThread(thread) && normalizeWorkspaceRoot(thread.workspace) === normalizedWorkspace
  ).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  for (const thread of candidates) {
    try {
      const { blocks } = await provider.getThreadDetail(thread.id);
      if (!threadHasUserMessage(blocks)) return thread.id;
    } catch {
    }
  }
  return null;
}
function runtimeStatusLooksRunning(status) {
  const normalized = status?.trim().toLowerCase();
  return normalized === "running" || normalized === "in_progress" || normalized === "queued" || normalized === "started";
}
function threadHasUserMessage(blocks) {
  return blocks.some((block) => block.kind === "user");
}
const sideAbortControllers = /* @__PURE__ */ new Map();
function compactTitlePrefix(value) {
  return Array.from(value.trim()).slice(0, 5).join("");
}
function defaultSideTitle(parentTitle, parentThreadId) {
  const trimmed = parentTitle.trim();
  if (trimmed) return `${compactTitlePrefix(trimmed)} · side`;
  return `${parentThreadId.slice(0, 8)} · side`;
}
function defaultSideModel(state, parentThreadId) {
  const parent = state.threads.find((thread) => thread.id === parentThreadId);
  if (parent?.model) return parent.model;
  if (state.composerModel) return state.composerModel;
  return DEFAULT_JUSCITE_MODEL;
}
function sideReasoningEffortRequestValue(value) {
  const normalized = value.trim().toLowerCase();
  if (normalized === "low") return "off";
  if (normalized === "medium" || normalized === "high" || normalized === "max") return normalized;
  return void 0;
}
function patchSide(state, sideId, patch) {
  const current = state.sideConversations[sideId];
  if (!current) return {};
  return { sideConversations: { ...state.sideConversations, [sideId]: patch(current) } };
}
function setSidePanel(panel, patch) {
  return { ...panel, ...patch };
}
function flushSideLiveBlocks(side) {
  let nextBlocks = side.blocks;
  let nextLiveReasoning = side.liveReasoning;
  let nextLiveAssistant = side.liveAssistant;
  if (nextLiveReasoning) {
    const id = `live_reasoning_${side.lastSeq || Date.now()}`;
    nextBlocks = [
      ...nextBlocks,
      { kind: "reasoning", id, createdAt: (/* @__PURE__ */ new Date()).toISOString(), text: nextLiveReasoning }
    ];
    nextLiveReasoning = "";
  }
  if (nextLiveAssistant) {
    const id = `live_assistant_${side.lastSeq || Date.now()}`;
    nextBlocks = [
      ...nextBlocks,
      { kind: "assistant", id, createdAt: (/* @__PURE__ */ new Date()).toISOString(), text: nextLiveAssistant }
    ];
    nextLiveAssistant = "";
  }
  if (nextBlocks === side.blocks) return { side, blocks: nextBlocks };
  return {
    side: { ...side, blocks: nextBlocks, liveReasoning: nextLiveReasoning, liveAssistant: nextLiveAssistant },
    blocks: nextBlocks
  };
}
function buildSideSink(sideId, ctx) {
  return {
    onSeq: (seq) => {
      ctx.set((s) => patchSide(s, sideId, (side) => ({ ...side, lastSeq: Math.max(side.lastSeq, seq) })));
    },
    onUserMessage: (ev) => {
      ctx.set(
        (s) => patchSide(s, sideId, (side) => {
          const flushed = flushSideLiveBlocks(side);
          const blocks = upsertUserBlock(flushed.blocks, ev);
          return {
            ...flushed.side,
            blocks,
            busy: true,
            turnId: ev.turnId ?? side.turnId,
            userItemId: ev.itemId
          };
        })
      );
    },
    onDeltas: (deltas) => {
      if (deltas.length === 0) return;
      ctx.set(
        (s) => patchSide(s, sideId, (side) => {
          const seqs = deltas.map((delta) => delta.seq).filter((value) => typeof value === "number");
          const lastSeq = seqs.length > 0 ? Math.max(side.lastSeq, ...seqs) : side.lastSeq;
          let liveReasoning = side.liveReasoning;
          let liveAssistant = side.liveAssistant;
          for (const delta of deltas) {
            if (delta.kind === "agent_reasoning") liveReasoning += delta.text;
            else liveAssistant += delta.text;
          }
          return {
            ...side,
            lastSeq,
            liveReasoning,
            liveAssistant,
            busy: true
          };
        })
      );
    },
    onTool: (ev) => {
      ctx.set(
        (s) => patchSide(s, sideId, (side) => {
          const flushed = flushSideLiveBlocks(side);
          const idx = flushed.blocks.findIndex((b) => b.kind === "tool" && b.id === ev.itemId);
          let blocks;
          if (idx >= 0) {
            const cur = flushed.blocks[idx];
            if (cur.kind !== "tool") return flushed.side;
            const next = {
              ...cur,
              summary: ev.summary || cur.summary,
              status: ev.status,
              toolKind: ev.toolKind ?? cur.toolKind,
              detail: ev.detail ?? cur.detail,
              filePath: ev.filePath ?? cur.filePath,
              meta: ev.meta ?? cur.meta
            };
            blocks = [...flushed.blocks];
            blocks[idx] = next;
          } else {
            const block = {
              kind: "tool",
              id: ev.itemId,
              createdAt: (/* @__PURE__ */ new Date()).toISOString(),
              summary: ev.summary,
              status: ev.status,
              toolKind: ev.toolKind,
              detail: ev.detail,
              filePath: ev.filePath,
              meta: ev.meta
            };
            blocks = [...flushed.blocks, block];
          }
          return { ...flushed.side, blocks, busy: true };
        })
      );
    },
    onCompaction: (ev) => {
      ctx.set(
        (s) => patchSide(s, sideId, (side) => {
          const flushed = flushSideLiveBlocks(side);
          const block = {
            kind: "compaction",
            id: ev.itemId,
            createdAt: ev.createdAt ?? (/* @__PURE__ */ new Date()).toISOString(),
            summary: ev.summary,
            status: ev.status,
            detail: ev.detail,
            auto: ev.auto
          };
          return { ...flushed.side, blocks: [...flushed.blocks, block] };
        })
      );
    },
    onApproval: (req) => {
      ctx.set(
        (s) => patchSide(s, sideId, (side) => ({
          ...side,
          blocks: [
            ...side.blocks,
            {
              kind: "approval",
              id: `appr_${Date.now()}`,
              createdAt: (/* @__PURE__ */ new Date()).toISOString(),
              approvalId: req.approvalId,
              summary: req.summary,
              toolName: req.toolName,
              status: "pending",
              ...req.meta ? { meta: req.meta } : {}
            }
          ]
        }))
      );
    },
    onUserInput: (req) => {
      ctx.set(
        (s) => patchSide(s, sideId, (side) => ({
          ...side,
          blocks: [
            ...side.blocks,
            {
              kind: "user_input",
              id: `ui_${Date.now()}`,
              createdAt: (/* @__PURE__ */ new Date()).toISOString(),
              requestId: req.requestId,
              questions: req.questions,
              status: "pending"
            }
          ]
        }))
      );
    },
    onUserInputStatus: (ev) => {
      ctx.set(
        (s) => patchSide(s, sideId, (side) => ({
          ...side,
          blocks: side.blocks.map(
            (block) => block.kind === "user_input" && block.requestId === ev.itemId ? { ...block, status: ev.status } : block
          )
        }))
      );
    },
    onGoal: () => {
    },
    onTodos: () => {
    },
    onTurnComplete: () => {
      ctx.set(
        (s) => patchSide(s, sideId, (side) => {
          const flushed = flushSideLiveBlocks(side);
          return { ...flushed.side, busy: false, turnId: null };
        })
      );
    },
    onError: (err) => {
      ctx.set(
        (s) => patchSide(s, sideId, (side) => ({
          ...side,
          busy: false,
          error: ctx.formatRuntimeError(err)
        }))
      );
    },
    onUsage: (usage) => {
    }
  };
}
function teardownSideSubscription(sideId) {
  const ac = sideAbortControllers.get(sideId);
  if (ac) {
    ac.abort();
    sideAbortControllers.delete(sideId);
  }
}
function startSideSubscription(sideId, sinceSeq, ctx) {
  teardownSideSubscription(sideId);
  const ac = new AbortController();
  sideAbortControllers.set(sideId, ac);
  const sink = buildSideSink(sideId, ctx);
  const provider = ctx.getProvider();
  void provider.subscribeThreadEvents(sideId, sinceSeq, sink, ac.signal);
}
function createSideActions(ctx) {
  const actions = {
    spawnSideConversation: async (seedText) => {
      const state = ctx.get();
      const parentId = state.activeThreadId;
      if (!parentId) {
        ctx.set({ error: ctx.t("common:sideConversationNeedsActiveThread") });
        return null;
      }
      if (state.runtimeConnection !== "ready") {
        ctx.set({ error: ctx.t("common:runtimeActionNeedsConnection") });
        return null;
      }
      const provider = ctx.getProvider();
      if (typeof provider.forkThread !== "function") {
        ctx.set({ error: ctx.t("common:runtimeFeatureUnsupported") });
        return null;
      }
      const parentThread = state.threads.find((thread) => thread.id === parentId);
      const title = defaultSideTitle(parentThread?.title ?? "", parentId);
      let forked;
      try {
        forked = await provider.forkThread(parentId, { relation: "side", title });
      } catch (e) {
        ctx.set({
          error: ctx.formatRuntimeError(e),
          ...ctx.shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        return null;
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const inheritedAt = (/* @__PURE__ */ new Date()).toISOString();
      const side = {
        threadId: forked.id,
        parentThreadId: parentId,
        title: forked.title ?? title,
        createdAt: now,
        inheritedAt,
        blocks: [],
        liveReasoning: "",
        liveAssistant: "",
        lastSeq: 0,
        input: "",
        model: defaultSideModel(state, parentId),
        reasoningEffort: "max",
        busy: false,
        turnId: null,
        userItemId: null,
        error: null
      };
      ctx.set((s) => ({
        sideConversations: { ...s.sideConversations, [forked.id]: side },
        sidePanel: setSidePanel(s.sidePanel, { open: true, activeSideId: forked.id })
      }));
      startSideSubscription(forked.id, 0, ctx);
      if (seedText && seedText.trim()) {
        const started = await actions.sendSideMessage(forked.id, seedText.trim());
        if (!started) return forked.id;
      }
      return forked.id;
    },
    openSideConversationDraft: () => {
      ctx.set((s) => ({
        sidePanel: setSidePanel(s.sidePanel, { open: true, activeSideId: null })
      }));
    },
    sendSideMessage: async (sideId, text) => {
      const state = ctx.get();
      const side = state.sideConversations[sideId];
      if (!side) return false;
      if (side.busy) return false;
      const trimmed = text.trim();
      if (!trimmed) return false;
      const provider = ctx.getProvider();
      const reasoningEffort = sideReasoningEffortRequestValue(side.reasoningEffort);
      try {
        const { turnId } = await provider.sendUserMessage(sideId, trimmed, {
          model: side.model,
          ...reasoningEffort ? { reasoningEffort } : {}
        });
        ctx.set(
          (s) => patchSide(s, sideId, (cur) => ({
            ...cur,
            input: "",
            busy: true,
            turnId,
            error: null
          }))
        );
        startSideSubscription(sideId, side.lastSeq, ctx);
        return true;
      } catch (e) {
        ctx.set(
          (s) => patchSide(s, sideId, (cur) => ({
            ...cur,
            error: ctx.formatRuntimeError(e)
          }))
        );
        return false;
      }
    },
    interruptSide: async (sideId) => {
      const state = ctx.get();
      const side = state.sideConversations[sideId];
      if (!side || !side.turnId) return;
      const provider = ctx.getProvider();
      try {
        await provider.interruptTurn(sideId, side.turnId);
        ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, busy: false })));
      } catch (e) {
        ctx.set(
          (s) => patchSide(s, sideId, (cur) => ({
            ...cur,
            error: ctx.formatRuntimeError(e)
          }))
        );
      }
    },
    setSideInput: (sideId, text) => {
      ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, input: text })));
    },
    setSideModel: (sideId, model) => {
      ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, model })));
    },
    setSideReasoningEffort: (sideId, effort) => {
      ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, reasoningEffort: effort })));
    },
    selectSideConversation: (sideId) => {
      ctx.set((s) => {
        if (!s.sideConversations[sideId]) return {};
        return { sidePanel: setSidePanel(s.sidePanel, { activeSideId: sideId, open: true }) };
      });
    },
    setSidePanelOpen: (open) => {
      ctx.set((s) => ({ sidePanel: setSidePanel(s.sidePanel, { open }) }));
    },
    closeSideConversation: async (sideId) => {
      const state = ctx.get();
      const closingSide = state.sideConversations[sideId] ?? null;
      teardownSideSubscription(sideId);
      ctx.set((s) => {
        const next = { ...s.sideConversations };
        delete next[sideId];
        const nextActiveId = s.sidePanel.activeSideId === sideId && closingSide ? Object.values(next).find((side) => side.parentThreadId === closingSide.parentThreadId)?.threadId ?? null : s.sidePanel.activeSideId;
        const nextPanel = {
          open: nextActiveId ? s.sidePanel.open : false,
          activeSideId: nextActiveId
        };
        return { sideConversations: next, sidePanel: nextPanel };
      });
    },
    discardSideConversation: async (sideId) => {
      const state = ctx.get();
      const side = state.sideConversations[sideId];
      teardownSideSubscription(sideId);
      ctx.set((s) => {
        const next = { ...s.sideConversations };
        delete next[sideId];
        const nextActiveId = s.sidePanel.activeSideId === sideId && side ? Object.values(next).find((candidate) => candidate.parentThreadId === side.parentThreadId)?.threadId ?? null : s.sidePanel.activeSideId;
        const nextPanel = {
          open: nextActiveId ? s.sidePanel.open : false,
          activeSideId: nextActiveId
        };
        return { sideConversations: next, sidePanel: nextPanel };
      });
      if (side) {
        const provider = ctx.getProvider();
        try {
          await provider.deleteThread(sideId);
        } catch (e) {
          ctx.set({
            error: ctx.formatRuntimeError(e),
            ...ctx.shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
          });
        }
      }
    },
    promoteSideConversation: async (sideId) => {
      const state = ctx.get();
      const side = state.sideConversations[sideId];
      if (!side) return;
      try {
        const response = await window.dsGui.runtimeRequest(
          `/v1/threads/${encodeURIComponent(sideId)}`,
          "PATCH",
          JSON.stringify({ relation: "primary" })
        );
        if (!response.ok) {
          ctx.set({ error: ctx.formatRuntimeError(new Error(response.body || "promote failed")) });
          return;
        }
      } catch (e) {
        ctx.set({ error: ctx.formatRuntimeError(e) });
        return;
      }
      await ctx.get().refreshThreads();
      await actions.closeSideConversation(sideId);
    }
  };
  return actions;
}
let startupRuntimeProbeTimer = null;
let busyWatchdogTimer = null;
let busyRecoveryAttempts = 0;
let turnCompletionPollTimer = null;
let turnCompletionPollInFlight = null;
const STARTUP_RUNTIME_PROBE_DELAY_MS = 150;
function scheduleStartupRuntimeProbe(get, delayMs = STARTUP_RUNTIME_PROBE_DELAY_MS) {
  if (startupRuntimeProbeTimer) {
    clearTimeout(startupRuntimeProbeTimer);
  }
  startupRuntimeProbeTimer = setTimeout(() => {
    startupRuntimeProbeTimer = null;
    void get().probeRuntime("background");
  }, delayMs);
}
function clearBusyWatchdog() {
  if (busyWatchdogTimer) {
    clearTimeout(busyWatchdogTimer);
    busyWatchdogTimer = null;
  }
}
function resetBusyRecoveryAttempts() {
  busyRecoveryAttempts = 0;
}
function armBusyWatchdog$1(set, get, options) {
  clearBusyWatchdog();
  busyWatchdogTimer = setTimeout(() => {
    const state = get();
    if (!state.busy) return;
    busyRecoveryAttempts += 1;
    if (busyRecoveryAttempts <= options.maxAttempts && state.activeThreadId) {
      void state.recoverActiveTurn();
      return;
    }
    set((snapshot) => {
      const base = {
        ...options.finalizeBusyState(snapshot),
        busy: false,
        currentTurnId: null,
        error: options.busyTimeoutMessage()
      };
      return options.flushLiveBlocks(snapshot, base);
    });
    void get().drainQueuedMessages?.();
  }, options.timeoutMs);
}
function stopTurnCompletionPoll() {
  if (turnCompletionPollTimer) {
    clearInterval(turnCompletionPollTimer);
    turnCompletionPollTimer = null;
  }
}
function syncTurnCompletionPoll$1(set, get, options) {
  const ids = Object.keys(get().watchTurnCompletion).filter((id) => get().watchTurnCompletion[id]);
  if (ids.length === 0) {
    stopTurnCompletionPoll();
    return;
  }
  if (turnCompletionPollTimer != null) return;
  const tick = () => {
    if (turnCompletionPollInFlight) return;
    const task = pollTurnCompletionWatch(set, get, options);
    turnCompletionPollInFlight = task;
    const clearTask = () => {
      if (turnCompletionPollInFlight === task) turnCompletionPollInFlight = null;
    };
    void task.then(clearTask, clearTask);
  };
  turnCompletionPollTimer = setInterval(tick, 2500);
  void tick();
}
async function pollTurnCompletionWatch(set, get, options) {
  const state = get();
  if (state.runtimeConnection !== "ready") {
    stopTurnCompletionPoll();
    return;
  }
  const ids = Object.keys(state.watchTurnCompletion).filter((id) => state.watchTurnCompletion[id]);
  if (ids.length === 0) {
    stopTurnCompletionPoll();
    return;
  }
  const doneIds = [];
  for (const threadId of ids) {
    try {
      const { blocks, threadStatus } = await options.loadThreadState(state, threadId);
      if (!options.threadLooksRunning(blocks, threadStatus)) {
        doneIds.push(threadId);
      }
    } catch {
    }
  }
  if (doneIds.length > 0) {
    await options.onCompletedThreads(doneIds, state, set, get);
  }
  if (Object.keys(get().watchTurnCompletion).filter((id) => get().watchTurnCompletion[id]).length === 0) {
    stopTurnCompletionPoll();
  }
}
const BUSY_WATCHDOG_MS = 18e4;
const MAX_BUSY_RECOVERY_ATTEMPTS = 3;
const MAX_RUNTIME_EVENT_TIMER_AGE_MS = 30 * 6e4;
const CLOCK_SKEW_TOLERANCE_MS = 5e3;
const RUNTIME_STREAM_RECOVERING_KEY = "common:runtimeStreamRecovering";
const LEGACY_RUNTIME_STREAM_RECOVERING_VALUE = "runtimeStreamRecovering";
const COMPLETION_NOTIFICATION_DEDUPE_LIMIT = 200;
const MAX_WATCHED_COMPLETION_NOTIFICATIONS = 200;
const MAX_PENDING_CLAW_FEISHU_MIRRORS = 50;
const completionNotificationKeys = [];
const completionNotificationKeySet = /* @__PURE__ */ new Set();
const watchCompletionNotificationKeys = /* @__PURE__ */ new Map();
const pendingClawFeishuMirrors = /* @__PURE__ */ new Map();
function watchTurnCompletionNotification(threadId, now = Date.now()) {
  const normalizedThreadId = threadId.trim();
  if (!normalizedThreadId) return;
  watchCompletionNotificationKeys.delete(normalizedThreadId);
  watchCompletionNotificationKeys.set(normalizedThreadId, `watch:${normalizedThreadId}:${now}`);
  while (watchCompletionNotificationKeys.size > MAX_WATCHED_COMPLETION_NOTIFICATIONS) {
    const oldestThreadId = watchCompletionNotificationKeys.keys().next().value;
    if (!oldestThreadId) break;
    watchCompletionNotificationKeys.delete(oldestThreadId);
  }
}
function completionNotificationDedupeKeyForWatchedThread(threadId, now = Date.now()) {
  const normalizedThreadId = threadId?.trim();
  if (!normalizedThreadId) return `watch:unknown:${now}`;
  return watchCompletionNotificationKeys.get(normalizedThreadId) ?? `watch:${normalizedThreadId}:${now}`;
}
function rememberPendingClawFeishuMirror(turnId, mirror) {
  const normalizedTurnId = turnId.trim();
  const normalizedMirror = {
    threadId: mirror.threadId.trim(),
    userBlockId: mirror.userBlockId.trim(),
    userText: mirror.userText.trim()
  };
  if (!normalizedTurnId || !normalizedMirror.threadId || !normalizedMirror.userBlockId || !normalizedMirror.userText) {
    return;
  }
  pendingClawFeishuMirrors.delete(normalizedTurnId);
  pendingClawFeishuMirrors.set(normalizedTurnId, normalizedMirror);
  while (pendingClawFeishuMirrors.size > MAX_PENDING_CLAW_FEISHU_MIRRORS) {
    const oldestTurnId = pendingClawFeishuMirrors.keys().next().value;
    if (!oldestTurnId) break;
    pendingClawFeishuMirrors.delete(oldestTurnId);
  }
}
function takePendingClawFeishuMirror(turnId) {
  const normalizedTurnId = turnId?.trim();
  if (!normalizedTurnId) return void 0;
  const mirror = pendingClawFeishuMirrors.get(normalizedTurnId);
  pendingClawFeishuMirrors.delete(normalizedTurnId);
  return mirror;
}
function buildFollowupMessageFromUserInput(questions, answers) {
  const isZh = instance.language.toLowerCase().startsWith("zh");
  const title = isZh ? "上一个回合请求了 request_user_input，但当前运行时无法通过 HTTP 直接提交该工具结果。请把下面的用户回答当作 request_user_input 的结果继续执行：" : "The previous turn requested request_user_input, but this runtime cannot submit that tool result over HTTP. Please treat the answers below as the request_user_input result and continue:";
  const unansweredLabel = isZh ? "（未回答）" : "(not answered)";
  const answerPrefix = isZh ? "回答: " : "Answer: ";
  const noAnswerLabel = isZh ? "用户未提供问题回答。" : "User did not provide answers.";
  if (questions.length === 0 || answers.length === 0) {
    return noAnswerLabel;
  }
  const answerById = new Map(answers.map((answer) => [answer.id, answer.value || answer.label]));
  const lines = [title];
  for (const question of questions) {
    const answerValue = answerById.get(question.id);
    const responseLine = answerValue ? `${answerPrefix}${answerValue}` : unansweredLabel;
    lines.push(`${question.header}: ${question.question}`, responseLine);
  }
  return lines.join("\n");
}
function isUserInputInterruptError(message) {
  const lowered = message?.toLowerCase() ?? "";
  return lowered.includes("cancel") && lowered.includes("awaiting user input");
}
function isInterruptSettledError(error, message) {
  const code = getRuntimeErrorCode(error);
  if (code === "aborted") return true;
  if (isUserInputInterruptError(message)) return true;
  const lowered = message.toLowerCase();
  return lowered.includes("interrupted") || lowered.includes("aborted") || lowered.includes("cancelled") || lowered.includes("canceled");
}
function isInsufficientBalanceError(error) {
  return getRuntimeErrorCode(error) === "insufficient_balance";
}
function runtimeErrorDetail(error) {
  const view = describeRuntimeError(error);
  if (view.detail) return view.detail;
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return raw === view.summary ? "" : raw;
}
function runtimeStreamRecoveringMessage() {
  return instance.t(RUNTIME_STREAM_RECOVERING_KEY);
}
function isRuntimeStreamRecoveringError(error) {
  return error === runtimeStreamRecoveringMessage() || error === LEGACY_RUNTIME_STREAM_RECOVERING_VALUE || error === RUNTIME_STREAM_RECOVERING_KEY;
}
function clearRuntimeStreamRecoveringError(error) {
  return isRuntimeStreamRecoveringError(error) ? null : error;
}
function runtimeEventStartedAt(createdAt, now = Date.now()) {
  if (!createdAt) return now;
  const parsed = Date.parse(createdAt);
  if (!Number.isFinite(parsed)) return now;
  if (parsed > now + CLOCK_SKEW_TOLERANCE_MS) return now;
  if (now - parsed > MAX_RUNTIME_EVENT_TIMER_AGE_MS) return now;
  return parsed;
}
function forkedMessageCount(blocks) {
  return blocks.filter((block) => block.kind === "user" || block.kind === "assistant").length;
}
function forkedTurnCount(blocks) {
  return blocks.filter((block) => block.kind === "user").length;
}
function rememberCompletionNotificationKey(key) {
  if (!key) return true;
  if (completionNotificationKeySet.has(key)) return false;
  completionNotificationKeySet.add(key);
  completionNotificationKeys.push(key);
  while (completionNotificationKeys.length > COMPLETION_NOTIFICATION_DEDUPE_LIMIT) {
    const stale = completionNotificationKeys.shift();
    if (stale) completionNotificationKeySet.delete(stale);
  }
  return true;
}
function clearWatchedCompletionNotification(threadId) {
  const normalizedThreadId = threadId.trim();
  if (!normalizedThreadId) return;
  watchCompletionNotificationKeys.delete(normalizedThreadId);
}
function notifyTurnComplete(threadId, state, dedupeKey) {
  if (!threadId || typeof window.dsGui?.showTurnCompleteNotification !== "function") return;
  if (!rememberCompletionNotificationKey(dedupeKey)) return;
  const threadTitle = state.threads.find((thread) => thread.id === threadId)?.title?.trim() || instance.t("common:untitledThread");
  void window.dsGui.showTurnCompleteNotification({
    threadId,
    title: instance.t("common:turnCompleteNotificationTitle"),
    body: instance.t("common:turnCompleteNotificationBody", { title: threadTitle })
  }).then((result) => {
    if (result.ok || typeof window.dsGui?.logError !== "function") return;
    void window.dsGui.logError("notification", "Turn completion notification failed", {
      message: result.message,
      threadId
    }).catch(() => void 0);
  }).catch((error) => {
    if (typeof window.dsGui?.logError !== "function") return;
    void window.dsGui.logError("notification", "Turn completion notification failed", {
      message: error instanceof Error ? error.message : String(error),
      threadId
    }).catch(() => void 0);
  });
}
function finalizeTurnTiming(state) {
  const userId = state.currentTurnUserId;
  if (!userId) return {};
  const startedAt = state.turnStartedAtByUserId[userId];
  if (typeof startedAt !== "number") {
    return { currentTurnUserId: null };
  }
  return {
    currentTurnUserId: null,
    turnDurationByUserId: {
      ...state.turnDurationByUserId,
      [userId]: Math.max(0, Date.now() - startedAt)
    }
  };
}
function flushLiveBlocks(state, base = {}) {
  const nextBlocks = [...state.blocks];
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  if (state.liveReasoning.trim()) {
    nextBlocks.push({ kind: "reasoning", id: `r-${now}`, createdAt, text: state.liveReasoning });
  }
  if (state.liveAssistant.trim()) {
    nextBlocks.push({ kind: "assistant", id: `a-${now}`, createdAt, text: state.liveAssistant });
  }
  if (nextBlocks.length === state.blocks.length) return base;
  return {
    ...base,
    blocks: nextBlocks,
    liveReasoning: "",
    liveAssistant: ""
  };
}
function goalStatusText(status) {
  switch (status) {
    case "active":
      return instance.t("common:goalStatusActive");
    case "paused":
      return instance.t("common:goalStatusPaused");
    case "blocked":
      return instance.t("common:goalStatusBlocked");
    case "usageLimited":
      return instance.t("common:goalStatusUsageLimited");
    case "budgetLimited":
      return instance.t("common:goalStatusBudgetLimited");
    case "complete":
      return instance.t("common:goalStatusComplete");
    default:
      return status;
  }
}
function goalTimelineText(goal, cleared) {
  if (!goal || cleared) return instance.t("common:goalClearedTimeline");
  return instance.t("common:goalUpdatedTimeline", {
    status: goalStatusText(goal.status),
    objective: goal.objective
  });
}
function shouldOpenSettingsForError(error) {
  return describeRuntimeError(error).settingsAction === "agents";
}
function looksLikeActiveTurnError(error) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return raw.toLowerCase().includes("active turn");
}
function isCodeThread(thread, clawChannels = []) {
  const workspace = normalizeWorkspaceRoot(thread.workspace);
  if (/^文书写作：/.test(thread.title ?? "")) return false;
  return Boolean(workspace) && thread.archived !== true && !isInternalTemporaryWorkspace(thread.workspace) && !isClawWorkspacePath(thread.workspace) && !isClawThread(thread, clawChannels);
}
function latestThread(threads) {
  return [...threads].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ?? null;
}
function runtimeStatusText(event) {
  if (event.kind === "tool_result_upload_wait") {
    return instance.t("common:toolUploadWaitStatus", { count: event.toolResultCount ?? 0 });
  }
  if (event.kind === "tool_catalog_changed") {
    return event.message?.trim() || instance.t("common:toolCatalogChangedStatus");
  }
  if (event.kind === "tool_storm_suppressed") {
    return event.message?.trim() || instance.t("common:toolStormSuppressedStatus", {
      tool: event.toolName ?? "tool"
    });
  }
  if (event.kind === "compaction_summary_fallback") {
    return event.message?.trim() || instance.t("common:compactionSummaryFallbackStatus");
  }
  return event.message?.trim() || "";
}
function runtimeErrorPayloadToError(event) {
  return new Error(JSON.stringify({
    ...event.code ? { code: event.code } : {},
    message: event.message,
    ...event.details !== void 0 ? { details: event.details } : {},
    ...event.severity ? { severity: event.severity } : {}
  }));
}
function upsertRuntimeErrorBlock(blocks, block) {
  const index = blocks.findIndex((candidate) => candidate.kind === "system" && candidate.id === block.id);
  if (index < 0) return [...blocks, block];
  const next = [...blocks];
  next[index] = block;
  return next;
}
function isTerminalTurnFailure(error) {
  return Boolean(
    error && typeof error === "object" && error.terminalTurnFailure === true
  );
}
function armBusyWatchdog(set, get) {
  armBusyWatchdog$1(set, get, {
    timeoutMs: BUSY_WATCHDOG_MS,
    maxAttempts: MAX_BUSY_RECOVERY_ATTEMPTS,
    finalizeBusyState: finalizeTurnTiming,
    // Settle stuck running/pending blocks alongside the live flush: a
    // timed-out turn that leaves a tool block "running" keeps
    // hasPendingRuntimeWork true, which queues every later message
    // forever ("queued, sends after current reply") with nothing to
    // drain it.
    flushLiveBlocks: (state, base) => {
      const flushed = flushLiveBlocks(state, base);
      const blocks = settlePendingRuntimeWorkAfterInterrupt(flushed.blocks ?? state.blocks);
      return { ...flushed, blocks };
    },
    busyTimeoutMessage: () => instance.t("common:busyTimeout", { minutes: Math.round(BUSY_WATCHDOG_MS * MAX_BUSY_RECOVERY_ATTEMPTS / 6e4) })
  });
}
function syncTurnCompletionPoll(set, get) {
  syncTurnCompletionPoll$1(set, get, {
    loadThreadState: async (state, threadId) => {
      const provider = getProvider();
      return provider.getThreadDetail(threadId);
    },
    threadLooksRunning: threadSnapshotLooksRunning,
    onCompletedThreads: async (doneIds, state, setState, getState) => {
      for (const id of doneIds) {
        notifyTurnComplete(
          id,
          state,
          completionNotificationDedupeKeyForWatchedThread(id)
        );
        clearWatchedCompletionNotification(id);
      }
      setState((snapshot) => {
        const watchTurnCompletion = { ...snapshot.watchTurnCompletion };
        const unreadThreadIds = { ...snapshot.unreadThreadIds };
        for (const id of doneIds) {
          delete watchTurnCompletion[id];
          unreadThreadIds[id] = true;
        }
        return { watchTurnCompletion, unreadThreadIds };
      });
      void getState().refreshThreads();
    }
  });
}
function buildThreadEventSink(set, get, binding = {}) {
  const boundThreadId = binding.threadId?.trim() ?? "";
  const isCurrentStream = () => {
    if (binding.signal?.aborted) return false;
    return !boundThreadId || get().activeThreadId === boundThreadId;
  };
  return {
    onSeq: (seq) => {
      if (!isCurrentStream()) return;
      resetBusyRecoveryAttempts();
      set((s) => ({
        lastSeq: seq,
        error: clearRuntimeStreamRecoveringError(s.error)
      }));
    },
    onUserMessage: (ev) => set((s) => {
      if (!isCurrentStream()) return {};
      resetBusyRecoveryAttempts();
      const flushed = flushLiveBlocks(s);
      const baseBlocks = flushed.blocks ?? s.blocks;
      const optimisticCurrentUserId = s.currentTurnUserId;
      const reconciledBlocks = optimisticCurrentUserId && optimisticCurrentUserId !== ev.itemId && baseBlocks.some((block) => block.kind === "user" && block.id === optimisticCurrentUserId) ? reconcileOptimisticUserBlock(
        baseBlocks,
        optimisticCurrentUserId,
        ev.itemId,
        ev.text,
        ev.modelLabel
      ) : baseBlocks;
      const nextBlocks = upsertUserBlock(reconciledBlocks, ev);
      const startedAt = runtimeEventStartedAt(ev.createdAt);
      armBusyWatchdog(set, get);
      return {
        ...flushed,
        blocks: nextBlocks,
        busy: true,
        currentTurnId: ev.turnId ?? s.currentTurnId,
        currentTurnUserId: ev.itemId,
        turnStartedAtByUserId: {
          ...s.turnStartedAtByUserId,
          [ev.itemId]: s.turnStartedAtByUserId[ev.itemId] ?? startedAt
        },
        error: null,
        runtimeErrorDetail: null
      };
    }),
    onDeltas: (deltas) => set((s) => {
      if (!isCurrentStream()) return {};
      if (deltas.length === 0) return {};
      resetBusyRecoveryAttempts();
      const nextError = clearRuntimeStreamRecoveringError(s.error);
      const seenSeqs = /* @__PURE__ */ new Set();
      let maxAppliedSeq = s.appliedSeq;
      for (const delta of deltas) {
        if (typeof delta.seq === "number") {
          if (delta.seq <= s.appliedSeq) continue;
          if (seenSeqs.has(delta.seq)) continue;
          seenSeqs.add(delta.seq);
          if (delta.seq > maxAppliedSeq) maxAppliedSeq = delta.seq;
        }
      }
      const nextAppliedSeq = maxAppliedSeq;
      const base = {
        error: nextError,
        // 只推进 appliedSeq（实际 append 的 delta 水位），不动 lastSeq——
        // lastSeq 是订阅水位，可能被 onSeq 推到非 delta 的 seq。
        ...nextAppliedSeq !== s.appliedSeq ? { appliedSeq: nextAppliedSeq } : {}
      };
      if (!s.busy) {
        base.busy = true;
        armBusyWatchdog(set, get);
      }
      let liveReasoning = s.liveReasoning;
      let liveAssistant = s.liveAssistant;
      let nextReasoningFirstAtByUserId = s.turnReasoningFirstAtByUserId;
      let nextReasoningLastAtByUserId = s.turnReasoningLastAtByUserId;
      const userId = s.currentTurnUserId;
      const consumedSeqs = /* @__PURE__ */ new Set();
      for (const delta of deltas) {
        if (typeof delta.seq === "number") {
          if (delta.seq <= s.appliedSeq) continue;
          if (!seenSeqs.has(delta.seq)) continue;
          if (consumedSeqs.has(delta.seq)) continue;
          consumedSeqs.add(delta.seq);
        }
        if (delta.kind === "agent_reasoning") {
          liveReasoning += delta.text;
          if (userId) {
            const now = Date.now();
            if (typeof nextReasoningFirstAtByUserId[userId] !== "number") {
              nextReasoningFirstAtByUserId = nextReasoningFirstAtByUserId === s.turnReasoningFirstAtByUserId ? { ...s.turnReasoningFirstAtByUserId, [userId]: now } : { ...nextReasoningFirstAtByUserId, [userId]: now };
            }
            nextReasoningLastAtByUserId = nextReasoningLastAtByUserId === s.turnReasoningLastAtByUserId ? { ...s.turnReasoningLastAtByUserId, [userId]: now } : { ...nextReasoningLastAtByUserId, [userId]: now };
          }
          continue;
        }
        liveAssistant += delta.text;
      }
      return {
        ...base,
        ...liveReasoning !== s.liveReasoning ? { liveReasoning } : {},
        ...liveAssistant !== s.liveAssistant ? { liveAssistant } : {},
        ...nextReasoningFirstAtByUserId !== s.turnReasoningFirstAtByUserId ? { turnReasoningFirstAtByUserId: nextReasoningFirstAtByUserId } : {},
        ...nextReasoningLastAtByUserId !== s.turnReasoningLastAtByUserId ? { turnReasoningLastAtByUserId: nextReasoningLastAtByUserId } : {}
      };
    }),
    onTool: (ev) => {
      if (!isCurrentStream()) return;
      set((s) => {
        resetBusyRecoveryAttempts();
        const base = {};
        if (!s.busy) {
          base.busy = true;
          armBusyWatchdog(set, get);
        }
        const idx = s.blocks.findIndex((b) => b.kind === "tool" && b.id === ev.itemId);
        if (idx >= 0) {
          const cur = s.blocks[idx];
          if (cur.kind !== "tool") return { ...base };
          const next = {
            ...cur,
            summary: ev.summary || cur.summary,
            status: ev.status,
            toolKind: ev.toolKind ?? cur.toolKind,
            detail: ev.detail ?? cur.detail,
            filePath: ev.filePath ?? cur.filePath,
            meta: ev.meta ?? cur.meta
          };
          const blocks = [...s.blocks];
          blocks[idx] = next;
          return {
            ...base,
            blocks,
            error: clearRuntimeStreamRecoveringError(s.error)
          };
        }
        const flushed = flushLiveBlocks(s);
        const baseBlocks = flushed.blocks ?? s.blocks;
        const block = {
          kind: "tool",
          id: ev.itemId,
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          summary: ev.summary,
          status: ev.status,
          toolKind: ev.toolKind,
          detail: ev.detail,
          filePath: ev.filePath,
          meta: ev.meta
        };
        return {
          ...base,
          ...flushed,
          blocks: [...baseBlocks, block],
          error: clearRuntimeStreamRecoveringError(s.error)
        };
      });
    },
    onCompaction: (ev) => {
      if (!isCurrentStream()) return;
      set((s) => {
        resetBusyRecoveryAttempts();
        const base = {};
        if (!s.busy && ev.status === "running") {
          base.busy = true;
          armBusyWatchdog(set, get);
        }
        const idx = s.blocks.findIndex((b) => b.kind === "compaction" && b.id === ev.itemId);
        if (idx >= 0) {
          const cur = s.blocks[idx];
          if (cur.kind !== "compaction") return { ...base };
          const next = {
            ...cur,
            summary: ev.summary || cur.summary,
            status: ev.status,
            detail: ev.detail ?? cur.detail,
            auto: ev.auto ?? cur.auto,
            messagesBefore: ev.messagesBefore ?? cur.messagesBefore,
            messagesAfter: ev.messagesAfter ?? cur.messagesAfter,
            createdAt: cur.createdAt ?? ev.createdAt
          };
          const blocks = [...s.blocks];
          blocks[idx] = next;
          return {
            ...base,
            blocks,
            error: clearRuntimeStreamRecoveringError(s.error)
          };
        }
        const flushed = flushLiveBlocks(s);
        const baseBlocks = flushed.blocks ?? s.blocks;
        const block = {
          kind: "compaction",
          id: ev.itemId,
          createdAt: ev.createdAt ?? (/* @__PURE__ */ new Date()).toISOString(),
          summary: ev.summary,
          status: ev.status,
          detail: ev.detail,
          auto: ev.auto,
          messagesBefore: ev.messagesBefore,
          messagesAfter: ev.messagesAfter
        };
        return {
          ...base,
          ...flushed,
          blocks: [...baseBlocks, block],
          error: clearRuntimeStreamRecoveringError(s.error)
        };
      });
    },
    onReview: (ev) => {
      if (!isCurrentStream()) return;
      set((s) => {
        resetBusyRecoveryAttempts();
        const base = {};
        if (!s.busy && ev.status === "running") {
          base.busy = true;
          armBusyWatchdog(set, get);
        }
        const idx = s.blocks.findIndex((b) => b.kind === "review" && b.id === ev.itemId);
        if (idx >= 0) {
          const cur = s.blocks[idx];
          if (cur.kind !== "review") return { ...base };
          const next = {
            ...cur,
            title: ev.title || cur.title,
            status: ev.status,
            target: ev.target ?? cur.target,
            reviewText: ev.reviewText ?? cur.reviewText,
            output: ev.output ?? cur.output,
            createdAt: cur.createdAt ?? ev.createdAt
          };
          const blocks = [...s.blocks];
          blocks[idx] = next;
          return {
            ...base,
            blocks,
            error: clearRuntimeStreamRecoveringError(s.error)
          };
        }
        const flushed = flushLiveBlocks(s);
        const baseBlocks = flushed.blocks ?? s.blocks;
        const block = {
          kind: "review",
          id: ev.itemId,
          createdAt: ev.createdAt ?? (/* @__PURE__ */ new Date()).toISOString(),
          title: ev.title,
          status: ev.status,
          target: ev.target,
          reviewText: ev.reviewText,
          output: ev.output
        };
        return {
          ...base,
          ...flushed,
          blocks: [...baseBlocks, block],
          error: clearRuntimeStreamRecoveringError(s.error)
        };
      });
    },
    onApproval: (req) => set((s) => {
      if (!isCurrentStream()) return {};
      resetBusyRecoveryAttempts();
      if (s.blocks.some((b) => b.kind === "approval" && b.approvalId === req.approvalId)) {
        return {};
      }
      const flushed = flushLiveBlocks(s);
      const baseBlocks = flushed.blocks ?? s.blocks;
      return {
        ...flushed,
        blocks: [
          ...baseBlocks,
          {
            kind: "approval",
            id: `approval-${req.approvalId}`,
            createdAt: (/* @__PURE__ */ new Date()).toISOString(),
            approvalId: req.approvalId,
            summary: req.summary,
            toolName: req.toolName,
            status: "pending",
            ...req.meta ? { meta: req.meta } : {}
          }
        ],
        error: clearRuntimeStreamRecoveringError(s.error)
      };
    }),
    onUserInput: (req) => {
      if (!isCurrentStream()) return;
      resetBusyRecoveryAttempts();
      clearBusyWatchdog();
      set((s) => {
        if (s.blocks.some((b) => b.kind === "user_input" && b.requestId === req.requestId)) {
          return {};
        }
        const flushed = flushLiveBlocks(s);
        const baseBlocks = flushed.blocks ?? s.blocks;
        return {
          ...flushed,
          blocks: [
            ...baseBlocks,
            {
              kind: "user_input",
              id: req.itemId,
              createdAt: (/* @__PURE__ */ new Date()).toISOString(),
              requestId: req.requestId,
              questions: req.questions,
              status: "pending"
            }
          ],
          error: clearRuntimeStreamRecoveringError(s.error)
        };
      });
    },
    onUserInputStatus: (ev) => {
      if (!isCurrentStream()) return;
      resetBusyRecoveryAttempts();
      if (ev.status === "submitted" && get().busy) {
        armBusyWatchdog(set, get);
      }
      set((s) => ({
        error: clearRuntimeStreamRecoveringError(s.error),
        blocks: s.blocks.map(
          (b) => b.kind === "user_input" && b.id === ev.itemId ? b.status === "submitted" && ev.status === "error" && isUserInputInterruptError(ev.errorMessage) ? b : {
            ...b,
            status: ev.status,
            answers: ev.answers ?? b.answers,
            errorMessage: ev.errorMessage ?? b.errorMessage
          } : b
        )
      }));
    },
    onRuntimeStatus: (ev) => {
      if (!isCurrentStream()) return;
      set((s) => {
        resetBusyRecoveryAttempts();
        const base = {};
        if (!s.busy) {
          base.busy = true;
          armBusyWatchdog(set, get);
        }
        const flushed = flushLiveBlocks(s);
        const baseBlocks = flushed.blocks ?? s.blocks;
        const text = runtimeStatusText(ev);
        const block = {
          kind: "system",
          id: ev.itemId,
          createdAt: ev.createdAt ?? (/* @__PURE__ */ new Date()).toISOString(),
          text
        };
        const idx = baseBlocks.findIndex((candidate) => candidate.kind === "system" && candidate.id === ev.itemId);
        const blocks = [...baseBlocks];
        if (idx >= 0) blocks[idx] = block;
        else blocks.push(block);
        return {
          ...base,
          ...flushed,
          blocks,
          error: clearRuntimeStreamRecoveringError(s.error)
        };
      });
    },
    onRuntimeError: (ev) => {
      if (!isCurrentStream()) return;
      resetBusyRecoveryAttempts();
      set((s) => {
        const flushed = flushLiveBlocks(s);
        const baseBlocks = flushed.blocks ?? s.blocks;
        const view = describeRuntimeError(runtimeErrorPayloadToError(ev));
        const block = {
          kind: "system",
          id: ev.itemId,
          createdAt: ev.createdAt ?? (/* @__PURE__ */ new Date()).toISOString(),
          text: view.summary,
          ...view.code ? { code: view.code } : {},
          ...view.detail ? { detail: view.detail } : {},
          severity: ev.severity ?? "error"
        };
        return {
          ...flushed,
          blocks: upsertRuntimeErrorBlock(baseBlocks, block),
          error: clearRuntimeStreamRecoveringError(s.error)
        };
      });
    },
    onGoal: (ev) => {
      if (!isCurrentStream()) return;
      if (!ev.threadId) return;
      resetBusyRecoveryAttempts();
      set((s) => {
        const currentThread = s.activeThreadId === ev.threadId;
        const updatedAt = ev.goal?.updatedAt ?? ev.createdAt ?? (/* @__PURE__ */ new Date()).toISOString();
        const nextThreads = s.threads.map(
          (thread) => thread.id === ev.threadId ? {
            ...thread,
            goal: ev.goal,
            updatedAt
          } : thread
        );
        if (!currentThread) {
          return { threads: nextThreads };
        }
        const flushed = flushLiveBlocks(s);
        const baseBlocks = flushed.blocks ?? s.blocks;
        const block = {
          kind: "system",
          id: `goal-${ev.threadId}-${updatedAt}-${ev.goal?.status ?? "cleared"}`,
          createdAt: updatedAt,
          text: goalTimelineText(ev.goal, ev.cleared)
        };
        return {
          ...flushed,
          activeThreadGoal: ev.goal,
          threads: nextThreads,
          blocks: [...baseBlocks, block],
          error: clearRuntimeStreamRecoveringError(s.error)
        };
      });
    },
    onTodos: (ev) => {
      if (!isCurrentStream()) return;
      if (!ev.threadId) return;
      resetBusyRecoveryAttempts();
      set((s) => {
        const currentThread = s.activeThreadId === ev.threadId;
        const todos = ev.cleared ? null : ev.todos;
        const updatedAt = todos?.updatedAt ?? ev.createdAt ?? (/* @__PURE__ */ new Date()).toISOString();
        const nextThreads = s.threads.map(
          (thread) => thread.id === ev.threadId ? {
            ...thread,
            todos,
            updatedAt
          } : thread
        );
        return currentThread ? {
          activeThreadTodos: todos,
          threads: nextThreads,
          error: clearRuntimeStreamRecoveringError(s.error)
        } : { threads: nextThreads };
      });
    },
    onTurnComplete: () => {
      if (!isCurrentStream()) return;
      resetBusyRecoveryAttempts();
      clearBusyWatchdog();
      const completedState = get();
      const completedThreadId = completedState.activeThreadId;
      const completedTurnId = completedState.currentTurnId;
      const completedKey = completedState.currentTurnId ? `turn:${completedState.currentTurnId}` : `active:${completedThreadId ?? "unknown"}:${completedState.lastSeq}`;
      const pendingMirror = takePendingClawFeishuMirror(completedTurnId);
      const assistantMirrorText = pendingMirror ? collectAssistantTextForTurn(
        completedState.blocks,
        pendingMirror.userBlockId,
        completedState.liveAssistant
      ) : "";
      set((s) => {
        const base = flushLiveBlocks(s, {
          ...finalizeTurnTiming(s),
          error: null,
          runtimeErrorDetail: null,
          currentTurnId: null
        });
        if (s.busy) base.busy = false;
        const id = s.activeThreadId;
        if (id) {
          const w = { ...s.watchTurnCompletion };
          delete w[id];
          clearWatchedCompletionNotification(id);
          base.watchTurnCompletion = w;
          const u = { ...s.unreadThreadIds };
          delete u[id];
          base.unreadThreadIds = u;
        }
        return base;
      });
      if (pendingMirror && assistantMirrorText && typeof window.dsGui?.mirrorClawChannelMessage === "function") {
        void window.dsGui.mirrorClawChannelMessage(
          pendingMirror.threadId,
          assistantMirrorText,
          "assistant"
        ).catch(() => void 0);
      }
      notifyTurnComplete(completedThreadId, completedState, completedKey);
      syncTurnCompletionPoll(set, get);
      void get().refreshThreads();
      void get().drainQueuedMessages();
    },
    onError: (err) => {
      if (!isCurrentStream()) return;
      resetBusyRecoveryAttempts();
      clearBusyWatchdog();
      const state = get();
      const message = formatRuntimeError(err);
      const detail = runtimeErrorDetail(err);
      const interrupted = isInterruptSettledError(err, message);
      const insufficientBalance = isInsufficientBalanceError(err);
      const terminalTurnFailure = isTerminalTurnFailure(err);
      takePendingClawFeishuMirror(state.currentTurnId);
      set((s) => {
        const wasBusy = s.busy;
        const out = flushLiveBlocks(s, {
          ...finalizeTurnTiming(s),
          error: interrupted || terminalTurnFailure && !insufficientBalance ? null : message,
          runtimeErrorDetail: interrupted || terminalTurnFailure && !insufficientBalance ? null : detail || null
        });
        if (terminalTurnFailure && !interrupted && !insufficientBalance) {
          const baseBlocks = out.blocks ?? s.blocks;
          const block = {
            kind: "system",
            id: `turn-error-${s.currentTurnId ?? s.currentTurnUserId ?? "current"}`,
            createdAt: (/* @__PURE__ */ new Date()).toISOString(),
            text: message,
            ...detail ? { detail } : {},
            severity: "error"
          };
          out.blocks = upsertRuntimeErrorBlock(baseBlocks, block);
        }
        if (!wasBusy || interrupted || insufficientBalance || terminalTurnFailure) {
          out.busy = false;
          out.currentTurnId = null;
          out.currentTurnUserId = null;
          out.blocks = settlePendingRuntimeWorkAfterInterrupt(out.blocks ?? s.blocks);
        }
        return out;
      });
      if (insufficientBalance && state.activeThreadId && typeof window.dsGui?.showTurnCompleteNotification === "function" && rememberCompletionNotificationKey(`insufficient_balance:${state.activeThreadId}`)) {
        void window.dsGui.showTurnCompleteNotification({
          threadId: state.activeThreadId,
          title: instance.t("common:runtimeInsufficientBalanceNotificationTitle"),
          body: instance.t("common:runtimeInsufficientBalanceNotificationBody")
        }).catch(() => void 0);
      }
      if (get().busy) armBusyWatchdog(set, get);
    },
    onUsage: () => {
      if (!isCurrentStream()) return;
      set((s) => ({ usageRefreshKey: s.usageRefreshKey + 1 }));
    }
  };
}
function formatWorkspacePickerError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("No handler registered for 'workspace:pick-directory'")) {
    return instance.t("common:workspacePickerNeedsRestart");
  }
  if (message.includes("workspace:pick-directory")) {
    return instance.t("common:workspacePickerUnavailable");
  }
  return message;
}
const LEGACY_PLACEHOLDER_TITLES = /* @__PURE__ */ new Set(["New Thread", "新会话"]);
const INTERNAL_PLACEHOLDER_TITLE_PATTERN = /^__codex_[a-z0-9_]+__$/i;
const MAX_THREAD_TITLE_LENGTH = 48;
function normalizeTitleLine(line) {
  return line.replace(/^#{1,6}\s+/, "").replace(/^>\s+/, "").replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, "").replace(/`+/g, "").replace(/\[(.*?)\]\((.*?)\)/g, "$1").replace(/\s+/g, " ").trim();
}
function stripTrailingPunctuation(text) {
  return text.replace(/[\s,.;:!?，。；：！？、'"`()[\]{}]+$/g, "").trim();
}
function shortenTitle(text) {
  if (text.length <= MAX_THREAD_TITLE_LENGTH) return text;
  const sliced = text.slice(0, MAX_THREAD_TITLE_LENGTH);
  const lastSpace = sliced.lastIndexOf(" ");
  const compact = lastSpace >= 18 ? sliced.slice(0, lastSpace) : sliced;
  return `${compact.trim()}...`;
}
function getDefaultThreadTitle() {
  return instance.t("common:untitledThread");
}
function deriveThreadTitleFromPrompt(prompt) {
  const fallback = getDefaultThreadTitle();
  const lines = prompt.split(/\r?\n/).filter((line) => !/^\s*(```|~~~)/.test(line)).map((line) => normalizeTitleLine(line)).filter((line) => line);
  const firstLine = lines[0] ?? normalizeTitleLine(prompt);
  if (!firstLine) return fallback;
  const sentenceBreak = firstLine.search(/[。！？.!?]/);
  const core = sentenceBreak >= 8 ? firstLine.slice(0, sentenceBreak) : firstLine;
  const trimmed = stripTrailingPunctuation(shortenTitle(core));
  return trimmed || fallback;
}
function isInternalPlaceholderThreadTitle(title) {
  const raw = title?.trim() ?? "";
  return INTERNAL_PLACEHOLDER_TITLE_PATTERN.test(raw);
}
function hasThreadIdFallbackTitle(thread) {
  const raw = thread?.title?.trim() ?? "";
  if (!thread || !raw) return false;
  return raw === thread.id.slice(0, 8);
}
function shouldAutoTitleThread(thread) {
  const raw = thread?.title?.trim() ?? "";
  if (!raw) return true;
  if (raw === getDefaultThreadTitle()) return true;
  if (LEGACY_PLACEHOLDER_TITLES.has(raw)) return true;
  if (hasThreadIdFallbackTitle(thread)) return true;
  return false;
}
function shouldHideThreadFromSidebarByTitle(thread) {
  return isInternalPlaceholderThreadTitle(thread.title);
}
function shouldInspectThreadForSidebarVisibility(thread) {
  return !shouldHideThreadFromSidebarByTitle(thread) && hasThreadIdFallbackTitle(thread);
}
function shouldHideThreadFromSidebarByBlocks(blocks) {
  return blocks.length === 0 || blocks.some((block) => block.kind === "user" && block.managedBy === "claw");
}
async function filterThreadsForSidebar(threads, reader) {
  const hiddenIds = new Set(
    threads.filter((thread) => shouldHideThreadFromSidebarByTitle(thread)).map((thread) => thread.id)
  );
  const suspiciousThreads = threads.filter(
    (thread) => !hiddenIds.has(thread.id) && shouldInspectThreadForSidebarVisibility(thread)
  );
  for (const thread of suspiciousThreads) {
    hiddenIds.add(thread.id);
  }
  if (suspiciousThreads.length > 0) {
    const results = await Promise.allSettled(
      suspiciousThreads.map(async (thread) => {
        const detail = await reader.getThreadDetail(thread.id);
        return {
          threadId: thread.id,
          hide: shouldHideThreadFromSidebarByBlocks(detail.blocks)
        };
      })
    );
    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      if (result.value.hide) {
        hiddenIds.add(result.value.threadId);
      } else {
        hiddenIds.delete(result.value.threadId);
      }
    }
  }
  if (hiddenIds.size === 0) return threads;
  return threads.filter((thread) => !hiddenIds.has(thread.id));
}
const THREAD_FORK_REGISTRY_KEY = "juscite.threadForks.v1";
function emptyThreadForkRegistry() {
  return { version: 1, forks: {} };
}
function normalizeThreadId(value) {
  return typeof value === "string" ? value.trim() : "";
}
function normalizeOptionalString(value) {
  const text = normalizeThreadId(value);
  return text || void 0;
}
function normalizeOptionalCount(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : void 0;
}
function trimForkRegistryEntries(forks) {
  return Object.fromEntries(Object.entries(forks).slice(-500));
}
function normalizeThreadForkRegistry(raw) {
  if (!raw || typeof raw !== "object") return emptyThreadForkRegistry();
  const source = raw;
  if (!source.forks || typeof source.forks !== "object") return emptyThreadForkRegistry();
  const forks = {};
  for (const [threadIdKey, value] of Object.entries(source.forks)) {
    if (!value || typeof value !== "object") continue;
    const threadId = normalizeThreadId(threadIdKey);
    const record = value;
    const parentThreadId = normalizeThreadId(record.parentThreadId);
    if (!threadId || !parentThreadId || threadId === parentThreadId) continue;
    const parentTitle = normalizeOptionalString(record.parentTitle);
    const createdAt = normalizeOptionalString(record.createdAt);
    const forkedFromMessageCount = normalizeOptionalCount(record.forkedFromMessageCount);
    const forkedFromTurnCount = normalizeOptionalCount(record.forkedFromTurnCount);
    delete forks[threadId];
    forks[threadId] = {
      parentThreadId,
      ...parentTitle ? { parentTitle } : {},
      ...createdAt ? { createdAt } : {},
      ...forkedFromMessageCount !== void 0 ? { forkedFromMessageCount } : {},
      ...forkedFromTurnCount !== void 0 ? { forkedFromTurnCount } : {}
    };
  }
  return { version: 1, forks: trimForkRegistryEntries(forks) };
}
function readThreadForkRegistry(storage = browserStorage()) {
  if (!storage) return emptyThreadForkRegistry();
  try {
    const raw = storage.getItem(THREAD_FORK_REGISTRY_KEY);
    return normalizeThreadForkRegistry(raw ? JSON.parse(raw) : null);
  } catch {
    return emptyThreadForkRegistry();
  }
}
function saveThreadForkRegistry(registry2, storage = browserStorage()) {
  if (!storage) return;
  try {
    storage.setItem(THREAD_FORK_REGISTRY_KEY, JSON.stringify(normalizeThreadForkRegistry(registry2)));
  } catch {
  }
}
function markThreadFork(threadId, parent, options = {}, registry2 = readThreadForkRegistry()) {
  const id = normalizeThreadId(threadId);
  const parentThreadId = normalizeThreadId(parent.id);
  if (!id || !parentThreadId || id === parentThreadId) return registry2;
  const createdAt = normalizeOptionalString(options.createdAt);
  const forkedFromMessageCount = normalizeOptionalCount(options.forkedFromMessageCount);
  const forkedFromTurnCount = normalizeOptionalCount(options.forkedFromTurnCount);
  const record = {
    parentThreadId,
    ...parent.title.trim() ? { parentTitle: parent.title.trim() } : {},
    ...createdAt ? { createdAt } : {},
    ...forkedFromMessageCount !== void 0 ? { forkedFromMessageCount } : {},
    ...forkedFromTurnCount !== void 0 ? { forkedFromTurnCount } : {}
  };
  const forks = { ...registry2.forks };
  delete forks[id];
  return normalizeThreadForkRegistry({
    ...registry2,
    forks: {
      ...forks,
      [id]: record
    }
  });
}
function forgetThreadFork(threadId, registry2 = readThreadForkRegistry()) {
  const id = normalizeThreadId(threadId);
  if (!id || !registry2.forks[id]) return registry2;
  const forks = { ...registry2.forks };
  delete forks[id];
  return normalizeThreadForkRegistry({ forks });
}
function hydrateThreadForkRegistry(threads, registry2 = readThreadForkRegistry()) {
  const normalized = normalizeThreadForkRegistry(registry2);
  const ids = new Set(threads.map((thread) => thread.id).filter(Boolean));
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const forks = {};
  for (const thread of threads) {
    const record = normalized.forks[thread.id];
    if (record && ids.has(thread.id)) forks[thread.id] = record;
    if (!thread.forkedFromThreadId || thread.forkedFromThreadId === thread.id) continue;
    const parent = byId.get(thread.forkedFromThreadId);
    const forkedFromMessageCount = thread.forkedFromMessageCount ?? record?.forkedFromMessageCount;
    const forkedFromTurnCount = thread.forkedFromTurnCount ?? record?.forkedFromTurnCount;
    forks[thread.id] = {
      parentThreadId: thread.forkedFromThreadId,
      ...thread.forkedFromTitle || parent?.title || record?.parentTitle ? { parentTitle: thread.forkedFromTitle || parent?.title || record?.parentTitle } : {},
      ...thread.forkedAt || record?.createdAt ? { createdAt: thread.forkedAt || record?.createdAt } : {},
      ...forkedFromMessageCount !== void 0 ? { forkedFromMessageCount } : {},
      ...forkedFromTurnCount !== void 0 ? { forkedFromTurnCount } : {}
    };
  }
  return normalizeThreadForkRegistry({ forks });
}
function enrichThreadsWithForkInfo(threads, registry2 = readThreadForkRegistry()) {
  const normalized = normalizeThreadForkRegistry(registry2);
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  return threads.map((thread) => {
    const record = normalized.forks[thread.id];
    const parentThreadId = thread.forkedFromThreadId || record?.parentThreadId;
    if (!parentThreadId || parentThreadId === thread.id) return thread;
    const parentTitle = thread.forkedFromTitle || byId.get(parentThreadId)?.title || record?.parentTitle;
    const forkedFromMessageCount = thread.forkedFromMessageCount ?? record?.forkedFromMessageCount;
    const forkedFromTurnCount = thread.forkedFromTurnCount ?? record?.forkedFromTurnCount;
    return {
      ...thread,
      forkedFromThreadId: parentThreadId,
      ...parentTitle ? { forkedFromTitle: parentTitle } : {},
      ...thread.forkedAt || record?.createdAt ? { forkedAt: thread.forkedAt || record?.createdAt } : {},
      ...forkedFromMessageCount !== void 0 ? { forkedFromMessageCount } : {},
      ...forkedFromTurnCount !== void 0 ? { forkedFromTurnCount } : {}
    };
  });
}
let bootPromise = null;
let clawChannelActivityUnsubscribe = null;
let runtimeProbeSequence = 0;
const RUNTIME_PROBE_BUDGET_MS = 1e4;
const RUNTIME_RETRY_DELAY_MS = 2e3;
async function withinRuntimeProbeBudget(operation) {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(instance.t("common:runtimeConnectionTimeout")));
        }, RUNTIME_PROBE_BUDGET_MS);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function createNavigationActions({ set, get, sseAbortRef: sseAbortRef2 }) {
  return {
    openCode: async () => {
      const state = get();
      const activeThread = state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) ?? null : null;
      if (activeThread && isCodeThread(activeThread, state.clawChannels)) {
        set({ route: "chat" });
        return;
      }
      const codeThreads = state.threads.filter((thread) => isCodeThread(thread, state.clawChannels));
      const selectedWorkspace = normalizeWorkspaceRoot(state.workspaceRoot);
      const target = latestThread(codeThreads.filter((thread) => threadBelongsToWorkspace(thread, selectedWorkspace))) ?? latestThread(codeThreads);
      set({ route: "chat" });
      if (target && state.runtimeConnection === "ready") {
        await get().selectThread(target.id);
        return;
      }
      sseAbortRef2.current?.abort();
      sseAbortRef2.current = null;
      clearBusyWatchdog();
      const nextWatch = { ...state.watchTurnCompletion };
      if (state.activeThreadId && state.busy) {
        nextWatch[state.activeThreadId] = true;
        watchTurnCompletionNotification(state.activeThreadId);
      }
      set({
        ...clearedThreadSelection(),
        route: "chat",
        watchTurnCompletion: nextWatch
      });
      syncTurnCompletionPoll(set, get);
    },
    probeRuntime: async (mode = "user") => {
      const prev = get().runtimeConnection;
      const sequence = ++runtimeProbeSequence;
      if (mode === "user" || prev !== "ready") {
        set({ runtimeConnection: "checking", error: null, runtimeErrorDetail: null });
      }
      try {
        await withinRuntimeProbeBudget((async () => {
          if (typeof window.dsGui === "undefined") {
            throw new Error(
              "Preload bridge missing (window.dsGui). Restart the app or check BrowserWindow preload path."
            );
          }
          if (mode === "user") {
            await rendererRuntimeClient.reconnectRuntime();
          } else {
            await rendererRuntimeClient.getSettings({ forceRefresh: true });
            await getProvider().connect();
          }
        })());
        if (sequence !== runtimeProbeSequence) return;
        set({ runtimeConnection: "ready", error: null, runtimeErrorDetail: null });
        void get().loadComposerModels();
        if (prev !== "ready" || mode === "user") {
          try {
            await get().refreshThreads();
          } catch {
          }
        }
      } catch (e) {
        if (sequence !== runtimeProbeSequence) return;
        const msg = formatRuntimeError(e);
        const detail = runtimeErrorDetail(e);
        const needsSettings = shouldOpenSettingsForError(e);
        stopTurnCompletionPoll();
        set({
          runtimeConnection: "offline",
          error: msg,
          runtimeErrorDetail: detail,
          ...needsSettings ? { route: "settings", settingsSection: "agents" } : {}
        });
        if (!needsSettings) {
          scheduleStartupRuntimeProbe(get, RUNTIME_RETRY_DELAY_MS);
        }
      }
    },
    boot: async () => {
      if (bootPromise) return bootPromise;
      bootPromise = (async () => {
        try {
          if (typeof window.dsGui === "undefined") {
            set({
              error: formatRuntimeError(
                "Preload bridge missing (window.dsGui). Restart the app or check BrowserWindow preload path."
              ),
              runtimeConnection: "offline",
              runtimeErrorDetail: "Preload bridge missing (window.dsGui). Restart the app or check BrowserWindow preload path.",
              initialSetupOpen: false,
              initialSetupMode: "required"
            });
            return;
          }
          const settings = await rendererRuntimeClient.getSettings({ forceRefresh: true });
          const workspaceRoot = normalizeWorkspaceRoot(settings.workspaceRoot);
          const codeWorkspaceRoots = rememberCodeWorkspaceRoots(readCodeWorkspaceRoots(), [workspaceRoot]);
          const needsInitialSetup = !isJusciteModelAuthConfigured(settings);
          applyTheme(settings.theme);
          applyUiFontScale(settings.uiFontScale);
          await get().applyI18nFromSettings(settings.locale);
          if (!clawChannelActivityUnsubscribe && typeof window.dsGui.onClawChannelActivity === "function") {
            clawChannelActivityUnsubscribe = window.dsGui.onClawChannelActivity(({ channelId, threadId }) => {
              void (async () => {
                const state = get();
                if (typeof window.dsGui === "undefined") return;
                const settings2 = await rendererRuntimeClient.getSettings({ forceRefresh: true });
                const channels = settings2.claw.channels;
                const activeChannelId = channels.some(
                  (channel) => channel.id === state.activeClawChannelId && channel.enabled
                ) ? state.activeClawChannelId : channels.find((channel) => channel.enabled)?.id ?? "";
                set({ clawChannels: channels, activeClawChannelId: activeChannelId });
                void get().refreshThreads();
                if (state.route === "claw" && state.activeClawChannelId === channelId) {
                  if (state.activeThreadId !== threadId) {
                    await get().selectThread(threadId);
                  } else {
                    await get().recoverActiveTurn();
                  }
                }
              })();
            });
          }
          set({
            route: "chat",
            initialSetupOpen: needsInitialSetup,
            initialSetupMode: "required",
            workspaceRoot,
            codeWorkspaceRoots,
            workspaceLabel: workspaceLabelFromPath(workspaceRoot),
            clawChannels: settings.claw.channels,
            activeClawChannelId: settings.claw.channels.find((channel) => channel.enabled)?.id ?? "",
            runtimeConnection: needsInitialSetup ? "idle" : get().runtimeConnection,
            error: needsInitialSetup ? null : get().error,
            runtimeErrorDetail: needsInitialSetup ? null : get().runtimeErrorDetail
          });
          if (needsInitialSetup) return;
          const initialPick = get().composerPickList;
          const fromStorage = readStoredComposerModel(initialPick);
          if (fromStorage) {
            set({ composerModel: fromStorage });
          }
          scheduleStartupRuntimeProbe(get);
        } catch (e) {
          set({
            error: formatRuntimeError(e),
            runtimeErrorDetail: runtimeErrorDetail(e),
            runtimeConnection: "offline",
            initialSetupOpen: false,
            initialSetupMode: "required",
            ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
          });
        }
      })().finally(() => {
        bootPromise = null;
      });
      return bootPromise;
    },
    chooseWorkspace: async ({ createThreadAfter = false, selectThreadAfter = true } = {}) => {
      try {
        if (typeof window.dsGui === "undefined" || typeof window.dsGui.pickWorkspaceDirectory !== "function") {
          throw new Error(instance.t("common:workspacePickerUnavailable"));
        }
        const picked = await window.dsGui.pickWorkspaceDirectory(get().workspaceRoot || void 0);
        if (picked.canceled || !picked.path) {
          if (createThreadAfter) {
            set({ error: instance.t("common:workspaceRequiredToCreateThread") });
          }
          return null;
        }
        const next = await rendererRuntimeClient.setSettings({ workspaceRoot: picked.path });
        const workspaceRoot = normalizeWorkspaceRoot(next.workspaceRoot);
        const codeWorkspaceRoots = rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]);
        set({
          workspaceRoot,
          codeWorkspaceRoots,
          workspaceLabel: workspaceLabelFromPath(workspaceRoot),
          error: null
        });
        await get().refreshThreads();
        if (workspaceRoot) {
          if (!selectThreadAfter) return workspaceRoot;
          const workspaceThreads = get().threads.filter((thread) => isCodeThread(thread, get().clawChannels)).filter((thread) => threadBelongsToWorkspace(thread, workspaceRoot)).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
          if (createThreadAfter || workspaceThreads.length === 0) {
            await get().createThread({ workspaceRoot });
          } else {
            const targetThreadId = workspaceThreads[0]?.id;
            if (targetThreadId && get().activeThreadId !== targetThreadId) {
              await get().selectThread(targetThreadId);
            }
          }
        }
        return workspaceRoot;
      } catch (e) {
        set({
          error: formatWorkspacePickerError(e)
        });
        return null;
      }
    },
    setWorkspaceRoot: async (rawWorkspaceRoot) => {
      const requestedWorkspaceRoot = normalizeWorkspaceRoot(rawWorkspaceRoot);
      try {
        const next = await rendererRuntimeClient.setSettings({ workspaceRoot: requestedWorkspaceRoot });
        const workspaceRoot = normalizeWorkspaceRoot(next.workspaceRoot);
        const codeWorkspaceRoots = rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]);
        set({
          workspaceRoot,
          codeWorkspaceRoots,
          workspaceLabel: workspaceLabelFromPath(workspaceRoot),
          error: null
        });
        await get().refreshThreads();
        return workspaceRoot;
      } catch (e) {
        set({
          error: formatWorkspacePickerError(e)
        });
        return null;
      }
    },
    clearWorkspace: async () => {
      try {
        if (typeof window.dsGui === "undefined" || typeof window.dsGui.setSettings !== "function") {
          return;
        }
        const next = await rendererRuntimeClient.setSettings({ workspaceRoot: "" });
        set({
          workspaceRoot: normalizeWorkspaceRoot(next.workspaceRoot),
          codeWorkspaceRoots: get().codeWorkspaceRoots,
          workspaceLabel: workspaceLabelFromPath(""),
          error: null
        });
        await get().refreshThreads();
      } catch {
      }
    },
    deleteWorkspace: async (workspacePath) => {
      const normalizedPath = normalizeWorkspaceRoot(workspacePath);
      if (!normalizedPath) return;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return;
      }
      const { activeThreadId } = get();
      const p = getProvider();
      const workspaceThreads = get().threads.filter(
        (thread) => threadBelongsToWorkspace(thread, normalizedPath)
      );
      const deletingActive = workspaceThreads.some((th) => th.id === activeThreadId);
      if (deletingActive) {
        sseAbortRef2.current?.abort();
        sseAbortRef2.current = null;
        clearBusyWatchdog();
      }
      try {
        for (const th of workspaceThreads) {
          await p.deleteThread(th.id);
        }
        const removeIds = new Set(workspaceThreads.map((th) => th.id));
        const codeWorkspaceRoots = forgetCodeWorkspaceRoot(get().codeWorkspaceRoots, normalizedPath);
        set((s) => {
          const w = { ...s.watchTurnCompletion };
          const u = { ...s.unreadThreadIds };
          for (const tid of removeIds) {
            delete w[tid];
            delete u[tid];
            clearWatchedCompletionNotification(tid);
          }
          return {
            threads: s.threads.filter(
              (thread) => !threadBelongsToWorkspace(thread, normalizedPath)
            ),
            codeWorkspaceRoots,
            watchTurnCompletion: w,
            unreadThreadIds: u,
            ...deletingActive ? clearedThreadSelection() : {},
            error: null
          };
        });
        if (normalizeWorkspaceRoot(get().workspaceRoot) === normalizedPath) {
          try {
            if (typeof window.dsGui?.setSettings === "function") {
              const next = await rendererRuntimeClient.setSettings({ workspaceRoot: "" });
              set({
                workspaceRoot: normalizeWorkspaceRoot(next.workspaceRoot),
                codeWorkspaceRoots: get().codeWorkspaceRoots,
                workspaceLabel: workspaceLabelFromPath("")
              });
            }
          } catch {
          }
        }
        await get().refreshThreads();
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        await get().refreshThreads();
      }
    },
    refreshThreads: async () => {
      if (get().runtimeConnection !== "ready") return;
      try {
        const p = getProvider();
        let rawThreads;
        try {
          rawThreads = await p.listThreads({ limit: 200, includeArchived: true });
        } catch {
          rawThreads = await p.listThreads();
        }
        const threads = rawThreads.map((thread) => ({
          ...thread,
          workspace: normalizeWorkspaceRoot(thread.workspace)
        }));
        const codeWorkspaceRoots = rememberCodeWorkspaceRoots(
          get().codeWorkspaceRoots,
          threads.filter((thread) => isCodeThread(thread, get().clawChannels)).map((thread) => thread.workspace)
        );
        const sidebarThreads = await filterThreadsForSidebar(threads, p);
        const forkRegistry = hydrateThreadForkRegistry(sidebarThreads, readThreadForkRegistry());
        saveThreadForkRegistry(forkRegistry);
        const enrichedThreads = enrichThreadsWithForkInfo(sidebarThreads, forkRegistry);
        const activeId = get().activeThreadId;
        const activeThreadFilteredFromCodeSidebar = get().route === "chat" && activeId != null && threads.some((thread) => thread.id === activeId) && !sidebarThreads.some((thread) => thread.id === activeId);
        const pendingActiveThread = activeId != null && !activeThreadFilteredFromCodeSidebar && !enrichedThreads.some((thread) => thread.id === activeId) ? get().threads.find((thread) => thread.id === activeId) ?? null : null;
        const displayThreads = pendingActiveThread ? [pendingActiveThread, ...enrichedThreads] : enrichedThreads;
        const activeThreadId = get().activeThreadId;
        const activeThread = activeThreadId ? displayThreads.find((thread) => thread.id === activeThreadId) ?? null : null;
        const activeThreadIsManagedInCodeRoute = get().route === "chat" && activeThread != null && isClawThread(activeThread, get().clawChannels);
        const shouldClearSelection = activeThreadId != null && !displayThreads.some((thread) => thread.id === activeThreadId);
        if (shouldClearSelection) {
          sseAbortRef2.current?.abort();
          sseAbortRef2.current = null;
        }
        const validIds = new Set(displayThreads.map((t) => t.id));
        set((s) => {
          const w = {};
          for (const [k, v] of Object.entries(s.watchTurnCompletion)) {
            if (v && validIds.has(k)) {
              w[k] = true;
            } else {
              clearWatchedCompletionNotification(k);
            }
          }
          const u = {};
          for (const [k, v] of Object.entries(s.unreadThreadIds)) {
            if (v && validIds.has(k)) u[k] = true;
          }
          return {
            threads: displayThreads,
            codeWorkspaceRoots: compactCodeWorkspaceRoots([
              ...displayThreads.filter((thread) => isCodeThread(thread, s.clawChannels)).map((thread) => thread.workspace),
              ...codeWorkspaceRoots
            ]),
            watchTurnCompletion: w,
            unreadThreadIds: u,
            ...shouldClearSelection ? clearedThreadSelection() : {}
          };
        });
        saveSidebarThreadCache(displayThreads);
        syncTurnCompletionPoll(set, get);
        if (activeThreadIsManagedInCodeRoute) {
          await get().openCode();
        }
      } catch (e) {
        stopTurnCompletionPoll();
        set({
          runtimeConnection: "offline",
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    setThreadSearch: (query) => {
      set({ threadSearch: query });
    },
    setShowArchivedThreads: (show) => {
      set({ showArchivedThreads: show });
      if (show && get().runtimeConnection === "ready") {
        void get().refreshThreads();
      }
    }
  };
}
let drainingQueuedMessages = false;
let scheduledStreamRecoveryTimer = null;
const STREAM_RECOVERY_RETRY_DELAY_MS = 1200;
async function ensureRuntimeReadyForAction(set, get) {
  if (get().runtimeConnection === "ready") return true;
  await get().probeRuntime("user");
  if (get().runtimeConnection === "ready") return true;
  if (!get().error) {
    set({ error: instance.t("common:runtimeActionNeedsConnection") });
  }
  return false;
}
function subscribeThreadEventsWithRecovery(provider, threadId, sinceSeq, sink, signal, get) {
  void provider.subscribeThreadEvents(threadId, sinceSeq, sink, signal).catch(() => void 0).then(() => {
    if (signal.aborted) return;
    const state = get();
    if (state.activeThreadId !== threadId || !state.busy) return;
    scheduleThreadStreamRecovery(get, threadId);
  });
}
function scheduleThreadStreamRecovery(get, threadId) {
  if (scheduledStreamRecoveryTimer) return;
  scheduledStreamRecoveryTimer = setTimeout(() => {
    scheduledStreamRecoveryTimer = null;
    const state = get();
    if (state.activeThreadId !== threadId || !state.busy) return;
    void state.recoverActiveTurn();
  }, STREAM_RECOVERY_RETRY_DELAY_MS);
}
function createThreadActions({ set, get, sseAbortRef: sseAbortRef2 }) {
  let activeTurnRecovery = null;
  return {
    createThread: async (options = {}) => {
      const initialState = get();
      const previousActiveThread = initialState.activeThreadId ? initialState.threads.find((thread) => thread.id === initialState.activeThreadId) ?? null : null;
      if (initialState.runtimeConnection === "ready") {
        const nextWatch = { ...initialState.watchTurnCompletion };
        if (initialState.activeThreadId && initialState.busy) {
          nextWatch[initialState.activeThreadId] = true;
          watchTurnCompletionNotification(initialState.activeThreadId);
        }
        sseAbortRef2.current?.abort();
        sseAbortRef2.current = null;
        clearBusyWatchdog();
        resetBusyRecoveryAttempts();
        set({
          ...clearedThreadSelection(),
          watchTurnCompletion: nextWatch,
          error: null,
          runtimeErrorDetail: null
        });
        syncTurnCompletionPoll(set, get);
      }
      if (!await ensureRuntimeReadyForAction(set, get)) {
        return;
      }
      try {
        const p = getProvider();
        const settings = await rendererRuntimeClient.getSettings();
        const workspaceRoot = normalizeWorkspaceRoot(options.workspaceRoot) || (previousActiveThread && !isInternalTemporaryWorkspace(previousActiveThread.workspace) ? normalizeWorkspaceRoot(previousActiveThread.workspace) : "") || normalizeWorkspaceRoot(settings.workspaceRoot);
        if (!workspaceRoot) {
          await get().chooseWorkspace({ createThreadAfter: true });
          return;
        }
        const codeWorkspaceRoots = rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]);
        set({ codeWorkspaceRoots });
        const reusableThreadId = options.forceNew ? null : await findReusableEmptyThreadId(
          get(),
          p,
          workspaceRoot,
          (thread) => isCodeThread(thread, get().clawChannels)
        );
        if (reusableThreadId) {
          if (get().activeThreadId !== reusableThreadId) {
            await get().selectThread(reusableThreadId);
          } else {
            set({ error: null, runtimeErrorDetail: null });
          }
          return;
        }
        const t = await p.createThread({
          workspace: workspaceRoot,
          title: getDefaultThreadTitle(),
          mode: "agent"
        });
        set((s) => ({
          activeThreadId: t.id,
          codeWorkspaceRoots: rememberCodeWorkspaceRoots(s.codeWorkspaceRoots, [workspaceRoot, t.workspace]),
          threads: s.threads.some((thread) => thread.id === t.id) ? s.threads : [t, ...s.threads]
        }));
        await get().selectThread(t.id);
        await get().refreshThreads();
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    recoverActiveTurn: () => {
      const state = get();
      if (!state.activeThreadId) return Promise.resolve(false);
      const { activeThreadId } = state;
      if (activeTurnRecovery?.threadId === activeThreadId) {
        return activeTurnRecovery.promise;
      }
      const task = (async () => {
        const p = getProvider();
        sseAbortRef2.current?.abort();
        sseAbortRef2.current = null;
        clearBusyWatchdog();
        try {
          const {
            blocks: rawBlocks,
            latestSeq,
            threadStatus,
            latestTurnId,
            latestUserMessageId,
            turnDurationByUserId = {},
            goal,
            todos
          } = await p.getThreadDetail(activeThreadId);
          if (get().activeThreadId !== activeThreadId) return false;
          const blocks = hydrateBlockModelLabels(activeThreadId, rawBlocks);
          const busy = threadSnapshotLooksRunning(blocks, threadStatus);
          const settledBlocks = !busy && threadStatus != null && threadStatus.trim() ? settlePendingRuntimeWorkAfterInterrupt(blocks) : blocks;
          const currentTurnUserId = busy ? state.currentTurnUserId ?? latestUserMessageId ?? findLatestUserBlockId(settledBlocks) : null;
          const currentTurnId = busy ? state.currentTurnId ?? latestTurnId ?? null : null;
          set((s) => ({
            activeThreadId,
            activeThreadGoal: goal ?? null,
            activeThreadTodos: todos ?? null,
            blocks: settledBlocks,
            lastSeq: latestSeq,
            appliedSeq: 0,
            liveReasoning: "",
            liveAssistant: "",
            // Snapshot re-sync is an internal continuity mechanism, not an error.
            // Keep it silent while the task remains visibly busy; genuine recovery
            // failures are still surfaced by the catch branch below.
            error: null,
            busy,
            currentTurnId,
            currentTurnUserId,
            turnDurationByUserId,
            queuedMessages: s.queuedMessages
          }));
          const ac = new AbortController();
          sseAbortRef2.current = ac;
          const sink = buildThreadEventSink(set, get, { threadId: activeThreadId, signal: ac.signal });
          subscribeThreadEventsWithRecovery(p, activeThreadId, latestSeq, sink, ac.signal, get);
          if (busy) {
            armBusyWatchdog(set, get);
          } else {
            resetBusyRecoveryAttempts();
            if (get().queuedMessages.length > 0) {
              void get().drainQueuedMessages();
            }
          }
          return busy;
        } catch (e) {
          if (get().activeThreadId !== activeThreadId) return false;
          set({
            error: formatRuntimeError(e),
            ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
          });
          if (state.busy) armBusyWatchdog(set, get);
          return state.busy;
        }
      })();
      const entry = { threadId: activeThreadId, promise: task };
      activeTurnRecovery = entry;
      const clearEntry = () => {
        if (activeTurnRecovery === entry) activeTurnRecovery = null;
      };
      void task.then(clearEntry, clearEntry);
      return task;
    },
    selectThread: async (id) => {
      if (!await ensureRuntimeReadyForAction(set, get)) {
        return;
      }
      const prevId = get().activeThreadId;
      const prevBusy = get().busy;
      let nextWatch = { ...get().watchTurnCompletion };
      delete nextWatch[id];
      clearWatchedCompletionNotification(id);
      if (prevId && prevId !== id && prevBusy) {
        nextWatch[prevId] = true;
        watchTurnCompletionNotification(prevId);
      }
      const nextUnread = { ...get().unreadThreadIds };
      delete nextUnread[id];
      sseAbortRef2.current?.abort();
      sseAbortRef2.current = null;
      const p = getProvider();
      try {
        resetBusyRecoveryAttempts();
        clearBusyWatchdog();
        const {
          blocks: rawBlocks,
          latestSeq,
          threadStatus,
          latestTurnId,
          latestUserMessageId,
          turnDurationByUserId = {},
          usage: threadUsage,
          goal,
          todos
        } = await p.getThreadDetail(id);
        const blocks = hydrateBlockModelLabels(id, rawBlocks);
        const busy = threadSnapshotLooksRunning(blocks, threadStatus);
        const currentTurnUserId = busy ? latestUserMessageId ?? findLatestUserBlockId(blocks) : null;
        set({
          watchTurnCompletion: nextWatch,
          unreadThreadIds: nextUnread,
          activeThreadId: id,
          activeThreadGoal: goal ?? null,
          activeThreadTodos: todos ?? null,
          blocks,
          lastSeq: latestSeq,
          appliedSeq: 0,
          liveReasoning: "",
          liveAssistant: "",
          error: null,
          runtimeErrorDetail: null,
          busy,
          currentTurnId: busy ? latestTurnId ?? null : null,
          currentTurnUserId,
          turnStartedAtByUserId: {},
          turnDurationByUserId,
          turnReasoningFirstAtByUserId: {},
          turnReasoningLastAtByUserId: {},
          inspectorSelectedId: null,
          queuedMessages: []
        });
        syncTurnCompletionPoll(set, get);
        const ac = new AbortController();
        sseAbortRef2.current = ac;
        const sink = buildThreadEventSink(set, get, { threadId: id, signal: ac.signal });
        subscribeThreadEventsWithRecovery(p, id, latestSeq, sink, ac.signal, get);
        if (busy) armBusyWatchdog(set, get);
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    drainQueuedMessages: async () => {
      if (drainingQueuedMessages) return;
      drainingQueuedMessages = true;
      try {
        while (true) {
          const state = get();
          const next = state.queuedMessages[0];
          if (!next || state.busy) return;
          const started = await get().sendMessage(next.text, next.mode, { queued: next });
          if (!started) return;
        }
      } finally {
        drainingQueuedMessages = false;
      }
    },
    removeQueuedMessage: (id) => set((s) => ({
      queuedMessages: s.queuedMessages.filter((message) => message.id !== id)
    })),
    sendMessage: async (text, mode, overrides) => {
      const trimmedText = text.trim();
      if (!trimmedText) return false;
      if (!await ensureRuntimeReadyForAction(set, get)) {
        return false;
      }
      const p = getProvider();
      const hasPendingActiveTurn = get().blocks.some(hasPendingRuntimeWork);
      if (get().busy || hasPendingActiveTurn) {
        const now2 = Date.now();
        const activeThreadId2 = get().activeThreadId;
        const threadSnap2 = activeThreadId2 ? get().threads.find((thread) => thread.id === activeThreadId2) : void 0;
        const clawModel2 = activeClawChannel(get())?.model;
        const overrideModel2 = overrides?.model?.trim();
        const composerModel2 = overrideModel2 ?? (get().route === "claw" && clawModel2 ? clawModel2 : get().composerModel.trim());
        const userModelChip2 = overrides?.modelLabel ?? optimisticUserModelLabel(composerModel2, threadSnap2?.model);
        const displayText2 = overrides?.displayText?.trim();
        const reasoningEffort2 = overrides?.reasoningEffort?.trim();
        const attachmentIds2 = overrides?.attachmentIds?.filter((id) => id.trim().length > 0);
        const attachments2 = overrides?.attachments?.filter((attachment) => attachment.id.trim().length > 0);
        set((s) => ({
          queuedMessages: [
            ...s.queuedMessages,
            {
              id: `q-${now2}-${s.queuedMessages.length}`,
              text: trimmedText,
              ...displayText2 ? { displayText: displayText2 } : {},
              ...mode ? { mode } : {},
              ...composerModel2 ? { model: composerModel2 } : {},
              ...userModelChip2 ? { modelLabel: userModelChip2 } : {},
              ...reasoningEffort2 ? { reasoningEffort: reasoningEffort2 } : {},
              ...overrides?.guiPlan ? { guiPlan: overrides.guiPlan } : {},
              ...attachmentIds2?.length ? { attachmentIds: attachmentIds2 } : {},
              ...attachments2?.length ? { attachments: attachments2 } : {}
            }
          ],
          error: null,
          runtimeErrorDetail: null
        }));
        if (!get().busy && hasPendingActiveTurn) {
          void get().recoverActiveTurn();
        }
        return true;
      }
      const now = Date.now();
      const queued = overrides?.queued;
      const userBlockId = queued?.id ?? `u-${now}`;
      const attachmentIds = queued?.attachmentIds ?? overrides?.attachmentIds?.filter((id) => id.trim().length > 0) ?? [];
      const attachments = queued?.attachments ?? overrides?.attachments?.filter((attachment) => attachment.id.trim().length > 0) ?? [];
      let activeThreadId = get().activeThreadId;
      const displayText = queued?.displayText ?? overrides?.displayText?.trim() ?? trimmedText;
      const userDisplayText = displayText !== trimmedText ? displayText : void 0;
      const generatedTitle = deriveThreadTitleFromPrompt(displayText);
      const shouldAutoRenameForRoute = get().route === "chat";
      const activeThread = activeThreadId ? get().threads.find((thread) => thread.id === activeThreadId) ?? null : null;
      let shouldRenameThreadAfterSend = shouldAutoRenameForRoute && !!activeThreadId && get().blocks.every((block) => block.kind !== "user") && shouldAutoTitleThread(activeThread);
      const threadSnap = get().threads.find((thread) => thread.id === activeThreadId);
      const clawModel = activeClawChannel(get())?.model;
      const overrideModel = overrides?.model?.trim();
      const composerModel = queued?.model ?? overrideModel ?? (get().route === "claw" && clawModel ? clawModel : get().composerModel.trim());
      const reasoningEffort = queued?.reasoningEffort ?? overrides?.reasoningEffort?.trim();
      const userModelChip = queued?.modelLabel ?? overrides?.modelLabel ?? optimisticUserModelLabel(composerModel, threadSnap?.model);
      const previousBlocks = get().blocks;
      const previousActiveThreadId = get().activeThreadId;
      const previousLastSeq = get().lastSeq;
      const previousCurrentTurnId = get().currentTurnId;
      const previousCurrentTurnUserId = get().currentTurnUserId;
      const previousTurnStartedAtByUserId = get().turnStartedAtByUserId;
      const previousTurnDurationByUserId = get().turnDurationByUserId;
      const previousTurnReasoningFirstAtByUserId = get().turnReasoningFirstAtByUserId;
      const previousTurnReasoningLastAtByUserId = get().turnReasoningLastAtByUserId;
      const previousQueuedMessages = get().queuedMessages;
      resetBusyRecoveryAttempts();
      set((s) => ({
        busy: true,
        blocks: [
          ...s.blocks,
          {
            kind: "user",
            id: userBlockId,
            createdAt: new Date(now).toISOString(),
            text: displayText,
            ...userModelChip ? { modelLabel: userModelChip } : {},
            ...userDisplayText || attachmentIds.length || attachments.length ? {
              meta: {
                ...userDisplayText ? { displayText: userDisplayText } : {},
                ...attachmentIds.length ? { attachmentIds } : {},
                ...attachments.length ? { attachments } : {}
              }
            } : {}
          }
        ],
        liveReasoning: "",
        liveAssistant: "",
        error: null,
        runtimeErrorDetail: null,
        currentTurnUserId: userBlockId,
        turnStartedAtByUserId: { ...s.turnStartedAtByUserId, [userBlockId]: now },
        queuedMessages: queued ? s.queuedMessages.filter((message) => message.id !== queued.id) : s.queuedMessages
      }));
      if (!activeThreadId) {
        try {
          const settings = await rendererRuntimeClient.getSettings();
          const workspaceRoot = normalizeWorkspaceRoot(settings.workspaceRoot);
          if (!workspaceRoot) {
            set({
              blocks: previousBlocks,
              busy: false,
              currentTurnId: previousCurrentTurnId,
              currentTurnUserId: previousCurrentTurnUserId,
              turnStartedAtByUserId: previousTurnStartedAtByUserId,
              turnDurationByUserId: previousTurnDurationByUserId,
              turnReasoningFirstAtByUserId: previousTurnReasoningFirstAtByUserId,
              turnReasoningLastAtByUserId: previousTurnReasoningLastAtByUserId,
              queuedMessages: previousQueuedMessages,
              error: instance.t("common:workspaceRequiredToCreateThread")
            });
            return false;
          }
          const codeWorkspaceRoots = rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]);
          set({ codeWorkspaceRoots });
          const reusableThreadId = await findReusableEmptyThreadId(
            get(),
            p,
            workspaceRoot,
            (thread) => isCodeThread(thread, get().clawChannels)
          );
          const reusableThread = reusableThreadId ? get().threads.find((thread) => thread.id === reusableThreadId) ?? null : null;
          shouldRenameThreadAfterSend = shouldAutoRenameForRoute && reusableThreadId != null && shouldAutoTitleThread(reusableThread);
          const createdThread = reusableThreadId == null ? await p.createThread({
            workspace: workspaceRoot,
            title: generatedTitle,
            mode: mode ?? "agent"
          }) : null;
          const threadId = reusableThreadId ?? createdThread?.id ?? null;
          if (!threadId) {
            throw new Error("Failed to resolve target thread id.");
          }
          activeThreadId = threadId;
          set((s) => ({
            activeThreadId: threadId,
            codeWorkspaceRoots: rememberCodeWorkspaceRoots(s.codeWorkspaceRoots, [workspaceRoot, createdThread?.workspace]),
            lastSeq: 0,
            inspectorSelectedId: null,
            threads: createdThread && !s.threads.some((thread) => thread.id === createdThread.id) ? [createdThread, ...s.threads] : s.threads
          }));
          void get().refreshThreads();
        } catch (e) {
          void window.dsGui.logError("create-thread", "Failed to create thread", {
            message: e instanceof Error ? e.message : String(e)
          }).catch(() => void 0);
          set({
            activeThreadId: previousActiveThreadId,
            blocks: previousBlocks,
            lastSeq: previousLastSeq,
            busy: false,
            currentTurnId: previousCurrentTurnId,
            currentTurnUserId: previousCurrentTurnUserId,
            turnStartedAtByUserId: previousTurnStartedAtByUserId,
            turnDurationByUserId: previousTurnDurationByUserId,
            turnReasoningFirstAtByUserId: previousTurnReasoningFirstAtByUserId,
            turnReasoningLastAtByUserId: previousTurnReasoningLastAtByUserId,
            queuedMessages: previousQueuedMessages,
            error: formatRuntimeError(e),
            ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
          });
          return false;
        }
      }
      sseAbortRef2.current?.abort();
      sseAbortRef2.current = null;
      clearBusyWatchdog();
      try {
        const seqAtSend = get().lastSeq;
        const channel = get().route === "claw" ? activeClawChannel(get()) : null;
        const runtimeText = channel ? buildClawRuntimePrompt(await rendererRuntimeClient.getSettings(), trimmedText, { channel }) : trimmedText;
        const runtimeDisplayText = channel ? displayText : userDisplayText;
        const { turnId, userMessageItemId } = await p.sendUserMessage(activeThreadId, runtimeText, {
          mode,
          ...composerModel ? { model: composerModel } : {},
          ...reasoningEffort ? { reasoningEffort } : {},
          ...runtimeDisplayText ? { displayText: runtimeDisplayText } : {},
          ...queued?.guiPlan ?? overrides?.guiPlan ? { guiPlan: queued?.guiPlan ?? overrides?.guiPlan } : {},
          ...attachmentIds.length ? { attachmentIds } : {}
        });
        if (userMessageItemId && userModelChip) {
          rememberTurnModel(activeThreadId, userMessageItemId, userModelChip);
        }
        if (userMessageItemId && userMessageItemId !== userBlockId) {
          set((s) => ({
            blocks: reconcileOptimisticUserBlock(
              s.blocks,
              userBlockId,
              userMessageItemId,
              displayText,
              userModelChip
            ),
            currentTurnUserId: s.currentTurnUserId === userBlockId ? userMessageItemId : s.currentTurnUserId,
            turnStartedAtByUserId: (() => {
              if (s.turnStartedAtByUserId[userBlockId] === void 0) return s.turnStartedAtByUserId;
              const next = { ...s.turnStartedAtByUserId, [userMessageItemId]: s.turnStartedAtByUserId[userBlockId] };
              delete next[userBlockId];
              return next;
            })(),
            turnDurationByUserId: (() => {
              if (s.turnDurationByUserId[userBlockId] === void 0) return s.turnDurationByUserId;
              const next = { ...s.turnDurationByUserId, [userMessageItemId]: s.turnDurationByUserId[userBlockId] };
              delete next[userBlockId];
              return next;
            })(),
            turnReasoningFirstAtByUserId: (() => {
              if (s.turnReasoningFirstAtByUserId[userBlockId] === void 0) return s.turnReasoningFirstAtByUserId;
              const next = {
                ...s.turnReasoningFirstAtByUserId,
                [userMessageItemId]: s.turnReasoningFirstAtByUserId[userBlockId]
              };
              delete next[userBlockId];
              return next;
            })(),
            turnReasoningLastAtByUserId: (() => {
              if (s.turnReasoningLastAtByUserId[userBlockId] === void 0) return s.turnReasoningLastAtByUserId;
              const next = {
                ...s.turnReasoningLastAtByUserId,
                [userMessageItemId]: s.turnReasoningLastAtByUserId[userBlockId]
              };
              delete next[userBlockId];
              return next;
            })()
          }));
        }
        if (channel && typeof window.dsGui?.mirrorClawChannelMessage === "function") {
          const userMirror = await window.dsGui.mirrorClawChannelMessage(
            activeThreadId,
            trimmedText,
            "user"
          );
          if (userMirror.ok) {
            rememberPendingClawFeishuMirror(turnId, {
              threadId: activeThreadId,
              userBlockId: userMessageItemId ?? userBlockId,
              userText: trimmedText
            });
          }
        }
        if (shouldRenameThreadAfterSend) {
          const renamed = await p.renameThread(activeThreadId, generatedTitle).then(() => true).catch(() => {
            return false;
          });
          if (renamed) {
            set((s) => ({
              threads: s.threads.map(
                (thread) => thread.id === activeThreadId ? { ...thread, title: generatedTitle } : thread
              )
            }));
          }
        }
        set({ currentTurnId: turnId });
        const ac = new AbortController();
        sseAbortRef2.current = ac;
        const sink = buildThreadEventSink(set, get, { threadId: activeThreadId, signal: ac.signal });
        subscribeThreadEventsWithRecovery(p, activeThreadId, seqAtSend, sink, ac.signal, get);
        armBusyWatchdog(set, get);
        await get().refreshThreads();
        return true;
      } catch (e) {
        clearBusyWatchdog();
        void window.dsGui.logError("send-message", "Failed to send message", {
          message: e instanceof Error ? e.message : String(e),
          threadId: activeThreadId
        }).catch(() => void 0);
        if (looksLikeActiveTurnError(e)) {
          set({
            blocks: previousBlocks,
            busy: false,
            currentTurnId: previousCurrentTurnId,
            currentTurnUserId: previousCurrentTurnUserId,
            turnStartedAtByUserId: previousTurnStartedAtByUserId,
            turnDurationByUserId: previousTurnDurationByUserId,
            turnReasoningFirstAtByUserId: previousTurnReasoningFirstAtByUserId,
            turnReasoningLastAtByUserId: previousTurnReasoningLastAtByUserId,
            queuedMessages: previousQueuedMessages,
            error: instance.t("common:runtimeActiveTurn")
          });
          await get().recoverActiveTurn();
          await get().refreshThreads();
          return false;
        }
        set({
          error: formatRuntimeError(e),
          busy: false,
          currentTurnId: null,
          queuedMessages: previousQueuedMessages,
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        await get().refreshThreads();
        return false;
      }
    },
    reviewActiveThread: async (target) => {
      if (!await ensureRuntimeReadyForAction(set, get)) {
        return false;
      }
      const p = getProvider();
      if (typeof p.reviewThread !== "function") {
        set({ error: instance.t("common:reviewUnavailable") });
        return false;
      }
      if (get().busy || get().blocks.some(hasPendingRuntimeWork)) {
        set({ error: instance.t("common:composerQueuePlaceholder") });
        return false;
      }
      let activeThreadId = get().activeThreadId;
      try {
        if (!activeThreadId) {
          const settings = await rendererRuntimeClient.getSettings();
          const workspaceRoot = normalizeWorkspaceRoot(settings.workspaceRoot);
          if (!workspaceRoot) {
            set({ error: instance.t("common:workspaceRequiredToCreateThread") });
            return false;
          }
          const codeWorkspaceRoots = rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]);
          set({ codeWorkspaceRoots });
          const reusableThreadId = await findReusableEmptyThreadId(
            get(),
            p,
            workspaceRoot,
            (thread) => isCodeThread(thread, get().clawChannels)
          );
          const createdThread = reusableThreadId == null ? await p.createThread({
            workspace: workspaceRoot,
            title: instance.t("common:slashCommandReviewTitle"),
            mode: "agent"
          }) : null;
          activeThreadId = reusableThreadId ?? createdThread?.id ?? null;
          if (!activeThreadId) throw new Error("Failed to resolve target thread id.");
          set((s) => ({
            activeThreadId,
            codeWorkspaceRoots: rememberCodeWorkspaceRoots(s.codeWorkspaceRoots, [workspaceRoot, createdThread?.workspace]),
            lastSeq: 0,
            inspectorSelectedId: null,
            threads: createdThread && !s.threads.some((thread) => thread.id === createdThread.id) ? [createdThread, ...s.threads] : s.threads
          }));
        }
        const threadSnap = get().threads.find((thread) => thread.id === activeThreadId);
        const composerModel = get().composerModel.trim();
        const userModelChip = optimisticUserModelLabel(composerModel, threadSnap?.model);
        const seqAtSend = get().lastSeq;
        resetBusyRecoveryAttempts();
        sseAbortRef2.current?.abort();
        sseAbortRef2.current = null;
        clearBusyWatchdog();
        set({
          busy: true,
          liveReasoning: "",
          liveAssistant: "",
          error: null,
          runtimeErrorDetail: null,
          currentTurnId: null,
          currentTurnUserId: null
        });
        const { turnId, userMessageItemId } = await p.reviewThread(activeThreadId, target, {
          ...composerModel ? { model: composerModel } : {}
        });
        if (userMessageItemId && userModelChip) {
          rememberTurnModel(activeThreadId, userMessageItemId, userModelChip);
        }
        set({ currentTurnId: turnId });
        const ac = new AbortController();
        sseAbortRef2.current = ac;
        const sink = buildThreadEventSink(set, get, { threadId: activeThreadId, signal: ac.signal });
        subscribeThreadEventsWithRecovery(p, activeThreadId, seqAtSend, sink, ac.signal, get);
        armBusyWatchdog(set, get);
        await get().refreshThreads();
        return true;
      } catch (e) {
        clearBusyWatchdog();
        set({
          error: formatRuntimeError(e),
          busy: false,
          currentTurnId: null,
          currentTurnUserId: null,
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        await get().refreshThreads();
        return false;
      }
    }
  };
}
const TASK_LINE_RE = /^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.+?)\s*$/;
function normalizeTodoContent(value) {
  return value.replace(/\s+/g, " ").trim();
}
function todoContentHash(value) {
  const normalized = normalizeTodoContent(value).toLowerCase();
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}
function extractPlanTodos(input) {
  const items = [];
  const lines = input.markdown.split(/\r?\n/);
  let ordinal = 0;
  for (const line of lines) {
    const match = TASK_LINE_RE.exec(line);
    if (!match) continue;
    const content = normalizeTodoContent(match[4] ?? "");
    if (!content) continue;
    const contentHash = todoContentHash(content);
    const source = {
      kind: "plan",
      planId: input.planId,
      relativePath: normalizePlanRelativePath(input.relativePath),
      ordinal,
      contentHash
    };
    items.push({
      id: makePlanTodoId(source),
      content,
      status: taskMarkerToStatus(match[2]),
      source,
      createdAt: input.now,
      updatedAt: input.now
    });
    ordinal += 1;
  }
  return items;
}
function mergePlanTodosForRenderer(input) {
  const existingItems = input.existing?.items ?? [];
  const usedExistingIds = /* @__PURE__ */ new Set();
  const nextItems = input.planItems.map((planItem) => {
    const existing = findExistingPlanTodo(existingItems, usedExistingIds, planItem);
    if (existing) usedExistingIds.add(existing.id);
    return {
      ...planItem,
      id: existing?.id ?? planItem.id,
      createdAt: existing?.createdAt ?? planItem.createdAt,
      updatedAt: existing && existing.content === planItem.content && existing.status === planItem.status ? existing.updatedAt : input.now
    };
  });
  for (const item of existingItems) {
    if (usedExistingIds.has(item.id)) continue;
    if (item.source?.kind === "plan") {
      nextItems.push({
        ...item,
        source: void 0,
        updatedAt: input.now
      });
    } else {
      nextItems.push(item);
    }
  }
  return {
    threadId: input.threadId,
    items: nextItems,
    updatedAt: input.now
  };
}
function threadTodoWriteItems(todos) {
  return todos.items.map((item) => ({
    id: item.id,
    content: item.content,
    status: item.status,
    ...item.source ? { source: item.source } : {}
  }));
}
function sameTodoWriteItems(first, second) {
  if (first.length !== second.length) return false;
  return first.every((item, index) => {
    const other = second[index];
    return Boolean(
      other && item.id === other.id && item.content === other.content && item.status === other.status && sameTodoSource(item.source, other.source)
    );
  });
}
function taskMarkerToStatus(marker) {
  return marker?.toLowerCase() === "x" ? "completed" : "pending";
}
function normalizePlanRelativePath(relativePath) {
  return relativePath.replaceAll("\\", "/").replace(/\/+/g, "/").replace(/^\.\//, "");
}
function makePlanTodoId(source) {
  const base = `${source.planId}:${source.relativePath}:${source.ordinal}:${source.contentHash}`;
  return `todo_plan_${todoContentHash(base)}`;
}
function findExistingPlanTodo(existingItems, usedExistingIds, planItem) {
  const source = planItem.source;
  if (!source) return void 0;
  const candidates = existingItems.filter((item) => !usedExistingIds.has(item.id));
  return candidates.find(
    (item) => item.source?.kind === "plan" && item.source.planId === source.planId && item.source.relativePath === source.relativePath && item.source.contentHash === source.contentHash
  ) ?? candidates.find(
    (item) => item.source?.kind === "plan" && item.source.relativePath === source.relativePath && item.source.contentHash === source.contentHash
  ) ?? candidates.find((item) => todoContentHash(item.content) === source.contentHash) ?? candidates.find(
    (item) => item.source?.kind === "plan" && item.source.planId === source.planId && item.source.relativePath === source.relativePath && item.source.ordinal === source.ordinal
  );
}
function sameTodoSource(first, second) {
  if (!first || !second) return !first && !second;
  return first.kind === second.kind && first.planId === second.planId && first.relativePath === second.relativePath && first.ordinal === second.ordinal && first.contentHash === second.contentHash;
}
function applyGoalSnapshot(set, threadId, goal, updatedAt = (/* @__PURE__ */ new Date()).toISOString()) {
  set((s) => ({
    activeThreadGoal: s.activeThreadId === threadId ? goal : s.activeThreadGoal,
    threads: s.threads.map(
      (thread) => thread.id === threadId ? { ...thread, goal, updatedAt: goal?.updatedAt ?? updatedAt } : thread
    )
  }));
}
function applyTodosSnapshot(set, threadId, todos, updatedAt = (/* @__PURE__ */ new Date()).toISOString()) {
  set((s) => ({
    activeThreadTodos: s.activeThreadId === threadId ? todos : s.activeThreadTodos,
    threads: s.threads.map(
      (thread) => thread.id === threadId ? { ...thread, todos, updatedAt: todos?.updatedAt ?? updatedAt } : thread
    )
  }));
}
function settleInterruptedTurn(set, get) {
  resetBusyRecoveryAttempts();
  clearBusyWatchdog();
  set((s) => {
    const out = flushLiveBlocks(s, {
      ...finalizeTurnTiming(s),
      busy: false,
      currentTurnId: null,
      currentTurnUserId: null,
      error: null
    });
    const blocks = settlePendingRuntimeWorkAfterInterrupt(out.blocks ?? s.blocks);
    return { ...out, blocks };
  });
}
function createMaintenanceActions({ set, get, sseAbortRef: sseAbortRef2 }) {
  return {
    renameActiveThread: async (title) => {
      const { activeThreadId } = get();
      if (!activeThreadId) return;
      await get().renameThread(activeThreadId, title);
    },
    renameThread: async (threadId, title) => {
      const targetId = threadId.trim();
      const nextTitle = title.trim();
      if (!targetId || !nextTitle) return;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return;
      }
      const p = getProvider();
      try {
        await p.renameThread(targetId, nextTitle);
        set((s) => ({
          threads: s.threads.map(
            (thread) => thread.id === targetId ? { ...thread, title: nextTitle } : thread
          ),
          error: null
        }));
        await get().refreshThreads();
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    archiveThread: async (threadId, archived) => {
      const targetId = threadId.trim();
      if (!targetId) return;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return;
      }
      const { activeThreadId } = get();
      const p = getProvider();
      const archivingActive = archived && activeThreadId === targetId;
      try {
        if (typeof p.archiveThread === "function") {
          await p.archiveThread(targetId, archived);
        } else if (archived) {
          await p.deleteThread(targetId);
        } else {
          throw new Error(instance.t("common:runtimeFeatureUnsupported"));
        }
        if (archivingActive) {
          sseAbortRef2.current?.abort();
          sseAbortRef2.current = null;
          clearBusyWatchdog();
        }
        set((s) => {
          const w = { ...s.watchTurnCompletion };
          const u = { ...s.unreadThreadIds };
          if (archived) {
            delete w[targetId];
            delete u[targetId];
            clearWatchedCompletionNotification(targetId);
          }
          return {
            threads: s.threads.map(
              (thread) => thread.id === targetId ? { ...thread, archived } : thread
            ),
            watchTurnCompletion: w,
            unreadThreadIds: u,
            ...archivingActive ? clearedThreadSelection() : {},
            error: null
          };
        });
        await get().refreshThreads();
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    compactActiveThread: async (reason) => {
      const { activeThreadId, busy } = get();
      if (!activeThreadId) return;
      if (busy) {
        set({ error: instance.t("common:threadActionBusy") });
        return;
      }
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return;
      }
      const p = getProvider();
      if (typeof p.compactThread !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return;
      }
      try {
        await p.compactThread(activeThreadId, reason);
        await get().refreshThreads();
        await get().selectThread(activeThreadId);
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    forkActiveThread: async () => {
      const { activeThreadId, busy, blocks } = get();
      if (!activeThreadId) return;
      if (busy) {
        set({ error: instance.t("common:threadActionBusy") });
        return;
      }
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return;
      }
      const p = getProvider();
      if (typeof p.forkThread !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return;
      }
      try {
        const parentThread = get().threads.find((thread) => thread.id === activeThreadId) ?? {
          id: activeThreadId,
          title: activeThreadId.slice(0, 8)
        };
        const forked = await p.forkThread(activeThreadId);
        saveThreadForkRegistry(
          markThreadFork(
            forked.id,
            parentThread,
            {
              createdAt: forked.forkedAt ?? (/* @__PURE__ */ new Date()).toISOString(),
              forkedFromMessageCount: forked.forkedFromMessageCount ?? forkedMessageCount(blocks),
              forkedFromTurnCount: forked.forkedFromTurnCount ?? forkedTurnCount(blocks)
            },
            readThreadForkRegistry()
          )
        );
        await get().refreshThreads();
        await get().selectThread(forked.id);
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    setActiveThreadGoal: async (objective) => {
      const trimmed = objective.trim();
      if (!trimmed) return false;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return false;
      }
      let { activeThreadId } = get();
      if (!activeThreadId) {
        await get().createThread();
        activeThreadId = get().activeThreadId;
      }
      if (!activeThreadId) return false;
      const p = getProvider();
      if (typeof p.setThreadGoal !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return false;
      }
      try {
        const goal = await p.setThreadGoal(activeThreadId, {
          objective: trimmed,
          status: "active"
        });
        applyGoalSnapshot(set, activeThreadId, goal);
        await get().refreshThreads();
        return get().sendMessage(goal.objective, "agent", {
          displayText: instance.t("common:goalUserMessage", { objective: goal.objective })
        });
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        return false;
      }
    },
    setActiveThreadGoalStatus: async (status) => {
      const { activeThreadId } = get();
      if (!activeThreadId) return false;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return false;
      }
      const p = getProvider();
      if (typeof p.setThreadGoal !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return false;
      }
      try {
        const goal = await p.setThreadGoal(activeThreadId, { status });
        applyGoalSnapshot(set, activeThreadId, goal);
        await get().refreshThreads();
        return true;
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        return false;
      }
    },
    clearActiveThreadGoal: async () => {
      const { activeThreadId } = get();
      if (!activeThreadId) return false;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return false;
      }
      const p = getProvider();
      if (typeof p.clearThreadGoal !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return false;
      }
      try {
        const cleared = await p.clearThreadGoal(activeThreadId);
        if (cleared) {
          applyGoalSnapshot(set, activeThreadId, null);
        }
        await get().refreshThreads();
        return cleared;
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        return false;
      }
    },
    setActiveThreadTodoStatus: async (todoId, status) => {
      const { activeThreadId, activeThreadTodos } = get();
      if (!activeThreadId || !activeThreadTodos) return false;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return false;
      }
      const p = getProvider();
      if (typeof p.setThreadTodos !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return false;
      }
      try {
        const nextItems = activeThreadTodos.items.map((item) => {
          if (item.id === todoId) return { ...item, status };
          if (status === "in_progress" && item.status === "in_progress") {
            return { ...item, status: "pending" };
          }
          return item;
        });
        const todos = await p.setThreadTodos(activeThreadId, threadTodoWriteItems({
          ...activeThreadTodos,
          items: nextItems
        }));
        applyTodosSnapshot(set, activeThreadId, todos);
        return true;
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        return false;
      }
    },
    clearActiveThreadTodos: async () => {
      const { activeThreadId } = get();
      if (!activeThreadId) return false;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return false;
      }
      const p = getProvider();
      if (typeof p.clearThreadTodos !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return false;
      }
      try {
        const cleared = await p.clearThreadTodos(activeThreadId);
        if (cleared) applyTodosSnapshot(set, activeThreadId, null);
        return cleared;
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        return false;
      }
    },
    syncPlanTodosFromMarkdown: async (plan, markdown) => {
      const { activeThreadId, activeThreadTodos } = get();
      if (!activeThreadId) return false;
      if (get().runtimeConnection !== "ready") return false;
      const p = getProvider();
      if (typeof p.setThreadTodos !== "function") return false;
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const planItems = extractPlanTodos({
        markdown,
        planId: plan.id,
        relativePath: plan.relativePath,
        now
      });
      const nextTodos = mergePlanTodosForRenderer({
        threadId: activeThreadId,
        existing: activeThreadTodos,
        planItems,
        now
      });
      const currentWriteItems = activeThreadTodos ? threadTodoWriteItems(activeThreadTodos) : [];
      const nextWriteItems = threadTodoWriteItems(nextTodos);
      if (sameTodoWriteItems(currentWriteItems, nextWriteItems)) return true;
      try {
        const todos = await p.setThreadTodos(activeThreadId, nextWriteItems);
        applyTodosSnapshot(set, activeThreadId, todos);
        return true;
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        return false;
      }
    },
    resumeSessionIntoThread: async (sessionId, options) => {
      const id = sessionId.trim();
      if (!id) return null;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return null;
      }
      const p = getProvider();
      if (typeof p.resumeSession !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return null;
      }
      try {
        const result = await p.resumeSession(id, options);
        await get().refreshThreads();
        await get().selectThread(result.threadId);
        return result.threadId;
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
        return null;
      }
    },
    deleteThread: async (threadId) => {
      const targetId = threadId.trim();
      if (!targetId) return;
      if (get().runtimeConnection !== "ready") {
        set({ error: instance.t("common:runtimeActionNeedsConnection") });
        return;
      }
      const { activeThreadId } = get();
      const p = getProvider();
      const deletingActive = activeThreadId === targetId;
      try {
        await p.deleteThread(targetId);
        saveThreadForkRegistry(forgetThreadFork(targetId));
        if (deletingActive) {
          sseAbortRef2.current?.abort();
          sseAbortRef2.current = null;
          clearBusyWatchdog();
        }
        set((s) => {
          const w = { ...s.watchTurnCompletion };
          delete w[targetId];
          clearWatchedCompletionNotification(targetId);
          const u = { ...s.unreadThreadIds };
          delete u[targetId];
          return {
            threads: s.threads.filter((thread) => thread.id !== targetId),
            watchTurnCompletion: w,
            unreadThreadIds: u,
            ...deletingActive ? clearedThreadSelection() : {},
            error: null
          };
        });
        await get().refreshThreads();
      } catch (e) {
        set({
          error: formatRuntimeError(e),
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
    },
    rewindAndResend: async (userBlockId, newText) => {
      const trimmed = newText.trim();
      if (!trimmed) return;
      const state = get();
      if (state.busy) {
        set({ error: instance.t("common:rewindBusyError") });
        return;
      }
      const idx = state.blocks.findIndex((b) => b.id === userBlockId && b.kind === "user");
      if (idx < 0) return;
      const trimmedBlocks = state.blocks.slice(0, idx);
      const droppedUserIds = state.blocks.slice(idx).filter((b) => b.kind === "user").map((b) => b.id);
      const turnStartedAtByUserId = { ...state.turnStartedAtByUserId };
      const turnDurationByUserId = { ...state.turnDurationByUserId };
      const turnReasoningFirstAtByUserId = { ...state.turnReasoningFirstAtByUserId };
      const turnReasoningLastAtByUserId = { ...state.turnReasoningLastAtByUserId };
      for (const id of droppedUserIds) {
        delete turnStartedAtByUserId[id];
        delete turnDurationByUserId[id];
        delete turnReasoningFirstAtByUserId[id];
        delete turnReasoningLastAtByUserId[id];
      }
      sseAbortRef2.current?.abort();
      sseAbortRef2.current = null;
      clearBusyWatchdog();
      set({
        blocks: trimmedBlocks,
        liveReasoning: "",
        liveAssistant: "",
        currentTurnId: null,
        currentTurnUserId: null,
        turnStartedAtByUserId,
        turnDurationByUserId,
        turnReasoningFirstAtByUserId,
        turnReasoningLastAtByUserId,
        queuedMessages: [],
        error: null
      });
      await get().sendMessage(trimmed);
    },
    resolveApproval: async (blockId, decision) => {
      const { blocks } = get();
      const block = blocks.find((b) => b.id === blockId);
      if (!block || block.kind !== "approval" || block.status !== "pending") return;
      const p = getProvider();
      if (typeof p.submitApprovalDecision !== "function") {
        set({ error: instance.t("common:runtimeFeatureUnsupported") });
        return;
      }
      try {
        await p.submitApprovalDecision(
          block.approvalId,
          decision === "allow" ? "allow" : "deny",
          false
        );
        set((s) => ({
          blocks: s.blocks.map(
            (b) => b.id === blockId && b.kind === "approval" ? { ...b, status: decision === "allow" ? "allowed" : "denied" } : b
          )
        }));
      } catch (e) {
        const msg = formatRuntimeError(e);
        void window.dsGui.logError("approval", "Failed to submit approval decision", {
          message: msg,
          blockId
        }).catch(() => void 0);
        set((s) => ({
          error: msg,
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {},
          blocks: s.blocks.map(
            (b) => b.id === blockId && b.kind === "approval" ? { ...b, status: "error", errorMessage: msg } : b
          )
        }));
      }
    },
    resolveUserInput: async (blockId, action) => {
      const { blocks } = get();
      const block = blocks.find((b) => b.id === blockId);
      if (!block || block.kind !== "user_input" || block.status !== "pending") return;
      const p = getProvider();
      try {
        if (action.kind === "submit") {
          const state = get();
          if (typeof p.submitUserInputResponse !== "function") {
            throw new Error(instance.t("common:runtimeUserInputUnsupported"));
          }
          try {
            await p.submitUserInputResponse(block.requestId, action.answers);
          } catch (fallbackErr) {
            const activeThreadId = state.activeThreadId;
            const currentTurnId = state.currentTurnId;
            if (getRuntimeErrorCode(fallbackErr) === "runtime_request_user_input_unsupported" && typeof p.interruptTurn === "function" && activeThreadId && currentTurnId) {
              const followupText = buildFollowupMessageFromUserInput(block.questions, action.answers);
              set((s) => ({
                queuedMessages: [
                  ...s.queuedMessages,
                  {
                    id: `q-${Date.now()}-${s.queuedMessages.length}`,
                    text: followupText
                  }
                ],
                blocks: s.blocks.map(
                  (b) => b.id === blockId && b.kind === "user_input" ? { ...b, status: "submitted", answers: action.answers } : b
                )
              }));
              await p.interruptTurn(activeThreadId, currentTurnId);
              settleInterruptedTurn(set, get);
              void get().refreshThreads();
              void get().drainQueuedMessages();
              return;
            }
            throw fallbackErr;
          }
          if (get().busy) armBusyWatchdog(set, get);
          set((s) => ({
            blocks: s.blocks.map(
              (b) => b.id === blockId && b.kind === "user_input" ? { ...b, status: "submitted", answers: action.answers } : b
            )
          }));
          return;
        }
        if (typeof p.cancelUserInput !== "function") {
          throw new Error(instance.t("common:runtimeUserInputUnsupported"));
        }
        await p.cancelUserInput(block.requestId);
        set((s) => ({
          blocks: s.blocks.map(
            (b) => b.id === blockId && b.kind === "user_input" ? { ...b, status: "cancelled" } : b
          )
        }));
      } catch (e) {
        const msg = formatRuntimeError(e);
        void window.dsGui.logError("user-input", `Failed to resolve user input: ${msg}`, {
          blockId
        }).catch(() => void 0);
        set((s) => ({
          error: msg,
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {},
          blocks: s.blocks.map(
            (b) => b.id === blockId && b.kind === "user_input" ? { ...b, status: "error", errorMessage: msg } : b
          )
        }));
      }
    },
    interrupt: async (options) => {
      const { activeThreadId, currentTurnId } = get();
      if (!activeThreadId || !currentTurnId) return;
      const p = getProvider();
      sseAbortRef2.current?.abort();
      sseAbortRef2.current = null;
      settleInterruptedTurn(set);
      try {
        await p.interruptTurn(activeThreadId, currentTurnId, { discard: options?.discard === true });
      } catch (e) {
        const msg = formatRuntimeError(e);
        void window.dsGui.logError("interrupt", "Failed to interrupt turn", { message: msg }).catch(() => void 0);
        set({
          error: msg,
          ...shouldOpenSettingsForError(e) ? { route: "settings", settingsSection: "agents" } : {}
        });
      }
      void get().refreshThreads();
      if (get().activeThreadId === activeThreadId && sseAbortRef2.current === null) {
        await get().recoverActiveTurn();
      }
    }
  };
}
let sseAbort = null;
const sseAbortRef = {
  get current() {
    return sseAbort;
  },
  set current(value) {
    sseAbort = value;
  }
};
let composerModelLoadPromise = null;
const useChatStore = create((set, get) => ({
  route: "chat",
  settingsReturnRoute: "chat",
  pluginHostRoute: "chat",
  settingsSection: "general",
  initialSetupOpen: false,
  initialSetupMode: "required",
  workspaceRoot: "",
  workspaceLabel: instance.t("common:workingDirectory"),
  runtimeConnection: "idle",
  codeWorkspaceRoots: [],
  // Restore only sidebar-safe summaries synchronously so the user's recent
  // conversations are visible while the runtime connection warms up. The
  // authoritative list replaces this snapshot after refreshThreads succeeds.
  threads: readSidebarThreadCache(),
  threadSearch: "",
  showArchivedThreads: false,
  activeThreadId: null,
  activeThreadGoal: null,
  activeThreadTodos: null,
  blocks: [],
  liveReasoning: "",
  liveAssistant: "",
  lastSeq: 0,
  appliedSeq: 0,
  usageRefreshKey: 0,
  busy: false,
  error: null,
  runtimeErrorDetail: null,
  currentTurnId: null,
  currentTurnUserId: null,
  turnStartedAtByUserId: {},
  turnDurationByUserId: {},
  turnReasoningFirstAtByUserId: {},
  turnReasoningLastAtByUserId: {},
  inspectorSelectedId: null,
  composerModel: "",
  composerProviderId: "",
  composerPickList: mergeComposerPickList(false, []),
  composerModelGroups: [],
  queuedMessages: [],
  watchTurnCompletion: {},
  unreadThreadIds: {},
  sideConversations: {},
  sidePanel: { open: false, activeSideId: null },
  clawChannels: [],
  activeClawChannelId: "",
  ...createClawActions({
    set,
    get,
    i18n: instance,
    getProvider,
    newClawChannel,
    normalizeClawComposerModel,
    activeClawChannel,
    normalizeWorkspaceRoot: (workspaceRoot) => normalizeWorkspaceRoot(workspaceRoot ?? void 0),
    formatRuntimeError,
    shouldOpenSettingsForError,
    clearedThreadSelection,
    sseAbortRef,
    clearBusyWatchdog
  }),
  ...createAppActions({
    set,
    get,
    i18n: instance,
    persistComposerModel,
    readStoredComposerModel,
    mergeComposerPickList,
    getComposerModelLoadPromise: () => composerModelLoadPromise,
    setComposerModelLoadPromise: (promise) => {
      composerModelLoadPromise = promise;
    },
    applyTheme,
    applyUiFontScale,
    applyDocumentLocale,
    workspaceLabelFromPath,
    normalizeWorkspaceRoot: (workspaceRoot) => normalizeWorkspaceRoot(workspaceRoot ?? void 0)
  }),
  ...createSideActions({
    set,
    get,
    getProvider,
    t: (key) => instance.t(key),
    formatRuntimeError,
    shouldOpenSettingsForError
  }),
  ...createNavigationActions({ set, get, sseAbortRef }),
  ...createThreadActions({ set, get, sseAbortRef }),
  ...createMaintenanceActions({ set, get, sseAbortRef })
}));
const appLogo = "" + new URL("juscite-GmuWCdKI.png", import.meta.url).href;
const SETTINGS_CHANGED_EVENT = "deepseek-gui:settings-changed";
function emitRendererSettingsChanged(settings) {
  window.dispatchEvent(new CustomEvent(SETTINGS_CHANGED_EVENT, { detail: settings }));
}
function useKeyboardShortcutSettings() {
  const [shortcuts, setShortcuts] = reactExports.useState(() => defaultKeyboardShortcuts());
  reactExports.useEffect(() => {
    let cancelled = false;
    const apply = (settings) => {
      if (!cancelled) setShortcuts(normalizeKeyboardShortcuts(settings.keyboardShortcuts));
    };
    if (typeof window.dsGui?.getSettings === "function") {
      void window.dsGui.getSettings().then(apply).catch(() => void 0);
    }
    const onSettingsChanged = (event) => {
      apply(event.detail);
    };
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged);
    };
  }, []);
  return shortcuts;
}
function currentPlatform() {
  return typeof window !== "undefined" ? window.dsGui?.platform ?? "unknown" : "unknown";
}
function defaultRunDesktopCommand(command) {
  if (typeof window === "undefined" || typeof window.dsGui?.runDesktopCommand !== "function") {
    return Promise.resolve();
  }
  return window.dsGui.runDesktopCommand(command);
}
function defaultOpenLogDir() {
  if (typeof window === "undefined" || typeof window.dsGui?.openLogDir !== "function") {
    return Promise.resolve();
  }
  return window.dsGui.openLogDir().then(() => void 0);
}
function supportsDesktopTitleBar(platform) {
  return platform === "win32" || platform === "linux";
}
function buildWindowsTitleBarMenuSections(t, actions, shortcuts = resolveKeyboardShortcutBindings()) {
  const command = (desktopCommand) => () => actions.runDesktopCommand(desktopCommand);
  const shortcut = (commandId) => shortcuts[commandId][0];
  return [
    {
      id: "file",
      label: t("windowsMenuFile"),
      items: [
        { id: "new-chat", label: t("windowsMenuNewChat"), shortcut: shortcut("new-chat"), onSelect: actions.createThread },
        { id: "choose-workspace", label: t("windowsMenuChooseWorkspace"), shortcut: shortcut("choose-workspace"), onSelect: actions.chooseWorkspace },
        { kind: "separator", id: "file-1" },
        { id: "settings", label: t("windowsMenuSettings"), shortcut: shortcut("settings"), onSelect: actions.openSettings },
        { kind: "separator", id: "file-2" },
        { id: "quit", label: t("windowsMenuQuit"), shortcut: shortcut("quit"), onSelect: command("quit") }
      ]
    },
    {
      id: "edit",
      label: t("windowsMenuEdit"),
      items: [
        { id: "undo", label: t("windowsMenuUndo"), shortcut: shortcut("undo"), onSelect: command("undo") },
        { id: "redo", label: t("windowsMenuRedo"), shortcut: shortcut("redo"), onSelect: command("redo") },
        { kind: "separator", id: "edit-1" },
        { id: "cut", label: t("windowsMenuCut"), shortcut: shortcut("cut"), onSelect: command("cut") },
        { id: "copy", label: t("windowsMenuCopy"), shortcut: shortcut("copy"), onSelect: command("copy") },
        { id: "paste", label: t("windowsMenuPaste"), shortcut: shortcut("paste"), onSelect: command("paste") },
        { kind: "separator", id: "edit-2" },
        { id: "select-all", label: t("windowsMenuSelectAll"), shortcut: shortcut("select-all"), onSelect: command("selectAll") }
      ]
    },
    {
      id: "view",
      label: t("windowsMenuView"),
      items: [
        { id: "reload", label: t("windowsMenuReload"), shortcut: shortcut("reload"), onSelect: command("reload") },
        { kind: "separator", id: "view-1" },
        { id: "zoom-in", label: t("windowsMenuZoomIn"), shortcut: shortcut("zoom-in"), onSelect: command("zoomIn") },
        { id: "zoom-out", label: t("windowsMenuZoomOut"), shortcut: shortcut("zoom-out"), onSelect: command("zoomOut") },
        { id: "reset-zoom", label: t("windowsMenuResetZoom"), shortcut: shortcut("reset-zoom"), onSelect: command("resetZoom") },
        { kind: "separator", id: "view-2" },
        { id: "devtools", label: t("windowsMenuDevTools"), shortcut: shortcut("toggle-devtools"), onSelect: command("toggleDevTools") }
      ]
    },
    {
      id: "window",
      label: t("windowsMenuWindow"),
      items: [
        { id: "minimize", label: t("windowsMenuMinimize"), onSelect: command("minimize") },
        { id: "maximize", label: t("windowsMenuToggleMaximize"), onSelect: command("toggleMaximize") },
        { id: "close", label: t("windowsMenuClose"), shortcut: shortcut("close"), onSelect: command("close") }
      ]
    },
    {
      id: "help",
      label: t("windowsMenuHelp"),
      items: [
        { id: "about", label: t("windowsMenuAbout"), onSelect: actions.showAbout },
        { id: "open-log-dir", label: t("windowsMenuOpenLogDir"), onSelect: actions.openLogDir }
      ]
    }
  ];
}
function MinimizeIcon() {
  return /* @__PURE__ */ jsxRuntimeExports.jsx("svg", { width: "10", height: "10", viewBox: "0 0 10 10", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ jsxRuntimeExports.jsx("path", { d: "M1 5h8", stroke: "currentColor", strokeWidth: "1.2", strokeLinecap: "round" }) });
}
function MaximizeIcon() {
  return /* @__PURE__ */ jsxRuntimeExports.jsx("svg", { width: "10", height: "10", viewBox: "0 0 10 10", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ jsxRuntimeExports.jsx("rect", { x: "1.5", y: "1.5", width: "7", height: "7", rx: "1", stroke: "currentColor", strokeWidth: "1.2" }) });
}
function RestoreIcon() {
  return /* @__PURE__ */ jsxRuntimeExports.jsxs("svg", { width: "10", height: "10", viewBox: "0 0 10 10", fill: "none", "aria-hidden": "true", children: [
    /* @__PURE__ */ jsxRuntimeExports.jsx("rect", { x: "1.5", y: "2.5", width: "6", height: "6", rx: "1", stroke: "currentColor", strokeWidth: "1.1" }),
    /* @__PURE__ */ jsxRuntimeExports.jsx("path", { d: "M3.5 2.5V1.8a.8.8 0 0 1 .8-.8h4.4a.8.8 0 0 1 .8.8v4.4a.8.8 0 0 1-.8.8H8", stroke: "currentColor", strokeWidth: "1.1" })
  ] });
}
function CloseIcon() {
  return /* @__PURE__ */ jsxRuntimeExports.jsx("svg", { width: "10", height: "10", viewBox: "0 0 10 10", fill: "none", "aria-hidden": "true", children: /* @__PURE__ */ jsxRuntimeExports.jsx("path", { d: "M1.5 1.5l7 7M8.5 1.5l-7 7", stroke: "currentColor", strokeWidth: "1.2", strokeLinecap: "round" }) });
}
function WindowsTitleBar({ platform, actions }) {
  const resolvedPlatform = platform ?? currentPlatform();
  const { t } = useTranslation("common");
  const createThread = useChatStore((s) => s.createThread);
  const chooseWorkspace = useChatStore((s) => s.chooseWorkspace);
  const openSettings = useChatStore((s) => s.openSettings);
  const keyboardShortcuts = useKeyboardShortcutSettings();
  const keyboardShortcutBindings = reactExports.useMemo(
    () => resolveKeyboardShortcutBindings(keyboardShortcuts),
    [keyboardShortcuts]
  );
  const [activeMenuId, setActiveMenuId] = reactExports.useState(null);
  const [isMaximized, setIsMaximized] = reactExports.useState(false);
  const rootRef = reactExports.useRef(null);
  const defaultActions = reactExports.useMemo(() => ({
    createThread: () => void createThread(),
    chooseWorkspace: () => void chooseWorkspace(),
    openSettings: () => openSettings("general"),
    runDesktopCommand: defaultRunDesktopCommand,
    openLogDir: defaultOpenLogDir,
    showAbout: async () => {
      const version2 = typeof window !== "undefined" && typeof window.dsGui?.getAppVersion === "function" ? await window.dsGui.getAppVersion().catch(() => "") : "";
      const message = t("windowsMenuAboutMessage", {
        version: version2 || t("windowsMenuUnknownVersion")
      });
      if (typeof window !== "undefined" && typeof window.alert === "function") {
        window.alert(message);
      }
    }
  }), [chooseWorkspace, createThread, openSettings, t]);
  const resolvedActions = reactExports.useMemo(() => ({
    ...defaultActions,
    ...actions
  }), [actions, defaultActions]);
  const menus = reactExports.useMemo(
    () => buildWindowsTitleBarMenuSections(t, resolvedActions, keyboardShortcutBindings),
    [keyboardShortcutBindings, resolvedActions, t]
  );
  reactExports.useEffect(() => {
    if (!activeMenuId) return;
    const onPointerDown = (event) => {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      setActiveMenuId(null);
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") setActiveMenuId(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeMenuId]);
  reactExports.useEffect(() => {
    if (typeof window === "undefined") return;
    const checkMaximized = () => {
      const isMax = window.outerWidth >= window.screen.availWidth && window.outerHeight >= window.screen.availHeight;
      setIsMaximized(isMax);
    };
    checkMaximized();
    window.addEventListener("resize", checkMaximized);
    return () => window.removeEventListener("resize", checkMaximized);
  }, []);
  const handleMinimize = reactExports.useCallback(() => {
    void resolvedActions.runDesktopCommand("minimize");
  }, [resolvedActions]);
  const handleToggleMaximize = reactExports.useCallback(() => {
    void resolvedActions.runDesktopCommand("toggleMaximize");
  }, [resolvedActions]);
  const handleClose = reactExports.useCallback(() => {
    void resolvedActions.runDesktopCommand("close");
  }, [resolvedActions]);
  if (!supportsDesktopTitleBar(resolvedPlatform)) return null;
  const showDesktopMenu = resolvedPlatform === "linux";
  const runMenuAction = (item) => {
    setActiveMenuId(null);
    void item.onSelect();
  };
  return /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { ref: rootRef, className: "ds-windows-titlebar ds-drag", children: [
    /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { className: "ds-windows-titlebar-content", children: [
      /* @__PURE__ */ jsxRuntimeExports.jsx("img", { src: appLogo, alt: "", "aria-hidden": "true", className: "ds-windows-titlebar-icon" }),
      showDesktopMenu ? /* @__PURE__ */ jsxRuntimeExports.jsx("nav", { className: "ds-windows-menu ds-no-drag", "aria-label": t("windowsMenuAriaLabel"), children: menus.map((menu) => {
        const open = activeMenuId === menu.id;
        return /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { className: "ds-windows-menu-slot", children: [
          /* @__PURE__ */ jsxRuntimeExports.jsx(
            "button",
            {
              type: "button",
              className: `ds-windows-menu-button ${open ? "is-open" : ""}`,
              "aria-haspopup": "menu",
              "aria-expanded": open,
              onClick: () => setActiveMenuId(open ? null : menu.id),
              onMouseEnter: () => {
                if (activeMenuId) setActiveMenuId(menu.id);
              },
              children: menu.label
            }
          ),
          open ? /* @__PURE__ */ jsxRuntimeExports.jsx("div", { className: "ds-windows-menu-popover", role: "menu", "aria-label": menu.label, children: menu.items.map((item) => {
            if (item.kind === "separator") {
              return /* @__PURE__ */ jsxRuntimeExports.jsx("div", { className: "ds-windows-menu-separator", role: "separator" }, item.id);
            }
            return /* @__PURE__ */ jsxRuntimeExports.jsxs(
              "button",
              {
                type: "button",
                role: "menuitem",
                className: "ds-windows-menu-item",
                onClick: () => runMenuAction(item),
                children: [
                  /* @__PURE__ */ jsxRuntimeExports.jsx("span", { className: "truncate", children: item.label }),
                  item.shortcut ? /* @__PURE__ */ jsxRuntimeExports.jsx("span", { className: "ds-windows-menu-shortcut", children: item.shortcut }) : null
                ]
              },
              item.id
            );
          }) }) : null
        ] }, menu.id);
      }) }) : /* @__PURE__ */ jsxRuntimeExports.jsx("div", { className: "ds-windows-titlebar-title", "aria-label": t("appName"), children: t("appName") })
    ] }),
    /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { className: "ds-window-controls ds-no-drag", children: [
      /* @__PURE__ */ jsxRuntimeExports.jsx(
        "button",
        {
          type: "button",
          className: "ds-window-control-btn",
          "aria-label": t("windowsMenuMinimize"),
          onClick: handleMinimize,
          children: /* @__PURE__ */ jsxRuntimeExports.jsx(MinimizeIcon, {})
        }
      ),
      /* @__PURE__ */ jsxRuntimeExports.jsx(
        "button",
        {
          type: "button",
          className: "ds-window-control-btn",
          "aria-label": t("windowsMenuToggleMaximize"),
          onClick: handleToggleMaximize,
          children: isMaximized ? /* @__PURE__ */ jsxRuntimeExports.jsx(RestoreIcon, {}) : /* @__PURE__ */ jsxRuntimeExports.jsx(MaximizeIcon, {})
        }
      ),
      /* @__PURE__ */ jsxRuntimeExports.jsx(
        "button",
        {
          type: "button",
          className: "ds-window-control-btn ds-window-control-btn--close",
          "aria-label": t("windowsMenuClose"),
          onClick: handleClose,
          children: /* @__PURE__ */ jsxRuntimeExports.jsx(CloseIcon, {})
        }
      )
    ] })
  ] });
}
const Workbench = reactExports.lazy(
  () => __vitePreload(() => import("./Workbench-D3nPo2ps.js").then((n) => n.aJ), true ? __vite__mapDeps([0,1,2,3,4,5]) : void 0, import.meta.url).then((module) => ({ default: module.Workbench }))
);
const SettingsView = reactExports.lazy(
  () => __vitePreload(() => import("./SettingsView-DnppAe1o.js"), true ? __vite__mapDeps([6,1,2,7,3,8,4,9,10,11]) : void 0, import.meta.url).then((module) => ({ default: module.SettingsView }))
);
const InitialSetupDialog = reactExports.lazy(
  () => __vitePreload(() => import("./InitialSetupDialog-esNUJgyZ.js"), true ? __vite__mapDeps([12,1,2,9,3,10,5]) : void 0, import.meta.url).then((module) => ({
    default: module.InitialSetupDialog
  }))
);
function RouteFallback() {
  return /* @__PURE__ */ jsxRuntimeExports.jsx("div", { className: "h-full bg-ds-main" });
}
function AppShell() {
  const route = useChatStore((s) => s.route);
  const boot = useChatStore((s) => s.boot);
  const initialSetupOpen = useChatStore((s) => s.initialSetupOpen);
  const platform = typeof window !== "undefined" ? window.dsGui?.platform ?? "unknown" : "unknown";
  const hasDesktopTitleBar = supportsDesktopTitleBar(platform);
  const liquidPointerFrameRef = reactExports.useRef(0);
  const liquidPointerEnabledRef = reactExports.useRef(false);
  const liquidPointerSurfaceRef = reactExports.useRef(null);
  const liquidPointerRectRef = reactExports.useRef(null);
  const liquidPointerSampleRef = reactExports.useRef(null);
  const sidebarHoverRootRef = reactExports.useRef(null);
  const sidebarHoverTargetRef = reactExports.useRef(null);
  const sidebarHoverPointRef = reactExports.useRef(null);
  reactExports.useEffect(() => {
    let frame = 0;
    const timer = window.setTimeout(() => {
      frame = window.requestAnimationFrame(() => {
        void boot();
      });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [boot]);
  reactExports.useEffect(() => {
    const finePointer = window.matchMedia("(pointer: fine)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncPointerPreference = () => {
      liquidPointerEnabledRef.current = finePointer.matches && !reducedMotion.matches;
    };
    const invalidatePointerRect = () => {
      liquidPointerRectRef.current = null;
    };
    syncPointerPreference();
    finePointer.addEventListener("change", syncPointerPreference);
    reducedMotion.addEventListener("change", syncPointerPreference);
    window.addEventListener("resize", invalidatePointerRect);
    return () => {
      finePointer.removeEventListener("change", syncPointerPreference);
      reducedMotion.removeEventListener("change", syncPointerPreference);
      window.removeEventListener("resize", invalidatePointerRect);
      if (liquidPointerFrameRef.current) {
        window.cancelAnimationFrame(liquidPointerFrameRef.current);
      }
    };
  }, []);
  const hideSidebarHover = () => {
    sidebarHoverRootRef.current?.removeAttribute("data-shared-hover-active");
    sidebarHoverRootRef.current = null;
    sidebarHoverTargetRef.current = null;
  };
  const updateSidebarHover = (origin, force = false) => {
    const root = origin.closest(
      "[data-sidebar-hover-root], [data-control-hover-root]"
    );
    const candidateTarget = origin.closest(
      '[data-sidebar-hover-target]:not(:disabled), [data-control-hover-target]:not(:disabled), [data-control-hover-root] button:not(:disabled):not([role="switch"]):not([data-control-hover-ignore])'
    );
    if (!root) {
      hideSidebarHover();
      return;
    }
    const target = candidateTarget && root.contains(candidateTarget) ? candidateTarget : null;
    if (!target) {
      if (root !== sidebarHoverRootRef.current) hideSidebarHover();
      return;
    }
    if (!force && target === sidebarHoverTargetRef.current && root === sidebarHoverRootRef.current) return;
    if (sidebarHoverRootRef.current && sidebarHoverRootRef.current !== root) {
      sidebarHoverRootRef.current.removeAttribute("data-shared-hover-active");
    }
    const indicator = root.hasAttribute("data-control-hover-root") ? root : root.querySelector("[data-sidebar-hover-indicator]");
    if (!indicator) return;
    const rootRect = root.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const scaleX = root.offsetWidth > 0 ? rootRect.width / root.offsetWidth : 1;
    const scaleY = root.offsetHeight > 0 ? rootRect.height / root.offsetHeight : 1;
    indicator.style.setProperty(
      "--shared-hover-x",
      `${(targetRect.left - rootRect.left) / scaleX + root.scrollLeft}px`
    );
    indicator.style.setProperty(
      "--shared-hover-y",
      `${(targetRect.top - rootRect.top) / scaleY + root.scrollTop}px`
    );
    indicator.style.setProperty("--shared-hover-width", `${targetRect.width / scaleX}px`);
    indicator.style.setProperty("--shared-hover-height", `${targetRect.height / scaleY}px`);
    indicator.style.setProperty(
      "--shared-hover-radius",
      window.getComputedStyle(target).borderRadius
    );
    root.setAttribute("data-shared-hover-active", "true");
    sidebarHoverRootRef.current = root;
    sidebarHoverTargetRef.current = target;
  };
  const handleLiquidPointerMove = (event) => {
    const origin = event.target;
    if (!(origin instanceof Element)) return;
    sidebarHoverPointRef.current = {
      clientX: event.clientX,
      clientY: event.clientY
    };
    updateSidebarHover(origin);
    if (!liquidPointerEnabledRef.current) return;
    const surface = origin.closest("[data-liquid-reactive]");
    if (!surface) return;
    if (liquidPointerSurfaceRef.current !== surface) {
      liquidPointerSurfaceRef.current?.removeAttribute("data-liquid-pointer");
      liquidPointerSurfaceRef.current = surface;
      liquidPointerRectRef.current = surface.getBoundingClientRect();
    }
    surface.setAttribute("data-liquid-pointer", "inside");
    liquidPointerSampleRef.current = {
      surface,
      clientX: event.clientX,
      clientY: event.clientY
    };
    if (liquidPointerFrameRef.current) return;
    liquidPointerFrameRef.current = window.requestAnimationFrame(() => {
      liquidPointerFrameRef.current = 0;
      const sample = liquidPointerSampleRef.current;
      if (!sample) return;
      const rect = liquidPointerRectRef.current ?? sample.surface.getBoundingClientRect();
      liquidPointerRectRef.current = rect;
      if (!rect.width || !rect.height) return;
      const x = Math.min(100, Math.max(0, (sample.clientX - rect.left) / rect.width * 100));
      const y = Math.min(100, Math.max(0, (sample.clientY - rect.top) / rect.height * 100));
      sample.surface.style.setProperty("--lg-light-x", `${x.toFixed(2)}%`);
      sample.surface.style.setProperty("--lg-light-y", `${y.toFixed(2)}%`);
    });
  };
  const handleLiquidPointerOut = (event) => {
    const origin = event.target;
    if (!(origin instanceof Element)) return;
    const destination = event.relatedTarget;
    const currentHoverRoot = origin.closest(
      "[data-sidebar-hover-root], [data-control-hover-root]"
    );
    const nextHoverRoot = destination instanceof Element ? destination.closest(
      "[data-sidebar-hover-root], [data-control-hover-root]"
    ) : null;
    if (currentHoverRoot && currentHoverRoot !== nextHoverRoot) {
      sidebarHoverPointRef.current = null;
      hideSidebarHover();
    }
    const currentSurface = origin.closest("[data-liquid-reactive]");
    if (!currentSurface) return;
    const nextSurface = destination instanceof Element ? destination.closest("[data-liquid-reactive]") : null;
    if (currentSurface === nextSurface) return;
    currentSurface.removeAttribute("data-liquid-pointer");
    if (liquidPointerSurfaceRef.current === currentSurface) {
      liquidPointerSurfaceRef.current = null;
      liquidPointerRectRef.current = null;
    }
  };
  const handleLiquidScroll = () => {
    const point = sidebarHoverPointRef.current;
    if (!point) return;
    const origin = document.elementFromPoint(point.clientX, point.clientY);
    if (origin instanceof Element) {
      updateSidebarHover(origin, true);
    } else {
      hideSidebarHover();
    }
  };
  return /* @__PURE__ */ jsxRuntimeExports.jsxs(
    "div",
    {
      className: hasDesktopTitleBar ? "apple-liquid-app ds-windows-app-frame flex h-full min-h-0 flex-col bg-ds-main" : "apple-liquid-app flex h-full min-h-0 flex-col bg-transparent",
      onPointerMove: handleLiquidPointerMove,
      onPointerOut: handleLiquidPointerOut,
      onScrollCapture: handleLiquidScroll,
      children: [
        hasDesktopTitleBar ? /* @__PURE__ */ jsxRuntimeExports.jsx(WindowsTitleBar, { platform }) : null,
        /* @__PURE__ */ jsxRuntimeExports.jsx("div", { className: "flex min-h-0 flex-1 flex-col", children: /* @__PURE__ */ jsxRuntimeExports.jsx(reactExports.Suspense, { fallback: /* @__PURE__ */ jsxRuntimeExports.jsx(RouteFallback, {}), children: route === "settings" ? /* @__PURE__ */ jsxRuntimeExports.jsx(SettingsView, {}) : /* @__PURE__ */ jsxRuntimeExports.jsx(Workbench, {}) }) }),
        initialSetupOpen ? /* @__PURE__ */ jsxRuntimeExports.jsx(reactExports.Suspense, { fallback: null, children: /* @__PURE__ */ jsxRuntimeExports.jsx(InitialSetupDialog, {}) }) : null
      ]
    }
  );
}
const AppShell$1 = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  default: AppShell
}, Symbol.toStringTag, { value: "Module" }));
export {
  JUSCITE_KNOWLEDGE_READ_FILE_PATH as $,
  readLegacyAgentThreadId as A,
  BUILTIN_MODEL_PROVIDER_PRESETS as B,
  normalizeClawImAgentProfile as C,
  DEFAULT_SCHEDULE_MODEL as D,
  normalizeClawImConversation as E,
  normalizeClawImRemoteSession as F,
  normalizeClawImPlatformCredential as G,
  normalizeClawModel as H,
  normalizePathSegment as I,
  DEFAULT_WEIXIN_BRIDGE_RPC_URL as J,
  DEFAULT_UI_FONT_SCALE as K,
  normalizeKeyboardShortcuts as L,
  jusciteSettingsEnvelope as M,
  mergeJusciteRuntimeSettings as N,
  defaultJusciteRuntimeSettings as O,
  normalizeModelProviderSettings as P,
  inferEndpointFormatFromBaseUrl as Q,
  computeJusciteRuntimeCredentialPatch as R,
  mergeModelProviderSettings as S,
  applyJusciteRuntimePatch as T,
  getModelProviderSettings as U,
  SCHEDULE_MODEL_IDS as V,
  DEFAULT_SCHEDULE_REASONING_EFFORT as W,
  formatWorkspacePickerError as X,
  JUSCITE_KNOWLEDGE_RETRIEVE_PATH as Y,
  jusciteThreadTurnsPath as Z,
  JusciteRuntimeProvider as _,
  useChatStore as a,
  JUSCITE_KNOWLEDGE_EXTRACT_TEXT_PATH as a0,
  jusciteThreadTurnPath as a1,
  JUSCITE_KNOWLEDGE_TREE_PATH as a2,
  JUSCITE_KNOWLEDGE_SYNC_PATH as a3,
  JUSCITE_KNOWLEDGE_CREATE_FOLDER_PATH as a4,
  JUSCITE_KNOWLEDGE_DELETE_FILE_PATH as a5,
  JUSCITE_KNOWLEDGE_MOVE_PATH as a6,
  JUSCITE_KNOWLEDGE_CLASSIFY_PATH as a7,
  normalizeWorkspaceRoot as a8,
  JUSCITE_KNOWLEDGE_DIAGNOSTICS_PATH as a9,
  isInternalTemporaryWorkspace as aA,
  isInternalDeepSeekGuiWorkspace as aB,
  isClawWorkspacePath as aC,
  create as aD,
  DEFAULT_JUSCITE_MODEL as aE,
  inferModelProviderBrand as aF,
  parseClawUserPromptForDisplay as aG,
  isNoProjectWorkspaceRoot as aH,
  NO_PROJECT_WORKSPACE_ROOT as aI,
  browserStorage as aJ,
  useKeyboardShortcutSettings as aK,
  isKnowledgeThread as aL,
  hasPendingRuntimeWork as aM,
  isClawThread as aN,
  isLegalResearchThread as aO,
  findKeyboardShortcutCommand as aP,
  AppShell$1 as aQ,
  JUSCITE_KNOWLEDGE_AGENT_SOURCES_PATH as aa,
  JUSCITE_KNOWLEDGE_SEARCH_PATH as ab,
  DEFAULT_WRITE_INLINE_LONG_COMPLETION_MAX_TOKENS as ac,
  DEFAULT_WRITE_INLINE_COMPLETION_MAX_TOKENS as ad,
  DEFAULT_WRITE_INLINE_LONG_COMPLETION_MIN_ACCEPT_SCORE as ae,
  DEFAULT_WRITE_INLINE_COMPLETION_MIN_ACCEPT_SCORE as af,
  DEFAULT_WRITE_INLINE_LONG_COMPLETION_DEBOUNCE_MS as ag,
  DEFAULT_WRITE_INLINE_COMPLETION_DEBOUNCE_MS as ah,
  DEFAULT_WRITE_INLINE_COMPLETION_MODEL as ai,
  DEFAULT_WRITE_WORKSPACE_ROOT as aj,
  getActiveAgentApiKey as ak,
  DEFAULT_WRITE_INLINE_COMPLETION_BASE_URL as al,
  resolveModelProviderBaseUrl as am,
  describeRuntimeError as an,
  defaultModelProviderSettings as ao,
  DEFAULT_JUSCITE_DATA_DIR as ap,
  isJusciteRuntimeInsecure as aq,
  CLAW_MODEL_IDS as ar,
  resolveKeyboardShortcutBindings as as,
  KEYBOARD_SHORTCUT_COMMANDS as at,
  keyboardEventToShortcut as au,
  findKeyboardShortcutConflict as av,
  applyUiFontScale as aw,
  emitRendererSettingsChanged as ax,
  workspaceLabelFromPath as ay,
  workspaceRootIdentityKey as az,
  removeBrowserStorageItem as b,
  normalizeBoolean as c,
  compactStrings as d,
  normalizeRunMode as e,
  normalizeStatus as f,
  getProvider as g,
  normalizeAtTime as h,
  normalizeTimeOfDay as i,
  normalizeScheduleKind as j,
  normalizeScheduleReasoningEffort as k,
  DEFAULT_SCHEDULE_INTERNAL_PORT as l,
  getJusciteRuntimeSettings as m,
  normalizePositiveInteger as n,
  DEFAULT_MODEL_PROVIDER_ID as o,
  getModelProviderProfile as p,
  getBuiltinModelProviderPreset as q,
  readBrowserStorageItem as r,
  rendererRuntimeClient as s,
  jusciteSettingsPatch as t,
  useTranslation as u,
  applyTheme as v,
  writeBrowserStorageItem as w,
  isJusciteModelAuthConfigured as x,
  DEFAULT_CLAW_MODEL as y,
  normalizeImProvider as z
};
