# plugins/dsh-engine — engine 插件池（批7-01，主仓 issue #19；批7-02 #20 增 docs 包）

> 整体挂 engine 包（业主 2026-11-21 器官移植禁令下的钦定路线；本目录 = 该令的施工落点）。
> **零拆解移植**：三包以整包形态驻留，runtime `src/` 零改动；唯一整合通道 =
> DSH 宿主（`runtime/src/host/dsh/`，#21/#33 前序成果）按 `plugins.json` 装配。

## 来源与等值

- 来源仓：juscite-engine fork（外部自有仓，只读参照）
- 来源分支/提交：
  - workspace/skills 两包（批7-01）：`juscite/rc5` @ `2eeefb3c50cf8ba26a2b66034449b455ba987498`
    （= 上游 dsh-v0.2.2-rc.5 `9c2670d3bc` + 30 commits；#33 批7-15 换基成果）
  - docs 包（批7-02 #20）：`origin/main` @ `eae34cfb1de0e9bcc343f50e54dac08803f59ab7`
    —— `juscite/rc5` 分支系 #33 换基本地谱系（未 push 待业主授权，检出目录已清），
    docs 包改从 main 取；**等值性实证 2026-11-21**：main 上池内既有 14 文件
    （workspace 6 + skills 5 + vendor/unpdf 3）SHA-256 与本档在档 rc5 值逐位全同
    （skills/index.js=89ad5a06 正是补丁前 fork 原样值），docs 包本身=同一 26 段补丁链
    （p1e1/doclib/docarchive）+3 笔 fork docs commit（44caf627/caf225af/eae34cfb，
    末笔即 main HEAD）在两谱系的同源产物
- 拷贝口径：整包逐字节拷贝（批7-01 workspace 包 `diff -r` 逐字节等值实测；
  skills 包 = fork 原样 + **一份具名 compat 补丁**，见下节；批7-02 docs 包
  `diff -r` 逐字节等值 2026-11-21 实测，**零补丁**——15 工具全带 `execute`
  （index.js 15/15），过宿主挂载期硬校验（wire/translate.ts:202）无需 compat）
- 许可：三包 MIT（package.json `license` 字段）；`workspace/vendor/unpdf` 为
  vendored 第三方（MIT，自带 LICENSE 随包保留）——产品侧披露见
  `packaging/THIRD-PARTY-NOTICES.md` 手工披露节；docs 包无 vendor 依赖
  （仅 node: 内建 + 宿主提供的 @deepseek-ai/dsh-tools），无新增披露面

## skills 包 compat 补丁（挂载必需，具名存证）

- 现象：上游 DSH 对无 `execute` 的 defineTool **惰性校验**（skills 七工具在
  engine 内只走 `/api/juscite-skills` HTTP 面——juscite-dsh `tools/probe-skills.mjs`
  即纯 HTTP 驱动实证）；Juscite 宿主翻译面在**挂载期**硬校验 execute 必有
  （`runtime/src/host/dsh/wire/translate.ts:202`）→ 原样整包挂载即
  `bridge_bad_decl: tool skill_catalog: execute(args, exec) is required`，
  整行挂载失败（首跑实测留档）。
- 补丁：`compat/skills-index-juscite-host-execute.patch`（78 行）——七工具各补
  `execute`，**逐字镜像各自 HTTP 路由 handler 的内部函数调用**
  （catalog/skillDetail/installInput/uninstall/restore/installFromZip/
  saveCustom），能力语义零新增、零删改；补丁头注具名票号与两侧校验语义。
- 补丁后 `skills/index.js` SHA-256：
  `0b8a906510f856a503f066c9d5a9c9072d5ab54f4fd5a293471f17d2c5efa7fc`
  （patch 文件本体 `7c66c24d9ada807d9a5d020f2126a9dbd2ac33c7d7f0704d6d6ddbc821bd8830`）；
  其余 13 文件仍与 fork 逐字节等值。上游基线升级（#33 跟踪制度触发 delta 票）时
  本补丁随链重放。

## 池内三包与能力对应（issue #19 四件 + issue #20 文书生成管线）

| 包 | 能力 | 工具（挂载后出线面） |
|---|---|---|
| `workspace/`（@juscite/dsh-workspace） | extract.mjs+vendor/unpdf（解析）、docx-redact.mjs（结构脱敏）、case_autofill（回填） | case_files_list / case_file_read / case_file_extract / workspace_search / case_research_get / case_research_save / case_workspace_init / case_file_redact / case_autofill（9） |
| `skills/`（@juscite/dsh-skills） | zip.mjs 零依赖 ZIP 读取器+导入门禁 | skill_catalog / skill_get / skill_install / skill_uninstall / skill_restore / skill_import_zip / skill_save_custom（7） |
| `docs/`（@juscite/dsh-docs，批7-02 #20） | 模板 CRUD + `{{var}}` 单遍渲染+missing 缺失变量跟踪 + 文书库（版本链/回收站）+ buildDocx 手写 ZIP/OOXML 三部件导出（Word/WPS 可开） | template_list / template_render / doc_export / document_list / document_get / document_create / document_update / document_delete / document_save_render / document_attachment / document_versions / document_restore_version / document_trash_list / document_restore_trash / document_purge（15） |

docs 包与主仓对照（issue #20 对照列）：主仓模板=`tools/legal-templates.ts` 内嵌只读
目录（resolve_legal_document_template，无渲染管线）；G5 templates:learn/generate=死面
（27 行圈定候选池）——docs 包经宿主挂载即 **G5 复活载体**（feature-checklist G5 行
批7-02 联动改写）；与 #15 富文本复制互补（搬一段 vs 整篇 .docx）。落点=M04 文档模块域
（legal-templates 相邻段位），零 runtime 改动。

包内冗余面治理：client-* 渲染包（client-cases/client-docs/client-skills 等）**不进池**
= 不挂载即治理；三包自身的 `connection.fetch` HTTP 面（/api/juscite-workspace/*、
/api/juscite-skills/*、/api/juscite-docs/* 17 条）在 Juscite 宿主落 G2 柜台登记
（#21），HTTP 服务接线属 #21 具名残项（serve-entry 接线时并入同源栅栏），本票不接线。

## SHA-256（池内文件，2026-11-21 实测）

```
0b8a906510f856a503f066c9d5a9c9072d5ab54f4fd5a293471f17d2c5efa7fc  skills/index.js  ← compat 补丁后（fork 原样=89ad5a06…，见上节）
e9609c9829493e61ef6c2575220a395cc3c55f9443f2d8d1cb7f8e4c40c6695f  skills/zip.mjs
b54df8b4f0cf12b0271ada480f5927cce368f751eae126e32354a5382b7c88d7  skills/package.json
1878f946756d86988704f90045dbc3bdba6000cab44ecb085d1044ae74962ced  skills/cordis.patch.yml
968dc0206cf29edca86d9715c0bb01c914ef8569acc143f7a797b9227305c737  skills/README.md
b0a44af7f524838c754eac00e44d74171e3c7b26cfe9c4ec8b2c7a790d052591  workspace/index.js
46a11fd8bb3de52ec9c6700fafb40e0ae23484ab1cdc929b80f1ffee64845eab  workspace/extract.mjs
240184d3a0c80ca9f54d38c5ae93ac3eef9766beb63215f1aa175bbd1947832f  workspace/docx-redact.mjs
3d241c022c36b504c3710307177984aa0482c79faa90823a4e7a73a02b7bcf53  workspace/package.json
80682f3180a741c08dd59e487330db3713f3f8d824d67a587c0fe54e200a6b33  workspace/cordis.patch.yml
aa71a623e1e96fbc49c714d0f26c10a358f3c4c59063a34d202b2c91e03c74cb  workspace/README.md
4a57080b8ecdb3a53ec678828121849ce5df877a99b1ad8d50e165d8a2aded1b  workspace/vendor/unpdf/LICENSE
185ecf74bca64c58ca9c1b59ef6ea28e59d4f67ce638819ab42ce26617dcb053  workspace/vendor/unpdf/index.mjs
6c826bd6198f20a1ac5c7bf99649cee30a0cc5d0a0730f15f238d5523dcd30b8  workspace/vendor/unpdf/pdfjs.mjs
475d4595e4f44a5262a5603069f6da46b4b18c6f5aee37d1fda96b49d36a24aa  docs/index.js  ← 批7-02（eae34cfb 原样，零补丁）
c125f71f15c41446a40ef267be839ea903a764777cb6f3d34c86504b56a104ff  docs/package.json
d96dafbf6b9aeb5a4202fa86cf87bf5d24d636b1d2352205c2bc34a7e9ec39d9  docs/cordis.patch.yml
15bc05ae793918c6fc6be54f10ccb8748cc6184013b236c45117191500c95f19  docs/README.md
```

## 挂载方式（既有机制，零新机制）

- 运行时装配清单：`JUSCITE_PLUGINS_MANIFEST` 指向本目录 `plugins.json`
  （`runtime/src/cli/serve-entry.ts` 既有 env 缝），或缺省落
  `<dataDir>/dsh-plugins/plugins.json`；清单缺失 = 面休眠（缺省不挂，产品默认
  面不变）。产品默认装配（打包轮随包 manifests / boot 缺省指向）= 打包轮另账。
- 验收探针：`probes/probe-b7-01-engine-mount.mjs`（批7-01 四能力；M 段池态断言
  批7-02 联动重定目标 2→3 包/16→24 工具/17→34 路由）+
  `probes/probe-b7-02-docs-mount.mjs`（批7-02 docs 包逐能力验收：模板渲染→
  buildDocx 真 docx（结构三部件+Word/WPS COM 真开）+missing 缺字段如实报+
  文书库版本链/回收站+模板 CRUD；真宿主 `mountFromManifest` 全链，hermes
  node22 进程内零端口）。
- node 版本口径：hermes node22 = v22.23.5（`node:sqlite` ≥22.5 在位，workspace
  包 DatabaseSync 可载）；DSH/engine 侧独立执行动作按纪律走系统 node26。
