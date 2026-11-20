/**
 * DSH 插件引擎版本兼容判定（批5-01，issue #8 动作 4「engines.dsh 校验接入」；
 * ROUTE-AND-RISKS-20261120.md A-12 消账）。
 *
 * 吸收来源（**照抄逻辑不搬文件**；DSH 生态现成件优先——模块化铁律②不自养）：
 * juscite-engine@b9dad59f packages/boot/app-boot/src/plugin-compatibility.ts
 * （deepseek-harness 上游同件，117 行）：engines.dsh 优先且独断、否则
 * peerDependencies 中全部 @deepseek-ai/dsh(-*) 范围必须满足；预发布版本参与
 * range 匹配；源码工作区 peer workspace:^/~/* 指向当前运行时；engines.dsh 的
 * workspace: 值=无效范围；engines 非对象/engines.dsh 非字符串=清单格式错误；
 * 空范围或无效范围=不满足。semver.satisfies({includePrerelease:true})（semver
 * 7.8.6 已在 runtime 依赖树，本批升为显式声明）。
 *
 * 钉定值（A-12「主仓兼容目标未钉」消账）：DSH_RUNTIME_PIN = '0.2.2-rc.1'
 * = engine fork 基线（juscite-engine = deepseek-harness fcc0ad46 =
 * dsh-v0.2.2-rc.1 后 master HEAD，ISSUES-LEDGER-20261119.md 关键事实行）。
 * 生态真包兼容性实证：dsh-context@0.86.0 engines.dsh =
 * ">=0.2.0-rc.2 || >=0.2.1-rc.2 || >=0.2.2-rc.1"（真包解剖原件
 * docs/internal/tmp-dsh-context-inspect/package/package.json）——钉定值满足
 * 生态 range。探针可经 opts.runtimeVersion 注入测试值。
 *
 * **具名不搬**：批准式豁免面（profile compatibility.json + acceptRisk +
 * `dsh plugin allow-version` CLI）不搬——主仓宿主无 profile 体系，unmet=
 * 具名拒（fail-closed）；豁免属 DSH plugin-manager 批准面，未来需要时另行
 * 开票。getDshRuntimeVersion() 的包版本自读不搬（主仓钉定=常量+注入，无
 * app-boot 自身版本语义）。
 *
 * 钉版 SOP（docs/dsh-pin-sop.md）：运行时钉定值只跟 DSH 正式 release tag
 * （prerelease 仅当为 fork 基线既成事实时作为起点，追新必须落在正式 tag）。
 */
import semver from 'semver';
// 类型面：本仓只消费 satisfies/valid 两函数（生态件同面）；@types/semver 未入
// devDeps，最小声明面见 src/types/semver.d.ts（零新 dev 依赖）。

/** 主仓 DSH 兼容目标（钉定；来源注记见头注）。 */
export const DSH_RUNTIME_PIN = '0.2.2-rc.1';

export interface DshPluginCompatibilityIssue {
  /** 不满足的要求键：'engines.dsh' 或 peer 包名。 */
  requirements: Record<string, string>;
  runtimeVersion: string;
}

function satisfiesPinned(runtimeVersion: string, range: string): boolean {
  // 空范围=无效=不满足（生态件口径）；预发布参与匹配
  return range.trim() !== '' && semver.satisfies(runtimeVersion, range, { includePrerelease: true }) === true;
}

/**
 * 逐条判定（ecosystem 件 unmetRequirements 转写）。清单格式错误抛 TypeError
 * （调用方归 bridge_bad_manifest）；返回 unmet 键集，空对象=全部满足。
 */
export function unmetDshRequirements(fields: Record<string, unknown>, runtimeVersion: string): Record<string, string> {
  const engines = Object.hasOwn(fields, 'engines')
    ? (fields.engines as unknown)
    : {};
  if (engines !== null && (typeof engines !== 'object' || Array.isArray(engines))) {
    throw new TypeError('Plugin manifest engines must be an object');
  }
  const enginesRec = engines as Record<string, unknown>;
  if (Object.hasOwn(enginesRec, 'dsh')) {
    const range = enginesRec.dsh;
    if (typeof range !== 'string') throw new TypeError('Plugin manifest engines.dsh must be a string');
    // engines.dsh 声明在位=独断（peerDependencies 全忽略，生态件口径）
    return satisfiesPinned(runtimeVersion, range) ? {} : { 'engines.dsh': range };
  }
  if (!Object.hasOwn(fields, 'peerDependencies')) return {};
  const peers = fields.peerDependencies as unknown;
  if (peers === null || typeof peers !== 'object' || Array.isArray(peers)) {
    throw new TypeError('Plugin manifest peerDependencies must be an object');
  }
  const unmet: Record<string, string> = {};
  for (const [name, range] of Object.entries(peers as Record<string, unknown>)) {
    if (typeof range !== 'string') throw new TypeError(`Plugin manifest peerDependencies[${JSON.stringify(name)}] must be a string`);
    if (name !== '@deepseek-ai/dsh' && !name.startsWith('@deepseek-ai/dsh-')) continue;
    // 仅 peer 面：workspace:^/~/* 指向当前运行时（源码工作区语义）
    const requirement = ['workspace:^', 'workspace:~', 'workspace:*'].includes(range) ? runtimeVersion : range;
    if (!satisfiesPinned(runtimeVersion, requirement)) unmet[name] = range;
  }
  return unmet;
}

/**
 * 插件 DSH 兼容判定入口（生态件 evaluatePluginCompatibility 主干转写；
 * 豁免面具名不搬——unmet 即具名拒）。返回 undefined=全部满足。
 */
export function evaluatePluginDshCompatibility(
  manifest: Record<string, unknown>,
  runtimeVersion: string = DSH_RUNTIME_PIN,
): DshPluginCompatibilityIssue | undefined {
  if (semver.valid(runtimeVersion) === null) {
    throw new TypeError(`Invalid dsh runtime version: ${JSON.stringify(runtimeVersion)}; expected a semantic version`);
  }
  const requirements = unmetDshRequirements(manifest, runtimeVersion);
  if (Object.keys(requirements).length === 0) return undefined;
  return { requirements, runtimeVersion };
}
