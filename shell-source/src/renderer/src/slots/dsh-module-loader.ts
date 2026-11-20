/**
 * DSH client 模块表（批4-01 issue #4 项 1）。
 *
 * 线格式实证（dsh-context@0.86.0 lib/client.js 解剖，2026-11-21）：生态真包
 * client bundle 以 `window.__ModuleLoader__.load({id, factory})` 自注册，
 * factory 收一个 require 函数，外键面 = `react` / `react/jsx-runtime` /
 * `react-dom` / `@deepseek-ai/dsh-client-ui-primitives`；模块导出
 * `{ name, inject: ['slots','locale'], apply(ctx) }`（client-modules.md 懒 CJS 表）。
 *
 * 本表是同一 wire 的宿主半端：外键由宿主映射到本页真实模块（react 同实例，
 * hooks 才能跨插件工作）；表外键具名拒（bridge_unsupported_module）——
 * ui-primitives 等 DSH 组件库不在本批 shim 面（具名残项，见 design.md v2）。
 */

type DshRequire = (id: string) => unknown

interface DshFactoryEntry {
  id: string
  factory: (require: DshRequire) => unknown
}

export interface DshClientModule {
  name?: string
  inject?: string[]
  apply?: (ctx: unknown) => void
}

export interface DshModuleLoaderGlobal {
  load: (entry: DshFactoryEntry) => void
  require: (id: string) => unknown
  registered: () => string[]
}

const registeredFactories = new Map<string, DshFactoryEntry>()
let externals: Record<string, unknown> = {}

function hostRequire(id: string): unknown {
  if (id in externals) return externals[id]
  throw new Error(`bridge_unsupported_module: client module '${id}' is not provided by this host (provided: ${Object.keys(externals).join(', ') || 'none'})`)
}

/** 幂等安装：window.__ModuleLoader__ 在位即不覆盖（重复 boot 安全）。 */
export function installModuleLoader(externalMap: Record<string, unknown>): void {
  externals = { ...externals, ...externalMap }
  const w = window as unknown as { __ModuleLoader__?: DshModuleLoaderGlobal }
  if (!w.__ModuleLoader__) {
    w.__ModuleLoader__ = {
      load: (entry) => {
        if (!entry || typeof entry.id !== 'string' || typeof entry.factory !== 'function') {
          throw new Error('bridge_bad_boot_entry: __ModuleLoader__.load requires {id, factory}')
        }
        registeredFactories.set(entry.id, entry)
      },
      require: hostRequire,
      registered: () => [...registeredFactories.keys()]
    }
  } else {
    // 既有表的 require 闭包持旧 externals——重新绑定到合并后的键面。
    w.__ModuleLoader__.require = hostRequire
  }
}

/** 物化一个已 load 的 bundle：跑 factory（懒 CJS），返回模块导出。 */
export function materializeModule(id: string): DshClientModule {
  const w = window as unknown as { __ModuleLoader__?: DshModuleLoaderGlobal }
  const entry = registeredFactories.get(id)
  if (!entry) throw new Error(`bridge_unknown_module: '${id}' was never load()ed (registered: ${w?.__ModuleLoader__?.registered().join(', ') || 'none'})`)
  const exportsShape = entry.factory(hostRequire)
  if (!exportsShape || typeof exportsShape !== 'object') {
    throw new Error(`bridge_plugin_failed: module '${id}' factory returned a non-object export`)
  }
  return exportsShape as DshClientModule
}
