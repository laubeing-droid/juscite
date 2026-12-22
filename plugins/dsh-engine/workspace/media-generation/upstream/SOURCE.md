# SOURCE — media-generation/upstream

## 1. NousResearch/hermes-agent（媒体生成原模块）

- 来源仓库：`https://github.com/NousResearch/hermes-agent`
- 固定版本：`a58c96e7a24e5a5ef385c6d02932b6885c81e13d`（补读快照 `hermes媒体原模块-a58c96e`）
- 许可证：MIT（根目录原 `LICENSE` 与 `SOURCE.json` 逐字节保留）
- 复制范围：
  - `LICENSE`、`SOURCE.json`
  - `agent/`（provider ABCs / registries / `provider_media.py` 及必要 helper）
  - `plugins/image_gen/`（`deepinfra`、`fal`、`krea`、`meta-ai`、`openai`、`openai-codex`、`openrouter`、`xai`、`_common.py`）
  - `plugins/video_gen/`（`deepinfra`、`fal`、`openrouter`、`xai`）
- 未复制：`hermes_cli/` setup / plugin discovery / Nous 订阅网关。
- 运行时约束（P12-W84 / A0656）：
  - 原 `agent/image_gen_registry.py` 中“显式配置的 provider 未注册时 fallback 到其他 provider / fal”的行为**不沿用**；薄入口 `../worker.py` 仅按 job 明确指定的 `(kind, provider)` 加载对应模块。
  - 原 `provider_media.save_url` 允许多跳重定向；在 Juscite 中由 `../worker.py` 与 `../media-generation.js` 强制禁重定向并过出站/内网校验，下载失败只能标 `remote_url_only`。
  - 宿主密钥通过子进程 `stdin` 注入每 job 隔离环境，不修改宿主 `os.environ`。
  - 本目录随包说明：`SOURCE.json` 所注 `scope` 为“公开原模块替代；非已证明与 agentor-ref 发布包整版一致”；各 provider 实际在线账户调用均未在本机合成测试中验证（`NOT_RUN`）。

## 2. legal-reasoning（取证归档事务语义参照）

- 来源：`legal-reasoning` `backend/app/api/local_forensics.py:104-144`（无许可文件＝未授予复制权，**未复制原文件、不标 MIT**）
- 本包做法：仅在 `plugins/dsh-engine/cases/index.js`（`EvidenceStore.archiveEvidenceRun` / `reviewEvidenceRun`）与 `plugins/dsh-engine/workspace/video.js`（`archiveToCase`）以自有 SQLite `BEGIN IMMEDIATE` + 唯一索引事务实现跨进程幂等归档（按 `case_id + run_id + derived_sha256` 去重，归档状态 `pending_review`，人工驳回后不显示已确认，原件变化具名拒绝）。
