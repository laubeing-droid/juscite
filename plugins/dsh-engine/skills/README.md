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
