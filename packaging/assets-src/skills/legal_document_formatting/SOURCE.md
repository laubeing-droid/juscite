# SOURCE — legal_document_formatting 资产目录来源登记

## scripts/legacy_office_worker.py（P01-W11 改动段，2026-12-09）

- 来源仓库：`juscite-doc-heuristics-261205-v0.3.24`（本地取证副本：
  `<local>/1.法律工作区/竞品情报工作区/产品/juscite线/1-关注/doc-heuristics/juscite-doc-heuristics-261205-v0.3.24`，只读）。
- 许可：**无许可文件（未授予复制权，NONE）**——原仓库根与被复制目录均无
  LICENSE/NOTICE/AUTHOR 原件可迁（2026-12-09 实查：仓库根仅 00-交付说明.md、
  00-施工记录.md、FINDINGS-侦察报告.md、INVENTORY-哈希清单.tsv、
  pristine-tree-snapshot、source），故本目录不设 LICENSE.txt（无许可文本可
  复制），**不标任何宽许可**；对外发布前的授权掌握归业主（施工单第二节
  「来源许可与声明义务」：NONE＝照搬须自有授权或另获授权）。
- 原文件：`source/out/main/index.js`（doc-heuristics主进程 bundle）——LibreOffice 候选
  枚举与 `--version` 探测段 :25122-25345（collectFromRegistry / collectFromEnv /
  collectFromPath / collectFromDriveScan / collectFromMacAppDirs /
  classifyVersionOutput / detectLibreOfficeWith；A0597 来源逐件锚 = :25360
  detectLibreOffice）。
- 取材方式：复制后适配（施工单第二节；本包取复制原件的来源只有这一家，原件
  照搬，施工完成后由主审逐文件 review 并优化）。
- 改了什么：`candidates()` 就地并入doc-heuristics枚举算法（注册表 App Paths /
  LibreOffice UNO InstallPath /64 /32 + ProgramFiles 环境目录 + PATH
  where/which + C..Z 盘 LibreOffice* 安装目录扫描 + darwin app-dir + linux
  固定路径）并逐候选真实执行 `--version` 记录版本串与耗时；探超时（10 秒）
  与探测未成功一律 `available_unverified`，**不凭路径含 LibreOffice 称兼容**
  （记录卡 A0597 纠偏，覆盖doc-heuristics pathLooksLikeLibreOffice 兜底分支，该分支不
  搬）；`--version` 自称 OpenOffice 的具名 `incompatible`。返回 str 子类
  （路径本体继续可当 argv 用），`emit`/`cmd_convert` 既有 convert 流程零改动；
  `main` 追加只读 `candidates` 子命令（docs 插件 libreoffice 状态路由透传用，
  convert 子命令原样）。
- 本目录其余文件（skill.json / SKILL.md / requirements.txt / scripts/ 其余
  worker 与 references / agents / tests）：P01-W11 零触碰。

插件侧同包登记见 `plugins/dsh-engine/PROVENANCE.md`「docs 包 P01-W11」节。
