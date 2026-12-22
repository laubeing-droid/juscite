# SOURCE — group-discussion/upstream（P12-W85 / A1041）

- 来源仓库：`hermes-selected`（agentor-ref `20261206_补源码/hermes-selected/`）
- 许可证：MIT（仓库根 `LICENSE` 已原样复制到本目录 `LICENSE`；正文零改动）
- 复制范围：`gateway/hosted_room*.py` 共 20 个模块（逐字节复制，保留相对 import 结构与原始注释）：
  - 核心纯规划闭包（已由 `../group-discussion.js` 按原语义 1:1 移植执行，零跨节点依赖）：
    - `gateway/hosted_room_discussion.py`（`validate_roster@309`、`is_pass_text@352`、`resolve_mentions@358`、`derive_member_watermarks@542`、`_build_prompt@622`、`plan_next_task@820`、`reconstruct_task_plan@910`、`plan_publication@1065`）
    - `gateway/hosted_room_lead.py`
    - `gateway/hosted_room_router.py`
    - `gateway/hosted_room_context.py`
    - `gateway/hosted_room_task_input.py`
    - `gateway/hosted_rooms_common.py`
  - 原样保留但本机单节点**不启用、不执行**的远端/持久层模块（供将来明确部署多节点时整块复用）：
    - `gateway/hosted_room_peer.py`（跨安装 HMAC grants）
    - `gateway/hosted_room_replicas.py`（跨网关 takeover / `authority_epoch`）
    - `gateway/hosted_room_driver.py`、`hosted_rooms.py`、`hosted_rooms_gateway_import.py`、`hosted_rooms_legacy_import.py`、`hosted_room_attachments.py`、`hosted_room_authority_history.py`、`hosted_room_execution_policy.py`、`hosted_room_links.py`、`hosted_room_policy_checkpoint.py`、`hosted_room_work_lineage.py`、`hosted_room_work_records.py`、`hosted_room_work_storage.py`
- 说明：上游 `persistence.gateway.hosted_rooms`、`session_rules.hosted_rooms`、`bots.failure_reasons` 不在 `hermes-selected` 补源码快照中；`agent/prompt_builder.py` 的 `CONTROL_FRAME_OPENERS`（11 条）已逐字转入 `../group-discussion.js`。单机持久化由 `workspace` 同库 `discussions`/`discussion_tasks`/`discussion_events`/`discussion_checkpoints`/`discussion_opinions` 承担。
