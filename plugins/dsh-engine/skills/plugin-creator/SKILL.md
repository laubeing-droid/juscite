---
name: plugin-creator
description: 创建、修改并验证可安装的 Juscite DSH 插件源码（Host half 四件套：package.json、cordis.patch.yml、index.js apply、根 plugins.json 登记）。也响应 $plugin-creator。普通任务执行、使用现有插件、其他产品的插件开发不属于此技能。方法底本为 ResearchCore plugin-creator（AGPL-3.0，原件在 ../upstream/persona-presets/…/plugin-creator/）；references/ 为原方法专题参照（Lexora 协议语义），本机协议以本文件与现 docs/skills 包源码为准，两者冲突时以本文件为准。
license: MIT
来源: 本产品自写技能（业主自有）
---

# 创建 Juscite DSH 插件

将需求变成可构建、可修改的真实插件源码。生成目标=用户工作区源码目录（不是安装清单）；先构建保源码，再由用户显式安装；不以占位 demo 代替需求。

## 1. 确定行为与能力

从当前对话确定输入、触发时机、呈现位置、生效范围、持久数据和停止方式。描述充分时直接实施，只询问会改变实现的缺失信息；没有设置需求时优先复用启用、禁用，不额外增加页面。

**功能归位优先**：文书/表单/材料类功能优先给已有 docs/workspace/knowledge 插件加叶子子功能（子路由+子工具），独立生命周期确有必要才新开 DSH 包；不并存两份同类实现。

## 2. 本机协议：DSH 四件套

一个 DSH 插件包=插件根目录下四个件（真实样例见 `plugins/dsh-engine/docs/` 同类包）：

**(1) `package.json`** —— 身份与导出面：

```json
{
  "name": "@juscite/dsh-counter",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "index.js",
  "exports": {
    ".": "./index.js",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./package.json": "./package.json"
  },
  "files": ["index.js", "cordis.patch.yml", "README.md"],
  "dsh": { "channel": "public", "bundle": { "patch": "./cordis.patch.yml" } }
}
```

**(2) `cordis.patch.yml`** —— bundle 层挂载行（id 即插件名）：

```yaml
- insert:
    - id: juscite-counter
      name: '@juscite/dsh-counter'
```

**(3) `index.js`** —— Host half 入口（ESM 具名导出，不用 default）：

```js
export const name = 'juscite-counter'
export const inject = ['tools', 'connection']
export function apply(ctx, config) {
  ctx.tools.register(defineTool({
    name: 'counter_increment',
    description: '计数器 +1 并返回当前值。',
    parameters: {},
    policy: 'auto',
    async execute() { /* 真实实现；失败给具名错误，不做空 handler */ },
  }))
}
```

**(4) 根 `plugins.json`** —— 追加一行 `{"source":"<目录名>"}`（目录名如 `counter`）。此件属于**安装步骤**：由用户在安装时确认后修改，生成物阶段只提示用户将追加这一行，不自动改 plugins.json 启用未知代码。

模型工具走 `defineTool→ctx.tools.register`（参数 schema、policy、失败给原 NamedApiError/ToolError）；HTTP 面走 `ctx.connection.fetch.register`（exact 路由、方法闭集）；需要 UI 的按同条真实 slot 注册；取消用现 exec.signal 接原 worker/进程。

## 3. 创建源码并构建

在用户工作区的独立目录保留真实源码（不生成在安装清单里）。**没有构建器要装**：纯 Host half（无客户端 UI）的包不需要构建；带 client 的包用现构建脚本（PREP-01 装好的 `packaging/scripts/build-dsh-client.mjs <source> <moduleId> <out>`），构建产物 `client/index.js` 不手改，源码始终保留。

依据运行报错与真实装载结果修复；不能用 node --check 或后台单测冒充插件验收。

## 4. 交付与安装

1. 源码目录交付：简述入口（name/apply）、已检查行为与待验证项。
2. 安装由用户显式发起：走现安装面（`POST /api/juscite-skills/install`，body 带 path 指向源码目录；或技能面板导入）。**未安装前不进正式清单**；安装确认后由用户/安装面修改根 plugins.json，本技能不代改。
3. 缺依赖清单：生成包说明时列出运行所需依赖与当前缺失项（K0301）；非法包/缺依赖包明确失败，无自动写入全局 AGENTS。
4. 同名冲突显式：目标清单已有同名插件/技能时不覆盖，报冲突并列两侧身份（K0326），等用户裁决。

## 5. 验证

检查所需行为、状态恢复、禁用/重新启用后配置保持、取消与失败路径。装载/禁用/重启配置保持以真实挂载链为准（挂载→禁用→重启→状态不变）；编译通过只证明编译阶段。等待安装确认时不循环轮询。

## references（原方法专题参照，Lexora 协议语义）

原 ResearchCore 参考件在 `references/`（capabilities/authoring/lifecycle/views/commands/documents/events 等）。读它们时只取**方法与检查清单**（行为确定、状态恢复、生命周期释放、验收诚实）；一切协议形状（Lexora.activate/render、extension.json、.lexora-extension、lexora_* 工具）在本机一律换成第 2 节的 DSH 四件套与现真实注册面。
