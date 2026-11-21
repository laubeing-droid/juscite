# plugins/dsh-engine — engine 插件池（批7-01，主仓 issue #19）

> 整体挂 engine 包（业主 2026-11-21 器官移植禁令下的钦定路线；本目录 = 该令的施工落点）。
> **零拆解移植**：两包以整包形态驻留，runtime `src/` 零改动；唯一整合通道 =
> DSH 宿主（`runtime/src/host/dsh/`，#21/#33 前序成果）按 `plugins.json` 装配。

## 来源与等值

- 来源仓：juscite-engine fork（外部自有仓，只读参照；本地检出
  `.tmp-dsh-study/juscite-engine`）
- 来源分支/提交：`juscite/rc5` @ `2eeefb3c50cf8ba26a2b66034449b455ba987498`
  （= 上游 dsh-v0.2.2-rc.5 `9c2670d3bc` + 30 commits；#33 批7-15 换基成果）
- 拷贝口径：整包逐字节拷贝（workspace 包 `diff -r` 逐字节等值 2026-11-21 实测；
  skills 包 = fork 原样 + **一份具名 compat 补丁**，见下节）
- 许可：两包 MIT（package.json `license` 字段）；`workspace/vendor/unpdf` 为
  vendored 第三方（MIT，自带 LICENSE 随包保留）——产品侧披露见
  `packaging/THIRD-PARTY-NOTICES.md` 手工披露节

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

## 池内两包与能力对应（issue #19 四件）

| 包 | 四件能力 | 工具（挂载后出线面） |
|---|---|---|
| `workspace/`（@juscite/dsh-workspace） | extract.mjs+vendor/unpdf（解析）、docx-redact.mjs（结构脱敏）、case_autofill（回填） | case_files_list / case_file_read / case_file_extract / workspace_search / case_research_get / case_research_save / case_workspace_init / case_file_redact / case_autofill（9） |
| `skills/`（@juscite/dsh-skills） | zip.mjs 零依赖 ZIP 读取器+导入门禁 | skill_catalog / skill_get / skill_install / skill_uninstall / skill_restore / skill_import_zip / skill_save_custom（7） |

包内冗余面治理：client-* 渲染包（client-cases/client-docs/client-skills 等）**不进池**
= 不挂载即治理；两包自身的 `connection.fetch` HTTP 面（/api/juscite-workspace/*、
/api/juscite-skills/*）在 Juscite 宿主落 G2 柜台登记（#21），HTTP 服务接线属 #21
具名残项（serve-entry 接线时并入同源栅栏），本票不接线。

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
```

## 挂载方式（既有机制，零新机制）

- 运行时装配清单：`JUSCITE_PLUGINS_MANIFEST` 指向本目录 `plugins.json`
  （`runtime/src/cli/serve-entry.ts` 既有 env 缝），或缺省落
  `<dataDir>/dsh-plugins/plugins.json`；清单缺失 = 面休眠（缺省不挂，产品默认
  面不变）。产品默认装配（打包轮随包 manifests / boot 缺省指向）= 打包轮另账。
- 验收探针：`probes/probe-b7-01-engine-mount.mjs`（真宿主 `mountFromManifest`
  全链 + 四能力逐项验收，hermes node22 进程内零端口）。
- node 版本口径：hermes node22 = v22.23.5（`node:sqlite` ≥22.5 在位，workspace
  包 DatabaseSync 可载）；DSH/engine 侧独立执行动作按纪律走系统 node26。
