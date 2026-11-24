import { r as __require, t as __commonJSMin } from "./chunk-hT5z_Zn9.mjs";
import { t as createLogger } from "./logger-IL64b_Vc.mjs";
import { n as parseFrontmatter } from "./frontmatter-DpExKUMa.mjs";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { OfficeParser } from "officeparser";
//#region node_modules/dotenv/package.json
var require_package = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = {
		"name": "dotenv",
		"version": "16.6.1",
		"description": "Loads environment variables from .env file",
		"main": "lib/main.js",
		"types": "lib/main.d.ts",
		"exports": {
			".": {
				"types": "./lib/main.d.ts",
				"require": "./lib/main.js",
				"default": "./lib/main.js"
			},
			"./config": "./config.js",
			"./config.js": "./config.js",
			"./lib/env-options": "./lib/env-options.js",
			"./lib/env-options.js": "./lib/env-options.js",
			"./lib/cli-options": "./lib/cli-options.js",
			"./lib/cli-options.js": "./lib/cli-options.js",
			"./package.json": "./package.json"
		},
		"scripts": {
			"dts-check": "tsc --project tests/types/tsconfig.json",
			"lint": "standard",
			"pretest": "npm run lint && npm run dts-check",
			"test": "tap run --allow-empty-coverage --disable-coverage --timeout=60000",
			"test:coverage": "tap run --show-full-coverage --timeout=60000 --coverage-report=text --coverage-report=lcov",
			"prerelease": "npm test",
			"release": "standard-version"
		},
		"repository": {
			"type": "git",
			"url": "git://github.com/motdotla/dotenv.git"
		},
		"homepage": "https://github.com/motdotla/dotenv#readme",
		"funding": "https://dotenvx.com",
		"keywords": [
			"dotenv",
			"env",
			".env",
			"environment",
			"variables",
			"config",
			"settings"
		],
		"readmeFilename": "README.md",
		"license": "BSD-2-Clause",
		"devDependencies": {
			"@types/node": "^18.11.3",
			"decache": "^4.6.2",
			"sinon": "^14.0.1",
			"standard": "^17.0.0",
			"standard-version": "^9.5.0",
			"tap": "^19.2.0",
			"typescript": "^4.8.4"
		},
		"engines": { "node": ">=12" },
		"browser": { "fs": false }
	};
}));
//#endregion
//#region node_modules/dotenv/lib/main.js
var require_main = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const fs = __require("fs");
	const path = __require("path");
	const os = __require("os");
	const crypto = __require("crypto");
	const version = require_package().version;
	const LINE = /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;
	function parse(src) {
		const obj = {};
		let lines = src.toString();
		lines = lines.replace(/\r\n?/gm, "\n");
		let match;
		while ((match = LINE.exec(lines)) != null) {
			const key = match[1];
			let value = match[2] || "";
			value = value.trim();
			const maybeQuote = value[0];
			value = value.replace(/^(['"`])([\s\S]*)\1$/gm, "$2");
			if (maybeQuote === "\"") {
				value = value.replace(/\\n/g, "\n");
				value = value.replace(/\\r/g, "\r");
			}
			obj[key] = value;
		}
		return obj;
	}
	function _parseVault(options) {
		options = options || {};
		const vaultPath = _vaultPath(options);
		options.path = vaultPath;
		const result = DotenvModule.configDotenv(options);
		if (!result.parsed) {
			const err = /* @__PURE__ */ new Error(`MISSING_DATA: Cannot parse ${vaultPath} for an unknown reason`);
			err.code = "MISSING_DATA";
			throw err;
		}
		const keys = _dotenvKey(options).split(",");
		const length = keys.length;
		let decrypted;
		for (let i = 0; i < length; i++) try {
			const attrs = _instructions(result, keys[i].trim());
			decrypted = DotenvModule.decrypt(attrs.ciphertext, attrs.key);
			break;
		} catch (error) {
			if (i + 1 >= length) throw error;
		}
		return DotenvModule.parse(decrypted);
	}
	function _warn(message) {
		console.log(`[dotenv@${version}][WARN] ${message}`);
	}
	function _debug(message) {
		console.log(`[dotenv@${version}][DEBUG] ${message}`);
	}
	function _log(message) {
		console.log(`[dotenv@${version}] ${message}`);
	}
	function _dotenvKey(options) {
		if (options && options.DOTENV_KEY && options.DOTENV_KEY.length > 0) return options.DOTENV_KEY;
		if (process.env.DOTENV_KEY && process.env.DOTENV_KEY.length > 0) return process.env.DOTENV_KEY;
		return "";
	}
	function _instructions(result, dotenvKey) {
		let uri;
		try {
			uri = new URL(dotenvKey);
		} catch (error) {
			if (error.code === "ERR_INVALID_URL") {
				const err = /* @__PURE__ */ new Error("INVALID_DOTENV_KEY: Wrong format. Must be in valid uri format like dotenv://:key_1234@dotenvx.com/vault/.env.vault?environment=development");
				err.code = "INVALID_DOTENV_KEY";
				throw err;
			}
			throw error;
		}
		const key = uri.password;
		if (!key) {
			const err = /* @__PURE__ */ new Error("INVALID_DOTENV_KEY: Missing key part");
			err.code = "INVALID_DOTENV_KEY";
			throw err;
		}
		const environment = uri.searchParams.get("environment");
		if (!environment) {
			const err = /* @__PURE__ */ new Error("INVALID_DOTENV_KEY: Missing environment part");
			err.code = "INVALID_DOTENV_KEY";
			throw err;
		}
		const environmentKey = `DOTENV_VAULT_${environment.toUpperCase()}`;
		const ciphertext = result.parsed[environmentKey];
		if (!ciphertext) {
			const err = /* @__PURE__ */ new Error(`NOT_FOUND_DOTENV_ENVIRONMENT: Cannot locate environment ${environmentKey} in your .env.vault file.`);
			err.code = "NOT_FOUND_DOTENV_ENVIRONMENT";
			throw err;
		}
		return {
			ciphertext,
			key
		};
	}
	function _vaultPath(options) {
		let possibleVaultPath = null;
		if (options && options.path && options.path.length > 0) if (Array.isArray(options.path)) {
			for (const filepath of options.path) if (fs.existsSync(filepath)) possibleVaultPath = filepath.endsWith(".vault") ? filepath : `${filepath}.vault`;
		} else possibleVaultPath = options.path.endsWith(".vault") ? options.path : `${options.path}.vault`;
		else possibleVaultPath = path.resolve(process.cwd(), ".env.vault");
		if (fs.existsSync(possibleVaultPath)) return possibleVaultPath;
		return null;
	}
	function _resolveHome(envPath) {
		return envPath[0] === "~" ? path.join(os.homedir(), envPath.slice(1)) : envPath;
	}
	function _configVault(options) {
		const debug = Boolean(options && options.debug);
		const quiet = options && "quiet" in options ? options.quiet : true;
		if (debug || !quiet) _log("Loading env from encrypted .env.vault");
		const parsed = DotenvModule._parseVault(options);
		let processEnv = process.env;
		if (options && options.processEnv != null) processEnv = options.processEnv;
		DotenvModule.populate(processEnv, parsed, options);
		return { parsed };
	}
	function configDotenv(options) {
		const dotenvPath = path.resolve(process.cwd(), ".env");
		let encoding = "utf8";
		const debug = Boolean(options && options.debug);
		const quiet = options && "quiet" in options ? options.quiet : true;
		if (options && options.encoding) encoding = options.encoding;
		else if (debug) _debug("No encoding is specified. UTF-8 is used by default");
		let optionPaths = [dotenvPath];
		if (options && options.path) if (!Array.isArray(options.path)) optionPaths = [_resolveHome(options.path)];
		else {
			optionPaths = [];
			for (const filepath of options.path) optionPaths.push(_resolveHome(filepath));
		}
		let lastError;
		const parsedAll = {};
		for (const path of optionPaths) try {
			const parsed = DotenvModule.parse(fs.readFileSync(path, { encoding }));
			DotenvModule.populate(parsedAll, parsed, options);
		} catch (e) {
			if (debug) _debug(`Failed to load ${path} ${e.message}`);
			lastError = e;
		}
		let processEnv = process.env;
		if (options && options.processEnv != null) processEnv = options.processEnv;
		DotenvModule.populate(processEnv, parsedAll, options);
		if (debug || !quiet) {
			const keysCount = Object.keys(parsedAll).length;
			const shortPaths = [];
			for (const filePath of optionPaths) try {
				const relative = path.relative(process.cwd(), filePath);
				shortPaths.push(relative);
			} catch (e) {
				if (debug) _debug(`Failed to load ${filePath} ${e.message}`);
				lastError = e;
			}
			_log(`injecting env (${keysCount}) from ${shortPaths.join(",")}`);
		}
		if (lastError) return {
			parsed: parsedAll,
			error: lastError
		};
		else return { parsed: parsedAll };
	}
	function config(options) {
		if (_dotenvKey(options).length === 0) return DotenvModule.configDotenv(options);
		const vaultPath = _vaultPath(options);
		if (!vaultPath) {
			_warn(`You set DOTENV_KEY but you are missing a .env.vault file at ${vaultPath}. Did you forget to build it?`);
			return DotenvModule.configDotenv(options);
		}
		return DotenvModule._configVault(options);
	}
	function decrypt(encrypted, keyStr) {
		const key = Buffer.from(keyStr.slice(-64), "hex");
		let ciphertext = Buffer.from(encrypted, "base64");
		const nonce = ciphertext.subarray(0, 12);
		const authTag = ciphertext.subarray(-16);
		ciphertext = ciphertext.subarray(12, -16);
		try {
			const aesgcm = crypto.createDecipheriv("aes-256-gcm", key, nonce);
			aesgcm.setAuthTag(authTag);
			return `${aesgcm.update(ciphertext)}${aesgcm.final()}`;
		} catch (error) {
			const isRange = error instanceof RangeError;
			const invalidKeyLength = error.message === "Invalid key length";
			const decryptionFailed = error.message === "Unsupported state or unable to authenticate data";
			if (isRange || invalidKeyLength) {
				const err = /* @__PURE__ */ new Error("INVALID_DOTENV_KEY: It must be 64 characters long (or more)");
				err.code = "INVALID_DOTENV_KEY";
				throw err;
			} else if (decryptionFailed) {
				const err = /* @__PURE__ */ new Error("DECRYPTION_FAILED: Please check your DOTENV_KEY");
				err.code = "DECRYPTION_FAILED";
				throw err;
			} else throw error;
		}
	}
	function populate(processEnv, parsed, options = {}) {
		const debug = Boolean(options && options.debug);
		const override = Boolean(options && options.override);
		if (typeof parsed !== "object") {
			const err = /* @__PURE__ */ new Error("OBJECT_REQUIRED: Please check the processEnv argument being passed to populate");
			err.code = "OBJECT_REQUIRED";
			throw err;
		}
		for (const key of Object.keys(parsed)) if (Object.prototype.hasOwnProperty.call(processEnv, key)) {
			if (override === true) processEnv[key] = parsed[key];
			if (debug) if (override === true) _debug(`"${key}" is already defined and WAS overwritten`);
			else _debug(`"${key}" is already defined and was NOT overwritten`);
		} else processEnv[key] = parsed[key];
	}
	const DotenvModule = {
		configDotenv,
		_configVault,
		_parseVault,
		config,
		decrypt,
		parse,
		populate
	};
	module.exports.configDotenv = DotenvModule.configDotenv;
	module.exports._configVault = DotenvModule._configVault;
	module.exports._parseVault = DotenvModule._parseVault;
	module.exports.config = DotenvModule.config;
	module.exports.decrypt = DotenvModule.decrypt;
	module.exports.parse = DotenvModule.parse;
	module.exports.populate = DotenvModule.populate;
	module.exports = DotenvModule;
}));
//#endregion
//#region node_modules/dotenv/lib/env-options.js
var require_env_options = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const options = {};
	if (process.env.DOTENV_CONFIG_ENCODING != null) options.encoding = process.env.DOTENV_CONFIG_ENCODING;
	if (process.env.DOTENV_CONFIG_PATH != null) options.path = process.env.DOTENV_CONFIG_PATH;
	if (process.env.DOTENV_CONFIG_QUIET != null) options.quiet = process.env.DOTENV_CONFIG_QUIET;
	if (process.env.DOTENV_CONFIG_DEBUG != null) options.debug = process.env.DOTENV_CONFIG_DEBUG;
	if (process.env.DOTENV_CONFIG_OVERRIDE != null) options.override = process.env.DOTENV_CONFIG_OVERRIDE;
	if (process.env.DOTENV_CONFIG_DOTENV_KEY != null) options.DOTENV_KEY = process.env.DOTENV_CONFIG_DOTENV_KEY;
	module.exports = options;
}));
//#endregion
//#region node_modules/dotenv/lib/cli-options.js
var require_cli_options = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const re = /^dotenv_config_(encoding|path|quiet|debug|override|DOTENV_KEY)=(.+)$/;
	module.exports = function optionMatcher(args) {
		const options = args.reduce(function(acc, cur) {
			const matches = cur.match(re);
			if (matches) acc[matches[1]] = matches[2];
			return acc;
		}, {});
		if (!("quiet" in options)) options.quiet = "true";
		return options;
	};
}));
//#endregion
//#region node_modules/dotenv/config.js
(function() {
	require_main().config(Object.assign({}, require_env_options(), require_cli_options()(process.argv)));
})();
//#endregion
//#region src/config.ts
/**
* Service configuration — environment variables + config loading.
*
* .env is auto-loaded via dotenv on import of this module.
* All config is loaded from env vars with sensible defaults.
* LLM config can also be passed explicitly to createKnowledgeModule.
*/
/** Expand leading ~/ to the user's home directory. */
function expandHome(filepath) {
	if (filepath.startsWith("~/")) return `${homedir()}${filepath.slice(1)}`;
	return filepath;
}
function env(key, fallback) {
	const val = process.env[key];
	return val !== void 0 && val !== "" ? val : fallback;
}
function envInt(key, fallback) {
	const val = process.env[key];
	if (val === void 0 || val === "") return fallback;
	const n = parseInt(val, 10);
	return Number.isNaN(n) ? fallback : n;
}
function clamp(n, min, max) {
	return Math.max(min, Math.min(max, n));
}
/**
* 单 wiki 内阶段1 并发 LLM 抽取数。
* KNOWLEDGE_WIKI_INGEST_CONCURRENCY，默认 3，clamp 1~10。
*/
function getIngestConcurrency(env = process.env) {
	const raw = parseInt(env.KNOWLEDGE_WIKI_INGEST_CONCURRENCY ?? "", 10);
	return clamp(Number.isNaN(raw) ? 3 : raw, 1, 10);
}
/**
* 全局 LLM 最大并发数（跨所有 wiki 的 extract + merge）。
* KNOWLEDGE_LLM_GLOBAL_CONCURRENCY，默认 5，clamp 1~20。
*/
function getGlobalLlmConcurrency(env = process.env) {
	const raw = parseInt(env.KNOWLEDGE_LLM_GLOBAL_CONCURRENCY ?? "", 10);
	return clamp(Number.isNaN(raw) ? 5 : raw, 1, 20);
}
/**
* 单文件·文本档大小上限（字节）。
* WIKI_TEXT_FILE_MAX_BYTES，默认 512KB，clamp 1KB~100MB。
*
* 变量名不加 `KNOWLEDGE_` 前缀：标准部署下 Panel 与 Knowledge 同处 memory-hub 容器、
* 共用同一份 .env（deploy/global-images/start-memory-hub.sh），两端同名才不会
* 出现「Panel 放行、KS 拒绝」的割裂。
*/
function getWikiTextFileMaxBytes() {
	return clamp(envInt("WIKI_TEXT_FILE_MAX_BYTES", 512 * 1024), 1024, 100 * 1024 * 1024);
}
/**
* 单文件·富文档档大小上限（字节），覆盖 docx/xlsx/pptx/pdf 等。
* WIKI_BINARY_FILE_MAX_BYTES，默认 10MB，clamp 1KB~200MB。
*
* KS service 层的落盘兜底上限同样取此值（不区分扩展名），避免出现语义重复的配置项。
* 按格式的精确校验在路由层 `maxBytesOf()` 完成（含逐 ext 覆盖）。
*/
function getWikiBinaryFileMaxBytes() {
	return clamp(envInt("WIKI_BINARY_FILE_MAX_BYTES", 10 * 1024 * 1024), 1024, 200 * 1024 * 1024);
}
/**
* 单格式大小上限的**覆盖表**（可选）。
*
* 默认按档位取（`WIKI_TEXT_FILE_MAX_BYTES` / `WIKI_BINARY_FILE_MAX_BYTES`），
* 部署方可对某一种格式单独设限，格式：`WIKI_FILE_MAX_BYTES__<EXT>=<字节数>`。
* 例：`WIKI_FILE_MAX_BYTES__PDF=20971520` → pdf 放宽到 20MB。
*
* 扩展名大小写不敏感（统一转小写匹配），未配置的格式回落到档位默认值。
* clamp 1KB~200MB，非法值（非数字/越界）按档位默认处理，不阻断启动。
*
* 与档位上限共用 `WIKI_` 前缀：两端同处 memory-hub 容器共用一份 .env，
* 命名规则一致才不会出现「Panel 放行、KS 拒绝」的割裂。
*/
function getWikiFileMaxBytesOverrides() {
	const out = {};
	const prefix = "WIKI_FILE_MAX_BYTES__";
	for (const [key, val] of Object.entries(process.env)) {
		if (!key.startsWith(prefix) || val === void 0 || val === "") continue;
		const ext = key.slice(21).trim().toLowerCase();
		if (!/^[a-z0-9]+$/.test(ext.replace(/^\./, ""))) continue;
		const n = parseInt(val, 10);
		if (Number.isNaN(n)) continue;
		const normalized = ext.replace(/^\./, "");
		if (!normalized) continue;
		out[normalized] = clamp(n, 1024, 200 * 1024 * 1024);
	}
	return out;
}
function envBool(key, fallback) {
	const val = process.env[key];
	if (val === void 0 || val === "") return fallback;
	return [
		"1",
		"true",
		"yes",
		"on"
	].includes(val.toLowerCase());
}
function validateClickHouseConfig(config) {
	if (!config.enabled) return;
	if (!config.url) throw new Error("KNOWLEDGE_CLICKHOUSE_URL is required when telemetry is enabled");
	const url = new URL(config.url);
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("KNOWLEDGE_CLICKHOUSE_URL must use http or https");
	const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
	if (!identifier.test(config.database)) throw new Error("Invalid KNOWLEDGE_CLICKHOUSE_DATABASE");
	if (!identifier.test(config.table)) throw new Error("Invalid KNOWLEDGE_CLICKHOUSE_TABLE");
	if (config.flushIntervalMs < 100) throw new Error("KNOWLEDGE_CLICKHOUSE_FLUSH_INTERVAL_MS must be >= 100");
	if (config.flushThreshold < 1) throw new Error("KNOWLEDGE_CLICKHOUSE_FLUSH_THRESHOLD must be >= 1");
	if (config.ttlDays < 0) throw new Error("KNOWLEDGE_CLICKHOUSE_TTL_DAYS must be >= 0");
	if (config.requestTimeoutMs < 100) throw new Error("KNOWLEDGE_CLICKHOUSE_REQUEST_TIMEOUT_MS must be >= 100");
}
/**
* Load service configuration from environment variables.
*/
function loadConfig() {
	const clickhouse = {
		enabled: envBool("KNOWLEDGE_CLICKHOUSE_ENABLED", false),
		url: env("KNOWLEDGE_CLICKHOUSE_URL", ""),
		database: env("KNOWLEDGE_CLICKHOUSE_DATABASE", "default"),
		table: env("KNOWLEDGE_CLICKHOUSE_TABLE", "tool_call_logs"),
		user: env("KNOWLEDGE_CLICKHOUSE_USER", "default"),
		password: env("KNOWLEDGE_CLICKHOUSE_PASSWORD", ""),
		flushIntervalMs: envInt("KNOWLEDGE_CLICKHOUSE_FLUSH_INTERVAL_MS", 5e3),
		flushThreshold: envInt("KNOWLEDGE_CLICKHOUSE_FLUSH_THRESHOLD", 50),
		ttlDays: envInt("KNOWLEDGE_CLICKHOUSE_TTL_DAYS", 90),
		requestTimeoutMs: envInt("KNOWLEDGE_CLICKHOUSE_REQUEST_TIMEOUT_MS", 5e3)
	};
	validateClickHouseConfig(clickhouse);
	const dataDir = expandHome(env("KNOWLEDGE_DATA_DIR", "./data"));
	return {
		port: envInt("PORT", 8421),
		auth: { serviceKey: env("KNOWLEDGE_SERVICE_KEY", "") },
		dataDir,
		sshKeyDir: expandHome(env("KNOWLEDGE_SSH_KEY_DIR", join(dataDir, "ssh-keys"))),
		dbPath: expandHome(env("KNOWLEDGE_DB_PATH", "./data/knowledge.db")),
		logLevel: env("LOG_LEVEL", "debug"),
		apiPrefix: env("API_PREFIX", "/v3"),
		publicBaseUrl: env("KNOWLEDGE_PUBLIC_BASE_URL", ""),
		tmcCallbackUrl: env("TMC_CALLBACK_URL", ""),
		clickhouse,
		llm: {
			mode: env("LLM_MODE", "proxy") === "custom" ? "custom" : "proxy",
			protocol: env("LLM_PROTOCOL", "openai") === "anthropic" ? "anthropic" : "openai",
			provider: env("LLM_PROVIDER", "custom"),
			apiKey: env("LLM_API_KEY", ""),
			model: env("LLM_MODEL", "Memory-Model"),
			baseUrl: env("LLM_BASE_URL", ""),
			maxTokens: envInt("LLM_MAX_TOKENS", 32768),
			timeoutMs: envInt("LLM_TIMEOUT_MS", 12e5),
			stream: process.env.LLM_STREAM === "true"
		}
	};
}
//#endregion
//#region src/document-converter/format-registry.ts
/**
* 格式注册表 —— 全系统唯一真源。
*
* 分类依据（均经实测）：
* - `native`：浏览器有原生渲染器，零转换、无损（PDF 用内置 PDFium）
* - `client`：前端专用库渲染，后端给原始字节，保真度高于后端转换
*   （目前仅 docx→docx-preview；xlsx 曾走 SheetJS，实测还原度不如后端产物，已改 `converted`）
* - `converted`：无可靠前端方案，后端转 HTML（有损）
* - `markdown`：Markdown 渲染器（文本类源，呈现其自身语义）
*/
const FILE_FORMATS = [
	{
		ext: "md",
		sizeTier: "text",
		preview: "markdown",
		converter: "passthrough",
		note: "Markdown 的“本来样子”是渲染后样式，按纯文本会丢样式"
	},
	{
		ext: "markdown",
		sizeTier: "text",
		preview: "markdown",
		converter: "passthrough"
	},
	{
		ext: "txt",
		sizeTier: "text",
		preview: "native",
		converter: "passthrough"
	},
	{
		ext: "html",
		sizeTier: "text",
		preview: "native",
		converter: "passthrough",
		note: "浏览器直接渲染；iframe 沙箱禁脚本防 XSS"
	},
	{
		ext: "htm",
		sizeTier: "text",
		preview: "native",
		converter: "passthrough"
	},
	{
		ext: "docx",
		sizeTier: "binary",
		preview: "client",
		converter: "officeparser",
		note: "预览走 docx-preview（保留分页排版）；抽取走 officeparser 出纯文本"
	},
	{
		ext: "xlsx",
		sizeTier: "binary",
		preview: "client",
		converter: "officeparser",
		note: "预览走 SheetJS（前端解析 workbook）。**必须用 SheetJS**：实测 officeparser 的 HTML 生成器不输出 colspan/rowspan，合并单元格会被拆成独立格子（数据易误读）；而 SheetJS 完整保留 rowspan/colspan。代价是缺少 Excel 列标/行号（已由前端 CSS 补观感）。抽取仍走 officeparser 出纯文本"
	},
	{
		ext: "pdf",
		sizeTier: "binary",
		preview: "native",
		converter: "officeparser",
		markdownPostProcessor: "clean-pdf",
		note: "浏览器内置 PDFium 渲染，100% 保真；抽取走 officeparser"
	},
	{
		ext: "pptx",
		sizeTier: "binary",
		preview: "converted",
		converter: "officeparser",
		htmlPostProcessor: "pptx-slides",
		note: "纯前端方案（PPTXjs）还原度差易排版崩溃；正解是 LibreOffice 转 PDF"
	},
	{
		ext: "csv",
		sizeTier: "text",
		preview: "converted",
		converter: "officeparser",
		nonHtmlPassthrough: true,
		note: "浏览器不渲染 text/csv（空白或下载），须转表格；但仍是 UTF-8 文本"
	},
	{
		ext: "odt",
		sizeTier: "binary",
		preview: "converted",
		converter: "officeparser"
	},
	{
		ext: "ods",
		sizeTier: "binary",
		preview: "converted",
		converter: "officeparser"
	},
	{
		ext: "odp",
		sizeTier: "binary",
		preview: "converted",
		converter: "officeparser"
	},
	{
		ext: "odg",
		sizeTier: "binary",
		preview: "converted",
		converter: "officeparser"
	},
	{
		ext: "rtf",
		sizeTier: "binary",
		preview: "converted",
		converter: "officeparser"
	},
	{
		ext: "epub",
		sizeTier: "binary",
		preview: "converted",
		converter: "officeparser"
	}
];
const BY_EXT = new Map(FILE_FORMATS.map((f) => [f.ext, f]));
/** 取扩展名（小写，不含点）；无扩展名返回空串。 */
function extOf(filename) {
	const base = filename.slice(filename.lastIndexOf("/") + 1).slice(filename.lastIndexOf("\\") + 1);
	const dot = base.lastIndexOf(".");
	return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}
/** 查格式声明；未注册返回 undefined。 */
function formatSpec(filename) {
	return BY_EXT.get(extOf(filename));
}
/** 大小档位（未注册按文本档，保守）。 */
function sizeTierOf(filename) {
	return formatSpec(filename)?.sizeTier ?? "text";
}
/** 该档位的默认上限（字节）。仅 `maxBytesOf` 内部使用，不对外暴露。 */
function tierDefaultBytes(tier) {
	return tier === "binary" ? getWikiBinaryFileMaxBytes() : getWikiTextFileMaxBytes();
}
/**
* 单文件大小上限（字节）——**上传校验的唯一判据**。
*
* 取值优先级：
* 1. 部署方对该格式配了 `WIKI_FILE_MAX_BYTES__<EXT>` → 用该值
* 2. 否则 → 用 `sizeTier` 档位默认（text→512KB / binary→10MB）
*
* 未注册格式按 text 档（512KB，保守），避免新格式绕过限制。
*
* 注：返回值含运行时配置，故**不缓存**（配置变更可热生效）。
*/
function maxBytesOf(filename) {
	const ext = extOf(filename);
	const override = getWikiFileMaxBytesOverrides()[ext];
	if (override !== void 0) return override;
	return tierDefaultBytes(sizeTierOf(filename));
}
/**
* 按**扩展名**（不含点）查单文件上限，与 `maxBytesOf` 同规则。
*
* 为什么单独提供：`maxBytesOf()` 接受的是**文件名**，靠 `extOf()` 取扩展名；
* 而注册表遍历场景手里只有裸 ext（如 `"docx"`），直接传会给 `extOf()` 造成
* `lastIndexOf('.') = -1` → 返回空串 → 查不到格式 → 错误地回落到 text 档
* （512KB），而 docx 实际属 binary 档（10MB）。`/formats` 下发必须走这里。
*/
function maxBytesForExt(ext) {
	const key = ext.toLowerCase();
	const override = getWikiFileMaxBytesOverrides()[key];
	if (override !== void 0) return override;
	return tierDefaultBytes(BY_EXT.get(key)?.sizeTier ?? "text");
}
/** 预览形态（未注册回退为后端转换）。 */
function previewModeOf(filename) {
	return formatSpec(filename)?.preview ?? "converted";
}
function toPreviewFormat(mode) {
	return mode === "converted" ? "html" : mode;
}
/**
* 把注册表投影为 wire 契约形态，供 KS `/formats` 下发。
*
* 这是**单一出口**：别处要给 Panel 下发格式表必须经此，不要直接 `FILE_FORMATS.map`。
*/
function toWireFormats() {
	return FILE_FORMATS.map((f) => {
		const item = {
			ext: f.ext,
			sizeTier: f.sizeTier,
			preview: f.preview,
			converter: f.converter,
			maxBytes: maxBytesForExt(f.ext)
		};
		if (f.note !== void 0) item.note = f.note;
		return item;
	});
}
/**
* 后端 HTML 产物的格式专属增强器 id（未声明返回 undefined）。
*
* 仅对 `preview === "converted"` 的格式有意义。
* `officeparser-converter.ts` 的 `toHtml` 据此查 `HTML_POST_PROCESSORS` 执行。
*/
function htmlPostProcessorOf(filename) {
	return formatSpec(filename)?.htmlPostProcessor;
}
/**
* 非 HTML 形态是否直通 UTF-8（见 `FileFormatSpec.nonHtmlPassthrough`）。
*
* 用于 csv 等本就是文本的格式：text/markdown 形态直接返回 UTF-8 解码结果，
* HTML 预览才走 officeparser。
*/
function isNonHtmlPassthrough(filename) {
	return formatSpec(filename)?.nonHtmlPassthrough === true;
}
/**
* markdown 产物的格式专属后处理器 id（未声明返回 undefined）。
*
* 由 `officeparser-converter.ts` 的 markdown 分支按 id 查其本地分发表执行。
* 之所以把分发表放在那里：PDF 的实现依赖多个本地正则常量，拆出来反而更零散。
*/
function markdownPostProcessorOf(filename) {
	return formatSpec(filename)?.markdownPostProcessor;
}
/**
* 可抽取格式的扩展名（= 注册表里 converter!=="none" 者）。
* ingest 扫描用它，避免把图片等不可抽取格式送去解析。
*/
function extractableExtensions() {
	return FILE_FORMATS.filter((f) => f.converter !== "none").map((f) => f.ext);
}
//#endregion
//#region src/document-converter/errors.ts
/** 转换失败的统一错误类型。 */
var ConvertError = class extends Error {
	code;
	/** 原始错误，保留栈与底层库信息用于排障。 */
	cause;
	constructor(code, message, cause) {
		super(message);
		this.name = "ConvertError";
		this.code = code;
		this.cause = cause;
	}
};
/** 类型守卫：避免 `instanceof` 在跨模块/多实例场景下失效。 */
function isConvertError(e) {
	return e instanceof ConvertError || typeof e === "object" && e !== null && e.name === "ConvertError";
}
/**
* 把底层库异常归一化为 ConvertError。
*
* officeparser 的错误码（OfficeErrorType / OfficeWarningType）名与此处对齐，
* 未识别的异常一律落到 CONVERT_FAILED，保证错误码封闭。
*/
const CODE_BY_SIGNAL = [
	[/PASSWORD_REQUIRED|PASSWORD_INCORRECT/i, "ENCRYPTED_FILE"],
	[/PDF_NO_TEXT_EXTRACTED/i, "SCANNED_PDF_UNSUPPORTED"],
	[/FILE_TYPE_DETECTION_FAILED|BUFFER_TYPE_MISMATCH/i, "FILE_TYPE_MISMATCH"],
	[/PDF_WORKER_MISSING/i, "CONVERTER_NOT_READY"]
];
function toConvertError(e) {
	if (isConvertError(e)) return e;
	const raw = e;
	const name = typeof raw?.name === "string" ? raw.name : "";
	const code = typeof raw?.code === "string" ? raw.code : "";
	const message = typeof raw?.message === "string" ? raw.message : String(e);
	if (name === "AbortError" || /abort|timeout/i.test(`${name} ${message}`)) return new ConvertError("CONVERT_TIMEOUT", `文档转换超时: ${message}`, e);
	for (const [pattern, mapped] of CODE_BY_SIGNAL) if (pattern.test(code) || pattern.test(message)) return new ConvertError(mapped, message, e);
	return new ConvertError("CONVERT_FAILED", message, e);
}
//#endregion
//#region src/document-converter/registry.ts
const registry = [];
/** 注册 converter。先注册的优先级更高。 */
function registerConverter(c) {
	registry.push(c);
}
/**
* 按文件名解析出可用的 converter。
*
* **归属由格式注册表的 `converter` 字段决定**（单一真源），
* 而非各 converter 自己声明的 `extensions` 数组 —— 后者只是兜底。
*
* 这样"哪个格式归哪个转换器"只有注册表一处说了算：
* 新增格式标 `converter: "officeparser"` 就归 officeparser，
* 标 `none`（如图片）则**不归任何转换器**（返回 null，调用方跳过抽取）。
*
* @returns 命中的 converter；`converter==="none"` 或未注册返回 null。
*/
function resolveConverter(filename, bytes) {
	const spec = formatSpec(filename);
	if (spec?.converter === "none") return null;
	const wanted = spec?.converter;
	const ext = extOf(filename);
	if (wanted) {
		const byId = registry.find((c) => c.id === wanted);
		if (byId) return byId;
	}
	if (ext) {
		const byExt = registry.find((c) => c.extensions.includes(ext));
		if (byExt) return byExt;
	}
	if (bytes) {
		const byDetect = registry.find((c) => c.detect?.(bytes) === true);
		if (byDetect) return byDetect;
	}
	return null;
}
const passthroughConverter = {
	id: "passthrough",
	extensions: FILE_FORMATS.filter((f) => f.converter === "passthrough").map((f) => f.ext),
	async toSourceText(input) {
		return {
			text: input.bytes.toString("utf-8"),
			converterId: "passthrough",
			warnings: []
		};
	}
};
//#endregion
//#region src/document-converter/html-post-processors.ts
/** 把 CSS 片段注入到产物 `</head>` 前；无 head 时退回前置一个 `<style>`。 */
function injectStyle(html, css) {
	if (html.includes("</head>")) return html.replace("</head>", `<style>${css}</style>\n</head>`);
	return `<style>${css}</style>\n${html}`;
}
/**
* pptx：补幻灯片版式（16:9 最小高度 + 页码 + 页间留白）。
*
* officeparser 只输出语义 `<section class="slide">`，无视觉版式。此函数注入
* CSS 让页面有分页感；但**不锁死 16:9**（设为 min-height），内容多的页自动
* 增高，避免页内再出滚动条。页码靠 `data-slide-num` 展示在右上角。
*/
const enhancePptxSlides = (html) => {
	return injectStyle(html, `
    .presentation-container { background: #f3f4f6; padding: 20px 0; }
    .slide {
      position: relative;
      width: min(920px, calc(100% - 32px));
      aspect-ratio: auto !important;
      height: auto !important;
      max-height: none !important;
      /* 16:9 仅作最小高度（920 宽的 9/16 ≈ 518px）*/
      min-height: min(518px, calc((100vw - 32px) * 9 / 16)) !important;
      overflow: visible !important;
      margin: 0 auto 20px;
      padding: 40px 48px 56px;
      background: #fff;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      box-shadow: 0 1px 4px rgba(0, 0, 0, .1);
    }
    .slide::before {
      content: attr(data-slide-num);
      position: absolute;
      top: 12px;
      right: 16px;
      font-size: 12px;
      color: #9ca3af;
    }
    .slide-note {
      width: min(920px, calc(100% - 32px));
      margin: -8px auto 24px;
      padding: 10px 14px;
      background: #fffbeb;
      border-left: 3px solid #f59e0b;
      font-size: 13px;
      color: #78716c;
    }
    .slide-note::before {
      content: "备注";
      display: block;
      font-size: 11px;
      font-weight: 600;
      color: #b45309;
      margin-bottom: 4px;
    }
  `);
};
/**
* xlsx：让所有 sheet 直接显示，隐藏不可点击的 tab 栏。
*
* 库默认 `display:none` + 脚本切 `.active`，沙箱禁脚本后点标签页全白。
* 用纯 CSS 让所有 sheet 并列显示；底部的 tab 栏在无脚本时点了无反应，
* 且与各卡片内标题重复，故隐藏。
*
* 注：此函数仅修复"沙箱无脚本"场景的观感问题，不改动表格结构。
*/
const enhanceXlsxSheets = (html) => {
	return injectStyle(html, `
    .spreadsheet-sheet,
    .spreadsheet-sheet.active {
      display: block !important;
      opacity: 1 !important;
      visibility: visible !important;
    }
    .spreadsheet-sheet > table,
    .spreadsheet-sheet table {
      width: 100% !important;
      max-width: none !important;
      margin-bottom: 28px;
    }
    #sheet-tabs-bar, .sheet-tabs-bar,
    .sheet-tabs, .spreadsheet-tabs,
    .sheet-tab {
      display: none !important;
    }
  `);
};
/**
* 后处理器注册表 —— id → 实现。
*
* `FileFormatSpec.htmlPostProcessor` 存的是 id，`toHtml` 按 id 查表执行。
* 新增一个增强 = 在此表加键值。
*/
const HTML_POST_PROCESSORS = {
	"pptx-slides": enhancePptxSlides,
	"xlsx-sheets": enhanceXlsxSheets
};
//#endregion
//#region src/document-converter/officeparser-converter.ts
/**
* document-converter/officeparser-converter.ts —— officeparser 8 适配器。
*
* 本文件是**唯一**出现 `officeparser` import 的地方。换库时只需新增一个
* 实现并在 `index.ts` 的 `registerBuiltins()` 中先注册它（优先级更高），
* 门面与所有业务代码均不动。
*
* 输出形态：`.to('text')` 纯文本，不是 markdown。
* `preserveLayout: true` 下表格渲染为对齐网格、PDF 按空间网格还原多栏，
* 比 markdown 更保真且无语法噪音。
*
* PDF worker：**无需任何配置**。officeparser 在 Node 下自动
* `require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')` 从 node_modules 本地
* 加载（见 dist/parsers/PdfParser.js 的 Node 分支），全程离线。
* 前提是部署镜像包含完整 node_modules —— 该前提由本模块启动时的自检验证，
* 不满足时启动日志会 warn（见文件尾 `verifyPdfWorkerAvailable`）。
*/
const log$1 = createLogger("doc-converter:officeparser");
/**
* officeparser 支持的输入格式映射（该库自有的类型，仅本实现私有）。
*
* 覆盖范围：**注册表里 `converter === "officeparser"` 的格式**。
*
* 关键：判据是 `converter` 维度。**此前曾用「文件是否二进制」代理"谁能解析"，
* 那是错的** —— 能否解析与文件是否为二进制无关。后果是新增任何二进制格式
* （如图片 png）都会被本 converter 抢走，而库根本不认它 → 抽取必失败。
*
* 现在新增格式：在注册表标 `converter: "officeparser"` 才会进入这里，
* 标 `none`（如图片）或 `passthrough` 都不会被误吞。
*/
const EXT_TO_FILE_TYPE = Object.fromEntries(FILE_FORMATS.filter((f) => f.converter === "officeparser").map((f) => [f.ext, f.ext]));
/**
* md/html/csv 没有 magic bytes，从 Buffer 无法自动识别，必须显式给 fileType。
* 见设计文档 §4.5。
*/
function toSupportedFileType(ext) {
	return EXT_TO_FILE_TYPE[ext];
}
/**
* PDF worker 自检：确认 officeparser 能在**无网络**条件下解析到 worker。
*
* ## 为什么需要自检
*
* `WIKI_PDF_WORKER_SRC` 已从配置中移除（Node 环境下不需要）。但"不需要配"
* 的前提是 officeparser 能通过 `require.resolve('pdfjs-dist/legacy/build/
* pdf.worker.mjs')` 从 node_modules 本地解析到 worker —— 该前提在打包部署、
* 裁剪 node_modules 等场景下可能不成立。
*
* 若前提不成立，PDF 抽取会静默失败（错误码 `PDF_WORKER_MISSING`），
* 只在用户上传 PDF 时才暴露，排障成本高。故在**模块加载时**主动验证一次，
* 让问题在启动日志里就能看见。
*
* ## 自检策略
*
* 只验证**可解析性**（文件存在 + 可 import），不实际启动 worker 线程：
* 后者耗资源且需要真实 PDF，不适合放在启动路径上。
* 自检失败仅 warn 不抛错 —— 不影响其它格式（docx/xlsx/...）的正常使用。
*/
function verifyPdfWorkerAvailable() {
	try {
		const workerPath = createRequire(import.meta.url).resolve("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
		if (!existsSync(workerPath)) return false;
		log$1.debug(`PDF worker 本地解析成功（离线可用）：${workerPath}`);
		return true;
	} catch {
		return false;
	}
}
/**
* 纯文本产物 —— 供 ingest 抽取与 LLM 使用。
*
* `preserveLayout: true` 下表格渲染为对齐网格、PDF 按空间网格还原多栏，
* 且无 Markdown 语法噪音，更省 token。
*/
async function toPlainText(ast) {
	const { value } = await ast.to("text", {
		includeImages: false,
		textConfig: {
			preserveLayout: true,
			renderNotes: true,
			pageSeparator: "\n",
			newlineDelimiter: "\n\n"
		}
	});
	return value;
}
/**
* Markdown 产物 —— 供前端预览使用。
*
* 用户要看的是"文档本来的样子"：标题层级、粗斜体、GFM 表格。纯文本网格
* 虽然保真但不可读，因此预览单独走这条路径（ingest 仍走 `toPlainText`，
* 两者互不影响）。
*
* 两个刻意的选择：
* - `dialect: 'github'` —— 与前端 `react-markdown` + `remark-gfm` 完全对齐，
*   表格出原生 GFM 管道表（而非 HTML `<table>`）。
* - `fallbackToHtml: false` —— 关闭裸 HTML 回退。react-markdown 默认**不渲染**
*   裸 HTML（无 rehype-raw），开启会让 `<table>`/`<u>` 变成字面文本显示出来。
*   代价：合并单元格、下划线等极少数特性被简化，换取预览不会显示源码。
*/
async function toMarkdown(ast) {
	const { value } = await ast.to("md", {
		includeImages: false,
		mdConfig: {
			dialect: "github",
			fallbackToHtml: false
		}
	});
	return value.replace(HEADING_ANCHOR_RE, "$1");
}
/**
* HTML 产物 —— 富文档预览形态，供前端 iframe 沙箱直接渲染。
*
* 与 markdown 形态的本质区别：**不重写版式**。库按文档语义输出带样式的结构：
* - pptx → `<section class="slide" data-slide-num>` 真正的分页幻灯片
* - xlsx → 带 Excel 行列头（`excel-col-header` / `excel-row-num`）的表格网格
* - pdf  → `<section class="page" data-page-num>` 真正的分页页面
* - docx → `<h1>` / `<b>` / `.table-container` 表格
*
* `standalone: true` 让库输出完整 `<html>` 含 `<style>`，前端直接 `srcDoc` 即可，
* 无需自己维护 CSS，也不会被面板样式污染（iframe 天然隔离）。
*/
/**
* 单张图片内嵌为 data URI 的上限（字节）。
*
* 超过则退化为文件名引用（iframe 内解析不到，该图不显示）—— 这是有意的
* 保护：避免单个超大图把产物撑到几百 MB。
* 库默认 1.5MB，这里放宽到 5MB 以覆盖常见截图/插画，仍远低于库的总量 128MB 预算。
*/
const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;
async function toHtml(ast, filename) {
	const { value } = await ast.to("html", {
		includeImages: "image-only",
		maxInlineImageBytes: MAX_INLINE_IMAGE_BYTES,
		htmlConfig: { standalone: true }
	});
	const cleaned = stripExternalResources(value);
	const id = htmlPostProcessorOf(filename);
	const post = id ? HTML_POST_PROCESSORS[id] : void 0;
	return post ? post(cleaned) : cleaned;
}
/**
* 剥掉产物里的**外部资源引用**（主要是 chart.js 的 jsDelivr CDN `<script>`）。
*
* 私有化/内网部署下这些外链必然加载失败，会让 iframe 白屏或长时间卡在
* 加载中。图表本就未在预览中启用（`includeImages:false`、不解析图表），
* 该标签纯属库的无条件注入，删掉不影响任何可见内容。
*
* 注：即便保留，iframe `sandbox` 未授予 `allow-scripts`，脚本也不会执行；
* 但外链请求仍会发出并拖慢/阻塞渲染，故必须删除。
*/
const EXTERNAL_SCRIPT_RE = /<script\b[^>]*\ssrc\s*=\s*["']https?:\/\/[^"']*["'][^>]*>\s*<\/script>/gi;
function stripExternalResources(html) {
	return html.replace(EXTERNAL_SCRIPT_RE, "");
}
/**
* 标题行尾锚点，如 `# 标题 {#}` 或 `# ODT 标题 {#odt}`。
*
* 正文部分用 `[^\r\n]`（**不含换行**）而非 `.`：`.` 在 `m` 模式下不跨行，
* 但后面的 `[^\S\r\n]*\{#...\}` 一旦首行不匹配，引擎会让 `.*?` 继续扩张，
* 吃掉后续整段。显式排除换行可从根上杜绝跨行吞并。
*/
const HEADING_ANCHOR_RE = /^(#{1,6}[^\S\r\n]+[^\r\n]*?)[^\S\r\n]*\{#[^\r\n]*\}[^\S\r\n]*$/gm;
/**
* PDF 预览专用清理：反复剥掉开头的元数据伪 frontmatter 与空分隔块。
*
* 实测 PDF 产物形如 `---\nIsLinearized: false\n---\n\n\n---\n\n正文`：
* 库把 PDF 内部属性写成了 `---` 包裹的块，渲染出来就是一条横穿页面的分隔线
* 加一行不知所云的属性。
*
* **只在 PDF 路径调用**，且只吃**文档开头**的块：epub/odt 等格式的 frontmatter
* 是**合法元数据**（如 `title: "测试书"`），用户正要看，绝不能一并删掉。
*/
function cleanPdfMarkdown(text) {
	let out = text;
	for (let i = 0; i < 5; i++) {
		const next = out.replace(PDF_META_BLOCK_RE, "").replace(PDF_LEADING_EMPTY_BLOCK_RE, "").replace(PDF_LEADING_BARE_RULE_RE, "");
		if (next === out) break;
		out = next;
	}
	return out;
}
/**
* markdown 后处理器分发表（本地注册表）。
*
* 为什么放在本文件：PDF 的实现依赖多个本地正则常量，拆到独立文件会造成循环
* 依赖（本文件要用 format-registry 的 `markdownPostProcessorOf`，而对方要用
* 本文件的 `cleanPdfMarkdown`）。放在同文件内由 `toMarkdown` 分支按 id 查表
* 执行，新增类型只在表里加键。
*/
const MARKDOWN_POST_PROCESSORS = { "clean-pdf": cleanPdfMarkdown };
/**
* 开头的**孤立**单条 `---`（无闭合行）。
*
* 实测 PDF 产物在元数据块之后还有一条独立的 `---`（行 [5]），删掉前面的块后
* 它就成了开头第一条，渲染出来还是一条横穿页面的分隔线。仅在**文档开头**且
* 后续是空行/正文时删除，正文中间的分隔线不受影响。
*/
const PDF_LEADING_BARE_RULE_RE = /^\n*---[^\S\r\n]*\r?\n(?:[^\S\r\n]*\r?\n)*(?=[^\r\n-]|$)/;
/**
* 开头的**空** `---` 块（`---` 之间只有空行）。
*
* PDF 在元数据块之后还会产出这样一个空块。它不含任何信息，但渲染出来是一条
* 横穿页面的分隔线。空块不可能承载元数据，故可安全删除（与
* `PDF_META_BLOCK_RE` 分开是为了避免放宽那条的属性名白名单）。
*/
const PDF_LEADING_EMPTY_BLOCK_RE = /^\n*---[^\S\r\n]*\r?\n(?:[^\S\r\n]*\r?\n)*---[^\S\r\n]*\r?\n*/;
/**
* PDF 元数据伪 frontmatter：开头 `---` 包裹、内容全是 `Key: value` 的块。
*
* **必须限定为 PDF 专有属性**（`IsLinearized` / `Linearized` / `Encrypt` 等）：
* 若放宽成"任意 Key: value"，epub/odt 的合法 frontmatter（`title: "测试书"`）
* 会被一并删掉 —— 那是用户正要看的元数据。PDF 正文不可能以这类属性开头，
* 故按属性名白名单判定是安全的。
*/
const PDF_META_BLOCK_RE = /^\n*---\r?\n(?:(?:IsLinearized|Linearized|Encrypt|PDFVersion|PageCount|MetaData|HasSignatures):[^\r\n]*\r?\n)+---[^\S\r\n]*\r?\n*/i;
const officeparserConverter = {
	id: "officeparser",
	extensions: Object.keys(EXT_TO_FILE_TYPE),
	async toSourceText(input) {
		const fileType = toSupportedFileType(input.filename.slice(input.filename.lastIndexOf(".") + 1).toLowerCase());
		const warnings = [];
		if (isNonHtmlPassthrough(input.filename) && input.format !== "html") return {
			text: input.bytes.toString("utf-8"),
			converterId: this.id,
			warnings
		};
		try {
			const ast = await OfficeParser.parseOffice(input.bytes, {
				fileType,
				abortSignal: input.signal,
				ignoreComments: true,
				/**
				* 是否抽取内嵌资源（图片）。**仅预览形态开启**。
				*
				* 不开的话，HTML 里图片只剩 `<img src="img.png">` —— 一个 iframe 内
				* 无法解析的相对路径，结果是"图全没了"（实测：附件数=0，src 为死链）。
				* 开启后库把图片内嵌成 `data:image/png;base64,...`，沙箱 iframe 也能显示。
				*
				* 为什么抽取（text）形态不开：纯文本产物本来就放不了图片，开了只浪费
				* 解析与内存。
				*
				* 风险收敛：单图上限 `MAX_INLINE_IMAGE_BYTES`（超限退化为文件名引用），
				* 库另有总量 128MB 预算，配合下面的 `decompressionLimits` 防 zip bomb。
				*/
				extractAttachments: input.format === "html",
				ocr: false,
				decompressionLimits: {
					maxUncompressedBytes: 100 * 1024 * 1024,
					maxZipEntries: 2e3,
					maxTableCells: 5e4
				},
				onWarning: (w) => {
					warnings.push({
						code: String(w.code ?? ""),
						message: w.message
					});
				}
			});
			let value;
			if (input.format === "html") value = await toHtml(ast, input.filename);
			else if (input.format === "markdown") {
				value = await toMarkdown(ast);
				const mdId = markdownPostProcessorOf(input.filename);
				const mdPost = mdId ? MARKDOWN_POST_PROCESSORS[mdId] : void 0;
				if (mdPost) value = mdPost(value);
			} else value = await toPlainText(ast);
			return {
				text: value,
				converterId: this.id,
				warnings
			};
		} catch (e) {
			throw toConvertError(e);
		}
	}
};
if (!verifyPdfWorkerAvailable()) log$1.warn("PDF worker 无法从 node_modules 本地解析，PDF 抽取可能失败（错误码 PDF_WORKER_MISSING）。常见原因：部署时裁剪了 node_modules，或 pdfjs-dist 产物缺失。请确认容器镜像包含完整的 node_modules。");
//#endregion
//#region src/document-converter/index.ts
/**
* document-converter/index.ts —— 转换层门面。
*
* 业务层（ingest / 路由）只调用 `toSourceText()`，不感知具体解析库。
*
* 职责：
*   1. 按文件名解析出 converter（registry）
*   2. 施加统一超时（防止恶意文件拖死 ingest）
*   3. 归一化错误（ConvertError）
*   4. 记日志（converterId / filename / 耗时 / 字节数 / warnings）
*
* 新增格式或更换解析库 = 在 `registerBuiltins()` 里注册一个新实现，本文件其余部分不动。
*/
const log = createLogger("doc-converter");
/** 单文件转换超时（ms）。 */
const CONVERT_TIMEOUT_MS = 3e4;
let builtinsRegistered = false;
/**
* 注册内置 converter。幂等。
*
* 顺序即优先级：
*   - passthrough 最先：文本类零成本，不应被通用 converter 抢先
*   - officeparser 其次：覆盖 docx/xlsx/pptx/pdf/odt/... 全部富文档
*/
function registerBuiltins() {
	if (builtinsRegistered) return;
	registerConverter(passthroughConverter);
	registerConverter(officeparserConverter);
	builtinsRegistered = true;
}
registerBuiltins();
/** 合并多个 AbortSignal：任一触发即中止。 */
function anySignal(signals) {
	const anyFn = AbortSignal.any;
	if (typeof anyFn === "function") return anyFn.call(AbortSignal, signals);
	const c = new AbortController();
	for (const s of signals) if (s.aborted) c.abort(s.reason);
	else s.addEventListener("abort", () => c.abort(s.reason), { once: true });
	return c.signal;
}
/**
* 把原始字节转换为供 chunker 与 LLM 使用的纯文本。
*
* 文本类直接 UTF-8 直通，富文档类走解析库并施加超时。
*
* @throws {ConvertError} 不支持的类型、加密、扫描件、超时等，均带稳定 `code`。
*/
async function toSourceText(input) {
	const converter = resolveConverter(input.filename, input.bytes);
	if (!converter) throw new ConvertError("UNSUPPORTED_FILE_TYPE", `不支持的文件类型: ${input.filename}`);
	if (converter.id === passthroughConverter.id) return converter.toSourceText(input);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), CONVERT_TIMEOUT_MS);
	const onAbort = () => controller.abort();
	if (input.signal?.aborted) controller.abort();
	else input.signal?.addEventListener("abort", onAbort, { once: true });
	const signal = input.signal ? anySignal([input.signal, controller.signal]) : controller.signal;
	const started = Date.now();
	try {
		const out = await converter.toSourceText({
			...input,
			signal
		});
		if (!out.text.trim()) {
			const isPdf = input.filename.toLowerCase().endsWith(".pdf");
			throw new ConvertError(isPdf ? "SCANNED_PDF_UNSUPPORTED" : "CONVERT_FAILED", isPdf ? `PDF 无可提取文本层（扫描件或图片型 PDF），且未开启 OCR: ${input.filename}` : `转换产物为空: ${input.filename}`);
		}
		log.info("转换完成", {
			filename: input.filename,
			converterId: out.converterId,
			bytes: input.bytes.length,
			chars: out.text.length,
			ms: Date.now() - started,
			warnings: out.warnings.length
		});
		for (const w of out.warnings) log.warn("转换告警", {
			filename: input.filename,
			code: w.code,
			message: w.message
		});
		return out;
	} catch (e) {
		const err = toConvertError(e);
		log.error("转换失败", {
			filename: input.filename,
			converterId: converter.id,
			code: err.code,
			ms: Date.now() - started,
			message: err.message
		});
		throw err;
	} finally {
		clearTimeout(timer);
		input.signal?.removeEventListener("abort", onAbort);
	}
}
//#endregion
//#region src/engines/wiki/ingest-v2/template.ts
/**
* template.ts — 读取 wiki/schema.md 与 wiki/purpose.md 作为抽取模板（FR-4b）。
*
* 这两个文件让用户/调用方自定义"这个 wiki 想抽什么、怎么组织"：
*   - purpose.md：声明 wiki 的目标领域与用途。
*   - schema.md：声明抽取偏好（想要哪些页面类型、关注字段、命名/语言约定）。
*
* ingest 时把它们「原样拼进 system prompt」（不强制机器解析骨架，容错）。
* 为空/不存在时用领域中立的默认骨架兜底，保证开箱即用。
*
* 注意：init 已存在的默认文件（manager.initWikiProject）可能只是空壳
* （如仅 `# Wiki Schema\n\nDefine ... here.`），这类视为"无有效内容"，用默认。
*/
/** Default purpose — software engineering knowledge base. */
const DEFAULT_PURPOSE = `This knowledge base accumulates and organizes engineering knowledge of software systems,
including system architecture, module design, data flow, deployment models, permission models, etc.
By ingesting requirement documents, architecture designs, meeting notes, RFCs, technical decisions and other
source documents, it builds a structured, cross-referenced knowledge graph to help team members quickly
understand the system landscape and the rationale behind design decisions.`;
/** Default schema skeleton — software engineering knowledge base. */
const DEFAULT_SCHEMA = `# Page types
- entity — a concrete component or role in the system; must declare a kind field
- concept — an abstract design idea (system architecture, module boundaries, data flow, deployment model, permission model, evaluation framework, etc.)
- source — one summary page per ingested source document; must declare a source_type field
Other types (comparison, synthesis, etc.) may be created as needed.

# Fields / sections per type
- entity:
    - kind: module | service | platform | external_system | user_role | other (required)
    - definition: responsibility / purpose
    - key attributes: key properties
    - relationships: relationships to other entities
- concept:
    - definition: concept definition
    - significance: importance / role
    - related entities: associated entities
    - common topics: system architecture, module boundaries, data flow, deployment model, permission model, evaluation framework
- source:
    - source_type: requirement | architecture | meeting | rfc | decision | other (required)
    - source document summary
- Use OKF sections where applicable: # Schema / # Examples / # Citations

# Naming & language
- slug: lowercase, spaces→hyphens
- Output language: follow the source document — do not switch`;
/** 判断一段正文是否"有实质内容"（排除 init 写入的空壳占位）。 */
function hasMeaningfulContent(body) {
	return body.replace(/^#.*$/gm, "").replace(/Define\b[^.。]*[.。]?/gi, "").replace(/\s+/g, "").length >= 8;
}
function readTemplateFile(projectPath, name) {
	const full = join(projectPath, "wiki", name);
	if (!existsSync(full)) return null;
	try {
		const { body } = parseFrontmatter(readFileSync(full, "utf-8"));
		const trimmed = body.trim();
		if (!trimmed || !hasMeaningfulContent(trimmed)) return null;
		return trimmed;
	} catch {
		return null;
	}
}
/**
* 加载抽取模板。存在且有实质内容则用用户的；否则用领域中立默认。
*/
function loadTemplate(projectPath) {
	const purpose = readTemplateFile(projectPath, "purpose.md");
	const schema = readTemplateFile(projectPath, "schema.md");
	return {
		purpose: purpose ?? DEFAULT_PURPOSE,
		schema: schema ?? DEFAULT_SCHEMA,
		customized: purpose != null || schema != null
	};
}
//#endregion
export { ConvertError as a, previewModeOf as c, getGlobalLlmConcurrency as d, getIngestConcurrency as f, toSourceText as i, toPreviewFormat as l, loadConfig as m, DEFAULT_SCHEMA as n, extractableExtensions as o, getWikiBinaryFileMaxBytes as p, loadTemplate as r, maxBytesOf as s, DEFAULT_PURPOSE as t, toWireFormats as u };
