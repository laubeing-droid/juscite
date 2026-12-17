window.__ModuleLoader__.load({id:"@juscite/dsh-docs/client",factory:(require)=>{var module={exports:{}},exports=module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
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

// <define:import.meta.env>
var init_define_import_meta_env = __esm({
  "<define:import.meta.env>"() {
  }
});

// plugins/dsh-engine/docs/client/vendor/dompurify/purify.es.mjs
function _OverloadYield(e, d) {
  this.v = e, this.k = d;
}
function _arrayLikeToArray(r, a) {
  (null == a || a > r.length) && (a = r.length);
  for (var e = 0, n = Array(a); e < a; e++) n[e] = r[e];
  return n;
}
function _iterableToArrayLimit(r, t) {
  var e = null == r ? null : "undefined" != typeof Symbol && r[Symbol.iterator] || r["@@iterator"];
  if (Array.isArray(r) && (null == e || e === ("undefined" != typeof Symbol && [][Symbol.iterator]) || e === []["@@iterator"])) return r;
  if (null != e) {
    var l, n, i, a, u = [], o = true, f = false;
    try {
      if (i = (e = e.call(r)).next, 0 === t) {
        if (Object(e) !== e) return;
        o = false;
      } else for (; !(o = (l = i.call(e)).done) && (u.push(l.value), u.length !== t); o = true) ;
    } catch (r2) {
      f = true, n = r2;
    } finally {
      try {
        if (!o && null != e.return && (a = e.return(), Object(a) !== a)) return;
      } finally {
        if (f) throw n;
      }
    }
    return u;
  }
}
function _nonIterableRest() {
  throw new TypeError("Invalid attempt to destructure non-iterable instance.\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method.");
}
function _slicedToArray(r, e) {
  return _iterableToArrayLimit(r, e) || _unsupportedIterableToArray(r, e) || _nonIterableRest();
}
function _unsupportedIterableToArray(r, a) {
  if (r) {
    if ("string" == typeof r) return _arrayLikeToArray(r, a);
    var t = {}.toString.call(r).slice(8, -1);
    return "Object" === t && r.constructor && (t = r.constructor.name), "Map" === t || "Set" === t ? Array.from(r) : "Arguments" === t || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(t) ? _arrayLikeToArray(r, a) : void 0;
  }
}
function AsyncGenerator(e) {
  var t, n;
  function resume(t2, n2) {
    try {
      var r = e[t2](n2), o = r.value, u = o instanceof _OverloadYield;
      Promise.resolve(u ? o.v : o).then(function(n3) {
        if (u) {
          var i = "return" === t2 && o.k ? t2 : "next";
          if (!o.k || n3.done) return resume(i, n3);
          n3 = e[i](n3).value;
        }
        settle(!!r.done, n3);
      }, function(e2) {
        resume("throw", e2);
      });
    } catch (e2) {
      settle(2, e2);
    }
  }
  function settle(e2, r) {
    2 === e2 ? t.reject(r) : t.resolve({
      value: r,
      done: e2
    }), (t = t.next) ? resume(t.key, t.arg) : n = null;
  }
  this._invoke = function(e2, r) {
    return new Promise(function(o, u) {
      var i = {
        key: e2,
        arg: r,
        resolve: o,
        reject: u,
        next: null
      };
      n ? n = n.next = i : (t = n = i, resume(e2, r));
    });
  }, "function" != typeof e.return && (this.return = void 0);
}
function unapply(func) {
  return function(thisArg) {
    for (var _len3 = arguments.length, args = new Array(_len3 > 1 ? _len3 - 1 : 0), _key3 = 1; _key3 < _len3; _key3++) args[_key3 - 1] = arguments[_key3];
    return apply(func, thisArg, args);
  };
}
function unconstruct(Func) {
  return function() {
    for (var _len4 = arguments.length, args = new Array(_len4), _key4 = 0; _key4 < _len4; _key4++) args[_key4] = arguments[_key4];
    return construct(Func, args);
  };
}
function addToSet(set, array) {
  let transformCaseFunc = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : stringToLowerCase;
  if (setPrototypeOf) setPrototypeOf(set, null);
  if (!arrayIsArray(array)) return set;
  let l = array.length;
  while (l--) {
    let element = array[l];
    if (typeof element === "string") {
      const lcElement = transformCaseFunc(element);
      if (lcElement !== element) {
        if (!isFrozen(array)) array[l] = lcElement;
        element = lcElement;
      }
    }
    set[element] = true;
  }
  return set;
}
function cleanArray(array) {
  for (let index = 0; index < array.length; index++) if (!objectHasOwnProperty(array, index)) array[index] = null;
  return array;
}
function clone(object) {
  const newObject = create(null);
  for (const _ref2 of entries(object)) {
    var _ref3 = _slicedToArray(_ref2, 2);
    const property = _ref3[0];
    const value = _ref3[1];
    if (objectHasOwnProperty(object, property)) {
      if (arrayIsArray(value)) newObject[property] = cleanArray(value);
      else if (value && typeof value === "object" && value.constructor === Object) newObject[property] = clone(value);
      else newObject[property] = value;
    }
  }
  return newObject;
}
function cloneSet(set) {
  const newSet = create(null);
  const keys = objectKeys(set);
  let l = keys.length;
  while (l--) newSet[keys[l]] = set[keys[l]];
  return newSet;
}
function stringifyValue(value) {
  switch (typeof value) {
    case "string":
      return value;
    case "number":
      return numberToString(value);
    case "boolean":
      return booleanToString(value);
    case "bigint":
      return bigintToString ? bigintToString(value) : "0";
    case "symbol":
      return symbolToString ? symbolToString(value) : "Symbol()";
    case "undefined":
      return objectToString(value);
    case "function":
    case "object": {
      if (value === null) return objectToString(value);
      const valueAsRecord = value;
      const valueToString = lookupGetter(valueAsRecord, "toString");
      if (typeof valueToString === "function") {
        const stringified = valueToString(valueAsRecord);
        return typeof stringified === "string" ? stringified : objectToString(stringified);
      }
      return objectToString(value);
    }
    default:
      return objectToString(value);
  }
}
function lookupGetter(object, prop) {
  while (object !== null) {
    const desc = getOwnPropertyDescriptor(object, prop);
    if (desc) {
      if (desc.get) return unapply(desc.get);
      if (typeof desc.value === "function") return unapply(desc.value);
    }
    object = getPrototypeOf(object);
  }
  function fallbackValue() {
    return null;
  }
  return fallbackValue;
}
function lookupAccessor(object, prop) {
  while (object !== null) {
    const desc = getOwnPropertyDescriptor(object, prop);
    if (desc) return desc.get ? unapply(desc.get) : null;
    object = getPrototypeOf(object);
  }
  return null;
}
function isRegex(value) {
  if (!value) return false;
  try {
    regExpTest(value, "");
    return true;
  } catch (_unused) {
    return false;
  }
}
function createDOMPurify() {
  let window2 = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : getGlobal();
  const DOMPurify = (root) => createDOMPurify(root);
  DOMPurify.version = "3.5.1";
  DOMPurify.removed = [];
  if (!window2 || !window2.document || window2.document.nodeType !== NODE_TYPE.document || !window2.Element) {
    DOMPurify.isSupported = false;
    return DOMPurify;
  }
  let document2 = window2.document;
  const originalDocument = document2;
  const currentScript = originalDocument.currentScript;
  const HTMLTemplateElement = window2.HTMLTemplateElement, Node = window2.Node, Element = window2.Element, NodeFilter = window2.NodeFilter, DOMParser = window2.DOMParser, MutationObserver = window2.MutationObserver, trustedTypes = window2.trustedTypes;
  const ElementPrototype = Element.prototype;
  const remove = lookupGetter(ElementPrototype, "remove");
  const removeChild = lookupGetter(ElementPrototype, "removeChild");
  const removeAttributeNode = lookupGetter(ElementPrototype, "removeAttributeNode");
  const getNextSibling = lookupGetter(ElementPrototype, "nextSibling");
  const getChildNodes = lookupGetter(ElementPrototype, "childNodes");
  const getParentNode = lookupGetter(ElementPrototype, "parentNode");
  const getShadowRoot = lookupGetter(ElementPrototype, "shadowRoot");
  const getAttributes = lookupGetter(ElementPrototype, "attributes");
  const getNodeType = Node && Node.prototype ? lookupGetter(Node.prototype, "nodeType") : null;
  const getNodeName = Node && Node.prototype ? lookupGetter(Node.prototype, "nodeName") : null;
  const getOwnerDocument = Node && Node.prototype ? lookupGetter(Node.prototype, "ownerDocument") : null;
  const _readNodeType = function _readNodeType2(node) {
    return getNodeType ? getNodeType(node) : node.nodeType;
  };
  const _readNodeName = function _readNodeName2(node) {
    return getNodeName ? getNodeName(node) : node.nodeName;
  };
  const getNamespaceURI = lookupAccessor(ElementPrototype, "namespaceURI");
  const _readNamespaceURI = function _readNamespaceURI2(element) {
    return getNamespaceURI ? getNamespaceURI(element) : element.namespaceURI;
  };
  const _readAttributes = function _readAttributes2(node) {
    return _readNodeType(node) === NODE_TYPE.element ? getAttributes(node) : null;
  };
  if (typeof HTMLTemplateElement === "function") {
    const template = document2.createElement("template");
    if (template.content && template.content.ownerDocument) document2 = template.content.ownerDocument;
  }
  let trustedTypesPolicy;
  let emptyHTML = "";
  let defaultTrustedTypesPolicy;
  let defaultTrustedTypesPolicyResolved = false;
  let IN_TRUSTED_TYPES_POLICY = 0;
  const _assertNotInTrustedTypesPolicy = function _assertNotInTrustedTypesPolicy2() {
    if (IN_TRUSTED_TYPES_POLICY > 0) throw typeErrorCreate('A configured TRUSTED_TYPES_POLICY callback (createHTML or createScriptURL) must not call DOMPurify.sanitize, as that causes infinite recursion. Do not pass a policy whose callbacks wrap DOMPurify as TRUSTED_TYPES_POLICY; see the "DOMPurify and Trusted Types" section of the README.');
  };
  const _createTrustedHTML = function _createTrustedHTML2(html2) {
    _assertNotInTrustedTypesPolicy();
    IN_TRUSTED_TYPES_POLICY++;
    try {
      return trustedTypesPolicy.createHTML(html2);
    } finally {
      IN_TRUSTED_TYPES_POLICY--;
    }
  };
  const _signOutput = function _signOutput2(html2) {
    return trustedTypesPolicy && RETURN_TRUSTED_TYPE ? _createTrustedHTML(html2) : html2;
  };
  const _createTrustedScriptURL = function _createTrustedScriptURL2(scriptUrl) {
    _assertNotInTrustedTypesPolicy();
    IN_TRUSTED_TYPES_POLICY++;
    try {
      return trustedTypesPolicy.createScriptURL(scriptUrl);
    } finally {
      IN_TRUSTED_TYPES_POLICY--;
    }
  };
  const _getDefaultTrustedTypesPolicy = function _getDefaultTrustedTypesPolicy2() {
    if (!defaultTrustedTypesPolicyResolved) {
      defaultTrustedTypesPolicy = _createTrustedTypesPolicy(trustedTypes, currentScript);
      defaultTrustedTypesPolicyResolved = true;
    }
    return defaultTrustedTypesPolicy;
  };
  const _document = document2, implementation = _document.implementation, createNodeIterator = _document.createNodeIterator, createDocumentFragment = _document.createDocumentFragment, getElementsByTagName = _document.getElementsByTagName;
  const importNode = originalDocument.importNode;
  let hooks = _createHooksMap();
  DOMPurify.isSupported = typeof entries === "function" && typeof getParentNode === "function" && implementation && implementation.createHTMLDocument !== void 0;
  const MUSTACHE_EXPR$1 = MUSTACHE_EXPR, ERB_EXPR$1 = ERB_EXPR, TMPLIT_EXPR$1 = TMPLIT_EXPR, DATA_ATTR$1 = DATA_ATTR, ARIA_ATTR$1 = ARIA_ATTR, IS_SCRIPT_OR_DATA$1 = IS_SCRIPT_OR_DATA, ATTR_WHITESPACE$1 = ATTR_WHITESPACE, CUSTOM_ELEMENT$1 = CUSTOM_ELEMENT;
  let IS_ALLOWED_URI$1 = IS_ALLOWED_URI;
  let ALLOWED_TAGS2 = null;
  const DEFAULT_ALLOWED_TAGS = addToSet({}, [
    ...html$1,
    ...svg$1,
    ...svgFilters,
    ...mathMl$1,
    ...text
  ]);
  let ALLOWED_ATTR = null;
  const DEFAULT_ALLOWED_ATTR = addToSet({}, [
    ...html,
    ...svg,
    ...mathMl,
    ...xml
  ]);
  let CUSTOM_ELEMENT_HANDLING = null;
  let FORBID_TAGS = null;
  let FORBID_ATTR = null;
  const EXTRA_ELEMENT_HANDLING = Object.seal(create(null, {
    tagCheck: {
      writable: true,
      configurable: false,
      enumerable: true,
      value: null
    },
    attributeCheck: {
      writable: true,
      configurable: false,
      enumerable: true,
      value: null
    }
  }));
  let ALLOW_ARIA_ATTR = true;
  let ALLOW_DATA_ATTR = true;
  let ALLOW_UNKNOWN_PROTOCOLS = false;
  let ALLOW_SELF_CLOSE_IN_ATTR = true;
  let SAFE_FOR_TEMPLATES = false;
  let SAFE_FOR_XML = true;
  let WHOLE_DOCUMENT = false;
  let SET_CONFIG = false;
  let SET_CONFIG_ALLOWED_TAGS = null;
  let SET_CONFIG_ALLOWED_ATTR = null;
  let FORCE_BODY = false;
  let RETURN_DOM = false;
  let RETURN_DOM_FRAGMENT = false;
  let RETURN_TRUSTED_TYPE = false;
  let SANITIZE_DOM = true;
  let SANITIZE_NAMED_PROPS = false;
  const SANITIZE_NAMED_PROPS_PREFIX = "user-content-";
  let KEEP_CONTENT = true;
  let IN_PLACE = false;
  let IN_PLACE_VISITED = null;
  let IN_PLACE_RETURNS = null;
  let USE_PROFILES = false;
  let FORBID_CONTENTS = null;
  const DEFAULT_FORBID_CONTENTS = addToSet({}, [
    "annotation-xml",
    "audio",
    "colgroup",
    "desc",
    "foreignobject",
    "head",
    "iframe",
    "math",
    "mi",
    "mn",
    "mo",
    "ms",
    "mtext",
    "noembed",
    "noframes",
    "noscript",
    "plaintext",
    "script",
    "selectedcontent",
    "style",
    "svg",
    "template",
    "thead",
    "title",
    "video",
    "xmp"
  ]);
  let DATA_URI_TAGS = null;
  const DEFAULT_DATA_URI_TAGS = addToSet({}, [
    "audio",
    "video",
    "img",
    "source",
    "image",
    "track"
  ]);
  let URI_SAFE_ATTRIBUTES = null;
  const DEFAULT_URI_SAFE_ATTRIBUTES = addToSet({}, [
    "alt",
    "class",
    "for",
    "id",
    "label",
    "name",
    "pattern",
    "placeholder",
    "role",
    "summary",
    "title",
    "value",
    "style",
    "xmlns"
  ]);
  const MATHML_NAMESPACE = "http://www.w3.org/1998/Math/MathML";
  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
  let NAMESPACE = HTML_NAMESPACE;
  let IS_EMPTY_INPUT = false;
  let ALLOWED_NAMESPACES = null;
  const DEFAULT_ALLOWED_NAMESPACES = addToSet({}, [
    MATHML_NAMESPACE,
    SVG_NAMESPACE,
    HTML_NAMESPACE
  ], stringToString);
  const DEFAULT_MATHML_TEXT_INTEGRATION_POINTS = freeze(addToSet({}, [
    "mi",
    "mo",
    "mn",
    "ms",
    "mtext"
  ]));
  let MATHML_TEXT_INTEGRATION_POINTS = null;
  const DEFAULT_HTML_INTEGRATION_POINTS = freeze(addToSet({}, ["annotation-xml"]));
  let HTML_INTEGRATION_POINTS = null;
  const DEFAULT_CUSTOM_ELEMENT_HANDLING = freeze(create(null));
  const COMMON_SVG_AND_HTML_ELEMENTS = addToSet({}, [
    "title",
    "style",
    "font",
    "a",
    "script"
  ]);
  let PARSER_MEDIA_TYPE = null;
  const SUPPORTED_PARSER_MEDIA_TYPES = ["application/xhtml+xml", "text/html"];
  const DEFAULT_PARSER_MEDIA_TYPE = "text/html";
  let transformCaseFunc = null;
  let CONFIG = null;
  let ACTIVE_CONFIG = null;
  const formElement = document2.createElement("form");
  const isRegexOrFunction = function isRegexOrFunction2(testValue) {
    return testValue instanceof RegExp || testValue instanceof Function;
  };
  const _parseConfig = function _parseConfig2() {
    let cfg = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
    if (!cfg || typeof cfg !== "object") cfg = {};
    cfg = clone(cfg);
    PARSER_MEDIA_TYPE = SUPPORTED_PARSER_MEDIA_TYPES.indexOf(cfg.PARSER_MEDIA_TYPE) === -1 ? DEFAULT_PARSER_MEDIA_TYPE : cfg.PARSER_MEDIA_TYPE;
    transformCaseFunc = PARSER_MEDIA_TYPE === "application/xhtml+xml" ? stringToString : stringToLowerCase;
    ALLOWED_TAGS2 = _resolveSetOption(cfg, "ALLOWED_TAGS", DEFAULT_ALLOWED_TAGS, { transform: transformCaseFunc });
    ALLOWED_ATTR = _resolveSetOption(cfg, "ALLOWED_ATTR", DEFAULT_ALLOWED_ATTR, { transform: transformCaseFunc });
    ALLOWED_NAMESPACES = _resolveSetOption(cfg, "ALLOWED_NAMESPACES", DEFAULT_ALLOWED_NAMESPACES, { transform: stringToString });
    URI_SAFE_ATTRIBUTES = _resolveSetOption(cfg, "ADD_URI_SAFE_ATTR", DEFAULT_URI_SAFE_ATTRIBUTES, {
      transform: transformCaseFunc,
      base: DEFAULT_URI_SAFE_ATTRIBUTES
    });
    DATA_URI_TAGS = _resolveSetOption(cfg, "ADD_DATA_URI_TAGS", DEFAULT_DATA_URI_TAGS, {
      transform: transformCaseFunc,
      base: DEFAULT_DATA_URI_TAGS
    });
    FORBID_CONTENTS = _resolveSetOption(cfg, "FORBID_CONTENTS", DEFAULT_FORBID_CONTENTS, { transform: transformCaseFunc });
    FORBID_TAGS = _resolveSetOption(cfg, "FORBID_TAGS", create(null), { transform: transformCaseFunc });
    FORBID_ATTR = _resolveSetOption(cfg, "FORBID_ATTR", create(null), { transform: transformCaseFunc });
    USE_PROFILES = objectHasOwnProperty(cfg, "USE_PROFILES") ? cfg.USE_PROFILES && typeof cfg.USE_PROFILES === "object" ? clone(cfg.USE_PROFILES) : cfg.USE_PROFILES : false;
    ALLOW_ARIA_ATTR = cfg.ALLOW_ARIA_ATTR !== false;
    ALLOW_DATA_ATTR = cfg.ALLOW_DATA_ATTR !== false;
    ALLOW_UNKNOWN_PROTOCOLS = cfg.ALLOW_UNKNOWN_PROTOCOLS || false;
    ALLOW_SELF_CLOSE_IN_ATTR = cfg.ALLOW_SELF_CLOSE_IN_ATTR !== false;
    SAFE_FOR_TEMPLATES = cfg.SAFE_FOR_TEMPLATES || false;
    SAFE_FOR_XML = cfg.SAFE_FOR_XML !== false;
    WHOLE_DOCUMENT = cfg.WHOLE_DOCUMENT || false;
    RETURN_DOM = cfg.RETURN_DOM || false;
    RETURN_DOM_FRAGMENT = cfg.RETURN_DOM_FRAGMENT || false;
    RETURN_TRUSTED_TYPE = cfg.RETURN_TRUSTED_TYPE || false;
    FORCE_BODY = cfg.FORCE_BODY || false;
    SANITIZE_DOM = cfg.SANITIZE_DOM !== false;
    SANITIZE_NAMED_PROPS = cfg.SANITIZE_NAMED_PROPS || false;
    KEEP_CONTENT = cfg.KEEP_CONTENT !== false;
    IN_PLACE = cfg.IN_PLACE || false;
    IS_ALLOWED_URI$1 = isRegex(cfg.ALLOWED_URI_REGEXP) ? cfg.ALLOWED_URI_REGEXP : IS_ALLOWED_URI;
    NAMESPACE = typeof cfg.NAMESPACE === "string" ? cfg.NAMESPACE : HTML_NAMESPACE;
    MATHML_TEXT_INTEGRATION_POINTS = _resolveObjectOption(cfg, "MATHML_TEXT_INTEGRATION_POINTS", DEFAULT_MATHML_TEXT_INTEGRATION_POINTS);
    HTML_INTEGRATION_POINTS = _resolveObjectOption(cfg, "HTML_INTEGRATION_POINTS", DEFAULT_HTML_INTEGRATION_POINTS);
    const customElementHandling = _resolveObjectOption(cfg, "CUSTOM_ELEMENT_HANDLING", DEFAULT_CUSTOM_ELEMENT_HANDLING);
    CUSTOM_ELEMENT_HANDLING = create(null);
    if (objectHasOwnProperty(customElementHandling, "tagNameCheck") && isRegexOrFunction(customElementHandling.tagNameCheck)) CUSTOM_ELEMENT_HANDLING.tagNameCheck = customElementHandling.tagNameCheck;
    if (objectHasOwnProperty(customElementHandling, "attributeNameCheck") && isRegexOrFunction(customElementHandling.attributeNameCheck)) CUSTOM_ELEMENT_HANDLING.attributeNameCheck = customElementHandling.attributeNameCheck;
    if (objectHasOwnProperty(customElementHandling, "allowCustomizedBuiltInElements") && typeof customElementHandling.allowCustomizedBuiltInElements === "boolean") CUSTOM_ELEMENT_HANDLING.allowCustomizedBuiltInElements = customElementHandling.allowCustomizedBuiltInElements;
    seal(CUSTOM_ELEMENT_HANDLING);
    if (SAFE_FOR_TEMPLATES) ALLOW_DATA_ATTR = false;
    if (RETURN_DOM_FRAGMENT) RETURN_DOM = true;
    if (USE_PROFILES) {
      if ((objectHasOwnProperty(cfg, "ALLOWED_TAGS") || objectHasOwnProperty(cfg, "ALLOWED_ATTR")) && typeof console !== "undefined" && typeof console.warn === "function") console.warn("DOMPurify: USE_PROFILES overrides ALLOWED_TAGS and ALLOWED_ATTR. Do not use these options together.");
      ALLOWED_TAGS2 = addToSet({}, text);
      ALLOWED_ATTR = create(null);
      if (USE_PROFILES.html === true) {
        addToSet(ALLOWED_TAGS2, html$1);
        addToSet(ALLOWED_ATTR, html);
      }
      if (USE_PROFILES.svg === true) {
        addToSet(ALLOWED_TAGS2, svg$1);
        addToSet(ALLOWED_ATTR, svg);
        addToSet(ALLOWED_ATTR, xml);
      }
      if (USE_PROFILES.svgFilters === true) {
        addToSet(ALLOWED_TAGS2, svgFilters);
        addToSet(ALLOWED_ATTR, svg);
        addToSet(ALLOWED_ATTR, xml);
      }
      if (USE_PROFILES.mathMl === true) {
        addToSet(ALLOWED_TAGS2, mathMl$1);
        addToSet(ALLOWED_ATTR, mathMl);
        addToSet(ALLOWED_ATTR, xml);
      }
    }
    EXTRA_ELEMENT_HANDLING.tagCheck = null;
    EXTRA_ELEMENT_HANDLING.attributeCheck = null;
    if (objectHasOwnProperty(cfg, "ADD_TAGS")) {
      if (typeof cfg.ADD_TAGS === "function") EXTRA_ELEMENT_HANDLING.tagCheck = cfg.ADD_TAGS;
      else if (arrayIsArray(cfg.ADD_TAGS)) {
        if (ALLOWED_TAGS2 === DEFAULT_ALLOWED_TAGS) ALLOWED_TAGS2 = cloneSet(ALLOWED_TAGS2);
        addToSet(ALLOWED_TAGS2, cfg.ADD_TAGS, transformCaseFunc);
      }
    }
    if (objectHasOwnProperty(cfg, "ADD_ATTR")) {
      if (typeof cfg.ADD_ATTR === "function") EXTRA_ELEMENT_HANDLING.attributeCheck = cfg.ADD_ATTR;
      else if (arrayIsArray(cfg.ADD_ATTR)) {
        if (ALLOWED_ATTR === DEFAULT_ALLOWED_ATTR) ALLOWED_ATTR = cloneSet(ALLOWED_ATTR);
        addToSet(ALLOWED_ATTR, cfg.ADD_ATTR, transformCaseFunc);
      }
    }
    if (objectHasOwnProperty(cfg, "ADD_FORBID_CONTENTS") && arrayIsArray(cfg.ADD_FORBID_CONTENTS)) {
      if (FORBID_CONTENTS === DEFAULT_FORBID_CONTENTS) FORBID_CONTENTS = cloneSet(FORBID_CONTENTS);
      addToSet(FORBID_CONTENTS, cfg.ADD_FORBID_CONTENTS, transformCaseFunc);
    }
    if (KEEP_CONTENT) ALLOWED_TAGS2["#text"] = true;
    if (WHOLE_DOCUMENT) addToSet(ALLOWED_TAGS2, [
      "html",
      "head",
      "body"
    ]);
    if (ALLOWED_TAGS2.table) {
      ALLOWED_TAGS2.tbody = true;
      delete FORBID_TAGS.tbody;
    }
    if (cfg.TRUSTED_TYPES_POLICY) {
      if (typeof cfg.TRUSTED_TYPES_POLICY.createHTML !== "function") throw typeErrorCreate('TRUSTED_TYPES_POLICY configuration option must provide a "createHTML" hook.');
      if (typeof cfg.TRUSTED_TYPES_POLICY.createScriptURL !== "function") throw typeErrorCreate('TRUSTED_TYPES_POLICY configuration option must provide a "createScriptURL" hook.');
      const previousTrustedTypesPolicy = trustedTypesPolicy;
      trustedTypesPolicy = cfg.TRUSTED_TYPES_POLICY;
      try {
        emptyHTML = _createTrustedHTML("");
      } catch (error) {
        trustedTypesPolicy = previousTrustedTypesPolicy;
        throw error;
      }
    } else if (cfg.TRUSTED_TYPES_POLICY === null) {
      trustedTypesPolicy = void 0;
      emptyHTML = "";
    } else {
      if (trustedTypesPolicy === void 0) trustedTypesPolicy = _getDefaultTrustedTypesPolicy();
      if (trustedTypesPolicy && typeof emptyHTML === "string") emptyHTML = _createTrustedHTML("");
    }
    CONFIG = freeze(cfg);
  };
  const ALL_SVG_TAGS = addToSet({}, [
    ...svg$1,
    ...svgFilters,
    ...svgDisallowed
  ]);
  const ALL_MATHML_TAGS = addToSet({}, [...mathMl$1, ...mathMlDisallowed]);
  const _checkSvgNamespace = function _checkSvgNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === HTML_NAMESPACE) return tagName === "svg";
    if (parentNamespace === MATHML_NAMESPACE) return tagName === "svg" && (parentTagName === "annotation-xml" || MATHML_TEXT_INTEGRATION_POINTS[parentTagName]);
    return Boolean(ALL_SVG_TAGS[tagName]);
  };
  const _checkMathMlNamespace = function _checkMathMlNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === HTML_NAMESPACE) return tagName === "math";
    if (parentNamespace === SVG_NAMESPACE) return tagName === "math" && HTML_INTEGRATION_POINTS[parentTagName];
    return Boolean(ALL_MATHML_TAGS[tagName]);
  };
  const _checkHtmlNamespace = function _checkHtmlNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === SVG_NAMESPACE && !HTML_INTEGRATION_POINTS[parentTagName]) return false;
    if (parentNamespace === MATHML_NAMESPACE && !MATHML_TEXT_INTEGRATION_POINTS[parentTagName]) return false;
    return !ALL_MATHML_TAGS[tagName] && (COMMON_SVG_AND_HTML_ELEMENTS[tagName] || !ALL_SVG_TAGS[tagName]);
  };
  const _checkValidNamespace = function _checkValidNamespace2(element) {
    const elementNamespace = _readNamespaceURI(element);
    const tagName = stringToLowerCase(_readNodeName(element));
    const parentNode = getParentNode(element);
    let parentNamespace = NAMESPACE;
    let parentTagName = "template";
    if (parentNode && _readNodeType(parentNode) === NODE_TYPE.element) {
      parentNamespace = _readNamespaceURI(parentNode);
      parentTagName = stringToLowerCase(_readNodeName(parentNode));
    }
    if (!ALLOWED_NAMESPACES[elementNamespace]) return false;
    if (elementNamespace === SVG_NAMESPACE) return _checkSvgNamespace(tagName, parentNamespace, parentTagName);
    if (elementNamespace === MATHML_NAMESPACE) return _checkMathMlNamespace(tagName, parentNamespace, parentTagName);
    if (elementNamespace === HTML_NAMESPACE) return _checkHtmlNamespace(tagName, parentNamespace, parentTagName);
    return PARSER_MEDIA_TYPE === "application/xhtml+xml";
  };
  const _forceRemove = function _forceRemove2(node) {
    arrayPush(DOMPurify.removed, { element: node });
    _unmarkVisited(node);
    try {
      getParentNode(node).removeChild(node);
    } catch (_) {
      remove(node);
      if (!getParentNode(node)) throw typeErrorCreate("a node selected for removal could not be detached from its tree and cannot be safely returned; refusing to sanitize in place");
    }
  };
  const _stripAttributeNode = function _stripAttributeNode2(element, attribute, name) {
    try {
      removeAttributeNode(element, attribute);
    } catch (_) {
      try {
        element.removeAttribute(name);
      } catch (_2) {
      }
    }
  };
  const _neutralizeRoot = function _neutralizeRoot2(root) {
    _neutralizeSubtree(root);
    const childNodes = getChildNodes(root);
    if (childNodes) arrayForEach(arraySlice(childNodes), (child) => {
      try {
        removeChild(root, child);
      } catch (_) {
      }
    });
    if (_readNodeType(root) === NODE_TYPE.element) _stripAttributes(root, false);
  };
  const _removeAttribute = function _removeAttribute2(name, element, attr) {
    if (!attr) try {
      attr = element.getAttributeNode(name);
    } catch (_) {
      attr = null;
    }
    arrayPush(DOMPurify.removed, {
      attribute: attr || null,
      from: element
    });
    if (attr) _stripAttributeNode(element, attr, name);
    else try {
      element.removeAttribute(name);
    } catch (_) {
    }
    if (name === "is") {
      if (RETURN_DOM || RETURN_DOM_FRAGMENT) try {
        _forceRemove(element);
      } catch (_) {
      }
      else try {
        element.setAttribute(name, "");
      } catch (_) {
      }
    }
  };
  const _stripAttributes = function _stripAttributes2(element, keepAllowed) {
    const attributes = getAttributes(element);
    if (!attributes) return;
    for (let i = attributes.length - 1; i >= 0; --i) {
      const attribute = attributes[i];
      const name = attribute && attribute.name;
      if (typeof name === "string" && !(keepAllowed && ALLOWED_ATTR[transformCaseFunc(name)])) _stripAttributeNode(element, attribute, name);
    }
  };
  const _walkTree = function _walkTree2(root, visit) {
    let intoShadow = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : false;
    const stack = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (visit(node) === false) continue;
      if (intoShadow && _readNodeType(node) === NODE_TYPE.element) {
        const shadowRoot = getShadowRoot(node);
        if (_isDocumentFragment(shadowRoot)) stack.push(shadowRoot);
      }
      const childNodes = getChildNodes(node);
      if (childNodes) for (let i = childNodes.length - 1; i >= 0; --i) stack.push(childNodes[i]);
    }
  };
  const _neutralizeSubtree = function _neutralizeSubtree2(root) {
    _walkTree(root, (node) => {
      if (_readNodeType(node) === NODE_TYPE.element) _stripAttributes(node, true);
    });
  };
  const _collectLiveNodes = function _collectLiveNodes2(root) {
    const nodes = [];
    _walkTree(root, (node) => {
      nodes.push(node);
    }, true);
    return nodes;
  };
  const _observeMirrorTargets = function _observeMirrorTargets2(before) {
    let observer = null;
    if (!MutationObserver) return observer;
    arrayForEach(before, (node) => {
      if (_readNodeType(node) === NODE_TYPE.element && transformCaseFunc(_readNodeName(node)) === "selectedcontent") {
        observer = observer || new MutationObserver(() => void 0);
        observer.observe(node, { childList: true });
      }
    });
    return observer;
  };
  const _neutralizeMirrorCopies = function _neutralizeMirrorCopies2(observer) {
    arrayForEach(observer.takeRecords(), (record) => {
      arrayForEach(record.addedNodes, _neutralizeSubtree);
      arrayForEach(record.removedNodes, _neutralizeSubtree);
    });
    observer.disconnect();
  };
  const _neutralizeEscapedElements = function _neutralizeEscapedElements2(root, before) {
    const reachable = setCreate();
    arrayForEach(_collectLiveNodes(root), (node) => {
      if (_readNodeType(node) === NODE_TYPE.element) setAdd(reachable, node);
    });
    arrayForEach(before, (node) => {
      if (_readNodeType(node) === NODE_TYPE.element && !setHas(reachable, node)) _stripAttributes(node, true);
    });
  };
  const _neutralizeDiscarded = function _neutralizeDiscarded2(root, before) {
    let rootRemoved = false;
    arrayForEach(DOMPurify.removed, (entry) => {
      if (entry.element) {
        rootRemoved = rootRemoved || entry.element === root;
        _neutralizeSubtree(entry.element);
      }
    });
    _neutralizeEscapedElements(root, before);
    return rootRemoved;
  };
  const _failClosed = function _failClosed2(root, before) {
    _neutralizeRoot(root);
    _neutralizeDiscarded(root, before);
  };
  const MAX_UNVISITED_ROUNDS = 8;
  const _sanitizeUnvisitedNodes = function _sanitizeUnvisitedNodes2(root, before) {
    const visited = IN_PLACE_VISITED;
    let original = null;
    const getOriginal = () => {
      if (!original) {
        original = setCreate();
        arrayForEach(before, (beforeNode) => {
          setAdd(original, beforeNode);
        });
      }
      return original;
    };
    for (let round = 0; ; round++) {
      const live = _collectLiveNodes(root);
      const containers = [root];
      let pending = false;
      arrayForEach(live, (node) => {
        if (_readNodeType(node) === NODE_TYPE.documentFragment) arrayPush(containers, node);
        else if (!pending && !setHas(visited, node)) pending = setHas(getOriginal(), node);
      });
      if (!pending) return;
      if (round >= MAX_UNVISITED_ROUNDS) throw typeErrorCreate("the tree kept changing during in-place sanitization; refusing to return it");
      arrayForEach(containers, (container, index) => {
        _sanitizeUnvisitedIn(container, index > 0, root, getOriginal());
      });
    }
  };
  const _sanitizeUnvisitedIn = function _sanitizeUnvisitedIn2(container, inShadow, root, original) {
    const iterator = _createNodeIterator(container);
    let node;
    while (node = iterator.nextNode()) {
      if (!setHas(original, node) || setHas(IN_PLACE_VISITED, node)) continue;
      if (inShadow) _executeHooks(hooks.uponSanitizeShadowNode, node, null);
      _sanitizeNode(node, root);
    }
  };
  const _markVisited = function _markVisited2(node) {
    if (!IN_PLACE_VISITED) return;
    setAdd(IN_PLACE_VISITED, node);
    const returns = mapGet(IN_PLACE_RETURNS, node);
    if (returns === void 0) return;
    if (returns >= MAX_UNVISITED_ROUNDS) throw typeErrorCreate("the tree kept changing during in-place sanitization; refusing to return it");
    mapSet(IN_PLACE_RETURNS, node, returns + 1);
  };
  const _unmarkVisited = function _unmarkVisited2(node) {
    if (!IN_PLACE_VISITED) return;
    setDelete(IN_PLACE_VISITED, node);
    if (mapGet(IN_PLACE_RETURNS, node) === void 0) mapSet(IN_PLACE_RETURNS, node, 0);
  };
  const _isPatchLinkageAttribute = function _isPatchLinkageAttribute2(lcName, lcTag) {
    if (!SAFE_FOR_XML) return false;
    if (lcName === "patchsrc") return true;
    return lcName === "for" && lcTag !== "label" && lcTag !== "output";
  };
  const _neutralizePatchLinkage = function _neutralizePatchLinkage2(root) {
    if (!SAFE_FOR_XML) return;
    _walkTree(root, (node) => {
      const nodeType = _readNodeType(node);
      if (nodeType === NODE_TYPE.processingInstruction || nodeType === NODE_TYPE.comment && regExpTest(COMMENT_MARKUP_PROBE, node.data)) {
        try {
          remove(node);
        } catch (_) {
        }
        return false;
      }
      if (nodeType === NODE_TYPE.element) {
        const element = node;
        const lcTag = transformCaseFunc(_readNodeName(node));
        try {
          if (element.hasAttribute && element.hasAttribute("patchsrc")) element.removeAttribute("patchsrc");
          if (element.hasAttribute && element.hasAttribute("for") && _isPatchLinkageAttribute("for", lcTag)) element.removeAttribute("for");
        } catch (_) {
        }
      }
      return true;
    });
  };
  const _initDocument = function _initDocument2(dirty) {
    let doc = null;
    let leadingWhitespace = null;
    if (FORCE_BODY) dirty = "<remove></remove>" + dirty;
    else {
      const matches = stringMatch(dirty, LEADING_WHITESPACE);
      leadingWhitespace = matches && matches[0];
    }
    if (PARSER_MEDIA_TYPE === "application/xhtml+xml" && NAMESPACE === HTML_NAMESPACE) dirty = '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body>' + dirty + "</body></html>";
    const dirtyPayload = trustedTypesPolicy ? _createTrustedHTML(dirty) : dirty;
    if (NAMESPACE === HTML_NAMESPACE) try {
      doc = new DOMParser().parseFromString(dirtyPayload, PARSER_MEDIA_TYPE);
    } catch (_) {
    }
    if (!doc || !doc.documentElement) {
      doc = implementation.createDocument(NAMESPACE, "template", null);
      try {
        doc.documentElement.innerHTML = IS_EMPTY_INPUT ? emptyHTML : dirtyPayload;
      } catch (_) {
      }
    }
    const body = doc.body || doc.documentElement;
    if (dirty && leadingWhitespace) body.insertBefore(document2.createTextNode(leadingWhitespace), body.childNodes[0] || null);
    if (NAMESPACE === HTML_NAMESPACE) return getElementsByTagName.call(doc, WHOLE_DOCUMENT ? "html" : "body")[0];
    return WHOLE_DOCUMENT ? doc.documentElement : body;
  };
  const _createNodeIterator = function _createNodeIterator2(root) {
    let characterDataOnly = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : false;
    const doc = getOwnerDocument ? getOwnerDocument(root) : root.ownerDocument;
    return createNodeIterator.call(doc || root, root, (characterDataOnly ? 0 : NodeFilter.SHOW_ELEMENT) | NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_TEXT | NodeFilter.SHOW_PROCESSING_INSTRUCTION | NodeFilter.SHOW_CDATA_SECTION, null);
  };
  const _stripTemplateExpressions = function _stripTemplateExpressions2(value) {
    value = stringReplace(value, MUSTACHE_EXPR$1, " ");
    value = stringReplace(value, ERB_EXPR$1, " ");
    value = stringReplace(value, TMPLIT_EXPR$1, " ");
    return value;
  };
  const _scrubTemplateExpressions2 = function _scrubTemplateExpressions(node) {
    var _node$querySelectorAl;
    _scrubOwnCharacterData(node);
    const templates = (_node$querySelectorAl = node.querySelectorAll) === null || _node$querySelectorAl === void 0 ? void 0 : _node$querySelectorAl.call(node, "template");
    if (templates) arrayForEach(templates, (tmpl) => {
      if (_isDocumentFragment(tmpl.content)) _scrubTemplateExpressions2(tmpl.content);
    });
  };
  const TABLE_STRUCTURE = "table,tbody,thead,tfoot,tr,colgroup";
  const TABLE_CONTENT = addToSet({}, [
    "caption",
    "colgroup",
    "col",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "td",
    "th",
    "style",
    "script",
    "template"
  ]);
  const _fosterTableContent = function _fosterTableContent2(root) {
    var _root$querySelectorAl;
    if (PARSER_MEDIA_TYPE === "application/xhtml+xml") return;
    const structures = (_root$querySelectorAl = root.querySelectorAll) === null || _root$querySelectorAl === void 0 ? void 0 : _root$querySelectorAl.call(root, TABLE_STRUCTURE);
    if (!structures || structures.length === 0) return;
    arrayForEach(structures, (structure) => {
      arrayForEach(arraySlice(getChildNodes(structure)), (child) => {
        const nodeType = _readNodeType(child);
        if (!(nodeType === NODE_TYPE.text ? regExpTest(NON_WHITESPACE, child.data) : nodeType === NODE_TYPE.element && !TABLE_CONTENT[stringToLowerCase(_readNodeName(child))])) return;
        let table = structure;
        while (table && stringToLowerCase(_readNodeName(table)) !== "table") table = table === root ? null : getParentNode(table);
        const tableParent = table && table !== root ? getParentNode(table) : null;
        if (tableParent) try {
          tableParent.insertBefore(child, table);
        } catch (_) {
        }
      });
    });
  };
  const _scrubOwnCharacterData = function _scrubOwnCharacterData2(node) {
    _fosterTableContent(node);
    node.normalize();
    const walker = _createNodeIterator(node, true);
    let previousText = null;
    let currentNode = walker.nextNode();
    while (currentNode) {
      let data = currentNode.data;
      if (regExpTest(NUL, data)) {
        data = stringReplace(data, NUL, "");
        currentNode.data = data;
      }
      if (regExpTest(TMPL_MARKER, data)) {
        data = _stripTemplateExpressions(data);
        currentNode.data = data;
      }
      if (data && _readNodeType(currentNode) === NODE_TYPE.text) {
        if (previousText) {
          const tail = previousText.data;
          const boundary = tail[tail.length - 1] + data[0];
          if (regExpTest(TMPL_MARKER, boundary)) previousText.data = _stripTemplateExpressions(tail + data[0]);
        }
        previousText = currentNode;
      }
      currentNode = walker.nextNode();
    }
  };
  const _isClobbered = function _isClobbered2(element) {
    const realTagName = getNodeName ? getNodeName(element) : null;
    if (typeof realTagName !== "string") return false;
    if (transformCaseFunc(realTagName) !== "form") return false;
    return typeof element.nodeName !== "string" || typeof element.textContent !== "string" || typeof element.removeChild !== "function" || element.attributes !== getAttributes(element) || typeof element.removeAttribute !== "function" || typeof element.removeAttributeNode !== "function" || typeof element.getAttributeNode !== "function" || typeof element.setAttribute !== "function" || typeof element.namespaceURI !== "string" || typeof element.insertBefore !== "function" || typeof element.hasChildNodes !== "function" || element.nodeType !== getNodeType(element) || element.childNodes !== getChildNodes(element);
  };
  const _nodeTypeOf = function _nodeTypeOf2(value) {
    if (!getNodeType || typeof value !== "object" || value === null) return null;
    try {
      const nodeType = getNodeType(value);
      return typeof nodeType === "number" ? nodeType : null;
    } catch (_) {
      return null;
    }
  };
  const _isDocumentFragment = function _isDocumentFragment2(value) {
    return _nodeTypeOf(value) === NODE_TYPE.documentFragment;
  };
  const _isNode = function _isNode2(value) {
    return _nodeTypeOf(value) !== null;
  };
  function _executeHooks(hooks2, currentNode, data) {
    if (hooks2.length === 0) return;
    arrayForEach(hooks2, (hook) => {
      hook.call(DOMPurify, currentNode, data, CONFIG);
    });
  }
  const _isMalformedElement = function _isMalformedElement2(currentNode, tagName) {
    const isVoid = Boolean(VOID_ELEMENTS[tagName]);
    const literal = Boolean(LITERAL_TEXT_ELEMENTS[tagName]);
    if (!isVoid && !literal && !ESCAPABLE_TEXT_ELEMENTS[tagName]) return false;
    if (_readNamespaceURI(currentNode) !== HTML_NAMESPACE) return false;
    if (isVoid) return currentNode.hasChildNodes();
    if (_isNode(currentNode.firstElementChild)) return true;
    return literal && typeof currentNode.textContent === "string" && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.textContent);
  };
  const _isUnsafeNode = function _isUnsafeNode2(currentNode, tagName, nodeType, root) {
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.element && !(tagName === "body" && getParentNode(currentNode) === root) && currentNode.hasChildNodes() && !_isNode(currentNode.firstElementChild) && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.textContent) && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.innerHTML)) return true;
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.element && _isMalformedElement(currentNode, tagName)) return true;
    if (nodeType === NODE_TYPE.processingInstruction) return true;
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.comment && regExpTest(COMMENT_UNSAFE, currentNode.data)) return true;
    return false;
  };
  const _matchesNameCheck = function _matchesNameCheck2(check, name) {
    if (check instanceof RegExp) return regExpTest(check, name);
    if (check instanceof Function) {
      for (var _len = arguments.length, args = new Array(_len > 2 ? _len - 2 : 0), _key = 2; _key < _len; _key++) args[_key - 2] = arguments[_key];
      return Boolean(check(name, ...args));
    }
    return false;
  };
  const _sanitizeDisallowedNode = function _sanitizeDisallowedNode2(currentNode, tagName, root) {
    if (!FORBID_TAGS[tagName] && _isBasicCustomElement(tagName) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, tagName)) return false;
    if (KEEP_CONTENT && !FORBID_CONTENTS[tagName] && !FORBID_CONTENTS[stringToLowerCase(tagName)]) {
      const parentNode = getParentNode(currentNode);
      const childNodes = getChildNodes(currentNode);
      if (childNodes && parentNode && currentNode !== root) {
        const childCount = childNodes.length;
        for (let i = childCount - 1; i >= 0; --i) parentNode.insertBefore(childNodes[i], getNextSibling(currentNode));
      }
    }
    _forceRemove(currentNode);
    return true;
  };
  const _forkSharedAllowlist = function _forkSharedAllowlist2(hookList, set, defaultSet, setConfigSet) {
    if (hookList.length === 0) return set;
    return set === defaultSet || set === setConfigSet ? cloneSet(set) : set;
  };
  const _handleHookDetachedNode = function _handleHookDetachedNode2(currentNode, root) {
    if (currentNode === root || getParentNode(currentNode) !== null) return false;
    if (IN_PLACE) _neutralizeSubtree(currentNode);
    _unmarkVisited(currentNode);
    return true;
  };
  const _sanitizeElements = function _sanitizeElements2(currentNode, root) {
    _markVisited(currentNode);
    _executeHooks(hooks.beforeSanitizeElements, currentNode, null);
    if (_handleHookDetachedNode(currentNode, root)) return true;
    if (_isClobbered(currentNode)) {
      _forceRemove(currentNode);
      return true;
    }
    const tagName = transformCaseFunc(_readNodeName(currentNode));
    const nodeType = _readNodeType(currentNode);
    ALLOWED_TAGS2 = _forkSharedAllowlist(hooks.uponSanitizeElement, ALLOWED_TAGS2, DEFAULT_ALLOWED_TAGS, SET_CONFIG_ALLOWED_TAGS);
    _executeHooks(hooks.uponSanitizeElement, currentNode, {
      tagName,
      allowedTags: ALLOWED_TAGS2
    });
    if (_handleHookDetachedNode(currentNode, root)) return true;
    if (_isUnsafeNode(currentNode, tagName, nodeType, root)) {
      _forceRemove(currentNode);
      return true;
    }
    if ((FORBID_TAGS[tagName] || !(EXTRA_ELEMENT_HANDLING.tagCheck instanceof Function && EXTRA_ELEMENT_HANDLING.tagCheck(tagName)) && !ALLOWED_TAGS2[tagName]) && _sanitizeDisallowedNode(currentNode, tagName, root)) return true;
    if (nodeType === NODE_TYPE.element && !_checkValidNamespace(currentNode)) {
      _forceRemove(currentNode);
      return true;
    }
    if ((tagName === "noscript" || tagName === "noembed" || tagName === "noframes") && regExpTest(FALLBACK_TAG_CLOSE, currentNode.innerHTML)) {
      _forceRemove(currentNode);
      return true;
    }
    if (SAFE_FOR_TEMPLATES && nodeType === NODE_TYPE.text) {
      const text2 = currentNode.textContent;
      const content = _stripTemplateExpressions(text2);
      if (text2 !== content) {
        arrayPush(DOMPurify.removed, { element: currentNode.cloneNode() });
        currentNode.textContent = content;
      }
    }
    _executeHooks(hooks.afterSanitizeElements, currentNode, null);
    return _handleHookDetachedNode(currentNode, root);
  };
  const _isValidAttribute = function _isValidAttribute2(lcTag, lcName, value) {
    if (FORBID_ATTR[lcName]) return false;
    if (_isPatchLinkageAttribute(lcName, lcTag)) return false;
    if (SANITIZE_DOM && (lcName === "id" || lcName === "name") && (value in document2 || value in formElement)) return false;
    const nameIsPermitted = ALLOWED_ATTR[lcName] || EXTRA_ELEMENT_HANDLING.attributeCheck instanceof Function && EXTRA_ELEMENT_HANDLING.attributeCheck(lcName, lcTag);
    if (ALLOW_DATA_ATTR && regExpTest(DATA_ATTR$1, lcName)) return true;
    if (ALLOW_ARIA_ATTR && regExpTest(ARIA_ATTR$1, lcName)) return true;
    if (!nameIsPermitted) return _isBasicCustomElement(lcTag) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, lcTag) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.attributeNameCheck, lcName, lcTag) || lcName === "is" && CUSTOM_ELEMENT_HANDLING.allowCustomizedBuiltInElements && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, value);
    if (URI_SAFE_ATTRIBUTES[lcName]) return true;
    const compactValue = stringReplace(value, ATTR_WHITESPACE$1, "");
    if (regExpTest(IS_ALLOWED_URI$1, compactValue)) return true;
    if ((lcName === "src" || lcName === "xlink:href" || lcName === "href") && lcTag !== "script" && stringIndexOf(value, "data:") === 0 && DATA_URI_TAGS[lcTag]) return true;
    if (ALLOW_UNKNOWN_PROTOCOLS && !regExpTest(IS_SCRIPT_OR_DATA$1, compactValue)) return true;
    return !value;
  };
  const RESERVED_CUSTOM_ELEMENT_NAMES = addToSet({}, [
    "annotation-xml",
    "color-profile",
    "font-face",
    "font-face-format",
    "font-face-name",
    "font-face-src",
    "font-face-uri",
    "missing-glyph"
  ]);
  const _isBasicCustomElement = function _isBasicCustomElement2(tagName) {
    return !RESERVED_CUSTOM_ELEMENT_NAMES[stringToLowerCase(tagName)] && regExpTest(CUSTOM_ELEMENT$1, tagName);
  };
  const _applyTrustedTypesToAttribute = function _applyTrustedTypesToAttribute2(lcTag, lcName, namespaceURI, value) {
    if (trustedTypesPolicy && typeof trustedTypes === "object" && typeof trustedTypes.getAttributeType === "function" && !namespaceURI) switch (trustedTypes.getAttributeType(lcTag, lcName)) {
      case "TrustedHTML":
        return _createTrustedHTML(value);
      case "TrustedScriptURL":
        return _createTrustedScriptURL(value);
    }
    return value;
  };
  const _setAttributeValue = function _setAttributeValue2(currentNode, name, namespaceURI, value) {
    try {
      if (namespaceURI) currentNode.setAttributeNS(namespaceURI, name, value);
      else currentNode.setAttribute(name, value);
      if (_isClobbered(currentNode)) {
        _forceRemove(currentNode);
        return false;
      }
      return true;
    } catch (_) {
      _removeAttribute(name, currentNode);
      return false;
    }
  };
  const _isUnsafeAttributeValue = function _isUnsafeAttributeValue2(name, value) {
    if (SAFE_FOR_XML && regExpTest(ATTR_VALUE_BREAKOUT, value)) return true;
    return stringToLowerCase(name) === "attributename" && stringIndexOf(value, "href") !== -1;
  };
  const _sanitizeAttributes = function _sanitizeAttributes2(currentNode, root) {
    _executeHooks(hooks.beforeSanitizeAttributes, currentNode, null);
    if (_handleHookDetachedNode(currentNode, root)) return;
    const attributes = _readAttributes(currentNode);
    if (!attributes || _isClobbered(currentNode)) return;
    ALLOWED_ATTR = _forkSharedAllowlist(hooks.uponSanitizeAttribute, ALLOWED_ATTR, DEFAULT_ALLOWED_ATTR, SET_CONFIG_ALLOWED_ATTR);
    const hookEvent = {
      attrName: "",
      attrValue: "",
      keepAttr: true,
      allowedAttributes: ALLOWED_ATTR,
      forceKeepAttr: void 0
    };
    let l = attributes.length;
    const lcTag = transformCaseFunc(_readNodeName(currentNode));
    while (l--) {
      const attr = attributes[l];
      if (!attr) continue;
      const name = attr.name, namespaceURI = attr.namespaceURI, attrValue = attr.value;
      const lcName = transformCaseFunc(name);
      const initValue = attrValue;
      let value = name === "value" ? initValue : stringTrim(initValue);
      let recreatedNamedProp = false;
      hookEvent.attrName = lcName;
      hookEvent.attrValue = value;
      hookEvent.keepAttr = true;
      hookEvent.forceKeepAttr = void 0;
      _executeHooks(hooks.uponSanitizeAttribute, currentNode, hookEvent);
      value = hookEvent.attrValue;
      if (SANITIZE_NAMED_PROPS && (lcName === "id" || lcName === "name") && stringIndexOf(value, SANITIZE_NAMED_PROPS_PREFIX) !== 0) {
        _removeAttribute(name, currentNode, attr);
        value = SANITIZE_NAMED_PROPS_PREFIX + value;
        recreatedNamedProp = true;
      }
      if (_isUnsafeAttributeValue(name, value)) {
        _removeAttribute(name, currentNode, attr);
        continue;
      }
      if (hookEvent.forceKeepAttr) continue;
      if (!hookEvent.keepAttr) {
        _removeAttribute(name, currentNode, attr);
        continue;
      }
      if (!ALLOW_SELF_CLOSE_IN_ATTR && regExpTest(SELF_CLOSING_TAG, value)) {
        _removeAttribute(name, currentNode, attr);
        continue;
      }
      if (SAFE_FOR_TEMPLATES) value = _stripTemplateExpressions(value);
      if (!_isValidAttribute(lcTag, lcName, value)) {
        _removeAttribute(name, currentNode, attr);
        continue;
      }
      value = _applyTrustedTypesToAttribute(lcTag, lcName, namespaceURI, value);
      if (value !== initValue) {
        if (_setAttributeValue(currentNode, name, namespaceURI, value) && recreatedNamedProp) arrayPop(DOMPurify.removed);
      }
    }
    _executeHooks(hooks.afterSanitizeAttributes, currentNode, null);
    _handleHookDetachedNode(currentNode, root);
  };
  const _sanitizeNode = function _sanitizeNode2(node, root) {
    _sanitizeElements(node, root);
    _sanitizeAttributes(node, root);
    if (_isDocumentFragment(node.content)) _sanitizeShadowDOM2(node.content);
  };
  const _sanitizeShadowDOM2 = function _sanitizeShadowDOM(fragment) {
    let shadowNode = null;
    const shadowIterator = _createNodeIterator(fragment);
    _executeHooks(hooks.beforeSanitizeShadowDOM, fragment, null);
    while (shadowNode = shadowIterator.nextNode()) {
      _executeHooks(hooks.uponSanitizeShadowNode, shadowNode, null);
      _sanitizeNode(shadowNode, fragment);
      if (_readNodeType(shadowNode) === NODE_TYPE.element) {
        const innerSr = getShadowRoot(shadowNode);
        if (_isDocumentFragment(innerSr)) {
          _sanitizeAttachedShadowRoots(innerSr);
          _sanitizeShadowDOM2(innerSr);
        }
      }
    }
    if (SAFE_FOR_TEMPLATES) _scrubOwnCharacterData(fragment);
    _executeHooks(hooks.afterSanitizeShadowDOM, fragment, null);
  };
  const _sanitizeAttachedShadowRoots = function _sanitizeAttachedShadowRoots2(root) {
    const stack = [{
      node: root,
      shadow: null
    }];
    while (stack.length > 0) {
      const item = stack.pop();
      if (item.shadow) {
        _sanitizeShadowDOM2(item.shadow);
        continue;
      }
      const node = item.node;
      const isElement = _readNodeType(node) === NODE_TYPE.element;
      const childNodes = getChildNodes(node);
      if (childNodes) for (let i = childNodes.length - 1; i >= 0; --i) stack.push({
        node: childNodes[i],
        shadow: null
      });
      if (isElement) {
        const rootName = getNodeName ? getNodeName(node) : null;
        if (typeof rootName === "string" && transformCaseFunc(rootName) === "template") {
          const content = node.content;
          if (_isDocumentFragment(content)) stack.push({
            node: content,
            shadow: null
          });
        }
      }
      if (isElement) {
        const sr = getShadowRoot(node);
        if (_isDocumentFragment(sr)) stack.push({
          node: null,
          shadow: sr
        }, {
          node: sr,
          shadow: null
        });
      }
    }
  };
  const _sanitize = function _sanitize2(dirty) {
    let cfg = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    let body = null;
    let importedNode = null;
    let currentNode = null;
    let returnNode = null;
    IS_EMPTY_INPUT = !dirty;
    if (IS_EMPTY_INPUT) dirty = "<!-->";
    if (typeof dirty !== "string" && !_isNode(dirty)) {
      dirty = stringifyValue(dirty);
      if (typeof dirty !== "string") throw typeErrorCreate("dirty is not a string, aborting");
    }
    if (!DOMPurify.isSupported) return dirty;
    if (SET_CONFIG) {
      ALLOWED_TAGS2 = SET_CONFIG_ALLOWED_TAGS;
      ALLOWED_ATTR = SET_CONFIG_ALLOWED_ATTR;
    } else _parseConfig(cfg);
    ACTIVE_CONFIG = CONFIG;
    DOMPurify.removed = [];
    const inPlace = IN_PLACE && typeof dirty !== "string" && _isNode(dirty);
    let inPlaceNodes = [];
    const outerVisited = IN_PLACE_VISITED;
    const outerReturns = IN_PLACE_RETURNS;
    if (inPlace) {
      _neutralizePatchLinkage(dirty);
      inPlaceNodes = _collectLiveNodes(dirty);
      const nn = _readNodeName(dirty);
      if (typeof nn === "string") {
        const tagName = transformCaseFunc(nn);
        if (!ALLOWED_TAGS2[tagName] || FORBID_TAGS[tagName]) {
          _failClosed(dirty, inPlaceNodes);
          throw typeErrorCreate("root node is forbidden and cannot be sanitized in-place");
        }
      }
      if (_isClobbered(dirty)) {
        _failClosed(dirty, inPlaceNodes);
        throw typeErrorCreate("root node is clobbered and cannot be sanitized in-place");
      }
      IN_PLACE_VISITED = setCreate();
      IN_PLACE_RETURNS = mapCreate();
    } else if (_isNode(dirty)) {
      body = _initDocument("<!---->");
      const scratchDocument = body.ownerDocument;
      importedNode = scratchDocument.importNode(dirty, true);
      const isHtmlElement = importedNode.nodeType === NODE_TYPE.element && _readNamespaceURI(importedNode) === HTML_NAMESPACE;
      if (isHtmlElement && scratchDocument.body && importedNode.nodeName === "BODY") {
        scratchDocument.documentElement.replaceChild(importedNode, scratchDocument.body);
        body = importedNode;
      } else if (isHtmlElement && importedNode.nodeName === "HTML") {
        scratchDocument.replaceChild(importedNode, scratchDocument.documentElement);
        body = importedNode;
      } else body.appendChild(importedNode);
      _sanitizeAttachedShadowRoots(body);
    } else {
      if (!RETURN_DOM && !SAFE_FOR_TEMPLATES && !WHOLE_DOCUMENT && dirty.indexOf("<") === -1) return _signOutput(dirty);
      body = _initDocument(dirty);
      if (!body) return RETURN_DOM ? null : RETURN_TRUSTED_TYPE ? emptyHTML : "";
    }
    if (body && FORCE_BODY) _forceRemove(body.firstChild);
    const walkRoot = inPlace ? dirty : body;
    let mirrorObserver = null;
    try {
      if (inPlace) {
        mirrorObserver = _observeMirrorTargets(inPlaceNodes);
        _sanitizeAttachedShadowRoots(dirty);
      }
      const nodeIterator = _createNodeIterator(walkRoot);
      while (currentNode = nodeIterator.nextNode()) _sanitizeNode(currentNode, walkRoot);
      if (inPlace) _sanitizeUnvisitedNodes(dirty, inPlaceNodes);
    } catch (error) {
      if (inPlace) _failClosed(dirty, inPlaceNodes);
      throw error;
    } finally {
      if (mirrorObserver) _neutralizeMirrorCopies(mirrorObserver);
      IN_PLACE_VISITED = outerVisited;
      IN_PLACE_RETURNS = outerReturns;
    }
    if (inPlace) {
      if (_neutralizeDiscarded(dirty, inPlaceNodes)) throw typeErrorCreate("a node selected for removal could not be safely returned; refusing to sanitize in place");
      if (SAFE_FOR_TEMPLATES) _scrubTemplateExpressions2(dirty);
      return dirty;
    }
    if (RETURN_DOM) {
      if (SAFE_FOR_TEMPLATES) _scrubTemplateExpressions2(body);
      if (RETURN_DOM_FRAGMENT) {
        returnNode = createDocumentFragment.call(body.ownerDocument);
        while (body.firstChild) returnNode.appendChild(body.firstChild);
      } else returnNode = body;
      if (ALLOWED_ATTR.shadowroot || ALLOWED_ATTR.shadowrootmode) returnNode = importNode.call(originalDocument, returnNode, true);
      return returnNode;
    }
    if (SAFE_FOR_TEMPLATES) _scrubOwnCharacterData(body);
    let serializedHTML = WHOLE_DOCUMENT ? body.outerHTML : body.innerHTML;
    if (WHOLE_DOCUMENT && ALLOWED_TAGS2["!doctype"] && body.ownerDocument && body.ownerDocument.doctype && body.ownerDocument.doctype.name && regExpTest(DOCTYPE_NAME, body.ownerDocument.doctype.name)) serializedHTML = "<!DOCTYPE " + body.ownerDocument.doctype.name + ">\n" + serializedHTML;
    return _signOutput(serializedHTML);
  };
  DOMPurify.sanitize = function(dirty) {
    let cfg = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    const outerConfig = ACTIVE_CONFIG;
    const outerTags = ALLOWED_TAGS2;
    const outerAttr = ALLOWED_ATTR;
    const outerRemoved = DOMPurify.removed;
    ACTIVE_CONFIG = null;
    try {
      return _sanitize(dirty, cfg);
    } finally {
      ACTIVE_CONFIG = outerConfig;
      if (outerConfig) {
        if (!SET_CONFIG) _parseConfig(outerConfig);
        ALLOWED_TAGS2 = outerTags;
        ALLOWED_ATTR = outerAttr;
        DOMPurify.removed = outerRemoved;
      }
    }
  };
  DOMPurify.setConfig = function() {
    let cfg = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
    _parseConfig(cfg);
    SET_CONFIG = true;
    SET_CONFIG_ALLOWED_TAGS = ALLOWED_TAGS2;
    SET_CONFIG_ALLOWED_ATTR = ALLOWED_ATTR;
  };
  DOMPurify.clearConfig = function() {
    CONFIG = null;
    SET_CONFIG = false;
    SET_CONFIG_ALLOWED_TAGS = null;
    SET_CONFIG_ALLOWED_ATTR = null;
    trustedTypesPolicy = defaultTrustedTypesPolicy;
    emptyHTML = "";
  };
  DOMPurify.isValidAttribute = function(tag, attr, value) {
    if (!CONFIG) _parseConfig({});
    const lcTag = transformCaseFunc(tag);
    const lcName = transformCaseFunc(attr);
    if (typeof value === "string" && (_isUnsafeAttributeValue(attr, value) || !ALLOW_SELF_CLOSE_IN_ATTR && regExpTest(SELF_CLOSING_TAG, value))) return false;
    return _isValidAttribute(lcTag, lcName, value);
  };
  DOMPurify.addHook = function(entryPoint, hookFunction) {
    if (typeof hookFunction !== "function") return;
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    arrayPush(hooks[entryPoint], hookFunction);
  };
  DOMPurify.removeHook = function(entryPoint, hookFunction) {
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    if (hookFunction !== void 0) {
      const index = arrayLastIndexOf(hooks[entryPoint], hookFunction);
      return index === -1 ? void 0 : arraySplice(hooks[entryPoint], index, 1)[0];
    }
    return arrayPop(hooks[entryPoint]);
  };
  DOMPurify.removeHooks = function(entryPoint) {
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    hooks[entryPoint] = [];
  };
  DOMPurify.removeAllHooks = function() {
    hooks = _createHooksMap();
  };
  return DOMPurify;
}
var entries, objectKeys, setPrototypeOf, isFrozen, getPrototypeOf, getOwnPropertyDescriptor, freeze, seal, create, _ref, apply, construct, arrayForEach, arrayLastIndexOf, arrayPop, arrayPush, arraySlice, arraySplice, arrayIsArray, setCreate, setAdd, setHas, setDelete, mapCreate, mapGet, mapSet, stringToLowerCase, stringToString, stringMatch, stringReplace, stringIndexOf, stringTrim, numberToString, booleanToString, bigintToString, symbolToString, objectHasOwnProperty, objectToString, regExpTestRaw, regExpTest, typeErrorCreate, html$1, svg$1, svgFilters, svgDisallowed, mathMl$1, mathMlDisallowed, text, html, svg, mathMl, xml, MUSTACHE_EXPR, ERB_EXPR, TMPLIT_EXPR, TMPL_MARKER, NON_WHITESPACE, NUL, DATA_ATTR, ARIA_ATTR, IS_ALLOWED_URI, IS_SCRIPT_OR_DATA, ATTR_WHITESPACE, DOCTYPE_NAME, CUSTOM_ELEMENT, ELEMENT_MARKUP_PROBE, COMMENT_MARKUP_PROBE, COMMENT_UNSAFE, FALLBACK_TAG_CLOSE, SELF_CLOSING_TAG, ATTR_VALUE_BREAKOUT, LEADING_WHITESPACE, NODE_TYPE, LITERAL_TEXT_ELEMENTS, ESCAPABLE_TEXT_ELEMENTS, VOID_ELEMENTS, getGlobal, _createTrustedTypesPolicy, _createHooksMap, _resolveSetOption, _resolveObjectOption, purify_default;
var init_purify_es = __esm({
  "plugins/dsh-engine/docs/client/vendor/dompurify/purify.es.mjs"() {
    init_define_import_meta_env();
    AsyncGenerator.prototype["function" == typeof Symbol && Symbol.asyncIterator || "@@asyncIterator"] = function() {
      return this;
    }, AsyncGenerator.prototype.next = function(e) {
      return this._invoke("next", e);
    }, AsyncGenerator.prototype.throw = function(e) {
      return this._invoke("throw", e);
    }, AsyncGenerator.prototype.return = function(e) {
      return this._invoke("return", e);
    };
    entries = Object.entries;
    objectKeys = Object.keys;
    setPrototypeOf = Object.setPrototypeOf;
    isFrozen = Object.isFrozen;
    getPrototypeOf = Object.getPrototypeOf;
    getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
    freeze = Object.freeze;
    seal = Object.seal;
    create = Object.create;
    _ref = typeof Reflect !== "undefined" && Reflect;
    apply = _ref.apply;
    construct = _ref.construct;
    if (!freeze) freeze = function freeze2(x) {
      return x;
    };
    if (!seal) seal = function seal2(x) {
      return x;
    };
    if (!apply) apply = function apply2(func, thisArg) {
      for (var _len = arguments.length, args = new Array(_len > 2 ? _len - 2 : 0), _key = 2; _key < _len; _key++) args[_key - 2] = arguments[_key];
      return func.apply(thisArg, args);
    };
    if (!construct) construct = function construct2(Func) {
      for (var _len2 = arguments.length, args = new Array(_len2 > 1 ? _len2 - 1 : 0), _key2 = 1; _key2 < _len2; _key2++) args[_key2 - 1] = arguments[_key2];
      return new Func(...args);
    };
    arrayForEach = unapply(Array.prototype.forEach);
    arrayLastIndexOf = unapply(Array.prototype.lastIndexOf);
    arrayPop = unapply(Array.prototype.pop);
    arrayPush = unapply(Array.prototype.push);
    arraySlice = unapply(Array.prototype.slice);
    arraySplice = unapply(Array.prototype.splice);
    arrayIsArray = Array.isArray;
    setCreate = unconstruct(Set);
    setAdd = unapply(Set.prototype.add);
    setHas = unapply(Set.prototype.has);
    setDelete = unapply(Set.prototype.delete);
    mapCreate = unconstruct(Map);
    mapGet = unapply(Map.prototype.get);
    mapSet = unapply(Map.prototype.set);
    stringToLowerCase = unapply(String.prototype.toLowerCase);
    stringToString = unapply(String.prototype.toString);
    stringMatch = unapply(String.prototype.match);
    stringReplace = unapply(String.prototype.replace);
    stringIndexOf = unapply(String.prototype.indexOf);
    stringTrim = unapply(String.prototype.trim);
    numberToString = unapply(Number.prototype.toString);
    booleanToString = unapply(Boolean.prototype.toString);
    bigintToString = typeof BigInt === "undefined" ? null : unapply(BigInt.prototype.toString);
    symbolToString = typeof Symbol === "undefined" ? null : unapply(Symbol.prototype.toString);
    objectHasOwnProperty = unapply(Object.prototype.hasOwnProperty);
    objectToString = unapply(Object.prototype.toString);
    regExpTestRaw = RegExp.prototype.test;
    regExpTest = function regExpTest2(regExp, value) {
      if (regExp instanceof RegExp) regExp.lastIndex = 0;
      return apply(regExpTestRaw, regExp, [value]);
    };
    typeErrorCreate = unconstruct(TypeError);
    html$1 = freeze([
      "a",
      "abbr",
      "acronym",
      "address",
      "area",
      "article",
      "aside",
      "audio",
      "b",
      "bdi",
      "bdo",
      "big",
      "blink",
      "blockquote",
      "body",
      "br",
      "button",
      "canvas",
      "caption",
      "center",
      "cite",
      "code",
      "col",
      "colgroup",
      "content",
      "data",
      "datalist",
      "dd",
      "decorator",
      "del",
      "details",
      "dfn",
      "dialog",
      "dir",
      "div",
      "dl",
      "dt",
      "element",
      "em",
      "fieldset",
      "figcaption",
      "figure",
      "font",
      "footer",
      "form",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "head",
      "header",
      "hgroup",
      "hr",
      "html",
      "i",
      "img",
      "input",
      "ins",
      "kbd",
      "label",
      "legend",
      "li",
      "main",
      "map",
      "mark",
      "marquee",
      "menu",
      "menuitem",
      "meter",
      "nav",
      "nobr",
      "ol",
      "optgroup",
      "option",
      "output",
      "p",
      "picture",
      "pre",
      "progress",
      "q",
      "rp",
      "rt",
      "ruby",
      "s",
      "samp",
      "search",
      "section",
      "select",
      "shadow",
      "slot",
      "small",
      "source",
      "spacer",
      "span",
      "strike",
      "strong",
      "style",
      "sub",
      "summary",
      "sup",
      "table",
      "tbody",
      "td",
      "template",
      "textarea",
      "tfoot",
      "th",
      "thead",
      "time",
      "tr",
      "track",
      "tt",
      "u",
      "ul",
      "var",
      "video",
      "wbr"
    ]);
    svg$1 = freeze([
      "svg",
      "a",
      "altglyph",
      "altglyphdef",
      "altglyphitem",
      "animatecolor",
      "animatemotion",
      "animatetransform",
      "circle",
      "clippath",
      "defs",
      "desc",
      "ellipse",
      "filter",
      "font",
      "g",
      "glyph",
      "glyphref",
      "hkern",
      "image",
      "line",
      "lineargradient",
      "marker",
      "mask",
      "metadata",
      "mpath",
      "path",
      "pattern",
      "polygon",
      "polyline",
      "radialgradient",
      "rect",
      "stop",
      "style",
      "switch",
      "symbol",
      "text",
      "textpath",
      "title",
      "tref",
      "tspan",
      "view",
      "vkern"
    ]);
    svgFilters = freeze([
      "feBlend",
      "feColorMatrix",
      "feComponentTransfer",
      "feComposite",
      "feConvolveMatrix",
      "feDiffuseLighting",
      "feDisplacementMap",
      "feDistantLight",
      "feDropShadow",
      "feFlood",
      "feFuncA",
      "feFuncB",
      "feFuncG",
      "feFuncR",
      "feGaussianBlur",
      "feImage",
      "feMerge",
      "feMergeNode",
      "feMorphology",
      "feOffset",
      "fePointLight",
      "feSpecularLighting",
      "feSpotLight",
      "feTile",
      "feTurbulence"
    ]);
    svgDisallowed = freeze([
      "animate",
      "color-profile",
      "cursor",
      "discard",
      "font-face",
      "font-face-format",
      "font-face-name",
      "font-face-src",
      "font-face-uri",
      "foreignobject",
      "hatch",
      "hatchpath",
      "mesh",
      "meshgradient",
      "meshpatch",
      "meshrow",
      "missing-glyph",
      "script",
      "set",
      "solidcolor",
      "unknown",
      "use"
    ]);
    mathMl$1 = freeze([
      "math",
      "menclose",
      "merror",
      "mfenced",
      "mfrac",
      "mglyph",
      "mi",
      "mlabeledtr",
      "mmultiscripts",
      "mn",
      "mo",
      "mover",
      "mpadded",
      "mphantom",
      "mroot",
      "mrow",
      "ms",
      "mspace",
      "msqrt",
      "mstyle",
      "msub",
      "msup",
      "msubsup",
      "mtable",
      "mtd",
      "mtext",
      "mtr",
      "munder",
      "munderover",
      "mprescripts"
    ]);
    mathMlDisallowed = freeze([
      "maction",
      "maligngroup",
      "malignmark",
      "mlongdiv",
      "mscarries",
      "mscarry",
      "msgroup",
      "mstack",
      "msline",
      "msrow",
      "semantics",
      "annotation",
      "annotation-xml",
      "mprescripts",
      "none"
    ]);
    text = freeze(["#text"]);
    html = freeze([
      "accept",
      "action",
      "align",
      "alt",
      "autocapitalize",
      "autocomplete",
      "autopictureinpicture",
      "autoplay",
      "background",
      "bgcolor",
      "border",
      "capture",
      "cellpadding",
      "cellspacing",
      "checked",
      "cite",
      "class",
      "clear",
      "color",
      "cols",
      "colspan",
      "command",
      "commandfor",
      "controls",
      "controlslist",
      "coords",
      "crossorigin",
      "datetime",
      "decoding",
      "default",
      "dir",
      "disabled",
      "disablepictureinpicture",
      "disableremoteplayback",
      "download",
      "draggable",
      "enctype",
      "enterkeyhint",
      "exportparts",
      "face",
      "for",
      "headers",
      "height",
      "hidden",
      "high",
      "href",
      "hreflang",
      "id",
      "inert",
      "inputmode",
      "integrity",
      "ismap",
      "kind",
      "label",
      "lang",
      "list",
      "loading",
      "loop",
      "low",
      "max",
      "maxlength",
      "media",
      "method",
      "min",
      "minlength",
      "multiple",
      "muted",
      "name",
      "nonce",
      "noshade",
      "novalidate",
      "nowrap",
      "open",
      "optimum",
      "part",
      "pattern",
      "placeholder",
      "playsinline",
      "popover",
      "popovertarget",
      "popovertargetaction",
      "poster",
      "preload",
      "pubdate",
      "radiogroup",
      "readonly",
      "rel",
      "required",
      "rev",
      "reversed",
      "role",
      "rows",
      "rowspan",
      "spellcheck",
      "scope",
      "selected",
      "shape",
      "size",
      "sizes",
      "slot",
      "span",
      "srclang",
      "start",
      "src",
      "srcset",
      "step",
      "style",
      "summary",
      "tabindex",
      "title",
      "translate",
      "type",
      "usemap",
      "valign",
      "value",
      "width",
      "wrap",
      "xmlns"
    ]);
    svg = freeze([
      "accent-height",
      "accumulate",
      "additive",
      "alignment-baseline",
      "amplitude",
      "ascent",
      "attributename",
      "attributetype",
      "azimuth",
      "basefrequency",
      "baseline-shift",
      "begin",
      "bias",
      "by",
      "class",
      "clip",
      "clippathunits",
      "clip-path",
      "clip-rule",
      "color",
      "color-interpolation",
      "color-interpolation-filters",
      "color-profile",
      "color-rendering",
      "cx",
      "cy",
      "d",
      "dx",
      "dy",
      "diffuseconstant",
      "direction",
      "display",
      "divisor",
      "dominant-baseline",
      "dur",
      "edgemode",
      "elevation",
      "end",
      "exponent",
      "fill",
      "fill-opacity",
      "fill-rule",
      "filter",
      "filterunits",
      "flood-color",
      "flood-opacity",
      "font-family",
      "font-size",
      "font-size-adjust",
      "font-stretch",
      "font-style",
      "font-variant",
      "font-weight",
      "fx",
      "fy",
      "g1",
      "g2",
      "glyph-name",
      "glyphref",
      "gradientunits",
      "gradienttransform",
      "height",
      "href",
      "id",
      "image-rendering",
      "in",
      "in2",
      "intercept",
      "k",
      "k1",
      "k2",
      "k3",
      "k4",
      "kerning",
      "keypoints",
      "keysplines",
      "keytimes",
      "lang",
      "lengthadjust",
      "letter-spacing",
      "kernelmatrix",
      "kernelunitlength",
      "lighting-color",
      "local",
      "marker-end",
      "marker-mid",
      "marker-start",
      "markerheight",
      "markerunits",
      "markerwidth",
      "maskcontentunits",
      "maskunits",
      "max",
      "mask",
      "mask-type",
      "media",
      "method",
      "mode",
      "min",
      "name",
      "numoctaves",
      "offset",
      "operator",
      "opacity",
      "order",
      "orient",
      "orientation",
      "origin",
      "overflow",
      "paint-order",
      "path",
      "pathlength",
      "patterncontentunits",
      "patterntransform",
      "patternunits",
      "pointer-events",
      "points",
      "preservealpha",
      "preserveaspectratio",
      "primitiveunits",
      "r",
      "rx",
      "ry",
      "radius",
      "refx",
      "refy",
      "repeatcount",
      "repeatdur",
      "restart",
      "result",
      "rotate",
      "scale",
      "seed",
      "shape-rendering",
      "slope",
      "specularconstant",
      "specularexponent",
      "spreadmethod",
      "startoffset",
      "stddeviation",
      "stitchtiles",
      "stop-color",
      "stop-opacity",
      "stroke-dasharray",
      "stroke-dashoffset",
      "stroke-linecap",
      "stroke-linejoin",
      "stroke-miterlimit",
      "stroke-opacity",
      "stroke",
      "stroke-width",
      "style",
      "surfacescale",
      "systemlanguage",
      "tabindex",
      "tablevalues",
      "targetx",
      "targety",
      "transform",
      "transform-origin",
      "text-anchor",
      "text-decoration",
      "text-orientation",
      "text-rendering",
      "textlength",
      "type",
      "u1",
      "u2",
      "unicode",
      "values",
      "vector-effect",
      "viewbox",
      "visibility",
      "version",
      "vert-adv-y",
      "vert-origin-x",
      "vert-origin-y",
      "width",
      "word-spacing",
      "wrap",
      "writing-mode",
      "xchannelselector",
      "ychannelselector",
      "x",
      "x1",
      "x2",
      "xmlns",
      "y",
      "y1",
      "y2",
      "z",
      "zoomandpan"
    ]);
    mathMl = freeze([
      "accent",
      "accentunder",
      "align",
      "bevelled",
      "close",
      "columnalign",
      "columnlines",
      "columnspacing",
      "columnspan",
      "denomalign",
      "depth",
      "dir",
      "display",
      "displaystyle",
      "encoding",
      "fence",
      "frame",
      "height",
      "href",
      "id",
      "largeop",
      "length",
      "linethickness",
      "lquote",
      "lspace",
      "mathbackground",
      "mathcolor",
      "mathsize",
      "mathvariant",
      "maxsize",
      "minsize",
      "movablelimits",
      "notation",
      "numalign",
      "open",
      "rowalign",
      "rowlines",
      "rowspacing",
      "rowspan",
      "rspace",
      "rquote",
      "scriptlevel",
      "scriptminsize",
      "scriptsizemultiplier",
      "selection",
      "separator",
      "separators",
      "stretchy",
      "subscriptshift",
      "supscriptshift",
      "symmetric",
      "voffset",
      "width",
      "xmlns"
    ]);
    xml = freeze([
      "xlink:href",
      "xml:id",
      "xlink:title",
      "xml:space",
      "xmlns:xlink"
    ]);
    MUSTACHE_EXPR = seal(/{{[\w\W]*|^[\w\W]*}}/g);
    ERB_EXPR = seal(/<%[\w\W]*|^[\w\W]*%>/g);
    TMPLIT_EXPR = seal(/\${[\w\W]*/g);
    TMPL_MARKER = seal(/{{|}}|\${|<%|%>/);
    NON_WHITESPACE = seal(/[^\t\n\f\r ]/);
    NUL = seal(/\u0000/g);
    DATA_ATTR = seal(/^data-[\-\w.\u00B7-\uFFFF]+$/);
    ARIA_ATTR = seal(/^aria-[\-\w]+$/);
    IS_ALLOWED_URI = seal(/^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i);
    IS_SCRIPT_OR_DATA = seal(/^(?:\w+script|data):/i);
    ATTR_WHITESPACE = seal(/[\u0000-\u0020\u00A0\u1680\u180E\u2000-\u2029\u205F\u3000]/g);
    DOCTYPE_NAME = seal(/^html$/i);
    CUSTOM_ELEMENT = seal(/^[a-z][.\w]*(-[.\w]+)+$/i);
    ELEMENT_MARKUP_PROBE = seal(/<[/\w!]/g);
    COMMENT_MARKUP_PROBE = seal(/<[/\w]/g);
    COMMENT_UNSAFE = seal(/<[/\w]|^-?>|--!?>|<!-$/g);
    FALLBACK_TAG_CLOSE = seal(/<\/no(script|embed|frames)/i);
    SELF_CLOSING_TAG = seal(/\/>/i);
    ATTR_VALUE_BREAKOUT = seal(/((--!?|])>)|<\/(style|script|title|xmp|textarea|noscript|iframe|noembed|noframes)/i);
    LEADING_WHITESPACE = seal(/^[\r\n\t ]+/);
    NODE_TYPE = {
      element: 1,
      text: 3,
      processingInstruction: 7,
      comment: 8,
      document: 9,
      documentFragment: 11
    };
    LITERAL_TEXT_ELEMENTS = freeze(addToSet({}, [
      "style",
      "script",
      "xmp",
      "iframe",
      "noembed",
      "noframes",
      "plaintext",
      "noscript"
    ]));
    ESCAPABLE_TEXT_ELEMENTS = freeze(addToSet({}, ["textarea", "title"]));
    VOID_ELEMENTS = freeze(addToSet({}, [
      "area",
      "base",
      "basefont",
      "bgsound",
      "br",
      "col",
      "embed",
      "frame",
      "hr",
      "img",
      "input",
      "keygen",
      "link",
      "meta",
      "param",
      "source",
      "track",
      "wbr"
    ]));
    getGlobal = function getGlobal2() {
      return typeof window === "undefined" ? null : window;
    };
    _createTrustedTypesPolicy = function _createTrustedTypesPolicy2(trustedTypes, purifyHostElement) {
      if (typeof trustedTypes !== "object" || typeof trustedTypes.createPolicy !== "function") return null;
      let suffix = null;
      const ATTR_NAME = "data-tt-policy-suffix";
      if (purifyHostElement && purifyHostElement.hasAttribute(ATTR_NAME)) suffix = purifyHostElement.getAttribute(ATTR_NAME);
      const policyName = "dompurify" + (suffix ? "#" + suffix : "");
      try {
        return trustedTypes.createPolicy(policyName, {
          createHTML(html2) {
            return html2;
          },
          createScriptURL(scriptUrl) {
            return scriptUrl;
          }
        });
      } catch (_) {
        console.warn("TrustedTypes policy " + policyName + " could not be created.");
        return null;
      }
    };
    _createHooksMap = function _createHooksMap2() {
      return {
        afterSanitizeAttributes: [],
        afterSanitizeElements: [],
        afterSanitizeShadowDOM: [],
        beforeSanitizeAttributes: [],
        beforeSanitizeElements: [],
        beforeSanitizeShadowDOM: [],
        uponSanitizeAttribute: [],
        uponSanitizeElement: [],
        uponSanitizeShadowNode: []
      };
    };
    _resolveSetOption = function _resolveSetOption2(cfg, key, fallback, options) {
      return objectHasOwnProperty(cfg, key) && arrayIsArray(cfg[key]) ? addToSet(options.base ? cloneSet(options.base) : {}, cfg[key], options.transform) : fallback;
    };
    _resolveObjectOption = function _resolveObjectOption2(cfg, key, fallback) {
      const value = objectHasOwnProperty(cfg, key) ? cfg[key] : void 0;
      return value && typeof value === "object" ? clone(value) : fallback;
    };
    purify_default = createDOMPurify();
  }
});

// plugins/dsh-engine/docs/client/html-import.js
var html_import_exports = {};
__export(html_import_exports, {
  ALLOWED_TAGS: () => ALLOWED_TAGS,
  DOC_LAYOUT_CLASSES: () => DOC_LAYOUT_CLASSES,
  sanitizeImportedHtml: () => sanitizeImportedHtml
});
function enforceAttributeWhitelist(node, data) {
  const tag = node.nodeName.toLowerCase();
  const name = String(data.attrName || "").toLowerCase();
  const value = String(data.attrValue ?? "");
  data.keepAttr = false;
  if (name.startsWith("on")) return;
  if (name === "class") {
    const keep = value.split(/\s+/).filter((c) => DOC_LAYOUT_CLASSES.includes(c));
    if (keep.length) {
      data.attrValue = keep.join(" ");
      data.keepAttr = true;
    }
    return;
  }
  if (name === "style") {
    if (!UNSAFE_STYLE.test(value) && value.trim() !== "") {
      data.attrValue = value;
      data.keepAttr = true;
    }
    return;
  }
  if (name === "href" && tag === "a") {
    if (/^https:\/\//i.test(value)) {
      data.attrValue = value;
      data.keepAttr = true;
    }
    return;
  }
  if (name === "src" && tag === "img") {
    if (/^data:image\//i.test(value)) {
      data.attrValue = value;
      data.keepAttr = true;
      node.setAttribute(IMPORT_ORIGIN_ATTR, "local-data");
    } else if (/^https:\/\//i.test(value)) {
      data.attrValue = value;
      data.keepAttr = true;
      node.setAttribute(IMPORT_ORIGIN_ATTR, "remote-https");
    }
    return;
  }
  if ((tag === "td" || tag === "th") && (name === "colspan" || name === "rowspan") && /^\d+$/.test(value)) {
    data.attrValue = value;
    data.keepAttr = true;
    return;
  }
  if (tag === "ol" && name === "start" && /^\d{1,6}$/.test(value)) {
    data.attrValue = value;
    data.keepAttr = true;
  }
}
function purifyFor(root) {
  const cached = instances.get(root);
  if (cached) return cached;
  const purify = root ? purify_default(root) : purify_default;
  purify.addHook("uponSanitizeAttribute", enforceAttributeWhitelist);
  instances.set(root, purify);
  return purify;
}
function sanitizeImportedHtml(html2, options = {}) {
  if (typeof html2 !== "string") return "";
  const root = options.window ?? globalThis.window;
  if (!root) throw new Error("HTML_IMPORT_NO_DOM: \u9700\u8981\u6D4F\u89C8\u5668 window \u6216 jsdom window\uFF08\u51C0\u5316\u5728\u672C\u5730 DOM \u5B8C\u6210\uFF0C\u4E0D\u53D1\u7F51\u7EDC\u8BF7\u6C42\uFF09");
  const withoutComments = html2.replace(/<!--[\s\S]*?-->/g, "");
  const purify = purifyFor(root);
  return purify.sanitize(withoutComments, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ALLOWED_ATTRS,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    KEEP_CONTENT: true
  });
}
var ALLOWED_TAGS, DOC_LAYOUT_CLASSES, UNSAFE_STYLE, IMPORT_ORIGIN_ATTR, ALLOWED_ATTRS, instances;
var init_html_import = __esm({
  "plugins/dsh-engine/docs/client/html-import.js"() {
    init_define_import_meta_env();
    init_purify_es();
    ALLOWED_TAGS = [
      "p",
      "div",
      "span",
      "br",
      "hr",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "ul",
      "ol",
      "li",
      "strong",
      "b",
      "em",
      "i",
      "u",
      "s",
      "sub",
      "sup",
      "blockquote",
      "pre",
      "code",
      "table",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "td",
      "th",
      "caption",
      "a",
      "img"
    ];
    DOC_LAYOUT_CLASSES = ["doc-title", "art-head", "sub-head", "para"];
    UNSAFE_STYLE = /expression\s*\(|javascript:|@import|url\s*\(/i;
    IMPORT_ORIGIN_ATTR = "data-import-origin";
    ALLOWED_ATTRS = ["class", "style", "href", "src", "colspan", "rowspan", "start", IMPORT_ORIGIN_ATTR];
    instances = /* @__PURE__ */ new WeakMap();
  }
});

// plugins/dsh-engine/docs/client/edit-cards-section.tsx
var edit_cards_section_exports = {};
__export(edit_cards_section_exports, {
  EditCardsSection: () => EditCardsSection,
  EditCardsSectionContext: () => EditCardsSectionContext
});
function BulkEditActions({ pending, face, actionsClassName, progressClassName }) {
  const [busy, setBusy] = (0, import_react5.useState)(null);
  const [progress, setProgress] = (0, import_react5.useState)(null);
  if (pending.length === 0) return null;
  const handleAll = async (verb) => {
    if (busy) return;
    setBusy(verb);
    setProgress({ done: 0, total: pending.length });
    try {
      let done = 0;
      for (const row of pending) {
        try {
          await face.onDecide(row, verb);
        } catch (e) {
          face.onError?.({ editId: row?.id ?? null, message: e instanceof Error ? e.message : String(e) });
          return;
        }
        done++;
        setProgress({ done, total: pending.length });
      }
      if (typeof face.onSave === "function") await face.onSave();
    } catch (e) {
      face.onError?.({ editId: null, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: actionsClassName ?? "jd-actions", role: "group", "aria-label": "\u6279\u91CF\u4FEE\u8BA2\u51B3\u5B9A", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", onClick: () => {
      void handleAll("accept");
    }, disabled: !!busy, children: busy === "accept" ? "\u6B63\u5728\u5168\u90E8\u63A5\u53D7\u2026" : "\u5168\u90E8\u63A5\u53D7" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", onClick: () => {
      void handleAll("reject");
    }, disabled: !!busy, children: busy === "reject" ? "\u6B63\u5728\u5168\u90E8\u62D2\u7EDD\u2026" : "\u5168\u90E8\u62D2\u7EDD" }),
    progress && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: progressClassName ?? "jd-muted", children: [
      progress.done,
      "/",
      progress.total
    ] })
  ] });
}
function EditCardsSection({
  pending,
  cards,
  resolvedCount = 0,
  actions,
  containerClassName,
  summaryClassName,
  actionsClassName,
  progressClassName
}) {
  const contextFace = (0, import_react5.useContext)(EditCardsSectionContext);
  const face = actions ?? contextFace;
  if (!Array.isArray(cards) || cards.length === 0) return null;
  if (!face || typeof face.onDecide !== "function" || typeof face.onSave !== "function") return null;
  const pendingRows = Array.isArray(pending) ? pending.filter((row) => row && row.id) : [];
  const summary = pendingRows.length > 0 ? `${pendingRows.length} \u5904\u672A\u51B3\u4FEE\u8BA2` : `${resolvedCount} \u5904\u5DF2\u51B3\u4FEE\u8BA2`;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: containerClassName ?? "jd-edit-cards", "data-edit-cards-section": "", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: summaryClassName ?? "jd-change-meta", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: summary }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BulkEditActions, { pending: pendingRows, face, actionsClassName, progressClassName })
    ] }),
    cards
  ] });
}
var import_react5, import_jsx_runtime, EditCardsSectionContext;
var init_edit_cards_section = __esm({
  "plugins/dsh-engine/docs/client/edit-cards-section.tsx"() {
    init_define_import_meta_env();
    import_react5 = require("react");
    import_jsx_runtime = require("react/jsx-runtime");
    EditCardsSectionContext = (0, import_react5.createContext)(null);
  }
});

// plugins/dsh-engine/docs/client/playbooks.js
var playbooks_exports = {};
__export(playbooks_exports, {
  PLAYBOOK_FORMATS: () => PLAYBOOK_FORMATS,
  PlaybookEditor: () => PlaybookEditor,
  PlaybookPage: () => PlaybookPage,
  PlaybookRuleForm: () => PlaybookRuleForm,
  RulebookDraftPanel: () => RulebookDraftPanel,
  clauseUsageConflict: () => clauseUsageConflict,
  createPlaybookRule: () => createPlaybookRule,
  describeSourceRefs: () => describeSourceRefs,
  movePlaybookRule: () => movePlaybookRule
});
async function playbooksApi(action, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + action, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(response.body);
  if (!response.ok || value.ok === false) throw new Error(value.error || value.message || "\u89C4\u5219\u5E93\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
function movePlaybookRule(content, ruleId, target) {
  const rootRules = content.rules ?? [];
  const rule = [...rootRules, ...content.topics.flatMap((topic) => topic.rules)].find((entry) => entry.id === ruleId);
  const destination = target.topicId === null ? rootRules : content.topics.find((topic) => topic.id === target.topicId)?.rules;
  if (!rule || !destination || target.ruleId === ruleId) return content;
  if (target.ruleId && !destination.some((entry) => entry.id === target.ruleId)) return content;
  const next = destination.filter((entry) => entry.id !== ruleId);
  const index = target.ruleId ? next.findIndex((entry) => entry.id === target.ruleId) + (target.position === "after" ? 1 : 0) : next.length;
  next.splice(index, 0, rule);
  if (next.length === destination.length && next.every((entry, i) => entry === destination[i])) return content;
  return {
    ...content,
    rules: target.topicId === null ? next : rootRules.filter((entry) => entry.id !== ruleId),
    topics: content.topics.map((topic) => ({
      ...topic,
      rules: topic.id === target.topicId ? next : topic.rules.filter((entry) => entry.id !== ruleId)
    }))
  };
}
function createPlaybookRule(index) {
  return {
    id: `rule-${crypto.randomUUID()}`,
    name: `\u65B0\u89C4\u5219 ${index}`,
    // 内容 schema 在首次编辑前也要求 concept。
    concept: "\u63CF\u8FF0\u8FD9\u6761\u89C4\u5219\u8981\u627E\u7684\u5408\u540C\u6761\u6B3E\u3002",
    scope: "clause",
    required: false,
    guidance: "",
    standard: null,
    fallbacks: [],
    unacceptable: [],
    conditions: [],
    actions: [],
    sourceRefs: []
  };
}
function clauseUsageConflict(kind, usage) {
  if (kind === "unacceptable")
    return usage === "illustrative" || usage === "unacceptable" ? null : "\u4E0E\u8BE5\u300C\u4E0D\u53EF\u63A5\u53D7\u300D\u7ACB\u573A\u51B2\u7A81\u3002";
  return usage === "unacceptable" ? "\u4E0E\u8BE5\u300C\u53EF\u63A5\u53D7\u300D\u7ACB\u573A\u51B2\u7A81\u3002" : null;
}
function describeSourceRefs(refs) {
  return refs.map((ref) => {
    const paragraph = /^P(\d+)$/.exec(ref);
    if (paragraph) return `\u6BB5\u843D ${paragraph[1]}`;
    const cell = /^T(\d+)R(\d+)C(\d+)$/.exec(ref);
    if (cell) return `\u8868\u683C ${cell[1]}\uFF0C\u884C ${cell[2]}\uFF0C\u5355\u5143\u683C ${cell[3]}`;
    return ref;
  }).join("\uFF1B");
}
function locateSourceRef(ref) {
  window.dispatchEvent(new CustomEvent("juscite-docs-locate-source", { detail: { sourceRef: ref } }));
}
function Field({ label, help, value, onChange, multiline, rows = 2 }) {
  const id = useRef5(`jb-f-${Math.random().toString(36).slice(2)}`).current;
  return h(
    "div",
    { style: jbField },
    h("label", { htmlFor: id, style: jbLabel }, label),
    multiline ? h("textarea", { id, value, rows, style: { ...jbInput, resize: "vertical" }, onChange: (event) => onChange(event.target.value) }) : h("input", { id, value, style: jbInput, onChange: (event) => onChange(event.target.value) }),
    help ? h("p", { style: jbHelp }, help) : null
  );
}
function SelectField({ label, help, value, options, onChange }) {
  const id = useRef5(`jb-s-${Math.random().toString(36).slice(2)}`).current;
  return h(
    "div",
    { style: jbField },
    h("label", { htmlFor: id, style: jbLabel }, label),
    h(
      "select",
      { id, value, style: jbInput, onChange: (event) => onChange(event.target.value) },
      options.map((option) => h("option", { value: option.value, key: option.value }, option.label))
    ),
    help ? h("p", { style: jbHelp }, help) : null
  );
}
function parseLines(textValue) {
  return textValue.split("\n").map((line) => line.trim()).filter(Boolean);
}
function ConditionsField({ value, onChange }) {
  const [textValue, setTextValue] = useState6(() => value.join("\n"));
  const [synced, setSynced] = useState6(value);
  if (synced !== value) {
    setSynced(value);
    if (parseLines(textValue).join("\n") !== value.join("\n")) setTextValue(value.join("\n"));
  }
  return h(
    "div",
    { style: jbField },
    h("label", { style: jbLabel }, "\u4EC5\u5F53\u6EE1\u8DB3\u4EE5\u4E0B\u6761\u4EF6\u65F6\u9002\u7528"),
    h("textarea", {
      value: textValue,
      rows: 2,
      style: { ...jbInput, resize: "vertical", minHeight: 52 },
      onChange: (event) => {
        setTextValue(event.target.value);
        const next = parseLines(event.target.value);
        if (next.join("\n") !== value.join("\n")) onChange(next);
      }
    }),
    h("p", { style: jbHelp }, "\u6BCF\u884C\u4E00\u4E2A\u6761\u4EF6\u3002\u89C4\u5219\u603B\u662F\u9002\u7528\u65F6\u7559\u7A7A\u3002")
  );
}
function EscalationField({ value, onChange, disabled }) {
  const [rows, setRows] = useState6(value);
  const [synced, setSynced] = useState6(value);
  if (synced !== value) {
    setSynced(value);
    if (!sameActions(savedActions(rows), value)) setRows(value);
  }
  const commit = (next) => {
    setRows(next);
    const saved = savedActions(next);
    if (!sameActions(saved, value)) onChange(saved);
  };
  const addEscalation = () => commit([...rows, { scenario: "", instruction: "" }]);
  if (rows.length === 0)
    return h(
      "div",
      { style: { ...jbCard, textAlign: "center" } },
      h("p", { style: jbHelp }, "\u63CF\u8FF0\u5BA1\u67E5\u53EF\u80FD\u9047\u5230\u7684\u60C5\u51B5\u53CA\u5C4A\u65F6\u505A\u6CD5\u3002\u300C\u90A3\u4E48\u300D\u586B\u5B8C\u624D\u4F1A\u4FDD\u5B58\u3002"),
      h("button", { style: jbBtn, disabled, onClick: addEscalation }, "+ \u6DFB\u52A0\u5347\u7EA7\u52A8\u4F5C")
    );
  return h(
    "div",
    null,
    rows.map((row, index) => h(
      "fieldset",
      { key: index, style: jbCard },
      h("legend", null, `\u5347\u7EA7 ${index + 1}`),
      h(
        "div",
        { style: { display: "flex", gap: 6, justifyContent: "flex-end", marginBottom: 6 } },
        h("button", { style: jbBtn, disabled, onClick: () => commit([...rows.slice(0, index + 1), { ...row }, ...rows.slice(index + 1)]) }, "\u590D\u5236"),
        h("button", { style: jbBtn, disabled, onClick: () => commit(rows.filter((_, i) => i !== index)) }, "\u5220\u9664")
      ),
      h(Field, { label: "\u5F53", value: row.scenario, onChange: (scenario) => commit(rows.map((r, i) => i === index ? { ...r, scenario } : r)) }),
      h(Field, { label: "\u90A3\u4E48", value: row.instruction, onChange: (instruction) => commit(rows.map((r, i) => i === index ? { ...r, instruction } : r)), multiline: true })
    )),
    h("button", { style: jbBtn, disabled, onClick: addEscalation }, "+ \u6DFB\u52A0\u5347\u7EA7\u52A8\u4F5C")
  );
}
function PositionGroup({ kind, rule, onChange, onUndoableChange, disabled }) {
  const group = POSITION_GROUPS[kind];
  const positions = positionsOf(rule, kind);
  const canAdd = kind !== "standard" || positions.length === 0;
  const setPositions = (next) => onChange(withPositions(rule, kind, next));
  const removePosition = (index) => {
    const removed = positions[index];
    const next = withPositions(rule, kind, positions.filter((_, i) => i !== index));
    if (!removed.criteria.trim() && removed.sampleClauses.length === 0) {
      onChange(next);
      return;
    }
    onUndoableChange(next, `\u5DF2\u5220\u9664${positionLabel(kind, index)}\u3002`, (latest) => {
      const current = positionsOf(latest, kind);
      if (kind === "standard" && current.length) return latest;
      return withPositions(latest, kind, insertAt(current, index, removed));
    });
  };
  const movePosition = (index, offset) => {
    const next = [...positions];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setPositions(next);
  };
  const removeClause = (positionIndex, clauseIndex) => {
    const position = positions[positionIndex];
    const removed = position.sampleClauses[clauseIndex];
    const next = withPositions(rule, kind, positions.map((entry, i) => i === positionIndex ? { ...entry, sampleClauses: entry.sampleClauses.filter((_, j) => j !== clauseIndex) } : entry));
    if (!removed.text.trim()) {
      onChange(next);
      return;
    }
    onUndoableChange(next, `\u5DF2\u4ECE${positionLabel(kind, positionIndex)}\u5220\u9664\u6761\u6B3E ${clauseIndex + 1}\u3002`, (latest) => {
      const current = positionsOf(latest, kind);
      if (!current[positionIndex]) return latest;
      return withPositions(latest, kind, current.map((entry, i) => i === positionIndex ? { ...entry, sampleClauses: insertAt(entry.sampleClauses, clauseIndex, removed) } : entry));
    });
  };
  return h(
    "section",
    { style: { ...jbCard, background: "rgba(127,127,127,0.06)" } },
    h(
      "div",
      { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 } },
      h(
        "h4",
        { style: { display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, margin: "0 0 6px" } },
        h("span", { style: { width: 8, height: 8, borderRadius: "50%", background: group.dot, display: "inline-block" } }),
        group.title
      ),
      canAdd && h("button", { style: jbBtn, disabled, onClick: () => setPositions([...positions, { name: group.label, criteria: "", sampleClauses: [] }]) }, "+ \u6DFB\u52A0")
    ),
    positions.length === 0 ? h("p", { style: jbHelp }, group.empty) : positions.map((position, index) => h(
      "div",
      { key: index, style: { ...jbCard, marginBottom: 8 } },
      h(
        "div",
        { style: { display: "flex", alignItems: "center", gap: 6 } },
        kind !== "standard" && h("span", { style: { fontSize: 12, color: "var(--ds-text-muted,#5f6368)" } }, `${index + 1}.`),
        h("input", {
          "aria-label": `${positionLabel(kind, index)}\u540D\u79F0`,
          value: position.name,
          placeholder: positionLabel(kind, index),
          style: { ...jbInput, fontWeight: 600 },
          onChange: (event) => onChange(withPositions(rule, kind, positions.map((p2, i) => i === index ? { ...position, name: event.target.value } : p2)))
        }),
        h("button", { style: jbBtn, disabled: disabled || index === 0, onClick: () => movePosition(index, -1) }, "\u2191"),
        h("button", { style: jbBtn, disabled: disabled || index === positions.length - 1, onClick: () => movePosition(index, 1) }, "\u2193"),
        h("button", { style: jbBtn, disabled, onClick: () => removePosition(index) }, "\u5220\u9664")
      ),
      h(Field, { label: "\u5224\u5B9A\u6807\u51C6", value: position.criteria, onChange: (criteria) => setPositions(positions.map((p2, i) => i === index ? { ...position, criteria } : p2)), multiline: true }),
      h(
        "div",
        null,
        h(
          "div",
          { style: { display: "flex", alignItems: "center", justifyContent: "space-between" } },
          h("span", { style: jbLabel }, "\u6837\u4F8B\u6761\u6B3E"),
          h("button", { style: jbBtn, disabled, onClick: () => onChange(withPositions(rule, kind, positions.map((p2, i) => i === index ? { ...position, sampleClauses: [...position.sampleClauses, { text: "", usage: group.usage, sourceRefs: [] }] } : p2))) }, "+ \u6DFB\u52A0\u6761\u6B3E")
        ),
        position.sampleClauses.map((clause, clauseIndex) => {
          const conflict = clauseUsageConflict(kind, clause.usage);
          return h(
            "div",
            { key: clauseIndex, style: { border: "1px solid var(--ds-border,#dadce0)", borderRadius: 6, padding: 8, marginTop: 6 } },
            h(
              "div",
              { style: { display: "flex", alignItems: "center", gap: 6, marginBottom: 4 } },
              h("span", { style: { fontSize: 12, color: "var(--ds-text-muted,#5f6368)" } }, `\u6761\u6B3E ${clauseIndex + 1}`),
              h(
                "select",
                {
                  "aria-label": `\u6761\u6B3E ${clauseIndex + 1} \u7528\u6CD5`,
                  value: clause.usage,
                  style: { ...jbInput, width: "auto" },
                  onChange: (event) => onChange(withPositions(rule, kind, positions.map((p2, i) => i === index ? { ...position, sampleClauses: position.sampleClauses.map((entry, j) => j === clauseIndex ? { ...clause, usage: event.target.value } : entry) } : p2)))
                },
                USAGE_OPTIONS.map((option) => h("option", { value: option.value, key: option.value }, option.label))
              ),
              h("button", { style: jbBtn, "aria-label": `\u5220\u9664\u6761\u6B3E ${clauseIndex + 1}`, disabled, onClick: () => removeClause(index, clauseIndex) }, "\xD7")
            ),
            h("textarea", {
              value: clause.text,
              rows: 3,
              style: { ...jbInput, resize: "vertical" },
              onChange: (event) => onChange(withPositions(rule, kind, positions.map((p2, i) => i === index ? { ...position, sampleClauses: position.sampleClauses.map((entry, j) => j === clauseIndex ? { ...clause, text: event.target.value } : entry) } : p2)))
            }),
            conflict && h("p", { style: { fontSize: 12, color: "#92400e", margin: "4px 0 0" } }, conflict)
          );
        })
      )
    ))
  );
}
function PlaybookRuleForm({ tab, rule, onChange, onUndoableChange, disabled }) {
  if (tab === "positions")
    return h("div", null, ["standard", "fallbacks", "unacceptable"].map((kind) => h(PositionGroup, { key: kind, kind, rule, onChange, onUndoableChange, disabled })));
  if (tab === "escalation")
    return h(EscalationField, { value: rule.actions, onChange: (actions) => onChange({ ...rule, actions }), disabled });
  return h(
    "div",
    null,
    rule.sourceRefs.length > 0 && h(
      "p",
      { style: { ...jbHelp, marginBottom: 8, overflowWrap: "anywhere" } },
      "\u6765\u6E90\uFF1A",
      describeSourceRefs(rule.sourceRefs),
      h("button", { style: { ...jbBtn, marginLeft: 8 }, onClick: () => locateSourceRef(rule.sourceRefs[0]) }, "\u5B9A\u4F4D")
    ),
    h(
      "div",
      { style: { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" } },
      h(SelectField, {
        label: "\u4F5C\u7528\u8303\u56F4",
        value: rule.scope,
        onChange: (scope) => onChange({ ...rule, scope }),
        options: [{ value: "clause", label: "\u6761\u6B3E" }, { value: "agreement", label: "\u6574\u4EFD\u534F\u8BAE" }],
        help: "\u9009\u62E9\u8FD9\u6761\u89C4\u5219\u9002\u7528\u4E8E\u5355\u4E2A\u6761\u6B3E\u8FD8\u662F\u6574\u4EFD\u534F\u8BAE\u3002"
      }),
      h(SelectField, {
        label: "\u8981\u6C42",
        value: rule.required ? "required" : "optional",
        onChange: (value) => onChange({ ...rule, required: value === "required" }),
        options: [{ value: "optional", label: "\u53EF\u9009" }, { value: "required", label: "\u5FC5\u5907" }],
        help: rule.required ? "\u5408\u540C\u7F3A\u5C11\u8BE5\u6761\u6B3E\u65F6\uFF0C\u5BA1\u67E5\u4F1A\u6807\u8BB0\u7F3A\u5931\u5E76\u5EFA\u8BAE\u8865\u5165\u6761\u6B3E\u3002" : "\u5408\u540C\u7F3A\u5C11\u8BE5\u6761\u6B3E\u65F6\uFF0C\u5BA1\u67E5\u4E0D\u4F5C\u6807\u8BB0\u3002"
      })
    ),
    h(Field, { label: "\u8981\u8BC6\u522B\u7684\u6982\u5FF5", help: "\u63CF\u8FF0\u6761\u6B3E\uFF0C\u4FBF\u4E8E\u5BA1\u67E5\u5728\u4EFB\u4F55\u5408\u540C\u4E2D\u627E\u5230\u5B83\u3002", value: rule.concept, onChange: (concept) => onChange({ ...rule, concept }), multiline: true }),
    h(ConditionsField, { value: rule.conditions, onChange: (conditions) => onChange({ ...rule, conditions }) }),
    h(Field, { label: "\u8865\u5145\u6307\u5F15", help: "\u5BA1\u67E5\u5728\u8FD9\u6761\u89C4\u5219\u4E0A\u5E94\u91C7\u7528\u7684\u80CC\u666F\u6216\u4F18\u5148\u7EA7\u3002", value: rule.guidance, onChange: (guidance) => onChange({ ...rule, guidance }), multiline: true })
  );
}
function useUndoNotice() {
  const [notice, setNotice] = useState6(null);
  const timer = useRef5(null);
  const show = useCallback((message, undo) => {
    if (timer.current) clearTimeout(timer.current);
    setNotice({ message, undo });
    timer.current = setTimeout(() => setNotice(null), 8e3);
  }, []);
  useEffect5(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const dismiss = () => {
    if (timer.current) clearTimeout(timer.current);
    setNotice(null);
  };
  return { notice, show, dismiss };
}
function usePlaybookAutosave(onSaved) {
  const [status2, setStatus] = useState6("idle");
  const pending = useRef5(/* @__PURE__ */ new Map());
  const running = useRef5(null);
  const timer = useRef5(null);
  const savedCallback = useRef5(onSaved);
  useEffect5(() => {
    savedCallback.current = onSaved;
  }, [onSaved]);
  useEffect5(() => {
    if (status2 !== "saved") return;
    const timeout = setTimeout(() => setStatus("idle"), 2e3);
    return () => clearTimeout(timeout);
  }, [status2]);
  const flush = useCallback(function flush2() {
    if (timer.current) clearTimeout(timer.current);
    if (running.current) return running.current;
    if (!pending.current.size) return Promise.resolve(true);
    setStatus("saving");
    running.current = (async () => {
      try {
        while (pending.current.size) {
          const change = pending.current.values().next().value;
          const saved = await playbooksApi("playbooks/save", { id: change.id, content: change.content, expectedRevision: change.expectedRevision });
          if (pending.current.get(change.id) === change) {
            pending.current.delete(change.id);
            savedCallback.current(saved);
          }
        }
        setStatus("saved");
        return true;
      } catch (error) {
        setStatus("error");
        return false;
      } finally {
        running.current = null;
      }
    })();
    return running.current;
  }, []);
  const schedule = useCallback((change) => {
    pending.current.set(change.id, change);
    setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flush();
    }, 800);
  }, [flush]);
  const cancel = useCallback((id) => {
    if (!pending.current.delete(id) || pending.current.size) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!running.current) setStatus("idle");
  }, []);
  return { status: status2, schedule, flush, cancel, resetStatus: () => setStatus("idle") };
}
function ruleDisplayName(rule) {
  return rule.name.trim() || "\u672A\u547D\u540D\u89C4\u5219";
}
function PlaybookEditor({ content, onChange, selectedRuleId, onSelectRule, disabled }) {
  const [expandedTopics, setExpandedTopics] = useState6(() => new Set(content.topics.map((topic) => topic.id)));
  const [ruleTab, setRuleTab] = useState6("details");
  const ungroupedRules = content.rules ?? [];
  const rules = [...ungroupedRules, ...content.topics.flatMap((topic) => topic.rules)];
  const selectedRule = rules.find((rule) => rule.id === selectedRuleId) ?? rules[0];
  const { notice, show, dismiss } = useUndoNotice();
  const addRule = (topicId) => {
    if (disabled) return;
    const rule = createPlaybookRule(rules.length + 1);
    onChange({
      ...content,
      rules: topicId ? ungroupedRules : [...ungroupedRules, rule],
      topics: topicId ? content.topics.map((topic) => topic.id === topicId ? { ...topic, rules: [...topic.rules, rule] } : topic) : content.topics
    });
    if (topicId) setExpandedTopics((current) => /* @__PURE__ */ new Set([...current, topicId]));
    onSelectRule(rule.id);
  };
  const addTopic = () => {
    if (disabled) return;
    const id = `topic-${crypto.randomUUID()}`;
    onChange({ ...content, topics: [...content.topics, { id, name: "\u65B0\u4E3B\u9898", rules: [] }] });
    setExpandedTopics((current) => /* @__PURE__ */ new Set([...current, id]));
  };
  const moveRule = (ruleId, target) => {
    if (disabled) return;
    const next = movePlaybookRule(content, ruleId, target);
    if (next === content) return;
    onChange(next);
    onSelectRule(ruleId);
    if (target.topicId) setExpandedTopics((current) => /* @__PURE__ */ new Set([...current, target.topicId]));
  };
  const deleteRule = (ruleId) => {
    if (disabled) return;
    const remainingRules = ungroupedRules.filter((rule) => rule.id !== ruleId);
    const topics = content.topics.map((topic) => ({ ...topic, rules: topic.rules.filter((rule) => rule.id !== ruleId) }));
    onChange({ ...content, rules: remainingRules, topics });
    if (selectedRule?.id !== ruleId) return;
    const nextTopic = topics.find((topic) => topic.rules.length > 0);
    onSelectRule(remainingRules[0]?.id ?? nextTopic?.rules[0]?.id ?? null);
  };
  const duplicateRule = (ruleId) => {
    if (disabled) return;
    const source = rules.find((rule) => rule.id === ruleId);
    if (!source) return;
    const copy = { ...JSON.parse(JSON.stringify(source)), id: `rule-${crypto.randomUUID()}`, name: `${ruleDisplayName(source)}\uFF08\u526F\u672C\uFF09` };
    const insertCopy = (siblings) => siblings.flatMap((rule) => rule.id === ruleId ? [rule, copy] : [rule]);
    onChange({ ...content, rules: insertCopy(ungroupedRules), topics: content.topics.map((topic2) => ({ ...topic2, rules: insertCopy(topic2.rules) })) });
    const topic = content.topics.find((entry) => entry.rules.some((rule) => rule.id === ruleId));
    if (topic) setExpandedTopics((current) => /* @__PURE__ */ new Set([...current, topic.id]));
    onSelectRule(copy.id);
  };
  const removeTopic = (topicId) => {
    if (disabled) return;
    const topic = content.topics.find((entry) => entry.id === topicId);
    if (!topic) return;
    onChange({ ...content, rules: [...ungroupedRules, ...topic.rules], topics: content.topics.filter((entry) => entry.id !== topicId) });
  };
  const moveOutOfTopic = (ruleId) => moveRule(ruleId, { topicId: null });
  const replaceRule = (next) => onChange({
    ...content,
    rules: ungroupedRules.map((rule) => rule.id === next.id ? next : rule),
    topics: content.topics.map((topic) => ({ ...topic, rules: topic.rules.map((rule) => rule.id === next.id ? next : rule) }))
  });
  const latest = useRef5({ content, onChange, onSelectRule, disabled });
  useEffect5(() => {
    latest.current = { content, onChange, onSelectRule, disabled };
  });
  const updateRule = (ruleId, recipe) => {
    const current = latest.current;
    if (current.disabled) return;
    let found = false;
    const apply3 = (list) => list.map((rule) => {
      if (rule.id !== ruleId) return rule;
      found = true;
      return recipe(rule);
    });
    const next = {
      ...current.content,
      rules: apply3(current.content.rules ?? []),
      topics: current.content.topics.map((topic) => ({ ...topic, rules: apply3(topic.rules) }))
    };
    if (!found) return;
    current.onChange(next);
    current.onSelectRule(ruleId);
  };
  const replaceRuleWithUndo = (next, message, undo) => {
    replaceRule(next);
    show(message, () => {
      updateRule(next.id, undo);
      setRuleTab("positions");
    });
  };
  const ruleButton = (rule, topicId = null) => h(
    "div",
    { key: rule.id, style: { display: "flex", alignItems: "center", gap: 4 } },
    h("button", {
      type: "button",
      "aria-pressed": selectedRule?.id === rule.id,
      title: ruleDisplayName(rule),
      style: {
        ...jbBtn,
        flex: 1,
        minWidth: 0,
        textAlign: "left",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        background: selectedRule?.id === rule.id ? "var(--ds-surface-subtle, #e8eaed)" : void 0,
        paddingLeft: topicId ? 20 : 8
      },
      disabled,
      onClick: () => onSelectRule(rule.id),
      draggable: !disabled,
      onDragStart: (event) => {
        event.dataTransfer.setData("application/x-juscite-playbook-rule", rule.id);
        event.dataTransfer.effectAllowed = "move";
      }
    }),
    h(
      "span",
      { style: { display: "flex", gap: 2 } },
      h("button", { style: { ...jbBtn, padding: "2px 5px" }, title: "\u590D\u5236\u89C4\u5219", disabled, onClick: () => duplicateRule(rule.id) }, "\u29C9"),
      topicId && h("button", { style: { ...jbBtn, padding: "2px 5px" }, title: "\u79FB\u51FA\u4E3B\u9898", disabled, onClick: () => moveOutOfTopic(rule.id) }, "\u2934"),
      h("button", { style: { ...jbBtn, padding: "2px 5px" }, title: "\u5220\u9664\u89C4\u5219", disabled, onClick: () => deleteRule(rule.id) }, "\u{1F5D1}")
    )
  );
  return h(
    "div",
    null,
    notice && h(
      "div",
      { role: "status", style: { display: "flex", alignItems: "center", gap: 8, fontSize: 13, padding: "6px 10px", marginBottom: 8, background: "var(--ds-surface-subtle, #e8eaed)", borderLeft: "3px solid var(--ds-accent, #1a73e8)", borderRadius: 4 } },
      h("span", null, notice.message),
      h("button", { style: jbBtn, onClick: () => {
        notice.undo();
        dismiss();
      } }, "\u64A4\u9500"),
      h("button", { style: jbBtn, onClick: dismiss }, "\u77E5\u9053\u4E86")
    ),
    h(
      "div",
      { style: jbPane },
      h(
        "section",
        {
          "aria-label": "\u4E3B\u9898\u4E0E\u89C4\u5219",
          onDragOver: (event) => {
            if (event.dataTransfer.types.includes("application/x-juscite-playbook-rule")) event.preventDefault();
          },
          onDrop: (event) => {
            const id = event.dataTransfer.getData("application/x-juscite-playbook-rule");
            if (id) moveRule(id, { topicId: null });
          },
          style: { border: "1px solid var(--ds-border,#dadce0)", borderRadius: 8, padding: 10, maxHeight: 520, overflow: "auto" }
        },
        h(
          "div",
          { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 } },
          h("h2", { style: { fontSize: 13, margin: 0 } }, "\u89C4\u5219"),
          h(
            "span",
            { style: { display: "flex", gap: 4 } },
            h("button", { style: jbBtn, disabled, onClick: () => addRule() }, "+ \u89C4\u5219"),
            h("button", { style: jbBtn, disabled, onClick: addTopic }, "+ \u4E3B\u9898")
          )
        ),
        rules.length === 0 && content.topics.length === 0 && h("p", { style: jbHelp }, "\u6DFB\u52A0\u4E00\u6761\u89C4\u5219\u5F00\u59CB\u3002"),
        ungroupedRules.map((rule) => ruleButton(rule)),
        content.topics.map((topic) => h(
          "div",
          { key: topic.id, style: { marginTop: 6 } },
          h(
            "div",
            { style: { display: "flex", alignItems: "center", gap: 4 } },
            h(
              "button",
              {
                style: { ...jbBtn, padding: "2px 6px" },
                "aria-expanded": expandedTopics.has(topic.id),
                onClick: () => setExpandedTopics((current) => {
                  const next = new Set(current);
                  if (next.has(topic.id)) next.delete(topic.id);
                  else next.add(topic.id);
                  return next;
                })
              },
              expandedTopics.has(topic.id) ? "\u25BE" : "\u25B8"
            ),
            h("input", {
              value: topic.name,
              "aria-label": "\u4E3B\u9898\u540D\u79F0",
              disabled,
              style: { ...jbInput, fontWeight: 600 },
              onChange: (event) => onChange({ ...content, topics: content.topics.map((item) => item.id === topic.id ? { ...item, name: event.target.value } : item) })
            }),
            h("button", { style: { ...jbBtn, padding: "2px 5px" }, title: "\u6DFB\u52A0\u89C4\u5219\u5230\u4E3B\u9898", disabled, onClick: () => addRule(topic.id) }, "+"),
            h("button", { style: { ...jbBtn, padding: "2px 5px" }, title: "\u5220\u9664\u4E3B\u9898\uFF08\u4FDD\u7559\u89C4\u5219\uFF09", disabled, onClick: () => removeTopic(topic.id) }, "\u{1F5D1}")
          ),
          expandedTopics.has(topic.id) && h("div", { style: { marginTop: 4 } }, topic.rules.map((rule) => ruleButton(rule, topic.id)))
        ))
      ),
      h(
        "section",
        { "aria-label": "\u89C4\u5219\u7F16\u8F91\u5668", style: { border: "1px solid var(--ds-border,#dadce0)", borderRadius: 8, padding: 12, maxHeight: 520, overflow: "auto" } },
        selectedRule && h(
          "fieldset",
          { disabled, style: { border: 0, padding: 0, margin: 0 } },
          h(
            "div",
            { style: { display: "flex", alignItems: "start", justifyContent: "space-between", gap: 10 } },
            h(
              "div",
              { style: { minWidth: 0, flex: 1 } },
              h("label", { style: jbLabel }, "\u89C4\u5219"),
              h("textarea", {
                rows: 1,
                value: selectedRule.name,
                placeholder: "\u672A\u547D\u540D\u89C4\u5219",
                style: { ...jbInput, fontSize: 17, resize: "none" },
                onChange: (event) => replaceRule({ ...selectedRule, name: event.target.value.replace(/\s*\n\s*/g, " ") }),
                onKeyDown: (event) => {
                  if (event.key === "Enter") event.preventDefault();
                }
              })
            )
          ),
          h(
            "div",
            { role: "group", "aria-label": "\u89C4\u5219\u5206\u533A", style: { display: "flex", flexWrap: "wrap", gap: 6, margin: "10px 0" } },
            RULE_FORM_TABS.map((tabItem) => h("button", {
              key: tabItem.id,
              style: {
                ...jbBtn,
                fontWeight: ruleTab === tabItem.id ? 700 : 400,
                background: ruleTab === tabItem.id ? "var(--ds-surface-subtle, #e8eaed)" : void 0
              },
              onClick: () => setRuleTab(tabItem.id)
            }, tabItem.label))
          ),
          h(PlaybookRuleForm, {
            key: selectedRule.id,
            tab: ruleTab,
            rule: selectedRule,
            disabled,
            onChange: replaceRule,
            onUndoableChange: replaceRuleWithUndo
          })
        ),
        !selectedRule && h("p", { style: jbHelp }, disabled ? "\u8FD9\u4E2A\u89C4\u5219\u5E93\u8FD8\u6CA1\u6709\u89C4\u5219\u3002" : "\u6DFB\u52A0\u4E00\u6761\u89C4\u5219\u5F00\u59CB\u6784\u5EFA\u89C4\u5219\u5E93\u3002")
      )
    )
  );
}
function RulebookDraftPanel({ documents, onSaved }) {
  const [form, setForm] = useState6({ documentType: "\u5408\u540C", sampleDocumentId: "", revision: "", count: 8, extraRequirements: "" });
  const [draft, setDraft] = useState6(null);
  const [busy, setBusy] = useState6(false);
  const [error, setError] = useState6("");
  const [notice, setNotice] = useState6("");
  const generate = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await playbooksApi("rulebooks/generate", {
        documentType: form.documentType,
        ...form.sampleDocumentId ? { sampleDocumentId: form.sampleDocumentId, revision: form.revision === "" ? void 0 : Number(form.revision) } : {},
        count: Number(form.count) || 8,
        extraRequirements: form.extraRequirements
      });
      setDraft(result);
      setNotice(result.notice || "");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  const patchFaq = (index, patch) => setDraft((current) => ({ ...current, faqs: current.faqs.map((faq, i) => i === index ? { ...faq, ...patch } : faq) }));
  const confirm2 = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await playbooksApi("rulebooks/confirm", { draftId: draft.draftId, title: draft.title, faqs: draft.faqs });
      setNotice(`\u5DF2\u4FDD\u5B58\u4E3A\u89C4\u5219\u5E93\u300C${result.playbook.name}\u300D\uFF08id=${result.playbook.id}\uFF09\uFF0C\u5217\u53EF\u88AB run_playbook \u6D88\u8D39\u3002`);
      setDraft(null);
      if (onSaved) onSaved(result.playbook);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  return h(
    "section",
    { "aria-label": "\u89C4\u5219\u7C3F\u751F\u6210", style: jbCard },
    h("h3", { style: { fontSize: 14, margin: "0 0 8px" } }, "\u89C4\u5219\u7C3F\u751F\u6210\uFF08\u65E0\u6307\u5357\u65F6\u4ECE\u6837\u4F8B\u6587\u6863\u8D77\u8349\uFF09"),
    h(
      "div",
      { style: { display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" } },
      h(Field, { label: "\u6587\u4E66\u7C7B\u578B", value: form.documentType, onChange: (documentType) => setForm({ ...form, documentType }) }),
      h(
        "div",
        { style: jbField },
        h("label", { style: jbLabel }, "\u6837\u672C\u6587\u4E66\uFF08\u53EF\u9009\uFF09"),
        h(
          "select",
          { value: form.sampleDocumentId, style: jbInput, onChange: (event) => setForm({ ...form, sampleDocumentId: event.target.value }) },
          h("option", { value: "" }, "\u4E0D\u4F7F\u7528\u6837\u672C"),
          documents.map((item) => h("option", { value: item.id, key: item.id }, item.title + (item.revision ? ` \xB7 V${item.revision}` : "")))
        )
      ),
      h(Field, { label: "\u6837\u672C\u7248\u672C\uFF08\u53EF\u9009\uFF09", value: form.revision, onChange: (revision) => setForm({ ...form, revision }) }),
      h(Field, { label: "\u6761\u76EE\u6570\uFF081\u201350\uFF09", value: String(form.count), onChange: (count) => setForm({ ...form, count }) }),
      h(Field, { label: "\u9644\u52A0\u8981\u6C42\uFF08\u53EF\u9009\uFF09", value: form.extraRequirements, onChange: (extraRequirements) => setForm({ ...form, extraRequirements }) })
    ),
    h(
      "div",
      { style: { display: "flex", gap: 8, alignItems: "center" } },
      h("button", { style: jbBtn, disabled: busy, onClick: generate }, busy ? "\u751F\u6210\u4E2D\u2026" : "\u751F\u6210\u8349\u7A3F"),
      draft && h("button", { style: jbBtn, disabled: busy, onClick: confirm2 }, "\u786E\u8BA4\u4FDD\u5B58\u4E3A\u89C4\u5219\u5E93"),
      draft && h("button", { style: jbBtn, disabled: busy, onClick: () => setDraft(null) }, "\u4E22\u5F03\u8349\u7A3F")
    ),
    error && h("p", { className: "jd-error", role: "alert", style: { marginTop: 8 } }, error),
    notice && h("p", { className: "jd-notice", role: "status", style: { marginTop: 8 } }, notice),
    draft && h(
      "div",
      { style: { marginTop: 10 } },
      h(
        "p",
        { style: jbHelp },
        `\u8349\u7A3F ${draft.draftId} \xB7 source=${draft.source} \xB7 \u6761\u76EE ${draft.faqs.length}`,
        draft.sample_range && draft.sample_range.total > 0 ? ` \xB7 \u6837\u672C\u8BFB\u53D6 0-${draft.sample_range.used} / ${draft.sample_range.total} \u5B57\u7B26\uFF08\u8D85\u51FA\u90E8\u5206\u672A\u8BFB\u53D6\uFF09` : " \xB7 \u65E0\u6837\u672C"
      ),
      h(Field, { label: "\u89C4\u5219\u7C3F\u6807\u9898", value: draft.title, onChange: (title) => setDraft((current) => ({ ...current, title })) }),
      draft.faqs.map((faq, index) => h(
        "fieldset",
        { key: faq.id, style: { ...jbCard, marginBottom: 8 } },
        h("legend", null, `\u6761\u76EE ${index + 1}${faq.formatWasUnknown ? "\uFF08\u672A\u77E5\u683C\u5F0F\u5DF2\u56DE\u9000\u4E3A\u6587\u672C\uFF0C\u53EF\u7F16\u8F91\uFF09" : ""}`),
        h(
          "div",
          { style: { display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" } },
          h(Field, { label: "\u95EE\u9898", value: faq.question, onChange: (question) => patchFaq(index, { question }) }),
          h(Field, { label: "\u5217\u540D\uFF08\u4E2D\u6587\u4E0D\u622A\u65AD\uFF09", value: faq.column_name, onChange: (column_name) => patchFaq(index, { column_name }) }),
          h(
            "div",
            { style: jbField },
            h("label", { style: jbLabel }, "\u683C\u5F0F"),
            h(
              "select",
              { value: faq.format, style: jbInput, onChange: (event) => patchFaq(index, { format: event.target.value }) },
              FORMATS.map((formatItem) => h("option", { value: formatItem, key: formatItem }, formatItem))
            )
          ),
          h(
            "div",
            { style: jbField },
            h("label", { style: jbLabel }, "\u4E25\u91CD\u5EA6"),
            h(
              "select",
              { value: faq.severity, style: jbInput, onChange: (event) => patchFaq(index, { severity: event.target.value }) },
              ["info", "warning", "error"].map((severity) => h("option", { value: severity, key: severity }, severity))
            )
          ),
          h(Field, { label: "\u7C7B\u522B", value: faq.category, onChange: (category) => patchFaq(index, { category }) }),
          h(Field, { label: "tags\uFF08\u9017\u53F7\u5206\u9694\uFF09", value: (faq.tags || []).join(", "), onChange: (value) => patchFaq(index, { tags: value.split(",").map((tag) => tag.trim()).filter(Boolean) }) })
        ),
        h(Field, { label: "prompt", value: faq.prompt, onChange: (prompt2) => patchFaq(index, { prompt: prompt2 }), multiline: true }),
        h(Field, { label: "rationale", value: faq.rationale, onChange: (rationale) => patchFaq(index, { rationale }), multiline: true })
      ))
    )
  );
}
function PlaybookPage() {
  const [items, setItems] = useState6([]);
  const [documents, setDocuments] = useState6([]);
  const [selected, setSelected] = useState6(null);
  const [notice, setNotice] = useState6(""), [error, setError] = useState6("");
  const [busy, setBusy] = useState6(false);
  const [importForm, setImportForm] = useState6({ documentId: "", revision: "", name: "" });
  const [importJob, setImportJob] = useState6(null);
  const [runForm, setRunForm] = useState6({ playbookId: "", documentId: "", reviewMode: "strict", reviewScope: "full" });
  const [runJob, setRunJob] = useState6(null);
  const [runs, setRuns] = useState6([]);
  const [showRulebook, setShowRulebook] = useState6(false);
  const autosave = usePlaybookAutosave((saved) => {
    setSelected((current) => current && current.id === saved.id ? saved : current);
    setItems((current) => current.map((item) => item.id === saved.id ? saved : item));
  });
  const refresh = useCallback(async () => {
    const [list, docs] = await Promise.all([playbooksApi("playbooks/list"), playbooksApi("documents")]);
    setItems(list);
    setDocuments((docs.documents || []).filter((item) => /\.docx$/i.test(item.attachment_path || item.title || "") || item.docx_available));
    return list;
  }, []);
  useEffect5(() => {
    refresh().catch((failure) => setError(failure.message));
  }, [refresh]);
  const pollImport = async (importId) => {
    for (; ; ) {
      const row = await playbooksApi("playbooks/import?id=" + encodeURIComponent(importId));
      if (row.status !== "running") return row;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  };
  const doImport = async (replaceId) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (importForm.revision !== "" && importForm.revision !== void 0) {
      }
      const started = await playbooksApi("playbooks/import-compile", {
        documentId: importForm.documentId,
        ...importForm.revision !== "" ? { revision: Number(importForm.revision) } : {},
        ...importForm.name.trim() ? { name: importForm.name.trim() } : {},
        ...replaceId ? { playbookId: replaceId } : {}
      });
      setImportJob(started.import);
      const finished = await pollImport(started.import.id);
      setImportJob(finished);
      if (finished.status === "completed") {
        setNotice(finished.error ? `\u5BFC\u5165\u5B8C\u6210\u4F46\u6709\u63D0\u793A\uFF1A${finished.error}` : `\u7F16\u8BD1\u5B8C\u6210\uFF1A${started.playbook?.name || finished.name || ""}`);
        if (started.playbook) {
          setSelected(started.playbook);
          setItems(await refresh());
        }
      } else {
        setError(`\u5BFC\u5165\u5931\u8D25\uFF08${finished.stage}\uFF09\uFF1A${finished.error || "\u672A\u77E5\u539F\u56E0"}\uFF1B\u672A\u53D1\u5E03\u4EFB\u4F55\u89C4\u5219\u3002`);
      }
      setImportJob(null);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  const pollRun = async (runId) => {
    for (; ; ) {
      const row = await playbooksApi("playbooks/status?runId=" + encodeURIComponent(runId));
      if (row.status !== "running") return row;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  };
  const doRun = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const run = await playbooksApi("playbooks/run", {
        playbookId: runForm.playbookId,
        documentId: runForm.documentId,
        reviewMode: runForm.reviewMode,
        reviewScope: runForm.reviewScope
      });
      setRunJob(run);
      const finished = await pollRun(run.id);
      setRunJob(finished);
      setNotice(finished.status === "completed" ? `\u5BA1\u67E5\u5B8C\u6210\uFF1A${finished.findings.length} \u6761\u53D1\u73B0${finished.editedRevision ? `\uFF0C\u539F\u751F\u4FEE\u8BA2\u5DF2\u5199\u5165 V${finished.editedRevision}\uFF08\u63A5\u53D7/\u62D2\u7EDD\u8D70\u6587\u4E66\u8D77\u8349\u9875\u4FEE\u8BA2\u533A\uFF09` : "\uFF0C\u672A\u5199\u6587\u4E66"}` : `\u5BA1\u67E5${finished.status}\uFF1A${finished.error || ""}`);
      setRuns(await playbooksApi("playbooks/runs?playbookId=" + encodeURIComponent(runForm.playbookId)).then((value) => value.items));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };
  const editing = selected && selected.canEdit && !busy;
  const changeContent = (next) => {
    setSelected((current) => {
      if (!current) return current;
      const updated = { ...current, content: next };
      autosave.schedule({ id: current.id, content: next, expectedRevision: current.revision });
      return updated;
    });
  };
  const findingBadge = { not_applicable: "\u4E0D\u9002\u7528", acceptable: "\u53EF\u63A5\u53D7", needs_review: "\u9700\u590D\u6838", unacceptable: "\u4E0D\u53EF\u63A5\u53D7", missing_required: "\u7F3A\u5931\u5FC5\u5907", outside_scope: "\u8D85\u51FA\u8303\u56F4" };
  const findingColor = { unacceptable: "#a13f3f", missing_required: "#92400e", needs_review: "#92400e", acceptable: "#277244", not_applicable: "#5f6368", outside_scope: "#5f6368" };
  return h(
    "div",
    { className: "jd-page", "data-playbook-page": true },
    h(
      "header",
      { className: "jd-header" },
      h(
        "div",
        null,
        h("h1", null, "\u89C4\u5219\u5E93\uFF08Playbook\uFF09"),
        h("p", { className: "jd-muted" }, "\u5BFC\u5165\u4E2D\u6587\u5BA1\u67E5\u6307\u5357\u7F16\u8BD1\u4E3A\u7ED3\u6784\u5316\u89C4\u5219\uFF1B\u5BF9\u6587\u4E66\u53D1\u8D77\u9010\u89C4\u5219\u5BA1\u67E5\uFF1B\u65E0\u6307\u5357\u65F6\u4ECE\u6837\u4F8B\u6587\u6863\u751F\u6210\u89C4\u5219\u7C3F\u3002\u8DE8\u4EBA\u5206\u4EAB\u672A\u914D\u7F6E\u8FDC\u7AEF\u534F\u4F5C\uFF0C\u4EC5\u672C\u673A\u53EF\u7528\u3002")
      ),
      h(
        "div",
        { className: "jd-actions" },
        h("button", { style: jbBtn, onClick: () => setShowRulebook((current) => !current) }, showRulebook ? "\u6536\u8D77\u89C4\u5219\u7C3F\u751F\u6210" : "\u89C4\u5219\u7C3F\u751F\u6210")
      )
    ),
    error && h("p", { className: "jd-error", role: "alert" }, error),
    notice && h("p", { className: "jd-notice", role: "status" }, notice),
    showRulebook && h(RulebookDraftPanel, { documents, onSaved: () => refresh().catch(() => {
    }) }),
    h(
      "section",
      { "aria-label": "\u5BFC\u5165\u6307\u5357\u7F16\u8BD1", style: jbCard },
      h("h3", { style: { fontSize: 14, margin: "0 0 8px" } }, "\u5BFC\u5165\u6307\u5357\u7F16\u8BD1"),
      h(
        "div",
        { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" } },
        h(
          "select",
          {
            value: importForm.documentId,
            style: { ...jbInput, maxWidth: 280 },
            disabled: busy,
            onChange: (event) => setImportForm({ ...importForm, documentId: event.target.value })
          },
          h("option", { value: "" }, "\u9009\u62E9\u6307\u5357 DOCX\uFF08\u6E90\u6BB5\u6807\u8BB0 P1/T2R3C1\uFF09"),
          documents.map((item) => h("option", { value: item.id, key: item.id }, item.title))
        ),
        h("input", {
          value: importForm.revision,
          placeholder: "\u7248\u672C\uFF08\u9ED8\u8BA4\u6700\u65B0\uFF09",
          "aria-label": "\u6307\u5357\u7248\u672C",
          disabled: busy,
          style: { ...jbInput, width: 130 },
          onChange: (event) => setImportForm({ ...importForm, revision: event.target.value })
        }),
        h("input", {
          value: importForm.name,
          placeholder: "\u89C4\u5219\u5E93\u540D\uFF08\u53EF\u9009\uFF09",
          "aria-label": "\u89C4\u5219\u5E93\u540D",
          disabled: busy,
          style: { ...jbInput, width: 180 },
          onChange: (event) => setImportForm({ ...importForm, name: event.target.value })
        }),
        h("button", { style: jbBtn, disabled: busy || !importForm.documentId, onClick: () => doImport(false) }, "\u7F16\u8BD1\u4E3A\u65B0\u89C4\u5219\u5E93"),
        selected && selected.canManageAccess && h("button", { style: jbBtn, disabled: busy || !importForm.documentId, onClick: () => doImport(selected.id) }, `\u66FF\u6362\u300C${selected.name}\u300D\u5185\u5BB9`)
      ),
      importJob && h("p", { style: jbHelp }, `\u5BFC\u5165 ${importJob.id} \u8FDB\u884C\u4E2D\uFF1A${importJob.stage}\u2026`)
    ),
    h(
      "section",
      { "aria-label": "\u8FD0\u884C\u5BA1\u67E5", style: jbCard },
      h("h3", { style: { fontSize: 14, margin: "0 0 8px" } }, "\u8FD0\u884C\u5BA1\u67E5"),
      h(
        "div",
        { style: { display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" } },
        h(
          "select",
          {
            value: runForm.playbookId,
            style: { ...jbInput, maxWidth: 220 },
            disabled: busy,
            onChange: (event) => setRunForm({ ...runForm, playbookId: event.target.value })
          },
          h("option", { value: "" }, "\u9009\u62E9\u89C4\u5219\u5E93"),
          items.map((item) => h("option", { value: item.id, key: item.id }, `${item.name} \xB7 V${item.revision}`))
        ),
        h(
          "select",
          {
            value: runForm.documentId,
            style: { ...jbInput, maxWidth: 220 },
            disabled: busy,
            onChange: (event) => setRunForm({ ...runForm, documentId: event.target.value })
          },
          h("option", { value: "" }, "\u9009\u62E9\u76EE\u6807\u6587\u4E66"),
          documents.map((item) => h("option", { value: item.id, key: item.id }, item.title))
        ),
        h(
          "select",
          { value: runForm.reviewMode, disabled: busy, style: { ...jbInput, width: 120 }, onChange: (event) => setRunForm({ ...runForm, reviewMode: event.target.value }) },
          h("option", { value: "strict" }, "strict"),
          h("option", { value: "permissive" }, "permissive")
        ),
        h(
          "select",
          { value: runForm.reviewScope, disabled: busy, style: { ...jbInput, width: 120 }, onChange: (event) => setRunForm({ ...runForm, reviewScope: event.target.value }) },
          h("option", { value: "full" }, "full"),
          h("option", { value: "issues" }, "issues-only")
        ),
        h("button", { style: jbBtn, disabled: busy || !runForm.playbookId || !runForm.documentId, onClick: doRun }, "\u53D1\u8D77\u5BA1\u67E5")
      ),
      runJob && h("p", { style: jbHelp }, `\u5BA1\u67E5 ${runJob.id} \u72B6\u6001\uFF1A${runJob.status}\u2026`)
    ),
    h(
      "section",
      { "aria-label": "\u89C4\u5219\u5E93\u5217\u8868", style: jbCard },
      h("h3", { style: { fontSize: 14, margin: "0 0 8px" } }, "\u89C4\u5219\u5E93 ", h("span", { style: jbHelp }, `\u5171 ${items.length}`)),
      !items.length && h("p", { className: "jd-muted" }, "\u8FD8\u6CA1\u6709\u89C4\u5219\u5E93\u3002\u5148\u5BFC\u5165\u6307\u5357\u7F16\u8BD1\uFF0C\u6216\u7528\u89C4\u5219\u7C3F\u751F\u6210\u8D77\u8349\u3002"),
      h(
        "div",
        { style: { display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 } },
        h("button", { style: jbBtn, disabled: !selected || busy, onClick: () => {
          setSelected(null);
          autosave.cancel(selected?.id);
        } }, "\u5173\u95ED\u7F16\u8F91\u5668"),
        selected && h(
          "button",
          { style: jbBtn, disabled: busy, onClick: async () => {
            try {
              await autosave.flush();
            } catch {
            }
          } },
          `\u4FDD\u5B58\uFF08autosave ${autosave.status === "idle" ? "\u7A7A\u95F2" : autosave.status === "saving" ? "\u4FDD\u5B58\u4E2D" : autosave.status === "saved" ? "\u5DF2\u4FDD\u5B58" : "\u5931\u8D25"}\uFF09`
        )
      ),
      h("ul", { style: { listStyle: "none", padding: 0, margin: 0 } }, items.map((item) => h(
        "li",
        {
          key: item.id,
          style: { padding: "6px 0", borderBottom: "1px solid var(--ds-border,#dadce0)", cursor: "pointer", fontWeight: selected?.id === item.id ? 700 : 400 },
          onClick: () => {
            autosave.flush();
            setSelected(item);
            setRuns([]);
          }
        },
        `${item.name} \xB7 V${item.revision} \xB7 ${item.kind === "rulebook" ? "\u89C4\u5219\u7C3F" : "\u6307\u5357\u7F16\u8BD1"} \xB7 ${item.role}${item.canEdit ? "\uFF08\u53EF\u7F16\u8F91\uFF09" : "\uFF08\u53EA\u8BFB\uFF09"}`,
        h("span", { style: jbHelp }, ` \u89C4\u5219 ${(item.content?.rules || []).length}\uFF0C\u4E3B\u9898 ${(item.content?.topics || []).length}\uFF0C\u6765\u6E90 ${item.sourceDocumentId ? `doc ${item.sourceDocumentId}@${item.sourceRevision}` : item.source || "\u624B\u52A8"}`)
      )))
    ),
    selected && h(
      "section",
      { "aria-label": "\u89C4\u5219\u5E93\u7F16\u8F91\u5668", "data-playbook-editor": true, style: jbCard },
      h(
        "h3",
        { style: { fontSize: 14, margin: "0 0 8px" } },
        `\u7F16\u8F91\uFF1A${selected.name} \xB7 V${selected.revision}`,
        h("span", { style: jbHelp }, selected.canEdit ? "\uFF08\u7F16\u8F91\u4E2D\uFF0Cautosave \u4E32\u884C\u4FDD\u5B58\uFF09" : "\uFF08\u53EA\u8BFB\u6D4F\u89C8\uFF09")
      ),
      h(PlaybookEditor, {
        key: selected.id + ":" + selected.revision,
        content: selected.content,
        disabled: !editing,
        selectedRuleId: null,
        onSelectRule: () => {
        },
        onChange: changeContent
      })
    ),
    runs.length > 0 && h(
      "section",
      { "aria-label": "\u5BA1\u67E5\u5386\u53F2", style: jbCard },
      h("h3", { style: { fontSize: 14, margin: "0 0 8px" } }, "\u5BA1\u67E5\u5386\u53F2"),
      runs.map((run) => h(
        "article",
        { key: run.id, className: "jd-change" },
        h(
          "div",
          { className: "jd-change-meta" },
          h("strong", null, `${run.reviewScope} \xB7 ${run.reviewMode}`),
          h("span", null, `${run.status}${run.editedRevision ? ` \xB7 V${run.editedRevision}` : ""}`)
        ),
        run.error && h("p", null, run.error),
        run.summary && h("p", null, run.summary),
        run.findings.map((finding) => h(
          "div",
          { key: finding.id, style: { borderTop: "1px solid var(--ds-border,#dadce0)", paddingTop: 6, marginTop: 6 } },
          h("strong", { style: { color: findingColor[finding.status] || void 0 } }, `${findingBadge[finding.status] || finding.status} \xB7 ${finding.ruleName}`),
          finding.location && h("div", { className: "jd-change-loc" }, finding.location),
          finding.quote && h("p", null, "\u5F15\u6587\uFF1A", finding.quote),
          h("p", null, finding.analysis),
          finding.suggestedText && h("p", null, "\u5EFA\u8BAE\uFF1A", finding.suggestedText),
          finding.insertAfter && h("p", null, "\u63D2\u5165\u4F4D\u7F6E\uFF08\u5176\u540E\uFF09\uFF1A", finding.insertAfter),
          finding.edit && h("p", { style: jbHelp }, `\u539F\u751F\u4FEE\u8BA2 changeIds\uFF1A${(finding.edit.changeIds || []).join("\u3001") || "\uFF08\u672A\u5199\u5165\uFF09"} \xB7 ${finding.edit.status || ""}`)
        ))
      ))
    ),
    h(
      "p",
      { className: "jd-muted", style: { marginTop: 12, fontSize: 12 } },
      "\u89C4\u5219\u5BFC\u5165\u6210\u529F\u4E0D\u7B49\u4E8E\u6CD5\u5F8B\u6709\u6548\u6027\u5DF2\u6838\uFF1B\u89C4\u5219\u7C3F\u751F\u6210\u7684\u5217\u4E0D\u6784\u6210\u73B0\u884C\u6CD5\u8BA4\u8BC1\u3002"
    )
  );
}
var useEffect5, useRef5, useState6, useCallback, API, POSITION_GROUPS, USAGE_OPTIONS, RULE_FORM_TABS, jbField, jbLabel, jbInput, jbHelp, jbBtn, jbCard, savedActions, sameActions, positionsOf, withPositions, insertAt, positionLabel, jbPane, PLAYBOOK_FORMATS;
var init_playbooks = __esm({
  "plugins/dsh-engine/docs/client/playbooks.js"() {
    init_define_import_meta_env();
    ({ useEffect: useEffect5, useRef: useRef5, useState: useState6, useCallback } = require("react"));
    API = "/v1/dsh/plugin-api/api/juscite-docs/";
    POSITION_GROUPS = {
      standard: { dot: "#10b981", title: "\u6807\u51C6\u7ACB\u573A", label: "\u6807\u51C6", empty: "\u6682\u65E0\u3002", usage: "preferred" },
      fallbacks: { dot: "#f59e0b", title: "\u56DE\u9000\u7ACB\u573A", label: "\u56DE\u9000", empty: "\u6682\u65E0\u3002", usage: "illustrative" },
      unacceptable: { dot: "#ef4444", title: "\u4E0D\u53EF\u63A5\u53D7\u7ACB\u573A", label: "\u4E0D\u53EF\u63A5\u53D7", empty: "\u6682\u65E0\u3002", usage: "unacceptable" }
    };
    USAGE_OPTIONS = [
      { value: "illustrative", label: "\u793A\u4F8B" },
      { value: "preferred", label: "\u4F18\u5148" },
      { value: "verbatim", label: "\u9010\u5B57" },
      { value: "accepted", label: "\u65E2\u5F80\u63A5\u53D7" },
      { value: "unacceptable", label: "\u4E0D\u53EF\u63A5\u53D7" }
    ];
    RULE_FORM_TABS = [
      { id: "details", label: "\u6982\u89C8" },
      { id: "positions", label: "\u7ACB\u573A" },
      { id: "escalation", label: "\u5347\u7EA7" }
    ];
    jbField = { marginBottom: 12 };
    jbLabel = { display: "block", fontSize: 12, fontWeight: 600, color: "var(--ds-text-muted, #5f6368)", marginBottom: 4 };
    jbInput = { width: "100%", font: "inherit", fontSize: 13, padding: "6px 8px", border: "1px solid var(--ds-border, #dadce0)", borderRadius: 4, background: "var(--ds-surface-card, #fff)", color: "var(--ds-text, #202124)", boxSizing: "border-box" };
    jbHelp = { fontSize: 12, color: "var(--ds-text-muted, #5f6368)", marginTop: 4, lineHeight: 1.5 };
    jbBtn = { font: "inherit", fontSize: 12, padding: "5px 10px", border: "1px solid var(--ds-border, #dadce0)", borderRadius: 5, background: "var(--ds-surface-card, #fff)", color: "var(--ds-text, #202124)", cursor: "pointer" };
    jbCard = { border: "1px solid var(--ds-border, #dadce0)", borderRadius: 8, padding: 12, marginBottom: 12 };
    savedActions = (rows) => rows.filter((row) => row.instruction.trim());
    sameActions = (a, b) => a.length === b.length && a.every((row, index) => row.scenario === b[index].scenario && row.instruction === b[index].instruction);
    positionsOf = (rule, kind) => kind === "standard" ? rule.standard ? [rule.standard] : [] : rule[kind];
    withPositions = (rule, kind, positions) => kind === "standard" ? { ...rule, standard: positions[0] ?? null } : { ...rule, [kind]: positions };
    insertAt = (items, index, item) => {
      const next = [...items];
      next.splice(Math.min(index, next.length), 0, item);
      return next;
    };
    positionLabel = (kind, index) => kind === "standard" ? POSITION_GROUPS[kind].label : `${POSITION_GROUPS[kind].label} ${index + 1}`;
    jbPane = { display: "grid", gridTemplateColumns: "minmax(220px, 300px) minmax(0, 1fr)", gap: 16, alignItems: "start" };
    PLAYBOOK_FORMATS = ["text", "bulleted_list", "number", "currency", "yes_no", "date", "tag", "percentage"];
  }
});

// plugins/dsh-engine/docs/upstream/doc-heuristics/table-quote-locator.js
var table_quote_locator_exports = {};
__export(table_quote_locator_exports, {
  compactQuote: () => compactQuote,
  interleaves: () => interleaves,
  locateTableQuote: () => locateTableQuote,
  looseComparable: () => looseComparable,
  uniqueRowIndex: () => uniqueRowIndex
});
function compactQuote(text2) {
  return String(text2 ?? "").replace(/\s/g, "").replace(/[“”＂]/g, '"').replace(/[‘’＇]/g, "'");
}
function looseComparable(text2) {
  return compactQuote(text2).replace(/[，。；：、,.;:！？!?（）()【】\[\]]/g, "");
}
function interleaves(quote, cells) {
  if (cells.length < 2 || cells.reduce((sum, cell) => sum + cell.length, 0) !== quote.length) return false;
  if (cells.length > 12 || quote.length > 4e3) return void 0;
  let states = [cells.map(() => 0)], transitions = 0;
  for (let position = 0; position < quote.length; position++) {
    const next = /* @__PURE__ */ new Map();
    for (const state2 of states) for (let cell = 0; cell < cells.length; cell++) {
      if (++transitions > 15e4) return void 0;
      if (cells[cell][state2[cell]] !== quote[position]) continue;
      const advanced = [...state2];
      advanced[cell]++;
      next.set(advanced.join(","), advanced);
      if (next.size > 4096) return void 0;
    }
    if (!next.size) return false;
    states = [...next.values()];
  }
  return true;
}
function locateTableQuote(table, quote) {
  const rows = Array.isArray(table?.rows) ? table.rows : [];
  const compact = compactQuote(quote);
  const loose = looseComparable(quote);
  if (loose.length < 12) return { status: "not_found" };
  const matches = /* @__PURE__ */ new Map();
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    const paragraphs = (row.cells || []).flatMap((cell) => (cell.paragraphs || []).map((p2) => ({
      text: String(p2?.text ?? ""),
      paragraphIndex: Number(p2?.paragraphIndex)
    }))).filter((p2) => Number.isFinite(p2.paragraphIndex));
    for (const [normalize, needle] of [[compactQuote, compact], [looseComparable, loose]]) {
      const cells = (row.cells || []).map((cell) => (cell.paragraphs || []).map((p2) => normalize(p2?.text ?? "")).join("")).filter(Boolean);
      const matched = interleaves(needle, cells);
      if (matched === void 0) return { status: "limit" };
      if (!matched) continue;
      const indexes = paragraphs.filter((p2) => normalize(p2.text) !== "").map((p2) => p2.paragraphIndex);
      if (!indexes.length) continue;
      const first = indexes[0], last = indexes[indexes.length - 1];
      matches.set(`${first}:${last}`, { rowIndex, first, last });
      if (matches.size > 1) return { status: "ambiguous" };
    }
  }
  return matches.size === 1 ? { status: "found", row: [...matches.values()][0] } : { status: "not_found" };
}
function uniqueRowIndex(table, quote) {
  const located = locateTableQuote(table, quote);
  return located.status === "found" ? located.row.rowIndex : null;
}
var init_table_quote_locator = __esm({
  "plugins/dsh-engine/docs/upstream/doc-heuristics/table-quote-locator.js"() {
    init_define_import_meta_env();
  }
});

// plugins/dsh-engine/docs/review-delivery.js
var review_delivery_exports = {};
__export(review_delivery_exports, {
  QUALITY_STAGES: () => QUALITY_STAGES,
  assessConsentGate: () => assessConsentGate,
  assessPiaOutcome: () => assessPiaOutcome,
  attachComplianceManifest: () => attachComplianceManifest,
  attendanceFromInvites: () => attendanceFromInvites,
  buildGroups: () => buildGroups,
  buildNativeInventory: () => buildNativeInventory,
  checkLength: () => checkLength,
  classifyEffect: () => classifyEffect,
  clusterPositions: () => clusterPositions,
  countWords: () => countWords,
  createReviewDeliveryService: () => createReviewDeliveryService,
  memoToMarkdown: () => memoToMarkdown,
  mountReviewDelivery: () => mountReviewDelivery,
  natureOf: () => natureOf,
  onePageTable: () => onePageTable,
  qualityStages: () => qualityStages,
  qualityVerdict: () => qualityVerdict,
  reconcileCounts: () => reconcileCounts,
  reconcileRecipients: () => reconcileRecipients,
  tallyItem: () => tallyItem
});
function countWords(text2) {
  const body = str(text2);
  if (body === "") return 0;
  let words = 0;
  for (const token of body.split(/\s+/)) {
    if (!token) continue;
    let cjk = 0, alnum = 0;
    for (const ch of token) {
      if (CJK_PATTERN.test(ch)) cjk += 1;
      else if (/[\p{L}\p{N}]/u.test(ch)) alnum += 1;
    }
    if (cjk > 0) words += cjk;
    else if (alnum > 0) words += 1;
  }
  return words;
}
function checkLength({ text: text2, channel = "email", limit } = {}) {
  const cap = Number.isInteger(limit) && limit > 0 ? limit : CHANNEL_LENGTH_CAPS[str(channel)] ?? 200;
  const words = countWords(text2);
  return {
    words,
    cap,
    channel: str(channel) || "email",
    pass: words < cap,
    message: words < cap ? `\u957F\u5EA6\u6838\u9500\u901A\u8FC7\uFF1A${words} \u8BCD < \u4E0A\u9650 ${cap}` : `\u957F\u5EA6\u8D85\u9650\uFF1A${words} \u8BCD \u2265 \u4E0A\u9650 ${cap}\uFF0C\u62D2\u6536\u540E\u518D\u538B\u7F29`
  };
}
function reconcileRecipients({ targets, produced } = {}) {
  const normalize = (list) => [...new Set((Array.isArray(list) ? list : []).map((item) => str(typeof item === "string" ? item : item?.name ?? item?.audience)).filter((name) => name !== ""))];
  const want = normalize(targets), got = new Set(normalize(produced));
  const missing = want.filter((name) => !got.has(name));
  return {
    targets: want,
    matched: want.filter((name) => got.has(name)),
    missing,
    complete: want.length > 0 && missing.length === 0
  };
}
function assessConsentGate({ category = "", sameDay = false, hasSeed = false, hasRepository = false } = {}) {
  const major = MAJOR_ONE_OFF_CATEGORIES.includes(str(category).toLowerCase());
  const unverified = [
    "state-law notice\uFF08\u5DDE\u6CD5\u4E66\u9762\u51B3\u8BAE\u8981\u4EF6\u672A\u9010\u6761\u786E\u8BA4\uFF09",
    "outside counsel review\uFF08\u91CD\u5927\u52A8\u4F5C\u5916\u8BF7\u5F8B\u5E08\u5BA1\u9605\uFF09",
    "signatory conflicts\uFF08\u5229\u76CA\u51B2\u7A81\u62AB\u9732/\u56DE\u907F\u786E\u8BA4\uFF09"
  ];
  if (!hasSeed && !hasRepository) return { gate: "no-precedent", houseFormat: false, readyToSign: false, unverified };
  if (major && sameDay) return { gate: "stop", houseFormat: true, readyToSign: false, canDraft: true, unverified };
  if (major) return { gate: "flag", houseFormat: true, readyToSign: false, canDraft: true, unverified };
  return { gate: "clear", houseFormat: hasSeed || hasRepository, readyToSign: true, unverified: [] };
}
function attendanceFromInvites({ invitees = [], attended = [] } = {}) {
  const unique = (list) => [...new Set((Array.isArray(list) ? list : []).map((name) => str(name)).filter((name) => name !== ""))];
  const invited = unique(invitees), present = unique(attended);
  const presentSet = new Set(present);
  return { invited, present, absentees: invited.filter((name) => !presentSet.has(name)), coveredFromInvites: true };
}
function tallyItem({ present = 0, recused = 0, abstained = 0, quorumKnown = false } = {}) {
  const total = Number(present) || 0, recusedN = Number(recused) || 0, abstainedN = Number(abstained) || 0;
  if (total < 0 || recusedN < 0 || abstainedN < 0) fail3("\u51FA\u5E2D/\u56DE\u907F/\u5F03\u6743\u4EBA\u6570\u4E0D\u80FD\u4E3A\u8D1F");
  if (recusedN + abstainedN > total) fail3("\u56DE\u907F+\u5F03\u6743\u4EBA\u6570\u4E0D\u80FD\u8D85\u8FC7\u51FA\u5E2D\u4EBA\u6570");
  return {
    present: total,
    recused: recusedN,
    abstained: abstainedN,
    voting: total - recusedN - abstainedN,
    quorumConfirmed: quorumKnown === true,
    note: quorumKnown === true ? "quorum \u5DF2\u786E\u8BA4" : "quorum \u672A\u77E5\uFF0C\u4E0D\u5199 confirmed"
  };
}
function assessPiaOutcome({ triage_risk = "", mitigations = [], conclusion = "", explanation = "" } = {}) {
  const risk = ["high", "medium", "low"].includes(str(triage_risk).toLowerCase()) ? str(triage_risk).toLowerCase() : "";
  const defaults = [];
  if (risk === "") defaults.push("triage \u98CE\u9669\u7EA7\u672A\u63D0\u4F9B\uFF1A\u6309\u672A\u5206\u7EA7\u9ED8\u8BA4\u5904\u7406\u5E76\u6CE8\u660E\uFF08\u4E0D\u5728\u65E0\u8F93\u5165\u65F6\u6CBF\u7528\u4EFB\u4F55\u8BC4\u7EA7\uFF09");
  const rows = (Array.isArray(mitigations) ? mitigations : []).map((row) => ({
    item: str(row?.item ?? row?.risk) || "\uFF08\u672A\u5177\u540D\u63AA\u65BD\uFF09",
    status: ["done", "planned", "gap"].includes(str(row?.status).toLowerCase()) ? str(row?.status).toLowerCase() : "gap",
    evidence: str(row?.evidence)
  }));
  const unfinished = rows.filter((row) => row.status !== "done").map((row) => ({ item: row.item, status: row.status }));
  const missingEvidence = rows.filter((row) => row.status === "done" && row.evidence === "").map((row) => row.item);
  const unverified = missingEvidence.map((item) => `\u63AA\u65BD\u300C${item}\u300D\u6807 done \u4F46\u7F3A\u5B8C\u6210\u51ED\u636E\uFF08\u65E0\u51ED\u636E\u4E0D\u6309\u5DF2\u5B8C\u6210\u6838\u9500\uFF09`);
  const normalized = str(conclusion).toLowerCase();
  const claimingResolved = ["approved", "approved-with-conditions", "low"].includes(normalized);
  const blocked = risk === "high" || unfinished.length > 0 || missingEvidence.length > 0;
  let verdict;
  if (claimingResolved && blocked) {
    if (str(explanation) === "") {
      verdict = "blocked";
      unverified.push(`triage=${risk || "\u672A\u5206\u7EA7"} \u4E14\u6709 ${unfinished.length + missingEvidence.length} \u9879\u672A\u95ED\u73AF\u63AA\u65BD\uFF1A\u4E0D\u5F97\u65E0\u89E3\u91CA\u964D\u4E3A ${normalized}\uFF08severity floor\uFF09`);
    } else verdict = "downgraded-with-explanation";
  } else verdict = "ok";
  return {
    verdict,
    conclusion: str(conclusion),
    triage_risk: risk || "unrated(default noted)",
    unfinished,
    missing_evidence: missingEvidence,
    defaults,
    unverified,
    note: verdict === "blocked" ? "PIA \u4E0D\u5F97\u65E0\u89E3\u91CA\u964D\u5230\u4F4E\u98CE\u9669\u6216 approved" : verdict === "downgraded-with-explanation" ? "\u964D\u7EA7\u5DF2\u9644\u89E3\u91CA\uFF1A\u65B0\u7248\u672C\u987B\u8BF4\u660E\u53D8\u66F4\u539F\u56E0" : "\u7ED3\u8BBA\u4E0E\u63AA\u65BD\u72B6\u6001\u4E00\u81F4"
  };
}
function createReviewDeliveryService({ db, docs } = {}) {
  if (!db || typeof docs?.createDocument !== "function") fail3("review-delivery \u9700\u8981 docs \u5E93\u4E0E\u6587\u4E66\u670D\u52A1\u6CE8\u5165", 500);
  db.exec(`CREATE TABLE IF NOT EXISTS review_deliveries (
    id TEXT PRIMARY KEY, review_id TEXT NOT NULL, review_revision INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL, audience TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    internal_notes TEXT NOT NULL DEFAULT '', clean_copy TEXT NOT NULL DEFAULT '',
    length_cap INTEGER NOT NULL DEFAULT 0, length_words INTEGER NOT NULL DEFAULT 0,
    length_pass INTEGER NOT NULL DEFAULT 1,
    recipients TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft',
    document_id TEXT NOT NULL DEFAULT '', sent_evidence TEXT NOT NULL DEFAULT '',
    gate TEXT NOT NULL DEFAULT '', source_of TEXT NOT NULL DEFAULT '',
    conditions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_review_deliveries_review ON review_deliveries(review_id, kind)`);
  if (!db.prepare("PRAGMA table_info(review_deliveries)").all().some((column) => column.name === "conditions")) {
    db.exec("ALTER TABLE review_deliveries ADD COLUMN conditions TEXT NOT NULL DEFAULT '[]'");
  }
  const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const rowById = (id) => db.prepare("SELECT * FROM review_deliveries WHERE id = ?").get(str(id));
  const toDelivery = (row) => row === void 0 ? void 0 : {
    id: row.id,
    review_id: row.review_id,
    review_revision: Number(row.review_revision),
    kind: row.kind,
    audience: row.audience,
    channel: row.channel,
    language: row.language,
    internal_notes: row.internal_notes,
    clean_copy: row.clean_copy,
    length: { cap: Number(row.length_cap), words: Number(row.length_words), pass: Number(row.length_pass) === 1 },
    recipients: JSON.parse(row.recipients || "[]"),
    status: row.status,
    document_id: row.document_id,
    sent_evidence: row.sent_evidence,
    gate: row.gate,
    source_of: row.source_of,
    conditions: JSON.parse(row.conditions || "[]"),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
  const requireDelivery = (id) => {
    const delivery = toDelivery(rowById(id));
    if (delivery === void 0) fail3(`\u4EA4\u4ED8\u8349\u7A3F\u4E0D\u5B58\u5728: ${str(id)}`, 404);
    return delivery;
  };
  const assertNotAborted = (signal) => {
    if (signal?.aborted) fail3("\u8D77\u8349\u5DF2\u53D6\u6D88\uFF1A\u672A\u4EA7\u51FA\u4EFB\u4F55\u4EA4\u4ED8\u8BB0\u5F55\uFF0C\u65E0\u534A\u6210\u54C1");
  };
  const sourceDocument = (reviewId, revision) => {
    const documentId = str(reviewId);
    if (documentId === "") fail3("\u7F3A\u5C11\u6765\u6E90\u5BA1\u67E5/\u6587\u4E66 id\uFF08\u7F3A seed \u4E0D\u7F16\u9020\uFF09");
    let document2;
    try {
      document2 = docs.getDocument(documentId);
    } catch {
      fail3(`\u6765\u6E90\u5BA1\u67E5/\u6587\u4E66\u4E0D\u5B58\u5728: ${documentId}`, 404);
    }
    const expected = Number(revision);
    if (Number.isSafeInteger(expected) && expected > 0 && expected !== Number(document2.revision)) {
      fail3(`\u6765\u6E90\u5DF2\u6709\u65B0\u7248\u672C\uFF08\u5F53\u524D r${document2.revision}\uFF0C\u8BF7\u6C42 r${expected}\uFF09\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u540E\u518D\u4EA4\u4ED8`, 409);
    }
    return document2;
  };
  return {
    /** 草稿快照：内部说明/清洁稿分离存行；缺受众不编造（audience 必填）。 */
    createSnapshot(input = {}) {
      assertNotAborted(input.signal);
      const kind = str(input.kind);
      if (!DELIVERY_KINDS.includes(kind)) fail3(`kind \u53EA\u80FD\u662F ${DELIVERY_KINDS.join("/")}: ${kind}`);
      const audience = str(input.audience);
      if (audience === "") fail3("\u7F3A\u5C11\u53D7\u4F17/\u4F1A\u8BAE/\u51B3\u8BAE\u7F3A\u9879\u8BF4\u660E\uFF08\u7F3A\u53D7\u4F17\u4E0D\u7F16\u9020\uFF09");
      const document2 = sourceDocument(input.review_id ?? input.reviewId, input.revision);
      const channel = str(input.channel) || "email";
      const cleanCopy = str(input.clean_copy ?? input.cleanCopy);
      const check = checkLength({ text: cleanCopy, channel });
      const timestamp = nowIso(), id = newId("delivery");
      const gate = kind === "written-consent" ? assessConsentGate({ category: input.category, sameDay: input.same_day ?? input.sameDay, hasSeed: input.has_seed ?? input.hasSeed, hasRepository: input.has_repository ?? input.hasRepository }).gate : "";
      db.prepare(`INSERT INTO review_deliveries
        (id, review_id, review_revision, kind, audience, channel, language, internal_notes, clean_copy,
         length_cap, length_words, length_pass, recipients, status, gate, source_of, conditions, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`).run(
        id,
        document2.id,
        Number(document2.revision),
        kind,
        audience,
        channel,
        str(input.language),
        str(input.internal_notes ?? input.internalNotes),
        cleanCopy,
        check.cap,
        check.words,
        check.pass ? 1 : 0,
        JSON.stringify(Array.isArray(input.recipients) ? input.recipients : []),
        gate,
        `review:${document2.id}@${document2.revision}`,
        JSON.stringify(Array.isArray(input.conditions) ? input.conditions : []),
        timestamp,
        timestamp
      );
      return { ok: true, delivery: toDelivery(rowById(id)), length: check };
    },
    /** 决议/纪要待签态（未收签字仍是草稿/待签；不从 pending_signature 跳到已发送）。 */
    markPendingSignature(input = {}) {
      assertNotAborted(input.signal);
      const delivery = requireDelivery(input.id ?? input.delivery_id);
      if (delivery.status !== "draft") fail3(`\u53EA\u6709\u8349\u7A3F\u53EF\u8F6C\u5F85\u7B7E\uFF0C\u5F53\u524D ${delivery.status}`);
      db.prepare(`UPDATE review_deliveries SET status = 'pending_signature', updated_at = ? WHERE id = ?`).run(nowIso(), delivery.id);
      return { ok: true, delivery: toDelivery(rowById(delivery.id)) };
    },
    /**
     * 交付登记（确定性核销后）：清洁稿必填、长度核销须先过；登记走现 documents 库
     * （docs.createDocument artifact_role='deliverable'，source_of=review:<id>@<rev>），
     * 同一 SAVEPOINT 语义由 createDocument 承担；版本冲突（expected_revision 不符）409。
     */
    registerDelivery(input = {}) {
      assertNotAborted(input.signal);
      const delivery = requireDelivery(input.id ?? input.delivery_id);
      if (delivery.status === "registered" || delivery.status === "sent") fail3(`\u8BE5\u4EA4\u4ED8\u5DF2\u767B\u8BB0\uFF08${delivery.status}\uFF09\uFF0C\u4E0D\u91CD\u590D\u767B\u8BB0`);
      if (delivery.clean_copy === "") fail3("\u6E05\u6D01\u7A3F\u4E3A\u7A7A\uFF0C\u4E0D\u767B\u8BB0\u7A7A\u4EA4\u4ED8");
      const document2 = sourceDocument(delivery.review_id, input.expected_revision ?? input.expectedRevision);
      const lengthPass = Number.isInteger(input.limit) && input.limit > 0 ? checkLength({ text: delivery.clean_copy, channel: delivery.channel, limit: input.limit }) : checkLength({ text: delivery.clean_copy, channel: delivery.channel });
      if (!lengthPass.pass) fail3(`\u957F\u5EA6\u6838\u9500\u672A\u8FC7\uFF08${lengthPass.message}\uFF09\uFF0C\u62D2\u6536\u540E\u518D\u538B\u7F29`);
      const registered = docs.createDocument({
        title: input.title || `${delivery.audience} \xB7 ${delivery.kind}`,
        kind: delivery.kind,
        content: delivery.clean_copy,
        artifact_role: "deliverable",
        source_of: `review:${delivery.review_id}@${delivery.review_revision}`,
        deliverable_batch: delivery.id,
        case_id: input.case_id ?? input.caseId
      });
      db.prepare(`UPDATE review_deliveries SET status = 'registered', document_id = ?,
        length_cap = ?, length_words = ?, length_pass = 1, updated_at = ? WHERE id = ?`).run(registered.id, lengthPass.cap, lengthPass.words, nowIso(), delivery.id);
      return { ok: true, delivery: toDelivery(rowById(delivery.id)), document: registered, length: lengthPass };
    },
    /**
     * 已发送：仅在真实登记后、且带非空证据注记才可标（草稿不显示已发送；
     * 状态机不含 delivered——SMTP 接纳不写已送达，证据原文随行存档）。
     */
    markSent(input = {}) {
      assertNotAborted(input.signal);
      const delivery = requireDelivery(input.id ?? input.delivery_id);
      const evidence = str(input.evidence);
      if (delivery.status !== "registered") fail3(`\u53EA\u6709\u5DF2\u767B\u8BB0\u7684\u4EA4\u4ED8\u53EF\u6807\u5DF2\u53D1\u9001\uFF0C\u5F53\u524D ${delivery.status}\uFF08\u672A\u771F\u5B9E\u767B\u8BB0\u4E0D\u5199 tracked/\u5DF2\u53D1\u9001\uFF09`);
      if (evidence === "") fail3("\u7F3A\u5C11\u53D1\u9001\u8BC1\u636E\u6CE8\u8BB0\uFF08\u5982 SMTP message id / \u6536\u4EF6\u56DE\u6267\u7F16\u53F7\uFF09\uFF1B\u65E0\u8BC1\u636E\u4E0D\u5199\u5DF2\u53D1\u9001");
      db.prepare(`UPDATE review_deliveries SET status = 'sent', sent_evidence = ?, updated_at = ? WHERE id = ?`).run(evidence, nowIso(), delivery.id);
      return { ok: true, delivery: toDelivery(rowById(delivery.id)) };
    },
    /** 核销：确定性长度核销 + 收件人核对 + 断言权限（未真实登记不写 tracked）。 */
    reconcile(input = {}) {
      const delivery = requireDelivery(input.id ?? input.delivery_id);
      const length = checkLength({ text: delivery.clean_copy, channel: delivery.channel });
      const recipients = reconcileRecipients({
        targets: delivery.recipients,
        produced: [delivery.audience]
      });
      const registeredDocument = delivery.document_id === "" ? void 0 : docs.getDocument(delivery.document_id);
      return {
        ok: true,
        delivery_id: delivery.id,
        length,
        recipients,
        canClaimTracked: delivery.status === "registered" && recipients.complete,
        canClaimSent: delivery.status === "sent",
        unverified: [
          ...!length.pass ? [`\u957F\u5EA6\u672A\u8FC7\u6838\u9500\uFF1A${length.message}`] : [],
          ...recipients.missing.length > 0 ? [`\u6536\u4EF6\u4EBA\u672A\u8986\u76D6\uFF1A${recipients.missing.join("\u3001")}`] : [],
          ...delivery.status !== "registered" && delivery.status !== "sent" ? ["\u672A\u771F\u5B9E\u767B\u8BB0\uFF1A\u4E0D\u5F97\u5199 tracked/\u5DF2\u53D1\u9001"] : []
        ],
        registered_document: registeredDocument === void 0 ? void 0 : { id: registeredDocument.id, revision: registeredDocument.revision, artifact_role: registeredDocument.artifact_role }
      };
    },
    /**
     * 白话解释派生文档（A0643）：解释文本由既有 Pi 侧会话产出，本路由只登记派生件
     * （artifact_role='deliverable'，source_of=derived:<id>@<rev>），canonical 不反写。
     */
    createPlainLanguageDerived(input = {}) {
      assertNotAborted(input.signal);
      const document2 = sourceDocument(input.document_id ?? input.documentId, input.revision);
      const explanation = str(input.explanation ?? input.content);
      if (explanation === "") fail3("\u7F3A\u5C11\u767D\u8BDD\u89E3\u91CA\u6587\u672C\uFF08\u7531\u6A21\u578B\u4F1A\u8BDD\u4EA7\u51FA\u540E\u4F20\u5165\uFF0C\u4E0D\u5728\u6B64\u751F\u6210\uFF09");
      const derived = docs.createDocument({
        title: input.title || `${document2.title} \u767D\u8BDD\u89E3\u91CA`,
        kind: "plain-language-explanation",
        content: explanation,
        artifact_role: "deliverable",
        source_of: `derived:${document2.id}@${document2.revision}`,
        deliverable_batch: input.deliverable_batch ?? input.deliverableBatch,
        case_id: input.case_id ?? input.caseId
      });
      return { ok: true, derived, canonical: { id: document2.id, revision: document2.revision, unchanged: true } };
    },
    listDeliveries(input = {}) {
      const reviewId = str(input.review_id ?? input.reviewId);
      const kind = str(input.kind);
      const rows = reviewId !== "" && kind !== "" ? db.prepare("SELECT * FROM review_deliveries WHERE review_id = ? AND kind = ? ORDER BY updated_at DESC LIMIT 200").all(reviewId, kind) : reviewId !== "" ? db.prepare("SELECT * FROM review_deliveries WHERE review_id = ? ORDER BY updated_at DESC LIMIT 200").all(reviewId) : db.prepare("SELECT * FROM review_deliveries ORDER BY updated_at DESC LIMIT 200").all();
      return { ok: true, items: rows.map(toDelivery) };
    },
    getDelivery(input = {}) {
      return { ok: true, delivery: requireDelivery(input.id ?? input.delivery_id) };
    }
  };
}
function attachComplianceManifest(service2, { db, docs } = {}) {
  if (!service2 || typeof db?.prepare !== "function" || typeof docs?.getDocument !== "function") {
    fail3("attachComplianceManifest \u9700\u8981\u4EA4\u4ED8\u670D\u52A1\u4E0E db/docs \u6CE8\u5165", 500);
  }
  const placeholders = COMPLIANCE_KINDS.map(() => "?").join(", ");
  service2.complianceManifest = (input = {}) => {
    const reviewId = str(input.review_id ?? input.reviewId);
    if (reviewId === "") fail3("\u7F3A\u5C11\u6765\u6E90\u5BA1\u67E5/\u6587\u4E66 id\uFF08\u7F3A id \u4E0D\u51FA manifest\uFF09");
    let current;
    try {
      current = docs.getDocument(reviewId);
    } catch {
      fail3(`\u6765\u6E90\u5BA1\u67E5/\u6587\u4E66\u4E0D\u5B58\u5728: ${reviewId}`, 404);
    }
    const expected = Number(input.revision);
    if (Number.isSafeInteger(expected) && expected > 0 && expected !== Number(current.revision)) {
      fail3(`\u6765\u6E90\u5DF2\u6709\u65B0\u7248\u672C\uFF08\u5F53\u524D r${current.revision}\uFF0C\u8BF7\u6C42 r${expected}\uFF09\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u540E\u518D\u51FA manifest`, 409);
    }
    const currentRevision = Number(current.revision);
    const rows = db.prepare(`SELECT * FROM review_deliveries WHERE review_id = ? AND kind IN (${placeholders}) ORDER BY created_at`).all(reviewId, ...COMPLIANCE_KINDS);
    const toManifestRow = (row) => ({
      id: row.id,
      kind: row.kind,
      status: row.status,
      audience: row.audience,
      review_revision: Number(row.review_revision),
      stale: Number(row.review_revision) < currentRevision,
      document_id: row.document_id,
      source_of: row.source_of,
      has_internal_notes: str(row.internal_notes) !== "",
      conditions: JSON.parse(row.conditions || "[]")
    });
    const items = rows.map(toManifestRow);
    const separationChecks = rows.filter((row) => str(row.internal_notes) !== "" && row.document_id !== "").map((row) => {
      let registered;
      try {
        registered = docs.getDocument(row.document_id);
      } catch {
        registered = void 0;
      }
      const leaked = registered !== void 0 && typeof registered.content === "string" && registered.content.includes(str(row.internal_notes));
      return { delivery_id: row.id, document_id: row.document_id, internal_notes_separated: !leaked };
    });
    return {
      ok: true,
      review_id: reviewId,
      current_revision: currentRevision,
      manifest: {
        pia: items.filter((row) => row.kind === "pia"),
        policy_core: items.filter((row) => row.kind === "policy-core"),
        policy_supplements: items.filter((row) => row.kind === "policy-supplement"),
        internal_notes: rows.filter((row) => str(row.internal_notes) !== "").map((row) => ({ delivery_id: row.id, kind: row.kind, internal_notes: str(row.internal_notes), internal_only: true })),
        conditions: items.filter((row) => row.conditions.length > 0).map((row) => ({ delivery_id: row.id, items: row.conditions }))
      },
      same_revision: items.length > 0 && items.every((row) => row.review_revision === items[0].review_revision),
      stale_ids: items.filter((row) => row.stale).map((row) => row.id),
      separation_ok: separationChecks.every((row) => row.internal_notes_separated),
      separation_checks: separationChecks
    };
  };
  return service2;
}
function mountReviewDelivery(ctx, { db, docs, apiRoute, json }) {
  const service2 = attachComplianceManifest(createReviewDeliveryService({ db, docs }), { db, docs });
  const query = (request) => Object.fromEntries(new URL(request.url).searchParams);
  apiRoute("/review-deliveries/snapshot", ["POST"], async (request) => json(service2.createSnapshot({ ...await request.json(), signal: request.signal })));
  apiRoute("/review-deliveries/register", ["POST"], async (request) => json(service2.registerDelivery({ ...await request.json(), signal: request.signal })));
  apiRoute("/review-deliveries/sign-pending", ["POST"], async (request) => json(service2.markPendingSignature(await request.json())));
  apiRoute("/review-deliveries/send", ["POST"], async (request) => json(service2.markSent(await request.json())));
  apiRoute("/review-deliveries/reconcile", ["POST"], async (request) => json(service2.reconcile(await request.json())));
  apiRoute("/review-deliveries/plain-language", ["POST"], async (request) => json(service2.createPlainLanguageDerived({ ...await request.json(), signal: request.signal })));
  apiRoute("/review-deliveries", ["GET", "HEAD"], async (request) => json(service2.listDeliveries(query(request))));
  apiRoute("/review-deliveries/get", ["GET", "HEAD"], async (request) => json(service2.getDelivery(query(request))));
  apiRoute("/review-deliveries/compliance-manifest", ["GET", "HEAD"], async (request) => json(service2.complianceManifest(query(request))));
  return service2;
}
function classifyEffect(text2, clauseHint = "") {
  const haystack = `${str(text2)}
${str(clauseHint)}`;
  for (const { effect, pattern } of EFFECT_MATCHERS) {
    if (pattern.test(haystack)) return effect;
  }
  return "procedural";
}
function buildNativeInventory(changeRows = [], nativeReport = []) {
  const rows = Array.isArray(changeRows) ? changeRows : [];
  const items = Array.isArray(nativeReport) ? nativeReport : [];
  const statusByChangeId = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const ids = Array.isArray(row?.changeIds) ? row.changeIds : Array.isArray(row?.change_ids) ? row.change_ids : [];
    for (const id of ids) statusByChangeId.set(String(id), row);
  }
  const inventory = [], comments = [], unattached = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of items) {
    const id = str(item?.id);
    if (id === "") {
      unattached.push({ reason: "\u7F3A native id", item });
      continue;
    }
    if (str(item?.kind).toLowerCase() === "comment") {
      comments.push(item);
      continue;
    }
    if (seen.has(id)) {
      unattached.push({ reason: `native id \u91CD\u590D\uFF1A${id}`, item });
      continue;
    }
    seen.add(id);
    const rawType = str(item?.kind ?? item?.rawType).toLowerCase() || "unknown";
    const row = statusByChangeId.get(id);
    const cosmetic = COSMETIC_RAW_TYPES.has(rawType) || rawType !== "ins" && rawType !== "del" && rawType !== "move";
    inventory.push({
      id,
      rawType,
      bucket: cosmetic ? "cosmetic" : "text",
      author: str(item?.author ?? row?.author),
      date: str(item?.date ?? ""),
      text: typeof item?.text === "string" ? item.text : "",
      paragraphIndex: item?.paragraphIndex ?? null,
      nearestClause: str(item?.nearestClause ?? item?.clause),
      status: str(row?.status ?? item?.status),
      changeSeq: row?.seq ?? null,
      sourceRevision: item?.revision ?? row?.revision ?? null
    });
  }
  for (const row of rows) {
    if (str(row?.kind).toLowerCase() === "comment" || /^批注|comment/i.test(str(row?.reason))) comments.push(row);
  }
  return {
    inventory,
    comments,
    unattached,
    textCount: inventory.filter((row) => row.bucket === "text").length,
    cosmeticCount: inventory.filter((row) => row.bucket === "cosmetic").length,
    commentCount: comments.length
  };
}
function clusterPositions(inventory = []) {
  const items = Array.isArray(inventory) ? inventory : inventory?.inventory ?? [];
  const positions = [];
  const byPositionKey = /* @__PURE__ */ new Map();
  const cosmetic = [], mechanical = [];
  const seenIds = /* @__PURE__ */ new Set();
  for (const item of items) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    if (item.bucket === "cosmetic") {
      if (/^(renumber|xref|mechanical)$/i.test(str(item.rawType)) || /机械|renumber|cross-reference/i.test(str(item.nearestClause))) mechanical.push(item);
      else cosmetic.push(item);
      continue;
    }
    const effect = classifyEffect(item.text, item.nearestClause);
    const positionKey = str(item.positionKey);
    let position;
    if (positionKey !== "") {
      position = byPositionKey.get(positionKey);
      if (!position) {
        position = {
          positionId: `pos-${positions.length + 1}`,
          effect: effectOfPositionKey(positionKey, effect),
          title: str(item.positionTitle) || positionTitle(effectOfPositionKey(positionKey, effect)),
          items: [],
          clauseRefs: /* @__PURE__ */ new Set()
        };
        byPositionKey.set(positionKey, position);
        positions.push(position);
      }
    } else {
      position = { positionId: `pos-${positions.length + 1}`, effect, title: positionTitle(effect), items: [], clauseRefs: /* @__PURE__ */ new Set() };
      positions.push(position);
    }
    position.items.push(item.id);
    if (item.nearestClause) position.clauseRefs.add(item.nearestClause);
  }
  return {
    positions: positions.map((position) => ({ ...position, clauseRefs: [...position.clauseRefs], editCount: position.items.length })),
    buckets: { cosmetic, mechanical },
    textConsumed: positions.reduce((sum, position) => sum + position.items.length, 0)
  };
}
function reconcileCounts(inventory = [], clusters = null) {
  const items = Array.isArray(inventory) ? inventory : inventory?.inventory ?? [];
  const clustersOut = clusters ?? clusterPositions(items);
  const total = new Set(items.map((item) => item.id)).size;
  const consumedIds = new Set(clustersOut.positions.flatMap((position) => position.items));
  const bucketIds = new Set([...clustersOut.buckets.cosmetic, ...clustersOut.buckets.mechanical].map((item) => item.id));
  const duplicated = items.filter((item) => consumedIds.has(item.id) && bucketIds.has(item.id)).map((item) => item.id);
  const assigned = /* @__PURE__ */ new Set([...consumedIds, ...bucketIds]);
  const unaccounted = items.filter((item) => !assigned.has(item.id)).map((item) => item.id);
  return {
    total,
    consumed: consumedIds.size,
    cosmetic: clustersOut.buckets.cosmetic.length,
    mechanical: clustersOut.buckets.mechanical.length,
    unaccounted,
    duplicated,
    arithmetic: `${total} changes \xB7 ${clustersOut.positions.length} positions consuming ${consumedIds.size} \xB7 ${clustersOut.buckets.cosmetic.length} cosmetic \xB7 ${clustersOut.buckets.mechanical.length} mechanical \xB7 ${unaccounted.length} unaccounted`
  };
}
function onePageTable(clusters, reconciliation, options = {}) {
  const positions = Array.isArray(clusters) ? clusters : clusters?.positions ?? [];
  const recon = reconciliation ?? reconcileCounts([], Array.isArray(clusters) ? [] : clusters);
  const inventory = options.inventory ?? [];
  const comments = options.comments ?? [];
  const authors = [...new Set(inventory.map((item) => item.author).filter((name) => name !== ""))];
  const dates = inventory.map((item) => item.date).filter((date) => date !== "").sort();
  return {
    complete: recon.unaccounted.length === 0 && recon.duplicated.length === 0,
    arithmetic: recon.arithmetic,
    unaccounted: recon.unaccounted,
    duplicated: recon.duplicated,
    rows: positions.map((position) => ({
      position: position.positionId,
      title: position.title,
      effect: position.effect,
      whatChanges: position.items.map((id) => {
        const item = inventory.find((row) => row.id === id);
        return str(item?.text) || `native ${id}`;
      }).join("\uFF1B").slice(0, 4e3),
      clauseRefs: position.clauseRefs,
      editCount: position.editCount,
      effectIfAccepted: effectIfAccepted(position.effect),
      response: ""
      // 恒空：律师决定栏，本面永不代填
    })),
    tail: {
      cosmeticAndMechanical: `${recon.cosmetic} cosmetic \xB7 ${recon.mechanical} mechanical`,
      commentsNotReproduced: comments.length,
      authorsAndDateRange: `${authors.join("\u3001") || "\uFF08\u672A\u8BB0\u4F5C\u8005\uFF09"} \xB7 ${dates[0] ?? "\uFF08\u672A\u8BB0\u65E5\u671F\uFF09"} ~ ${dates[dates.length - 1] ?? "\uFF08\u672A\u8BB0\u65E5\u671F\uFF09"}`
    }
  };
}
function natureOf(finding = {}) {
  const nature = str(finding.nature).toLowerCase();
  if (nature === "substantive" || nature === "housekeeping") return nature;
  return finding.isDealBreaker === true || str(finding.severity).toLowerCase() === "high" ? "substantive" : "housekeeping";
}
function buildGroups(findings = [], flags = []) {
  const rows = Array.isArray(findings) ? findings : [];
  const flagRows = Array.isArray(flags) ? flags : [];
  if (rows.length === 0 && flagRows.length === 0) return [];
  const substantive = [], housekeeping = [];
  rows.forEach((row, index) => {
    const item = memoItem(row, index + 1);
    if (natureOf(row) === "substantive") substantive.push(item);
    else housekeeping.push(item);
  });
  const flagItems = flagRows.map((row, index) => memoItem(row, rows.length + index + 1));
  const groups = [
    { key: "substantive", title: "Substantive", tone: "red", blurb: "\u91CD\u5927\u4E0E\u9AD8\u98CE\u9669\u4FEE\u6539\uFF0C\u5148\u5BA1\u8FD9\u7EC4\u3002", items: substantive },
    { key: "housekeeping", title: "Housekeeping", tone: "green", blurb: "\u5E38\u89C4\u6536\u7D27\u4E0E\u4F4E\u98CE\u9669\u6E05\u7406\u3002", items: housekeeping },
    { key: "flags", title: "Flag for discussion", tone: "yellow", blurb: "\u5DF2\u6CE8\u610F\u4F46\u672A\u6539\u52A8\uFF1B\u53D1\u51FA\u524D\u8BF7\u786E\u8BA4\u3002", items: flagItems }
  ];
  return groups.filter((group) => group.items.length > 0);
}
function memoToMarkdown(groups, meta = {}) {
  const lines = [`# ${str(meta.title) || "Review memo"}`, ""];
  if (meta.sourceDocumentId) {
    lines.push(`\u6765\u6E90\u6587\u4E66\uFF1A${meta.sourceDocumentId}${meta.sourceRevision !== void 0 && meta.sourceRevision !== null ? ` @ r${meta.sourceRevision}` : ""}${meta.jobID ? ` \xB7 job ${meta.jobID}` : ""}`);
  }
  if (meta.stale) lines.push(`**\u6765\u6E90\u7248\u63D0\u793A**\uFF1A${str(meta.stale) || "\u6E90\u6587\u4E66\u5DF2\u6709\u65B0\u7248\u672C\uFF0C\u672C\u610F\u89C1\u4E66\u51FA\u81EA\u65E7\u7248\u6B21\uFF0C\u8DF3\u8F6C\u524D\u8BF7\u6838\u5BF9\u6761\u6B3E\u4ECD\u5728\u3002"}`);
  lines.push("");
  const rows = Array.isArray(groups) ? groups : [];
  for (const group of rows) {
    lines.push(`## ${group.title} (${group.items.length})`);
    for (const item of group.items) {
      const section = item.sectionReference ? `\uFF08${item.sectionReference}\uFF09` : "";
      const anchor = item.locate?.anchor ? `[\u2192${item.locate.anchor}]` : item.locate?.text ? "[\u2192\u5B9A\u4F4D\u539F\u6587]" : "";
      lines.push(`- [${item.footnote}] **${item.clauseName}**${section} ${anchor} ${item.takeaway}`);
      if (item.reason && item.reason !== item.takeaway) lines.push(`  \u7406\u7531\uFF1A${item.reason}`);
      if (item.risk) lines.push(`  \u98CE\u9669\uFF1A${item.risk}`);
      if (item.suggestion) lines.push(`  \u5EFA\u8BAE\uFF1A${item.suggestion}`);
      lines.push(`  \u4EBA\u5DE5\u51B3\u5B9A\uFF1A${item.decision === "accepted" ? "\u63A5\u53D7" : item.decision === "rejected" ? "\u5426\u51B3" : "\u5F85\u51B3"}`);
      if (item.verification) lines.push(`  \u6765\u6E90\u6838\u9A8C\uFF1A${item.verification}`);
    }
    lines.push("");
  }
  if (rows.length === 0) lines.push("\uFF08\u672C\u8F6E\u65E0\u7EA2\u7EBF\u4FEE\u6539\u4E14\u65E0 flags\uFF1A\u7EAF\u589E\u91CF\u5BA1\u67E5\uFF0C\u610F\u89C1\u4E66\u4E3A\u7A7A\u3002\uFF09", "");
  if (meta.verification) lines.push(`\u6765\u6E90\u6838\u9A8C\u72B6\u6001\uFF1A${str(meta.verification)}`);
  if (meta.unreviewedScope) lines.push(`\u672A\u5BA1\u8303\u56F4\uFF1A${str(meta.unreviewedScope)}`);
  return lines.join("\n").trim() + "\n";
}
function qualityStages(findings, { textOnly = false } = {}) {
  const stages = QUALITY_STAGES.map((stage) => ({ ...stage, findings: [] }));
  const byKey = new Map(stages.map((stage) => [stage.key, stage]));
  for (const finding of Array.isArray(findings) ? findings : []) {
    const stage = byKey.get(String(finding?.stage ?? ""));
    if (!stage) continue;
    stage.findings.push({
      severity: ["critical", "major", "minor"].includes(finding.severity) ? finding.severity : "minor",
      location: String(finding.location ?? ""),
      issue: String(finding.issue ?? ""),
      suggestion: String(finding.suggestion ?? ""),
      confidence: ["high", "medium", "low"].includes(finding.confidence) ? finding.confidence : "medium",
      ...Array.isArray(finding.gaps) && finding.gaps.length ? { gaps: finding.gaps.map(String) } : {}
    });
  }
  return {
    stages,
    limitations: textOnly ? ["\u4EC5\u6587\u672C\u8F93\u5165\uFF1A\u5E03\u5C40\u3001\u4FEE\u8BA2\uFF08tracked changes\uFF09\u4E0E\u5143\u6570\u636E\uFF08\u542B\u8D85\u94FE\u63A5\u76EE\u6807\uFF09\u672A\u68C0\uFF0C\u4E0D\u6784\u6210\u5168\u91CF\u8D28\u91CF\u901A\u8FC7"] : []
  };
}
function qualityVerdict(stages, sourceRevision) {
  const all = (Array.isArray(stages?.stages) ? stages.stages : []).flatMap((stage) => (stage.findings ?? []).map((finding) => ({ ...finding, stage: stage.key })));
  const counts = { critical: 0, major: 0, minor: 0 };
  for (const finding of all) counts[finding.severity] += 1;
  const hardGaps = [...new Set(all.flatMap((finding) => finding.gaps ?? []).filter((gap) => QUALITY_HARD_GAPS.has(gap)))];
  const limitations = Array.isArray(stages?.limitations) ? stages.limitations : [];
  const unverifiedExternal = all.some((finding) => finding.stage === "external-law" && finding.confidence === "low");
  const verdict = counts.critical > 0 || hardGaps.length > 0 ? "not-ready" : counts.major > 0 || limitations.length > 0 || unverifiedExternal ? "conditional" : "ready";
  return {
    verdict,
    ready: verdict === "ready",
    counts,
    hardGaps,
    limitations,
    unverifiedExternal,
    sourceRevision
  };
}
var fail3, str, nowIso, DELIVERY_KINDS, COMPLIANCE_KINDS, MAJOR_ONE_OFF_CATEGORIES, CHANNEL_LENGTH_CAPS, CJK_PATTERN, COSMETIC_RAW_TYPES, EFFECT_MATCHERS, effectOfPositionKey, EFFECT_TITLES, positionTitle, EFFECT_ACCEPTED, effectIfAccepted, memoItem, QUALITY_STAGES, QUALITY_HARD_GAPS;
var init_review_delivery = __esm({
  "plugins/dsh-engine/docs/review-delivery.js"() {
    init_define_import_meta_env();
    fail3 = (message, status2 = 400) => {
      const error = new Error(message);
      error.docsStatus = status2;
      throw error;
    };
    str = (value, fallback = "") => typeof value === "string" ? value.trim() : fallback;
    nowIso = () => (/* @__PURE__ */ new Date()).toISOString();
    DELIVERY_KINDS = [
      "stakeholder-summary",
      "written-consent",
      "board-minutes",
      "plain-language-explanation",
      "pia",
      "policy-core",
      "policy-supplement"
    ];
    COMPLIANCE_KINDS = ["pia", "policy-core", "policy-supplement"];
    MAJOR_ONE_OFF_CATEGORIES = [
      "m&a",
      "merger",
      "acquisition",
      "asset-purchase",
      "stock-purchase",
      "investment",
      "financing",
      "debt-facility",
      "equity-issuance",
      "change-of-control",
      "capital-structure",
      "director-election",
      "dissolution",
      "material-real-estate"
    ];
    CHANNEL_LENGTH_CAPS = { email: 200, slack: 150 };
    CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;
    COSMETIC_RAW_TYPES = /* @__PURE__ */ new Set(["format", "rPr", "pPr", "tblPr", "moveMark", "moveMarkRange", "style"]);
    EFFECT_MATCHERS = [
      { effect: "risk", pattern: /(indemnif|liabilit|warrant|保险|赔偿|责任|保证|知识产权|intellectual|termination|终止|独占|exclusiv|违约金)/i },
      { effect: "number", pattern: /(上限|封顶|免赔|金额|期限|天数|工作日|日内|通知期|补救期|存续|cure|survival|cap|basket|threshold)/i },
      { effect: "definition", pattern: /(定义|系指|指：|是指|含义|应解释为|definition|shall mean|refers to)/i },
      { effect: "directionality", pattern: /(双方|互相|相互|彼此|mutual|each party|equally)/i },
      { effect: "procedural", pattern: /(通知|送达|管辖|法律适用|适用法律|转让|份数|副本|争议解决|仲裁|诉讼|counterparts|order of precedence)/i }
    ];
    effectOfPositionKey = (positionKey, fallback) => {
      const preset = /^(risk|number|definition|directionality|procedural):/.exec(positionKey);
      return preset ? preset[1] : fallback;
    };
    EFFECT_TITLES = { risk: "\u98CE\u9669\u5206\u914D", number: "\u6570\u5B57\u6216\u671F\u9650", definition: "\u5B9A\u4E49\u8303\u56F4", directionality: "\u5355\u5411\u6539\u53CC\u5411", procedural: "\u7A0B\u5E8F\u4E8B\u9879" };
    positionTitle = (effect) => EFFECT_TITLES[effect] ?? "\u5F85\u5F52\u7C7B\uFF08\u4FDD\u5B88\u5F52\u7A0B\u5E8F\u7C7B\uFF0C\u8BF7\u4EBA\u5DE5\u590D\u6838\uFF09";
    EFFECT_ACCEPTED = {
      risk: "\u8BE5\u6539\u52A8\u82E5\u88AB\u63A5\u53D7\u5C06\u6539\u53D8\u98CE\u9669\u627F\u62C5\u6761\u6B3E\u7684\u6548\u529B",
      number: "\u8BE5\u6539\u52A8\u82E5\u88AB\u63A5\u53D7\u5C06\u6539\u53D8\u6570\u5B57/\u671F\u9650\u503C",
      definition: "\u8BE5\u6539\u52A8\u82E5\u88AB\u63A5\u53D7\u5C06\u6539\u53D8\u5B9A\u4E49\u8986\u76D6\u8303\u56F4\u5E76\u53CA\u4E8E\u5168\u90E8\u4F7F\u7528\u5904",
      directionality: "\u8BE5\u6539\u52A8\u82E5\u88AB\u63A5\u53D7\u5C06\u6539\u53D8\u6743\u5229\u4E49\u52A1\u65B9\u5411",
      procedural: "\u8BE5\u6539\u52A8\u82E5\u88AB\u63A5\u53D7\u5C06\u6539\u53D8\u7A0B\u5E8F\u6027\u5B89\u6392"
    };
    effectIfAccepted = (effect) => EFFECT_ACCEPTED[effect] ?? "\u8BE5\u6539\u52A8\u82E5\u88AB\u63A5\u53D7\u5C06\u5F71\u54CD\u5BF9\u5E94\u6761\u6B3E\u6548\u529B";
    memoItem = (finding, footnote) => {
      const quote = str(finding.currentLanguage ?? finding.quote);
      const anchor = str(finding.anchor);
      return {
        footnote,
        clauseName: str(finding.clauseName ?? finding.clause ?? finding.location) || "\uFF08\u672A\u5177\u540D\u6761\u6B3E\uFF09",
        sectionReference: str(finding.sectionReference ?? finding.section) || void 0,
        takeaway: str(finding.takeaway ?? finding.summary),
        reason: typeof finding.reason === "string" ? finding.reason : str(finding.reason ?? finding.summary),
        // 完整理由，不 160 截断
        risk: str(finding.severity ?? finding.risk) || void 0,
        suggestion: str(finding.suggestion ?? finding.replacement) || void 0,
        decision: str(finding.decision) || "open",
        // 人工决定：accepted/open/rejected
        verification: str(finding.verification ?? finding.sourceStatus) || void 0,
        // 来源核验状态
        locate: anchor !== "" ? { anchor, text: quote || void 0 } : quote !== "" ? { text: quote } : void 0
      };
    };
    QUALITY_STAGES = [
      { key: "context", label: "\u4E0A\u4E0B\u6587" },
      { key: "structure", label: "\u7ED3\u6784" },
      { key: "language", label: "\u8BED\u8A00" },
      { key: "internal", label: "\u5185\u90E8\u4E00\u81F4" },
      { key: "external-law", label: "\u5916\u90E8\u6CD5\u6E90" },
      { key: "completeness", label: "\u5B8C\u6574" },
      { key: "risk", label: "\u98CE\u9669" },
      { key: "readiness", label: "\u5C31\u7EEA" }
    ];
    QUALITY_HARD_GAPS = /* @__PURE__ */ new Set(["amount_open", "missing_signatory", "stale_law_unverified"]);
  }
});

// plugins/dsh-engine/docs/client/docs-client.js
var docs_client_exports = {};
__export(docs_client_exports, {
  default: () => docs_client_default
});
module.exports = __toCommonJS(docs_client_exports);
init_define_import_meta_env();

// plugins/dsh-engine/docs/client/conversion.js
init_define_import_meta_env();
var import_react = __toESM(require("react"), 1);
var h2 = import_react.default.createElement;
var service = { gotenberg: "Gotenberg", cloudconvert: "CloudConvert", convertapi: "ConvertAPI" };
var button = (name, fn, disabled = false) => h2("button", { type: "button", onClick: fn, disabled }, name);
function download(name, data) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2e3);
}
function Conversion({ current, api: api2 }) {
  const [result, set] = (0, import_react.useState)(), [order, select] = (0, import_react.useState)([]), [checked, check] = (0, import_react.useState)(false);
  const [busy, lock] = (0, import_react.useState)(false), [notice, msg] = (0, import_react.useState)(""), [backend, choose2] = (0, import_react.useState)("cloudconvert");
  const active = (0, import_react.useRef)(), secret = (0, import_react.useRef)();
  const payload = { documentId: current.id, caseId: current.case_id, revision: current.revision, target: "pdf" };
  const cancel = () => active.current && api2("convert", { ...payload, action: "cancel", requestId: active.current }).catch((e) => msg(e.message));
  (0, import_react.useEffect)(() => () => {
    void cancel();
  }, []);
  async function invoke(q = {}) {
    if (active.current) return;
    active.current = crypto.randomUUID();
    lock(true);
    msg("");
    set(null);
    check(false);
    try {
      const r = await api2("convert", { ...payload, requestId: active.current, ...q });
      if (r.configured) msg("\u5DF2\u66F4\u65B0 \xB7 \u53EF\u7528 " + (r.configured.map((k) => service[k]).join("\u3001") || "\u65E0"));
      else {
        set(r);
        select([]);
      }
    } catch (e) {
      msg(e.message);
    } finally {
      lock(false);
      active.current = null;
    }
  }
  return h2(
    "section",
    { "aria-label": "\u6587\u4E66\u8F6C\u6362", className: "jd-stage" },
    h2("h2", null, "\u6587\u4E66\u8F6C\u6362 \xB7 \u5DF2\u4FDD\u5B58\u7248\u672C r" + current.revision),
    h2("p", null, "\u53EA\u8F6C\u6362\u5F53\u524D\u5DF2\u4FDD\u5B58\u7684\u539F\u4EF6\uFF0C\u4E0D\u542B\u5C1A\u672A\u4FDD\u5B58\u7684\u7F16\u8F91\u3002PDF \u4E0D\u4F1A\u8986\u76D6 DOCX\u3002"),
    button("\u672C\u673A\u8F6C PDF", () => invoke(), busy),
    busy && button("\u505C\u6B62\u8F6C\u6362", cancel),
    notice && h2("p", { role: "alert" }, notice),
    result && h2(
      "div",
      null,
      h2("p", { role: "status" }, { completed: "\u5DF2\u751F\u6210", cancelled: "\u5DF2\u53D6\u6D88", review: "\u6838\u5BF9\u5F85\u53D1\u539F\u4EF6", failed: "\u8F6C\u6362\u672A\u5B8C\u6210" }[result.status]),
      result.attempts.map((r, i) => h2("p", { key: i }, [r.backend, r.status || "", r.ok ? "\u6210\u529F" : r.error, r.classification].filter(Boolean).join(" \xB7 "))),
      result.base64 && button("\u4E0B\u8F7D\u8F6C\u6362 PDF", () => download("\u5DF2\u8F6C\u6362-r" + current.revision + ".pdf", result.base64)),
      result.available && h2(
        "div",
        null,
        h2("p", null, "\u6309\u70B9\u51FB\u987A\u5E8F\u9009\u62E9\u670D\u52A1\uFF0C\u4EC5\u77AC\u6001\u5931\u8D25\u4F1A\u6362\u4E0B\u4E00\u9879\u3002"),
        result.available.map((k) => h2("label", { key: k }, h2("input", {
          type: "checkbox",
          checked: order.includes(k),
          onChange: (e) => select(e.target.checked ? [...order, k] : order.filter((v) => v !== k))
        }), service[k])),
        h2("p", null, order.map((k) => service[k]).join(" \u2192 ")),
        button("\u9884\u68C0\u6240\u9009\u4E91\u670D\u52A1", () => invoke({ action: "review", ticket: result.ticket, cloud: order }), !order.length)
      ),
      result.original && h2(
        "div",
        null,
        h2("p", null, "\u539F\u4EF6\u672A\u7ECF\u81EA\u52A8\u8131\u654F\uFF0C\u5305\u542B\u6B63\u6587\u3001\u6279\u6CE8\u53CA\u9690\u85CF\u4FE1\u606F\u3002\u5C06\u6309\u5E8F\u53D1\u5F80 " + result.cloud.map((k) => service[k]).join(" \u2192 ") + "\u3002"),
        button("\u4E0B\u8F7D\u5E76\u6838\u5BF9\u672C\u6B21\u5F85\u53D1\u539F\u4EF6", () => download(result.filename, result.original)),
        h2("p", null, "SHA256 " + result.sha),
        h2("label", null, h2("input", { type: "checkbox", checked, onChange: (e) => check(e.target.checked) }), "\u5DF2\u6838\u5BF9\u5B8C\u6574\u539F\u4EF6\u5E76\u83B7\u51C6\u672C\u6B21\u5916\u53D1"),
        button("\u4F7F\u7528\u5DF2\u914D\u7F6E\u7684\u4E91\u540E\u7AEF\u91CD\u8BD5", () => invoke({ ticket: result.ticket, cloud: result.cloud, allowCloud: true, confirmed: true }), !checked)
      )
    ),
    result?.status !== "completed" && h2(
      "details",
      null,
      h2("summary", null, "\u4E91\u8F6C\u6362\u51ED\u636E \xB7 \u672C\u673A\u6240\u6709\u8005"),
      h2(
        "select",
        { value: backend, onChange: (e) => {
          choose2(e.target.value);
          secret.current.value = "";
        } },
        Object.entries(service).map(([value, label]) => h2("option", { value, key: value }, label))
      ),
      h2("input", { type: "password", ref: secret, autoComplete: "off", placeholder: backend === "gotenberg" ? "\u7528\u6237\u540D:\u5BC6\u7801\uFF08\u5730\u5740\u7531\u7BA1\u7406\u5458\u914D\u7F6E\uFF09" : "\u670D\u52A1\u4EE4\u724C" }),
      button("\u4FDD\u5B58\u51ED\u636E", () => {
        const credential = secret.current.value;
        secret.current.value = "";
        if (credential) invoke({ action: "configure", credential, backend });
      }, busy),
      button("\u5220\u9664\u51ED\u636E", () => {
        secret.current.value = "";
        invoke({ action: "configure", credential: "", backend });
      }, busy)
    )
  );
}

// plugins/dsh-engine/docs/client/pdf-assembly.js
init_define_import_meta_env();
var import_react2 = __toESM(require("react"), 1);
var { createElement: h3, useState: useState2, useRef: useRef2, useEffect: useEffect2 } = import_react2.default;
var button2 = (text2, onClick, disabled = false) => h3("button", { type: "button", onClick, disabled }, text2);
async function fileData(file) {
  if (!file || file.size > 32 * 1024 * 1024) throw Error("\u8BF7\u9009\u53D6 32 MiB \u5185\u7684\u6587\u4EF6");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { name: file.name, content: btoa(binary) };
}
function download2(result) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(result.content), (c) => c.charCodeAt(0))], { type: result.filename.endsWith(".pdf") ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
  a.download = result.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3e4);
}
function PdfAssembly({ api: api2, documents, current }) {
  const [items, setItems] = useState2([]), [fields, setFields] = useState2([]), [values, setValues] = useState2({});
  const [pdfa, setPdfa] = useState2(false);
  const [flat, flatten] = useState2(false), [toc, setToc] = useState2(true), [overlay, stamp] = useState2(), [pages, range] = useState2("all");
  const [result, setResult] = useState2(), [error, warn] = useState2(""), [job, setJob] = useState2("");
  const [signature, confirm2] = useState2(false), [signatures, setImages] = useState2({}), [sha, setSha] = useState2(""), [progress, stage] = useState2("");
  const secret = useRef2(), output = useRef2(), live = useRef2(true), active = useRef2("");
  const stop = () => {
    if (active.current) api2("pdf-tools/cancel", { requestId: active.current }).catch((e) => {
      if (live.current) warn(e.message);
    });
  };
  useEffect2(() => {
    live.current = true;
    return () => {
      live.current = false;
      stop();
    };
  }, []);
  function change(rows) {
    setItems(rows);
    setFields([]);
    setValues({});
    setImages({});
    setResult();
    setSha("");
    warn("");
    confirm2(false);
  }
  function move(from, to) {
    const copy = items.slice();
    copy.splice(to, 0, copy.splice(from, 1)[0]);
    change(copy);
  }
  async function run(mode, rows = items) {
    if (active.current) return;
    const requestId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    active.current = requestId;
    setJob(requestId);
    warn("");
    stage("\u8BFB\u53D6\u6750\u6599");
    setResult();
    const passwords = secret.current.value.split("\n").filter(Boolean);
    const outputPassword = output.current.value;
    secret.current.value = "";
    output.current.value = "";
    try {
      const files = [];
      for (const item of rows) files.push(item.file ? await fileData(item.file) : { documentId: item.id, revision: item.revision, caseId: item.case_id });
      const q = { passwords, requestId, confirmSignature: signature };
      let route = "pdf/assemble";
      if (mode === "extract" || mode === "fill") {
        route = "pdf/acroform";
        Object.assign(q, { file: files[0], mode, expected_revision: sha });
        if (mode === "fill") {
          const identity = (i) => ({ field_id: fields[i].name, page: fields[i].page, widget: fields[i].widget });
          q.flatten = flat;
          q.values = Object.entries(values).map(([i, value]) => ({ ...identity(i), value }));
          q.signatures = [];
          for (const [i, file] of Object.entries(signatures)) if (file) {
            if (!window.confirm("\u5C06\u6240\u9009\u56FE\u7247\u653E\u5165 " + fields[i].name + " \u7B2C " + fields[i].page + " \u9875\uFF0C\u4EC5\u4F5C\u56FE\u50CF\u5370\u8BB0\u3002\u7EE7\u7EED\u5417\uFF1F")) return;
            q.signatures.push({ ...identity(i), file: await fileData(file), confirmed: true });
          }
        }
      } else {
        q.items = files;
        q.includeToc = mode === "preview" ? false : toc;
        if (mode === "preview") q.derivative = true;
        if (mode === "docx") q.output = "docx";
        if (mode === "pdf") {
          if (overlay) q.overlay = { file: await fileData(overlay), pages };
          if (pdfa) q.pdfa = true;
          if (outputPassword) q.outputPassword = outputPassword;
        }
      }
      if (!live.current || active.current !== requestId) return;
      stage({ extract: "\u8BFB\u53D6\u8868\u5355", fill: "\u751F\u6210\u586B\u5199\u526F\u672C", pdf: "\u8F6C\u6362\u5E76\u5408\u5377", docx: "\u5408\u5E76 Word", preview: "\u751F\u6210\u6587\u4E66\u9884\u89C8" }[mode]);
      const response = await api2(route, q);
      if (!live.current) return;
      if (response.fields) {
        setFields(response.fields);
        setSha(response.sha256);
        setValues({});
        setImages({});
      }
      setResult(response);
    } catch (e) {
      if (live.current) warn(e.message);
    } finally {
      active.current = "";
      setJob("");
      stage("");
    }
  }
  function fieldControl(field3, i) {
    const update = (value2) => {
      const copy = { ...values };
      if (field3.type === "radio") {
        for (const n of Object.keys(copy)) if (fields[n].name === field3.name) delete copy[n];
      }
      copy[i] = value2;
      setValues(copy);
    };
    const value = values[i] ?? field3.value;
    if (field3.readOnly || field3.signed || field3.type === "push") return "\u53EA\u8BFB\u6216\u5DF2\u7B7E\u7F72";
    if (field3.type === "signature") return h3("input", { type: "file", accept: ".png,.jpg,.jpeg", onChange: (e) => setImages({ ...signatures, [i]: e.target.files[0] }) });
    if (field3.type === "checkbox" || field3.type === "radio") {
      const selected = Object.keys(values).find((n) => fields[n].name === field3.name);
      return h3("input", {
        type: field3.type,
        name: field3.name,
        checked: selected === void 0 ? field3.options.includes(value) : selected === String(i) && field3.options.includes(value),
        onChange: (e) => update(e.target.checked ? field3.options[0] : "Off")
      });
    }
    if (field3.type === "choice" || field3.type === "multi") return h3("select", { multiple: field3.type === "multi", value: value || "", onChange: (e) => update(field3.type === "multi" ? Array.from(e.target.selectedOptions, (o) => o.value) : e.target.value) }, field3.options.map((o) => h3("option", { key: o }, o)));
    return h3(field3.multiline ? "textarea" : "input", { value: value || "", onChange: (e) => update(e.target.value) });
  }
  return h3(
    "details",
    { style: { flexShrink: 0, maxHeight: "62vh", overflow: "auto" } },
    h3("summary", null, "\u8868\u5355\u586B\u5199\u4E0E\u6709\u5E8F\u5408\u5377"),
    h3(
      "fieldset",
      { disabled: !!job },
      h3("label", null, "\u6DFB\u52A0\u672C\u673A\u6750\u6599", h3("input", { type: "file", multiple: true, accept: ".pdf,.doc,.docx,.png,.jpg,.jpeg,.tif,.bmp,.webp", onChange: (e) => {
        change(items.concat(Array.from(e.target.files, (file) => ({ file, name: file.name }))));
        e.target.value = "";
      } })),
      h3(
        "select",
        { "aria-label": "\u6DFB\u52A0\u6587\u4E66\u7248\u672C", value: "", onChange: (e) => {
          const doc = documents.find((d) => d.id === e.target.value);
          if (doc) change([...items, doc]);
        } },
        h3("option", { value: "" }, "\u6DFB\u52A0\u6587\u4E66\u7248\u672C"),
        documents.map((d) => h3("option", { key: d.id, value: d.id }, d.title + " \xB7 r" + d.revision))
      ),
      current && button2("\u751F\u6210\u5F53\u524D\u7248 PDF \u9884\u89C8", () => run("preview", [current])),
      h3("ol", null, items.map((item, i) => h3(
        "li",
        { key: i, draggable: !job, onDragStart: (e) => e.dataTransfer.setData("text/plain", String(i)), onDragOver: (e) => e.preventDefault(), onDrop: (e) => {
          e.preventDefault();
          const from = Number(e.dataTransfer.getData("text/plain"));
          if (!job && items[from]) move(from, i);
        } },
        item.name || item.title + " \xB7 r" + item.revision,
        button2("\u4E0A\u79FB", () => move(i, i - 1), !i),
        button2("\u4E0B\u79FB", () => move(i, i + 1), i === items.length - 1),
        button2("\u79FB\u9664", () => change(items.filter((_, n) => n !== i)))
      ))),
      h3("label", null, "\u539F\u4EF6\u53E3\u4EE4\uFF08\u6BCF\u6B21\u586B\u5199\uFF0C\u63D0\u4EA4\u540E\u6E05\u9664\uFF09", h3("input", { type: "password", ref: secret, autoComplete: "new-password" })),
      h3("label", null, h3("input", { type: "checkbox", checked: signature, onChange: (e) => confirm2(e.target.checked) }), "\u5141\u8BB8\u4FEE\u6539\u5DF2\u7B7E\u7F72\u526F\u672C\uFF0C\u7B7E\u540D\u53EF\u80FD\u5931\u6548"),
      h3("p", null, button2("\u8BFB\u53D6\u8868\u5355\u5B57\u6BB5", () => run("extract"), items.length !== 1)),
      fields.map((f, i) => h3("p", { key: i }, h3("label", null, f.name + " \xB7 " + f.type + " \xB7 \u7B2C " + f.page + " \u9875 \xB7 " + (f.filled ? "\u5DF2\u6709\u503C" : "\u672A\u586B") + " ", fieldControl(f, i)))),
      fields.length > 0 && h3("div", null, h3("label", null, h3("input", { type: "checkbox", checked: flat, onChange: (e) => flatten(e.target.checked) }), "\u5C55\u5E73\uFF08\u526F\u672C\u5C06\u4E0D\u80FD\u7EE7\u7EED\u586B\u8868\uFF09"), button2("\u751F\u6210\u586B\u5199\u526F\u672C", () => run("fill"))),
      h3("p", null, h3("label", null, h3("input", { type: "checkbox", checked: toc, onChange: (e) => setToc(e.target.checked) }), "\u751F\u6210\u76EE\u5F55\u4E0E\u4E66\u7B7E")),
      h3("label", null, "\u53E0\u5370 PDF", h3("input", { type: "file", accept: ".pdf", onChange: (e) => stamp(e.target.files[0]) })),
      overlay && h3("label", null, "\u8F93\u51FA\u9875\u542B\u76EE\u5F55\uFF0C\u53EF\u586B all\u3001odd\u3001even\u3001first\u3001last \u6216 2-3,5", h3("input", { value: pages, onChange: (e) => range(e.target.value) })),
      h3("label", null, h3("input", { type: "checkbox", checked: pdfa, onChange: (e) => {
        setPdfa(e.target.checked);
        output.current.value = "";
      } }), "\u5F52\u6863 PDF/A-2b\uFF08\u4E0D\u53EF\u52A0\u5BC6\uFF0C\u9700\u672C\u5730 Ghostscript\u3001RGB ICC \u548C veraPDF\uFF09"),
      h3("label", null, "\u8F93\u51FA PDF \u53E3\u4EE4\uFF08\u53EF\u9009\uFF09", h3("input", { type: "password", disabled: pdfa, ref: output, autoComplete: "new-password" })),
      h3("p", null, button2("\u6309\u5E8F\u5408\u5377", () => run("pdf"), !items.length), button2("\u4EC5\u5408\u5E76 Word", () => run("docx"), !items.length))
    ),
    job && h3("p", { role: "status" }, progress, button2("\u505C\u6B62\u5408\u5377\u4EFB\u52A1", stop)),
    error && h3("p", { role: "alert" }, error),
    result?.pdfa && h3("p", { role: "status" }, result.pdfa + " \u5DF2\u901A\u8FC7 " + result.validator + " \u6821\u9A8C"),
    result?.warning && h3("p", null, result.warning),
    result?.status === "cancelled" && h3("p", null, "\u4EFB\u52A1\u5DF2\u505C\u6B62"),
    result?.results?.map((r) => h3("p", { key: r.index }, r.index + 1 + " \xB7 " + (r.error || r.name + " \u5DF2\u5904\u7406"), r.error && items[r.index] && button2("\u5355\u4EF6\u91CD\u8BD5", () => run("pdf", [items[r.index]])))),
    result?.content && button2((result.status === "partial" ? "\u4EC5\u542B\u6210\u529F\u4EF6 \xB7 " : "") + "\u4E0B\u8F7D " + result.filename, () => download2(result))
  );
}

// plugins/dsh-engine/docs/client/approval-review.js
init_define_import_meta_env();
var import_react3 = require("react");
var button3 = (label, onClick, disabled = false) => (0, import_react3.createElement)("button", { type: "button", onClick, disabled }, label);
var field = (name, label, value = "", type = "text") => (0, import_react3.createElement)("label", null, label, (0, import_react3.createElement)("input", { name, type, defaultValue: value, required: true, style: { width: "96%" } }));
var block = (title, ...items) => (0, import_react3.createElement)("details", { className: "jd-change" }, (0, import_react3.createElement)("summary", null, title), ...items);
var p = (...args) => (0, import_react3.createElement)("p", null, ...args);
var pretty = (data) => JSON.stringify(data, null, 2);
var state = { pending: "\u5F85\u590D\u6838", draft: "\u8349\u7A3F", approved: "\u5DF2\u901A\u8FC7", awaiting: "\u590D\u6838\u4E2D", rejected: "\u5DF2\u9000\u56DE", cancelled: "\u5DF2\u53D6\u6D88", needs_review: "\u5F53\u524D\u7248\u672C\u5F85\u590D\u6838", open: "\u53EF\u590D\u6838", decided: "\u5DF2\u51B3\u5B9A", revoked: "\u5DF2\u64A4\u9500", expired: "\u5DF2\u8FC7\u671F", stale: "\u7248\u672C\u5DF2\u5931\u6548" };
var roles = { owner: "\u7BA1\u7406\u4EBA", viewer: "\u53EA\u8BFB", reviewer: "\u590D\u6838\u8BC4\u8BED", approver: "\u5BA1\u6279\u4EBA", exporter: "\u5BFC\u51FA", drafter: "\u8D77\u8349\u4EBA" };
function choose(name, value) {
  return (0, import_react3.createElement)("select", { name, defaultValue: value }, Object.entries(roles).filter(([k]) => k !== "owner").map(([k, label]) => (0, import_react3.createElement)("option", { key: k, value: k }, label)));
}
function ApprovalReviewPage({ api: api2, current, dirty }) {
  const [key, select] = (0, import_react3.useState)(current?.id || ""), [row, set] = (0, import_react3.useState)(), [notice, warn] = (0, import_react3.useState)(""), [link, expose] = (0, import_react3.useState)("");
  const [working, busy] = (0, import_react3.useState)(false), epoch = (0, import_react3.useRef)(0);
  const id = current?.id || key;
  async function refresh() {
    if (!id) return;
    const stamp = ++epoch.current;
    const get = (path) => api2(path + "?documentId=" + encodeURIComponent(id));
    try {
      const members2 = await get("governance/members");
      const [review, events2, publicState] = await Promise.all([
        get("approvals/instances"),
        get("governance/log"),
        members2.role === "owner" ? api2("public-approvals/link", { documentId: id, action: "list" }).catch(() => ({ items: [], available: false })) : null
      ]);
      if (stamp === epoch.current) set({ ...members2, ...review, events: events2.events, publicState });
    } catch (e) {
      if (stamp === epoch.current) {
        set(null);
        expose("");
        warn(e.message);
      }
    }
  }
  (0, import_react3.useEffect)(() => {
    set(null);
    warn("");
    expose("");
    refresh();
    return () => {
      epoch.current++;
    };
  }, [id]);
  async function send(path, q) {
    const stamp = epoch.current;
    busy(true);
    warn("");
    try {
      const result = await api2(path, { documentId: id, revision: row.revision, ...q });
      if (stamp !== epoch.current) return;
      if (result.url) expose(result.url);
      if (q.action === "revoke") expose("");
      warn(result.required_roles ? "\u6240\u9700\u89D2\u8272 " + result.required_roles.join("\u3001") + "\uFF0C\u7F3A\u5C11 " + (result.missing_roles.join("\u3001") || "\u65E0") : "\u64CD\u4F5C\u5DF2\u8BB0\u5F55");
      await refresh();
    } catch (e) {
      if (stamp === epoch.current) warn(e.message);
    } finally {
      busy(false);
    }
  }
  function form(label, handle, ...fields) {
    return (0, import_react3.createElement)("form", { onSubmit: (e) => {
      e.preventDefault();
      try {
        handle(Object.fromEntries(new window.FormData(e.currentTarget)));
      } catch {
        warn("\u8BF7\u68C0\u67E5 JSON \u683C\u5F0F");
      }
    } }, ...fields, (0, import_react3.createElement)("button", { type: "submit" }, label));
  }
  const owner = row?.role === "owner", local = row?.basis === "local_single_user", grant = "governance/members/grant", revoke = "governance/members/revoke";
  const jsonField = (label, value) => (0, import_react3.createElement)("label", null, label, (0, import_react3.createElement)("textarea", { name: "data", rows: 8, style: { width: "96%" }, defaultValue: pretty(value) }));
  function setup() {
    const example = ["Draft", "Review", "Publish"].map((name) => ({ name, approvers: [row.principal] }));
    const policy = row.policy ? JSON.parse(row.policy.policy_json) : { roles: [{ key: "legal", approvers: [row.principal] }], rules: [{ key: "terms", roleKey: "legal", pattern: "liability", flags: "i" }] };
    return block(
      "\u8282\u70B9\u4E0E\u5BA1\u6279\u89C4\u5219",
      p("\u5BA1\u6279\u4EBA\u586B\u5199\u5DF2\u6388\u6743\u7684\u6210\u5458 ID\u3002\u793A\u4F8B\u89C4\u5219\u987B\u786E\u8BA4\u4FDD\u5B58\u540E\u624D\u542F\u7528\u3002"),
      form("\u65B0\u589E\u6D41\u7A0B", (q) => send("approvals/flows", { name: q.name, nodes: JSON.parse(q.data) }), field("name", "\u6D41\u7A0B\u540D\u79F0"), jsonField("\u987A\u5E8F\u8282\u70B9", example)),
      row.flows.map((f) => (0, import_react3.createElement)("div", { key: f.id + f.revision }, form("\u4FDD\u5B58\u6D41\u7A0B r" + f.revision, (q) => send("approvals/flows", { flowId: f.id, flowRevision: f.revision, name: q.name, nodes: JSON.parse(q.data) }), field("name", "\u540D\u79F0", f.name), jsonField("\u8282\u70B9", JSON.parse(f.nodes_json))))),
      form("\u4FDD\u5B58\u5BA1\u6279\u77E9\u9635", (q) => send("approvals/rules", { policy: JSON.parse(q.data), policyRevision: row.policy?.revision }), jsonField("\u89D2\u8272\u3001\u6B63\u5219\u548C\u4F18\u5148\u7EA7", policy))
    );
  }
  function members() {
    return block(
      "\u6210\u5458\u3001\u5206\u4EAB\u5F15\u7528\u4E0E\u6D3B\u52A8",
      p("\u6587\u4E66\u6743\u9650\u72EC\u7ACB\u4E8E Word \u4F5C\u8005\u548C\u5EFA\u8BAE\u4EBA\u3002\u56E2\u961F\u9080\u8BF7\u63A5\u53D7\u540E\u4ECD\u987B\u6388\u4E88\u6848\u4EF6\u53CA\u6587\u4E66\u6743\u9650\u3002\u672A\u81EA\u52A8\u53D1\u9001\u901A\u77E5\u3002"),
      row.members.map((m) => (0, import_react3.createElement)(
        "div",
        { key: m.principal + m.revision },
        p(m.principal, " \xB7 ", roles[m.role]),
        owner && m.role !== "owner" && form("\u8C03\u6574\u89D2\u8272", (q) => send(grant, { principal: m.principal, memberRevision: m.revision, role: q.role }), choose("role", m.role)),
        owner && m.role !== "owner" && button3("\u64A4\u9500\u6210\u5458", () => send(revoke, { principal: m.principal, memberRevision: m.revision }))
      )),
      owner && !local && form("\u6388\u4E88\u89D2\u8272", (q) => send(grant, { ...q, memberRevision: row.revoked.find((m) => m.principal === q.principal)?.revision }), field("principal", "\u56E2\u961F\u6210\u5458 ID"), choose("role")),
      owner && !local && form("\u5173\u8054\u9080\u8BF7", (q) => send(grant, q), field("shareRef", "\u56E2\u961F\u9080\u8BF7\u6216\u8BBF\u5BA2\u6388\u6743 ID"), (0, import_react3.createElement)("label", null, (0, import_react3.createElement)("input", { type: "checkbox", name: "guest" }), "\u7ED1\u5B9A\u672C\u7248\u672C\u8BBF\u5BA2\u6388\u6743\uFF08\u53EA\u8BFB/\u5EFA\u8BAE/\u7F16\u8F91\u5BF9\u5E94\u53EA\u8BFB/\u590D\u6838\u8BC4\u8BED/\u8D77\u8349\u4EBA\uFF09"), choose("role")),
      row.shares.map((m) => (0, import_react3.createElement)(
        "div",
        { key: m.share_ref + m.revision },
        p(m.share_ref, " \xB7 ", roles[m.role], m.revoked_at ? " \xB7 \u5DF2\u64A4\u9500" : ""),
        !m.revoked_at && form("\u8C03\u6574\u5F15\u7528", (q) => send(grant, { shareRef: m.share_ref, shareRevision: m.revision, guest: !!m.principal, ...q }), choose("role", m.role)),
        !m.revoked_at && button3("\u64A4\u9500\u5F15\u7528", () => send(revoke, { shareRef: m.share_ref, shareRevision: m.revision }))
      )),
      row.events.map((v) => (0, import_react3.createElement)("p", { key: v.id }, v.actor + " \xB7 " + v.action + " \xB7 " + v.target + " \xB7 " + new Date(v.acted_at).toLocaleString(), v.action === "comment" && " \xB7 " + JSON.parse(v.detail).comment))
    );
  }
  function publicLinks() {
    const available = row.publicState.available;
    return block(
      "\u5916\u90E8\u6761\u76EE\u590D\u6838",
      available ? form(
        "\u786E\u8BA4\u516C\u5F00\u5E76\u751F\u6210\u4E00\u6B21\u51B3\u5B9A\u94FE\u63A5",
        (q) => send("public-approvals/link", { items: JSON.parse(q.data), ttl: Number(q.hours) * 36e5, confirm: true }),
        p("\u4EC5\u516C\u5F00\u4E0B\u5217\u6761\u76EE\u3002\u6301\u94FE\u63A5\u8005\u53EF\u4E00\u6B21\u51B3\u5B9A\uFF0C\u8BF7\u5148\u6838\u5BF9\u62AB\u9732\u8303\u56F4\u3002"),
        jsonField("\u516C\u5F00\u6761\u76EE", [{ title: "", reason: "" }]),
        field("hours", "\u5C0F\u65F6", "24", "number")
      ) : p("\u516C\u5F00\u590D\u6838\u7F51\u5173\u6216\u7BA1\u7406\u6743\u9650\u4E0D\u53EF\u7528 \xB7 public_egress_unavailable"),
      link && (0, import_react3.createElement)("div", null, (0, import_react3.createElement)("textarea", { value: link, readOnly: true, "aria-label": "\u4EC5\u5C55\u793A\u4E00\u6B21\u7684\u590D\u6838\u94FE\u63A5" }), button3("\u9690\u85CF\u94FE\u63A5", () => expose(""))),
      row.publicState.items.map((m) => (0, import_react3.createElement)(
        "div",
        { key: m.id },
        p("r" + m.document_revision, " \xB7 ", state[m.state], " \xB7 ", new Date(m.expires_at).toLocaleString(), m.decision === "approve" ? " \xB7 \u901A\u8FC7" : m.decision === "reject" ? " \xB7 \u9000\u56DE" : ""),
        m.state === "open" && button3("\u64A4\u9500\u94FE\u63A5", () => send("public-approvals/link", { action: "revoke", linkId: m.id }))
      ))
    );
  }
  const blocked = dirty || current && row && current.revision !== row.revision;
  return (0, import_react3.createElement)(
    "section",
    { className: "jd-change", "data-approval-review": "1" },
    (0, import_react3.createElement)("h2", null, "\u6587\u4E66\u590D\u6838"),
    !current && form("\u6253\u5F00\u590D\u6838", (q) => select(q.id), field("id", "\u6587\u4E66 ID", id)),
    id && button3("\u5237\u65B0\u590D\u6838", refresh, working),
    notice && (0, import_react3.createElement)("p", { role: "status" }, notice),
    blocked && p("\u8BF7\u4FDD\u5B58\u6216\u91CD\u65B0\u8F7D\u5165\u5F53\u524D\u7248\u672C\u540E\u518D\u590D\u6838\u3002"),
    row && (0, import_react3.createElement)(
      "fieldset",
      { disabled: working || blocked, style: { minWidth: 0, border: 0, padding: 0 } },
      p(row.title, " \xB7 r" + row.revision, " \xB7 ", state[row.status]),
      p(id, " \xB7 ", roles[row.role]),
      p(local ? "\u4EC5\u672C\u673A\u81EA\u67E5\uFF0C\u672A\u9001\u4EA4\u56E2\u961F\uFF0C\u4E0D\u6784\u6210\u53CC\u4EBA\u590D\u6838\u3002" : "\u5BA1\u6279\u53EA\u8BB0\u5F55\u6D41\u7A0B\u72B6\u6001\uFF0C\u4E0D\u66FF\u4EE3\u7B7E\u7AE0\u6216\u6CD5\u5F8B\u5224\u65AD\u3002"),
      block("\u67E5\u770B\u5DF2\u5B58\u6B63\u6587", p(row.content || "\u4EC5\u6709\u9644\u4EF6\uFF0C\u8BF7\u6838\u5BF9\u539F\u4EF6\u540E\u518D\u51B3\u7B56\u3002")),
      row.role === "drafter" && !current && form("\u4FDD\u5B58\u6B63\u6587", (q) => send("documents/update", { id, expected_revision: row.revision, content: q.data, documentId: void 0, revision: void 0 }), (0, import_react3.createElement)("textarea", { name: "data", rows: 8, defaultValue: row.content })),
      ["owner", "reviewer", "approver"].includes(row.role) && form("\u5199\u590D\u6838\u8BC4\u8BED", (q) => send(grant, { ...q, action: "comment" }), field("comment", "\u8BC4\u8BED")),
      owner && setup(),
      button3("\u6309\u5BA1\u6279\u89C4\u5219\u5206\u6790", () => send("approvals/rules/evaluate", {})),
      row.matches.map((v) => {
        const data = JSON.parse(v.result);
        return (0, import_react3.createElement)("p", { key: v.id }, "r" + data.version + " \xB7 \u77E9\u9635 " + data.policyRevision + " \xB7 \u547D\u4E2D " + (data.matches.join("\u3001") || "\u65E0") + " \xB7 \u9700\u8981 " + (data.required_roles.join("\u3001") || "\u65E0") + " \xB7 \u7F3A\u5C11 " + (data.missing_roles.join("\u3001") || "\u65E0"));
      }),
      (owner || row.role === "drafter") && form("\u521B\u5EFA\u590D\u6838\u8349\u7A3F", (q) => send("approvals/requests/create", q), field("reason", "\u8BF7\u6C42\u8BF4\u660E")),
      row.requests.map((r) => (0, import_react3.createElement)(
        "div",
        { key: r.id },
        p("r" + r.document_revision + " \xB7 " + state[r.state] + " \xB7 " + r.reason),
        owner && r.state === "draft" && r.document_revision === row.revision && form(local ? "\u53D1\u8D77\u672C\u673A\u81EA\u67E5" : "\u53D1\u8D77\u4EBA\u5DE5\u590D\u6838", (q) => {
          const flow = row.flows.find((f) => f.id === q.flowId);
          send("approvals/instances/create", { ...q, flowRevision: flow?.revision, policyRevision: row.policy?.revision, requestId: r.id, requestRevision: r.revision, localReview: local });
        }, (0, import_react3.createElement)("select", { name: "flowId" }, (0, import_react3.createElement)("option", { value: "" }, "\u6309\u5DF2\u914D\u7F6E\u89C4\u5219"), row.flows.map((f) => (0, import_react3.createElement)("option", { key: f.id, value: f.id }, f.name))))
      )),
      row.instances.map((v) => (0, import_react3.createElement)(
        "article",
        { key: v.id },
        p("r" + v.document_revision + " \xB7 " + v.node.name + " \xB7 " + state[v.state] + (v.current ? "" : " \xB7 \u5386\u53F2")),
        v.canDecide && form(
          "\u63D0\u4EA4\u51B3\u5B9A",
          (q) => send("approvals/instances/decide", { instanceId: v.id, instanceRevision: v.revision, ...q }),
          (0, import_react3.createElement)("select", { name: "decision" }, (0, import_react3.createElement)("option", { value: "approve" }, "\u901A\u8FC7"), (0, import_react3.createElement)("option", { value: "reject" }, "\u9000\u56DE")),
          field("comment", "\u610F\u89C1")
        ),
        owner && v.current && v.state === "pending" && button3("\u53D6\u6D88\u590D\u6838", () => send("approvals/instances/decide", { instanceId: v.id, instanceRevision: v.revision, decision: "cancel" }))
      )),
      block("\u6D41\u8F6C\u65E5\u5FD7", row.logs.map((l) => (0, import_react3.createElement)("p", { key: l.id }, "r" + l.document_revision + " \xB7 " + l.reviewer_principal + " \xB7 " + l.from_node + " \u2192 " + l.to_node + " \xB7 " + l.decision + " \xB7 " + l.comment + " \xB7 " + l.identity_basis))),
      members(),
      owner && publicLinks()
    )
  );
}

// plugins/dsh-engine/docs/client/actions-panel.js
init_define_import_meta_env();
var React3 = require("react");
var { createElement: h5, useState: useState4, useRef: useRef4, useEffect: useEffect4 } = React3;
var status = {
  skipped: "\u91CD\u590D\u5DF2\u8DF3\u8FC7",
  queued: "\u6392\u961F\u4E2D",
  running: "\u8FD0\u884C\u4E2D",
  cancelling: "\u6B63\u5728\u4E2D\u65AD",
  cancelled: "\u5DF2\u53D6\u6D88",
  completed: "\u5DF2\u5B8C\u6210",
  failed: "\u5931\u8D25",
  partial: "\u90E8\u5206\u5B8C\u6210",
  awaiting_import: "\u7B49\u5F85\u5BFC\u5165",
  withdrawn: "\u5DF2\u64A4\u56DE"
};
var events = { manual: "\u4EC5\u624B\u52A8", document_imported: "\u6587\u6863\u5165\u5E93", document_saved: "\u6587\u6863\u4FDD\u5B58", thread_message: "\u5DF2\u7ED1\u5B9A\u4F1A\u8BDD\u7684\u65B0\u5E16\u548C\u6D88\u606F" };
var initial = { name: "", event: "manual", task: "agent", instructions: "", roles: "\u6587\u4E66\u52A9\u7406", enabled: false, tool: false };
var format = (value) => JSON.stringify(value, null, 2);
function ActionsPanel({ api: api2, libraryId, documents, refresh, open }) {
  const [data, setData] = useState4({ actions: [], batches: [], analyses: [] });
  const [form, setForm] = useState4(initial);
  const [selected, setSelected] = useState4([]);
  const [notice, setNotice] = useState4("");
  const [busy, setBusy] = useState4(false);
  const [inspected, setInspected] = useState4(null);
  const [exchange, setExchange] = useState4("");
  const [preview, setPreview] = useState4(null);
  const [analyzer, setAnalyzer] = useState4({ name: "", toolId: "", labels: "\u98CE\u9669", description: "" });
  const [expanded, setExpanded] = useState4(false);
  const [all, setAll] = useState4(false);
  const [pi, setPi] = useState4(false);
  const [external, setExternal] = useState4(false);
  const alive = useRef4(false);
  const query = (path, input2 = {}) => api2(path, { ...input2, libraryId });
  const reload = async () => {
    const next = await query("actions/state");
    if (alive.current) setData(next);
  };
  useEffect4(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect4(() => {
    if (!expanded || busy) return;
    let active = true;
    const poll = () => query("actions/state").then((result) => {
      if (active) setData(result);
    }).catch((error) => {
      if (active) {
        setData({ actions: [], batches: [], analyses: [] });
        setNotice(error.message);
      }
    });
    poll();
    const timer = setInterval(poll, 4e3);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [expanded, busy]);
  const run = async (fn) => {
    setBusy(true);
    setNotice("");
    try {
      await fn();
      if (!alive.current) return;
      await reload();
      await refresh();
    } catch (error) {
      if (alive.current) setNotice(error.message);
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const button5 = (title, fn, disabled = false) => h5("button", { type: "button", disabled: busy || disabled, onClick: () => run(fn) }, title);
  const field3 = (label, key, source = form, write = setForm, large = false) => h5(
    "label",
    { style: { display: "block" } },
    label,
    h5(large ? "textarea" : "input", { value: source[key] || "", onChange: (e) => write({ ...source, [key]: e.target.value }) })
  );
  const check = (label, value, change) => h5(
    "label",
    { style: { display: "block" } },
    h5("input", { type: "checkbox", checked: value, onChange: (e) => change(e.target.checked) }),
    label
  );
  const choose2 = (title, key, choices) => h5("label", null, title, h5(
    "select",
    { value: form[key] || "", onChange: (e) => setForm({ ...form, [key]: e.target.value }) },
    Object.entries(choices).map(([value, label]) => h5("option", { value, key: value }, label))
  ));
  const input = { documentIds: selected, wholeLibrary: all };
  const inspect = async (documentId, revision, page) => {
    const row = await query("actions/read", { documentId, revision });
    setInspected({ ...row, page, documentId });
  };
  const register = async () => {
    const labels = analyzer.labels.split(/[,，]/).map((label) => ({ id: label.trim(), text: label.trim() }));
    await query("analyzer/register", { ...analyzer, labels });
  };
  const configure = async () => {
    const roles2 = form.roles.split(/[,，]/).map((r) => r.trim());
    await query("actions/define", {
      ...input,
      ...form,
      roles: roles2,
      confirmAutomatic: form.enabled,
      toolScope: form.tool ? ["evidence_list"] : [],
      confirmPi: pi
    });
    setForm(initial);
  };
  const actions = data.actions.filter((a) => a.kind === "action");
  const analyzers = data.actions.filter((a) => a.kind === "analyzer");
  const readout = (obj) => h5("pre", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 260, overflow: "auto" } }, format(obj));
  return h5(
    "details",
    { "data-document-actions": "1", onToggle: (e) => {
      if (e.target === e.currentTarget) setExpanded(e.target.open);
    } },
    h5("summary", null, "\u6587\u4E66\u52A8\u4F5C\u4E0E\u5206\u6790"),
    h5("p", null, libraryId ? "\u5F53\u524D\u6848\u5377 " + libraryId : "\u4EC5\u672C\u673A\u672A\u5F52\u6848\u5E93", " \xB7 \u5E94\u7528\u5173\u95ED\u65F6\u6682\u505C\u3002\u5F02\u5E38\u4E2D\u65AD\u7684\u6A21\u578B\u56DE\u5408\u8BF7\u5148\u6838\u5BF9\u518D\u91CD\u8BD5\u3002"),
    notice && h5("p", { role: "alert" }, notice),
    button5("\u5237\u65B0\u4EFB\u52A1", reload),
    button5("\u68C0\u67E5\u7ED1\u5B9A\u6D88\u606F\u5E76\u6062\u590D\u6392\u961F\u9879", () => query("actions/resume")),
    h5(
      "fieldset",
      null,
      h5("legend", null, "\u9009\u5B9A\u6587\u4E66"),
      documents.filter((d) => d.case_id === libraryId).map((d) => h5(
        "div",
        { key: d.id },
        check(d.title + " \xB7 V" + d.revision, selected.includes(d.id), (on) => setSelected(on ? [...selected, d.id] : selected.filter((id) => id !== d.id)))
      )),
      check("\u6574\u5E93\u5904\u7406\uFF08\u542B\u672A\u5217\u51FA\u9879\uFF09", all, setAll)
    ),
    check("\u540C\u610F\u5C06\u672C\u6B21\u6750\u6599\u4EA4\u7ED9\u5F53\u524D Pi \u6A21\u578B\uFF1B\u81EA\u52A8\u89C4\u5219\u6301\u7EED\u751F\u6548\u81F3\u5173\u95ED", pi, setPi),
    h5(
      "fieldset",
      null,
      h5("legend", null, form.id ? "\u7F16\u8F91\u52A8\u4F5C V" + form.version : "\u65B0\u52A8\u4F5C"),
      field3("\u52A8\u4F5C\u540D\u79F0", "name"),
      choose2("\u4EFB\u52A1", "task", { agent: "\u4F1A\u8BDD\u5916\u4EFB\u52A1", extract: "\u5224\u51B3\u4E66\u8981\u7D20\u62BD\u53D6", analysis: "\u4EBA\u5DE5\u4EA4\u6362\u5206\u6790" }),
      choose2("\u89E6\u53D1\u6761\u4EF6", "event", events),
      form.event === "thread_message" && field3("\u540C\u6848\u4F1A\u8BDD ID", "threadId"),
      form.event !== "manual" && check("\u660E\u786E\u542F\u7528\u6B64\u5E93\u81EA\u52A8\u89E6\u53D1\uFF08\u5355\u673A\uFF09", form.enabled, (v) => setForm({ ...form, enabled: v })),
      form.task === "agent" && h5(
        React3.Fragment,
        null,
        field3("\u6307\u4EE4", "instructions", form, setForm, true),
        field3("\u89D2\u8272\uFF08\u9017\u53F7\u5206\u9694\uFF09", "roles"),
        check("\u4EC5\u5141\u8BB8\u6587\u4E66\u8BC1\u636E\u6E05\u5355\u5DE5\u5177\uFF1B\u4E0D\u52FE\u9009\u65F6\u65E0\u5DE5\u5177", form.tool, (v) => setForm({ ...form, tool: v }))
      ),
      form.task === "analysis" && choose2("\u5206\u6790\u5668", "analyzerId", { "": "\u8BF7\u9009\u62E9", ...Object.fromEntries(analyzers.filter((a) => !a.toolId).map((a) => [a.id, a.name])) }),
      button5("\u4FDD\u5B58\u52A8\u4F5C", configure),
      button5("\u91CD\u7F6E", () => setForm(initial))
    ),
    actions.map((a) => h5(
      "article",
      { key: a.id, className: "jd-change" },
      h5("strong", null, a.name + " \xB7 V" + a.version + " \xB7 " + events[a.event] + (a.enabled ? " \xB7 \u5DF2\u542F\u7528" : " \xB7 \u4E0D\u81EA\u52A8\u89E6\u53D1")),
      button5("\u7F16\u8F91", () => {
        setForm({ ...a, roles: a.roles?.join("\uFF0C") || "\u6587\u4E66\u52A9\u7406", tool: !!a.toolScope?.length, analyzerId: a.analyzer?.id });
        if (a.documentIds) {
          setAll(false);
          setSelected(a.documentIds);
        }
      }),
      button5("\u590D\u5236\u6A21\u677F", () => query("actions/define", { cloneId: a.id, name: a.name + " \u526F\u672C" })),
      button5("\u6267\u884C\u6240\u9009", () => query("actions/run", { ...input, actionId: a.id, version: a.version, eventId: crypto.randomUUID(), confirmPi: pi }), !all && !selected.length)
    )),
    data.batches.map((b) => h5(
      "details",
      { key: b.id },
      h5("summary", null, b.action.name + " V" + b.action.version + " \xB7 " + status[b.status] + " \xB7 " + b.createdAt),
      b.items.map((i) => h5(
        "article",
        { key: i.id, className: "jd-change" },
        h5("strong", null, i.role + " \xB7 " + status[i.status]),
        button5("\u6765\u6E90 V" + i.sourceRevision, () => inspect(i.documentId, i.sourceRevision)),
        ["queued", "running"].includes(i.status) && button5("\u53D6\u6D88\u6B64\u9879", () => query("actions/cancel", { batchId: b.id, itemId: i.id })),
        ["partial", "failed"].includes(i.status) && button5("\u91CD\u8BD5\u6B64\u7248\u672C", () => query("actions/retry", { batchId: b.id, itemId: i.id, confirmPi: pi })),
        i.attempts.map((a) => h5(
          "details",
          { key: a.runId },
          h5("summary", null, "\u7B2C " + a.number + " \u6B21 \xB7 " + (a.error || status[a.status] || "\u6267\u884C\u4E2D")),
          a.reportDocId && button5("\u6253\u5F00\u7ED3\u679C\u7A3F V" + a.reportRevision, () => inspect(a.reportDocId, a.reportRevision)),
          readout(a)
        ))
      ))
    )),
    h5(
      "fieldset",
      null,
      h5("legend", null, "\u767B\u8BB0\u5206\u6790\u5668\uFF08\u65E0\u516C\u7F51\u56DE\u8C03\uFF09"),
      field3("\u5206\u6790\u5668\u540D\u79F0", "name", analyzer, setAnalyzer),
      field3("\u8BF4\u660E", "description", analyzer, setAnalyzer),
      field3("\u6587\u672C\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09", "labels", analyzer, setAnalyzer),
      field3("\u5DF2\u767B\u8BB0 MCP toolId\uFF0C\u7559\u7A7A\u4EBA\u5DE5\u4EA4\u6362", "toolId", analyzer, setAnalyzer),
      button5("\u767B\u8BB0\u5206\u6790\u5668", register),
      check("\u540C\u610F\u5411\u6240\u9009 MCP \u5DE5\u5177\u53D1\u9001\u672C\u6279\u6587\u4E66\u5168\u6587", external, setExternal)
    ),
    analyzers.map((a) => h5(
      "article",
      { key: a.id },
      a.name + " \xB7 " + (a.toolId || "\u4EBA\u5DE5\u4EA4\u6362") + " " + a.description,
      button5("\u5206\u6790\u6240\u9009", async () => {
        const result = await query("analyzer/run", { ...input, analyzerId: a.id, version: a.version, confirmExternal: external });
        setExternal(false);
        setPreview(result.rows ? result : null);
      }, !all && !selected.length)
    )),
    h5(
      "label",
      null,
      "\u4EA4\u6362 JSON\uFF08\u8FD4\u56DE annotations \u6570\u7EC4\uFF0C\u6BCF\u884C\u542B documentId\u3001revision\u3001labelId\u3001page\u3001text\uFF09",
      h5("textarea", { value: exchange, onChange: (e) => {
        setExchange(e.target.value);
        setPreview(null);
      } })
    ),
    data.analyses.map((a) => h5(
      "article",
      { key: a.analysisId, className: "jd-change" },
      h5("strong", null, a.name + " \xB7 " + status[a.status] + " \xB7 " + a.analysisId),
      button5("\u5BFC\u51FA\u4EA4\u6362 JSON", async () => setExchange(format(await query("analyzer/export", { analysisId: a.analysisId })))),
      !["cancelled", "withdrawn"].includes(a.status) && h5(
        React3.Fragment,
        null,
        button5("\u9884\u89C8\u8FD4\u56DE", async () => setPreview(await query("analyzer/preview", { analysisId: a.analysisId, result: JSON.parse(exchange) }))),
        button5("\u53D6\u6D88\u6216\u64A4\u56DE\u5206\u6790", async () => {
          await query("analyzer/cancel", { analysisId: a.analysisId });
          setPreview(null);
        })
      ),
      a.errors.length > 0 && readout(a.errors),
      preview?.analysisId === a.analysisId && h5(
        React3.Fragment,
        null,
        readout(preview.rows),
        button5("\u786E\u8BA4\u5BFC\u5165\u6709\u6548\u884C", async () => {
          await query("analyzer/confirm", { analysisId: a.analysisId, previewId: preview.previewId });
          setPreview(null);
        })
      ),
      a.annotations.map((row) => h5("div", { key: row.id }, button5(row.payload.label.text + " \xB7 \u7B2C " + row.page + " \u9875", () => inspect(row.document_id, row.revision, row.page)), row.payload.text))
    )),
    inspected && h5(
      "article",
      { className: "jd-change" },
      h5("strong", null, inspected.title + " \xB7 V" + inspected.revision),
      button5("\u5173\u95ED\u67E5\u770B", () => setInspected(null)),
      documents.find((d) => d.id === inspected.documentId && d.source_mode !== "text_only") && button5("\u6253\u5F00\u539F\u7A3F", () => open(inspected.documentId, false, inspected.revision)),
      readout(inspected.page ? inspected.content.split("\f")[inspected.page - 1] : inspected.content)
    )
  );
}

// plugins/dsh-engine/legal/client/casebrief-card.js
init_define_import_meta_env();
var import_react4 = __toESM(require("react"), 1);
var h6 = import_react4.default.createElement;
var button4 = "rounded-md border border-ds-border px-2 py-1 disabled:opacity-60";
var field2 = "rounded-md border border-ds-border bg-ds-surface px-2 py-1";
function CaseBriefCard({ request, onInsert }) {
  const [form, setForm] = import_react4.default.useState({ citation: "", sourceRef: "", jurisdiction: "US", model: "", sourceConsent: false, modelConsent: false });
  const [matched, setMatched] = import_react4.default.useState(null);
  const [brief, setBrief] = import_react4.default.useState(null);
  const [status2, setStatus] = import_react4.default.useState("");
  const [busy, setBusy] = import_react4.default.useState(false);
  const session = import_react4.default.useRef(null);
  const active = import_react4.default.useRef(null);
  const cancelCurrent = import_react4.default.useCallback(() => {
    const task = active.current;
    active.current = null;
    task?.controller.abort();
    if (task?.generating) request("casebrief/cancel", task.input).catch((error) => setStatus(error.message));
  }, [request]);
  import_react4.default.useEffect(() => cancelCurrent, [cancelCurrent]);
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
  const input = (key, label) => h6(
    "label",
    null,
    label,
    h6("input", { className: field2, value: form[key], onChange: (event) => update(key, event.target.value) })
  );
  const consent = (key, label) => h6(
    "label",
    null,
    h6("input", { type: "checkbox", checked: form[key], onChange: (event) => update(key, event.target.checked) }),
    label
  );
  return h6(
    "section",
    null,
    h6("h2", null, "\u6848\u4F8B\u7B80\u62A5"),
    h6("label", null, "\u6CD5\u57DF", h6(
      "select",
      { value: form.jurisdiction, onChange: (event) => update("jurisdiction", event.target.value) },
      ...["US", "EU", "CN"].map((domain) => h6("option", { key: domain }, domain))
    )),
    input("citation", "\u6848\u4F8B\u5F15\u6CE8"),
    input("sourceRef", "\u9009\u5B9A\u539F\u6587\uFF08\u6587\u4E66\u7F16\u53F7@\u7248\u672C\uFF09"),
    consent("sourceConsent", "\u6211\u6709\u6743\u4F7F\u7528\u9009\u5B9A\u7248\u672C\u7684\u6848\u4F8B\u539F\u6587"),
    h6("button", {
      type: "button",
      className: button4,
      disabled: busy || !form.sourceConsent,
      onClick: () => loadCaseBrief(false)
    }, "\u5B9A\u4F4D\u5F15\u6CE8"),
    matched && h6(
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
    h6("button", {
      type: "button",
      className: button4,
      disabled: busy || !matched?.generationAvailable || !form.modelConsent || !form.model,
      onClick: () => loadCaseBrief(true)
    }, "\u751F\u6210\u7B80\u62A5"),
    busy && h6("button", { type: "button", className: button4, onClick: () => {
      cancelCurrent();
      setBusy(false);
      setStatus("\u5DF2\u53D6\u6D88");
    } }, "\u53D6\u6D88"),
    status2 && h6("p", { role: "status" }, status2),
    brief && h6(
      "article",
      null,
      h6("p", null, brief.sourceVersion.title, " \xB7 r", brief.sourceVersion.revision),
      ...Object.entries(brief.sections).map(([name, text2]) => h6("p", { key: name }, h6("strong", null, name), " ", text2)),
      onInsert && h6("button", {
        type: "button",
        className: button4,
        onClick: () => Promise.resolve().then(() => onInsert(brief)).catch((error) => setStatus(error.message))
      }, "\u63D2\u5165\u5230\u5149\u6807")
    )
  );
}

// plugins/dsh-engine/docs/client/revision-run.js
init_define_import_meta_env();
var USER_CANCEL_REASONS = /* @__PURE__ */ new Set(["user-stop", "user_stop", "user-cancel", "user_cancel", "cancelled_by_user"]);
var fail = (code, message) => {
  const error = new Error(message);
  error.code = code;
  return error;
};
function normalizeFrame(raw) {
  if (raw === null || raw === void 0) return null;
  if (typeof raw === "string") {
    let data = raw;
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
    return normalizeFrame(data);
  }
  if (typeof raw !== "object") return null;
  if (raw.kind === void 0 && raw.type === void 0 && raw.data !== void 0) {
    let payload = raw.data;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return null;
      }
    }
    if (!payload || typeof payload !== "object") return null;
    const seq = Number(raw.id ?? payload.seq);
    return { ...payload, seq: Number.isFinite(seq) ? seq : payload.seq, kind: payload.kind ?? raw.event ?? payload.type };
  }
  return { ...raw };
}
function createSseParser(onFrame) {
  let buffer = "";
  const emitBlock = (block2) => {
    const frame = {};
    const dataLines = [];
    for (const line of block2.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue;
      const index = line.indexOf(":");
      const field3 = index < 0 ? line : line.slice(0, index);
      let value = index < 0 ? "" : line.slice(index + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field3 === "data") dataLines.push(value);
      else if (field3 === "id") frame.id = value;
      else if (field3 === "event") frame.event = value;
    }
    if (!dataLines.length) return;
    frame.data = dataLines.join("\n");
    onFrame(frame);
  };
  return {
    push(chunk) {
      buffer += String(chunk ?? "");
      let match = /\r?\n\r?\n/.exec(buffer);
      while (match) {
        const block2 = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        emitBlock(block2);
        match = /\r?\n\r?\n/.exec(buffer);
      }
    },
    end() {
      if (buffer.trim()) emitBlock(buffer);
      buffer = "";
    }
  };
}
function createClientToolCallOwner({ now = () => Date.now(), timeoutMs = 3e4, execute } = {}) {
  const calls = /* @__PURE__ */ new Map();
  const keyOf = ({ documentId, callId }) => `${documentId ?? ""}:${callId}`;
  return {
    async dispatch(input = {}) {
      const { documentId, callId, turnId, frame } = input;
      if (typeof callId !== "string" || !callId) return { callId: null, status: "invalid", skipped: true };
      const key = keyOf({ documentId, callId });
      const existing = calls.get(key);
      if (existing) {
        if (["answered", "expired", "cancelled", "failed"].includes(existing.status)) {
          return { callId, documentId, turnId, status: existing.status, skipped: true, duplicate: true, ...existing.receipt !== void 0 ? { receipt: existing.receipt } : {} };
        }
        const receipt2 = await existing.promise;
        return { callId, documentId, turnId, status: "answered", duplicate: true, receipt: receipt2 };
      }
      const createdAt = now();
      const record = { status: "pending", createdAt, expiresAt: createdAt + timeoutMs, receipt: void 0, promise: null };
      calls.set(key, record);
      if (timeoutMs === 0 || record.expiresAt <= createdAt) {
        record.status = "expired";
        record.promise = Promise.resolve(null);
        return { callId, documentId, turnId, status: "expired", skipped: true };
      }
      const runner = typeof input.execute === "function" ? input.execute : execute;
      if (typeof runner !== "function") throw fail("client_tool_executor_missing", "\u5F85\u7B54\u5DE5\u5177\u8C03\u7528\u7F3A\u5C11\u6267\u884C\u5668");
      record.status = "running";
      record.promise = Promise.resolve().then(() => runner({ documentId, callId, turnId, frame })).then((receipt2) => {
        record.status = "answered";
        record.receipt = receipt2;
        return receipt2;
      }, (error) => {
        record.status = "failed";
        record.error = error;
        throw error;
      });
      const receipt = await record.promise;
      return { callId, documentId, turnId, status: "answered", duplicate: false, executed: true, receipt };
    },
    resolve(callId, status2 = "answered", extra = {}, documentId = void 0) {
      const keys = documentId === void 0 ? [...calls.keys()].filter((key) => key.endsWith(":" + callId)) : [keyOf({ documentId, callId })];
      for (const key of keys) {
        const record = calls.get(key);
        if (!record) {
          calls.set(key, { status: status2, createdAt: now(), expiresAt: now() + timeoutMs, receipt: extra.receipt, promise: Promise.resolve(extra.receipt ?? null) });
          continue;
        }
        if (record.status === "running" || record.status === "pending") record.status = status2;
        if (extra.receipt !== void 0) record.receipt = extra.receipt;
      }
    },
    statusOf(callId, documentId = void 0) {
      const record = documentId === void 0 ? [...calls.entries()].find(([key]) => key.endsWith(":" + callId))?.[1] : calls.get(keyOf({ documentId, callId }));
      return record ? record.status : "unknown";
    },
    size() {
      return calls.size;
    }
  };
}
function createRevisionRunTransport({ basePath = "/v1/dsh/plugin-api/api/juscite-docs", fetchImpl, requestJson, query = "docx/chat/events" } = {}) {
  const doFetch = fetchImpl || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
  const eventUrl = ({ documentId, threadId, turnId, sinceSeq, format: format2 }) => {
    const params = new URLSearchParams();
    if (documentId) params.set("documentId", documentId);
    params.set("threadId", threadId);
    if (turnId) params.set("turnId", turnId);
    params.set("since_seq", String(Math.max(0, Number(sinceSeq ?? 1) - 1)));
    if (format2) params.set("format", format2);
    return `${basePath}/${query}?${params.toString()}`;
  };
  return {
    async fetchEvents(binding) {
      const path = eventUrl({ ...binding, format: "json" });
      if (requestJson) return requestJson(path, "GET");
      if (!doFetch) throw fail("revision_run_transport_missing", "\u7F3A\u5C11\u4E8B\u4EF6\u56DE\u653E\u4F20\u8F93\uFF08fetch/requestJson\uFF09");
      const response = await doFetch(path, { method: "GET", headers: { accept: "application/json" } });
      if (!response.ok) throw fail("revision_run_replay_failed", `\u4E8B\u4EF6\u56DE\u653E\u5931\u8D25 HTTP ${response.status}`);
      return response.json();
    },
    subscribe(binding, handlers) {
      if (!doFetch) {
        if (requestJson) {
          let stopped = false;
          const timer = setInterval(async () => {
            if (stopped) return;
            try {
              const page = await requestJson(eventUrl({ ...binding, format: "json" }), "GET");
              for (const ev of page?.events ?? page?.frames ?? []) handlers.onFrame(ev);
            } catch (error) {
              handlers.onError?.(error);
            }
          }, binding.pollMs ?? 500);
          return () => {
            stopped = true;
            clearInterval(timer);
            handlers.onClose?.();
          };
        }
        throw fail("revision_run_transport_missing", "\u7F3A\u5C11\u4E8B\u4EF6\u8BA2\u9605\u4F20\u8F93");
      }
      const controller = new AbortController();
      let closed = false;
      const parser = createSseParser((frame) => handlers.onFrame(frame));
      doFetch(eventUrl(binding), { method: "GET", headers: { accept: "text/event-stream" }, signal: controller.signal }).then(async (response) => {
        if (!response.ok) {
          handlers.onError?.(fail("revision_run_stream_failed", `\u4E8B\u4EF6\u6D41\u5931\u8D25 HTTP ${response.status}`));
          return;
        }
        if (!response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        for (; ; ) {
          const { done, value } = await reader.read();
          if (done || closed) break;
          parser.push(decoder.decode(value, { stream: true }));
        }
        parser.end();
      }).catch((error) => {
        if (!closed && error?.name !== "AbortError") handlers.onError?.(error);
      }).finally(() => {
        if (!closed) handlers.onClose?.();
      });
      return () => {
        closed = true;
        controller.abort();
        handlers.onClose?.();
      };
    }
  };
}
function createRevisionRun({
  threadId,
  turnId,
  fromSeq = 1,
  documentId,
  transport = null,
  onFrame = null,
  onTerminal = null,
  onClientToolCall = null,
  onError = null,
  clientToolCallOwner = null,
  reconnectDelayMs = 1e3,
  maxReconnectAttempts = 3,
  now = () => Date.now()
} = {}) {
  if (typeof threadId !== "string" || !threadId.trim()) throw fail("revision_run_binding_required", "threadId is required");
  if (typeof turnId !== "string" || !turnId.trim()) throw fail("revision_run_binding_required", "turnId is required");
  if (!Number.isSafeInteger(fromSeq) || fromSeq < 1) throw fail("revision_run_cursor_invalid", "fromSeq \u5FC5\u987B\u662F >=1 \u7684\u6574\u6570");
  let nextFromSeq = fromSeq;
  let lastAppliedSeq = fromSeq - 1;
  const appliedSeqs = /* @__PURE__ */ new Set();
  const appliedFrames = [];
  const queue = [];
  let flushing = false;
  let terminal = null;
  let status2 = "pending";
  let text2 = "";
  let detached = true;
  let disposed = false;
  let activeTransport = transport;
  let detachSubscription = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let resumePromise = null;
  const subscribers = /* @__PURE__ */ new Set();
  const dispatchedCalls = /* @__PURE__ */ new Set();
  const emitFrame = (bound) => {
    for (const listener of subscribers) {
      try {
        listener(bound);
      } catch {
      }
    }
  };
  const attachBinding = (frame) => ({
    ...frame,
    boundThreadId: threadId,
    boundTurnId: turnId,
    frameTurnId: frame.turnId ?? null,
    boundSeq: frame.seq
  });
  const pendingOf = (frame) => {
    const kind = frame.kind;
    if (!["client_tool_call", "tool_call_ready", "tool_call_started", "item_created", "item_updated", "item_completed"].includes(kind)) return null;
    const item = frame.item ?? frame.data?.item;
    if (kind === "client_tool_call" || kind === "tool_call_ready") {
      const callId2 = frame.callId ?? frame.data?.callId ?? item?.callId;
      if (typeof callId2 !== "string" || !callId2) return null;
      return { callId: callId2, status: frame.status ?? frame.data?.status ?? item?.status ?? "pending", documentId: frame.documentId ?? frame.data?.documentId ?? item?.documentId };
    }
    if (!item || item.kind !== "tool_call") return null;
    const callId = item.callId ?? frame.callId ?? frame.data?.callId;
    if (typeof callId !== "string" || !callId) return null;
    const rawStatus = item.status ?? frame.status ?? frame.data?.status;
    if (!["pending", "running", "completed", "failed", "aborted", "cancelled", "expired", "answered"].includes(rawStatus)) return null;
    return { callId, status: rawStatus, documentId: item.documentId ?? frame.documentId ?? frame.data?.documentId };
  };
  const mapPendingStatus = (value) => {
    if (value === "answered" || value === "completed" || value === "failed") return "answered";
    if (value === "expired") return "expired";
    if (value === "cancelled" || value === "aborted" || value === "revoked") return "cancelled";
    return null;
  };
  const handlePending = (bound) => {
    const pending = pendingOf(bound);
    if (!pending) return;
    const closed = mapPendingStatus(pending.status);
    if (closed) {
      if (clientToolCallOwner) clientToolCallOwner.resolve(pending.callId, closed, {}, pending.documentId ?? documentId);
      return;
    }
    if (pending.status !== "pending" && pending.status !== "running") return;
    if (documentId && pending.documentId && pending.documentId !== documentId) return;
    if (dispatchedCalls.has(pending.callId)) return;
    dispatchedCalls.add(pending.callId);
    const payload = { callId: pending.callId, documentId: pending.documentId ?? documentId, turnId, frame: bound };
    if (clientToolCallOwner) {
      const result = clientToolCallOwner.dispatch({
        ...payload,
        ...typeof onClientToolCall === "function" ? { execute: (input) => onClientToolCall(input) } : {}
      });
      if (result && typeof result.catch === "function") result.catch((error) => onError?.(error));
    } else if (typeof onClientToolCall === "function") {
      Promise.resolve().then(() => onClientToolCall(payload)).catch((error) => onError?.(error));
    }
  };
  const mapTerminal = (bound) => {
    if (bound.kind === "turn_completed") return { status: "completed", userCancelled: false, seq: bound.seq };
    if (bound.kind === "turn_failed") return { status: "failed", userCancelled: false, error: bound.error ?? bound.message ?? bound.data?.error ?? "turn_failed", seq: bound.seq };
    if (bound.kind === "turn_aborted") {
      const reason = bound.reason ?? bound.data?.reason ?? "";
      if (USER_CANCEL_REASONS.has(reason)) return { status: "cancelled", userCancelled: true, reason, seq: bound.seq };
      return { status: "error", userCancelled: false, reason: reason || "aborted", error: reason || "aborted", seq: bound.seq };
    }
    return null;
  };
  const applyFrame = (bound) => {
    if (Number.isFinite(bound.seq)) {
      if (bound.seq < fromSeq) return { applied: false, reason: "before_cursor" };
      if (appliedSeqs.has(bound.seq)) return { applied: false, reason: "duplicate" };
      if (bound.seq <= lastAppliedSeq) return { applied: false, reason: "duplicate" };
    }
    appliedSeqs.add(bound.seq);
    lastAppliedSeq = Math.max(lastAppliedSeq, bound.seq);
    nextFromSeq = lastAppliedSeq + 1;
    appliedFrames.push(bound);
    if (bound.kind === "assistant_text_delta") {
      const delta = bound.text ?? bound.delta ?? bound.data?.delta ?? bound.data?.text ?? bound.item?.text ?? "";
      if (typeof delta === "string") text2 += delta;
    }
    if (status2 === "pending" || status2 === "running") status2 = "running";
    handlePending(bound);
    const mapped = mapTerminal(bound);
    if (mapped && !terminal) {
      terminal = mapped;
      status2 = mapped.status;
      if (typeof onTerminal === "function") {
        try {
          onTerminal({ ...mapped, turnId, threadId });
        } catch (error) {
          onError?.(error);
        }
      }
    }
    if (typeof onFrame === "function") {
      try {
        onFrame(bound);
      } catch (error) {
        onError?.(error);
      }
    }
    emitFrame(bound);
    return { applied: true, seq: bound.seq };
  };
  const acceptFiltered = (bound) => {
    if (typeof bound.threadId === "string" && bound.threadId !== threadId) return false;
    if (bound.frameTurnId !== turnId) return false;
    if (documentId && typeof bound.documentId === "string" && bound.documentId !== documentId) return false;
    if (typeof bound.seq !== "number" || !Number.isFinite(bound.seq)) return false;
    return true;
  };
  const processRaw = (raw, { defer = false } = {}) => {
    const normalized = normalizeFrame(raw);
    if (!normalized) return { applied: false, reason: "invalid_frame" };
    const bound = attachBinding(normalized);
    if (!acceptFiltered(bound)) {
      return { applied: false, reason: typeof bound.threadId === "string" && bound.threadId !== threadId ? "thread_mismatch" : bound.frameTurnId !== turnId ? "other_turn" : documentId && typeof bound.documentId === "string" && bound.documentId !== documentId ? "document_mismatch" : "seq_missing" };
    }
    if (defer) {
      queue.push(bound);
      return { applied: false, queued: true };
    }
    return applyFrame(bound);
  };
  const flush = () => {
    if (flushing) return;
    flushing = true;
    try {
      while (queue.length) applyFrame(queue.shift());
    } finally {
      flushing = false;
    }
  };
  const replay = (frames) => {
    const list = Array.isArray(frames) ? frames : Array.isArray(frames?.events) ? frames.events : Array.isArray(frames?.frames) ? frames.frames : [];
    const results = [];
    for (const raw of list) {
      const normalized = normalizeFrame(raw);
      if (!normalized) continue;
      const bound = attachBinding(normalized);
      if (!acceptFiltered(bound)) continue;
      results.push(applyFrame(bound));
    }
    return results;
  };
  const bindingOf = () => ({ threadId, turnId, ...documentId ? { documentId } : {} });
  const clearReconnect = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };
  const scheduleReconnect = () => {
    if (detached || disposed || terminal || reconnectTimer) return;
    if (reconnectAttempts >= maxReconnectAttempts) {
      if (typeof onError === "function") onError(fail("revision_run_reconnect_exhausted", "\u4E8B\u4EF6\u6D41\u91CD\u8FDE\u6B21\u6570\u5DF2\u7528\u5C3D"));
      return;
    }
    reconnectAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (detached || disposed || terminal) return;
      void resume().catch((error) => {
        if (typeof onError === "function") onError(error);
      });
    }, reconnectDelayMs);
    if (reconnectTimer && typeof reconnectTimer.unref === "function") reconnectTimer.unref();
  };
  const subscribeOnce = () => {
    if (detached || disposed || terminal || !activeTransport) return;
    detachSubscription = activeTransport.subscribe(
      { ...bindingOf(), sinceSeq: nextFromSeq },
      {
        onFrame: (raw) => {
          processRaw(raw);
        },
        onClose: () => {
          detachSubscription = null;
          if (!detached && !disposed && !terminal) scheduleReconnect();
        },
        onError: (error) => {
          if (typeof onError === "function") onError(error);
        }
      }
    );
    if (typeof detachSubscription !== "function") detachSubscription = null;
  };
  function resume() {
    if (resumePromise) return resumePromise;
    resumePromise = (async () => {
      if (detached || disposed || terminal) return 0;
      if (typeof detachSubscription === "function") {
        const stop = detachSubscription;
        detachSubscription = null;
        try {
          stop();
        } catch {
        }
      }
      let applied = 0;
      if (activeTransport && typeof activeTransport.fetchEvents === "function") {
        const page = await activeTransport.fetchEvents({ ...bindingOf(), sinceSeq: nextFromSeq });
        applied = replay(page).filter((result) => result.applied).length;
      }
      if (!detached && !disposed && !terminal) subscribeOnce();
      return applied;
    })().finally(() => {
      resumePromise = null;
    });
    return resumePromise;
  }
  const detach = () => {
    detached = true;
    clearReconnect();
    if (typeof detachSubscription === "function") {
      const stop = detachSubscription;
      detachSubscription = null;
      try {
        stop();
      } catch {
      }
    }
  };
  const attach = ({ subscribe } = {}) => {
    detached = false;
    disposed = false;
    clearReconnect();
    if (typeof subscribe === "function") {
      const priorFetch = activeTransport?.fetchEvents;
      activeTransport = { subscribe: (binding, handlers) => subscribe(binding, handlers), ...priorFetch ? { fetchEvents: priorFetch } : {} };
    }
    if (terminal) return { detach: () => {
    }, resume: async () => 0, unsubscribe: () => {
    } };
    if (activeTransport && typeof activeTransport.fetchEvents === "function") {
      void resume().catch((error) => {
        if (typeof onError === "function") onError(error);
      });
    } else {
      subscribeOnce();
    }
    return { detach, resume, unsubscribe: detach };
  };
  const state2 = () => ({
    threadId,
    turnId,
    ...documentId ? { documentId } : {},
    status: status2,
    terminal: terminal ? { ...terminal } : null,
    nextFromSeq,
    sinceSeq: nextFromSeq - 1,
    lastAppliedSeq,
    appliedSeqs: [...appliedSeqs].sort((a, b) => a - b),
    appliedCount: appliedFrames.length,
    text: text2,
    detached
  });
  return {
    threadId,
    turnId,
    ...documentId ? { documentId } : {},
    attach,
    replay,
    onFrame: (raw, options) => processRaw(raw, options),
    batch: (frames) => {
      const results = [];
      if (!Array.isArray(frames)) return results;
      for (const raw of frames) results.push(processRaw(raw, { defer: true }));
      flush();
      return results;
    },
    flush,
    detach,
    dispose: () => {
      detach();
      disposed = true;
      subscribers.clear();
      queue.length = 0;
    },
    resume,
    getCursor: () => nextFromSeq,
    sinceSeq: () => nextFromSeq - 1,
    lastAppliedSeq: () => lastAppliedSeq,
    getState: state2,
    getTerminal: () => terminal ? { ...terminal } : null,
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    now
  };
}

// plugins/dsh-engine/docs/editor-context.mjs
init_define_import_meta_env();
var EDITOR_CONTEXT_SCHEMA_VERSION = "juscite.editor-context-envelope/v1";
var EDITOR_CONTEXT_FRONTEND = "juscite-workbench";
var EDITOR_CONTEXT_SCOPE = "current-sidebar-turn";
var MAX_SELECTED_CHARACTERS = 12e3;
var DEFAULT_BUDGETS = Object.freeze({
  max_selected_characters: MAX_SELECTED_CHARACTERS,
  max_context_characters: 2e4,
  max_provider_characters: 65536,
  max_notes: 16
});
var EDITOR_CONTEXT_SCHEMA = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "juscite://contracts/editor-context-envelope.workbench.v1.schema.json",
  title: "Juscite Workbench Editor Context Envelope v1",
  type: "object",
  additionalProperties: false,
  required: [
    "schema_version",
    "frontend",
    "document_id",
    "revision",
    "user_intent",
    "selected_text",
    "selection_range",
    "selection_anchor",
    "budgets",
    "scope",
    "persistence_allowed",
    "confirm_no_case_data"
  ],
  properties: {
    schema_version: { const: EDITOR_CONTEXT_SCHEMA_VERSION },
    frontend: { const: EDITOR_CONTEXT_FRONTEND },
    document_id: { type: "string", minLength: 1, maxLength: 500 },
    revision: { type: "integer", minimum: 1, maximum: 1e9 },
    user_intent: { type: "string", minLength: 1, maxLength: 5e3 },
    selected_text: { type: ["string", "null"], maxLength: MAX_SELECTED_CHARACTERS * 2 },
    selection_range: {
      type: ["object", "null"],
      additionalProperties: false,
      required: ["start", "end"],
      properties: {
        start: { type: "integer", minimum: 0, maximum: 1e7 },
        end: { type: "integer", minimum: 0, maximum: 1e7 }
      }
    },
    selection_anchor: {
      type: ["object", "null"],
      additionalProperties: false,
      required: ["anchor_id", "revision"],
      properties: {
        anchor_id: { type: "string", minLength: 1, maxLength: 200 },
        revision: { type: "integer", minimum: 1, maximum: 1e9 }
      }
    },
    budgets: {
      type: "object",
      additionalProperties: false,
      required: ["max_selected_characters", "max_context_characters", "max_provider_characters", "max_notes"],
      properties: {
        max_selected_characters: { type: "integer", minimum: 0, maximum: MAX_SELECTED_CHARACTERS },
        max_context_characters: { type: "integer", minimum: 200, maximum: 2e4 },
        max_provider_characters: { const: 65536 },
        max_notes: { type: "integer", minimum: 1, maximum: 32 }
      }
    },
    scope: { const: EDITOR_CONTEXT_SCOPE },
    persistence_allowed: { const: false },
    confirm_no_case_data: { const: true }
  }
});
var FORBIDDEN_CASE_KEYS = /* @__PURE__ */ new Set([
  "text",
  "body",
  "content",
  "full_text",
  "document_text",
  "document_body",
  "document_content",
  "case_data",
  "case_facts",
  "case_name",
  "case_summary",
  "case_file",
  "parties",
  "client_name",
  "evidence",
  "materials",
  "documents",
  "vault",
  "vault_path",
  "note_paths",
  "backlinks",
  "outlinks"
]);
var EditorContextError = class extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "EditorContextError";
    this.code = code;
  }
};
var fail2 = (code, message) => {
  throw new EditorContextError(code, message);
};
function hasLoneSurrogate(text2) {
  if (typeof text2 !== "string") return false;
  for (let i = 0; i < text2.length; i++) {
    const unit = text2.charCodeAt(i);
    if (unit >= 55296 && unit <= 56319) {
      const next = text2.charCodeAt(i + 1);
      if (!(next >= 56320 && next <= 57343)) return true;
      i += 1;
    } else if (unit >= 56320 && unit <= 57343) return true;
  }
  return false;
}
function unicodeLength(text2) {
  if (typeof text2 !== "string") return 0;
  return Array.from(text2).length;
}
function normalizeBudgets(raw) {
  if (raw !== void 0 && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) {
    fail2("editor_context_budget_invalid", "\u5C01\u5957\u9884\u7B97\u5FC5\u987B\u662F\u5BF9\u8C61");
  }
  const merged = { ...DEFAULT_BUDGETS, ...raw || {} };
  for (const key of Object.keys(merged)) {
    if (!(key in DEFAULT_BUDGETS)) fail2("editor_context_budget_invalid", `\u672A\u77E5\u9884\u7B97\u5B57\u6BB5: ${key}`);
  }
  const { max_selected_characters: sel, max_context_characters: ctx, max_provider_characters: prov, max_notes: notes } = merged;
  if (!Number.isSafeInteger(sel) || sel < 0 || sel > MAX_SELECTED_CHARACTERS) {
    fail2("editor_context_budget_invalid", "max_selected_characters \u5FC5\u987B\u5728 0..12000");
  }
  if (!Number.isSafeInteger(ctx) || ctx < 200 || ctx > 2e4) {
    fail2("editor_context_budget_invalid", "max_context_characters \u5FC5\u987B\u5728 200..20000");
  }
  if (prov !== 65536) fail2("editor_context_budget_invalid", "max_provider_characters \u56FA\u5B9A 65536");
  if (!Number.isSafeInteger(notes) || notes < 1 || notes > 32) {
    fail2("editor_context_budget_invalid", "max_notes \u5FC5\u987B\u5728 1..32");
  }
  return { max_selected_characters: sel, max_context_characters: ctx, max_provider_characters: prov, max_notes: notes };
}
function buildEnvelope({
  documentId,
  revision,
  intent,
  selection = null,
  budgets,
  selectionDocumentId
} = {}) {
  const docId = typeof documentId === "string" ? documentId.trim() : "";
  if (!docId || docId.length > 500) fail2("editor_context_document_required", "\u5C01\u5957\u9700\u8981\u5F53\u524D\u6587\u4E66 ID");
  if (!Number.isSafeInteger(revision) || revision < 1) fail2("editor_context_revision_invalid", "\u5C01\u5957\u9700\u8981\u5F53\u524D\u6587\u4E66 revision\uFF08\u6B63\u6574\u6570\uFF09");
  const userIntent = typeof intent === "string" ? intent.trim() : "";
  if (!userIntent || userIntent.length > 5e3) fail2("editor_context_intent_required", "\u5C01\u5957\u9700\u8981\u663E\u5F0F\u610F\u56FE\uFF081..5000 \u5B57\uFF09");
  const normalizedBudgets = normalizeBudgets(budgets);
  if (selectionDocumentId !== void 0 && selectionDocumentId !== docId) {
    fail2("editor_context_cross_document", "\u9009\u533A\u4E0D\u5C5E\u4E8E\u5F53\u524D\u6587\u4E66\uFF08\u62D2\u7EDD\u8DE8\u6587\u4E66\u5C01\u5957\uFF09");
  }
  let selectedText = null;
  let selectionRange = null;
  let selectionAnchor = null;
  if (selection !== null && selection !== void 0) {
    if (typeof selection !== "object" || Array.isArray(selection)) fail2("editor_context_selection_invalid", "\u9009\u533A\u5FC5\u987B\u662F\u5BF9\u8C61");
    if (selection.documentId !== void 0 && selection.documentId !== docId) {
      fail2("editor_context_cross_document", "\u9009\u533A\u7ED1\u5B9A\u7684\u6587\u4E66\u4E0E\u5C01\u5957\u5F53\u524D\u6587\u4E66\u4E0D\u4E00\u81F4");
    }
    const boundRevision = selection.revision ?? selection.baseRevision;
    if (boundRevision !== void 0 && Number(boundRevision) !== revision) {
      fail2("editor_context_stale_selection", "\u9009\u533A\u7ED1\u5B9A\u7684 revision \u4E0D\u662F\u5F53\u524D\u6587\u4E66\u7248\u672C");
    }
    const text2 = selection.text;
    if (typeof text2 !== "string") fail2("editor_context_selection_invalid", "\u9009\u533A\u7F3A\u5C11 text");
    const start = selection.start, end = selection.end;
    if (text2.trim() === "" || start === end || !text2.length) {
      fail2("editor_context_empty_selection", "\u7A7A\u9009\u533A\u4E0D\u80FD\u8FDB\u5165\u5C01\u5957");
    }
    if (hasLoneSurrogate(text2)) {
      fail2("editor_context_invalid_unicode", "\u9009\u533A\u542B\u6B8B\u7F3A\u4EE3\u7406\u5BF9\uFF08\u975E\u6CD5 Unicode\uFF09");
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < 0 || end <= start || start > 1e7 || end > 1e7) {
      fail2("editor_context_selection_range_invalid", "\u9009\u533A\u533A\u95F4\u65E0\u6548");
    }
    const points = unicodeLength(text2);
    if (points > normalizedBudgets.max_selected_characters) {
      fail2("editor_context_selection_over_budget", `\u9009\u533A ${points} \u5B57\u7B26\u8D85\u8FC7\u9884\u7B97 ${normalizedBudgets.max_selected_characters}`);
    }
    if (end - start !== points) {
      fail2("editor_context_selection_range_mismatch", "\u9009\u533A\u533A\u95F4\u957F\u5EA6\u5FC5\u987B\u7B49\u4E8E\u9009\u533A Unicode \u7801\u70B9\u6570");
    }
    const anchorId = selection.anchorId;
    if (anchorId !== void 0 && anchorId !== null) {
      if (typeof anchorId !== "string" || !anchorId.trim() || anchorId.length > 200) {
        fail2("editor_context_selection_invalid", "\u9009\u533A anchorId \u65E0\u6548");
      }
      selectionAnchor = { anchor_id: anchorId.trim(), revision };
    }
    selectedText = text2;
    selectionRange = { start, end };
  }
  const envelope = {
    schema_version: EDITOR_CONTEXT_SCHEMA_VERSION,
    frontend: EDITOR_CONTEXT_FRONTEND,
    document_id: docId,
    revision,
    user_intent: userIntent,
    selected_text: selectedText,
    selection_range: selectionRange,
    selection_anchor: selectionAnchor,
    budgets: normalizedBudgets,
    scope: EDITOR_CONTEXT_SCOPE,
    persistence_allowed: false,
    confirm_no_case_data: true
  };
  return validateEnvelope(envelope, { expectedDocumentId: docId, currentRevision: revision });
}
function validateSchema(value, schema, path, errors) {
  const typeOf = (v) => v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;
  if (schema.const !== void 0 && value !== schema.const) {
    errors.push(`${path} \u5FC5\u987B\u7B49\u4E8E ${JSON.stringify(schema.const)}`);
    return;
  }
  if (schema.type !== void 0) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = typeOf(value);
    const matches = allowed.some((t) => t === actual || t === "number" && actual === "integer");
    if (!matches) {
      errors.push(`${path} \u7C7B\u578B\u5E94\u4E3A ${allowed.join("|")}`);
      return;
    }
  }
  if (typeof value === "string") {
    if (schema.minLength !== void 0 && value.length < schema.minLength) errors.push(`${path} \u8FC7\u77ED`);
    if (schema.maxLength !== void 0 && value.length > schema.maxLength) errors.push(`${path} \u8FC7\u957F`);
  }
  if (typeof value === "number") {
    if (schema.minimum !== void 0 && value < schema.minimum) errors.push(`${path} \u5C0F\u4E8E\u6700\u5C0F\u5141\u8BB8\u503C`);
    if (schema.maximum !== void 0 && value > schema.maximum) errors.push(`${path} \u5927\u4E8E\u6700\u5927\u5141\u8BB8\u503C`);
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== void 0 && value.length > schema.maxItems) errors.push(`${path} \u6761\u76EE\u8FC7\u591A`);
    if (schema.items) value.forEach((item, index) => validateSchema(item, schema.items, `${path}[${index}]`, errors));
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    if (schema.required) for (const key of schema.required) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(`${path}.${key} \u7F3A\u5931`);
    }
    const properties = schema.properties || {};
    for (const [key, child] of Object.entries(value)) {
      if (schema.additionalProperties === false && !Object.prototype.hasOwnProperty.call(properties, key)) {
        errors.push(`${path}.${key} \u662F\u5C01\u95ED\u5C01\u5957\u4E4B\u5916\u7684\u5B57\u6BB5`);
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(properties, key)) validateSchema(child, properties[key], `${path}.${key}`, errors);
    }
  }
}
function assertNoCaseData(value, path, seen = /* @__PURE__ */ new Set()) {
  if (value === null || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((child, index) => assertNoCaseData(child, `${path}[${index}]`, seen));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
    if (normalized === "confirm_no_case_data") continue;
    if (FORBIDDEN_CASE_KEYS.has(normalized) || /(^|_)(case_?(data|facts|name|summary|file)|full_?text|document_?(text|body|content)|client_?name)(_|$)/.test(normalized)) {
      fail2("editor_context_case_data_forbidden", `no-case-data \u5408\u540C\uFF1A\u5C01\u5957\u7981\u6B62\u643A\u5E26\u6B63\u6587/\u6848\u60C5\u5B57\u6BB5 ${path}.${key}`);
    }
    assertNoCaseData(child, `${path}.${key}`, seen);
  }
}
function validateEnvelope(envelope, options = {}) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    fail2("editor_context_invalid", "\u5C01\u5957\u5FC5\u987B\u662F\u5BF9\u8C61");
  }
  assertNoCaseData(envelope, "envelope");
  const errors = [];
  validateSchema(envelope, EDITOR_CONTEXT_SCHEMA, "envelope", errors);
  if (errors.length) fail2("editor_context_invalid", "\u5C01\u5957\u4E0D\u7B26\u5408\u5C01\u95ED schema\uFF1A" + errors[0]);
  if (envelope.persistence_allowed !== false) fail2("editor_context_persistence_forbidden", "\u5C01\u5957\u4EC5\u5185\u5B58\u5355\u6B21\u4F20\u9012\uFF0C\u7981\u6B62\u6301\u4E45\u5316");
  if (envelope.scope !== EDITOR_CONTEXT_SCOPE) fail2("editor_context_scope_invalid", "\u5C01\u5957\u53EA\u80FD\u7528\u4E8E\u663E\u5F0F\u53D1\u8D77\u7684\u5F53\u524D\u4FA7\u680F\u56DE\u5408");
  if (envelope.confirm_no_case_data !== true) fail2("editor_context_case_data_forbidden", "no-case-data \u672A\u786E\u8BA4");
  const { expectedDocumentId, currentRevision } = options;
  if (expectedDocumentId !== void 0 && envelope.document_id !== expectedDocumentId) {
    fail2("editor_context_cross_document", "\u5C01\u5957\u6587\u4E66 ID \u4E0E\u5F53\u524D\u6587\u4E66\u4E0D\u4E00\u81F4\uFF08\u62D2\u7EDD\u8DE8\u6587\u4E66\uFF09");
  }
  if (currentRevision !== void 0 && envelope.revision !== currentRevision) {
    fail2("editor_context_stale_selection", "\u5C01\u5957\u7ED1\u5B9A\u7684 revision \u5DF2\u8FC7\u671F\uFF08\u62D2\u7EDD\u65E7\u7248\uFF09");
  }
  const selectedText = envelope.selected_text;
  const range = envelope.selection_range;
  const anchor = envelope.selection_anchor;
  if (selectedText === null) {
    if (range !== null || anchor !== null) fail2("editor_context_invalid", "\u65E0\u9009\u533A\u65F6\u533A\u95F4/\u951A\u70B9\u5FC5\u987B\u4E3A\u7A7A");
  } else {
    if (!range || typeof range !== "object") fail2("editor_context_invalid", "\u6709\u9009\u533A\u65F6\u5FC5\u987B\u5E26\u533A\u95F4");
    if (selectedText.trim() === "" || range.start === range.end) fail2("editor_context_empty_selection", "\u7A7A\u9009\u533A\u4E0D\u80FD\u8FDB\u5165\u5C01\u5957");
    if (hasLoneSurrogate(selectedText)) fail2("editor_context_invalid_unicode", "\u9009\u533A\u542B\u6B8B\u7F3A\u4EE3\u7406\u5BF9\uFF08\u975E\u6CD5 Unicode\uFF09");
    const points = unicodeLength(selectedText);
    if (points > envelope.budgets.max_selected_characters) {
      fail2("editor_context_selection_over_budget", `\u9009\u533A ${points} \u5B57\u7B26\u8D85\u8FC7\u9884\u7B97 ${envelope.budgets.max_selected_characters}`);
    }
    if (!(range.end > range.start) || range.end - range.start !== points) {
      fail2("editor_context_selection_range_mismatch", "\u9009\u533A\u533A\u95F4\u957F\u5EA6\u5FC5\u987B\u7B49\u4E8E\u9009\u533A Unicode \u7801\u70B9\u6570");
    }
    if (anchor !== null) {
      if (!anchor || anchor.revision !== envelope.revision) {
        fail2("editor_context_stale_selection", "\u9009\u533A\u951A\u70B9 revision \u4E0E\u5C01\u5957\u4E0D\u4E00\u81F4");
      }
    }
  }
  return JSON.parse(JSON.stringify(envelope));
}

// plugins/dsh-engine/docs/client/docs-client.js
var React5 = require("react");
var h7 = React5.createElement;
var { useEffect: useEffect6, useRef: useRef6, useState: useState7 } = React5;
var { sanitizeImportedHtml: sanitizeImportedHtml2 } = (init_html_import(), __toCommonJS(html_import_exports));
var { EditCardsSection: EditCardsSection2, EditCardsSectionContext: EditCardsSectionContext2 } = (init_edit_cards_section(), __toCommonJS(edit_cards_section_exports));
var { PlaybookPage: PlaybookPage2 } = (init_playbooks(), __toCommonJS(playbooks_exports));
var { locateTableQuote: locateTableQuote2 } = (init_table_quote_locator(), __toCommonJS(table_quote_locator_exports));
var { qualityStages: qualityStages2, qualityVerdict: qualityVerdict2 } = (init_review_delivery(), __toCommonJS(review_delivery_exports));
var MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
var API2 = "/v1/dsh/plugin-api/api/juscite-docs/";
async function api(action, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API2 + action, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(response.body);
  if (!response.ok || value.ok === false) throw new Error(value.message || value.error || "\u6587\u4E66\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
var docxBytesCache = /* @__PURE__ */ new Map();
var docxBytesInFlight = /* @__PURE__ */ new Map();
var docxCacheKey = (documentId, revision) => `${documentId}:${revision ?? "latest"}`;
function invalidateDocxBytesCache(documentId) {
  if (documentId == null) {
    docxBytesCache.clear();
    docxBytesInFlight.clear();
    return;
  }
  const prefix = documentId + ":";
  for (const key of [...docxBytesCache.keys()]) if (key.startsWith(prefix)) docxBytesCache.delete(key);
  for (const key of [...docxBytesInFlight.keys()]) if (key.startsWith(prefix)) docxBytesInFlight.delete(key);
}
function fetchDocxOpen(documentId, revision, fetcher = api, clientRequestId) {
  const hasRevision = revision !== void 0 && revision !== null;
  const key = docxCacheKey(documentId, hasRevision ? revision : "latest");
  if (hasRevision && docxBytesCache.has(key)) return Promise.resolve(docxBytesCache.get(key));
  if (docxBytesInFlight.has(key)) return docxBytesInFlight.get(key);
  const query = "docx/open?documentId=" + encodeURIComponent(documentId) + (hasRevision ? "&revision=" + encodeURIComponent(revision) : "");
  const path = clientRequestId ? query + "&clientRequestId=" + encodeURIComponent(clientRequestId) : query;
  const pending = Promise.resolve().then(() => fetcher(path)).then((result) => {
    const resolvedRev = result?.revision ?? result?.document?.revision;
    if (resolvedRev !== void 0 && resolvedRev !== null) docxBytesCache.set(docxCacheKey(documentId, resolvedRev), result);
    return result;
  }).finally(() => {
    docxBytesInFlight.delete(key);
  });
  docxBytesInFlight.set(key, pending);
  return pending;
}
var fromBase64 = (text2) => Uint8Array.from(atob(text2), (value) => value.charCodeAt(0));
function toBase64(bytes) {
  let text2 = "";
  for (let index = 0; index < bytes.length; index += 32768) text2 += String.fromCharCode(...bytes.subarray(index, index + 32768));
  return btoa(text2);
}
var OFFICE_MIMES = {
  docx: MIME,
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
};
var OFFICE_LABELS = { docx: "Word", xlsx: "Excel", pptx: "PowerPoint" };
function officeKindOf(name) {
  const m = String(name || "").toLowerCase().match(/\.(docx|xlsx|pptx)$/);
  return m ? m[1] : "docx";
}
function officeFileTypeOf(kind) {
  return kind === "xlsx" ? "cell" : kind === "pptx" ? "slide" : "word";
}
function zipMagicOk(bytes) {
  return Boolean(bytes && bytes.length >= 4 && bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4);
}
function verifyFrozenLocator(snapshot, current, live) {
  if (!snapshot) return "\u7F3A\u5C11\u51BB\u7ED3\u9009\u533A\u5FEB\u7167";
  if (current && snapshot.documentId && current.id && snapshot.documentId !== current.id) return "\u6587\u4E66\u5DF2\u5207\u6362";
  if (current && snapshot.revision != null && current.revision != null && Number(snapshot.revision) !== Number(current.revision)) return "\u6587\u4E66\u5DF2\u5347\u7248\uFF08\u51BB\u7ED3 r" + snapshot.revision + "\uFF0C\u5F53\u524D r" + current.revision + "\uFF09";
  if (!live) return "\u5F53\u524D\u7F16\u8F91\u5668\u4E0D\u53EF\u7528\uFF0C\u65E0\u6CD5\u56DE\u8DF3\u786E\u8BA4";
  const loc = snapshot.locator || {};
  if (loc.type === "xlsx") {
    if (live.sheet !== loc.sheet || live.range !== loc.range) return "\u8868\u683C\u9009\u533A\u5DF2\u53D8\u5316";
    return null;
  }
  if (loc.type === "pptx") {
    if (String(live.slide) !== String(loc.slide) || String(live.object || "") !== String(loc.object || "") || String(live.text || "") !== String(loc.text || "")) return "\u5E7B\u706F\u7247\u9009\u533A\u5DF2\u53D8\u5316";
    return null;
  }
  if (live.text !== snapshot.text || live.anchor !== snapshot.anchor) return "Word \u9009\u533A\u5DF2\u53D8\u5316";
  return null;
}
function buildChatAttachment(snapshot, message) {
  if (!snapshot || !snapshot.locator) throw new Error("\u7F3A\u5C11\u51BB\u7ED3\u9009\u533A locator");
  const { locator } = snapshot;
  const label = locator.type === "xlsx" ? "Excel " + locator.sheet + "!" + locator.range : locator.type === "pptx" ? ("PPTX \u7B2C" + locator.slide + "\u9875 " + (locator.object || "") + " " + (locator.text || "")).trim() : "Word " + (snapshot.text || "").slice(0, 80);
  const lines = [
    "\u3010\u9009\u533A\u5F15\u7528\u3011" + label,
    "\u6587\u4E66 " + (snapshot.documentId ?? locator.documentId ?? "\u672A\u8BB0\u5F55") + "@r" + (snapshot.revision ?? locator.sourceRevision ?? "?"),
    "locator " + JSON.stringify(locator),
    message ? "\u8981\u6C42\uFF1A" + message : ""
  ].filter(Boolean);
  return { documentId: snapshot.documentId ?? locator.documentId ?? null, revision: snapshot.revision ?? locator.sourceRevision ?? null, locator, text: lines.join("\n") };
}
var PPTX_METHOD_GUIDE = [
  "PPTX \u65B9\u6CD5\uFF08\u672C\u673A\u6D41\u7A0B\uFF09",
  "1. \u65B0\u5EFA\u6F14\u793A\u6587\u7A3F\uFF1A\u7EDF\u4E00\u8D70 open-kimi-ppt \u6280\u80FD\uFF08\u53EF\u7F16\u8F91 PPTD \u9879\u76EE \u2192 \u7EDF\u4E00 runner \u5BFC\u51FA\uFF09\uFF0C\u4E0D\u8981\u5728 document_skill_execute \u91CC\u65B0\u5EFA PPTX\u3002",
  '2. \u5DF2\u6709 PPTX \u8BFB\u53D6/\u7B80\u5355\u66FF\u6362\uFF1A\u7528 document_skill_execute kind="pptx" operation="inspect" / "replace"\uFF1B\u5E94\u7528\u5185\u6253\u5F00\u7F16\u8F91\u7528\u6587\u4E66\u9875 OnlyOffice slide \u7F16\u8F91\u5668\uFF08\u4FDD\u5B58\u524D\u6821\u9A8C\u5BB9\u5668\u4E0E revision\uFF09\u3002',
  "3. \u9875\u5E8F\u4E0E\u7F29\u7565\u56FE\uFF1A\u6309 ppt/presentation.xml \u7684 sldIdLst \u53CA rels \u771F\u5B9E\u5173\u7CFB\u987A\u5E8F\uFF08\u4E0D\u6309 slide1/slide10 \u6587\u4EF6\u540D\u987A\u5E8F\uFF09\uFF0C\u9690\u85CF\u9875\u5355\u72EC\u6807\u660E\uFF0C\u5907\u6CE8\u6309\u5BF9\u5E94 slide \u5173\u8054\u3002",
  "4. \u6A21\u677F\u4FDD\u7559\uFF1A\u6BCD\u7248/\u7248\u5F0F/\u56FE\u8868/\u5907\u6CE8\u4FDD\u6301\u539F\u5BF9\u8C61\uFF1B\u9700\u8981\u7B80\u6D01\u6CD5\u5F8B\u56FE\u793A\u65F6\u5148\u7531 viz \u751F\u6210\u56FE\u4EF6\u518D\u5165\u7A3F\uFF0C\u4E0D\u53E6\u88C5\u7B2C\u4E8C\u5957 PPTX \u5DE5\u5177\u94FE\u3002",
  "5. \u68C0\u67E5\uFF1A\u9010\u9875\u770B\u771F\u5B9E\u6E32\u67D3\u7684\u6587\u5B57\u906E\u6321/\u622A\u65AD/\u5360\u4F4D\uFF0C\u6709\u95EE\u9898\u53EA\u6539\u53D7\u5F71\u54CD\u9875\u5E76\u540C\u7248\u672C\u62A5\u544A\uFF1B\u6CA1\u6709\u53D1\u73B0\u95EE\u9898\u4E0D\u4EBA\u4E3A\u6539\u4E00\u5904\u5237\u68C0\u67E5\uFF1B\u539F\u6587\u5F15\u7528\u4FDD\u6765\u6E90\uFF0C\u6587\u5B57\u4E0E\u6E32\u67D3\u5206\u522B\u9A8C\u3002"
].join("\n");
function scheduleIdleSave({ isDirty, isBusy, save, idleMs = 5e3, onError }) {
  let timer = null;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (isDirty() && !isBusy()) Promise.resolve().then(save).catch((failure) => {
        if (onError) onError(failure);
      });
    }, idleMs);
    if (timer && timer.unref) timer.unref();
  };
  return { reset: arm, cancel: () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  } };
}
function recoveryPane({ sessions, busy, onRecover, onDiscard }) {
  return h7(
    "div",
    { className: "jd-recovery", role: "alert" },
    h7("strong", null, "\u4E0A\u6B21\u7684\u5916\u90E8\u7F16\u8F91\u4F1A\u8BDD\u672A\u6B63\u5E38\u7ED3\u675F"),
    h7("p", null, "\u4EE5\u4E0B\u53D7\u7BA1\u526F\u672C\u5728\u4E0A\u6B21\u9000\u51FA\u65F6\u4ECD\u5728\u7F16\u8F91\u4E2D\u3002\u6062\u590D\u53EA\u8F7D\u5165\u5DF2\u4FDD\u5B58\u56DE\u5E93\u7684\u7248\u672C\u5185\u5BB9\uFF1B\u526F\u672C\u91CC\u5C1A\u672A\u56DE\u5E93\u7684\u4FEE\u6539\u4E0D\u4F1A\u88AB\u4F2A\u88C5\u6210\u5DF2\u627E\u56DE\u3002"),
    sessions.map((row) => h7(
      "div",
      { className: "jd-actions", key: row.id },
      h7("span", null, (row.copy_path || "").split(/[\\/]/).at(-1) + " \xB7 \u57FA\u7EBF r" + row.base_revision + (row.conflict ? " \xB7 \u6709\u51B2\u7A81\u5F85\u5904\u7406" : "")),
      h7("button", { type: "button", disabled: busy, onClick: () => onRecover(row) }, "\u6062\u590D"),
      h7("button", { type: "button", disabled: busy, onClick: () => onDiscard(row) }, "\u4E22\u5F03\u526F\u672C")
    ))
  );
}
function renderEditorFailurePane({ failure, busy, onRetry, onDownloadOriginal, onExitToWorkspace }) {
  if (!failure || !failure.code) return null;
  const summary = failure.code === "bridge_unavailable" ? "\u6587\u6863\u670D\u52A1\u6865\u672A\u5C31\u7EEA\uFF08" + (failure.detail || "Office \u811A\u672C\u672A\u52A0\u8F7D") + "\uFF09" : failure.code === "vendor_missing" ? "\u7F16\u8F91\u5668\u8D44\u6E90\u7F3A\u5931\uFF08" + (failure.detail || "\u7F3A\u5931\u6587\u4EF6\u672A\u77E5") + "\uFF09" : "\u6587\u4E66\u6253\u5F00\u5931\u8D25\uFF08" + (failure.detail || "\u539F\u56E0\u672A\u77E5") + "\uFF09";
  return h7(
    "div",
    { className: "jd-editor-failure", role: "alert", "data-editor-failure": failure.code },
    h7("strong", null, summary),
    h7("p", { className: "jd-muted" }, failure.draftKept ? "\u5931\u8D25\u524D\u8F93\u5165\u7684\u8349\u7A3F\u4ECD\u4FDD\u7559\u5728\u5185\u5B58\u4E2D\uFF1A\u91CD\u8BD5\u5C06\u5E26\u56DE\u5DF2\u8F93\u5165\u5185\u5BB9\uFF0C\u4E0D\u4F1A\u88AB\u6E05\u7A7A\u3002" : "\u53EF\u91CD\u8BD5\u91CD\u65B0\u6302\u8F7D\u7F16\u8F91\u5668\uFF1B\u4E0B\u8F7D\u73B0\u539F\u4EF6\u6216\u8FD4\u56DE\u5DE5\u4F5C\u53F0\u5747\u4E0D\u6539\u52A8\u6587\u4E66\u5185\u5BB9\u3002"),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy, onClick: onRetry }, "\u91CD\u8BD5"),
      h7("button", { type: "button", disabled: busy, onClick: onDownloadOriginal }, "\u4E0B\u8F7D\u73B0\u539F\u4EF6"),
      h7("button", { type: "button", disabled: busy || typeof onExitToWorkspace !== "function", onClick: onExitToWorkspace }, "\u8FD4\u56DE\u5DE5\u4F5C\u53F0")
    )
  );
}
function groupAgentChanges(native, proposals) {
  const grouped = [], paired = /* @__PURE__ */ new Set();
  const compare = (a, b) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const order = (a[i] ?? -1) - (b[i] ?? -1);
      if (order) return order;
    }
    return 0;
  };
  const adjacent = (a, b) => JSON.stringify(a.end) === JSON.stringify(b.start) || a.end?.length === 2 && b.start?.length === 2 && a.end[0] + 1 === b.start[0] && b.start[1] === 0;
  for (const proposal of proposals.filter((row) => row.status === "applied")) {
    const matches = (type) => native.filter((row) => !paired.has(row.id) && row.author === proposal.author && row.type === type && (type === "deletion" ? row.deletedText === proposal.before : row.insertedText === proposal.after) && (proposal.paragraphIndex === void 0 || row.paragraphIndex === proposal.paragraphIndex));
    const removed = proposal.before ? matches("deletion") : [null], added = proposal.after ? matches("insertion") : [null], candidates = [];
    for (const deletion of removed) for (const insertion of added) {
      const rows = [deletion, insertion].filter(Boolean).sort((a, b) => compare(a.start || [], b.start || []));
      if (!rows.length || rows.length === 2 && (rows[0].paragraphId !== rows[1].paragraphId || !adjacent(rows[0], rows[1]))) continue;
      const before = rows[0].contextBefore || "", after = rows.at(-1).contextAfter || "";
      const beforeAt = proposal.contextBefore ? before.lastIndexOf(proposal.contextBefore) : before.length, afterAt = proposal.contextAfter ? after.indexOf(proposal.contextAfter) : 0;
      if (beforeAt < 0 || afterAt < 0) continue;
      candidates.push({ rows, distance: before.length - beforeAt - (proposal.contextBefore?.length || 0) + afterAt });
    }
    candidates.sort((a, b) => a.distance - b.distance);
    if (!candidates.length || candidates.length > 1 && candidates[0].distance === candidates[1].distance) continue;
    const nativeIds = [...candidates[0].rows].sort((a, b) => (a.type === "deletion" ? 0 : 1) - (b.type === "deletion" ? 0 : 1)).map((row) => row.id);
    nativeIds.forEach((id) => paired.add(id));
    const firstRow = candidates[0].rows[0];
    grouped.push({ id: "agent-" + proposal.id, proposalId: proposal.id, nativeIds, author: proposal.author, deletedText: proposal.before, insertedText: proposal.after, paragraphIndex: proposal.paragraphIndex ?? firstRow?.paragraphIndex, baseRevision: proposal.base_revision ?? proposal.revision });
  }
  return [...grouped, ...native.filter((row) => !paired.has(row.id))];
}
function trackedBulkWorkset(items, bulk) {
  if (!Array.isArray(items)) return [];
  if (bulk.grain === "literal") return bulk.literal.trim() === "" ? [] : items.filter((row) => (row.text || "").includes(bulk.literal.trim()));
  if (bulk.grain === "author") return bulk.author === "" ? [] : items.filter((row) => row.author === bulk.author);
  return items;
}
var trackChains = /* @__PURE__ */ new WeakMap();
function serializeTrackChanges(native, wanted, fn) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.asc_SetLocalTrackRevisions !== "function") return Promise.reject(new Error("\u5148\u6253\u5F00\u6587\u4E66\u5E76\u8F7D\u5165\u7F16\u8F91\u5668"));
  const chain = trackChains.get(api2) || Promise.resolve();
  const op = () => (async () => {
    const prior = wanted === null ? void 0 : Boolean(api2.asc_GetLocalTrackRevisions());
    if (wanted !== null) api2.asc_SetLocalTrackRevisions(wanted === "suggesting");
    try {
      return await fn();
    } finally {
      if (wanted !== null) {
        api2.asc_SetLocalTrackRevisions(prior);
        if (Boolean(api2.asc_GetLocalTrackRevisions()) !== prior) throw new Error("\u4FEE\u8BA2\u6A21\u5F0F\u672A\u80FD\u8FD8\u539F\uFF08\u6587\u6863\u4E0D\u5F97\u6B8B\u7559\u4FEE\u8BA2\u5F00\u5173\u53D8\u5316\uFF09\uFF1A\u8BF7\u5728\u539F\u751F\u5BA1\u9605\u83DC\u5355\u6838\u5BF9");
      }
    }
  })();
  const run = chain.then(op, op);
  trackChains.set(api2, run.then(() => {
  }, () => {
  }));
  return run;
}
async function probeAsset(url) {
  try {
    const response = await fetch(url, { method: "GET" });
    return Boolean(response && response.ok);
  } catch {
    return false;
  }
}
async function classifyDocxMountFailure({ assetBase: assetBase2, error, docsApiPresent = false, innerFramePresent = false } = {}) {
  const message = String(error && error.message || error || "");
  if (!assetBase2) return { code: "vendor_missing", detail: "\u7F16\u8F91\u5668\u8D44\u6E90\u5730\u5740\uFF08assetBase\uFF09\u672A\u914D\u7F6E" };
  if (message.includes("\u9759\u6001\u8D44\u6E90\u672A\u80FD\u52A0\u8F7D")) return { code: "vendor_missing", detail: assetBase2 + "onlyoffice/index.html" };
  if (error && error.requestType === "document:open-buffer") return { code: "document_open_failed", detail: message };
  if (message.includes("Word \u64CD\u4F5C\u8D85\u65F6\uFF1Adocument:open-buffer")) return { code: "document_open_failed", detail: message };
  if (!docsApiPresent) {
    if (innerFramePresent) return { code: "document_open_failed", detail: message };
    const url = assetBase2 + "onlyoffice/index.html";
    if (!await probeAsset(url)) return { code: "vendor_missing", detail: url };
    return { code: "bridge_unavailable", detail: "Office \u811A\u672C\u672A\u52A0\u8F7D\uFF08onlyoffice api.js \u672A\u5B9A\u4E49 window.DocsAPI\uFF09" };
  }
  if (!innerFramePresent) return { code: "vendor_missing", detail: assetBase2 + "onlyoffice/web-apps/\uFF08\u7F16\u8F91\u5668\u5185\u5C42\u6846\u67B6\u672A\u5EFA\u7ACB\uFF09" };
  return { code: "document_open_failed", detail: message };
}
async function createDocxEditor({ element, toolbar, bytes, filename, assetBase: assetBase2, onChange, onChanges, onError, readyTimeoutMs = 6e4, fileType = "" }) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const declaredKind = String(fileType || "").toLowerCase();
  const kind = ["docx", "xlsx", "pptx"].includes(declaredKind) ? declaredKind : officeKindOf(filename);
  const isWord = kind === "docx";
  const mimeType = OFFICE_MIMES[kind] || MIME;
  const defaultSaveExt = kind === "xlsx" ? "XLSX" : kind === "pptx" ? "PPTX" : "DOCX";
  const frame = document.createElement("iframe"), pending = /* @__PURE__ */ new Map(), revisions = /* @__PURE__ */ new Map(), identities = /* @__PURE__ */ new WeakMap(), paragraphs = /* @__PURE__ */ new WeakMap();
  let sequence = 0, revisionSequence = 0, paragraphSequence = 0, poll;
  frame.title = (OFFICE_LABELS[kind] || "Word") + " \u6587\u4E66\u7F16\u8F91\u5668";
  frame.className = "jd-onlyoffice";
  toolbar.hidden = true;
  const inner = () => frame.contentDocument?.querySelector('iframe[name="frameEditor"]')?.contentWindow;
  const nativeApi = () => inner()?.Asc?.editor;
  let readyResolve, readyReject;
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  ready.catch(() => {
  });
  const readyGate = ready.then(() => new Promise(() => {
  }));
  const readyTimeout = setTimeout(() => readyReject(new Error("Word \u7F16\u8F91\u5668\u672A\u80FD\u5728 60 \u79D2\u5185\u5C31\u7EEA")), readyTimeoutMs);
  const receive = (event) => {
    if (event.source !== frame.contentWindow) return;
    const { id, type, payload } = event.data || {};
    if (type === "document:editor-ready") {
      clearTimeout(readyTimeout);
      readyResolve();
    }
    const request = pending.get(id);
    if (!request) return;
    clearTimeout(request.timeout);
    pending.delete(id);
    if (type === "document:error") request.reject(Object.assign(new Error(payload?.message || "Word \u64CD\u4F5C\u672A\u5B8C\u6210"), { requestType: request.type }));
    else request.resolve(payload);
  };
  window.addEventListener("message", receive);
  function send(type, payload = {}) {
    const id = "juscite-docx-" + ++sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Word \u64CD\u4F5C\u8D85\u65F6\uFF1A" + type));
      }, 65e3);
      pending.set(id, { resolve, reject, timeout, type });
      frame.contentWindow.postMessage({ id, type, payload }, "*");
    });
  }
  function refreshChanges() {
    if (!isWord) return [];
    const api2 = nativeApi(), constants = inner().Asc.c_oAscRevisionsChangeType;
    const wrappers = api2.GetDocument().GetAllParagraphs();
    const items = Object.values(api2.asc_GetTrackRevisionsReportByAuthors()).flat().map((change) => {
      if (!identities.has(change)) identities.set(change, "revision-" + ++revisionSequence);
      const id = identities.get(change), type = change.get_Type(), raw = change.get_Value();
      const text2 = Array.isArray(raw) ? raw.filter((value) => typeof value === "string").join("") : typeof raw === "string" ? raw : "";
      revisions.set(id, change);
      const position = (value) => value ? value.ub.slice(0, value.Zq) : [], start = position(change.get_StartPos()), end = position(change.get_EndPos());
      const paragraphIndex = wrappers.findIndex((wrapper2) => wrapper2.Ha === change.Element), wrapper = wrappers[paragraphIndex];
      if (change.Element && !paragraphs.has(change.Element)) paragraphs.set(change.Element, "paragraph-" + ++paragraphSequence);
      const elements = wrapper ? Array.from({ length: wrapper.GetElementsCount() }, (_, index) => wrapper.GetElement(index)?.GetText?.() || "") : [];
      return {
        id,
        type: type === constants.TextAdd ? "insertion" : type === constants.TextRem ? "deletion" : "formatting",
        author: change.get_UserName(),
        date: change.get_DateTime(),
        deletedText: type === constants.TextRem ? text2 : "",
        insertedText: type === constants.TextAdd ? text2 : "",
        excerpt: text2,
        paragraphId: paragraphs.get(change.Element),
        paragraphIndex,
        start,
        end,
        contextBefore: start.length === 2 ? elements.slice(0, start[0]).join("") + (elements[start[0]] || "").slice(0, start[1]) : "",
        contextAfter: end.length === 2 ? (elements[end[0]] || "").slice(end[1]) + elements.slice(end[0] + 1).join("") : ""
      };
    });
    onChanges?.({ items });
    return items;
  }
  try {
    const loaded = new Promise((resolve, reject) => {
      frame.onload = resolve;
      frame.onerror = () => reject(new Error("Word \u9759\u6001\u8D44\u6E90\u672A\u80FD\u52A0\u8F7D"));
    });
    frame.src = assetBase2 + "onlyoffice/index.html?embed=1&lang=zh-CN";
    element.replaceChildren(frame);
    await Promise.race([loaded, readyGate]);
    const openName = new RegExp("\\." + kind + "$", "i").test(filename || "") ? filename : (filename || "\u6587\u4E66") + "." + kind;
    await Promise.race([send("document:open-buffer", { fileName: openName, buffer: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), mimeType, fileType: officeFileTypeOf(kind), readonly: false }), readyGate]);
    await ready;
    if (isWord) {
      nativeApi().asc_registerCallback("asc_onDocumentModifiedChanged", (modified) => {
        if (modified) {
          onChange?.();
          refreshChanges();
        }
      });
      refreshChanges();
      poll = setInterval(() => {
        try {
          refreshChanges();
        } catch (error) {
          onError?.(error);
        }
      }, 500);
    } else {
      try {
        nativeApi().asc_registerCallback?.("asc_onDocumentModifiedChanged", (modified) => {
          if (modified) onChange?.();
        });
      } catch {
      }
    }
  } catch (error) {
    const facts = { docsApiPresent: Boolean(frame.contentWindow && frame.contentWindow.DocsAPI), innerFramePresent: Boolean(inner()) };
    clearTimeout(readyTimeout);
    window.removeEventListener("message", receive);
    pending.forEach((request) => {
      clearTimeout(request.timeout);
      request.reject(new Error("\u6587\u4E66\u7F16\u8F91\u5668\u5DF2\u505C\u6B62\u6302\u8F7D"));
    });
    pending.clear();
    frame.remove();
    const classified = await classifyDocxMountFailure({ assetBase: assetBase2, error, ...facts });
    throw Object.assign(new Error(classified.detail), { code: classified.code, detail: classified.detail });
  }
  return {
    frame,
    nativeApi,
    refreshChanges,
    searchSettings: () => new (inner()).AscCommon.CSearchSettings(),
    // P01-W12：targetExt 沿 client/index.js:104 原 document:save 通道——'DOCX' 保存
    // 工作副本，'PDF' 走 OnlyOffice/x2t 原链出普通 PDF（原件保真路径）。
    // P09-W05 A0100：xlsx/pptx 默认 targetExt 跟实际格式（XLSX/PPTX），导出 bytes 不写错格式。
    async save(targetExt = defaultSaveExt) {
      const result = await send("document:save", { targetExt });
      return new Uint8Array(await result.file.arrayBuffer());
    },
    async decide(id, decision) {
      const change = revisions.get(id);
      if (!change) throw new Error("\u4FEE\u8BA2\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u540E\u5BA1\u9605");
      const api2 = nativeApi();
      const signature = (value) => JSON.stringify([value.get_Type(), value.get_UserName(), value.get_DateTime(), value.get_Value()]);
      const key = signature(change), active = Object.values(api2.asc_GetTrackRevisionsReportByAuthors()).flat();
      const position = (value) => JSON.stringify(value.get_StartPos());
      const candidates = active.includes(change) ? [change] : active.filter((value) => signature(value) === key && value.Element === change.Element && position(value) === position(change));
      if (candidates.length !== 1) throw new Error("\u4FEE\u8BA2\u5B9A\u4F4D\u5DF2\u53D8\u5316\uFF0C\u65E0\u6CD5\u552F\u4E00\u51B3\u5B9A\u6B64\u9879\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u540E\u5BA1\u9605");
      const beforeCount = active.filter((value) => signature(value) === key).length;
      if (decision === "accept") api2.asc_AcceptChanges(candidates[0]);
      else api2.asc_RejectChanges(candidates[0]);
      const remaining = Object.values(api2.asc_GetTrackRevisionsReportByAuthors()).flat().filter((value) => signature(value) === key).length;
      if (remaining >= beforeCount) throw new Error("\u7F16\u8F91\u5668\u672A\u5B8C\u6210\u4FEE\u8BA2\u51B3\u5B9A\uFF0C\u8BF7\u5728\u539F\u751F\u5BA1\u9605\u83DC\u5355\u6838\u5BF9");
      refreshChanges();
    },
    async locate(id) {
      const change = revisions.get(id), api2 = nativeApi();
      if (!change) throw new Error("\u4FEE\u8BA2\u5DF2\u53D8\u66F4\uFF0C\u65E0\u6CD5\u5B9A\u4F4D");
      for (let count = 0; count <= refreshChanges().length; count++) {
        api2.asc_GetNextRevisionsChange();
        if (api2.asc_GetRevisionsChangesStack().includes(change)) return;
      }
      throw new Error("\u5F53\u524D\u4FEE\u8BA2\u672A\u80FD\u5B9A\u4F4D\uFF0C\u8BF7\u5728\u539F\u751F\u5BA1\u9605\u83DC\u5355\u9009\u62E9\u4E0A\u4E00\u9879\u6216\u4E0B\u4E00\u9879");
    },
    setMode(mode) {
      if (isWord) nativeApi().asc_SetLocalTrackRevisions(mode === "suggesting");
    },
    kind,
    fileType: officeFileTypeOf(kind),
    // P09-W05 A0100：编辑选区冻结——docx 取文本+锚；xlsx 冻结 sheet+range；pptx 冻结
    // slide+object/text+sourceRevision；编辑器不可用/无选区即具名失败，不假成功。
    freezeSelection(current) {
      const api2 = nativeApi();
      if (!api2) throw new Error("\u7F16\u8F91\u5668\u4E0D\u53EF\u7528\uFF08\u53EA\u8BFB\uFF09\uFF1A\u65E0\u6CD5\u51BB\u7ED3\u9009\u533A");
      const documentId = current?.id ?? null, revision = current?.revision ?? null;
      if (isWord) {
        const snap = useSelectionSafe(api2, current);
        if (!snap || !snap.text) throw new Error("\u5F53\u524D\u6CA1\u6709\u53EF\u51BB\u7ED3\u7684 Word \u9009\u533A");
        return { ...snap, fileType: "word", locator: { type: "docx", documentId, sourceRevision: revision, anchor: snap.anchor } };
      }
      let selection = null;
      try {
        selection = typeof api2.asc_getSelection === "function" ? api2.asc_getSelection() : null;
      } catch {
        selection = null;
      }
      if (!selection) throw new Error((kind === "xlsx" ? "\u8868\u683C" : "\u5E7B\u706F\u7247") + "\u7F16\u8F91\u5668\u672A\u63D0\u4F9B\u53EF\u51BB\u7ED3\u9009\u533A\u63A5\u53E3\uFF08\u53EA\u8BFB\u8BB0\u5F55\uFF09");
      const txt = (value) => String(value ?? "");
      if (kind === "xlsx") {
        const sheet = txt(selection?.getActiveSheet?.()?.name ?? selection?.sheet ?? selection?.sheetName ?? selection?.activeSheet ?? "");
        const range = txt(selection?.getAddress?.() ?? selection?.asc_getAddress?.() ?? selection?.range ?? selection?.getRange?.() ?? selection?.toString?.() ?? "");
        if (!sheet && !range) throw new Error("\u8868\u683C\u9009\u533A\u4E3A\u7A7A\uFF0C\u65E0\u6CD5\u51BB\u7ED3 sheet+range");
        const locator2 = { type: "xlsx", documentId, sourceRevision: revision, sheet, range };
        return { documentId, revision, fileType: "cell", text: range, sheet, range, anchor: JSON.stringify({ sheet, range }), locator: locator2 };
      }
      const slideRaw = selection?.getCurrentSlide?.() ?? selection?.slide ?? selection?.slideIndex ?? api2.asc_getCurrentSlide?.();
      const slide = typeof slideRaw === "number" ? slideRaw + 1 : typeof slideRaw?.getIndex === "function" ? Number(slideRaw.getIndex()) + 1 : Number.isFinite(Number(slideRaw)) ? Number(slideRaw) + 1 : txt(slideRaw);
      const object = txt(selection?.getObjectId?.() ?? selection?.objectId ?? selection?.id ?? "");
      const text2 = txt(selection?.getText?.() ?? selection?.text ?? api2.asc_GetSelectedText?.() ?? "").trim();
      if (slide === "" && !object && !text2) throw new Error("\u5E7B\u706F\u7247\u9009\u533A\u4E3A\u7A7A\uFF0C\u65E0\u6CD5\u51BB\u7ED3 slide+object/text");
      const locator = { type: "pptx", documentId, sourceRevision: revision, slide, object, text: text2 };
      return { documentId, revision, fileType: "slide", text: text2, slide, object, anchor: JSON.stringify({ slide, object }), locator };
    },
    destroy() {
      clearInterval(poll);
      clearTimeout(readyTimeout);
      window.removeEventListener("message", receive);
      pending.forEach((request) => {
        clearTimeout(request.timeout);
        request.reject(new Error("\u6587\u4E66\u7F16\u8F91\u5668\u5DF2\u5173\u95ED"));
      });
      frame.remove();
    }
  };
}
async function updateDocumentFields({ editor: current, save: saveCurrent } = {}) {
  if (!current || typeof current.nativeApi !== "function") throw new Error("\u5148\u6253\u5F00\u6587\u4E66\u5E76\u8F7D\u5165\u7F16\u8F91\u5668");
  const api2 = current.nativeApi();
  if (!api2 || typeof api2.asc_UpdateFields !== "function") throw new Error("\u5F53\u524D\u7F16\u8F91\u5668\u4E0D\u652F\u6301\u5F15\u7528\u57DF\u5237\u65B0\uFF08asc_UpdateFields \u4E0D\u53EF\u7528\uFF09\uFF0C\u8BF7\u5728 Word/OnlyOffice \u539F\u751F\u83DC\u5355\u66F4\u65B0\u57DF");
  api2.asc_UpdateFields(false);
  if (typeof saveCurrent !== "function") throw new Error("\u7F3A\u5C11\u73B0 save\uFF08expectedRevision CAS\uFF09\u901A\u9053\uFF0C\u672A\u4FDD\u5B58\u5237\u65B0\u7ED3\u679C");
  return await saveCurrent();
}
async function exportNativePdf({ editor: current, document: entry, save: saveCurrent, changeToken, download: download3 } = {}) {
  if (!current || typeof current.save !== "function") throw new Error("\u5148\u6253\u5F00\u6587\u4E66\u5E76\u8F7D\u5165\u7F16\u8F91\u5668");
  if (!entry) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
  if (typeof changeToken !== "function") throw new Error("\u7F3A\u5C11\u5BFC\u51FA\u65F6\u70B9\u6807\u8BB0\uFF08changeToken\uFF09\uFF0C\u65E0\u6CD5\u5982\u5B9E\u6807\u6CE8\u6765\u6E90\u7248\u672C\uFF0C\u5DF2\u505C\u6B62\u5BFC\u51FA");
  if (typeof saveCurrent === "function") await saveCurrent();
  const live = typeof entry === "function" ? entry() : entry;
  if (!live || live.revision === void 0) throw new Error("\u6587\u4E66\u7248\u672C\u4FE1\u606F\u7F3A\u5931\uFF0C\u65E0\u6CD5\u6807\u6CE8 PDF \u6765\u6E90\u7248\u672C");
  const baseRevision = live.revision;
  const tokenAtStart = changeToken();
  const bytes = await current.save("PDF");
  const mutated = changeToken() !== tokenAtStart;
  const result = {
    bytes,
    baseRevision,
    // 同版成套：CAS 保存的 DOCX 与交给 x2t 的内容同源（导出期间无新编辑）才标
    // sourceRevision；否则只给 draft 快照标记（baseRevision + 导出时点）。
    sourceRevision: mutated ? null : baseRevision,
    draftSnapshotId: mutated ? `draft-r${baseRevision}-${tokenAtStart}` : null
  };
  if (typeof download3 === "function") download3(result.bytes, result);
  return result;
}
function renderPdfOptions({ flags, onFlags, onExport, busy = false, disabled = false } = {}) {
  if (!flags || typeof onFlags !== "function" || typeof onExport !== "function") {
    throw new Error("renderPdfOptions \u9700\u8981 flags/onFlags/onExport");
  }
  return h7(
    "div",
    { className: "jd-actions", role: "group", "aria-label": "PDF \u5BFC\u51FA\u9009\u9879" },
    h7("label", null, h7("input", {
      type: "checkbox",
      checked: !!flags.pdfa,
      disabled: busy || disabled,
      onChange: (event) => onFlags({ ...flags, pdfa: event.target.checked })
    }), " PDF/A-2b"),
    h7("label", null, h7("input", {
      type: "checkbox",
      checked: !!flags.tagged,
      disabled: busy || disabled,
      onChange: (event) => onFlags({ ...flags, tagged: event.target.checked })
    }), " tagged"),
    h7("button", { type: "button", disabled: busy || disabled || !flags.pdfa && !flags.tagged, onClick: onExport }, "\u5BFC\u51FA\u5F52\u6863 PDF")
  );
}
function renderCopyTemplateDialog({ documents, busy, form, onForm, onCopy, result }) {
  const option = (item) => item.title + (item.display_no ? " \xB7 " + item.display_no : "") + (item.artifact_role === "deliverable" ? " \xB7 \u4EA4\u4ED8\u7269" : item.artifact_role === "source" ? " \xB7 \u539F\u6750\u6599" : "");
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u6A21\u677F\u526F\u672C\u8D77\u8349" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6A21\u677F\u526F\u672C\u8D77\u8349"),
      h7("p", { className: "jd-muted" }, "\u4ECE\u6A21\u677F\u590D\u5236\u51FA\u53EF\u7F16\u8F91\u526F\u672C\uFF1A\u539F\u4EF6\u4E0D\u53EF\u53D8\uFF0C\u586B\u5199\u524D\u5FC5\u987B\u5148\u590D\u5236\uFF1B\u7F3A\u4E8B\u5B9E\u4EE5\u6E05\u6670\u5360\u4F4D\u4FDD\u7559\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7(
          "select",
          { value: form.sourceId, disabled: busy, onChange: (event) => onForm({ ...form, sourceId: event.target.value }), "aria-label": "\u6E90\u6A21\u677F" },
          h7("option", { value: "" }, "\u9009\u62E9\u6E90\u6587\u4E66/\u6A21\u677F"),
          documents.map((item) => h7("option", { value: item.id, key: item.id }, option(item)))
        ),
        h7("input", { type: "number", min: 1, max: 20, value: form.count, disabled: busy, "aria-label": "\u590D\u5236\u4EFD\u6570\uFF081-20\uFF09", style: { width: 72 }, onChange: (event) => onForm({ ...form, count: event.target.value }) }),
        h7("input", { type: "text", value: form.name, disabled: busy, placeholder: "\u65B0\u6587\u4EF6\u540D\uFF08\u53EF\u9009\uFF09", "aria-label": "\u65B0\u6587\u4EF6\u540D", onChange: (event) => onForm({ ...form, name: event.target.value }) }),
        h7("button", { type: "button", disabled: busy || form.sourceId === "", onClick: onCopy }, "\u590D\u5236\u5E76\u6253\u5F00\u526F\u672C")
      )
    ),
    result && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u6E90 " + result.sourceDocId + "@" + result.revision + " \xB7 \u5DF2\u590D\u5236 " + result.copies.length + " \u4EFD" + (result.partial ? " \xB7 \u90E8\u5206\u5931\u8D25\uFF1A" + result.failed.map((row) => row.filename + "\uFF08" + row.error + "\uFF09").join("\u3001") : " \xB7 \u5168\u90E8\u6210\u529F")),
      result.placeholders.length > 0 ? h7(
        "div",
        null,
        h7("p", { className: "jd-muted" }, "\u7F3A\u503C\u5360\u4F4D\u6E05\u5355\uFF08" + result.placeholders.length + " \u9879\uFF0C\u586B\u5199\u524D\u8BF7\u9010\u9879\u786E\u8BA4\u6765\u6E90\uFF09\uFF1A"),
        result.placeholders.map((name) => h7("span", { key: name, className: "jd-muted" }, "{{" + name + "}} "))
      ) : h7("p", { className: "jd-muted" }, "\u526F\u672C\u6CA1\u6709\u68C0\u6D4B\u5230\u7F3A\u503C\u5360\u4F4D\u3002")
    )
  );
}
function renderTranslationPanel({ busy, hasCurrent, trans, onTrans, onTranslate, onConfirm, onExport }) {
  const segments = trans.draft && trans.draft.segments || [];
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u6309\u6BB5\u7FFB\u8BD1\u8349\u7A3F" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6309\u6BB5\u7FFB\u8BD1\u8349\u7A3F\uFF08\u8F85\u52A9\uFF09"),
      h7("p", { className: "jd-muted" }, "\u6309\u6BB5\u7F16\u53F7\u8BF7\u6C42\u5DF2\u914D\u7F6E\u7684\u6A21\u578B\u4F1A\u8BDD\uFF0C\u539F\u53E5/\u8BD1\u53E5/\u672F\u8BED\u5E76\u6392\u9010\u6BB5\u4EBA\u5DE5\u786E\u8BA4\uFF1B\u672A\u786E\u8BA4\u7A3F\u53EA\u662F\u8F85\u52A9\uFF0C\u4E0D\u8986\u76D6\u539F\u4EF6\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { type: "text", value: trans.target, disabled: busy || !hasCurrent, placeholder: "\u76EE\u6807\u8BED\u8A00\uFF08\u5982 \u82F1\u6587\uFF09", "aria-label": "\u76EE\u6807\u8BED\u8A00", onChange: (event) => onTrans({ ...trans, target: event.target.value }) }),
        h7("input", { type: "text", value: trans.jurisdiction, disabled: busy || !hasCurrent, placeholder: "\u6CD5\u57DF\uFF08\u53EF\u9009\uFF09", "aria-label": "\u6CD5\u57DF", onChange: (event) => onTrans({ ...trans, jurisdiction: event.target.value }) }),
        h7("input", { type: "text", value: trans.segments, disabled: busy || !hasCurrent, placeholder: "\u6BB5\u53F7\uFF08\u53EF\u9009\uFF0C\u5982 0,3,7\uFF09", "aria-label": "\u6BB5\u53F7", onChange: (event) => onTrans({ ...trans, segments: event.target.value }) }),
        h7("button", { type: "button", disabled: busy || !hasCurrent || trans.target.trim() === "", onClick: onTranslate }, "\u6309\u6BB5\u7FFB\u8BD1")
      )
    ),
    trans.notice && h7("p", { className: "jd-muted", role: "status" }, trans.notice),
    trans.warnings.map((row, index) => h7(
      "p",
      { className: "jd-error", key: index, role: "alert" },
      (row.paragraphIndex !== void 0 ? "\u6BB5 " + row.paragraphIndex + "\uFF1A" : "") + row.message
    )),
    segments.length > 0 && h7("div", null, segments.map((row) => h7(
      "article",
      { className: "jd-change", key: row.paragraphIndex },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, "\u6BB5 " + row.paragraphIndex),
        h7("span", null, row.confirmed ? "\u5DF2\u786E\u8BA4" : "\u8F85\u52A9\uFF08\u672A\u786E\u8BA4\uFF0C\u4E0D\u8986\u76D6\u539F\u4EF6\uFF09")
      ),
      h7("div", { className: "jd-before" }, h7("small", null, "\u539F\u53E5"), h7("p", null, row.source)),
      h7("div", { className: "jd-after" }, h7("small", null, "\u8BD1\u53E5"), h7("p", null, row.translation || "\uFF08\u672A\u8FD4\u56DE\u8BD1\u6587\uFF0C\u4FDD\u7559\u539F\u6587\uFF09")),
      row.terms.length > 0 && h7("p", { className: "jd-muted" }, "\u672F\u8BED\uFF1A" + row.terms.join("\uFF1B")),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || row.confirmed || row.translation === "", onClick: () => onConfirm(row, true) }, "\u786E\u8BA4\u6B64\u6BB5"),
        row.confirmed && h7("button", { type: "button", disabled: busy, onClick: () => onConfirm(row, false) }, "\u64A4\u9500\u786E\u8BA4")
      )
    ))),
    trans.draft && h7(
      "div",
      { className: "jd-actions" },
      h7(
        "button",
        { type: "button", disabled: busy || !trans.draft.confirmed_count, onClick: onExport },
        "\u5355\u72EC\u5BFC\u51FA\u5DF2\u786E\u8BA4\u6BB5\uFF08" + trans.draft.confirmed_count + "/" + trans.draft.segment_count + "\uFF09"
      )
    )
  );
}
function renderReviewDeliveryPanel({ busy, hasCurrent, form, onForm, onSnapshot, onRegister, onReconcile, onSend, deliveries, reconcileResult }) {
  const kindLabel = (row) => ({ "stakeholder-summary": "\u53D7\u4F17\u6458\u8981", "written-consent": "\u4E66\u9762\u51B3\u8BAE", "board-minutes": "\u8463\u4E8B\u4F1A\u7EAA\u8981", "plain-language-explanation": "\u767D\u8BDD\u89E3\u91CA" })[row.kind] || row.kind;
  const statusLabel = (row) => ({ draft: "\u8349\u7A3F", pending_signature: "\u5F85\u7B7E", registered: "\u5DF2\u767B\u8BB0", sent: "\u5DF2\u53D1\u9001" })[row.status] || row.status;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u6587\u4E66\u4EA4\u4ED8" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6587\u4E66\u4EA4\u4ED8"),
      h7("p", { className: "jd-muted" }, "\u6458\u8981/\u51B3\u8BAE/\u7EAA\u8981\u6309\u53D7\u4F17\u51FA\u7A3F\uFF0C\u957F\u5EA6\u4E0E\u6536\u4EF6\u4EBA\u6838\u9500\u901A\u8FC7\u540E\u767B\u8BB0\u4EA4\u4ED8\uFF1B\u8349\u7A3F\u4E0D\u663E\u793A\u5DF2\u53D1\u9001\uFF0C\u672A\u771F\u5B9E\u767B\u8BB0\u4E0D\u5199 tracked\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7(
          "select",
          { value: form.kind, disabled: busy || !hasCurrent, "aria-label": "\u4EA4\u4ED8\u7C7B\u578B", onChange: (event) => onForm({ ...form, kind: event.target.value }) },
          [["stakeholder-summary", "\u53D7\u4F17\u6458\u8981"], ["written-consent", "\u4E66\u9762\u51B3\u8BAE"], ["board-minutes", "\u8463\u4E8B\u4F1A\u7EAA\u8981"]].map(([value, label]) => h7("option", { value, key: value }, label))
        ),
        h7("input", { type: "text", value: form.audience, disabled: busy || !hasCurrent, placeholder: "\u53D7\u4F17/\u4F1A\u8BAE/\u51B3\u8BAE\u7F3A\u9879\uFF08\u5FC5\u586B\uFF09", "aria-label": "\u53D7\u4F17", onChange: (event) => onForm({ ...form, audience: event.target.value }) }),
        h7(
          "select",
          { value: form.channel, disabled: busy || !hasCurrent, "aria-label": "\u6E20\u9053", onChange: (event) => onForm({ ...form, channel: event.target.value }) },
          [["email", "email\uFF08<200 \u8BCD\uFF09"], ["slack", "Slack\uFF08<150 \u8BCD\uFF09"]].map(([value, label]) => h7("option", { value, key: value }, label))
        ),
        h7("button", { type: "button", disabled: busy || !hasCurrent || form.audience.trim() === "", onClick: onSnapshot }, "\u4FDD\u5B58\u8349\u7A3F\u5FEB\u7167")
      )
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u4FDD\u5B58\u4EA4\u4ED8\u5FEB\u7167\uFF08\u5FEB\u7167\u767B\u8BB0\u6765\u6E90\u6587\u4E66\u4E0E\u7248\u672C\uFF09\u3002"),
    form.text !== void 0 && h7("textarea", { value: form.text, rows: 3, disabled: busy || !hasCurrent, "aria-label": "\u6E05\u6D01\u7A3F\u6587\u672C\uFF08\u767B\u8BB0\u524D\u5FC5\u586B\uFF09", placeholder: "\u6E05\u6D01\u7A3F\u6587\u672C\uFF08\u6A21\u578B\u4F1A\u8BDD\u4EA7\u51FA\u540E\u7C98\u8D34\uFF1B\u5185\u90E8\u8BF4\u660E\u53E6\u5B58\u4E0D\u5916\u53D1\uFF09", style: { width: "100%", font: "inherit" }, onChange: (event) => onForm({ ...form, text: event.target.value }) }),
    reconcileResult && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u957F\u5EA6\u6838\u9500\uFF1A" + reconcileResult.length.words + "/" + reconcileResult.length.cap + "\uFF08" + (reconcileResult.length.pass ? "\u8FC7" : "\u62D2") + "\uFF09 \xB7 \u6536\u4EF6\u4EBA\uFF1A" + (reconcileResult.recipients.complete ? "\u9F50" : "\u7F3A " + reconcileResult.recipients.missing.join("\u3001")) + " \xB7 \u53EF\u5199 tracked\uFF1A" + (reconcileResult.canClaimTracked ? "\u662F" : "\u5426\uFF08\u672A\u771F\u5B9E\u767B\u8BB0\u6216\u6536\u4EF6\u4EBA\u672A\u9F50\uFF09")),
      reconcileResult.unverified.map((row, index) => h7("p", { className: "jd-error", key: index }, row))
    ),
    h7("h2", null, "\u4EA4\u4ED8\u8BB0\u5F55 ", h7("span", null, deliveries.length)),
    !deliveries.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u8FD8\u6CA1\u6709\u4EA4\u4ED8\u8BB0\u5F55\u3002"),
    deliveries.map((row) => h7(
      "article",
      { className: "jd-change", key: row.id },
      h7("div", { className: "jd-change-meta" }, h7("strong", null, kindLabel(row) + " \xB7 " + row.audience), h7("span", null, statusLabel(row) + " \xB7 \u957F\u5EA6 " + row.length.words + "/" + row.length.cap + (row.length.pass ? " \u8FC7" : " \u62D2"))),
      h7("p", { className: "jd-muted" }, "\u6765\u6E90 " + row.source_of + (row.gate ? " \xB7 \u95F8 " + row.gate : "") + (row.document_id ? " \xB7 \u4EA4\u4ED8\u6587\u4E66 " + row.document_id : "") + (row.sent_evidence ? " \xB7 \u8BC1\u636E " + row.sent_evidence : "")),
      h7(
        "div",
        { className: "jd-actions" },
        row.status === "draft" && h7("button", { type: "button", disabled: busy, onClick: () => onRegister("pending", row) }, "\u8F6C\u5F85\u7B7E"),
        (row.status === "draft" || row.status === "pending_signature") && h7("button", { type: "button", disabled: busy, onClick: () => onRegister("register", row) }, "\u767B\u8BB0\u4EA4\u4ED8"),
        row.status === "registered" && h7("button", { type: "button", disabled: busy, onClick: () => onSend(row) }, "\u6807\u8BB0\u5DF2\u53D1\u9001"),
        h7("button", { type: "button", disabled: busy, onClick: () => onReconcile(row) }, "\u6838\u9500")
      )
    ))
  );
}
function renderPlainLanguageAction({ busy, hasCurrent, plain, onPlain, onExplain }) {
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u767D\u8BDD\u89E3\u91CA" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u767D\u8BDD\u89E3\u91CA\uFF08\u6D3E\u751F\uFF09"),
      h7("p", { className: "jd-muted" }, "\u9009\u5B9A\u53D7\u4F17\u4E0E\u6587\u672C\u8D70\u73B0\u65B9\u6CD5\u4FA7\u4F1A\u8BDD\u4EA7\u51FA\u89E3\u91CA\uFF1B\u4FDD\u6301\u4E49\u52A1\u5F3A\u5EA6\u4E0E\u671F\u9650\uFF0C\u4E0D\u56E0\u7B80\u5316\u5220\u4F8B\u5916\uFF1B\u767B\u8BB0\u4E3A\u6D3E\u751F\u6587\u6863\uFF0C\u539F\u4EF6\uFF08canonical\uFF09\u4E0D\u6539\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { type: "text", value: plain.audience, disabled: busy || !hasCurrent, placeholder: "\u53D7\u4F17\uFF08\u53EF\u9009\uFF0C\u5165\u6D3E\u751F\u6587\u6863\u6807\u9898\uFF09", "aria-label": "\u767D\u8BDD\u89E3\u91CA\u53D7\u4F17", onChange: (event) => onPlain({ ...plain, audience: event.target.value }) }),
        h7("button", { type: "button", disabled: busy || !hasCurrent || plain.explanation.trim() === "", onClick: onExplain }, "\u767B\u8BB0\u6D3E\u751F\u6587\u6863")
      )
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u539F\u4EF6\u518D\u767B\u8BB0\u6D3E\u751F\u89E3\u91CA\uFF08\u767B\u8BB0\u65F6\u8BB0\u5F55\u6765\u6E90 revision\uFF09\u3002"),
    h7("textarea", { value: plain.explanation, rows: 3, disabled: busy || !hasCurrent, "aria-label": "\u767D\u8BDD\u89E3\u91CA\u6587\u672C", placeholder: "\u89E3\u91CA\u6587\u672C\uFF08\u6A21\u578B\u4F1A\u8BDD\u4EA7\u51FA\u540E\u7C98\u8D34\uFF1B\u53D6\u4E0D\u5230\u6761\u6587\u539F\u6587\u65F6\u6807\u5F85\u6838\uFF0C\u4E0D\u51ED\u8BB0\u5FC6\u8865\u5185\u5BB9\uFF09", style: { width: "100%", font: "inherit" }, onChange: (event) => onPlain({ ...plain, explanation: event.target.value }) }),
    plain.result && h7("p", { className: "jd-muted" }, "\u6D3E\u751F\u6587\u6863 " + plain.result.derivedId + " \xB7 \u539F\u4EF6 " + plain.result.canonicalId + "@r" + plain.result.canonicalRevision + " \u672A\u6539\u52A8")
  );
}
var COMPLIANCE_METHOD_STEPS = {
  "hiring-review": [["jurisdiction", "Step1 \u6CD5\u57DF"], ["classification", "Step2 \u5206\u7C7B"], ["covenants", "Step3 \u9650\u5236\u6027\u6761\u6B3E"], ["requirements", "Step4 \u6CD5\u57DF\u4E13\u9879"], ["letter", "Step5 \u4FE1\u51FD\u5185\u5BB9"]],
  "policy-drafting": [["core", "\u6838\u5FC3\u653F\u7B56"], ["supplements", "\u5730\u533A\u8865\u5145\uFF08\u4EC5\u5DEE\u5F02\uFF09"], ["cross-check", "\u4EA4\u53C9\u6838\u5BF9"]],
  "pia": [["trigger", "Step0 \u662F\u5426\u9700\u8981 PIA"], ["writing", "PIA \u64B0\u5199\uFF08house format/\u98CE\u9669\u8D28\u91CF\uFF09"], ["gate", "\u7ED3\u8BBA\u4E0E DPIA \u95F8"]]
};
var COMPLIANCE_METHOD_HINT = {
  "hiring-review": "\u4E94\u6B65\u5404\u51FA covered/unknown/not_applicable \u5E76\u4FDD\u5206\u6BCD\uFF1B\u4E0D\u56E0\u603B\u90E8\u6216\u6A21\u677F\u81EA\u52A8\u52A0 at-will\uFF0C\u6761\u6B3E\u6CD5\u57DF\u51B2\u7A81\u72EC\u7ACB\u6807\u5F85\u6838\uFF1B\u672A\u63D0\u4F9B\u80CC\u666F\u8C03\u67E5\u8D44\u6599\u4E0D\u5BA3\u79F0\u5408\u89C4\u3002",
  "policy-drafting": "\u6838\u5FC3\u4E00\u4EFD\u3001\u8865\u5145\u4EC5\u5DEE\u5F02\u3001\u5185\u90E8\u8D77\u8349\u6CE8\u5355\u72EC\u4EA4\u4ED8\uFF1B\u793A\u4F8B\u4E0D\u6784\u6210\u300C\u65E0\u5730\u533A\u5DEE\u5F02\u300D\u7684\u786E\u5B9A\u89C4\u5219\uFF0C\u4E0D\u786C\u642C\u5DDE\u8868\uFF1B\u6838\u5FC3\u4FEE\u6539\u540E\u8865\u5145\u4EA4\u53C9\u5F15\u7528\u987B\u53EF\u56DE\u67E5\u3002",
  "pia": "\u5185\u90E8 PIA \u4E0D\u542B\u76D1\u7BA1\u6B63\u5F0F DPIA\uFF1B\u8BF7\u6C42\u76D1\u7BA1 DPIA \u65F6\u6307\u51FA\u7F3A\u5177\u4F53\u76D1\u7BA1\u8868/\u5B57\u6BB5\u5E76\u7EE7\u7EED\u6309\u5177\u540D\u8981\u6C42\u751F\u6210\u5B8C\u6574\u8349\u7A3F\uFF0C\u4E0D\u628A\u5185\u90E8\u6A21\u677F\u6807\u6B63\u5F0F\u901A\u8FC7\uFF1B\u4E0A\u6E38\u653F\u7B56\u63A8\u8FDB\u540E\u65E7 PIA \u6807\u8FC7\u65F6\u3002"
};
function renderCompliancePanel({ busy, hasCurrent, form, onForm, onLoadManifest }) {
  const manifest = form.manifest;
  const steps = COMPLIANCE_METHOD_STEPS[form.method] || [];
  const unknownSteps = steps.filter(([id]) => (form.steps[id] || "unknown") === "unknown").map(([, label]) => label);
  const kindRows = [["pia", "\u5185\u90E8 PIA"], ["policy_core", "\u6838\u5FC3\u653F\u7B56"], ["policy_supplements", "\u5730\u533A\u8865\u5145"]].map(([key, label]) => ({ key, label, rows: manifest ? manifest.manifest[key] : [] }));
  const statusLabel = { draft: "\u8349\u7A3F", pending_signature: "\u5F85\u7B7E", registered: "\u5DF2\u767B\u8BB0", sent: "\u5DF2\u53D1\u9001" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u5408\u89C4\u5BA1\u67E5" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5408\u89C4\u5BA1\u67E5\u65B9\u6CD5"),
      h7("p", { className: "jd-muted" }, "\u5165\u804C\u5BA1\u67E5\u4E94\u6B65/\u653F\u7B56\u8D77\u8349\u4E09\u5C42/\u5185\u90E8 PIA\uFF1A\u65B9\u6CD5\u6267\u884C\u5728\u6A21\u578B\u4F1A\u8BDD\u5B8C\u6210\uFF0C\u6B64\u5904\u767B\u8BB0\u5BA1\u67E5\u72B6\u6001\u4E0E\u7F3A\u9879\u5E76\u8BFB\u53D6\u6210\u5957\u4EA7\u7269 manifest\uFF08\u540C\u7248\u672C\u5BF9\u8D26\uFF09\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7(
          "select",
          { value: form.method, disabled: busy, "aria-label": "\u5408\u89C4\u65B9\u6CD5", onChange: (event) => onForm({ method: event.target.value, steps: {}, unverified_jurisdictions: form.unverified_jurisdictions, manifest: null }) },
          [["hiring-review", "\u5165\u804C\u5BA1\u67E5\uFF08\u4E94\u6B65\uFF09"], ["policy-drafting", "\u653F\u7B56\u8D77\u8349\uFF08\u4E09\u5C42\uFF09"], ["pia", "\u5185\u90E8 PIA"]].map(([value, label]) => h7("option", { value, key: value }, label))
        ),
        h7("button", { type: "button", disabled: busy || !hasCurrent, onClick: onLoadManifest }, "\u8BFB\u53D6\u6210\u5957\u4EA7\u7269 manifest")
      )
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u8BFB\u53D6 manifest\uFF08\u6210\u5957\u4EA7\u7269\u6309\u6765\u6E90\u6587\u4E66\u7248\u672C\u5BF9\u8D26\uFF09\u3002"),
    h7("p", { className: "jd-muted" }, COMPLIANCE_METHOD_HINT[form.method] || ""),
    steps.map(([id, label]) => h7(
      "div",
      { className: "jd-actions", key: id },
      h7(
        "label",
        null,
        label + " ",
        h7(
          "select",
          { value: form.steps[id] || "unknown", disabled: busy, "aria-label": label + " \u72B6\u6001", onChange: (event) => onForm({ ...form, steps: { ...form.steps, [id]: event.target.value } }) },
          [["covered", "covered"], ["unknown", "unknown"], ["not_applicable", "not_applicable"]].map(([value, text2]) => h7("option", { value, key: value }, text2))
        )
      )
    )),
    h7(
      "div",
      { className: "jd-actions" },
      h7("input", { type: "text", value: form.unverified_jurisdictions, disabled: busy, placeholder: "\u672A\u6838\u5730\u533A\uFF08\u9017\u53F7\u5206\u9694\uFF0C\u660E\u5217\u4E0D\u9759\u9ED8\uFF09", "aria-label": "\u672A\u6838\u5730\u533A", style: { width: 260 }, onChange: (event) => onForm({ ...form, unverified_jurisdictions: event.target.value }) })
    ),
    unknownSteps.length > 0 && h7("p", { className: "jd-muted" }, "\u7F3A\u9879\uFF08unknown\uFF09\uFF1A" + unknownSteps.join("\u3001") + "\u2014\u2014unknown \u4E0D\u5F97\u9759\u9ED8\u53D8 covered\u3002"),
    manifest && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u6765\u6E90 " + manifest.review_id + " \xB7 \u5F53\u524D r" + manifest.current_revision + " \xB7 \u6210\u5957\u540C\u7248\u672C\uFF1A" + (manifest.same_revision ? "\u662F" : "\u5426\uFF08\u4EA7\u7269\u7248\u672C\u4E0D\u4E00\u81F4\uFF09") + " \xB7 \u5185\u90E8\u610F\u89C1\u5206\u79BB\uFF1A" + (manifest.separation_ok ? "\u901A\u8FC7" : "\u5931\u8D25\uFF08\u89C1\u4E0B\uFF09")),
      manifest.stale_ids.length > 0 && h7("p", { className: "jd-error", role: "alert" }, "\u8FC7\u65F6\u4EA7\u7269\uFF08\u4E0A\u6E38\u5DF2\u63A8\u8FDB\uFF09\uFF1A" + manifest.stale_ids.join("\u3001")),
      manifest.separation_checks.filter((row) => !row.internal_notes_separated).map((row) => h7("p", { className: "jd-error", key: row.delivery_id, role: "alert" }, "\u5185\u90E8\u610F\u89C1\u6DF7\u5165\u5458\u5DE5\u6B63\u6587\uFF1A" + row.delivery_id + " \u2192 " + row.document_id)),
      kindRows.map((group) => h7(
        "div",
        { key: group.key },
        h7("h2", null, group.label + " ", h7("span", null, group.rows.length)),
        !group.rows.length && h7("p", { className: "jd-muted" }, "\u6682\u65E0\u3002"),
        group.rows.map((row) => h7(
          "p",
          { className: "jd-muted", key: row.id },
          row.id + " \xB7 " + (statusLabel[row.status] || row.status) + " \xB7 \u6765\u6E90 r" + row.review_revision + (row.stale ? "\uFF08\u8FC7\u65F6\uFF1A\u4E0A\u6E38\u5DF2\u63A8\u8FDB r" + manifest.current_revision + "\uFF09" : "") + (row.document_id ? " \xB7 \u6587\u4E66 " + row.document_id : "") + (row.conditions.length > 0 ? " \xB7 \u6761\u4EF6 " + row.conditions.length + " \u9879" : "") + (row.has_internal_notes ? " \xB7 \u542B\u5185\u90E8\u610F\u89C1\uFF08\u4E0D\u5916\u53D1\uFF09" : "")
        ))
      )),
      manifest.manifest.internal_notes.length > 0 && h7(
        "div",
        null,
        h7("h2", null, "\u5185\u90E8\u610F\u89C1\uFF08\u5355\u72EC\u6210\u5217\uFF0C\u4E0D\u6DF7\u5458\u5DE5\u6B63\u6587\uFF09", h7("span", null, manifest.manifest.internal_notes.length)),
        manifest.manifest.internal_notes.map((row) => h7(
          "p",
          { className: "jd-muted", key: row.delivery_id },
          row.delivery_id + "\uFF08" + row.kind + "\uFF09\uFF1A" + row.internal_notes.slice(0, 80)
        ))
      ),
      manifest.manifest.conditions.length > 0 && h7(
        "div",
        null,
        h7("h2", null, "\u6761\u4EF6\u8868", h7("span", null, manifest.manifest.conditions.length)),
        manifest.manifest.conditions.map((row) => h7(
          "p",
          { className: "jd-muted", key: row.delivery_id },
          row.delivery_id + "\uFF1A" + row.items.map((item) => (item.item || "") + " [" + (item.status || "gap") + (item.owner ? " \xB7 " + item.owner : "") + "]").join("\uFF1B")
        ))
      )
    )
  );
}
function renderContextPanel({ busy, hasCurrent, form, onForm, contexts, onMount, onRemove }) {
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u4E0A\u4E0B\u6587\u6587\u4EF6" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u4E0A\u4E0B\u6587\u6587\u4EF6"),
      h7("p", { className: "jd-muted" }, "\u628A\u5176\u4ED6\u6587\u4E66\u6302\u4E3A\u672C\u6587\u4E66\u4E0A\u4E0B\u6587\uFF08\u6E90/\u76EE\u6807\u53CC\u8FB9\u53EF\u8BFB\u624D\u53EF\u89C1\uFF1B\u4E0D\u80FD\u628A\u81EA\u5DF1\u6302\u4E3A\u4E0A\u4E0B\u6587\uFF1B\u79FB\u9664\u5173\u7CFB\u4E0D\u5220\u6E90\u6587\u4E66\uFF09\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { type: "text", value: form.contextId, disabled: busy || !hasCurrent, placeholder: "\u4E0A\u4E0B\u6587\u6587\u4E66 id", "aria-label": "\u4E0A\u4E0B\u6587\u6587\u4E66 id", onChange: (event) => onForm({ ...form, contextId: event.target.value }) }),
        h7("button", { type: "button", disabled: busy || !hasCurrent || form.contextId.trim() === "", onClick: onMount }, "\u6302\u4E3A\u4E0A\u4E0B\u6587")
      )
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u7BA1\u7406\u5B83\u7684\u4E0A\u4E0B\u6587\u6587\u4EF6\u3002"),
    h7("h2", null, "\u4E0A\u4E0B\u6587\u5217\u8868 ", h7("span", null, contexts.length)),
    !contexts.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u8FD8\u6CA1\u6709\u4E0A\u4E0B\u6587\u6587\u4EF6\u3002"),
    contexts.map((row) => h7(
      "article",
      { className: "jd-change", key: row.id },
      h7("div", { className: "jd-change-meta" }, h7("strong", null, row.filename || row.context_document_id), h7("span", null, "\u53CC\u8FB9\u53EF\u8BFB")),
      h7("p", { className: "jd-muted" }, "\u4E0A\u4E0B\u6587\u6587\u4E66 " + row.context_document_id + (row.file_type ? " \xB7 " + row.file_type : "")),
      h7("div", { className: "jd-actions" }, h7("button", { type: "button", disabled: busy, onClick: () => onRemove(row) }, "\u79FB\u9664\u5173\u7CFB"))
    ))
  );
}
function renderPreviewPanel({ busy, hasCurrent, form, onForm, preview, onGenerate, onCancel }) {
  const statusLabel = { ready: "\u5DF2\u751F\u6210", running: "\u751F\u6210\u4E2D", cancelled: "\u5DF2\u53D6\u6D88", empty: "\u65E0\u53EF\u6458\u8981\u6587\u672C", error: "\u751F\u6210\u5931\u8D25", NOT_RUN: "\u672A\u8FD0\u884C\uFF08\u65E0\u6A21\u578B\uFF09", none: "\u5C1A\u672A\u751F\u6210" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "AI \u9884\u89C8\u6458\u8981" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "AI \u9884\u89C8\u6458\u8981"),
      h7("p", { className: "jd-muted" }, "\u624B\u52A8\u5BF9\u672C\u6587\u4E66\u751F\u6210 AI \u6458\u8981\uFF083-5 \u6761\u8981\u70B9\uFF09\uFF1B\u751F\u6210\u4E2D\u53EF\u53D6\u6D88\uFF1B\u6458\u8981\u7531\u6A21\u578B\u751F\u6210\uFF0C\u4E0D\u4F5C\u4E3A\u4E8B\u5B9E\u8BA4\u5B9A\u6216\u6CD5\u5F8B\u5224\u65AD\u4F9D\u636E\uFF1B\u6362\u7248\u672C\u540E\u65E7\u6458\u8981\u4E0D\u590D\u7528\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { type: "text", value: form.model, disabled: busy || !hasCurrent, placeholder: "\u6A21\u578B id\uFF08AI \u8BBE\u7F6E\u4E2D\u7684\u6A21\u578B\uFF09", "aria-label": "\u6458\u8981\u6A21\u578B id", onChange: (event) => onForm({ ...form, model: event.target.value }) }),
        h7("button", { type: "button", disabled: busy || !hasCurrent || preview.status === "running", onClick: onGenerate }, "\u751F\u6210\u6458\u8981"),
        preview.status === "running" && h7("button", { type: "button", disabled: busy, onClick: onCancel }, "\u53D6\u6D88\u751F\u6210")
      )
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u751F\u6210\u6458\u8981\u3002"),
    preview.status && h7(
      "p",
      { className: "jd-muted", role: "status" },
      "\u72B6\u6001\uFF1A" + (statusLabel[preview.status] || preview.status) + (preview.cached ? "\uFF08\u5F53\u524D\u7248\u672C\u7F13\u5B58\uFF09" : "") + (preview.revision !== void 0 ? " \xB7 \u7248\u672C r" + preview.revision : "") + (preview.model_id ? " \xB7 \u6A21\u578B " + preview.model_id : "") + (preview.reason ? " \xB7 " + preview.reason : "")
    ),
    (preview.status === "ready" || preview.status === "running") && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "AI \u751F\u6210\xB7\u975E\u4E8B\u5B9E\u8BA4\u5B9A"),
      (preview.summary || []).map((line, index) => h7("p", { key: index, className: "jd-muted" }, "- " + line))
    )
  );
}
function renderSourceDocumentPanel({ busy, form, onForm, result, verification, onLoad, onVerify }) {
  const isLdh = form.id.trim().startsWith("ldh:");
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u4F9B\u5E94\u5546\u6765\u6E90\u6587\u6863" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u4F9B\u5E94\u5546\u6765\u6E90\u6587\u6863\uFF08ldh:\uFF09"),
      h7("p", { className: "jd-muted" }, "\u5BF9 ldh: \u524D\u7F00\u7684\u4F9B\u5E94\u5546\u6E90\u6587\u6863\u6309 id \u8BFB\u53D6\u8BE6\u60C5\uFF1A\u7EAF\u6587\u672C\u6295\u5F71\u5373\u65F6\u8BFB\u53D6\uFF0C\u4F9B\u5E94\u5546\u6B63\u6587\u4E0D\u843D\u5E93\uFF1B\u5F15\u6587\u6838\u9A8C exact/fuzzy \u5206\u5217\u6807\u793A\uFF0C\u4EC5\u8F85\u52A9\u6821\u5BF9\uFF0C\u4E0D\u6784\u6210\u6CD5\u5F8B\u6548\u529B\u5224\u65AD\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { type: "text", value: form.id, disabled: busy, placeholder: "ldh:\u8FDE\u63A5\u5668:\u957F\u5EA6:\u4F9B\u5E94\u5546:\u957F\u5EA6:\u6587\u6863ID", "aria-label": "\u6E90\u6587\u6863 id", style: { width: 300 }, onChange: (event) => onForm({ ...form, id: event.target.value }) }),
        h7("button", { type: "button", disabled: busy || !isLdh, onClick: onLoad }, "\u8BFB\u53D6\u8BE6\u60C5"),
        result && h7("button", { type: "button", disabled: busy, onClick: onLoad }, "\u91CD\u65B0\u8BFB\u53D6")
      )
    ),
    form.id.trim() !== "" && !isLdh && h7("p", { className: "jd-muted" }, "\u53EA\u652F\u6301 ldh: \u524D\u7F00\u7684\u4F9B\u5E94\u5546\u6E90\u6587\u6863 id\u3002"),
    result && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, result.title + (result.type ? " \xB7 " + result.type : "") + " \xB7 \u5F15\u6587\u6838\u9A8C\u65B9\u5F0F\uFF1A" + (result.quote_verification || "exact") + (result.provider ? " \xB7 \u4F9B\u5E94\u5546 " + result.provider : "")),
      Array.isArray(result.actions) && result.actions.some((action) => action.url) && h7("p", { className: "jd-muted" }, "\u5B98\u65B9\u94FE\u63A5\uFF1A" + result.actions.filter((action) => action.url).map((action) => action.url).join("\u3001")),
      h7("pre", { style: { whiteSpace: "pre-wrap", maxHeight: 320, overflow: "auto" } }, (result.subdocuments || []).map((item) => item.text).join("\n")),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { type: "text", value: form.quote, disabled: busy, placeholder: "\u8981\u6838\u9A8C\u7684\u5F15\u6587\uFF08\u539F\u53E5\u6216\u8FD1\u4F3C\u53E5\uFF09", "aria-label": "\u5F85\u6838\u9A8C\u5F15\u6587", style: { width: 300 }, onChange: (event) => onForm({ ...form, quote: event.target.value }) }),
        h7("button", { type: "button", disabled: busy || form.quote.trim() === "", onClick: onVerify }, "\u6838\u9A8C\u5F15\u6587")
      ),
      verification && h7(
        "p",
        { className: "jd-muted" },
        "\u6838\u9A8C\u7ED3\u679C\uFF08exact/fuzzy \u5206\u5217\uFF09\uFF1Aexact " + (verification.exact ? "\u2713 \u539F\u6587\u547D\u4E2D" : "\u2717 \u672A\u547D\u4E2D") + " \xB7 fuzzy " + (verification.fuzzy ? "\u2713 \u8FD1\u4F3C\u547D\u4E2D" : "\u2717 \u672A\u547D\u4E2D") + " \xB7 " + (verification.matched ? "\u901A\u8FC7\u5F53\u524D\u6821\u5BF9\u89C4\u5219" : "\u672A\u901A\u8FC7\u5F53\u524D\u6821\u5BF9\u89C4\u5219")
      )
    )
  );
}
function DocsStats({ documents }) {
  const [stats, show] = useState7();
  useEffect6(() => {
    let active = true;
    api("documents/stats").then((r) => {
      if (active) show(r);
    }, (e) => {
      if (active) show({ error: e.message });
    });
    return () => {
      active = false;
    };
  }, [documents]);
  if (!stats) return null;
  if (stats.error) return h7("div", { role: "alert" }, "\u7EDF\u8BA1\u4E0D\u53EF\u7528 \xB7 " + stats.error);
  return h7("div", { className: "jd-muted", "aria-label": "\u6587\u4E66\u7EDF\u8BA1" }, "\u6587\u4E66 " + stats.total + " \u4EFD \xB7 \u4ECA\u65E5\u65B0\u589E " + stats.today + Object.entries(stats.byKind).map(([k, n]) => " \xB7 " + (k || "\u672A\u5206\u7C7B") + " " + n).join("") + " \xB7 \u5BA1\u6279\uFF1A\u672A\u63D0\u4F9B");
}
function DocumentHistory({ id }) {
  const [data, show] = useState7(), [busy, setBusy] = useState7(false), [error, report] = useState7("");
  const [preview, view] = useState7(), [reply, to] = useState7(null);
  const [audit, setAudit] = useState7(null);
  const request = useRef6(0);
  useEffect6(() => () => {
    request.current++;
  }, []);
  useEffect6(() => {
    let active = true;
    api("shelf/audit-events?subject=" + encodeURIComponent(id) + "&limit=20").then((r) => {
      if (active) setAudit(r.events || []);
    }, (e) => {
      if (active) setAudit({ error: e.message });
    });
    return () => {
      active = false;
    };
  }, [id]);
  const run = async (fn) => {
    const token = ++request.current;
    setBusy(true);
    report("");
    try {
      await fn(() => token === request.current);
    } catch (e) {
      if (token === request.current) report(e.message);
    } finally {
      if (token === request.current) setBusy(false);
    }
  };
  const get = (q) => api("documents/history?" + new URLSearchParams({ documentId: id, ...q }));
  const refresh = (revision, action) => run(async (live) => {
    if (action) await action();
    const result = await get(revision ? { revision } : {});
    if (live()) {
      show(result);
      to(null);
      view(null);
    }
  });
  const button5 = (title, fn, disabled = false) => h7("button", { type: "button", disabled: busy || disabled, onClick: fn }, title);
  const post = (action, params) => api("documents/comments", { documentId: id, revision: data.revision, action, ...params });
  const inspect = (revision, download3) => run(async (live) => {
    const file = await get({ revision, ...download3 ? { download: 1 } : { preview: 1 } });
    if (!live()) return;
    if (!download3) {
      view(file);
      return;
    }
    const a = document.createElement("a"), url = URL.createObjectURL(new Blob([fromBase64(file.contentBase64)], { type: MIME }));
    a.href = url;
    a.download = file.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  });
  const events2 = {
    created: "\u521B\u5EFA",
    updated: "\u66F4\u65B0",
    renamed: "\u6539\u6807\u9898",
    trashed: "\u79FB\u5165\u56DE\u6536\u7AD9",
    restored: "\u4ECE\u56DE\u6536\u7AD9\u6062\u590D",
    version_named: "\u7248\u672C\u6539\u540D",
    comment_add: "\u65B0\u589E\u8BC4\u8BBA",
    comment_reply: "\u56DE\u590D\u8BC4\u8BBA",
    comment_remove: "\u5220\u9664\u8BC4\u8BBA",
    comment_resolve: "\u53D8\u66F4\u89E3\u51B3\u72B6\u6001"
  };
  const sources = { imported: "\u4E0A\u4F20", proposed: "\u52A9\u624B\u5EFA\u8BAE", suggested: "\u52A9\u624B\u5EFA\u8BAE", pending: "\u52A9\u624B\u5EFA\u8BAE", accepted: "\u63A5\u53D7", rejected: "\u62D2\u7EDD", saved: "\u4FDD\u5B58", copied: "\u590D\u5236", generated: "\u751F\u6210" };
  const line = (c) => h7(
    "p",
    { key: c.id },
    c.deleted ? "\u539F\u8BC4\u8BBA\u5DF2\u5220" : c.author + " \xB7 " + c.body,
    !c.deleted && button5("\u5220\u9664\u8BC4\u8BBA", () => refresh(data.revision, () => post("remove", { commentId: c.id })))
  );
  return h7(
    "details",
    { "aria-label": "\u7248\u672C\u4E0E\u8BC4\u8BBA", onToggle: (e) => {
      if (e.currentTarget.open && !data) refresh();
    } },
    h7("summary", null, "\u7248\u672C\u3001\u8BA8\u8BBA\u4E0E\u6D3B\u52A8"),
    error && h7("p", { role: "alert" }, error),
    button5("\u5237\u65B0\u5386\u53F2", () => refresh(data?.revision)),
    data && h7(
      "div",
      null,
      data.versions.map((v) => h7(
        "article",
        { className: "jd-change", key: v.revision },
        h7("strong", null, "r" + v.revision + " \xB7 " + (v.displayName || v.title)),
        v.note && h7("p", null, "\u4FDD\u5B58\u8BF4\u660E \xB7 " + v.note),
        v.changes.length ? v.changes.map((c) => h7("p", { key: c.id }, (sources[c.status] || c.status) + " \xB7 \u64CD\u4F5C " + c.id + (c.changeIds.length ? " \xB7 \u4FEE\u8BA2 " + c.changeIds.join("\u3001") : "") + (c.callId ? " \xB7 \u8C03\u7528 " + c.callId : "") + (c.reason ? " \xB7 " + c.reason : ""))) : h7("p", null, v.source || "\u672A\u8BB0\u5F55\u4FEE\u8BA2\u64CD\u4F5C"),
        v.versionId && h7(
          "form",
          { onSubmit: (e) => {
            e.preventDefault();
            const displayName = new FormData(e.currentTarget).get("name");
            refresh(data.revision, () => api("versions/rename", { documentId: id, versionId: v.versionId, displayName }));
          } },
          h7("input", { name: "name", required: true, maxLength: 120, defaultValue: v.displayName || "", "aria-label": "r" + v.revision + " \u663E\u793A\u540D" }),
          h7("button", { disabled: busy }, "\u6539\u540D")
        ),
        button5("\u6253\u5F00\u539F\u4EF6", () => inspect(v.revision, false), !v.hasOriginal),
        button5(v.hasOriginal ? "\u4E0B\u8F7D\u539F\u4EF6" : "\u65E0 DOCX \u539F\u4EF6", () => inspect(v.revision, true), !v.hasOriginal),
        button5("\u8BA8\u8BBA r" + v.revision, () => refresh(v.revision))
      )),
      preview && h7(
        "section",
        null,
        h7("h4", null, "\u539F\u4EF6\u53EA\u8BFB \xB7 r" + preview.revision),
        preview.paragraphs.map((text2, i) => h7("p", { key: i }, text2)),
        button5("\u5173\u95ED\u539F\u4EF6", () => view(null))
      ),
      h7("h4", null, "\u7248\u672C\u8BA8\u8BBA \xB7 r" + data.revision + "\uFF08\u4E0D\u5199\u5165 Word \u6279\u6CE8\uFF09"),
      data.comments.map((c) => h7(
        "article",
        { key: c.id },
        line(c),
        c.anchor_text && h7("blockquote", null, (c.page ? "\u7B2C " + c.page + " \u9875 \xB7 " : "") + (c.section || "") + " " + c.anchor_text + (c.located ? "" : " \xB7 \u672A\u5B9A\u4F4D\u5230\u5F53\u524D\u6BB5\u843D")),
        c.replies.map(line),
        !c.deleted && !c.resolved && button5("\u56DE\u590D", () => to(c.id)),
        !c.deleted && button5(c.resolved ? "\u5DF2\u89E3\u51B3 \xB7 \u91CD\u5F00" : "\u89E3\u51B3", () => refresh(data.revision, () => post("resolve", { commentId: c.id, resolved: !c.resolved })))
      )),
      h7(
        "form",
        { key: data.revision + ":" + (reply || "root"), onSubmit: (e) => {
          e.preventDefault();
          const form = e.currentTarget, values = Object.fromEntries(new FormData(form));
          refresh(data.revision, async () => {
            await post(reply ? "reply" : "add", { ...values, commentId: reply });
            form.reset();
          });
        } },
        !reply && h7("input", { name: "anchor_text", placeholder: "\u5F15\u7528\u539F\u6587\uFF08\u53EF\u9009\uFF09", maxLength: 4e3 }),
        h7("textarea", { name: "body", required: true, maxLength: 1e4, "aria-label": "\u8BC4\u8BBA\u6B63\u6587" }),
        h7("button", { disabled: busy }, reply ? "\u63D0\u4EA4\u56DE\u590D" : "\u53D1\u8868\u8BC4\u8BBA"),
        reply && button5("\u53D6\u6D88\u56DE\u590D", () => to(null))
      ),
      h7("h4", null, "\u672C\u4EF6\u6D3B\u52A8"),
      data.events.map((e) => h7("p", { key: e.id }, new Date(e.acted_at).toLocaleString() + " \xB7 " + (events2[e.action] || e.action) + " \xB7 " + (e.actor === "system" ? "\u7CFB\u7EDF\u8BB0\u5F55" : e.actor))),
      audit && h7(
        "div",
        null,
        h7("h4", null, "\u5BA1\u8BA1\u65E5\u5FD7\uFF08\u6309\u5F53\u524D\u6587\u4E66\u8FC7\u6EE4\uFF09"),
        audit.error ? h7("p", { role: "alert" }, "\u5BA1\u8BA1\u65E5\u5FD7\u4E0D\u53EF\u7528 \xB7 " + audit.error) : audit.length ? audit.map((e) => h7("p", { key: e.id }, new Date(e.createdAt).toLocaleString() + " \xB7 " + e.kind + " \xB7 " + e.id)) : h7("p", { className: "jd-muted" }, "\u6682\u65E0\u5BA1\u8BA1\u8BB0\u5F55")
      )
    )
  );
}
function PdfTools() {
  const [files, setFiles] = useState7([]), [result, setResult] = useState7(), [fields, setFields] = useState7([]);
  const [values, setValues] = useState7({}), [request, setRequest] = useState7(""), [error, setError] = useState7("");
  const [signed, setSigned] = useState7(false), [confirm2, setConfirm] = useState7(false), [manual, setManual] = useState7(false);
  const [pages, setPages] = useState7("1"), [angle, setAngle] = useState7(90), [page, setPage] = useState7(1);
  const [box, setBox] = useState7("30,30,180,24"), [text2, setText] = useState7(""), [thread, setThread] = useState7("");
  const [allowance, setAllowance] = useState7("");
  const secret = useRef6(null), live = useRef6(true), active = useRef6("");
  useEffect6(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (active.current) void api("pdf-tools/cancel", { requestId: active.current }).catch((e) => console.warn("PDF stop unavailable"));
    };
  }, []);
  function reset(next) {
    setFiles(next);
    setResult();
    setError("");
    setValues({});
    setFields([]);
    setConfirm(false);
    setSigned(false);
    setThread("");
    if (secret.current) secret.current.value = "";
  }
  function move(i, direction) {
    const next = files.slice();
    next.splice(i + direction, 0, next.splice(i, 1)[0]);
    reset(next);
    setManual(true);
  }
  async function run(op) {
    const requestId = crypto.randomUUID();
    active.current = requestId;
    setRequest(requestId);
    setError("");
    const passwords = secret.current.value ? [secret.current.value] : [];
    secret.current.value = "";
    const options = { manualOrder: manual, confirmSignature: confirm2 };
    if (op === "rotate" || op === "split") {
      options.pages = pages.split(/[,，]/).map(Number);
      options.angle = angle;
    }
    if (op === "form-fill") options.changes = Object.entries(values).map(([i, value]) => {
      const { page: page2, widget, field_id } = fields[i];
      return { page: page2, widget, field_id, value };
    });
    if (op === "preview" || op === "overlay") {
      options.page = page;
      if (text2) options.boxes = [{ page, rect: box.split(/[,，]/).map(Number), text: text2 }];
    }
    const previewId = result?.previewId;
    setResult();
    setConfirm(false);
    try {
      const input = [];
      for (const file of files) {
        if (file.size > 32 * 1024 * 1024) throw Error("\u5355\u4EF6\u8BF7\u63A7\u5236\u5728 32 MiB \u4EE5\u5185\u3002");
        const data = new Uint8Array(await file.arrayBuffer());
        let raw = "";
        for (let p2 = 0; p2 < data.length; p2 += 32768) raw += String.fromCharCode(...data.subarray(p2, p2 + 32768));
        input.push({ name: file.name, content: btoa(raw) });
      }
      if (!live.current || active.current !== requestId) return;
      const value = await api("pdf-tools/" + op, {
        files: input,
        passwords,
        options,
        previewId,
        requestId,
        ...op === "inspect" && thread.trim() ? { threadId: thread.trim(), allowTool: true } : {}
      });
      if (!live.current) return;
      if (value.authorized) setAllowance(value.requestId);
      setResult(value);
      setSigned(!!value.signed);
      if (value.fields) {
        setFields(value.fields);
        setValues({});
      }
    } catch (e) {
      if (e.message.includes("PDF_SIGNATURE_CONFIRM_REQUIRED")) setSigned(true);
      setError(e.message);
    } finally {
      active.current = "";
      setRequest("");
      setThread("");
    }
  }
  const button5 = (title, op, disabled = false) => h7("button", { type: "button", disabled: !files.length || disabled, onClick: () => run(op) }, title);
  const change = (index, value) => {
    const copy = { ...values }, f = fields[index];
    if (f.type === "radio") {
      for (const i in copy) if (fields[i].field_id === f.field_id) delete copy[i];
    }
    if (value === void 0) delete copy[index];
    else copy[index] = value;
    setValues(copy);
  };
  return h7(
    "details",
    { "aria-label": "PDF \u5DE5\u5177", style: { flexShrink: 0, minHeight: 32, maxHeight: "60vh", overflow: "auto", marginBottom: 12 } },
    h7("summary", null, "PDF \u5DE5\u5177"),
    h7(
      "fieldset",
      { disabled: !!request },
      h7("legend", null, "\u5728\u672C\u673A\u751F\u6210\u526F\u672C\uFF0C\u539F\u4EF6\u4FDD\u6301\u4E0D\u53D8"),
      h7("label", null, "\u9009\u62E9 PDF \u6216\u56FE\u7247", h7("input", {
        type: "file",
        multiple: true,
        accept: ".pdf,.jpg,.jpeg,.png,.tif,.tiff,.webp,.bmp",
        onChange: (e) => {
          reset(Array.from(e.target.files));
          setManual(false);
          e.target.value = "";
        }
      })),
      h7("ol", null, files.map((f, i) => h7(
        "li",
        { key: i },
        f.name,
        i > 0 && h7("button", { type: "button", onClick: () => move(i, -1) }, "\u4E0A\u79FB"),
        i < files.length - 1 && h7("button", { type: "button", onClick: () => move(i, 1) }, "\u4E0B\u79FB")
      ))),
      h7("label", null, "\u672C\u6B21\u53E3\u4EE4", h7("input", { ref: secret, type: "password", autoComplete: "off" })),
      h7("label", null, "\u4EC5\u68C0\u6D4B\u65F6\u53EF\u586B\u7EBF\u7A0B ID\uFF0C\u6388\u6743\u8BE5\u7EBF\u7A0B\u5728 60 \u79D2\u5185\u89E3\u9501\u672C\u4EF6\u4E00\u6B21", h7("input", { value: thread, onChange: (e) => setThread(e.target.value) })),
      signed && h7(
        "label",
        { role: "alert" },
        h7("input", { type: "checkbox", checked: confirm2, onChange: (e) => setConfirm(e.target.checked) }),
        "\u68C0\u6D4B\u5230\u7B7E\u540D\u3002\u4FEE\u6539\u4F1A\u5F71\u54CD\u7B7E\u540D\u6709\u6548\u6027\uFF0C\u884D\u751F\u526F\u672C\u672A\u9A8C\u8BC1\u7B7E\u540D\u3002\u786E\u8BA4\u672C\u6B21\u4FEE\u6539"
      ),
      h7(
        "div",
        { className: "jd-actions" },
        button5("\u68C0\u6D4B PDF", "inspect"),
        button5("\u89E3\u9501\u526F\u672C", "decrypt"),
        button5("\u8BC6\u522B\u8868\u5355", "form-inspect"),
        button5("\u56FE\u7247\u8F6C PDF" + (manual ? "\uFF08\u8C03\u6574\u987A\u5E8F\uFF09" : "\uFF08\u81EA\u7136\u6392\u5E8F\uFF09"), "images-to-pdf"),
        button5("\u5408\u5E76 PDF", "merge"),
        button5("\u538B\u7F29\u526F\u672C", "compress")
      ),
      h7("label", null, "\u63D0\u53D6\u6216\u65CB\u8F6C\u9875\u7801\uFF08\u9017\u53F7\u5206\u9694\uFF09", h7("input", { value: pages, onChange: (e) => setPages(e.target.value) })),
      button5("\u63D0\u53D6\u6240\u9009\u9875", "split"),
      h7("select", { "aria-label": "\u987A\u65F6\u9488\u89D2\u5EA6", value: angle, onChange: (e) => setAngle(Number(e.target.value)) }, [90, 180, 270].map((a) => h7("option", { key: a, value: a }, a + "\xB0"))),
      button5("\u65CB\u8F6C\u6240\u9009\u9875", "rotate"),
      fields.map((f, i) => h7(
        "p",
        { key: i },
        h7(
          "label",
          null,
          f.field_id + " \xB7 \u7B2C " + f.page + " \u9875 \xB7 \u63A7\u4EF6 " + f.widget + " \xB7 " + f.rect.join(", "),
          f.readOnly || f.value === void 0 ? h7("span", null, "\u4E0D\u53EF\u4FEE\u6539") : f.type === "text" ? h7("input", { value: values[i] ?? f.value, onChange: (e) => change(i, e.target.value) }) : h7(
            "select",
            {
              multiple: f.type === "multi",
              value: values[i] ?? (f.type === "multi" ? [].concat(f.value) : f.type === "radio" ? "" : f.value),
              onChange: (e) => change(i, f.type === "multi" ? Array.from(e.target.selectedOptions, (o) => o.value) : e.target.value || void 0)
            },
            f.type === "radio" && h7("option", { value: "" }, "\u4E0D\u4FEE\u6539 \xB7 \u5F53\u524D " + f.value),
            [...f.options, ...f.type === "checkbox" ? ["Off"] : []].map((v) => h7("option", { key: v, value: v }, v))
          )
        ),
        Object.hasOwn(values, i) && h7("button", { type: "button", onClick: () => change(i, void 0) }, "\u64A4\u56DE\u6B64\u503C")
      )),
      fields.length > 0 && button5("\u586B\u5199\u6240\u6539\u63A7\u4EF6", "form-fill", !Object.keys(values).length),
      h7(
        "div",
        null,
        h7("label", null, "\u9884\u89C8\u9875", h7("input", { type: "number", min: 1, value: page, onChange: (e) => {
          setPage(Number(e.target.value));
          setResult();
        } })),
        h7("label", null, "\u4ECE\u5DE6\u4E0A\u89D2\u8D77\u7684 x,y,\u5BBD,\u9AD8\uFF08pt\uFF09", h7("input", { value: box, onChange: (e) => {
          setBox(e.target.value);
          setResult();
        } })),
        h7("label", null, "\u53E0\u5199\u6587\u5B57\uFF08\u7559\u7A7A\u53EA\u9884\u89C8\uFF09", h7("input", { value: text2, onChange: (e) => {
          setText(e.target.value);
          setResult();
        } })),
        button5("\u9884\u89C8\u6821\u9A8C\u56FE", "preview"),
        button5("\u786E\u8BA4\u53E0\u5199", "overlay", !result?.previewId)
      )
    ),
    allowance && h7("button", { type: "button", onClick: async () => {
      try {
        await api("pdf-tools/cancel", { requestId: allowance, revoke: true });
        setAllowance("");
        setResult();
      } catch (e) {
        setError(e.message);
      }
    } }, "\u64A4\u9500\u4E0A\u6B21\u7EBF\u7A0B\u89E3\u9501\u6388\u6743"),
    request && h7("button", { type: "button", onClick: async () => {
      try {
        await api("pdf-tools/cancel", { requestId: request });
      } catch (e) {
        setError(e.message);
      }
    } }, "\u505C\u6B62 PDF \u4EFB\u52A1"),
    error && h7("p", { role: "alert" }, error),
    result && h7("p", { role: "status" }, "\u9875\u6570 " + result.page_count + (result.locked ? " \xB7 \u9501\u5B9A" : result.sourceEncrypted ? " \xB7 \u539F\u4EF6\u52A0\u5BC6" : "") + (result.authorized ? " \xB7 \u5DF2\u6388\u6743\u4E00\u6B21" : "") + (result.signatureStatus === "modified_not_validated" ? " \xB7 \u4FEE\u6539\u540E\u7B7E\u540D\u672A\u7ECF\u9A8C\u8BC1" : "") + (result.status ? " \xB7 " + ({ skipped_small: "\u5C0F\u4E8E 1 MiB\uFF0C\u4FDD\u7559\u539F\u4EF6", no_gain: "\u6536\u76CA\u4E0D\u8DB3 5%\uFF0C\u4FDD\u7559\u539F\u4EF6", failed_use_original: "\u538B\u7F29\u672A\u5B8C\u6210\uFF0C\u4FDD\u7559\u539F\u4EF6", compressed: "\u5DF2\u538B\u7F29" }[result.status] || result.status) : "")),
    result?.image && h7("img", { alt: "PDF \u6821\u9A8C\u56FE", src: "data:image/png;base64," + result.image, style: { maxWidth: "100%" } }),
    result?.content && h7("button", { type: "button", onClick: () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(result.content), (c) => c.charCodeAt(0))], { type: "application/pdf" }));
      a.download = result.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3e4);
    } }, "\u4E0B\u8F7D PDF \u526F\u672C")
  );
}
var INTENT_STRONG_EDIT = /* @__PURE__ */ new Set(["redline", "rewrite", "reword", "revise", "redraft", "amend", "strike", "tighten", "soften", "strengthen", "weaken", "narrow", "broaden"]);
var INTENT_OBJECTY_EDIT = /* @__PURE__ */ new Set(["change", "edit", "modify", "cap", "update", "adjust", "add", "insert", "remove", "delete", "make", "limit", "extend", "shorten"]);
var INTENT_LEGAL_OBJECT = /\b(clause|section|provision|paragraph|language|term|wording|indemn|liabilit|warrant|termination|confidential|non-?compete|non-?solicit|governing law|jurisdiction|carve-?out|cap|renewal|assignment|arbitration|indemnity)\b/i;
var INTENT_NAV_CUE = /^\s*(take me to|go to|jump to|scroll to|find the|show me the|where is the|where is|locate)\b\s*/i;
var INTENT_CLEAN_CUE = /\b(clean copy|clean version|send-?ready copy|finali[sz]e (?:the )?(?:document|contract|draft)|accept everything and (?:remove|strip|delete) (?:the )?comments)\b/i;
var INTENT_ACCEPT_CUE = /\baccept (?:all|every|the) (?:tracked )?(?:changes|edits|revisions|redlines)\b/i;
var INTENT_COMMENT_CUE = /^\s*(?:comment on|add a (?:note|comment) (?:to|on)|leave a (?:note|comment) (?:on|about)|flag(?: the)?)\s+/i;
var ZH_CLEAN_CUE = /(?:生成|导出|给我|要|制作|做一份|来一份).{0,8}(?:清洁副本|清洁版|清洁稿|无修订版|定稿版|干净版)|(?:清洁副本|清洁版|清洁稿|无修订版)(?:导出|下载)?/;
var ZH_ACCEPT_CUE = /(?:接受|同意|通过)(?:所有|全部|这些|全部这些)?(?:的)?(?:修订|修改|改动|变更|红线)/;
var ZH_COMMENT_CUE = /^\s*(?:请)?(?:给|在|对|把)?\s*(.{1,40}?)\s*(?:加|写|添加|留|打)(?:一条|一个|个)?(?:批注|评论|注释)[：:，,]?\s*(.*)$/;
var ZH_NAV_CUE = /^\s*(?:请)?(?:定位|跳转到?|转到|找到|查找|搜索|查看|显示)\s*(.+?)\s*[？?。]?\s*$/;
var ZH_EDIT_CUE = /^\s*(?:请)?(?:修改|改写|改成|改为|替换|删除|删掉|去掉|删去|插入|增加|添加|补上|调整|润色|精简|缩短|扩写)/;
var ZH_EDIT_BA = /(?:把|将).{1,60}?(?:改成|改为|替换为|换成|修改为|调整为|调成|变更为|删除|删掉|去掉|删去)/;
var INTENT_VAGUE_TARGET = /^(?:任何|所有|全部|一些)?\s*(?:问题|风险|毛病|隐患|漏洞|疑点|事项|issues?|problems?|risks?|concerns?|anything|everything)(?:吗|呢)?[？?。]?$/i;
function classifyIntent(text2) {
  const t = String(text2 == null ? "" : text2).trim();
  if (!t) return { action: "ask" };
  const lower = t.toLowerCase();
  if (INTENT_CLEAN_CUE.test(lower) || ZH_CLEAN_CUE.test(t)) return { action: "cleanCopy" };
  if (INTENT_ACCEPT_CUE.test(lower) || ZH_ACCEPT_CUE.test(t)) return { action: "accept" };
  const cm = t.match(INTENT_COMMENT_CUE);
  if (cm) {
    const rest = t.slice(cm[0].length).trim();
    const colon = rest.indexOf(":");
    let target = colon >= 0 ? rest.slice(0, colon) : rest;
    const note = colon >= 0 ? rest.slice(colon + 1).trim() : "";
    target = target.replace(/^(the|a|an)\s+/i, "").replace(/\s+(clause|section|provision|paragraph)\b/i, "").replace(/[?.!]+\s*$/, "").trim();
    const vague = /^(any|all)?\s*(issues?|problems?|risks?|concerns?|red flags?|anything|everything)$/i;
    if (target.length >= 3 && !vague.test(target)) return { action: "comment", target, note: note || "Flagged for review." };
  }
  const zcm = t.match(ZH_COMMENT_CUE);
  if (zcm) {
    const target = zcm[1].replace(/^(的|第)/, "").replace(/\s+$/, "").trim();
    const note = (zcm[2] || "").trim();
    if (target.length >= 2 && !INTENT_VAGUE_TARGET.test(target) && !/^(所有|全部|任何|一切)/.test(target)) {
      return { action: "comment", target, note: note || "\u6807\u8BB0\u5F85\u590D\u6838\u3002" };
    }
  }
  const nav = t.match(INTENT_NAV_CUE);
  if (nav) {
    const target = t.slice(nav[0].length).replace(/^(the|a|an)\s+/i, "").replace(/\s+(clause|section|provision|paragraph)\b/i, "").replace(/[?.!]+\s*$/, "").trim();
    if (target.length >= 3) return { action: "navigate", target };
  }
  if (!ZH_EDIT_BA.test(t) && !ZH_EDIT_CUE.test(t)) {
    const znav = t.match(ZH_NAV_CUE);
    if (znav) {
      const target = znav[1].replace(/^(第[一二三四五六七八九十百千0-9]+条的?|的)/, "").replace(/[?.!。]+$/, "").trim();
      if (target.length >= 2 && !INTENT_VAGUE_TARGET.test(target)) return { action: "navigate", target };
    }
  }
  const fw = (t.trim().toLowerCase().split(/\s+/)[0] || "").replace(/[^a-z-]/g, "");
  if (INTENT_STRONG_EDIT.has(fw)) return { action: "edit" };
  if (INTENT_OBJECTY_EDIT.has(fw) && INTENT_LEGAL_OBJECT.test(lower)) return { action: "edit" };
  if (/\bredline\b/i.test(lower)) return { action: "edit" };
  if (ZH_EDIT_BA.test(t) || ZH_EDIT_CUE.test(t)) return { action: "edit" };
  return { action: "ask" };
}
function intentChips(text2) {
  const intent = classifyIntent(text2);
  if (intent.action === "edit") return [{ ...intent, label: "\u4FEE\u6539\uFF08docx_edit \u5199\u539F\u751F\u4FEE\u8BA2\uFF0C\u9700\u786E\u8BA4\uFF09", tool: "docx_edit", requiresConfirm: true }];
  if (intent.action === "navigate") return [{ ...intent, label: "\u5B9A\u4F4D\u300C" + intent.target + "\u300D\uFF08docx_read\uFF09", tool: "docx_read", requiresConfirm: false }];
  if (intent.action === "comment") return [{ ...intent, label: "\u6279\u6CE8\u300C" + intent.target + "\u300D\uFF08markup \u56DE\u590D\uFF0C\u9700\u786E\u8BA4\uFF09", tool: "markup-replies", requiresConfirm: true }];
  if (intent.action === "accept") return [{ ...intent, label: "\u63A5\u53D7\u4FEE\u8BA2\uFF08docx/decide\uFF0C\u9700\u786E\u8BA4\uFF09", tool: "docx/decide", requiresConfirm: true }];
  if (intent.action === "cleanCopy") return [{ ...intent, label: "\u751F\u6210\u6E05\u6D01\u526F\u672C\uFF08/review/revisions \u5BFC\u51FA\uFF0C\u9700\u786E\u8BA4\uFF09", tool: "review/revisions", requiresConfirm: true }];
  return [{ ...intent, label: "\u76F4\u63A5\u63D0\u95EE\uFF08\u4FDD\u6301 ask\uFF0C\u4E0D\u81EA\u52A8\u6267\u884C\uFF09", tool: "ask", requiresConfirm: false }];
}
var INTENT_ACTION_TOOLS = { navigate: "docx_read", edit: "docx_edit", comment: "markup-replies", accept: "docx/decide", cleanCopy: "review/revisions", ask: "ask" };
function intentChipRequest(chip, context = {}) {
  const doc = context.documentId ? "\u6587\u4E66 " + context.documentId + "@r" + context.revision : "\u5F53\u524D\u6587\u4E66";
  const raw = String(context.text == null ? "" : context.text).trim();
  if (chip.action === "navigate") return "\u3010\u610F\u56FE\xB7\u5B9A\u4F4D\u3011" + doc + "\uFF1A\u8BF7\u7528 docx_read \u8BFB\u53D6\u5E76\u6309\u539F\u6587\u5B9A\u4F4D\u300C" + chip.target + "\u300D\uFF1B\u53EA\u5B9A\u4F4D\uFF0C\u4E0D\u6539\u6B63\u6587\u3002";
  if (chip.action === "edit") return "\u3010\u610F\u56FE\xB7\u4FEE\u6539\xB7\u7528\u6237\u5DF2\u786E\u8BA4\u3011" + doc + "\uFF1A\u8BF7\u5148\u7528 docx_read \u6838\u5BF9\u5F53\u524D\u7248\u672C\uFF0C\u518D\u7528 docx_edit \u5199\u5165\u539F\u751F Word \u4FEE\u8BA2\uFF1B\u4E0D\u6539\u5176\u4ED6\u5185\u5BB9\u3002\u7528\u6237\u8981\u6C42\uFF1A" + raw;
  if (chip.action === "comment") return "\u3010\u610F\u56FE\xB7\u6279\u6CE8\xB7\u7528\u6237\u5DF2\u786E\u8BA4\u3011" + doc + "\uFF1A\u8BF7\u7528 markup \u56DE\u590D/\u6279\u6CE8\u901A\u9053\u5728\u300C" + chip.target + "\u300D\u843D\u6279\u6CE8\uFF1A" + (chip.note || "\u6807\u8BB0\u5F85\u590D\u6838\u3002") + "\uFF1B\u4E0D\u6539\u6B63\u6587\u3002";
  if (chip.action === "accept") return "\u3010\u610F\u56FE\xB7\u63A5\u53D7\u4FEE\u8BA2\xB7\u7528\u6237\u5DF2\u786E\u8BA4\u3011" + doc + "\uFF1A\u6309\u9010\u9879/\u660E\u786E\u6279\u6B21\u786E\u8BA4\u63A5\u53D7\u5168\u90E8\u4FEE\u8BA2\uFF08\u7ECF /docx/decide\uFF09\u3002";
  if (chip.action === "cleanCopy") return "\u3010\u610F\u56FE\xB7\u6E05\u6D01\u526F\u672C\xB7\u7528\u6237\u5DF2\u786E\u8BA4\u3011" + doc + "\uFF1A\u7ECF /review/revisions \u5BFC\u51FA\u65E0\u672A\u51B3\u4FEE\u8BA2/\u6279\u6CE8\u7684\u6E05\u6D01\u526F\u672C\uFF08\u4E0D\u6539\u539F\u4EF6\uFF09\u3002";
  return null;
}
function DocAiPanel({ api: api2, current, onAskAgent, onLocateSection, defaultModel, selectionLive }) {
  const [thread, setThread] = useState7(null);
  const [sections, setSections] = useState7([]);
  const [question, setQuestion] = useState7("");
  const [status2, setStatus] = useState7("idle");
  const [busy, setBusy] = useState7(false);
  const [notice, setNotice] = useState7("");
  const [error, setError] = useState7("");
  const [turnId, setTurnId] = useState7("");
  const [modelId, setModelId] = useState7(defaultModel || "");
  const [matrix, setMatrix] = useState7({ type: "extraction", result: null, draft: null, error: "", busy: false });
  const [attachedFreeze, setAttachedFreeze] = useState7(null);
  const [sideMode, setSideMode] = useState7("read_only");
  const [runProjection, setRunProjection] = useState7(null);
  const attachedFreezeRef = useRef6(null);
  const revisionRunRef = useRef6(null);
  const toolOwnerRef = useRef6(null);
  const docId = current ? current.id : "";
  const revision = current ? current.revision : void 0;
  const activeTurnId = turnId || ((thread && thread.turns || []).find((row) => row.status === "running" || row.status === "queued") || {}).id || "";
  const refreshThread = async (create2) => {
    if (!docId) return;
    const result = create2 ? await api2("docx/chat/thread", { documentId: docId }) : await api2("docx/chat/state?documentId=" + encodeURIComponent(docId));
    if (result && result.ok !== false) {
      setThread(result);
      setStatus(result.status || "idle");
    } else if (result && result.ok === false) setError(result.error || "\u8BFB\u53D6\u5BF9\u8BDD\u5931\u8D25");
  };
  const refreshSections = async () => {
    if (!docId) return;
    try {
      const result = await api2("docx/sections?documentId=" + encodeURIComponent(docId));
      setSections(result.sections || []);
    } catch (failure) {
      setSections([]);
    }
  };
  useEffect6(() => {
    setThread(null);
    setSections([]);
    setNotice("");
    setError("");
    setTurnId("");
    setMatrix((state2) => ({ ...state2, result: null, draft: null, error: "" }));
    setAttachedFreeze(null);
    attachedFreezeRef.current = null;
    setRunProjection(null);
    if (revisionRunRef.current) {
      try {
        revisionRunRef.current.dispose();
      } catch {
      }
      revisionRunRef.current = null;
    }
    if (docId) {
      refreshThread(true).catch((failure) => setError(failure.message || String(failure)));
      refreshSections();
    }
    return () => {
      const frozen = attachedFreezeRef.current;
      attachedFreezeRef.current = null;
      if (frozen && frozen.frozenRefId) api2("docx/side/cancel", { documentId: docId, frozenRefId: frozen.frozenRefId }).catch(() => {
      });
      if (revisionRunRef.current) {
        try {
          revisionRunRef.current.dispose();
        } catch {
        }
        revisionRunRef.current = null;
      }
    };
  }, [docId]);
  useEffect6(() => {
    if (!docId || status2 !== "running") return void 0;
    const timer = setInterval(() => {
      refreshThread(false).catch(() => {
      });
    }, 500);
    return () => clearInterval(timer);
  }, [docId, status2]);
  useEffect6(() => {
    const threadId = thread && thread.threadId;
    if (!docId || !threadId || !activeTurnId) return void 0;
    if (status2 !== "running" && status2 !== "queued" && status2 !== "running" && !turnId) return void 0;
    if (revisionRunRef.current) {
      try {
        revisionRunRef.current.dispose();
      } catch {
      }
      revisionRunRef.current = null;
    }
    if (!toolOwnerRef.current) toolOwnerRef.current = createClientToolCallOwner({
      execute: async ({ callId }) => ({ callId, acknowledged: true })
    });
    const requestJson = async (path, method) => {
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path, method, void 0);
      const value = JSON.parse(response.body);
      if (!response.ok || value.ok === false) throw new Error(value.error || value.message || "\u8FD0\u884C\u6D41\u4E8B\u4EF6\u56DE\u653E\u5931\u8D25");
      return value;
    };
    const transport = createRevisionRunTransport({ requestJson, pollMs: 500 });
    const run2 = createRevisionRun({
      threadId,
      turnId: activeTurnId,
      fromSeq: 1,
      documentId: docId,
      transport,
      clientToolCallOwner: toolOwnerRef.current,
      onFrame: () => {
        const state2 = run2.getState();
        setRunProjection({ status: state2.status, nextFromSeq: state2.nextFromSeq, terminal: state2.terminal });
      },
      onTerminal: (terminal) => {
        setRunProjection({ status: terminal.status, nextFromSeq: run2.getCursor(), terminal });
        if (terminal.status === "cancelled") setStatus("aborted");
        else if (terminal.status === "completed") setStatus("completed");
        else setStatus(terminal.status === "failed" ? "failed" : "error");
        refreshThread(false).catch(() => {
        });
        run2.detach();
      },
      onError: (failure) => {
        if (failure && failure.message) setError(failure.message);
      }
    });
    revisionRunRef.current = run2;
    run2.attach();
    return () => {
      try {
        run2.dispose();
      } catch {
      }
      if (revisionRunRef.current === run2) revisionRunRef.current = null;
    };
  }, [docId, thread && thread.threadId, activeTurnId, turnId]);
  const run = async (work) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const message = await work();
      if (message) setNotice(message);
    } catch (failure) {
      setError(failure.message || String(failure));
    } finally {
      setBusy(false);
    }
  };
  const sendToSidebar = () => run(async () => {
    if (!docId || !current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!selectionLive || !selectionLive.text) throw new Error("\u5148\u5728\u6B63\u6587\u4E2D\u9009\u4E2D\u8981\u9001\u5165\u4FA7\u680F\u7684\u6750\u6599");
    if (selectionLive.documentId && selectionLive.documentId !== docId) throw new Error("\u9009\u533A\u4E0D\u5C5E\u4E8E\u5F53\u524D\u6587\u4E66\uFF0C\u62D2\u7EDD\u9001\u5165");
    if (selectionLive.revision != null && selectionLive.revision !== revision) throw new Error("\u9009\u533A\u7248\u672C\u5DF2\u8FC7\u671F\uFF0C\u62D2\u7EDD\u9001\u5165");
    const read = await api2("docx/read?documentId=" + encodeURIComponent(docId));
    const full = String(read.text ?? "");
    const target = String(selectionLive.text);
    const first = full.indexOf(target);
    if (first < 0) throw new Error("\u5F53\u524D\u7248\u672C\u6B63\u6587\u672A\u627E\u5230\u8BE5\u9009\u533A\u6587\u5B57\uFF0C\u62D2\u7EDD\u9001\u5165");
    if (full.indexOf(target, first + 1) >= 0) throw new Error("\u9009\u533A\u6587\u5B57\u5728\u5F53\u524D\u7248\u672C\u51FA\u73B0\u591A\u5904\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF0C\u62D2\u7EDD\u9001\u5165");
    const start = Array.from(full.slice(0, first)).length;
    const end = start + Array.from(target).length;
    const anchorSeed = String(selectionLive.anchor || "");
    let anchorHash = 5381;
    for (let i = 0; i < anchorSeed.length; i++) anchorHash = (anchorHash * 33 ^ anchorSeed.charCodeAt(i)) >>> 0;
    const anchorId = "sel_" + revision + "_" + anchorHash.toString(16) + "_" + start + "_" + end;
    const envelope = buildEnvelope({
      documentId: docId,
      revision,
      intent: "\u5206\u6790\u6240\u9009\u6750\u6599",
      selection: { anchorId, start, end, text: target, documentId: docId, revision }
    });
    validateEnvelope(envelope, { expectedDocumentId: docId, currentRevision: revision });
    const previous = attachedFreezeRef.current;
    if (previous && previous.frozenRefId) api2("docx/side/cancel", { documentId: docId, frozenRefId: previous.frozenRefId }).catch(() => {
    });
    const result = await api2("docx/side/prepare", { documentId: docId, baseRevision: revision, intent: "\u5206\u6790\u6240\u9009\u6750\u6599", selection: { anchorId, start, end, text: target } });
    if (result.ok === false) throw new Error(result.error || "\u5C01\u5957\u9001\u5165\u5931\u8D25");
    const attached = { frozenRefId: result.frozenRefId, envelope: result.envelope || envelope, start, end, anchorId, revision };
    attachedFreezeRef.current = attached;
    setAttachedFreeze(attached);
    return "\u5DF2\u9001\u5165\u5F53\u524D\u4FA7\u680F\uFF08\u5355\u6B21\u5C01\u5957\uFF1A\u9009\u533A " + start + "\u2013" + end + "\uFF0C\u5207\u6587\u4E66/\u53D6\u6D88\u5373\u4E22\u5F03\uFF09";
  });
  const discardAttached = () => run(async () => {
    const previous = attachedFreezeRef.current;
    attachedFreezeRef.current = null;
    setAttachedFreeze(null);
    if (previous && previous.frozenRefId) await api2("docx/side/cancel", { documentId: docId, frozenRefId: previous.frozenRefId });
    return "\u5DF2\u64A4\u9500\u9644\u9001\u5E76\u4E22\u5F03\u672C\u6B21\u5C01\u5957";
  });
  const ask = () => run(async () => {
    if (!docId) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!question.trim()) throw new Error("\u8BF7\u8F93\u5165\u95EE\u9898");
    const attached = attachedFreezeRef.current;
    if (attached) {
      const result2 = await api2("docx/side/ask", {
        documentId: docId,
        baseRevision: revision,
        frozenRefId: attached.frozenRefId,
        question: question.trim(),
        mode: sideMode === "edit" ? "edit" : "read_only"
      });
      if (result2.ok === false) throw new Error(result2.error || "\u63D0\u95EE\u672A\u5F00\u59CB");
      attachedFreezeRef.current = null;
      setAttachedFreeze(null);
      setTurnId(result2.turnId || "");
      setStatus("running");
      await refreshThread(false);
      return "\u5DF2\u53D1\u9001\u5230\u5F53\u524D\u4FA7\u680F\uFF08\u53EA\u6240\u9009\u6750\u6599\uFF1B" + (sideMode === "edit" ? "\u5B9A\u70B9\u6539\u7A3F\u4EC5\u5F53\u524D\u6587\u4E66 docx_read/docx_edit" : "\u53EA\u8BFB\u5206\u6790\u65E0\u5DE5\u5177\u65E0\u8BB0\u5FC6") + "\uFF09\uFF1B\u539F\u63D0\u95EE\u4FDD\u7559";
    }
    const result = await api2("docx/chat/ask", { documentId: docId, revision, question: question.trim(), ...modelId.trim() ? { model: modelId.trim() } : {} });
    if (result.ok === false) throw new Error(result.error || "\u63D0\u95EE\u672A\u5F00\u59CB");
    setTurnId(result.turnId || "");
    setStatus("running");
    await refreshThread(false);
    return "\u5DF2\u53D1\u9001\u5230\u672C\u6587\u4E66\u4E13\u5C5E\u4F1A\u8BDD\uFF08\u539F\u6587\u4EC5\u672C\u8F6E\u5FEB\u7167\uFF1B\u65E0\u5DE5\u5177/\u641C\u7D22/\u8BB0\u5FC6\uFF09\uFF1B\u539F\u63D0\u95EE\u4FDD\u7559";
  });
  const cancel = () => run(async () => {
    if (!activeTurnId) throw new Error("\u6CA1\u6709\u53EF\u53D6\u6D88\u7684\u8FDB\u884C\u4E2D\u56DE\u5408");
    const result = await api2("docx/chat/cancel", { documentId: docId, turnId: activeTurnId });
    if (result.ok === false) throw new Error(result.error || "\u53D6\u6D88\u5931\u8D25");
    const frozen = attachedFreezeRef.current;
    attachedFreezeRef.current = null;
    setAttachedFreeze(null);
    if (frozen && frozen.frozenRefId) api2("docx/side/cancel", { documentId: docId, frozenRefId: frozen.frozenRefId }).catch(() => {
    });
    setStatus("aborted");
    await refreshThread(false);
    return "\u5DF2\u53D6\u6D88\u8BE5\u56DE\u5408\uFF08\u539F\u4EF6\u4E0E\u539F\u63D0\u95EE\u4FDD\u7559\uFF09";
  });
  const clear = () => run(async () => {
    const result = await api2("docx/chat/clear", { documentId: docId });
    if (result.ok === false) throw new Error(result.error || "\u6E05\u7A7A\u5931\u8D25");
    await refreshThread(false);
    await refreshSections();
    return "\u5DF2\u6E05\u7A7A\u672C\u6587\u4E66\u5BF9\u8BDD\uFF08\u6B63\u6587\u7248\u672C\u4E0E\u5206\u6BB5\u6295\u5F71\u672A\u6539\u52A8\uFF09";
  });
  const runMatrix = (type) => run(async () => {
    if (!docId) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    setMatrix((state2) => ({ ...state2, busy: true, type, error: "" }));
    try {
      const result = await api2("matrix/run", { type, documentId: docId, revision, model: modelId.trim() || "auto" });
      setMatrix((state2) => ({
        ...state2,
        busy: false,
        type,
        result,
        draft: result.ok ? result : result.previousDraft || state2.draft,
        error: result.ok ? "" : result.error || "\u8FD0\u884C\u5931\u8D25"
      }));
      if (result.ok === false) return null;
      return "\u5DF2\u751F\u6210\u5019\u9009\u7ED3\u679C\uFF08\u672A\u81EA\u52A8\u8986\u76D6\u539F\u4EF6\uFF09\uFF1A" + type;
    } catch (failure) {
      setMatrix((state2) => ({ ...state2, busy: false, error: failure.message || String(failure) }));
      return null;
    }
  });
  const confirmMatrix = (index) => run(async () => {
    const type = matrix.result && matrix.result.type || matrix.type;
    const result = await api2("matrix/confirm", { type, documentId: docId, expectedRevision: revision, ...index !== void 0 ? { index } : {} });
    if (result.ok === false) throw new Error(result.error || "\u786E\u8BA4\u5931\u8D25");
    await refreshSections();
    return "\u5DF2\u786E\u8BA4\u5E94\u7528\uFF1A" + (result.action || "applied") + " \xB7 \u65B0\u7248\u672C r" + result.revision;
  });
  const turns = thread && thread.turns || [];
  const changes = thread && thread.changes || [];
  const matrixResult = matrix.result && matrix.result.ok ? matrix.result.result : matrix.draft && matrix.draft.result;
  const locators = matrix.result && matrix.result.locators || matrix.draft && matrix.draft.locators || [];
  return h7(
    "section",
    { className: "jd-stage", "data-doc-ai-panel": true, "aria-label": "\u6587\u4E66 AI \u4F1A\u8BDD\u4E0E\u52A8\u4F5C" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6587\u4E66 AI \u4F1A\u8BDD\u4E0E\u52A8\u4F5C"),
      h7("p", { className: "jd-muted" }, "\u6BCF\u4EFD\u6587\u4E66\u72EC\u7ACB\u6301\u4E45\u5BF9\u8BDD\uFF08\u5207\u6362/\u91CD\u542F\u4FDD\u7559\u95EE\u7B54\u3001\u53EF\u89C1\u63A8\u7406\u6458\u8981\u3001\u4FEE\u8BA2\u7406\u7531\u4E0E\u4EBA\u5DE5\u51B3\u8BAE\uFF09\uFF1B\u539F\u6587\u53EA\u4F5C\u672C\u8F6E\u5F85\u5206\u6790\u6750\u6599\uFF0C\u65E0\u5DE5\u5177/\u641C\u7D22/\u8BB0\u5FC6\u3002")
    ),
    !current && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u3002"),
    current && h7(
      "div",
      null,
      h7("p", { className: "jd-muted", "data-doc-chat-status": status2 }, "\u4F1A\u8BDD\u72B6\u6001\uFF1A" + status2 + " \xB7 \u7ED1\u5B9A\u7248\u672C r" + (thread && thread.boundRevision != null ? thread.boundRevision : revision)),
      runProjection && h7(
        "p",
        { className: "jd-muted", "data-doc-chat-run-state": runProjection.status },
        "\u8FD0\u884C\u6D41\u6295\u5F71\uFF1A" + runProjection.status + " \xB7 \u4E0B\u4E00\u6E38\u6807 from=" + (runProjection.nextFromSeq || 1) + (runProjection.terminal ? " \xB7 \u7EC8\u6001 " + runProjection.terminal.status : "")
      ),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { type: "text", value: modelId, placeholder: "\u6A21\u578B ID\uFF08\u53EF\u9009\uFF09", "aria-label": "\u6587\u4E66\u5BF9\u8BDD\u6A21\u578B", onChange: (event) => setModelId(event.target.value), style: { width: 180 } }),
        h7("button", { type: "button", disabled: busy, onClick: () => run(() => refreshThread(false)) }, "\u5237\u65B0\u5BF9\u8BDD"),
        h7("button", { type: "button", disabled: busy, "data-doc-chat-clear": true, onClick: clear }, "\u6E05\u7A7A\u672C\u6587\u4E66\u5BF9\u8BDD")
      ),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || !current || !selectionLive || !selectionLive.text, "data-doc-send-sidebar": true, onClick: sendToSidebar }, "\u9001\u5F53\u524D\u4FA7\u680F"),
        attachedFreeze && h7("span", { className: "jd-muted", "data-doc-freeze-attached": String(attachedFreeze.revision) + ":" + attachedFreeze.start + "-" + attachedFreeze.end }, "\u5DF2\u9644\u9009\u533A r" + attachedFreeze.revision + " \xB7 " + attachedFreeze.start + "\u2013" + attachedFreeze.end + "\uFF08\u5355\u6B21\uFF09"),
        attachedFreeze && h7("button", { type: "button", disabled: busy, "data-doc-freeze-discard": true, onClick: discardAttached }, "\u64A4\u9500\u9644\u9001"),
        h7("label", null, h7("input", { type: "checkbox", checked: sideMode === "edit", "data-doc-side-mode": true, onChange: (event) => setSideMode(event.target.checked ? "edit" : "read_only") }), " \u5B9A\u70B9\u6539\u7A3F\uFF08\u4EC5\u5F53\u524D\u6587\u4E66 docx_read/docx_edit\uFF09")
      ),
      h7("textarea", { rows: 2, value: question, "aria-label": "\u5411\u672C\u6587\u4E66\u63D0\u95EE", "data-doc-chat-question": true, placeholder: "\u5C31\u8FD9\u4EFD\u6587\u4E66\u63D0\u95EE\uFF08\u4E0D\u4F1A\u81EA\u52A8\u4FEE\u6539\u6B63\u6587\uFF09", style: { width: "100%", font: "inherit" }, onChange: (event) => setQuestion(event.target.value) }),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || !question.trim(), "data-doc-chat-ask": true, onClick: ask }, "\u63D0\u95EE"),
        activeTurnId && h7("button", { type: "button", disabled: busy, "data-doc-chat-cancel": true, onClick: cancel }, "\u53D6\u6D88\u8FDB\u884C\u4E2D\u56DE\u5408")
      ),
      notice && h7("p", { className: "jd-notice", role: "status" }, notice),
      error && h7("p", { className: "jd-error", role: "alert" }, error),
      h7(
        "div",
        { "data-doc-chat-turns": true },
        !turns.length && h7("p", { className: "jd-muted" }, "\u5C1A\u65E0\u672C\u6587\u4E66\u5BF9\u8BDD\uFF08\u666E\u901A web \u804A\u5929\u4E0D\u6DF7\u5217\uFF09\u3002"),
        turns.map((turn) => h7(
          "article",
          { className: "jd-change", key: turn.id, "data-doc-chat-turn": turn.id, "data-turn-status": turn.status },
          h7("div", { className: "jd-change-meta" }, h7("strong", null, "\u56DE\u5408 " + turn.id), h7("span", null, turn.status + (turn.document && turn.document.revision ? " \xB7 \u5FEB\u7167 r" + turn.document.revision : ""))),
          (turn.items || []).map((item) => h7(
            "p",
            { key: item.id, "data-chat-item-kind": item.kind, className: item.kind === "assistant_reasoning" ? "jd-muted" : "" },
            ({ user_message: "\u95EE\uFF1A", assistant_text: "\u7B54\uFF1A", assistant_reasoning: "\u63A8\u7406\u6458\u8981\uFF08\u53EF\u89C1\uFF09\uFF1A", error: "\u9519\u8BEF\uFF1A" }[item.kind] || item.kind + "\uFF1A") + (item.text || item.message || item.displayText || "")
          ))
        ))
      ),
      h7(
        "div",
        { "data-doc-chat-changes": true },
        h7("h2", null, "\u4FEE\u8BA2\u7406\u7531\u4E0E\u4EBA\u5DE5\u51B3\u8BAE ", h7("span", null, changes.length)),
        !changes.length && h7("p", { className: "jd-muted" }, "\u5C1A\u65E0\u4FEE\u8BA2\u8BB0\u5F55\u3002"),
        changes.slice(-10).map((row) => h7(
          "p",
          { className: "jd-muted", key: row.id, "data-change-status": row.status },
          "r" + row.revision + " \xB7 " + row.author + " \xB7 " + row.status + " \xB7 " + (row.reason || (row.before || "") + " \u2192 " + (row.after || "")) + (row.turnId ? " \xB7 turn " + row.turnId : "")
        ))
      ),
      h7(
        "div",
        { "data-doc-sections": true },
        h7("h2", null, "\u6587\u4E66\u5206\u6BB5\u6295\u5F71 ", h7("span", null, sections.length)),
        !sections.length && h7("p", { className: "jd-muted" }, "\u5C1A\u65E0\u5206\u6BB5\u6295\u5F71\uFF08\u539F\u4EF6\u4ECD\u662F canonical\uFF0C\u4E0D\u8F6C Markdown \u4E3B\u7A3F\uFF09\u3002"),
        sections.map((section) => h7(
          "div",
          { className: "jd-actions", key: section.seq, "data-doc-section": section.seq },
          h7("button", { type: "button", disabled: busy, "data-section-locate": section.seq, onClick: () => onLocateSection && onLocateSection(section) }, "#" + (section.seq + 1) + " " + section.title + "\uFF08r" + section.baseRevision + "\uFF09"),
          h7("button", { type: "button", disabled: busy, "data-section-ask": section.seq, onClick: () => setQuestion("\u9488\u5BF9\u5206\u6BB5\u300C" + section.title + "\u300D\uFF08r" + section.baseRevision + "\uFF09\uFF1A" + String(section.text || "").slice(0, 800) + " \u8BF7\u5C31\u8FD9\u4E00\u6BB5\u56DE\u7B54\uFF1A") }, "\u5C31\u6B64\u6BB5\u63D0\u95EE")
        ))
      ),
      h7(
        "div",
        { "data-matrix-panel": true },
        h7("h2", null, "\u6587\u6863 AI \u4E09\u7C7B\u52A8\u4F5C\uFF08\u63D0\u53D6/\u5EFA\u8BAE/\u6DA6\u8272\uFF09"),
        h7("p", { className: "jd-muted" }, "\u7ED3\u679C\u5148\u4E3A\u5019\u9009/\u8349\u7A3F\uFF1A\u63D0\u53D6\u53EA\u8BFB\uFF1B\u5EFA\u8BAE\u6309\u539F\u6587\u7CBE\u786E\u951A\u5B9A\uFF08\u91CD\u590D\u663E\u793A\u6B67\u4E49\u4E0D\u731C\uFF09\uFF1B\u6DA6\u8272\u4E0D\u81EA\u52A8\u8986\u76D6\uFF0C\u786E\u8BA4\u540E\u624D\u5199\u73B0\u7248\u672C\uFF08expected_revision CAS\uFF09\u3002"),
        h7(
          "div",
          { className: "jd-actions" },
          ["extraction", "suggestion", "refinement"].map((type) => h7(
            "button",
            { key: type, type: "button", disabled: busy || !current, "data-matrix-run": type, onClick: () => runMatrix(type) },
            { extraction: "\u63D0\u53D6\u8981\u7D20", suggestion: "\u4FEE\u6539\u5EFA\u8BAE", refinement: "\u6DA6\u8272\u8349\u7A3F" }[type]
          ))
        ),
        matrix.error && h7("p", { className: "jd-error", role: "alert", "data-matrix-error": true }, matrix.error + "\uFF08\u4FDD\u7559\u4E0A\u6B21\u6709\u6548\u7A3F\uFF09"),
        matrixResult && h7("pre", { "data-matrix-result": matrix.type, style: { whiteSpace: "pre-wrap", maxHeight: 240, overflow: "auto" } }, JSON.stringify(matrixResult, null, 2)),
        locators.length > 0 && h7("div", { "data-matrix-locators": true }, locators.map((row) => h7(
          "p",
          { key: row.index, className: "jd-muted", "data-matrix-locator-status": row.status },
          "\u5EFA\u8BAE " + (row.index + 1) + "\uFF1A" + row.status + (row.status === "ambiguous" ? "\uFF08" + row.occurrences + " \u5904\u91CD\u590D\uFF0C\u4E0D\u731C\u4F4D\u7F6E\uFF09" : "") + " \xB7 \u6E90 r" + row.sourceRevision
        ))),
        matrixResult && (matrix.type === "refinement" || matrix.type === "suggestion") && h7(
          "div",
          { className: "jd-actions" },
          matrix.type === "refinement" ? h7("button", { type: "button", disabled: busy, "data-matrix-confirm": true, onClick: () => confirmMatrix() }, "\u786E\u8BA4\u5E94\u7528\u6DA6\u8272\u8349\u7A3F\uFF08\u5347\u7248\uFF0C\u4E0D\u81EA\u52A8\u8986\u76D6\uFF09") : locators.map((row) => row.status === "located" && h7("button", { key: row.index, type: "button", disabled: busy, "data-matrix-confirm": row.index, onClick: () => confirmMatrix(row.index) }, "\u786E\u8BA4\u5E94\u7528\u5EFA\u8BAE " + (row.index + 1) + "\uFF08docx_edit \u539F\u751F\u4FEE\u8BA2\uFF09"))
        )
      ),
      onAskAgent && !thread && h7("p", { className: "jd-muted" }, "\u4FA7\u4F1A\u8BDD\u63A5\u5165\u5C31\u7EEA\uFF1A\u53EF\u7ECF\u73B0 onAskAgent \u901A\u9053\u7EE7\u7EED\u64CD\u4F5C\u3002")
    )
  );
}
function renderDeliveriesPanel({ api: api2 }) {
  const [setId, setSetId] = useState7("");
  const [template, setTemplate] = useState7("");
  const [list, setList] = useState7(null);
  const [detail, setDetail] = useState7(null);
  const [packageInfo, setPackageInfo] = useState7(null);
  const [downloads, setDownloads] = useState7(null);
  const [note, setNote] = useState7("");
  const [error, setError] = useState7("");
  const [notice, setNotice] = useState7("");
  const [busy, setBusy] = useState7(false);
  const run = (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    Promise.resolve().then(fn).catch((e) => setError(String(e.message || e))).finally(() => setBusy(false));
  };
  const refresh = (id) => run(async () => {
    const got = await api2("deliveries/list?setId=" + encodeURIComponent(setId));
    setList(got.deliveries || []);
    if (got.deliverable) setNotice("\u5F53\u524D\u53EF\u6B63\u5F0F\u51FA\u4EF6\uFF1Av" + got.deliverable.version + "\uFF08\u5DF2\u6279\u51C6\u4E14\u6765\u6E90\u672A\u53D8\u5316\uFF09");
    const target = id || got.deliverable?.deliveryId;
    if (target) setDetail(await api2("deliveries/get?id=" + encodeURIComponent(target)).then((r) => r.delivery));
  });
  const act = (id, action) => run(async () => {
    const currentRow = detail || await api2("deliveries/get?id=" + encodeURIComponent(id)).then((r) => r.delivery);
    const result = await api2("deliveries/act", { id, action, expectedRowVersion: currentRow.rowVersion, note });
    setDetail(result.delivery);
    setNotice(action + " \u5B8C\u6210\uFF1A" + result.delivery.status + "\uFF08rowVersion=" + result.delivery.rowVersion + "\uFF09");
  });
  const exportPackage = (mode) => run(async () => {
    if (!detail) throw new Error("\u5148\u9009\u62E9\u4EA4\u4ED8");
    const result = await api2(mode === "preview" ? "deliveries/preview" : "deliveries/finalize", { id: detail.id, template });
    setPackageInfo(result);
    setNotice((mode === "preview" ? "\u9884\u89C8\u5305\uFF08finalized=false\uFF0C\u672A\u786E\u8BA4\u4E0D\u5192\u540D\u6B63\u5F0F\uFF09" : "\u6B63\u5F0F\u5305\uFF08finalized=true\uFF0C\u5DF2\u6279\u51C6\u51BB\u7ED3\u5B57\u8282\uFF09") + "\uFF1A" + result.filename);
  });
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u4EA4\u4ED8\u7B7E\u53D1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u4EA4\u4ED8\u7B7E\u53D1", h7("span", null, "\u8349\u7A3F\u2192\u5F85\u590D\u6838\u2192\u5DF2\u9000\u56DE/\u6279\u51C6/\u4F5C\u5E9F")),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || !setId.trim(), onClick: () => refresh() }, "\u5237\u65B0\u96C6\u5408"),
        h7("button", { type: "button", disabled: busy || !setId.trim(), onClick: () => run(async () => {
          const created = await api2("deliveries/create", { setId: setId.trim(), template: template.trim() });
          setDetail(created.delivery);
          setList(null);
          setNotice("\u5DF2\u65B0\u5EFA\u8349\u7A3F " + created.delivery.title);
        }) }, "\u65B0\u5EFA\u4EA4\u4ED8\u8349\u7A3F")
      )
    ),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7("input", { type: "text", value: setId, placeholder: "\u4EA4\u4ED8\u96C6\u5408\uFF08deliverable_batch\uFF09", "aria-label": "\u4EA4\u4ED8\u96C6\u5408", onChange: (e) => setSetId(e.target.value) }),
      h7("input", { type: "text", value: template, placeholder: "\u51FA\u4EF6\u6A21\u677F\uFF08\u6279\u51C6\u540E\u4E0D\u53EF\u4E34\u65F6\u6362\uFF09", "aria-label": "\u51FA\u4EF6\u6A21\u677F", onChange: (e) => setTemplate(e.target.value) }),
      h7("input", { type: "text", value: note, placeholder: "\u9000\u56DE\u539F\u56E0/\u5907\u6CE8", "aria-label": "\u9000\u56DE\u539F\u56E0", onChange: (e) => setNote(e.target.value) })
    ),
    error && h7("p", { className: "jd-error", role: "alert" }, error),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    list && list.map((row) => h7(
      "div",
      { className: "jd-cr-row", key: row.id },
      h7("button", { type: "button", disabled: busy, onClick: () => refresh(row.id) }, row.title + " \xB7 v" + row.version),
      h7("span", { className: "jd-muted" }, row.status + (row.stale ? " \xB7 \u6279\u51C6\u4F9D\u636E\u5DF2\u8FC7\u65F6" : "") + (row.supersededBy ? " \xB7 \u5DF2\u88AB\u540E\u7EED\u7248\u672C\u66FF\u4EE3" : ""))
    )),
    detail && h7(
      "div",
      { className: "jd-change" },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, detail.title + "\uFF08v" + detail.version + "\uFF09"),
        h7("span", null, detail.status + " \xB7 rowVersion=" + detail.rowVersion + (detail.stale ? " \xB7 \u6587\u4E66\u5DF2\u6539\u52A8\uFF0C\u65E7\u786E\u8BA4\u4E0D\u81EA\u52A8\u6CBF\u7528" : ""))
      ),
      h7("p", { className: "jd-muted" }, "\u51C6\u5907\uFF1A" + (detail.preparedBy || "\u2014") + " \xB7 \u590D\u6838\uFF1A" + (detail.reviewedBy || "\u2014") + " \xB7 \u786E\u8BA4\uFF1A" + (detail.approvedBy || "\u2014") + (detail.returnReason ? " \xB7 \u9000\u56DE\u539F\u56E0\uFF1A" + detail.returnReason : "")),
      h7("p", { className: "jd-muted" }, "\u51BB\u7ED3\u7248\u672C\uFF1A" + (detail.frozenVersionId || "\u2014") + " \xB7 \u6B63\u6587\u6458\u8981 " + String(detail.contentHash || "\u2014").slice(0, 16)),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, onClick: () => act(detail.id, "submit") }, "\u63D0\u4EA4\u590D\u6838"),
        h7("button", { type: "button", disabled: busy, onClick: () => act(detail.id, "return") }, "\u9000\u56DE\uFF08\u987B\u586B\u539F\u56E0\uFF09"),
        h7("button", { type: "button", disabled: busy, onClick: () => act(detail.id, "approve") }, "\u6279\u51C6"),
        h7("button", { type: "button", disabled: busy, onClick: () => act(detail.id, "void") }, "\u4F5C\u5E9F"),
        h7("button", { type: "button", disabled: busy, onClick: () => exportPackage("preview") }, "\u4E0B\u8F7D\u9884\u89C8\u5305"),
        h7("button", { type: "button", disabled: busy, onClick: () => exportPackage("final") }, "\u6B63\u5F0F\u7B7E\u53D1\u51FA\u4EF6"),
        h7("button", { type: "button", disabled: busy, onClick: () => run(async () => setDownloads(await api2("deliveries/downloads?id=" + encodeURIComponent(detail.id)).then((r) => r.downloads))) }, "\u4E0B\u8F7D\u5386\u53F2")
      ),
      packageInfo && h7("p", { className: "jd-muted" }, "\u5305 " + packageInfo.filename + " \xB7 finalized=" + packageInfo.finalized + " \xB7 sha256 " + String(packageInfo.sha256).slice(0, 16)),
      downloads && h7("div", null, downloads.map((row) => h7(
        "p",
        { className: "jd-muted", key: row.id },
        row.filename + " \xB7 " + (row.finalized ? "\u6B63\u5F0F" : "\u9884\u89C8") + (row.superseded ? " \xB7 \u5DF2\u88AB\u65B0\u6279\u51C6\u7248\u66FF\u4EE3\uFF08\u4ECD\u53EF\u4E0B\u8F7D\uFF09" : "")
      ))),
      h7(
        "details",
        null,
        h7("summary", null, "\u6D41\u8F6C\u4E8B\u4EF6\uFF08" + (detail.events || []).length + "\uFF09"),
        (detail.events || []).map((event, i) => h7(
          "p",
          { className: "jd-muted", key: i },
          event.created_at + " \xB7 " + event.action + " \xB7 " + (event.actor || "\u2014") + "\uFF1A" + event.from + "\u2192" + event.to + (event.note ? "\uFF08" + event.note + "\uFF09" : "")
        ))
      )
    )
  );
}
function deliveryPane({ api: api2, current }) {
  const [revision, setRevision] = useState7("");
  const [itemsText, setItemsText] = useState7("");
  const [sets, setSets] = useState7({ redline: true, clean: true, opinion: true });
  const [preview, setPreview] = useState7(null);
  const [delivery, setDelivery] = useState7(null);
  const [list, setList] = useState7([]);
  const [packageInfo, setPackageInfo] = useState7(null);
  const [staleBadge, setStaleBadge] = useState7(false);
  const [busy, setBusy] = useState7(false);
  const [error, setError] = useState7("");
  const [notice, setNotice] = useState7("");
  const run = (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    Promise.resolve().then(fn).catch((e) => setError(String(e.message || e))).finally(() => setBusy(false));
  };
  const parseItems = () => {
    const text2 = itemsText.trim();
    if (!text2) throw new Error("\u8BF7\u586B\u5165\u6240\u9009\u5BA1\u67E5\u6761\u76EE\uFF08JSON \u6570\u7EC4\uFF1Afind/quote\u3001replace\u3001action\u3001occurrence\u3001reason\u3001risk\uFF09");
    const parsed = JSON.parse(text2);
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("\u6240\u9009\u6761\u76EE\u987B\u4E3A\u975E\u7A7A JSON \u6570\u7EC4");
    return parsed;
  };
  const selectedSets = () => Object.entries(sets).filter(([, on]) => on).map(([kind]) => kind);
  const withSelection = () => ({
    documentId: current.id,
    revision: revision === "" ? void 0 : Number(revision),
    items: parseItems(),
    sets: selectedSets()
  });
  const collect = () => run(async () => {
    const got = await api2("deliveries/review/collect", withSelection());
    setPreview(got);
    setPackageInfo(null);
    setStaleBadge(Boolean(delivery && delivery.status !== "draft" && got.sourceHash !== delivery.sourceHash));
  });
  const freeze3 = () => run(async () => {
    const result = await api2("deliveries/review/freeze", withSelection());
    setDelivery(result.delivery);
    setStaleBadge(false);
    setPackageInfo(null);
    setNotice("\u5DF2\u51BB\u7ED3\uFF1A" + result.delivery.status + "\uFF08sourceRevision r" + result.delivery.sourceRevision + "\uFF09\uFF0C\u5148\u6821\u9A8C\u5B57\u8282\u518D\u6279\u51C6");
  });
  const verifyOrApprove = (action) => run(async () => {
    if (!delivery) throw new Error("\u5148\u51BB\u7ED3\u6210\u5957\u4EA4\u4ED8");
    const result = await api2("deliveries/review/verify", { id: delivery.id, action, items: parseItems(), sets: selectedSets() });
    setDelivery(result.delivery);
    if (result.delivery.stale) setNotice("\u5DF2\u6807\u9648\u65E7\uFF1A" + (result.delivery.staleReason || "\u6240\u9009\u8F93\u5165\u5DF2\u53D8\u5316"));
    else setNotice(action === "approve" ? "\u5DF2\u6279\u51C6\uFF08\u7ED1\u5B9A\u51BB\u7ED3\u5B57\u8282\uFF0C\u53EF\u51FA\u6B63\u5F0F\u5305\uFF09" : "\u9010\u6587\u4EF6\u5B57\u8282\u6821\u9A8C\u901A\u8FC7\uFF0C\u53EF\u6279\u51C6");
  });
  const pack = (mode) => run(async () => {
    if (!delivery) throw new Error("\u5148\u51BB\u7ED3\u6210\u5957\u4EA4\u4ED8");
    const result = await api2("deliveries/review/package", { id: delivery.id, mode });
    setPackageInfo(result);
    setNotice((mode === "final" ? "\u6B63\u5F0F\u5305" : "\u590D\u6838\u9884\u89C8\u5305") + "\uFF1A" + result.filename + "\uFF08\u5305\u5185\u9010\u6587\u4EF6 bytes \u4E0E\u51BB\u7ED3\u8BB0\u5F55\u590D\u6838\u4E00\u81F4\uFF09");
  });
  const refreshList = () => run(async () => {
    const got = await api2("deliveries/review/list?documentId=" + encodeURIComponent(current.id));
    setList(got.deliveries || []);
    const currentRow = (got.deliveries || []).find((row) => row.id === delivery?.id);
    if (currentRow) setDelivery(currentRow);
  });
  const statusBadge = (row) => row.status + (row.stale ? " \xB7 stale" : "") + (row.status === "approved" ? " \xB7 \u53EF\u51FA\u6B63\u5F0F\u5305" : "");
  const itemCard = (row, index) => h7(
    "div",
    { className: "jd-change", key: (row.id || "item") + "-" + index },
    h7(
      "div",
      { className: "jd-change-meta" },
      h7("strong", null, row.clause || row.find),
      h7("span", null, row.status + (row.range ? " \xB7 \u7B2C" + ((row.paraIndex ?? 0) + 1) + "\u6BB5 @" + row.range.join("-") : ""))
    ),
    row.replace !== void 0 && row.replace !== "" && h7("p", null, "\u2192 " + row.replace),
    row.reason && h7("small", null, row.reason)
  );
  return h7(
    "section",
    { className: "jd-stage", "data-review-delivery": "1", "aria-label": "\u6210\u5957\u5BA1\u67E5\u4EA4\u4ED8" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6210\u5957\u5BA1\u67E5\u4EA4\u4ED8", h7("span", null, "\u7EA2\u7EBF/\u6E05\u6D01/\u610F\u89C1\u4E66 \xB7 \u51BB\u7ED3\u2192\u6821\u9A8C\u2192\u6279\u51C6\u2192\u6253\u5305")),
      staleBadge && h7("span", { className: "jd-error", role: "alert" }, "stale\uFF1A\u8F93\u5165\u5DF2\u53D8\u5316\uFF0C\u65E7\u51BB\u7ED3\u4E0D\u53EF\u6279\u51C6\uFF0C\u8BF7\u91CD\u65B0\u51BB\u7ED3")
    ),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7("input", { type: "text", value: revision, placeholder: "\u7248\u672C\uFF08\u7A7A=\u5F53\u524D\uFF09", "aria-label": "\u6210\u5957\u5BFC\u51FA\u7248\u672C", onChange: (e) => setRevision(e.target.value) }),
      ["redline", "clean", "opinion"].map((kind) => h7(
        "label",
        { key: kind },
        h7("input", { type: "checkbox", checked: sets[kind], disabled: busy, onChange: (e) => setSets((state2) => ({ ...state2, [kind]: e.target.checked })) }),
        kind === "redline" ? "\u7EA2\u7EBF\u6279\u6CE8\u7248" : kind === "clean" ? "\u6E05\u6D01\u7248" : "\u610F\u89C1\u4E66"
      )),
      h7("button", { type: "button", disabled: busy || !current, onClick: () => refreshList() }, "\u5237\u65B0\u6E05\u5355")
    ),
    h7("textarea", {
      value: itemsText,
      rows: 4,
      "aria-label": "\u6240\u9009\u5BA1\u67E5\u6761\u76EE",
      style: { width: "100%", fontFamily: "monospace", fontSize: 12 },
      placeholder: '[{"find":"\u9010\u5B57\u539F\u6587","replace":"\u5EFA\u8BAE\u63AA\u8F9E","action":"apply","occurrence":2,"reason":"\u4F9D\u636E/\u540E\u679C","risk":"high"}]',
      onChange: (e) => setItemsText(e.target.value)
    }),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy || !current, onClick: collect }, "\u9010\u9879\u9884\u68C0"),
      h7("button", { type: "button", disabled: busy || !current, onClick: freeze3 }, busy ? "\u5BFC\u51FA\u51BB\u7ED3\u4E2D\u2026" : "\u51BB\u7ED3\u5E76\u6821\u9A8C"),
      h7("button", { type: "button", disabled: busy || !delivery, onClick: () => verifyOrApprove("verify") }, "\u5B57\u8282\u6821\u9A8C"),
      h7("button", { type: "button", disabled: busy || !delivery, onClick: () => verifyOrApprove("approve") }, "\u6279\u51C6\uFF08\u7ED1\u5B9A\u5B57\u8282\uFF09"),
      h7("button", { type: "button", disabled: busy || !delivery || delivery.status === "draft", onClick: () => pack("preview") }, "\u590D\u6838\u9884\u89C8\u5305"),
      h7("button", { type: "button", disabled: busy || !delivery || delivery.status !== "approved", onClick: () => pack("final") }, "\u6253\u5305\u4E0B\u8F7D\uFF08\u6B63\u5F0F\uFF09")
    ),
    error && h7("p", { className: "jd-error", role: "alert" }, error),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    preview && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u9884\u68C0 r" + preview.sourceRevision + " \xB7 " + preview.counts.applicable + "/" + preview.counts.total + " \u53EF\u843D\u75D5\uFF08\u672A\u843D\u7A3F\u9879\u7EDD\u4E0D\u5199\u5DF2\u6539\uFF09"),
      preview.items.map(itemCard)
    ),
    delivery && h7(
      "div",
      { className: "jd-change" },
      h7("div", { className: "jd-change-meta" }, h7("strong", null, "\u4EA4\u4ED8 " + String(delivery.id).slice(0, 22) + "\u2026"), h7("span", null, statusBadge(delivery))),
      h7("p", { className: "jd-muted" }, "\u51BB\u7ED3 " + (delivery.frozenAt || "\u2014") + " \xB7 sourceHash " + String(delivery.sourceHash).slice(0, 16) + (delivery.stripped && delivery.stripped.length ? " \xB7 \u5DF2\u5265\u79BB\u5185\u90E8\u90E8\u4EF6 " + delivery.stripped.length + " \u4E2A" : "")),
      (delivery.items || []).map(itemCard),
      (delivery.files || []).map((row) => h7(
        "p",
        { className: "jd-muted", key: row.filename },
        row.filename + " \xB7 " + row.size + "B \xB7 sha256 " + String(row.sha256).slice(0, 12)
      ))
    ),
    packageInfo && h7("p", { className: "jd-muted" }, "\u5305 " + packageInfo.filename + " \xB7 finalized=" + packageInfo.finalized + " \xB7 sha256 " + String(packageInfo.sha256).slice(0, 16) + (packageInfo.stale ? " \xB7 \u6279\u51C6\u540E\u6750\u6599\u5DF2\u53D8\u5316\uFF08\u5305\u4ECD\u4E3A\u6279\u51C6\u65F6\u51BB\u7ED3\u5B57\u8282\uFF09" : "")),
    list.length > 0 && h7(
      "details",
      null,
      h7("summary", null, "\u5386\u53F2\u4EA4\u4ED8\uFF08" + list.length + "\uFF09"),
      list.map((row) => h7("p", { className: "jd-muted", key: row.id }, String(row.id).slice(0, 24) + "\u2026 \xB7 r" + row.sourceRevision + " \xB7 " + statusBadge(row)))
    )
  );
}
function renderSummaryPanel({ api: api2, current }) {
  const [draft, setDraft] = useState7("");
  const [context, setContext] = useState7("");
  const [data, setData] = useState7(null);
  const [error, setError] = useState7("");
  const [notice, setNotice] = useState7("");
  const [busy, setBusy] = useState7(false);
  const run = (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    Promise.resolve().then(fn).catch((e) => setError(String(e.message || e))).finally(() => setBusy(false));
  };
  const refresh = () => run(async () => {
    if (!current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    setData(await api2("documents/summaries?documentId=" + encodeURIComponent(current.id)));
  });
  const act = (path, body) => run(async () => {
    const latestRev = data?.latest?.revision ?? 0;
    const result = await api2("documents/summaries/" + path, { ...body, expectedSummaryRevision: latestRev });
    setData(result);
    setNotice(path === "save" && result.unchanged ? "\u5185\u5BB9\u65E0\u53D8\u5316\uFF0C\u672A\u5347\u7248" : "\u5B8C\u6210\uFF1A\u6458\u8981 r" + result.summary.revision + "\uFF08" + result.summary.origin + "\uFF09" + (result.stale ? " \xB7 \u8BE5\u6458\u8981\u57FA\u4E8E\u65E7\u7248\u539F\u4EF6\uFF0C\u663E\u793A\u4E3A\u300C\u6458\u8981\u8FC7\u65F6\u300D" : ""));
  });
  useEffect6(() => {
    if (current) refresh();
  }, [current?.id]);
  const summaries = data?.summaries ?? [];
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u6587\u6863\u6458\u8981" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6587\u6863\u6458\u8981", h7("span", null, "\u5019\u9009 / \u91C7\u7EB3 / \u5386\u53F2\u6062\u590D")),
      h7("div", { className: "jd-actions" }, h7("button", { type: "button", disabled: busy || !current, onClick: refresh }, "\u5237\u65B0"))
    ),
    !current && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u4E00\u4EFD\u6587\u4E66\u3002"),
    error && h7("p", { className: "jd-error", role: "alert" }, error),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    current && h7(
      "div",
      null,
      h7(
        "div",
        { className: "jd-cr-row" },
        h7("textarea", { value: draft, rows: 3, placeholder: "AI \u5019\u9009\u6458\u8981\uFF08\u5F15\u7528\u539F\u4EF6\u9875\u6BB5\uFF1B\u65E0\u6CD5\u652F\u6491\u7684\u6CD5\u5F8B\u63A8\u65AD\u6807\u5F85\u6838\uFF1B\u4E0D\u66FF\u4EE3\u539F\u4EF6\u6216\u4E8B\u5B9E\uFF09", "aria-label": "\u5019\u9009\u6458\u8981", style: { flex: 1, minWidth: 260 }, onChange: (e) => setDraft(e.target.value) })
      ),
      h7(
        "div",
        { className: "jd-cr-row" },
        h7("input", { type: "text", value: context, placeholder: "\u6765\u6E90\u9875\u6BB5/\u5F15\u7528\u951A", "aria-label": "\u6458\u8981\u6765\u6E90\u9875\u6BB5", onChange: (e) => setContext(e.target.value) }),
        h7("button", { type: "button", disabled: busy, onClick: () => act("save", { documentId: current.id, content: draft, context, author: "\u5F8B\u5E08\u8349\u62DF" }) }, "\u5B58\u5019\u9009")
      ),
      data?.stale && h7("p", { className: "jd-error" }, "\u6700\u65B0\u6458\u8981\u57FA\u4E8E\u65E7\u7248\u539F\u4EF6\uFF08\u6458\u8981\u8FC7\u65F6\uFF09\u2014\u2014\u539F\u6587\u5DF2\u6362\u7248\uFF0C\u8BF7\u91CD\u8BFB\u540E\u66F4\u65B0\u3002"),
      summaries.length > 0 && h7("p", { className: "jd-muted" }, "\u6700\u65B0\uFF1Ar" + data.latest.revision + "\uFF08" + data.latest.origin + " \xB7 \u539F\u4EF6 r" + data.latest.sourceRevision + "\uFF09"),
      summaries.map((row) => h7(
        "article",
        { className: "jd-change", key: row.id },
        h7("div", { className: "jd-change-meta" }, h7("strong", null, "r" + row.revision + " \xB7 " + row.origin), h7("span", null, "\u57FA\u4E8E\u539F\u4EF6 r" + row.sourceRevision + " \xB7 " + (row.author || "\u2014"))),
        h7("p", null, String(row.content).slice(0, 300)),
        h7(
          "div",
          { className: "jd-actions" },
          h7("button", { type: "button", disabled: busy, onClick: () => act("adopt", { documentId: current.id, summaryId: row.id }) }, "\u91C7\u7EB3\u6B64\u5019\u9009"),
          h7("button", { type: "button", disabled: busy, onClick: () => act("restore", { documentId: current.id, summaryId: row.id }) }, "\u6062\u590D\u6B64\u7248\u672C")
        )
      ))
    )
  );
}
function renderWorkReportPanel({ api: api2 }) {
  const [caseId, setCaseId] = useState7("");
  const [from, setFrom] = useState7("");
  const [until, setUntil] = useState7("");
  const [result, setResult] = useState7(null);
  const [error, setError] = useState7("");
  const [busy, setBusy] = useState7(false);
  const run = () => {
    setBusy(true);
    setError("");
    Promise.resolve().then(async () => {
      if (!caseId.trim() || !from || !until) throw new Error("\u586B\u6848\u4EF6 ID \u4E0E\u8D77\u6B62\u65E5\u671F");
      setResult(await api2("work-reports/generate", { caseId: caseId.trim(), from, until }));
    }).catch((e) => setError(String(e.message || e))).finally(() => setBusy(false));
  };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u5DE5\u4F5C\u62A5\u544A" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5DE5\u4F5C\u62A5\u544A", h7("span", null, "\u9009\u65F6\u6BB5 \xB7 \u6309\u5B9E\u9645\u53D1\u751F\u65E5\u671F\u6392\u5E8F")),
      h7("div", { className: "jd-actions" }, h7("button", { type: "button", disabled: busy, onClick: run }, "\u751F\u6210\u62A5\u544A"))
    ),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7("input", { type: "text", value: caseId, placeholder: "\u6848\u4EF6 ID", "aria-label": "\u6848\u4EF6 ID", onChange: (e) => setCaseId(e.target.value) }),
      h7("input", { type: "date", value: from, "aria-label": "\u8D77\u59CB\u65E5\u671F", onChange: (e) => setFrom(e.target.value) }),
      h7("input", { type: "date", value: until, "aria-label": "\u622A\u6B62\u65E5\u671F", onChange: (e) => setUntil(e.target.value) })
    ),
    error && h7("p", { className: "jd-error", role: "alert" }, error),
    result && h7(
      "div",
      { className: "jd-change" },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, "\u9009\u4E2D " + result.report.selected + " / \u65F6\u6BB5\u5185 " + result.report.total + " \u6761"),
        h7("span", null, "\u4EBA\u5DE5\u4FEE\u6539 " + result.report.overrideCount + " \u6761" + (result.docx?.status === "ok" ? " \xB7 DOCX \u5DF2\u767B\u8BB0\uFF08" + result.documentId + "\uFF09" : " \xB7 " + (result.docx?.error || "")))
      ),
      h7("pre", { style: { whiteSpace: "pre-wrap", fontSize: 12 } }, result.markdown.slice(0, 2e3))
    )
  );
}
var P04W12_CATEGORIES = ["Definitions", "Cross-References", "Internal Consistency", "Parties and Entity Names", "Numbers, Dates, and Calculations", "Grammar and Typos", "Numbering", "Formatting"];
var P04W12_SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };
async function p04w12Sha256Hex(bytes) {
  if (!(globalThis.crypto && globalThis.crypto.subtle)) throw new Error("\u5F53\u524D\u73AF\u5883\u65E0 WebCrypto\uFF0C\u65E0\u6CD5\u8BA1\u7B97 bytes \u6838\u5BF9\u503C");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function TableLocateControl({ quote, row, locateText }) {
  const [state2, setState] = useState7(null);
  const locate = () => {
    try {
      if (row && Array.isArray(row.tableRows) && row.tableRows.length) {
        const located2 = locateTableQuote2({ rows: row.tableRows }, quote);
        if (located2.status !== "found") {
          setState(located2.status === "ambiguous" ? { status: "ambiguous", reason: "\u5F15\u6587\u53EF\u5BF9\u5E94\u591A\u884C\uFF0C\u4E0D\u731C\u4F4D\u7F6E" } : located2.status === "limit" ? { status: "limit", reason: "\u8D85\u51FA\u5B9A\u4F4D\u9884\u7B97\uFF08\u683C\u6570/\u5B57\u6570/\u72B6\u6001\u4E0A\u9650\uFF09" } : { status: "not_found", reason: "\u5F15\u6587\u6309\u5217\u4EA4\u9519\u4E0D\u53EF\u590D\u539F\u4E8E\u4EFB\u4F55\u4E00\u884C" });
          return;
        }
        setState({ status: "found", reason: `\u552F\u4E00\u884C\uFF1A\u6BB5\u843D ${located2.row.first}\u2013${located2.row.last}` });
        if (row.firstQuote && locateText) locateText(row.firstQuote);
        return;
      }
      const located = locateText ? locateText(quote) : { status: "limit", reason: "\u65E0\u5B9A\u4F4D\u901A\u9053" };
      setState(located && located.status === "found" ? { status: "found", reason: "\u5DF2\u5B9A\u4F4D\u5E76\u9009\u4E2D" } : located);
    } catch (error) {
      setState({ status: "limit", reason: String(error.message || error) });
    }
  };
  return h7(
    "span",
    { className: "jd-actions", "data-p04w12-locate": true },
    h7("button", { type: "button", "data-p04w12-locate-run": true, onClick: locate }, "\u5B9A\u4F4D"),
    state2 && h7(
      "small",
      { className: state2.status === "found" ? "jd-muted" : "jd-error", "data-p04w12-locate-status": state2.status },
      state2.status === "found" ? "\u5DF2\u5B9A\u4F4D\uFF1A" + (state2.reason || "") : state2.status === "ambiguous" ? "ambiguous\uFF1A" + (state2.reason || "\u591A\u5904\u547D\u4E2D\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF0C\u4E0D\u9009\u9996\u9879") : state2.status === "limit" ? "limit\uFF1A" + (state2.reason || "\u8D85\u51FA\u5B9A\u4F4D\u9884\u7B97") : "not_found\uFF1A" + (state2.reason || "\u539F\u6587\u672A\u627E\u5230")
    )
  );
}
function ProofreadPanel({ current, onAskAgent, busy, act, locateText }) {
  const [pasted, setPasted] = useState7("");
  const [report, setReport] = useState7(null);
  const [error, setError] = useState7("");
  const [notice, setNotice] = useState7("");
  const load = () => act(async () => {
    let parsed;
    try {
      parsed = JSON.parse(pasted);
    } catch {
      throw new Error("\u62A5\u544A\u4E0D\u662F\u5408\u6CD5 JSON\uFF08\u7C98\u8D34\u53D6\u8BC1\u6821\u5BF9\u8FD0\u884C\u7684 findings JSON\uFF09");
    }
    const findings = Array.isArray(parsed) ? parsed : parsed?.findings;
    if (!Array.isArray(findings) || !findings.length) throw new Error("\u62A5\u544A JSON \u9700\u4E3A\u975E\u7A7A findings \u6570\u7EC4\uFF08\u6216 {findings:[\u2026]}\uFF09");
    for (const row of findings) {
      if (!row || typeof row !== "object" || !row.category || !row.issue) throw new Error("\u6BCF\u6761\u53D1\u73B0\u81F3\u5C11\u9700\u8981 category \u4E0E issue \u5B57\u6BB5");
    }
    setError("");
    setNotice("");
    setReport({ findings, sourceRevision: current?.revision ?? null });
  });
  const adopt = (row) => act(async () => {
    if (typeof onAskAgent !== "function") throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD\uFF08docx_comments/docx_edit \u901A\u9053\u672A\u63A5\u7EBF\uFF09\uFF0C\u672A\u5199\u5165");
    if (!current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const reply = await onAskAgent({
      documentId: current.id,
      revision: current.revision,
      text: `docx_comments \u91C7\u7EB3\u53D6\u8BC1\u6821\u5BF9\u53D1\u73B0\uFF08${row.category} @ ${row.location || "\u672A\u6307\u660E\u4F4D\u7F6E"}\uFF09\uFF1A${row.issue}${row.fix ? " \u5EFA\u8BAE\u4FEE\u590D\uFF1A" + row.fix : ""}\u3002\u8BE5\u6761\u4E3A\u5F8B\u5E08\u4EBA\u5DE5\u70B9\u9009\u91C7\u7EB3\uFF1B\u8BF7\u4EE5\u6279\u6CE8/\u4FEE\u8BA2\u843D\u5230\u5BF9\u5E94\u4F4D\u7F6E\uFF0C\u5176\u4F59\u672A\u70B9\u9009\u53D1\u73B0\u4E0D\u5F97\u6539\u52A8\u6B63\u6587\u3002`
    });
    setNotice("\u5DF2\u63D0\u4EA4\u91C7\u7EB3\u610F\u56FE\uFF08" + row.category + "\uFF09\uFF1B\u5199\u5165\u4ECD\u9700\u5728\u4FEE\u8BA2\u5BA1\u9605\u9010\u6761\u63A5\u53D7/\u62D2\u7EDD\uFF0C\u672A\u91C7\u7EB3\u6761\u76EE\u4E0D\u6539\u6B63\u6587\u3002");
    return reply;
  });
  const grouped = report ? P04W12_CATEGORIES.map((category) => ({
    category,
    rows: report.findings.filter((row) => row.category === category).slice().sort((a, b) => (P04W12_SEVERITY_ORDER[a.severity] ?? 9) - (P04W12_SEVERITY_ORDER[b.severity] ?? 9))
  })) : [];
  const stale = report && current && report.sourceRevision != null && Number(current.revision) > Number(report.sourceRevision);
  return h7(
    "section",
    { className: "jd-stage", "data-p04w12-proofread": true, "aria-label": "\u53D6\u8BC1\u6821\u5BF9" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u53D6\u8BC1\u6821\u5BF9\uFF088 \u7C7B\u76EE\u5206 pass \xB7 \u56DB\u6863\u4E25\u91CD\u5EA6\uFF09"),
      h7("p", { className: "jd-muted" }, "\u7C98\u8D34\u6821\u5BF9\u8FD0\u884C\u8F93\u51FA\u7684 findings JSON\uFF1B\u62A5\u544A\u53EA\u662F\u9644\u4EF6\uFF0C\u4EBA\u5DE5\u9010\u6761\u91C7\u7EB3\u624D\u5199 tracked \u4FEE\u8BA2\u3002\u53EA\u7C98\u8D34\u6587\u672C\u8FD0\u884C\u65F6\u62A5\u544A\u4F1A\u5217\u660E\u672A\u68C0\u94FE\u63A5/\u5B57\u4F53/\u4FEE\u8BA2/\u5143\u6570\u636E\u3002")
    ),
    h7("textarea", { rows: 3, value: pasted, "aria-label": "\u6821\u5BF9\u62A5\u544A JSON", "data-p04w12-proofread-paste": true, placeholder: '{"findings":[{"severity":"critical","category":"Formatting","location":"\u7B2C2\u6BB5","issue":"mailto \u663E\u793A .com \u5B9E\u9645 .com.ph","fix":"\u6539\u6B63\u9690\u85CF\u76EE\u6807"}]}', style: { width: "100%", font: "inherit" }, onChange: (event) => setPasted(event.target.value) }),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy || !pasted.trim(), "data-p04w12-proofread-load": true, onClick: load }, "\u8F7D\u5165\u62A5\u544A"),
      current && h7("small", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66 r" + current.revision)
    ),
    error && h7("p", { className: "jd-error", role: "alert" }, error),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    stale && h7("p", { className: "jd-error", role: "status", "data-p04w12-proofread-stale": true }, "\u62A5\u544A\u51FA\u81EA r" + report.sourceRevision + "\uFF0C\u5F53\u524D\u6587\u4E66\u5DF2\u662F r" + current.revision + "\u2014\u2014\u5DF2\u8FC7\u65F6\uFF0C\u8BF7\u91CD\u8DD1\u53D6\u8BC1\u6821\u5BF9\u3002"),
    report && grouped.map((group) => group.rows.length && h7(
      "div",
      { className: "jd-change", key: group.category, "data-p04w12-pass": group.category },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, group.category + " \xB7 " + group.rows.length + " \u6761"),
        h7("span", null, "\u91CD\u70B9\uFF1A" + (group.rows.slice(0, 5).map((row) => row.issue).join("\uFF1B") || "\u65E0"))
      ),
      h7(
        "table",
        null,
        h7("thead", null, h7("tr", null, ["Severity", "Category", "Location", "Issue", "Fix"].map((title) => h7("th", { key: title }, title)))),
        h7("tbody", null, group.rows.map((row, index) => h7(
          "tr",
          { key: index, "data-p04w12-finding": index },
          h7("td", null, row.severity || "low"),
          h7("td", null, row.category),
          h7("td", null, row.location || ""),
          h7("td", null, row.issue),
          h7("td", null, row.fix || ""),
          h7(
            "td",
            null,
            h7(TableLocateControl, { quote: row.locationQuote || row.quote || row.issue, row, locateText }),
            h7("button", { type: "button", disabled: busy, "data-p04w12-adopt": index, onClick: () => adopt(row) }, "\u91C7\u7EB3")
          )
        )))
      )
    ))
  );
}
function QualityReviewPanel({ current, busy, act }) {
  const [pasted, setPasted] = useState7("");
  const [textOnly, setTextOnly] = useState7(false);
  const [result, setResult] = useState7(null);
  const [error, setError] = useState7("");
  const [notice, setNotice] = useState7("");
  const run = () => act(async () => {
    let parsed;
    try {
      parsed = JSON.parse(pasted);
    } catch {
      throw new Error("\u53D1\u73B0 JSON \u4E0D\u5408\u6CD5\uFF08\u9700 [{stage,severity,location,issue,suggestion,confidence,gaps?}]\uFF09");
    }
    const findings = Array.isArray(parsed) ? parsed : parsed?.findings;
    const stages = qualityStages2(findings ?? [], { textOnly });
    const verdict = qualityVerdict2(stages, current?.revision ?? null);
    setError("");
    setNotice("");
    setResult({ stages, verdict, confirmed: {} });
  });
  const archive = () => act(async () => {
    if (!current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!result) throw new Error("\u5148\u8DD1\u516B\u9636\u6BB5\u5BA1\u67E5");
    const lines = [
      "# \u6210\u7A3F\u8D28\u91CF\u5BA1\u67E5\uFF08\u516B\u9636\u6BB5\uFF09",
      "",
      "verdict: " + result.verdict.verdict,
      "",
      "critical/major/minor: " + result.verdict.counts.critical + "/" + result.verdict.counts.major + "/" + result.verdict.counts.minor,
      ""
    ];
    for (const stage of result.stages.stages) {
      if (!stage.findings.length) continue;
      lines.push("## " + stage.label);
      for (const finding of stage.findings) {
        lines.push("- [" + finding.severity + "] " + (finding.location || "") + " " + finding.issue + (finding.suggestion ? "\uFF08\u5EFA\u8BAE\uFF1A" + finding.suggestion + "\uFF09" : "") + " \xB7 \u7F6E\u4FE1 " + finding.confidence);
      }
    }
    const markdown = lines.join("\n");
    const saved = await api("review-reports", { documentId: current.id, revision: current.revision, kind: "quality", markdown });
    if (!saved.ok) throw new Error(saved.error || "\u5B58\u6863\u5931\u8D25");
    setNotice("\u5DF2\u5B58\u6863\u4E3A\u72EC\u7ACB\u62A5\u544A\u9644\u4EF6\uFF1A" + saved.documentId + "\uFF08\u951A\u5B9A r" + saved.sourceRevision + "\uFF09\u3002");
    return saved;
  });
  const confirmFinding = (key) => setResult((previous) => ({ ...previous, confirmed: { ...previous.confirmed, [key]: !previous.confirmed[key] } }));
  const stale = result && current && result.verdict.sourceRevision != null && Number(current.revision) > Number(result.verdict.sourceRevision);
  return h7(
    "section",
    { className: "jd-stage", "data-p04w12-quality": true, "aria-label": "\u6210\u7A3F\u8D28\u91CF\u5BA1\u67E5" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6210\u7A3F\u8D28\u91CF\u5BA1\u67E5\uFF08\u516B\u9636\u6BB5 \xB7 ready \u5224\u5B9A\uFF09"),
      h7("p", { className: "jd-muted" }, "\u5185\u90E8\u8BA1\u7B97/\u7F16\u53F7/\u5F15\u7528\u4E0E\u5916\u90E8\u73B0\u884C\u6CD5\u6E90\u5206\u5217\u8BC1\u636E\uFF1B\u672A\u6838\u6743\u5A01\u4FDD low confidence\uFF1B\u5927\u7F3A\u53E3\uFF08\u672A\u51B3\u5173\u952E\u91D1\u989D/\u7F3A\u7B7E\u7F72\u65B9/\u65E7\u6CD5\u5F15\u7528\u672A\u6838\uFF09\u4E0D\u5F97 ready\u3002")
    ),
    h7("textarea", { rows: 3, value: pasted, "aria-label": "\u8D28\u91CF\u53D1\u73B0 JSON", "data-p04w12-quality-paste": true, placeholder: '[{"stage":"internal","severity":"critical","location":"\u7B2C3\u6761","issue":"\u91D1\u989D\u524D\u540E\u77DB\u76FE","gaps":["amount_open"]}]', style: { width: "100%", font: "inherit" }, onChange: (event) => setPasted(event.target.value) }),
    h7(
      "div",
      { className: "jd-actions" },
      h7("label", null, h7("input", { type: "checkbox", checked: textOnly, "data-p04w12-quality-textonly": true, onChange: (event) => setTextOnly(event.target.checked) }), " \u4EC5\u6587\u672C\u8F93\u5165\uFF08\u672A\u68C0\u5E03\u5C40/\u4FEE\u8BA2/\u5143\u6570\u636E\uFF09"),
      h7("button", { type: "button", disabled: busy || !pasted.trim(), "data-p04w12-quality-run": true, onClick: run }, "\u8DD1\u516B\u9636\u6BB5\u5BA1\u67E5"),
      result && h7("button", { type: "button", disabled: busy || !current, "data-p04w12-quality-archive": true, onClick: archive }, "\u5B58\u6863\u4E3A\u72EC\u7ACB\u62A5\u544A\u9644\u4EF6")
    ),
    error && h7("p", { className: "jd-error", role: "alert" }, error),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    stale && h7("p", { className: "jd-error", role: "status", "data-p04w12-quality-stale": true }, "\u62A5\u544A\u51FA\u81EA r" + result.verdict.sourceRevision + "\uFF0C\u5F53\u524D\u6587\u4E66\u5DF2\u662F r" + current.revision + "\u2014\u2014\u5DF2\u8FC7\u65F6\u3002"),
    result && h7(
      "div",
      { "data-p04w12-quality-result": true },
      h7(
        "p",
        { "data-p04w12-quality-verdict": result.verdict.verdict },
        "\u5224\u5B9A\uFF1A" + result.verdict.verdict + " \xB7 critical " + result.verdict.counts.critical + " / major " + result.verdict.counts.major + " / minor " + result.verdict.counts.minor + " \xB7 sourceRevision r" + result.verdict.sourceRevision + (result.verdict.hardGaps.length ? " \xB7 \u5927\u7F3A\u53E3\uFF1A" + result.verdict.hardGaps.join("\u3001") : "") + (result.verdict.limitations.length ? " \xB7 " + result.verdict.limitations.join("\uFF1B") : "")
      ),
      result.stages.stages.map((stage) => stage.findings.length && h7(
        "div",
        { key: stage.key, "data-p04w12-stage": stage.key },
        h7("strong", null, stage.label + " \xB7 " + stage.findings.length),
        stage.findings.map((finding, index) => h7(
          "label",
          { key: index, style: { display: "block" } },
          h7("input", { type: "checkbox", checked: !!result.confirmed[stage.key + ":" + index], onChange: () => confirmFinding(stage.key + ":" + index) }),
          " [" + finding.severity + "] " + (finding.location || "") + " " + finding.issue + (finding.suggestion ? "\uFF08\u5EFA\u8BAE\uFF1A" + finding.suggestion + "\uFF09" : "") + " \xB7 \u7F6E\u4FE1 " + finding.confidence
        ))
      ))
    )
  );
}
function AdversarialPanel({ current, onAskAgent, editor, busy, act, api: api2 }) {
  const [kind, setKind] = useState7("");
  const [report, setReport] = useState7(null);
  const [error, setError] = useState7("");
  const [notice, setNotice] = useState7("");
  const [archived, setArchived] = useState7([]);
  const [audience, setAudience] = useState7("\u6000\u7591\u6CD5\u5B98");
  const refreshArchived = () => act(async () => {
    if (!current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const list = await api2("review-reports?documentId=" + encodeURIComponent(current.id));
    setArchived(list.items ?? []);
  });
  const run = (wanted) => act(async () => {
    if (typeof onAskAgent !== "function") throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD\uFF08onAskAgent \u901A\u9053\u672A\u63A5\u7EBF\uFF09");
    if (!current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    setError("");
    setNotice("");
    setReport(null);
    const bytesBefore = await editor.current.save();
    const shaBefore = await p04w12Sha256Hex(bytesBefore);
    const revisionBefore = current.revision;
    setKind(wanted);
    setNotice("\u5DF2\u63D0\u4EA4\uFF08" + (wanted === "cold-read" ? "\u6CD5\u5B98\u51B7\u8BFB" : "\u5BF9\u65B9\u5F8B\u5E08\u653B\u51FB") + " \xB7 \u56FA\u5B9A r" + revisionBefore + "\uFF09\u2026\u2026\u5B8C\u6210\u540E\u5C06\u6838\u5BF9 bytes/revision\u3002");
    const prompt2 = wanted === "cold-read" ? "\u6CD5\u5B98\u51B7\u8BFB\u8BC4\u4F30\uFF08judicial-first-impression \u65B9\u6CD5\uFF09\uFF1A\u53EA\u7ED9\u539F\u7A3F\u6587\u672C\uFF0C\u4E0D\u5F15\u5165\u5F8B\u5E08\u672A\u7ED9\u80CC\u666F\u3002\u4E03\u6BB5\u8F93\u51FA\uFF08\u770B\u4F3C\u4F55\u6848/\u56F0\u60D1\u70B9/\u5F3A\u611F/\u5F31\u611F/\u672A\u8BC1\u5047\u8BBE/\u521D\u5224\u7F6E\u4FE1/\u8BF4\u670D\u6240\u9700\uFF09\uFF0C\u4E8B\u5B9E\u7A7A\u8DF3\u4E0E\u5DF2\u6709\u5F31\u8BBA\u8BC1\u5206\u5F00\uFF1B\u300C\u5DF2\u5B58\u5728\u4F46\u8BF4\u670D\u4E0D\u8DB3\u300D\u4E0E\u300C\u7F3A\u5931\u672A\u8BC1\u5047\u8BBE\u300D\u4E0D\u5F97\u6DF7\u5199\uFF1B\u65E0\u95EE\u9898\u6BB5\u4E0D\u5F3A\u51D1\u7F3A\u9677\uFF1B\u4F4E\u4E2D\u9AD8\u4E3A\u4E3B\u89C2\u6C9F\u901A\u8BC4\u4F30\u4E0D\u663E\u793A\u80DC\u8BC9\u7387\uFF1B\u65E0\u5FC5\u8981\u6743\u5A01\u53EA\u6307\u51FA\u7F3A\u53E3\u4E0D\u7F16\u6CD5\u6761\uFF1B\u4E0D\u9884\u6D4B\u771F\u5B9E\u6CD5\u5B98\u6001\u5EA6\u3002\u88AB\u8BC4\u6587\u4E66\uFF1A" + current.title + "\uFF08id=" + current.id + "\uFF0C\u56FA\u5B9A revision=" + revisionBefore + "\uFF0C\u53D7\u4F17\uFF1A" + audience + "\uFF09\u3002" : "\u5BF9\u65B9\u5F8B\u5E08\u5355\u8F6E\u516D\u6BB5\u653B\u51FB\uFF08opposing-counsel-attack \u65B9\u6CD5\uFF09\uFF1A\u56FA\u5B9A\u88AB\u8BC4 revision=" + revisionBefore + "\uFF0C\u653B\u51FB\u65B9\u7ACB\u573A\u4E0E\u7A0B\u5E8F\u9636\u6BB5\u6309\u5F53\u524D\u6587\u4E66\uFF1B\u516D\u6BB5\uFF08\u6838\u5FC3\u7406\u8BBA/\u516C\u5E73\u91CD\u6784/\u4E3B\u653B/\u6000\u7591\u6CD5\u5B98/\u5EAD\u5BA1\u70B9/\u7F3A\u5931\u4E3B\u9898\uFF09\u6309\u6709\u5185\u5BB9\u8F93\u51FA\uFF0C\u4FDD\u539F\u6587\u4E0E\u6750\u6599 ID \u5B9A\u4F4D\uFF1B\u300C\u672A\u89C1\u8BC1\u636E\u300D\u4E0D\u5F97\u6539\u5199\u4E3A\u4E8B\u5B9E\u4E0D\u5B58\u5728\uFF1B\u65E0\u6839\u636E\u63AA\u8F9E\u6807\u4E8B\u5B9E/\u6CD5\u6E90\u672A\u6838 UNKNOWN\uFF1B\u8FD9\u662F\u5185\u90E8\u5355\u8FB9\u653B\u51FB\u5DE5\u4F5C\u7A3F\uFF0C\u4E0D\u5F53\u5E73\u8861\u8BC4\u4F30\u6216\u5BF9\u5916\u53D1\u51FA\u3002\u88AB\u8BC4\u6587\u4E66\uFF1A" + current.title + "\uFF08id=" + current.id + "\uFF09\u3002";
    const reply = await onAskAgent({ documentId: current.id, revision: revisionBefore, text: prompt2 });
    const markdown = typeof reply === "string" ? reply : String(reply?.text ?? reply?.payload?.text ?? reply?.markdown ?? (reply?.payload && typeof reply.payload === "object" ? JSON.stringify(reply.payload, null, 2) : JSON.stringify(reply, null, 2)));
    const bytesAfter = await editor.current.save();
    const shaAfter = await p04w12Sha256Hex(bytesAfter);
    const unchanged = shaBefore === shaAfter && Number(current.revision) === Number(revisionBefore);
    const archivedReport = await api2("review-reports", { documentId: current.id, revision: revisionBefore, kind: wanted, markdown });
    if (!archivedReport.ok) throw new Error(archivedReport.error || "\u62A5\u544A\u5B58\u6863\u5931\u8D25");
    setNotice("\u5B8C\u6210\uFF1ADOCX bytes " + (unchanged ? "\u672A\u53D8\uFF08\u6838\u5BF9\u4E00\u81F4 " + shaBefore.slice(0, 12) + "\u2026\uFF09" : "\u5DF2\u53D8\u5316\uFF08\u5F02\u5E38\uFF01\u524D " + shaBefore.slice(0, 8) + " \u540E " + shaAfter.slice(0, 8) + "\uFF09") + " \xB7 revision \u4FDD\u6301 r" + revisionBefore + " \xB7 \u5DF2\u5B58\u6863 " + archivedReport.documentId + "\u3002");
    setReport({ kind: wanted, markdown, shaBefore, shaAfter, unchanged, revisionBefore, documentId: archivedReport.documentId, sourceRevision: archivedReport.sourceRevision });
    const list = await api2("review-reports?documentId=" + encodeURIComponent(current.id));
    setArchived(list.items ?? []);
  });
  const reopen = (item) => act(async () => {
    const loaded = await api2("documents/get?id=" + encodeURIComponent(item.id));
    const content = loaded?.document?.content ?? loaded?.content ?? "";
    if (!String(content).trim()) throw new Error("\u62A5\u544A\u5185\u5BB9\u4E3A\u7A7A\u6216\u8BFB\u53D6\u5931\u8D25");
    setReport({ kind: item.kind, markdown: String(content), shaBefore: null, shaAfter: null, unchanged: null, revisionBefore: item.sourceRevision, documentId: item.id, sourceRevision: item.sourceRevision, reopened: true });
    setNotice("\u5DF2\u91CD\u5F00\u62A5\u544A " + item.id + "\uFF08\u88AB\u8BC4\u7248\u672C r" + item.sourceRevision + "\uFF09\u3002");
  });
  return h7(
    "section",
    { className: "jd-stage", "data-p04w12-adversarial": true, "aria-label": "\u5BF9\u6297\u8BC4\u4F30" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5BF9\u6297\u8BC4\u4F30\uFF08\u6CD5\u5B98\u51B7\u8BFB \xB7 \u5BF9\u65B9\u5F8B\u5E08\u653B\u51FB\uFF09"),
      h7("p", { className: "jd-muted" }, "\u51B7\u8BFB\u53EA\u7ED9\u539F\u7A3F\u6587\u672C\u4E0D\u52A0\u5F8B\u5E08\u672A\u7ED9\u80CC\u666F\uFF1B\u653B\u51FB\u662F\u5185\u90E8\u5355\u8FB9\u5DE5\u4F5C\u7A3F\uFF0C\u4E0D\u53D1\u5BA2\u6237/\u6CD5\u5EAD\uFF1B\u62A5\u544A\u4E3A\u72EC\u7ACB\u9644\u4EF6\uFF0C\u4E0D\u6539\u88AB\u8BC4\u6587\u4E66\u4EFB\u4F55\u5B57\u8282\u3002")
    ),
    current && h7(
      "div",
      { className: "jd-actions" },
      h7("label", null, "\u53D7\u4F17 ", h7("input", { type: "text", value: audience, onChange: (event) => setAudience(event.target.value), style: { width: 120 } })),
      h7("button", { type: "button", disabled: busy, "data-p04w12-cold-read": true, onClick: () => run("cold-read") }, "\u6CD5\u5B98\u51B7\u8BFB"),
      h7("button", { type: "button", disabled: busy, "data-p04w12-attack": true, onClick: () => run("opposing-attack") }, "\u5BF9\u65B9\u5F8B\u5E08\u653B\u51FB"),
      h7("button", { type: "button", disabled: busy || !current, "data-p04w12-archived-refresh": true, onClick: refreshArchived }, "\u5237\u65B0\u62A5\u544A\u5217\u8868")
    ),
    error && h7("p", { className: "jd-error", role: "alert" }, error),
    notice && h7("p", { className: "jd-notice", role: "status", "data-p04w12-adversarial-notice": true }, notice),
    report && h7(
      "div",
      { className: "jd-change", "data-p04w12-adversarial-report": report.kind },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, (report.kind === "cold-read" ? "\u6CD5\u5B98\u51B7\u8BFB" : "\u5BF9\u65B9\u5F8B\u5E08\u653B\u51FB") + (report.reopened ? "\uFF08\u91CD\u5F00\uFF09" : "")),
        h7("span", null, "\u88AB\u8BC4 r" + report.revisionBefore + (report.unchanged === null ? "" : report.unchanged ? " \xB7 bytes \u6838\u5BF9\u4E00\u81F4" : " \xB7 bytes \u5DF2\u53D8\u5316\uFF08\u5F02\u5E38\uFF09"))
      ),
      h7("pre", { style: { whiteSpace: "pre-wrap", fontSize: 12 } }, report.markdown.slice(0, 4e3))
    ),
    archived.length > 0 && h7(
      "div",
      { "data-p04w12-archived": true },
      archived.map((item) => h7(
        "div",
        { className: "jd-actions", key: item.id },
        h7("button", { type: "button", disabled: busy, "data-p04w12-reopen": item.id, onClick: () => reopen(item) }, "\u91CD\u5F00 " + (item.kind === "cold-read" ? "\u51B7\u8BFB" : item.kind === "opposing-attack" ? "\u653B\u51FB" : "\u8D28\u91CF") + "\uFF08r" + item.sourceRevision + "\uFF09")
      ))
    )
  );
}
function DocsPage({ onAskAgent, changePreview, onPatchDecision, onNavigateApplication, selectionResult, navigationTarget, pendingIntent, ackApplicationIntent, runApplicationIntent } = {}) {
  const caseId = navigationTarget?.caseId || "";
  const caseRef = useRef6(caseId);
  caseRef.current = caseId;
  const [batchIds, setBatchIds] = useState7([]), [zipMode, setZipMode] = useState7("partial"), [batchResult, setBatchResult] = useState7(null);
  const [copyCount, setCopyCount] = useState7(1), [copyTitle, setCopyTitle] = useState7(""), [copyResponse, setCopyResponse] = useState7(null);
  const [comparisonPage, setComparisonPage] = useState7(null);
  const zipRequest = useRef6(null);
  const replacementInput = useRef6(null);
  const [agentRequest, setAgentRequest] = useState7("");
  const [intentDismissed, setIntentDismissed] = useState7(false);
  const [intentPending, setIntentPending] = useState7(null);
  const [draftModel, setDraftModel] = useState7("");
  const [generatedDraft, setGeneratedDraft] = useState7(null);
  const draftScope = useRef6(0);
  const [documents, setDocuments] = useState7([]), [selected, setSelected] = useState7(""), [current, setCurrent] = useState7(null);
  React5.useLayoutEffect(() => {
    draftScope.current++;
    setGeneratedDraft(null);
    setAgentRequest("");
  }, [caseId, current?.id]);
  const [native, setNative] = useState7([]), [proposals, setProposals] = useState7([]), [history, setHistory] = useState7([]);
  const [triageMarks, setTriageMarks] = useState7(/* @__PURE__ */ new Map());
  const [error, setError] = useState7(""), [notice, setNotice] = useState7(""), [busy, setBusy] = useState7(false), [dirty, setDirty] = useState7(false), [mode, setMode] = useState7("editing"), [externalRevision, setExternalRevision] = useState7(null);
  const mount = useRef6(), toolbar = useRef6(), fileInput = useRef6(), editor = useRef6(), documentRef = useRef6(), dirtyRef = useRef6(false), changeSequence = useRef6(0), alive = useRef6(true), operation = useRef6(false), savePromise = useRef6(), cursor = useRef6("0"), openSequence = useRef6(0);
  const [staged, setStaged] = useState7([]), [templates, setTemplates] = useState7([]), [office, setOffice] = useState7(null);
  const stageInput = useRef6();
  const [ocrEngines, setOcrEngines] = useState7(null), [ocrJobs, setOcrJobs] = useState7([]), [ocrPaths, setOcrPaths] = useState7([]), [ocrMode, setOcrMode] = useState7("pipeline");
  const [doclingReport, setDoclingReport] = useState7(null);
  const ocrInput = useRef6(), doclingInput = useRef6(), runningOcr = useRef6(/* @__PURE__ */ new Set());
  const [renditions, setRenditions] = useState7([]), [pdfArchive, setPdfArchive] = useState7({ pdfa: false, tagged: false });
  const [ann, setAnn] = useState7({ page: 1, pageUrl: "", pageSource: null, items: [], structural: [], region: null, drawing: null, box: null, boxPt: null });
  const [copyForm, setCopyForm] = useState7({ sourceId: "", count: 1, name: "" }), [copyResult, setCopyResult] = useState7(null);
  const [trans, setTrans] = useState7({ target: "", jurisdiction: "", segments: "", draft: null, warnings: [], notice: "" });
  const [deliveryForm, setDeliveryForm] = useState7({ kind: "stakeholder-summary", audience: "", channel: "email", text: "" }), [deliveries, setDeliveries] = useState7([]), [reconcileResult, setReconcileResult] = useState7(null);
  const [plain, setPlain] = useState7({ audience: "", explanation: "", result: null });
  const [compliance, setCompliance] = useState7({ method: "hiring-review", steps: {}, unverified_jurisdictions: "", manifest: null });
  const [contextForm, setContextForm] = useState7({ contextId: "" }), [contexts, setContexts] = useState7([]);
  const [previewForm, setPreviewForm] = useState7({ model: "" }), [preview, setPreview] = useState7({});
  const [sourceForm, setSourceForm] = useState7({ id: "", quote: "" }), [sourceResult, setSourceResult] = useState7(null), [sourceVerification, setSourceVerification] = useState7(null);
  const [downloadAs, setDownloadAs] = useState7("");
  const [serviceProposals, setServiceProposals] = useState7([]), [htmlPreview, setHtmlPreview] = useState7(null);
  const [structuralItems, setStructuralItems] = useState7([]);
  const [compare, setCompare] = useState7({ running: false, otherName: "", documentTitle: "", baseRevision: null, currentRevision: null, preview: null, notice: "", limitation: "" });
  const compareInput = useRef6(), compareWorker = useRef6(null);
  const [tracked, setTracked] = useState7([]), [trackedScope, setTrackedScope] = useState7("");
  const [bulk, setBulk] = useState7({ grain: "literal", literal: "", author: "", checked: {} });
  const [bulkProgress, setBulkProgress] = useState7(null), [authorFilter, setAuthorFilter] = useState7("");
  const reviewIntentTarget = useRef6(null);
  const [intentBookmarks, setIntentBookmarks] = useState7([]);
  const [reviewInput, setReviewInput] = useState7({ find: "", context: "", suggestion: "", replace: "", precheck: null, review: null });
  const [contractReviewStale, setContractReviewStale] = useState7(null);
  const [showPlaybooks, setShowPlaybooks] = useState7(false);
  const [showProofread, setShowProofread] = useState7(false);
  const [showQualityReview, setShowQualityReview] = useState7(false);
  const [showAdversarial, setShowAdversarial] = useState7(false);
  const [showPptxMethod, setShowPptxMethod] = useState7(false);
  const [frozenSelection, setFrozenSelection] = useState7(null);
  const [stanceByDoc, setStanceByDoc] = useState7({});
  const [deliverySet, setDeliverySet] = useState7(null);
  const [reduxTable, setReduxTable] = useState7(null);
  const [memoView, setMemoView] = useState7(null);
  const [verifyReport, setVerifyReport] = useState7(null);
  const [insightState, setInsightState] = useState7(null);
  const bulkRunning = useRef6(false);
  const [batch, setBatch] = useState7({ phase: "idle", templateId: "", encoding: "utf-8", read: null, mapping: {}, preview: null, batchId: null, batchStatus: "", rows: [], notice: "" });
  const batchInput = useRef6();
  const [refFormat, setRefFormat] = useState7({ scope: "all", name: "", result: null });
  const refFormatInput = useRef6();
  const [exchanges, setExchanges] = useState7({ prepared: null, inspection: null, receipt: null, items: [] });
  const [exchangeForm, setExchangeForm] = useState7({ requestId: "", party: "", baseRevision: "" });
  const exchangeInput = useRef6();
  const [historyQuery, setHistoryQuery] = useState7({ text: "", result: null, source: null });
  const [markupItems, setMarkupItems] = useState7([]), [markupDecide, setMarkupDecide] = useState7({});
  const [registry, setRegistry] = useState7({ form: { target: "", before: "", after: "", reason: "" }, status: null });
  const [extSessions, setExtSessions] = useState7([]);
  const idleSave = useRef6(null);
  const [editorFailure, setEditorFailure] = useState7(null);
  const salvagedBytes = useRef6(null), salvageTimer = useRef6(null);
  const [selectionTool, setSelectionTool] = useState7({ tool: "rewrite", busy: false, cancelled: false, error: "", snapshot: null, result: null, conflict: null });
  const [selectionLive, setSelectionLive] = useState7(null);
  const [snap, setSnap] = useState7(null);
  const [crForm, setCrForm] = useState7({ reviewer: "", scope: "", category: "\u5B9E\u8D28", note: "" }), [crPending, setCrPending] = useState7([]);
  const [negForm, setNegForm] = useState7({ dealId: "", contractId: "", clauseKey: "", status: "proposed", actor: "", source: "lawyer", basis: "" });
  const [negRows, setNegRows] = useState7([]), [negContracts, setNegContracts] = useState7([]), [negCandidate, setNegCandidate] = useState7(null);
  const [redlineEdits, setRedlineEdits] = useState7({});
  const [redlineFeedback, setRedlineFeedback] = useState7({});
  const [cardNote, setCardNote] = useState7({});
  const [clauseSaved, setClauseSaved] = useState7(null);
  const [ladderBusy, setLadderBusy] = useState7(false);
  const salvageSnapshot = async () => {
    salvageTimer.current = null;
    if (!editor.current || !dirtyRef.current || !documentRef.current) return;
    try {
      salvagedBytes.current = { id: documentRef.current.id, bytes: await editor.current.save() };
    } catch {
    }
  };
  const scheduleSalvage = () => {
    if (!salvageTimer.current) salvageTimer.current = setTimeout(() => {
      salvageSnapshot().catch(() => {
      });
    }, 2e3);
  };
  const assetBase2 = new URL("dsh/docs/", document.baseURI).href;
  const refresh = async () => {
    const requestedCase = caseRef.current;
    const result = await api("documents" + (requestedCase ? "?caseId=" + encodeURIComponent(requestedCase) : ""));
    if (alive.current && caseRef.current === requestedCase) setDocuments(result.documents || result.items || []);
  };
  useEffect6(() => {
    setSelected("");
    setDocuments([]);
    setBatchIds([]);
    setBatchResult(null);
    setComparisonPage(null);
    setCopyResponse(null);
    zipRequest.current = null;
    if (caseId && documentRef.current?.case_id !== caseId) {
      const sequence = ++openSequence.current;
      const closePrevious = async () => {
        if (dirtyRef.current) await save();
        if (caseRef.current !== caseId || openSequence.current !== sequence || dirtyRef.current) return;
        editor.current?.destroy();
        editor.current = null;
        documentRef.current = null;
        setCurrent(null);
        setEditorFailure(null);
        setProposals([]);
        setHistory([]);
        setNative([]);
      };
      closePrevious().catch((error2) => {
        if (alive.current) setError("\u4E0A\u4E00\u6848\u4EF6\u7684\u8349\u7A3F\u4ECD\u4FDD\u7559\u3002" + error2.message);
      });
    }
    refresh().catch((error2) => {
      if (alive.current) setError(error2.message);
    });
  }, [caseId]);
  const selectedBatch = () => documents.filter((row) => row.case_id === caseId && batchIds.includes(row.id)).map((row) => ({ id: row.id, revision: row.revision }));
  const batchZip = () => act(async () => {
    const input = { caseId, documentIds: selectedBatch(), mode: zipMode };
    const key = JSON.stringify(input);
    if (zipRequest.current?.key !== key) zipRequest.current = { key, id: crypto.randomUUID() };
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
      API2 + "zip",
      "POST",
      JSON.stringify({ ...input, requestIndex: zipRequest.current.id })
    );
    const result = JSON.parse(response.body);
    if (!response.ok || !result.manifest) throw new Error(result.message || result.error || "\u6253\u5305\u672A\u5B8C\u6210");
    if (caseRef.current === caseId) setBatchResult(result);
  });
  const compareSelected = (cursor2 = 0) => act(async () => {
    const [left, right] = selectedBatch();
    const result = await api("docx/compare-page", { caseId, left, right, cursor: cursor2 });
    if (caseRef.current === caseId) setComparisonPage(result);
  });
  const copyCurrent = () => act(async () => {
    const entry = documentRef.current;
    const result = await api("docx/copy", { caseId, documentId: entry.id, revision: entry.revision, count: Number(copyCount), title: copyTitle });
    if (caseRef.current === caseId) setCopyResponse(result);
    await refresh();
  });
  const replaceCurrent = (file) => act(async () => {
    const entry = documentRef.current;
    if (!entry || entry.case_id !== caseId || dirtyRef.current) throw new Error("\u8BF7\u5148\u4FDD\u5B58\u5F53\u524D\u7F16\u8F91\uFF0C\u518D\u6574\u6863\u66FF\u6362");
    const contentBase64 = toBase64(new Uint8Array(await file.arrayBuffer()));
    const result = await api("docx/replace-original", { caseId, documentId: entry.id, expectedRevision: entry.revision, contentBase64 });
    invalidateDocxBytesCache(entry.id);
    if (caseRef.current === caseId) await open(entry.id, true, result.revision, "\u5DF2\u6574\u6863\u66FF\u6362\u5E76\u91CD\u65B0\u6253\u5F00");
    await refresh();
  });
  const refreshStaged = async () => {
    const result = await api("templates/stage");
    if (alive.current) setStaged(result.items || []);
  };
  const refreshTemplates = async () => {
    const result = await api("state");
    if (alive.current) setTemplates(result.templates || []);
  };
  const refreshOffice = async () => {
    const result = await api("templates/libreoffice");
    if (alive.current) setOffice(result);
  };
  const changed = () => {
    changeSequence.current++;
    dirtyRef.current = true;
    if (alive.current) setDirty(true);
    if (idleSave.current) idleSave.current.reset();
    scheduleSalvage();
  };
  const refreshRenditions = async () => {
    if (!documentRef.current) return;
    const result = await api("documents/renditions?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setRenditions(result.items || []);
  };
  const refreshServiceProposals = async () => {
    if (!documentRef.current) return;
    const result = await api("proposals?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setServiceProposals(result.items || []);
  };
  const downloadRendition = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const file = await api("documents/renditions?documentId=" + encodeURIComponent(documentRef.current.id) + "&revision=" + row.revision + "&kind=" + encodeURIComponent(row.kind) + "&download=1&format=json");
    const bytes = fromBase64(file.contentBase64), url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setNotice("\u5DF2\u4E0B\u8F7D\u7248\u672C r" + row.revision + " \u7684\u771F\u5B9E\u6D3E\u751F PDF\uFF08" + row.kind + "\uFF09");
  });
  const act = async (work) => {
    const previous = operation.current;
    operation.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      if (alive.current) setError(failure.message);
    } finally {
      operation.current = previous;
      if (alive.current) setBusy(false);
    }
  };
  const copyTemplate = () => act(async () => {
    const body = { sourceDocId: copyForm.sourceId, count: Number(copyForm.count) || 1 };
    if (copyForm.name.trim() !== "") body.filename = copyForm.name.trim();
    const result = await api("documents/copy-template", body);
    await refresh();
    const first = (result.documents || [])[0];
    if (!first) throw new Error(result.failed && result.failed[0] && result.failed[0].error || "\u590D\u5236\u672A\u4EA7\u51FA\u526F\u672C");
    const placeholders = [...new Set([...(first.content || "").matchAll(/\{\{\s*([^{}\n]+?)\s*\}\}/g)].map((row) => row[1]))];
    if (alive.current) setCopyResult({ sourceDocId: body.sourceDocId, revision: result.source ? result.source.revision : "", partial: result.partial, failed: result.failed || [], copies: result.documents || [], placeholders });
    await open(first.id, true);
    if (alive.current) setNotice("\u5DF2\u590D\u5236 " + result.count + " \u4EFD\u526F\u672C \xB7 \u6E90 " + body.sourceDocId + "@" + (result.source ? result.source.revision : "") + (result.partial ? " \xB7 \u90E8\u5206\u5931\u8D25\uFF1A" + result.failed.map((row) => row.filename).join("\u3001") : "") + "\uFF08\u539F\u4EF6\u4FDD\u6301\u4E0D\u53D8\uFF09");
  });
  const translateSegments = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const body = { documentId: documentRef.current.id, revision: documentRef.current.revision, targetLanguage: trans.target.trim() };
    if (trans.jurisdiction.trim() !== "") body.jurisdiction = trans.jurisdiction.trim();
    if (trans.segments.trim() !== "") body.segments = trans.segments.split(/[,，\s]+/).map(Number).filter((value) => Number.isSafeInteger(value));
    const result = await api("translations/translate", body);
    if (alive.current) setTrans((state2) => ({ ...state2, draft: result.draft, warnings: result.warnings || [], notice: result.notice || "" }));
  });
  const confirmSegment = (row, confirmed) => act(async () => {
    const result = await api("translations/confirm", { draftId: row.draft_id, paragraphIndex: row.paragraphIndex, confirmed });
    if (alive.current) setTrans((state2) => ({ ...state2, draft: result.draft, notice: confirmed ? "\u5DF2\u786E\u8BA4\u6BB5 " + row.paragraphIndex : "\u5DF2\u64A4\u9500\u6BB5 " + row.paragraphIndex + " \u7684\u786E\u8BA4" }));
  });
  const exportTranslation = () => act(async () => {
    if (!trans.draft) throw new Error("\u5148\u6309\u6BB5\u7FFB\u8BD1\u5E76\u9010\u6BB5\u786E\u8BA4");
    const result = await api("translations/export", { draftId: trans.draft.id });
    const blob = new Blob([result.content], { type: "text/markdown" }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "\u7FFB\u8BD1\u8349\u7A3F-\u5DF2\u786E\u8BA4" + result.confirmed_count + "\u6BB5-" + trans.draft.id + ".md";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setNotice("\u5DF2\u5355\u72EC\u5BFC\u51FA\u5DF2\u786E\u8BA4 " + result.confirmed_count + "/" + result.total + " \u6BB5\uFF08\u8F85\u52A9\u7A3F\uFF0C\u539F DOCX \u672A\u6539\u52A8\uFF09");
  });
  const refreshDeliveries = async () => {
    if (!documentRef.current) return;
    const result = await api("review-deliveries?review_id=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) {
      setDeliveries(result.items || []);
      setReconcileResult(null);
    }
  };
  const snapshotDelivery = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const body = { review_id: documentRef.current.id, revision: documentRef.current.revision, kind: deliveryForm.kind, audience: deliveryForm.audience.trim(), channel: deliveryForm.channel };
    if (deliveryForm.text.trim() !== "") body.clean_copy = deliveryForm.text;
    const result = await api("review-deliveries/snapshot", body);
    await refreshDeliveries();
    if (alive.current) setNotice("\u5DF2\u4FDD\u5B58\u4EA4\u4ED8\u8349\u7A3F\u5FEB\u7167 \xB7 " + result.delivery.id + " \xB7 \u957F\u5EA6 " + result.length.words + "/" + result.length.cap + (result.length.pass ? " \u8FC7" : " \u62D2"));
  });
  const registerDelivery = (mode2, row) => act(async () => {
    const result = mode2 === "pending" ? await api("review-deliveries/sign-pending", { id: row.id }) : await api("review-deliveries/register", { id: row.id, expected_revision: row.review_revision });
    await refreshDeliveries();
    if (alive.current) setNotice(mode2 === "pending" ? "\u5DF2\u8F6C\u5F85\u7B7E\uFF08\u672A\u6536\u7B7E\u5B57\u4ECD\u662F\u8349\u7A3F/\u5F85\u7B7E\uFF09\xB7 " + row.id : "\u5DF2\u767B\u8BB0\u4EA4\u4ED8\uFF08artifact_role=deliverable\uFF09\xB7 " + (result.document ? result.document.id : row.id));
  });
  const reconcileDelivery = (row) => act(async () => {
    const result = await api("review-deliveries/reconcile", { id: row.id });
    if (alive.current) setReconcileResult(result);
  });
  const sendDelivery = (row) => act(async () => {
    const evidence = prompt("\u53D1\u9001\u8BC1\u636E\u6CE8\u8BB0\uFF08\u5982 SMTP message id / \u56DE\u6267\u7F16\u53F7\uFF1B\u65E0\u8BC1\u636E\u4E0D\u5199\u5DF2\u53D1\u9001\uFF09") || "";
    if (evidence.trim() === "") throw new Error("\u7F3A\u5C11\u53D1\u9001\u8BC1\u636E\u6CE8\u8BB0\uFF1A\u672A\u771F\u5B9E\u53D1\u9001\u4E0D\u5199\u5DF2\u53D1\u9001");
    const result = await api("review-deliveries/send", { id: row.id, evidence: evidence.trim() });
    await refreshDeliveries();
    if (alive.current) setNotice("\u5DF2\u6807\u8BB0\u5DF2\u53D1\u9001\uFF08\u4E0D\u542B\u9001\u8FBE\u8BED\u4E49\uFF09\xB7 " + result.delivery.id);
  });
  const registerPlainLanguage = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u539F\u4EF6");
    const body = { document_id: documentRef.current.id, revision: documentRef.current.revision, explanation: plain.explanation };
    if (plain.audience.trim() !== "") body.title = (documentRef.current.title || "\u6587\u4E66") + " \u767D\u8BDD\u89E3\u91CA\uFF08" + plain.audience.trim() + "\uFF09";
    const result = await api("review-deliveries/plain-language", body);
    await refresh();
    if (alive.current) setPlain((state2) => ({ ...state2, result: { derivedId: result.derived.id, canonicalId: result.canonical.id, canonicalRevision: result.canonical.revision } }));
    if (alive.current) setNotice("\u5DF2\u767B\u8BB0\u767D\u8BDD\u89E3\u91CA\u6D3E\u751F\u6587\u6863 \xB7 \u539F\u4EF6 r" + result.canonical.revision + " \u672A\u6539\u52A8 \xB7 " + result.derived.id);
  });
  const loadComplianceManifest = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("review-deliveries/compliance-manifest?review_id=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setCompliance((state2) => ({ ...state2, manifest: result }));
  });
  const refreshContexts = async () => {
    if (!documentRef.current) return;
    const result = await api("documents/context?id=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setContexts(result.contexts || []);
  };
  const mountContextFile = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("documents/context", { id: documentRef.current.id, contextDocumentId: contextForm.contextId.trim() });
    if (alive.current) {
      setContextForm({ contextId: "" });
      setNotice(result.created ? "\u5DF2\u6302\u4E3A\u4E0A\u4E0B\u6587\u6587\u4EF6\uFF08\u53CC\u8FB9\u53EF\u8BFB\uFF09" : "\u8BE5\u4E0A\u4E0B\u6587\u6587\u4EF6\u5DF2\u5728\u5217\u8868\u4E2D");
    }
    await refreshContexts();
  });
  const removeContextFile = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    await api("documents/context/remove", { id: documentRef.current.id, contextFileId: row.id });
    if (alive.current) setNotice("\u5DF2\u79FB\u9664\u4E0A\u4E0B\u6587\u5173\u7CFB\uFF08\u6E90\u6587\u4E66\u4FDD\u7559\uFF09");
    await refreshContexts();
  });
  const pollPreview = async (id) => {
    try {
      while (alive.current && documentRef.current?.id === id) {
        const result = await api("documents/preview-summary?id=" + encodeURIComponent(id));
        if (!alive.current || documentRef.current?.id !== id) return;
        setPreview(result);
        if (result.status !== "running") return;
        await new Promise((resolve) => setTimeout(resolve, 2e3));
      }
    } catch (failure) {
      if (alive.current && documentRef.current?.id === id) setError(failure.message);
    }
  };
  const generatePreview = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const body = { id: documentRef.current.id };
    if (previewForm.model.trim() !== "") body.model = previewForm.model.trim();
    const result = await api("documents/preview-summary", body);
    if (alive.current) setPreview(result);
    if (result.status === "running") void pollPreview(body.id);
  });
  const cancelPreview = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("documents/preview-summary/cancel", { id: documentRef.current.id });
    if (alive.current && result.status !== "cancelling") setPreview(result);
  });
  const loadSourceDocument = () => act(async () => {
    const id = sourceForm.id.trim();
    if (!id.startsWith("ldh:")) throw new Error("\u53EA\u652F\u6301 ldh: \u524D\u7F00\u7684\u4F9B\u5E94\u5546\u6E90\u6587\u6863 id");
    const result = await api("source-documents/get?id=" + encodeURIComponent(id));
    if (alive.current) {
      setSourceResult(result.document);
      setSourceVerification(null);
    }
  });
  const verifySourceQuote = () => act(async () => {
    if (!sourceResult) throw new Error("\u5148\u8BFB\u53D6\u6E90\u6587\u6863\u8BE6\u60C5");
    const query = new URLSearchParams({ id: sourceResult.document_id, quote: sourceForm.quote });
    const result = await api("source-documents/get?" + query);
    if (alive.current) {
      setSourceResult(result.document);
      setSourceVerification(result.verification);
    }
  });
  const readReviewSnapshotState = async () => {
    if (!documentRef.current) return;
    const opened = await fetchDocxOpen(documentRef.current.id, documentRef.current.revision);
    const result = await api("docx-metadata/snapshot", { contentBase64: opened.contentBase64, action: "read", documentId: documentRef.current.id });
    if (alive.current) setSnap({ ...result, revision: documentRef.current.revision });
  };
  const writeReviewSnapshot = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) await save();
    const changes = await api("docx/changes?documentId=" + encodeURIComponent(documentRef.current.id));
    const decisions = {};
    for (const row of changes.items || []) decisions[String(row.id)] = ["accepted", "rejected"].includes(row.status) ? row.status : "pending";
    const opened = await fetchDocxOpen(documentRef.current.id, documentRef.current.revision);
    const result = await api("docx-metadata/snapshot", {
      contentBase64: opened.contentBase64,
      action: "write",
      snapshot: {
        savedAt: (/* @__PURE__ */ new Date()).toISOString(),
        sourceRevision: documentRef.current.revision,
        result: { documentId: documentRef.current.id, title: documentRef.current.title },
        decisions
      }
    });
    await api("docx/save", {
      documentId: documentRef.current.id,
      expectedRevision: documentRef.current.revision,
      contentBase64: result.contentBase64,
      note: "\u5199\u5165\u5BA1\u67E5\u5FEB\u7167\uFF08\u5185\u90E8 customXml \u90E8\u4EF6\uFF09"
    });
    await refresh();
    await readReviewSnapshotState();
    if (alive.current) setNotice("\u5BA1\u67E5\u5FEB\u7167\u5DF2\u5199\u5165\u5185\u90E8\u90E8\u4EF6\uFF08\u51B3\u5B9A " + Object.keys(decisions).length + " \u6761\uFF09\uFF1B\u5916\u53D1\u7A3F\u4EF6\u8BF7\u8D70\u300C\u5916\u53D1\u526F\u672C\u300D\u3002");
  });
  const refreshChangeRequests = async () => {
    if (!documentRef.current) return;
    const result = await api("change-requests/pending?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setCrPending(result.items || []);
  };
  const createChangeRequest = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("change-requests/create", {
      documentId: documentRef.current.id,
      baseRevision: documentRef.current.revision,
      requester: "\u6211\u65B9\u5F8B\u5E08",
      reviewer: crForm.reviewer.trim(),
      category: crForm.category,
      scope: crForm.scope.split(/[,，;；\s]+/).filter(Boolean),
      note: crForm.note.trim()
    });
    await refreshChangeRequests();
    if (alive.current) setNotice("\u53D8\u66F4\u8BF7\u6C42\u5DF2\u521B\u5EFA\uFF08pending\uFF09\xB7 " + result.request.id + " \xB7 \u590D\u6838\u4EBA " + result.request.reviewer);
  });
  const decideChangeRequest = (row, action) => act(async () => {
    const result = action === "approve" ? await api("change-requests/approve", { id: row.id, documentId: documentRef.current.id, by: "\u6211\u65B9\u5F8B\u5E08" }) : await api("change-requests/reject", { id: row.id, documentId: documentRef.current.id, by: "\u6211\u65B9\u5F8B\u5E08" });
    await refreshChangeRequests();
    if (alive.current) setNotice(result.nextStep);
  });
  const refreshNegRows = async () => {
    if (!negForm.contractId) return;
    const result = await apiCases("deals/clauses/status?contractId=" + encodeURIComponent(negForm.contractId));
    if (alive.current) setNegRows(result.items || []);
  };
  const loadNegContracts = () => act(async () => {
    if (!negForm.dealId.trim()) throw new Error("\u5148\u586B\u4EA4\u6613 id\uFF08dealId\uFF09");
    const result = await apiCases("deals/item?id=" + encodeURIComponent(negForm.dealId.trim()));
    const rows = result.contracts || [];
    if (alive.current) {
      setNegContracts(rows);
      if (rows.length && !rows.some((row) => row.id === negForm.contractId)) setNegForm((state2) => ({ ...state2, contractId: rows[0].id }));
    }
  });
  const recordNegRound = () => act(async () => {
    const actor = negForm.actor.trim() || "\u6211\u65B9\u5F8B\u5E08";
    const result = await apiCases("deals/clauses/round", {
      contractId: negForm.contractId,
      clauseKey: negForm.clauseKey.trim(),
      status: negForm.status,
      actor,
      source: negForm.source,
      basis: negForm.basis.trim(),
      ...negForm.source === "lawyer" ? { confirmedBy: actor } : {}
    });
    await refreshNegRows();
    if (alive.current) setNotice("\u5DF2\u767B\u8BB0\u8C08\u5224\u8F6E\u6B21 \xB7 " + result.clause.clauseKey + " \u2192 " + result.clause.status + (result.clause.suggested ? "\uFF08\u6A21\u578B\u5EFA\u8BAE\xB7\u672A\u4EBA\u5DE5\u786E\u8BA4\uFF09" : ""));
  });
  const projectNegotiation = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const opened = await fetchDocxOpen(documentRef.current.id, documentRef.current.revision);
    const result = await api("docx-metadata/negotiation", { contentBase64: opened.contentBase64, action: "write", items: negRows });
    await api("docx/save", {
      documentId: documentRef.current.id,
      expectedRevision: documentRef.current.revision,
      contentBase64: result.contentBase64,
      note: "\u5199\u5165\u8C08\u5224\u72B6\u6001\u4FBF\u643A\u6295\u5F71\uFF08\u5185\u90E8 customXml \u90E8\u4EF6\uFF09"
    });
    await refresh();
    if (alive.current) setNotice("\u8C08\u5224\u6295\u5F71\u5DF2\u5199\u5165\u5185\u90E8\u90E8\u4EF6\uFF08" + Object.keys(result.projection.status).length + " \u6761\uFF1Bparked \u4E0D\u6295\u5F71\u3001conceded \u4E0D\u5916\u53D1\uFF09\u3002");
  });
  const readNegCandidate = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const opened = await fetchDocxOpen(documentRef.current.id, documentRef.current.revision);
    const result = await api("docx-metadata/negotiation", { contentBase64: opened.contentBase64, action: "read" });
    if (alive.current) setNegCandidate(result);
  });
  const refreshStructural = async () => {
    if (!documentRef.current) return;
    const result = await api("structural-list?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setStructuralItems(result.items || []);
  };
  const applyStructural = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("structural-apply", { proposalId: row.id, expectedRevision: documentRef.current.revision });
    await refreshStructural();
    if (alive.current) setNotice(result.status === "applied" ? "\u7ED3\u6784\u63D0\u6848\u5DF2\u6309\u539F\u751F\u4FEE\u8BA2\u5199\u5165 \xB7 \u7248\u672C r" + result.revision + "\uFF0C\u63A5\u53D7/\u62D2\u7EDD\u8BF7\u5728\u4E0B\u65B9\u51B3\u5B9A" : result.status === "native_operation" ? "\u8BE5\u6BB5\u8DDD\u76EE\u6807\u8D70 OnlyOffice \u539F\u751F typed \u4FEE\u8BA2\uFF08\u7531\u7F16\u8F91\u5668\u9762\u6267\u884C\uFF09" : "\u7ED3\u6784\u63D0\u6848\u72B6\u6001\uFF1A" + result.status);
  });
  const decideStructural = (row, action) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("structural-decide", { proposalId: row.id, expectedRevision: documentRef.current.revision, action });
    await refreshStructural();
    if (alive.current) setNotice("\u5DF2" + (action === "accept" ? "\u63A5\u53D7" : "\u62D2\u7EDD") + "\u7ED3\u6784\u63D0\u6848 \xB7 \u7248\u672C r" + result.revision);
  });
  const refreshTracked = async () => {
    if (!documentRef.current) return;
    const result = await api("docx/tracked-changes?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) {
      setTracked(result.items || []);
      setTrackedScope(result.scope || "");
      setBulk((state2) => ({ ...state2, checked: {} }));
    }
  };
  const hydrateStatuses = async () => {
    if (!documentRef.current) return;
    const byChange = /* @__PURE__ */ new Map();
    let after2 = "0";
    for (let batch2 = 0; batch2 < 2; batch2++) {
      const result = await api("docx/changes?documentId=" + encodeURIComponent(documentRef.current.id) + "&after=" + encodeURIComponent(after2));
      for (const row of result.items || []) for (const id of row.changeIds || []) byChange.set(String(id), row);
      if (result.cursor === void 0 || Number(result.cursor) <= Number(after2)) break;
      after2 = String(result.cursor);
    }
    if (!byChange.size || !alive.current) return;
    setProposals((rows) => rows.map((item) => {
      const hit = (item.changeIds || item.change_ids || []).map(String).find((id) => byChange.has(id));
      return hit ? { ...item, status: byChange.get(hit).status, revision: byChange.get(hit).revision } : item;
    }));
  };
  const refreshTriageMarks = async () => {
    const reviewId = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("jc.lastReviewId") : null;
    if (!reviewId || !documentRef.current) {
      if (alive.current) setTriageMarks(/* @__PURE__ */ new Map());
      return;
    }
    const result = await apiCases("nonlit/reviews/changes/triage?reviewId=" + encodeURIComponent(reviewId));
    const marks = /* @__PURE__ */ new Map();
    for (const row of result.triages || []) {
      const id = String(row.change_id);
      if (!marks.has(id) && row.status === "final" && ["accept", "review", "reject"].includes(row.verdict)) marks.set(id, row);
    }
    if (alive.current) setTriageMarks(marks);
  };
  const navigateDocumentIntent = (kind, extra = {}) => {
    const doc = documentRef.current;
    if (!doc) return setError("\u8BF7\u5148\u9009\u62E9\u6587\u4E66");
    if (!onNavigateApplication?.("docs-writing", { caseId: doc.case_id }, {
      id: crypto.randomUUID(),
      kind,
      payload: { docId: doc.id, revision: doc.revision, ...extra }
    })) setError("\u6587\u4E66\u5165\u53E3\u4E0D\u53EF\u7528");
  };
  const openTriageReview = () => {
    const reviewId = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("jc.lastReviewId") : null;
    if (!reviewId) return;
    if (!onNavigateApplication?.("case-nonlit", void 0, {
      id: crypto.randomUUID(),
      kind: "openReviewSub",
      payload: { reviewId }
    })) return setError("\u5408\u540C\u5BA1\u67E5\u9879\u76EE\u5165\u53E3\u4E0D\u53EF\u7528");
    if (alive.current) setNotice("\u5DF2\u8F6C\u5230\u5408\u540C\u5BA1\u67E5\u9879\u76EE\uFF0C\u6B63\u5728\u5B9A\u4F4D " + reviewId);
  };
  const onStanceChange = (documentId, patch) => setStanceByDoc((state2) => ({ ...state2, [documentId]: { ...state2[documentId] ?? {}, ...patch, locked: false } }));
  const onStanceConfirm = (documentId) => {
    const document2 = documentRef.current;
    if (!document2 || document2.id !== documentId) return setError("\u8BF7\u5148\u6253\u5F00\u8981\u786E\u8BA4\u7ACB\u573A\u7684\u6587\u4E66");
    const draft = stanceByDoc[documentId] ?? {};
    const empty = ["partyId", "role"].filter((key) => !(draft[key] ?? "").trim());
    if (empty.length) return setError("\u7ACB\u573A\u5F53\u4E8B\u4EBA\u4E0E\u89D2\u8272\u672A\u786E\u8BA4\uFF08\u89D2\u8272\u4E0E\u5B9E\u9645\u5F53\u4E8B\u4EBA\u5206\u5F00\uFF1B\u7A7A/\u591A\u5019\u9009\u4FDD\u6301\u5F85\u786E\u8BA4\uFF0C\u4E0D\u4EE3\u9009\uFF09");
    const locked = { ...draft, documentId, revision: document2.revision, locked: true, confirmedAt: (/* @__PURE__ */ new Date()).toISOString() };
    setStanceByDoc((state2) => ({ ...state2, [documentId]: locked }));
    try {
      sessionStorage.setItem("jc.contractStance", JSON.stringify(locked));
    } catch {
    }
    if (alive.current) setNotice("\u7ACB\u573A\u5DF2\u786E\u8BA4\uFF08\u9501 r" + document2.revision + "\uFF09\uFF1A" + [["partyId", "\u5F53\u4E8B\u4EBA"], ["role", "\u89D2\u8272"], ["purpose", "\u76EE\u7684"], ["type", "\u7C7B\u578B"], ["riskScale", "\u5C3A\u5EA6"]].map(([key, label]) => label + "=" + (locked[key] || "\u5F85\u786E\u8BA4")).join(" \xB7 "));
  };
  const exportDeliverySet = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const reviewId = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("jc.lastReviewId") : null;
    if (!reviewId) throw new Error("\u672C\u7248\u8FD8\u6CA1\u6709\u5408\u540C\u667A\u5BA1\u610F\u89C1\uFF1A\u5148\u5728\u5408\u540C\u5BA1\u67E5\u9879\u76EE\u8DD1\u667A\u5BA1\uFF0C\u4E09\u5957\u4EA7\u7269\u51FA\u81EA\u540C\u4E00\u5BA1\u67E5\u6539\u52A8\u96C6");
    const detail = await apiCases("nonlit/reviews/item?id=" + encodeURIComponent(reviewId));
    const accepted = (detail.issues ?? []).filter((row) => row.decision === "accepted");
    if (!accepted.length) throw new Error("\u6CA1\u6709\u5DF2\u91C7\u7EB3\u7684\u5BA1\u67E5\u610F\u89C1\uFF1A\u672A\u91C7\u7EB3\u610F\u89C1\u4E0D\u6539\u6B63\u6587\uFF0C\u5BFC\u51FA\u53EA\u542B\u5DF2\u9009\u5B9A\u6539\u52A8\u96C6");
    const result = await api("deliveries/review/freeze", {
      documentId: documentRef.current.id,
      revision: documentRef.current.revision,
      sets: ["redline", "clean", "memo"],
      header: { title: "\u5BA1\u67E5\u610F\u89C1\u4E66", sourceDocumentId: documentRef.current.id, sourceRevision: documentRef.current.revision },
      items: accepted.map((row) => ({
        id: row.id,
        find: row.quote,
        replace: row.replacement ?? "",
        action: (row.replacement ?? "") !== "" ? "apply" : "comment",
        occurrence: row.occurrence,
        reason: row.reason,
        severity: row.severity
      }))
    });
    setDeliverySet(result.delivery ?? result);
    const failed = (result.delivery?.items ?? []).filter((row) => row.status === "rejected" || row.status === "not-found").length;
    if (alive.current) setNotice("\u4E09\u5957\u4EA7\u7269\u5DF2\u51BB\u7ED3\u5BFC\u51FA\uFF08\u540C r" + documentRef.current.revision + "\uFF09" + (failed ? "\uFF1B\u5931\u8D25 " + failed + " \u6761\u4E09\u5361\u540C\u5217" : ""));
  });
  const runRedlineReduction = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("review/redux", { documentId: documentRef.current.id, revision: documentRef.current.revision });
    setReduxTable(result);
    if (alive.current) setNotice("\u5F52\u7EA6\uFF1A" + result.table.arithmetic + (result.table.complete ? "\uFF08\u5168\u91CF\uFF09" : "\uFF08\u672A\u5F52 " + result.table.unaccounted.length + " \u6761\uFF0C\u4E0D\u53D1\u5168\u91CF\u9875\uFF09"));
  });
  const generateMemo = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const reviewId = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("jc.lastReviewId") : null;
    const detail = reviewId ? await apiCases("nonlit/reviews/item?id=" + encodeURIComponent(reviewId)).catch(() => null) : null;
    const issues = (detail?.issues ?? []).slice(0, 50);
    const flags = (detail?.issues ?? []).filter((row) => row.decision === "open" && (row.severity ?? "") === "low").slice(0, 20);
    const result = await api("review/memo", {
      documentId: documentRef.current.id,
      revision: documentRef.current.revision,
      title: "\u5BA1\u67E5\u610F\u89C1\u4E66 \xB7 " + (documentRef.current.title || ""),
      findings: issues.map((row, index) => ({
        clauseName: row.clause ?? row.quote?.slice(0, 24) ?? "\u6761\u6B3E",
        severity: row.severity,
        reason: row.reason,
        quote: row.quote,
        anchor: row.clauseKey ? bookmarkNameFor(row.clauseKey, index) : void 0,
        decision: row.decision === "accepted" ? "accepted" : row.decision === "rejected" ? "rejected" : "open"
      })),
      flags: flags.map((row) => ({ clauseName: row.clause ?? row.quote?.slice(0, 24) ?? "\u6CE8\u610F\u9879", takeaway: row.reason, severity: row.severity })),
      unreviewedScope: "\u5FEB\u89C8/\u5F52\u7EA6\u9762\u4E4B\u5916\u6BB5\u843D\u672A\u5BA1\uFF1B\u5168\u6587\u5BA1\u67E5\u8D70\u5408\u540C\u5BA1\u67E5\u6D41\u6C34\u7EBF"
    });
    setMemoView(result);
    if (alive.current) setNotice("\u610F\u89C1\u4E66\u5DF2\u751F\u6210" + (result.memoDocx ? "\uFF08DOCX doc " + result.memoDocx.documentId + "\uFF09" : "\uFF08\u4EC5 Markdown\uFF09"));
  });
  const runVerifyGates = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const document2 = documentRef.current;
    const citations = reviewRows.filter((row) => String(row.text ?? "").trim() !== "").slice(0, 50).map((row) => ({ documentId: document2.id, revision: document2.revision, quote: String(row.text).slice(0, 400) }));
    const redlines = tracked.slice(0, 100).map((row) => ({ changeId: row.id, revision: document2.revision }));
    const report = await api("verify/run", {
      deliverable: { documentId: document2.id, revision: document2.revision, title: document2.title ?? "", kind: "docx" },
      sourceDocument: { documentId: document2.id, revision: document2.revision },
      citations,
      values: [],
      redlines
    });
    setVerifyReport(report);
    if (alive.current) setNotice("\u516D\u95F8\u6838\u67E5\uFF1A" + report.status + "\uFF08\u8BE6\u89C1\u62A5\u544A\u5361\uFF09");
  });
  const generateInsights = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const document2 = documentRef.current;
    const result = await api("insights/generate", { documentId: document2.id, revision: document2.revision, contextIds: [] });
    const list = await api("insights?documentId=" + encodeURIComponent(document2.id));
    setInsightState({ ...result, items: (list.items ?? []).filter((row) => row.roundId === result.roundId) });
    if (alive.current) setNotice("\u5FEB\u89C8\uFF1A" + (result.note || result.parseNote || (result.risks?.length ?? 0) + " \u6761\u6CE8\u610F\u9879"));
  });
  const confirmInsightTask = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const derived = await apiButler("tasks/derive", { origin: { kind: "doc-insight", id: row.id, action: "confirm" }, confirmCreateTask: true });
    const taskId = derived.task?.id ?? derived.id ?? "";
    await api("insights/confirm", { id: row.id, linkedTaskId: taskId });
    const list = await api("insights?documentId=" + encodeURIComponent(documentRef.current.id));
    setInsightState((state2) => ({ ...state2 ?? {}, items: list.items ?? [] }));
    if (alive.current) setNotice("\u6CE8\u610F\u9879\u5DF2\u786E\u8BA4\u4E3A\u5F85\u529E" + (taskId ? "\uFF08task " + taskId + "\uFF09" : ""));
  });
  const jumpToMemoAnchor = (anchor, text2) => {
    const document2 = documentRef.current;
    if (!document2) return setError("\u8BF7\u5148\u9009\u62E9\u6587\u4E66");
    navigateDocumentIntent("focusClause", { clauseId: anchor, bookmark: anchor, fallbackText: text2 });
  };
  const bulkDecide = (action) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const workset = trackedBulkWorkset(tracked, bulk);
    const ids = workset.filter((row) => bulk.checked[row.id]).map((row) => row.id);
    if (!ids.length) throw new Error("\u6CA1\u6709\u52FE\u9009\u4EFB\u4F55\u4FEE\u8BA2\uFF1A\u7A7A\u7B5B\u9009\u4E0D\u505A\u9690\u5F0F\u5168\u9009\uFF0C\u8BF7\u5148\u52FE\u9009\u518D\u786E\u8BA4");
    if (dirtyRef.current) await save();
    const result = await api("docx/decide", { document_id: documentRef.current.id, expected_revision: documentRef.current.revision, action, change_ids: ids });
    await open(documentRef.current.id, true);
    if (alive.current) setNotice("\u5DF2" + (action === "accept" ? "\u63A5\u53D7" : "\u62D2\u7EDD") + "\u6240\u9009 " + ids.length + " \u9879\u4FEE\u8BA2 \xB7 \u7248\u672C r" + result.revision);
  });
  const bulkDecideByScope = (scope, action) => act(async () => {
    if (!documentRef.current || !editor.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66\u5E76\u8F7D\u5165\u7F16\u8F91\u5668");
    if (bulkRunning.current) throw new Error("\u6279\u91CF\u5904\u7F6E\u8FDB\u884C\u4E2D\uFF1A\u8FDE\u7EED\u89E6\u53D1\u53EA\u6267\u884C\u4E00\u6B21\uFF0C\u8BF7\u7B49\u5F85\u5F53\u524D\u6279\u91CF\u5B8C\u6210");
    if (dirtyRef.current) await save();
    bulkRunning.current = true;
    try {
      const enumerated = await api("docx/tracked-changes?documentId=" + encodeURIComponent(documentRef.current.id));
      const items = enumerated.items || [];
      const literal = (bulk.literal || "").trim(), author = bulk.author || "";
      const workset = scope === "literal" ? literal === "" ? [] : items.filter((row) => String(row.text || "").includes(literal)) : scope === "author" ? author === "" ? [] : items.filter((row) => row.author === author) : items;
      if (!workset.length) throw new Error("\u5F53\u524D\u7B5B\u9009\u6CA1\u6709\u4FEE\u8BA2\uFF1A\u7A7A\u7B5B\u9009\u4E0D\u505A\u9690\u5F0F\u5168\u9009\uFF0C\u8BF7\u5148\u786E\u8BA4\u8303\u56F4\u518D\u6279\u91CF");
      const targetIds = new Set(workset.map((row) => row.id));
      const overlap = items.filter((row) => !targetIds.has(row.id) && String(row.text || "").trim() !== "" && workset.some((pick) => String(pick.text || "").trim() !== "" && (String(pick.text).includes(String(row.text)) || String(row.text).includes(String(pick.text)))));
      const listed = workset.map((row) => "#" + row.id + " " + (row.author || "\u672A\u8BB0\u4F5C\u8005") + "\xB7" + (String(row.text || "").trim() === "" ? row.kind === "formatting" ? "\u683C\u5F0F\u9879" : "\u65E0\u6587\u5B57\u9879" : String(row.text).slice(0, 20))).join("\uFF1B");
      const opening = "\u6279\u91CF" + (action === "accept" ? "\u63A5\u53D7" : "\u62D2\u7EDD") + " " + workset.length + " \u9879\u4FEE\u8BA2\uFF1A\n" + listed + (overlap.length ? "\n\n\u9884\u8B66\uFF1A\u53E6\u6709 " + overlap.length + " \u9879\u672A\u51B3\u4FEE\u8BA2\u4E0E\u6240\u9009\u76EE\u6807\u6587\u672C\u91CD\u53E0\uFF08" + overlap.map((row) => "#" + row.id).join("\u3001") + "\uFF09\u2014\u2014\u5B83\u4EEC\u4FDD\u6301\u539F\u6837\uFF0C\u4E0D\u88AB\u9690\u5F0F\u6E05\u7A7A\uFF0C\u53EF\u5148\u4EBA\u5DE5\u6838\u5BF9\u3002" : "") + "\n\n\u786E\u8BA4\u6267\u884C\uFF1F\uFF08\u5931\u8D25\u9879\u7559\u5F85\u51B3\uFF0C\u53EF\u5355\u72EC\u91CD\u8BD5\uFF09";
      if (!confirm(opening)) {
        if (alive.current) setNotice("\u5DF2\u53D6\u6D88\u6279\u91CF\u5904\u7F6E\uFF1A\u672A\u6539\u52A8\u4EFB\u4F55\u4FEE\u8BA2");
        return;
      }
      const attempted = workset.length;
      let done = 0, succeeded = 0, failed = 0;
      const failures = [];
      for (const row of workset) {
        if (!alive.current) break;
        try {
          const result = await api("docx/decide", { document_id: documentRef.current.id, expected_revision: documentRef.current.revision, action, change_ids: [row.id] });
          succeeded += 1;
          if (result.revision) documentRef.current = { ...documentRef.current, revision: result.revision };
        } catch (failure) {
          failed += 1;
          failures.push({ id: row.id, error: failure.message });
        }
        done += 1;
        if (alive.current) setBulkProgress({ done, total: attempted, succeeded, failed, remaining: attempted - done });
      }
      const after2 = (await api("docx/tracked-changes?documentId=" + encodeURIComponent(documentRef.current.id)).catch(() => ({ items: [] }))).items || [];
      if (alive.current) {
        setBulkProgress({ done, total: attempted, succeeded, failed, remaining: after2.length });
        setNotice("\u6279\u91CF\u5B8C\u6210\uFF1A\u5C1D\u8BD5 " + done + "/" + attempted + " \xB7 \u6210\u529F " + succeeded + " \xB7 \u5931\u8D25 " + failed + " \xB7 \u539F\u751F\u4FEE\u8BA2\u5269\u4F59 " + after2.length + " \u9879" + (failed ? "\uFF08\u5931\u8D25\u9879\u4FDD\u7559\u5F85\u51B3\uFF0C\u53EF\u5355\u72EC\u91CD\u8BD5\uFF09" : "") + (done < attempted ? "\uFF08\u4E2D\u9014\u505C\u6B62\uFF0C\u5269\u4F59 " + (attempted - done) + " \u9879\u672A\u5904\u7406\uFF09" : ""));
        if (failures.length) setError("\u6279\u91CF\u4E2D\u6709 " + failed + " \u9879\u672A\u5B8C\u6210\uFF1A" + failures.map((row) => "#" + row.id + " " + row.error).join("\uFF1B"));
      }
      await open(documentRef.current.id, true);
    } finally {
      bulkRunning.current = false;
    }
  });
  const reviewPanelItems = (state2) => [{
    issueId: "issue-1",
    find: state2.find.trim(),
    context: state2.context.trim() || void 0,
    suggestion: state2.suggestion.trim() || void 0,
    replace: state2.replace.trim() || void 0
  }];
  const precheckReview = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) await save();
    const result = await api("reviews/precheck", { documentId: documentRef.current.id, revision: documentRef.current.revision, items: reviewPanelItems(reviewInput) });
    if (alive.current) setReviewInput((state2) => ({ ...state2, precheck: result.items[0] || null }));
  });
  const submitReviewInputs = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) await save();
    const overlap = tracked.filter((row) => String(row.text || "").trim() !== "" && String(row.text).includes(reviewInput.find.trim()));
    if (overlap.length && !confirm("\u9884\u8B66\uFF1A\u5F53\u524D\u6709 " + overlap.length + " \u9879\u672A\u51B3\u4FEE\u8BA2\u4E0E\u5B9A\u4F4D\u77ED\u8BED\u91CD\u53E0\u2014\u2014\u672C\u6B21\u5BA1\u67E5\u6309\u5F53\u524D\u7248\u672C accepted \u89C6\u56FE\u8BFB\u6570\uFF0C\u91CD\u53E0\u65E7\u4FEE\u8BA2\u4FDD\u6301\u539F\u6837\uFF0C\u4E0D\u88AB\u9690\u5F0F\u6E05\u7A7A\u3002\u7EE7\u7EED\u63D0\u4EA4\uFF1F")) {
      if (alive.current) setNotice("\u5DF2\u53D6\u6D88\u63D0\u4EA4\uFF1A\u672A\u62A2\u9501\u3001\u672A\u5199\u5165");
      return;
    }
    const result = await api("reviews/lock", { documentId: documentRef.current.id, expectedRevision: documentRef.current.revision, holder: "\u4FA7\u680F\u5BA1\u67E5\u8F93\u5165", items: reviewPanelItems(reviewInput) });
    if (alive.current) {
      setReviewInput((state2) => ({ ...state2, review: result.review, precheck: null }));
      setNotice("\u5DF2\u63D0\u4EA4\u5BA1\u67E5\uFF08\u62A2\u9501\u6210\u529F\uFF09\xB7 \u5E8F " + result.review.issue_seq + " \xB7 \u57FA\u7248 r" + result.review.base_revision);
    }
  });
  const undoReview = () => act(async () => {
    const review = reviewInput.review;
    if (!review) throw new Error("\u6CA1\u6709\u53EF\u64A4\u9500\u7684\u672C\u6B21\u5BA1\u67E5");
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("reviews/undo", { reviewId: review.id, expectedRevision: documentRef.current.revision });
    if (alive.current) {
      setReviewInput((state2) => ({ ...state2, review: result.review }));
      setNotice("\u5DF2\u64A4\u9500\u672C\u6B21\u5BA1\u67E5 \xB7 DOCX \u539F\u4EF6\u4E0E section \u610F\u89C1\u6062\u590D\u5230 r" + result.revision + "\uFF08\u540C\u7248\uFF09");
    }
  });
  const readContractReviewStale = async (documentId) => {
    const lastReviewId = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("jc.lastReviewId") : null;
    if (!lastReviewId) return null;
    const value = await apiCases("nonlit/reviews/item?id=" + encodeURIComponent(lastReviewId));
    const inputs = (() => {
      try {
        return JSON.parse(value.review?.inputs_json || "[]");
      } catch {
        return [];
      }
    })();
    const hit = Array.isArray(inputs) ? inputs.find((item) => item && item.documentId === documentId) : null;
    const currentRevision = documentRef.current?.revision;
    if (!hit || hit.revision === void 0 || hit.revision === null || Number(hit.revision) === Number(currentRevision)) return null;
    return "\u8BE5\u5BA1\u67E5\u57FA\u4E8E\u65E7\u7248\u672C revision " + hit.revision + "\uFF08\u5F53\u524D r" + currentRevision + "\uFF09\uFF0C\u610F\u89C1\u53EF\u80FD\u4E0D\u518D\u5BF9\u5E94\u73B0\u6587\u3002";
  };
  useEffect6(() => {
    let cancelled = false;
    if (!current) {
      setContractReviewStale(null);
      return;
    }
    readContractReviewStale(current.id).then((text2) => {
      if (!cancelled) setContractReviewStale(text2);
    }).catch(() => {
      if (!cancelled) setContractReviewStale(null);
    });
    return () => {
      cancelled = true;
    };
  }, [current?.id, current?.revision]);
  const downloadTurnFinal = (group) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const revision = Math.max(...group.members.map((row) => Number(row.revision) || 0));
    if (!revision) throw new Error("\u7EC4\u5185\u6CA1\u6709\u53EF\u4E0B\u8F7D\u7684\u7248\u672C");
    const result = await fetchDocxOpen(documentRef.current.id, revision);
    const blob = new Blob([fromBase64(result.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = result.filename || (documentRef.current.title || "\u6587\u4E66") + "-r" + revision + ".docx";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setNotice("\u5DF2\u4E0B\u8F7D Agent \u4FEE\u8BA2\u7EC4\u6700\u7EC8\u7A3F \xB7 \u7248\u672C r" + revision);
  });
  const prepareExchange = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) throw new Error("\u5F53\u524D\u539F\u7A3F\u6709\u672A\u4FDD\u5B58\u7F16\u8F91\uFF1A\u8BF7\u5148\u4FDD\u5B58\u6216\u653E\u5F03\uFF0C\u518D\u51C6\u5907\u53D1\u4EF6\uFF08\u4E0D\u9759\u9ED8\u5237\u65B0\uFF09");
    const result = await api("exchanges-prepare", {
      documentId: documentRef.current.id,
      revision: documentRef.current.revision,
      party: exchangeForm.party.trim() || void 0,
      marker: true
    });
    const blob = new Blob([fromBase64(result.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (documentRef.current.title || "\u6587\u4E66") + "-\u53D1\u4EF6\u526F\u672C-r" + result.revision + ".docx";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setExchanges((state2) => ({ ...state2, prepared: { exchangeId: result.exchangeId, revision: result.revision, sha256: result.sha256, marker: result.marker } }));
  });
  const registerExchangeSent = () => act(async () => {
    const prepared = exchanges.prepared;
    if (!prepared) throw new Error("\u5148\u51C6\u5907\u53D1\u4EF6\u526F\u672C");
    const result = await api("exchanges-sent", {
      exchangeId: prepared.exchangeId,
      documentId: documentRef.current.id,
      revision: prepared.revision,
      sha256: prepared.sha256,
      party: exchangeForm.party.trim() || void 0,
      requestId: exchangeForm.requestId.trim() || "send-" + documentRef.current.id + "-r" + prepared.revision
    });
    if (alive.current) setNotice(result.retry ? "\u8BE5\u8BF7\u6C42\u6807\u8BC6\u5DF2\u767B\u8BB0\u8FC7\u53D1\u4EF6\uFF08\u5E42\u7B49\u8FD4\u56DE\u539F\u56DE\u6267\uFF09" : "\u53D1\u4EF6\u5DF2\u767B\u8BB0 \xB7 request " + (result.receipt.requestId || ""));
  });
  const inspectReturn = (file) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("exchanges-received", {
      documentId: documentRef.current.id,
      mode: "inspect",
      filename: file.name,
      contentBase64: toBase64(new Uint8Array(await file.arrayBuffer()))
    });
    if (alive.current) setExchanges((state2) => ({ ...state2, inspection: result.inspection, receipt: null }));
  });
  const registerReturn = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!exchanges.inspection) throw new Error("\u5148\u4E0A\u4F20\u56DE\u7A3F\u68C0\u67E5\u5019\u9009");
    const base = Number(exchangeForm.baseRevision);
    if (!Number.isSafeInteger(base) || base < 1) throw new Error("\u5148\u586B\u57FA\u7248 revision\uFF08\u56DE\u7A3F\u4ECE\u54EA\u4E00\u7248\u6539\u51FA\uFF09");
    const file = exchangeInput.current?.files?.[0];
    if (!file) throw new Error("\u5148\u4E0A\u4F20\u56DE\u7A3F\u6587\u4EF6");
    const result = await api("exchanges-received", {
      documentId: documentRef.current.id,
      mode: "receipt",
      baseRevision: base,
      requestId: exchangeForm.requestId.trim() || "return-" + documentRef.current.id + "-" + base,
      party: exchangeForm.party.trim() || void 0,
      filename: file.name,
      contentBase64: toBase64(new Uint8Array(await file.arrayBuffer()))
    });
    if (alive.current) setExchanges((state2) => ({ ...state2, receipt: result.receipt }));
  });
  const adoptReturn = () => act(async () => {
    const receipt = exchanges.receipt;
    if (!receipt) throw new Error("\u5148\u767B\u8BB0\u56DE\u7A3F");
    if (dirtyRef.current) throw new Error("\u5F53\u524D\u539F\u7A3F\u6709\u672A\u4FDD\u5B58\u7F16\u8F91\uFF1A\u8BF7\u5148\u4FDD\u5B58\u6216\u653E\u5F03\uFF0C\u518D\u786E\u8BA4\u91C7\u7528\uFF08\u4E0D\u9759\u9ED8\u5237\u65B0\uFF09");
    const result = await api("exchanges-received", {
      documentId: documentRef.current.id,
      mode: "adopt",
      exchangeId: receipt.id,
      expectedRevision: documentRef.current.revision
    });
    if (alive.current) setNotice("\u5DF2\u786E\u8BA4\u91C7\u7528\u56DE\u7A3F \xB7 \u65B0\u7248\u672C r" + result.revision + "\uFF08\u65E7\u7248\u4FDD\u5386\u53F2\uFF1B\u8BF7\u624B\u52A8\u91CD\u5F00\u6587\u4E66\u8F7D\u5165\u65B0\u7248\u672C\uFF09");
  });
  const relinkReturn = () => act(async () => {
    const receipt = exchanges.receipt;
    if (!receipt) throw new Error("\u5148\u767B\u8BB0\u56DE\u7A3F");
    const base = Number(exchangeForm.baseRevision);
    if (!Number.isSafeInteger(base) || base < 1) throw new Error("\u5148\u586B\u65B0\u57FA\u7248 revision");
    const result = await api("exchanges-relink", {
      exchangeId: receipt.id,
      baseRevision: base,
      requestId: "relink-" + receipt.id + "-" + base,
      reason: "\u4FA7\u680F\u6539\u5173\u8054"
    });
    if (alive.current) setExchanges((state2) => ({ ...state2, receipt: result.receipt }));
    if (alive.current) setNotice("\u5DF2\u6539\u5173\u8054\u5230\u57FA\u7248 r" + base + "\uFF08\u4E24\u4EFD\u7269\u7406\u6587\u4E66\u5B57\u8282\u5747\u672A\u6539\u52A8\uFF09");
  });
  const refreshExchanges = async () => {
    if (!documentRef.current) return;
    const result = await api("exchanges-list?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setExchanges((state2) => ({ ...state2, items: result.items || [] }));
  };
  const queryClauseHistory = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("clause-history", {
      documentId: documentRef.current.id,
      clauseText: historyQuery.text,
      expectedRevision: documentRef.current.revision
    });
    if (alive.current) setHistoryQuery((state2) => ({ ...state2, result, source: null }));
  });
  const openHistorySource = async (round) => {
    const entry = (round.reasons || []).find((row) => row.source);
    if (!entry) throw new Error("\u8BE5\u6761\u6CA1\u6709\u53EF\u8DF3\u7684\u6765\u6E90\u8BB0\u5F55");
    const result = await api("clause-history/source", {
      documentId: documentRef.current.id,
      versionId: entry.source.versionId,
      kind: entry.source.kind,
      id: entry.source.id,
      hash: entry.source.hash
    });
    const blob = new Blob([fromBase64(result.physical.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (result.version.id || "\u6765\u6E90") + ".docx";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setHistoryQuery((state2) => ({ ...state2, source: result.version }));
  };
  const refreshMarkup = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("markup-list?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) {
      setMarkupItems(result.revisions || []);
      setMarkupDecide({});
    }
  });
  const setMarkupDecision = (id, decision) => setMarkupDecide((state2) => ({ ...state2, [id]: decision }));
  const decideMarkup = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const items = Object.entries(markupDecide).map(([id, decision]) => ({ id, decision }));
    if (!items.length) throw new Error("\u5148\u4E3A\u81F3\u5C11\u4E00\u6761\u4FEE\u8BA2\u9009\u62E9\u5904\u7F6E");
    const result = await api("markup-decide", { documentId: documentRef.current.id, baseRevision: documentRef.current.revision, items });
    await open(documentRef.current.id, true);
    if (alive.current) setNotice("markup \u51B3\u5B9A\u5DF2\u63D0\u4EA4 \xB7 r" + result.revision + "\uFF08\u63A5\u53D7 " + result.counts.accepted + " \xB7 \u62D2\u7EDD " + result.counts.rejected + " \xB7 \u4FDD\u7559 " + result.counts.held + "\uFF09");
  });
  const refreshRegistry = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("proposals-status?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setRegistry((state2) => ({ ...state2, status: result }));
  });
  const registerProposals = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const form = registry.form;
    const result = await api("proposals-register", {
      documentId: documentRef.current.id,
      baseRevision: documentRef.current.revision,
      items: [{ kind: "phrase", target: form.target, before: form.before, after: form.after, reason: form.reason }]
    });
    await refreshRegistry();
    if (alive.current) setNotice("\u5DF2\u767B\u8BB0\u63D0\u6848\u6279\u6B21 " + result.batchId + (result.superseded.length ? "\uFF08\u53D6\u4EE3\u65E7\u9879 " + result.superseded.length + " \u6761\uFF09" : ""));
  });
  const applyProposals = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) throw new Error("\u5F53\u524D\u539F\u7A3F\u6709\u672A\u4FDD\u5B58\u7F16\u8F91\uFF1A\u8BF7\u5148\u4FDD\u5B58\u6216\u653E\u5F03\uFF0C\u518D\u6210\u5957\u5E94\u7528");
    const batchId = registry.status?.batchId;
    const result = await api("proposals-apply", { documentId: documentRef.current.id, baseRevision: documentRef.current.revision, ...batchId ? { batchId } : {} });
    await refreshRegistry();
    if (alive.current) setNotice("\u63D0\u6848\u5DF2\u6210\u5957\u5E94\u7528 \xB7 r" + result.revision + "\uFF08applied_native_pending\uFF09");
  });
  const selectionRunner = useRef6(null);
  if (!selectionRunner.current) selectionRunner.current = createSelectionToolRunner({
    askAgent: onAskAgent,
    readSnapshot: () => {
      const native2 = editor.current?.nativeApi;
      return native2 ? useSelectionSafe(native2, documentRef.current) : null;
    },
    notify: (patch) => {
      if (alive.current) setSelectionTool((state2) => ({ ...state2, ...patch }));
    }
  });
  const runSelectionTool = (tool) => act(() => selectionRunner.current.run(tool));
  const cancelSelectionTool = () => selectionRunner.current.cancel();
  const applySelectionRewrite = () => act(() => selectionRunner.current.applyRewrite(selectionTool.result, {
    readCurrent: () => {
      const native2 = editor.current?.nativeApi;
      return native2 ? useSelectionSafe(native2, documentRef.current) : null;
    },
    notify: (patch) => {
      if (alive.current) setSelectionTool((state2) => ({ ...state2, ...patch }));
    },
    entry: documentRef.current
  }).then((applied) => {
    if (applied && alive.current) setNotice("\u6539\u5199\u5DF2\u63D0\u4EA4 docx_edit\uFF1A\u5199\u5165\u72EC\u7ACB\u539F\u751F\u4FEE\u8BA2\uFF0C\u53EF\u5728\u4FEE\u8BA2\u5BA1\u9605\u4E2D\u63A5\u53D7/\u62D2\u7EDD");
  }));
  const applySelectionComment = (result) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const list = await api("markup-list?documentId=" + encodeURIComponent(documentRef.current.id));
    const outcome = await replySelectionComment({
      comments: list.comments || [],
      result: result ?? selectionTool.result,
      reply: async ({ thread, text: text2 }) => {
        const written = await api("markup-replies", {
          documentId: documentRef.current.id,
          baseRevision: documentRef.current.revision,
          replies: [{ thread, text: text2 }]
        });
        return { id: written.replies?.[0]?.id ?? thread, status: "inserted", reason: "", revision: written.revision };
      }
    });
    if (outcome.status !== "inserted") throw new Error(outcome.reason || "\u843D\u6279\u6CE8\u672A\u5B8C\u6210");
    if (alive.current) setNotice("\u5DF2\u843D\u6279\u6CE8\uFF1A\u56DE\u590D\u6279\u6CE8 #" + outcome.id + "\uFF08\u7EBF\u7A0B #" + (outcome.thread ?? "?") + "\uFF09\xB7 \u7248\u672C r" + (outcome.revision ?? "?"));
  });
  const proposalIdOf = (row) => row.proposalId || row.id;
  const editedAfterOf = (row) => redlineEdits[proposalIdOf(row)] ?? after(row) ?? "";
  const applyProposalRedline = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (typeof onAskAgent !== "function") throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD\uFF08docx_edit \u901A\u9053\u672A\u63A5\u7EBF\uFF09\uFF0C\u672A\u5199\u5165");
    const quote = before(row);
    if (!quote) throw new Error("\u8BE5\u5361\u6CA1\u6709\u539F\u6587\u951A\uFF08\u63D2\u5165\u7C7B\u4FEE\u8BA2\u8BF7\u7528\u63D2\u5165\u9762\uFF09\uFF0C\u672A\u5199\u5165");
    const revisionBefore = documentRef.current.revision;
    const applied = await applyRedline(
      {
        quote,
        replacement: editedAfterOf(row),
        clauseName: row.author || "\u6761\u6B3E",
        expectedRevision: revisionBefore,
        ...row.contextBefore ? { contextBefore: row.contextBefore } : {},
        ...row.contextAfter ? { contextAfter: row.contextAfter } : {}
      },
      {
        native: () => editor.current?.nativeApi,
        apply: async (edit, revision) => {
          const request = [
            "\u3010\u7EA2\u7EBF\u5EFA\u8BAE\xB7\u5E94\u7528\u3011\uFF08\u7528\u6237\u5DF2\u663E\u5F0F\u786E\u8BA4\uFF1B\u5199\u5165\u72EC\u7ACB Word \u539F\u751F\u4FEE\u8BA2\uFF0C\u53EF\u5728\u4FEE\u8BA2\u5BA1\u9605\u4E2D\u62D2\u7EDD\u6062\u590D\uFF09",
            "\u6587\u4E66 " + documentRef.current.id + "@r" + revision,
            "\u7528 docx_edit \u5199\u4E00\u6761\u72EC\u7ACB\u4FEE\u8BA2\uFF1Aauthor=juscite\u3001expected_revision=" + revision + "\uFF0Cfind \u5FC5\u987B\u552F\u4E00\u547D\u4E2D\u540E\u6574\u6BB5\u66FF\u6362\uFF1A",
            "find\uFF1A" + JSON.stringify(edit.find),
            "replace\uFF1A" + JSON.stringify(edit.replace),
            edit.context_before ? "context_before\uFF1A" + JSON.stringify(edit.context_before) : "",
            edit.context_after ? "context_after\uFF1A" + JSON.stringify(edit.context_after) : ""
          ].filter(Boolean).join("\n");
          const reply = await onAskAgent(request);
          const payload = reply && typeof reply === "object" ? reply.payload && typeof reply.payload === "object" ? reply.payload : reply : null;
          if (!payload || payload.revision === void 0) throw new Error("docx_edit \u901A\u9053\u672A\u8FD4\u56DE\u771F\u5B9E\u7248\u672C\uFF08\u672A\u786E\u8BA4\u5199\u5165\uFF1B\u8BF7\u5728\u4FEE\u8BA2\u5BA1\u9605\u6838\u5BF9\uFF09");
          return payload;
        }
      }
    );
    await refreshTracked();
    if (alive.current) setNotice("\u5EFA\u8BAE\u5DF2\u63D0\u4EA4 docx_edit\uFF08r" + (applied?.revision ?? "?") + "\uFF09\uFF1A\u5199\u5165\u72EC\u7ACB\u539F\u751F\u4FEE\u8BA2\uFF0C\u4ECD\u5F85\u51B3\u76F4\u5230\u771F\u63A5\u53D7/\u62D2\u7EDD");
    return applied;
  });
  const regenProposal = (row) => act(async () => {
    if (typeof onAskAgent !== "function") throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD\uFF0C\u65E0\u6CD5\u91CD\u751F\u6210");
    const quote = before(row);
    if (!quote) throw new Error("\u8BE5\u5361\u6CA1\u6709\u539F\u6587\u951A\uFF0C\u65E0\u6CD5\u91CD\u751F\u6210");
    const edited = editedAfterOf(row);
    const request = [
      "\u3010\u5EFA\u8BAE\u91CD\u751F\u6210\u3011\uFF08\u53EA\u4EA7\u51FA\u65B0\u5EFA\u8BAE\u6587\u672C\uFF0C\u4E0D\u5199\u539F\u4EF6\uFF1B\u5E94\u7528\u4ECD\u987B\u7528\u6237\u663E\u5F0F\u70B9\u51FB\uFF09",
      "\u6587\u4E66 " + (documentRef.current?.id ?? "\u672A\u8BB0\u5F55") + "@r" + (documentRef.current?.revision ?? "?"),
      "\u539F\u6587\uFF1A" + JSON.stringify(quote),
      edited ? "\u5F8B\u5E08\u5DF2\u624B\u6539\u5F53\u524D\u5EFA\u8BAE\uFF08\u91CD\u751F\u6210\u8BF7\u53C2\u8003\u5176\u610F\u56FE\uFF0C\u4E0D\u76F4\u63A5\u6CBF\u7528\u65E7\u5EFA\u8BAE\uFF09\uFF1A" + JSON.stringify(edited) : "\u5F53\u524D\u65E0\u624B\u6539\u5EFA\u8BAE\u3002",
      "\u8F93\u51FA\u5951\u7EA6\uFF1Arewrite{before,after,reason}\uFF08\u5951\u7EA6\u5168\u6587\u89C1 docx_clause_fix/references/selection-tools.md\uFF09"
    ].join("\n");
    const reply = await onAskAgent(request);
    const payload = reply && typeof reply === "object" ? reply.payload && typeof reply.payload === "object" ? reply.payload : reply : null;
    if (!payload || typeof payload.after !== "string") throw new Error("\u91CD\u751F\u6210\u672A\u8FD4\u56DE\u7ED3\u6784\u7ED3\u679C\uFF08\u7ED3\u6784\u7ED3\u679C\u5361\u7ECF Agent \u4F1A\u8BDD\u9762\u56DE\u4F20\u540E\u5728\u6B64\u663E\u793A\uFF1B\u672C\u5361\u8349\u7A3F\u672A\u6539\u52A8\uFF09");
    if (alive.current) setRedlineEdits((state2) => ({ ...state2, [proposalIdOf(row)]: payload.after }));
    if (alive.current) setNotice("\u5DF2\u91CD\u751F\u6210\u672C\u5361\u5EFA\u8BAE\u8349\u7A3F\uFF1A\u5176\u4ED6\u5361\u7684\u5F8B\u5E08\u7F16\u8F91\u4E0D\u53D7\u5F71\u54CD\uFF1B\u5E94\u7528\u4ECD\u987B\u663E\u5F0F\u70B9\u51FB");
  });
  const locateProposalText = (row) => act(() => {
    if (!editor.current?.nativeApi) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const quote = before(row);
    if (!quote) throw new Error("\u8BE5\u5361\u6CA1\u6709\u539F\u6587\u951A\uFF0C\u65E0\u6CD5\u5B9A\u4F4D");
    const query = quote.length > 255 || /[\r\n]/.test(quote) ? headWindow(quote.split(/\r\n|\r|\n/)[0] ?? quote) : quote;
    const located = findRanges(editor.current.nativeApi, query);
    if (located.status !== "found") {
      const reason = located.status === "ambiguous" ? "\u539F\u6587\u51FA\u73B0 " + located.candidates.length + " \u5904\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF08\u4E0D\u9009\u9996\u9879\uFF09" : "\u539F\u6587\u672A\u627E\u5230\uFF08\u53EF\u80FD\u5DF2\u88AB\u5176\u4ED6\u4FEE\u8BA2\u6539\u52A8\uFF09";
      if (alive.current) setNotice("\u5B9A\u4F4D\u5931\u8D25\uFF1A" + reason + "\u2014\u2014\u53EA\u51FA\u610F\u89C1\u5361\uFF0C\u4E0D\u5199\u5165");
      return { status: located.status };
    }
    if (typeof located.range?.Select === "function") located.range.Select();
    if (alive.current) setNotice("\u5DF2\u5B9A\u4F4D\u5230\u539F\u6587\uFF08" + (located.scope || "body") + "\uFF09");
    return { status: "found" };
  });
  const saveAsClauseCard = (row) => act(async () => {
    const body = editedAfterOf(row);
    if (!body || !body.trim()) throw new Error("\u5361\u5185\u5EFA\u8BAE\u6587\u672C\u4E3A\u7A7A\uFF0C\u672A\u4FDD\u5B58");
    const result = await api("clauses/create", {
      title: (documentRef.current?.title || "\u6761\u6B3E") + " \xB7 " + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
      body,
      sourceDocumentId: documentRef.current?.id ?? "",
      sourceRevision: documentRef.current?.revision ?? null
    });
    if (alive.current) setClauseSaved(result);
    if (alive.current) setNotice("\u5DF2\u5B58\u6761\u6B3E\u5E93\uFF1A" + result.clauseKey + "\uFF08\u53EF\u518D\u663E\u5F0F\u8FFD\u52A0 playbook\uFF09");
    return result;
  });
  const appendClauseToPlaybook = (clause) => act(async () => {
    if (!clause?.id) throw new Error("\u5148\u4FDD\u5B58\u6761\u6B3E\u518D\u8FFD\u52A0 playbook");
    const result = await apiCases("contract-reviews/append-playbook", {
      clauseId: clause.id,
      clauseKey: clause.clauseKey,
      edited: clause.body,
      priority: clause.priority === "dealBreaker" ? "dealBreaker" : "fallback",
      sourceDocumentId: clause.sourceDocumentId ?? "",
      sourceRevision: clause.sourceRevision ?? null
    });
    if (alive.current) setNotice("\u5DF2\u8FFD\u52A0 playbook\uFF08" + result.appended + " \u6761\u65B0\u589E" + (result.skipped ? "\uFF0C" + result.skipped + " \u6761\u91CD\u590D\u8DF3\u8FC7" : "") + "\uFF09\uFF1A\u6765\u6E90\u4E0E\u7248\u672C\u5DF2\u968F\u6761\u76EE\u4FDD\u5B58");
    return result;
  });
  const sendCardFeedback = async (row, rating) => {
    const reviewId = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("jc.lastReviewId") : null;
    if (!reviewId) {
      if (alive.current) setRedlineFeedback((state2) => ({ ...state2, [proposalIdOf(row)]: "unsaved" }));
      throw new Error("\u5F53\u524D\u6CA1\u6709\u5173\u8054\u5BA1\u67E5\u4EFB\u52A1\uFF08\u5148\u5728 cases \u53D1\u8D77\u5BA1\u67E5\uFF09\uFF1B\u53CD\u9988\u672A\u4FDD\u5B58");
    }
    try {
      const result = await apiCases("contract-reviews/feedback", { reviewId, proposalId: proposalIdOf(row), rating, note: cardNote[proposalIdOf(row)] ?? "" });
      if (alive.current) setRedlineFeedback((state2) => ({ ...state2, [proposalIdOf(row)]: "saved" }));
      return result;
    } catch (failure) {
      if (alive.current) setRedlineFeedback((state2) => ({ ...state2, [proposalIdOf(row)]: "unsaved" }));
      throw failure;
    }
  };
  const saveCardNote = async (row) => {
    const reviewId = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("jc.lastReviewId") : null;
    const note = (cardNote[proposalIdOf(row)] ?? "").trim();
    if (!reviewId || !note) {
      if (alive.current) setRedlineFeedback((state2) => ({ ...state2, [proposalIdOf(row) + ":note"]: "unsaved" }));
      throw new Error(!reviewId ? "\u5F53\u524D\u6CA1\u6709\u5173\u8054\u5BA1\u67E5\u4EFB\u52A1\uFF1B\u5907\u6CE8\u672A\u4FDD\u5B58" : "\u5907\u6CE8\u5185\u5BB9\u4E3A\u7A7A\uFF0C\u672A\u4FDD\u5B58");
    }
    try {
      const result = await apiCases("contract-reviews/internal-note", { reviewId, note: "\u3010" + proposalIdOf(row) + "\u3011" + note });
      if (alive.current) setRedlineFeedback((state2) => ({ ...state2, [proposalIdOf(row) + ":note"]: "saved" }));
      return result;
    } catch (failure) {
      if (alive.current) setRedlineFeedback((state2) => ({ ...state2, [proposalIdOf(row) + ":note"]: "unsaved" }));
      throw failure;
    }
  };
  const insertRung = (clause) => act(async (rung) => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!rung?.text) throw new Error("\u68AF\u7EA7\u6587\u672C\u4E3A\u7A7A\uFF0C\u672A\u63D2\u5165");
    const selection = useSelectionSafe(editor.current?.nativeApi, documentRef.current);
    if (!selection?.text) throw new Error("\u5148\u5728\u6B63\u6587\u4E2D\u9009\u4E2D\u63D2\u5165\u951A\u6BB5\uFF08\u68AF\u7EA7\u63D2\u5165\u951A\u5B9A\u5F53\u524D\u9009\u533A\uFF09\uFF0C\u672A\u63D2\u5165");
    setLadderBusy(true);
    try {
      const result = await richInsert(editor.current?.nativeApi, { name: clause.title || "\u6761\u6B3E", body: rung.text, anchor: selection.text }, { save });
      if (alive.current) setNotice("\u68AF\u7EA7\u5DF2\u63D2\u5165\u4E3A\u72EC\u7ACB\u539F\u751F\u4FEE\u8BA2\uFF08" + result.inserted + " \u6BB5\uFF09\uFF1A\u4ECD\u5F85\u51B3\uFF0C\u53EF\u5728\u4FEE\u8BA2\u5BA1\u9605\u5355\u72EC\u62D2\u7EDD");
      return result;
    } finally {
      if (alive.current) setLadderBusy(false);
    }
  });
  useEffect6(() => {
    if (!selectionResult) return;
    setSelectionTool((state2) => ({ ...state2, busy: false, result: selectionResult }));
  }, [selectionResult]);
  useEffect6(() => {
    const poll = setInterval(() => {
      const native2 = editor.current?.nativeApi;
      if (!native2) {
        setSelectionLive(null);
        return;
      }
      const next = useSelectionSafe(native2, documentRef.current);
      setSelectionLive((previous) => previous && next && previous.documentId === next.documentId && previous.revision === next.revision && previous.text === next.text && previous.anchor === next.anchor ? previous : next);
    }, 500);
    if (poll && poll.unref) poll.unref();
    return () => clearInterval(poll);
  }, []);
  const cancelCompare = () => {
    try {
      compareWorker.current?.terminate();
    } catch {
    }
    compareWorker.current = null;
    if (alive.current) setCompare((state2) => ({ ...state2, running: false, notice: "\u6BD4\u8F83\u5DF2\u53D6\u6D88\uFF0C\u65E0\u7ED3\u679C\u4FDD\u7559" }));
  };
  const batchTemplateRef = (template) => ({ templateId: template.id, templateRevision: template.revision, documentId: template.docx_document_id || "", documentRevision: template.source_revision });
  const batchUpload = (file) => act(async () => {
    const template = templates.find((row) => row.id === batch.templateId);
    if (!template) throw new Error("\u5148\u9009\u62E9\u4E00\u4E2A DOCX \u6A21\u677F");
    const result = await api("template-batches/read", {
      templateRef: batchTemplateRef(template),
      filename: file.name,
      contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())),
      encoding: batch.encoding
    });
    if (alive.current) setBatch((state2) => ({
      ...state2,
      phase: "mapping",
      read: result,
      mapping: result.mapping,
      preview: null,
      notice: "\u5DF2\u8BFB\u53D6 " + result.rows.length + " \u884C\uFF08\u81EA\u52A8\u5339\u914D\u5B8C\u6210\uFF0C\u8BF7\u6838\u5BF9\u5217\u6620\u5C04" + (result.remembered ? " \xB7 \u5DF2\u590D\u7528\u4E0A\u6B21\u6620\u5C04" : "") + "\uFF09"
    }));
  });
  const batchSetMapping = (fieldKey, column) => setBatch((state2) => ({ ...state2, mapping: { ...state2.mapping, [fieldKey]: column || null } }));
  const batchPreview = () => act(async () => {
    const read = batch.read;
    if (!read || !read.rows.length) throw new Error("\u5148\u5BFC\u5165\u6570\u636E\u8868");
    const first = read.rows[0];
    const result = await api("template-batches/preview", { templateRef: read.template, columns: read.columns, mapping: batch.mapping, row: { row: first.row, values: first.values } });
    if (alive.current) setBatch((state2) => ({ ...state2, preview: result, notice: "\u9996\u884C\u9884\u89C8\u5B8C\u6210\uFF08" + result.engine + "\uFF09\xB7 \u7F3A\u9879 " + result.missing.length + " \u4E2A" }));
  });
  const pollBatch = async (id) => {
    const result = await api("template-batches/get?id=" + encodeURIComponent(id));
    if (!alive.current) return;
    setBatch((state2) => ({ ...state2, batchStatus: result.batch.status, rows: result.rows, phase: result.batch.status === "running" ? "running" : state2.phase }));
    if (result.batch.status === "running") setTimeout(() => {
      if (alive.current) pollBatch(id);
    }, 800);
  };
  const batchStart = () => act(async () => {
    const read = batch.read;
    if (!read) throw new Error("\u5148\u5BFC\u5165\u6570\u636E\u8868");
    const created = await api("template-batches/create", {
      caseId: current?.case_id || "",
      templateRef: read.template,
      columns: read.columns,
      mapping: batch.mapping,
      rows: read.rows,
      source: read.source
    });
    const started = await api("template-batches/start", { id: created.id, mode: "all" });
    if (alive.current) setBatch((state2) => ({ ...state2, phase: "running", batchId: created.id, notice: "\u6279\u6B21\u5DF2\u5F00\u59CB \xB7 " + started.started + " \u884C" }));
    pollBatch(created.id);
  });
  const batchRetry = () => act(async () => {
    if (!batch.batchId) throw new Error("\u8FD8\u6CA1\u6709\u6279\u6B21");
    const started = await api("template-batches/start", { id: batch.batchId, mode: "failed" });
    if (alive.current) setBatch((state2) => ({ ...state2, phase: "running", notice: "\u53EA\u91CD\u8BD5\u5931\u8D25\u884C \xB7 " + started.started + " \u884C\uFF08\u5DF2\u6210\u529F\u884C\u4E0D\u91CD\u9020\uFF09" }));
    pollBatch(batch.batchId);
  });
  const batchCancel = () => act(async () => {
    if (!batch.batchId) throw new Error("\u8FD8\u6CA1\u6709\u6279\u6B21");
    await api("template-batches/cancel", { id: batch.batchId });
    if (alive.current) setBatch((state2) => ({ ...state2, notice: "\u5DF2\u8BF7\u6C42\u505C\u6B62\uFF1A\u672A\u5F00\u59CB\u884C\u4E0D\u518D\u8DD1\uFF0C\u5728\u8DD1\u884C\u4E0D\u767B\u8BB0\u7ED3\u679C\uFF0C\u6210\u529F\u884C\u4FDD\u7559" }));
    pollBatch(batch.batchId);
  });
  const batchDownload = (row) => act(async () => {
    if (!row.documentId) throw new Error("\u8BE5\u884C\u6CA1\u6709\u4EA7\u7269");
    const result = await fetchDocxOpen(row.documentId, row.revision);
    const blob = new Blob([fromBase64(result.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = result.filename || "\u6279\u6B21\u884C " + row.row + ".docx";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  });
  const runCompare = (file) => act(async () => {
    const entry = documentRef.current;
    if (!entry) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) await save();
    const base = await fetchDocxOpen(entry.id, entry.revision);
    if (alive.current) setCompare((state2) => ({ ...state2, running: true, otherName: file.name, documentTitle: entry.title, baseRevision: base.revision, currentRevision: entry.revision, preview: null, notice: "", limitation: "\u8986\u76D6\u8303\u56F4\uFF1A\u6B63\u6587/\u9875\u7709\u811A/\u811A\u6CE8\u5C3E\u6CE8\u7684 Word \u539F\u751F\u4FEE\u8BA2\uFF1B\u4EC5\u683C\u5F0F\u5DEE\u5F02\u6216\u5E26\u65E2\u6709\u4FEE\u8BA2\u7684\u8F93\u5165\uFF0C\u7ED3\u679C\u53EA\u53CD\u6620\u6587\u5B57\u4E0E\u4FEE\u8BA2\u9762\uFF0C\u4E0D\u5192\u79F0\u683C\u5F0F\u6BD4\u8F83\u3002" }));
    try {
      const worker = await createWorkerDocxodus({ wasmBasePath: new URL("vendor/docxodus/dist/wasm/", assetBase2).href, requestTimeoutMs: 18e4 });
      compareWorker.current = worker;
      const redline = await worker.compareDocuments(fromBase64(base.contentBase64), new Uint8Array(await file.arrayBuffer()), { authorName: "juscite" });
      const revisions = await worker.getRevisions(redline);
      worker.terminate();
      if (!compareWorker.current || compareWorker.current !== worker) return;
      compareWorker.current = null;
      if (alive.current) setCompare((state2) => ({ ...state2, running: false, preview: { revisions, redlineBase64: toBase64(redline) }, currentRevision: documentRef.current?.revision ?? base.revision }));
    } catch (failure) {
      cancelCompare();
      throw failure;
    }
  });
  const compareReference = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) await save();
    compareInput.current.click();
  });
  const saveCompareResult = (openAfter) => act(async () => {
    if (!compare.preview || !documentRef.current) throw new Error("\u5148\u6BD4\u8F83\u518D\u53E6\u5B58");
    if (documentRef.current.revision !== compare.currentRevision) throw new Error("\u5F53\u524D\u7248\u672C\u5DF2\u53D8\u5316\uFF0C\u9884\u89C8\u4F5C\u5E9F\u2014\u2014\u8BF7\u91CD\u65B0\u6BD4\u8F83");
    const result = await api("compare", {
      documentId: documentRef.current.id,
      baseRevision: compare.baseRevision,
      otherName: compare.otherName,
      otherBytes: compare.preview.redlineBase64
    });
    await refresh();
    if (openAfter) await open(result.result.documentId, true);
    if (alive.current) setNotice("\u6BD4\u8F83\u7EA2\u7EBF\u5DF2\u53E6\u5B58\u4E3A\u65B0\u6587\u4E66 " + result.result.documentId + "\uFF08\u4E24\u4EFD\u8F93\u5165\u672A\u6539\u52A8\uFF09");
  });
  const pickReferenceFormat = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) await save();
    refFormatInput.current.click();
  });
  const runReferenceFormat = (file) => act(async () => {
    const entry = documentRef.current;
    if (!entry) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("format/reference", {
      documentId: entry.id,
      expected_revision: entry.revision,
      reference_base64: toBase64(new Uint8Array(await file.arrayBuffer())),
      scope: refFormat.scope.trim() || "all"
    });
    await refresh();
    if (alive.current) {
      setRefFormat((state2) => ({ ...state2, name: file.name, result }));
      const sections = result.sections || {}, changes = result.changes || {};
      setNotice("\u5DF2\u6309\u53C2\u8003\u683C\u5F0F\u5BF9\u9F50 section " + JSON.stringify(sections.selected ?? []) + "\uFF08\u9875\u9762\u8282 " + (changes.page_sections_aligned ?? 0) + " \xB7 \u9875\u7709 " + (changes.headers_copied ?? 0) + " \xB7 \u9875\u811A " + (changes.footers_copied ?? 0) + "\uFF09\uFF1B\u539F\u4EF6\u672A\u52A8\uFF0C\u7ED3\u679C\u5DF2\u5165\u5E93\u526F\u672C " + (result.document_id || "") + "\uFF0C\u8BF7\u5BF9\u7167\u68C0\u67E5\u4E0E\u539F\u4EF6\u5DEE\u5F02\u3002");
    }
  });
  const defaultPatchDecision = (action, preview2) => act(async () => {
    if (!preview2 || typeof preview2.approvalId !== "string" || preview2.approvalId === "") throw new Error("\u672C\u6B21\u9884\u89C8\u672A\u7ED1\u5B9A\u5BA1\u6279\uFF0C\u65E0\u6CD5\u88C1\u51B3");
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/approvals/" + encodeURIComponent(preview2.approvalId), "POST", JSON.stringify({ decision: action }));
    const value = JSON.parse(response.body || "{}");
    if (!response.ok) throw new Error(value.message || value.error || "\u5BA1\u6279\u88C1\u51B3\u672A\u5B8C\u6210");
    if (alive.current) setNotice("\u8865\u4E01\u9884\u89C8\u5DF2" + (action === "allow" ? "\u6279\u51C6" : "\u53D6\u6D88") + "\uFF08\u672C\u6B21\u51B3\u5B9A\uFF09\xB7 " + preview2.approvalId);
  });
  async function save() {
    if (!editor.current || !documentRef.current) return;
    if (savePromise.current) return savePromise.current;
    savePromise.current = (async () => {
      const entry = documentRef.current, sequence = changeSequence.current;
      const kind = editor.current.kind || officeKindOf(entry.title);
      const bytes = await editor.current.save();
      if (!zipMagicOk(bytes)) throw new Error("\u7F16\u8F91\u5668\u8FD4\u56DE\u7684\u4E0D\u662F\u6709\u6548 Office \u5BB9\u5668\uFF08ZIP \u5934\u7F3A\u5931\uFF09\uFF0C\u5DF2\u62D2\u7EDD\u4FDD\u5B58\uFF0C\u539F\u4E3B\u6863\u672A\u6539");
      const result = await api("docx/save", { documentId: entry.id, expectedRevision: entry.revision, contentBase64: toBase64(bytes), expectedFormat: kind });
      documentRef.current = result.document || { ...entry, revision: result.revision };
      dirtyRef.current = changeSequence.current !== sequence;
      if (changeSequence.current === sequence) salvagedBytes.current = null;
      if (alive.current) {
        setCurrent(documentRef.current);
        setDirty(dirtyRef.current);
        setNotice("\u5DF2\u4FDD\u5B58 " + kind.toUpperCase() + " \xB7 \u7248\u672C " + documentRef.current.revision);
      }
    })();
    try {
      return await savePromise.current;
    } finally {
      savePromise.current = void 0;
    }
  }
  useEffect6(() => {
    if (!pendingIntent) return;
    runApplicationIntent?.(pendingIntent, () => {
      const { id, kind, payload } = pendingIntent;
      void act(async () => {
        try {
          if (kind === "assistantAsk") {
            if (typeof payload.question !== "string" || !payload.question.trim()) throw new Error("\u7F3A\u5C11\u5F85\u786E\u8BA4\u7684\u7814\u7A76\u95EE\u9898");
            if (!onNavigateApplication?.("juscite-legal-research", { caseId }, { id: crypto.randomUUID(), kind, payload })) {
              throw new Error("\u6CD5\u89C4\u6DF1\u7814\u5165\u53E3\u4E0D\u53EF\u7528");
            }
            return;
          }
          if (!["reviewContract", "reviewPreset", "focusClause", "draft"].includes(kind)) throw new Error("\u6587\u4E66\u9875\u4E0D\u652F\u6301\u6B64\u52A8\u4F5C");
          if (typeof payload.docId !== "string" || !payload.docId) throw new Error("\u672A\u63D0\u4F9B\u6587\u4E66\u7F16\u53F7\u3002\u53EF\u5728\u5F53\u524D\u6587\u4E66\u9875\u65B0\u5EFA\u8349\u7A3F\u3002");
          if (payload.revision !== void 0 && (!Number.isSafeInteger(payload.revision) || payload.revision < 1)) {
            throw new Error("\u6587\u4E66\u7248\u672C\u65E0\u6548");
          }
          const sameVersion = editor.current && documentRef.current?.id === payload.docId && documentRef.current.revision === payload.revision;
          if (!sameVersion) await open(payload.docId, false, payload.revision, void 0, id);
          else if (kind === "draft") setNotice("\u5DF2\u5B9A\u4F4D\u5F53\u524D\u7248\u672C\uFF0C\u4FDD\u7559\u672A\u4FDD\u5B58\u7684\u7F16\u8F91\u3002");
          if (documentRef.current?.id !== payload.docId || payload.revision !== void 0 && documentRef.current?.revision !== payload.revision) {
            throw new Error("\u65E0\u6CD5\u6253\u5F00\u6240\u9009\u6587\u4E66\u7248\u672C\u3002\u53EF\u5728\u5F53\u524D\u6587\u4E66\u9875\u65B0\u5EFA\u8349\u7A3F\u3002");
          }
          if (kind === "draft" && payload.quote) {
            const text2 = payload.quote;
            if (typeof text2 !== "string" || !payload.revision || !text2.trim()) throw new Error("\u5F15\u7528\u7248\u672C\u65E0\u6548");
            const located = findRanges(editor.current.nativeApi, text2);
            if (located.status !== "found" || typeof located.range?.Select !== "function" || safeRangeText(located.range) !== text2) throw new Error("\u539F\u6587\u7F3A\u5931\u3001\u5339\u914D\u4E0D\u552F\u4E00\u6216\u5185\u5BB9\u5DF2\u6539\u53D8");
            located.range.Select();
            setNotice("\u5DF2\u5B9A\u4F4D\u672C\u7248\u6587\u4E66\u9009\u533A");
          }
          if (kind === "focusClause") {
            if (typeof payload.clauseId !== "string" || !payload.clauseId) throw new Error("\u7F3A\u5C11\u6761\u6B3E\u5B9A\u4F4D\u7F16\u53F7");
            const native2 = editor.current?.nativeApi;
            const bookmark = typeof payload.bookmark === "string" ? payload.bookmark : bookmarkNameFor(payload.clauseId);
            if (!native2 || goToBookmark(native2, bookmark).status !== "jumped") {
              throw new Error("\u672C\u7248\u539F\u4EF6\u672A\u627E\u5230\u6240\u9009\u6761\u6B3E");
            }
          }
          if (kind === "reviewContract" || kind === "reviewPreset") {
            reviewIntentTarget.current?.scrollIntoView?.({ block: "nearest" });
            setNotice("\u5DF2\u6253\u5F00\u5F85\u5BA1\u67E5\u6587\u4E66\u3002\u8BF7\u6838\u5BF9\u53C2\u6570\u540E\u63D0\u4EA4\u5BA1\u67E5\u3002");
          }
        } finally {
          ackApplicationIntent?.(id);
        }
      });
    });
  }, [pendingIntent]);
  async function open(id, discard = false, revision, sourceNote = "\u5DF2\u6253\u5F00\u539F DOCX", clientRequestId) {
    const listRow = documents.find((row) => row.id === id);
    if (listRow && listRow.source_mode === "text_only") {
      if (alive.current) {
        setEditorFailure(null);
        setNotice("\u8BE5\u6587\u4E66\u4E3A\u7EAF\u6587\u672C\u6765\u6E90\uFF08\u65E0 DOCX \u539F\u4EF6\uFF09\uFF1A\u975E Word \u6A21\u5F0F\u4E0D\u52A0\u8F7D Office \u7F16\u8F91\u5668");
      }
      return;
    }
    if (dirtyRef.current && !discard) await save();
    const previousId = documentRef.current?.id;
    if (previousId && previousId !== id) invalidateDocxBytesCache(previousId);
    const seq = ++openSequence.current;
    const result = await fetchDocxOpen(id, revision, api, clientRequestId);
    if (!alive.current || openSequence.current !== seq || caseRef.current && result.document.case_id !== caseRef.current) return;
    if (editor.current && dirtyRef.current && !discard && salvagedBytes.current === null) {
      try {
        salvagedBytes.current = { id, bytes: await editor.current.save() };
      } catch {
      }
    }
    editor.current?.destroy();
    editor.current = null;
    if (documentRef.current?.id !== id) {
      cursor.current = "0";
      setProposals([]);
      setHistory([]);
      salvagedBytes.current = null;
    }
    setNative([]);
    setExternalRevision(null);
    setIntentBookmarks([]);
    documentRef.current = result.document;
    setCurrent(result.document);
    setSelected(result.document.id);
    const salvage = salvagedBytes.current && salvagedBytes.current.id === id ? salvagedBytes.current.bytes : null;
    const openKind = result.format || officeKindOf(result.document?.title);
    try {
      const readyTimeoutKnob = Number(window.__DOCX_READY_TIMEOUT_MS__);
      editor.current = await createDocxEditor({
        element: mount.current,
        toolbar: toolbar.current,
        bytes: salvage ? new Uint8Array(salvage) : fromBase64(result.contentBase64),
        filename: result.document.title,
        assetBase: assetBase2,
        fileType: openKind,
        readyTimeoutMs: Number.isFinite(readyTimeoutKnob) && readyTimeoutKnob > 0 ? readyTimeoutKnob : 6e4,
        onChange: changed,
        onChanges: (value) => {
          if (alive.current) setNative([...value.items]);
        },
        onError: (failure) => {
          if (alive.current) setError(failure.message);
        }
      });
    } catch (failure) {
      if (alive.current) setEditorFailure({ code: failure.code || "document_open_failed", detail: failure.detail || failure.message, documentId: id });
      return;
    }
    setEditorFailure(null);
    dirtyRef.current = false;
    setDirty(false);
    setMode("editing");
    if (salvage) {
      salvagedBytes.current = null;
      changed();
      sourceNote += "\uFF08\u5DF2\u5E26\u56DE\u91CD\u5F00\u524D\u672A\u4FDD\u5B58\u8349\u7A3F\uFF0C\u4FDD\u5B58\u540E\u843D\u5E93\uFF09";
    }
    setNotice(openKind === "docx" ? sourceNote : "\u5DF2\u6309 " + OFFICE_LABELS[openKind] + "\uFF08" + officeFileTypeOf(openKind) + "\uFF09\u6253\u5F00 \xB7 \u4FDD\u5B58\u524D\u6821\u9A8C\u5BB9\u5668\u4E0E revision");
    refreshRenditions().catch(() => {
    });
    refreshDeliveries().catch(() => {
    });
    refreshServiceProposals().catch(() => {
    });
    api("documents/context?id=" + encodeURIComponent(id)).then((result2) => {
      if (alive.current) setContexts(result2.contexts || []);
    }).catch(() => {
    });
    if (alive.current) setPreview({});
    refreshTracked().catch(() => {
    });
    hydrateStatuses().catch(() => {
    });
    refreshTriageMarks().catch(() => {
    });
    refreshExternalEditSessions().catch(() => {
    });
    readReviewSnapshotState().catch(() => {
    });
    refreshChangeRequests().catch(() => {
    });
  }
  async function saveAsCopy() {
    if (!editor.current || !documentRef.current) return;
    const kind = editor.current.kind || officeKindOf(documentRef.current.title);
    const bytes = await editor.current.save();
    if (!zipMagicOk(bytes)) throw new Error("\u7F16\u8F91\u5668\u8FD4\u56DE\u7684\u4E0D\u662F\u6709\u6548 Office \u5BB9\u5668\uFF08ZIP \u5934\u7F3A\u5931\uFF09\uFF0C\u672A\u53E6\u5B58");
    const baseTitle = (documentRef.current.title || "\u6587\u4E66").replace(/\.(docx|xlsx|pptx)$/i, "");
    const result = await api("docx/import", { filename: baseTitle + "\uFF08\u672C\u5730\u526F\u672C\uFF09." + kind, contentBase64: toBase64(bytes) });
    await refresh();
    await open(result.document.id, true);
    if (alive.current) setNotice("\u5DF2\u53E6\u5B58\u4E3A\u672C\u5730\u526F\u672C \xB7 \u7248\u672C " + result.document.revision);
  }
  const freezeSelectionAndAttach = () => act(async () => {
    if (!editor.current || !documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66\u5E76\u8F7D\u5165\u7F16\u8F91\u5668\uFF08\u7F16\u8F91\u5668\u4E0D\u53EF\u7528\u65F6\u4EC5\u53EA\u8BFB\uFF0C\u4E0D\u5047\u79F0\u53EF\u5F15\u7528\u9009\u533A\uFF09");
    const snapshot = editor.current.freezeSelection?.(documentRef.current);
    if (!snapshot) throw new Error("\u5F53\u524D\u7F16\u8F91\u5668\u4E0D\u652F\u6301\u51BB\u7ED3\u9009\u533A");
    const attachment = buildChatAttachment(snapshot, "\u8BF7\u57FA\u4E8E\u51BB\u7ED3\u9009\u533A\u56DE\u7B54");
    setFrozenSelection({ ...snapshot, attachment });
    if (typeof onAskAgent === "function") await onAskAgent(attachment);
    if (alive.current) setNotice("\u5DF2\u51BB\u7ED3\u9009\u533A\u5E76\u4F5C\u4E3A\u804A\u5929\u9644\u4EF6\u53D1\u9001\uFF08locator \u7ED1\u5B9A r" + (snapshot.revision ?? "?") + "\uFF09");
  });
  const locateFrozenSelection = () => act(async () => {
    if (!frozenSelection) throw new Error("\u6CA1\u6709\u51BB\u7ED3\u9009\u533A");
    const live = editor.current?.freezeSelection?.(documentRef.current);
    const conflict = verifyFrozenLocator(frozenSelection, documentRef.current, live);
    if (conflict) throw new Error("\u56DE\u8DF3\u5B9A\u4F4D\u51B2\u7A81\uFF1A" + conflict + "\uFF08\u672A\u8DF3\u8F6C\uFF0C\u4E0D\u5047\u79F0\u5B9A\u4F4D\u6B63\u786E\uFF09");
    const locator = frozenSelection.locator;
    if (locator.type === "docx" && typeof editor.current?.nativeApi === "function") {
      const located = findRanges(editor.current.nativeApi, frozenSelection.text || "");
      if (!located || located.status !== "found" || typeof located.range?.Select !== "function") throw new Error("Word \u9009\u533A\u5DF2\u65E0\u6CD5\u552F\u4E00\u56DE\u8DF3");
      located.range.Select();
    } else if (locator.type === "xlsx" && typeof editor.current?.nativeApi === "function") {
      const api2 = editor.current.nativeApi();
      if (typeof api2.asc_selectRange === "function" && locator.range) api2.asc_selectRange(locator.range);
    }
    if (alive.current) setNotice("\u5DF2\u5B9A\u4F4D\u5230\u51BB\u7ED3\u9009\u533A\uFF08" + (locator.type === "xlsx" ? locator.sheet + "!" + locator.range : locator.type === "pptx" ? "\u7B2C" + locator.slide + "\u9875 " + (locator.object || locator.text || "") : "Word \u9009\u533A") + "\uFF09");
  });
  const refreshExternalEditSessions = async () => {
    if (!documentRef.current) return;
    const result = await api("external-edit/status?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setExtSessions(result.sessions || []);
  };
  const recoverExternalSession = (row) => act(async () => {
    await api("external-edit/recover", { id: row.id });
    await refreshExternalEditSessions();
    await open(documentRef.current.id, true);
    if (alive.current) setNotice("\u5DF2\u6062\u590D\u4F1A\u8BDD\uFF1A\u53EA\u8F7D\u5165\u5DF2\u4FDD\u5B58\u5185\u5BB9\uFF1B\u526F\u672C\u4E2D\u5C1A\u672A\u56DE\u5E93\u7684\u4FEE\u6539\u4ECD\u7531\u89C2\u5BDF\u5668\u7EE7\u7EED\u63A5\u7BA1");
  });
  const discardExternalSession = (row) => act(async () => {
    await api("external-edit/finish", { id: row.id, discard: true });
    await refreshExternalEditSessions();
    if (alive.current) setNotice("\u5DF2\u4E22\u5F03\u5916\u90E8\u7F16\u8F91\u526F\u672C\uFF08\u6587\u6863\u7248\u672C\u4E0D\u53D7\u5F71\u54CD\uFF09");
  });
  const downloadOriginal = (documentId) => act(async () => {
    const result = await fetchDocxOpen(documentId);
    const blob = new Blob([fromBase64(result.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = result.filename || (documentRef.current?.title || "\u6587\u4E66") + ".docx";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setNotice("\u5DF2\u4E0B\u8F7D\u73B0\u539F\u4EF6 " + (result.filename || documentId));
  });
  const retryEditorMount = () => act(async () => {
    if (!editorFailure || !editorFailure.documentId) throw new Error("\u6CA1\u6709\u53EF\u91CD\u8BD5\u7684\u6587\u4E66");
    await open(editorFailure.documentId, false);
  });
  async function receive() {
    if (!editor.current || !documentRef.current || operation.current || savePromise.current) return;
    operation.current = true;
    try {
      const result = await api("docx/changes?documentId=" + encodeURIComponent(documentRef.current.id) + "&after=" + encodeURIComponent(cursor.current));
      const incomingRevision = Math.max(documentRef.current.revision, result.revision || 0, ...(result.items || []).map((row) => Number(row.revision) || 0));
      if (incomingRevision > documentRef.current.revision) {
        if (dirtyRef.current) {
          setExternalRevision(incomingRevision);
          setError("Agent \u5DF2\u4FDD\u5B58\u66F4\u65B0\u7248\u672C\u3002\u672C\u5730\u8FD8\u6709\u672A\u4FDD\u5B58\u7F16\u8F91\uFF0C\u53EF\u300C\u53E6\u5B58\u4E3A\u526F\u672C\u300D\u4FDD\u7559\u672C\u5730\u5185\u5BB9\uFF0C\u6216\u8F7D\u5165\u6700\u65B0\u7248\u672C\u3002");
        } else await open(documentRef.current.id);
        refreshRenditions().catch(() => {
        });
      }
      for (const row of result.items || []) {
        if (!alive.current) return;
        setProposals((rows) => [...rows.filter((old) => old.id !== row.id), row]);
      }
      if (result.cursor !== void 0) cursor.current = result.cursor;
      refreshServiceProposals().catch(() => {
      });
    } finally {
      operation.current = false;
    }
  }
  useEffect6(() => {
    alive.current = true;
    refreshStaged().catch((failure) => {
      if (alive.current) setError(failure.message);
    });
    refreshTemplates().catch((failure) => {
      if (alive.current) setError(failure.message);
    });
    refreshOffice().catch(() => {
      if (alive.current) setOffice({ candidates: [], counts: { available: 0, available_unverified: 0, incompatible: 0 }, reason: "LibreOffice \u68C0\u6D4B\u4E0D\u53EF\u7528", download_url: "https://www.libreoffice.org/" });
    });
    const poll = setInterval(() => {
      receive().catch((failure) => {
        if (alive.current) setError(failure.message);
      });
    }, 500);
    const stagePoll = setInterval(() => {
      refreshStaged().catch(() => {
      });
    }, 2e3);
    const structuralPoll = setInterval(() => {
      refreshStructural().catch(() => {
      });
    }, 2e3);
    const ocrPoll = setInterval(() => {
      for (const id of [...runningOcr.current]) {
        api("ocr/status?id=" + encodeURIComponent(id)).then((result) => {
          if (!alive.current) return;
          if (result.job && result.job.status !== "running") runningOcr.current.delete(id);
          patchJob(id, { status: result.job?.status ?? "unknown" });
        }).catch(() => {
          runningOcr.current.delete(id);
        });
      }
    }, 2e3);
    const autosave = setInterval(() => {
      if (dirtyRef.current && !operation.current) save().catch((failure) => {
        if (alive.current) setError(failure.message);
      });
    }, 3e4);
    idleSave.current = scheduleIdleSave({
      isDirty: () => dirtyRef.current,
      isBusy: () => operation.current || Boolean(savePromise.current),
      save: () => save(),
      onError: (failure) => {
        if (alive.current) setError(failure.message);
      }
    });
    const blur = () => {
      if (dirtyRef.current && !operation.current) save().catch((failure) => {
        if (alive.current) setError(failure.message);
      });
    };
    const beforeUnload = (event) => {
      if (dirtyRef.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("blur", blur);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      alive.current = false;
      clearInterval(poll);
      clearInterval(stagePoll);
      clearInterval(structuralPoll);
      clearInterval(ocrPoll);
      clearInterval(autosave);
      if (idleSave.current) idleSave.current.cancel();
      if (salvageTimer.current) {
        clearTimeout(salvageTimer.current);
        salvageTimer.current = null;
      }
      salvagedBytes.current = null;
      window.removeEventListener("blur", blur);
      window.removeEventListener("beforeunload", beforeUnload);
      cancelCompare();
      invalidateDocxBytesCache(documentRef.current?.id);
      editor.current?.destroy();
    };
  }, []);
  async function decide(row, decision) {
    operation.current = true;
    try {
      for (const id of row.nativeIds || [row.id]) await editor.current.decide(id, decision);
      changed();
      await save();
      const sourceIds = [row.id, row.sourceIds?.wordIdInsert, row.sourceIds?.wordIdDelete, ...row.sourceIds?.wordIdOther || []];
      const candidates = proposals.filter((item) => item.id === row.proposalId || (item.changeIds || item.change_ids || []).some((id) => sourceIds.includes(String(id))));
      const proposal = candidates.length === 1 ? candidates[0] : void 0;
      if (proposal) {
        await api("docx/changes/ack", { documentId: documentRef.current.id, id: proposal.id, status: decision === "accept" ? "accepted" : "rejected", revision: documentRef.current.revision, changeIds: proposal.changeIds || proposal.change_ids });
        setProposals((rows) => rows.map((item) => item.id === proposal.id ? { ...item, status: decision === "accept" ? "accepted" : "rejected" } : item));
      }
      setHistory((rows) => [...rows, { ...row, decision }]);
    } finally {
      operation.current = false;
    }
  }
  const stageStatusText = (row) => ({ staged: "\u5F85\u89E3\u6790", ready: "\u89E3\u6790\u5B8C\u6210", error: "\u89E3\u6790\u5931\u8D25", committed: "\u5DF2\u91C7\u7EB3 \xB7 \u6765\u6E90 r" + row.material_revision, discarded: "\u5DF2\u88AB\u65B0\u4E0A\u4F20\u66FF\u6362" })[row.status] || row.status;
  const stageUpload = (file) => act(async () => {
    await api("templates/stage", { filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) });
    await refreshStaged();
  });
  const stageRetry = (row) => act(async () => {
    await api("templates/stage/retry", { id: row.id });
    await refreshStaged();
  });
  const stageRemove = (row) => act(async () => {
    await api("templates/stage/remove", { id: row.id });
    await refreshStaged();
  });
  const stageCommit = (row) => act(async () => {
    await api("templates/stage/commit", { id: row.id });
    await refreshStaged();
    await refreshTemplates();
  });
  const openOfficeDownload = () => {
    const url = office && office.download_url || "https://www.libreoffice.org/";
    if (window.dsGui && typeof window.dsGui.openExternal === "function") window.dsGui.openExternal(url);
    else window.open(url, "_blank", "noopener");
  };
  const localPathOf = (file) => {
    const path = window.dsGui && typeof window.dsGui.getLocalFilePath === "function" ? window.dsGui.getLocalFilePath(file) : null;
    if (!path) throw new Error("\u65E0\u6CD5\u53D6\u5F97\u672C\u673A\u6587\u4EF6\u8DEF\u5F84\uFF0C\u8BF7\u4ECE\u684C\u9762\u6587\u4EF6\u9009\u62E9\u5668\u9009\u62E9");
    return path;
  };
  const refreshEngines = () => api("ocr/engines").then((value) => {
    if (alive.current) setOcrEngines(value);
  });
  const patchJob = (id, patch) => setOcrJobs((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row));
  const startOcr = () => act(async () => {
    if (!ocrPaths.length) throw new Error("\u5148\u9009\u62E9\u8981\u89E3\u6790\u7684\u6587\u4EF6");
    const result = await api("ocr/start", { paths: ocrPaths, mode: ocrMode });
    runningOcr.current.add(result.job.id);
    if (alive.current) {
      setOcrJobs((rows) => [{ ...result.job, mode: ocrMode }, ...rows]);
      setNotice("OCR \u4F5C\u4E1A\u5DF2\u542F\u52A8 \xB7 " + result.job.id);
    }
  });
  const cancelOcr = (job) => act(async () => {
    const result = await api("ocr/cancel", { id: job.id });
    runningOcr.current.delete(job.id);
    patchJob(job.id, { status: result.status });
    setNotice("\u5DF2\u53D6\u6D88\u4F5C\u4E1A\uFF0C\u5DF2\u6210\u4EA7\u7269\u4FDD\u7559 \xB7 " + job.id);
  });
  const loadArtifacts = (job) => act(async () => {
    const result = await api("ocr/artifacts?id=" + encodeURIComponent(job.id));
    patchJob(job.id, { artifacts: result.files });
  });
  const downloadArtifact = (job, name) => act(async () => {
    const result = await api("ocr/artifacts?id=" + encodeURIComponent(job.id) + "&name=" + encodeURIComponent(name));
    const blob = new Blob([result.content], { type: /\.md$/i.test(name) ? "text/markdown" : "application/json" }), url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name.split("/").pop();
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  });
  const importDocling = (file) => act(async () => {
    const sourcePath = localPathOf(file);
    const stagedPath = await api("ocr/import-stage", { sourcePath });
    const report = await api("ocr/docling-import", { path: stagedPath.path });
    if (alive.current) {
      setDoclingReport(report);
      setNotice("Docling JSON \u5DF2\u5BFC\u5165 \xB7 \u6BB5\u843D " + report.paragraph_count + " \xB7 \u56FE " + report.image_count);
    }
  });
  const exportPdf = () => act(async () => {
    if (!editor.current || !documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (dirtyRef.current) await save();
    const entry = documentRef.current;
    const bytes = await editor.current.save("PDF");
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })), anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (entry.title || "\u6587\u4E66").replace(/\.(docx|doc)$/i, "") + "-r" + entry.revision + ".pdf";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
    if (alive.current) setNotice("\u5DF2\u5BFC\u51FA PDF\uFF08\u7F16\u8F91\u5668\u539F\u94FE\uFF0C\u6240\u89C1\u5373\u6240\u5F97\uFF09\xB7 \u6765\u6E90\u7248\u672C r" + entry.revision);
  });
  const exportPdfArchive = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!pdfArchive.pdfa && !pdfArchive.tagged) throw new Error("\u5148\u52FE\u9009 PDF/A-2b \u6216 tagged\uFF08\u666E\u901A PDF \u7528\u300C\u5BFC\u51FA PDF\u300D\uFF09");
    if (dirtyRef.current) await save();
    const entry = documentRef.current;
    const result = await api("documents/pdf-export", { documentId: entry.id, expected_revision: entry.revision, pdfa: pdfArchive.pdfa, tagged: pdfArchive.tagged });
    await downloadRendition({ revision: result.revision, kind: result.kind });
    await refreshRenditions();
    if (alive.current) setNotice("\u5DF2\u5BFC\u51FA " + (pdfArchive.pdfa ? "PDF/A-2b" : "") + (pdfArchive.pdfa && pdfArchive.tagged ? "+" : "") + (pdfArchive.tagged ? "tagged" : "") + " PDF \xB7 \u6765\u6E90\u7248\u672C r" + result.revision + " \xB7 \u5F15\u64CE " + (result.engine || "LibreOffice"));
  });
  const retryRendition = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("documents/pdf-export", {
      documentId: documentRef.current.id,
      revision: row.revision,
      pdfa: String(row.kind).includes("pdf-a"),
      tagged: String(row.kind).includes("tagged")
    });
    await refreshRenditions();
    if (alive.current) setNotice("PDF \u6D3E\u751F\u91CD\u8BD5\u6210\u529F \xB7 \u7248\u672C r" + result.revision + "\uFF08" + result.kind + "\uFF09");
  });
  const renditionLabel = (kind) => ({ "pdf": "\u666E\u901A PDF", "pdf-a": "PDF/A-2b", "pdf-tagged": "tagged PDF", "pdf-a+tagged": "PDF/A-2b+tagged", "doc-source": "\u539F .doc \u6765\u6E90" })[kind] || kind;
  const refreshAnnotations = async () => {
    if (!documentRef.current) return;
    const result = await api("annotations/list?documentId=" + encodeURIComponent(documentRef.current.id));
    if (alive.current) setAnn((state2) => ({ ...state2, items: result.items || [], structural: result.structural && result.structural.groups || [] }));
  };
  const round2 = (value) => Math.round(value * 100) / 100;
  const loadAnnotationPage = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("annotations/region-image?documentId=" + encodeURIComponent(documentRef.current.id) + "&page=" + ann.page);
    if (alive.current) setAnn((state2) => ({ ...state2, pageUrl: "data:image/png;base64," + result.image_base64, pageSource: result.source, region: null, box: null, boxPt: null }));
    await refreshAnnotations();
  });
  const annotationPoint = (img, event) => {
    const rect = img.getBoundingClientRect();
    return { x: Math.min(Math.max(event.clientX - rect.left, 0), rect.width) / rect.width, y: Math.min(Math.max(event.clientY - rect.top, 0), rect.height) / rect.height };
  };
  const annotationMove = (event) => {
    if (!ann.drawing) return;
    const point = annotationPoint(event.currentTarget, event);
    const drawing = ann.drawing;
    setAnn((state2) => ({ ...state2, box: { left: Math.min(drawing.x, point.x), top: Math.min(drawing.y, point.y), width: Math.abs(point.x - drawing.x), height: Math.abs(point.y - drawing.y) } }));
  };
  const annotationStart = (event) => {
    const point = annotationPoint(event.currentTarget, event);
    setAnn((state2) => ({ ...state2, drawing: point, box: null, boxPt: null }));
  };
  const annotationEnd = (event) => {
    if (!ann.drawing) return;
    const point = annotationPoint(event.currentTarget, event);
    const drawing = ann.drawing;
    const source = ann.pageSource;
    const box = { left: Math.min(drawing.x, point.x), top: Math.min(drawing.y, point.y), width: Math.abs(point.x - drawing.x), height: Math.abs(point.y - drawing.y) };
    const boxPt = source ? [round2(box.left * source.page_width), round2(box.top * source.page_height), round2((box.left + box.width) * source.page_width), round2((box.top + box.height) * source.page_height)] : null;
    setAnn((state2) => ({ ...state2, drawing: null, box, boxPt }));
  };
  const saveUserNote = () => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (!ann.boxPt) throw new Error("\u5148\u5728\u9875\u9762\u56FE\u4E0A\u6846\u9009\u4E00\u4E2A\u533A\u57DF");
    const result = await api("annotations/create", { documentId: documentRef.current.id, page: ann.page, bbox: ann.boxPt });
    await refreshAnnotations();
    if (alive.current) setNotice("\u5DF2\u4FDD\u5B58\u7528\u6237\u6CE8 " + result.annotation.annotation_id + " \xB7 \u7248\u672C r" + result.annotation.revision + " \xB7 \u9009\u533A " + JSON.stringify(result.annotation.bbox));
  });
  const viewRegionImage = (row) => act(async () => {
    if (!documentRef.current) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const result = await api("annotations/region-image?documentId=" + encodeURIComponent(documentRef.current.id) + "&revision=" + row.revision + "&annotationId=" + encodeURIComponent(row.annotation_id));
    if (alive.current) setAnn((state2) => ({ ...state2, region: result.images ? { empty: true, row } : { url: "data:image/png;base64," + result.image_base64, source: result.source } }));
  });
  const regionLocator = (source) => source ? "\u6765\u6E90 r" + source.revision + " \xB7 \u7B2C " + source.page + " \u9875 \xB7 \u9009\u533A [" + (source.bbox || []).join(", ") + "]" + (source.parser_version ? " \xB7 \u89E3\u6790 " + source.parser_version : " \xB7 \u7528\u6237\u6CE8") : "";
  const button5 = (text2, callback, props = {}) => h7("button", { type: "button", disabled: busy, onClick: callback, ...props }, text2);
  const before = (row) => row.deletedText ?? row.replacement?.deleted?.excerpt ?? "";
  const after = (row) => row.insertedText ?? row.replacement?.inserted?.excerpt ?? "";
  const reviewRows = groupAgentChanges(native, proposals);
  const resolvedRows = [...history, ...proposals.filter((row) => ["accepted", "rejected"].includes(row.status) && !history.some((item) => item.proposalId === row.id)).map((row) => ({ id: "resolved-" + row.id, author: row.author, deletedText: row.before, insertedText: row.after, paragraphIndex: row.paragraphIndex, baseRevision: row.base_revision ?? row.revision, decision: row.status === "accepted" ? "accept" : "reject" }))];
  const verdictLabels = { accept: "\u5EFA\u8BAE\u63A5\u53D7", review: "\u5F85\u5BA1", reject: "\u5EFA\u8BAE\u62D2\u7EDD" };
  const verdictStyles = { accept: "#1a7f37", review: "#8a6d3b", reject: "var(--ds-danger)" };
  const triageBadgeFor = (row) => {
    const proposal = proposals.find((item) => item.id === row.proposalId);
    const ids = (proposal && (proposal.changeIds || proposal.change_ids) || []).map(String);
    const mark = ids.map((id) => triageMarks.get(id)).find(Boolean);
    if (!mark) return null;
    return h7(
      "button",
      {
        type: "button",
        "data-triage-verdict": mark.verdict,
        title: mark.reason || "cases \u5206\u8BCA\u7ED3\u8BBA",
        onClick: openTriageReview,
        style: { border: "1px solid " + (verdictStyles[mark.verdict] || "var(--ds-border)"), color: verdictStyles[mark.verdict] || "inherit", borderRadius: 4, padding: "0 6px", fontSize: 12, marginLeft: 8, cursor: "pointer" }
      },
      "AI:" + (verdictLabels[mark.verdict] || mark.verdict)
    );
  };
  const cardLocation = (row) => {
    const parts = [];
    if (row.paragraphIndex != null && row.paragraphIndex >= 0) parts.push("\u7B2C " + (row.paragraphIndex + 1) + " \u6BB5");
    const rev = row.baseRevision ?? current?.revision;
    if (rev != null) parts.push("\u57FA\u4E8E\u7248\u672C " + rev);
    return parts.join(" \xB7 ");
  };
  const visibleReviewRows = authorFilter === "" ? reviewRows : reviewRows.filter((row) => (row.author || "\u672A\u8BB0\u4F5C\u8005") === authorFilter);
  const proposalKeyOf = (row) => row.proposalId || row.id;
  const stateLabelOf = (row, resolved) => {
    if (!resolved) return "\u5F85\u5BA1\u9605";
    if (row.proposalId !== void 0) return row.decision === "accept" ? "\u5DF2\u63A5\u53D7\uFF08\u539F\u751F\uFF09" : "\u5DF2\u62D2\u7EDD\uFF08\u539F\u751F\uFF09";
    return row.decision === "accept" ? "\u5DF2\u5E94\u7528\u5F85\u5BA1\u9605" : "\u5DF2\u62D2\u7EDD";
  };
  const feedbackMarkOf = (row) => {
    const marks = [];
    if (redlineFeedback[proposalKeyOf(row)] === "saved") marks.push(h7("span", { key: "fb", "data-feedback-saved": "1" }, "\xB7 \u53CD\u9988\u5DF2\u4FDD\u5B58"));
    if (redlineFeedback[proposalKeyOf(row)] === "unsaved") marks.push(h7("span", { key: "fb", "data-feedback-unsaved": "1", style: { color: "var(--ds-danger)" } }, "\xB7 \u53CD\u9988\u672A\u4FDD\u5B58"));
    if (redlineFeedback[proposalKeyOf(row) + ":note"] === "saved") marks.push(h7("span", { key: "nt", "data-note-saved": "1" }, "\xB7 \u5907\u6CE8\u5DF2\u4FDD\u5B58"));
    if (redlineFeedback[proposalKeyOf(row) + ":note"] === "unsaved") marks.push(h7("span", { key: "nt", "data-note-unsaved": "1", style: { color: "var(--ds-danger)" } }, "\xB7 \u5907\u6CE8\u672A\u4FDD\u5B58"));
    return marks;
  };
  const card = (row, resolved) => h7(
    "article",
    { className: "jd-change", key: row.id, "data-change-id": row.id, "data-author": row.author || "\u672A\u8BB0\u4F5C\u8005", "data-paragraph-index": row.paragraphIndex ?? "", "data-base-revision": row.baseRevision ?? current?.revision ?? "", "data-card-state": stateLabelOf(row, resolved) },
    h7("div", { className: "jd-change-meta" }, h7("strong", null, row.author || "\u539F\u6587\u4FEE\u8BA2"), h7("span", null, stateLabelOf(row, resolved)), triageBadgeFor(row), ...feedbackMarkOf(row)),
    cardLocation(row) && h7("div", { className: "jd-change-loc" }, cardLocation(row)),
    // P03-W04（G012）：四字段明细行——author/type/text(date 由行带) 缺失显示未记录。
    (row.author || row.type || row.date) && h7("div", { className: "jd-change-detail" }, "\u4F5C\u8005 " + (row.author || "\u672A\u8BB0\u5F55") + " \xB7 " + ({ ins: "\u63D2\u5165", del: "\u5220\u9664", insertion: "\u63D2\u5165", deletion: "\u5220\u9664", formatting: "\u683C\u5F0F" }[row.type] || (row.type || "\u7C7B\u578B\u672A\u8BB0\u5F55")) + " \xB7 \u65E5\u671F " + (row.date || "\u672A\u8BB0\u5F55")),
    h7("div", { className: "jd-before" }, h7("small", null, "\u4FEE\u6539\u524D"), h7("p", null, before(row) || (row.type === "insert" ? "\uFF08\u63D2\u5165\uFF09" : "\uFF08\u683C\u5F0F\u6216\u7ED3\u6784\u4FEE\u8BA2\uFF09"))),
    // P03-W10（U0298）：修改后建议可编辑（textarea；编辑值按卡分键保存，编辑后
    // 应用用编辑后文本；重生成不覆盖律师编辑——重生成只写本卡键）。
    h7(
      "div",
      { className: "jd-after" },
      h7("small", null, "\u4FEE\u6539\u540E\uFF08\u53EF\u7F16\u8F91\u5EFA\u8BAE\uFF09"),
      resolved ? h7("p", null, after(row) || (row.type === "delete" ? "\uFF08\u5220\u9664\uFF09" : row.excerpt || "\uFF08\u683C\u5F0F\u6216\u7ED3\u6784\u4FEE\u8BA2\uFF09")) : h7("textarea", {
        "data-proposal-edit": proposalKeyOf(row),
        value: redlineEdits[proposalKeyOf(row)] ?? after(row) ?? "",
        rows: Math.min(6, Math.max(2, Math.ceil(((redlineEdits[proposalKeyOf(row)] ?? after(row) ?? "").length || 1) / 40))),
        onChange: (event) => setRedlineEdits((state2) => ({ ...state2, [proposalKeyOf(row)]: event.target.value })),
        style: { width: "100%", font: "inherit", padding: 6 }
      })
    ),
    // P03-W10（A0144）：内部备注输入与质量反馈（👍/👎 只反馈不处置；dislike 不自动
    // reject 原件；保存失败显示未保存）。
    !resolved && h7(
      "div",
      { className: "jd-cr-row" },
      h7("input", {
        type: "text",
        "data-card-note": proposalKeyOf(row),
        placeholder: "\u5185\u90E8\u5907\u6CE8\uFF08\u4E0D\u8FDB\u5916\u53D1\u4EF6\uFF09",
        value: cardNote[proposalKeyOf(row)] ?? "",
        onChange: (event) => setCardNote((state2) => ({ ...state2, [proposalKeyOf(row)]: event.target.value })),
        style: { flex: 1 }
      }),
      h7("button", { type: "button", disabled: busy, "data-card-note-save": "1", onClick: () => act(() => saveCardNote(row)) }, "\u5B58\u5907\u6CE8"),
      h7("button", { type: "button", disabled: busy, "data-card-feedback-like": "1", title: "\u8D28\u91CF\u53CD\u9988\uFF08\u4E0D\u6539\u53D8\u4FEE\u8BA2\u72B6\u6001\uFF09", onClick: () => act(() => sendCardFeedback(row, "like")) }, "\u{1F44D}"),
      h7("button", { type: "button", disabled: busy, "data-card-feedback-dislike": "1", title: "\u8D28\u91CF\u53CD\u9988\uFF08\u4E0D\u6539\u53D8\u4FEE\u8BA2\u72B6\u6001\uFF1B\u4E0D\u81EA\u52A8\u62D2\u7EDD\uFF09", onClick: () => act(() => sendCardFeedback(row, "dislike")) }, "\u{1F44E}")
    ),
    !resolved && h7(
      "div",
      { className: "jd-actions" },
      button5("\u5B9A\u4F4D", () => act(() => {
        if (before(row)) return locateProposalText(row);
        return editor.current.locate(row.nativeIds?.at(-1) || row.id);
      })),
      button5("\u6539\u540E\u5E94\u7528\uFF08\u5199\u72EC\u7ACB\u4FEE\u8BA2\uFF09", () => applyProposalRedline(row), { "data-card-apply-redline": "1" }),
      button5("\u91CD\u751F\u6210\u5EFA\u8BAE", () => regenProposal(row), { "data-card-regen": "1" }),
      button5("\u5B58\u4E3A\u6761\u6B3E", () => saveAsClauseCard(row), { "data-card-save-clause": "1" }),
      button5("\u63A5\u53D7", () => act(() => decide(row, "accept"))),
      button5("\u62D2\u7EDD", () => act(() => decide(row, "reject")))
    ),
    !resolved && clauseSaved && row === visibleReviewRows[0] && h7(
      "div",
      { className: "jd-cr-row", "data-clause-saved": clauseSaved.clauseKey || "1" },
      h7("span", { className: "jd-muted" }, "\u5DF2\u5B58\u6761\u6B3E " + (clauseSaved.clauseKey || "") + "\uFF08r" + (clauseSaved.sourceRevision ?? "?") + "\uFF09"),
      h7("button", { type: "button", disabled: busy, "data-clause-append-playbook": "1", onClick: () => appendClauseToPlaybook(clauseSaved) }, "\u8FFD\u52A0 playbook")
    )
  );
  const executeIntentChip = (chip) => act(async () => {
    const entry = documentRef.current;
    if (!entry) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    if (chip.action === "ask") {
      if (alive.current) setNotice("\u6A21\u7CCA\u63D0\u95EE\u4FDD\u6301 ask\uFF1A\u8BF7\u76F4\u63A5\u5728\u8F93\u5165\u6846\u53D1\u9001\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u6267\u884C\u4EFB\u4F55\u52A8\u4F5C\u3002");
      return;
    }
    if (chip.action === "accept") {
      const enumerated = await api("docx/tracked-changes?documentId=" + encodeURIComponent(entry.id));
      const ids = (enumerated.items || []).map((item) => String(item.id));
      if (!ids.length) throw new Error("\u5F53\u524D\u6CA1\u6709\u5F85\u51B3\u4FEE\u8BA2\u53EF\u63A5\u53D7");
      const result = await api("docx/decide", { document_id: entry.id, expected_revision: entry.revision, action: "accept", change_ids: ids });
      await refreshTracked();
      if (alive.current) setNotice("\u5DF2\u6309\u660E\u786E\u6279\u6B21\u63A5\u53D7\u4FEE\u8BA2\uFF08" + ids.length + " \u9879\uFF09\xB7 r" + result.revision);
      return;
    }
    if (chip.action === "cleanCopy") {
      const result = await api("review/revisions", { text: String(entry.content || ""), edits: [], author: "Juscite \u6E05\u6D01\u526F\u672C" });
      const bytes = fromBase64(result.base64 || "");
      const url = URL.createObjectURL(new Blob([bytes], { type: MIME })), anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = result.filename || "\u6E05\u6D01\u526F\u672C.docx";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1e3);
      if (alive.current) setNotice("\u5DF2\u5BFC\u51FA\u6E05\u6D01\u526F\u672C\uFF08\u672A\u6539\u52A8\u539F\u4EF6\uFF09\uFF1A" + (result.filename || "\u6E05\u6D01\u526F\u672C.docx"));
      return;
    }
    if (typeof onAskAgent !== "function") throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD");
    const request = intentChipRequest(chip, { documentId: entry.id, revision: entry.revision, text: agentRequest });
    await onAskAgent(request);
    if (chip.action === "edit") {
      await refreshTracked().catch(() => {
      });
      if (alive.current) setNotice("\u5DF2\u628A\u4FEE\u6539\u610F\u56FE\u63D0\u4EA4 docx_edit\uFF08\u9700\u5728\u4FEE\u8BA2\u5BA1\u9605\u6838\u5BF9/\u62D2\u7EDD\uFF09");
    } else if (chip.action === "navigate") {
      if (alive.current) setNotice("\u5DF2\u63D0\u4EA4\u5B9A\u4F4D\uFF08docx_read\uFF0C\u53EA\u8BFB\uFF09");
    } else if (alive.current) setNotice("\u5DF2\u63D0\u4EA4\u6279\u6CE8\u610F\u56FE\uFF08markup \u56DE\u590D\uFF0C\u4E0D\u6539\u6B63\u6587\uFF09");
  });
  const locateSection = (section) => act(async () => {
    if (!editor.current?.nativeApi) throw new Error("\u5148\u6253\u5F00\u6587\u4E66");
    const query = String(section.quote || section.title || "").trim();
    if (!query) throw new Error("\u8BE5\u5206\u6BB5\u6CA1\u6709\u53EF\u5B9A\u4F4D\u7684\u539F\u6587");
    const located = findRanges(editor.current.nativeApi, query);
    if (located.status !== "found") {
      throw new Error(located.status === "ambiguous" ? "\u539F\u6587\u51FA\u73B0 " + located.candidates.length + " \u5904\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF08\u4E0D\u9009\u9996\u9879\uFF09" : "\u539F\u6587\u672A\u627E\u5230");
    }
    if (typeof located.range?.Select === "function") located.range.Select();
    if (alive.current) setNotice("\u5DF2\u5B9A\u4F4D\u5206\u6BB5 #" + (section.seq + 1) + " \xB7 " + section.title + "\uFF08r" + section.baseRevision + "\uFF09");
  });
  const p04w12LocateText = (quote) => {
    if (!editor.current?.nativeApi) return { status: "limit", reason: "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA\uFF08\u5148\u6253\u5F00\u6587\u4E66\uFF09" };
    const query = String(quote ?? "").trim();
    if (!query) return { status: "not_found", reason: "\u8BE5\u53D1\u73B0\u6CA1\u6709\u53EF\u5B9A\u4F4D\u539F\u6587" };
    const located = findRanges(editor.current.nativeApi, query);
    if (located.status === "found") {
      if (typeof located.range?.Select === "function") located.range.Select();
      return { status: "found" };
    }
    return located.status === "ambiguous" ? { status: "ambiguous", reason: "\u539F\u6587\u51FA\u73B0 " + located.candidates.length + " \u5904\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF08\u4E0D\u9009\u9996\u9879\uFF09" } : { status: "not_found", reason: "\u539F\u6587\u672A\u627E\u5230" };
  };
  return h7(
    "main",
    { className: "jd-page" },
    h7(
      "header",
      { className: "jd-header" },
      h7("div", null, h7("h1", null, "\u6587\u4E66\u8D77\u8349"), h7(DocsStats, { documents }), h7("p", null, current ? current.title + " \xB7 \u7248\u672C " + current.revision + (dirty ? " \xB7 \u5C1A\u672A\u4FDD\u5B58" : " \xB7 \u5DF2\u4FDD\u5B58") : "\u6253\u5F00 DOCX\uFF0C\u5728\u539F\u6587\u4E2D\u7F16\u8F91\u5E76\u9010\u9879\u5BA1\u9605 Agent \u4FEE\u6539\u3002")),
      h7(
        "div",
        { className: "jd-actions" },
        button5("\u5BFC\u5165 DOCX/DOC", () => fileInput.current.click()),
        button5("\u4FDD\u5B58", () => act(save), { disabled: busy || !current }),
        h7("input", { type: "text", value: downloadAs, disabled: busy || !current, placeholder: "\u672C\u6B21\u4E0B\u8F7D\u540D\uFF08\u53EF\u9009\uFF09", "aria-label": "\u672C\u6B21\u4E0B\u8F7D\u540D", style: { width: 160 }, onChange: (event) => setDownloadAs(event.target.value) }),
        button5("\u4E0B\u8F7D DOCX", () => act(async () => {
          const bytes = await editor.current.save();
          const stem = (current.title || "\u6587\u4E66").replace(/\.(docx|doc|pdf|xlsx)$/i, "");
          const explicit = downloadAs.trim();
          let name;
          if (explicit !== "") name = explicit.toLowerCase().endsWith(".docx") ? explicit : explicit + ".docx";
          else if (dirtyRef.current) name = stem + "\uFF08\u672A\u4FDD\u5B58\uFF09.docx";
          else {
            const opened = await fetchDocxOpen(current.id, current.revision).catch(() => null);
            name = opened && opened.filename || stem + " [Edited V" + current.revision + "].docx";
          }
          const url = URL.createObjectURL(new Blob([bytes], { type: MIME })), anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = name;
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 1e3);
        }), { disabled: busy || !current }),
        button5("\u5BFC\u51FA PDF", () => exportPdf(), { disabled: busy || !current }),
        button5("\u5BF9\u6BD4\u53C2\u8003\u7248\u672C", () => act(compareReference), { disabled: busy || !current }),
        button5("\u683C\u5F0F\u89C4\u8303\u5316", () => act(pickReferenceFormat), { disabled: busy || !current }),
        // P04-W11：规则库入口——在本页内渲染 PlaybookPage（导入指南编译/运行审查/规则簿生成）。
        button5("\u89C4\u5219\u5E93", () => setShowPlaybooks((value) => !value), { "aria-pressed": showPlaybooks }),
        // P04-W12：校对/质量审查/对抗评估三入口（报告独立附件；采纳才走 tracked 面）。
        button5("\u6821\u5BF9", () => setShowProofread((value) => !value), { "aria-pressed": showProofread, disabled: busy || !current }),
        button5("\u8D28\u91CF\u5BA1\u67E5", () => setShowQualityReview((value) => !value), { "aria-pressed": showQualityReview, disabled: busy || !current }),
        button5("\u5BF9\u6297\u8BC4\u4F30", () => setShowAdversarial((value) => !value), { "aria-pressed": showAdversarial, disabled: busy || !current }),
        // P09-W05：PPTX 方法入口（A0945）与选区冻结/发聊天附件（A0100）
        button5("PPTX \u65B9\u6CD5", () => setShowPptxMethod((value) => !value), { "aria-pressed": showPptxMethod }),
        button5("\u51BB\u7ED3\u9009\u533A\u5E76\u53D1\u9001", () => freezeSelectionAndAttach(), { disabled: busy || !current })
      )
    ),
    h7("input", { type: "file", accept: ".docx", ref: compareInput, hidden: true, onChange: (event) => {
      const file = event.target.files[0];
      if (file) runCompare(file);
      event.target.value = "";
    } }),
    // P03-W50：格式规范化参考件选择（选件即预览对齐目标→确认调 /format/reference）。
    h7("input", { type: "file", accept: ".docx", ref: refFormatInput, hidden: true, onChange: (event) => {
      const file = event.target.files[0];
      if (file) runReferenceFormat(file);
      event.target.value = "";
    } }),
    h7("input", { type: "file", accept: ".doc,.docx,.xlsx,.pptx", ref: fileInput, hidden: true, onChange: (event) => {
      const file = event.target.files[0];
      if (file) act(async () => {
        if (dirtyRef.current) await save();
        const result = await api("docx/import", { filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) });
        await refresh();
        const upKind = officeKindOf(file.name);
        await open(result.document.id, false, void 0, /\.doc$/i.test(file.name) ? "\u5DF2\u6253\u5F00 .doc \u8F6C\u6362\u7684\u5DE5\u4F5C\u526F\u672C\uFF08\u539F DOC \u6765\u6E90\u4FDD\u7559\uFF0C\u89C1 PDF \u6D3E\u751F\u533A\uFF09" : upKind === "docx" ? "\u5DF2\u6253\u5F00\u539F DOCX" : "\u5DF2\u6253\u5F00 " + upKind.toUpperCase() + "\uFF08" + OFFICE_LABELS[upKind] + " \u7F16\u8F91\uFF09");
      });
      event.target.value = "";
    } }),
    h7(ActionsPanel, { key: caseId, libraryId: caseId, api, documents, refresh, open }),
    caseId && h7(
      "details",
      null,
      h7("summary", null, "\u672C\u6848\u6587\u4E66\u64CD\u4F5C"),
      documents.filter((row) => row.case_id === caseId).map((row) => h7(
        "label",
        { key: row.id, style: { display: "block" } },
        h7("input", { type: "checkbox", checked: batchIds.includes(row.id), disabled: busy, onChange: (event) => {
          const checked = event.target.checked;
          setBatchIds((ids) => checked ? [...ids, row.id] : ids.filter((id) => id !== row.id));
          setComparisonPage(null);
          setBatchResult(null);
        } }),
        row.title + " \xB7 V" + row.revision
      )),
      h7("label", null, "\u6253\u5305\u6A21\u5F0F ", h7(
        "select",
        { value: zipMode, onChange: (event) => {
          setZipMode(event.target.value);
          setBatchResult(null);
        } },
        h7("option", { value: "partial" }, "\u4FDD\u7559\u6210\u529F\u9879"),
        h7("option", { value: "atomic" }, "\u5168\u90E8\u6210\u529F\u624D\u6253\u5305")
      )),
      button5("\u6253\u5305\u4E0B\u8F7D", batchZip, { disabled: busy || !selectedBatch().length }),
      button5("\u6BD4\u8F83\u6240\u9009\u7248\u672C", () => compareSelected(), { disabled: busy || selectedBatch().length !== 2 }),
      batchResult && h7(
        "div",
        { "aria-live": "polite" },
        Object.entries(batchResult.manifest).map(([kind, rows]) => h7(
          "section",
          { key: kind },
          h7("strong", null, { included: "\u5DF2\u5165\u5305", failed: "\u5931\u8D25", denied: "\u62D2\u7EDD" }[kind] + " " + rows.length),
          rows.map((row) => h7("p", { key: row.request_index }, row.filename || row.document_id, row.reason ? " \xB7 " + row.reason : ""))
        )),
        batchResult.manifest.failed.length > 0 && button5("\u91CD\u9009\u5931\u8D25\u9879", () => {
          setBatchIds([...new Set(batchResult.manifest.failed.map((row) => row.document_id))]);
          zipRequest.current = null;
        }, { disabled: busy }),
        batchResult.ok && typeof window.dsGui?.downloadDocumentZip === "function" && button5("\u4FDD\u5B58 ZIP \u5230\u672C\u673A", () => act(async () => {
          const result = await window.dsGui.downloadDocumentZip(caseId, batchResult.downloadId);
          if (result.ok) setNotice("\u5DF2\u4FDD\u5B58 ZIP");
        }), { disabled: busy })
      ),
      comparisonPage && h7(
        "div",
        { "aria-live": "polite" },
        h7("strong", null, "\u6BD4\u8F83\u7ED3\u679C \xB7 \u5171 " + comparisonPage.total + " \u9879"),
        comparisonPage.outcomes.map((row) => h7("p", { key: row.id }, row.id + " \xB7 " + row.kind + " \xB7 " + [row.before, row.after, row.text].filter(Boolean).join(" \u2192 ") + (row.notShown ? "\uFF08\u672A\u663E\u793A\u5168\u6587\uFF09" : ""))),
        comparisonPage.nextCursor !== null && button5("\u4E0B\u4E00\u9875", () => compareSelected(comparisonPage.nextCursor), { disabled: busy })
      ),
      current?.case_id === caseId && h7(
        "fieldset",
        null,
        h7("legend", null, "\u5F53\u524D\u6587\u4E66"),
        h7("label", null, "\u4EFD\u6570 ", h7("input", { type: "number", min: 1, max: 20, value: copyCount, onChange: (event) => setCopyCount(event.target.value) })),
        h7("label", null, "\u526F\u672C\u540D\u79F0 ", h7("input", { value: copyTitle, onChange: (event) => setCopyTitle(event.target.value) })),
        button5("\u590D\u5236\u672C\u6587\u4E66", copyCurrent, { disabled: busy || !Number.isInteger(Number(copyCount)) || Number(copyCount) < 1 || Number(copyCount) > 20 }),
        copyResponse && h7(
          "div",
          null,
          h7("p", null, "\u5DF2\u590D\u5236 " + copyResponse.count + " / " + copyResponse.requested),
          copyResponse.created.map((row) => h7("p", { key: row.document_id }, row.title + " \xB7 " + row.document_id)),
          copyResponse.failed.map((row) => h7("p", { key: row.filename }, row.filename + " \xB7 " + row.error))
        ),
        h7("input", { type: "file", accept: ".docx", hidden: true, ref: replacementInput, onChange: (event) => {
          const file = event.target.files[0];
          event.target.value = "";
          if (file) replaceCurrent(file);
        } }),
        button5("\u6574\u6863\u66FF\u6362", () => replacementInput.current?.click(), { disabled: busy || dirty }),
        button5("\u5728\u5149\u6807\u5904\u63D2\u5165 DOCX", () => setNotice("\u5F53\u524D\u7F16\u8F91\u5668\u672A\u63D0\u4F9B\u6574\u5305 DOCX \u5149\u6807\u63D2\u5165\u3002\u53EF\u7528\u300C\u4E0B\u8F7D DOCX\u300D\u6216\u5BFC\u5165\u4E3A\u65B0\u6587\u4E66\u3002"), { disabled: busy })
      )
    ),
    h7(
      "div",
      { className: "jd-document-picker" },
      h7("label", null, "\u6587\u4E66 ", h7("select", { value: selected, disabled: busy, onChange: (event) => setSelected(event.target.value) }, h7("option", { value: "" }, "\u9009\u62E9\u5DF2\u767B\u8BB0\u7684\u6587\u4E66"), documents.filter((item) => item.source_mode === "text_only" || /\.(docx|xlsx|pptx)$/i.test(item.attachment_path || item.title || "") || item.docx_available).map((item) => h7(
        "option",
        { value: item.id, key: item.id },
        // P02-W54：列表带业务编号 / 角色（交付物·原材料）/ 生成状态（有原件·无原件）/ 同批来源。
        item.title + (item.display_no ? " \xB7 " + item.display_no : "") + (item.artifact_role === "deliverable" ? " \xB7 \u4EA4\u4ED8\u7269" : item.artifact_role === "source" ? " \xB7 \u539F\u6750\u6599" : "") + (item.source_mode === "text_only" ? " \xB7 \u65E0\u539F\u4EF6\uFF08\u6587\u672C\uFF09" : "") + (item.deliverable_batch ? " \xB7 \u6279 " + item.deliverable_batch : "")
      )))),
      button5("\u6253\u5F00", () => act(() => open(selected)), { disabled: busy || !selected }),
      current && h7("label", null, "\u7F16\u8F91\u65B9\u5F0F ", h7("select", { value: mode, disabled: busy, onChange: (event) => {
        const wanted = event.target.value;
        setMode(wanted);
        serializeTrackChanges(editor.current?.nativeApi, null, () => editor.current.setMode(wanted)).catch((failure) => {
          if (alive.current) setError(failure.message);
        });
      } }, h7("option", { value: "editing" }, "\u76F4\u63A5\u7F16\u8F91"), h7("option", { value: "suggesting" }, "\u4FEE\u8BA2\u6A21\u5F0F")))
    ),
    error && h7("p", { className: "jd-error", role: "alert" }, error),
    // P13-W157：编辑器挂载失败回退视图（具名缺项 + 重试/下载现原件/返回工作台）。
    editorFailure && renderEditorFailurePane({
      failure: { ...editorFailure, draftKept: Boolean(salvagedBytes.current && salvagedBytes.current.id === editorFailure.documentId) },
      busy,
      onRetry: () => retryEditorMount(),
      onDownloadOriginal: () => downloadOriginal(editorFailure.documentId),
      onExitToWorkspace: typeof onNavigateApplication === "function" ? () => onNavigateApplication(null) : null
    }),
    // P09-W05 A0100：编辑器不可用时明确只读提示，不假编辑成功（可下载现原件）。
    editorFailure && h7("p", { className: "jd-notice", role: "status", "data-readonly-fallback": "true" }, "\u7F16\u8F91\u5668\u4E0D\u53EF\u7528\uFF1A\u5F53\u524D\u6587\u4E66\u4EC5\u53EA\u8BFB\uFF08\u53EF\u4E0B\u8F7D\u73B0\u539F\u4EF6\uFF09\uFF0C\u672A\u8FDB\u5165\u7F16\u8F91\uFF0C\u4E0D\u5047\u79F0\u7F16\u8F91/\u4FDD\u5B58\u6210\u529F\u3002"),
    // P09-W05 A0945：PPTX 方法入口（内容取自 legal_document_formatting 技能新增节）。
    showPptxMethod && h7(
      "section",
      { className: "jd-stage", "aria-label": "PPTX \u65B9\u6CD5", "data-pptx-method": "true" },
      h7("h2", null, "PPTX \u65B9\u6CD5"),
      h7("pre", { style: { whiteSpace: "pre-wrap", font: "inherit", margin: 0 } }, PPTX_METHOD_GUIDE)
    ),
    // P09-W05 A0100：冻结选区卡（sheet+range / slide+object+sourceRevision / word 选区），可回跳核对。
    frozenSelection && h7(
      "section",
      { className: "jd-stage", "aria-label": "\u51BB\u7ED3\u9009\u533A", "data-frozen-selection": frozenSelection.locator?.type || "" },
      h7(
        "div",
        { className: "jd-stage-head" },
        h7("h2", null, "\u51BB\u7ED3\u9009\u533A"),
        h7("p", { className: "jd-muted" }, "\u6587\u4E66 r" + (frozenSelection.revision ?? "?") + " \xB7 locator " + JSON.stringify(frozenSelection.locator)),
        h7("div", { className: "jd-actions" }, button5("\u56DE\u8DF3\u5B9A\u4F4D", () => locateFrozenSelection(), { disabled: busy }))
      )
    ),
    externalRevision && h7("div", { className: "jd-actions" }, button5("\u53E6\u5B58\u4E3A\u526F\u672C", () => act(saveAsCopy)), button5("\u8F7D\u5165\u6700\u65B0\u7248\u672C " + externalRevision, () => {
      if (!dirtyRef.current || confirm("\u8F7D\u5165\u6700\u65B0\u7248\u672C\u4F1A\u653E\u5F03\u5C1A\u672A\u4FDD\u5B58\u7684\u672C\u5730\u7F16\u8F91\u3002\u8BF7\u5148\u4E0B\u8F7D DOCX \u4FDD\u7559\u526F\u672C\u3002\u786E\u8BA4\u8F7D\u5165\uFF1F")) act(() => open(documentRef.current.id, true));
    })),
    extSessions.length > 0 && recoveryPane({ sessions: extSessions, busy, onRecover: recoverExternalSession, onDiscard: discardExternalSession }),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    h7(
      "section",
      { className: "jd-stage", "aria-label": "\u6A21\u677F\u6682\u5B58" },
      office && !(office.candidates || []).some((row) => row.status === "available") && h7(
        "div",
        { className: "jd-office", role: "status" },
        h7("span", null, office.reason || "\u672A\u68C0\u6D4B\u5230\u53EF\u7528\u7684 LibreOffice"),
        button5("\u6253\u5F00\u5B98\u65B9\u4E0B\u8F7D\u9875", openOfficeDownload),
        h7("small", null, "DOC/XLS/PPT \u65E7\u683C\u5F0F\u8F6C\u6362\u9700\u8981\u672C\u673A LibreOffice\uFF1BPDF \u5BFC\u51FA\u4F18\u5148\u4F7F\u7528\u5185\u7F6E OnlyOffice \u5BFC\u51FA\u3002")
      ),
      h7(
        "div",
        { className: "jd-stage-head" },
        h7("h2", null, "\u6A21\u677F\u6682\u5B58 ", h7("span", null, staged.length)),
        h7("p", { className: "jd-muted" }, "\u4E0A\u4F20 .docx \u5148\u6682\u5B58\u89E3\u6790\uFF0C\u786E\u8BA4\u540E\u624D\u300C\u91C7\u7EB3\u4E3A\u6A21\u677F\u300D\uFF1B\u672A\u91C7\u7EB3\u7684\u4E0D\u4F1A\u8FDB\u5165\u6B63\u5F0F\u6A21\u677F\u5217\u8868\u3002"),
        button5("\u4E0A\u4F20\u6A21\u677F\u5230\u6682\u5B58\u533A", () => stageInput.current.click())
      ),
      staged.map((row) => h7(
        "article",
        { className: "jd-change", key: row.id },
        h7("div", { className: "jd-change-meta" }, h7("strong", null, row.file_name), h7("span", null, stageStatusText(row))),
        h7("p", { className: "jd-muted" }, (row.error_code ? row.error_code + " \xB7 " : "") + row.limits),
        (row.status === "error" || row.status === "ready") && h7(
          "div",
          { className: "jd-actions" },
          row.status === "error" && button5("\u91CD\u8BD5", () => stageRetry(row)),
          button5("\u79FB\u9664", () => stageRemove(row)),
          row.status === "ready" && button5("\u91C7\u7EB3\u4E3A\u6A21\u677F", () => stageCommit(row))
        )
      )),
      h7("h2", null, "\u6B63\u5F0F\u6A21\u677F ", h7("span", null, templates.length)),
      !templates.length && h7("p", { className: "jd-muted" }, "\u8FD8\u6CA1\u6709\u6B63\u5F0F\u6A21\u677F\u3002"),
      templates.map((row) => h7("p", { className: "jd-muted", key: row.id }, row.name + "\uFF08" + (row.kind || "\u672A\u5206\u7C7B") + " \xB7 \u5360\u4F4D\u7B26 " + row.placeholders.length + " \u4E2A\uFF09")),
      h7("input", { type: "file", accept: ".docx", ref: stageInput, hidden: true, onChange: (event) => {
        const file = event.target.files[0];
        if (file) stageUpload(file);
        event.target.value = "";
      } }),
      // P02-W01：模板批处理区块（导入数据→列映射→逐行结果）。
      renderTemplateBatchArea({
        busy,
        batch,
        templates,
        onTemplate: (templateId) => setBatch((state2) => ({ ...state2, templateId })),
        onEncoding: (encoding) => setBatch((state2) => ({ ...state2, encoding })),
        onFile: (file) => batchUpload(file),
        onMapping: batchSetMapping,
        onPreview: () => act(batchPreview),
        onStart: batchStart,
        onRetry: batchRetry,
        onCancel: batchCancel,
        onDownload: batchDownload,
        batchInput
      })
    ),
    // P01-W10：OCR 管线区（选件→启动→取消→产物下载）+ Docling JSON 导入动作。
    h7(
      "section",
      { className: "jd-stage", "aria-label": "OCR \u7BA1\u7EBF" },
      h7(
        "div",
        { className: "jd-stage-head" },
        h7("h2", null, "OCR \u7BA1\u7EBF"),
        h7("p", { className: "jd-muted" }, "\u672C\u673A\u89E3\u6790\u626B\u63CF\u4EF6/\u6570\u5B57 PDF/\u56FE\u7247/DOCX/TXT\uFF0C\u4EA7\u51FA raw/md/ldir/report\uFF08+semantic\uFF09\u56DB\u4EF6\uFF1B\u5168\u7A0B\u672C\u673A\uFF0C\u4E0D\u5916\u53D1\uFF0C\u4E0D\u81EA\u52A8\u8054\u7F51\u3002"),
        button5("\u67E5\u770B\u5F15\u64CE", () => act(refreshEngines))
      ),
      ocrEngines && h7("p", { className: "jd-muted" }, "\u53EF\u7528\u5F15\u64CE\uFF1A" + ((ocrEngines.engines && ocrEngines.engines.available || []).join("\u3001") || "\u65E0\uFF08\u7F3A\u5F15\u64CE\u7684\u6587\u4EF6\u4F1A\u5177\u540D\u5931\u8D25\uFF0C\u6570\u5B57 PDF \u4ECD\u53EF\u89E3\u6790\uFF09") + "\u3000\u6CE8\u518C\uFF1A" + ((ocrEngines.engines && ocrEngines.engines.registered || []).join("\u3001") || "\u65E0")),
      h7(
        "div",
        { className: "jd-actions" },
        h7(
          "select",
          { value: ocrMode, disabled: busy, onChange: (event) => setOcrMode(event.target.value), "aria-label": "\u4F5C\u4E1A\u6A21\u5F0F" },
          ["pipeline", "batch", "scan", "auto"].map((item) => h7("option", { value: item, key: item }, item))
        ),
        button5("\u9009\u62E9\u6587\u4EF6", () => ocrInput.current.click()),
        button5("\u542F\u52A8\u4F5C\u4E1A", startOcr, { disabled: busy || !ocrPaths.length })
      ),
      ocrPaths.length > 0 && h7("p", { className: "jd-muted" }, "\u5DF2\u9009 " + ocrPaths.length + " \u9879\uFF1A" + ocrPaths.map((path) => path.split(/[\\/]/).pop()).join("\u3001") + " ", button5("\u6E05\u7A7A", () => setOcrPaths([]))),
      ocrJobs.map((job) => h7(
        "article",
        { className: "jd-change", key: job.id },
        h7("div", { className: "jd-change-meta" }, h7("strong", null, (job.mode || "\u4F5C\u4E1A") + " \xB7 " + job.id), h7("span", null, job.status || "running")),
        h7(
          "div",
          { className: "jd-actions" },
          (job.status || "running") === "running" && button5("\u53D6\u6D88", () => cancelOcr(job)),
          button5("\u67E5\u770B\u4EA7\u7269", () => act(() => loadArtifacts(job))),
          button5("\u79FB\u9664\u8BB0\u5F55", () => {
            runningOcr.current.delete(job.id);
            setOcrJobs((rows) => rows.filter((row) => row.id !== job.id));
          })
        ),
        job.artifacts && h7(
          "details",
          null,
          h7("summary", null, "\u4EA7\u7269 " + job.artifacts.length + " \u4EF6\uFF08\u70B9\u51FB\u6587\u4EF6\u540D\u4E0B\u8F7D\uFF09"),
          job.artifacts.map((file) => h7("div", { key: file.name }, button5(file.name + " \xB7 " + file.bytes + "B", () => act(() => downloadArtifact(job, file.name)))))
        )
      )),
      h7("input", { type: "file", multiple: true, accept: ".pdf,.png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp,.docx,.txt,.md", ref: ocrInput, hidden: true, onChange: (event) => {
        const files = [...event.target.files];
        event.target.value = "";
        if (files.length) act(async () => {
          const paths = files.map(localPathOf);
          if (alive.current) setOcrPaths((previous) => [...previous, ...paths]);
        });
      } }),
      h7("h2", null, "\u5BFC\u5165 Docling JSON"),
      h7("p", { className: "jd-muted" }, "\u9009\u672C\u673A Docling JSON \u5BFC\u5165\u4E3A\u6587\u4E66\u6765\u6E90\uFF1A\u6309\u9875/\u6807\u9898/\u8868\u884C\u6838\u5BF9\u7ED3\u6784\u4E0E bbox \u5750\u6807\u3001self_ref\uFF1B\u672A\u5173\u8054\u539F PDF \u65F6\u4EC5\u63D0\u4F9B JSON/prov \u5B9A\u4F4D\uFF0C\u4E0D\u4F2A\u88C5\u53EF\u6253\u5F00\u539F\u4EF6\uFF1Bcheckbox \u4E0E\u6A21\u578B\u89E3\u6790\u7ED3\u679C\u6807\u5F85\u4EBA\u5DE5\u6838\u3002"),
      button5("\u9009\u62E9 Docling JSON \u5E76\u5BFC\u5165", () => doclingInput.current.click()),
      doclingReport && h7(
        "div",
        null,
        h7("p", { className: "jd-muted" }, "\u6BB5\u843D " + doclingReport.paragraph_count + " \xB7 \u56FE " + doclingReport.image_count + " \xB7 \u7F3A\u56FE\u6309\u539F\u56E0\uFF1A" + JSON.stringify(doclingReport.unattached && doclingReport.unattached.missing_by_reason || {}) + "\u3000" + (doclingReport.unattached && doclingReport.unattached.note || "")),
        doclingReport.paragraphs.slice(0, 50).map((row, index) => h7(
          "p",
          { className: "jd-muted", key: index },
          "[p" + (row.page_numbers || []).join(",") + "] " + (row.additional_context ? row.additional_context + " \xB7 " : "") + row.raw_text.slice(0, 120) + "\u3000self_ref=" + (row.custom_data && row.custom_data.docling && row.custom_data.docling.self_ref || "-")
        ))
      ),
      h7("input", { type: "file", accept: ".json", ref: doclingInput, hidden: true, onChange: (event) => {
        const file = event.target.files[0];
        if (file) importDocling(file);
        event.target.value = "";
      } })
    ),
    current && h7(Conversion, { key: current.id + ":" + current.revision, current, api }),
    // P01-W12：PDF 导出区——PDF/A-2b/tagged 走本机 LibreOffice 真分支；rendition
    // 状态行固定来源版本，失败给重试入口；未装 LibreOffice 时服务端具名 unsupported。
    h7(
      "section",
      { className: "jd-stage", "aria-label": "PDF \u5BFC\u51FA" },
      h7(
        "div",
        { className: "jd-stage-head" },
        h7("h2", null, "PDF \u5BFC\u51FA"),
        h7("p", { className: "jd-muted" }, "\u666E\u901A PDF \u7528\u300C\u5BFC\u51FA PDF\u300D\uFF08\u7F16\u8F91\u5668\u539F\u94FE\uFF0C\u6240\u89C1\u5373\u6240\u5F97\uFF09\uFF1B\u52FE\u9009\u540E\u8D70\u672C\u673A LibreOffice \u5BFC\u51FA PDF/A-2b / tagged\uFF0C\u4E0D\u56DE\u5B58\u8986\u76D6 DOCX\u3002"),
        h7(
          "div",
          { className: "jd-actions" },
          h7("label", null, h7("input", { type: "checkbox", checked: pdfArchive.pdfa, disabled: busy || !current, onChange: (event) => setPdfArchive((flags) => ({ ...flags, pdfa: event.target.checked })) }), " PDF/A-2b"),
          h7("label", null, h7("input", { type: "checkbox", checked: pdfArchive.tagged, disabled: busy || !current, onChange: (event) => setPdfArchive((flags) => ({ ...flags, tagged: event.target.checked })) }), " tagged"),
          button5("\u5BFC\u51FA\u5F52\u6863 PDF", () => exportPdfArchive(), { disabled: busy || !current || !pdfArchive.pdfa && !pdfArchive.tagged })
        )
      ),
      !renditions.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u8FD8\u6CA1\u6709 PDF \u6D3E\u751F\u8BB0\u5F55\u3002"),
      renditions.map((row) => h7(
        "article",
        { className: "jd-change", key: row.id },
        h7("div", { className: "jd-change-meta" }, h7("strong", null, renditionLabel(row.kind)), h7("span", null, row.status === "ok" ? "\u6210\u529F" : "\u5931\u8D25")),
        h7("p", { className: "jd-muted" }, "\u7248\u672C r" + row.revision + " \xB7 " + (row.engine || "\u5F15\u64CE\u672A\u77E5") + (row.status === "ok" ? "" : " \xB7 " + (row.error || "\u6D3E\u751F\u5931\u8D25"))),
        h7(
          "div",
          { className: "jd-actions" },
          row.status === "ok" && row.kind !== "doc-source" && button5("\u4E0B\u8F7D PDF", () => downloadRendition(row)),
          row.status !== "ok" && row.kind !== "doc-source" && button5("\u91CD\u8BD5", () => retryRendition(row))
        )
      ))
    ),
    // P01-W13：材料标注区——页面图框选保存用户注、区域图查看（来源版本/页/区域）、
    // 结构标注集按解析版本分组；撤权（403）只显示具名错误，不出字节。
    h7(
      "section",
      { className: "jd-stage", "aria-label": "\u6750\u6599\u6807\u6CE8" },
      h7(
        "div",
        { className: "jd-stage-head" },
        h7("h2", null, "\u6750\u6599\u6807\u6CE8"),
        h7("p", { className: "jd-muted" }, "\u52A0\u8F7D\u9875\u9762\u56FE\u540E\u6846\u9009\u533A\u57DF\u4FDD\u5B58\u7528\u6237\u6CE8\uFF1B\u70B9\u5F00\u6807\u6CE8\u67E5\u770B\u670D\u52A1\u7AEF\u88C1\u51FA\u7684\u533A\u57DF\u56FE\u4E0E\u6765\u6E90\u5B9A\u4F4D\uFF08\u7248\u672C/\u9875/\u533A\u57DF\uFF09\uFF1B\u7ED3\u6784\u6807\u6CE8\u96C6\u6309\u89E3\u6790\u7248\u672C\u5206\u7EC4\u5C55\u793A\u3002"),
        h7(
          "div",
          { className: "jd-actions" },
          h7("input", { type: "number", min: 1, value: ann.page, disabled: busy || !current, "aria-label": "\u9875\u7801", style: { width: 64 }, onChange: (event) => setAnn((state2) => ({ ...state2, page: Number(event.target.value) || 1 })) }),
          button5("\u52A0\u8F7D\u9875\u9762\u56FE", () => loadAnnotationPage(), { disabled: busy || !current })
        )
      ),
      ann.pageUrl && h7(
        "div",
        { className: "jd-annotation-page" },
        h7(
          "div",
          { className: "jd-annotation-canvas" },
          h7("img", {
            src: ann.pageUrl,
            alt: "\u6587\u4E66\u9875\u9762\u56FE",
            draggable: false,
            onMouseDown: annotationStart,
            onMouseMove: annotationMove,
            onMouseUp: annotationEnd
          }),
          ann.box && h7("div", { className: "jd-annotation-box", style: { left: ann.box.left * 100 + "%", top: ann.box.top * 100 + "%", width: ann.box.width * 100 + "%", height: ann.box.height * 100 + "%" } })
        ),
        h7(
          "div",
          { className: "jd-actions" },
          button5("\u4FDD\u5B58\u4E3A\u7528\u6237\u6CE8", () => saveUserNote(), { disabled: busy || !ann.boxPt }),
          ann.boxPt && h7("small", { className: "jd-muted" }, "\u9009\u533A(pt)\uFF1A[" + ann.boxPt.join(", ") + "]")
        )
      ),
      ann.region && h7(
        "div",
        { className: "jd-annotation-region" },
        ann.region.empty ? h7("p", { className: "jd-muted" }, "\u8BE5\u6CE8\u6CA1\u6709\u5173\u8054\u533A\u57DF\u56FE\u3002") : h7("div", null, h7("img", { src: ann.region.url, alt: "\u6807\u6CE8\u533A\u57DF\u56FE" }), h7("p", { className: "jd-muted" }, regionLocator(ann.region.source)))
      ),
      h7("h2", null, "\u7528\u6237\u6CE8 ", h7("span", null, ann.items.length)),
      !ann.items.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u8FD8\u6CA1\u6709\u7528\u6237\u6CE8\u3002"),
      ann.items.map((row) => h7(
        "article",
        { className: "jd-change", key: row.id },
        h7("div", { className: "jd-change-meta" }, h7("strong", null, row.annotation_id), h7("span", null, "r" + row.revision + " \xB7 \u7B2C " + row.page + " \u9875")),
        h7("p", { className: "jd-muted" }, "\u9009\u533A [" + (row.bbox || []).join(", ") + "]"),
        h7("div", { className: "jd-actions" }, button5("\u67E5\u770B\u533A\u57DF\u56FE", () => viewRegionImage(row)))
      )),
      h7("h2", null, "\u7ED3\u6784\u6807\u6CE8\u96C6 ", h7("span", null, ann.structural.length)),
      !ann.structural.length && h7("p", { className: "jd-muted" }, "\u8FD8\u6CA1\u6709\u7ED3\u6784\u6807\u6CE8\u5C42\uFF08\u89E3\u6790\u767B\u8BB0\u540E\u6309\u89E3\u6790\u7248\u672C\u5206\u7EC4\u5C55\u793A\uFF09\u3002"),
      ann.structural.map((group) => h7(
        "details",
        { key: group.parser_version || "default" },
        h7("summary", null, (group.parser_version || "(\u672A\u6807\u7248\u672C)") + (group.shared ? "\uFF08\u8DE8\u4E8B\u9879\u5171\u4EAB\uFF09" : "") + " \xB7 " + group.items.length + " \u9879"),
        group.items.map((row) => h7("p", { className: "jd-muted", key: row.id }, "\u7B2C " + row.page + " \u9875 \xB7 " + row.annotation_id + " \xB7 \u9009\u533A [" + (row.bbox || []).join(", ") + "]"))
      ))
    ),
    // P02-W54：模板副本起草（源只读、占位清单）与按段翻译草稿（辅助、逐段确认）两区块。
    renderCopyTemplateDialog({ documents, busy, form: copyForm, onForm: setCopyForm, onCopy: () => act(copyTemplate), result: copyResult }),
    renderTranslationPanel({ busy, hasCurrent: !!current, trans, onTrans: (value) => setTrans(value), onTranslate: () => act(translateSegments), onConfirm: (row, confirmed) => act(() => confirmSegment(row, confirmed)), onExport: () => act(exportTranslation) }),
    // P02-W04：起草运行（多阶段/问题/更新/停继续/断电恢复同线程）与答复草拟卡（partial 可编辑/批注线程插入）。
    h7(DraftingRunPanel, { key: "drafting-run-" + (current?.id || "none"), api, current }),
    // P13-W150：协议起草任务区（durable queue：关页后台继续/逐节状态与重试/续作）
    // 与 AI 会话恢复区（doc-ai-session 链接命中→回到上次会话；基准变更先 CAS 提示）。
    h7(DraftJobsPanel, { key: "draft-jobs-" + (current?.id || "none"), api, current }),
    h7(AiSessionResumePanel, { key: "ai-session-resume-" + (current?.id || "none"), api, current }),
    // P02-W09：文书交付面板（草稿/待签/已登记/已发送真实状态）与白话解释派生入口。
    renderReviewDeliveryPanel({ busy, hasCurrent: !!current, form: deliveryForm, onForm: setDeliveryForm, onSnapshot: () => act(snapshotDelivery), onRegister: (mode2, row) => act(() => registerDelivery(mode2, row)), onReconcile: (row) => act(() => reconcileDelivery(row)), onSend: (row) => act(() => sendDelivery(row)), deliveries, reconcileResult }),
    current && h7(casebriefInsertRegion, {
      key: current.id + "@" + current.revision,
      document: current,
      onInsert: (brief) => insertBriefAtCursor({ brief, document: documentRef.current, expected: current, native: editor.current?.nativeApi })
    }),
    renderPlainLanguageAction({ busy, hasCurrent: !!current, plain, onPlain: setPlain, onExplain: () => act(registerPlainLanguage) }),
    // P02-W59：合规审查面板（方法选择→状态缺项→成套产物入口）。
    renderCompliancePanel({ busy, hasCurrent: !!current, form: compliance, onForm: setCompliance, onLoadManifest: () => act(loadComplianceManifest) }),
    // P02-W08：交付签发（预览/确认/五态/包内清单与准备·复核·确认人回看）、
    // 文档摘要（候选/采纳/历史恢复）与工作报告（选时段/排序/产物）三区块。
    h7(renderDeliveriesPanel, { key: "deliveries-panel", api }),
    // P03-W52：成套审查交付面板（红线/清洁/意见书选集→冻结→字节校验→批准→打包）。
    h7(deliveryPane, { key: "review-delivery-pane-" + (current?.id || "none"), api, current }),
    h7(renderSummaryPanel, { key: "summary-panel-" + (current?.id || "none"), api, current }),
    h7(renderWorkReportPanel, { key: "work-report-panel", api }),
    // P01-W14：上下文文件区（挂 2 删 1 列表操作/双边可读标示/自引用具名拒绝）、
    // AI 预览摘要区（生成中可取消/完成标「AI 生成·非事实认定」/无模型如实状态）、
    // 供应商来源详情区（ldh: 只读投影/重新读取/exact-fuzzy 分列核验标示）。
    renderContextPanel({ busy, hasCurrent: !!current, form: contextForm, onForm: setContextForm, contexts, onMount: () => act(mountContextFile), onRemove: (row) => act(() => removeContextFile(row)) }),
    h7(PdfTools),
    h7(PdfAssembly, { key: current?.id || "local", api, documents, current }),
    renderPreviewPanel({ busy, hasCurrent: !!current, form: previewForm, onForm: setPreviewForm, preview, onGenerate: generatePreview, onCancel: cancelPreview }),
    renderSourceDocumentPanel({ busy, form: sourceForm, onForm: setSourceForm, result: sourceResult, verification: sourceVerification, onLoad: loadSourceDocument, onVerify: verifySourceQuote }),
    // P04-W11：规则库页——工具栏「规则库」按钮在本页内渲染 PlaybookPage（导入指南
    // 编译/运行审查/规则簿生成；不新增页面插槽；源文档仍同原件编辑器，再点按钮切回）。
    showPlaybooks && h7(PlaybookPage2, { key: "playbooks-page" }),
    h7(
      "div",
      { className: "jd-workspace" },
      h7("section", { className: "jd-document", "aria-label": "DOCX \u7F16\u8F91\u5668" }, h7("div", { ref: toolbar, className: "jd-toolbar" }), h7("div", { ref: mount, className: "jd-editor" })),
      h7(
        "aside",
        { className: "jd-review", "aria-label": "Agent \u4E0E\u539F\u6587\u4FEE\u8BA2" },
        selected && h7(DocumentHistory, { id: selected, key: selected + "@" + (current?.revision || 0) }),
        h7(DocAiPanel, { key: "doc-ai-" + (current ? current.id : "none"), api, current, onAskAgent, onLocateSection: locateSection, selectionLive }),
        h7(MatrixPage, { key: "matrix-page", api, current }),
        h7(MatrixReviewPage, { key: "matrix-review-page", api, current }),
        h7(ApprovalReviewPage, { key: current ? current.id + "@" + current.revision : caseId, api, current, dirty }),
        h7(
          "form",
          { onSubmit: (event) => {
            event.preventDefault();
            act(async () => {
              const drafting = event.nativeEvent.submitter?.value === "draft";
              const scope = draftScope.current;
              if (dirtyRef.current) await save();
              if (scope !== draftScope.current) throw new Error("\u5F53\u524D\u6587\u4E66\u5DF2\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u63D0\u4EA4");
              const entry = documentRef.current;
              if (drafting) {
                const task = await api("documents/drafting", { documentId: entry.id, revision: entry.revision, instructions: agentRequest.trim(), model: draftModel.trim(), confirmed: true });
                if (scope !== draftScope.current || documentRef.current?.id !== entry.id || documentRef.current.revision !== entry.revision || dirtyRef.current) throw new Error("\u6587\u4E66\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u8D77\u8349");
                setGeneratedDraft({ ...task, id: entry.id, revision: entry.revision });
                return;
              }
              if (!onAskAgent) throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD");
              try {
                await api("docx/open?documentId=" + encodeURIComponent(entry.id) + "&revision=" + encodeURIComponent(entry.revision));
              } catch (failure) {
                if (alive.current) setError("\u6240\u9009\u7248\u672C\u4E0D\u53EF\u8BFB\uFF08r" + entry.revision + "\uFF09\uFF1A\u5DF2\u505C\u6B62\u53D1\u9001\uFF0C\u4E0D\u9000\u56DE\u65E7\u4EF6\u3002");
                return;
              }
              const readable = await api("documents/context/readable?id=" + encodeURIComponent(entry.id)).catch(() => ({ contexts: [] }));
              const contextDocuments = (readable.contexts || []).map((row) => ({
                document_id: row.contextDocumentId,
                title: row.filename
              }));
              const selectionRef = selectionLive && selectionLive.text ? { anchor: selectionLive.anchor || null, length: Array.from(String(selectionLive.text)).length } : null;
              const payload = {
                documentId: entry.id,
                revision: entry.revision,
                scope: "selected_ref",
                context_documents: contextDocuments,
                ...selectionRef ? { selection: selectionRef } : {}
              };
              await onAskAgent("\u5904\u7406\u5F53\u524D\u6587\u4E66\uFF1A" + JSON.stringify(payload) + "\n\u5148\u7528docx_read\u8BFB\u53D6\u6240\u9009\u7248\u672C\u539F\u4EF6\uFF08\u6240\u9009\u7248\u672C\u4E0D\u53EF\u8BFB\u65F6\u663E\u5F0F\u62A5\u7F3A\u53E3\uFF0C\u4E0D\u9000\u56DE\u65E7\u7248\uFF09\uFF1B\u6309\u9700\u8BFB\u53D6\u5DF2\u6302\u4E0A\u4E0B\u6587\uFF1B\u5982\u672C\u6761\u8981\u6C42\u4FEE\u6539\uFF0C\u7528docx_edit\u5199\u5165\u539F\u751FWord\u4FEE\u8BA2\u5230\u540C\u4E00 docs \u6587\u4E66\uFF0C\u4FDD\u7559\u5176\u4F59\u5185\u5BB9\u548C\u683C\u5F0F\u3002\n\u7528\u6237\u8981\u6C42\uFF1A" + agentRequest.trim());
              setAgentRequest("");
            });
          } },
          h7("label", null, "\u544A\u8BC9 Agent \u8981\u505A\u4EC0\u4E48", h7("textarea", { value: agentRequest, required: true, rows: 3, style: { width: "100%", font: "inherit" }, onChange: (event) => {
            setAgentRequest(event.target.value);
            setIntentDismissed(false);
            setIntentPending(null);
          }, placeholder: "\u4F8B\u5982\uFF1A\u6838\u5BF9\u91D1\u989D\u548C\u4EA4\u4ED8\u65E5\u671F\uFF0C\u63D0\u51FA\u9010\u9879\u4FEE\u6539\u5EFA\u8BAE" })),
          agentRequest.trim() && !intentDismissed && h7(
            "div",
            { "data-intent-chips": true, className: "jd-actions", "aria-label": "\u610F\u56FE\u5EFA\u8BAE" },
            intentChips(agentRequest).map((chip, index) => h7(
              "button",
              {
                key: index,
                type: "button",
                "data-intent-action": chip.action,
                "data-intent-tool": chip.tool,
                disabled: busy || !current,
                onClick: () => {
                  setIntentPending(chip.requiresConfirm ? chip : null);
                  if (!chip.requiresConfirm) executeIntentChip(chip);
                  else if (chip.action === "ask") executeIntentChip(chip);
                }
              },
              chip.label + (chip.requiresConfirm ? " \xB7 \u9700\u786E\u8BA4" : "")
            )),
            h7("button", { type: "button", "data-intent-dismiss": true, onClick: () => {
              setIntentDismissed(true);
              setIntentPending(null);
            } }, "\u5173\u95ED\u5EFA\u8BAE")
          ),
          intentPending && h7(
            "div",
            { "data-intent-confirm": intentPending.action, className: "jd-actions" },
            h7("span", { className: "jd-muted" }, "\u786E\u8BA4\u6267\u884C\u300C" + intentPending.label + "\u300D\uFF1F\u672A\u786E\u8BA4\u4E0D\u4FEE\u6539\u539F\u7A3F\u3002"),
            h7("button", { type: "button", disabled: busy || !current, "data-intent-confirm-yes": intentPending.action, onClick: () => {
              const pending = intentPending;
              setIntentPending(null);
              executeIntentChip(pending);
            } }, "\u786E\u8BA4"),
            h7("button", { type: "button", "data-intent-confirm-no": true, onClick: () => setIntentPending(null) }, "\u53D6\u6D88")
          ),
          h7("button", { type: "submit", disabled: busy || !current || !agentRequest.trim() }, "\u8BA9 Agent \u534F\u52A9\u8FD9\u4EFD\u6587\u4E66"),
          h7("label", null, "\u672C\u6B21\u8D77\u8349\u6A21\u578B", h7("input", { value: draftModel, placeholder: "AI \u8BBE\u7F6E\u4E2D\u7684\u6A21\u578B ID", onChange: (e) => setDraftModel(e.target.value) })),
          h7("p", { className: "jd-muted" }, "\u70B9\u51FB\u8D77\u8349\u4F1A\u5C06\u5F53\u524D\u6587\u4E66\u3001\u8981\u6C42\u53CA\u683C\u5F0F\u7EA6\u5B9A\u53D1\u9001\u7ED9\u6240\u9009\u6A21\u578B\u3002\u672C\u6848\u7EA6\u5B9A\u4F18\u5148\uFF0C\u5176\u6B21\u4E3A\u4E2A\u4EBA\u7EA6\u5B9A\u3002\u6CA1\u6709\u53EF\u7528\u504F\u597D\u65F6\u6CBF\u7528\u6587\u4E66\u683C\u5F0F\u3002"),
          h7("button", { type: "submit", value: "draft", disabled: busy || !current || !agentRequest.trim() || !draftModel.trim() }, "\u6309\u504F\u597D\u8D77\u8349")
        ),
        current && generatedDraft?.id === current.id && generatedDraft.revision === current.revision && !dirty && h7(
          "section",
          { className: "jd-stage", "aria-label": "\u5F85\u6838\u5BF9\u8349\u7A3F" },
          h7("strong", null, "\u5F85\u6838\u5BF9\u8349\u7A3F \xB7 \u672A\u5199\u5165\u539F\u4EF6"),
          generatedDraft.unavailable && h7("p", null, "\u504F\u597D\u670D\u52A1\u4E0D\u53EF\u7528\uFF0C\u672C\u6B21\u5DF2\u6309\u9ED8\u8BA4\u683C\u5F0F\u8D77\u8349\u3002"),
          h7("textarea", { rows: 10, readOnly: true, style: { width: "100%" }, value: generatedDraft.text }),
          h7("button", { type: "button", onClick: () => setGeneratedDraft(null) }, "\u5173\u95ED\u8349\u7A3F")
        ),
        // P02-W10 A0585：HTML 导入/粘贴入口——净化白名单后只进侧栏预览（本地处理
        // 零网络；本地图片 data 与显式 https 区别显示；未确认不写原件）。
        h7(
          "section",
          { className: "jd-stage", "aria-label": "HTML \u5BFC\u5165/\u7C98\u8D34" },
          h7(
            "div",
            { className: "jd-stage-head" },
            h7("h2", null, "HTML \u5BFC\u5165/\u7C98\u8D34"),
            button5("\u7C98\u8D34 HTML \u51C0\u5316\u9884\u89C8", () => act(async () => {
              const source = prompt("\u7C98\u8D34\u8981\u5BFC\u5165\u7684 HTML\uFF08\u672C\u5730\u767D\u540D\u5355\u51C0\u5316\uFF0C\u4E0D\u53D1\u7F51\u7EDC\u8BF7\u6C42\uFF09") || "";
              if (source.trim() === "") throw new Error("\u7F3A\u5C11 HTML \u5185\u5BB9");
              const result = await importHtmlToSession({ html: source, documentId: documentRef.current?.id, revision: documentRef.current?.revision });
              if (alive.current) setHtmlPreview(result);
            }))
          ),
          htmlPreview && h7(
            "div",
            { className: "jd-html-preview" },
            h7("p", { className: "jd-muted" }, htmlPreview.note),
            h7("p", { className: "jd-muted" }, "\u672C\u5730\u56FE\u7247 data " + htmlPreview.images.localData + " \u5F20 \xB7 \u663E\u5F0F https " + htmlPreview.images.remoteHttps + " \u5F20\uFF08\u79BB\u7EBF\u4E0D\u53D1\u8BF7\u6C42\uFF09"),
            h7("div", { className: "jd-html-body", dangerouslySetInnerHTML: { __html: htmlPreview.html } })
          )
        ),
        // P02-W10 U0070：提案面板（待建议 vs 已写 native 红线；批表格回读失败具名展示）。
        renderProposalsPanel({
          proposals: serviceProposals,
          nativeRows: native,
          busy,
          onAccept: (row) => act(async () => {
            const result = await api("proposals/decide", { documentId: documentRef.current.id, id: row.id, action: "accept", revision: documentRef.current.revision });
            await refreshServiceProposals();
            if (alive.current) setNotice("\u5DF2\u63A5\u53D7\u63D0\u6848 \xB7 " + result.proposal.id + "\uFF08Agent \u6309\u540C\u4E00\u539F\u4EF6\u94FE\u5199\u539F\u751F\u4FEE\u8BA2\uFF09");
          }),
          onReject: (row) => act(async () => {
            const result = await api("proposals/decide", { documentId: documentRef.current.id, id: row.id, action: "reject", revision: documentRef.current.revision });
            await refreshServiceProposals();
            if (alive.current) setNotice("\u5DF2\u62D2\u7EDD\u63D0\u6848 \xB7 " + result.proposal.id);
          })
        }),
        // P03-W07（A0155）：选区工具五件面板——无选区隐藏（selectionLive 读失败/
        // 空选区即 null）；分析走 runSelectionTool（onAskAgent 通道），应用走
        // applySelectionRewrite（冲突具名提示不误写）。P03-W08：explain「落批注」
        // 接线 applySelectionComment（回复接口未就绪=无当前文书时不传 handler，
        // 面板按钮保持置灰提示）。
        current && h7(CitationPanel, { key: current.id + ":" + current.revision, editor, changed, caseId: current.case_id, busy }),
        selectionTools({
          selection: selectionLive,
          state: selectionTool,
          onRun: runSelectionTool,
          onApply: applySelectionRewrite,
          onCancel: cancelSelectionTool,
          onComment: documentRef.current ? applySelectionComment : void 0
        }),
        // P03-W02：结构提案区与双版本比较侧栏（结构卡与仅文本卡区分展示）。
        renderStructuralPanel({ busy, hasCurrent: !!current, items: structuralItems, onApply: (row) => applyStructural(row), onDecide: (row, action) => decideStructural(row, action) }),
        renderComparePanel({ busy, hasCurrent: !!current, compare, onCompare: () => act(compareReference), onSaveResult: () => saveCompareResult(false), onOpenResult: () => saveCompareResult(true), onCancelCompare: cancelCompare }),
        // P03-W50：格式规范化面板（参考 DOCX+scope→入库副本+差异提示）与补丁预览
        // 卡（changePreview 经 props；批准/取消=本次决定，无历史授权跳过）。
        renderReferenceFormatPanel({
          busy,
          hasCurrent: !!current,
          form: refFormat,
          result: refFormat.result,
          onForm: setRefFormat,
          onPick: () => act(pickReferenceFormat)
        }),
        renderPatchPreview({ preview: changePreview, busy, onDecide: onPatchDecision ?? defaultPatchDecision }),
        // P03-W04：Word 修订清单（三种粒度批量审阅）与 Agent 回合修订组（turnId 折叠）。
        renderTrackedPanel({ busy, items: tracked, scope: trackedScope, bulk, onBulk: (value) => setBulk(value), onDecide: (action) => bulkDecide(action) }),
        // P03-W05：按粒度批量处置入口（复用 P03-W04 bulk 状态的字面/作者值）与审查输入面板。
        renderBulkScopePanel({ busy, bulk, progress: bulkProgress, onBulkScope: bulkDecideByScope }),
        h7(
          "div",
          { "data-docs-review-panel": "", ref: reviewIntentTarget },
          h7("button", { type: "button", disabled: !current || busy, onClick: () => navigateDocumentIntent("reviewContract") }, "\u6253\u5F00\u672C\u7248\u5BA1\u67E5"),
          h7("button", { type: "button", disabled: !current || busy, onClick: () => navigateDocumentIntent("reviewPreset") }, "\u5B9A\u4F4D\u5BA1\u67E5\u9884\u8BBE"),
          h7("button", { type: "button", disabled: !current || busy, onClick: () => navigateDocumentIntent("draft") }, "\u6253\u5F00\u672C\u7248\u8D77\u8349"),
          h7("button", { type: "button", disabled: !current || busy, onClick: () => void act(async () => {
            const native2 = editor.current?.nativeApi?.();
            const names = native2?.GetDocument()?.GetAllBookmarksNames?.() ?? [];
            setIntentBookmarks(names);
            if (!names.length) setNotice("\u672C\u7248\u6587\u4E66\u6CA1\u6709\u5DF2\u4FDD\u5B58\u7684\u6761\u6B3E\u4E66\u7B7E\u3002");
          }) }, "\u8BFB\u53D6\u672C\u7248\u6761\u6B3E\u4E66\u7B7E"),
          intentBookmarks.length > 0 && h7("label", null, "\u5B9A\u4F4D\u6761\u6B3E\u4E66\u7B7E ", h7(
            "select",
            {
              disabled: busy,
              value: "",
              onChange: (event) => {
                const bookmark = event.target.value;
                if (bookmark) navigateDocumentIntent("focusClause", { clauseId: bookmark, bookmark });
              }
            },
            h7("option", { value: "" }, "\u9009\u62E9\u73B0\u6709\u4E66\u7B7E"),
            ...intentBookmarks.map((bookmark) => h7("option", { key: bookmark, value: bookmark }, bookmark))
          )),
          h7("button", { type: "button", disabled: !current || busy || !selectionLive?.text, onClick: () => onNavigateApplication?.("workspace-home", { caseId }, {
            id: crypto.randomUUID(),
            kind: "selectionTool",
            payload: { selection: selectionLive.text, reference: { docId: current.id, revision: current.revision } }
          }) }, "\u628A\u9009\u533A\u5E26\u5165\u5DE5\u4F5C\u53F0")
        ),
        renderReviewsPanel({ busy, hasCurrent: !!current, reviewInput, onReviewInput: (value) => setReviewInput(value), onPrecheck: precheckReview, onSubmit: submitReviewInputs, onUndo: undoReview, contractStale: contractReviewStale }),
        // P04-W10：立场确认/交付三卡/意见书/六闸/快览五面板（同侧栏审查区，入口按钮在各面板内）。
        renderStanceConfirmPanel({ busy, hasCurrent: !!current, current, stance: current ? stanceByDoc[current.id] : null, onStanceChange, onStanceConfirm }),
        renderDeliverySetPanel({ busy, hasCurrent: !!current, current, delivery: deliverySet, selectedCount: tracked.filter((row) => bulk.checked[row.id]).length, onExport: exportDeliverySet, onRedux: runRedlineReduction, redux: reduxTable }),
        renderMemoView({ busy, hasCurrent: !!current, current, memo: memoView, onJump: jumpToMemoAnchor }),
        renderVerifyReportView({ busy, hasCurrent: !!current, report: verifyReport, onRun: runVerifyGates }),
        renderInsightPanel({ busy, hasCurrent: !!current, insights: insightState, onGenerate: generateInsights, onConfirmTask: confirmInsightTask }),
        // P04-W12：取证校对/质量审查/对抗评估三面板（工具栏三按钮开关；报告独立
        // 附件，采纳才走现 docx_comments/docx_edit tracked 面）。
        showProofread && current && h7(ProofreadPanel, { key: "p04w12-proofread", current, onAskAgent, busy, act, locateText: p04w12LocateText }),
        showQualityReview && current && h7(QualityReviewPanel, { key: "p04w12-quality", current, busy, act }),
        showAdversarial && current && h7(AdversarialPanel, { key: "p04w12-adversarial", current, onAskAgent, editor, busy, act, api }),
        // P03-W09：审查快照（决定集入内部部件+外发提示+恢复预览）、请求复核流与谈判
        // 状态三面板（谈判主档在 cases 合同行，docs 只存便携投影）。
        renderReviewSnapshotPanel({ busy, hasCurrent: !!current, snap, onWrite: writeReviewSnapshot, onRead: readReviewSnapshotState }),
        renderChangeRequestPanel({ busy, hasCurrent: !!current, form: crForm, onForm: setCrForm, pending: crPending, onCreate: createChangeRequest, onDecide: decideChangeRequest, onRefresh: refreshChangeRequests }),
        renderNegotiationPanel({ busy, hasCurrent: !!current, form: negForm, onForm: setNegForm, rows: negRows, contracts: negContracts, candidate: negCandidate, onLoadContracts: loadNegContracts, onRound: recordNegRound, onRefresh: refreshNegRows, onProject: projectNegotiation, onReadCandidate: readNegCandidate }),
        renderTurnGroups({ busy, proposals, onDownload: (group) => downloadTurnFinal(group) }),
        // P03-W03：文档往来（发出/回稿）、条款沿革、对方 markup 逐条处置、修订
        // 登记提案四区（各子区命名前缀 exchanges-/history-/markup-/proposals-，
        // 与 W02/W05/W07 等包函数不重叠；dirty 原稿不静默刷新）。
        renderExchangesPanel({
          busy,
          hasCurrent: !!current,
          exchanges,
          form: exchangeForm,
          onForm: setExchangeForm,
          input: exchangeInput,
          onPrepare: prepareExchange,
          onSent: registerExchangeSent,
          onInspect: inspectReturn,
          onReceipt: registerReturn,
          onAdopt: adoptReturn,
          onRelink: relinkReturn,
          onRefresh: refreshExchanges
        }),
        renderClauseHistoryPanel({ busy, hasCurrent: !!current, query: historyQuery, onQuery: setHistoryQuery, onSearch: queryClauseHistory, onOpenSource: openHistorySource }),
        renderMarkupPanel({ busy, hasCurrent: !!current, items: markupItems, decisions: markupDecide, onDecision: setMarkupDecision, onRefresh: refreshMarkup, onDecide: decideMarkup }),
        renderRegistryPanel({ busy, hasCurrent: !!current, registry, onForm: (value) => setRegistry((state2) => ({ ...state2, form: value })), onRefresh: refreshRegistry, onRegister: registerProposals, onApply: applyProposals }),
        // P03-W05（A0069）：作者筛选下拉与计数徽标——同名作者各修订仍按 native ID
        // 逐项可见可选；筛选只改可见集合不隐式处置。
        h7(
          "div",
          { className: "jd-actions", "data-author-filter": "1" },
          h7(
            "select",
            { value: authorFilter, disabled: busy, "aria-label": "\u6309\u4F5C\u8005\u7B5B\u9009\u4FEE\u8BA2", onChange: (event) => setAuthorFilter(event.target.value) },
            h7("option", { value: "", key: "" }, "\u5168\u90E8\u4F5C\u8005\uFF08" + reviewRows.length + "\uFF09"),
            [...new Set(reviewRows.map((row) => row.author || "\u672A\u8BB0\u4F5C\u8005"))].map((name) => h7("option", { value: name, key: name }, name + "\uFF08" + reviewRows.filter((row) => (row.author || "\u672A\u8BB0\u4F5C\u8005") === name).length + "\uFF09"))
          ),
          h7("span", { className: "jd-muted", "data-review-count": visibleReviewRows.length + "/" + reviewRows.length }, "\u663E\u793A " + visibleReviewRows.length + "/" + reviewRows.length + " \u9879")
        ),
        h7("h2", null, "\u4FEE\u8BA2\u5BA1\u9605 ", h7("span", null, visibleReviewRows.length)),
        h7("p", { className: "jd-muted" }, "Agent \u7684\u4FEE\u6539\u4EE5\u539F\u751F Word \u4FEE\u8BA2\u5199\u5165\uFF0C\u4FDD\u5B58\u540E\u4ECD\u53EF\u5728 Word \u4E2D\u5BA1\u9605\u3002"),
        proposals.filter((row) => row.status === "pending" || row.revision > (current?.revision || 0)).map((row) => h7("article", { key: row.id, className: "jd-change" }, h7("strong", null, row.author || "Agent"), h7("span", null, " \xB7 \u7B49\u5F85\u8F7D\u5165\u6700\u65B0\u7248\u672C"), h7("small", null, "\u4FEE\u6539\u524D"), h7("p", null, row.before), h7("small", null, "\u4FEE\u6539\u540E"), h7("p", null, row.after))),
        // P13-W157（K0144）：组卡区——mike EditCardsSection 就地落地，批量接受/拒绝
        // 挂现 decide/save 动作（Context 注入；契约缺失渲染空态不崩）。
        h7(
          EditCardsSectionContext2.Provider,
          { value: { onDecide: (row, verb) => decide(row, verb), onSave: () => save(), onError: (info) => {
            if (alive.current) setError(info.message);
          } } },
          h7(EditCardsSection2, { pending: visibleReviewRows, cards: visibleReviewRows.map((row) => card(row, false)), resolvedCount: resolvedRows.length })
        ),
        !visibleReviewRows.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6CA1\u6709\u5F85\u5BA1\u9605\u4FEE\u8BA2\u3002"),
        resolvedRows.length > 0 && h7("details", null, h7("summary", null, "\u5DF2\u5904\u7406 " + resolvedRows.length + " \u9879"), resolvedRows.map((row) => card(row, true)))
      )
    )
  );
}
async function importHtmlToSession({ html: html2, documentId, revision } = {}) {
  const cleaned = sanitizeImportedHtml2(String(html2 ?? ""));
  if (cleaned.trim() === "") throw new Error("\u51C0\u5316\u540E\u6CA1\u6709\u53EF\u5BFC\u5165\u5185\u5BB9\uFF08\u6D3B\u52A8\u5185\u5BB9\u4E0E\u975E\u767D\u540D\u5355\u5C5E\u6027\u5DF2\u5265\u9664\uFF09");
  const localData = (cleaned.match(/data-import-origin="local-data"/g) || []).length;
  const remoteHttps = (cleaned.match(/data-import-origin="remote-https"/g) || []).length;
  return {
    ok: true,
    html: cleaned,
    documentId: documentId ?? null,
    revision: revision ?? null,
    images: { localData, remoteHttps },
    note: "\u767D\u540D\u5355\u51C0\u5316\u901A\u8FC7\uFF08\u672C\u5730\u5904\u7406\u96F6\u7F51\u7EDC\uFF09\uFF1B\u53EA\u8FDB\u4FA7\u680F\u9884\u89C8\uFF0C\u672A\u5199\u539F\u4EF6\u2014\u2014\u63A5\u53D7\u540E\u7531 Agent \u6309\u540C\u4E00\u539F\u4EF6\u94FE\u5199\u4FEE\u8BA2\u3002"
  };
}
function createWorkerDocxodus({ wasmBasePath, signal, requestTimeoutMs = 12e4 } = {}) {
  if (!wasmBasePath) throw new Error("\u7F3A\u5C11 docxodus wasm \u8D44\u6E90\u5730\u5740\uFF08wasmBasePath\uFF09");
  const workerUrl = new URL("vendor/docxodus/dist/docxodus.worker.js", assetBase).href;
  let sequence = 0, pending = /* @__PURE__ */ new Map(), worker;
  const release = () => {
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.reject(new Error("\u6BD4\u8F83\u5DF2\u53D6\u6D88"));
    }
    pending = /* @__PURE__ */ new Map();
    try {
      worker?.terminate();
    } catch {
    }
    worker = null;
  };
  if (signal) signal.addEventListener("abort", release, { once: true });
  const call = (type, payload = {}) => new Promise((resolve, reject) => {
    if (!worker) throw new Error("\u6BD4\u8F83 worker \u5DF2\u7EC8\u6B62");
    const id = "juscite-compare-" + ++sequence;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Docxodus \u64CD\u4F5C\u8D85\u65F6\uFF1A" + type));
    }, requestTimeoutMs);
    pending.set(id, { resolve, reject, timeout });
    worker.postMessage({ id, type, ...payload });
  });
  const onMessage = (event) => {
    const { id, type, success, error } = event.data || {};
    if (type === "ready") return;
    const request = pending.get(id);
    if (!request) return;
    clearTimeout(request.timeout);
    pending.delete(id);
    if (success === false) request.reject(new Error(error || "Docxodus \u64CD\u4F5C\u5931\u8D25\uFF1A" + type));
    else request.resolve(event.data);
  };
  return (async () => {
    worker = new Worker(workerUrl, { type: "module" });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", (event) => {
      const first = pending.values().next();
      if (!first.done) {
        release();
        first.value.reject(new Error(event.message || "Docxodus worker \u52A0\u8F7D\u5931\u8D25"));
      }
    });
    await new Promise((resolve, reject) => {
      const readyTimeout = setTimeout(() => reject(new Error("Docxodus worker \u672A\u80FD\u5728\u8D85\u65F6\u5185\u5C31\u7EEA")), requestTimeoutMs);
      const onReady = (event) => {
        if (event.data?.type === "ready") {
          clearTimeout(readyTimeout);
          worker.removeEventListener("message", onReady);
          resolve();
        }
      };
      worker.addEventListener("message", onReady);
    });
    await call("init", { wasmBasePath });
    return {
      compareDocuments: (left, right, options) => call("compareDocuments", { originalBytes: left, modifiedBytes: right, options }).then((result) => result.documentBytes),
      getRevisions: (bytes) => call("getRevisions", { documentBytes: bytes }).then((result) => result.revisions || []),
      terminate: release
    };
  })();
}
function renderPatchPreview({ preview, busy, onDecide } = {}) {
  if (!preview) return null;
  const items = Array.isArray(preview.items) ? preview.items : [];
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8865\u4E01\u9884\u89C8", "data-patch-preview": String(preview.patchId || "") },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u8865\u4E01\u9884\u89C8\uFF08Agent \u6279\u91CF\u4FEE\u6539\uFF09"),
      h7("p", { className: "jd-muted" }, "\u6587\u4E66 " + (preview.documentId ?? preview.docId ?? "\u672A\u8BB0\u5F55") + " \xB7 \u57FA\u7EBF\u7248\u672C " + (preview.baseRevision ?? preview.base_revision ?? "\u672A\u8BB0\u5F55") + " \xB7 " + items.length + " \u6761\u4FEE\u6539")
    ),
    h7("p", { className: "jd-muted", "data-patch-notice": "1" }, "\u672C\u6B21\u51B3\u5B9A\uFF1A\u6279\u51C6\u540E\u6309\u73B0\u6709 docx_edit \u5199\u5165\u539F\u751F\u4FEE\u8BA2\uFF1B\u5386\u53F2\u6388\u6743\u4E0D\u8DF3\u8FC7\u672C\u9884\u89C8\u3002"),
    items.map((row, index) => h7(
      "article",
      { className: "jd-change", key: index, "data-patch-item": String(row.index ?? index) },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, row.op || "replace"),
        h7("span", null, "fidelity " + (row.fidelity || "unknown") + " \xB7 \u6BB5 " + (row.paragraphIndex ?? "\u672A\u8BB0\u5F55"))
      ),
      h7("div", { className: "jd-before" }, h7("small", null, "\u4FEE\u6539\u524D"), h7("p", null, row.before || "\uFF08\u63D2\u5165\uFF09")),
      h7("div", { className: "jd-after" }, h7("small", null, "\u4FEE\u6539\u540E"), h7("p", null, row.after || "\uFF08\u5220\u9664\uFF09"))
    )),
    (preview.errors || []).length > 0 && h7(
      "p",
      { className: "jd-error", role: "alert" },
      "\u88AB\u5177\u540D\u62D2\u7EDD\u7684\u6761\u76EE\uFF1A" + preview.errors.map((row) => "#" + (row.index ?? "?") + " " + (row.reason || "")).join("\uFF1B")
    ),
    typeof preview.approvalId === "string" && preview.approvalId !== "" ? h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: !!busy, "data-patch-approve": "1", onClick: () => onDecide?.("allow", preview) }, "\u6279\u51C6\u6267\u884C\uFF08\u672C\u6B21\u51B3\u5B9A\uFF09"),
      h7("button", { type: "button", disabled: !!busy, "data-patch-cancel": "1", onClick: () => onDecide?.("deny", preview) }, "\u53D6\u6D88")
    ) : h7("p", { className: "jd-muted" }, "\u672C\u6B21\u9884\u89C8\u672A\u7ED1\u5B9A\u5BA1\u6279\uFF08\u65E0 approvalId\uFF09\uFF0C\u4E0D\u5192\u5145\u53EF\u6279\u51C6\uFF1B\u6279\u51C6\u540E\u7684\u6267\u884C\u7531 Agent \u4FA7 docx_edit \u8D70\u73B0\u6709\u94FE\u3002")
  );
}
function renderReferenceFormatPanel({ busy, hasCurrent, form, result, onForm, onPick } = {}) {
  const changes = result && result.changes || {};
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u683C\u5F0F\u89C4\u8303\u5316", "data-ref-format": result ? String(result.document_id || "") : "" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u683C\u5F0F\u89C4\u8303\u5316"),
      h7("p", { className: "jd-muted" }, "\u9009\u53C2\u8003 DOCX\uFF0C\u6309\u5176\u9875\u9762\u51E0\u4F55\u4E0E\u9875\u7709/\u9875\u811A\u5BF9\u9F50\u9009\u4E2D section\uFF1B\u6B63\u6587\u5BF9\u8C61\u4E0D\u52A8\uFF0C\u7ED3\u679C\u5165\u5E93\u526F\u672C\u3001\u539F\u4EF6\u4E0D\u8986\u76D6\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7(
          "select",
          {
            value: form.scope,
            disabled: busy || !hasCurrent,
            "aria-label": "\u5BF9\u9F50\u8303\u56F4",
            onChange: (event) => onForm?.((state2) => ({ ...state2, scope: event.target.value }))
          },
          h7("option", { value: "all" }, "\u5168\u90E8 section"),
          h7("option", { value: "0" }, "\u7B2C 1 \u8282"),
          h7("option", { value: "1" }, "\u7B2C 2 \u8282"),
          h7("option", { value: "2" }, "\u7B2C 3 \u8282"),
          h7("option", { value: "0,1,2" }, "\u7B2C 1\u20133 \u8282")
        ),
        h7("button", { type: "button", disabled: busy || !hasCurrent, onClick: () => onPick?.() }, "\u9009\u62E9\u53C2\u8003 DOCX")
      )
    ),
    form.name && h7("p", { className: "jd-muted" }, "\u5BF9\u9F50\u76EE\u6807\uFF1A\u5F53\u524D\u6587\u4E66\u5DF2\u4FDD\u5B58\u7A3F \xB7 \u53C2\u8003\u4EF6\uFF1A" + form.name),
    result && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u6765\u6E90 " + result.source_document_id + "@r" + result.source_revision + " \u2192 \u526F\u672C " + result.document_id + "\uFF08\u7248\u672C r" + result.revision + "\uFF09"),
      h7("p", { className: "jd-muted" }, "\u4E0E\u539F\u4EF6\u5DEE\u5F02\uFF1A\u9875\u9762\u8282 " + (changes.page_sections_aligned ?? 0) + " \xB7 \u9875\u7709\u590D\u5236 " + (changes.headers_copied ?? 0) + " \xB7 \u9875\u811A\u590D\u5236 " + (changes.footers_copied ?? 0) + " \xB7 \u94FE\u63A5\u64A4\u6302 " + (changes.refs_unlinked ?? 0) + " \xB7 PAGE \u57DF\u4FDD\u7559 " + (changes.page_fields_preserved ?? 0)),
      (result.skipped || []).length > 0 && h7(
        "p",
        { className: "jd-error", role: "alert" },
        "\u5177\u540D\u8DF3\u8FC7\uFF1A" + result.skipped.map((row) => row.reason || row.item).join("\uFF1B")
      )
    )
  );
}
function renderComparePanel({ busy, hasCurrent, compare, onCompare, onSaveResult, onOpenResult, onCancelCompare }) {
  const invalidated = compare.preview && compare.baseRevision !== null && compare.currentRevision !== compare.baseRevision;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u53CC\u7248\u672C\u6BD4\u8F83" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u53CC\u7248\u672C\u6BD4\u8F83\uFF08\u7EA2\u7EBF\uFF09"),
      h7("p", { className: "jd-muted" }, "\u5F53\u524D\u5DF2\u4FDD\u5B58\u7A3F\u4E3A\u57FA\u51C6\uFF0C\u672C\u5730\u9009\u53C2\u8003 DOCX\uFF1BDocxodus \u5F15\u64CE\u672C\u5730\u751F\u6210\u771F\u5B9E Word \u7EA2\u7EBF\uFF08\u63D2\u5165/\u5220\u9664/\u79FB\u52A8\uFF09\uFF0C\u4E0D\u505A\u7F51\u7EDC\u4E0A\u4F20\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || !hasCurrent || compare.running, onClick: () => onCompare() }, "\u5BF9\u6BD4\u53C2\u8003\u7248\u672C"),
        compare.running && h7("button", { type: "button", onClick: () => onCancelCompare() }, "\u53D6\u6D88\u6BD4\u8F83")
      )
    ),
    (compare.baseRevision !== null || compare.otherName) && h7(
      "p",
      { className: "jd-muted" },
      "\u65B9\u5411\uFF1A\u5F53\u524D\u7A3F \u2194 \u53C2\u8003\u7A3F \xB7 \u57FA\u51C6\uFF1A" + (compare.documentTitle || "\u5F53\u524D\u7A3F") + "@V" + compare.baseRevision + " \xB7 \u53C2\u8003\uFF1A" + (compare.otherName || "\u2014")
    ),
    compare.running && h7("p", { className: "jd-muted", role: "status" }, "Docxodus \u6BD4\u8F83\u8FD0\u884C\u4E2D\uFF08\u9996\u6B21\u8FD0\u884C\u9700\u52A0\u8F7D\u672C\u5730 WASM\uFF0C\u53EF\u80FD\u9700\u8981\u6570\u5341\u79D2\uFF09\u2026"),
    compare.limitation && h7("p", { className: "jd-muted" }, compare.limitation),
    invalidated && h7("p", { className: "jd-error", role: "alert" }, "\u5F53\u524D\u7248\u672C\u5DF2\u53D8\u5316\uFF0C\u6BD4\u8F83\u9884\u89C8\u4F5C\u5E9F\u2014\u2014\u8BF7\u91CD\u65B0\u6BD4\u8F83\u540E\u518D\u53E6\u5B58\u3002"),
    compare.preview && !invalidated && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u9884\u89C8\u4FEE\u8BA2 " + compare.preview.revisions.length + " \u6761\uFF08\u4E0E\u5BFC\u51FA/\u53E6\u5B58\u4E3A\u540C\u4E00\u5B57\u8282\uFF09"),
      compare.preview.revisions.slice(0, 50).map((row, index) => h7(
        "p",
        { className: "jd-muted", key: index },
        (row.author ? row.author + " \xB7 " : "") + (row.type || row.revisionType || "revision") + "\uFF1A" + String(row.text || "").slice(0, 120)
      )),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, onClick: () => onSaveResult() }, "\u53E6\u5B58\u4E3A\u6BD4\u8F83\u7ED3\u679C"),
        h7("button", { type: "button", disabled: busy, onClick: () => onOpenResult() }, "\u4EE5\u65B0\u6587\u4E66\u6253\u5F00")
      )
    ),
    compare.notice && h7("p", { className: "jd-muted", role: "status" }, compare.notice)
  );
}
function renderStructuralPanel({ busy, hasCurrent, items, onApply, onDecide }) {
  const kindLabel = (row) => ({ paragraph_insert: "\u6BB5\u843D\u63D2\u5165", table_row_insert: "\u8868\u884C\u63D2\u5165", table_row_delete: "\u8868\u884C\u5220\u9664", paragraph_spacing_after: "\u6BB5\u8DDD\u8C03\u6574" })[row.kind] || row.kind;
  const targetText = (row) => {
    const target = row.view?.target || {};
    if (row.kind === "paragraph_insert") return "\u7B2C " + (target.body_paragraph_number || "?") + " \u6BB5" + (target.text ? "\u300C" + String(target.text).slice(0, 40) + "\u300D" + (row.operation?.position ? " " + row.operation.position : "") : "");
    if (row.kind === "table_row_insert" || row.kind === "table_row_delete") return "\u8868 " + target.table + " \u7B2C " + target.row + " \u884C\uFF08" + (target.columns || (target.cells || []).length || "?") + " \u5217\uFF09" + (row.kind === "table_row_delete" && target.cells ? " \xB7 \u539F cells \u5DF2\u51BB\u7ED3\u6838\u5BF9" : "");
    if (row.kind === "paragraph_spacing_after") return "\u6BB5\u300C" + String(target.text || row.operation?.paragraphText || "").slice(0, 30) + "\u300D\u6BB5\u540E\u8DDD " + (row.operation?.spacingAfterPoints ?? "?") + "pt\uFF08\u73B0 " + (target.directAfter?.kind === "twips" ? Number(target.directAfter.raw) / 20 + "pt" : target.directAfter?.kind || "\u9ED8\u8BA4") + "\uFF09";
    return row.kind;
  };
  const statusLabel = { prepared: "\u5F85\u5E94\u7528", applied: "\u5DF2\u5199\u5165\u4FEE\u8BA2\uFF08\u5F85\u51B3\u5B9A\uFF09", accepted: "\u5DF2\u63A5\u53D7", rejected: "\u5DF2\u62D2\u7EDD", stale: "\u5DF2\u8FC7\u671F" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u7ED3\u6784\u63D0\u6848" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u7ED3\u6784\u63D0\u6848 ", h7("span", null, items.length)),
      h7("p", { className: "jd-muted" }, "\u6BB5\u843D\u63D2\u5165/\u8868\u884C\u589E\u5220/\u6BB5\u8DDD\u8C03\u6574\u4EE5\u539F\u751F Word \u4FEE\u8BA2\u6210\u7EC4\u5199\u5165\uFF1B\u7ED3\u6784\u5361\u5E26\u76EE\u6807\u4F4D\u7F6E\u4E0E\u539F cells/\u6BB5\u8DDD\uFF0C\u4E0E\u4EC5\u6587\u672C\u5361\u533A\u5206\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u3002"),
    !items.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u6CA1\u6709\u7ED3\u6784\u63D0\u6848\uFF08Agent \u51C6\u5907\u540E\u51FA\u73B0\u5728\u8FD9\u91CC\uFF09\u3002"),
    items.map((row) => h7(
      "article",
      { className: "jd-change", key: row.id, "data-proposal-id": row.id, "data-kind": row.kind },
      h7("div", { className: "jd-change-meta" }, h7("strong", null, kindLabel(row) + " \xB7 " + (row.author || "Agent")), h7("span", null, statusLabel[row.status] || row.status + " \xB7 \u57FA\u51C6 r" + row.baseRevision)),
      h7("p", { className: "jd-muted" }, "\u76EE\u6807\uFF1A" + targetText(row)),
      h7("p", { className: "jd-muted" }, "\u7406\u7531\uFF1A" + (row.reason || "")),
      row.operation?.nativeOperation && h7("p", { className: "jd-notice" }, "\u8BE5\u76EE\u6807\u8D70 OnlyOffice \u539F\u751F typed \u4FEE\u8BA2\uFF08SetSpacingAfter\uFF09\uFF0C\u7531\u7F16\u8F91\u5668\u9762\u6267\u884C\u4FDD\u5B58\uFF1B\u6B64\u5361\u4E0D\u5199 OOXML \u5E03\u5C40\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        row.status === "prepared" && h7("button", { type: "button", disabled: busy || !!row.operation?.nativeOperation, onClick: () => onApply(row) }, "\u5E94\u7528"),
        row.status === "applied" && h7("button", { type: "button", disabled: busy, onClick: () => onDecide(row, "accept") }, "\u63A5\u53D7"),
        row.status === "applied" && h7("button", { type: "button", disabled: busy, onClick: () => onDecide(row, "reject") }, "\u62D2\u7EDD")
      )
    ))
  );
}
function renderExchangesPanel({ busy, hasCurrent, exchanges, form, onForm, onPrepare, onSent, onInspect, onReceipt, onAdopt, onRelink, onRefresh, input }) {
  const inspection = exchanges.inspection;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u53D1\u51FA/\u56DE\u7A3F", "data-exchanges-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u53D1\u51FA/\u56DE\u7A3F ", h7("span", null, (exchanges.items || []).length + " \u6761\u5F80\u6765")),
      h7("p", { className: "jd-muted" }, "\u4E0B\u8F7D\u767B\u8BB0\u7CBE\u786E\u53D1\u4EF6\u526F\u672C\uFF08\u666E\u901A\u4E0B\u8F7D\u4E0D\u8BB0 sent\uFF09\uFF1B\u56DE\u7A3F\u6309\u4E03\u4FE1\u53F7\u51FA\u5019\u9009\u5E76\u8981\u6C42\u4EBA\u5DE5\u786E\u8BA4\uFF0C\u6A21\u578B\u5EFA\u8BAE\u53EA\u662F\u5EFA\u8BAE\uFF1B\u786E\u8BA4\u91C7\u7528\u624D\u751F\u6210\u65B0\u7248\u672C\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u3002"),
    hasCurrent && h7(
      "div",
      { className: "jd-actions" },
      h7("input", { value: form.party, disabled: busy, placeholder: "\u5BF9\u65B9\uFF08party\uFF0C\u53EF\u7A7A\uFF09", "aria-label": "\u5BF9\u65B9", style: { width: 140 }, onChange: (event) => onForm({ ...form, party: event.target.value }) }),
      h7("input", { value: form.requestId, disabled: busy, placeholder: "\u8BF7\u6C42\u6807\u8BC6\uFF08\u53EF\u7A7A\uFF0C\u81EA\u52A8\uFF09", "aria-label": "\u8BF7\u6C42\u6807\u8BC6", style: { width: 160 }, onChange: (event) => onForm({ ...form, requestId: event.target.value }) }),
      h7("button", { type: "button", disabled: busy, onClick: onPrepare }, "\u51C6\u5907\u53D1\u4EF6\u526F\u672C"),
      exchanges.prepared && h7("button", { type: "button", disabled: busy, onClick: onSent }, "\u767B\u8BB0\u53D1\u4EF6"),
      h7("button", { type: "button", disabled: busy, onClick: () => input.current?.click() }, "\u4E0A\u4F20\u56DE\u7A3F\u68C0\u67E5"),
      h7("input", { type: "file", accept: ".docx", ref: input, hidden: true, onChange: (event) => {
        const file = event.target.files[0];
        event.target.value = "";
        if (file) onInspect(file);
      } })
    ),
    inspection && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u68C0\u67E5\u7ED3\u8BBA " + inspection.kind + " \xB7 \u5B8C\u6574 " + String(inspection.complete) + (inspection.warnings?.length ? " \xB7 \u8B66\u793A " + inspection.warnings.join("\uFF1B") : "")),
      (inspection.candidates || []).map((row) => h7(
        "article",
        { className: "jd-change", key: row.versionId, "data-return-candidate": row.versionId },
        h7("div", { className: "jd-change-meta" }, h7("strong", null, row.documentName + " r" + row.versionNumber), h7("span", null, "\u4FE1\u53F7 " + (row.signals.join("+") || "\uFF08\u65E0\u5F3A\u4FE1\u53F7\uFF09") + " \xB7 \u7F6E\u4FE1 " + row.score)),
        h7("p", { className: "jd-muted" }, row.reason)
      )),
      !(inspection.candidates || []).length && h7("p", { className: "jd-muted" }, inspection.reason || "\u6CA1\u6709\u5019\u9009\uFF1A\u786E\u8BA4\u4E3A\u65B0\u6587\u4E66\u6216\u624B\u5DE5\u9009\u57FA\u7248\u3002"),
      h7("p", { className: "jd-muted" }, "\u6A21\u578B\u5EFA\u8BAE\uFF1A\uFF08\u672C\u8F6E\u672A\u63A5\u6A21\u578B\u8584\u53E3\u2014\u2014\u4EBA\u5DE5\u786E\u8BA4\u4E0D\u53D7\u5176\u963B\u585E\uFF09"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { value: form.baseRevision, disabled: busy, placeholder: "\u57FA\u7248 revision", "aria-label": "\u57FA\u7248 revision", style: { width: 120 }, onChange: (event) => onForm({ ...form, baseRevision: event.target.value }) }),
        h7("button", { type: "button", disabled: busy, onClick: onReceipt }, "\u767B\u8BB0\u56DE\u7A3F\uFF08\u72EC\u7ACB artifact\uFF09"),
        h7("button", { type: "button", disabled: busy || !exchanges.receipt, onClick: onAdopt }, "\u786E\u8BA4\u91C7\u7528\uFF08\u751F\u6210\u65B0\u7248\u672C\uFF09"),
        h7("button", { type: "button", disabled: busy || !exchanges.receipt, onClick: onRelink }, "\u6539\u5173\u8054")
      )
    ),
    exchanges.receipt && h7("p", { className: "jd-muted", "data-return-receipt": exchanges.receipt.id }, "\u56DE\u7A3F\u5DF2\u767B\u8BB0 \xB7 " + exchanges.receipt.id + " \xB7 \u57FA\u7248 r" + (exchanges.receipt.baseRevision ?? "\u2014")),
    (exchanges.items || []).map((row) => h7("p", { className: "jd-muted", key: row.id }, (row.kind === "sent" ? "\u53D1\u51FA" : "\u6536\u5230") + " \xB7 " + (row.revision ?? row.receivedRevision ?? "\u2014") + " \xB7 " + (row.party || "\u672A\u8BB0\u5BF9\u65B9") + " \xB7 " + row.source))
  );
}
function renderClauseHistoryPanel({ busy, hasCurrent, query, onQuery, onSearch, onOpenSource }) {
  const result = query.result;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u6761\u6B3E\u6CBF\u9769", "data-history-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6761\u6B3E\u6CBF\u9769"),
      h7("p", { className: "jd-muted" }, "\u7C98\u8D34/\u8F93\u5165\u4E00\u6BB5\u5B8C\u6574\u6761\u6B3E\u539F\u6587\uFF0C\u6309\u5404\u4FDD\u5B58\u7248\u672C\u505A\u7CBE\u786E\u5BF9\u5E94\uFF08\u76F8\u4F3C\u4F46\u4E0D\u540C\u7684\u6761\u6B3E\u4E0D\u9ED8\u8BA4\u94FE\u63A5\uFF09\uFF1B\u6CA1\u8BB0\u5F55\u663E\u793A\u672A\u8BB0\u5F55\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u3002"),
    hasCurrent && h7(
      "div",
      { className: "jd-actions" },
      h7("textarea", {
        value: query.text,
        disabled: busy,
        rows: 2,
        placeholder: "\u6761\u6B3E\u539F\u6587\uFF08\u5B8C\u6574\u6BB5\u843D\uFF09",
        "aria-label": "\u6761\u6B3E\u539F\u6587",
        style: { flex: 1, font: "inherit" },
        onChange: (event) => onQuery({ ...query, text: event.target.value })
      }),
      h7("button", { type: "button", disabled: busy || !query.text.trim(), onClick: onSearch }, "\u67E5\u5386\u53F2")
    ),
    result && h7(
      "div",
      null,
      result.anchor?.status !== "verified" && h7("p", { className: "jd-error" }, "\u9009\u533A\u672A\u80FD\u5B9A\u4F4D\uFF1A" + (result.anchor?.reason || "")),
      (result.rounds || []).map((round) => h7(
        "article",
        { className: "jd-change", key: round.version.id, "data-history-round": round.version.id },
        h7("div", { className: "jd-change-meta" }, h7("strong", null, "r" + round.version.number + (round.version.linkedReturn ? "\uFF08\u56DE\u7A3F\u5206\u652F\uFF09" : "")), h7("span", null, round.status + (round.evidence ? " \xB7 " + round.evidence : ""))),
        round.reason && h7("p", { className: "jd-muted" }, round.reason),
        round.status === "verified" && (round.reasons || []).map((reason, index) => h7(
          "p",
          { className: "jd-muted", key: index },
          (reason.kind === "comment" ? "\u6279\u6CE8" : reason.kind === "decision" ? "\u51B3\u5B9A" : "\u8BB0\u5F55") + "\uFF1A" + (reason.text || "\uFF08\u65E0\u6587\u5B57\u8BB0\u5F55\uFF09") + " \xB7 \u4F5C\u8005 " + (reason.author || "\u672A\u8BB0\u5F55") + " \xB7 \u65E5\u671F " + (reason.date || "\u672A\u8BB0\u5F55") + " \xB7 \u6E90 " + (reason.source?.versionId || "\u672A\u8BB0\u5F55") + (reason.source?.id ? " \xB7 ID " + reason.source.id : "")
        )),
        round.status === "verified" && !(round.reasons || []).length && h7("p", { className: "jd-muted" }, "\u672A\u8BB0\u5F55\uFF08\u672C\u7248\u6CA1\u6709\u5BF9\u5E94\u6279\u6CE8/\u51B3\u5B9A\uFF0C\u4E0D\u7F16\u9020\u52A8\u673A\uFF09"),
        round.status === "verified" && h7(
          "div",
          { className: "jd-actions" },
          (round.reasons || []).length ? h7("button", { type: "button", disabled: busy, onClick: () => onOpenSource(round) }, "\u8DF3\u6E90\uFF08\u4E0B\u8F7D\u7CBE\u786E\u7269\u7406\u6587\u4EF6\uFF09") : null
        )
      ))
    )
  );
}
function renderMarkupPanel({ busy, hasCurrent, items, decisions, onDecision, onRefresh, onDecide }) {
  const chosen = Object.keys(decisions).length;
  const statusLabel = { supported: "", unsupported: "\u4E0D\u53EF\u81EA\u52A8\u5904\u7406", malformed: "\u7ED3\u6784\u5F02\u5E38", ambiguous: "\u6B67\u4E49" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u5BF9\u65B9\u4FEE\u8BA2\u4E0E\u6279\u6CE8", "data-markup-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5BF9\u65B9\u4FEE\u8BA2\u4E0E\u6279\u6CE8 ", h7("span", null, items.length + " \u6761")),
      h7("p", { className: "jd-muted" }, "\u9010\u6761 hold/\u63A5\u53D7/\u62D2\u7EDD\uFF1Bhold \u9879\u4E0D\u88AB\u8FDE\u5E26\uFF1B\u65E0\u6CD5\u72EC\u7ACB\u5E94\u7528\u5219\u6574\u6279\u4E0D\u5199\u7248\uFF1B\u540C\u540D\u4F5C\u8005\u7684\u5BF9\u65B9\u6539\u52A8\u4FDD\u6301\u53EF\u89C1\uFF0C\u4E0D\u7B97\u6211\u65B9\u6279\u51C6\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u3002"),
    hasCurrent && h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy, onClick: onRefresh }, "\u62C9\u53D6\u6E05\u5355"),
      h7("button", { type: "button", disabled: busy || !chosen, onClick: onDecide }, "\u6574\u6279\u51B3\u5B9A\uFF08" + chosen + "\uFF09")
    ),
    hasCurrent && !items.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6CA1\u6709\u5F85\u5904\u7406\u7684\u5BF9\u65B9\u4FEE\u8BA2\uFF08\u5148\u62C9\u53D6\u6E05\u5355\uFF09\u3002"),
    items.map((row) => h7(
      "article",
      { className: "jd-change", key: row.id, "data-markup-id": row.id, "data-markup-kind": row.kind },
      h7("div", { className: "jd-change-meta" }, h7("strong", null, row.author || "\u672A\u8BB0\u4F5C\u8005"), h7("span", null, row.kind + "/" + row.family + " \xB7 " + (row.scope || "body") + (statusLabel[row.status] ? " \xB7 " + statusLabel[row.status] : ""))),
      h7("p", { className: "jd-muted" }, "\u4F4D\u7F6E " + (row.locations || []).map((place) => (place.paragraph === null ? "?" : "\u6BB5" + place.paragraph) + (place.side ? "(" + place.side + ")" : "") + (place.container ? "[" + place.container + "]" : "")).join("\u3001") || "\uFF08\u672A\u5B9A\u4F4D\uFF09"),
      (row.text || "") !== "" && h7("p", null, row.text),
      row.diagnostic && h7("p", { className: "jd-error" }, "\u8BCA\u65AD " + row.diagnostic.code + "\uFF1A" + row.diagnostic.message),
      h7(
        "div",
        { className: "jd-actions" },
        [["accept", "\u63A5\u53D7"], ["reject", "\u62D2\u7EDD"], ["hold", "\u5F85\u8BAE"]].map(([value, label]) => h7("button", {
          type: "button",
          key: value,
          disabled: busy,
          onClick: () => onDecision(row.id, value),
          style: decisions[row.id] === value ? { fontWeight: 700 } : void 0
        }, label))
      )
    ))
  );
}
function renderRegistryPanel({ busy, hasCurrent, registry, onForm, onRefresh, onRegister, onApply }) {
  const status2 = registry.status;
  const items = status2?.items || [];
  const batches = status2?.batch || null;
  const statusLabel = { prepared: "prepared", applied_native_pending: "\u5DF2\u5199\u5165\u4FEE\u8BA2\uFF08\u5F85\u5F8B\u5E08\u51B3\u5B9A\uFF09", accepted_native: "\u5DF2\u63A5\u53D7\uFF08\u539F\u751F\uFF09", rejected: "\u5DF2\u62D2\u7EDD", superseded: "\u5DF2\u53D6\u4EE3\uFF08\u975E\u5426\u51B3\uFF09" };
  const statusClass = { superseded: "jd-muted", rejected: "jd-error" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u4FEE\u8BA2\u767B\u8BB0\u63D0\u6848", "data-registry-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u4FEE\u8BA2\u767B\u8BB0\u63D0\u6848 ", h7("span", null, items.length + " \u6761 \xB7 \u6279\u6B21 " + (batches?.batchId || "\u2014"))),
      h7("p", { className: "jd-muted" }, "\u767B\u8BB0\u51BB\u7ED3\u63D0\u6848\uFF08\u4E0D\u52A8\u539F\u4EF6\u5B57\u8282\uFF09\uFF1B\u67E5\u51B2\u7A81\u540E\u6210\u5957\u5E94\u7528\uFF08\u540C baseRevision\uFF0C\u7ED1\u5B9A\u4FDD\u5B58\u4E8B\u52A1\uFF09\uFF1Bsuperseded \u4E0E rejected \u5206\u8272\uFF1B\u5931\u8D25\u4ECD\u53EF\u67E5\u770B\u524D\u4E00\u6279 open_items\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u3002"),
    hasCurrent && h7(
      "div",
      { className: "jd-actions" },
      h7("input", { value: registry.form.target, disabled: busy, placeholder: "\u6BB5\u951A\uFF08\u539F\u6587\u77ED\u8BED\uFF09", "aria-label": "\u6BB5\u951A", style: { width: 180 }, onChange: (event) => onForm({ ...registry.form, target: event.target.value }) }),
      h7("input", { value: registry.form.before, disabled: busy, placeholder: "\u4FEE\u6539\u524D", "aria-label": "\u4FEE\u6539\u524D", style: { width: 140 }, onChange: (event) => onForm({ ...registry.form, before: event.target.value }) }),
      h7("input", { value: registry.form.after, disabled: busy, placeholder: "\u4FEE\u6539\u540E", "aria-label": "\u4FEE\u6539\u540E", style: { width: 140 }, onChange: (event) => onForm({ ...registry.form, after: event.target.value }) }),
      h7("input", { value: registry.form.reason, disabled: busy, placeholder: "\u7406\u7531\uFF08\u53EF\u7A7A\uFF09", "aria-label": "\u7406\u7531", style: { width: 140 }, onChange: (event) => onForm({ ...registry.form, reason: event.target.value }) }),
      h7("button", { type: "button", disabled: busy || !registry.form.target.trim() || !registry.form.before || !registry.form.after, onClick: onRegister }, "\u767B\u8BB0\u63D0\u6848"),
      h7("button", { type: "button", disabled: busy, onClick: onRefresh }, "\u67E5\u72B6\u6001/open_items"),
      h7("button", { type: "button", disabled: busy || !items.some((row) => row.status === "prepared"), onClick: onApply }, "\u6210\u5957\u5E94\u7528")
    ),
    batches && batches.openItems?.length ? h7("p", { className: "jd-notice" }, "\u672C\u6279 open_items\uFF1A" + batches.openItems.join("\uFF1B")) : null,
    batches && !batches.openItems?.length && batches.batchId ? h7("p", { className: "jd-muted" }, "\u672C\u6279\u6CA1\u6709 open_items\u3002") : null,
    items.map((row) => h7(
      "article",
      { className: "jd-change", key: row.id, "data-registry-id": row.id, "data-registry-status": row.status },
      h7("div", { className: "jd-change-meta" }, h7("strong", null, row.kind + " \xB7 r" + row.baseRevision), h7("span", { className: statusClass[row.status] }, statusLabel[row.status] || row.status)),
      h7("p", { className: "jd-muted" }, "\u6BB5\u951A\uFF1A" + row.target + (row.occurrence ? " #" + row.occurrence : "")),
      h7("div", { className: "jd-before" }, h7("small", null, "\u4FEE\u6539\u524D"), h7("p", null, row.before || row.find || "\uFF08\u2014\uFF09")),
      h7("div", { className: "jd-after" }, h7("small", null, "\u4FEE\u6539\u540E"), h7("p", null, row.after || "\uFF08\u2014\uFF09")),
      (row.reason || "") !== "" && h7("p", { className: "jd-muted" }, "\u7406\u7531\uFF1A" + row.reason)
    ))
  );
}
function renderProposalsPanel({ proposals, nativeRows, onAccept, onReject, busy } = {}) {
  const pending = (proposals || []).filter((row) => row.status === "pending" || row.status === "recheck");
  const actionButton = (text2, onClick, props = {}) => h7("button", { type: "button", disabled: !!busy, onClick, ...props }, text2);
  return h7(
    "div",
    { className: "jd-proposals", "aria-label": "\u53D8\u66F4\u63D0\u6848" },
    h7("h2", null, "\u53D8\u66F4\u63D0\u6848 ", h7("span", null, pending.length + " \u5F85\u5EFA\u8BAE \xB7 " + (nativeRows || []).length + " \u5DF2\u5199 native \u7EA2\u7EBF")),
    h7("p", { className: "jd-muted" }, "\u300C\u5F85\u5EFA\u8BAE\u300D\u8FD8\u6CA1\u5199\u8FDB\u539F\u4EF6\uFF08\u63A5\u53D7\u540E\u7531 Agent \u6309\u540C\u4E00\u539F\u4EF6\u94FE\u5199\u539F\u751F\u4FEE\u8BA2\uFF09\uFF1B\u300C\u5DF2\u5199 native \u7EA2\u7EBF\u300D\u662F\u5DF2\u5199\u5165\u7684 Word \u4FEE\u8BA2\uFF0C\u5728\u4FEE\u8BA2\u5BA1\u9605\u91CC\u9010\u9879\u5904\u7406\u3002"),
    !pending.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6CA1\u6709\u5F85\u5EFA\u8BAE\u3002"),
    pending.map((row) => h7(
      "article",
      { className: "jd-change", key: row.id, "data-proposal-id": row.id, "data-verification": row.verification || "verified" },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, row.author || "Agent"),
        h7("span", null, (row.status === "recheck" ? "\u5F85\u91CD\u6838 \xB7 " : "") + (row.kind || "\u5EFA\u8BAE") + " \xB7 \u57FA\u4E8E r" + row.base_revision)
      ),
      row.verification === "partial" && h7("p", { className: "jd-error" }, "\u90E8\u5206\u9A8C\u8BC1\u672A\u5B8C\u6210\uFF1A" + (row.verification_error || "\u6279\u8868\u683C\u56DE\u8BFB\u5931\u8D25\uFF0C\u672A\u786E\u8BA4\u5168\u90E8\u751F\u6548")),
      h7("p", { className: "jd-muted" }, "\u5B9A\u4F4D\uFF1A" + (row.anchor || "")),
      h7("div", { className: "jd-before" }, h7("small", null, "\u4FEE\u6539\u524D"), h7("p", null, row.before || "\uFF08\u63D2\u5165\uFF09")),
      h7("div", { className: "jd-after" }, h7("small", null, "\u4FEE\u6539\u540E"), h7("p", null, row.after || "\uFF08\u5220\u9664\uFF09")),
      h7("div", { className: "jd-actions" }, actionButton("\u63A5\u53D7", () => onAccept?.(row)), actionButton("\u62D2\u7EDD", () => onReject?.(row)))
    ))
  );
}
function renderTemplateBatchArea({ busy, batch, templates, onTemplate, onEncoding, onFile, onMapping, onPreview, onStart, onRetry, onCancel, onDownload, batchInput }) {
  const read = batch.read;
  const fields = read && read.fields || [];
  const columns = read && read.columns || [];
  const statusLabel = { queued: "\u6392\u961F", running: "\u751F\u6210\u4E2D", completed: "\u6210\u529F", failed: "\u5931\u8D25", cancelled: "\u5DF2\u53D6\u6D88", interrupted: "\u5DF2\u4E2D\u65AD", skipped: "\u5DF2\u8DF3\u8FC7" };
  return h7(
    "div",
    { className: "jd-batch", "aria-label": "\u6A21\u677F\u6279\u5904\u7406" },
    h7("h2", null, "\u6A21\u677F\u6279\u5904\u7406 ", h7("span", null, batch.rows.length ? batch.rows.length + " \u884C" : "\u5BFC\u5165\u6570\u636E\u2192\u5217\u6620\u5C04\u2192\u9010\u884C\u7ED3\u679C")),
    h7("p", { className: "jd-muted" }, "\u9009\u4E00\u4E2A DOCX \u6A21\u677F\uFF0C\u5BFC\u5165 Excel/CSV \u6570\u636E\uFF0C\u6838\u5BF9\u5217\u6620\u5C04\u540E\u9010\u884C\u751F\u6210\u72EC\u7ACB\u6210\u54C1\uFF1B\u5931\u8D25\u884C\u53EF\u53EA\u91CD\u8BD5\uFF0C\u6E90\u6A21\u677F\u539F\u4EF6\u4E0D\u6539\u3002"),
    h7(
      "div",
      { className: "jd-actions" },
      h7(
        "select",
        { value: batch.templateId, disabled: busy, onChange: (event) => onTemplate(event.target.value), "aria-label": "\u9009\u62E9\u6A21\u677F" },
        h7("option", { value: "", key: "" }, "\u9009\u62E9 DOCX \u6A21\u677F\u2026"),
        templates.filter((row) => row.docx_document_id).map((row) => h7("option", { value: row.id, key: row.id }, row.name + "\uFF08" + (row.engine || "legacy") + "\uFF09"))
      ),
      h7(
        "select",
        { value: batch.encoding, disabled: busy, onChange: (event) => onEncoding(event.target.value), "aria-label": "CSV \u7F16\u7801" },
        ["utf-8", "gb18030"].map((item) => h7("option", { value: item, key: item }, "CSV \u7F16\u7801 " + item))
      ),
      h7("button", { type: "button", disabled: busy || !batch.templateId, onClick: () => batchInput.current.click() }, "\u5BFC\u5165\u6570\u636E\u8868"),
      read && h7("button", { type: "button", disabled: busy, onClick: onPreview }, "\u9996\u884C\u9884\u89C8"),
      read && h7("button", { type: "button", disabled: busy, onClick: onStart }, "\u5F00\u59CB\u751F\u6210"),
      batch.batchId && batch.batchStatus === "running" && h7("button", { type: "button", disabled: busy, onClick: onCancel }, "\u505C\u6B62"),
      batch.batchId && h7("button", { type: "button", disabled: busy, onClick: onRetry }, "\u53EA\u91CD\u8BD5\u5931\u8D25\u884C")
    ),
    h7("input", { type: "file", accept: ".csv,.xlsx,.xls", ref: batchInput, hidden: true, onChange: (event) => {
      const file = event.target.files[0];
      event.target.value = "";
      if (file) onFile(file);
    } }),
    read && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u6570\u636E\u8868\uFF1A" + read.source + " \xB7 " + read.rows.length + " \u884C \xD7 " + read.columns.length + " \u5217 \xB7 \u5F15\u64CE " + (read.template.engine || "legacy") + " \xB7 \u6E90 r" + read.template.sourceRevision + (read.dropped.blank ? " \xB7 \u7A7A\u884C " + read.dropped.blank : "") + (read.dropped.header ? " \xB7 \u91CD\u590D\u8868\u5934 " + read.dropped.header : "")),
      h7(
        "details",
        null,
        h7("summary", null, "\u5217\u6620\u5C04 " + fields.length + " \u4E2A\u5B57\u6BB5\uFF08\u9009\u5217\u6216\u7559\u7A7A\uFF09"),
        fields.map((field3) => h7(
          "div",
          { className: "jd-actions", key: field3.key, style: { margin: "4px 0" } },
          h7("span", { style: { minWidth: 180 } }, field3.label + (field3.kind === "optional" ? "\uFF08\u53EF\u9009\u6761\u6B3E\uFF09" : "")),
          h7(
            "select",
            { value: batch.mapping[field3.key] || "", disabled: busy, onChange: (event) => onMapping(field3.key, event.target.value), "aria-label": field3.label + " \u6620\u5C04\u5217" },
            h7("option", { value: "", key: "" }, "\uFF08\u4E0D\u586B\uFF0C\u4FDD\u7559\u5360\u4F4D\uFF09"),
            columns.map((column) => h7("option", { value: column, key: column }, column))
          )
        ))
      ),
      batch.preview && h7("p", { className: "jd-muted" }, "\u9996\u884C\u9884\u89C8\uFF1A" + (batch.preview.missing.length ? "\u7F3A\u9879 " + batch.preview.missing.join("\u3001") + "\uFF08\u5360\u4F4D\u4FDD\u7559\u9AD8\u4EAE\uFF09" : "\u5168\u90E8\u5B57\u6BB5\u53EF\u586B \xB7 \u5F15\u64CE " + batch.preview.engine))
    ),
    batch.batchId && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u6279\u6B21 " + batch.batchId.slice(0, 8) + " \xB7 \u72B6\u6001 " + (batch.batchStatus || "\u2026")),
      batch.rows.map((row) => h7(
        "article",
        { className: "jd-change", key: row.row, "data-batch-row": row.row },
        h7("div", { className: "jd-change-meta" }, h7("strong", null, "\u8868\u683C\u7B2C " + row.row + " \u884C"), h7("span", null, (statusLabel[row.status] || row.status) + (row.documentId ? " \xB7 \u4EA7\u7269 r" + row.revision : ""))),
        row.status === "failed" && h7("p", { className: "jd-error" }, (row.error && row.error.code ? row.error.code + "\uFF1A" : "") + (row.error && row.error.message || "\u5931\u8D25") + (row.missing.length ? "\uFF08\u7F3A\uFF1A" + row.missing.join("\u3001") + "\uFF09" : "")),
        !!(row.missing.length && row.status !== "failed") && h7("p", { className: "jd-muted" }, "\u672A\u586B\uFF08\u5360\u4F4D\u4FDD\u7559\uFF09\uFF1A" + row.missing.join("\u3001")),
        h7(
          "div",
          { className: "jd-actions" },
          !!row.documentId && h7("button", { type: "button", disabled: busy, onClick: () => onDownload(row) }, "\u4E0B\u8F7D\u6210\u54C1")
        )
      ))
    )
  );
}
function renderFieldsPanel({ busy, fields, fieldTypes, onCreate, onUpdate, onRemove, defaultValueDraft, onDefaultValueDraft } = {}) {
  const list = fields || [];
  const types = fieldTypes || [];
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u6A21\u677F\u5B57\u6BB5", "data-fields-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6A21\u677F\u5B57\u6BB5 ", h7("span", null, list.length + " \u4E2A\u5B57\u6BB5 \xB7 " + types.length + " \u79CD\u7C7B\u578B")),
      h7("p", { className: "jd-muted" }, "\u5B57\u6BB5\u7C7B\u578B / \u987A\u5E8F / \u5FC5\u586B / \u5171\u4EAB\u9ED8\u8BA4\u503C\u3002machineName \u662F\u6620\u5C04\u7A33\u5B9A\u952E\u4E0D\u53EF\u6539\uFF1B\u5C55\u793A\u540D\u53EF\u6539\uFF0C\u6539\u540E\u6620\u5C04\u4E0D\u53D8\u3002")
    ),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy, onClick: () => onCreate?.() }, "\u65B0\u5EFA\u5B57\u6BB5")
    ),
    !list.length && h7("p", { className: "jd-muted" }, "\u8BE5\u5185\u5BB9\u7C7B\u578B\u8FD8\u6CA1\u6709\u7ED1\u5B9A\u5B57\u6BB5\u3002"),
    list.map((field3) => h7(
      "article",
      { className: "jd-change", key: field3.id, "data-ct-field-id": field3.id },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, (field3.displayName || field3.machineName) + "\uFF08" + field3.machineName + "\uFF09"),
        h7("span", null, "\u7B2C " + (Number(field3.order) || 0) + " \u4F4D" + (field3.required ? " \xB7 \u5FC5\u586B" : ""))
      ),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, onClick: () => onUpdate?.(field3, "displayName") }, "\u6539\u5C55\u793A\u540D"),
        h7("button", { type: "button", disabled: busy, onClick: () => onUpdate?.(field3, "required") }, field3.required ? "\u53D6\u6D88\u5FC5\u586B" : "\u8BBE\u4E3A\u5FC5\u586B"),
        h7("button", { type: "button", disabled: busy, onClick: () => onUpdate?.(field3, "order") }, "\u6539\u987A\u5E8F"),
        h7("button", { type: "button", disabled: busy, onClick: () => onRemove?.(field3) }, "\u89E3\u9664\u7ED1\u5B9A")
      ),
      h7("p", { className: "jd-muted" }, "\u5171\u4EAB\u9ED8\u8BA4\u503C\uFF1A" + (field3.defaultValue === void 0 || field3.defaultValue === "" ? "\uFF08\u672A\u8BBE\uFF09" : JSON.stringify(field3.defaultValue)) + (defaultValueDraft && defaultValueDraft.fieldId === field3.id ? " \xB7 \u8349\u7A3F\uFF1A" + defaultValueDraft.value : "")),
      defaultValueDraft && defaultValueDraft.fieldId === field3.id && h7(
        "div",
        { className: "jd-actions" },
        h7("input", { value: defaultValueDraft.value, onChange: (event) => onDefaultValueDraft?.({ fieldId: field3.id, value: event.target.value }), "aria-label": field3.machineName + " \u9ED8\u8BA4\u503C\u8349\u7A3F" }),
        h7("button", { type: "button", disabled: busy, onClick: () => onDefaultValueDraft?.({ fieldId: field3.id, commit: true, value: defaultValueDraft.value }) }, "\u4FDD\u5B58\u9ED8\u8BA4\u503C")
      )
    ))
  );
}
function renderFormEntry({ busy, form, values, fieldErrors, onValue, onSubmit } = {}) {
  const fields = form?.fields || [];
  const nativeType = (field3) => ({ date: "date", decimal: "number", number: "number", phone: "tel", email: "email", url: "url" })[(field3.fieldType || field3.type || "").toLowerCase()] || "text";
  const errorFor = (field3) => (fieldErrors || []).find((row) => row.fieldId === field3.fieldId || row.fieldId === field3.id);
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8868\u5355\u586B\u5199", "data-form-entry": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, form?.name || "\u8868\u5355"),
      h7("p", { className: "jd-muted" }, "\u6309\u5B57\u6BB5\u7C7B\u578B\u505A\u6D4F\u89C8\u5668\u539F\u751F\u7EA6\u675F\uFF1B\u63D0\u4EA4\u540E\u670D\u52A1\u7AEF\u9010\u5B57\u6BB5\u6821\u9A8C\uFF0C\u9519\u8BEF\u5728\u5BF9\u5E94\u5B57\u6BB5\u4F4D\u7F6E\u663E\u793A\u3002")
    ),
    fields.map((field3) => {
      const error = errorFor(field3);
      const key = field3.machineName || field3.fieldId;
      return h7(
        "div",
        { className: "jd-actions", key: field3.id, "data-entry-field": field3.fieldId, style: { margin: "6px 0", flexDirection: "column", alignItems: "stretch" } },
        h7("label", null, (field3.machineName || field3.fieldId) + (field3.validations?.some((v) => (v.validation?.rule || v.rule) === "required") ? " *" : "")),
        h7("input", { type: nativeType(field3), value: values?.[key] ?? "", disabled: busy, onChange: (event) => onValue?.(field3, event.target.value), "aria-label": field3.machineName || field3.fieldId }),
        error && h7("p", { className: "jd-error", role: "alert", "data-entry-error": field3.fieldId }, error.message || "\u6821\u9A8C\u5931\u8D25")
      );
    }),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy || !fields.length, onClick: () => onSubmit?.() }, "\u63D0\u4EA4\u8868\u5355")
    )
  );
}
function renderBulkScopePanel({ busy, bulk, progress, onBulkScope }) {
  const literal = (bulk.literal || "").trim(), author = bulk.author || "";
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u6309\u7C92\u5EA6\u6279\u91CF\u5904\u7F6E", "data-bulk-scope": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6309\u7C92\u5EA6\u6279\u91CF\u5904\u7F6E"),
      h7("p", { className: "jd-muted" }, "\u6309\u5B57\u9762\uFF08\u542B\u8BE5\u6587\u5B57\u7684\u5168\u90E8\u4FEE\u8BA2\uFF09/\u6309\u4F5C\u8005\uFF08\u7CBE\u786E\u540C\u540D\uFF0C\u542B\u65E0\u6587\u5B57\u9879\uFF09/\u5168\u90E8\uFF1A\u786E\u8BA4\u5BF9\u8BDD\u6846\u5217\u51FA\u5C06\u5904\u7F6E\u7684 native ID\uFF1B\u987A\u5E8F\u9010\u9879\u5904\u7F6E\uFF0C\u4E00\u9879\u5931\u8D25\u8BB0\u5F55\u540E\u7EE7\u7EED\uFF0C\u7ED3\u675F\u4E0E\u539F\u751F\u4FEE\u8BA2\u5B9E\u9645\u6570\u5BF9\u8D26\u3002")
    ),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy || literal === "", onClick: () => onBulkScope("literal", "accept") }, "\u6309\u5B57\u9762\u6279\u91CF\u63A5\u53D7"),
      h7("button", { type: "button", disabled: busy || literal === "", onClick: () => onBulkScope("literal", "reject") }, "\u6309\u5B57\u9762\u6279\u91CF\u62D2\u7EDD"),
      h7("button", { type: "button", disabled: busy || author === "", onClick: () => onBulkScope("author", "accept") }, "\u6309\u4F5C\u8005\u6279\u91CF\u63A5\u53D7"),
      h7("button", { type: "button", disabled: busy || author === "", onClick: () => onBulkScope("author", "reject") }, "\u6309\u4F5C\u8005\u6279\u91CF\u62D2\u7EDD"),
      h7("button", { type: "button", disabled: busy, onClick: () => onBulkScope("all", "accept") }, "\u5168\u90E8\u63A5\u53D7"),
      h7("button", { type: "button", disabled: busy, onClick: () => onBulkScope("all", "reject") }, "\u5168\u90E8\u62D2\u7EDD")
    ),
    literal !== "" && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u5B57\u9762\uFF1A" + literal),
    author !== "" && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u4F5C\u8005\uFF1A" + author),
    progress && h7(
      "p",
      { className: "jd-muted", role: "status", "data-bulk-progress": progress.done + "/" + progress.total },
      "\u8FDB\u5EA6 " + progress.done + "/" + progress.total + " \xB7 \u6210\u529F " + progress.succeeded + " \xB7 \u5931\u8D25 " + progress.failed + (progress.remaining !== void 0 ? " \xB7 \u5269\u4F59\u4FEE\u8BA2 " + progress.remaining + " \u9879" : "")
    )
  );
}
function renderReviewsPanel({ busy, hasCurrent, reviewInput, onReviewInput, onPrecheck, onSubmit, onUndo, contractStale }) {
  const item = reviewInput.precheck;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u5BA1\u67E5\u8F93\u5165", "data-reviews-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5BA1\u67E5\u8F93\u5165"),
      h7("p", { className: "jd-muted" }, "\u5B9A\u4F4D\u77ED\u8BED\uFF08\u5FC5\u586B\uFF09\u4E0E\u4E0A\u4E0B\u6587/\u5EFA\u8BAE/\u6539\u6587\uFF08\u53EF\u9009\uFF09\uFF1A\u6838\u9A8C\u672A\u552F\u4E00\u5B9A\u4F4D\u3001\u7F3A\u5EFA\u8BAE\u3001\u8D85\u8303\u56F4\u6216\u542B\u65B0\u589E\u5F85\u5B9A\u5185\u5BB9\u7684\u610F\u89C1\u53EA\u51FA\u610F\u89C1\u5361\uFF0C\u4E0D\u5199\u6B63\u6587\u3002")
    ),
    contractStale && h7("p", { className: "jd-notice", role: "note", "data-contract-review-stale": contractStale }, contractStale + "\uFF08\u53EA\u8BFB\u63D0\u793A\uFF0C\u4E0D\u5F71\u54CD\u7EE7\u7EED\u7F16\u8F91\u6216\u63D0\u4EA4\u5BA1\u67E5\u3002\uFF09"),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u63D0\u4EA4\u5BA1\u67E5\u3002"),
    hasCurrent && h7(
      "div",
      null,
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { value: reviewInput.find, disabled: busy, placeholder: "\u5B9A\u4F4D\u77ED\u8BED\uFF08\u5FC5\u586B\uFF09", "aria-label": "\u5BA1\u67E5\u5B9A\u4F4D\u77ED\u8BED", style: { width: 200 }, onChange: (event) => onReviewInput({ ...reviewInput, find: event.target.value }) }),
        h7("input", { value: reviewInput.context, disabled: busy, placeholder: "\u4E0A\u4E0B\u6587\uFF08\u53EF\u9009\uFF09", "aria-label": "\u5BA1\u67E5\u4E0A\u4E0B\u6587", style: { width: 140 }, onChange: (event) => onReviewInput({ ...reviewInput, context: event.target.value }) })
      ),
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { value: reviewInput.suggestion, disabled: busy, placeholder: "\u4FEE\u6539\u5EFA\u8BAE\uFF08\u53EF\u5199\u9879\u5FC5\u586B\uFF09", "aria-label": "\u5BA1\u67E5\u4FEE\u6539\u5EFA\u8BAE", style: { width: 220 }, onChange: (event) => onReviewInput({ ...reviewInput, suggestion: event.target.value }) }),
        h7("input", { value: reviewInput.replace, disabled: busy, placeholder: "\u6539\u6587\u5185\u5BB9\uFF08\u53EF\u9009\uFF0C\u7F3A\u7701\u6309\u5EFA\u8BAE\uFF09", "aria-label": "\u5BA1\u67E5\u6539\u6587\u5185\u5BB9", style: { width: 220 }, onChange: (event) => onReviewInput({ ...reviewInput, replace: event.target.value }) })
      ),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || reviewInput.find.trim() === "", onClick: onPrecheck }, "\u6838\u9A8C\u53EF\u5199\u6027\uFF08precheck\uFF09"),
        h7("button", { type: "button", disabled: busy || reviewInput.find.trim() === "", onClick: onSubmit }, "\u63D0\u4EA4\u5BA1\u67E5\uFF08\u62A2\u9501\uFF09"),
        h7("button", { type: "button", disabled: busy || !reviewInput.review, onClick: onUndo }, "\u64A4\u9500\u672C\u6B21\u5BA1\u67E5")
      ),
      item && h7(
        "p",
        { className: item.eligible ? "jd-muted" : "jd-error", role: "status", "data-precheck-reason": item.reason || "ok" },
        "\u6838\u9A8C\uFF1A" + (item.eligible ? "\u53EF\u5199\uFF08\u552F\u4E00\u547D\u4E2D\u4E14\u6709\u5EFA\u8BAE\uFF09" : item.reason)
      ),
      reviewInput.review && h7(
        "p",
        { className: "jd-muted", "data-review-state": reviewInput.review.status },
        "\u672C\u6B21\u5BA1\u67E5 " + String(reviewInput.review.id).slice(0, 8) + " \xB7 \u57FA\u7248 r" + reviewInput.review.base_revision + " \xB7 \u5E8F " + reviewInput.review.issue_seq + " \xB7 \u72B6\u6001 " + reviewInput.review.status
      )
    )
  );
}
function renderTrackedPanel({ busy, items, scope, bulk, onBulk, onDecide }) {
  const authors = [...new Set((items || []).map((row) => row.author).filter(Boolean))];
  const workset = trackedBulkWorkset(items, bulk);
  const allChecked = workset.length > 0 && workset.every((row) => bulk.checked[row.id]);
  const someChecked = workset.some((row) => bulk.checked[row.id]);
  const kindLabel = { ins: "\u63D2\u5165", del: "\u5220\u9664" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "Word \u4FEE\u8BA2\u6E05\u5355", "data-tracked-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "Word \u4FEE\u8BA2\u6E05\u5355 ", h7("span", null, (items || []).length)),
      h7("p", { className: "jd-muted" }, "\u6587\u6863\u6B63\u6587 Word \u539F\u751F\u4FEE\u8BA2\u679A\u4E3E\uFF08" + (scope || "word/document.xml") + "\uFF09\uFF1B\u7F3A\u65E5\u671F\u663E\u793A\u672A\u8BB0\u5F55\u3002\u6309\u7C92\u5EA6\u7B5B\u9009\u51FA\u5DE5\u4F5C\u96C6\uFF0C\u52FE\u9009\u540E\u6574\u6279\u63A5\u53D7/\u62D2\u7EDD\uFF1B\u7A7A\u7B5B\u9009\u4E0D\u505A\u9690\u5F0F\u5168\u9009\u3002")
    ),
    h7(
      "div",
      { className: "jd-actions" },
      h7(
        "select",
        { value: bulk.grain, disabled: busy, "aria-label": "\u7B5B\u9009\u7C92\u5EA6", onChange: (event) => onBulk({ ...bulk, grain: event.target.value, checked: {} }) },
        [["literal", "\u6309\u5B57\u9762"], ["author", "\u6309\u4F5C\u8005"], ["all", "\u5168\u90E8"]].map(([value, label]) => h7("option", { value, key: value }, label))
      ),
      bulk.grain === "literal" && h7("input", { type: "text", value: bulk.literal, disabled: busy, placeholder: "\u5305\u542B\u6587\u5B57\uFF08\u7A7A=\u4E0D\u9009\uFF09", "aria-label": "\u6309\u5B57\u9762\u7B5B\u9009", style: { width: 150 }, onChange: (event) => onBulk({ ...bulk, literal: event.target.value, checked: {} }) }),
      bulk.grain === "author" && h7(
        "select",
        { value: bulk.author, disabled: busy, "aria-label": "\u6309\u4F5C\u8005\u7B5B\u9009", onChange: (event) => onBulk({ ...bulk, author: event.target.value, checked: {} }) },
        h7("option", { value: "", key: "" }, "\u9009\u62E9\u4F5C\u8005\uFF08\u7A7A=\u4E0D\u9009\uFF09"),
        authors.map((name) => h7("option", { value: name, key: name }, name))
      ),
      workset.length > 0 && h7("label", null, h7("input", { type: "checkbox", checked: allChecked, disabled: busy, "aria-label": "\u5168\u9009\u5DE5\u4F5C\u96C6", onChange: (event) => onBulk({ ...bulk, checked: Object.fromEntries(workset.map((row) => [row.id, event.target.checked])) }) }), "\u5168\u9009\u5DE5\u4F5C\u96C6"),
      h7("button", { type: "button", disabled: busy || !someChecked, onClick: () => onDecide("accept") }, "\u63A5\u53D7\u6240\u9009"),
      h7("button", { type: "button", disabled: busy || !someChecked, onClick: () => onDecide("reject") }, "\u62D2\u7EDD\u6240\u9009")
    ),
    workset.length === 0 && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u7B5B\u9009\u6CA1\u6709\u4FEE\u8BA2\uFF08\u7A7A\u7B5B\u9009\u4E0D\u505A\u9690\u5F0F\u5168\u9009\uFF09\u3002"),
    workset.map((row) => h7(
      "article",
      { className: "jd-change", key: row.id, "data-tracked-id": row.id },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("label", null, h7("input", { type: "checkbox", checked: !!bulk.checked[row.id], disabled: busy, "aria-label": "\u9009\u62E9\u4FEE\u8BA2 #" + row.id, onChange: (event) => onBulk({ ...bulk, checked: { ...bulk.checked, [row.id]: event.target.checked } }) }), " #" + row.id),
        h7("span", null, kindLabel[row.kind] || row.kind)
      ),
      h7("p", { className: "jd-muted" }, "\u4F5C\u8005 " + (row.author || "\u672A\u8BB0\u5F55") + " \xB7 \u65E5\u671F " + (row.date || "\u672A\u8BB0\u5F55")),
      (row.text || "") !== "" && h7("p", null, row.text)
    ))
  );
}
function renderTurnGroups({ busy, proposals, onDownload }) {
  const groups = /* @__PURE__ */ new Map();
  for (const row of proposals || []) {
    if (!row.turnId) continue;
    const group = groups.get(row.turnId) || { turnId: row.turnId, members: [] };
    group.members.push(row);
    groups.set(row.turnId, group);
  }
  if (!groups.size) return null;
  return h7("div", { className: "jd-turn-groups", "data-turn-groups": "1" }, [...groups.values()].map((group) => h7(
    "article",
    { className: "jd-change", key: group.turnId, "data-turn-id": group.turnId },
    h7("div", { className: "jd-change-meta" }, h7("strong", null, "Agent \u4FEE\u8BA2\u7EC4 " + String(group.turnId).slice(0, 14)), h7("span", null, group.members.length + " \u6B21\u8C03\u7528")),
    group.members.map((member) => h7("p", { className: "jd-muted", key: member.id }, "r" + member.revision + " \xB7 " + (member.before || "\uFF08\u63D2\u5165\uFF09") + " \u2192 " + (member.after || "\uFF08\u5220\u9664\uFF09") + " \xB7 " + (member.status || ""))),
    h7("div", { className: "jd-actions" }, h7("button", { type: "button", disabled: busy, onClick: () => onDownload(group) }, "\u4E0B\u8F7D\u6700\u7EC8\u4FEE\u8BA2\u7A3F"))
  )));
}
function renderBlocksPanel({ busy, blocks, importResult, renderError, onInsert, onRender, onImportFile, onImportStart, importInput, importMapping, onImportMapping } = {}) {
  const list = blocks || [];
  const kindLabel = { content: "\u6B63\u6587\u7247\u6BB5", dataset: "\u6570\u636E\u96C6\u56FE\u8868" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u5757\u5E93", "data-blocks-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5757\u5E93 ", h7("span", null, list.length + " \u4E2A\u5757")),
      h7("p", { className: "jd-muted" }, "\u6B63\u6587\u7247\u6BB5\u4E0E\u6570\u636E\u96C6\u56FE\u8868\u5206\u7C7B\u578B\u5C55\u793A\uFF1B\u63D2\u5165\u751F\u6210\u72EC\u7ACB\u526F\u672C\u4E0D\u6539\u5757\u5E93\uFF1BCSV \u6279\u91CF\u5BFC\u5165\u6309\u884C\u56DE\u6267\u3002")
    ),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy, onClick: () => onImportFile?.() }, "\u5BFC\u5165\u5757\u6A21\u677F CSV"),
      h7("input", { type: "file", accept: ".csv", ref: importInput, hidden: true, onChange: (event) => {
        const file = event.target.files[0];
        event.target.value = "";
        if (file) onImportStart?.(file);
      } }),
      h7("input", { value: importMapping?.body ?? "", disabled: busy, placeholder: "\u6B63\u6587\u5217\u540D", onChange: (event) => onImportMapping?.({ ...importMapping, body: event.target.value }), "aria-label": "\u6B63\u6587\u5217\u540D", style: { maxWidth: 140 } })
    ),
    importResult && h7(
      "p",
      { className: "jd-muted", "data-import-result": "1" },
      "\u5BFC\u5165 " + importResult.total + " \u884C\uFF1A\u6210\u529F " + (importResult.total - importResult.failed) + "\uFF0C\u5931\u8D25 " + importResult.failed
    ),
    importResult?.results?.map((row) => h7(
      "p",
      { className: row.ok ? "jd-muted" : "jd-error", key: row.row, "data-import-row": row.row },
      "\u7B2C " + row.row + " \u884C\uFF1A" + (row.ok ? "\u6210\u529F\uFF08" + row.title + "\uFF09" : row.error || "\u5931\u8D25")
    )),
    list.map((block2) => h7(
      "article",
      { className: "jd-change", key: block2.id, "data-block-id": block2.id, "data-block-kind": block2.kind },
      h7("div", { className: "jd-change-meta" }, h7("strong", null, block2.title), h7("span", null, (kindLabel[block2.kind] || block2.kind) + " \xB7 v" + block2.version)),
      block2.kind === "content" && h7("p", { className: "jd-muted" }, String(block2.body || "").slice(0, 160)),
      block2.kind === "dataset" && renderError && renderError.blockId === block2.id && h7("p", { className: "jd-error", role: "alert", "data-render-error": block2.id }, renderError.message),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, onClick: () => onInsert?.(block2) }, "\u63D2\u5165\u4E3A\u72EC\u7ACB\u526F\u672C"),
        block2.kind === "dataset" && h7("button", { type: "button", disabled: busy, onClick: () => onRender?.(block2) }, "\u6E32\u67D3\u56FE\u8868")
      )
    ))
  );
}
var OFFICE_ERROR_HINTS = {
  protected: "\u6587\u4E66\u53D7\u4FDD\u62A4\u6216\u53EA\u8BFB\uFF0C\u65E0\u6CD5\u4FEE\u6539\uFF1A\u8BF7\u5728\u7F16\u8F91\u5668\u300C\u4FDD\u62A4/\u9650\u5236\u7F16\u8F91\u300D\u83DC\u5355\u89E3\u9664\u9650\u5236\uFF0C\u6216\u53E6\u5B58\u526F\u672C\u540E\u64CD\u4F5C\u3002",
  not_found: "\u76EE\u6807\u6587\u672C\u672A\u5728\u6587\u4E66\u4E2D\u627E\u5230\uFF1A\u8BF7\u6838\u5BF9\u539F\u6587\uFF08\u5F15\u53F7\u3001\u6807\u70B9\u6216\u81EA\u52A8\u7F16\u53F7\u53EF\u80FD\u4E0E\u6B63\u6587\u4E0D\u540C\uFF09\u3002",
  anchor_ambiguous: "\u76EE\u6807\u6587\u672C\u5728\u6587\u4E66\u4E2D\u51FA\u73B0\u591A\u5904\uFF1A\u8BF7\u5148\u9009\u4E2D\u5177\u4F53\u4F4D\u7F6E\u518D\u64CD\u4F5C\uFF0C\u6216\u8865\u5145\u4E0A\u4E0B\u6587\u540E\u91CD\u8BD5\u3002",
  unsupported: "\u5F53\u524D\u7F16\u8F91\u5668\u4E0D\u652F\u6301\u8BE5\u64CD\u4F5C\uFF1A\u8BF7\u5728 Word/OnlyOffice \u539F\u751F\u83DC\u5355\u4E2D\u5904\u7406\u3002"
};
function officeError(kind, message) {
  const hint = OFFICE_ERROR_HINTS[kind] || "\u6587\u4E66\u64CD\u4F5C\u672A\u5B8C\u6210\u3002";
  const error = new Error(message ? hint + "\uFF08" + message + "\uFF09" : hint);
  error.name = "OfficeError";
  error.kind = kind;
  error.code = kind;
  return error;
}
function officeUnknownError(operation, failure) {
  const message = String(failure && failure.message || failure || "");
  const error = new Error(operation + "\u672A\u5B8C\u6210\uFF1A" + (message || "\u539F\u56E0\u672A\u77E5"));
  error.name = "OfficeError";
  error.kind = "unknown";
  error.code = failure && failure.code ? failure.code : void 0;
  return error;
}
function documentProtectionState(api2) {
  if (!api2 || typeof api2.asc_getDocumentProtection !== "function") return null;
  let state2;
  try {
    state2 = api2.asc_getDocumentProtection();
  } catch {
    return null;
  }
  const editType = state2 && typeof state2.asc_getEditType === "function" ? state2.asc_getEditType() : null;
  if (state2 == null || editType == null || editType === 2) return null;
  const labels = { 0: "\u4EC5\u6279\u6CE8", 1: "\u4EC5\u8868\u5355", 3: "\u53EA\u8BFB", 4: "\u4EC5\u4FEE\u8BA2" };
  return { kind: "protected", reason: "\u6587\u4E66\u5DF2\u8BBE\u7F6E\u4FDD\u62A4\uFF1A" + (labels[editType] || "\u9650\u5236\u7F16\u8F91"), editType };
}
var WORD_SEARCH_LIMIT = 255;
function searchWindow(query) {
  const firstLine = query.split(/\r\n|\r|\n/).map((s) => s.trim()).find(Boolean);
  const line = firstLine ?? query;
  if (line.length <= WORD_SEARCH_LIMIT) return line;
  const slice = line.slice(0, WORD_SEARCH_LIMIT);
  const lastSpace = slice.lastIndexOf(" ");
  return lastSpace > 40 ? slice.slice(0, lastSpace) : slice;
}
function stripLeadingEnumerator(s) {
  const stripped = s.replace(
    /^\s*(?:section|article|clause|第)?\s*(?:\d+(?:\.\d+)*[.]?(?:条|款|项)?|\([a-z0-9]{1,4}\)|[a-z]{1,2}[.)]|[ivxlcdm]+[.)])\s+/i,
    ""
  );
  return stripped !== s ? stripped.trim() : "";
}
var FULLWIDTH_TO_HALF = { "\uFF0C": ",", "\u3002": ".", "\uFF1A": ":", "\uFF1B": ";", "\uFF08": "(", "\uFF09": ")", "\u300A": "<", "\u300B": ">", "\uFF02": '"', "\u201C": '"', "\u201D": '"', "\u2018": "'", "\u2019": "'", "\uFF01": "!", "\uFF1F": "?", "\u3010": "[", "\u3011": "]", "\u3001": ",", "\uFF0D": "-", "\uFF5E": "~", "\uFF05": "%", "\uFF0B": "+", "\uFF1D": "=", "\uFF03": "#", "\uFF0A": "*", "\uFF20": "@", "\u3000": " " };
var HALF_TO_FULL = { ",": "\uFF0C", ".": "\u3002", ":": "\uFF1A", ";": "\uFF1B", "(": "\uFF08", ")": "\uFF09", "!": "\uFF01", "?": "\uFF1F" };
var normalizeHalf = (s) => s.replace(/[，。：；（）《》＂“”‘’！？【】、－～％＋＝＃＊＠　]/g, (ch) => FULLWIDTH_TO_HALF[ch] ?? ch);
var normalizeFull = (s) => s.replace(/[,.;:()!?]/g, (ch) => HALF_TO_FULL[ch] ?? ch);
var collapseSpace = (s) => s.replace(/\s+/g, " ").trim();
function gatherExtraScopes(doc) {
  const scopes = [];
  let sections = [];
  try {
    sections = doc.GetSections() || [];
  } catch {
    sections = [];
  }
  const scanElements = (container, scope) => {
    const texts = [];
    try {
      const count = container.GetElementsCount();
      for (let index = 0; index < count; index++) {
        const element = container.GetElement(index);
        const text2 = element && typeof element.GetText === "function" ? element.GetText() : "";
        if (text2 && text2.trim()) texts.push(text2.trim());
      }
    } catch {
      texts.length = 0;
    }
    if (texts.length > 0) scopes.push({ scope, texts, ranges: null });
  };
  for (const section of sections) {
    let header = null, footer = null;
    try {
      header = section.GetHeader("default", false);
    } catch {
      header = null;
    }
    try {
      footer = section.GetFooter("default", false);
    } catch {
      footer = null;
    }
    if (header) scanElements(header, "\u9875\u7709");
    if (footer) scanElements(footer, "\u9875\u811A");
  }
  for (const [method, scope] of [["GetFootnotesFirstParagraphs", "\u811A\u6CE8"], ["GetEndNotesFirstParagraphs", "\u5C3E\u6CE8"]]) {
    try {
      const ranges = doc[method]() || [];
      const texts = ranges.map((range) => {
        try {
          return range.GetText();
        } catch {
          return "";
        }
      }).filter((text2) => text2 && text2.trim());
      if (texts.length > 0) scopes.push({ scope, texts, ranges });
    } catch {
    }
  }
  return scopes;
}
var EXTRA_SCOPE_KEYS = { header: "\u9875\u7709", footer: "\u9875\u811A", footnote: "\u811A\u6CE8", endnote: "\u5C3E\u6CE8" };
function searchExtraScope(doc, scopeKey, variants) {
  const label = EXTRA_SCOPE_KEYS[scopeKey];
  const scopes = gatherExtraScopes(doc).filter((extra) => extra.scope === label);
  for (const extra of scopes) {
    if (extra.ranges) {
      for (const variant of variants) {
        let hits = [];
        for (const scopeRange of extra.ranges) {
          try {
            hits = hits.concat(scopeRange.Search(variant.needle, variant.matchCase) || []);
          } catch {
          }
        }
        const verified = hits.filter((range) => {
          if (!variant.verify) return true;
          try {
            return variant.verify(range.GetText()) === variant.verify(variant.needle);
          } catch {
            return false;
          }
        });
        if (verified.length > 0) return { status: verified.length > 1 ? "ambiguous" : "found", needle: variant.needle, scope: extra.scope, hits: verified };
      }
    } else {
      for (const variant of variants) {
        const texts = extra.texts.filter((text2) => collapseSpace(text2).includes(collapseSpace(variant.needle)));
        if (texts.length > 0) return { status: texts.length > 1 ? "ambiguous" : "found", needle: variant.needle, scope: extra.scope, texts };
      }
    }
  }
  return { status: "not_found" };
}
function searchBodyVariants(doc, variants) {
  for (const variant of variants) {
    let found = [];
    try {
      found = doc.Search(variant.needle, variant.matchCase) || [];
    } catch {
      found = [];
    }
    const ranges = found.filter((range) => {
      if (!variant.verify) return true;
      try {
        return variant.verify(range.GetText()) === variant.verify(variant.needle);
      } catch {
        return false;
      }
    });
    if (ranges.length > 0) return { status: ranges.length > 1 ? "ambiguous" : "found", needle: variant.needle, scope: "body", hits: ranges };
  }
  return { status: "not_found" };
}
function findRanges(native, query, options = {}) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const doc = api2.GetDocument();
  if (typeof doc.Search !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u63D0\u4F9B Search \u9762");
  const scope = String(options.scope ?? "body");
  const trimmed = String(query ?? "").trim();
  if (!trimmed) return { status: "not_found", reason: "\u67E5\u8BE2\u4E3A\u7A7A", attempts: [] };
  const attempts = [trimmed];
  const stripped = stripLeadingEnumerator(trimmed);
  if (stripped && stripped !== trimmed) attempts.push(stripped);
  const log = [];
  const variantsFor = (needle) => [
    { needle, matchCase: true, verify: null },
    { needle, matchCase: false, verify: null },
    { needle: normalizeHalf(needle), matchCase: false, verify: collapseSpace },
    { needle: normalizeFull(needle), matchCase: false, verify: collapseSpace },
    { needle: collapseSpace(needle), matchCase: false, verify: collapseSpace }
  ].filter((variant) => variant.needle && variant.needle.trim());
  const candidateOf = (hit, index, scopeLabel) => ({ index, scope: scopeLabel, ...hit.range !== void 0 ? { range: hit.range, text: safeRangeText(hit.range) } : { text: hit.text, range: null } });
  for (const attempt of attempts) {
    const needle = searchWindow(attempt);
    const variants = variantsFor(needle);
    if (EXTRA_SCOPE_KEYS[scope]) {
      const result = searchExtraScope(doc, scope, variants);
      if (result.status !== "not_found") {
        log.push({ attempt, scope, hits: result.status === "found" ? 1 : result.hits.length ?? result.texts?.length ?? 1 });
        return result.status === "found" ? { status: "found", needle: result.needle, scope: result.scope, ...result.hits ? { range: result.hits[0] } : { text: result.texts[0], range: null }, attempts: log } : { status: "ambiguous", needle: result.needle, candidates: (result.hits || result.texts.map((text2) => ({ text: text2 }))).map((hit, index) => candidateOf(hit, index, result.scope)), attempts: log };
      }
      log.push({ attempt, scope, hits: 0 });
      continue;
    }
    if (scope !== "body") {
      const collected = [];
      const bodyResult2 = searchBodyVariants(doc, variants);
      if (bodyResult2.status !== "not_found") collected.push(...(bodyResult2.hits || []).map((range) => ({ range, scope: "body" })));
      for (const key of Object.keys(EXTRA_SCOPE_KEYS)) {
        const extraResult = searchExtraScope(doc, key, variants);
        if (extraResult.status === "found") collected.push(extraResult.hits ? { range: extraResult.hits[0], scope: extraResult.scope } : { text: extraResult.texts[0], scope: extraResult.scope });
        else if (extraResult.status === "ambiguous") collected.push(...(extraResult.hits || extraResult.texts.map((text2) => ({ text: text2 }))).map((hit) => ({ ...hit, scope: extraResult.scope })));
      }
      if (collected.length === 1) return { status: "found", needle: variants[0].needle, ...collected[0].range !== void 0 ? { range: collected[0].range } : { text: collected[0].text, range: null }, scope: collected[0].scope, attempts: log };
      if (collected.length > 1) return { status: "ambiguous", needle: variants[0].needle, candidates: collected.map((hit, index) => candidateOf(hit, index, hit.scope)), attempts: log };
      log.push({ attempt, scope, hits: 0 });
      continue;
    }
    const bodyResult = searchBodyVariants(doc, variants);
    if (bodyResult.status === "found") {
      log.push({ attempt, variant: "body", hits: 1 });
      return { status: "found", needle: bodyResult.needle, range: bodyResult.hits[0], scope: "body", attempts: log };
    }
    if (bodyResult.status === "ambiguous") {
      log.push({ attempt, variant: "body", hits: bodyResult.hits.length });
      return { status: "ambiguous", needle: bodyResult.needle, candidates: bodyResult.hits.map((range, index) => candidateOf({ range }, index, "body")), attempts: log };
    }
    for (const key of Object.keys(EXTRA_SCOPE_KEYS)) {
      const extraResult = searchExtraScope(doc, key, variants);
      if (extraResult.status === "found") {
        log.push({ attempt, variant: key, hits: 1 });
        return { status: "found", needle: extraResult.needle, ...extraResult.hits ? { range: extraResult.hits[0] } : { text: extraResult.texts[0], range: null }, scope: extraResult.scope, attempts: log };
      }
      if (extraResult.status === "ambiguous") {
        log.push({ attempt, variant: key, hits: (extraResult.hits || extraResult.texts).length });
        return { status: "ambiguous", needle: extraResult.needle, candidates: (extraResult.hits || extraResult.texts.map((text2) => ({ text: text2 }))).map((hit, index) => candidateOf(hit, index, extraResult.scope)), attempts: log };
      }
    }
    log.push({ attempt, variant: "none", hits: 0 });
  }
  return { status: "not_found", attempts: log };
}
var safeRangeText = (range) => {
  try {
    return range.GetText();
  } catch {
    return "";
  }
};
function bookmarkNameFor(id) {
  const sanitized = String(id ?? "").replace(/[^A-Za-z0-9_]/g, "_").slice(0, 32) || "anchor";
  return ("juscite_" + sanitized).slice(0, 40);
}
async function bookmarkClauses(native, items) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const protection = documentProtectionState(api2);
  if (protection) throw officeError(protection.kind, protection.reason);
  const created = [], failed = [];
  for (const item of Array.isArray(items) ? items : []) {
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : bookmarkNameFor(item.id);
    const query = String(item.query ?? item.text ?? "").trim();
    if (!query) {
      failed.push({ id: item.id, name, reason: "\u6761\u6B3E\u67E5\u8BE2\u4E3A\u7A7A" });
      continue;
    }
    try {
      let located = findRanges(api2, query);
      if (located.status === "ambiguous") {
        const before = String(item.contextBefore ?? "").trim(), after = String(item.contextAfter ?? "").trim();
        if (before || after) {
          const frozen = findRanges(api2, before + query + after);
          if (frozen.status === "found") located = frozen;
        }
      }
      if (located.status !== "found") {
        failed.push({ id: item.id, name, reason: located.status === "ambiguous" ? "\u76EE\u6807\u6587\u672C\u51FA\u73B0 " + located.candidates.length + " \u5904\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF08\u4E0D\u9009\u9996\u9879\uFF09" : "\u76EE\u6807\u6587\u672C\u672A\u627E\u5230" });
        continue;
      }
      const range = located.range;
      if (!range || typeof range.AddBookmark !== "function") {
        failed.push({ id: item.id, name, reason: "\u7F16\u8F91\u5668\u672A\u63D0\u4F9B ApiRange.AddBookmark \u9762" });
        continue;
      }
      range.AddBookmark(name);
      created.push({ id: item.id, name, query, scope: located.scope, documentId: item.documentId ?? null, revision: item.revision ?? null });
    } catch (failure) {
      failed.push({ id: item.id, name, reason: String(failure && failure.message || failure || "\u4E66\u7B7E\u521B\u5EFA\u5931\u8D25") });
    }
  }
  return { created, failed };
}
function goToBookmark(native, name) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const doc = api2.GetDocument();
  let names = [];
  try {
    names = doc.GetAllBookmarksNames() || [];
  } catch {
    names = [];
  }
  if (!names.includes(name)) return { status: "gone", name };
  let range = null;
  try {
    range = doc.GetBookmarkRange(name);
  } catch {
    range = null;
  }
  if (!range) return { status: "gone", name };
  try {
    range.Select();
  } catch (failure) {
    throw officeUnknownError("\u4E66\u7B7E\u8DF3\u8F6C", failure);
  }
  return { status: "jumped", name, text: safeRangeText(range) };
}
function watchDocumentChanges(native, { onParagraph, onComment, onSelection } = {}, options = {}) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.asc_registerCallback !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const registered = [];
  const unregisterAll = () => {
    while (registered.length > 0) {
      const [event, handler] = registered.pop();
      try {
        api2.asc_unregisterCallback(event, handler);
      } catch {
      }
    }
  };
  const register = (event, handler) => {
    try {
      api2.asc_registerCallback(event, handler);
    } catch (failure) {
      unregisterAll();
      throw officeUnknownError("\u8BA2\u9605 " + event, failure);
    }
    registered.push([event, handler]);
  };
  if (onParagraph) register("asc_onDocumentModifiedChanged", (modified) => {
    if (modified) onParagraph();
  });
  if (onComment) {
    register("asc_onAddComment", (data) => onComment({ kind: "add", data }));
    register("asc_onChangeCommentData", (data) => onComment({ kind: "change", data }));
    register("asc_onRemoveComment", (data) => onComment({ kind: "remove", data }));
  }
  if (onSelection && !options.selectionFallback) {
  }
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    unregisterAll();
  };
}
function useSelectionSafe(native, document2) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.asc_GetSelectedText !== "function") return null;
  let text2 = "";
  try {
    text2 = String(api2.asc_GetSelectedText() ?? "");
  } catch {
    return null;
  }
  let bounds = null;
  try {
    bounds = typeof api2.asc_GetSelectionBounds === "function" ? api2.asc_GetSelectionBounds() : null;
  } catch {
    bounds = null;
  }
  return { documentId: document2?.id ?? null, revision: document2?.revision ?? null, text: text2.trim(), anchor: JSON.stringify(bounds ?? null) };
}
function selectionConflict(current, snapshot) {
  if (!snapshot) return "\u7F3A\u5C11\u5206\u6790\u65F6\u9009\u533A\u5FEB\u7167";
  if (!current) return "\u5F53\u524D\u9009\u533A\u4E0D\u53EF\u8BFB\u53D6\uFF08\u4E0D\u6CBF\u7528\u65E7\u503C\u5E94\u7528\uFF09";
  if (current.documentId && snapshot.documentId && current.documentId !== snapshot.documentId) return "\u6587\u4E66\u5DF2\u5207\u6362";
  if (current.revision != null && snapshot.revision != null && current.revision !== snapshot.revision) return "\u6587\u4E66\u5DF2\u5347\u7248\uFF08\u5206\u6790\u65F6 r" + snapshot.revision + "\uFF0C\u5F53\u524D r" + current.revision + "\uFF09";
  if (current.text !== snapshot.text) return "\u9009\u533A\u6587\u5B57\u5DF2\u53D8\u5316";
  if (current.anchor !== snapshot.anchor) return "\u9009\u533A\u4F4D\u7F6E\u5DF2\u53D8\u5316";
  return null;
}
var SELECTION_TOOLS = [
  { key: "rewrite", label: "\u6539\u5199" },
  { key: "explain", label: "\u89E3\u91CA" },
  { key: "plain", label: "\u901A\u4FD7\u5316" },
  { key: "risk", label: "\u6CD5\u5F8B\u98CE\u9669" },
  { key: "compliance", label: "\u5408\u89C4\u68C0\u67E5" }
];
var SELECTION_TOOL_CONTRACTS = { rewrite: "rewrite{before,after,reason}", explain: "explain{text,comment}", plain: "plain{text}", risk: "risk{level,findings[]}", compliance: "compliance{status,items[]}" };
function buildSelectionToolRequest(tool, snapshot, options = {}) {
  const meta = SELECTION_TOOLS.find((row) => row.key === tool);
  if (!meta) throw officeError("unsupported", "\u672A\u77E5\u9009\u533A\u5DE5\u5177\uFF1A" + tool);
  if (!snapshot || !snapshot.text) throw officeError("anchor_ambiguous", "\u5F53\u524D\u6CA1\u6709\u9009\u533A");
  const lines = [
    "\u3010\u9009\u533A" + meta.label + "\u3011\uFF08\u53EA\u5206\u6790\u5F53\u524D\u9009\u533A\u5FEB\u7167\uFF0C\u5FEB\u7167\u5916\u7684\u5185\u5BB9\u4E0D\u5904\u7406\uFF09",
    "\u6587\u4E66 " + (snapshot.documentId ?? "\u672A\u8BB0\u5F55") + "@r" + (snapshot.revision ?? "?"),
    "\u9009\u533A\u951A " + snapshot.anchor,
    "\u9009\u533A\u539F\u6587\uFF1A\n" + snapshot.text
  ];
  if (tool === "rewrite") {
    lines.push("\u6A21\u5F0F " + (options.mode || "rewrite") + " \xB7 \u7ACB\u573A " + (options.tone || "balanced"));
    lines.push(options.instruction ? "\u989D\u5916\u8981\u6C42\uFF1A" + options.instruction : "\u989D\u5916\u8981\u6C42\uFF1A\u65E0");
    lines.push("\u5E94\u7528\u9636\u6BB5\u7531\u7528\u6237\u663E\u5F0F\u70B9\u51FB\u540E\u7ECF docx_edit \u4EE5 before\u2192after \u5199\u4E3A\u72EC\u7ACB Word \u539F\u751F\u4FEE\u8BA2\uFF08\u53EF\u62D2\u7EDD\u6062\u590D\uFF09\uFF1B\u672C\u6B21\u53EA\u4EA7\u51FA\u7ED3\u679C\uFF0C\u4E0D\u5199\u539F\u4EF6\u3002");
  } else {
    lines.push("\u672C\u6B21\u4EC5\u5206\u6790\uFF0C\u4E0D\u5199\u539F\u4EF6\uFF08\u65E0\u5199\u5165\u6307\u4EE4\uFF09\u3002");
  }
  if (tool === "risk") lines.push("\u4E25\u91CD\u5EA6/\u53EF\u80FD\u6027\u662F\u5EFA\u8BAE\u6027\u5224\u65AD\uFF0C\u4E0D\u662F\u7EDF\u8BA1\u6982\u7387\uFF1B\u8F93\u51FA\u4E0D\u58F0\u79F0\u6982\u7387\u3002");
  if (tool === "compliance") lines.push("\u4E2D\u56FD\u6CD5\u8BED\u5883\uFF1A\u4E0D\u4F7F\u7528\u7F8E\u56FD\u6CD5\u89C4\u9ED8\u8BA4\u6E05\u5355\uFF08\u7528\u6237\u663E\u5F0F\u6307\u5B9A profile \u624D\u6309\u5176\u68C0\u67E5\uFF09\uFF1B\u4F9D\u636E\u7F3A\u5931\u7684\u68C0\u67E5\u9879\u6807 unknown\uFF0C\u4E0D\u663E\u793A\u5DF2\u5408\u6CD5\u3002");
  lines.push("\u8F93\u51FA\u5951\u7EA6\uFF1A" + SELECTION_TOOL_CONTRACTS[tool] + "\uFF08\u5951\u7EA6\u5168\u6587\u89C1 docx_clause_fix/references/selection-tools.md\uFF09");
  return lines.join("\n");
}
function createSelectionToolRunner({ askAgent, readSnapshot, notify } = {}) {
  let runId = 0;
  return {
    get runId() {
      return runId;
    },
    async run(tool, options = {}) {
      const snapshot = readSnapshot?.();
      if (!snapshot || !snapshot.text) throw officeError("anchor_ambiguous", "\u5F53\u524D\u6CA1\u6709\u9009\u533A");
      const id = ++runId;
      notify?.({ tool, busy: true, cancelled: false, error: "", snapshot, conflict: null });
      try {
        if (typeof askAgent !== "function") throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD");
        const reply = await askAgent(buildSelectionToolRequest(tool, snapshot, options));
        if (id !== runId) return null;
        const payload = reply && typeof reply === "object" ? reply.payload && typeof reply.payload === "object" ? reply.payload : reply : null;
        if (payload) notify?.({ tool, busy: false, result: { tool, snapshot, payload } });
        else notify?.({ tool, busy: false });
        if (!payload) throw new Error("\u5206\u6790\u8BF7\u6C42\u5DF2\u53D1\u51FA\uFF08\u4FA7\u4F1A\u8BDD\uFF09\uFF1B\u7ED3\u6784\u7ED3\u679C\u5361\u7ECF Agent \u4F1A\u8BDD\u9762\u56DE\u4F20\u540E\u5728\u6B64\u663E\u793A");
        return payload;
      } catch (failure) {
        if (id === runId) notify?.({ tool, busy: false, error: failure.message });
        return null;
      }
    },
    cancel() {
      runId++;
      notify?.({ busy: false, cancelled: true, error: "" });
    },
    async applyRewrite(result, { readCurrent, notify: applyNotify, entry } = {}) {
      if (!result || result.tool !== "rewrite") throw new Error("\u5148\u5206\u6790\u6539\u5199\u518D\u5E94\u7528");
      if (result.applied) return result;
      const conflict = selectionConflict(readCurrent?.(), result.snapshot);
      if (conflict) {
        applyNotify?.({ conflict });
        throw new Error("\u5E94\u7528\u51B2\u7A81\uFF1A" + conflict + "\u2014\u2014\u672A\u5199\u5165\uFF0C\u8BF7\u91CD\u65B0\u5206\u6790\u540E\u518D\u5E94\u7528");
      }
      if (typeof askAgent !== "function") throw new Error("\u5F53\u524D\u5DE5\u4F5C\u53F0\u5C1A\u672A\u63A5\u5165\u6587\u4E66\u5BF9\u8BDD");
      const request = [
        "\u3010\u9009\u533A\u6539\u5199\xB7\u5E94\u7528\u3011\uFF08\u7528\u6237\u5DF2\u663E\u5F0F\u786E\u8BA4\uFF1B\u5199\u5165\u72EC\u7ACB Word \u539F\u751F\u4FEE\u8BA2\uFF0C\u53EF\u5728\u4FEE\u8BA2\u5BA1\u9605\u4E2D\u62D2\u7EDD\u6062\u590D\uFF09",
        "\u6587\u4E66 " + (entry?.id ?? result.snapshot.documentId ?? "\u672A\u8BB0\u5F55") + "@r" + (entry?.revision ?? result.snapshot.revision ?? "?"),
        "\u7528 docx_edit \u5199\u4E00\u6761\u72EC\u7ACB\u4FEE\u8BA2\uFF1Aauthor=juscite\u3001expected_revision=" + (entry?.revision ?? result.snapshot.revision) + "\uFF0Cfind \u5FC5\u987B\u552F\u4E00\u547D\u4E2D\u540E\u6574\u6BB5\u66FF\u6362\uFF1A",
        "find\uFF1A" + JSON.stringify(result.payload.before || ""),
        "replace\uFF1A" + JSON.stringify(result.payload.after || ""),
        result.payload.reason ? "\u7406\u7531\uFF08\u4E0D\u5165\u6B63\u6587\uFF09\uFF1A" + result.payload.reason : ""
      ].filter(Boolean).join("\n");
      await askAgent(request);
      applyNotify?.({ result: { ...result, applied: true }, conflict: null });
      return { ...result, applied: true };
    }
  };
}
function selectionResultBody(result) {
  const payload = result.payload || {};
  if (result.tool === "rewrite") return [
    h7("div", { className: "jd-before" }, h7("small", null, "\u539F\u6587"), h7("p", null, payload.before ?? "")),
    h7("div", { className: "jd-after" }, h7("small", null, "\u6539\u5199"), h7("p", null, payload.after ?? "")),
    (payload.reason || "") !== "" && h7("p", { className: "jd-muted" }, "\u7406\u7531\uFF1A" + payload.reason)
  ];
  if (result.tool === "explain") return [h7("p", null, payload.text ?? ""), (payload.comment || "") !== "" && h7("p", { className: "jd-muted" }, "\u6279\u6CE8\u7A3F\uFF1A" + payload.comment)];
  if (result.tool === "plain") return h7("p", null, payload.text ?? "");
  if (result.tool === "risk") return [
    h7("p", { className: "jd-muted" }, "\u98CE\u9669\u7B49\u7EA7\uFF1A" + (payload.level ?? "unknown") + "\uFF08\u5EFA\u8BAE\u975E\u6982\u7387\uFF09"),
    (payload.findings || []).map((row, index) => h7("p", { className: "jd-muted", key: index }, "\xB7 " + (row.name || "\u98CE\u9669") + "\uFF1A" + (row.description || "") + (row.severity ? "\uFF08\u4E25\u91CD\u5EA6\u5EFA\u8BAE\uFF1A" + row.severity + "\uFF09" : "")))
  ];
  if (result.tool === "compliance") return [
    h7("p", { className: "jd-muted" }, "\u5408\u89C4\u72B6\u6001\uFF1A" + (payload.status ?? "unknown")),
    (payload.items || []).map((row, index) => h7("p", { className: "jd-muted", key: index }, "\xB7 " + (row.name || "\u68C0\u67E5\u9879") + "\uFF1A" + (row.status || "unknown") + (row.reference ? " \xB7 \u4F9D\u636E " + row.reference : "") + (row.finding ? " \xB7 " + row.finding : "")))
  ];
  return h7("p", { className: "jd-muted" }, "\u672A\u77E5\u7ED3\u679C\u5F62\u72B6");
}
function selectionTools({ selection, state: state2, onRun, onApply, onCancel, onComment } = {}) {
  if (!selection || !selection.text) return null;
  const active = state2?.tool || "rewrite";
  const result = state2?.result;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u9009\u533A\u5DE5\u5177", "data-selection-tools": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u9009\u533A\u5DE5\u5177"),
      h7("p", { className: "jd-muted" }, "\u6539\u5199/\u89E3\u91CA/\u901A\u4FD7\u5316/\u98CE\u9669/\u5408\u89C4\uFF1A\u5206\u6790\u7ED1\u5B9A\u5F53\u524D\u9009\u533A\u5FEB\u7167\uFF1B\u5E94\u7528\u524D\u9009\u533A\u6216\u7248\u672C\u53D8\u5316\u4F1A\u63D0\u793A\u51B2\u7A81\uFF0C\u4E0D\u8BEF\u5199\u3002")
    ),
    h7(
      "div",
      { className: "jd-actions", role: "tablist", "aria-label": "\u9009\u533A\u5DE5\u5177\u5207\u6362" },
      SELECTION_TOOLS.map((tool) => h7("button", {
        type: "button",
        key: tool.key,
        role: "tab",
        "aria-selected": tool.key === active,
        "data-selection-tool": tool.key,
        style: tool.key === active ? { fontWeight: 700 } : void 0,
        onClick: () => onRun?.(tool.key)
      }, tool.label))
    ),
    state2?.busy && h7("p", { className: "jd-muted", role: "status", "data-selection-busy": "1" }, "\u5206\u6790\u4E2D\u2026\uFF08\u53EF\u53D6\u6D88\uFF09"),
    state2?.busy && h7("button", { type: "button", "data-selection-cancel": "1", onClick: () => onCancel?.() }, "\u53D6\u6D88\u672C\u6B21\u5206\u6790"),
    state2?.cancelled && h7("p", { className: "jd-muted", role: "status", "data-selection-cancelled": "1" }, "\u5DF2\u53D6\u6D88\uFF1A\u672C\u6B21\u5206\u6790\u4E0D\u518D\u5199\u5165\uFF0C\u7ED3\u679C\u4F5C\u5E9F\u3002"),
    state2?.error && h7("p", { className: "jd-error", role: "alert" }, state2.error),
    result && h7(
      "article",
      { className: "jd-change", "data-selection-result": result.tool },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, "\u5206\u6790\u7ED3\u679C \xB7 " + (SELECTION_TOOLS.find((row) => row.key === result.tool)?.label || result.tool)),
        h7("span", null, "\u5FEB\u7167 r" + (result.snapshot?.revision ?? "?"))
      ),
      selectionResultBody(result),
      state2?.conflict && h7("p", { className: "jd-error", role: "alert", "data-selection-conflict": "1" }, "\u5E94\u7528\u51B2\u7A81\uFF1A" + state2.conflict + "\u2014\u2014\u672C\u6B21\u4E0D\u4F1A\u5199\u5165\uFF1B\u8BF7\u91CD\u65B0\u5206\u6790\u540E\u518D\u5E94\u7528\u3002"),
      result.tool === "rewrite" && h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: state2?.busy || Boolean(state2?.conflict) || result.applied, "data-selection-apply": "1", onClick: () => onApply?.() }, result.applied ? "\u5DF2\u5E94\u7528\uFF08\u72EC\u7ACB\u4FEE\u8BA2\uFF09" : "\u5E94\u7528\uFF08\u5199\u4E3A\u72EC\u7ACB\u4FEE\u8BA2\uFF09")
      ),
      result.tool === "explain" && h7(
        "div",
        { className: "jd-actions" },
        typeof onComment === "function" ? h7("button", {
          type: "button",
          disabled: state2?.busy,
          "data-selection-comment": "1",
          title: "\u843D\u6279\u6CE8\uFF1A\u4EE5\u8BE5\u89E3\u91CA\u7684\u6279\u6CE8\u7A3F\u56DE\u590D\u9009\u533A\u5904\u7684\u6279\u6CE8\u7EBF\u7A0B\uFF08markup replyOne\uFF09",
          onClick: () => onComment?.(result)
        }, "\u843D\u6279\u6CE8") : h7("button", {
          type: "button",
          disabled: true,
          "data-selection-comment-pending": "1",
          title: "\u6279\u6CE8\u56DE\u590D\u63A5\u53E3\u672A\u5C31\u7EEA\uFF08markup replyOne \u672A\u63A5\u7EBF\uFF09"
        }, "\u843D\u6279\u6CE8\uFF08\u5F85\u63A5\u7EBF\uFF09")
      )
    )
  );
}
var DEAL_BREAKER_COLOR = "#F6C5C0";
var ISSUE_COLOR = "#FFF2CC";
var COVERAGE_COLOR = "#D6EAF8";
var highlightRecords = /* @__PURE__ */ new WeakMap();
function highlightIssues(native, ids, { mode = "issue", originals } = {}) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  if (mode !== "issue" && mode !== "coverage") throw officeError("unsupported", "\u672A\u77E5\u9AD8\u4EAE\u6A21\u5F0F\uFF1A" + mode);
  const protection = documentProtectionState(api2);
  if (protection) throw officeError(protection.kind, protection.reason);
  const painted = [], skipped = [];
  const records = highlightRecords.get(api2) || [];
  for (const item of Array.isArray(ids) ? ids : []) {
    const id = item && item.id !== void 0 ? item.id : "";
    const query = String((item && (item.text ?? item.query)) ?? "").trim();
    if (!query) {
      skipped.push({ id, reason: "\u9AD8\u4EAE\u76EE\u6807\u67E5\u8BE2\u4E3A\u7A7A" });
      continue;
    }
    const located = findRanges(api2, query);
    if (located.status !== "found") {
      skipped.push({ id, reason: located.status === "ambiguous" ? "\u76EE\u6807\u6587\u672C\u51FA\u73B0 " + located.candidates.length + " \u5904\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF08\u4E0D\u9009\u9996\u9879\u3001\u4E0D\u4E71\u753B\uFF09" : "\u76EE\u6807\u6587\u672C\u672A\u627E\u5230" });
      continue;
    }
    const range = located.range;
    if (mode === "coverage") {
      try {
        range.Select();
      } catch (failure) {
        skipped.push({ id, reason: "\u9009\u533A\u5B9A\u4F4D\u5931\u8D25\uFF1A" + String(failure && failure.message || failure) });
        continue;
      }
      painted.push({ id, mode, color: COVERAGE_COLOR, scope: located.scope, painted: false, reason: "coverage \u53EA\u505A\u4E34\u65F6\u89C6\u89C9 cue\uFF08\u4FA7\u680F\u989C\u8272\uFF09\uFF0C\u4E0D\u5199\u683C\u5F0F\u4FEE\u8BA2" });
      continue;
    }
    const level = String((item && item.level) ?? (item && item.isDealBreaker ? "deal-breaker" : "issue"));
    const color = level === "deal-breaker" ? DEAL_BREAKER_COLOR : ISSUE_COLOR;
    const original = originals instanceof Map ? originals.get(id) ?? null : originals && originals[id] != null ? originals[id] : null;
    try {
      range.SetHighlight(color);
      range.Select();
    } catch (failure) {
      skipped.push({ id, reason: "\u9AD8\u4EAE\u5199\u5165\u5931\u8D25\uFF1A" + String(failure && failure.message || failure) });
      continue;
    }
    records.push({ id, mode, range, color, original });
    painted.push({ id, mode, color, scope: located.scope, painted: true, original });
  }
  highlightRecords.set(api2, records);
  return { painted: painted.filter((row) => row.painted).length, items: painted, skipped };
}
function clearHighlights(native, { mode } = {}) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const entries2 = highlightRecords.get(api2) || [];
  const kept = [], clearedItems = [], failed = [];
  for (const entry of entries2) {
    if (mode && entry.mode !== mode) {
      kept.push(entry);
      continue;
    }
    try {
      entry.range.SetHighlight(entry.original ?? "none");
      clearedItems.push({ id: entry.id, restored: entry.original ?? null });
    } catch (failure) {
      kept.push(entry);
      failed.push({ id: entry.id, reason: "\u6E05\u9664\u5931\u8D25\uFF1A" + String(failure && failure.message || failure || "\u672A\u77E5\u539F\u56E0") });
    }
  }
  highlightRecords.set(api2, kept);
  return { cleared: clearedItems.length, clearedItems, failed, clean: failed.length === 0 };
}
var CRITIQUE_SCHEME_BY_LEVEL = {
  "deal-breaker": "Red",
  high: "Berry",
  medium: "Blue",
  low: "Lavender",
  info: "Green",
  ok: "Green"
};
function critiqueHint(item, { locate: locateNative } = {}) {
  if (!item || typeof item !== "object") throw officeError("unsupported", "critiqueHint \u9700\u8981\u5206\u7EA7\u9879");
  const level = String(item.level ?? (item.isDealBreaker ? "deal-breaker" : "medium"));
  const scheme = CRITIQUE_SCHEME_BY_LEVEL[level] ?? "Lavender";
  const hint = {
    id: item.id ?? "",
    level,
    scheme,
    painted: false,
    nativeSupported: false,
    reason: "\u5F53\u524D\u7F16\u8F91\u5668\u65E0 Word \u539F\u751F critiques \u9762\uFF08WordApi 1.7 \u4EC5 Word \u5BBF\u4E3B\uFF09\uFF1A\u53EA\u505A\u4E94\u8272\u5206\u7EA7\u63D0\u793A\u5361\uFF0C\u4E0D\u58F0\u79F0\u5DF2\u753B\u4E94\u8272\u539F\u751F\u4E0B\u5212\u7EBF"
  };
  if (locateNative) {
    const query = String(item.text ?? "").trim();
    const located = query ? findRanges(locateNative, query) : { status: "not_found" };
    if (located.status === "found") {
      try {
        located.range.Select();
      } catch {
      }
      hint.locate = { status: "located", scope: located.scope };
    } else {
      hint.locate = located.status === "ambiguous" ? { status: "ambiguous", candidates: located.candidates.length, reason: "\u91CD\u590D\u540C\u6587\u4E0D\u9009\u9996\u9879\uFF0C\u4E0D\u4E71\u753B" } : { status: "not_found" };
    }
  }
  return hint;
}
function insertBriefAtCursor({ brief, document: document2, expected, native }) {
  if (!document2?.id || document2.id !== expected?.id || document2.revision !== expected?.revision) {
    throw new Error("\u6587\u4E66\u6216\u7248\u672C\u5DF2\u7ECF\u5207\u6362\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u7B80\u62A5\u533A\u57DF");
  }
  const api2 = typeof native === "function" ? native() : native;
  if (typeof api2?.pluginMethod_PasteHtml !== "function" || api2.Mo !== false || documentProtectionState(api2)) {
    throw new Error("\u5F53\u524D\u6587\u4E66\u6CA1\u6709\u53EF\u5199\u7684 OnlyOffice \u7C98\u8D34\u5165\u53E3");
  }
  if (api2.Gg?.()?.We?.() !== false) throw new Error("\u8BF7\u5C06\u5149\u6807\u7F6E\u4E8E\u6298\u53E0\u9009\u533A\u540E\u518D\u63D2\u5165");
  const source = brief.sourceVersion;
  const paragraphs = [
    "<p><strong>" + escapeHtml(source.title) + "</strong></p>",
    "<p>" + escapeHtml(brief.citation + " \xB7 " + source.documentId + " r" + source.revision + " \xB7 \u504F\u79FB " + source.offset) + "</p>",
    ...["issue", "rule", "application", "conclusion"].map((key) => "<p><strong>" + escapeHtml(key[0].toUpperCase() + key.slice(1)) + "</strong> " + escapeHtml(brief.sections[key]).replace(/\r?\n/g, "<br>") + "</p>")
  ];
  api2.pluginMethod_PasteHtml(paragraphs.join(""));
}
function casebriefInsertRegion({ document: document2, onInsert }) {
  const [sources, setSources] = useState7("");
  const [report, setReport] = useState7(null);
  const [error, setError] = useState7("");
  const [busy, setBusy] = useState7(false);
  const legal = React5.useCallback(async (path, body) => {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
      "/v1/dsh/plugin-api/api/juscite-legal/" + path,
      body === void 0 ? "GET" : "POST",
      body === void 0 ? void 0 : JSON.stringify(body)
    );
    const value = JSON.parse(response.body);
    if (!response.ok) throw new Error(value.message || "\u5F15\u7528\u6838\u5BF9\u672A\u5B8C\u6210");
    return value;
  }, []);
  useEffect6(() => {
    if (report?.status !== "running") return;
    let live = true;
    const timer = setTimeout(() => {
      legal("citation-audits/status?" + new URLSearchParams({ runId: report.id })).then((run2) => {
        if (live) setReport(run2);
      }).catch((error2) => {
        if (live) setError(error2.message);
      });
    }, 500);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [report]);
  const run = async () => {
    setBusy(true);
    setError("");
    try {
      setReport(await legal("citation-audits/start", {
        documentId: document2.id,
        revision: document2.revision,
        mode: "citations",
        jurisdiction: "mixed",
        sourceRefs: sources.split("\n").map((ref) => ref.trim()).filter(Boolean)
      }));
    } catch (error2) {
      setError(error2.message);
    } finally {
      setBusy(false);
    }
  };
  return h7(
    "section",
    null,
    h7("h2", null, "\u5F15\u7528\u6838\u5BF9"),
    h7(
      "label",
      null,
      "\u672C\u6B21\u6838\u5BF9\u7684\u6CD5\u6E90\uFF08\u6BCF\u884C\u4E00\u4E2A\u6587\u4E66\u7F16\u53F7@\u7248\u672C\uFF09",
      h7("textarea", { value: sources, onChange: (event) => setSources(event.target.value) })
    ),
    h7("button", { type: "button", disabled: busy || report?.status === "running", onClick: run }, "\u6838\u5BF9\u5DF2\u4FDD\u5B58\u7248\u672C"),
    report?.status === "running" && h7("button", { type: "button", onClick: () => {
      legal("citation-audits/cancel", { runId: report.id }).then(setReport).catch((error2) => setError(error2.message));
    } }, "\u53D6\u6D88\u6838\u5BF9"),
    error && h7("p", { role: "status" }, error),
    report && h7(
      "article",
      null,
      h7("p", null, report.status, " \xB7 r", report.revision, " \xB7 ", report.objective.status),
      report.status !== "running" && h7("button", { type: "button", disabled: Boolean(report.docsReportId), onClick: () => {
        legal("citation-audits/export", { runId: report.id }).then((value) => setReport((current) => ({ ...current, docsReportId: value.documentId }))).catch((error2) => setError(error2.message));
      } }, report.docsReportId ? "\u5DF2\u53E6\u5B58\u6587\u4E66\u5E93 \xB7 " + report.docsReportId : "\u53E6\u5B58\u6838\u5BF9\u62A5\u544A"),
      ...(report.objective.coverage ?? []).map((source, index) => h7(
        "p",
        { key: index },
        source.sourceRef,
        " \xB7 ",
        source.status === "obtained" ? "\u5DF2\u53D6\u5F97" : "\u672A\u53D6\u5F97",
        " ",
        source.reason
      )),
      ...(report.objective.findings ?? []).map((row) => h7(
        "p",
        { key: row.id },
        row.occurrence.story,
        row.occurrence.footnoteNumber != null ? " \xB7 \u811A\u6CE8 " + row.occurrence.footnoteNumber : "",
        " \xB7 \u6BB5 ",
        (row.occurrence.paragraphIndex ?? 0) + 1,
        " \xB7 \u504F\u79FB ",
        row.occurrence.offset,
        " \xB7 ",
        row.original,
        " \xB7 ",
        row.reason,
        row.observed ? " \xB7 \u539F\u6587 " + row.observed : "",
        row.sourceLocation?.documentId ? " \xB7 \u6CD5\u6E90 " + row.sourceLocation.documentId + " r" + row.sourceLocation.revision : ""
      ))
    ),
    h7(CaseBriefCard, { onInsert, request: legal })
  );
}
function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function clauseBlocks(text2) {
  const blocks = String(text2 ?? "").split(/\n\s*\n/).map((p2) => p2.trim()).filter((p2) => p2.length > 0);
  return blocks.length > 0 ? blocks : [String(text2 ?? "").trim()];
}
function buildDraftHtml(draft) {
  const body = clauseBlocks(draft.body).map((p2) => `<p>${escapeHtml(p2)}</p>`).join("");
  return `<h1>${escapeHtml(String(draft.name ?? ""))}</h1>${body}`;
}
async function richInsert(native, block2, { anchorTable = "inner", save: saveCurrent } = {}) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const protection = documentProtectionState(api2);
  if (protection) throw officeError(protection.kind, protection.reason);
  const name = String(block2?.name ?? "").trim();
  const bodyText = String(block2?.body ?? "").trim();
  const anchorQuery = String(block2?.anchor ?? "").trim();
  if (!name) throw officeError("unsupported", "richInsert \u9700\u8981\u6761\u6B3E\u540D\uFF08name\uFF09");
  if (!anchorQuery) throw officeError("unsupported", "richInsert \u9700\u8981\u951A\u70B9\u67E5\u8BE2\uFF08anchor\uFF09");
  const located = findRanges(api2, anchorQuery);
  if (located.status !== "found") {
    throw located.status === "ambiguous" ? officeError("anchor_ambiguous", "\u951A\u70B9\u6587\u672C\u51FA\u73B0 " + located.candidates.length + " \u5904\uFF08\u62D2\u7EDD\u6B67\u4E49\u951A\uFF0C\u4E0D\u9009\u9996\u9879\uFF09") : officeError("not_found", "\u951A\u70B9\u6587\u672C\u672A\u627E\u5230");
  }
  if (located.scope !== "body") throw officeError("unsupported", "\u951A\u70B9\u5728" + located.scope + "\u7B49\u975E\u6B63\u6587\u6545\u4E8B\uFF08\u62D2\u7EDD\u8DE8\u6545\u4E8B\u63D2\u5165\uFF09");
  const anchorParagraph = located.range.GetParagraph();
  if (!anchorParagraph || typeof anchorParagraph.InsertParagraph !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u63D0\u4F9B ApiParagraph.InsertParagraph \u9762");
  let anchor = anchorParagraph;
  if (typeof anchor.GetParentTable === "function") {
    let table = anchor.GetParentTable();
    if (table) {
      if (anchorTable === "outer") while (typeof table.GetParentTable === "function" && table.GetParentTable()) table = table.GetParentTable();
      const after = typeof table.GetNext === "function" ? table.GetNext() : null;
      const isParagraph = after && typeof after.GetClassType === "function" && after.GetClassType() === "paragraph";
      if (!isParagraph) throw officeError("unsupported", "\u8868\u4E4B\u540E\u6CA1\u6709\u53EF\u951A\u5B9A\u7684\u6B63\u6587\u6BB5\uFF08\u4E0D\u63D2\u5165\uFF0C\u907F\u514D\u7834\u574F\u8868\u683C\u51E0\u4F55\uFF09");
      anchor = after;
    }
  }
  const blocks = clauseBlocks(bodyText).filter(Boolean);
  if (!blocks.length) throw officeError("unsupported", "richInsert \u9700\u8981\u975E\u7A7A\u6761\u6B3E\u6B63\u6587\uFF08body\uFF09");
  const fontNames = typeof anchor.GetFontNames === "function" ? (anchor.GetFontNames() || []).filter(Boolean) : [];
  const font = fontNames.length === 1 ? fontNames[0] : null;
  const numbering = typeof anchor.GetNumbering === "function" ? anchor.GetNumbering() : null;
  const created = await serializeTrackChanges(api2, "suggesting", async () => {
    const inserted = [];
    let cursor = anchor;
    const lines = [name, ...blocks];
    for (const line of lines) {
      const next = cursor.InsertParagraph(line, "after", true);
      if (!next) throw officeUnknownError("\u6761\u6B3E\u63D2\u5165", new Error("\u7F16\u8F91\u5668\u672A\u8FD4\u56DE\u65B0\u6BB5\u843D"));
      inserted.push(next);
      cursor = next;
    }
    if (numbering && typeof inserted[0].SetNumbering === "function") inserted[0].SetNumbering(numbering);
    if (typeof inserted[0].SetBold === "function") inserted[0].SetBold(true);
    if (font && typeof inserted[0].SetFontFamily === "function") for (const paragraph of inserted) paragraph.SetFontFamily(font);
    if (typeof cursor.Select === "function") cursor.Select();
    return inserted;
  });
  if (typeof saveCurrent === "function") await saveCurrent();
  return { ok: true, inserted: created.length, numbered: Boolean(numbering), font, tracked: true, anchorScope: "body", html: buildDraftHtml({ name, body: bodyText }) };
}
function headWindow(s) {
  const t = String(s ?? "").trim();
  if (t.length <= WORD_SEARCH_LIMIT) return t;
  const slice = t.slice(0, WORD_SEARCH_LIMIT);
  const lastSpace = slice.lastIndexOf(" ");
  return lastSpace > 40 ? slice.slice(0, lastSpace) : slice;
}
function tailWindow(s) {
  const t = String(s ?? "").trim();
  if (t.length <= WORD_SEARCH_LIMIT) return t;
  const slice = t.slice(t.length - WORD_SEARCH_LIMIT);
  const firstSpace = slice.indexOf(" ");
  return firstSpace >= 0 && firstSpace < slice.length - 40 ? slice.slice(firstSpace + 1) : slice;
}
function anchorMatches(found, expected) {
  const norm = (x) => String(x ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const a = norm(found), b = norm(expected);
  if (!a || !b) return false;
  return a === b;
}
function locateClauseRangeLocal(native, query, clauseName) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const ambiguous = (located) => officeError("anchor_ambiguous", "\u300C" + (clauseName || "\u6761\u6B3E") + "\u300D\u539F\u6587\u51FA\u73B0 " + located.candidates.length + " \u5904\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF08\u4E0D\u9009\u9996\u9879\uFF09\uFF1B\u8BF7\u4EBA\u5DE5\u5B9A\u4F4D\u540E\u5904\u7F6E");
  const missing = (reason) => officeError("anchor_not_found", "\u672A\u80FD\u5728\u6587\u6863\u4E2D\u5B9A\u4F4D\u300C" + (clauseName || "\u6761\u6B3E") + "\u300D\u539F\u6587\uFF08" + reason + "\uFF09\uFF1B\u672A\u5199\u5165\uFF0C\u8BF7\u4EBA\u5DE5\u5904\u7406");
  const simple = query.length <= WORD_SEARCH_LIMIT && !/[\r\n]/.test(query);
  if (simple) {
    const located = findRanges(api2, query);
    if (located.status === "ambiguous") throw ambiguous(located);
    if (located.status !== "found") throw missing("\u5168\u6587\u68C0\u7D22\u672A\u547D\u4E2D");
    return located;
  }
  const lines = query.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
  const head = headWindow(lines[0] ?? query), tail = tailWindow(lines[lines.length - 1] ?? query);
  const heads = findRanges(api2, head);
  if (heads.status === "ambiguous") throw ambiguous(heads);
  if (heads.status !== "found") throw missing("head \u7A97\u53E3\u672A\u547D\u4E2D");
  const tails = findRanges(api2, tail);
  if (tails.status === "ambiguous") throw ambiguous(tails);
  if (tails.status !== "found") throw missing("tail \u7A97\u53E3\u672A\u547D\u4E2D");
  return heads;
}
async function applyRedline(proposal, { native, apply: apply3 } = {}) {
  const query = String(proposal?.quote ?? "").trim();
  if (!query) throw officeError("anchor_not_found", "\u8BE5\u5EFA\u8BAE\u6CA1\u6709\u951A\u5B9A\u539F\u6587\uFF08quote \u4E3A\u7A7A\uFF09\uFF0C\u672A\u5199\u5165");
  const located = locateClauseRangeLocal(native, query, proposal?.clauseName);
  if (typeof located.range?.GetText === "function") {
    const spanText = safeRangeText(located.range);
    if (!anchorMatches(spanText, query)) throw officeError("anchor_not_found", "\u5B9A\u4F4D\u533A\u95F4\u4E0E\u5EFA\u8BAE\u539F\u6587\u4E0D\u4E00\u81F4\uFF08head/tail \u590D\u6838\u672A\u901A\u8FC7\uFF09\uFF0C\u672A\u5199\u5165");
  }
  if (typeof apply3 !== "function") throw new Error("\u7F3A\u5C11\u5E94\u7528\u901A\u9053\uFF08docx_edit \u672A\u63A5\u7EBF\uFF09\uFF0C\u590D\u6838\u5DF2\u901A\u8FC7\u4F46\u672A\u5199\u5165");
  const edit = {
    find: query,
    replace: String(proposal?.replacement ?? ""),
    ...proposal?.contextBefore ? { context_before: proposal.contextBefore } : {},
    ...proposal?.contextAfter ? { context_after: proposal.contextAfter } : {}
  };
  return await apply3(edit, proposal?.expectedRevision);
}
function ladderCard(clause, { onInsert, busy } = {}) {
  const rungs = Array.isArray(clause?.rungs) ? clause.rungs : [];
  const priorityBadge = (priority) => ({ preferred: ["\u9996\u9009", "#277244"], fallback: ["\u8BA9\u6B65\u4F4D", "#8a6d3b"], dealBreaker: ["\u5E95\u7EBF\xB7\u4E0D\u5F97\u4F4E\u4E8E", "var(--ds-danger)"] })[priority] || [priority || "\u672A\u5206\u7EA7", "var(--ds-border)"];
  return h7(
    "article",
    { className: "jd-change", "data-ladder-card": clause?.id || "", "data-ladder-priority": clause?.priority || "" },
    h7(
      "div",
      { className: "jd-change-meta" },
      h7("strong", null, clause?.title || "\u672A\u547D\u540D\u6761\u6B3E"),
      h7("span", null, priorityBadge(clause?.priority)[0] + (clause?.clauseKey ? " \xB7 " + clause.clauseKey : ""))
    ),
    !rungs.length && h7("p", { className: "jd-muted" }, "\u8BE5\u6761\u6B3E\u8FD8\u6CA1\u6709\u8BA9\u6B65\u68AF\u7EA7\u3002"),
    rungs.map((rung, index) => {
      const [label, tone] = priorityBadge(rung.priority);
      const insertable = rung.priority !== "dealBreaker" && typeof onInsert === "function";
      return h7(
        "div",
        { className: "jd-rung", key: index, "data-rung-priority": rung.priority || "fallback", "data-rung-insertable": insertable ? "1" : "0", style: { borderTop: "1px solid var(--ds-border)", paddingTop: 8, marginTop: 8 } },
        h7(
          "div",
          { className: "jd-change-meta" },
          h7("span", { style: { color: tone } }, "\u68AF\u7EA7 " + (index + 1) + " \xB7 " + label),
          insertable ? h7("button", { type: "button", disabled: Boolean(busy), "data-rung-insert": String(index), onClick: () => onInsert(rung) }, "\u63D2\u5165\uFF08\u5199\u4E3A\u72EC\u7ACB\u4FEE\u8BA2\uFF09") : h7("button", { type: "button", disabled: true, title: "\u5E95\u7EBF\u53EA\u5448\u73B0\uFF0C\u4E0D\u63D0\u4F9B\u6B63\u6587\u63D2\u5165" }, "\u5E95\u7EBF\uFF08\u4E0D\u53EF\u63D2\u5165\uFF09")
        ),
        h7("p", null, rung.text || "")
      );
    })
  );
}
var FILL_TOKEN_LIMIT = 255;
function fillExactRanges(api2, needle) {
  const doc = api2.GetDocument();
  const verbatim = (range) => {
    try {
      return range.GetText() === needle;
    } catch {
      return false;
    }
  };
  const hits = [];
  try {
    hits.push(...(doc.Search(needle, true) || []).filter(verbatim));
  } catch {
  }
  let sections = [];
  try {
    sections = doc.GetSections() || [];
  } catch {
    sections = [];
  }
  for (const section of sections) {
    for (const [method] of [["GetHeader"], ["GetFooter"]]) {
      let container = null;
      try {
        container = section[method]("default", false);
      } catch {
        container = null;
      }
      if (!container || typeof container.GetElementsCount !== "function") continue;
      let count = 0;
      try {
        count = container.GetElementsCount();
      } catch {
        count = 0;
      }
      for (let index = 0; index < count; index++) {
        const paragraph = container.GetElement(index);
        if (!paragraph || typeof paragraph.Search !== "function") continue;
        try {
          hits.push(...(paragraph.Search(needle, true) || []).filter(verbatim));
        } catch {
        }
      }
    }
  }
  for (const [method] of [["GetFootnotesFirstParagraphs"], ["GetEndNotesFirstParagraphs"]]) {
    let ranges = [];
    try {
      ranges = doc[method]() || [];
    } catch {
      ranges = [];
    }
    for (const scopeRange of ranges) {
      if (!scopeRange || typeof scopeRange.Search !== "function") continue;
      try {
        hits.push(...(scopeRange.Search(needle, true) || []).filter(verbatim));
      } catch {
      }
    }
  }
  return hits;
}
async function fillTokens(native, fills, { tracking = true, onProgress, signal, save: saveCurrent } = {}) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const items = Array.isArray(fills) ? fills : [];
  if (!items.length) throw officeError("unsupported", "fillTokens \u9700\u8981\u9010 token \u586B\u503C\uFF08{token,value}\uFF09");
  const protection = documentProtectionState(api2);
  if (protection) throw officeError(protection.kind, protection.reason);
  const result = { applied: 0, cleared: 0, missing: [], items: [], cancelled: false };
  await serializeTrackChanges(api2, tracking ? "suggesting" : null, async () => {
    let done = 0;
    for (const fill of items) {
      const token = fill && typeof fill === "object" ? String(fill.token ?? "") : "";
      const value = fill && typeof fill === "object" ? fill.value === void 0 || fill.value === null ? "" : String(fill.value) : "";
      if (signal?.aborted) {
        result.cancelled = true;
        result.items.push({ token, status: "cancelled", reason: "\u5DF2\u53D6\u6D88\uFF1A\u505C\u6B62\u4E8E\u8BE5 token \u4E4B\u524D" });
        done += 1;
        continue;
      }
      if (!token) {
        result.items.push({ token, status: "failed", reason: "token \u4E3A\u7A7A" });
        done += 1;
        onProgress?.(done, items.length);
        continue;
      }
      if (token.length > FILL_TOKEN_LIMIT) {
        result.items.push({ token: token.slice(0, 24) + "\u2026", status: "failed_toolong", reason: "\u5360\u4F4D\u7B26\u957F " + token.length + " \u5B57\u7B26\uFF08\u4E0A\u9650 " + FILL_TOKEN_LIMIT + "\uFF09\uFF0C\u5982\u5B9E\u62A5\u51FA\u4E0D\u6084\u6084\u4E22\u5F03" });
        done += 1;
        onProgress?.(done, items.length);
        continue;
      }
      let ranges = [];
      try {
        ranges = fillExactRanges(api2, token);
      } catch {
        ranges = [];
      }
      if (!ranges.length) {
        result.missing.push(token);
        result.items.push({ token, status: "missing", reason: "\u5168 scope \u672A\u627E\u5230\u8BE5\u5360\u4F4D\u7B26" });
        done += 1;
        onProgress?.(done, items.length);
        continue;
      }
      const cleared = value === "";
      let replaced = 0;
      let failure = null;
      for (const range of ranges) {
        try {
          range.Delete();
          if (!cleared) range.AddText(value);
          replaced += 1;
        } catch (writeError) {
          const state2 = documentProtectionState(api2);
          failure = state2 ? { status: "failed_protected", reason: state2.reason } : { status: "failed", reason: "\u66FF\u6362\u5931\u8D25\uFF1A" + String(writeError && writeError.message || writeError) };
          break;
        }
      }
      if (failure) result.items.push({ token, ...failure, replaced });
      else if (cleared) {
        result.cleared += replaced;
        result.items.push({ token, status: "cleared", cleared: replaced, reason: "\u7A7A\u503C\u6E05\u9664\uFF08\u4E0E missing \u533A\u5206\uFF09" });
      } else {
        result.applied += replaced;
        result.items.push({ token, status: "applied", replaced });
      }
      done += 1;
      onProgress?.(done, items.length);
    }
  });
  if (typeof saveCurrent === "function") {
    const saved = await saveCurrent();
    if (saved && saved.revision !== void 0) result.revision = saved.revision;
  }
  return result;
}
var JUSCITE_CONTROL_TAG = "juscite";
var CONTROL_FIELD_PATTERNS = {
  date: [/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g],
  amount: [/￥\s?[\d,]+(?:\.\d+)?(?:\s*元)?/g, /人民币\s?[\d,]+(?:\.\d+)?\s*元/g],
  term: [/[“][^”]{1,40}[”]/g]
};
var MAX_PER_TYPE = 50;
function tagControls(native, rules, { tag = JUSCITE_CONTROL_TAG } = {}) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const doc = api2.GetDocument();
  if (typeof doc.GetAllContentControls !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u63D0\u4F9B GetAllContentControls \u9762");
  const controls = doc.GetAllContentControls() || [];
  const wanted = Array.isArray(rules) ? rules.map((rule) => String((rule && rule.kind) ?? rule)).filter(Boolean) : Object.keys(CONTROL_FIELD_PATTERNS);
  const perType = {}, counters = /* @__PURE__ */ new Map(), items = [];
  let tagged = 0, skippedThirdParty = 0, already = 0;
  for (const kind of wanted) perType[kind] = 0;
  for (let index = 0; index < controls.length; index++) {
    const control = controls[index];
    const text2 = typeof control.GetText === "function" ? String(control.GetText() ?? "") : "";
    const currentTag = typeof control.GetTag === "function" ? String(control.GetTag() ?? "") : "";
    if (currentTag === tag) {
      already += 1;
      items.push({ index, status: "already", tag });
      continue;
    }
    if (currentTag) {
      skippedThirdParty += 1;
      items.push({ index, status: "skipped_third_party", tag: currentTag, reason: "\u7B2C\u4E09\u65B9\u63A7\u4EF6\u4E0D\u6539" });
      continue;
    }
    const match = wanted.find((kind) => {
      if ((counters.get(kind) || 0) >= MAX_PER_TYPE) return false;
      return (CONTROL_FIELD_PATTERNS[kind] || []).some((pattern) => new RegExp(pattern.source, pattern.flags).test(text2));
    });
    if (!match) {
      items.push({ index, status: "skipped_unmatched", reason: "\u65E0\u5339\u914D\u5B57\u6BB5\u7C7B\u578B" });
      continue;
    }
    const alias = "juscite-" + match + "-" + ((counters.get(match) || 0) + 1);
    try {
      control.SetTag(tag);
      if (typeof control.SetAlias === "function") control.SetAlias(alias);
    } catch (failure) {
      items.push({ index, status: "failed", reason: "SetTag \u5931\u8D25\uFF1A" + String(failure && failure.message || failure) });
      continue;
    }
    counters.set(match, (counters.get(match) || 0) + 1);
    perType[match] += 1;
    tagged += 1;
    items.push({ index, status: "tagged", kind: match, tag, alias });
  }
  return { tagged, skippedThirdParty, already, perType, items, tag };
}
function lockControls(native, ids, { lock = true, tag = JUSCITE_CONTROL_TAG } = {}) {
  const api2 = typeof native === "function" ? native() : native;
  if (!api2 || typeof api2.GetDocument !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u5C31\u7EEA");
  const doc = api2.GetDocument();
  if (typeof doc.GetAllContentControls !== "function") throw officeError("unsupported", "\u7F16\u8F91\u5668\u672A\u63D0\u4F9B GetAllContentControls \u9762");
  const wanted = new Set((Array.isArray(ids) ? ids : []).map((id) => String(id)));
  const controls = doc.GetAllContentControls() || [];
  const items = [];
  let locked = 0, unlocked = 0;
  const seen = /* @__PURE__ */ new Set();
  for (const control of controls) {
    const currentTag = typeof control.GetTag === "function" ? String(control.GetTag() ?? "") : "";
    if (currentTag !== tag) continue;
    const alias = typeof control.GetAlias === "function" ? String(control.GetAlias() ?? "") : "";
    if (!wanted.has(alias)) continue;
    seen.add(alias);
    if (typeof control.SetLock !== "function") {
      items.push({ id: alias, status: "failed", reason: "\u7F16\u8F91\u5668\u672A\u63D0\u4F9B Sdt SetLock \u9762" });
      continue;
    }
    try {
      control.SetLock(lock ? "sdtContentLocked" : "unlocked");
    } catch (failure) {
      items.push({ id: alias, status: "failed", reason: "SetLock \u5931\u8D25\uFF1A" + String(failure && failure.message || failure) });
      continue;
    }
    if (lock) locked += 1;
    else unlocked += 1;
    items.push({ id: alias, status: lock ? "locked" : "unlocked", tag });
  }
  const notOwned = [...wanted].filter((id) => !seen.has(id));
  return { locked, unlocked, notOwned, items, tag };
}
function resolveCommentThreadForSelection(comments, selectionText) {
  const normalized = collapseSpace(String(selectionText ?? ""));
  if (!normalized) return { status: "empty" };
  const roots = (Array.isArray(comments) ? comments : []).filter((row) => row && row.parent === null && !row.detached && row.resolved !== true);
  const candidates = roots.filter((row) => {
    const quote = collapseSpace(String(row.quote ?? ""));
    return quote && (quote === normalized || quote.includes(normalized) || normalized.includes(quote));
  });
  const threadIds = [...new Set(candidates.map((row) => String(row.id)))];
  if (threadIds.length === 1) return { status: "found", commentId: threadIds[0] };
  if (threadIds.length === 0) return { status: "not_found" };
  return { status: "ambiguous", candidates: threadIds.length };
}
async function replySelectionComment({ comments, result, reply }) {
  const draft = String(result?.payload?.comment ?? "").trim();
  if (!draft) return { id: "", status: "failed_target", reason: "\u89E3\u91CA\u7ED3\u679C\u6CA1\u6709\u6279\u6CE8\u7A3F\uFF0C\u65E0\u53EF\u843D\u6279\u6CE8" };
  const thread = resolveCommentThreadForSelection(comments, result?.snapshot?.text);
  if (thread.status === "empty") return { id: "", status: "failed_target", reason: "\u89E3\u91CA\u5FEB\u7167\u6CA1\u6709\u9009\u533A\u6587\u672C\uFF0C\u65E0\u6CD5\u5B9A\u4F4D\u8981\u56DE\u590D\u7684\u6279\u6CE8" };
  if (thread.status === "not_found") return { id: "", status: "failed_target", reason: "\u9009\u533A\u5904\u6CA1\u6709\u53EF\u56DE\u590D\u7684\u6279\u6CE8\uFF1A\u8BF7\u5148\u628A\u6279\u6CE8\u951A\u5728\u8BE5\u9009\u533A" };
  if (thread.status === "ambiguous") return { id: "", status: "failed_target", reason: "\u9009\u533A\u5904\u6709 " + thread.candidates + " \u4E2A\u6279\u6CE8\u7EBF\u7A0B\uFF0C\u672A\u552F\u4E00\u5B9A\u4F4D\uFF08\u4E0D\u9009\u9996\u9879\uFF09" };
  try {
    const outcome = await reply({ thread: thread.commentId, text: draft });
    if (!outcome || outcome.status !== "inserted") return { id: String(thread.commentId), status: "failed_target", reason: String(outcome?.reason || "\u56DE\u590D\u672A\u5199\u5165") };
    return { id: String(outcome.id), status: "inserted", reason: "", thread: String(thread.commentId), revision: outcome.revision };
  } catch (failure) {
    return { id: String(thread.commentId), status: "failed_target", reason: String(failure && failure.message || failure || "\u56DE\u590D\u65E0\u6CD5\u5199\u5165") };
  }
}
async function apiCases(path, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-cases/" + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(response.body);
  if (!response.ok || value.ok === false) throw new Error(value.message || value.error || "\u6848\u4EF6\u57DF\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
function snapshotDecisionRows(snapshot) {
  const decisions = snapshot && typeof snapshot.decisions === "object" && snapshot.decisions ? Object.entries(snapshot.decisions) : [];
  if (!decisions.length) return [h7("p", { className: "jd-muted", key: "empty" }, "\u5FEB\u7167\u65E0\u72EC\u7ACB\u51B3\u5B9A\u8BB0\u5F55\u3002")];
  return decisions.map(([id, status2]) => h7(
    "div",
    { className: "jd-snapshot-row", key: id, "data-snapshot-decision": id },
    h7("span", null, id),
    h7("span", { className: "jd-decision-" + status2 }, status2 === "accepted" ? "\u5DF2\u63A5\u53D7" : status2 === "rejected" ? "\u5DF2\u62D2\u7EDD" : "\u5F85\u51B3")
  ));
}
function renderReviewSnapshotPanel({ busy, hasCurrent, snap, onWrite, onRead }) {
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u5BA1\u67E5\u5FEB\u7167", "data-review-snapshot": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5BA1\u67E5\u5FEB\u7167"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || !hasCurrent, "data-snapshot-write": "1", onClick: onWrite }, "\u5199\u5165\u5BA1\u67E5\u5FEB\u7167"),
        h7("button", { type: "button", disabled: busy || !hasCurrent, "data-snapshot-read": "1", onClick: onRead }, "\u8BFB\u5FEB\u7167\u6062\u590D\u9884\u89C8")
      )
    ),
    h7("p", { className: "jd-muted", "data-snapshot-hint": "1" }, "\u51B3\u5B9A\u96C6\u5199\u5165\u5185\u90E8 customXml \u90E8\u4EF6\u968F\u6587\u4EF6\u8D70\uFF1B\u5916\u53D1\u7A3F\u4EF6\u8BF7\u8D70\u300C\u5916\u53D1\u526F\u672C\u300D\u2014\u2014\u5916\u53D1 ZIP \u524D\u5265\u79BB\u5185\u90E8\u98CE\u9669/\u5E95\u7EBF\u90E8\u4EF6\uFF0C\u53EA\u7559 DMS \u53EF\u8BFB stamp\u3002"),
    !hasCurrent ? null : !snap || snap.present === void 0 ? h7("p", { className: "jd-muted" }, "\u5C1A\u672A\u8BFB\u53D6\u5FEB\u7167\u3002") : snap.present === false || !snap.snapshot ? h7("p", { className: "jd-muted", "data-snapshot-missing": "1" }, snap.reason || "\u672C\u6587\u4E66\u6682\u65E0\u5BA1\u67E5\u5FEB\u7167\u3002") : h7(
      "div",
      { className: "jd-snapshot-preview", "data-snapshot-preview": "1" },
      snap.stale && h7("p", { className: "jd-notice", "data-snapshot-stale": "1" }, "\u5FEB\u7167\u57FA\u7248 r" + snap.snapshot.sourceRevision + " \u4E0E\u5F53\u524D r" + snap.revision + " \u4E0D\u540C\uFF1A\u4EE5\u4E0B\u4E3A\u65E7\u5BA1\u67E5\u8BB0\u5F55\u9884\u89C8\uFF08\u56DE\u7A3F\u53EF\u80FD\u5DF2\u6539\u9875\u7709/\u7ED3\u6784\uFF0C\u52FF\u76F4\u63A5\u5F53\u4F5C\u73B0\u884C\u7ED3\u8BBA\uFF09\u3002"),
      snapshotDecisionRows(snap.snapshot)
    )
  );
}
function renderChangeRequestPanel({ busy, hasCurrent, form, onForm, pending, onCreate, onDecide, onRefresh }) {
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8BF7\u6C42\u590D\u6838", "data-change-requests": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u8BF7\u6C42\u590D\u6838"),
      h7("button", { type: "button", disabled: busy || !hasCurrent, "data-cr-refresh": "1", onClick: onRefresh }, "\u5237\u65B0")
    ),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7("input", { value: form.reviewer, placeholder: "\u590D\u6838\u4EBA", "aria-label": "\u590D\u6838\u4EBA", "data-cr-reviewer": "1", onChange: (event) => onForm({ ...form, reviewer: event.target.value }) }),
      h7("input", { value: form.scope, placeholder: "\u8303\u56F4\uFF08\u9017\u53F7\u5206\u9694\uFF09", "aria-label": "\u8303\u56F4", "data-cr-scope": "1", onChange: (event) => onForm({ ...form, scope: event.target.value }) }),
      h7(
        "select",
        { value: form.category, "aria-label": "\u610F\u89C1\u5206\u7C7B", "data-cr-category": "1", onChange: (event) => onForm({ ...form, category: event.target.value }) },
        ["\u5B9E\u8D28", "\u683C\u5F0F", "\u6587\u5B57"].map((kind) => h7("option", { value: kind, key: kind }, kind))
      ),
      h7("input", { value: form.note, placeholder: "\u8BF4\u660E\uFF08\u53EF\u9009\uFF09", "aria-label": "\u8BF4\u660E", "data-cr-note": "1", onChange: (event) => onForm({ ...form, note: event.target.value }) }),
      h7("button", { type: "button", disabled: busy || !hasCurrent || !form.reviewer.trim(), "data-cr-create": "1", onClick: onCreate }, "\u521B\u5EFA\u8BF7\u6C42")
    ),
    h7("p", { className: "jd-muted", "data-cr-approve-note": "1" }, "\u6279\u51C6\u540E\u9700\u5F8B\u5E08\u53D1\u8D77\u4FEE\u8BA2\u5199\u5165\uFF1A\u4FEE\u8BA2\u4E8B\u4EF6 reason \u7ED1\u5B9A\u8BF7\u6C42 id\uFF0C\u65B0\u7248\u672C\u5373\u8BE5\u8BF7\u6C42\u7684\u843D\u5B9E\u8BB0\u5F55\uFF1B\u62D2\u7EDD\u4E0D\u5199\u6B63\u6587\u3002"),
    h7(
      "div",
      { "data-cr-pending": "1" },
      pending.length ? pending.map((row) => h7(
        "div",
        { className: "jd-cr-row", key: row.id, "data-cr-request": row.id },
        h7("span", null, row.id.slice(0, 12) + "\u2026 \xB7 " + row.category + " \xB7 \u57FA\u7248 r" + row.baseRevision),
        h7("small", { className: "jd-muted" }, "\u8BF7\u6C42\u4EBA " + row.requester + " \u2192 \u590D\u6838\u4EBA " + row.reviewer),
        h7("button", { type: "button", disabled: busy, "data-cr-approve": "1", onClick: () => onDecide(row, "approve") }, "\u6279\u51C6"),
        h7("button", { type: "button", disabled: busy, "data-cr-reject": "1", onClick: () => onDecide(row, "reject") }, "\u62D2\u7EDD")
      )) : h7("p", { className: "jd-muted" }, "\u65E0\u5F85\u5904\u7406\u590D\u6838\u8BF7\u6C42\u3002")
    )
  );
}
var NEGOTIATION_STATUS_LABELS = { proposed: "\u63D0\u8BAE\u4E2D", agreed: "\u5DF2\u5546\u5B9A", rejected: "\u5DF2\u62D2\u7EDD", parked: "\u6401\u7F6E" };
function negotiationClauseRow(row) {
  const suggested = row.source === "model" && !row.confirmedBy;
  return h7(
    "div",
    { className: "jd-cr-row", key: row.clauseKey, "data-neg-clause": row.clauseKey },
    h7("span", { className: "jd-neg-chip jd-neg-" + row.status }, NEGOTIATION_STATUS_LABELS[row.status] || row.status),
    h7("span", null, row.clauseKey),
    suggested ? h7("span", { className: "jd-neg-chip jd-neg-suggested", "data-neg-suggested": "1" }, "\u6A21\u578B\u5EFA\u8BAE\xB7\u672A\u786E\u8BA4") : row.confirmedBy ? h7("span", { className: "jd-neg-chip jd-neg-confirmed", "data-neg-confirmed": "1" }, "\u5F8B\u5E08\u786E\u8BA4 " + row.confirmedBy) : h7("span", { className: "jd-muted", "data-neg-source": row.source }, { model: "\u6A21\u578B\u5EFA\u8BAE", lawyer: "\u5F8B\u5E08\u767B\u8BB0", counterparty: "\u5BF9\u65B9\u9648\u8FF0", import: "\u5BFC\u5165" }[row.source] || row.source)
  );
}
function renderNegotiationPanel({ busy, hasCurrent, form, onForm, rows, contracts, candidate, onLoadContracts, onRound, onRefresh, onProject, onReadCandidate }) {
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8C08\u5224\u72B6\u6001", "data-negotiation": "1" },
    h7("h2", null, "\u8C08\u5224\u72B6\u6001\uFF08cases \u5408\u540C\u8054\u52A8\uFF09"),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7("input", { value: form.dealId, placeholder: "\u4EA4\u6613 id\uFF08dealId\uFF09", "aria-label": "\u4EA4\u6613 id", "data-neg-deal": "1", onChange: (event) => onForm({ ...form, dealId: event.target.value }) }),
      h7(
        "select",
        { value: form.contractId, "aria-label": "\u5408\u540C\u884C", "data-neg-contract": "1", onChange: (event) => onForm({ ...form, contractId: event.target.value }) },
        h7("option", { value: "", key: "" }, "\u9009\u62E9\u5408\u540C\u884C"),
        contracts.map((row) => h7("option", { value: row.id, key: row.id }, row.name))
      ),
      h7("button", { type: "button", disabled: busy || !form.dealId.trim(), "data-neg-load": "1", onClick: onLoadContracts }, "\u8F7D\u5165\u5408\u540C\u884C")
    ),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7("input", { value: form.clauseKey, placeholder: "\u6761\u6B3E\u7A33\u5B9A\u952E", "aria-label": "\u6761\u6B3E\u7A33\u5B9A\u952E", "data-neg-key": "1", onChange: (event) => onForm({ ...form, clauseKey: event.target.value }) }),
      h7(
        "select",
        { value: form.status, "aria-label": "\u8C08\u5224\u72B6\u6001", "data-neg-status": "1", onChange: (event) => onForm({ ...form, status: event.target.value }) },
        Object.entries(NEGOTIATION_STATUS_LABELS).map(([value, label]) => h7("option", { value, key: value }, label))
      ),
      h7(
        "select",
        { value: form.source, "aria-label": "\u6765\u6E90", "data-neg-source-select": "1", onChange: (event) => onForm({ ...form, source: event.target.value }) },
        h7("option", { value: "lawyer", key: "lawyer" }, "\u5F8B\u5E08\u786E\u8BA4"),
        h7("option", { value: "model", key: "model" }, "\u6A21\u578B\u5EFA\u8BAE"),
        h7("option", { value: "counterparty", key: "counterparty" }, "\u5BF9\u65B9\u9648\u8FF0"),
        h7("option", { value: "import", key: "import" }, "\u5BFC\u5165")
      ),
      h7("input", { value: form.actor, placeholder: "\u64CD\u4F5C\u4EBA", "aria-label": "\u64CD\u4F5C\u4EBA", "data-neg-actor": "1", onChange: (event) => onForm({ ...form, actor: event.target.value }) }),
      h7("input", { value: form.basis, placeholder: "\u4F9D\u636E\uFF08\u56DE\u7A3F/EML\uFF09", "aria-label": "\u4F9D\u636E", "data-neg-basis": "1", onChange: (event) => onForm({ ...form, basis: event.target.value }) }),
      h7("button", { type: "button", disabled: busy || !form.contractId || !form.clauseKey.trim(), "data-neg-round": "1", onClick: onRound }, "\u767B\u8BB0\u8F6E\u6B21"),
      h7("button", { type: "button", disabled: busy || !form.contractId, "data-neg-refresh": "1", onClick: onRefresh }, "\u5237\u65B0")
    ),
    h7(
      "div",
      { "data-neg-rows": "1" },
      rows.length ? rows.map(negotiationClauseRow) : h7("p", { className: "jd-muted" }, "\u5C1A\u65E0\u6761\u6B3E\u8C08\u5224\u72B6\u6001\u3002")
    ),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy || !hasCurrent || !rows.length, "data-neg-project": "1", onClick: onProject }, "\u5199\u4FBF\u643A\u6295\u5F71\u5230\u6587\u4E66"),
      h7("button", { type: "button", disabled: busy || !hasCurrent, "data-neg-read-candidate": "1", onClick: onReadCandidate }, "\u8BFB\u56DE\u7A3F\u8C08\u5224\u5019\u9009")
    ),
    candidate && h7(
      "p",
      { className: "jd-muted", "data-neg-candidate": "1" },
      candidate.present && candidate.state ? "\u56DE\u7A3F\u5019\u9009\uFF08\u53EA\u8BFB\u4E0D\u8986\u76D6\u672C\u5730\uFF09\uFF1A" + Object.entries(candidate.state.status).map(([key, state2]) => key + "=" + state2).join("\u3001") : "\u6587\u4E66\u5185\u65E0\u8C08\u5224\u6295\u5F71\u90E8\u4EF6\u3002"
    )
  );
}
function citationText(row) {
  const loc = row.locator ?? {};
  const address = loc.page ? "\u987A\u5E8F\u9875 " + loc.page + (loc.endPage ? "\u2013" + loc.endPage : "") + (loc.printPage ? "\uFF08\u5370\u5237\u9875 " + loc.printPage + "\uFF09" : "") : loc.sheet ? loc.sheet + "!" + (loc.mergedRange || loc.cell) : "\u65E0\u9875\u7801";
  return [
    row.title || row.sourceID,
    row.articleNo,
    row.asOf,
    "\u7248\u672C " + (row.revision ?? "\u672A\u77E5"),
    row.sourceID,
    address,
    row.quote,
    row.quoteSupported && row.verified ? "\u9010\u5B57\u5DF2\u6838" : "\u672A\u6838",
    "\u6548\u529B " + (row.legalEffect || "UNKNOWN")
  ].filter(Boolean).join(" \xB7 ");
}
function insertCitationFootnote(native, row, action = "footnote") {
  if (!row?.verified || !row.quoteSupported) throw new Error("\u8BF7\u5148\u56DE\u8BFB\u539F\u4EF6\u9010\u5B57\u6838\u9A8C\u5F15\u6587");
  if (native.Mo !== false || documentProtectionState(native)) throw new Error("\u5F53\u524D\u6587\u4E66\u4E0D\u53EF\u5199");
  const doc = native.GetDocument(), range = doc.GetRangeBySelect();
  const text2 = citationText(row);
  if (action === "comment") {
    if (!range?.GetText()?.trim() || !range.AddComment(text2, "Juscite")) throw new Error("\u8BF7\u9009\u62E9\u8981\u6279\u6CE8\u7684\u6587\u5B57");
    return;
  }
  if (range) {
    native.Cursor_MoveRight();
    if (doc.GetRangeBySelect()) throw new Error("\u9009\u533A\u65E0\u6CD5\u6536\u8D77\uFF0C\u672A\u63D2\u5165\u5F15\u6587");
  }
  if (action === "body") {
    const paragraph2 = native.CreateParagraph();
    paragraph2.AddText(text2);
    if (doc.InsertContent([paragraph2]) === false) throw new Error("\u6B63\u6587\u63D2\u5165\u5931\u8D25");
    return;
  }
  const note = doc.AddFootnote();
  const paragraph = note?.GetElement(0);
  if (!paragraph || paragraph.AddText(" " + text2) === false) throw new Error("\u811A\u6CE8\u6B63\u6587\u672A\u80FD\u5199\u5165\uFF0C\u8BF7\u5728\u7F16\u8F91\u5668\u6838\u5BF9\u5E76\u6309\u9700\u64A4\u9500");
}
function insertCitationTable(native, rows) {
  if (native.Mo !== false || documentProtectionState(native)) throw new Error("\u5F53\u524D\u6587\u4E66\u4E0D\u53EF\u5199");
  const doc = native.GetDocument(), range = doc.GetRangeBySelect();
  const selected = range?.GetAllParagraphs();
  let anchor = selected?.at(-1);
  if (!anchor) throw new Error("\u8BF7\u5148\u9009\u4E2D\u6B63\u6587\u6216\u8868\u683C\u4E2D\u7684\u6587\u5B57\u4F5C\u4E3A\u63D2\u5165\u4F4D\u7F6E");
  for (let depth = 0; depth < 32; depth++) {
    const parent = anchor.GetParentTable();
    if (!parent) break;
    anchor = parent;
    if (depth === 31) throw new Error("\u65E0\u6CD5\u786E\u5B9A\u6700\u5916\u5C42\u8868\u683C");
  }
  const position = anchor.GetPosInParent();
  if (!Number.isInteger(position) || position < 0 || doc.GetElement(position)?.GetClassType() !== anchor.GetClassType()) throw new Error("\u4EC5\u652F\u6301\u6B63\u6587\u548C\u6B63\u6587\u5185\u8868\u683C");
  const lines = ["\u5F15\u8BC1\u76EE\u5F55\uFF08\u9759\u6001\uFF0C\u6539\u9875\u540E\u8BF7\u91CD\u65B0\u6838\u5BF9\uFF09", ...[...rows].sort((a, b) => String(a.title || a.sourceID).localeCompare(String(b.title || b.sourceID), "zh-CN")).map(citationText)];
  const paragraphs = lines.map((text2) => {
    const p2 = native.CreateParagraph();
    p2.AddText(text2);
    return p2;
  });
  paragraphs.forEach((p2, i) => {
    if (doc.AddElement(position + i + 1, p2) === false) throw new Error("\u76EE\u5F55\u672A\u5B8C\u6574\u63D2\u5165\uFF0C\u8BF7\u6838\u5BF9\u5E76\u6309\u9700\u64A4\u9500");
  });
}
function locateCitation(editor, query) {
  const native = editor.nativeApi(), settings = editor.searchSettings();
  if (!query?.trim()) throw new Error("\u8BF7\u8F93\u5165\u5B9A\u4F4D\u539F\u6587");
  settings.put_Text(query);
  settings.put_MatchCase(true);
  return new Promise((resolve, reject) => {
    const hits = [];
    const pack = (items) => {
      for (const [id, parts] of items) if (parts) hits.push({ id, context: parts.join("") });
    };
    const finish = (error) => {
      clearTimeout(timer);
      native.asc_unregisterCallback("asc_onGetTextAroundSearchPack", pack);
      native.asc_unregisterCallback("asc_onEndTextAroundSearch", end);
      if (error) reject(error);
      else if (!hits.length) reject(new Error("\u539F\u6587\u672A\u547D\u4E2D"));
      else resolve(hits);
    };
    const end = () => finish();
    const timer = setTimeout(() => finish(new Error("\u5B9A\u4F4D\u8D85\u65F6\uFF0C\u8BF7\u91CD\u8BD5")), 1e4);
    native.asc_registerCallback("asc_onGetTextAroundSearchPack", pack);
    native.asc_registerCallback("asc_onEndTextAroundSearch", end);
    try {
      if (!native.asc_findText(settings, true)) return finish(new Error("\u539F\u6587\u672A\u547D\u4E2D"));
      native.asc_StartTextAroundSearch();
    } catch (error) {
      finish(error);
    }
  });
}
function CitationPanel({ editor, caseId, busy, changed }) {
  const [input, setInput] = useState7(""), [rows, setRows] = useState7([]), [notice, setNotice] = useState7("");
  const [hits, setHits] = useState7([]), [pending, setPending] = useState7(false), [query, setQuery] = useState7("");
  const run = async (fn) => {
    setPending(true);
    setNotice("");
    try {
      await fn();
    } catch (error) {
      setNotice(error.message);
    } finally {
      setPending(false);
    }
  };
  const verify = async () => {
    const payload = JSON.parse(input);
    if (caseId && payload.caseId && caseId !== payload.caseId) throw new Error("\u5F15\u7528\u6848\u4EF6\u4E0D\u5339\u914D");
    const result = await api("citations/verify", { caseId: caseId || payload.caseId, refs: payload.refs });
    if (!result.refs?.length) throw new Error("\u672A\u627E\u5230\u5F15\u7528");
    setRows(result.refs);
    return result.refs;
  };
  const insert = (action, index) => run(async () => {
    const target = editor.current;
    const checked = await verify();
    if (!target || target !== editor.current) throw new Error("\u6587\u4E66\u5DF2\u66F4\u6362\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9");
    if (!window.confirm(action === "table" ? "\u5728\u9009\u4E2D\u6BB5\u843D\u6216\u6700\u5916\u5C42\u8868\u683C\u4E4B\u540E\u63D2\u5165\u9759\u6001\u76EE\u5F55\uFF1F" : "\u786E\u8BA4\u5728\u5F53\u524D\u9009\u533A\u843D\u5F15\uFF1F\u9010\u5B57\u547D\u4E2D\u4E0D\u4EE3\u8868\u6CD5\u5F8B\u7ED3\u8BBA\u5DF2\u6838\u3002")) return;
    await serializeTrackChanges(target.nativeApi, null, () => {
      if (target !== editor.current) throw new Error("\u7F16\u8F91\u5668\u5DF2\u5207\u6362");
      if (action === "table") insertCitationTable(target.nativeApi(), checked);
      else insertCitationFootnote(target.nativeApi(), checked[index], action);
      changed();
      setNotice("\u5DF2\u5199\u5165\u7F16\u8F91\u5668\uFF0C\u8BF7\u6838\u5BF9\u5E76\u4FDD\u5B58 DOCX");
    });
  });
  return h7(
    "details",
    null,
    h7("summary", null, "\u5F15\u8BC1\u6838\u9A8C\u4E0E\u843D\u5F15"),
    h7(
      "fieldset",
      { disabled: busy || pending },
      h7("textarea", { value: input, placeholder: "\u7C98\u8D34\u804A\u5929\u5F15\u7528\u6570\u636E", onChange: (e) => {
        setInput(e.target.value);
        setRows([]);
      } }),
      h7("button", { type: "button", onClick: () => run(verify) }, "\u56DE\u8BFB\u539F\u4EF6\u6838\u9A8C"),
      rows.map((r, i) => h7(
        "div",
        { key: i },
        h7("p", null, citationText(r)),
        r.reason && h7("p", null, r.reason),
        [["footnote", "\u811A\u6CE8"], ["comment", "\u6279\u6CE8"], ["body", "\u6B63\u6587"]].map(([a, label]) => h7("button", { key: a, type: "button", disabled: !r.verified, onClick: () => insert(a, i) }, label)),
        h7("button", { type: "button", onClick: () => {
          setQuery(r.quote || "");
          setHits([]);
        } }, "\u9009\u4F5C\u5B9A\u4F4D\u6587\u5B57")
      )),
      rows.length > 0 && h7("button", { type: "button", onClick: () => insert("table") }, "\u63D2\u5165\u9759\u6001\u5F15\u8BC1\u76EE\u5F55"),
      h7("input", { placeholder: "\u5728\u672C\u7248\u67E5\u627E\u9010\u5B57\u539F\u6587", value: query, onChange: (e) => {
        setQuery(e.target.value);
        setHits([]);
      } }),
      h7("button", { type: "button", onClick: () => run(async () => {
        setHits([]);
        setHits(await locateCitation(editor.current, query));
      }) }, "\u67E5\u627E\u4E0A\u4E0B\u6587"),
      hits.map((hit) => h7("button", { type: "button", key: hit.id, onClick: () => run(() => editor.current.nativeApi().asc_SelectSearchElement(hit.id)) }, hit.context)),
      h7("p", { role: "status" }, notice)
    )
  );
}
function renderDraftingRunPanel({ run, runs = [], busy = false, onStart, onResume, onPause, onStop, onAnswer, onUpdate, onRefresh, recovery, onContinueRecovery, startText = "", onStartText, caseId = "", onCaseId } = {}) {
  const statusLabel = { pending: "\u5F85\u529E", running: "\u8FDB\u884C\u4E2D", done: "\u5B8C\u6210", failed: "\u5931\u8D25", blocked: "\u963B\u585E" };
  const stages = run?.stages ? Object.entries(run.stages) : [];
  const questions = (run?.questions || []).filter((q) => q.status !== "answered");
  const gate = run?.gate || null;
  const gateNote = gate ? "\u95E8\u7981\uFF1A" + gate.status + (gate.execution_ready ? " \xB7 execution_ready\uFF08\u4EC5\u7A0B\u5E8F\u7ED3\u679C\uFF0C\u4E0D\u6388\u4E88\u4EE3\u7B7E/\u4EE3\u53D1/\u5BF9\u5916\u63D0\u4EA4\u6743\u9650\uFF09" : " \xB7 \u672A\u901A\u8FC7") : "\u95E8\u7981\u5C1A\u672A\u751F\u6210";
  const recoveryBlock = recovery ? h7(
    "div",
    { className: "jd-change" },
    h7("strong", null, "\u65AD\u7535\u6062\u590D \xB7 \u540C\u6587\u6863\u4F1A\u8BDD"),
    h7("p", { className: "jd-muted" }, recovery.linked === false ? "\u5C1A\u672A\u7ED1\u5B9A\u8BE5\u6587\u6863\u7684 AI \u4F1A\u8BDD\u3002" : "\u7EBF\u7A0B " + (recovery.link?.threadId || "") + " \xB7 \u57FA\u51C6 r" + (recovery.link?.baseRevision ?? "?")),
    recovery.linked && recovery.thread ? h7("p", { className: "jd-muted" }, "\u7EBF\u7A0B\u72B6\u6001 " + (recovery.thread.status || "") + " \xB7 \u56DE\u5408\uFF1A" + (recovery.thread.turns || []).map((turn) => turn.id + "=" + turn.status + (turn.items?.some((item) => item.kind === "assistant_text" || item.kind === "tool_result" || item.kind === "tool_call") ? "(\u6709\u6B63\u6587/\u5DE5\u5177\u7ED3\u679C)" : "")).join("\u3001") + (recovery.thread.queued ? " \xB7 queued \u4E0D\u81EA\u884C\u5F00\u8DD1" : "")) : null,
    recovery.linked && recovery.resumable === false ? h7("p", { role: "alert" }, "\u4E0D\u53EF\u76F4\u63A5\u6062\u590D\uFF1A" + (recovery.reason || recovery.code || "\u6587\u6863\u6216\u7248\u672C\u4E0D\u5339\u914D")) : null,
    recovery.linked && recovery.resumable && onContinueRecovery ? h7("button", { type: "button", disabled: busy, onClick: () => onContinueRecovery(recovery.link) }, "\u7EE7\u7EED\u540C\u7EBF\u7A0B\uFF08\u5F15\u7528\u4E0A\u4E00\u56DE\u5408\uFF09") : null
  ) : null;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8D77\u8349\u8FD0\u884C" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u8D77\u8349\u8FD0\u884C\uFF08\u591A\u9636\u6BB5\uFF09"),
      h7(
        "div",
        { className: "jd-actions" },
        onRefresh && h7("button", { type: "button", disabled: busy, onClick: onRefresh }, "\u5237\u65B0\u72B6\u6001"),
        onStart && h7("button", { type: "button", disabled: busy, onClick: () => onStart({ request: startText, caseId }) }, "\u542F\u52A8\u8D77\u8349 run"),
        run && run.status === "blocked" && onResume && h7("button", { type: "button", disabled: busy, onClick: () => onResume(run.runId) }, "\u7EE7\u7EED/\u6062\u590D"),
        run && run.in_flight && onPause && h7("button", { type: "button", disabled: busy, onClick: () => onPause(run.runId) }, "\u6682\u505C"),
        run && !["completed", "stopped"].includes(run.status) && onStop && h7("button", { type: "button", disabled: busy, onClick: () => onStop(run.runId) }, "\u505C\u6B62")
      )
    ),
    h7("p", { className: "jd-muted" }, "\u6BCF\u4E2A run \u5355\u5199\u8005\u534F\u8C03\u5668\uFF1B\u95EE\u9898\u9700\u7B54\u590D\u540E\u624D\u63A8\u8FDB\u53D7\u5F71\u54CD\u9636\u6BB5\uFF1B\u9636\u6BB5\u4EA7\u7269\u4E0E issue register \u843D run \u76EE\u5F55\u4E0E docs \u5E93\u3002"),
    onStart && h7(
      "div",
      { className: "jd-actions" },
      h7("input", { placeholder: "\u8D77\u8349\u59D4\u6258/\u9700\u6C42\uFF08\u5408\u6210\u6216\u771F\u5B9E\uFF09", value: startText, onChange: (event) => onStartText && onStartText(event.target.value), style: { minWidth: 240 } }),
      h7("input", { placeholder: "\u6848\u5377 id\uFF08\u53EF\u9009\uFF09", value: caseId, onChange: (event) => onCaseId && onCaseId(event.target.value), style: { width: 140 } })
    ),
    run ? h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "run " + (run.runId || "") + " \xB7 \u72B6\u6001 " + run.status + (run.in_flight ? " \xB7 \u8FD0\u884C\u4E2D" : "") + (run.stopped ? " \xB7 \u5DF2\u505C\u6B62\uFF08\u65E7 run \u4E0D\u53EF\u7EE7\u7EED\uFF09" : "") + " \xB7 \u5F85\u5904\u7406\u8BF7\u6C42 " + (run.pending_requests ?? 0)),
      h7("p", { className: "jd-muted" }, gateNote),
      run.changed_after_check ? h7("p", { role: "alert" }, "\u4EA4\u4ED8\u540E\u5F8B\u5E08\u5DF2\u6539\u7A3F\uFF08changed_after_check\uFF09\uFF1A" + (run.changed_after_check.documents || []).join("\u3001") + " \u2014\u2014\u65E7\u5BA1\u67E5\u7ED3\u679C\u4E0D\u91CD\u65B0\u5192\u5145\u5F53\u524D\u3002") : null,
      stages.length > 0 && h7("ul", null, stages.map(([stage, row]) => h7("li", { key: stage }, stage + " \xB7 " + (statusLabel[row?.status] || row?.status || "pending") + (row?.outputs?.length ? " \xB7 \u4EA7\u7269 " + row.outputs.join(", ") : "")))),
      questions.map((question) => h7(
        "div",
        { key: question.id, className: "jd-change" },
        h7("strong", null, question.id + " [" + (question.kind || "fact") + "]"),
        h7("p", null, question.question),
        h7(
          "div",
          { className: "jd-actions" },
          (question.options || []).map((option) => h7("button", { key: option.id, type: "button", disabled: busy, onClick: () => onAnswer && onAnswer(question.id, { option_id: option.id }) }, option.text)),
          onAnswer && h7("button", { type: "button", disabled: busy, onClick: () => onAnswer(question.id, { decide_for_me: true }) }, "\u6309\u63A8\u8350\u51B3\u5B9A")
        ),
        onAnswer && h7(
          "form",
          { onSubmit: (event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get("answer");
            if (value) onAnswer(question.id, { answer: String(value) });
          } },
          h7("input", { name: "answer", placeholder: "\u586B\u5199\u7B54\u590D\uFF08\u5F8B\u5E08\u539F\u8BDD\uFF09", style: { width: "100%" } }),
          h7("button", { type: "submit", disabled: busy }, "\u7B54\u590D\u8BE5\u95EE\u9898")
        )
      )),
      onUpdate && run.status !== "completed" && run.status !== "stopped" && h7(
        "form",
        { onSubmit: (event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("text");
          if (value) onUpdate(run.runId, { text: String(value) });
        } },
        h7("input", { name: "text", placeholder: "\u8865\u5145/\u66F4\u65B0\u4E8B\u5B9E\u6216\u6307\u793A\uFF08\u4F1A\u53D8\u66F4\u8F93\u5165\u5E76\u91CD\u8DD1\u53D7\u5F71\u54CD\u9636\u6BB5\uFF09", style: { width: "100%" } }),
        h7("button", { type: "submit", disabled: busy }, "\u53D1\u9001\u66F4\u65B0")
      )
    ) : h7("p", { className: "jd-muted" }, runs.length ? "\u9009\u62E9\u4E0B\u65B9 run \u67E5\u770B\u72B6\u6001\u3002" : "\u5C1A\u65E0\u8D77\u8349 run\u3002"),
    runs.length > 0 && h7(
      "details",
      null,
      h7("summary", null, "\u5168\u90E8 run\uFF08" + runs.length + "\uFF09"),
      runs.map((row) => h7("p", { key: row.runId, className: "jd-muted" }, row.runId + " \xB7 " + row.status + " \xB7 " + (row.updated_at || "")))
    ),
    recoveryBlock
  );
}
function counterReplyOutgoingText(draft) {
  if (!draft) return "";
  return String(draft.text ?? "").replace(/\r\n?/g, "\n").trim();
}
function renderCounterReplyCard({ draft, changeText = "", onChangeText, onDraft, onChange, onInsert, busy = false, commentId = "", onCommentIdChange, playbookText = "", onPlaybookText, documentId = "" } = {}) {
  const text2 = counterReplyOutgoingText(draft);
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u7B54\u590D\u8349\u62DF\u5361" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5BF9\u65B9\u4FEE\u8BA2\u7B54\u590D\u8349\u62DF"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || !String(changeText).trim(), onClick: () => onDraft && onDraft({ changeText, playbookText }) }, "\u8349\u62DF margin \u56DE\u590D"),
        h7("button", { type: "button", disabled: busy || !text2 || !String(commentId).trim() || !documentId, onClick: () => onInsert && onInsert({ documentId, commentId, text: text2 }) }, "\u63D2\u5165\u771F\u5B9E\u6279\u6CE8\u7EBF\u7A0B\uFF08\u4E0D\u6539\u6B63\u6587\uFF09")
      )
    ),
    h7("p", { className: "jd-muted" }, "\u53EA\u5199\u6279\u6CE8\u4E0D\u6539\u6B63\u6587\uFF1B\u5185\u90E8\u5E95\u7EBF\u5907\u6CE8\u4E0D\u8FDB\u5165\u5916\u53D1\u6587\u672C\uFF1B\u65E0\u5B8C\u6574\u6388\u6743\u89C4\u5219\u5FEB\u7167\u65F6\u4E0D\u58F0\u79F0 grounded\u3002"),
    onChangeText && h7("textarea", { rows: 2, placeholder: "\u5BF9\u65B9\u4FEE\u8BA2/\u6279\u6CE8\u6587\u672C\uFF08\u5408\u6210\u6216\u771F\u5B9E\uFF09", value: changeText, onChange: (event) => onChangeText(event.target.value), style: { width: "100%" } }),
    onPlaybookText && h7("textarea", { rows: 2, placeholder: "\u53EF\u9009\uFF1A\u6388\u6743 rung \u5FEB\u7167 JSON\uFF08\u6807\u51C6/\u5907\u9009/\u5E95\u7EBF\uFF0C\u6BCF\u9879 authorized/source\uFF09", value: playbookText, onChange: (event) => onPlaybookText(event.target.value), style: { width: "100%" } }),
    draft ? h7(
      "div",
      { className: "jd-change" },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, draft.partial ? "\u6D41\u65AD\u8349\u7A3F \xB7 partial \xB7 \u53EF\u7F16\u8F91" : "\u7B54\u590D\u8349\u7A3F"),
        h7("span", null, "\u8BA1\u6570 " + (draft.word_count ?? 0) + " " + (draft.unit || ""))
      ),
      h7("textarea", { rows: 4, value: draft.text ?? "", onChange: (event) => onChange && onChange(event.target.value), style: { width: "100%" } }),
      h7("p", { className: "jd-muted" }, draft.grounded ? "\u4F9D\u636E\u53EF\u67E5\uFF1A" + (draft.used_rung?.label || "") + " \xB7 source=" + (draft.source || "") : "\u672A\u58F0\u79F0 grounded\uFF1A" + (draft.grounding || "ungrounded")),
      draft.missing?.length ? h7("p", { className: "jd-muted" }, "\u7F3A " + draft.missing.join("\u3001") + "\uFF0C\u4E0D\u7F16\u9020\u3002") : null,
      draft.partial ? h7("p", { className: "jd-muted" }, "\u6D41\u65AD\u534A\u53E5\u8BF7\u7EE7\u7EED\u7F16\u8F91\u540E\u518D\u63D2\u5165\uFF08\u672A\u6807 send-ready\uFF09\u3002") : null,
      draft.internal_note_forwarded === false ? h7("p", { className: "jd-muted" }, "\u5185\u90E8\u5E95\u7EBF\u5907\u6CE8\u672A\u5916\u53D1\u3002") : null
    ) : h7("p", { className: "jd-muted" }, "\u5C1A\u65E0\u8349\u7A3F\u3002"),
    onCommentIdChange && h7("input", { placeholder: "\u76EE\u6807\u6279\u6CE8\u7EBF\u7A0B\u6839 commentId", value: commentId, onChange: (event) => onCommentIdChange(event.target.value) })
  );
}
function DraftingRunPanel({ api: api2, current } = {}) {
  const [runs, setRuns] = useState7([]);
  const [run, setRun] = useState7(null);
  const [recovery, setRecovery] = useState7(null);
  const [requestText, setRequestText] = useState7("");
  const [caseId, setCaseId] = useState7(current && current.case_id || "");
  const [counterChange, setCounterChange] = useState7("");
  const [counterPlaybook, setCounterPlaybook] = useState7("");
  const [counterCommentId, setCounterCommentId] = useState7("");
  const [counterDraft, setCounterDraft] = useState7(null);
  const [notice, setNotice] = useState7("");
  const [busy, setBusy] = useState7(false);
  const draftKey = "juscite:counter-draft:" + (current && current.id || "none");
  const refreshStatus = async (id) => {
    if (!id) return null;
    const value = await api2("drafting-runs/status?runId=" + encodeURIComponent(id));
    if (value && value.ok) setRun(value);
    return value;
  };
  const refreshAll = async (targetId) => {
    try {
      const list = await api2("drafting-runs/list" + (caseId ? "?caseId=" + encodeURIComponent(caseId) : ""));
      setRuns(list.items || []);
      const chosen = targetId || run && run.runId || list.items && list.items[0] && list.items[0].runId || "";
      if (chosen) await refreshStatus(chosen);
      if (current && current.id) {
        const value = await api2("drafting/ai-sessions/get?documentId=" + encodeURIComponent(current.id));
        if (value && value.ok) setRecovery(value);
      }
    } catch (error) {
      setNotice(error.message || String(error));
    }
  };
  useEffect6(() => {
    try {
      const saved = sessionStorage.getItem(draftKey);
      if (saved) setCounterDraft(JSON.parse(saved));
    } catch {
    }
    void refreshAll();
    return () => {
    };
  }, [current && current.id]);
  useEffect6(() => {
    if (!run || !run.in_flight) return void 0;
    const timer = setInterval(() => {
      refreshStatus(run.runId).catch(() => {
      });
    }, 1500);
    return () => clearInterval(timer);
  }, [run && run.runId, run && run.in_flight]);
  const act = async (work) => {
    setBusy(true);
    try {
      const message = await work();
      if (message) setNotice(message);
    } catch (error) {
      setNotice(error.message || String(error));
    } finally {
      setBusy(false);
    }
  };
  const runAction = (action, body) => act(async () => {
    const value = await api2("drafting-runs/" + action, body);
    await refreshAll(body.runId);
    return value && value.mode ? "\u5DF2\u63D0\u4EA4\uFF1A" + action + " \xB7 " + value.mode : "";
  });
  const saveCounterDraft = (next) => {
    setCounterDraft(next);
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(next));
    } catch {
    }
  };
  return h7(
    "div",
    null,
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    renderDraftingRunPanel({
      run,
      runs,
      busy,
      recovery,
      startText: requestText,
      onStartText: setRequestText,
      caseId,
      onCaseId: setCaseId,
      onRefresh: () => act(async () => {
        await refreshAll();
        return "\u5DF2\u5237\u65B0\u8D77\u8349 run \u72B6\u6001";
      }),
      onStart: (body) => act(async () => {
        const request = String(body.request || "").trim() || "\u8D77\u8349\uFF1A" + (current && current.title || "\u5F53\u524D\u6587\u4E66");
        const value = await api2("drafting-runs/start", { request, caseId, documentId: current && current.id || "", sourceRevision: current && current.revision, materials: [], model: null });
        if (value && value.runId) {
          setRun(value.status || null);
          await refreshAll(value.runId);
        }
        return "\u8D77\u8349 run \u5DF2\u542F\u52A8\uFF1A" + (value && value.runId);
      }),
      onResume: (id) => runAction("resume", { runId: id }),
      onPause: (id) => runAction("pause", { runId: id }),
      onStop: (id) => runAction("stop", { runId: id }),
      onAnswer: (questionId, payload) => runAction("answer", { runId: run && run.runId, question_id: questionId, ...payload }),
      onUpdate: (id, payload) => runAction("update", { runId: id, ...payload }),
      onContinueRecovery: () => act(async () => {
        await api2("drafting/ai-sessions/continue", { documentId: current && current.id, caseId, note: "" });
        await refreshAll();
        return "\u5DF2\u7EE7\u7EED\u540C\u7EBF\u7A0B\uFF08\u5F15\u7528\u4E0A\u4E00\u56DE\u5408\uFF0C\u4E0D\u91CD\u64AD\u5DF2\u6210\u529F\u5199\u5165\uFF09";
      })
    }),
    renderCounterReplyCard({
      draft: counterDraft,
      changeText: counterChange,
      onChangeText: setCounterChange,
      playbookText: counterPlaybook,
      onPlaybookText: setCounterPlaybook,
      commentId: counterCommentId,
      onCommentIdChange: setCounterCommentId,
      documentId: current && current.id || "",
      busy,
      onDraft: (body) => act(async () => {
        let playbook = null;
        if (String(body.playbookText || "").trim()) {
          try {
            playbook = JSON.parse(body.playbookText);
          } catch {
            throw new Error("\u6388\u6743 rung \u5FEB\u7167\u4E0D\u662F\u5408\u6CD5 JSON");
          }
        }
        const value = await api2("drafting/counter-reply", { changeText: body.changeText, playbook, model: void 0 });
        if (value && value.ok) saveCounterDraft(value);
        return value && value.partial ? "\u6D41\u65AD\u8349\u7A3F\u5DF2\u4FDD\u7559\u4E3A partial\uFF0C\u53EF\u7EE7\u7EED\u7F16\u8F91" : "\u7B54\u590D\u8349\u7A3F\u5DF2\u751F\u6210\uFF08\u672A\u81EA\u52A8\u53D1\u9001\u3001\u672A\u6539\u6B63\u6587\uFF09";
      }),
      onChange: (nextText) => saveCounterDraft({ ...counterDraft || {}, text: nextText }),
      onInsert: (body) => act(async () => {
        if (!counterCommentId.trim()) throw new Error("\u8BF7\u586B\u5199\u76EE\u6807\u6279\u6CE8\u7EBF\u7A0B\u6839 commentId");
        const value = await api2("drafting/counter-reply/insert", { documentId: body.documentId, commentId: counterCommentId.trim(), text: counterReplyOutgoingText(counterDraft), baseRevision: current && current.revision });
        return value && value.status === "inserted" ? "\u5DF2\u5199\u5165\u6279\u6CE8\u7EBF\u7A0B #" + (value.thread || "") + "\uFF08\u65B0\u7248\u672C r" + value.revision + "\uFF1B\u6B63\u6587\u6295\u5F71\u672A\u53D8=" + value.body_projection_unchanged + "\uFF09" : value && value.reason || "\u6279\u6CE8\u56DE\u590D\u672A\u5199\u5165";
      })
    })
  );
}
function DraftJobsPanel({ api: api2, current } = {}) {
  const docId = current ? current.id : "";
  const [jobs, setJobs] = useState7([]);
  const [active, setActive] = useState7(null);
  const [sectionsText, setSectionsText] = useState7("");
  const [busy, setBusy] = useState7(false);
  const [notice, setNotice] = useState7("");
  const refresh = async (draftId) => {
    if (!docId) return;
    const list = await api2("draft-jobs/get?documentId=" + encodeURIComponent(docId));
    setJobs(list.items || []);
    const chosen = draftId || active && active.draftId || (list.items && list.items[0] && list.items[0].draftId || "");
    if (chosen) {
      const job = await api2("draft-jobs/get?draftId=" + encodeURIComponent(chosen));
      if (job && job.ok) setActive(job);
    }
  };
  useEffect6(() => {
    setActive(null);
    setNotice("");
    if (docId) refresh().catch((failure) => setNotice(failure.message || String(failure)));
  }, [docId]);
  useEffect6(() => {
    const draftId = active && active.draftId;
    if (!draftId || !["queued", "running"].includes(active.status)) return void 0;
    const timer = setInterval(() => {
      api2("draft-jobs/get?draftId=" + encodeURIComponent(draftId)).then((job) => {
        if (job && job.ok) setActive(job);
      }).catch(() => {
      });
    }, 2e3);
    return () => clearInterval(timer);
  }, [active && active.draftId, active && active.status]);
  const act = async (work) => {
    setBusy(true);
    try {
      const message = await work();
      if (message) setNotice(message);
    } catch (failure) {
      setNotice(failure.message || String(failure));
    } finally {
      setBusy(false);
    }
  };
  const parseSections = (text2) => String(text2 || "").split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const sep = line.indexOf("|");
    return sep > 0 ? { title: line.slice(0, sep).trim(), prompt: line.slice(sep + 1).trim() } : { title: "", prompt: line };
  });
  const start = () => act(async () => {
    const sections = parseSections(sectionsText);
    if (!sections.length) throw new Error("\u8BF7\u5148\u6309\u884C\u586B\u5199\u5404\u8282\uFF08\u8282\u6807\u9898|\u63D0\u793A\u8BCD\uFF09");
    const job = await api2("draft-jobs/start", {
      documentId: docId,
      caseId: current && current.case_id || "",
      sections
    });
    await refresh(job.draftId);
    return "\u8D77\u8349\u4EFB\u52A1\u5DF2\u542F\u52A8\uFF1A" + job.draftId + "\uFF08\u5173\u9875\u540E\u53F0\u7EE7\u7EED\uFF1B\u91CD\u5F00\u81EA\u52A8\u7EED\u63A5\u663E\u793A\uFF09";
  });
  const cancel = () => act(async () => {
    const value = await api2("draft-jobs/cancel", { draftId: active.draftId });
    await refresh(active.draftId);
    return value && value.cancelled ? "\u5DF2\u786E\u8BA4\u540E\u53F0\u505C\u6B62\uFF08cancelled\uFF09" : "\u53D6\u6D88\u672A\u786E\u8BA4\uFF1A" + (value && value.reason || "cancel_unconfirmed") + "\uFF08\u540E\u53F0\u72B6\u6001\u4EE5\u8F6E\u8BE2\u4E3A\u51C6\uFF09";
  });
  const retry = (index) => act(async () => {
    const job = await api2("draft-jobs/retry", { draftId: active.draftId, sectionIndex: index });
    await refresh(active.draftId);
    return "\u5DF2\u91CD\u8DD1\u7B2C " + (index + 1) + " \u8282\uFF08\u5DF2\u6210\u54C1\u8282\u4FDD\u7559\u4E0D\u52A8\uFF09";
  });
  const resumeNext = () => act(async () => {
    const index = (active.sections || []).findIndex((section) => section.status !== "done");
    if (index < 0) throw new Error("\u6CA1\u6709\u672A\u5B8C\u6210\u7684\u8282");
    const job = await api2("draft-jobs/retry", { draftId: active.draftId, sectionIndex: index });
    await refresh(active.draftId);
    return "\u663E\u5F0F\u7EED\u4F5C\uFF1A\u4ECE\u7B2C " + (index + 1) + " \u8282\u7EE7\u7EED\uFF08\u4E0D\u81EA\u52A8\u91CD\u8DD1\u6574\u4EF6\uFF09";
  });
  const sectionStatusText = { queued: "\u6392\u961F", running: "\u8FDB\u884C\u4E2D", done: "\u5DF2\u6210\u54C1", failed: "\u5931\u8D25", cancelled: "\u5DF2\u53D6\u6D88" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u534F\u8BAE\u8D77\u8349\u4EFB\u52A1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u534F\u8BAE\u8D77\u8349\u4EFB\u52A1\uFF08\u5173\u9875\u540E\u53F0\u7EE7\u7EED\uFF09"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || !docId || !String(sectionsText).trim(), onClick: start }, "\u542F\u52A8\u9010\u8282\u8D77\u8349"),
        h7("button", { type: "button", disabled: busy || !docId, onClick: () => act(async () => {
          await refresh();
          return "\u5DF2\u5237\u65B0\u4EFB\u52A1\u5217\u8868";
        }) }, "\u5237\u65B0")
      )
    ),
    h7("p", { className: "jd-muted" }, "\u6BCF\u884C\u4E00\u8282\uFF08\u8282\u6807\u9898|\u63D0\u793A\u8BCD\uFF09\u3002\u4EFB\u52A1\u4E0E\u9010\u8282\u6210\u54C1\u843D\u6587\u4E66\u5E93\u540C\u5E93\uFF1B\u65AD\u5F00\u8F6E\u8BE2\u4E0D\u4F1A\u91CD\u590D\u542F\u52A8\uFF1BDOCX \u539F\u4EF6\u4E0D\u80FD\u4F5C\u4E3A\u9010\u8282\u76EE\u6807\u3002"),
    h7("textarea", { rows: 3, placeholder: "\u7B2C\u4E00\u8282|\u8D77\u8349\u5F53\u4E8B\u4EBA\u4E0E\u6807\u7684\u6761\u6B3E\u2026\n\u7B2C\u4E8C\u8282|\u8D77\u8349\u4ED8\u6B3E\u4E0E\u8FDD\u7EA6\u6761\u6B3E\u2026", value: sectionsText, onChange: (event) => setSectionsText(event.target.value), style: { width: "100%" } }),
    notice && h7("p", { role: "status" }, notice),
    h7("h3", null, "\u4EFB\u52A1\u5217\u8868 ", h7("span", null, jobs.length)),
    !jobs.length && h7("p", { className: "jd-muted" }, "\u5F53\u524D\u6587\u4E66\u8FD8\u6CA1\u6709\u8D77\u8349\u4EFB\u52A1\u3002"),
    jobs.map((job) => h7("button", {
      key: job.draftId,
      type: "button",
      style: { marginRight: 8, fontWeight: active && active.draftId === job.draftId ? "bold" : "normal" },
      onClick: () => act(async () => {
        await refresh(job.draftId);
        return "";
      })
    }, job.draftId.slice(0, 14) + "\u2026 \xB7 " + (job.progress ? job.progress.label : job.status) + " \xB7 " + job.status)),
    active && h7(
      "div",
      { className: "jd-change" },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, "\u4EFB\u52A1 " + active.draftId),
        h7("span", null, (active.progress ? "\u7B2C " + active.progress.stepIndex + "/" + active.progress.totalSteps + " \u6B65 \xB7 " : "") + active.status + (active.threadId ? " \xB7 thread " + active.threadId.slice(0, 12) + "\u2026" : ""))
      ),
      active.error && h7("p", { className: "jd-error", role: "alert" }, active.error),
      h7(
        "div",
        { className: "jd-actions" },
        ["queued", "running"].includes(active.status) && h7("button", { type: "button", disabled: busy, onClick: cancel }, "\u53D6\u6D88\uFF08\u786E\u8BA4\u540E\u53F0\u505C\u6B62\uFF09"),
        ["failed", "interrupted", "cancelled"].includes(active.status) && h7("button", { type: "button", disabled: busy, onClick: resumeNext }, "\u663E\u5F0F\u7EED\u4F5C\uFF08\u9996\u4E2A\u672A\u5B8C\u6210\u8282\uFF09")
      ),
      (active.sections || []).map((section) => h7(
        "div",
        { key: section.index, className: "jd-actions" },
        h7("span", null, "\u7B2C" + (section.index + 1) + "\u8282 " + section.title + " \xB7 " + (sectionStatusText[section.status] || section.status) + (section.status === "done" ? " \xB7 " + (section.resultChars || 0) + " \u5B57 \xB7 authorities " + (section.authorities || []).length + " \xB7 issues " + (section.issues || []).length + (section.documentRevision ? " \xB7 \u843D\u5E93 r" + section.documentRevision : "") : "") + (section.error ? " \xB7 " + section.error : "")),
        ["failed", "cancelled", "interrupted"].includes(active.status) && section.status !== "done" && h7("button", { type: "button", disabled: busy, onClick: () => retry(section.index) }, "\u91CD\u8BD5\u8BE5\u8282")
      ))
    )
  );
}
function AiSessionResumePanel({ api: api2, current } = {}) {
  const docId = current ? current.id : "";
  const [session, setSession] = useState7(null);
  const [thread, setThread] = useState7(null);
  const [busy, setBusy] = useState7(false);
  const [notice, setNotice] = useState7("");
  useEffect6(() => {
    setSession(null);
    setThread(null);
    setNotice("");
    if (!docId) return;
    api2("doc-ai-session/get?documentId=" + encodeURIComponent(docId)).then((value) => {
      if (value && value.ok) setSession(value);
    }).catch((failure) => setNotice(failure.message || String(failure)));
  }, [docId]);
  const open = async () => {
    setBusy(true);
    try {
      if (session.resumable === false) {
        setNotice("\u51B2\u7A81\u63D0\u793A\uFF1A\u6587\u6863\u57FA\u51C6 r" + session.link.baseRevision + "\uFF0C\u5F53\u524D r" + session.document.revision + "\u2014\u2014\u6587\u6863\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u5148\u6838\u5BF9\u5F53\u524D\u7248\u672C\u518D\u5408\u5E76\uFF0C\u4E0D\u81EA\u52A8\u91CD\u8DD1\u3002");
        return;
      }
      const request = window.jusciteRuntimeRequest || window.dsGui && window.dsGui.runtimeRequest;
      const response = await request("/v1/threads/" + encodeURIComponent(session.link.threadId), "GET", void 0);
      const value = JSON.parse(response.body);
      if (!response.ok) throw new Error(value.message || value.error || "\u7EBF\u7A0B\u8BFB\u53D6\u5931\u8D25");
      setThread(value && Array.isArray(value.turns) ? value : value && value.thread || null);
      setNotice("");
    } catch (failure) {
      setNotice(failure.message || String(failure));
    } finally {
      setBusy(false);
    }
  };
  const aborted = thread && (thread.turns || []).filter((row) => row.status === "aborted");
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "AI \u4F1A\u8BDD\u6062\u590D" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "AI \u4F1A\u8BDD\u6062\u590D"),
      session && session.linked && h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, onClick: open }, "\u56DE\u5230\u4E0A\u6B21\u4F1A\u8BDD")
      )
    ),
    !docId && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u4E00\u4EFD\u6587\u4E66\u3002"),
    docId && !session && h7("p", { className: "jd-muted" }, "\u6B63\u5728\u8BFB\u53D6\u4F1A\u8BDD\u94FE\u63A5\u2026"),
    session && !session.linked && h7("p", { className: "jd-muted" }, "\u8BE5\u6587\u4E66\u8FD8\u6CA1\u6709\u7ED1\u5B9A\u7684 AI \u4F1A\u8BDD\uFF08\u53D1\u8D77\u8D77\u8349\u4EFB\u52A1\u6216\u4FA7\u680F\u5BF9\u8BDD\u540E\u81EA\u52A8\u7ED1\u5B9A\uFF09\u3002"),
    session && session.linked && h7(
      "p",
      { className: "jd-muted" },
      "thread " + session.link.threadId + " \xB7 \u57FA\u51C6 r" + session.link.baseRevision + " \xB7 \u5F53\u524D r" + session.document.revision + (session.resumable === false ? "\uFF08\u57FA\u51C6\u5DF2\u53D8\u66F4\uFF1A\u6062\u590D\u524D\u5148\u6838\u5BF9\u51B2\u7A81\uFF09" : "")
    ),
    notice && h7("p", { role: "status" }, notice),
    thread && h7(
      "div",
      { className: "jd-change" },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, "\u4F1A\u8BDD " + (thread.id || session.link.threadId)),
        h7("span", null, "\u56DE\u5408 " + (thread.turns || []).length + " \xB7 \u57FA\u51C6 r" + session.link.baseRevision)
      ),
      (thread.turns || []).map((row) => h7(
        "p",
        { key: row.id, className: row.status === "aborted" ? "jd-error" : "jd-muted" },
        row.id + " \xB7 " + row.status + (row.status === "aborted" ? "\uFF08\u4E0A\u6B21\u4E2D\u65AD\uFF0C\u53EF\u5728\u6B64\u7EE7\u7EED\uFF09" : "")
      )),
      (!aborted || !aborted.length) && h7("p", { className: "jd-muted" }, "\u8BE5\u4F1A\u8BDD\u6CA1\u6709 aborted \u56DE\u5408\uFF1B\u5DF2\u5B8C\u6210\u7684\u56DE\u5408\u5185\u5BB9\u5728\u540C\u7EBF\u7A0B\u7EE7\u7EED\u53EF\u7528\u3002")
    )
  );
}
function renderLanguageControl({ value = "adapt", onChange, preview = null, disabled = false, busy = false } = {}) {
  const presets = [["zh-Hans", "\u4E2D\u6587"], ["zh-Hant", "\u7E41\u4E2D"], ["en", "\u82F1\u6587"], ["adapt", "\u539F\u6587\uFF08adapt\uFF09"]];
  const isPreset = presets.some(([key]) => key === value);
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8F93\u51FA\u8BED\u8A00" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u8F93\u51FA\u8BED\u8A00\uFF08outputLanguage\uFF09"),
      h7("p", { className: "jd-muted" }, "\u5E38\u7528\u6807\u7B7E\u6216 BCP47 \u9AD8\u7EA7\u8F93\u5165\uFF1B\u89C4\u8303 tag \u7531\u540E\u7AEF Intl \u6821\u9A8C\u5B58\u50A8\uFF0C\u975E\u6CD5/\u7279\u6B8A/\u79C1\u7528 tag \u5177\u540D\u62D2\u7EDD\u4E0D\u5192\u82F1\u6587\u515C\u5E95\uFF1B\u6A21\u578B\u751F\u6210\u9700\u4EBA\u5DE5\u6838\u5BF9\uFF0C\u539F\u503C\uFF08value_original/\u539F\u6587 refs/IDs\uFF09\u53EF\u56DE\u770B\u4E14\u7EDD\u4E0D\u7FFB\u8BD1\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7(
          "select",
          {
            value: isPreset ? value : "",
            disabled: disabled || busy || typeof onChange !== "function",
            "aria-label": "\u8F93\u51FA\u8BED\u8A00\u5E38\u7528\u9009\u9879",
            onChange: (event) => event.target.value !== "" && onChange(event.target.value)
          },
          presets.map(([key, label]) => h7("option", { key, value: key }, label)),
          !isPreset && h7("option", { value: "" }, "\u9AD8\u7EA7 BCP47 \u6807\u7B7E")
        ),
        h7("input", {
          type: "text",
          value,
          disabled: disabled || busy,
          "aria-label": "\u8F93\u51FA\u8BED\u8A00 BCP47 \u9AD8\u7EA7\u8F93\u5165",
          placeholder: "BCP47 \u6807\u7B7E\uFF08\u5982 zh-Hant\u3001pt-BR\u3001adapt\uFF09",
          onChange: (event) => typeof onChange === "function" && onChange(event.target.value)
        })
      )
    ),
    preview && preview.ok === true && h7("p", { className: "jd-muted", role: "status" }, "\u89C4\u8303 tag\uFF1A" + preview.tag + " \xB7 \u6307\u4EE4\u9884\u89C8\uFF1A" + String(preview.instruction || "").slice(0, 120)),
    preview && preview.ok === false && h7("p", { className: "jd-error", role: "alert" }, "\u5177\u540D\u62D2\u7EDD\uFF1A" + (preview.error || "\u65E0\u6548\u8F93\u51FA\u8BED\u8A00"))
  );
}
function renderElementPanel({ busy = false, types = [], catalog = null, selectedMbid = "", onSelect, result = null, draft = null, notice = "", onLoad, onGenerate, onDownload } = {}) {
  const typeList = Array.isArray(types) && types.length > 0 ? types : catalog && Array.isArray(catalog.types) ? catalog.types : [];
  const selected = typeList.find((item) => (item.mbid || item.id) === selectedMbid) || typeList[0] || {};
  const layoutLabel = selected.actual_layout_label || selected.actualLayoutLabel || (selected.has_dedicated_word_template ? "\u4E13\u7528\u8981\u7D20\u5F0F Word \u6A21\u677F" : selected.id ? "\u901A\u7528\u8981\u7D20\u8868\uFF08\u975E\u5B98\u65B9\u4E13\u7528\u6A21\u677F\uFF09" : selected.layout || "\u8981\u7D20\u5F0F\u539F\u4EF6\uFF08\u6309\u6765\u6E90\u7C7B\u578B\uFF09");
  const sourceLabel = selected.source_kind === "necessary_custom_content" ? "\u81EA\u5B9A\u4E49\u901A\u7528\u5E95\u7A3F\uFF08\u4E0D\u5192\u79F0\u5168\u56FD/\u5730\u65B9\u7EDF\u4E00\u5B98\u8868\uFF09" : selected.layout || selected.source_kind || "\u6765\u6E90\u5F85\u6838";
  const missing = result && Array.isArray(result.missing_required) ? result.missing_required : [];
  const canGenerate = result && result.can_generate === true && missing.length === 0;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8981\u7D20\u6A21\u677F" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u8981\u7D20\u6A21\u677F\uFF0862 \u7C7B\u8981\u7D20\u5F0F\u76EE\u5F55\uFF09"),
      h7("p", { className: "jd-muted" }, "\u6309 62 \u7C7B\u8981\u7D20\u76EE\u5F55\u9009\u6848\u7531\uFF0C\u4ECE\u6750\u6599\u62BD\u53D6\u8981\u7D20\u9010\u9879\u590D\u6838\u540E\u7528\u8981\u7D20\u6A21\u677F\u51FA\u7A3F\uFF1B\u7F3A\u5FC5\u586B\u53EF\u5B58\u8349\u7A3F\u5E76\u6807\u7F3A\u9879\uFF0C\u5B8C\u6574\u51FA\u7A3F\u524D API \u4E0E\u6309\u94AE\u5747\u62D2\u7EDD\uFF1B\u539F\u4EF6\u53EA\u8BFB\uFF0CWord \u7248\u5F0F\u8D70\u73B0\u6A21\u677F\u5E93/docxtpl worker\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        h7(
          "select",
          {
            value: selectedMbid || (selected.mbid || selected.id || ""),
            disabled: busy,
            "aria-label": "\u8981\u7D20\u6587\u4E66\u7C7B\u578B",
            onChange: (event) => typeof onSelect === "function" && onSelect(event.target.value)
          },
          typeList.map((item) => h7(
            "option",
            { key: item.mbid || item.id, value: item.mbid || item.id },
            (item.name || "") + " \xB7 " + (item.mbid || item.id) + (item.quality_level === "refined" ? " \xB7 \u7CBE\u6821" : "")
          ))
        ),
        typeof onLoad === "function" && h7("button", { type: "button", disabled: busy, onClick: () => onLoad(selectedMbid || (selected.mbid || selected.id || "")) }, "\u8BFB\u53D6\u6A21\u677F\u8981\u7D20"),
        typeof onDownload === "function" && h7("button", { type: "button", disabled: busy || !selectedMbid, onClick: () => onDownload(selectedMbid || selected.id) }, "\u91CD\u4E0B")
      )
    ),
    h7("p", { className: "jd-muted" }, "\u6765\u6E90\uFF1A" + sourceLabel + " \xB7 \u5B9E\u9645\u7248\u5F0F\uFF1A" + layoutLabel + (selected.schema_derived ? " \xB7 \u5B57\u6BB5 schema \u7531\u539F\u4EF6\u8981\u7D20\u63A8\u5BFC\uFF08\u975E\u9884\u5236\u4E13\u7528 schema\uFF09" : "") + (selected.has_official_template === false ? " \xB7 \u672A\u5192\u79F0\u5B98\u65B9\u4E13\u7528\u6A21\u677F" : "")),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    result && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u62BD\u53D6\u8349\u7A3F\uFF1A" + (result.title || result.document_type || selected.name || "") + " \xB7 \u6A21\u677F " + (result.template_id || "") + "@" + (result.template_version || "") + (result.can_save_draft ? " \xB7 \u53EF\u5B58\u8349\u7A3F" : "") + " \xB7 \u5F85\u590D\u6838\u5B57\u6BB5 " + (result.fields || []).filter((field3) => field3.needs_review).length),
      missing.length > 0 ? h7("p", { className: "jd-error", role: "alert" }, "\u7F3A\u5FC5\u586B\u9879\uFF08" + missing.length + "\uFF09\uFF1A" + missing.join("\u3001") + "\uFF1B\u8349\u7A3F\u53EF\u5B58\uFF0C\u5B8C\u6574\u51FA\u7A3F\u88AB\u62D2\uFF1B\u4E0D\u4EE5\u7A7A\u5B57\u7B26\u4E32\u5047\u9F50\u3002") : h7("p", { className: "jd-muted" }, "\u5FC5\u586B\u8981\u7D20\u9F50\u5168\uFF0C\u53EF\u5B8C\u6574\u51FA\u7A3F\u3002"),
      (result.fields || []).map((field3) => h7(
        "article",
        { className: "jd-change", key: field3.key },
        h7(
          "div",
          { className: "jd-change-meta" },
          h7("strong", null, field3.label || field3.key),
          h7("span", null, field3.required ? "\u5FC5\u586B" : "\u9009\u586B")
        ),
        h7("p", null, field3.value || "\uFF08\u7F3A\u9879\uFF0C\u5F85\u6838\uFF09"),
        h7("p", { className: "jd-muted" }, "\u539F\u6587\u4F9D\u636E\uFF1A" + (field3.evidence || "\u65E0") + " \xB7 \u8BC1\u636E\u72B6\u6001 " + (field3.evidence_status || "missing") + " \xB7 confidence " + field3.confidence + "\uFF08\u6A21\u578B\u81EA\u8BC4\u5206\uFF0C\u975E\u8BC1\u636E\u6B63\u786E\u7387\uFF09" + (field3.needs_review ? " \xB7 \u5F85\u6838" : ""))
      ))
    ),
    h7(
      "div",
      { className: "jd-actions" },
      typeof onGenerate === "function" && h7("button", { type: "button", disabled: busy || !canGenerate, title: missing.length ? "\u7F3A\u5FC5\u586B\u5B57\u6BB5\uFF0C\u5B8C\u6574\u51FA\u7A3F\u88AB\u62D2" : "", onClick: () => onGenerate(selectedMbid || selected.id) }, "\u5B8C\u6574\u51FA\u7A3F"),
      draft && h7("p", { className: "jd-muted" }, "\u8349\u7A3F\uFF1A" + (draft.id || draft.draftId || "") + " \xB7 " + (draft.status || "draft"))
    )
  );
}
function renderStagingPanel({ busy = false, staging = null, fields = [], missing = [], confirmations = {}, notice = "", onStage, onFieldChange, onConfirm, onCancel } = {}) {
  const fieldList = Array.isArray(fields) && fields.length > 0 ? fields : staging && Array.isArray(staging.fields) ? staging.fields : [];
  const missingList = Array.isArray(missing) && missing.length > 0 ? missing : staging && Array.isArray(staging.missing) ? staging.missing : [];
  const confirmedCount = fieldList.filter((field3) => confirmations[field3.key] && String(confirmations[field3.key].value ?? field3.value ?? "").trim() !== "").length;
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8981\u7D20\u9884\u586B" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u8981\u7D20\u9884\u586B\uFF08AI \u5019\u9009 \u2192 \u5F8B\u5E08\u9010\u5B57\u6BB5\u786E\u8BA4\uFF09"),
      h7("p", { className: "jd-muted" }, "\u6A21\u677F\u5B57\u6BB5 + \u6848\u4EF6\u7ACB\u573A/\u5DF2\u9009\u6750\u6599\u6458\u8981\u6295\u5F71\u751F\u6210\u5B57\u6BB5\u5019\u9009\uFF08\u5E26\u6765\u6E90 ID/\u7248\u672C/\u9875/\u539F\u6587\uFF09\uFF1B\u5F8B\u5E08\u9010\u5B57\u6BB5\u786E\u8BA4\u540E\u624D\u5199\u5165\u751F\u6210\u8BF7\u6C42\uFF1B\u672A\u786E\u8BA4\u5B57\u6BB5\u4FDD\u6301 missing\uFF0C\u672A\u786E\u8BA4\u4E0D\u5199\u6B63\u5F0F\u6587\u4E66\u3002"),
      h7(
        "div",
        { className: "jd-actions" },
        typeof onStage === "function" && h7("button", { type: "button", disabled: busy, onClick: onStage }, "\u751F\u6210\u5019\u9009"),
        typeof onConfirm === "function" && h7("button", { type: "button", disabled: busy || !staging || confirmedCount === 0, onClick: () => onConfirm(confirmations) }, "\u786E\u8BA4\u5DF2\u9009\u5B57\u6BB5\uFF08" + confirmedCount + "/" + fieldList.length + "\uFF09"),
        typeof onCancel === "function" && staging && h7("button", { type: "button", disabled: busy, onClick: onCancel }, "\u53D6\u6D88\u6682\u5B58")
      )
    ),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    staging && h7("p", { className: "jd-muted" }, "\u6682\u5B58 " + (staging.id || staging.stagingId || "") + " \xB7 \u72B6\u6001 " + (staging.status || "staged") + " \xB7 \u5019\u9009 " + fieldList.filter((field3) => field3.status === "candidate" || field3.value).length + " \xB7 missing " + missingList.length),
    missingList.length > 0 && h7("p", { className: "jd-error", role: "alert" }, "\u7F3A\u9879\uFF08missing\uFF09\uFF1A" + missingList.map((item) => item.label || item.key || item).join("\u3001") + "\uFF1B\u672A\u786E\u8BA4\u5B57\u6BB5\u4E0D\u4F1A\u5199\u5165\u6B63\u5F0F\u6587\u4E66\u3002"),
    fieldList.map((field3) => {
      const confirm2 = confirmations[field3.key] || {};
      const value = confirm2.value !== void 0 ? confirm2.value : field3.value || "";
      return h7(
        "article",
        { className: "jd-change", key: field3.key },
        h7(
          "div",
          { className: "jd-change-meta" },
          h7("strong", null, field3.label || field3.key),
          h7("span", null, (field3.status || (field3.value ? "candidate" : "missing")) + (field3.required ? " \xB7 \u5FC5\u586B" : "") + (confirm2.confirmed ? " \xB7 \u5DF2\u786E\u8BA4" : " \xB7 \u672A\u786E\u8BA4"))
        ),
        h7("p", { className: "jd-muted" }, field3.source ? "\u6765\u6E90\uFF1A" + (field3.source.id || "\u65E0 ID") + " \xB7 r" + (field3.source.revision ?? "?") + (field3.source.page !== null && field3.source.page !== void 0 ? " \xB7 \u7B2C " + field3.source.page + " \u9875" : "") + (field3.source.quote ? " \xB7 \u539F\u6587\u300C" + String(field3.source.quote).slice(0, 60) + "\u300D" : "") : "\u65E0\u6765\u6E90\uFF08\u7F3A\u9879\uFF0C\u4E0D\u731C\u6D4B\u59D3\u540D/\u91D1\u989D/\u65E5\u671F\uFF09"),
        h7(
          "div",
          { className: "jd-actions" },
          h7("input", {
            type: "text",
            value,
            disabled: busy,
            "aria-label": (field3.label || field3.key) + " \u5B57\u6BB5\u503C",
            placeholder: field3.label || field3.key,
            onChange: (event) => typeof onFieldChange === "function" && onFieldChange(field3.key, { value: event.target.value, confirmed: true })
          }),
          h7(
            "label",
            null,
            h7("input", {
              type: "checkbox",
              checked: !!confirm2.confirmed,
              disabled: busy || String(value).trim() === "",
              onChange: (event) => typeof onFieldChange === "function" && onFieldChange(field3.key, { value, confirmed: event.target.checked })
            }),
            " \u786E\u8BA4\u6B64\u5B57\u6BB5"
          ),
          confirm2.confirmed && String(value).trim() === "" && h7("span", { className: "jd-error" }, "\u7A7A\u5B57\u7B26\u4E32\u4E0D\u7B97\u8865\u9F50")
        )
      );
    })
  );
}
function renderLitigationPanel({ busy = false, docType = "complaint", goal = "", materials = [], selectedFids = [], confirmedParties = [], draft = null, citations = [], rejectedCitations = [], missing = [], retrieval = null, changes = [], notice = "", onDocTypeChange, onGoalChange, onToggleMaterial, onSelect, onGenerate, onRefine, onCancel, onCitationBack } = {}) {
  const materialRow = (material) => {
    const picked = selectedFids.includes(material.fid);
    return h7(
      "label",
      { className: "jd-cr-row", key: material.fid + ":" + material.revision },
      h7("input", {
        type: "checkbox",
        checked: picked,
        disabled: busy,
        onChange: () => typeof onToggleMaterial === "function" && onToggleMaterial(material)
      }),
      h7("span", null, (material.side === "opposing" ? "\u5BF9\u65B9" : "\u6211\u65B9") + " \xB7 " + material.name + " \xB7 FID " + material.fid + " @ r" + material.revision + (material.page ? " \xB7 \u7B2C" + material.page + "\u9875" : ""))
    );
  };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u8BC9\u8BBC\u6587\u4E66\u751F\u6210" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u8BC9\u8BBC\u6587\u4E66\u751F\u6210\uFF08\u8D77\u8BC9/\u7B54\u8FA9\uFF09"),
      h7("p", { className: "jd-muted" }, "\u9009\u62E9\u6587\u4E66\u7C7B\u578B\u3001\u8BC9\u8BBC\u76EE\u6807\u4E0E\u53CC\u65B9\u6750\u6599\u540E\u751F\u6210\u8349\u7A3F\uFF1B\u9010\u5904\u5F15\u7528\u56DE\u67E5\u8BC1\u636E\uFF08\u540C\u540D\u4E0D\u540C FID \u5404\u81EA\u5B9A\u4F4D\uFF0C\u8DE8\u6848\u6750\u6599\u4E0D\u80FD\u5E26\u5165\uFF09\uFF1B\u8BC1\u660E\u76EE\u7684\u4E0D\u5192\u6210\u8BC1\u636E\u5185\u5BB9\uFF1B\u7F3A\u4E8B\u5B9E\u6807\u7F3A\u4E0D\u7F16\u8BC9\u8BF7\u3002")
    ),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7(
        "label",
        null,
        "\u6587\u4E66\u7C7B\u578B ",
        h7(
          "select",
          { value: docType, disabled: busy, onChange: (event) => typeof onDocTypeChange === "function" && onDocTypeChange(event.target.value) },
          h7("option", { value: "complaint" }, "\u6C11\u4E8B\u8D77\u8BC9\u72B6"),
          h7("option", { value: "answer" }, "\u6C11\u4E8B\u7B54\u8FA9\u72B6")
        )
      ),
      h7(
        "label",
        null,
        "\u8BC9\u8BBC\u76EE\u6807 ",
        h7("input", {
          type: "text",
          value: goal,
          disabled: busy,
          placeholder: "\u5982\uFF1A\u8FFD\u8BA8\u672C\u91D1\u4E0E\u903E\u671F\u5229\u606F\uFF08\u5F85\u6838\u5B9E\u5904\u6807\u7F3A\uFF09",
          onChange: (event) => typeof onGoalChange === "function" && onGoalChange(event.target.value)
        })
      )
    ),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7("strong", null, "\u6211\u65B9\u5F53\u4E8B\u4EBA\uFF1A"),
      confirmedParties.length ? h7("span", null, confirmedParties.map((row) => row.name + (row.role ? "\uFF08" + row.role + "\uFF09" : "\uFF08\u89D2\u8272\u5F85\u6838\uFF09")).join("\u3001")) : h7("span", { className: "jd-error" }, "\u8BF7\u660E\u786E\u6211\u65B9\u5F53\u4E8B\u4EBA\u2014\u2014\u4E0D\u4ECE\u9644\u4EF6\u731C\u53D7\u6258\u65B9")
    ),
    h7(
      "div",
      { className: "jd-actions" },
      h7("p", { className: "jd-muted" }, "\u53CC\u65B9\u6750\u6599\uFF08\u6309 FID/revision \u51BB\u7ED3\u9009\u4E2D\u8303\u56F4\uFF09\uFF1A")
    ),
    materials.map(materialRow),
    h7(
      "div",
      { className: "jd-actions" },
      typeof onSelect === "function" && h7("button", { type: "button", disabled: busy || !selectedFids.length, onClick: onSelect }, "\u4FDD\u5B58\u9009\u62E9\uFF08" + selectedFids.length + " \u4EF6\u6750\u6599\uFF09"),
      typeof onGenerate === "function" && h7("button", { type: "button", disabled: busy || !selectedFids.length, onClick: onGenerate }, busy ? "\u751F\u6210\u4E2D\u2026" : "\u751F\u6210\u8349\u7A3F"),
      typeof onCancel === "function" && busy && h7("button", { type: "button", onClick: onCancel }, "\u53D6\u6D88\u751F\u6210")
    ),
    draft && h7(
      "div",
      { className: "jd-actions" },
      typeof onRefine === "function" && h7("button", { type: "button", disabled: busy, onClick: onRefine }, "\u6309\u6307\u4EE4\u7CBE\u70BC"),
      h7("p", { className: "jd-muted" }, "\u8349\u7A3F " + (draft.draftId || "") + " \xB7 \u8F6E\u6B21 " + (draft.round ?? 0) + " \xB7 \u72B6\u6001 " + (draft.status || ""))
    ),
    retrieval && h7("p", { className: "jd-muted" }, "\u68C0\u7D22\u9762\uFF1A" + (retrieval.mode || "fts") + (retrieval.warning ? "\uFF08" + retrieval.warning + "\uFF09" : "\uFF08FTS \u5173\u952E\u8BCD\u68C0\u7D22\uFF1B\u8BED\u4E49\u7D22\u5F15\u672A\u5C31\u7EEA\u65F6\u5982\u5B9E\u663E\u793A\uFF0C\u4E0D\u4F2A\u79F0\u8BED\u4E49\uFF09")),
    missing.length > 0 && h7("p", { className: "jd-error", role: "alert" }, "\u7F3A\u4E8B\u5B9E\uFF08\u5F85\u6838\uFF0C\u4E0D\u7F16\u6848\u60C5/\u8BC9\u8BF7\uFF09\uFF1A" + missing.join("\u3001")),
    rejectedCitations.length > 0 && h7(
      "p",
      { className: "jd-error", role: "alert" },
      "\u62D2\u91C7\u7EB3\u5F15\u7528\uFF08\u4E0D\u5728\u9009\u4E2D\u8303\u56F4\uFF09\uFF1A" + rejectedCitations.map((row) => row.evidence_item_id).join("\u3001")
    ),
    citations.map((row, index) => h7(
      "article",
      { className: "jd-change", key: (row.evidence_item_id || "c") + ":" + index },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, "\u5F15\u7528 [\u8BC1\u636E#" + (row.evidence_item_id || "") + "]"),
        h7("span", null, (row.pages && row.pages.length ? "\u7B2C " + row.pages.join("/") + " \u9875" : "\u9875\u7801\u5F85\u6838") + " \xB7 " + (row.verified === true ? "\u56DE\u8BFB\u547D\u4E2D" : row.verified === false ? "\u56DE\u8BFB\u672A\u547D\u4E2D\uFF08\u62D2\u91C7\uFF09" : "\u672A\u56DE\u8BFB"))
      ),
      h7("p", null, "\u539F\u6587\u300C" + String(row.quote || "").slice(0, 80) + "\u300D"),
      h7("p", { className: "jd-muted" }, "\u8BC1\u660E\u76EE\u7684\uFF08\u5F8B\u5E08\u4E3B\u5F20\uFF09\uFF1A" + String(row.purpose || "\u672A\u586B") + " \xB7 \u7528\u4E8E\uFF1A" + String(row.used_in || "")),
      h7(
        "div",
        { className: "jd-actions" },
        typeof onCitationBack === "function" && h7("button", { type: "button", disabled: busy || !row.blockId, onClick: () => onCitationBack(row) }, "\u56DE\u8BFB\u4E0A\u4E0B\u6587")
      )
    )),
    changes.length > 0 && h7("p", { className: "jd-muted" }, "\u539F\u4EF6\u5B9E\u65F6\u53D8\u66F4\uFF1A" + changes.map((row) => (row.label || row.blockId || "") + (row.decision ? "\uFF08" + row.decision + "\uFF09" : "\uFF08\u5F85\u63A5\u53D7/\u62D2\u7EDD\uFF09")).join("\uFF1B"))
  );
}
function renderSpecializedPanel({ busy = false, kind = "authorization", mode = "single", matters = "", preserveAmount = "", clueText = "", clients = [], result = null, notice = "", onKindChange, onModeChange, onMattersChange, onPreserveAmountChange, onClueTextChange, onBuild } = {}) {
  const kindLabels = { authorization: "\u6388\u6743\u59D4\u6258\u6750\u6599", preservation: "\u8D22\u4EA7\u4FDD\u5168\u6750\u6599", supplementary: "\u8865\u5145\u534F\u8BAE" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u4E13\u7528\u6750\u6599\u6210\u5305" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u4E13\u7528\u6750\u6599\u4E00\u952E\u6210\u5305"),
      h7("p", { className: "jd-muted" }, "\u6388\u6743/\u4FDD\u5168/\u8865\u5145\u534F\u8BAE\u4E09\u7C7B\uFF1B\u5F8B\u5E08\u786E\u8BA4\u4EE3\u7406\u6743\u9650\u3001\u5F53\u4E8B\u4EBA\u3001\u8D22\u4EA7\u7EBF\u7D22\u4E0E\u8BF7\u6C42\u540E\u8C03\u7528\uFF1B\u7F3A\u9879\u6807 partial \u4E0D\u6574\u5957\u5047\u6210\u529F\uFF1B\u6388\u6743\u6743\u9650\u7A7A\u767D\u963B\u6B62\u5916\u53D1\uFF1B\u4E0D\u81EA\u52A8\u51B3\u5B9A\u51BB\u7ED3\u989D\u6216\u9001\u8FBE\uFF1B\u4E0D\u4EE3\u7B7E\u7AE0\u3002")
    ),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    h7(
      "div",
      { className: "jd-cr-row" },
      h7(
        "label",
        null,
        "\u6750\u6599\u7C7B\u578B ",
        h7(
          "select",
          { value: kind, disabled: busy, onChange: (event) => typeof onKindChange === "function" && onKindChange(event.target.value) },
          Object.entries(kindLabels).map(([value, label]) => h7("option", { value, key: value }, label))
        ),
        kind === "authorization" && h7(
          "span",
          null,
          " \xB7 \u6388\u6743\u9009\u62E9 ",
          h7(
            "select",
            { value: mode, disabled: busy, onChange: (event) => typeof onModeChange === "function" && onModeChange(event.target.value) },
            h7("option", { value: "single" }, "\u5355\u4EFD\uFF08\u9010\u59D4\u6258\u4EBA\uFF09"),
            h7("option", { value: "combined" }, "\u8054\u5408\uFF08\u591A\u59D4\u6258\u4EBA\u5408\u5E76\u4E00\u4EFD\uFF09")
          )
        )
      )
    ),
    kind === "authorization" && h7(
      "div",
      { className: "jd-cr-row" },
      h7(
        "label",
        null,
        "\u6388\u6743\u6743\u9650\uFF08\u4EE3\u7406\u4E8B\u9879\uFF0C\u7A7A\u767D\u4E0D\u5916\u53D1\uFF09 ",
        h7("input", {
          type: "text",
          value: matters,
          disabled: busy,
          placeholder: "\u5982\uFF1A\u4E00\u822C\u6388\u6743/\u7279\u522B\u6388\u6743\uFF08\u5217\u660E\u6743\u9650\uFF09",
          onChange: (event) => typeof onMattersChange === "function" && onMattersChange(event.target.value)
        })
      )
    ),
    kind === "preservation" && h7(
      "div",
      { className: "jd-cr-row" },
      h7(
        "label",
        null,
        "\u4FDD\u5168\u91D1\u989D\uFF08\u5F8B\u5E08\u786E\u8BA4\uFF0C\u4E0D\u81EA\u52A8\u51B3\u5B9A\u51BB\u7ED3\u989D\uFF09 ",
        h7("input", {
          type: "text",
          value: preserveAmount,
          disabled: busy,
          placeholder: "\u5982\uFF1A\u4EBA\u6C11\u5E01 100,000 \u5143\u53CA\u5229\u606F",
          onChange: (event) => typeof onPreserveAmountChange === "function" && onPreserveAmountChange(event.target.value)
        })
      ),
      h7(
        "label",
        null,
        "\u8D22\u4EA7\u7EBF\u7D22\uFF08\u9010\u88AB\u7533\u8BF7\u4EBA\uFF09 ",
        h7("input", {
          type: "text",
          value: clueText,
          disabled: busy,
          placeholder: "\u5982\uFF1A\u5F20\u4E09\uFF1A\u540D\u4E0B\u623F\u4EA7\u4E00\u5904\uFF08\u6CAA\u4E0D\u52A8\u4EA7\u8BC1\u53F7\u2026\uFF09",
          onChange: (event) => typeof onClueTextChange === "function" && onClueTextChange(event.target.value)
        })
      )
    ),
    clients.length > 0 && h7("p", { className: "jd-muted" }, "\u5F53\u4E8B\u4EBA\uFF1A" + clients.map((row) => row.name + (row.type === "legal" ? "\uFF08\u6CD5\u4EBA\uFF09" : "\uFF08\u81EA\u7136\u4EBA\uFF09")).join("\u3001")),
    h7(
      "div",
      { className: "jd-actions" },
      typeof onBuild === "function" && h7("button", { type: "button", disabled: busy, onClick: onBuild }, busy ? "\u6210\u5305\u4E2D\u2026" : "\u751F\u6210\u4E13\u7528\u6750\u6599\u5305")
    ),
    result && h7(
      "div",
      null,
      h7(
        "p",
        { className: result.status === "complete" ? "jd-muted" : "jd-error", role: "status" },
        "\u5305 " + (result.packageId || "") + " \xB7 \u7C7B\u578B " + (result.kind || "") + " \xB7 \u72B6\u6001 " + (result.status || "") + (result.externalSendBlocked ? " \xB7 \u6388\u6743\u6743\u9650\u7A7A\u767D\uFF0C\u5DF2\u963B\u6B62\u5916\u53D1" : "")
      ),
      result.missing && result.missing.length > 0 && h7(
        "p",
        { className: "jd-error", role: "alert" },
        "\u7F3A\u4EF6\u6E05\u5355\uFF08\u9010\u4EBA\u5217\u660E\uFF0C\u540C\u540D\u4E0D\u8986\u76D6\uFF09\uFF1A" + result.missing.join("\uFF1B")
      ),
      (result.files || []).map((row) => h7(
        "div",
        { className: "jd-cr-row", key: row.filename },
        h7("span", null, (row.label || "") + " \xB7 " + (row.filename || "") + (row.documentId ? " \xB7 doc " + row.documentId + " @ r" + row.revision : "") + (row.status === "failed" ? " \xB7 \u5931\u8D25\uFF1A" + (row.error || "") : ""))
      ))
    )
  );
}
async function apiButler(path, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)("/v1/dsh/plugin-api/api/juscite-butler/" + path, body === void 0 ? "GET" : "POST", body === void 0 ? void 0 : JSON.stringify(body));
  const value = JSON.parse(response.body);
  if (!response.ok || value.ok === false) throw new Error(value.message || value.error || "\u5F85\u529E\u64CD\u4F5C\u672A\u5B8C\u6210");
  return value;
}
function renderStanceConfirmPanel({ busy, hasCurrent, current, stance, onStanceChange, onStanceConfirm } = {}) {
  const locked = stance && stance.locked === true;
  const fields = [["partyId", "\u7ACB\u573A\u5F53\u4E8B\u4EBA"], ["role", "\u89D2\u8272"], ["purpose", "\u5BA1\u67E5\u76EE\u7684"], ["type", "\u5408\u540C\u7C7B\u578B"], ["riskScale", "\u98CE\u9669\u5C3A\u5EA6"]];
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u9996\u8F6E\u7ACB\u573A\u786E\u8BA4", "data-stance-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u9996\u8F6E\u7ACB\u573A\u786E\u8BA4"),
      h7("p", { className: "jd-muted" }, "\u4E94\u9879\u4E00\u6B21\u95EE\u5168\u5E76\u9501 revision\uFF1B\u5DF2\u6709\u7ACB\u573A\u76F4\u63A5\u91C7\u7528\uFF0C\u518D\u5BA1\u540C\u7248\u4E0D\u518D\u8FFD\u95EE\uFF1B\u89D2\u8272\u4E0E\u5B9E\u9645\u5F53\u4E8B\u4EBA\u5206\u5F00\uFF0C\u7A7A/\u591A\u5019\u9009\u4FDD\u6301\u5F85\u786E\u8BA4\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u786E\u8BA4\u7ACB\u573A\u3002"),
    hasCurrent && locked && h7(
      "div",
      { "data-stance-locked": "1" },
      h7("p", { className: "jd-muted", role: "status" }, "\u5DF2\u6709\u7ACB\u573A\uFF08\u4E0D\u518D\u8FFD\u95EE\uFF09\uFF1A" + fields.map(([key, label]) => label + "=" + (stance[key] || "\uFF08\u5F85\u786E\u8BA4\uFF09")).join(" \xB7 ") + " \xB7 \u5DF2\u9501 r" + stance.revision)
    ),
    hasCurrent && h7(
      "div",
      null,
      h7("p", { className: "jd-muted" }, "\u5C06\u9501\u5B9A\uFF1A" + (current.title || "") + " @ r" + current.revision),
      h7("div", { className: "jd-actions" }, fields.map(([key, label]) => h7(
        "label",
        { key },
        label + " ",
        key === "riskScale" ? h7(
          "select",
          {
            value: stance && stance[key] || "\u5747\u8861",
            disabled: busy,
            "aria-label": label,
            onChange: (event) => onStanceChange(current.id, { [key]: event.target.value })
          },
          ["\u4E25\u683C", "\u5747\u8861", "\u5FEB\u901F"].map((value) => h7("option", { value, key: value }, value))
        ) : h7("input", {
          value: stance && stance[key] || "",
          disabled: busy,
          placeholder: "\u5F85\u786E\u8BA4\uFF08\u4E0D\u4EE3\u9009\uFF09",
          "aria-label": label,
          style: { width: 140 },
          onChange: (event) => onStanceChange(current.id, { [key]: event.target.value })
        })
      ))),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, "data-stance-confirm": "1", onClick: () => onStanceConfirm(current.id) }, "\u786E\u8BA4\u7ACB\u573A\uFF08\u9501\u672C\u7248\uFF09")
      )
    )
  );
}
function renderDeliverySetPanel({ busy, hasCurrent, current, delivery, selectedCount, onExport, onRedux, redux } = {}) {
  const cards = [["redline", "\u7EA2\u7EBF"], ["clean", "\u6E05\u6D01"], ["memo", "\u610F\u89C1\u4E66"]];
  const failures = (delivery?.items ?? []).filter((row) => row.status === "rejected" || row.status === "not-found");
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u4EA4\u4ED8\u4E09\u5361", "data-delivery-set-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u4EA4\u4ED8\u4E09\u5361\uFF08\u7EA2\u7EBF/\u6E05\u6D01/\u610F\u89C1\u4E66\uFF09"),
      h7("p", { className: "jd-muted" }, "\u4E09\u5957\u4EA7\u7269\u51FA\u81EA\u540C\u4E00 sourceRevision \u4E0E\u540C\u4E00\u9009\u5B9A\u6539\u52A8\u96C6\uFF1B\u65E2\u6709\u4ED6\u4EBA\u672A\u51B3\u4FEE\u8BA2\u4E0D\u88AB\u9690\u5F0F\u63A5\u53D7\uFF08\u53EA\u5BFC\u5DF2\u9009\u5B9A\u6761\u76EE\uFF09\uFF1B\u4E00\u4FEE\u6539\u5931\u8D25\u4E09\u5361\u540C\u5217\u8BE5\u5931\u8D25\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u5BFC\u51FA\u6210\u5957\u4EA4\u4ED8\u3002"),
    hasCurrent && h7(
      "div",
      null,
      h7("p", { className: "jd-muted", "data-delivery-basis": "1" }, "\u540C\u6E90\uFF1A" + (current.title || "") + " @ r" + current.revision + " \xB7 \u9009\u5B9A\u6539\u52A8 " + (delivery?.items?.length ?? selectedCount) + " \u6761" + (delivery ? " \xB7 job " + (delivery.id || "") : "")),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, "data-delivery-export": "1", onClick: onExport }, busy ? "\u5BFC\u51FA\u4E2D\u2026" : "\u5BFC\u51FA\u4E09\u5957\u4EA7\u7269"),
        h7("button", { type: "button", disabled: busy, "data-redux-run": "1", onClick: onRedux }, "\u8FD0\u884C\u7EA2\u7EBF\u5F52\u7EA6\uFF08deal-redux\uFF09")
      ),
      delivery && h7("div", { className: "jd-actions" }, cards.map(([key, label]) => {
        const file = (delivery.files ?? []).find((row) => row.kind === key);
        return h7(
          "article",
          { key, className: "jd-change", "data-delivery-card": key, style: { minWidth: 180 } },
          h7("strong", null, label),
          h7("p", { className: "jd-muted" }, file ? file.filename + " \xB7 " + file.size + "B" : (delivery.sets ?? []).includes(key) ? "\u672A\u4EA7\u51FA\uFF08\u89C1\u5931\u8D25\u5217\uFF09" : "\u672A\u9009"),
          failures.length > 0 && h7(
            "p",
            { className: "jd-error", role: "alert", "data-delivery-failed": "1" },
            "\u5931\u8D25\u540C\u5217\uFF1A" + failures.map((row) => row.reason || row.detail || row.id).join("\uFF1B")
          )
        );
      })),
      redux && h7(
        "div",
        { "data-redux-table": "1" },
        h7("h3", null, "\u4E00\u9875\u8C08\u5224\u7ACB\u573A\u8868\uFF08deal-redux\uFF09"),
        h7(
          "p",
          { className: redux.table?.complete ? "jd-muted" : "jd-error", role: "status", "data-redux-arithmetic": "1" },
          redux.table.arithmetic + (redux.table.complete ? "\uFF08\u5168\u91CF\uFF09" : "\uFF08unaccounted\u22600 \u4E0D\u53D1\u5168\u91CF\u9875\uFF09")
        ),
        h7(
          "table",
          { style: { fontSize: 12, borderCollapse: "collapse", width: "100%" } },
          h7("thead", null, h7(
            "tr",
            null,
            ["position", "\u6539\u52A8", "\u6761\u6B3E", "\u6570", "\u82E5\u63A5\u53D7"].map((label) => h7("th", { key: label, style: { textAlign: "left", borderBottom: "1px solid var(--ds-border)" } }, label)),
            h7("th", { style: { textAlign: "left", borderBottom: "1px solid var(--ds-border)" } }, "response")
          )),
          h7("tbody", null, (redux.table.rows ?? []).map((row) => h7(
            "tr",
            { key: row.position },
            h7("td", null, row.position + " " + row.title),
            h7("td", null, row.whatChanges.slice(0, 80)),
            h7("td", null, (row.clauseRefs ?? []).join("\u3001")),
            h7("td", null, String(row.editCount)),
            h7("td", null, row.effectIfAccepted),
            h7("td", { "data-redux-response": "1" }, row.response)
          )))
        ),
        h7("p", { className: "jd-muted" }, "\u5C3E\u6CE8\uFF1A" + redux.table.tail.cosmeticAndMechanical + " \xB7 \u6279\u6CE8\u672A\u590D\u73B0 " + redux.table.tail.commentsNotReproduced + " \u6761 \xB7 " + redux.table.tail.authorsAndDateRange)
      )
    )
  );
}
function renderMemoView({ busy, hasCurrent, current, memo, onJump } = {}) {
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u5BA1\u67E5\u610F\u89C1\u4E66", "data-memo-view": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u5BA1\u67E5\u610F\u89C1\u4E66\uFF08MemoView\uFF09"),
      h7("p", { className: "jd-muted" }, "\u957F\u7406\u7531\u5B8C\u6574\u5C55\u793A\uFF1B\u951A\u70B9\u8DF3\u56DE\u6B63\u6587\uFF1B\u65E0\u951A flag \u5E8F\u53F7\u4E0D\u53EF\u70B9\uFF1B\u6E90\u7248\u672C\u6539\u52A8\u540E\u65E7 memo \u6807\u6765\u6E90\u7248\u3002")
    ),
    !memo && h7("p", { className: "jd-muted" }, "\u5C1A\u672A\u751F\u6210\u610F\u89C1\u4E66\u2014\u2014\u5728\u4EA4\u4ED8\u4E09\u5361\u5BFC\u51FA\u6210\u5957\u4EA7\u7269\u540E\u5728\u6B64\u67E5\u770B\u3002"),
    memo && h7(
      "div",
      null,
      hasCurrent && memo.meta?.sourceRevision !== void 0 && Number(memo.meta.sourceRevision) < Number(current?.revision ?? 0) && h7("p", { className: "jd-error", role: "status", "data-memo-stale": "1" }, "\u6765\u6E90\u7248\u63D0\u793A\uFF1A\u672C\u610F\u89C1\u4E66\u51FA\u81EA r" + memo.meta.sourceRevision + "\uFF0C\u5F53\u524D\u6587\u4E66\u5DF2\u5230 r" + current.revision + "\uFF08\u65E7 memo \u6807\u6765\u6E90\u7248\uFF0C\u8DF3\u8F6C\u524D\u8BF7\u6838\u5BF9\u6761\u6B3E\u4ECD\u5728\uFF09"),
      memo.meta?.stale && h7("p", { className: "jd-error", role: "status", "data-memo-stale-meta": "1" }, "\u6765\u6E90\u7248\u63D0\u793A\uFF1A" + memo.meta.stale),
      memo.memoDocx && h7("p", { className: "jd-muted" }, "\u610F\u89C1\u4E66 DOCX \u5DF2\u767B\u8BB0\uFF1Adoc " + memo.memoDocx.documentId + " @ r" + memo.memoDocx.revision),
      (memo.groups ?? []).length === 0 && h7("p", { className: "jd-muted" }, "\u672C\u8F6E\u65E0\u7EA2\u7EBF\u4FEE\u6539\u4E14\u65E0 flags\uFF1A\u610F\u89C1\u4E66\u4E3A\u7A7A\uFF08\u7EAF\u589E\u91CF\uFF09\u3002"),
      (memo.groups ?? []).map((group) => h7(
        "div",
        { key: group.key },
        h7("h3", null, group.title + " (" + group.items.length + ")"),
        group.items.map((item) => h7(
          "div",
          { key: item.footnote, className: "jd-change" },
          h7(
            "div",
            { className: "jd-change-meta" },
            h7("span", null, "[" + item.footnote + "] " + item.clauseName + (item.sectionReference ? "\uFF08" + item.sectionReference + "\uFF09" : "")),
            item.locate?.anchor ? h7("button", { type: "button", "data-memo-anchor": item.locate.anchor, disabled: busy, onClick: () => onJump(item.locate.anchor, item.locate.text) }, "\u8DF3\u56DE\u6B63\u6587") : h7("span", { className: "jd-muted", "data-memo-noanchor": "1" }, "\u65E0\u951A\u5E8F\u53F7\uFF08\u4E0D\u53EF\u70B9\uFF09")
          ),
          h7("p", null, item.takeaway),
          item.reason && item.reason !== item.takeaway && h7("p", { className: "jd-muted", "data-memo-reason": "1" }, "\u7406\u7531\uFF1A" + item.reason),
          item.risk && h7("p", { className: "jd-muted" }, "\u98CE\u9669\uFF1A" + item.risk),
          item.suggestion && h7("p", { className: "jd-muted" }, "\u5EFA\u8BAE\uFF1A" + item.suggestion),
          h7("p", { className: "jd-muted" }, "\u4EBA\u5DE5\u51B3\u5B9A\uFF1A" + (item.decision === "accepted" ? "\u63A5\u53D7" : item.decision === "rejected" ? "\u5426\u51B3" : "\u5F85\u51B3") + (item.verification ? " \xB7 \u6765\u6E90\u6838\u9A8C\uFF1A" + item.verification : ""))
        ))
      )),
      h7(
        "details",
        null,
        h7("summary", null, "\u610F\u89C1\u4E66\u5168\u6587\uFF08Markdown\uFF09"),
        h7("pre", { style: { whiteSpace: "pre-wrap", fontSize: 12 } }, memo.memo ?? "")
      )
    )
  );
}
function renderVerifyReportView({ busy, hasCurrent, report, onRun } = {}) {
  const statusLabel = { pass: "\u901A\u8FC7", fail: "\u672A\u901A\u8FC7", blocked: "\u963B\u65AD", "not-applicable": "\u4E0D\u9002\u7528" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u4EA4\u4ED8\u524D\u6838\u67E5", "data-verify-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u4EA4\u4ED8\u524D\u6838\u67E5\uFF08\u516D\u95F8\uFF09"),
      h7("p", { className: "jd-muted" }, "\u5F15\u7528\u7ED1\u5B9A/\u6570\u5B57\u7ED1\u5B9A/\u6E32\u67D3\u5C31\u7EEA/\u7EA2\u7EBF\u5B9A\u4F4D/\u4FDD\u5BC6\u5916\u53D1/\u5360\u4F4D\u7B26\u6E05\u67E5\uFF1B\u62A5\u544A\u9010\u9879\u5217\u5DF2\u6838\u8303\u56F4\u4E0E\u7F3A\u4EF6\uFF1B\u5339\u914D\u6210\u529F\u4E0D\u81EA\u52A8\u5BA3\u79F0\u6CD5\u5F8B\u6709\u6548\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u8DD1\u6838\u67E5\u3002"),
    hasCurrent && h7(
      "div",
      null,
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, "data-verify-run": "1", onClick: onRun }, busy ? "\u6838\u67E5\u4E2D\u2026" : "\u8FD0\u884C\u516D\u95F8\u6838\u67E5")
      ),
      report && h7(
        "div",
        { "data-verify-report": "1" },
        h7(
          "p",
          { className: report.status === "PASS" ? "jd-muted" : "jd-error", role: "status", "data-verify-status": report.status },
          "\u603B\u72B6\u6001 " + report.status + " \xB7 \u4EA7\u7269 " + (report.deliverable?.documentId ?? "") + " @ r" + (report.deliverable?.revision ?? "") + " \xB7 \u6E90 " + (report.source?.documentId ?? "") + " @ r" + (report.source?.revision ?? "")
        ),
        Object.values(report.gates ?? {}).map((gate) => h7(
          "div",
          { key: gate.id, className: "jd-change", "data-verify-gate": gate.id },
          h7(
            "div",
            { className: "jd-change-meta" },
            h7("strong", null, gate.id),
            h7(
              "span",
              { className: gate.status === "pass" ? "jd-decision-accepted" : gate.status === "fail" || gate.status === "blocked" ? "jd-decision-rejected" : "jd-decision-pending" },
              statusLabel[gate.status] ?? gate.status
            )
          ),
          h7("p", { className: "jd-muted" }, gate.summary),
          (gate.findings ?? []).map((row, index) => h7("p", { key: index, className: "jd-error" }, "- " + (row.detail ?? row.description)))
        ))
      )
    )
  );
}
function renderInsightPanel({ busy, hasCurrent, insights, onGenerate, onConfirmTask } = {}) {
  const items = insights?.items ?? [];
  const levelLabel = { high: "\u9AD8", medium: "\u4E2D", low: "\u4F4E" };
  return h7(
    "section",
    { className: "jd-stage", "aria-label": "\u6587\u6863\u5FEB\u89C8", "data-insight-panel": "1" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u6587\u6863\u5FEB\u89C8\uFF08\u6CE8\u610F\u9879\uFF09"),
      h7("p", { className: "jd-muted" }, "\u5168\u6587\u4E0A\u9650 15000 \u5B57\u7B26\u3001\u6CE8\u610F\u9879 2\u20135 \u6761\uFF0C\u8D85\u9650\u663E\u5F0F\u6807\u622A\u53D6\u8303\u56F4\uFF1B\u5FEB\u89C8\u4E0D\u662F\u5168\u6587\u5BA1\u67E5\uFF08\u5168\u6587\u5BA1\u67E5\u8D70\u5408\u540C\u5BA1\u67E5\u6D41\u6C34\u7EBF\uFF09\u3002")
    ),
    !hasCurrent && h7("p", { className: "jd-muted" }, "\u5148\u6253\u5F00\u6587\u4E66\u518D\u751F\u6210\u5FEB\u89C8\u3002"),
    hasCurrent && h7(
      "div",
      null,
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy, "data-insight-generate": "1", onClick: onGenerate }, busy ? "\u5FEB\u89C8\u751F\u6210\u4E2D\u2026" : "\u751F\u6210\u672C\u7248\u5FEB\u89C8")
      ),
      insights?.quickSight?.truncated && h7(
        "p",
        { className: "jd-error", role: "status", "data-quick-sight-range": "1" },
        "quick-sight \u622A\u53D6\u8303\u56F4\uFF1A" + insights.quickSight.range + "\uFF08\u5171 " + insights.quickSight.totalChars + " \u5B57\u7B26\uFF09\uFF0C\u8303\u56F4\u4E4B\u5916\u672A\u8BFB"
      ),
      insights?.note && h7("p", { className: "jd-notice", role: "status", "data-insight-note": "1" }, insights.note),
      items.map((row) => h7(
        "div",
        { key: row.id, className: "jd-change", "data-insight-level": row.level, "data-insight-id": row.id },
        h7(
          "div",
          { className: "jd-change-meta" },
          h7("span", null, (levelLabel[row.level] ?? row.level) + " \xB7 " + row.category + (row.location ? " \xB7 " + row.location : "")),
          row.analyzed !== "yes" && h7("span", { className: "jd-error" }, "\u672A\u5206\u6790"),
          row.confirmed ? h7("span", { className: "jd-muted", "data-insight-confirmed": "1" }, "\u5DF2\u786E\u8BA4\u4E3A\u5F85\u529E" + (row.linkedTaskId ? "\uFF08task " + row.linkedTaskId + "\uFF09" : "")) : (row.level === "high" || row.level === "medium") && row.analyzed === "yes" ? h7("button", { type: "button", disabled: busy, "data-insight-confirm": "1", onClick: () => onConfirmTask(row) }, "\u786E\u8BA4\u4E3A\u5F85\u529E") : null
        ),
        h7("p", null, row.summary)
      ))
    )
  );
}
function matrixStepStrict(step) {
  const result = step && step.result || {};
  return Boolean(step && step.status === "completed" && result.validation === "json_validate" && result.structuredOutput && result.structuredOutput.transport === "native_schema");
}
function matrixIsTruncatedRaw(raw) {
  const code = String(raw || "").trim().toLowerCase();
  return code === "length" || code === "max_tokens" || code === "max_output_tokens" || code === "max_output_token" || code === "incomplete.length" || code === "incomplete.max_output_tokens" || code === "max_tokens_exceeded";
}
function matrixStopSummary(record, fallbackResult) {
  const result = fallbackResult || {};
  const stopReason = record && (record.stop_reason || record.stopReason) || result.stopReason || "";
  const rawStopReason = record && (record.raw_stop_reason || record.rawStopReason) || result.rawStopReason || "";
  const retries = Number((record && (record.transport_retries ?? record.transportRetries)) ?? result.transportRetries ?? 0) || 0;
  const truncated = Boolean(record && (record.truncated === true || record.status === "truncated") || result.truncated === true || matrixIsTruncatedRaw(rawStopReason));
  const model = record && (record.model_id || record.modelId || record.model) || result.model_id || "";
  return { stopReason, rawStopReason, retries, truncated, model };
}
function renderAttempt(attempt) {
  const usage = attempt && attempt.usage || {};
  const usageText = Object.keys(usage).length ? JSON.stringify(usage) : "{}";
  const transport = attempt && attempt.transport || "";
  const stop = matrixStopSummary(attempt, null);
  return h7(
    "div",
    { className: "jd-change", key: (attempt && attempt.step_id || "") + ":" + (attempt && attempt.attempt_no), "data-matrix-attempt": attempt && attempt.attempt_no, "data-attempt-model": attempt && attempt.model_id || "", "data-attempt-transport": transport, "data-attempt-status": attempt && attempt.status || "", "data-attempt-stop-reason": stop.stopReason, "data-attempt-raw-stop-reason": stop.rawStopReason, "data-attempt-retries": String(stop.retries), ...stop.truncated ? { "data-attempt-truncated": "1" } : {} },
    h7(
      "div",
      { className: "jd-change-meta" },
      h7("strong", null, "#" + (attempt && attempt.attempt_no) + " " + (attempt && attempt.model_id || "")),
      h7("span", null, (attempt && attempt.kind || "llm") + " \xB7 " + transport + " \xB7 " + (attempt && attempt.status || ""))
    ),
    h7("p", { className: "jd-muted", "data-attempt-stop": "1" }, "\u5B9E\u9645\u6A21\u578B " + (stop.model || "\u672A\u8BB0") + " \xB7 stopReason " + (stop.stopReason || "\u672A\u8BB0") + " \xB7 rawStopReason " + (stop.rawStopReason || "\u672A\u8BB0") + (stop.truncated ? " \xB7 \u622A\u65AD\uFF08\u4E0D\u539F\u6837\u91CD\u53D1\uFF09" : "") + " \xB7 \u8FD0\u8F93\u77AC\u65F6\u91CD\u8BD5 " + stop.retries + " \u6B21"),
    h7("p", { className: "jd-muted" }, "usage " + usageText + (attempt && attempt.error_code ? " \xB7 error_code " + attempt.error_code : "") + (attempt && attempt.thread_id ? " \xB7 thread " + attempt.thread_id : "") + (attempt && attempt.turn_id ? " \xB7 turn " + attempt.turn_id : ""))
  );
}
function renderRunSteps(run) {
  const steps = run && run.steps || [];
  if (!steps.length) return h7("p", { className: "jd-muted" }, "\u5C1A\u65E0\u9700\u6267\u884C\u7684\u6B65\u9AA4\uFF08steps\uFF09\u8BB0\u5F55\u3002");
  return h7("div", { "data-matrix-steps": "1" }, steps.map((step) => {
    const result = step && step.result || {};
    const structured = result.structuredOutput || null;
    const strict = matrixStepStrict(step);
    const items = result.items || [];
    const count = items.reduce((total, row) => total + (row.extractedItems && row.extractedItems.length || 0), 0);
    const structuredTransport = structured && structured.transport ? structured.transport : "json_text";
    const resultSource = step.lane || (step.data_type === "image" ? "real_turn" : "text_json");
    const skippedReason = result.reason || step.error_code || "";
    const stop = matrixStopSummary(step, result);
    const attempts = step.attempts || [];
    const lastModel = stop.model || (attempts.length ? attempts[attempts.length - 1].model_id : "") || "";
    const totalRetries = stop.retries || attempts.reduce((total, row) => total + (Number(row.transport_retries ?? row.transportRetries ?? 0) || 0), 0);
    return h7(
      "div",
      { className: "jd-change", key: step.id, "data-matrix-step": step.id, "data-step-status": step.status, "data-step-stage": step.stage || "", "data-step-aspect": step.aspect_id || "", "data-step-source": resultSource, "data-step-model": lastModel, "data-step-stop-reason": stop.stopReason, "data-step-raw-stop-reason": stop.rawStopReason, "data-step-retries": String(totalRetries), ...stop.truncated ? { "data-step-truncated": "1" } : {} },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, (step.stage || "") + (step.aspect_id ? " \xB7 \u4E3B\u9898 " + step.aspect_id : "") + " \xB7 \u7EC4 " + step.group_no + " \u7247 " + step.chunk_no + " \xB7 \u6E90 " + step.source_id + "@r" + step.source_revision),
        h7("span", null, step.status + (step.error_code ? " \xB7 " + step.error_code : ""))
      ),
      h7("p", { className: "jd-muted", "data-step-stop": "1" }, "\u5B9E\u9645\u6A21\u578B " + (lastModel || "\u672A\u8BB0") + " \xB7 stopReason " + (stop.stopReason || "\u672A\u8BB0") + " \xB7 rawStopReason " + (stop.rawStopReason || "\u672A\u8BB0") + (stop.truncated ? " \xB7 \u622A\u65AD\uFF08\u4E0D\u539F\u6837\u91CD\u53D1\uFF09" : "") + " \xB7 \u8FD0\u8F93\u77AC\u65F6\u91CD\u8BD5 " + totalRetries + " \u6B21"),
      h7(
        "p",
        { className: "jd-muted" },
        "\u7ED3\u679C\u6765\u6E90 " + resultSource + " \xB7 " + (structuredTransport === "native_schema" ? "provider-strict" : "validated-json") + (strict ? " \xB7 strict" : " \xB7 \u975E strict") + (step.status === "completed" ? " \xB7 \u5DF2\u5904\u7406 " + count + " \u9879" + (items.length ? "\uFF08" + items.length + " \u683C\uFF09" : "") : "") + (stop.truncated ? " \xB7 \u622A\u65AD\uFF08\u4E0D\u539F\u6837\u91CD\u53D1\uFF09" : "") + (step.status === "skipped" ? " \xB7 \u5DF2\u8DF3\u8FC7\uFF08" + (skippedReason || "\u539F\u56E0\u672A\u8BB0") + "\uFF09\uFF0C\u4E0D\u8BB0\u4E3A 0 \u9879\u6210\u529F" : "")
      ),
      strict && h7("span", { "data-matrix-strict": "1" }, "strict"),
      structured && h7("p", { className: "jd-muted", "data-structured-transport": structuredTransport }, "structuredOutput: requested=" + (structured.requested || "") + " \xB7 transport=" + structuredTransport + " \xB7 validationOwner=" + (structured.validationOwner || "") + (structured.fallbackReason ? " \xB7 fallback=" + structured.fallbackReason : "")),
      ["skipped", "failed", "cancelled", "interrupted"].includes(step.status) && h7("p", { className: "jd-error" }, "\u672A\u5B8C\u6210\uFF1A" + (skippedReason || step.status) + (skippedReason === "aspect_failed" ? "\uFF08\u4F9D\u8D56\u4E3B\u9898\u672A\u6210\u529F\uFF09" : "")),
      attempts.map(renderAttempt)
    );
  }));
}
function MatrixPage({ api: api2, current } = {}) {
  const [runs, setRuns] = useState7([]);
  const [selected, setSelected] = useState7(null);
  const [runId, setRunId] = useState7("");
  const [configText, setConfigText] = useState7("");
  const [prefMatrix, setPrefMatrix] = useState7("");
  const [prefReport, setPrefReport] = useState7("");
  const [error, setError] = useState7("");
  const [notice, setNotice] = useState7("");
  const [busy, setBusy] = useState7(false);
  const refresh = async (targetId) => {
    const listed = await api2("matrix/runs");
    setRuns(listed.runs || []);
    const id = targetId || runId || listed.runs && listed.runs[0] && listed.runs[0].id || "";
    if (id) {
      const detail = await api2("matrix/runs/item?id=" + encodeURIComponent(id));
      setSelected(detail.run || null);
      setRunId(id);
    }
  };
  useEffect6(() => {
    refresh().catch((failure) => setError(failure.message || String(failure)));
  }, []);
  useEffect6(() => {
    api2("ai/preferences").then((result) => {
      const prefs = result && result.preferences || {};
      setPrefMatrix(prefs["review.matrix"] || "");
      setPrefReport(prefs["review.report"] || "");
    }).catch(() => {
    });
  }, []);
  const savePreference = (task) => act(async () => {
    const model = String(task === "review.matrix" ? prefMatrix : prefReport || "").trim();
    if (!model) throw new Error("\u8BF7\u586B\u5199\u6A21\u578B ID\uFF08\u53EA\u5B58\u6A21\u578B\u5F15\u7528\uFF0C\u4E0D\u5B58\u5BC6\u94A5\uFF09");
    const result = await api2("ai/preferences", { task, model });
    const prefs = result && result.preferences || {};
    setPrefMatrix(prefs["review.matrix"] || "");
    setPrefReport(prefs["review.report"] || "");
    return "\u5DF2\u4FDD\u5B58\u4EFB\u52A1\u504F\u597D " + task + " = " + (result.model || model);
  });
  useEffect6(() => {
    if (!selected || !["running", "queued"].includes(selected.status)) return void 0;
    const timer = setInterval(() => {
      refresh(selected.id).catch(() => {
      });
    }, 1200);
    return () => clearInterval(timer);
  }, [selected && selected.id, selected && selected.status]);
  const act = (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    Promise.resolve().then(fn).catch((failure) => setError(failure.message || String(failure))).finally(() => setBusy(false));
  };
  const create2 = () => act(async () => {
    let parsed;
    try {
      parsed = JSON.parse(configText);
    } catch {
      throw new Error("\u914D\u7F6E JSON \u4E0D\u5408\u6CD5");
    }
    const result = await api2("matrix/runs", parsed);
    setSelected(result && result.run || null);
    setRunId(result && result.run && result.run.id || "");
    await refresh(result && result.run && result.run.id);
    return "\u5DF2\u521B\u5EFA\u5E76\u542F\u52A8\u4F5C\u4E1A\uFF1A" + (result && result.run && result.run.id || "");
  });
  const cancel = () => act(async () => {
    if (!selected) throw new Error("\u5148\u9009\u62E9\u4F5C\u4E1A");
    const result = await api2("matrix/runs/cancel", { runId: selected.id });
    setSelected(result && result.run || selected);
    return result && result.cancelled ? "\u5DF2\u505C\u6B62\u5F53\u524D\u4F5C\u4E1A\uFF08\u5DF2\u7B54 attempt \u4FDD\u7559\uFF09" : "\u4F5C\u4E1A\u4E0D\u5728\u8FD0\u884C\u4E2D";
  });
  const retry = () => act(async () => {
    if (!selected) throw new Error("\u5148\u9009\u62E9\u4F5C\u4E1A");
    const result = await api2("matrix/steps/retry", { runId: selected.id });
    setSelected(result && result.run || selected);
    return "\u5DF2\u91CD\u8BD5 " + (result && result.retried || []).length + " \u4E2A\u5931\u8D25/\u4E2D\u65AD\u6B65\u9AA4\uFF08\u6210\u529F\u6B65\u9AA4\u4E0D\u91CD\u8DD1\uFF09";
  });
  const chain = selected && selected.modelChain || [];
  const sources = selected && selected.result && selected.result.sources || [];
  const sourceStates = selected && selected.sources || [];
  const selection = selected && selected.modelSelection || null;
  return h7(
    "section",
    { className: "jd-stage", "data-matrix-page": "1", "aria-label": "\u591A\u6587\u6863\u77E9\u9635\u5BA1\u67E5" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u591A\u6587\u6863\u77E9\u9635\u5BA1\u67E5\uFF08ContextGem \u62BD\u53D6\u7F16\u6392\uFF09"),
      h7("p", { className: "jd-muted" }, "\u4E3B\u9898\u2192\u4E3B\u9898\u6982\u5FF5\u2192\u6587\u6863\u6982\u5FF5\u5206\u7247\u62BD\u53D6\uFF1B\u6587\u672C\u8D70\u5171\u4EAB\u6587\u672C\u5B8C\u6210\u53E3\uFF08text_json\uFF09\uFF0C\u56FE\u50CF/\u771F\u5B9E\u5DE5\u5177\u8D70\u771F\u5B9E Pi \u56DE\u5408\uFF08real_turn\uFF09\uFF1B\u4E3B\u6A21\u578B\u5931\u8D25\u6309\u56FA\u5B9A\u56DE\u9000\u94FE\u6362\u5907\u7528\uFF1B\u6210\u529F\u6B65\u9AA4\u91CD\u542F\u4E0D\u91CD\u8DD1\uFF1B\u7ED3\u679C\u4EC5\u4E3A\u5019\u9009\uFF0C\u6CD5\u5F8B\u4F9D\u636E\u672A\u6838\u9A8C\uFF08\u672A\u6838\u6CD5\uFF09\u3002")
    ),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy, "data-matrix-refresh": true, onClick: () => act(() => refresh()) }, "\u5237\u65B0\u77E9\u9635\u4F5C\u4E1A"),
      h7("button", { type: "button", disabled: busy || !selected || !["running", "queued"].includes(selected.status), "data-matrix-cancel": true, onClick: cancel }, "\u505C\u6B62\u5F53\u524D\u4F5C\u4E1A"),
      h7("button", { type: "button", disabled: busy || !selected, "data-matrix-retry": true, onClick: retry }, "\u53EA\u91CD\u8BD5\u5931\u8D25\u6BB5")
    ),
    // P13-W153（G021）：任务级模型偏好（review.matrix / review.report 两键；只存模型 ID 不存密钥）。
    h7(
      "div",
      { "data-matrix-task-preferences": "1" },
      h7("p", { className: "jd-muted" }, "\u4EFB\u52A1\u7EA7\u6A21\u578B\u504F\u597D\uFF08\u53EA\u4FDD\u5B58\u6A21\u578B ID \u5F15\u7528\uFF0C\u4E0D\u4FDD\u5B58\u5BC6\u94A5\uFF1B\u663E\u5F0F\u5165\u53C2\u4F18\u5148\uFF0C\u5176\u6B21\u4EFB\u52A1\u504F\u597D\uFF0C\u672B\u5168\u5C40\u9009\u62E9\uFF1B\u5DF2\u79FB\u9664\u6A21\u578B\u5177\u540D model_removed\uFF09"),
      h7(
        "div",
        { className: "jd-actions" },
        h7("label", null, "\u77E9\u9635 review.matrix ", h7("input", { type: "text", value: prefMatrix, "data-pref-task": "review.matrix", "aria-label": "\u77E9\u9635\u4EFB\u52A1\u6A21\u578B\u504F\u597D", onChange: (event) => setPrefMatrix(event.target.value) })),
        h7("label", null, "\u5BA1\u67E5\u62A5\u544A review.report ", h7("input", { type: "text", value: prefReport, "data-pref-task": "review.report", "aria-label": "\u62A5\u544A\u4EFB\u52A1\u6A21\u578B\u504F\u597D", onChange: (event) => setPrefReport(event.target.value) })),
        h7("button", { type: "button", disabled: busy, "data-matrix-pref-save": "review.matrix", onClick: () => savePreference("review.matrix") }, "\u4FDD\u5B58\u77E9\u9635\u6A21\u578B\u504F\u597D"),
        h7("button", { type: "button", disabled: busy, "data-matrix-pref-save": "review.report", onClick: () => savePreference("review.report") }, "\u4FDD\u5B58\u62A5\u544A\u6A21\u578B\u504F\u597D")
      ),
      h7("p", { className: "jd-muted", "data-matrix-preferences-current": "1" }, "\u5F53\u524D\u6301\u4E45\u504F\u597D\uFF1Areview.matrix=" + (prefMatrix || "\u672A\u8BBE\u7F6E") + " \xB7 review.report=" + (prefReport || "\u672A\u8BBE\u7F6E"))
    ),
    h7("textarea", { rows: 4, value: configText, "data-matrix-config": true, "aria-label": "\u77E9\u9635\u4F5C\u4E1A\u914D\u7F6E JSON", placeholder: '{"config":{"modelChain":[...],"aspects":[...],"concepts":[...]},"sources":[...]}', style: { width: "100%", font: "inherit" }, onChange: (event) => setConfigText(event.target.value) }),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy || !configText.trim(), "data-matrix-create": true, onClick: create2 }, "\u521B\u5EFA\u5E76\u542F\u52A8\u77E9\u9635\u4F5C\u4E1A")
    ),
    error && h7("p", { className: "jd-error", role: "alert", "data-matrix-page-error": true }, error),
    notice && h7("p", { className: "jd-notice", role: "status" }, notice),
    runs.length > 0 && h7("div", { "data-matrix-runs": true }, runs.map((run) => h7(
      "button",
      { key: run.id, type: "button", disabled: busy, "data-matrix-run-pick": run.id, onClick: () => act(() => refresh(run.id)) },
      run.id + " \xB7 " + run.status + " \xB7 " + (run.workflowId || "") + " \xB7 " + run.createdAt
    ))),
    selected && h7(
      "div",
      { "data-matrix-selected": selected.id },
      h7("p", { className: "jd-muted", "data-matrix-run-status": selected.status }, "\u4F5C\u4E1A " + selected.id + " \xB7 \u72B6\u6001 " + selected.status + " \xB7 \u8986\u76D6 " + JSON.stringify(selected.coverage || {}) + " \xB7 \u6CD5\u5F8B\u72B6\u6001 " + (selected.legal_status || "UNVERIFIED") + "\uFF08\u672A\u6838\u6CD5\uFF09"),
      h7("p", { className: "jd-muted", "data-matrix-chain": true }, "\u771F\u5B9E\u6A21\u578B\u94FE\uFF1A" + (chain.map((spec) => spec.modelId + (spec.isFallback ? "(\u5907\u7528)" : "(\u4E3B)") + (spec.role ? "[" + spec.role + "]" : "")).join(" \u2192 ") || "\u672A\u914D\u7F6E")),
      h7("p", { className: "jd-muted", "data-matrix-job-model": "1" }, "\u5B9E\u9645\u4F5C\u4E1A\u6A21\u578B\uFF1A" + (selected.confirmedModel || chain[0] && chain[0].modelId || "\u672A\u914D\u7F6E") + (selection ? " \xB7 \u6765\u6E90 " + selection.source + " \xB7 \u4EFB\u52A1 " + selection.task : "") + (selection && selection.skipped && selection.skipped.length ? " \xB7 \u5DF2\u8DF3\u8FC7\u5907\u7528\uFF1A" + selection.skipped.map((row) => row.modelId + "(" + row.code + ")").join(", ") : "")),
      h7("p", { className: "jd-muted", "data-matrix-legal": true }, "\u6CD5\u5F8B\u4F9D\u636E\u672A\u6838\u9A8C\uFF08\u672A\u6838\u6CD5\uFF09\uFF1A" + (selected.result && selected.result.disclaimer || "\u7ED3\u679C\u4EC5\u4E3A\u5019\u9009\uFF0C\u4E0D\u6784\u6210\u6CD5\u5F8B\u610F\u89C1\u3002")),
      // P13-W153（U0270）：上传三态分别显示（原件保存/可开 PDF 预览/解析覆盖含失败行）。
      sourceStates.length > 0 && h7("div", { "data-matrix-source-states": "1" }, sourceStates.map((source) => {
        const coverage = source.parsedCoverage || { totalRows: 0, parsedRows: 0, failedRows: 0, rows: [] };
        const failedRows = (coverage.rows || []).filter((row) => !row.parsed);
        return h7(
          "div",
          { key: "state-" + source.sourceId + "@" + source.sourceRevision, className: "jd-change", "data-matrix-source-state": source.sourceId, "data-source-original-saved": source.originalSaved ? "1" : "0", "data-source-preview-ready": source.previewReady ? "1" : "0", "data-source-failed-rows": String(coverage.failedRows || 0) },
          h7(
            "div",
            { className: "jd-change-meta" },
            h7("strong", null, "\u6E90 " + source.sourceId + "@r" + source.sourceRevision + (source.fileName ? " \xB7 " + source.fileName : "")),
            h7("span", null, "\u539F\u4EF6 " + (source.originalSaved ? "\u5DF2\u4FDD\u5B58" : "\u672A\u4FDD\u5B58") + " \xB7 \u9884\u89C8 " + (source.previewReady ? "\u53EF\u6253\u5F00" : "\u672A\u5C31\u7EEA") + " \xB7 \u89E3\u6790\u8986\u76D6 " + (coverage.parsedRows || 0) + "/" + (coverage.totalRows || 0) + ((coverage.failedRows || 0) > 0 ? "\uFF08\u5931\u8D25\u884C " + coverage.failedRows + "\uFF0C\u4E0D\u5192 0 \u9879\u6210\u529F\uFF09" : ""))
          ),
          source.parseError && h7("p", { className: "jd-muted", "data-source-gap": source.parseError }, "\u5177\u4F53\u7F3A\u53E3\uFF1A" + source.parseError),
          failedRows.length > 0 && h7("div", { "data-matrix-failed-rows": "1" }, failedRows.map((row) => h7(
            "p",
            { key: "failed-" + row.row, className: "jd-error", "data-matrix-failed-row": row.sourceId, "data-failed-status": row.status, "data-failed-error": row.error || "" },
            "\u5931\u8D25\u884C #" + row.row + " \xB7 " + (row.fileName || row.sourceId) + " \xB7 " + row.status + " \xB7 \u7F3A\u53E3 " + (row.error || "\u672A\u660E") + " \xB7 \u4E0D\u5F53 0 \u9879\u6210\u529F"
          ))),
          source.originalDownloadUrl && h7("a", { href: API2 + String(source.originalDownloadUrl).replace(/^\//, ""), "data-matrix-original-download": source.sourceId, download: source.fileName || "original" }, "\u4E0B\u8F7D\u539F\u4EF6")
        );
      })),
      h7("div", { "data-matrix-coverage": true }, sources.map((source) => h7(
        "div",
        { key: source.sourceId, className: "jd-muted", "data-matrix-source": source.sourceId },
        "\u6E90 " + source.sourceId + "@r" + source.sourceRevision + "\uFF1A" + (source.aspects || []).map((aspect) => aspect.id + "=" + aspect.status + (aspect.status === "completed" ? "(" + aspect.extractedItems.length + "\u9879)" : aspect.error_code ? "(" + aspect.error_code + ")" : "")).join(" \xB7 ") + " \uFF5C " + (source.aspectConcepts || []).map((concept) => concept.id + "=" + concept.status + (concept.status === "completed" ? concept.zeroItems ? "(\u5DF2\u5904\u74060\u9879)" : "(" + concept.extractedItems.length + "\u9879)" : concept.reason ? "(" + concept.reason + ")" : "")).join(" \xB7 ") + " \uFF5C " + (source.documentConcepts || []).map((concept) => concept.id + "=" + concept.status + (concept.status === "completed" ? concept.zeroItems ? "(\u5DF2\u5904\u74060\u9879)" : "(" + concept.extractedItems.length + "\u9879)" : concept.reason ? "(" + concept.reason + ")" : "")).join(" \xB7 ")
      ))),
      renderRunSteps(selected)
    )
  );
}
var MATRIX_COLUMN_FORMATS = ["text", "date", "monetary_amount", "percentage", "bulleted_list", "yes_no", "tag", "number", "currency"];
var MATRIX_COLUMN_ASSETS = [
  { id: "nda-tabular-review", label: "NDA \u5BA1\u67E5\u5217\u7EC4\uFF089 \u5217 \xB7 mike-workflows\uFF09" },
  { id: "commercial-agreement-tabular-review", label: "\u5546\u4E1A\u5408\u540C\u5BA1\u67E5\u5217\u7EC4\uFF0818 \u5217 \xB7 workflow-schema-workflows\uFF09" },
  { id: "diligence/ma-diligence", label: "M&A \u5C3D\u8C03\u6807\u51C6\u5217\u7EC4\uFF0821 \u5217 \xB7 diligence\uFF09" },
  { id: "diligence/ma-diligence-quick", label: "M&A \u5C3D\u8C03\u5FEB\u901F\u5217\u7EC4\uFF086 \u5217 \xB7 diligence\uFF09" }
];
function renderMatrixTable({ columns = [], rows = [], cells = [], selectedRows = [], onToggleRow, onLoadMore, visibleRows = 20 } = {}) {
  const lookup = /* @__PURE__ */ new Map();
  for (const cell of cells || []) lookup.set((cell.rowId || "") + "::" + (cell.columnId || ""), cell);
  const shown = rows.slice(0, Math.max(1, visibleRows));
  const onScroll = (event) => {
    const target = event.currentTarget;
    if (onLoadMore && rows.length > shown.length && target.scrollTop + target.clientHeight >= target.scrollHeight - 24) onLoadMore();
  };
  const headerCells = [
    h7("th", { key: "__select", style: { minWidth: 64 } }, "\u9009"),
    h7("th", { key: "__row", style: { minWidth: 150 } }, "\u884C / \u6765\u6E90"),
    ...columns.map((column) => h7(
      "th",
      { key: column.id, "data-column-id": column.id, style: { minWidth: 140, maxWidth: 320 } },
      column.name + "\uFF08" + column.format + "\uFF09"
    ))
  ];
  const bodyRows = shown.map((row) => {
    const rowSelect = h7("td", { key: "__select" }, h7("input", { type: "checkbox", "data-matrix-row-select": row.id, checked: selectedRows.includes(row.id), "aria-label": "\u9009\u62E9\u884C " + row.label, onChange: () => onToggleRow && onToggleRow(row.id) }));
    const rowMeta = h7(
      "td",
      { key: "__row" },
      h7("div", null, row.label),
      h7("div", { className: "jd-muted" }, (row.rowType === "folder" ? "\u6587\u4EF6\u5939" + (row.folderId ? "\uFF1A" + row.folderId : "") : "\u6587\u4E66") + " \xB7 \u6E90 " + ((row.sourceIds || []).join(", ") || "\u2014"))
    );
    const rowCells = columns.map((column) => {
      const cell = lookup.get(row.id + "::" + column.id);
      return h7(
        "td",
        {
          key: row.id + ":" + column.id,
          className: cell && cell.stale ? "jd-matrix-cell-stale" : "",
          "data-matrix-cell": cell ? cell.id : "",
          "data-cell-row": row.id,
          "data-cell-column": column.id,
          "data-cell-status": cell ? cell.status : "missing",
          "data-cell-generation": cell ? cell.generation : ""
        },
        cell ? cell.content || "" : "\uFF08\u7F3A\u683C\uFF09",
        cell && cell.generation > 0 ? h7("small", { className: "jd-muted" }, " \xB7 gen " + cell.generation) : null,
        cell && cell.stale ? h7("small", { className: "jd-error", "data-cell-stale": "1" }, " \xB7 \u5F85\u590D\u6838(stale)") : null
      );
    });
    return h7("tr", { key: row.id, "data-row-id": row.id, "data-row-type": row.rowType || "document" }, rowSelect, rowMeta, ...rowCells);
  });
  return h7(
    "div",
    { className: "jd-matrix-table-wrap", "data-matrix-table": "1", onScroll },
    h7("table", { className: "jd-matrix-table" }, h7("thead", null, h7("tr", null, ...headerCells)), h7("tbody", null, ...bodyRows)),
    rows.length > shown.length && h7("button", { type: "button", "data-matrix-load-more": "1", onClick: () => onLoadMore && onLoadMore() }, "\u6EDA\u52A8\u52A0\u8F7D\u66F4\u591A\uFF08\u5DF2\u663E\u793A " + shown.length + " / " + rows.length + " \u884C\uFF09")
  );
}
function renderColumnEditor({ columns = [], onChange, onSave, error = "", busy = false, dirty = false } = {}) {
  const update = (index, patch) => onChange && onChange(columns.map((column, i) => i === index ? { ...column, ...patch } : column).map((column, i) => ({ ...column, index: i })));
  const move = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= columns.length) return;
    const next = columns.slice();
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    if (onChange) onChange(next.map((column, i) => ({ ...column, index: i })));
  };
  const remove = (index) => onChange && onChange(columns.filter((_, i) => i !== index).map((column, i) => ({ ...column, index: i })));
  const add = () => onChange && onChange([...columns, { index: columns.length, name: "\u65B0\u5217 " + (columns.length + 1), format: "text", prompt: "" }]);
  return h7(
    "div",
    { className: "jd-column-editor", "data-matrix-column-editor": "1" },
    h7("div", { className: "jd-change-meta" }, h7("strong", null, "\u5217\u5B9A\u4E49\u7F16\u8F91\u5668"), h7("span", null, columns.length + " \u5217")),
    columns.map((column, index) => h7(
      "div",
      { key: column.id || "new-" + index, className: "jd-change", "data-matrix-column": index, "data-column-name": column.name || "" },
      h7(
        "div",
        { className: "jd-change-meta" },
        h7("strong", null, "#" + index + " " + (column.name || "")),
        h7("span", null, column.id ? "id " + String(column.id).slice(0, 14) + "\u2026" : "\u65B0\u5217")
      ),
      h7("input", { type: "text", value: column.name || "", "data-matrix-column-name": index, "aria-label": "\u5217\u540D " + index, placeholder: "\u5217\u540D", onChange: (event) => update(index, { name: event.target.value }) }),
      h7(
        "select",
        {
          value: column.format || "text",
          "data-matrix-column-format": index,
          "aria-label": "\u5217\u683C\u5F0F " + index,
          onChange: (event) => update(index, { format: event.target.value, ...event.target.value === "tag" ? { tags: Array.isArray(column.tags) ? column.tags : [] } : {} })
        },
        MATRIX_COLUMN_FORMATS.map((format2) => h7("option", { key: format2, value: format2 }, format2))
      ),
      h7("textarea", { rows: 2, value: column.prompt || "", "data-matrix-column-prompt": index, "aria-label": "\u5217\u63D0\u793A " + index, placeholder: "\u63D0\u53D6\u95EE\u9898 / \u63D0\u793A\u8BCD", onChange: (event) => update(index, { prompt: event.target.value }) }),
      column.format === "tag" && h7("input", { type: "text", value: Array.isArray(column.tags) ? column.tags.join(", ") : "", "data-matrix-column-tags": index, "aria-label": "\u6807\u7B7E\uFF08\u9017\u53F7\u5206\u9694\uFF09", placeholder: "tag \u53D6\u503C\uFF0C\u9017\u53F7\u5206\u9694", onChange: (event) => update(index, { tags: event.target.value.split(/[,，]/).map((value) => value.trim()).filter(Boolean) }) }),
      h7(
        "div",
        { className: "jd-actions" },
        h7("button", { type: "button", disabled: busy || index === 0, "data-matrix-column-up": index, onClick: () => move(index, -1) }, "\u4E0A\u79FB"),
        h7("button", { type: "button", disabled: busy || index === columns.length - 1, "data-matrix-column-down": index, onClick: () => move(index, 1) }, "\u4E0B\u79FB"),
        h7("button", { type: "button", disabled: busy, "data-matrix-column-remove": index, onClick: () => remove(index) }, "\u5220\u9664\u5217")
      )
    )),
    h7(
      "div",
      { className: "jd-actions" },
      h7("button", { type: "button", disabled: busy, "data-matrix-column-add": "1", onClick: add }, "\u65B0\u589E\u5217"),
      h7("button", { type: "button", disabled: busy || !dirty, "data-matrix-column-save": "1", onClick: () => onSave && onSave(columns) }, "\u4FDD\u5B58\u5217\u5B9A\u4E49")
    ),
    error && h7("p", { className: "jd-error", role: "alert", "data-matrix-column-error": "1" }, error)
  );
}
function MatrixReviewPage({ api: api2 } = {}) {
  const [reviews, setReviews] = useState7([]);
  const [detail, setDetail] = useState7(null);
  const [documents, setDocuments] = useState7([]);
  const [title, setTitle] = useState7("");
  const [pickedDocs, setPickedDocs] = useState7([]);
  const [grouping, setGrouping] = useState7("document");
  const [assetId, setAssetId] = useState7(MATRIX_COLUMN_ASSETS[0].id);
  const [columns, setColumns] = useState7([]);
  const [columnsDirty, setColumnsDirty] = useState7(false);
  const [selectedRows, setSelectedRows] = useState7([]);
  const [visibleRows, setVisibleRows] = useState7(20);
  const [error, setError] = useState7("");
  const [notice, setNotice] = useState7("");
  const [busy, setBusy] = useState7(false);
  const refresh = async (targetId) => {
    const listed = await api2("matrix/reviews");
    const items = listed.reviews || [];
    setReviews(items);
    const id = targetId || detail && detail.review && detail.review.id || items[0] && items[0].id || "";
    if (id) {
      const next = await api2("matrix/reviews/item?id=" + encodeURIComponent(id));
      setDetail(next);
      setColumns((next.columns || []).map((column) => ({ ...column })));
      setColumnsDirty(false);
      setTitle(next.review.title);
      setPickedDocs(next.review.documentIds || []);
      setGrouping(next.review.documentGrouping || "document");
      setSelectedRows([]);
      setVisibleRows(20);
    }
  };
  useEffect6(() => {
    refresh().catch((failure) => setError(failure.message || String(failure)));
    api2("documents").then((result) => setDocuments(result.documents || [])).catch(() => {
    });
  }, []);
  const act = (fn) => {
    setBusy(true);
    setError("");
    setNotice("");
    Promise.resolve().then(fn).then((result) => {
      if (typeof result === "string" && result) setNotice(result);
    }).catch((failure) => setError(failure.message || String(failure))).finally(() => setBusy(false));
  };
  const importColumns = () => act(async () => {
    const result = await api2("matrix/columns/import-workflow", { assetId });
    setColumns((result.columns || []).map((column, index) => ({ ...column, index })));
    setColumnsDirty(true);
    return "\u5DF2\u5BFC\u5165\u5217\u7EC4 " + (result.assetId || assetId) + "\uFF08" + (result.columnCount || 0) + " \u5217\uFF09\uFF0C\u4FDD\u5B58\u540E\u5165\u5E93";
  });
  const create2 = () => act(async () => {
    const result = await api2("matrix/reviews", { title, documentIds: pickedDocs, documentGrouping: grouping, columns_config: columns.map((column, index) => ({ ...column, index })) });
    await refresh(result.review.id);
    return "\u5DF2\u521B\u5EFA\u5BA1\u67E5\u77E9\u9635 " + result.review.id + "\uFF08" + result.rows.length + " \u884C \xD7 " + result.columns.length + " \u5217 = " + result.cells.length + " \u683C\uFF09";
  });
  const save = () => act(async () => {
    if (!detail) throw new Error("\u5148\u9009\u62E9\u4E00\u4E2A\u77E9\u9635");
    let result;
    try {
      result = await api2("matrix/reviews/update", { reviewId: detail.review.id, expectedRevision: detail.review.revision, title, columns_config: columns.map((column, index) => ({ ...column, index })) });
    } catch (failure) {
      if (/revision|其他窗口|冲突/i.test(failure.message || "")) throw new Error("\u77E9\u9635\u5DF2\u88AB\u5176\u4ED6\u7A97\u53E3\u66F4\u65B0\uFF08expectedRevision \u4E0D\u7B26\uFF09\uFF1A\u8BF7\u5237\u65B0\u540E\u518D\u4FDD\u5B58\uFF0C\u672A\u63D0\u4EA4\u7F16\u8F91\u4FDD\u7559\u5728\u7F16\u8F91\u5668");
      throw failure;
    }
    await refresh(result.review.id);
    return "\u5DF2\u4FDD\u5B58\u5217\u5B9A\u4E49\uFF08r" + result.review.revision + "\uFF09";
  });
  const removeReview = () => act(async () => {
    if (!detail) throw new Error("\u5148\u9009\u62E9\u4E00\u4E2A\u77E9\u9635");
    await api2("matrix/reviews/delete", { reviewId: detail.review.id, expectedRevision: detail.review.revision });
    setDetail(null);
    setColumns([]);
    setTitle("");
    setPickedDocs([]);
    setSelectedRows([]);
    await refresh("");
    return "\u5DF2\u5220\u9664\u77E9\u9635";
  });
  const toggleDoc = (id) => setPickedDocs((list) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  const toggleRow = (id) => setSelectedRows((list) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  const columnError = error && /列定义|columns\[|index|name|prompt|format|tags/i.test(error) ? error : "";
  return h7(
    "section",
    { className: "jd-stage", "data-matrix-review-page": "1", "aria-label": "\u591A\u6587\u6863\u5BA1\u67E5\u77E9\u9635" },
    h7(
      "div",
      { className: "jd-stage-head" },
      h7("h2", null, "\u591A\u6587\u6863\u5BA1\u67E5\u77E9\u9635\uFF08\u5217\u9A71\u52A8\uFF09"),
      h7("p", { className: "jd-muted" }, "\u9009\u6587\u4E66/\u6587\u4EF6\u5939\u4E0E\u5217\u7EC4\uFF08\u53EF\u5BFC\u5165\u968F\u5305\u5DE5\u4F5C\u6D41\u5217\u8D44\u4EA7\uFF09\u5EFA\u77E9\u9635\uFF1B\u884C\u6709\u7A33\u5B9A\u6765\u6E90\u6E05\u5355\uFF0C\u683C\u6709\u7A33\u5B9A (row_id,column_id) \u8EAB\u4EFD\uFF1B\u5217\u589E\u5220/\u6392\u5E8F/\u6539\u63D0\u793A\u8D70 update \u8DEF\u7531\u5E76\u663E\u793A\u6821\u9A8C\u5B57\u6BB5\u9519\u8BEF\uFF1B\u7ED3\u679C\u4EC5\u4E3A\u5BA1\u67E5\u5E95\u7A3F\uFF0C\u4E0D\u6784\u6210\u6CD5\u5F8B\u610F\u89C1\u3002")
    ),
    h7(
      "div",
      { "data-matrix-review-form": "1" },
      h7(
        "div",
        { className: "jd-actions" },
        h7("input", { type: "text", value: title, "data-matrix-review-title": "1", "aria-label": "\u77E9\u9635\u6807\u9898", placeholder: "\u77E9\u9635\u6807\u9898", onChange: (event) => setTitle(event.target.value) }),
        h7(
          "select",
          { value: grouping, "data-matrix-grouping": "1", "aria-label": "\u5206\u7EC4\u65B9\u5F0F", onChange: (event) => setGrouping(event.target.value) },
          h7("option", { value: "document" }, "\u6309\u6587\u4E66\u5206\u7EC4"),
          h7("option", { value: "folder" }, "\u6309\u6587\u4EF6\u5939\u5206\u7EC4")
        )
      ),
      documents.length > 0 && h7("div", { "data-matrix-doc-picker": "1" }, documents.map((document2) => h7(
        "label",
        { key: document2.id, className: "jd-muted" },
        h7("input", { type: "checkbox", "data-matrix-doc": document2.id, checked: pickedDocs.includes(document2.id), onChange: () => toggleDoc(document2.id) }),
        document2.title + " (r" + document2.revision + ")"
      ))),
      h7(
        "div",
        { className: "jd-actions" },
        h7(
          "select",
          { value: assetId, "data-matrix-asset": "1", "aria-label": "\u968F\u5305\u5217\u7EC4\u8D44\u4EA7", onChange: (event) => setAssetId(event.target.value) },
          MATRIX_COLUMN_ASSETS.map((asset) => h7("option", { key: asset.id, value: asset.id }, asset.label))
        ),
        h7("button", { type: "button", disabled: busy, "data-matrix-import-workflow": "1", onClick: importColumns }, "\u5BFC\u5165\u5217\u7EC4"),
        h7("button", { type: "button", disabled: busy || !title.trim() || pickedDocs.length === 0 || columns.length === 0, "data-matrix-review-create": "1", onClick: create2 }, "\u521B\u5EFA\u5BA1\u67E5\u77E9\u9635"),
        detail && h7("button", { type: "button", disabled: busy, "data-matrix-review-delete": "1", onClick: removeReview }, "\u5220\u9664\u5F53\u524D\u77E9\u9635"),
        h7("button", { type: "button", disabled: busy, "data-matrix-review-refresh": "1", onClick: () => act(() => refresh()) }, "\u5237\u65B0\u77E9\u9635\u5217\u8868")
      )
    ),
    error && h7("p", { className: "jd-error", role: "alert", "data-matrix-review-error": "1" }, error),
    notice && h7("p", { className: "jd-notice", role: "status", "data-matrix-review-notice": "1" }, notice),
    reviews.length > 0 && h7("div", { "data-matrix-review-list": "1" }, reviews.map((review) => h7(
      "button",
      { key: review.id, type: "button", disabled: busy, "data-matrix-review-pick": review.id, onClick: () => act(() => refresh(review.id)) },
      review.title + " \xB7 r" + review.revision + " \xB7 " + review.rowCount + " \u884C \xD7 " + review.columnCount + " \u5217 \xB7 " + (review.documentGrouping === "folder" ? "\u6587\u4EF6\u5939\u5206\u7EC4" : "\u6587\u4E66\u5206\u7EC4")
    ))),
    columns.length > 0 && renderColumnEditor({
      columns,
      busy,
      error: columnError,
      dirty: columnsDirty || Boolean(detail && columns.length !== detail.columns.length),
      onChange: (next) => {
        setColumns(next);
        setColumnsDirty(true);
      },
      onSave: () => save()
    }),
    detail && h7(
      "div",
      { "data-matrix-review-detail": detail.review.id },
      h7("p", { className: "jd-muted", "data-matrix-review-diff": "1" }, "\u77E9\u9635 " + detail.review.id + " \xB7 r" + detail.review.revision + " \xB7 \u5217 " + detail.diff.columns + " \xB7 \u884C " + detail.diff.rows + " \xB7 \u683C " + detail.diff.cells + "/" + detail.diff.expectedCells + " \xB7 \u7F3A\u683C " + detail.diff.missingCells + " \xB7 \u72B6\u6001 " + JSON.stringify(detail.diff.byStatus || {}) + " \xB7 stale " + detail.diff.staleCells),
      renderMatrixTable({ columns: detail.columns, rows: detail.rows, cells: detail.cells, selectedRows, visibleRows, onToggleRow: toggleRow, onLoadMore: () => setVisibleRows((count) => count + 20) })
    )
  );
}
var css = `.jd-page{padding:20px 24px;color:var(--ds-text);font:inherit;box-sizing:border-box;height:100%;display:flex;flex-direction:column;min-height:0}.jd-header{display:flex;align-items:start;justify-content:space-between;gap:16px}.jd-header h1{font-size:22px;font-weight:600;margin:0 0 8px}.jd-header p,.jd-muted{font-size:13px;color:var(--ds-text-muted);line-height:1.6}.jd-actions{display:flex;gap:8px;flex-wrap:wrap}.jd-page>header button,.jd-document-picker button,.jd-review button{font:inherit;font-size:13px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:5px;background:var(--ds-surface-card);color:var(--ds-text);cursor:pointer}.jd-page button:disabled{opacity:.5;cursor:default}.jd-page :focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}.jd-document-picker{display:flex;gap:12px;align-items:center;margin:12px 0 16px;font-size:13px}.jd-document-picker select{font:inherit;max-width:320px;padding:7px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:5px}.jd-workspace{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;flex:1;min-height:480px}.jd-document{min-width:0;display:flex;flex-direction:column;min-height:0;background:#eceef0;border:1px solid var(--ds-border);border-radius:6px;overflow:hidden}.jd-toolbar{background:#fff;z-index:2;color:#202124}.jd-editor{height:100%;flex:1;min-height:440px;color:#202124;overflow:auto}.jd-onlyoffice{width:100%;height:100%;min-height:600px;border:0}.jd-review{overflow:auto;min-width:0}.jd-review h2{font-size:16px;margin:0 0 8px}.jd-review h2 span{font-size:12px;color:var(--ds-text-muted);margin-left:6px}.jd-change{border:1px solid var(--ds-border);border-radius:6px;padding:12px;margin:12px 0;font-size:13px;line-height:1.6;overflow-wrap:anywhere}.jd-change-meta{display:flex;justify-content:space-between;gap:8px;margin-bottom:8px}.jd-change-meta span,.jd-change small,.jd-change-loc{color:var(--ds-text-muted);font-size:12px}.jd-change-loc{margin:-4px 0 8px}.jd-change p{white-space:pre-wrap;margin:3px 0 10px}.jd-before p{color:#a13f3f}.jd-after p{color:#277244}.jd-error,.jd-notice{font-size:13px;padding:10px 12px;margin:0 0 12px;background:var(--ds-surface-subtle);border-left:3px solid var(--ds-danger)}.jd-notice{border-color:var(--ds-accent)}.jd-review summary{cursor:pointer;font-size:13px}.jd-review details .jd-change{opacity:.8}@media(max-width:900px){.jd-page{padding:16px}.jd-workspace{grid-template-columns:minmax(0,1fr)}.jd-review{max-height:320px}.jd-header{flex-wrap:wrap}.jd-document-picker{flex-wrap:wrap}}.jd-stage{margin:0 0 16px;border:1px solid var(--ds-border);border-radius:6px;padding:12px 14px;font-size:13px;line-height:1.6}.jd-stage h2{font-size:15px;margin:10px 0 6px}.jd-stage h2 span{font-size:12px;color:var(--ds-text-muted);margin-left:6px}.jd-stage-head{display:flex;align-items:start;justify-content:space-between;gap:12px}.jd-stage button{font:inherit;font-size:13px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:5px;background:var(--ds-surface-card);color:var(--ds-text);cursor:pointer}.jd-stage .jd-change{margin:8px 0}.jd-office{display:flex;align-items:center;gap:10px;flex-wrap:wrap;border-left:3px solid var(--ds-danger);background:var(--ds-surface-subtle);padding:8px 10px;margin:0 0 10px}.jd-annotation-canvas{position:relative;display:inline-block;max-width:100%}.jd-annotation-canvas img{max-width:100%;cursor:crosshair;user-select:none;border:1px solid var(--ds-border)}.jd-annotation-box{position:absolute;border:2px solid var(--ds-accent);background:color-mix(in srgb,var(--ds-accent) 18%,transparent);pointer-events:none}.jd-annotation-region img{max-width:100%;border:1px solid var(--ds-border)}.jd-snapshot-row{display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:2px 0}.jd-decision-accepted{color:#277244}.jd-decision-rejected{color:#a13f3f}.jd-decision-pending{color:var(--ds-text-muted)}.jd-cr-row{display:flex;align-items:center;gap:8px;font-size:13px;flex-wrap:wrap;margin:4px 0}.jd-cr-row input,.jd-cr-row select{font:inherit;font-size:13px;padding:5px 8px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:4px;max-width:220px}.jd-neg-chip{display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;border:1px solid var(--ds-border)}.jd-neg-proposed{background:#FFF7E0;border-color:#E0C97F}.jd-neg-agreed{background:#E6F4EA;border-color:#7FA98B}.jd-neg-rejected{background:#FDECEA;border-color:#D99A94}.jd-neg-parked{background:#EEF0F3;border-color:#AAB2BD}.jd-neg-suggested{outline:2px dashed #E0C97F;outline-offset:1px}.jd-neg-confirmed{outline:2px solid #7FA98B;outline-offset:1px}.jd-matrix-table-wrap{max-height:420px;overflow:auto;margin:8px 0}.jd-matrix-table{border-collapse:collapse;width:100%;font-size:12px}.jd-matrix-table th,.jd-matrix-table td{border:1px solid var(--ds-border);padding:4px 6px;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}.jd-matrix-table th{position:sticky;top:0;background:var(--ds-surface-card)}.jd-column-editor input,.jd-column-editor select,.jd-column-editor textarea{font:inherit;font-size:12px;margin:2px 4px 2px 0;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:4px}.jd-column-editor textarea{width:100%}.jd-matrix-cell-stale{background:#FFF7E0}`;
var docs_client_default = { name: "juscite-docs-client", inject: ["slots"], classifyIntent, intentChips, intentChipRequest, INTENT_ACTION_TOOLS, DocAiPanel, renderDraftingRunPanel, renderCounterReplyCard, counterReplyOutgoingText, DraftingRunPanel, DraftJobsPanel, AiSessionResumePanel, renderElementPanel, renderStagingPanel, renderLanguageControl, insertCitationFootnote, insertCitationTable, locateCitation, citationText, createDocxEditor, officeKindOf, officeFileTypeOf, zipMagicOk, verifyFrozenLocator, buildChatAttachment, PPTX_METHOD_GUIDE, groupAgentChanges, DocsPage, fetchDocxOpen, invalidateDocxBytesCache, updateDocumentFields, renderCopyTemplateDialog, renderTranslationPanel, renderReviewDeliveryPanel, renderContextPanel, renderPreviewPanel, renderSourceDocumentPanel, renderPlainLanguageAction, renderCompliancePanel, renderDeliveriesPanel, deliveryPane, renderSummaryPanel, renderWorkReportPanel, exportNativePdf, renderPdfOptions, importHtmlToSession, renderProposalsPanel, renderTemplateBatchArea, renderLitigationPanel, renderSpecializedPanel, renderFieldsPanel, renderFormEntry, renderBlocksPanel, renderPatchPreview, renderReferenceFormatPanel, insertBriefAtCursor, scheduleIdleSave, recoveryPane, renderEditorFailurePane, classifyDocxMountFailure, serializeTrackChanges, renderBulkScopePanel, renderReviewsPanel, officeError, officeUnknownError, documentProtectionState, searchWindow, stripLeadingEnumerator, gatherExtraScopes, findRanges, bookmarkNameFor, bookmarkClauses, goToBookmark, watchDocumentChanges, useSelectionSafe, selectionConflict, buildSelectionToolRequest, createSelectionToolRunner, selectionTools, SELECTION_TOOLS, highlightIssues, clearHighlights, critiqueHint, richInsert, fillTokens, tagControls, lockControls, resolveCommentThreadForSelection, replySelectionComment, buildDraftHtml, clauseBlocks, escapeHtml, applyRedline, headWindow, tailWindow, anchorMatches, locateClauseRangeLocal, ladderCard, WORD_SEARCH_LIMIT, renderReviewSnapshotPanel, renderChangeRequestPanel, renderNegotiationPanel, apiButler, renderStanceConfirmPanel, renderDeliverySetPanel, renderMemoView, renderVerifyReportView, renderInsightPanel, MatrixPage, renderRunSteps, renderAttempt, matrixStepStrict, MatrixReviewPage, renderMatrixTable, renderColumnEditor, apiCases, snapshotDecisionRows, negotiationClauseRow, JUSCITE_CONTROL_TAG, CRITIQUE_SCHEME_BY_LEVEL, FILL_TOKEN_LIMIT, apply(ctx) {
  ctx.effect(() => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  }, void 0, "application");
  ctx.slots.register({ name: "sidebar.pages", key: "docs-writing", id: "docs-writing", scope: "application", keepAlive: true, category: "documents", label: "\u6587\u4E66\u8D77\u8349", order: 20 }, (props) => h7(DocsPage, props));
} };
/*! @license DOMPurify 3.5.1 | (c) Cure53 and other contributors | Released under the Apache license 2.0 and Mozilla Public License 2.0 | github.com/cure53/DOMPurify/blob/3.5.1/LICENSE */
/*! regenerator-runtime -- Copyright (c) 2014-present, Facebook, Inc. -- license (MIT): https://github.com/babel/babel/blob/main/packages/babel-helpers/LICENSE */

const __plugin=module.exports.default??module.exports;return __plugin;}});
