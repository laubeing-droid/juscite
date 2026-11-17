/**
 * C1 模块 Config 校验器（docs/module-contract-20261117.md §1.3）。
 *
 * JSON Schema draft-07 子集，关键字只实现 §1.3 清单：type / properties /
 * required / enum / default / minimum / maximum / pattern，外加
 * additionalProperties（**缺省即 false——默认拒绝未知键，不留后门**）。
 * 运行时自带（juscite-runtime 对 zod/schemastery 零依赖，§0.3）。
 * 纯函数：输入 schema + 值，输出校验结果（default 已回填的值），无副作用。
 */
import type { JsonSchemaObject, JsonSchemaValue } from './module.js';

export interface ConfigIssue {
  /** 点分路径，根为空串（如 `reminder.intervalSeconds`）。 */
  path: string;
  message: string;
}

export interface ConfigValidationResult {
  ok: boolean;
  /** default 回填后的值；schema 缺省时 = 入参对象或空对象。 */
  value: Record<string, unknown>;
  issues: ConfigIssue[];
}

function typeOf(value: unknown): 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null' | 'other' {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'object') return 'object';
  return 'other';
}

function checkLeaf(schema: JsonSchemaValue, value: unknown, path: string, issues: ConfigIssue[]): unknown {
  if (schema.enum) {
    if (!schema.enum.includes(value)) {
      issues.push({ path, message: `must be one of ${JSON.stringify(schema.enum)}` });
      return value;
    }
    return value;
  }
  switch (schema.type) {
    case 'string': {
      if (typeof value !== 'string') {
        issues.push({ path, message: 'must be a string' });
        return value;
      }
      if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
        issues.push({ path, message: `must match pattern ${schema.pattern}` });
      }
      return value;
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        issues.push({ path, message: 'must be a finite number' });
        return value;
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        issues.push({ path, message: `must be >= ${schema.minimum}` });
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        issues.push({ path, message: `must be <= ${schema.maximum}` });
      }
      return value;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') issues.push({ path, message: 'must be a boolean' });
      return value;
    }
    case 'array': {
      if (typeOf(value) !== 'array') issues.push({ path, message: 'must be an array' });
      return value;
    }
    case 'object': {
      // nested object: same rules as the root (default-deny unknown keys)
      if (typeOf(value) !== 'object') {
        issues.push({ path, message: 'must be an object' });
        return value;
      }
      return checkObject(schema, value as Record<string, unknown>, path, issues);
    }
    default: {
      issues.push({ path, message: `unsupported schema type at ${path || '<root>'}` });
      return value;
    }
  }
}

function checkObject(
  schema: Pick<JsonSchemaObject, 'properties' | 'required' | 'additionalProperties'>,
  input: Record<string, unknown>,
  prefix: string,
  issues: ConfigIssue[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const props = schema.properties ?? {};
  for (const key of schema.required ?? []) {
    if (!(key in input) || input[key] === undefined) {
      issues.push({ path: prefix ? `${prefix}.${key}` : key, message: 'is required' });
    }
  }
  for (const [key, sub] of Object.entries(props)) {
    const childPath = prefix ? `${prefix}.${key}` : key;
    const raw = input[key];
    if (raw === undefined) {
      if (sub.default !== undefined) out[key] = sub.default;
      continue;
    }
    out[key] = checkLeaf(sub, raw, childPath, issues);
  }
  // additionalProperties 类型上只可能是 false/undefined（§1.3：默认拒绝，无 true 口子）
  for (const key of Object.keys(input)) {
    if (!(key in props)) {
      issues.push({ path: prefix ? `${prefix}.${key}` : key, message: 'unknown property (additionalProperties denied)' });
    }
  }
  return out;
}

/** 校验模块 Config（§1.3）。schema 缺省 = 无配置：入参必须是 undefined 或空
 * 对象（多一个键都不收）。返回值含 default 回填，供 apply 第二参直接使用。 */
export function validateModuleConfig(
  schema: JsonSchemaObject | undefined,
  input: unknown,
): ConfigValidationResult {
  if (!schema) {
    if (input === undefined) return { ok: true, value: {}, issues: [] };
    if (typeOf(input) === 'object' && Object.keys(input as Record<string, unknown>).length === 0) {
      return { ok: true, value: {}, issues: [] };
    }
    return {
      ok: false,
      value: {},
      issues: [{ path: '', message: 'module declares no Config - config must be empty' }],
    };
  }
  if (input === undefined) input = {};
  if (typeOf(input) !== 'object') {
    return { ok: false, value: {}, issues: [{ path: '', message: 'config must be an object' }] };
  }
  const issues: ConfigIssue[] = [];
  const value = checkObject(schema, input as Record<string, unknown>, '', issues);
  return { ok: issues.length === 0, value, issues };
}
