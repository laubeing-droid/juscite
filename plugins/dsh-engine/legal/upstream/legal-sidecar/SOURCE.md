# legal-sidecar 法律侧车来源

Eysn0130/legal-sidecar，提交 5990687918e7b017e40da00a2c258267bc41e7f5，Apache-2.0。保留原 .gitattributes、LICENSE、THIRD_PARTY_NOTICES.md、pyproject.toml、README、contracts、catalogs、trust 与 17 个构建、查询和覆盖所需模块。原路径、字节和许可保留。Juscite 固定入口参照 cli.py 的 build 与 search，连接 ingest.build_release、store.activate_release 和 search.legal-sidecar。

wheel/defusedxml-0.7.1-py2.py3-none-any.whl 取本仓受管 packaging/pip-wheels 同版本原件，许可保存于 wheel 的 .dist-info。受管 Office Python 直接从该纯 Python wheel 加载依赖。pyproject 对 pypdf 的最低版本要求为 6.15，候选库存有 6.10，正式 PDF 构建等待后续发布闭包。

## P13-W171 补件与补丁（2026-12-23）

- 逐字补拷 4 件原件（Eysn0130/legal-sidecar @ 5990687918e7b017e40da00a2c258267bc41e7f5，Apache-2.0）：
  - `src/legal-sidecar/catalog_signing.py`（SHA-256 `1a9689e4fdca2a764699e5c7fd5ca4511ccddb9330fbd33f9a4893143dc1492a`）
  - `src/legal-sidecar/windows_acl.py`（SHA-256 `8ffd33c277a88fe50532bb8bcd50d13e1f103afbc8ec894d970eea7bb14b7b16`）
  - `src/legal-sidecar/bounded_subprocess.py`（SHA-256 `430a4e13a7189452ba12f4f71cc17c5786b9517d6216dd01afcce16f705e557f`）
  - `src/legal-sidecar/subprocess_environment.py`（SHA-256 `e00f4adf776e854452c077e04baa84b61d59778ee2f7a24c36ceac9cd46b3b41`）
- 局部补丁 3 件（原 Apache-2.0 保留，文件头注明来源/版本/改法）：
  - `src/legal-sidecar/authoritative_challenges.py`：禁止无 segment 产出 `satisfied`；`replay_challenge_trace` 增加闭合同校验（7 种唯一挑战类型/duty 映射/result-reason-gap 不变式）、可选不可变查询快照重建比对、真实 `segment_lookup` 回执校验与 `expected_as_of` 过期检测。
  - `src/legal-sidecar/search.py`：`evidence_capabilities` 补 `as_of > reviewed_on` → `unverified_metadata`；`replay_challenge_trace` 透传 `segment_lookup` 与可选 `search_result`/`expected_as_of`。
  - `src/legal-sidecar/store.py`：`activate_release` 在写 `ACTIVE` 前拒绝 `needs_ocr` 或空/哈希失配坏段，原 `ACTIVE` 保持不变。
- `contracts/`、`tests/`、`docs/`、`adapters/obsidian/`、`__pycache__/.git/var` 勘察注记（U0256/U0257/U0258/U0260/U0262）：未扩大拷贝范围，不建第二核。

