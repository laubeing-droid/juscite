import { i as __toESM, n as __exportAll, r as __require, t as __commonJSMin } from "./chunk-hT5z_Zn9.mjs";
import { a as ConvertError, c as previewModeOf, d as getGlobalLlmConcurrency, f as getIngestConcurrency, i as toSourceText, l as toPreviewFormat, m as loadConfig, n as DEFAULT_SCHEMA, o as extractableExtensions, p as getWikiBinaryFileMaxBytes, s as maxBytesOf, t as DEFAULT_PURPOSE, u as toWireFormats } from "./template-h6m9g0ZZ.mjs";
import { t as createLogger$1 } from "./logger-IL64b_Vc.mjs";
import { n as slugify } from "./slug-DXTeQSS-.mjs";
import { t as buildProgressFn } from "./callback-JRJZ9NfS.mjs";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "fs";
import { basename, join, relative } from "path";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { trace } from "@opentelemetry/api";
import { serve } from "@hono/node-server";
import { chmodSync, existsSync as existsSync$1, mkdirSync as mkdirSync$1, readFileSync as readFileSync$1, readdirSync as readdirSync$1, rmSync, statSync as statSync$1, writeFileSync as writeFileSync$1 } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join as join$1, normalize, resolve } from "node:path";
import Database from "better-sqlite3";
import { spawn } from "child_process";
import { EventEmitter } from "node:events";
import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { channel, tracingChannel } from "node:diagnostics_channel";
import { EventEmitter as EventEmitter$1 } from "events";
import { pathToFileURL } from "url";
import { spawn as spawn$1 } from "node:child_process";
//#region src/telemetry.ts
const log$13 = createLogger$1("telemetry");
let sdk = null;
/** 初始化 OpenTelemetry + Langfuse。未配置 key 时静默跳过。 */
function initTelemetry() {
	if (sdk) return;
	if (!process.env.LANGFUSE_SECRET_KEY) {
		log$13.info("Langfuse telemetry disabled (LANGFUSE_SECRET_KEY not set)");
		return;
	}
	try {
		sdk = new NodeSDK({ spanProcessors: [new LangfuseSpanProcessor({ shouldExportSpan: () => true })] });
		sdk.start();
		log$13.info("Langfuse telemetry initialized", { baseUrl: process.env.LANGFUSE_BASE_URL ?? "https://cloud.langfuse.com" });
	} catch (err) {
		log$13.warn("Langfuse telemetry init failed", { error: err instanceof Error ? err.message : String(err) });
		sdk = null;
	}
	process.on("SIGTERM", () => {
		sdk?.shutdown().catch(() => {});
	});
}
/** 共享 tracer，供 ingest 流程创建 parent span。 */
const tracer$1 = trace.getTracer("knowledge-wiki");
/**
* 在 span 上下文中执行异步函数。AI SDK 的 experimental_telemetry 会自动
* 将 generateText 的 span 归并为当前 active span 的子 span。
*
* 用法：
*   const result = await withSpan("wiki-ingest", async (span) => {
*     span.setAttribute("wiki.name", name);
*     return runIngest(...);
*   });
*/
async function withSpan(name, fn) {
	return tracer$1.startActiveSpan(name, async (span) => {
		span.setAttribute("langfuse.name", name);
		try {
			return await fn(span);
		} finally {
			span.end();
		}
	});
}
//#endregion
//#region node_modules/hono/dist/http-exception.js
/**
* `HTTPException` must be used when a fatal error such as authentication failure occurs.
*
* @see {@link https://hono.dev/docs/api/exception}
*
* @param {StatusCode} status - status code of HTTPException
* @param {HTTPExceptionOptions} options - options of HTTPException
* @param {HTTPExceptionOptions["res"]} options.res - response of options of HTTPException
* @param {HTTPExceptionOptions["message"]} options.message - message of options of HTTPException
* @param {HTTPExceptionOptions["cause"]} options.cause - cause of options of HTTPException
*
* @example
* ```ts
* import { HTTPException } from 'hono/http-exception'
*
* // ...
*
* app.post('/auth', async (c, next) => {
*   // authentication
*   if (authorized === false) {
*     throw new HTTPException(401, { message: 'Custom error message' })
*   }
*   await next()
* })
* ```
*/
var HTTPException = class extends Error {
	res;
	status;
	/**
	* Creates an instance of `HTTPException`.
	* @param status - HTTP status code for the exception. Defaults to 500.
	* @param options - Additional options for the exception.
	*/
	constructor(status = 500, options) {
		super(options?.message, { cause: options?.cause });
		this.res = options?.res;
		this.status = status;
	}
	/**
	* Returns the response object associated with the exception.
	* If a response object is not provided, a new response is created with the error message and status code.
	* @returns The response object.
	*/
	getResponse() {
		if (this.res) return new Response(this.res.body, {
			status: this.status,
			headers: this.res.headers
		});
		return new Response(this.message, { status: this.status });
	}
};
//#endregion
//#region node_modules/hono/dist/request/constants.js
const GET_MATCH_RESULT = Symbol();
//#endregion
//#region node_modules/hono/dist/utils/buffer.js
const bufferToFormData = (arrayBuffer, contentType) => {
	return new Response(arrayBuffer, { headers: { "Content-Type": contentType.replace(/^[^;]+/, (mediaType) => mediaType.toLowerCase()) } }).formData();
};
//#endregion
//#region node_modules/hono/dist/utils/body.js
const MAX_NESTED_OBJECTS = 1e4;
const isRawRequest = (request) => "headers" in request;
const parseBody = async (request, options = Object.create(null)) => {
	const { all = false, dot = false } = options;
	const mediaType = (isRawRequest(request) ? request.headers : request.raw.headers).get("Content-Type")?.split(";")[0].trim().toLowerCase();
	if (mediaType === "multipart/form-data" || mediaType === "application/x-www-form-urlencoded") return parseFormData(request, {
		all,
		dot
	});
	return {};
};
/**
* Parses form data from a request.
*
* @template T - The type of the parsed body data.
* @param {HonoRequest | Request} request - The request object containing form data.
* @param {ParseBodyOptions} options - Options for parsing the form data.
* @returns {Promise<T>} The parsed body data.
*/
async function parseFormData(request, options) {
	if (!isRawRequest(request) && request.bodyCache.formData) return convertFormDataToBodyData(await request.bodyCache.formData, options);
	const headers = isRawRequest(request) ? request.headers : request.raw.headers;
	const formDataPromise = bufferToFormData(await request.arrayBuffer(), headers.get("Content-Type") || "");
	if (!isRawRequest(request)) request.bodyCache.formData = formDataPromise;
	const formData = await formDataPromise;
	if (formData) return convertFormDataToBodyData(formData, options);
	return {};
}
/**
* Converts form data to body data based on the provided options.
*
* @template T - The type of the parsed body data.
* @param {FormData} formData - The form data to convert.
* @param {ParseBodyOptions} options - Options for parsing the form data.
* @returns {T} The converted body data.
*/
function convertFormDataToBodyData(formData, options) {
	const form = Object.create(null);
	const nestingState = { count: 0 };
	formData.forEach((value, key) => {
		if (!(options.all || key.endsWith("[]"))) form[key] = value;
		else handleParsingAllValues(form, key, value);
	});
	if (options.dot) Object.entries(form).forEach(([key, value]) => {
		if (key.includes(".")) {
			handleParsingNestedValues(form, key, value, nestingState);
			delete form[key];
		}
	});
	return form;
}
/**
* Handles parsing all values for a given key, supporting multiple values as arrays.
*
* @param {BodyData} form - The form data object.
* @param {string} key - The key to parse.
* @param {FormDataEntryValue} value - The value to assign.
*/
const handleParsingAllValues = (form, key, value) => {
	if (form[key] !== void 0) if (Array.isArray(form[key])) form[key].push(value);
	else form[key] = [form[key], value];
	else if (!key.endsWith("[]")) form[key] = value;
	else form[key] = [value];
};
/**
* Handles parsing nested values using dot notation keys.
*
* @param {BodyData} form - The form data object.
* @param {string} key - The dot notation key.
* @param {BodyDataValue} value - The value to assign.
* @param {{ count: number }} state - The state object tracking nesting depth.
*/
const handleParsingNestedValues = (form, key, value, state) => {
	if (/(?:^|\.)__proto__\./.test(key)) return;
	let nestedForm = form;
	const keys = key.split(".", 34);
	if (keys.length > 33) throwNestingLimitExceeded();
	keys.forEach((key, index) => {
		if (index === keys.length - 1) nestedForm[key] = value;
		else {
			if (!nestedForm[key] || typeof nestedForm[key] !== "object" || Array.isArray(nestedForm[key]) || nestedForm[key] instanceof File) {
				if (state.count++ >= MAX_NESTED_OBJECTS) throwNestingLimitExceeded();
				nestedForm[key] = Object.create(null);
			}
			nestedForm = nestedForm[key];
		}
	});
};
const throwNestingLimitExceeded = () => {
	throw new Error("Nesting limit exceeded");
};
//#endregion
//#region node_modules/hono/dist/utils/url.js
const splitPath = (path) => {
	const paths = path.split("/");
	if (paths[0] === "") paths.shift();
	return paths;
};
const splitRoutingPath = (routePath) => {
	const { groups, path } = extractGroupsFromPath(routePath);
	return replaceGroupMarks(splitPath(path), groups);
};
const extractGroupsFromPath = (path) => {
	const groups = [];
	path = path.replace(/\{[^}]+\}/g, (match, index) => {
		const mark = `@${index}`;
		groups.push([mark, match]);
		return mark;
	});
	return {
		groups,
		path
	};
};
const replaceGroupMarks = (paths, groups) => {
	for (let i = groups.length - 1; i >= 0; i--) {
		const [mark] = groups[i];
		for (let j = paths.length - 1; j >= 0; j--) if (paths[j].includes(mark)) {
			paths[j] = paths[j].replace(mark, groups[i][1]);
			break;
		}
	}
	return paths;
};
const patternCache = {};
const getPattern = (label, next) => {
	if (label === "*") return "*";
	const match = label.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
	if (match) {
		const cacheKey = `${label}#${next}`;
		if (!patternCache[cacheKey]) if (match[2]) patternCache[cacheKey] = next && next[0] !== ":" && next[0] !== "*" ? [
			cacheKey,
			match[1],
			new RegExp(`^${match[2]}(?=/${next})`)
		] : [
			label,
			match[1],
			new RegExp(`^${match[2]}$`)
		];
		else patternCache[cacheKey] = [
			label,
			match[1],
			true
		];
		return patternCache[cacheKey];
	}
	return null;
};
const tryDecode = (str, decoder) => {
	try {
		return decoder(str);
	} catch {
		return str.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match) => {
			try {
				return decoder(match);
			} catch {
				return match;
			}
		});
	}
};
const decodeURIWithPreservedPercent = (value) => decodeURI(value.includes("%25") ? value.replace(/%25/g, "%2525") : value);
const getPath = (request) => {
	const url = request.url;
	const start = url.indexOf("/", url.indexOf(":") + 4);
	let i = start;
	for (; i < url.length; i++) {
		const charCode = url.charCodeAt(i);
		if (charCode === 37) {
			const queryIndex = url.indexOf("?", i);
			const hashIndex = url.indexOf("#", i);
			const end = queryIndex === -1 ? hashIndex === -1 ? void 0 : hashIndex : hashIndex === -1 ? queryIndex : Math.min(queryIndex, hashIndex);
			const path = url.slice(start, end);
			const decoded = tryDecode(path, decodeURIWithPreservedPercent);
			if (/%(?![0-9A-Fa-f]{2})/.test(path)) {
				const rewritten = new URL("http://localhost");
				rewritten.pathname = decoded.replace(/[\\\t\n\r]/g, encodeURIComponent);
				if (tryDecode(rewritten.pathname, decodeURIWithPreservedPercent) !== decoded) return tryDecode(path.replace(/%(?![0-9A-Fa-f]{2})/g, "%25"), decodeURIWithPreservedPercent);
			}
			return decoded;
		} else if (charCode === 63 || charCode === 35) break;
	}
	return url.slice(start, i);
};
const getPathNoStrict = (request) => {
	const result = getPath(request);
	return result.length > 1 && result.at(-1) === "/" ? result.slice(0, -1) : result;
};
/**
* Merge paths.
* @param {string[]} ...paths - The paths to merge.
* @returns {string} The merged path.
* @example
* mergePath('/api', '/users') // '/api/users'
* mergePath('/api/', '/users') // '/api/users'
* mergePath('/api', '/') // '/api'
* mergePath('/api/', '/') // '/api/'
*/
const mergePath = (base, sub, ...rest) => {
	if (rest.length) sub = mergePath(sub, ...rest);
	return `${base?.[0] === "/" ? "" : "/"}${base}${sub === "/" ? "" : `${base?.at(-1) === "/" ? "" : "/"}${sub?.[0] === "/" ? sub.slice(1) : sub}`}`;
};
const checkOptionalParameter = (path) => {
	if (path.charCodeAt(path.length - 1) !== 63 || !path.includes(":")) return null;
	const segments = path.split("/");
	const results = [];
	let basePath = "";
	segments.forEach((segment) => {
		if (segment !== "" && !/\:/.test(segment)) basePath += "/" + segment;
		else if (/\:/.test(segment)) if (segment.charCodeAt(segment.length - 1) === 63) {
			if (results.length === 0 && basePath === "") results.push("/");
			else results.push(basePath);
			const optionalSegment = segment.slice(0, -1);
			basePath += "/" + optionalSegment;
			results.push(basePath);
		} else basePath += "/" + segment;
	});
	return results.filter((v, i, a) => a.indexOf(v) === i);
};
const tryDecodeURIComponent = (str) => str.indexOf("%") !== -1 ? tryDecode(str, decodeURIComponent_) : str;
const _decodeURI = (value) => {
	if (value.indexOf("+") !== -1) value = value.replace(/\+/g, " ");
	return tryDecodeURIComponent(value);
};
const _getQueryParam = (url, key, multiple) => {
	const hashIndex = url.indexOf("#", 8);
	if (hashIndex !== -1) url = url.slice(0, hashIndex);
	let encoded;
	if (!multiple && key && !/[%+&=]/.test(key)) {
		const queryIndex = url.indexOf("?", 8);
		let keyIndex = queryIndex;
		if (keyIndex === -1) return;
		if (!url.startsWith(key, keyIndex + 1)) keyIndex = url.indexOf(`&${key}`, keyIndex + 1);
		while (keyIndex !== -1) {
			const trailingKeyCode = url.charCodeAt(keyIndex + key.length + 1);
			if (trailingKeyCode === 61 || trailingKeyCode === 38 || isNaN(trailingKeyCode)) {
				if (keyIndex > queryIndex && /(?:^|&)[^=&]*[%+]/.test(url.slice(queryIndex + 1, keyIndex))) break;
				if (trailingKeyCode === 61) {
					const valueIndex = keyIndex + key.length + 2;
					const endIndex = url.indexOf("&", valueIndex);
					return _decodeURI(url.slice(valueIndex, endIndex === -1 ? void 0 : endIndex));
				}
				return "";
			}
			keyIndex = url.indexOf(`&${key}`, keyIndex + 1);
		}
		encoded = /[%+]/.test(url);
		if (!encoded) return;
	}
	const results = Object.create(null);
	encoded ??= /[%+]/.test(url);
	let keyIndex = url.indexOf("?", 8);
	while (keyIndex !== -1) {
		const nextKeyIndex = url.indexOf("&", keyIndex + 1);
		let valueIndex = url.indexOf("=", keyIndex);
		if (valueIndex > nextKeyIndex && nextKeyIndex !== -1) valueIndex = -1;
		let name = url.slice(keyIndex + 1, valueIndex === -1 ? nextKeyIndex === -1 ? void 0 : nextKeyIndex : valueIndex);
		if (encoded) name = _decodeURI(name);
		keyIndex = nextKeyIndex;
		if (name === "") continue;
		let value;
		if (valueIndex === -1) value = "";
		else {
			value = url.slice(valueIndex + 1, nextKeyIndex === -1 ? void 0 : nextKeyIndex);
			if (encoded) value = _decodeURI(value);
		}
		if (multiple) {
			if (!(results[name] && Array.isArray(results[name]))) results[name] = [];
			results[name].push(value);
		} else results[name] ??= value;
	}
	return key ? results[key] : results;
};
const getQueryParam = _getQueryParam;
const getQueryParams = (url, key) => {
	return _getQueryParam(url, key, true);
};
const decodeURIComponent_ = decodeURIComponent;
//#endregion
//#region node_modules/hono/dist/request.js
var HonoRequest = class {
	/**
	* `.raw` can get the raw Request object.
	*
	* @see {@link https://hono.dev/docs/api/request#raw}
	*
	* @example
	* ```ts
	* // For Cloudflare Workers
	* app.post('/', async (c) => {
	*   const metadata = c.req.raw.cf?.hostMetadata?
	*   ...
	* })
	* ```
	*/
	raw;
	#validatedData;
	#matchResult;
	routeIndex = 0;
	/**
	* `.path` can get the pathname of the request.
	*
	* @see {@link https://hono.dev/docs/api/request#path}
	*
	* @example
	* ```ts
	* app.get('/about/me', (c) => {
	*   const pathname = c.req.path // `/about/me`
	* })
	* ```
	*/
	path;
	bodyCache = {};
	constructor(request, path = "/", matchResult = [[]]) {
		this.raw = request;
		this.path = path;
		this.#matchResult = matchResult;
	}
	param(key) {
		return key ? this.#getDecodedParam(key) : this.#getAllDecodedParams();
	}
	#getDecodedParam(key) {
		const paramKey = this.#matchResult[0][this.routeIndex]?.[1][key];
		const param = this.#getParamValue(paramKey);
		return param && tryDecodeURIComponent(param);
	}
	#getAllDecodedParams() {
		const decoded = {};
		const keys = Object.keys(this.#matchResult[0][this.routeIndex]?.[1] ?? {});
		for (const key of keys) {
			const value = this.#getParamValue(this.#matchResult[0][this.routeIndex][1][key]);
			if (value !== void 0) decoded[key] = tryDecodeURIComponent(value);
		}
		return decoded;
	}
	#getParamValue(paramKey) {
		return this.#matchResult[1] ? this.#matchResult[1][paramKey] : paramKey;
	}
	query(key) {
		return getQueryParam(this.url, key);
	}
	queries(key) {
		return getQueryParams(this.url, key);
	}
	header(name) {
		if (name) return this.raw.headers.get(name) ?? void 0;
		const headerData = Object.create(null);
		this.raw.headers.forEach((value, key) => {
			headerData[key] = value;
		});
		return headerData;
	}
	async parseBody(options) {
		return parseBody(this, options);
	}
	#cachedBody = (key) => {
		const { bodyCache, raw } = this;
		const cachedBody = bodyCache[key];
		if (cachedBody) return cachedBody;
		for (const anyCachedKey in bodyCache) return bodyCache[anyCachedKey].then((body) => {
			if (anyCachedKey === "json") body = JSON.stringify(body);
			const contentType = anyCachedKey === "formData" ? void 0 : raw.headers.get("content-type");
			return new Response(body, { headers: contentType ? { "Content-Type": contentType } : void 0 })[key]();
		});
		return bodyCache[key] = raw[key]();
	};
	/**
	* `.json()` can parse Request body of type `application/json`
	*
	* @see {@link https://hono.dev/docs/api/request#json}
	*
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.json()
	* })
	* ```
	*/
	json() {
		return this.#cachedBody("text").then((text) => JSON.parse(text));
	}
	/**
	* `.text()` can parse Request body of type `text/plain`
	*
	* @see {@link https://hono.dev/docs/api/request#text}
	*
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.text()
	* })
	* ```
	*/
	text() {
		return this.#cachedBody("text");
	}
	/**
	* `.arrayBuffer()` parse Request body as an `ArrayBuffer`
	*
	* @see {@link https://hono.dev/docs/api/request#arraybuffer}
	*
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.arrayBuffer()
	* })
	* ```
	*/
	arrayBuffer() {
		return this.#cachedBody("arrayBuffer");
	}
	/**
	* `.bytes()` parses the request body as a `Uint8Array`.
	*
	* @see {@link https://hono.dev/docs/api/request#bytes}
	*
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.bytes()
	* })
	* ```
	*/
	bytes() {
		return this.#cachedBody("arrayBuffer").then((buffer) => new Uint8Array(buffer));
	}
	/**
	* Parses the request body as a `Blob`.
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.blob();
	* });
	* ```
	* @see https://hono.dev/docs/api/request#blob
	*/
	blob() {
		return this.#cachedBody("blob");
	}
	/**
	* Parses the request body as `FormData`.
	* @example
	* ```ts
	* app.post('/entry', async (c) => {
	*   const body = await c.req.formData();
	* });
	* ```
	* @see https://hono.dev/docs/api/request#formdata
	*/
	formData() {
		return this.#cachedBody("formData");
	}
	/**
	* Adds validated data to the request.
	*
	* @param target - The target of the validation.
	* @param data - The validated data to add.
	*/
	addValidatedData(target, data) {
		(this.#validatedData ??= {})[target] = data;
	}
	valid(target) {
		return this.#validatedData?.[target];
	}
	/**
	* `.url` can get the request url strings.
	*
	* @see {@link https://hono.dev/docs/api/request#url}
	*
	* @example
	* ```ts
	* app.get('/about/me', (c) => {
	*   const url = c.req.url // `http://localhost:8787/about/me`
	*   ...
	* })
	* ```
	*/
	get url() {
		return this.raw.url;
	}
	/**
	* `.method` can get the method name of the request.
	*
	* @see {@link https://hono.dev/docs/api/request#method}
	*
	* @example
	* ```ts
	* app.get('/about/me', (c) => {
	*   const method = c.req.method // `GET`
	* })
	* ```
	*/
	get method() {
		return this.raw.method;
	}
	get [GET_MATCH_RESULT]() {
		return this.#matchResult;
	}
	/**
	* `.matchedRoutes` can return a matched route in the handler
	*
	* @deprecated
	*
	* Use matchedRoutes helper defined in "hono/route" instead.
	*
	* @see {@link https://hono.dev/docs/api/request#matchedroutes}
	*
	* @example
	* ```ts
	* app.use('*', async function logger(c, next) {
	*   await next()
	*   c.req.matchedRoutes.forEach(({ handler, method, path }, i) => {
	*     const name = handler.name || (handler.length < 2 ? '[handler]' : '[middleware]')
	*     console.log(
	*       method,
	*       ' ',
	*       path,
	*       ' '.repeat(Math.max(10 - path.length, 0)),
	*       name,
	*       i === c.req.routeIndex ? '<- respond from here' : ''
	*     )
	*   })
	* })
	* ```
	*/
	get matchedRoutes() {
		return this.#matchResult[0].map(([[, route]]) => route);
	}
	/**
	* `.routePath` can retrieve the path registered within the handler
	*
	* @deprecated
	*
	* Use routePath helper defined in "hono/route" instead.
	*
	* @see {@link https://hono.dev/docs/api/request#routepath}
	*
	* @example
	* ```ts
	* app.get('/posts/:id', (c) => {
	*   return c.json({ path: c.req.routePath })
	* })
	* ```
	*/
	get routePath() {
		return this.#matchResult[0].map(([[, route]]) => route)[this.routeIndex].path;
	}
};
//#endregion
//#region node_modules/hono/dist/utils/html.js
/**
* @module
* HTML utility.
*/
const HtmlEscapedCallbackPhase = {
	Stringify: 1,
	BeforeStream: 2,
	Stream: 3
};
const raw = (value, callbacks) => {
	const escapedString = new String(value);
	escapedString.isEscaped = true;
	escapedString.callbacks = callbacks;
	return escapedString;
};
const escapeRe = /[&<>'"]/;
const stringBufferToString = async (buffer, callbacks) => {
	let str = "";
	callbacks ||= [];
	const resolvedBuffer = await Promise.all(buffer);
	for (let i = resolvedBuffer.length - 1;; i--) {
		str += resolvedBuffer[i];
		i--;
		if (i < 0) break;
		let r = resolvedBuffer[i];
		if (r == null || typeof r === "boolean") continue;
		if (typeof r === "number") {
			str += r;
			continue;
		}
		if (typeof r === "object") callbacks.push(...r.callbacks || []);
		const isEscaped = r.isEscaped;
		r = await (typeof r === "object" ? r.toString() : r);
		if (typeof r === "object") callbacks.push(...r.callbacks || []);
		if (r.isEscaped ?? isEscaped) str += r;
		else {
			const buf = [str];
			escapeToBuffer(r, buf);
			str = buf[0];
		}
	}
	return raw(str, callbacks);
};
const escapeToBuffer = (str, buffer) => {
	const match = str.search(escapeRe);
	if (match === -1) {
		buffer[0] += str;
		return;
	}
	let escape;
	let index;
	let lastIndex = 0;
	for (index = match; index < str.length; index++) {
		switch (str.charCodeAt(index)) {
			case 34:
				escape = "&quot;";
				break;
			case 39:
				escape = "&#39;";
				break;
			case 38:
				escape = "&amp;";
				break;
			case 60:
				escape = "&lt;";
				break;
			case 62:
				escape = "&gt;";
				break;
			default: continue;
		}
		buffer[0] += str.substring(lastIndex, index) + escape;
		lastIndex = index + 1;
	}
	buffer[0] += str.substring(lastIndex, index);
};
const resolveCallbackSync = (str) => {
	const callbacks = str.callbacks;
	if (!callbacks?.length) return str;
	const buffer = [str];
	const context = {};
	callbacks.forEach((c) => c({
		phase: HtmlEscapedCallbackPhase.Stringify,
		buffer,
		context
	}));
	return buffer[0];
};
const resolveCallback = async (str, phase, preserveCallbacks, context, buffer) => {
	if (typeof str === "object" && !(str instanceof String)) {
		if (!(str instanceof Promise)) str = str.toString();
		if (str instanceof Promise) str = await str;
	}
	const callbacks = str.callbacks;
	if (!callbacks?.length) return Promise.resolve(str);
	if (buffer) buffer[0] += str;
	else buffer = [str];
	const resStr = Promise.all(callbacks.map((c) => c({
		phase,
		buffer,
		context
	}))).then((res) => Promise.all(res.filter(Boolean).map((str) => resolveCallback(str, phase, false, context, buffer))).then(() => buffer[0]));
	if (preserveCallbacks) return raw(await resStr, callbacks);
	else return resStr;
};
//#endregion
//#region node_modules/hono/dist/context.js
const TEXT_PLAIN = "text/plain; charset=UTF-8";
const setDefaultContentType = (contentType, headers) => {
	return {
		"Content-Type": contentType,
		...headers
	};
};
const createResponseInstance = (body, init) => new Response(body, init);
var Context = class {
	#rawRequest;
	#req;
	/**
	* `.env` can get bindings (environment variables, secrets, KV namespaces, D1 database, R2 bucket etc.) in Cloudflare Workers.
	*
	* @see {@link https://hono.dev/docs/api/context#env}
	*
	* @example
	* ```ts
	* // Environment object for Cloudflare Workers
	* app.get('*', async c => {
	*   const counter = c.env.COUNTER
	* })
	* ```
	*/
	env = {};
	#var;
	finalized = false;
	/**
	* `.error` can get the error object from the middleware if the Handler throws an error.
	*
	* @see {@link https://hono.dev/docs/api/context#error}
	*
	* @example
	* ```ts
	* app.use('*', async (c, next) => {
	*   await next()
	*   if (c.error) {
	*     // do something...
	*   }
	* })
	* ```
	*/
	error;
	#status;
	#executionCtx;
	#res;
	#layout;
	#renderer;
	#notFoundHandler;
	#preparedHeaders;
	#matchResult;
	#path;
	/**
	* Creates an instance of the Context class.
	*
	* @param req - The Request object.
	* @param options - Optional configuration options for the context.
	*/
	constructor(req, options) {
		this.#rawRequest = req;
		if (options) {
			this.#executionCtx = options.executionCtx;
			this.env = options.env;
			this.#notFoundHandler = options.notFoundHandler;
			this.#path = options.path;
			this.#matchResult = options.matchResult;
		}
	}
	/**
	* `.req` is the instance of {@link HonoRequest}.
	*/
	get req() {
		this.#req ??= new HonoRequest(this.#rawRequest, this.#path, this.#matchResult);
		return this.#req;
	}
	/**
	* @see {@link https://hono.dev/docs/api/context#event}
	* The FetchEvent associated with the current request.
	*
	* @throws Will throw an error if the context does not have a FetchEvent.
	*/
	get event() {
		if (this.#executionCtx && "respondWith" in this.#executionCtx) return this.#executionCtx;
		else throw Error("This context has no FetchEvent");
	}
	/**
	* @see {@link https://hono.dev/docs/api/context#executionctx}
	* The ExecutionContext associated with the current request.
	*
	* @throws Will throw an error if the context does not have an ExecutionContext.
	*/
	get executionCtx() {
		if (this.#executionCtx) return this.#executionCtx;
		else throw Error("This context has no ExecutionContext");
	}
	/**
	* @see {@link https://hono.dev/docs/api/context#res}
	* The Response object for the current request.
	*/
	get res() {
		return this.#res ||= createResponseInstance(null, { headers: this.#preparedHeaders ??= new Headers() });
	}
	/**
	* Sets the Response object for the current request.
	*
	* @param _res - The Response object to set.
	*/
	set res(_res) {
		if (this.#res && _res) {
			_res = createResponseInstance(_res.body, _res);
			for (const [k, v] of this.#res.headers.entries()) {
				if (k === "content-type") continue;
				if (k === "set-cookie") {
					const cookies = this.#res.headers.getSetCookie();
					_res.headers.delete("set-cookie");
					for (const cookie of cookies) _res.headers.append("set-cookie", cookie);
				} else _res.headers.set(k, v);
			}
		}
		this.#res = _res;
		this.finalized = true;
	}
	/**
	* `.render()` can create a response within a layout.
	*
	* @see {@link https://hono.dev/docs/api/context#render-setrenderer}
	*
	* @example
	* ```ts
	* app.get('/', (c) => {
	*   return c.render('Hello!')
	* })
	* ```
	*/
	render = (...args) => {
		this.#renderer ??= (content) => this.html(content);
		return this.#renderer(...args);
	};
	/**
	* Sets the layout for the response.
	*
	* @param layout - The layout to set.
	* @returns The layout function.
	*/
	setLayout = (layout) => this.#layout = layout;
	/**
	* Gets the current layout for the response.
	*
	* @returns The current layout function.
	*/
	getLayout = () => this.#layout;
	/**
	* `.setRenderer()` can set the layout in the custom middleware.
	*
	* @see {@link https://hono.dev/docs/api/context#render-setrenderer}
	*
	* @example
	* ```tsx
	* app.use('*', async (c, next) => {
	*   c.setRenderer((content) => {
	*     return c.html(
	*       <html>
	*         <body>
	*           <p>{content}</p>
	*         </body>
	*       </html>
	*     )
	*   })
	*   await next()
	* })
	* ```
	*/
	setRenderer = (renderer) => {
		this.#renderer = renderer;
	};
	/**
	* `.header()` can set headers.
	*
	* @see {@link https://hono.dev/docs/api/context#header}
	*
	* @example
	* ```ts
	* app.get('/welcome', (c) => {
	*   // Set headers
	*   c.header('X-Message', 'Hello!')
	*   c.header('Content-Type', 'text/plain')
	*
	*   // Append multiple headers using the append option (e.g. Vary)
	*   c.header('Vary', 'Accept-Encoding', { append: true })
	*   c.header('Vary', 'User-Agent', { append: true })
	*
	*   return c.body('Thank you for coming')
	* })
	* ```
	*/
	header = (name, value, options) => {
		if (this.finalized && !this.#res.bodyUsed) this.#res = createResponseInstance(this.#res.body, this.#res);
		const headers = this.#res ? this.#res.headers : this.#preparedHeaders ??= new Headers();
		if (value === void 0) headers.delete(name);
		else if (options?.append) headers.append(name, value);
		else headers.set(name, value);
	};
	status = (status) => {
		this.#status = status;
	};
	/**
	* `.set()` can set the value specified by the key.
	*
	* @see {@link https://hono.dev/docs/api/context#set-get}
	*
	* @example
	* ```ts
	* app.use('*', async (c, next) => {
	*   c.set('message', 'Hono is hot!!')
	*   await next()
	* })
	* ```
	*/
	set = (key, value) => {
		this.#var ??= /* @__PURE__ */ new Map();
		this.#var.set(key, value);
	};
	/**
	* `.get()` can use the value specified by the key.
	*
	* @see {@link https://hono.dev/docs/api/context#set-get}
	*
	* @example
	* ```ts
	* app.get('/', (c) => {
	*   const message = c.get('message')
	*   return c.text(`The message is "${message}"`)
	* })
	* ```
	*/
	get = (key) => {
		return this.#var ? this.#var.get(key) : void 0;
	};
	/**
	* `.var` can access the value of a variable.
	*
	* @see {@link https://hono.dev/docs/api/context#var}
	*
	* @example
	* ```ts
	* const result = c.var.client.oneMethod()
	* ```
	*/
	get var() {
		if (!this.#var) return {};
		return Object.fromEntries(this.#var);
	}
	#newResponse(data, arg, headers) {
		let responseHeaders = this.#res ? new Headers(this.#res.headers) : this.#preparedHeaders;
		if (typeof arg === "object" && arg.headers) {
			responseHeaders ??= new Headers();
			for (const [key, value] of new Headers(arg.headers)) if (key === "set-cookie") responseHeaders.append(key, value);
			else responseHeaders.set(key, value);
		}
		if (headers) {
			if (!responseHeaders) {
				let count = 0;
				for (const k in headers) if (++count > 1 || typeof headers[k] !== "string") {
					responseHeaders = new Headers();
					break;
				}
			}
			if (responseHeaders) for (const k in headers) {
				const v = headers[k];
				if (typeof v === "string") responseHeaders.set(k, v);
				else {
					responseHeaders.delete(k);
					for (const v2 of v) responseHeaders.append(k, v2);
				}
			}
		}
		return createResponseInstance(data, {
			status: typeof arg === "number" ? arg : arg?.status ?? this.#status,
			headers: responseHeaders ?? headers
		});
	}
	newResponse = (...args) => this.#newResponse(...args);
	/**
	* `.body()` can return the HTTP response.
	* You can set headers with `.header()` and set HTTP status code with `.status`.
	* This can also be set in `.text()`, `.json()` and so on.
	*
	* @see {@link https://hono.dev/docs/api/context#body}
	*
	* @example
	* ```ts
	* app.get('/welcome', (c) => {
	*   // Set headers
	*   c.header('X-Message', 'Hello!')
	*   c.header('Content-Type', 'text/plain')
	*   // Set HTTP status code
	*   c.status(201)
	*
	*   // Return the response body
	*   return c.body('Thank you for coming')
	* })
	* ```
	*/
	body = (data, arg, headers) => this.#newResponse(data, arg, headers);
	/**
	* `.text()` can render text as `Content-Type:text/plain`.
	*
	* @see {@link https://hono.dev/docs/api/context#text}
	*
	* @example
	* ```ts
	* app.get('/say', (c) => {
	*   return c.text('Hello!')
	* })
	* ```
	*/
	text = (text, arg, headers) => {
		return !this.#preparedHeaders && !this.#status && !arg && !headers && !this.finalized ? new Response(text) : this.#newResponse(text, arg, setDefaultContentType(TEXT_PLAIN, headers));
	};
	/**
	* `.json()` can render JSON as `Content-Type:application/json`.
	*
	* @see {@link https://hono.dev/docs/api/context#json}
	*
	* @example
	* ```ts
	* app.get('/api', (c) => {
	*   return c.json({ message: 'Hello!' })
	* })
	* ```
	*/
	json = (object, arg, headers) => {
		return this.#newResponse(JSON.stringify(object), arg, setDefaultContentType("application/json", headers));
	};
	html = (html, arg, headers) => {
		const res = (html) => this.#newResponse(html, arg, setDefaultContentType("text/html; charset=UTF-8", headers));
		return typeof html === "object" ? resolveCallback(html, HtmlEscapedCallbackPhase.Stringify, false, {}).then(res) : res(html);
	};
	/**
	* `.redirect()` can Redirect, default status code is 302.
	*
	* @see {@link https://hono.dev/docs/api/context#redirect}
	*
	* @example
	* ```ts
	* app.get('/redirect', (c) => {
	*   return c.redirect('/')
	* })
	* app.get('/redirect-permanently', (c) => {
	*   return c.redirect('/', 301)
	* })
	* ```
	*/
	redirect = (location, status) => {
		const locationString = String(location);
		this.header("Location", !/[^\x00-\xFF]/.test(locationString) ? locationString : encodeURI(locationString));
		return this.newResponse(null, status ?? 302);
	};
	/**
	* `.notFound()` can return the Not Found Response.
	*
	* @see {@link https://hono.dev/docs/api/context#notfound}
	*
	* @example
	* ```ts
	* app.get('/notfound', (c) => {
	*   return c.notFound()
	* })
	* ```
	*/
	notFound = () => {
		this.#notFoundHandler ??= () => createResponseInstance();
		return this.#notFoundHandler(this);
	};
};
//#endregion
//#region node_modules/hono/dist/compose.js
/**
* Compose middleware functions into a single function based on `koa-compose` package.
*
* @template E - The environment type.
*
* @param {[[Function, unknown], unknown][] | [[Function]][]} middleware - An array of middleware functions and their corresponding parameters.
* @param {ErrorHandler<E>} [onError] - An optional error handler function.
* @param {NotFoundHandler<E>} [onNotFound] - An optional not-found handler function.
*
* @returns {(context: Context, next?: Next) => Promise<Context>} - A composed middleware function.
*/
const compose = (middleware, onError, onNotFound) => {
	return (context, next) => {
		let index = -1;
		return dispatch(0);
		/**
		* Dispatch the middleware functions.
		*
		* @param {number} i - The current index in the middleware array.
		*
		* @returns {Promise<Context>} - A promise that resolves to the context.
		*/
		async function dispatch(i) {
			if (i <= index) throw new Error("next() called multiple times");
			index = i;
			let res;
			let isError = false;
			let handler;
			if (middleware[i]) {
				handler = middleware[i][0][0];
				context.req.routeIndex = i;
			} else handler = i === middleware.length && next || void 0;
			if (handler) try {
				res = await handler(context, () => dispatch(i + 1));
			} catch (err) {
				if (err instanceof Error && onError) {
					context.error = err;
					res = await onError(err, context);
					isError = true;
				} else throw err;
			}
			else if (context.finalized === false && onNotFound) res = await onNotFound(context);
			if (res && (context.finalized === false || isError)) context.res = res;
			return context;
		}
	};
};
//#endregion
//#region node_modules/hono/dist/helper/route/index.js
/**
* Get matched routes in the handler
*
* @param {Context} c - The context object
* @returns An array of matched routes
*
* @example
* ```ts
* import { matchedRoutes } from 'hono/route'
*
* app.use('*', async function logger(c, next) {
*   await next()
*   matchedRoutes(c).forEach(({ handler, method, path }, i) => {
*     const name = handler.name || (handler.length < 2 ? '[handler]' : '[middleware]')
*     console.log(
*       method,
*       ' ',
*       path,
*       ' '.repeat(Math.max(10 - path.length, 0)),
*       name,
*       i === c.req.routeIndex ? '<- respond from here' : ''
*     )
*   })
* })
* ```
*/
const matchedRoutes = (c) => c.req[GET_MATCH_RESULT][0].map(([[, route]]) => route);
/**
* Get the route path registered within the handler
*
* @param {Context} c - The context object
* @param {number} index - The index of the route from which to retrieve the path, similar to Array.prototype.at(), where a negative number is the index counted from the end of the matching route. Defaults to the current route index.
* @returns The route path registered within the handler
*
* @example
* ```ts
* import { routePath } from 'hono/route'
*
* app.use('*', (c, next) => {
*   console.log(routePath(c)) // '*'
*   console.log(routePath(c, -1)) // '/posts/:id'
*   return next()
* })
*
* app.get('/posts/:id', (c) => {
*   return c.text(routePath(c)) // '/posts/:id'
* })
* ```
*/
const routePath = (c, index) => matchedRoutes(c).at(index ?? c.req.routeIndex)?.path ?? "";
//#endregion
//#region node_modules/hono/dist/router.js
/**
* Array of supported HTTP methods.
*/
const METHODS = [
	"get",
	"post",
	"put",
	"delete",
	"options",
	"patch",
	"query"
];
/**
* Error message indicating that a route cannot be added because the matcher is already built.
*/
const MESSAGE_MATCHER_IS_ALREADY_BUILT = "Can not add a route since the matcher is already built.";
/**
* Error class representing an unsupported path error.
*/
var UnsupportedPathError = class extends Error {};
//#endregion
//#region node_modules/hono/dist/utils/constants.js
/**
* Constant used to mark a composed handler.
*/
const COMPOSED_HANDLER = "__COMPOSED_HANDLER";
//#endregion
//#region node_modules/hono/dist/utils/mount.js
const countTrailingSlashes = (path) => {
	let index = path.length;
	while (index > 0 && path.charCodeAt(index - 1) === 47) index--;
	return path.length - index;
};
const getPathPrefixLength = (c, pathPrefix, routePath) => {
	if (!/[:*]/.test(pathPrefix)) return pathPrefix.length;
	const path = c.req.path;
	const matchResult = c.req[GET_MATCH_RESULT];
	const paramNames = /* @__PURE__ */ new Set();
	let length = 0;
	for (const part of splitRoutingPath(pathPrefix)) {
		if (part[0] === ":" && part.endsWith("}?")) throw new Error(`mount(): Optional regular expression parameters are not supported in "${routePath}".`);
		const pattern = getPattern(part);
		if (pattern && pattern !== "*") {
			const name = pattern[1];
			if (paramNames.has(name)) throw new Error(`mount(): Duplicate path parameter "${name}" in "${routePath}".`);
			paramNames.add(name);
		}
		if (pattern && pattern !== "*" && pattern[2] !== true) {
			const value = matchResult.length === 2 ? matchResult[1][matchResult[0][c.req.routeIndex][1][pattern[1]]] : matchResult[0][c.req.routeIndex][1][pattern[1]];
			length += value.length + 1;
		} else if (pattern || part.endsWith("*")) {
			const end = path.indexOf("/", length + 1);
			length = end === -1 ? path.length : end;
		} else length += part.length + 1;
	}
	return length;
};
const createMountedRequest = (c, pathPrefix, routePath) => {
	if (/[^/]\*$/.test(routePath)) throw new Error(`mount(): Wildcard must follow "/" in "${routePath}".`);
	const prefixLength = getPathPrefixLength(c, pathPrefix, routePath);
	const path = c.req.path.slice(prefixLength) || "/";
	if (prefixLength > c.req.path.length || path[0] !== "/" || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) throw new HTTPException(400, { message: "Invalid mounted path" });
	const rawUrl = c.req.raw.url;
	if (/^[^/?#]*\/\/[^/?#\\]*[?#\\]/.test(rawUrl)) throw new HTTPException(400, { message: "Invalid mounted path" });
	const rawPathEnd = rawUrl.search(/[?#]/);
	const rawTrailingSlashes = countTrailingSlashes(rawPathEnd === -1 ? rawUrl : rawUrl.slice(0, rawPathEnd));
	if (rawTrailingSlashes > 1 && countTrailingSlashes(c.req.path) === rawTrailingSlashes - 1) throw new HTTPException(400, { message: "Invalid mounted path" });
	const url = new URL(rawUrl);
	url.pathname = path.replace(/[\\\t\n\r]/g, encodeURIComponent);
	if (path.includes("%")) {}
	return new Request(url, c.req.raw);
};
//#endregion
//#region node_modules/hono/dist/hono-base.js
/**
* @module
* This module is the base module for the Hono object.
*/
const notFoundHandler = (c) => {
	return c.text("404 Not Found", 404);
};
const errorHandler$1 = (err, c) => {
	if ("getResponse" in err) {
		const res = err.getResponse();
		return c.newResponse(res.body, res);
	}
	console.error(err);
	return c.text("Internal Server Error", 500);
};
var Hono$1 = class Hono {
	get;
	post;
	put;
	delete;
	options;
	patch;
	query;
	all;
	on;
	use;
	router;
	getPath;
	_basePath = "/";
	#path = "/";
	routes = [];
	constructor(options = {}) {
		[...METHODS, "all"].forEach((method) => {
			this[method] = (args1, ...args) => {
				const methodName = method.toUpperCase();
				if (typeof args1 === "string") this.#path = args1;
				else this.#addRoute(methodName, this.#path, args1);
				args.forEach((handler) => {
					this.#addRoute(methodName, this.#path, handler);
				});
				return this;
			};
		});
		this.on = (method, path, ...handlers) => {
			for (const p of [path].flat()) {
				this.#path = p;
				for (const m of [method].flat()) {
					const methodName = m.toUpperCase();
					for (const handler of handlers) this.#addRoute(methodName, this.#path, handler);
				}
			}
			return this;
		};
		this.use = (arg1, ...handlers) => {
			if (typeof arg1 === "string") this.#path = arg1;
			else {
				this.#path = "*";
				handlers.unshift(arg1);
			}
			handlers.forEach((handler) => {
				this.#addRoute("ALL", this.#path, handler);
			});
			return this;
		};
		const { strict, ...optionsWithoutStrict } = options;
		Object.assign(this, optionsWithoutStrict);
		this.getPath = strict ?? true ? options.getPath ?? getPath : getPathNoStrict;
	}
	#clone() {
		const clone = new Hono({
			router: this.router,
			getPath: this.getPath
		});
		clone.errorHandler = this.errorHandler;
		clone.#notFoundHandler = this.#notFoundHandler;
		clone.routes = this.routes;
		return clone;
	}
	#notFoundHandler = notFoundHandler;
	errorHandler = errorHandler$1;
	/**
	* `.route()` allows grouping other Hono instance in routes.
	*
	* @see {@link https://hono.dev/docs/api/routing#grouping}
	*
	* @param {string} path - base Path
	* @param {Hono} app - other Hono instance
	* @returns {Hono} routed Hono instance
	*
	* @example
	* ```ts
	* const app = new Hono()
	* const app2 = new Hono()
	*
	* app2.get("/user", (c) => c.text("user"))
	* app.route("/api", app2) // GET /api/user
	* ```
	*/
	route(path, app) {
		const subApp = this.basePath(path);
		app.routes.map((r) => {
			let handler;
			if (app.errorHandler === errorHandler$1) handler = r.handler;
			else {
				handler = async (c, next) => (await compose([], app.errorHandler)(c, () => r.handler(c, next))).res;
				handler[COMPOSED_HANDLER] = r.handler;
			}
			subApp.#addRoute(r.method, r.path, handler, r.basePath);
		});
		return this;
	}
	/**
	* `.basePath()` allows base paths to be specified.
	*
	* @see {@link https://hono.dev/docs/api/routing#base-path}
	*
	* @param {string} path - base Path
	* @returns {Hono} changed Hono instance
	*
	* @example
	* ```ts
	* const api = new Hono().basePath('/api')
	* ```
	*/
	basePath(path) {
		const subApp = this.#clone();
		subApp._basePath = mergePath(this._basePath, path);
		return subApp;
	}
	/**
	* `.onError()` handles an error and returns a customized Response.
	*
	* @see {@link https://hono.dev/docs/api/hono#error-handling}
	*
	* @param {ErrorHandler} handler - request Handler for error
	* @returns {Hono} changed Hono instance
	*
	* @example
	* ```ts
	* app.onError((err, c) => {
	*   console.error(`${err}`)
	*   return c.text('Custom Error Message', 500)
	* })
	* ```
	*/
	onError = (handler) => {
		this.errorHandler = handler;
		return this;
	};
	/**
	* `.notFound()` allows you to customize a Not Found Response.
	*
	* @see {@link https://hono.dev/docs/api/hono#not-found}
	*
	* @param {NotFoundHandler} handler - request handler for not-found
	* @returns {Hono} changed Hono instance
	*
	* @example
	* ```ts
	* app.notFound((c) => {
	*   return c.text('Custom 404 Message', 404)
	* })
	* ```
	*/
	notFound = (handler) => {
		this.#notFoundHandler = handler;
		return this;
	};
	/**
	* `.mount()` allows you to mount applications built with other frameworks into your Hono application.
	*
	* @deprecated Use `mount()` from `hono/mount` instead. `.mount()` will be removed in v5.
	*
	* @see {@link https://hono.dev/docs/api/hono#mount}
	*
	* @param {string} path - base Path
	* @param {Function} applicationHandler - other Request Handler
	* @param {MountOptions} [options] - options of `.mount()`
	* @returns {Hono} mounted Hono instance
	* @throws {Error} If automatic request rewriting encounters duplicate path parameter names or an optional regular expression parameter.
	* @throws {HTTPException} With status 400 if automatic request rewriting cannot safely preserve the routed path.
	*
	* @example
	* ```ts
	* import { Router as IttyRouter } from 'itty-router'
	* import { Hono } from 'hono'
	* // Create itty-router application
	* const ittyRouter = IttyRouter()
	* // GET /itty-router/hello
	* ittyRouter.get('/hello', () => new Response('Hello from itty-router'))
	*
	* const app = new Hono()
	* app.mount('/itty-router', ittyRouter.handle)
	* ```
	*
	* @example
	* ```ts
	* const app = new Hono()
	* // Send the request to another application without modification.
	* app.mount('/app', anotherApp, {
	*   replaceRequest: (req) => req,
	* })
	* ```
	*/
	mount(path, applicationHandler, options) {
		let replaceRequest;
		let optionHandler;
		if (options) if (typeof options === "function") optionHandler = options;
		else {
			optionHandler = options.optionHandler;
			if (options.replaceRequest === false) replaceRequest = (request) => request;
			else replaceRequest = options.replaceRequest;
		}
		const getOptions = optionHandler ? (c) => {
			const options = optionHandler(c);
			return Array.isArray(options) ? options : [options];
		} : (c) => {
			let executionContext = void 0;
			try {
				executionContext = c.executionCtx;
			} catch {}
			return [c.env, executionContext];
		};
		const defaultReplaceRequest = (c) => {
			const mountedRoutePath = routePath(c);
			return createMountedRequest(c, mountedRoutePath.replace(/\/?\*$/, ""), mountedRoutePath);
		};
		const handler = async (c, next) => {
			const res = await applicationHandler(replaceRequest ? replaceRequest(c.req.raw) : defaultReplaceRequest(c), ...getOptions(c));
			if (res) return res;
			await next();
		};
		this.#addRoute("ALL", mergePath(path, "*"), handler);
		return this;
	}
	#addRoute(method, path, handler, baseRoutePath) {
		path = mergePath(this._basePath, path);
		const r = {
			basePath: baseRoutePath !== void 0 ? mergePath(this._basePath, baseRoutePath) : this._basePath,
			path,
			method,
			handler
		};
		this.router.add(method, path, [handler, r]);
		this.routes.push(r);
	}
	#handleError(err, c) {
		if (err instanceof Error) return this.errorHandler(err, c);
		throw err;
	}
	#dispatch(request, executionCtx, env, method) {
		if (method === "HEAD") return (async () => new Response(null, await this.#dispatch(request, executionCtx, env, "GET")))();
		const path = this.getPath(request, { env });
		const matchResult = this.router.match(method, path);
		const c = new Context(request, {
			path,
			matchResult,
			env,
			executionCtx,
			notFoundHandler: this.#notFoundHandler
		});
		if (matchResult[0].length === 1) {
			let res;
			try {
				res = matchResult[0][0][0][0](c, async () => {
					c.res = await this.#notFoundHandler(c);
				});
			} catch (err) {
				return this.#handleError(err, c);
			}
			return res instanceof Promise ? res.then((resolved) => resolved || (c.finalized ? c.res : this.#notFoundHandler(c))).catch((err) => this.#handleError(err, c)) : res ?? this.#notFoundHandler(c);
		}
		const composed = compose(matchResult[0], this.errorHandler, this.#notFoundHandler);
		return (async () => {
			try {
				const context = await composed(c);
				if (!context.finalized) throw new Error("Context is not finalized. Did you forget to return a Response object or `await next()`?");
				return context.res;
			} catch (err) {
				return this.#handleError(err, c);
			}
		})();
	}
	/**
	* `.fetch()` will be entry point of your app.
	*
	* @see {@link https://hono.dev/docs/api/hono#fetch}
	*
	* @param {Request} request - request Object of request
	* @param {Env} env - env Object
	* @param {ExecutionContext} executionCtx - context of execution
	* @returns {Response | Promise<Response>} response of request
	*
	*/
	fetch = (request, ...rest) => {
		return this.#dispatch(request, rest[1], rest[0], request.method);
	};
	/**
	* `.request()` is a useful method for testing.
	* You can pass a URL or pathname to send a GET request.
	* app will return a Response object.
	* ```ts
	* test('GET /hello is ok', async () => {
	*   const res = await app.request('/hello')
	*   expect(res.status).toBe(200)
	* })
	* ```
	* @see https://hono.dev/docs/api/hono#request
	*/
	request = (input, requestInit, Env, executionCtx) => {
		if (input instanceof Request) return this.fetch(requestInit ? new Request(input, requestInit) : input, Env, executionCtx);
		input = input.toString();
		return this.fetch(new Request(/^https?:\/\//.test(input) ? input : `http://localhost${mergePath("/", input)}`, requestInit), Env, executionCtx);
	};
	/**
	* `.fire()` automatically adds a global fetch event listener.
	* This can be useful for environments that adhere to the Service Worker API, such as non-ES module Cloudflare Workers.
	* @deprecated
	* Use `fire` from `hono/service-worker` instead.
	* ```ts
	* import { Hono } from 'hono'
	* import { fire } from 'hono/service-worker'
	*
	* const app = new Hono()
	* // ...
	* fire(app)
	* ```
	* @see https://hono.dev/docs/api/hono#fire
	* @see https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
	* @see https://developers.cloudflare.com/workers/reference/migrate-to-module-workers/
	*/
	fire = () => {
		addEventListener("fetch", (event) => {
			event.respondWith(this.#dispatch(event.request, event, void 0, event.request.method));
		});
	};
};
//#endregion
//#region node_modules/hono/dist/router/utils.js
const createNullObject = () => Object.create(null);
//#endregion
//#region node_modules/hono/dist/router/reg-exp-router/matcher.js
const emptyParam = [];
function match(method, path) {
	const matchers = this.buildAllMatchers();
	const match = ((method, path) => {
		const matcher = matchers[method] || matchers["ALL"];
		const staticMatch = matcher[2][path];
		if (staticMatch) return staticMatch;
		const match = path.match(matcher[0]);
		if (!match) return [[], emptyParam];
		const index = match.indexOf("", 1);
		return [matcher[1][index], match];
	});
	this.match = match;
	return match(method, path);
}
//#endregion
//#region node_modules/hono/dist/router/reg-exp-router/node.js
const LABEL_REG_EXP_STR = "[^/]+";
const ONLY_WILDCARD_REG_EXP_STR = "[^]*";
const TAIL_WILDCARD_REG_EXP_STR = "(?:|/[^]*)";
const PATH_ERROR = Symbol();
const regExpMetaChars = /* @__PURE__ */ new Set(".\\+*[^]$()");
/**
* Sort order:
* 1. literal
* 2. special pattern (e.g. :label{[0-9]+})
* 3. common label pattern (e.g. :label)
* 4. wildcard
*/
function compareKey(a, b) {
	if (a.length === 1) return b.length === 1 ? a < b ? -1 : 1 : -1;
	if (b.length === 1) return 1;
	if (a === "[^]*" || a === "(?:|/[^]*)") return b === "[^]*" ? -1 : 1;
	else if (b === "[^]*" || b === "(?:|/[^]*)") return -1;
	if (a === "[^/]+") return 1;
	else if (b === "[^/]+") return -1;
	return a.length === b.length ? a < b ? -1 : 1 : b.length - a.length;
}
var Node$2 = class Node {
	#index;
	#varIndex;
	#children = createNullObject();
	insert(tokens, index, paramMap, context, keys) {
		let node = this;
		for (let i = 0, len = tokens.length; i < len; i++) {
			const token = tokens[i];
			const pattern = token.length === 1 ? token === "*" ? i === len - 1 ? [
				"",
				"",
				ONLY_WILDCARD_REG_EXP_STR
			] : [
				"",
				"",
				LABEL_REG_EXP_STR
			] : null : token === "/*" ? [
				"",
				"",
				TAIL_WILDCARD_REG_EXP_STR
			] : token.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
			let nextNode;
			if (pattern) {
				const name = pattern[1];
				let regexpStr = pattern[2] || "[^/]+";
				if (name && pattern[2]) {
					if (new RegExp(regexpStr).test("")) throw PATH_ERROR;
					regexpStr = regexpStr.replace(/^\((?!\?:)(?=[^)]+\)$)/, "(?:");
					if (/\((?!\?:)/.test(regexpStr)) throw PATH_ERROR;
					if (regexpStr.length === 1 && regExpMetaChars.has(regexpStr)) throw PATH_ERROR;
				}
				keys.push(regexpStr);
				nextNode = node.#children[regexpStr];
				if (!nextNode) {
					if (regexpStr !== "[^]*" && regexpStr !== "(?:|/[^]*)") {
						for (const k in node.#children) if ((regexpStr.length > 1 || k.length > 1) && k !== "[^]*" && k !== "(?:|/[^]*)") throw PATH_ERROR;
					}
					nextNode = node.#children[regexpStr] = new Node();
				}
				if (name !== "") {
					nextNode.#varIndex ??= context.varIndex++;
					paramMap.push([name, nextNode.#varIndex]);
				}
			} else {
				keys.push(token);
				nextNode = node.#children[token];
				if (!nextNode) {
					for (const k in node.#children) if (k.length > 1 && k !== "[^]*" && k !== "(?:|/[^]*)") throw PATH_ERROR;
					nextNode = node.#children[token] = new Node();
				}
			}
			node = nextNode;
		}
		if (node.#index !== void 0) throw PATH_ERROR;
		node.#index = index;
	}
	buildRegExpStr() {
		const strList = Object.keys(this.#children).sort(compareKey).map((k) => {
			const c = this.#children[k];
			const childStr = c.buildRegExpStr();
			return childStr === "" ? "" : (typeof c.#varIndex === "number" ? `(${k})@${c.#varIndex}` : regExpMetaChars.has(k) ? `\\${k}` : k) + childStr;
		}).filter(Boolean);
		if (typeof this.#index === "number" && this.#index !== -1) strList.unshift(`#${this.#index}`);
		if (strList.length === 0) return "";
		if (strList.length === 1) return strList[0];
		return "(?:" + strList.join("|") + ")";
	}
};
//#endregion
//#region node_modules/hono/dist/router/reg-exp-router/trie.js
var Trie = class {
	#context = { varIndex: 0 };
	#root = new Node$2();
	#index = 0;
	paths = createNullObject();
	insert(path, isStatic) {
		const keys = [];
		if (isStatic) {
			this.#root.insert(path.split(""), -1, [], this.#context, keys);
			this.paths[path] = [
				-1,
				[],
				keys
			];
			return;
		}
		const paramAssoc = [];
		const groups = [];
		let markedPath = path;
		for (let i = 0;;) {
			let replaced = false;
			markedPath = markedPath.replace(/\{(?:\{[\d,]+\}|[^}])+\}/g, (m) => {
				const mark = `@\\${i}`;
				groups[i] = [mark, m];
				i++;
				replaced = true;
				return mark;
			});
			if (!replaced) break;
		}
		/**
		*  - pattern (:label, :label{0-9]+}, ...)
		*  - /* wildcard
		*  - character
		*/
		const tokens = markedPath.match(/(?::[^\/]+)|(?:\/\*$)|./gs) || [];
		for (let i = groups.length - 1; i >= 0; i--) {
			const [mark] = groups[i];
			for (let j = tokens.length - 1; j >= 0; j--) if (tokens[j].indexOf(mark) !== -1) {
				tokens[j] = tokens[j].replace(mark, groups[i][1]);
				break;
			}
		}
		this.#root.insert(tokens, this.#index, paramAssoc, this.#context, keys);
		this.paths[path] = [
			this.#index++,
			paramAssoc,
			keys
		];
	}
	buildRegExp() {
		let regexp = this.#root.buildRegExpStr();
		if (regexp === "") return [
			/^$/,
			[],
			[]
		];
		let captureIndex = 0;
		const indexReplacementMap = [];
		const paramReplacementMap = [];
		regexp = regexp.replace(/#(\d+)|@(\d+)|\.\*\$/g, (_, handlerIndex, paramIndex) => {
			if (handlerIndex !== void 0) {
				indexReplacementMap[++captureIndex] = Number(handlerIndex);
				return "$()";
			}
			if (paramIndex !== void 0) {
				paramReplacementMap[Number(paramIndex)] = ++captureIndex;
				return "";
			}
			return "";
		});
		return [
			new RegExp(`^${regexp}`),
			indexReplacementMap,
			paramReplacementMap
		];
	}
};
//#endregion
//#region node_modules/hono/dist/router/reg-exp-router/router.js
function endsWithWildcard(keys) {
	const tail = keys[keys.length - 1];
	return tail === "[^]*" || tail === "(?:|/[^]*)";
}
function covers(wildcard, target) {
	const last = wildcard.length - 1;
	for (let i = 0; i < last; i++) if (wildcard[i] !== target[i]) return false;
	return wildcard[last] === "[^]*" || target.length === last || target[last] === "/";
}
var RegExpRouter = class {
	name = "RegExpRouter";
	#handlers;
	#tries;
	constructor() {
		this.#handlers = { ["ALL"]: [] };
		this.#tries = { ["ALL"]: new Trie() };
	}
	#insertPath(method, path) {
		try {
			this.#tries[method].insert(path, !/\*|\/:/.test(path));
		} catch (e) {
			throw e === PATH_ERROR ? new UnsupportedPathError(path) : e;
		}
	}
	add(method, path, handler) {
		const handlers = this.#handlers;
		if (!handlers) throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
		const tries = this.#tries;
		if (!handlers[method]) {
			tries[method] = new Trie();
			handlers[method] = [...handlers["ALL"]];
			for (const p in tries["ALL"].paths) this.#insertPath(method, p);
		}
		if (path === "/*") path = "*";
		const methods = method === "ALL" ? Object.keys(handlers) : [method];
		const paths = checkOptionalParameter(path) || [path];
		for (const path of paths) for (const m of methods) {
			if (!tries[m].paths[path]) this.#insertPath(m, path);
			handlers[m].push([handler, path]);
		}
	}
	match = match;
	buildAllMatchers() {
		const matchers = createNullObject();
		for (const method of Object.keys(this.#handlers)) matchers[method] = this.#buildMatcher(method);
		this.#handlers = this.#tries = void 0;
		return matchers;
	}
	#buildMatcher(method) {
		const handlers = this.#handlers[method];
		const trie = this.#tries[method];
		const staticMap = createNullObject();
		const handlerData = [];
		const [regexp, indexReplacementMap, paramReplacementMap] = trie.buildRegExp();
		const own = createNullObject();
		const entries = handlers.map(([h, p], i) => {
			(own[p] ??= []).push(i);
			return [h, trie.paths[p][1].reduceRight((map, [key, varIndex]) => {
				map[key] = paramReplacementMap[varIndex];
				return map;
			}, createNullObject())];
		});
		const wildcards = Object.keys(own).filter((p) => endsWithWildcard(trie.paths[p][2]));
		for (const path in trie.paths) {
			const [index, , keys] = trie.paths[path];
			const indexes = [...own[path]];
			for (const p of wildcards) if (p !== path && covers(trie.paths[p][2], keys)) indexes.push(...own[p]);
			const data = indexes.sort((a, b) => a - b).map((i) => entries[i]);
			if (index === -1) {
				const last = Math.max(-1, ...data.flatMap(([, map]) => Object.values(map)));
				staticMap[path] = [data, last === -1 ? emptyParam : path.match(regexp).slice(0, last + 1)];
			} else handlerData[index] = data;
		}
		return [
			regexp,
			indexReplacementMap.map((i) => handlerData[i]),
			staticMap
		];
	}
};
//#endregion
//#region node_modules/hono/dist/router/smart-router/router.js
var SmartRouter = class {
	name = "SmartRouter";
	#routers = [];
	#routes = [];
	constructor(init) {
		this.#routers = init.routers;
	}
	add(method, path, handler) {
		if (!this.#routes) throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
		this.#routes.push([
			method,
			path,
			handler
		]);
	}
	match(method, path) {
		if (!this.#routes) throw new Error("Fatal error");
		const routers = this.#routers;
		const routes = this.#routes;
		const len = routers.length;
		let i = 0;
		let res;
		for (; i < len; i++) {
			const router = routers[i];
			try {
				for (let i = 0, len = routes.length; i < len; i++) router.add(...routes[i]);
				res = router.match(method, path);
			} catch (e) {
				if (e instanceof UnsupportedPathError) continue;
				throw e;
			}
			this.match = router.match.bind(router);
			this.#routers = [router];
			this.#routes = void 0;
			break;
		}
		if (i === len) throw new Error("Fatal error");
		this.name = `SmartRouter + ${this.activeRouter.name}`;
		return res;
	}
	get activeRouter() {
		if (this.#routes || this.#routers.length !== 1) throw new Error("No active router has been determined yet.");
		return this.#routers[0];
	}
};
//#endregion
//#region node_modules/hono/dist/router/trie-router/node.js
const emptyParams = createNullObject();
let order = 0;
var Node$1 = class Node {
	#methods = [];
	#children = createNullObject();
	#patterns = [];
	#pattern;
	#params = emptyParams;
	insert(method, path, handler) {
		let curNode = this;
		const parts = splitRoutingPath(path);
		const possibleKeys = /* @__PURE__ */ new Set();
		let i = 0;
		for (const p of parts) {
			const nextP = parts[++i];
			const pattern = getPattern(p, nextP) || (nextP === void 0 && p && p.indexOf("*") === p.length - 1 ? p : null);
			const isParam = Array.isArray(pattern);
			const key = isParam ? pattern[0] : pattern || p;
			const child = curNode.#children[key] ||= new Node();
			if (pattern && !child.#pattern) {
				child.#pattern = pattern;
				curNode.#patterns.push(child);
			}
			curNode = child;
			if (isParam) possibleKeys.add(pattern[1]);
		}
		curNode.#methods.push({ [method]: {
			handler,
			possibleKeys: [...possibleKeys],
			score: ++order
		} });
	}
	#pushHandlerSets(handlerSets, node, method, nodeParams, params) {
		for (let i = 0, len = node.#methods.length; i < len; i++) {
			const m = node.#methods[i];
			const handlerSet = m[method] || m["ALL"];
			if (handlerSet) {
				handlerSet.params = createNullObject();
				handlerSets.push(handlerSet);
				for (let i = 0, len = handlerSet.possibleKeys.length; i < len; i++) {
					const key = handlerSet.possibleKeys[i];
					handlerSet.params[key] = params?.[key] && !i ? params[key] : nodeParams[key] ?? params?.[key];
				}
			}
		}
	}
	search(method, path) {
		const handlerSets = [];
		this.#params = emptyParams;
		let curNodes = [this];
		const parts = splitPath(path);
		const curNodesQueue = [];
		const len = parts.length;
		let partOffsets = null;
		for (let i = 0; i < len; i++) {
			const part = parts[i];
			const isLast = i === len - 1;
			const tempNodes = [];
			for (let j = 0, len2 = curNodes.length; j < len2; j++) {
				const node = curNodes[j];
				const nextNode = node.#children[part];
				if (nextNode) {
					nextNode.#params = node.#params;
					if (isLast) {
						if (nextNode.#children["*"]) this.#pushHandlerSets(handlerSets, nextNode.#children["*"], method, node.#params);
						this.#pushHandlerSets(handlerSets, nextNode, method, node.#params);
					} else tempNodes.push(nextNode);
				}
				for (const child of node.#patterns) {
					const pattern = child.#pattern;
					const params = node.#params === emptyParams ? {} : { ...node.#params };
					if (typeof pattern === "string") {
						if (pattern === "*" || part.startsWith(pattern.slice(0, -1))) {
							this.#pushHandlerSets(handlerSets, child, method, node.#params);
							if (pattern === "*") {
								child.#params = params;
								tempNodes.push(child);
							}
						}
						continue;
					}
					const [, name, matcher] = pattern;
					if (!part && matcher === true) continue;
					if (matcher !== true) {
						if (!partOffsets) {
							partOffsets = [];
							let offset = path[0] === "/" ? 1 : 0;
							for (let p = 0; p < len; p++) {
								partOffsets[p] = offset;
								offset += parts[p].length + 1;
							}
						}
						const restPathString = path.slice(partOffsets[i]);
						const m = matcher.exec(restPathString);
						if (m) {
							if (!Object.hasOwn(params, name)) params[name] = m[0];
							this.#pushHandlerSets(handlerSets, child, method, node.#params, params);
							if (m[0].length === restPathString.length && child.#children["*"]) this.#pushHandlerSets(handlerSets, child.#children["*"], method, node.#params, params);
							for (const _ in child.#children) {
								child.#params = params;
								const componentCount = m[0].match(/\//g)?.length ?? 0;
								(curNodesQueue[componentCount] ||= []).push(child);
								break;
							}
							continue;
						}
					}
					if (matcher === true || matcher.test(part)) {
						if (!Object.hasOwn(params, name)) params[name] = part;
						if (isLast) {
							this.#pushHandlerSets(handlerSets, child, method, params, node.#params);
							if (child.#children["*"]) this.#pushHandlerSets(handlerSets, child.#children["*"], method, params, node.#params);
						} else {
							child.#params = params;
							tempNodes.push(child);
						}
					}
				}
			}
			const shifted = curNodesQueue.shift();
			curNodes = shifted ? tempNodes.concat(shifted) : tempNodes;
		}
		if (handlerSets[1]) handlerSets.sort((a, b) => {
			return a.score - b.score;
		});
		return [handlerSets.map(({ handler, params }) => [handler, params])];
	}
};
//#endregion
//#region node_modules/hono/dist/router/trie-router/router.js
var TrieRouter = class {
	name = "TrieRouter";
	#node = new Node$1();
	add(method, path, handler) {
		for (const result of checkOptionalParameter(path) || [path]) this.#node.insert(method, result, handler);
	}
	match(method, path) {
		return this.#node.search(method, path);
	}
};
//#endregion
//#region node_modules/hono/dist/hono.js
/**
* The Hono class extends the functionality of the HonoBase class.
* It sets up routing and allows for custom options to be passed.
*
* @template E - The environment type.
* @template S - The schema type.
* @template BasePath - The base path type.
*/
var Hono = class extends Hono$1 {
	/**
	* Creates an instance of the Hono class.
	*
	* @param options - Optional configuration options for the Hono instance.
	*/
	constructor(options = {}) {
		super(options);
		this.router = options.router ?? new SmartRouter({ routers: [new RegExpRouter(), new TrieRouter()] });
	}
};
//#endregion
//#region node_modules/hono/dist/helper/html/index.js
/**
* @module
* html Helper for Hono.
*/
const html = (strings, ...values) => {
	const buffer = [""];
	for (let i = 0, len = strings.length - 1; i < len; i++) {
		buffer[0] += strings[i];
		const children = Array.isArray(values[i]) ? values[i].flat(Infinity) : [values[i]];
		for (let i = 0, len = children.length; i < len; i++) {
			const child = children[i];
			if (typeof child === "string") escapeToBuffer(child, buffer);
			else if (typeof child === "number") buffer[0] += child;
			else if (typeof child === "boolean" || child === null || child === void 0) continue;
			else if (typeof child === "object" && child.isEscaped) if (child.callbacks) buffer.unshift("", child);
			else {
				const tmp = child.toString();
				if (tmp instanceof Promise) buffer.unshift("", tmp);
				else buffer[0] += tmp;
			}
			else if (child instanceof Promise) buffer.unshift("", child);
			else escapeToBuffer(child.toString(), buffer);
		}
	}
	buffer[0] += strings.at(-1);
	return buffer.length === 1 ? "callbacks" in buffer ? raw(resolveCallbackSync(raw(buffer[0], buffer.callbacks))) : raw(buffer[0]) : stringBufferToString(buffer, buffer.callbacks);
};
//#endregion
//#region node_modules/@hono/swagger-ui/dist/index.js
const RENDER_TYPE = {
	STRING_ARRAY: "string_array",
	STRING: "string",
	JSON_STRING: "json_string",
	RAW: "raw"
};
const RENDER_TYPE_MAP = {
	configUrl: RENDER_TYPE.STRING,
	deepLinking: RENDER_TYPE.RAW,
	presets: RENDER_TYPE.STRING_ARRAY,
	plugins: RENDER_TYPE.STRING_ARRAY,
	spec: RENDER_TYPE.JSON_STRING,
	url: RENDER_TYPE.STRING,
	urls: RENDER_TYPE.JSON_STRING,
	layout: RENDER_TYPE.STRING,
	docExpansion: RENDER_TYPE.STRING,
	maxDisplayedTags: RENDER_TYPE.RAW,
	operationsSorter: RENDER_TYPE.RAW,
	requestInterceptor: RENDER_TYPE.RAW,
	responseInterceptor: RENDER_TYPE.RAW,
	persistAuthorization: RENDER_TYPE.RAW,
	defaultModelsExpandDepth: RENDER_TYPE.RAW,
	defaultModelExpandDepth: RENDER_TYPE.RAW,
	defaultModelRendering: RENDER_TYPE.STRING,
	displayRequestDuration: RENDER_TYPE.RAW,
	filter: RENDER_TYPE.RAW,
	showExtensions: RENDER_TYPE.RAW,
	showCommonExtensions: RENDER_TYPE.RAW,
	queryConfigEnabled: RENDER_TYPE.RAW,
	displayOperationId: RENDER_TYPE.RAW,
	tagsSorter: RENDER_TYPE.RAW,
	onComplete: RENDER_TYPE.RAW,
	syntaxHighlight: RENDER_TYPE.JSON_STRING,
	tryItOutEnabled: RENDER_TYPE.RAW,
	requestSnippetsEnabled: RENDER_TYPE.RAW,
	requestSnippets: RENDER_TYPE.JSON_STRING,
	oauth2RedirectUrl: RENDER_TYPE.STRING,
	showMutabledRequest: RENDER_TYPE.RAW,
	request: RENDER_TYPE.JSON_STRING,
	supportedSubmitMethods: RENDER_TYPE.JSON_STRING,
	validatorUrl: RENDER_TYPE.STRING,
	withCredentials: RENDER_TYPE.RAW,
	modelPropertyMacro: RENDER_TYPE.RAW,
	parameterMacro: RENDER_TYPE.RAW
};
const renderSwaggerUIOptions = (options) => {
	return Object.entries(options).map(([k, v]) => {
		const key = k;
		if (!RENDER_TYPE_MAP[key] || v === void 0) return "";
		switch (RENDER_TYPE_MAP[key]) {
			case RENDER_TYPE.STRING: return `${key}: '${v}'`;
			case RENDER_TYPE.STRING_ARRAY:
				if (!Array.isArray(v)) return "";
				return `${key}: [${v.map((ve) => `${ve}`).join(",")}]`;
			case RENDER_TYPE.JSON_STRING: return `${key}: ${JSON.stringify(v)}`;
			case RENDER_TYPE.RAW: return `${key}: ${v}`;
			default: return "";
		}
	}).filter((item) => item !== "").join(",");
};
const remoteAssets = ({ version }) => {
	const url = `https://cdn.jsdelivr.net/npm/swagger-ui-dist${version !== void 0 ? `@${version}` : ""}`;
	return {
		css: [`${url}/swagger-ui.css`],
		js: [`${url}/swagger-ui-bundle.js`]
	};
};
const SwaggerUI = (options) => {
	const asset = remoteAssets({ version: options?.version });
	delete options.version;
	if (options.manuallySwaggerUIHtml) return options.manuallySwaggerUIHtml(asset);
	const optionsStrings = renderSwaggerUIOptions(options);
	return `
    <div>
      <div id="swagger-ui"></div>
      ${asset.css.map((url) => html`<link rel="stylesheet" href="${url}" />`)}
      ${asset.js.map((url) => html`<script src="${url}" crossorigin="anonymous"><\/script>`)}
      <script>
        window.onload = () => {
          window.ui = SwaggerUIBundle({
            dom_id: '#swagger-ui',${optionsStrings},
          })
        }
      <\/script>
    </div>
  `;
};
const middleware = (options) => async (c) => {
	const title = options?.title ?? "SwaggerUI";
	return c.html(`
      <!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="description" content="SwaggerUI" />
          <title>${title}</title>
        </head>
        <body>
          ${SwaggerUI(options)}
        </body>
      </html>
    `);
};
//#endregion
//#region node_modules/drizzle-orm/entity.js
const entityKind = Symbol.for("drizzle:entityKind");
function is(value, type) {
	if (!value || typeof value !== "object") return false;
	if (value instanceof type) return true;
	if (!Object.prototype.hasOwnProperty.call(type, entityKind)) throw new Error(`Class "${type.name ?? "<unknown>"}" doesn't look like a Drizzle entity. If this is incorrect and the class is provided by Drizzle, please report this as a bug.`);
	let cls = Object.getPrototypeOf(value).constructor;
	if (cls) while (cls) {
		if (entityKind in cls && cls[entityKind] === type[entityKind]) return true;
		cls = Object.getPrototypeOf(cls);
	}
	return false;
}
//#endregion
//#region node_modules/drizzle-orm/logger.js
var ConsoleLogWriter = class {
	static [entityKind] = "ConsoleLogWriter";
	write(message) {
		console.log(message);
	}
};
var DefaultLogger = class {
	static [entityKind] = "DefaultLogger";
	writer;
	constructor(config) {
		this.writer = config?.writer ?? new ConsoleLogWriter();
	}
	logQuery(query, params) {
		const stringifiedParams = params.map((p) => {
			try {
				return JSON.stringify(p);
			} catch {
				return String(p);
			}
		});
		const paramsStr = stringifiedParams.length ? ` -- params: [${stringifiedParams.join(", ")}]` : "";
		this.writer.write(`Query: ${query}${paramsStr}`);
	}
};
var NoopLogger = class {
	static [entityKind] = "NoopLogger";
	logQuery() {}
};
//#endregion
//#region node_modules/drizzle-orm/table.utils.js
const TableName = Symbol.for("drizzle:Name");
//#endregion
//#region node_modules/drizzle-orm/table.js
const Schema = Symbol.for("drizzle:Schema");
const Columns = Symbol.for("drizzle:Columns");
const ExtraConfigColumns = Symbol.for("drizzle:ExtraConfigColumns");
const OriginalName = Symbol.for("drizzle:OriginalName");
const BaseName = Symbol.for("drizzle:BaseName");
const IsAlias = Symbol.for("drizzle:IsAlias");
const ExtraConfigBuilder = Symbol.for("drizzle:ExtraConfigBuilder");
const IsDrizzleTable = Symbol.for("drizzle:IsDrizzleTable");
var Table = class {
	static [entityKind] = "Table";
	/** @internal */
	static Symbol = {
		Name: TableName,
		Schema,
		OriginalName,
		Columns,
		ExtraConfigColumns,
		BaseName,
		IsAlias,
		ExtraConfigBuilder
	};
	/**
	* @internal
	* Can be changed if the table is aliased.
	*/
	[TableName];
	/**
	* @internal
	* Used to store the original name of the table, before any aliasing.
	*/
	[OriginalName];
	/** @internal */
	[Schema];
	/** @internal */
	[Columns];
	/** @internal */
	[ExtraConfigColumns];
	/**
	*  @internal
	* Used to store the table name before the transformation via the `tableCreator` functions.
	*/
	[BaseName];
	/** @internal */
	[IsAlias] = false;
	/** @internal */
	[IsDrizzleTable] = true;
	/** @internal */
	[ExtraConfigBuilder] = void 0;
	constructor(name, schema, baseName) {
		this[TableName] = this[OriginalName] = name;
		this[Schema] = schema;
		this[BaseName] = baseName;
	}
};
function getTableName(table) {
	return table[TableName];
}
function getTableUniqueName(table) {
	return `${table[Schema] ?? "public"}.${table[TableName]}`;
}
//#endregion
//#region node_modules/drizzle-orm/column.js
var Column = class {
	constructor(table, config) {
		this.table = table;
		this.config = config;
		this.name = config.name;
		this.keyAsName = config.keyAsName;
		this.notNull = config.notNull;
		this.default = config.default;
		this.defaultFn = config.defaultFn;
		this.onUpdateFn = config.onUpdateFn;
		this.hasDefault = config.hasDefault;
		this.primary = config.primaryKey;
		this.isUnique = config.isUnique;
		this.uniqueName = config.uniqueName;
		this.uniqueType = config.uniqueType;
		this.dataType = config.dataType;
		this.columnType = config.columnType;
		this.generated = config.generated;
		this.generatedIdentity = config.generatedIdentity;
	}
	static [entityKind] = "Column";
	name;
	keyAsName;
	primary;
	notNull;
	default;
	defaultFn;
	onUpdateFn;
	hasDefault;
	isUnique;
	uniqueName;
	uniqueType;
	dataType;
	columnType;
	enumValues = void 0;
	generated = void 0;
	generatedIdentity = void 0;
	config;
	mapFromDriverValue(value) {
		return value;
	}
	mapToDriverValue(value) {
		return value;
	}
	shouldDisableInsert() {
		return this.config.generated !== void 0 && this.config.generated.type !== "byDefault";
	}
};
//#endregion
//#region node_modules/drizzle-orm/column-builder.js
var ColumnBuilder = class {
	static [entityKind] = "ColumnBuilder";
	config;
	constructor(name, dataType, columnType) {
		this.config = {
			name,
			keyAsName: name === "",
			notNull: false,
			default: void 0,
			hasDefault: false,
			primaryKey: false,
			isUnique: false,
			uniqueName: void 0,
			uniqueType: void 0,
			dataType,
			columnType,
			generated: void 0
		};
	}
	/**
	* Changes the data type of the column. Commonly used with `json` columns. Also, useful for branded types.
	*
	* @example
	* ```ts
	* const users = pgTable('users', {
	* 	id: integer('id').$type<UserId>().primaryKey(),
	* 	details: json('details').$type<UserDetails>().notNull(),
	* });
	* ```
	*/
	$type() {
		return this;
	}
	/**
	* Adds a `not null` clause to the column definition.
	*
	* Affects the `select` model of the table - columns *without* `not null` will be nullable on select.
	*/
	notNull() {
		this.config.notNull = true;
		return this;
	}
	/**
	* Adds a `default <value>` clause to the column definition.
	*
	* Affects the `insert` model of the table - columns *with* `default` are optional on insert.
	*
	* If you need to set a dynamic default value, use {@link $defaultFn} instead.
	*/
	default(value) {
		this.config.default = value;
		this.config.hasDefault = true;
		return this;
	}
	/**
	* Adds a dynamic default value to the column.
	* The function will be called when the row is inserted, and the returned value will be used as the column value.
	*
	* **Note:** This value does not affect the `drizzle-kit` behavior, it is only used at runtime in `drizzle-orm`.
	*/
	$defaultFn(fn) {
		this.config.defaultFn = fn;
		this.config.hasDefault = true;
		return this;
	}
	/**
	* Alias for {@link $defaultFn}.
	*/
	$default = this.$defaultFn;
	/**
	* Adds a dynamic update value to the column.
	* The function will be called when the row is updated, and the returned value will be used as the column value if none is provided.
	* If no `default` (or `$defaultFn`) value is provided, the function will be called when the row is inserted as well, and the returned value will be used as the column value.
	*
	* **Note:** This value does not affect the `drizzle-kit` behavior, it is only used at runtime in `drizzle-orm`.
	*/
	$onUpdateFn(fn) {
		this.config.onUpdateFn = fn;
		this.config.hasDefault = true;
		return this;
	}
	/**
	* Alias for {@link $onUpdateFn}.
	*/
	$onUpdate = this.$onUpdateFn;
	/**
	* Adds a `primary key` clause to the column definition. This implicitly makes the column `not null`.
	*
	* In SQLite, `integer primary key` implicitly makes the column auto-incrementing.
	*/
	primaryKey() {
		this.config.primaryKey = true;
		this.config.notNull = true;
		return this;
	}
	/** @internal Sets the name of the column to the key within the table definition if a name was not given. */
	setName(name) {
		if (this.config.name !== "") return;
		this.config.name = name;
	}
};
//#endregion
//#region node_modules/drizzle-orm/pg-core/columns/enum.js
const isPgEnumSym = Symbol.for("drizzle:isPgEnum");
function isPgEnum(obj) {
	return !!obj && typeof obj === "function" && isPgEnumSym in obj && obj[isPgEnumSym] === true;
}
//#endregion
//#region node_modules/drizzle-orm/subquery.js
var Subquery = class {
	static [entityKind] = "Subquery";
	constructor(sql, fields, alias, isWith = false, usedTables = []) {
		this._ = {
			brand: "Subquery",
			sql,
			selectedFields: fields,
			alias,
			isWith,
			usedTables
		};
	}
};
var WithSubquery = class extends Subquery {
	static [entityKind] = "WithSubquery";
};
//#endregion
//#region node_modules/drizzle-orm/tracing.js
const tracer = { startActiveSpan(name, fn) {
	return fn();
} };
//#endregion
//#region node_modules/drizzle-orm/view-common.js
const ViewBaseConfig = Symbol.for("drizzle:ViewBaseConfig");
//#endregion
//#region node_modules/drizzle-orm/sql/sql.js
function isSQLWrapper(value) {
	return value !== null && value !== void 0 && typeof value.getSQL === "function";
}
function mergeQueries(queries) {
	const result = {
		sql: "",
		params: []
	};
	for (const query of queries) {
		result.sql += query.sql;
		result.params.push(...query.params);
		if (query.typings?.length) {
			if (!result.typings) result.typings = [];
			result.typings.push(...query.typings);
		}
	}
	return result;
}
var StringChunk = class {
	static [entityKind] = "StringChunk";
	value;
	constructor(value) {
		this.value = Array.isArray(value) ? value : [value];
	}
	getSQL() {
		return new SQL([this]);
	}
};
var SQL = class SQL {
	constructor(queryChunks) {
		this.queryChunks = queryChunks;
		for (const chunk of queryChunks) if (is(chunk, Table)) {
			const schemaName = chunk[Table.Symbol.Schema];
			this.usedTables.push(schemaName === void 0 ? chunk[Table.Symbol.Name] : schemaName + "." + chunk[Table.Symbol.Name]);
		}
	}
	static [entityKind] = "SQL";
	/** @internal */
	decoder = noopDecoder;
	shouldInlineParams = false;
	/** @internal */
	usedTables = [];
	append(query) {
		this.queryChunks.push(...query.queryChunks);
		return this;
	}
	toQuery(config) {
		return tracer.startActiveSpan("drizzle.buildSQL", (span) => {
			const query = this.buildQueryFromSourceParams(this.queryChunks, config);
			span?.setAttributes({
				"drizzle.query.text": query.sql,
				"drizzle.query.params": JSON.stringify(query.params)
			});
			return query;
		});
	}
	buildQueryFromSourceParams(chunks, _config) {
		const config = Object.assign({}, _config, {
			inlineParams: _config.inlineParams || this.shouldInlineParams,
			paramStartIndex: _config.paramStartIndex || { value: 0 }
		});
		const { casing, escapeName, escapeParam, prepareTyping, inlineParams, paramStartIndex } = config;
		return mergeQueries(chunks.map((chunk) => {
			if (is(chunk, StringChunk)) return {
				sql: chunk.value.join(""),
				params: []
			};
			if (is(chunk, Name)) return {
				sql: escapeName(chunk.value),
				params: []
			};
			if (chunk === void 0) return {
				sql: "",
				params: []
			};
			if (Array.isArray(chunk)) {
				const result = [new StringChunk("(")];
				for (const [i, p] of chunk.entries()) {
					result.push(p);
					if (i < chunk.length - 1) result.push(new StringChunk(", "));
				}
				result.push(new StringChunk(")"));
				return this.buildQueryFromSourceParams(result, config);
			}
			if (is(chunk, SQL)) return this.buildQueryFromSourceParams(chunk.queryChunks, {
				...config,
				inlineParams: inlineParams || chunk.shouldInlineParams
			});
			if (is(chunk, Table)) {
				const schemaName = chunk[Table.Symbol.Schema];
				const tableName = chunk[Table.Symbol.Name];
				return {
					sql: schemaName === void 0 || chunk[IsAlias] ? escapeName(tableName) : escapeName(schemaName) + "." + escapeName(tableName),
					params: []
				};
			}
			if (is(chunk, Column)) {
				const columnName = casing.getColumnCasing(chunk);
				if (_config.invokeSource === "indexes") return {
					sql: escapeName(columnName),
					params: []
				};
				const schemaName = chunk.table[Table.Symbol.Schema];
				return {
					sql: chunk.table[IsAlias] || schemaName === void 0 ? escapeName(chunk.table[Table.Symbol.Name]) + "." + escapeName(columnName) : escapeName(schemaName) + "." + escapeName(chunk.table[Table.Symbol.Name]) + "." + escapeName(columnName),
					params: []
				};
			}
			if (is(chunk, View)) {
				const schemaName = chunk[ViewBaseConfig].schema;
				const viewName = chunk[ViewBaseConfig].name;
				return {
					sql: schemaName === void 0 || chunk[ViewBaseConfig].isAlias ? escapeName(viewName) : escapeName(schemaName) + "." + escapeName(viewName),
					params: []
				};
			}
			if (is(chunk, Param)) {
				if (is(chunk.value, Placeholder)) return {
					sql: escapeParam(paramStartIndex.value++, chunk),
					params: [chunk],
					typings: ["none"]
				};
				const mappedValue = chunk.value === null ? null : chunk.encoder.mapToDriverValue(chunk.value);
				if (is(mappedValue, SQL)) return this.buildQueryFromSourceParams([mappedValue], config);
				if (inlineParams) return {
					sql: this.mapInlineParam(mappedValue, config),
					params: []
				};
				let typings = ["none"];
				if (prepareTyping) typings = [prepareTyping(chunk.encoder)];
				return {
					sql: escapeParam(paramStartIndex.value++, mappedValue),
					params: [mappedValue],
					typings
				};
			}
			if (is(chunk, Placeholder)) return {
				sql: escapeParam(paramStartIndex.value++, chunk),
				params: [chunk],
				typings: ["none"]
			};
			if (is(chunk, SQL.Aliased) && chunk.fieldAlias !== void 0) return {
				sql: escapeName(chunk.fieldAlias),
				params: []
			};
			if (is(chunk, Subquery)) {
				if (chunk._.isWith) return {
					sql: escapeName(chunk._.alias),
					params: []
				};
				return this.buildQueryFromSourceParams([
					new StringChunk("("),
					chunk._.sql,
					new StringChunk(") "),
					new Name(chunk._.alias)
				], config);
			}
			if (isPgEnum(chunk)) {
				if (chunk.schema) return {
					sql: escapeName(chunk.schema) + "." + escapeName(chunk.enumName),
					params: []
				};
				return {
					sql: escapeName(chunk.enumName),
					params: []
				};
			}
			if (isSQLWrapper(chunk)) {
				if (chunk.shouldOmitSQLParens?.()) return this.buildQueryFromSourceParams([chunk.getSQL()], config);
				return this.buildQueryFromSourceParams([
					new StringChunk("("),
					chunk.getSQL(),
					new StringChunk(")")
				], config);
			}
			if (inlineParams) return {
				sql: this.mapInlineParam(chunk, config),
				params: []
			};
			return {
				sql: escapeParam(paramStartIndex.value++, chunk),
				params: [chunk],
				typings: ["none"]
			};
		}));
	}
	mapInlineParam(chunk, { escapeString }) {
		if (chunk === null) return "null";
		if (typeof chunk === "number" || typeof chunk === "boolean") return chunk.toString();
		if (typeof chunk === "string") return escapeString(chunk);
		if (typeof chunk === "object") {
			const mappedValueAsString = chunk.toString();
			if (mappedValueAsString === "[object Object]") return escapeString(JSON.stringify(chunk));
			return escapeString(mappedValueAsString);
		}
		throw new Error("Unexpected param value: " + chunk);
	}
	getSQL() {
		return this;
	}
	as(alias) {
		if (alias === void 0) return this;
		return new SQL.Aliased(this, alias);
	}
	mapWith(decoder) {
		this.decoder = typeof decoder === "function" ? { mapFromDriverValue: decoder } : decoder;
		return this;
	}
	inlineParams() {
		this.shouldInlineParams = true;
		return this;
	}
	/**
	* This method is used to conditionally include a part of the query.
	*
	* @param condition - Condition to check
	* @returns itself if the condition is `true`, otherwise `undefined`
	*/
	if(condition) {
		return condition ? this : void 0;
	}
};
var Name = class {
	constructor(value) {
		this.value = value;
	}
	static [entityKind] = "Name";
	brand;
	getSQL() {
		return new SQL([this]);
	}
};
function isDriverValueEncoder(value) {
	return typeof value === "object" && value !== null && "mapToDriverValue" in value && typeof value.mapToDriverValue === "function";
}
const noopDecoder = { mapFromDriverValue: (value) => value };
const noopEncoder = { mapToDriverValue: (value) => value };
({
	...noopDecoder,
	...noopEncoder
});
var Param = class {
	/**
	* @param value - Parameter value
	* @param encoder - Encoder to convert the value to a driver parameter
	*/
	constructor(value, encoder = noopEncoder) {
		this.value = value;
		this.encoder = encoder;
	}
	static [entityKind] = "Param";
	brand;
	getSQL() {
		return new SQL([this]);
	}
};
function sql(strings, ...params) {
	const queryChunks = [];
	if (params.length > 0 || strings.length > 0 && strings[0] !== "") queryChunks.push(new StringChunk(strings[0]));
	for (const [paramIndex, param2] of params.entries()) queryChunks.push(param2, new StringChunk(strings[paramIndex + 1]));
	return new SQL(queryChunks);
}
((sql2) => {
	function empty() {
		return new SQL([]);
	}
	sql2.empty = empty;
	function fromList(list) {
		return new SQL(list);
	}
	sql2.fromList = fromList;
	function raw(str) {
		return new SQL([new StringChunk(str)]);
	}
	sql2.raw = raw;
	function join(chunks, separator) {
		const result = [];
		for (const [i, chunk] of chunks.entries()) {
			if (i > 0 && separator !== void 0) result.push(separator);
			result.push(chunk);
		}
		return new SQL(result);
	}
	sql2.join = join;
	function identifier(value) {
		return new Name(value);
	}
	sql2.identifier = identifier;
	function placeholder2(name2) {
		return new Placeholder(name2);
	}
	sql2.placeholder = placeholder2;
	function param2(value, encoder) {
		return new Param(value, encoder);
	}
	sql2.param = param2;
})(sql || (sql = {}));
((SQL2) => {
	class Aliased {
		constructor(sql2, fieldAlias) {
			this.sql = sql2;
			this.fieldAlias = fieldAlias;
		}
		static [entityKind] = "SQL.Aliased";
		/** @internal */
		isSelectionField = false;
		getSQL() {
			return this.sql;
		}
		/** @internal */
		clone() {
			return new Aliased(this.sql, this.fieldAlias);
		}
	}
	SQL2.Aliased = Aliased;
})(SQL || (SQL = {}));
var Placeholder = class {
	constructor(name2) {
		this.name = name2;
	}
	static [entityKind] = "Placeholder";
	getSQL() {
		return new SQL([this]);
	}
};
function fillPlaceholders(params, values) {
	return params.map((p) => {
		if (is(p, Placeholder)) {
			if (!(p.name in values)) throw new Error(`No value for placeholder "${p.name}" was provided`);
			return values[p.name];
		}
		if (is(p, Param) && is(p.value, Placeholder)) {
			if (!(p.value.name in values)) throw new Error(`No value for placeholder "${p.value.name}" was provided`);
			return p.encoder.mapToDriverValue(values[p.value.name]);
		}
		return p;
	});
}
const IsDrizzleView = Symbol.for("drizzle:IsDrizzleView");
var View = class {
	static [entityKind] = "View";
	/** @internal */
	[ViewBaseConfig];
	/** @internal */
	[IsDrizzleView] = true;
	constructor({ name: name2, schema, selectedFields, query }) {
		this[ViewBaseConfig] = {
			name: name2,
			originalName: name2,
			schema,
			selectedFields,
			query,
			isExisting: !query,
			isAlias: false
		};
	}
	getSQL() {
		return new SQL([this]);
	}
};
Column.prototype.getSQL = function() {
	return new SQL([this]);
};
Table.prototype.getSQL = function() {
	return new SQL([this]);
};
Subquery.prototype.getSQL = function() {
	return new SQL([this]);
};
//#endregion
//#region node_modules/drizzle-orm/utils.js
function mapResultRow(columns, row, joinsNotNullableMap) {
	const nullifyMap = {};
	const result = columns.reduce((result2, { path, field }, columnIndex) => {
		let decoder;
		if (is(field, Column)) decoder = field;
		else if (is(field, SQL)) decoder = field.decoder;
		else decoder = field.sql.decoder;
		let node = result2;
		for (const [pathChunkIndex, pathChunk] of path.entries()) if (pathChunkIndex < path.length - 1) {
			if (!(pathChunk in node)) node[pathChunk] = {};
			node = node[pathChunk];
		} else {
			const rawValue = row[columnIndex];
			const value = node[pathChunk] = rawValue === null ? null : decoder.mapFromDriverValue(rawValue);
			if (joinsNotNullableMap && is(field, Column) && path.length === 2) {
				const objectName = path[0];
				if (!(objectName in nullifyMap)) nullifyMap[objectName] = value === null ? getTableName(field.table) : false;
				else if (typeof nullifyMap[objectName] === "string" && nullifyMap[objectName] !== getTableName(field.table)) nullifyMap[objectName] = false;
			}
		}
		return result2;
	}, {});
	if (joinsNotNullableMap && Object.keys(nullifyMap).length > 0) {
		for (const [objectName, tableName] of Object.entries(nullifyMap)) if (typeof tableName === "string" && !joinsNotNullableMap[tableName]) result[objectName] = null;
	}
	return result;
}
function orderSelectedFields(fields, pathPrefix) {
	return Object.entries(fields).reduce((result, [name, field]) => {
		if (typeof name !== "string") return result;
		const newPath = pathPrefix ? [...pathPrefix, name] : [name];
		if (is(field, Column) || is(field, SQL) || is(field, SQL.Aliased)) result.push({
			path: newPath,
			field
		});
		else if (is(field, Table)) result.push(...orderSelectedFields(field[Table.Symbol.Columns], newPath));
		else result.push(...orderSelectedFields(field, newPath));
		return result;
	}, []);
}
function haveSameKeys(left, right) {
	const leftKeys = Object.keys(left);
	const rightKeys = Object.keys(right);
	if (leftKeys.length !== rightKeys.length) return false;
	for (const [index, key] of leftKeys.entries()) if (key !== rightKeys[index]) return false;
	return true;
}
function mapUpdateSet(table, values) {
	const entries = Object.entries(values).filter(([, value]) => value !== void 0).map(([key, value]) => {
		if (is(value, SQL) || is(value, Column)) return [key, value];
		else return [key, new Param(value, table[Table.Symbol.Columns][key])];
	});
	if (entries.length === 0) throw new Error("No values to set");
	return Object.fromEntries(entries);
}
function applyMixins(baseClass, extendedClasses) {
	for (const extendedClass of extendedClasses) for (const name of Object.getOwnPropertyNames(extendedClass.prototype)) {
		if (name === "constructor") continue;
		Object.defineProperty(baseClass.prototype, name, Object.getOwnPropertyDescriptor(extendedClass.prototype, name) || /* @__PURE__ */ Object.create(null));
	}
}
function getTableColumns(table) {
	return table[Table.Symbol.Columns];
}
function getTableLikeName(table) {
	return is(table, Subquery) ? table._.alias : is(table, View) ? table[ViewBaseConfig].name : is(table, SQL) ? void 0 : table[Table.Symbol.IsAlias] ? table[Table.Symbol.Name] : table[Table.Symbol.BaseName];
}
function getColumnNameAndConfig(a, b) {
	return {
		name: typeof a === "string" && a.length > 0 ? a : "",
		config: typeof a === "object" ? a : b
	};
}
function isConfig(data) {
	if (typeof data !== "object" || data === null) return false;
	if (data.constructor.name !== "Object") return false;
	if ("logger" in data) {
		const type = typeof data["logger"];
		if (type !== "boolean" && (type !== "object" || typeof data["logger"]["logQuery"] !== "function") && type !== "undefined") return false;
		return true;
	}
	if ("schema" in data) {
		const type = typeof data["schema"];
		if (type !== "object" && type !== "undefined") return false;
		return true;
	}
	if ("casing" in data) {
		const type = typeof data["casing"];
		if (type !== "string" && type !== "undefined") return false;
		return true;
	}
	if ("mode" in data) {
		if (data["mode"] !== "default" || data["mode"] !== "planetscale" || data["mode"] !== void 0) return false;
		return true;
	}
	if ("connection" in data) {
		const type = typeof data["connection"];
		if (type !== "string" && type !== "object" && type !== "undefined") return false;
		return true;
	}
	if ("client" in data) {
		const type = typeof data["client"];
		if (type !== "object" && type !== "function" && type !== "undefined") return false;
		return true;
	}
	if (Object.keys(data).length === 0) return true;
	return false;
}
const textDecoder = typeof TextDecoder === "undefined" ? null : new TextDecoder();
//#endregion
//#region node_modules/drizzle-orm/pg-core/table.js
const InlineForeignKeys$1 = Symbol.for("drizzle:PgInlineForeignKeys");
const EnableRLS = Symbol.for("drizzle:EnableRLS");
var PgTable = class extends Table {
	static [entityKind] = "PgTable";
	/** @internal */
	static Symbol = Object.assign({}, Table.Symbol, {
		InlineForeignKeys: InlineForeignKeys$1,
		EnableRLS
	});
	/**@internal */
	[InlineForeignKeys$1] = [];
	/** @internal */
	[EnableRLS] = false;
	/** @internal */
	[Table.Symbol.ExtraConfigBuilder] = void 0;
	/** @internal */
	[Table.Symbol.ExtraConfigColumns] = {};
};
//#endregion
//#region node_modules/drizzle-orm/pg-core/primary-keys.js
var PrimaryKeyBuilder = class {
	static [entityKind] = "PgPrimaryKeyBuilder";
	/** @internal */
	columns;
	/** @internal */
	name;
	constructor(columns, name) {
		this.columns = columns;
		this.name = name;
	}
	/** @internal */
	build(table) {
		return new PrimaryKey(table, this.columns, this.name);
	}
};
var PrimaryKey = class {
	constructor(table, columns, name) {
		this.table = table;
		this.columns = columns;
		this.name = name;
	}
	static [entityKind] = "PgPrimaryKey";
	columns;
	name;
	getName() {
		return this.name ?? `${this.table[PgTable.Symbol.Name]}_${this.columns.map((column) => column.name).join("_")}_pk`;
	}
};
//#endregion
//#region node_modules/drizzle-orm/sql/expressions/conditions.js
function bindIfParam(value, column) {
	if (isDriverValueEncoder(column) && !isSQLWrapper(value) && !is(value, Param) && !is(value, Placeholder) && !is(value, Column) && !is(value, Table) && !is(value, View)) return new Param(value, column);
	return value;
}
const eq = (left, right) => {
	return sql`${left} = ${bindIfParam(right, left)}`;
};
const ne$1 = (left, right) => {
	return sql`${left} <> ${bindIfParam(right, left)}`;
};
function and(...unfilteredConditions) {
	const conditions = unfilteredConditions.filter((c) => c !== void 0);
	if (conditions.length === 0) return;
	if (conditions.length === 1) return new SQL(conditions);
	return new SQL([
		new StringChunk("("),
		sql.join(conditions, new StringChunk(" and ")),
		new StringChunk(")")
	]);
}
function or(...unfilteredConditions) {
	const conditions = unfilteredConditions.filter((c) => c !== void 0);
	if (conditions.length === 0) return;
	if (conditions.length === 1) return new SQL(conditions);
	return new SQL([
		new StringChunk("("),
		sql.join(conditions, new StringChunk(" or ")),
		new StringChunk(")")
	]);
}
function not(condition) {
	return sql`not ${condition}`;
}
const gt = (left, right) => {
	return sql`${left} > ${bindIfParam(right, left)}`;
};
const gte = (left, right) => {
	return sql`${left} >= ${bindIfParam(right, left)}`;
};
const lt = (left, right) => {
	return sql`${left} < ${bindIfParam(right, left)}`;
};
const lte = (left, right) => {
	return sql`${left} <= ${bindIfParam(right, left)}`;
};
function inArray(column, values) {
	if (Array.isArray(values)) {
		if (values.length === 0) return sql`false`;
		return sql`${column} in ${values.map((v) => bindIfParam(v, column))}`;
	}
	return sql`${column} in ${bindIfParam(values, column)}`;
}
function notInArray(column, values) {
	if (Array.isArray(values)) {
		if (values.length === 0) return sql`true`;
		return sql`${column} not in ${values.map((v) => bindIfParam(v, column))}`;
	}
	return sql`${column} not in ${bindIfParam(values, column)}`;
}
function isNull(value) {
	return sql`${value} is null`;
}
function isNotNull(value) {
	return sql`${value} is not null`;
}
function exists$1(subquery) {
	return sql`exists ${subquery}`;
}
function notExists(subquery) {
	return sql`not exists ${subquery}`;
}
function between(column, min, max) {
	return sql`${column} between ${bindIfParam(min, column)} and ${bindIfParam(max, column)}`;
}
function notBetween(column, min, max) {
	return sql`${column} not between ${bindIfParam(min, column)} and ${bindIfParam(max, column)}`;
}
function like(column, value) {
	return sql`${column} like ${value}`;
}
function notLike(column, value) {
	return sql`${column} not like ${value}`;
}
function ilike(column, value) {
	return sql`${column} ilike ${value}`;
}
function notIlike(column, value) {
	return sql`${column} not ilike ${value}`;
}
//#endregion
//#region node_modules/drizzle-orm/sql/expressions/select.js
function asc(column) {
	return sql`${column} asc`;
}
function desc(column) {
	return sql`${column} desc`;
}
//#endregion
//#region node_modules/drizzle-orm/relations.js
var Relation = class {
	constructor(sourceTable, referencedTable, relationName) {
		this.sourceTable = sourceTable;
		this.referencedTable = referencedTable;
		this.relationName = relationName;
		this.referencedTableName = referencedTable[Table.Symbol.Name];
	}
	static [entityKind] = "Relation";
	referencedTableName;
	fieldName;
};
var Relations = class {
	constructor(table, config) {
		this.table = table;
		this.config = config;
	}
	static [entityKind] = "Relations";
};
var One = class One extends Relation {
	constructor(sourceTable, referencedTable, config, isNullable) {
		super(sourceTable, referencedTable, config?.relationName);
		this.config = config;
		this.isNullable = isNullable;
	}
	static [entityKind] = "One";
	withFieldName(fieldName) {
		const relation = new One(this.sourceTable, this.referencedTable, this.config, this.isNullable);
		relation.fieldName = fieldName;
		return relation;
	}
};
var Many = class Many extends Relation {
	constructor(sourceTable, referencedTable, config) {
		super(sourceTable, referencedTable, config?.relationName);
		this.config = config;
	}
	static [entityKind] = "Many";
	withFieldName(fieldName) {
		const relation = new Many(this.sourceTable, this.referencedTable, this.config);
		relation.fieldName = fieldName;
		return relation;
	}
};
function getOperators() {
	return {
		and,
		between,
		eq,
		exists: exists$1,
		gt,
		gte,
		ilike,
		inArray,
		isNull,
		isNotNull,
		like,
		lt,
		lte,
		ne: ne$1,
		not,
		notBetween,
		notExists,
		notLike,
		notIlike,
		notInArray,
		or,
		sql
	};
}
function getOrderByOperators() {
	return {
		sql,
		asc,
		desc
	};
}
function extractTablesRelationalConfig(schema, configHelpers) {
	if (Object.keys(schema).length === 1 && "default" in schema && !is(schema["default"], Table)) schema = schema["default"];
	const tableNamesMap = {};
	const relationsBuffer = {};
	const tablesConfig = {};
	for (const [key, value] of Object.entries(schema)) if (is(value, Table)) {
		const dbName = getTableUniqueName(value);
		const bufferedRelations = relationsBuffer[dbName];
		tableNamesMap[dbName] = key;
		tablesConfig[key] = {
			tsName: key,
			dbName: value[Table.Symbol.Name],
			schema: value[Table.Symbol.Schema],
			columns: value[Table.Symbol.Columns],
			relations: bufferedRelations?.relations ?? {},
			primaryKey: bufferedRelations?.primaryKey ?? []
		};
		for (const column of Object.values(value[Table.Symbol.Columns])) if (column.primary) tablesConfig[key].primaryKey.push(column);
		const extraConfig = value[Table.Symbol.ExtraConfigBuilder]?.(value[Table.Symbol.ExtraConfigColumns]);
		if (extraConfig) {
			for (const configEntry of Object.values(extraConfig)) if (is(configEntry, PrimaryKeyBuilder)) tablesConfig[key].primaryKey.push(...configEntry.columns);
		}
	} else if (is(value, Relations)) {
		const dbName = getTableUniqueName(value.table);
		const tableName = tableNamesMap[dbName];
		const relations2 = value.config(configHelpers(value.table));
		let primaryKey;
		for (const [relationName, relation] of Object.entries(relations2)) if (tableName) {
			const tableConfig = tablesConfig[tableName];
			tableConfig.relations[relationName] = relation;
		} else {
			if (!(dbName in relationsBuffer)) relationsBuffer[dbName] = {
				relations: {},
				primaryKey
			};
			relationsBuffer[dbName].relations[relationName] = relation;
		}
	}
	return {
		tables: tablesConfig,
		tableNamesMap
	};
}
function createOne(sourceTable) {
	return function one(table, config) {
		return new One(sourceTable, table, config, config?.fields.reduce((res, f) => res && f.notNull, true) ?? false);
	};
}
function createMany(sourceTable) {
	return function many(referencedTable, config) {
		return new Many(sourceTable, referencedTable, config);
	};
}
function normalizeRelation(schema, tableNamesMap, relation) {
	if (is(relation, One) && relation.config) return {
		fields: relation.config.fields,
		references: relation.config.references
	};
	const referencedTableTsName = tableNamesMap[getTableUniqueName(relation.referencedTable)];
	if (!referencedTableTsName) throw new Error(`Table "${relation.referencedTable[Table.Symbol.Name]}" not found in schema`);
	const referencedTableConfig = schema[referencedTableTsName];
	if (!referencedTableConfig) throw new Error(`Table "${referencedTableTsName}" not found in schema`);
	const sourceTable = relation.sourceTable;
	const sourceTableTsName = tableNamesMap[getTableUniqueName(sourceTable)];
	if (!sourceTableTsName) throw new Error(`Table "${sourceTable[Table.Symbol.Name]}" not found in schema`);
	const reverseRelations = [];
	for (const referencedTableRelation of Object.values(referencedTableConfig.relations)) if (relation.relationName && relation !== referencedTableRelation && referencedTableRelation.relationName === relation.relationName || !relation.relationName && referencedTableRelation.referencedTable === relation.sourceTable) reverseRelations.push(referencedTableRelation);
	if (reverseRelations.length > 1) throw relation.relationName ? /* @__PURE__ */ new Error(`There are multiple relations with name "${relation.relationName}" in table "${referencedTableTsName}"`) : /* @__PURE__ */ new Error(`There are multiple relations between "${referencedTableTsName}" and "${relation.sourceTable[Table.Symbol.Name]}". Please specify relation name`);
	if (reverseRelations[0] && is(reverseRelations[0], One) && reverseRelations[0].config) return {
		fields: reverseRelations[0].config.references,
		references: reverseRelations[0].config.fields
	};
	throw new Error(`There is not enough information to infer relation "${sourceTableTsName}.${relation.fieldName}"`);
}
function createTableRelationsHelpers(sourceTable) {
	return {
		one: createOne(sourceTable),
		many: createMany(sourceTable)
	};
}
function mapRelationalRow(tablesConfig, tableConfig, row, buildQueryResultSelection, mapColumnValue = (value) => value) {
	const result = {};
	for (const [selectionItemIndex, selectionItem] of buildQueryResultSelection.entries()) if (selectionItem.isJson) {
		const relation = tableConfig.relations[selectionItem.tsKey];
		const rawSubRows = row[selectionItemIndex];
		const subRows = typeof rawSubRows === "string" ? JSON.parse(rawSubRows) : rawSubRows;
		result[selectionItem.tsKey] = is(relation, One) ? subRows && mapRelationalRow(tablesConfig, tablesConfig[selectionItem.relationTableTsKey], subRows, selectionItem.selection, mapColumnValue) : subRows.map((subRow) => mapRelationalRow(tablesConfig, tablesConfig[selectionItem.relationTableTsKey], subRow, selectionItem.selection, mapColumnValue));
	} else {
		const value = mapColumnValue(row[selectionItemIndex]);
		const field = selectionItem.field;
		let decoder;
		if (is(field, Column)) decoder = field;
		else if (is(field, SQL)) decoder = field.decoder;
		else decoder = field.sql.decoder;
		result[selectionItem.tsKey] = value === null ? null : decoder.mapFromDriverValue(value);
	}
	return result;
}
//#endregion
//#region node_modules/drizzle-orm/alias.js
var ColumnAliasProxyHandler = class {
	constructor(table) {
		this.table = table;
	}
	static [entityKind] = "ColumnAliasProxyHandler";
	get(columnObj, prop) {
		if (prop === "table") return this.table;
		return columnObj[prop];
	}
};
var TableAliasProxyHandler = class {
	constructor(alias, replaceOriginalName) {
		this.alias = alias;
		this.replaceOriginalName = replaceOriginalName;
	}
	static [entityKind] = "TableAliasProxyHandler";
	get(target, prop) {
		if (prop === Table.Symbol.IsAlias) return true;
		if (prop === Table.Symbol.Name) return this.alias;
		if (this.replaceOriginalName && prop === Table.Symbol.OriginalName) return this.alias;
		if (prop === ViewBaseConfig) return {
			...target[ViewBaseConfig],
			name: this.alias,
			isAlias: true
		};
		if (prop === Table.Symbol.Columns) {
			const columns = target[Table.Symbol.Columns];
			if (!columns) return columns;
			const proxiedColumns = {};
			Object.keys(columns).map((key) => {
				proxiedColumns[key] = new Proxy(columns[key], new ColumnAliasProxyHandler(new Proxy(target, this)));
			});
			return proxiedColumns;
		}
		const value = target[prop];
		if (is(value, Column)) return new Proxy(value, new ColumnAliasProxyHandler(new Proxy(target, this)));
		return value;
	}
};
function aliasedTable(table, tableAlias) {
	return new Proxy(table, new TableAliasProxyHandler(tableAlias, false));
}
function aliasedTableColumn(column, tableAlias) {
	return new Proxy(column, new ColumnAliasProxyHandler(new Proxy(column.table, new TableAliasProxyHandler(tableAlias, false))));
}
function mapColumnsInAliasedSQLToAlias(query, alias) {
	return new SQL.Aliased(mapColumnsInSQLToAlias(query.sql, alias), query.fieldAlias);
}
function mapColumnsInSQLToAlias(query, alias) {
	return sql.join(query.queryChunks.map((c) => {
		if (is(c, Column)) return aliasedTableColumn(c, alias);
		if (is(c, SQL)) return mapColumnsInSQLToAlias(c, alias);
		if (is(c, SQL.Aliased)) return mapColumnsInAliasedSQLToAlias(c, alias);
		return c;
	}));
}
//#endregion
//#region node_modules/drizzle-orm/selection-proxy.js
var SelectionProxyHandler = class SelectionProxyHandler {
	static [entityKind] = "SelectionProxyHandler";
	config;
	constructor(config) {
		this.config = { ...config };
	}
	get(subquery, prop) {
		if (prop === "_") return {
			...subquery["_"],
			selectedFields: new Proxy(subquery._.selectedFields, this)
		};
		if (prop === ViewBaseConfig) return {
			...subquery[ViewBaseConfig],
			selectedFields: new Proxy(subquery[ViewBaseConfig].selectedFields, this)
		};
		if (typeof prop === "symbol") return subquery[prop];
		const value = (is(subquery, Subquery) ? subquery._.selectedFields : is(subquery, View) ? subquery[ViewBaseConfig].selectedFields : subquery)[prop];
		if (is(value, SQL.Aliased)) {
			if (this.config.sqlAliasedBehavior === "sql" && !value.isSelectionField) return value.sql;
			const newValue = value.clone();
			newValue.isSelectionField = true;
			return newValue;
		}
		if (is(value, SQL)) {
			if (this.config.sqlBehavior === "sql") return value;
			throw new Error(`You tried to reference "${prop}" field from a subquery, which is a raw SQL field, but it doesn't have an alias declared. Please add an alias to the field using ".as('alias')" method.`);
		}
		if (is(value, Column)) {
			if (this.config.alias) return new Proxy(value, new ColumnAliasProxyHandler(new Proxy(value.table, new TableAliasProxyHandler(this.config.alias, this.config.replaceOriginalName ?? false))));
			return value;
		}
		if (typeof value !== "object" || value === null) return value;
		return new Proxy(value, new SelectionProxyHandler(this.config));
	}
};
//#endregion
//#region node_modules/drizzle-orm/query-promise.js
var QueryPromise = class {
	static [entityKind] = "QueryPromise";
	[Symbol.toStringTag] = "QueryPromise";
	catch(onRejected) {
		return this.then(void 0, onRejected);
	}
	finally(onFinally) {
		return this.then((value) => {
			onFinally?.();
			return value;
		}, (reason) => {
			onFinally?.();
			throw reason;
		});
	}
	then(onFulfilled, onRejected) {
		return this.execute().then(onFulfilled, onRejected);
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/foreign-keys.js
var ForeignKeyBuilder = class {
	static [entityKind] = "SQLiteForeignKeyBuilder";
	/** @internal */
	reference;
	/** @internal */
	_onUpdate;
	/** @internal */
	_onDelete;
	constructor(config, actions) {
		this.reference = () => {
			const { name, columns, foreignColumns } = config();
			return {
				name,
				columns,
				foreignTable: foreignColumns[0].table,
				foreignColumns
			};
		};
		if (actions) {
			this._onUpdate = actions.onUpdate;
			this._onDelete = actions.onDelete;
		}
	}
	onUpdate(action) {
		this._onUpdate = action;
		return this;
	}
	onDelete(action) {
		this._onDelete = action;
		return this;
	}
	/** @internal */
	build(table) {
		return new ForeignKey(table, this);
	}
};
var ForeignKey = class {
	constructor(table, builder) {
		this.table = table;
		this.reference = builder.reference;
		this.onUpdate = builder._onUpdate;
		this.onDelete = builder._onDelete;
	}
	static [entityKind] = "SQLiteForeignKey";
	reference;
	onUpdate;
	onDelete;
	getName() {
		const { name, columns, foreignColumns } = this.reference();
		const columnNames = columns.map((column) => column.name);
		const foreignColumnNames = foreignColumns.map((column) => column.name);
		const chunks = [
			this.table[TableName],
			...columnNames,
			foreignColumns[0].table[TableName],
			...foreignColumnNames
		];
		return name ?? `${chunks.join("_")}_fk`;
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/unique-constraint.js
function uniqueKeyName(table, columns) {
	return `${table[TableName]}_${columns.join("_")}_unique`;
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/columns/common.js
var SQLiteColumnBuilder = class extends ColumnBuilder {
	static [entityKind] = "SQLiteColumnBuilder";
	foreignKeyConfigs = [];
	references(ref, actions = {}) {
		this.foreignKeyConfigs.push({
			ref,
			actions
		});
		return this;
	}
	unique(name) {
		this.config.isUnique = true;
		this.config.uniqueName = name;
		return this;
	}
	generatedAlwaysAs(as, config) {
		this.config.generated = {
			as,
			type: "always",
			mode: config?.mode ?? "virtual"
		};
		return this;
	}
	/** @internal */
	buildForeignKeys(column, table) {
		return this.foreignKeyConfigs.map(({ ref, actions }) => {
			return ((ref2, actions2) => {
				const builder = new ForeignKeyBuilder(() => {
					const foreignColumn = ref2();
					return {
						columns: [column],
						foreignColumns: [foreignColumn]
					};
				});
				if (actions2.onUpdate) builder.onUpdate(actions2.onUpdate);
				if (actions2.onDelete) builder.onDelete(actions2.onDelete);
				return builder.build(table);
			})(ref, actions);
		});
	}
};
var SQLiteColumn = class extends Column {
	constructor(table, config) {
		if (!config.uniqueName) config.uniqueName = uniqueKeyName(table, [config.name]);
		super(table, config);
		this.table = table;
	}
	static [entityKind] = "SQLiteColumn";
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/columns/blob.js
var SQLiteBigIntBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteBigIntBuilder";
	constructor(name) {
		super(name, "bigint", "SQLiteBigInt");
	}
	/** @internal */
	build(table) {
		return new SQLiteBigInt(table, this.config);
	}
};
var SQLiteBigInt = class extends SQLiteColumn {
	static [entityKind] = "SQLiteBigInt";
	getSQLType() {
		return "blob";
	}
	mapFromDriverValue(value) {
		if (typeof Buffer !== "undefined" && Buffer.from) {
			const buf = Buffer.isBuffer(value) ? value : value instanceof ArrayBuffer ? Buffer.from(value) : value.buffer ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(value);
			return BigInt(buf.toString("utf8"));
		}
		return BigInt(textDecoder.decode(value));
	}
	mapToDriverValue(value) {
		return Buffer.from(value.toString());
	}
};
var SQLiteBlobJsonBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteBlobJsonBuilder";
	constructor(name) {
		super(name, "json", "SQLiteBlobJson");
	}
	/** @internal */
	build(table) {
		return new SQLiteBlobJson(table, this.config);
	}
};
var SQLiteBlobJson = class extends SQLiteColumn {
	static [entityKind] = "SQLiteBlobJson";
	getSQLType() {
		return "blob";
	}
	mapFromDriverValue(value) {
		if (typeof Buffer !== "undefined" && Buffer.from) {
			const buf = Buffer.isBuffer(value) ? value : value instanceof ArrayBuffer ? Buffer.from(value) : value.buffer ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(value);
			return JSON.parse(buf.toString("utf8"));
		}
		return JSON.parse(textDecoder.decode(value));
	}
	mapToDriverValue(value) {
		return Buffer.from(JSON.stringify(value));
	}
};
var SQLiteBlobBufferBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteBlobBufferBuilder";
	constructor(name) {
		super(name, "buffer", "SQLiteBlobBuffer");
	}
	/** @internal */
	build(table) {
		return new SQLiteBlobBuffer(table, this.config);
	}
};
var SQLiteBlobBuffer = class extends SQLiteColumn {
	static [entityKind] = "SQLiteBlobBuffer";
	mapFromDriverValue(value) {
		if (Buffer.isBuffer(value)) return value;
		return Buffer.from(value);
	}
	getSQLType() {
		return "blob";
	}
};
function blob(a, b) {
	const { name, config } = getColumnNameAndConfig(a, b);
	if (config?.mode === "json") return new SQLiteBlobJsonBuilder(name);
	if (config?.mode === "bigint") return new SQLiteBigIntBuilder(name);
	return new SQLiteBlobBufferBuilder(name);
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/columns/custom.js
var SQLiteCustomColumnBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteCustomColumnBuilder";
	constructor(name, fieldConfig, customTypeParams) {
		super(name, "custom", "SQLiteCustomColumn");
		this.config.fieldConfig = fieldConfig;
		this.config.customTypeParams = customTypeParams;
	}
	/** @internal */
	build(table) {
		return new SQLiteCustomColumn(table, this.config);
	}
};
var SQLiteCustomColumn = class extends SQLiteColumn {
	static [entityKind] = "SQLiteCustomColumn";
	sqlName;
	mapTo;
	mapFrom;
	constructor(table, config) {
		super(table, config);
		this.sqlName = config.customTypeParams.dataType(config.fieldConfig);
		this.mapTo = config.customTypeParams.toDriver;
		this.mapFrom = config.customTypeParams.fromDriver;
	}
	getSQLType() {
		return this.sqlName;
	}
	mapFromDriverValue(value) {
		return typeof this.mapFrom === "function" ? this.mapFrom(value) : value;
	}
	mapToDriverValue(value) {
		return typeof this.mapTo === "function" ? this.mapTo(value) : value;
	}
};
function customType(customTypeParams) {
	return (a, b) => {
		const { name, config } = getColumnNameAndConfig(a, b);
		return new SQLiteCustomColumnBuilder(name, config, customTypeParams);
	};
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/columns/integer.js
var SQLiteBaseIntegerBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteBaseIntegerBuilder";
	constructor(name, dataType, columnType) {
		super(name, dataType, columnType);
		this.config.autoIncrement = false;
	}
	primaryKey(config) {
		if (config?.autoIncrement) this.config.autoIncrement = true;
		this.config.hasDefault = true;
		return super.primaryKey();
	}
};
var SQLiteBaseInteger = class extends SQLiteColumn {
	static [entityKind] = "SQLiteBaseInteger";
	autoIncrement = this.config.autoIncrement;
	getSQLType() {
		return "integer";
	}
};
var SQLiteIntegerBuilder = class extends SQLiteBaseIntegerBuilder {
	static [entityKind] = "SQLiteIntegerBuilder";
	constructor(name) {
		super(name, "number", "SQLiteInteger");
	}
	build(table) {
		return new SQLiteInteger(table, this.config);
	}
};
var SQLiteInteger = class extends SQLiteBaseInteger {
	static [entityKind] = "SQLiteInteger";
};
var SQLiteTimestampBuilder = class extends SQLiteBaseIntegerBuilder {
	static [entityKind] = "SQLiteTimestampBuilder";
	constructor(name, mode) {
		super(name, "date", "SQLiteTimestamp");
		this.config.mode = mode;
	}
	/**
	* @deprecated Use `default()` with your own expression instead.
	*
	* Adds `DEFAULT (cast((julianday('now') - 2440587.5)*86400000 as integer))` to the column, which is the current epoch timestamp in milliseconds.
	*/
	defaultNow() {
		return this.default(sql`(cast((julianday('now') - 2440587.5)*86400000 as integer))`);
	}
	build(table) {
		return new SQLiteTimestamp(table, this.config);
	}
};
var SQLiteTimestamp = class extends SQLiteBaseInteger {
	static [entityKind] = "SQLiteTimestamp";
	mode = this.config.mode;
	mapFromDriverValue(value) {
		if (this.config.mode === "timestamp") return /* @__PURE__ */ new Date(value * 1e3);
		return new Date(value);
	}
	mapToDriverValue(value) {
		const unix = value.getTime();
		if (this.config.mode === "timestamp") return Math.floor(unix / 1e3);
		return unix;
	}
};
var SQLiteBooleanBuilder = class extends SQLiteBaseIntegerBuilder {
	static [entityKind] = "SQLiteBooleanBuilder";
	constructor(name, mode) {
		super(name, "boolean", "SQLiteBoolean");
		this.config.mode = mode;
	}
	build(table) {
		return new SQLiteBoolean(table, this.config);
	}
};
var SQLiteBoolean = class extends SQLiteBaseInteger {
	static [entityKind] = "SQLiteBoolean";
	mode = this.config.mode;
	mapFromDriverValue(value) {
		return Number(value) === 1;
	}
	mapToDriverValue(value) {
		return value ? 1 : 0;
	}
};
function integer(a, b) {
	const { name, config } = getColumnNameAndConfig(a, b);
	if (config?.mode === "timestamp" || config?.mode === "timestamp_ms") return new SQLiteTimestampBuilder(name, config.mode);
	if (config?.mode === "boolean") return new SQLiteBooleanBuilder(name, config.mode);
	return new SQLiteIntegerBuilder(name);
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/columns/numeric.js
var SQLiteNumericBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteNumericBuilder";
	constructor(name) {
		super(name, "string", "SQLiteNumeric");
	}
	/** @internal */
	build(table) {
		return new SQLiteNumeric(table, this.config);
	}
};
var SQLiteNumeric = class extends SQLiteColumn {
	static [entityKind] = "SQLiteNumeric";
	mapFromDriverValue(value) {
		if (typeof value === "string") return value;
		return String(value);
	}
	getSQLType() {
		return "numeric";
	}
};
var SQLiteNumericNumberBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteNumericNumberBuilder";
	constructor(name) {
		super(name, "number", "SQLiteNumericNumber");
	}
	/** @internal */
	build(table) {
		return new SQLiteNumericNumber(table, this.config);
	}
};
var SQLiteNumericNumber = class extends SQLiteColumn {
	static [entityKind] = "SQLiteNumericNumber";
	mapFromDriverValue(value) {
		if (typeof value === "number") return value;
		return Number(value);
	}
	mapToDriverValue = String;
	getSQLType() {
		return "numeric";
	}
};
var SQLiteNumericBigIntBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteNumericBigIntBuilder";
	constructor(name) {
		super(name, "bigint", "SQLiteNumericBigInt");
	}
	/** @internal */
	build(table) {
		return new SQLiteNumericBigInt(table, this.config);
	}
};
var SQLiteNumericBigInt = class extends SQLiteColumn {
	static [entityKind] = "SQLiteNumericBigInt";
	mapFromDriverValue = BigInt;
	mapToDriverValue = String;
	getSQLType() {
		return "numeric";
	}
};
function numeric(a, b) {
	const { name, config } = getColumnNameAndConfig(a, b);
	const mode = config?.mode;
	return mode === "number" ? new SQLiteNumericNumberBuilder(name) : mode === "bigint" ? new SQLiteNumericBigIntBuilder(name) : new SQLiteNumericBuilder(name);
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/columns/real.js
var SQLiteRealBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteRealBuilder";
	constructor(name) {
		super(name, "number", "SQLiteReal");
	}
	/** @internal */
	build(table) {
		return new SQLiteReal(table, this.config);
	}
};
var SQLiteReal = class extends SQLiteColumn {
	static [entityKind] = "SQLiteReal";
	getSQLType() {
		return "real";
	}
};
function real(name) {
	return new SQLiteRealBuilder(name ?? "");
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/columns/text.js
var SQLiteTextBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteTextBuilder";
	constructor(name, config) {
		super(name, "string", "SQLiteText");
		this.config.enumValues = config.enum;
		this.config.length = config.length;
	}
	/** @internal */
	build(table) {
		return new SQLiteText(table, this.config);
	}
};
var SQLiteText = class extends SQLiteColumn {
	static [entityKind] = "SQLiteText";
	enumValues = this.config.enumValues;
	length = this.config.length;
	constructor(table, config) {
		super(table, config);
	}
	getSQLType() {
		return `text${this.config.length ? `(${this.config.length})` : ""}`;
	}
};
var SQLiteTextJsonBuilder = class extends SQLiteColumnBuilder {
	static [entityKind] = "SQLiteTextJsonBuilder";
	constructor(name) {
		super(name, "json", "SQLiteTextJson");
	}
	/** @internal */
	build(table) {
		return new SQLiteTextJson(table, this.config);
	}
};
var SQLiteTextJson = class extends SQLiteColumn {
	static [entityKind] = "SQLiteTextJson";
	getSQLType() {
		return "text";
	}
	mapFromDriverValue(value) {
		return JSON.parse(value);
	}
	mapToDriverValue(value) {
		return JSON.stringify(value);
	}
};
function text(a, b = {}) {
	const { name, config } = getColumnNameAndConfig(a, b);
	if (config.mode === "json") return new SQLiteTextJsonBuilder(name);
	return new SQLiteTextBuilder(name, config);
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/columns/all.js
function getSQLiteColumnBuilders() {
	return {
		blob,
		customType,
		integer,
		numeric,
		real,
		text
	};
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/table.js
const InlineForeignKeys = Symbol.for("drizzle:SQLiteInlineForeignKeys");
var SQLiteTable = class extends Table {
	static [entityKind] = "SQLiteTable";
	/** @internal */
	static Symbol = Object.assign({}, Table.Symbol, { InlineForeignKeys });
	/** @internal */
	[Table.Symbol.Columns];
	/** @internal */
	[InlineForeignKeys] = [];
	/** @internal */
	[Table.Symbol.ExtraConfigBuilder] = void 0;
};
function sqliteTableBase(name, columns, extraConfig, schema, baseName = name) {
	const rawTable = new SQLiteTable(name, schema, baseName);
	const parsedColumns = typeof columns === "function" ? columns(getSQLiteColumnBuilders()) : columns;
	const builtColumns = Object.fromEntries(Object.entries(parsedColumns).map(([name2, colBuilderBase]) => {
		const colBuilder = colBuilderBase;
		colBuilder.setName(name2);
		const column = colBuilder.build(rawTable);
		rawTable[InlineForeignKeys].push(...colBuilder.buildForeignKeys(column, rawTable));
		return [name2, column];
	}));
	const table = Object.assign(rawTable, builtColumns);
	table[Table.Symbol.Columns] = builtColumns;
	table[Table.Symbol.ExtraConfigColumns] = builtColumns;
	if (extraConfig) table[SQLiteTable.Symbol.ExtraConfigBuilder] = extraConfig;
	return table;
}
const sqliteTable = (name, columns, extraConfig) => {
	return sqliteTableBase(name, columns, extraConfig);
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/indexes.js
var IndexBuilderOn = class {
	constructor(name, unique) {
		this.name = name;
		this.unique = unique;
	}
	static [entityKind] = "SQLiteIndexBuilderOn";
	on(...columns) {
		return new IndexBuilder(this.name, columns, this.unique);
	}
};
var IndexBuilder = class {
	static [entityKind] = "SQLiteIndexBuilder";
	/** @internal */
	config;
	constructor(name, columns, unique) {
		this.config = {
			name,
			columns,
			unique,
			where: void 0
		};
	}
	/**
	* Condition for partial index.
	*/
	where(condition) {
		this.config.where = condition;
		return this;
	}
	/** @internal */
	build(table) {
		return new Index(this.config, table);
	}
};
var Index = class {
	static [entityKind] = "SQLiteIndex";
	config;
	constructor(config, table) {
		this.config = {
			...config,
			table
		};
	}
};
function index(name) {
	return new IndexBuilderOn(name, false);
}
function uniqueIndex(name) {
	return new IndexBuilderOn(name, true);
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/utils.js
function extractUsedTable(table) {
	if (is(table, SQLiteTable)) return [`${table[Table.Symbol.BaseName]}`];
	if (is(table, Subquery)) return table._.usedTables ?? [];
	if (is(table, SQL)) return table.usedTables ?? [];
	return [];
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/query-builders/delete.js
var SQLiteDeleteBase = class extends QueryPromise {
	constructor(table, session, dialect, withList) {
		super();
		this.table = table;
		this.session = session;
		this.dialect = dialect;
		this.config = {
			table,
			withList
		};
	}
	static [entityKind] = "SQLiteDelete";
	/** @internal */
	config;
	/**
	* Adds a `where` clause to the query.
	*
	* Calling this method will delete only those rows that fulfill a specified condition.
	*
	* See docs: {@link https://orm.drizzle.team/docs/delete}
	*
	* @param where the `where` clause.
	*
	* @example
	* You can use conditional operators and `sql function` to filter the rows to be deleted.
	*
	* ```ts
	* // Delete all cars with green color
	* db.delete(cars).where(eq(cars.color, 'green'));
	* // or
	* db.delete(cars).where(sql`${cars.color} = 'green'`)
	* ```
	*
	* You can logically combine conditional operators with `and()` and `or()` operators:
	*
	* ```ts
	* // Delete all BMW cars with a green color
	* db.delete(cars).where(and(eq(cars.color, 'green'), eq(cars.brand, 'BMW')));
	*
	* // Delete all cars with the green or blue color
	* db.delete(cars).where(or(eq(cars.color, 'green'), eq(cars.color, 'blue')));
	* ```
	*/
	where(where) {
		this.config.where = where;
		return this;
	}
	orderBy(...columns) {
		if (typeof columns[0] === "function") {
			const orderBy = columns[0](new Proxy(this.config.table[Table.Symbol.Columns], new SelectionProxyHandler({
				sqlAliasedBehavior: "alias",
				sqlBehavior: "sql"
			})));
			const orderByArray = Array.isArray(orderBy) ? orderBy : [orderBy];
			this.config.orderBy = orderByArray;
		} else {
			const orderByArray = columns;
			this.config.orderBy = orderByArray;
		}
		return this;
	}
	limit(limit) {
		this.config.limit = limit;
		return this;
	}
	returning(fields = this.table[SQLiteTable.Symbol.Columns]) {
		this.config.returning = orderSelectedFields(fields);
		return this;
	}
	/** @internal */
	getSQL() {
		return this.dialect.buildDeleteQuery(this.config);
	}
	toSQL() {
		const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
		return rest;
	}
	/** @internal */
	_prepare(isOneTimeQuery = true) {
		return this.session[isOneTimeQuery ? "prepareOneTimeQuery" : "prepareQuery"](this.dialect.sqlToQuery(this.getSQL()), this.config.returning, this.config.returning ? "all" : "run", true, void 0, {
			type: "delete",
			tables: extractUsedTable(this.config.table)
		});
	}
	prepare() {
		return this._prepare(false);
	}
	run = (placeholderValues) => {
		return this._prepare().run(placeholderValues);
	};
	all = (placeholderValues) => {
		return this._prepare().all(placeholderValues);
	};
	get = (placeholderValues) => {
		return this._prepare().get(placeholderValues);
	};
	values = (placeholderValues) => {
		return this._prepare().values(placeholderValues);
	};
	async execute(placeholderValues) {
		return this._prepare().execute(placeholderValues);
	}
	$dynamic() {
		return this;
	}
};
//#endregion
//#region node_modules/drizzle-orm/casing.js
function toSnakeCase(input) {
	return (input.replace(/['\u2019]/g, "").match(/[\da-z]+|[A-Z]+(?![a-z])|[A-Z][\da-z]+/g) ?? []).map((word) => word.toLowerCase()).join("_");
}
function toCamelCase(input) {
	return (input.replace(/['\u2019]/g, "").match(/[\da-z]+|[A-Z]+(?![a-z])|[A-Z][\da-z]+/g) ?? []).reduce((acc, word, i) => {
		return acc + (i === 0 ? word.toLowerCase() : `${word[0].toUpperCase()}${word.slice(1)}`);
	}, "");
}
function noopCase(input) {
	return input;
}
var CasingCache = class {
	static [entityKind] = "CasingCache";
	/** @internal */
	cache = {};
	cachedTables = {};
	convert;
	constructor(casing) {
		this.convert = casing === "snake_case" ? toSnakeCase : casing === "camelCase" ? toCamelCase : noopCase;
	}
	getColumnCasing(column) {
		if (!column.keyAsName) return column.name;
		const key = `${column.table[Table.Symbol.Schema] ?? "public"}.${column.table[Table.Symbol.OriginalName]}.${column.name}`;
		if (!this.cache[key]) this.cacheTable(column.table);
		return this.cache[key];
	}
	cacheTable(table) {
		const tableKey = `${table[Table.Symbol.Schema] ?? "public"}.${table[Table.Symbol.OriginalName]}`;
		if (!this.cachedTables[tableKey]) {
			for (const column of Object.values(table[Table.Symbol.Columns])) {
				const columnKey = `${tableKey}.${column.name}`;
				this.cache[columnKey] = this.convert(column.name);
			}
			this.cachedTables[tableKey] = true;
		}
	}
	clearCache() {
		this.cache = {};
		this.cachedTables = {};
	}
};
//#endregion
//#region node_modules/drizzle-orm/errors.js
var DrizzleError = class extends Error {
	static [entityKind] = "DrizzleError";
	constructor({ message, cause }) {
		super(message);
		this.name = "DrizzleError";
		this.cause = cause;
	}
};
var DrizzleQueryError = class DrizzleQueryError extends Error {
	constructor(query, params, cause) {
		super(`Failed query: ${query}
params: ${params}`);
		this.query = query;
		this.params = params;
		this.cause = cause;
		Error.captureStackTrace(this, DrizzleQueryError);
		if (cause) this.cause = cause;
	}
};
var TransactionRollbackError = class extends DrizzleError {
	static [entityKind] = "TransactionRollbackError";
	constructor() {
		super({ message: "Rollback" });
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/view-base.js
var SQLiteViewBase = class extends View {
	static [entityKind] = "SQLiteViewBase";
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/dialect.js
var SQLiteDialect = class {
	static [entityKind] = "SQLiteDialect";
	/** @internal */
	casing;
	constructor(config) {
		this.casing = new CasingCache(config?.casing);
	}
	escapeName(name) {
		return `"${name}"`;
	}
	escapeParam(_num) {
		return "?";
	}
	escapeString(str) {
		return `'${str.replace(/'/g, "''")}'`;
	}
	buildWithCTE(queries) {
		if (!queries?.length) return void 0;
		const withSqlChunks = [sql`with `];
		for (const [i, w] of queries.entries()) {
			withSqlChunks.push(sql`${sql.identifier(w._.alias)} as (${w._.sql})`);
			if (i < queries.length - 1) withSqlChunks.push(sql`, `);
		}
		withSqlChunks.push(sql` `);
		return sql.join(withSqlChunks);
	}
	buildDeleteQuery({ table, where, returning, withList, limit, orderBy }) {
		const withSql = this.buildWithCTE(withList);
		const returningSql = returning ? sql` returning ${this.buildSelection(returning, { isSingleTable: true })}` : void 0;
		return sql`${withSql}delete from ${table}${where ? sql` where ${where}` : void 0}${returningSql}${this.buildOrderBy(orderBy)}${this.buildLimit(limit)}`;
	}
	buildUpdateSet(table, set) {
		const tableColumns = table[Table.Symbol.Columns];
		const columnNames = Object.keys(tableColumns).filter((colName) => set[colName] !== void 0 || tableColumns[colName]?.onUpdateFn !== void 0);
		const setSize = columnNames.length;
		return sql.join(columnNames.flatMap((colName, i) => {
			const col = tableColumns[colName];
			const value = set[colName] ?? sql.param(col.onUpdateFn(), col);
			const res = sql`${sql.identifier(this.casing.getColumnCasing(col))} = ${value}`;
			if (i < setSize - 1) return [res, sql.raw(", ")];
			return [res];
		}));
	}
	buildUpdateQuery({ table, set, where, returning, withList, joins, from, limit, orderBy }) {
		const withSql = this.buildWithCTE(withList);
		const setSql = this.buildUpdateSet(table, set);
		const fromSql = from && sql.join([sql.raw(" from "), this.buildFromTable(from)]);
		const joinsSql = this.buildJoins(joins);
		const returningSql = returning ? sql` returning ${this.buildSelection(returning, { isSingleTable: true })}` : void 0;
		return sql`${withSql}update ${table} set ${setSql}${fromSql}${joinsSql}${where ? sql` where ${where}` : void 0}${returningSql}${this.buildOrderBy(orderBy)}${this.buildLimit(limit)}`;
	}
	/**
	* Builds selection SQL with provided fields/expressions
	*
	* Examples:
	*
	* `select <selection> from`
	*
	* `insert ... returning <selection>`
	*
	* If `isSingleTable` is true, then columns won't be prefixed with table name
	*/
	buildSelection(fields, { isSingleTable = false } = {}) {
		const columnsLen = fields.length;
		const chunks = fields.flatMap(({ field }, i) => {
			const chunk = [];
			if (is(field, SQL.Aliased) && field.isSelectionField) chunk.push(sql.identifier(field.fieldAlias));
			else if (is(field, SQL.Aliased) || is(field, SQL)) {
				const query = is(field, SQL.Aliased) ? field.sql : field;
				if (isSingleTable) chunk.push(new SQL(query.queryChunks.map((c) => {
					if (is(c, Column)) return sql.identifier(this.casing.getColumnCasing(c));
					return c;
				})));
				else chunk.push(query);
				if (is(field, SQL.Aliased)) chunk.push(sql` as ${sql.identifier(field.fieldAlias)}`);
			} else if (is(field, Column)) {
				const tableName = field.table[Table.Symbol.Name];
				if (field.columnType === "SQLiteNumericBigInt") if (isSingleTable) chunk.push(sql`cast(${sql.identifier(this.casing.getColumnCasing(field))} as text)`);
				else chunk.push(sql`cast(${sql.identifier(tableName)}.${sql.identifier(this.casing.getColumnCasing(field))} as text)`);
				else if (isSingleTable) chunk.push(sql.identifier(this.casing.getColumnCasing(field)));
				else chunk.push(sql`${sql.identifier(tableName)}.${sql.identifier(this.casing.getColumnCasing(field))}`);
			}
			if (i < columnsLen - 1) chunk.push(sql`, `);
			return chunk;
		});
		return sql.join(chunks);
	}
	buildJoins(joins) {
		if (!joins || joins.length === 0) return;
		const joinsArray = [];
		if (joins) for (const [index, joinMeta] of joins.entries()) {
			if (index === 0) joinsArray.push(sql` `);
			const table = joinMeta.table;
			const onSql = joinMeta.on ? sql` on ${joinMeta.on}` : void 0;
			if (is(table, SQLiteTable)) {
				const tableName = table[SQLiteTable.Symbol.Name];
				const tableSchema = table[SQLiteTable.Symbol.Schema];
				const origTableName = table[SQLiteTable.Symbol.OriginalName];
				const alias = tableName === origTableName ? void 0 : joinMeta.alias;
				joinsArray.push(sql`${sql.raw(joinMeta.joinType)} join ${tableSchema ? sql`${sql.identifier(tableSchema)}.` : void 0}${sql.identifier(origTableName)}${alias && sql` ${sql.identifier(alias)}`}${onSql}`);
			} else joinsArray.push(sql`${sql.raw(joinMeta.joinType)} join ${table}${onSql}`);
			if (index < joins.length - 1) joinsArray.push(sql` `);
		}
		return sql.join(joinsArray);
	}
	buildLimit(limit) {
		return typeof limit === "object" || typeof limit === "number" && limit >= 0 ? sql` limit ${limit}` : void 0;
	}
	buildOrderBy(orderBy) {
		const orderByList = [];
		if (orderBy) for (const [index, orderByValue] of orderBy.entries()) {
			orderByList.push(orderByValue);
			if (index < orderBy.length - 1) orderByList.push(sql`, `);
		}
		return orderByList.length > 0 ? sql` order by ${sql.join(orderByList)}` : void 0;
	}
	buildFromTable(table) {
		if (is(table, Table) && table[Table.Symbol.IsAlias]) return sql`${sql`${sql.identifier(table[Table.Symbol.Schema] ?? "")}.`.if(table[Table.Symbol.Schema])}${sql.identifier(table[Table.Symbol.OriginalName])} ${sql.identifier(table[Table.Symbol.Name])}`;
		return table;
	}
	buildSelectQuery({ withList, fields, fieldsFlat, where, having, table, joins, orderBy, groupBy, limit, offset, distinct, setOperators }) {
		const fieldsList = fieldsFlat ?? orderSelectedFields(fields);
		for (const f of fieldsList) if (is(f.field, Column) && getTableName(f.field.table) !== (is(table, Subquery) ? table._.alias : is(table, SQLiteViewBase) ? table[ViewBaseConfig].name : is(table, SQL) ? void 0 : getTableName(table)) && !((table2) => joins?.some(({ alias }) => alias === (table2[Table.Symbol.IsAlias] ? getTableName(table2) : table2[Table.Symbol.BaseName])))(f.field.table)) {
			const tableName = getTableName(f.field.table);
			throw new Error(`Your "${f.path.join("->")}" field references a column "${tableName}"."${f.field.name}", but the table "${tableName}" is not part of the query! Did you forget to join it?`);
		}
		const isSingleTable = !joins || joins.length === 0;
		const withSql = this.buildWithCTE(withList);
		const distinctSql = distinct ? sql` distinct` : void 0;
		const selection = this.buildSelection(fieldsList, { isSingleTable });
		const tableSql = this.buildFromTable(table);
		const joinsSql = this.buildJoins(joins);
		const whereSql = where ? sql` where ${where}` : void 0;
		const havingSql = having ? sql` having ${having}` : void 0;
		const groupByList = [];
		if (groupBy) for (const [index, groupByValue] of groupBy.entries()) {
			groupByList.push(groupByValue);
			if (index < groupBy.length - 1) groupByList.push(sql`, `);
		}
		const finalQuery = sql`${withSql}select${distinctSql} ${selection} from ${tableSql}${joinsSql}${whereSql}${groupByList.length > 0 ? sql` group by ${sql.join(groupByList)}` : void 0}${havingSql}${this.buildOrderBy(orderBy)}${this.buildLimit(limit)}${offset ? sql` offset ${offset}` : void 0}`;
		if (setOperators.length > 0) return this.buildSetOperations(finalQuery, setOperators);
		return finalQuery;
	}
	buildSetOperations(leftSelect, setOperators) {
		const [setOperator, ...rest] = setOperators;
		if (!setOperator) throw new Error("Cannot pass undefined values to any set operator");
		if (rest.length === 0) return this.buildSetOperationQuery({
			leftSelect,
			setOperator
		});
		return this.buildSetOperations(this.buildSetOperationQuery({
			leftSelect,
			setOperator
		}), rest);
	}
	buildSetOperationQuery({ leftSelect, setOperator: { type, isAll, rightSelect, limit, orderBy, offset } }) {
		const leftChunk = sql`${leftSelect.getSQL()} `;
		const rightChunk = sql`${rightSelect.getSQL()}`;
		let orderBySql;
		if (orderBy && orderBy.length > 0) {
			const orderByValues = [];
			for (const singleOrderBy of orderBy) if (is(singleOrderBy, SQLiteColumn)) orderByValues.push(sql.identifier(singleOrderBy.name));
			else if (is(singleOrderBy, SQL)) {
				for (let i = 0; i < singleOrderBy.queryChunks.length; i++) {
					const chunk = singleOrderBy.queryChunks[i];
					if (is(chunk, SQLiteColumn)) singleOrderBy.queryChunks[i] = sql.identifier(this.casing.getColumnCasing(chunk));
				}
				orderByValues.push(sql`${singleOrderBy}`);
			} else orderByValues.push(sql`${singleOrderBy}`);
			orderBySql = sql` order by ${sql.join(orderByValues, sql`, `)}`;
		}
		const limitSql = typeof limit === "object" || typeof limit === "number" && limit >= 0 ? sql` limit ${limit}` : void 0;
		const operatorChunk = sql.raw(`${type} ${isAll ? "all " : ""}`);
		const offsetSql = offset ? sql` offset ${offset}` : void 0;
		return sql`${leftChunk}${operatorChunk}${rightChunk}${orderBySql}${limitSql}${offsetSql}`;
	}
	buildInsertQuery({ table, values: valuesOrSelect, onConflict, returning, withList, select }) {
		const valuesSqlList = [];
		const columns = table[Table.Symbol.Columns];
		const colEntries = Object.entries(columns).filter(([_, col]) => !col.shouldDisableInsert());
		const insertOrder = colEntries.map(([, column]) => sql.identifier(this.casing.getColumnCasing(column)));
		if (select) {
			const select2 = valuesOrSelect;
			if (is(select2, SQL)) valuesSqlList.push(select2);
			else valuesSqlList.push(select2.getSQL());
		} else {
			const values = valuesOrSelect;
			valuesSqlList.push(sql.raw("values "));
			for (const [valueIndex, value] of values.entries()) {
				const valueList = [];
				for (const [fieldName, col] of colEntries) {
					const colValue = value[fieldName];
					if (colValue === void 0 || is(colValue, Param) && colValue.value === void 0) {
						let defaultValue;
						if (col.default !== null && col.default !== void 0) defaultValue = is(col.default, SQL) ? col.default : sql.param(col.default, col);
						else if (col.defaultFn !== void 0) {
							const defaultFnResult = col.defaultFn();
							defaultValue = is(defaultFnResult, SQL) ? defaultFnResult : sql.param(defaultFnResult, col);
						} else if (!col.default && col.onUpdateFn !== void 0) {
							const onUpdateFnResult = col.onUpdateFn();
							defaultValue = is(onUpdateFnResult, SQL) ? onUpdateFnResult : sql.param(onUpdateFnResult, col);
						} else defaultValue = sql`null`;
						valueList.push(defaultValue);
					} else valueList.push(colValue);
				}
				valuesSqlList.push(valueList);
				if (valueIndex < values.length - 1) valuesSqlList.push(sql`, `);
			}
		}
		const withSql = this.buildWithCTE(withList);
		const valuesSql = sql.join(valuesSqlList);
		const returningSql = returning ? sql` returning ${this.buildSelection(returning, { isSingleTable: true })}` : void 0;
		return sql`${withSql}insert into ${table} ${insertOrder} ${valuesSql}${onConflict?.length ? sql.join(onConflict) : void 0}${returningSql}`;
	}
	sqlToQuery(sql2, invokeSource) {
		return sql2.toQuery({
			casing: this.casing,
			escapeName: this.escapeName,
			escapeParam: this.escapeParam,
			escapeString: this.escapeString,
			invokeSource
		});
	}
	buildRelationalQuery({ fullSchema, schema, tableNamesMap, table, tableConfig, queryConfig: config, tableAlias, nestedQueryRelation, joinOn }) {
		let selection = [];
		let limit, offset, orderBy = [], where;
		const joins = [];
		if (config === true) selection = Object.entries(tableConfig.columns).map(([key, value]) => ({
			dbKey: value.name,
			tsKey: key,
			field: aliasedTableColumn(value, tableAlias),
			relationTableTsKey: void 0,
			isJson: false,
			selection: []
		}));
		else {
			const aliasedColumns = Object.fromEntries(Object.entries(tableConfig.columns).map(([key, value]) => [key, aliasedTableColumn(value, tableAlias)]));
			if (config.where) {
				const whereSql = typeof config.where === "function" ? config.where(aliasedColumns, getOperators()) : config.where;
				where = whereSql && mapColumnsInSQLToAlias(whereSql, tableAlias);
			}
			const fieldsSelection = [];
			let selectedColumns = [];
			if (config.columns) {
				let isIncludeMode = false;
				for (const [field, value] of Object.entries(config.columns)) {
					if (value === void 0) continue;
					if (field in tableConfig.columns) {
						if (!isIncludeMode && value === true) isIncludeMode = true;
						selectedColumns.push(field);
					}
				}
				if (selectedColumns.length > 0) selectedColumns = isIncludeMode ? selectedColumns.filter((c) => config.columns?.[c] === true) : Object.keys(tableConfig.columns).filter((key) => !selectedColumns.includes(key));
			} else selectedColumns = Object.keys(tableConfig.columns);
			for (const field of selectedColumns) {
				const column = tableConfig.columns[field];
				fieldsSelection.push({
					tsKey: field,
					value: column
				});
			}
			let selectedRelations = [];
			if (config.with) selectedRelations = Object.entries(config.with).filter((entry) => !!entry[1]).map(([tsKey, queryConfig]) => ({
				tsKey,
				queryConfig,
				relation: tableConfig.relations[tsKey]
			}));
			let extras;
			if (config.extras) {
				extras = typeof config.extras === "function" ? config.extras(aliasedColumns, { sql }) : config.extras;
				for (const [tsKey, value] of Object.entries(extras)) fieldsSelection.push({
					tsKey,
					value: mapColumnsInAliasedSQLToAlias(value, tableAlias)
				});
			}
			for (const { tsKey, value } of fieldsSelection) selection.push({
				dbKey: is(value, SQL.Aliased) ? value.fieldAlias : tableConfig.columns[tsKey].name,
				tsKey,
				field: is(value, Column) ? aliasedTableColumn(value, tableAlias) : value,
				relationTableTsKey: void 0,
				isJson: false,
				selection: []
			});
			let orderByOrig = typeof config.orderBy === "function" ? config.orderBy(aliasedColumns, getOrderByOperators()) : config.orderBy ?? [];
			if (!Array.isArray(orderByOrig)) orderByOrig = [orderByOrig];
			orderBy = orderByOrig.map((orderByValue) => {
				if (is(orderByValue, Column)) return aliasedTableColumn(orderByValue, tableAlias);
				return mapColumnsInSQLToAlias(orderByValue, tableAlias);
			});
			limit = config.limit;
			offset = config.offset;
			for (const { tsKey: selectedRelationTsKey, queryConfig: selectedRelationConfigValue, relation } of selectedRelations) {
				const normalizedRelation = normalizeRelation(schema, tableNamesMap, relation);
				const relationTableTsName = tableNamesMap[getTableUniqueName(relation.referencedTable)];
				const relationTableAlias = `${tableAlias}_${selectedRelationTsKey}`;
				const joinOn2 = and(...normalizedRelation.fields.map((field2, i) => eq(aliasedTableColumn(normalizedRelation.references[i], relationTableAlias), aliasedTableColumn(field2, tableAlias))));
				const builtRelation = this.buildRelationalQuery({
					fullSchema,
					schema,
					tableNamesMap,
					table: fullSchema[relationTableTsName],
					tableConfig: schema[relationTableTsName],
					queryConfig: is(relation, One) ? selectedRelationConfigValue === true ? { limit: 1 } : {
						...selectedRelationConfigValue,
						limit: 1
					} : selectedRelationConfigValue,
					tableAlias: relationTableAlias,
					joinOn: joinOn2,
					nestedQueryRelation: relation
				});
				const field = sql`(${builtRelation.sql})`.as(selectedRelationTsKey);
				selection.push({
					dbKey: selectedRelationTsKey,
					tsKey: selectedRelationTsKey,
					field,
					relationTableTsKey: relationTableTsName,
					isJson: true,
					selection: builtRelation.selection
				});
			}
		}
		if (selection.length === 0) throw new DrizzleError({ message: `No fields selected for table "${tableConfig.tsName}" ("${tableAlias}"). You need to have at least one item in "columns", "with" or "extras". If you need to select all columns, omit the "columns" key or set it to undefined.` });
		let result;
		where = and(joinOn, where);
		if (nestedQueryRelation) {
			let field = sql`json_array(${sql.join(selection.map(({ field: field2 }) => is(field2, SQLiteColumn) ? sql.identifier(this.casing.getColumnCasing(field2)) : is(field2, SQL.Aliased) ? field2.sql : field2), sql`, `)})`;
			if (is(nestedQueryRelation, Many)) field = sql`coalesce(json_group_array(${field}), json_array())`;
			const nestedSelection = [{
				dbKey: "data",
				tsKey: "data",
				field: field.as("data"),
				isJson: true,
				relationTableTsKey: tableConfig.tsName,
				selection
			}];
			if (limit !== void 0 || offset !== void 0 || orderBy.length > 0) {
				result = this.buildSelectQuery({
					table: aliasedTable(table, tableAlias),
					fields: {},
					fieldsFlat: [{
						path: [],
						field: sql.raw("*")
					}],
					where,
					limit,
					offset,
					orderBy,
					setOperators: []
				});
				where = void 0;
				limit = void 0;
				offset = void 0;
				orderBy = void 0;
			} else result = aliasedTable(table, tableAlias);
			result = this.buildSelectQuery({
				table: is(result, SQLiteTable) ? result : new Subquery(result, {}, tableAlias),
				fields: {},
				fieldsFlat: nestedSelection.map(({ field: field2 }) => ({
					path: [],
					field: is(field2, Column) ? aliasedTableColumn(field2, tableAlias) : field2
				})),
				joins,
				where,
				limit,
				offset,
				orderBy,
				setOperators: []
			});
		} else result = this.buildSelectQuery({
			table: aliasedTable(table, tableAlias),
			fields: {},
			fieldsFlat: selection.map(({ field }) => ({
				path: [],
				field: is(field, Column) ? aliasedTableColumn(field, tableAlias) : field
			})),
			joins,
			where,
			limit,
			offset,
			orderBy,
			setOperators: []
		});
		return {
			tableTsKey: tableConfig.tsName,
			sql: result,
			selection
		};
	}
};
var SQLiteSyncDialect = class extends SQLiteDialect {
	static [entityKind] = "SQLiteSyncDialect";
	migrate(migrations, session, config) {
		const migrationsTable = config === void 0 ? "__drizzle_migrations" : typeof config === "string" ? "__drizzle_migrations" : config.migrationsTable ?? "__drizzle_migrations";
		const migrationTableCreate = sql`
			CREATE TABLE IF NOT EXISTS ${sql.identifier(migrationsTable)} (
				id SERIAL PRIMARY KEY,
				hash text NOT NULL,
				created_at numeric
			)
		`;
		session.run(migrationTableCreate);
		const lastDbMigration = session.values(sql`SELECT id, hash, created_at FROM ${sql.identifier(migrationsTable)} ORDER BY created_at DESC LIMIT 1`)[0] ?? void 0;
		session.run(sql`BEGIN`);
		try {
			for (const migration of migrations) if (!lastDbMigration || Number(lastDbMigration[2]) < migration.folderMillis) {
				for (const stmt of migration.sql) session.run(sql.raw(stmt));
				session.run(sql`INSERT INTO ${sql.identifier(migrationsTable)} ("hash", "created_at") VALUES(${migration.hash}, ${migration.folderMillis})`);
			}
			session.run(sql`COMMIT`);
		} catch (e) {
			session.run(sql`ROLLBACK`);
			throw e;
		}
	}
};
//#endregion
//#region node_modules/drizzle-orm/query-builders/query-builder.js
var TypedQueryBuilder = class {
	static [entityKind] = "TypedQueryBuilder";
	/** @internal */
	getSelectedFields() {
		return this._.selectedFields;
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/query-builders/select.js
var SQLiteSelectBuilder = class {
	static [entityKind] = "SQLiteSelectBuilder";
	fields;
	session;
	dialect;
	withList;
	distinct;
	constructor(config) {
		this.fields = config.fields;
		this.session = config.session;
		this.dialect = config.dialect;
		this.withList = config.withList;
		this.distinct = config.distinct;
	}
	from(source) {
		const isPartialSelect = !!this.fields;
		let fields;
		if (this.fields) fields = this.fields;
		else if (is(source, Subquery)) fields = Object.fromEntries(Object.keys(source._.selectedFields).map((key) => [key, source[key]]));
		else if (is(source, SQLiteViewBase)) fields = source[ViewBaseConfig].selectedFields;
		else if (is(source, SQL)) fields = {};
		else fields = getTableColumns(source);
		return new SQLiteSelectBase({
			table: source,
			fields,
			isPartialSelect,
			session: this.session,
			dialect: this.dialect,
			withList: this.withList,
			distinct: this.distinct
		});
	}
};
var SQLiteSelectQueryBuilderBase = class extends TypedQueryBuilder {
	static [entityKind] = "SQLiteSelectQueryBuilder";
	_;
	/** @internal */
	config;
	joinsNotNullableMap;
	tableName;
	isPartialSelect;
	session;
	dialect;
	cacheConfig = void 0;
	usedTables = /* @__PURE__ */ new Set();
	constructor({ table, fields, isPartialSelect, session, dialect, withList, distinct }) {
		super();
		this.config = {
			withList,
			table,
			fields: { ...fields },
			distinct,
			setOperators: []
		};
		this.isPartialSelect = isPartialSelect;
		this.session = session;
		this.dialect = dialect;
		this._ = {
			selectedFields: fields,
			config: this.config
		};
		this.tableName = getTableLikeName(table);
		this.joinsNotNullableMap = typeof this.tableName === "string" ? { [this.tableName]: true } : {};
		for (const item of extractUsedTable(table)) this.usedTables.add(item);
	}
	/** @internal */
	getUsedTables() {
		return [...this.usedTables];
	}
	createJoin(joinType) {
		return (table, on) => {
			const baseTableName = this.tableName;
			const tableName = getTableLikeName(table);
			for (const item of extractUsedTable(table)) this.usedTables.add(item);
			if (typeof tableName === "string" && this.config.joins?.some((join) => join.alias === tableName)) throw new Error(`Alias "${tableName}" is already used in this query`);
			if (!this.isPartialSelect) {
				if (Object.keys(this.joinsNotNullableMap).length === 1 && typeof baseTableName === "string") this.config.fields = { [baseTableName]: this.config.fields };
				if (typeof tableName === "string" && !is(table, SQL)) {
					const selection = is(table, Subquery) ? table._.selectedFields : is(table, View) ? table[ViewBaseConfig].selectedFields : table[Table.Symbol.Columns];
					this.config.fields[tableName] = selection;
				}
			}
			if (typeof on === "function") on = on(new Proxy(this.config.fields, new SelectionProxyHandler({
				sqlAliasedBehavior: "sql",
				sqlBehavior: "sql"
			})));
			if (!this.config.joins) this.config.joins = [];
			this.config.joins.push({
				on,
				table,
				joinType,
				alias: tableName
			});
			if (typeof tableName === "string") switch (joinType) {
				case "left":
					this.joinsNotNullableMap[tableName] = false;
					break;
				case "right":
					this.joinsNotNullableMap = Object.fromEntries(Object.entries(this.joinsNotNullableMap).map(([key]) => [key, false]));
					this.joinsNotNullableMap[tableName] = true;
					break;
				case "cross":
				case "inner":
					this.joinsNotNullableMap[tableName] = true;
					break;
				case "full":
					this.joinsNotNullableMap = Object.fromEntries(Object.entries(this.joinsNotNullableMap).map(([key]) => [key, false]));
					this.joinsNotNullableMap[tableName] = false;
					break;
			}
			return this;
		};
	}
	/**
	* Executes a `left join` operation by adding another table to the current query.
	*
	* Calling this method associates each row of the table with the corresponding row from the joined table, if a match is found. If no matching row exists, it sets all columns of the joined table to null.
	*
	* See docs: {@link https://orm.drizzle.team/docs/joins#left-join}
	*
	* @param table the table to join.
	* @param on the `on` clause.
	*
	* @example
	*
	* ```ts
	* // Select all users and their pets
	* const usersWithPets: { user: User; pets: Pet | null; }[] = await db.select()
	*   .from(users)
	*   .leftJoin(pets, eq(users.id, pets.ownerId))
	*
	* // Select userId and petId
	* const usersIdsAndPetIds: { userId: number; petId: number | null; }[] = await db.select({
	*   userId: users.id,
	*   petId: pets.id,
	* })
	*   .from(users)
	*   .leftJoin(pets, eq(users.id, pets.ownerId))
	* ```
	*/
	leftJoin = this.createJoin("left");
	/**
	* Executes a `right join` operation by adding another table to the current query.
	*
	* Calling this method associates each row of the joined table with the corresponding row from the main table, if a match is found. If no matching row exists, it sets all columns of the main table to null.
	*
	* See docs: {@link https://orm.drizzle.team/docs/joins#right-join}
	*
	* @param table the table to join.
	* @param on the `on` clause.
	*
	* @example
	*
	* ```ts
	* // Select all users and their pets
	* const usersWithPets: { user: User | null; pets: Pet; }[] = await db.select()
	*   .from(users)
	*   .rightJoin(pets, eq(users.id, pets.ownerId))
	*
	* // Select userId and petId
	* const usersIdsAndPetIds: { userId: number | null; petId: number; }[] = await db.select({
	*   userId: users.id,
	*   petId: pets.id,
	* })
	*   .from(users)
	*   .rightJoin(pets, eq(users.id, pets.ownerId))
	* ```
	*/
	rightJoin = this.createJoin("right");
	/**
	* Executes an `inner join` operation, creating a new table by combining rows from two tables that have matching values.
	*
	* Calling this method retrieves rows that have corresponding entries in both joined tables. Rows without matching entries in either table are excluded, resulting in a table that includes only matching pairs.
	*
	* See docs: {@link https://orm.drizzle.team/docs/joins#inner-join}
	*
	* @param table the table to join.
	* @param on the `on` clause.
	*
	* @example
	*
	* ```ts
	* // Select all users and their pets
	* const usersWithPets: { user: User; pets: Pet; }[] = await db.select()
	*   .from(users)
	*   .innerJoin(pets, eq(users.id, pets.ownerId))
	*
	* // Select userId and petId
	* const usersIdsAndPetIds: { userId: number; petId: number; }[] = await db.select({
	*   userId: users.id,
	*   petId: pets.id,
	* })
	*   .from(users)
	*   .innerJoin(pets, eq(users.id, pets.ownerId))
	* ```
	*/
	innerJoin = this.createJoin("inner");
	/**
	* Executes a `full join` operation by combining rows from two tables into a new table.
	*
	* Calling this method retrieves all rows from both main and joined tables, merging rows with matching values and filling in `null` for non-matching columns.
	*
	* See docs: {@link https://orm.drizzle.team/docs/joins#full-join}
	*
	* @param table the table to join.
	* @param on the `on` clause.
	*
	* @example
	*
	* ```ts
	* // Select all users and their pets
	* const usersWithPets: { user: User | null; pets: Pet | null; }[] = await db.select()
	*   .from(users)
	*   .fullJoin(pets, eq(users.id, pets.ownerId))
	*
	* // Select userId and petId
	* const usersIdsAndPetIds: { userId: number | null; petId: number | null; }[] = await db.select({
	*   userId: users.id,
	*   petId: pets.id,
	* })
	*   .from(users)
	*   .fullJoin(pets, eq(users.id, pets.ownerId))
	* ```
	*/
	fullJoin = this.createJoin("full");
	/**
	* Executes a `cross join` operation by combining rows from two tables into a new table.
	*
	* Calling this method retrieves all rows from both main and joined tables, merging all rows from each table.
	*
	* See docs: {@link https://orm.drizzle.team/docs/joins#cross-join}
	*
	* @param table the table to join.
	*
	* @example
	*
	* ```ts
	* // Select all users, each user with every pet
	* const usersWithPets: { user: User; pets: Pet; }[] = await db.select()
	*   .from(users)
	*   .crossJoin(pets)
	*
	* // Select userId and petId
	* const usersIdsAndPetIds: { userId: number; petId: number; }[] = await db.select({
	*   userId: users.id,
	*   petId: pets.id,
	* })
	*   .from(users)
	*   .crossJoin(pets)
	* ```
	*/
	crossJoin = this.createJoin("cross");
	createSetOperator(type, isAll) {
		return (rightSelection) => {
			const rightSelect = typeof rightSelection === "function" ? rightSelection(getSQLiteSetOperators()) : rightSelection;
			if (!haveSameKeys(this.getSelectedFields(), rightSelect.getSelectedFields())) throw new Error("Set operator error (union / intersect / except): selected fields are not the same or are in a different order");
			this.config.setOperators.push({
				type,
				isAll,
				rightSelect
			});
			return this;
		};
	}
	/**
	* Adds `union` set operator to the query.
	*
	* Calling this method will combine the result sets of the `select` statements and remove any duplicate rows that appear across them.
	*
	* See docs: {@link https://orm.drizzle.team/docs/set-operations#union}
	*
	* @example
	*
	* ```ts
	* // Select all unique names from customers and users tables
	* await db.select({ name: users.name })
	*   .from(users)
	*   .union(
	*     db.select({ name: customers.name }).from(customers)
	*   );
	* // or
	* import { union } from 'drizzle-orm/sqlite-core'
	*
	* await union(
	*   db.select({ name: users.name }).from(users),
	*   db.select({ name: customers.name }).from(customers)
	* );
	* ```
	*/
	union = this.createSetOperator("union", false);
	/**
	* Adds `union all` set operator to the query.
	*
	* Calling this method will combine the result-set of the `select` statements and keep all duplicate rows that appear across them.
	*
	* See docs: {@link https://orm.drizzle.team/docs/set-operations#union-all}
	*
	* @example
	*
	* ```ts
	* // Select all transaction ids from both online and in-store sales
	* await db.select({ transaction: onlineSales.transactionId })
	*   .from(onlineSales)
	*   .unionAll(
	*     db.select({ transaction: inStoreSales.transactionId }).from(inStoreSales)
	*   );
	* // or
	* import { unionAll } from 'drizzle-orm/sqlite-core'
	*
	* await unionAll(
	*   db.select({ transaction: onlineSales.transactionId }).from(onlineSales),
	*   db.select({ transaction: inStoreSales.transactionId }).from(inStoreSales)
	* );
	* ```
	*/
	unionAll = this.createSetOperator("union", true);
	/**
	* Adds `intersect` set operator to the query.
	*
	* Calling this method will retain only the rows that are present in both result sets and eliminate duplicates.
	*
	* See docs: {@link https://orm.drizzle.team/docs/set-operations#intersect}
	*
	* @example
	*
	* ```ts
	* // Select course names that are offered in both departments A and B
	* await db.select({ courseName: depA.courseName })
	*   .from(depA)
	*   .intersect(
	*     db.select({ courseName: depB.courseName }).from(depB)
	*   );
	* // or
	* import { intersect } from 'drizzle-orm/sqlite-core'
	*
	* await intersect(
	*   db.select({ courseName: depA.courseName }).from(depA),
	*   db.select({ courseName: depB.courseName }).from(depB)
	* );
	* ```
	*/
	intersect = this.createSetOperator("intersect", false);
	/**
	* Adds `except` set operator to the query.
	*
	* Calling this method will retrieve all unique rows from the left query, except for the rows that are present in the result set of the right query.
	*
	* See docs: {@link https://orm.drizzle.team/docs/set-operations#except}
	*
	* @example
	*
	* ```ts
	* // Select all courses offered in department A but not in department B
	* await db.select({ courseName: depA.courseName })
	*   .from(depA)
	*   .except(
	*     db.select({ courseName: depB.courseName }).from(depB)
	*   );
	* // or
	* import { except } from 'drizzle-orm/sqlite-core'
	*
	* await except(
	*   db.select({ courseName: depA.courseName }).from(depA),
	*   db.select({ courseName: depB.courseName }).from(depB)
	* );
	* ```
	*/
	except = this.createSetOperator("except", false);
	/** @internal */
	addSetOperators(setOperators) {
		this.config.setOperators.push(...setOperators);
		return this;
	}
	/**
	* Adds a `where` clause to the query.
	*
	* Calling this method will select only those rows that fulfill a specified condition.
	*
	* See docs: {@link https://orm.drizzle.team/docs/select#filtering}
	*
	* @param where the `where` clause.
	*
	* @example
	* You can use conditional operators and `sql function` to filter the rows to be selected.
	*
	* ```ts
	* // Select all cars with green color
	* await db.select().from(cars).where(eq(cars.color, 'green'));
	* // or
	* await db.select().from(cars).where(sql`${cars.color} = 'green'`)
	* ```
	*
	* You can logically combine conditional operators with `and()` and `or()` operators:
	*
	* ```ts
	* // Select all BMW cars with a green color
	* await db.select().from(cars).where(and(eq(cars.color, 'green'), eq(cars.brand, 'BMW')));
	*
	* // Select all cars with the green or blue color
	* await db.select().from(cars).where(or(eq(cars.color, 'green'), eq(cars.color, 'blue')));
	* ```
	*/
	where(where) {
		if (typeof where === "function") where = where(new Proxy(this.config.fields, new SelectionProxyHandler({
			sqlAliasedBehavior: "sql",
			sqlBehavior: "sql"
		})));
		this.config.where = where;
		return this;
	}
	/**
	* Adds a `having` clause to the query.
	*
	* Calling this method will select only those rows that fulfill a specified condition. It is typically used with aggregate functions to filter the aggregated data based on a specified condition.
	*
	* See docs: {@link https://orm.drizzle.team/docs/select#aggregations}
	*
	* @param having the `having` clause.
	*
	* @example
	*
	* ```ts
	* // Select all brands with more than one car
	* await db.select({
	* 	brand: cars.brand,
	* 	count: sql<number>`cast(count(${cars.id}) as int)`,
	* })
	*   .from(cars)
	*   .groupBy(cars.brand)
	*   .having(({ count }) => gt(count, 1));
	* ```
	*/
	having(having) {
		if (typeof having === "function") having = having(new Proxy(this.config.fields, new SelectionProxyHandler({
			sqlAliasedBehavior: "sql",
			sqlBehavior: "sql"
		})));
		this.config.having = having;
		return this;
	}
	groupBy(...columns) {
		if (typeof columns[0] === "function") {
			const groupBy = columns[0](new Proxy(this.config.fields, new SelectionProxyHandler({
				sqlAliasedBehavior: "alias",
				sqlBehavior: "sql"
			})));
			this.config.groupBy = Array.isArray(groupBy) ? groupBy : [groupBy];
		} else this.config.groupBy = columns;
		return this;
	}
	orderBy(...columns) {
		if (typeof columns[0] === "function") {
			const orderBy = columns[0](new Proxy(this.config.fields, new SelectionProxyHandler({
				sqlAliasedBehavior: "alias",
				sqlBehavior: "sql"
			})));
			const orderByArray = Array.isArray(orderBy) ? orderBy : [orderBy];
			if (this.config.setOperators.length > 0) this.config.setOperators.at(-1).orderBy = orderByArray;
			else this.config.orderBy = orderByArray;
		} else {
			const orderByArray = columns;
			if (this.config.setOperators.length > 0) this.config.setOperators.at(-1).orderBy = orderByArray;
			else this.config.orderBy = orderByArray;
		}
		return this;
	}
	/**
	* Adds a `limit` clause to the query.
	*
	* Calling this method will set the maximum number of rows that will be returned by this query.
	*
	* See docs: {@link https://orm.drizzle.team/docs/select#limit--offset}
	*
	* @param limit the `limit` clause.
	*
	* @example
	*
	* ```ts
	* // Get the first 10 people from this query.
	* await db.select().from(people).limit(10);
	* ```
	*/
	limit(limit) {
		if (this.config.setOperators.length > 0) this.config.setOperators.at(-1).limit = limit;
		else this.config.limit = limit;
		return this;
	}
	/**
	* Adds an `offset` clause to the query.
	*
	* Calling this method will skip a number of rows when returning results from this query.
	*
	* See docs: {@link https://orm.drizzle.team/docs/select#limit--offset}
	*
	* @param offset the `offset` clause.
	*
	* @example
	*
	* ```ts
	* // Get the 10th-20th people from this query.
	* await db.select().from(people).offset(10).limit(10);
	* ```
	*/
	offset(offset) {
		if (this.config.setOperators.length > 0) this.config.setOperators.at(-1).offset = offset;
		else this.config.offset = offset;
		return this;
	}
	/** @internal */
	getSQL() {
		return this.dialect.buildSelectQuery(this.config);
	}
	toSQL() {
		const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
		return rest;
	}
	as(alias) {
		const usedTables = [];
		usedTables.push(...extractUsedTable(this.config.table));
		if (this.config.joins) for (const it of this.config.joins) usedTables.push(...extractUsedTable(it.table));
		return new Proxy(new Subquery(this.getSQL(), this.config.fields, alias, false, [...new Set(usedTables)]), new SelectionProxyHandler({
			alias,
			sqlAliasedBehavior: "alias",
			sqlBehavior: "error"
		}));
	}
	/** @internal */
	getSelectedFields() {
		return new Proxy(this.config.fields, new SelectionProxyHandler({
			alias: this.tableName,
			sqlAliasedBehavior: "alias",
			sqlBehavior: "error"
		}));
	}
	$dynamic() {
		return this;
	}
};
var SQLiteSelectBase = class extends SQLiteSelectQueryBuilderBase {
	static [entityKind] = "SQLiteSelect";
	/** @internal */
	_prepare(isOneTimeQuery = true) {
		if (!this.session) throw new Error("Cannot execute a query on a query builder. Please use a database instance instead.");
		const fieldsList = orderSelectedFields(this.config.fields);
		const query = this.session[isOneTimeQuery ? "prepareOneTimeQuery" : "prepareQuery"](this.dialect.sqlToQuery(this.getSQL()), fieldsList, "all", true, void 0, {
			type: "select",
			tables: [...this.usedTables]
		}, this.cacheConfig);
		query.joinsNotNullableMap = this.joinsNotNullableMap;
		return query;
	}
	$withCache(config) {
		this.cacheConfig = config === void 0 ? {
			config: {},
			enable: true,
			autoInvalidate: true
		} : config === false ? { enable: false } : {
			enable: true,
			autoInvalidate: true,
			...config
		};
		return this;
	}
	prepare() {
		return this._prepare(false);
	}
	run = (placeholderValues) => {
		return this._prepare().run(placeholderValues);
	};
	all = (placeholderValues) => {
		return this._prepare().all(placeholderValues);
	};
	get = (placeholderValues) => {
		return this._prepare().get(placeholderValues);
	};
	values = (placeholderValues) => {
		return this._prepare().values(placeholderValues);
	};
	async execute() {
		return this.all();
	}
};
applyMixins(SQLiteSelectBase, [QueryPromise]);
function createSetOperator(type, isAll) {
	return (leftSelect, rightSelect, ...restSelects) => {
		const setOperators = [rightSelect, ...restSelects].map((select) => ({
			type,
			isAll,
			rightSelect: select
		}));
		for (const setOperator of setOperators) if (!haveSameKeys(leftSelect.getSelectedFields(), setOperator.rightSelect.getSelectedFields())) throw new Error("Set operator error (union / intersect / except): selected fields are not the same or are in a different order");
		return leftSelect.addSetOperators(setOperators);
	};
}
const getSQLiteSetOperators = () => ({
	union,
	unionAll,
	intersect,
	except
});
const union = createSetOperator("union", false);
const unionAll = createSetOperator("union", true);
const intersect = createSetOperator("intersect", false);
const except = createSetOperator("except", false);
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/query-builders/query-builder.js
var QueryBuilder = class {
	static [entityKind] = "SQLiteQueryBuilder";
	dialect;
	dialectConfig;
	constructor(dialect) {
		this.dialect = is(dialect, SQLiteDialect) ? dialect : void 0;
		this.dialectConfig = is(dialect, SQLiteDialect) ? void 0 : dialect;
	}
	$with = (alias, selection) => {
		const queryBuilder = this;
		const as = (qb) => {
			if (typeof qb === "function") qb = qb(queryBuilder);
			return new Proxy(new WithSubquery(qb.getSQL(), selection ?? ("getSelectedFields" in qb ? qb.getSelectedFields() ?? {} : {}), alias, true), new SelectionProxyHandler({
				alias,
				sqlAliasedBehavior: "alias",
				sqlBehavior: "error"
			}));
		};
		return { as };
	};
	with(...queries) {
		const self = this;
		function select(fields) {
			return new SQLiteSelectBuilder({
				fields: fields ?? void 0,
				session: void 0,
				dialect: self.getDialect(),
				withList: queries
			});
		}
		function selectDistinct(fields) {
			return new SQLiteSelectBuilder({
				fields: fields ?? void 0,
				session: void 0,
				dialect: self.getDialect(),
				withList: queries,
				distinct: true
			});
		}
		return {
			select,
			selectDistinct
		};
	}
	select(fields) {
		return new SQLiteSelectBuilder({
			fields: fields ?? void 0,
			session: void 0,
			dialect: this.getDialect()
		});
	}
	selectDistinct(fields) {
		return new SQLiteSelectBuilder({
			fields: fields ?? void 0,
			session: void 0,
			dialect: this.getDialect(),
			distinct: true
		});
	}
	getDialect() {
		if (!this.dialect) this.dialect = new SQLiteSyncDialect(this.dialectConfig);
		return this.dialect;
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/query-builders/insert.js
var SQLiteInsertBuilder = class {
	constructor(table, session, dialect, withList) {
		this.table = table;
		this.session = session;
		this.dialect = dialect;
		this.withList = withList;
	}
	static [entityKind] = "SQLiteInsertBuilder";
	values(values) {
		values = Array.isArray(values) ? values : [values];
		if (values.length === 0) throw new Error("values() must be called with at least one value");
		const mappedValues = values.map((entry) => {
			const result = {};
			const cols = this.table[Table.Symbol.Columns];
			for (const colKey of Object.keys(entry)) {
				const colValue = entry[colKey];
				result[colKey] = is(colValue, SQL) ? colValue : new Param(colValue, cols[colKey]);
			}
			return result;
		});
		return new SQLiteInsertBase(this.table, mappedValues, this.session, this.dialect, this.withList);
	}
	select(selectQuery) {
		const select = typeof selectQuery === "function" ? selectQuery(new QueryBuilder()) : selectQuery;
		if (!is(select, SQL) && !haveSameKeys(this.table[Columns], select._.selectedFields)) throw new Error("Insert select error: selected fields are not the same or are in a different order compared to the table definition");
		return new SQLiteInsertBase(this.table, select, this.session, this.dialect, this.withList, true);
	}
};
var SQLiteInsertBase = class extends QueryPromise {
	constructor(table, values, session, dialect, withList, select) {
		super();
		this.session = session;
		this.dialect = dialect;
		this.config = {
			table,
			values,
			withList,
			select
		};
	}
	static [entityKind] = "SQLiteInsert";
	/** @internal */
	config;
	returning(fields = this.config.table[SQLiteTable.Symbol.Columns]) {
		this.config.returning = orderSelectedFields(fields);
		return this;
	}
	/**
	* Adds an `on conflict do nothing` clause to the query.
	*
	* Calling this method simply avoids inserting a row as its alternative action.
	*
	* See docs: {@link https://orm.drizzle.team/docs/insert#on-conflict-do-nothing}
	*
	* @param config The `target` and `where` clauses.
	*
	* @example
	* ```ts
	* // Insert one row and cancel the insert if there's a conflict
	* await db.insert(cars)
	*   .values({ id: 1, brand: 'BMW' })
	*   .onConflictDoNothing();
	*
	* // Explicitly specify conflict target
	* await db.insert(cars)
	*   .values({ id: 1, brand: 'BMW' })
	*   .onConflictDoNothing({ target: cars.id });
	* ```
	*/
	onConflictDoNothing(config = {}) {
		if (!this.config.onConflict) this.config.onConflict = [];
		if (config.target === void 0) this.config.onConflict.push(sql` on conflict do nothing`);
		else {
			const targetSql = Array.isArray(config.target) ? sql`${config.target}` : sql`${[config.target]}`;
			const whereSql = config.where ? sql` where ${config.where}` : sql``;
			this.config.onConflict.push(sql` on conflict ${targetSql} do nothing${whereSql}`);
		}
		return this;
	}
	/**
	* Adds an `on conflict do update` clause to the query.
	*
	* Calling this method will update the existing row that conflicts with the row proposed for insertion as its alternative action.
	*
	* See docs: {@link https://orm.drizzle.team/docs/insert#upserts-and-conflicts}
	*
	* @param config The `target`, `set` and `where` clauses.
	*
	* @example
	* ```ts
	* // Update the row if there's a conflict
	* await db.insert(cars)
	*   .values({ id: 1, brand: 'BMW' })
	*   .onConflictDoUpdate({
	*     target: cars.id,
	*     set: { brand: 'Porsche' }
	*   });
	*
	* // Upsert with 'where' clause
	* await db.insert(cars)
	*   .values({ id: 1, brand: 'BMW' })
	*   .onConflictDoUpdate({
	*     target: cars.id,
	*     set: { brand: 'newBMW' },
	*     where: sql`${cars.createdAt} > '2023-01-01'::date`,
	*   });
	* ```
	*/
	onConflictDoUpdate(config) {
		if (config.where && (config.targetWhere || config.setWhere)) throw new Error("You cannot use both \"where\" and \"targetWhere\"/\"setWhere\" at the same time - \"where\" is deprecated, use \"targetWhere\" or \"setWhere\" instead.");
		if (!this.config.onConflict) this.config.onConflict = [];
		const whereSql = config.where ? sql` where ${config.where}` : void 0;
		const targetWhereSql = config.targetWhere ? sql` where ${config.targetWhere}` : void 0;
		const setWhereSql = config.setWhere ? sql` where ${config.setWhere}` : void 0;
		const targetSql = Array.isArray(config.target) ? sql`${config.target}` : sql`${[config.target]}`;
		const setSql = this.dialect.buildUpdateSet(this.config.table, mapUpdateSet(this.config.table, config.set));
		this.config.onConflict.push(sql` on conflict ${targetSql}${targetWhereSql} do update set ${setSql}${whereSql}${setWhereSql}`);
		return this;
	}
	/** @internal */
	getSQL() {
		return this.dialect.buildInsertQuery(this.config);
	}
	toSQL() {
		const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
		return rest;
	}
	/** @internal */
	_prepare(isOneTimeQuery = true) {
		return this.session[isOneTimeQuery ? "prepareOneTimeQuery" : "prepareQuery"](this.dialect.sqlToQuery(this.getSQL()), this.config.returning, this.config.returning ? "all" : "run", true, void 0, {
			type: "insert",
			tables: extractUsedTable(this.config.table)
		});
	}
	prepare() {
		return this._prepare(false);
	}
	run = (placeholderValues) => {
		return this._prepare().run(placeholderValues);
	};
	all = (placeholderValues) => {
		return this._prepare().all(placeholderValues);
	};
	get = (placeholderValues) => {
		return this._prepare().get(placeholderValues);
	};
	values = (placeholderValues) => {
		return this._prepare().values(placeholderValues);
	};
	async execute() {
		return this.config.returning ? this.all() : this.run();
	}
	$dynamic() {
		return this;
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/query-builders/update.js
var SQLiteUpdateBuilder = class {
	constructor(table, session, dialect, withList) {
		this.table = table;
		this.session = session;
		this.dialect = dialect;
		this.withList = withList;
	}
	static [entityKind] = "SQLiteUpdateBuilder";
	set(values) {
		return new SQLiteUpdateBase(this.table, mapUpdateSet(this.table, values), this.session, this.dialect, this.withList);
	}
};
var SQLiteUpdateBase = class extends QueryPromise {
	constructor(table, set, session, dialect, withList) {
		super();
		this.session = session;
		this.dialect = dialect;
		this.config = {
			set,
			table,
			withList,
			joins: []
		};
	}
	static [entityKind] = "SQLiteUpdate";
	/** @internal */
	config;
	from(source) {
		this.config.from = source;
		return this;
	}
	createJoin(joinType) {
		return (table, on) => {
			const tableName = getTableLikeName(table);
			if (typeof tableName === "string" && this.config.joins.some((join) => join.alias === tableName)) throw new Error(`Alias "${tableName}" is already used in this query`);
			if (typeof on === "function") {
				const from = this.config.from ? is(table, SQLiteTable) ? table[Table.Symbol.Columns] : is(table, Subquery) ? table._.selectedFields : is(table, SQLiteViewBase) ? table[ViewBaseConfig].selectedFields : void 0 : void 0;
				on = on(new Proxy(this.config.table[Table.Symbol.Columns], new SelectionProxyHandler({
					sqlAliasedBehavior: "sql",
					sqlBehavior: "sql"
				})), from && new Proxy(from, new SelectionProxyHandler({
					sqlAliasedBehavior: "sql",
					sqlBehavior: "sql"
				})));
			}
			this.config.joins.push({
				on,
				table,
				joinType,
				alias: tableName
			});
			return this;
		};
	}
	leftJoin = this.createJoin("left");
	rightJoin = this.createJoin("right");
	innerJoin = this.createJoin("inner");
	fullJoin = this.createJoin("full");
	/**
	* Adds a 'where' clause to the query.
	*
	* Calling this method will update only those rows that fulfill a specified condition.
	*
	* See docs: {@link https://orm.drizzle.team/docs/update}
	*
	* @param where the 'where' clause.
	*
	* @example
	* You can use conditional operators and `sql function` to filter the rows to be updated.
	*
	* ```ts
	* // Update all cars with green color
	* db.update(cars).set({ color: 'red' })
	*   .where(eq(cars.color, 'green'));
	* // or
	* db.update(cars).set({ color: 'red' })
	*   .where(sql`${cars.color} = 'green'`)
	* ```
	*
	* You can logically combine conditional operators with `and()` and `or()` operators:
	*
	* ```ts
	* // Update all BMW cars with a green color
	* db.update(cars).set({ color: 'red' })
	*   .where(and(eq(cars.color, 'green'), eq(cars.brand, 'BMW')));
	*
	* // Update all cars with the green or blue color
	* db.update(cars).set({ color: 'red' })
	*   .where(or(eq(cars.color, 'green'), eq(cars.color, 'blue')));
	* ```
	*/
	where(where) {
		this.config.where = where;
		return this;
	}
	orderBy(...columns) {
		if (typeof columns[0] === "function") {
			const orderBy = columns[0](new Proxy(this.config.table[Table.Symbol.Columns], new SelectionProxyHandler({
				sqlAliasedBehavior: "alias",
				sqlBehavior: "sql"
			})));
			const orderByArray = Array.isArray(orderBy) ? orderBy : [orderBy];
			this.config.orderBy = orderByArray;
		} else {
			const orderByArray = columns;
			this.config.orderBy = orderByArray;
		}
		return this;
	}
	limit(limit) {
		this.config.limit = limit;
		return this;
	}
	returning(fields = this.config.table[SQLiteTable.Symbol.Columns]) {
		this.config.returning = orderSelectedFields(fields);
		return this;
	}
	/** @internal */
	getSQL() {
		return this.dialect.buildUpdateQuery(this.config);
	}
	toSQL() {
		const { typings: _typings, ...rest } = this.dialect.sqlToQuery(this.getSQL());
		return rest;
	}
	/** @internal */
	_prepare(isOneTimeQuery = true) {
		return this.session[isOneTimeQuery ? "prepareOneTimeQuery" : "prepareQuery"](this.dialect.sqlToQuery(this.getSQL()), this.config.returning, this.config.returning ? "all" : "run", true, void 0, {
			type: "insert",
			tables: extractUsedTable(this.config.table)
		});
	}
	prepare() {
		return this._prepare(false);
	}
	run = (placeholderValues) => {
		return this._prepare().run(placeholderValues);
	};
	all = (placeholderValues) => {
		return this._prepare().all(placeholderValues);
	};
	get = (placeholderValues) => {
		return this._prepare().get(placeholderValues);
	};
	values = (placeholderValues) => {
		return this._prepare().values(placeholderValues);
	};
	async execute() {
		return this.config.returning ? this.all() : this.run();
	}
	$dynamic() {
		return this;
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/query-builders/count.js
var SQLiteCountBuilder = class SQLiteCountBuilder extends SQL {
	constructor(params) {
		super(SQLiteCountBuilder.buildEmbeddedCount(params.source, params.filters).queryChunks);
		this.params = params;
		this.session = params.session;
		this.sql = SQLiteCountBuilder.buildCount(params.source, params.filters);
	}
	sql;
	static [entityKind] = "SQLiteCountBuilderAsync";
	[Symbol.toStringTag] = "SQLiteCountBuilderAsync";
	session;
	static buildEmbeddedCount(source, filters) {
		return sql`(select count(*) from ${source}${sql.raw(" where ").if(filters)}${filters})`;
	}
	static buildCount(source, filters) {
		return sql`select count(*) from ${source}${sql.raw(" where ").if(filters)}${filters}`;
	}
	then(onfulfilled, onrejected) {
		return Promise.resolve(this.session.count(this.sql)).then(onfulfilled, onrejected);
	}
	catch(onRejected) {
		return this.then(void 0, onRejected);
	}
	finally(onFinally) {
		return this.then((value) => {
			onFinally?.();
			return value;
		}, (reason) => {
			onFinally?.();
			throw reason;
		});
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/query-builders/query.js
var RelationalQueryBuilder = class {
	constructor(mode, fullSchema, schema, tableNamesMap, table, tableConfig, dialect, session) {
		this.mode = mode;
		this.fullSchema = fullSchema;
		this.schema = schema;
		this.tableNamesMap = tableNamesMap;
		this.table = table;
		this.tableConfig = tableConfig;
		this.dialect = dialect;
		this.session = session;
	}
	static [entityKind] = "SQLiteAsyncRelationalQueryBuilder";
	findMany(config) {
		return this.mode === "sync" ? new SQLiteSyncRelationalQuery(this.fullSchema, this.schema, this.tableNamesMap, this.table, this.tableConfig, this.dialect, this.session, config ? config : {}, "many") : new SQLiteRelationalQuery(this.fullSchema, this.schema, this.tableNamesMap, this.table, this.tableConfig, this.dialect, this.session, config ? config : {}, "many");
	}
	findFirst(config) {
		return this.mode === "sync" ? new SQLiteSyncRelationalQuery(this.fullSchema, this.schema, this.tableNamesMap, this.table, this.tableConfig, this.dialect, this.session, config ? {
			...config,
			limit: 1
		} : { limit: 1 }, "first") : new SQLiteRelationalQuery(this.fullSchema, this.schema, this.tableNamesMap, this.table, this.tableConfig, this.dialect, this.session, config ? {
			...config,
			limit: 1
		} : { limit: 1 }, "first");
	}
};
var SQLiteRelationalQuery = class extends QueryPromise {
	constructor(fullSchema, schema, tableNamesMap, table, tableConfig, dialect, session, config, mode) {
		super();
		this.fullSchema = fullSchema;
		this.schema = schema;
		this.tableNamesMap = tableNamesMap;
		this.table = table;
		this.tableConfig = tableConfig;
		this.dialect = dialect;
		this.session = session;
		this.config = config;
		this.mode = mode;
	}
	static [entityKind] = "SQLiteAsyncRelationalQuery";
	/** @internal */
	mode;
	/** @internal */
	getSQL() {
		return this.dialect.buildRelationalQuery({
			fullSchema: this.fullSchema,
			schema: this.schema,
			tableNamesMap: this.tableNamesMap,
			table: this.table,
			tableConfig: this.tableConfig,
			queryConfig: this.config,
			tableAlias: this.tableConfig.tsName
		}).sql;
	}
	/** @internal */
	_prepare(isOneTimeQuery = false) {
		const { query, builtQuery } = this._toSQL();
		return this.session[isOneTimeQuery ? "prepareOneTimeQuery" : "prepareQuery"](builtQuery, void 0, this.mode === "first" ? "get" : "all", true, (rawRows, mapColumnValue) => {
			const rows = rawRows.map((row) => mapRelationalRow(this.schema, this.tableConfig, row, query.selection, mapColumnValue));
			if (this.mode === "first") return rows[0];
			return rows;
		});
	}
	prepare() {
		return this._prepare(false);
	}
	_toSQL() {
		const query = this.dialect.buildRelationalQuery({
			fullSchema: this.fullSchema,
			schema: this.schema,
			tableNamesMap: this.tableNamesMap,
			table: this.table,
			tableConfig: this.tableConfig,
			queryConfig: this.config,
			tableAlias: this.tableConfig.tsName
		});
		return {
			query,
			builtQuery: this.dialect.sqlToQuery(query.sql)
		};
	}
	toSQL() {
		return this._toSQL().builtQuery;
	}
	/** @internal */
	executeRaw() {
		if (this.mode === "first") return this._prepare(false).get();
		return this._prepare(false).all();
	}
	async execute() {
		return this.executeRaw();
	}
};
var SQLiteSyncRelationalQuery = class extends SQLiteRelationalQuery {
	static [entityKind] = "SQLiteSyncRelationalQuery";
	sync() {
		return this.executeRaw();
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/query-builders/raw.js
var SQLiteRaw = class extends QueryPromise {
	constructor(execute, getSQL, action, dialect, mapBatchResult) {
		super();
		this.execute = execute;
		this.getSQL = getSQL;
		this.dialect = dialect;
		this.mapBatchResult = mapBatchResult;
		this.config = { action };
	}
	static [entityKind] = "SQLiteRaw";
	/** @internal */
	config;
	getQuery() {
		return {
			...this.dialect.sqlToQuery(this.getSQL()),
			method: this.config.action
		};
	}
	mapResult(result, isFromBatch) {
		return isFromBatch ? this.mapBatchResult(result) : result;
	}
	_prepare() {
		return this;
	}
	/** @internal */
	isResponseInArrayMode() {
		return false;
	}
};
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/db.js
var BaseSQLiteDatabase = class {
	constructor(resultKind, dialect, session, schema) {
		this.resultKind = resultKind;
		this.dialect = dialect;
		this.session = session;
		this._ = schema ? {
			schema: schema.schema,
			fullSchema: schema.fullSchema,
			tableNamesMap: schema.tableNamesMap
		} : {
			schema: void 0,
			fullSchema: {},
			tableNamesMap: {}
		};
		this.query = {};
		const query = this.query;
		if (this._.schema) for (const [tableName, columns] of Object.entries(this._.schema)) query[tableName] = new RelationalQueryBuilder(resultKind, schema.fullSchema, this._.schema, this._.tableNamesMap, schema.fullSchema[tableName], columns, dialect, session);
		this.$cache = { invalidate: async (_params) => {} };
	}
	static [entityKind] = "BaseSQLiteDatabase";
	query;
	/**
	* Creates a subquery that defines a temporary named result set as a CTE.
	*
	* It is useful for breaking down complex queries into simpler parts and for reusing the result set in subsequent parts of the query.
	*
	* See docs: {@link https://orm.drizzle.team/docs/select#with-clause}
	*
	* @param alias The alias for the subquery.
	*
	* Failure to provide an alias will result in a DrizzleTypeError, preventing the subquery from being referenced in other queries.
	*
	* @example
	*
	* ```ts
	* // Create a subquery with alias 'sq' and use it in the select query
	* const sq = db.$with('sq').as(db.select().from(users).where(eq(users.id, 42)));
	*
	* const result = await db.with(sq).select().from(sq);
	* ```
	*
	* To select arbitrary SQL values as fields in a CTE and reference them in other CTEs or in the main query, you need to add aliases to them:
	*
	* ```ts
	* // Select an arbitrary SQL value as a field in a CTE and reference it in the main query
	* const sq = db.$with('sq').as(db.select({
	*   name: sql<string>`upper(${users.name})`.as('name'),
	* })
	* .from(users));
	*
	* const result = await db.with(sq).select({ name: sq.name }).from(sq);
	* ```
	*/
	$with = (alias, selection) => {
		const self = this;
		const as = (qb) => {
			if (typeof qb === "function") qb = qb(new QueryBuilder(self.dialect));
			return new Proxy(new WithSubquery(qb.getSQL(), selection ?? ("getSelectedFields" in qb ? qb.getSelectedFields() ?? {} : {}), alias, true), new SelectionProxyHandler({
				alias,
				sqlAliasedBehavior: "alias",
				sqlBehavior: "error"
			}));
		};
		return { as };
	};
	$count(source, filters) {
		return new SQLiteCountBuilder({
			source,
			filters,
			session: this.session
		});
	}
	/**
	* Incorporates a previously defined CTE (using `$with`) into the main query.
	*
	* This method allows the main query to reference a temporary named result set.
	*
	* See docs: {@link https://orm.drizzle.team/docs/select#with-clause}
	*
	* @param queries The CTEs to incorporate into the main query.
	*
	* @example
	*
	* ```ts
	* // Define a subquery 'sq' as a CTE using $with
	* const sq = db.$with('sq').as(db.select().from(users).where(eq(users.id, 42)));
	*
	* // Incorporate the CTE 'sq' into the main query and select from it
	* const result = await db.with(sq).select().from(sq);
	* ```
	*/
	with(...queries) {
		const self = this;
		function select(fields) {
			return new SQLiteSelectBuilder({
				fields: fields ?? void 0,
				session: self.session,
				dialect: self.dialect,
				withList: queries
			});
		}
		function selectDistinct(fields) {
			return new SQLiteSelectBuilder({
				fields: fields ?? void 0,
				session: self.session,
				dialect: self.dialect,
				withList: queries,
				distinct: true
			});
		}
		function update(table) {
			return new SQLiteUpdateBuilder(table, self.session, self.dialect, queries);
		}
		function insert(into) {
			return new SQLiteInsertBuilder(into, self.session, self.dialect, queries);
		}
		function delete_(from) {
			return new SQLiteDeleteBase(from, self.session, self.dialect, queries);
		}
		return {
			select,
			selectDistinct,
			update,
			insert,
			delete: delete_
		};
	}
	select(fields) {
		return new SQLiteSelectBuilder({
			fields: fields ?? void 0,
			session: this.session,
			dialect: this.dialect
		});
	}
	selectDistinct(fields) {
		return new SQLiteSelectBuilder({
			fields: fields ?? void 0,
			session: this.session,
			dialect: this.dialect,
			distinct: true
		});
	}
	/**
	* Creates an update query.
	*
	* Calling this method without `.where()` clause will update all rows in a table. The `.where()` clause specifies which rows should be updated.
	*
	* Use `.set()` method to specify which values to update.
	*
	* See docs: {@link https://orm.drizzle.team/docs/update}
	*
	* @param table The table to update.
	*
	* @example
	*
	* ```ts
	* // Update all rows in the 'cars' table
	* await db.update(cars).set({ color: 'red' });
	*
	* // Update rows with filters and conditions
	* await db.update(cars).set({ color: 'red' }).where(eq(cars.brand, 'BMW'));
	*
	* // Update with returning clause
	* const updatedCar: Car[] = await db.update(cars)
	*   .set({ color: 'red' })
	*   .where(eq(cars.id, 1))
	*   .returning();
	* ```
	*/
	update(table) {
		return new SQLiteUpdateBuilder(table, this.session, this.dialect);
	}
	$cache;
	/**
	* Creates an insert query.
	*
	* Calling this method will create new rows in a table. Use `.values()` method to specify which values to insert.
	*
	* See docs: {@link https://orm.drizzle.team/docs/insert}
	*
	* @param table The table to insert into.
	*
	* @example
	*
	* ```ts
	* // Insert one row
	* await db.insert(cars).values({ brand: 'BMW' });
	*
	* // Insert multiple rows
	* await db.insert(cars).values([{ brand: 'BMW' }, { brand: 'Porsche' }]);
	*
	* // Insert with returning clause
	* const insertedCar: Car[] = await db.insert(cars)
	*   .values({ brand: 'BMW' })
	*   .returning();
	* ```
	*/
	insert(into) {
		return new SQLiteInsertBuilder(into, this.session, this.dialect);
	}
	/**
	* Creates a delete query.
	*
	* Calling this method without `.where()` clause will delete all rows in a table. The `.where()` clause specifies which rows should be deleted.
	*
	* See docs: {@link https://orm.drizzle.team/docs/delete}
	*
	* @param table The table to delete from.
	*
	* @example
	*
	* ```ts
	* // Delete all rows in the 'cars' table
	* await db.delete(cars);
	*
	* // Delete rows with filters and conditions
	* await db.delete(cars).where(eq(cars.color, 'green'));
	*
	* // Delete with returning clause
	* const deletedCar: Car[] = await db.delete(cars)
	*   .where(eq(cars.id, 1))
	*   .returning();
	* ```
	*/
	delete(from) {
		return new SQLiteDeleteBase(from, this.session, this.dialect);
	}
	run(query) {
		const sequel = typeof query === "string" ? sql.raw(query) : query.getSQL();
		if (this.resultKind === "async") return new SQLiteRaw(async () => this.session.run(sequel), () => sequel, "run", this.dialect, this.session.extractRawRunValueFromBatchResult.bind(this.session));
		return this.session.run(sequel);
	}
	all(query) {
		const sequel = typeof query === "string" ? sql.raw(query) : query.getSQL();
		if (this.resultKind === "async") return new SQLiteRaw(async () => this.session.all(sequel), () => sequel, "all", this.dialect, this.session.extractRawAllValueFromBatchResult.bind(this.session));
		return this.session.all(sequel);
	}
	get(query) {
		const sequel = typeof query === "string" ? sql.raw(query) : query.getSQL();
		if (this.resultKind === "async") return new SQLiteRaw(async () => this.session.get(sequel), () => sequel, "get", this.dialect, this.session.extractRawGetValueFromBatchResult.bind(this.session));
		return this.session.get(sequel);
	}
	values(query) {
		const sequel = typeof query === "string" ? sql.raw(query) : query.getSQL();
		if (this.resultKind === "async") return new SQLiteRaw(async () => this.session.values(sequel), () => sequel, "values", this.dialect, this.session.extractRawValuesValueFromBatchResult.bind(this.session));
		return this.session.values(sequel);
	}
	transaction(transaction, config) {
		return this.session.transaction(transaction, config);
	}
};
//#endregion
//#region node_modules/drizzle-orm/cache/core/cache.js
var Cache = class {
	static [entityKind] = "Cache";
};
var NoopCache = class extends Cache {
	strategy() {
		return "all";
	}
	static [entityKind] = "NoopCache";
	async get(_key) {}
	async put(_hashedQuery, _response, _tables, _config) {}
	async onMutate(_params) {}
};
async function hashQuery(sql, params) {
	const dataToHash = `${sql}-${JSON.stringify(params)}`;
	const data = new TextEncoder().encode(dataToHash);
	const hashBuffer = await crypto.subtle.digest("SHA-256", data);
	return [...new Uint8Array(hashBuffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
//#endregion
//#region node_modules/drizzle-orm/sqlite-core/session.js
var ExecuteResultSync = class extends QueryPromise {
	constructor(resultCb) {
		super();
		this.resultCb = resultCb;
	}
	static [entityKind] = "ExecuteResultSync";
	async execute() {
		return this.resultCb();
	}
	sync() {
		return this.resultCb();
	}
};
var SQLitePreparedQuery = class {
	constructor(mode, executeMethod, query, cache, queryMetadata, cacheConfig) {
		this.mode = mode;
		this.executeMethod = executeMethod;
		this.query = query;
		this.cache = cache;
		this.queryMetadata = queryMetadata;
		this.cacheConfig = cacheConfig;
		if (cache && cache.strategy() === "all" && cacheConfig === void 0) this.cacheConfig = {
			enable: true,
			autoInvalidate: true
		};
		if (!this.cacheConfig?.enable) this.cacheConfig = void 0;
	}
	static [entityKind] = "PreparedQuery";
	/** @internal */
	joinsNotNullableMap;
	/** @internal */
	async queryWithCache(queryString, params, query) {
		if (this.cache === void 0 || is(this.cache, NoopCache) || this.queryMetadata === void 0) try {
			return await query();
		} catch (e) {
			throw new DrizzleQueryError(queryString, params, e);
		}
		if (this.cacheConfig && !this.cacheConfig.enable) try {
			return await query();
		} catch (e) {
			throw new DrizzleQueryError(queryString, params, e);
		}
		if ((this.queryMetadata.type === "insert" || this.queryMetadata.type === "update" || this.queryMetadata.type === "delete") && this.queryMetadata.tables.length > 0) try {
			const [res] = await Promise.all([query(), this.cache.onMutate({ tables: this.queryMetadata.tables })]);
			return res;
		} catch (e) {
			throw new DrizzleQueryError(queryString, params, e);
		}
		if (!this.cacheConfig) try {
			return await query();
		} catch (e) {
			throw new DrizzleQueryError(queryString, params, e);
		}
		if (this.queryMetadata.type === "select") {
			const fromCache = await this.cache.get(this.cacheConfig.tag ?? await hashQuery(queryString, params), this.queryMetadata.tables, this.cacheConfig.tag !== void 0, this.cacheConfig.autoInvalidate);
			if (fromCache === void 0) {
				let result;
				try {
					result = await query();
				} catch (e) {
					throw new DrizzleQueryError(queryString, params, e);
				}
				await this.cache.put(this.cacheConfig.tag ?? await hashQuery(queryString, params), result, this.cacheConfig.autoInvalidate ? this.queryMetadata.tables : [], this.cacheConfig.tag !== void 0, this.cacheConfig.config);
				return result;
			}
			return fromCache;
		}
		try {
			return await query();
		} catch (e) {
			throw new DrizzleQueryError(queryString, params, e);
		}
	}
	getQuery() {
		return this.query;
	}
	mapRunResult(result, _isFromBatch) {
		return result;
	}
	mapAllResult(_result, _isFromBatch) {
		throw new Error("Not implemented");
	}
	mapGetResult(_result, _isFromBatch) {
		throw new Error("Not implemented");
	}
	execute(placeholderValues) {
		if (this.mode === "async") return this[this.executeMethod](placeholderValues);
		return new ExecuteResultSync(() => this[this.executeMethod](placeholderValues));
	}
	mapResult(response, isFromBatch) {
		switch (this.executeMethod) {
			case "run": return this.mapRunResult(response, isFromBatch);
			case "all": return this.mapAllResult(response, isFromBatch);
			case "get": return this.mapGetResult(response, isFromBatch);
		}
	}
};
var SQLiteSession = class {
	constructor(dialect) {
		this.dialect = dialect;
	}
	static [entityKind] = "SQLiteSession";
	prepareOneTimeQuery(query, fields, executeMethod, isResponseInArrayMode, customResultMapper, queryMetadata, cacheConfig) {
		return this.prepareQuery(query, fields, executeMethod, isResponseInArrayMode, customResultMapper, queryMetadata, cacheConfig);
	}
	run(query) {
		const staticQuery = this.dialect.sqlToQuery(query);
		try {
			return this.prepareOneTimeQuery(staticQuery, void 0, "run", false).run();
		} catch (err) {
			throw new DrizzleError({
				cause: err,
				message: `Failed to run the query '${staticQuery.sql}'`
			});
		}
	}
	/** @internal */
	extractRawRunValueFromBatchResult(result) {
		return result;
	}
	all(query) {
		return this.prepareOneTimeQuery(this.dialect.sqlToQuery(query), void 0, "run", false).all();
	}
	/** @internal */
	extractRawAllValueFromBatchResult(_result) {
		throw new Error("Not implemented");
	}
	get(query) {
		return this.prepareOneTimeQuery(this.dialect.sqlToQuery(query), void 0, "run", false).get();
	}
	/** @internal */
	extractRawGetValueFromBatchResult(_result) {
		throw new Error("Not implemented");
	}
	values(query) {
		return this.prepareOneTimeQuery(this.dialect.sqlToQuery(query), void 0, "run", false).values();
	}
	async count(sql) {
		return (await this.values(sql))[0][0];
	}
	/** @internal */
	extractRawValuesValueFromBatchResult(_result) {
		throw new Error("Not implemented");
	}
};
var SQLiteTransaction = class extends BaseSQLiteDatabase {
	constructor(resultType, dialect, session, schema, nestedIndex = 0) {
		super(resultType, dialect, session, schema);
		this.schema = schema;
		this.nestedIndex = nestedIndex;
	}
	static [entityKind] = "SQLiteTransaction";
	rollback() {
		throw new TransactionRollbackError();
	}
};
//#endregion
//#region node_modules/drizzle-orm/better-sqlite3/session.js
var BetterSQLiteSession = class extends SQLiteSession {
	constructor(client, dialect, schema, options = {}) {
		super(dialect);
		this.client = client;
		this.schema = schema;
		this.logger = options.logger ?? new NoopLogger();
		this.cache = options.cache ?? new NoopCache();
	}
	static [entityKind] = "BetterSQLiteSession";
	logger;
	cache;
	prepareQuery(query, fields, executeMethod, isResponseInArrayMode, customResultMapper, queryMetadata, cacheConfig) {
		return new PreparedQuery(this.client.prepare(query.sql), query, this.logger, this.cache, queryMetadata, cacheConfig, fields, executeMethod, isResponseInArrayMode, customResultMapper);
	}
	transaction(transaction, config = {}) {
		const tx = new BetterSQLiteTransaction("sync", this.dialect, this, this.schema);
		return this.client.transaction(transaction)[config.behavior ?? "deferred"](tx);
	}
};
var BetterSQLiteTransaction = class BetterSQLiteTransaction extends SQLiteTransaction {
	static [entityKind] = "BetterSQLiteTransaction";
	transaction(transaction) {
		const savepointName = `sp${this.nestedIndex}`;
		const tx = new BetterSQLiteTransaction("sync", this.dialect, this.session, this.schema, this.nestedIndex + 1);
		this.session.run(sql.raw(`savepoint ${savepointName}`));
		try {
			const result = transaction(tx);
			this.session.run(sql.raw(`release savepoint ${savepointName}`));
			return result;
		} catch (err) {
			this.session.run(sql.raw(`rollback to savepoint ${savepointName}`));
			throw err;
		}
	}
};
var PreparedQuery = class extends SQLitePreparedQuery {
	constructor(stmt, query, logger, cache, queryMetadata, cacheConfig, fields, executeMethod, _isResponseInArrayMode, customResultMapper) {
		super("sync", executeMethod, query, cache, queryMetadata, cacheConfig);
		this.stmt = stmt;
		this.logger = logger;
		this.fields = fields;
		this._isResponseInArrayMode = _isResponseInArrayMode;
		this.customResultMapper = customResultMapper;
	}
	static [entityKind] = "BetterSQLitePreparedQuery";
	run(placeholderValues) {
		const params = fillPlaceholders(this.query.params, placeholderValues ?? {});
		this.logger.logQuery(this.query.sql, params);
		return this.stmt.run(...params);
	}
	all(placeholderValues) {
		const { fields, joinsNotNullableMap, query, logger, stmt, customResultMapper } = this;
		if (!fields && !customResultMapper) {
			const params = fillPlaceholders(query.params, placeholderValues ?? {});
			logger.logQuery(query.sql, params);
			return stmt.all(...params);
		}
		const rows = this.values(placeholderValues);
		if (customResultMapper) return customResultMapper(rows);
		return rows.map((row) => mapResultRow(fields, row, joinsNotNullableMap));
	}
	get(placeholderValues) {
		const params = fillPlaceholders(this.query.params, placeholderValues ?? {});
		this.logger.logQuery(this.query.sql, params);
		const { fields, stmt, joinsNotNullableMap, customResultMapper } = this;
		if (!fields && !customResultMapper) return stmt.get(...params);
		const row = stmt.raw().get(...params);
		if (!row) return;
		if (customResultMapper) return customResultMapper([row]);
		return mapResultRow(fields, row, joinsNotNullableMap);
	}
	values(placeholderValues) {
		const params = fillPlaceholders(this.query.params, placeholderValues ?? {});
		this.logger.logQuery(this.query.sql, params);
		return this.stmt.raw().all(...params);
	}
	/** @internal */
	isResponseInArrayMode() {
		return this._isResponseInArrayMode;
	}
};
//#endregion
//#region node_modules/drizzle-orm/better-sqlite3/driver.js
var BetterSQLite3Database = class extends BaseSQLiteDatabase {
	static [entityKind] = "BetterSQLite3Database";
};
function construct(client, config = {}) {
	const dialect = new SQLiteSyncDialect({ casing: config.casing });
	let logger;
	if (config.logger === true) logger = new DefaultLogger();
	else if (config.logger !== false) logger = config.logger;
	let schema;
	if (config.schema) {
		const tablesConfig = extractTablesRelationalConfig(config.schema, createTableRelationsHelpers);
		schema = {
			fullSchema: config.schema,
			schema: tablesConfig.tables,
			tableNamesMap: tablesConfig.tableNamesMap
		};
	}
	const db = new BetterSQLite3Database("sync", dialect, new BetterSQLiteSession(client, dialect, schema, { logger }), schema);
	db.$client = client;
	return db;
}
function drizzle(...params) {
	if (params[0] === void 0 || typeof params[0] === "string") return construct(params[0] === void 0 ? new Database() : new Database(params[0]), params[1]);
	if (isConfig(params[0])) {
		const { connection, client, ...drizzleConfig } = params[0];
		if (client) return construct(client, drizzleConfig);
		if (typeof connection === "object") {
			const { source, ...options } = connection;
			return construct(new Database(source, options), drizzleConfig);
		}
		return construct(new Database(connection), drizzleConfig);
	}
	return construct(params[0], params[1]);
}
((drizzle2) => {
	function mock(config) {
		return construct({}, config);
	}
	drizzle2.mock = mock;
})(drizzle || (drizzle = {}));
//#endregion
//#region src/db/schema.ts
/**
* Drizzle ORM schema — 4 SQLite tables for knowledge metadata.
*
* Tables:
*   knowledge_code_graph       — code repo index metadata + status
*   knowledge_wiki             — wiki knowledge base metadata + status
*   knowledge_wiki_audit       — wiki state-change audit log (append-only)
*   knowledge_code_graph_audit — code-graph state-change audit log
*
* Soft-delete via `deleted_at` + partial unique index (WHERE deleted_at IS NULL).
*/
var schema_exports = /* @__PURE__ */ __exportAll({
	CODE_DATA_VERSION: () => 0,
	WIKI_DATA_VERSION: () => 0,
	knowledgeCodeGraph: () => knowledgeCodeGraph,
	knowledgeCodeGraphAudit: () => knowledgeCodeGraphAudit,
	knowledgeSourceCredential: () => knowledgeSourceCredential,
	knowledgeWiki: () => knowledgeWiki,
	knowledgeWikiAudit: () => knowledgeWikiAudit,
	llmBinding: () => llmBinding
});
const knowledgeCodeGraph = sqliteTable("knowledge_code_graph", {
	codeGraphId: text("code_graph_id").primaryKey(),
	serviceId: text("service_id").notNull(),
	teamId: text("team_id").notNull(),
	repoName: text("repo_name").notNull().default(""),
	repoUrl: text("repo_url").notNull(),
	branch: text("branch").notNull(),
	commitHash: text("commit_hash"),
	ownerUserId: text("owner_user_id"),
	userId: text("user_id"),
	agentId: text("agent_id"),
	taskId: text("task_id"),
	visibility: text("visibility").notNull().default("team"),
	status: text("status").notNull().default("pending"),
	internalStatus: text("internal_status"),
	syncError: text("sync_error"),
	statsJson: text("stats_json"),
	serviceUrl: text("service_url"),
	summary: text("summary"),
	version: integer("version").notNull().default(0),
	lastSyncAt: text("last_sync_at"),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull(),
	deletedAt: text("deleted_at")
}, (table) => [uniqueIndex("idx_kcg_team_repo_branch").on(table.serviceId, table.teamId, table.repoUrl, table.branch).where(sql`deleted_at IS NULL`), index("idx_kcg_team_status").on(table.serviceId, table.teamId, table.status)]);
const knowledgeWiki = sqliteTable("knowledge_wiki", {
	wikiId: text("wiki_id").primaryKey(),
	serviceId: text("service_id").notNull(),
	teamId: text("team_id").notNull(),
	name: text("name").notNull(),
	sourceType: text("source_type"),
	sourceUrl: text("source_url"),
	ownerUserId: text("owner_user_id"),
	userId: text("user_id"),
	agentId: text("agent_id"),
	taskId: text("task_id"),
	visibility: text("visibility").notNull().default("team"),
	status: text("status").notNull().default("draft"),
	internalStatus: text("internal_status"),
	syncError: text("sync_error"),
	pageCount: integer("page_count"),
	serviceUrl: text("service_url"),
	summary: text("summary"),
	iconRef: text("icon_ref"),
	brandingState: text("branding_state"),
	version: integer("version").notNull().default(0),
	lastSyncAt: text("last_sync_at"),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull(),
	deletedAt: text("deleted_at")
}, (table) => [uniqueIndex("idx_kwiki_team_name").on(table.serviceId, table.teamId, table.name).where(sql`deleted_at IS NULL`), index("idx_kwiki_team_status").on(table.serviceId, table.teamId, table.status)]);
const knowledgeWikiAudit = sqliteTable("knowledge_wiki_audit", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	wikiId: text("wiki_id").notNull(),
	serviceId: text("service_id"),
	version: integer("version").notNull().default(0),
	action: text("action").notNull(),
	userId: text("user_id"),
	agentId: text("agent_id"),
	detail: text("detail"),
	createdAt: text("created_at").notNull()
}, (table) => [index("idx_kwa_wiki_version").on(table.wikiId, table.version)]);
const knowledgeCodeGraphAudit = sqliteTable("knowledge_code_graph_audit", {
	id: integer("id").primaryKey({ autoIncrement: true }),
	codeGraphId: text("code_graph_id").notNull(),
	serviceId: text("service_id"),
	version: integer("version").notNull().default(0),
	action: text("action").notNull(),
	userId: text("user_id"),
	agentId: text("agent_id"),
	detail: text("detail"),
	createdAt: text("created_at").notNull()
}, (table) => [index("idx_kcga_cg_version").on(table.codeGraphId, table.version)]);
const knowledgeSourceCredential = sqliteTable("knowledge_source_credential", {
	serviceId: text("service_id").notNull(),
	resourceType: text("resource_type").notNull(),
	resourceId: text("resource_id").notNull(),
	providerId: text("provider_id").notNull(),
	credKind: text("cred_kind").notNull(),
	credSecret: text("cred_secret").notNull(),
	credUsername: text("cred_username"),
	credExtraJson: text("cred_extra_json"),
	lastVerifiedAt: text("last_verified_at"),
	createdBy: text("created_by"),
	updatedBy: text("updated_by"),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull()
}, (table) => [uniqueIndex("idx_ksc_pk").on(table.serviceId, table.resourceType, table.resourceId)]);
const llmBinding = sqliteTable("llm_binding", {
	serviceId: text("service_id").primaryKey(),
	mode: text("mode").notNull().default("proxy"),
	proxyBaseUrl: text("proxy_base_url"),
	apiKey: text("api_key"),
	baseUrl: text("base_url"),
	enabled: integer("enabled").notNull().default(1),
	updatedAt: text("updated_at").notNull()
});
//#endregion
//#region src/db/client.ts
/**
* Drizzle client initialization — creates better-sqlite3 Database + drizzle wrapper.
*
* Synchronous driver, matches existing store call patterns.
*/
/**
* Create a Drizzle-wrapped better-sqlite3 database.
* Sets WAL mode + busy_timeout for production safety.
*/
function createDb(opts) {
	if (opts.path !== ":memory:") mkdirSync$1(dirname(opts.path), { recursive: true });
	const raw = new Database(opts.path);
	raw.pragma("journal_mode = WAL");
	raw.pragma("busy_timeout = 5000");
	const db = drizzle(raw, { schema: schema_exports });
	if (opts.autoMigrate !== false) migrate(db, raw);
	return {
		db,
		raw
	};
}
/**
* Run idempotent CREATE TABLE IF NOT EXISTS for all 4 tables + indexes.
* Uses raw SQL for partial unique indexes (Drizzle schema definition generates them
* via drizzle-kit, but for runtime we ensure tables exist).
*/
function migrate(_db, raw) {
	if (tableExists(raw, "knowledge_source_credential") && !hasColumn(raw, "knowledge_source_credential", "resource_id")) raw.exec("DROP TABLE knowledge_source_credential");
	raw.exec(`
    CREATE TABLE IF NOT EXISTS knowledge_code_graph (
      code_graph_id   TEXT PRIMARY KEY,
      service_id      TEXT NOT NULL,
      team_id         TEXT NOT NULL,
      repo_name       TEXT NOT NULL DEFAULT '',
      repo_url        TEXT NOT NULL,
      branch          TEXT NOT NULL,
      commit_hash     TEXT,
      owner_user_id   TEXT,
      user_id         TEXT,
      agent_id        TEXT,
      task_id         TEXT,
      visibility      TEXT NOT NULL DEFAULT 'team',
      status          TEXT NOT NULL DEFAULT 'pending',
      internal_status TEXT,
      sync_error      TEXT,
      stats_json      TEXT,
      version         INTEGER NOT NULL DEFAULT 0,
      last_sync_at    TEXT,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL,
      deleted_at      TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_kcg_team_repo_branch
      ON knowledge_code_graph(service_id, team_id, repo_url, branch)
      WHERE deleted_at IS NULL;

    CREATE INDEX IF NOT EXISTS idx_kcg_team_status
      ON knowledge_code_graph(service_id, team_id, status);

    CREATE TABLE IF NOT EXISTS knowledge_wiki (
      wiki_id         TEXT PRIMARY KEY,
      service_id      TEXT NOT NULL,
      team_id         TEXT NOT NULL,
      name            TEXT NOT NULL,
      source_type     TEXT,
      source_url      TEXT,
      owner_user_id   TEXT,
      user_id         TEXT,
      agent_id        TEXT,
      task_id         TEXT,
      visibility      TEXT NOT NULL DEFAULT 'team',
      status          TEXT NOT NULL DEFAULT 'draft',
      internal_status TEXT,
      sync_error      TEXT,
      page_count      INTEGER,
      icon_ref        TEXT,
      branding_state  TEXT,
      version         INTEGER NOT NULL DEFAULT 0,
      last_sync_at    TEXT,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL,
      deleted_at      TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_kwiki_team_name
      ON knowledge_wiki(service_id, team_id, name)
      WHERE deleted_at IS NULL;

    CREATE INDEX IF NOT EXISTS idx_kwiki_team_status
      ON knowledge_wiki(service_id, team_id, status);

    CREATE TABLE IF NOT EXISTS knowledge_wiki_audit (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      wiki_id    TEXT NOT NULL,
      service_id TEXT,
      version    INTEGER NOT NULL DEFAULT 0,
      action     TEXT NOT NULL,
      user_id    TEXT,
      agent_id   TEXT,
      detail     TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_kwa_wiki_version
      ON knowledge_wiki_audit(wiki_id, version DESC);

    CREATE TABLE IF NOT EXISTS knowledge_code_graph_audit (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      code_graph_id TEXT NOT NULL,
      service_id    TEXT,
      version       INTEGER NOT NULL DEFAULT 0,
      action        TEXT NOT NULL,
      user_id       TEXT,
      agent_id      TEXT,
      detail        TEXT,
      created_at    TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_kcga_cg_version
      ON knowledge_code_graph_audit(code_graph_id, version DESC);

    CREATE TABLE IF NOT EXISTS knowledge_source_credential (
      service_id       TEXT NOT NULL,
      resource_type    TEXT NOT NULL,        -- 'code-graph' | 'wiki'
      resource_id      TEXT NOT NULL,        -- = code_graph_id 或 wiki_id
      provider_id      TEXT NOT NULL,        -- 'gongfeng' / 'iwiki' / ...（非键）
      cred_kind        TEXT NOT NULL,        -- 'bearer' | 'basic'
      cred_secret      TEXT NOT NULL,        -- base64(UTF-8 令牌)
      cred_username    TEXT,                 -- 仅 basic
      cred_extra_json  TEXT,
      last_verified_at TEXT,
      created_by       TEXT,
      updated_by       TEXT,
      created_at       TEXT NOT NULL,
      updated_at       TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_ksc_pk
      ON knowledge_source_credential(service_id, resource_type, resource_id);

    CREATE TABLE IF NOT EXISTS llm_binding (
      service_id     TEXT PRIMARY KEY,
      mode           TEXT NOT NULL DEFAULT 'proxy',
      proxy_base_url TEXT,
      api_key        TEXT,
      model          TEXT,
      base_url       TEXT,
      enabled        INTEGER NOT NULL DEFAULT 1,
      updated_at     TEXT NOT NULL
    );

    -- P14-W71: corpus-level up/down usage feedback (adapted from OpenContracts
    -- CorpusVote, MIT; one row per (corpus, principal), counts recomputed at
    -- read time — no Django anonymous-session/IP-hash machinery, no cached
    -- count columns, wiki rows untouched).
    CREATE TABLE IF NOT EXISTS corpus_votes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      corpus_id  TEXT NOT NULL,
      principal  TEXT NOT NULL,
      vote       TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_corpus_votes_corpus_principal
      ON corpus_votes(corpus_id, principal);

    -- P12-W20: corpus library extensions (categories, cross-wiki memberships,
    -- relations with opposite_of, fork tracking). Adapted from OpenContracts (MIT).
    CREATE TABLE IF NOT EXISTS wiki_category (
      id         TEXT PRIMARY KEY,
      wiki_id    TEXT,
      service_id TEXT,
      team_id    TEXT,
      name       TEXT NOT NULL UNIQUE,
      sort       INTEGER NOT NULL DEFAULT 0,
      icon       TEXT,
      color      TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_category_link (
      wiki_id     TEXT NOT NULL,
      category_id TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      PRIMARY KEY (wiki_id, category_id)
    );

    CREATE TABLE IF NOT EXISTS wiki_membership (
      id             TEXT PRIMARY KEY,
      wiki_id        TEXT NOT NULL,
      doc_id         TEXT NOT NULL,
      revision       INTEGER NOT NULL DEFAULT 1,
      mode           TEXT NOT NULL CHECK(mode IN ('pinned', 'follow_latest')),
      path           TEXT NOT NULL DEFAULT '',
      source_wiki_id TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_wiki_membership_wiki
      ON wiki_membership(wiki_id);

    CREATE TABLE IF NOT EXISTS wiki_relation (
      id            TEXT PRIMARY KEY,
      wiki_id       TEXT NOT NULL,
      source_path   TEXT NOT NULL,
      target_path   TEXT NOT NULL,
      relation_type TEXT NOT NULL DEFAULT 'link',
      opposite_of   TEXT,
      created_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_fork (
      id             TEXT PRIMARY KEY,
      parent_wiki_id TEXT NOT NULL,
      child_wiki_id  TEXT NOT NULL,
      id_map         TEXT NOT NULL,
      summary        TEXT,
      created_at     TEXT NOT NULL
    );
  `);
	addColumnIfMissing(raw, "knowledge_code_graph", "service_url", "TEXT");
	addColumnIfMissing(raw, "knowledge_code_graph", "summary", "TEXT");
	addColumnIfMissing(raw, "knowledge_wiki", "service_url", "TEXT");
	addColumnIfMissing(raw, "knowledge_wiki", "summary", "TEXT");
	addColumnIfMissing(raw, "knowledge_wiki", "icon_ref", "TEXT");
	addColumnIfMissing(raw, "knowledge_wiki", "branding_state", "TEXT");
	addColumnIfMissing(raw, "knowledge_wiki_audit", "service_id", "TEXT");
	addColumnIfMissing(raw, "knowledge_code_graph_audit", "service_id", "TEXT");
}
/** True iff the given table exists in the DB. */
function tableExists(raw, table) {
	return !!raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(table);
}
/** Add a column to a table if it doesn't already exist. SQLite-safe. */
function addColumnIfMissing(raw, table, column, type) {
	if (hasColumn(raw, table, column)) return;
	raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type};`);
}
/** True iff the given column exists on the table (SQLite PRAGMA-based). */
function hasColumn(raw, table, column) {
	return raw.pragma(`table_info(${table})`).some((c) => c.name === column);
}
//#endregion
//#region node_modules/yocto-queue/index.js
var Node = class {
	value;
	next;
	constructor(value) {
		this.value = value;
	}
};
var Queue = class {
	#head;
	#tail;
	#size;
	constructor() {
		this.clear();
	}
	enqueue(value) {
		const node = new Node(value);
		if (this.#head) {
			this.#tail.next = node;
			this.#tail = node;
		} else {
			this.#head = node;
			this.#tail = node;
		}
		this.#size++;
	}
	dequeue() {
		const current = this.#head;
		if (!current) return;
		this.#head = this.#head.next;
		this.#size--;
		if (!this.#head) this.#tail = void 0;
		return current.value;
	}
	peek() {
		if (!this.#head) return;
		return this.#head.value;
	}
	clear() {
		this.#head = void 0;
		this.#tail = void 0;
		this.#size = 0;
	}
	get size() {
		return this.#size;
	}
	*[Symbol.iterator]() {
		let current = this.#head;
		while (current) {
			yield current.value;
			current = current.next;
		}
	}
	*drain() {
		while (this.#head) yield this.dequeue();
	}
};
//#endregion
//#region node_modules/p-limit/index.js
function pLimit(concurrency) {
	validateConcurrency(concurrency);
	const queue = new Queue();
	let activeCount = 0;
	const resumeNext = () => {
		if (activeCount < concurrency && queue.size > 0) {
			queue.dequeue()();
			activeCount++;
		}
	};
	const next = () => {
		activeCount--;
		resumeNext();
	};
	const run = async (function_, resolve, arguments_) => {
		const result = (async () => function_(...arguments_))();
		resolve(result);
		try {
			await result;
		} catch {}
		next();
	};
	const enqueue = (function_, resolve, arguments_) => {
		new Promise((internalResolve) => {
			queue.enqueue(internalResolve);
		}).then(run.bind(void 0, function_, resolve, arguments_));
		(async () => {
			await Promise.resolve();
			if (activeCount < concurrency) resumeNext();
		})();
	};
	const generator = (function_, ...arguments_) => new Promise((resolve) => {
		enqueue(function_, resolve, arguments_);
	});
	Object.defineProperties(generator, {
		activeCount: { get: () => activeCount },
		pendingCount: { get: () => queue.size },
		clearQueue: { value() {
			queue.clear();
		} },
		concurrency: {
			get: () => concurrency,
			set(newConcurrency) {
				validateConcurrency(newConcurrency);
				concurrency = newConcurrency;
				queueMicrotask(() => {
					while (activeCount < concurrency && queue.size > 0) resumeNext();
				});
			}
		}
	});
	return generator;
}
function validateConcurrency(concurrency) {
	if (!((Number.isInteger(concurrency) || concurrency === Number.POSITIVE_INFINITY) && concurrency > 0)) throw new TypeError("Expected `concurrency` to be a number from 1 and up");
}
//#endregion
//#region node_modules/ms/index.js
var require_ms = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	/**
	* Helpers.
	*/
	var s = 1e3;
	var m = s * 60;
	var h = m * 60;
	var d = h * 24;
	var w = d * 7;
	var y = d * 365.25;
	/**
	* Parse or format the given `val`.
	*
	* Options:
	*
	*  - `long` verbose formatting [false]
	*
	* @param {String|Number} val
	* @param {Object} [options]
	* @throws {Error} throw an error if val is not a non-empty string or a number
	* @return {String|Number}
	* @api public
	*/
	module.exports = function(val, options) {
		options = options || {};
		var type = typeof val;
		if (type === "string" && val.length > 0) return parse(val);
		else if (type === "number" && isFinite(val)) return options.long ? fmtLong(val) : fmtShort(val);
		throw new Error("val is not a non-empty string or a valid number. val=" + JSON.stringify(val));
	};
	/**
	* Parse the given `str` and return milliseconds.
	*
	* @param {String} str
	* @return {Number}
	* @api private
	*/
	function parse(str) {
		str = String(str);
		if (str.length > 100) return;
		var match = /^(-?(?:\d+)?\.?\d+) *(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)?$/i.exec(str);
		if (!match) return;
		var n = parseFloat(match[1]);
		switch ((match[2] || "ms").toLowerCase()) {
			case "years":
			case "year":
			case "yrs":
			case "yr":
			case "y": return n * y;
			case "weeks":
			case "week":
			case "w": return n * w;
			case "days":
			case "day":
			case "d": return n * d;
			case "hours":
			case "hour":
			case "hrs":
			case "hr":
			case "h": return n * h;
			case "minutes":
			case "minute":
			case "mins":
			case "min":
			case "m": return n * m;
			case "seconds":
			case "second":
			case "secs":
			case "sec":
			case "s": return n * s;
			case "milliseconds":
			case "millisecond":
			case "msecs":
			case "msec":
			case "ms": return n;
			default: return;
		}
	}
	/**
	* Short format for `ms`.
	*
	* @param {Number} ms
	* @return {String}
	* @api private
	*/
	function fmtShort(ms) {
		var msAbs = Math.abs(ms);
		if (msAbs >= d) return Math.round(ms / d) + "d";
		if (msAbs >= h) return Math.round(ms / h) + "h";
		if (msAbs >= m) return Math.round(ms / m) + "m";
		if (msAbs >= s) return Math.round(ms / s) + "s";
		return ms + "ms";
	}
	/**
	* Long format for `ms`.
	*
	* @param {Number} ms
	* @return {String}
	* @api private
	*/
	function fmtLong(ms) {
		var msAbs = Math.abs(ms);
		if (msAbs >= d) return plural(ms, msAbs, d, "day");
		if (msAbs >= h) return plural(ms, msAbs, h, "hour");
		if (msAbs >= m) return plural(ms, msAbs, m, "minute");
		if (msAbs >= s) return plural(ms, msAbs, s, "second");
		return ms + " ms";
	}
	/**
	* Pluralization helper.
	*/
	function plural(ms, msAbs, n, name) {
		var isPlural = msAbs >= n * 1.5;
		return Math.round(ms / n) + " " + name + (isPlural ? "s" : "");
	}
}));
//#endregion
//#region node_modules/debug/src/common.js
var require_common = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	/**
	* This is the common logic for both the Node.js and web browser
	* implementations of `debug()`.
	*/
	function setup(env) {
		createDebug.debug = createDebug;
		createDebug.default = createDebug;
		createDebug.coerce = coerce;
		createDebug.disable = disable;
		createDebug.enable = enable;
		createDebug.enabled = enabled;
		createDebug.humanize = require_ms();
		createDebug.destroy = destroy;
		Object.keys(env).forEach((key) => {
			createDebug[key] = env[key];
		});
		/**
		* The currently active debug mode names, and names to skip.
		*/
		createDebug.names = [];
		createDebug.skips = [];
		/**
		* Map of special "%n" handling functions, for the debug "format" argument.
		*
		* Valid key names are a single, lower or upper-case letter, i.e. "n" and "N".
		*/
		createDebug.formatters = {};
		/**
		* Selects a color for a debug namespace
		* @param {String} namespace The namespace string for the debug instance to be colored
		* @return {Number|String} An ANSI color code for the given namespace
		* @api private
		*/
		function selectColor(namespace) {
			let hash = 0;
			for (let i = 0; i < namespace.length; i++) {
				hash = (hash << 5) - hash + namespace.charCodeAt(i);
				hash |= 0;
			}
			return createDebug.colors[Math.abs(hash) % createDebug.colors.length];
		}
		createDebug.selectColor = selectColor;
		/**
		* Create a debugger with the given `namespace`.
		*
		* @param {String} namespace
		* @return {Function}
		* @api public
		*/
		function createDebug(namespace) {
			let prevTime;
			let enableOverride = null;
			let namespacesCache;
			let enabledCache;
			function debug(...args) {
				if (!debug.enabled) return;
				const self = debug;
				const curr = Number(/* @__PURE__ */ new Date());
				self.diff = curr - (prevTime || curr);
				self.prev = prevTime;
				self.curr = curr;
				prevTime = curr;
				args[0] = createDebug.coerce(args[0]);
				if (typeof args[0] !== "string") args.unshift("%O");
				let index = 0;
				args[0] = args[0].replace(/%([a-zA-Z%])/g, (match, format) => {
					if (match === "%%") return "%";
					index++;
					const formatter = createDebug.formatters[format];
					if (typeof formatter === "function") {
						const val = args[index];
						match = formatter.call(self, val);
						args.splice(index, 1);
						index--;
					}
					return match;
				});
				createDebug.formatArgs.call(self, args);
				(self.log || createDebug.log).apply(self, args);
			}
			debug.namespace = namespace;
			debug.useColors = createDebug.useColors();
			debug.color = createDebug.selectColor(namespace);
			debug.extend = extend;
			debug.destroy = createDebug.destroy;
			Object.defineProperty(debug, "enabled", {
				enumerable: true,
				configurable: false,
				get: () => {
					if (enableOverride !== null) return enableOverride;
					if (namespacesCache !== createDebug.namespaces) {
						namespacesCache = createDebug.namespaces;
						enabledCache = createDebug.enabled(namespace);
					}
					return enabledCache;
				},
				set: (v) => {
					enableOverride = v;
				}
			});
			if (typeof createDebug.init === "function") createDebug.init(debug);
			return debug;
		}
		function extend(namespace, delimiter) {
			const newDebug = createDebug(this.namespace + (typeof delimiter === "undefined" ? ":" : delimiter) + namespace);
			newDebug.log = this.log;
			return newDebug;
		}
		/**
		* Enables a debug mode by namespaces. This can include modes
		* separated by a colon and wildcards.
		*
		* @param {String} namespaces
		* @api public
		*/
		function enable(namespaces) {
			createDebug.save(namespaces);
			createDebug.namespaces = namespaces;
			createDebug.names = [];
			createDebug.skips = [];
			const split = (typeof namespaces === "string" ? namespaces : "").trim().replace(/\s+/g, ",").split(",").filter(Boolean);
			for (const ns of split) if (ns[0] === "-") createDebug.skips.push(ns.slice(1));
			else createDebug.names.push(ns);
		}
		/**
		* Checks if the given string matches a namespace template, honoring
		* asterisks as wildcards.
		*
		* @param {String} search
		* @param {String} template
		* @return {Boolean}
		*/
		function matchesTemplate(search, template) {
			let searchIndex = 0;
			let templateIndex = 0;
			let starIndex = -1;
			let matchIndex = 0;
			while (searchIndex < search.length) if (templateIndex < template.length && (template[templateIndex] === search[searchIndex] || template[templateIndex] === "*")) if (template[templateIndex] === "*") {
				starIndex = templateIndex;
				matchIndex = searchIndex;
				templateIndex++;
			} else {
				searchIndex++;
				templateIndex++;
			}
			else if (starIndex !== -1) {
				templateIndex = starIndex + 1;
				matchIndex++;
				searchIndex = matchIndex;
			} else return false;
			while (templateIndex < template.length && template[templateIndex] === "*") templateIndex++;
			return templateIndex === template.length;
		}
		/**
		* Disable debug output.
		*
		* @return {String} namespaces
		* @api public
		*/
		function disable() {
			const namespaces = [...createDebug.names, ...createDebug.skips.map((namespace) => "-" + namespace)].join(",");
			createDebug.enable("");
			return namespaces;
		}
		/**
		* Returns true if the given mode name is enabled, false otherwise.
		*
		* @param {String} name
		* @return {Boolean}
		* @api public
		*/
		function enabled(name) {
			for (const skip of createDebug.skips) if (matchesTemplate(name, skip)) return false;
			for (const ns of createDebug.names) if (matchesTemplate(name, ns)) return true;
			return false;
		}
		/**
		* Coerce `val`.
		*
		* @param {Mixed} val
		* @return {Mixed}
		* @api private
		*/
		function coerce(val) {
			if (val instanceof Error) return val.stack || val.message;
			return val;
		}
		/**
		* XXX DO NOT USE. This is a temporary stub function.
		* XXX It WILL be removed in the next major release.
		*/
		function destroy() {
			console.warn("Instance method `debug.destroy()` is deprecated and no longer does anything. It will be removed in the next major version of `debug`.");
		}
		createDebug.enable(createDebug.load());
		return createDebug;
	}
	module.exports = setup;
}));
//#endregion
//#region node_modules/debug/src/browser.js
var require_browser = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	/**
	* This is the web browser implementation of `debug()`.
	*/
	exports.formatArgs = formatArgs;
	exports.save = save;
	exports.load = load;
	exports.useColors = useColors;
	exports.storage = localstorage();
	exports.destroy = (() => {
		let warned = false;
		return () => {
			if (!warned) {
				warned = true;
				console.warn("Instance method `debug.destroy()` is deprecated and no longer does anything. It will be removed in the next major version of `debug`.");
			}
		};
	})();
	/**
	* Colors.
	*/
	exports.colors = [
		"#0000CC",
		"#0000FF",
		"#0033CC",
		"#0033FF",
		"#0066CC",
		"#0066FF",
		"#0099CC",
		"#0099FF",
		"#00CC00",
		"#00CC33",
		"#00CC66",
		"#00CC99",
		"#00CCCC",
		"#00CCFF",
		"#3300CC",
		"#3300FF",
		"#3333CC",
		"#3333FF",
		"#3366CC",
		"#3366FF",
		"#3399CC",
		"#3399FF",
		"#33CC00",
		"#33CC33",
		"#33CC66",
		"#33CC99",
		"#33CCCC",
		"#33CCFF",
		"#6600CC",
		"#6600FF",
		"#6633CC",
		"#6633FF",
		"#66CC00",
		"#66CC33",
		"#9900CC",
		"#9900FF",
		"#9933CC",
		"#9933FF",
		"#99CC00",
		"#99CC33",
		"#CC0000",
		"#CC0033",
		"#CC0066",
		"#CC0099",
		"#CC00CC",
		"#CC00FF",
		"#CC3300",
		"#CC3333",
		"#CC3366",
		"#CC3399",
		"#CC33CC",
		"#CC33FF",
		"#CC6600",
		"#CC6633",
		"#CC9900",
		"#CC9933",
		"#CCCC00",
		"#CCCC33",
		"#FF0000",
		"#FF0033",
		"#FF0066",
		"#FF0099",
		"#FF00CC",
		"#FF00FF",
		"#FF3300",
		"#FF3333",
		"#FF3366",
		"#FF3399",
		"#FF33CC",
		"#FF33FF",
		"#FF6600",
		"#FF6633",
		"#FF9900",
		"#FF9933",
		"#FFCC00",
		"#FFCC33"
	];
	/**
	* Currently only WebKit-based Web Inspectors, Firefox >= v31,
	* and the Firebug extension (any Firefox version) are known
	* to support "%c" CSS customizations.
	*
	* TODO: add a `localStorage` variable to explicitly enable/disable colors
	*/
	function useColors() {
		if (typeof window !== "undefined" && window.process && (window.process.type === "renderer" || window.process.__nwjs)) return true;
		if (typeof navigator !== "undefined" && navigator.userAgent && navigator.userAgent.toLowerCase().match(/(edge|trident)\/(\d+)/)) return false;
		let m;
		return typeof document !== "undefined" && document.documentElement && document.documentElement.style && document.documentElement.style.WebkitAppearance || typeof window !== "undefined" && window.console && (window.console.firebug || window.console.exception && window.console.table) || typeof navigator !== "undefined" && navigator.userAgent && (m = navigator.userAgent.toLowerCase().match(/firefox\/(\d+)/)) && parseInt(m[1], 10) >= 31 || typeof navigator !== "undefined" && navigator.userAgent && navigator.userAgent.toLowerCase().match(/applewebkit\/(\d+)/);
	}
	/**
	* Colorize log arguments if enabled.
	*
	* @api public
	*/
	function formatArgs(args) {
		args[0] = (this.useColors ? "%c" : "") + this.namespace + (this.useColors ? " %c" : " ") + args[0] + (this.useColors ? "%c " : " ") + "+" + module.exports.humanize(this.diff);
		if (!this.useColors) return;
		const c = "color: " + this.color;
		args.splice(1, 0, c, "color: inherit");
		let index = 0;
		let lastC = 0;
		args[0].replace(/%[a-zA-Z%]/g, (match) => {
			if (match === "%%") return;
			index++;
			if (match === "%c") lastC = index;
		});
		args.splice(lastC, 0, c);
	}
	/**
	* Invokes `console.debug()` when available.
	* No-op when `console.debug` is not a "function".
	* If `console.debug` is not available, falls back
	* to `console.log`.
	*
	* @api public
	*/
	exports.log = console.debug || console.log || (() => {});
	/**
	* Save `namespaces`.
	*
	* @param {String} namespaces
	* @api private
	*/
	function save(namespaces) {
		try {
			if (namespaces) exports.storage.setItem("debug", namespaces);
			else exports.storage.removeItem("debug");
		} catch (error) {}
	}
	/**
	* Load `namespaces`.
	*
	* @return {String} returns the previously persisted debug modes
	* @api private
	*/
	function load() {
		let r;
		try {
			r = exports.storage.getItem("debug") || exports.storage.getItem("DEBUG");
		} catch (error) {}
		if (!r && typeof process !== "undefined" && "env" in process) r = process.env.DEBUG;
		return r;
	}
	/**
	* Localstorage attempts to return the localstorage.
	*
	* This is necessary because safari throws
	* when a user disables cookies/localstorage
	* and you attempt to access it.
	*
	* @return {LocalStorage}
	* @api private
	*/
	function localstorage() {
		try {
			return localStorage;
		} catch (error) {}
	}
	module.exports = require_common()(exports);
	const { formatters } = module.exports;
	/**
	* Map %j to `JSON.stringify()`, since no Web Inspectors do that by default.
	*/
	formatters.j = function(v) {
		try {
			return JSON.stringify(v);
		} catch (error) {
			return "[UnexpectedJSONParseError]: " + error.message;
		}
	};
}));
//#endregion
//#region node_modules/has-flag/index.js
var require_has_flag = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = (flag, argv = process.argv) => {
		const prefix = flag.startsWith("-") ? "" : flag.length === 1 ? "-" : "--";
		const position = argv.indexOf(prefix + flag);
		const terminatorPosition = argv.indexOf("--");
		return position !== -1 && (terminatorPosition === -1 || position < terminatorPosition);
	};
}));
//#endregion
//#region node_modules/supports-color/index.js
var require_supports_color = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const os = __require("os");
	const tty$1 = __require("tty");
	const hasFlag = require_has_flag();
	const { env } = process;
	let forceColor;
	if (hasFlag("no-color") || hasFlag("no-colors") || hasFlag("color=false") || hasFlag("color=never")) forceColor = 0;
	else if (hasFlag("color") || hasFlag("colors") || hasFlag("color=true") || hasFlag("color=always")) forceColor = 1;
	if ("FORCE_COLOR" in env) if (env.FORCE_COLOR === "true") forceColor = 1;
	else if (env.FORCE_COLOR === "false") forceColor = 0;
	else forceColor = env.FORCE_COLOR.length === 0 ? 1 : Math.min(parseInt(env.FORCE_COLOR, 10), 3);
	function translateLevel(level) {
		if (level === 0) return false;
		return {
			level,
			hasBasic: true,
			has256: level >= 2,
			has16m: level >= 3
		};
	}
	function supportsColor(haveStream, streamIsTTY) {
		if (forceColor === 0) return 0;
		if (hasFlag("color=16m") || hasFlag("color=full") || hasFlag("color=truecolor")) return 3;
		if (hasFlag("color=256")) return 2;
		if (haveStream && !streamIsTTY && forceColor === void 0) return 0;
		const min = forceColor || 0;
		if (env.TERM === "dumb") return min;
		if (process.platform === "win32") {
			const osRelease = os.release().split(".");
			if (Number(osRelease[0]) >= 10 && Number(osRelease[2]) >= 10586) return Number(osRelease[2]) >= 14931 ? 3 : 2;
			return 1;
		}
		if ("CI" in env) {
			if ([
				"TRAVIS",
				"CIRCLECI",
				"APPVEYOR",
				"GITLAB_CI",
				"GITHUB_ACTIONS",
				"BUILDKITE"
			].some((sign) => sign in env) || env.CI_NAME === "codeship") return 1;
			return min;
		}
		if ("TEAMCITY_VERSION" in env) return /^(9\.(0*[1-9]\d*)\.|\d{2,}\.)/.test(env.TEAMCITY_VERSION) ? 1 : 0;
		if (env.COLORTERM === "truecolor") return 3;
		if ("TERM_PROGRAM" in env) {
			const version = parseInt((env.TERM_PROGRAM_VERSION || "").split(".")[0], 10);
			switch (env.TERM_PROGRAM) {
				case "iTerm.app": return version >= 3 ? 3 : 2;
				case "Apple_Terminal": return 2;
			}
		}
		if (/-256(color)?$/i.test(env.TERM)) return 2;
		if (/^screen|^xterm|^vt100|^vt220|^rxvt|color|ansi|cygwin|linux/i.test(env.TERM)) return 1;
		if ("COLORTERM" in env) return 1;
		return min;
	}
	function getSupportLevel(stream) {
		return translateLevel(supportsColor(stream, stream && stream.isTTY));
	}
	module.exports = {
		supportsColor: getSupportLevel,
		stdout: translateLevel(supportsColor(true, tty$1.isatty(1))),
		stderr: translateLevel(supportsColor(true, tty$1.isatty(2)))
	};
}));
//#endregion
//#region node_modules/debug/src/node.js
var require_node = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	/**
	* Module dependencies.
	*/
	const tty = __require("tty");
	const util = __require("util");
	/**
	* This is the Node.js implementation of `debug()`.
	*/
	exports.init = init;
	exports.log = log;
	exports.formatArgs = formatArgs;
	exports.save = save;
	exports.load = load;
	exports.useColors = useColors;
	exports.destroy = util.deprecate(() => {}, "Instance method `debug.destroy()` is deprecated and no longer does anything. It will be removed in the next major version of `debug`.");
	/**
	* Colors.
	*/
	exports.colors = [
		6,
		2,
		3,
		4,
		5,
		1
	];
	try {
		const supportsColor = require_supports_color();
		if (supportsColor && (supportsColor.stderr || supportsColor).level >= 2) exports.colors = [
			20,
			21,
			26,
			27,
			32,
			33,
			38,
			39,
			40,
			41,
			42,
			43,
			44,
			45,
			56,
			57,
			62,
			63,
			68,
			69,
			74,
			75,
			76,
			77,
			78,
			79,
			80,
			81,
			92,
			93,
			98,
			99,
			112,
			113,
			128,
			129,
			134,
			135,
			148,
			149,
			160,
			161,
			162,
			163,
			164,
			165,
			166,
			167,
			168,
			169,
			170,
			171,
			172,
			173,
			178,
			179,
			184,
			185,
			196,
			197,
			198,
			199,
			200,
			201,
			202,
			203,
			204,
			205,
			206,
			207,
			208,
			209,
			214,
			215,
			220,
			221
		];
	} catch (error) {}
	/**
	* Build up the default `inspectOpts` object from the environment variables.
	*
	*   $ DEBUG_COLORS=no DEBUG_DEPTH=10 DEBUG_SHOW_HIDDEN=enabled node script.js
	*/
	exports.inspectOpts = Object.keys(process.env).filter((key) => {
		return /^debug_/i.test(key);
	}).reduce((obj, key) => {
		const prop = key.substring(6).toLowerCase().replace(/_([a-z])/g, (_, k) => {
			return k.toUpperCase();
		});
		let val = process.env[key];
		if (/^(yes|on|true|enabled)$/i.test(val)) val = true;
		else if (/^(no|off|false|disabled)$/i.test(val)) val = false;
		else if (val === "null") val = null;
		else val = Number(val);
		obj[prop] = val;
		return obj;
	}, {});
	/**
	* Is stdout a TTY? Colored output is enabled when `true`.
	*/
	function useColors() {
		return "colors" in exports.inspectOpts ? Boolean(exports.inspectOpts.colors) : tty.isatty(process.stderr.fd);
	}
	/**
	* Adds ANSI color escape codes if enabled.
	*
	* @api public
	*/
	function formatArgs(args) {
		const { namespace: name, useColors } = this;
		if (useColors) {
			const c = this.color;
			const colorCode = "\x1B[3" + (c < 8 ? c : "8;5;" + c);
			const prefix = `  ${colorCode};1m${name} \u001B[0m`;
			args[0] = prefix + args[0].split("\n").join("\n" + prefix);
			args.push(colorCode + "m+" + module.exports.humanize(this.diff) + "\x1B[0m");
		} else args[0] = getDate() + name + " " + args[0];
	}
	function getDate() {
		if (exports.inspectOpts.hideDate) return "";
		return (/* @__PURE__ */ new Date()).toISOString() + " ";
	}
	/**
	* Invokes `util.formatWithOptions()` with the specified arguments and writes to stderr.
	*/
	function log(...args) {
		return process.stderr.write(util.formatWithOptions(exports.inspectOpts, ...args) + "\n");
	}
	/**
	* Save `namespaces`.
	*
	* @param {String} namespaces
	* @api private
	*/
	function save(namespaces) {
		if (namespaces) process.env.DEBUG = namespaces;
		else delete process.env.DEBUG;
	}
	/**
	* Load `namespaces`.
	*
	* @return {String} returns the previously persisted debug modes
	* @api private
	*/
	function load() {
		return process.env.DEBUG;
	}
	/**
	* Init logic for `debug` instances.
	*
	* Create a new `inspectOpts` object in case `useColors` is set
	* differently for a particular `debug` instance.
	*/
	function init(debug) {
		debug.inspectOpts = {};
		const keys = Object.keys(exports.inspectOpts);
		for (let i = 0; i < keys.length; i++) debug.inspectOpts[keys[i]] = exports.inspectOpts[keys[i]];
	}
	module.exports = require_common()(exports);
	const { formatters } = module.exports;
	/**
	* Map %o to `util.inspect()`, all on a single line.
	*/
	formatters.o = function(v) {
		this.inspectOpts.colors = this.useColors;
		return util.inspect(v, this.inspectOpts).split("\n").map((str) => str.trim()).join(" ");
	};
	/**
	* Map %O to `util.inspect()`, allowing multiple lines if needed.
	*/
	formatters.O = function(v) {
		this.inspectOpts.colors = this.useColors;
		return util.inspect(v, this.inspectOpts);
	};
}));
//#endregion
//#region node_modules/debug/src/index.js
var require_src$1 = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	/**
	* Detect Electron renderer / nwjs process, which is node, but we should
	* treat as a browser.
	*/
	if (typeof process === "undefined" || process.type === "renderer" || process.browser === true || process.__nwjs) module.exports = require_browser();
	else module.exports = require_node();
}));
//#endregion
//#region node_modules/@kwsites/file-exists/dist/src/index.js
var require_src = /* @__PURE__ */ __commonJSMin(((exports) => {
	var __importDefault = exports && exports.__importDefault || function(mod) {
		return mod && mod.__esModule ? mod : { "default": mod };
	};
	Object.defineProperty(exports, "__esModule", { value: true });
	const fs_1 = __require("fs");
	const log = __importDefault(require_src$1()).default("@kwsites/file-exists");
	function check(path, isFile, isDirectory) {
		log(`checking %s`, path);
		try {
			const stat = fs_1.statSync(path);
			if (stat.isFile() && isFile) {
				log(`[OK] path represents a file`);
				return true;
			}
			if (stat.isDirectory() && isDirectory) {
				log(`[OK] path represents a directory`);
				return true;
			}
			log(`[FAIL] path represents something other than a file or directory`);
			return false;
		} catch (e) {
			if (e.code === "ENOENT") {
				log(`[FAIL] path is not accessible: %o`, e);
				return false;
			}
			log(`[FATAL] %o`, e);
			throw e;
		}
	}
	/**
	* Synchronous validation of a path existing either as a file or as a directory.
	*
	* @param {string} path The path to check
	* @param {number} type One or both of the exported numeric constants
	*/
	function exists(path, type = exports.READABLE) {
		return check(path, (type & exports.FILE) > 0, (type & exports.FOLDER) > 0);
	}
	exports.exists = exists;
	/**
	* Constant representing a file
	*/
	exports.FILE = 1;
	/**
	* Constant representing a folder
	*/
	exports.FOLDER = 2;
	/**
	* Constant representing either a file or a folder
	*/
	exports.READABLE = exports.FILE + exports.FOLDER;
}));
//#endregion
//#region node_modules/@simple-git/args-pathspec/dist/index.mjs
var import_dist = (/* @__PURE__ */ __commonJSMin(((exports) => {
	function __export(m) {
		for (var p in m) if (!exports.hasOwnProperty(p)) exports[p] = m[p];
	}
	Object.defineProperty(exports, "__esModule", { value: true });
	__export(require_src());
})))();
const t = /* @__PURE__ */ new WeakMap();
function c$1(...n) {
	const e = new String(n);
	return t.set(e, n), e;
}
function r(n) {
	return n instanceof String && t.has(n);
}
function o(n) {
	return t.get(n) ?? [];
}
//#endregion
//#region node_modules/@kwsites/promise-deferred/dist/index.js
var require_dist = /* @__PURE__ */ __commonJSMin(((exports) => {
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.createDeferred = exports.deferred = void 0;
	/**
	* Creates a new `DeferredPromise`
	*
	* ```typescript
	import {deferred} from '@kwsites/promise-deferred`;
	```
	*/
	function deferred() {
		let done;
		let fail;
		let status = "pending";
		return {
			promise: new Promise((_done, _fail) => {
				done = _done;
				fail = _fail;
			}),
			done(result) {
				if (status === "pending") {
					status = "resolved";
					done(result);
				}
			},
			fail(error) {
				if (status === "pending") {
					status = "rejected";
					fail(error);
				}
			},
			get fulfilled() {
				return status !== "pending";
			},
			get status() {
				return status;
			}
		};
	}
	exports.deferred = deferred;
	/**
	* Alias of the exported `deferred` function, to help consumers wanting to use `deferred` as the
	* local variable name rather than the factory import name, without needing to rename on import.
	*
	* ```typescript
	import {createDeferred} from '@kwsites/promise-deferred`;
	```
	*/
	exports.createDeferred = deferred;
}));
//#endregion
//#region node_modules/@simple-git/argv-parser/dist/index.mjs
var import_src = /* @__PURE__ */ __toESM(require_src$1());
var import_dist$1 = require_dist();
function* U$1(e, t) {
	const n = t === "global";
	for (const o of e) o.isGlobal === n && (yield o);
}
const k$1 = /* @__PURE__ */ new Set([
	"--add",
	"--edit",
	"--remove-section",
	"--rename-section",
	"--replace-all",
	"--unset",
	"--unset-all",
	"-e"
]), S$1 = /* @__PURE__ */ new Set([
	"--get",
	"--get-all",
	"--get-color",
	"--get-colorbool",
	"--get-regexp",
	"--get-urlmatch",
	"--list",
	"-l"
]), P = /* @__PURE__ */ new Set([
	"edit",
	"remove-section",
	"rename-section",
	"set",
	"unset"
]), E = /* @__PURE__ */ new Set([
	"get",
	"get-color",
	"get-colorbool",
	"list"
]);
function F(e, t) {
	for (const { name: o } of U$1(e, "task")) {
		if (k$1.has(o)) return p(!0, t);
		if (S$1.has(o)) return p(!1, t);
	}
	const n = t.at(0)?.toLowerCase();
	return n === void 0 ? null : P.has(n) ? p(!0, t.slice(1)) : E.has(n) ? p(!1, t.slice(1)) : t.length === 1 ? p(!1, t) : p(!0, t);
}
function p(e = !1, t = []) {
	const n = t.at(0)?.toLowerCase();
	return n === void 0 ? null : {
		isWrite: e,
		isRead: !e,
		key: n,
		value: t.at(1)
	};
}
function A(e, t) {
	return t.isWrite && t.value !== void 0 ? {
		key: t.key,
		value: t.value,
		scope: e
	} : {
		key: t.key,
		scope: e
	};
}
function M$1(e) {
	const t = e?.indexOf("=") || -1;
	return !e || t < 0 ? null : {
		key: e.slice(0, t).trim().toLowerCase(),
		value: e.slice(t + 1)
	};
}
function N(e) {
	for (const { name: t } of U$1(e, "task")) switch (t) {
		case "--global": return "global";
		case "--system": return "system";
		case "--worktree": return "worktree";
		case "--local": return "local";
		case "--file":
		case "-f": return "file";
	}
	return "local";
}
function G({ name: e }) {
	if (e === "-c" || e === "--config") return "inline";
	if (e === "--config-env") return "env";
}
function* O$1(e) {
	for (const t of e) {
		const n = G(t), o = n && M$1(t.value);
		o && (yield {
			...o,
			scope: n
		});
	}
}
function L$1(e, t, n) {
	const o = {
		read: [],
		write: [...O$1(t)]
	};
	return e === "config" && $(o, N(t), F(t, n)), o;
}
function $(e, t, n) {
	if (n === null) return;
	const o = A(t, n);
	n.isWrite ? e.write.push(o) : e.read.push(o);
}
const x$1 = { short: /* @__PURE__ */ new Map([["c", !0]]) }, D = {
	short: new Map([
		["C", !0],
		["P", !1],
		["h", !1],
		["p", !1],
		["v", !1],
		...x$1.short.entries()
	]),
	long: /* @__PURE__ */ new Set([
		"attr-source",
		"config-env",
		"exec-path",
		"git-dir",
		"list-cmds",
		"namespace",
		"super-prefix",
		"work-tree"
	])
}, R$1 = {
	clone: {
		short: /* @__PURE__ */ new Map([
			["b", !0],
			["j", !0],
			["l", !1],
			["n", !1],
			["o", !0],
			["q", !1],
			["s", !1],
			["u", !0]
		]),
		long: /* @__PURE__ */ new Set([
			"branch",
			"config",
			"jobs",
			"origin",
			"upload-pack",
			"u",
			"template"
		])
	},
	commit: {
		short: /* @__PURE__ */ new Map([
			["C", !0],
			["F", !0],
			["c", !0],
			["m", !0],
			["t", !0]
		]),
		long: /* @__PURE__ */ new Set([
			"file",
			"message",
			"reedit-message",
			"reuse-message",
			"template"
		])
	},
	config: {
		short: /* @__PURE__ */ new Map([
			["e", !1],
			["f", !0],
			["l", !1]
		]),
		long: /* @__PURE__ */ new Set([
			"blob",
			"comment",
			"default",
			"file",
			"type",
			"value"
		])
	},
	fetch: {
		short: /* @__PURE__ */ new Map(),
		long: /* @__PURE__ */ new Set(["upload-pack"])
	},
	init: {
		short: /* @__PURE__ */ new Map(),
		long: /* @__PURE__ */ new Set(["template"])
	},
	pull: {
		short: /* @__PURE__ */ new Map(),
		long: /* @__PURE__ */ new Set(["upload-pack"])
	},
	push: {
		short: /* @__PURE__ */ new Map(),
		long: /* @__PURE__ */ new Set(["exec", "receive-pack"])
	}
}, T$1 = {
	short: /* @__PURE__ */ new Map(),
	long: /* @__PURE__ */ new Set()
};
function I$1(e) {
	const t = R$1[e ?? ""] ?? T$1;
	return {
		short: new Map([...x$1.short.entries(), ...t.short.entries()]),
		long: t.long
	};
}
function b(e, t = D) {
	if (e.startsWith("--")) {
		const n = e.indexOf("=");
		if (n > 2) return [{
			name: e.slice(0, n),
			value: e.slice(n + 1),
			needsNext: !1
		}];
		const o = e.slice(2);
		return [{
			name: e,
			needsNext: t.long.has(o)
		}];
	}
	if (e.length === 2) {
		const n = e.charAt(1);
		return [{
			name: e,
			needsNext: t.short.get(n) === !0
		}];
	}
	return W$1(e, t.short);
}
function W$1(e, t) {
	const n = e.slice(1).split(""), o = [];
	for (let s = 0; s < n.length; s++) {
		const r = n[s], l = t.get(r);
		if (l === void 0) return [{
			name: e,
			needsNext: !1
		}];
		if (l) {
			const a = n.slice(s + 1).join("");
			if (a && ![...a].every((w) => t.has(w))) return o.push({
				name: `-${r}`,
				value: a,
				needsNext: !1
			}), o;
		}
		o.push({
			name: `-${r}`,
			needsNext: l
		});
	}
	return o;
}
function j$1(e, t = []) {
	let n = 0;
	for (; n < e.length;) {
		const o = String(e[n]);
		if (!o.startsWith("-") || o.length < 2) break;
		const s = b(o);
		let r = n + 1;
		for (const l of s) {
			const a = {
				name: l.name,
				value: l.value,
				absorbedNext: !1,
				isGlobal: !0
			};
			l.needsNext && a.value === void 0 && r < e.length && (a.value = String(e[r]), a.absorbedNext = !0, r++), t.push(a);
		}
		n = r;
	}
	return {
		flags: t,
		taskIndex: n
	};
}
function B(e, t, n = []) {
	const o$1 = I$1(t), s = [], r$1 = [];
	let l = 0;
	for (; l < e.length;) {
		const a = e[l];
		if (r(a)) {
			r$1.push(...o(a)), l++;
			continue;
		}
		const f = String(a);
		if (f === "--") {
			for (let g = l + 1; g < e.length; g++) {
				const u = e[g];
				r(u) ? r$1.push(...o(u)) : r$1.push(String(u));
			}
			break;
		}
		if (!f.startsWith("-") || f.length < 2) {
			s.push(f), l++;
			continue;
		}
		const w = b(f, o$1);
		let d = l + 1;
		for (const g of w) {
			const u = {
				name: g.name,
				value: g.value,
				absorbedNext: !1,
				isGlobal: !1
			};
			g.needsNext && u.value === void 0 && d < e.length && !r(e[d]) && (u.value = String(e[d]), u.absorbedNext = !0, d++), n.push(u);
		}
		l = d;
	}
	return {
		flags: n,
		positionals: s,
		pathspecs: r$1
	};
}
function* V({ write: e }) {
	for (const t of e) for (const n of q) {
		const o = n(t.key);
		o && (yield o);
	}
}
function c(e, t, n = String(e)) {
	const o = typeof e == "string" ? new RegExp(`\\s*${e.toLowerCase()}`) : e;
	return function(r) {
		if (o.test(r)) return {
			category: t,
			message: `Configuring ${n} is not permitted without enabling ${t}`
		};
	};
}
function i(e, t) {
	return c(new RegExp(`\\s*${e.toLowerCase().replace(/\./g, "(..+)?.")}`), t, e);
}
const q = [
	c("alias", "allowUnsafeAlias"),
	c("core.askPass", "allowUnsafeAskPass"),
	c("core.editor", "allowUnsafeEditor"),
	c("core.fsmonitor", "allowUnsafeFsMonitor"),
	c("core.gitProxy", "allowUnsafeGitProxy"),
	c("core.hooksPath", "allowUnsafeHooksPath"),
	c("core.pager", "allowUnsafePager"),
	c("core.sshCommand", "allowUnsafeSshCommand"),
	i("credential.helper", "allowUnsafeCredentialHelper"),
	i("diff.command", "allowUnsafeDiffExternal"),
	c("diff.external", "allowUnsafeDiffExternal"),
	i("diff.textconv", "allowUnsafeDiffTextConv"),
	i("filter.clean", "allowUnsafeFilter"),
	i("filter.smudge", "allowUnsafeFilter"),
	i("gpg.program", "allowUnsafeGpgProgram"),
	c("init.templateDir", "allowUnsafeTemplateDir"),
	i("merge.driver", "allowUnsafeMergeDriver"),
	i("mergetool.path", "allowUnsafeMergeDriver"),
	i("mergetool.cmd", "allowUnsafeMergeDriver"),
	i("protocol.allow", "allowUnsafeProtocolOverride"),
	i("remote.receivepack", "allowUnsafePack"),
	i("remote.uploadpack", "allowUnsafePack"),
	c("sequence.editor", "allowUnsafeEditor")
];
function* K(e, t) {
	for (const n of t) for (const o of H$1) {
		const s = o(e, n.name);
		s && (yield s);
	}
}
function h(e, t, n, o = String(t)) {
	const s = typeof t == "string" ? new RegExp(`\\s*${t.toLowerCase()}`) : t, r = `Use of ${e ? `${e} with option ` : ""}${o} is not permitted without enabling ${n}`;
	return function(a, f) {
		if ((!e || a === e) && s.test(f)) return {
			category: n,
			message: r
		};
	};
}
const H$1 = [
	h(null, /--(upload|receive)-pack/, "allowUnsafePack", "--upload-pack or --receive-pack"),
	h("clone", /^-\w*u/, "allowUnsafePack"),
	h("clone", "--u", "allowUnsafePack"),
	h("push", "--exec", "allowUnsafePack"),
	h(null, "--template", "allowUnsafeTemplateDir")
];
function C(e, t, n) {
	return [...K(e, t), ...V(n)];
}
function Y(...e) {
	const { flags: t, taskIndex: n } = j$1(e), o = n < e.length ? String(e[n]).toLowerCase() : null, { positionals: r, pathspecs: l } = B(o !== null ? e.slice(n + 1) : [], o, t), a = L$1(o, t, r);
	return {
		task: o,
		flags: t.map(J),
		paths: l,
		config: a,
		vulnerabilities: z(C(o, t, a))
	};
}
function z(e) {
	return Object.defineProperty(e, "vulnerabilities", { value: e });
}
function J({ value: e, name: t }) {
	return e !== void 0 ? {
		name: t,
		value: e
	} : { name: t };
}
const y = {
	editor: "allowUnsafeEditor",
	git_askpass: "allowUnsafeAskPass",
	git_config_global: "allowUnsafeConfigPaths",
	git_config_system: "allowUnsafeConfigPaths",
	git_config_count: "allowUnsafeConfigEnvCount",
	git_config: "allowUnsafeConfigPaths",
	git_editor: "allowUnsafeEditor",
	git_exec_path: "allowUnsafeConfigPaths",
	git_external_diff: "allowUnsafeDiffExternal",
	git_pager: "allowUnsafePager",
	git_proxy_command: "allowUnsafeGitProxy",
	git_template_dir: "allowUnsafeTemplateDir",
	git_sequence_editor: "allowUnsafeEditor",
	git_ssh: "allowUnsafeSshCommand",
	git_ssh_command: "allowUnsafeSshCommand",
	pager: "allowUnsafePager",
	prefix: "allowUnsafeConfigPaths",
	ssh_askpass: "allowUnsafeAskPass"
};
function* Q(e) {
	const t = parseInt(e.git_config_count ?? "0", 10);
	for (let n = 0; n < t; n++) {
		const o = e[`git_config_key_${n}`], s = e[`git_config_value_${n}`];
		o !== void 0 && (yield {
			key: o.toLowerCase().trim(),
			value: s,
			scope: "env"
		});
	}
}
function* X(e) {
	for (const t of Object.keys(e)) if (_(t)) {
		const n = y[t];
		yield {
			category: n,
			message: `Use of "${t.toUpperCase()}" is not permitted without enabling ${n}`
		};
	}
}
function _(e) {
	return Object.hasOwn(y, e);
}
function Z(e) {
	const t = {};
	for (const [n, o] of Object.entries(e)) {
		const s = n.toLowerCase().trim();
		(_(s) || s.startsWith("git")) && (t[s] = String(o));
	}
	return t;
}
function ee(e) {
	const t = Z(e), n = {
		read: [],
		write: [...Q(t)]
	};
	return {
		config: n,
		vulnerabilities: [...X(t), ...C(null, [], n)]
	};
}
function ne(e, t) {
	return [...Y(...e).vulnerabilities, ...ee(t).vulnerabilities];
}
//#endregion
//#region node_modules/simple-git/dist/esm/index.js
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
	return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __commonJS = (cb, mod) => function __require() {
	return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var __export = (target, all) => {
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
};
var __copyProps = (to, from, except, desc) => {
	if (from && typeof from === "object" || typeof from === "function") {
		for (let key of __getOwnPropNames(from)) if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
			get: () => from[key],
			enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
		});
	}
	return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var GitError;
var init_git_error = __esm({ "src/lib/errors/git-error.ts"() {
	"use strict";
	GitError = class extends Error {
		constructor(task, message) {
			super(message);
			this.task = task;
			Object.setPrototypeOf(this, new.target.prototype);
		}
	};
} });
var GitResponseError;
var init_git_response_error = __esm({ "src/lib/errors/git-response-error.ts"() {
	"use strict";
	init_git_error();
	GitResponseError = class extends GitError {
		constructor(git, message) {
			super(void 0, message || String(git));
			this.git = git;
		}
	};
} });
var TaskConfigurationError;
var init_task_configuration_error = __esm({ "src/lib/errors/task-configuration-error.ts"() {
	"use strict";
	init_git_error();
	TaskConfigurationError = class extends GitError {
		constructor(message) {
			super(void 0, message);
		}
	};
} });
function asFunction(source) {
	if (typeof source !== "function") return NOOP;
	return source;
}
function isUserFunction(source) {
	return typeof source === "function" && source !== NOOP;
}
function splitOn(input, char) {
	const index = input.indexOf(char);
	if (index <= 0) return [input, ""];
	return [input.substr(0, index), input.substr(index + 1)];
}
function first(input, offset = 0) {
	return isArrayLike(input) && input.length > offset ? input[offset] : void 0;
}
function last(input, offset = 0) {
	if (isArrayLike(input) && input.length > offset) return input[input.length - 1 - offset];
}
function isArrayLike(input) {
	return filterHasLength(input);
}
function toLinesWithContent(input = "", trimmed2 = true, separator = "\n") {
	return input.split(separator).reduce((output, line) => {
		const lineContent = trimmed2 ? line.trim() : line;
		if (lineContent) output.push(lineContent);
		return output;
	}, []);
}
function forEachLineWithContent(input, callback) {
	return toLinesWithContent(input, true).map((line) => callback(line));
}
function folderExists(path) {
	return (0, import_dist.exists)(path, import_dist.FOLDER);
}
function append(target, item) {
	if (Array.isArray(target)) {
		if (!target.includes(item)) target.push(item);
	} else target.add(item);
	return item;
}
function including(target, item) {
	if (Array.isArray(target) && !target.includes(item)) target.push(item);
	return target;
}
function remove(target, item) {
	if (Array.isArray(target)) {
		const index = target.indexOf(item);
		if (index >= 0) target.splice(index, 1);
	} else target.delete(item);
	return item;
}
function asArray(source) {
	return Array.isArray(source) ? source : [source];
}
function asCamelCase(str) {
	return str.replace(/[\s-]+(.)/g, (_all, chr) => {
		return chr.toUpperCase();
	});
}
function asStringArray(source) {
	return asArray(source).map((item) => {
		return item instanceof String ? item : String(item);
	});
}
function asNumber(source, onNaN = 0) {
	if (source == null) return onNaN;
	const num = parseInt(source, 10);
	return Number.isNaN(num) ? onNaN : num;
}
function prefixedArray(input, prefix) {
	const output = [];
	for (let i = 0, max = input.length; i < max; i++) output.push(prefix, input[i]);
	return output;
}
function bufferToString(input) {
	return (Array.isArray(input) ? Buffer.concat(input) : input).toString("utf-8");
}
function pick(source, properties) {
	const out = {};
	properties.forEach((key) => {
		if (source[key] !== void 0) out[key] = source[key];
	});
	return out;
}
function delay$1(duration = 0) {
	return new Promise((done) => setTimeout(done, duration));
}
function orVoid(input) {
	if (input === false) return;
	return input;
}
var NULL, NOOP, objectToString;
var init_util = __esm({ "src/lib/utils/util.ts"() {
	"use strict";
	init_argument_filters();
	NULL = "\0";
	NOOP = () => {};
	objectToString = Object.prototype.toString.call.bind(Object.prototype.toString);
} });
function filterType(input, filter, def) {
	if (filter(input)) return input;
	return arguments.length > 2 ? def : void 0;
}
function filterPrimitives(input, omit) {
	const type = r(input) ? "string" : typeof input;
	return /number|string|boolean/.test(type) && (!omit || !omit.includes(type));
}
function filterPlainObject(input) {
	return !!input && objectToString(input) === "[object Object]";
}
function filterFunction(input) {
	return typeof input === "function";
}
var filterArray, filterNumber, filterString, filterStringOrStringArray, filterHasLength;
var init_argument_filters = __esm({ "src/lib/utils/argument-filters.ts"() {
	"use strict";
	init_util();
	filterArray = (input) => {
		return Array.isArray(input);
	};
	filterNumber = (input) => {
		return typeof input === "number";
	};
	filterString = (input) => {
		return typeof input === "string" || r(input);
	};
	filterStringOrStringArray = (input) => {
		return filterString(input) || Array.isArray(input) && input.every(filterString);
	};
	filterHasLength = (input) => {
		if (input == null || "number|boolean|function".includes(typeof input)) return false;
		return typeof input.length === "number";
	};
} });
var ExitCodes;
var init_exit_codes = __esm({ "src/lib/utils/exit-codes.ts"() {
	"use strict";
	ExitCodes = /* @__PURE__ */ ((ExitCodes2) => {
		ExitCodes2[ExitCodes2["SUCCESS"] = 0] = "SUCCESS";
		ExitCodes2[ExitCodes2["ERROR"] = 1] = "ERROR";
		ExitCodes2[ExitCodes2["NOT_FOUND"] = -2] = "NOT_FOUND";
		ExitCodes2[ExitCodes2["UNCLEAN"] = 128] = "UNCLEAN";
		return ExitCodes2;
	})(ExitCodes || {});
} });
var GitOutputStreams;
var init_git_output_streams = __esm({ "src/lib/utils/git-output-streams.ts"() {
	"use strict";
	GitOutputStreams = class _GitOutputStreams {
		constructor(stdOut, stdErr) {
			this.stdOut = stdOut;
			this.stdErr = stdErr;
		}
		asStrings() {
			return new _GitOutputStreams(this.stdOut.toString("utf8"), this.stdErr.toString("utf8"));
		}
	};
} });
function useMatchesDefault() {
	throw new Error(`LineParser:useMatches not implemented`);
}
var LineParser, RemoteLineParser;
var init_line_parser = __esm({ "src/lib/utils/line-parser.ts"() {
	"use strict";
	LineParser = class {
		constructor(regExp, useMatches) {
			this.matches = [];
			this.useMatches = useMatchesDefault;
			this.parse = (line, target) => {
				this.resetMatches();
				if (!this._regExp.every((reg, index) => this.addMatch(reg, index, line(index)))) return false;
				return this.useMatches(target, this.prepareMatches()) !== false;
			};
			this._regExp = Array.isArray(regExp) ? regExp : [regExp];
			if (useMatches) this.useMatches = useMatches;
		}
		resetMatches() {
			this.matches.length = 0;
		}
		prepareMatches() {
			return this.matches;
		}
		addMatch(reg, index, line) {
			const matched = line && reg.exec(line);
			if (matched) this.pushMatch(index, matched);
			return !!matched;
		}
		pushMatch(_index, matched) {
			this.matches.push(...matched.slice(1));
		}
	};
	RemoteLineParser = class extends LineParser {
		addMatch(reg, index, line) {
			return /^remote:\s/.test(String(line)) && super.addMatch(reg, index, line);
		}
		pushMatch(index, matched) {
			if (index > 0 || matched.length > 1) super.pushMatch(index, matched);
		}
	};
} });
function createInstanceConfig(...options) {
	const baseDir = process.cwd();
	const config = Object.assign({
		baseDir,
		...defaultOptions
	}, ...options.filter((o) => typeof o === "object" && o));
	config.baseDir = config.baseDir || baseDir;
	config.trimmed = config.trimmed === true;
	return config;
}
var defaultOptions;
var init_simple_git_options = __esm({ "src/lib/utils/simple-git-options.ts"() {
	"use strict";
	defaultOptions = {
		binary: "git",
		maxConcurrentProcesses: 5,
		config: [],
		trimmed: false
	};
} });
function appendTaskOptions(options, commands = []) {
	if (!filterPlainObject(options)) return commands;
	return Object.keys(options).reduce((commands2, key) => {
		const value = options[key];
		if (r(value)) commands2.push(value);
		else if (filterPrimitives(value, ["boolean"])) commands2.push(key + "=" + value);
		else if (Array.isArray(value)) {
			for (const v of value) if (!filterPrimitives(v, ["string", "number"])) commands2.push(key + "=" + v);
		} else commands2.push(key);
		return commands2;
	}, commands);
}
function getTrailingOptions(args, initialPrimitive = 0, objectOnly = false) {
	const command = [];
	for (let i = 0, max = initialPrimitive < 0 ? args.length : initialPrimitive; i < max; i++) if ("string|number".includes(typeof args[i])) command.push(String(args[i]));
	appendTaskOptions(trailingOptionsArgument(args), command);
	if (!objectOnly) command.push(...trailingArrayArgument(args));
	return command;
}
function trailingArrayArgument(args) {
	return asStringArray(filterType(last(args, typeof last(args) === "function" ? 1 : 0), filterArray, []));
}
function trailingOptionsArgument(args) {
	return filterType(last(args, filterFunction(last(args)) ? 1 : 0), filterPlainObject);
}
function trailingFunctionArgument(args, includeNoop = true) {
	const callback = asFunction(last(args));
	return includeNoop || isUserFunction(callback) ? callback : void 0;
}
var init_task_options = __esm({ "src/lib/utils/task-options.ts"() {
	"use strict";
	init_argument_filters();
	init_util();
} });
function callTaskParser(parser4, streams) {
	return parser4(streams.stdOut, streams.stdErr);
}
function parseStringResponse(result, parsers12, texts, trim = true) {
	asArray(texts).forEach((text) => {
		for (let lines = toLinesWithContent(text, trim), i = 0, max = lines.length; i < max; i++) {
			const line = (offset = 0) => {
				if (i + offset >= max) return;
				return lines[i + offset];
			};
			parsers12.some(({ parse }) => parse(line, result));
		}
	});
	return result;
}
var init_task_parser = __esm({ "src/lib/utils/task-parser.ts"() {
	"use strict";
	init_util();
} });
var utils_exports = {};
__export(utils_exports, {
	ExitCodes: () => ExitCodes,
	GitOutputStreams: () => GitOutputStreams,
	LineParser: () => LineParser,
	NOOP: () => NOOP,
	NULL: () => NULL,
	RemoteLineParser: () => RemoteLineParser,
	append: () => append,
	appendTaskOptions: () => appendTaskOptions,
	asArray: () => asArray,
	asCamelCase: () => asCamelCase,
	asFunction: () => asFunction,
	asNumber: () => asNumber,
	asStringArray: () => asStringArray,
	bufferToString: () => bufferToString,
	callTaskParser: () => callTaskParser,
	createInstanceConfig: () => createInstanceConfig,
	delay: () => delay$1,
	filterArray: () => filterArray,
	filterFunction: () => filterFunction,
	filterHasLength: () => filterHasLength,
	filterNumber: () => filterNumber,
	filterPlainObject: () => filterPlainObject,
	filterPrimitives: () => filterPrimitives,
	filterString: () => filterString,
	filterStringOrStringArray: () => filterStringOrStringArray,
	filterType: () => filterType,
	first: () => first,
	folderExists: () => folderExists,
	forEachLineWithContent: () => forEachLineWithContent,
	getTrailingOptions: () => getTrailingOptions,
	including: () => including,
	isUserFunction: () => isUserFunction,
	last: () => last,
	objectToString: () => objectToString,
	orVoid: () => orVoid,
	parseStringResponse: () => parseStringResponse,
	pick: () => pick,
	prefixedArray: () => prefixedArray,
	remove: () => remove,
	splitOn: () => splitOn,
	toLinesWithContent: () => toLinesWithContent,
	trailingFunctionArgument: () => trailingFunctionArgument,
	trailingOptionsArgument: () => trailingOptionsArgument
});
var init_utils = __esm({ "src/lib/utils/index.ts"() {
	"use strict";
	init_argument_filters();
	init_exit_codes();
	init_git_output_streams();
	init_line_parser();
	init_simple_git_options();
	init_task_options();
	init_task_parser();
	init_util();
} });
var check_is_repo_exports = {};
__export(check_is_repo_exports, {
	CheckRepoActions: () => CheckRepoActions,
	checkIsBareRepoTask: () => checkIsBareRepoTask,
	checkIsRepoRootTask: () => checkIsRepoRootTask,
	checkIsRepoTask: () => checkIsRepoTask
});
function checkIsRepoTask(action) {
	switch (action) {
		case "bare": return checkIsBareRepoTask();
		case "root": return checkIsRepoRootTask();
	}
	return {
		commands: ["rev-parse", "--is-inside-work-tree"],
		format: "utf-8",
		onError,
		parser
	};
}
function checkIsRepoRootTask() {
	return {
		commands: ["rev-parse", "--git-dir"],
		format: "utf-8",
		onError,
		parser(path) {
			return /^\.(git)?$/.test(path.trim());
		}
	};
}
function checkIsBareRepoTask() {
	return {
		commands: ["rev-parse", "--is-bare-repository"],
		format: "utf-8",
		onError,
		parser
	};
}
function isNotRepoMessage(error) {
	return /(Not a git repository|Kein Git-Repository)/i.test(String(error));
}
var CheckRepoActions, onError, parser;
var init_check_is_repo = __esm({ "src/lib/tasks/check-is-repo.ts"() {
	"use strict";
	init_utils();
	CheckRepoActions = /* @__PURE__ */ ((CheckRepoActions2) => {
		CheckRepoActions2["BARE"] = "bare";
		CheckRepoActions2["IN_TREE"] = "tree";
		CheckRepoActions2["IS_REPO_ROOT"] = "root";
		return CheckRepoActions2;
	})(CheckRepoActions || {});
	onError = ({ exitCode }, error, done, fail) => {
		if (exitCode === 128 && isNotRepoMessage(error)) return done(Buffer.from("false"));
		fail(error);
	};
	parser = (text) => {
		return text.trim() === "true";
	};
} });
function cleanSummaryParser(dryRun, text) {
	const summary = new CleanResponse(dryRun);
	const regexp = dryRun ? dryRunRemovalRegexp : removalRegexp;
	toLinesWithContent(text).forEach((line) => {
		const removed = line.replace(regexp, "");
		summary.paths.push(removed);
		(isFolderRegexp.test(removed) ? summary.folders : summary.files).push(removed);
	});
	return summary;
}
var CleanResponse, removalRegexp, dryRunRemovalRegexp, isFolderRegexp;
var init_CleanSummary = __esm({ "src/lib/responses/CleanSummary.ts"() {
	"use strict";
	init_utils();
	CleanResponse = class {
		constructor(dryRun) {
			this.dryRun = dryRun;
			this.paths = [];
			this.files = [];
			this.folders = [];
		}
	};
	removalRegexp = /^[a-z]+\s*/i;
	dryRunRemovalRegexp = /^[a-z]+\s+[a-z]+\s*/i;
	isFolderRegexp = /\/$/;
} });
var task_exports = {};
__export(task_exports, {
	EMPTY_COMMANDS: () => EMPTY_COMMANDS,
	adhocExecTask: () => adhocExecTask,
	configurationErrorTask: () => configurationErrorTask,
	isBufferTask: () => isBufferTask,
	isEmptyTask: () => isEmptyTask,
	straightThroughBufferTask: () => straightThroughBufferTask,
	straightThroughStringTask: () => straightThroughStringTask
});
function adhocExecTask(parser4) {
	return {
		commands: EMPTY_COMMANDS,
		format: "empty",
		parser: parser4
	};
}
function configurationErrorTask(error) {
	return {
		commands: EMPTY_COMMANDS,
		format: "empty",
		parser() {
			throw typeof error === "string" ? new TaskConfigurationError(error) : error;
		}
	};
}
function straightThroughStringTask(commands, trimmed2 = false) {
	return {
		commands,
		format: "utf-8",
		parser(text) {
			return trimmed2 ? String(text).trim() : text;
		}
	};
}
function straightThroughBufferTask(commands) {
	return {
		commands,
		format: "buffer",
		parser(buffer) {
			return buffer;
		}
	};
}
function isBufferTask(task) {
	return task.format === "buffer";
}
function isEmptyTask(task) {
	return task.format === "empty" || !task.commands.length;
}
var EMPTY_COMMANDS;
var init_task = __esm({ "src/lib/tasks/task.ts"() {
	"use strict";
	init_task_configuration_error();
	EMPTY_COMMANDS = [];
} });
var clean_exports = {};
__export(clean_exports, {
	CONFIG_ERROR_INTERACTIVE_MODE: () => CONFIG_ERROR_INTERACTIVE_MODE,
	CONFIG_ERROR_MODE_REQUIRED: () => CONFIG_ERROR_MODE_REQUIRED,
	CONFIG_ERROR_UNKNOWN_OPTION: () => CONFIG_ERROR_UNKNOWN_OPTION,
	CleanOptions: () => CleanOptions,
	cleanTask: () => cleanTask,
	cleanWithOptionsTask: () => cleanWithOptionsTask,
	isCleanOptionsArray: () => isCleanOptionsArray
});
function cleanWithOptionsTask(mode, customArgs) {
	const { cleanMode, options, valid } = getCleanOptions(mode);
	if (!cleanMode) return configurationErrorTask(CONFIG_ERROR_MODE_REQUIRED);
	if (!valid.options) return configurationErrorTask(CONFIG_ERROR_UNKNOWN_OPTION + JSON.stringify(mode));
	options.push(...customArgs);
	if (options.some(isInteractiveMode)) return configurationErrorTask(CONFIG_ERROR_INTERACTIVE_MODE);
	return cleanTask(cleanMode, options);
}
function cleanTask(mode, customArgs) {
	return {
		commands: [
			"clean",
			`-${mode}`,
			...customArgs
		],
		format: "utf-8",
		parser(text) {
			return cleanSummaryParser(mode === "n", text);
		}
	};
}
function isCleanOptionsArray(input) {
	return Array.isArray(input) && input.every((test) => CleanOptionValues.has(test));
}
function getCleanOptions(input) {
	let cleanMode;
	let options = [];
	let valid = {
		cleanMode: false,
		options: true
	};
	input.replace(/[^a-z]i/g, "").split("").forEach((char) => {
		if (isCleanMode(char)) {
			cleanMode = char;
			valid.cleanMode = true;
		} else valid.options = valid.options && isKnownOption(options[options.length] = `-${char}`);
	});
	return {
		cleanMode,
		options,
		valid
	};
}
function isCleanMode(cleanMode) {
	return cleanMode === "f" || cleanMode === "n";
}
function isKnownOption(option) {
	return /^-[a-z]$/i.test(option) && CleanOptionValues.has(option.charAt(1));
}
function isInteractiveMode(option) {
	if (/^-[^\-]/.test(option)) return option.indexOf("i") > 0;
	return option === "--interactive";
}
var CONFIG_ERROR_INTERACTIVE_MODE, CONFIG_ERROR_MODE_REQUIRED, CONFIG_ERROR_UNKNOWN_OPTION, CleanOptions, CleanOptionValues;
var init_clean = __esm({ "src/lib/tasks/clean.ts"() {
	"use strict";
	init_CleanSummary();
	init_utils();
	init_task();
	CONFIG_ERROR_INTERACTIVE_MODE = "Git clean interactive mode is not supported";
	CONFIG_ERROR_MODE_REQUIRED = "Git clean mode parameter (\"n\" or \"f\") is required";
	CONFIG_ERROR_UNKNOWN_OPTION = "Git clean unknown option found in: ";
	CleanOptions = /* @__PURE__ */ ((CleanOptions2) => {
		CleanOptions2["DRY_RUN"] = "n";
		CleanOptions2["FORCE"] = "f";
		CleanOptions2["IGNORED_INCLUDED"] = "x";
		CleanOptions2["IGNORED_ONLY"] = "X";
		CleanOptions2["EXCLUDING"] = "e";
		CleanOptions2["QUIET"] = "q";
		CleanOptions2["RECURSIVE"] = "d";
		return CleanOptions2;
	})(CleanOptions || {});
	CleanOptionValues = /* @__PURE__ */ new Set(["i", ...asStringArray(Object.values(CleanOptions))]);
} });
function configListParser(text) {
	const config = new ConfigList();
	for (const item of configParser(text)) config.addValue(item.file, String(item.key), item.value);
	return config;
}
function configGetParser(text, key) {
	let value = null;
	const values = [];
	const scopes = /* @__PURE__ */ new Map();
	for (const item of configParser(text, key)) {
		if (item.key !== key) continue;
		values.push(value = item.value);
		if (!scopes.has(item.file)) scopes.set(item.file, []);
		scopes.get(item.file).push(value);
	}
	return {
		key,
		paths: Array.from(scopes.keys()),
		scopes,
		value,
		values
	};
}
function configFilePath(filePath) {
	return filePath.replace(/^(file):/, "");
}
function* configParser(text, requestedKey = null) {
	const lines = text.split("\0");
	for (let i = 0, max = lines.length - 1; i < max;) {
		const file = configFilePath(lines[i++]);
		let value = lines[i++];
		let key = requestedKey;
		if (value.includes("\n")) {
			const line = splitOn(value, "\n");
			key = line[0];
			value = line[1];
		}
		yield {
			file,
			key,
			value
		};
	}
}
var ConfigList;
var init_ConfigList = __esm({ "src/lib/responses/ConfigList.ts"() {
	"use strict";
	init_utils();
	ConfigList = class {
		constructor() {
			this.files = [];
			this.values = /* @__PURE__ */ Object.create(null);
		}
		get all() {
			if (!this._all) this._all = this.files.reduce((all, file) => {
				return Object.assign(all, this.values[file]);
			}, {});
			return this._all;
		}
		addFile(file) {
			if (!(file in this.values)) {
				const latest = last(this.files);
				this.values[file] = latest ? Object.create(this.values[latest]) : {};
				this.files.push(file);
			}
			return this.values[file];
		}
		addValue(file, key, value) {
			const values = this.addFile(file);
			if (!Object.hasOwn(values, key)) values[key] = value;
			else if (Array.isArray(values[key])) values[key].push(value);
			else values[key] = [values[key], value];
			this._all = void 0;
		}
	};
} });
function asConfigScope(scope, fallback) {
	if (typeof scope === "string" && Object.hasOwn(GitConfigScope, scope)) return scope;
	return fallback;
}
function addConfigTask(key, value, append2, scope) {
	const commands = ["config", `--${scope}`];
	if (append2) commands.push("--add");
	commands.push(key, value);
	return {
		commands,
		format: "utf-8",
		parser(text) {
			return text;
		}
	};
}
function getConfigTask(key, scope) {
	const commands = [
		"config",
		"--null",
		"--show-origin",
		"--get-all",
		key
	];
	if (scope) commands.splice(1, 0, `--${scope}`);
	return {
		commands,
		format: "utf-8",
		parser(text) {
			return configGetParser(text, key);
		}
	};
}
function listConfigTask(scope) {
	const commands = [
		"config",
		"--list",
		"--show-origin",
		"--null"
	];
	if (scope) commands.push(`--${scope}`);
	return {
		commands,
		format: "utf-8",
		parser(text) {
			return configListParser(text);
		}
	};
}
function config_default() {
	return {
		addConfig(key, value, ...rest) {
			return this._runTask(addConfigTask(key, value, rest[0] === true, asConfigScope(rest[1], "local")), trailingFunctionArgument(arguments));
		},
		getConfig(key, scope) {
			return this._runTask(getConfigTask(key, asConfigScope(scope, void 0)), trailingFunctionArgument(arguments));
		},
		listConfig(...rest) {
			return this._runTask(listConfigTask(asConfigScope(rest[0], void 0)), trailingFunctionArgument(arguments));
		}
	};
}
var GitConfigScope;
var init_config = __esm({ "src/lib/tasks/config.ts"() {
	"use strict";
	init_ConfigList();
	init_utils();
	GitConfigScope = /* @__PURE__ */ ((GitConfigScope2) => {
		GitConfigScope2["system"] = "system";
		GitConfigScope2["global"] = "global";
		GitConfigScope2["local"] = "local";
		GitConfigScope2["worktree"] = "worktree";
		return GitConfigScope2;
	})(GitConfigScope || {});
} });
function isDiffNameStatus(input) {
	return diffNameStatus.has(input);
}
var DiffNameStatus, diffNameStatus;
var init_diff_name_status = __esm({ "src/lib/tasks/diff-name-status.ts"() {
	"use strict";
	DiffNameStatus = /* @__PURE__ */ ((DiffNameStatus2) => {
		DiffNameStatus2["ADDED"] = "A";
		DiffNameStatus2["COPIED"] = "C";
		DiffNameStatus2["DELETED"] = "D";
		DiffNameStatus2["MODIFIED"] = "M";
		DiffNameStatus2["RENAMED"] = "R";
		DiffNameStatus2["CHANGED"] = "T";
		DiffNameStatus2["UNMERGED"] = "U";
		DiffNameStatus2["UNKNOWN"] = "X";
		DiffNameStatus2["BROKEN"] = "B";
		return DiffNameStatus2;
	})(DiffNameStatus || {});
	diffNameStatus = new Set(Object.values(DiffNameStatus));
} });
function grepQueryBuilder(...params) {
	return new GrepQuery().param(...params);
}
function parseGrep(grep) {
	const paths = /* @__PURE__ */ new Set();
	const results = {};
	forEachLineWithContent(grep, (input) => {
		const [path, line, preview] = input.split(NULL);
		paths.add(path);
		(results[path] = results[path] || []).push({
			line: asNumber(line),
			path,
			preview
		});
	});
	return {
		paths,
		results
	};
}
function grep_default() {
	return { grep(searchTerm) {
		const then = trailingFunctionArgument(arguments);
		const options = getTrailingOptions(arguments);
		for (const option of disallowedOptions) if (options.includes(option)) return this._runTask(configurationErrorTask(`git.grep: use of "${option}" is not supported.`), then);
		if (typeof searchTerm === "string") searchTerm = grepQueryBuilder().param(searchTerm);
		const commands = [
			"grep",
			"--null",
			"-n",
			"--full-name",
			...options,
			...searchTerm
		];
		return this._runTask({
			commands,
			format: "utf-8",
			parser(stdOut) {
				return parseGrep(stdOut);
			}
		}, then);
	} };
}
var disallowedOptions, Query, _a, GrepQuery;
var init_grep = __esm({ "src/lib/tasks/grep.ts"() {
	"use strict";
	init_utils();
	init_task();
	disallowedOptions = ["-h"];
	Query = Symbol("grepQuery");
	GrepQuery = class {
		constructor() {
			this[_a] = [];
		}
		*[(_a = Query, Symbol.iterator)]() {
			for (const query of this[Query]) yield query;
		}
		and(...and) {
			and.length && this[Query].push("--and", "(", ...prefixedArray(and, "-e"), ")");
			return this;
		}
		param(...param) {
			this[Query].push(...prefixedArray(param, "-e"));
			return this;
		}
	};
} });
var reset_exports = {};
__export(reset_exports, {
	ResetMode: () => ResetMode,
	getResetMode: () => getResetMode,
	resetTask: () => resetTask
});
function resetTask(mode, customArgs) {
	const commands = ["reset"];
	if (isValidResetMode(mode)) commands.push(`--${mode}`);
	commands.push(...customArgs);
	return straightThroughStringTask(commands);
}
function getResetMode(mode) {
	if (isValidResetMode(mode)) return mode;
	switch (typeof mode) {
		case "string":
		case "undefined": return "soft";
	}
}
function isValidResetMode(mode) {
	return typeof mode === "string" && validResetModes.includes(mode);
}
var ResetMode, validResetModes;
var init_reset = __esm({ "src/lib/tasks/reset.ts"() {
	"use strict";
	init_utils();
	init_task();
	ResetMode = /* @__PURE__ */ ((ResetMode2) => {
		ResetMode2["MIXED"] = "mixed";
		ResetMode2["SOFT"] = "soft";
		ResetMode2["HARD"] = "hard";
		ResetMode2["MERGE"] = "merge";
		ResetMode2["KEEP"] = "keep";
		return ResetMode2;
	})(ResetMode || {});
	validResetModes = asStringArray(Object.values(ResetMode));
} });
function createLog() {
	return (0, import_src.default)("simple-git");
}
function prefixedLogger(to, prefix, forward) {
	if (!prefix || !String(prefix).replace(/\s*/, "")) return !forward ? to : (message, ...args) => {
		to(message, ...args);
		forward(message, ...args);
	};
	return (message, ...args) => {
		to(`%s ${message}`, prefix, ...args);
		if (forward) forward(message, ...args);
	};
}
function childLoggerName(name, childDebugger, { namespace: parentNamespace }) {
	if (typeof name === "string") return name;
	const childNamespace = childDebugger && childDebugger.namespace || "";
	if (childNamespace.startsWith(parentNamespace)) return childNamespace.substr(parentNamespace.length + 1);
	return childNamespace || parentNamespace;
}
function createLogger(label, verbose, initialStep, infoDebugger = createLog()) {
	const labelPrefix = label && `[${label}]` || "";
	const spawned = [];
	const debugDebugger = typeof verbose === "string" ? infoDebugger.extend(verbose) : verbose;
	const key = childLoggerName(filterType(verbose, filterString), debugDebugger, infoDebugger);
	return step(initialStep);
	function sibling(name, initial) {
		return append(spawned, createLogger(label, key.replace(/^[^:]+/, name), initial, infoDebugger));
	}
	function step(phase) {
		const stepPrefix = phase && `[${phase}]` || "";
		const debug2 = debugDebugger && prefixedLogger(debugDebugger, stepPrefix) || NOOP;
		const info = prefixedLogger(infoDebugger, `${labelPrefix} ${stepPrefix}`, debug2);
		return Object.assign(debugDebugger ? debug2 : info, {
			label,
			sibling,
			info,
			step
		});
	}
}
var init_git_logger = __esm({ "src/lib/git-logger.ts"() {
	"use strict";
	init_utils();
	import_src.default.formatters.L = (value) => String(filterHasLength(value) ? value.length : "-");
	import_src.default.formatters.B = (value) => {
		if (Buffer.isBuffer(value)) return value.toString("utf8");
		return objectToString(value);
	};
} });
var TasksPendingQueue;
var init_tasks_pending_queue = __esm({ "src/lib/runners/tasks-pending-queue.ts"() {
	"use strict";
	init_git_error();
	init_git_logger();
	TasksPendingQueue = class _TasksPendingQueue {
		constructor(logLabel = "GitExecutor") {
			this.logLabel = logLabel;
			this._queue = /* @__PURE__ */ new Map();
		}
		withProgress(task) {
			return this._queue.get(task);
		}
		createProgress(task) {
			const name = _TasksPendingQueue.getName(task.commands[0]);
			return {
				task,
				logger: createLogger(this.logLabel, name),
				name
			};
		}
		push(task) {
			const progress = this.createProgress(task);
			progress.logger("Adding task to the queue, commands = %o", task.commands);
			this._queue.set(task, progress);
			return progress;
		}
		fatal(err) {
			for (const [task, { logger }] of Array.from(this._queue.entries())) {
				if (task === err.task) {
					logger.info(`Failed %o`, err);
					logger(`Fatal exception, any as-yet un-started tasks run through this executor will not be attempted`);
				} else logger.info(`A fatal exception occurred in a previous task, the queue has been purged: %o`, err.message);
				this.complete(task);
			}
			if (this._queue.size !== 0) throw new Error(`Queue size should be zero after fatal: ${this._queue.size}`);
		}
		complete(task) {
			if (this.withProgress(task)) this._queue.delete(task);
		}
		attempt(task) {
			const progress = this.withProgress(task);
			if (!progress) throw new GitError(void 0, "TasksPendingQueue: attempt called for an unknown task");
			progress.logger("Starting task");
			return progress;
		}
		static getName(name = "empty") {
			return `task:${name}:${++_TasksPendingQueue.counter}`;
		}
		static {
			this.counter = 0;
		}
	};
} });
function pluginContext(task, commands) {
	return {
		method: first(task.commands) || "",
		commands
	};
}
function onErrorReceived(target, logger) {
	return (err) => {
		logger(`[ERROR] child process exception %o`, err);
		target.push(Buffer.from(String(err.stack), "ascii"));
	};
}
function onDataReceived(target, name, logger, output) {
	return (buffer) => {
		logger(`%s received %L bytes`, name, buffer);
		output(`%B`, buffer);
		target.push(buffer);
	};
}
var GitExecutorChain;
var init_git_executor_chain = __esm({ "src/lib/runners/git-executor-chain.ts"() {
	"use strict";
	init_git_error();
	init_task();
	init_utils();
	init_tasks_pending_queue();
	GitExecutorChain = class {
		constructor(_executor, _scheduler, _plugins) {
			this._executor = _executor;
			this._scheduler = _scheduler;
			this._plugins = _plugins;
			this._chain = Promise.resolve();
			this._queue = new TasksPendingQueue();
		}
		get cwd() {
			return this._cwd || this._executor.cwd;
		}
		set cwd(cwd) {
			this._cwd = cwd;
		}
		get env() {
			return this._executor.env;
		}
		get outputHandler() {
			return this._executor.outputHandler;
		}
		chain() {
			return this;
		}
		push(task) {
			this._queue.push(task);
			return this._chain = this._chain.then(() => this.attemptTask(task));
		}
		async attemptTask(task) {
			const onScheduleComplete = await this._scheduler.next();
			const onQueueComplete = () => this._queue.complete(task);
			try {
				const { logger } = this._queue.attempt(task);
				return await (isEmptyTask(task) ? this.attemptEmptyTask(task, logger) : this.attemptRemoteTask(task, logger));
			} catch (e) {
				throw this.onFatalException(task, e);
			} finally {
				onQueueComplete();
				onScheduleComplete();
			}
		}
		onFatalException(task, e) {
			const gitError = e instanceof GitError ? Object.assign(e, { task }) : new GitError(task, e && String(e));
			this._chain = Promise.resolve();
			this._queue.fatal(gitError);
			return gitError;
		}
		async attemptRemoteTask(task, logger) {
			const binary = this._plugins.exec("spawn.binary", "", pluginContext(task, task.commands));
			const args = this._plugins.exec("spawn.args", [...task.commands], {
				...pluginContext(task, task.commands),
				env: { ...this.env }
			});
			const raw = await this.gitResponse(task, binary, args, this.outputHandler, logger.step("SPAWN"));
			const outputStreams = await this.handleTaskData(task, args, raw, logger.step("HANDLE"));
			logger(`passing response to task's parser as a %s`, task.format);
			if (isBufferTask(task)) return callTaskParser(task.parser, outputStreams);
			return callTaskParser(task.parser, outputStreams.asStrings());
		}
		async attemptEmptyTask(task, logger) {
			logger(`empty task bypassing child process to call to task's parser`);
			return task.parser(this);
		}
		handleTaskData(task, args, result, logger) {
			const { exitCode, rejection, stdOut, stdErr } = result;
			return new Promise((done, fail) => {
				logger(`Preparing to handle process response exitCode=%d stdOut=`, exitCode);
				const { error } = this._plugins.exec("task.error", { error: rejection }, {
					...pluginContext(task, args),
					...result
				});
				if (error && task.onError) {
					logger.info(`exitCode=%s handling with custom error handler`);
					return task.onError(result, error, (newStdOut) => {
						logger.info(`custom error handler treated as success`);
						logger(`custom error returned a %s`, objectToString(newStdOut));
						done(new GitOutputStreams(Array.isArray(newStdOut) ? Buffer.concat(newStdOut) : newStdOut, Buffer.concat(stdErr)));
					}, fail);
				}
				if (error) {
					logger.info(`handling as error: exitCode=%s stdErr=%s rejection=%o`, exitCode, stdErr.length, rejection);
					return fail(error);
				}
				logger.info(`retrieving task output complete`);
				done(new GitOutputStreams(Buffer.concat(stdOut), Buffer.concat(stdErr)));
			});
		}
		async gitResponse(task, command, args, outputHandler, logger) {
			const outputLogger = logger.sibling("output");
			const spawnOptions = this._plugins.exec("spawn.options", {
				cwd: this.cwd,
				env: this.env,
				windowsHide: true
			}, pluginContext(task, task.commands));
			return new Promise((done) => {
				const stdOut = [];
				const stdErr = [];
				logger.info(`%s %o`, command, args);
				logger("%O", spawnOptions);
				let rejection = this._beforeSpawn(task, args);
				if (rejection) return done({
					stdOut,
					stdErr,
					exitCode: 9901,
					rejection
				});
				this._plugins.exec("spawn.before", void 0, {
					...pluginContext(task, args),
					kill(reason) {
						rejection = reason || rejection;
					}
				});
				const spawned = spawn(command, args, spawnOptions);
				spawned.stdout.on("data", onDataReceived(stdOut, "stdOut", logger, outputLogger.step("stdOut")));
				spawned.stderr.on("data", onDataReceived(stdErr, "stdErr", logger, outputLogger.step("stdErr")));
				spawned.on("error", onErrorReceived(stdErr, logger));
				if (outputHandler) {
					logger(`Passing child process stdOut/stdErr to custom outputHandler`);
					outputHandler(command, spawned.stdout, spawned.stderr, [...args]);
				}
				this._plugins.exec("spawn.after", void 0, {
					...pluginContext(task, args),
					spawned,
					close(exitCode, reason) {
						done({
							stdOut,
							stdErr,
							exitCode,
							rejection: rejection || reason
						});
					},
					kill(reason) {
						if (spawned.killed) return;
						rejection = reason;
						spawned.kill("SIGINT");
					}
				});
			});
		}
		_beforeSpawn(task, args) {
			let rejection;
			this._plugins.exec("spawn.before", void 0, {
				...pluginContext(task, args),
				kill(reason) {
					rejection = reason || rejection;
				}
			});
			return rejection;
		}
	};
} });
var git_executor_exports = {};
__export(git_executor_exports, { GitExecutor: () => GitExecutor });
var GitExecutor;
var init_git_executor = __esm({ "src/lib/runners/git-executor.ts"() {
	"use strict";
	init_git_executor_chain();
	GitExecutor = class {
		constructor(cwd, _scheduler, _plugins) {
			this.cwd = cwd;
			this._scheduler = _scheduler;
			this._plugins = _plugins;
			this._chain = new GitExecutorChain(this, this._scheduler, this._plugins);
		}
		chain() {
			return new GitExecutorChain(this, this._scheduler, this._plugins);
		}
		push(task) {
			return this._chain.push(task);
		}
	};
} });
function taskCallback(task, response, callback = NOOP) {
	const onSuccess = (data) => {
		callback(null, data);
	};
	const onError2 = (err) => {
		if (err?.task === task) callback(err instanceof GitResponseError ? addDeprecationNoticeToError(err) : err, void 0);
	};
	response.then(onSuccess, onError2);
}
function addDeprecationNoticeToError(err) {
	let log = (name) => {
		console.warn(`simple-git deprecation notice: accessing GitResponseError.${name} should be GitResponseError.git.${name}, this will no longer be available in version 3`);
		log = NOOP;
	};
	return Object.create(err, Object.getOwnPropertyNames(err.git).reduce(descriptorReducer, {}));
	function descriptorReducer(all, name) {
		if (name in err) return all;
		all[name] = {
			enumerable: false,
			configurable: false,
			get() {
				log(name);
				return err.git[name];
			}
		};
		return all;
	}
}
var init_task_callback = __esm({ "src/lib/task-callback.ts"() {
	"use strict";
	init_git_response_error();
	init_utils();
} });
function changeWorkingDirectoryTask(directory, root) {
	return adhocExecTask((instance) => {
		if (!folderExists(directory)) throw new Error(`Git.cwd: cannot change to non-directory "${directory}"`);
		return (root || instance).cwd = directory;
	});
}
var init_change_working_directory = __esm({ "src/lib/tasks/change-working-directory.ts"() {
	"use strict";
	init_utils();
	init_task();
} });
function checkoutTask(args) {
	const commands = ["checkout", ...args];
	if (commands[1] === "-b" && commands.includes("-B")) commands[1] = remove(commands, "-B");
	return straightThroughStringTask(commands);
}
function checkout_default() {
	return {
		checkout() {
			return this._runTask(checkoutTask(getTrailingOptions(arguments, 1)), trailingFunctionArgument(arguments));
		},
		checkoutBranch(branchName, startPoint) {
			return this._runTask(checkoutTask([
				"-b",
				branchName,
				startPoint,
				...getTrailingOptions(arguments)
			]), trailingFunctionArgument(arguments));
		},
		checkoutLocalBranch(branchName) {
			return this._runTask(checkoutTask([
				"-b",
				branchName,
				...getTrailingOptions(arguments)
			]), trailingFunctionArgument(arguments));
		}
	};
}
var init_checkout = __esm({ "src/lib/tasks/checkout.ts"() {
	"use strict";
	init_utils();
	init_task();
} });
function countObjectsResponse() {
	return {
		count: 0,
		garbage: 0,
		inPack: 0,
		packs: 0,
		prunePackable: 0,
		size: 0,
		sizeGarbage: 0,
		sizePack: 0
	};
}
function count_objects_default() {
	return { countObjects() {
		return this._runTask({
			commands: ["count-objects", "--verbose"],
			format: "utf-8",
			parser(stdOut) {
				return parseStringResponse(countObjectsResponse(), [parser2], stdOut);
			}
		});
	} };
}
var parser2;
var init_count_objects = __esm({ "src/lib/tasks/count-objects.ts"() {
	"use strict";
	init_utils();
	parser2 = new LineParser(/([a-z-]+): (\d+)$/, (result, [key, value]) => {
		const property = asCamelCase(key);
		if (Object.hasOwn(result, property)) result[property] = asNumber(value);
	});
} });
function parseCommitResult(stdOut) {
	return parseStringResponse({
		author: null,
		branch: "",
		commit: "",
		root: false,
		summary: {
			changes: 0,
			insertions: 0,
			deletions: 0
		}
	}, parsers, stdOut);
}
var parsers;
var init_parse_commit = __esm({ "src/lib/parsers/parse-commit.ts"() {
	"use strict";
	init_utils();
	parsers = [
		new LineParser(/^\[([^\s]+)( \([^)]+\))? ([^\]]+)/, (result, [branch, root, commit]) => {
			result.branch = branch;
			result.commit = commit;
			result.root = !!root;
		}),
		new LineParser(/\s*Author:\s(.+)/i, (result, [author]) => {
			const parts = author.split("<");
			const email = parts.pop();
			if (!email || !email.includes("@")) return;
			result.author = {
				email: email.substr(0, email.length - 1),
				name: parts.join("<").trim()
			};
		}),
		new LineParser(/(\d+)[^,]*(?:,\s*(\d+)[^,]*)(?:,\s*(\d+))/g, (result, [changes, insertions, deletions]) => {
			result.summary.changes = parseInt(changes, 10) || 0;
			result.summary.insertions = parseInt(insertions, 10) || 0;
			result.summary.deletions = parseInt(deletions, 10) || 0;
		}),
		new LineParser(/^(\d+)[^,]*(?:,\s*(\d+)[^(]+\(([+-]))?/, (result, [changes, lines, direction]) => {
			result.summary.changes = parseInt(changes, 10) || 0;
			const count = parseInt(lines, 10) || 0;
			if (direction === "-") result.summary.deletions = count;
			else if (direction === "+") result.summary.insertions = count;
		})
	];
} });
function commitTask(message, files, customArgs) {
	return {
		commands: [
			"-c",
			"core.abbrev=40",
			"commit",
			...prefixedArray(message, "-m"),
			...files,
			...customArgs
		],
		format: "utf-8",
		parser: parseCommitResult
	};
}
function commit_default() {
	return { commit(message, ...rest) {
		const next = trailingFunctionArgument(arguments);
		const task = rejectDeprecatedSignatures(message) || commitTask(asArray(message), asArray(filterType(rest[0], filterStringOrStringArray, [])), [...asStringArray(filterType(rest[1], filterArray, [])), ...getTrailingOptions(arguments, 0, true)]);
		return this._runTask(task, next);
	} };
	function rejectDeprecatedSignatures(message) {
		return !filterStringOrStringArray(message) && configurationErrorTask(`git.commit: requires the commit message to be supplied as a string/string[]`);
	}
}
var init_commit = __esm({ "src/lib/tasks/commit.ts"() {
	"use strict";
	init_parse_commit();
	init_utils();
	init_task();
} });
function first_commit_default() {
	return { firstCommit() {
		return this._runTask(straightThroughStringTask([
			"rev-list",
			"--max-parents=0",
			"HEAD"
		], true), trailingFunctionArgument(arguments));
	} };
}
var init_first_commit = __esm({ "src/lib/tasks/first-commit.ts"() {
	"use strict";
	init_utils();
	init_task();
} });
function hashObjectTask(filePath, write) {
	const commands = ["hash-object", filePath];
	if (write) commands.push("-w");
	return straightThroughStringTask(commands, true);
}
var init_hash_object = __esm({ "src/lib/tasks/hash-object.ts"() {
	"use strict";
	init_task();
} });
function parseInit(bare, path, text) {
	const response = String(text).trim();
	let result;
	if (result = initResponseRegex.exec(response)) return new InitSummary(bare, path, false, result[1]);
	if (result = reInitResponseRegex.exec(response)) return new InitSummary(bare, path, true, result[1]);
	let gitDir = "";
	const tokens = response.split(" ");
	while (tokens.length) if (tokens.shift() === "in") {
		gitDir = tokens.join(" ");
		break;
	}
	return new InitSummary(bare, path, /^re/i.test(response), gitDir);
}
var InitSummary, initResponseRegex, reInitResponseRegex;
var init_InitSummary = __esm({ "src/lib/responses/InitSummary.ts"() {
	"use strict";
	InitSummary = class {
		constructor(bare, path, existing, gitDir) {
			this.bare = bare;
			this.path = path;
			this.existing = existing;
			this.gitDir = gitDir;
		}
	};
	initResponseRegex = /^Init.+ repository in (.+)$/;
	reInitResponseRegex = /^Rein.+ in (.+)$/;
} });
function hasBareCommand(command) {
	return command.includes(bareCommand);
}
function initTask(bare = false, path, customArgs) {
	const commands = ["init", ...customArgs];
	if (bare && !hasBareCommand(commands)) commands.splice(1, 0, bareCommand);
	return {
		commands,
		format: "utf-8",
		parser(text) {
			return parseInit(commands.includes("--bare"), path, text);
		}
	};
}
var bareCommand;
var init_init = __esm({ "src/lib/tasks/init.ts"() {
	"use strict";
	init_InitSummary();
	bareCommand = "--bare";
} });
function logFormatFromCommand(customArgs) {
	for (let i = 0; i < customArgs.length; i++) {
		const format = logFormatRegex.exec(customArgs[i]);
		if (format) return `--${format[1]}`;
	}
	return "";
}
function isLogFormat(customArg) {
	return logFormatRegex.test(customArg);
}
var logFormatRegex;
var init_log_format = __esm({ "src/lib/args/log-format.ts"() {
	"use strict";
	logFormatRegex = /^--(stat|numstat|name-only|name-status)(=|$)/;
} });
var DiffSummary;
var init_DiffSummary = __esm({ "src/lib/responses/DiffSummary.ts"() {
	"use strict";
	DiffSummary = class {
		constructor() {
			this.changed = 0;
			this.deletions = 0;
			this.insertions = 0;
			this.files = [];
		}
	};
} });
function getDiffParser(format = "") {
	const parser4 = diffSummaryParsers[format];
	return (stdOut) => parseStringResponse(new DiffSummary(), parser4, stdOut, false);
}
var statParser, numStatParser, nameOnlyParser, nameStatusParser, diffSummaryParsers;
var init_parse_diff_summary = __esm({ "src/lib/parsers/parse-diff-summary.ts"() {
	"use strict";
	init_log_format();
	init_DiffSummary();
	init_diff_name_status();
	init_utils();
	statParser = [
		new LineParser(/^(.+)\s+\|\s+(\d+)(\s+[+\-]+)?$/, (result, [file, changes, alterations = ""]) => {
			result.files.push({
				file: file.trim(),
				changes: asNumber(changes),
				insertions: alterations.replace(/[^+]/g, "").length,
				deletions: alterations.replace(/[^-]/g, "").length,
				binary: false
			});
		}),
		new LineParser(/^(.+) \|\s+Bin ([0-9.]+) -> ([0-9.]+) ([a-z]+)/, (result, [file, before, after]) => {
			result.files.push({
				file: file.trim(),
				before: asNumber(before),
				after: asNumber(after),
				binary: true
			});
		}),
		new LineParser(/(\d+) files? changed\s*((?:, \d+ [^,]+){0,2})/, (result, [changed, summary]) => {
			const inserted = /(\d+) i/.exec(summary);
			const deleted = /(\d+) d/.exec(summary);
			result.changed = asNumber(changed);
			result.insertions = asNumber(inserted?.[1]);
			result.deletions = asNumber(deleted?.[1]);
		})
	];
	numStatParser = [new LineParser(/(\d+)\t(\d+)\t(.+)$/, (result, [changesInsert, changesDelete, file]) => {
		const insertions = asNumber(changesInsert);
		const deletions = asNumber(changesDelete);
		result.changed++;
		result.insertions += insertions;
		result.deletions += deletions;
		result.files.push({
			file,
			changes: insertions + deletions,
			insertions,
			deletions,
			binary: false
		});
	}), new LineParser(/-\t-\t(.+)$/, (result, [file]) => {
		result.changed++;
		result.files.push({
			file,
			after: 0,
			before: 0,
			binary: true
		});
	})];
	nameOnlyParser = [new LineParser(/(.+)$/, (result, [file]) => {
		result.changed++;
		result.files.push({
			file,
			changes: 0,
			insertions: 0,
			deletions: 0,
			binary: false
		});
	})];
	nameStatusParser = [new LineParser(/([ACDMRTUXB])([0-9]{0,3})\t(.[^\t]*)(\t(.[^\t]*))?$/, (result, [status, similarity, from, _to, to]) => {
		result.changed++;
		result.files.push({
			file: to ?? from,
			changes: 0,
			insertions: 0,
			deletions: 0,
			binary: false,
			status: orVoid(isDiffNameStatus(status) && status),
			from: orVoid(!!to && from !== to && from),
			similarity: asNumber(similarity)
		});
	})];
	diffSummaryParsers = {
		[""]: statParser,
		["--stat"]: statParser,
		["--numstat"]: numStatParser,
		["--name-status"]: nameStatusParser,
		["--name-only"]: nameOnlyParser
	};
} });
function lineBuilder(tokens, fields) {
	return fields.reduce((line, field, index) => {
		line[field] = tokens[index] || "";
		return line;
	}, /* @__PURE__ */ Object.create({ diff: null }));
}
function createListLogSummaryParser(splitter = SPLITTER, fields = defaultFieldNames, logFormat = "") {
	const parseDiffResult = getDiffParser(logFormat);
	return function(stdOut) {
		const all = toLinesWithContent(stdOut.trim(), false, START_BOUNDARY).map(function(item) {
			const lineDetail = item.split(COMMIT_BOUNDARY);
			const listLogLine = lineBuilder(lineDetail[0].split(splitter), fields);
			if (lineDetail.length > 1 && !!lineDetail[1].trim()) listLogLine.diff = parseDiffResult(lineDetail[1]);
			return listLogLine;
		});
		return {
			all,
			latest: all.length && all[0] || null,
			total: all.length
		};
	};
}
var START_BOUNDARY, COMMIT_BOUNDARY, SPLITTER, defaultFieldNames;
var init_parse_list_log_summary = __esm({ "src/lib/parsers/parse-list-log-summary.ts"() {
	"use strict";
	init_utils();
	init_parse_diff_summary();
	init_log_format();
	START_BOUNDARY = "òòòòòò ";
	COMMIT_BOUNDARY = " òò";
	SPLITTER = " ò ";
	defaultFieldNames = [
		"hash",
		"date",
		"message",
		"refs",
		"author_name",
		"author_email"
	];
} });
var diff_exports = {};
__export(diff_exports, {
	diffSummaryTask: () => diffSummaryTask,
	validateLogFormatConfig: () => validateLogFormatConfig
});
function diffSummaryTask(customArgs) {
	let logFormat = logFormatFromCommand(customArgs);
	const commands = ["diff"];
	if (logFormat === "") {
		logFormat = "--stat";
		commands.push("--stat=4096");
	}
	commands.push(...customArgs);
	return validateLogFormatConfig(commands) || {
		commands,
		format: "utf-8",
		parser: getDiffParser(logFormat)
	};
}
function validateLogFormatConfig(customArgs) {
	const flags = customArgs.filter(isLogFormat);
	if (flags.length > 1) return configurationErrorTask(`Summary flags are mutually exclusive - pick one of ${flags.join(",")}`);
	if (flags.length && customArgs.includes("-z")) return configurationErrorTask(`Summary flag ${flags} parsing is not compatible with null termination option '-z'`);
}
var init_diff = __esm({ "src/lib/tasks/diff.ts"() {
	"use strict";
	init_log_format();
	init_parse_diff_summary();
	init_task();
} });
function prettyFormat(format, splitter) {
	const fields = [];
	const formatStr = [];
	Object.keys(format).forEach((field) => {
		fields.push(field);
		formatStr.push(String(format[field]));
	});
	return [fields, formatStr.join(splitter)];
}
function userOptions(input) {
	return Object.keys(input).reduce((out, key) => {
		if (!(key in excludeOptions)) out[key] = input[key];
		return out;
	}, {});
}
function parseLogOptions(opt = {}, customArgs = []) {
	const splitter = filterType(opt.splitter, filterString, SPLITTER);
	const [fields, formatStr] = prettyFormat(filterPlainObject(opt.format) ? opt.format : {
		hash: "%H",
		date: opt.strictDate === false ? "%ai" : "%aI",
		message: "%s",
		refs: "%D",
		body: opt.multiLine ? "%B" : "%b",
		author_name: opt.mailMap !== false ? "%aN" : "%an",
		author_email: opt.mailMap !== false ? "%aE" : "%ae"
	}, splitter);
	const suffix = [];
	const command = [`--pretty=format:${START_BOUNDARY}${formatStr}${COMMIT_BOUNDARY}`, ...customArgs];
	const maxCount = opt.n || opt["max-count"] || opt.maxCount;
	if (maxCount) command.push(`--max-count=${maxCount}`);
	if (opt.from || opt.to) {
		const rangeOperator = opt.symmetric !== false ? "..." : "..";
		suffix.push(`${opt.from || ""}${rangeOperator}${opt.to || ""}`);
	}
	if (filterString(opt.file)) command.push("--follow", c$1(opt.file));
	appendTaskOptions(userOptions(opt), command);
	return {
		fields,
		splitter,
		commands: [...command, ...suffix]
	};
}
function logTask(splitter, fields, customArgs) {
	const parser4 = createListLogSummaryParser(splitter, fields, logFormatFromCommand(customArgs));
	return {
		commands: ["log", ...customArgs],
		format: "utf-8",
		parser: parser4
	};
}
function log_default() {
	return { log(...rest) {
		const next = trailingFunctionArgument(arguments);
		const options = parseLogOptions(trailingOptionsArgument(arguments), asStringArray(filterType(arguments[0], filterArray, [])));
		const task = rejectDeprecatedSignatures(...rest) || validateLogFormatConfig(options.commands) || createLogTask(options);
		return this._runTask(task, next);
	} };
	function createLogTask(options) {
		return logTask(options.splitter, options.fields, options.commands);
	}
	function rejectDeprecatedSignatures(from, to) {
		return filterString(from) && filterString(to) && configurationErrorTask(`git.log(string, string) should be replaced with git.log({ from: string, to: string })`);
	}
}
var excludeOptions;
var init_log = __esm({ "src/lib/tasks/log.ts"() {
	"use strict";
	init_log_format();
	init_parse_list_log_summary();
	init_utils();
	init_task();
	init_diff();
	excludeOptions = /* @__PURE__ */ ((excludeOptions2) => {
		excludeOptions2[excludeOptions2["--pretty"] = 0] = "--pretty";
		excludeOptions2[excludeOptions2["max-count"] = 1] = "max-count";
		excludeOptions2[excludeOptions2["maxCount"] = 2] = "maxCount";
		excludeOptions2[excludeOptions2["n"] = 3] = "n";
		excludeOptions2[excludeOptions2["file"] = 4] = "file";
		excludeOptions2[excludeOptions2["format"] = 5] = "format";
		excludeOptions2[excludeOptions2["from"] = 6] = "from";
		excludeOptions2[excludeOptions2["to"] = 7] = "to";
		excludeOptions2[excludeOptions2["splitter"] = 8] = "splitter";
		excludeOptions2[excludeOptions2["symmetric"] = 9] = "symmetric";
		excludeOptions2[excludeOptions2["mailMap"] = 10] = "mailMap";
		excludeOptions2[excludeOptions2["multiLine"] = 11] = "multiLine";
		excludeOptions2[excludeOptions2["strictDate"] = 12] = "strictDate";
		return excludeOptions2;
	})(excludeOptions || {});
} });
var MergeSummaryConflict, MergeSummaryDetail;
var init_MergeSummary = __esm({ "src/lib/responses/MergeSummary.ts"() {
	"use strict";
	MergeSummaryConflict = class {
		constructor(reason, file = null, meta) {
			this.reason = reason;
			this.file = file;
			this.meta = meta;
		}
		toString() {
			return `${this.file}:${this.reason}`;
		}
	};
	MergeSummaryDetail = class {
		constructor() {
			this.conflicts = [];
			this.merges = [];
			this.result = "success";
		}
		get failed() {
			return this.conflicts.length > 0;
		}
		get reason() {
			return this.result;
		}
		toString() {
			if (this.conflicts.length) return `CONFLICTS: ${this.conflicts.join(", ")}`;
			return "OK";
		}
	};
} });
var PullSummary, PullFailedSummary;
var init_PullSummary = __esm({ "src/lib/responses/PullSummary.ts"() {
	"use strict";
	PullSummary = class {
		constructor() {
			this.remoteMessages = { all: [] };
			this.created = [];
			this.deleted = [];
			this.files = [];
			this.deletions = {};
			this.insertions = {};
			this.summary = {
				changes: 0,
				deletions: 0,
				insertions: 0
			};
		}
	};
	PullFailedSummary = class {
		constructor() {
			this.remote = "";
			this.hash = {
				local: "",
				remote: ""
			};
			this.branch = {
				local: "",
				remote: ""
			};
			this.message = "";
		}
		toString() {
			return this.message;
		}
	};
} });
function objectEnumerationResult(remoteMessages) {
	return remoteMessages.objects = remoteMessages.objects || {
		compressing: 0,
		counting: 0,
		enumerating: 0,
		packReused: 0,
		reused: {
			count: 0,
			delta: 0
		},
		total: {
			count: 0,
			delta: 0
		}
	};
}
function asObjectCount(source) {
	const count = /^\s*(\d+)/.exec(source);
	const delta = /delta (\d+)/i.exec(source);
	return {
		count: asNumber(count && count[1] || "0"),
		delta: asNumber(delta && delta[1] || "0")
	};
}
var remoteMessagesObjectParsers;
var init_parse_remote_objects = __esm({ "src/lib/parsers/parse-remote-objects.ts"() {
	"use strict";
	init_utils();
	remoteMessagesObjectParsers = [
		new RemoteLineParser(/^remote:\s*(enumerating|counting|compressing) objects: (\d+),/i, (result, [action, count]) => {
			const key = action.toLowerCase();
			const enumeration = objectEnumerationResult(result.remoteMessages);
			Object.assign(enumeration, { [key]: asNumber(count) });
		}),
		new RemoteLineParser(/^remote:\s*(enumerating|counting|compressing) objects: \d+% \(\d+\/(\d+)\),/i, (result, [action, count]) => {
			const key = action.toLowerCase();
			const enumeration = objectEnumerationResult(result.remoteMessages);
			Object.assign(enumeration, { [key]: asNumber(count) });
		}),
		new RemoteLineParser(/total ([^,]+), reused ([^,]+), pack-reused (\d+)/i, (result, [total, reused, packReused]) => {
			const objects = objectEnumerationResult(result.remoteMessages);
			objects.total = asObjectCount(total);
			objects.reused = asObjectCount(reused);
			objects.packReused = asNumber(packReused);
		})
	];
} });
function parseRemoteMessages(_stdOut, stdErr) {
	return parseStringResponse({ remoteMessages: new RemoteMessageSummary() }, parsers2, stdErr);
}
var parsers2, RemoteMessageSummary;
var init_parse_remote_messages = __esm({ "src/lib/parsers/parse-remote-messages.ts"() {
	"use strict";
	init_utils();
	init_parse_remote_objects();
	parsers2 = [
		new RemoteLineParser(/^remote:\s*(.+)$/, (result, [text]) => {
			result.remoteMessages.all.push(text.trim());
			return false;
		}),
		...remoteMessagesObjectParsers,
		new RemoteLineParser([/create a (?:pull|merge) request/i, /\s(https?:\/\/\S+)$/], (result, [pullRequestUrl]) => {
			result.remoteMessages.pullRequestUrl = pullRequestUrl;
		}),
		new RemoteLineParser([/found (\d+) vulnerabilities.+\(([^)]+)\)/i, /\s(https?:\/\/\S+)$/], (result, [count, summary, url]) => {
			result.remoteMessages.vulnerabilities = {
				count: asNumber(count),
				summary,
				url
			};
		})
	];
	RemoteMessageSummary = class {
		constructor() {
			this.all = [];
		}
	};
} });
function parsePullErrorResult(stdOut, stdErr) {
	const pullError = parseStringResponse(new PullFailedSummary(), errorParsers, [stdOut, stdErr]);
	return pullError.message && pullError;
}
var FILE_UPDATE_REGEX, SUMMARY_REGEX, ACTION_REGEX, parsers3, errorParsers, parsePullDetail, parsePullResult;
var init_parse_pull = __esm({ "src/lib/parsers/parse-pull.ts"() {
	"use strict";
	init_PullSummary();
	init_utils();
	init_parse_remote_messages();
	FILE_UPDATE_REGEX = /^\s*(.+?)\s+\|\s+\d+\s*(\+*)(-*)/;
	SUMMARY_REGEX = /(\d+)\D+((\d+)\D+\(\+\))?(\D+(\d+)\D+\(-\))?/;
	ACTION_REGEX = /^(create|delete) mode \d+ (.+)/;
	parsers3 = [
		new LineParser(FILE_UPDATE_REGEX, (result, [file, insertions, deletions]) => {
			result.files.push(file);
			if (insertions) result.insertions[file] = insertions.length;
			if (deletions) result.deletions[file] = deletions.length;
		}),
		new LineParser(SUMMARY_REGEX, (result, [changes, , insertions, , deletions]) => {
			if (insertions !== void 0 || deletions !== void 0) {
				result.summary.changes = +changes || 0;
				result.summary.insertions = +insertions || 0;
				result.summary.deletions = +deletions || 0;
				return true;
			}
			return false;
		}),
		new LineParser(ACTION_REGEX, (result, [action, file]) => {
			append(result.files, file);
			append(action === "create" ? result.created : result.deleted, file);
		})
	];
	errorParsers = [
		new LineParser(/^from\s(.+)$/i, (result, [remote]) => void (result.remote = remote)),
		new LineParser(/^fatal:\s(.+)$/, (result, [message]) => void (result.message = message)),
		new LineParser(/([a-z0-9]+)\.\.([a-z0-9]+)\s+(\S+)\s+->\s+(\S+)$/, (result, [hashLocal, hashRemote, branchLocal, branchRemote]) => {
			result.branch.local = branchLocal;
			result.hash.local = hashLocal;
			result.branch.remote = branchRemote;
			result.hash.remote = hashRemote;
		})
	];
	parsePullDetail = (stdOut, stdErr) => {
		return parseStringResponse(new PullSummary(), parsers3, [stdOut, stdErr]);
	};
	parsePullResult = (stdOut, stdErr) => {
		return Object.assign(new PullSummary(), parsePullDetail(stdOut, stdErr), parseRemoteMessages(stdOut, stdErr));
	};
} });
var parsers4, parseMergeResult, parseMergeDetail;
var init_parse_merge = __esm({ "src/lib/parsers/parse-merge.ts"() {
	"use strict";
	init_MergeSummary();
	init_utils();
	init_parse_pull();
	parsers4 = [
		new LineParser(/^Auto-merging\s+(.+)$/, (summary, [autoMerge]) => {
			summary.merges.push(autoMerge);
		}),
		new LineParser(/^CONFLICT\s+\((.+)\): Merge conflict in (.+)$/, (summary, [reason, file]) => {
			summary.conflicts.push(new MergeSummaryConflict(reason, file));
		}),
		new LineParser(/^CONFLICT\s+\((.+\/delete)\): (.+) deleted in (.+) and/, (summary, [reason, file, deleteRef]) => {
			summary.conflicts.push(new MergeSummaryConflict(reason, file, { deleteRef }));
		}),
		new LineParser(/^CONFLICT\s+\((.+)\):/, (summary, [reason]) => {
			summary.conflicts.push(new MergeSummaryConflict(reason, null));
		}),
		new LineParser(/^Automatic merge failed;\s+(.+)$/, (summary, [result]) => {
			summary.result = result;
		})
	];
	parseMergeResult = (stdOut, stdErr) => {
		return Object.assign(parseMergeDetail(stdOut, stdErr), parsePullResult(stdOut, stdErr));
	};
	parseMergeDetail = (stdOut) => {
		return parseStringResponse(new MergeSummaryDetail(), parsers4, stdOut);
	};
} });
function mergeTask(customArgs) {
	if (!customArgs.length) return configurationErrorTask("Git.merge requires at least one option");
	return {
		commands: ["merge", ...customArgs],
		format: "utf-8",
		parser(stdOut, stdErr) {
			const merge = parseMergeResult(stdOut, stdErr);
			if (merge.failed) throw new GitResponseError(merge);
			return merge;
		}
	};
}
var init_merge = __esm({ "src/lib/tasks/merge.ts"() {
	"use strict";
	init_git_response_error();
	init_parse_merge();
	init_task();
} });
function pushResultPushedItem(local, remote, status) {
	const deleted = status.includes("deleted");
	const tag = status.includes("tag") || /^refs\/tags/.test(local);
	const alreadyUpdated = !status.includes("new");
	return {
		deleted,
		tag,
		branch: !tag,
		new: !alreadyUpdated,
		alreadyUpdated,
		local,
		remote
	};
}
var parsers5, parsePushResult, parsePushDetail;
var init_parse_push = __esm({ "src/lib/parsers/parse-push.ts"() {
	"use strict";
	init_utils();
	init_parse_remote_messages();
	parsers5 = [
		new LineParser(/^Pushing to (.+)$/, (result, [repo]) => {
			result.repo = repo;
		}),
		new LineParser(/^updating local tracking ref '(.+)'/, (result, [local]) => {
			result.ref = {
				...result.ref || {},
				local
			};
		}),
		new LineParser(/^[=*-]\s+([^:]+):(\S+)\s+\[(.+)]$/, (result, [local, remote, type]) => {
			result.pushed.push(pushResultPushedItem(local, remote, type));
		}),
		new LineParser(/^Branch '([^']+)' set up to track remote branch '([^']+)' from '([^']+)'/, (result, [local, remote, remoteName]) => {
			result.branch = {
				...result.branch || {},
				local,
				remote,
				remoteName
			};
		}),
		new LineParser(/^([^:]+):(\S+)\s+([a-z0-9]+)\.\.([a-z0-9]+)$/, (result, [local, remote, from, to]) => {
			result.update = {
				head: {
					local,
					remote
				},
				hash: {
					from,
					to
				}
			};
		})
	];
	parsePushResult = (stdOut, stdErr) => {
		const pushDetail = parsePushDetail(stdOut, stdErr);
		const responseDetail = parseRemoteMessages(stdOut, stdErr);
		return {
			...pushDetail,
			...responseDetail
		};
	};
	parsePushDetail = (stdOut, stdErr) => {
		return parseStringResponse({ pushed: [] }, parsers5, [stdOut, stdErr]);
	};
} });
var push_exports = {};
__export(push_exports, {
	pushTagsTask: () => pushTagsTask,
	pushTask: () => pushTask
});
function pushTagsTask(ref = {}, customArgs) {
	append(customArgs, "--tags");
	return pushTask(ref, customArgs);
}
function pushTask(ref = {}, customArgs) {
	const commands = ["push", ...customArgs];
	if (ref.branch) commands.splice(1, 0, ref.branch);
	if (ref.remote) commands.splice(1, 0, ref.remote);
	remove(commands, "-v");
	append(commands, "--verbose");
	append(commands, "--porcelain");
	return {
		commands,
		format: "utf-8",
		parser: parsePushResult
	};
}
var init_push = __esm({ "src/lib/tasks/push.ts"() {
	"use strict";
	init_parse_push();
	init_utils();
} });
function show_default() {
	return {
		showBuffer() {
			const commands = ["show", ...getTrailingOptions(arguments, 1)];
			if (!commands.includes("--binary")) commands.splice(1, 0, "--binary");
			return this._runTask(straightThroughBufferTask(commands), trailingFunctionArgument(arguments));
		},
		show() {
			const commands = ["show", ...getTrailingOptions(arguments, 1)];
			return this._runTask(straightThroughStringTask(commands), trailingFunctionArgument(arguments));
		}
	};
}
var init_show = __esm({ "src/lib/tasks/show.ts"() {
	"use strict";
	init_utils();
	init_task();
} });
var fromPathRegex, FileStatusSummary;
var init_FileStatusSummary = __esm({ "src/lib/responses/FileStatusSummary.ts"() {
	"use strict";
	fromPathRegex = /^(.+)\0(.+)$/;
	FileStatusSummary = class {
		constructor(path, index, working_dir) {
			this.path = path;
			this.index = index;
			this.working_dir = working_dir;
			if (index === "R" || working_dir === "R") {
				const detail = fromPathRegex.exec(path) || [
					null,
					path,
					path
				];
				this.from = detail[2] || "";
				this.path = detail[1] || "";
			}
		}
	};
} });
function renamedFile(line) {
	const [to, from] = line.split(NULL);
	return {
		from: from || to,
		to
	};
}
function parser3(indexX, indexY, handler) {
	return [`${indexX}${indexY}`, handler];
}
function conflicts(indexX, ...indexY) {
	return indexY.map((y) => parser3(indexX, y, (result, file) => result.conflicted.push(file)));
}
function splitLine(result, lineStr) {
	const trimmed2 = lineStr.trim();
	switch (" ") {
		case trimmed2.charAt(2): return data(trimmed2.charAt(0), trimmed2.charAt(1), trimmed2.slice(3));
		case trimmed2.charAt(1): return data(" ", trimmed2.charAt(0), trimmed2.slice(2));
		default: return;
	}
	function data(index, workingDir, path) {
		const raw = `${index}${workingDir}`;
		const handler = parsers6.get(raw);
		if (handler) handler(result, path);
		if (raw !== "##" && raw !== "!!") result.files.push(new FileStatusSummary(path, index, workingDir));
	}
}
var StatusSummary, parsers6, parseStatusSummary;
var init_StatusSummary = __esm({ "src/lib/responses/StatusSummary.ts"() {
	"use strict";
	init_utils();
	init_FileStatusSummary();
	StatusSummary = class {
		constructor() {
			this.not_added = [];
			this.conflicted = [];
			this.created = [];
			this.deleted = [];
			this.ignored = void 0;
			this.modified = [];
			this.renamed = [];
			this.files = [];
			this.staged = [];
			this.ahead = 0;
			this.behind = 0;
			this.current = null;
			this.tracking = null;
			this.detached = false;
			this.isClean = () => {
				return !this.files.length;
			};
		}
	};
	parsers6 = new Map([
		parser3(" ", "A", (result, file) => result.created.push(file)),
		parser3(" ", "D", (result, file) => result.deleted.push(file)),
		parser3(" ", "M", (result, file) => result.modified.push(file)),
		parser3("A", " ", (result, file) => {
			result.created.push(file);
			result.staged.push(file);
		}),
		parser3("A", "M", (result, file) => {
			result.created.push(file);
			result.staged.push(file);
			result.modified.push(file);
		}),
		parser3("D", " ", (result, file) => {
			result.deleted.push(file);
			result.staged.push(file);
		}),
		parser3("M", " ", (result, file) => {
			result.modified.push(file);
			result.staged.push(file);
		}),
		parser3("M", "M", (result, file) => {
			result.modified.push(file);
			result.staged.push(file);
		}),
		parser3("R", " ", (result, file) => {
			result.renamed.push(renamedFile(file));
		}),
		parser3("R", "M", (result, file) => {
			const renamed = renamedFile(file);
			result.renamed.push(renamed);
			result.modified.push(renamed.to);
		}),
		parser3("!", "!", (_result, _file) => {
			(_result.ignored = _result.ignored || []).push(_file);
		}),
		parser3("?", "?", (result, file) => result.not_added.push(file)),
		...conflicts("A", "A", "U"),
		...conflicts("D", "D", "U"),
		...conflicts("U", "A", "D", "U"),
		["##", (result, line) => {
			const aheadReg = /ahead (\d+)/;
			const behindReg = /behind (\d+)/;
			const currentReg = /^(.+?(?=(?:\.{3}|\s|$)))/;
			const trackingReg = /\.{3}(\S*)/;
			const onEmptyBranchReg = /\son\s(\S+?)(?=\.{3}|$)/;
			let regexResult = aheadReg.exec(line);
			result.ahead = regexResult && +regexResult[1] || 0;
			regexResult = behindReg.exec(line);
			result.behind = regexResult && +regexResult[1] || 0;
			regexResult = currentReg.exec(line);
			result.current = filterType(regexResult?.[1], filterString, null);
			regexResult = trackingReg.exec(line);
			result.tracking = filterType(regexResult?.[1], filterString, null);
			regexResult = onEmptyBranchReg.exec(line);
			if (regexResult) result.current = filterType(regexResult?.[1], filterString, result.current);
			result.detached = /\(no branch\)/.test(line);
		}]
	]);
	parseStatusSummary = function(text) {
		const lines = text.split(NULL);
		const status = new StatusSummary();
		for (let i = 0, l = lines.length; i < l;) {
			let line = lines[i++].trim();
			if (!line) continue;
			if (line.charAt(0) === "R") line += NULL + (lines[i++] || "");
			splitLine(status, line);
		}
		return status;
	};
} });
function statusTask(customArgs) {
	return {
		format: "utf-8",
		commands: [
			"status",
			"--porcelain",
			"-b",
			"-u",
			"--null",
			...customArgs.filter((arg) => !ignoredOptions.includes(arg))
		],
		parser(text) {
			return parseStatusSummary(text);
		}
	};
}
var ignoredOptions;
var init_status = __esm({ "src/lib/tasks/status.ts"() {
	"use strict";
	init_StatusSummary();
	ignoredOptions = ["--null", "-z"];
} });
function versionResponse(major = 0, minor = 0, patch = 0, agent = "", installed = true) {
	return Object.defineProperty({
		major,
		minor,
		patch,
		agent,
		installed
	}, "toString", {
		value() {
			return `${this.major}.${this.minor}.${this.patch}`;
		},
		configurable: false,
		enumerable: false
	});
}
function notInstalledResponse() {
	return versionResponse(0, 0, 0, "", false);
}
function version_default() {
	return { version() {
		return this._runTask({
			commands: ["--version"],
			format: "utf-8",
			parser: versionParser,
			onError(result, error, done, fail) {
				if (result.exitCode === -2) return done(Buffer.from(NOT_INSTALLED));
				fail(error);
			}
		});
	} };
}
function versionParser(stdOut) {
	if (stdOut === NOT_INSTALLED) return notInstalledResponse();
	return parseStringResponse(versionResponse(0, 0, 0, stdOut), parsers7, stdOut);
}
var NOT_INSTALLED, parsers7;
var init_version = __esm({ "src/lib/tasks/version.ts"() {
	"use strict";
	init_utils();
	NOT_INSTALLED = "installed=false";
	parsers7 = [new LineParser(/version (\d+)\.(\d+)\.(\d+)(?:\s*\((.+)\))?/, (result, [major, minor, patch, agent = ""]) => {
		Object.assign(result, versionResponse(asNumber(major), asNumber(minor), asNumber(patch), agent));
	}), new LineParser(/version (\d+)\.(\d+)\.(\D+)(.+)?$/, (result, [major, minor, patch, agent = ""]) => {
		Object.assign(result, versionResponse(asNumber(major), asNumber(minor), patch, agent));
	})];
} });
function createCloneTask(api, task, repoPath, ...args) {
	if (!filterString(repoPath)) return configurationErrorTask(`git.${api}() requires a string 'repoPath'`);
	return task(repoPath, filterType(args[0], filterString), getTrailingOptions(arguments));
}
function clone_default() {
	return {
		clone(repo, ...rest) {
			return this._runTask(createCloneTask("clone", cloneTask, filterType(repo, filterString), ...rest), trailingFunctionArgument(arguments));
		},
		mirror(repo, ...rest) {
			return this._runTask(createCloneTask("mirror", cloneMirrorTask, filterType(repo, filterString), ...rest), trailingFunctionArgument(arguments));
		}
	};
}
var cloneTask, cloneMirrorTask;
var init_clone = __esm({ "src/lib/tasks/clone.ts"() {
	"use strict";
	init_task();
	init_utils();
	cloneTask = (repo, directory, customArgs) => {
		const commands = ["clone", ...customArgs];
		filterString(repo) && commands.push(c$1(repo));
		filterString(directory) && commands.push(c$1(directory));
		return straightThroughStringTask(commands);
	};
	cloneMirrorTask = (repo, directory, customArgs) => {
		append(customArgs, "--mirror");
		return cloneTask(repo, directory, customArgs);
	};
} });
var simple_git_api_exports = {};
__export(simple_git_api_exports, { SimpleGitApi: () => SimpleGitApi });
var SimpleGitApi;
var init_simple_git_api = __esm({ "src/lib/simple-git-api.ts"() {
	"use strict";
	init_task_callback();
	init_change_working_directory();
	init_checkout();
	init_count_objects();
	init_commit();
	init_config();
	init_first_commit();
	init_grep();
	init_hash_object();
	init_init();
	init_log();
	init_merge();
	init_push();
	init_show();
	init_status();
	init_task();
	init_version();
	init_utils();
	init_clone();
	SimpleGitApi = class {
		constructor(_executor) {
			this._executor = _executor;
		}
		_runTask(task, then) {
			const chain = this._executor.chain();
			const promise = chain.push(task);
			if (then) taskCallback(task, promise, then);
			return Object.create(this, {
				then: { value: promise.then.bind(promise) },
				catch: { value: promise.catch.bind(promise) },
				_executor: { value: chain }
			});
		}
		add(files) {
			return this._runTask(straightThroughStringTask(["add", ...asArray(files)]), trailingFunctionArgument(arguments));
		}
		cwd(directory) {
			const next = trailingFunctionArgument(arguments);
			if (typeof directory === "string") return this._runTask(changeWorkingDirectoryTask(directory, this._executor), next);
			if (typeof directory?.path === "string") return this._runTask(changeWorkingDirectoryTask(directory.path, directory.root && this._executor || void 0), next);
			return this._runTask(configurationErrorTask("Git.cwd: workingDirectory must be supplied as a string"), next);
		}
		hashObject(path, write) {
			return this._runTask(hashObjectTask(path, write === true), trailingFunctionArgument(arguments));
		}
		init(bare) {
			return this._runTask(initTask(bare === true, this._executor.cwd, getTrailingOptions(arguments)), trailingFunctionArgument(arguments));
		}
		merge() {
			return this._runTask(mergeTask(getTrailingOptions(arguments)), trailingFunctionArgument(arguments));
		}
		mergeFromTo(remote, branch) {
			if (!(filterString(remote) && filterString(branch))) return this._runTask(configurationErrorTask(`Git.mergeFromTo requires that the 'remote' and 'branch' arguments are supplied as strings`));
			return this._runTask(mergeTask([
				remote,
				branch,
				...getTrailingOptions(arguments)
			]), trailingFunctionArgument(arguments, false));
		}
		outputHandler(handler) {
			this._executor.outputHandler = handler;
			return this;
		}
		push() {
			const task = pushTask({
				remote: filterType(arguments[0], filterString),
				branch: filterType(arguments[1], filterString)
			}, getTrailingOptions(arguments));
			return this._runTask(task, trailingFunctionArgument(arguments));
		}
		stash() {
			return this._runTask(straightThroughStringTask(["stash", ...getTrailingOptions(arguments)]), trailingFunctionArgument(arguments));
		}
		status() {
			return this._runTask(statusTask(getTrailingOptions(arguments)), trailingFunctionArgument(arguments));
		}
	};
	Object.assign(SimpleGitApi.prototype, checkout_default(), clone_default(), commit_default(), config_default(), count_objects_default(), first_commit_default(), grep_default(), log_default(), show_default(), version_default());
} });
var scheduler_exports = {};
__export(scheduler_exports, { Scheduler: () => Scheduler });
var createScheduledTask, Scheduler;
var init_scheduler = __esm({ "src/lib/runners/scheduler.ts"() {
	"use strict";
	init_utils();
	init_git_logger();
	createScheduledTask = /* @__PURE__ */ (() => {
		let id = 0;
		return () => {
			id++;
			const { promise, done } = (0, import_dist$1.createDeferred)();
			return {
				promise,
				done,
				id
			};
		};
	})();
	Scheduler = class {
		constructor(concurrency = 2) {
			this.concurrency = concurrency;
			this.logger = createLogger("", "scheduler");
			this.pending = [];
			this.running = [];
			this.logger(`Constructed, concurrency=%s`, concurrency);
		}
		schedule() {
			if (!this.pending.length || this.running.length >= this.concurrency) {
				this.logger(`Schedule attempt ignored, pending=%s running=%s concurrency=%s`, this.pending.length, this.running.length, this.concurrency);
				return;
			}
			const task = append(this.running, this.pending.shift());
			this.logger(`Attempting id=%s`, task.id);
			task.done(() => {
				this.logger(`Completing id=`, task.id);
				remove(this.running, task);
				this.schedule();
			});
		}
		next() {
			const { promise, id } = append(this.pending, createScheduledTask());
			this.logger(`Scheduling id=%s`, id);
			this.schedule();
			return promise;
		}
	};
} });
var apply_patch_exports = {};
__export(apply_patch_exports, { applyPatchTask: () => applyPatchTask });
function applyPatchTask(patches, customArgs) {
	return straightThroughStringTask([
		"apply",
		...customArgs,
		...patches
	]);
}
var init_apply_patch = __esm({ "src/lib/tasks/apply-patch.ts"() {
	"use strict";
	init_task();
} });
function branchDeletionSuccess(branch, hash) {
	return {
		branch,
		hash,
		success: true
	};
}
function branchDeletionFailure(branch) {
	return {
		branch,
		hash: null,
		success: false
	};
}
var BranchDeletionBatch;
var init_BranchDeleteSummary = __esm({ "src/lib/responses/BranchDeleteSummary.ts"() {
	"use strict";
	BranchDeletionBatch = class {
		constructor() {
			this.all = [];
			this.branches = {};
			this.errors = [];
		}
		get success() {
			return !this.errors.length;
		}
	};
} });
function hasBranchDeletionError(data, processExitCode) {
	return processExitCode === 1 && deleteErrorRegex.test(data);
}
var deleteSuccessRegex, deleteErrorRegex, parsers8, parseBranchDeletions;
var init_parse_branch_delete = __esm({ "src/lib/parsers/parse-branch-delete.ts"() {
	"use strict";
	init_BranchDeleteSummary();
	init_utils();
	deleteSuccessRegex = /(\S+)\s+\(\S+\s([^)]+)\)/;
	deleteErrorRegex = /^error[^']+'([^']+)'/m;
	parsers8 = [new LineParser(deleteSuccessRegex, (result, [branch, hash]) => {
		const deletion = branchDeletionSuccess(branch, hash);
		result.all.push(deletion);
		result.branches[branch] = deletion;
	}), new LineParser(deleteErrorRegex, (result, [branch]) => {
		const deletion = branchDeletionFailure(branch);
		result.errors.push(deletion);
		result.all.push(deletion);
		result.branches[branch] = deletion;
	})];
	parseBranchDeletions = (stdOut, stdErr) => {
		return parseStringResponse(new BranchDeletionBatch(), parsers8, [stdOut, stdErr]);
	};
} });
var BranchSummaryResult;
var init_BranchSummary = __esm({ "src/lib/responses/BranchSummary.ts"() {
	"use strict";
	BranchSummaryResult = class {
		constructor() {
			this.all = [];
			this.branches = {};
			this.current = "";
			this.detached = false;
		}
		push(status, detached, name, commit, label) {
			if (status === "*") {
				this.detached = detached;
				this.current = name;
			}
			this.all.push(name);
			this.branches[name] = {
				current: status === "*",
				linkedWorkTree: status === "+",
				name,
				commit,
				label
			};
		}
	};
} });
function branchStatus(input) {
	return input ? input.charAt(0) : "";
}
function parseBranchSummary(stdOut, currentOnly = false) {
	return parseStringResponse(new BranchSummaryResult(), currentOnly ? [currentBranchParser] : parsers9, stdOut);
}
var parsers9, currentBranchParser;
var init_parse_branch = __esm({ "src/lib/parsers/parse-branch.ts"() {
	"use strict";
	init_BranchSummary();
	init_utils();
	parsers9 = [new LineParser(/^([*+]\s)?\((?:HEAD )?detached (?:from|at) (\S+)\)\s+([a-z0-9]+)\s(.*)$/, (result, [current, name, commit, label]) => {
		result.push(branchStatus(current), true, name, commit, label);
	}), new LineParser(/^([*+]\s)?(\S+)\s+([a-z0-9]+)\s?(.*)$/s, (result, [current, name, commit, label]) => {
		result.push(branchStatus(current), false, name, commit, label);
	})];
	currentBranchParser = new LineParser(/^(\S+)$/s, (result, [name]) => {
		result.push("*", false, name, "", "");
	});
} });
var branch_exports = {};
__export(branch_exports, {
	branchLocalTask: () => branchLocalTask,
	branchTask: () => branchTask,
	containsDeleteBranchCommand: () => containsDeleteBranchCommand,
	deleteBranchTask: () => deleteBranchTask,
	deleteBranchesTask: () => deleteBranchesTask
});
function containsDeleteBranchCommand(commands) {
	const deleteCommands = [
		"-d",
		"-D",
		"--delete"
	];
	return commands.some((command) => deleteCommands.includes(command));
}
function branchTask(customArgs) {
	const isDelete = containsDeleteBranchCommand(customArgs);
	const isCurrentOnly = customArgs.includes("--show-current");
	const commands = ["branch", ...customArgs];
	if (commands.length === 1) commands.push("-a");
	if (!commands.includes("-v")) commands.splice(1, 0, "-v");
	return {
		format: "utf-8",
		commands,
		parser(stdOut, stdErr) {
			if (isDelete) return parseBranchDeletions(stdOut, stdErr).all[0];
			return parseBranchSummary(stdOut, isCurrentOnly);
		}
	};
}
function branchLocalTask() {
	return {
		format: "utf-8",
		commands: ["branch", "-v"],
		parser(stdOut) {
			return parseBranchSummary(stdOut);
		}
	};
}
function deleteBranchesTask(branches, forceDelete = false) {
	return {
		format: "utf-8",
		commands: [
			"branch",
			"-v",
			forceDelete ? "-D" : "-d",
			...branches
		],
		parser(stdOut, stdErr) {
			return parseBranchDeletions(stdOut, stdErr);
		},
		onError({ exitCode, stdOut }, error, done, fail) {
			if (!hasBranchDeletionError(String(error), exitCode)) return fail(error);
			done(stdOut);
		}
	};
}
function deleteBranchTask(branch, forceDelete = false) {
	const task = {
		format: "utf-8",
		commands: [
			"branch",
			"-v",
			forceDelete ? "-D" : "-d",
			branch
		],
		parser(stdOut, stdErr) {
			return parseBranchDeletions(stdOut, stdErr).branches[branch];
		},
		onError({ exitCode, stdErr, stdOut }, error, _, fail) {
			if (!hasBranchDeletionError(String(error), exitCode)) return fail(error);
			throw new GitResponseError(task.parser(bufferToString(stdOut), bufferToString(stdErr)), String(error));
		}
	};
	return task;
}
var init_branch = __esm({ "src/lib/tasks/branch.ts"() {
	"use strict";
	init_git_response_error();
	init_parse_branch_delete();
	init_parse_branch();
	init_utils();
} });
function toPath(input) {
	const path = input.trim().replace(/^["']|["']$/g, "");
	return path && normalize(path);
}
var parseCheckIgnore;
var init_CheckIgnore = __esm({ "src/lib/responses/CheckIgnore.ts"() {
	"use strict";
	parseCheckIgnore = (text) => {
		return text.split(/\n/g).map(toPath).filter(Boolean);
	};
} });
var check_ignore_exports = {};
__export(check_ignore_exports, { checkIgnoreTask: () => checkIgnoreTask });
function checkIgnoreTask(paths) {
	return {
		commands: ["check-ignore", ...paths],
		format: "utf-8",
		parser: parseCheckIgnore
	};
}
var init_check_ignore = __esm({ "src/lib/tasks/check-ignore.ts"() {
	"use strict";
	init_CheckIgnore();
} });
function parseFetchResult(stdOut, stdErr) {
	return parseStringResponse({
		raw: stdOut,
		remote: null,
		branches: [],
		tags: [],
		updated: [],
		deleted: []
	}, parsers10, [stdOut, stdErr]);
}
var parsers10;
var init_parse_fetch = __esm({ "src/lib/parsers/parse-fetch.ts"() {
	"use strict";
	init_utils();
	parsers10 = [
		new LineParser(/From (.+)$/, (result, [remote]) => {
			result.remote = remote;
		}),
		new LineParser(/\* \[new branch]\s+(\S+)\s*-> (.+)$/, (result, [name, tracking]) => {
			result.branches.push({
				name,
				tracking
			});
		}),
		new LineParser(/\* \[new tag]\s+(\S+)\s*-> (.+)$/, (result, [name, tracking]) => {
			result.tags.push({
				name,
				tracking
			});
		}),
		new LineParser(/- \[deleted]\s+\S+\s*-> (.+)$/, (result, [tracking]) => {
			result.deleted.push({ tracking });
		}),
		new LineParser(/\s*([^.]+)\.\.(\S+)\s+(\S+)\s*-> (.+)$/, (result, [from, to, name, tracking]) => {
			result.updated.push({
				name,
				tracking,
				to,
				from
			});
		})
	];
} });
var fetch_exports = {};
__export(fetch_exports, { fetchTask: () => fetchTask });
function disallowedCommand(command) {
	return /^--upload-pack(=|$)/.test(command);
}
function fetchTask(remote, branch, customArgs) {
	const commands = ["fetch", ...customArgs];
	if (remote && branch) commands.push(remote, branch);
	if (commands.find(disallowedCommand)) return configurationErrorTask(`git.fetch: potential exploit argument blocked.`);
	return {
		commands,
		format: "utf-8",
		parser: parseFetchResult
	};
}
var init_fetch = __esm({ "src/lib/tasks/fetch.ts"() {
	"use strict";
	init_parse_fetch();
	init_task();
} });
function parseMoveResult(stdOut) {
	return parseStringResponse({ moves: [] }, parsers11, stdOut);
}
var parsers11;
var init_parse_move = __esm({ "src/lib/parsers/parse-move.ts"() {
	"use strict";
	init_utils();
	parsers11 = [new LineParser(/^Renaming (.+) to (.+)$/, (result, [from, to]) => {
		result.moves.push({
			from,
			to
		});
	})];
} });
var move_exports = {};
__export(move_exports, { moveTask: () => moveTask });
function moveTask(from, to) {
	return {
		commands: [
			"mv",
			"-v",
			...asArray(from),
			to
		],
		format: "utf-8",
		parser: parseMoveResult
	};
}
var init_move = __esm({ "src/lib/tasks/move.ts"() {
	"use strict";
	init_parse_move();
	init_utils();
} });
var pull_exports = {};
__export(pull_exports, { pullTask: () => pullTask });
function pullTask(remote, branch, customArgs) {
	const commands = ["pull", ...customArgs];
	if (remote && branch) commands.splice(1, 0, remote, branch);
	return {
		commands,
		format: "utf-8",
		parser(stdOut, stdErr) {
			return parsePullResult(stdOut, stdErr);
		},
		onError(result, _error, _done, fail) {
			const pullError = parsePullErrorResult(bufferToString(result.stdOut), bufferToString(result.stdErr));
			if (pullError) return fail(new GitResponseError(pullError));
			fail(_error);
		}
	};
}
var init_pull = __esm({ "src/lib/tasks/pull.ts"() {
	"use strict";
	init_git_response_error();
	init_parse_pull();
	init_utils();
} });
function parseGetRemotes(text) {
	const remotes = {};
	forEach(text, ([name]) => remotes[name] = { name });
	return Object.values(remotes);
}
function parseGetRemotesVerbose(text) {
	const remotes = {};
	forEach(text, ([name, url, purpose]) => {
		if (!Object.hasOwn(remotes, name)) remotes[name] = {
			name,
			refs: {
				fetch: "",
				push: ""
			}
		};
		if (purpose && url) remotes[name].refs[purpose.replace(/[^a-z]/g, "")] = url;
	});
	return Object.values(remotes);
}
function forEach(text, handler) {
	forEachLineWithContent(text, (line) => handler(line.split(/\s+/)));
}
var init_GetRemoteSummary = __esm({ "src/lib/responses/GetRemoteSummary.ts"() {
	"use strict";
	init_utils();
} });
var remote_exports = {};
__export(remote_exports, {
	addRemoteTask: () => addRemoteTask,
	getRemotesTask: () => getRemotesTask,
	listRemotesTask: () => listRemotesTask,
	remoteTask: () => remoteTask,
	removeRemoteTask: () => removeRemoteTask
});
function addRemoteTask(remoteName, remoteRepo, customArgs) {
	return straightThroughStringTask([
		"remote",
		"add",
		...customArgs,
		remoteName,
		remoteRepo
	]);
}
function getRemotesTask(verbose) {
	const commands = ["remote"];
	if (verbose) commands.push("-v");
	return {
		commands,
		format: "utf-8",
		parser: verbose ? parseGetRemotesVerbose : parseGetRemotes
	};
}
function listRemotesTask(customArgs) {
	const commands = [...customArgs];
	if (commands[0] !== "ls-remote") commands.unshift("ls-remote");
	return straightThroughStringTask(commands);
}
function remoteTask(customArgs) {
	const commands = [...customArgs];
	if (commands[0] !== "remote") commands.unshift("remote");
	return straightThroughStringTask(commands);
}
function removeRemoteTask(remoteName) {
	return straightThroughStringTask([
		"remote",
		"remove",
		remoteName
	]);
}
var init_remote = __esm({ "src/lib/tasks/remote.ts"() {
	"use strict";
	init_GetRemoteSummary();
	init_task();
} });
var stash_list_exports = {};
__export(stash_list_exports, { stashListTask: () => stashListTask });
function stashListTask(opt = {}, customArgs) {
	const options = parseLogOptions(opt);
	const commands = [
		"stash",
		"list",
		...options.commands,
		...customArgs
	];
	const parser4 = createListLogSummaryParser(options.splitter, options.fields, logFormatFromCommand(commands));
	return validateLogFormatConfig(commands) || {
		commands,
		format: "utf-8",
		parser: parser4
	};
}
var init_stash_list = __esm({ "src/lib/tasks/stash-list.ts"() {
	"use strict";
	init_log_format();
	init_parse_list_log_summary();
	init_diff();
	init_log();
} });
var sub_module_exports = {};
__export(sub_module_exports, {
	addSubModuleTask: () => addSubModuleTask,
	initSubModuleTask: () => initSubModuleTask,
	subModuleTask: () => subModuleTask,
	updateSubModuleTask: () => updateSubModuleTask
});
function addSubModuleTask(repo, path) {
	return subModuleTask([
		"add",
		repo,
		path
	]);
}
function initSubModuleTask(customArgs) {
	return subModuleTask(["init", ...customArgs]);
}
function subModuleTask(customArgs) {
	const commands = [...customArgs];
	if (commands[0] !== "submodule") commands.unshift("submodule");
	return straightThroughStringTask(commands);
}
function updateSubModuleTask(customArgs) {
	return subModuleTask(["update", ...customArgs]);
}
var init_sub_module = __esm({ "src/lib/tasks/sub-module.ts"() {
	"use strict";
	init_task();
} });
function singleSorted(a, b) {
	const aIsNum = Number.isNaN(a);
	if (aIsNum !== Number.isNaN(b)) return aIsNum ? 1 : -1;
	return aIsNum ? sorted(a, b) : 0;
}
function sorted(a, b) {
	return a === b ? 0 : a > b ? 1 : -1;
}
function trimmed(input) {
	return input.trim();
}
function toNumber(input) {
	if (typeof input === "string") return parseInt(input.replace(/^\D+/g, ""), 10) || 0;
	return 0;
}
var TagList, parseTagList;
var init_TagList = __esm({ "src/lib/responses/TagList.ts"() {
	"use strict";
	TagList = class {
		constructor(all, latest) {
			this.all = all;
			this.latest = latest;
		}
	};
	parseTagList = function(data, customSort = false) {
		const tags = data.split("\n").map(trimmed).filter(Boolean);
		if (!customSort) tags.sort(function(tagA, tagB) {
			const partsA = tagA.split(".");
			const partsB = tagB.split(".");
			if (partsA.length === 1 || partsB.length === 1) return singleSorted(toNumber(partsA[0]), toNumber(partsB[0]));
			for (let i = 0, l = Math.max(partsA.length, partsB.length); i < l; i++) {
				const diff = sorted(toNumber(partsA[i]), toNumber(partsB[i]));
				if (diff) return diff;
			}
			return 0;
		});
		const latest = customSort ? tags[0] : [...tags].reverse().find((tag) => tag.indexOf(".") >= 0);
		return new TagList(tags, latest);
	};
} });
var tag_exports = {};
__export(tag_exports, {
	addAnnotatedTagTask: () => addAnnotatedTagTask,
	addTagTask: () => addTagTask,
	tagListTask: () => tagListTask
});
function tagListTask(customArgs = []) {
	const hasCustomSort = customArgs.some((option) => /^--sort=/.test(option));
	return {
		format: "utf-8",
		commands: [
			"tag",
			"-l",
			...customArgs
		],
		parser(text) {
			return parseTagList(text, hasCustomSort);
		}
	};
}
function addTagTask(name) {
	return {
		format: "utf-8",
		commands: ["tag", name],
		parser() {
			return { name };
		}
	};
}
function addAnnotatedTagTask(name, tagMessage) {
	return {
		format: "utf-8",
		commands: [
			"tag",
			"-a",
			"-m",
			tagMessage,
			name
		],
		parser() {
			return { name };
		}
	};
}
var init_tag = __esm({ "src/lib/tasks/tag.ts"() {
	"use strict";
	init_TagList();
} });
var require_git = __commonJS({ "src/git.js"(exports, module) {
	"use strict";
	var { GitExecutor: GitExecutor2 } = (init_git_executor(), __toCommonJS(git_executor_exports));
	var { SimpleGitApi: SimpleGitApi2 } = (init_simple_git_api(), __toCommonJS(simple_git_api_exports));
	var { Scheduler: Scheduler2 } = (init_scheduler(), __toCommonJS(scheduler_exports));
	var { adhocExecTask: adhocExecTask2, configurationErrorTask: configurationErrorTask2 } = (init_task(), __toCommonJS(task_exports));
	var { asArray: asArray2, filterArray: filterArray2, filterPrimitives: filterPrimitives2, filterString: filterString2, filterStringOrStringArray: filterStringOrStringArray2, filterType: filterType2, getTrailingOptions: getTrailingOptions2, trailingFunctionArgument: trailingFunctionArgument2, trailingOptionsArgument: trailingOptionsArgument2 } = (init_utils(), __toCommonJS(utils_exports));
	var { applyPatchTask: applyPatchTask2 } = (init_apply_patch(), __toCommonJS(apply_patch_exports));
	var { branchTask: branchTask2, branchLocalTask: branchLocalTask2, deleteBranchesTask: deleteBranchesTask2, deleteBranchTask: deleteBranchTask2 } = (init_branch(), __toCommonJS(branch_exports));
	var { checkIgnoreTask: checkIgnoreTask2 } = (init_check_ignore(), __toCommonJS(check_ignore_exports));
	var { checkIsRepoTask: checkIsRepoTask2 } = (init_check_is_repo(), __toCommonJS(check_is_repo_exports));
	var { cleanWithOptionsTask: cleanWithOptionsTask2, isCleanOptionsArray: isCleanOptionsArray2 } = (init_clean(), __toCommonJS(clean_exports));
	var { diffSummaryTask: diffSummaryTask2 } = (init_diff(), __toCommonJS(diff_exports));
	var { fetchTask: fetchTask2 } = (init_fetch(), __toCommonJS(fetch_exports));
	var { moveTask: moveTask2 } = (init_move(), __toCommonJS(move_exports));
	var { pullTask: pullTask2 } = (init_pull(), __toCommonJS(pull_exports));
	var { pushTagsTask: pushTagsTask2 } = (init_push(), __toCommonJS(push_exports));
	var { addRemoteTask: addRemoteTask2, getRemotesTask: getRemotesTask2, listRemotesTask: listRemotesTask2, remoteTask: remoteTask2, removeRemoteTask: removeRemoteTask2 } = (init_remote(), __toCommonJS(remote_exports));
	var { getResetMode: getResetMode2, resetTask: resetTask2 } = (init_reset(), __toCommonJS(reset_exports));
	var { stashListTask: stashListTask2 } = (init_stash_list(), __toCommonJS(stash_list_exports));
	var { addSubModuleTask: addSubModuleTask2, initSubModuleTask: initSubModuleTask2, subModuleTask: subModuleTask2, updateSubModuleTask: updateSubModuleTask2 } = (init_sub_module(), __toCommonJS(sub_module_exports));
	var { addAnnotatedTagTask: addAnnotatedTagTask2, addTagTask: addTagTask2, tagListTask: tagListTask2 } = (init_tag(), __toCommonJS(tag_exports));
	var { straightThroughBufferTask: straightThroughBufferTask2, straightThroughStringTask: straightThroughStringTask2 } = (init_task(), __toCommonJS(task_exports));
	function Git2(options, plugins) {
		this._plugins = plugins;
		this._executor = new GitExecutor2(options.baseDir, new Scheduler2(options.maxConcurrentProcesses), plugins);
		this._trimmed = options.trimmed;
	}
	(Git2.prototype = Object.create(SimpleGitApi2.prototype)).constructor = Git2;
	Git2.prototype.customBinary = function(command) {
		this._plugins.reconfigure("binary", command);
		return this;
	};
	Git2.prototype.env = function(name, value) {
		if (arguments.length === 1 && typeof name === "object") this._executor.env = name;
		else (this._executor.env = this._executor.env || {})[name] = value;
		return this;
	};
	Git2.prototype.stashList = function(options) {
		return this._runTask(stashListTask2(trailingOptionsArgument2(arguments) || {}, filterArray2(options) && options || []), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.mv = function(from, to) {
		return this._runTask(moveTask2(from, to), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.checkoutLatestTag = function(then) {
		var git = this;
		return this.pull(function() {
			git.tags(function(err, tags) {
				git.checkout(tags.latest, then);
			});
		});
	};
	Git2.prototype.pull = function(remote, branch, options, then) {
		return this._runTask(pullTask2(filterType2(remote, filterString2), filterType2(branch, filterString2), getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.fetch = function(remote, branch) {
		return this._runTask(fetchTask2(filterType2(remote, filterString2), filterType2(branch, filterString2), getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.silent = function(silence) {
		return this._runTask(adhocExecTask2(() => console.warn("simple-git deprecation notice: git.silent: logging should be configured using the `debug` library / `DEBUG` environment variable, this method will be removed.")));
	};
	Git2.prototype.tags = function(options, then) {
		return this._runTask(tagListTask2(getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.rebase = function() {
		return this._runTask(straightThroughStringTask2(["rebase", ...getTrailingOptions2(arguments)]), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.reset = function(mode) {
		return this._runTask(resetTask2(getResetMode2(mode), getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.revert = function(commit) {
		const next = trailingFunctionArgument2(arguments);
		if (typeof commit !== "string") return this._runTask(configurationErrorTask2("Commit must be a string"), next);
		return this._runTask(straightThroughStringTask2([
			"revert",
			...getTrailingOptions2(arguments, 0, true),
			commit
		]), next);
	};
	Git2.prototype.addTag = function(name) {
		const task = typeof name === "string" ? addTagTask2(name) : configurationErrorTask2("Git.addTag requires a tag name");
		return this._runTask(task, trailingFunctionArgument2(arguments));
	};
	Git2.prototype.addAnnotatedTag = function(tagName, tagMessage) {
		return this._runTask(addAnnotatedTagTask2(tagName, tagMessage), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.deleteLocalBranch = function(branchName, forceDelete, then) {
		return this._runTask(deleteBranchTask2(branchName, typeof forceDelete === "boolean" ? forceDelete : false), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.deleteLocalBranches = function(branchNames, forceDelete, then) {
		return this._runTask(deleteBranchesTask2(branchNames, typeof forceDelete === "boolean" ? forceDelete : false), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.branch = function(options, then) {
		return this._runTask(branchTask2(getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.branchLocal = function(then) {
		return this._runTask(branchLocalTask2(), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.raw = function(commands) {
		const createRestCommands = !Array.isArray(commands);
		const command = [].slice.call(createRestCommands ? arguments : commands, 0);
		for (let i = 0; i < command.length && createRestCommands; i++) if (!filterPrimitives2(command[i])) {
			command.splice(i, command.length - i);
			break;
		}
		command.push(...getTrailingOptions2(arguments, 0, true));
		var next = trailingFunctionArgument2(arguments);
		if (!command.length) return this._runTask(configurationErrorTask2("Raw: must supply one or more command to execute"), next);
		return this._runTask(straightThroughStringTask2(command, this._trimmed), next);
	};
	Git2.prototype.submoduleAdd = function(repo, path, then) {
		return this._runTask(addSubModuleTask2(repo, path), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.submoduleUpdate = function(args, then) {
		return this._runTask(updateSubModuleTask2(getTrailingOptions2(arguments, true)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.submoduleInit = function(args, then) {
		return this._runTask(initSubModuleTask2(getTrailingOptions2(arguments, true)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.subModule = function(options, then) {
		return this._runTask(subModuleTask2(getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.listRemote = function() {
		return this._runTask(listRemotesTask2(getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.addRemote = function(remoteName, remoteRepo, then) {
		return this._runTask(addRemoteTask2(remoteName, remoteRepo, getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.removeRemote = function(remoteName, then) {
		return this._runTask(removeRemoteTask2(remoteName), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.getRemotes = function(verbose, then) {
		return this._runTask(getRemotesTask2(verbose === true), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.remote = function(options, then) {
		return this._runTask(remoteTask2(getTrailingOptions2(arguments)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.tag = function(options, then) {
		const command = getTrailingOptions2(arguments);
		if (command[0] !== "tag") command.unshift("tag");
		return this._runTask(straightThroughStringTask2(command), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.updateServerInfo = function(then) {
		return this._runTask(straightThroughStringTask2(["update-server-info"]), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.pushTags = function(remote, then) {
		const task = pushTagsTask2({ remote: filterType2(remote, filterString2) }, getTrailingOptions2(arguments));
		return this._runTask(task, trailingFunctionArgument2(arguments));
	};
	Git2.prototype.rm = function(files) {
		return this._runTask(straightThroughStringTask2([
			"rm",
			"-f",
			...asArray2(files)
		]), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.rmKeepLocal = function(files) {
		return this._runTask(straightThroughStringTask2([
			"rm",
			"--cached",
			...asArray2(files)
		]), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.catFile = function(options, then) {
		return this._catFile("utf-8", arguments);
	};
	Git2.prototype.binaryCatFile = function() {
		return this._catFile("buffer", arguments);
	};
	Git2.prototype._catFile = function(format, args) {
		var handler = trailingFunctionArgument2(args);
		var command = ["cat-file"];
		var options = args[0];
		if (typeof options === "string") return this._runTask(configurationErrorTask2("Git.catFile: options must be supplied as an array of strings"), handler);
		if (Array.isArray(options)) command.push.apply(command, options);
		const task = format === "buffer" ? straightThroughBufferTask2(command) : straightThroughStringTask2(command);
		return this._runTask(task, handler);
	};
	Git2.prototype.diff = function(options, then) {
		const task = filterString2(options) ? configurationErrorTask2("git.diff: supplying options as a single string is no longer supported, switch to an array of strings") : straightThroughStringTask2(["diff", ...getTrailingOptions2(arguments)]);
		return this._runTask(task, trailingFunctionArgument2(arguments));
	};
	Git2.prototype.diffSummary = function() {
		return this._runTask(diffSummaryTask2(getTrailingOptions2(arguments, 1)), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.applyPatch = function(patches) {
		const task = !filterStringOrStringArray2(patches) ? configurationErrorTask2(`git.applyPatch requires one or more string patches as the first argument`) : applyPatchTask2(asArray2(patches), getTrailingOptions2([].slice.call(arguments, 1)));
		return this._runTask(task, trailingFunctionArgument2(arguments));
	};
	Git2.prototype.revparse = function() {
		const commands = ["rev-parse", ...getTrailingOptions2(arguments, true)];
		return this._runTask(straightThroughStringTask2(commands, true), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.clean = function(mode, options, then) {
		const usingCleanOptionsArray = isCleanOptionsArray2(mode);
		const cleanMode = usingCleanOptionsArray && mode.join("") || filterType2(mode, filterString2) || "";
		const customArgs = getTrailingOptions2([].slice.call(arguments, usingCleanOptionsArray ? 1 : 0));
		return this._runTask(cleanWithOptionsTask2(cleanMode, customArgs), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.exec = function(then) {
		return this._runTask({
			commands: [],
			format: "utf-8",
			parser() {
				if (typeof then === "function") then();
			}
		});
	};
	Git2.prototype.clearQueue = function() {
		return this._runTask(adhocExecTask2(() => console.warn("simple-git deprecation notice: clearQueue() is deprecated and will be removed, switch to using the abortPlugin instead.")));
	};
	Git2.prototype.checkIgnore = function(pathnames, then) {
		return this._runTask(checkIgnoreTask2(asArray2(filterType2(pathnames, filterStringOrStringArray2, []))), trailingFunctionArgument2(arguments));
	};
	Git2.prototype.checkIsRepo = function(checkType, then) {
		return this._runTask(checkIsRepoTask2(filterType2(checkType, filterString2)), trailingFunctionArgument2(arguments));
	};
	module.exports = Git2;
} });
init_git_error();
var GitConstructError = class extends GitError {
	constructor(config, message) {
		super(void 0, message);
		this.config = config;
	}
};
init_git_error();
init_git_error();
var GitPluginError = class extends GitError {
	constructor(task, plugin, message) {
		super(task, message);
		this.task = task;
		this.plugin = plugin;
		Object.setPrototypeOf(this, new.target.prototype);
	}
};
init_git_response_error();
init_task_configuration_error();
init_check_is_repo();
init_clean();
init_config();
init_diff_name_status();
init_grep();
init_reset();
function abortPlugin(signal) {
	if (!signal) return;
	return [{
		type: "spawn.before",
		action(_data, context) {
			if (signal.aborted) context.kill(new GitPluginError(void 0, "abort", "Abort already signaled"));
		}
	}, {
		type: "spawn.after",
		action(_data, context) {
			function kill() {
				context.kill(new GitPluginError(void 0, "abort", "Abort signal received"));
			}
			signal.addEventListener("abort", kill);
			context.spawned.on("close", () => signal.removeEventListener("abort", kill));
		}
	}];
}
function blockUnsafeOperationsPlugin(options = {}) {
	return {
		type: "spawn.args",
		action(args, { env }) {
			for (const vulnerability of ne(args, env)) if (options[vulnerability.category] !== true) throw new GitPluginError(void 0, "unsafe", vulnerability.message);
			return args;
		}
	};
}
init_utils();
function commandConfigPrefixingPlugin(configuration) {
	const prefix = prefixedArray(configuration, "-c");
	return {
		type: "spawn.args",
		action(data) {
			return [...prefix, ...data];
		}
	};
}
init_utils();
var never = (0, import_dist$1.deferred)().promise;
function completionDetectionPlugin({ onClose = true, onExit = 50 } = {}) {
	function createEvents() {
		let exitCode = -1;
		const events = {
			close: (0, import_dist$1.deferred)(),
			closeTimeout: (0, import_dist$1.deferred)(),
			exit: (0, import_dist$1.deferred)(),
			exitTimeout: (0, import_dist$1.deferred)()
		};
		const result = Promise.race([onClose === false ? never : events.closeTimeout.promise, onExit === false ? never : events.exitTimeout.promise]);
		configureTimeout(onClose, events.close, events.closeTimeout);
		configureTimeout(onExit, events.exit, events.exitTimeout);
		return {
			close(code) {
				exitCode = code;
				events.close.done();
			},
			exit(code) {
				exitCode = code;
				events.exit.done();
			},
			get exitCode() {
				return exitCode;
			},
			result
		};
	}
	function configureTimeout(flag, event, timeout) {
		if (flag === false) return;
		(flag === true ? event.promise : event.promise.then(() => delay$1(flag))).then(timeout.done);
	}
	return {
		type: "spawn.after",
		async action(_data, { spawned, close }) {
			const events = createEvents();
			let deferClose = true;
			let quickClose = () => void (deferClose = false);
			spawned.stdout?.on("data", quickClose);
			spawned.stderr?.on("data", quickClose);
			spawned.on("error", quickClose);
			spawned.on("close", (code) => events.close(code));
			spawned.on("exit", (code) => events.exit(code));
			try {
				await events.result;
				if (deferClose) await delay$1(50);
				close(events.exitCode);
			} catch (err) {
				close(events.exitCode, err);
			}
		}
	};
}
init_utils();
var WRONG_NUMBER_ERR = `Invalid value supplied for custom binary, requires a single string or an array containing either one or two strings`;
var WRONG_CHARS_ERR = `Invalid value supplied for custom binary, restricted characters must be removed or supply the unsafe.allowUnsafeCustomBinary option`;
function isBadArgument(arg) {
	return !arg || !/^([a-z]:)?([a-z0-9/.\\_~-]+)$/i.test(arg);
}
function toBinaryConfig(input, allowUnsafe) {
	if (input.length < 1 || input.length > 2) throw new GitPluginError(void 0, "binary", WRONG_NUMBER_ERR);
	if (input.some(isBadArgument)) if (allowUnsafe) console.warn(WRONG_CHARS_ERR);
	else throw new GitPluginError(void 0, "binary", WRONG_CHARS_ERR);
	const [binary, prefix] = input;
	return {
		binary,
		prefix
	};
}
function customBinaryPlugin(plugins, input = ["git"], allowUnsafe = false) {
	let config = toBinaryConfig(asArray(input), allowUnsafe);
	plugins.on("binary", (input2) => {
		config = toBinaryConfig(asArray(input2), allowUnsafe);
	});
	plugins.append("spawn.binary", () => {
		return config.binary;
	});
	plugins.append("spawn.args", (data) => {
		return config.prefix ? [config.prefix, ...data] : data;
	});
}
init_git_error();
function isTaskError(result) {
	return !!(result.exitCode && result.stdErr.length);
}
function getErrorMessage(result) {
	return Buffer.concat([...result.stdOut, ...result.stdErr]);
}
function errorDetectionHandler(overwrite = false, isError = isTaskError, errorMessage = getErrorMessage) {
	return (error, result) => {
		if (!overwrite && error || !isError(result)) return error;
		return errorMessage(result);
	};
}
function errorDetectionPlugin(config) {
	return {
		type: "task.error",
		action(data, context) {
			const error = config(data.error, {
				stdErr: context.stdErr,
				stdOut: context.stdOut,
				exitCode: context.exitCode
			});
			if (Buffer.isBuffer(error)) return { error: new GitError(void 0, error.toString("utf-8")) };
			return { error };
		}
	};
}
init_utils();
var PluginStore = class {
	constructor() {
		this.plugins = /* @__PURE__ */ new Set();
		this.events = new EventEmitter();
	}
	on(type, listener) {
		this.events.on(type, listener);
	}
	reconfigure(type, data) {
		this.events.emit(type, data);
	}
	append(type, action) {
		const plugin = append(this.plugins, {
			type,
			action
		});
		return () => this.plugins.delete(plugin);
	}
	add(plugin) {
		const plugins = [];
		asArray(plugin).forEach((plugin2) => plugin2 && this.plugins.add(append(plugins, plugin2)));
		return () => {
			plugins.forEach((plugin2) => this.plugins.delete(plugin2));
		};
	}
	exec(type, data, context) {
		let output = data;
		const contextual = Object.freeze(Object.create(context));
		for (const plugin of this.plugins) if (plugin.type === type) output = plugin.action(output, contextual);
		return output;
	}
};
init_utils();
function progressMonitorPlugin(progress) {
	const progressCommand = "--progress";
	const progressMethods = [
		"checkout",
		"clone",
		"fetch",
		"pull",
		"push"
	];
	return [{
		type: "spawn.args",
		action(args, context) {
			if (!progressMethods.includes(context.method)) return args;
			return including(args, progressCommand);
		}
	}, {
		type: "spawn.after",
		action(_data, context) {
			if (!context.commands.includes(progressCommand)) return;
			context.spawned.stderr?.on("data", (chunk) => {
				const message = /^([\s\S]+?):\s*(\d+)% \((\d+)\/(\d+)\)/.exec(chunk.toString("utf8"));
				if (!message) return;
				progress({
					method: context.method,
					stage: progressEventStage(message[1]),
					progress: asNumber(message[2]),
					processed: asNumber(message[3]),
					total: asNumber(message[4])
				});
			});
		}
	}];
}
function progressEventStage(input) {
	return String(input.toLowerCase().split(" ", 1)) || "unknown";
}
init_utils();
function spawnOptionsPlugin(spawnOptions) {
	const options = pick(spawnOptions, ["uid", "gid"]);
	return {
		type: "spawn.options",
		action(data) {
			return {
				...options,
				...data
			};
		}
	};
}
function timeoutPlugin({ block, stdErr = true, stdOut = true }) {
	if (block > 0) return {
		type: "spawn.after",
		action(_data, context) {
			let timeout;
			function wait() {
				timeout && clearTimeout(timeout);
				timeout = setTimeout(kill, block);
			}
			function stop() {
				context.spawned.stdout?.off("data", wait);
				context.spawned.stderr?.off("data", wait);
				context.spawned.off("exit", stop);
				context.spawned.off("close", stop);
				timeout && clearTimeout(timeout);
			}
			function kill() {
				stop();
				context.kill(new GitPluginError(void 0, "timeout", `block timeout reached`));
			}
			stdOut && context.spawned.stdout?.on("data", wait);
			stdErr && context.spawned.stderr?.on("data", wait);
			context.spawned.on("exit", stop);
			context.spawned.on("close", stop);
			wait();
		}
	};
}
function suffixPathsPlugin() {
	return {
		type: "spawn.args",
		action(data) {
			const prefix = [];
			let suffix;
			function append2(args) {
				(suffix = suffix || []).push(...args);
			}
			for (let i = 0; i < data.length; i++) {
				const param = data[i];
				if (r(param)) {
					append2(o(param));
					continue;
				}
				if (param === "--") {
					append2(data.slice(i + 1).flatMap((item) => r(item) && o(item) || item));
					break;
				}
				prefix.push(param);
			}
			return !suffix ? prefix : [
				...prefix,
				"--",
				...suffix.map(String)
			];
		}
	};
}
init_utils();
var Git = require_git();
function gitInstanceFactory(baseDir, options) {
	const plugins = new PluginStore();
	const config = createInstanceConfig(baseDir && (typeof baseDir === "string" ? { baseDir } : baseDir) || {}, options);
	if (!folderExists(config.baseDir)) throw new GitConstructError(config, `Cannot use simple-git on a directory that does not exist`);
	if (Array.isArray(config.config)) plugins.add(commandConfigPrefixingPlugin(config.config));
	plugins.add(blockUnsafeOperationsPlugin(config.unsafe));
	plugins.add(completionDetectionPlugin(config.completion));
	config.abort && plugins.add(abortPlugin(config.abort));
	config.progress && plugins.add(progressMonitorPlugin(config.progress));
	config.timeout && plugins.add(timeoutPlugin(config.timeout));
	config.spawnOptions && plugins.add(spawnOptionsPlugin(config.spawnOptions));
	plugins.add(suffixPathsPlugin());
	plugins.add(errorDetectionPlugin(errorDetectionHandler(true)));
	config.errors && plugins.add(errorDetectionPlugin(config.errors));
	customBinaryPlugin(plugins, config.binary, config.unsafe?.allowUnsafeCustomBinary);
	return new Git(config, plugins);
}
init_git_response_error();
var esm_default = gitInstanceFactory;
//#endregion
//#region src/store/ids.ts
/**
* Knowledge asset global ID generation.
*
* Contract (see knowledge-api.yaml):
*   - LLM-Wiki   → `wiki-` + 8 chars [0-9a-z]
*   - Code-Graph → `cg-`   + 8 chars [0-9a-z]
*
* Globally unique, immutable; 8-char base36 ≈ 36^8 ≈ 2.8e12 space.
* Random collision handled by PK constraint + retry on insert.
*/
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const RANDOM_LEN = 8;
const WIKI_ID_PREFIX = "wiki-";
/** Generate 8-char unbiased random base36 string. */
function randomSuffix(len = RANDOM_LEN) {
	let out = "";
	for (let i = 0; i < len; i++) out += ALPHABET[randomInt(36)];
	return out;
}
function genWikiId() {
	return WIKI_ID_PREFIX + randomSuffix();
}
function genCodeGraphId() {
	return "cg-" + randomSuffix();
}
function isWikiId(id) {
	return new RegExp(`^${WIKI_ID_PREFIX}[0-9a-z]{${RANDOM_LEN}}$`).test(id);
}
function isCodeGraphId(id) {
	return new RegExp(`^cg-[0-9a-z]{${RANDOM_LEN}}$`).test(id);
}
//#endregion
//#region src/store/sqlite-store.ts
/**
* SqliteKnowledgeStore — SQLite/Drizzle implementation of IKnowledgeStore.
*
* Responsibilities:
*   - code-graph / wiki asset CRUD (hard delete; soft-delete markers via deleted_at)
*   - Multi-tenant isolation (001, phase 5): EVERY read/write is scoped by
*     `service_id` (first parameter), then `team_id` where applicable. id-only
*     accessors also filter service_id so a foreign tenant can never read/mutate
*     another tenant's row (returns null/false → 404).
*   - Global ID generation (wiki-/cg-) + idempotency: same
*     (service_id, team_id, repo_url, branch) or (service_id, team_id, name)
*     duplicate create returns existing.
*   - Status state machine + restart recovery.
*/
const ID_RETRY = 5;
function nowIso$1() {
	return (/* @__PURE__ */ new Date()).toISOString();
}
function isUniqueViolation(err) {
	const msg = err instanceof Error ? err.message : String(err);
	return /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(msg);
}
var SqliteKnowledgeStore = class {
	constructor(db) {
		this.db = db;
	}
	/**
	* Idempotent create: hit (service_id, team_id, repo_url, branch) returns existing
	* (existed=true); otherwise generate cg- id and insert (PK conflict auto-retry).
	*/
	createCodeGraph(input) {
		const existing = this.db.select().from(knowledgeCodeGraph).where(and(eq(knowledgeCodeGraph.serviceId, input.service_id), eq(knowledgeCodeGraph.teamId, input.team_id), eq(knowledgeCodeGraph.repoUrl, input.repo_url), eq(knowledgeCodeGraph.branch, input.branch), isNull(knowledgeCodeGraph.deletedAt))).get();
		if (existing) return {
			row: this.mapCgRow(existing),
			existed: true
		};
		const ts = nowIso$1();
		for (let attempt = 0; attempt < ID_RETRY; attempt++) {
			const id = genCodeGraphId();
			try {
				this.db.insert(knowledgeCodeGraph).values({
					codeGraphId: id,
					serviceId: input.service_id,
					teamId: input.team_id,
					repoName: input.repo_name ?? "",
					repoUrl: input.repo_url,
					branch: input.branch,
					ownerUserId: input.owner_user_id ?? null,
					userId: input.user_id ?? null,
					agentId: input.agent_id ?? null,
					taskId: input.task_id ?? null,
					visibility: input.visibility ?? "team",
					status: "pending",
					serviceUrl: input.service_url ?? null,
					version: 0,
					createdAt: ts,
					updatedAt: ts
				}).run();
				const row = this.db.select().from(knowledgeCodeGraph).where(eq(knowledgeCodeGraph.codeGraphId, id)).get();
				return {
					row: this.mapCgRow(row),
					existed: false
				};
			} catch (err) {
				const raced = this.db.select().from(knowledgeCodeGraph).where(and(eq(knowledgeCodeGraph.serviceId, input.service_id), eq(knowledgeCodeGraph.teamId, input.team_id), eq(knowledgeCodeGraph.repoUrl, input.repo_url), eq(knowledgeCodeGraph.branch, input.branch), isNull(knowledgeCodeGraph.deletedAt))).get();
				if (raced) return {
					row: this.mapCgRow(raced),
					existed: true
				};
				if (!isUniqueViolation(err) || attempt === ID_RETRY - 1) throw err;
			}
		}
		throw new Error("createCodeGraph: failed to allocate unique id");
	}
	getCodeGraph(serviceId, teamId, codeGraphId) {
		const row = this.db.select().from(knowledgeCodeGraph).where(and(eq(knowledgeCodeGraph.codeGraphId, codeGraphId), eq(knowledgeCodeGraph.serviceId, serviceId), eq(knowledgeCodeGraph.teamId, teamId))).get();
		return row ? this.mapCgRow(row) : null;
	}
	/** id-only accessor — STILL scoped by service_id (cross-Memory leak guard, 001 §2.4). */
	getCodeGraphById(serviceId, codeGraphId) {
		const row = this.db.select().from(knowledgeCodeGraph).where(and(eq(knowledgeCodeGraph.codeGraphId, codeGraphId), eq(knowledgeCodeGraph.serviceId, serviceId))).get();
		return row ? this.mapCgRow(row) : null;
	}
	listCodeGraphs(serviceId, teamId, opts) {
		const conditions = [eq(knowledgeCodeGraph.serviceId, serviceId), eq(knowledgeCodeGraph.teamId, teamId)];
		if (opts?.syncStatus) conditions.push(eq(knowledgeCodeGraph.status, opts.syncStatus));
		return this.db.select().from(knowledgeCodeGraph).where(and(...conditions)).orderBy(desc(knowledgeCodeGraph.updatedAt)).limit(opts?.limit ?? 20).offset(opts?.offset ?? 0).all().map((r) => this.mapCgRow(r));
	}
	countCodeGraphs(serviceId, teamId, opts) {
		const conditions = [eq(knowledgeCodeGraph.serviceId, serviceId), eq(knowledgeCodeGraph.teamId, teamId)];
		if (opts?.syncStatus) conditions.push(eq(knowledgeCodeGraph.status, opts.syncStatus));
		return this.db.select({ total: sql`count(*)` }).from(knowledgeCodeGraph).where(and(...conditions)).get()?.total ?? 0;
	}
	/** id-only mutation — scoped by service_id so a foreign tenant cannot mutate. */
	updateCodeGraphStatus(serviceId, codeGraphId, patch) {
		const set = { updatedAt: nowIso$1() };
		if (patch.status !== void 0) set.status = patch.status;
		if (patch.internal_status !== void 0) set.internalStatus = patch.internal_status;
		if (patch.sync_error !== void 0) set.syncError = patch.sync_error;
		if (patch.commit_hash !== void 0) set.commitHash = patch.commit_hash;
		if (patch.stats_json !== void 0) set.statsJson = patch.stats_json;
		if (patch.last_sync_at !== void 0) set.lastSyncAt = patch.last_sync_at;
		if (patch.service_url !== void 0) set.serviceUrl = patch.service_url;
		if (patch.summary !== void 0) set.summary = patch.summary;
		if (patch.version !== void 0) set.version = patch.version;
		this.db.update(knowledgeCodeGraph).set(set).where(and(eq(knowledgeCodeGraph.codeGraphId, codeGraphId), eq(knowledgeCodeGraph.serviceId, serviceId))).run();
	}
	/** Hard delete; memory/team mismatch returns false. */
	deleteCodeGraph(serviceId, teamId, codeGraphId) {
		return this.db.delete(knowledgeCodeGraph).where(and(eq(knowledgeCodeGraph.codeGraphId, codeGraphId), eq(knowledgeCodeGraph.serviceId, serviceId), eq(knowledgeCodeGraph.teamId, teamId))).run().changes > 0;
	}
	/** Update code-graph metadata (repo_name, summary). memory mismatch → null. */
	updateCodeGraphMeta(serviceId, codeGraphId, patch) {
		const set = { updatedAt: nowIso$1() };
		if (patch.repo_name !== void 0) set.repoName = patch.repo_name;
		if (patch.summary !== void 0) set.summary = patch.summary;
		this.db.update(knowledgeCodeGraph).set(set).where(and(eq(knowledgeCodeGraph.codeGraphId, codeGraphId), eq(knowledgeCodeGraph.serviceId, serviceId))).run();
		return this.getCodeGraphById(serviceId, codeGraphId);
	}
	createWiki(input) {
		const existing = this.db.select().from(knowledgeWiki).where(and(eq(knowledgeWiki.serviceId, input.service_id), eq(knowledgeWiki.teamId, input.team_id), eq(knowledgeWiki.name, input.name), isNull(knowledgeWiki.deletedAt))).get();
		if (existing) return {
			row: this.mapWikiRow(existing),
			existed: true
		};
		const ts = nowIso$1();
		for (let attempt = 0; attempt < ID_RETRY; attempt++) {
			const id = genWikiId();
			try {
				this.db.insert(knowledgeWiki).values({
					wikiId: id,
					serviceId: input.service_id,
					teamId: input.team_id,
					name: input.name,
					sourceType: input.source_type ?? null,
					sourceUrl: input.source_url ?? null,
					ownerUserId: input.owner_user_id ?? null,
					userId: input.user_id ?? null,
					agentId: input.agent_id ?? null,
					taskId: input.task_id ?? null,
					visibility: input.visibility ?? "team",
					status: "draft",
					serviceUrl: input.service_url ?? null,
					version: 0,
					createdAt: ts,
					updatedAt: ts
				}).run();
				const row = this.db.select().from(knowledgeWiki).where(eq(knowledgeWiki.wikiId, id)).get();
				return {
					row: this.mapWikiRow(row),
					existed: false
				};
			} catch (err) {
				const raced = this.db.select().from(knowledgeWiki).where(and(eq(knowledgeWiki.serviceId, input.service_id), eq(knowledgeWiki.teamId, input.team_id), eq(knowledgeWiki.name, input.name), isNull(knowledgeWiki.deletedAt))).get();
				if (raced) return {
					row: this.mapWikiRow(raced),
					existed: true
				};
				if (!isUniqueViolation(err) || attempt === ID_RETRY - 1) throw err;
			}
		}
		throw new Error("createWiki: failed to allocate unique id");
	}
	getWiki(serviceId, teamId, wikiId) {
		const row = this.db.select().from(knowledgeWiki).where(and(eq(knowledgeWiki.wikiId, wikiId), eq(knowledgeWiki.serviceId, serviceId), eq(knowledgeWiki.teamId, teamId))).get();
		return row ? this.mapWikiRow(row) : null;
	}
	/** id-only accessor — STILL scoped by service_id (cross-Memory leak guard, 001 §2.4). */
	getWikiById(serviceId, wikiId) {
		const row = this.db.select().from(knowledgeWiki).where(and(eq(knowledgeWiki.wikiId, wikiId), eq(knowledgeWiki.serviceId, serviceId))).get();
		return row ? this.mapWikiRow(row) : null;
	}
	listWikis(serviceId, teamId, opts) {
		const conditions = [eq(knowledgeWiki.serviceId, serviceId), eq(knowledgeWiki.teamId, teamId)];
		if (opts?.syncStatus) conditions.push(eq(knowledgeWiki.status, opts.syncStatus));
		return this.db.select().from(knowledgeWiki).where(and(...conditions)).orderBy(desc(knowledgeWiki.updatedAt)).limit(opts?.limit ?? 20).offset(opts?.offset ?? 0).all().map((r) => this.mapWikiRow(r));
	}
	countWikis(serviceId, teamId, opts) {
		const conditions = [eq(knowledgeWiki.serviceId, serviceId), eq(knowledgeWiki.teamId, teamId)];
		if (opts?.syncStatus) conditions.push(eq(knowledgeWiki.status, opts.syncStatus));
		return this.db.select({ total: sql`count(*)` }).from(knowledgeWiki).where(and(...conditions)).get()?.total ?? 0;
	}
	/** id-only mutation — scoped by service_id so a foreign tenant cannot mutate. */
	updateWikiStatus(serviceId, wikiId, patch) {
		const set = { updatedAt: nowIso$1() };
		if (patch.status !== void 0) set.status = patch.status;
		if (patch.internal_status !== void 0) set.internalStatus = patch.internal_status;
		if (patch.sync_error !== void 0) set.syncError = patch.sync_error;
		if (patch.page_count !== void 0) set.pageCount = patch.page_count;
		if (patch.last_sync_at !== void 0) set.lastSyncAt = patch.last_sync_at;
		if (patch.service_url !== void 0) set.serviceUrl = patch.service_url;
		if (patch.summary !== void 0) set.summary = patch.summary;
		if (patch.version !== void 0) set.version = patch.version;
		this.db.update(knowledgeWiki).set(set).where(and(eq(knowledgeWiki.wikiId, wikiId), eq(knowledgeWiki.serviceId, serviceId))).run();
	}
	deleteWiki(serviceId, teamId, wikiId) {
		return this.db.delete(knowledgeWiki).where(and(eq(knowledgeWiki.wikiId, wikiId), eq(knowledgeWiki.serviceId, serviceId), eq(knowledgeWiki.teamId, teamId))).run().changes > 0;
	}
	/** Update wiki metadata (name, summary). memory mismatch → null. */
	updateWikiMeta(serviceId, wikiId, patch) {
		const set = { updatedAt: nowIso$1() };
		if (patch.name !== void 0) set.name = patch.name;
		if (patch.summary !== void 0) set.summary = patch.summary;
		if (patch.icon_ref !== void 0) set.iconRef = patch.icon_ref === null ? null : String(patch.icon_ref);
		if (patch.branding_state !== void 0) set.brandingState = patch.branding_state === null ? null : typeof patch.branding_state === "string" ? patch.branding_state : JSON.stringify(patch.branding_state);
		this.db.update(knowledgeWiki).set(set).where(and(eq(knowledgeWiki.wikiId, wikiId), eq(knowledgeWiki.serviceId, serviceId))).run();
		return this.getWikiById(serviceId, wikiId);
	}
	appendWikiAudit(input) {
		this.db.insert(knowledgeWikiAudit).values({
			wikiId: input.asset_id,
			serviceId: input.service_id ?? null,
			version: input.version,
			action: input.action,
			userId: input.user_id ?? null,
			agentId: input.agent_id ?? null,
			detail: input.detail ?? null,
			createdAt: nowIso$1()
		}).run();
	}
	appendCodeGraphAudit(input) {
		this.db.insert(knowledgeCodeGraphAudit).values({
			codeGraphId: input.asset_id,
			serviceId: input.service_id ?? null,
			version: input.version,
			action: input.action,
			userId: input.user_id ?? null,
			agentId: input.agent_id ?? null,
			detail: input.detail ?? null,
			createdAt: nowIso$1()
		}).run();
	}
	listWikiAudit(serviceId, wikiId, limit = 20, offset = 0) {
		return this.db.select().from(knowledgeWikiAudit).where(and(eq(knowledgeWikiAudit.wikiId, wikiId), eq(knowledgeWikiAudit.serviceId, serviceId))).orderBy(desc(knowledgeWikiAudit.version), desc(knowledgeWikiAudit.id)).limit(limit).offset(offset).all().map((r) => ({
			id: r.id,
			service_id: r.serviceId ?? null,
			asset_id: r.wikiId,
			version: r.version,
			action: r.action,
			user_id: r.userId,
			agent_id: r.agentId,
			detail: r.detail,
			created_at: r.createdAt
		}));
	}
	listCodeGraphAudit(serviceId, codeGraphId, limit = 20, offset = 0) {
		return this.db.select().from(knowledgeCodeGraphAudit).where(and(eq(knowledgeCodeGraphAudit.codeGraphId, codeGraphId), eq(knowledgeCodeGraphAudit.serviceId, serviceId))).orderBy(desc(knowledgeCodeGraphAudit.version), desc(knowledgeCodeGraphAudit.id)).limit(limit).offset(offset).all().map((r) => ({
			id: r.id,
			service_id: r.serviceId ?? null,
			asset_id: r.codeGraphId,
			version: r.version,
			action: r.action,
			user_id: r.userId,
			agent_id: r.agentId,
			detail: r.detail,
			created_at: r.createdAt
		}));
	}
	/**
	* Sweep all non-terminal (pending/processing) assets to failed, across all tenants.
	* After restart, in-memory SerialQueue tasks are lost; this makes them visible to control plane.
	* @returns total affected rows (code + wiki combined).
	*/
	markInterruptedAsFailed(reason = "interrupted by restart") {
		const ts = nowIso$1();
		const a = this.db.update(knowledgeCodeGraph).set({
			status: "failed",
			syncError: reason,
			updatedAt: ts
		}).where(sql`status IN ('pending','processing')`).run();
		const b = this.db.update(knowledgeWiki).set({
			status: "failed",
			syncError: reason,
			updatedAt: ts
		}).where(sql`status IN ('pending','processing')`).run();
		return a.changes + b.changes;
	}
	/** All ready code-graphs (with service_id) so module.ts can rebuild per-tenant dirs. */
	listSyncedCodeGraphs() {
		return this.db.select({
			code_graph_id: knowledgeCodeGraph.codeGraphId,
			service_id: knowledgeCodeGraph.serviceId,
			team_id: knowledgeCodeGraph.teamId
		}).from(knowledgeCodeGraph).where(and(eq(knowledgeCodeGraph.status, "ready"), isNull(knowledgeCodeGraph.deletedAt))).all();
	}
	listSyncedWikis() {
		return this.db.select({
			wiki_id: knowledgeWiki.wikiId,
			service_id: knowledgeWiki.serviceId,
			team_id: knowledgeWiki.teamId
		}).from(knowledgeWiki).where(and(eq(knowledgeWiki.status, "ready"), isNull(knowledgeWiki.deletedAt))).all();
	}
	mapCgRow(r) {
		return {
			code_graph_id: r.codeGraphId,
			service_id: r.serviceId,
			team_id: r.teamId,
			repo_name: r.repoName,
			repo_url: r.repoUrl,
			branch: r.branch,
			commit_hash: r.commitHash,
			owner_user_id: r.ownerUserId,
			user_id: r.userId,
			agent_id: r.agentId,
			task_id: r.taskId,
			visibility: r.visibility,
			status: r.status,
			internal_status: r.internalStatus,
			sync_error: r.syncError,
			stats_json: r.statsJson,
			service_url: r.serviceUrl ?? null,
			summary: r.summary ?? null,
			version: r.version,
			last_sync_at: r.lastSyncAt,
			created_at: r.createdAt,
			updated_at: r.updatedAt,
			deleted_at: r.deletedAt ?? null
		};
	}
	mapWikiRow(r) {
		return {
			wiki_id: r.wikiId,
			service_id: r.serviceId,
			team_id: r.teamId,
			name: r.name,
			source_type: r.sourceType,
			source_url: r.sourceUrl,
			owner_user_id: r.ownerUserId,
			user_id: r.userId,
			agent_id: r.agentId,
			task_id: r.taskId,
			visibility: r.visibility,
			status: r.status,
			internal_status: r.internalStatus,
			sync_error: r.syncError,
			page_count: r.pageCount,
			service_url: r.serviceUrl ?? null,
			summary: r.summary ?? null,
			icon_ref: r.iconRef ?? null,
			branding_state: r.brandingState ?? null,
			version: r.version,
			last_sync_at: r.lastSyncAt,
			created_at: r.createdAt,
			updated_at: r.updatedAt,
			deleted_at: r.deletedAt ?? null
		};
	}
	// ---- P12-W20: category / membership / fork CRUD + audit (OpenContracts MIT) ----
	_rawClient() {
		return this.db.$client ?? this.db;
	}
	listCategories(serviceId, teamId, opts = {}) {
		const raw = this._rawClient();
		const rows = raw.prepare(
			"SELECT * FROM wiki_category WHERE (service_id IS NULL OR service_id = ?) AND (team_id IS NULL OR team_id = ?) ORDER BY sort ASC, name ASC"
		).all(serviceId ?? "local", teamId ?? "local");
		const allowedSet = Array.isArray(opts.allowedWikiIds) ? new Set(opts.allowedWikiIds) : null;
		return rows.map((r) => {
			const links = raw.prepare("SELECT wiki_id FROM wiki_category_link WHERE category_id = ?").all(r.id).map((l) => l.wiki_id);
			const visibleLinks = allowedSet ? links.filter((id) => allowedSet.has(id)) : links;
			return { ...r, wiki_ids: visibleLinks, wiki_count: visibleLinks.length };
		});
	}
	createCategory(serviceId, teamId, input = {}) {
		const raw = this._rawClient();
		const name = String(input.name ?? "").trim();
		if (!name) throw Object.assign(new Error("category name is required"), { code: "category_name_required", status: 400 });
		const dup = raw.prepare("SELECT id FROM wiki_category WHERE name = ?").get(name);
		if (dup) throw Object.assign(new Error(`category name already exists: ${name}`), { code: "category_name_conflict", status: 409 });
		const id = input.id ? String(input.id) : "cat-" + randomSuffix();
		const ts = nowIso$1();
		raw.prepare(
			"INSERT INTO wiki_category (id, wiki_id, service_id, team_id, name, sort, icon, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
		).run(id, input.wiki_id ?? null, serviceId ?? "local", teamId ?? "local", name, Number(input.sort ?? 0), input.icon ?? null, input.color ?? null, ts, ts);
		if (input.wiki_id) {
			raw.prepare("INSERT OR IGNORE INTO wiki_category_link (wiki_id, category_id, created_at) VALUES (?, ?, ?)").run(String(input.wiki_id), id, ts);
			this.appendWikiAudit({ asset_id: String(input.wiki_id), service_id: serviceId, version: 0, action: "category_create", detail: `${id}:${name}` });
		}
		return raw.prepare("SELECT * FROM wiki_category WHERE id = ?").get(id);
	}
	updateCategory(serviceId, categoryId, patch = {}) {
		const raw = this._rawClient();
		const existing = raw.prepare("SELECT * FROM wiki_category WHERE id = ?").get(String(categoryId));
		if (!existing) throw Object.assign(new Error("category not found"), { code: "category_not_found", status: 404 });
		const nextName = patch.name !== undefined ? String(patch.name).trim() : existing.name;
		if (!nextName) throw Object.assign(new Error("category name is required"), { code: "category_name_required", status: 400 });
		if (nextName !== existing.name) {
			const dup = raw.prepare("SELECT id FROM wiki_category WHERE name = ? AND id != ?").get(nextName, existing.id);
			if (dup) throw Object.assign(new Error(`category name already exists: ${nextName}`), { code: "category_name_conflict", status: 409 });
		}
		const ts = nowIso$1();
		raw.prepare("UPDATE wiki_category SET name = ?, sort = ?, icon = ?, color = ?, updated_at = ? WHERE id = ?")
			.run(nextName, patch.sort !== undefined ? Number(patch.sort) : existing.sort, patch.icon !== undefined ? patch.icon : existing.icon, patch.color !== undefined ? patch.color : existing.color, ts, existing.id);
		if (existing.wiki_id) {
			this.appendWikiAudit({ asset_id: existing.wiki_id, service_id: serviceId, version: 0, action: "category_update", detail: `${existing.id}:${nextName}` });
		}
		return raw.prepare("SELECT * FROM wiki_category WHERE id = ?").get(existing.id);
	}
	deleteCategory(serviceId, categoryId) {
		const raw = this._rawClient();
		const existing = raw.prepare("SELECT * FROM wiki_category WHERE id = ?").get(String(categoryId));
		if (!existing) throw Object.assign(new Error("category not found"), { code: "category_not_found", status: 404 });
		const ts = nowIso$1();
		raw.exec("BEGIN IMMEDIATE");
		try {
			const links = raw.prepare("SELECT wiki_id FROM wiki_category_link WHERE category_id = ?").all(existing.id);
			raw.prepare("DELETE FROM wiki_category_link WHERE category_id = ?").run(existing.id);
			raw.prepare("DELETE FROM wiki_category WHERE id = ?").run(existing.id);
			for (const l of links) {
				this.appendWikiAudit({ asset_id: l.wiki_id, service_id: serviceId, version: 0, action: "category_delete", detail: existing.id });
			}
			raw.exec("COMMIT");
			return { ok: true, id: existing.id, unlinked_wikis: links.map((l) => l.wiki_id), deleted_at: ts };
		} catch (err) {
			raw.exec("ROLLBACK");
			throw err;
		}
	}
	addMembership(serviceId, input = {}) {
		const raw = this._rawClient();
		const wikiId = String(input.wiki_id ?? "").trim();
		const docId = String(input.doc_id ?? "").trim();
		const mode = input.mode === "follow_latest" ? "follow_latest" : input.mode === "pinned" ? "pinned" : null;
		if (!wikiId || !docId || !mode) {
			throw Object.assign(new Error("wiki_id, doc_id and mode(pinned|follow_latest) are required"), { code: "membership_invalid", status: 400 });
		}
		const id = input.id ? String(input.id) : "mem-" + randomSuffix();
		const ts = nowIso$1();
		const rev = Number(input.revision ?? 1);
		const path = String(input.path ?? docId);
		raw.prepare(
			"INSERT INTO wiki_membership (id, wiki_id, doc_id, revision, mode, path, source_wiki_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
		).run(id, wikiId, docId, rev, mode, path, input.source_wiki_id ?? null, ts, ts);
		this.appendWikiAudit({ asset_id: wikiId, service_id: serviceId, version: rev, action: "membership_add", detail: `${id}:${docId}:${mode}` });
		return raw.prepare("SELECT * FROM wiki_membership WHERE id = ?").get(id);
	}
	moveMembership(serviceId, membershipId, newPath) {
		const raw = this._rawClient();
		const existing = raw.prepare("SELECT * FROM wiki_membership WHERE id = ?").get(String(membershipId));
		if (!existing) throw Object.assign(new Error("membership not found"), { code: "membership_not_found", status: 404 });
		const ts = nowIso$1();
		// Moving/renaming a mount path MUST NOT bump document revision.
		raw.prepare("UPDATE wiki_membership SET path = ?, updated_at = ? WHERE id = ?").run(String(newPath ?? existing.path), ts, existing.id);
		this.appendWikiAudit({ asset_id: existing.wiki_id, service_id: serviceId, version: existing.revision, action: "membership_move", detail: `${existing.id}:${newPath}` });
		return raw.prepare("SELECT * FROM wiki_membership WHERE id = ?").get(existing.id);
	}
	removeMembership(serviceId, membershipId) {
		const raw = this._rawClient();
		const existing = raw.prepare("SELECT * FROM wiki_membership WHERE id = ?").get(String(membershipId));
		if (!existing) throw Object.assign(new Error("membership not found"), { code: "membership_not_found", status: 404 });
		raw.prepare("DELETE FROM wiki_membership WHERE id = ?").run(existing.id);
		this.appendWikiAudit({ asset_id: existing.wiki_id, service_id: serviceId, version: existing.revision, action: "membership_remove", detail: `${existing.id}:${existing.doc_id}` });
		return { ok: true, id: existing.id, doc_id: existing.doc_id, wiki_id: existing.wiki_id };
	}
	listMemberships(wikiId) {
		const raw = this._rawClient();
		const rows = raw.prepare("SELECT * FROM wiki_membership WHERE wiki_id = ? ORDER BY created_at ASC").all(String(wikiId));
		const hasSrcRev = Boolean(raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='source_revision'").get());
		return rows.map((m) => {
			if (m.mode === "pinned") {
				return { ...m, effective_revision: m.revision, latest_revision: m.revision, has_update: false, updates: [] };
			}
			if (!hasSrcRev) {
				return { ...m, effective_revision: m.revision, latest_revision: m.revision, has_update: false, updates: [] };
			}
			const baseName = String(m.path || "").split(/[\\/]/).pop() || "";
			const revs = raw.prepare(
				"SELECT source_key, revision, content_hash, transfer_event, created_at FROM source_revision WHERE status != 'rejected' AND removed_reason IS NULL AND (source_key = ? OR filename = ? OR (? != '' AND filename = ?)) ORDER BY revision ASC, id ASC"
			).all(String(m.doc_id), String(m.doc_id), baseName, baseName);
			if (revs.length === 0) {
				return { ...m, effective_revision: m.revision, latest_revision: m.revision, has_update: false, updates: [] };
			}
			const latest = revs[revs.length - 1];
			const updates = revs.filter((r) => Number(r.revision) > Number(m.revision)).map((r) => ({
				source_key: r.source_key,
				revision: Number(r.revision),
				content_hash: r.content_hash,
				event: r.transfer_event,
				created_at: r.created_at,
			}));
			const effective = Math.max(Number(m.revision), Number(latest.revision));
			return {
				...m,
				effective_revision: effective,
				latest_revision: Number(latest.revision),
				latest_source_key: latest.source_key,
				latest_content_hash: latest.content_hash,
				has_update: updates.length > 0,
				updates,
			};
		});
	}
	syncFollowLatestMemberships(serviceId, input = {}) {
		const raw = this._rawClient();
		const rev = Number(input.revision ?? 0);
		if (!rev || rev < 1) return { updated: [] };
		const keys = [input.doc_id, input.source_key, input.filename].map((v) => String(v ?? "").trim()).filter(Boolean);
		if (keys.length === 0) return { updated: [] };
		const candidates = raw.prepare("SELECT * FROM wiki_membership WHERE mode = 'follow_latest'").all();
		const ts = nowIso$1();
		const updated = [];
		for (const m of candidates) {
			const baseName = String(m.path || "").split(/[\\/]/).pop() || "";
			if (!keys.includes(m.doc_id) && (!baseName || !keys.includes(baseName))) continue;
			if (rev <= Number(m.revision)) continue;
			raw.prepare("UPDATE wiki_membership SET updated_at = ? WHERE id = ?").run(ts, m.id);
			this.appendWikiAudit({
				asset_id: m.wiki_id,
				service_id: serviceId,
				version: rev,
				action: "membership_source_updated",
				detail: `${m.id}:${m.doc_id}:r${m.revision}->r${rev}:${input.content_hash ?? ""}`,
			});
			updated.push({ id: m.id, wiki_id: m.wiki_id, doc_id: m.doc_id, from_revision: Number(m.revision), latest_revision: rev });
		}
		return { updated };
	}
	forkWiki(serviceId, teamId, parentWikiId, opts = {}) {
		const raw = this._rawClient();
		const parent = raw.prepare("SELECT * FROM knowledge_wiki WHERE wiki_id = ? AND service_id = ? AND deleted_at IS NULL").get(String(parentWikiId), serviceId);
		if (!parent) throw Object.assign(new Error("parent wiki not found"), { code: "wiki_not_found", status: 404 });
		const targetName = String(opts.name ?? `${parent.name}-fork-${randomSuffix(4)}`).trim();
		const childWikiId = opts.child_wiki_id ? String(opts.child_wiki_id) : genWikiId();
		const ts = nowIso$1();
		const idMap = { wiki: { [parent.wiki_id]: childWikiId }, memberships: {}, relations: {}, pages: {} };
		const report = { succeeded: [], failed: [], skipped: [] };
		raw.exec("BEGIN IMMEDIATE");
		try {
			raw.prepare(`INSERT INTO knowledge_wiki (
				wiki_id, service_id, team_id, name, source_type, source_url, owner_user_id, user_id,
				agent_id, task_id, visibility, status, internal_status, sync_error, page_count, icon_ref,
				branding_state, version, last_sync_at, created_at, updated_at, deleted_at, service_url, summary
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
				.run(childWikiId, serviceId, teamId ?? parent.team_id, targetName, parent.source_type, parent.source_url,
					opts.owner_user_id ?? parent.owner_user_id, opts.user_id ?? parent.user_id, parent.agent_id, parent.task_id,
					parent.status, parent.internal_status, parent.page_count, parent.icon_ref, parent.branding_state,
					parent.version, parent.last_sync_at, ts, ts, parent.service_url, parent.summary);
			const catLinks = raw.prepare("SELECT category_id FROM wiki_category_link WHERE wiki_id = ?").all(parent.wiki_id);
			for (const cl of catLinks) {
				raw.prepare("INSERT OR IGNORE INTO wiki_category_link (wiki_id, category_id, created_at) VALUES (?, ?, ?)").run(childWikiId, cl.category_id, ts);
			}
			const memberships = raw.prepare("SELECT * FROM wiki_membership WHERE wiki_id = ?").all(parent.wiki_id);
			for (const m of memberships) {
				const newMid = "mem-" + randomSuffix();
				raw.prepare("INSERT INTO wiki_membership (id, wiki_id, doc_id, revision, mode, path, source_wiki_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
					.run(newMid, childWikiId, m.doc_id, m.revision, "pinned", m.path, parent.wiki_id, ts, ts);
				idMap.memberships[m.id] = newMid;
				report.succeeded.push({ kind: "membership", oldId: m.id, newId: newMid });
			}
			const relations = raw.prepare("SELECT * FROM wiki_relation WHERE wiki_id = ?").all(parent.wiki_id);
			for (const rel of relations) {
				const newRid = "rel-" + randomSuffix();
				raw.prepare("INSERT INTO wiki_relation (id, wiki_id, source_path, target_path, relation_type, opposite_of, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
					.run(newRid, childWikiId, rel.source_path, rel.target_path, rel.relation_type, rel.opposite_of, ts);
				idMap.relations[rel.id] = newRid;
				report.succeeded.push({ kind: "relation", oldId: rel.id, newId: newRid });
			}
			if (opts.simulateFail) {
				throw Object.assign(new Error("simulated fork transaction failure"), { code: "fork_simulated_failure", status: 500 });
			}
			const forkId = "fork-" + randomSuffix();
			raw.prepare("INSERT INTO wiki_fork (id, parent_wiki_id, child_wiki_id, id_map, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)")
				.run(forkId, parent.wiki_id, childWikiId, JSON.stringify(idMap), JSON.stringify(report), ts);
			this.appendWikiAudit({ asset_id: childWikiId, service_id: serviceId, version: parent.version, action: "fork", detail: `from:${parent.wiki_id}:${forkId}` });
			raw.exec("COMMIT");
			return {
				fork_id: forkId,
				parent_wiki_id: parent.wiki_id,
				child_wiki_id: childWikiId,
				name: targetName,
				visibility: "private",
				id_map: idMap,
				report,
			};
		} catch (err) {
			raw.exec("ROLLBACK");
			throw err;
		}
	}
};
//#endregion
//#region src/store/serial-queue.ts
var SerialQueue = class {
	name;
	queue = [];
	running = false;
	paused = false;
	idleResolvers = [];
	constructor(name = "unnamed") {
		this.name = name;
	}
	get size() {
		return this.queue.length;
	}
	get pending() {
		return this.running;
	}
	get idle() {
		return this.queue.length === 0 && !this.running;
	}
	add(task) {
		return new Promise((resolve, reject) => {
			this.queue.push({
				task,
				resolve,
				reject
			});
			this.drain();
		});
	}
	pause() {
		this.paused = true;
	}
	start() {
		this.paused = false;
		this.drain();
	}
	onIdle() {
		if (this.queue.length === 0 && !this.running) return Promise.resolve();
		return new Promise((resolve) => {
			this.idleResolvers.push(resolve);
		});
	}
	clear() {
		for (const entry of this.queue) entry.reject(/* @__PURE__ */ new Error("Queue cleared"));
		this.queue = [];
	}
	drain() {
		if (this.running || this.paused || this.queue.length === 0) return;
		const entry = this.queue.shift();
		this.running = true;
		entry.task().then((result) => entry.resolve(result)).catch((err) => entry.reject(err)).finally(() => {
			this.running = false;
			if (this.queue.length === 0) {
				const resolvers = this.idleResolvers;
				this.idleResolvers = [];
				for (const resolve of resolvers) resolve();
			} else this.drain();
		});
	}
};
//#endregion
//#region src/store/build-queue.ts
/**
* BuildQueue — per-asset-key serial execution queue.
*
* Each asset id gets its own SerialQueue → same asset never rebuilds
* concurrently (git/SQLite/files don't conflict).
* enqueue is fire-and-forget; onIdle() for tests / graceful shutdown.
*/
var BuildQueue = class {
	queues = /* @__PURE__ */ new Map();
	/** Enqueue job to this key's serial queue; fire-and-forget. */
	enqueue(key, job) {
		let q = this.queues.get(key);
		if (!q) {
			q = new SerialQueue(key);
			this.queues.set(key, q);
		}
		q.add(job).catch(() => {});
	}
	/** Wait for a key (or all) queue to be idle. Mainly for tests / shutdown. */
	async onIdle(key) {
		if (key) {
			await this.queues.get(key)?.onIdle();
			return;
		}
		await Promise.all([...this.queues.values()].map((q) => q.onIdle()));
	}
};
//#endregion
//#region src/store/llm-binding-store.ts
/**
* LlmBindingStore — per-instance (service_id) LLM routing binding.
*
* Decoupled from IKnowledgeStore: a single small table keyed by service_id that
* tells wiki ingest/summary which LLM endpoint to use for that instance.
*   - mode='proxy' → route through context_proxy with a dedicated knowledge-service
*     user_key so LLM usage is billed per instance.
*   - mode='byo'   → user-supplied OpenAI-compatible endpoint.
*
* No binding (or disabled/incomplete) → behaviour depends on the global LLM_MODE:
*   - LLM_MODE=custom → fall back to the global LLM_* (direct BYO) config.
*   - LLM_MODE=proxy (default) → NO silent direct fallback; an "unconfigured"
*     config is returned so wiki ingest fails loudly (forces the proxy binding
*     chain to actually be verified instead of masking bugs).
*
* Model is NOT stored per-instance — it always comes from the global `LLM_MODEL`
* env (single source of truth, see resolveLlmConfig).
*/
function createLlmBindingStore(db) {
	return {
		get(serviceId) {
			const row = db.select().from(llmBinding).where(eq(llmBinding.serviceId, serviceId)).all()[0];
			return row ? toRow(row) : null;
		},
		listAll() {
			return db.select().from(llmBinding).all().map(toRow);
		},
		upsert(serviceId, input) {
			const now = (/* @__PURE__ */ new Date()).toISOString();
			const existing = this.get(serviceId);
			const apiKey = input.api_key !== void 0 ? input.api_key : existing?.api_key ?? null;
			const values = {
				serviceId,
				mode: input.mode,
				proxyBaseUrl: input.proxy_base_url ?? null,
				apiKey,
				baseUrl: input.base_url ?? null,
				enabled: input.enabled === false ? 0 : 1,
				updatedAt: now
			};
			db.insert(llmBinding).values(values).onConflictDoUpdate({
				target: llmBinding.serviceId,
				set: {
					mode: values.mode,
					proxyBaseUrl: values.proxyBaseUrl,
					apiKey: values.apiKey,
					baseUrl: values.baseUrl,
					enabled: values.enabled,
					updatedAt: values.updatedAt
				}
			}).run();
			return this.get(serviceId);
		},
		status(serviceId) {
			const row = this.get(serviceId);
			if (!row) return {
				bound: false,
				mode: null,
				enabled: false
			};
			return {
				bound: true,
				mode: row.mode,
				enabled: row.enabled
			};
		}
	};
}
function toRow(r) {
	return {
		service_id: r.serviceId,
		mode: r.mode === "byo" ? "byo" : "proxy",
		proxy_base_url: r.proxyBaseUrl ?? null,
		api_key: r.apiKey ?? null,
		base_url: r.baseUrl ?? null,
		enabled: r.enabled !== 0,
		updated_at: r.updatedAt
	};
}
function trimTrailingSlash(url) {
	return url.replace(/\/+$/, "");
}
/**
* Pure resolver: turn a binding (or its absence) into an effective LlmConfig.
* maxTokens/timeoutMs/provider/mode always inherit from the fallback; the binding
* only overrides endpoint/key.
*
* Model always comes from `fallback.model` (= global `LLM_MODEL` env) — no
* per-instance model storage, single source of truth.
*
* proxy mode → baseUrl = {proxy_base_url}/proxy/{service_id}/v1 (so context_proxy
* uses service_id as x-tdai-service-id for auth/verify + per-instance billing).
*
* When there is no usable binding, the global default is decided by fallback.mode:
*   - 'custom' → return the global config as-is (direct BYO).
*   - 'proxy'  → return the global config with baseUrl/apiKey blanked, so
*     createLlmClient throws instead of silently calling a direct endpoint.
*/
function resolveLlmConfig(serviceId, binding, fallback) {
	const globalDefault = () => fallback.mode === "custom" ? fallback : {
		...fallback,
		baseUrl: "",
		apiKey: ""
	};
	if (!binding || !binding.enabled) return globalDefault();
	if (binding.mode === "proxy") {
		if (!binding.proxy_base_url || !binding.api_key) return globalDefault();
		return {
			mode: fallback.mode,
			protocol: fallback.protocol,
			provider: fallback.provider,
			apiKey: binding.api_key,
			model: fallback.model,
			baseUrl: `${trimTrailingSlash(binding.proxy_base_url)}/proxy/${serviceId}/v1`,
			maxTokens: fallback.maxTokens,
			timeoutMs: fallback.timeoutMs,
			stream: fallback.stream
		};
	}
	if (!binding.base_url || !binding.api_key) return globalDefault();
	return {
		mode: fallback.mode,
		protocol: fallback.protocol,
		provider: fallback.provider,
		apiKey: binding.api_key,
		model: fallback.model,
		baseUrl: binding.base_url,
		maxTokens: fallback.maxTokens,
		timeoutMs: fallback.timeoutMs,
		stream: fallback.stream
	};
}
const sshProvider = {
	id: "ssh",
	authMethod: {
		kind: "ssh-key",
		formFields: [],
		buildCredential() {
			throw new Error("ssh-key auth method does not accept user-provided credentials");
		},
		buildCloneUrl(repoUrl) {
			return repoUrl;
		}
	},
	sitePaths: {}
};
//#endregion
//#region src/store/code-graph-service.ts
/**
* CodeGraphService — code-graph 资产的异步编排。
*
* 把 IKnowledgeStore（元数据/状态）+ BuildQueue（后台串行）+ 可注入的
* worker（实际 git clone + codegraph 建图）粘合，实现：
*   - create/sync 立即返回（fire-and-forget），管控轮询 status；
*   - 状态机 pending → processing(cloning/indexing) → ready / failed(+sync_error)；
*   - memory + team 隔离、幂等（同 memory+team+repo+branch 返回已存在）、硬删 + 四类资源清理。
*
* delete 语义（008 / 007 §5.5）：任何状态（含 pending/processing）均可删。
* 用内存 cancelled 标记通知 in-flight worker 中止（不落库、不软删）；worker 在
* 结束前的检查点发现被删则跳过 ready/回调并做幂等清理。清理覆盖四类资源：
* instance pool（内存）→ 元数据行（硬删）→ 磁盘目录（rmSync），分步 try/catch
* 保证任一步失败不影响其余（异常安全 + 幂等）。远端元数据上报本阶段不做。
*
* worker 注入便于单测（无需真实 git/codegraph）；生产实现见 router 装配处。
* 物理目录：{dataRoot}/{service_id}/{team_id}/{code_graph_id}/（001 多租户）。
*/
var CodeGraphService = class {
	store;
	dataRoot;
	worker;
	localWorker;
	queue;
	logger;
	callbackConfig;
	releaseInstance;
	credentialStore;
	codeSourceRegistry;
	/**
	* In-flight delete 标记：delete 命中一个正在排队/执行的资源时置位，
	* worker 在检查点读取以决定中止。仅内存态（同 id 由 SerialQueue 串行 +
	* Node 单线程，读写无并发）。清理收尾后移除。
	*/
	cancelled = /* @__PURE__ */ new Set();
	constructor(opts) {
		this.store = opts.store;
		this.dataRoot = opts.dataRoot;
		this.localWorker = opts.localWorker;
		this.worker = opts.worker;
		this.queue = opts.queue ?? new BuildQueue();
		this.logger = opts.logger;
		this.callbackConfig = opts.callbackConfig;
		this.releaseInstance = opts.releaseInstance;
		this.credentialStore = opts.credentialStore;
		this.codeSourceRegistry = opts.codeSourceRegistry;
	}
	dirFor(serviceId, teamId, codeGraphId) {
		return join$1(this.dataRoot, serviceId, teamId, codeGraphId);
	}
	/**
	* 幂等创建并异步建图。
	* - 已存在（同 memory+team+repo+branch）→ 直接返回已有行，不重复建图。
	* - 新建 → 入库 pending + 后台建图。
	*/
	create(params) {
		const { row, existed } = this.store.createCodeGraph(params);
		if (!existed) {
			const isSshSource = params.credential?.provider_id === "ssh";
			if (params.credential && !isSshSource) {
				if (!this.credentialStore) throw new Error("credential provided but credentialStore is not wired");
				const kind = (this.codeSourceRegistry?.get(params.credential.provider_id)?.authMethod.kind ?? "bearer") === "basic" ? "basic" : "bearer";
				this.credentialStore.put({
					type: "code-graph",
					serviceId: row.service_id,
					resourceId: row.code_graph_id
				}, {
					kind,
					secret: params.credential.secret,
					username: params.credential.username
				}, params.credential.provider_id, params.user_id);
			}
			this.audit(row, "create", `clone ${row.repo_url}@${row.branch}`, params.user_id);
			this.enqueueBuild(row);
		}
		return {
			row,
			existed
		};
	}
	/** Persist service_url for a code-graph. Returns updated row or null. */
	updateServiceUrl(serviceId, codeGraphId, serviceUrl) {
		this.store.updateCodeGraphStatus(serviceId, codeGraphId, { service_url: serviceUrl });
		return this.store.getCodeGraphById(serviceId, codeGraphId);
	}
	/** Update code-graph metadata (repo_name, summary). Returns updated row or null. */
	updateMeta(serviceId, codeGraphId, patch) {
		return this.store.updateCodeGraphMeta(serviceId, codeGraphId, patch);
	}
	/** 重新拉取 + 重建（管控显式触发）。memory/team 不匹配返回 not_found；pending/processing 返回 busy。 */
	sync(serviceId, teamId, codeGraphId, requesterUserId) {
		const row = this.store.getCodeGraph(serviceId, teamId, codeGraphId);
		if (!row) return { kind: "not_found" };
		if (row.status === "pending" || row.status === "processing") return {
			kind: "busy",
			status: row.status,
			step: row.internal_status
		};
		const nextVersion = row.version + 1;
		this.store.updateCodeGraphStatus(serviceId, codeGraphId, {
			status: "pending",
			internal_status: null,
			sync_error: null,
			version: nextVersion
		});
		this.audit({
			...row,
			version: nextVersion
		}, "ingest", "manual sync", requesterUserId);
		const fresh = this.store.getCodeGraph(serviceId, teamId, codeGraphId);
		if (fresh) this.enqueueBuild(fresh);
		return fresh ? {
			kind: "ok",
			row: fresh
		} : { kind: "not_found" };
	}
	/**
	* 本地目录构建：**不拉取**，直接用该资源已有目录的内容重建索引。
	*
	* 与 sync 的差别只有两点：
	*   1. 入队前多一道目录非空校验（缺失/为空 → empty_dir，不入队）
	*   2. 入队时带 `{ fromLocalDir: true }`，runBuild 据此换 localWorker
	*
	* 用途：① 目录内容已就位、只想重建索引；② 把 failed 的资源修复为 ready
	* （成功分支无条件写 ready + 清 sync_error，对原状态无要求，见设计文档 §3.3）。
	*/
	build(serviceId, teamId, codeGraphId, requesterUserId) {
		const row = this.store.getCodeGraph(serviceId, teamId, codeGraphId);
		if (!row) return { kind: "not_found" };
		if (row.status === "pending" || row.status === "processing") return {
			kind: "busy",
			status: row.status,
			step: row.internal_status
		};
		if (!this.isNonEmptyDir(this.dirFor(serviceId, teamId, codeGraphId))) return { kind: "empty_dir" };
		const nextVersion = row.version + 1;
		this.store.updateCodeGraphStatus(serviceId, codeGraphId, {
			status: "pending",
			internal_status: null,
			sync_error: null,
			version: nextVersion
		});
		this.audit({
			...row,
			version: nextVersion
		}, "ingest", "build from local dir", requesterUserId);
		const fresh = this.store.getCodeGraph(serviceId, teamId, codeGraphId);
		if (fresh) this.enqueueBuild(fresh, { fromLocalDir: true });
		return fresh ? {
			kind: "ok",
			row: fresh
		} : { kind: "not_found" };
	}
	/** 目录存在且非空（用于 build 的前置校验）。 */
	isNonEmptyDir(dir) {
		try {
			if (!existsSync$1(dir) || !statSync$1(dir).isDirectory()) return false;
			return readdirSync$1(dir).length > 0;
		} catch {
			return false;
		}
	}
	get(serviceId, teamId, codeGraphId) {
		return this.store.getCodeGraph(serviceId, teamId, codeGraphId);
	}
	/** 按全局唯一 code_graph_id 查询（仍按 service_id 收敛防跨租户）。spec id-only 端点专用。 */
	getById(serviceId, codeGraphId) {
		return this.store.getCodeGraphById(serviceId, codeGraphId);
	}
	list(serviceId, teamId, opts) {
		return this.store.listCodeGraphs(serviceId, teamId, opts);
	}
	count(serviceId, teamId, opts) {
		return this.store.countCodeGraphs(serviceId, teamId, opts);
	}
	/**
	* 删除 code-graph（008 / 007 §5.5）。任何状态均可删（含 pending/processing）。
	* memory/team 不匹配返回 false；否则硬删 + 四类资源清理，返回 true。
	*
	* 若资源正在排队/执行（pending/processing），先置 cancelled 标记通知 worker
	* 在检查点中止；随后立即硬删 + 清理（不等 worker）。worker 结束前重查发现
	* 已删则跳过 ready/回调并再做一次幂等清理，无残留。
	*/
	delete(serviceId, teamId, codeGraphId) {
		const row = this.store.getCodeGraph(serviceId, teamId, codeGraphId);
		if (!row) return false;
		if (row.status === "pending" || row.status === "processing") this.cancelled.add(codeGraphId);
		this.audit(row, "delete", null);
		this.cleanupResources(serviceId, teamId, codeGraphId);
		return true;
	}
	/**
	* 四类资源幂等清理（顺序：先释放内存/连接，再删盘）。
	* 每步独立 try/catch —— 任一步失败不影响其余，保证异常安全。
	*   1. instance pool（内存）：releaseInstance（pool.delete + closeIndex）
	*   2. 元数据行：硬删（命中 0 行也安全，支持 worker + delete 双重清理）
	*   3. 磁盘目录：rmSync recursive+force（幂等）
	* BuildQueue 排队任务由 runBuild 入口检查 cancelled/行存在性跳过，无需在此处理。
	*/
	cleanupResources(serviceId, teamId, codeGraphId) {
		try {
			this.releaseInstance?.(codeGraphId);
		} catch (err) {
			this.logger?.warn?.(`[code-graph] release instance failed ${codeGraphId}: ${String(err)}`);
		}
		try {
			this.store.deleteCodeGraph(serviceId, teamId, codeGraphId);
		} catch (err) {
			this.logger?.warn?.(`[code-graph] hard-delete row failed ${codeGraphId}: ${String(err)}`);
		}
		try {
			rmSync(this.dirFor(serviceId, teamId, codeGraphId), {
				recursive: true,
				force: true
			});
		} catch (err) {
			this.logger?.warn?.(`[code-graph] rm dir failed ${codeGraphId}: ${String(err)}`);
		}
	}
	/**
	* worker 检查点：资源是否已被删除（cancelled 标记命中，或行已不在库）。
	* 双判据覆盖：①delete 发生在 worker 运行中（cancelled）；②delete 已完成
	* 且行被硬删（getById → null）。任一即视为已删。
	*/
	isDeleted(serviceId, codeGraphId) {
		return this.cancelled.has(codeGraphId) || this.store.getCodeGraphById(serviceId, codeGraphId) === null;
	}
	/** 写一条 code-graph 审计记录。失败不阻断主流程。 */
	audit(row, action, detail, requesterUserId) {
		try {
			this.store.appendCodeGraphAudit({
				service_id: row.service_id,
				asset_id: row.code_graph_id,
				version: row.version,
				action,
				user_id: requesterUserId ?? row.user_id,
				agent_id: row.agent_id,
				detail
			});
		} catch (err) {
			this.logger?.warn?.(`[code-graph] audit ${action} failed: ${String(err)}`);
		}
	}
	enqueueBuild(row, opts) {
		this.queue.enqueue(row.code_graph_id, () => this.runBuild(row.service_id, row.code_graph_id, row.team_id, row.repo_url, row.branch, row.owner_user_id ?? row.user_id ?? void 0, opts));
	}
	async runBuild(serviceId, codeGraphId, teamId, repoUrl, branch, ownerUserId, opts) {
		if (this.isDeleted(serviceId, codeGraphId)) {
			this.finishCancelled(serviceId, teamId, codeGraphId);
			return;
		}
		const fromLocalDir = opts?.fromLocalDir === true;
		this.store.updateCodeGraphStatus(serviceId, codeGraphId, {
			status: "processing",
			internal_status: fromLocalDir ? "indexing" : "cloning",
			sync_error: null
		});
		const worker = fromLocalDir ? this.localWorker ?? this.worker : this.worker;
		try {
			const result = await worker({
				codeGraphId,
				serviceId,
				teamId,
				repoUrl,
				branch,
				dir: this.dirFor(serviceId, teamId, codeGraphId),
				setInternalStatus: (s) => this.store.updateCodeGraphStatus(serviceId, codeGraphId, {
					status: "processing",
					internal_status: s
				}),
				ownerUserId
			});
			if (this.isDeleted(serviceId, codeGraphId)) {
				this.finishCancelled(serviceId, teamId, codeGraphId);
				return;
			}
			this.store.updateCodeGraphStatus(serviceId, codeGraphId, {
				status: "ready",
				internal_status: null,
				sync_error: null,
				commit_hash: result.commitHash ?? null,
				stats_json: result.stats ? JSON.stringify(result.stats) : null,
				last_sync_at: (/* @__PURE__ */ new Date()).toISOString()
			});
			const synced = this.store.getCodeGraphById(serviceId, codeGraphId);
			if (synced) this.audit(synced, "ready", result.stats ? JSON.stringify(result.stats) : null);
			this.logger?.info?.(`[code-graph] ${codeGraphId} ready`);
			await this.onBuildComplete(synced, "ready", null, result.stats ?? null);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (this.isDeleted(serviceId, codeGraphId)) {
				this.finishCancelled(serviceId, teamId, codeGraphId);
				return;
			}
			this.store.updateCodeGraphStatus(serviceId, codeGraphId, {
				status: "failed",
				internal_status: null,
				sync_error: msg.slice(0, 500)
			});
			const failed = this.store.getCodeGraphById(serviceId, codeGraphId);
			if (failed) this.audit(failed, "failed", msg.slice(0, 500));
			this.logger?.warn?.(`[code-graph] ${codeGraphId} failed: ${msg}`);
			await this.onBuildComplete(failed, "failed", msg, null);
		}
	}
	/**
	* worker 检查点判定“已删”后的收尾：幂等清理 worker 可能刚写下的盘/句柄，
	* 并移除 cancelled 标记（该 id 的 worker 到此结束，标记使命完成）。
	*/
	finishCancelled(serviceId, teamId, codeGraphId) {
		this.cleanupResources(serviceId, teamId, codeGraphId);
		this.cancelled.delete(codeGraphId);
		this.logger?.info?.(`[code-graph] ${codeGraphId} build aborted (deleted during processing)`);
	}
	/**
	* Post-build hook: generate summary (if synced) and callback TMC.
	* Never throws — runs after the main build is already committed.
	*/
	async onBuildComplete(row, status, errorMsg, stats) {
		if (!row || !this.callbackConfig) return;
		let summary = null;
		if (status === "ready") {
			const { generateCodeGraphSummary } = await import("./callback-JRJZ9NfS.mjs").then((n) => n.n);
			summary = generateCodeGraphSummary(row.repo_name || row.repo_url, row.branch, stats);
			if (summary) this.store.updateCodeGraphStatus(row.service_id, row.code_graph_id, { summary });
		}
		const { callbackTMC } = await import("./callback-JRJZ9NfS.mjs").then((n) => n.n);
		await callbackTMC({
			knowledge_id: row.code_graph_id,
			service_id: row.service_id,
			type: "code-graph",
			status,
			summary,
			sync_error: errorMsg?.slice(0, 500) ?? null,
			timestamp: (/* @__PURE__ */ new Date()).toISOString()
		}, this.callbackConfig);
	}
	/** 等待后台任务完成（测试 / 停机）。 */
	async onIdle(codeGraphId) {
		await this.queue.onIdle(codeGraphId);
	}
};
//#endregion
//#region node_modules/lru-cache/dist/esm/node/index.min.js
var S = channel("lru-cache:metrics"), W = tracingChannel("lru-cache");
var L = typeof performance == "object" && performance && typeof performance.now == "function" ? performance : Date;
var R = () => S.hasSubscribers || W.hasSubscribers, U = /* @__PURE__ */ new Set(), M = typeof process == "object" && process ? process : {}, k = (d, e, t, i) => {
	typeof M.emitWarning == "function" ? M.emitWarning(d, e, t, i) : console.error(`[${t}] ${e}: ${d}`);
}, H = (d) => !U.has(d);
var T = (d) => !!d && d === Math.floor(d) && d > 0 && isFinite(d), j = (d) => T(d) ? d <= Math.pow(2, 8) ? Uint8Array : d <= Math.pow(2, 16) ? Uint16Array : d <= Math.pow(2, 32) ? Uint32Array : d <= Number.MAX_SAFE_INTEGER ? O : null : null, O = class extends Array {
	constructor(e) {
		super(e), this.fill(0);
	}
}, x = class d {
	heap;
	length;
	static #o = !1;
	static create(e) {
		let t = j(e);
		if (!t) return [];
		d.#o = !0;
		let i = new d(e, t);
		return d.#o = !1, i;
	}
	constructor(e, t) {
		if (!d.#o) throw new TypeError("instantiate Stack using Stack.create(n)");
		this.heap = new t(e), this.length = 0;
	}
	push(e) {
		this.heap[this.length++] = e;
	}
	pop() {
		return this.heap[--this.length];
	}
}, I = class d {
	#o;
	#c;
	#S;
	#O;
	#w;
	#M;
	#I;
	#m;
	get perf() {
		return this.#m;
	}
	ttl;
	ttlResolution;
	ttlAutopurge;
	updateAgeOnGet;
	updateAgeOnHas;
	allowStale;
	noDisposeOnSet;
	noUpdateTTL;
	maxEntrySize;
	sizeCalculation;
	noDeleteOnFetchRejection;
	noDeleteOnStaleGet;
	allowStaleOnFetchAbort;
	allowStaleOnFetchRejection;
	ignoreFetchAbort;
	backgroundFetchSize;
	#n;
	#b;
	#s;
	#i;
	#t;
	#l;
	#u;
	#a;
	#h;
	#y;
	#r;
	#_;
	#F;
	#d;
	#g;
	#T;
	#U;
	#f;
	#D;
	static unsafeExposeInternals(e) {
		return {
			starts: e.#F,
			ttls: e.#d,
			autopurgeTimers: e.#g,
			sizes: e.#_,
			keyMap: e.#s,
			keyList: e.#i,
			valList: e.#t,
			next: e.#l,
			prev: e.#u,
			get head() {
				return e.#a;
			},
			get tail() {
				return e.#h;
			},
			free: e.#y,
			isBackgroundFetch: (t) => e.#e(t),
			backgroundFetch: (t, i, s, n) => e.#P(t, i, s, n),
			moveToTail: (t) => e.#L(t),
			indexes: (t) => e.#A(t),
			rindexes: (t) => e.#z(t),
			isStale: (t) => e.#p(t)
		};
	}
	get max() {
		return this.#o;
	}
	get maxSize() {
		return this.#c;
	}
	get calculatedSize() {
		return this.#b;
	}
	get size() {
		return this.#n;
	}
	get fetchMethod() {
		return this.#M;
	}
	get memoMethod() {
		return this.#I;
	}
	get dispose() {
		return this.#S;
	}
	get onInsert() {
		return this.#O;
	}
	get disposeAfter() {
		return this.#w;
	}
	constructor(e) {
		let { max: t = 0, ttl: i, ttlResolution: s = 1, ttlAutopurge: n, updateAgeOnGet: o, updateAgeOnHas: l, allowStale: h, dispose: r, onInsert: c, disposeAfter: m, noDisposeOnSet: _, noUpdateTTL: u, maxSize: g = 0, maxEntrySize: f = 0, sizeCalculation: y, fetchMethod: a, memoMethod: w, noDeleteOnFetchRejection: F, noDeleteOnStaleGet: b, allowStaleOnFetchRejection: p, allowStaleOnFetchAbort: A, ignoreFetchAbort: z, backgroundFetchSize: C = 1, perf: E } = e;
		if (this.backgroundFetchSize = C, E !== void 0 && typeof E?.now != "function") throw new TypeError("perf option must have a now() method if specified");
		if (this.#m = E ?? L, t !== 0 && !T(t)) throw new TypeError("max option must be a nonnegative integer");
		let v = t ? j(t) : Array;
		if (!v) throw new Error("invalid max value: " + t);
		if (this.#o = t, this.#c = g, this.maxEntrySize = f || this.#c, this.sizeCalculation = y, this.sizeCalculation) {
			if (!this.#c && !this.maxEntrySize) throw new TypeError("cannot set sizeCalculation without setting maxSize or maxEntrySize");
			if (typeof this.sizeCalculation != "function") throw new TypeError("sizeCalculation set to non-function");
		}
		if (w !== void 0 && typeof w != "function") throw new TypeError("memoMethod must be a function if defined");
		if (this.#I = w, a !== void 0 && typeof a != "function") throw new TypeError("fetchMethod must be a function if specified");
		if (this.#M = a, this.#U = !!a, this.#s = /* @__PURE__ */ new Map(), this.#i = Array.from({ length: t }).fill(void 0), this.#t = Array.from({ length: t }).fill(void 0), this.#l = new v(t), this.#u = new v(t), this.#a = 0, this.#h = 0, this.#y = x.create(t), this.#n = 0, this.#b = 0, typeof r == "function" && (this.#S = r), typeof c == "function" && (this.#O = c), typeof m == "function" ? (this.#w = m, this.#r = []) : (this.#w = void 0, this.#r = void 0), this.#T = !!this.#S, this.#D = !!this.#O, this.#f = !!this.#w, this.noDisposeOnSet = !!_, this.noUpdateTTL = !!u, this.noDeleteOnFetchRejection = !!F, this.allowStaleOnFetchRejection = !!p, this.allowStaleOnFetchAbort = !!A, this.ignoreFetchAbort = !!z, this.maxEntrySize !== 0) {
			if (this.#c !== 0 && !T(this.#c)) throw new TypeError("maxSize must be a positive integer if specified");
			if (!T(this.maxEntrySize)) throw new TypeError("maxEntrySize must be a positive integer if specified");
			this.#X();
		}
		if (this.allowStale = !!h, this.noDeleteOnStaleGet = !!b, this.updateAgeOnGet = !!o, this.updateAgeOnHas = !!l, this.ttlResolution = T(s) || s === 0 ? s : 1, this.ttlAutopurge = !!n, this.ttl = i || 0, this.ttl) {
			if (!T(this.ttl)) throw new TypeError("ttl must be a positive integer if specified");
			this.#k();
		}
		if (this.#o === 0 && this.ttl === 0 && this.#c === 0) throw new TypeError("At least one of max, maxSize, or ttl is required");
		if (!this.ttlAutopurge && !this.#o && !this.#c) {
			let D = "LRU_CACHE_UNBOUNDED";
			H(D) && (U.add(D), k("TTL caching without ttlAutopurge, max, or maxSize can result in unbounded memory consumption.", "UnboundedCacheWarning", D, d));
		}
	}
	getRemainingTTL(e) {
		return this.#s.has(e) ? Infinity : 0;
	}
	#k() {
		let e = new O(this.#o), t = new O(this.#o);
		this.#d = e, this.#F = t;
		let i = this.ttlAutopurge ? Array.from({ length: this.#o }) : void 0;
		this.#g = i, this.#H = (h, r, c = this.#m.now()) => {
			t[h] = r !== 0 ? c : 0, e[h] = r, s(h, r);
		}, this.#R = (h) => {
			t[h] = e[h] !== 0 ? this.#m.now() : 0, s(h, e[h]);
		};
		let s = this.ttlAutopurge ? (h, r) => {
			if (i?.[h] && (clearTimeout(i[h]), i[h] = void 0), r && r !== 0 && i) {
				let c = setTimeout(() => {
					this.#p(h) ? (this.#E(this.#i[h], "expire"), i[h] = void 0) : s(h, l(h));
				}, r + 1);
				c.unref && c.unref(), i[h] = c;
			}
		} : () => {};
		this.#v = (h, r) => {
			if (e[r]) {
				let c = e[r], m = t[r];
				if (!c || !m) return;
				h.ttl = c, h.start = m, h.now = n || o();
				h.remainingTTL = c - (h.now - m);
			}
		};
		let n = 0, o = () => {
			let h = this.#m.now();
			if (this.ttlResolution > 0) {
				n = h;
				let r = setTimeout(() => n = 0, this.ttlResolution);
				r.unref && r.unref();
			}
			return h;
		};
		this.getRemainingTTL = (h) => {
			let r = this.#s.get(h);
			return r === void 0 ? 0 : l(r);
		};
		let l = (h) => {
			let r = e[h], c = t[h];
			if (!r || !c) return Infinity;
			return r - ((n || o()) - c);
		};
		this.#p = (h) => {
			let r = t[h], c = e[h];
			return !!c && !!r && (n || o()) - r > c;
		};
	}
	#R = () => {};
	#v = () => {};
	#H = () => {};
	#p = () => !1;
	#X() {
		let e = new O(this.#o);
		this.#b = 0, this.#_ = e, this.#x = (t) => {
			this.#b -= e[t], e[t] = 0;
		}, this.#N = (t, i, s, n) => {
			if (!T(s)) {
				if (this.#e(i)) return this.backgroundFetchSize;
				if (n) {
					if (typeof n != "function") throw new TypeError("sizeCalculation must be a function");
					if (s = n(i, t), !T(s)) throw new TypeError("sizeCalculation return invalid (expect positive integer)");
				} else throw new TypeError("invalid size value (must be positive integer). When maxSize or maxEntrySize is used, sizeCalculation or size must be set.");
			}
			return s;
		}, this.#j = (t, i, s) => {
			if (e[t] = i, this.#c) {
				let n = this.#c - e[t];
				for (; this.#b > n;) this.#G(!0);
			}
			this.#b += e[t], s && (s.entrySize = i, s.totalCalculatedSize = this.#b);
		};
	}
	#x = (e) => {};
	#j = (e, t, i) => {};
	#N = (e, t, i, s) => {
		if (i || s) throw new TypeError("cannot set size without setting maxSize or maxEntrySize on cache");
		return 0;
	};
	*#A({ allowStale: e = this.allowStale } = {}) {
		if (this.#n) for (let t = this.#h; this.#V(t) && ((e || !this.#p(t)) && (yield t), t !== this.#a);) t = this.#u[t];
	}
	*#z({ allowStale: e = this.allowStale } = {}) {
		if (this.#n) for (let t = this.#a; this.#V(t) && ((e || !this.#p(t)) && (yield t), t !== this.#h);) t = this.#l[t];
	}
	#V(e) {
		return e !== void 0 && this.#s.get(this.#i[e]) === e;
	}
	*entries() {
		for (let e of this.#A()) this.#t[e] !== void 0 && this.#i[e] !== void 0 && !this.#e(this.#t[e]) && (yield [this.#i[e], this.#t[e]]);
	}
	*rentries() {
		for (let e of this.#z()) this.#t[e] !== void 0 && this.#i[e] !== void 0 && !this.#e(this.#t[e]) && (yield [this.#i[e], this.#t[e]]);
	}
	*keys() {
		for (let e of this.#A()) {
			let t = this.#i[e];
			t !== void 0 && !this.#e(this.#t[e]) && (yield t);
		}
	}
	*rkeys() {
		for (let e of this.#z()) {
			let t = this.#i[e];
			t !== void 0 && !this.#e(this.#t[e]) && (yield t);
		}
	}
	*values() {
		for (let e of this.#A()) this.#t[e] !== void 0 && !this.#e(this.#t[e]) && (yield this.#t[e]);
	}
	*rvalues() {
		for (let e of this.#z()) this.#t[e] !== void 0 && !this.#e(this.#t[e]) && (yield this.#t[e]);
	}
	[Symbol.iterator]() {
		return this.entries();
	}
	[Symbol.toStringTag] = "LRUCache";
	find(e, t = {}) {
		for (let i of this.#A()) {
			let s = this.#t[i], n = this.#e(s) ? s.__staleWhileFetching : s;
			if (n !== void 0 && e(n, this.#i[i], this)) return this.#C(this.#i[i], t);
		}
	}
	forEach(e, t = this) {
		for (let i of this.#A()) {
			let s = this.#t[i], n = this.#e(s) ? s.__staleWhileFetching : s;
			n !== void 0 && e.call(t, n, this.#i[i], this);
		}
	}
	rforEach(e, t = this) {
		for (let i of this.#z()) {
			let s = this.#t[i], n = this.#e(s) ? s.__staleWhileFetching : s;
			n !== void 0 && e.call(t, n, this.#i[i], this);
		}
	}
	purgeStale() {
		let e = !1;
		for (let t of this.#z({ allowStale: !0 })) this.#p(t) && (this.#E(this.#i[t], "expire"), e = !0);
		return e;
	}
	info(e) {
		let t = this.#s.get(e);
		if (t === void 0) return;
		let i = this.#t[t], s = this.#e(i) ? i.__staleWhileFetching : i;
		if (s === void 0) return;
		let n = { value: s };
		if (this.#d && this.#F) {
			let o = this.#d[t], l = this.#F[t];
			if (o && l) n.ttl = o - (this.#m.now() - l), n.start = Date.now();
		}
		return this.#_ && (n.size = this.#_[t]), n;
	}
	dump() {
		let e = [];
		for (let t of this.#A({ allowStale: !0 })) {
			let i = this.#i[t], s = this.#t[t], n = this.#e(s) ? s.__staleWhileFetching : s;
			if (n === void 0 || i === void 0) continue;
			let o = { value: n };
			if (this.#d && this.#F) {
				o.ttl = this.#d[t];
				let l = this.#m.now() - this.#F[t];
				o.start = Math.floor(Date.now() - l);
			}
			this.#_ && (o.size = this.#_[t]), e.unshift([i, o]);
		}
		return e;
	}
	load(e) {
		this.clear();
		for (let [t, i] of e) {
			if (i.start) {
				let s = Date.now() - i.start;
				i.start = this.#m.now() - s;
			}
			this.#W(t, i.value, i);
		}
	}
	set(e, t, i = {}) {
		let { status: s = S.hasSubscribers ? {} : void 0 } = i;
		i.status = s, s && (s.op = "set", s.key = e, t !== void 0 && (s.value = t), s.cache = this);
		let n = this.#W(e, t, i);
		return s && S.hasSubscribers && S.publish(s), n;
	}
	#W(e, t, i, s) {
		let { ttl: n = this.ttl, start: o, noDisposeOnSet: l = this.noDisposeOnSet, sizeCalculation: h = this.sizeCalculation, status: r } = i, c = this.#e(t);
		if (t === void 0) return r && (r.set = "deleted"), this.delete(e), this;
		let { noUpdateTTL: m = this.noUpdateTTL } = i;
		r && !c && (r.value = t);
		let _ = this.#N(e, t, i.size || 0, h, r);
		if (this.maxEntrySize && _ > this.maxEntrySize) return this.#E(e, "set"), r && (r.set = "miss", r.maxEntrySizeExceeded = !0), this;
		let u = this.#n === 0 ? void 0 : this.#s.get(e);
		if (u === void 0) u = this.#n === 0 ? this.#h : this.#y.length !== 0 ? this.#y.pop() : this.#n === this.#o ? this.#G(!1) : this.#n, this.#i[u] = e, this.#t[u] = t, this.#s.set(e, u), this.#l[this.#h] = u, this.#u[u] = this.#h, this.#h = u, this.#n++, this.#j(u, _, r), r && (r.set = "add"), m = !1, this.#D && !c && this.#O?.(t, e, "add");
		else {
			this.#L(u);
			let g = this.#t[u];
			if (t !== g) {
				if (!l) if (this.#e(g)) {
					g !== s && g.__abortController.abort(/* @__PURE__ */ new Error("replaced"));
					let { __staleWhileFetching: f } = g;
					f !== void 0 && f !== t && (this.#T && this.#S?.(f, e, "set"), this.#f && this.#r?.push([
						f,
						e,
						"set"
					]));
				} else this.#T && this.#S?.(g, e, "set"), this.#f && this.#r?.push([
					g,
					e,
					"set"
				]);
				if (this.#x(u), this.#j(u, _, r), this.#t[u] = t, !c) {
					let f = g && this.#e(g) ? g.__staleWhileFetching : g, y = f === void 0 ? "add" : t !== f ? "replace" : "update";
					r && (r.set = y, f !== void 0 && (r.oldValue = f)), this.#D && this.onInsert?.(t, e, y);
				}
			} else c || (r && (r.set = "update"), this.#D && this.onInsert?.(t, e, "update"));
		}
		if (n !== 0 && !this.#d && this.#k(), this.#d && (m || this.#H(u, n, o), r && this.#v(r, u)), !l && this.#f && this.#r) {
			let g = this.#r, f;
			for (; f = g?.shift();) this.#w?.(...f);
		}
		return this;
	}
	pop() {
		try {
			for (; this.#n;) {
				let e = this.#t[this.#a];
				if (this.#G(!0), this.#e(e)) {
					if (e.__staleWhileFetching) return e.__staleWhileFetching;
				} else if (e !== void 0) return e;
			}
		} finally {
			if (this.#f && this.#r) {
				let e = this.#r, t;
				for (; t = e?.shift();) this.#w?.(...t);
			}
		}
	}
	#G(e) {
		let t = this.#a, i = this.#i[t], s = this.#t[t], n = this.#e(s);
		n && s.__abortController.abort(/* @__PURE__ */ new Error("evicted"));
		let o = n ? s.__staleWhileFetching : s;
		return (this.#T || this.#f) && o !== void 0 && (this.#T && this.#S?.(o, i, "evict"), this.#f && this.#r?.push([
			o,
			i,
			"evict"
		])), this.#x(t), this.#g?.[t] && (clearTimeout(this.#g[t]), this.#g[t] = void 0), e && (this.#i[t] = void 0, this.#t[t] = void 0, this.#y.push(t)), this.#n === 1 ? (this.#a = this.#h = 0, this.#y.length = 0) : this.#a = this.#l[t], this.#s.delete(i), this.#n--, t;
	}
	has(e, t = {}) {
		let { status: i = S.hasSubscribers ? {} : void 0 } = t;
		t.status = i, i && (i.op = "has", i.key = e, i.cache = this);
		let s = this.#Y(e, t);
		return S.hasSubscribers && S.publish(i), s;
	}
	#Y(e, t = {}) {
		let { updateAgeOnHas: i = this.updateAgeOnHas, status: s } = t, n = this.#s.get(e);
		if (n !== void 0) {
			let o = this.#t[n];
			if (this.#e(o) && o.__staleWhileFetching === void 0) return !1;
			if (this.#p(n)) s && (s.has = "stale", this.#v(s, n));
			else return i && this.#R(n), s && (s.has = "hit", this.#v(s, n)), !0;
		} else s && (s.has = "miss");
		return !1;
	}
	peek(e, t = {}) {
		let { status: i = R() ? {} : void 0 } = t;
		i && (i.op = "peek", i.key = e, i.cache = this), t.status = i;
		let s = this.#J(e, t);
		return S.hasSubscribers && S.publish(i), s;
	}
	#J(e, t) {
		let { status: i, allowStale: s = this.allowStale } = t, n = this.#s.get(e);
		if (n === void 0 || !s && this.#p(n)) {
			i && (i.peek = n === void 0 ? "miss" : "stale");
			return;
		}
		let o = this.#t[n], l = this.#e(o) ? o.__staleWhileFetching : o;
		return i && (l !== void 0 ? (i.peek = "hit", i.value = l) : i.peek = "miss"), l;
	}
	#P(e, t, i, s) {
		let n = t === void 0 ? void 0 : this.#t[t];
		if (this.#e(n)) return n;
		let o = new AbortController(), { signal: l } = i;
		l?.addEventListener("abort", () => o.abort(l.reason), { signal: o.signal });
		let h = {
			signal: o.signal,
			options: i,
			context: s
		}, r = (f, y = !1) => {
			let { aborted: a } = o.signal, w = i.ignoreFetchAbort && f !== void 0, F = i.ignoreFetchAbort || !!(i.allowStaleOnFetchAbort && f !== void 0);
			if (i.status && (a && !y ? (i.status.fetchAborted = !0, i.status.fetchError = o.signal.reason, w && (i.status.fetchAbortIgnored = !0)) : i.status.fetchResolved = !0), a && !w && !y) return m(o.signal.reason, F);
			let b = u, p = this.#t[t];
			return (p === u || p === void 0 && w && y) && (f === void 0 ? b.__staleWhileFetching !== void 0 ? this.#t[t] = b.__staleWhileFetching : this.#E(e, "fetch") : (i.status && (i.status.fetchUpdated = !0), this.#W(e, f, h.options, b))), f;
		}, c = (f) => (i.status && (i.status.fetchRejected = !0, i.status.fetchError = f), m(f, !1)), m = (f, y) => {
			let { aborted: a } = o.signal, w = a && i.allowStaleOnFetchAbort, F = w || i.allowStaleOnFetchRejection, b = F || i.noDeleteOnFetchRejection, p = u;
			if (this.#t[t] === u && (!b || !y && p.__staleWhileFetching === void 0 ? this.#E(e, "fetch") : w || (this.#t[t] = p.__staleWhileFetching)), F) return i.status && p.__staleWhileFetching !== void 0 && (i.status.returnedStale = !0), p.__staleWhileFetching;
			if (p.__returned === p) throw f;
		}, _ = (f, y) => {
			let a = this.#M?.(e, n, h);
			o.signal.addEventListener("abort", () => {
				(!i.ignoreFetchAbort || i.allowStaleOnFetchAbort) && (f(void 0), i.allowStaleOnFetchAbort && (f = (w) => r(w, !0)));
			}), a && a instanceof Promise ? a.then((w) => f(w === void 0 ? void 0 : w), y) : a !== void 0 && f(a);
		};
		i.status && (i.status.fetchDispatched = !0);
		let u = new Promise(_).then(r, c), g = Object.assign(u, {
			__abortController: o,
			__staleWhileFetching: n,
			__returned: void 0
		});
		return t === void 0 ? (this.#W(e, g, {
			...h.options,
			status: void 0
		}), t = this.#s.get(e)) : this.#t[t] = g, g;
	}
	#e(e) {
		if (!this.#U) return !1;
		let t = e;
		return !!t && t instanceof Promise && t.hasOwnProperty("__staleWhileFetching") && t.__abortController instanceof AbortController;
	}
	fetch(e, t = {}) {
		let i = W.hasSubscribers, { status: s = R() ? {} : void 0 } = t;
		t.status = s, s && t.context && (s.context = t.context);
		let n = this.#B(e, t);
		return s && i && (s.trace = !0, W.tracePromise(() => n, s).catch(() => {})), n;
	}
	async #B(e, t = {}) {
		let { allowStale: i = this.allowStale, updateAgeOnGet: s = this.updateAgeOnGet, noDeleteOnStaleGet: n = this.noDeleteOnStaleGet, ttl: o = this.ttl, noDisposeOnSet: l = this.noDisposeOnSet, size: h = 0, sizeCalculation: r = this.sizeCalculation, noUpdateTTL: c = this.noUpdateTTL, noDeleteOnFetchRejection: m = this.noDeleteOnFetchRejection, allowStaleOnFetchRejection: _ = this.allowStaleOnFetchRejection, ignoreFetchAbort: u = this.ignoreFetchAbort, allowStaleOnFetchAbort: g = this.allowStaleOnFetchAbort, context: f, forceRefresh: y = !1, status: a, signal: w } = t;
		if (a && (a.op = "fetch", a.key = e, y && (a.forceRefresh = !0), a.cache = this), !this.#U) return a && (a.fetch = "get"), this.#C(e, {
			allowStale: i,
			updateAgeOnGet: s,
			noDeleteOnStaleGet: n,
			status: a
		});
		let F = {
			allowStale: i,
			updateAgeOnGet: s,
			noDeleteOnStaleGet: n,
			ttl: o,
			noDisposeOnSet: l,
			size: h,
			sizeCalculation: r,
			noUpdateTTL: c,
			noDeleteOnFetchRejection: m,
			allowStaleOnFetchRejection: _,
			allowStaleOnFetchAbort: g,
			ignoreFetchAbort: u,
			status: a,
			signal: w
		}, b = this.#s.get(e);
		if (b === void 0) {
			a && (a.fetch = "miss");
			let p = this.#P(e, b, F, f);
			return p.__returned = p;
		} else {
			let p = this.#t[b];
			if (this.#e(p)) {
				let v = i && p.__staleWhileFetching !== void 0;
				return a && (a.fetch = "inflight", v && (a.returnedStale = !0)), v ? p.__staleWhileFetching : p.__returned = p;
			}
			let A = this.#p(b);
			if (!y && !A) return a && (a.fetch = "hit"), this.#L(b), s && this.#R(b), a && this.#v(a, b), p;
			let z = this.#P(e, b, F, f), E = z.__staleWhileFetching !== void 0 && i;
			return a && (a.fetch = A ? "stale" : "refresh", E && A && (a.returnedStale = !0)), E ? z.__staleWhileFetching : z.__returned = z;
		}
	}
	forceFetch(e, t = {}) {
		let i = W.hasSubscribers, { status: s = R() ? {} : void 0 } = t;
		t.status = s, s && t.context && (s.context = t.context);
		let n = this.#K(e, t);
		return s && i && (s.trace = !0, W.tracePromise(() => n, s).catch(() => {})), n;
	}
	async #K(e, t = {}) {
		let i = await this.#B(e, t);
		if (i === void 0) throw new Error("fetch() returned undefined");
		return i;
	}
	memo(e, t = {}) {
		let { status: i = S.hasSubscribers ? {} : void 0 } = t;
		t.status = i, i && (i.op = "memo", i.key = e, t.context && (i.context = t.context), i.cache = this);
		let s = this.#Q(e, t);
		return i && (i.value = s), S.hasSubscribers && S.publish(i), s;
	}
	#Q(e, t = {}) {
		let i = this.#I;
		if (!i) throw new Error("no memoMethod provided to constructor");
		let { context: s, status: n, forceRefresh: o, ...l } = t;
		n && o && (n.forceRefresh = !0);
		let h = this.#C(e, l), r = o || h === void 0;
		if (n && (n.memo = r ? "miss" : "hit", r || (n.value = h)), !r) return h;
		let c = i(e, h, {
			options: l,
			context: s
		});
		return n && (n.value = c), this.#W(e, c, l), c;
	}
	get(e, t = {}) {
		let { status: i = S.hasSubscribers ? {} : void 0 } = t;
		t.status = i, i && (i.op = "get", i.key = e, i.cache = this);
		let s = this.#C(e, t);
		return i && (s !== void 0 && (i.value = s), S.hasSubscribers && S.publish(i)), s;
	}
	#C(e, t = {}) {
		let { allowStale: i = this.allowStale, updateAgeOnGet: s = this.updateAgeOnGet, noDeleteOnStaleGet: n = this.noDeleteOnStaleGet, status: o } = t, l = this.#s.get(e);
		if (l === void 0) {
			o && (o.get = "miss");
			return;
		}
		let h = this.#t[l], r = this.#e(h);
		return o && this.#v(o, l), this.#p(l) ? r ? (o && (o.get = "stale-fetching"), i && h.__staleWhileFetching !== void 0 ? (o && (o.returnedStale = !0), h.__staleWhileFetching) : void 0) : (n || this.#E(e, "expire"), o && (o.get = "stale"), i ? (o && (o.returnedStale = !0), h) : void 0) : (o && (o.get = r ? "fetching" : "hit"), this.#L(l), s && this.#R(l), r ? h.__staleWhileFetching : h);
	}
	#$(e, t) {
		this.#u[t] = e, this.#l[e] = t;
	}
	#L(e) {
		e !== this.#h && (e === this.#a ? this.#a = this.#l[e] : this.#$(this.#u[e], this.#l[e]), this.#$(this.#h, e), this.#h = e);
	}
	delete(e) {
		return this.#E(e, "delete");
	}
	#E(e, t) {
		S.hasSubscribers && S.publish({
			op: "delete",
			delete: t,
			key: e,
			cache: this
		});
		let i = !1;
		if (this.#n !== 0) {
			let s = this.#s.get(e);
			if (s !== void 0) if (this.#g?.[s] && (clearTimeout(this.#g[s]), this.#g[s] = void 0), i = !0, this.#n === 1) this.#q(t);
			else {
				this.#x(s);
				let n = this.#t[s];
				if (this.#e(n) ? n.__abortController.abort(/* @__PURE__ */ new Error("deleted")) : (this.#T || this.#f) && (this.#T && this.#S?.(n, e, t), this.#f && this.#r?.push([
					n,
					e,
					t
				])), this.#s.delete(e), this.#i[s] = void 0, this.#t[s] = void 0, s === this.#h) this.#h = this.#u[s];
				else if (s === this.#a) this.#a = this.#l[s];
				else {
					let o = this.#u[s];
					this.#l[o] = this.#l[s];
					let l = this.#l[s];
					this.#u[l] = this.#u[s];
				}
				this.#n--, this.#y.push(s);
			}
		}
		if (this.#f && this.#r?.length) {
			let s = this.#r, n;
			for (; n = s?.shift();) this.#w?.(...n);
		}
		return i;
	}
	clear() {
		return this.#q("delete");
	}
	#q(e) {
		for (let t of this.#z({ allowStale: !0 })) {
			let i = this.#t[t];
			if (this.#e(i)) i.__abortController.abort(/* @__PURE__ */ new Error("deleted"));
			else {
				let s = this.#i[t];
				this.#T && this.#S?.(i, s, e), this.#f && this.#r?.push([
					i,
					s,
					e
				]);
			}
		}
		if (this.#s.clear(), this.#t.fill(void 0), this.#i.fill(void 0), this.#d && this.#F) {
			this.#d.fill(0), this.#F.fill(0);
			for (let t of this.#g ?? []) t !== void 0 && clearTimeout(t);
			this.#g?.fill(void 0);
		}
		if (this.#_ && this.#_.fill(0), this.#a = 0, this.#h = 0, this.#y.length = 0, this.#b = 0, this.#n = 0, this.#f && this.#r) {
			let t = this.#r, i;
			for (; i = t?.shift();) this.#w?.(...i);
		}
	}
};
//#endregion
//#region src/engines/wiki/index-db.ts
/**
* Per-wiki `index.db` connection management (设计 006).
*
* 每个 wiki 一个独立 SQLite 文件 `index.db`，放在该 wiki 的数据目录下（与正文 `.md`
* 同目录同生命周期），承载本 wiki 的全部私有索引数据：
*   - `wiki_fts`   FTS5 预分词倒排（BM25 全文检索）
*   - `page_meta`  页元数据（title/type/rel_path/snippet；正文不入库，留磁盘）
*   - `graph_edge` 知识图谱有向边（多跳 BFS 用）
*   - `source`     源文件一等实体（增量判断 + 生命周期；DDL 本轮建好，读写方法见 003 阶段）
*
* 连接策略（设计 §4）：
*   - 写（ingest/sync：重建 FTS5 + graph_edge + 更新 source）：**独立连接**，事务内完成
*     → `wal_checkpoint(TRUNCATE)` → `close()`，不进池，避免被读池 LRU 驱逐的竞态。
*   - 读（search/graph）：走 **LRU 连接池**，热 wiki 常驻、冷 wiki 驱逐。
*
* 内存上限 = POOL_MAX × cache_size（约 600MB），与 wiki 总数解耦；SQLite 打开连接
* 亚毫秒、数据按 page 懒加载，不是"打开即全量入内存"，正是它根治 MiniSearch 20GB OOM 的原因。
*
* fd 约束（设计 §4.3）：WAL 每连接占 3 fd（db+wal+shm），`POOL_MAX × 3 + 富余` 需 ≤ ulimit -n。
* POOL_MAX 与部署 ulimit 联动，默认 300（约 900 fd，建议 ulimit -n ≥ 2048）。
*/
/**
* 读连接池上限。与部署 ulimit 联动（WAL 每连接 3 fd，需 ulimit -n ≥ POOL_MAX*3 + 富余）。
* 可用环境变量覆盖（仅用于测试或特殊部署环境），默认 300。
*/
const POOL_MAX = (() => {
	const raw = process.env.KNOWLEDGE_WIKI_POOL_MAX;
	const n = raw ? Number.parseInt(raw, 10) : NaN;
	return Number.isInteger(n) && n > 0 ? n : 300;
})();
/** 每连接 page cache 上限（KB）；cache_size 用负数表示 KB。 */
const CACHE_KB = 2e3;
/** 驱逐/关闭一个读连接：先 checkpoint 合并 WAL，再关闭。失败静默（连接可能已损坏）。 */
function disposeDb(db) {
	try {
		if (db.open) {
			db.pragma("wal_checkpoint(TRUNCATE)");
			db.close();
		}
	} catch {}
}
/**
* 读连接 LRU 池（lru-cache，MIT）：热 wiki 连接常驻、冷 wiki 被驱逐。
* 驱逐（超出 max）与显式 `delete`（wiki 删除）都会触发 `dispose` → checkpoint + close。
*/
const readPool = new I({
	max: POOL_MAX,
	dispose: (db) => disposeDb(db)
});
/** 每个连接打开时统一设置的 pragma（设计 §4.2）。 */
function applyPragmas(db) {
	db.pragma("journal_mode = WAL");
	db.pragma("synchronous = NORMAL");
	db.pragma(`cache_size = -${CACHE_KB}`);
	db.pragma("busy_timeout = 5000");
}
/** 建 4 张表（幂等）。仅在 initIndexDb（wiki 显式创建）时调用。 */
function initSchema(db) {
	db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS wiki_fts USING fts5(
       page_id UNINDEXED,
       title_tok,
       content_tok,
       tokenize = 'unicode61 remove_diacritics 0'
     );`);
	db.exec(`CREATE TABLE IF NOT EXISTS page_meta (
       page_id   TEXT PRIMARY KEY,
       title     TEXT,
       type      TEXT,
       rel_path  TEXT,
       snippet   TEXT
     );`);
	db.exec(`CREATE TABLE IF NOT EXISTS graph_edge (
       source_id TEXT NOT NULL,
       target_id TEXT NOT NULL,
       PRIMARY KEY (source_id, target_id)
     );`);
	db.exec(`CREATE TABLE IF NOT EXISTS source (
       filename          TEXT PRIMARY KEY,
       sha256            TEXT NOT NULL,
       size              INTEGER NOT NULL,
       status            TEXT NOT NULL,
       created_at        TEXT NOT NULL,
       updated_at        TEXT NOT NULL,
       last_modified_by  TEXT,
       ingested_at       TEXT,
       ingest_error      TEXT
     );`);
}
function dbPath(wikiDir) {
	return join$1(wikiDir, "index.db");
}
/**
* ★ 显式建库：在 wiki 创建接口里调一次，建好 4 张表。幂等（IF NOT EXISTS）。
* 此后 getReadDb / withWriteDb 只打开已存在的库、不建表。
*/
function initIndexDb(wikiDir) {
	const db = new Database(dbPath(wikiDir));
	applyPragmas(db);
	try {
		initSchema(db);
		db.pragma("wal_checkpoint(TRUNCATE)");
	} finally {
		db.close();
	}
}
/**
* 读连接（search/graph）：走池、复用。库必须已由 initIndexDb 建好。
* 库不存在 → 抛错（视为"wiki 未正确创建/数据损坏"，不静默 lazy 建）。
*/
function getReadDb(wikiId, wikiDir) {
	let db = readPool.get(wikiId);
	if (!db || !db.open) {
		const path = dbPath(wikiDir);
		if (!existsSync$1(path)) throw new Error(`index.db missing (wiki not created?): ${wikiId}`);
		db = new Database(path, { readonly: false });
		applyPragmas(db);
		readPool.set(wikiId, db);
	}
	return db;
}
/**
* 写连接（ingest/sync/rawWrite）：独立创建，事务内完成后 checkpoint + close，不进池。
* `fn` 内的重建（FTS5 + graph_edge + page_meta + source）在同一事务里原子完成。
*/
function withWriteDb(wikiDir, fn) {
	const path = dbPath(wikiDir);
	if (!existsSync$1(path)) throw new Error(`index.db missing (wiki not created?): ${wikiDir}`);
	const db = new Database(path);
	applyPragmas(db);
	try {
		const out = db.transaction(fn)(db);
		db.pragma("wal_checkpoint(TRUNCATE)");
		return out;
	} finally {
		db.close();
	}
}
/** wiki 删除：先关读连接（dispose 内部 checkpoint+close），调用方再 rmSync 目录。 */
function evictWikiDb(wikiId) {
	readPool.delete(wikiId);
}
/**
* 按**原始字节**计算 SHA-256，用于二进制源文件（docx/pdf/...）的登记与增量判断。
*
* 与 `sha256()` 的关系：对纯文本 `sha256Bytes(Buffer.from(s,'utf-8')) === sha256(s)`，
* 两者等价，故存量 md/txt 的 sha 不变、不会触发全量重跑。
* 分开两个函数是为了让「按字节」与「按 utf-8 字符串」的语义显式化，避免改错存量行为。
*/
function sha256Bytes(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}
/**
* rawWrite 登记 source（设计 §3.4，先查再更新，非盲 UPSERT）。必须在 withWriteDb 事务内调用。
* - 新文件 → INSERT，status=uploaded，last_modified_by=创建人；
* - sha 变化 → UPDATE，**保留 created_at**，重置 uploaded、记最后变更人、清 ingest_error；
* - sha 未变 → 幂等，什么都不动（相同内容重复上传，方案 a）。
*/
function upsertSource(db, entry) {
	const now = (/* @__PURE__ */ new Date()).toISOString();
	const old = db.prepare("SELECT sha256 FROM source WHERE filename = ?").get(entry.filename);
	if (!old) {
		db.prepare(`INSERT INTO source(filename, sha256, size, status, created_at, updated_at, last_modified_by, ingested_at, ingest_error)
       VALUES (?, ?, ?, 'uploaded', ?, ?, ?, NULL, NULL)`).run(entry.filename, entry.sha256, entry.size, now, now, entry.userId ?? null);
		return "created";
	}
	if (old.sha256 !== entry.sha256) {
		db.prepare(`UPDATE source SET sha256 = ?, size = ?, status = 'uploaded', updated_at = ?, last_modified_by = ?, ingest_error = NULL
       WHERE filename = ?`).run(entry.sha256, entry.size, now, entry.userId ?? null, entry.filename);
		return "updated";
	}
	return "unchanged";
}
/** 读全部 source 行（rawLs），按 filename 排序。 */
function listSources(db) {
	return db.prepare(`SELECT filename, sha256, size, status, created_at, updated_at, last_modified_by, ingested_at, ingest_error
       FROM source ORDER BY filename`).all();
}
/** 读 filename → {sha256, status} 映射（增量判断用）。 */
function readSourceStates(db) {
	const rows = db.prepare("SELECT filename, sha256, status FROM source").all();
	const m = /* @__PURE__ */ new Map();
	for (const r of rows) m.set(r.filename, {
		sha256: r.sha256,
		status: r.status
	});
	return m;
}
/** 删除 source 行（rawRm / ingest 时文件已消失）。在事务内调用。 */
function deleteSources(db, filenames) {
	if (filenames.length === 0) return;
	const stmt = db.prepare("DELETE FROM source WHERE filename = ?");
	for (const fn of filenames) stmt.run(fn);
}
/**
* ingest 后登记单个源的抽取结果（设计 §3.6 step 6，在索引重建同事务内调用）。
* - 已有行：只更新 status/ingested_at/ingest_error，**不动** created_at/updated_at/sha256/size
*   （sha 由 rawWrite 维护、内容未变；updated_at 表示"内容变更"，抽取不算内容变更）；
* - 无行（源文件未经 rawWrite 直接落盘）：以磁盘现值 INSERT（created_at=updated_at=now）。
* ok=true → ingested + ingested_at；ok=false → failed + ingest_error。
*/
function recordSourceIngestResult(db, entry) {
	const now = (/* @__PURE__ */ new Date()).toISOString();
	const status = entry.ok ? "ingested" : "failed";
	const ingestedAt = entry.ok ? now : null;
	const ingestError = entry.ok ? null : (entry.error ?? "unknown").slice(0, 500);
	if (db.prepare("SELECT 1 FROM source WHERE filename = ?").get(entry.filename)) db.prepare("UPDATE source SET status = ?, ingested_at = ?, ingest_error = ? WHERE filename = ?").run(status, ingestedAt, ingestError, entry.filename);
	else db.prepare(`INSERT INTO source(filename, sha256, size, status, created_at, updated_at, last_modified_by, ingested_at, ingest_error)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`).run(entry.filename, entry.sha256, entry.size, status, now, now, ingestedAt, ingestError);
}
/**
* 增量分类（设计 §3.6 step 3，纯函数，便于单测）：
* 对比"磁盘源文件"与"source 表上次状态"，判定各文件的去向。
* - toIngest：新增 || 未成功抽取（status≠ingested，含 uploaded/failed）|| sha 变化 → 需抽取；
* - skipped ：status=ingested 且 sha 未变 → 跳过 LLM（省 token）；
* - deleted ：表中有但磁盘已无 → 待级联删除 + 删 source 行。
*/
function classifySources(disk, oldStates) {
	const diskNames = new Set(disk.map((d) => d.filename));
	const deleted = [...oldStates.keys()].filter((fn) => !diskNames.has(fn));
	const toIngest = [];
	const skipped = [];
	for (const d of disk) {
		const prev = oldStates.get(d.filename);
		if (!prev || prev.status !== "ingested" || prev.sha256 !== d.sha256) toIngest.push(d.filename);
		else skipped.push(d.filename);
	}
	return {
		toIngest,
		skipped,
		deleted
	};
}
//#endregion
//#region src/store/wiki-service.ts
/**
* WikiService — wiki 资产的异步编排（与 CodeGraphService 对称）。
*
* IKnowledgeStore（元数据/状态）+ BuildQueue（后台串行）+ 可注入 worker
* （实际 ingest / 建索引）。状态机：pending → processing(scanning/ingesting)
* → ready / failed(+sync_error)。memory + team 隔离、幂等（同 memory+team+name 返回已存在）、
* 软删 + 清目录。物理目录 {dataRoot}/{service_id}/{team_id}/{wiki_id}/（001 多租户）。
*
* 文件层（11 文档定稿）：raw / page 各一套 ls/read/write/rm，对齐 L2 Scenario。
* - raw/* 仅操作 raw/sources/，不触发 ingest。
* - page/* 操作 wiki/，写入自动注入 frontmatter `locked: true`，删除调
*   lib 层 cascadeDeleteWikiPagesWithRefs 做引用级联。
*/
const PAGE_WRITE_MAX_BYTES = 512 * 1024;
/**
* raw 落盘上限（字节）。
*
* 早期是硬编码 5MB，与路由层的按格式上限（`maxBytesOf`，默认文本档 512KB /
* 富文档档 10MB、可按格式覆盖）**不一致**：一个 8MB 的 docx 能通过路由校验，
* 却在 service 层被 5MB 拒绝 —— 用户看到的是"上传成功但写入失败"。
*
* 现改为取富文档档上限（所有格式的**上界**），使 service 层退化为纯粹的
* 兜底防线（防误用/内部调用），真正的按格式校验由路由层 `maxBytesOf` 负责。
*/
function rawWriteMaxBytes() {
	return getWikiBinaryFileMaxBytes();
}
/** 归一化写入内容：字符串按 utf-8 编码，Buffer 原样返回（落盘即原始字节）。 */
function toRawBuffer(content) {
	return typeof content === "string" ? Buffer.from(content, "utf-8") : content;
}
const PAGE_RM_MAX = 20;
const RAW_RM_MAX = 50;
const RAW_READ_MAX = 50;
const RAW_WRITE_MAX = 50;
const PAGE_READ_MAX = 20;
const PAGE_WRITE_MAX = 20;
/** wiki/ 下不允许 page/write 与 page/rm 触碰的结构性文件（去掉 .md 也算）。 */
const PAGE_FORBIDDEN_REFS = new Set([
	"index",
	"schema",
	"purpose",
	"wiki/index",
	"wiki/schema",
	"wiki/purpose"
]);
var WikiService = class WikiService {
	store;
	dataRoot;
	worker;
	queue;
	logger;
	callbackConfig;
	/**
	* 中止标记（代际化，设计 2026-09-21 §3.3）。
	*
	* key = wiki_id，value = **被中止那一代** ingest 的 version。
	*
	* 为什么带代际：onBusy:'replace' 会在置标记后**立刻入队新任务**，而
	* SerialQueue 里新旧任务是同一个 wiki_id key。若只判 "是否有标记"，
	* 新任务 runBuild 入口检查点会把自己也当成"被中止"直接 abort，
	* 导致 wiki 卡在 draft、ingest 永不执行。带上 version 后：
	*   - 旧任务携带 version=N，标记里是 N → 命中，中止；
	*   - 新任务携带 version=N+1，标记里仍是 N → 不命中，正常执行。
	*
	* delete() 触发时用 -1 作哨兵值（匹配任意代际，因为行会被硬删，
	* 后续所有排队任务都该中止）。
	*
	* 仅内存态（同 id 由 SerialQueue 串行 + Node 单线程，读写无并发）。
	* 收尾后移除。
	*/
	cancelled = /* @__PURE__ */ new Map();
	/** delete 的中止哨兵：匹配任意代际。 */
	static CANCEL_ALL_VERSIONS = -1;
	constructor(opts) {
		this.store = opts.store;
		this.dataRoot = opts.dataRoot;
		this.worker = opts.worker;
		this.queue = opts.queue ?? new BuildQueue();
		this.logger = opts.logger;
		this.callbackConfig = opts.callbackConfig;
	}
	dirFor(serviceId, teamId, wikiId) {
		return join$1(this.dataRoot, serviceId, teamId, wikiId);
	}
	/**
	* 创建 wiki 元数据 + 目录壳。**不自动 ingest**。
	* 幂等：同 (service_id, team_id, name) 返回已有行。
	*/
	create(params) {
		const { row, existed } = this.store.createWiki(params);
		if (!existed) {
			const dir = this.dirFor(row.service_id, row.team_id, row.wiki_id);
			mkdirSync$1(join$1(dir, "raw", "sources"), { recursive: true });
			try {
				initIndexDb(dir);
			} catch (err) {
				this.logger?.warn?.(`[wiki] initIndexDb failed for ${row.wiki_id}: ${String(err)}`);
			}
			this.audit(row, "create", `create wiki ${row.name}`, params.user_id);
		}
		return {
			row,
			existed
		};
	}
	/** Persist service_url for a wiki. Returns updated row or null. */
	updateServiceUrl(serviceId, wikiId, serviceUrl) {
		this.store.updateWikiStatus(serviceId, wikiId, { service_url: serviceUrl });
		return this.store.getWikiById(serviceId, wikiId);
	}
	/** Update wiki metadata (name, summary). Returns updated row or null. */
	updateMeta(serviceId, wikiId, patch) {
		return this.store.updateWikiMeta(serviceId, wikiId, patch);
	}
	/**
	* 显式触发 ingest（LLM 加工 raw → page + 建索引）。
	* 立即返回，后台异步执行。memory/team 不匹配返回 not_found。
	*
	* 已有在途任务（pending/processing）时按 opts.onBusy 决定行为（设计 2026-09-21 §3.3）：
	*   - 'reject'（默认）：返回 busy（HTTP 409），不覆盖状态、不写 audit —— 原语义；
	*   - 'replace'：置 cancelled 标记 + internal_status='cancelling'，并把新任务排入
	*     SerialQueue（FIFO）。旧 worker 返回时由 runBuild 检查点做 preserveRaw 收尾
	*     （status 复位到 draft，保留 wiki 行与 raw），新任务出队后正常 scanning。
	*     这样"取消旧任务 + 排队新任务"在同一调用内原子完成，不存在中间脏态。
	*/
	ingest(serviceId, teamId, wikiId, requesterUserId, opts) {
		const row = this.store.getWiki(serviceId, teamId, wikiId);
		if (!row) return { kind: "not_found" };
		const inFlightStatus = row.status === "pending" || row.status === "processing" ? row.status : null;
		if (inFlightStatus && opts?.onBusy !== "replace") return {
			kind: "busy",
			status: inFlightStatus,
			step: row.internal_status
		};
		const inFlight = inFlightStatus !== null;
		if (inFlight) {
			this.cancelled.set(wikiId, row.version);
			this.store.updateWikiStatus(serviceId, wikiId, { internal_status: "cancelling" });
		}
		const nextVersion = row.version + 1;
		this.store.updateWikiStatus(serviceId, wikiId, {
			status: "pending",
			internal_status: null,
			sync_error: null,
			version: nextVersion
		});
		this.audit({
			...row,
			version: nextVersion
		}, "ingest", inFlight ? "ingest (replace)" : "manual ingest", requesterUserId);
		const fresh = this.store.getWiki(serviceId, teamId, wikiId);
		if (fresh) this.enqueueBuild(fresh);
		if (!fresh) return { kind: "not_found" };
		return inFlight ? {
			kind: "queued",
			row: fresh
		} : {
			kind: "ok",
			row: fresh
		};
	}
	/** sync 语义 = 重跑 ingest（管控显式触发）。保持 reject 语义不变。 */
	sync(serviceId, teamId, wikiId, requesterUserId) {
		return this.ingest(serviceId, teamId, wikiId, requesterUserId);
	}
	get(serviceId, teamId, wikiId) {
		return this.store.getWiki(serviceId, teamId, wikiId);
	}
	/** 按全局唯一 wiki_id 查询（仍按 service_id 收敛防跨租户）。spec id-only 端点专用。 */
	getById(serviceId, wikiId) {
		return this.store.getWikiById(serviceId, wikiId);
	}
	list(serviceId, teamId, opts) {
		return this.store.listWikis(serviceId, teamId, opts);
	}
	count(serviceId, teamId, opts) {
		return this.store.countWikis(serviceId, teamId, opts);
	}
	/**
	* 删除 wiki（008 / 007 §5.5）。任何状态均可删（含 pending/processing）。
	* memory/team 不匹配返回 false；否则硬删 + 四类资源清理，返回 true。
	*
	* 若资源正在排队/执行，先置 cancelled 标记通知 worker 在检查点中止，随后立即
	* 硬删 + 清理（不等 worker）。worker 结束前重查发现已删则跳过 ready/回调并再做
	* 一次幂等清理，无残留。
	*/
	delete(serviceId, teamId, wikiId) {
		const row = this.store.getWiki(serviceId, teamId, wikiId);
		if (!row) return false;
		if (row.status === "pending" || row.status === "processing") this.cancelled.set(wikiId, WikiService.CANCEL_ALL_VERSIONS);
		this.audit(row, "delete", null);
		this.cleanupResources(serviceId, teamId, wikiId);
		return true;
	}
	/**
	* 四类资源幂等清理（顺序：先释放连接，再删盘）。每步独立 try/catch，异常安全。
	*   1. index.db 读连接池：evictWikiDb（幂等；worker 的 withWriteDb finally 本就 close 写连接）
	*   2. 元数据行：硬删（命中 0 行也安全，支持 worker + delete 双重清理）
	*   3. 磁盘目录（wiki/ raw/ index.db 及 -wal/-shm）：rmSync recursive+force（幂等）
	* BuildQueue 排队任务由 runBuild 入口检查 cancelled/行存在性跳过，无需在此处理。
	*/
	cleanupResources(serviceId, teamId, wikiId) {
		try {
			evictWikiDb(wikiId);
		} catch (err) {
			this.logger?.warn?.(`[wiki] evict index.db failed ${wikiId}: ${String(err)}`);
		}
		try {
			this.store.deleteWiki(serviceId, teamId, wikiId);
		} catch (err) {
			this.logger?.warn?.(`[wiki] hard-delete row failed ${wikiId}: ${String(err)}`);
		}
		try {
			rmSync(this.dirFor(serviceId, teamId, wikiId), {
				recursive: true,
				force: true
			});
		} catch (err) {
			this.logger?.warn?.(`[wiki] rm dir failed ${wikiId}: ${String(err)}`);
		}
	}
	/**
	* worker 检查点：本次 build 是否应中止。
	*
	* 双判据（覆盖 delete-during-run 与 delete-already-done 两种时序）：
	*   1. 代际化 cancelled 标记命中：标记代际为 -1（delete 哨兵，匹配任意代际），
	*      或等于本任务入队时的 version（replace 精确命中旧代际）；
	*   2. 行已不在库。
	*
	* 代际比对让 replace 入队的**新任务不会被自己触发的标记误伤**。
	*/
	isDeleted(serviceId, wikiId, version) {
		const marked = this.cancelled.get(wikiId);
		return marked !== void 0 && (marked === WikiService.CANCEL_ALL_VERSIONS || marked === version) || this.store.getWikiById(serviceId, wikiId) === null;
	}
	/**
	* worker 检查点判定“需中止”后的收尾（幂等）。
	*
	* opts.preserveRaw=true（设计 2026-09-21 §3.3.2，由 ingest(onBusy:'replace') 触发）：
	*   仅把 status 复位到 draft —— 保留 wiki 元数据行、raw 与已 ready 的 pages，
	*   供后续新任务通过增量差分继续处理。不做任何删除动作。
	*
	* opts.preserveRaw=false 或省略（原 delete 触发）：
	*   evict 读连接池 + 硬删元数据行 + rmSync 磁盘目录（cleanupResources 三件套）。
	*
	* 两种分支都会移除 cancelled 标记。
	*/
	finishCancelled(serviceId, teamId, wikiId, opts) {
		if (opts?.preserveRaw) {
			const current = this.store.getWikiById(serviceId, wikiId);
			const cancelledVersion = this.cancelled.get(wikiId);
			if (current !== null && cancelledVersion !== void 0 && cancelledVersion !== WikiService.CANCEL_ALL_VERSIONS && current.version > cancelledVersion) this.logger?.info?.(`[wiki] ${wikiId} old build aborted; newer ingest (v${current?.version}) already owns status, leaving as-is`);
			else {
				this.store.updateWikiStatus(serviceId, wikiId, {
					status: "draft",
					internal_status: null,
					sync_error: "cancelled by user"
				});
				this.logger?.info?.(`[wiki] ${wikiId} build aborted (replaced by newer ingest; raw preserved)`);
			}
		} else {
			this.cleanupResources(serviceId, teamId, wikiId);
			this.logger?.info?.(`[wiki] ${wikiId} build aborted (deleted during processing)`);
		}
		this.cancelled.delete(wikiId);
	}
	/**
	* 判定本次中止的触发源：
	*   - wiki 行仍在 → ingest(onBusy:'replace') 触发 → preserveRaw（保留 raw）；
	*   - wiki 行已删 → delete() 触发 → 硬删。
	*
	* 注意：不能直接用 isDeleted() 区分（它是 cancelled 标记 OR 行不存在的双判据），
	* 必须单独查行是否存在。
	*/
	isCancelledByReplace(serviceId, wikiId) {
		return this.store.getWikiById(serviceId, wikiId) !== null;
	}
	/** 写一条 wiki 审计记录。失败不阻断主流程。 */
	audit(row, action, detail, requesterUserId) {
		try {
			this.store.appendWikiAudit({
				service_id: row.service_id,
				asset_id: row.wiki_id,
				version: row.version,
				action,
				user_id: requesterUserId ?? row.user_id,
				agent_id: row.agent_id,
				detail
			});
		} catch (err) {
			this.logger?.warn?.(`[wiki] audit ${action} failed: ${String(err)}`);
		}
	}
	/** 列出 raw/sources/ 下的素材文件（改查 source 表，设计 003 §3.5）。wiki 不存在返回 null。 */
	rawLs(serviceId, teamId, wikiId) {
		if (!this.store.getWiki(serviceId, teamId, wikiId)) return null;
		const dir = this.dirFor(serviceId, teamId, wikiId);
		try {
			return listSources(getReadDb(wikiId, dir)).map((s) => ({
				filename: s.filename,
				size: s.size,
				status: s.status,
				created_at: s.created_at,
				updated_at: s.updated_at,
				last_modified_by: s.last_modified_by,
				ingested_at: s.ingested_at,
				uploaded_at: s.created_at
			}));
		} catch {
			return [];
		}
	}
	/** 读单个 raw 文件原文。文件不存在返回 null（含 wiki 不存在）。 */
	rawRead(serviceId, teamId, wikiId, filename) {
		if (!this.store.getWiki(serviceId, teamId, wikiId)) return null;
		const sourcesDir = join$1(this.dirFor(serviceId, teamId, wikiId), "raw", "sources");
		const safe = this.resolveRawPath(sourcesDir, filename);
		if (!safe) return null;
		try {
			return readFileSync$1(safe, "utf-8");
		} catch {
			return null;
		}
	}
	/**
	* 批量读 raw 文件。
	* - wiki 不存在 → null
	* - 任一 filename 路径穿越 → "invalid_path"
	* - 超 RAW_READ_MAX → 抛错（router 转 400）
	* 单个文件不存在不报错，对应 item 标 not_found:true（spec：整体仍 200）。
	*/
	async rawReadMany(serviceId, teamId, wikiId, filenames) {
		if (!this.store.getWiki(serviceId, teamId, wikiId)) return null;
		if (filenames.length > RAW_READ_MAX) throw new Error(`filenames exceeds max ${RAW_READ_MAX}`);
		const sourcesDir = join$1(this.dirFor(serviceId, teamId, wikiId), "raw", "sources");
		const safePaths = [];
		for (const fn of filenames) {
			const safe = this.resolveRawPath(sourcesDir, fn);
			if (!safe) return "invalid_path";
			safePaths.push(safe);
		}
		const items = [];
		for (let i = 0; i < filenames.length; i++) {
			const filename = filenames[i];
			const mode = previewModeOf(filename);
			const binary = mode === "native" || mode === "client";
			if (mode === "native" || mode === "client") {
				let bytes;
				try {
					bytes = readFileSync$1(safePaths[i]);
				} catch {
					items.push({
						filename,
						not_found: true
					});
					continue;
				}
				items.push({
					filename,
					content: bytes.toString("base64"),
					binary,
					preview_format: toPreviewFormat(mode)
				});
				continue;
			}
			if (mode === "converted") {
				let bytes;
				try {
					bytes = readFileSync$1(safePaths[i]);
				} catch {
					items.push({
						filename,
						not_found: true
					});
					continue;
				}
				items.push(await this.previewSource(filename, bytes, binary));
				continue;
			}
			try {
				const content = readFileSync$1(safePaths[i], "utf-8");
				items.push({
					filename,
					content,
					preview_format: toPreviewFormat("markdown")
				});
			} catch {
				items.push({
					filename,
					not_found: true
				});
			}
		}
		return items;
	}
	/**
	* 写入/覆盖单个 raw 文件（upsert）+ 登记 source 表（设计 003 §3.4）。
	* - wiki 不存在 → null
	* - processing 中 → "processing"
	* - 路径穿越 → "invalid_path"
	* - 超 5MB → "too_large"
	*/
	rawWrite(serviceId, teamId, wikiId, filename, content, userId) {
		if (!this.store.getWiki(serviceId, teamId, wikiId)) return null;
		const buf = toRawBuffer(content);
		const size = buf.length;
		if (size > rawWriteMaxBytes()) return "too_large";
		const sourcesDir = join$1(this.dirFor(serviceId, teamId, wikiId), "raw", "sources");
		const safe = this.resolveRawPath(sourcesDir, filename);
		if (!safe) return "invalid_path";
		mkdirSync$1(sourcesDir, { recursive: true });
		writeFileSync$1(safe, buf);
		this.registerSources(serviceId, teamId, wikiId, [{
			filename,
			content: buf,
			size
		}], userId);
		return {
			filename,
			size
		};
	}
	/**
	* 批量写入 raw 文件（整批原子）。
	* - 先全部校验：路径穿越 → "invalid_path"；任一项超 5MB → "too_large"
	* - 全部通过后逐文件落盘；任一落盘失败回滚之前已写文件（删原有的不在请求里
	*   的文件），保证整批要么都成功要么都没生效。
	* 错误码同 rawWrite。
	*/
	rawWriteMany(serviceId, teamId, wikiId, files, userId) {
		const row = this.store.getWiki(serviceId, teamId, wikiId);
		if (!row) return null;
		if (files.length > RAW_WRITE_MAX) throw new Error(`files exceeds max ${RAW_WRITE_MAX}`);
		const sourcesDir = join$1(this.dirFor(serviceId, teamId, wikiId), "raw", "sources");
		const plans = [];
		for (const { filename, content } of files) {
			if (typeof content !== "string" && !Buffer.isBuffer(content)) return "invalid_path";
			const buf = toRawBuffer(content);
			const size = buf.length;
			if (size > rawWriteMaxBytes()) return "too_large";
			const safe = this.resolveRawPath(sourcesDir, filename);
			if (!safe) return "invalid_path";
			let pre = null;
			try {
				pre = readFileSync$1(safe);
			} catch {
				pre = null;
			}
			plans.push({
				filename,
				safePath: safe,
				content: buf,
				size,
				preExistingContent: pre
			});
		}
		mkdirSync$1(sourcesDir, { recursive: true });
		const written = [];
		try {
			for (const p of plans) {
				writeFileSync$1(p.safePath, p.content);
				written.push(p);
			}
		} catch (err) {
			for (const p of written) try {
				if (p.preExistingContent === null) rmSync(p.safePath, { force: true });
				else writeFileSync$1(p.safePath, p.preExistingContent, "utf-8");
			} catch {}
			throw err;
		}
		this.registerSources(serviceId, teamId, wikiId, plans.map((p) => ({
			filename: p.filename,
			content: p.content,
			size: p.size
		})), userId);
		if (plans.length > 0) this.store.updateWikiStatus(serviceId, wikiId, {
			version: row.version + 1,
			last_sync_at: (/* @__PURE__ */ new Date()).toISOString()
		});
		return plans.map(({ filename, size }) => ({
			filename,
			size
		}));
	}
	/** 映射文件路径：`<wikiDir>/import-map.json`。 */
	importMapPath(serviceId, teamId, wikiId) {
		return join$1(this.dirFor(serviceId, teamId, wikiId), "import-map.json");
	}
	/**
	* 读取某 provider 的文件名映射。
	* 文件缺失/损坏 → 返回空对象（降级为"按标题生成"的旧行为，不阻断导入）。
	*/
	readImportNameMap(serviceId, teamId, wikiId, providerId) {
		try {
			const p = this.importMapPath(serviceId, teamId, wikiId);
			if (!existsSync$1(p)) return {};
			const providers = JSON.parse(readFileSync$1(p, "utf-8"))?.providers;
			if (!providers || typeof providers !== "object") return {};
			const m = providers[providerId];
			if (!m || typeof m !== "object") return {};
			const out = {};
			for (const [k, v] of Object.entries(m)) {
				const fn = typeof v === "string" ? v : v?.filename;
				if (typeof fn === "string" && fn) out[k] = fn;
			}
			return out;
		} catch {
			return {};
		}
	}
	/**
	* 写回某 provider 的文件名映射（整份覆盖）。
	* 写失败只记日志——文件本身已落盘，映射丢失仅影响下一轮的名字复用，不阻断当前导入。
	*/
	writeImportNameMap(serviceId, teamId, wikiId, providerId, map) {
		try {
			const p = this.importMapPath(serviceId, teamId, wikiId);
			let file = {
				version: 1,
				providers: {}
			};
			if (existsSync$1(p)) try {
				const parsed = JSON.parse(readFileSync$1(p, "utf-8"));
				if (parsed && typeof parsed === "object" && parsed.providers) file = parsed;
			} catch {}
			file.providers[providerId] = map;
			mkdirSync$1(dirname(p), { recursive: true });
			writeFileSync$1(p, JSON.stringify(file, null, 2), "utf-8");
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.logger?.warn?.(`import-map write failed: ${msg}`);
		}
	}
	/**
	* 批量删除 raw 文件 + 级联清理下游 page。
	* 调用 lib 层 deleteSourceFiles，由其内部决定 page 命运。
	* - wiki 不存在 → null
	* - processing → "processing"
	* - filenames 含路径穿越 → "invalid_path"
	* - 超 50 → 抛错（由 router 转 400）
	*/
	async rawRm(serviceId, teamId, wikiId, filenames) {
		const row = this.store.getWiki(serviceId, teamId, wikiId);
		if (!row) return null;
		if (row.status === "processing") return "processing";
		if (filenames.length > RAW_RM_MAX) throw new Error(`filenames exceeds max ${RAW_RM_MAX}`);
		const projectPath = this.dirFor(serviceId, teamId, wikiId);
		const sourcesDir = join$1(projectPath, "raw", "sources");
		const fullPaths = [];
		for (const fn of filenames) {
			const safe = this.resolveRawPath(sourcesDir, fn);
			if (!safe) return "invalid_path";
			fullPaths.push(safe);
		}
		const { deleteSourceFiles } = await import("./cascade-kVB34nKl.mjs");
		const result = await deleteSourceFiles(projectPath, fullPaths, { logReason: "wiki/raw/rm" });
		try {
			initIndexDb(projectPath);
			withWriteDb(projectPath, (db) => deleteSources(db, filenames));
		} catch (err) {
			this.logger?.warn?.(`[wiki] source rows delete failed: ${String(err)}`);
		}
		return {
			deleted_files: filenames,
			deleted_pages: result.deletedWikiPaths.map((p) => this.absToPageRef(projectPath, p)),
			rewritten_pages: result.rewrittenSourcePages
		};
	}
	/**
	* 列出 wiki/ 下的 page 文件（recursive 扫描 .md 取 frontmatter）。
	* status≠ready 时返回空数组。
	*/
	pageLs(serviceId, teamId, wikiId) {
		const row = this.store.getWiki(serviceId, teamId, wikiId);
		if (!row) return null;
		if (row.status !== "ready") return [];
		const wikiDir = join$1(this.dirFor(serviceId, teamId, wikiId), "wiki");
		if (!existsSync$1(wikiDir)) return [];
		const items = [];
		this.scanPagesRecursive(wikiDir, wikiDir, items);
		return items;
	}
	/** 读单个 page 原文。ref 可以是 page id 或 relPath。 */
	pageRead(serviceId, teamId, wikiId, ref) {
		if (!this.store.getWiki(serviceId, teamId, wikiId)) return null;
		const projectPath = this.dirFor(serviceId, teamId, wikiId);
		const safe = this.resolvePageRef(projectPath, ref);
		if (!safe) return null;
		try {
			return readFileSync$1(safe, "utf-8");
		} catch {
			return null;
		}
	}
	/**
	* 批量读 page 原文。
	* - wiki 不存在 → null
	* - 任一 ref 路径穿越 → "invalid_path"
	* - 超 PAGE_READ_MAX → 抛错
	* 单个 ref 不存在不报错，对应 item 标 not_found:true（spec：整体仍 200）。
	*/
	pageReadMany(serviceId, teamId, wikiId, refs) {
		if (!this.store.getWiki(serviceId, teamId, wikiId)) return null;
		if (refs.length > PAGE_READ_MAX) throw new Error(`refs exceeds max ${PAGE_READ_MAX}`);
		const projectPath = this.dirFor(serviceId, teamId, wikiId);
		const safePaths = [];
		for (const r of refs) {
			const safe = this.resolvePageRef(projectPath, r, { allowMissing: true });
			if (!safe) return "invalid_path";
			safePaths.push(safe);
		}
		const items = [];
		for (let i = 0; i < refs.length; i++) {
			const ref = refs[i];
			try {
				const content = readFileSync$1(safePaths[i], "utf-8");
				items.push({
					ref,
					content
				});
			} catch {
				items.push({
					ref,
					not_found: true
				});
			}
		}
		return items;
	}
	/**
	* 写入/覆盖单个 page（upsert）。自动在 frontmatter 注入 `locked: true`。
	* - wiki 不存在 → null
	* - processing → "processing"
	* - 路径穿越 → "invalid_path"
	* - 结构性文件 → "forbidden_path"
	* - 超 512KB → "too_large"
	*/
	pageWrite(serviceId, teamId, wikiId, ref, content) {
		const row = this.store.getWiki(serviceId, teamId, wikiId);
		if (!row) return null;
		if (row.status === "processing") return "processing";
		if (Buffer.byteLength(content, "utf-8") > PAGE_WRITE_MAX_BYTES) return "too_large";
		if (this.isForbiddenPageRef(ref)) return "forbidden_path";
		const projectPath = this.dirFor(serviceId, teamId, wikiId);
		const safe = this.resolvePageRef(projectPath, ref, { allowMissing: true });
		if (!safe) return "invalid_path";
		const { content: finalContent, lockedInjected } = injectLockedTrue(content);
		mkdirSync$1(join$1(safe, ".."), { recursive: true });
		writeFileSync$1(safe, finalContent, "utf-8");
		return {
			ref,
			locked_injected: lockedInjected
		};
	}
	/**
	* 批量写 page（整批原子）。每项自动注入 frontmatter `locked: true`。
	* - 先全部校验：处理中 → "processing"；路径穿越 → "invalid_path"；
	*   结构性文件 → "forbidden_path"；超 512KB → "too_large"
	* - 全部通过后逐文件落盘；任一失败回滚已写文件。
	*/
	pageWriteMany(serviceId, teamId, wikiId, pages) {
		const row = this.store.getWiki(serviceId, teamId, wikiId);
		if (!row) return null;
		if (row.status === "processing") return "processing";
		if (pages.length > PAGE_WRITE_MAX) throw new Error(`pages exceeds max ${PAGE_WRITE_MAX}`);
		const projectPath = this.dirFor(serviceId, teamId, wikiId);
		const plans = [];
		for (const { ref, content } of pages) {
			if (typeof content !== "string") return "invalid_path";
			if (this.isForbiddenPageRef(ref)) return "forbidden_path";
			if (Buffer.byteLength(content, "utf-8") > PAGE_WRITE_MAX_BYTES) return "too_large";
			const safe = this.resolvePageRef(projectPath, ref, { allowMissing: true });
			if (!safe) return "invalid_path";
			const { content: finalContent, lockedInjected } = injectLockedTrue(content);
			let pre = null;
			try {
				pre = readFileSync$1(safe, "utf-8");
			} catch {
				pre = null;
			}
			plans.push({
				ref,
				safePath: safe,
				finalContent,
				lockedInjected,
				preExistingContent: pre
			});
		}
		const written = [];
		try {
			for (const p of plans) {
				mkdirSync$1(join$1(p.safePath, ".."), { recursive: true });
				writeFileSync$1(p.safePath, p.finalContent, "utf-8");
				written.push(p);
			}
		} catch (err) {
			for (const p of written) try {
				if (p.preExistingContent === null) rmSync(p.safePath, { force: true });
				else writeFileSync$1(p.safePath, p.preExistingContent, "utf-8");
			} catch {}
			throw err;
		}
		return plans.map(({ ref, lockedInjected }) => ({
			ref,
			locked_injected: lockedInjected
		}));
	}
	/**
	* 批量删除 page + 级联清理引用。调用 lib 层 cascadeDeleteWikiPagesWithRefs。
	* - wiki 不存在 → null
	* - processing → "processing"
	* - 含路径穿越 → "invalid_path"
	* - 含结构性文件 → "forbidden_path"
	* - 超 20 → 抛错
	*/
	async pageRm(serviceId, teamId, wikiId, refs) {
		const row = this.store.getWiki(serviceId, teamId, wikiId);
		if (!row) return null;
		if (row.status === "processing") return "processing";
		if (refs.length > PAGE_RM_MAX) throw new Error(`refs exceeds max ${PAGE_RM_MAX}`);
		const projectPath = this.dirFor(serviceId, teamId, wikiId);
		const fullPaths = [];
		for (const r of refs) {
			if (this.isForbiddenPageRef(r)) return "forbidden_path";
			const safe = this.resolvePageRef(projectPath, r);
			if (!safe) return "invalid_path";
			fullPaths.push(safe);
		}
		const { cascadeDeleteWikiPagesWithRefs } = await import("./cascade-kVB34nKl.mjs");
		const result = await cascadeDeleteWikiPagesWithRefs(projectPath, fullPaths);
		return {
			deleted_pages: result.deletedPaths.map((p) => this.absToPageRef(projectPath, p)),
			rewritten_files: result.rewrittenFiles
		};
	}
	/**
	* 登记一批源文件到 source 表（rawWrite/rawWriteMany 用）。
	* 保证 index.db 存在（幂等 initIndexDb），在一个写事务里对每个文件 upsertSource
	* （先查再更新：新建 uploaded / sha 变则重置 uploaded / sha 未变幂等）。
	* 登记失败不阻断写盘主流程（文件已落盘）——记 warn，交由后续 ingest/rawLs 兜底。
	*/
	/**
	* 生成 `converted` 形态的预览内容（经转换层转 HTML）。
	*
	* 转换失败**不抛错**：整体响应仍 200，只在 item 上带 `preview_error`，
	* 让"预览失败"与"文件不存在"在前端可区分。
	*/
	async previewSource(filename, bytes, binary) {
		try {
			const out = await toSourceText({
				filename,
				bytes,
				format: "html"
			});
			return {
				filename,
				content: out.text,
				binary,
				converterId: out.converterId,
				preview_format: toPreviewFormat("converted")
			};
		} catch (err) {
			return {
				filename,
				binary,
				preview_error: err instanceof ConvertError ? err.code : "CONVERT_FAILED"
			};
		}
	}
	registerSources(serviceId, teamId, wikiId, files, userId) {
		const dir = this.dirFor(serviceId, teamId, wikiId);
		try {
			initIndexDb(dir);
			withWriteDb(dir, (db) => {
				for (const f of files) upsertSource(db, {
					filename: f.filename,
					sha256: sha256Bytes(toRawBuffer(f.content)),
					size: f.size,
					userId: userId ?? null
				});
			});
		} catch (err) {
			this.logger?.warn?.(`[wiki] source register failed for ${wikiId}: ${String(err)}`);
		}
	}
	resolveRawPath(sourcesDir, filename) {
		if (!filename || filename.includes("..") || filename.startsWith("/")) return null;
		const normalized = normalize(filename);
		if (normalized.startsWith("..") || normalized.startsWith("/")) return null;
		const base = resolve(sourcesDir);
		const safe = resolve(base, normalized);
		const dirWithSep = base.endsWith("/") || base.endsWith("\\") ? base : base + (base.includes("\\") ? "\\" : "/"); // [juscite #121 批3 Windows 修正：上游 POSIX-only 分隔符补齐（POSIX 语义逐字节不变）；PROVENANCE 具名偏差⑤]
		if (safe !== base && !safe.startsWith(dirWithSep)) return null;
		return safe;
	}
	/**
	* 解析 page ref（id 或 relPath）→ 绝对路径。要求落在 wiki/ 子树下。
	* - allowMissing=true 用于 write，路径不存在仍允许
	* - allowMissing=false 用于 read/rm，要求文件已存在
	*/
	resolvePageRef(projectPath, ref, opts = {}) {
		if (!ref || ref.includes("..") || ref.startsWith("/")) return null;
		const cleanRef = ref.replace(/^wiki\//, "");
		if (cleanRef.includes("..")) return null;
		const wikiDir = resolve(projectPath, "wiki");
		const wikiDirSep = wikiDir.endsWith("/") || wikiDir.endsWith("\\") ? wikiDir : wikiDir + (wikiDir.includes("\\") ? "\\" : "/"); // [juscite #121 批3 Windows 修正：上游 POSIX-only 分隔符补齐（POSIX 语义逐字节不变）；PROVENANCE 具名偏差⑤]
		const candidates = cleanRef.endsWith(".md") ? [cleanRef] : [cleanRef + ".md", cleanRef];
		for (const c of candidates) {
			const safe = resolve(wikiDir, c);
			if (safe !== wikiDir && !safe.startsWith(wikiDirSep)) continue;
			if (opts.allowMissing) return c.endsWith(".md") ? safe : null;
			if (existsSync$1(safe)) return safe;
		}
		if (opts.allowMissing) {
			const safe = resolve(wikiDir, cleanRef.endsWith(".md") ? cleanRef : cleanRef + ".md");
			if (safe === wikiDir || !safe.startsWith(wikiDirSep)) return null;
			return safe;
		}
		return null;
	}
	/** 把 wiki/.../page.md 绝对路径转换回 ref（如 "concepts/redis"）。 */
	absToPageRef(projectPath, abs) {
		const wikiDir = resolve(projectPath, "wiki");
		const prefix = wikiDir.endsWith("/") || wikiDir.endsWith("\\") ? wikiDir : wikiDir + (wikiDir.includes("\\") ? "\\" : "/"); // [juscite #121 批3 Windows 修正：上游 POSIX-only 分隔符补齐（POSIX 语义逐字节不变）；PROVENANCE 具名偏差⑤]
		if (!abs.startsWith(prefix)) return abs;
		return abs.slice(prefix.length).replace(/\.md$/, "");
	}
	isForbiddenPageRef(ref) {
		const cleanRef = ref.replace(/^wiki\//, "").replace(/\.md$/, "");
		return PAGE_FORBIDDEN_REFS.has(cleanRef) || PAGE_FORBIDDEN_REFS.has(`wiki/${cleanRef}`);
	}
	scanPagesRecursive(baseDir, dir, out) {
		if (!existsSync$1(dir)) return;
		for (const entry of readdirSync$1(dir)) {
			const full = join$1(dir, entry);
			let st;
			try {
				st = statSync$1(full);
			} catch {
				continue;
			}
			if (st.isDirectory()) {
				if (entry === "media") continue;
				this.scanPagesRecursive(baseDir, full, out);
				continue;
			}
			if (!entry.endsWith(".md")) continue;
			let content = "";
			try {
				content = readFileSync$1(full, "utf-8");
			} catch {
				continue;
			}
			const rel = full.slice(baseDir.length + 1).replace(/\\/g, "/");
			const id = rel.replace(/\.md$/, "");
			const fm = parseFrontmatterMin(content);
			out.push({
				id,
				title: fm.title || entry.replace(/\.md$/, "").replace(/-/g, " "),
				type: fm.type || "other",
				path: `wiki/${rel}`,
				...fm.description ? { description: fm.description } : {},
				locked: fm.locked
			});
		}
	}
	enqueueBuild(row) {
		const version = row.version;
		this.queue.enqueue(row.wiki_id, () => this.runBuild(row.service_id, row.wiki_id, row.team_id, row.name, version));
	}
	async runBuild(serviceId, wikiId, teamId, name, version) {
		if (this.isDeleted(serviceId, wikiId, version)) {
			this.finishCancelled(serviceId, teamId, wikiId, { preserveRaw: this.isCancelledByReplace(serviceId, wikiId) });
			return;
		}
		this.store.updateWikiStatus(serviceId, wikiId, {
			status: "processing",
			internal_status: "scanning",
			sync_error: null
		});
		const ingestRunId = randomUUID();
		try {
			const result = await this.worker({
				wikiId,
				serviceId,
				teamId,
				name,
				dir: this.dirFor(serviceId, teamId, wikiId),
				setInternalStatus: (s) => this.store.updateWikiStatus(serviceId, wikiId, {
					status: "processing",
					internal_status: s
				}),
				ingestRunId
			});
			if (this.isDeleted(serviceId, wikiId, version)) {
				this.finishCancelled(serviceId, teamId, wikiId, { preserveRaw: this.isCancelledByReplace(serviceId, wikiId) });
				return;
			}
			this.store.updateWikiStatus(serviceId, wikiId, {
				status: "ready",
				internal_status: null,
				sync_error: null,
				page_count: result?.pageCount ?? null,
				last_sync_at: (/* @__PURE__ */ new Date()).toISOString()
			});
			const synced = this.store.getWikiById(serviceId, wikiId);
			if (synced) this.audit(synced, "ready", result?.pageCount != null ? `pages: ${result.pageCount}` : null);
			this.logger?.info?.(`[wiki] ${wikiId} ready (pages: ${result?.pageCount ?? "?"})`);
			await this.onBuildComplete(synced, "ready", null, ingestRunId);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (this.isDeleted(serviceId, wikiId, version)) {
				this.finishCancelled(serviceId, teamId, wikiId, { preserveRaw: this.isCancelledByReplace(serviceId, wikiId) });
				return;
			}
			this.store.updateWikiStatus(serviceId, wikiId, {
				status: "failed",
				internal_status: null,
				sync_error: msg.slice(0, 500)
			});
			const failed = this.store.getWikiById(serviceId, wikiId);
			if (failed) this.audit(failed, "failed", msg.slice(0, 500));
			this.logger?.warn?.(`[wiki] ${wikiId} failed: ${msg}`);
			await this.onBuildComplete(failed, "failed", msg, ingestRunId);
		}
	}
	/**
	* Post-build hook: generate summary (if synced) and callback TMC.
	* Never throws — runs after the main build is already committed.
	*/
	async onBuildComplete(row, status, errorMsg, ingestRunId) {
		if (!row || !this.callbackConfig) return;
		let summary = null;
		if (status === "ready") try {
			const pages = this.pageLs(row.service_id, row.team_id, row.wiki_id) ?? [];
			this.logger?.info?.(`[wiki] summary generation start (wikiId=${row.wiki_id}, pages=${pages.length}, status=${status})`);
			const { generateWikiSummary } = await import("./callback-JRJZ9NfS.mjs").then((n) => n.n);
			summary = await generateWikiSummary(row.wiki_id, row.name, pages.map((p) => ({
				title: p.title,
				description: p.description
			})), this.callbackConfig.resolveLlm(row.service_id));
			this.logger?.info?.(`[wiki] summary generation done (wikiId=${row.wiki_id}, len=${summary?.length ?? 0}, empty=${!summary})`);
			if (summary) this.store.updateWikiStatus(row.service_id, row.wiki_id, { summary });
		} catch (err) {
			this.logger?.warn?.(`[wiki] summary generation failed: ${String(err)}`);
		}
		const { callbackTMC } = await import("./callback-JRJZ9NfS.mjs").then((n) => n.n);
		await callbackTMC({
			knowledge_id: row.wiki_id,
			service_id: row.service_id,
			type: "wiki",
			status,
			summary,
			sync_error: errorMsg?.slice(0, 500) ?? null,
			timestamp: (/* @__PURE__ */ new Date()).toISOString(),
			...ingestRunId ? { run_id: ingestRunId } : {}
		}, this.callbackConfig);
	}
	async onIdle(wikiId) {
		await this.queue.onIdle(wikiId);
	}
};
/** 极简 frontmatter 解析（取 title/type/description/locked），与 manager 一致风格。 */
function parseFrontmatterMin(content) {
	const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
	const fm = fmMatch ? fmMatch[1] : "";
	const titleMatch = fm.match(/^title:\s*["']?(.+?)["']?\s*$/m);
	const typeMatch = fm.match(/^type:\s*["']?(.+?)["']?\s*$/m);
	const descMatch = fm.match(/^description:\s*["']?(.+?)["']?\s*$/m);
	const lockedMatch = fm.match(/^locked:\s*(true|false)\s*$/m);
	return {
		title: titleMatch ? titleMatch[1].trim() : "",
		type: typeMatch ? typeMatch[1].trim().toLowerCase() : "",
		description: descMatch ? descMatch[1].trim() : "",
		locked: lockedMatch ? lockedMatch[1] === "true" : false
	};
}
/**
* 在 frontmatter 中注入 `locked: true`：
* - 有 frontmatter：若已有 locked: 字段，强制改 true；否则在 frontmatter 末尾追加一行
* - 无 frontmatter：在文件最前面包一段 frontmatter（仅含 locked: true）
*
* 返回 { content, lockedInjected }；lockedInjected 表示**本次**是否真正补/改了 locked
* 字段（已是 true 也算 lockedInjected=false，因为没有改动）。
*/
function injectLockedTrue(content) {
	const fmMatch = content.match(/^---\n([\s\S]*?)\n---\n?/);
	if (!fmMatch) return {
		content: `---\nlocked: true\n---\n${content.startsWith("\n") ? content.slice(1) : content}`,
		lockedInjected: true
	};
	const fmBody = fmMatch[1];
	const lockedMatch = fmBody.match(/^locked:\s*(true|false)\s*$/m);
	if (lockedMatch) {
		if (lockedMatch[1] === "true") return {
			content,
			lockedInjected: false
		};
		const newFmBody = fmBody.replace(/^locked:\s*(true|false)\s*$/m, "locked: true");
		return {
			content: content.replace(fmBody, newFmBody),
			lockedInjected: true
		};
	}
	const newFmBody = fmBody.endsWith("\n") ? `${fmBody}locked: true` : `${fmBody}\nlocked: true`;
	return {
		content: content.replace(fmBody, newFmBody),
		lockedInjected: true
	};
}
//#endregion
//#region src/store/auto-sync-target.ts
/** 同步目标唯一键（带 kind 前缀，跨类型不冲突）。 */
function targetKey(kind, id) {
	return `${kind}:${id}`;
}
function toCodeGraphTarget(row) {
	return {
		kind: "code-graph",
		key: targetKey("code-graph", row.code_graph_id),
		serviceId: row.service_id,
		teamId: row.team_id,
		id: row.code_graph_id,
		row
	};
}
function toWikiTarget(row) {
	return {
		kind: "wiki",
		key: targetKey("wiki", row.wiki_id),
		serviceId: row.service_id,
		teamId: row.team_id,
		id: row.wiki_id,
		row
	};
}
//#endregion
//#region src/store/auto-sync-scheduler.ts
/**
* AutoSyncScheduler — 定时拉取 git 仓库并更新 codegraph 索引。
*
* 模型：FIFO 队列 + 定长 worker pool。
*   - Scanner：每 scanIntervalMs 扫描一次所有 ready 状态的仓库；
*     用 Set 去重（已入队或 worker 处理中的跳过）后 push 到内存 queue。
*   - Workers：常驻 maxConcurrentSyncs 个协程，FIFO 从 queue 取任务调
*     CodeGraphService.sync()；队列空时轮询等待，stop 后自然退出。
*
* 单仓库同步频率 = max(单次 sync 耗时, scanIntervalMs)。无额外冷却字段——
* 想控制频率直接调 SCAN_INTERVAL_MIN。
*
* 设计目标（源自需求）：
*   1. 定时感知 git 仓库更新，自动拉取最新代码并重建 codegraph 索引
*   2. 使用任务队列，避免突发性大量拉取打爆服务（并发受 worker 数硬限）
*   3. 队列内 + 处理中的仓库不重复入队（Set 去重，队列大小上界 = 仓库数）
*   4. 单个仓库同步失败不影响其他仓库（worker 吞异常继续消费）
*   5. 复用 CodeGraphService.sync() 已有的 busy/not_found 拒绝语义
*
* 环境变量配置：
*   - KNOWLEDGE_AUTO_SYNC_ENABLED: 启用开关 (default: false)
*   - KNOWLEDGE_AUTO_SYNC_SCAN_INTERVAL_MIN: 扫描周期（分钟）(default: 10)
*   - KNOWLEDGE_AUTO_SYNC_MAX_CONCURRENT: 全局最大并发同步数 (default: 3)
*/
const log$12 = createLogger$1("auto-sync-scheduler");
const MIN_MS = 60 * 1e3;
/** worker 空转时的轮询间隔（ms）。测试 fake timer 下也能被 advance。 */
const WORKER_IDLE_POLL_MS = 100;
/**
* 从环境变量解析配置，支持 fallback 默认值。
* 所有数值字段做 clamp 防止不合理配置。
*/
function resolveAutoSyncConfig(env = process.env) {
	const enabled = parseBoolean(env.KNOWLEDGE_AUTO_SYNC_ENABLED, false);
	const scanIntervalMin = clamp$1(parseFloat(env.KNOWLEDGE_AUTO_SYNC_SCAN_INTERVAL_MIN ?? "") || 10, 1, 60);
	const maxConcurrent = clamp$1(parseInt(env.KNOWLEDGE_AUTO_SYNC_MAX_CONCURRENT ?? "") || 3, 1, 20);
	return {
		enabled,
		scanIntervalMs: scanIntervalMin * MIN_MS,
		maxConcurrentSyncs: maxConcurrent
	};
}
var AutoSyncScheduler = class {
	store;
	cgService;
	config;
	wikiImporter;
	credentialStore;
	/** 启动延迟 + 周期 scan 的 timer。 */
	startupTimer = null;
	scanTimer = null;
	/** worker 空转 sleep 的 timer 集合（stop 时统一清理）。 */
	workerSleepTimers = /* @__PURE__ */ new Set();
	/** FIFO 待处理队列 + 去重 Set（存 target.key，跨类型不冲突）。 */
	queue = [];
	inFlight = /* @__PURE__ */ new Set();
	/** 当前正在执行 sync 的 worker 数。 */
	activeSyncs = 0;
	/** worker 数（常驻）。 */
	workerCount = 0;
	/** 停止标记。stop 后 workers 循环退出。 */
	stopped = true;
	/** 上一轮 scan 是否仍在进行。 */
	scanning = false;
	constructor(deps) {
		this.store = deps.store;
		this.cgService = deps.cgService;
		this.config = deps.config;
		this.wikiImporter = deps.wikiImporter;
		this.credentialStore = deps.credentialStore;
	}
	/**
	* 启动调度：
	*   - 延迟 30s 首扫（让 restore 先完成，避免抢磁盘）
	*   - 周期 scanIntervalMs 扫描
	*   - 启动 maxConcurrentSyncs 个常驻 worker
	*/
	start() {
		if (!this.config.enabled) {
			log$12.info("[auto-sync] disabled by config, skipping start");
			return;
		}
		if (!this.stopped) {
			log$12.warn("[auto-sync] already started");
			return;
		}
		this.stopped = false;
		log$12.info("[auto-sync] starting scheduler", {
			scanIntervalMs: this.config.scanIntervalMs,
			maxConcurrentSyncs: this.config.maxConcurrentSyncs
		});
		for (let i = 0; i < this.config.maxConcurrentSyncs; i++) {
			this.workerCount++;
			this.runWorker(i).finally(() => {
				this.workerCount--;
			});
		}
		const startupDelay = 3e4;
		this.startupTimer = setTimeout(() => {
			this.startupTimer = null;
			if (this.stopped) return;
			this.scan();
			this.scanTimer = setInterval(() => {
				if (this.stopped) return;
				this.scan();
			}, this.config.scanIntervalMs);
		}, startupDelay);
		log$12.info(`[auto-sync] first scan in ${startupDelay / 1e3}s`);
	}
	/** 停止调度器：取消 timer、通知 worker 退出（已在跑的 sync 自然完成）。 */
	stop() {
		this.stopped = true;
		if (this.startupTimer !== null) {
			clearTimeout(this.startupTimer);
			this.startupTimer = null;
		}
		if (this.scanTimer !== null) {
			clearInterval(this.scanTimer);
			this.scanTimer = null;
		}
		for (const t of this.workerSleepTimers) clearTimeout(t);
		this.workerSleepTimers.clear();
		log$12.info("[auto-sync] stopped");
	}
	/** 状态快照（管理 API 使用）。 */
	getStatus() {
		return {
			running: !this.stopped,
			activeSyncs: this.activeSyncs,
			queueLength: this.queue.length,
			scanning: this.scanning
		};
	}
	/** 手动触发一轮扫描（管理 API 使用）。不影响定时周期。disabled 时 no-op。 */
	triggerScan() {
		if (!this.config.enabled) {
			log$12.warn("[auto-sync] cannot trigger: scheduler is disabled");
			return;
		}
		log$12.info("[auto-sync] manual scan triggered");
		this.scan();
	}
	/**
	* 一轮扫描：
	*   1. 列出所有 ready 状态的 code-graph
	*   2. 用 inFlight Set 去重（队列内 / 处理中的不再入队）
	*   3. FIFO push 到 queue，worker 会自动消费
	*/
	async scan() {
		if (this.scanning) {
			log$12.debug("[auto-sync] previous scan still running, skip this round");
			return;
		}
		this.scanning = true;
		try {
			log$12.info("[auto-sync] scan started");
			const candidates = this.listSyncCandidates();
			if (candidates.length === 0) {
				log$12.info("[auto-sync] no ready repos");
				return;
			}
			let enqueued = 0;
			for (const target of candidates) {
				if (this.stopped) break;
				if (this.inFlight.has(target.key)) continue;
				this.inFlight.add(target.key);
				this.queue.push(target);
				enqueued++;
			}
			log$12.info(`[auto-sync] enqueued ${enqueued} repo(s) (queue=${this.queue.length}, active=${this.activeSyncs})`);
		} catch (err) {
			log$12.error(`[auto-sync] scan error: ${err instanceof Error ? err.message : String(err)}`);
		} finally {
			this.scanning = false;
		}
	}
	/**
	* 列出需要同步的 code-graph：只挑 status = ready 的。
	* 已在队列或 worker 处理中的仓库由 scan() 里的 inFlight Set 去重，不重复入队；
	* 单仓库的同步节奏天然由 max(sync 耗时, scanIntervalMs) 决定，无需额外冷却。
	*/
	listSyncCandidates() {
		const candidates = [];
		for (const ref of this.store.listSyncedCodeGraphs()) try {
			const row = this.store.getCodeGraph(ref.service_id, ref.team_id, ref.code_graph_id);
			if (!row) continue;
			if (row.status !== "ready") continue;
			candidates.push(toCodeGraphTarget(row));
		} catch (err) {
			log$12.warn(`[auto-sync] failed to check ${ref.code_graph_id}: ${err instanceof Error ? err.message : String(err)}`);
		}
		if (this.credentialStore) for (const ref of this.credentialStore.listAllByType("wiki")) try {
			const row = this.store.getWikiById(ref.serviceId, ref.resourceId);
			if (!row) continue;
			candidates.push(toWikiTarget(row));
		} catch (err) {
			log$12.warn(`[auto-sync] failed to check wiki ${ref.resourceId}: ${err instanceof Error ? err.message : String(err)}`);
		}
		return candidates;
	}
	/**
	* 一个常驻 worker：循环 shift 队列执行 sync；空则短睡后重试。
	* stop() 后 loop 自然退出。异常一律吞掉（记录日志），保证 worker 不死。
	*/
	async runWorker(workerIdx) {
		log$12.debug(`[auto-sync] worker#${workerIdx} started`);
		while (!this.stopped) {
			const target = this.queue.shift();
			if (!target) {
				await this.sleep(WORKER_IDLE_POLL_MS);
				continue;
			}
			this.activeSyncs++;
			try {
				await this.syncOne(target);
			} catch (err) {
				log$12.error(`[auto-sync] worker#${workerIdx} unexpected error: ${err instanceof Error ? err.message : String(err)}`);
			} finally {
				this.activeSyncs--;
				this.inFlight.delete(target.key);
			}
		}
		log$12.debug(`[auto-sync] worker#${workerIdx} exiting`);
	}
	/** 按目标类型分派。 */
	async syncOne(target) {
		return target.kind === "code-graph" ? this.syncCodeGraph(target) : this.syncWiki(target);
	}
	/** 对单个 code-graph 执行 sync（复用 CodeGraphService.sync 的判别联合）。 */
	async syncCodeGraph(t) {
		const row = t.row;
		const startMs = Date.now();
		log$12.info(`[auto-sync] sync ${row.code_graph_id} (${row.repo_url}@${row.branch})`);
		try {
			const result = await Promise.resolve(this.cgService.sync(row.service_id, row.team_id, row.code_graph_id, void 0));
			const durationMs = Date.now() - startMs;
			switch (result.kind) {
				case "ok":
					log$12.info(`[auto-sync] sync enqueued for ${row.code_graph_id} (took ${durationMs}ms)`);
					break;
				case "busy":
					log$12.debug(`[auto-sync] skip ${row.code_graph_id}: already ${result.status} (step: ${result.step})`);
					break;
				case "not_found":
					log$12.warn(`[auto-sync] skip ${row.code_graph_id}: not found (may have been deleted)`);
					break;
			}
		} catch (err) {
			log$12.error(`[auto-sync] sync failed for ${row.code_graph_id}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	/**
	* 同步一个外部 wiki：取 owner 令牌 → 调 WikiImportService 拉取 + ingest。
	*
	* 关键约束（设计 §5.4）：**失败不写 knowledge_wiki.sync_error** —— 那字段是
	* ingest 抽取错误，混用会导致"wiki 到底好不好"无法判断。同步失败只记日志。
	*
	* 当前 wiki provider（iWiki）尚未接入：无拉取服务时直接跳过，
	* 保证 code-graph 自动同步行为与改造前完全一致。
	*/
	async syncWiki(t) {
		const wiki = t.row;
		if (!this.wikiImporter) {
			log$12.debug(`[auto-sync] wiki sync skipped (no importer wired): ${wiki.wiki_id}`);
			return;
		}
		const cred = this.credentialStore?.get({
			type: "wiki",
			serviceId: t.serviceId,
			resourceId: wiki.wiki_id
		});
		if (!cred) {
			log$12.warn(`[auto-sync] wiki ${wiki.wiki_id} credential missing, skip sync`);
			return;
		}
		try {
			const n = await this.wikiImporter.run(t.serviceId, t.teamId, wiki.wiki_id, cred);
			log$12.info(`[auto-sync] wiki ${wiki.wiki_id} synced (${n} pages)`);
		} catch (err) {
			log$12.error(`[auto-sync] wiki sync failed for ${wiki.wiki_id}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}
	/** setTimeout 版 sleep，stop 时统一清理避免测试环境 timer 泄漏。 */
	sleep(ms) {
		return new Promise((resolve) => {
			const t = setTimeout(() => {
				this.workerSleepTimers.delete(t);
				resolve();
			}, ms);
			this.workerSleepTimers.add(t);
		});
	}
};
function parseBoolean(val, fallback) {
	if (val == null || val.trim() === "") return fallback;
	const v = val.trim().toLowerCase();
	return v === "true" || v === "1" || v === "yes" || v === "on";
}
function clamp$1(val, min, max) {
	return Math.max(min, Math.min(max, val));
}
//#endregion
//#region src/source-auth/credential-codec.ts
/**
* 凭据 base64 编解码（存储用；非加密）。
*
* 令牌以 base64 存入 `cred_secret`，使用时在内存解码。
* base64 不提供机密性：Node 的 base64 解码不抛异常，非法输入会产出乱码 ——
* 故必须**先**做字符集 + 长度校验，否则损坏内容会被当有效令牌拿去 clone。
*
* 保密性由访问控制承担（SQLite 文件权限 + 接口不回吐 + 明文不进日志），
* 不由本模块承担。详见设计文档 §4.1.3。
*/
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
/** UTF-8 → base64。空串返回空串（由调用方保证 secret 非空）。 */
function encodeSecret(plain) {
	return Buffer.from(plain, "utf8").toString("base64");
}
/** base64 → UTF-8。非法输入返回 null（不抛异常）。 */
function decodeSecret(b64) {
	if (!b64 || b64.length % 4 !== 0 || !B64_RE.test(b64)) return null;
	return Buffer.from(b64, "base64").toString("utf8");
}
//#endregion
//#region src/source-auth/credential-store.ts
/**
* CredentialStore —— 资源级凭据存取。
*
* 主键：(service_id, resource_type, resource_id)。凭据挂在资源上，与用户解耦。
* 存储：`cred_secret` 用 base64（非加密），使用时在内存解码，明文永不出 KS。
* 保密性由文件权限 + 接口不回吐 + 明文不进日志承担，见 §4.1.3。
*/
const log$11 = createLogger$1("source-auth-credential-store");
const nowIso = () => (/* @__PURE__ */ new Date()).toISOString();
function createCredentialStore(opts) {
	const { db } = opts;
	/** 组一个 where 三元组（复用度高）。 */
	const whereRef = (ref) => and(eq(knowledgeSourceCredential.serviceId, ref.serviceId), eq(knowledgeSourceCredential.resourceType, ref.type), eq(knowledgeSourceCredential.resourceId, ref.resourceId));
	const rowToStatus = (row) => ({
		resource_type: row.resourceType,
		resource_id: row.resourceId,
		provider_id: row.providerId,
		cred_kind: row.credKind,
		last_verified_at: row.lastVerifiedAt,
		updated_at: row.updatedAt
	});
	return {
		get(ref) {
			const row = db.select().from(knowledgeSourceCredential).where(whereRef(ref)).get();
			if (!row) return null;
			const secret = decodeSecret(row.credSecret);
			if (secret === null) {
				log$11.warn("credential secret malformed, treating as missing", {
					resourceType: ref.type,
					resourceId: ref.resourceId
				});
				return null;
			}
			let extra;
			if (row.credExtraJson) try {
				extra = JSON.parse(row.credExtraJson);
			} catch {
				log$11.warn("credential extra_json malformed, ignored", {
					resourceType: ref.type,
					resourceId: ref.resourceId
				});
			}
			return {
				kind: row.credKind,
				secret,
				username: row.credUsername ?? void 0,
				extra
			};
		},
		put(ref, cred, providerId, updatedBy) {
			if (!cred.secret) throw new Error("credential secret must be non-empty");
			const credSecret = encodeSecret(cred.secret);
			const extraJson = cred.extra && Object.keys(cred.extra).length > 0 ? JSON.stringify(cred.extra) : null;
			const ts = nowIso();
			const values = {
				serviceId: ref.serviceId,
				resourceType: ref.type,
				resourceId: ref.resourceId,
				providerId,
				credKind: cred.kind,
				credSecret,
				credUsername: cred.username ?? null,
				credExtraJson: extraJson,
				lastVerifiedAt: null,
				createdBy: updatedBy ?? null,
				updatedBy: updatedBy ?? null,
				createdAt: ts,
				updatedAt: ts
			};
			db.insert(knowledgeSourceCredential).values(values).onConflictDoUpdate({
				target: [
					knowledgeSourceCredential.serviceId,
					knowledgeSourceCredential.resourceType,
					knowledgeSourceCredential.resourceId
				],
				set: {
					providerId: values.providerId,
					credKind: values.credKind,
					credSecret: values.credSecret,
					credUsername: values.credUsername,
					credExtraJson: values.credExtraJson,
					updatedBy: values.updatedBy,
					updatedAt: values.updatedAt
				}
			}).run();
			log$11.info("credential saved", {
				resourceType: ref.type,
				resourceId: ref.resourceId,
				providerId,
				kind: cred.kind
			});
		},
		delete(ref) {
			return (db.delete(knowledgeSourceCredential).where(whereRef(ref)).run().changes ?? 0) > 0;
		},
		status(ref) {
			const row = db.select({
				resourceType: knowledgeSourceCredential.resourceType,
				resourceId: knowledgeSourceCredential.resourceId,
				providerId: knowledgeSourceCredential.providerId,
				credKind: knowledgeSourceCredential.credKind,
				lastVerifiedAt: knowledgeSourceCredential.lastVerifiedAt,
				updatedAt: knowledgeSourceCredential.updatedAt
			}).from(knowledgeSourceCredential).where(whereRef(ref)).get();
			return row ? rowToStatus(row) : null;
		},
		listAllByType(type) {
			return db.select({
				serviceId: knowledgeSourceCredential.serviceId,
				resourceId: knowledgeSourceCredential.resourceId
			}).from(knowledgeSourceCredential).where(eq(knowledgeSourceCredential.resourceType, type)).all().map((r) => ({
				serviceId: r.serviceId,
				resourceId: r.resourceId
			}));
		},
		recordVerify(ref) {
			db.update(knowledgeSourceCredential).set({
				lastVerifiedAt: nowIso(),
				updatedAt: nowIso()
			}).where(whereRef(ref)).run();
		}
	};
}
//#endregion
//#region src/code-source/clone-url.ts
var CloneUrlError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "CloneUrlError";
	}
};
/**
* 底层 URL basic-auth 编码工具（无业务，不判 kind）。
*
* 输入 `{user, pass}` 与仓库 URL → 输出 `https://<user>:<pass>@host/...`。
* user / pass 都做 URL 编码；只放行 https。
*/
function injectBasicAuth(repoUrl, auth) {
	const url = tryParse(stripCredentials(repoUrl));
	if (!url) throw new CloneUrlError(`invalid repo URL: ${repoUrl}`);
	if (url.protocol !== "https:") throw new CloneUrlError(`repo URL must be https:// (got ${url.protocol}//)`);
	if (!auth.user) throw new CloneUrlError("basic-auth user is required");
	if (!auth.pass) throw new CloneUrlError("basic-auth pass is required");
	url.username = encodeURIComponent(auth.user);
	url.password = encodeURIComponent(auth.pass);
	return url.toString();
}
/**
* 把 URL 里的凭据剥掉（clone 完成后落回 .git/config 用的干净地址）。
* 幂等：干净地址传进来原样返回。
*
* ⚠ **SSH 地址必须原样返回**：`git@` / `ssh://git@` 里的 `git` 是 SSH 登录用户，
* 不是凭据。用 `new URL()` 清空 username 会把它一并删掉，变成
* `ssh://host:2222/path.git` —— GitLab/GitHub 的 SSH 端点只接受 `git` 用户，
* 于是 clone 必然认证失败（表现为"SSH 认证失败"但公钥其实没问题）。
*
* 不 import source-fetcher 的 isSshUrl 以避免循环依赖（source-fetcher ← code-source），
* 这里用同规则的本地判定。
*/
function stripCredentials(repoUrl) {
	const v = (repoUrl ?? "").trim();
	if (v.startsWith("git@") || v.startsWith("ssh://")) return repoUrl;
	const url = tryParse(v);
	if (!url) return repoUrl;
	url.username = "";
	url.password = "";
	return url.toString();
}
function tryParse(s) {
	try {
		return new URL(s);
	} catch {
		return null;
	}
}
/**
* provider-aware 派发入口。
*
* 优先级：
*   1. `provider.applyToCloneUrl`（provider 完全接管）
*   2. `provider.authMethod.buildCloneUrl`（默认，按认证方式分派）
*/
function buildCloneUrl(provider, repoUrl, cred) {
	if (provider.applyToCloneUrl) return provider.applyToCloneUrl(repoUrl, cred);
	return provider.authMethod.buildCloneUrl(repoUrl, cred, provider.cloneUsername);
}
//#endregion
//#region src/code-source/auth-methods/bearer.ts
/**
* bearer —— PAT / token 类认证。
*
* 用户只填一个"访问令牌"字段；basic-auth 用户名由各平台协议规定，
* 由 provider 通过 `cloneUsername` 声明（具体取值不在本文档固化）。
*
* URL 形态：`https://<cloneUsername>:<secret>@host/repo.git`
*/
const bearerAuthMethod = {
	kind: "bearer",
	formFields: [{
		name: "secret",
		secret: true,
		required: true
	}],
	buildCredential(form) {
		if (!form.secret) throw new Error("token is required");
		return { secret: form.secret };
	},
	buildCloneUrl(repoUrl, cred, cloneUsername) {
		if (!cloneUsername) throw new Error("bearer auth requires provider.cloneUsername (e.g. 'private' / 'x-access-token')");
		return injectBasicAuth(repoUrl, {
			user: cloneUsername,
			pass: cred.secret
		});
	}
};
//#endregion
//#region src/code-source/providers/index.ts
/** 全部内置 provider（是否启用由 CODE_SOURCE_ENABLED 过滤，不代表全部会展示给用户）。 */
const BUILTIN_PROVIDERS$1 = [{
	id: "gongfeng",
	authMethod: bearerAuthMethod,
	cloneUsername: "private",
	sitePaths: { tokenDoc: "profile/account" }
}];
/** 恒启用的协议级来源（不受部署配置过滤）。 */
const ALWAYS_ON_PROVIDERS = [sshProvider];
//#endregion
//#region src/code-source/registry.ts
/**
* CodeSourceRegistry —— provider 注册中心。
*
* 职责：
*   1. 按 `CODE_SOURCE_ENABLED` 从内置 provider 集合中挑选启用的
*   2. 提供 `get(id)` 让业务层拿到 provider 实例
*   3. 提供 `list()` 生成前端下拉 + 表单驱动用的元数据（含认证方式的表单字段清单）
*
* **注册中心不感知任何具体平台或认证方式**——两者都只在各自目录里。
*
* 部署配置：
*   CODE_SOURCE_ENABLED=<id1>,<id2>
*   CODE_SOURCE_<UPPER_ID>_SITE_BASE_URL=...
*/
function env$1(key) {
	const v = process.env[key];
	return v === void 0 || v.trim() === "" ? void 0 : v.trim();
}
function envKey$1(id, suffix) {
	return `CODE_SOURCE_${id.toUpperCase().replace(/-/g, "_")}_${suffix}`;
}
function joinSitePath$1(base, path) {
	return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}
function enabledIds$1() {
	const raw = env$1("CODE_SOURCE_ENABLED");
	if (!raw) return [];
	return raw.split(",").map((s) => s.trim()).filter(Boolean);
}
/**
* 由 provider + 部署配置生成前端表单驱动元数据。
*
* 令牌页 URL = 部署配的站点根 + provider 内置的站内路径。
* 站点根未配置 → 不展示「如何获取令牌？」入口。
*/
function toMeta$1(provider) {
	const siteBase = env$1(envKey$1(provider.id, "SITE_BASE_URL"));
	const tokenPath = provider.sitePaths.tokenDoc;
	const tokenDocUrl = siteBase && tokenPath ? joinSitePath$1(siteBase, tokenPath) : siteBase ?? void 0;
	return {
		id: provider.id,
		auth_method: provider.authMethod.kind,
		form_fields: provider.authMethod.formFields,
		token_doc_url: tokenDocUrl
	};
}
var CodeSourceRegistry = class {
	providers = /* @__PURE__ */ new Map();
	/**
	* @param ids 显式启用列表（测试注入用）；不传 → 从 `CODE_SOURCE_ENABLED` 读
	* @param builtins 内置 provider（测试注入用）；不传 → 用 BUILTIN_PROVIDERS
	*/
	constructor(ids, builtins = BUILTIN_PROVIDERS$1) {
		const enabledSet = new Set(ids ?? enabledIds$1());
		for (const p of ALWAYS_ON_PROVIDERS) this.providers.set(p.id, p);
		for (const p of builtins) if (enabledSet.has(p.id)) this.providers.set(p.id, p);
		for (const id of enabledSet) if (!this.providers.has(id)) this.providers.set(id, {
			id,
			authMethod: bearerAuthMethod,
			sitePaths: {}
		});
	}
	register(provider) {
		this.providers.set(provider.id, provider);
	}
	get(id) {
		return this.providers.get(id);
	}
	list() {
		return Array.from(this.providers.values()).map(toMeta$1);
	}
};
//#endregion
//#region node_modules/graphology/dist/graphology.mjs
/**
* Graphology Utilities
* =====================
*
* Collection of helpful functions used by the implementation.
*/
/**
* Object.assign-like polyfill.
*
* @param  {object} target       - First object.
* @param  {object} [...objects] - Objects to merge.
* @return {object}
*/
function assignPolyfill() {
	const target = arguments[0];
	for (let i = 1, l = arguments.length; i < l; i++) {
		if (!arguments[i]) continue;
		for (const k in arguments[i]) target[k] = arguments[i][k];
	}
	return target;
}
let assign = assignPolyfill;
if (typeof Object.assign === "function") assign = Object.assign;
/**
* Function returning the first matching edge for given path.
* Note: this function does not check the existence of source & target. This
* must be performed by the caller.
*
* @param  {Graph}  graph  - Target graph.
* @param  {any}    source - Source node.
* @param  {any}    target - Target node.
* @param  {string} type   - Type of the edge (mixed, directed or undirected).
* @return {string|null}
*/
function getMatchingEdge(graph, source, target, type) {
	const sourceData = graph._nodes.get(source);
	let edge = null;
	if (!sourceData) return edge;
	if (type === "mixed") edge = sourceData.out && sourceData.out[target] || sourceData.undirected && sourceData.undirected[target];
	else if (type === "directed") edge = sourceData.out && sourceData.out[target];
	else edge = sourceData.undirected && sourceData.undirected[target];
	return edge;
}
/**
* Checks whether the given value is a plain object.
*
* @param  {mixed}   value - Target value.
* @return {boolean}
*/
function isPlainObject(value) {
	return typeof value === "object" && value !== null;
}
/**
* Checks whether the given object is empty.
*
* @param  {object}  o - Target Object.
* @return {boolean}
*/
function isEmpty(o) {
	let k;
	for (k in o) return false;
	return true;
}
/**
* Creates a "private" property for the given member name by concealing it
* using the `enumerable` option.
*
* @param {object} target - Target object.
* @param {string} name   - Member name.
*/
function privateProperty(target, name, value) {
	Object.defineProperty(target, name, {
		enumerable: false,
		configurable: false,
		writable: true,
		value
	});
}
/**
* Creates a read-only property for the given member name & the given getter.
*
* @param {object}   target - Target object.
* @param {string}   name   - Member name.
* @param {mixed}    value  - The attached getter or fixed value.
*/
function readOnlyProperty(target, name, value) {
	const descriptor = {
		enumerable: true,
		configurable: true
	};
	if (typeof value === "function") descriptor.get = value;
	else {
		descriptor.value = value;
		descriptor.writable = false;
	}
	Object.defineProperty(target, name, descriptor);
}
/**
* Returns whether the given object constitute valid hints.
*
* @param {object} hints - Target object.
*/
function validateHints(hints) {
	if (!isPlainObject(hints)) return false;
	if (hints.attributes && !Array.isArray(hints.attributes)) return false;
	return true;
}
/**
* Creates a function generating incremental ids for edges.
*
* @return {function}
*/
function incrementalIdStartingFromRandomByte() {
	let i = Math.floor(Math.random() * 256) & 255;
	return () => {
		return i++;
	};
}
/**
* Chains multiple iterators into a single iterator.
*
* @param {...Iterator} iterables
* @returns {Iterator}
*/
function chain() {
	const iterables = arguments;
	let current = null;
	let i = -1;
	return {
		[Symbol.iterator]() {
			return this;
		},
		next() {
			let step = null;
			do {
				if (current === null) {
					i++;
					if (i >= iterables.length) return { done: true };
					current = iterables[i][Symbol.iterator]();
				}
				step = current.next();
				if (step.done) {
					current = null;
					continue;
				}
				break;
			} while (true);
			return step;
		}
	};
}
function emptyIterator() {
	return {
		[Symbol.iterator]() {
			return this;
		},
		next() {
			return { done: true };
		}
	};
}
/**
* Graphology Custom Errors
* =========================
*
* Defining custom errors for ease of use & easy unit tests across
* implementations (normalized typology rather than relying on error
* messages to check whether the correct error was found).
*/
var GraphError = class extends Error {
	constructor(message) {
		super();
		this.name = "GraphError";
		this.message = message;
	}
};
var InvalidArgumentsGraphError = class InvalidArgumentsGraphError extends GraphError {
	constructor(message) {
		super(message);
		this.name = "InvalidArgumentsGraphError";
		if (typeof Error.captureStackTrace === "function") Error.captureStackTrace(this, InvalidArgumentsGraphError.prototype.constructor);
	}
};
var NotFoundGraphError = class NotFoundGraphError extends GraphError {
	constructor(message) {
		super(message);
		this.name = "NotFoundGraphError";
		if (typeof Error.captureStackTrace === "function") Error.captureStackTrace(this, NotFoundGraphError.prototype.constructor);
	}
};
var UsageGraphError = class UsageGraphError extends GraphError {
	constructor(message) {
		super(message);
		this.name = "UsageGraphError";
		if (typeof Error.captureStackTrace === "function") Error.captureStackTrace(this, UsageGraphError.prototype.constructor);
	}
};
/**
* Graphology Internal Data Classes
* =================================
*
* Internal classes hopefully reduced to structs by engines & storing
* necessary information for nodes & edges.
*
* Note that those classes don't rely on the `class` keyword to avoid some
* cruft introduced by most of ES2015 transpilers.
*/
/**
* MixedNodeData class.
*
* @constructor
* @param {string} string     - The node's key.
* @param {object} attributes - Node's attributes.
*/
function MixedNodeData(key, attributes) {
	this.key = key;
	this.attributes = attributes;
	this.clear();
}
MixedNodeData.prototype.clear = function() {
	this.inDegree = 0;
	this.outDegree = 0;
	this.undirectedDegree = 0;
	this.undirectedLoops = 0;
	this.directedLoops = 0;
	this.in = {};
	this.out = {};
	this.undirected = {};
};
/**
* DirectedNodeData class.
*
* @constructor
* @param {string} string     - The node's key.
* @param {object} attributes - Node's attributes.
*/
function DirectedNodeData(key, attributes) {
	this.key = key;
	this.attributes = attributes;
	this.clear();
}
DirectedNodeData.prototype.clear = function() {
	this.inDegree = 0;
	this.outDegree = 0;
	this.directedLoops = 0;
	this.in = {};
	this.out = {};
};
/**
* UndirectedNodeData class.
*
* @constructor
* @param {string} string     - The node's key.
* @param {object} attributes - Node's attributes.
*/
function UndirectedNodeData(key, attributes) {
	this.key = key;
	this.attributes = attributes;
	this.clear();
}
UndirectedNodeData.prototype.clear = function() {
	this.undirectedDegree = 0;
	this.undirectedLoops = 0;
	this.undirected = {};
};
/**
* EdgeData class.
*
* @constructor
* @param {boolean} undirected   - Whether the edge is undirected.
* @param {string}  string       - The edge's key.
* @param {string}  source       - Source of the edge.
* @param {string}  target       - Target of the edge.
* @param {object}  attributes   - Edge's attributes.
*/
function EdgeData(undirected, key, source, target, attributes) {
	this.key = key;
	this.attributes = attributes;
	this.undirected = undirected;
	this.source = source;
	this.target = target;
}
EdgeData.prototype.attach = function() {
	let outKey = "out";
	let inKey = "in";
	if (this.undirected) outKey = inKey = "undirected";
	const source = this.source.key;
	const target = this.target.key;
	this.source[outKey][target] = this;
	if (this.undirected && source === target) return;
	this.target[inKey][source] = this;
};
EdgeData.prototype.attachMulti = function() {
	let outKey = "out";
	let inKey = "in";
	const source = this.source.key;
	const target = this.target.key;
	if (this.undirected) outKey = inKey = "undirected";
	const adj = this.source[outKey];
	const head = adj[target];
	if (typeof head === "undefined") {
		adj[target] = this;
		if (!(this.undirected && source === target)) this.target[inKey][source] = this;
		return;
	}
	head.previous = this;
	this.next = head;
	adj[target] = this;
	this.target[inKey][source] = this;
};
EdgeData.prototype.detach = function() {
	const source = this.source.key;
	const target = this.target.key;
	let outKey = "out";
	let inKey = "in";
	if (this.undirected) outKey = inKey = "undirected";
	delete this.source[outKey][target];
	delete this.target[inKey][source];
};
EdgeData.prototype.detachMulti = function() {
	const source = this.source.key;
	const target = this.target.key;
	let outKey = "out";
	let inKey = "in";
	if (this.undirected) outKey = inKey = "undirected";
	if (this.previous === void 0) if (this.next === void 0) {
		delete this.source[outKey][target];
		delete this.target[inKey][source];
	} else {
		this.next.previous = void 0;
		this.source[outKey][target] = this.next;
		this.target[inKey][source] = this.next;
	}
	else {
		this.previous.next = this.next;
		if (this.next !== void 0) this.next.previous = this.previous;
	}
};
/**
* Graphology Node Attributes methods
* ===================================
*/
const NODE = 0;
const SOURCE = 1;
const TARGET = 2;
const OPPOSITE = 3;
function findRelevantNodeData(graph, method, mode, nodeOrEdge, nameOrEdge, add1, add2) {
	let nodeData, edgeData, arg1, arg2;
	nodeOrEdge = "" + nodeOrEdge;
	if (mode === NODE) {
		nodeData = graph._nodes.get(nodeOrEdge);
		if (!nodeData) throw new NotFoundGraphError(`Graph.${method}: could not find the "${nodeOrEdge}" node in the graph.`);
		arg1 = nameOrEdge;
		arg2 = add1;
	} else if (mode === OPPOSITE) {
		nameOrEdge = "" + nameOrEdge;
		edgeData = graph._edges.get(nameOrEdge);
		if (!edgeData) throw new NotFoundGraphError(`Graph.${method}: could not find the "${nameOrEdge}" edge in the graph.`);
		const source = edgeData.source.key;
		const target = edgeData.target.key;
		if (nodeOrEdge === source) nodeData = edgeData.target;
		else if (nodeOrEdge === target) nodeData = edgeData.source;
		else throw new NotFoundGraphError(`Graph.${method}: the "${nodeOrEdge}" node is not attached to the "${nameOrEdge}" edge (${source}, ${target}).`);
		arg1 = add1;
		arg2 = add2;
	} else {
		edgeData = graph._edges.get(nodeOrEdge);
		if (!edgeData) throw new NotFoundGraphError(`Graph.${method}: could not find the "${nodeOrEdge}" edge in the graph.`);
		if (mode === SOURCE) nodeData = edgeData.source;
		else nodeData = edgeData.target;
		arg1 = nameOrEdge;
		arg2 = add1;
	}
	return [
		nodeData,
		arg1,
		arg2
	];
}
function attachNodeAttributeGetter(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge, add1) {
		const [data, name] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge, add1);
		return data.attributes[name];
	};
}
function attachNodeAttributesGetter(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge) {
		const [data] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge);
		return data.attributes;
	};
}
function attachNodeAttributeChecker(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge, add1) {
		const [data, name] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge, add1);
		return data.attributes.hasOwnProperty(name);
	};
}
function attachNodeAttributeSetter(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge, add1, add2) {
		const [data, name, value] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge, add1, add2);
		data.attributes[name] = value;
		this.emit("nodeAttributesUpdated", {
			key: data.key,
			type: "set",
			attributes: data.attributes,
			name
		});
		return this;
	};
}
function attachNodeAttributeUpdater(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge, add1, add2) {
		const [data, name, updater] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge, add1, add2);
		if (typeof updater !== "function") throw new InvalidArgumentsGraphError(`Graph.${method}: updater should be a function.`);
		const attributes = data.attributes;
		attributes[name] = updater(attributes[name]);
		this.emit("nodeAttributesUpdated", {
			key: data.key,
			type: "set",
			attributes: data.attributes,
			name
		});
		return this;
	};
}
function attachNodeAttributeRemover(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge, add1) {
		const [data, name] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge, add1);
		delete data.attributes[name];
		this.emit("nodeAttributesUpdated", {
			key: data.key,
			type: "remove",
			attributes: data.attributes,
			name
		});
		return this;
	};
}
function attachNodeAttributesReplacer(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge, add1) {
		const [data, attributes] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge, add1);
		if (!isPlainObject(attributes)) throw new InvalidArgumentsGraphError(`Graph.${method}: provided attributes are not a plain object.`);
		data.attributes = attributes;
		this.emit("nodeAttributesUpdated", {
			key: data.key,
			type: "replace",
			attributes: data.attributes
		});
		return this;
	};
}
function attachNodeAttributesMerger(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge, add1) {
		const [data, attributes] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge, add1);
		if (!isPlainObject(attributes)) throw new InvalidArgumentsGraphError(`Graph.${method}: provided attributes are not a plain object.`);
		assign(data.attributes, attributes);
		this.emit("nodeAttributesUpdated", {
			key: data.key,
			type: "merge",
			attributes: data.attributes,
			data: attributes
		});
		return this;
	};
}
function attachNodeAttributesUpdater(Class, method, mode) {
	Class.prototype[method] = function(nodeOrEdge, nameOrEdge, add1) {
		const [data, updater] = findRelevantNodeData(this, method, mode, nodeOrEdge, nameOrEdge, add1);
		if (typeof updater !== "function") throw new InvalidArgumentsGraphError(`Graph.${method}: provided updater is not a function.`);
		data.attributes = updater(data.attributes);
		this.emit("nodeAttributesUpdated", {
			key: data.key,
			type: "update",
			attributes: data.attributes
		});
		return this;
	};
}
/**
* List of methods to attach.
*/
const NODE_ATTRIBUTES_METHODS = [
	{
		name: (element) => `get${element}Attribute`,
		attacher: attachNodeAttributeGetter
	},
	{
		name: (element) => `get${element}Attributes`,
		attacher: attachNodeAttributesGetter
	},
	{
		name: (element) => `has${element}Attribute`,
		attacher: attachNodeAttributeChecker
	},
	{
		name: (element) => `set${element}Attribute`,
		attacher: attachNodeAttributeSetter
	},
	{
		name: (element) => `update${element}Attribute`,
		attacher: attachNodeAttributeUpdater
	},
	{
		name: (element) => `remove${element}Attribute`,
		attacher: attachNodeAttributeRemover
	},
	{
		name: (element) => `replace${element}Attributes`,
		attacher: attachNodeAttributesReplacer
	},
	{
		name: (element) => `merge${element}Attributes`,
		attacher: attachNodeAttributesMerger
	},
	{
		name: (element) => `update${element}Attributes`,
		attacher: attachNodeAttributesUpdater
	}
];
/**
* Attach every attributes-related methods to a Graph class.
*
* @param {function} Graph - Target class.
*/
function attachNodeAttributesMethods(Graph) {
	NODE_ATTRIBUTES_METHODS.forEach(function({ name, attacher }) {
		attacher(Graph, name("Node"), NODE);
		attacher(Graph, name("Source"), SOURCE);
		attacher(Graph, name("Target"), TARGET);
		attacher(Graph, name("Opposite"), OPPOSITE);
	});
}
/**
* Graphology Edge Attributes methods
* ===================================
*/
/**
* Attach an attribute getter method onto the provided class.
*
* @param {function} Class         - Target class.
* @param {string}   method        - Method name.
* @param {string}   type          - Type of the edge to find.
*/
function attachEdgeAttributeGetter(Class, method, type) {
	/**
	* Get the desired attribute for the given element (node or edge).
	*
	* Arity 2:
	* @param  {any}    element - Target element.
	* @param  {string} name    - Attribute's name.
	*
	* Arity 3 (only for edges):
	* @param  {any}     source - Source element.
	* @param  {any}     target - Target element.
	* @param  {string}  name   - Attribute's name.
	*
	* @return {mixed}          - The attribute's value.
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element, name) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 2) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element;
			const target = "" + name;
			name = arguments[2];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		return data.attributes[name];
	};
}
/**
* Attach an attributes getter method onto the provided class.
*
* @param {function} Class       - Target class.
* @param {string}   method      - Method name.
* @param {string}   type        - Type of the edge to find.
*/
function attachEdgeAttributesGetter(Class, method, type) {
	/**
	* Retrieves all the target element's attributes.
	*
	* Arity 2:
	* @param  {any}    element - Target element.
	*
	* Arity 3 (only for edges):
	* @param  {any}     source - Source element.
	* @param  {any}     target - Target element.
	*
	* @return {object}          - The element's attributes.
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 1) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element, target = "" + arguments[1];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		return data.attributes;
	};
}
/**
* Attach an attribute checker method onto the provided class.
*
* @param {function} Class       - Target class.
* @param {string}   method      - Method name.
* @param {string}   type        - Type of the edge to find.
*/
function attachEdgeAttributeChecker(Class, method, type) {
	/**
	* Checks whether the desired attribute is set for the given element (node or edge).
	*
	* Arity 2:
	* @param  {any}    element - Target element.
	* @param  {string} name    - Attribute's name.
	*
	* Arity 3 (only for edges):
	* @param  {any}     source - Source element.
	* @param  {any}     target - Target element.
	* @param  {string}  name   - Attribute's name.
	*
	* @return {boolean}
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element, name) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 2) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element;
			const target = "" + name;
			name = arguments[2];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		return data.attributes.hasOwnProperty(name);
	};
}
/**
* Attach an attribute setter method onto the provided class.
*
* @param {function} Class         - Target class.
* @param {string}   method        - Method name.
* @param {string}   type          - Type of the edge to find.
*/
function attachEdgeAttributeSetter(Class, method, type) {
	/**
	* Set the desired attribute for the given element (node or edge).
	*
	* Arity 2:
	* @param  {any}    element - Target element.
	* @param  {string} name    - Attribute's name.
	* @param  {mixed}  value   - New attribute value.
	*
	* Arity 3 (only for edges):
	* @param  {any}     source - Source element.
	* @param  {any}     target - Target element.
	* @param  {string}  name   - Attribute's name.
	* @param  {mixed}  value   - New attribute value.
	*
	* @return {Graph}          - Returns itself for chaining.
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element, name, value) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 3) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element;
			const target = "" + name;
			name = arguments[2];
			value = arguments[3];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		data.attributes[name] = value;
		this.emit("edgeAttributesUpdated", {
			key: data.key,
			type: "set",
			attributes: data.attributes,
			name
		});
		return this;
	};
}
/**
* Attach an attribute updater method onto the provided class.
*
* @param {function} Class         - Target class.
* @param {string}   method        - Method name.
* @param {string}   type          - Type of the edge to find.
*/
function attachEdgeAttributeUpdater(Class, method, type) {
	/**
	* Update the desired attribute for the given element (node or edge) using
	* the provided function.
	*
	* Arity 2:
	* @param  {any}      element - Target element.
	* @param  {string}   name    - Attribute's name.
	* @param  {function} updater - Updater function.
	*
	* Arity 3 (only for edges):
	* @param  {any}      source  - Source element.
	* @param  {any}      target  - Target element.
	* @param  {string}   name    - Attribute's name.
	* @param  {function} updater - Updater function.
	*
	* @return {Graph}            - Returns itself for chaining.
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element, name, updater) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 3) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element;
			const target = "" + name;
			name = arguments[2];
			updater = arguments[3];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		if (typeof updater !== "function") throw new InvalidArgumentsGraphError(`Graph.${method}: updater should be a function.`);
		data.attributes[name] = updater(data.attributes[name]);
		this.emit("edgeAttributesUpdated", {
			key: data.key,
			type: "set",
			attributes: data.attributes,
			name
		});
		return this;
	};
}
/**
* Attach an attribute remover method onto the provided class.
*
* @param {function} Class         - Target class.
* @param {string}   method        - Method name.
* @param {string}   type          - Type of the edge to find.
*/
function attachEdgeAttributeRemover(Class, method, type) {
	/**
	* Remove the desired attribute for the given element (node or edge).
	*
	* Arity 2:
	* @param  {any}    element - Target element.
	* @param  {string} name    - Attribute's name.
	*
	* Arity 3 (only for edges):
	* @param  {any}     source - Source element.
	* @param  {any}     target - Target element.
	* @param  {string}  name   - Attribute's name.
	*
	* @return {Graph}          - Returns itself for chaining.
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element, name) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 2) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element;
			const target = "" + name;
			name = arguments[2];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		delete data.attributes[name];
		this.emit("edgeAttributesUpdated", {
			key: data.key,
			type: "remove",
			attributes: data.attributes,
			name
		});
		return this;
	};
}
/**
* Attach an attribute replacer method onto the provided class.
*
* @param {function} Class         - Target class.
* @param {string}   method        - Method name.
* @param {string}   type          - Type of the edge to find.
*/
function attachEdgeAttributesReplacer(Class, method, type) {
	/**
	* Replace the attributes for the given element (node or edge).
	*
	* Arity 2:
	* @param  {any}    element    - Target element.
	* @param  {object} attributes - New attributes.
	*
	* Arity 3 (only for edges):
	* @param  {any}     source     - Source element.
	* @param  {any}     target     - Target element.
	* @param  {object}  attributes - New attributes.
	*
	* @return {Graph}              - Returns itself for chaining.
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element, attributes) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 2) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element, target = "" + attributes;
			attributes = arguments[2];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		if (!isPlainObject(attributes)) throw new InvalidArgumentsGraphError(`Graph.${method}: provided attributes are not a plain object.`);
		data.attributes = attributes;
		this.emit("edgeAttributesUpdated", {
			key: data.key,
			type: "replace",
			attributes: data.attributes
		});
		return this;
	};
}
/**
* Attach an attribute merger method onto the provided class.
*
* @param {function} Class         - Target class.
* @param {string}   method        - Method name.
* @param {string}   type          - Type of the edge to find.
*/
function attachEdgeAttributesMerger(Class, method, type) {
	/**
	* Merge the attributes for the given element (node or edge).
	*
	* Arity 2:
	* @param  {any}    element    - Target element.
	* @param  {object} attributes - Attributes to merge.
	*
	* Arity 3 (only for edges):
	* @param  {any}     source     - Source element.
	* @param  {any}     target     - Target element.
	* @param  {object}  attributes - Attributes to merge.
	*
	* @return {Graph}              - Returns itself for chaining.
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element, attributes) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 2) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element, target = "" + attributes;
			attributes = arguments[2];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		if (!isPlainObject(attributes)) throw new InvalidArgumentsGraphError(`Graph.${method}: provided attributes are not a plain object.`);
		assign(data.attributes, attributes);
		this.emit("edgeAttributesUpdated", {
			key: data.key,
			type: "merge",
			attributes: data.attributes,
			data: attributes
		});
		return this;
	};
}
/**
* Attach an attribute updater method onto the provided class.
*
* @param {function} Class         - Target class.
* @param {string}   method        - Method name.
* @param {string}   type          - Type of the edge to find.
*/
function attachEdgeAttributesUpdater(Class, method, type) {
	/**
	* Update the attributes of the given element (node or edge).
	*
	* Arity 2:
	* @param  {any}      element - Target element.
	* @param  {function} updater - Updater function.
	*
	* Arity 3 (only for edges):
	* @param  {any}      source  - Source element.
	* @param  {any}      target  - Target element.
	* @param  {function} updater - Updater function.
	*
	* @return {Graph}            - Returns itself for chaining.
	*
	* @throws {Error} - Will throw if too many arguments are provided.
	* @throws {Error} - Will throw if any of the elements is not found.
	*/
	Class.prototype[method] = function(element, updater) {
		let data;
		if (this.type !== "mixed" && type !== "mixed" && type !== this.type) throw new UsageGraphError(`Graph.${method}: cannot find this type of edges in your ${this.type} graph.`);
		if (arguments.length > 2) {
			if (this.multi) throw new UsageGraphError(`Graph.${method}: cannot use a {source,target} combo when asking about an edge's attributes in a MultiGraph since we cannot infer the one you want information about.`);
			const source = "" + element, target = "" + updater;
			updater = arguments[2];
			data = getMatchingEdge(this, source, target, type);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find an edge for the given path ("${source}" - "${target}").`);
		} else {
			if (type !== "mixed") throw new UsageGraphError(`Graph.${method}: calling this method with only a key (vs. a source and target) does not make sense since an edge with this key could have the other type.`);
			element = "" + element;
			data = this._edges.get(element);
			if (!data) throw new NotFoundGraphError(`Graph.${method}: could not find the "${element}" edge in the graph.`);
		}
		if (typeof updater !== "function") throw new InvalidArgumentsGraphError(`Graph.${method}: provided updater is not a function.`);
		data.attributes = updater(data.attributes);
		this.emit("edgeAttributesUpdated", {
			key: data.key,
			type: "update",
			attributes: data.attributes
		});
		return this;
	};
}
/**
* List of methods to attach.
*/
const EDGE_ATTRIBUTES_METHODS = [
	{
		name: (element) => `get${element}Attribute`,
		attacher: attachEdgeAttributeGetter
	},
	{
		name: (element) => `get${element}Attributes`,
		attacher: attachEdgeAttributesGetter
	},
	{
		name: (element) => `has${element}Attribute`,
		attacher: attachEdgeAttributeChecker
	},
	{
		name: (element) => `set${element}Attribute`,
		attacher: attachEdgeAttributeSetter
	},
	{
		name: (element) => `update${element}Attribute`,
		attacher: attachEdgeAttributeUpdater
	},
	{
		name: (element) => `remove${element}Attribute`,
		attacher: attachEdgeAttributeRemover
	},
	{
		name: (element) => `replace${element}Attributes`,
		attacher: attachEdgeAttributesReplacer
	},
	{
		name: (element) => `merge${element}Attributes`,
		attacher: attachEdgeAttributesMerger
	},
	{
		name: (element) => `update${element}Attributes`,
		attacher: attachEdgeAttributesUpdater
	}
];
/**
* Attach every attributes-related methods to a Graph class.
*
* @param {function} Graph - Target class.
*/
function attachEdgeAttributesMethods(Graph) {
	EDGE_ATTRIBUTES_METHODS.forEach(function({ name, attacher }) {
		attacher(Graph, name("Edge"), "mixed");
		attacher(Graph, name("DirectedEdge"), "directed");
		attacher(Graph, name("UndirectedEdge"), "undirected");
	});
}
/**
* Graphology Edge Iteration
* ==========================
*
* Attaching some methods to the Graph class to be able to iterate over a
* graph's edges.
*/
/**
* Definitions.
*/
const EDGES_ITERATION = [
	{
		name: "edges",
		type: "mixed"
	},
	{
		name: "inEdges",
		type: "directed",
		direction: "in"
	},
	{
		name: "outEdges",
		type: "directed",
		direction: "out"
	},
	{
		name: "inboundEdges",
		type: "mixed",
		direction: "in"
	},
	{
		name: "outboundEdges",
		type: "mixed",
		direction: "out"
	},
	{
		name: "directedEdges",
		type: "directed"
	},
	{
		name: "undirectedEdges",
		type: "undirected"
	}
];
/**
* Function iterating over edges from the given object to match one of them.
*
* @param {object}   object   - Target object.
* @param {function} callback - Function to call.
*/
function forEachSimple(breakable, object, callback, avoid) {
	let shouldBreak = false;
	for (const k in object) {
		if (k === avoid) continue;
		const edgeData = object[k];
		shouldBreak = callback(edgeData.key, edgeData.attributes, edgeData.source.key, edgeData.target.key, edgeData.source.attributes, edgeData.target.attributes, edgeData.undirected);
		if (breakable && shouldBreak) return edgeData.key;
	}
}
function forEachMulti(breakable, object, callback, avoid) {
	let edgeData, source, target;
	let shouldBreak = false;
	for (const k in object) {
		if (k === avoid) continue;
		edgeData = object[k];
		do {
			source = edgeData.source;
			target = edgeData.target;
			shouldBreak = callback(edgeData.key, edgeData.attributes, source.key, target.key, source.attributes, target.attributes, edgeData.undirected);
			if (breakable && shouldBreak) return edgeData.key;
			edgeData = edgeData.next;
		} while (edgeData !== void 0);
	}
}
/**
* Function returning an iterator over edges from the given object.
*
* @param  {object}   object - Target object.
* @return {Iterator}
*/
function createIterator(object, avoid) {
	const keys = Object.keys(object);
	const l = keys.length;
	let edgeData;
	let i = 0;
	return {
		[Symbol.iterator]() {
			return this;
		},
		next() {
			do
				if (!edgeData) {
					if (i >= l) return { done: true };
					const k = keys[i++];
					if (k === avoid) {
						edgeData = void 0;
						continue;
					}
					edgeData = object[k];
				} else edgeData = edgeData.next;
			while (!edgeData);
			return {
				done: false,
				value: {
					edge: edgeData.key,
					attributes: edgeData.attributes,
					source: edgeData.source.key,
					target: edgeData.target.key,
					sourceAttributes: edgeData.source.attributes,
					targetAttributes: edgeData.target.attributes,
					undirected: edgeData.undirected
				}
			};
		}
	};
}
/**
* Function iterating over the egdes from the object at given key to match
* one of them.
*
* @param {object}   object   - Target object.
* @param {mixed}    k        - Neighbor key.
* @param {function} callback - Callback to use.
*/
function forEachForKeySimple(breakable, object, k, callback) {
	const edgeData = object[k];
	if (!edgeData) return;
	const sourceData = edgeData.source;
	const targetData = edgeData.target;
	if (callback(edgeData.key, edgeData.attributes, sourceData.key, targetData.key, sourceData.attributes, targetData.attributes, edgeData.undirected) && breakable) return edgeData.key;
}
function forEachForKeyMulti(breakable, object, k, callback) {
	let edgeData = object[k];
	if (!edgeData) return;
	let shouldBreak = false;
	do {
		shouldBreak = callback(edgeData.key, edgeData.attributes, edgeData.source.key, edgeData.target.key, edgeData.source.attributes, edgeData.target.attributes, edgeData.undirected);
		if (breakable && shouldBreak) return edgeData.key;
		edgeData = edgeData.next;
	} while (edgeData !== void 0);
}
/**
* Function returning an iterator over the egdes from the object at given key.
*
* @param  {object}   object   - Target object.
* @param  {mixed}    k        - Neighbor key.
* @return {Iterator}
*/
function createIteratorForKey(object, k) {
	let edgeData = object[k];
	if (edgeData.next !== void 0) return {
		[Symbol.iterator]() {
			return this;
		},
		next() {
			if (!edgeData) return { done: true };
			const value = {
				edge: edgeData.key,
				attributes: edgeData.attributes,
				source: edgeData.source.key,
				target: edgeData.target.key,
				sourceAttributes: edgeData.source.attributes,
				targetAttributes: edgeData.target.attributes,
				undirected: edgeData.undirected
			};
			edgeData = edgeData.next;
			return {
				done: false,
				value
			};
		}
	};
	let done = false;
	return {
		[Symbol.iterator]() {
			return this;
		},
		next() {
			if (done === true) return { done: true };
			done = true;
			return {
				done: false,
				value: {
					edge: edgeData.key,
					attributes: edgeData.attributes,
					source: edgeData.source.key,
					target: edgeData.target.key,
					sourceAttributes: edgeData.source.attributes,
					targetAttributes: edgeData.target.attributes,
					undirected: edgeData.undirected
				}
			};
		}
	};
}
/**
* Function creating an array of edges for the given type.
*
* @param  {Graph}   graph - Target Graph instance.
* @param  {string}  type  - Type of edges to retrieve.
* @return {array}         - Array of edges.
*/
function createEdgeArray(graph, type) {
	if (graph.size === 0) return [];
	if (type === "mixed" || type === graph.type) return Array.from(graph._edges.keys());
	const size = type === "undirected" ? graph.undirectedSize : graph.directedSize;
	const list = new Array(size), mask = type === "undirected";
	const iterator = graph._edges.values();
	let i = 0;
	let step, data;
	while (step = iterator.next(), step.done !== true) {
		data = step.value;
		if (data.undirected === mask) list[i++] = data.key;
	}
	return list;
}
/**
* Function iterating over a graph's edges using a callback to match one of
* them.
*
* @param  {Graph}    graph    - Target Graph instance.
* @param  {string}   type     - Type of edges to retrieve.
* @param  {function} callback - Function to call.
*/
function forEachEdge(breakable, graph, type, callback) {
	if (graph.size === 0) return;
	const shouldFilter = type !== "mixed" && type !== graph.type;
	const mask = type === "undirected";
	let step, data;
	let shouldBreak = false;
	const iterator = graph._edges.values();
	while (step = iterator.next(), step.done !== true) {
		data = step.value;
		if (shouldFilter && data.undirected !== mask) continue;
		const { key, attributes, source, target } = data;
		shouldBreak = callback(key, attributes, source.key, target.key, source.attributes, target.attributes, data.undirected);
		if (breakable && shouldBreak) return key;
	}
}
/**
* Function creating an iterator of edges for the given type.
*
* @param  {Graph}    graph - Target Graph instance.
* @param  {string}   type  - Type of edges to retrieve.
* @return {Iterator}
*/
function createEdgeIterator(graph, type) {
	if (graph.size === 0) return emptyIterator();
	const shouldFilter = type !== "mixed" && type !== graph.type;
	const mask = type === "undirected";
	const iterator = graph._edges.values();
	return {
		[Symbol.iterator]() {
			return this;
		},
		next() {
			let step, data;
			while (true) {
				step = iterator.next();
				if (step.done) return step;
				data = step.value;
				if (shouldFilter && data.undirected !== mask) continue;
				break;
			}
			return {
				value: {
					edge: data.key,
					attributes: data.attributes,
					source: data.source.key,
					target: data.target.key,
					sourceAttributes: data.source.attributes,
					targetAttributes: data.target.attributes,
					undirected: data.undirected
				},
				done: false
			};
		}
	};
}
/**
* Function iterating over a node's edges using a callback to match one of them.
*
* @param  {boolean}  multi     - Whether the graph is multi or not.
* @param  {string}   type      - Type of edges to retrieve.
* @param  {string}   direction - In or out?
* @param  {any}      nodeData  - Target node's data.
* @param  {function} callback  - Function to call.
*/
function forEachEdgeForNode(breakable, multi, type, direction, nodeData, callback) {
	const fn = multi ? forEachMulti : forEachSimple;
	let found;
	if (type !== "undirected") {
		if (direction !== "out") {
			found = fn(breakable, nodeData.in, callback);
			if (breakable && found) return found;
		}
		if (direction !== "in") {
			found = fn(breakable, nodeData.out, callback, !direction ? nodeData.key : void 0);
			if (breakable && found) return found;
		}
	}
	if (type !== "directed") {
		found = fn(breakable, nodeData.undirected, callback);
		if (breakable && found) return found;
	}
}
/**
* Function creating an array of edges for the given type & the given node.
*
* @param  {boolean} multi     - Whether the graph is multi or not.
* @param  {string}  type      - Type of edges to retrieve.
* @param  {string}  direction - In or out?
* @param  {any}     nodeData  - Target node's data.
* @return {array}             - Array of edges.
*/
function createEdgeArrayForNode(multi, type, direction, nodeData) {
	const edges = [];
	forEachEdgeForNode(false, multi, type, direction, nodeData, function(key) {
		edges.push(key);
	});
	return edges;
}
/**
* Function iterating over a node's edges using a callback.
*
* @param  {string}   type      - Type of edges to retrieve.
* @param  {string}   direction - In or out?
* @param  {any}      nodeData  - Target node's data.
* @return {Iterator}
*/
function createEdgeIteratorForNode(type, direction, nodeData) {
	let iterator = emptyIterator();
	if (type !== "undirected") {
		if (direction !== "out" && typeof nodeData.in !== "undefined") iterator = chain(iterator, createIterator(nodeData.in));
		if (direction !== "in" && typeof nodeData.out !== "undefined") iterator = chain(iterator, createIterator(nodeData.out, !direction ? nodeData.key : void 0));
	}
	if (type !== "directed" && typeof nodeData.undirected !== "undefined") iterator = chain(iterator, createIterator(nodeData.undirected));
	return iterator;
}
/**
* Function iterating over edges for the given path using a callback to match
* one of them.
*
* @param  {string}   type       - Type of edges to retrieve.
* @param  {boolean}  multi      - Whether the graph is multi.
* @param  {string}   direction  - In or out?
* @param  {NodeData} sourceData - Source node's data.
* @param  {string}   target     - Target node.
* @param  {function} callback   - Function to call.
*/
function forEachEdgeForPath(breakable, type, multi, direction, sourceData, target, callback) {
	const fn = multi ? forEachForKeyMulti : forEachForKeySimple;
	let found;
	if (type !== "undirected") {
		if (typeof sourceData.in !== "undefined" && direction !== "out") {
			found = fn(breakable, sourceData.in, target, callback);
			if (breakable && found) return found;
		}
		if (typeof sourceData.out !== "undefined" && direction !== "in" && (direction || sourceData.key !== target)) {
			found = fn(breakable, sourceData.out, target, callback);
			if (breakable && found) return found;
		}
	}
	if (type !== "directed") {
		if (typeof sourceData.undirected !== "undefined") {
			found = fn(breakable, sourceData.undirected, target, callback);
			if (breakable && found) return found;
		}
	}
}
/**
* Function creating an array of edges for the given path.
*
* @param  {string}   type       - Type of edges to retrieve.
* @param  {boolean}  multi      - Whether the graph is multi.
* @param  {string}   direction  - In or out?
* @param  {NodeData} sourceData - Source node's data.
* @param  {any}      target     - Target node.
* @return {array}               - Array of edges.
*/
function createEdgeArrayForPath(type, multi, direction, sourceData, target) {
	const edges = [];
	forEachEdgeForPath(false, type, multi, direction, sourceData, target, function(key) {
		edges.push(key);
	});
	return edges;
}
/**
* Function returning an iterator over edges for the given path.
*
* @param  {string}   type       - Type of edges to retrieve.
* @param  {string}   direction  - In or out?
* @param  {NodeData} sourceData - Source node's data.
* @param  {string}   target     - Target node.
* @param  {function} callback   - Function to call.
*/
function createEdgeIteratorForPath(type, direction, sourceData, target) {
	let iterator = emptyIterator();
	if (type !== "undirected") {
		if (typeof sourceData.in !== "undefined" && direction !== "out" && target in sourceData.in) iterator = chain(iterator, createIteratorForKey(sourceData.in, target));
		if (typeof sourceData.out !== "undefined" && direction !== "in" && target in sourceData.out && (direction || sourceData.key !== target)) iterator = chain(iterator, createIteratorForKey(sourceData.out, target));
	}
	if (type !== "directed") {
		if (typeof sourceData.undirected !== "undefined" && target in sourceData.undirected) iterator = chain(iterator, createIteratorForKey(sourceData.undirected, target));
	}
	return iterator;
}
/**
* Function attaching an edge array creator method to the Graph prototype.
*
* @param {function} Class       - Target class.
* @param {object}   description - Method description.
*/
function attachEdgeArrayCreator(Class, description) {
	const { name, type, direction } = description;
	/**
	* Function returning an array of certain edges.
	*
	* Arity 0: Return all the relevant edges.
	*
	* Arity 1: Return all of a node's relevant edges.
	* @param  {any}   node   - Target node.
	*
	* Arity 2: Return the relevant edges across the given path.
	* @param  {any}   source - Source node.
	* @param  {any}   target - Target node.
	*
	* @return {array|number} - The edges or the number of edges.
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	Class.prototype[name] = function(source, target) {
		if (type !== "mixed" && this.type !== "mixed" && type !== this.type) return [];
		if (!arguments.length) return createEdgeArray(this, type);
		if (arguments.length === 1) {
			source = "" + source;
			const nodeData = this._nodes.get(source);
			if (typeof nodeData === "undefined") throw new NotFoundGraphError(`Graph.${name}: could not find the "${source}" node in the graph.`);
			return createEdgeArrayForNode(this.multi, type === "mixed" ? this.type : type, direction, nodeData);
		}
		if (arguments.length === 2) {
			source = "" + source;
			target = "" + target;
			const sourceData = this._nodes.get(source);
			if (!sourceData) throw new NotFoundGraphError(`Graph.${name}:  could not find the "${source}" source node in the graph.`);
			if (!this._nodes.has(target)) throw new NotFoundGraphError(`Graph.${name}:  could not find the "${target}" target node in the graph.`);
			return createEdgeArrayForPath(type, this.multi, direction, sourceData, target);
		}
		throw new InvalidArgumentsGraphError(`Graph.${name}: too many arguments (expecting 0, 1 or 2 and got ${arguments.length}).`);
	};
}
/**
* Function attaching a edge callback iterator method to the Graph prototype.
*
* @param {function} Class       - Target class.
* @param {object}   description - Method description.
*/
function attachForEachEdge(Class, description) {
	const { name, type, direction } = description;
	const forEachName = "forEach" + name[0].toUpperCase() + name.slice(1, -1);
	/**
	* Function iterating over the graph's relevant edges by applying the given
	* callback.
	*
	* Arity 1: Iterate over all the relevant edges.
	* @param  {function} callback - Callback to use.
	*
	* Arity 2: Iterate over all of a node's relevant edges.
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	*
	* Arity 3: Iterate over the relevant edges across the given path.
	* @param  {any}      source   - Source node.
	* @param  {any}      target   - Target node.
	* @param  {function} callback - Callback to use.
	*
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	Class.prototype[forEachName] = function(source, target, callback) {
		if (type !== "mixed" && this.type !== "mixed" && type !== this.type) return;
		if (arguments.length === 1) {
			callback = source;
			return forEachEdge(false, this, type, callback);
		}
		if (arguments.length === 2) {
			source = "" + source;
			callback = target;
			const nodeData = this._nodes.get(source);
			if (typeof nodeData === "undefined") throw new NotFoundGraphError(`Graph.${forEachName}: could not find the "${source}" node in the graph.`);
			return forEachEdgeForNode(false, this.multi, type === "mixed" ? this.type : type, direction, nodeData, callback);
		}
		if (arguments.length === 3) {
			source = "" + source;
			target = "" + target;
			const sourceData = this._nodes.get(source);
			if (!sourceData) throw new NotFoundGraphError(`Graph.${forEachName}:  could not find the "${source}" source node in the graph.`);
			if (!this._nodes.has(target)) throw new NotFoundGraphError(`Graph.${forEachName}:  could not find the "${target}" target node in the graph.`);
			return forEachEdgeForPath(false, type, this.multi, direction, sourceData, target, callback);
		}
		throw new InvalidArgumentsGraphError(`Graph.${forEachName}: too many arguments (expecting 1, 2 or 3 and got ${arguments.length}).`);
	};
	/**
	* Function mapping the graph's relevant edges by applying the given
	* callback.
	*
	* Arity 1: Map all the relevant edges.
	* @param  {function} callback - Callback to use.
	*
	* Arity 2: Map all of a node's relevant edges.
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	*
	* Arity 3: Map the relevant edges across the given path.
	* @param  {any}      source   - Source node.
	* @param  {any}      target   - Target node.
	* @param  {function} callback - Callback to use.
	*
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const mapName = "map" + name[0].toUpperCase() + name.slice(1);
	Class.prototype[mapName] = function() {
		const args = Array.prototype.slice.call(arguments);
		const callback = args.pop();
		let result;
		if (args.length === 0) {
			let length = 0;
			if (type !== "directed") length += this.undirectedSize;
			if (type !== "undirected") length += this.directedSize;
			result = new Array(length);
			let i = 0;
			args.push((e, ea, s, t, sa, ta, u) => {
				result[i++] = callback(e, ea, s, t, sa, ta, u);
			});
		} else {
			result = [];
			args.push((e, ea, s, t, sa, ta, u) => {
				result.push(callback(e, ea, s, t, sa, ta, u));
			});
		}
		this[forEachName].apply(this, args);
		return result;
	};
	/**
	* Function filtering the graph's relevant edges using the provided predicate
	* function.
	*
	* Arity 1: Filter all the relevant edges.
	* @param  {function} predicate - Predicate to use.
	*
	* Arity 2: Filter all of a node's relevant edges.
	* @param  {any}      node      - Target node.
	* @param  {function} predicate - Predicate to use.
	*
	* Arity 3: Filter the relevant edges across the given path.
	* @param  {any}      source    - Source node.
	* @param  {any}      target    - Target node.
	* @param  {function} predicate - Predicate to use.
	*
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const filterName = "filter" + name[0].toUpperCase() + name.slice(1);
	Class.prototype[filterName] = function() {
		const args = Array.prototype.slice.call(arguments);
		const callback = args.pop();
		const result = [];
		args.push((e, ea, s, t, sa, ta, u) => {
			if (callback(e, ea, s, t, sa, ta, u)) result.push(e);
		});
		this[forEachName].apply(this, args);
		return result;
	};
	/**
	* Function reducing the graph's relevant edges using the provided accumulator
	* function.
	*
	* Arity 1: Reduce all the relevant edges.
	* @param  {function} accumulator  - Accumulator to use.
	* @param  {any}      initialValue - Initial value.
	*
	* Arity 2: Reduce all of a node's relevant edges.
	* @param  {any}      node         - Target node.
	* @param  {function} accumulator  - Accumulator to use.
	* @param  {any}      initialValue - Initial value.
	*
	* Arity 3: Reduce the relevant edges across the given path.
	* @param  {any}      source       - Source node.
	* @param  {any}      target       - Target node.
	* @param  {function} accumulator  - Accumulator to use.
	* @param  {any}      initialValue - Initial value.
	*
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const reduceName = "reduce" + name[0].toUpperCase() + name.slice(1);
	Class.prototype[reduceName] = function() {
		let args = Array.prototype.slice.call(arguments);
		if (args.length < 2 || args.length > 4) throw new InvalidArgumentsGraphError(`Graph.${reduceName}: invalid number of arguments (expecting 2, 3 or 4 and got ${args.length}).`);
		if (typeof args[args.length - 1] === "function" && typeof args[args.length - 2] !== "function") throw new InvalidArgumentsGraphError(`Graph.${reduceName}: missing initial value. You must provide it because the callback takes more than one argument and we cannot infer the initial value from the first iteration, as you could with a simple array.`);
		let callback;
		let initialValue;
		if (args.length === 2) {
			callback = args[0];
			initialValue = args[1];
			args = [];
		} else if (args.length === 3) {
			callback = args[1];
			initialValue = args[2];
			args = [args[0]];
		} else if (args.length === 4) {
			callback = args[2];
			initialValue = args[3];
			args = [args[0], args[1]];
		}
		let accumulator = initialValue;
		args.push((e, ea, s, t, sa, ta, u) => {
			accumulator = callback(accumulator, e, ea, s, t, sa, ta, u);
		});
		this[forEachName].apply(this, args);
		return accumulator;
	};
}
/**
* Function attaching a breakable edge callback iterator method to the Graph
* prototype.
*
* @param {function} Class       - Target class.
* @param {object}   description - Method description.
*/
function attachFindEdge(Class, description) {
	const { name, type, direction } = description;
	const findEdgeName = "find" + name[0].toUpperCase() + name.slice(1, -1);
	/**
	* Function iterating over the graph's relevant edges in order to match
	* one of them using the provided predicate function.
	*
	* Arity 1: Iterate over all the relevant edges.
	* @param  {function} callback - Callback to use.
	*
	* Arity 2: Iterate over all of a node's relevant edges.
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	*
	* Arity 3: Iterate over the relevant edges across the given path.
	* @param  {any}      source   - Source node.
	* @param  {any}      target   - Target node.
	* @param  {function} callback - Callback to use.
	*
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	Class.prototype[findEdgeName] = function(source, target, callback) {
		if (type !== "mixed" && this.type !== "mixed" && type !== this.type) return false;
		if (arguments.length === 1) {
			callback = source;
			return forEachEdge(true, this, type, callback);
		}
		if (arguments.length === 2) {
			source = "" + source;
			callback = target;
			const nodeData = this._nodes.get(source);
			if (typeof nodeData === "undefined") throw new NotFoundGraphError(`Graph.${findEdgeName}: could not find the "${source}" node in the graph.`);
			return forEachEdgeForNode(true, this.multi, type === "mixed" ? this.type : type, direction, nodeData, callback);
		}
		if (arguments.length === 3) {
			source = "" + source;
			target = "" + target;
			const sourceData = this._nodes.get(source);
			if (!sourceData) throw new NotFoundGraphError(`Graph.${findEdgeName}:  could not find the "${source}" source node in the graph.`);
			if (!this._nodes.has(target)) throw new NotFoundGraphError(`Graph.${findEdgeName}:  could not find the "${target}" target node in the graph.`);
			return forEachEdgeForPath(true, type, this.multi, direction, sourceData, target, callback);
		}
		throw new InvalidArgumentsGraphError(`Graph.${findEdgeName}: too many arguments (expecting 1, 2 or 3 and got ${arguments.length}).`);
	};
	/**
	* Function iterating over the graph's relevant edges in order to assert
	* whether any one of them matches the provided predicate function.
	*
	* Arity 1: Iterate over all the relevant edges.
	* @param  {function} callback - Callback to use.
	*
	* Arity 2: Iterate over all of a node's relevant edges.
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	*
	* Arity 3: Iterate over the relevant edges across the given path.
	* @param  {any}      source   - Source node.
	* @param  {any}      target   - Target node.
	* @param  {function} callback - Callback to use.
	*
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const someName = "some" + name[0].toUpperCase() + name.slice(1, -1);
	Class.prototype[someName] = function() {
		const args = Array.prototype.slice.call(arguments);
		const callback = args.pop();
		args.push((e, ea, s, t, sa, ta, u) => {
			return callback(e, ea, s, t, sa, ta, u);
		});
		if (this[findEdgeName].apply(this, args)) return true;
		return false;
	};
	/**
	* Function iterating over the graph's relevant edges in order to assert
	* whether all of them matche the provided predicate function.
	*
	* Arity 1: Iterate over all the relevant edges.
	* @param  {function} callback - Callback to use.
	*
	* Arity 2: Iterate over all of a node's relevant edges.
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	*
	* Arity 3: Iterate over the relevant edges across the given path.
	* @param  {any}      source   - Source node.
	* @param  {any}      target   - Target node.
	* @param  {function} callback - Callback to use.
	*
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const everyName = "every" + name[0].toUpperCase() + name.slice(1, -1);
	Class.prototype[everyName] = function() {
		const args = Array.prototype.slice.call(arguments);
		const callback = args.pop();
		args.push((e, ea, s, t, sa, ta, u) => {
			return !callback(e, ea, s, t, sa, ta, u);
		});
		if (this[findEdgeName].apply(this, args)) return false;
		return true;
	};
}
/**
* Function attaching an edge iterator method to the Graph prototype.
*
* @param {function} Class       - Target class.
* @param {object}   description - Method description.
*/
function attachEdgeIteratorCreator(Class, description) {
	const { name: originalName, type, direction } = description;
	const name = originalName.slice(0, -1) + "Entries";
	/**
	* Function returning an iterator over the graph's edges.
	*
	* Arity 0: Iterate over all the relevant edges.
	*
	* Arity 1: Iterate over all of a node's relevant edges.
	* @param  {any}   node   - Target node.
	*
	* Arity 2: Iterate over the relevant edges across the given path.
	* @param  {any}   source - Source node.
	* @param  {any}   target - Target node.
	*
	* @return {array|number} - The edges or the number of edges.
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	Class.prototype[name] = function(source, target) {
		if (type !== "mixed" && this.type !== "mixed" && type !== this.type) return emptyIterator();
		if (!arguments.length) return createEdgeIterator(this, type);
		if (arguments.length === 1) {
			source = "" + source;
			const sourceData = this._nodes.get(source);
			if (!sourceData) throw new NotFoundGraphError(`Graph.${name}: could not find the "${source}" node in the graph.`);
			return createEdgeIteratorForNode(type, direction, sourceData);
		}
		if (arguments.length === 2) {
			source = "" + source;
			target = "" + target;
			const sourceData = this._nodes.get(source);
			if (!sourceData) throw new NotFoundGraphError(`Graph.${name}:  could not find the "${source}" source node in the graph.`);
			if (!this._nodes.has(target)) throw new NotFoundGraphError(`Graph.${name}:  could not find the "${target}" target node in the graph.`);
			return createEdgeIteratorForPath(type, direction, sourceData, target);
		}
		throw new InvalidArgumentsGraphError(`Graph.${name}: too many arguments (expecting 0, 1 or 2 and got ${arguments.length}).`);
	};
}
/**
* Function attaching every edge iteration method to the Graph class.
*
* @param {function} Graph - Graph class.
*/
function attachEdgeIterationMethods(Graph) {
	EDGES_ITERATION.forEach((description) => {
		attachEdgeArrayCreator(Graph, description);
		attachForEachEdge(Graph, description);
		attachFindEdge(Graph, description);
		attachEdgeIteratorCreator(Graph, description);
	});
}
/**
* Graphology Neighbor Iteration
* ==============================
*
* Attaching some methods to the Graph class to be able to iterate over
* neighbors.
*/
/**
* Definitions.
*/
const NEIGHBORS_ITERATION = [
	{
		name: "neighbors",
		type: "mixed"
	},
	{
		name: "inNeighbors",
		type: "directed",
		direction: "in"
	},
	{
		name: "outNeighbors",
		type: "directed",
		direction: "out"
	},
	{
		name: "inboundNeighbors",
		type: "mixed",
		direction: "in"
	},
	{
		name: "outboundNeighbors",
		type: "mixed",
		direction: "out"
	},
	{
		name: "directedNeighbors",
		type: "directed"
	},
	{
		name: "undirectedNeighbors",
		type: "undirected"
	}
];
/**
* Helpers.
*/
function CompositeSetWrapper() {
	this.A = null;
	this.B = null;
}
CompositeSetWrapper.prototype.wrap = function(set) {
	if (this.A === null) this.A = set;
	else if (this.B === null) this.B = set;
};
CompositeSetWrapper.prototype.has = function(key) {
	if (this.A !== null && key in this.A) return true;
	if (this.B !== null && key in this.B) return true;
	return false;
};
/**
* Function iterating over the given node's relevant neighbors to match
* one of them using a predicated function.
*
* @param  {string}   type      - Type of neighbors.
* @param  {string}   direction - Direction.
* @param  {any}      nodeData  - Target node's data.
* @param  {function} callback  - Callback to use.
*/
function forEachInObjectOnce(breakable, visited, nodeData, object, callback) {
	for (const k in object) {
		const edgeData = object[k];
		const sourceData = edgeData.source;
		const targetData = edgeData.target;
		const neighborData = sourceData === nodeData ? targetData : sourceData;
		if (visited && visited.has(neighborData.key)) continue;
		const shouldBreak = callback(neighborData.key, neighborData.attributes);
		if (breakable && shouldBreak) return neighborData.key;
	}
}
function forEachNeighbor(breakable, type, direction, nodeData, callback) {
	if (type !== "mixed") {
		if (type === "undirected") return forEachInObjectOnce(breakable, null, nodeData, nodeData.undirected, callback);
		if (typeof direction === "string") return forEachInObjectOnce(breakable, null, nodeData, nodeData[direction], callback);
	}
	const visited = new CompositeSetWrapper();
	let found;
	if (type !== "undirected") {
		if (direction !== "out") {
			found = forEachInObjectOnce(breakable, null, nodeData, nodeData.in, callback);
			if (breakable && found) return found;
			visited.wrap(nodeData.in);
		}
		if (direction !== "in") {
			found = forEachInObjectOnce(breakable, visited, nodeData, nodeData.out, callback);
			if (breakable && found) return found;
			visited.wrap(nodeData.out);
		}
	}
	if (type !== "directed") {
		found = forEachInObjectOnce(breakable, visited, nodeData, nodeData.undirected, callback);
		if (breakable && found) return found;
	}
}
/**
* Function creating an array of relevant neighbors for the given node.
*
* @param  {string}       type      - Type of neighbors.
* @param  {string}       direction - Direction.
* @param  {any}          nodeData  - Target node's data.
* @return {Array}                  - The list of neighbors.
*/
function createNeighborArrayForNode(type, direction, nodeData) {
	if (type !== "mixed") {
		if (type === "undirected") return Object.keys(nodeData.undirected);
		if (typeof direction === "string") return Object.keys(nodeData[direction]);
	}
	const neighbors = [];
	forEachNeighbor(false, type, direction, nodeData, function(key) {
		neighbors.push(key);
	});
	return neighbors;
}
/**
* Function returning an iterator over the given node's relevant neighbors.
*
* @param  {string}   type      - Type of neighbors.
* @param  {string}   direction - Direction.
* @param  {any}      nodeData  - Target node's data.
* @return {Iterator}
*/
function createDedupedObjectIterator(visited, nodeData, object) {
	const keys = Object.keys(object);
	const l = keys.length;
	let i = 0;
	return {
		[Symbol.iterator]() {
			return this;
		},
		next() {
			let neighborData = null;
			do {
				if (i >= l) {
					if (visited) visited.wrap(object);
					return { done: true };
				}
				const edgeData = object[keys[i++]];
				const sourceData = edgeData.source;
				const targetData = edgeData.target;
				neighborData = sourceData === nodeData ? targetData : sourceData;
				if (visited && visited.has(neighborData.key)) {
					neighborData = null;
					continue;
				}
			} while (neighborData === null);
			return {
				done: false,
				value: {
					neighbor: neighborData.key,
					attributes: neighborData.attributes
				}
			};
		}
	};
}
function createNeighborIterator(type, direction, nodeData) {
	if (type !== "mixed") {
		if (type === "undirected") return createDedupedObjectIterator(null, nodeData, nodeData.undirected);
		if (typeof direction === "string") return createDedupedObjectIterator(null, nodeData, nodeData[direction]);
	}
	let iterator = emptyIterator();
	const visited = new CompositeSetWrapper();
	if (type !== "undirected") {
		if (direction !== "out") iterator = chain(iterator, createDedupedObjectIterator(visited, nodeData, nodeData.in));
		if (direction !== "in") iterator = chain(iterator, createDedupedObjectIterator(visited, nodeData, nodeData.out));
	}
	if (type !== "directed") iterator = chain(iterator, createDedupedObjectIterator(visited, nodeData, nodeData.undirected));
	return iterator;
}
/**
* Function attaching a neighbors array creator method to the Graph prototype.
*
* @param {function} Class       - Target class.
* @param {object}   description - Method description.
*/
function attachNeighborArrayCreator(Class, description) {
	const { name, type, direction } = description;
	/**
	* Function returning an array of certain neighbors.
	*
	* @param  {any}   node   - Target node.
	* @return {array} - The neighbors of neighbors.
	*
	* @throws {Error} - Will throw if node is not found in the graph.
	*/
	Class.prototype[name] = function(node) {
		if (type !== "mixed" && this.type !== "mixed" && type !== this.type) return [];
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (typeof nodeData === "undefined") throw new NotFoundGraphError(`Graph.${name}: could not find the "${node}" node in the graph.`);
		return createNeighborArrayForNode(type === "mixed" ? this.type : type, direction, nodeData);
	};
}
/**
* Function attaching a neighbors callback iterator method to the Graph prototype.
*
* @param {function} Class       - Target class.
* @param {object}   description - Method description.
*/
function attachForEachNeighbor(Class, description) {
	const { name, type, direction } = description;
	const forEachName = "forEach" + name[0].toUpperCase() + name.slice(1, -1);
	/**
	* Function iterating over all the relevant neighbors using a callback.
	*
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	Class.prototype[forEachName] = function(node, callback) {
		if (type !== "mixed" && this.type !== "mixed" && type !== this.type) return;
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (typeof nodeData === "undefined") throw new NotFoundGraphError(`Graph.${forEachName}: could not find the "${node}" node in the graph.`);
		forEachNeighbor(false, type === "mixed" ? this.type : type, direction, nodeData, callback);
	};
	/**
	* Function mapping the relevant neighbors using a callback.
	*
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const mapName = "map" + name[0].toUpperCase() + name.slice(1);
	Class.prototype[mapName] = function(node, callback) {
		const result = [];
		this[forEachName](node, (n, a) => {
			result.push(callback(n, a));
		});
		return result;
	};
	/**
	* Function filtering the relevant neighbors using a callback.
	*
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const filterName = "filter" + name[0].toUpperCase() + name.slice(1);
	Class.prototype[filterName] = function(node, callback) {
		const result = [];
		this[forEachName](node, (n, a) => {
			if (callback(n, a)) result.push(n);
		});
		return result;
	};
	/**
	* Function reducing the relevant neighbors using a callback.
	*
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const reduceName = "reduce" + name[0].toUpperCase() + name.slice(1);
	Class.prototype[reduceName] = function(node, callback, initialValue) {
		if (arguments.length < 3) throw new InvalidArgumentsGraphError(`Graph.${reduceName}: missing initial value. You must provide it because the callback takes more than one argument and we cannot infer the initial value from the first iteration, as you could with a simple array.`);
		let accumulator = initialValue;
		this[forEachName](node, (n, a) => {
			accumulator = callback(accumulator, n, a);
		});
		return accumulator;
	};
}
/**
* Function attaching a breakable neighbors callback iterator method to the
* Graph prototype.
*
* @param {function} Class       - Target class.
* @param {object}   description - Method description.
*/
function attachFindNeighbor(Class, description) {
	const { name, type, direction } = description;
	const capitalizedSingular = name[0].toUpperCase() + name.slice(1, -1);
	const findName = "find" + capitalizedSingular;
	/**
	* Function iterating over all the relevant neighbors using a callback.
	*
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	* @return {undefined}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	Class.prototype[findName] = function(node, callback) {
		if (type !== "mixed" && this.type !== "mixed" && type !== this.type) return;
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (typeof nodeData === "undefined") throw new NotFoundGraphError(`Graph.${findName}: could not find the "${node}" node in the graph.`);
		return forEachNeighbor(true, type === "mixed" ? this.type : type, direction, nodeData, callback);
	};
	/**
	* Function iterating over all the relevant neighbors to find if any of them
	* matches the given predicate.
	*
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const someName = "some" + capitalizedSingular;
	Class.prototype[someName] = function(node, callback) {
		if (this[findName](node, callback)) return true;
		return false;
	};
	/**
	* Function iterating over all the relevant neighbors to find if all of them
	* matche the given predicate.
	*
	* @param  {any}      node     - Target node.
	* @param  {function} callback - Callback to use.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	const everyName = "every" + capitalizedSingular;
	Class.prototype[everyName] = function(node, callback) {
		if (this[findName](node, (n, a) => {
			return !callback(n, a);
		})) return false;
		return true;
	};
}
/**
* Function attaching a neighbors callback iterator method to the Graph prototype.
*
* @param {function} Class       - Target class.
* @param {object}   description - Method description.
*/
function attachNeighborIteratorCreator(Class, description) {
	const { name, type, direction } = description;
	const iteratorName = name.slice(0, -1) + "Entries";
	/**
	* Function returning an iterator over all the relevant neighbors.
	*
	* @param  {any}      node     - Target node.
	* @return {Iterator}
	*
	* @throws {Error} - Will throw if there are too many arguments.
	*/
	Class.prototype[iteratorName] = function(node) {
		if (type !== "mixed" && this.type !== "mixed" && type !== this.type) return emptyIterator();
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (typeof nodeData === "undefined") throw new NotFoundGraphError(`Graph.${iteratorName}: could not find the "${node}" node in the graph.`);
		return createNeighborIterator(type === "mixed" ? this.type : type, direction, nodeData);
	};
}
/**
* Function attaching every neighbor iteration method to the Graph class.
*
* @param {function} Graph - Graph class.
*/
function attachNeighborIterationMethods(Graph) {
	NEIGHBORS_ITERATION.forEach((description) => {
		attachNeighborArrayCreator(Graph, description);
		attachForEachNeighbor(Graph, description);
		attachFindNeighbor(Graph, description);
		attachNeighborIteratorCreator(Graph, description);
	});
}
/**
* Graphology Adjacency Iteration
* ===============================
*
* Attaching some methods to the Graph class to be able to iterate over a
* graph's adjacency.
*/
/**
* Function iterating over a simple graph's adjacency using a callback.
*
* @param {boolean}  breakable         - Can we break?
* @param {boolean}  assymetric        - Whether to emit undirected edges only once.
* @param {boolean}  disconnectedNodes - Whether to emit disconnected nodes.
* @param {Graph}    graph             - Target Graph instance.
* @param {callback} function          - Iteration callback.
*/
function forEachAdjacency(breakable, assymetric, disconnectedNodes, graph, callback) {
	const iterator = graph._nodes.values();
	const type = graph.type;
	let step, sourceData, neighbor, adj, edgeData, targetData, shouldBreak;
	while (step = iterator.next(), step.done !== true) {
		let hasEdges = false;
		sourceData = step.value;
		if (type !== "undirected") {
			adj = sourceData.out;
			for (neighbor in adj) {
				edgeData = adj[neighbor];
				do {
					targetData = edgeData.target;
					hasEdges = true;
					shouldBreak = callback(sourceData.key, targetData.key, sourceData.attributes, targetData.attributes, edgeData.key, edgeData.attributes, edgeData.undirected);
					if (breakable && shouldBreak) return edgeData;
					edgeData = edgeData.next;
				} while (edgeData);
			}
		}
		if (type !== "directed") {
			adj = sourceData.undirected;
			for (neighbor in adj) {
				if (assymetric && sourceData.key > neighbor) continue;
				edgeData = adj[neighbor];
				do {
					targetData = edgeData.target;
					if (targetData.key !== neighbor) targetData = edgeData.source;
					hasEdges = true;
					shouldBreak = callback(sourceData.key, targetData.key, sourceData.attributes, targetData.attributes, edgeData.key, edgeData.attributes, edgeData.undirected);
					if (breakable && shouldBreak) return edgeData;
					edgeData = edgeData.next;
				} while (edgeData);
			}
		}
		if (disconnectedNodes && !hasEdges) {
			shouldBreak = callback(sourceData.key, null, sourceData.attributes, null, null, null, null);
			if (breakable && shouldBreak) return null;
		}
	}
}
/**
* Graphology Serialization Utilities
* ===================================
*
* Collection of functions used by the graph serialization schemes.
*/
/**
* Formats internal node data into a serialized node.
*
* @param  {any}    key  - The node's key.
* @param  {object} data - Internal node's data.
* @return {array}       - The serialized node.
*/
function serializeNode(key, data) {
	const serialized = { key };
	if (!isEmpty(data.attributes)) serialized.attributes = assign({}, data.attributes);
	return serialized;
}
/**
* Formats internal edge data into a serialized edge.
*
* @param  {string} type - The graph's type.
* @param  {any}    key  - The edge's key.
* @param  {object} data - Internal edge's data.
* @return {array}       - The serialized edge.
*/
function serializeEdge(type, key, data) {
	const serialized = {
		key,
		source: data.source.key,
		target: data.target.key
	};
	if (!isEmpty(data.attributes)) serialized.attributes = assign({}, data.attributes);
	if (type === "mixed" && data.undirected) serialized.undirected = true;
	return serialized;
}
/**
* Checks whether the given value is a serialized node.
*
* @param  {mixed} value - Target value.
* @return {string|null}
*/
function validateSerializedNode(value) {
	if (!isPlainObject(value)) throw new InvalidArgumentsGraphError("Graph.import: invalid serialized node. A serialized node should be a plain object with at least a \"key\" property.");
	if (!("key" in value)) throw new InvalidArgumentsGraphError("Graph.import: serialized node is missing its key.");
	if ("attributes" in value && (!isPlainObject(value.attributes) || value.attributes === null)) throw new InvalidArgumentsGraphError("Graph.import: invalid attributes. Attributes should be a plain object, null or omitted.");
}
/**
* Checks whether the given value is a serialized edge.
*
* @param  {mixed} value - Target value.
* @return {string|null}
*/
function validateSerializedEdge(value) {
	if (!isPlainObject(value)) throw new InvalidArgumentsGraphError("Graph.import: invalid serialized edge. A serialized edge should be a plain object with at least a \"source\" & \"target\" property.");
	if (!("source" in value)) throw new InvalidArgumentsGraphError("Graph.import: serialized edge is missing its source.");
	if (!("target" in value)) throw new InvalidArgumentsGraphError("Graph.import: serialized edge is missing its target.");
	if ("attributes" in value && (!isPlainObject(value.attributes) || value.attributes === null)) throw new InvalidArgumentsGraphError("Graph.import: invalid attributes. Attributes should be a plain object, null or omitted.");
	if ("undirected" in value && typeof value.undirected !== "boolean") throw new InvalidArgumentsGraphError("Graph.import: invalid undirectedness information. Undirected should be boolean or omitted.");
}
/**
* Constants.
*/
const INSTANCE_ID = incrementalIdStartingFromRandomByte();
/**
* Enums.
*/
const TYPES = new Set([
	"directed",
	"undirected",
	"mixed"
]);
const EMITTER_PROPS = new Set([
	"domain",
	"_events",
	"_eventsCount",
	"_maxListeners"
]);
const EDGE_ADD_METHODS = [
	{
		name: (verb) => `${verb}Edge`,
		generateKey: true
	},
	{
		name: (verb) => `${verb}DirectedEdge`,
		generateKey: true,
		type: "directed"
	},
	{
		name: (verb) => `${verb}UndirectedEdge`,
		generateKey: true,
		type: "undirected"
	},
	{ name: (verb) => `${verb}EdgeWithKey` },
	{
		name: (verb) => `${verb}DirectedEdgeWithKey`,
		type: "directed"
	},
	{
		name: (verb) => `${verb}UndirectedEdgeWithKey`,
		type: "undirected"
	}
];
/**
* Default options.
*/
const DEFAULTS = {
	allowSelfLoops: true,
	multi: false,
	type: "mixed"
};
/**
* Abstract functions used by the Graph class for various methods.
*/
/**
* Internal method used to add a node to the given graph
*
* @param  {Graph}   graph           - Target graph.
* @param  {any}     node            - The node's key.
* @param  {object}  [attributes]    - Optional attributes.
* @return {NodeData}                - Created node data.
*/
function addNode(graph, node, attributes) {
	if (attributes && !isPlainObject(attributes)) throw new InvalidArgumentsGraphError(`Graph.addNode: invalid attributes. Expecting an object but got "${attributes}"`);
	node = "" + node;
	attributes = attributes || {};
	if (graph._nodes.has(node)) throw new UsageGraphError(`Graph.addNode: the "${node}" node already exist in the graph.`);
	const data = new graph.NodeDataClass(node, attributes);
	graph._nodes.set(node, data);
	graph.emit("nodeAdded", {
		key: node,
		attributes
	});
	return data;
}
/**
* Same as the above but without sanity checks because we call this in contexts
* where necessary checks were already done.
*/
function unsafeAddNode(graph, node, attributes) {
	const data = new graph.NodeDataClass(node, attributes);
	graph._nodes.set(node, data);
	graph.emit("nodeAdded", {
		key: node,
		attributes
	});
	return data;
}
/**
* Internal method used to add an arbitrary edge to the given graph.
*
* @param  {Graph}   graph           - Target graph.
* @param  {string}  name            - Name of the child method for errors.
* @param  {boolean} mustGenerateKey - Should the graph generate an id?
* @param  {boolean} undirected      - Whether the edge is undirected.
* @param  {any}     edge            - The edge's key.
* @param  {any}     source          - The source node.
* @param  {any}     target          - The target node.
* @param  {object}  [attributes]    - Optional attributes.
* @return {any}                     - The edge.
*
* @throws {Error} - Will throw if the graph is of the wrong type.
* @throws {Error} - Will throw if the given attributes are not an object.
* @throws {Error} - Will throw if source or target doesn't exist.
* @throws {Error} - Will throw if the edge already exist.
*/
function addEdge(graph, name, mustGenerateKey, undirected, edge, source, target, attributes) {
	if (!undirected && graph.type === "undirected") throw new UsageGraphError(`Graph.${name}: you cannot add a directed edge to an undirected graph. Use the #.addEdge or #.addUndirectedEdge instead.`);
	if (undirected && graph.type === "directed") throw new UsageGraphError(`Graph.${name}: you cannot add an undirected edge to a directed graph. Use the #.addEdge or #.addDirectedEdge instead.`);
	if (attributes && !isPlainObject(attributes)) throw new InvalidArgumentsGraphError(`Graph.${name}: invalid attributes. Expecting an object but got "${attributes}"`);
	source = "" + source;
	target = "" + target;
	attributes = attributes || {};
	if (!graph.allowSelfLoops && source === target) throw new UsageGraphError(`Graph.${name}: source & target are the same ("${source}"), thus creating a loop explicitly forbidden by this graph 'allowSelfLoops' option set to false.`);
	const sourceData = graph._nodes.get(source), targetData = graph._nodes.get(target);
	if (!sourceData) throw new NotFoundGraphError(`Graph.${name}: source node "${source}" not found.`);
	if (!targetData) throw new NotFoundGraphError(`Graph.${name}: target node "${target}" not found.`);
	const eventData = {
		key: null,
		undirected,
		source,
		target,
		attributes
	};
	if (mustGenerateKey) edge = graph._edgeKeyGenerator();
	else {
		edge = "" + edge;
		if (graph._edges.has(edge)) throw new UsageGraphError(`Graph.${name}: the "${edge}" edge already exists in the graph.`);
	}
	if (!graph.multi && (undirected ? typeof sourceData.undirected[target] !== "undefined" : typeof sourceData.out[target] !== "undefined")) throw new UsageGraphError(`Graph.${name}: an edge linking "${source}" to "${target}" already exists. If you really want to add multiple edges linking those nodes, you should create a multi graph by using the 'multi' option.`);
	const edgeData = new EdgeData(undirected, edge, sourceData, targetData, attributes);
	graph._edges.set(edge, edgeData);
	const isSelfLoop = source === target;
	if (undirected) {
		sourceData.undirectedDegree++;
		targetData.undirectedDegree++;
		if (isSelfLoop) {
			sourceData.undirectedLoops++;
			graph._undirectedSelfLoopCount++;
		}
	} else {
		sourceData.outDegree++;
		targetData.inDegree++;
		if (isSelfLoop) {
			sourceData.directedLoops++;
			graph._directedSelfLoopCount++;
		}
	}
	if (graph.multi) edgeData.attachMulti();
	else edgeData.attach();
	if (undirected) graph._undirectedSize++;
	else graph._directedSize++;
	eventData.key = edge;
	graph.emit("edgeAdded", eventData);
	return edge;
}
/**
* Internal method used to add an arbitrary edge to the given graph.
*
* @param  {Graph}   graph           - Target graph.
* @param  {string}  name            - Name of the child method for errors.
* @param  {boolean} mustGenerateKey - Should the graph generate an id?
* @param  {boolean} undirected      - Whether the edge is undirected.
* @param  {any}     edge            - The edge's key.
* @param  {any}     source          - The source node.
* @param  {any}     target          - The target node.
* @param  {object}  [attributes]    - Optional attributes.
* @param  {boolean} [asUpdater]       - Are we updating or merging?
* @return {any}                     - The edge.
*
* @throws {Error} - Will throw if the graph is of the wrong type.
* @throws {Error} - Will throw if the given attributes are not an object.
* @throws {Error} - Will throw if source or target doesn't exist.
* @throws {Error} - Will throw if the edge already exist.
*/
function mergeEdge(graph, name, mustGenerateKey, undirected, edge, source, target, attributes, asUpdater) {
	if (!undirected && graph.type === "undirected") throw new UsageGraphError(`Graph.${name}: you cannot merge/update a directed edge to an undirected graph. Use the #.mergeEdge/#.updateEdge or #.addUndirectedEdge instead.`);
	if (undirected && graph.type === "directed") throw new UsageGraphError(`Graph.${name}: you cannot merge/update an undirected edge to a directed graph. Use the #.mergeEdge/#.updateEdge or #.addDirectedEdge instead.`);
	if (attributes) {
		if (asUpdater) {
			if (typeof attributes !== "function") throw new InvalidArgumentsGraphError(`Graph.${name}: invalid updater function. Expecting a function but got "${attributes}"`);
		} else if (!isPlainObject(attributes)) throw new InvalidArgumentsGraphError(`Graph.${name}: invalid attributes. Expecting an object but got "${attributes}"`);
	}
	source = "" + source;
	target = "" + target;
	let updater;
	if (asUpdater) {
		updater = attributes;
		attributes = void 0;
	}
	if (!graph.allowSelfLoops && source === target) throw new UsageGraphError(`Graph.${name}: source & target are the same ("${source}"), thus creating a loop explicitly forbidden by this graph 'allowSelfLoops' option set to false.`);
	let sourceData = graph._nodes.get(source);
	let targetData = graph._nodes.get(target);
	let edgeData;
	let alreadyExistingEdgeData;
	if (!mustGenerateKey) {
		edgeData = graph._edges.get(edge);
		if (edgeData) {
			if (edgeData.source.key !== source || edgeData.target.key !== target) {
				if (!undirected || edgeData.source.key !== target || edgeData.target.key !== source) throw new UsageGraphError(`Graph.${name}: inconsistency detected when attempting to merge the "${edge}" edge with "${source}" source & "${target}" target vs. ("${edgeData.source.key}", "${edgeData.target.key}").`);
			}
			alreadyExistingEdgeData = edgeData;
		}
	}
	if (!alreadyExistingEdgeData && !graph.multi && sourceData) alreadyExistingEdgeData = undirected ? sourceData.undirected[target] : sourceData.out[target];
	if (alreadyExistingEdgeData) {
		const info = [
			alreadyExistingEdgeData.key,
			false,
			false,
			false
		];
		if (asUpdater ? !updater : !attributes) return info;
		if (asUpdater) {
			const oldAttributes = alreadyExistingEdgeData.attributes;
			alreadyExistingEdgeData.attributes = updater(oldAttributes);
			graph.emit("edgeAttributesUpdated", {
				type: "replace",
				key: alreadyExistingEdgeData.key,
				attributes: alreadyExistingEdgeData.attributes
			});
		} else {
			assign(alreadyExistingEdgeData.attributes, attributes);
			graph.emit("edgeAttributesUpdated", {
				type: "merge",
				key: alreadyExistingEdgeData.key,
				attributes: alreadyExistingEdgeData.attributes,
				data: attributes
			});
		}
		return info;
	}
	attributes = attributes || {};
	if (asUpdater && updater) attributes = updater(attributes);
	const eventData = {
		key: null,
		undirected,
		source,
		target,
		attributes
	};
	if (mustGenerateKey) edge = graph._edgeKeyGenerator();
	else {
		edge = "" + edge;
		if (graph._edges.has(edge)) throw new UsageGraphError(`Graph.${name}: the "${edge}" edge already exists in the graph.`);
	}
	let sourceWasAdded = false;
	let targetWasAdded = false;
	if (!sourceData) {
		sourceData = unsafeAddNode(graph, source, {});
		sourceWasAdded = true;
		if (source === target) {
			targetData = sourceData;
			targetWasAdded = true;
		}
	}
	if (!targetData) {
		targetData = unsafeAddNode(graph, target, {});
		targetWasAdded = true;
	}
	edgeData = new EdgeData(undirected, edge, sourceData, targetData, attributes);
	graph._edges.set(edge, edgeData);
	const isSelfLoop = source === target;
	if (undirected) {
		sourceData.undirectedDegree++;
		targetData.undirectedDegree++;
		if (isSelfLoop) {
			sourceData.undirectedLoops++;
			graph._undirectedSelfLoopCount++;
		}
	} else {
		sourceData.outDegree++;
		targetData.inDegree++;
		if (isSelfLoop) {
			sourceData.directedLoops++;
			graph._directedSelfLoopCount++;
		}
	}
	if (graph.multi) edgeData.attachMulti();
	else edgeData.attach();
	if (undirected) graph._undirectedSize++;
	else graph._directedSize++;
	eventData.key = edge;
	graph.emit("edgeAdded", eventData);
	return [
		edge,
		true,
		sourceWasAdded,
		targetWasAdded
	];
}
/**
* Internal method used to drop an edge.
*
* @param  {Graph}    graph    - Target graph.
* @param  {EdgeData} edgeData - Data of the edge to drop.
*/
function dropEdgeFromData(graph, edgeData) {
	graph._edges.delete(edgeData.key);
	const { source: sourceData, target: targetData, attributes } = edgeData;
	const undirected = edgeData.undirected;
	const isSelfLoop = sourceData === targetData;
	if (undirected) {
		sourceData.undirectedDegree--;
		targetData.undirectedDegree--;
		if (isSelfLoop) {
			sourceData.undirectedLoops--;
			graph._undirectedSelfLoopCount--;
		}
	} else {
		sourceData.outDegree--;
		targetData.inDegree--;
		if (isSelfLoop) {
			sourceData.directedLoops--;
			graph._directedSelfLoopCount--;
		}
	}
	if (graph.multi) edgeData.detachMulti();
	else edgeData.detach();
	if (undirected) graph._undirectedSize--;
	else graph._directedSize--;
	graph.emit("edgeDropped", {
		key: edgeData.key,
		attributes,
		source: sourceData.key,
		target: targetData.key,
		undirected
	});
}
/**
* Graph class
*
* @constructor
* @param  {object}  [options] - Options:
* @param  {boolean}   [allowSelfLoops] - Allow self loops?
* @param  {string}    [type]           - Type of the graph.
* @param  {boolean}   [map]            - Allow references as keys?
* @param  {boolean}   [multi]          - Allow parallel edges?
*
* @throws {Error} - Will throw if the arguments are not valid.
*/
var Graph = class Graph extends EventEmitter$1 {
	constructor(options) {
		super();
		options = assign({}, DEFAULTS, options);
		if (typeof options.multi !== "boolean") throw new InvalidArgumentsGraphError(`Graph.constructor: invalid 'multi' option. Expecting a boolean but got "${options.multi}".`);
		if (!TYPES.has(options.type)) throw new InvalidArgumentsGraphError(`Graph.constructor: invalid 'type' option. Should be one of "mixed", "directed" or "undirected" but got "${options.type}".`);
		if (typeof options.allowSelfLoops !== "boolean") throw new InvalidArgumentsGraphError(`Graph.constructor: invalid 'allowSelfLoops' option. Expecting a boolean but got "${options.allowSelfLoops}".`);
		const NodeDataClass = options.type === "mixed" ? MixedNodeData : options.type === "directed" ? DirectedNodeData : UndirectedNodeData;
		privateProperty(this, "NodeDataClass", NodeDataClass);
		const instancePrefix = "geid_" + INSTANCE_ID() + "_";
		let edgeId = 0;
		const edgeKeyGenerator = () => {
			let availableEdgeKey;
			do
				availableEdgeKey = instancePrefix + edgeId++;
			while (this._edges.has(availableEdgeKey));
			return availableEdgeKey;
		};
		privateProperty(this, "_attributes", {});
		privateProperty(this, "_nodes", /* @__PURE__ */ new Map());
		privateProperty(this, "_edges", /* @__PURE__ */ new Map());
		privateProperty(this, "_directedSize", 0);
		privateProperty(this, "_undirectedSize", 0);
		privateProperty(this, "_directedSelfLoopCount", 0);
		privateProperty(this, "_undirectedSelfLoopCount", 0);
		privateProperty(this, "_edgeKeyGenerator", edgeKeyGenerator);
		privateProperty(this, "_options", options);
		EMITTER_PROPS.forEach((prop) => privateProperty(this, prop, this[prop]));
		readOnlyProperty(this, "order", () => this._nodes.size);
		readOnlyProperty(this, "size", () => this._edges.size);
		readOnlyProperty(this, "directedSize", () => this._directedSize);
		readOnlyProperty(this, "undirectedSize", () => this._undirectedSize);
		readOnlyProperty(this, "selfLoopCount", () => this._directedSelfLoopCount + this._undirectedSelfLoopCount);
		readOnlyProperty(this, "directedSelfLoopCount", () => this._directedSelfLoopCount);
		readOnlyProperty(this, "undirectedSelfLoopCount", () => this._undirectedSelfLoopCount);
		readOnlyProperty(this, "multi", this._options.multi);
		readOnlyProperty(this, "type", this._options.type);
		readOnlyProperty(this, "allowSelfLoops", this._options.allowSelfLoops);
		readOnlyProperty(this, "implementation", () => "graphology");
	}
	_resetInstanceCounters() {
		this._directedSize = 0;
		this._undirectedSize = 0;
		this._directedSelfLoopCount = 0;
		this._undirectedSelfLoopCount = 0;
	}
	/**---------------------------------------------------------------------------
	* Read
	**---------------------------------------------------------------------------
	*/
	/**
	* Method returning whether the given node is found in the graph.
	*
	* @param  {any}     node - The node.
	* @return {boolean}
	*/
	hasNode(node) {
		return this._nodes.has("" + node);
	}
	/**
	* Method returning whether the given directed edge is found in the graph.
	*
	* Arity 1:
	* @param  {any}     edge - The edge's key.
	*
	* Arity 2:
	* @param  {any}     source - The edge's source.
	* @param  {any}     target - The edge's target.
	*
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the arguments are invalid.
	*/
	hasDirectedEdge(source, target) {
		if (this.type === "undirected") return false;
		if (arguments.length === 1) {
			const edge = "" + source;
			const edgeData = this._edges.get(edge);
			return !!edgeData && !edgeData.undirected;
		} else if (arguments.length === 2) {
			source = "" + source;
			target = "" + target;
			const nodeData = this._nodes.get(source);
			if (!nodeData) return false;
			return nodeData.out.hasOwnProperty(target);
		}
		throw new InvalidArgumentsGraphError(`Graph.hasDirectedEdge: invalid arity (${arguments.length}, instead of 1 or 2). You can either ask for an edge id or for the existence of an edge between a source & a target.`);
	}
	/**
	* Method returning whether the given undirected edge is found in the graph.
	*
	* Arity 1:
	* @param  {any}     edge - The edge's key.
	*
	* Arity 2:
	* @param  {any}     source - The edge's source.
	* @param  {any}     target - The edge's target.
	*
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the arguments are invalid.
	*/
	hasUndirectedEdge(source, target) {
		if (this.type === "directed") return false;
		if (arguments.length === 1) {
			const edge = "" + source;
			const edgeData = this._edges.get(edge);
			return !!edgeData && edgeData.undirected;
		} else if (arguments.length === 2) {
			source = "" + source;
			target = "" + target;
			const nodeData = this._nodes.get(source);
			if (!nodeData) return false;
			return nodeData.undirected.hasOwnProperty(target);
		}
		throw new InvalidArgumentsGraphError(`Graph.hasDirectedEdge: invalid arity (${arguments.length}, instead of 1 or 2). You can either ask for an edge id or for the existence of an edge between a source & a target.`);
	}
	/**
	* Method returning whether the given edge is found in the graph.
	*
	* Arity 1:
	* @param  {any}     edge - The edge's key.
	*
	* Arity 2:
	* @param  {any}     source - The edge's source.
	* @param  {any}     target - The edge's target.
	*
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the arguments are invalid.
	*/
	hasEdge(source, target) {
		if (arguments.length === 1) {
			const edge = "" + source;
			return this._edges.has(edge);
		} else if (arguments.length === 2) {
			source = "" + source;
			target = "" + target;
			const nodeData = this._nodes.get(source);
			if (!nodeData) return false;
			return typeof nodeData.out !== "undefined" && nodeData.out.hasOwnProperty(target) || typeof nodeData.undirected !== "undefined" && nodeData.undirected.hasOwnProperty(target);
		}
		throw new InvalidArgumentsGraphError(`Graph.hasEdge: invalid arity (${arguments.length}, instead of 1 or 2). You can either ask for an edge id or for the existence of an edge between a source & a target.`);
	}
	/**
	* Method returning the edge matching source & target in a directed fashion.
	*
	* @param  {any} source - The edge's source.
	* @param  {any} target - The edge's target.
	*
	* @return {any|undefined}
	*
	* @throws {Error} - Will throw if the graph is multi.
	* @throws {Error} - Will throw if source or target doesn't exist.
	*/
	directedEdge(source, target) {
		if (this.type === "undirected") return;
		source = "" + source;
		target = "" + target;
		if (this.multi) throw new UsageGraphError("Graph.directedEdge: this method is irrelevant with multigraphs since there might be multiple edges between source & target. See #.directedEdges instead.");
		const sourceData = this._nodes.get(source);
		if (!sourceData) throw new NotFoundGraphError(`Graph.directedEdge: could not find the "${source}" source node in the graph.`);
		if (!this._nodes.has(target)) throw new NotFoundGraphError(`Graph.directedEdge: could not find the "${target}" target node in the graph.`);
		const edgeData = sourceData.out && sourceData.out[target] || void 0;
		if (edgeData) return edgeData.key;
	}
	/**
	* Method returning the edge matching source & target in a undirected fashion.
	*
	* @param  {any} source - The edge's source.
	* @param  {any} target - The edge's target.
	*
	* @return {any|undefined}
	*
	* @throws {Error} - Will throw if the graph is multi.
	* @throws {Error} - Will throw if source or target doesn't exist.
	*/
	undirectedEdge(source, target) {
		if (this.type === "directed") return;
		source = "" + source;
		target = "" + target;
		if (this.multi) throw new UsageGraphError("Graph.undirectedEdge: this method is irrelevant with multigraphs since there might be multiple edges between source & target. See #.undirectedEdges instead.");
		const sourceData = this._nodes.get(source);
		if (!sourceData) throw new NotFoundGraphError(`Graph.undirectedEdge: could not find the "${source}" source node in the graph.`);
		if (!this._nodes.has(target)) throw new NotFoundGraphError(`Graph.undirectedEdge: could not find the "${target}" target node in the graph.`);
		const edgeData = sourceData.undirected && sourceData.undirected[target] || void 0;
		if (edgeData) return edgeData.key;
	}
	/**
	* Method returning the edge matching source & target in a mixed fashion.
	*
	* @param  {any} source - The edge's source.
	* @param  {any} target - The edge's target.
	*
	* @return {any|undefined}
	*
	* @throws {Error} - Will throw if the graph is multi.
	* @throws {Error} - Will throw if source or target doesn't exist.
	*/
	edge(source, target) {
		if (this.multi) throw new UsageGraphError("Graph.edge: this method is irrelevant with multigraphs since there might be multiple edges between source & target. See #.edges instead.");
		source = "" + source;
		target = "" + target;
		const sourceData = this._nodes.get(source);
		if (!sourceData) throw new NotFoundGraphError(`Graph.edge: could not find the "${source}" source node in the graph.`);
		if (!this._nodes.has(target)) throw new NotFoundGraphError(`Graph.edge: could not find the "${target}" target node in the graph.`);
		const edgeData = sourceData.out && sourceData.out[target] || sourceData.undirected && sourceData.undirected[target] || void 0;
		if (edgeData) return edgeData.key;
	}
	/**
	* Method returning whether two nodes are directed neighbors.
	*
	* @param  {any}     node     - The node's key.
	* @param  {any}     neighbor - The neighbor's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	areDirectedNeighbors(node, neighbor) {
		node = "" + node;
		neighbor = "" + neighbor;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.areDirectedNeighbors: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return false;
		return neighbor in nodeData.in || neighbor in nodeData.out;
	}
	/**
	* Method returning whether two nodes are out neighbors.
	*
	* @param  {any}     node     - The node's key.
	* @param  {any}     neighbor - The neighbor's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	areOutNeighbors(node, neighbor) {
		node = "" + node;
		neighbor = "" + neighbor;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.areOutNeighbors: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return false;
		return neighbor in nodeData.out;
	}
	/**
	* Method returning whether two nodes are in neighbors.
	*
	* @param  {any}     node     - The node's key.
	* @param  {any}     neighbor - The neighbor's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	areInNeighbors(node, neighbor) {
		node = "" + node;
		neighbor = "" + neighbor;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.areInNeighbors: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return false;
		return neighbor in nodeData.in;
	}
	/**
	* Method returning whether two nodes are undirected neighbors.
	*
	* @param  {any}     node     - The node's key.
	* @param  {any}     neighbor - The neighbor's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	areUndirectedNeighbors(node, neighbor) {
		node = "" + node;
		neighbor = "" + neighbor;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.areUndirectedNeighbors: could not find the "${node}" node in the graph.`);
		if (this.type === "directed") return false;
		return neighbor in nodeData.undirected;
	}
	/**
	* Method returning whether two nodes are neighbors.
	*
	* @param  {any}     node     - The node's key.
	* @param  {any}     neighbor - The neighbor's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	areNeighbors(node, neighbor) {
		node = "" + node;
		neighbor = "" + neighbor;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.areNeighbors: could not find the "${node}" node in the graph.`);
		if (this.type !== "undirected") {
			if (neighbor in nodeData.in || neighbor in nodeData.out) return true;
		}
		if (this.type !== "directed") {
			if (neighbor in nodeData.undirected) return true;
		}
		return false;
	}
	/**
	* Method returning whether two nodes are inbound neighbors.
	*
	* @param  {any}     node     - The node's key.
	* @param  {any}     neighbor - The neighbor's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	areInboundNeighbors(node, neighbor) {
		node = "" + node;
		neighbor = "" + neighbor;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.areInboundNeighbors: could not find the "${node}" node in the graph.`);
		if (this.type !== "undirected") {
			if (neighbor in nodeData.in) return true;
		}
		if (this.type !== "directed") {
			if (neighbor in nodeData.undirected) return true;
		}
		return false;
	}
	/**
	* Method returning whether two nodes are outbound neighbors.
	*
	* @param  {any}     node     - The node's key.
	* @param  {any}     neighbor - The neighbor's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	areOutboundNeighbors(node, neighbor) {
		node = "" + node;
		neighbor = "" + neighbor;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.areOutboundNeighbors: could not find the "${node}" node in the graph.`);
		if (this.type !== "undirected") {
			if (neighbor in nodeData.out) return true;
		}
		if (this.type !== "directed") {
			if (neighbor in nodeData.undirected) return true;
		}
		return false;
	}
	/**
	* Method returning the given node's in degree.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's in degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	inDegree(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.inDegree: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return 0;
		return nodeData.inDegree;
	}
	/**
	* Method returning the given node's out degree.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's in degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	outDegree(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.outDegree: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return 0;
		return nodeData.outDegree;
	}
	/**
	* Method returning the given node's directed degree.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's in degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	directedDegree(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.directedDegree: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return 0;
		return nodeData.inDegree + nodeData.outDegree;
	}
	/**
	* Method returning the given node's undirected degree.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's in degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	undirectedDegree(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.undirectedDegree: could not find the "${node}" node in the graph.`);
		if (this.type === "directed") return 0;
		return nodeData.undirectedDegree;
	}
	/**
	* Method returning the given node's inbound degree.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's inbound degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	inboundDegree(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.inboundDegree: could not find the "${node}" node in the graph.`);
		let degree = 0;
		if (this.type !== "directed") degree += nodeData.undirectedDegree;
		if (this.type !== "undirected") degree += nodeData.inDegree;
		return degree;
	}
	/**
	* Method returning the given node's outbound degree.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's outbound degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	outboundDegree(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.outboundDegree: could not find the "${node}" node in the graph.`);
		let degree = 0;
		if (this.type !== "directed") degree += nodeData.undirectedDegree;
		if (this.type !== "undirected") degree += nodeData.outDegree;
		return degree;
	}
	/**
	* Method returning the given node's directed degree.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	degree(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.degree: could not find the "${node}" node in the graph.`);
		let degree = 0;
		if (this.type !== "directed") degree += nodeData.undirectedDegree;
		if (this.type !== "undirected") degree += nodeData.inDegree + nodeData.outDegree;
		return degree;
	}
	/**
	* Method returning the given node's in degree without considering self loops.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's in degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	inDegreeWithoutSelfLoops(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.inDegreeWithoutSelfLoops: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return 0;
		return nodeData.inDegree - nodeData.directedLoops;
	}
	/**
	* Method returning the given node's out degree without considering self loops.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's in degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	outDegreeWithoutSelfLoops(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.outDegreeWithoutSelfLoops: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return 0;
		return nodeData.outDegree - nodeData.directedLoops;
	}
	/**
	* Method returning the given node's directed degree without considering self loops.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's in degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	directedDegreeWithoutSelfLoops(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.directedDegreeWithoutSelfLoops: could not find the "${node}" node in the graph.`);
		if (this.type === "undirected") return 0;
		return nodeData.inDegree + nodeData.outDegree - nodeData.directedLoops * 2;
	}
	/**
	* Method returning the given node's undirected degree without considering self loops.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's in degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	undirectedDegreeWithoutSelfLoops(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.undirectedDegreeWithoutSelfLoops: could not find the "${node}" node in the graph.`);
		if (this.type === "directed") return 0;
		return nodeData.undirectedDegree - nodeData.undirectedLoops * 2;
	}
	/**
	* Method returning the given node's inbound degree without considering self loops.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's inbound degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	inboundDegreeWithoutSelfLoops(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.inboundDegreeWithoutSelfLoops: could not find the "${node}" node in the graph.`);
		let degree = 0;
		let loops = 0;
		if (this.type !== "directed") {
			degree += nodeData.undirectedDegree;
			loops += nodeData.undirectedLoops * 2;
		}
		if (this.type !== "undirected") {
			degree += nodeData.inDegree;
			loops += nodeData.directedLoops;
		}
		return degree - loops;
	}
	/**
	* Method returning the given node's outbound degree without considering self loops.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's outbound degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	outboundDegreeWithoutSelfLoops(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.outboundDegreeWithoutSelfLoops: could not find the "${node}" node in the graph.`);
		let degree = 0;
		let loops = 0;
		if (this.type !== "directed") {
			degree += nodeData.undirectedDegree;
			loops += nodeData.undirectedLoops * 2;
		}
		if (this.type !== "undirected") {
			degree += nodeData.outDegree;
			loops += nodeData.directedLoops;
		}
		return degree - loops;
	}
	/**
	* Method returning the given node's directed degree without considering self loops.
	*
	* @param  {any}     node - The node's key.
	* @return {number}       - The node's degree.
	*
	* @throws {Error} - Will throw if the node isn't in the graph.
	*/
	degreeWithoutSelfLoops(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.degreeWithoutSelfLoops: could not find the "${node}" node in the graph.`);
		let degree = 0;
		let loops = 0;
		if (this.type !== "directed") {
			degree += nodeData.undirectedDegree;
			loops += nodeData.undirectedLoops * 2;
		}
		if (this.type !== "undirected") {
			degree += nodeData.inDegree + nodeData.outDegree;
			loops += nodeData.directedLoops * 2;
		}
		return degree - loops;
	}
	/**
	* Method returning the given edge's source.
	*
	* @param  {any} edge - The edge's key.
	* @return {any}      - The edge's source.
	*
	* @throws {Error} - Will throw if the edge isn't in the graph.
	*/
	source(edge) {
		edge = "" + edge;
		const data = this._edges.get(edge);
		if (!data) throw new NotFoundGraphError(`Graph.source: could not find the "${edge}" edge in the graph.`);
		return data.source.key;
	}
	/**
	* Method returning the given edge's target.
	*
	* @param  {any} edge - The edge's key.
	* @return {any}      - The edge's target.
	*
	* @throws {Error} - Will throw if the edge isn't in the graph.
	*/
	target(edge) {
		edge = "" + edge;
		const data = this._edges.get(edge);
		if (!data) throw new NotFoundGraphError(`Graph.target: could not find the "${edge}" edge in the graph.`);
		return data.target.key;
	}
	/**
	* Method returning the given edge's extremities.
	*
	* @param  {any}   edge - The edge's key.
	* @return {array}      - The edge's extremities.
	*
	* @throws {Error} - Will throw if the edge isn't in the graph.
	*/
	extremities(edge) {
		edge = "" + edge;
		const edgeData = this._edges.get(edge);
		if (!edgeData) throw new NotFoundGraphError(`Graph.extremities: could not find the "${edge}" edge in the graph.`);
		return [edgeData.source.key, edgeData.target.key];
	}
	/**
	* Given a node & an edge, returns the other extremity of the edge.
	*
	* @param  {any}   node - The node's key.
	* @param  {any}   edge - The edge's key.
	* @return {any}        - The related node.
	*
	* @throws {Error} - Will throw if the edge isn't in the graph or if the
	*                   edge & node are not related.
	*/
	opposite(node, edge) {
		node = "" + node;
		edge = "" + edge;
		const data = this._edges.get(edge);
		if (!data) throw new NotFoundGraphError(`Graph.opposite: could not find the "${edge}" edge in the graph.`);
		const source = data.source.key;
		const target = data.target.key;
		if (node === source) return target;
		if (node === target) return source;
		throw new NotFoundGraphError(`Graph.opposite: the "${node}" node is not attached to the "${edge}" edge (${source}, ${target}).`);
	}
	/**
	* Returns whether the given edge has the given node as extremity.
	*
	* @param  {any}     edge - The edge's key.
	* @param  {any}     node - The node's key.
	* @return {boolean}      - The related node.
	*
	* @throws {Error} - Will throw if either the node or the edge isn't in the graph.
	*/
	hasExtremity(edge, node) {
		edge = "" + edge;
		node = "" + node;
		const data = this._edges.get(edge);
		if (!data) throw new NotFoundGraphError(`Graph.hasExtremity: could not find the "${edge}" edge in the graph.`);
		return data.source.key === node || data.target.key === node;
	}
	/**
	* Method returning whether the given edge is undirected.
	*
	* @param  {any}     edge - The edge's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the edge isn't in the graph.
	*/
	isUndirected(edge) {
		edge = "" + edge;
		const data = this._edges.get(edge);
		if (!data) throw new NotFoundGraphError(`Graph.isUndirected: could not find the "${edge}" edge in the graph.`);
		return data.undirected;
	}
	/**
	* Method returning whether the given edge is directed.
	*
	* @param  {any}     edge - The edge's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the edge isn't in the graph.
	*/
	isDirected(edge) {
		edge = "" + edge;
		const data = this._edges.get(edge);
		if (!data) throw new NotFoundGraphError(`Graph.isDirected: could not find the "${edge}" edge in the graph.`);
		return !data.undirected;
	}
	/**
	* Method returning whether the given edge is a self loop.
	*
	* @param  {any}     edge - The edge's key.
	* @return {boolean}
	*
	* @throws {Error} - Will throw if the edge isn't in the graph.
	*/
	isSelfLoop(edge) {
		edge = "" + edge;
		const data = this._edges.get(edge);
		if (!data) throw new NotFoundGraphError(`Graph.isSelfLoop: could not find the "${edge}" edge in the graph.`);
		return data.source === data.target;
	}
	/**---------------------------------------------------------------------------
	* Mutation
	**---------------------------------------------------------------------------
	*/
	/**
	* Method used to add a node to the graph.
	*
	* @param  {any}    node         - The node.
	* @param  {object} [attributes] - Optional attributes.
	* @return {any}                 - The node.
	*
	* @throws {Error} - Will throw if the given node already exist.
	* @throws {Error} - Will throw if the given attributes are not an object.
	*/
	addNode(node, attributes) {
		return addNode(this, node, attributes).key;
	}
	/**
	* Method used to merge a node into the graph.
	*
	* @param  {any}    node         - The node.
	* @param  {object} [attributes] - Optional attributes.
	* @return {any}                 - The node.
	*/
	mergeNode(node, attributes) {
		if (attributes && !isPlainObject(attributes)) throw new InvalidArgumentsGraphError(`Graph.mergeNode: invalid attributes. Expecting an object but got "${attributes}"`);
		node = "" + node;
		attributes = attributes || {};
		let data = this._nodes.get(node);
		if (data) {
			if (attributes) {
				assign(data.attributes, attributes);
				this.emit("nodeAttributesUpdated", {
					type: "merge",
					key: node,
					attributes: data.attributes,
					data: attributes
				});
			}
			return [node, false];
		}
		data = new this.NodeDataClass(node, attributes);
		this._nodes.set(node, data);
		this.emit("nodeAdded", {
			key: node,
			attributes
		});
		return [node, true];
	}
	/**
	* Method used to add a node if it does not exist in the graph or else to
	* update its attributes using a function.
	*
	* @param  {any}      node      - The node.
	* @param  {function} [updater] - Optional updater function.
	* @return {any}                - The node.
	*/
	updateNode(node, updater) {
		if (updater && typeof updater !== "function") throw new InvalidArgumentsGraphError(`Graph.updateNode: invalid updater function. Expecting a function but got "${updater}"`);
		node = "" + node;
		let data = this._nodes.get(node);
		if (data) {
			if (updater) {
				const oldAttributes = data.attributes;
				data.attributes = updater(oldAttributes);
				this.emit("nodeAttributesUpdated", {
					type: "replace",
					key: node,
					attributes: data.attributes
				});
			}
			return [node, false];
		}
		const attributes = updater ? updater({}) : {};
		data = new this.NodeDataClass(node, attributes);
		this._nodes.set(node, data);
		this.emit("nodeAdded", {
			key: node,
			attributes
		});
		return [node, true];
	}
	/**
	* Method used to drop a single node & all its attached edges from the graph.
	*
	* @param  {any}    node - The node.
	* @return {Graph}
	*
	* @throws {Error} - Will throw if the node doesn't exist.
	*/
	dropNode(node) {
		node = "" + node;
		const nodeData = this._nodes.get(node);
		if (!nodeData) throw new NotFoundGraphError(`Graph.dropNode: could not find the "${node}" node in the graph.`);
		let edgeData;
		if (this.type !== "undirected") {
			for (const neighbor in nodeData.out) {
				edgeData = nodeData.out[neighbor];
				do {
					dropEdgeFromData(this, edgeData);
					edgeData = edgeData.next;
				} while (edgeData);
			}
			for (const neighbor in nodeData.in) {
				edgeData = nodeData.in[neighbor];
				do {
					dropEdgeFromData(this, edgeData);
					edgeData = edgeData.next;
				} while (edgeData);
			}
		}
		if (this.type !== "directed") for (const neighbor in nodeData.undirected) {
			edgeData = nodeData.undirected[neighbor];
			do {
				dropEdgeFromData(this, edgeData);
				edgeData = edgeData.next;
			} while (edgeData);
		}
		this._nodes.delete(node);
		this.emit("nodeDropped", {
			key: node,
			attributes: nodeData.attributes
		});
	}
	/**
	* Method used to drop a single edge from the graph.
	*
	* Arity 1:
	* @param  {any}    edge - The edge.
	*
	* Arity 2:
	* @param  {any}    source - Source node.
	* @param  {any}    target - Target node.
	*
	* @return {Graph}
	*
	* @throws {Error} - Will throw if the edge doesn't exist.
	*/
	dropEdge(edge) {
		let edgeData;
		if (arguments.length > 1) {
			const source = "" + arguments[0];
			const target = "" + arguments[1];
			edgeData = getMatchingEdge(this, source, target, this.type);
			if (!edgeData) throw new NotFoundGraphError(`Graph.dropEdge: could not find the "${source}" -> "${target}" edge in the graph.`);
		} else {
			edge = "" + edge;
			edgeData = this._edges.get(edge);
			if (!edgeData) throw new NotFoundGraphError(`Graph.dropEdge: could not find the "${edge}" edge in the graph.`);
		}
		dropEdgeFromData(this, edgeData);
		return this;
	}
	/**
	* Method used to drop a single directed edge from the graph.
	*
	* @param  {any}    source - Source node.
	* @param  {any}    target - Target node.
	*
	* @return {Graph}
	*
	* @throws {Error} - Will throw if the edge doesn't exist.
	*/
	dropDirectedEdge(source, target) {
		if (arguments.length < 2) throw new UsageGraphError("Graph.dropDirectedEdge: it does not make sense to try and drop a directed edge by key. What if the edge with this key is undirected? Use #.dropEdge for this purpose instead.");
		if (this.multi) throw new UsageGraphError("Graph.dropDirectedEdge: cannot use a {source,target} combo when dropping an edge in a MultiGraph since we cannot infer the one you want to delete as there could be multiple ones.");
		source = "" + source;
		target = "" + target;
		const edgeData = getMatchingEdge(this, source, target, "directed");
		if (!edgeData) throw new NotFoundGraphError(`Graph.dropDirectedEdge: could not find a "${source}" -> "${target}" edge in the graph.`);
		dropEdgeFromData(this, edgeData);
		return this;
	}
	/**
	* Method used to drop a single undirected edge from the graph.
	*
	* @param  {any}    source - Source node.
	* @param  {any}    target - Target node.
	*
	* @return {Graph}
	*
	* @throws {Error} - Will throw if the edge doesn't exist.
	*/
	dropUndirectedEdge(source, target) {
		if (arguments.length < 2) throw new UsageGraphError("Graph.dropUndirectedEdge: it does not make sense to drop a directed edge by key. What if the edge with this key is undirected? Use #.dropEdge for this purpose instead.");
		if (this.multi) throw new UsageGraphError("Graph.dropUndirectedEdge: cannot use a {source,target} combo when dropping an edge in a MultiGraph since we cannot infer the one you want to delete as there could be multiple ones.");
		const edgeData = getMatchingEdge(this, source, target, "undirected");
		if (!edgeData) throw new NotFoundGraphError(`Graph.dropUndirectedEdge: could not find a "${source}" -> "${target}" edge in the graph.`);
		dropEdgeFromData(this, edgeData);
		return this;
	}
	/**
	* Method used to remove every edge & every node from the graph.
	*
	* @return {Graph}
	*/
	clear() {
		this._edges.clear();
		this._nodes.clear();
		this._resetInstanceCounters();
		this.emit("cleared");
	}
	/**
	* Method used to remove every edge from the graph.
	*
	* @return {Graph}
	*/
	clearEdges() {
		const iterator = this._nodes.values();
		let step;
		while (step = iterator.next(), step.done !== true) step.value.clear();
		this._edges.clear();
		this._resetInstanceCounters();
		this.emit("edgesCleared");
	}
	/**---------------------------------------------------------------------------
	* Attributes-related methods
	**---------------------------------------------------------------------------
	*/
	/**
	* Method returning the desired graph's attribute.
	*
	* @param  {string} name - Name of the attribute.
	* @return {any}
	*/
	getAttribute(name) {
		return this._attributes[name];
	}
	/**
	* Method returning the graph's attributes.
	*
	* @return {object}
	*/
	getAttributes() {
		return this._attributes;
	}
	/**
	* Method returning whether the graph has the desired attribute.
	*
	* @param  {string}  name - Name of the attribute.
	* @return {boolean}
	*/
	hasAttribute(name) {
		return this._attributes.hasOwnProperty(name);
	}
	/**
	* Method setting a value for the desired graph's attribute.
	*
	* @param  {string}  name  - Name of the attribute.
	* @param  {any}     value - Value for the attribute.
	* @return {Graph}
	*/
	setAttribute(name, value) {
		this._attributes[name] = value;
		this.emit("attributesUpdated", {
			type: "set",
			attributes: this._attributes,
			name
		});
		return this;
	}
	/**
	* Method using a function to update the desired graph's attribute's value.
	*
	* @param  {string}   name    - Name of the attribute.
	* @param  {function} updater - Function use to update the attribute's value.
	* @return {Graph}
	*/
	updateAttribute(name, updater) {
		if (typeof updater !== "function") throw new InvalidArgumentsGraphError("Graph.updateAttribute: updater should be a function.");
		const value = this._attributes[name];
		this._attributes[name] = updater(value);
		this.emit("attributesUpdated", {
			type: "set",
			attributes: this._attributes,
			name
		});
		return this;
	}
	/**
	* Method removing the desired graph's attribute.
	*
	* @param  {string} name  - Name of the attribute.
	* @return {Graph}
	*/
	removeAttribute(name) {
		delete this._attributes[name];
		this.emit("attributesUpdated", {
			type: "remove",
			attributes: this._attributes,
			name
		});
		return this;
	}
	/**
	* Method replacing the graph's attributes.
	*
	* @param  {object} attributes - New attributes.
	* @return {Graph}
	*
	* @throws {Error} - Will throw if given attributes are not a plain object.
	*/
	replaceAttributes(attributes) {
		if (!isPlainObject(attributes)) throw new InvalidArgumentsGraphError("Graph.replaceAttributes: provided attributes are not a plain object.");
		this._attributes = attributes;
		this.emit("attributesUpdated", {
			type: "replace",
			attributes: this._attributes
		});
		return this;
	}
	/**
	* Method merging the graph's attributes.
	*
	* @param  {object} attributes - Attributes to merge.
	* @return {Graph}
	*
	* @throws {Error} - Will throw if given attributes are not a plain object.
	*/
	mergeAttributes(attributes) {
		if (!isPlainObject(attributes)) throw new InvalidArgumentsGraphError("Graph.mergeAttributes: provided attributes are not a plain object.");
		assign(this._attributes, attributes);
		this.emit("attributesUpdated", {
			type: "merge",
			attributes: this._attributes,
			data: attributes
		});
		return this;
	}
	/**
	* Method updating the graph's attributes.
	*
	* @param  {function} updater - Function used to update the attributes.
	* @return {Graph}
	*
	* @throws {Error} - Will throw if given updater is not a function.
	*/
	updateAttributes(updater) {
		if (typeof updater !== "function") throw new InvalidArgumentsGraphError("Graph.updateAttributes: provided updater is not a function.");
		this._attributes = updater(this._attributes);
		this.emit("attributesUpdated", {
			type: "update",
			attributes: this._attributes
		});
		return this;
	}
	/**
	* Method used to update each node's attributes using the given function.
	*
	* @param {function}  updater - Updater function to use.
	* @param {object}    [hints] - Optional hints.
	*/
	updateEachNodeAttributes(updater, hints) {
		if (typeof updater !== "function") throw new InvalidArgumentsGraphError("Graph.updateEachNodeAttributes: expecting an updater function.");
		if (hints && !validateHints(hints)) throw new InvalidArgumentsGraphError("Graph.updateEachNodeAttributes: invalid hints. Expecting an object having the following shape: {attributes?: [string]}");
		const iterator = this._nodes.values();
		let step, nodeData;
		while (step = iterator.next(), step.done !== true) {
			nodeData = step.value;
			nodeData.attributes = updater(nodeData.key, nodeData.attributes);
		}
		this.emit("eachNodeAttributesUpdated", { hints: hints ? hints : null });
	}
	/**
	* Method used to update each edge's attributes using the given function.
	*
	* @param {function}  updater - Updater function to use.
	* @param {object}    [hints] - Optional hints.
	*/
	updateEachEdgeAttributes(updater, hints) {
		if (typeof updater !== "function") throw new InvalidArgumentsGraphError("Graph.updateEachEdgeAttributes: expecting an updater function.");
		if (hints && !validateHints(hints)) throw new InvalidArgumentsGraphError("Graph.updateEachEdgeAttributes: invalid hints. Expecting an object having the following shape: {attributes?: [string]}");
		const iterator = this._edges.values();
		let step, edgeData, sourceData, targetData;
		while (step = iterator.next(), step.done !== true) {
			edgeData = step.value;
			sourceData = edgeData.source;
			targetData = edgeData.target;
			edgeData.attributes = updater(edgeData.key, edgeData.attributes, sourceData.key, targetData.key, sourceData.attributes, targetData.attributes, edgeData.undirected);
		}
		this.emit("eachEdgeAttributesUpdated", { hints: hints ? hints : null });
	}
	/**---------------------------------------------------------------------------
	* Iteration-related methods
	**---------------------------------------------------------------------------
	*/
	/**
	* Method iterating over the graph's adjacency using the given callback.
	*
	* @param  {function}  callback - Callback to use.
	*/
	forEachAdjacencyEntry(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.forEachAdjacencyEntry: expecting a callback.");
		forEachAdjacency(false, false, false, this, callback);
	}
	forEachAdjacencyEntryWithOrphans(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.forEachAdjacencyEntryWithOrphans: expecting a callback.");
		forEachAdjacency(false, false, true, this, callback);
	}
	/**
	* Method iterating over the graph's assymetric adjacency using the given callback.
	*
	* @param  {function}  callback - Callback to use.
	*/
	forEachAssymetricAdjacencyEntry(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.forEachAssymetricAdjacencyEntry: expecting a callback.");
		forEachAdjacency(false, true, false, this, callback);
	}
	forEachAssymetricAdjacencyEntryWithOrphans(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.forEachAssymetricAdjacencyEntryWithOrphans: expecting a callback.");
		forEachAdjacency(false, true, true, this, callback);
	}
	/**
	* Method returning the list of the graph's nodes.
	*
	* @return {array} - The nodes.
	*/
	nodes() {
		return Array.from(this._nodes.keys());
	}
	/**
	* Method iterating over the graph's nodes using the given callback.
	*
	* @param  {function}  callback - Callback (key, attributes, index).
	*/
	forEachNode(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.forEachNode: expecting a callback.");
		const iterator = this._nodes.values();
		let step, nodeData;
		while (step = iterator.next(), step.done !== true) {
			nodeData = step.value;
			callback(nodeData.key, nodeData.attributes);
		}
	}
	/**
	* Method iterating attempting to find a node matching the given predicate
	* function.
	*
	* @param  {function}  callback - Callback (key, attributes).
	*/
	findNode(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.findNode: expecting a callback.");
		const iterator = this._nodes.values();
		let step, nodeData;
		while (step = iterator.next(), step.done !== true) {
			nodeData = step.value;
			if (callback(nodeData.key, nodeData.attributes)) return nodeData.key;
		}
	}
	/**
	* Method mapping nodes.
	*
	* @param  {function}  callback - Callback (key, attributes).
	*/
	mapNodes(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.mapNode: expecting a callback.");
		const iterator = this._nodes.values();
		let step, nodeData;
		const result = new Array(this.order);
		let i = 0;
		while (step = iterator.next(), step.done !== true) {
			nodeData = step.value;
			result[i++] = callback(nodeData.key, nodeData.attributes);
		}
		return result;
	}
	/**
	* Method returning whether some node verify the given predicate.
	*
	* @param  {function}  callback - Callback (key, attributes).
	*/
	someNode(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.someNode: expecting a callback.");
		const iterator = this._nodes.values();
		let step, nodeData;
		while (step = iterator.next(), step.done !== true) {
			nodeData = step.value;
			if (callback(nodeData.key, nodeData.attributes)) return true;
		}
		return false;
	}
	/**
	* Method returning whether all node verify the given predicate.
	*
	* @param  {function}  callback - Callback (key, attributes).
	*/
	everyNode(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.everyNode: expecting a callback.");
		const iterator = this._nodes.values();
		let step, nodeData;
		while (step = iterator.next(), step.done !== true) {
			nodeData = step.value;
			if (!callback(nodeData.key, nodeData.attributes)) return false;
		}
		return true;
	}
	/**
	* Method filtering nodes.
	*
	* @param  {function}  callback - Callback (key, attributes).
	*/
	filterNodes(callback) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.filterNodes: expecting a callback.");
		const iterator = this._nodes.values();
		let step, nodeData;
		const result = [];
		while (step = iterator.next(), step.done !== true) {
			nodeData = step.value;
			if (callback(nodeData.key, nodeData.attributes)) result.push(nodeData.key);
		}
		return result;
	}
	/**
	* Method reducing nodes.
	*
	* @param  {function}  callback - Callback (accumulator, key, attributes).
	*/
	reduceNodes(callback, initialValue) {
		if (typeof callback !== "function") throw new InvalidArgumentsGraphError("Graph.reduceNodes: expecting a callback.");
		if (arguments.length < 2) throw new InvalidArgumentsGraphError("Graph.reduceNodes: missing initial value. You must provide it because the callback takes more than one argument and we cannot infer the initial value from the first iteration, as you could with a simple array.");
		let accumulator = initialValue;
		const iterator = this._nodes.values();
		let step, nodeData;
		while (step = iterator.next(), step.done !== true) {
			nodeData = step.value;
			accumulator = callback(accumulator, nodeData.key, nodeData.attributes);
		}
		return accumulator;
	}
	/**
	* Method returning an iterator over the graph's node entries.
	*
	* @return {Iterator}
	*/
	nodeEntries() {
		const iterator = this._nodes.values();
		return {
			[Symbol.iterator]() {
				return this;
			},
			next() {
				const step = iterator.next();
				if (step.done) return step;
				const data = step.value;
				return {
					value: {
						node: data.key,
						attributes: data.attributes
					},
					done: false
				};
			}
		};
	}
	/**---------------------------------------------------------------------------
	* Serialization
	**---------------------------------------------------------------------------
	*/
	/**
	* Method used to export the whole graph.
	*
	* @return {object} - The serialized graph.
	*/
	export() {
		const nodes = new Array(this._nodes.size);
		let i = 0;
		this._nodes.forEach((data, key) => {
			nodes[i++] = serializeNode(key, data);
		});
		const edges = new Array(this._edges.size);
		i = 0;
		this._edges.forEach((data, key) => {
			edges[i++] = serializeEdge(this.type, key, data);
		});
		return {
			options: {
				type: this.type,
				multi: this.multi,
				allowSelfLoops: this.allowSelfLoops
			},
			attributes: this.getAttributes(),
			nodes,
			edges
		};
	}
	/**
	* Method used to import a serialized graph.
	*
	* @param  {object|Graph} data  - The serialized graph.
	* @param  {boolean}      merge - Whether to merge data.
	* @return {Graph}              - Returns itself for chaining.
	*/
	import(data, merge = false) {
		if (data instanceof Graph) {
			data.forEachNode((n, a) => {
				if (merge) this.mergeNode(n, a);
				else this.addNode(n, a);
			});
			data.forEachEdge((e, a, s, t, _sa, _ta, u) => {
				if (merge) if (u) this.mergeUndirectedEdgeWithKey(e, s, t, a);
				else this.mergeDirectedEdgeWithKey(e, s, t, a);
				else if (u) this.addUndirectedEdgeWithKey(e, s, t, a);
				else this.addDirectedEdgeWithKey(e, s, t, a);
			});
			return this;
		}
		if (!isPlainObject(data)) throw new InvalidArgumentsGraphError("Graph.import: invalid argument. Expecting a serialized graph or, alternatively, a Graph instance.");
		if (data.attributes) {
			if (!isPlainObject(data.attributes)) throw new InvalidArgumentsGraphError("Graph.import: invalid attributes. Expecting a plain object.");
			if (merge) this.mergeAttributes(data.attributes);
			else this.replaceAttributes(data.attributes);
		}
		let i, l, list, node, edge;
		if (data.nodes) {
			list = data.nodes;
			if (!Array.isArray(list)) throw new InvalidArgumentsGraphError("Graph.import: invalid nodes. Expecting an array.");
			for (i = 0, l = list.length; i < l; i++) {
				node = list[i];
				validateSerializedNode(node);
				const { key, attributes } = node;
				if (merge) this.mergeNode(key, attributes);
				else this.addNode(key, attributes);
			}
		}
		if (data.edges) {
			let undirectedByDefault = false;
			if (this.type === "undirected") undirectedByDefault = true;
			list = data.edges;
			if (!Array.isArray(list)) throw new InvalidArgumentsGraphError("Graph.import: invalid edges. Expecting an array.");
			for (i = 0, l = list.length; i < l; i++) {
				edge = list[i];
				validateSerializedEdge(edge);
				const { source, target, attributes, undirected = undirectedByDefault } = edge;
				let method;
				if ("key" in edge) {
					method = merge ? undirected ? this.mergeUndirectedEdgeWithKey : this.mergeDirectedEdgeWithKey : undirected ? this.addUndirectedEdgeWithKey : this.addDirectedEdgeWithKey;
					method.call(this, edge.key, source, target, attributes);
				} else {
					method = merge ? undirected ? this.mergeUndirectedEdge : this.mergeDirectedEdge : undirected ? this.addUndirectedEdge : this.addDirectedEdge;
					method.call(this, source, target, attributes);
				}
			}
		}
		return this;
	}
	/**---------------------------------------------------------------------------
	* Utils
	**---------------------------------------------------------------------------
	*/
	/**
	* Method returning a null copy of the graph, i.e. a graph without nodes
	* & edges but with the exact same options.
	*
	* @param  {object} options - Options to merge with the current ones.
	* @return {Graph}          - The null copy.
	*/
	nullCopy(options) {
		const graph = new Graph(assign({}, this._options, options));
		graph.replaceAttributes(assign({}, this.getAttributes()));
		return graph;
	}
	/**
	* Method returning an empty copy of the graph, i.e. a graph without edges but
	* with the exact same options.
	*
	* @param  {object} options - Options to merge with the current ones.
	* @return {Graph}          - The empty copy.
	*/
	emptyCopy(options) {
		const graph = this.nullCopy(options);
		this._nodes.forEach((nodeData, key) => {
			const attributes = assign({}, nodeData.attributes);
			nodeData = new graph.NodeDataClass(key, attributes);
			graph._nodes.set(key, nodeData);
		});
		return graph;
	}
	/**
	* Method returning an exact copy of the graph.
	*
	* @param  {object} options - Upgrade options.
	* @return {Graph}          - The copy.
	*/
	copy(options) {
		options = options || {};
		if (typeof options.type === "string" && options.type !== this.type && options.type !== "mixed") throw new UsageGraphError(`Graph.copy: cannot create an incompatible copy from "${this.type}" type to "${options.type}" because this would mean losing information about the current graph.`);
		if (typeof options.multi === "boolean" && options.multi !== this.multi && options.multi !== true) throw new UsageGraphError("Graph.copy: cannot create an incompatible copy by downgrading a multi graph to a simple one because this would mean losing information about the current graph.");
		if (typeof options.allowSelfLoops === "boolean" && options.allowSelfLoops !== this.allowSelfLoops && options.allowSelfLoops !== true) throw new UsageGraphError("Graph.copy: cannot create an incompatible copy from a graph allowing self loops to one that does not because this would mean losing information about the current graph.");
		const graph = this.emptyCopy(options);
		const iterator = this._edges.values();
		let step, edgeData;
		while (step = iterator.next(), step.done !== true) {
			edgeData = step.value;
			addEdge(graph, "copy", false, edgeData.undirected, edgeData.key, edgeData.source.key, edgeData.target.key, assign({}, edgeData.attributes));
		}
		return graph;
	}
	/**---------------------------------------------------------------------------
	* Known methods
	**---------------------------------------------------------------------------
	*/
	/**
	* Method used by JavaScript to perform JSON serialization.
	*
	* @return {object} - The serialized graph.
	*/
	toJSON() {
		return this.export();
	}
	/**
	* Method returning [object Graph].
	*/
	toString() {
		return "[object Graph]";
	}
	/**
	* Method used internally by node's console to display a custom object.
	*
	* @return {object} - Formatted object representation of the graph.
	*/
	inspect() {
		const nodes = {};
		this._nodes.forEach((data, key) => {
			nodes[key] = data.attributes;
		});
		const edges = {}, multiIndex = {};
		this._edges.forEach((data, key) => {
			const direction = data.undirected ? "--" : "->";
			let label = "";
			let source = data.source.key;
			let target = data.target.key;
			let tmp;
			if (data.undirected && source > target) {
				tmp = source;
				source = target;
				target = tmp;
			}
			const desc = `(${source})${direction}(${target})`;
			if (!key.startsWith("geid_")) label += `[${key}]: `;
			else if (this.multi) {
				if (typeof multiIndex[desc] === "undefined") multiIndex[desc] = 0;
				else multiIndex[desc]++;
				label += `${multiIndex[desc]}. `;
			}
			label += desc;
			edges[label] = data.attributes;
		});
		const dummy = {};
		for (const k in this) if (this.hasOwnProperty(k) && !EMITTER_PROPS.has(k) && typeof this[k] !== "function" && typeof k !== "symbol") dummy[k] = this[k];
		dummy.attributes = this._attributes;
		dummy.nodes = nodes;
		dummy.edges = edges;
		privateProperty(dummy, "constructor", this.constructor);
		return dummy;
	}
};
/**
* Attaching methods to the prototype.
*
* Here, we are attaching a wide variety of methods to the Graph class'
* prototype when those are very numerous and when their creation is
* abstracted.
*/
/**
* Attaching custom inspect method for node >= 10.
*/
if (typeof Symbol !== "undefined") Graph.prototype[Symbol.for("nodejs.util.inspect.custom")] = Graph.prototype.inspect;
/**
* Related to edge addition.
*/
EDGE_ADD_METHODS.forEach((method) => {
	[
		"add",
		"merge",
		"update"
	].forEach((verb) => {
		const name = method.name(verb);
		const fn = verb === "add" ? addEdge : mergeEdge;
		if (method.generateKey) Graph.prototype[name] = function(source, target, attributes) {
			return fn(this, name, true, (method.type || this.type) === "undirected", null, source, target, attributes, verb === "update");
		};
		else Graph.prototype[name] = function(edge, source, target, attributes) {
			return fn(this, name, false, (method.type || this.type) === "undirected", edge, source, target, attributes, verb === "update");
		};
	});
});
/**
* Attributes-related.
*/
attachNodeAttributesMethods(Graph);
attachEdgeAttributesMethods(Graph);
/**
* Edge iteration-related.
*/
attachEdgeIterationMethods(Graph);
/**
* Neighbor iteration-related.
*/
attachNeighborIterationMethods(Graph);
/**
* Graphology Helper Classes
* ==========================
*
* Building some higher-order classes instantiating the graph with
* predefinite options.
*/
/**
* Alternative constructors.
*/
var DirectedGraph = class extends Graph {
	constructor(options) {
		const finalOptions = assign({ type: "directed" }, options);
		if ("multi" in finalOptions && finalOptions.multi !== false) throw new InvalidArgumentsGraphError("DirectedGraph.from: inconsistent indication that the graph should be multi in given options!");
		if (finalOptions.type !== "directed") throw new InvalidArgumentsGraphError("DirectedGraph.from: inconsistent \"" + finalOptions.type + "\" type in given options!");
		super(finalOptions);
	}
};
var UndirectedGraph = class extends Graph {
	constructor(options) {
		const finalOptions = assign({ type: "undirected" }, options);
		if ("multi" in finalOptions && finalOptions.multi !== false) throw new InvalidArgumentsGraphError("UndirectedGraph.from: inconsistent indication that the graph should be multi in given options!");
		if (finalOptions.type !== "undirected") throw new InvalidArgumentsGraphError("UndirectedGraph.from: inconsistent \"" + finalOptions.type + "\" type in given options!");
		super(finalOptions);
	}
};
var MultiGraph = class extends Graph {
	constructor(options) {
		const finalOptions = assign({ multi: true }, options);
		if ("multi" in finalOptions && finalOptions.multi !== true) throw new InvalidArgumentsGraphError("MultiGraph.from: inconsistent indication that the graph should be simple in given options!");
		super(finalOptions);
	}
};
var MultiDirectedGraph = class extends Graph {
	constructor(options) {
		const finalOptions = assign({
			type: "directed",
			multi: true
		}, options);
		if ("multi" in finalOptions && finalOptions.multi !== true) throw new InvalidArgumentsGraphError("MultiDirectedGraph.from: inconsistent indication that the graph should be simple in given options!");
		if (finalOptions.type !== "directed") throw new InvalidArgumentsGraphError("MultiDirectedGraph.from: inconsistent \"" + finalOptions.type + "\" type in given options!");
		super(finalOptions);
	}
};
var MultiUndirectedGraph = class extends Graph {
	constructor(options) {
		const finalOptions = assign({
			type: "undirected",
			multi: true
		}, options);
		if ("multi" in finalOptions && finalOptions.multi !== true) throw new InvalidArgumentsGraphError("MultiUndirectedGraph.from: inconsistent indication that the graph should be simple in given options!");
		if (finalOptions.type !== "undirected") throw new InvalidArgumentsGraphError("MultiUndirectedGraph.from: inconsistent \"" + finalOptions.type + "\" type in given options!");
		super(finalOptions);
	}
};
/**
* Attaching static #.from method to each of the constructors.
*/
function attachStaticFromMethod(Class) {
	/**
	* Builds a graph from serialized data or another graph's data.
	*
	* @param  {Graph|SerializedGraph} data      - Hydratation data.
	* @param  {object}                [options] - Options.
	* @return {Class}
	*/
	Class.from = function(data, options) {
		const instance = new Class(assign({}, data.options, options));
		instance.import(data);
		return instance;
	};
}
attachStaticFromMethod(Graph);
attachStaticFromMethod(DirectedGraph);
attachStaticFromMethod(UndirectedGraph);
attachStaticFromMethod(MultiGraph);
attachStaticFromMethod(MultiDirectedGraph);
attachStaticFromMethod(MultiUndirectedGraph);
Graph.Graph = Graph;
Graph.DirectedGraph = DirectedGraph;
Graph.UndirectedGraph = UndirectedGraph;
Graph.MultiGraph = MultiGraph;
Graph.MultiDirectedGraph = MultiDirectedGraph;
Graph.MultiUndirectedGraph = MultiUndirectedGraph;
Graph.InvalidArgumentsGraphError = InvalidArgumentsGraphError;
Graph.NotFoundGraphError = NotFoundGraphError;
Graph.UsageGraphError = UsageGraphError;
//#endregion
//#region src/engines/wiki/graph-search.ts
const DEFAULT_MAX_NODES = 200;
function graphMultiHopSearch(graph, seeds, opts) {
	const { hop: maxHop, decay, minScore } = opts;
	const maxNodes = opts.maxNodes ?? DEFAULT_MAX_NODES;
	const seedSet = /* @__PURE__ */ new Set();
	const best = /* @__PURE__ */ new Map();
	for (const s of seeds) {
		if (!graph.hasNode(s.id)) continue;
		seedSet.add(s.id);
		const prev = best.get(s.id);
		if (!prev || s.score > prev.score) best.set(s.id, {
			id: s.id,
			score: s.score,
			hop: 0
		});
	}
	if (maxHop > 0) {
		let frontier = [...best.values()];
		let capped = best.size >= maxNodes;
		for (let h = 1; h <= maxHop && frontier.length > 0 && !capped; h++) {
			const nextFrontier = [];
			outer: for (const cur of frontier) {
				const viaLabel = graph.getNodeAttribute(cur.id, "label") ?? cur.id;
				for (const nb of graph.neighbors(cur.id)) {
					if (seedSet.has(nb)) continue;
					const nbScore = cur.score * decay;
					if (nbScore < minScore) continue;
					const existing = best.get(nb);
					if (existing && existing.score >= nbScore) continue;
					const hit = {
						id: nb,
						score: nbScore,
						hop: existing?.hop ?? h,
						via: viaLabel
					};
					best.set(nb, hit);
					if (!existing) nextFrontier.push(hit);
					if (best.size >= maxNodes) {
						capped = true;
						break outer;
					}
				}
			}
			frontier = nextFrontier;
		}
	}
	const out = [];
	for (const hit of best.values()) if (hit.score >= minScore) out.push(hit);
	out.sort((a, b) => b.score - a.score);
	return out;
}
//#endregion
//#region src/engines/wiki/manager.ts
/**
* Wiki Source Manager — 管理文档源的注册、扫描、索引、查询生命周期
*
* 摄取走 ingest-v2/ 引擎。
*
* 索引存储（设计 006）：BM25 全文检索、知识图谱、页元数据不再常驻内存，改存每个
* wiki 私有的 `index.db`（SQLite：wiki_fts + page_meta + graph_edge）。写走独立事务连接
* （重建三表），读走 LRU 连接池；内存与 wiki 总数解耦，根治 MiniSearch 全量常驻的 OOM。
* 图谱小，查询时从 graph_edge 临时构建内存 graphology 实例做多跳 BFS（复用现有算法）。
*/
const log$10 = createLogger$1("wiki-mgr");
function extractFrontmatter(content) {
	const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
	const fm = fmMatch ? fmMatch[1] : "";
	const titleMatch = fm.match(/^title:\s*["']?(.+?)["']?\s*$/m);
	const typeMatch = fm.match(/^type:\s*["']?(.+?)["']?\s*$/m);
	const descMatch = fm.match(/^description:\s*["']?(.+?)["']?\s*$/m);
	const sources = [];
	const sourcesBlockMatch = fm.match(/^sources:\s*\n((?:\s+-\s+.+\n?)*)/m);
	if (sourcesBlockMatch) for (const line of sourcesBlockMatch[1].split("\n")) {
		const itemMatch = line.match(/^\s+-\s+["']?(.+?)["']?\s*$/);
		if (itemMatch) sources.push(itemMatch[1]);
	}
	else {
		const inlineMatch = fm.match(/^sources:\s*\[([^\]]*)\]/m);
		if (inlineMatch) for (const item of inlineMatch[1].split(",")) {
			const trimmed = item.trim().replace(/^["']|["']$/g, "");
			if (trimmed) sources.push(trimmed);
		}
	}
	let title = titleMatch ? titleMatch[1].trim() : "";
	if (!title) {
		const headingMatch = content.match(/^#\s+(.+)$/m);
		title = headingMatch ? headingMatch[1].trim() : "";
	}
	return {
		title,
		type: typeMatch ? typeMatch[1].trim().toLowerCase() : "other",
		sources,
		description: descMatch ? descMatch[1].trim() : ""
	};
}
function extractWikilinks(content) {
	const links = [];
	const regex = /\[\[([^\]|]+?)(?:\|[^\]]+?)?\]\]/g;
	let match;
	while ((match = regex.exec(content)) !== null) links.push(match[1].trim());
	return links;
}
/**
* 节流 onProgress：阶段切换立即发；同阶段仅在 percent 上升且距上次 ≥ minIntervalMs
* （或已到 extracting 末段 percent≥90）时发送，避免多源并发打爆 Panel。
*/
function createThrottledProgressFn(onProgress, minIntervalMs = 500) {
	if (!onProgress) return void 0;
	let lastPhase;
	let lastPercent = -1;
	let lastEmitAt = 0;
	return (p) => {
		const now = Date.now();
		if (!(p.phase !== lastPhase)) {
			if (p.percent <= lastPercent) return;
			if (!(p.phase === "extracting" && p.percent >= 90) && now - lastEmitAt < minIntervalMs) return;
		}
		lastPhase = p.phase;
		lastPercent = p.percent;
		lastEmitAt = now;
		onProgress(p);
	};
}
/** 图谱中不参与建边/展示的页类型（如内部 query 页）。 */
const HIDDEN_TYPES = new Set(["query"]);
/**
* 解析页间 wikilink，产出有向边（source → target）用于写入 graph_edge。
* 只在 visible（非 hidden 类型）页之间建边，过滤自环与无法解析的坏链接，(source,target) 去重。
*/
function resolveEdges(pages) {
	const visible = pages.filter((p) => !HIDDEN_TYPES.has(p.type));
	const out = [];
	if (visible.length === 0) return out;
	const nodeIds = new Set(visible.map((p) => p.id));
	const titleSlugToId = /* @__PURE__ */ new Map();
	for (const p of visible) {
		const ts = slugify(p.title);
		if (ts && !titleSlugToId.has(ts)) titleSlugToId.set(ts, p.id);
	}
	const seen = /* @__PURE__ */ new Set();
	for (const page of visible) for (const targetRaw of page.links) {
		const targetId = resolveTarget(targetRaw, nodeIds, titleSlugToId);
		if (!targetId || targetId === page.id) continue;
		const key = `${page.id}\u0000${targetId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({
			source: page.id,
			target: targetId
		});
	}
	return out;
}
/**
* 从 page_meta + graph_edge 构建内存 PageGraph（读路径）。
* 节点 = 非 hidden 类型的页；边 = graph_edge 有向边，公共 view 无向去重。
*/
function buildPageGraphFromDb(metaById, edgeRows) {
	const graph = new Graph({
		multi: false,
		type: "undirected"
	});
	const outAdj = /* @__PURE__ */ new Map();
	const inAdj = /* @__PURE__ */ new Map();
	const degree = /* @__PURE__ */ new Map();
	const visible = [];
	for (const m of metaById.values()) if (!HIDDEN_TYPES.has(m.type)) visible.push(m);
	for (const m of visible) {
		outAdj.set(m.id, /* @__PURE__ */ new Set());
		inAdj.set(m.id, /* @__PURE__ */ new Set());
		degree.set(m.id, 0);
		graph.addNode(m.id, {
			label: m.title,
			type: m.type,
			path: m.relPath
		});
	}
	const seenEdges = /* @__PURE__ */ new Set();
	const edges = [];
	for (const { source_id: s, target_id: t } of edgeRows) {
		if (!outAdj.has(s) || !inAdj.has(t)) continue;
		outAdj.get(s).add(t);
		inAdj.get(t).add(s);
		const key = [s, t].sort().join(":::");
		if (seenEdges.has(key)) continue;
		seenEdges.add(key);
		edges.push({
			source: s,
			target: t,
			weight: 1
		});
		if (!graph.hasEdge(s, t)) graph.addEdge(s, t, { weight: 1 });
		degree.set(s, (degree.get(s) ?? 0) + 1);
		degree.set(t, (degree.get(t) ?? 0) + 1);
	}
	return {
		view: {
			nodes: visible.map((m) => ({
				id: m.id,
				label: m.title,
				type: m.type,
				path: m.relPath,
				linkCount: degree.get(m.id) ?? 0,
				community: 0
			})),
			edges,
			communities: []
		},
		graph,
		outAdj,
		inAdj,
		degree
	};
}
function resolveTarget(raw, nodeIds, titleSlugToId) {
	if (nodeIds.has(raw)) return raw;
	const target = slugify(raw.replace(/\.md$/i, ""));
	if (!target) return null;
	const rawLower = raw.toLowerCase();
	for (const id of nodeIds) {
		if (id.toLowerCase() === rawLower) return id;
		if (slugify(id.split("/").pop() ?? id) === target) return id;
	}
	const byTitle = titleSlugToId.get(target);
	if (byTitle) return byTitle;
	return null;
}
const STOP_WORDS = new Set([
	"的",
	"是",
	"了",
	"什么",
	"在",
	"有",
	"和",
	"与",
	"对",
	"从",
	"the",
	"is",
	"a",
	"an",
	"what",
	"how",
	"are",
	"was",
	"were",
	"do",
	"does",
	"did",
	"be",
	"been",
	"being",
	"have",
	"has",
	"had",
	"it",
	"its",
	"in",
	"on",
	"at",
	"to",
	"for",
	"of",
	"with",
	"by",
	"this",
	"that",
	"these",
	"those"
]);
const SNIPPET_CONTEXT = 80;
/**
* 预生成页摘要（写入 page_meta.snippet）：优先 frontmatter description，
* 否则取正文（去 frontmatter/标题）前 SNIPPET_CONTEXT 个字符。
* 正文不入库，检索时直接返回该静态摘要（消费者主要是 AI，无需按 query 动态高亮）。
*/
function makeSnippet(page) {
	if (page.description) return page.description;
	return [...page.content.replace(/^---\n[\s\S]*?\n---\n?/, "").replace(/^#+\s+.*$/gm, "").trim()].slice(0, SNIPPET_CONTEXT).join("").replace(/\n/g, " ").trim();
}
/**
* 分词器：中英文混合处理。
* - 英文：按空格/标点切分，保留完整单词，过滤 stop words
* - 中文：bigram + 单字
*
* 导出供 FTS5 预分词复用（006）与 bm25 评测：写入 FTS5 时把 content/title
* 经此函数分词后以空格拼接存入，查询时对 query 用同一分词，保证中文逻辑一致。
*/
function tokenize(text) {
	const rawTokens = text.toLowerCase().split(/[\s,，。！？、；：""''（）()\-_/\\·~～…\[\]【】{}《》<>]+/).filter((t) => t.length > 0);
	const result = [];
	for (const token of rawTokens) {
		const hasCJK = /[\u4e00-\u9fff\u3400-\u4dbf]/.test(token);
		const hasLatin = /[a-z]/.test(token);
		if (hasCJK && hasLatin) {
			const parts = token.split(/(?<=[a-z0-9])(?=[\u4e00-\u9fff])|(?<=[\u4e00-\u9fff])(?=[a-z0-9])/);
			for (const part of parts) if (/[\u4e00-\u9fff]/.test(part) && part.length > 1) {
				const chars = [...part];
				for (let i = 0; i < chars.length - 1; i++) result.push(chars[i] + chars[i + 1]);
				result.push(part);
			} else if (part.length > 0 && !STOP_WORDS.has(part)) result.push(part);
		} else if (hasCJK && token.length > 1) {
			const chars = [...token];
			for (let i = 0; i < chars.length - 1; i++) result.push(chars[i] + chars[i + 1]);
			result.push(token);
		} else if (!STOP_WORDS.has(token) && token.length > 0) result.push(token);
	}
	return result;
}
/**
* FTS5 检索：query → tokenize → 每 token 加 `*` 前缀 → OR 连接 → MATCH。
* bm25() 越负越相关，取负转成"越大越相关"的正分，供图扩展的 decay/minScore 使用。
* title_tok 权重 5.0、content_tok 1.0（对齐原 MiniSearch boost title×5）。
*/
function ftsSearch(db, query, limit) {
	const toks = tokenize(query);
	if (toks.length === 0) return [];
	const expr = toks.map((t) => `"${t.replace(/"/g, "\"\"")}"*`).join(" OR ");
	return db.prepare("SELECT page_id, bm25(wiki_fts, 5.0, 1.0) AS score FROM wiki_fts WHERE wiki_fts MATCH ? ORDER BY score LIMIT ?").all(expr, limit).map((r) => ({
		id: r.page_id,
		score: -r.score
	}));
}
/** 事务内重建三张索引表（wiki_fts + page_meta + graph_edge）。由 withWriteDb 调用。 */
function writeIndex(db, pages) {
	db.prepare("DELETE FROM wiki_fts").run();
	db.prepare("DELETE FROM page_meta").run();
	db.prepare("DELETE FROM graph_edge").run();
	const insFts = db.prepare("INSERT INTO wiki_fts(page_id, title_tok, content_tok) VALUES (?,?,?)");
	const insMeta = db.prepare("INSERT INTO page_meta(page_id, title, type, rel_path, snippet) VALUES (?,?,?,?,?)");
	const insEdge = db.prepare("INSERT OR IGNORE INTO graph_edge(source_id, target_id) VALUES (?,?)");
	for (const p of pages) {
		insFts.run(p.id, tokenize(p.title).join(" "), tokenize(p.content).join(" "));
		insMeta.run(p.id, p.title, p.type, p.relPath, makeSnippet(p));
	}
	for (const e of resolveEdges(pages)) insEdge.run(e.source, e.target);
}
/** 从读连接加载读模型：页元数据表 + 图（graph_edge 构建的内存图）。 */
function loadReadModel(db) {
	const metaRows = db.prepare("SELECT page_id, title, type, rel_path, snippet FROM page_meta ORDER BY page_id").all();
	const metaById = /* @__PURE__ */ new Map();
	for (const r of metaRows) metaById.set(r.page_id, {
		id: r.page_id,
		title: r.title ?? "",
		type: r.type ?? "other",
		relPath: r.rel_path ?? "",
		snippet: r.snippet ?? ""
	});
	return {
		pg: buildPageGraphFromDb(metaById, db.prepare("SELECT source_id, target_id FROM graph_edge").all()),
		metaById
	};
}
const HOP_LIMIT = 5;
const DEFAULT_LIMIT = 20;
const DEFAULT_HOP = 0;
const DEFAULT_DECAY = .5;
const DEFAULT_MIN_SCORE = .1;
const RELATED_CAP = 10;
const EXPANSION_CAP = 200;
/**
* Build the `related` field for one result page (PRD FR-1).
*
* Out-link (this → other), in-link (other → this), or both. Same neighbour
* keeps a single entry. Sort by neighbour degree descending, cap at RELATED_CAP.
*/
function buildRelated(pageId, pg, metaById) {
	const out = pg.outAdj.get(pageId) ?? /* @__PURE__ */ new Set();
	const inn = pg.inAdj.get(pageId) ?? /* @__PURE__ */ new Set();
	const all = new Set([...out, ...inn]);
	const items = [];
	for (const nbId of all) {
		const nbMeta = metaById.get(nbId);
		if (!nbMeta) continue;
		const isOut = out.has(nbId);
		const isIn = inn.has(nbId);
		const direction = isOut && isIn ? "both" : isOut ? "out" : "in";
		items.push({
			title: nbMeta.title,
			path: nbMeta.relPath,
			type: nbMeta.type,
			direction
		});
	}
	items.sort((a, b) => {
		const da = pg.degree.get(idFromPath(a.path)) ?? 0;
		return (pg.degree.get(idFromPath(b.path)) ?? 0) - da;
	});
	return items.slice(0, RELATED_CAP);
}
function idFromPath(relPath) {
	return relPath.replace(/^wiki\//, "").replace(/\.md$/, "");
}
function clamp(n, lo, hi) {
	if (Number.isNaN(n)) return lo;
	return Math.min(Math.max(n, lo), hi);
}
/**
* Build inter-result wikilink edges (PRD FR-2).
*
* Only edges where both endpoints are in `resultIds`. Undirected dedup
* via sorted-pair key. Self-loops were already excluded at graph-build time.
*/
function buildResultLinks(resultIds, pg, metaById) {
	const inResults = new Set(resultIds);
	const seen = /* @__PURE__ */ new Set();
	const links = [];
	for (const id of resultIds) {
		const meta = metaById.get(id);
		if (!meta) continue;
		const out = pg.outAdj.get(id) ?? /* @__PURE__ */ new Set();
		for (const target of out) {
			if (!inResults.has(target)) continue;
			const key = [id, target].sort().join(":::");
			if (seen.has(key)) continue;
			seen.add(key);
			const targetMeta = metaById.get(target);
			links.push({
				source: meta.relPath,
				target: targetMeta ? targetMeta.relPath : target,
				weight: 1
			});
		}
	}
	return links;
}
function initWikiProject(projectPath) {
	for (const dir of [
		"raw/sources",
		"wiki/entities",
		"wiki/concepts",
		"wiki/sources",
		"wiki/comparisons",
		"wiki/synthesis",
		".llm-wiki"
	]) mkdirSync(join(projectPath, dir), { recursive: true });
	const defaultFiles = [
		["wiki/schema.md", `---\ntype: schema\ntitle: Wiki Schema\n---\n\n${DEFAULT_SCHEMA}\n`],
		["wiki/purpose.md", `---\ntype: purpose\ntitle: Wiki Purpose\n---\n\n${DEFAULT_PURPOSE}\n`],
		["wiki/index.md", "---\ntype: index\ntitle: Index\n---\n\n# Index\n\n## Entities\n\n## Concepts\n\n## Sources\n"]
	];
	for (const [rel, content] of defaultFiles) {
		const full = join(projectPath, rel);
		if (!existsSync(full)) writeFileSync(full, content, "utf-8");
	}
}
/**
* 增量抽取（设计 003 §3.6 + wiki-ingest-optimization）：
* 阶段1 并行 LLM 抽取 → 已删源级联清理 → 阶段2 串行 merge 落盘 → overview。
* 不在此更新 source 表 / 不重建索引——那些交由 ingest() 在同一事务内完成（强一致）。
* 全部失败检测不在此 throw，由上层 WikiSourceManager.ingest 写事务后判定。
*
* 导出供编排层单测（进度相位 / skipped / 全失败不 throw）。
*/
async function runIngestIncremental(projectPath, oldStates, llmConfig, onProgress, globalLlmLimit) {
	const { extractSource, commitCandidates, scanExistingPages } = await import("./ingest-v2-Ch8Q5HGR.mjs");
	const report = createThrottledProgressFn(onProgress);
	const sourcesDir = join(projectPath, "raw", "sources");
	if (!existsSync(sourcesDir)) {
		log$10.warn("runIngest: raw/sources 不存在，跳过", { projectPath });
		return {
			results: [],
			processed: [],
			deletedSources: [...oldStates.keys()]
		};
	}
	const disk = findSourceFiles(sourcesDir).map((abs) => {
		const bytes = readFileSync(abs);
		return {
			abs,
			filename: relative(sourcesDir, abs).replace(/\\/g, "/"),
			sha256: sha256Bytes(bytes),
			size: bytes.length
		};
	});
	const { toIngest, skipped, deleted } = classifySources(disk, oldStates);
	const skippedCount = skipped.length;
	const toIngestSet = new Set(toIngest);
	const toIngestDisk = disk.filter((d) => toIngestSet.has(d.filename));
	log$10.info("runIngest 增量分类", {
		projectPath,
		disk: disk.length,
		toIngest: toIngest.length,
		skipped: skipped.length,
		deleted: deleted.length
	});
	const existingPages = scanExistingPages(projectPath);
	const wikiLimit = pLimit(getIngestConcurrency());
	report?.({
		phase: "extracting",
		total: toIngestDisk.length,
		completed: 0,
		failed: 0,
		skipped: skippedCount,
		percent: 0
	});
	let completed = 0;
	let failed = 0;
	const tasks = toIngestDisk.map((d) => wikiLimit(async () => {
		const t0 = Date.now();
		try {
			const candidates = await withSpan("ingest-source", async (span) => {
				span.setAttribute("source.name", d.filename);
				const run = () => extractSource(projectPath, d.abs, llmConfig, existingPages);
				return globalLlmLimit ? globalLlmLimit(run) : run();
			});
			completed++;
			report?.({
				phase: "extracting",
				total: toIngestDisk.length,
				completed,
				failed,
				skipped: skippedCount,
				percent: Math.round((completed + failed) / Math.max(toIngestDisk.length, 1) * 90)
			});
			log$10.info("runIngest 单源抽取完成", {
				source: d.filename,
				candidates: candidates.size,
				ms: Date.now() - t0
			});
			return {
				...d,
				ok: true,
				candidates,
				error: null
			};
		} catch (err) {
			failed++;
			report?.({
				phase: "extracting",
				total: toIngestDisk.length,
				completed,
				failed,
				skipped: skippedCount,
				percent: Math.round((completed + failed) / Math.max(toIngestDisk.length, 1) * 90)
			});
			log$10.error("runIngest 单源抽取失败", {
				source: d.filename,
				ms: Date.now() - t0,
				error: String(err)
			});
			return {
				...d,
				ok: false,
				candidates: /* @__PURE__ */ new Map(),
				error: String(err)
			};
		}
	}));
	const extractResults = await Promise.all(tasks);
	if (deleted.length > 0) try {
		const { deleteSourceFiles } = await import("./cascade-kVB34nKl.mjs");
		await deleteSourceFiles(projectPath, deleted.map((fn) => join(sourcesDir, fn)), { logReason: "wiki/ingest/removed-source" });
	} catch (err) {
		log$10.warn("已删源级联清理失败", { error: String(err) });
	}
	report?.({
		phase: "merging",
		total: toIngestDisk.length,
		completed,
		failed,
		skipped: skippedCount,
		percent: 90
	});
	const successResults = extractResults.filter((r) => r.ok);
	const allCandidates = successResults.map((r) => ({
		sourceFilename: r.filename,
		candidates: r.candidates
	}));
	let llm;
	if (allCandidates.length > 0) try {
		const { createLlmClient } = await import("./llm-iPdBoifi.mjs").then((n) => n.n);
		llm = createLlmClient(llmConfig);
	} catch (err) {
		log$10.error("创建 LLM client 失败（阶段2 merge/overview 将降级，source 状态仍会落库）", { error: String(err) });
	}
	const { written, mergeErrors } = await commitCandidates(projectPath, allCandidates, llm, {
		globalLlmLimit,
		skipLog: allCandidates.length === 0
	});
	if (mergeErrors.length > 0) log$10.warn("阶段2 合并部分页失败", {
		count: mergeErrors.length,
		errors: mergeErrors
	});
	const processed = extractResults.map((r) => {
		if (!r.ok) return {
			filename: r.filename,
			sha256: r.sha256,
			size: r.size,
			ok: false,
			error: r.error
		};
		const sourcePages = [...r.candidates.keys()];
		const allMergeFailed = sourcePages.length > 0 && sourcePages.every((p) => mergeErrors.some((e) => e.source === r.filename && e.relPath === p)) && !sourcePages.some((p) => written.includes(p));
		return {
			filename: r.filename,
			sha256: r.sha256,
			size: r.size,
			ok: !allMergeFailed,
			error: allMergeFailed ? "all candidates merge failed" : null
		};
	});
	report?.({
		phase: "indexing",
		total: toIngestDisk.length,
		completed,
		failed,
		skipped: skippedCount,
		percent: 98
	});
	if (successResults.length > 0) if (!llm) log$10.warn("overview 跳过：LLM client 不可用（不影响摄取）");
	else try {
		const { generateOverview } = await import("./overview-EEsmLBNi.mjs");
		const runOverview = () => generateOverview(projectPath, llm);
		await (globalLlmLimit ? globalLlmLimit(runOverview) : runOverview());
	} catch (err) {
		log$10.warn("overview 生成失败（不影响摄取）", { error: String(err) });
	}
	const results = extractResults.map((r) => {
		if (!r.ok) return {
			source: r.filename,
			filesWritten: [],
			error: r.error
		};
		const filesWritten = [...r.candidates.keys()].filter((p) => written.includes(p));
		return {
			source: r.filename,
			filesWritten,
			error: null
		};
	});
	const okCount = processed.filter((p) => p.ok).length;
	log$10.info("runIngest 全部完成", {
		total: results.length,
		ok: okCount,
		failed: results.length - okCount,
		written: written.length
	});
	return {
		results,
		processed,
		deletedSources: deleted
	};
}
/**
* 扫描 raw/sources 下所有**可抽取**的源文件。
*
* 只收 `isExtractable()` 为真的格式（`converter !== "none"`）——
* 图片等不可抽取的格式会被排除，避免 ingest 阶段对它们强行调用解析器而报错。
*
* 扩展名集合取自格式注册表（单一真源），新增格式时只改注册表，
* 扫描侧自动跟随，无需再动本函数。
*/
function findSourceFiles(dir) {
	const exts = extractableExtensions().map((e) => `.${e}`);
	const files = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) files.push(...findSourceFiles(full));
		else if (exts.some((e) => entry.endsWith(e))) files.push(full);
	}
	return files;
}
function createWikiSourceManager(dataDir) {
	const sources = /* @__PURE__ */ new Map();
	const stateFile = join(dataDir, "wiki-sources.json");
	mkdirSync(dataDir, { recursive: true });
	function persist() {
		writeFileSync(stateFile, JSON.stringify(Object.fromEntries(sources.entries()), null, 2), "utf-8");
	}
	function loadState() {
		if (!existsSync(stateFile)) return;
		try {
			const raw = JSON.parse(readFileSync(stateFile, "utf-8"));
			for (const [name, state] of Object.entries(raw)) {
				if (state.status === "scanning") {
					state.status = "error";
					state.error = "Restart";
				}
				sources.set(name, state);
			}
		} catch {}
	}
	function scanWikiDir(projectPath) {
		const wikiDir = join(projectPath, "wiki");
		if (!existsSync(wikiDir)) throw new Error(`wiki/ not found: ${wikiDir}`);
		const pages = [];
		scanRecursive(wikiDir, wikiDir, pages);
		return pages;
	}
	function scanRecursive(baseDir, dir, pages) {
		for (const entry of readdirSync(dir)) {
			const full = join(dir, entry);
			if (statSync(full).isDirectory()) {
				if (entry !== "media") scanRecursive(baseDir, full, pages);
			} else if (entry.endsWith(".md")) try {
				const content = readFileSync(full, "utf-8");
				const rel = full.slice(baseDir.length + 1);
				const id = rel.replace(/\.md$/, "").replace(/\\/g, "/");
				const fm = extractFrontmatter(content);
				pages.push({
					id,
					title: fm.title || basename(entry, ".md").replace(/-/g, " "),
					type: fm.type,
					path: full,
					relPath: `wiki/${rel}`,
					content,
					sources: fm.sources,
					links: extractWikilinks(content),
					description: fm.description
				});
			} catch {}
		}
	}
	/** 重建 wiki 的 index.db 索引（幂等建库 → 事务重建三表 → 驱逐读连接防 stale）。 */
	function rebuildIndex(name, pages) {
		const state = sources.get(name);
		if (!state) throw new Error(`rebuildIndex: unknown wiki ${name}`);
		initIndexDb(state.path);
		withWriteDb(state.path, (db) => writeIndex(db, pages));
		evictWikiDb(name);
	}
	function searchInternal(name, query, limit, options) {
		const state = sources.get(name);
		if (!state) return {
			results: [],
			links: [],
			count: 0
		};
		let db;
		try {
			db = getReadDb(name, state.path);
		} catch {
			return {
				results: [],
				links: [],
				count: 0
			};
		}
		const hop = clamp(options.hop ?? DEFAULT_HOP, 0, HOP_LIMIT);
		const decay = clamp(options.decay ?? DEFAULT_DECAY, 0, 1);
		const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
		const finalLimit = limit > 0 ? limit : DEFAULT_LIMIT;
		const seedPoolSize = Math.max(finalLimit, hop > 0 ? finalLimit * 2 : finalLimit);
		const rawSeeds = ftsSearch(db, query, seedPoolSize);
		if (rawSeeds.length === 0) return {
			results: [],
			links: [],
			count: 0
		};
		const { pg, metaById } = loadReadModel(db);
		let hits;
		if (hop === 0) hits = rawSeeds.slice(0, finalLimit).map((s) => ({
			id: s.id,
			score: s.score,
			hop: 0
		}));
		else {
			hits = graphMultiHopSearch(pg.graph, rawSeeds, {
				hop,
				decay,
				minScore,
				maxNodes: EXPANSION_CAP
			});
			hits = hits.slice(0, finalLimit);
		}
		const results = [];
		const resultIds = [];
		for (const hit of hits) {
			const meta = metaById.get(hit.id);
			if (!meta) continue;
			const result = {
				path: meta.relPath,
				title: meta.title,
				snippet: meta.snippet,
				score: hit.score,
				type: meta.type,
				hop: hit.hop,
				related: buildRelated(meta.id, pg, metaById)
			};
			if (hit.hop > 0 && hit.via) result.via = hit.via;
			results.push(result);
			resultIds.push(meta.id);
		}
		return {
			results,
			links: buildResultLinks(resultIds, pg, metaById),
			count: results.length
		};
	}
	loadState();
	log$10.info("Restoring wiki indexes", { count: sources.size });
	let restored = 0;
	let failed = 0;
	for (const [name, state] of sources.entries()) {
		if (state.status !== "ready") {
			log$10.debug("Skip non-ready wiki source", {
				name,
				status: state.status
			});
			continue;
		}
		const wikiDir = join(state.path, "wiki");
		if (!existsSync(wikiDir)) {
			log$10.warn("Wiki dir missing on disk; mark error and skip restore", {
				name,
				path: state.path
			});
			state.status = "error";
			state.error = `wiki dir not found: ${wikiDir}`;
			failed++;
			continue;
		}
		try {
			const pages = scanWikiDir(state.path);
			rebuildIndex(name, pages);
			restored++;
			log$10.info("Restored wiki index", {
				name,
				pageCount: pages.length
			});
		} catch (err) {
			failed++;
			log$10.error("Failed to restore wiki index", {
				name,
				error: err instanceof Error ? err.message : String(err)
			});
			state.status = "error";
			state.error = err instanceof Error ? err.message : String(err);
		}
	}
	log$10.info("Wiki restore complete", {
		restored,
		failed,
		total: sources.size
	});
	function register(config) {
		const existing = sources.get(config.name);
		if (existing) return existing;
		const state = {
			name: config.name,
			path: config.path,
			status: "scanning"
		};
		sources.set(config.name, state);
		try {
			const pages = scanWikiDir(config.path);
			rebuildIndex(config.name, pages);
			state.status = "ready";
			state.pageCount = pages.length;
			state.lastSyncAt = (/* @__PURE__ */ new Date()).toISOString();
		} catch (err) {
			state.status = "error";
			state.error = String(err);
		}
		persist();
		return state;
	}
	function sync(name) {
		const state = sources.get(name);
		if (!state) throw new Error(`Not found: ${name}`);
		state.status = "scanning";
		const t0 = Date.now();
		try {
			const pages = scanWikiDir(state.path);
			rebuildIndex(name, pages);
			state.status = "ready";
			state.pageCount = pages.length;
			state.lastSyncAt = (/* @__PURE__ */ new Date()).toISOString();
			state.error = void 0;
			log$10.info("sync 完成（索引已重建）", {
				name,
				pageCount: pages.length,
				ms: Date.now() - t0
			});
		} catch (err) {
			state.status = "error";
			state.error = String(err);
			log$10.error("sync 失败", {
				name,
				path: state.path,
				error: String(err)
			});
		}
		persist();
		return state;
	}
	function init(config) {
		initWikiProject(config.path);
		return register(config);
	}
	async function ingest(name, llmConfig, opts) {
		const state = sources.get(name);
		if (!state) throw new Error(`Not found: ${name}`);
		const projectPath = state.path;
		initIndexDb(projectPath);
		let oldStates = /* @__PURE__ */ new Map();
		try {
			oldStates = readSourceStates(getReadDb(name, projectPath));
		} catch {}
		const outcome = await withSpan("wiki-ingest", async (span) => {
			span.setAttribute("wiki.name", name);
			return runIngestIncremental(projectPath, oldStates, llmConfig, opts?.onProgress, opts?.globalLlmLimit);
		});
		state.status = "scanning";
		const t0 = Date.now();
		try {
			const pages = scanWikiDir(projectPath);
			withWriteDb(projectPath, (db) => {
				writeIndex(db, pages);
				for (const p of outcome.processed) recordSourceIngestResult(db, p);
				if (outcome.deletedSources.length > 0) deleteSources(db, outcome.deletedSources);
			});
			evictWikiDb(name);
			const attempted = outcome.processed.length;
			const failed = outcome.processed.filter((p) => !p.ok);
			if (attempted > 0 && failed.length === attempted) {
				const first = failed[0];
				throw new Error(`all source documents failed to ingest${first ? `; first failure: ${first.filename}: ${first.error ?? "unknown"}` : ""}`);
			}
			state.status = "ready";
			state.pageCount = pages.length;
			state.lastSyncAt = (/* @__PURE__ */ new Date()).toISOString();
			state.error = void 0;
			log$10.info("ingest 完成（增量抽取 + 索引/源状态同事务重建）", {
				name,
				pageCount: pages.length,
				extracted: outcome.processed.length,
				failed: failed.length,
				ms: Date.now() - t0
			});
		} catch (err) {
			state.status = "error";
			state.error = String(err);
			log$10.error("ingest 失败", {
				name,
				path: projectPath,
				error: String(err)
			});
			persist();
			throw err;
		}
		persist();
		return outcome.results;
	}
	return {
		register,
		sync,
		init,
		ingest,
		get: (name) => sources.get(name),
		list: () => [...sources.values()],
		remove: (name) => {
			const state = sources.get(name);
			sources.delete(name);
			evictWikiDb(name);
			if (state) {}
			persist();
		},
		search: (name, query, limit, options) => searchInternal(name, query, limit ?? DEFAULT_LIMIT, options ?? {}),
		graph: (name) => {
			const state = sources.get(name);
			if (!state) return {
				nodes: [],
				edges: [],
				communities: []
			};
			try {
				return loadReadModel(getReadDb(name, state.path)).pg.view;
			} catch {
				return {
					nodes: [],
					edges: [],
					communities: []
				};
			}
		},
		readPage: (name, relPath) => {
			const state = sources.get(name);
			if (!state) return null;
			if (relPath.startsWith("raw/")) {
				const fullPath = join(state.path, relPath);
				if (!fullPath.startsWith(join(state.path, "raw"))) return null;
				try {
					return readFileSync(fullPath, "utf-8");
				} catch {}
				if (!relPath.endsWith(".md")) try {
					return readFileSync(fullPath + ".md", "utf-8");
				} catch {}
				return null;
			}
			const cleanPath = relPath.replace(/^wiki\//, "");
			const base = join(state.path, "wiki");
			let fullPath = join(base, cleanPath);
			if (!fullPath.startsWith(base)) return null;
			try {
				return readFileSync(fullPath, "utf-8");
			} catch {}
			if (!cleanPath.endsWith(".md")) try {
				return readFileSync(fullPath + ".md", "utf-8");
			} catch {}
			return null;
		},
		getPages: (name) => {
			const state = sources.get(name);
			if (!state) return [];
			try {
				return scanWikiDir(state.path);
			} catch {
				return [];
			}
		}
	};
}
//#endregion
//#region src/engines/code/bridge.ts
/**
* CodeGraph Bridge — 封装 @colbymchenry/codegraph 的核心 API。
*
* 将 CodeGraph 实例 + ToolHandler 包装为简洁的调用接口，
* 上层 API 只需调 bridge 方法即可，不直接依赖 codegraph 内部结构。
*/
const log$9 = createLogger$1("bridge");
let _codegraphModule = null;
let _toolsModule = null;
/**
* 解析 ToolHandler 所在的 mcp/tools 模块路径。
*
* npm 主包的入口是 npm-sdk.js，它在运行时 require 平台包
* （如 @colbymchenry/codegraph-linux-x64）的 lib/dist/index.js。
* mcp/tools.js 在平台包的 lib/dist/mcp/ 下。必须从 npm 主包的路径解析：
* pnpm 的 strict 隔离不会把主包的 optional dependency 暴露给 KS 根目录。
*/
function resolveToolsPath() {
	const appRequire = createRequire(import.meta.url);
	const platform = `${process.platform}-${process.arch}`;
	const toolsSpecifier = `@colbymchenry/codegraph-${platform}/lib/dist/mcp/tools.js`;
	try {
		return createRequire(appRequire.resolve("@colbymchenry/codegraph")).resolve(toolsSpecifier);
	} catch {
		throw new Error(`codegraph: platform package @colbymchenry/codegraph-${platform} not installed or missing mcp/tools.js. Run: pnpm add @colbymchenry/codegraph`);
	}
}
async function loadModules() {
	if (_codegraphModule) return extractExports();
	const toolsPath = resolveToolsPath();
	log$9.info("Loading codegraph from npm package");
	_codegraphModule = await import("@colbymchenry/codegraph");
	_toolsModule = await import(pathToFileURL(toolsPath).href);
	log$9.info("Loaded codegraph from npm package", {
		indexKeys: Object.keys(_codegraphModule),
		toolsKeys: Object.keys(_toolsModule)
	});
	return extractExports();
}
/**
* CJS 包在 ESM 下 `import()` 会被包成 `{ default: module.exports }`；
* CJS 模式（tsx）下 `import()` 被转成 `require()`，返回的是展开对象。
* 这里统一展开，两种模式都能正确取到导出。
*/
function unwrapCjs(mod) {
	const m = mod;
	return m && typeof m === "object" && m.default && typeof m.default === "object" ? m.default : mod;
}
function extractExports() {
	const cg = unwrapCjs(_codegraphModule);
	const tools = unwrapCjs(_toolsModule);
	return {
		CodeGraph: cg.CodeGraph,
		ToolHandler: tools.ToolHandler,
		isInitialized: cg.isInitialized,
		getCodeGraphDir: cg.getCodeGraphDir
	};
}
/**
* 打开一个已存在的 codegraph 索引。
*/
async function openIndex(projectPath) {
	log$9.info("openIndex", { projectPath });
	const { CodeGraph, ToolHandler } = await loadModules();
	const cg = await CodeGraph.open(projectPath);
	const stats = cg.getStats();
	log$9.info("openIndex complete", {
		projectPath,
		stats
	});
	const handler = new ToolHandler(cg);
	if (typeof handler.setDefaultProjectHint === "function") handler.setDefaultProjectHint(projectPath);
	return {
		cg,
		handler,
		projectRoot: projectPath
	};
}
/**
* 对一个项目目录进行全量索引。
*/
async function indexProject(projectPath) {
	log$9.info("indexProject start", { projectPath });
	const { CodeGraph, ToolHandler, isInitialized } = await loadModules();
	const initialized = isInitialized(projectPath);
	log$9.debug("isInitialized check", {
		projectPath,
		initialized
	});
	let cg;
	if (initialized) {
		log$9.info("Re-indexing existing project");
		cg = await CodeGraph.open(projectPath);
		await cg.indexAll();
	} else {
		log$9.info("First-time init + index");
		cg = await CodeGraph.init(projectPath, { index: true });
	}
	const stats = cg.getStats();
	log$9.info("indexProject complete", {
		projectPath,
		stats
	});
	const handler = new ToolHandler(cg);
	if (typeof handler.setDefaultProjectHint === "function") handler.setDefaultProjectHint(projectPath);
	log$9.debug("ToolHandler created", { availableTools: Object.keys(handler.tools || handler._tools || {}) });
	return {
		cg,
		handler,
		projectRoot: projectPath
	};
}
/**
* 增量同步（只处理变化的文件）。
*/
async function syncIndex(instance) {
	log$9.info("syncIndex start", { projectRoot: instance.projectRoot });
	const changed = (await instance.cg.sync())?.filesChanged ?? 0;
	log$9.info("syncIndex complete", { changed });
	return { changed };
}
/**
* 执行 codegraph MCP 工具（复用 ToolHandler 的格式化输出）。
*/
async function executeTool(instance, toolName, params) {
	log$9.info("executeTool", {
		toolName,
		params,
		projectRoot: instance.projectRoot
	});
	log$9.debug("handler state", {
		handlerType: typeof instance.handler,
		handlerKeys: Object.keys(instance.handler),
		hasExecute: typeof instance.handler.execute === "function"
	});
	const result = await instance.handler.execute(toolName, params);
	log$9.debug("executeTool raw result", {
		toolName,
		resultKeys: Object.keys(result || {}),
		contentLength: result?.content?.length,
		content0: result?.content?.[0],
		isError: result?.isError
	});
	const text = result.content?.[0]?.text ?? "";
	const isError = result.isError ?? false;
	log$9.info("executeTool response", {
		toolName,
		isError,
		textLength: text.length,
		textPreview: text.slice(0, 200)
	});
	return {
		text,
		isError
	};
}
/**
* 获取索引统计信息。
*/
function getStats(instance) {
	const stats = instance.cg.getStats();
	log$9.debug("getStats", { stats });
	return stats;
}
/**
* 关闭索引（释放 SQLite 连接）。
*/
function closeIndex(instance) {
	log$9.info("closeIndex", { projectRoot: instance.projectRoot });
	try {
		instance.cg.close?.();
	} catch {}
}
//#endregion
//#region src/source-fetcher/ssh-options.ts
/** SSH 类 URL 的前缀判定（scp 写法 `git@host:path` 与标准 `ssh://`）。 */
function isSshUrl(url) {
	const v = (url ?? "").trim();
	return v.startsWith("git@") || v.startsWith("ssh://");
}
/**
* 构造 `GIT_SSH_COMMAND`。
*
* 各选项的必要性：
*   - `-i <key>`                          指定私钥（核心需求）
*   - `IdentitiesOnly=yes`                只用这一把 key，不试 ssh-agent / ~/.ssh 默认 key
*   - `StrictHostKeyChecking=accept-new`  首次连接自动接受 host key（无 TTY 下否则直接挂）；
*                                         但 host key 变更时仍拒绝（比 `no` 安全）
*   - `UserKnownHostsFile=<path>`         独立 known_hosts，不污染 ~/.ssh
*   - `BatchMode=yes`                     禁止一切交互提示（密码/passphrase 询问）
*
* 参数以数组形态存在，最终由 simple-git 以 spawn + argv 传给 git，不经 shell。
*/
function buildSshCommand(opts, sshBinary = "ssh") {
	return [
		sshBinary,
		"-i",
		opts.keyPath,
		"-o",
		"IdentitiesOnly=yes",
		"-o",
		"StrictHostKeyChecking=accept-new",
		"-o",
		`UserKnownHostsFile=${opts.knownHostsPath}`,
		"-o",
		"BatchMode=yes"
	].join(" ");
}
/**
* 从 SSH 类 URL 解析 host（用于 SSRF 黑名单）。
*
* 支持两种写法：
*   - `git@host:ns/repo.git`          → host
*   - `ssh://git@host:2222/ns/repo.git` → host（端口不参与黑名单判定）
* 解析不出 → ""（调用方按非法 URL 处理）。
*/
function parseSshHost(url) {
	const v = (url ?? "").trim();
	if (v.startsWith("ssh://")) {
		const authority = v.slice(6).split("/")[0] ?? "";
		const atIdx = authority.lastIndexOf("@");
		const hostPort = atIdx >= 0 ? authority.slice(atIdx + 1) : authority;
		if (hostPort.startsWith("[")) {
			const close = hostPort.indexOf("]");
			return close > 0 ? hostPort.slice(1, close) : "";
		}
		const colonIdx = hostPort.lastIndexOf(":");
		return colonIdx > 0 ? hostPort.slice(0, colonIdx) : hostPort;
	}
	if (v.startsWith("git@")) {
		const rest = v.slice(4);
		const colonIdx = rest.indexOf(":");
		if (colonIdx > 0) return rest.slice(0, colonIdx);
		return rest.split("/")[0] ?? "";
	}
	return "";
}
//#endregion
//#region src/source-fetcher/git-fetcher.ts
/**
* GitSourceFetcher — 基于 simple-git 的源码拉取实现。
*
* simple-git 内部用 child_process.spawn + args 数组，不走 shell，从原理上消除 shell 注入。
*
* 安全防护（002 §4-5）：
*   - R1 git hooks：clone/fetch 本就不拉取远端 .git/hooks（hooks 为本地态），故不额外
*     配置 core.hooksPath（加固版 git 会拒绝该配置，需 allowUnsafeHooksPath）。
*   - R2 SSRF：HTTPS 与 SSH 均做内网/环回地址黑名单（对齐项目 security_rules）。
*   - Bug 修复（方案 A）：增量 sync 的 git clean 排除 .codegraph/，避免删掉 codegraph 索引库。
*
* SSH 支持（2026-10-10）：协议白名单从 https-only 放开到 https + ssh(`git@` / `ssh://`)；
* 私钥经 `GIT_SSH_COMMAND` 注入，仅活在子进程 env 里，不落盘、不进日志。
*/
/**
* 放行 `GIT_SSH_COMMAND`（simple-git ≥3.36 的 CVE 防护要求显式声明）。
*
* 见 `gitFor()` 注释：命令串全部由受控字段拼装，无不可信输入，故可安全开启。
* 单独抽成常量是为了让「这里开了 unsafe 开关」在代码里只有一处、易于审计。
*/
const UNSAFE_SSH_COMMAND = { allowUnsafeSshCommand: true };
/**
* 识别 git 认证 / 权限类错误（simple-git 无 TTY，git 交互式询问 Username/Password
* 会变成 `could not read Username for '...': No such device or address`）。
*
* 这类错误对用户极具误导性：本质是仓库需要认证（401/403），却被 git 表述成
* 「无法读取用户名」。用这里集中识别，再在 worker 层按是否带凭据转成人类可读提示。
*/
function isGitAuthError(raw) {
	const msg = raw.toLowerCase();
	return msg.includes("could not read username") || msg.includes("could not read password") || msg.includes("authentication failed") || msg.includes("permission denied") || msg.includes("returned error: 401") || msg.includes("returned error: 403") || msg.includes("could not read from remote repository") || msg.includes("unable to access") || msg.includes("remote: you are not allowed") || msg.includes("permission denied (publickey)") || msg.includes("host key verification failed") || msg.includes("no more authentication methods available");
}
/**
* 从 git 原文里挑出**真正的失败原因**。
*
* 不能只取第一行：git 输出以 `Cloning into '<path>'...` 开头，
* 那是进度信息不是错误。只取首行会让所有失败都显示成"Cloning into ..."，
* 真实原因被吞掉（曾导致分支不存在被误报成 SSH 认证失败）。
*
* 取法：优先最后一条 `fatal:` / `error:` 行；没有就退回最后一条非空行。
*/
function pickGitErrorLine(raw) {
	const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
	const fatal = lines.filter((l) => /^(fatal|error)/i.test(l));
	return (fatal.length > 0 ? fatal[fatal.length - 1] : lines[lines.length - 1]) ?? raw.trim();
}
/** 把 git 认证错误转成面向用户的提示。needsCredential = clone 时是否已注入凭据。 */
function explainGitAuthError(raw, needsCredential) {
	const brief = pickGitErrorLine(raw);
	if (isSshAuthError(raw)) return `SSH 认证失败，无法拉取仓库（git: ${brief}）。请确认已在代码平台添加本服务的 SSH 公钥（可在注册弹窗重新获取），且该公钥有该仓库的读权限。`;
	if (needsCredential) return `访问令牌无效或已过期，无法拉取仓库（git: ${brief}）。请在仓库详情里重新填写访问令牌。`;
	return `该仓库需要身份认证，无法以「公开」方式克隆（git: ${brief}）。请删除后重新注册，来源选择对应的代码平台并填写访问令牌。`;
}
/**
* 是否为「远端没有该分支」。
*
* git 的原文（`Could not find remote branch main to clone` /
* `Remote branch main not found in upstream origin`）不含任何可行动信息，
* 用户看到只会以为仓库坏了，实际改个分支名就好。
*/
function isRemoteBranchMissingError(raw) {
	const msg = raw.toLowerCase();
	const matched = [
		"could not find remote branch",
		"remote branch",
		"couldn't find remote ref",
		"could not find remote ref"
	].filter((p) => msg.includes(p));
	if (matched.length === 0) return false;
	if (matched.length === 1 && matched[0] === "remote branch") return msg.includes("not found");
	return true;
}
/** 是否为 SSH 认证类错误（区别于 HTTPS 的令牌失效）。 */
function isSshAuthError(raw) {
	const msg = raw.toLowerCase();
	return msg.includes("permission denied (publickey)") || msg.includes("host key verification failed") || msg.includes("no more authentication methods available");
}
/**
* 内网 / 环回 / link-local 地址黑名单（标准网段）：
*   - 10. / 172.16-31. / 192.168.  → RFC1918 私有网段
*   - 169.254.                     → link-local（含云元数据 169.254.169.254）
*   - 127. / 0. / localhost / ::1  → 环回
*   - fe80:                        → IPv6 link-local
*
* 该黑名单可通过环境变量 KNOWLEDGE_SSRF_CHECK=off 关闭（见 GitSourceFetcher 构造）。
*/
const PRIVATE_ADDR_RE = /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|169\.254\.|127\.|0\.|localhost$|::1$|fe80:)/i;
/**
* 读取 SSRF 私网黑名单开关。默认开启；
* 当 KNOWLEDGE_SSRF_CHECK 为 off/false/0/no（大小写不敏感）时关闭。
*/
function ssrfCheckEnabledFromEnv() {
	const raw = process.env.KNOWLEDGE_SSRF_CHECK;
	if (raw == null || raw.trim() === "") return true;
	const v = raw.trim().toLowerCase();
	return !(v === "off" || v === "false" || v === "0" || v === "no");
}
var GitSourceFetcher = class {
	supportedType = "git";
	/** SSRF 私网黑名单校验开关（协议白名单始终生效，不受此开关影响）。 */
	ssrfCheck;
	constructor(opts) {
		this.ssrfCheck = opts?.ssrfCheck ?? ssrfCheckEnabledFromEnv();
	}
	validate(sourceUrl) {
		if (!this.isAllowedProtocol(sourceUrl)) throw new Error("repo_url must use https:// , git@host:path or ssh:// scheme");
		const host = this.extractHost(sourceUrl);
		if (!host) throw new Error(`invalid repo_url: cannot parse host from ${sourceUrl}`);
		if (this.ssrfCheck && this.isPrivateAddress(host)) throw new Error(`repo_url must not point to private/loopback address: ${host}`);
	}
	async fetch(sourceUrl, branch, localPath, opts) {
		this.validate(sourceUrl);
		try {
			await this.gitFor(sourceUrl, void 0, opts).clone(sourceUrl, localPath, {
				"--depth": 1,
				"--branch": branch
			});
		} catch (err) {
			throw await this.explainBranchError(err, sourceUrl, branch, opts);
		}
		return {
			localPath,
			version: await this.headCommit(localPath),
			sourceType: "git"
		};
	}
	/**
	* clone 失败且疑似「分支不存在」时，列出远端真实分支再抛。
	*
	* 只在命中的情况下额外发一次 `git ls-remote --heads`（仅 SSH/HTTPS 读操作，
	* 无副作用）；其它错误原样抛出，不改变既有行为。
	*/
	async explainBranchError(err, sourceUrl, branch, opts) {
		const raw = err instanceof Error ? err.message : String(err);
		if (!isRemoteBranchMissingError(raw)) return err;
		let available = [];
		try {
			available = (await this.gitFor(sourceUrl, void 0, opts).listRemote(["--heads", sourceUrl]) ?? "").split("\n").map((line) => line.trim()).filter(Boolean).map((line) => line.replace(/^[0-9a-f]+\s+refs\/heads\//, "")).filter(Boolean);
		} catch {}
		const brief = pickGitErrorLine(raw);
		const hint = available.length > 0 ? `该仓库不存在分支「${branch}」（git: ${brief}）。远端可用分支：${available.slice(0, 20).join("、")}${available.length > 20 ? " 等" : ""}。请改用其中任一分支重新注册。` : `该仓库不存在分支「${branch}」（git: ${brief}）。请确认分支名后重新注册。`;
		return new Error(hint);
	}
	async sync(sourceUrl, branch, localPath, opts) {
		this.validate(sourceUrl);
		const git = this.gitFor(sourceUrl, localPath, opts);
		await git.fetch("origin", branch, { "--depth": 1 });
		await git.reset(ResetMode.HARD, [`origin/${branch}`]);
		await git.clean(CleanOptions.FORCE + CleanOptions.RECURSIVE, ["-e", ".codegraph"]);
		return {
			localPath,
			version: await this.headCommit(localPath),
			sourceType: "git"
		};
	}
	/**
	* 构造 simple-git 实例，必要时带上 `GIT_SSH_COMMAND`。
	*
	* 只有 SSH 类 URL 才注入；HTTPS 下实例与改造前完全一致（不引入任何副作用）。
	*
	* ⚠ `unsafe.allowUnsafeSshCommand` 是**必须**的，不是可选项：
	*   simple-git ≥3.36 为修 CVE（`-c core.sshCommand` / env 注入可执行任意命令）
	*   内置了 block-unsafe-operations 插件，凡是子进程 env 里出现 `GIT_SSH_COMMAND`
	*   就一律拦截并抛：
	*     Use of "GIT_SSH_COMMAND" is not permitted without enabling allowUnsafeSshCommand
	*   该插件按 `config.unsafe[category] === true` 放行，故这里显式声明。
	*
	* 为什么这里是安全的（即为什么可以放心开这个开关）：
	*   - 命令串由 `buildSshCommand()` 用**受控字段**拼装 —— 私钥路径与 known_hosts
	*     路径都来自本服务 `ssh-key/` 模块按 username 白名单生成的绝对路径，
	*     不含任何用户输入的 URL / 分支名 / repo 名。
	*   - 开关只在「SSH URL + 有 ssh opts」分支下开，HTTPS 请求永不触碰。
	*   （真正需要防的是"把不可信输入拼进 ssh 命令"，那由 ssh-options.ts 保证。）
	*
	* @param localPath 仓库工作目录。clone 时目标目录尚不存在，传 undefined；
	*                  sync / 读版本时传实际目录作 baseDir。
	*/
	gitFor(sourceUrl, localPath, opts) {
		if (!isSshUrl(sourceUrl) || !opts?.ssh) return localPath ? esm_default(localPath) : esm_default();
		return (localPath ? esm_default(localPath, { unsafe: UNSAFE_SSH_COMMAND }) : esm_default({ unsafe: UNSAFE_SSH_COMMAND })).env({ GIT_SSH_COMMAND: buildSshCommand(opts.ssh) });
	}
	/** 协议白名单：https / ssh（scp 写法与 ssh:// 标准写法）。 */
	isAllowedProtocol(url) {
		const v = (url ?? "").trim();
		return v.startsWith("https://") || isSshUrl(v);
	}
	async headCommit(localPath) {
		try {
			return (await esm_default(localPath).revparse(["HEAD"])).trim().slice(0, 12);
		} catch {
			return null;
		}
	}
	/** HTTPS 用 URL 解析；SSH 用专用解析器（new URL 处理不了 `git@host:path`）。 */
	extractHost(url) {
		if (isSshUrl(url)) return parseSshHost(url);
		try {
			return new URL(url).hostname;
		} catch {
			return "";
		}
	}
	isPrivateAddress(host) {
		return PRIVATE_ADDR_RE.test(host);
	}
};
//#endregion
//#region src/source-fetcher/registry.ts
var SourceFetcherRegistry = class {
	fetchers = /* @__PURE__ */ new Map();
	constructor() {
		this.register(new GitSourceFetcher());
	}
	register(fetcher) {
		this.fetchers.set(fetcher.supportedType, fetcher);
	}
	/** 根据 sourceUrl 自动探测协议类型，返回对应 fetcher；未注册则 throw。 */
	resolve(sourceUrl) {
		const type = this.detectType(sourceUrl);
		const fetcher = this.fetchers.get(type);
		if (!fetcher) throw new Error(`unsupported source type: ${type} (${sourceUrl})`);
		return fetcher;
	}
	detectType(url) {
		if (url.startsWith("git@") || url.startsWith("ssh://") || url.startsWith("https://") || url.startsWith("http://")) return "git";
		if (url.startsWith("file://") || url.startsWith("/") || url.startsWith("./")) return "local";
		if (url.startsWith("ftp://")) return "ftp";
		return "git";
	}
};
//#endregion
//#region src/wiki-source/providers/iwiki/mcp-client.ts
var IWikiMcpError = class extends Error {
	constructor(message, status) {
		super(message);
		this.status = status;
		this.name = "IWikiMcpError";
	}
};
/**
* 从 { result: { content: [{text}] } } 里取出 text；已是字符串则原样返回。
*
* 关键：MCP 有两层错误——
*   1) HTTP 401/403、非 2xx、JSON-RPC 的 { error } —— 由 callTool 处理；
*   2) **业务层失败**：JSON-RPC 成功（无 error）但 `result.isError === true`，
*      此时 result.content 里装的是**错误文本**，不是文档正文。
* 若不拦截第 2 层，错误文本会被下游 `filter(c => c.markdown)` 判为非空，
* 从而把报错内容当作文档正文写进 wiki raw。故这里必须优先判 isError。
*/
function unwrap(result) {
	if (result && typeof result === "object" && "content" in result) {
		const env = result;
		if (env.isError === true) throw new IWikiMcpError(`iWiki MCP tool error: ${env.content?.map((c) => typeof c?.text === "string" ? c.text : "").join("\n").trim() || "unknown MCP tool error"}`);
		const text = env.content?.[0]?.text;
		if (typeof text === "string") try {
			return JSON.parse(text);
		} catch {
			return text;
		}
	}
	return result;
}
async function callTool(ctx, toolName, args) {
	const url = ctx.endpoint.replace(/\/+$/, "");
	let resp;
	try {
		resp = await fetch(url, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				Authorization: `Bearer ${ctx.secret}`
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: Date.now(),
				method: "tools/call",
				params: {
					name: toolName,
					arguments: args
				}
			}),
			signal: AbortSignal.timeout(ctx.timeoutMs ?? 15e3)
		});
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err);
		throw new IWikiMcpError(/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR/i.test(detail) ? `无法连接 iWiki MCP 端点：${detail}。请确认 WIKI_SOURCE_IWIKI_MCP_URL 配置正确且网络可达。` : `iWiki MCP request failed (${toolName}): ${detail}`);
	}
	if (resp.status === 401 || resp.status === 403) throw new IWikiMcpError("iWiki token invalid or expired（太湖个人令牌无效或已过期）", resp.status);
	if (!resp.ok) throw new IWikiMcpError(`iWiki MCP error (${toolName}): HTTP ${resp.status}`, resp.status);
	let json;
	try {
		json = await resp.json();
	} catch {
		throw new IWikiMcpError(`iWiki MCP non-JSON response (${toolName})`);
	}
	if (json.error) throw new IWikiMcpError(`iWiki MCP error (${toolName}): ${json.error.message ?? "unknown"}`);
	return unwrap(json.result);
}
function assertNodeArray(raw) {
	if (Array.isArray(raw)) return raw;
	if (raw && typeof raw === "object") {
		const o = raw;
		if (o.msg === "error" && typeof o.message === "string") throw new IWikiMcpError(o.message);
	}
	throw new IWikiMcpError("unexpected response: not a node array");
}
/**
* 拉取**直接子级**文档列表（不是整棵树）。
*
* @param parentId 父文档 id，必须是 number
*/
async function getSpacePageTree(ctx, parentId) {
	return assertNodeArray(await callTool(ctx, "getSpacePageTree", { parentid: parentId }));
}
/** 用 spaceKey 取空间根目录的直接子级。 */
async function getSpaceRoot(ctx, spaceKey) {
	return assertNodeArray(await callTool(ctx, "getSpacePageTree", { spaceKey }));
}
/** 拉取单个文档（返回 markdown）。实测只认 docid（string）。 */
async function getDocument(ctx, docId) {
	const raw = await callTool(ctx, "getDocument", { docid: docId });
	if (typeof raw === "string") return { markdown: raw };
	const obj = raw ?? {};
	return {
		markdown: typeof obj.markdown === "string" && obj.markdown || typeof obj.content === "string" && obj.content || typeof obj.body === "string" && obj.body || typeof obj.text === "string" && obj.text || "",
		title: typeof obj.title === "string" ? obj.title : void 0
	};
}
/**
* 文档元数据（标题/更新时间/内容类型），用于补全列表里的标题。
*
* `contentType` 实测取值："FOLDER"（目录）或普通文档类型。
* /p/<docid> 链接可能是目录页，必须靠它才能判断是否要展开子级，
* 否则目录会被当单文档处理，导致子文档全部丢失。
*/
async function getMetadata(ctx, docId) {
	const obj = await callTool(ctx, "metadata", { docid: docId }) ?? {};
	return {
		title: typeof obj.title === "string" ? obj.title : void 0,
		updatedAt: typeof obj.updatetime === "string" ? obj.updatetime : void 0,
		contentType: typeof obj.content_type === "string" ? obj.content_type : void 0
	};
}
//#endregion
//#region src/wiki-source/providers/iwiki/crawlers/tree.ts
/** 递归深度上限，防异常数据无限展开。 */
const MAX_DEPTH = 20;
/**
* 递归展开整棵树（BFS），返回扁平列表。
*
* 保留目录标记：has_children=true 的节点为目录（不可单独导入）。
*/
async function crawlTree(ctx, roots) {
	const out = [];
	const visited = /* @__PURE__ */ new Set();
	const queue = [{
		nodes: roots,
		parentId: null,
		parentPath: "",
		depth: 0
	}];
	while (queue.length > 0) {
		const { nodes, parentId, parentPath, depth } = queue.shift();
		if (depth > MAX_DEPTH) continue;
		for (const node of nodes) {
			const docid = Number(node.docid);
			if (!Number.isFinite(docid) || visited.has(docid)) continue;
			visited.add(docid);
			const title = node.title || String(docid);
			const path = parentPath ? `${parentPath}/${title}` : title;
			const isDir = node.has_children === true;
			out.push({
				externalId: String(docid),
				title,
				path,
				parentId: parentId === null ? null : String(parentId),
				isDir
			});
			if (isDir) {
				let children;
				try {
					children = await getSpacePageTree(ctx, docid);
				} catch {
					continue;
				}
				if (children.length > 0) queue.push({
					nodes: children,
					parentId: docid,
					parentPath: path,
					depth: depth + 1
				});
			}
		}
	}
	return out;
}
//#endregion
//#region src/wiki-source/providers/iwiki/crawlers/links.ts
/**
* 从正文中抽取文档 id（去重、保序）。
*
* 正则在**函数内创建**：带 `g` 标志的正则对象会持有 lastIndex 状态，
* 模块级共享会在多次调用/多个正则交替匹配时互相污染（曾导致抽出 "2)" 这类脏 id）。
*/
function extractDocIds(markdown) {
	const mdLinkRe = /\((?:https?:\/\/[^)\s]*?)?\/(?:p|pages?)\/([^/?#)\s]+)\)/gi;
	const bareUrlRe = /\/(?:p|pages?)\/([^/?#)\s]+)/gi;
	const out = [];
	const seen = /* @__PURE__ */ new Set();
	const collect = (re) => {
		for (let m = re.exec(markdown); m; m = re.exec(markdown)) {
			const id = m[1];
			if (id && !seen.has(id)) {
				seen.add(id);
				out.push(id);
			}
		}
	};
	collect(mdLinkRe);
	collect(bareUrlRe);
	return out;
}
/**
* 从入口页出发，按正文超链接逐层发现文档。
*
* @param rootIds   入口页 id 列表
* @param maxDepth  最大层数；1 = 只取入口页直接链接到的文档（默认）
*/
async function crawlLinks(ctx, rootIds, maxDepth) {
	const out = [];
	const visited = new Set(rootIds);
	let frontier = rootIds.map((id) => ({
		id,
		parentId: null,
		depth: 0
	}));
	while (frontier.length > 0) {
		const next = [];
		for (const item of frontier) {
			let title = item.id;
			let markdown = "";
			try {
				const [meta, doc] = await Promise.all([getMetadata(ctx, item.id).catch(() => void 0), getDocument(ctx, item.id)]);
				if (meta?.title) title = meta.title;
				markdown = doc.markdown ?? "";
			} catch {
				continue;
			}
			out.push({
				externalId: item.id,
				title,
				path: title,
				parentId: item.parentId,
				isDir: false
			});
			if (item.depth >= maxDepth) continue;
			for (const childId of extractDocIds(markdown)) {
				if (visited.has(childId)) continue;
				visited.add(childId);
				next.push({
					id: childId,
					parentId: item.id,
					depth: item.depth + 1
				});
			}
		}
		frontier = next;
	}
	return out;
}
//#endregion
//#region src/wiki-source/providers/iwiki/index.ts
/**
* iWiki provider —— 外部 wiki 来源之一，走 MCP 协议。
*
* 认证：个人令牌（Bearer），由调用方注入；令牌申请页地址来自部署配置
* （见 sitePaths.tokenDoc，用完整 URL 形态），**不在代码中写入具体域名**。
*
* 支持两种遍历策略（见 CrawlMode），默认 tree（见下方 defaultCrawlMode）：
*   - tree：走层级接口逐层展开（结构完整，但大空间递归耗时较长）
*   - links：解析正文超链接发现文档（不依赖层级 API，更通用、更便宜，
*     但只能发现被链接到的页面）
*/
/** 单文档 URL 形如 <站点>/p/<id> 或 /pages/<id> */
const DOC_URL_RE = /(?:\/(?:p|pages?)\/)([^/?#]+)/i;
/** 空间 URL 形如 <站点>/spaces/<spaceKey> */
const SPACE_URL_RE = /\/spaces?\/([^/?#]+)/i;
const iwikiProvider = {
	id: "iwiki",
	authMethod: bearerAuthMethod,
	sitePaths: { tokenDoc: { tokenUrlEnv: "TAI_PAT_URL" } },
	/**
	* 默认用 tree：与平台目录结构一致、覆盖完整，符合"导入整个空间/目录"的默认预期。
	*
	* 代价：层级接口是逐层的，大空间递归耗时较长（实测 5748 节点约 3–4 分钟）。
	* 若只想"从入口页抓一批相关文档"，调用方可显式传 `{ mode: "links", maxDepth: 1 }`
	* 走超链接方式（更快、不依赖层级 API，但只覆盖被链接到的页面）。
	*/
	defaultCrawlMode: "tree",
	async resolveRoot(ctx, inputUrl) {
		const docMatch = DOC_URL_RE.exec(inputUrl);
		const spaceMatch = SPACE_URL_RE.exec(inputUrl);
		if (docMatch?.[1]) {
			const docId = docMatch[1];
			let title = docId;
			let isFolder = false;
			try {
				const meta = await getMetadata(ctx, docId);
				if (meta.title) title = meta.title;
				isFolder = meta.contentType === "FOLDER";
			} catch {}
			if (!isFolder) return {
				rootType: "doc",
				rootId: docId,
				displayName: title,
				estimatedCount: 1
			};
			return {
				rootType: "dir",
				rootId: docId,
				displayName: title,
				estimatedCount: -1,
				rootDocId: docId
			};
		}
		if (spaceMatch?.[1]) {
			const spaceKey = spaceMatch[1];
			return {
				rootType: "dir",
				rootId: spaceKey,
				displayName: spaceKey,
				estimatedCount: (await getSpaceRoot(ctx, spaceKey)).length
			};
		}
		throw new Error(`无法从 URL 解析 iWiki 空间或文档（期望路径形如 /spaces/<spaceKey> 或 /p/<docid>）`);
	},
	async listPages(ctx, root, opts) {
		const mode = opts?.mode ?? iwikiProvider.defaultCrawlMode ?? "tree";
		if (root.rootType === "doc" && mode === "tree") return [{
			externalId: root.rootId,
			title: root.displayName,
			path: root.displayName,
			parentId: null,
			isDir: false
		}];
		if (mode === "links") return crawlLinks(ctx, root.rootType === "doc" ? [root.rootId] : root.rootDocId ? [root.rootDocId] : (await getSpaceRoot(ctx, root.rootId)).map((n) => String(n.docid)), Math.max(1, opts?.maxDepth ?? 1));
		if (root.rootDocId) return crawlTree(ctx, [{
			docid: Number(root.rootDocId),
			title: root.displayName,
			has_children: true
		}]);
		return crawlTree(ctx, await getSpaceRoot(ctx, root.rootId));
	},
	async fetchPage(ctx, pageId) {
		const doc = await getDocument(ctx, pageId);
		return {
			externalId: pageId,
			title: doc.title,
			path: doc.title,
			isDir: false,
			markdown: doc.markdown,
			fidelity: doc.markdown ? "lossless" : "lossy"
		};
	}
};
//#endregion
//#region src/wiki-source/providers/index.ts
/** 全部内置 provider（是否启用由 WIKI_SOURCE_ENABLED 过滤，不代表全部会展示给用户）。 */
const BUILTIN_PROVIDERS = [iwikiProvider];
//#endregion
//#region src/wiki-source/registry.ts
/** 端点配置名后缀的默认值：MCP 协议型。 */
const DEFAULT_ENDPOINT_SUFFIX = "MCP_URL";
function env(key) {
	const v = process.env[key];
	return v === void 0 || v.trim() === "" ? void 0 : v.trim();
}
function envKey(id, suffix) {
	return `WIKI_SOURCE_${id.toUpperCase().replace(/-/g, "_")}_${suffix}`;
}
function joinSitePath(base, path) {
	return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}
function enabledIds() {
	const raw = env("WIKI_SOURCE_ENABLED");
	if (!raw) return [];
	return raw.split(",").map((s) => s.trim()).filter(Boolean);
}
/**
* 解析令牌申请页地址。
*
* - provider 声明 `tokenUrlEnv` → **直接用该 env 的完整 URL**，不拼接。
*   该 env 名是**全局的**（如 `TAI_PAT_URL`），不按来源加前缀 ——
*   这样多个来源可以指向同一个令牌页，改地址只改一处。
* - provider 声明 `path` → 拼到部署配的 `WIKI_SOURCE_<ID>_SITE_BASE_URL`。
*
* 地址一律来自部署配置：**不在代码里硬编码内网域名**。
*/
function resolveTokenDocUrl(provider) {
	const tokenDoc = provider.sitePaths.tokenDoc;
	if (tokenDoc && "tokenUrlEnv" in tokenDoc) return env(tokenDoc.tokenUrlEnv);
	if (tokenDoc && "path" in tokenDoc) {
		const siteBase = env(envKey(provider.id, "SITE_BASE_URL"));
		return siteBase ? joinSitePath(siteBase, tokenDoc.path) : void 0;
	}
}
function toMeta(provider) {
	return {
		id: provider.id,
		auth_method: provider.authMethod.kind,
		form_fields: provider.authMethod.formFields,
		token_doc_url: resolveTokenDocUrl(provider)
	};
}
var WikiSourceRegistry = class {
	providers = /* @__PURE__ */ new Map();
	constructor(ids, builtins = BUILTIN_PROVIDERS) {
		const enabledSet = new Set(ids ?? enabledIds());
		const known = new Set(builtins.map((p) => p.id));
		const unknown = [...enabledSet].filter((id) => !known.has(id));
		if (unknown.length > 0) throw new Error(`WIKI_SOURCE_ENABLED contains unknown source(s): ${unknown.join(", ")}. Available: ${[...known].join(", ") || "(none)"}.`);
		for (const p of builtins) if (enabledSet.has(p.id)) this.providers.set(p.id, p);
	}
	register(provider) {
		this.providers.set(provider.id, provider);
	}
	get(id) {
		return this.providers.get(id);
	}
	list() {
		return Array.from(this.providers.values()).map(toMeta);
	}
	/**
	* 构造拉取上下文：把部署配的服务端点 + 传入凭据组合成 SourceContext。
	*
	* 端点配置名由 provider 声明（`endpointEnvSuffix`，默认 `MCP_URL`），
	* 因此 MCP 型与 REST 型平台都适用，注册中心不假设具体协议。
	*
	* 未配端点 → 抛错（内网基础设施必须显式配置，无内置默认）。
	*/
	contextFor(id, secret, username) {
		const provider = this.get(id);
		if (!provider) throw new Error(`wiki source provider '${id}' is not registered`);
		const key = envKey(id, provider.endpointEnvSuffix ?? DEFAULT_ENDPOINT_SUFFIX);
		const endpoint = env(key);
		if (!endpoint) throw new Error(`missing ${key}: endpoint must be configured explicitly (declared by provider '${id}')`);
		return {
			provider,
			ctx: {
				secret,
				username,
				endpoint
			}
		};
	}
};
//#endregion
//#region src/wiki-source/import-runner.ts
const BATCH_SIZE = 20;
const WRITE_BATCH_FILES = 10;
const WRITE_BATCH_BYTES = 5 * 1024 * 1024;
function chunk(arr, size) {
	const out = [];
	for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
	return out;
}
function delay(ms) {
	return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}
async function runImport(p) {
	const { provider, ctx } = p.registry.contextFor(p.providerId, p.secret, p.username);
	const root = await provider.resolveRoot(ctx, p.sourceUrl);
	const all = await provider.listPages(ctx, root);
	const targets = p.pageIds?.length ? all.filter((n) => !n.isDir && p.pageIds.includes(n.externalId)) : all.filter((n) => !n.isDir);
	const skippedDirs = all.length - targets.length;
	const pageDelayMs = Number(process.env.WIKI_IMPORT_PAGE_DELAY_MS ?? 200) || 0;
	const failed = [];
	const warnings = [];
	let imported = 0;
	const usedNames = /* @__PURE__ */ new Set();
	const titleById = new Map(targets.map((t) => [t.externalId, t.title]));
	const canUseMap = typeof p.wikiService.readImportNameMap === "function" && typeof p.wikiService.writeImportNameMap === "function";
	const nameByExternalId = canUseMap ? p.wikiService.readImportNameMap(p.serviceId, p.teamId, p.wikiId, p.providerId) : null;
	if (nameByExternalId) {
		for (const fn of Object.values(nameByExternalId)) if (fn) usedNames.add(fn);
	}
	for (const batch of chunk(targets, BATCH_SIZE)) {
		const ids = batch.map((t) => t.externalId);
		let contents;
		if (provider.fetchPages) try {
			contents = await provider.fetchPages(ctx, ids);
		} catch (err) {
			warnings.push(`batch fetch failed, falling back to per-page: ${err instanceof Error ? err.message : String(err)}`);
			contents = await fetchOneByOne(provider, ctx, ids, failed, pageDelayMs);
		}
		else contents = await fetchOneByOne(provider, ctx, ids, failed, pageDelayMs);
		for (const c of contents) if (c.fidelity === "lossy") warnings.push(`${c.externalId}: content lossy`);
		const files = contents.filter((c) => c.markdown).map((c) => {
			const title = c.title || titleById.get(c.externalId);
			const filename = nameByExternalId?.[c.externalId] || buildFilename(title, c.externalId, usedNames);
			if (nameByExternalId) nameByExternalId[c.externalId] = filename;
			return {
				filename,
				content: c.markdown
			};
		});
		for (const writeBatch of packByLimit(files, WRITE_BATCH_FILES, WRITE_BATCH_BYTES)) {
			const res = await p.wikiService.rawWriteMany(p.serviceId, p.teamId, p.wikiId, writeBatch);
			if (!Array.isArray(res)) {
				if (res === "processing") {
					warnings.push(`wiki ${p.wikiId} is processing, batch skipped`);
					continue;
				}
				throw new Error(`rawWriteMany failed for wiki ${p.wikiId}: ${String(res)}`);
			}
			imported += res.length;
		}
	}
	if (canUseMap && nameByExternalId) p.wikiService.writeImportNameMap(p.serviceId, p.teamId, p.wikiId, p.providerId, nameByExternalId);
	return {
		imported,
		skippedDirs,
		failed,
		warnings
	};
}
async function fetchOneByOne(provider, ctx, ids, failed, delayMs) {
	const out = [];
	for (const id of ids) {
		try {
			out.push(await provider.fetchPage(ctx, id));
		} catch (err) {
			failed.push({
				id,
				error: err instanceof Error ? err.message : String(err)
			});
		}
		await delay(delayMs);
	}
	return out;
}
/**
* 生成落盘文件名：`<标题>.md`（可读，便于用户在 raw 列表里识别）。
*
* 相比"用外部 id 命名"的可读性优势，代价是标题变更会产生新文件名。
* 这里做三层防护，避免改名/重名导致丢文件或互相覆盖：
*   1. 净化：去掉路径分隔符与控制字符，防目录穿越与非法文件名
*   2. 截断：过长的标题截到 120 字符（文件系统常见 255 字节上限，留足中文余量）
*   3. 去重：同名追加 -2 / -3…；标题为空则回退该页的外部 id
*
* `usedNames` 由调用方跨批次持有，保证整轮导入内唯一。
*/
function buildFilename(title, externalId, usedNames) {
	const base = (title ?? "").replace(/[/\\:*?"<>|]/g, "").replace(/[\u0000-\u001f\u007f]/g, "").trim().replace(/^\.+/, "").slice(0, 120).trim() || externalId;
	let name = `${base}.md`;
	let n = 2;
	while (usedNames.has(name)) {
		name = `${base}-${n}.md`;
		n += 1;
	}
	usedNames.add(name);
	return name;
}
/** 按「文件数 + 字节数」双上限分包。 */
function packByLimit(files, maxFiles, maxBytes) {
	const out = [];
	let cur = [];
	let curBytes = 0;
	for (const f of files) {
		const size = Buffer.byteLength(f.content, "utf-8");
		if (cur.length > 0 && (cur.length + 1 > maxFiles || curBytes + size > maxBytes)) {
			out.push(cur);
			cur = [];
			curBytes = 0;
		}
		cur.push(f);
		curBytes += size;
	}
	if (cur.length > 0) out.push(cur);
	return out;
}
//#endregion
//#region src/wiki-source/wiki-importer.ts
/**
* WikiImporter —— 外部 wiki 定时同步的拉取服务（供 AutoSyncScheduler 调用）。
*
* 准入（设计 §5.4）：**不设 per-wiki 开关**，wiki 同步跟随全局开关
* `KNOWLEDGE_AUTO_SYNC_ENABLED`；是否参与由「有无凭据行」决定（§4.2，
* 凭据行存在 == 外部来源）。调度器侧已按此筛选，这里只负责执行。
*
* 同步范围：**每个文档的具体内容全量重拉**。
* 通用外部源通常没有"按更新时间增量"的可靠接口：
*   - 列表接口（多数平台仅返回直接子级，需逐层展开）只给标题/层级，
*     不含正文，也往往不含更新时间
*   - 正文只能逐篇取
* 因此每轮同步都重新拉取全部文档正文并覆盖同名文件，
* 天然覆盖「新增 / 修改 / 删除后重建」三种变化。
*
* 与首次导入的差异：首次导入可只勾部分文档（pageIds），
* 同步**不传 pageIds** → 全量。
*/
const log$8 = createLogger$1("wiki-importer");
function createWikiImporter(deps) {
	return { async run(serviceId, teamId, wikiId, cred) {
		const row = deps.store.getWikiById(serviceId, wikiId);
		if (!row) {
			log$8.warn(`[wiki-sync] wiki ${wikiId} not found, skip`);
			return 0;
		}
		const providerId = row.source_type;
		const sourceUrl = row.source_url;
		if (!providerId || !sourceUrl) {
			log$8.debug(`[wiki-sync] wiki ${wikiId} has no external source, skip`);
			return 0;
		}
		if (!deps.registry.get(providerId)) {
			log$8.warn(`[wiki-sync] wiki ${wikiId} provider '${providerId}' not enabled, skip`);
			return 0;
		}
		const result = await runImport({
			registry: deps.registry,
			wikiService: deps.wikiService,
			providerId,
			secret: cred.secret,
			username: cred.username,
			serviceId,
			teamId,
			wikiId,
			sourceUrl
		});
		if (result.failed.length > 0) log$8.warn(`[wiki-sync] wiki ${wikiId} partially synced: ${result.imported} ok, ${result.failed.length} failed`);
		if (result.warnings.length > 0) log$8.debug(`[wiki-sync] wiki ${wikiId} warnings: ${result.warnings.join("; ")}`);
		return result.imported;
	} };
}
//#endregion
//#region src/module.ts
/**
* Knowledge Module Factory — assembles store / services / engines / workers / restart recovery.
*
* Outputs `KnowledgeModule` with all dependencies wired up for the Hono server.
* Real code-graph worker: git clone/fetch + codegraph indexing.
* Real wiki worker: LLM ingest via wiki engine.
*/
const log$7 = createLogger$1("knowledge-module");
/** 进程级全局 LLM 并发信号量（跨所有 wiki 的 extract + merge）。 */
const globalLlmLimit = pLimit(getGlobalLlmConcurrency());
/**
* 读目录下 `.git` 的 HEAD commit（前 12 位）；没有 .git 或读不了 → undefined。
*
* 供本地构建 worker 用：目录是手工放置的代码时通常没有 .git，
* 这时**不能**判定构建失败，只是没有 commit 可记录。
*/
async function headCommitIfGit(dir) {
	if (!existsSync$1(join$1(dir, ".git"))) return void 0;
	try {
		const sha = (await esm_default(dir).revparse(["HEAD"])).trim();
		return sha ? sha.slice(0, 12) : void 0;
	} catch {
		return;
	}
}
/**
* Create Knowledge Module (assembly entry point).
* - Initialize Store / Service / engines
* - Mark interrupted tasks as failed
* - Async restore synced instances
*/
function createKnowledgeModule(config) {
	const { dataDir, db, llmConfig } = config;
	const store = new SqliteKnowledgeStore(db);
	const llmBindingStore = createLlmBindingStore(db);
	const resolveLlm = (serviceId) => resolveLlmConfig(serviceId, llmBindingStore.get(serviceId), llmConfig);
	const _poolMap = /* @__PURE__ */ new Map();
	const instancePool = {
		get(id) {
			return _poolMap.get(id);
		},
		set(id, inst) {
			_poolMap.set(id, inst);
		},
		delete(id) {
			_poolMap.delete(id);
		},
		async loadIfMissing(id, dir) {
			if (_poolMap.has(id)) return _poolMap.get(id);
			try {
				const instance = await openIndex(dir);
				_poolMap.set(id, instance);
				log$7.info(`[code-graph] lazy-loaded instance ${id}`);
				return instance;
			} catch (err) {
				log$7.warn(`[code-graph] lazy-load failed ${id}: ${err instanceof Error ? err.message : String(err)}`);
				return;
			}
		}
	};
	const wikiMgr = createWikiSourceManager(join$1(dataDir, "_wiki_engines"));
	const fetcherRegistry = new SourceFetcherRegistry();
	const credentialStore = config.credentialStore ?? createCredentialStore({ db });
	const sshKeyStore = config.sshKeyStore;
	const codeSourceRegistry = new CodeSourceRegistry();
	const wikiSourceRegistry = new WikiSourceRegistry();
	/**
	* 需要凭据的仓库：clone/sync 前把令牌临时注入 URL。
	*
	* 凭据行是否存在**即**决定该仓是否外部来源（§4.2）：
	*   有 → 走 provider.applyToCloneUrl 或默认 basic-auth 注入
	*   无 → 公开仓，返回干净地址（行为与改造前一致）
	*
	* 落库的是干净地址，此处拼出来的带凭据 URL 只活在本次调用栈里
	* （不写盘、不进日志、不进响应体）。
	*/
	const cloneUrlFor = (serviceId, codeGraphId, repoUrl) => {
		const ref = {
			type: "code-graph",
			serviceId,
			resourceId: codeGraphId
		};
		const cred = credentialStore.get(ref);
		if (!cred) return repoUrl;
		const status = credentialStore.status(ref);
		if (!status) throw new Error(`no credential row for code-graph ${codeGraphId}`);
		const provider = codeSourceRegistry.get(status.provider_id);
		if (!provider) throw new Error(`code source provider '${status.provider_id}' is not registered (check CODE_SOURCE_ENABLED)`);
		return buildCloneUrl(provider, repoUrl, {
			secret: cred.secret,
			username: cred.username
		});
	};
	/**
	* 把 clone 后 .git/config 里 origin 的带凭据 URL 改回干净地址。
	*
	* 失败不阻断建图，但要告警 —— 明文令牌留在磁盘是安全问题，
	* 而建图结果本身仍然有效。
	*/
	const sanitizeCloneRemote = async (dir, cleanUrl, serviceId, codeGraphId) => {
		try {
			await esm_default(dir).remote([
				"set-url",
				"origin",
				cleanUrl
			]);
			log$7.info("[code-graph] sanitized clone remote (credentials stripped)", { codeGraphId });
		} catch (err) {
			log$7.warn("[code-graph] failed to sanitize clone remote", {
				codeGraphId,
				serviceId,
				error: err instanceof Error ? err.message : String(err)
			});
		}
	};
	/**
	* SSH 仓库：解析该资产归属用户的私钥，供 fetch/sync 注入 GIT_SSH_COMMAND。
	*
	* 取不到要抛**可懂**错误 —— 用户可能绕过前端直接调 API 注册了 ssh 仓库，
	* 此时裸抛 ENOENT 会让人无从下手。
	*/
	const sshFetchOptionsFor = (params) => {
		if (!isSshUrl(params.repoUrl)) return void 0;
		const username = params.ownerUserId?.trim();
		if (!username) throw new Error("SSH 仓库缺少归属用户，无法定位 SSH 私钥；请重新注册并确保已登录。");
		if (!sshKeyStore) throw new Error("服务端未启用 SSH 密钥能力（sshKeyStore 未装配），无法拉取 SSH 仓库。");
		const key = sshKeyStore.get(params.serviceId, username);
		if (!key) throw new Error("尚未为该用户生成 SSH 公钥，无法拉取仓库。请先获取 SSH 公钥并在代码平台完成配置后重试。");
		return { ssh: {
			keyPath: key.keyPath,
			knownHostsPath: key.knownHostsPath
		} };
	};
	const realCodeWorker = async (ctx) => {
		const { dir, repoUrl, branch, codeGraphId, serviceId, setInternalStatus } = ctx;
		const cleanUrl = stripCredentials(repoUrl);
		const effectiveUrl = cloneUrlFor(serviceId, codeGraphId, cleanUrl);
		const needsCredential = effectiveUrl !== cleanUrl;
		const fetcher = fetcherRegistry.resolve(effectiveUrl);
		const sshOpts = sshFetchOptionsFor({
			serviceId,
			ownerUserId: ctx.ownerUserId,
			repoUrl: effectiveUrl
		});
		const isExistingRepo = existsSync$1(join$1(dir, ".git"));
		const canIncremental = isExistingRepo && !needsCredential;
		let didIncrementalSync = false;
		let version = null;
		if (canIncremental) try {
			setInternalStatus("fetching");
			version = (await fetcher.sync(effectiveUrl, branch, dir, sshOpts)).version;
			setInternalStatus("indexing");
			let instance = instancePool.get(codeGraphId);
			if (!instance) instance = await openIndex(dir);
			await syncIndex(instance);
			instancePool.set(codeGraphId, instance);
			didIncrementalSync = true;
		} catch (err) {
			log$7.warn(`[code-graph] incremental sync failed for ${codeGraphId}, falling back to fresh clone: ${err instanceof Error ? err.message : String(err)}`);
			try {
				rmSync(dir, {
					recursive: true,
					force: true
				});
			} catch {}
		}
		if (!didIncrementalSync) {
			if (isExistingRepo) try {
				rmSync(dir, {
					recursive: true,
					force: true
				});
			} catch {}
			mkdirSync$1(dir, { recursive: true });
			setInternalStatus("cloning");
			let res;
			try {
				res = await fetcher.fetch(effectiveUrl, branch, dir, sshOpts);
			} catch (err) {
				const raw = err instanceof Error ? err.message : String(err);
				if (isRemoteBranchMissingError(raw)) throw err;
				if (isGitAuthError(raw)) throw new Error(explainGitAuthError(raw, needsCredential));
				throw err;
			}
			version = res.version;
			await sanitizeCloneRemote(dir, stripCredentials(repoUrl), serviceId, codeGraphId);
			setInternalStatus("indexing");
			const instance = await indexProject(dir);
			instancePool.set(codeGraphId, instance);
		}
		const commitHash = version ?? void 0;
		const instance = instancePool.get(codeGraphId);
		const rawStats = instance ? getStats(instance) : void 0;
		return {
			commitHash,
			stats: rawStats ? {
				files: rawStats.fileCount ?? rawStats.files ?? 0,
				nodes: rawStats.nodeCount ?? rawStats.nodes ?? 0,
				edges: rawStats.edgeCount ?? rawStats.edges ?? 0
			} : void 0
		};
	};
	/**
	* 本地目录构建 worker —— **只建索引，不做任何网络拉取**。
	*
	* 供 `POST /code-graph/build` 使用（设计文档 2026-10-12）：目录内容已就位时
	* 直接 `indexProject`，也可把 failed 的资源修复为 ready。
	*
	* 与 realCodeWorker 的关键差异：没有 clone / fetch / 凭据 / SSRF 任何环节，
	* 因此不会因网络、分支、令牌问题失败 —— 失败只可能是目录本身有问题。
	*/
	const realLocalCodeWorker = async (ctx) => {
		const { dir, codeGraphId, setInternalStatus } = ctx;
		if (!existsSync$1(dir)) throw new Error(`代码目录不存在，无法构建：${dir}`);
		setInternalStatus("indexing");
		const instance = await indexProject(dir);
		instancePool.set(codeGraphId, instance);
		const rawStats = getStats(instance);
		const stats = rawStats ? {
			files: rawStats.fileCount ?? rawStats.files ?? 0,
			nodes: rawStats.nodeCount ?? rawStats.nodes ?? 0,
			edges: rawStats.edgeCount ?? rawStats.edges ?? 0
		} : void 0;
		return {
			commitHash: await headCommitIfGit(dir),
			stats
		};
	};
	const realWikiWorker = async (ctx) => {
		const { wikiId, serviceId, teamId, dir, setInternalStatus, ingestRunId } = ctx;
		setInternalStatus("ingesting");
		const effectiveLlm = resolveLlm(serviceId);
		const onProgress = config.tmcCallbackUrl ? buildProgressFn(config.tmcCallbackUrl, wikiId, serviceId, teamId, ingestRunId) : void 0;
		wikiMgr.init({
			name: wikiId,
			path: dir
		});
		await wikiMgr.ingest(wikiId, {
			protocol: effectiveLlm.protocol,
			provider: effectiveLlm.provider,
			apiKey: effectiveLlm.apiKey,
			model: effectiveLlm.model,
			customEndpoint: effectiveLlm.baseUrl,
			maxContextSize: effectiveLlm.maxTokens,
			timeoutMs: effectiveLlm.timeoutMs,
			stream: effectiveLlm.stream ?? false
		}, {
			onProgress,
			globalLlmLimit
		});
		setInternalStatus("rebuilding-index");
		return { pageCount: wikiMgr.getPages(wikiId).length };
	};
	const callbackConfig = config.tmcCallbackUrl ? {
		tmcCallbackUrl: config.tmcCallbackUrl,
		resolveLlm
	} : void 0;
	const sharedQueue = new BuildQueue();
	const wikiService = new WikiService({
		store,
		dataRoot: dataDir,
		worker: config.wikiWorker ?? realWikiWorker,
		queue: sharedQueue,
		logger: {
			info: log$7.info.bind(log$7),
			warn: log$7.warn.bind(log$7),
			error: log$7.error.bind(log$7)
		},
		callbackConfig
	});
	const cgService = new CodeGraphService({
		store,
		dataRoot: dataDir,
		worker: config.codeWorker ?? realCodeWorker,
		localWorker: config.localCodeWorker ?? realLocalCodeWorker,
		queue: sharedQueue,
		logger: {
			info: log$7.info.bind(log$7),
			warn: log$7.warn.bind(log$7),
			error: log$7.error.bind(log$7)
		},
		callbackConfig,
		releaseInstance: (codeGraphId) => {
			const inst = instancePool.get(codeGraphId);
			if (inst) closeIndex(inst);
			instancePool.delete(codeGraphId);
		},
		credentialStore,
		codeSourceRegistry
	});
	const interrupted = store.markInterruptedAsFailed();
	if (interrupted > 0) log$7.info(`marked ${interrupted} interrupted tasks as failed`);
	(async () => {
		try {
			const allSynced = store.listSyncedCodeGraphs();
			for (const row of allSynced) {
				const dir = join$1(dataDir, row.service_id, row.team_id, row.code_graph_id);
				try {
					const instance = await openIndex(dir);
					instancePool.set(row.code_graph_id, instance);
					const rawStats = getStats(instance);
					if (rawStats) {
						const statsJson = JSON.stringify({
							files: rawStats.fileCount ?? rawStats.files ?? 0,
							nodes: rawStats.nodeCount ?? rawStats.nodes ?? 0,
							edges: rawStats.edgeCount ?? rawStats.edges ?? 0
						});
						store.updateCodeGraphStatus(row.service_id, row.code_graph_id, { stats_json: statsJson });
					}
					log$7.info(`[code-graph] restored ${row.code_graph_id}`);
				} catch (err) {
					log$7.warn(`[code-graph] failed to restore ${row.code_graph_id}: ${err instanceof Error ? err.message : String(err)}`);
				}
			}
			log$7.info(`[code-graph] ${allSynced.length} synced instances restored`);
		} catch (err) {
			log$7.warn(`[code-graph] restore scan failed: ${err instanceof Error ? err.message : String(err)}`);
		}
		try {
			const allSyncedWikis = store.listSyncedWikis();
			for (const row of allSyncedWikis) {
				const dir = join$1(dataDir, row.service_id, row.team_id, row.wiki_id);
				try {
					wikiMgr.init({
						name: row.wiki_id,
						path: dir
					});
					const pages = wikiMgr.getPages(row.wiki_id);
					if (pages.length > 0) store.updateWikiStatus(row.service_id, row.wiki_id, { page_count: pages.length });
					log$7.info(`[wiki] restored index ${row.wiki_id} (${pages.length} pages)`);
				} catch (err) {
					log$7.warn(`[wiki] failed to restore ${row.wiki_id}: ${err instanceof Error ? err.message : String(err)}`);
				}
			}
		} catch (err) {
			log$7.warn(`[wiki] restore scan failed: ${err instanceof Error ? err.message : String(err)}`);
		}
	})();
	const autoSyncConfig = resolveAutoSyncConfig();
	const autoSyncScheduler = new AutoSyncScheduler({
		store,
		cgService,
		config: autoSyncConfig,
		wikiImporter: config.wikiImporter ?? createWikiImporter({
			registry: wikiSourceRegistry,
			wikiService,
			store
		}),
		credentialStore
	});
	autoSyncScheduler.start();
	return {
		wikiService,
		cgService,
		wikiMgr,
		store,
		instancePool,
		llmBindingStore,
		autoSyncScheduler,
		autoSyncConfig,
		credentialStore,
		codeSourceRegistry,
		wikiSourceRegistry,
		sshKeyStore
	};
}
//#endregion
//#region src/api-helpers.ts
/**
* Whitelist for id segments that get concatenated into filesystem paths
* (`data/{service_id}/{team_id}/{resource_id}/`). Even with auth disabled
* (001 Q2), this MUST be enforced to prevent path traversal (001 R5):
* only `A-Za-z0-9_-`, non-empty, bounded length.
*/
const ID_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const ID_SEGMENT_MAX = 200;
/** True if `id` is a safe path segment (whitelist + bounded). */
function isValidIdSegment(id) {
	return typeof id === "string" && id.length > 0 && id.length <= ID_SEGMENT_MAX && ID_SEGMENT_PATTERN.test(id);
}
/**
* Validate the `service_id` tenant identity taken from the `x-tdai-service-id`
* header. Returns the value or null when missing/malformed (route → 400).
* service_id 自报（内网信任，001 Q2/Q7），统一走 header（= 内核 x-tdai-service-id）。
*/
function extractServiceId(headerValue) {
	return isValidIdSegment(headerValue) ? headerValue : null;
}
/**
* Extract IdFields: `service_id` from the `x-tdai-service-id` header,
* `team_id` from the request body. Both required AND valid path segments (R5);
* the rest are optional body fields.
* @returns IdFields or null (when service_id/team_id missing or malformed).
*/
function extractIdFields(serviceIdHeader, body) {
	const serviceId = extractServiceId(serviceIdHeader);
	if (serviceId === null) return null;
	const teamId = body.team_id;
	if (!isValidIdSegment(teamId)) return null;
	const fields = {
		service_id: serviceId,
		team_id: teamId
	};
	if (typeof body.user_id === "string" && body.user_id) fields.user_id = body.user_id;
	if (typeof body.agent_id === "string" && body.agent_id) fields.agent_id = body.agent_id;
	if (typeof body.task_id === "string" && body.task_id) fields.task_id = body.task_id;
	return fields;
}
function wrapOk(data, requestId) {
	return {
		code: 0,
		message: "ok",
		...requestId ? { request_id: requestId } : {},
		data
	};
}
function wrapError(code, message, requestId) {
	return {
		code,
		message,
		...requestId ? { request_id: requestId } : {},
		data: null
	};
}
function toExternalVersion(v) {
	return String(v);
}
function toWikiDetail(row) {
	return {
		wiki_id: row.wiki_id,
		team_id: row.team_id,
		name: row.name,
		source_type: row.source_type,
		source_url: row.source_url,
		service_url: row.service_url ?? null,
		summary: row.summary ?? null,
		icon_ref: row.icon_ref ?? null,
		branding_state: row.branding_state ? (() => { try { return JSON.parse(row.branding_state); } catch { return row.branding_state; } })() : null,
		status: row.status,
		internal_status: row.internal_status,
		sync_error: row.sync_error,
		version: toExternalVersion(row.version),
		owner_user_id: row.owner_user_id,
		page_count: row.page_count ?? null,
		last_sync_at: row.last_sync_at,
		created_at: row.created_at,
		updated_at: row.updated_at
	};
}
function toCodeGraphDetail(row) {
	let stats = null;
	if (row.stats_json) try {
		stats = JSON.parse(row.stats_json);
	} catch {}
	return {
		code_graph_id: row.code_graph_id,
		team_id: row.team_id,
		repo_name: row.repo_name,
		repo_url: row.repo_url,
		branch: row.branch,
		commit_hash: row.commit_hash,
		service_url: row.service_url ?? null,
		summary: row.summary ?? null,
		status: row.status,
		sync_error: row.sync_error,
		version: toExternalVersion(row.version),
		owner_user_id: row.owner_user_id,
		stats,
		last_sync_at: row.last_sync_at,
		created_at: row.created_at,
		updated_at: row.updated_at
	};
}
//#endregion
//#region src/routes/wiki.ts
/**
* Wiki Routes — 15 endpoints (Hono rewrite).
*
* Asset (5): create / get / list / delete / ingest
* File (8): raw/{ls,read,write,rm} + page/{ls,read,write,rm}
* Derived (2): graph / search
*
* All POST, unified ApiResponseEnvelope.
* Routes are defined WITHOUT /v2 prefix — the prefix is applied once at server.ts mount level.
*
* Multi-tenancy (001): `service_id` is REQUIRED via the `x-tdai-service-id` header on
* EVERY endpoint (unified with the kernel routing key). id-only endpoints resolve
* `getById(service_id, wiki_id)` so a foreign tenant's resource is never exposed (R1).
* service_id / wiki_id are validated as safe path segments before use (R5).
*
* 细粒度 ingest progress 不在 KS 暴露：由 Panel 收 ingest_progress 回调并在 wiki/get 聚合。
*/
/** Handle WriteOutcome error codes → HTTP response. Returns Response if handled, null otherwise. */
function maybeWriteError(outcome) {
	if (outcome === null) return Response.json(wrapError(404, "wiki not found"), { status: 404 });
	if (outcome === "processing") return Response.json(wrapError(409, "wiki is processing; cannot write/delete"), { status: 409 });
	if (outcome === "invalid_path") return Response.json(wrapError(400, "invalid path: traversal detected"), { status: 400 });
	if (outcome === "forbidden_path") return Response.json(wrapError(400, "forbidden path (structural file or outside wiki/)"), { status: 400 });
	if (outcome === "too_large") return Response.json(wrapError(413, "content exceeds size limit"), { status: 413 });
	return null;
}
function createWikiRoutes(deps) {
	const app = new Hono();
	const { wikiService, wikiMgr, publicBaseUrl } = deps;
	app.post("/get", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const row = wikiService.getById(serviceId, wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		return c.json(wrapOk(toWikiDetail(row)));
	});
	app.post("/ingest", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const requesterUserId = typeof body.user_id === "string" && body.user_id ? body.user_id : void 0;
		const onBusy = body.on_busy === "replace" ? "replace" : "reject";
		const row = wikiService.getById(serviceId, wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		const sources = wikiService.rawLs(serviceId, row.team_id, wikiId);
		if (!sources || sources.length === 0) return c.json(wrapError(400, "wiki has no source files, upload before ingest"), 400);
		const result = wikiService.ingest(serviceId, row.team_id, wikiId, requesterUserId, { onBusy });
		if (result.kind === "not_found") return c.json(wrapError(404, "wiki not found"), 404);
		if (result.kind === "busy") return c.json({
			code: 409,
			message: "busy",
			data: {
				status: result.status,
				step: result.step
			}
		}, 409);
		return c.json(wrapOk({
			wiki_id: result.row.wiki_id,
			status: result.row.status,
			queued: result.kind === "queued"
		}), 202);
	});
	app.post("/delete", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const wikiIds = body.wiki_ids;
		if (!Array.isArray(wikiIds) || wikiIds.length === 0) return c.json(wrapError(400, "wiki_ids is required (non-empty array)"), 400);
		if (wikiIds.length > 100) return c.json(wrapError(400, "wiki_ids exceeds max 100"), 400);
		const result = {
			deleted_ids: [],
			failed: []
		};
		for (const id of wikiIds) {
			if (!isValidIdSegment(id)) {
				result.failed.push({
					id: String(id),
					reason: "invalid id"
				});
				continue;
			}
			const row = wikiService.getById(serviceId, id);
			if (!row) {
				result.failed.push({
					id,
					reason: "not found"
				});
				continue;
			}
			if (wikiService.delete(serviceId, row.team_id, id)) {
				try {
					wikiMgr.remove(id);
				} catch (err) {
					console.warn(`[wiki] wikiMgr.remove(${id}) failed:`, err);
				}
				result.deleted_ids.push(id);
			} else result.failed.push({
				id,
				reason: "delete failed"
			});
		}
		return c.json(wrapOk(result));
	});
	app.post("/update-meta", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const patch = {};
		if (typeof body.name === "string" && body.name) patch.name = body.name;
		if (body.summary !== void 0) patch.summary = typeof body.summary === "string" ? body.summary : null;
		if (body.icon_ref !== void 0) patch.icon_ref = typeof body.icon_ref === "string" && body.icon_ref ? body.icon_ref : null;
		if (body.branding_state !== void 0) patch.branding_state = body.branding_state;
		if (!patch.name && patch.summary === void 0 && patch.icon_ref === void 0 && patch.branding_state === void 0) return c.json(wrapError(400, "at least one of name/summary/icon_ref/branding_state must be provided"), 400);
		const updated = wikiService.updateMeta(serviceId, wikiId, patch);
		if (!updated) return c.json(wrapError(404, "wiki not found"), 404);
		return c.json(wrapOk(toWikiDetail(updated)));
	});
	app.post("/create", async (c) => {
		const body = await c.req.json();
		const ids = extractIdFields(c.req.header("x-tdai-service-id"), body);
		if (!ids) return c.json(wrapError(400, "x-tdai-service-id header and team_id are required"), 400);
		const name = body.name;
		if (typeof name !== "string" || !name) return c.json(wrapError(400, "name is required"), 400);
		const sourceType = typeof body.source_type === "string" && body.source_type ? body.source_type : void 0;
		const sourceUrl = typeof body.source_url === "string" && body.source_url ? body.source_url : void 0;
		if (sourceType && !sourceUrl) return c.json(wrapError(400, "source_url is required when source_type is set"), 400);
		if (sourceUrl && !sourceType) return c.json(wrapError(400, "source_type is required when source_url is set"), 400);
		const { row, existed } = wikiService.create({
			service_id: ids.service_id,
			team_id: ids.team_id,
			name,
			source_type: sourceType,
			source_url: sourceUrl,
			owner_user_id: ids.user_id,
			user_id: ids.user_id,
			agent_id: ids.agent_id,
			task_id: ids.task_id
		});
		if (!existed && publicBaseUrl) {
			const serviceUrl = publicBaseUrl;
			const updated = wikiService.updateServiceUrl(ids.service_id, row.wiki_id, serviceUrl);
			if (updated) return c.json(wrapOk(toWikiDetail(updated)), 201);
		}
		return c.json(wrapOk(toWikiDetail(row)), existed ? 200 : 201);
	});
	app.post("/list", async (c) => {
		const body = await c.req.json();
		const ids = extractIdFields(c.req.header("x-tdai-service-id"), body);
		if (!ids) return c.json(wrapError(400, "x-tdai-service-id header and team_id are required"), 400);
		const status = typeof body.status === "string" ? body.status : void 0;
		const limit = typeof body.limit === "number" ? body.limit : 20;
		const offset = typeof body.offset === "number" ? body.offset : 0;
		const items = wikiService.list(ids.service_id, ids.team_id, {
			syncStatus: status,
			limit,
			offset
		});
		const total = wikiService.count(ids.service_id, ids.team_id, status ? { syncStatus: status } : void 0);
		return c.json(wrapOk({
			items: items.map(toWikiDetail),
			total
		}));
	});
	/**
	* 格式注册表下发 —— **单一真源**的唯一出口。
	*
	* Panel 与前端的白名单 / 上传通道 / 大小档位 / 预览形态全部从此派生，
	* 不再各自硬编码扩展名清单。新增一种格式只需在
	* `document-converter/format-registry.ts` 加一条，全链路自动生效。
	*/
	app.post("/formats", async (c) => {
		return c.json(wrapOk({ items: toWireFormats() }));
	});
	app.post("/raw/ls", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const row = wikiService.getById(serviceId, wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		const items = wikiService.rawLs(serviceId, row.team_id, wikiId);
		if (items === null) return c.json(wrapError(404, "wiki not found"), 404);
		return c.json(wrapOk({ items }));
	});
	app.post("/raw/read", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const filenames = body.filenames;
		if (!Array.isArray(filenames) || filenames.length === 0) return c.json(wrapError(400, "filenames is required (non-empty array)"), 400);
		if (!filenames.every((s) => typeof s === "string")) return c.json(wrapError(400, "filenames must be string[]"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const row = wikiService.getById(serviceId, wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		try {
			const result = await wikiService.rawReadMany(serviceId, row.team_id, wikiId, filenames);
			const err = maybeWriteError(result);
			if (err) return err;
			return c.json(wrapOk({ items: result }));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return c.json(wrapError(400, msg), 400);
		}
	});
	app.post("/raw/write", async (c) => {
		const body = await c.req.json();
		const ids = extractIdFields(c.req.header("x-tdai-service-id"), body);
		if (!ids) return c.json(wrapError(400, "x-tdai-service-id header and team_id are required"), 400);
		const wikiId = body.wiki_id;
		const files = body.files;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		if (!Array.isArray(files) || files.length === 0) return c.json(wrapError(400, "files is required (non-empty array)"), 400);
		const MAX_FILES = 10;
		const MAX_TOTAL = 20 * 1024 * 1024;
		if (files.length > MAX_FILES) return c.json(wrapError(413, `too many files (max ${MAX_FILES})`), 413);
		let totalSize = 0;
		const validated = [];
		for (const item of files) {
			if (!item || typeof item !== "object") return c.json(wrapError(400, "files items must be {filename, content}"), 400);
			const r = item;
			if (typeof r.filename !== "string" || !r.filename) return c.json(wrapError(400, "filename is required for each file"), 400);
			if (typeof r.content !== "string") return c.json(wrapError(400, "content must be string for each file"), 400);
			const encoding = r.encoding === "utf8" ? "utf8" : "base64";
			let buf;
			try {
				buf = Buffer.from(r.content, encoding);
			} catch {
				return c.json(wrapError(400, `invalid content encoding: ${r.filename}`), 400);
			}
			if (encoding === "base64") {
				if (!/^[A-Za-z0-9+/]*={0,2}$/.test(r.content) || buf.toString("base64") !== r.content) return c.json(wrapError(400, `invalid base64 content: ${r.filename}`), 400);
			}
			const size = buf.length;
			const max = maxBytesOf(r.filename);
			if (size > max) return c.json(wrapError(413, `file too large: ${r.filename} (max ${max} bytes)`), 413);
			totalSize += size;
			validated.push({
				filename: r.filename,
				content: buf
			});
		}
		if (totalSize > MAX_TOTAL) return c.json(wrapError(413, `total too large (max ${MAX_TOTAL} bytes)`), 413);
		try {
			const result = wikiService.rawWriteMany(ids.service_id, ids.team_id, wikiId, validated, ids.user_id);
			const err = maybeWriteError(result);
			if (err) return err;
			return c.json(wrapOk({ items: result }));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return c.json(wrapError(400, msg), 400);
		}
	});
	app.post("/raw/rm", async (c) => {
		const body = await c.req.json();
		const ids = extractIdFields(c.req.header("x-tdai-service-id"), body);
		if (!ids) return c.json(wrapError(400, "x-tdai-service-id header and team_id are required"), 400);
		const wikiId = body.wiki_id;
		const filenames = body.filenames;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		if (!Array.isArray(filenames) || filenames.length === 0) return c.json(wrapError(400, "filenames is required (non-empty array)"), 400);
		if (!filenames.every((s) => typeof s === "string")) return c.json(wrapError(400, "filenames must be string[]"), 400);
		try {
			const result = await wikiService.rawRm(ids.service_id, ids.team_id, wikiId, filenames);
			const err = maybeWriteError(result);
			if (err) return err;
			try {
				wikiMgr.sync(wikiId);
			} catch (e) {
				console.warn(`[wiki] wikiMgr.sync(${wikiId}) failed after raw/rm:`, e);
			}
			return c.json(wrapOk(result));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return c.json(wrapError(400, msg), 400);
		}
	});
	app.post("/page/ls", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const row = wikiService.getById(serviceId, wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		const items = wikiService.pageLs(serviceId, row.team_id, wikiId);
		if (items === null) return c.json(wrapError(404, "wiki not found"), 404);
		return c.json(wrapOk({ items }));
	});
	app.post("/page/read", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const refs = body.refs;
		if (!Array.isArray(refs) || refs.length === 0) return c.json(wrapError(400, "refs is required (non-empty array)"), 400);
		if (!refs.every((s) => typeof s === "string")) return c.json(wrapError(400, "refs must be string[]"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const row = wikiService.getById(serviceId, wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		try {
			const result = wikiService.pageReadMany(serviceId, row.team_id, wikiId, refs);
			const err = maybeWriteError(result);
			if (err) return err;
			return c.json(wrapOk({ items: result }));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return c.json(wrapError(400, msg), 400);
		}
	});
	app.post("/page/write", async (c) => {
		const body = await c.req.json();
		const ids = extractIdFields(c.req.header("x-tdai-service-id"), body);
		if (!ids) return c.json(wrapError(400, "x-tdai-service-id header and team_id are required"), 400);
		const wikiId = body.wiki_id;
		const pages = body.pages;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		if (!Array.isArray(pages) || pages.length === 0) return c.json(wrapError(400, "pages is required (non-empty array)"), 400);
		const validated = [];
		for (const item of pages) {
			if (!item || typeof item !== "object") return c.json(wrapError(400, "pages items must be {ref, content}"), 400);
			const r = item;
			if (typeof r.ref !== "string" || !r.ref) return c.json(wrapError(400, "ref is required for each page"), 400);
			if (typeof r.content !== "string") return c.json(wrapError(400, "content must be string for each page"), 400);
			validated.push({
				ref: r.ref,
				content: r.content
			});
		}
		try {
			const result = wikiService.pageWriteMany(ids.service_id, ids.team_id, wikiId, validated);
			const err = maybeWriteError(result);
			if (err) return err;
			try {
				wikiMgr.sync(wikiId);
			} catch (e) {
				console.warn(`[wiki] wikiMgr.sync(${wikiId}) failed after page/write:`, e);
			}
			return c.json(wrapOk({ items: result }));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return c.json(wrapError(400, msg), 400);
		}
	});
	app.post("/page/rm", async (c) => {
		const body = await c.req.json();
		const ids = extractIdFields(c.req.header("x-tdai-service-id"), body);
		if (!ids) return c.json(wrapError(400, "x-tdai-service-id header and team_id are required"), 400);
		const wikiId = body.wiki_id;
		const refs = body.refs;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		if (!Array.isArray(refs) || refs.length === 0) return c.json(wrapError(400, "refs is required (non-empty array)"), 400);
		if (!refs.every((s) => typeof s === "string")) return c.json(wrapError(400, "refs must be string[]"), 400);
		try {
			const result = await wikiService.pageRm(ids.service_id, ids.team_id, wikiId, refs);
			const err = maybeWriteError(result);
			if (err) return err;
			try {
				wikiMgr.sync(wikiId);
			} catch (e) {
				console.warn(`[wiki] wikiMgr.sync(${wikiId}) failed after page/rm:`, e);
			}
			return c.json(wrapOk(result));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return c.json(wrapError(400, msg), 400);
		}
	});
	app.post("/graph", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const row = wikiService.getById(serviceId, wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		if (row.status !== "ready") return c.json(wrapOk({
			nodes: [],
			edges: [],
			communities: []
		}));
		const graphData = wikiMgr.graph(wikiId);
		return c.json(wrapOk(graphData));
	});
	app.post("/search", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const query = body.query;
		if (typeof query !== "string" || !query) return c.json(wrapError(400, "query is required"), 400);
		const wikiId = body.wiki_id;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"), 400);
		const row = wikiService.getById(serviceId, wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		if (row.status !== "ready") return c.json(wrapOk({
			results: [],
			links: [],
			count: 0
		}));
		const limit = typeof body.limit === "number" ? body.limit : 20;
		let hop;
		if (body.hop !== void 0) {
			if (typeof body.hop !== "number" || !Number.isInteger(body.hop) || body.hop < 0 || body.hop > 5) return c.json(wrapError(400, "hop must be an integer in 0..5"), 400);
			hop = body.hop;
		}
		let decay;
		if (body.decay !== void 0) {
			if (typeof body.decay !== "number" || body.decay < 0 || body.decay > 1 || Number.isNaN(body.decay)) return c.json(wrapError(400, "decay must be a number in 0..1"), 400);
			decay = body.decay;
		}
		let minScore;
		if (body.minScore !== void 0) {
			if (typeof body.minScore !== "number" || body.minScore < 0 || Number.isNaN(body.minScore)) return c.json(wrapError(400, "minScore must be a non-negative number"), 400);
			minScore = body.minScore;
		}
		const response = wikiMgr.search(wikiId, query, limit, {
			hop,
			decay,
			minScore
		});
		return c.json(wrapOk(response));
	});
	return app;
}
//#endregion
//#region src/routes/corpus-votes.ts
/**
* Corpus Vote Routes — 库级 up/down 使用反馈（P14-W71；改自 OpenContracts
* opencontractserver/corpuses 的 CorpusVote 模型，MIT，登记见插件 PROVENANCE.md）。
*
* Endpoints（路由挂载无 prefix，由 server.ts 统一加 /v3；对齐 auto-sync 同款挂法）：
*   POST   /votes  { wiki_id, principal, vote: 'up'|'down' } → 幂等改票
*   DELETE /votes  { wiki_id, principal }                    → 撤票
*   GET    /votes  ?wiki_id=&principal=                      → 合计 up/down/score + 本人票
*
* 契约（照 OpenContracts CorpusVote「一票一 (corpus, creator)」+ signals.py
* recompute-from-scratch 策略；不迁 Django 匿名 session/IP 哈希体系）：
*   - 每 (corpus_id, principal) 恰一行（UNIQUE 索引 + upsert，同人重复投票只一条、
*     改票走同一 upsert 路径）；
*   - 只对当前 service 可读库投票/读计数（getById 出界=404，无权库不可见）；
*   - 禁止给本人创建的库投票（创建者比对现库 owner_user_id 字段）；
*   - 合计每次读时从当前票重算（SELECT COUNT GROUP BY），不写缓存列、不增量维护，
*     不改库版本/原件（投票面与 knowledge_wiki 行零接触）。
*/
function createCorpusVoteRoutes(deps) {
	const app = new Hono();
	const { raw, wikiService } = deps;
	raw.exec(`CREATE TABLE IF NOT EXISTS wiki_group(
		id TEXT PRIMARY KEY,service_id TEXT NOT NULL,tenant TEXT NOT NULL,creator TEXT NOT NULL,
		name TEXT NOT NULL,note TEXT NOT NULL,created_at INTEGER NOT NULL);
		CREATE TABLE IF NOT EXISTS wiki_group_member(group_id TEXT NOT NULL,wiki_id TEXT NOT NULL,
		PRIMARY KEY(group_id,wiki_id));`);
	for (const action of ["write","retry","search","status","events"]) app.post("/raw/chunk/"+action,async c=>{
		const service=extractServiceId(c.req.header("x-tdai-service-id"))
		const body=await c.req.json()
		if(!service||!isValidIdSegment(body.wiki_id))return c.json(wrapError(400,"wiki_id required"),400)
		const row=wikiService.getById(service,body.wiki_id)
		if(!row)return c.json(wrapError(404,"wiki not found"),404)
		const directory=wikiService.dirFor(service,row.team_id,body.wiki_id)
		const {rawStore}=await import("../raw-store.mjs")
		return c.json(wrapOk(await rawStore(action,body,fn=>withWriteDb(directory,fn))))
	})
	app.post("/wiki-groups", async c => {
		const service = extractServiceId(c.req.header("x-tdai-service-id"));
		const {tenant,principal,action,id,name,note,add,remove} = await c.req.json();
		if (!service || !tenant || !principal) return c.json(wrapError(400,"identity required"),400);
		if (action === "catalog") {
			const rows = raw.prepare(`SELECT wiki_id,name,status,version,source_type FROM knowledge_wiki
				WHERE service_id=? AND team_id='local' AND deleted_at IS NULL
				AND (visibility='team' OR owner_user_id=?) ORDER BY wiki_id`).all(service,principal);
			return c.json(wrapOk({items:rows.map(row=>({...row,indexReady:deps.wikiMgr.get(row.wiki_id)?.status==="ready"}))}));
		}
		const members = raw.prepare("SELECT wiki_id FROM wiki_group_member WHERE group_id=? ORDER BY wiki_id");
		if (action === "list") {
			const rows = raw.prepare("SELECT id,name,note,creator FROM wiki_group WHERE service_id=? AND tenant=? ORDER BY created_at").all(service,tenant);
			return c.json(wrapOk({groups:rows.map(row=>({id:row.id,name:row.name,note:row.note,editable:row.creator===principal,
				members:members.all(row.id).map(item=>item.wiki_id)}))}));
		}
		if (action === "create") {
			raw.prepare("INSERT INTO wiki_group VALUES(?,?,?,?,?,?,?)").run(id,service,tenant,principal,name,note,Date.now());
		} else {
			const group = raw.prepare("SELECT id FROM wiki_group WHERE id=? AND service_id=? AND tenant=? AND creator=?").get(id,service,tenant,principal);
			if (!group) return c.json(wrapError(403,"group unavailable"),403);
			raw.exec("BEGIN IMMEDIATE");
			try {
				if (action === "rename") raw.prepare("UPDATE wiki_group SET name=?,note=? WHERE id=?").run(name,note,id);
				else if (action === "delete") {
					raw.prepare("DELETE FROM wiki_group_member WHERE group_id=?").run(id);
					raw.prepare("DELETE FROM wiki_group WHERE id=?").run(id);
				} else if (action === "members") {
					for (const wiki of remove) raw.prepare("DELETE FROM wiki_group_member WHERE group_id=? AND wiki_id=?").run(id,wiki);
					for (const wiki of add) raw.prepare("INSERT OR IGNORE INTO wiki_group_member VALUES(?,?)").run(id,wiki);
				} else throw new Error("unknown wiki group operation");
				raw.exec("COMMIT");
			} catch (error) { raw.exec("ROLLBACK");throw error; }
		}
		return c.json(wrapOk({id}));
	});
	const VOTE_VALUES = new Set(["up", "down"]);
	const voteIds = (c, principal, wikiId) => {
		const serviceId = extractServiceId(c.req.header("x-tdai-service-id"));
		if (!serviceId) return null;
		if (!isValidIdSegment(principal) || !isValidIdSegment(wikiId)) return null;
		return { serviceId, principal, wikiId };
	};
	/** 从当前票重算合计（recompute-from-scratch，无缓存列）。 */
	const recompute = (corpusId) => {
		const rows = raw.prepare("SELECT vote, COUNT(*) AS n FROM corpus_votes WHERE corpus_id = ? GROUP BY vote").all(corpusId);
		let up = 0;
		let down = 0;
		for (const r of rows) {
			if (r.vote === "up") up = Number(r.n);
			else if (r.vote === "down") down = Number(r.n);
		}
		return { up, down, score: up - down };
	};
	const mineOf = (corpusId, principal) => raw.prepare("SELECT vote, updated_at FROM corpus_votes WHERE corpus_id = ? AND principal = ?").get(corpusId, principal) ?? null;
	app.post("/votes", async (c) => {
		const body = await c.req.json();
		const ids = voteIds(c, body.principal, body.wiki_id);
		if (!ids) return c.json(wrapError(400, "x-tdai-service-id header, wiki_id and principal are required"), 400);
		if (!VOTE_VALUES.has(body.vote)) return c.json(wrapError(400, "vote must be 'up' or 'down'"), 400);
		const row = wikiService.getById(ids.serviceId, ids.wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		if (row.owner_user_id && row.owner_user_id === ids.principal) return c.json(wrapError(403, "cannot vote on your own corpus"), 403);
		raw.prepare("INSERT INTO corpus_votes (corpus_id, principal, vote, updated_at) VALUES (?, ?, ?, ?)\n			ON CONFLICT(corpus_id, principal) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at").run(ids.wikiId, ids.principal, body.vote, new Date().toISOString());
		return c.json(wrapOk({ corpus_id: ids.wikiId, principal: ids.principal, vote: body.vote, mine: mineOf(ids.wikiId, ids.principal), ...recompute(ids.wikiId) }));
	});
	app.delete("/votes", async (c) => {
		const body = await c.req.json();
		const ids = voteIds(c, body.principal, body.wiki_id);
		if (!ids) return c.json(wrapError(400, "x-tdai-service-id header, wiki_id and principal are required"), 400);
		const row = wikiService.getById(ids.serviceId, ids.wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		const info = raw.prepare("DELETE FROM corpus_votes WHERE corpus_id = ? AND principal = ?").run(ids.wikiId, ids.principal);
		return c.json(wrapOk({ corpus_id: ids.wikiId, principal: ids.principal, removed: Number(info.changes) > 0, ...recompute(ids.wikiId) }));
	});
	app.get("/votes", (c) => {
		const ids = voteIds(c, c.req.query("principal"), c.req.query("wiki_id"));
		if (!ids) return c.json(wrapError(400, "wiki_id and principal query params are required"), 400);
		const row = wikiService.getById(ids.serviceId, ids.wikiId);
		if (!row) return c.json(wrapError(404, "wiki not found"), 404);
		return c.json(wrapOk({ corpus_id: ids.wikiId, principal: ids.principal, mine: mineOf(ids.wikiId, ids.principal), ...recompute(ids.wikiId) }));
	});
	return app;
}
// P12-W20: corpus library routes (categories, memberships, rename, transactional fork).
// Adapted from OpenContracts (MIT); reuses existing KS `knowledge_wiki` & `raw` handle.
function createCorpusLibraryRoutes(deps) {
	const app = new Hono();
	const { raw, wikiService } = deps;
	const store = wikiService.store;
	const svcOf = (c) => extractServiceId(c.req.header("x-tdai-service-id")) || "local";
	app.post("/wikis/list", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		const serviceId = svcOf(c);
		const teamId = typeof body.team_id === "string" && body.team_id ? body.team_id : "local";
		const filterCats = Array.isArray(body.category_ids) ? body.category_ids.map(String).filter(Boolean) : [];
		const rows = store.listWikis(serviceId, teamId, { limit: Number(body.limit ?? 100), offset: Number(body.offset ?? 0) })
			.filter((w) => !w.deleted_at);
		const items = rows.map((w, idx) => {
			const catRows = raw.prepare(
				"SELECT c.id, c.name, c.sort, c.icon, c.color FROM wiki_category c JOIN wiki_category_link l ON l.category_id = c.id WHERE l.wiki_id = ? ORDER BY c.sort ASC, c.name ASC"
			).all(w.wiki_id);
			return { ...w, categories: catRows, is_default: idx === rows.length - 1 };
		}).filter((w) => filterCats.length === 0 || filterCats.every((cid) => w.categories.some((cat) => cat.id === cid)));
		return c.json(wrapOk({ items, total: items.length }));
	});
	app.post("/wikis/rename", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		const serviceId = svcOf(c);
		const wikiId = String(body.wiki_id ?? "").trim();
		const name = String(body.name ?? "").trim();
		if (!wikiId || !name) return c.json(wrapError(400, "wiki_id and name are required"), 400);
		const cur = store.getWikiById(serviceId, wikiId);
		if (!cur) return c.json(wrapError(404, "wiki not found"), 404);
		const dup = raw.prepare("SELECT wiki_id FROM knowledge_wiki WHERE service_id = ? AND team_id = ? AND name = ? AND wiki_id != ? AND deleted_at IS NULL")
			.get(serviceId, cur.team_id, name, wikiId);
		if (dup) return c.json(wrapError(409, `wiki_name_conflict: ${name}`), 409);
		const updated = wikiService.updateMeta(serviceId, wikiId, { name });
		store.appendWikiAudit({ asset_id: wikiId, service_id: serviceId, version: updated.version, action: "rename", detail: `${cur.name} -> ${name}` });
		return c.json(wrapOk(toWikiDetail(updated)));
	});
	app.post("/wikis/fork", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		const serviceId = svcOf(c);
		const parentWikiId = String(body.parent_wiki_id ?? body.wiki_id ?? "").trim();
		if (!parentWikiId) return c.json(wrapError(400, "parent_wiki_id is required"), 400);
		const teamId = typeof body.team_id === "string" && body.team_id ? body.team_id : "local";
		try {
			const res = store.forkWiki(serviceId, teamId, parentWikiId, {
				name: body.name,
				simulateFail: body.simulate_fail === true,
				owner_user_id: body.owner_user_id,
				user_id: body.user_id,
			});
			// Copy visible page files (best-effort; skipped files recorded in report)
			const parentRow = store.getWikiById(serviceId, parentWikiId);
			const childRow = store.getWikiById(serviceId, res.child_wiki_id);
			if (parentRow && childRow) {
				const pDir = wikiService.dirFor(serviceId, parentRow.team_id, parentWikiId);
				const cDir = wikiService.dirFor(serviceId, childRow.team_id, res.child_wiki_id);
				mkdirSync$1(join$1(cDir, "raw", "sources"), { recursive: true });
				const copyTree = (sub) => {
					const src = join$1(pDir, sub);
					const dst = join$1(cDir, sub);
					if (!existsSync$1(src)) return;
					mkdirSync$1(dst, { recursive: true });
					for (const ent of readdirSync$1(src, { withFileTypes: true })) {
						if (ent.isDirectory()) copyTree(join$1(sub, ent.name));
						else if (ent.isFile() && !ent.name.startsWith(".")) {
							const data = readFileSync$1(join$1(src, ent.name));
							writeFileSync$1(join$1(dst, ent.name), data);
							const rel = join$1(sub, ent.name).replace(/\\/g, "/");
							res.id_map.pages[rel] = rel;
							res.report.succeeded.push({ kind: "page", path: rel });
						}
					}
				};
				copyTree("wiki");
			}
			return c.json(wrapOk(res), 201);
		} catch (err) {
			const status = err?.status ?? 500;
			return c.json(wrapError(status, err?.code ? `${err.code}: ${err.message}` : String(err?.message ?? err)), status);
		}
	});
	app.post("/categories/list", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		const items = store.listCategories(svcOf(c), body.team_id ?? "local", { allowedWikiIds: body.allowed_wiki_ids });
		return c.json(wrapOk({ items, total: items.length }));
	});
	app.post("/categories/create", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		try {
			const row = store.createCategory(svcOf(c), body.team_id ?? "local", body);
			return c.json(wrapOk(row), 201);
		} catch (err) {
			const status = err?.status ?? 400;
			return c.json(wrapError(status, err?.code ? `${err.code}: ${err.message}` : String(err?.message ?? err)), status);
		}
	});
	app.post("/categories/update", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		try {
			const row = store.updateCategory(svcOf(c), body.id, body);
			return c.json(wrapOk(row));
		} catch (err) {
			const status = err?.status ?? 400;
			return c.json(wrapError(status, err?.code ? `${err.code}: ${err.message}` : String(err?.message ?? err)), status);
		}
	});
	app.post("/categories/delete", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		try {
			return c.json(wrapOk(store.deleteCategory(svcOf(c), body.id)));
		} catch (err) {
			const status = err?.status ?? 400;
			return c.json(wrapError(status, err?.code ? `${err.code}: ${err.message}` : String(err?.message ?? err)), status);
		}
	});
	app.post("/categories/link", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		if (!body.wiki_id || !body.category_id) return c.json(wrapError(400, "wiki_id and category_id required"), 400);
		raw.prepare("INSERT OR IGNORE INTO wiki_category_link (wiki_id, category_id, created_at) VALUES (?, ?, ?)")
			.run(String(body.wiki_id), String(body.category_id), new Date().toISOString());
		return c.json(wrapOk({ ok: true, wiki_id: String(body.wiki_id), category_id: String(body.category_id) }));
	});
	app.post("/categories/unlink", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		if (!body.wiki_id || !body.category_id) return c.json(wrapError(400, "wiki_id and category_id required"), 400);
		raw.prepare("DELETE FROM wiki_category_link WHERE wiki_id = ? AND category_id = ?")
			.run(String(body.wiki_id), String(body.category_id));
		return c.json(wrapOk({ ok: true, wiki_id: String(body.wiki_id), category_id: String(body.category_id) }));
	});
	app.post("/memberships/list", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		if (!body.wiki_id) return c.json(wrapError(400, "wiki_id required"), 400);
		const items = store.listMemberships(body.wiki_id);
		return c.json(wrapOk({ items, total: items.length }));
	});
	app.post("/memberships/add", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		try {
			const row = store.addMembership(svcOf(c), body);
			return c.json(wrapOk(row), 201);
		} catch (err) {
			const status = err?.status ?? 400;
			return c.json(wrapError(status, err?.code ? `${err.code}: ${err.message}` : String(err?.message ?? err)), status);
		}
	});
	app.post("/memberships/move", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		try {
			const row = store.moveMembership(svcOf(c), body.id, body.path);
			return c.json(wrapOk(row));
		} catch (err) {
			const status = err?.status ?? 400;
			return c.json(wrapError(status, err?.code ? `${err.code}: ${err.message}` : String(err?.message ?? err)), status);
		}
	});
	app.post("/memberships/remove", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		try {
			return c.json(wrapOk(store.removeMembership(svcOf(c), body.id)));
		} catch (err) {
			const status = err?.status ?? 400;
			return c.json(wrapError(status, err?.code ? `${err.code}: ${err.message}` : String(err?.message ?? err)), status);
		}
	});
	app.post("/memberships/sync-latest", async (c) => {
		const body = await c.req.json().catch(() => ({}));
		return c.json(wrapOk(store.syncFollowLatestMemberships(svcOf(c), body)));
	});
	return app;
}
//#endregion
//#region src/routes/tools.ts
/**
* Tools Routes — Agent self-discovery HTTP endpoints.
*
* Two endpoints for the v7 progressive-exposure pattern:
*   POST /tools/list — discover available tools for a knowledge resource
*   POST /tools/call — execute a tool on a knowledge resource
*
* Tools are defined per resource type (wiki / code-graph). Management operations
* (create/delete/ingest/sync) are NOT exposed — only read-only query tools.
*
* Routes are defined WITHOUT /v3 prefix — prefix applied at server.ts mount level.
*/
/** Wiki tools (7) — read-only query tools for LLM agents. */
const WIKI_TOOLS = [
	{
		name: "get_info",
		description: "获取 wiki 元信息（名称、状态、页面数等）。",
		params: {}
	},
	{
		name: "search",
		description: "BM25 全文搜索 wiki 页面内容。用关键词查找相关文档。",
		params: {
			query: {
				type: "string",
				required: true,
				description: "搜索关键词"
			},
			limit: {
				type: "integer",
				required: false,
				default: 20,
				description: "返回结果数上限"
			}
		}
	},
	{
		name: "list_pages",
		description: "列出所有页面引用（id + title + path）。",
		params: {}
	},
	{
		name: "read_page",
		description: "读取指定页面完整内容。",
		params: { refs: {
			type: "array",
			required: true,
			description: "页面引用数组（id 或路径）"
		} }
	},
	{
		name: "get_graph",
		description: "获取知识图谱结构（nodes, edges, communities）。",
		params: {}
	},
	{
		name: "list_raw",
		description: "列出原始上传文件。",
		params: {}
	},
	{
		name: "read_raw",
		description: "读取指定原始文件内容。",
		params: { filenames: {
			type: "array",
			required: true,
			description: "文件名数组"
		} }
	}
];
/** Code-Graph tools (9) — read-only query tools for LLM agents. */
const CODE_GRAPH_TOOLS = [
	{
		name: "get_info",
		description: "获取 code-graph 元信息（仓库名、状态、统计等）。",
		params: {}
	},
	{
		name: "search",
		description: "按名称快速搜索符号，只返回位置（不含源码）。想直接拿到源码/理解某块代码，请改用 explore。",
		params: {
			query: {
				type: "string",
				required: true,
				description: "符号名或部分名称（如 \"auth\"、\"signIn\"、\"UserService\"）"
			},
			kind: {
				type: "string",
				required: false,
				enum: [
					"function",
					"method",
					"class",
					"interface",
					"type",
					"variable",
					"route",
					"component"
				],
				description: "按节点类型过滤。省略则搜索全部类型（不要传 \"any\"/\"symbol\"/\"file\"，这些不是合法值，会导致零结果）。"
			},
			limit: {
				type: "integer",
				required: false,
				default: 10,
				description: "返回结果数上限"
			}
		}
	},
	{
		name: "explore",
		description: "【首选工具】几乎任何问题都先用它：X 怎么工作、架构、定位 bug、某处在哪。一次调用即按文件分组返回相关符号的完整源码（等价于 Read，返回的文件不要再重复读）。query 可以是自然语言问题，也可以是一组符号/文件名。通常一次就够，无需再 search/get_node/读文件。",
		params: {
			query: {
				type: "string",
				required: true,
				description: "要探索的符号名、文件名或简短代码词（如 \"AuthService loginUser session-manager\"）。可先用 search 找到相关名称。"
			},
			maxFiles: {
				type: "integer",
				required: false,
				default: 12,
				description: "最多返回源码的文件数（默认 12）"
			}
		}
	},
	{
		name: "callers",
		description: "列出调用 <symbol> 的函数。想看完整调用流程请用 explore。",
		params: {
			symbol: {
				type: "string",
				required: true,
				description: "要查调用者的函数/方法/类名"
			},
			limit: {
				type: "integer",
				required: false,
				default: 20,
				description: "返回结果数上限（默认 20）"
			}
		}
	},
	{
		name: "callees",
		description: "列出 <symbol> 调用的函数。想看完整调用流程请用 explore。",
		params: {
			symbol: {
				type: "string",
				required: true,
				description: "要查被调用者的函数/方法/类名"
			},
			limit: {
				type: "integer",
				required: false,
				default: 20,
				description: "返回结果数上限（默认 20）"
			}
		}
	},
	{
		name: "impact",
		description: "列出修改 <symbol> 会影响到的符号。重构前先用它评估影响面。",
		params: {
			symbol: {
				type: "string",
				required: true,
				description: "要做影响分析的符号名"
			},
			depth: {
				type: "integer",
				required: false,
				default: 2,
				description: "依赖遍历层数（默认 2）"
			}
		}
	},
	{
		name: "node",
		description: "【explore 之后的次选】获取单个符号的完整信息：位置、签名、调用链、以及逐字源码（includeCode=true）。名称有重载/多定义时会一次返回全部匹配定义的完整 body；可用 file/line 精确定位某个重载。需要多个相关符号或完整流程时请用 explore。",
		params: {
			symbol: {
				type: "string",
				required: true,
				description: "要查详情的符号名"
			},
			includeCode: {
				type: "boolean",
				required: false,
				default: false,
				description: "是否包含完整源码（默认 false 以节省上下文）"
			},
			file: {
				type: "string",
				required: false,
				description: "可选：用文件路径/文件名消歧重载（如 \"harness.rs\"）"
			},
			line: {
				type: "integer",
				required: false,
				description: "可选：用行号消歧到该位置附近的定义"
			}
		}
	},
	{
		name: "status",
		description: "索引健康检查（文件/节点/边数量）。除非排查问题，一般不需要。",
		params: {}
	},
	{
		name: "files",
		description: "索引到的文件树，含语言与符号数。查看项目结构比 Glob 更快。",
		params: {
			path: {
				type: "string",
				required: false,
				description: "按目录前缀过滤（如 \"src/components\"），不传则返回全部"
			},
			pattern: {
				type: "string",
				required: false,
				description: "按 glob 模式过滤（如 \"*.tsx\"、\"**/*.test.ts\"）"
			},
			format: {
				type: "string",
				required: false,
				default: "tree",
				enum: [
					"tree",
					"flat",
					"grouped"
				],
				description: "输出格式：tree（层级，默认）、flat（平铺列表）、grouped（按语言分组）"
			}
		}
	}
];
/** Agent read-only whitelist — management ops NOT included. */
const WIKI_TOOL_NAMES = new Set(WIKI_TOOLS.map((t) => t.name));
const CODE_GRAPH_TOOL_NAMES = new Set(CODE_GRAPH_TOOLS.map((t) => t.name));
function createToolsRoutes(deps) {
	const app = new Hono();
	const { wikiService, wikiMgr, cgService, instancePool } = deps;
	app.post("/list", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const knowledgeId = body.knowledge_id;
		if (typeof knowledgeId !== "string" || !knowledgeId) return c.json(wrapError(400, "knowledge_id is required"), 400);
		let type;
		let tools;
		let name;
		let summary;
		let status;
		if (isWikiId(knowledgeId)) {
			type = "wiki";
			tools = WIKI_TOOLS;
			const row = wikiService.getById(serviceId, knowledgeId);
			if (!row) return c.json(wrapError(404, "knowledge resource not found"), 404);
			name = row.name;
			summary = row.summary ?? null;
			status = row.status;
		} else if (isCodeGraphId(knowledgeId)) {
			type = "code-graph";
			tools = CODE_GRAPH_TOOLS;
			const row = cgService.getById(serviceId, knowledgeId);
			if (!row) return c.json(wrapError(404, "knowledge resource not found"), 404);
			name = row.repo_name || row.repo_url;
			summary = row.summary ?? null;
			status = row.status;
		} else return c.json(wrapError(400, `invalid knowledge_id format: ${knowledgeId}`), 400);
		return c.json(wrapOk({
			knowledge_id: knowledgeId,
			type,
			name,
			summary,
			status,
			tools: tools.map((t) => ({
				name: t.name,
				description: t.description,
				params: t.params
			}))
		}));
	});
	app.post("/call", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const knowledgeId = body.knowledge_id;
		if (typeof knowledgeId !== "string" || !knowledgeId) return c.json(wrapError(400, "knowledge_id is required"), 400);
		const toolName = body.tool_name;
		if (typeof toolName !== "string" || !toolName) return c.json(wrapError(400, "tool_name is required"), 400);
		const params = body.params;
		if (!params || typeof params !== "object") return c.json(wrapError(400, "params is required (object)"), 400);
		const toolParams = params;
		if (isWikiId(knowledgeId)) {
			if (!WIKI_TOOL_NAMES.has(toolName)) return c.json(wrapError(403, `unknown tool: '${toolName}' for wiki resource '${knowledgeId}'. Use tools/list to discover available tools.`), 403);
			const row = wikiService.getById(serviceId, knowledgeId);
			if (!row) return c.json(wrapError(404, "wiki not found"), 404);
			return executeWikiTool(serviceId, toolName, row, toolParams, wikiService, wikiMgr);
		}
		if (isCodeGraphId(knowledgeId)) {
			if (!CODE_GRAPH_TOOL_NAMES.has(toolName)) return c.json(wrapError(403, `unknown tool: '${toolName}' for code-graph resource '${knowledgeId}'. Use tools/list to discover available tools.`), 403);
			const row = cgService.getById(serviceId, knowledgeId);
			if (!row) return c.json(wrapError(404, "code graph not found"), 404);
			return executeCodeGraphTool(serviceId, toolName, row, toolParams, cgService, instancePool);
		}
		return c.json(wrapError(400, `invalid knowledge_id format: ${knowledgeId}`), 400);
	});
	return app;
}
async function executeWikiTool(serviceId, toolName, row, params, wikiService, wikiMgr) {
	const { wiki_id, team_id } = row;
	switch (toolName) {
		case "get_info": {
			const detail = wikiService.get(serviceId, team_id, wiki_id);
			if (!detail) return Response.json(wrapError(404, "wiki not found"), { status: 404 });
			return Response.json(wrapOk(detail));
		}
		case "search": {
			const query = params.query;
			if (typeof query !== "string" || !query) return Response.json(wrapError(400, "query is required"), { status: 400 });
			if (row.status !== "ready") return Response.json(wrapOk({
				results: [],
				links: [],
				count: 0
			}));
			const limit = typeof params.limit === "number" ? params.limit : 20;
			const response = wikiMgr.search(wiki_id, query, limit);
			return Response.json(wrapOk(response));
		}
		case "list_pages": {
			if (row.status !== "ready") return Response.json(wrapOk({ items: [] }));
			const items = wikiService.pageLs(serviceId, team_id, wiki_id);
			if (items === null) return Response.json(wrapError(404, "wiki not found"), { status: 404 });
			return Response.json(wrapOk({ items }));
		}
		case "read_page": {
			const refs = params.refs;
			if (!Array.isArray(refs) || refs.length === 0) return Response.json(wrapError(400, "refs is required (non-empty array)"), { status: 400 });
			if (row.status !== "ready") return Response.json(wrapOk({ items: [] }));
			const result = wikiService.pageReadMany(serviceId, team_id, wiki_id, refs);
			return Response.json(wrapOk({ items: result }));
		}
		case "get_graph": {
			if (row.status !== "ready") return Response.json(wrapOk({
				nodes: [],
				edges: [],
				communities: []
			}));
			const graphData = wikiMgr.graph(wiki_id);
			return Response.json(wrapOk(graphData));
		}
		case "list_raw": {
			const items = wikiService.rawLs(serviceId, team_id, wiki_id);
			if (items === null) return Response.json(wrapError(404, "wiki not found"), { status: 404 });
			return Response.json(wrapOk({ items }));
		}
		case "read_raw": {
			const filenames = params.filenames;
			if (!Array.isArray(filenames) || filenames.length === 0) return Response.json(wrapError(400, "filenames is required (non-empty array)"), { status: 400 });
			const result = await wikiService.rawReadMany(serviceId, team_id, wiki_id, filenames);
			return Response.json(wrapOk({ items: result }));
		}
		default: return Response.json(wrapError(403, `unknown tool: ${toolName}`), { status: 403 });
	}
}
/**
* 对外暴露的 codegraph 查询工具名（不含 get_info，get_info 在调用方特殊处理）。
* 单一真相源：tools.ts 的 CODE_GRAPH_TOOLS、code-graph.ts 的路由注册、
* toCodeGraphToolName 的校验列表，全部从这里来。
*/
const CODEGRAPH_QUERY_TOOL_NAMES = [
	"search",
	"explore",
	"callers",
	"callees",
	"impact",
	"node",
	"status",
	"files"
];
/**
* 把对外暴露的工具名映射为 executeTool 接受的内部工具名。
* 对外统一用短名（node / status / files），内部统一加 codegraph_ 前缀。
*/
function toCodeGraphToolName(externalName) {
	return CODEGRAPH_QUERY_TOOL_NAMES.includes(externalName) ? `codegraph_${externalName}` : void 0;
}
async function executeCodeGraphTool(serviceId, toolName, row, params, cgService, instancePool) {
	const { code_graph_id, team_id } = row;
	if (toolName === "get_info") {
		const detail = cgService.get(serviceId, team_id, code_graph_id);
		if (!detail) return Response.json(wrapError(404, "code graph not found"), { status: 404 });
		return Response.json(wrapOk(detail));
	}
	if (row.status !== "ready") return Response.json(wrapOk({
		text: "",
		isError: false
	}));
	const cgToolName = toCodeGraphToolName(toolName);
	if (!cgToolName) return Response.json(wrapError(403, `unknown tool: ${toolName}`), { status: 403 });
	const toolParams = { code_graph_id };
	for (const [k, v] of Object.entries(params)) toolParams[k] = v;
	let instance = instancePool.get(code_graph_id);
	if (!instance && instancePool.loadIfMissing) {
		const dir = cgService.dirFor(serviceId, team_id, code_graph_id);
		instance = await instancePool.loadIfMissing(code_graph_id, dir);
	}
	if (!instance) return Response.json(wrapError(503, "code graph instance not loaded"), { status: 503 });
	const result = await executeTool(instance, cgToolName, toolParams);
	return Response.json(wrapOk(result), { status: result.isError ? 500 : 200 });
}
//#endregion
//#region src/routes/code-graph.ts
/**
* Code-Graph Routes — 14 endpoints (Hono rewrite).
*
* Management (6): create / list / get / sync / build / delete
*   - build：本地目录构建（不拉取，只重建索引；可把 failed 修复为 ready）
* Query (8): search / explore / callers / callees / impact / node / status / files
*
* Query endpoints delegate to engines/code executeTool, return {text, isError}.
* Routes are defined WITHOUT /v2 prefix — prefix applied at server.ts mount level.
*
* 多租户（001）：`service_id` 每个端点必传于 `x-tdai-service-id` 请求头（与内核路由键统一）。
* id-only 端点用 `getById(service_id, code_graph_id)` 收敛归属，跨租户返回 404（R1）；
* service_id / code_graph_id 先做路径分段白名单校验（R5）。
*/
const QUERY_SPECS = {
	search: { fields: {
		query: {
			kind: "string",
			required: true
		},
		kind: {
			kind: "stringEnum",
			values: [
				"function",
				"method",
				"class",
				"interface",
				"type",
				"variable",
				"route",
				"component"
			],
			passthrough: true
		},
		limit: {
			kind: "int",
			min: 1,
			max: 100,
			default: 10
		}
	} },
	explore: { fields: {
		query: {
			kind: "string",
			required: true
		},
		maxFiles: {
			kind: "int",
			min: 1,
			max: 200,
			default: 12
		}
	} },
	callers: { fields: {
		symbol: {
			kind: "string",
			required: true
		},
		limit: {
			kind: "int",
			min: 1,
			max: 200,
			default: 20
		}
	} },
	callees: { fields: {
		symbol: {
			kind: "string",
			required: true
		},
		limit: {
			kind: "int",
			min: 1,
			max: 200,
			default: 20
		}
	} },
	impact: { fields: {
		symbol: {
			kind: "string",
			required: true
		},
		depth: {
			kind: "int",
			min: 1,
			max: 10,
			default: 2
		}
	} },
	node: { fields: {
		symbol: {
			kind: "string",
			required: true
		},
		includeCode: {
			kind: "boolean",
			default: false
		},
		file: { kind: "string" },
		line: {
			kind: "int",
			min: 1
		}
	} },
	status: { fields: {} },
	files: { fields: {
		path: { kind: "string" },
		pattern: { kind: "string" },
		format: {
			kind: "stringEnum",
			values: [
				"tree",
				"flat",
				"grouped"
			],
			default: "tree",
			passthrough: true
		},
		includeMetadata: {
			kind: "boolean",
			default: true
		},
		maxDepth: {
			kind: "int",
			min: 1
		}
	} }
};
/** Validate query params against spec whitelist + defaults. Returns toolParams or error string. */
function buildToolParams(action, body) {
	const spec = QUERY_SPECS[action];
	if (!spec) return { error: `unknown action: ${action}` };
	const allowed = new Set(["code_graph_id", ...Object.keys(spec.fields)]);
	for (const k of Object.keys(body)) if (!allowed.has(k)) return { error: `unexpected field: ${k}` };
	const params = {};
	for (const [name, rule] of Object.entries(spec.fields)) {
		const raw = body[name];
		if (!(raw !== void 0 && raw !== null)) {
			if (rule.required) return { error: `${name} is required` };
			if ("default" in rule && rule.default !== void 0) {
				if (rule.kind !== "stringEnum" || rule.passthrough !== false) params[name] = rule.default;
			}
			continue;
		}
		switch (rule.kind) {
			case "string":
				if (typeof raw !== "string" || !raw) return { error: `${name} must be non-empty string` };
				params[name] = raw;
				break;
			case "stringEnum":
				if (typeof raw !== "string" || !rule.values.includes(raw)) return { error: `${name} must be one of ${rule.values.join(", ")}` };
				if (rule.passthrough !== false) params[name] = raw;
				break;
			case "boolean":
				if (typeof raw !== "boolean") return { error: `${name} must be boolean` };
				params[name] = raw;
				break;
			case "int":
				if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw)) return { error: `${name} must be integer` };
				if (rule.min !== void 0 && raw < rule.min) return { error: `${name} must be >= ${rule.min}` };
				if (rule.max !== void 0 && raw > rule.max) return { error: `${name} must be <= ${rule.max}` };
				params[name] = raw;
				break;
		}
	}
	return { params };
}
function createCodeGraphRoutes(deps) {
	const app = new Hono();
	const { cgService, instancePool, publicBaseUrl } = deps;
	app.post("/create", async (c) => {
		const body = await c.req.json();
		const idFields = extractIdFields(c.req.header("x-tdai-service-id"), body);
		if (!idFields) return c.json(wrapError(400, "x-tdai-service-id header and team_id are required"), 400);
		const repoUrl = body.repo_url;
		if (typeof repoUrl !== "string" || !repoUrl) return c.json(wrapError(400, "repo_url is required"), 400);
		const branch = typeof body.branch === "string" && body.branch ? body.branch : "main";
		const repoName = typeof body.repo_name === "string" ? body.repo_name : void 0;
		const providerId = typeof body.provider_id === "string" ? body.provider_id : void 0;
		const secret = typeof body.secret === "string" ? body.secret : void 0;
		const username = typeof body.username === "string" ? body.username : void 0;
		if (providerId && providerId !== "ssh" && !secret) return c.json(wrapError(400, "secret is required when provider_id is set"), 400);
		const { row, existed } = cgService.create({
			service_id: idFields.service_id,
			team_id: idFields.team_id,
			repo_url: repoUrl,
			branch,
			repo_name: repoName,
			owner_user_id: idFields.user_id,
			user_id: idFields.user_id,
			agent_id: idFields.agent_id,
			task_id: idFields.task_id,
			credential: providerId && secret ? {
				provider_id: providerId,
				secret,
				username
			} : void 0
		});
		if (!existed && publicBaseUrl) {
			const serviceUrl = publicBaseUrl;
			const updated = cgService.updateServiceUrl(idFields.service_id, row.code_graph_id, serviceUrl);
			if (updated) return c.json(wrapOk(toCodeGraphDetail(updated)), 201);
		}
		return c.json(wrapOk(toCodeGraphDetail(row)), existed ? 200 : 201);
	});
	app.post("/list", async (c) => {
		const body = await c.req.json();
		const idFields = extractIdFields(c.req.header("x-tdai-service-id"), body);
		if (!idFields) return c.json(wrapError(400, "x-tdai-service-id header and team_id are required"), 400);
		const status = typeof body.status === "string" ? body.status : void 0;
		const limit = typeof body.limit === "number" ? body.limit : 20;
		const offset = typeof body.offset === "number" ? body.offset : 0;
		const items = cgService.list(idFields.service_id, idFields.team_id, {
			syncStatus: status,
			limit,
			offset
		});
		const total = cgService.count(idFields.service_id, idFields.team_id, status ? { syncStatus: status } : void 0);
		return c.json(wrapOk({
			items: items.map(toCodeGraphDetail),
			total
		}));
	});
	app.post("/get", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const cgId = body.code_graph_id;
		if (!isValidIdSegment(cgId)) return c.json(wrapError(400, "code_graph_id is required"), 400);
		const row = cgService.getById(serviceId, cgId);
		if (!row) return c.json(wrapError(404, "code graph not found"), 404);
		return c.json(wrapOk(toCodeGraphDetail(row)));
	});
	app.post("/update-meta", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const cgId = body.code_graph_id;
		if (!isValidIdSegment(cgId)) return c.json(wrapError(400, "code_graph_id is required"), 400);
		const patch = {};
		if (typeof body.repo_name === "string" && body.repo_name) patch.repo_name = body.repo_name;
		if (body.summary !== void 0) patch.summary = typeof body.summary === "string" ? body.summary : null;
		if (!patch.repo_name && patch.summary === void 0) return c.json(wrapError(400, "at least one of repo_name/summary must be provided"), 400);
		const updated = cgService.updateMeta(serviceId, cgId, patch);
		if (!updated) return c.json(wrapError(404, "code graph not found"), 404);
		return c.json(wrapOk(toCodeGraphDetail(updated)));
	});
	app.post("/sync", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const cgId = body.code_graph_id;
		if (!isValidIdSegment(cgId)) return c.json(wrapError(400, "code_graph_id is required"), 400);
		const requesterUserId = typeof body.user_id === "string" && body.user_id ? body.user_id : void 0;
		const row = cgService.getById(serviceId, cgId);
		if (!row) return c.json(wrapError(404, "code graph not found"), 404);
		const result = cgService.sync(serviceId, row.team_id, cgId, requesterUserId);
		if (result.kind === "not_found") return c.json(wrapError(404, "code graph not found"), 404);
		if (result.kind === "busy") return c.json({
			code: 409,
			message: "busy",
			data: {
				status: result.status,
				step: result.step
			}
		}, 409);
		return c.json(wrapOk({
			code_graph_id: result.row.code_graph_id,
			status: result.row.status
		}), 202);
	});
	/**
	* POST /build —— 本地目录构建：**不拉取**，用该资源已有目录的内容重建索引。
	*
	* 与 /sync 的区别：不 clone/fetch、不需要凭据、不走 SSRF 与协议白名单。
	* 典型用途：目录内容已就位只想重建索引；或把 failed 的资源修复为 ready
	* （成功分支无条件写 ready + 清 sync_error）。
	*
	* 仅内部/调试使用：鉴权沿用 /v3 的 KNOWLEDGE_SERVICE_KEY（fail-closed）。
	* 设计文档：MemoryKnowledge/docs/design/2026-10-12-codegraph-build-local-dir.md
	*/
	app.post("/build", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const cgId = body.code_graph_id;
		if (!isValidIdSegment(cgId)) return c.json(wrapError(400, "code_graph_id is required"), 400);
		const requesterUserId = typeof body.user_id === "string" && body.user_id ? body.user_id : void 0;
		const row = cgService.getById(serviceId, cgId);
		if (!row) return c.json(wrapError(404, "code graph not found"), 404);
		const result = cgService.build(serviceId, row.team_id, cgId, requesterUserId);
		if (result.kind === "not_found") return c.json(wrapError(404, "code graph not found"), 404);
		if (result.kind === "busy") return c.json({
			code: 409,
			message: "busy",
			data: {
				status: result.status,
				step: result.step
			}
		}, 409);
		if (result.kind === "empty_dir") return c.json(wrapError(400, "code directory is missing or empty"), 400);
		return c.json(wrapOk({
			code_graph_id: result.row.code_graph_id,
			status: result.row.status
		}), 202);
	});
	app.post("/delete", async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const cgIds = body.code_graph_ids;
		if (!Array.isArray(cgIds) || cgIds.length === 0) return c.json(wrapError(400, "code_graph_ids is required (non-empty array)"), 400);
		if (cgIds.length > 100) return c.json(wrapError(400, "code_graph_ids exceeds max 100"), 400);
		const result = {
			deleted_ids: [],
			failed: []
		};
		for (const id of cgIds) {
			if (!isValidIdSegment(id)) {
				result.failed.push({
					id: String(id),
					reason: "invalid id"
				});
				continue;
			}
			const row = cgService.getById(serviceId, id);
			if (!row) {
				result.failed.push({
					id,
					reason: "not found"
				});
				continue;
			}
			if (cgService.delete(serviceId, row.team_id, id)) result.deleted_ids.push(id);
			else result.failed.push({
				id,
				reason: "delete failed"
			});
		}
		return c.json(wrapOk(result));
	});
	for (const action of CODEGRAPH_QUERY_TOOL_NAMES) app.post(`/${action}`, async (c) => {
		const body = await c.req.json();
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const cgId = body.code_graph_id;
		if (!isValidIdSegment(cgId)) return c.json(wrapError(400, "code_graph_id is required"), 400);
		const row = cgService.getById(serviceId, cgId);
		if (!row) return c.json(wrapError(404, "code graph not found"), 404);
		if (row.status !== "ready") return c.json(wrapOk({
			text: "",
			isError: false
		}));
		let instance = instancePool.get(cgId);
		if (!instance && instancePool.loadIfMissing) {
			const dir = cgService.dirFor(serviceId, row.team_id, cgId);
			instance = await instancePool.loadIfMissing(cgId, dir);
		}
		if (!instance) return c.json(wrapError(503, "code graph instance not loaded"), 503);
		const built = buildToolParams(action, body);
		if ("error" in built) return c.json(wrapError(400, built.error), 400);
		const toolName = toCodeGraphToolName(action);
		if (!toolName) return c.json(wrapError(403, `unknown tool: ${action}`), 403);
		const result = await executeTool(instance, toolName, built.params);
		return c.json(wrapOk(result), result.isError ? 500 : 200);
	});
	return app;
}
//#endregion
//#region src/routes/health.ts
/**
* Health check route.
*/
function createHealthRoutes() {
	const app = new Hono();
	app.get("/health", (c) => {
		return c.json({
			status: "ok",
			timestamp: (/* @__PURE__ */ new Date()).toISOString()
		});
	});
	return app;
}
//#endregion
//#region src/routes/llm-binding.ts
/**
* LLM Binding Routes — internal, per-instance LLM routing config.
*
* Mounted under /v3/internal/llm-binding (prefix applied at server.ts).
* service_id is REQUIRED via the `x-tdai-service-id` header (unified KS convention),
* never in the body.
*
*   POST /set     upsert binding (proxy|byo). Idempotent — re-posting overwrites,
*                 which is how a lost binding is re-bound (TMC startup / manual curl).
*                 `api_key` 可选：不传时保留原值（仅对已存在的记录生效）；首次创建必填。
*   POST /status  read-side binding status (never returns api_key).
*   POST /list    列出所有 binding（不要求 service-id 头）。返回 has_api_key 标志，
*                 不返回 api_key 明文。供 Panel 启动时缓存状态用。
*
* These endpoints are internal (TMC control plane / operator curl). KS trusts the
* internal network like its other routes; no extra auth layer is added here.
*/
function isMode(v) {
	return v === "proxy" || v === "byo";
}
function asOptString(v) {
	return typeof v === "string" && v.length > 0 ? v : void 0;
}
function createLlmBindingRoutes(deps) {
	const app = new Hono();
	const { llmBindingStore } = deps;
	app.post("/set", async (c) => {
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		const body = await c.req.json().catch(() => ({}));
		const mode = body.mode;
		if (!isMode(mode)) return c.json(wrapError(400, "mode must be 'proxy' or 'byo'"), 400);
		const apiKey = asOptString(body.api_key);
		const proxyBaseUrl = asOptString(body.proxy_base_url);
		const baseUrl = asOptString(body.base_url);
		const enabled = body.enabled === void 0 ? void 0 : body.enabled !== false;
		if (mode === "proxy" && !proxyBaseUrl) return c.json(wrapError(400, "proxy mode requires proxy_base_url"), 400);
		if (mode === "byo" && !baseUrl) return c.json(wrapError(400, "byo mode requires base_url"), 400);
		if (!llmBindingStore.get(serviceId)) {
			if (!apiKey) return c.json(wrapError(400, `${mode} mode requires api_key on first set`), 400);
		}
		const row = llmBindingStore.upsert(serviceId, {
			mode,
			proxy_base_url: proxyBaseUrl ?? null,
			api_key: apiKey,
			base_url: baseUrl ?? null,
			enabled
		});
		return c.json(wrapOk({
			service_id: row.service_id,
			mode: row.mode,
			enabled: row.enabled,
			updated_at: row.updated_at
		}));
	});
	app.post("/status", async (c) => {
		const serviceId = c.req.header("x-tdai-service-id");
		if (!isValidIdSegment(serviceId)) return c.json(wrapError(400, "x-tdai-service-id header is required"), 400);
		return c.json(wrapOk(llmBindingStore.status(serviceId)));
	});
	app.post("/list", async (c) => {
		const items = llmBindingStore.listAll().map((r) => ({
			service_id: r.service_id,
			mode: r.mode,
			proxy_base_url: r.proxy_base_url,
			base_url: r.base_url,
			has_api_key: !!r.api_key && r.api_key.length > 0,
			enabled: r.enabled
		}));
		return c.json(wrapOk({ items }));
	});
	return app;
}
//#endregion
//#region src/routes/auto-sync.ts
/**
* Auto-Sync Admin Routes — 调度器状态查询 + 手动触发。
*
* Endpoints:
*   GET  /auto-sync/status   → 当前调度器状态（running/activeSyncs/scanning）+ 配置
*   POST /auto-sync/trigger  → 手动触发一轮全量扫描（fire-and-forget，立即返回）
*
* 路由挂载时无 prefix，由 server.ts 统一加 /v3。
*/
function createAutoSyncRoutes(deps) {
	const app = new Hono();
	const { scheduler, config } = deps;
	app.get("/auto-sync/status", (c) => {
		const status = scheduler.getStatus();
		return c.json(wrapOk({
			...status,
			config: {
				enabled: config.enabled,
				scanIntervalMs: config.scanIntervalMs,
				maxConcurrentSyncs: config.maxConcurrentSyncs
			}
		}));
	});
	app.post("/auto-sync/trigger", (c) => {
		if (!config.enabled) return c.json(wrapOk({
			triggered: false,
			reason: "auto-sync is disabled by KNOWLEDGE_AUTO_SYNC_ENABLED"
		}));
		scheduler.triggerScan();
		return c.json(wrapOk({ triggered: true }));
	});
	return app;
}
//#endregion
//#region src/routes/source-credential.ts
/**
* source-credential routes —— 外部知识源的令牌 CRUD（**按资源 id**）。
*
* 安全边界：
*   - 只进不出：PUT 接受明文令牌，任何响应都**不回吐** secret（GET 只给元数据）。
*   - 按资源隔离：主键 (service_id, resource_type, resource_id)，越权 → 404。
*   - 越权门控：PUT/DELETE 前必须确认该 resource_id 属于请求头 team_id，
*     否则 A 团队可给 B 团队的资源写凭据。
*   - 身份来自请求头（x-tdai-service-id / x-tdai-team-id / x-tdai-user-id），
*     绝不收 body 里的 user_id / team_id。
*
* 说明：本路由只做凭据存取，**不做**任何拉取 / 建图动作。
*/
const VALID_KINDS = ["bearer", "basic"];
const VALID_TYPES = ["code-graph", "wiki"];
function actor$2(c) {
	const serviceId = c.req.header("x-tdai-service-id");
	const teamId = c.req.header("x-tdai-team-id");
	const userId = c.req.header("x-tdai-user-id");
	if (!isValidIdSegment(serviceId) || !isValidIdSegment(teamId) || !isValidIdSegment(userId)) return null;
	return {
		serviceId,
		teamId,
		userId
	};
}
/** 解析并校验 resource_type + resource_id；成功后返回 ResourceRef。 */
function parseRef(serviceId, rawType, rawId) {
	if (typeof rawType !== "string" || !VALID_TYPES.includes(rawType)) return { error: `resource_type must be one of ${VALID_TYPES.join(", ")}` };
	if (typeof rawId !== "string" || !isValidIdSegment(rawId)) return { error: "resource_id is required and must be a valid id" };
	return {
		type: rawType,
		serviceId,
		resourceId: rawId
	};
}
/**
* 团队门控：确认 resource_id 属于 actor.teamId。
* 不存在或 team 不匹配 → 404（不区分，避免探测存在性）。
*/
function ensureTeamOwnership(store, actor, ref) {
	const row = ref.type === "code-graph" ? store.getCodeGraphById(actor.serviceId, ref.resourceId) : store.getWikiById(actor.serviceId, ref.resourceId);
	if (!row || row.team_id !== actor.teamId) return {
		ok: false,
		status: 404
	};
	return { ok: true };
}
function createSourceCredentialRoutes(deps) {
	const app = new Hono();
	const { credentialStore, store } = deps;
	app.get("/status", async (c) => {
		const who = actor$2(c);
		if (!who) return c.json(wrapError(400, "x-tdai-service-id/team-id/user-id headers are required"), 400);
		const refOrErr = parseRef(who.serviceId, c.req.query("resource_type"), c.req.query("resource_id"));
		if ("error" in refOrErr) return c.json(wrapError(400, refOrErr.error), 400);
		if (!ensureTeamOwnership(store, who, refOrErr).ok) return c.json(wrapError(404, "resource not found"), 404);
		const status = credentialStore.status(refOrErr);
		return c.json(wrapOk({
			configured: !!status,
			credential: status
		}));
	});
	app.delete("/delete", async (c) => {
		const who = actor$2(c);
		if (!who) return c.json(wrapError(400, "x-tdai-service-id/team-id/user-id headers are required"), 400);
		const refOrErr = parseRef(who.serviceId, c.req.query("resource_type"), c.req.query("resource_id"));
		if ("error" in refOrErr) return c.json(wrapError(400, refOrErr.error), 400);
		if (!ensureTeamOwnership(store, who, refOrErr).ok) return c.json(wrapError(404, "resource not found"), 404);
		if (!credentialStore.delete(refOrErr)) return c.json(wrapError(404, "credential not found"), 404);
		return c.json(wrapOk({ deleted: true }));
	});
	app.put("/put", async (c) => {
		const who = actor$2(c);
		if (!who) return c.json(wrapError(400, "x-tdai-service-id/team-id/user-id headers are required"), 400);
		const body = await c.req.json();
		const refOrErr = parseRef(who.serviceId, body.resource_type, body.resource_id);
		if ("error" in refOrErr) return c.json(wrapError(400, refOrErr.error), 400);
		const providerId = body.provider_id;
		if (typeof providerId !== "string" || !providerId) return c.json(wrapError(400, "provider_id is required"), 400);
		const secret = body.secret;
		if (typeof secret !== "string" || !secret) return c.json(wrapError(400, "secret is required"), 400);
		const kind = typeof body.cred_kind === "string" ? body.cred_kind : "bearer";
		if (!VALID_KINDS.includes(kind)) return c.json(wrapError(400, `cred_kind must be one of ${VALID_KINDS.join(", ")}`), 400);
		if (kind === "basic" && typeof body.username !== "string") return c.json(wrapError(400, "username is required for basic credential"), 400);
		if (!ensureTeamOwnership(store, who, refOrErr).ok) return c.json(wrapError(404, "resource not found"), 404);
		credentialStore.put(refOrErr, {
			kind,
			secret,
			username: typeof body.username === "string" ? body.username : void 0,
			extra: typeof body.extra === "object" && body.extra !== null ? body.extra : void 0
		}, providerId, who.userId);
		const status = credentialStore.status(refOrErr);
		return c.json(wrapOk({ credential: status }));
	});
	return app;
}
//#endregion
//#region src/routes/source-provider.ts
/**
* source-provider routes —— 已启用的外部来源列表（读部署配置）。
*
* Panel 前端据此渲染下拉，不在 Panel 侧重复配置（KS 是唯一真相源）。
*/
function createSourceProviderRoutes(deps = {}) {
	const app = new Hono();
	const registry = deps.registry ?? new CodeSourceRegistry();
	const wikiRegistry = deps.wikiRegistry ?? new WikiSourceRegistry();
	app.get("/code", (c) => c.json(wrapOk({ items: registry.list() })));
	app.get("/wiki", (c) => c.json(wrapOk({ items: wikiRegistry.list() })));
	app.get("/", (c) => c.json(wrapOk({
		code: registry.list(),
		wiki: wikiRegistry.list()
	})));
	return app;
}
//#endregion
//#region src/ssh-key/username.ts
/**
* username 安全化 —— 把任意 username 映射成**可安全用于文件名**的片段。
*
* 两个用途：
*   1. 满足需求「SSH 相关文件名带 username」
*   2. 防路径穿越：username 来自外部输入，绝不能直接拼进文件路径
*
* 纯函数、无 IO、无随机，便于单测。
*/
/** 文件名允许字符集（与 KS 的 ID_SEGMENT_PATTERN 同源思路，额外放开 `.`）。 */
const SAFE_RE = /[^A-Za-z0-9_.-]/g;
/** 截断长度上限（文件名长度保护）。 */
const MAX_LEN = 64;
/** username → 文件名安全片段。永不含 `/`、永不为 `..`、永不为空。 */
function sanitizeUsername(username) {
	const truncated = (username ?? "").trim().replace(SAFE_RE, "_").slice(0, MAX_LEN);
	if (/^\.+$/.test(truncated)) return truncated.replace(/\./g, "_");
	return truncated || "unknown";
}
/**
* sanitize 碰撞时的区分后缀：sha256(username) 前 8 位。
*
* 不同原始 username 可能 sanitize 出同一片段。用它做后缀可保证：
*   - 同一 username → 永远同一把 key（稳定，不会每次变）
*   - 不同 username → 永不串号
*/
function collisionSuffix(username) {
	return createHash("sha256").update(username, "utf8").digest("hex").slice(0, 8);
}
/**
* 判定某个已存在的私钥文件是否属于该 username。
*
* 依据同目录的 `<basename>.owner` 标记文件内容。
* 标记文件缺失时**视为不属于**（保守）：宁可换一个带后缀的文件名，
* 也不能让 A 用户误用 B 用户的私钥。
*/
function ownerMatches(ownerFileContent, username) {
	if (ownerFileContent === null) return false;
	return ownerFileContent.trim() === username;
}
//#endregion
//#region src/ssh-key/store.ts
/**
* SshKeyStore —— 每用户 SSH 密钥对的落盘实现。
*
* 目录布局（root 默认 `${KNOWLEDGE_DATA_DIR}/ssh-keys`，可用 KNOWLEDGE_SSH_KEY_DIR 覆盖）：
*   <root>/<service_id>/
*     ├── id_rsa_<safe>              0600  私钥
*     ├── id_rsa_<safe>.pub          0644  公钥
*     ├── id_rsa_<safe>.owner        0600  原始 username（碰撞判定用）
*     └── known_hosts                0600  StrictHostKeyChecking=accept-new 落点
*
* 安全：
*   - ssh-keygen 用 spawn + args 数组，无 shell、无用户输入拼接
*   - 目录 0700 / 私钥 0600；响应与日志只出现 public_key，绝不出现私钥内容
*   - 并发 ensure 用 in-flight Promise 去重，避免两个 ssh-keygen 写同一文件产生半截私钥
*
* 设计文档：MemoryPanel/docs/design/2026-10-10-codegraph-ssh-clone.md §2.3
*/
const log$6 = createLogger$1("ssh-key-store");
var SshKeygenError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "SshKeygenError";
	}
};
/** ssh-keygen 单次执行超时（正常 4096 位 < 1s；留足余量防 /dev/random 阻塞）。 */
const KEYGEN_TIMEOUT_MS = 3e4;
var SshKeyStore = class {
	rootDir;
	bits;
	/** (serviceId, username) → in-flight ensure Promise，防并发重复生成。 */
	inFlight = /* @__PURE__ */ new Map();
	constructor(opts) {
		this.rootDir = opts.rootDir;
		this.bits = opts.bits ?? 4096;
	}
	async ensure(serviceId, username) {
		const cacheKey = `${serviceId}::${username}`;
		const existing = this.inFlight.get(cacheKey);
		if (existing) return existing;
		const task = this.doEnsure(serviceId, username).finally(() => {
			this.inFlight.delete(cacheKey);
		});
		this.inFlight.set(cacheKey, task);
		return task;
	}
	get(serviceId, username) {
		const base = this.resolveBaseName(serviceId, username);
		return this.readExisting(serviceId, base);
	}
	/**
	* 解析该用户私钥的基名（不含目录）。
	*
	* 规则（§2.3）：
	*   1. 首选 `id_rsa_<safe>`
	*   2. 若该基名已被**另一个** username 占用（.owner 不匹配）→ `id_rsa_<safe>_<sha256[:8]>`
	*/
	resolveBaseName(serviceId, username) {
		const safe = sanitizeUsername(username);
		const preferred = `id_rsa_${safe}`;
		const ownerFile = this.pathFor(serviceId, `${preferred}.owner`);
		if (!existsSync$1(ownerFile)) return preferred;
		try {
			if (ownerMatches(readFileSync$1(ownerFile, "utf8"), username)) return preferred;
		} catch {}
		return `id_rsa_${safe}_${collisionSuffix(username)}`;
	}
	dirFor(serviceId) {
		return join$1(this.rootDir, serviceId);
	}
	pathFor(serviceId, filename) {
		return join$1(this.dirFor(serviceId), filename);
	}
	/** 读回已存在的密钥；任一文件缺失/不可读 → null（当作不存在）。 */
	readExisting(serviceId, base) {
		const keyPath = this.pathFor(serviceId, base);
		const pubPath = this.pathFor(serviceId, `${base}.pub`);
		if (!existsSync$1(keyPath) || !existsSync$1(pubPath)) return null;
		try {
			const publicKey = readFileSync$1(pubPath, "utf8").trim();
			if (!publicKey) return null;
			return {
				keyPath,
				pubPath,
				knownHostsPath: this.pathFor(serviceId, "known_hosts"),
				publicKey,
				created: false
			};
		} catch {
			return null;
		}
	}
	async doEnsure(serviceId, username) {
		const dir = this.dirFor(serviceId);
		mkdirSync$1(dir, {
			recursive: true,
			mode: 448
		});
		try {
			chmodSync(dir, 448);
		} catch {}
		const base = this.resolveBaseName(serviceId, username);
		const already = this.readExisting(serviceId, base);
		if (already) return already;
		const keyPath = this.pathFor(serviceId, base);
		const pubPath = this.pathFor(serviceId, `${base}.pub`);
		const ownerPath = this.pathFor(serviceId, `${base}.owner`);
		const knownHostsPath = this.pathFor(serviceId, "known_hosts");
		for (const p of [keyPath, pubPath]) if (existsSync$1(p)) try {
			rmSync(p, { force: true });
		} catch {}
		const comment = `tdai-codegraph:${username}`;
		await this.runKeygen(keyPath, comment);
		try {
			chmodSync(keyPath, 384);
		} catch {}
		try {
			chmodSync(pubPath, 420);
		} catch {}
		try {
			writeFileSync$1(ownerPath, username, { mode: 384 });
			chmodSync(ownerPath, 384);
		} catch (err) {
			log$6.warn("ssh-key owner marker write failed", {
				serviceId,
				username,
				error: err instanceof Error ? err.message : String(err)
			});
		}
		if (!existsSync$1(knownHostsPath)) try {
			writeFileSync$1(knownHostsPath, "", { mode: 384 });
		} catch {}
		try {
			chmodSync(knownHostsPath, 384);
		} catch {}
		const publicKey = readFileSync$1(pubPath, "utf8").trim();
		log$6.info("ssh-key generated", {
			serviceId,
			username,
			base
		});
		return {
			keyPath,
			pubPath,
			knownHostsPath,
			publicKey,
			created: true
		};
	}
	/**
	* 执行 ssh-keygen。args 数组、无 shell —— username 只作为 -C 参数值传入，
	* 不经任何 shell 解析，从原理上消除命令注入。
	*/
	runKeygen(keyPath, comment) {
		return new Promise((resolve, reject) => {
			const child = spawn$1("ssh-keygen", [
				"-t",
				"rsa",
				"-b",
				String(this.bits),
				"-m",
				"PEM",
				"-N",
				"",
				"-C",
				comment,
				"-f",
				keyPath,
				"-q"
			], { stdio: [
				"ignore",
				"pipe",
				"pipe"
			] });
			let stderr = "";
			child.stderr.on("data", (chunk) => {
				stderr += chunk.toString("utf8");
			});
			const timer = setTimeout(() => {
				child.kill("SIGKILL");
				reject(new SshKeygenError("ssh-keygen timed out"));
			}, KEYGEN_TIMEOUT_MS);
			child.on("error", (err) => {
				clearTimeout(timer);
				if (err.code === "ENOENT") {
					reject(new SshKeygenError("ssh-keygen not found in container (image must install openssh-client)"));
					return;
				}
				reject(new SshKeygenError(`ssh-keygen failed to start: ${err.message}`));
			});
			child.on("close", (code) => {
				clearTimeout(timer);
				if (code === 0) {
					resolve();
					return;
				}
				reject(new SshKeygenError(`ssh-keygen exited ${code}: ${(stderr.split("\n").find((l) => l.trim())?.trim() ?? "").slice(0, 300)}`));
			});
		});
	}
};
//#endregion
//#region src/routes/ssh-key.ts
/**
* ssh-key routes —— 每用户 SSH 密钥对的获取 / 生成。
*
* 安全边界：
*   - **响应只回 `public_key`**，私钥路径与内容永不出进程。
*   - 身份只取自请求头（x-tdai-service-id / x-tdai-team-id / x-tdai-user-id），
*     **绝不接受 body 里的 user_id** —— 否则 A 可冒用 B 的身份取到 B 的公钥
*     （拿到公钥本身不致命，但配合社工/平台侧配置会造成实际风险）。
*   - 挂在 /v3 下，受 KNOWLEDGE_SERVICE_KEY 保护（fail-closed）。
*
* 设计文档：MemoryPanel/docs/design/2026-10-10-codegraph-ssh-clone.md §4.1
*/
const log$5 = createLogger$1("ssh-key-route");
/** 身份三元组（全从 header 取）。 */
function actor$1(c) {
	const serviceId = c.req.header("x-tdai-service-id");
	const teamId = c.req.header("x-tdai-team-id");
	const userId = c.req.header("x-tdai-user-id");
	if (!isValidIdSegment(serviceId) || !isValidIdSegment(teamId) || !isValidIdSegment(userId)) return null;
	return {
		serviceId,
		teamId,
		userId
	};
}
function createSshKeyRoutes(deps) {
	const app = new Hono();
	const { sshKeyStore } = deps;
	/**
	* POST /ensure —— 取（必要时生成）当前用户的密钥对。
	*
	* 幂等：第二次调用返回同一把 key（created=false）。
	*/
	app.post("/ensure", async (c) => {
		const who = actor$1(c);
		if (!who) return c.json(wrapError(400, "x-tdai-service-id/team-id/user-id headers are required"), 400);
		try {
			const info = await sshKeyStore.ensure(who.serviceId, who.userId);
			return c.json(wrapOk({
				public_key: info.publicKey,
				created: info.created,
				username: who.userId
			}));
		} catch (err) {
			if (err instanceof SshKeygenError) {
				log$5.error("ssh-keygen failed", {
					serviceId: who.serviceId,
					username: who.userId,
					error: err.message
				});
				return c.json(wrapError(500, `SSH_KEYGEN_FAILED: ${err.message}`), 500);
			}
			const msg = err instanceof Error ? err.message : String(err);
			log$5.error("ssh-key ensure failed", {
				serviceId: who.serviceId,
				username: who.userId,
				error: msg
			});
			return c.json(wrapError(500, `SSH_KEY_ENSURE_FAILED: ${msg}`), 500);
		}
	});
	/**
	* POST /get —— 只读：取已存在的公钥；未生成 → 404（**不生成**）。
	* 供「我的 SSH 公钥」重复查看用。
	*/
	app.post("/get", async (c) => {
		const who = actor$1(c);
		if (!who) return c.json(wrapError(400, "x-tdai-service-id/team-id/user-id headers are required"), 400);
		const info = sshKeyStore.get(who.serviceId, who.userId);
		if (!info) return c.json(wrapError(404, "SSH_KEY_NOT_FOUND"), 404);
		return c.json(wrapOk({
			public_key: info.publicKey,
			created: false,
			username: who.userId
		}));
	});
	return app;
}
//#endregion
//#region src/wiki-source/routes.ts
/**
* wiki-source routes —— 外部 wiki 的列文档 / 导入。
*
* **只做拉取与写盘，不触发 ingest**（文档 §3.1 第 ⑦ 步）：
* 外部导入与手工上传共用同一个 Ingest 入口，差别只在文件来源。
*
* 认证由 KS 注入：从 credentialStore 按 wiki_id 取凭据，
* 组装成 SourceContext 传给 provider；provider 不自行读库。
*/
function actor(c) {
	const serviceId = c.req.header("x-tdai-service-id");
	const teamId = c.req.header("x-tdai-team-id");
	const userId = c.req.header("x-tdai-user-id");
	if (!isValidIdSegment(serviceId) || !isValidIdSegment(teamId) || !isValidIdSegment(userId)) return null;
	return {
		serviceId,
		teamId,
		userId
	};
}
function createWikiSourceRoutes(deps) {
	const app = new Hono();
	/**
	* POST /list —— resolveRoot + listPages，返回可勾选的节点树（扁平）。
	*
	* body: { wiki_id, source_url, provider_id, crawl?: { mode?, maxDepth? } }
	* crawl 省略 → 用 provider 的 defaultCrawlMode。
	*/
	app.post("/list", async (c) => {
		const a = actor(c);
		if (!a) return c.json(wrapError(401, "missing or invalid identity headers"));
		let body;
		try {
			body = await c.req.json();
		} catch {
			return c.json(wrapError(400, "invalid JSON body"));
		}
		const wikiId = typeof body.wiki_id === "string" ? body.wiki_id : "";
		const sourceUrl = typeof body.source_url === "string" ? body.source_url : "";
		const providerId = typeof body.provider_id === "string" ? body.provider_id : "";
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"));
		if (!sourceUrl) return c.json(wrapError(400, "source_url is required"));
		if (!providerId) return c.json(wrapError(400, "provider_id is required"));
		let crawl;
		if (body.crawl && typeof body.crawl === "object") {
			const raw = body.crawl;
			const mode = raw.mode;
			if (mode !== void 0 && mode !== "tree" && mode !== "links") return c.json(wrapError(400, "crawl.mode must be 'tree' or 'links'"));
			const maxDepth = raw.maxDepth;
			if (maxDepth !== void 0) {
				if (typeof maxDepth !== "number" || !Number.isInteger(maxDepth) || maxDepth < 1) return c.json(wrapError(400, "crawl.maxDepth must be an integer >= 1"));
			}
			crawl = {
				...mode ? { mode } : {},
				...typeof maxDepth === "number" ? { maxDepth } : {}
			};
		}
		const ref = {
			type: "wiki",
			serviceId: a.serviceId,
			resourceId: wikiId
		};
		const cred = deps.credentialStore.get(ref);
		if (!cred) return c.json(wrapError(401, "NEED_CREDENTIAL: no credential for this wiki"));
		const status = deps.credentialStore.status(ref);
		try {
			const { provider, ctx } = deps.registry.contextFor(status?.provider_id ?? providerId, cred.secret, cred.username);
			const root = await provider.resolveRoot(ctx, sourceUrl);
			const pages = await provider.listPages(ctx, root, crawl);
			return c.json(wrapOk({
				root,
				pages,
				importable: pages.filter((p) => !p.isDir).length
			}));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return c.json(wrapError(502, `list failed: ${msg}`));
		}
	});
	/**
	* POST /import —— 拉取 + 写盘（后台语义：此处同步执行完再返回）。
	*
	* body: { wiki_id, source_url, provider_id, page_ids? }
	*   page_ids 省略 → 导入全部非目录节点
	*/
	app.post("/import", async (c) => {
		const a = actor(c);
		if (!a) return c.json(wrapError(401, "missing or invalid identity headers"));
		let body;
		try {
			body = await c.req.json();
		} catch {
			return c.json(wrapError(400, "invalid JSON body"));
		}
		const wikiId = typeof body.wiki_id === "string" ? body.wiki_id : "";
		const sourceUrl = typeof body.source_url === "string" ? body.source_url : "";
		const providerId = typeof body.provider_id === "string" ? body.provider_id : "";
		const pageIds = Array.isArray(body.page_ids) ? body.page_ids.filter((x) => typeof x === "string") : void 0;
		if (!isValidIdSegment(wikiId)) return c.json(wrapError(400, "wiki_id is required"));
		if (!sourceUrl) return c.json(wrapError(400, "source_url is required"));
		if (!providerId) return c.json(wrapError(400, "provider_id is required"));
		const ref = {
			type: "wiki",
			serviceId: a.serviceId,
			resourceId: wikiId
		};
		const cred = deps.credentialStore.get(ref);
		if (!cred) return c.json(wrapError(401, "NEED_CREDENTIAL: no credential for this wiki"));
		const status = deps.credentialStore.status(ref);
		try {
			const result = await runImport({
				registry: deps.registry,
				wikiService: deps.wikiService,
				providerId: status?.provider_id ?? providerId,
				secret: cred.secret,
				username: cred.username,
				serviceId: a.serviceId,
				teamId: a.teamId,
				wikiId,
				sourceUrl,
				pageIds
			});
			return c.json(wrapOk(result));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return c.json(wrapError(502, `import failed: ${msg}`));
		}
	});
	return app;
}
//#endregion
//#region src/middleware/response-envelope.ts
const log$4 = createLogger$1("http");
const MAX_BODY_LOG = 500;
function truncate(s, max) {
	return s.length <= max ? s : s.slice(0, max) + `…[+${s.length - max}]`;
}
/** 提取 request body 的关键字段（避免打全量，只打 ID 类字段便于关联）。 */
function pickReqFields(body) {
	if (!body || typeof body !== "object") return {};
	const b = body;
	const out = {};
	for (const k of [
		"wiki_id",
		"code_graph_id",
		"knowledge_id",
		"wiki_ids",
		"code_graph_ids",
		"knowledge_ids",
		"team_id",
		"repo_url",
		"branch",
		"filename",
		"filenames",
		"refs",
		"tool_name",
		"query",
		"path"
	]) if (k in b) out[k] = b[k];
	return out;
}
function accessLog() {
	return async (c, next) => {
		const t0 = Date.now();
		const route = `${c.req.method} ${c.req.path}`;
		const requestId = c.req.header("x-request-id") || crypto.randomUUID();
		c.set("requestId", requestId);
		let reqBody = void 0;
		if (c.req.method === "POST" || c.req.method === "PUT") try {
			const raw = await c.req.text();
			reqBody = raw ? JSON.parse(raw) : void 0;
		} catch {}
		await next();
		const ms = Date.now() - t0;
		const status = c.res.status;
		log$4.info(`${route} → ${status} (${ms}ms)`);
		if (status >= 400) {
			const logExtra = {
				status,
				...pickReqFields(reqBody)
			};
			try {
				const respText = await c.res.text();
				logExtra.responseBody = truncate(respText, MAX_BODY_LOG);
				c.res = new Response(respText, {
					status: c.res.status,
					headers: c.res.headers
				});
			} catch {}
			log$4.warn(`${route} error`, logExtra);
		}
	};
}
//#endregion
//#region src/middleware/error-handler.ts
const log$3 = createLogger$1("error-handler");
function errorHandler(err, c) {
	const msg = err instanceof Error ? err.message : String(err);
	log$3.error(`unhandled error: ${msg}`);
	return c.json(wrapError(500, msg), 500);
}
//#endregion
//#region src/middleware/auth.ts
/**
* Service-to-service auth middleware.
*
* 模型（对齐 MemoryCore gateway 的 Layer 1 Bearer 语义）：
*   - KNOWLEDGE_SERVICE_KEY 为空  → 不启用鉴权，全部放行（向后兼容本地/开发部署）；
*   - KNOWLEDGE_SERVICE_KEY 非空  → /v3 下除只读白名单外的端点均要求
*     `Authorization: Bearer <serviceKey>`，缺失/错误一律 401（fail-closed）。
*
* 只读白名单（Agent 直连面）保持开放：
*   tools/list、tools/call（Agent 自发现与只读工具执行）、wiki/code-graph 查询类、
*   source-credential/status（元数据不含 secret）、source-provider 列表、
*   auto-sync/status。
* 注意：llm-binding 的 status/list 虽不回显 api_key 明文，但会暴露 binding
* 存在性与 base_url（侦察价值），故不放行——唯一调用方 Panel 均携带 key。
* 写/管理面（wiki ingest、raw/page write、llm-binding/set、source-credential/put、
* auto-sync/trigger 等）一律需要 key —— 新增端点默认受保护。
*
* /health、/docs、/openapi.json 挂在 api 子 app 之外（server.ts），不受本中间件影响。
*/
const log$2 = createLogger$1("auth");
/**
* Timing-safe 字符串比较。长度不同时也对自身做一次比较，
* 避免通过响应时序泄露 key 长度。
*/
function safeEqual(a, b) {
	const ba = Buffer.from(a, "utf8");
	const bb = Buffer.from(b, "utf8");
	if (ba.length !== bb.length) {
		timingSafeEqual(ba, ba);
		return false;
	}
	return timingSafeEqual(ba, bb);
}
/**
* 只读白名单（相对 apiPrefix 的路径，如 "/tools/list"）。
* key 启用后这些端点仍无需鉴权。
*/
const READONLY_POST_PATHS = new Set([
	"/tools/list",
	"/tools/call",
	"/wiki/get",
	"/wiki/list",
	"/wiki/raw/ls",
	"/wiki/raw/read",
	"/wiki/page/ls",
	"/wiki/page/read",
	"/wiki/graph",
	"/wiki/search",
	"/code-graph/list",
	"/code-graph/get"
]);
const READONLY_GET_PATHS = new Set(["/source-credential/status", "/auto-sync/status"]);
/** source-provider 下全是 GET 只读列表端点，前缀放行。 */
const READONLY_GET_PREFIXES = ["/source-provider"];
function isReadonlyPath(method, path) {
	if (method === "POST") return READONLY_POST_PATHS.has(path);
	if (method === "GET") return READONLY_GET_PATHS.has(path) || READONLY_GET_PREFIXES.some((p) => path.startsWith(p));
	return false;
}
/** 纯函数：校验 Authorization header 是否为 `Bearer <serviceKey>`。 */
function verifyBearer(authHeader, serviceKey) {
	if (!authHeader) return false;
	const m = /^Bearer\s+(\S+)\s*$/i.exec(authHeader);
	if (!m) return false;
	return safeEqual(m[1], serviceKey);
}
/**
* Hono 中间件工厂。挂在 /v3 子 app 上（server.ts），
* c.req.path 为完整路径，先 strip apiPrefix 再匹配白名单。
*/
function createServiceAuthMiddleware(cfg, apiPrefix) {
	return async (c, next) => {
		if (!cfg.serviceKey) return next();
		const full = c.req.path;
		const path = full.startsWith(apiPrefix) ? full.slice(apiPrefix.length) : full;
		if (isReadonlyPath(c.req.method, path)) return next();
		if (verifyBearer(c.req.header("authorization"), cfg.serviceKey)) return next();
		log$2.warn(`rejected unauthenticated request: ${c.req.method} ${full}`);
		return c.json(wrapError(401, "unauthorized: valid service key required"), 401);
	};
}
//#endregion
//#region src/clickhouse-telemetry.ts
const log$1 = createLogger$1("clickhouse-telemetry");
const REQUEST_BODY_MAX_BYTES = 512;
const MAX_BUFFER_ROWS = 1e4;
const RETAINED_BUFFER_ROWS = 5e3;
const SENSITIVE_KEY_PATTERN = /(?:authorization|api[_-]?key|access[_-]?token|password|secret|token|credential)/i;
function toClickHouseTimestamp(date) {
	return new Date(date.getTime() + 480 * 60 * 1e3).toISOString().replace("T", " ").replace("Z", "");
}
function header(headers, name) {
	return headers.get(name)?.trim() ?? "";
}
function parseTurnSeq(value) {
	const parsed = Number.parseInt(value, 10);
	return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}
function redact(value) {
	if (Array.isArray(value)) return value.map(redact);
	if (!value || typeof value !== "object") return value;
	const output = {};
	for (const [key, child] of Object.entries(value)) output[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : redact(child);
	return output;
}
function truncateUtf8(value, maxBytes) {
	const bytes = Buffer.from(value, "utf8");
	if (bytes.length <= maxBytes) return value;
	return bytes.subarray(0, maxBytes).toString("utf8").replace(/\uFFFD$/u, "");
}
function sanitizeToolCallBody(rawBody) {
	if (!rawBody) return {
		body: "",
		toolName: ""
	};
	try {
		const parsed = JSON.parse(rawBody);
		const rawToolName = typeof parsed.tool_name === "string" ? parsed.tool_name : parsed.name;
		const toolName = typeof rawToolName === "string" ? rawToolName.slice(0, 128) : "";
		return {
			body: truncateUtf8(JSON.stringify(redact(parsed)), REQUEST_BODY_MAX_BYTES),
			toolName
		};
	} catch {
		return {
			body: "[UNPARSEABLE_BODY]",
			toolName: ""
		};
	}
}
function buildKnowledgeToolCallRow(input) {
	const { body, toolName } = sanitizeToolCallBody(input.rawBody);
	return {
		timestamp: toClickHouseTimestamp(input.timestamp ?? /* @__PURE__ */ new Date()),
		session_key: header(input.headers, "x-conversation-id"),
		turn_seq: parseTurnSeq(header(input.headers, "x-tdai-turn-seq")),
		space_id: header(input.headers, "x-tdai-space-id"),
		user_id: header(input.headers, "x-tdai-user-id"),
		team_id: header(input.headers, "x-tdai-team-id"),
		agent_id: header(input.headers, "x-tdai-agent-id"),
		agent_source: header(input.headers, "x-tdai-agent-source") || "unknown",
		kind: "bridge_call",
		bridge_source: "knowledge-service",
		initiated_tool: toolName,
		executed_endpoint: toolName ? `tools/call/${toolName}` : "tools/call",
		request_body: body,
		request_body_hash: body ? createHash("sha256").update(body).digest("hex").slice(0, 16) : "",
		upstream_status: input.status,
		elapsed_ms: Math.max(0, Math.round(input.elapsedMs)),
		source_tag: "knowledge",
		host: process.env.HOSTNAME ?? ""
	};
}
function quoteIdentifier(identifier) {
	return `\`${identifier}\``;
}
function qualifiedTable(config) {
	return `${quoteIdentifier(config.database)}.${quoteIdentifier(config.table)}`;
}
function tableDdl(config) {
	const ttl = config.ttlDays > 0 ? `TTL toDateTime(timestamp) + INTERVAL ${config.ttlDays} DAY` : "";
	return [
		`CREATE TABLE IF NOT EXISTS ${qualifiedTable(config)} (`,
		"  timestamp DateTime64(3, 'Asia/Shanghai'),",
		"  session_key String,",
		"  turn_seq UInt32 DEFAULT 0,",
		"  space_id String,",
		"  user_id String,",
		"  team_id String DEFAULT '',",
		"  agent_id String DEFAULT '',",
		"  agent_source LowCardinality(String),",
		"  kind LowCardinality(String),",
		"  bridge_source LowCardinality(String) DEFAULT '',",
		"  initiated_tool String,",
		"  executed_endpoint String,",
		"  request_body String CODEC(ZSTD(3)),",
		"  request_body_hash FixedString(16) DEFAULT '',",
		"  upstream_status UInt16 DEFAULT 0,",
		"  elapsed_ms UInt32 DEFAULT 0,",
		"  source_tag LowCardinality(String) DEFAULT 'proxy',",
		"  host LowCardinality(String)",
		") ENGINE = MergeTree()",
		"ORDER BY (space_id, session_key, timestamp)",
		ttl
	].filter(Boolean).join("\n");
}
var DisabledKnowledgeTelemetry = class {
	async initialize() {}
	recordToolCall() {}
	async shutdown() {}
};
var ClickHouseKnowledgeTelemetry = class {
	buffer = [];
	timer = null;
	flushing = null;
	constructor(config, fetchImpl = fetch) {
		this.config = config;
		this.fetchImpl = fetchImpl;
	}
	async initialize() {
		try {
			await this.executeQuery(tableDdl(this.config));
			log$1.info("ClickHouse knowledge telemetry initialized", {
				database: this.config.database,
				table: this.config.table
			});
		} catch (err) {
			log$1.warn("ClickHouse telemetry table initialization failed; requests remain available", { error: err instanceof Error ? err.message : String(err) });
		}
		this.timer = setInterval(() => void this.flush(), this.config.flushIntervalMs);
		this.timer.unref?.();
	}
	recordToolCall(input) {
		try {
			this.buffer.push(buildKnowledgeToolCallRow(input));
			this.trimBuffer();
			if (this.buffer.length >= this.config.flushThreshold) this.flush();
		} catch {}
	}
	async shutdown() {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		await this.flush();
		if (this.buffer.length > 0) await this.flush();
	}
	async flush() {
		if (this.flushing) return this.flushing;
		if (this.buffer.length === 0) return;
		const rows = this.buffer.splice(0);
		this.flushing = this.insertRows(rows).catch((err) => {
			this.buffer.unshift(...rows);
			this.trimBuffer();
			log$1.warn("ClickHouse telemetry flush failed", {
				rows: rows.length,
				error: err instanceof Error ? err.message : String(err)
			});
		}).finally(() => {
			this.flushing = null;
		});
		return this.flushing;
	}
	trimBuffer() {
		if (this.buffer.length <= MAX_BUFFER_ROWS) return;
		const dropped = this.buffer.length - RETAINED_BUFFER_ROWS;
		this.buffer = this.buffer.slice(-RETAINED_BUFFER_ROWS);
		log$1.warn("ClickHouse telemetry buffer overflow", { dropped });
	}
	async insertRows(rows) {
		const payload = rows.map((row) => JSON.stringify(row)).join("\n");
		await this.executeQuery(`INSERT INTO ${qualifiedTable(this.config)} FORMAT JSONEachRow`, payload);
	}
	async executeQuery(query, data = "") {
		const url = new URL(this.config.url);
		url.searchParams.set("query", query);
		const headers = { "content-type": "text/plain; charset=utf-8" };
		if (this.config.user) headers["x-clickhouse-user"] = this.config.user;
		if (this.config.password) headers["x-clickhouse-key"] = this.config.password;
		const response = await this.fetchImpl(url, {
			method: "POST",
			headers,
			body: data,
			signal: AbortSignal.timeout(this.config.requestTimeoutMs)
		});
		if (!response.ok) {
			const detail = truncateUtf8(await response.text(), 256);
			throw new Error(`ClickHouse HTTP ${response.status}: ${detail}`);
		}
	}
};
function createKnowledgeTelemetry(config, fetchImpl) {
	return config.enabled ? new ClickHouseKnowledgeTelemetry(config, fetchImpl) : new DisabledKnowledgeTelemetry();
}
function createKnowledgeTelemetryMiddleware(telemetry) {
	return async (c, next) => {
		const startedAt = performance.now();
		const bodyCache = c.req.bodyCache;
		let bodyPromise;
		if (bodyCache.text !== void 0) bodyPromise = Promise.resolve(bodyCache.text).catch(() => "");
		else if (bodyCache.json !== void 0) bodyPromise = Promise.resolve(bodyCache.json).then((body) => JSON.stringify(body)).catch(() => "");
		else try {
			bodyPromise = c.req.raw.clone().text().catch(() => "");
		} catch {
			bodyPromise = Promise.resolve("");
		}
		await next();
		telemetry.recordToolCall({
			headers: c.req.raw.headers,
			rawBody: await bodyPromise,
			status: c.res.status,
			elapsedMs: performance.now() - startedAt
		});
	};
}
//#endregion
//#region src/analytics-routes.ts
/**
* Knowledge analytics routes (/v3/analytics/*, 5 endpoints).
*
* Queries tool_call_logs (source_tag='knowledge') from the same CH
* that KnowledgeTelemetry writes to. Uses raw fetch (no @clickhouse/client).
*
* Auth: x-tdai-service-id required (same trust model as other Knowledge routes).
* CH config fully reused from KNOWLEDGE_CLICKHOUSE_* — zero additional config.
*/
async function chQuery(config, sql, fetchImpl = globalThis.fetch) {
	const url = new URL(config.url);
	url.searchParams.set("database", config.database);
	const headers = { "content-type": "text/plain; charset=utf-8" };
	if (config.user) headers["x-clickhouse-user"] = config.user;
	if (config.password) headers["x-clickhouse-key"] = config.password;
	const response = await fetchImpl(url, {
		method: "POST",
		headers,
		body: sql.trimEnd().endsWith("FORMAT JSON") ? sql : `${sql}\nFORMAT JSON`,
		signal: AbortSignal.timeout(config.requestTimeoutMs || 3e4)
	});
	if (!response.ok) {
		const detail = await response.text().catch(() => "");
		throw new Error(`CH query failed: HTTP ${response.status} — ${detail.slice(0, 200)}`);
	}
	return (await response.json()).data ?? [];
}
async function chPing(config, fetchImpl = globalThis.fetch) {
	try {
		const url = new URL(config.url);
		url.searchParams.set("query", "SELECT 1");
		const headers = {};
		if (config.user) headers["x-clickhouse-user"] = config.user;
		if (config.password) headers["x-clickhouse-key"] = config.password;
		return (await fetchImpl(url, {
			method: "GET",
			headers,
			signal: AbortSignal.timeout(5e3)
		})).ok;
	} catch {
		return false;
	}
}
async function chTableExists(config, table, fetchImpl = globalThis.fetch) {
	try {
		const rows = await chQuery(config, `EXISTS TABLE ${table}`, fetchImpl);
		return rows.length > 0 && rows[0].result === 1;
	} catch {
		return false;
	}
}
function safeStr(v) {
	return v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}
function timeClause(p) {
	if (p.from) {
		let clause = `timestamp >= parseDateTime64BestEffort('${safeStr(p.from)}')`;
		if (p.to) clause += ` AND timestamp <= parseDateTime64BestEffort('${safeStr(p.to)}')`;
		return clause;
	}
	return `timestamp >= now() - INTERVAL ${[
		1,
		7,
		30,
		90
	].includes(p.days ?? 7) ? p.days ?? 7 : 7} DAY`;
}
function spaceClause(p) {
	if (!p.space_id) return "";
	return `AND space_id = '${safeStr(p.space_id)}'`;
}
const TABLE = "tool_call_logs";
const BASE_WHERE = `kind = 'bridge_call' AND executed_endpoint != ''`;
function ok(data) {
	return {
		code: 0,
		message: "ok",
		data
	};
}
function err(code, message) {
	return {
		code,
		message,
		data: null
	};
}
function createAnalyticsRoutes(analyticsConfig, fetchImpl) {
	const router = new Hono();
	const chConfig = analyticsConfig.clickhouse;
	const doFetch = fetchImpl ?? globalThis.fetch;
	const chEnabled = chConfig.enabled && !!chConfig.url;
	router.use("/*", async (c, next) => {
		if (!c.req.header("x-tdai-service-id")?.trim()) return c.json(err(401, "Missing x-tdai-service-id header"), 401);
		await next();
	});
	router.get("/config", async (c) => {
		if (!chEnabled) return c.json(ok({
			configured: false,
			reachable: false,
			database: "",
			tables: {}
		}));
		const [reachable, tableExists] = await Promise.all([chPing(chConfig, doFetch), chTableExists(chConfig, TABLE, doFetch)]);
		return c.json(ok({
			configured: true,
			reachable,
			database: chConfig.database,
			tables: { [TABLE]: tableExists }
		}));
	});
	function requireCh() {
		return chEnabled;
	}
	router.post("/tool-calls/summary", async (c) => {
		if (!requireCh()) return c.json(err(50301, "ClickHouse not configured"), 503);
		const body = await c.req.json().catch(() => ({}));
		const rows = await chQuery(chConfig, `
SELECT
  count() AS total_calls,
  uniq(session_key) AS distinct_sessions,
  uniq(user_id) AS distinct_users,
  round(avg(elapsed_ms), 0) AS avg_elapsed_ms,
  quantile(0.95)(elapsed_ms) AS p95_elapsed_ms,
  round(countIf(upstream_status >= 400) * 100.0 / nullIf(count(), 0), 2) AS error_rate
FROM ${TABLE}
WHERE ${BASE_WHERE} AND ${timeClause(body)} ${spaceClause(body)}
`, doFetch);
		return c.json(ok(rows[0] ?? {}));
	});
	router.post("/tool-calls/endpoint-share", async (c) => {
		if (!requireCh()) return c.json(err(50301, "ClickHouse not configured"), 503);
		const body = await c.req.json().catch(() => ({}));
		const rows = await chQuery(chConfig, `
SELECT
  executed_endpoint,
  count() AS calls,
  round(count() * 100.0 / sum(count()) OVER (), 2) AS pct
FROM ${TABLE}
WHERE ${BASE_WHERE} AND ${timeClause(body)} ${spaceClause(body)}
GROUP BY executed_endpoint
ORDER BY calls DESC
`, doFetch);
		return c.json(ok({ endpoints: rows }));
	});
	router.post("/tool-calls/timeseries", async (c) => {
		if (!requireCh()) return c.json(err(50301, "ClickHouse not configured"), 503);
		const body = await c.req.json().catch(() => ({}));
		const rows = await chQuery(chConfig, `
SELECT
  toDate(timestamp) AS day,
  count() AS total_calls,
  uniq(session_key) AS distinct_sessions,
  uniq(user_id) AS distinct_users,
  round(avg(elapsed_ms), 0) AS avg_elapsed_ms
FROM ${TABLE}
WHERE ${BASE_WHERE} AND ${timeClause(body)} ${spaceClause(body)}
GROUP BY day
ORDER BY day ASC
`, doFetch);
		return c.json(ok({ series: rows }));
	});
	router.post("/tool-calls/list", async (c) => {
		if (!requireCh()) return c.json(err(50301, "ClickHouse not configured"), 503);
		const body = await c.req.json().catch(() => ({}));
		const tc = timeClause(body);
		const sc = spaceClause(body);
		const offset = Math.max(0, body.offset ?? 0);
		const limit = Math.max(1, Math.min(200, body.limit ?? 50));
		let extraFilter = "";
		if (body.user_id) extraFilter += ` AND user_id = '${safeStr(body.user_id)}'`;
		if (body.executed_endpoint) extraFilter += ` AND executed_endpoint LIKE '%${safeStr(body.executed_endpoint)}%'`;
		const countSql = `SELECT count() AS total FROM ${TABLE} WHERE ${BASE_WHERE} AND ${tc} ${sc} ${extraFilter}`;
		const dataSql = `
SELECT
  timestamp, session_key, turn_seq, user_id, agent_source,
  bridge_source, initiated_tool, executed_endpoint,
  request_body, request_body_hash, upstream_status, elapsed_ms
FROM ${TABLE}
WHERE ${BASE_WHERE} AND ${tc} ${sc} ${extraFilter}
ORDER BY timestamp DESC
LIMIT ${limit} OFFSET ${offset}
`;
		const [countRows, items] = await Promise.all([chQuery(chConfig, countSql, doFetch), chQuery(chConfig, dataSql, doFetch)]);
		return c.json(ok({
			total: Number(countRows[0]?.total ?? 0),
			offset,
			limit,
			items
		}));
	});
	return router;
}
//#endregion
//#region src/server.ts
/**
* Hono HTTP server entry point.
*
* Mounts all routes under /v3 prefix (applied once here, not per-route).
* Health check at /health (no prefix).
* Swagger UI at /docs.
*/
initTelemetry();
const log = createLogger$1("server");
function createApp() {
	const config = loadConfig();
	const knowledgeTelemetry = createKnowledgeTelemetry(config.clickhouse);
	const { db, raw } = createDb({ path: config.dbPath });
	const sshKeyStore = new SshKeyStore({ rootDir: config.sshKeyDir });
	const knowledgeModule = createKnowledgeModule({
		dataDir: config.dataDir,
		db,
		llmConfig: config.llm,
		tmcCallbackUrl: config.tmcCallbackUrl,
		sshKeyStore
	});
	const app = new Hono();
	app.use("*", accessLog());
	app.onError(errorHandler);
	app.route("/", createHealthRoutes());
	const api = new Hono();
	api.use("*", createServiceAuthMiddleware(config.auth, config.apiPrefix));
	api.use("/tools/call", createKnowledgeTelemetryMiddleware(knowledgeTelemetry));
	api.route("/wiki", createWikiRoutes({
		wikiService: knowledgeModule.wikiService,
		wikiMgr: knowledgeModule.wikiMgr,
		publicBaseUrl: config.publicBaseUrl
	}));
	// P14-W71: corpus votes（同 KS DB 小表 corpus_votes；挂载无 prefix 同 auto-sync 形）。
	api.route("/", createCorpusVoteRoutes({ raw, wikiService: knowledgeModule.wikiService, wikiMgr: knowledgeModule.wikiMgr }));
	// P12-W20: corpus library extensions (categories / memberships / rename / transactional fork).
	api.route("/", createCorpusLibraryRoutes({ raw, wikiService: knowledgeModule.wikiService, wikiMgr: knowledgeModule.wikiMgr }));
	api.route("/code-graph", createCodeGraphRoutes({
		cgService: knowledgeModule.cgService,
		instancePool: knowledgeModule.instancePool,
		publicBaseUrl: config.publicBaseUrl
	}));
	api.route("/tools", createToolsRoutes({
		wikiService: knowledgeModule.wikiService,
		wikiMgr: knowledgeModule.wikiMgr,
		cgService: knowledgeModule.cgService,
		instancePool: knowledgeModule.instancePool
	}));
	api.route("/internal/llm-binding", createLlmBindingRoutes({ llmBindingStore: knowledgeModule.llmBindingStore }));
	api.route("/", createAutoSyncRoutes({
		scheduler: knowledgeModule.autoSyncScheduler,
		config: knowledgeModule.autoSyncConfig
	}));
	api.route("/source-credential", createSourceCredentialRoutes({
		credentialStore: knowledgeModule.credentialStore,
		store: knowledgeModule.store
	}));
	api.route("/source-provider", createSourceProviderRoutes({
		registry: knowledgeModule.codeSourceRegistry,
		wikiRegistry: knowledgeModule.wikiSourceRegistry
	}));
	api.route("/ssh-key", createSshKeyRoutes({ sshKeyStore: knowledgeModule.sshKeyStore ?? sshKeyStore }));
	api.route("/wiki-source", createWikiSourceRoutes({
		registry: knowledgeModule.wikiSourceRegistry,
		credentialStore: knowledgeModule.credentialStore,
		wikiService: knowledgeModule.wikiService
	}));
	api.route("/analytics", createAnalyticsRoutes({ clickhouse: config.clickhouse }));
	app.route(config.apiPrefix, api);
	const openapiPath = join$1(dirname(fileURLToPath(import.meta.url)), "..", "openapi.yaml");
	try {
		const openapiContent = readFileSync$1(openapiPath, "utf-8");
		app.get("/openapi.json", (c) => {
			return c.body(openapiContent, 200, { "Content-Type": "application/yaml" });
		});
		app.use("/docs", middleware({ url: "/openapi.json" }));
		log.info("Swagger UI mounted at /docs");
	} catch {
		log.warn("OpenAPI spec not found at openapi.yaml, skipping Swagger UI");
	}
	return {
		app,
		config,
		knowledgeModule,
		knowledgeTelemetry
	};
}
async function startServer() {
	const { app, config, knowledgeTelemetry } = createApp();
	await knowledgeTelemetry.initialize();
	log.info(`Starting knowledge service on port ${config.port}`);
	log.info(`Data dir: ${config.dataDir}`);
	log.info(`DB path: ${config.dbPath}`);
	log.info(`API prefix: ${config.apiPrefix}`);
	log.info(`ClickHouse telemetry: ${config.clickhouse.enabled ? "enabled" : "disabled"}`);
	if (config.auth.serviceKey) log.info("Service auth: enabled (KNOWLEDGE_SERVICE_KEY) — write/admin endpoints require Bearer");
	else log.warn("Service auth: DISABLED — KNOWLEDGE_SERVICE_KEY is empty, all /v3 endpoints are open. Set it for any shared or production deployment.");
	const server = serve({
		fetch: app.fetch,
		port: config.port
	}, (info) => {
		log.info(`Knowledge service listening on http://localhost:${info.port}`);
	});
	let shuttingDown = false;
	const shutdown = async (signal) => {
		if (shuttingDown) return;
		shuttingDown = true;
		log.info(`Received ${signal}, shutting down`);
		await knowledgeTelemetry.shutdown();
		server.close(() => process.exit(0));
	};
	process.once("SIGTERM", () => void shutdown("SIGTERM"));
	process.once("SIGINT", () => void shutdown("SIGINT"));
}
if (import.meta.url === `file://${process.argv[1]}`) startServer().catch((err) => {
	log.error("Knowledge service failed to start", { error: err instanceof Error ? err.message : String(err) });
	process.exitCode = 1;
});
//#endregion
export { createApp };
