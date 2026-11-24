/**
 * Juscite DSH-compat shim - '@deepseek-ai/schemastery'（批2-01 架-1）。
 *
 * 真实生态插件在模块顶层用 z.object/z.union/... 构造 Config schema（例：
 * dsh-tool-ask-user `Config = z.object({ mode: z.union([...]).default('legacy'),
 * timeout: z.union([-1, z.number().step(1).min(1).max(2147483)]).default(120) })`）。
 * 本 shim 只需支撑「构造期 graph + best-effort parse」让插件可加载；schema 图的
 * 形状由本仓自持（宿主据其读 default/枚举），翻译/校验语义见
 * runtime/src/host/dsh/host.ts。表达力超出子集的构造（role/transform/dict 等）
 * 一律具名抛错（module-contract §3.4：报错而不是近似）。
 *
 * 语义边界（named residual）：本 shim 的 parse 非 schemastery 全语义——对象
 * 未知键**保留透传**（schemastery 默认行为本仓未逐条核实，标 UNKNOWN；不做
 * 静默裁剪），类型/枚举/default 填充按子集实现。
 */

class ShimSchema {
  constructor(kind, options = {}) {
    this.__dshSchema = true;
    this.kind = kind;
    Object.assign(this, options);
    if (this.requiredFlag === undefined) this.requiredFlag = true;
  }
  default(value) {
    this.default_ = value;
    return this;
  }
  required(flag = true) {
    this.requiredFlag = flag;
    return this;
  }
  optional() {
    this.requiredFlag = false;
    return this;
  }
  /** 数字约束链（ask-user Config：z.number().step(1).min(1).max(2147483)）。 */
  min(n) {
    this.min_ = n;
    return this;
  }
  max(n) {
    this.max_ = n;
    return this;
  }
  step(n) {
    this.step_ = n;
    return this;
  }
  /** 子集外链式构造（role/transform/dict/strict 等）→ 具名抛错。 */
  __unsupported(method) {
    throw new Error(
      `[bridge_unsupported_config] schemastery shim: .${method}() is outside the Juscite shim subset (object/union/string/number/boolean/array + default/min/max/step/required/optional) - refusing to approximate (module-contract §3.4)`,
    );
  }
  parse(data) {
    return parseValue(this, data);
  }
}

/** 内部可选数据属性（parse 读 optional 约束用；未设置=undefined 是合法状态，
 * PIT #79：不能代理成函数——parse 内部靠 !== undefined 判可选项，代理成函数
 * 会让缺必填被当作有函数默认值、缺 min/step 的 number 误入步进分支（NaN）。 */
const OPTIONAL_INTERNAL_FIELDS = new Set(['default_', 'min_', 'max_', 'step_']);

function proxyUnsupported(target) {
  return new Proxy(target, {
    get(obj, prop) {
      if (typeof prop === 'string' && prop in obj) return obj[prop];
      if (typeof prop === 'symbol') return obj[prop];
      if (typeof prop === 'string' && OPTIONAL_INTERNAL_FIELDS.has(prop)) return obj[prop];
      return (...args) => obj.__unsupported(String(prop));
    },
  });
}

function finish(schema) {
  return proxyUnsupported(schema);
}

function parseValue(schema, data) {
  if (schema.kind === 'union') {
    const options = schema.options;
    // 字面量分支优先精确相等；schema 分支逐个 try parse
    for (const option of options) {
      if (option instanceof ShimSchema) {
        try {
          return parseValue(option, data);
        } catch {
          // 试下一分支
        }
      } else if (data === option) {
        return data;
      }
    }
    throw new Error(`expected one of ${JSON.stringify(options.map(String))}, got ${JSON.stringify(data)}`);
  }
  switch (schema.kind) {
    case 'object': {
      const input = data === undefined ? {} : data;
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        throw new Error('expected an object');
      }
      const out = {};
      for (const [key, sub] of Object.entries(schema.properties)) {
        const raw = input[key];
        if (raw === undefined) {
          if (sub.default_ !== undefined) out[key] = sub.default_;
          else if (sub.requiredFlag) throw new Error(`property ${JSON.stringify(key)} is required`);
          continue;
        }
        out[key] = parseValue(sub, raw);
      }
      // 未知键保留透传（named UNKNOWN，见文件头）
      for (const [key, value] of Object.entries(input)) {
        if (!(key in schema.properties) && !(key in out)) out[key] = value;
      }
      return out;
    }
    case 'string': {
      if (typeof data !== 'string') throw new Error('expected a string');
      return data;
    }
    case 'number': {
      if (typeof data !== 'number' || !Number.isFinite(data)) throw new Error('expected a finite number');
      if (schema.min_ !== undefined && data < schema.min_) throw new Error(`expected >= ${schema.min_}`);
      if (schema.max_ !== undefined && data > schema.max_) throw new Error(`expected <= ${schema.max_}`);
      if (schema.step_ !== undefined && schema.min_ !== undefined && (data - schema.min_) % schema.step_ !== 0) {
        throw new Error(`expected a multiple of ${schema.step_} from ${schema.min_}`);
      }
      return data;
    }
    case 'boolean': {
      if (typeof data !== 'boolean') throw new Error('expected a boolean');
      return data;
    }
    case 'array': {
      if (!Array.isArray(data)) throw new Error('expected an array');
      return data;
    }
    default:
      throw new Error(`[bridge_unsupported_config] shim kind ${String(schema.kind)} is not parseable`);
  }
}

function make(kind, options) {
  return finish(new ShimSchema(kind, options));
}

/** 默认导出（插件 `import z from '@deepseek-ai/schemastery'`）。 */
export default function z(...args) {
  // 零参/带描述调用在子集外 → 具名抛错（不猜语义）
  throw new Error(
    `[bridge_unsupported_config] schemastery shim: bare z(...) calls are outside the subset; use z.object/z.union/z.string/z.number/z.boolean/z.array`,
  );
}

z.object = (properties = {}) => make('object', { properties });
z.union = (options = []) => make('union', { options });
z.string = () => make('string', {});
z.number = () => make('number', {});
z.boolean = () => make('boolean', {});
z.array = (inner) => {
  if (inner !== undefined && !(inner instanceof ShimSchema)) {
    throw new Error('[bridge_unsupported_config] z.array expects a shim schema or nothing');
  }
  return make('array', { inner });
};
export { ShimSchema };
