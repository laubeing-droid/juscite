# SOURCE — 内置脱敏引擎原件（LegalTech CC）

- 来源项目：LegalTech CC
- 来源快照：juscite-LegalTechCC-261206-v1.4.1（竞品情报仓快照）
- 来源路径：`pristine-tree-snapshot/_support/tool`（P10-W60 初次随包复制 12 个文件，后续适配见下）
- 许可：MIT（原件快照 `pristine-tree-snapshot/LICENSE` 全文已随目录复制为本目录 `LICENSE.txt`，SHA-256 `7f89c91796da1dd007ab42ae8909390894d24a5a72889712cc90deb492c79dcc` 与原件逐位全同）
- 取用日期：2026-12-10
- 本目录内的适配/新增文件：`../lcc_bridge.py`（Python 桥，本产品新写，调用本目录原件的函数，并在既有入口核对受控来源与逐次位置）
- P10-W53 在 `contract_app_server.py` 保留有界扫描并返回实扫范围，在 `contract_redactor.py` 复用已验证位置的写回，在 `docx_text.py` 统一禁实体 XML 读入。沿用随包许可证，未新增外部文件。

## 复制对表（2026-12-10 实测）

12 个文件 SHA-256 与来源逐位全同（复制后 `sha256sum` 对表通过）。

## 义务

- 本目录不标注为其他宽许可；对外许可披露以 LICENSE.txt（MIT）为准。
- 来源登记另见 `plugins/dsh-engine/PROVENANCE.md`「内置脱敏引擎」节。
