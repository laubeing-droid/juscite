# @juscite/dsh-skills

法律技能的**本地包管理**（G-㉑）。旧产品 `legalSkills.ts` 的技能格式就是
`SKILL.md` + YAML frontmatter（`name` / `description`），和 DSH 原生 `skill` 工具同格式；
本插件只补「装 / 卸 / 导入 / 自定义 / 回收站」，不造另一套运行时。

## 目录

| 路径 | 作用 |
|---|---|
| `$DSH_HOME/skills/<name>/SKILL.md` | 已安装技能；DSH 的 `skill` 工具直接扫描这里 |
| `$DSH_HOME/skills/<name>/manifest.json` | 来源 / 分类 / 版本 / contentHash / 安装时间 |
| `$DSH_HOME/skill-market/<name>/` | 本地「可安装」包（把一个技能目录放进来即可） |
| `$DSH_HOME/skill-trash/<name>--<ts>/` | 卸载或覆盖前的可恢复副本 |

环境变量覆盖：`JUSCITE_SKILLS_DIR` / `JUSCITE_SKILL_MARKET` / `JUSCITE_SKILL_TRASH`。

## 工具

- `skill_catalog` 合并「已安装 + 市场目录 + 回收站」，带分类计数；
- `skill_get` 读已装技能的 SKILL.md 全文；
- `skill_install`（`name` 从市场目录 / `path` 从任意本地目录，`overwrite` 覆盖）；
- `skill_uninstall` → 返回恢复 token；`skill_restore` 还原；
- `skill_import_zip` 导入 `.zip`（≤25MB、解压 ≤50MB、单文件 ≤20MB、≤500 文件，
  拒绝路径穿越/符号链接/Windows 保留名/重复路径/多技能包）；
- `skill_save_custom` 新建/更新自定义技能（缺 frontmatter 自动补 name/description）。

## HTTP（同源，Client 面板用）

`GET /api/juscite-skills/state`、`GET /skill?name=`、`GET /trash`、
`POST /install`、`/uninstall`、`/restore`、`/save-custom`、`/import`（`application/zip` 原始字节或 `{path}`）。


## 技能域搬迁承接面（2026-11-25，catalog.js）

原 runtime 过渡件四件（skill-catalog/skill-injection/skills-custombin/server-skills）
随主-5 小木作搬迁退役，本包 catalog.js 承接（语义逐函数移植）：

- 工具（EXACT-NAME，与既有七管理工具并存）：`search_skills` / `load_skill` /
  `refresh_skills` / `install_skill`（policy auto/auto/auto/on-request，
  I-3 审批门同表；install_skill 审批卡携 instructions 摘要）。
- HTTP（G2 exact，`/api/juscite-skills-catalog/*`，runtime 经
  `/v1/dsh/plugin-api/*` 分派行访问；壳侧 JUSCITE_SKILLS_PATH 已重锚）：
  `GET /list`、`POST /refresh`、`POST /install`、`GET /detail?id=`、
  `GET /state`、`GET /diagnostics`、`POST /resolve-turn`、
  `GET /resources?skill=`、`GET /resource?skill=&path=`、
  `POST /resources-search`、`GET|POST /custombin/skills`、
  `POST /custombin/skills/delete`、`POST /custombin/skills/restore`、
  `POST /activation {id,enabled}`。
- 定位链（零数据迁移，磁盘即数据面）：技能根 `JUSCITE_SKILL_ROOTS`（serve-entry
  注入缝）+ `JUSCITE_NATIVE_SKILL_ROOTS` + 用户根 `JUSCITE_USER_SKILL_ROOT >
  ~/.juscite/skills`；自定义箱 `<JUSCITE_DATA_DIR>/skills/custom` 与
  `/skills/.trash`；全技能面关 `JUSCITE_SKILLS=off|0|false`。
- 不变量：PIT #49 entry/assets containment（词法+realpath）、PIT #70
  stage-verify-replace 安装、批7-12 #30 渠道声明契约（无 catalog.json 拒装
  fail-closed）、D3 注入口径（活动上限 3 / 预算 24KB / 外语门 / supplemental
  仅显式）逐项保持 runtime 技术储备原型。

## 本机技能启停

设置 → 模型网关 → 技能，或对话资产 → 本机技能，可搜索说明并启停。
关闭状态保存在既有自定义技能根的 `.activation.json`，重开后保留；关闭的技能
不会进入 D3 自动注入、检索、模型加载工具和资源读取。管理详情仍可查看，
安装／导入沿原入口。`client.js` 是同一包的页面，没有新增运行时或技能库。

合成验证：`probe-137-skills-activation.mjs` 检查实际 P 挂载、工具、D3 和重开；
`probe-137-gateway-ui.mjs` 检查正常设置入口。完整安装候选验收另行记录。
