# element-templatesHybridSystem 律所 OA 集成来源说明（P11-W54 / A0420·A0480·A0482·A0483）

- 来源仓库：`element-templatesHybridSystem`（`1-关注/element-templateselement-templatesHybridSystem/20261206_克隆/element-templatesHybridSystem`）
- 原路径：
  - `backend/apps/oa_filing/services/oa_scripts/jtn/`（45 个 `.py` 文件，原样复制至 `scripts/jtn/`，保留站点常量、字段映射与 DOM 步骤；不迁 Django 用户/服务/DjangoQ）
  - `backend/apps/oa_filing/services/script_executor_service.py`（并发上限 2/取消/中断语义在 `plugins/dsh-engine/cases/oa.js` 转写为 Node.js）
  - `backend/pyproject.toml`（固定依赖 `httpx[http2]==0.28.1`、`lxml==6.1.1`、`playwright==1.65.2` 写入 `requirements.txt`）
- 许可：**MIT + ADDITIONAL RESTRICTIONS（element-templates附加限制条款，2026-11-29 起适用：含「禁止打包对外提供服务」等三项禁止性条款，中文为正式文本）**。原仓根 `LICENSE` 已逐字节复制为同目录 `LICENSE.txt`，**不得简化或改标为纯 MIT**。对外发布前须由业主核查该附加限制条款适用性。
- 适配说明：`scripts/oa_cli.py` 为单次进程薄入口，经 stdin JSON 接收 `{action, payload, credentials, timeoutMs}`，逐段 stdout emit `{stage, status, detail}`，终态 `{status:'done'|'failed'|'cancelled', receipt?, error?}`，凭据仅驻留当次进程内存且绝不写入 argv/日志/产物。`jtn/` 内部仍保留原 `from apps.*` / `from django.*` 导入作为行为参考闭包，不在 `oa_cli.py` 中启动 Django/Redis。
