/**
 * Juscite DSH-compat shim - '@deepseek-ai/dsh-tools'（批2-01 架-1）。
 *
 * 真实生态插件（如 @deepseek-ai/dsh-tool-ask-user）以
 * `import { defineTool } from "@deepseek-ai/dsh-tools"` 取工具定义器。本 shim
 * 在挂载时以 junction 进驻插件 staging 的 node_modules，令该 bare import 可解析
 * （宿主不携带 DeepSeek 私有包）。defineTool 原样保留作者 DSL 形状（P1-HOST-API
 * §2.2/§2.3：parameters 作者 DSL、output.schema+render、execute(args, exec)），
 * 翻译为 Juscite ToolDecl 的工作在 runtime/src/host/dsh/translate.ts。
 *
 * 有意不复刻上游 defineTool 的校验（缺 output 即 TypeError）：Juscite ToolDef
 * 无 output 面（module-contract §6.1 ❌），翻译层丢弃 output 并在挂载报告具名。
 */
export function defineTool(definition) {
  if (typeof definition !== 'object' || definition === null) {
    throw new TypeError('[juscite-dsh-shim] defineTool expects a definition object');
  }
  return { __dshDefineTool: true, ...definition };
}
